// Bar and restaurant sales take their ingredients out of stock, using the recipes in Food & drink costing.
// Runs after every bar/restaurant save. A sale is never refused for lack of stock: the store goes negative and is reported.
import type { Express, NextFunction, Request, Response } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { ShopError, kes, n, r2, stockIn, stockLock, who, wrap } from "./shop";
import { hotelToday, notifyModuleUsers } from "./director";
import { getCurrentEnvironment, runWithEnvironment } from "./db-context";

const q4 = (v: number) => Math.round(v * 10000) / 10000;
const DONE = ["paid", "room_posted", "closed_unpaid"];

export async function fnbStockSetup() {
  const [s] = await sql`SELECT bar_store_id, restaurant_store_id, fnb_cogs_account_id, fnb_stock_from FROM settings ORDER BY id LIMIT 1` as any[];
  return { barStoreId: (s?.bar_store_id ?? null) as number | null, restaurantStoreId: (s?.restaurant_store_id ?? null) as number | null, cogsAccountId: (s?.fnb_cogs_account_id ?? null) as number | null, from: s?.fnb_stock_from ? Number(s.fnb_stock_from) : null };
}

const recipe = async (menuItemId: number) => await sql`SELECT g.inventory_item_id AS item, g.quantity_per_serving AS qty FROM recipe_ingredients g
    WHERE g.recipe_id = (SELECT id FROM recipes WHERE menu_item_id = ${menuItemId} AND active = 1 ORDER BY id DESC LIMIT 1)` as any[];
/** What one serving takes out of stock. A combined dish uses the recipes of what it includes. */
export async function dishParts(menuItemId: number): Promise<{ item: number; qty: number }[]> {
  const parts = [...await recipe(menuItemId)];
  if (!parts.length) for (const c of await sql`SELECT included_menu_item_id AS id FROM menu_components WHERE menu_item_id = ${menuItemId} AND included_menu_item_id IS NOT NULL` as any[]) parts.push(...await recipe(c.id));
  return parts.map((p) => ({ item: p.item, qty: n(p.qty) }));
}

/** Quantity of each stock item one order uses, and the dishes that have no recipe. */
async function ingredients(orderId: number) {
  const items = await sql`SELECT menu_item_id, item_name, quantity FROM order_items WHERE order_id = ${orderId}` as any[];
  const use = new Map<number, number>(), missing: string[] = [];
  for (const it of items) {
    const parts = it.menu_item_id ? await dishParts(it.menu_item_id) : [];
    if (!parts.length) missing.push(it.item_name);
    for (const p of parts) use.set(p.item, q4((use.get(p.item) ?? 0) + p.qty * n(it.quantity)));
  }
  return { use, missing };
}

const move = async (tx: any, m: { item: number; store: number; type: string; qty: number; dir: "in" | "out"; cost: number; order: number; note: string; by: string }) => {
  const after = q4((await stockIn(tx, m.item, m.store)) + (m.dir === "in" ? m.qty : -m.qty));
  await tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, reference_id, balance_after, notes, created_by, created_at)
    VALUES (${m.item}, ${m.store}, ${m.type}, ${m.qty}, ${m.dir}, ${m.cost}, 'fnb_order', ${m.order}, ${after}, ${m.note}, ${m.by}, ${Date.now()})`;
  return after;
};

async function takeOut(o: any, store: number, cogs: number | null) {
  const { use } = await ingredients(o.id), no = o.order_no ?? `Order #${o.id}`, short: string[] = [];
  const lines: { name: string; cost: number; asset: number | null; cogs: number | null }[] = [];
  const taken = await sql.begin(async (tx: any) => {
    await stockLock(tx);
    const [cur] = await tx`SELECT id FROM orders WHERE id = ${o.id} AND stock_used_at IS NULL AND status IN ${tx(DONE)} FOR UPDATE`;
    if (!cur) return false;
    for (const [item, qty] of Array.from(use)) {
      if (!(qty > 0)) continue;
      const [i] = await tx`SELECT name, last_unit_cost, gl_asset_account_id, gl_cogs_account_id FROM inventory_items WHERE id = ${item}`;
      if (!i) continue;
      const after = await move(tx, { item, store, type: "fnb_sale", qty, dir: "out", cost: n(i.last_unit_cost), order: o.id, note: `Sold on ${no}`, by: "System (bar & restaurant sales)" });
      if (after < -0.0001) short.push(`${i.name} (${r2(after)})`);
      lines.push({ name: i.name, cost: r2(qty * n(i.last_unit_cost)), asset: i.gl_asset_account_id, cogs: i.gl_cogs_account_id ?? cogs });
    }
    await tx`UPDATE orders SET stock_used_at = ${Date.now()} WHERE id = ${o.id}`;
    return true;
  });
  if (!taken) return;
  if (short.length) void notifyModuleUsers("inventory", { category: "system", title: "Stock is below zero after a sale", body: `${no}: ${short.join(", ")}. Receive the goods or correct the stock count.`, linkPath: "/inventory" });
  const debit = new Map<number, number>(), credit = new Map<number, number>();
  for (const l of lines) if (l.cost > 0 && l.asset && l.cogs) { debit.set(l.cogs, r2((debit.get(l.cogs) ?? 0) + l.cost)); credit.set(l.asset, r2((credit.get(l.asset) ?? 0) + l.cost)); }
  if (!debit.size) return;
  const description = `${no}: cost of food and drinks sold`;
  try {
    await storage.postJournalEntry({ entryDate: hotelToday(), description, sourceModule: "fnb-cost", sourceId: o.id, createdBy: "System (bar & restaurant sales)", createdAt: Date.now() } as any,
      [...Array.from(debit).map(([accountId, v]) => ({ accountId, debit: v, credit: 0, description })), ...Array.from(credit).map(([accountId, v]) => ({ accountId, debit: 0, credit: v, description }))]);
  } catch (e: any) { void notifyModuleUsers("finance-daily", { category: "system", title: `Cost of ${no} is not in Finance`, body: `${e?.message ?? "Finance refused it"}. Post ${kes(lines.reduce((t, l) => t + l.cost, 0))} to cost of sales by hand.`, linkPath: "/finance-daily" }); }
}

async function putBack(o: any) {
  const no = o.order_no ?? `Order #${o.id}`, by = "System (bar & restaurant sales)";
  const [j] = await sql`SELECT id FROM journal_entries WHERE source_module = 'fnb-cost' AND source_id = ${o.id} AND status = 'posted' LIMIT 1` as any[];
  if (j) await storage.cancelJournalEntry(j.id, by, `${no} was reopened or cancelled`);
  await sql.begin(async (tx: any) => {
    await stockLock(tx);
    const [cur] = await tx`SELECT id FROM orders WHERE id = ${o.id} AND stock_used_at IS NOT NULL AND status NOT IN ${tx(DONE)} FOR UPDATE`;
    if (!cur) return;
    for (const l of await tx`SELECT item_id, store_id, MAX(unit_cost) AS cost, SUM(CASE WHEN direction = 'out' THEN quantity ELSE -quantity END) AS qty FROM stock_ledger WHERE reference_type = 'fnb_order' AND reference_id = ${o.id} GROUP BY item_id, store_id`)
      if (n(l.qty) > 0.0001) await move(tx, { item: l.item_id, store: l.store_id, type: "fnb_sale_reversed", qty: q4(n(l.qty)), dir: "in", cost: n(l.cost), order: o.id, note: `${no} reopened or cancelled`, by });
    await tx`UPDATE orders SET stock_used_at = NULL WHERE id = ${o.id}`;
  });
}

export async function sweepFnbStock() {
  const s = await fnbStockSetup();
  if (!s.from) return;
  const back = await sql`SELECT id, order_no FROM orders WHERE stock_used_at IS NOT NULL AND status NOT IN ${sql(DONE)} ORDER BY id LIMIT 200` as any[];
  for (const o of back) await putBack(o).catch((e) => console.error(`[fnb-stock] put back ${o.id}`, e));
  const out = await sql`SELECT id, order_no, outlet FROM orders WHERE stock_used_at IS NULL AND status IN ${sql(DONE)} AND created_at >= ${s.from} ORDER BY id LIMIT 500` as any[];
  for (const o of out) {
    const store = o.outlet === "bar" ? s.barStoreId : s.restaurantStoreId;
    if (store) await takeOut(o, store, s.cogsAccountId).catch((e) => console.error(`[fnb-stock] order ${o.id}`, e));
  }
}

let queue: Promise<unknown> = Promise.resolve();
/** Mounted on /api: after a bar/restaurant save succeeds, bring stock in line with what was sold. */
export function fnbStockAfterSave(req: Request, res: Response, next: NextFunction) {
  if (req.method !== "GET" && /^\/(pos|orders|table-orders|movie-tickets|online-payments|order-items)(\/|$)/.test(req.path)) {
    const env = getCurrentEnvironment();
    res.once("finish", () => { if (res.statusCode < 400) queue = queue.then(() => runWithEnvironment(env, sweepFnbStock)).catch((e) => console.error("[fnb-stock]", e)); });
  }
  next();
}

export function registerFnbStockRoutes(app: Express) {
  const M = requireModule("fnb-costing");
  app.get("/api/fnb-stock/setup", M, wrap(async (_req, res) => {
    const s = await fnbStockSetup();
    const [stores, accounts, missing] = await Promise.all([
      sql`SELECT id, name FROM stores WHERE active = 1 ORDER BY name`,
      sql`SELECT id, code, name FROM chart_of_accounts WHERE type = 'expense' AND active = 1 AND COALESCE(blocked, 0) = 0 AND COALESCE(kind, 'posting') = 'posting' ORDER BY code`,
      sql`SELECT m.name, m.category FROM menu_items m WHERE m.active = 1 AND NOT EXISTS (SELECT 1 FROM recipes r JOIN recipe_ingredients g ON g.recipe_id = r.id WHERE r.menu_item_id = m.id AND r.active = 1)
        AND NOT EXISTS (SELECT 1 FROM menu_components c JOIN recipes r ON r.menu_item_id = c.included_menu_item_id AND r.active = 1 WHERE c.menu_item_id = m.id) ORDER BY m.category, m.name`,
    ]) as any[][];
    res.json({ ...s, stores, accounts, missing });
  }));
  app.put("/api/fnb-stock/setup", M, wrap(async (req, res) => {
    const id = (v: unknown) => (v == null || v === "" ? null : Number(v)), b = req.body ?? {};
    const bar = id(b.barStoreId), rest = id(b.restaurantStoreId), cogs = id(b.cogsAccountId);
    for (const s of [bar, rest]) if (s && !(await sql`SELECT 1 FROM stores WHERE id = ${s}` as any[]).length) throw new ShopError("That store no longer exists.");
    if (cogs && !(await sql`SELECT 1 FROM chart_of_accounts WHERE id = ${cogs} AND type = 'expense' AND active = 1` as any[]).length) throw new ShopError("Choose an expense account.");
    const cur = await fnbStockSetup(), from = bar || rest ? cur.from ?? Date.now() : null;
    await sql`UPDATE settings SET bar_store_id = ${bar}, restaurant_store_id = ${rest}, fnb_cogs_account_id = ${cogs}, fnb_stock_from = ${from}`;
    console.log(`[fnb-stock] setup changed by ${who(req)}`);
    res.json(await fnbStockSetup());
  }));
}
