// Public online booking (no login): guests view scheduled shows, pick movie seats or request a
// restaurant/bar table, pay by M-Pesa and paste the confirmation SMS. Nothing is held until a
// readable, unused, sufficient M-Pesa message is submitted; the office then verifies or rejects.
import { dropHold, dropSnacks, heldSeats, movieSetup, readSnacks, saveSnacks, seatSale, snacksPaid, ticketLink, type SeatAsk } from "./movies";
import { allSeats } from "@shared/movies";
import { ruleAt } from "./cancel-rule";
import { ruleText } from "@shared/cancellation";
import { roomPrices, stayLines } from "./room-prices";
import { nightsText, priceStay, stayTotal, type Night } from "@shared/room-prices";
import { may } from "./access-store";
import { deniedReply } from "@shared/access-map";
import { confirmShopPayment, rejectShopPayment } from "./shop";
import type { Express, NextFunction, Request, Response } from "express";
import { sql, storage } from "./storage";
import { requireModule, requireAnyModule } from "./auth";
import { type AccommodationBooking, type Room, TABLE_RESERVATION_STATUSES, type ModuleKey, type OnlinePayment, type TableReservation } from "@shared/schema";
import { parseMpesaMessage, recipientMatches } from "@shared/mpesa";
import { duplicateRefMessage, findReferenceUse, inFlight, normalizeRef } from "./payment-refs";
import { notifyModuleUsers } from "./director";
import { sendSms } from "./sms";
import { issueDocument } from "./documents";
import { issueOrderReceipt } from "./order-receipt";
import { randomBytes } from "crypto";
import { customerBill, customerByNo, customerByToken, ensureCustomerToken, getCustomer, hasPendingCustomerPayment, applyCustomerPayment, timeLabel } from "./pos";
import type { PosCustomer } from "@shared/schema";
import { billDue, holdDeposit, settleDeposit } from "./guest-deposits";
import { ShopError } from "./shop";
import { officeAlert } from "./director";
import { firstName } from "@shared/names";
import { phoneCodeError, phoneCodeNeeded, registerPhoneCodeRoutes } from "./phone-code";
import { orderReviewLink, visitReviewLink } from "./reviews";
import { oneAtATime, outsideTaken } from "./guards";
import { runWithEnvironment } from "./db-context";

// ---------- helpers ----------
function nairobiNow() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour") === "24" ? "00" : g("hour")}:${g("minute")}` };
}
const PHONE_RE = /^(?:\+?254|0)?[17]\d{8}$/;
const cleanPhone = (p: unknown) => (typeof p === "string" ? p.replace(/[\s-]/g, "") : "");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const kes = (n: number) => `KES ${Math.round(n).toLocaleString("en-KE")}`;
const genRef = (prefix: string) => `${prefix}-${Date.now().toString(36).toUpperCase().slice(-5)}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
const todayLabel = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

// Tiny in-memory rate limiter (per IP) for the public write endpoints.
const hits = new Map<string, number[]>();
// Guests on the hotel Wi-Fi share one address, so limits on what many do at once must stay wide.
export function rateLimit(max: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.path.toLowerCase().replace(/\/+$/, "")}|${req.ip}`; // routes ignore case and a trailing slash, so the limit must too
    const now = Date.now();
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: "Too many attempts. Please wait a few minutes and try again." });
    list.push(now);
    hits.set(key, list);
    next();
  };
}

// ---------- cap on unpaid online bookings per phone number ----------
const phoneKey = (p: unknown) => cleanPhone(p).slice(-9); // 0712…, 254712… and +254712… are the same phone
const unpaidCap = (s: any) => { const n = Number(s.onlineMaxUnpaid ?? 3); return Number.isFinite(n) && n > 0 ? n : 0; };

/** Error text when this phone already has the most bookings allowed without a confirmed payment, otherwise null. */
async function unpaidLimitError(s: any, phone: string): Promise<string | null> {
  const cap = unpaidCap(s);
  if (!cap) return null;
  const key = phoneKey(phone);
  // Tables with a deposit are counted by their payment; tables without one by the reservation, until its date passes.
  const rows = await sql`SELECT
    (SELECT COUNT(*) FROM online_payments WHERE status = 'pending' AND kind IN ('room', 'movie', 'table') AND RIGHT(guest_phone, 9) = ${key})::int
    + (SELECT COUNT(*) FROM table_reservations t WHERE t.status = 'awaiting_verification' AND t.source = 'online' AND t.reservation_date >= ${nairobiNow().date} AND RIGHT(t.guest_phone, 9) = ${key}
        AND NOT EXISTS (SELECT 1 FROM online_payments p WHERE p.kind = 'table' AND p.target_ref = t.reservation_ref))::int AS n` as any[];
  if (Number(rows[0]?.n ?? 0) < cap) return null;
  return `This phone number already has ${cap} online booking${cap === 1 ? "" : "s"} waiting for us to confirm. Please contact reception${s.hotelPhone ? ` on ${s.hotelPhone}` : ""} to book more.`;
}

// Bookings from one phone are handled one at a time, so several sent together can't slip past the cap.
const phoneQueue = new Map<string, Promise<unknown>>();
export function onePerPhone(handler: (req: Request, res: Response) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    const key = phoneKey(req.body?.guestPhone);
    const run = (phoneQueue.get(key) ?? Promise.resolve()).then(() => handler(req, res));
    const tail = run.catch(() => {});
    phoneQueue.set(key, tail);
    try { await run; } finally { if (phoneQueue.get(key) === tail) phoneQueue.delete(key); }
  };
}

function rowToPayment(r: any): OnlinePayment {
  return {
    id: r.id, kind: r.kind, targetRef: r.target_ref, guestName: r.guest_name, guestPhone: r.guest_phone, guestEmail: r.guest_email,
    mpesaCode: r.mpesa_code, amount: Number(r.amount), amountDue: Number(r.amount_due), paidAt: r.paid_at == null ? null : Number(r.paid_at),
    payerName: r.payer_name, recipient: r.recipient, rawMessage: r.raw_message, status: r.status, reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at == null ? null : Number(r.reviewed_at), reviewNote: r.review_note, createdAt: Number(r.created_at), summary: r.summary,
    holdReleasedAt: r.hold_released_at == null ? null : Number(r.hold_released_at),
  };
}
function rowToReservation(r: any): TableReservation {
  return {
    id: r.id, reservationRef: r.reservation_ref, outlet: r.outlet, tableId: r.table_id, guestName: r.guest_name, guestPhone: r.guest_phone,
    guestEmail: r.guest_email, reservationDate: r.reservation_date, reservationTime: r.reservation_time, partySize: r.party_size, notes: r.notes,
    status: r.status, source: r.source, depositAmount: Number(r.deposit_amount), depositPaid: Number(r.deposit_paid),
    paymentReference: r.payment_reference, createdAt: Number(r.created_at),
  };
}

type Check = { ok: true; code: string; amount: number; paidAt: number | null; payerName: string | null; recipient: string | null } | { ok: false; error: string };

// Validates a pasted M-Pesa message against the amount due. Authoritative server-side check.
export async function checkMpesa(raw: unknown, amountDue: number): Promise<Check> {
  const message = str(raw, 1000);
  if (!message) return { ok: false, error: "Paste the M-Pesa confirmation message you received after paying." };
  const p = parseMpesaMessage(message);
  if (!p.code) return { ok: false, error: "We couldn't find an M-Pesa transaction code in that message. Paste the full SMS from M-PESA." };
  if (p.amount == null) return { ok: false, error: "We couldn't read the amount paid in that message. Paste the full SMS from M-PESA." };
  if (!p.recipient) return { ok: false, error: "We couldn't read who was paid in that message. Paste the full, unedited SMS from M-PESA." };
  if (p.paidAt == null) return { ok: false, error: "We couldn't read the payment date and time in that message. Paste the full, unedited SMS from M-PESA." };
  if (p.direction === "received") return { ok: false, error: "That looks like a message received by the business. Paste the confirmation SMS on the phone that paid." };
  if (p.amount + 0.5 < amountDue) return { ok: false, error: `The message shows ${kes(p.amount)} but ${kes(amountDue)} is due. Please contact reception to settle the balance.` };
  const settings = await storage.getSettings();
  const maxAgeH = Math.max(1, Number(settings.mpesaMessageMaxAgeHours) || 24);
  if (p.paidAt != null) {
    if (Date.now() - p.paidAt > maxAgeH * 3600_000) return { ok: false, error: `That payment is older than ${maxAgeH} hours. Please contact reception.` };
    if (p.paidAt - Date.now() > 2 * 3600_000) return { ok: false, error: "The payment date in that message is in the future. Please paste the original message." };
  }
  const ref = normalizeRef(p.code);
  if (inFlight.has(ref)) return { ok: false, error: duplicateRefMessage(ref, "another booking being submitted right now") };
  const used = await findReferenceUse(ref);
  if (used) return { ok: false, error: `This M-Pesa code (${ref}) has already been used. Each payment can only be used once.` };
  return { ok: true, code: ref, amount: p.amount, paidAt: p.paidAt, payerName: p.counterpartyName, recipient: p.recipient };
}

export async function insertPayment(input: {
  kind: OnlinePayment["kind"]; targetRef: string; guestName: string; guestPhone: string; guestEmail: string | null;
  check: Extract<Check, { ok: true }>; amountDue: number; rawMessage: string; summary: string;
}): Promise<OnlinePayment> {
  const rows = await sql`INSERT INTO online_payments (kind, target_ref, guest_name, guest_phone, guest_email, mpesa_code, amount, amount_due, paid_at, payer_name, recipient, raw_message, status, summary, created_at)
    VALUES (${input.kind}, ${input.targetRef}, ${input.guestName}, ${input.guestPhone}, ${input.guestEmail}, ${input.check.code}, ${input.check.amount}, ${input.amountDue},
      ${input.check.paidAt}, ${input.check.payerName}, ${input.check.recipient}, ${input.rawMessage}, 'pending', ${input.summary}, ${Date.now()})
    RETURNING *` as any[];
  return rowToPayment(rows[0]);
}

async function upcomingShows(hold = "") {
  const { date, time } = nairobiNow();
  const shows = (await storage.listMovieShows())
    .filter((s) => s.status === "scheduled" && (s.showDate > date || (s.showDate === date && (s.endTime || s.startTime) >= time)))
    .sort((a, b) => (a.showDate + a.startTime).localeCompare(b.showDate + b.startTime));
  const bookings = await storage.listMovieSeatBookings(), plan = await movieSetup(), held = new Map<number, string[]>();
  for (const s of shows) held.set(s.id, await heldSeats(s.id, hold));
  return shows.map((s) => {
    const taken = bookings.filter((b) => b.showId === s.id && b.status !== "cancelled").map((b) => `${b.seatRow}${b.seatNumber}`), heldNow = held.get(s.id)!.filter((k) => !taken.includes(k)), room = allSeats(plan);
    return { id: s.id, name: s.name, showDate: s.showDate, startTime: s.startTime, endTime: s.endTime, ticketPrice: s.ticketPrice, notes: s.notes, takenSeats: taken, heldSeats: heldNow, freeSeats: room.filter((k) => !taken.includes(k) && !heldNow.includes(k)).length };
  });
}

// ---------- rooms ----------
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const nightsOf = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// Bookings that block a room: anything not cancelled / checked out (pending online payments hold the room too).
const blocks = (b: AccommodationBooking) => b.status !== "cancelled" && b.status !== "checked_out";
const overlaps = (b: AccommodationBooking, checkIn: string, checkOut: string) => b.checkIn < checkOut && b.checkOut > checkIn;
export const typeLabel = (t: string) => t.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

async function freeRooms(checkIn: string, checkOut: string): Promise<Room[]> {
  const [rooms, bookings, outside] = await Promise.all([storage.listRooms(), storage.listAccommodationBookings(), outsideTaken(checkIn, checkOut)]);
  // A room waiting for housekeeping can't be sold for today; later dates are fine.
  const today = nairobiNow().date;
  return rooms.filter((r) => r.status !== "maintenance" && !(r.status === "to_clean" && checkIn <= today) && !bookings.some((b) => b.roomId === r.id && blocks(b) && overlaps(b, checkIn, checkOut)) && !outside.some((o) => o.roomId === r.id));
}

// Guests choose a room category (type + price of the stay); the office sees the exact room assigned.
async function roomOptions(checkIn: string, checkOut: string) {
  const [all, free, prices] = await Promise.all([storage.listRooms(), freeRooms(checkIn, checkOut), roomPrices()]);
  const groups = new Map<string, { key: string; type: string; label: string; stayTotal: number; priceText: string; nights: Night[]; total: number; available: number }>();
  for (const r of all.filter((x) => x.status !== "maintenance")) {
    // The key carries the price of the stay, so a price that changes while the guest is typing is noticed when they submit.
    const nights = priceStay(r, prices, checkIn, checkOut), stay = stayTotal(nights); if (nights.some((x) => !(x.rate > 0))) continue; // no rate set yet
    const key = `${r.type}|${stay}`;
    const g = groups.get(key) ?? { key, type: r.type, label: typeLabel(r.type), stayTotal: stay, priceText: nightsText(nights), nights, total: 0, available: 0 };
    g.total += 1;
    if (free.some((f) => f.id === r.id)) g.available += 1;
    groups.set(key, g);
  }
  return Array.from(groups.values()).sort((a, b) => a.stayTotal - b.stayTotal || a.label.localeCompare(b.label));
}

function validateStay(s: any, checkIn: string, checkOut: string): string | null {
  const { date: today } = nairobiNow();
  if (!DATE_RE.test(checkIn) || !DATE_RE.test(checkOut)) return "Choose check-in and check-out dates.";
  if (checkIn < today) return "Check-in can't be in the past.";
  const nights = nightsOf(checkIn, checkOut);
  if (nights < 1) return "Check-out must be at least one night after check-in.";
  const maxN = s.publicRoomMaxNights || 30;
  if (nights > maxN) return `Online bookings are limited to ${maxN} nights. Please call reception for longer stays.`;
  const adv = s.publicRoomAdvanceDays || 365;
  if (checkIn > addDays(today, adv)) return `Rooms can be booked up to ${adv} days ahead.`;
  return null;
}
const payPercent = (s: any) => Math.min(100, Math.max(1, Number(s.publicRoomPayPercent) || 100));
const payNow = (s: any, total: number) => Math.ceil((total * payPercent(s)) / 100);

// ---------- public routes (register BEFORE requireAuth) ----------
// ---------- bar & restaurant bills paid from the guest pay link (#/pay/<token>) ----------
const billRef = (orderId: number) => `ORD-${orderId}`;
const TOKEN_RE = /^[a-f0-9]{24}$/;
export async function hasPendingBillPayment(orderId: number): Promise<boolean> {
  const rows = await sql`SELECT 1 FROM online_payments WHERE kind = 'bill' AND target_ref = ${billRef(orderId)} AND status = 'pending' LIMIT 1` as any[];
  return rows.length > 0;
}
async function orderByToken(token: unknown) {
  const t = typeof token === "string" ? token.trim().toLowerCase() : "";
  if (!TOKEN_RE.test(t)) return null;
  const rows = await sql`SELECT id FROM orders WHERE pay_token = ${t} LIMIT 1` as any[];
  return rows[0] ? (await storage.getOrder(Number(rows[0].id))) ?? null : null;
}
async function ensureToken(table: "orders" | "tables", id: number, current: string | null | undefined): Promise<string> {
  if (current) return current;
  const t = randomBytes(12).toString("hex");
  if (table === "orders") await sql`UPDATE orders SET pay_token = ${t} WHERE id = ${id} AND pay_token IS NULL`;
  else await sql`UPDATE tables SET pay_token = ${t} WHERE id = ${id} AND pay_token IS NULL`;
  const rows = (table === "orders" ? await sql`SELECT pay_token FROM orders WHERE id = ${id}` : await sql`SELECT pay_token FROM tables WHERE id = ${id}`) as any[];
  return rows[0]?.pay_token ?? t;
}
// What a patron sees when picking their bill: no full names or phone numbers, just enough to recognise it.
async function publicBillList(rows: any[]) {
  const bills = [];
  for (const r of rows) {
    const id = Number(r.id);
    const items = await storage.listOrderItems(id);
    const summary = items.slice(0, 3).map((i) => `${i.itemName} × ${i.quantity}`).join(", ") + (items.length > 3 ? ` +${items.length - 3} more` : "");
    const first = String(r.customer_name ?? "").trim().split(/\s+/)[0] || null;
    bills.push({ token: await ensureToken("orders", id, r.pay_token), ref: billRef(id), outletName: outletName(r.outlet), total: Number(r.total_amount),
      orderDate: r.order_date, createdAt: Number(r.created_at), pending: await hasPendingBillPayment(id), label: first, itemsSummary: summary });
  }
  return bills;
}
const outletName = (o: string) => (o === "bar" ? "Bar" : "Restaurant");
// Customer visits (C-000001): one bill across bar and restaurant orders.
async function publicCustomerList(list: PosCustomer[]) {
  const bills = [];
  for (const c of list) {
    const b = await customerBill(c), owed = await billDue(c, b.balance);
    if (!(owed.due > 0)) continue;
    const items = b.orders.flatMap((o) => o.items);
    const summary = items.slice(0, 3).map((i) => `${i.itemName} × ${i.quantity}`).join(", ") + (items.length > 3 ? ` +${items.length - 3} more` : "");
    const outlets = Array.from(new Set(b.orders.filter((o) => o.net > 0).map((o) => outletName(o.outlet))));
    bills.push({ token: await ensureCustomerToken(c), ref: c.customerNo, outletName: outlets.join(" & ") || "Bar & Restaurant", total: owed.due,
      orderDate: new Date(c.createdAt + 3 * 3600_000).toISOString().slice(0, 10), createdAt: c.createdAt, pending: await hasPendingCustomerPayment(c),
      label: String(c.name ?? "").trim().split(/\s+/)[0] || null, itemsSummary: summary });
  }
  return bills;
}
async function publicCustomerBill(c: PosCustomer) {
  const b = await customerBill(c), owed = await billDue(c, b.balance);
  const pendingRows = await sql`SELECT mpesa_code, amount FROM online_payments WHERE kind = 'bill' AND target_ref = ${c.customerNo} AND status = 'pending' ORDER BY created_at DESC LIMIT 1` as any[];
  const shown = b.orders.filter((o) => o.net > 0);
  const outlets = Array.from(new Set(shown.map((o) => outletName(o.outlet))));
  return {
    ref: c.customerNo, outlet: "both", outletName: outlets.join(" & ") || "Bar & Restaurant", reference: c.tableName,
    orderDate: new Date(c.createdAt + 3 * 3600_000).toISOString().slice(0, 10),
    status: c.status === "open" ? "open" : c.status === "settled" ? "paid" : "closed",
    total: owed.due, billTotal: b.total, paid: b.paid, deposit: owed.deposit,
    items: shown.flatMap((o) => o.items.map((i) => ({ name: i.itemName, quantity: i.quantity, subtotal: i.subtotal }))),
    orders: shown.map((o) => ({ orderNo: o.orderNo, outletName: outletName(o.outlet), time: timeLabel(o.orderedAt ?? o.createdAt), servedBy: o.servedByName, total: o.net,
      items: o.items.map((i) => ({ name: i.itemName, quantity: i.quantity, subtotal: i.subtotal })) })),
    pending: pendingRows[0] ? { mpesaCode: pendingRows[0].mpesa_code, amount: Number(pendingRows[0].amount) } : null,
    paidReference: null, reviewUrl: c.status === "settled" ? await visitReviewLink("c", c.id) : null,
  };
}
const billSummary = (o: { outlet: string; reference: string | null }) => `${outletName(o.outlet)} bill${o.reference ? ` — ${o.reference}` : ""}`;

export function registerPublicBookingRoutes(app: Express) {
  registerPhoneCodeRoutes(app);
  app.get("/book", (_req, res) => res.redirect(302, "/#/book"));
  app.get("/movies", (_req, res) => res.redirect(302, "/#/movies")); // the address on the movie room QR code

  // Guest view of one bill (no login) — reached only through the secret link staff share.
  app.get("/api/public/bill/:token", rateLimit(60, 15 * 60_000), async (req, res) => {
    try {
      const cust = await customerByToken(req.params.token);
      if (cust) return res.json(await publicCustomerBill(cust));
      const o = await orderByToken(req.params.token);
      if (!o) return res.status(404).json({ error: "This payment link is not valid. Please ask our staff for a new one." });
      const items = await storage.listOrderItems(o.id);
      const pendingRows = await sql`SELECT mpesa_code, amount FROM online_payments WHERE kind = 'bill' AND target_ref = ${billRef(o.id)} AND status = 'pending' ORDER BY created_at DESC LIMIT 1` as any[];
      res.json({
        ref: billRef(o.id), outlet: o.outlet, outletName: outletName(o.outlet), reference: o.reference, orderDate: o.orderDate,
        status: o.status, total: o.totalAmount,
        items: items.map((i) => ({ name: i.itemName, quantity: i.quantity, subtotal: i.subtotal })),
        pending: pendingRows[0] ? { mpesaCode: pendingRows[0].mpesa_code, amount: Number(pendingRows[0].amount) } : null,
        paidReference: o.status === "paid" ? o.paymentReference : null, reviewUrl: o.status === "paid" ? await orderReviewLink(o) : null,
      });
    } catch (err: any) {
      console.error("[public-bill] view failed:", err);
      res.status(500).json({ error: "Couldn't load the bill. Please try again." });
    }
  });

  // Counter QR for the bar or restaurant (no login): open bills with no table, for patrons not seated.
  app.get("/api/public/outlet-bills/:token", rateLimit(60, 15 * 60_000), async (req, res) => {
    try {
      const tk = String(req.params.token ?? "").trim().toLowerCase();
      if (!TOKEN_RE.test(tk)) return res.status(404).json({ error: "This QR code is not valid. Please ask our staff." });
      const row = (await sql`SELECT outlet FROM outlet_pay_tokens WHERE token = ${tk} LIMIT 1` as any[])[0];
      if (!row) return res.status(404).json({ error: "This QR code is not valid. Please ask our staff." });
      const names = (await storage.listTables()).map((t) => t.name.trim().toLowerCase());
      const since = Date.now() - 24 * 3600_000; // today's bills only, so old open bills aren't listed
      const rows = (await sql`SELECT id, outlet, reference, order_date, total_amount, created_at, pay_token, customer_name FROM orders
        WHERE status = 'open' AND total_amount > 0 AND outlet = ${row.outlet} AND created_at >= ${since} AND customer_id IS NULL
        ORDER BY created_at DESC LIMIT 40` as any[]).filter((r) => !r.reference || !names.includes(String(r.reference).trim().toLowerCase()));
      const custIds = (await sql`SELECT DISTINCT c.id FROM pos_customers c JOIN orders o ON o.customer_id = c.id
        WHERE c.status = 'open' AND c.table_id IS NULL AND o.outlet = ${row.outlet} AND c.created_at >= ${since} LIMIT 40` as any[]).map((r) => Number(r.id));
      const custs = [];
      for (const id of custIds) { const c = await getCustomer(id); if (c) custs.push(c); }
      custs.sort((a, b) => b.createdAt - a.createdAt);
      res.json({ tableName: outletName(row.outlet), bills: [...await publicCustomerList(custs), ...await publicBillList(rows)] });
    } catch (err: any) {
      console.error("[public-bill] outlet lookup failed:", err);
      res.status(500).json({ error: "Couldn't load the bills. Please try again." });
    }
  });

  // Table QR (no login): the open bill(s) for that table, so a walk-in patron can pick theirs and pay.
  app.get("/api/public/table-bills/:token", rateLimit(60, 15 * 60_000), async (req, res) => {
    try {
      const tk = String(req.params.token ?? "").trim().toLowerCase();
      if (!TOKEN_RE.test(tk)) return res.status(404).json({ error: "This QR code is not valid. Please ask our staff." });
      const t = (await sql`SELECT id, name, outlet FROM tables WHERE pay_token = ${tk} LIMIT 1` as any[])[0];
      if (!t) return res.status(404).json({ error: "This QR code is not valid. Please ask our staff." });
      const rows = await sql`SELECT id, outlet, reference, order_date, total_amount, created_at, pay_token, customer_name FROM orders
        WHERE status = 'open' AND total_amount > 0 AND LOWER(TRIM(COALESCE(reference, ''))) = LOWER(TRIM(${t.name})) AND customer_id IS NULL
        ORDER BY created_at DESC LIMIT 20` as any[];
      const custs = (await sql`SELECT id FROM pos_customers WHERE status = 'open' AND table_id = ${t.id} ORDER BY created_at DESC LIMIT 20` as any[]);
      const list = [];
      for (const r of custs) { const c = await getCustomer(Number(r.id)); if (c) list.push(c); }
      const bills = [...await publicCustomerList(list), ...await publicBillList(rows)];
      res.json({ tableName: t.name, bills });
    } catch (err: any) {
      console.error("[public-bill] table lookup failed:", err);
      res.status(500).json({ error: "Couldn't load the bill. Please try again." });
    }
  });

  // Guest pastes the M-Pesa SMS for the bill. Nothing is marked paid until staff verify it.
  app.post("/api/public/bill-payments", rateLimit(120, 15 * 60_000), async (req, res) => {
    let lockedCode: string | null = null;
    try {
      const b = req.body ?? {};
      const cust = await customerByToken(b.token);
      if (cust) {
        if (cust.status === "settled") return res.status(409).json({ error: "This bill has already been paid. Thank you." });
        if (cust.status !== "open") return res.status(409).json({ error: "This bill is closed. Please ask our staff." });
        const bill = await billDue(cust);
        if (!(bill.due > 0)) return res.status(409).json({ error: "This bill has nothing to pay right now. Please ask our staff." });
        if (await hasPendingCustomerPayment(cust)) return res.status(409).json({ error: "A payment for this bill is already waiting for our staff to confirm." });
        const guestName = str(b.guestName, 80) || cust.name || "";
        const guestPhone = cleanPhone(b.guestPhone);
        if (guestName.length < 2) return res.status(400).json({ error: "Enter your name." });
        if (!PHONE_RE.test(guestPhone)) return res.status(400).json({ error: "Enter a valid Kenyan mobile number, e.g. 0712 345 678." });
        const c = await checkMpesa(b.mpesaMessage, bill.due);
        if (!c.ok) return res.status(400).json({ error: c.error });
        lockedCode = c.code;
        inFlight.add(lockedCode);
        const summary = `Bill ${cust.customerNo}${cust.tableName ? ` — ${cust.tableName}` : ""}`;
        await insertPayment({ kind: "bill", targetRef: cust.customerNo, guestName, guestPhone, guestEmail: cust.email ?? null, check: c, amountDue: bill.balance, rawMessage: str(b.mpesaMessage, 1000), summary });
        if (!cust.phone || !cust.name) await sql`UPDATE pos_customers SET phone = COALESCE(phone, ${guestPhone}), name = COALESCE(name, ${guestName}) WHERE id = ${cust.id}`;
        void notifyModuleUsers("bar-restaurant", { category: "booking", title: `Bill paid by M-Pesa — verify ${c.code}`, body: `${guestName}: ${summary}, ${kes(c.amount)} of ${kes(bill.balance)}. Verify it under Online bookings & payments.`, linkPath: "/online-bookings" });
        const s = await storage.getSettings();
        void sendSms({ source: "Online payment", settings: s, to: guestPhone, message: `Hi ${firstName(guestName)}, we received your M-Pesa ${c.code} for ${summary} (${kes(c.amount)}). Our staff will confirm it shortly. - ${s.hotelName}` }).catch(() => {});
        return res.status(201).json({ ref: cust.customerNo, status: "pending", summary, amount: c.amount, mpesaCode: c.code });
      }
      const o = await orderByToken(b.token);
      if (!o) return res.status(404).json({ error: "This payment link is not valid. Please ask our staff for a new one." });
      if (o.status === "paid") return res.status(409).json({ error: "This bill has already been paid. Thank you." });
      if (o.status !== "open") return res.status(409).json({ error: "This bill is closed. Please ask our staff." });
      if (!(o.totalAmount > 0)) return res.status(409).json({ error: "This bill has no items yet. Please ask our staff." });
      if (await hasPendingBillPayment(o.id)) return res.status(409).json({ error: "A payment for this bill is already waiting for our staff to confirm." });
      const guestName = str(b.guestName, 80) || o.customerName || "";
      const guestPhone = cleanPhone(b.guestPhone);
      if (guestName.length < 2) return res.status(400).json({ error: "Enter your name." });
      if (!PHONE_RE.test(guestPhone)) return res.status(400).json({ error: "Enter a valid Kenyan mobile number, e.g. 0712 345 678." });
      const c = await checkMpesa(b.mpesaMessage, o.totalAmount);
      if (!c.ok) return res.status(400).json({ error: c.error });
      lockedCode = c.code;
      inFlight.add(lockedCode);
      const ref = billRef(o.id);
      const summary = billSummary(o);
      await insertPayment({ kind: "bill", targetRef: ref, guestName, guestPhone, guestEmail: o.customerEmail ?? null, check: c, amountDue: o.totalAmount, rawMessage: str(b.mpesaMessage, 1000), summary });
      if (!o.customerPhone || !o.customerName) {
        await storage.updateOrder(o.id, { customerPhone: o.customerPhone || guestPhone, customerName: o.customerName || guestName } as any);
      }
      void notifyModuleUsers("bar-restaurant", { category: "booking", title: `Bill paid by M-Pesa — verify ${c.code}`, body: `${guestName}: ${summary}, ${kes(c.amount)} of ${kes(o.totalAmount)}. Verify it under Online bookings & payments.`, linkPath: "/online-bookings" });
      const s = await storage.getSettings();
      void sendSms({ source: "Online payment", settings: s, to: guestPhone, message: `Hi ${firstName(guestName)}, we received your M-Pesa ${c.code} for ${summary} (${kes(c.amount)}). Our staff will confirm it shortly. - ${s.hotelName}` }).catch(() => {});
      res.status(201).json({ ref, status: "pending", summary, amount: c.amount, mpesaCode: c.code });
    } catch (err: any) {
      if (/duplicate key|unique/i.test(String(err?.message))) return res.status(409).json({ error: "This M-Pesa code has already been used. Each payment can only be used once." });
      console.error("[public-bill] payment failed:", err);
      res.status(500).json({ error: "Payment submission failed. Please try again or ask our staff." });
    } finally { if (lockedCode) inFlight.delete(lockedCode); }
  });

  app.get("/api/public/booking-info", async (_req, res) => {
    try {
      const s = await storage.getSettings(), rule = await ruleAt();
      res.json({ roomCancelRule: rule ? ruleText(rule.rooms, "arrival") : null,
        hotelName: s.hotelName, hotelPhone: s.hotelPhone, hotelEmail: s.hotelEmail,
        movieEnabled: !!s.publicMovieBookingEnabled, tableEnabled: !!s.publicTableBookingEnabled, roomEnabled: !!s.publicRoomBookingEnabled,
        roomPayPercent: payPercent(s), roomMaxNights: s.publicRoomMaxNights || 30, roomAdvanceDays: s.publicRoomAdvanceDays || 365,
        roomCheckInTime: s.publicRoomCheckInTime || "14:00", roomCheckOutTime: s.publicRoomCheckOutTime || "10:00", roomMaxGuests: 2,
        mpesa: { type: s.mpesaPaymentType || "till", number: s.mpesaNumber || null, accountNumber: s.mpesaAccountNumber || null, businessName: s.mpesaBusinessName || s.hotelName },
        tableDeposit: Number(s.publicTableDeposit) || 0, tableMaxParty: s.publicTableMaxParty || 12,
        tableOpenTime: s.publicTableOpenTime || "07:00", tableCloseTime: s.publicTableCloseTime || "22:00",
        phoneCode: phoneCodeNeeded(s), movieMaxSeats: s.publicMovieMaxSeats || 6, note: s.publicBookingNote || null,
        today: nairobiNow().date,
      });
    } catch { res.status(500).json({ error: "Booking is unavailable right now." }); }
  });

  app.get("/api/public/movie-shows", async (req, res) => {
    try {
      // Scheduled shows are always viewable; seat booking itself is gated by publicMovieBookingEnabled.
      res.json(await upcomingShows(String(req.query.hold ?? "")));
    } catch { res.status(500).json({ error: "Shows are unavailable right now." }); }
  });

  app.get("/api/public/room-availability", rateLimit(60, 10 * 60_000), async (req, res) => {
    try {
      const s = await storage.getSettings();
      const checkIn = str(req.query.checkIn, 10);
      const checkOut = str(req.query.checkOut, 10);
      const bad = validateStay(s, checkIn, checkOut);
      if (bad) return res.status(400).json({ error: bad });
      const nights = nightsOf(checkIn, checkOut);
      res.json({ checkIn, checkOut, nights, options: (await roomOptions(checkIn, checkOut)).map(({ nights: _n, ...o }) => ({ ...o, payNow: payNow(s, o.stayTotal) })) });
    } catch { res.status(500).json({ error: "Room availability is unavailable right now." }); }
  });

  app.post("/api/public/room-bookings", rateLimit(8, 15 * 60_000), onePerPhone(async (req, res) => {
    let lockedCode: string | null = null;
    try {
      const s = await storage.getSettings();
      if (!s.publicRoomBookingEnabled) return res.status(403).json({ error: "Online room booking is currently closed. Please contact reception." });
      const b = req.body ?? {};
      const guestName = str(b.guestName, 80);
      const guestPhone = cleanPhone(b.guestPhone);
      const guestEmail = str(b.guestEmail, 120) || null;
      const checkIn = str(b.checkIn, 10);
      const checkOut = str(b.checkOut, 10);
      const guests = Math.floor(Number(b.guests)) || 1;
      const notes = str(b.notes, 300) || null;
      if (guestName.length < 2) return res.status(400).json({ error: "Enter your name." });
      if (!PHONE_RE.test(guestPhone)) return res.status(400).json({ error: "Enter a valid Kenyan mobile number, e.g. 0712 345 678." });
      if (guestEmail && !EMAIL_RE.test(guestEmail)) return res.status(400).json({ error: "Enter a valid email address or leave it blank." });
      if (guests < 1 || guests > 2) return res.status(400).json({ error: "A room takes up to 2 guests. Book another room for more guests." });
      const bad = validateStay(s, checkIn, checkOut);
      if (bad) return res.status(400).json({ error: bad });
      const type = str(b.roomOption, 120).split("|")[0], option = (await roomOptions(checkIn, checkOut)).find((o) => o.key === str(b.roomOption, 120));
      if (!option) return res.status(409).json({ error: "The price or the rooms for those dates have changed. Please choose the room again." });
      const prices = await roomPrices();
      const pick = () => freeRooms(checkIn, checkOut).then((rs) => rs.filter((r) => r.type === type && stayTotal(priceStay(r, prices, checkIn, checkOut)) === option.stayTotal).sort((a, z) => a.name.localeCompare(z.name))[0]);
      if (!(await pick())) return res.status(409).json({ error: "That room type is no longer available for those dates. Please choose another." });
      const nights = nightsOf(checkIn, checkOut);
      const total = option.stayTotal, rate = Math.round((total / nights) * 100) / 100;
      const due = payNow(s, total);
      const capped = await unpaidLimitError(s, guestPhone);
      if (capped) return res.status(409).json({ error: capped });
      const unproved = phoneCodeError(s, guestPhone, b.phoneProof);
      if (unproved) return res.status(403).json({ error: unproved });
      const check = await checkMpesa(b.mpesaMessage, due);
      if (!check.ok) return res.status(400).json({ error: check.error });
      lockedCode = check.code;
      inFlight.add(lockedCode);

      const ref = genRef("RMS");
      const label = typeLabel(type);
      const summary = `${label} room — ${nights} night${nights > 1 ? "s" : ""}, ${checkIn} to ${checkOut}, ${guests} guest${guests > 1 ? "s" : ""}`;
      const payment = await insertPayment({ kind: "room", targetRef: ref, guestName, guestPhone, guestEmail, check, amountDue: due, rawMessage: str(b.mpesaMessage, 1000), summary });
      try {
        await oneAtATime(async () => {
        const room = await pick(); // re-check right before writing
        if (!room) throw Object.assign(new Error("That room type is no longer available for those dates. Please choose another."), { status: 409 });
        await storage.createAccommodationBooking({
          roomId: room.id, guestName, guestPhone, guestEmail, checkIn, checkOut, rate, nightly: JSON.stringify(option.nights), totalAmount: total, amountPaid: 0,
          paymentMethod: "mpesa", paymentReference: null, status: "pending_payment", numberOfGuests: guests,
          notes: `Online booking ${ref} — M-Pesa ${check.code} (${kes(check.amount)}) awaiting office verification${notes ? ` | Guest note: ${notes}` : ""}`,
          bookingRef: ref, source: "online", createdAt: Date.now(),
        } as any);
        });
      } catch (err: any) {
        await sql`DELETE FROM online_payments WHERE id = ${payment.id}`;
        return res.status(err?.status ?? 500).json({ error: err?.status ? err.message : "Booking failed. Please try again." });
      }
      void notifyModuleUsers("accommodation", { category: "booking", title: `Online room booking — verify M-Pesa ${check.code}`, body: `${guestName}: ${summary}. Paid ${kes(check.amount)} of ${kes(total)}.`, linkPath: "/online-bookings" });
      void sendSms({ source: "Online booking", settings: s, to: guestPhone, message: `Hi ${firstName(guestName)}, we received your room booking ${ref}: ${summary}. M-Pesa ${check.code} is being verified; we'll text you once confirmed. - ${s.hotelName}` }).catch(() => {});
      res.status(201).json({ ref, status: "pending", summary, amount: check.amount, mpesaCode: check.code });
    } catch (err: any) {
      if (/duplicate key|unique/i.test(String(err?.message))) return res.status(409).json({ error: "This M-Pesa code has already been used. Each payment can only be used once." });
      console.error("[public-booking] room booking failed:", err);
      res.status(500).json({ error: "Booking failed. Please try again or contact reception." });
    } finally { if (lockedCode) inFlight.delete(lockedCode); }
  }));

  // Asked by the booking page as soon as the phone number is typed, so nobody pays for a booking we would refuse.
  app.get("/api/public/booking-limit", rateLimit(600, 10 * 60_000), async (req, res) => {
    try {
      const phone = cleanPhone(req.query.phone);
      res.json({ message: PHONE_RE.test(phone) ? await unpaidLimitError(await storage.getSettings(), phone) : null });
    } catch { res.json({ message: null }); } // the booking itself is still checked on submit
  });

  app.get("/api/public/booking-status", rateLimit(30, 10 * 60_000), async (req, res) => {
    const ref = str(req.query.ref, 40).toUpperCase();
    const phone = cleanPhone(req.query.phone).slice(-9);
    if (!ref || phone.length < 9) return res.status(400).json({ error: "Enter your booking reference and phone number." });
    const rows = await sql`SELECT * FROM online_payments WHERE UPPER(target_ref) = ${ref} ORDER BY id DESC LIMIT 1` as any[];
    const p = rows[0] ? rowToPayment(rows[0]) : null;
    if (!p || p.guestPhone.slice(-9) !== phone) return res.status(404).json({ error: "No booking found for that reference and phone number." });
    res.json({ ref: p.targetRef, kind: p.kind, status: p.status, summary: p.summary, note: p.status === "rejected" ? p.reviewNote : null });
  });

  app.post("/api/public/movie-bookings", rateLimit(120, 15 * 60_000), onePerPhone(async (req, res) => {
    let lockedCode: string | null = null;
    try {
      const s = await storage.getSettings();
      if (!s.publicMovieBookingEnabled) return res.status(403).json({ error: "Online movie booking is currently closed. Please contact reception." });
      const b = req.body ?? {};
      const guestName = str(b.guestName, 80);
      const guestPhone = cleanPhone(b.guestPhone);
      const guestEmail = str(b.guestEmail, 120) || null;
      if (guestName.length < 2) return res.status(400).json({ error: "Enter your name." });
      if (!PHONE_RE.test(guestPhone)) return res.status(400).json({ error: "Enter a valid Kenyan mobile number, e.g. 0712 345 678." });
      if (guestEmail && !EMAIL_RE.test(guestEmail)) return res.status(400).json({ error: "Enter a valid email address or leave it blank." });
      const showId = Number(b.showId);
      const seats: SeatAsk[] = Array.isArray(b.seats) ? b.seats.map((x: any) => ({ row: String(x?.row ?? ""), number: Number(x?.number), kind: x?.kind ? String(x.kind) : null })) : [];
      const maxSeats = s.publicMovieMaxSeats || 6;
      if (seats.length === 0) return res.status(400).json({ error: "Select at least one seat." });
      if (seats.length > maxSeats) return res.status(400).json({ error: `You can book up to ${maxSeats} seats online.` });
      const hold = str(b.holdToken, 40), full = await storage.getMovieShow(showId), show = (await upcomingShows(hold)).find((x) => x.id === showId);
      if (!show || !full) return res.status(400).json({ error: "That show is no longer available for booking." });
      const clash = seats.find((x) => show.takenSeats.includes(`${x.row}${x.number}`));
      if (clash) return res.status(409).json({ error: `Seat ${clash.row}${clash.number} has just been taken. Please choose another seat.` });
      const sale = await seatSale(full, seats, hold), snacks = await readSnacks(b.snacks);
      const amountDue = sale.reduce((a, x) => a + x.price, 0) + snacks.total;
      const capped = await unpaidLimitError(s, guestPhone);
      if (capped) return res.status(409).json({ error: capped });
      const unproved = phoneCodeError(s, guestPhone, b.phoneProof);
      if (unproved) return res.status(403).json({ error: unproved });
      const check = await checkMpesa(b.mpesaMessage, amountDue);
      if (!check.ok) return res.status(400).json({ error: check.error });
      lockedCode = check.code;
      inFlight.add(lockedCode);

      const bookingRef = genRef("MOV");
      const seatCodes = seats.map((x) => `${x.row}${x.number}`).sort();
      const summary = `${show.name} — Seat${seatCodes.length > 1 ? "s" : ""} ${seatCodes.join(", ")} (${show.showDate} ${show.startTime})${snacks.items.length ? ` with ${snacks.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}` : ""}`;
      const payment = await insertPayment({ kind: "movie", targetRef: bookingRef, guestName, guestPhone, guestEmail, check, amountDue, rawMessage: str(b.mpesaMessage, 1000), summary });
      const createdIds: number[] = [];
      try {
        // Re-check seats right before writing (another guest may have just booked).
        const live = await storage.listMovieSeatBookings();
        const taken = seats.find((x) => live.some((l) => l.showId === showId && l.status !== "cancelled" && l.seatRow === x.row && l.seatNumber === x.number));
        if (taken) throw Object.assign(new Error(`Seat ${taken.row}${taken.number} has just been taken. Please choose another seat.`), { status: 409 });
        for (const seat of sale) {
          const row = await storage.createMovieSeatBooking({
            showId, seatRow: seat.row, seatNumber: seat.number, guestName, guestPhone, guestEmail, ticketPrice: seat.price, ticketType: seat.kind,
            amountPaid: 0, paymentMethod: "mpesa", paymentReference: check.code, status: "booked", bookingRef,
            notes: "Online booking — M-Pesa payment awaiting office verification", createdAt: Date.now(),
          } as any);
          createdIds.push(row.id);
        }
        if (snacks.items.length) await saveSnacks(bookingRef, showId, { name: guestName, phone: guestPhone }, snacks);
        if (hold) await dropHold(hold);
      } catch (err: any) {
        for (const id of createdIds) await storage.updateMovieSeatBooking(id, { status: "cancelled" } as any).catch(() => {});
        await sql`DELETE FROM online_payments WHERE id = ${payment.id}`;
        return res.status(err?.status ?? 500).json({ error: err?.message ?? "Booking failed. Please try again." });
      }

      void notifyModuleUsers("movie-room", { category: "booking", title: `Online movie booking — verify M-Pesa ${check.code}`, body: `${guestName}: ${summary}. Paid ${kes(check.amount)}.`, linkPath: "/online-bookings" });
      void sendSms({ source: "Online booking", settings: s, to: guestPhone, message: `Hi ${firstName(guestName)}, we received your Movie Room booking ${bookingRef}: ${summary}. M-Pesa ${check.code} is being verified; we'll text you once confirmed. - ${s.hotelName}` }).catch(() => {});
      res.status(201).json({ ref: bookingRef, status: "pending", summary, amount: check.amount, mpesaCode: check.code, ticketUrl: await ticketLink(bookingRef) });
    } catch (err: any) {
      if (err instanceof ShopError) return res.status(err.status).json({ error: err.message });
      if (/duplicate key|unique/i.test(String(err?.message))) return res.status(409).json({ error: "This M-Pesa code has already been used. Each payment can only be used once." });
      console.error("[public-booking] movie booking failed:", err);
      res.status(500).json({ error: "Booking failed. Please try again or contact reception." });
    } finally { if (lockedCode) inFlight.delete(lockedCode); }
  }));

  app.post("/api/public/table-reservations", rateLimit(8, 15 * 60_000), onePerPhone(async (req, res) => {
    let lockedCode: string | null = null;
    try {
      const s = await storage.getSettings();
      if (!s.publicTableBookingEnabled) return res.status(403).json({ error: "Online table reservations are currently closed. Please contact reception." });
      const b = req.body ?? {};
      const guestName = str(b.guestName, 80);
      const guestPhone = cleanPhone(b.guestPhone);
      const guestEmail = str(b.guestEmail, 120) || null;
      const outlet = b.outlet === "bar" ? "bar" : "restaurant";
      const date = str(b.date, 10);
      const time = str(b.time, 5);
      const partySize = Math.floor(Number(b.partySize));
      const notes = str(b.notes, 300) || null;
      const { date: today, time: nowTime } = nairobiNow();
      const maxParty = s.publicTableMaxParty || 12;
      const open = s.publicTableOpenTime || "07:00";
      const close = s.publicTableCloseTime || "22:00";
      if (guestName.length < 2) return res.status(400).json({ error: "Enter your name." });
      if (!PHONE_RE.test(guestPhone)) return res.status(400).json({ error: "Enter a valid Kenyan mobile number, e.g. 0712 345 678." });
      if (guestEmail && !EMAIL_RE.test(guestEmail)) return res.status(400).json({ error: "Enter a valid email address or leave it blank." });
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) return res.status(400).json({ error: "Choose today or a future date." });
      const maxDate = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
      if (date > maxDate) return res.status(400).json({ error: "Reservations can be made up to 90 days ahead." });
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || time < open || time > close) return res.status(400).json({ error: `Choose a time between ${open} and ${close}.` });
      if (date === today && time <= nowTime) return res.status(400).json({ error: "That time has already passed today." });
      if (!(partySize >= 1 && partySize <= maxParty)) return res.status(400).json({ error: `Party size must be between 1 and ${maxParty}. For larger groups please call reception.` });

      const capped = await unpaidLimitError(s, guestPhone);
      if (capped) return res.status(409).json({ error: capped });
      const unproved = phoneCodeError(s, guestPhone, b.phoneProof);
      if (unproved) return res.status(403).json({ error: unproved });
      const deposit = Math.max(0, Number(s.publicTableDeposit) || 0);
      let check: Extract<Check, { ok: true }> | null = null;
      if (deposit > 0) {
        const c = await checkMpesa(b.mpesaMessage, deposit);
        if (!c.ok) return res.status(400).json({ error: c.error });
        check = c;
        lockedCode = c.code;
        inFlight.add(lockedCode);
      }
      const ref = genRef("TBL");
      const outletLabel = outlet === "bar" ? "Bar" : "Restaurant";
      const summary = `${outletLabel} table for ${partySize} — ${date} ${time}`;
      let payment: OnlinePayment | null = null;
      if (check) payment = await insertPayment({ kind: "table", targetRef: ref, guestName, guestPhone, guestEmail, check, amountDue: deposit, rawMessage: str(b.mpesaMessage, 1000), summary });
      try {
        await sql`INSERT INTO table_reservations (reservation_ref, outlet, guest_name, guest_phone, guest_email, reservation_date, reservation_time, party_size, notes, status, source, deposit_amount, deposit_paid, payment_reference, created_at)
          VALUES (${ref}, ${outlet}, ${guestName}, ${guestPhone}, ${guestEmail}, ${date}, ${time}, ${partySize}, ${notes}, 'awaiting_verification', 'online', ${deposit}, 0, ${check?.code ?? null}, ${Date.now()})`;
      } catch (err) {
        if (payment) await sql`DELETE FROM online_payments WHERE id = ${payment.id}`;
        throw err;
      }
      void notifyModuleUsers("bar-restaurant", { category: "booking", title: check ? `Table reservation — verify M-Pesa ${check.code}` : "New online table reservation", body: `${guestName}: ${summary}.${check ? ` Deposit ${kes(check.amount)}.` : " Confirm or decline it."}`, linkPath: check ? "/online-bookings" : "/online-bookings/reservations" });
      void sendSms({ source: "Online booking", settings: s, to: guestPhone, message: `Hi ${firstName(guestName)}, we received your table reservation ${ref}: ${summary}.${check ? ` M-Pesa ${check.code} is being verified; we'll` : " We'll"} text you once confirmed. - ${s.hotelName}` }).catch(() => {});
      res.status(201).json({ ref, status: "pending", summary, amount: check?.amount ?? 0, mpesaCode: check?.code ?? null });
    } catch (err: any) {
      if (/duplicate key|unique/i.test(String(err?.message))) return res.status(409).json({ error: "This M-Pesa code has already been used. Each payment can only be used once." });
      console.error("[public-booking] table reservation failed:", err);
      res.status(500).json({ error: "Reservation failed. Please try again or contact reception." });
    } finally { if (lockedCode) inFlight.delete(lockedCode); }
  }));
}

// ---------- booking holds ----------
const HELD_KINDS = ["room", "movie"];
const SEAT_RELEASED_NOTE = "Online booking — hold ended before the payment was verified";
const holdHours = (s: any) => { const h = Number(s.onlineHoldHours ?? 12); return Number.isFinite(h) && h > 0 ? h : 0; };

/** Frees rooms and movie seats whose M-Pesa payment nobody verified in time. The payment itself stays "To verify". */
export async function releaseExpiredHolds(): Promise<number> {
  const hours = holdHours(await storage.getSettings());
  if (!hours) return 0;
  const due = await sql`SELECT * FROM online_payments WHERE status = 'pending' AND hold_released_at IS NULL AND kind IN ${sql(HELD_KINDS)} AND created_at < ${Date.now() - hours * 3600_000} ORDER BY id` as any[];
  let released = 0;
  for (const row of due) {
    const p = rowToPayment(row);
    const done = await sql.begin(async (tx: any) => {
      // Lock the payment so it can't be verified or rejected halfway through.
      const still = await tx`SELECT id FROM online_payments WHERE id = ${p.id} AND status = 'pending' AND hold_released_at IS NULL FOR UPDATE`;
      if (!still.length) return false;
      const freed = p.kind === "room"
        ? await tx`UPDATE accommodation_bookings SET status = 'cancelled', notes = COALESCE(notes, '') || ${` | Hold ended after ${hours} hours without verification`} WHERE booking_ref = ${p.targetRef} AND status = 'pending_payment' AND amount_paid = 0 RETURNING id`
        : await tx`UPDATE movie_seat_bookings SET status = 'cancelled', notes = ${SEAT_RELEASED_NOTE} WHERE booking_ref = ${p.targetRef} AND status = 'booked' AND amount_paid = 0 RETURNING id`;
      if (!freed.length) return false; // staff already handled the booking
      await tx`UPDATE online_payments SET hold_released_at = ${Date.now()} WHERE id = ${p.id}`;
      return true;
    });
    if (!done) continue;
    released += 1;
    const what = p.kind === "room" ? "room is" : "seats are";
    void notifyModuleUsers(KIND_MODULE[p.kind], { category: "booking", title: `Booking hold ended — M-Pesa ${p.mpesaCode} not verified`, body: `${p.guestName}: ${p.summary}. The ${what} open for booking again. If the money was received, you can still verify it.`, linkPath: "/online-bookings" });
  }
  return released;
}

/** Puts a released booking back when its payment is verified late. Returns an error when the space has since been taken. */
async function restoreHold(p: OnlinePayment): Promise<string | null> {
  if (p.kind === "room") {
    const bk = (await storage.listAccommodationBookings()).find((x) => x.bookingRef === p.targetRef);
    if (!bk) return "This room booking was deleted. Reject the payment instead and refund the guest if needed.";
    if (bk.status !== "cancelled") return null;
    const rooms = await storage.listRooms();
    const own = rooms.find((r) => r.id === bk.roomId);
    const free = (await freeRooms(bk.checkIn, bk.checkOut)).filter((r) => r.id === bk.roomId || (own && r.type === own.type && r.rate === own.rate))
      .sort((a, z) => Number(z.id === bk.roomId) - Number(a.id === bk.roomId) || a.name.localeCompare(z.name));
    for (const r of free) {
      const back = await sql`UPDATE accommodation_bookings SET status = 'pending_payment', room_id = ${r.id} WHERE id = ${bk.id} AND status = 'cancelled'
        AND NOT EXISTS (SELECT 1 FROM accommodation_bookings o WHERE o.room_id = ${r.id} AND o.id <> ${bk.id} AND o.status NOT IN ('cancelled', 'checked_out') AND o.check_in < ${bk.checkOut} AND o.check_out > ${bk.checkIn}) RETURNING id` as any[];
      if (back.length) return null;
    }
    return "The hold ended and no room of this type is free for those dates any more. Move or cancel another booking first, or reject this payment and refund the guest.";
  }
  if (p.kind === "movie") {
    const all = await storage.listMovieSeatBookings();
    const mine = all.filter((b) => b.bookingRef === p.targetRef && b.status === "cancelled" && b.notes === SEAT_RELEASED_NOTE);
    const lost = mine.filter((m) => all.some((o) => o.id !== m.id && o.showId === m.showId && o.status !== "cancelled" && o.seatRow === m.seatRow && o.seatNumber === m.seatNumber));
    if (lost.length) return `The hold ended and seat${lost.length > 1 ? "s" : ""} ${lost.map((x) => `${x.seatRow}${x.seatNumber}`).join(", ")} ${lost.length > 1 ? "have" : "has"} since been booked by someone else. Reject this payment and refund the guest, or book other seats for them.`;
    for (const m of mine) await storage.updateMovieSeatBooking(m.id, { status: "booked" } as any);
  }
  return null;
}

let holdsBusy = false;
export function startBookingHoldSchedule(log: (m: string) => void) {
  const tick = async () => {
    if (holdsBusy) return;
    holdsBusy = true;
    try {
      for (const env of (process.env.TEST_DATABASE_URL ? ["live", "test"] : ["live"]) as ("live" | "test")[]) {
        await runWithEnvironment(env, async () => {
          const n = await releaseExpiredHolds();
          if (n) log(`booking holds (${env}): ${n} released`);
        }).catch((e: any) => log(`booking holds (${env}) failed: ${e?.message ?? e}`));
      }
    } finally { holdsBusy = false; }
  };
  setTimeout(tick, 60_000);
  setInterval(tick, 5 * 60_000);
}

// ---------- staff routes (register AFTER requireAuth) ----------
const KIND_MODULE: Record<OnlinePayment["kind"], ModuleKey> = { movie: "movie-room", table: "bar-restaurant", room: "accommodation", bill: "bar-restaurant", shop: "shop" };
const KIND_CODE: Record<OnlinePayment["kind"], string> = { movie: "EVT008", table: "FNB011", room: "ACC001", bill: "FNB001", shop: "HSH005" };
const kindsFor = (user: any) => (Object.keys(KIND_MODULE) as OnlinePayment["kind"][]).filter((k) => may(user, KIND_CODE[k]));
function requireAnyBookingModule(req: Request, res: Response, next: NextFunction) {
  if ((req as any).allowedByCodes) return next();
  res.status(403).json({ error: "You don't have access to this module" });
}

export function registerOnlineBookingStaffRoutes(app: Express) {
  // Secret guest link to pay a bar/restaurant bill by M-Pesa (created on first request, reused after).
  app.post("/api/orders/:id/pay-link", requireModule("bar-restaurant"), async (req, res) => {
    try {
      const o = await storage.getOrder(Number(req.params.id));
      if (!o) return res.status(404).json({ error: "Order not found" });
      if (o.status !== "open") return res.status(409).json({ error: "Only open bills can be paid by link." });
      const token = await ensureToken("orders", o.id, o.payToken);
      res.json({ token, path: `/#/pay/${token}` });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Couldn't create the link" }); }
  });

  // Permanent counter QR for the bar or the restaurant (patrons not at a table).
  app.post("/api/outlets/:outlet/pay-qr", requireAnyModule(["bar-restaurant", "lists"]), async (req, res) => {
    try {
      const outlet = String(req.params.outlet);
      if (outlet !== "bar" && outlet !== "restaurant") return res.status(400).json({ error: "Unknown outlet" });
      await sql`INSERT INTO outlet_pay_tokens (outlet, token) VALUES (${outlet}, ${randomBytes(12).toString("hex")}) ON CONFLICT (outlet) DO NOTHING`;
      const token = (await sql`SELECT token FROM outlet_pay_tokens WHERE outlet = ${outlet}` as any[])[0].token;
      res.json({ token, path: `/#/pay/o/${token}` });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Couldn't create the QR code" }); }
  });

  // Permanent "scan to pay your bill" QR for a table: opens that table's open bill(s).
  app.post("/api/tables/:id/pay-qr", requireAnyModule(["bar-restaurant", "lists"]), async (req, res) => {
    try {
      const t = (await storage.listTables()).find((x) => x.id === Number(req.params.id));
      if (!t) return res.status(404).json({ error: "Table not found" });
      const token = await ensureToken("tables", t.id, t.payToken);
      res.json({ token, path: `/#/pay/t/${token}` });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Couldn't create the QR code" }); }
  });

  app.get("/api/online-payments", requireAnyBookingModule, async (req, res) => {
    const user = (req as any).user;
    const kinds: string[] = kindsFor(user);
    const rows = await sql`SELECT * FROM online_payments WHERE kind IN ${sql(kinds)} ORDER BY created_at DESC LIMIT 500` as any[];
    const s = await storage.getSettings();
    res.json(rows.map((r) => {
      const p = rowToPayment(r);
      const parsed = parseMpesaMessage(p.rawMessage);
      const holdUntil = p.status === "pending" && !p.holdReleasedAt && HELD_KINDS.includes(p.kind) && holdHours(s) ? p.createdAt + holdHours(s) * 3600_000 : null;
      return { ...p, holdUntil, recipientOk: recipientMatches(parsed, s.mpesaBusinessName || s.hotelName, s.mpesaNumber), amountOk: p.amount + 0.5 >= p.amountDue };
    }));
  });

  app.get("/api/online-payments/pending-count", requireAnyBookingModule, async (req, res) => {
    const user = (req as any).user;
    const kinds: string[] = kindsFor(user);
    const rows = await sql`SELECT COUNT(*)::int AS n FROM online_payments WHERE status = 'pending' AND kind IN ${sql(kinds)}` as any[];
    res.json({ count: rows[0]?.n ?? 0 });
  });

  async function loadForReview(req: Request, res: Response): Promise<OnlinePayment | null> {
    const rows = await sql`SELECT * FROM online_payments WHERE id = ${Number(req.params.id)}` as any[];
    const p = rows[0] ? rowToPayment(rows[0]) : null;
    if (!p) { res.status(404).json({ error: "Payment not found" }); return null; }
    if (!may((req as any).user, KIND_CODE[p.kind])) { res.status(403).json(deniedReply(KIND_CODE[p.kind])); return null; }
    if (p.status !== "pending") { res.status(409).json({ error: `This payment was already ${p.status}.` }); return null; }
    return p;
  }

  app.post("/api/online-payments/:id/verify", requireAnyBookingModule, async (req, res) => {
    try {
      const p = await loadForReview(req, res);
      if (!p) return;
      const user = (req as any).user;
      const who = user.fullName ?? user.username;
      const note = str(req.body?.note, 300) || null;
      if (p.kind === "shop") return res.json({ ok: true, _document: await confirmShopPayment(p.id, who, note) });
      if (p.kind === "room") {
        const bk = (await storage.listAccommodationBookings()).find((x) => x.bookingRef === p.targetRef);
        if (!bk || (bk.status === "cancelled" && !p.holdReleasedAt)) return res.status(409).json({ error: "This room booking was cancelled in Accommodation. Reject the payment instead and refund the guest if needed." });
      }
      let billOrder: Awaited<ReturnType<typeof storage.getOrder>> | null = null;
      const billCustomer = p.kind === "bill" ? await customerByNo(p.targetRef) : undefined;
      if (billCustomer) {
        if (billCustomer.status !== "open") return res.status(409).json({ error: "This bill is already closed. Reject the payment instead and refund the guest if needed." });
        const bal = (await billDue(billCustomer)).due;
        if (p.amount + 0.5 < bal) return res.status(409).json({ error: `The bill is now ${kes(bal)} but the guest paid ${kes(p.amount)}. Collect the balance in Bar & Restaurant, or reject this payment.` });
      } else if (p.kind === "bill") {
        billOrder = (await storage.getOrder(Number(p.targetRef.replace(/^ORD-/, "")))) ?? null;
        if (!billOrder) return res.status(409).json({ error: "This bill was deleted. Reject the payment instead and refund the guest if needed." });
        if (billOrder.status !== "open") return res.status(409).json({ error: `This bill is already ${billOrder.status}. Reject the payment instead and refund the guest if needed.` });
        if (p.amount + 0.5 < billOrder.totalAmount) return res.status(409).json({ error: `The bill is now ${kes(billOrder.totalAmount)} but the guest paid ${kes(p.amount)}. Collect the balance and close the bill in Bar & Restaurant, or reject this payment.` });
      }
            // Claim it atomically so two staff can't verify the same payment.
      const claimed = await sql`UPDATE online_payments SET status = 'verified', reviewed_by = ${who}, reviewed_at = ${Date.now()}, review_note = ${note} WHERE id = ${p.id} AND status = 'pending' RETURNING id, hold_released_at` as any[];
      if (!claimed.length) return res.status(409).json({ error: "This payment was already reviewed." });
      if (claimed[0].hold_released_at != null) {
        const problem = await restoreHold(p).catch((e: any) => `Couldn't put the booking back: ${e?.message ?? e}`);
        if (problem) {
          await sql`UPDATE online_payments SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL, review_note = NULL WHERE id = ${p.id}`;
          return res.status(409).json({ error: problem });
        }
      }
      const s = await storage.getSettings();
      let docResult: any = null;
      // Whatever was paid above the amount due is held for the guest, never lost.
      const keepExtra = async (extra: number) => { if (extra > 0.5) await holdDeposit({ guestName: p.guestName, phone: p.guestPhone, email: p.guestEmail, source: "overpaid", sourceRef: p.targetRef, about: p.summary || p.targetRef || p.kind, amount: extra, method: "mpesa", reference: p.mpesaCode, by: who }); };
      if (p.kind === "movie") {
        const seats = (await storage.listMovieSeatBookings()).filter((b) => b.bookingRef === p.targetRef && b.status !== "cancelled");
        let remaining = p.amount;
        for (const seat of seats) {
          const pay = Math.min(remaining, seat.ticketPrice);
          remaining -= pay;
          await storage.updateMovieSeatBooking(seat.id, { amountPaid: pay, paymentMethod: "mpesa", paymentReference: p.mpesaCode, notes: `Online booking — M-Pesa ${p.mpesaCode} verified by ${who}` } as any);
        }
        if (seats.length) {
          const shows = await storage.listMovieShows();
          const total = seats.reduce((a, x) => a + x.ticketPrice, 0);
          const paid = Math.min(p.amount, total);
          const doc = await issueDocument(storage, {
            docType: "invoice", category: "movie", sourceId: seats[0].id, recipientName: p.guestName, recipientEmail: p.guestEmail, issueDate: todayLabel(),
            lineItems: seats.map((x) => { const sh = shows.find((y) => y.id === x.showId); return { label: `${sh?.name ?? "Movie"} — Seat ${x.seatRow}${x.seatNumber}`, detail: sh ? `${sh.showDate} ${sh.startTime}` : undefined, amount: x.ticketPrice }; }),
            totalAmount: total, amountPaid: paid, balance: total - paid, paymentMethod: "mpesa", paymentReference: p.mpesaCode,
          });
          docResult = { status: doc.status, id: doc.id, publicToken: doc.publicToken };
          // Money for snacks is held until they are sent to the bar or kitchen; anything above that stays the guest's.
          const snacks = p.targetRef ? await snacksPaid(p.targetRef) : null, forSnacks = snacks ? Math.min(snacks.total, Math.max(0, p.amount - paid)) : 0;
          if (forSnacks > 0) await holdDeposit({ guestName: p.guestName, phone: p.guestPhone, email: p.guestEmail, source: "movie", sourceRef: p.targetRef, about: `Movie snacks: ${snacks!.what}`, amount: forSnacks, method: "mpesa", reference: p.mpesaCode, by: who });
          await keepExtra(p.amount - paid - forSnacks);
        }
        const link = seats.length ? await ticketLink(p.targetRef!) : null;
        void sendSms({ source: "Online booking", settings: s, to: p.guestPhone, message: `Hi ${firstName(p.guestName)}, your Movie Room booking ${p.targetRef} is CONFIRMED: ${p.summary}. M-Pesa ${p.mpesaCode} received.${link ? ` Show this ticket at the door: ${link}` : ""} Enjoy the show! - ${s.hotelName}` }).catch(() => {});
      } else if (p.kind === "bill" && billCustomer) {
        await settleDeposit(billCustomer, who);
        const r = await applyCustomerPayment(billCustomer, { amount: p.amount, method: "mpesa", reference: p.mpesaCode, by: who, note: `Paid online — M-Pesa ${p.mpesaCode} verified by ${who}` });
        docResult = r.receipts[0] ?? null;
        await keepExtra(p.amount - r.paid);
        void sendSms({ source: "Online payment", settings: s, to: p.guestPhone, message: `Hi ${firstName(p.guestName)}, your payment for ${p.summary} is CONFIRMED. M-Pesa ${p.mpesaCode} received. Thank you! - ${s.hotelName}` }).catch(() => {});
      } else if (p.kind === "bill" && billOrder) {
        const updated = await storage.updateOrder(billOrder.id, {
          status: "paid", paymentMethod: "mpesa", paymentReference: p.mpesaCode,
          customerName: billOrder.customerName || p.guestName, customerPhone: billOrder.customerPhone || p.guestPhone,
          notes: [billOrder.notes, `Paid online — M-Pesa ${p.mpesaCode} verified by ${who}`].filter(Boolean).join(" | "),
        } as any);
        if (updated) docResult = await issueOrderReceipt(storage, updated);
        await keepExtra(p.amount - billOrder.totalAmount);
        void sendSms({ source: "Online payment", settings: s, to: p.guestPhone, message: `Hi ${firstName(p.guestName)}, your payment for ${p.summary} is CONFIRMED. M-Pesa ${p.mpesaCode} received. Thank you! - ${s.hotelName}` }).catch(() => {});
      } else if (p.kind === "room") {
        const bk = (await storage.listAccommodationBookings()).find((x) => x.bookingRef === p.targetRef && x.status !== "cancelled");
        if (bk) {
          const paid = Math.min((bk.amountPaid ?? 0) + p.amount, bk.totalAmount);
          const updated = await storage.updateAccommodationBooking(bk.id, {
            amountPaid: paid, paymentMethod: "mpesa", paymentReference: bk.paymentReference || p.mpesaCode,
            status: bk.status === "pending_payment" ? "confirmed" : bk.status,
            notes: (bk.notes ?? "").replace("awaiting office verification", `verified by ${who}`),
          } as any);
          const room = await storage.getRoom(bk.roomId);
          const doc = await issueDocument(storage, {
            docType: "invoice", category: "accommodation", sourceId: bk.id, recipientName: bk.guestName, recipientEmail: bk.guestEmail, issueDate: todayLabel(),
            lineItems: stayLines(room?.name ?? "Room", bk),
            totalAmount: bk.totalAmount, amountPaid: paid, balance: bk.totalAmount - paid, paymentMethod: "mpesa", paymentReference: p.mpesaCode,
          });
          docResult = { status: doc.status, id: doc.id, publicToken: doc.publicToken, bookingId: updated?.id };
          await keepExtra((bk.amountPaid ?? 0) + p.amount - bk.totalAmount);
          const bal = bk.totalAmount - paid;
          void sendSms({ source: "Online booking", settings: s, to: p.guestPhone, message: `Hi ${firstName(p.guestName)}, your room booking ${p.targetRef} is CONFIRMED: ${p.summary}. M-Pesa ${p.mpesaCode} received.${bal > 0.5 ? ` Balance ${kes(bal)} payable at check-in.` : ""} Check-in from ${s.publicRoomCheckInTime || "14:00"}. - ${s.hotelName}` }).catch(() => {});
        }
      } else {
        await sql`UPDATE table_reservations SET status = 'confirmed', deposit_paid = ${p.amount}, payment_reference = ${p.mpesaCode} WHERE reservation_ref = ${p.targetRef} AND status = 'awaiting_verification'`;
        const held = await holdDeposit({ guestName: p.guestName, phone: p.guestPhone, email: p.guestEmail, source: "table", sourceRef: p.targetRef, about: p.summary || p.targetRef || p.kind, amount: p.amount, method: "mpesa", reference: p.mpesaCode, by: who });
        docResult = held?.document ?? null;
        void sendSms({ source: "Online booking", settings: s, to: p.guestPhone, message: `Hi ${firstName(p.guestName)}, your table reservation ${p.targetRef} is CONFIRMED: ${p.summary}. Deposit ${kes(p.amount)} (M-Pesa ${p.mpesaCode}) will be deducted from your bill. - ${s.hotelName}` }).catch(() => {});
      }
      res.json({ ok: true, _document: docResult });
    } catch (err: any) {
      console.error("[online-payments] verify failed:", err);
      res.status(500).json({ error: err?.message ?? "Verification failed" });
    }
  });

  app.post("/api/online-payments/:id/reject", requireAnyBookingModule, async (req, res) => {
    try {
      const p = await loadForReview(req, res);
      if (!p) return;
      const reason = str(req.body?.reason, 300);
      if (!reason) return res.status(400).json({ error: "Give a reason — it is sent to the guest." });
      const user = (req as any).user;
      if (p.kind === "shop") { await rejectShopPayment(p.id, user.fullName ?? user.username, reason); return res.json({ ok: true }); }
      const claimed = await sql`UPDATE online_payments SET status = 'rejected', reviewed_by = ${user.fullName ?? user.username}, reviewed_at = ${Date.now()}, review_note = ${reason} WHERE id = ${p.id} AND status = 'pending' RETURNING id` as any[];
      if (!claimed.length) return res.status(409).json({ error: "This payment was already reviewed." });
      if (p.kind === "movie") {
        const seats = (await storage.listMovieSeatBookings()).filter((b) => b.bookingRef === p.targetRef && b.status !== "cancelled");
        for (const seat of seats) await storage.updateMovieSeatBooking(seat.id, { status: "cancelled", notes: `Online booking rejected: ${reason}` } as any);
        if (p.targetRef) await dropSnacks(p.targetRef);
      } else if (p.kind === "room") {
        const bk = (await storage.listAccommodationBookings()).find((x) => x.bookingRef === p.targetRef && x.status === "pending_payment");
        if (bk) await storage.updateAccommodationBooking(bk.id, { status: "cancelled", notes: `${bk.notes ?? ""} | Online booking rejected: ${reason}` } as any);
      } else if (p.kind === "table") {
        await sql`UPDATE table_reservations SET status = 'cancelled', notes = COALESCE(notes || ' | ', '') || ${`Rejected: ${reason}`} WHERE reservation_ref = ${p.targetRef}`;
      } // kind "bill": the bill simply stays open for payment another way.
      const s = await storage.getSettings();
      void sendSms({ source: "Online payment", settings: s, to: p.guestPhone, message: `Hi ${firstName(p.guestName)}, we could not confirm ${p.kind === "bill" ? `your payment for ${p.summary}` : `booking ${p.targetRef}`}: ${reason}. Please contact reception${s.hotelPhone ? ` on ${s.hotelPhone}` : ""}. - ${s.hotelName}` }).catch(() => {});
      res.json({ ok: true });
    } catch (err: any) {
      console.error("[online-payments] reject failed:", err);
      res.status(500).json({ error: err?.message ?? "Rejection failed" });
    }
  });

  // Table reservations (restaurant / bar)
  app.get("/api/table-reservations", requireModule("bar-restaurant"), async (_req, res) => {
    const rows = await sql`SELECT * FROM table_reservations ORDER BY reservation_date DESC, reservation_time DESC LIMIT 1000` as any[];
    res.json(rows.map(rowToReservation));
  });

  app.patch("/api/table-reservations/:id", requireModule("bar-restaurant"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const rows = await sql`SELECT * FROM table_reservations WHERE id = ${id}` as any[];
      if (!rows[0]) return res.status(404).json({ error: "Reservation not found" });
      const cur = rowToReservation(rows[0]);
      const b = req.body ?? {};
      const status = b.status ?? cur.status;
      if (!(TABLE_RESERVATION_STATUSES as readonly string[]).includes(status)) return res.status(400).json({ error: "Invalid status" });
      if (b.answer && cur.status !== "awaiting_verification") return res.status(409).json({ error: "Someone else has already answered this reservation. Refresh and look again." });
      // With no deposit there is no payment to verify, so staff confirm or decline the reservation itself.
      const answering = cur.status === "awaiting_verification" && !(cur.depositAmount > 0) && (status === "confirmed" || status === "cancelled");
      const reason = str(b.reason, 300);
      if (answering && status === "cancelled" && !reason) return res.status(400).json({ error: "Give a reason. It is sent to the guest." });
      if (answering && status === "confirmed" && cur.reservationDate < nairobiNow().date) return res.status(400).json({ error: "The date of this reservation has passed. Decline it instead." });
      if (!answering && cur.status === "awaiting_verification" && status !== cur.status && status !== "cancelled") {
        return res.status(400).json({ error: "Verify the M-Pesa deposit in Online bookings & payments before confirming this reservation." });
      }
      if (cur.status === "cancelled" && status !== "cancelled" && cur.depositAmount > 0 && cur.depositPaid + 0.5 < cur.depositAmount) {
        return res.status(400).json({ error: "This reservation was cancelled without a verified deposit. Ask the guest to book again." });
      }
      const tableId = b.tableId === undefined ? cur.tableId : (b.tableId === null ? null : Number(b.tableId));
      const notes = answering && status === "cancelled" ? `${cur.notes ? `${cur.notes} | ` : ""}Declined: ${reason}` : b.notes === undefined ? cur.notes : (str(b.notes, 300) || null);
      const date = b.reservationDate === undefined ? cur.reservationDate : str(b.reservationDate, 10);
      const time = b.reservationTime === undefined ? cur.reservationTime : str(b.reservationTime, 5);
      const party = b.partySize === undefined ? cur.partySize : Math.max(1, Math.floor(Number(b.partySize)) || cur.partySize);
      const updated = await sql`UPDATE table_reservations SET status = ${status}, table_id = ${tableId}, notes = ${notes}, reservation_date = ${date}, reservation_time = ${time}, party_size = ${party} WHERE id = ${id} AND status = ${cur.status} RETURNING *` as any[];
      if (!updated[0]) return res.status(409).json({ error: "Someone else has just changed this reservation. Refresh and look again." });
      const r = rowToReservation(updated[0]);
      if (answering) {
        const s = await storage.getSettings();
        const what = `${r.outlet === "bar" ? "Bar" : "Restaurant"} table for ${r.partySize}, ${r.reservationDate} ${r.reservationTime}`;
        void sendSms({ source: "Online booking", settings: s, to: r.guestPhone, message: status === "confirmed"
          ? `Hi ${firstName(r.guestName)}, your table reservation ${r.reservationRef} is CONFIRMED: ${what}. - ${s.hotelName}`
          : `Hi ${firstName(r.guestName)}, we could not confirm your table reservation ${r.reservationRef}: ${reason}. Please contact reception${s.hotelPhone ? ` on ${s.hotelPhone}` : ""}. - ${s.hotelName}` }).catch(() => {});
      }
      if (status === "cancelled" && cur.status === "awaiting_verification") {
        await sql`UPDATE online_payments SET status = 'rejected', reviewed_by = ${(req as any).user?.fullName ?? "staff"}, reviewed_at = ${Date.now()}, review_note = 'Reservation cancelled by staff' WHERE target_ref = ${cur.reservationRef} AND status = 'pending'`;
      }
      if (status === "cancelled" && cur.status !== "cancelled") {
        const [d] = await sql`SELECT id, amount - used - refunded AS remaining FROM guest_deposits WHERE source = 'table' AND source_ref = ${cur.reservationRef}` as any[];
        if (d && Number(d.remaining) > 0.004) void officeAlert("bar-restaurant", { category: "payment", title: `Refund a table deposit: ${kes(Number(d.remaining))}`, body: `${cur.guestName}'s reservation ${cur.reservationRef} was cancelled. Refund the deposit under Online bookings & payments, Deposits held.`, linkPath: "/online-bookings" });
      }
      res.json(r);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Update failed" }); }
  });
}
