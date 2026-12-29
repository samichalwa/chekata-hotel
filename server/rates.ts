// The Rates page: rooms, halls, movie tickets and extras in one place. A change waits for approval like every other price.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { holdPrices } from "./changes";
import { idOf } from "./payables";
import { ShopError, n, r2, str, wrap } from "./shop";
import { EXTRA_KINDS, type ExtraKind } from "@shared/booking-lines";
import { HALL_RATES, type RateExtra, type RatesHome } from "@shared/rates";

const P = "/api/rates", M = requireModule("settings");
export const rateExtras = async (): Promise<RateExtra[]> => (await sql`SELECT id, name, kind, price FROM rate_extras ORDER BY name` as any[]).map((x) => ({ ...x, price: n(x.price) }));
export const noRate = (what: string) => new ShopError(`No rate is set for ${what}. Set it on the Rates page first.`, 409);
/** A new room starts at the rate of its type. Without one it can't be booked until its rate is set. */
export async function rateForNewRoom(type: string): Promise<number> { const [r] = await sql`SELECT rate FROM rooms WHERE type = ${type} AND rate > 0 GROUP BY rate ORDER BY COUNT(*) DESC, rate LIMIT 1` as any[]; return r ? n(r.rate) : 0; }
const money = (v: unknown, what: string) => { const x = Number(v); if (v === "" || v === null || !Number.isFinite(x) || x <= 0 || x > 10_000_000) throw new ShopError(`Enter ${what}.`); return r2(x); };

export function registerRateRoutes(app: Express) {
  app.get(P, M, wrap(async (_req, res) => {
    const [rooms, halls, shows, extras, s] = await Promise.all([sql`SELECT id, name, type, rate FROM rooms ORDER BY name`, sql`SELECT id, name, rate, rate_type AS "rateType" FROM facilities WHERE active = 1 ORDER BY name`,
      sql`SELECT id, name, show_date AS "showDate", start_time AS "startTime", ticket_price AS "ticketPrice" FROM movie_shows WHERE status = 'scheduled' ORDER BY show_date, start_time`, rateExtras(), storage.getSettings()]);
    res.json({ rooms, halls, shows, extras, ticketPrice: n(s.movieTicketPrice) } as unknown as RatesHome);
  }));
  app.put(`${P}/:kind/:id`, M, wrap(async (req, res) => {
    const kind = String(req.params.kind), id = kind === "ticket" ? 1 : idOf(req), rate = money(req.body?.rate, "the rate"), rateType = req.body?.rateType;
    if (kind === "hall" && !(rateType in HALL_RATES)) throw new ShopError("Choose how the hall is charged.");
    const [on, data] = kind === "room" ? ["room", { rate }] as const : kind === "hall" ? ["facility", { rate, rateType }] as const : kind === "show" ? ["movie", { ticketPrice: rate }] as const : kind === "ticket" ? ["movie_ticket", { movieTicketPrice: rate }] as const : kind === "extra" ? ["extra", { price: rate }] as const : [null, {}] as const;
    if (!on) throw new ShopError("Choose the rate to change.");
    await (await holdPrices(req, res, on, id, { ...data }))();
    res.json({ change: res.getHeader("X-Held-Change") ?? null });
  }));
  app.post(`${P}/extras`, M, wrap(async (req, res) => {
    const name = str(req.body?.name, 80), kind = String(req.body?.kind ?? "") as ExtraKind, price = money(req.body?.price, "the price"); if (!name) throw new ShopError("Enter the name."); if (!(kind in EXTRA_KINDS)) throw new ShopError("Choose the type.");
    if ((await rateExtras()).some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new ShopError(`${name} is already on the list.`, 409);
    const [x] = await sql`INSERT INTO rate_extras (name, kind, price) VALUES (${name}, ${kind}, ${price}) RETURNING id` as any[]; res.status(201).json(x);
  }));
  app.delete(`${P}/extras/:id`, M, wrap(async (req, res) => { await sql`DELETE FROM rate_extras WHERE id = ${idOf(req)}`; res.json({ ok: true }); }));
}
