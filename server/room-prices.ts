// Room prices by date, weekday and long stay (shared/room-prices.ts). Adding, changing or removing one waits for approval like every other service price.
import type { Express, Request } from "express";
import { z } from "zod";
import { requireModule } from "./auth";
import { prepareChange } from "./changes";
import { idOf, isDate } from "./payables";
import { ShopError, kes, r2, wrap } from "./shop";
import { sql, storage } from "./storage";
import { noRate } from "./rates";
import { ROOM_PRICE_KINDS, nightRuns, priceClash, priceStay, priceWhen, readNights, stayTotal, type Night, type RoomPrice } from "@shared/room-prices";

type Row = Omit<RoomPrice, "id">;
const shape = (r: any): RoomPrice => ({ id: r.id, name: r.name, roomType: r.room_type, kind: r.kind, startDate: r.start_date, endDate: r.end_date, weekdays: r.weekdays ? String(r.weekdays).split(",").map(Number) : [], minNights: r.min_nights, rate: Number(r.rate) });
export const roomPrices = async (): Promise<RoomPrice[]> => (await sql`SELECT * FROM room_prices ORDER BY room_type, kind, start_date, min_nights, id` as any[]).map(shape);
const title = (t: string) => t.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const input = z.object({
  name: z.string().trim().min(2, "Enter a name").max(60, "Keep the name under 60 characters"), roomType: z.string().trim().min(1, "Choose the room type"), kind: z.enum(["dates", "weekdays", "stay"], { error: "Choose when it applies" }),
  startDate: z.string().nullish(), endDate: z.string().nullish(), weekdays: z.array(z.number().int().min(0).max(6)).default([]), minNights: z.number().int().nullish(),
  rate: z.number({ error: "Enter the price per night" }).positive("Enter the price per night").max(1_000_000, "The price is too large").transform((v) => r2(v)),
});
function read(body: unknown): Row {
  const p = input.safeParse(body);
  if (!p.success) throw new ShopError(p.error.issues[0]?.message ?? "Check the details");
  const v = p.data, none = { startDate: null, endDate: null, weekdays: [] as number[], minNights: null };
  if (v.kind === "dates") {
    if (!isDate(v.startDate) || !isDate(v.endDate)) throw new ShopError("Enter the first and last night");
    if (v.endDate! < v.startDate!) throw new ShopError("The last night can't be before the first night");
    return { name: v.name, roomType: v.roomType, kind: v.kind, rate: v.rate, ...none, startDate: v.startDate!, endDate: v.endDate! };
  }
  if (v.kind === "weekdays") {
    if (!v.weekdays.length) throw new ShopError("Tick at least one day");
    return { name: v.name, roomType: v.roomType, kind: v.kind, rate: v.rate, ...none, weekdays: Array.from(new Set(v.weekdays)).sort() };
  }
  if (!v.minNights || v.minNights < 2 || v.minNights > 365) throw new ShopError("Enter the number of nights, from 2 to 365");
  return { name: v.name, roomType: v.roomType, kind: v.kind, rate: v.rate, ...none, minNights: v.minNights };
}
const check = async (p: Row & { id?: number }) => {
  const x = priceClash(p, await roomPrices());
  if (x) throw new ShopError(`"${x.name}" already sets the ${title(p.roomType)} price for ${p.kind === "stay" ? "the same number of nights" : p.kind === "dates" ? "some of these nights" : "one of these days"}. Change that one instead.`, 409);
};
const lines = (p: Row, from?: Row | null) => [
  { label: "Room type", to: title(p.roomType) }, { label: ROOM_PRICE_KINDS[p.kind], ...(from && priceWhen(from) !== priceWhen(p) ? { from: priceWhen(from) } : {}), to: priceWhen(p) },
  { label: "Price per night", ...(from && from.rate !== p.rate ? { from: kes(from.rate) } : {}), to: kes(p.rate) },
];
const cols = (p: Row) => ({ name: p.name, room_type: p.roomType, kind: p.kind, start_date: p.startDate, end_date: p.endDate, weekdays: p.weekdays.join(",") || null, min_nights: p.minNights, rate: p.rate });

/** Approved: the price is added, changed or removed. */
export async function applyRoomPrice(c: any, p: { op: "add" | "change" | "remove"; id?: number; value?: Row; was?: Row }) {
  if (p.op !== "add") {
    const now = (await roomPrices()).find((x) => x.id === p.id);
    if (!now) throw new ShopError("That price no longer exists. Reject this change.", 409);
    if (JSON.stringify(cols(now)) !== JSON.stringify(cols(p.was!))) throw new ShopError("The price has changed since this was asked for. Reject it and ask again.", 409);
  }
  if (p.op === "remove") { await sql`DELETE FROM room_prices WHERE id = ${p.id!}`; return; }
  await check({ ...p.value!, id: p.id });
  if (p.op === "add") await sql`INSERT INTO room_prices ${sql({ ...cols(p.value!), created_by: c.requested_by, created_at: Date.now() } as any)}`;
  else await sql`UPDATE room_prices SET ${sql(cols(p.value!) as any)} WHERE id = ${p.id!}`;
}

export function registerRoomPriceRoutes(app: Express) {
  app.get("/api/room-prices", requireModule("accommodation"), wrap(async (_req, res) => { res.json(await roomPrices()); }));
  const ask = async (req: Request, op: "add" | "change" | "remove", value: Row | null, was: RoomPrice | null) => {
    const p = value ?? was!, send = await prepareChange(req, {
      type: "price_change", amount: p.rate, target: op === "add" ? null : `room_price:${was!.id}`, title: `${op === "remove" ? "Remove" : op === "add" ? "New" : "Change"} room price: ${p.name}`,
      lines: lines(p, op === "change" ? was : null), payload: { kind: "room_price", op, id: was?.id, value, was }, page: "/settings/rates", module: "accommodation",
    });
    return (await send()).number;
  };
  const load = async (req: Request) => { const x = (await roomPrices()).find((p) => p.id === idOf(req)); if (!x) throw new ShopError("That price no longer exists", 404); return x; };
  app.post("/api/room-prices", requireModule("accommodation"), wrap(async (req, res) => { const v = read(req.body); await check(v); res.status(202).json({ number: await ask(req, "add", v, null) }); }));
  app.patch("/api/room-prices/:id", requireModule("accommodation"), wrap(async (req, res) => { const was = await load(req), v = read(req.body); await check({ ...v, id: was.id }); res.status(202).json({ number: await ask(req, "change", v, was) }); }));
  app.delete("/api/room-prices/:id", requireModule("accommodation"), wrap(async (req, res) => { const was = await load(req); res.status(202).json({ number: await ask(req, "remove", null, was) }); }));
}

/** The price of a stay today, night by night. Nights already on the booking keep their price while the guest stays in the same type of room. */
export async function quoteStay(roomId: number, checkIn: string, checkOut: string, before?: { roomId: number; nightly: string | null }): Promise<{ nights: Night[]; rate: number; total: number }> {
  const room = await storage.getRoom(roomId);
  if (!room) throw new ShopError("Choose the room");
  const old = before && (before.roomId === roomId ? room : await storage.getRoom(before.roomId)), nights = priceStay(room, await roomPrices(), checkIn, checkOut, old && old.type === room.type ? readNights(before!.nightly) : []);
  if (!nights.length) throw new ShopError("Check-out must be after check-in.");
  if (nights.some((x) => !(x.rate > 0))) throw noRate(room.name);
  const total = stayTotal(nights);
  return { nights, total, rate: r2(total / nights.length) };
}
/** The room lines of a bill: one for each price. */
export function stayLines(room: string, b: { checkIn: string; checkOut: string; rate: number; totalAmount: number; posCharges?: number | null; nightly?: string | null }) {
  const nights = readNights(b.nightly), line = (count: number, from: string, to: string, rate: number, amount: number, why?: string) => ({ label: `${room} \u2014 ${count} night(s)`, detail: `${from} to ${to} @ ${kes(rate)}/night${why ? `, ${why}` : ""}`, amount });
  // The bill must add up: if the total was changed another way, the stay goes on one line.
  if (nights.length && Math.abs(stayTotal(nights) + (b.posCharges ?? 0) - b.totalAmount) < 0.01 && !(b.posCharges ?? 0)) return nightRuns(nights).map((r) => line(r.count, r.from, r.to, r.rate, r.amount, r.why));
  return [line(Math.max(1, Math.round((Date.parse(b.checkOut) - Date.parse(b.checkIn)) / 86400e3)), b.checkIn, b.checkOut, b.rate, b.totalAmount)];
}
