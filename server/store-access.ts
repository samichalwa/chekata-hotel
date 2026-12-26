// Which stores a user may work with. Set per user in Users & access (users.store_access).
// Empty (null) = every store, which is what everyone had before this right existed. Administrators always have every store.
import type { Express, NextFunction, Request, Response } from "express";
import { sql, storage } from "./storage";
import { shopSettings } from "./shop";
import { parseStoreAccess, storeAllowed } from "@shared/store-access";

const userOf = (req: Request) => (req as any).user;
export const canUseStore = (req: Request, storeId: unknown) => storeAllowed(userOf(req), Number(storeId));
export const inMyStores = <T extends { storeId: number | null }>(req: Request, rows: T[]) => rows.filter((r) => r.storeId == null || canUseStore(req, r.storeId));

/** Checks what an administrator sends: null for every store, or a list of stores that exist. */
export async function readStoreAccess(v: unknown): Promise<string | null> {
  if (v === null) return null;
  if (!Array.isArray(v)) throw new Error("Choose the stores this user may use.");
  const known = new Set((await storage.listStores()).map((s) => s.id));
  return JSON.stringify(Array.from(new Set(v.map(Number))).filter((id) => known.has(id)));
}

export async function storeRefusal(storeId: unknown) {
  const s = await storage.getStore(Number(storeId) || 0);
  return `You don't have access to ${s ? `the store "${s.name}"` : "that store"}. Ask an administrator to tick it under Store access in Users & access.`;
}

type Find = (req: Request) => unknown | Promise<unknown>;
/** Refuses when the store found for this request is not one of the user's. No store found: the route itself answers. */
const guard = (...find: Find[]) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (parseStoreAccess(userOf(req)) === null) return next();
    for (const f of find) {
      const id = Number(await f(req)) || 0;
      if (id && !canUseStore(req, id)) return void res.status(403).json({ error: await storeRefusal(id) });
    }
    next();
  } catch (e) { next(e); }
};

/** Mounted straight after sign-in is checked, before the routes themselves. */
export function registerStoreAccess(app: Express) {
  const sent: Find = (req) => req.body?.storeId;
  const requisition: Find = async (req) => (await storage.getInternalRequisition(Number(req.params.id) || 0))?.storeId;
  const shopStore: Find = async () => (await shopSettings()).storeId;

  app.all("/api/inventory/stores/:id", guard((req) => req.params.id));
  app.get("/api/inventory/stores/:id/card", guard((req) => req.params.id));
  app.post("/api/inventory/stores", (req, res, next) => parseStoreAccess(userOf(req)) === null ? next()
    : void res.status(403).json({ error: "Only a user with access to all stores can add a store. Ask an administrator to turn on All stores under Store access in Users & access." }));
  app.get("/api/inventory/stock-take/:file", guard((req) => req.query.store));
  app.get("/api/inventory/stock-ledger", guard((req) => req.query.storeId));
  app.post("/api/inventory/stock-adjustments", guard(sent));
  app.post("/api/purchasing/orders/:id/receive", guard(sent));
  const ret: Find = async (req) => (await sql`SELECT store_id FROM supplier_returns WHERE id = ${Number(req.params.id) || 0}`)[0]?.store_id;
  app.all("/api/purchasing/returns/:id", guard(ret));
  app.all("/api/purchasing/returns/:id/:action", guard(ret));
  app.all("/api/purchasing/goods-receipts/:id/:action", guard(async (req) => (await sql`SELECT store_id FROM goods_receipts WHERE id = ${Number(req.params.id) || 0}`)[0]?.store_id));
  app.post("/api/internal-requisitions", guard(sent));
  app.all("/api/internal-requisitions/:id", guard(requisition, sent));
  app.all("/api/internal-requisitions/:id/:action", guard(requisition));
  const slip: Find = async (req) => (await sql`SELECT store_id FROM picking_slips WHERE id = ${Number(req.params.id) || 0}`)[0]?.store_id;
  app.all("/api/picking-slips/:id", guard(slip));
  app.all("/api/picking-slips/:id/:action", guard(slip));
  app.post("/api/internal-requisition-lines/:lineId/return", guard(async (req) =>
    (await sql`SELECT r.store_id FROM internal_requisition_lines l JOIN internal_requisitions r ON r.id = l.requisition_id WHERE l.id = ${Number(req.params.lineId) || 0}`)[0]?.store_id));

  // The Hotel Shop belongs to the store it sells from.
  app.get("/api/shop/store-access", async (req, res, next) => {
    try { const id = (await shopSettings()).storeId; res.json(!id || canUseStore(req, id) ? { allowed: true } : { allowed: false, message: await storeRefusal(id) }); } catch (e) { next(e); }
  });
  app.use("/api/shop", guard(shopStore));
  app.put("/api/shop/settings", guard(sent));
}
