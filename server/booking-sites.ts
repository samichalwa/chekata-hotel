// Booking.com, Airbnb and other sites. The app reads each site's calendar and closes those nights here; the site reads ours and closes its own.
// A site sends back the nights it closed because of us. Those are left out: only nights it was not told about are a booking of its own.
import { randomBytes } from "node:crypto";
import { lookup as dnsLookup } from "node:dns";
import https from "node:https";
import { isIP } from "node:net";
import type { Express, Request } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { day, invoiceRoom } from "./booking-lines";
import { runWithEnvironment } from "./db-context";
import { hotelToday, notifyHolders } from "./director";
import { oneAtATime } from "./guards";
import { idOf } from "./payables";
import { ShopError, n, r2, str, who, wrap } from "./shop";
import { EVERY, nextDay, nightsIn, readCalendar, runs, type OutsideDates, type SiteLink, type SitesView } from "@shared/booking-sites";

const P = "/api/booking-sites", LINK = "/booking-sites", LATE = 6 * 3600e3;
const LOCAL = process.env.CALENDARS_ALLOW_LOCAL === "1"; // Only for trying it out on a private machine

// ---------- reading a site ----------
const priv = (ip: string): boolean => {
  const v = ip.toLowerCase().replace(/^::ffff:/, ""); if (v.includes(":")) return /^(::|f[cd]|fe[89ab]|ff|2001:db8|64:ff9b)/.test(v);
  const [a, b] = v.split(".").map(Number); return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
};
const guarded = (host: string, o: any, cb: any) => dnsLookup(host, { ...o, all: true }, (e: any, list: any) => {
  if (e) return cb(e); if (!LOCAL && list.some((x: any) => priv(x.address))) return cb(new Error("That address can't be used."));
  return o?.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
});
function fetchCalendar(url: string, hops = 0): Promise<string> {
  return new Promise((ok, no) => {
    let u: URL; try { u = new URL(url); } catch { return no(new Error("That is not a web address.")); }
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (u.protocol !== "https:" || u.username) return no(new Error("The link must start with https://"));
    if (!LOCAL && ((isIP(host) && priv(host)) || (u.port && u.port !== "443"))) return no(new Error("That address can't be used."));
    const req = https.get(u, { lookup: guarded as any, headers: { "User-Agent": "TheChekata-Calendar/1.0", Accept: "text/calendar, text/plain, */*" }, rejectUnauthorized: !LOCAL }, (res) => {
      const s = res.statusCode ?? 0;
      if (s >= 300 && s < 400 && res.headers.location) { res.resume(); clearTimeout(t); return hops >= 4 ? no(new Error("The link kept moving to another address.")) : fetchCalendar(new URL(res.headers.location, u).toString(), hops + 1).then(ok, no); }
      if (s !== 200) { res.resume(); clearTimeout(t); return no(new Error(s === 404 || s === 410 ? "The site says this link no longer exists. Copy a new one from the site." : `The site answered with error ${s}.`)); }
      const parts: Buffer[] = []; let size = 0;
      res.on("data", (d: Buffer) => { size += d.length; if (size > 3e6) req.destroy(new Error("The calendar is too large.")); else parts.push(d); });
      res.on("end", () => { clearTimeout(t); ok(Buffer.concat(parts).toString("utf8")); }); res.on("error", no);
    });
    const t = setTimeout(() => req.destroy(new Error("The site did not answer in time.")), 20_000);
    req.on("error", (e: any) => { clearTimeout(t); no(/^E[A-Z]+$|CERT|SSL/.test(String(e?.code ?? "")) ? new Error("The site could not be reached.") : e); });
  });
}

// ---------- what is closed ----------
const rowsOf = async () => await sql`SELECT o.*, c.site, r.name AS room, b.guest_name, b.status AS b_status FROM outside_dates o JOIN room_calendars c ON c.id = o.calendar_id JOIN rooms r ON r.id = o.room_id
  LEFT JOIN accommodation_bookings b ON b.id = o.booking_id AND b.status <> 'cancelled' WHERE o.ignored = 0 AND o.end_on > ${hotelToday()} ORDER BY o.start_on, o.id` as any[];
async function datesNow(): Promise<(OutsideDates & { calendarId: number; told: boolean; clashTold: boolean })[]> {
  const today = hotelToday(), [rows, own] = await Promise.all([rowsOf(), sql`SELECT id, room_id, guest_name, check_in, check_out, status FROM accommodation_bookings WHERE status NOT IN ('cancelled', 'checked_out') AND check_out > ${today}` as any]) as any[][];
  return rows.map((o) => {
    const mine = own.find((b) => b.room_id === o.room_id && b.id !== o.booking_id && b.check_in < o.end_on && b.check_out > o.start_on), other = rows.find((x) => x.id !== o.id && x.room_id === o.room_id && x.calendar_id !== o.calendar_id && x.start_on < o.end_on && x.end_on > o.start_on);
    return { id: o.id, calendarId: o.calendar_id, roomId: o.room_id, room: o.room, site: o.site, start: o.start_on, end: o.end_on, guest: o.guest_name ?? null, bookingId: o.guest_name ? o.booking_id : null, told: !!o.told, clashTold: !!o.clash_told,
      clash: mine ? `${mine.guest_name}, ${day(mine.check_in)} to ${day(mine.check_out)}` : other ? `a booking on ${other.site}, ${day(other.start_on)} to ${day(other.end_on)}` : null, own: mine && !o.guest_name ? { id: mine.id, name: mine.guest_name } : null };
  });
}

// ---------- keeping in step ----------
const tell = (title: string, body: string) => notifyHolders("ACC031", { category: "booking", title, body, linkPath: LINK });
async function settle(c: any, text: string) {
  const events = readCalendar(text), today = hotelToday(), now = Date.now(), last = nextDay(today, 730), notes: [string, string][] = [];
  await oneAtATime(async () => {
    const [cal] = await sql`SELECT c.*, r.name AS room FROM room_calendars c JOIN rooms r ON r.id = c.room_id WHERE c.id = ${c.id}` as any[]; if (!cal || cal.url !== c.url) return;
    const rows = await sql`SELECT o.*, b.guest_name FROM outside_dates o LEFT JOIN accommodation_bookings b ON b.id = o.booking_id AND b.status <> 'cancelled' WHERE o.calendar_id = ${c.id} AND o.end_on > ${today}` as any[];
    const known = new Set(rows.flatMap((r) => nightsIn(r.start_on, r.end_on))), told: Record<string, number> = JSON.parse(cal.served_json || "{}"), at = n(cal.read_at), left = new Map<string, number>();
    events.forEach((e, i) => { for (const d of nightsIn(e.start < today ? today : e.start, e.end > last ? last : e.end)) if (!left.has(d) && (e.sure || known.has(d) || told[d] !== at)) left.set(d, i); });
    const span = (a: string, b: string) => `${cal.room}, ${day(a)} to ${day(b)}`;
    for (const r of rows) {
      const its = nightsIn(r.start_on < today ? today : r.start_on, r.end_on), still = its.filter((d) => left.has(d)); still.forEach((d) => left.delete(d));
      if (still.length === its.length) {
        if (!r.told && now - n(r.created_at) > LATE) { await sql`UPDATE outside_dates SET told = 1 WHERE id = ${r.id}`; if (!r.ignored) notes.push([`New booking on ${cal.site}`, `${span(r.start_on, r.end_on)}. Those nights are now closed here. Add the guest's details.`]); }
        continue;
      }
      if (still.length) {
        const [first, ...more] = runs(still), from = r.start_on < today && first.start === today ? r.start_on : first.start; await sql`UPDATE outside_dates SET start_on = ${from}, end_on = ${first.end}, clash_told = 0 WHERE id = ${r.id}`;
        for (const m of more) for (const d of nightsIn(m.start, m.end)) left.set(d, -1);
        if (r.told && !r.ignored) notes.push([`Dates changed on ${cal.site}`, `${span(r.start_on, r.end_on)} is now ${day(from)} to ${day(first.end)}.${r.guest_name ? ` Change ${r.guest_name}'s booking to match.` : ""}`]);
      } else {
        await sql`DELETE FROM outside_dates WHERE id = ${r.id}`;
        if (r.told && !r.ignored) notes.push([`Cancelled on ${cal.site}`, `${span(r.start_on, r.end_on)} is open again on ${cal.site}.${r.guest_name ? ` Cancel ${r.guest_name}'s booking here if the guest is not coming.` : ""}`]);
      }
    }
    for (const r of runs(Array.from(left.keys()), (d) => left.get(d))) {
      // Nights we gave back a short while ago can still show as closed on the site, so they stay closed here and nobody is called yet.
      const late = !events[left.get(r.start) ?? -1]?.sure && nightsIn(r.start, r.end).some((d) => told[d] && now - told[d] < LATE);
      await sql`INSERT INTO outside_dates (calendar_id, room_id, start_on, end_on, told, created_at) VALUES (${c.id}, ${cal.room_id}, ${r.start}, ${r.end}, ${late ? 0 : 1}, ${now})`;
      if (!late) notes.push([`New booking on ${cal.site}`, `${span(r.start, r.end)}. Those nights are now closed here. Add the guest's details.`]);
    }
    await sql`UPDATE room_calendars SET last_ok = ${now}, last_try = ${now}, last_error = NULL, fails = 0 WHERE id = ${c.id}`;
  });
  if (notes.length > 6) await tell(`${notes.length} changes on ${c.site}`, "The dates booked there have changed. Open Booking sites to see them."); else for (const [t, b] of notes) await tell(t, b);
}
const running = new Map<string, Promise<string | null>>();
/** Reads one site's calendar. Returns what went wrong, or null. */
function refresh(c: any, env = ""): Promise<string | null> {
  const key = `${env}${c.id}`, busy = running.get(key); if (busy) return busy;
  const run = (async () => {
    try { await settle(c, await fetchCalendar(c.url)); return null; }
    catch (e: any) {
      const why = String(e?.message ?? "The site could not be read.").slice(0, 200), [r] = await sql`UPDATE room_calendars SET last_try = ${Date.now()}, last_error = ${why}, fails = fails + 1 WHERE id = ${c.id} AND url = ${c.url} RETURNING fails, site, (SELECT name FROM rooms WHERE id = room_id) AS room` as any[];
      if (r?.fails === 3) await tell(`${r.site} calendar not read`, `${r.room}: ${why} New bookings there are not closing the room here until this is put right.`);
      return why;
    } finally { running.delete(key); }
  })();
  running.set(key, run); return run;
}
async function warnClashes() {
  for (const d of await datesNow()) {
    if (d.clash && !d.clashTold) { await sql`UPDATE outside_dates SET clash_told = 1 WHERE id = ${d.id}`; await tell(`Double booking: ${d.room}`, `${d.site} has ${day(d.start)} to ${day(d.end)}, and so does ${d.clash}. Move one of them to another room.`); }
    else if (!d.clash && d.clashTold) await sql`UPDATE outside_dates SET clash_told = 0 WHERE id = ${d.id}`;
  }
}
const minutes = async () => { const [s] = await sql`SELECT site_check_minutes FROM settings ORDER BY id LIMIT 1` as any[]; return n(s?.site_check_minutes) || 15; };
async function checkAll(env: string, force = false) {
  const wait = force ? 0 : await minutes() * 60e3 - 30e3, due = await sql`SELECT * FROM room_calendars WHERE url IS NOT NULL AND COALESCE(last_try, 0) <= ${Date.now() - wait} ORDER BY COALESCE(last_try, 0)` as any[];
  for (let i = 0; i < due.length; i += 5) await Promise.all(due.slice(i, i + 5).map((c) => refresh(c, env)));
  await warnClashes(); return due.length;
}
let busy = false;
export function startBookingSites(log: (m: string) => void) {
  const tick = async () => {
    if (busy) return; busy = true;
    try { for (const env of (process.env.TEST_DATABASE_URL ? ["live", "test"] : ["live"]) as ("live" | "test")[]) await runWithEnvironment(env, () => checkAll(env)).catch((e: any) => log(`booking sites (${env}) failed: ${e?.message ?? e}`)); } finally { busy = false; }
  };
  setTimeout(tick, 45_000); setInterval(tick, 60_000);
}

// ---------- our calendar, read by the site ----------
async function ourNights(c: any): Promise<string[]> {
  const today = hotelToday(), out = new Set<string>(), add = (a: string, b: string) => nightsIn(a < today ? today : a, b).forEach((d) => out.add(d));
  const [own, other, theirs, room] = await Promise.all([
    sql`SELECT check_in, check_out FROM accommodation_bookings WHERE room_id = ${c.room_id} AND status NOT IN ('cancelled', 'checked_out') AND check_out > ${today}`,
    sql`SELECT start_on, end_on FROM outside_dates WHERE room_id = ${c.room_id} AND calendar_id <> ${c.id} AND ignored = 0 AND end_on > ${today}`,
    sql`SELECT start_on, end_on FROM outside_dates WHERE calendar_id = ${c.id} AND ignored = 0 AND end_on > ${today}`,
    sql`SELECT status FROM rooms WHERE id = ${c.room_id}`]) as any[][];
  own.forEach((b) => add(b.check_in, b.check_out)); other.forEach((b) => add(b.start_on, b.end_on));
  if (room[0]?.status === "maintenance") add(today, nextDay(today, 365)); // The app doesn't sell this room either
  theirs.forEach((b) => nightsIn(b.start_on, b.end_on).forEach((d) => out.delete(d)));
  return Array.from(out).sort();
}
/** The site opens this without signing in, so it is added before the sign-in check. It holds dates only, never names. */
export function registerSiteCalendar(app: Express) {
  app.get("/api/public/room-calendars/:id/:token.ics", (req, _res, next) => (req.query.env === "test" ? runWithEnvironment("test", next) : next()), wrap(async (req, res) => {
    const env = req.query.env === "test" ? "test" : "live", [c] = await sql`SELECT * FROM room_calendars WHERE id = ${idOf(req)} AND token = ${String(req.params.token)}` as any[]; if (!c) throw new ShopError("Not found", 404);
    let nights = await ourNights(c);
    // A person looking at the link is not the site being told.
    if (req.headers["sec-fetch-mode"] !== "navigate") {
      const old: Record<string, number> = JSON.parse(c.served_json || "{}"), at = n(c.read_at);
      // Before the site is told of new nights, its own bookings are read, so a booking made there first is not mistaken for ours.
      if (c.url && nights.some((d) => old[d] !== at)) { let t: any; await Promise.race([refresh(c, env), new Promise((ok) => { t = setTimeout(ok, 8000); })]); clearTimeout(t); void warnClashes().catch(() => {}); nights = await ourNights(c); }
      const now = Date.now(), keep: Record<string, number> = {}, today = hotelToday();
      for (const [d, t] of Object.entries(old)) if (d >= today && now - (t === at ? now : t) < LATE) keep[d] = t === at ? Math.max(at, now - 1) : t;
      for (const d of nights) keep[d] = now;
      await sql`UPDATE room_calendars SET served_json = ${JSON.stringify(keep)}, read_at = ${now} WHERE id = ${c.id}`;
    }
    const stamp = `${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`, flat = (d: string) => d.replace(/-/g, "");
    res.type("text/calendar; charset=utf-8").set("Cache-Control", "no-store").send(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//The Chekata//Rooms//EN", "CALSCALE:GREGORIAN",
      ...runs(nights).flatMap((r) => ["BEGIN:VEVENT", `UID:${c.room_id}-${flat(r.start)}-${flat(r.end)}@thechekata.com`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${flat(r.start)}`, `DTEND;VALUE=DATE:${flat(r.end)}`, "SUMMARY:Not available", "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n"));
  }));
}

export function registerBookingSiteRoutes(app: Express) {
  const A = requireModule("accommodation"), env = (req: Request) => String((req as any).user?.environment ?? "live");
  const sites = async () => (await sql`SELECT i.label FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = 'booking_site' AND i.active = 1 ORDER BY i.sort_order, i.id` as any[]).map((r) => r.label as string);
  const outside = async (id: number) => { const [o] = await sql`SELECT o.*, c.site FROM outside_dates o JOIN room_calendars c ON c.id = o.calendar_id WHERE o.id = ${id}` as any[]; if (!o) throw new ShopError("Those dates are no longer booked on the site.", 404); return o; };
  const address = async (v: unknown, id: number) => {
    const url = str(v, 1000); if (!url) return null;
    if (/\/api\/public\/room-calendars\//.test(url)) throw new ShopError("That is the hotel's own link. Paste the one from the booking site.");
    const [used] = await sql`SELECT r.name FROM room_calendars c JOIN rooms r ON r.id = c.room_id WHERE c.url = ${url} AND c.id <> ${id}` as any[]; if (used) throw new ShopError(`That link is already used for ${used.name}. Each room has its own link.`, 409);
    try { readCalendar(await fetchCalendar(url)); } catch (e: any) { throw new ShopError(e?.message ?? "The link could not be opened."); }
    return url;
  };
  const read = async (req: Request, id: number) => { const [c] = await sql`SELECT * FROM room_calendars WHERE id = ${id}` as any[]; if (c?.url) { await refresh(c, env(req)); await warnClashes(); } };

  app.get(P, A, wrap(async (_req, res) => {
    const [links, rooms, dates] = await Promise.all([sql`SELECT c.*, r.name AS room FROM room_calendars c JOIN rooms r ON r.id = c.room_id ORDER BY r.name, c.site`, sql`SELECT id, name FROM rooms ORDER BY name`, datesNow()]) as [any[], any[], OutsideDates[]];
    res.json({ links: links.map((c): SiteLink => ({ id: c.id, roomId: c.room_id, room: c.room, site: c.site, url: c.url, token: c.token, lastOk: c.last_ok ? Number(c.last_ok) : null, lastError: c.last_error, readAt: c.read_at ? Number(c.read_at) : null })), dates, rooms, sites: await sites(), minutes: await minutes() } satisfies SitesView);
  }));
  app.get(`${P}/dates`, A, wrap(async (_req, res) => { res.json(await datesNow()); }));
  app.post(P, A, wrap(async (req, res) => {
    const roomId = n(req.body?.roomId), site = str(req.body?.site, 60), room = await storage.getRoom(roomId); if (!room) throw new ShopError("Choose the room.");
    if (!(await sites()).includes(site)) throw new ShopError("Choose the booking site.");
    if ((await sql`SELECT 1 FROM room_calendars WHERE room_id = ${roomId} AND site = ${site}` as any[]).length) throw new ShopError(`${room.name} is already connected to ${site}.`, 409);
    const url = await address(req.body?.url, 0), [c] = await sql`INSERT INTO room_calendars (room_id, site, url, token, created_by, created_at) VALUES (${roomId}, ${site}, ${url}, ${randomBytes(18).toString("hex")}, ${who(req)}, ${Date.now()}) RETURNING id` as any[];
    await read(req, c.id); res.status(201).json({ id: c.id });
  }));
  app.put(`${P}/:id`, A, wrap(async (req, res) => {
    const id = idOf(req), url = await address(req.body?.url, id), [c] = await sql`UPDATE room_calendars SET url = ${url}, last_error = NULL, fails = 0 WHERE id = ${id} RETURNING id` as any[]; if (!c) throw new ShopError("Not found", 404);
    await read(req, id); res.json({ ok: true });
  }));
  app.delete(`${P}/:id`, A, wrap(async (req, res) => { const id = idOf(req); await oneAtATime(async () => { await sql`DELETE FROM outside_dates WHERE calendar_id = ${id}`; await sql`DELETE FROM room_calendars WHERE id = ${id}`; }); res.status(204).end(); }));
  app.post(`${P}/check`, A, wrap(async (req, res) => { await checkAll(env(req), true); const bad = await sql`SELECT count(*)::int AS k FROM room_calendars WHERE url IS NOT NULL AND last_error IS NOT NULL` as any[]; res.json({ failed: bad[0].k }); }));
  app.put(`${P}-setup`, A, wrap(async (req, res) => { const m = n(req.body?.minutes); if (!EVERY.includes(m)) throw new ShopError("Choose how often to check."); await sql`UPDATE settings SET site_check_minutes = ${m}`; res.json({ minutes: m }); }));

  // ---------- the guest behind the dates ----------
  app.post(`${P}/dates/:id/guest`, A, wrap(async (req, res) => {
    const b = req.body ?? {}, name = str(b.name, 120), phone = str(b.phone, 25) || null, email = str(b.email, 120) || null, guests = n(b.guests) || 1, total = r2(n(b.amount));
    if (name.length < 2) throw new ShopError("Enter the guest's name."); if (phone && phone.replace(/\D/g, "").length < 9) throw new ShopError("Check the phone number."); if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ShopError("Check the email address.");
    if (guests > 2) throw new ShopError("A booking cannot have more than 2 guests."); if (!(total > 0)) throw new ShopError("Enter the price of the whole stay.");
    const made = await oneAtATime(async () => {
      const o = await outside(idOf(req)), d = (await datesNow()).find((x) => x.id === o.id); if (!d) throw new ShopError("Those dates are no longer booked on the site.", 404);
      if (d.guest) throw new ShopError(`${d.guest}'s details are already added.`, 409); if (d.clash) throw new ShopError(`${d.room} is also taken by ${d.clash}. Move that booking first.`, 409);
      const now = Date.now(), k = await storage.createAccommodationBooking({ roomId: o.room_id, checkIn: o.start_on, checkOut: o.end_on, numberOfGuests: guests, guestName: name, guestPhone: phone, guestEmail: email, notes: str(b.notes, 500) || null, rate: r2(total / nightsIn(o.start_on, o.end_on).length), totalAmount: total, amountPaid: 0,
        status: "confirmed", overriddenBy: who(req), overriddenAt: now, overrideReason: `Booked on ${o.site}`, createdAt: now } as any);
      await sql`UPDATE outside_dates SET booking_id = ${k.id}, told = 1 WHERE id = ${o.id}`; return k;
    });
    await invoiceRoom({ ...made, guestEmail: null } as any, { name, phone, email: null, notes: null } as any); // The site has already written to the guest, so nothing is emailed
    res.status(201).json(made);
  }));
  app.post(`${P}/dates/:id/same`, A, wrap(async (req, res) => {
    const id = idOf(req), d = (await datesNow()).find((x) => x.id === id); if (!d?.own || d.own.id !== n(req.body?.bookingId)) throw new ShopError("That booking no longer has these dates.", 409);
    if ((await sql`SELECT 1 FROM outside_dates WHERE booking_id = ${d.own.id} AND id <> ${id} AND end_on > ${hotelToday()} AND room_id = ${d.roomId} AND calendar_id <> (SELECT calendar_id FROM outside_dates WHERE id = ${id})` as any[]).length) throw new ShopError(`${d.own.name}'s booking is already matched to another site.`, 409);
    await sql`UPDATE outside_dates SET booking_id = ${d.own.id}, clash_told = 0, told = 1 WHERE id = ${id}`; res.json({ ok: true });
  }));
  app.post(`${P}/dates/:id/not-a-booking`, A, wrap(async (req, res) => { const o = await outside(idOf(req)); await sql`UPDATE outside_dates SET ignored = 1, ignored_by = ${who(req)}, booking_id = NULL WHERE id = ${o.id}`; res.json({ ok: true }); }));
}
