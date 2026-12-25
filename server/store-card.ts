// Stores: ID, type, cost centre, and a card with a summary of the stock each one holds.
import type { Express, Request } from "express";
import { insertStoreSchema, MODULE_LABELS } from "@shared/schema";
import { CARD_ROWS, type StoreCard } from "@shared/item-card";
import { requireModule } from "./auth";
import { canPick } from "./picking";
import { mayRead, needs } from "./item-card";
import { n, r2, ShopError, shopSettings, wrap } from "./shop";
import { sql, storage } from "./storage";

async function saveStore(req: Request, id: number) {
  const body = { ...(req.body ?? {}) } as Record<string, any>;
  for (const k of ["name", "code", "type", "costCentre", "location", "description"]) if (typeof body[k] === "string") body[k] = body[k].trim() || (k === "name" ? "" : null);
  const parsed = (id ? insertStoreSchema.partial() : insertStoreSchema).safeParse(body);
  if (!parsed.success) throw new ShopError(`Check ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}.`);
  const d = parsed.data as Record<string, any>;
  if (d.name === "") throw new ShopError("Enter the store name.");
  if (id && !(await storage.getStore(id))) throw new ShopError("Store not found", 404);
  if (id && d.code === null) throw new ShopError("Enter the store ID.");
  // Checked only when it changes, so other details of a store can still be edited.
  if (d.storekeeperUserId && d.storekeeperUserId !== (id ? (await storage.getStore(id))?.storekeeperUserId : null) && !(await canPick(id || null)).some((u) => u.id === d.storekeeperUserId)) throw new ShopError('The storekeeper needs the right "Picking slips" (Internal Requisitions) and access to this store. An administrator sets both in Users & access.', 409);
  if (d.code) {
    const [x] = await sql`SELECT name FROM stores WHERE UPPER(code) = UPPER(${d.code}) AND id <> ${id}` as any[];
    if (x) throw new ShopError(`Store ID ${d.code} is already used by ${x.name}.`, 409);
  }
  if (id) return Object.keys(d).length ? storage.updateStore(id, d) : storage.getStore(id);
  const made = await storage.createStore(d as any);
  if (made.code) return made;
  // No ID typed: number it from the record, stepping past any ID already typed by hand.
  for (let k = made.id; ; k++) {
    const code = `ST-${String(k).padStart(3, "0")}`;
    if (!(await sql`SELECT 1 FROM stores WHERE UPPER(code) = ${code}`).length) return storage.updateStore(made.id, { code });
  }
}

async function storeCard(req: Request, id: number): Promise<StoreCard> {
  const s = await storage.getStore(id);
  if (!s) throw new ShopError("Store not found", 404);
  const [rows, recent, [last], moves, shop] = await Promise.all([
    // Levels are hotel-wide, so "low" looks at the item's balance in every store.
    sql`SELECT i.id, i.code, i.name, i.category, i.unit_of_measure AS unit, i.last_unit_cost AS cost, i.reorder_level, i.min_level, i.active, p.shelf, p.bin, COALESCE(b.here, 0) AS here, COALESCE(b.total, 0) AS total
      FROM inventory_items i LEFT JOIN inventory_item_locations p ON p.item_id = i.id AND p.store_id = ${id}
      LEFT JOIN (SELECT item_id, SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END) AS total, SUM(CASE WHEN store_id <> ${id} THEN 0 WHEN direction = 'in' THEN quantity ELSE -quantity END) AS here, BOOL_OR(store_id = ${id}) AS seen FROM stock_ledger GROUP BY item_id) b ON b.item_id = i.id
      WHERE b.seen OR p.id IS NOT NULL ORDER BY i.name`,
    sql`SELECT transaction_type, direction, COUNT(*)::int AS entries, SUM(quantity * unit_cost) AS value FROM stock_ledger WHERE store_id = ${id} AND created_at >= ${Date.now() - 30 * 86400000} GROUP BY 1, 2 ORDER BY 2, 1`,
    sql`SELECT MAX(created_at) AS at FROM stock_ledger WHERE store_id = ${id}`,
    sql`SELECT l.created_at, l.transaction_type, l.direction, l.quantity, l.balance_after, l.unit_cost, l.created_by, i.name FROM stock_ledger l LEFT JOIN inventory_items i ON i.id = l.item_id WHERE l.store_id = ${id} ORDER BY l.id DESC LIMIT ${CARD_ROWS}`,
    shopSettings(),
  ]) as any[];
  const items = rows.map((r: any) => {
    const balance = r2(n(r.here)), cost = r2(n(r.cost)), at = Math.max(n(r.reorder_level), n(r.min_level));
    return { id: r.id, code: r.code, name: r.name, category: r.category, unit: r.unit, shelf: r.shelf, bin: r.bin, balance, cost, value: r2(balance * cost), low: !!r.active && at > 0 && n(r.total) <= at };
  }) as StoreCard["items"];
  const held = items.filter((i) => i.balance !== 0), groups = new Map<string | null, { category: string | null; items: number; value: number }>();
  for (const i of held) { const g = groups.get(i.category) ?? { category: i.category, items: 0, value: 0 }; g.items++; g.value = r2(g.value + i.value); groups.set(i.category, g); }
  return {
    id, code: s.code, name: s.name, type: s.type, costCentre: s.costCentre, storekeeperUserId: s.storekeeperUserId, storekeeper: s.storekeeperUserId ? ((await storage.listUsers()) as any[]).find((u) => u.id === s.storekeeperUserId)?.fullName ?? null : null, location: s.location, description: s.description, active: !!s.active, isShop: shop.storeId === id,
    summary: { items: held.length, value: r2(held.reduce((t, i) => t + i.value, 0)), low: items.filter((i) => i.low).length, noCost: held.filter((i) => i.cost <= 0).length, lastMovement: last.at == null ? null : Number(last.at) },
    byCategory: Array.from(groups.values()).sort((a, b) => b.value - a.value),
    recent: recent.map((r: any) => ({ type: r.transaction_type, in: r.direction === "in", entries: r.entries, value: r2(n(r.value)) })),
    items,
    movements: !mayRead(req, "inventory", "/api/inventory/stock-ledger") ? needs("Stock ledger", MODULE_LABELS.inventory)
      : { rows: moves.map((r: any) => ({ at: Number(r.created_at), item: r.name ?? "Deleted item", type: r.transaction_type, in: r.direction === "in", quantity: n(r.quantity), balance: n(r.balance_after), unitCost: n(r.unit_cost), by: r.created_by })) },
  };
}

export function registerStoreRoutes(app: Express) {
  app.get("/api/inventory/stores/:id/card", requireModule("inventory"), wrap(async (req, res) => { res.json(await storeCard(req, Number(req.params.id) || 0)); }));
  app.post("/api/inventory/stores", requireModule("inventory"), wrap(async (req, res) => { res.status(201).json(await saveStore(req, 0)); }));
  app.patch("/api/inventory/stores/:id", requireModule("inventory"), wrap(async (req, res) => { res.json(await saveStore(req, Number(req.params.id) || -1)); }));
}
