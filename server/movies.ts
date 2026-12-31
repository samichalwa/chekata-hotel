// Movie room: seat plan and prices, seats held while a guest pays, QR tickets, the door check and show changes.
import type { Express, Request } from "express";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { posCustomers, type MovieShow } from "@shared/schema";
import { MOVIE_START, allSeats, isSeat, seatOf, seatPrice, showWindow, type DoorHome, type GuestTicket, type MovieSetup, type MovieSetupHome, type MovieSnacks, type ScanReply, type Snack, type SnackLine } from "@shared/movies";
import { firstName } from "@shared/names";
import { db, sql, storage } from "./storage";
import { requireModule } from "./auth";
import { getCurrentEnvironment } from "./db-context";
import { hotelToday, notifyHolders } from "./director";
import { settleDeposit } from "./guest-deposits";
import { loadDishes, priceDish } from "./menu";
import { sendRound } from "./pos";
import { pageSettings, savePageSettings, wholeNumber } from "./page-settings";
import { rateLimit } from "./public-booking";
import { visitReviewLink } from "./reviews";
import { ShopError, baseUrl, kes, n, r2, str, who, wrap } from "./shop";
import { sendSms } from "./sms";
import { inTest } from "./table-orders";

const M = requireModule("movie-room");
export const movieSetup = () => pageSettings<MovieSetup>("movie", MOVIE_START);
const nice = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const showLabel = (s: { name: string; showDate: string; startTime: string }) => `${s.name}, ${nice(s.showDate)} ${s.startTime}`;
const ticketUrl = (code: string) => `${baseUrl()}/#/ticket/${code}${getCurrentEnvironment() === "test" ? "?env=test" : ""}`;
/** The guest's own page with every ticket of the booking. */
export async function ticketLink(bookingRef: string): Promise<string | null> { const [b] = await sql`SELECT link_token FROM movie_seat_bookings WHERE booking_ref = ${bookingRef} AND link_token IS NOT NULL LIMIT 1` as any[]; return b ? ticketUrl(b.link_token) : null; }

// ---------- snacks ----------
async function snackPrices(ids: number[]): Promise<Snack[]> {
  if (!ids.length) return [];
  const out: Snack[] = [];
  for (const d of await loadDishes(ids)) if (d.active) { const p = await priceDish(d.id, []).catch(() => null); if (p) out.push({ id: d.id, name: p.itemName, price: p.price }); } // a dish that needs choices can't be sold here
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
export async function readSnacks(v: unknown): Promise<{ items: SnackLine[]; total: number }> {
  const list = Array.isArray(v) ? v.slice(0, 20) : []; if (!list.length) return { items: [], total: 0 };
  const have = await snackPrices((await movieSetup()).snackIds), items = list.map((x: any): SnackLine => {
    const s = have.find((y) => y.id === Number(x?.menuItemId)), quantity = wholeNumber(x?.quantity, 1, 20);
    if (!s) throw new ShopError("One of the snacks is no longer on offer. Please refresh the page.", 409);
    if (quantity === null) throw new ShopError("Choose from 1 to 20 of each snack.");
    return { menuItemId: s.id, name: s.name, price: s.price, quantity };
  });
  return { items, total: r2(items.reduce((a, i) => a + i.price * i.quantity, 0)) };
}
export const saveSnacks = (ref: string, showId: number, guest: { name: string; phone: string }, s: { items: SnackLine[]; total: number }) => sql`INSERT INTO movie_snacks (booking_ref, show_id, guest_name, guest_phone, items, total, created_at) VALUES (${ref}, ${showId}, ${guest.name}, ${guest.phone}, ${JSON.stringify(s.items)}::text::jsonb, ${s.total}, ${Date.now()})`;
/** Marks the snacks of a booking paid and says how much of the money is for them. */
export async function snacksPaid(ref: string): Promise<{ total: number; what: string } | null> { const [s] = await sql`UPDATE movie_snacks SET paid = 1 WHERE booking_ref = ${ref} AND paid = 0 RETURNING *` as any[]; return s ? { total: n(s.total), what: s.items.map((i: SnackLine) => `${i.quantity} × ${i.name}`).join(", ") } : null; }
export const dropSnacks = (ref: string) => sql`DELETE FROM movie_snacks WHERE booking_ref = ${ref} AND paid = 0`;
const asSnacks = (s: any): MovieSnacks => ({ id: s.id, ref: s.booking_ref, showId: s.show_id, guest: s.guest_name, items: s.items, total: n(s.total), paid: !!s.paid, sentBy: s.sent_by, sentAt: s.sent_at ? Number(s.sent_at) : null, orderNos: s.order_nos });

// ---------- seats ----------
/** Seats other guests are holding while they pay. */
export const heldSeats = async (showId: number, mine = ""): Promise<string[]> => (await sql`SELECT seat FROM movie_holds WHERE show_id = ${showId} AND until > ${Date.now()} AND token <> ${mine}` as any[]).map((h) => h.seat);
export const dropHold = (token: string) => sql`DELETE FROM movie_holds WHERE token = ${token}`;
export type SeatAsk = { row: string; number: number; kind?: string | null };
/** Checks the seats against the plan, the show and seats on hold, and prices each one. The browser's price is never used. */
export async function seatSale(show: MovieShow, seats: SeatAsk[], holdToken = ""): Promise<{ key: string; row: string; number: number; kind: string | null; price: number }[]> {
  const s = await movieSetup(), keys = seats.map((x) => `${x.row}${x.number}`), bad = keys.find((k) => !isSeat(s, k)), twice = keys.find((k, i) => keys.indexOf(k) !== i);
  if (show.status !== "scheduled") throw new ShopError(`"${show.name}" is ${show.status}.`, 409);
  if (showWindow(show, 0).end < Date.now()) throw new ShopError(`"${show.name}" is over.`, 409);
  if (bad) throw new ShopError(`Seat ${bad} is not in the seat plan.`);
  if (twice) throw new ShopError(`Seat ${twice} was chosen twice.`);
  const held = await heldSeats(show.id, holdToken), no = keys.find((k) => held.includes(k));
  if (no) throw new ShopError(`Seat ${no} is being paid for by another guest. Choose another seat.`, 409);
  return seats.map((x, i) => {
    const kind = x.kind ? String(x.kind) : s.kinds[0]?.name ?? null; if (kind && !s.kinds.some((k) => k.name === kind)) throw new ShopError("That ticket type is no longer on offer.", 409);
    return { key: keys[i], row: x.row, number: x.number, kind: s.kinds.length > 1 ? kind : null, price: seatPrice(s, show.ticketPrice, keys[i], kind) };
  });
}

// ---------- show changes ----------
/** Texts every guest of a show that moved, was cancelled or is back on, and tells the office what is left to do. */
export async function showChanged(before: MovieShow, after: MovieShow): Promise<number> {
  const moved = before.showDate !== after.showDate || before.startTime !== after.startTime, off = before.status !== "cancelled" && after.status === "cancelled", back = before.status === "cancelled" && after.status === "scheduled";
  if (!(moved || off || back) || after.status === "completed" || (after.status === "cancelled" && !off) || showWindow(before, 0).end < Date.now()) return 0;
  const seats = await sql`SELECT booking_ref, MIN(guest_name) AS name, MIN(guest_phone) AS phone, STRING_AGG(seat_row || seat_number, ', ' ORDER BY seat_row, seat_number) AS seats, SUM(amount_paid) AS paid FROM movie_seat_bookings WHERE show_id = ${after.id} AND status <> 'cancelled' GROUP BY booking_ref` as any[];
  if (!seats.length) return 0;
  const s = await storage.getSettings(), call = s.hotelPhone ? `call ${s.hotelPhone}` : "ask our reception"; let told = 0; const noPhone: string[] = [];
  for (const b of seats) {
    const link = await ticketLink(b.booking_ref), text = off ? `${showLabel(before)} (seats ${b.seats}) has been cancelled. Please ${call} to move to another show or get your money back.`
      : back ? `${showLabel(after)} is on again. Your seats ${b.seats} are kept. Ticket: ${link}` : `${before.name} has moved from ${nice(before.showDate)} ${before.startTime} to ${nice(after.showDate)} ${after.startTime}. Your seats ${b.seats} are kept. If you can't come, ${call}. Ticket: ${link}`;
    if (b.phone && (await sendSms({ source: "Movie show change", settings: s, to: b.phone, message: `Hi ${firstName(b.name)}, ${text} - ${s.hotelName}` })).ok) told++; else noPhone.push(b.name);
  }
  const paid = seats.reduce((a, b) => a + n(b.paid), 0);
  if (off || noPhone.length) await notifyHolders("EVT010", { category: "booking", title: `${after.name} ${off ? "cancelled" : "changed"}: ${seats.length} booking${seats.length === 1 ? "" : "s"}`, body: `${off ? `${kes(paid)} was paid. Move each guest to another show or give the money back. ` : ""}${noPhone.length ? `No SMS reached: ${noPhone.join(", ")}.` : ""}`, linkPath: "/movie-room" });
  return told;
}

// ---------- the door ----------
/** Every scan is kept with the time and the person, including refused ones. A ticket opens once, for its own show only. */
async function scan(req: Request): Promise<ScanReply> {
  const raw = str(req.body?.code, 300), code = (/ticket\/([A-Za-z0-9]{10})(?![A-Za-z0-9])/i.exec(raw)?.[1] ?? raw.replace(/[\s-]/g, "")).toUpperCase().slice(0, 40), showId = Number(req.body?.showId) || null;
  if (!code) throw new ShopError("Scan the ticket or type its number.");
  const [b] = await sql`SELECT b.*, s.name AS show_name, s.show_date, s.start_time, s.end_time, s.status AS show_status FROM movie_seat_bookings b JOIN movie_shows s ON s.id = b.show_id WHERE b.ticket_code = ${code}` as any[];
  const show = b && { name: b.show_name as string, showDate: b.show_date as string, startTime: b.start_time as string, endTime: b.end_time as string | null }, label = show ? showLabel(show) : null, seat = b ? `${b.seat_row}${b.seat_number}` : null;
  let ok = false, result = "";
  if (!b) result = "Not a Chekata movie ticket.";
  else {
    const { opensBefore } = await movieSetup(), w = showWindow(show, opensBefore), now = Date.now(), clock = (t: number) => new Date(t + 3 * 3600e3).toISOString().slice(11, 16);
    const [g] = await sql`SELECT SUM(ticket_price) AS total, SUM(amount_paid) AS paid, SUM(credited_amount) AS credited FROM movie_seat_bookings WHERE booking_ref = ${b.booking_ref} AND status <> 'cancelled'` as any[], due = n(g.total) - n(g.paid) - n(g.credited);
    if (b.status === "cancelled") result = "This booking was cancelled.";
    else if (b.show_status === "cancelled") result = `The show was cancelled: ${label}.`;
    else if (showId && b.show_id !== showId) result = `This ticket is for another show: ${label}.`;
    else if (w.end < now) result = `This show is over: ${label}.`;
    else if (w.opens > now) result = `Too early. This ticket is for ${label}; the door opens at ${clock(w.opens)}.`;
    else if (n(g.credited) > 0 && n(g.credited) >= n(g.total) - 0.5) result = "The money for this ticket was given back.";
    else if (due > 0.5) result = `Not paid in full: ${kes(due)} left to pay.`;
    else {
      const [first] = await sql`UPDATE movie_seat_bookings SET admitted_at = ${now}, admitted_by = ${who(req)} WHERE id = ${b.id} AND admitted_at IS NULL AND status <> 'cancelled' RETURNING id` as any[];
      if (first) { ok = true; result = "Let in"; }
      else { const [u] = await sql`SELECT admitted_at, admitted_by FROM movie_seat_bookings WHERE id = ${b.id}` as any[]; result = `Already used at ${clock(Number(u.admitted_at))}, scanned by ${u.admitted_by}.`; }
    }
  }
  await sql`INSERT INTO movie_ticket_scans (at, by_user_id, by_name, code, ok, result, booking_id, show_id, guest_name, seat, show_label) VALUES (${Date.now()}, ${(req as any).user.id}, ${who(req)}, ${code}, ${ok ? 1 : 0}, ${result}, ${b?.id ?? null}, ${b?.show_id ?? null}, ${b?.guest_name ?? null}, ${seat}, ${label})`;
  const [sn] = b && ok ? await sql`SELECT * FROM movie_snacks WHERE booking_ref = ${b.booking_ref} AND show_id = ${b.show_id} AND sent_at IS NULL AND paid = 1` as any[] : [];
  return { ok, result, guest: b?.guest_name ?? null, seat, kind: b?.ticket_type ?? null, show: label, snacks: sn ? asSnacks(sn) : null };
}

export function registerPublicMovieRoutes(app: Express) {
  // Keeps the chosen seats for one guest while they pay. The time starts with the first seat and isn't extended by changing seats.
  app.post("/api/public/movie-holds", inTest, rateLimit(1500, 15 * 60_000), wrap(async (req, res) => {
    const showId = Number(req.body?.showId) || 0, seats = Array.from(new Set((Array.isArray(req.body?.seats) ? req.body.seats : []).map(String))) as string[], given = String(req.body?.token ?? ""), token = /^[a-f0-9]{24}$/.test(given) ? given : randomBytes(12).toString("hex");
    const s = await movieSetup(), set = await storage.getSettings();
    if (!set.publicMovieBookingEnabled) throw new ShopError("Online movie booking is currently closed. Please contact reception.", 403);
    if (seats.length > (set.publicMovieMaxSeats || 6)) throw new ShopError(`You can book up to ${set.publicMovieMaxSeats || 6} seats online.`);
    if (seats.some((k) => !isSeat(s, k))) throw new ShopError("That seat is not in the seat plan. Please refresh the page.");
    const until = await sql.begin(async (tx) => {
      const [show] = await tx`SELECT id FROM movie_shows WHERE id = ${showId} AND status = 'scheduled' FOR UPDATE`;
      if (!show) throw new ShopError("That show is no longer available for booking.", 409);
      const now = Date.now(); await tx`DELETE FROM movie_holds WHERE until <= ${now}`;
      const [mine] = await tx`SELECT until FROM movie_holds WHERE token = ${token} AND show_id = ${showId} LIMIT 1`;
      const gone = seats.length ? await tx`SELECT seat FROM movie_holds WHERE show_id = ${showId} AND token <> ${token} AND seat IN ${tx(seats)} UNION SELECT seat_row || seat_number FROM movie_seat_bookings WHERE show_id = ${showId} AND status <> 'cancelled' AND seat_row || seat_number IN ${tx(seats)}` : [];
      if (gone.length) throw new ShopError(`Seat ${gone[0].seat} has just been taken. Please choose another seat.`, 409);
      const end = mine ? Number(mine.until) : now + s.holdMinutes * 60_000;
      await tx`DELETE FROM movie_holds WHERE token = ${token}`;
      for (const seat of seats) await tx`INSERT INTO movie_holds (show_id, seat, token, until) VALUES (${showId}, ${seat}, ${token}, ${end})`;
      return end;
    });
    res.json({ token, until: seats.length ? until : null });
  }));
  app.get("/api/public/movie-setup", inTest, wrap(async (_req, res) => { const s = await movieSetup(); res.json({ setup: { ...s, snackIds: [] }, snacks: await snackPrices(s.snackIds), dishes: [] } as MovieSetupHome); }));
  app.get("/api/public/movie-ticket/:token", inTest, rateLimit(600, 15 * 60_000), wrap(async (req, res) => {
    const t = String(req.params.token), rows = await sql`SELECT b.*, s.name AS show_name, s.show_date, s.start_time, s.end_time, s.status AS show_status FROM movie_seat_bookings b JOIN movie_shows s ON s.id = b.show_id WHERE (b.link_token = ${t.toLowerCase()} OR b.ticket_code = ${t.toUpperCase()}) AND b.status <> 'cancelled' ORDER BY s.show_date, s.start_time, b.seat_row, b.seat_number` as any[];
    if (!rows.length) throw new ShopError("Ticket not found. Please ask our reception.", 404);
    const [g] = await sql`SELECT SUM(ticket_price - amount_paid - credited_amount) AS due, SUM(credited_amount) AS credited, SUM(ticket_price) AS total FROM movie_seat_bookings WHERE booking_ref = ${rows[0].booking_ref} AND status <> 'cancelled'` as any[];
    const paid = n(g.due) <= 0.5 && !(n(g.credited) > 0 && n(g.credited) >= n(g.total) - 0.5), whole = rows[0].link_token === t.toLowerCase(), hotel = (await storage.getSettings()).hotelName;
    const snacks = whole ? await sql`SELECT items, show_id FROM movie_snacks WHERE booking_ref = ${rows[0].booking_ref}` as any[] : [];
    const reviews: Record<number, string | null> = {}; for (const x of rows) if (paid && x.admitted_at) reviews[x.id] = await visitReviewLink("m", Number(x.id));
    const out: GuestTicket[] = Array.from(new Set(rows.map((r) => r.show_id))).map((id) => { const mine = rows.filter((r) => r.show_id === id), r = mine[0], cancelled = r.show_status === "cancelled"; return { hotel, show: r.show_name, day: r.show_date, start: r.start_time, end: r.end_time, cancelled, guest: r.guest_name, paid,
      tickets: mine.map((x) => ({ seat: `${x.seat_row}${x.seat_number}`, kind: x.ticket_type, code: paid && !cancelled ? x.ticket_code : null, url: paid && !cancelled ? ticketUrl(x.ticket_code) : null, usedAt: x.admitted_at ? Number(x.admitted_at) : null, reviewUrl: reviews[x.id] ?? null })), snacks: snacks.filter((x) => x.show_id === id).flatMap((x) => x.items.map((i: SnackLine) => ({ name: i.name, quantity: i.quantity }))) }; });
    res.json(out);
  }));
}

export function registerMovieRoutes(app: Express) {
  app.get("/api/movie-setup", M, wrap(async (_req, res) => { const setup = await movieSetup(), all = (await loadDishes()).filter((d) => d.active).map((d) => d.id); const out: MovieSetupHome = { setup, snacks: await snackPrices(setup.snackIds), dishes: await snackPrices(all), ticketPrice: n((await storage.getSettings()).movieTicketPrice), reviewCodes: !!(await visitReviewLink("m", 1)) }; res.json(out); }));
  app.get("/api/movie-holds", M, wrap(async (_req, res) => res.json(await sql`SELECT show_id AS "showId", seat FROM movie_holds WHERE until > ${Date.now()}`)));
  app.put("/api/movie-setup", M, wrap(async (req, res) => {
    const b = req.body ?? {}, now = await movieSetup(), list = (v: unknown) => (Array.isArray(v) ? v : []);
    const areas = list(b.areas).slice(0, 10).map((a: any) => { const name = str(a?.name, 30), extra = Number(a?.extra); if (!name) throw new ShopError("Name every seat area."); if (!Number.isFinite(extra) || extra < 0) throw new ShopError(`Enter the extra price of ${name}, or 0.`); return { name, extra: r2(extra) }; });
    const kinds = list(b.kinds).slice(0, 10).map((k: any) => { const name = str(k?.name, 30), off = Number(k?.off); if (!name) throw new ShopError("Name every ticket type."); if (!(off >= 0 && off <= 100)) throw new ShopError(`Enter the reduction of ${name}, from 0 to 100.`); return { name, off }; });
    if (!kinds.length) throw new ShopError("Keep at least one ticket type.");
    for (const l of [areas, kinds]) if (new Set(l.map((x) => x.name.toLowerCase())).size !== l.length) throw new ShopError("Two entries have the same name.");
    const rows = list(b.rows).slice(0, 26).map((r: any) => { const row = String(r?.row ?? "").toUpperCase(), seats = wholeNumber(r?.seats, 1, 30), aisleAfter = wholeNumber(r?.aisleAfter ?? 0, 0, 29), area = str(r?.area, 30); if (!/^[A-Z]$/.test(row)) throw new ShopError("Name each row with one letter."); if (seats === null) throw new ShopError(`Enter the seats in row ${row}, from 1 to 30.`); if (aisleAfter === null || aisleAfter >= seats) throw new ShopError(`The gap in row ${row} must be before its last seat.`); if (area && !areas.some((a) => a.name === area)) throw new ShopError(`The area of row ${row} is not in the list.`); return { row, seats, aisleAfter, area }; });
    if (!rows.length || new Set(rows.map((r) => r.row)).size !== rows.length) throw new ShopError("Each row needs its own letter.");
    const holdMinutes = wholeNumber(b.holdMinutes, 2, 60), opensBefore = wholeNumber(b.opensBefore, 0, 1440); if (holdMinutes === null) throw new ShopError("Enter how long seats are held, from 2 to 60 minutes."); if (opensBefore === null) throw new ShopError("Enter how early the door opens, from 0 to 1440 minutes.");
    const d = b.door as { row?: string; side?: string } | null | undefined, door = d && rows.some((r) => r.row === d.row) ? { row: String(d.row), side: d.side === "right" ? "right" as const : "left" as const } : null;
    const next: MovieSetup = { door, rows, areas, kinds, holdMinutes, opensBefore, ticketWidth: Number(b.ticketWidth) === 58 ? 58 : 80, closed: [], snackIds: [] };
    next.closed = list(b.closed).map(String).filter((k) => isSeat(next, k)); next.snackIds = (await snackPrices(list(b.snackIds).map(Number).filter(Number.isInteger))).map((x) => x.id);
    const have = new Set(allSeats(next)), sold = (await sql`SELECT DISTINCT b.seat_row || b.seat_number AS seat FROM movie_seat_bookings b JOIN movie_shows s ON s.id = b.show_id WHERE b.status <> 'cancelled' AND s.status = 'scheduled' AND s.show_date >= ${hotelToday()}` as any[]).map((x) => x.seat as string), lost = sold.filter((k) => !have.has(k) && isSeat(now, k));
    if (lost.length) throw new ShopError(`Seats ${lost.join(", ")} are sold for a coming show, so they can't be removed yet.`, 409);
    await savePageSettings("movie", next); res.json({ ok: true });
  }));

  // A booking of a cancelled show goes to another show without paying again.
  app.post("/api/movie-seat-bookings/move", M, wrap(async (req, res) => {
    const ref = str(req.body?.bookingRef, 60), from = Number(req.body?.showId) || 0, to = await storage.getMovieShow(Number(req.body?.toShowId) || 0), old = await storage.getMovieShow(from), keys: string[] = (Array.isArray(req.body?.seats) ? req.body.seats : []).map(String);
    if (!old || !to) throw new ShopError("Choose the new show.");
    if (old.status !== "cancelled") throw new ShopError("Only a booking of a cancelled show can be moved.", 409);
    const mine = (await storage.listMovieSeatBookingsByRef(ref)).filter((b) => b.showId === from && b.status !== "cancelled").sort((a, b) => a.id - b.id);
    if (!mine.length) throw new ShopError("Booking not found", 404);
    if (keys.length !== mine.length) throw new ShopError(`Choose ${mine.length} seat${mine.length === 1 ? "" : "s"}.`);
    await seatSale(to, keys.map((k) => seatOf(k)));
    await sql.begin(async (tx) => { for (let i = 0; i < mine.length; i++) await tx`UPDATE movie_seat_bookings SET show_id = ${to.id}, seat_row = ${keys[i][0]}, seat_number = ${Number(keys[i].slice(1))}, admitted_at = NULL, admitted_by = NULL WHERE id = ${mine[i].id}`; await tx`UPDATE movie_snacks SET show_id = ${to.id} WHERE booking_ref = ${ref} AND show_id = ${from}`; })
      .catch((e: any) => { throw e?.code === "23505" ? new ShopError("One of those seats has just been taken. Choose another.", 409) : e; });
    const s = await storage.getSettings(), b = mine[0]; let told = false;
    if (b.guestPhone) told = (await sendSms({ source: "Movie show change", settings: s, to: b.guestPhone, message: `Hi ${firstName(b.guestName)}, your seats are now for ${showLabel(to)}: ${keys.join(", ")}. Ticket: ${await ticketLink(ref)} - ${s.hotelName}` })).ok;
    res.json({ told });
  }));

  app.get("/api/movie-tickets", M, wrap(async (_req, res) => {
    const today = hotelToday(), from = Date.now() - 60 * 86400e3, { opensBefore } = await movieSetup();
    const [shows, seats, scans, snacks] = await Promise.all([storage.listMovieShows(), storage.listMovieSeatBookings(), sql`SELECT * FROM movie_ticket_scans WHERE at > ${from} ORDER BY id DESC LIMIT 2000`, sql`SELECT m.* FROM movie_snacks m JOIN movie_shows s ON s.id = m.show_id WHERE s.show_date >= ${today} AND s.status = 'scheduled' AND m.paid = 1 ORDER BY m.sent_at IS NOT NULL, m.id`]);
    const out: DoorHome = { opensBefore, snacks: (snacks as any[]).map(asSnacks), scans: (scans as any[]).map((x) => ({ id: x.id, at: Number(x.at), by: x.by_name, code: x.code, ok: !!x.ok, result: x.result, guest: x.guest_name, seat: x.seat, show: x.show_label, showId: x.show_id })),
      shows: shows.filter((s) => s.status === "scheduled" && showWindow(s, opensBefore).end > Date.now() - 3 * 3600e3 && s.showDate <= today).sort((a, b) => (a.showDate + a.startTime).localeCompare(b.showDate + b.startTime)).map((s) => { const w = showWindow(s, opensBefore), mine = seats.filter((b) => b.showId === s.id && b.status !== "cancelled"); return { id: s.id, name: s.name, day: s.showDate, start: s.startTime, end: s.endTime, state: Date.now() < w.opens ? "soon" : Date.now() > w.end ? "over" : "open", sold: mine.length, inside: mine.filter((b) => b.admittedAt).length, unpaid: mine.filter((b) => b.ticketPrice - b.amountPaid - b.creditedAmount > 0.5).length }; }) };
    res.json(out);
  }));
  app.post("/api/movie-tickets/scan", M, wrap(async (req, res) => res.json(await scan(req))));
  /** Sends the snacks a guest paid for with the seat to the bar or kitchen; the money held is taken off the bill. */
  app.post("/api/movie-tickets/snacks/:id/send", M, wrap(async (req, res) => {
    const id = Number(req.params.id) || 0, [s] = await sql`UPDATE movie_snacks SET sent_at = ${Date.now()}, sent_by = ${who(req)} WHERE id = ${id} AND paid = 1 AND sent_at IS NULL RETURNING *` as any[];
    if (!s) throw new ShopError("These snacks were already sent.", 409);
    let c: any = null, sent: Awaited<ReturnType<typeof sendRound>>;
    try {
      [c] = await db.insert(posCustomers).values({ customerNo: await storage.getNextSequenceNumber("pos_customer"), name: `${s.guest_name} (movie)`, phone: s.guest_phone, status: "open", createdBy: who(req), createdAt: Date.now(), payToken: randomBytes(12).toString("hex") } as any).returning();
      sent = await sendRound(c, { servedByStaffId: Number(req.body?.servedByStaffId), items: s.items.map((i: SnackLine) => ({ menuItemId: i.menuItemId, quantity: i.quantity, choices: [], notes: "Movie room" })) }, who(req));
    } catch (e) { if (c) await db.delete(posCustomers).where(eq(posCustomers.id, c.id)); await sql`UPDATE movie_snacks SET sent_at = NULL, sent_by = NULL WHERE id = ${id}`; throw e; }
    await sql`UPDATE movie_snacks SET customer_id = ${c.id}, order_nos = ${sent.map((o) => o.orderNo).join(", ")} WHERE id = ${id}`;
    const paid = await settleDeposit(c, who(req)).catch((e: any) => { console.error("[movie] snacks deposit:", e?.message); return null; });
    res.json({ orders: sent, bill: c.customerNo, left: paid ? paid.balance : r2(sent.reduce((a, o) => a + o.total, 0)) });
  }));
}
