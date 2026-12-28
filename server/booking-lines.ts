// Rooms, halls and extras on one list: priced, checked for clashes and turned into bookings. Used by group bookings and quotations.
import type { Express } from "express";
import { z } from "zod";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { roomNotReady } from "./cleaning";
import { hotelToday } from "./director";
import { issueDocument } from "./documents";
import { facilityClash, roomClash } from "./guards";
import { isDate } from "./payables";
import { quoteStay, stayLines } from "./room-prices";
import { ShopError, kes, r2, str, wrap } from "./shop";
import { EXTRA_KINDS, hallTotal, type BookingLine, type ExtraKind, type HallLine, type RoomLine } from "@shared/booking-lines";

export const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const issued = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
const nightsOf = (a: string, z: string) => Math.round((Date.parse(z) - Date.parse(a)) / 86400e3);

const date = (what: string) => z.string().refine(isDate, `Enter ${what}`);
const price = (what: string) => z.number({ error: `Enter ${what}` }).min(0, `Enter ${what}`).max(10_000_000, `${what} is too large`).transform((v) => r2(v));
const time = z.string().regex(/^\d{1,2}:\d{2}$/, "Enter the time").nullish().or(z.literal("").transform(() => null));
const input = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("room"), roomId: z.number({ error: "Choose the room" }).int().positive("Choose the room"), checkIn: date("the check-in date"), checkOut: date("the check-out date"), guests: z.number().int().min(1).max(2, "A room takes no more than 2 guests"), guestName: z.string().trim().max(120).nullish(), rate: price("the price per night").nullish() }),
  z.object({ kind: z.literal("hall"), facilityId: z.number({ error: "Choose the hall" }).int().positive("Choose the hall"), date: date("the date of the event"), startTime: time, endTime: time, rate: price("the hall price").nullish() }),
  z.object({ kind: z.literal("extra"), extra: z.enum(Object.keys(EXTRA_KINDS) as [ExtraKind, ...ExtraKind[]]), description: z.string().trim().min(2, "Describe the extra").max(160), date: date("the date of the extra"), quantity: z.number({ error: "Enter the quantity" }).positive("Enter the quantity").max(10_000), price: price("the price of the extra") }),
])).max(60, "That is too many lines for one booking");

/** Reads the lines sent by the screen and works out every price. A room without a typed price takes the set prices, a hall its normal one. */
export async function priceLines(raw: unknown): Promise<BookingLine[]> {
  const p = input.safeParse(raw);
  if (!p.success) throw new ShopError(p.error.issues[0]?.message ?? "Check the details");
  const out: BookingLine[] = [];
  for (const l of p.data) {
    if (l.kind === "room") {
      if (l.checkOut <= l.checkIn) throw new ShopError("Check-out must be after check-in.");
      if (nightsOf(l.checkIn, l.checkOut) > 365) throw new ShopError("A stay can't be longer than 365 nights.");
      const room = await storage.getRoom(l.roomId); if (!room) throw new ShopError("Choose the room");
      const typed = l.rate ?? null, count = nightsOf(l.checkIn, l.checkOut), q = typed === null ? await quoteStay(l.roomId, l.checkIn, l.checkOut) : null, amount = q ? q.total : r2(typed! * count), one = !q || q.nights.every((x) => x.rate === q.nights[0].rate);
      out.push({ kind: "room", roomId: l.roomId, checkIn: l.checkIn, checkOut: l.checkOut, guests: l.guests, guestName: l.guestName || null, rate: typed, nights: q?.nights ?? null, amount, label: `${room.name}, ${count} night${count === 1 ? "" : "s"}`,
        detail: `${day(l.checkIn)} to ${day(l.checkOut)}, ${l.guests} guest${l.guests === 1 ? "" : "s"}${one ? `, ${kes(q ? q.nights[0].rate : typed!)} a night` : ""}` });
    } else if (l.kind === "hall") {
      const f = await storage.getFacility(l.facilityId); if (!f) throw new ShopError("Choose the hall");
      const start = l.startTime || null, end = l.endTime || null;
      if (end && !start) throw new ShopError("Enter the start time.");
      if (start && end && end.padStart(5, "0") <= start.padStart(5, "0")) throw new ShopError("The end time must be after the start time.");
      if (f.rateType === "hourly" && !(start && end)) throw new ShopError(`${f.name} is charged by the hour. Enter the start and end time.`);
      const rate = l.rate ?? f.rate;
      out.push({ kind: "hall", facilityId: l.facilityId, date: l.date, startTime: start, endTime: end, rate, amount: r2(hallTotal(f, rate, start, end)), label: f.name, detail: `${day(l.date)}${start ? `, ${start}${end ? ` to ${end}` : ""}` : ", whole day"}${f.rateType === "hourly" ? `, ${kes(rate)} an hour` : ""}` });
    } else out.push({ ...l, amount: r2(l.quantity * l.price), label: l.description, detail: `${day(l.date)}, ${l.quantity} at ${kes(l.price)}` });
  }
  return out;
}

const mins = (t: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(t ?? ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const span = (l: HallLine) => { const a = mins(l.startTime), z = mins(l.endTime); return a === null ? [0, 1440] : [a, z ?? 1440]; };
/** Why each room or hall can't be had: booked by someone else, or on the list twice. */
export async function takenLines(lines: BookingLine[]): Promise<string[]> {
  const out: string[] = [];
  for (const [i, l] of Array.from(lines.entries())) {
    const before = lines.slice(0, i);
    if (l.kind === "room") {
      if (before.some((x) => x.kind === "room" && x.roomId === l.roomId && x.checkIn < l.checkOut && x.checkOut > l.checkIn)) out.push(`${l.label.split(",")[0]} is on the list twice for the same nights.`);
      const why = await roomClash(l.roomId, l.checkIn, l.checkOut) ?? (l.checkIn <= hotelToday() && l.checkOut > hotelToday() ? await roomNotReady(l.roomId) : null);
      if (why) out.push(why);
    } else if (l.kind === "hall") {
      const [a, z] = span(l);
      if (before.some((x) => x.kind === "hall" && x.facilityId === l.facilityId && x.date === l.date && span(x)[0] < z && span(x)[1] > a)) out.push(`${l.label} is on the list twice for the same time.`);
      const why = await facilityClash({ facilityId: l.facilityId, eventDate: l.date, startTime: l.startTime, endTime: l.endTime });
      if (why) out.push(why);
    }
  }
  return out;
}

export type For = { name: string; phone: string | null; email: string | null; notes: string | null; group?: { id: number; number: string; name: string; guestsPay: boolean } };
const partOf = (f: For) => (f.group ? { partOf: `group booking ${f.group.number}` } : {});
const wait = { amountPaid: 0, status: "pending_payment" };

/** Saves a room booking and issues its invoice. A room of a group is named after its guest and never emailed: the group gets one invoice for everything. */
export async function bookRoom(l: RoomLine, f: For) {
  const g = f.group, b = await storage.createAccommodationBooking({ roomId: l.roomId, checkIn: l.checkIn, checkOut: l.checkOut, numberOfGuests: l.guests, guestName: (g && l.guestName) || f.name, guestPhone: g ? null : f.phone, guestEmail: g ? null : f.email, notes: g ? null : f.notes,
    rate: l.rate ?? r2(l.amount / nightsOf(l.checkIn, l.checkOut)), totalAmount: l.amount, nightly: l.nights ? JSON.stringify(l.nights) : null, ...wait, groupId: g?.id ?? null, groupName: g?.name ?? null, guestExtras: g?.guestsPay ? 1 : 0, createdAt: Date.now() } as any);
  return b;
}
export async function bookHall(l: HallLine, f: For) {
  const g = f.group;
  return storage.createFacilityBooking({ facilityId: l.facilityId, eventDate: l.date, startTime: l.startTime, endTime: l.endTime, clientName: f.name, clientPhone: g ? null : f.phone, clientEmail: g ? null : f.email, notes: g ? null : f.notes, rate: l.rate, totalAmount: l.amount, ...wait, groupId: g?.id ?? null, groupName: g?.name ?? null, createdAt: Date.now() } as any);
}
export async function invoiceRoom(b: Awaited<ReturnType<typeof bookRoom>>, f: For) {
  const room = await storage.getRoom(b.roomId);
  return issueDocument(storage, { docType: "invoice", category: "accommodation", sourceId: b.id, recipientName: b.guestName, recipientEmail: b.guestEmail, issueDate: issued(), lineItems: stayLines(room?.name ?? "Room", b), totalAmount: b.totalAmount, amountPaid: 0, balance: b.totalAmount, ...partOf(f) });
}
export async function invoiceHall(b: Awaited<ReturnType<typeof bookHall>>, l: HallLine, f: For) {
  return issueDocument(storage, { docType: "invoice", category: "facility", sourceId: b.id, recipientName: b.clientName, recipientEmail: b.clientEmail, issueDate: issued(), lineItems: [{ label: `${l.label} booking`, detail: l.detail, amount: l.amount }], totalAmount: b.totalAmount, amountPaid: 0, balance: b.totalAmount, ...partOf(f) });
}

/** The customer or group contact, as typed. */
export function readContact(b: any, who: string) {
  const phone = str(b?.phone, 25) || null, email = str(b?.email, 120) || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ShopError("Check the email address.");
  if (phone && phone.replace(/\D/g, "").length < 9) throw new ShopError("Check the phone number.");
  if (!phone && !email) throw new ShopError(`Enter the ${who}'s phone number or email address.`);
  return { phone, email, notes: str(b?.notes, 1000) || null, payer: b?.payer === "rooms" ? "rooms" as const : "group" as const };
}

export function registerBookingLineRoutes(app: Express) {
  const A = requireModule("accommodation");
  app.get("/api/booking-lines/choices", A, wrap(async (_req, res) => {
    res.json({ rooms: await sql`SELECT id, name, type, rate FROM rooms ORDER BY name`, halls: await sql`SELECT id, name, rate, rate_type AS "rateType", capacity FROM facilities WHERE active = 1 ORDER BY name` });
  }));
  // Prices the lines while they are being typed and says which ones are already taken. Saves nothing.
  app.post("/api/booking-lines/price", A, wrap(async (req, res) => { const lines = await priceLines(req.body?.lines); res.json({ lines, taken: await takenLines(lines) }); }));
}
