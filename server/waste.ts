// Kitchen and bar waste: what was spoiled or spilled, and why. It leaves stock once approved, under the stock adjustment rule in the Approval Matrix,
// so what a stock count then finds short is not waste.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { prepareChange } from "./changes";
import { hotelToday } from "./director";
import { dishParts } from "./fnb-stock";
import { accountByCode, isDate, nextNumber, postJournal, signed } from "./payables";
import { ShopError, n, r2, stockIn, stockLock, str, who, wrap } from "./shop";
import { canUseStore } from "./store-access";
import type { WasteChoices, WasteLine, WasteReport, WasteRow } from "@shared/waste";

const P = "/api/waste", PAGE = "/waste", q4 = (v: number) => Math.round(v * 10000) / 10000;
const account = async () => { const [a] = await sql`SELECT a.id, a.code, a.name FROM settings s JOIN chart_of_accounts a ON a.id = s.waste_account_id ORDER BY s.id LIMIT 1` as any[]; return a ?? null; };

/** Takes approved waste out of stock and into cost, together or not at all. */
export async function applyWaste(c: any, p: { wasteId: number }) {
  const set = await account();
  await sql.begin(async (tx: any) => {
    await stockLock(tx);
    const [w] = await tx`SELECT * FROM waste_records WHERE id = ${p.wasteId} FOR UPDATE`;
    if (!w || w.done_at) throw new ShopError("This waste record can no longer be approved.", 409);
    const cost = set?.id ?? await accountByCode(tx, "5230", "Stock Adjustment Gain/Loss"), post = [];
    for (const l of JSON.parse(w.lines_json) as WasteLine[]) {
      const [i] = await tx`SELECT name, last_unit_cost, gl_asset_account_id FROM inventory_items WHERE id = ${l.itemId} FOR UPDATE`, have = await stockIn(tx, l.itemId, w.store_id);
      if (!i) throw new ShopError(`${l.name} is no longer a stock item. Reject this record.`, 409);
      if (l.quantity > have + 0.0001) throw new ShopError(`Only ${q4(have)} ${l.unit} of ${i.name} is left in stock. Reject this record, or correct the stock first.`, 409);
      const value = r2(l.quantity * n(i.last_unit_cost)), text = `${w.number} waste: ${i.name}, ${l.quantity} ${l.unit}, ${w.reason}`;
      if (value && !i.gl_asset_account_id) throw new ShopError(`${i.name} has no stock account. Choose one under GL mapping on its item card.`, 409);
      await tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, reference_id, balance_after, notes, created_by, created_at)
        VALUES (${l.itemId}, ${w.store_id}, 'waste', ${l.quantity}, 'out', ${n(i.last_unit_cost)}, 'waste', ${w.id}, ${q4(have - l.quantity)}, ${`${w.number}, ${w.reason}, ${c.number}`}, ${w.created_by}, ${Date.now()})`;
      if (value) post.push(signed(cost, value, text), signed(i.gl_asset_account_id, -value, text));
    }
    if (post.length) await postJournal(tx, { date: hotelToday(), description: `${w.number}: ${w.what} wasted, ${w.reason}`, source: "waste", sourceId: w.id, by: w.created_by }, post);
    await tx`UPDATE waste_records SET done_at = ${Date.now()} WHERE id = ${w.id}`;
  });
}

export function registerWasteRoutes(app: Express) {
  const M = requireModule("kitchen");
  app.get(`${P}/choices`, M, wrap(async (req, res) => {
    const [stores, stock, dishes, reasons, accounts] = await Promise.all([
      sql`SELECT id, name FROM stores WHERE active = 1 ORDER BY name`,
      sql`SELECT l.store_id, i.id, i.name, i.unit_of_measure AS unit, SUM(CASE WHEN l.direction = 'in' THEN l.quantity ELSE -l.quantity END)::float8 AS balance FROM stock_ledger l JOIN inventory_items i ON i.id = l.item_id WHERE i.active = 1 GROUP BY 1, 2 HAVING SUM(CASE WHEN l.direction = 'in' THEN l.quantity ELSE -l.quantity END) > 0.0001 ORDER BY i.name`,
      sql`SELECT m.id, m.name, m.category FROM menu_items m WHERE m.active = 1 AND (EXISTS (SELECT 1 FROM recipes r JOIN recipe_ingredients g ON g.recipe_id = r.id WHERE r.menu_item_id = m.id AND r.active = 1) OR EXISTS (SELECT 1 FROM menu_components c JOIN recipes r ON r.menu_item_id = c.included_menu_item_id AND r.active = 1 WHERE c.menu_item_id = m.id)) ORDER BY m.name`,
      sql`SELECT i.label FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = 'waste_reason' AND i.active = 1 ORDER BY i.sort_order, i.id`,
      sql`SELECT id, code, name FROM chart_of_accounts WHERE type = 'expense' AND active = 1 AND COALESCE(blocked, 0) = 0 AND COALESCE(kind, 'posting') = 'posting' ORDER BY code`,
    ]) as any[][];
    res.json({ stores: stores.filter((s) => canUseStore(req, s.id)).map((s) => ({ ...s, items: stock.filter((x) => x.store_id === s.id).map((x) => ({ id: x.id, name: x.name, unit: x.unit, balance: q4(n(x.balance)) })) })), dishes, reasons: reasons.map((r) => r.label), account: await account(), accounts } satisfies WasteChoices);
  }));
  app.get(P, M, wrap(async (req, res) => {
    const rows = await sql`SELECT w.*, s.name AS store, c.number AS cn, c.status FROM waste_records w JOIN stores s ON s.id = w.store_id JOIN held_changes c ON c.id = w.change_id ORDER BY w.id DESC LIMIT 1000` as any[];
    res.json(rows.filter((w) => canUseStore(req, w.store_id)).map((w): WasteRow => ({ id: w.id, number: w.number, storeId: w.store_id, store: w.store, day: w.day, what: w.what, lines: JSON.parse(w.lines_json), reason: w.reason, note: w.note, value: n(w.value), by: w.created_by, at: Number(w.created_at), changeNumber: w.cn, status: w.status })));
  }));
  /** One record for a dish or a stock item. A dish takes out what its recipe uses. */
  app.post(P, M, wrap(async (req, res) => {
    const b = req.body ?? {}, quantity = Number(b.quantity), reason = str(b.reason, 80), note = str(b.note, 300), day = str(b.day, 10) || hotelToday(), store = await storage.getStore(Number(b.storeId) || 0);
    if (!store || !store.active) throw new ShopError("Choose the store.");
    if (!canUseStore(req, store.id)) throw new ShopError(`You do not have access to ${store.name}.`, 403);
    if (!(quantity > 0)) throw new ShopError("Enter the quantity.");
    if (!reason) throw new ShopError("Choose the reason.");
    if (!isDate(day) || day > hotelToday()) throw new ShopError("Enter the day it happened, not later than today.");
    let what = "", parts: { item: number; qty: number }[] = [];
    if (b.dishId) {
      const [d] = await sql`SELECT name FROM menu_items WHERE id = ${Number(b.dishId) || 0}` as any[];
      if (!d) throw new ShopError("Choose the dish or drink.");
      const sum = new Map<number, number>(); for (const p of await dishParts(Number(b.dishId))) sum.set(p.item, q4((sum.get(p.item) ?? 0) + p.qty * quantity));
      parts = Array.from(sum, ([item, qty]) => ({ item, qty })).filter((p) => p.qty > 0); what = `${d.name}, ${quantity}`;
      if (!parts.length) throw new ShopError(`${d.name} has no recipe, so the app can't tell what it used. Record the stock items instead.`, 409);
    } else parts = [{ item: Number(b.itemId) || 0, qty: q4(quantity) }];
    const lines: WasteLine[] = [], show = [];
    for (const p of parts) {
      const [i] = await sql`SELECT id, name, unit_of_measure AS unit, last_unit_cost, gl_asset_account_id FROM inventory_items WHERE id = ${p.item}` as any[];
      if (!i) throw new ShopError("Choose the item.");
      const [{ b: bal }] = await sql`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0)::float8 AS b FROM stock_ledger WHERE item_id = ${i.id} AND store_id = ${store.id}` as any[], have = q4(n(bal)), cost = r2(p.qty * n(i.last_unit_cost));
      if (p.qty > have + 0.0001) throw new ShopError(`${store.name} has only ${have} ${i.unit} of ${i.name}, and this needs ${p.qty}. Check the quantity and the store, or ask the storekeeper to correct the stock.`, 409);
      if (cost && !i.gl_asset_account_id) throw new ShopError(`${i.name} has no stock account. Choose one under GL mapping on its item card.`, 409);
      lines.push({ itemId: i.id, name: i.name, unit: i.unit, quantity: p.qty, cost }); show.push({ label: i.name, from: `${have} ${i.unit}`, to: `${q4(have - p.qty)} ${i.unit}` });
      if (!b.dishId) what = `${i.name}, ${p.qty} ${i.unit}`;
    }
    const value = r2(lines.reduce((t, l) => t + l.cost, 0)), number = await sql.begin((tx: any) => nextNumber(tx, "waste")) as string, payload: any = {};
    const send = await prepareChange(req, { type: "stock_adjustment", amount: value, title: `Waste ${number}: ${what} at ${store.name}`, page: PAGE, module: "kitchen", payload, lines: [...show, { label: "Value", to: `KES ${value.toLocaleString("en-KE")}` }, { label: "Reason", to: [reason, note].filter(Boolean).join(". ") }] });
    const [w] = await sql`INSERT INTO waste_records (number, store_id, day, what, lines_json, reason, note, value, created_by, created_at) VALUES (${number}, ${store.id}, ${day}, ${what}, ${JSON.stringify(lines)}, ${reason}, ${note || null}, ${value}, ${who(req)}, ${Date.now()}) RETURNING id` as any[];
    payload.wasteId = w.id;
    try { const c = await send(); await sql`UPDATE waste_records SET change_id = ${c.id} WHERE id = ${w.id}`; res.status(201).json({ id: w.id, number, value, change: c.number }); }
    catch (e) { await sql`DELETE FROM waste_records WHERE id = ${w.id}`; throw e; }
  }));
  app.put(`${P}/setup`, M, wrap(async (req, res) => {
    const id = Number(req.body?.accountId) || null, [a] = id ? await sql`SELECT type, active FROM chart_of_accounts WHERE id = ${id}` as any[] : [null];
    if (id && (a?.type !== "expense" || !a.active)) throw new ShopError("Choose an expense account.");
    await sql`UPDATE settings SET waste_account_id = ${id}`; res.json({ ok: true });
  }));
  app.get(`${P}/report`, M, wrap(async (req, res) => {
    const from = str(req.query.from, 10), to = str(req.query.to, 10), store = Number(req.query.store) || 0;
    if (!isDate(from) || !isDate(to) || from > to) throw new ShopError("Choose the dates.");
    const a = Date.parse(`${from}T00:00:00+03:00`), z = Date.parse(`${to}T00:00:00+03:00`) + 86400e3, ids = (await storage.listStores()).filter((s) => canUseStore(req, s.id) && (!store || s.id === store)).map((s) => s.id);
    if (!ids.length) return res.json({ items: [], reasons: [], people: [] });
    const rows = await sql`SELECT i.id, i.name, i.unit_of_measure AS unit, l.transaction_type AS t, SUM(CASE WHEN l.direction = 'out' THEN l.quantity ELSE -l.quantity END)::float8 AS q, SUM(CASE WHEN l.direction = 'out' THEN l.quantity ELSE -l.quantity END * COALESCE(l.unit_cost, 0))::float8 AS v
      FROM stock_ledger l JOIN inventory_items i ON i.id = l.item_id WHERE l.store_id IN ${sql(ids)} AND l.created_at >= ${a} AND l.created_at < ${z} AND l.transaction_type IN ('fnb_sale', 'fnb_sale_reversed', 'shop_sale', 'shop_void', 'waste', 'adjustment') GROUP BY 1, 2, 3, 4` as any[];
    const items = new Map<number, WasteReport["items"][number]>();
    for (const r of rows) {
      const x = items.get(r.id) ?? { id: r.id, name: r.name, unit: r.unit, sold: 0, wasted: 0, missing: 0, wastedValue: 0, missingValue: 0 }; items.set(r.id, x);
      if (r.t === "waste") { x.wasted = q4(n(r.q)); x.wastedValue = r2(n(r.v)); } else if (r.t === "adjustment") { x.missing = q4(n(r.q)); x.missingValue = r2(n(r.v)); } else x.sold = q4(x.sold + n(r.q));
    }
    const by = (col: "reason" | "created_by") => sql`SELECT ${sql(col)} AS name, COUNT(*)::int AS times, SUM(value)::float8 AS value FROM waste_records WHERE done_at >= ${a} AND done_at < ${z} AND store_id IN ${sql(ids)} GROUP BY 1 ORDER BY 3 DESC` as any;
    res.json({ items: Array.from(items.values()).sort((p, q) => q.wastedValue + q.missingValue - p.wastedValue - p.missingValue || p.name.localeCompare(q.name)), reasons: await by("reason"), people: await by("created_by") } satisfies WasteReport);
  }));
}
