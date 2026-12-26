// Integrity Suspense. When a check finds money that Finance doesn't agree with, the difference is posted to the right account and the other
// side goes to the Integrity Suspense account, once per problem. Someone then clears it with a normal journal.
import type { Express } from "express";
import { postingProblem } from "@shared/gl-account";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { ShopError, baseUrl, kes, n, r2, str, who, wrap } from "./shop";
import { hotelToday, officeAlert } from "./director";
import { moneyDate } from "./settlements";
import { oneAtATime } from "./guards";
import { idOf } from "./payables";

export const SUSPENSE_CODE = "2990", SUSPENSE_NAME = "Integrity Suspense";
/** `lines`: signed amounts for the accounts that should have been posted (plus is a debit). `why`: the reason nothing can be posted. `journal`: complete this journal instead of posting a new one. */
export type Issue = { key: string; lines?: { accountId: number; amount: number }[]; why?: string; journal?: { id: number; amount: number }; amount?: number };
type Found = { label: string; detail: string; link?: string; issue?: Issue };
export type Posted = { item: string; amount: number; number: string };

export async function suspenseAccount(q: any = sql): Promise<{ id: number }> {
  const [a] = await q`SELECT id FROM chart_of_accounts WHERE code = ${SUSPENSE_CODE} AND active = 1`;
  if (!a) throw new ShopError(`Account ${SUSPENSE_CODE} ${SUSPENSE_NAME} is missing or inactive in Finance.`, 409);
  return a;
}
const side = (v: number) => (v >= 0 ? "debit" : "credit"), dr = (accountId: number, v: number, description: string) => ({ accountId, debit: v > 0 ? r2(v) : 0, credit: v < 0 ? r2(-v) : 0, description });
/** A cleared item opens again when the journal that cleared it is cancelled. An item inside a journal goes with that journal. */
async function refresh() {
  await sql`UPDATE integrity_suspense s SET status = 'open', cleared_journal_id = NULL, cleared_note = NULL, cleared_by = NULL, cleared_at = NULL FROM journal_entries j WHERE s.status = 'cleared' AND j.id = s.cleared_journal_id AND j.status = 'cancelled'`;
  await sql`UPDATE integrity_suspense s SET status = 'reversed', cleared_at = ${Date.now()}, cleared_note = 'The journal was cancelled' FROM journal_entries j WHERE s.status IN ('open', 'cleared') AND j.id = s.journal_entry_id AND j.status = 'cancelled'`;
}

async function post(id: number, title: string, f: Found, by: string): Promise<Posted | null> {
  const i = f.issue!, sus = await suspenseAccount();
  if (i.journal) {
    const done = await sql.begin(async (tx: any) => {
      const [j] = await tx`SELECT j.id, j.entry_number, j.entry_date, p.status AS period, p.name FROM journal_entries j LEFT JOIN accounting_periods p ON p.id = j.period_id WHERE j.id = ${i.journal!.id} FOR UPDATE OF j`;
      if (j?.period === "closed") throw new ShopError(`Its period "${j.name}" is closed.`);
      const [{ d }] = await tx`SELECT COALESCE(SUM(debit::float8 - credit::float8), 0) AS d FROM journal_entry_lines WHERE journal_entry_id = ${j.id}`, x = dr(sus.id, -r2(n(d)), title);
      await tx`INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit, credit, description) VALUES (${j.id}, ${sus.id}, ${x.debit}, ${x.credit}, ${`Difference: ${f.label}`})`;
      await tx`UPDATE integrity_suspense SET status = 'open', journal_entry_id = ${j.id}, in_place = 1, why = NULL, amount = ${Math.abs(n(d))}, side = ${side(n(d))}, account_name = 'Added to the journal itself' WHERE id = ${id}`;
      return { item: f.label, amount: Math.abs(n(d)), number: j.entry_number };
    });
    return done;
  }
  const lines = i.lines!.filter((l) => Math.abs(l.amount) > 0.004), total = r2(lines.reduce((t, l) => t + l.amount, 0)), text = `Integrity check: ${f.label}`;
  const names = await sql`SELECT id, code, name FROM chart_of_accounts WHERE id IN ${sql(lines.map((l) => l.accountId))} ORDER BY code` as any[];
  const j = await storage.postJournalEntry({ entryDate: hotelToday(), description: text, sourceModule: "integrity", sourceId: id, createdBy: by, createdAt: Date.now() } as any, [...lines.map((l) => dr(l.accountId, l.amount, f.detail.slice(0, 200))), dr(sus.id, -total, `${SUSPENSE_NAME}: ${title}`)]);
  await sql`UPDATE integrity_suspense SET status = 'open', journal_entry_id = ${j.id}, why = NULL, amount = ${Math.abs(total)}, side = ${side(total)}, account_id = ${lines[0].accountId}, account_name = ${names.map((a) => `${a.code} ${a.name}`).join(", ")} WHERE id = ${id}`;
  return { item: f.label, amount: Math.abs(total), number: j.entryNumber };
}

/** Posts what is new, notes what is already posted, and leaves out what has been cleared. */
export async function park<T extends Found>(checkId: string, title: string, items: T[], by: string, posted: Posted[]): Promise<T[]> {
  await refresh();
  const rows = await sql`SELECT s.*, j.entry_number FROM integrity_suspense s LEFT JOIN journal_entries j ON j.id = s.journal_entry_id WHERE s.check_id = ${checkId} AND s.status IN ('not_posted', 'open', 'cleared')` as any[];
  const seen = new Map<string, any>(), out: T[] = [];
  for (const f of items) {
    if (!f.issue) { out.push(f); continue; }
    const { issue, ...shown } = f, key = issue.key;
    let row = seen.get(key) ?? rows.find((x) => x.issue_key === key);
    if (!row) {
      const amount = Math.abs(issue.amount ?? issue.journal?.amount ?? (issue.lines ?? []).reduce((t, l) => t + l.amount, 0));
      [row] = await sql`INSERT INTO integrity_suspense (check_id, issue_key, title, issue, detail, link, amount, status, why, found_at, found_by) VALUES (${checkId}, ${key}, ${title}, ${f.label}, ${f.detail}, ${f.link ?? null}, ${amount}, 'not_posted', ${issue.why ?? null}, ${Date.now()}, ${by})
        ON CONFLICT DO NOTHING RETURNING *` as any[];
      if (!row) { out.push(shown as T); continue; }
    }
    if (row.status === "not_posted" && !seen.has(key)) {
      if (issue.why) { if (row.why !== issue.why) await sql`UPDATE integrity_suspense SET why = ${issue.why} WHERE id = ${row.id}`; row.why = issue.why; }
      else try { const p = await post(row.id, title, f, by); if (p) { posted.push(p); row = { ...row, status: "open", entry_number: p.number }; } }
      catch (e: any) { row.why = e?.message ?? "Finance refused the entry."; await sql`UPDATE integrity_suspense SET why = ${row.why} WHERE id = ${row.id}`; }
    }
    seen.set(key, row);
    if (row.status === "cleared") continue;
    if (row.fixed_at) await sql`UPDATE integrity_suspense SET fixed_at = NULL WHERE id = ${row.id}`;
    out.push({ ...shown, detail: `${f.detail} ${row.status === "open" ? `Posted to ${SUSPENSE_NAME}, journal ${row.entry_number}.` : `Not posted to ${SUSPENSE_NAME}: ${row.why}`}` } as T);
  }
  // No longer found: the record itself was put right, so the temporary entry should come out.
  for (const x of rows) if (!seen.has(x.issue_key)) {
    if (x.status === "not_posted") await sql`UPDATE integrity_suspense SET status = 'fixed', fixed_at = ${Date.now()} WHERE id = ${x.id}`;
    else if (x.status === "open" && !x.in_place && !x.fixed_at) await sql`UPDATE integrity_suspense SET fixed_at = ${Date.now()} WHERE id = ${x.id}`;
  }
  return out;
}
export async function tellPosted(posted: Posted[], by: string) {
  if (!posted.length) return;
  const total = kes(posted.reduce((t, p) => t + p.amount, 0));
  await officeAlert("integrity", { category: "general", title: `${posted.length} difference${posted.length === 1 ? "" : "s"} posted to ${SUSPENSE_NAME}: ${total}`, body: `Found by the integrity checks (${by}). Post the correcting journal for each one.`, linkPath: "/integrity/suspense", page: "/integrity/suspense",
    lines: posted.map((p) => `${p.item}: ${kes(p.amount)}, journal ${p.number}`) }, { base: baseUrl() });
}
/** Receipts whose missing amount was already dealt with through suspense must not post again. */
export async function receiptCleared(docId: number): Promise<boolean> {
  await refresh();
  return !!(await sql`SELECT 1 FROM integrity_suspense WHERE issue_key LIKE ${`A1:${docId}:%`} AND status = 'cleared' LIMIT 1` as any[]).length;
}

const STATUS: Record<string, string> = { not_posted: "Not posted", open: "To correct", cleared: "Corrected", reversed: "Reversed", fixed: "Fixed at source" };
async function report() {
  await refresh();
  const sus = await suspenseAccount();
  const rows = await sql`SELECT s.*, j.entry_number, j.entry_date, c.entry_number AS cleared_number FROM integrity_suspense s LEFT JOIN journal_entries j ON j.id = s.journal_entry_id LEFT JOIN journal_entries c ON c.id = s.cleared_journal_id
    ORDER BY CASE s.status WHEN 'open' THEN 0 WHEN 'not_posted' THEN 1 ELSE 2 END, s.id DESC LIMIT 1000` as any[];
  const [{ b }] = await sql`SELECT COALESCE(SUM(l.credit::float8 - l.debit::float8), 0) AS b FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE j.status = 'posted' AND l.account_id = ${sus.id}` as any[];
  const items = rows.map((x) => ({ id: x.id, checkId: x.check_id, check: x.title, issue: x.issue, detail: x.detail, link: x.link, amount: r2(n(x.amount)), postedTo: x.account_name, side: x.side as "debit" | "credit" | null, status: x.status as string, statusLabel: x.status === "open" && x.fixed_at ? "Fixed, reverse the entry" : STATUS[x.status], why: x.why,
    journal: x.entry_number, date: x.entry_date, foundAt: Number(x.found_at), foundBy: x.found_by, fixed: x.status === "open" && !!x.fixed_at, clearedJournal: x.cleared_number, clearedBy: x.cleared_by, clearedAt: x.cleared_at ? Number(x.cleared_at) : null, note: x.cleared_note }));
  const open = items.filter((x) => x.status === "open");
  return { account: `${SUSPENSE_CODE} ${SUSPENSE_NAME}`, balance: r2(n(b)), open: r2(open.reduce((t, x) => t + (x.side === "debit" ? 1 : -1) * x.amount, 0)), items };
}
/** Hand-posted journals that could be the correction for this item: the other side of suspense, with enough not yet used. */
async function candidates(x: any) {
  const sus = await suspenseAccount(), sign = x.side === "debit" ? 1 : -1;
  const rows = await sql`SELECT j.id, j.entry_number, j.entry_date, j.description, SUM(l.debit::float8 - l.credit::float8) * ${sign}::int AS amount, COALESCE((SELECT SUM(s.amount) FROM integrity_suspense s WHERE s.cleared_journal_id = j.id AND s.status = 'cleared'), 0)::float8 AS used
    FROM journal_entries j JOIN journal_entry_lines l ON l.journal_entry_id = j.id WHERE j.status = 'posted' AND l.account_id = ${sus.id} AND j.source_module <> 'integrity' AND j.id NOT IN (SELECT journal_entry_id FROM integrity_suspense WHERE in_place = 1 AND journal_entry_id IS NOT NULL) GROUP BY j.id ORDER BY j.id DESC LIMIT 200` as any[];
  return rows.filter((r) => n(r.amount) - n(r.used) >= n(x.amount) - 0.01).map((r) => ({ id: r.id, number: r.entry_number, date: r.entry_date, description: r.description }));
}

export function registerSuspenseRoutes(app: Express) {
  const M = requireModule("integrity"), U = "/api/integrity/suspense";
  const one = async (id: number) => { await refresh(); const [x] = await sql`SELECT * FROM integrity_suspense WHERE id = ${id}` as any[]; if (!x) throw new ShopError("Item not found", 404); return x; };
  const mustBeOpen = (x: any) => { if (x.status !== "open") throw new ShopError(`This item is ${(STATUS[x.status] ?? x.status).toLowerCase()}.`, 409); };
  app.get(U, M, wrap(async (_req, res) => { res.json(await report()); }));
  app.get(`${U}/accounts`, M, wrap(async (_req, res) => {
    const centres = await sql`SELECT i.code, i.label FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = 'cost_centre' AND i.active = 1 ORDER BY i.sort_order, i.label`;
    res.json({ centres, accounts: (await storage.listChartOfAccounts()).filter((a) => a.code !== SUSPENSE_CODE && !postingProblem(a as any, true)).sort((a, b) => a.code.localeCompare(b.code)).map((a: any) => ({ id: a.id, code: a.code, name: a.name, type: a.type, needsCentre: a.costCentreRule === "required" && !a.costCentre })) });
  }));
  app.get(`${U}/excel`, M, wrap(async (_req, res) => {
    const r = await report(), ExcelJS = (await import("exceljs")).default, wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Integrity Suspense");
    ws.columns = [["Found", 12], ["Check", 8], ["Issue", 46], ["What is wrong", 70], ["Amount (KES)", 15], ["Posted to", 34], ["Side", 9], ["Other side", 26], ["Journal", 12], ["Journal date", 13], ["Status", 24], ["Why not posted", 40], ["Corrected by journal", 20], ["Corrected by", 20], ["Note", 40]].map(([header, width]) => ({ header, width }) as any);
    const h = ws.getRow(1); h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2A2118" } }; ws.views = [{ state: "frozen", ySplit: 1 }];
    ws.getColumn(5).numFmt = "#,##0.00"; for (const c of [3, 4, 12, 15]) ws.getColumn(c).alignment = { wrapText: true, vertical: "top" };
    for (const x of r.items) ws.addRow([new Date(x.foundAt + 3 * 3600e3).toISOString().slice(0, 10), x.checkId, x.issue, x.detail, x.amount, x.postedTo ?? "", x.side ?? "", x.journal ? r.account : "", x.journal ?? "", x.date ?? "", x.statusLabel, x.why ?? "", x.clearedJournal ?? "", x.clearedBy ?? "", x.note ?? ""]);
    ws.addRow([]); ws.addRow(["", "", `Balance of ${r.account} (${r.balance >= 0 ? "credit" : "debit"})`, "", Math.abs(r.balance)]).font = { bold: true };
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="Integrity-Suspense-${hotelToday()}.xlsx"`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }));
  app.get(`${U}/:id/journals`, M, wrap(async (req, res) => { const x = await one(idOf(req)); res.json(x.status === "open" ? await candidates(x) : []); }));

  // Clears an item with a journal: a new one to the account chosen here, or one already posted in Finance.
  app.post(`${U}/:id/clear`, M, wrap(async (req, res) => {
    const id = idOf(req), by = who(req), b = req.body ?? {}, note = str(b.note, 300);
    if (note.length < 3) throw new ShopError("Say what the correction is for.");
    await oneAtATime(async () => {
      const x = await one(id); mustBeOpen(x);
      let journalId = Number(b.journalId) || 0;
      if (journalId) { if (!(await candidates(x)).some((c) => c.id === journalId)) throw new ShopError("That journal doesn't take this amount out of suspense, or it has already been used.", 409); }
      else {
        const a = await storage.getChartOfAccount(Number(b.accountId) || 0) as any, why = a ? postingProblem(a, true) : "Choose the account.";
        if (why) throw new ShopError(why);
        const sus = await suspenseAccount(); if (a.id === sus.id) throw new ShopError("Choose the account the amount belongs to, not suspense.");
        const centre = str(b.costCentre, 60) || null;
        if (a.costCentreRule === "required" && !centre && !a.costCentre) throw new ShopError(`${a.code} ${a.name} needs a cost centre.`);
        const v = (x.side === "debit" ? 1 : -1) * n(x.amount), text = `Correction: ${x.issue}`, date = await moneyDate(b.date);
        const j = await storage.postJournalEntry({ entryDate: date, description: `${text}. ${note}`.slice(0, 300), sourceModule: "finance", createdBy: by, createdAt: Date.now() } as any, [dr(sus.id, v, text), { ...dr(a.id, -v, note), costCentre: centre } as any]).catch((e: any) => { throw new ShopError(e?.message ?? "Finance refused the entry.", 409); });
        journalId = j.id;
      }
      await sql`UPDATE integrity_suspense SET status = 'cleared', cleared_journal_id = ${journalId}, cleared_note = ${note}, cleared_by = ${by}, cleared_at = ${Date.now()} WHERE id = ${id}`;
    });
    res.json({ ok: true });
  }));
  /** The record itself was put right, so the temporary entry comes out. */
  app.post(`${U}/:id/reverse`, M, wrap(async (req, res) => {
    const id = idOf(req), by = who(req);
    await oneAtATime(async () => {
      const x = await one(id); mustBeOpen(x);
      if (!x.fixed_at || x.in_place) throw new ShopError("The problem is still there. Correct it with a journal, or fix the record and run the check again.", 409);
      const [j] = await sql`SELECT j.id, j.entry_number, p.status AS period FROM journal_entries j LEFT JOIN accounting_periods p ON p.id = j.period_id WHERE j.id = ${x.journal_entry_id}` as any[];
      let back: number | null = null;
      if (j.period === "closed") {
        const lines = await sql`SELECT account_id, debit::float8 AS debit, credit::float8 AS credit FROM journal_entry_lines WHERE journal_entry_id = ${j.id}` as any[];
        back = (await storage.postJournalEntry({ entryDate: hotelToday(), description: `Reversal of ${j.entry_number}: ${x.issue}`, sourceModule: "integrity", sourceId: id, createdBy: by, createdAt: Date.now() } as any, lines.map((l) => ({ accountId: l.account_id, debit: l.credit, credit: l.debit, description: `Reversal of ${j.entry_number}` })))).id;
      } else await storage.cancelJournalEntry(j.id, by, "The record was put right, so the temporary entry is not needed");
      await sql`UPDATE integrity_suspense SET status = 'reversed', cleared_journal_id = ${back}, cleared_note = 'The record was put right', cleared_by = ${by}, cleared_at = ${Date.now()} WHERE id = ${id}`;
    });
    res.json({ ok: true });
  }));
}
