// Room cleaning: To clean, Cleaning, To check, Ready. Jobs come from a check-out, the daily clean, a guest request or a full clean asked for by staff.
// A vacant room stays To clean until it passes, so it can't be given to a guest. An occupied room keeps its status.
import { laundryTitle } from "./housekeeping";
import type { Express, Request, Response } from "express";
import { randomBytes } from "crypto";
import { z } from "zod";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { may, withAccess } from "./access-store";
import { availableStock } from "./available";
import { buildOriginFromRequest, notifyApproversOfSubmission } from "./approvals";
import { getAutomationSettings } from "./automations";
import { hotelToday, notifyModuleUsers, notifyUserIds, officeAlert } from "./director";
import { ShopError } from "./shop";
import { sendSms } from "./sms";
import { MAINTENANCE_CATEGORIES, type AccommodationBooking } from "@shared/schema";
import { CLEAN_KIND, cleaningSetupSchema, cleaningSetupShape, linesFor, type AutomationSettings, type CleanKind, type CleanResult, type CleaningSetup } from "@shared/automations";

const OPEN = ["to_clean", "cleaning", "to_check"];
/** Cleans of a vacant room: these hold the room back until they pass. */
const FULL = ["checkout", "vacant"];
const me = (req: Request) => (req as any).user;
const who = (req: Request): string => me(req)?.fullName ?? me(req)?.username ?? "staff";
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const nights = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400_000);
const hhmm = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
const dayOf = (ms: number) => hotelToday(new Date(ms));

/** Why a room can't take a guest today, or null when it can. */
export async function roomNotReady(roomId: number): Promise<string | null> {
  const room = await storage.getRoom(roomId);
  if (room?.status !== "to_clean") return null;
  const [job] = await sql`SELECT stage FROM room_cleanings WHERE room_id = ${roomId} AND stage IN ${sql(OPEN)}` as any[];
  return job?.stage === "to_check" ? `${room.name} has been cleaned but not checked yet. It must be passed in Housekeeping first.` : `${room.name} is waiting to be cleaned. It must be cleaned and passed in Housekeeping first.`;
}

/** The room needs a full clean before the next guest. Any daily clean or request still open is closed, keeping the cleaner it was given to. */
async function openFullClean(roomId: number, bookingId: number | null, kind: "checkout" | "vacant", by: string | null) {
  await sql.begin(async (tx: any) => {
    await tx`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
    await tx`UPDATE rooms SET status = 'to_clean' WHERE id = ${roomId}`;
    const [open] = await tx`SELECT id, kind, assigned_id, assigned FROM room_cleanings WHERE room_id = ${roomId} AND stage IN ${tx(OPEN)}`;
    if (open && FULL.includes(open.kind)) return;
    if (open) await tx`UPDATE room_cleanings SET stage = 'cancelled', note = concat_ws('. ', note, 'The room needs a full clean instead') WHERE id = ${open.id}`;
    await tx`INSERT INTO room_cleanings (room_id, booking_id, marked_at, kind, stage, day, requested_by, assigned_id, assigned, linen_due)
      VALUES (${roomId}, ${bookingId}, ${Date.now()}, ${kind}, 'to_clean', ${hotelToday()}, ${by}, ${open?.assigned_id ?? null}, ${open?.assigned ?? null}, 1)`;
  });
}

/** Runs on every check-out. Returns the room's new status when housekeeping is on, otherwise null. Never fails the check-out. */
export async function afterCheckOut(b: AccommodationBooking): Promise<string | null> {
  try {
    const a = await getAutomationSettings();
    if (a.thanksOn) {
      await sql`INSERT INTO automation_log (rule, ref, status, detail, created_at) VALUES ('checked_out', ${String(b.id)}, 'done', NULL, ${Date.now()})
        ON CONFLICT (rule, ref) DO UPDATE SET created_at = EXCLUDED.created_at`;
    }
    if (!a.housekeepingOn) return null;
    const room = await storage.getRoom(b.roomId);
    if (!room) return null;
    const outOfUse = room.status === "maintenance";
    await openFullClean(room.id, b.id, "checkout", null);
    // A room out of use keeps that status. Its clean is waiting for when it is fixed.
    if (outOfUse) { await sql`UPDATE rooms SET status = 'maintenance' WHERE id = ${room.id}`; return room.status; }
    void alertCleaners(a, room.id, `${room.name} needs cleaning`, "The guest has checked out.");
    return "to_clean";
  } catch (e: any) { console.error("[cleaning] after check-out:", e?.message ?? e); return null; }
}

const arrivesToday = async (roomId: number) => (await sql`SELECT 1 FROM accommodation_bookings WHERE room_id = ${roomId} AND check_in = ${hotelToday()} AND status IN ('confirmed','pending_payment') LIMIT 1` as any[]).length > 0;

async function alertCleaners(a: AutomationSettings, roomId: number | null, title: string, body: string, except?: number) {
  try {
    if (roomId && await arrivesToday(roomId)) body = `${body} A guest arrives in this room today.`;
    await notifyModuleUsers("housekeeping", { category: "housekeeping", title, body, linkPath: "/housekeeping" }, except);
    const settings = await storage.getSettings();
    for (const to of a.housekeepingPhones.split(/[,;\s]+/).filter(Boolean)) await sendSms({ settings, to, message: `${title}. ${body}`, source: "Housekeeping" });
  } catch (e: any) { console.error("[cleaning] alert:", e?.message ?? e); }
}

/** People who may pass a room, except the one who cleaned it. */
async function checkers(except: number | null) {
  const users = await withAccess((await storage.listUsers()).filter((u: any) => u.active) as any[]);
  return users.filter((u) => u.id !== except && may(u, "HSK008")).map((u) => u.id);
}

/** Once a morning: a clean for every room whose guest is staying on. Yesterday's that nobody started are marked missed. */
export async function runDailyCleans(a: AutomationSettings, today: string, claim: (rule: string, ref: string, status?: string, detail?: string | null) => Promise<boolean>): Promise<number> {
  await sql`UPDATE room_cleanings SET stage = 'missed' WHERE kind = 'daily' AND stage = 'to_clean' AND day < ${today}`;
  const rooms = await sql`SELECT r.id, r.name, b.id AS booking_id, b.check_in FROM rooms r JOIN accommodation_bookings b ON b.room_id = r.id AND b.status = 'checked_in'
    WHERE b.check_in < ${today} AND b.check_out > ${today} ORDER BY r.name` as any[];
  const made: string[] = [];
  for (const r of rooms) {
    const [open] = await sql`SELECT id, kind, stage FROM room_cleanings WHERE room_id = ${r.id} AND stage IN ${sql(OPEN)}` as any[];
    if (open?.kind === "request" && open.stage !== "to_clean") continue; // someone is in the room now; the clean is added at the next round
    if (!(await claim("daily_clean", `${today}:${r.id}`, "done", r.name))) continue;
    const [last] = await sql`SELECT finished_at::float8 AS at FROM room_cleanings WHERE room_id = ${r.id} AND booking_id = ${r.booking_id} AND kind = 'daily' AND linen_changed = 1 AND finished_at IS NOT NULL ORDER BY id DESC LIMIT 1` as any[];
    const since = last ? dayOf(Number(last.at)) : r.check_in;
    const linen = nights(since, today) >= a.hkLinenNights ? 1 : 0;
    // One visit for both: a request still waiting becomes part of today's clean.
    const row = open
      ? await sql`UPDATE room_cleanings SET kind = 'daily', day = ${today}, linen_due = greatest(linen_due, ${linen}::int) WHERE id = ${open.id} AND stage = 'to_clean' RETURNING id` as any[]
      : await sql`INSERT INTO room_cleanings (room_id, booking_id, marked_at, kind, stage, day, linen_due) SELECT ${r.id}, ${r.booking_id}, ${Date.now()}, 'daily', 'to_clean', ${today}, ${linen}
      WHERE NOT EXISTS (SELECT 1 FROM room_cleanings WHERE room_id = ${r.id} AND stage IN ${sql(OPEN)}) RETURNING id` as any[];
    if (row.length) made.push(r.name);
  }
  if (made.length) await alertCleaners(a, null, `${plural(made.length, "room")} for the daily clean`, made.join(", "));
  return made.length;
}

/** Changing a room's status by hand can't skip a clean. Returns the status to save, or throws. */
export async function roomStatusChange(roomId: number, to: string, by: string): Promise<string> {
  const room = await storage.getRoom(roomId);
  if (!room || room.status === to) return to;
  if (to === "to_clean") { await openFullClean(roomId, null, "vacant", by); return to; }
  const [job] = await sql`SELECT id FROM room_cleanings WHERE room_id = ${roomId} AND kind IN ${sql(FULL)} AND stage IN ${sql(OPEN)}` as any[];
  if (!job) return to;
  if (to === "maintenance") return to;
  if (to === "available") {
    if (room.status === "maintenance") return "to_clean";
    throw new ShopError(`${await roomNotReady(roomId) ?? `${room.name} must be cleaned and passed in Housekeeping first.`}`, 409);
  }
  // Occupied again: only when a check-out was undone.
  const [guest] = await sql`SELECT 1 FROM accommodation_bookings WHERE room_id = ${roomId} AND status = 'checked_in' LIMIT 1` as any[];
  if (!guest) throw new ShopError(await roomNotReady(roomId) ?? `${room.name} must be cleaned and passed in Housekeeping first.`, 409);
  await sql`UPDATE room_cleanings SET stage = 'cancelled', note = concat_ws('. ', note, 'The guest is still in the room') WHERE id = ${job.id}`;
  return to;
}

/** Housekeeping switched off: rooms it was holding are released. */
export async function releaseRooms() {
  await sql`UPDATE rooms SET status = 'available' WHERE status = 'to_clean'`;
  await sql`UPDATE room_cleanings SET stage = 'cancelled', note = concat_ws('. ', note, 'Housekeeping was switched off') WHERE stage IN ${sql(OPEN)}`;
}

/** Raises an internal requisition for what came out of the store: toiletries used, and linen that needs replacing. One for each item category, as the approval rules need. */
async function requestStock(jobId: number, room: string, want: { itemId: number; qty: number; note: string }[], a: CleaningSetup, by: string, origin: string): Promise<string | null> {
  if (!want.length) return null;
  if (!a.hkStoreId || !a.hkExpenseAccountId) return "No requisition was raised. Choose the store and the expense account in Housekeeping, Setup.";
  const items = new Map((await sql`SELECT id, name, lower(trim(coalesce(category, ''))) AS category FROM inventory_items WHERE id IN ${sql(want.map((w) => w.itemId))}` as any[]).map((i) => [i.id, i]));
  const groups = new Map<string, typeof want>();
  for (const w of want) if (items.has(w.itemId)) { const k = items.get(w.itemId).category; groups.set(k, [...(groups.get(k) ?? []), w]); }
  const notes: string[] = [];
  for (const list of Array.from(groups.values())) {
    const purpose = `${room}: ${list.map((w) => `${items.get(w.itemId).name} ${w.qty}`).join(", ")}`;
    const ir = await storage.createInternalRequisition({ requestedBy: by, department: "Housekeeping", storeId: a.hkStoreId, type: "permanent", expenseAccountId: a.hkExpenseAccountId, purpose, createdAt: Date.now(), status: "draft" } as any,
      list.map((w) => ({ itemId: w.itemId, quantityRequested: w.qty, notes: w.note })) as any);
    await sql`UPDATE internal_requisitions SET cleaning_id = ${jobId} WHERE id = ${ir.id}`;
    try {
      const sent = await storage.submitInternalRequisition(ir.id);
      notes.push(`${ir.irNumber} sent for approval`);
      void notifyApproversOfSubmission({ storage, settings: await storage.getSettings(), origin }, { doc: sent!, docType: "Internal Requisition", docNumber: ir.irNumber, requestedBy: by, purpose, linkPath: "/internal-requisitions" })
        .catch((e: any) => console.error("[cleaning] requisition notice:", e?.message ?? e));
    } catch (e: any) {
      notes.push(`${ir.irNumber} is a draft`);
      void officeAlert("internal-requisitions", { category: "stock", title: `${ir.irNumber} needs submitting`, body: `${purpose}. ${e?.message ?? ""}`, linkPath: "/internal-requisitions" }, { base: origin });
    }
  }
  return notes.join(". ") || null;
}

const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const person = z.object({ cleanerId: z.number().int().positive().nullish(), name: text(80) });
const finishSchema = person.extend({
  note: text(300), found: text(200), outOfUse: z.boolean().default(false),
  lines: z.array(z.object({ id: z.string().max(40), done: z.boolean().optional(), note: text(200), used: z.number().int("Enter whole pieces").min(0).max(50).default(0), replace: z.number().int("Enter whole pieces").min(0).max(50).default(0), replaceWhy: text(120) })).max(80),
});
const why = (msg: string) => z.object({ reason: z.string({ error: msg }).trim().min(3, msg).max(300) });

export function registerCleaningRoutes(app: Express) {
  const H = requireModule("housekeeping");
  const h = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { await fn(req, res); } catch (e: any) {
      if (e instanceof z.ZodError) return res.status(400).json({ error: e.issues[0]?.message ?? "Check the details" });
      if (e instanceof ShopError) return res.status(e.status).json({ error: e.message });
      console.error("[cleaning]", e); res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  };
  const job = async (req: Request, ...stages: string[]) => {
    const n = Number(req.params.id);
    const [c] = Number.isInteger(n) && n > 0 && n < 2 ** 31 ? await sql`SELECT c.*, r.name AS room, r.status AS room_status FROM room_cleanings c JOIN rooms r ON r.id = c.room_id WHERE c.id = ${n}` as any[] : [];
    if (!c) throw new ShopError("Cleaning not found.", 404);
    if (!stages.includes(c.stage)) throw new ShopError("Someone else has just updated this room. Refresh the page.", 409);
    return c;
  };
  const cleaner = async (req: Request, v: { cleanerId?: number | null; name: string | null }, c?: any) => {
    const id = v.cleanerId ?? (v.name ? null : c?.cleaner_id ?? c?.assigned_id ?? me(req)?.staffId);
    const [p] = id ? await sql`SELECT id, name, role FROM staff WHERE id = ${id} AND status = 'active'` as any[] : [];
    if (v.cleanerId && !p) throw new ShopError("This cleaner is no longer on the staff list. Choose another.");
    const name = p?.name ?? v.name ?? c?.cleaner;
    if (!name) throw new ShopError("Choose who is cleaning the room.");
    return { id: p?.id ?? null, name: String(name), role: p?.role ?? null };
  };
  /** The one who cleaned or recorded a room can't pass it. */
  const own = (req: Request, c: any) => c.submitted_by_id === me(req)?.id || (!!c.cleaner_id && c.cleaner_id === me(req)?.staffId) || same(c.cleaner, me(req)?.fullName);
  const moved = (rows: any[]) => { if (!rows.length) throw new ShopError("Someone else has just updated this room. Refresh the page.", 409); };

  // Room names and cleaning steps only: no guest or money details.
  app.get("/api/housekeeping", H, h(async (req, res) => {
    const a = await getAutomationSettings(), today = hotelToday(), s = await storage.getSettings() as any;
    const rooms = await sql`SELECT r.id, r.name, r.status,
        (SELECT min(b.check_in) FROM accommodation_bookings b WHERE b.room_id = r.id AND b.check_in >= ${today} AND b.status IN ('confirmed','pending_payment')) AS "nextArrival",
        EXISTS (SELECT 1 FROM accommodation_bookings b WHERE b.room_id = r.id AND b.check_out = ${today} AND b.status = 'checked_in') AS "leavingToday",
        d.finished_at::float8 AS "finishedAt", d.cleaner, d.checked_by AS "checkedBy", d.checked_at::float8 AS "checkedAt",
        (SELECT max(finished_at)::float8 FROM room_cleanings WHERE room_id = r.id AND stage = 'passed' AND linen_changed = 1) AS "linenAt"
      FROM rooms r LEFT JOIN LATERAL (SELECT * FROM room_cleanings WHERE room_id = r.id AND stage = 'passed' AND kind <> 'request' ORDER BY id DESC LIMIT 1) d ON true ORDER BY r.name` as any[];
    const jobs = await sql`SELECT id, room_id AS "roomId", kind, stage, marked_at::float8 AS "markedAt", started_at::float8 AS "startedAt", finished_at::float8 AS "finishedAt", cleaner, cleaner_id AS "cleanerId", assigned, assigned_id AS "assignedId",
        request, requested_by AS "requestedBy", linen_due = 1 AS "linenDue", checklist, submitted_by AS "submittedBy", submitted_by_id, returned, return_reason AS "returnReason", stock_note AS "stockNote", note
      FROM room_cleanings WHERE stage IN ${sql(OPEN)} ORDER BY id` as any[];
    // Names and job titles only; housekeeping staff first.
    const cleaners = await sql`SELECT id, name, role FROM staff WHERE status = 'active' ORDER BY (department = 'housekeeping') DESC, name`;
    const linked = a.hkChecklist.some((i) => i.itemId) && a.hkStoreId;
    const stock = linked ? (await availableStock()).filter((x) => x.storeId === a.hkStoreId).map((x) => ({ itemId: x.itemId, available: x.available })) : [];
    res.json({
      on: a.housekeepingOn, checkOn: a.hkCheckOn, checkIn: s.publicRoomCheckInTime, checklist: a.hkChecklist, stock, rooms, cleaners,
      jobs: jobs.map(({ submitted_by_id, checklist, ...j }) => ({ ...j, lines: checklist ? JSON.parse(checklist) : [], mine: own(req, { ...j, submitted_by_id, cleaner_id: j.cleanerId }) })),
    });
  }));

  // Asked for by the front desk or housekeeping: a clean, or something for the guest. One request can cover several rooms.
  const ask = async (req: Request, roomId: number, what: "clean" | "other", note: string | null): Promise<{ id: number; name: string }> => {
    const room = await storage.getRoom(roomId);
    if (!room) throw new ShopError("Choose the room.");
    if (room.status === "maintenance") throw new ShopError(`${room.name} is under maintenance.`, 409);
    const [open] = await sql`SELECT id, stage, kind FROM room_cleanings WHERE room_id = ${room.id} AND stage IN ${sql(OPEN)}` as any[];
    if (open?.stage === "to_check") throw new ShopError(`${room.name} is waiting to be checked. Pass it or send it back first.`, 409);
    if (room.status !== "occupied") {
      if (what === "other") throw new ShopError(`No guest is staying in ${room.name}. Ask for a clean instead.`, 409);
      if (open) throw new ShopError(`${room.name} is already waiting to be cleaned.`, 409);
      await openFullClean(room.id, null, "vacant", who(req));
      if (note) await sql`UPDATE room_cleanings SET request = ${note} WHERE room_id = ${room.id} AND stage = 'to_clean'`;
    } else if (open) {
      // One visit for both: the request is added to the clean already waiting. A guest asking for a clean turns a small request into one.
      if (what === "clean" && !note && open.kind !== "request") throw new ShopError(`${room.name} is already waiting to be cleaned.`, 409);
      await sql`UPDATE room_cleanings SET request = concat_ws('. ', request, ${note}::text), requested_by = ${who(req)}, kind = CASE WHEN kind = 'request' AND ${what} = 'clean' THEN 'daily' ELSE kind END WHERE id = ${open.id}`;
    } else {
      const [b] = await sql`SELECT id FROM accommodation_bookings WHERE room_id = ${room.id} AND status = 'checked_in' ORDER BY id DESC LIMIT 1` as any[];
      await sql`INSERT INTO room_cleanings (room_id, booking_id, marked_at, kind, stage, day, request, requested_by) VALUES (${room.id}, ${b?.id ?? null}, ${Date.now()}, ${what === "clean" ? "daily" : "request"}, 'to_clean', ${hotelToday()}, ${note}, ${who(req)})`;
    }
    return { id: room.id, name: room.name };
  };
  app.post("/api/housekeeping/request", H, h(async (req, res) => {
    const one = z.number({ error: "Choose the room" }).int().positive("Choose the room");
    const v = z.object({ roomId: one.optional(), roomIds: z.array(one).max(200).optional(), what: z.enum(["clean", "other"], { error: "Choose what is needed" }), text: text(200) }).parse(req.body);
    const ids = Array.from(new Set(v.roomIds ?? (v.roomId ? [v.roomId] : [])));
    if (!ids.length) throw new ShopError("Choose the room.");
    if (v.what === "other" && !v.text) throw new ShopError("Enter what the guest needs.");
    const done: { id: number; name: string }[] = [], problems: string[] = []; let code = 409;
    for (const id of ids) {
      try { done.push(await ask(req, id, v.what, v.text ?? null)); }
      catch (e) { if (!(e instanceof ShopError)) { if (!done.length) throw e; console.error("[cleaning] request:", e); problems.push("One room could not be saved. Try it again."); continue; } problems.push(e.message); code = e.status; }
    }
    if (!done.length) throw new ShopError(problems.join(" "), code);
    const a = await getAutomationSettings(), note = v.text ? `${v.text}.` : `Asked for by ${who(req)}.`;
    if (done.length === 1) void alertCleaners(a, done[0].id, v.what === "clean" ? `${done[0].name} needs cleaning` : `${done[0].name}: guest request`, note, me(req)?.id);
    else {
      const today = []; for (const r of done) if (await arrivesToday(r.id)) today.push(r.name);
      void alertCleaners(a, null, v.what === "clean" ? `${done.length} rooms need cleaning` : `Guest request for ${done.length} rooms`, `${done.map((r) => r.name).join(", ")}. ${note}${today.length ? ` Guests arrive today in ${today.join(", ")}.` : ""}`, me(req)?.id);
    }
    res.status(201).json({ ok: true, sent: done.length, problems });
  }));

  app.post("/api/housekeeping/jobs/:id/assign", H, h(async (req, res) => {
    const c = await job(req, "to_clean"), v = z.object({ cleanerId: z.number().int().positive().nullable() }).parse(req.body);
    const p = v.cleanerId ? await cleaner(req, { cleanerId: v.cleanerId, name: null }) : null;
    moved(await sql`UPDATE room_cleanings SET assigned_id = ${p?.id ?? null}, assigned = ${p?.name ?? null} WHERE id = ${c.id} AND stage = 'to_clean' RETURNING id` as any[]);
    if (p) {
      const users = (await storage.listUsers()).filter((u: any) => u.active && u.staffId === p.id && u.id !== me(req)?.id);
      void notifyUserIds(users.map((u: any) => u.id), { category: "housekeeping", title: `${c.room} is yours to clean`, body: CLEAN_KIND[c.kind as CleanKind], linkPath: "/housekeeping" });
    }
    res.json({ ok: true });
  }));

  app.post("/api/housekeeping/jobs/:id/start", H, h(async (req, res) => {
    const c = await job(req, "to_clean"), p = await cleaner(req, person.parse(req.body), c), now = Date.now();
    moved(await sql`UPDATE room_cleanings SET stage = 'cleaning', started_at = coalesce(started_at, ${now}), cleaner_id = ${p.id}, cleaner = ${p.name}, cleaner_role = ${p.role} WHERE id = ${c.id} AND stage = 'to_clean' RETURNING id` as any[]);
    res.json({ ok: true });
  }));

  app.post("/api/housekeeping/jobs/:id/finish", H, h(async (req, res) => {
    const c = await job(req, "cleaning"), v = finishSchema.parse(req.body), a = await getAutomationSettings(), p = await cleaner(req, v, c), now = Date.now();
    const kind = c.kind as CleanKind, before = new Map((c.checklist ? JSON.parse(c.checklist) as CleanResult[] : []).map((l) => [l.id, l])), sent = new Map(v.lines.map((l) => [l.id, l]));
    const want: { itemId: number; qty: number; note: string }[] = [], results: CleanResult[] = [];
    for (const i of linesFor(a.hkChecklist, kind, !!c.linen_due)) {
      const l = sent.get(i.id), old = before.get(i.id);
      if (kind !== "request" && l?.done === undefined) throw new ShopError(`Mark ${i.name} Done or Not done.`);
      if (kind !== "request" && !l!.done && !l!.note) throw new ShopError(`Give the reason ${i.name} was not done.`);
      const used = i.group === "toiletries" ? l?.used ?? 0 : 0, replace = i.group === "linen" ? l?.replace ?? 0 : 0;
      if (replace > i.pieces) throw new ShopError(`${i.name}: there are only ${i.pieces} in the room.`);
      if (replace && !l?.replaceWhy) throw new ShopError(`Give the reason ${i.name} needs replacing.`);
      if (i.itemId && used) want.push({ itemId: i.itemId, qty: used, note: `Used in ${c.room}` });
      if (i.itemId && replace) want.push({ itemId: i.itemId, qty: replace, note: `Replaces ${plural(replace, "piece")} from ${c.room}: ${l!.replaceWhy}` });
      results.push({ id: i.id, group: i.group, name: i.name, done: kind === "request" ? true : l!.done!, note: l?.note ?? null, pieces: i.pieces, itemId: i.itemId, used: (old?.used ?? 0) + used, replace: (old?.replace ?? 0) + replace, replaceWhy: l?.replaceWhy ?? old?.replaceWhy ?? null, issueId: old?.issueId ?? null });
    }
    const linen = results.filter((r) => r.group === "linen" && r.done), changed = linen.length > 0 && results.every((r) => r.group !== "linen" || r.done);
    const passNow = !a.hkCheckOn || kind === "request";
    moved(await sql`UPDATE room_cleanings SET stage = ${passNow ? "passed" : "to_check"}, finished_at = ${now}, cleaner_id = ${p.id}, cleaner = ${p.name}, cleaner_role = ${p.role}, submitted_by = ${who(req)}, submitted_by_id = ${me(req)?.id ?? null},
      checklist = ${JSON.stringify(results)}, linen_changed = ${changed ? 1 : 0}, note = ${v.note}, ready_at = ${passNow ? now : null}, ready_by = ${passNow ? who(req) : null} WHERE id = ${c.id} AND stage = 'cleaning' RETURNING id` as any[]);
    // The clean is saved. What follows is told to the right people and never undoes it.
    const problems: string[] = [];
    const also = async (what: string, fn: () => Promise<unknown>) => { try { await fn(); } catch (e: any) { console.error(`[cleaning] ${what}:`, e?.message ?? e); problems.push(`${what} could not be saved. Add it by hand.`); } };
    await also("The requisition", async () => {
      const note = await requestStock(c.id, c.room, want, a, who(req), buildOriginFromRequest(req as any));
      if (note) { await sql`UPDATE room_cleanings SET stock_note = concat_ws('. ', stock_note, ${note}::text) WHERE id = ${c.id}`; if (/^No requisition/.test(note)) problems.push(note); }
    });
    // Linen is washed and used again, so it goes to the laundry and stays out of stock. A piece being replaced is not washed. A second try at the same clean sends nothing twice.
    if (a.hkLaundryOn && !before.size && linen.length) await also("The laundry", async () => {
      const wash = linen.map((l) => ({ name: l.name, sent: l.pieces - l.replace })).filter((l) => l.sent > 0), total = wash.reduce((t, l) => t + l.sent, 0);
      if (total) await sql`INSERT INTO laundry_batches (items, lines_json, sent_qty, sent_on, sent_by, area, created_by, created_at) VALUES (${laundryTitle(wash)}, ${JSON.stringify(wash)}, ${total}, ${hotelToday()}, ${p.name}, ${c.room}, ${who(req)}, ${now})`;
    });
    const faults = results.filter((r) => r.group === "working" && !r.done && !r.issueId);
    if (faults.length) await also("The fault", async () => {
      for (const f of faults) {
        const guess = /tap|shower|toilet|sink|water|drain/i.test(f.name) ? "plumbing" : /light|tv|socket|wi-?fi|fridge|fan/i.test(f.name) ? "electrical" : /door|lock|window|bed|furniture/i.test(f.name) ? "carpentry" : "other";
        const issue = await storage.createMaintenanceIssue({ category: (MAINTENANCE_CATEGORIES as readonly string[]).includes(guess) ? guess : "other", title: `${c.room}: ${f.name}`, location: c.room, description: f.note, reportedBy: p.name,
          priority: v.outOfUse ? "urgent" : "normal", status: "open", createdAt: now, publicToken: randomBytes(16).toString("hex") } as any);
        f.issueId = issue.id;
      }
      await sql`UPDATE room_cleanings SET checklist = ${JSON.stringify(results)} WHERE id = ${c.id}`;
      void notifyModuleUsers("maintenance", { category: "maintenance", title: `${c.room}: ${faults.map((f) => f.name).join(", ")} not working`, body: faults.map((f) => f.note).join(". "), linkPath: "/maintenance" }, me(req)?.id);
    });
    if (v.outOfUse && FULL.includes(kind)) await also("Out of use", async () => {
      await sql`UPDATE rooms SET status = 'maintenance' WHERE id = ${c.room_id}`;
      void notifyModuleUsers("accommodation", { category: "housekeeping", title: `${c.room} is out of use`, body: `Reported by ${p.name}. Set it back in Rooms & rates when it is fixed.`, linkPath: "/accommodation/rooms" }, me(req)?.id);
    });
    if (v.found) await also("The found item", () => sql`INSERT INTO lost_items (item, place, found_on, found_by, created_by, created_at) VALUES (${v.found}, ${c.room}, ${hotelToday()}, ${p.name}, ${who(req)}, ${now})`);
    if (passNow) await ready(req, c, p.name, null);
    else void checkers(me(req)?.id ?? null).then((ids) => notifyUserIds(ids, { category: "housekeeping", title: `${c.room} is ready to check`, body: `Cleaned by ${p.name}`, linkPath: "/housekeeping" })).catch((e) => console.error("[cleaning] notice:", e));
    res.json({ ok: true, passed: passNow, problems });
  }));

  /** The clean has passed: a vacant room can be sold again, and the front desk is told. */
  async function ready(req: Request, c: any, by: string, checker: string | null) {
    if (!FULL.includes(c.kind)) return;
    const [r] = await sql`UPDATE rooms SET status = 'available' WHERE id = ${c.room_id} AND status = 'to_clean' RETURNING name` as any[];
    if (r) void notifyModuleUsers("accommodation", { category: "housekeeping", title: `${r.name} is ready`, body: `Cleaned by ${by}${checker ? `, checked by ${checker}` : ""}`, linkPath: "/accommodation" }, me(req)?.id);
  }

  app.post("/api/housekeeping/jobs/:id/pass", H, h(async (req, res) => {
    const c = await job(req, "to_check");
    if (own(req, c)) throw new ShopError("You cleaned or recorded this room, so another person must check it.", 403);
    const now = Date.now();
    moved(await sql`UPDATE room_cleanings SET stage = 'passed', checked_by = ${who(req)}, checked_at = ${now}, ready_at = ${now}, ready_by = ${who(req)} WHERE id = ${c.id} AND stage = 'to_check' RETURNING id` as any[]);
    await ready(req, c, c.cleaner, who(req));
    res.json({ ok: true });
  }));
  app.post("/api/housekeeping/jobs/:id/return", H, h(async (req, res) => {
    const c = await job(req, "to_check"), { reason } = why("Enter what needs doing again.").parse(req.body);
    if (own(req, c)) throw new ShopError("You cleaned or recorded this room, so another person must check it.", 403);
    moved(await sql`UPDATE room_cleanings SET stage = 'to_clean', returned = returned + 1, return_reason = ${reason} WHERE id = ${c.id} AND stage = 'to_check' RETURNING id` as any[]);
    await sql`INSERT INTO room_cleaning_returns (cleaning_id, reason, returned_by, at) VALUES (${c.id}, ${reason}, ${who(req)}, ${Date.now()})`;
    const users = (await storage.listUsers()).filter((u: any) => u.active && (u.id === c.submitted_by_id || (c.cleaner_id && u.staffId === c.cleaner_id)));
    void notifyUserIds(users.map((u: any) => u.id), { category: "housekeeping", title: `${c.room} was sent back`, body: reason, linkPath: "/housekeeping" });
    res.json({ ok: true });
  }));
  app.post("/api/housekeeping/jobs/:id/declined", H, h(async (req, res) => {
    const c = await job(req, "to_clean", "cleaning");
    if (FULL.includes(c.kind)) throw new ShopError("Only a room with a guest in it can be marked Guest declined.");
    moved(await sql`UPDATE room_cleanings SET stage = 'declined', note = concat_ws('. ', note, ${`Recorded by ${who(req)} at ${hhmm(Date.now())}`}::text) WHERE id = ${c.id} AND stage = ${c.stage} RETURNING id` as any[]);
    res.json({ ok: true });
  }));
  app.post("/api/housekeeping/jobs/:id/cancel", H, h(async (req, res) => {
    const c = await job(req, "to_clean"), { reason } = why("Enter why it is not needed.").parse(req.body);
    if (c.kind === "checkout") throw new ShopError("A room must be cleaned after a guest checks out.");
    moved(await sql`UPDATE room_cleanings SET stage = 'cancelled', note = ${`${reason} (${who(req)})`} WHERE id = ${c.id} AND stage = 'to_clean' RETURNING id` as any[]);
    if (c.kind === "vacant") await sql`UPDATE rooms SET status = 'available' WHERE id = ${c.room_id} AND status = 'to_clean'`;
    res.json({ ok: true });
  }));

  app.get("/api/housekeeping/history", H, h(async (_req, res) => {
    const rows = await sql`SELECT c.id, coalesce(r.name, 'Removed room') AS room, c.kind, c.stage, c.marked_at::float8 AS "markedAt", c.ready_at::float8 AS "readyAt", c.ready_by AS "readyBy", c.request, c.requested_by AS "requestedBy",
        c.cleaner, c.cleaner_role AS "cleanerRole", c.started_at::float8 AS "startedAt", c.finished_at::float8 AS "finishedAt", c.checked_by AS "checkedBy", c.checked_at::float8 AS "checkedAt", c.note, c.checklist, c.returned, c.return_reason AS "returnReason", c.stock_note AS "stockNote",
        (SELECT round(SUM(CASE WHEN k.direction = 'out' THEN k.quantity ELSE -k.quantity END * k.unit_cost)::numeric, 2)::float8 FROM stock_ledger k JOIN internal_requisitions q ON q.id = k.reference_id AND k.reference_type = 'internal_requisition' WHERE q.cleaning_id = c.id) AS cost
      FROM room_cleanings c LEFT JOIN rooms r ON r.id = c.room_id ORDER BY c.id DESC LIMIT 300` as any[];
    res.json(rows.map(({ checklist, ...r }) => ({ ...r, lines: checklist ? JSON.parse(checklist) : [] })));
  }));

  app.get("/api/housekeeping/report", H, h(async (req, res) => {
    const ok = (d: any) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d), today = hotelToday();
    const to = ok(req.query.to) ? String(req.query.to) : today, from = ok(req.query.from) ? String(req.query.from) : `${today.slice(0, 7)}-01`;
    const a = Date.parse(`${from}T00:00:00+03:00`), b = Date.parse(`${to}T00:00:00+03:00`) + 86400_000;
    const rows = await sql`SELECT c.id, r.name AS room, c.kind, c.stage, c.cleaner, c.started_at::float8 AS s, c.finished_at::float8 AS f, c.returned, c.checklist,
        coalesce((SELECT SUM(CASE WHEN k.direction = 'out' THEN k.quantity ELSE -k.quantity END * k.unit_cost)::float8 FROM stock_ledger k JOIN internal_requisitions q ON q.id = k.reference_id AND k.reference_type = 'internal_requisition' WHERE q.cleaning_id = c.id), 0) AS cost
      FROM room_cleanings c LEFT JOIN rooms r ON r.id = c.room_id WHERE c.marked_at >= ${a} AND c.marked_at < ${b}` as any[];
    const back = await sql`SELECT x.reason, r.name AS room, c.cleaner, x.returned_by AS "by", x.at::float8 AS at FROM room_cleaning_returns x JOIN room_cleanings c ON c.id = x.cleaning_id LEFT JOIN rooms r ON r.id = c.room_id WHERE x.at >= ${a} AND x.at < ${b} ORDER BY x.at DESC LIMIT 100`;
    const add = <T extends object>(m: Map<string, T>, k: string, start: T) => { if (!m.has(k)) m.set(k, start); return m.get(k)!; };
    const people = new Map<string, { name: string; rooms: number; ms: number; back: number }>(), perRoom = new Map<string, { name: string; cleans: number; cost: number }>(), misses = new Map<string, { name: string; times: number; why: string }>();
    for (const c of rows.filter((x) => x.kind !== "request" && x.f)) {
      const p = add(people, c.cleaner ?? "Not recorded", { name: c.cleaner ?? "Not recorded", rooms: 0, ms: 0, back: 0 });
      p.rooms++; p.ms += Math.max(0, c.f - (c.s ?? c.f)); p.back += c.returned;
    }
    for (const c of rows.filter((x) => x.f)) {
      const r = add(perRoom, c.room ?? "Removed room", { name: c.room ?? "Removed room", cleans: 0, cost: 0 });
      r.cost += Number(c.cost); if (c.kind !== "request") r.cleans++;
      for (const l of (c.checklist ? JSON.parse(c.checklist) : []) as CleanResult[]) if (!l.done) { const m = add(misses, l.name, { name: l.name, times: 0, why: "" }); m.times++; m.why = l.note ?? m.why; }
    }
    const count = (s: string) => rows.filter((r) => r.stage === s).length, by = (k: string) => (x: any, y: any) => String(x[k]).localeCompare(String(y[k]), undefined, { numeric: true });
    res.json({
      from, to, declined: count("declined"), missed: count("missed"), waiting: rows.filter((r) => OPEN.includes(r.stage)).length, back,
      people: Array.from(people.values()).map(({ ms, ...p }) => ({ ...p, minutes: Math.round(ms / p.rooms / 60000) })).sort((x, y) => y.rooms - x.rooms),
      rooms: Array.from(perRoom.values()).map((r) => ({ ...r, cost: Math.round(r.cost * 100) / 100 })).sort(by("name")), misses: Array.from(misses.values()).sort((x, y) => y.times - x.times),
    });
  }));

  app.get("/api/housekeeping/setup", H, h(async (_req, res) => {
    const a = await getAutomationSettings();
    res.json({
      setup: cleaningSetupSchema.parse(a), on: a.housekeepingOn,
      stores: await sql`SELECT id, name FROM stores WHERE active = 1 ORDER BY name`, accounts: await sql`SELECT id, code, name FROM chart_of_accounts WHERE type = 'expense' AND active = 1 ORDER BY code`,
      items: await sql`SELECT id, code, name, unit_of_measure AS unit FROM inventory_items WHERE active = 1 ORDER BY name`,
    });
  }));
  app.put("/api/housekeeping/setup", H, h(async (req, res) => {
    const v = cleaningSetupSchema.parse(req.body), names = v.hkChecklist.map((i) => `${i.group}:${i.name.toLowerCase()}`);
    if (new Set(names).size < names.length || new Set(v.hkChecklist.map((i) => i.id)).size < names.length) throw new ShopError("Two checklist items have the same name. Change one of them.");
    if (v.hkChecklist.some((i) => i.itemId) && (!v.hkStoreId || !v.hkExpenseAccountId)) throw new ShopError("Choose the store and the expense account, so the app can raise the requisitions.");
    const a = { ...await getAutomationSettings(), ...v };
    await sql`INSERT INTO automation_settings (id, data, updated_by, updated_at) VALUES (1, ${JSON.stringify(a)}, ${who(req)}, ${Date.now()})
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    res.json(v);
  }));
}
/** The Automations screen can't change these by sending an old copy. */
export const withoutCleaningSetup = (body: any) => Object.fromEntries(Object.entries(body ?? {}).filter(([k]) => !(k in cleaningSetupShape)));
