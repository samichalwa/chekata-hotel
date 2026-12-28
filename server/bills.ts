// Supplier bills: recording, 3-way match, approval, posting, statements and due-date reminders. Paying them: vouchers.ts.
import type { Express, Request } from "express";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { sql, storage } from "./storage";
import { requireAdmin, requireModule } from "./auth";
import { getCurrentEnvironment } from "./db-context";
import { hotelToday, notifyModuleUsers, officeAlert } from "./director";
import { buildOriginFromRequest } from "./approvals";
import { ShopError, kes, n, r2, str, who, wrap as shopWrap } from "./shop";
import { dropCredit, listCredits, raiseCredit, type CreditLine } from "./credits";
import { accountByCode, actor, askApprovers, idOf, isDate, may, mustDecide, nextNumber, plain, postJournal, routeTo, signed, tellRequester, type JLine } from "./payables";
import { BILL_DEFAULTS, BILL_FILE_MAX, addDaysIso, billable, invoiceKey, lineAmounts, matchBill, supplierPayable, type BillLineInput, type BillSettings, type PoLine } from "@shared/bills";
import { lineType, poPlain, type LineType } from "@shared/orders";
import { supplierStatus } from "@shared/supplier-card";
import type { AutomationSettings } from "@shared/automations";

const PAGE = "/finance-daily/bills", B = "/api/finance/supplier-bills";
const wrap: typeof shopWrap = (fn) => shopWrap(async (req, res) => {
  try { await fn(req, res); } catch (e: any) {
    if (e?.code === "23505" && String(e?.constraint_name ?? e?.message).includes("uq_supplier_bills_invoice")) throw new ShopError("This supplier's invoice number is already recorded.", 409);
    throw e;
  }
});

export async function billSettings(tx: any = sql): Promise<BillSettings> {
  const [r] = await tx`SELECT data FROM bill_settings WHERE id = 1`;
  try { return { ...BILL_DEFAULTS, ...(r ? JSON.parse(r.data) : {}) }; } catch { return { ...BILL_DEFAULTS }; }
}

// ---------- the order side of the match ----------
type OrderLine = PoLine & { type: LineType; cleared: number; clearedQty: number; accountId: number | null };
/** Ordered, received and already billed, line by line. Bills held for quantity don't count as billed. Goods returned are taken off,
 *  except billed ones the supplier is replacing: those stay billed and are still to come. */
export async function poLines(tx: any, po: any, exceptBill = 0): Promise<OrderLine[]> {
  // Direct orders received before goods receipts covered them came in whole.
  const whole = po.type === "direct" && po.status === "received" && !(await tx`SELECT 1 FROM goods_receipts WHERE po_id = ${po.id} LIMIT 1`).length;
  const rows = await tx`SELECT l.*, (SELECT i.gl_asset_account_id FROM inventory_items i WHERE i.id = l.item_id) AS item_account, COALESCE(g.q, 0) AS gq, COALESCE(g.v, 0) AS gv, COALESCE(b.q, 0) AS bq, COALESCE(b.cq, 0) AS cq, COALESCE(b.cv, 0) AS cv, COALESCE(t.q, 0) AS tq, COALESCE(t.v, 0) AS tv, COALESCE(t.wq, 0) AS wq, COALESCE(t.wv, 0) AS wv, COALESCE(t.late, 0) AS late, COALESCE(c.q, 0) AS nq, COALESCE(c.v, 0) AS nv, COALESCE(c.late, 0) AS nlate FROM purchase_order_lines l
    LEFT JOIN LATERAL (SELECT SUM(x.quantity_received::text::numeric) AS q, SUM(x.quantity_received::text::numeric * x.unit_cost::text::numeric) AS v FROM goods_receipt_lines x JOIN goods_receipts r ON r.id = x.grn_id WHERE x.po_line_id = l.id AND r.status NOT IN ('cancelled', 'reversed')) g ON TRUE
    LEFT JOIN LATERAL (SELECT SUM(x.quantity) AS q, SUM(x.value) AS v, SUM(x.quantity - x.replaced - x.short) FILTER (WHERE x.billed = 1 AND r.replace = 1) AS wq, SUM(x.value * (x.quantity - x.replaced - x.short) / x.quantity) FILTER (WHERE x.billed = 1 AND r.replace = 1) AS wv, SUM(CASE WHEN r.replace = 1 THEN x.short ELSE x.quantity END) FILTER (WHERE x.billed = 0) AS late
      FROM supplier_return_lines x JOIN supplier_returns r ON r.id = x.return_id WHERE x.po_line_id = l.id AND r.status = 'posted') t ON TRUE
    LEFT JOIN LATERAL (SELECT SUM(x.quantity) AS q, SUM(x.cleared_value) AS v, SUM(x.quantity) FILTER (WHERE s.bill_id IS NOT NULL) AS late FROM supplier_credit_lines x JOIN supplier_credits s ON s.id = x.credit_id WHERE x.po_line_id = l.id AND s.status <> 'cancelled' AND s.bill_id IS DISTINCT FROM ${exceptBill}) c ON TRUE
    LEFT JOIN LATERAL (SELECT SUM(x.quantity) AS q, SUM(x.quantity) FILTER (WHERE s.status = 'approved') AS cq, SUM(x.cleared_value) FILTER (WHERE s.status = 'approved') AS cv FROM supplier_bill_lines x JOIN supplier_bills s ON s.id = x.bill_id
      WHERE x.po_line_id = l.id AND s.id <> ${exceptBill} AND s.status IN ('pending_review', 'pending_approval', 'approved')) b ON TRUE
    WHERE l.po_id = ${po.id} ORDER BY l.id` as any[];
  return rows.map((r) => ({ id: r.id, description: r.description, unit: r.unit_of_measure, ordered: n(r.quantity), price: n(r.unit_cost),
    type: lineType(r.type), received: whole ? n(r.quantity) : n(r.gq) - n(r.tq) + n(r.wq), receivedValue: r2(whole ? n(r.line_total) : n(r.gv) - n(r.tv) + n(r.wv)), billed: Math.max(0, n(r.bq) - n(r.nq)), clearedQty: n(r.cq) - n(r.nq), cleared: n(r.cv) - n(r.nv), extra: Math.max(0, n(r.late) - n(r.nlate)), accountId: r.account_id ?? (r.type === "direct" ? po.expense_account_id : r.item_account) ?? null }));
}

const camelLine = (l: any): BillLineInput & { id: number } => ({ id: l.id, poLineId: l.po_line_id, accountId: l.account_id, description: l.description, quantity: n(l.quantity), unitPrice: n(l.unit_price), vatable: !!l.vatable });
const linesOf = async (tx: any, billId: number) => (await tx`SELECT * FROM supplier_bill_lines WHERE bill_id = ${billId} ORDER BY id` as any[]).map(camelLine);

/** Receiving goods already credited the supplier's account at the received cost, so a bill adds only the difference, plus any lines without an order. */
async function postBill(tx: any, b: any, by: string) {
  const lines = await linesOf(tx, b.id), amounts = lineAmounts(lines, n(b.vat), !!b.includes_vat), claim = b.claim_vat ? n(b.vat) : 0;
  const [po] = b.po_id ? await tx`SELECT * FROM purchase_orders WHERE id = ${b.po_id} FOR UPDATE` as any[] : [];
  const order = po ? await poLines(tx, po, b.id) : [];
  const post: JLine[] = [], credit: CreditLine[] = [];
  const direct: { accountId: number; amount: number }[] = [];
  let received = 0, own = 0, stocked = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], p = order.find((x) => x.id === l.poLineId);
    if (!p) { const cost = r2(claim ? amounts[i].net : amounts[i].gross); post.push(signed(l.accountId!, cost, `${b.bill_number} ${l.description}`)); own += cost; continue; }
    const leftQty = p.received - p.clearedQty, leftValue = r2(p.receivedValue - p.cleared);
    // Goods that went back before the invoice came: billed in full, and the supplier owes a credit note for them.
    const back = l.quantity - Math.max(0, leftQty);
    if (back > 0.0001 && back <= (p.extra ?? 0) + 0.0001) credit.push({ returnLineId: null, poLineId: p.id, quantity: back, cleared: 0, amount: r2((amounts[i].gross * back) / l.quantity), vat: claim ? r2(((amounts[i].gross - amounts[i].net) * back) / l.quantity) : 0 });
    else if (back > 0.0001) throw new ShopError(`${p.description}: only ${r2(Math.max(0, leftQty))} received and not billed. Receive the goods first.`, 409);
    const value = l.quantity >= leftQty - 0.0001 ? leftValue : r2(leftValue * (l.quantity / leftQty));
    await tx`UPDATE supplier_bill_lines SET cleared_value = ${value} WHERE id = ${l.id}`;
    received += value;
    // What a direct expense line cost above or below the order belongs to its own expense account.
    if (p.type === "direct" && p.accountId) direct.push({ accountId: p.accountId, amount: r2((claim ? amounts[i].net : amounts[i].gross) - value) });
    else stocked = true;
  }
  // What is left after VAT, own lines and goods already received: price differences and rounding.
  let difference = r2(n(b.total) - claim - own - received);
  for (const [i, d] of Array.from(direct.entries())) {
    const amount = !stocked && i === direct.length - 1 ? difference : d.amount;
    if (amount) post.push(signed(d.accountId, amount, `${b.bill_number} price difference on ${po.po_number}`));
    difference = r2(difference - amount);
  }
  if (difference && po) post.push(signed(await accountByCode(tx, "5220", "Purchase Price Differences"), difference, `${b.bill_number} price difference on ${po.po_number}`));
  else if (difference) post[0] = signed(post[0].accountId, post[0].debit - post[0].credit + difference, post[0].description);
  if (claim) post.push(signed(await accountByCode(tx, "1220", "Input VAT Claimable"), claim, `${b.bill_number} VAT`));
  post.push(signed(b.payable_account_id, -r2(n(b.total) - received), `${b.bill_number} invoice ${b.invoice_number}`));
  // An invoice dated in a closed period is posted today instead.
  const [p] = await tx`SELECT status FROM accounting_periods WHERE ${b.invoice_date} BETWEEN start_date AND end_date ORDER BY id DESC LIMIT 1`;
  const j = await postJournal(tx, { date: p?.status === "closed" ? hotelToday() : b.invoice_date, description: `Supplier bill ${b.bill_number}: invoice ${b.invoice_number}`, source: "supplier_bill", sourceId: b.id, by }, post);
  await tx`UPDATE supplier_bills SET status = 'approved', approved_by = ${by}, approved_at = ${Date.now()}, journal_entry_id = ${j} WHERE id = ${b.id}`;
  if (credit.length) await raiseCredit(tx, { supplierId: b.supplier_id, poId: po.id, poNumber: po.po_number, payable: b.payable_account_id, billId: b.id, by }, credit);
}

/** Works out where a bill goes next: held for quantity, to an approver, or straight to payment when it matches. The order is locked first, always. */
async function settle(tx: any, id: number, to: { ruleId: number | null; status: string }): Promise<any> {
  const [b] = await tx`SELECT * FROM supplier_bills WHERE id = ${id}` as any[];
  const lines = await linesOf(tx, id), s = await billSettings(tx);
  const [po] = b.po_id ? await tx`SELECT * FROM purchase_orders WHERE id = ${b.po_id} FOR UPDATE` as any[] : [];
  const m = matchBill({ lines, vat: n(b.vat), includesVat: !!b.includes_vat, total: n(b.total) }, po ? await poLines(tx, po, id) : null, s);
  if (m.errors.length) throw new ShopError(m.errors[0]);
  const holds = [...m.holds];
  if (!po) {
    holds.push("No purchase order.");
    const open = await tx`SELECT po_number FROM purchase_orders WHERE supplier_id = ${b.supplier_id} AND status IN ('approved', 'partially_received') ORDER BY id DESC LIMIT 3` as any[];
    if (open.length) holds.push(`This supplier has open orders: ${open.map((o) => o.po_number).join(", ")}.`);
  }
  const status = m.quantity.length ? "waiting_goods" : holds.length ? to.status : "approved";
  await tx`UPDATE supplier_bills SET status = ${status}, reasons = ${JSON.stringify([...m.quantity, ...holds])}, match_notes = ${JSON.stringify(m.notes)}, approval_rule_id = ${to.ruleId}, reviewed_by = NULL, reviewed_at = NULL, rejected_reason = NULL WHERE id = ${id}`;
  if (status === "approved") await postBill(tx, b, "Matched to order");
  return (await tx`SELECT b.*, s.name AS supplier FROM supplier_bills b JOIN suppliers s ON s.id = b.supplier_id WHERE b.id = ${id}` as any[])[0];
}
async function tellNext(b: any, origin: string) {
  const what = `${b.supplier}, invoice ${b.invoice_number}, ${kes(n(b.total))}`, why = JSON.parse(b.reasons || "[]") as string[];
  if (b.status === "waiting_goods") await notifyModuleUsers("purchasing", { category: "approval", title: `${b.bill_number} is held: quantity`, body: `${what}. ${why[0]}`, linkPath: "/purchasing/orders" });
  else if (b.status !== "approved") await askApprovers(origin, "bill", b.bill_number, b.requested_by, `${what}. ${why.join(" ")}`, { approvalRuleId: b.approval_rule_id, status: b.status });
  else await notifyModuleUsers("finance-daily", { category: "approval", title: `${b.bill_number} is ready to pay`, body: `${what}, due ${b.due_date}`, linkPath: PAGE });
  if (b.status === "approved") await tellCredit(b, origin);
}
/** An approved bill that charges for goods already returned: finance asks the supplier for a credit note. */
async function tellCredit(b: any, base: string) {
  const [c] = await listCredits(sql`c.bill_id = ${b.id} AND c.status = 'awaiting'`, 1);
  if (c) await officeAlert("finance-daily", { category: "bill", linkPath: PAGE, title: `Get a credit note of ${kes(c.expected)} from ${b.supplier}`, body: `${b.bill_number ?? b.number} charges for goods already returned: ${c.items}. Record it on ${c.number} under Supplier bills, Credit notes.` }, { base });
}

/** Called when goods come in or a bill is cancelled: bills held for quantity on that order are checked again, the oldest first. */
export async function recheckBills(poId: number, origin: string): Promise<void> {
  for (const w of await sql`SELECT id, total FROM supplier_bills WHERE po_id = ${poId} AND status = 'waiting_goods' ORDER BY id`.catch(() => []) as any[]) {
    try {
      const to = await routeTo("supplier_bill", n(w.total));
      const b = await sql.begin(async (tx: any) => {
        await tx`SELECT 1 FROM purchase_orders WHERE id = ${poId} FOR UPDATE`;
        return (await tx`SELECT 1 FROM supplier_bills WHERE id = ${w.id} AND status = 'waiting_goods' FOR UPDATE`).length ? settle(tx, w.id, to) : null;
      }) as any;
      if (b && b.status !== "waiting_goods") await tellNext(b, origin);
    } catch (e) { console.error(`[bills] recheck of ${w.id}:`, e); }
  }
}

// ---------- reading ----------
const paidRow = () => sql`v.status = 'posted' AND COALESCE(j.status, 'posted') <> 'cancelled'`;
async function loadBills(where: any, limit = 200, order?: any): Promise<any[]> {
  const today = hotelToday();
  const rows = await sql`SELECT * FROM (SELECT b.*, s.name AS supplier, p.po_number, COALESCE(x.paid, 0) AS paid, COALESCE(x.pending, 0) AS pending, COALESCE(k.credited, 0) AS credited, ROUND((b.total - COALESCE(x.paid, 0) - COALESCE(k.credited, 0))::numeric, 2)::float8 AS balance
    FROM supplier_bills b JOIN suppliers s ON s.id = b.supplier_id LEFT JOIN purchase_orders p ON p.id = b.po_id
    LEFT JOIN LATERAL (SELECT SUM(a.amount) FILTER (WHERE ${paidRow()}) AS paid, SUM(a.amount) FILTER (WHERE v.status NOT IN ('posted', 'cancelled', 'rejected')) AS pending
      FROM supplier_bill_payments a JOIN payment_vouchers v ON v.id = a.voucher_id LEFT JOIN journal_entries j ON j.id = v.journal_entry_id WHERE a.bill_id = b.id) x ON TRUE
    LEFT JOIN LATERAL (SELECT SUM(u.amount) AS credited FROM supplier_credit_uses u WHERE u.bill_id = b.id AND u.cancelled_at IS NULL) k ON TRUE) b
    WHERE ${where} ORDER BY ${order ?? sql`b.id DESC`} LIMIT ${limit}` as any[];
  return rows.map((b) => {
    const live = b.status === "approved", balance = live ? r2(n(b.balance)) : 0;
    return { id: b.id, number: b.bill_number, supplierId: b.supplier_id, supplier: b.supplier, poId: b.po_id, poNumber: b.po_number, invoiceNumber: b.invoice_number, invoiceDate: b.invoice_date, dueDate: b.due_date,
      includesVat: !!b.includes_vat, vat: n(b.vat), claimVat: !!b.claim_vat, total: n(b.total), status: b.status, reasons: JSON.parse(b.reasons || "[]") as string[], matchNotes: JSON.parse(b.match_notes || "[]") as string[],
      requestedBy: b.requested_by, createdAt: n(b.created_at), reviewedBy: b.reviewed_by, approvedBy: b.approved_by, approvedAt: b.approved_at ? n(b.approved_at) : null, rejectedReason: b.rejected_reason, cancelReason: b.cancel_reason,
      notes: b.notes, file: b.file_name, payableAccountId: b.payable_account_id, ruleId: b.approval_rule_id, paid: r2(n(b.paid)), credited: r2(n(b.credited)), pending: r2(n(b.pending)), balance, toPay: Math.max(0, r2(balance - n(b.pending))),
      daysLate: live && balance >= 0.01 ? Math.max(0, Math.round((Date.parse(today) - Date.parse(b.due_date)) / 86_400_000)) : 0 };
  });
}
export const openBills = () => loadBills(sql`b.status = 'approved' AND b.balance >= 0.01`, 5000, sql`b.due_date, b.id`);
/** One supplier's bills for its card: everything unpaid, and the latest 200. */
export const supplierBills = async (id: number) => ({ open: await loadBills(sql`b.supplier_id = ${id} AND b.status = 'approved' AND b.balance >= 0.01`, 5000), all: await loadBills(sql`b.supplier_id = ${id}`) });
const oneBill = async (id: number) => { const [b] = await loadBills(sql`b.id = ${id}`, 1); if (!b) throw new ShopError("Bill not found.", 404); return b; };
/** A bill's own posting is undone by cancelling the bill, so the two never disagree. */
export async function billOwning(journalId: number): Promise<string | null> {
  const [b] = await sql`SELECT bill_number FROM supplier_bills WHERE journal_entry_id = ${journalId} AND status = 'approved'` as any[];
  return b?.bill_number ?? null;
}

// ---------- invoice copy ----------
const fileRoot = () => path.join(process.cwd(), "uploads-private", getCurrentEnvironment(), "bills");
const jpg: [string, (b: Buffer) => boolean] = ["image/jpeg", (b) => b.subarray(0, 3).toString("hex") === "ffd8ff"];
const TYPES = new Map<string, [string, (b: Buffer) => boolean]>([["pdf", ["application/pdf", (b) => b.subarray(0, 1024).includes("%PDF-")]], ["jpg", jpg], ["jpeg", jpg], ["png", ["image/png", (b) => b.subarray(0, 4).toString("hex") === "89504e47"]]]);
function readCopy(f: any): { name: string; ext: string; stored: string; buf: Buffer } | null {
  if (!f?.dataBase64) return null;
  const name = path.basename(str(f.filename, 200)).replace(/[^\w .()-]/g, "_").slice(-120), ext = path.extname(name).slice(1).toLowerCase(), type = TYPES.get(ext);
  if (!type) throw new ShopError("Attach a PDF, JPG or PNG.");
  const raw = String(f.dataBase64), buf = Buffer.from(raw.slice(raw.indexOf(",") + 1), "base64");
  if (buf.length > BILL_FILE_MAX) throw new ShopError("The invoice copy is over 700 KB. Attach a smaller scan or a photo.");
  if (!buf.length || !type[1](buf)) throw new ShopError("That file doesn't match its name. Save it again and retry.");
  return { name, ext, buf, stored: `${Date.now()}-${randomBytes(8).toString("hex")}.${ext}` };
}

// ---------- recording ----------
function readBill(raw: any) {
  const invoiceNumber = str(raw?.invoiceNumber, 60), total = r2(n(raw?.total)), vat = r2(n(raw?.vat)), today = hotelToday();
  if (!invoiceKey(invoiceNumber)) throw new ShopError("Enter the supplier's invoice number.");
  if (!isDate(raw?.invoiceDate)) throw new ShopError("Enter the invoice date.");
  if (raw.invoiceDate > today) throw new ShopError("The invoice date can't be in the future.");
  if (raw.invoiceDate < addDaysIso(today, -730)) throw new ShopError("The invoice date is more than two years ago.");
  if (!isDate(raw?.dueDate) || raw.dueDate < raw.invoiceDate) throw new ShopError("The due date can't be before the invoice date.");
  if (raw.dueDate > addDaysIso(raw.invoiceDate, 730)) throw new ShopError("The due date is more than two years after the invoice date.");
  if (!(total > 0) || total > 1e9) throw new ShopError("Enter the invoice total.");
  if (vat < 0 || vat >= total) throw new ShopError("VAT must be less than the invoice total.");
  const lines: BillLineInput[] = (Array.isArray(raw.lines) ? raw.lines : []).map((l: any) => ({ poLineId: Number(l?.poLineId) || null, accountId: Number(l?.accountId) || null, description: str(l?.description, 200), quantity: n(l?.quantity), unitPrice: n(l?.unitPrice), vatable: l?.vatable !== false }));
  if (!lines.length || lines.length > 200) throw new ShopError("Enter at least one line.");
  const seen = new Set<number>();
  for (const l of lines) {
    if (!(l.quantity > 0) || !(l.unitPrice >= 0) || l.quantity > 1e8 || l.unitPrice > 1e9) throw new ShopError("Each line needs a quantity and a price.");
    if (l.poLineId) { if (seen.has(l.poLineId)) throw new ShopError("Each order line can appear once on a bill."); seen.add(l.poLineId); }
    else if (l.description.length < 2) throw new ShopError("Enter what each line is for.");
  }
  return { invoiceNumber, total, vat, includesVat: raw.includesVat !== false, invoiceDate: raw.invoiceDate as string, dueDate: raw.dueDate as string, notes: str(raw.notes, 500) || null, lines };
}

async function saveBill(req: Request, id: number | null) {
  const raw = req.body ?? {}, b = readBill(raw), poId = Number(raw.poId) || null, copy = readCopy(raw.file), to = await routeTo("supplier_bill", b.total);
  if (copy) { fs.mkdirSync(fileRoot(), { recursive: true }); fs.writeFileSync(path.join(fileRoot(), copy.stored), copy.buf, { mode: 0o600 }); }
  try {
    const saved: any = await sql.begin(async (tx: any) => {
      const [po] = poId ? await tx`SELECT * FROM purchase_orders WHERE id = ${poId} FOR UPDATE` as any[] : [];
      const [old] = id ? await tx`SELECT * FROM supplier_bills WHERE id = ${id} FOR UPDATE` as any[] : [];
      if (id && !old) throw new ShopError("Bill not found.", 404);
      if (old && (old.status === "approved" || old.status === "cancelled")) throw new ShopError(`${old.bill_number} is ${old.status}, so it can't be changed.${old.status === "approved" ? " Cancel it and record it again." : ""}`, 409);
      if (poId && !po) throw new ShopError("Purchase order not found.", 404);
      if (po && !["approved", "partially_received", "received"].includes(po.status)) throw new ShopError(`${po.po_number} is ${poPlain(po.status)}. Only an approved order can be billed.`, 409);
      const supplierId = po ? po.supplier_id : Number(raw.supplierId) || 0;
      const [sup] = await tx`SELECT s.name, s.status, COALESCE(s.payable_account_id, c.payable_account_id) AS payable_account_id FROM suppliers s LEFT JOIN (SELECT i.code, i.payable_account_id FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id AND l.list_key = 'supplier_category') c ON c.code = s.category WHERE s.id = ${supplierId}` as any[];
      if (!sup) throw new ShopError("Choose the supplier.");
      // Goods already ordered can still be billed. A new bill with no order needs an active supplier.
      if (!po && sup.status !== "active" && old?.supplier_id !== supplierId) throw new ShopError(`${sup.name} is ${supplierStatus(sup.status).toLowerCase()}. A bill with no order needs an active supplier.`, 409);
      const [ownPayable] = !po && sup.payable_account_id ? await tx`SELECT id, code, name, type, active, blocked, kind, control, direct_posting, is_system FROM chart_of_accounts WHERE id = ${sup.payable_account_id}` as any[] : [];
      const payable = po ? po.payable_account_id : ownPayable && supplierPayable(ownPayable) ? ownPayable.id : await accountByCode(tx, "2000", "Accounts Payable");
      const orderIds = new Set(po ? (await tx`SELECT id FROM purchase_order_lines WHERE po_id = ${po.id}` as any[]).map((x) => x.id) : []);
      const s = await billSettings(tx), accounts = new Map((await tx`SELECT id, code, name, type, active, blocked, kind, control, direct_posting FROM chart_of_accounts` as any[]).map((a) => [a.id, a]));
      for (const l of b.lines) {
        if (l.poLineId) { if (!orderIds.has(l.poLineId)) throw new ShopError("A line isn't on this purchase order. Choose the order again."); }
        else if (po?.type === "direct" && po.expense_account_id) l.accountId = po.expense_account_id; // the order's account, whatever was sent
        else { const a = accounts.get(l.accountId); if (!a || !billable(a, s.accounts)) throw new ShopError(`${a ? `${a.code} ${a.name}` : "That account"} isn't offered on bills. Choose another account for "${l.description}".`); }
      }
      const v = { supplier_id: supplierId, po_id: po?.id ?? null, invoice_number: b.invoiceNumber, invoice_key: invoiceKey(b.invoiceNumber), invoice_date: b.invoiceDate, due_date: b.dueDate, payable_account_id: payable, includes_vat: b.includesVat ? 1 : 0, vat: b.vat,
        claim_vat: b.vat > 0 && raw.claimVat ? 1 : 0, total: b.total, notes: b.notes, status: "waiting_goods", ...(copy ? { file_name: copy.name, file_ext: copy.ext, file_stored: copy.stored } : {}) };
      let billId = id;
      if (old) { await tx`UPDATE supplier_bills SET ${tx(v)} WHERE id = ${id}`; await tx`DELETE FROM supplier_bill_lines WHERE bill_id = ${id}`; }
      else [{ id: billId }] = await tx`INSERT INTO supplier_bills ${tx({ ...v, bill_number: await nextNumber(tx, "supplier_bill"), requested_by: who(req), created_at: Date.now() })} RETURNING id`;
      for (const l of b.lines) await tx`INSERT INTO supplier_bill_lines (bill_id, po_line_id, account_id, description, quantity, unit_price, vatable) VALUES (${billId}, ${l.poLineId}, ${l.poLineId ? null : l.accountId}, ${l.description || "Order line"}, ${l.quantity}, ${l.unitPrice}, ${l.vatable ? 1 : 0})`;
      return settle(tx, billId!, to);
    });
    void tellNext(saved, buildOriginFromRequest(req)).catch((e) => console.error("[bills] notify:", e));
    return oneBill(saved.id);
  } catch (e) {
    if (copy) try { fs.unlinkSync(path.join(fileRoot(), copy.stored)); } catch { /* nothing to remove */ }
    throw e;
  }
}

// ---------- reports ----------
async function ageing() {
  const today = hotelToday(), by = new Map<number, any>(), blank = (b: { supplierId: number; supplier: string }) => ({ supplierId: b.supplierId, supplier: b.supplier, notDue: 0, d30: 0, d60: 0, d90: 0, over: 0, total: 0, toPay: 0, credit: 0 });
  for (const c of await listCredits(sql`c.status = 'open'`, 5000)) if (c.left >= 0.01) { const r = by.get(c.supplierId) ?? blank(c); r.credit = r2(r.credit + c.left); by.set(c.supplierId, r); }
  for (const b of await openBills()) {
    const late = Math.round((Date.parse(today) - Date.parse(b.dueDate)) / 86_400_000), k = late <= 0 ? "notDue" : late <= 30 ? "d30" : late <= 60 ? "d60" : late <= 90 ? "d90" : "over";
    const r = by.get(b.supplierId) ?? blank(b);
    r[k] = r2(r[k] + b.balance); r.total = r2(r.total + b.balance); r.toPay = r2(r.toPay + b.toPay); by.set(b.supplierId, r);
  }
  return Array.from(by.values()).sort((a, b) => b.total - a.total);
}
/** Goods or services received on orders with no approved bill yet. */
async function unbilled() {
  const out: any[] = [], TOGETHER = 8;
  const orders = await sql`SELECT p.*, s.name AS supplier, (SELECT MAX(g.received_at) FROM goods_receipts g WHERE g.po_id = p.id) AS last_in, (SELECT STRING_AGG(b.bill_number, ', ' ORDER BY b.id) FROM supplier_bills b WHERE b.po_id = p.id AND b.status IN ('waiting_goods', 'pending_review', 'pending_approval')) AS held
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id WHERE p.status IN ('partially_received', 'received') ORDER BY p.id DESC` as any[];
  for (let i = 0; i < orders.length && out.length < 200; i += TOGETHER) {
    const some = orders.slice(i, i + TOGETHER), lines = await Promise.all(some.map((po) => poLines(sql, po)));
    some.forEach((po, k) => {
      const value = r2(lines[k].reduce((t, l) => t + l.receivedValue - l.cleared, 0));
      if (value >= 0.01) out.push({ poId: po.id, poNumber: po.po_number, supplierId: po.supplier_id, supplier: po.supplier, value, lastReceived: n(po.last_in ?? po.approved_at ?? po.created_at), held: po.held });
    });
  }
  return out.slice(0, 200);
}
async function statement(supplierId: number, from: string, to: string) {
  const [s] = await sql`SELECT id, name, phone, email, payment_terms FROM suppliers WHERE id = ${supplierId}` as any[];
  if (!s) throw new ShopError("Supplier not found.", 404);
  const rows = await sql`SELECT invoice_date AS date, bill_number AS ref, 'Invoice ' || invoice_number AS what, total AS billed, 0::float8 AS paid, id FROM supplier_bills WHERE supplier_id = ${supplierId} AND status = 'approved' AND invoice_date <= ${to}
    UNION ALL SELECT v.voucher_date, v.voucher_number, 'Payment for ' || b.bill_number || COALESCE(' (' || v.payment_reference || ')', ''), 0, a.amount, 1000000000 + a.id FROM supplier_bill_payments a JOIN supplier_bills b ON b.id = a.bill_id JOIN payment_vouchers v ON v.id = a.voucher_id LEFT JOIN journal_entries j ON j.id = v.journal_entry_id
      WHERE b.supplier_id = ${supplierId} AND b.status = 'approved' AND ${paidRow()} AND v.voucher_date <= ${to}
    UNION ALL SELECT note_date, credit_number, 'Credit note ' || note_number, 0, amount, 2000000000 + id::bigint FROM supplier_credits WHERE supplier_id = ${supplierId} AND status = 'open' AND note_date IS NOT NULL AND note_date <= ${to}
    UNION ALL SELECT u.use_date, c.credit_number, 'Refund received' || COALESCE(' (' || u.reference || ')', ''), u.amount, 0, 3000000000 + u.id::bigint FROM supplier_credit_uses u JOIN supplier_credits c ON c.id = u.credit_id WHERE c.supplier_id = ${supplierId} AND u.kind = 'refund' AND u.cancelled_at IS NULL AND u.use_date <= ${to} ORDER BY 1, 6` as any[];
  const opening = r2(rows.filter((r) => r.date < from).reduce((t, r) => t + n(r.billed) - n(r.paid), 0));
  let run = opening;
  const lines = rows.filter((r) => r.date >= from).map((r) => ({ date: r.date, ref: r.ref, what: r.what, billed: n(r.billed), paid: n(r.paid), balance: (run = r2(run + n(r.billed) - n(r.paid))) }));
  return { supplier: { id: s.id, name: s.name, phone: s.phone, email: s.email, terms: s.payment_terms }, from, to, opening, lines: lines.slice(-200), more: Math.max(0, lines.length - 200), closing: run };
}

// ---------- reminders ----------
export async function remindBills(a: AutomationSettings, today: string, claim: (rule: string, ref: string, status: string, detail: string) => Promise<boolean>, base: string): Promise<number> {
  const due: { late: number; text: string; title: string }[] = [];
  for (const b of await openBills()) {
    const late = Math.round((Date.parse(today) - Date.parse(b.dueDate)) / 86_400_000);
    // Each mark goes out once, so a missed day is caught up on the next run.
    const mark = late > 0 ? `late${1 + Math.floor((late - 1) / a.billRepeatDays) * a.billRepeatDays}` : late === 0 ? "today" : -late <= a.billDaysBefore ? "before" : null;
    if (!mark) continue;
    const when = late > 0 ? `overdue by ${late} day${late === 1 ? "" : "s"}` : late === 0 ? "due today" : `due in ${-late} day${late === -1 ? "" : "s"}`;
    const text = `${b.number}: ${b.supplier}, invoice ${b.invoiceNumber}, ${kes(b.balance)} ${when}${b.pending ? `, ${kes(b.pending)} on a voucher` : ""}`;
    if (await claim("bill", `${b.id}:${b.dueDate}:${mark}`, "reminded", text)) due.push({ late, text, title: `Bill ${b.number}: ${when}` });
  }
  if (!due.length) return 0;
  const late = due.filter((d) => d.late > 0).length;
  await officeAlert("finance-daily", { category: "bill", linkPath: PAGE, title: due.length === 1 ? due[0].title : `${due.length} supplier bills to pay${late ? `, ${late} overdue` : ""}`,
    body: due.slice(0, 3).map((d) => d.text).join("; ") + (due.length > 3 ? ` and ${due.length - 3} more` : ""), lines: due.map((d) => d.text) }, { base });
  return due.length;
}

// ---------- routes ----------
export function registerBillRoutes(app: Express) {
  const can = requireModule("finance-daily");
  app.get(B, can, wrap(async (req, res) => {
    const view = String(req.query.view ?? "open"), typed = str(req.query.q, 60), find = `%${typed.toLowerCase().replace(/[%_\\]/g, "\\$&")}%`, key = invoiceKey(typed), today = hotelToday();
    const pick = view === "held" ? sql`b.status IN ('waiting_goods', 'pending_review', 'pending_approval')` : view === "overdue" ? sql`b.status = 'approved' AND b.balance >= 0.01 AND b.due_date < ${today}` : view === "paid" ? sql`b.status = 'approved' AND b.balance < 0.01` : view === "all" ? sql`TRUE` : sql`b.status = 'approved' AND b.balance >= 0.01`;
    const [rows, open, [h]] = await Promise.all([
      loadBills(sql`${pick} AND (${typed} = '' OR LOWER(b.supplier || ' ' || b.bill_number || ' ' || b.invoice_number || ' ' || COALESCE(b.po_number, '')) LIKE ${find} OR (${key} <> '' AND b.invoice_key = ${key}))`, 200, view === "open" || view === "overdue" ? sql`b.due_date, b.id` : undefined),
      openBills(), sql`SELECT COUNT(*)::int AS c FROM supplier_bills WHERE status IN ('waiting_goods', 'pending_review', 'pending_approval')` as any]);
    const late = open.filter((b) => b.daysLate > 0), sum = (l: any[]) => r2(l.reduce((t, b) => t + b.balance, 0));
    const due = await listCredits(sql`c.status IN ('awaiting', 'open')`, 5000), wait = due.filter((c) => c.status === "awaiting");
    res.json({ rows, summary: { credits: wait.length, creditsValue: r2(wait.reduce((t, c) => t + c.expected, 0)), toUse: r2(due.reduce((t, c) => t + c.left, 0)), owed: sum(open), openCount: open.length, overdue: sum(late), overdueCount: late.length, held: h.c } });
  }));
  app.get(`${B}/options`, can, wrap(async (_req, res) => {
    const [suppliers, accounts, orders, settings] = await Promise.all([
      sql`SELECT s.id, s.name, s.payment_terms AS "paymentTerms", COALESCE(s.expense_account_id, c.expense_account_id) AS "expenseAccountId" FROM suppliers s LEFT JOIN (SELECT i.code, i.expense_account_id FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id AND l.list_key = 'supplier_category') c ON c.code = s.category WHERE s.active = 1 ORDER BY LOWER(s.name)`,
      sql`SELECT id, code, name, type, active, blocked, kind, control, direct_posting, is_system AS "isSystem" FROM chart_of_accounts WHERE active = 1 AND type IN ('expense', 'asset') ORDER BY type DESC, code`,
      sql`SELECT p.id, p.po_number AS number, p.supplier_id AS "supplierId", s.name AS supplier, p.status, p.type, p.total_amount AS total FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id WHERE p.status IN ('approved', 'partially_received', 'received')
        AND EXISTS (SELECT 1 FROM purchase_order_lines l WHERE l.po_id = p.id AND (CASE WHEN p.cancelled_at IS NULL THEN l.quantity ELSE l.quantity_received END) > 0.0001 + COALESCE((SELECT SUM(x.quantity) FROM supplier_bill_lines x JOIN supplier_bills b ON b.id = x.bill_id WHERE x.po_line_id = l.id AND b.status IN ('pending_review', 'pending_approval', 'approved')), 0)) ORDER BY p.id DESC LIMIT 200`,
      billSettings()]);
    res.json({ suppliers, accounts: accounts.filter((a: any) => billable(a, settings.accounts)), orders, settings });
  }));
  const choices = async () => await sql`SELECT id, code, name, type, active, blocked, kind, control, direct_posting FROM chart_of_accounts a WHERE active = 1 AND code NOT IN ('5220', '5230') AND (type = 'expense' OR (type = 'asset' AND is_system = 0 AND id NOT IN (SELECT gl_account_id FROM bank_accounts) AND NOT EXISTS (SELECT 1 FROM inventory_items i WHERE i.gl_asset_account_id = a.id) AND name !~* 'inventory|stock')) ORDER BY type DESC, code` as any[];
  /** Every account an administrator may offer on bills. Cash, receivables, VAT and stock never appear. */
  app.get(`${B}/account-choices`, requireAdmin, wrap(async (_req, res) => {
    const s = await billSettings(), all = await choices();
    res.json(all.map((a) => ({ id: a.id, code: a.code, name: a.name, type: a.type, on: billable(a, s.accounts), usual: billable(a, {}) })));
  }));
  app.get(`${B}/orders/:id`, can, wrap(async (req, res) => {
    const names = new Map((await sql`SELECT id, code, name FROM chart_of_accounts` as any[]).map((a) => [a.id, `${a.code} ${a.name}`]));
    const [po] = await sql`SELECT p.*, s.name AS supplier, s.payment_terms FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ${idOf(req)}` as any[];
    if (!po) throw new ShopError("Purchase order not found.", 404);
    res.json({ id: po.id, number: po.po_number, supplierId: po.supplier_id, supplier: po.supplier, terms: po.payment_terms, type: po.type, status: po.status, account: po.type === "direct" ? names.get(po.expense_account_id) ?? null : null, lines: (await poLines(sql, po, Number(req.query.bill) || 0)).map(({ cleared, clearedQty, accountId, ...l }) => ({ ...l, account: accountId ? names.get(accountId) ?? null : null })) });
  }));
  app.get(`${B}/ageing`, can, wrap(async (_req, res) => { res.json(await ageing()); }));
  app.get(`${B}/unbilled`, can, wrap(async (_req, res) => { res.json(await unbilled()); }));
  app.get(`${B}/statement/:id`, can, wrap(async (req, res) => {
    const to = isDate(req.query.to) ? req.query.to : hotelToday(), from = isDate(req.query.from) ? req.query.from : addDaysIso(to, -90);
    res.json(await statement(idOf(req), from, to));
  }));
  app.put(`${B}/settings`, requireAdmin, wrap(async (req, res) => {
    const b = req.body ?? {}, blank = (v: unknown) => v === "" || v === null || v === undefined, t = Number(b.priceTolerance), v = Number(b.vatRate);
    if (blank(b.priceTolerance) || !(t >= 0 && t <= 50)) throw new ShopError("The price limit must be between 0 and 50%.");
    if (blank(b.vatRate) || !(v >= 0 && v <= 30)) throw new ShopError("The VAT rate must be between 0 and 30%.");
    const chosen: Record<string, boolean> = { ...(await billSettings()).accounts };
    const list = await choices();
    if (b.accounts && typeof b.accounts === "object") for (const a of list) if (typeof b.accounts[a.id] === "boolean") chosen[a.id] = b.accounts[a.id];
    if (!list.some((a) => billable(a, chosen))) throw new ShopError("Tick at least one account for bills.");
    const s: BillSettings = { accounts: chosen, priceTolerance: t, vatRate: v, claimVat: !!b.claimVat, poPricesIncludeVat: !!b.poPricesIncludeVat };
    await sql`INSERT INTO bill_settings (id, data, updated_by, updated_at) VALUES (1, ${JSON.stringify(s)}, ${who(req)}, ${Date.now()}) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    res.json(s);
  }));
  app.post(B, can, wrap(async (req, res) => { res.status(201).json(await saveBill(req, null)); }));
  app.put(`${B}/:id`, can, wrap(async (req, res) => { res.json(await saveBill(req, idOf(req))); }));
  /** Lines with their account or, on an order, what was ordered, received and billed elsewhere. */
  const detail = async (b: any) => {
    const raw = await linesOf(sql, b.id), amounts = lineAmounts(raw, b.vat, b.includesVat);
    const [po] = b.poId ? await sql`SELECT * FROM purchase_orders WHERE id = ${b.poId}` as any[] : [];
    const order = po ? await poLines(sql, po, b.id) : [], names = new Map((await sql`SELECT id, code, name FROM chart_of_accounts` as any[]).map((a) => [a.id, `${a.code} ${a.name}`]));
    return raw.map((l, i) => { const p = order.find((x) => x.id === l.poLineId); return { ...l, description: p?.description ?? l.description, account: names.get(p ? p.accountId : l.accountId) ?? null, amount: r2(amounts[i].gross), order: p ? { ordered: p.ordered, received: p.received, billed: p.billed, price: p.price, unit: p.unit } : null }; });
  };
  app.get(`${B}/:id`, can, wrap(async (req, res) => {
    const b = await oneBill(idOf(req));
    const payments = await sql`SELECT v.id, v.voucher_number AS number, v.voucher_date AS date, CASE WHEN j.status = 'cancelled' THEN 'cancelled' ELSE v.status END AS status, v.payment_reference AS reference, a.amount FROM supplier_bill_payments a JOIN payment_vouchers v ON v.id = a.voucher_id LEFT JOIN journal_entries j ON j.id = v.journal_entry_id WHERE a.bill_id = ${b.id} ORDER BY v.id`;
    const [j] = await sql`SELECT j.entry_number FROM journal_entries j JOIN supplier_bills s ON s.journal_entry_id = j.id WHERE s.id = ${b.id}` as any[];
    const credits = await sql`SELECT u.id, c.credit_number AS number, c.note_number AS note, u.use_date AS date, u.amount FROM supplier_credit_uses u JOIN supplier_credits c ON c.id = u.credit_id WHERE u.bill_id = ${b.id} AND u.cancelled_at IS NULL ORDER BY u.id`;
    res.json({ ...b, journal: j?.entry_number ?? null, payments, credits, lines: await detail(b), mayDecide: b.status.startsWith("pending") && await may(b.ruleId, b.status, actor(req)) });
  }));
  app.get(`${B}/:id/lines`, can, wrap(async (req, res) => { res.json(await detail(await oneBill(idOf(req)))); }));
  app.get(`${B}/:id/file`, can, wrap(async (req, res) => {
    const [f] = await sql`SELECT file_name, file_ext, file_stored FROM supplier_bills WHERE id = ${idOf(req)}` as any[], p = f?.file_stored ? path.join(fileRoot(), path.basename(f.file_stored)) : "";
    if (!p || !fs.existsSync(p)) throw new ShopError("There is no invoice copy.", 404);
    res.setHeader("Content-Type", TYPES.get(f.file_ext)![0]); res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `attachment; filename="${f.file_name.replace(/"/g, "")}"`);
    res.end(fs.readFileSync(p));
  }));
  // The order is locked before the bill everywhere, so a receipt and an approval can't block each other.
  const locked = async (tx: any, id: number, poId: number | null) => { if (poId) await tx`SELECT 1 FROM purchase_orders WHERE id = ${poId} FOR UPDATE`; return (await tx`SELECT * FROM supplier_bills WHERE id = ${id} FOR UPDATE` as any[])[0]; };
  const changed = "Someone else has just changed this bill. Refresh the page.";
  const decide = (step: "review" | "approve" | "reject") => wrap(async (req, res) => {
    const id = idOf(req), cur = await oneBill(id), reason = str(req.body?.reason, 300);
    if (!(step === "review" ? ["pending_review"] : step === "approve" ? ["pending_approval"] : ["pending_review", "pending_approval"]).includes(cur.status)) throw new ShopError(cur.status === "waiting_goods" ? `${cur.number} is held for quantity. ${cur.reasons[0]}` : `${cur.number} is ${plain(cur.status)}.`, 409);
    if (step === "reject" && !reason) throw new ShopError("Enter the reason.");
    await mustDecide(cur.ruleId, cur.status, actor(req), `${step} this bill`, step === "reject" ? null : cur.requestedBy);
    await sql.begin(async (tx: any) => {
      const b = await locked(tx, id, cur.poId);
      // Changed or decided since it was read: the check above no longer covers it.
      if (b.status !== cur.status || b.approval_rule_id !== cur.ruleId || n(b.total) !== cur.total || b.po_id !== cur.poId || b.reasons !== JSON.stringify(cur.reasons)) throw new ShopError(changed, 409);
      if (step === "review") await tx`UPDATE supplier_bills SET status = 'pending_approval', reviewed_by = ${who(req)}, reviewed_at = ${Date.now()} WHERE id = ${id}`;
      else if (step === "reject") await tx`UPDATE supplier_bills SET status = 'rejected', rejected_reason = ${reason} WHERE id = ${id}`;
      else await postBill(tx, b, who(req));
    });
    res.json(await oneBill(id));
    if (step === "review") void askApprovers(buildOriginFromRequest(req), "bill", cur.number, cur.requestedBy, `${cur.supplier}, invoice ${cur.invoiceNumber}, ${kes(cur.total)}`, { approvalRuleId: cur.ruleId, status: "pending_approval" });
    else void tellRequester(req, "bill", cur.number, cur.requestedBy, step === "approve" ? "approved" : "rejected", reason);
    if (step === "approve") void tellCredit(cur, buildOriginFromRequest(req)).catch((e) => console.error("[bills] notify:", e));
    if (step === "reject" && cur.poId) void recheckBills(cur.poId, buildOriginFromRequest(req));
  });
  for (const s of ["review", "approve", "reject"] as const) app.post(`${B}/:id/${s}`, can, decide(s));
  app.post(`${B}/:id/cancel`, can, wrap(async (req, res) => {
    const id = idOf(req), cur = await oneBill(id), reason = str(req.body?.reason, 300);
    if (!reason) throw new ShopError("Enter the reason.");
    if (cur.status === "approved") await mustDecide(cur.ruleId, "approved", actor(req), "cancel an approved bill");
    await sql.begin(async (tx: any) => {
      const b = await locked(tx, id, cur.poId);
      if (b.status === "cancelled") throw new ShopError(`${b.bill_number} is already cancelled.`, 409);
      if (b.status !== cur.status) throw new ShopError(changed, 409);
      const used = await tx`SELECT v.voucher_number FROM supplier_bill_payments a JOIN payment_vouchers v ON v.id = a.voucher_id LEFT JOIN journal_entries j ON j.id = v.journal_entry_id WHERE a.bill_id = ${id} AND v.status NOT IN ('cancelled', 'rejected') AND COALESCE(j.status, 'posted') <> 'cancelled'` as any[];
      if (used.length) throw new ShopError(`${b.bill_number} is on ${used.map((u) => u.voucher_number).join(", ")}. Cancel the payment first.`, 409);
      const [note] = await tx`SELECT c.credit_number FROM supplier_credit_uses u JOIN supplier_credits c ON c.id = u.credit_id WHERE u.bill_id = ${id} AND u.cancelled_at IS NULL LIMIT 1` as any[];
      if (note) throw new ShopError(`${note.credit_number} is used on ${b.bill_number}. Undo that first, under Credit notes.`, 409);
      const [ret] = b.status === "approved" ? await tx`SELECT r.return_number FROM supplier_return_lines l JOIN supplier_returns r ON r.id = l.return_id WHERE r.status = 'posted' AND l.billed = 1 AND l.replaced < l.quantity - 0.0001 AND l.po_line_id IN (SELECT po_line_id FROM supplier_bill_lines WHERE bill_id = ${id}) LIMIT 1` as any[] : [];
      if (ret) throw new ShopError(`Goods on ${b.bill_number} went back to the supplier on ${ret.return_number}. Cancel that return first.`, 409);
      for (const c of await tx`SELECT id FROM supplier_credits WHERE bill_id = ${id}` as any[]) await dropCredit(tx, c.id, `${b.bill_number} cancelled`, who(req), `${b.bill_number} can't be cancelled`);
      if (b.journal_entry_id) {
        const [j] = await tx`SELECT p.status AS period, p.name FROM journal_entries j LEFT JOIN accounting_periods p ON p.id = j.period_id WHERE j.id = ${b.journal_entry_id}` as any[];
        if (j?.period === "closed") throw new ShopError(`Accounting period "${j.name}" is closed. Reopen it to cancel this bill.`, 409);
        await tx`UPDATE journal_entries SET status = 'cancelled', cancelled_at = ${Date.now()}, cancelled_by = ${who(req)}, cancel_reason = ${`${b.bill_number} cancelled: ${reason}`} WHERE id = ${b.journal_entry_id} AND status <> 'cancelled'`;
      }
      await tx`UPDATE supplier_bills SET status = 'cancelled', cancel_reason = ${reason} WHERE id = ${id}`;
    });
    res.json(await oneBill(id));
    // Cancelling frees quantity on the order, which may be what another bill was held for.
    if (cur.poId) void recheckBills(cur.poId, buildOriginFromRequest(req));
  }));
}
