// Purchase orders as shown on screen: status through to payment, what is still to come, late deliveries, goods receipts and cancelling.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireCanAdjustInventory, requireModule } from "./auth";
import { hotelToday, notifyUserByFullName, officeAlert } from "./director";
import { buildOriginFromRequest } from "./approvals";
import { inMyStores } from "./store-access";
import { askForCredit, endReplacements, receiptStates } from "./returns";
import { isDate } from "./payables";
import { ShopError, n, r2, str, who, wrap } from "./shop";
import { addDaysIso } from "@shared/bills";
import { daysTo, lateText, loanDate } from "@shared/loans";
import { PO_AWAITING, dateChanges, poHeld, poPlain, prChanges, type OrderExtra } from "@shared/orders";
import type { AutomationSettings } from "@shared/automations";

/** The expected delivery date for an order. If none is sent, the supplier's delivery lead time gives it. */
export async function deliveryDate(v: unknown, supplierId: number): Promise<string> {
  const today = hotelToday();
  if (v == null || v === "") {
    const [s] = await sql`SELECT lead_days FROM suppliers WHERE id = ${supplierId}` as any[];
    if (s?.lead_days == null) throw new ShopError("Enter the expected delivery date.");
    return addDaysIso(today, s.lead_days);
  }
  if (!isDate(v)) throw new ShopError("Enter the expected delivery date.");
  if (v < today) throw new ShopError("The expected delivery date can't be in the past.");
  if (v > addDaysIso(today, 730)) throw new ShopError("The expected delivery date is more than two years away.");
  return v;
}

const PAGE = "/purchasing/receipts", O = "/api/purchasing/orders";

/** Everything that arrived and was kept is on approved bills, and every bill on the order is paid. `o` is the order's alias in the query. */
export const orderDone = (o: string) => sql`(${sql(o)}.status = 'received'
  AND (EXISTS (SELECT 1 FROM supplier_bills b WHERE b.po_id = ${sql(o)}.id AND b.status = 'approved')
    OR NOT EXISTS (SELECT 1 FROM purchase_order_lines l WHERE l.po_id = ${sql(o)}.id AND l.quantity_received - COALESCE((SELECT SUM(x.quantity) FROM supplier_return_lines x JOIN supplier_returns r ON r.id = x.return_id WHERE x.po_line_id = l.id AND r.status = 'posted' AND r.replace = 0), 0) > 0.0001))
  AND NOT EXISTS (SELECT 1 FROM purchase_order_lines l WHERE l.po_id = ${sql(o)}.id AND l.quantity_received - COALESCE((SELECT SUM(x.quantity) FROM supplier_return_lines x JOIN supplier_returns r ON r.id = x.return_id WHERE x.po_line_id = l.id AND r.status = 'posted' AND r.replace = 0), 0) > 0.0001
    + COALESCE((SELECT SUM(x.quantity) FROM supplier_bill_lines x JOIN supplier_bills b ON b.id = x.bill_id WHERE x.po_line_id = l.id AND b.status = 'approved'), 0)
    - COALESCE((SELECT SUM(x.quantity) FROM supplier_credit_lines x JOIN supplier_credits c ON c.id = x.credit_id WHERE x.po_line_id = l.id AND c.status <> 'cancelled'), 0))
  AND NOT EXISTS (SELECT 1 FROM supplier_bills b WHERE b.po_id = ${sql(o)}.id AND b.status NOT IN ('cancelled', 'rejected') AND (b.status <> 'approved'
    OR b.total - COALESCE((SELECT SUM(a.amount) FROM supplier_bill_payments a JOIN payment_vouchers v ON v.id = a.voucher_id LEFT JOIN journal_entries j ON j.id = v.journal_entry_id WHERE a.bill_id = b.id AND v.status = 'posted' AND COALESCE(j.status, 'posted') <> 'cancelled'), 0)
      - COALESCE((SELECT SUM(u.amount) FROM supplier_credit_uses u WHERE u.bill_id = b.id AND u.cancelled_at IS NULL), 0) >= 0.01)))`;

async function listOrders() {
  const [orders, more] = await Promise.all([storage.listPurchaseOrders(), sql`SELECT p.id, s.name AS supplier, s.lead_days, (SELECT r.pr_number FROM purchase_requisitions r WHERE r.id = p.requisition_id) AS pr, ${orderDone("p")} AS done,
      CASE WHEN p.status IN ${sql(PO_AWAITING)} THEN (SELECT STRING_AGG(ROUND((l.quantity - l.quantity_received)::numeric, 2)::float8 || COALESCE(' ' || NULLIF(l.unit_of_measure, ''), '') || ' ' || l.description, ', ' ORDER BY l.id) FROM purchase_order_lines l WHERE l.po_id = p.id AND l.quantity - l.quantity_received > 0.0001) END AS outstanding
    FROM purchase_orders p LEFT JOIN suppliers s ON s.id = p.supplier_id` as any]);
  const by = new Map<number, any>(more.map((m: any) => [m.id, m]));
  return orders.map((p) => {
    const m = by.get(p.id), waiting = PO_AWAITING.includes(p.status);
    // Orders made before the date was kept fall back on the supplier's delivery lead time.
    const due = !waiting ? null : p.expectedDate ?? (p.approvedAt && m?.lead_days != null ? addDaysIso(hotelToday(new Date(p.approvedAt)), m.lead_days) : null);
    return { ...p, status: m?.done ? "completed" : p.status, supplierName: m?.supplier ?? "", due, daysLeft: due ? daysTo(due) : null, outstanding: m?.outstanding ?? "", prNumber: m?.pr ?? null } satisfies typeof p & OrderExtra;
  });
}
export const lateOrders = async () => (await listOrders()).filter((o) => o.daysLeft != null && o.daysLeft < 0).sort((a, b) => a.daysLeft! - b.daysLeft!);

/** Tells purchasing and the office once when a delivery passes its due date, and again every few days until it comes or is cancelled. */
export async function remindDeliveries(a: AutomationSettings, claim: (rule: string, ref: string, status: string, detail: string) => Promise<boolean>, base: string): Promise<number> {
  const due: { title: string; text: string }[] = [];
  for (const o of await lateOrders()) {
    const late = -o.daysLeft!, text = `${o.poNumber}: ${o.supplierName}. ${o.outstanding}. Due ${loanDate(o.due!)}, ${lateText(o.daysLeft!)}`;
    if (await claim("delivery", `${o.id}:${o.due}:late${1 + Math.floor((late - 1) / a.deliveryRepeatDays) * a.deliveryRepeatDays}`, "reminded", text)) due.push({ title: `${o.poNumber}: delivery ${lateText(o.daysLeft!)}`, text });
  }
  if (!due.length) return 0;
  await officeAlert("purchasing", { category: "stock", linkPath: PAGE, title: due.length === 1 ? due[0].title : `${due.length} supplier deliveries are overdue`,
    body: due.slice(0, 3).map((d) => d.text).join("; ") + (due.length > 3 ? ` and ${due.length - 3} more` : ""), lines: due.map((d) => d.text) }, { base });
  return due.length;
}

export function registerOrderRoutes(app: Express) {
  const can = requireModule("purchasing");
  app.get(O, can, wrap(async (_req, res) => { res.json(await listOrders()); }));

  app.post(`${O}/:id/cancel`, can, requireCanAdjustInventory, wrap(async (req, res) => {
    const id = Number(req.params.id) || 0, reason = str(req.body?.reason, 300), by = who(req);
    if (!reason) throw new ShopError("A cancellation reason is required");
    const was = await sql.begin(async (tx: any) => {
      const [p] = await tx`SELECT p.*, s.name AS supplier FROM purchase_orders p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ${id} FOR UPDATE OF p` as any[];
      if (!p) throw new ShopError("Purchase order not found", 404);
      if (p.status === "received") throw new ShopError(`Nothing is left to cancel on ${p.po_number}: ${p.cancelled_at ? "its balance is already cancelled" : "it is fully delivered"}.`, 409);
      if (p.status === "cancelled" || p.status === "rejected") throw new ShopError(`${p.po_number} is already ${p.status}.`, 409);
      const held = (await tx`SELECT bill_number FROM supplier_bills WHERE po_id = ${id} AND status NOT IN ('approved', 'cancelled', 'rejected') ORDER BY id` as any[]).map((b) => b.bill_number).join(", ");
      const part = p.status === "partially_received";
      if (held && !part) throw new ShopError(`${held} is recorded against ${p.po_number}. Cancel the bill first.`, 409);
      // Goods already received stay in stock and are still owed, so the order goes on to be billed and paid.
      await tx`UPDATE purchase_orders SET status = ${part ? "received" : "cancelled"}, cancel_reason = ${reason}, cancelled_by = ${by}, cancelled_at = ${Date.now()} WHERE id = ${id}`;
      // Replacements that will not come now: the supplier owes the money back for those already billed.
      const credit = part ? await endReplacements(tx, p, by) : null;
      // An order held by a change to its requisition takes that requisition with it.
      if (poHeld({ requisitionId: p.requisition_id, status: p.status })) {
        const [r] = await tx`SELECT changes FROM purchase_requisitions WHERE id = ${p.requisition_id} FOR UPDATE` as any[];
        await tx`UPDATE purchase_requisitions SET status = 'cancelled', cancel_reason = ${reason}, changes = ${JSON.stringify(prChanges(r?.changes).map((c) => c.outcome ? c : { ...c, outcome: "cancelled" }))} WHERE id = ${p.requisition_id} AND status IN ('pending_review', 'pending_approval')`;
      }
      return { ...p, part, held, credit };
    }) as any;
    res.json(await storage.getPurchaseOrder(id));
    if (was.status === "draft") return;
    const note = { category: "approval", linkPath: "/purchasing/orders", title: was.part ? `${was.po_number}: balance cancelled` : `${was.po_number} cancelled`,
      body: `${was.supplier}. Was ${poPlain(was.status)}. ${by}: ${reason}` };
    void (async () => {
      await officeAlert("purchasing", note, { excludeUserId: (req as any).user?.id, base: buildOriginFromRequest(req) });
      if (was.created_by !== by) await notifyUserByFullName(was.created_by, note);
      await askForCredit(was.credit, was.supplier, `Replacement goods on ${was.po_number} are no longer coming`, buildOriginFromRequest(req));
      if (was.held) await officeAlert("finance-daily", { category: "approval", linkPath: "/finance-daily/bills", title: `${was.held}: goods no longer coming`, body: `The balance of ${was.po_number} was cancelled. Change the bill to what was received, or cancel it.` }, { base: buildOriginFromRequest(req) });
    })().catch((e) => console.error("[orders] notify:", e));
  }));

  // The date moves with a reason, and the old one stays on record.
  app.post(`${O}/:id/expected-date`, can, wrap(async (req, res) => {
    const id = Number(req.params.id) || 0, reason = str(req.body?.reason, 300), by = who(req);
    if (!isDate(req.body?.expectedDate)) throw new ShopError("Enter the expected delivery date.");
    const to = await deliveryDate(req.body.expectedDate, 0);
    if (!reason) throw new ShopError("Enter the reason for the new date.");
    const p = await sql.begin(async (tx: any) => {
      const [p] = await tx`SELECT p.*, s.name AS supplier, s.lead_days FROM purchase_orders p LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ${id} FOR UPDATE OF p` as any[];
      if (!p) throw new ShopError("Purchase order not found", 404);
      if (!PO_AWAITING.includes(p.status)) throw new ShopError(`${p.po_number} is ${poPlain(p.status)}, so its delivery date can't be changed.`, 409);
      const from = p.expected_date ?? (p.approved_at && p.lead_days != null ? addDaysIso(hotelToday(new Date(n(p.approved_at))), p.lead_days) : null);
      if (from === to) throw new ShopError("That is already the expected delivery date.");
      await tx`UPDATE purchase_orders SET expected_date = ${to}, date_changes = ${JSON.stringify([...dateChanges(p.date_changes), { at: Date.now(), by, from, to, reason }])} WHERE id = ${id}`;
      return { ...p, from };
    }) as any;
    res.json(await storage.getPurchaseOrder(id));
    void officeAlert("purchasing", { category: "stock", linkPath: "/purchasing/orders", title: `${p.po_number}: delivery now ${loanDate(to)}`, body: `${p.supplier}. ${p.from ? `Was ${loanDate(p.from)}. ` : ""}${by}: ${reason}` }, { excludeUserId: (req as any).user?.id, base: buildOriginFromRequest(req) }).catch((e) => console.error("[orders] notify:", e));
  }));

  app.get("/api/purchasing/goods-receipts", can, wrap(async (req, res) => {
    const by = new Map<number, any>((await sql`SELECT p.id, p.po_number, s.name AS supplier FROM purchase_orders p LEFT JOIN suppliers s ON s.id = p.supplier_id` as any[]).map((p) => [p.id, p]));
    const states = await receiptStates();
    res.json(inMyStores(req, await storage.listGoodsReceipts()).map((g: any) => ({ ...g, ...states.get(g.id), poNumber: by.get(g.poId)?.po_number ?? "", supplierName: by.get(g.poId)?.supplier ?? "" })));
  }));
  app.get("/api/purchasing/goods-receipts/:id/lines", can, wrap(async (req, res) => {
    const id = Number(req.params.id) || 0, by = new Map<number, any>((await sql`SELECT l.id, o.type, COALESCE(i.code, a.code || ' ' || a.name) AS code, COALESCE(i.name, o.description) AS name, COALESCE(i.unit_of_measure, o.unit_of_measure) AS unit FROM goods_receipt_lines l JOIN purchase_order_lines o ON o.id = l.po_line_id LEFT JOIN inventory_items i ON i.id = l.item_id LEFT JOIN chart_of_accounts a ON a.id = o.account_id WHERE l.grn_id = ${id}` as any[]).map((i) => [i.id, i]));
    res.json((await storage.getGoodsReceiptLines(id)).map((l) => { const i = by.get(l.id); return { ...l, type: i?.type ?? "stock", itemCode: i?.code ?? "", itemName: i?.name ?? "", unit: i?.unit ?? "", value: r2(l.quantityReceived * l.unitCost) }; }));
  }));
}
