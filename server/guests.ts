// Guest history. Bookings are not changed: each guest record holds phone numbers, and every booking with one of those numbers is theirs.
// A number not seen before gets a record of its own the next time the guests are read. ID copies stay on the booking and are never sent from here.
import type { Express } from "express";
import { sql } from "./storage";
import { requireModule } from "./auth";
import { hotelToday } from "./director";
import { loadGroups, roomDues } from "./groups";
import { oneAtATime } from "./guards";
import { idOf } from "./payables";
import { ShopError, cleanPhone, n, r2, str, who, wrap } from "./shop";
import { phoneKey, type Guest, type GuestHint, type GuestPage, type Visit } from "@shared/guests";

const P = "/api/guests", pos = (v: number) => r2(Math.max(0, v));
/** Phone numbers are shown the way staff write them. */
const shown = (raw: unknown) => cleanPhone(raw) || str(raw, 25);

async function visits(): Promise<(Visit & { phone: string })[]> {
  const [rooms, halls, seats, tables, groups] = await Promise.all([
    sql`SELECT b.*, r.name AS room FROM accommodation_bookings b LEFT JOIN rooms r ON r.id = b.room_id WHERE b.guest_phone IS NOT NULL`,
    sql`SELECT b.*, f.name AS hall FROM facility_bookings b LEFT JOIN facilities f ON f.id = b.facility_id WHERE b.client_phone IS NOT NULL AND b.group_id IS NULL`,
    sql`SELECT b.*, s.name AS show, s.show_date FROM movie_seat_bookings b LEFT JOIN movie_shows s ON s.id = b.show_id WHERE b.guest_phone IS NOT NULL ORDER BY b.id`,
    sql`SELECT * FROM table_reservations`, loadGroups(),
  ]) as [any[], any[], any[], any[], Awaited<ReturnType<typeof loadGroups>>];
  const out: (Visit & { phone: string })[] = [];
  const add = (phone: unknown, v: Omit<Visit, "key" | "note"> & { note?: string | null }) => { const key = phoneKey(phone); if (key) out.push({ note: null, ...v, key, phone: shown(phone) }); };
  for (const b of rooms) {
    // In a group the group pays; the guest's own part is what was charged to the room.
    const g = !!b.group_id, own = b.guest_extras ? n(b.pos_charges) : 0, off = b.status === "cancelled";
    add(b.guest_phone, { name: b.guest_name, email: b.guest_email, kind: "room", what: b.room ?? "Room", from: b.check_in, to: b.check_out, status: b.status, cancelled: off, created: Number(b.created_at), link: "/accommodation", note: g ? `Booked by ${b.group_name}` : null,
      total: g ? r2(own) : r2(n(b.total_amount) - n(b.credited_amount)), paid: r2(n(g ? b.guest_paid : b.amount_paid)),
      due: off ? 0 : g ? roomDues({ totalAmount: b.total_amount, amountPaid: b.amount_paid, creditedAmount: b.credited_amount, posCharges: b.pos_charges, guestExtras: b.guest_extras, guestPaid: b.guest_paid }).guest : pos(b.total_amount - b.amount_paid - n(b.credited_amount)) });
  }
  for (const b of halls) add(b.client_phone, { name: b.client_name, email: b.client_email, kind: "hall", what: b.hall ?? "Hall", from: b.event_date, to: null, status: b.status, cancelled: b.status === "cancelled", created: Number(b.created_at), link: "/facilities",
    total: r2(b.total_amount - n(b.credited_amount)), paid: r2(b.amount_paid), due: b.status === "cancelled" ? 0 : pos(b.total_amount - b.amount_paid - n(b.credited_amount)) });
  // Seats bought together are one visit for each show.
  const sold = new Map<string, any[]>();
  for (const s of seats) { const k = `${s.booking_ref}:${s.show_id}`; sold.set(k, [...(sold.get(k) ?? []), s]); }
  for (const all of Array.from(sold.values())) {
    const live = all.filter((s) => s.status !== "cancelled"), l = live.length ? live : all, sum = (k: string) => l.reduce((t: number, s: any) => t + n(s[k]), 0), [s] = l;
    add(s.guest_phone, { name: s.guest_name, email: s.guest_email, kind: "movie", what: `${s.show ?? "Movie"}, ${l.length} seat${l.length === 1 ? "" : "s"}`, from: s.show_date ?? new Date(Number(s.created_at) + 108e5).toISOString().slice(0, 10), to: null, status: live.length ? s.status : "cancelled", cancelled: !live.length, created: Number(s.created_at), link: "/movie-room",
      total: r2(sum("ticket_price") - sum("credited_amount")), paid: r2(sum("amount_paid")), due: live.length ? pos(sum("ticket_price") - sum("amount_paid") - sum("credited_amount")) : 0 });
  }
  for (const t of tables) { const off = ["cancelled", "rejected", "no_show"].includes(t.status);
    add(t.guest_phone, { name: t.guest_name, email: t.guest_email, kind: "table", what: `${t.outlet === "bar" ? "Bar" : "Restaurant"} table for ${t.party_size}`, from: t.reservation_date, to: null, status: t.status, cancelled: off, created: Number(t.created_at), link: "/online-bookings/reservations", total: r2(n(t.deposit_paid)), paid: r2(n(t.deposit_paid)), due: 0 }); }
  for (const g of groups) add(g.phone, { name: g.contact, email: g.email, kind: "group", what: g.name, from: g.first ?? new Date(g.createdAt + 108e5).toISOString().slice(0, 10), to: g.last !== g.first ? g.last : null, status: g.cancelled ? "cancelled" : g.due > 0.5 ? "unpaid" : "paid", cancelled: g.cancelled, created: g.createdAt, link: `/groups?open=${g.id}`, total: g.total, paid: g.paid, due: g.cancelled ? 0 : g.due });
  return out.sort((a, b) => b.created - a.created);
}

/** Every phone number on a booking gets a record, named as on the newest booking. */
const addMissing = (all: (Visit & { phone: string })[]) => oneAtATime(async () => {
  const have = new Set((await sql`SELECT key FROM guest_phones` as any[]).map((r) => r.key));
  for (const v of all) { if (have.has(v.key)) continue; have.add(v.key);
    await sql`WITH g AS (INSERT INTO guests (name, email, created_at) VALUES (${v.name}, ${v.email || null}, ${Date.now()}) RETURNING id) INSERT INTO guest_phones (key, phone, guest_id) SELECT ${v.key}, ${v.phone}, id FROM g`; }
});

async function load(only?: number): Promise<GuestPage[]> {
  const all = await visits(); await addMissing(all);
  const [people, phones] = await Promise.all([only ? sql`SELECT * FROM guests WHERE id = ${only}` : sql`SELECT * FROM guests`, sql`SELECT * FROM guest_phones ORDER BY phone`]) as any[][], today = hotelToday();
  const owner = new Map(phones.map((p) => [p.key, p.guest_id])), mine = new Map<number, Visit[]>(), nums = new Map<number, Guest["phones"]>();
  for (const { phone: _p, ...v } of all) { const id = owner.get(v.key); if (id) mine.set(id, [...(mine.get(id) ?? []), v]); }
  for (const p of phones) nums.set(p.guest_id, [...(nums.get(p.guest_id) ?? []), { key: p.key, phone: p.phone }]);
  return people.map((g) => {
    const history = (mine.get(g.id) ?? []).sort((a, b) => b.from.localeCompare(a.from)), live = history.filter((v) => !v.cancelled), past = live.filter((v) => v.from <= today), later = live.filter((v) => v.from > today);
    return { id: g.id, name: g.name, email: g.email ?? history.find((v) => v.email)?.email ?? null, notes: g.notes, offers: !!g.offers, offersAt: g.offers_at ? Number(g.offers_at) : null, offersBy: g.offers_by, phones: nums.get(g.id) ?? [],
      visits: past.length, spent: r2(live.reduce((t, v) => t + v.paid, 0)), due: r2(live.reduce((t, v) => t + v.due, 0)), last: past[0]?.from ?? null, next: later[later.length - 1]?.from ?? null, history };
  });
}
const one = async (id: number) => { const [g] = id ? await load(id) : []; if (!g) throw new ShopError("Guest not found", 404); return g; };

function read(b: any) {
  const name = str(b?.name, 120), email = str(b?.email, 120) || null;
  if (name.length < 2) throw new ShopError("Enter the guest's name.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ShopError("Check the email address.");
  return { name, email, notes: str(b?.notes, 2000) || null, offers: b?.offers === true ? 1 : 0 };
}
async function newPhone(raw: unknown) {
  const key = phoneKey(raw); if (!key) throw new ShopError("Check the phone number.");
  await addMissing(await visits());
  const [taken] = await sql`SELECT g.name FROM guest_phones p JOIN guests g ON g.id = p.guest_id WHERE p.key = ${key}` as any[];
  if (taken) throw new ShopError(`${shown(raw)} already belongs to ${taken.name}. Open that guest, or join the two records.`, 409);
  return { key, phone: shown(raw) };
}

export function registerGuestRoutes(app: Express) {
  const A = requireModule("accommodation");
  app.get(P, A, wrap(async (_req, res) => { res.json((await load()).map(({ history: _h, ...g }) => g).sort((a, b) => (b.next ?? b.last ?? "").localeCompare(a.next ?? a.last ?? "") || a.name.localeCompare(b.name))); }));
  /** What the booking forms fill in when a known number is typed. */
  app.get(`${P}/lookup`, A, wrap(async (req, res) => {
    const key = phoneKey(req.query.phone), all = key ? await visits() : [];
    if (key && all.some((v) => v.key === key)) await addMissing(all.filter((v) => v.key === key));
    const [g] = key ? await sql`SELECT g.* FROM guest_phones p JOIN guests g ON g.id = p.guest_id WHERE p.key = ${key}` as any[] : [];
    if (!g) return void res.json(null);
    const keys = new Set((await sql`SELECT key FROM guest_phones WHERE guest_id = ${g.id}` as any[]).map((r) => r.key)), mine = all.filter((v) => keys.has(v.key));
    res.json({ id: g.id, name: g.name, email: g.email ?? mine.find((v) => v.email)?.email ?? null, notes: g.notes, visits: mine.filter((v) => !v.cancelled && v.from <= hotelToday()).length } satisfies GuestHint);
  }));
  /** Only the guests who agreed to be contacted. */
  app.get(`${P}/offers.csv`, A, wrap(async (_req, res) => {
    const cell = (v: unknown) => { const s = String(v ?? ""); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };
    const rows = (await load()).filter((g) => g.offers).map((g) => [g.name, g.phones.map((p) => p.phone).join(" / "), g.email, g.last].map(cell).join(","));
    res.setHeader("Content-Type", "text/csv; charset=utf-8"); res.setHeader("Content-Disposition", 'attachment; filename="guests-who-agreed-to-offers.csv"'); res.send(`\ufeff${["Name", "Phone", "Email", "Last visit"].join(",")}\n${rows.join("\n")}\n`);
  }));
  app.get(`${P}/:id`, A, wrap(async (req, res) => { res.json(await one(idOf(req))); }));
  app.post(P, A, wrap(async (req, res) => {
    const g = read(req.body), p = await newPhone(req.body?.phone), at = g.offers ? Date.now() : null;
    const [r] = await sql`WITH g AS (INSERT INTO guests (name, email, notes, offers, offers_at, offers_by, created_at) VALUES (${g.name}, ${g.email}, ${g.notes}, ${g.offers}, ${at}, ${at ? who(req) : null}, ${Date.now()}) RETURNING id) INSERT INTO guest_phones (key, phone, guest_id) SELECT ${p.key}, ${p.phone}, id FROM g RETURNING guest_id` as any[];
    res.status(201).json(await one(r.guest_id));
  }));
  app.patch(`${P}/:id`, A, wrap(async (req, res) => {
    const id = idOf(req), old = await one(id), g = read(req.body), changed = !!g.offers !== old.offers;
    await sql`UPDATE guests SET name = ${g.name}, email = ${g.email}, notes = ${g.notes}, offers = ${g.offers}, offers_at = ${changed ? Date.now() : old.offersAt}, offers_by = ${changed ? who(req) : old.offersBy} WHERE id = ${id}`;
    res.json(await one(id));
  }));
  app.post(`${P}/:id/phones`, A, wrap(async (req, res) => { const g = await one(idOf(req)), p = await newPhone(req.body?.phone); await sql`INSERT INTO guest_phones (key, phone, guest_id) VALUES (${p.key}, ${p.phone}, ${g.id})`; res.json(await one(g.id)); }));
  /** The other record's numbers, and with them its bookings, move here. The latest answer about offers is the one kept. */
  app.post(`${P}/:id/join`, A, wrap(async (req, res) => {
    const g = await one(idOf(req)), o = await one(Number(req.body?.other) || 0);
    if (g.id === o.id) throw new ShopError("Choose a different guest to join.");
    const later = (o.offersAt ?? 0) > (g.offersAt ?? 0) ? o : g, notes = [g.notes, o.notes].filter(Boolean).join("\n").slice(0, 2000) || null;
    await sql.begin(async (tx: any) => {
      await tx`UPDATE guest_phones SET guest_id = ${g.id} WHERE guest_id = ${o.id}`;
      await tx`UPDATE guests SET email = ${g.email ?? o.email}, notes = ${notes}, offers = ${later.offers ? 1 : 0}, offers_at = ${later.offersAt}, offers_by = ${later.offersBy} WHERE id = ${g.id}`;
      await tx`DELETE FROM guests WHERE id = ${o.id}`;
    });
    res.json(await one(g.id));
  }));
  /** Undoes a wrong join: the number and its bookings go to a record of their own. */
  app.post(`${P}/:id/phones/:key/separate`, A, wrap(async (req, res) => {
    const g = await one(idOf(req)), p = g.phones.find((x) => x.key === req.params.key);
    if (!p) throw new ShopError("That number is not on this guest.", 404);
    if (g.phones.length < 2) throw new ShopError("This is the guest's only number.");
    const v = g.history.find((x) => x.key === p.key);
    await sql`WITH n AS (INSERT INTO guests (name, email, created_at) VALUES (${v?.name ?? g.name}, ${v?.email ?? null}, ${Date.now()}) RETURNING id) UPDATE guest_phones SET guest_id = (SELECT id FROM n) WHERE key = ${p.key}`;
    res.json(await one(g.id));
  }));
}
