// Bank and M-Pesa matching: read the statement, match it with the ledger entries of that account, and close the month when nothing differs.
import type { Express, Request } from "express";
import { createHash } from "crypto";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { may, withAccess } from "./access-store";
import { notifyUserIds } from "./director";
import { duplicateRefMessage, findReferenceUse, isRealRef, normalizeRef } from "./payment-refs";
import { idOf, isDate, postJournal, signed } from "./payables";
import { companyDisplayName, drawCompanyHeaderName } from "./pdf";
import { ShopError, kes, n, r2, who, wrap } from "./shop";
import { drawReportEnd, nextPage, stampDate, stampFor } from "./stamp";
import type { AppEntry, BankLine, Matching, StatementColumn, StatementMap, StatementPreview } from "@shared/bank-matching";

const P = "/api/finance/bank-accounts/:id/matching";
const NEAR_DAYS = 4;
type Parsed = StatementPreview["lines"][number];

// ---------- reading the file ----------
const LOOKS: Record<StatementColumn, RegExp[]> = {
  date: [/completion time/i, /^(transaction|trans|tran|posting|post)\.? ?date/i, /date/i], reference: [/receipt ?no/i, /^(transaction|trans|tran)\.? ?(id|ref|no)/i, /ref/i, /cheque|chq/i],
  details: [/details|narrat|descript|particular|remark/i], in: [/paid ?in|money ?in|deposit|credit|\bcr\b/i], out: [/withdraw|paid ?out|money ?out|debit|\bdr\b/i], amount: [/^amount/i], balance: [/balance/i], status: [/status/i],
};
const text = (v: any): string => v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "object" ? text(v.result ?? v.text ?? (v.richText ?? []).map((x: any) => x.text).join("")) : String(v).trim();
function amountOf(v: any): number | null {
  if (typeof v === "number") return r2(v);
  const s = text(v), c = s.replace(/kes|kshs?|ksh|,|\s/gi, "");
  if (!c || c === "-") return null;
  const m = /^(\()?([+-]?)(\d*\.?\d+)\)?(dr|cr|-)?$/i.exec(c);
  if (!m) return null;
  return r2(Number(m[3]) * (m[1] || m[2] === "-" || /^(dr|-)$/i.test(m[4] ?? "") ? -1 : 1));
}
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
/** Day first, as banks in Kenya write it. */
function dateOf(v: any): string | null {
  const s = text(v); let m, y: string, mo: number, d: string;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s))) { y = m[1]; mo = Number(m[2]); d = m[3]; }
  else if ((m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})(?!\d)/.exec(s))) { d = m[1]; mo = Number(m[2]); y = m[3]; }
  else if ((m = /^(\d{1,2})[-/. ]?([a-z]{3})[a-z]*[-/., ]*(\d{4}|\d{2})(?!\d)/i.exec(s))) { d = m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = m[3]; }
  else return null;
  const iso = `${y.length === 2 ? `20${y}` : y}-${String(mo).padStart(2, "0")}-${d.padStart(2, "0")}`;
  return isDate(iso) ? iso : null;
}
function csvRows(t: string): string[][] {
  const first = t.split(/\r?\n/).slice(0, 30).join("\n"), sep = [",", ";", "\t"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0], rows: string[][] = [[]];
  let cell = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += c; i++; } else q = false; } else cell += c; }
    else if (c === '"' && !cell.trim()) { cell = ""; q = true; }
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = ""; }
    else if (c === "\n") { rows[rows.length - 1].push(cell.replace(/\r$/, "")); cell = ""; rows.push([]); }
    else cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows;
}
async function fileRows(name: string, base64: string): Promise<any[][]> {
  const buf = Buffer.from(base64.replace(/^data:[^,]*,/, ""), "base64");
  if (!buf.length) throw new ShopError("The file is empty.");
  if (buf.subarray(0, 2).toString() === "PK") {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf as any); } catch { throw new ShopError("The Excel file couldn't be opened. Save it again as .xlsx or CSV."); }
    const best = wb.worksheets.reduce((a, b) => (b.actualRowCount > (a?.actualRowCount ?? 0) ? b : a), wb.worksheets[0]), rows: any[][] = [];
    best?.eachRow({ includeEmpty: false }, (r) => { const v = r.values as any[]; rows.push(Array.from({ length: v.length - 1 }, (_, i) => v[i + 1] ?? "")); });
    return rows;
  }
  if (/\.(xls|pdf|docx?)$/i.test(name) || buf.subarray(0, 4).toString("hex") === "d0cf11e0") throw new ShopError("Use an Excel (.xlsx) or CSV file. Open the statement and save it as one of these.");
  return csvRows(buf.toString("utf8").replace(/^\uFEFF/, ""));
}
/** The heading row is the first one that names a date and an amount. */
function headingRow(rows: any[][]): number {
  const has = (r: any[], k: StatementColumn) => r.some((c) => { const t = text(c); return t.length < 40 && LOOKS[k].some((x) => x.test(t)); });
  return rows.findIndex((r) => r.filter((c) => text(c)).length >= 3 && has(r, "date") && (has(r, "in") || has(r, "out") || has(r, "amount")));
}
function guess(headers: string[]): StatementMap {
  const map: StatementMap = {}, used = new Set<string>();
  for (const k of ["date", "balance", "status", "reference", "details", "in", "out", "amount"] as StatementColumn[]) {
    for (const re of LOOKS[k]) { const h = headers.find((x) => x && !used.has(x) && re.test(x)); if (h) { map[k] = h; used.add(h); break; } }
  }
  if (map.in && map.out) delete map.amount;
  return map;
}
function readStatement(rows: any[][], saved: StatementMap | null, chosen: StatementMap | null): { headers: string[]; map: StatementMap; lines: Parsed[]; problem: string | null } {
  const at = headingRow(rows);
  if (at < 0) throw new ShopError("The headings were not found. The file needs a row with headings such as Date, Details, Paid in, Withdrawn and Balance.");
  const seen = new Map<string, number>(), headers = rows[at].map((c) => { const t = text(c).replace(/\s+/g, " "); const k = (seen.get(t) ?? 0) + 1; seen.set(t, k); return t && k > 1 ? `${t} (${k})` : t; });
  const fits = (m: StatementMap | null) => !!m && !!m.date && Object.values(m).every((h) => !h || headers.includes(h));
  const map = fits(chosen) ? chosen! : fits(saved) ? saved! : guess(headers), col = (k: StatementColumn) => (map[k] ? headers.indexOf(map[k]!) : -1);
  const c = { date: col("date"), reference: col("reference"), details: col("details"), in: col("in"), out: col("out"), amount: col("amount"), balance: col("balance"), status: col("status") };
  if (c.date < 0 || (c.amount < 0 && c.in < 0 && c.out < 0)) return { headers: headers.filter(Boolean), map, lines: [], problem: "Choose the Date column, and the columns for money in and money out." };
  let lines: Parsed[] = [], odd = 0;
  for (const r of rows.slice(at + 1)) {
    const v = (i: number) => (i < 0 ? null : r[i]), date = dateOf(v(c.date));
    if (c.status >= 0 && text(v(c.status)) && !/complete|success|posted|paid/i.test(text(v(c.status)))) continue; // failed or reversed attempts
    const inn = amountOf(v(c.in)), out = amountOf(v(c.out)), amount = c.amount >= 0 ? amountOf(v(c.amount)) ?? 0 : r2(Math.abs(inn ?? 0) - Math.abs(out ?? 0));
    if (!amount) continue;
    if (!date) { odd++; continue; } // totals at the foot of the page
    lines.push({ date, reference: text(v(c.reference)).slice(0, 80) || null, details: text(v(c.details)).replace(/\s+/g, " ").slice(0, 300), amount, balance: amountOf(v(c.balance)) });
  }
  // Some statements list the newest first. The balances show which way the file runs.
  const step = (a: Parsed, b: Parsed) => a.balance !== null && b.balance !== null && Math.abs(r2(a.balance + b.amount) - b.balance) < 0.01;
  let up = 0, down = 0; for (let i = 1; i < lines.length; i++) { if (step(lines[i - 1], lines[i])) up++; if (step(lines[i], lines[i - 1])) down++; }
  if (down > up || (up === down && lines.length > 1 && lines[0].date > lines[lines.length - 1].date)) lines = lines.reverse();
  return { headers: headers.filter(Boolean), map, lines, problem: lines.length ? null : odd ? "The dates in the chosen column couldn't be read. Choose another Date column." : "No payments were found with these columns." };
}
/** The same payment in two files gets the same key, so it is never added twice. */
function keysOf(lines: Parsed[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => { const k = [l.date, normalizeRef(l.reference), l.amount, l.balance ?? "", l.balance === null ? l.details.toUpperCase() : ""].join("|"), i = seen.get(k) ?? 0; seen.set(k, i + 1); return createHash("sha1").update(`${k}|${i}`).digest("hex"); });
}

// ---------- matching ----------
const account = async (id: number) => { const b = await storage.getBankAccount(id); if (!b) throw new ShopError("Bank account not found.", 404); return b; };
const setupOf = async (id: number) => { const [s] = await sql`SELECT map_json, start_date, start_balance::float8 AS start_balance FROM bank_match_setup WHERE bank_account_id = ${id}` as any[]; return s as { map_json: string | null; start_date: string; start_balance: number | null } | undefined; };
const monthEnd = (m: string) => { const [y, k] = m.split("-").map(Number); return new Date(Date.UTC(y, k, 0)).toISOString().slice(0, 10); };
const doneMonths = async (id: number) => new Set((await sql`SELECT statement_date FROM bank_reconciliations WHERE bank_account_id = ${id} AND status = 'completed'` as any[]).map((r) => String(r.statement_date).slice(0, 7)));
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** Ledger entries on the account since matching started. */
async function entriesOf(gl: number, from: string): Promise<(AppEntry & { codes: Set<string>; line: number | null })[]> {
  const rows = await sql`SELECT j.id, j.entry_number, j.entry_date, j.description, ROUND(SUM(l.debit - l.credit)::numeric, 2)::float8 AS amount, MAX(v.payment_reference) AS voucher, MAX(d.payload_json) AS payload, MAX(m.line_id) AS line
    FROM journal_entries j JOIN journal_entry_lines l ON l.journal_entry_id = j.id AND l.account_id = ${gl} LEFT JOIN payment_vouchers v ON v.journal_entry_id = j.id
      LEFT JOIN documents d ON j.source_module = 'receipts' AND d.id = j.source_id LEFT JOIN bank_matches m ON m.journal_entry_id = j.id AND m.gl_account_id = ${gl}
    WHERE j.status = 'posted' AND j.entry_date >= ${from} GROUP BY j.id HAVING ROUND(SUM(l.debit - l.credit)::numeric, 2) <> 0 ORDER BY j.entry_date, j.id` as any[];
  return rows.map((r) => {
    let ref = r.voucher ?? ""; try { ref += ` ${JSON.parse(r.payload || "{}").paymentReference ?? ""}`; } catch { /* old row */ }
    return { id: r.id, number: r.entry_number, date: r.entry_date, text: r.description, amount: r.amount, codes: codesIn(`${r.description} ${ref}`, ref), line: r.line };
  });
}
/** Codes: words of six or more letters and digits that hold a digit, such as an M-Pesa code or bank reference. */
function codesIn(t: string, exact = ""): Set<string> {
  const out = new Set((t.toUpperCase().match(/[A-Z0-9]{6,}/g) ?? []).filter((w) => /\d/.test(w) && !/^\d{4}(0[1-9]|1[0-2])\d{2}$/.test(w)));
  const e = normalizeRef(exact); if (isRealRef(e) && e.length >= 4) out.add(e);
  return out;
}
const lineCodes = (l: any) => codesIn(`${l.reference ?? ""} ${l.details}`, l.reference ?? "");
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400_000;

async function tick(tx: any, line: any, gl: number, ids: number[], how: string, by: string) {
  for (const id of ids) await tx`INSERT INTO bank_matches (line_id, journal_entry_id, gl_account_id) VALUES (${line.id}, ${id}, ${gl})`;
  await tx`UPDATE bank_statement_lines SET how = ${how}, matched_by = ${by}, matched_at = ${Date.now()} WHERE id = ${line.id}`;
}
/** Matches everything whose code and amount agree, and lets go of entries cancelled since. */
async function autoMatch(id: number, gl: number, from: string) {
  await sql.begin(async (tx: any) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`bank_match_${id}`}))`;
    const gone = await tx`DELETE FROM bank_matches m USING bank_statement_lines s WHERE s.id = m.line_id AND s.bank_account_id = ${id} AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.id = m.journal_entry_id AND j.status = 'posted') RETURNING m.line_id, s.day`;
    if (gone.length) {
      const lines = Array.from(new Set(gone.map((g: any) => g.line_id))) as number[];
      await tx`DELETE FROM bank_matches WHERE line_id IN ${tx(lines)}`;
      await tx`DELETE FROM bank_line_entries WHERE line_id IN ${tx(lines)}`;
      await tx`UPDATE bank_statement_lines SET how = NULL, matched_by = NULL, matched_at = NULL WHERE id IN ${tx(lines)}`;
      const ends = Array.from(new Set(gone.map((g: any) => monthEnd(String(g.day).slice(0, 7))))) as string[];
      const open = await tx`UPDATE bank_reconciliations SET status = 'in_progress', notes = 'A matched entry was cancelled after the month was completed.' WHERE bank_account_id = ${id} AND status = 'completed' AND statement_date >= ${ends.sort()[0]} RETURNING statement_date`;
      if (open.length) void tellAccounts(`A completed month is open again`, `An entry matched in ${monthName(String(open[0].statement_date).slice(0, 7))} was cancelled.`);
    }
    const lines = await tx`SELECT id, day, reference, details, amount::float8 AS amount FROM bank_statement_lines WHERE bank_account_id = ${id} AND how IS NULL AND held = 0 ORDER BY day, id`;
    if (!lines.length) return;
    const free = (await entriesOf(gl, from)).filter((e) => !e.line), byCode = new Map<string, typeof free>();
    for (const e of free) e.codes.forEach((c) => byCode.set(c, [...(byCode.get(c) ?? []), e]));
    const used = new Set<number>();
    for (const l of lines) for (const c of Array.from(lineCodes(l))) {
      const same = (byCode.get(c) ?? []).filter((e) => !used.has(e.id) && Math.sign(e.amount) === Math.sign(l.amount)), exact = same.find((e) => e.amount === l.amount);
      // One payment can clear several bills: together they make up the amount.
      const set = exact ? [exact] : same.length > 1 && r2(same.reduce((t, e) => t + e.amount, 0)) === l.amount ? same : [];
      if (!set.length) continue;
      set.forEach((e) => used.add(e.id));
      await tick(tx, l, gl, set.map((e) => e.id), "code", "CHAIMS");
      break;
    }
  });
}
async function tellAccounts(title: string, body: string) {
  const users = await withAccess((await storage.listUsers()).filter((u: any) => u.active) as any[]);
  await notifyUserIds(users.filter((u) => may(u, "FIN008")).map((u) => u.id), { category: "system", title, body, linkPath: "/finance/banking" });
}

const plain = ({ id, number, date, text, amount }: AppEntry): AppEntry => ({ id, number, date, text, amount });
async function view(id: number, asked?: string): Promise<Matching> {
  const b = await account(id), s = await setupOf(id), gl = b.glAccountId;
  if (s) await autoMatch(id, gl, s.start_date);
  const accounts = await sql`SELECT id, code, name FROM chart_of_accounts WHERE active = 1 AND kind = 'posting' AND blocked = 0 AND id <> ${gl} ORDER BY code` as any[];
  const all = s ? await sql`SELECT id, day, reference, details, amount::float8 AS amount, balance::float8 AS balance, how, matched_by FROM bank_statement_lines WHERE bank_account_id = ${id} ORDER BY day, id` as any[] : [];
  const rec = await sql`SELECT statement_date, statement_balance::numeric::float8 AS closing, status, completed_by, completed_at::float8 AS at, notes FROM bank_reconciliations WHERE bank_account_id = ${id}` as any[];
  const monthsWith = Array.from(new Set(all.map((l) => l.day.slice(0, 7)))).sort().reverse(), done = new Set(rec.filter((r) => r.status === "completed").map((r) => r.statement_date.slice(0, 7)));
  const month = asked && monthsWith.includes(asked) ? asked : monthsWith.find((m) => !done.has(m)) ?? monthsWith[0] ?? null, end = month ? monthEnd(month) : "9999-12-31";
  const entries = s ? await entriesOf(gl, s.start_date) : [], byLine = new Map<number, AppEntry[]>(); for (const e of entries) if (e.line) byLine.set(e.line, [...(byLine.get(e.line) ?? []), plain(e)]);
  // An entry matched with a line of a later month had not reached the bank by the end of this one, and the other way round.
  const dayOf = new Map(all.map((l) => [l.id, l.day])), upTo = all.filter((l) => l.day <= end), notAtBank = entries.filter((e) => e.date <= end && (!e.line || (dayOf.get(e.line) ?? "") > end));
  const early = upTo.filter((l) => l.how).reduce((t, l) => t + r2((byLine.get(l.id) ?? []).filter((e) => e.date > end).reduce((x, e) => x + e.amount, 0)), 0), openLines = upTo.filter((l) => !l.how);
  const free = notAtBank.filter((e) => !e.line), taken = new Set<number>();
  const lines: BankLine[] = upTo.filter((l) => l.day.slice(0, 7) === month || !l.how).map((l) => {
    const codes = l.how ? new Set<string>() : lineCodes(l), near = l.how ? [] : free.filter((e) => !taken.has(e.id) && e.amount === l.amount && days(e.date, l.day) <= NEAR_DAYS).sort((x, y) => days(x.date, l.day) - days(y.date, l.day));
    const suggestion = near[0] ?? null; if (suggestion) taken.add(suggestion.id);
    const same = l.how || suggestion ? null : free.find((e) => Array.from(e.codes).some((c) => codes.has(c))) ?? null;
    return { id: l.id, date: l.day, reference: l.reference, details: l.details, amount: l.amount, how: l.how, by: l.matched_by, entries: byLine.get(l.id) ?? [], suggestion: suggestion && plain(suggestion), sameCode: same && plain(same) };
  });
  const balanceAt = async (before: string, inclusive: boolean) => { const [r] = await sql`SELECT COALESCE(SUM(l.debit - l.credit), 0)::float8 AS t FROM journal_entries j JOIN journal_entry_lines l ON l.journal_entry_id = j.id WHERE l.account_id = ${gl} AND j.status = 'posted' AND ${inclusive ? sql`j.entry_date <= ${before}` : sql`j.entry_date < ${before}`}` as any[]; return r2(n(b.openingBalance) + n(r.t)); };
  const app = await balanceAt(end, true), last = upTo[upTo.length - 1], row = rec.find((r) => month && r.statement_date === end);
  const noBank = r2(notAtBank.reduce((t, e) => t + e.amount, 0)), noApp = r2(openLines.reduce((t, l) => t + l.amount, 0) + early), statement = row?.status === "completed" ? r2(row.closing) : last ? last.balance : null;
  const uploads = await sql`SELECT upload_id AS id, MAX(file_name) AS name, MAX(uploaded_by) AS by, MAX(uploaded_at)::float8 AS at, COUNT(*)::int AS lines FROM bank_statement_lines WHERE bank_account_id = ${id} GROUP BY upload_id ORDER BY 4 DESC` as any[];
  return {
    account: { id: b.id, name: b.name }, months: monthsWith.map((m) => ({ month: m, complete: done.has(m) })), month, complete: row?.status === "completed" ? { by: row.completed_by ?? "", at: row.at } : null, lines, missingInBank: notAtBank.map(plain),
    figures: { statement, app, notAtBank: noBank, notInApp: noApp, difference: statement === null ? null : r2(statement - (app - noBank + noApp)), startStatement: s?.start_balance ?? null, startApp: s ? await balanceAt(s.start_date, false) : app },
    uploads, accounts, note: row?.status !== "completed" ? row?.notes ?? null : null,
  };
}
const openLine = async (tx: any, bankId: number, lineId: number, matched: boolean) => {
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`bank_match_${bankId}`}))`;
  const [l] = await tx`SELECT id, day, reference, details, amount::float8 AS amount, how FROM bank_statement_lines WHERE id = ${lineId} AND bank_account_id = ${bankId}`;
  if (!l) throw new ShopError("Statement line not found.", 404);
  const [c] = await tx`SELECT 1 FROM bank_reconciliations WHERE bank_account_id = ${bankId} AND status = 'completed' AND statement_date = ${monthEnd(l.day.slice(0, 7))}`;
  if (c) throw new ShopError(`${monthName(l.day.slice(0, 7))} is complete. Reopen it first.`, 409);
  if (matched !== !!l.how) throw new ShopError(matched ? "This line is not matched." : "This line is already matched.", 409);
  return l;
};
const parse = <T extends z.ZodTypeAny>(s: T, v: unknown): z.output<T> => { const r = s.safeParse(v); if (!r.success) throw new ShopError(r.error.issues[0]?.message ?? "Check the details"); return r.data; };
const monthOf = (v: unknown) => { const m = String(v ?? ""); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new ShopError("Choose the month."); return m; };

export function registerBankMatchingRoutes(app: Express) {
  const can = requireModule("finance"), again = (req: Request, month?: string) => view(idOf(req), month ?? (typeof req.query.month === "string" ? req.query.month : undefined));
  app.get(P, can, wrap(async (req, res) => { res.json(await again(req)); }));

  // Reads the file and shows what was found. With save, the lines are added and matched.
  app.post(`${P}/statement`, can, wrap(async (req, res) => {
    const id = idOf(req), v = parse(z.object({ fileName: z.string().max(200), dataBase64: z.string({ error: "Choose the statement file" }).min(1, "Choose the statement file"), map: z.record(z.string(), z.string().optional()).nullish(), save: z.boolean().default(false) }), req.body);
    await account(id);
    const s = await setupOf(id), r = readStatement(await fileRows(v.fileName, v.dataBase64), s?.map_json ? JSON.parse(s.map_json) : null, (v.map as StatementMap) ?? null), keys = keysOf(r.lines);
    const known = new Set((keys.length ? await sql`SELECT line_key FROM bank_statement_lines WHERE bank_account_id = ${id} AND line_key IN ${sql(keys)}` as any[] : []).map((k) => k.line_key)), fresh = r.lines.map((l, i) => ({ l, k: keys[i] })).filter((x) => !known.has(x.k));
    const out: StatementPreview = { headers: r.headers, map: r.map, lines: r.lines.slice(0, 5), total: r.lines.length, added: fresh.length, from: r.lines[0]?.date ?? null, to: r.lines[r.lines.length - 1]?.date ?? null, problem: r.problem };
    if (!v.save) return void res.json(out);
    if (r.problem) throw new ShopError(r.problem);
    if (!fresh.length) throw new ShopError("Every line in this file is already in the app.", 409);
    const done = await doneMonths(id), shut = fresh.find((x) => done.has(x.l.date.slice(0, 7)));
    if (shut) throw new ShopError(`The file has new lines for ${monthName(shut.l.date.slice(0, 7))}, which is complete. Reopen it first.`, 409);
    const first = r.lines[0], up = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    await sql.begin(async (tx: any) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`bank_match_${id}`}))`;
      for (const { l, k } of fresh) await tx`INSERT INTO bank_statement_lines (bank_account_id, upload_id, file_name, uploaded_by, uploaded_at, day, reference, details, amount, balance, line_key) VALUES (${id}, ${up}, ${v.fileName}, ${who(req)}, ${Date.now()}, ${l.date}, ${l.reference}, ${l.details}, ${l.amount}, ${l.balance}, ${k}) ON CONFLICT DO NOTHING`;
      // Matching starts at the first line ever uploaded; an earlier statement moves the start back.
      const start = !s || first.date < s.start_date;
      await tx`INSERT INTO bank_match_setup (bank_account_id, map_json, start_date, start_balance) VALUES (${id}, ${JSON.stringify(r.map)}, ${first.date}, ${first.balance === null ? null : r2(first.balance - first.amount)})
        ON CONFLICT (bank_account_id) DO UPDATE SET map_json = EXCLUDED.map_json, start_date = ${start ? sql`EXCLUDED.start_date` : sql`bank_match_setup.start_date`}, start_balance = ${start ? sql`EXCLUDED.start_balance` : sql`bank_match_setup.start_balance`}`;
    });
    res.status(201).json({ ...await view(id), added: fresh.length });
  }));
  app.delete(`${P}/uploads/:upload`, can, wrap(async (req, res) => {
    const id = idOf(req), up = String(req.params.upload), rows = await sql`SELECT day, how FROM bank_statement_lines WHERE bank_account_id = ${id} AND upload_id = ${up}` as any[], done = await doneMonths(id);
    if (!rows.length) throw new ShopError("Statement not found.", 404);
    const shut = rows.find((r) => done.has(r.day.slice(0, 7)));
    if (shut) throw new ShopError(`${monthName(shut.day.slice(0, 7))} is complete. Reopen it first.`, 409);
    if (rows.some((r) => r.how === "recorded")) throw new ShopError("Entries were recorded from this statement, so it can't be removed. Cancel those entries first.", 409);
    await sql.begin(async (tx: any) => {
      await tx`DELETE FROM bank_matches WHERE line_id IN (SELECT id FROM bank_statement_lines WHERE bank_account_id = ${id} AND upload_id = ${up})`;
      await tx`DELETE FROM bank_statement_lines WHERE bank_account_id = ${id} AND upload_id = ${up}`;
      const [f] = await tx`SELECT day, amount, balance FROM bank_statement_lines WHERE bank_account_id = ${id} ORDER BY day, id LIMIT 1`;
      if (f) await tx`UPDATE bank_match_setup SET start_date = ${f.day}, start_balance = ${f.balance === null ? null : r2(n(f.balance) - n(f.amount))} WHERE bank_account_id = ${id}`;
      else await tx`DELETE FROM bank_match_setup WHERE bank_account_id = ${id}`;
    });
    res.json(await again(req));
  }));

  app.post(`${P}/match`, can, wrap(async (req, res) => {
    const id = idOf(req), v = parse(z.object({ lineId: z.number().int(), entryIds: z.array(z.number().int()).min(1, "Choose what it matches").max(200) }), req.body), b = await account(id), s = await setupOf(id);
    if (!s) throw new ShopError("Upload a statement first.", 409);
    await sql.begin(async (tx: any) => {
      const l = await openLine(tx, id, v.lineId, false), ids = Array.from(new Set(v.entryIds)), found = (await entriesOf(b.glAccountId, s.start_date)).filter((e) => ids.includes(e.id));
      if (found.length !== ids.length || found.some((e) => e.line)) throw new ShopError("One of the entries is already matched or was cancelled. Refresh the page.", 409);
      const t = r2(found.reduce((x, e) => x + e.amount, 0));
      if (t !== l.amount) throw new ShopError(`The chosen entries add up to ${kes(t)}, but the bank has ${kes(l.amount)}.`);
      await tick(tx, l, b.glAccountId, ids, "person", who(req));
    });
    res.json(await again(req));
  }));
  app.post(`${P}/unmatch`, can, wrap(async (req, res) => {
    const id = idOf(req), v = parse(z.object({ lineId: z.number().int() }), req.body);
    await sql.begin(async (tx: any) => {
      const l = await openLine(tx, id, v.lineId, true);
      if (l.how === "recorded") throw new ShopError("This entry was recorded from the statement. Cancel it under Journal entries instead.", 409);
      await tx`DELETE FROM bank_matches WHERE line_id = ${l.id}`;
      await tx`UPDATE bank_statement_lines SET how = NULL, matched_by = NULL, matched_at = NULL, held = 1 WHERE id = ${l.id}`; // a person decided, so it is not matched again by itself
    });
    res.json(await again(req));
  }));
  // Money on the statement that is not in the app: a bank charge, interest, or a payment with no bill.
  app.post(`${P}/record`, can, wrap(async (req, res) => {
    const id = idOf(req), v = parse(z.object({ lineId: z.number().int(), accountId: z.number({ error: "Choose the account" }).int(), description: z.string({ error: "Enter the description" }).trim().min(3, "Enter the description").max(200) }), req.body), b = await account(id);
    await sql.begin(async (tx: any) => {
      const l = await openLine(tx, id, v.lineId, false), ref = normalizeRef(l.reference), [a] = await tx`SELECT id FROM chart_of_accounts WHERE id = ${v.accountId} AND active = 1 AND id <> ${b.glAccountId}`;
      if (!a) throw new ShopError("Choose the account.");
      // A charge carries the code of the payment it belongs to, so only money in is checked.
      if (l.amount > 0) { const where = await findReferenceUse(ref); if (where) throw new ShopError(duplicateRefMessage(ref, where), 409); }
      const label = `${v.description}${l.reference ? ` (${l.reference})` : ""}`;
      const j = await postJournal(tx, { date: l.day, description: label, source: "bank-line", sourceId: l.id, by: who(req) }, [signed(b.glAccountId, l.amount, label), signed(a.id, -l.amount, label)]);
      await tx`INSERT INTO bank_line_entries (line_id, journal_entry_id, payment_reference) VALUES (${l.id}, ${j}, ${l.amount > 0 && isRealRef(ref) ? ref : null})`;
      await tick(tx, l, b.glAccountId, [j!], "recorded", who(req));
    });
    res.json(await again(req));
  }));

  app.post(`${P}/complete`, can, wrap(async (req, res) => {
    const id = idOf(req), month = monthOf(req.body?.month), m = await view(id, month);
    if (m.month !== month) throw new ShopError("There is no statement for this month.", 409);
    if (m.complete) throw new ShopError("This month is already complete.", 409);
    if (m.figures.statement === null) throw new ShopError("The statement has no balance column, so the month can't be checked. Upload a statement that shows the balance.", 409);
    const left = m.lines.filter((l) => !l.how).length;
    if (left) throw new ShopError(`${left} statement line${left === 1 ? " is" : "s are"} not matched yet.`, 409);
    if (m.figures.difference) throw new ShopError(`There is still a difference of ${kes(m.figures.difference)}.`, 409);
    const end = monthEnd(month);
    if (end >= new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)) throw new ShopError(`${monthName(month)} has not ended yet.`, 409);
    await sql`INSERT INTO bank_reconciliations (bank_account_id, statement_date, statement_balance, gl_balance, variance, status, completed_at, completed_by, created_at) VALUES (${id}, ${end}, ${m.figures.statement}, ${m.figures.app}, 0, 'completed', ${Date.now()}, ${who(req)}, ${Date.now()})
      ON CONFLICT (bank_account_id, statement_date) DO UPDATE SET statement_balance = EXCLUDED.statement_balance, gl_balance = EXCLUDED.gl_balance, variance = 0, status = 'completed', completed_at = EXCLUDED.completed_at, completed_by = EXCLUDED.completed_by, notes = NULL`;
    res.json(await view(id, month));
  }));
  app.post(`${P}/reopen`, can, wrap(async (req, res) => {
    const id = idOf(req), month = monthOf(req.body?.month);
    const rows = await sql`UPDATE bank_reconciliations SET status = 'in_progress', notes = ${`Reopened by ${who(req)}.`} WHERE bank_account_id = ${id} AND statement_date = ${monthEnd(month)} AND status = 'completed' RETURNING id` as any[];
    if (!rows.length) throw new ShopError("This month is not complete.", 409);
    res.json(await view(id, month));
  }));
  app.get(`${P}/report`, can, wrap(async (req, res) => {
    const m = await view(idOf(req), monthOf(req.query.month));
    if (!m.month) throw new ShopError("There is no statement for this month.", 404);
    res.setHeader("Content-Type", "application/pdf").setHeader("Content-Disposition", `inline; filename="bank-matching-${m.month}.pdf"`).send(await reportPdf(m));
  }));
}

async function reportPdf(m: Matching): Promise<Buffer> {
  const settings = await storage.getSettings(), stamp = m.complete ? await stampFor("bank_matching") : null;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 }), chunks: Buffer[] = [], dark = "#2a2118", muted = "#6b6157", rule = "#d9d0c4", title = `BANK MATCHING ${m.account.name}, ${monthName(m.month!)}`;
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    drawCompanyHeaderName(doc, companyDisplayName(settings), 50, 48, 270, "#b5502f");
    doc.fillColor(dark).font("Helvetica-Bold").fontSize(17).text("BANK MATCHING", 325, 50, { width: 220, align: "right" });
    doc.font("Helvetica").fontSize(10).fillColor(muted).text(`${m.account.name}\n${monthName(m.month!)}`, 325, 74, { width: 220, align: "right" });
    let y = 122; const f = m.figures, line = () => doc.moveTo(50, y).lineTo(545, y).strokeColor(rule).lineWidth(0.7).stroke();
    const fig = (l: string, v: string, bold = false) => { doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10.5).fillColor(dark).text(l, 50, y, { width: 350 }).text(v, 405, y, { width: 140, align: "right" }); y += 18; };
    fig(`Balance in the app, ${monthEnd(m.month!)}`, kes(f.app)); fig("Less: in the app but not at the bank yet", kes(f.notAtBank)); fig("Add: at the bank but not in the app", kes(f.notInApp)); fig("Balance expected at the bank", kes(r2(f.app - f.notAtBank + f.notInApp)), true);
    fig("Balance on the statement", f.statement === null ? "Not shown" : kes(f.statement), true); fig("Difference", f.difference === null ? "Not known" : f.difference ? kes(f.difference) : "None", true);
    doc.font("Helvetica").fontSize(10).fillColor(muted).text(m.complete ? `Completed by ${m.complete.by}, ${new Date(m.complete.at).toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "long", year: "numeric" })}` : "Not completed", 50, y); y += 22;
    const list = (head: string, rows: [string, string, number][]) => {
      if (!rows.length) return;
      if (y > 690) y = nextPage(doc, title);
      doc.font("Helvetica-Bold").fontSize(11).fillColor("#b5502f").text(head, 50, y); y += 16; line(); y += 6;
      for (const [d, t, a] of rows) {
        doc.font("Helvetica").fontSize(9); const h = doc.heightOfString(t || " ", { width: 320 }) + 6;
        if (y + h > 760) { y = nextPage(doc, title); doc.font("Helvetica").fontSize(9); }
        doc.fillColor(dark).text(d, 50, y, { width: 70 }).text(t, 125, y, { width: 320 }).text(a.toLocaleString("en-KE", { maximumFractionDigits: 2 }), 455, y, { width: 90, align: "right" }); y += h;
      }
      y += 12;
    };
    list("In the app but not at the bank yet", m.missingInBank.map((e) => [e.date, e.text, e.amount]));
    list("At the bank but not in the app", m.lines.filter((l) => !l.how).map((l) => [l.date, [l.reference, l.details].filter(Boolean).join("  "), l.amount]));
    list("Matched in the month", m.lines.filter((l) => l.how).map((l) => [l.date, [l.reference, l.details].filter(Boolean).join("  "), l.amount]));
    drawReportEnd(doc, y, stamp, () => nextPage(doc, title), stampDate(m.complete && Number(m.complete.at)));
    doc.end();
  });
}
