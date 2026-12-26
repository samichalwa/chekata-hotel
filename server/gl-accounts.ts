// Chart of accounts: the GL account card, what may be posted where, the Excel list, and reports people build themselves.
import type { Express, Request } from "express";
import ExcelJS from "exceljs";
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS, MODULE_LABELS } from "@shared/schema";
import { GL_CATEGORIES, GL_CONTROLS, GL_DIMENSION_RULES, GL_KINDS, GL_NORMALS, GL_STATUSES, GL_SUBLEDGERS, GL_TAX_GROUPS, REPORT_COLUMNS, REPORT_GROUPS, REPORT_LAYOUTS, REPORT_PERIODS, glLabel, glStatement, glUsualNormal, reportDates, type GlCard, type ReportDef, type ReportResult } from "@shared/gl-account";
import { parseReceiptPosting } from "@shared/receipt-posting";
import { CARD_ROWS } from "@shared/item-card";
import { requireModule, requireTablePermission } from "./auth";
import { hotelToday, officeAlert } from "./director";
import { mayRead, needs } from "./item-card";
import { companyDisplayName } from "./pdf";
import { baseUrl, n, r2, ShopError, str, who, wrap } from "./shop";
import { sql, storage } from "./storage";

const A = "/api/finance/accounts", R = "/api/finance/reports";
const has = (l: readonly (readonly [string, string])[], v: any) => l.some(([k]) => k === v);
const mayMoney = (req: Request) => mayRead(req, "finance", `${R}/trial-balance`);
const POSTED = sql`j.status = 'posted'`;

/** Where the set-up of other screens points at an account. The app posts to these without anyone choosing the account each time. */
const USES: [table: string, columns: string[], label: string][] = [
  ["bank_accounts", ["gl_account_id"], "Bank & cash accounts"], ["inventory_items", ["gl_asset_account_id", "gl_expense_account_id", "gl_cogs_account_id"], "Stock items"], ["suppliers", ["expense_account_id", "payable_account_id"], "Suppliers"],
  ["asset_categories", ["depreciation_expense_account_id", "accumulated_depreciation_account_id"], "Asset categories"], ["tenancy_leases", ["receivable_account_id", "income_account_id"], "Tenant leases"],
  ["settings", ["water_deposit_account_id", "electricity_income_account_id"], "Water & electricity settings"], ["shpms_link", ["receivable_account_id", "rent_income_account_id", "other_income_account_id", "deposit_account_id", "unpaid_account_id"], "Seanes Homes link"],
];
async function usesOf(id: number, system: boolean) {
  const out = await Promise.all(USES.map(async ([t, cols, label]) => {
    const [x] = await sql.unsafe(`SELECT COUNT(*)::int AS c FROM ${t} WHERE ${cols.map((c) => `${c} = ${Number(id)}`).join(" OR ")}`) as any[];
    return { label, count: x.c as number };
  }));
  const [shop] = await sql`SELECT * FROM shop_settings LIMIT 1` as any[];
  if (shop && new RegExp(`"(asset|cogs)AccountId"\\s*:\\s*${Number(id)}\\b`).test(typeof shop.data === "string" ? shop.data : JSON.stringify(shop))) out.push({ label: "Shop setup", count: 1 });
  const income = parseReceiptPosting((await storage.getSettings() as any).receiptPosting).income as Record<string, unknown>;
  if (Object.values(income).some((v) => Number(v) === id)) out.push({ label: "Receipt posting settings", count: 1 });
  return [...(system ? [{ label: "Entries the app makes itself", count: 1 }] : []), ...out.filter((x) => x.count)];
}

/** Which accounts add up into this one: everything below a Heading, or between a Begin-Total and its End-Total. */
function under(all: any[], a: any): any[] {
  if (a.kind === "begin_total" || a.kind === "end_total") {
    const list = [...all].sort((x, y) => x.code.localeCompare(y.code)), open: any[] = [];
    for (const x of list) {
      if (x.kind === "begin_total") open.push(x);
      if (x.kind === "end_total") { const b = open.pop(); if (b && (b.id === a.id || x.id === a.id)) return list.slice(list.indexOf(b) + 1, list.indexOf(x)); }
    }
    return [];
  }
  const out: any[] = [], seen = new Set([a.id]);
  for (const queue = [a.id]; queue.length;) { const p = queue.shift(); for (const x of all) if (x.parent_id === p && !seen.has(x.id)) { seen.add(x.id); out.push(x); queue.push(x.id); } }
  return out.sort((x, y) => x.code.localeCompare(y.code));
}

const TEXT: [key: string, column: string, label: string, max: number][] = [["code", "code", "Account code", 30], ["name", "name", "Account name", 160], ["description", "description", "Description", 500], ["category", "category", "Category", 80], ["subcategory", "subcategory", "Subcategory", 80],
  ["taxCode", "tax_code", "VAT reporting code", 40], ["postingGroup", "posting_group", "Posting group", 60], ["costCentre", "cost_centre", "Usual cost centre", 60], ["consolidationCode", "consolidation_code", "Consolidation account", 40], ["reportingLine", "reporting_line", "Reporting line", 120], ["incomeStreamCode", "income_stream_code", "Income stream", 60]];
const CHOICE: [key: string, column: string, label: string, list: readonly (readonly [string, string])[], empty: boolean][] = [["type", "type", "Type", ACCOUNT_TYPES.map((t) => [t, ACCOUNT_TYPE_LABELS[t]] as const), false], ["kind", "kind", "Account type", GL_KINDS, false], ["normal", "normal_balance", "Normal balance", GL_NORMALS, true],
  ["control", "control", "Control account", GL_CONTROLS, false], ["taxGroup", "tax_group", "VAT group", GL_TAX_GROUPS, true], ["subledger", "subledger", "Subledger", GL_SUBLEDGERS, true], ["costCentreRule", "cost_centre_rule", "Cost centre rule", GL_DIMENSION_RULES, false]];
const FLAG: [key: string, column: string, label: string][] = [["directPosting", "direct_posting", "Direct posting"], ["reconcile", "reconcile", "Reconcile"], ["audit", "audit", "Audit"]];

/** Creates (id 0) or changes an account. Only what is sent changes, and each change is kept. */
async function saveAccount(req: Request, id: number) {
  const b = (req.body ?? {}) as Record<string, any>, row: Record<string, any> = {}, all = await sql`SELECT * FROM chart_of_accounts` as any[];
  const cur = all.find((x) => x.id === id);
  if (id && !cur) throw new ShopError("Account not found", 404);
  for (const [k, c, , max] of TEXT) if (b[k] !== undefined) row[c] = str(b[k], max) || null;
  if (id ? row.code === null : !row.code) throw new ShopError("Enter the account code.");
  if (id ? row.name === null : !row.name) throw new ShopError("Enter the account name.");
  if (row.code) { const x = all.find((y) => y.id !== id && y.code.toUpperCase() === row.code.toUpperCase()); if (x) throw new ShopError(`Account code ${row.code} is already used by ${x.name}.`, 409); }
  if (cur?.is_system && row.code && row.code !== cur.code) throw new ShopError(`The app finds ${cur.code} ${cur.name} by its code, so the code can't be changed. You can change its name.`, 409);
  for (const [k, c, label, list, empty] of CHOICE) if (b[k] !== undefined) { const v = b[k] || null; if (v ? !has(list, v) : !empty) throw new ShopError(`Choose the ${label.toLowerCase()}.`); row[c] = v; }
  if (!id && !row.type) throw new ShopError("Choose the type.");
  if (cur?.is_system && row.type && row.type !== cur.type) throw new ShopError(`The app posts to ${cur.code} ${cur.name} itself, so its type can't be changed.`, 409);
  for (const [k, c] of FLAG) if (b[k] !== undefined) row[c] = b[k] ? 1 : 0;
  if (b.parentId !== undefined) {
    row.parent_id = Number(b.parentId) || null;
    const p = all.find((x) => x.id === row.parent_id);
    if (row.parent_id && !p) throw new ShopError("Choose the parent account.");
    if (p && p.type !== (row.type ?? cur?.type)) throw new ShopError(`${p.code} ${p.name} is ${ACCOUNT_TYPE_LABELS[p.type as "asset"] ?? p.type}. The parent must be the same type.`);
    for (let x = p, k = 0; x && k < 50; x = all.find((y) => y.id === x.parent_id), k++) if (x.id === id) throw new ShopError("An account can't sit under itself.");
  }
  const status = b.status ?? (b.active !== undefined ? (b.active ? (cur?.blocked ? "blocked" : "active") : "inactive") : undefined);
  if (status !== undefined) { if (!has(GL_STATUSES, status)) throw new ShopError("Choose the status."); row.active = status === "inactive" ? 0 : 1; row.blocked = status === "blocked" ? 1 : 0; }
  if (row.cost_centre && row.cost_centre !== cur?.cost_centre && !(await costCentres()).some((x) => x.code === row.cost_centre)) throw new ShopError("Choose the cost centre from the list.");

  const next = { ...cur, ...row };
  if (cur && next.kind !== "posting" && cur.kind === "posting") {
    const [e] = await sql`SELECT 1 FROM journal_entry_lines WHERE account_id = ${id} LIMIT 1`;
    if (e) throw new ShopError(`${cur.code} ${cur.name} already has entries, so it must stay a Posting account.`, 409);
  }
  // Closing an account the app itself posts to would stop sales, receipts or payments part-way.
  if (cur && ((next.blocked && !cur.blocked) || (next.kind !== "posting" && cur.kind === "posting"))) {
    const uses = await usesOf(id, !!cur.is_system);
    if (uses.length) throw new ShopError(`${cur.code} ${cur.name} is in use: ${uses.map((u) => u.label).join(", ")}. ${cur.is_system ? "It can't be blocked or made a total." : "Change those first."}`, 409);
  }

  const say = (c: string, v: any) => c === "parent_id" ? all.find((x) => x.id === v)?.code ?? "none" : FLAG.some(([, k]) => k === c) ? (v ? "Yes" : "No") : glLabel(CHOICE.find(([, k]) => k === c)?.[3] ?? [], v, "none");
  const label = (c: string) => c === "parent_id" ? "Parent account" : [...TEXT, ...CHOICE, ...FLAG].find((x) => x[1] === c)?.[2] ?? c;
  const state = (x: any) => (x.active ? (x.blocked ? "Blocked" : "Active") : "Inactive");
  const what = !cur ? ["Account created"] : [...Object.keys(row).filter((c) => !["active", "blocked"].includes(c) && (row[c] ?? null) !== (cur[c] ?? null)).map((c) => `${label(c)}: ${say(c, cur[c])} to ${say(c, row[c])}`), ...(state(cur) !== state(next) ? [`Status: ${state(cur)} to ${state(next)}`] : [])];
  const saved = await sql.begin(async (tx: any) => {
    const [x] = cur ? (Object.keys(row).length ? await tx`UPDATE chart_of_accounts SET ${tx(row)} WHERE id = ${id} RETURNING id` : [cur]) : await tx`INSERT INTO chart_of_accounts ${tx({ active: 1, is_system: 0, created_at: Date.now(), ...row })} RETURNING id`;
    if (what.length) await tx`INSERT INTO gl_account_changes (account_id, at, by_name, what) VALUES (${x.id}, ${Date.now()}, ${who(req)}, ${what.join("; ")})`;
    return x.id as number;
  });
  if (cur?.audit && what.length) void officeAlert("finance", { category: "general", title: `${cur.code} ${cur.name} was changed`, body: `${who(req)}. ${what.join("; ")}`, linkPath: "/finance" }, { excludeUserId: (req as any).user?.id, base: baseUrl() }).catch((e) => console.error("[gl] notify:", e));
  return storage.getChartOfAccount(saved);
}
const costCentres = async () => await sql`SELECT i.code, i.label FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = 'cost_centre' AND i.active = 1 ORDER BY i.sort_order, i.label` as any[];

async function card(req: Request, id: number): Promise<GlCard> {
  const all = await sql`SELECT * FROM chart_of_accounts` as any[], a = all.find((x) => x.id === id);
  if (!a) throw new ShopError("Account not found", 404);
  const money = mayMoney(req), normal = a.normal_balance ?? glUsualNormal(a.type), side = normal === "debit" ? 1 : -1, below = under(all, a), ids = [id, ...below.map((x) => x.id)], today = hotelToday();
  const [uses, changes, centres, months, entries, sums] = await Promise.all([usesOf(id, !!a.is_system),
    sql`SELECT at, by_name, what FROM gl_account_changes WHERE account_id = ${id} ORDER BY id DESC LIMIT ${CARD_ROWS}`, costCentres(),
    money ? sql`SELECT LEFT(j.entry_date, 7) AS month, SUM(l.debit::float8) AS debit, SUM(l.credit::float8) AS credit FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE l.account_id IN ${sql(ids)} AND ${POSTED} GROUP BY 1 ORDER BY 1` : [],
    // The running balance is worked out over every entry, then the latest are shown.
    money ? sql`SELECT * FROM (SELECT l.id, j.id AS entry_id, j.entry_number, j.entry_date, COALESCE(NULLIF(l.description, ''), j.description) AS description, j.source_module, l.debit::float8 AS debit, l.credit::float8 AS credit, SUM(l.debit::float8 - l.credit::float8) OVER (ORDER BY j.entry_date, l.id)::float8 AS running
      FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE l.account_id IN ${sql(ids)} AND ${POSTED}) x ORDER BY entry_date DESC, id DESC LIMIT ${CARD_ROWS}` : [],
    money && below.length ? sql`SELECT l.account_id, SUM(l.debit::float8 - l.credit::float8)::float8 AS v FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE l.account_id IN ${sql(ids)} AND ${POSTED} GROUP BY 1` : []]) as any[];
  let run = 0;
  const list = months.map((m: any) => { const net = r2(side * (m.debit - m.credit)); run = r2(run + net); return { month: m.month, debit: r2(m.debit), credit: r2(m.credit), net, balance: run }; });
  const p = all.find((x) => x.id === a.parent_id), net = (from: string) => r2(list.filter((m: any) => m.month >= from && m.month <= today.slice(0, 7)).reduce((t: number, m: any) => t + m.net, 0));
  return {
    id, code: a.code, name: a.name, description: a.description, type: a.type, system: !!a.is_system, status: a.active ? (a.blocked ? "blocked" : "active") : "inactive", kind: a.kind, category: a.category, subcategory: a.subcategory, normal, parentId: a.parent_id, parent: p ? `${p.code} · ${p.name}` : null,
    directPosting: !!a.direct_posting, control: a.control, taxGroup: a.tax_group, taxCode: a.tax_code, postingGroup: a.posting_group, subledger: a.subledger, costCentreRule: a.cost_centre_rule, costCentre: a.cost_centre, costCentreLabel: centres.find((x: any) => x.code === a.cost_centre)?.label ?? a.cost_centre,
    reconcile: !!a.reconcile, audit: !!a.audit, consolidationCode: a.consolidation_code, reportingLine: a.reporting_line, incomeStreamCode: a.income_stream_code,
    under: below.map((x) => { const v = sums.find((s: any) => s.account_id === x.id); return { id: x.id, code: x.code, name: x.name, kind: x.kind, balance: money ? r2(side * n(v?.v)) : null }; }), uses, changes: changes.map((c: any) => ({ at: Number(c.at), by: c.by_name, what: c.what })),
    money: money ? { balance: run, month: net(today.slice(0, 7)), year: net(today.slice(0, 4)), months: list.reverse().slice(0, CARD_ROWS), entries: entries.map((e: any) => ({ entryId: e.entry_id, number: e.entry_number, date: e.entry_date, description: e.description, source: e.source_module ?? "", debit: r2(e.debit), credit: r2(e.credit), balance: r2(side * e.running) })) } : needs("Financial reports", MODULE_LABELS.finance),
  };
}

// ---------- Excel ----------
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
async function book(title: string, note: string, head: string[], widths: number[], rows: { cells: (string | number | null)[]; bold?: boolean }[], numbersFrom: number, numbersTo = head.length) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(title.replace(/[\\/*?:[\]]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Report", { views: [{ state: "frozen", ySplit: 5 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "5:5" } });
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  ws.addRow([companyDisplayName(await storage.getSettings() as any)]).font = { bold: true, size: 14 }; ws.addRow([title]).font = { bold: true, size: 12 }; ws.addRow([note]); ws.addRow([]);
  const h = ws.addRow(head); h.font = { bold: true };
  h.eachCell((c, i) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECECEC" } }; c.border = { bottom: thin }; if (i > numbersFrom && i <= numbersTo) c.alignment = { horizontal: "right" }; });
  for (const r of rows) { const x = ws.addRow(r.cells); if (r.bold) x.font = { bold: true }; for (let i = numbersFrom + 1; i <= numbersTo; i++) x.getCell(i).numFmt = "#,##0.00;[Red]-#,##0.00"; }
  if (rows.length) ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: head.length } };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const send = (res: any, name: string, file: Buffer) => res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").setHeader("Cache-Control", "private, no-store").setHeader("Content-Disposition", `attachment; filename="${name.replace(/[^\w ().-]/g, "-")}.xlsx"`).send(file);

// ---------- custom reports ----------
const isDay = (v: any) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
function readDef(x: any): ReportDef {
  let d = x; if (typeof x === "string") try { d = JSON.parse(x); } catch { d = null; }
  if (!d || typeof d !== "object") throw new ShopError("That report can't be read.");
  if (!has(REPORT_LAYOUTS, d.layout)) throw new ShopError("Choose the layout.");
  if (!has(REPORT_PERIODS, d.period)) throw new ShopError("Choose the period.");
  if (!has(REPORT_GROUPS, d.groupBy)) throw new ShopError("Choose the groups.");
  const columns = REPORT_COLUMNS.map(([k]) => k as string).filter((k) => Array.isArray(d.columns) && d.columns.includes(k));
  if (d.layout === "summary" && !columns.length) throw new ShopError("Tick at least one column.");
  if (d.period === "dates") { if (!isDay(d.from) || !isDay(d.to)) throw new ShopError("Enter both dates."); if (d.from > d.to) throw new ShopError("The first date is after the last."); }
  return { layout: d.layout, period: d.period, groupBy: d.groupBy, columns, types: ACCOUNT_TYPES.filter((t) => Array.isArray(d.types) && d.types.includes(t)), accountIds: Array.from(new Set((Array.isArray(d.accountIds) ? d.accountIds : []).map(Number).filter((v: number) => Number.isInteger(v) && v > 0))).slice(0, 500) as number[],
    ...(d.period === "dates" ? { from: d.from, to: d.to } : {}), ...(d.costCentre ? { costCentre: str(d.costCentre, 60) } : {}), hideZero: d.hideZero !== false };
}
async function run(d: ReportDef): Promise<ReportResult> {
  const [from, to] = reportDates(d.period, hotelToday(), d.from, d.to), accounts = (await sql`SELECT * FROM chart_of_accounts ORDER BY code` as any[]).filter((a) => a.kind === "posting" && (!d.types.length && !d.accountIds.length || d.types.includes(a.type) || d.accountIds.includes(a.id)));
  if (!accounts.length) return { from, to, head: ["Account"], firstNumber: 1, rows: [], total: 0 };
  const ids = accounts.map((a) => a.id), centre = d.costCentre ? sql`AND l.cost_centre = ${d.costCentre}` : sql``, side = (a: any) => ((a.normal_balance ?? glUsualNormal(a.type)) === "debit" ? 1 : -1), order = (t: string) => ACCOUNT_TYPES.indexOf(t as "asset");
  accounts.sort((a, b) => order(a.type) - order(b.type) || a.code.localeCompare(b.code));
  if (d.layout === "entries") {
    const rows = await sql`SELECT j.entry_date, j.entry_number, l.account_id, COALESCE(NULLIF(l.description, ''), j.description) AS description, l.debit::float8 AS debit, l.credit::float8 AS credit FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id
      WHERE ${POSTED} AND l.account_id IN ${sql(ids)} AND j.entry_date BETWEEN ${from} AND ${to} ${centre} ORDER BY j.entry_date, j.id, l.id LIMIT 50000` as any[], by = new Map(accounts.map((a) => [a.id, a]));
    const out: ReportResult["rows"] = rows.map((r) => ({ kind: "row", cells: [r.entry_date, r.entry_number, `${by.get(r.account_id).code} ${by.get(r.account_id).name}`, r.description ?? "", r2(r.debit), r2(r.credit)] }));
    if (rows.length) out.push({ kind: "total", cells: ["Total", "", "", "", r2(rows.reduce((t, r) => t + r.debit, 0)), r2(rows.reduce((t, r) => t + r.credit, 0))] });
    return { from, to, head: ["Date", "Entry", "Account", "Description", "Debit", "Credit"], firstNumber: 4, rows: out, total: rows.length };
  }
  const sums = await sql`SELECT l.account_id, CASE WHEN j.entry_date < ${from} THEN '' ELSE LEFT(j.entry_date, 7) END AS month, SUM(l.debit::float8) AS debit, SUM(l.credit::float8) AS credit FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id
    WHERE ${POSTED} AND l.account_id IN ${sql(ids)} AND j.entry_date <= ${to} ${centre} GROUP BY 1, 2` as any[];
  const months: string[] = [];
  if (d.layout === "monthly") for (let t = new Date(`${from.slice(0, 7)}-01T00:00:00Z`); t.toISOString().slice(0, 7) <= to.slice(0, 7); t.setUTCMonth(t.getUTCMonth() + 1)) months.push(t.toISOString().slice(0, 7));
  if (months.length > 24) throw new ShopError("Month by month covers up to 24 months. Choose a shorter period.");
  const head = ["Code", "Account", ...(months.length ? [...months.map((m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })), "Total"] : d.columns.map((c) => glLabel(REPORT_COLUMNS, c)))];
  // Amounts are kept as debit less credit, so a total over mixed types still agrees, then shown on each group's usual side.
  const raw = (a: any) => {
    const own = sums.filter((s) => s.account_id === a.id), net = (l: any[]) => l.reduce((t, s) => t + s.debit - s.credit, 0), opening = net(own.filter((s) => !s.month)), moved = own.filter((s) => s.month);
    if (months.length) return [...months.map((m) => net(moved.filter((s) => s.month === m))), net(moved)];
    const v: Record<string, number> = { opening, debit: moved.reduce((t, s) => t + s.debit, 0), credit: moved.reduce((t, s) => t + s.credit, 0), net: net(moved), closing: opening + net(moved) };
    return d.columns.map((c) => v[c]);
  };
  const flat = (i: number) => !months.length && ["debit", "credit"].includes(d.columns[i]), show = (v: number[], s: number) => v.map((x, i) => r2(flat(i) ? x : s * x) || 0), add = (a: number[], b: number[]) => a.map((x, i) => x + b[i]);
  const used = accounts.map((a) => ({ a, v: raw(a), any: sums.some((s) => s.account_id === a.id && (Math.abs(s.debit) > 0.004 || Math.abs(s.credit) > 0.004)) })).filter((x) => !d.hideZero || x.any);
  const key = (a: any) => (d.groupBy === "type" ? ACCOUNT_TYPE_LABELS[a.type as "asset"] : d.groupBy === "category" ? `${ACCOUNT_TYPE_LABELS[a.type as "asset"]}: ${a.category ?? "no category"}` : ""), groups = new Map<string, typeof used>();
  for (const x of used) groups.set(key(x.a), [...(groups.get(key(x.a)) ?? []), x]);
  const rows: ReportResult["rows"] = [], zero = head.slice(2).map(() => 0); let all = zero;
  for (const [g, list] of Array.from(groups)) {
    if (g) rows.push({ kind: "group", cells: [g, "", ...head.slice(2).map(() => "")] });
    let t = zero; for (const x of list) { rows.push({ kind: "row", cells: [x.a.code, x.a.name, ...show(x.v, side(x.a))] }); t = add(t, x.v); }
    if (g) rows.push({ kind: "total", cells: [`Total ${g}`, "", ...show(t, glUsualNormal(list[0].a.type) === "debit" ? 1 : -1)] });
    all = add(all, t);
  }
  // One overall total only makes sense when every account sits on the same side.
  const types = new Set(accounts.map((x) => glUsualNormal(x.type)));
  if (used.length && (types.size === 1 ? groups.size > 1 || !d.groupBy || d.groupBy === "none" : true)) {
    const pl = accounts.every((x) => ["income", "expense"].includes(x.type));
    if (types.size === 1) rows.push({ kind: "total", cells: ["Total", "", ...show(all, Array.from(types)[0] === "debit" ? 1 : -1)] });
    else if (pl) rows.push({ kind: "total", cells: ["Net profit", "", ...show(all, -1).map((v, i) => (flat(i) ? "" : v))] });
    else rows.push({ kind: "total", cells: ["Debits less credits", "", ...show(all, 1).map((v, i) => (flat(i) ? r2(all[i]) : v))] });
  }
  return { from, to, head, firstNumber: 2, rows, total: used.length };
}

export function registerGlAccountRoutes(app: Express) {
  const can = requireModule("finance"), write = [can, requireTablePermission("finance.chart_of_accounts")], idOf = (req: Request) => Number(req.params.id) || -1;
  app.get(`${A}/options`, can, wrap(async (_req, res) => { res.json({ costCentres: await costCentres() }); }));
  app.get(`${A}/export.xlsx`, can, wrap(async (req, res) => {
    const all = await sql`SELECT * FROM chart_of_accounts ORDER BY code` as any[], money = mayMoney(req), code = new Map(all.map((a) => [a.id, a.code])), centres = await costCentres();
    const bal = new Map(money ? (await sql`SELECT l.account_id, SUM(l.debit::float8 - l.credit::float8)::float8 AS v FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE ${POSTED} GROUP BY 1` as any[]).map((x) => [x.account_id, x.v as number]) : []), yes = (v: any) => (v ? "Yes" : "No");
    const head = ["Code", "Account name", "Description", "Type", "Statement", "Account type", "Parent", "Category", "Subcategory", "Normal balance", "Status", "Direct posting", "Control account", "Subledger", "Posting group", "VAT group", "VAT reporting code", "Cost centre rule", "Usual cost centre", "Reconcile", "Audit", "Consolidation account", "Reporting line", ...(money ? ["Balance (KES)"] : [])];
    const rows = all.map((a) => { const normal = a.normal_balance ?? glUsualNormal(a.type), v = [a, ...(a.kind === "posting" ? [] : under(all, a))].reduce((t, x) => t + (bal.get(x.id) ?? 0), 0);
      return { bold: a.kind !== "posting", cells: [a.code, a.name, a.description ?? "", ACCOUNT_TYPE_LABELS[a.type as "asset"] ?? a.type, glStatement(a.type), glLabel(GL_KINDS, a.kind), code.get(a.parent_id) ?? "", a.category ?? "", a.subcategory ?? "", glLabel(GL_NORMALS, normal), a.active ? (a.blocked ? "Blocked" : "Active") : "Inactive", yes(a.direct_posting), a.control === "none" ? "No" : glLabel(GL_CONTROLS, a.control), a.subledger ? glLabel(GL_SUBLEDGERS, a.subledger) : "", a.posting_group ?? "", a.tax_group ? glLabel(GL_TAX_GROUPS, a.tax_group) : "", a.tax_code ?? "", glLabel(GL_DIMENSION_RULES, a.cost_centre_rule), centres.find((c) => c.code === a.cost_centre)?.label ?? "", yes(a.reconcile), yes(a.audit), a.consolidation_code ?? "", a.reporting_line ?? "", ...(money ? [r2((normal === "debit" ? 1 : -1) * v)] : [])] }; });
    send(res, `Chart of accounts ${hotelToday()}`, await book("Chart of accounts", `As at ${hotelToday()}. ${money ? "Balances are on each account's normal side." : ""}`, head, [10, 34, 30, 11, 18, 13, 10, 22, 20, 14, 10, 14, 20, 18, 16, 20, 18, 16, 20, 11, 9, 22, 24, 18], rows, money ? 23 : head.length));
  }));
  app.get(`${A}/entries/:id`, can, wrap(async (req, res) => {
    if (!mayMoney(req)) throw new ShopError(`You can't see entries. ${needs("Financial reports", MODULE_LABELS.finance).needs}`, 403);
    const [j] = await sql`SELECT * FROM journal_entries WHERE id = ${idOf(req)}` as any[]; if (!j) throw new ShopError("Entry not found", 404);
    const lines = await sql`SELECT a.code, a.name, l.debit::float8 AS debit, l.credit::float8 AS credit, COALESCE(l.description, '') AS description FROM journal_entry_lines l LEFT JOIN chart_of_accounts a ON a.id = l.account_id WHERE l.journal_entry_id = ${j.id} ORDER BY l.id`;
    res.json({ number: j.entry_number, date: j.entry_date, description: j.description, by: j.created_by, lines });
  }));
  app.get(`${A}/:id/card`, can, wrap(async (req, res) => { res.json(await card(req, idOf(req))); }));
  app.post(A, ...write, wrap(async (req, res) => { res.status(201).json(await saveAccount(req, 0)); }));
  app.patch(`${A}/:id`, ...write, wrap(async (req, res) => { res.json(await saveAccount(req, idOf(req))); }));
  app.delete(`${A}/:id`, ...write, wrap(async (req, res) => {
    const id = idOf(req), a = await storage.getChartOfAccount(id); if (!a) throw new ShopError("Account not found", 404);
    const [e] = await sql`SELECT EXISTS (SELECT 1 FROM journal_entry_lines WHERE account_id = ${id}) AS used, EXISTS (SELECT 1 FROM chart_of_accounts WHERE parent_id = ${id}) AS parent,
      EXISTS (SELECT 1 FROM purchase_order_lines WHERE account_id = ${id} UNION ALL SELECT 1 FROM purchase_requisition_lines WHERE account_id = ${id} UNION ALL SELECT 1 FROM payment_vouchers WHERE expense_account_id = ${id} UNION ALL SELECT 1 FROM supplier_bill_lines WHERE account_id = ${id}) AS docs` as any[], uses = await usesOf(id, !!a.isSystem);
    const why = e.used ? "has posted entries" : e.docs ? "is on orders, bills or vouchers" : e.parent ? "has accounts under it" : uses.length ? `is in use: ${uses.map((u) => u.label).join(", ")}` : "";
    if (why) throw new ShopError(`${a.code} ${a.name} ${why}, so it can't be deleted.${a.isSystem ? "" : " Set its status to Inactive instead."}`, 409);
    await sql.begin(async (tx: any) => { await tx`DELETE FROM gl_account_changes WHERE account_id = ${id}`; await tx`DELETE FROM chart_of_accounts WHERE id = ${id}`; });
    res.status(204).end();
  }));

  app.get(`${R}/general-ledger`, can, wrap(async (req, res) => {
    const { from, to } = req.query; if (!isDay(from) || !isDay(to)) throw new ShopError("Enter both dates.");
    res.json({ lines: (await storage.getGeneralLedger(from as string, to as string)).lines });
  }));

  const C = `${R}/custom`, me = (req: Request) => (req as any).user;
  const own = async (req: Request) => { const [x] = await sql`SELECT * FROM finance_reports WHERE id = ${idOf(req)}` as any[]; if (!x) throw new ShopError("Report not found", 404); if (x.user_id !== me(req).id && !me(req).isAdmin) throw new ShopError(`Only ${x.by_name}, who made this report, or an administrator can change it.`, 403); return x; };
  const nameOf = async (req: Request, id: number) => { const name = str(req.body?.name, 80); if (!name) throw new ShopError("Enter the report name."); if ((await sql`SELECT 1 FROM finance_reports WHERE LOWER(name) = LOWER(${name}) AND id <> ${id}`).length) throw new ShopError(`There is already a report called ${name}.`, 409); return name; };
  app.get(C, can, wrap(async (req, res) => { res.json((await sql`SELECT * FROM finance_reports ORDER BY LOWER(name)` as any[]).map((x) => ({ id: x.id, name: x.name, by: x.by_name, mine: x.user_id === me(req).id || !!me(req).isAdmin, def: JSON.parse(x.def) }))); }));
  app.get(`${C}/run`, can, wrap(async (req, res) => { const r = await run(readDef(req.query.def)); res.json({ ...r, rows: r.rows.length > 201 ? [...r.rows.slice(0, 200), r.rows[r.rows.length - 1]] : r.rows }); }));
  app.get(`${C}/run.xlsx`, can, wrap(async (req, res) => {
    const d = readDef(req.query.def), r = await run(d), title = str(req.query.name, 80) || "Custom report", centre = d.costCentre ? (await costCentres()).find((c) => c.code === d.costCentre)?.label ?? d.costCentre : "";
    send(res, `${title} ${r.from} to ${r.to}`, await book(title, `${r.from} to ${r.to}.${centre ? ` Cost centre: ${centre}.` : ""} Amounts in KES.`, r.head, r.head.map((h, i) => (i >= r.firstNumber ? 16 : h === "Code" ? 24 : h === "Date" || h === "Entry" ? 14 : 40)), r.rows.map((x) => ({ cells: x.cells, bold: x.kind !== "row" })), r.firstNumber));
  }));
  app.post(C, can, wrap(async (req, res) => { const name = await nameOf(req, 0), def = readDef(req.body?.def); const [x] = await sql`INSERT INTO finance_reports (name, def, user_id, by_name, at) VALUES (${name}, ${JSON.stringify(def)}, ${me(req).id}, ${who(req)}, ${Date.now()}) RETURNING id`; res.status(201).json({ id: x.id }); }));
  app.patch(`${C}/:id`, can, wrap(async (req, res) => { const x = await own(req), name = await nameOf(req, x.id), def = readDef(req.body?.def); await sql`UPDATE finance_reports SET name = ${name}, def = ${JSON.stringify(def)}, at = ${Date.now()} WHERE id = ${x.id}`; res.json({ id: x.id }); }));
  app.delete(`${C}/:id`, can, wrap(async (req, res) => { const x = await own(req); await sql`DELETE FROM finance_reports WHERE id = ${x.id}`; res.status(204).end(); }));
}
