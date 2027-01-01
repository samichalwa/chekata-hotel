// Budget versions: a draft built from planning assumptions, approved to lock it, revised as a new version, and compared with what Finance has posted.
import ExcelJS from "exceljs";
import type { Express, Request } from "express";
import { z } from "zod";
import { BUDGET_MONTHS, COST_LINES, INCOME_LINES, addMonths, adjustmentsSchema, assumptionsSchema, budgetLines, calculateBudget, financialYears, matchIncomeLines, yearName, monthsBetween, monthsFrom, startingAssumptions, tidyMonthly, type Adjustments, type Assumptions, type Budget, type Group } from "@shared/budget-model";
import type { ActualRow, BudgetActuals, BudgetFileCheck, BudgetPlan, BudgetPlanSummary } from "@shared/budget-plans";
import { requireModule } from "./auth";
import { sql } from "./storage";
import { ShopError, r2, who, wrap } from "./shop";
import { sendWorkbook } from "./area-reports";
import { budgetFile, readBudgetFile } from "./budget-file";
import { addTitleBlock, styleHeaderRow, styleTotalsRow } from "./reports-excel";

const TABLES = `
CREATE TABLE IF NOT EXISTS budget_versions (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', start_month TEXT NOT NULL, assumptions TEXT NOT NULL, adjustments TEXT NOT NULL DEFAULT '{}', note TEXT,
  based_on INTEGER, revision INTEGER NOT NULL DEFAULT 1, replaced_lines TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, updated_by TEXT NOT NULL, updated_at BIGINT NOT NULL, approved_by TEXT, approved_at BIGINT);
CREATE UNIQUE INDEX IF NOT EXISTS budget_versions_one_approved ON budget_versions (status) WHERE status = 'approved';
CREATE TABLE IF NOT EXISTS budget_version_lines (
  id SERIAL PRIMARY KEY, version_id INTEGER NOT NULL, month TEXT NOT NULL, line_code TEXT NOT NULL, line_name TEXT NOT NULL, line_group TEXT NOT NULL, stream TEXT, sort INTEGER NOT NULL, amount DOUBLE PRECISION NOT NULL, UNIQUE (version_id, month, line_code));
CREATE TABLE IF NOT EXISTS budget_account_links (account_code TEXT PRIMARY KEY, line_code TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at BIGINT NOT NULL);
ALTER TABLE budget_versions ADD COLUMN IF NOT EXISTS file_name TEXT, ADD COLUMN IF NOT EXISTS updated_by_id TEXT, ADD COLUMN IF NOT EXISTS approved_by_id TEXT;`;
export const createBudgetPlanTables = (db: any) => db.unsafe(TABLES);

/** Where a cost account counts until someone changes it under Account links. */
const LINKED: Record<string, string> = { "5000": "payroll", "5010": "payroll", "5020": "payroll", "5100": "utilities", "5200": "maintenance", "5210": "admin", "5300": "admin", "5400": "admin", "6100": "depreciation" };

/** The same for an income account that has no income stream yet. */
const LINKED_INCOME: Record<string, string> = { "4000": "accommodation", "4010": "conference", "4020": "movie_seats", "4030": "restaurant", "4040": "shop_rentals" };
const linkOf = (a: { code: string; type: string; stream?: string | null; link?: string | null }): string => a.link ?? (a.type === "income" ? a.stream ?? LINKED_INCOME[a.code] : LINKED[a.code]) ?? "";

const fail = (m: string, status = 400): never => { throw new ShopError(m, status); };
const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

function read<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (r.success) return r.data;
  const i = r.error.issues[0], at = i.path.filter((p) => typeof p === "string").at(-1);
  return fail(/^(Invalid|Too|Unrec)/.test(i.message) ? `Check the assumptions: ${at ? `"${String(at)}" ` : "one of them "}is missing or out of range.` : i.message);
}
/** Only changes to a line and month that the budget still has are kept. */
function tidy(a: Assumptions, adj: Adjustments): Adjustments {
  const lines = new Set(budgetLines().map((l) => l.code)), months = new Set(monthsFrom(a.startMonth)), out: Adjustments = {};
  for (const [line, by] of Object.entries(adj)) if (lines.has(line)) { const kept = Object.fromEntries(Object.entries(by).filter(([m]) => months.has(m))); if (Object.keys(kept).length) out[line] = kept; }
  return out;
}
const summary = (r: any): BudgetPlanSummary => ({ id: r.id, name: r.name, status: r.status, startMonth: r.start_month, note: r.note ?? "", basedOn: r.based_on, basedOnName: r.based_on_name ?? null, revision: r.revision, updatedBy: r.updated_by, updatedAt: Number(r.updated_at), approvedBy: r.approved_by, approvedAt: r.approved_at == null ? null : Number(r.approved_at), fileName: r.file_name ?? null, userId: r.approved_at == null ? r.updated_by_id ?? r.updated_by_login ?? r.updated_by : r.approved_by_id ?? r.approved_by_login ?? r.approved_by });
/** A draft made before budget years ran January to December opens in those years. An approved budget stays as approved. */
const plan = (r: any): BudgetPlan => {
  const s = summary(r), saved = { assumptions: JSON.parse(r.assumptions) as Assumptions, adjustments: JSON.parse(r.adjustments) as Adjustments }, now = s.status === "draft" ? inYears(saved.assumptions, saved.adjustments) : matchIncomeLines(saved.assumptions, saved.adjustments);
  return { ...s, ...now, startMonth: now.assumptions.startMonth, replaced: r.replaced_lines ? JSON.parse(r.replaced_lines) : [] };
};
const inYears = (a: Assumptions, adj: Adjustments) => { const own = matchIncomeLines(a, adj), assumptions = tidyMonthly(financialYears(own.assumptions)); return { assumptions, adjustments: tidy(assumptions, own.adjustments) }; };
/** Versions saved before sign-in names were kept: found from the person's name when only one user has it. */
const logins = (db: any) => db`(SELECT MIN(u.username) FROM users u WHERE u.full_name = v.updated_by HAVING COUNT(*) = 1) AS updated_by_login, (SELECT MIN(u.username) FROM users u WHERE u.full_name = v.approved_by HAVING COUNT(*) = 1) AS approved_by_login`;
async function find(id: string | number, tx: any = sql, lock = false) {
  const [r] = await tx`SELECT v.*, b.name AS based_on_name, ${logins(tx)} FROM budget_versions v LEFT JOIN budget_versions b ON b.id = v.based_on WHERE v.id = ${Number(id)} ${lock ? tx`FOR UPDATE OF v` : tx``}`;
  return r ?? fail("This budget no longer exists.", 404);
}
/** The sign-in name of whoever is making the change. */
const signIn = (req: Request): string | null => (req as any).user?.username ?? null;
const sameRevision = (r: any, revision: unknown) => { if (Number(revision) !== r.revision) fail(`${r.updated_by} changed this budget after you opened it. Reload the page before saving.`, 409); };

// ---------- the income targets used by Today, Daily Close, the daily report and Reports ----------
const coveredStreams = INCOME_LINES.map(([code]) => code);
/** Targets start with the budget's first income, so those entered by hand for the months before opening stay. */
const targetsFrom = (a: Assumptions, b: Budget) => b.months[Math.max(0, b.totals.findIndex((t) => t.income))];
const handEntered = (tx: any, a: Assumptions, b: Budget) => tx`SELECT month, income_stream_code AS stream, budgeted_amount AS amount, notes FROM budget_lines
  WHERE version_id IS NULL AND month BETWEEN ${targetsFrom(a, b)} AND ${addMonths(a.startMonth, BUDGET_MONTHS - 1)} AND income_stream_code IN ${tx(coveredStreams)} ORDER BY month, income_stream_code`;
async function writeTargets(tx: any, id: number, name: string, a: Assumptions, b: Budget) {
  const now = Date.now();
  await tx`DELETE FROM budget_lines WHERE month BETWEEN ${a.startMonth} AND ${addMonths(a.startMonth, BUDGET_MONTHS - 1)} AND (version_id IS NOT NULL OR (month >= ${targetsFrom(a, b)} AND income_stream_code IN ${tx(coveredStreams)}))`;
  await tx`INSERT INTO budget_lines (month, income_stream_code, budgeted_amount, notes, version_id, created_at, updated_at)
    SELECT month, stream, SUM(amount), ${`From ${name}`}, ${id}::int, ${now}::bigint, ${now}::bigint FROM budget_version_lines WHERE version_id = ${id} AND line_group = 'income' AND stream IS NOT NULL GROUP BY month, stream HAVING SUM(amount) <> 0`;
}
/** Today and Reports read the income stream on the account itself. */
async function tagIncomeAccounts(tx: any) {
  for (const x of await accounts(tx)) if (x.type === "income" && linkOf(x) !== (x.stream ?? "")) await tx`UPDATE chart_of_accounts SET income_stream_code = ${linkOf(x) || null} WHERE code = ${x.code}`;
}
/** A target that comes from the approved budget is changed by revising the budget. */
export async function lockedTarget(where: { id: number } | { month: string; stream: string }): Promise<string | null> {
  const [r] = "id" in where ? await sql`SELECT v.name FROM budget_lines b JOIN budget_versions v ON v.id = b.version_id WHERE b.id = ${where.id}`
    : await sql`SELECT v.name FROM budget_lines b JOIN budget_versions v ON v.id = b.version_id WHERE b.month = ${where.month} AND b.income_stream_code = ${where.stream}`;
  return r ? `This amount comes from the approved budget "${r.name}". Revise that budget to change it.` : null;
}

// ---------- budget against posted figures ----------
const accounts = async (tx: any = sql) => await tx`SELECT a.code, a.name, a.type, a.income_stream_code AS stream, k.line_code AS link FROM chart_of_accounts a LEFT JOIN budget_account_links k ON k.account_code = a.code WHERE a.type IN ('income', 'expense') AND a.active = 1 ORDER BY a.code` as any[];
/** The stream a receipt was issued for, as Finance notes it on the income line ("bar income"). It keeps apart streams that share one account. */
export const RECEIPT_STREAM: Record<string, string> = { accommodation: "accommodation", facility: "conference", movie: "movie_seats", bar: "bar", restaurant: "restaurant", tenancy: "shop_rentals", water: "water_sales", water_bill: "water_bills", wifi: "wifi_hotspot", shop: "hotel_shop" };
const receiptCategory = () => sql`CASE WHEN j.source_module IN ('receipts', 'guest-deposits', 'credit-notes') THEN substring(l.description from '^([a-z_]+) income') WHEN j.source_module IN ('tenants', 'shpms') THEN 'tenancy'
  WHEN j.source_module = 'water-deposits' THEN 'water_bill' END`; // income lines here are metered bills paid from a deposit, or an advance refunded on closing
const streamOf = (p: { code: string; type: string; stream?: string | null; link?: string | null; category?: string | null }) =>
  (p.category === "tenancy" ? linkOf(p) || RECEIPT_STREAM.tenancy : RECEIPT_STREAM[p.category ?? ""] ?? linkOf(p));
/** Every income stream in Lists, in order, with Other last. */
const incomeStreams = async () => await sql`SELECT i.code, i.label, i.active FROM definition_list_items i JOIN definition_lists d ON d.id = i.list_id WHERE d.list_key = 'income_stream' ORDER BY i.code = 'other', i.sort_order, i.id` as any[];

/**
 * Rent paid before the month it is for counts against that month's budget: the month of the invoice, or the lease's first month if later.
 * Rent paid late stays in the month it was received, and the ledger is not changed. Each payment gives two rows, one out of the month received and one into the month it is for.
 */
async function rentPaidAhead(from: string, to: string, until = "9999-12-31") {
  const moved = await sql`SELECT left(j.entry_date, 7) AS received, GREATEST(i.period_month, left(t.lease_start, 7)) AS month, a.code, a.name, a.type, a.income_stream_code AS stream, k.line_code AS link, 'tenancy' AS category, (x->>'amount')::float8 AS amount
    FROM shpms_payments p JOIN journal_entries j ON j.id = p.journal_entry_id AND j.status = 'posted' CROSS JOIN LATERAL jsonb_array_elements(COALESCE(NULLIF(p.allocation_json, ''), '[]')::jsonb) x
    JOIN rent_invoices i ON i.id = (x->>'invoiceId')::int JOIN tenancy_leases t ON t.id = i.lease_id
    JOIN LATERAL (SELECT c.* FROM journal_entry_lines l JOIN chart_of_accounts c ON c.id = l.account_id WHERE l.journal_entry_id = j.id AND c.type = 'income' AND l.credit > 0 AND c.id = COALESCE((SELECT rent_income_account_id FROM shpms_link LIMIT 1), t.income_account_id) LIMIT 1) a ON true
    LEFT JOIN budget_account_links k ON k.account_code = a.code
    WHERE p.status = 'posted' AND x->>'kind' = 'rent' AND j.entry_date <= ${until} AND GREATEST(i.period_month, left(t.lease_start, 7)) > left(j.entry_date, 7)` as any[];
  return moved.flatMap((m) => [{ ...m, month: m.received, amount: -m.amount }, m]).filter((m) => m.month >= from && m.month <= to);
}

/** Income targets against posted income, month by month. Every active stream is listed, at zero when nothing happened, and no posted income is left out. */
/** `until` leaves out income dated after that day, for a report on a past day. */
export async function incomeAgainstTargets(from: string, to: string, until = "9999-12-31") {
  const targets = await sql`SELECT month, income_stream_code AS stream, budgeted_amount::float8 AS amount, version_id FROM budget_lines WHERE month BETWEEN ${from} AND ${to}` as any[];
  const posted = await sql`SELECT left(j.entry_date, 7) AS month, a.code, a.type, a.income_stream_code AS stream, k.line_code AS link, ${receiptCategory()} AS category, SUM(l.credit - l.debit)::float8 AS amount
    FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id JOIN chart_of_accounts a ON a.id = l.account_id LEFT JOIN budget_account_links k ON k.account_code = a.code
    WHERE j.status = 'posted' AND a.type = 'income' AND left(j.entry_date, 7) BETWEEN ${from} AND ${to} AND j.entry_date <= ${until} GROUP BY 1, 2, 3, 4, 5, 6` as any[];
  posted.push(...await rentPaidAhead(from, to, until));
  const streams = await incomeStreams(), labels = new Map<string, string>([...streams.map((s): [string, string] => [s.code, s.label]), ["", "Not linked to a stream"]]), order = streams.map((s) => s.code);
  type Row = { month: string; incomeStreamCode: string; budgetedAmount: number; actualAmount: number; approved: boolean };
  const rows = new Map<string, Row>(), row = (month: string, code: string) => { const k = `${month}:${code}`; if (!rows.has(k)) rows.set(k, { month, incomeStreamCode: code, budgetedAmount: 0, actualAmount: 0, approved: false }); return rows.get(k)!; };
  const months = [from, to].every((m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) ? monthsBetween(from, to) + 1 : 0;
  // A year typed halfway ("0202") must not list thousands of months.
  if (months > 0 && months <= 60) for (const m of monthsFrom(from, months)) for (const s of streams) if (s.active) row(m, s.code);
  for (const t of targets) { const r = row(t.month, t.stream); r.budgetedAmount += t.amount; r.approved ||= t.version_id != null; }
  for (const p of posted) if (r2(p.amount)) row(p.month, streamOf(p)).actualAmount += p.amount;
  const place = (code: string) => (order.includes(code) ? order.indexOf(code) : order.length);
  return Array.from(rows.values(), (r) => ({ ...r, budgetedAmount: r2(r.budgetedAmount), actualAmount: r2(r.actualAmount), incomeStreamLabel: labels.get(r.incomeStreamCode) ?? r.incomeStreamCode, variance: r2(r.actualAmount - r.budgetedAmount) }))
    .sort((x, y) => x.month.localeCompare(y.month) || place(x.incomeStreamCode) - place(y.incomeStreamCode));
}
/**
 * How much of a month's income target should be in by a day: only full days count, so nothing is behind on the 1st.
 * Shop rent and water bills are paid once a month, so all of it is expected once the last day to pay has passed, and none before:
 * the last lease due day for rent, and the last day without a penalty for water, as the bills are due on the 1st.
 */
export async function incomeDue(day: string, dayOver: boolean) {
  const [r] = await sql`SELECT (SELECT MAX(due_day_of_month)::int FROM tenancy_leases WHERE status = 'active') AS rent, (SELECT water_penalty_grace_days::int FROM settings ORDER BY id LIMIT 1) AS water` as any[];
  const once: Record<string, number> = { shop_rentals: Math.min(Number(r?.rent) || 5, 28), water_bills: Math.min(Math.max(Number(r?.water ?? 10), 1), 28) }, month = day.slice(0, 7), days = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7), 0)).getUTCDate(), done = Number(day.slice(8, 10)) - (dayOver ? 0 : 1);
  return (m: string, stream: string | null) => (m !== month ? (m < month ? 1 : 0) : stream && once[stream] ? (done >= once[stream] ? 1 : 0) : done / days);
}
export async function budgetActuals(from: string, to: string): Promise<BudgetActuals> {
  // Each month uses the version approved last, so a revision that starts later leaves the earlier months as they were.
  const budget = await sql`SELECT l.* FROM budget_version_lines l JOIN budget_versions v ON v.id = l.version_id WHERE l.month BETWEEN ${from} AND ${to} AND v.status IN ('approved', 'superseded')
    AND v.id = (SELECT v2.id FROM budget_versions v2 JOIN budget_version_lines l2 ON l2.version_id = v2.id WHERE l2.month = l.month AND v2.status IN ('approved', 'superseded') ORDER BY v2.approved_at DESC, v2.id DESC LIMIT 1) ORDER BY l.sort` as any[];
  const posted = await sql`SELECT a.code, a.name, a.type, a.income_stream_code AS stream, k.line_code AS link, ${receiptCategory()} AS category, SUM(l.debit - l.credit)::float8 AS debit
    FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id JOIN chart_of_accounts a ON a.id = l.account_id LEFT JOIN budget_account_links k ON k.account_code = a.code
    WHERE j.status = 'posted' AND a.type IN ('income', 'expense') AND left(j.entry_date, 7) BETWEEN ${from} AND ${to} GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY a.code` as any[];
  posted.push(...(await rentPaidAhead(from, to)).map((m) => ({ ...m, debit: -m.amount })));
  const streams = await incomeStreams(), labels = new Map(streams.map((r) => [r.code, r.label]));
  const [v] = await sql`SELECT id, name, start_month FROM budget_versions WHERE status = 'approved'` as any[];

  const due = await incomeDue(today(), false);
  type Sum = ActualRow & { due: number };
  const rows = new Map<string, Sum>(), row = (key: string, name: string, group: "income" | "cost") => rows.get(key) ?? rows.set(key, { key, name, group, budget: 0, actual: 0, difference: 0, flag: null, due: 0 }).get(key)!;
  for (const s of streams) if (s.active) row(`i:${s.code}`, s.label, "income");
  for (const b of budget) {
    if (b.line_group === "cash") continue;
    const income = b.line_group === "income" as Group;
    const r = income ? row(`i:${b.stream}`, labels.get(b.stream) ?? b.line_name, "income") : row(`c:${b.line_code}`, b.line_name, "cost");
    r.budget += b.amount; r.due += b.amount * due(b.month, b.stream);
  }
  const unlinked: BudgetActuals["unlinked"] = [];
  for (const p of posted) {
    const amount = p.type === "income" ? -p.debit : p.debit;
    const link = p.type === "income" ? streamOf(p) : linkOf(p), line = p.type === "expense" ? COST_LINES.find((l) => l.code === link) : null;
    if (p.type === "income" && link) row(`i:${link}`, labels.get(link) ?? link, "income").actual += amount;
    else if (line) row(`c:${line.code}`, line.name, "cost").actual += amount;
    else if (r2(amount)) unlinked.push({ code: p.code, name: p.name, type: p.type, amount: r2(amount) });
  }
  const list = Array.from(rows.values()).map(({ due, ...r }): ActualRow => ({
    ...r, budget: r2(r.budget), actual: r2(r.actual), difference: r2(r.actual - r.budget),
    flag: r.group === "cost" ? (r.actual > r.budget + 1 ? "over" : null) : due > 0 && r.actual < due * 0.9 ? "behind" : null,
  })).filter((r) => r.group === "income" || r.budget || r.actual);
  return { from, to, version: v ? { id: v.id, name: v.name, startMonth: v.start_month } : null, hasBudget: budget.length > 0, rows: list, unlinked };
}
/** For the Owner's alerts: cost lines already past this month's budget. */
export async function overBudgetNow() {
  const m = today().slice(0, 7), a = await budgetActuals(m, m);
  return a.hasBudget ? a.rows.filter((r) => r.flag === "over").sort((x, y) => y.difference - x.difference) : [];
}

// ---------- Excel ----------
const GROUPS: [Group, string][] = [["income", "Income"], ["direct", "Direct costs"], ["operating", "Operating costs"], ["below", "Depreciation and interest"], ["cash", "Loan repayment"]];
export function budgetWorkbook(p: BudgetPlan, b: Budget): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook(), last = b.months.length, KES = "#,##0;(#,##0);-";
  const state = p.status === "approved" ? "Approved" : p.status === "draft" ? "Draft" : "Replaced by a later version", title = `${p.name} (${state})`;
  const col = (n: number) => { let s = ""; while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; };
  const page = { orientation: "landscape" as const, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  const years = Array.from({ length: Math.ceil(last / 12) }, (_, y) => ({ name: yearName(b.months, y * 12, monthName), a: y * 12, z: Math.min(last, y * 12 + 12) }));
  const part = (v: number[], y: { a: number; z: number }) => r2(v.slice(y.a, y.z).reduce((s, x) => s + x, 0));

  const yearly = wb.addWorksheet("Yearly summary", { pageSetup: { ...page, fitToHeight: 1 } }), monthly = wb.addWorksheet("Monthly budget", { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }], pageSetup: page });
  addTitleBlock(monthly, "The Chekata", title, undefined, undefined, "H"); monthly.getCell("A2").value = `Monthly budget, KES. Shaded amounts were set by hand.`;
  styleHeaderRow(monthly.addRow(["Line", ...b.months.map(monthName)]));
  const at: Record<string, number> = {}, totalRow = (key: string, name: string, f: (c: string) => string, values: number[]) => {
    const r = monthly.addRow([name, ...values.map((v, i) => ({ formula: f(col(i + 2)), result: r2(v) }))]); at[key] = r.number; styleTotalsRow(r);
  };
  for (const [g, name] of GROUPS) {
    const lines = b.lines.filter((l) => l.group === g), first = monthly.rowCount + 1;
    for (const l of lines) {
      const r = monthly.addRow([l.name, ...l.amounts]); at[l.code] = r.number;
      l.byHand.forEach((h, i) => { if (h) r.getCell(i + 2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } }; });
    }
    if (g !== "cash") totalRow(g, `Total ${name.toLowerCase()}`, (c) => `SUM(${c}${first}:${c}${first + lines.length - 1})`, b.totals.map((t) => t[g as "income"]));
    if (g === "operating") totalRow("ebitda", "Operating profit", (c) => `${c}${at.income}-${c}${at.direct}-${c}${at.operating}`, b.totals.map((t) => t.ebitda));
    if (g === "below") totalRow("profit", "Net profit before tax", (c) => `${c}${at.ebitda}-${c}${at.below}`, b.totals.map((t) => t.profit));
    if (g === "cash") totalRow("cash", "Cash after loan payments", (c) => `${c}${at.ebitda}-${c}${at.interest}-${c}${at.principal}`, b.totals.map((t) => t.cash));
  }
  monthly.getColumn(1).width = 34;
  for (let c = 2; c <= last + 1; c++) { monthly.getColumn(c).width = 13; for (let r = 4; r <= monthly.rowCount; r++) { monthly.getCell(r, c).alignment = { horizontal: "right" }; if (r > 4) monthly.getCell(r, c).numFmt = KES; } }

  addTitleBlock(yearly, "The Chekata", title, undefined, undefined, "D"); yearly.getCell("A2").value = b.months[0].endsWith("-01") ? "Totals for each financial year, January to December, KES" : "Totals for each 12 months, KES";
  styleHeaderRow(yearly.addRow(["Line", ...years.map((y) => y.name)]));
  const linked = (key: string, name: string, v: number[], total = false) => { const r = yearly.addRow([name, ...years.map((y) => ({ formula: `SUM('Monthly budget'!${col(y.a + 2)}${at[key]}:${col(y.z + 1)}${at[key]})`, result: part(v, y) }))]); if (total) styleTotalsRow(r); };
  const T: Partial<Record<Group, [string, string, keyof Budget["totals"][number]][]>> = { income: [["income", "Total income", "income"]], direct: [["direct", "Total direct costs", "direct"]], operating: [["operating", "Total operating costs", "operating"], ["ebitda", "Operating profit", "ebitda"]], below: [["below", "Total depreciation and interest", "below"], ["profit", "Net profit before tax", "profit"]], cash: [["cash", "Cash after loan payments", "cash"]] };
  for (const [g] of GROUPS) { for (const l of b.lines.filter((l) => l.group === g)) linked(l.code, l.name, l.amounts); for (const [k, name, f] of T[g]!) linked(k, name, b.totals.map((t) => t[f]), true); }
  yearly.getColumn(1).width = 34; for (let c = 2; c <= years.length + 1; c++) { yearly.getColumn(c).width = 24; for (let r = 4; r <= yearly.rowCount; r++) { yearly.getCell(r, c).alignment = { horizontal: "right" }; if (r > 4) yearly.getCell(r, c).numFmt = KES; } }

  const as = wb.addWorksheet("Assumptions", { pageSetup: page }), a = p.assumptions;
  addTitleBlock(as, "The Chekata", title, undefined, undefined, "F"); as.getCell("A2").value = "Assumptions behind the calculated amounts";
  const block = (head: string[], rows: unknown[][]) => { styleHeaderRow(as.addRow(head)); for (const r of rows) as.addRow(r); as.addRow([]); };
  const from = (m: string | null, none: string) => (m ? monthName(m) : none);
  block(["Dates", "Month"], [["Budget starts", monthName(a.startMonth)], ["Hotel opens", monthName(a.openingMonth)]]);
  block(["Rooms", "Number", "Rate (KES)"], a.rooms.map((r) => [r.name, r.count, r.rate]));
  block(["Occupancy", "First month %", "Last month %", "Day-use %"], a.occupancy.map((o, i) => [`Year ${i + 1} from opening`, o.from, o.to, a.dayUse[i]]));
  block(["Season", "Factor"], a.season.map((s, i) => [new Date(Date.UTC(2026, i, 15)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }), s]));
  block(["Restaurant, bar, movies and conference", "Value"], [["Day-use rate, % of room rate", a.dayUseRate], ["Restaurant seats", a.restaurant.seats], ["Sittings a day", a.restaurant.sittings], ["Seats filled %", a.restaurant.share], ["Meals per occupied room-night", a.restaurant.perNight], ["Spend per meal", a.restaurant.spend], ["Food cost %", a.restaurant.foodCost],
    ["Bar customers a day", a.bar.patrons], ["Bar spend each", a.bar.spend], ["Bar markup on cost %", a.bar.markup], ["Movie seats sold per show", a.movie.seatsSold], ["Shows per weekend day", a.movie.shows], ["Movie ticket", a.movie.price], ["Conference guests per event", a.conference.delegates], ["Minimum guests charged", a.conference.minimum], ["Events a month", a.conference.events], ["Rate per guest", a.conference.rate]]);
  block(["Position", "Number", "Monthly salary (KES)", "Starts"], a.staff.map((s) => [s.position, s.count, s.salary, from(s.start, "At opening")]));
  block(["Payroll", "Value"], [["Yearly pay rise %", a.payroll.raise], ["Employer contributions %", a.payroll.benefits], ["NITA levy per person a month", a.payroll.nita]]);
  block(["Shop", "Monthly rent (KES)", "Starts"], a.shops.map((s) => [s.name, s.rent, from(s.start, "Not set")]));
  block(["Other income", "Unit", "Price (KES)", "Units a month", "Starts", "Direct cost %"], a.streams.map((s) => [s.name, s.unit, s.price ?? "Not set", s.volume ?? "Not set", from(s.start, "Not set"), s.costPct]));
  block(["Running costs (KES)", "Year 1", "Year 2", "Year 3", "Each month before opening"], (["utilities", "maintenance", "marketing", "insurance", "admin"] as const).map((c) => [b.lines.find((l) => l.code === c)!.name.replace(" and booking commission", ""), ...a.costs[c].annual, a.costs[c].before]));
  block(["Booking commission", "Value"], [["Commission %", a.commission.rate], ["Rooms booked through agents %", a.commission.share]]);
  block(["Assets", "Cost (KES)", "Years"], a.assets.map((x) => [x.name, x.cost, x.years]));
  block(["Loan", "Value"], [["Amount (KES)", a.loan.amount], ["Interest % a year", a.loan.rate], ["Years", a.loan.years]]);
  as.getColumn(1).width = 42; for (let c = 2; c <= 6; c++) as.getColumn(c).width = c === 5 ? 26 : 21;
  as.eachRow((r, n) => { if (n > 3) r.eachCell((c, i) => { if (i > 1) { c.alignment = { horizontal: "right" }; if (typeof c.value === "number") c.numFmt = "#,##0.##"; } }); });
  // "#,##0.##" leaves a bare point after whole numbers.
  as.eachRow((r) => r.eachCell((c) => { if (typeof c.value === "number") c.numFmt = Number.isInteger(c.value) ? "#,##0" : "#,##0.00"; }));

  const mo = wb.addWorksheet("Monthly assumptions", { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }], pageSetup: page });
  addTitleBlock(mo, "The Chekata", title, undefined, undefined, "H"); mo.getCell("A2").value = "Assumptions month by month. Shaded values were set for that month. A dash means the hotel isn't open yet.";
  styleHeaderRow(mo.addRow(["Assumption", ...b.months.map(monthName)]));
  let head = "";
  for (const d of b.drivers) {
    if (head !== `${d.section} ${d.group}`) { head = `${d.section} ${d.group}`; mo.addRow([d.group]).font = { bold: true }; }
    const r = mo.addRow([d.unit && !d.name.includes("%") ? `${d.name} (${d.unit})` : d.name, ...d.values.map((v, i) => (d.closed[i] ? "–" : r2(v)))]);
    r.eachCell((c, i) => { if (i < 2) return; c.alignment = { horizontal: "right" }; if (typeof c.value === "number") c.numFmt = Number.isInteger(c.value) ? "#,##0" : "#,##0.00"; if (d.byHand[i - 2]) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } }; });
  }
  mo.getColumn(1).width = 44; for (let c = 2; c <= last + 1; c++) mo.getColumn(c).width = 11;
  return wb;
}

// ---------- addresses ----------
const newPlan = z.object({ name: z.string().trim().min(1, "Give the budget a name").max(80), fromId: z.number().int().positive().nullish() });
const change = z.object({ revision: z.number(), name: z.string().trim().min(1, "Give the budget a name").max(80), note: z.string().max(1000), assumptions: assumptionsSchema, adjustments: adjustmentsSchema });
const view = requireModule("budgeting");

export function registerBudgetPlanRoutes(app: Express) {
  app.get("/api/budget-plans", view, wrap(async (_req, res) => {
    res.json((await sql`SELECT v.*, b.name AS based_on_name, ${logins(sql)} FROM budget_versions v LEFT JOIN budget_versions b ON b.id = v.based_on ORDER BY CASE v.status WHEN 'approved' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, v.updated_at DESC` as any[]).map(summary));
  }));
  app.post("/api/budget-plans", view, wrap(async (req, res) => {
    const b = read(newPlan, req.body), by = who(req), now = Date.now(), base = b.fromId ? await find(b.fromId) : null, { assumptions: a, adjustments } = base ? inYears(JSON.parse(base.assumptions), JSON.parse(base.adjustments)) : { assumptions: startingAssumptions(), adjustments: {} };
    const [r] = await sql`INSERT INTO budget_versions (name, start_month, assumptions, adjustments, note, based_on, created_by, created_at, updated_by, updated_at, updated_by_id)
      VALUES (${b.name}, ${a.startMonth}, ${JSON.stringify(a)}, ${JSON.stringify(adjustments)}, ${""}, ${base?.id ?? null}, ${by}, ${now}, ${by}, ${now}, ${signIn(req)}) RETURNING id`;
    res.status(201).json(plan(await find(r.id)));
  }));
  app.get("/api/budget-plans/:id", view, wrap(async (req, res) => { res.json(plan(await find(String(req.params.id)))); }));
  app.patch("/api/budget-plans/:id", view, wrap(async (req, res) => {
    const b = read(change, req.body); { const own = inYears(b.assumptions, b.adjustments); b.assumptions = own.assumptions; b.adjustments = own.adjustments; } const adj = b.adjustments;
    await sql.begin(async (tx: any) => {
      const r = await find(String(req.params.id), tx, true);
      if (r.status !== "draft") fail("An approved budget can't be changed. Revise it to make a new draft.", 409);
      sameRevision(r, b.revision);
      await tx`UPDATE budget_versions SET name = ${b.name}, note = ${b.note.trim()}, start_month = ${b.assumptions.startMonth}, assumptions = ${JSON.stringify(b.assumptions)}, adjustments = ${JSON.stringify(adj)}, revision = revision + 1, updated_by = ${who(req)}, updated_at = ${Date.now()}, updated_by_id = ${signIn(req)} WHERE id = ${r.id}`;
    });
    res.json(plan(await find(String(req.params.id))));
  }));
  app.delete("/api/budget-plans/:id", view, wrap(async (req, res) => {
    const gone = await sql`DELETE FROM budget_versions WHERE id = ${Number(req.params.id)} AND status = 'draft' RETURNING id`;
    if (!gone.length) { await find(String(req.params.id)); fail("Only a draft can be deleted.", 409); }
    res.status(204).end();
  }));
  app.get("/api/budget-plans/:id/approval", view, wrap(async (req, res) => {
    const p = plan(await find(String(req.params.id))), a = p.assumptions, [now] = await sql`SELECT name FROM budget_versions WHERE status = 'approved'`;
    res.json({ handEntered: (await handEntered(sql, a, calculateBudget(a, p.adjustments))).length, replaces: now?.name ?? null });
  }));
  app.post("/api/budget-plans/:id/approve", view, wrap(async (req, res) => {
    await sql.begin(async (tx: any) => {
      await tx`LOCK TABLE budget_versions IN SHARE ROW EXCLUSIVE MODE`; // two approvals at once would leave two approved budgets
      const r = await find(String(req.params.id), tx);
      if (r.status !== "draft") fail("This budget is already approved.", 409);
      sameRevision(r, req.body?.revision);
      const p = plan(r), a = read(assumptionsSchema, p.assumptions), b = calculateBudget(a, p.adjustments), now = Date.now();
      const rows = b.lines.flatMap((l, sort) => b.months.map((month, i) => ({ version_id: r.id, month, line_code: l.code, line_name: l.name, line_group: l.group, stream: l.stream ?? null, sort, amount: l.amounts[i] })));
      for (let i = 0; i < rows.length; i += 500) await tx`INSERT INTO budget_version_lines ${tx(rows.slice(i, i + 500))}`;
      const replaced = await handEntered(tx, a, b);
      await tx`UPDATE budget_versions SET status = 'superseded' WHERE status = 'approved'`;
      await tx`UPDATE budget_versions SET status = 'approved', start_month = ${a.startMonth}, assumptions = ${JSON.stringify(a)}, adjustments = ${JSON.stringify(p.adjustments)}, approved_by = ${who(req)}, approved_at = ${now}, approved_by_id = ${signIn(req)}, replaced_lines = ${JSON.stringify(replaced)} WHERE id = ${r.id}`;
      await writeTargets(tx, r.id, r.name, a, b);
      await tagIncomeAccounts(tx);
    });
    res.json(plan(await find(String(req.params.id))));
  }));
  app.get("/api/budget-plans/:id/excel", view, wrap(async (req, res) => {
    const p = plan(await find(String(req.params.id)));
    await sendWorkbook(res, budgetWorkbook(p, calculateBudget(p.assumptions, p.adjustments)), (/budget/i.test(p.name) ? p.name : `Budget ${p.name}`).replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, ""), { start: 0, end: 0 });
  }));
  // The file to fill in, holding a budget's figures or, without `from`, the starting ones.
  app.get("/api/budget-file", view, wrap(async (req, res) => {
    const p = req.query.from ? plan(await find(String(req.query.from))) : null;
    await sendWorkbook(res, budgetFile(p ? `${p.name} – new`.slice(0, 80) : "New budget", p ? financialYears(p.assumptions) : startingAssumptions(), p?.adjustments ?? {}), "Budget-File", { start: 0, end: 0 } as any);
  }));
  // Reads a filled-in file. With `create` it becomes a new draft; without, only the check is returned.
  app.post("/api/budget-file", view, wrap(async (req, res) => {
    const data = String(req.body?.dataBase64 ?? ""), buf = Buffer.from(data.slice(data.indexOf(",") + 1), "base64");
    if (!buf.length) fail("Choose a file to upload.");
    if (buf.length > 5 * 1024 * 1024) fail("The file is larger than 5 MB.");
    const f = await readBudgetFile(buf), a = f.assumptions;
    if (a) f.adjustments = tidy(a, f.adjustments);
    if (!a) { res.json({ name: f.name, problems: f.problems } satisfies BudgetFileCheck); return; }
    if (req.body?.create !== true) {
      const b = calculateBudget(a, f.adjustments), year = (k: "income" | "ebitda" | "profit" | "cash") => r2(b.totals.slice(0, 12).reduce((s, t) => s + t[k], 0)), cells = (x: Record<string, object>) => Object.values(x).reduce((s, by) => s + Object.keys(by).length, 0);
      res.json({ name: f.name, problems: [], preview: { startMonth: a.startMonth, openingMonth: a.openingMonth, income: year("income"), ebitda: year("ebitda"), profit: year("profit"), cash: year("cash"), people: b.people[11], monthly: cells(a.monthly ?? {}), byHand: cells(f.adjustments) } } satisfies BudgetFileCheck); return;
    }
    const name = read(newPlan, { name: req.body?.name }).name, fileName = String(req.body?.fileName ?? "").trim().slice(0, 200) || null, by = who(req), now = Date.now();
    const [r] = await sql`INSERT INTO budget_versions (name, start_month, assumptions, adjustments, note, created_by, created_at, updated_by, updated_at, updated_by_id, file_name)
      VALUES (${name}, ${a.startMonth}, ${JSON.stringify(a)}, ${JSON.stringify(f.adjustments)}, ${""}, ${by}, ${now}, ${by}, ${now}, ${signIn(req)}, ${fileName}) RETURNING id`;
    res.status(201).json(plan(await find(r.id)));
  }));
  app.get("/api/budget-actuals", view, wrap(async (req: Request, res) => {
    const { from, to } = req.query as Record<string, string>;
    if (!MONTH.test(from) || !MONTH.test(to) || from > to) fail("Choose the first and last month.");
    res.json(await budgetActuals(from, to));
  }));
  app.get("/api/budget-account-links", view, wrap(async (_req, res) => {
    const streams = await sql`SELECT i.code, i.label AS name FROM definition_list_items i JOIN definition_lists d ON d.id = i.list_id WHERE d.list_key = 'income_stream' AND i.active = 1 ORDER BY i.sort_order`;
    res.json({ accounts: (await accounts()).map((a) => ({ code: a.code, name: a.name, type: a.type, line: linkOf(a) })), streams, costs: COST_LINES });
  }));
  app.put("/api/budget-account-links", view, wrap(async (req, res) => {
    const links = read(z.array(z.object({ code: z.string().min(1).max(40), line: z.string().max(60) })).max(1000), req.body?.links);
    await sql.begin(async (tx: any) => {
      const known = await accounts(tx), streams = new Set((await tx`SELECT i.code FROM definition_list_items i JOIN definition_lists d ON d.id = i.list_id WHERE d.list_key = 'income_stream'` as any[]).map((x) => x.code));
      for (const l of links) {
        const a = known.find((x) => x.code === l.code) ?? fail(`Account ${l.code} is no longer active. Reload the page.`, 409);
        if (l.line && !(a.type === "income" ? streams.has(l.line) : COST_LINES.some((c) => c.code === l.line))) fail(`Choose a budget line from the list for ${a.code} ${a.name}.`);
        await tx`INSERT INTO budget_account_links (account_code, line_code, updated_by, updated_at) VALUES (${l.code}, ${l.line}, ${who(req)}, ${Date.now()}) ON CONFLICT (account_code) DO UPDATE SET line_code = EXCLUDED.line_code, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
        if (a.type === "income") await tx`UPDATE chart_of_accounts SET income_stream_code = ${l.line || null} WHERE code = ${l.code}`;
      }
    });
    res.json({ ok: true });
  }));
}
