// Picking slips: the only way stock leaves a store for an internal requisition. Posting issues it, reversing puts it back.
import { signatureOn } from "./signatures";
import { drawSignBlock, nextPage, stampDate, stampFor } from "./stamp";
import { may } from "./access-store";
import { deniedMessage } from "@shared/access-map";
import type { Express, Request } from "express";
import PDFDocument from "pdfkit";
import { openSlip, sql, storage } from "./storage";
import { requireModule } from "./auth";
import { hotelToday, notifyUserByFullName, officeAlert } from "./director";
import { buildOriginFromRequest } from "./approvals";
import { inMyStores } from "./store-access";
import { ShopError, n, r2, str, who, wrap } from "./shop";
import { idOf, postJournal, type JLine } from "./payables";
import { companyDisplayName, drawCompanyHeaderName } from "./pdf";
import { storeAllowed } from "@shared/store-access";
import { loanDate, returnByProblem } from "@shared/loans";
import { SLIP_LABEL, type Slip, type SlipRow } from "@shared/picking";

const P = "/api/picking-slips", PAGE = "/internal-requisitions/picking", MODULE = "internal-requisitions" as const;
const RIGHT = { post: "REQ008", reverse: "REQ009" };
const holds = (u: any, act: keyof typeof RIGHT) => may(u, RIGHT[act]);
const refusal = (req: Request, act: keyof typeof RIGHT) => holds((req as any).user, act) ? "" : deniedMessage(RIGHT[act]);
const slipNote = (number: string) => `Picking slip ${number}`;

/** Everyone who can post slips for this store. */
export const canPick = async (storeId: number | null) => ((await storage.listUsers()) as any[]).filter((u) => u.active && holds(u, "post") && (!storeId || storeAllowed(u, storeId)));

export async function listSlips(id = 0): Promise<SlipRow[]> {
  const rows = await sql`SELECT p.*, r.ir_number, r.type, r.requested_by, r.department, r.purpose, r.return_by, r.approved_by, s.name AS store, u.full_name AS keeper,
      (SELECT STRING_AGG(ROUND(l.quantity_requested::numeric, 2)::float8 || ' ' || i.unit_of_measure || ' ' || i.name, ', ' ORDER BY l.id) FROM internal_requisition_lines l JOIN inventory_items i ON i.id = l.item_id WHERE l.requisition_id = r.id) AS items
    FROM picking_slips p JOIN internal_requisitions r ON r.id = p.requisition_id LEFT JOIN stores s ON s.id = p.store_id LEFT JOIN users u ON u.id = s.storekeeper_user_id
    WHERE ${id ? sql`p.id = ${id}` : sql`TRUE`} ORDER BY (p.status = 'waiting') DESC, p.id DESC` as any[];
  const at = (v: unknown) => (v == null ? null : Number(v));
  return rows.map((p) => ({ id: p.id, number: p.slip_number, status: p.status, requisitionId: p.requisition_id, requisition: p.ir_number, type: p.type, storeId: p.store_id, store: p.store ?? "", storekeeper: p.keeper ?? null,
    requestedBy: p.requested_by, department: p.department, purpose: p.purpose, returnBy: p.return_by, approvedBy: p.approved_by, items: p.items ?? "", createdAt: Number(p.created_at),
    postedBy: p.posted_by, postedAt: at(p.posted_at), reversedBy: p.reversed_by, reversedAt: at(p.reversed_at), reason: p.reverse_reason }));
}

async function readSlip(req: Request, id: number): Promise<Slip> {
  const [s] = await listSlips(id);
  if (!s) throw new ShopError("Picking slip not found.", 404);
  const lines = await sql`SELECT l.id, l.quantity_requested AS q, l.notes, i.code, i.name, i.unit_of_measure AS unit, x.shelf, x.bin,
      COALESCE((SELECT SUM(CASE WHEN k.direction = 'in' THEN k.quantity ELSE -k.quantity END) FROM stock_ledger k WHERE k.item_id = l.item_id AND k.store_id = ${s.storeId}), 0) AS stock
    FROM internal_requisition_lines l JOIN inventory_items i ON i.id = l.item_id LEFT JOIN inventory_item_locations x ON x.item_id = i.id AND x.store_id = ${s.storeId} WHERE l.requisition_id = ${s.requisitionId} ORDER BY l.id` as any[];
  return { ...s, lines: lines.map((l) => ({ id: l.id, code: l.code, name: l.name, unit: l.unit, shelf: l.shelf, bin: l.bin, quantity: r2(n(l.q)), inStock: r2(n(l.stock)), notes: l.notes })), cantPost: refusal(req, "post"), cantReverse: refusal(req, "reverse") };
}

/** Sends a new slip to the store's storekeeper and the office. With no storekeeper set, everyone who can post it is told. */
export async function sendSlip(requisitionId: number, base: string) {
  try {
    const s = (await listSlips()).find((x) => x.requisitionId === requisitionId && x.status === "waiting");
    if (!s) return;
    const able = await canPick(s.storeId), keeperId = (await storage.getStore(s.storeId))?.storekeeperUserId;
    const keeper = able.find((u) => u.id === keeperId), to = keeper ? able.filter((u) => u === keeper || u.isAdmin) : able;
    await officeAlert(MODULE, { category: "stock", linkPath: PAGE, title: `${s.number}: stock to pick from ${s.store}`, body: `${s.items}. For ${s.requestedBy}, ${s.requisition}`,
      lines: [s.items, `For ${s.requestedBy}${s.department ? `, ${s.department}` : ""}: ${s.purpose}`, `${s.requisition}, approved by ${s.approvedBy ?? "the approver"}`] },
      { base, only: { ids: to.map((u) => u.id), emails: (keeper ? [keeper] : to).map((u) => u.username).filter((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)) } });
  } catch (e) { console.error("[picking] notify:", e); }
}

/** Locks the requisition, then reads the slip, so two people can't act on the same slip at once. */
async function lock(tx: any, id: number) {
  const [f] = await tx`SELECT requisition_id FROM picking_slips WHERE id = ${id}`;
  if (!f) throw new ShopError("Picking slip not found.", 404);
  const [r] = await tx`SELECT * FROM internal_requisitions WHERE id = ${f.requisition_id} FOR UPDATE`;
  const [p] = await tx`SELECT * FROM picking_slips WHERE id = ${id} FOR UPDATE`;
  return { r, p };
}
const balance = async (tx: any, itemId: number, storeId: number) => n((await tx`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0) AS b FROM stock_ledger WHERE item_id = ${itemId} AND store_id = ${storeId}`)[0].b);

async function postSlip(id: number, by: string) {
  return sql.begin(async (tx: any) => {
    const { r, p } = await lock(tx, id);
    if (p.status !== "waiting" || r.status !== "approved") throw new ShopError(`${p.slip_number} is already ${SLIP_LABEL[p.status as SlipRow["status"]].toLowerCase()}. Refresh the page.`, 409);
    const loan = r.type === "loan";
    if (loan && returnByProblem(r.return_by)) throw new ShopError(r.return_by ? "The return-by date has passed. Ask the final approver to change it before posting." : "This loan has no return-by date. Ask the final approver to set it before posting.", 409);
    const lines = await tx`SELECT * FROM internal_requisition_lines WHERE requisition_id = ${r.id} ORDER BY id` as any[];
    if (!lines.length) throw new ShopError("This requisition has no items.", 409);
    // Locked in the same order everywhere, so two slips for one item are posted one after the other.
    const items = new Map<number, any>((await tx`SELECT * FROM inventory_items WHERE id IN ${tx(lines.map((l) => l.item_id))} ORDER BY id FOR UPDATE` as any[]).map((i) => [i.id, i]));
    const journal: JLine[] = [], text = `Internal requisition ${r.ir_number}`, now = Date.now(), short: string[] = [];
    for (const l of lines) {
      const i = items.get(l.item_id), q = n(l.quantity_requested), cost = n(i?.last_unit_cost);
      if (!i) throw new ShopError("An item on this requisition no longer exists. Cancel the requisition and raise a new one.", 409);
      if (loan && (!i.loanable || !i.internal_use)) throw new ShopError(`${i.name} can't be loaned. Tick "Can be loaned" on its stock card in Inventory first.`, 409);
      const have = await balance(tx, i.id, p.store_id);
      if (have < q - 0.0001) { short.push(`${i.name}: ${r2(have)} ${i.unit_of_measure} in stock, ${r2(q)} needed`); continue; }
      await tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, reference_id, balance_after, notes, created_by, created_at)
        VALUES (${i.id}, ${p.store_id}, ${loan ? "loan_issue" : "internal_issue"}, ${q}, 'out', ${cost}, 'internal_requisition', ${r.id}, ${have - q}, ${slipNote(p.slip_number)}, ${by}, ${now})`;
      await tx`UPDATE internal_requisition_lines SET quantity_issued = ${q} WHERE id = ${l.id}`;
      if (loan) continue;
      const expense = i.gl_expense_account_id ?? r.expense_account_id;
      if (!expense) throw new ShopError("This requisition has no expense account.", 409);
      if (!i.gl_asset_account_id) throw new ShopError(`${i.name} has no stock account. Choose one under GL mapping on its item card.`, 409);
      const value = r2(q * cost);
      journal.push({ accountId: expense, debit: value, credit: 0, description: `${text}: ${i.name}` }, { accountId: i.gl_asset_account_id, debit: 0, credit: value, description: `${text}: ${i.name}` });
    }
    if (short.length) throw new ShopError(`Not enough stock. ${short.join("; ")}.`, 409);
    const je = await postJournal(tx, { date: hotelToday(), description: `${text} issued, picking slip ${p.slip_number}`, source: MODULE, sourceId: r.id, by }, journal);
    await tx`UPDATE internal_requisitions SET status = 'issued' WHERE id = ${r.id}`;
    await tx`UPDATE picking_slips SET status = 'posted', posted_by = ${by}, posted_at = ${now}, journal_entry_id = ${je} WHERE id = ${id}`;
    return { r, p };
  }) as Promise<any>;
}

async function reverseSlip(id: number, by: string, reason: string, again: boolean) {
  return sql.begin(async (tx: any) => {
    const { r, p } = await lock(tx, id);
    if (p.status !== "posted" || r.status !== "issued") throw new ShopError(`Only a posted slip can be reversed. ${p.slip_number} is ${SLIP_LABEL[p.status as SlipRow["status"]].toLowerCase()}.`, 409);
    if ((await tx`SELECT 1 FROM internal_requisition_lines WHERE requisition_id = ${r.id} AND quantity_returned > 0.0001 LIMIT 1`).length) throw new ShopError(`Some of this loan is already back in stock. Record the rest with Return on ${r.ir_number}.`, 409);
    const out = await tx`SELECT * FROM stock_ledger WHERE reference_type = 'internal_requisition' AND reference_id = ${r.id} AND direction = 'out' AND notes = ${slipNote(p.slip_number)} ORDER BY id` as any[];
    if (!out.length) throw new ShopError("The stock movement of this slip was not found.", 409);
    await tx`SELECT id FROM inventory_items WHERE id IN ${tx(out.map((o) => o.item_id))} ORDER BY id FOR UPDATE`;
    const now = Date.now();
    for (const o of out) await tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, reference_id, balance_after, notes, created_by, created_at)
      VALUES (${o.item_id}, ${o.store_id}, 'issue_reversed', ${o.quantity}, 'in', ${o.unit_cost}, 'internal_requisition', ${r.id}, ${(await balance(tx, o.item_id, o.store_id)) + n(o.quantity)}, ${`${slipNote(p.slip_number)} reversed: ${reason}`}, ${by}, ${now})`;
    // The accounts get an opposite entry dated today, like the stock. The first entry stays as it was.
    const js = p.journal_entry_id ? await tx`SELECT l.* FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE j.id = ${p.journal_entry_id} AND j.status <> 'cancelled' ORDER BY l.id` as any[] : [];
    const je = await postJournal(tx, { date: hotelToday(), description: `Picking slip ${p.slip_number} reversed: ${reason}`, source: MODULE, sourceId: r.id, by }, js.map((l) => ({ accountId: l.account_id, debit: n(l.credit), credit: n(l.debit), description: `Reversal of ${l.description ?? p.slip_number}` })));
    await tx`UPDATE internal_requisition_lines SET quantity_issued = 0 WHERE requisition_id = ${r.id}`;
    await tx`UPDATE picking_slips SET status = 'reversed', reversed_by = ${by}, reversed_at = ${now}, reverse_reason = ${reason}, reversal_journal_entry_id = ${je} WHERE id = ${id}`;
    if (again) { await tx`UPDATE internal_requisitions SET status = 'approved' WHERE id = ${r.id}`; await openSlip(tx, r.id, r.store_id); }
    else await tx`UPDATE internal_requisitions SET status = 'cancelled', cancel_reason = ${`${p.slip_number} reversed: ${reason}`} WHERE id = ${r.id}`;
    return { r, p };
  }) as Promise<any>;
}

export async function slipPdf(s: Slip): Promise<Buffer> {
  const settings = await storage.getSettings() as any, live = ["waiting", "posted"].includes(s.status), stamp = live ? await stampFor("picking_slip") : null, signed = live ? await signatureOn("internal_requisition", s.requisitionId) : null;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 }), chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const dark = "#2a2118", muted = "#6b6157", rule = "#d9d0c4", day = (t: number | null) => (t ? new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
    drawCompanyHeaderName(doc, companyDisplayName(settings), 50, 48, 290, "#b5502f");
    doc.fillColor(dark).font("Helvetica-Bold").fontSize(17).text("PICKING SLIP", 345, 50, { width: 200, align: "right" });
    doc.font("Helvetica").fontSize(10).fillColor(muted).text(`${s.number}  ·  ${SLIP_LABEL[s.status]}`, 345, 74, { width: 200, align: "right" });
    let y = 112;
    const fact = (label: string, value: string, x: number, width = 235) => { doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(label, x, y); doc.font("Helvetica-Bold").fontSize(10.5).fillColor(dark).text(value || "-", x, y + 11, { width, height: 26, ellipsis: true }); };
    const facts: [string, string][] = [["Store", s.store], ["Requisition", `${s.requisition}${s.type === "loan" ? " (loan)" : ""}`], ["Requested by", `${s.requestedBy}${s.department ? `, ${s.department}` : ""}`], ["Approved by", `${s.approvedBy ?? ""}${signed ? `, ${stampDate(signed.at)}` : ""}`], ["Purpose", s.purpose], s.type === "loan" ? ["Return by", s.returnBy ? loanDate(s.returnBy) : "Not set"] : ["Slip date", day(s.createdAt)]];
    facts.forEach(([l, v], i) => {
      const mine = signed && l === "Approved by";
      if (mine) try { doc.image(signed.image, 430, y, { fit: [115, 34], align: "center", valign: "center" }); } catch { /* the name stands alone */ }
      fact(l, v, i % 2 ? 310 : 50, mine ? 115 : 235); if (i % 2) y += 42;
    });
    const cols: [string, number, number, "left" | "right"][] = [["Item", 50, 205, "left"], ["Shelf", 260, 55, "left"], ["Bin", 320, 50, "left"], ["Quantity", 375, 85, "right"], ["Picked", 475, 70, "right"]];
    const head = () => { doc.font("Helvetica-Bold").fontSize(9).fillColor(muted); for (const [t, x, w, align] of cols) doc.text(t, x, y, { width: w, align }); y += 15; doc.moveTo(50, y).lineTo(545, y).strokeColor(rule).stroke(); y += 8; };
    y += 6; head();
    for (const l of s.lines) {
      doc.font("Helvetica").fontSize(10); const h = Math.max(24, doc.heightOfString(`${l.code}  ${l.name}`, { width: 205 }) + 12);
      if (y + h > 660) { y = nextPage(doc, `PICKING SLIP ${s.number}`); head(); doc.font("Helvetica").fontSize(10); }
      doc.fillColor(dark); [`${l.code}  ${l.name}`, l.shelf || "-", l.bin || "-", `${l.quantity} ${l.unit}`].forEach((t, i) => doc.text(t, cols[i][1], y, { width: cols[i][2], align: cols[i][3] }));
      doc.moveTo(485, y + 11).lineTo(545, y + 11).strokeColor(muted).stroke();
      y += h; doc.moveTo(50, y - 6).lineTo(545, y - 6).strokeColor(rule).stroke();
    }
    y = stamp ? Math.max(Math.min(y + 40, 667), 600) : Math.max(y + 40, 600);
    if (stamp) {
      drawSignBlock(doc, y, ["Issued by (storekeeper)", "Received by"].map((t) => ({ label: `${t}: name, signature, date` })), stamp, stampDate(s.postedAt ?? s.createdAt));
      y += 44;
      doc.font("Helvetica").fontSize(9).fillColor(muted);
    } else ["Issued by (storekeeper)", "Received by"].forEach((t, i) => { const x = i ? 310 : 50; doc.moveTo(x, y + 30).lineTo(x + 235, y + 30).strokeColor(dark).stroke(); doc.font("Helvetica").fontSize(9).fillColor(muted).text(`${t}: name, signature, date`, x, y + 36); });
    if (s.postedAt) doc.text(`Posted by ${s.postedBy}, ${day(s.postedAt)}`, 50, y + 60, { width: 495 });
    if (s.reversedAt) doc.text(`Reversed by ${s.reversedBy}, ${day(s.reversedAt)}: ${s.reason}`, 50, y + 74, { width: 495 });
    doc.end();
  });
}

export function registerPickingRoutes(app: Express) {
  const can = requireModule(MODULE);
  app.get(P, can, wrap(async (req, res) => { res.json(inMyStores(req, await listSlips()).slice(0, 200)); }));
  app.get(`${P}/:id`, can, wrap(async (req, res) => { res.json(await readSlip(req, idOf(req))); }));
  app.get(`${P}/:id/pdf`, can, wrap(async (req, res) => {
    const s = await readSlip(req, idOf(req)), pdf = await slipPdf(s);
    res.setHeader("Content-Type", "application/pdf").setHeader("Content-Disposition", `inline; filename="${s.number}.pdf"`).send(pdf);
  }));
  const must = (req: Request, act: keyof typeof RIGHT) => { const no = refusal(req, act); if (no) throw new ShopError(no, 403); };
  app.post(`${P}/:id/post`, can, wrap(async (req, res) => {
    must(req, "post");
    const { r, p } = await postSlip(idOf(req), who(req));
    res.json(await readSlip(req, p.id));
    if (r.requested_by !== who(req)) void notifyUserByFullName(r.requested_by, { category: "stock", linkPath: "/internal-requisitions", title: `${r.ir_number}: stock issued`, body: `${p.slip_number} posted by ${who(req)}.${r.type === "loan" && r.return_by ? ` Return by ${loanDate(r.return_by)}.` : ""}` });
  }));
  app.post(`${P}/:id/reverse`, can, wrap(async (req, res) => {
    must(req, "reverse");
    const reason = str(req.body?.reason, 300), again = req.body?.pickAgain !== false, by = who(req);
    if (!reason) throw new ShopError("Enter the reason for reversing.");
    const { r, p } = await reverseSlip(idOf(req), by, reason, again), base = buildOriginFromRequest(req);
    res.json(await readSlip(req, p.id));
    const note = { category: "stock", linkPath: PAGE, title: `${p.slip_number} reversed`, body: `${r.ir_number}: stock put back by ${by}. ${reason}` };
    void (async () => {
      await officeAlert(MODULE, note, { excludeUserId: (req as any).user?.id, base });
      if (r.requested_by !== by) await notifyUserByFullName(r.requested_by, { ...note, linkPath: "/internal-requisitions" });
      if (again) await sendSlip(r.id, base);
    })().catch((e) => console.error("[picking] notify:", e));
  }));
  // Who can be set as a store's storekeeper.
  app.get("/api/inventory/storekeepers", requireModule("inventory"), wrap(async (req, res) => { res.json((await canPick(Number(req.query.storeId) || null)).map((u) => ({ id: u.id, name: u.fullName ?? u.username }))); }));
}
