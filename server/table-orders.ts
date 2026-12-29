// Orders from the table: a guest scans the table QR, picks from the menu and sends a request. Nothing reaches the kitchen or a bill until staff accept it.
import type { Express, Request } from "express";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { posCustomers } from "@shared/schema";
import { db, sql, storage } from "./storage";
import { requireModule } from "./auth";
import { getCurrentEnvironment, runWithEnvironment } from "./db-context";
import { hotelToday, notifyHolders } from "./director";
import { loadDishes, priceDish } from "./menu";
import { idOf } from "./payables";
import { getCustomer, sendRound } from "./pos";
import { pageSettings, savePageSettings, wholeNumber } from "./page-settings";
import { rateLimit } from "./public-booking";
import { ShopError, n, r2, str, who, wrap } from "./shop";
import type { GuestOrderState, TableOrder, TableOrderHome, TableOrderItem, TableOrderSettings } from "@shared/daily";

const P = "/api/table-orders", M = requireModule("bar-restaurant"), START: TableOrderSettings = { enabled: false, remindMinutes: 5, maxWaiting: 3 };
const settings = () => pageSettings("table_orders", START);
export const inTest = (req: Request, _res: unknown, next: () => void) => void (req.query.env === "test" ? runWithEnvironment("test", async () => next()) : next());
const tableOf = async (token: unknown) => { const t = String(token ?? "").toLowerCase(), [x] = /^[a-f0-9]{24}$/.test(t) ? await sql`SELECT id, name FROM tables WHERE pay_token = ${t} AND active = 1` as any[] : []; if (!x) throw new ShopError("This QR code is not valid. Please ask our staff.", 404); return x; };
const OFF = "Ordering from the table is closed at the moment. Please ask our staff.";

export function registerPublicTableOrderRoutes(app: Express) {
  app.get("/api/public/table-menu/:token", inTest, rateLimit(120, 15 * 60_000), wrap(async (req, res) => {
    const t = await tableOf(req.params.token), s = await settings();
    const dishes = s.enabled ? (await loadDishes()).filter((d) => d.active).sort((a, b) => b.category.localeCompare(a.category) || (a.section ?? "").localeCompare(b.section ?? "") || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)) : [];
    res.json({ enabled: s.enabled, table: t.name, dishes });
  }));
  app.post("/api/public/table-orders", inTest, rateLimit(120, 15 * 60_000), wrap(async (req, res) => {
    const b = req.body ?? {}, t = await tableOf(b.table), s = await settings(), guest = str(b.guestName, 60), round = str(b.roundId, 64);
    if (!s.enabled) throw new ShopError(OFF, 403);
    if (guest.length < 2) throw new ShopError("Enter your first name.");
    if (round.length < 8) throw new ShopError("Please refresh the page and try again.");
    const again = async () => (await sql`SELECT token FROM table_orders WHERE round_id = ${round}` as any[])[0];
    const before = await again(); if (before) return res.json(before);
    if (!Array.isArray(b.items) || !b.items.length || b.items.length > 30) throw new ShopError("Choose from 1 to 30 items.");
    const items: TableOrderItem[] = [];
    for (const it of b.items) {
      const quantity = wholeNumber(it?.quantity, 1, 20); if (quantity === null) throw new ShopError("Choose from 1 to 20 of each item.");
      const choices = (Array.isArray(it.choices) ? it.choices : []).slice(0, 15).map((c: any) => ({ groupId: Number(c?.groupId), optionIds: (Array.isArray(c?.optionIds) ? c.optionIds : []).slice(0, 20).map(Number) }));
      const p = await priceDish(Number(it.menuItemId) || 0, choices);
      items.push({ menuItemId: p.dish.id, quantity, choices, notes: str(it.notes, 200) || null, name: p.itemName, price: p.price });
    }
    const token = randomBytes(12).toString("hex"), total = r2(items.reduce((x, i) => x + i.price * i.quantity, 0));
    const saved = await sql.begin(async (tx) => {
      await tx`SELECT id FROM tables WHERE id = ${t.id} FOR UPDATE`;
      const [{ c }] = await tx`SELECT COUNT(*)::int AS c FROM table_orders WHERE table_id = ${t.id} AND status IN ('waiting', 'taking')`;
      if (c >= s.maxWaiting) throw new ShopError("Your table already has orders waiting. Our staff will be with you shortly.", 409);
      await tx`INSERT INTO table_orders (token, round_id, table_id, table_name, guest_name, items, total, created_at) VALUES (${token}, ${round}, ${t.id}, ${t.name}, ${guest}, ${JSON.stringify(items)}::text::jsonb, ${total}, ${Date.now()})`;
      return { token };
    }).catch(async (e: any) => { const x = e?.code === "23505" ? await again() : null; if (x) return x; throw e; });
    void notifyHolders("FNB022", { category: "table_order", title: `Order from ${t.name}`, body: `${guest}: ${items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}`.slice(0, 300), linkPath: "/table-orders" });
    res.status(201).json(saved);
  }));
  app.get("/api/public/table-orders/:token", inTest, rateLimit(400, 15 * 60_000), wrap(async (req, res) => {
    const [o] = await sql`SELECT o.*, c.pay_token FROM table_orders o LEFT JOIN pos_customers c ON c.id = o.customer_id WHERE o.token = ${String(req.params.token)}` as any[];
    if (!o) throw new ShopError("Order not found", 404);
    const out: GuestOrderState = { status: o.status, table: o.table_name, guest: o.guest_name, items: o.items.map((i: TableOrderItem) => ({ name: i.name, quantity: i.quantity, price: i.price, notes: i.notes })), total: n(o.total), reason: o.reason, billToken: o.status === "accepted" && getCurrentEnvironment() === "live" ? o.pay_token : null };
    res.json(out);
  }));
}

/** Reminds staff of an order nobody has answered; after two hours it lapses and the guest is told to ask. */
export async function waitingTableOrders(claim: (rule: string, ref: string, status: string, detail: string) => Promise<boolean>): Promise<number> {
  const s = await settings(); let told = 0;
  await sql`UPDATE table_orders SET status = 'missed', decided_at = ${Date.now()} WHERE status = 'waiting' AND created_at < ${Date.now() - 2 * 3600e3}`;
  await sql`UPDATE table_orders SET status = 'waiting' WHERE status = 'taking' AND customer_id IS NULL AND decided_at < ${Date.now() - 2 * 60_000}`;
  for (const o of await sql`SELECT * FROM table_orders WHERE status = 'waiting' AND created_at < ${Date.now() - s.remindMinutes * 60_000}` as any[]) if (await claim("table-order", String(o.id), "alerted", o.table_name)) { told++; await notifyHolders("FNB021", { category: "table_order", title: `${o.table_name} is still waiting`, body: `${o.guest_name} ordered more than ${s.remindMinutes} minutes ago.`, linkPath: "/table-orders" }); }
  return told;
}

export function registerTableOrderRoutes(app: Express) {
  app.get(P, M, wrap(async (_req, res) => {
    const day = Date.parse(`${hotelToday()}T00:00:00+03:00`);
    const [s, rows, bills, tables] = await Promise.all([settings(), sql`SELECT * FROM table_orders WHERE status IN ('waiting', 'taking') OR created_at >= ${day} ORDER BY (status IN ('waiting', 'taking')) DESC, CASE WHEN status IN ('waiting', 'taking') THEN id END, id DESC LIMIT 300`,
      sql`SELECT id, customer_no, name, table_id FROM pos_customers WHERE status = 'open' ORDER BY id DESC`, sql`SELECT id, name, pay_token FROM tables WHERE active = 1 AND pay_token IS NOT NULL ORDER BY name`]) as any[];
    const out: TableOrderHome = { settings: s, tables: tables.map((t: any) => ({ id: t.id, name: t.name, token: t.pay_token })), orders: rows.map((o: any): TableOrder => ({ id: o.id, tableId: o.table_id, table: o.table_name, guest: o.guest_name, items: o.items, total: n(o.total), status: o.status, reason: o.reason, orderNos: o.order_nos, by: o.decided_by, at: Number(o.created_at), decidedAt: o.decided_at ? Number(o.decided_at) : null,
      bills: bills.filter((b: any) => b.table_id === o.table_id).map((b: any) => ({ id: b.id, number: b.customer_no, name: b.name })) })) };
    res.json(out);
  }));
  const claimOrder = async (req: Request) => {
    const [o] = await sql`UPDATE table_orders SET status = 'taking', decided_at = ${Date.now()}, decided_by = ${who(req)} WHERE id = ${idOf(req)} AND status = 'waiting' RETURNING *` as any[];
    if (!o) throw new ShopError("Someone has already answered this order.", 409); return o;
  };
  app.post(`${P}/:id/accept`, M, wrap(async (req, res) => {
    const o = await claimOrder(req); let opened: number | null = null;
    try {
      let c = req.body?.customerId ? await getCustomer(Number(req.body.customerId)) : undefined;
      if (req.body?.customerId && (!c || c.status !== "open" || c.tableId !== o.table_id)) throw new ShopError("That bill is closed or moved to another table. Choose again.", 409);
      if (!c) {
        const [x] = await db.insert(posCustomers).values({ customerNo: await storage.getNextSequenceNumber("pos_customer"), name: o.guest_name, tableId: o.table_id, tableName: o.table_name, status: "open", createdBy: who(req), createdAt: Date.now(), payToken: randomBytes(12).toString("hex") } as any).returning();
        c = x; opened = x.id;
      }
      const sent = await sendRound(c!, { servedByStaffId: Number(req.body?.servedByStaffId), items: o.items }, who(req));
      const price = r2(sent.reduce((a, x) => a + x.total, 0)), nos = sent.map((x) => x.orderNo).join(", ");
      await sql`UPDATE table_orders SET status = 'accepted', customer_id = ${c!.id}, order_nos = ${nos}, total = ${price} WHERE id = ${o.id}`;
      res.json({ customerId: c!.id, orders: sent });
    } catch (e) {
      if (opened) await db.delete(posCustomers).where(eq(posCustomers.id, opened));
      await sql`UPDATE table_orders SET status = 'waiting', decided_by = NULL, decided_at = NULL WHERE id = ${o.id} AND status = 'taking'`;
      throw e;
    }
  }));
  app.post(`${P}/:id/refuse`, M, wrap(async (req, res) => {
    const reason = str(req.body?.reason, 200); if (reason.length < 3) throw new ShopError("Write the reason. The guest will see it.");
    const o = await claimOrder(req); await sql`UPDATE table_orders SET status = 'refused', reason = ${reason} WHERE id = ${o.id}`; res.json({ ok: true });
  }));
  app.put(`${P}/settings`, M, wrap(async (req, res) => {
    const remindMinutes = wholeNumber(req.body?.remindMinutes, 1, 120), maxWaiting = wholeNumber(req.body?.maxWaiting, 1, 20);
    if (remindMinutes === null || maxWaiting === null) throw new ShopError("Enter whole numbers.");
    await savePageSettings("table_orders", { enabled: req.body?.enabled === true, remindMinutes, maxWaiting }); res.json({ ok: true });
  }));
}
