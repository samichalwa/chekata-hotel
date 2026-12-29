// Cashier shifts. The cash expected comes from the ledger: every entry on the Cash account made by the cashier during the shift, whatever was sold.
// The cashier counts before seeing what the app expects. A difference waits for the office, then goes to its own account.
import type { Express, Request } from "express";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { may, withAccess } from "./access-store";
import { hotelToday, notifyUserIds } from "./director";
import { companyDisplayName, drawCompanyHeaderName } from "./pdf";
import { idOf, postJournal, signed } from "./payables";
import { NOT_SELF_POSTED, ORIGINAL_DOC, receivedOn } from "./receipt-posting";
import { ShopError, kes, n, r2, who, wrap } from "./shop";
import { SIGN_H, drawSignBlock, nextPage, stampDate, stampFor } from "./stamp";
import { RECEIPT_CATEGORIES, RECEIPT_METHODS, parseReceiptPosting } from "@shared/receipt-posting";
import { SHIFT_STATUS, type Shift, type ShiftLine } from "@shared/cash-shifts";

const P = "/api/cashier-shifts";
const uid = (req: Request): number => (req as any).user.id;
const WHAT = new Map<string, string>([...RECEIPT_CATEGORIES.map((c): [string, string] => [c.key, c.label]), ["group_extra", "Group booking extras"]]), HOW = new Map<string, string>(RECEIPT_METHODS.map((m) => [m.key, m.key === "mpesa" ? "M-Pesa" : m.label]));
const bad = (e: unknown): never => { throw e instanceof z.ZodError ? new ShopError(e.issues[0]?.message ?? "Check the details") : e; };
const parse = <T extends z.ZodTypeAny>(s: T, v: unknown): z.output<T> => { try { return s.parse(v); } catch (e) { return bad(e); } };
const money = (what: string) => z.number({ error: `Enter ${what}` }).min(0, `Enter ${what}`).max(99_999_999, `${what} is too large`).transform((v) => r2(v));
const bySomeone = "23505";

/** The ledger account cash is received into (Settings, Receipts to Finance). */
async function cashAccount(): Promise<number> {
  const id = parseReceiptPosting((await storage.getSettings() as any).receiptPosting).accounts.cash;
  const bank = id ? await storage.getBankAccount(Number(id)) : null;
  if (!bank) throw new ShopError("Choose the account cash is received into, in Settings under Receipts to Finance.", 409);
  return bank.glAccountId;
}
const setupRow = async () => { const [s] = await sql`SELECT allowed::float8 AS allowed, account_id AS "accountId" FROM cash_shift_setup WHERE id = 1` as any[]; return { allowed: n(s?.allowed), accountId: s?.accountId ?? null }; };

/** Everything the cashier took or paid out between two moments. */
async function movements(userId: number, name: string, from: number, to: number, cashGl: number, manual = true): Promise<ShiftLine[]> {
  const out: ShiftLine[] = [];
  // Money in and out of the cash and bank accounts, entered by this person. An entry cancelled before the count never happened.
  // A payment from an earlier shift that this person cancelled now is cash handed back. A receipt belongs to whoever took the
  // money (below), not to the person who posted it to Finance later.
  const rows = await sql`SELECT j.id, j.description, j.created_at::float8 AS at, j.cancelled_at::float8 AS cancelled, l.account_id, b.name AS bank, SUM(l.debit - l.credit)::float8 AS amount,
      d.category, d.recipient_name, d.payload_json, j.cancelled_by IS DISTINCT FROM ${name} OR j.status = 'posted' OR j.cancelled_at >= ${to} AS own
    FROM journal_entries j JOIN journal_entry_lines l ON l.journal_entry_id = j.id JOIN (SELECT gl_account_id, MIN(name) AS name FROM bank_accounts GROUP BY 1) b ON b.gl_account_id = l.account_id
      LEFT JOIN documents d ON j.source_module = 'receipts' AND d.id = j.source_id
    WHERE j.source_module <> 'cash-shift' AND (${manual} OR j.source_module <> 'finance') AND (
      (j.source_module <> 'receipts' AND j.taken_by_id = ${userId} AND j.created_at >= ${from} AND j.created_at < ${to} AND (j.status = 'posted' OR j.cancelled_at >= ${to}))
      OR (j.status = 'cancelled' AND j.cancelled_by = ${name} AND j.cancelled_at >= ${from} AND j.cancelled_at < ${to} AND l.account_id = ${cashGl}
        AND NOT (COALESCE(d.taken_by_id, j.taken_by_id, 0) = ${userId} AND COALESCE(d.created_at, j.created_at) >= ${from})
        AND NOT EXISTS (SELECT 1 FROM cash_shifts s WHERE s.user_id = COALESCE(d.taken_by_id, j.taken_by_id) AND s.user_id <> ${userId} AND COALESCE(d.created_at, j.created_at) >= s.opened_at AND j.cancelled_at < COALESCE(s.closed_at, 9e15))))
    GROUP BY j.id, l.account_id, b.name, d.id ORDER BY j.created_at, j.id` as any[];
  for (const r of rows) {
    const amount = r2(r.own ? r.amount : -r.amount), p = r.payload_json ? receivedOn({ docType: "receipt", payloadJson: r.payload_json }) : null;
    if (!amount) continue;
    const cash = r.account_id === cashGl;
    out.push({ at: r.own ? r.at : r.cancelled, what: r.own ? WHAT.get(r.category) ?? r.description : `Cancelled: ${WHAT.get(r.category) ?? r.description}`, from: r.recipient_name ?? null, method: cash ? "Cash" : HOW.get(p?.method ?? "") ?? r.bank, cash, reference: p?.reference ?? null, amount });
  }
  // Payments with a receipt, whether or not the receipt has reached Finance yet.
  const docs = await sql`SELECT d.doc_type, d.category, d.recipient_name, d.amount, d.payload_json, d.created_at::float8 AS at FROM documents d
    WHERE d.taken_by_id = ${userId} AND d.created_at >= ${from} AND d.created_at < ${to} AND d.doc_type IN ('receipt', 'invoice') AND ${ORIGINAL_DOC("d")} AND ${NOT_SELF_POSTED("d")}
      AND NOT (EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_module = 'receipts' AND j.source_id = d.id AND j.status = 'cancelled' AND j.cancelled_at < ${to})
        AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.source_module = 'receipts' AND j.source_id = d.id AND j.status = 'posted'))` as any[];
  for (const d of docs) {
    const r = receivedOn({ docType: d.doc_type, amount: n(d.amount), payloadJson: d.payload_json });
    if (r.amount > 0) out.push({ at: d.at, what: WHAT.get(d.category) ?? d.category, from: d.recipient_name, method: HOW.get(r.method) ?? "Not recorded", cash: r.method === "cash", reference: r.reference, amount: r.amount });
  }
  return out.sort((a, b) => a.at - b.at);
}
const sum = (lines: ShiftLine[], pick: (l: ShiftLine) => boolean) => r2(lines.filter(pick).reduce((t, l) => t + l.amount, 0));

const shape = (r: any, userId: number): Shift => ({
  id: r.id, tillId: r.till_id, till: r.till, cashier: r.cashier, status: r.status, openedAt: Number(r.opened_at), opening: n(r.opening), closedAt: r.closed_at ? Number(r.closed_at) : null,
  counted: r.counted === null ? null : n(r.counted), expected: r.expected === null ? null : n(r.expected), cashIn: r.cash_in === null ? null : n(r.cash_in), cashOut: r.cash_out === null ? null : n(r.cash_out),
  difference: r.counted === null || r.expected === null ? null : r2(n(r.counted) - n(r.expected)), lines: r.lines_json ? JSON.parse(r.lines_json) : [], reason: r.reason, recountReason: r.recount_reason,
  decidedBy: r.decided_by, decidedAt: r.decided_at ? Number(r.decided_at) : null, mine: r.user_id === userId,
});
/** While the count is still to be done, the figures it is checked against are not sent to the screen. */
const blind = (s: Shift): Shift => s.status === "open" || s.status === "recount" ? { ...s, expected: null, cashIn: null, cashOut: null, counted: null, difference: null, lines: [] } : s;

const one = async (id: number) => { const [r] = await sql`SELECT * FROM cash_shifts WHERE id = ${id}` as any[]; if (!r) throw new ShopError("Shift not found.", 404); return r; };
/** People who accept differences, except the cashier. */
async function accepters(except: number) {
  const users = await withAccess((await storage.listUsers()).filter((u: any) => u.active) as any[]);
  return users.filter((u) => u.id !== except && may(u, "CSH004")).map((u) => u.id);
}
const gap = (d: number) => `${kes(Math.abs(d))} ${d < 0 ? "short" : "over"}`;

export function registerCashShiftRoutes(app: Express) {
  const can = requireModule("finance-daily");

  app.get(`${P}/mine`, can, wrap(async (req, res) => {
    const me = uid(req), rows = await sql`SELECT * FROM cash_shifts WHERE user_id = ${me} ORDER BY id DESC LIMIT 60` as any[], s = await setupRow();
    const tills = await sql`SELECT t.id, t.name, t.float_amount::float8 AS "float", TRUE AS active, (SELECT cashier FROM cash_shifts s WHERE s.till_id = t.id AND s.status = 'open') AS busy FROM cash_tills t WHERE t.active = 1 ORDER BY t.name`;
    res.json({ tills, allowed: s.allowed, shifts: rows.map((r) => blind(shape(r, me))) });
  }));

  app.post(`${P}/open`, can, wrap(async (req, res) => {
    const v = parse(z.object({ tillId: z.number({ error: "Choose the till" }).int(), opening: money("the starting cash") }), req.body), me = uid(req);
    await cashAccount(); // a shift can't be counted without it
    const [till] = await sql`SELECT id, name FROM cash_tills WHERE id = ${v.tillId} AND active = 1` as any[];
    if (!till) throw new ShopError("Choose the till.");
    try {
      const [r] = await sql`INSERT INTO cash_shifts (till_id, till, user_id, cashier, opened_at, opening) VALUES (${till.id}, ${till.name}, ${me}, ${who(req)}, ${Date.now()}, ${v.opening}) RETURNING *` as any[];
      res.status(201).json(blind(shape(r, me)));
    } catch (e: any) {
      if (e?.code !== bySomeone) throw e;
      const [mine] = await sql`SELECT till FROM cash_shifts WHERE user_id = ${me} AND status IN ('open', 'recount')` as any[];
      throw new ShopError(mine ? `Your shift on ${mine.till} is not closed yet. Count and close it first.` : `${till.name} is in use on another shift.`, 409);
    }
  }));

  // The count. The answer shows the difference; a reason is asked for only then.
  app.post(`${P}/:id/count`, can, wrap(async (req, res) => {
    const me = uid(req), v = parse(z.object({ counted: money("the cash counted") }), req.body), r = await one(idOf(req));
    if (r.user_id !== me) throw new ShopError("Only the cashier can count this shift.", 403);
    if (!["open", "recount"].includes(r.status)) throw new ShopError("This shift is already closed.", 409);
    // Counting again checks the cash only; the figures of the shift stay as they were when it closed.
    const again = r.status === "recount", to = again ? Number(r.closed_at) : Date.now(), lines: ShiftLine[] = again ? JSON.parse(r.lines_json) : await movements(me, r.cashier, Number(r.opened_at), to, await cashAccount());
    const cashIn = sum(lines, (l) => l.cash && l.amount > 0), cashOut = r2(-sum(lines, (l) => l.cash && l.amount < 0)), expected = r2(n(r.opening) + cashIn - cashOut), diff = r2(v.counted - expected);
    const status = diff ? "to_accept" : "accepted", s = await setupRow();
    const [done] = await sql`UPDATE cash_shifts SET status = ${status}, closed_at = ${to}, counted = ${v.counted}, expected = ${expected}, cash_in = ${cashIn}, cash_out = ${cashOut}, lines_json = ${JSON.stringify(lines)}, reason = NULL,
      decided_by = ${diff ? null : "CHAIMS"}, decided_at = ${diff ? null : Date.now()} WHERE id = ${r.id} AND status = ${r.status} RETURNING *` as any[];
    if (!done) throw new ShopError("This shift has just been changed. Refresh the page.", 409);
    // Within the allowed difference no reason is needed, so the office can be told at once.
    if (diff && Math.abs(diff) <= s.allowed) void tellOffice(done, diff);
    res.json({ ...shape(done, me), needsReason: Math.abs(diff) > s.allowed });
  }));
  const tellOffice = async (r: any, diff: number) => notifyUserIds(await accepters(r.user_id), { category: "payment", title: `${r.till} is ${gap(diff)}`, body: `${r.cashier}'s shift.${r.reason ? ` Reason: ${r.reason}` : ""}`, linkPath: "/cashier-shift/all" });

  app.post(`${P}/:id/reason`, can, wrap(async (req, res) => {
    const me = uid(req), v = parse(z.object({ reason: z.string({ error: "Enter the reason for the difference" }).trim().min(3, "Enter the reason for the difference").max(300) }), req.body);
    const [r] = await sql`UPDATE cash_shifts SET reason = ${v.reason} WHERE id = ${idOf(req)} AND user_id = ${me} AND status = 'to_accept' RETURNING *` as any[];
    if (!r) throw new ShopError("This shift is not waiting for a reason.", 409);
    void tellOffice(r, r2(n(r.counted) - n(r.expected)));
    res.json(shape(r, me));
  }));

  app.get(`${P}/all`, can, wrap(async (req, res) => {
    const me = uid(req), rows = await sql`SELECT * FROM cash_shifts ORDER BY (status = 'to_accept') DESC, id DESC LIMIT 200` as any[], since = Date.now() - 14 * 86400_000;
    // Cash taken by someone with no shift open: nobody counts it.
    const [first] = await sql`SELECT MIN(opened_at)::float8 AS at FROM cash_shifts` as any[];
    const loose: { name: string; amount: number; payments: number; last: number }[] = [];
    if (first?.at) {
      const gl = await cashAccount(), from = Math.max(since, first.at), spans = await sql`SELECT user_id, opened_at::float8 AS a, COALESCE(closed_at, 9e15)::float8 AS b FROM cash_shifts WHERE COALESCE(closed_at, 9e15) >= ${from}` as any[];
      for (const u of await sql`SELECT id, COALESCE(NULLIF(full_name, ''), username) AS name FROM users ORDER BY 2` as any[]) {
        const took = (await movements(u.id, u.name, from, Date.now(), gl, false)).filter((l) => l.cash && l.amount > 0 && !spans.some((s) => s.user_id === u.id && l.at >= s.a && l.at < s.b));
        if (took.length) loose.push({ name: u.name, amount: sum(took, () => true), payments: took.length, last: took[took.length - 1].at });
      }
    }
    res.json({ shifts: rows.map((r) => blind(shape(r, me))), loose, allowed: (await setupRow()).allowed, canAccept: may((req as any).user, "CSH004") });
  }));

  app.post(`${P}/:id/accept`, can, wrap(async (req, res) => {
    const r = await one(idOf(req)), s = await setupRow(), me = uid(req), diff = r2(n(r.counted) - n(r.expected));
    if (r.user_id === me) throw new ShopError("Another person must accept the difference on your shift.", 403);
    if (r.status !== "to_accept") throw new ShopError("This shift is not waiting for the office.", 409);
    if (Math.abs(diff) > s.allowed && !r.reason) throw new ShopError("The cashier has not given the reason yet.", 409);
    if (!s.accountId) throw new ShopError("Choose the account for shortages and excess in Shift setup first.", 409);
    const gl = await cashAccount(), text = `${r.till}, ${r.cashier}: cash ${diff < 0 ? "shortage" : "excess"}${r.reason ? `. ${r.reason}` : ""}`;
    await sql.begin(async (tx: any) => {
      const [x] = await tx`UPDATE cash_shifts SET status = 'accepted', decided_by = ${who(req)}, decided_at = ${Date.now()} WHERE id = ${r.id} AND status = 'to_accept' RETURNING id`;
      if (!x) throw new ShopError("This shift has just been changed. Refresh the page.", 409);
      const j = await postJournal(tx, { date: hotelToday(), description: text, source: "cash-shift", sourceId: r.id, by: who(req) }, [signed(gl, diff, text), signed(s.accountId, -diff, text)]);
      await tx`UPDATE cash_shifts SET journal_entry_id = ${j} WHERE id = ${r.id}`;
    });
    void notifyUserIds([r.user_id], { category: "payment", title: "Your shift is closed", body: `${r.till}: ${gap(diff)}, accepted by ${who(req)}.`, linkPath: "/cashier-shift" });
    res.json(shape(await one(r.id), me));
  }));

  app.post(`${P}/:id/recount`, can, wrap(async (req, res) => {
    const r = await one(idOf(req)), v = parse(z.object({ reason: z.string({ error: "Enter what to check" }).trim().min(3, "Enter what to check").max(300) }), req.body);
    if (r.user_id === uid(req)) throw new ShopError("Another person must decide on your shift.", 403);
    try {
      const [x] = await sql`UPDATE cash_shifts SET status = 'recount', recount_reason = ${v.reason} WHERE id = ${r.id} AND status = 'to_accept' RETURNING id` as any[];
      if (!x) throw new ShopError("This shift is not waiting for the office.", 409);
    } catch (e: any) { if (e?.code === bySomeone) throw new ShopError(`${r.cashier} has another shift open. It must be closed before this one is counted again.`, 409); throw e; }
    void notifyUserIds([r.user_id], { category: "payment", title: `Count ${r.till} again`, body: v.reason, linkPath: "/cashier-shift" });
    res.json({ ok: true });
  }));

  app.get(`${P}/:id/pdf`, can, wrap(async (req, res) => {
    const r = await one(idOf(req)), s = shape(r, uid(req));
    if (!s.mine && !may((req as any).user, "CSH003")) throw new ShopError("Shift not found.", 404);
    if (["open", "recount"].includes(s.status)) throw new ShopError("Close the shift before printing it.", 409);
    res.setHeader("Content-Type", "application/pdf").setHeader("Content-Disposition", `inline; filename="shift-${s.id}.pdf"`).send(await shiftPdf(s));
  }));

  app.get(`${P}/setup`, can, wrap(async (_req, res) => {
    res.json({
      ...await setupRow(), tills: await sql`SELECT id, name, float_amount::float8 AS "float", active = 1 AS active, (SELECT cashier FROM cash_shifts s WHERE s.till_id = t.id AND s.status = 'open') AS busy FROM cash_tills t ORDER BY active DESC, name`,
      accounts: await sql`SELECT id, code, name FROM chart_of_accounts WHERE type IN ('expense', 'income') AND active = 1 AND kind = 'posting' AND blocked = 0 ORDER BY code`,
    });
  }));
  app.put(`${P}/setup`, can, wrap(async (req, res) => {
    const v = parse(z.object({ allowed: money("the difference allowed"), accountId: z.number({ error: "Choose the account for shortages and excess" }).int() }), req.body);
    if (!(await sql`SELECT 1 FROM chart_of_accounts WHERE id = ${v.accountId} AND active = 1` as any[]).length) throw new ShopError("Choose the account for shortages and excess.");
    await sql`INSERT INTO cash_shift_setup (id, allowed, account_id, updated_by, updated_at) VALUES (1, ${v.allowed}, ${v.accountId}, ${who(req)}, ${Date.now()}) ON CONFLICT (id) DO UPDATE SET allowed = EXCLUDED.allowed, account_id = EXCLUDED.account_id, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    res.json({ ok: true });
  }));
  const tillShape = z.object({ name: z.string({ error: "Enter the till name" }).trim().min(1, "Enter the till name").max(60), float: money("the starting cash"), active: z.boolean().default(true) });
  const sameName = (e: any): never => { if (e?.code === bySomeone) throw new ShopError("Another till has this name.", 409); throw e; };
  app.post(`${P}/tills`, can, wrap(async (req, res) => {
    const v = parse(tillShape, req.body);
    await sql`INSERT INTO cash_tills (name, float_amount, active) VALUES (${v.name}, ${v.float}, ${v.active ? 1 : 0})`.catch(sameName);
    res.status(201).json({ ok: true });
  }));
  app.patch(`${P}/tills/:id`, can, wrap(async (req, res) => {
    const v = parse(tillShape, req.body), id = idOf(req);
    if (!v.active && (await sql`SELECT 1 FROM cash_shifts WHERE till_id = ${id} AND status = 'open'` as any[]).length) throw new ShopError("This till has an open shift. Close the shift first.", 409);
    const rows = await sql`UPDATE cash_tills SET name = ${v.name}, float_amount = ${v.float}, active = ${v.active ? 1 : 0} WHERE id = ${id} RETURNING id`.catch(sameName) as any[];
    if (!rows.length) throw new ShopError("Till not found.", 404);
    res.json({ ok: true });
  }));
  app.delete(`${P}/tills/:id`, can, wrap(async (req, res) => {
    const id = idOf(req);
    if ((await sql`SELECT 1 FROM cash_shifts WHERE till_id = ${id} LIMIT 1` as any[]).length) throw new ShopError("This till has shifts on record, so it can't be deleted. Switch it off instead.", 409);
    await sql`DELETE FROM cash_tills WHERE id = ${id}`;
    res.status(204).end();
  }));
}

async function shiftPdf(s: Shift): Promise<Buffer> {
  const settings = await storage.getSettings(), stamp = s.closedAt ? await stampFor("shift_report") : null;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 }), chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const dark = "#2a2118", muted = "#6b6157", rule = "#d9d0c4", at = (t: number | null) => t ? new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    const line = (y: number) => doc.moveTo(50, y).lineTo(545, y).strokeColor(rule).lineWidth(0.7).stroke();
    drawCompanyHeaderName(doc, companyDisplayName(settings), 50, 48, 290, "#b5502f");
    doc.fillColor(dark).font("Helvetica-Bold").fontSize(17).text("SHIFT REPORT", 345, 50, { width: 200, align: "right" });
    doc.font("Helvetica").fontSize(10).fillColor(muted).text(`No. ${s.id}  ·  ${SHIFT_STATUS[s.status]}`, 345, 74, { width: 200, align: "right" });
    let y = 112;
    const facts: [string, string][] = [["Cashier", s.cashier], ["Till", s.till], ["Opened", at(s.openedAt)], ["Closed", at(s.closedAt)]];
    facts.forEach(([l, v], i) => { const x = i % 2 ? 310 : 50; doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(l, x, y); doc.font("Helvetica-Bold").fontSize(10.5).fillColor(dark).text(v || "-", x, y + 11, { width: 235, height: 14, ellipsis: true }); if (i % 2) y += 38; });
    const fig = (l: string, v: string, bold = false) => { doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10.5).fillColor(dark).text(l, 50, y, { width: 330 }).text(v, 385, y, { width: 160, align: "right" }); y += 18; };
    y += 4; line(y - 6);
    fig("Starting cash", kes(s.opening)); fig("Cash taken", kes(s.cashIn ?? 0)); fig("Cash paid out", kes(s.cashOut ?? 0)); fig("Cash expected", kes(s.expected ?? 0), true); fig("Cash counted", kes(s.counted ?? 0), true);
    fig("Difference", s.difference ? gap(s.difference) : "None", true);
    if (s.reason) { doc.font("Helvetica").fontSize(10).fillColor(dark).text(`Reason: ${s.reason}`, 50, y, { width: 495 }); y = doc.y + 6; }
    if (s.difference && s.decidedBy) { doc.font("Helvetica").fontSize(10).fillColor(muted).text(`Accepted by ${s.decidedBy}, ${at(s.decidedAt)}`, 50, y, { width: 495 }); y = doc.y + 6; }
    // Totals for each way of paying, and for each kind of income.
    const group = (key: (l: ShiftLine) => string) => { const m = new Map<string, number>(); for (const l of s.lines) m.set(key(l), r2((m.get(key(l)) ?? 0) + l.amount)); return Array.from(m); };
    const heading = (t: string, needs = 60) => { if (y + needs > 740) y = nextPage(doc, `SHIFT REPORT No. ${s.id}`); y += 10; doc.font("Helvetica-Bold").fontSize(11).fillColor("#b5502f").text(t, 50, y); y += 17; line(y); y += 6; };
    if (s.lines.length) { heading("Money taken by method"); for (const [k, v] of group((l) => l.method)) fig(k, kes(v)); }
    const cols: [string, number, number, "left" | "right"][] = [["Time", 50, 40, "left"], ["For", 95, 130, "left"], ["From", 230, 115, "left"], ["Method", 350, 55, "left"], ["Reference", 408, 72, "left"], ["Amount", 480, 65, "right"]];
    const head = () => { doc.font("Helvetica-Bold").fontSize(8.5).fillColor(muted); for (const [t, x, w, align] of cols) doc.text(t, x, y, { width: w, align }); y += 14; };
    heading("Payments in this shift", 80);
    if (!s.lines.length) { doc.font("Helvetica").fontSize(10).fillColor(muted).text("No payments were recorded.", 50, y); y += 18; } else head();
    for (const l of s.lines) {
      const cells = [new Date(l.at).toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" }), l.what, l.from ?? "", l.method, l.reference ?? "", r2(l.amount).toLocaleString("en-KE")];
      doc.font("Helvetica").fontSize(9);
      const h = Math.max(...cells.map((c, i) => doc.heightOfString(c || " ", { width: cols[i][2] - 4 }))) + 6;
      if (y + h > 740) { y = nextPage(doc, `SHIFT REPORT No. ${s.id}`); head(); doc.font("Helvetica").fontSize(9); }
      doc.fillColor(dark); cells.forEach((c, i) => doc.text(c, cols[i][1], y, { width: cols[i][2] - (i === 5 ? 0 : 4), align: cols[i][3] }));
      y += h;
    }
    if (stamp) {
      if (y + 10 + SIGN_H > 780) y = nextPage(doc, `SHIFT REPORT No. ${s.id}`);
      drawSignBlock(doc, Math.max(y + 10, 640), ["Cashier", "Received by"].map((t) => ({ label: `${t}: name, signature, date` })), stamp, stampDate(s.closedAt));
      return doc.end();
    }
    if (y + 80 > 760) y = nextPage(doc, `SHIFT REPORT No. ${s.id}`);
    y = Math.max(y + 40, 640);
    ["Cashier", "Received by"].forEach((t, i) => { const x = i ? 310 : 50; doc.moveTo(x, y + 30).lineTo(x + 235, y + 30).strokeColor(dark).lineWidth(0.8).stroke(); doc.font("Helvetica").fontSize(9).fillColor(muted).text(`${t}: name, signature, date`, x, y + 36); });
    doc.end();
  });
}
