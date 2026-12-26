// Stock item card: identifiers, shelf and bin per store, levels, prices, GL accounts and the item's history.
// The selling price and main barcode of an item on sale live on its Hotel Shop product; other items keep them here.
import { daysTo, nairobiToday } from "@shared/loans";
import type { Express, Request } from "express";
import { insertInventoryItemSchema, MODULE_LABELS } from "@shared/schema";
import { functionsAllow } from "@shared/functions";
import { CARD_ROWS, ITEM_CODE_KINDS, type ItemCard } from "@shared/item-card";
import { parseReceiptPosting } from "@shared/receipt-posting";
import { parsePermissions, requireModule } from "./auth";
import { sql, storage } from "./storage";
import { orderDone } from "./orders";
import { holds, n, r2, ShopError, shopSettings, stockLock, str, who, wrap } from "./shop";
import { canUseStore, storeRefusal } from "./store-access";

const userOf = (req: Request) => (req as any).user;
/** Could this user open the page these records come from? */
export const mayRead = (req: Request, module: "inventory" | "purchasing" | "internal-requisitions" | "shop" | "finance-daily" | "finance", path: string) => {
  const p = parsePermissions(userOf(req)?.permissions ?? "[]") as string[];
  return !!userOf(req)?.isAdmin || p.includes(module) || functionsAllow(p, { method: "GET", path });
};

export const needs = (title: string, menu: string) => ({ needs: `The right needed is "${title}"${title === menu ? "" : ` (${menu})`}.` });

/** Who already uses this barcode, SKU or other identifier? The till finds an item by any of them. */
export async function codeOwner(code: string, itemId: number | null, productId = 0): Promise<string | null> {
  const c = code.toUpperCase(), item = itemId ?? 0;
  const [x] = await sql`SELECT name FROM inventory_items WHERE id <> ${item} AND (UPPER(barcode) = ${c} OR UPPER(code) = ${c})
    UNION ALL SELECT name FROM shop_products WHERE id <> ${productId} AND COALESCE(inventory_item_id, 0) <> ${item || -1} AND (UPPER(barcode) = ${c} OR UPPER(sku) = ${c})
    UNION ALL SELECT i.name FROM inventory_item_codes k JOIN inventory_items i ON i.id = k.item_id WHERE k.item_id <> ${item} AND UPPER(k.code) = ${c} LIMIT 1` as any[];
  return x?.name ?? null;
}

const FIELDS: Record<string, string> = { code: "code", name: "name", category: "category", unitOfMeasure: "unit_of_measure", reorderLevel: "reorder_level", minLevel: "min_level", maxLevel: "max_level", lastUnitCost: "last_unit_cost",
  barcode: "barcode", sellingPrice: "selling_price", glAssetAccountId: "gl_asset_account_id", glExpenseAccountId: "gl_expense_account_id", glCogsAccountId: "gl_cogs_account_id", internalUse: "internal_use", loanable: "loanable", active: "active", notes: "notes" };
const ACCOUNTS: [string, string, string][] = [["glAssetAccountId", "asset", "Stock account"], ["glExpenseAccountId", "expense", "Internal issue account"], ["glCogsAccountId", "expense", "Cost of sales account"]];

/** Marking an item for internal use takes it off sale. Runs under the shop's stock lock, so no sale can slip past. */
async function takeOffSale(tx: any, req: Request, id: number, name: string) {
  await stockLock(tx);
  const waiting = await tx`SELECT DISTINCT o.order_no FROM shop_order_lines l JOIN shop_orders o ON o.id = l.order_id WHERE l.inventory_item_id = ${id} AND o.sold_at IS NULL AND o.stage <> 'cancelled' ORDER BY 1` as any[];
  if (waiting.length) throw new ShopError(`${name} is on shop order ${waiting.slice(0, 3).map((o) => o.order_no).join(", ")}${waiting.length > 3 ? ` and ${waiting.length - 3} more` : ""}, not paid yet. Finish or cancel it before marking the item for internal use.`, 409);
  const [p] = await tx`SELECT id FROM shop_products WHERE inventory_item_id = ${id} AND active = 1`;
  if (!p) return;
  if (!holds(req, "products")) throw new ShopError(`${name} is on sale in the Hotel Shop, so you can't mark it for internal use. The right needed is "Shop products & services" (Hotel Shop).`, 403);
  await tx`UPDATE shop_products SET active = 0, updated_by = ${who(req)}, updated_at = ${Date.now()} WHERE id = ${p.id}`;
}

/** Creates (id 0) or changes an item. Only what is sent changes. */
async function saveItem(req: Request, id: number) {
  const body = { ...(req.body ?? {}) } as Record<string, any>;
  for (const k of ["barcode", "category", "notes"]) if (typeof body[k] === "string") body[k] = body[k].trim() || null;
  for (const k of ["code", "name"]) if (typeof body[k] === "string") body[k] = body[k].trim();
  if (body.loanable !== undefined) body.loanable = body.loanable ? 1 : 0;
  if (body.internalUse !== undefined) body.internalUse = body.internalUse ? 1 : 0;
  const parsed = (id ? insertInventoryItemSchema.partial() : insertInventoryItemSchema).safeParse({ ...body, createdAt: Date.now() });
  if (!parsed.success) throw new ShopError(`Check ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}.`);
  const d = parsed.data as Record<string, any>;
  if (d.code === "" || d.name === "") throw new ShopError("Enter the item code and name.");
  const [cur] = id ? await sql`SELECT * FROM inventory_items WHERE id = ${id}` as any[] : [];
  if (id && !cur) throw new ShopError("Inventory item not found", 404);
  const [product] = id ? await sql`SELECT id, name, price, barcode FROM shop_products WHERE inventory_item_id = ${id}` as any[] : [];

  // levels and prices
  const level = (k: string) => (d[k] !== undefined ? d[k] : cur?.[FIELDS[k]]) ?? null;
  for (const [k, label] of [["minLevel", "Minimum"], ["maxLevel", "Maximum"], ["reorderLevel", "Reorder level"], ["lastUnitCost", "Purchase cost"], ["sellingPrice", "Selling price"]]) if (d[k] != null && !(d[k] >= 0)) throw new ShopError(`${label} can't be below zero.`);
  if (["minLevel", "maxLevel", "reorderLevel"].some((k) => d[k] !== undefined)) {
    const min = level("minLevel"), max = level("maxLevel"), at = n(level("reorderLevel"));
    if (min != null && max != null && min > max) throw new ShopError("The minimum can't be above the maximum.");
    if (max != null && at > max) throw new ShopError("The reorder level can't be above the maximum.");
    if (min != null && at > 0 && at < min) throw new ShopError("The reorder level can't be below the minimum.");
  }
  if (cur && d.lastUnitCost !== undefined && Math.abs(d.lastUnitCost - n(cur.last_unit_cost)) > 0.004) {
    const [bought] = await sql`SELECT 1 FROM goods_receipt_lines WHERE item_id = ${id} LIMIT 1` as any[];
    if (bought) throw new ShopError("The purchase cost comes from the last goods receipt, so it can't be typed over.", 409);
  }
  if (product && d.sellingPrice !== undefined && Math.abs(n(d.sellingPrice) - n(product.price)) > 0.004) {
    if (!holds(req, "products")) throw new ShopError(`You can't change the selling price of an item on sale in the Hotel Shop. The right needed is "Shop products & services" (Hotel Shop).`, 403);
    if (!(d.sellingPrice > 0)) throw new ShopError("Enter the selling price. This item is on sale in the Hotel Shop.");
  }

  // GL accounts
  for (const [k, type, label] of ACCOUNTS) if (d[k]) {
    const [a] = await sql`SELECT type, active FROM chart_of_accounts WHERE id = ${d[k]}` as any[];
    if (!a || a.type !== type || (!a.active && d[k] !== cur?.[FIELDS[k]])) throw new ShopError(`${label}: choose an active ${type} account.`);
  }

  // identifiers
  const codes: { kind: string; code: string }[] | null = Array.isArray(body.codes) ? body.codes.slice(0, 20).map((c: any) => ({ kind: str(c?.kind, 30), code: str(c?.code, 60) })).filter((c: any) => c.code) : null;
  if (codes?.some((c) => !(ITEM_CODE_KINDS as readonly string[]).includes(c.kind))) throw new ShopError("Choose what each identifier is.");
  const typed = [d.barcode ?? null, ...(codes ?? []).map((c) => c.code)].filter(Boolean) as string[];
  if (new Set(typed.map((c) => c.toUpperCase())).size < typed.length) throw new ShopError("The same identifier is entered twice.");
  for (const c of [...(d.code && d.code !== cur?.code ? [d.code] : []), ...typed]) {
    const owner = await codeOwner(c, id || null, product?.id);
    if (owner) throw new ShopError(`${c} is already used by ${owner}.`, 409);
  }

  // shelf and bin, only in stores this user may use
  const places: { storeId: number; shelf: string | null; bin: string | null }[] = Array.isArray(body.locations) ? body.locations.map((l: any) => ({ storeId: Number(l?.storeId) || 0, shelf: str(l?.shelf, 60) || null, bin: str(l?.bin, 60) || null })) : [];
  for (const l of places) {
    if (!(await storage.getStore(l.storeId))) throw new ShopError("Choose the store for each location.");
    if (!canUseStore(req, l.storeId)) throw new ShopError(await storeRefusal(l.storeId), 403);
  }

  // Loans are for the hotel's own stock, so "for sale" always clears the loan tick.
  const own = d.internalUse ?? cur?.internal_use ?? 0;
  if (!own && d.loanable) throw new ShopError("Only internal-use items can be loaned.", 400);
  if (!own && cur?.loanable) d.loanable = 0;
  const row: Record<string, any> = {};
  for (const [k, col] of Object.entries(FIELDS)) if (d[k] !== undefined) row[col] = d[k];
  return await sql.begin(async (tx: any) => {
    let itemId = id;
    if (id && d.internalUse === 1 && !cur.internal_use) await takeOffSale(tx, req, id, cur.name);
    if (!id) [{ id: itemId }] = await tx`INSERT INTO inventory_items ${tx({ ...row, created_at: Date.now() })} RETURNING id`;
    else if (Object.keys(row).length) await tx`UPDATE inventory_items SET ${tx(row)} WHERE id = ${id}`;
    if (product && d.sellingPrice != null) await tx`UPDATE shop_products SET price = ${d.sellingPrice} WHERE id = ${product.id}`;
    if (product && d.barcode !== undefined) await tx`UPDATE shop_products SET barcode = ${d.barcode} WHERE id = ${product.id}`;
    if (codes) {
      await tx`DELETE FROM inventory_item_codes WHERE item_id = ${itemId}`;
      for (const c of codes) await tx`INSERT INTO inventory_item_codes ${tx({ item_id: itemId, ...c })}`;
    }
    for (const l of places) {
      await tx`DELETE FROM inventory_item_locations WHERE item_id = ${itemId} AND store_id = ${l.storeId}`;
      if (l.shelf || l.bin) await tx`INSERT INTO inventory_item_locations ${tx({ item_id: itemId, store_id: l.storeId, shelf: l.shelf, bin: l.bin })}`;
    }
    return itemId;
  }) as number;
}

const OPEN_PO = ["approved", "partially_received"];
const num = (v: any) => (v == null ? null : Number(v));

async function itemCard(req: Request, id: number): Promise<ItemCard> {
  const [i] = await sql`SELECT * FROM inventory_items WHERE id = ${id}` as any[];
  if (!i) throw new ShopError("Inventory item not found", 404);
  const stores = (await storage.listStores()).filter((s) => canUseStore(req, s.id)), ids = stores.length ? stores.map((s) => s.id) : [0];
  const storeName = (s: number) => stores.find((x) => x.id === s)?.name ?? "";
  const [codes, places, balances, [product], receipts, [due], sales, moves, accounts, shop, settings] = await Promise.all([
    sql`SELECT kind, code FROM inventory_item_codes WHERE item_id = ${id} ORDER BY id`,
    sql`SELECT store_id, shelf, bin FROM inventory_item_locations WHERE item_id = ${id} AND store_id IN ${sql(ids)}`,
    sql`SELECT store_id, SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END) AS q FROM stock_ledger WHERE item_id = ${id} AND store_id IN ${sql(ids)} GROUP BY store_id`,
    sql`SELECT id, price, barcode, active FROM shop_products WHERE inventory_item_id = ${id}`,
    sql`SELECT g.grn_number, g.received_at, g.store_id, g.received_by, l.quantity_received AS q, l.unit_cost, o.po_number, s.name AS supplier FROM goods_receipt_lines l JOIN goods_receipts g ON g.id = l.grn_id
      LEFT JOIN purchase_orders o ON o.id = g.po_id LEFT JOIN suppliers s ON s.id = o.supplier_id WHERE l.item_id = ${id} AND g.status NOT IN ('cancelled', 'reversed') AND g.store_id IN ${sql(ids)} ORDER BY g.received_at DESC, l.id DESC LIMIT ${CARD_ROWS}`,
    sql`SELECT COALESCE(SUM(GREATEST(l.quantity - l.quantity_received, 0)), 0) AS q FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id WHERE l.item_id = ${id} AND l.type = 'stock' AND o.status IN ${sql(OPEN_PO)}`,
    sql`SELECT o.order_no, o.sold_at, o.voided_at, o.customer_name, o.room_name, l.store_id, l.quantity, l.unit_price, l.amount, l.unit_cost, l.unit FROM shop_order_lines l JOIN shop_orders o ON o.id = l.order_id
      WHERE l.inventory_item_id = ${id} AND o.sold_at IS NOT NULL AND l.store_id IN ${sql(ids)} ORDER BY o.sold_at DESC, l.id DESC LIMIT ${CARD_ROWS}`,
    sql`SELECT created_at, store_id, transaction_type, direction, quantity, balance_after, unit_cost, notes, created_by FROM stock_ledger WHERE item_id = ${id} AND store_id IN ${sql(ids)} ORDER BY id DESC LIMIT ${CARD_ROWS}`,
    sql`SELECT id, code, name FROM chart_of_accounts`, shopSettings(), storage.getSettings(),
  ]) as any[];

  const purchasing = MODULE_LABELS.purchasing;
  const purchaseOrders = !mayRead(req, "purchasing", "/api/purchasing/orders") ? needs("Purchase orders", purchasing) : { rows: (await sql`SELECT o.po_number, o.created_at, o.status, ${orderDone("o")} AS done, s.name AS supplier, l.quantity, l.quantity_received, l.unit_cost
      FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id LEFT JOIN suppliers s ON s.id = o.supplier_id WHERE l.item_id = ${id} ORDER BY o.created_at DESC, l.id DESC LIMIT ${CARD_ROWS}` as any[])
    .map((r) => ({ number: r.po_number, at: num(r.created_at)!, status: r.done ? "completed" : r.status, supplier: r.supplier, quantity: n(r.quantity), received: n(r.quantity_received), unitCost: n(r.unit_cost) })) };
  const purchaseRequisitions = !mayRead(req, "purchasing", "/api/purchasing/requisitions") ? needs("Purchase requisitions", purchasing) : { rows: (await sql`SELECT r.pr_number, r.created_at, r.status, r.requested_by, l.quantity, l.estimated_unit_cost
      FROM purchase_requisition_lines l JOIN purchase_requisitions r ON r.id = l.requisition_id WHERE l.item_id = ${id} ORDER BY r.created_at DESC, l.id DESC LIMIT ${CARD_ROWS}` as any[])
    .map((r) => ({ number: r.pr_number, at: num(r.created_at)!, status: r.status, by: r.requested_by, quantity: n(r.quantity), unitCost: n(r.estimated_unit_cost) })) };
  const internalLabel = MODULE_LABELS["internal-requisitions"];
  const internal = !mayRead(req, "internal-requisitions", "/api/internal-requisitions") ? needs(internalLabel, internalLabel) : { rows: (await sql`SELECT r.ir_number, r.created_at, r.status, r.type, r.return_by, r.requested_by, r.department, r.store_id, l.quantity_requested, l.quantity_issued, l.quantity_returned,
        (SELECT k.unit_cost FROM stock_ledger k WHERE k.reference_type = 'internal_requisition' AND k.reference_id = r.id AND k.item_id = l.item_id AND k.direction = 'out' ORDER BY k.id DESC LIMIT 1) AS unit_cost
      FROM internal_requisition_lines l JOIN internal_requisitions r ON r.id = l.requisition_id WHERE l.item_id = ${id} AND r.store_id IN ${sql(ids)} ORDER BY r.created_at DESC, l.id DESC LIMIT ${CARD_ROWS}` as any[])
    .map((r) => ({ number: r.ir_number, at: num(r.created_at)!, status: r.status, type: r.type, by: r.requested_by, department: r.department, store: storeName(r.store_id), requested: n(r.quantity_requested), issued: n(r.quantity_issued), returned: n(r.quantity_returned), returnBy: r.return_by, daysLeft: r.return_by ? daysTo(r.return_by) : null, unitCost: num(r.unit_cost) })) };

  const [lent] = await sql`SELECT SUM(l.quantity_issued - l.quantity_returned) AS q, SUM(l.quantity_issued - l.quantity_returned) FILTER (WHERE r.return_by < ${nairobiToday()}) AS late FROM internal_requisition_lines l JOIN internal_requisitions r ON r.id = l.requisition_id WHERE l.item_id = ${id} AND r.type = 'loan' AND r.status = 'issued' AND r.store_id IN ${sql(ids)}` as any[];
  const perStore = stores.map((s) => { const p = places.find((x: any) => x.store_id === s.id); return { storeId: s.id, store: s.name, location: s.location, shelf: p?.shelf ?? null, bin: p?.bin ?? null, balance: r2(n(balances.find((b: any) => b.store_id === s.id)?.q)) }; });
  const balance = r2(perStore.reduce((t, s) => t + s.balance, 0)), cost = r2(n(i.last_unit_cost)), last = sales.find((s: any) => !s.voided_at);
  const account = (a: number | null | undefined) => { const x = accounts.find((y: any) => y.id === a); return x ? `${x.code} · ${x.name}` : null; };
  const income = parseReceiptPosting((settings as any).receiptPosting).income as Record<string, number>;
  return {
    id, code: i.code, name: i.name, category: i.category, unit: i.unit_of_measure, active: !!i.active, internalUse: !!i.internal_use, loanable: !!i.loanable, onLoan: r2(n(lent.q)), overdue: r2(n(lent.late)), notes: i.notes,
    barcode: product ? product.barcode : i.barcode, codes, balance, value: r2(balance * cost), cost,
    minLevel: num(i.min_level), maxLevel: num(i.max_level), reorderLevel: n(i.reorder_level), onOrder: r2(n(due.q)),
    sellingPrice: product ? r2(n(product.price)) : i.selling_price == null ? null : r2(n(i.selling_price)), inShop: !!product, onSale: !!product?.active && !i.internal_use,
    mayPrice: !product || holds(req, "products"), costLocked: !!(await sql`SELECT 1 FROM goods_receipt_lines WHERE item_id = ${id} LIMIT 1`)[0],
    stores: perStore,
    lastPurchase: receipts[0] ? { at: Number(receipts[0].received_at), price: n(receipts[0].unit_cost) } : null,
    lastSale: last ? { at: Number(last.sold_at), price: n(last.unit_price) } : null,
    gl: { assetId: i.gl_asset_account_id, expenseId: i.gl_expense_account_id, cogsId: i.gl_cogs_account_id, asset: account(i.gl_asset_account_id), expense: account(i.gl_expense_account_id), cogs: account(i.gl_cogs_account_id),
      shopCogs: account(shop.cogsAccountId), income: account(income.shop || income.default) },
    purchaseOrders, purchaseRequisitions, internal,
    purchases: !mayRead(req, "purchasing", "/api/purchasing/goods-receipts") ? needs("Goods receipts", purchasing) : { rows: receipts.map((r: any) => ({ number: r.grn_number, at: Number(r.received_at), supplier: r.supplier, order: r.po_number, store: storeName(r.store_id), quantity: n(r.q), unitCost: n(r.unit_cost) })) },
    sales: !mayRead(req, "shop", "/api/shop/sales") ? needs("Shop sales list", MODULE_LABELS.shop) : { rows: sales.map((r: any) => ({ number: r.order_no, at: Number(r.sold_at), voided: !!r.voided_at, customer: r.room_name || r.customer_name, quantity: n(r.quantity), price: n(r.unit_price), amount: n(r.amount), cost: n(r.unit_cost) })) },
    movements: !mayRead(req, "inventory", "/api/inventory/stock-ledger") ? needs("Stock ledger", MODULE_LABELS.inventory) : { rows: moves.map((r: any) => ({ at: Number(r.created_at), store: storeName(r.store_id), type: r.transaction_type, in: r.direction === "in", quantity: n(r.quantity), balance: n(r.balance_after), unitCost: n(r.unit_cost), by: r.created_by, note: r.notes })) },
  };
}

export function registerItemRoutes(app: Express) {
  const one = (id: number) => storage.getInventoryItem(id);
  app.get("/api/inventory/gl-accounts", requireModule("inventory"), wrap(async (_req, res) => {
    res.json(await sql`SELECT id, code, name, type FROM chart_of_accounts WHERE active = 1 AND blocked = 0 AND kind = 'posting' AND type IN ('asset', 'expense') ORDER BY code`);
  }));
  app.get("/api/inventory/items/:id/card", requireModule("inventory"), wrap(async (req, res) => { res.json(await itemCard(req, Number(req.params.id) || 0)); }));
  app.post("/api/inventory/items", requireModule("inventory"), wrap(async (req, res) => { res.status(201).json(await one(await saveItem(req, 0))); }));
  app.patch("/api/inventory/items/:id", requireModule("inventory"), wrap(async (req, res) => { res.json(await one(await saveItem(req, Number(req.params.id) || -1))); }));
}
