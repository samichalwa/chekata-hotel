// Check-in before arrival: the guest fills in names, ID and arrival time from a link; reception looks at it and accepts, and only then it joins the booking.
import type { Express, Request } from "express";
import { randomBytes } from "node:crypto";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { getCurrentEnvironment } from "./db-context";
import { hotelToday, notifyHolders } from "./director";
import { idOf } from "./payables";
import { pageSettings, savePageSettings, wholeNumber } from "./page-settings";
import { rateLimit } from "./public-booking";
import { saveFile } from "./record-files";
import { ShopError, baseUrl, cleanPhone, str, who, wrap } from "./shop";
import { sendSms } from "./sms";
import { inTest } from "./table-orders";
import { firstName } from "@shared/names";
import type { CheckinHome, CheckinSettings, GuestCheckinPage, OnlineCheckin } from "@shared/daily";

const P = "/api/online-checkins", M = requireModule("accommodation"), START: CheckinSettings = { enabled: false, autoDays: 0 };
const settings = () => pageSettings("online_checkin", START);
const plus = (day: string, d: number) => new Date(Date.parse(`${day}T12:00:00Z`) + d * 86400e3).toISOString().slice(0, 10);
const nice = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const link = (token: string) => `${baseUrl()}/#/checkin/${token}${getCurrentEnvironment() === "test" ? "?env=test" : ""}`;

async function rows(): Promise<OnlineCheckin[]> {
  const list = await sql`SELECT b.id AS booking_id, b.guest_name, b.guest_phone, b.guest_email, b.check_in, b.check_out, r.name AS room_number, c.*, EXISTS (SELECT 1 FROM guest_identity_documents d WHERE d.booking_id = b.id) AS has_ids, b.id AS bid
    FROM accommodation_bookings b LEFT JOIN rooms r ON r.id = b.room_id LEFT JOIN online_checkins c ON c.booking_id = b.id WHERE b.status = 'confirmed' AND b.check_out > ${hotelToday()} AND b.check_in <= ${plus(hotelToday(), 60)} ORDER BY b.check_in, b.id` as any[];
  const ids = list.map((x) => x.id).filter(Boolean), guests = ids.length ? await sql`SELECT * FROM online_checkin_guests WHERE checkin_id IN ${sql(ids)} ORDER BY guest_number` as any[] : [], num = (v: any) => (v ? Number(v) : null);
  return list.map((x) => ({ bookingId: x.bid, guest: x.guest_name, phone: x.guest_phone, email: x.guest_email, room: x.room_number ?? "", checkIn: x.check_in, checkOut: x.check_out, hasIds: x.has_ids, id: x.id, status: x.status ?? "none", how: x.sent_how, sentAt: num(x.sent_at), openedAt: num(x.opened_at), filledAt: num(x.filled_at), askAgain: x.ask_again,
    newPhone: x.phone, newEmail: x.email, arrival: x.arrival, requests: x.requests, acceptedBy: x.accepted_by, guests: guests.filter((g) => g.checkin_id === x.id).map((g) => ({ number: g.guest_number, name: g.name, idType: g.id_type, idNumber: g.id_number, front: g.front_url, back: g.back_url })) }));
}
async function openLink(bookingId: number) {
  const [b] = await sql`SELECT b.*, r.name AS room_number FROM accommodation_bookings b LEFT JOIN rooms r ON r.id = b.room_id WHERE b.id = ${bookingId}` as any[];
  if (!b) throw new ShopError("Booking not found", 404);
  if (b.status !== "confirmed" || b.check_out <= hotelToday()) throw new ShopError("Only a confirmed booking can check in online.", 409);
  await sql`INSERT INTO online_checkins (booking_id, token) VALUES (${b.id}, ${randomBytes(16).toString("hex")}) ON CONFLICT (booking_id) DO NOTHING`;
  const [c] = await sql`SELECT * FROM online_checkins WHERE booking_id = ${b.id}` as any[], s = await storage.getSettings(), url = link(c.token);
  return { b, c, s, url, message: `Hi ${firstName(b.guest_name)}, your stay at ${s.hotelName} starts ${nice(b.check_in)}. Check in before you arrive: ${url}` };
}
const sent = (id: number, how: string, by: string) => sql`UPDATE online_checkins SET sent_how = ${how}, sent_by = ${by}, sent_at = ${Date.now()} WHERE id = ${id}`;

/** Sends the link by SMS a set number of days before arrival, once per booking. */
export async function sendCheckinLinks(): Promise<number> {
  const s = await settings(); if (!s.enabled || !s.autoDays) return 0; let done = 0;
  const due = await sql`SELECT b.id FROM accommodation_bookings b LEFT JOIN online_checkins c ON c.booking_id = b.id WHERE b.status = 'confirmed' AND b.check_in BETWEEN ${hotelToday()} AND ${plus(hotelToday(), s.autoDays)} AND COALESCE(b.guest_phone, '') <> '' AND c.sent_at IS NULL AND NOT EXISTS (SELECT 1 FROM guest_identity_documents d WHERE d.booking_id = b.id)` as any[];
  for (const { id } of due) { const x = await openLink(id); await sent(x.c.id, "sms", "Automatic"); if ((await sendSms({ source: "Online check-in", settings: x.s, to: x.b.guest_phone, message: x.message })).ok) done++; }
  return done;
}

export function registerPublicCheckinRoutes(app: Express) {
  const find = async (token: unknown) => {
    const t = String(token ?? ""), [c] = /^[a-f0-9]{32}$/.test(t) ? await sql`SELECT c.*, b.guest_name, b.guest_phone, b.guest_email, b.check_in, b.check_out, b.status AS booking_status FROM online_checkins c JOIN accommodation_bookings b ON b.id = c.booking_id WHERE c.token = ${t}` as any[] : [];
    if (!c || c.booking_status !== "confirmed" || c.check_out <= hotelToday() || !(await settings()).enabled) throw new ShopError("This link is no longer in use. Please ask our reception.", 404);
    return c;
  };
  app.get("/api/public/checkin/:token", inTest, rateLimit(60, 15 * 60_000), wrap(async (req, res) => {
    const c = await find(req.params.token), s = await storage.getSettings();
    if (!c.opened_at) await sql`UPDATE online_checkins SET opened_at = ${Date.now()} WHERE id = ${c.id}`;
    const names = (await sql`SELECT name FROM online_checkin_guests WHERE checkin_id = ${c.id} ORDER BY guest_number` as any[]).map((g) => g.name);
    const out: GuestCheckinPage = { hotel: s.hotelName, guest: c.guest_name, checkIn: c.check_in, checkOut: c.check_out, status: c.status, phone: c.status === "sent" ? c.phone ?? c.guest_phone : null, email: c.status === "sent" ? c.email ?? c.guest_email : null, askAgain: c.ask_again, names };
    res.json(out);
  }));
  app.post("/api/public/checkin/:token", inTest, rateLimit(30, 15 * 60_000), wrap(async (req, res) => {
    const c = await find(req.params.token), b = req.body ?? {}, phone = cleanPhone(b.phone) || (/^\+\d{9,15}$/.test(str(b.phone, 20).replace(/[\s-]/g, "")) ? str(b.phone, 20).replace(/[\s-]/g, "") : ""), email = str(b.email, 120), arrival = String(b.arrival ?? "");
    if (c.status !== "sent") throw new ShopError("Your details are already with our reception.", 409);
    if (!phone) throw new ShopError("Enter a valid phone number. Start with + for a number outside Kenya.");
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new ShopError("Enter a valid email address or leave it empty.");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(arrival)) throw new ShopError("Enter the time you expect to arrive.");
    const list = Array.isArray(b.guests) ? b.guests : []; if (!list.length || list.length > 2) throw new ShopError("Add one or two guests.");
    const photo = (v: unknown, name: string) => { const m = /^data:(image\/(?:jpeg|png));base64,/.exec(String(v ?? "")); if (!m) throw new ShopError(`Add the ID photo of ${name}.`); return { data: v as string, mime: m[1] }; };
    const guests = list.map((g: any, i: number) => {
      const name = str(g?.name, 80), idType = g?.idType === "passport" ? "passport" : "national_id", idNumber = str(g?.idNumber, 30).toUpperCase();
      if (name.length < 3) throw new ShopError(`Enter the full name of guest ${i + 1}.`);
      if (!/^[A-Z0-9-]{4,30}$/.test(idNumber)) throw new ShopError(`Enter the ID or passport number of ${name}.`);
      return { number: i + 1, name, idType, idNumber, front: photo(g.front, name), back: idType === "national_id" ? photo(g.back, name) : null };
    });
    const files = guests.map((g: any) => ({ ...g, front: saveFile("accommodation", g.front.data, g.front.mime), back: g.back ? saveFile("accommodation", g.back.data, g.back.mime) : null }));
    await sql.begin(async (tx) => {
      const [ok] = await tx`UPDATE online_checkins SET status = 'filled', phone = ${phone}, email = ${email || null}, arrival = ${arrival}, requests = ${str(b.requests, 500) || null}, filled_at = ${Date.now()}, ask_again = NULL WHERE id = ${c.id} AND status = 'sent' RETURNING id`;
      if (!ok) throw new ShopError("Your details are already with our reception.", 409);
      await tx`DELETE FROM online_checkin_guests WHERE checkin_id = ${c.id}`;
      for (const g of files) await tx`INSERT INTO online_checkin_guests (checkin_id, guest_number, name, id_type, id_number, front_url, back_url) VALUES (${c.id}, ${g.number}, ${g.name}, ${g.idType}, ${g.idNumber}, ${g.front}, ${g.back})`;
    });
    void notifyHolders("ACC033", { category: "booking", title: `${c.guest_name} checked in online`, body: `Arrives ${nice(c.check_in)} at ${arrival}. Look at the details and accept them.`, linkPath: "/online-checkin" });
    res.status(201).json({ ok: true });
  }));
}

export function registerOnlineCheckinRoutes(app: Express) {
  app.get(P, M, wrap(async (_req, res) => { const out: CheckinHome = { settings: await settings(), rows: await rows() }; res.json(out); }));
  app.post(`${P}/send`, M, wrap(async (req, res) => {
    if (!(await settings()).enabled) throw new ShopError("Turn online check-in on first.", 409);
    const how = ["sms", "whatsapp", "copy"].includes(req.body?.how) ? req.body.how : "copy", x = await openLink(Number(req.body?.bookingId) || 0);
    if (x.c.status !== "sent") throw new ShopError("This guest has already filled it in.", 409);
    if (how === "sms") { if (!x.b.guest_phone) throw new ShopError("The booking has no phone number.", 409); const r = await sendSms({ source: "Online check-in", settings: x.s, to: x.b.guest_phone, message: x.message }); if (!r.ok) throw new ShopError(`The SMS was not sent: ${r.error ?? "try again"}`, 502); }
    await sent(x.c.id, how, who(req)); res.json({ url: x.url, message: x.message, phone: x.b.guest_phone });
  }));
  const filled = async (req: Request) => { const [c] = await sql`SELECT c.*, b.status AS booking_status, b.guest_phone, b.guest_email, b.guest_name FROM online_checkins c JOIN accommodation_bookings b ON b.id = c.booking_id WHERE c.id = ${idOf(req)}` as any[]; if (!c) throw new ShopError("Not found", 404); if (c.status !== "filled") throw new ShopError("There is nothing to accept yet.", 409); if (c.booking_status !== "confirmed") throw new ShopError("This booking is no longer waiting for the guest.", 409); return c; };
  app.post(`${P}/:id/accept`, M, wrap(async (req, res) => {
    const c = await filled(req);
    await sql.begin(async (tx) => {
      const [ok] = await tx`UPDATE online_checkins SET status = 'accepted', accepted_by = ${who(req)}, accepted_at = ${Date.now()} WHERE id = ${c.id} AND status = 'filled' RETURNING id`;
      if (!ok) throw new ShopError("Someone has already accepted it.", 409);
      const have = new Set((await tx`SELECT guest_number FROM guest_identity_documents WHERE booking_id = ${c.booking_id}` as any[]).map((d) => d.guest_number)); // an ID already taken at reception stays
      for (const g of await tx`SELECT * FROM online_checkin_guests WHERE checkin_id = ${c.id}` as any[]) if (!have.has(g.guest_number)) await tx`INSERT INTO guest_identity_documents (booking_id, guest_number, guest_name, id_type, front_image_url, back_image_url, created_at) VALUES (${c.booking_id}, ${g.guest_number}, ${g.name}, ${g.id_type}, ${g.front_url}, ${g.back_url}, ${Date.now()})`;
      await tx`UPDATE accommodation_bookings SET guest_phone = COALESCE(NULLIF(guest_phone, ''), ${c.phone}), guest_email = COALESCE(NULLIF(guest_email, ''), ${c.email}), notes = CONCAT_WS(E'\n', NULLIF(notes, ''), ${`Arrives about ${c.arrival}${c.requests ? `. Asked for: ${c.requests}` : ""}`}::text) WHERE id = ${c.booking_id}`;
    });
    res.json({ ok: true });
  }));
  app.post(`${P}/:id/ask-again`, M, wrap(async (req, res) => {
    const c = await filled(req), reason = str(req.body?.reason, 200); if (reason.length < 3) throw new ShopError("Write what the guest should correct.");
    await sql`UPDATE online_checkins SET status = 'sent', ask_again = ${reason} WHERE id = ${c.id}`;
    const x = await openLink(c.booking_id), to = c.guest_phone || c.phone;
    const r = await sendSms({ source: "Online check-in", settings: x.s, to, message: `Hi ${firstName(c.guest_name)}, please correct your check-in details: ${reason}. ${x.url}` });
    res.json({ sent: r.ok, url: x.url });
  }));
  app.put(`${P}/settings`, M, wrap(async (req, res) => {
    const autoDays = wholeNumber(req.body?.autoDays, 0, 30); if (autoDays === null) throw new ShopError("Enter the days, from 0 to 30.");
    await savePageSettings("online_checkin", { enabled: req.body?.enabled === true, autoDays }); res.json({ ok: true });
  }));
}
