// Hotel Shop core: settings, products, orders, selling, payments, print files.
// Stock lives in Inventory (inventory_items, stock_ledger); buying lives in Purchasing.
// Routes: shop-public.ts (customers), shop-routes.ts (staff). Reports: shop-report.ts.
import { codesNeeded, deniedReply } from "@shared/access-map";
import type { ModuleKey } from "@shared/schema";
import type { NextFunction, Request, Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { sql, storage } from "./storage";
import { parsePermissions } from "./auth";
import { functionsAllow, functionTitle } from "@shared/functions";
import { SHOP_DEFAULTS, type ShopOrder, type ShopProduct, type ShopSettings } from "@shared/shop";
import { duplicateRefMessage, findReferenceUse, inFlight, isRealRef, normalizeRef } from "./payment-refs";
import { issueDocument } from "./documents";
import { sendSms } from "./sms";
import { hotelToday } from "./director";
import { getCurrentEnvironment, runWithEnvironment } from "./db-context";
import { firstName } from "@shared/names";
import { parseMpesaMessage, recipientMatches } from "@shared/mpesa";

export class ShopError extends Error { constructor(message: string, public status = 400) { super(message); } }
export const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const kes = (v: number) => `KES ${r2(v).toLocaleString("en-KE")}`;
export const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const who = (req: Request): string => (req as any).user?.fullName || (req as any).user?.username || "staff";
export const baseUrl = () => (process.env.PUBLIC_BASE_URL || "https://hms.thechekata.com").replace(/\/+$/, "");
export const trackUrl = (token: string) => `${baseUrl()}/#/shop-order/${token}`;
const issueDate = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
/** A Kenyan mobile number as 07…/01…, or "" when it isn't one. */
export const cleanPhone = (v: unknown) => { const p = str(v, 20).replace(/[\s-]/g, ""); return /^(?:\+?254|0)?[17]\d{8}$/.test(p) ? `0${p.slice(-9)}` : ""; };

export const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await fn(req, res); } catch (e: any) {
    if (!(e instanceof ShopError)) console.error("[shop]", e);
    if (e?.code === "23505") return void res.status(409).json({ error: "That SKU or barcode is already used by another item." });
    res.status(e?.status ?? 500).json({ error: e instanceof ShopError || e?.status ? e.message : "Something went wrong. Please try again." });
  }
};

const perms = (req: Request) => parsePermissions((req as any).user?.permissions ?? "[]") as string[];
export const holds = (req: Request, id: string) => !!(req as any).user?.isAdmin || perms(req).includes("shop") || perms(req).includes(`shop:${id}`);
/** Admin, the whole Hotel Shop right, or a function that covers this address. A refusal names the right needed. */
export const need = (id: string) => Object.assign((req: Request, res: Response, next: NextFunction) => {
  const u = (req as any).user;
  if (!u) return res.status(401).json({ error: "Not signed in" });
  if (u.isAdmin || perms(req).includes("shop") || functionsAllow(perms(req), { method: req.method, path: req.path, query: req.query as any, body: req.body })) return next();
  res.status(403).json({ ...deniedReply(codesNeeded({ method: req.method, path: req.path, query: req.query as any, body: req.body })) });
}, { modules: ["shop"] as ModuleKey[] });

// ---------- settings ----------
// Every reader takes the connection to use. Inside a transaction that must be the transaction's own,
// otherwise sales waiting for the stock lock could use up all the connections.
export async function shopSettings(q: any = sql): Promise<ShopSettings> {
  const [r] = await q`SELECT data FROM shop_settings WHERE id = 1`;
  try { return { ...SHOP_DEFAULTS, ...(r ? JSON.parse(r.data) : {}) }; } catch { return { ...SHOP_DEFAULTS }; }
}

// ---------- products ----------
/** "available" leaves out goods promised to online orders that are not sold yet. */
export async function products(o: { cost: boolean; onlineOnly?: boolean }, q: any = sql): Promise<ShopProduct[]> {
  const store = (await shopSettings(q)).storeId ?? 0;
  const rows: any[] = await q`SELECT p.*, i.code, i.internal_use, i.reorder_level, i.last_unit_cost, (SELECT ARRAY_AGG(k.code) FROM inventory_item_codes k WHERE k.item_id = p.inventory_item_id) AS other_codes,
      (SELECT COALESCE(SUM(CASE WHEN l.direction = 'in' THEN l.quantity ELSE -l.quantity END), 0) FROM stock_ledger l WHERE l.item_id = p.inventory_item_id AND l.store_id = ${store}) AS on_hand,
      (SELECT COALESCE(SUM(x.quantity), 0) FROM shop_order_lines x JOIN shop_orders s ON s.id = x.order_id WHERE x.product_id = p.id AND s.sold_at IS NULL AND s.stage <> 'cancelled') AS held
    FROM shop_products p LEFT JOIN inventory_items i ON i.id = p.inventory_item_id
    WHERE ${o.onlineOnly ? q`p.online = 1 AND p.active = 1 AND COALESCE(i.internal_use, 0) = 0` : q`TRUE`} ORDER BY p.kind DESC, p.category, p.name`;
  return rows.map((r) => {
    const goods = r.kind === "goods", onHand = r2(n(r.on_hand));
    return {
      id: r.id, kind: r.kind, name: r.name, category: r.category, sku: goods ? r.code ?? r.sku : r.sku, barcode: r.barcode, otherCodes: r.other_codes ?? [], price: r2(n(r.price)), unit: r.unit,
      ...(o.cost ? { cost: r2(n(goods ? r.last_unit_cost : r.cost)) } : {}), description: r.description, imageUrl: r.image_url,
      online: !!r.online, quick: !!r.quick, needsFile: !!r.needs_file, active: !!r.active && !r.internal_use, internalUse: !!r.internal_use, inventoryItemId: r.inventory_item_id, reorderLevel: n(r.reorder_level),
      onHand: goods ? onHand : null, available: goods ? Math.max(0, r2(onHand - n(r.held))) : null,
    };
  });
}

// ---------- orders ----------
const num = (v: any) => (v == null ? null : Number(v));
export async function loadOrders(where: any): Promise<ShopOrder[]> {
  const rows = await sql`SELECT o.*, d.public_token FROM shop_orders o LEFT JOIN documents d ON d.id = o.document_id ${where}` as any[];
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const lines = await sql`SELECT * FROM shop_order_lines WHERE order_id IN ${sql(ids)} ORDER BY id` as any[];
  const files = await sql`SELECT id, order_id, name, size, removed_at FROM shop_files WHERE order_id IN ${sql(ids)} ORDER BY id` as any[];
  const checking = rows.filter((r) => r.pay_status === "checking").map((r) => r.order_no);
  const pays = checking.length ? await sql`SELECT * FROM online_payments WHERE kind = 'shop' AND status = 'pending' AND target_ref IN ${sql(checking)}` as any[] : [];
  const hs = pays.length ? await storage.getSettings() : null;
  return rows.map((r) => {
    const p = pays.find((x) => x.target_ref === r.order_no);
    return {
      id: r.id, orderNo: r.order_no, channel: r.channel, stage: r.stage, fulfilment: r.fulfilment, customerType: r.customer_type, customerName: r.customer_name, phone: r.phone, email: r.email,
      bookingId: r.booking_id, roomName: r.room_name, subtotal: r2(n(r.subtotal)), deliveryFee: r2(n(r.delivery_fee)), total: r2(n(r.total)), payChoice: r.pay_choice, payStatus: r.pay_status,
      payMethod: r.pay_method, paymentReference: r.payment_reference ?? r.void_reference, tendered: r.tendered == null ? null : r2(n(r.tendered)), note: r.note, cancelReason: r.cancel_reason,
      soldAt: num(r.sold_at), soldBy: r.sold_by, voidedAt: num(r.voided_at), voidedBy: r.voided_by, voidReason: r.void_reason, createdAt: Number(r.created_at),
      lines: lines.filter((l) => l.order_id === r.id).map((l) => ({ id: l.id, productId: l.product_id, name: l.name, kind: l.kind, category: l.category, unit: l.unit, quantity: r2(n(l.quantity)), unitPrice: r2(n(l.unit_price)), amount: r2(n(l.amount)), note: l.note })),
      files: files.filter((f) => f.order_id === r.id).map((f) => ({ id: f.id, name: f.name, size: f.size, removed: !!f.removed_at })),
      document: r.document_id && !r.voided_at ? { id: r.document_id, token: r.public_token } : null,
      mpesa: p ? { id: p.id, code: p.mpesa_code, amount: n(p.amount), payerName: p.payer_name, recipientOk: recipientMatches(parseMpesaMessage(p.raw_message), hs!.mpesaBusinessName || hs!.hotelName, hs!.mpesaNumber) } : null,
    } as ShopOrder;
  });
}
export async function loadOrder(id: number): Promise<ShopOrder> {
  const [x] = Number.isInteger(id) ? await loadOrders(sql`WHERE o.id = ${id}`) : [];
  if (!x) throw new ShopError("Order not found", 404);
  return x;
}

export type CartLine = { product: ShopProduct; quantity: number; note: string | null };
export const cartTotal = (cart: CartLine[]) => r2(cart.reduce((a, l) => a + r2(l.quantity * l.product.price), 0));
/** Prices and stock always come from the database, never from the browser. */
export async function readCart(raw: unknown, o: { online: boolean }, q: any = sql): Promise<CartLine[]> {
  if (!Array.isArray(raw) || !raw.length) throw new ShopError("Add at least one item.");
  if (raw.length > 60) throw new ShopError("Too many items on one sale.");
  const all = new Map((await products({ cost: false, onlineOnly: o.online }, q)).filter((p) => p.active).map((p) => [p.id, p]));
  const out: CartLine[] = [];
  for (const l of raw) {
    const p = all.get(Number(l?.productId));
    if (!p) throw new ShopError("One of the items is no longer on sale. Remove it and try again.", 409);
    const qty = r2(n(l.quantity));
    if (!(qty > 0) || qty > 10000) throw new ShopError(`Enter the quantity for ${p.name}.`);
    if ((p.kind === "service" || o.online) && !Number.isInteger(qty)) throw new ShopError(`${p.name} must be a whole number.`);
    const same = p.kind === "goods" ? out.find((x) => x.product.id === p.id) : undefined;
    if (same) same.quantity = r2(same.quantity + qty); else out.push({ product: p, quantity: qty, note: str(l.note, 200) || null });
  }
  for (const l of out) if (l.product.kind === "goods" && l.quantity > (l.product.available ?? 0) + 0.0001)
    throw new ShopError(l.product.available ? `Only ${l.product.available} ${l.product.name} available.` : `${l.product.name} is out of stock.`, 409);
  return out;
}

/** One shop stock movement at a time, held until the transaction ends. */
export const stockLock = (tx: any) => tx`SELECT pg_advisory_xact_lock(hashtext('shop_stock'))`;
export const stockIn = async (tx: any, itemId: number, storeId: number) =>
  n((await tx`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0) AS q FROM stock_ledger WHERE item_id = ${itemId} AND store_id = ${storeId}`)[0].q);

export async function insertOrder(tx: any, cart: CartLine[], o: Record<string, unknown>, deliveryFee = 0): Promise<any> {
  const subtotal = cartTotal(cart);
  const [created] = await tx`INSERT INTO shop_orders ${tx({ subtotal, delivery_fee: deliveryFee, total: r2(subtotal + deliveryFee), created_at: Date.now(), ...o })} RETURNING *`;
  for (const l of cart) await tx`INSERT INTO shop_order_lines ${tx({ order_id: created.id, product_id: l.product.id, inventory_item_id: l.product.inventoryItemId, kind: l.product.kind, name: l.product.name,
    category: l.product.category, unit: l.product.unit, quantity: l.quantity, unit_price: l.product.price, amount: r2(l.quantity * l.product.price), note: l.note })}`;
  return created;
}

/** Turns an order into a sale: goods leave stock at cost, and it is paid or on the room. Runs in the caller's transaction. */
export async function sell(tx: any, orderId: number, p: { method: string; reference: string | null; bookingId: number | null; tendered?: number | null; by: string }) {
  await stockLock(tx);
  const s = await shopSettings(tx);
  const [o] = await tx`SELECT * FROM shop_orders WHERE id = ${orderId} FOR UPDATE`;
  if (!o) throw new ShopError("Order not found", 404);
  if (o.sold_at) throw new ShopError("This order is already paid or charged to the room.", 409);
  if (o.stage === "cancelled") throw new ShopError("This order was cancelled.", 409);
  const lines = await tx`SELECT l.*, i.last_unit_cost, i.internal_use, p.cost AS service_cost FROM shop_order_lines l JOIN shop_products p ON p.id = l.product_id LEFT JOIN inventory_items i ON i.id = p.inventory_item_id WHERE l.order_id = ${orderId} ORDER BY l.id`;
  if (!s.storeId && lines.some((l: any) => l.kind === "goods")) throw new ShopError("Choose the store the shop sells from in Hotel Shop → Shop setup first.", 409);
  const own = lines.find((l: any) => l.internal_use);
  if (own) throw new ShopError(`${own.name} is for internal use, so it can't be sold.`, 409);
  for (const l of lines) {
    const goods = l.kind === "goods", cost = n(goods ? l.last_unit_cost : l.service_cost);
    if (goods) {
      const left = await stockIn(tx, l.inventory_item_id, s.storeId!), after = r2(left - n(l.quantity));
      if (after < 0) throw new ShopError(`Not enough ${l.name} in stock: ${r2(left)} left.`, 409);
      await tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, reference_id, balance_after, notes, created_by, created_at)
        VALUES (${l.inventory_item_id}, ${s.storeId}, 'shop_sale', ${l.quantity}, 'out', ${cost}, 'shop_order', ${orderId}, ${after}, ${`Shop sale ${o.order_no}`}, ${p.by}, ${Date.now()})`;
    }
    await tx`UPDATE shop_order_lines SET unit_cost = ${cost}, store_id = ${goods ? s.storeId : null} WHERE id = ${l.id}`;
  }
  if (p.method === "room") {
    if (!s.allowRoomCharge) throw new ShopError("Charging to rooms is switched off in Hotel Shop → Shop setup.", 409);
    const [b] = await tx`SELECT b.*, r.name AS room FROM accommodation_bookings b JOIN rooms r ON r.id = b.room_id WHERE b.id = ${p.bookingId ?? 0} FOR UPDATE OF b`;
    if (!b || b.status !== "checked_in") throw new ShopError("Only a guest who is checked in can charge to the room.", 409);
    if (n(s.roomChargeLimit) > 0) {
      const [u] = await tx`SELECT COALESCE(SUM(total - room_paid), 0) AS owed FROM shop_orders WHERE booking_id = ${b.id} AND pay_method = 'room' AND sold_at IS NOT NULL AND voided_at IS NULL`;
      if (n(u.owed) + n(o.total) > n(s.roomChargeLimit) + 0.004) throw new ShopError(`This would pass the shop's room limit of ${kes(n(s.roomChargeLimit))} (${kes(n(u.owed))} already on the room). Take another payment method.`, 409);
    }
    await tx`UPDATE accommodation_bookings SET total_amount = total_amount + ${o.total}, pos_charges = pos_charges + ${o.total} WHERE id = ${b.id}`;
    await tx`UPDATE shop_orders SET booking_id = ${b.id}, room_name = ${b.room}, customer_type = 'guest', customer_name = COALESCE(customer_name, ${b.guest_name}) WHERE id = ${orderId}`;
  }
  await tx`UPDATE shop_orders SET sold_at = ${Date.now()}, sold_by = ${p.by}, pay_method = ${p.method}, payment_reference = ${p.reference}, tendered = ${p.tendered ?? null}, pay_status = ${p.method === "room" ? "room" : "paid"} WHERE id = ${orderId}`;
}

/** Receipt (or room invoice) and cost-of-goods entry. The sale is already saved, so a problem here is reported, never lost. */
export async function afterSale(orderId: number, by: string) {
  const o = await loadOrder(orderId);
  let document: { id: number; status: string; publicToken: string | null } | null = null, warning: string | null = null;
  try {
    const room = o.payMethod === "room", bk = o.bookingId ? await storage.getAccommodationBooking(o.bookingId) : undefined;
    const d = await issueDocument(storage, {
      docType: room ? "invoice" : "receipt", category: "shop", sourceId: o.id, customDocNumber: o.orderNo, recipientName: o.customerName || "Walk-in customer",
      recipientEmail: o.email ?? (room ? bk?.guestEmail : null) ?? null, issueDate: issueDate(),
      lineItems: [...o.lines.map((l) => ({ label: l.name, detail: `${l.quantity} ${l.unit} × ${kes(l.unitPrice)}${l.note ? ` · ${l.note}` : ""}`, amount: l.amount })), ...(o.deliveryFee > 0 ? [{ label: "Room delivery", amount: o.deliveryFee }] : [])],
      totalAmount: o.total, amountPaid: room ? 0 : o.total, balance: room ? o.total : 0,
      ...(room ? { notes: `Charged to ${o.roomName}. Pay with the room bill.` } : { paymentAmount: o.total, paymentMethod: o.payMethod, paymentReference: o.paymentReference }),
    } as any);
    await sql`UPDATE shop_orders SET document_id = ${d.id} WHERE id = ${o.id}`;
    document = { id: d.id, status: d.status, publicToken: d.publicToken };
  } catch (e: any) { warning = `The sale is saved but its receipt could not be made: ${e?.message ?? e}`; console.error(`[shop] receipt ${o.orderNo}`, e); }
  await postCost(o.id, o.orderNo, by);
  return { document, warning };
}

/** Dr cost of goods sold, Cr each item's stock account. Needs the expense account chosen in Setup. */
export async function postCost(orderId: number, orderNo: string, by: string) {
  const s = await shopSettings();
  try {
    const goods = await sql`SELECT l.name, l.quantity * l.unit_cost AS cost, i.gl_asset_account_id AS acc, COALESCE(i.gl_cogs_account_id, ${s.cogsAccountId || null}::int) AS cogs FROM shop_order_lines l JOIN inventory_items i ON i.id = l.inventory_item_id WHERE l.order_id = ${orderId} AND l.kind = 'goods'` as any[];
    // An item's own cost of sales account comes before the one in Shop setup. With neither, nothing is posted.
    const credit = new Map<number, number>(), debit = new Map<number, number>();
    for (const l of goods) if (n(l.cost) > 0 && l.cogs) {
      if (!l.acc) throw new Error(`${l.name} has no stock account in Inventory`);
      credit.set(l.acc, r2((credit.get(l.acc) ?? 0) + r2(n(l.cost))));
      debit.set(l.cogs, r2((debit.get(l.cogs) ?? 0) + r2(n(l.cost))));
    }
    const total = r2(Array.from(credit.values()).reduce((a, b) => a + b, 0)), description = `Shop sale ${orderNo}: cost of goods sold`;
    if (!total) return;
    const j = await storage.postJournalEntry({ entryDate: hotelToday(), description, sourceModule: "shop", sourceId: orderId, createdBy: by, createdAt: Date.now() } as any,
      [...Array.from(debit).map(([accountId, v]) => ({ accountId, debit: v, credit: 0, description })), ...Array.from(credit).map(([accountId, v]) => ({ accountId, debit: 0, credit: v, description }))] as any);
    await sql`UPDATE shop_orders SET journal_entry_id = ${j.id}, cost_note = NULL WHERE id = ${orderId}`;
  } catch (e: any) { await sql`UPDATE shop_orders SET cost_note = ${String(e?.message ?? e).slice(0, 300)} WHERE id = ${orderId}`; }
}

/** Holds a reference while a payment is saved, so it can't be used twice, even at the same moment. */
export async function holdReference<R>(ref: string, run: () => Promise<R>): Promise<R> {
  if (inFlight.has(ref)) throw new ShopError(duplicateRefMessage(ref, "another payment being saved right now"), 409);
  inFlight.add(ref);
  try { return await run(); } finally { inFlight.delete(ref); }
}
export async function withReference<R>(method: string, raw: unknown, run: (ref: string | null) => Promise<R>): Promise<R> {
  if (method === "cash") return run(null);
  if (method !== "mpesa" && method !== "card") throw new ShopError("Choose how the customer paid.");
  const ref = normalizeRef(raw as any);
  if (!ref || !isRealRef(ref)) throw new ShopError(method === "mpesa" ? "Enter the M-Pesa code." : "Enter the card slip number.");
  return holdReference(ref, async () => {
    const used = await findReferenceUse(ref);
    if (used) throw new ShopError(duplicateRefMessage(ref, used), 409);
    return run(ref);
  });
}

export async function text(to: string | null, message: string) {
  if (!to) return;
  try { await sendSms({ source: "Hotel shop", settings: await storage.getSettings(), to, message } as any); } catch (e) { console.error("[shop] sms", e); }
}

// ---------- customer M-Pesa payments (also used by Online bookings & payments) ----------
export async function confirmShopPayment(paymentId: number, by: string, note: string | null = null) {
  const id = await sql.begin(async (tx: any) => {
    const [p] = await tx`SELECT * FROM online_payments WHERE id = ${paymentId} AND kind = 'shop' FOR UPDATE`;
    if (!p) throw new ShopError("Payment not found", 404);
    if (p.status !== "pending") throw new ShopError(`This payment was already ${p.status}.`, 409);
    const [o] = await tx`SELECT id, total, stage FROM shop_orders WHERE order_no = ${p.target_ref}`;
    if (!o || o.stage === "cancelled") throw new ShopError("This order was cancelled. Reject the payment and refund the customer if needed.", 409);
    if (n(p.amount) + 0.5 < n(o.total)) throw new ShopError(`The order is ${kes(n(o.total))} but the customer paid ${kes(n(p.amount))}. Reject this payment, or take the full amount first.`, 409);
    await sell(tx, o.id, { method: "mpesa", reference: p.mpesa_code, bookingId: null, by });
    await tx`UPDATE online_payments SET status = 'verified', reviewed_by = ${by}, reviewed_at = ${Date.now()}, review_note = ${note} WHERE id = ${p.id}`;
    return o.id as number;
  }) as number;
  const r = await afterSale(id, by), o = await loadOrder(id);
  void text(o.phone, `Hi ${firstName(o.customerName ?? "")}, we have received ${kes(o.total)} for shop order ${o.orderNo}. We will tell you when it is ready. - The Chekata`);
  return r.document;
}
export async function rejectShopPayment(paymentId: number, by: string, reason: string) {
  const o = await sql.begin(async (tx: any) => {
    const [p] = await tx`UPDATE online_payments SET status = 'rejected', reviewed_by = ${by}, reviewed_at = ${Date.now()}, review_note = ${reason} WHERE id = ${paymentId} AND kind = 'shop' AND status = 'pending' RETURNING target_ref`;
    if (!p) throw new ShopError("This payment was already reviewed.", 409);
    const [x] = await tx`UPDATE shop_orders SET pay_status = 'unpaid' WHERE order_no = ${p.target_ref} AND pay_status = 'checking' RETURNING order_no, token, phone, customer_name`;
    return x;
  }) as any;
  if (o) void text(o.phone, `Hi ${firstName(o.customer_name)}, we could not confirm the payment for shop order ${o.order_no}: ${reason}. Pay again here: ${trackUrl(o.token)} - The Chekata`);
}

// ---------- print files: outside the public uploads folder, opened by staff only ----------
export const fileRoot = () => path.join(process.cwd(), "uploads-private", getCurrentEnvironment(), "shop");
export async function cleanShopFiles(): Promise<number> {
  const day = 86400_000, keep = Math.max(0, n((await shopSettings()).keepFilesDays)) * day, now = Date.now();
  const rows = await sql`SELECT f.id, f.stored FROM shop_files f LEFT JOIN shop_orders o ON o.id = f.order_id WHERE f.removed_at IS NULL AND
    ((f.order_id IS NULL AND f.created_at < ${now - day}) OR (o.stage IN ('completed', 'cancelled') AND COALESCE(o.stage_at, o.created_at) < ${now - keep}))` as any[];
  for (const r of rows) {
    try { fs.unlinkSync(path.join(fileRoot(), path.basename(r.stored))); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
    await sql`UPDATE shop_files SET removed_at = ${now} WHERE id = ${r.id}`;
  }
  return rows.length;
}
export function startShopFileCleanup(log: (m: string) => void) {
  const tick = async () => {
    for (const env of (process.env.TEST_DATABASE_URL ? ["live", "test"] : ["live"]) as ("live" | "test")[])
      try { await runWithEnvironment(env, async () => { const k = await cleanShopFiles(); if (k) log(`shop print files (${env}): ${k} removed`); }); } catch (e: any) { log(`shop print files (${env}) failed: ${e?.message ?? e}`); }
  };
  setTimeout(tick, 90_000); setInterval(tick, 3600_000);
}
