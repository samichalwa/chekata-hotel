// Goods sent back to a supplier, and goods receipts recorded by mistake. Both move stock and accounts together.
import { drawSignBlock, nextPage, stampDate, stampFor } from "./stamp";
import { may } from "./access-store";
import { deniedMessage } from "@shared/access-map";
import type { Express, Request } from "express";
import PDFDocument from "pdfkit";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { hotelToday, officeAlert } from "./director";
import { buildOriginFromRequest } from "./approvals";
import { inMyStores } from "./store-access";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { idOf, nextNumber, postJournal, signed, type JLine } from "./payables";
import { poLines } from "./bills";
import { billedPrice, difference, dropCredit, opposite, raiseCredit, type CreditLine } from "./credits";
import { deliveryDate } from "./orders";
import { companyDisplayName, drawCompanyHeaderName } from "./pdf";
import { loanDate } from "@shared/loans";
import { dateChanges } from "@shared/orders";
import type { Returnable, ReturnFull, ReturnRow } from "@shared/returns";

const G = "/api/purchasing/goods-receipts", R = "/api/purchasing/returns", PAGE = "/purchasing/receipts", EPS = 0.0001;
const refusal = (req: Request) => may((req as any).user, "PUR011") ? "" : deniedMessage("PUR011");
const must = (req: Request) => { const no = refusal(req); if (no) throw new ShopError(no, 403); };
const balance = async (tx: any, itemId: number, storeId: number) => n((await tx`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0) AS b FROM stock_ledger WHERE item_id = ${itemId} AND store_id = ${storeId}`)[0].b);
const q3 = (v: number) => Math.round(v * 1000) / 1000;

type Move = { itemId: number; storeId: number; type: string; quantity: number; direction: "in" | "out"; cost: number; ref: string; refId: number; notes: string; by: string };
const move = async (tx: any, m: Move) => tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, reference_id, balance_after, notes, created_by, created_at)
  VALUES (${m.itemId}, ${m.storeId}, ${m.type}, ${m.quantity}, ${m.direction}, ${m.cost}, ${m.ref}, ${m.refId}, ${(await balance(tx, m.itemId, m.storeId)) + (m.direction === "in" ? m.quantity : -m.quantity)}, ${m.notes}, ${m.by}, ${Date.now()})`;

/** Direct expense lines have no item, so there is nothing to lock or move. */
const lockItems = async (tx: any, lines: any[]) => { const ids = lines.map((l) => l.item_id).filter((x) => x != null); if (ids.length) await tx`SELECT id FROM inventory_items WHERE id IN ${tx(ids)} ORDER BY id FOR UPDATE`; };
/** The order is locked first, then the receipt, then its items, as when goods come in. */
async function lockReceipt(tx: any, id: number) {
  const [f] = await tx`SELECT po_id FROM goods_receipts WHERE id = ${id}` as any[];
  if (!f) throw new ShopError("Goods receipt not found.", 404);
  const [po] = await tx`SELECT p.*, s.name AS supplier FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ${f.po_id} FOR UPDATE OF p` as any[];
  const [g] = await tx`SELECT * FROM goods_receipts WHERE id = ${id} FOR UPDATE` as any[];
  const lines = await tx`SELECT l.*, COALESCE(i.name, o.description) AS name, COALESCE(i.unit_of_measure, o.unit_of_measure, '') AS unit, COALESCE(o.account_id, i.gl_asset_account_id) AS account, COALESCE((SELECT SUM(x.quantity) FROM supplier_return_lines x JOIN supplier_returns r ON r.id = x.return_id WHERE x.grn_line_id = l.id AND r.status = 'posted'), 0) AS returned
    FROM goods_receipt_lines l LEFT JOIN inventory_items i ON i.id = l.item_id JOIN purchase_order_lines o ON o.id = l.po_line_id WHERE l.grn_id = ${id} ORDER BY l.id` as any[];
  await lockItems(tx, lines);
  if (g.status !== "completed") throw new ShopError(`${g.grn_number} is ${g.status}, so nothing on it can go back.`, 409);
  return { po, g, lines };
}
const noReplacement = (po: any) => po.cancelled_at ? `The balance of ${po.po_number} is cancelled, so no replacement can come in on it. Choose Credit instead.` : "";
/** Never leaves stock below zero: some of it may already be sold, issued or moved. */
async function checkStock(tx: any, lines: { item_id: number | null; name: string; unit: string; quantity: number }[], storeId: number, what: string) {
  const need = new Map<number, { name: string; unit: string; q: number }>();
  for (const l of lines) { if (l.item_id == null) continue; const x = need.get(l.item_id) ?? { name: l.name, unit: l.unit, q: 0 }; x.q += l.quantity; need.set(l.item_id, x); }
  const short: string[] = [];
  for (const [id, x] of Array.from(need)) { const have = await balance(tx, id, storeId); if (have < x.q - EPS) short.push(`${x.name}: ${q3(have)} ${x.unit} in the store, ${q3(x.q)} ${what}`); }
  if (short.length) throw new ShopError(`Not enough stock. ${short.join("; ")}.`, 409);
}

// ---------- returning ----------
async function saveReturn(grnId: number, body: any, by: string) {
  const reason = str(body?.reason, 300), replace = body?.replace === true, asked = new Map<number, number>();
  if (!reason) throw new ShopError("Enter the reason for the return.");
  for (const l of Array.isArray(body?.lines) ? body.lines : []) { const q = n(l?.quantity), id = Number(l?.id) || 0; if (!(q > 0) || q > 1e8 || !id || asked.has(id)) throw new ShopError("Enter a quantity above zero for each item going back."); asked.set(id, q); }
  if (!asked.size) throw new ShopError("Enter the quantity going back.");
  return sql.begin(async (tx: any) => {
    const { po, g, lines } = await lockReceipt(tx, grnId);
    const back = lines.filter((l) => asked.has(l.id)).map((l) => ({ ...l, quantity: asked.get(l.id)! }));
    if (back.length !== asked.size) throw new ShopError("An item isn't on this receipt. Refresh the page.");
    for (const l of back) { const most = n(l.quantity_received) - n(l.returned); if (l.quantity > most + EPS) throw new ShopError(most > EPS ? `${l.name}: only ${q3(most)} ${l.unit} of this receipt can go back.` : `${l.name}: all of it has already gone back.`, 409); if (!l.account) throw new ShopError(`${l.name} has no account. ${l.item_id == null ? "Ask an administrator." : "Choose one under GL mapping on its item card."}`, 409); }
    await checkStock(tx, back, g.store_id, "to return");
    if (replace && noReplacement(po)) throw new ShopError(noReplacement(po), 409);
    const due = replace ? await deliveryDate(body?.expectedDate, po.supplier_id) : null;
    const number = await nextNumber(tx, "supplier_return"), now = Date.now(), text = `Return ${number} to ${po.supplier}`;
    const [{ id }] = await tx`INSERT INTO supplier_returns (return_number, grn_id, po_id, supplier_id, store_id, replace, reason, status, created_by, created_at) VALUES (${number}, ${grnId}, ${po.id}, ${po.supplier_id}, ${g.store_id}, ${replace ? 1 : 0}, ${reason}, 'posted', ${by}, ${now}) RETURNING id`;
    const order = await poLines(tx, po), post: JLine[] = [], credit: CreditLine[] = [];
    let owed = 0, rest = 0;
    for (const l of back) {
      const o = order.find((x) => x.id === l.po_line_id)!, cost = n(l.unit_cost), q = l.quantity;
      // Goods not billed yet go first. Whatever is left was on a bill, so the supplier has charged for it.
      const free = Math.max(0, o.received - o.clearedQty), u = free < EPS ? 0 : Math.min(q, free), b = q - u > EPS ? q - u : 0;
      const before = owed, parts: { billed: number; quantity: number; value: number }[] = [];
      if (u) { const pool = r2(o.receivedValue - o.cleared), value = u >= free - EPS ? pool : o.clearedQty < EPS ? r2(u * cost) : r2((pool * u) / free); parts.push({ billed: 0, quantity: u, value }); }
      if (b) {
        if (b > o.clearedQty + EPS) throw new ShopError(`${l.name}: more than was received and billed. Refresh the page.`, 409);
        parts.push({ billed: 1, quantity: b, value: b >= o.clearedQty - EPS ? r2(o.cleared) : r2((o.cleared * b) / o.clearedQty) });
      }
      for (const p of parts) {
        const [{ id: lineId }] = await tx`INSERT INTO supplier_return_lines (return_id, grn_line_id, po_line_id, item_id, quantity, billed, unit_cost, value) VALUES (${id}, ${l.id}, ${l.po_line_id}, ${l.item_id}, ${p.quantity}, ${p.billed}, ${cost}, ${p.value}) RETURNING id`;
        owed += p.value;
        // Kept up to date for the next line, in case the order line is on this receipt twice.
        if (!(p.billed && replace)) { o.received -= p.quantity; o.receivedValue = r2(o.receivedValue - p.value); }
        if (p.billed && !replace) {
          const price = await billedPrice(tx, l.po_line_id);
          credit.push({ returnLineId: lineId, poLineId: l.po_line_id, quantity: p.quantity, cleared: p.value, amount: r2(price.gross * p.quantity), vat: r2(price.vat * p.quantity) });
          o.clearedQty -= p.quantity; o.cleared = r2(o.cleared - p.value);
        }
      }
      // Stock goes out at its cost, and any gap to what we owed is a price difference. A direct expense gives back exactly what we owed.
      const direct = l.item_id == null, value = direct ? r2(owed - before) : r2(q * cost);
      rest = r2(rest + value - (owed - before));
      if (value) post.push(signed(l.account, -value, `${text}: ${l.name}`));
      if (!direct) await move(tx, { itemId: l.item_id, storeId: g.store_id, type: "supplier_return", quantity: q, direction: "out", cost, ref: "supplier_return", refId: id, notes: `${number}, ${g.grn_number}: ${reason}`, by });
      if (replace) await tx`UPDATE purchase_order_lines SET quantity_received = GREATEST(0, quantity_received - ${q}::real) WHERE id = ${l.po_line_id}`;
    }
    if (rest) post.push(signed(await difference(tx), rest, `${text}: cost difference`));
    const j = await postJournal(tx, { date: hotelToday(), description: `${text}: ${reason}`, source: "supplier_return", sourceId: id, by }, [signed(po.payable_account_id, r2(owed), text), ...post]);
    await tx`UPDATE supplier_returns SET journal_entry_id = ${j} WHERE id = ${id}`;
    if (replace) await tx`UPDATE purchase_orders SET status = 'partially_received', expected_date = ${due}, date_changes = ${JSON.stringify([...dateChanges(po.date_changes), { at: now, by, from: po.expected_date, to: due, reason: `Replacement for ${number}` }])} WHERE id = ${po.id}`;
    const c = credit.length ? await raiseCredit(tx, { supplierId: po.supplier_id, poId: po.id, poNumber: po.po_number, payable: po.payable_account_id, returnId: id, by }, credit) : null;
    return { id, number, po, g, due, credit: c, items: back.map((l) => `${q3(l.quantity)} ${l.unit} ${l.name}`).join(", ") };
  }) as Promise<any>;
}

/** The rest of an order is no longer coming, so replacements for billed goods become money the supplier owes back. */
export async function endReplacements(tx: any, po: any, by: string) {
  const rows = await tx`SELECT l.*, l.quantity - l.replaced - l.short AS rest FROM supplier_return_lines l JOIN supplier_returns r ON r.id = l.return_id WHERE r.po_id = ${po.id} AND r.status = 'posted' AND r.replace = 1 AND l.quantity - l.replaced - l.short > ${EPS} ORDER BY l.id FOR UPDATE OF l` as any[];
  const credit: CreditLine[] = [];
  for (const l of rows) {
    const rest = n(l.rest);
    if (l.billed) { const price = await billedPrice(tx, l.po_line_id); credit.push({ returnLineId: l.id, poLineId: l.po_line_id, quantity: rest, cleared: r2((n(l.value) * rest) / n(l.quantity)), amount: r2(price.gross * rest), vat: r2(price.vat * rest) }); }
    await tx`UPDATE supplier_return_lines SET short = short + ${rest} WHERE id = ${l.id}`;
  }
  return credit.length ? raiseCredit(tx, { supplierId: po.supplier_id, poId: po.id, poNumber: po.po_number, payable: po.payable_account_id, returnId: rows.find((l) => l.billed).return_id, by }, credit) : null;
}

async function cancelReturn(id: number, reason: string, by: string) {
  if (!reason) throw new ShopError("Enter the reason for cancelling the return.");
  return sql.begin(async (tx: any) => {
    const [f] = await tx`SELECT po_id FROM supplier_returns WHERE id = ${id}` as any[];
    if (!f) throw new ShopError("Return not found.", 404);
    const [po] = await tx`SELECT * FROM purchase_orders WHERE id = ${f.po_id} FOR UPDATE` as any[];
    const [r] = await tx`SELECT * FROM supplier_returns WHERE id = ${id} FOR UPDATE` as any[];
    const lines = await tx`SELECT * FROM supplier_return_lines WHERE return_id = ${id} ORDER BY id` as any[];
    if (r.status !== "posted") throw new ShopError(`${r.return_number} is already cancelled.`, 409);
    if (lines.some((l) => n(l.replaced) > EPS)) throw new ShopError(`A replacement for ${r.return_number} has already come in, so it can't be cancelled.`, 409);
    if (lines.some((l) => n(l.short) > EPS)) throw new ShopError(`The balance of ${po.po_number} was cancelled after this return, so it can't be cancelled.`, 409);
    if (!r.replace) {
      const [b] = await tx`SELECT b.bill_number FROM supplier_credit_lines c JOIN supplier_credits s ON s.id = c.credit_id JOIN supplier_bills b ON b.id = s.bill_id WHERE s.status <> 'cancelled' AND c.po_line_id IN ${tx(lines.filter((l) => !l.billed).map((l) => l.po_line_id).concat(0))} LIMIT 1` as any[];
      if (b) throw new ShopError(`${b.bill_number} was approved after this return and already allows for it. Cancel that bill first.`, 409);
    }
    for (const c of await tx`SELECT id FROM supplier_credits WHERE return_id = ${id} ORDER BY id` as any[]) await dropCredit(tx, c.id, `${r.return_number} cancelled. ${reason}`, by, `${r.return_number} can't be cancelled`);
    await lockItems(tx, lines);
    for (const l of lines) {
      if (l.item_id != null) await move(tx, { itemId: l.item_id, storeId: r.store_id, type: "return_cancelled", quantity: n(l.quantity), direction: "in", cost: n(l.unit_cost), ref: "supplier_return", refId: id, notes: `${r.return_number} cancelled: ${reason}`, by });
      if (r.replace) await tx`UPDATE purchase_order_lines SET quantity_received = quantity_received + ${n(l.quantity)}::real WHERE id = ${l.po_line_id}`;
    }
    const j = await opposite(tx, r.journal_entry_id, `${r.return_number} cancelled: ${reason}`, "supplier_return", id, by);
    await tx`UPDATE supplier_returns SET status = 'cancelled', cancelled_by = ${by}, cancelled_at = ${Date.now()}, cancel_reason = ${reason}, reversal_journal_id = ${j} WHERE id = ${id}`;
    if (r.replace) await tx`UPDATE purchase_orders SET status = CASE WHEN EXISTS (SELECT 1 FROM purchase_order_lines WHERE po_id = ${po.id} AND quantity - quantity_received > ${EPS}) THEN 'partially_received' ELSE 'received' END WHERE id = ${po.id}`;
    return { ...r, po };
  }) as Promise<any>;
}

// ---------- a receipt recorded by mistake ----------
async function reverseReceipt(id: number, reason: string, by: string) {
  if (!reason) throw new ShopError("Enter the reason for reversing.");
  return sql.begin(async (tx: any) => {
    const { po, g, lines } = await lockReceipt(tx, id), use = "Use Return instead.";
    if (lines.some((l) => n(l.returned) > EPS)) throw new ShopError(`Some of ${g.grn_number} has already gone back to the supplier. ${use}`, 409);
    if (lines.some((l) => l.replaces)) throw new ShopError(`${g.grn_number} includes goods that replaced a return. ${use}`, 409);
    if (po.cancelled_at) throw new ShopError(`The balance of ${po.po_number} is cancelled. ${use}`, 409);
    const bills = await tx`SELECT DISTINCT b.id, b.bill_number FROM supplier_bills b JOIN supplier_bill_lines x ON x.bill_id = b.id WHERE b.status = 'approved' AND x.po_line_id IN ${tx(lines.map((l) => l.po_line_id))} ORDER BY b.id` as any[];
    if (bills.length) throw new ShopError(`These goods are on ${bills.map((b) => b.bill_number).join(", ")}. Cancel the bill first, or use Return.`, 409);
    await checkStock(tx, lines.map((l) => ({ ...l, quantity: n(l.quantity_received) })), g.store_id, "received");
    const text = `${g.grn_number} reversed: ${reason}`;
    for (const l of lines) {
      if (l.item_id != null) await move(tx, { itemId: l.item_id, storeId: g.store_id, type: "receipt_reversed", quantity: n(l.quantity_received), direction: "out", cost: n(l.unit_cost), ref: "goods_receipt", refId: id, notes: text, by });
      await tx`UPDATE purchase_order_lines SET quantity_received = GREATEST(0, quantity_received - ${n(l.quantity_received)}::real) WHERE id = ${l.po_line_id}`;
    }
    const [j] = await tx`SELECT id FROM journal_entries WHERE source_module = 'inventory' AND source_id = ${id} AND description LIKE ${`Goods receipt ${g.grn_number} %`} ORDER BY id LIMIT 1` as any[];
    const back = await opposite(tx, j?.id ?? null, `Goods receipt ${text}`, "goods_receipt", id, by);
    await tx`UPDATE goods_receipts SET status = 'reversed', reversed_by = ${by}, reversed_at = ${Date.now()}, reverse_reason = ${reason}, reversal_journal_id = ${back} WHERE id = ${id}`;
    // Nothing may be left owed on goods that are no longer here.
    if ((await poLines(tx, po)).some((l) => l.received - l.clearedQty < EPS && Math.abs(l.receivedValue - l.cleared) >= 0.01)) throw new ShopError(`${po.po_number} has returns or bills that depend on this receipt. ${use}`, 409);
    // The item's last cost goes back to what it was before this receipt.
    for (const itemId of Array.from(new Set(lines.map((l) => l.item_id).filter((x) => x != null)))) {
      const [last] = await tx`SELECT l.unit_cost FROM goods_receipt_lines l JOIN goods_receipts r ON r.id = l.grn_id WHERE l.item_id = ${itemId} AND r.status = 'completed' ORDER BY l.id DESC LIMIT 1` as any[];
      if (last) await tx`UPDATE inventory_items SET last_unit_cost = ${last.unit_cost} WHERE id = ${itemId}`;
    }
    await tx`UPDATE purchase_orders SET status = CASE WHEN EXISTS (SELECT 1 FROM goods_receipts WHERE po_id = ${po.id} AND status = 'completed') THEN 'partially_received' ELSE 'approved' END WHERE id = ${po.id}`;
    return { po, g };
  }) as Promise<any>;
}

// ---------- reading ----------
async function listReturns(id = 0): Promise<ReturnRow[]> {
  const rows = await sql`SELECT r.*, g.grn_number, p.po_number, s.name AS supplier, t.name AS store, x.items, x.value, x.waiting FROM supplier_returns r JOIN goods_receipts g ON g.id = r.grn_id JOIN purchase_orders p ON p.id = r.po_id JOIN suppliers s ON s.id = r.supplier_id LEFT JOIN stores t ON t.id = r.store_id
    LEFT JOIN LATERAL (SELECT STRING_AGG(ROUND(q::numeric, 3)::float8 || ' ' || y.unit || ' ' || y.name, ', ' ORDER BY y.first) AS items, SUM(y.v) AS value, SUM(y.w) AS waiting FROM (SELECT COALESCE(i.name, o.description) AS name, COALESCE(i.unit_of_measure, o.unit_of_measure, '') AS unit, MIN(l.id) AS first, SUM(l.quantity) AS q, SUM(l.quantity * l.unit_cost) AS v, SUM(l.quantity - l.replaced - l.short) AS w FROM supplier_return_lines l LEFT JOIN inventory_items i ON i.id = l.item_id JOIN purchase_order_lines o ON o.id = l.po_line_id WHERE l.return_id = r.id GROUP BY 1, 2, i.id, CASE WHEN i.id IS NULL THEN o.id END) y) x ON TRUE
    WHERE ${id ? sql`r.id = ${id}` : sql`TRUE`} ORDER BY r.id DESC LIMIT 1000` as any[];
  const credits = rows.length ? await sql`SELECT return_id, credit_number, status, expected FROM supplier_credits WHERE return_id IN ${sql(rows.map((r) => r.id))} ORDER BY id` as any[] : [];
  return rows.map((r) => { const c = credits.find((x) => x.return_id === r.id); return { id: r.id, number: r.return_number, receipt: r.grn_number, order: r.po_number, supplier: r.supplier, storeId: r.store_id, store: r.store ?? "", replace: !!r.replace, reason: r.reason, status: r.status, by: r.created_by, at: n(r.created_at), items: r.items ?? "", value: r2(n(r.value)),
    waiting: r.replace && r.status === "posted" ? q3(n(r.waiting)) : 0, credit: c ? { number: c.credit_number, status: c.status, expected: n(c.expected) } : null, cancelledBy: r.cancelled_by, cancelledAt: r.cancelled_at ? n(r.cancelled_at) : null, cancelReason: r.cancel_reason }; });
}
async function readReturn(req: Request, id: number): Promise<ReturnFull> {
  const [r] = await listReturns(id);
  if (!r) throw new ShopError("Return not found.", 404);
  const lines = await sql`SELECT COALESCE(i.code, 'D') AS code, COALESCE(i.name, o.description) AS name, COALESCE(i.unit_of_measure, o.unit_of_measure, '') AS unit, SUM(l.quantity) AS q, l.unit_cost, SUM(l.replaced) AS replaced FROM supplier_return_lines l LEFT JOIN inventory_items i ON i.id = l.item_id JOIN purchase_order_lines o ON o.id = l.po_line_id WHERE l.return_id = ${id} GROUP BY l.grn_line_id, i.id, o.id, l.unit_cost ORDER BY MIN(l.id)` as any[];
  return { ...r, lines: lines.map((l) => ({ code: l.code, name: l.name, unit: l.unit, quantity: q3(n(l.q)), cost: r2(n(l.unit_cost)), replaced: q3(n(l.replaced)) })), cant: refusal(req) ? `To cancel: ${refusal(req)}` : lines.some((l) => n(l.replaced) > EPS) ? "Can't be cancelled: a replacement has come in." : r.credit && ["open", "refused"].includes(r.credit.status) && r.credit.expected >= 0.01 ? `Can't be cancelled: ${r.credit.number} is ${r.credit.status === "refused" ? "marked as not credited" : "recorded"}.` : "" };
}
async function returnable(req: Request, id: number): Promise<Returnable> {
  const [g] = await sql`SELECT g.store_id, g.status, g.grn_number, p.po_number, p.cancelled_at, s.lead_days FROM goods_receipts g JOIN purchase_orders p ON p.id = g.po_id JOIN suppliers s ON s.id = p.supplier_id WHERE g.id = ${id}` as any[];
  if (!g) throw new ShopError("Goods receipt not found.", 404);
  const rows = await sql`SELECT l.id, l.quantity_received, l.unit_cost, l.item_id, COALESCE(i.code, 'D') AS code, COALESCE(i.name, o.description) AS name, COALESCE(i.unit_of_measure, o.unit_of_measure, '') AS unit, COALESCE((SELECT SUM(x.quantity) FROM supplier_return_lines x JOIN supplier_returns r ON r.id = x.return_id WHERE x.grn_line_id = l.id AND r.status = 'posted'), 0) AS returned,
      COALESCE((SELECT SUM(CASE WHEN k.direction = 'in' THEN k.quantity ELSE -k.quantity END) FROM stock_ledger k WHERE k.item_id = l.item_id AND k.store_id = ${g.store_id}), 0) AS stock FROM goods_receipt_lines l LEFT JOIN inventory_items i ON i.id = l.item_id JOIN purchase_order_lines o ON o.id = l.po_line_id WHERE l.grn_id = ${id} ORDER BY l.id` as any[];
  return { cant: refusal(req) || (g.status !== "completed" ? `${g.grn_number} is ${g.status}.` : ""), replaceCant: noReplacement(g), leadDays: g.lead_days,
    lines: rows.map((l) => { const left = Math.max(0, n(l.quantity_received) - n(l.returned)), direct = l.item_id == null; return { id: l.id, code: l.code, name: l.name, unit: l.unit, received: q3(n(l.quantity_received)), returned: q3(n(l.returned)), direct, inStore: q3(n(l.stock)), most: q3(direct ? left : Math.max(0, Math.min(left, n(l.stock)))), cost: r2(n(l.unit_cost)) }; }) };
}
/** How much of each receipt has gone back, for the list. */
export const receiptStates = async () => new Map<number, { status: string; reversedBy: string | null; reversedAt: number | null; reason: string | null }>((await sql`SELECT g.id, g.reversed_by, g.reversed_at, g.reverse_reason, CASE WHEN g.status <> 'completed' THEN g.status WHEN COALESCE(b.q, 0) < 0.0001 THEN 'completed' WHEN b.q >= a.q - 0.0001 THEN 'returned' ELSE 'part' END AS state
  FROM goods_receipts g LEFT JOIN LATERAL (SELECT SUM(quantity_received) AS q FROM goods_receipt_lines WHERE grn_id = g.id) a ON TRUE LEFT JOIN LATERAL (SELECT SUM(l.quantity) AS q FROM supplier_return_lines l JOIN supplier_returns r ON r.id = l.return_id WHERE r.grn_id = g.id AND r.status = 'posted') b ON TRUE` as any[])
  .map((g) => [g.id, { status: g.state, reversedBy: g.reversed_by, reversedAt: g.reversed_at ? Number(g.reversed_at) : null, reason: g.reverse_reason }]));

export async function returnPdf(r: ReturnFull): Promise<Buffer> {
  const settings = await storage.getSettings() as any, stamp = r.status === "posted" ? await stampFor("return_note") : null;
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 }), chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const dark = "#2a2118", muted = "#6b6157", rule = "#d9d0c4", day = (t: number) => new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
    drawCompanyHeaderName(doc, companyDisplayName(settings), 50, 48, 270, "#b5502f");
    doc.fillColor(dark).font("Helvetica-Bold").fontSize(17).text("GOODS RETURN NOTE", 325, 50, { width: 220, align: "right" });
    doc.font("Helvetica").fontSize(10).fillColor(muted).text(r.status === "cancelled" ? `${r.number}  ·  Cancelled` : r.number, 325, 74, { width: 220, align: "right" });
    let y = 112;
    const facts: [string, string][] = [["Supplier", r.supplier], ["Date", day(r.at)], ["Purchase order", r.order], ["Goods receipt", r.receipt], ["From store", r.store || "Direct expense"], ["We ask for", r.replace ? "Replacement goods" : r.credit ? "Credit note" : "Goods taken off our account"]];
    facts.forEach(([l, v], i) => { const x = i % 2 ? 310 : 50; doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(l, x, y); doc.font("Helvetica-Bold").fontSize(10.5).fillColor(dark).text(v || "-", x, y + 11, { width: 235, height: 26, ellipsis: true }); if (i % 2) y += 42; });
    doc.font("Helvetica").fontSize(8.5).fillColor(muted).text("Reason", 50, y); doc.font("Helvetica-Bold").fontSize(10.5).fillColor(dark).text(r.reason, 50, y + 11, { width: 495 }); y = doc.y + 18;
    const cols: [string, number, number, "left" | "right"][] = [["Code", 50, 90, "left"], ["Item", 145, 290, "left"], ["Quantity returned", 440, 105, "right"]];
    const head = () => { doc.font("Helvetica-Bold").fontSize(9).fillColor(muted); for (const [t, x, w, align] of cols) doc.text(t, x, y, { width: w, align }); y += 15; doc.moveTo(50, y).lineTo(545, y).strokeColor(rule).stroke(); y += 8; };
    head();
    for (const l of r.lines) {
      doc.font("Helvetica").fontSize(10); const h = Math.max(24, doc.heightOfString(l.name, { width: 290 }) + 12, doc.heightOfString(l.code, { width: 90 }) + 12);
      if (y + h > 650) { y = nextPage(doc, `GOODS RETURN NOTE ${r.number}`); head(); doc.font("Helvetica").fontSize(10); }
      doc.fillColor(dark); [l.code, l.name, `${l.quantity} ${l.unit}`].forEach((t, i) => doc.text(t, cols[i][1], y, { width: cols[i][2], align: cols[i][3] }));
      y += h; doc.moveTo(50, y - 6).lineTo(545, y - 6).strokeColor(rule).stroke();
    }
    y = stamp ? Math.max(Math.min(y + 40, 667), 600) : Math.max(y + 40, 600);
    if (stamp) {
      drawSignBlock(doc, y, ["Released by", "Collected by (supplier)"].map((t) => ({ label: `${t}: name, signature, date` })), stamp, stampDate(r.at));
      y += 44;
      doc.font("Helvetica").fontSize(9).fillColor(muted);
    } else ["Released by", "Collected by (supplier)"].forEach((t, i) => { const x = i ? 310 : 50; doc.moveTo(x, y + 30).lineTo(x + 235, y + 30).strokeColor(dark).stroke(); doc.font("Helvetica").fontSize(9).fillColor(muted).text(`${t}: name, signature, date`, x, y + 36); });
    doc.text(`Recorded by ${r.by}`, 50, y + 60, { width: 495 });
    if (r.cancelledAt) doc.text(`Cancelled by ${r.cancelledBy}, ${day(r.cancelledAt)}: ${r.cancelReason}`, 50, y + 74, { width: 495 });
    doc.end();
  });
}

/** Finance is asked for the credit note as soon as it is due. */
export async function askForCredit(c: { number: string; amount: number } | null, supplier: string, why: string, base: string) {
  if (c && c.amount >= 0.01) await officeAlert("finance-daily", { category: "bill", linkPath: "/finance-daily/bills", title: `Get a credit note of ${kes(c.amount)} from ${supplier}`, body: `${why}. Record it on ${c.number} under Supplier bills, Credit notes.` }, { base });
}

export function registerReturnRoutes(app: Express) {
  const can = requireModule("purchasing");
  const tell = (req: Request, note: { title: string; body: string }) => officeAlert("purchasing", { category: "stock", linkPath: PAGE, ...note }, { excludeUserId: (req as any).user?.id, base: buildOriginFromRequest(req) });
  const quiet = (p: Promise<unknown>) => void p.catch((e) => console.error("[returns] notify:", e));
  app.get(`${G}/:id/returnable`, can, wrap(async (req, res) => { res.json(await returnable(req, idOf(req))); }));
  app.post(`${G}/:id/return`, can, wrap(async (req, res) => {
    must(req);
    const x = await saveReturn(idOf(req), req.body, who(req));
    res.status(201).json(await readReturn(req, x.id));
    quiet((async () => {
      await tell(req, { title: `${x.number}: goods returned to ${x.po.supplier}`, body: `${x.items}. ${x.due ? `Replacement expected ${loanDate(x.due)}. ` : ""}${who(req)}: ${str(req.body?.reason, 300)}` });
      await askForCredit(x.credit, x.po.supplier, `${x.items} returned on ${x.number}`, buildOriginFromRequest(req));
    })());
  }));
  app.post(`${G}/:id/reverse`, can, wrap(async (req, res) => {
    must(req);
    const reason = str(req.body?.reason, 300), { po, g } = await reverseReceipt(idOf(req), reason, who(req));
    res.json({ id: g.id, status: "reversed" });
    quiet(tell(req, { title: `${g.grn_number} reversed`, body: `${po.po_number}, ${po.supplier}: ${g.store_id ? "the goods are off stock and" : "the expense is reversed and"} the order is open again. ${who(req)}: ${reason}` }));
  }));
  app.get(R, can, wrap(async (req, res) => { res.json(inMyStores(req, await listReturns()).slice(0, 200)); }));
  app.get(`${R}/:id`, can, wrap(async (req, res) => { res.json(await readReturn(req, idOf(req))); }));
  app.get(`${R}/:id/pdf`, can, wrap(async (req, res) => { const r = await readReturn(req, idOf(req)), pdf = await returnPdf(r); res.setHeader("Content-Type", "application/pdf").setHeader("Content-Disposition", `inline; filename="${r.number}.pdf"`).send(pdf); }));
  app.post(`${R}/:id/cancel`, can, wrap(async (req, res) => {
    must(req);
    const reason = str(req.body?.reason, 300), r = await cancelReturn(idOf(req), reason, who(req));
    res.json(await readReturn(req, r.id));
    quiet(tell(req, { title: `${r.return_number} cancelled`, body: `${r.store_id ? "The goods are back in stock" : "The expense is back on"}. ${who(req)}: ${reason}` }));
  }));
}
