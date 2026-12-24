// Housekeeping: cleaning history, laundry and lost & found. Rooms to clean are in automations.ts.
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { sql } from "./storage";
import { requireModule } from "./auth";
import { hotelToday } from "./director";

const who = (req: Request) => (req as any).user?.fullName ?? (req as any).user?.username ?? "staff";
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date").refine((d) => d <= hotelToday(), "The date can't be in the future");
const qty = z.coerce.number().int("Enter a whole number").min(0, "Enter the number of pieces").max(100000);

const need = (max: number, msg: string) => z.string({ error: `${msg}. If you don't see that box, refresh the page.` }).trim().min(1, msg).max(max);

const laundrySchema = z.object({ items: z.string().trim().min(1, "Enter what was sent").max(300), sentQty: qty.refine((n) => n > 0, "Enter the number of pieces"), sentOn: day, sentBy: need(80, "Choose who sent it"), area: need(120, "Choose where it came from"), sentTo: text(120), note: text(300) });
const returnSchema = z.object({ returnedQty: qty, returnedOn: day, note: text(300) });
const lostSchema = z.object({ item: z.string().trim().min(1, "Enter the item").max(200), place: z.string().trim().min(1, "Enter where it was found").max(120), foundOn: day, foundBy: text(80), keptAt: text(120), guest: text(120), note: text(300) });
const closeSchema = z.object({ status: z.enum(["returned", "disposed", "error"]), givenTo: text(120), note: text(300) })
  .refine((v) => v.status !== "returned" || !!v.givenTo, "Enter who collected it");

export function registerHousekeepingRoutes(app: Express) {
  const H = requireModule("housekeeping");
  const h = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { await fn(req, res); } catch (e: any) {
      if (e instanceof z.ZodError) return res.status(400).json({ error: e.issues[0]?.message ?? "Check the details" });
      console.error("[housekeeping]", e); res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  };
  const id = (req: Request) => { const n = Number(req.params.id); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0; };

  app.get("/api/housekeeping/history", H, h(async (_req, res) => {
    res.json(await sql`SELECT c.id, coalesce(r.name, 'Removed room') AS room, c.marked_at::float8 AS "markedAt", c.ready_at::float8 AS "readyAt", c.ready_by AS "readyBy",
        c.cleaner, c.cleaner_role AS "cleanerRole", c.started_at::float8 AS "startedAt", c.finished_at::float8 AS "finishedAt", c.note
      FROM room_cleanings c LEFT JOIN rooms r ON r.id = c.room_id ORDER BY c.id DESC LIMIT 300`);
  }));

  app.get("/api/housekeeping/laundry", H, h(async (_req, res) => {
    res.json(await sql`SELECT id, items, sent_qty AS "sentQty", sent_on AS "sentOn", sent_to AS "sentTo", sent_by AS "sentBy", area, returned_qty AS "returnedQty", returned_on AS "returnedOn", note, status, created_by AS "createdBy", closed_by AS "closedBy"
      FROM laundry_batches WHERE status <> 'error' ORDER BY (status = 'out') DESC, id DESC LIMIT 300`);
  }));
  // Choices for the Send laundry form: names only.
  app.get("/api/housekeeping/laundry/options", H, h(async (req, res) => {
    const rooms = await sql`SELECT name FROM rooms ORDER BY name` as any[];
    const staff = await sql`SELECT id, name FROM staff WHERE status = 'active' ORDER BY (department = 'housekeeping') DESC, name` as any[];
    const names = (l: any[]) => Array.from(new Set(l.map((x) => String(x.name).trim()).filter(Boolean)));
    res.json({ rooms: names(rooms), staff: names(staff), me: staff.find((x) => x.id === (req as any).user?.staffId)?.name?.trim() ?? null });
  }));
  app.post("/api/housekeeping/laundry", H, h(async (req, res) => {
    const v = laundrySchema.parse(req.body);
    const [row] = await sql`INSERT INTO laundry_batches (items, sent_qty, sent_on, sent_by, area, sent_to, note, created_by, created_at) VALUES (${v.items}, ${v.sentQty}, ${v.sentOn}, ${v.sentBy}, ${v.area}, ${v.sentTo}, ${v.note}, ${who(req)}, ${Date.now()}) RETURNING id` as any[];
    res.status(201).json(row);
  }));
  app.post("/api/housekeeping/laundry/:id/return", H, h(async (req, res) => {
    const v = returnSchema.parse(req.body);
    const [b] = await sql`SELECT sent_qty, sent_on FROM laundry_batches WHERE id = ${id(req)} AND status = 'out'` as any[];
    if (!b) return res.status(409).json({ error: "This laundry has already been closed." });
    if (v.returnedQty > b.sent_qty) return res.status(400).json({ error: `Only ${b.sent_qty} pieces were sent.` });
    if (v.returnedOn < b.sent_on) return res.status(400).json({ error: "It can't come back before it was sent." });
    const done = await sql`UPDATE laundry_batches SET status = 'back', returned_qty = ${v.returnedQty}, returned_on = ${v.returnedOn}, note = coalesce(${v.note}, note), closed_by = ${who(req)} WHERE id = ${id(req)} AND status = 'out' RETURNING id` as any[];
    if (!done.length) return res.status(409).json({ error: "This laundry has already been closed." });
    res.json({ ok: true });
  }));
  app.post("/api/housekeeping/laundry/:id/remove", H, h(async (req, res) => {
    const done = await sql`UPDATE laundry_batches SET status = 'error', closed_by = ${who(req)} WHERE id = ${id(req)} AND status = 'out' RETURNING id` as any[];
    if (!done.length) return res.status(409).json({ error: "Only laundry that is still out can be removed." });
    res.json({ ok: true });
  }));

  app.get("/api/housekeeping/lost", H, h(async (_req, res) => {
    res.json(await sql`SELECT id, item, place, found_on AS "foundOn", found_by AS "foundBy", kept_at AS "keptAt", guest, note, status, closed_on AS "closedOn", given_to AS "givenTo", closed_by AS "closedBy"
      FROM lost_items WHERE status <> 'error' ORDER BY (status = 'kept') DESC, id DESC LIMIT 300`);
  }));
  app.post("/api/housekeeping/lost", H, h(async (req, res) => {
    const v = lostSchema.parse(req.body);
    const [row] = await sql`INSERT INTO lost_items (item, place, found_on, found_by, kept_at, guest, note, created_by, created_at) VALUES (${v.item}, ${v.place}, ${v.foundOn}, ${v.foundBy}, ${v.keptAt}, ${v.guest}, ${v.note}, ${who(req)}, ${Date.now()}) RETURNING id` as any[];
    res.status(201).json(row);
  }));
  app.post("/api/housekeeping/lost/:id/close", H, h(async (req, res) => {
    const v = closeSchema.parse(req.body);
    const done = await sql`UPDATE lost_items SET status = ${v.status}, given_to = ${v.givenTo}, note = coalesce(${v.note}, note), closed_on = ${hotelToday()}, closed_by = ${who(req)} WHERE id = ${id(req)} AND status = 'kept' RETURNING id` as any[];
    if (!done.length) return res.status(409).json({ error: "This item has already been closed." });
    res.json({ ok: true });
  }));
}
