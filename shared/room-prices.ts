// Room prices by date, weekday and long stay. Each night is priced on its own: chosen dates first, then the day of the week, then a long stay, then the room's normal price.
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export type RoomPriceKind = "dates" | "weekdays" | "stay";
export const ROOM_PRICE_KINDS: Record<RoomPriceKind, string> = { dates: "Chosen dates", weekdays: "Days of the week", stay: "Long stay" };
export type RoomPrice = { id: number; name: string; roomType: string; kind: RoomPriceKind; startDate: string | null; endDate: string | null; weekdays: number[]; minNights: number | null; rate: number };
/** One night as it was priced. `why` is the name of the price used, or blank for the normal price. */
export type Night = { date: string; rate: number; why?: string };

const r2 = (x: number) => Math.round(x * 100) / 100;
const kes = (x: number) => `KES ${x.toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
export const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const REAL = /^\d{4}-\d{2}-\d{2}$/;

/** Every night of a stay with its price. Nights in `keep` hold the price already given to the guest. */
export function priceStay(room: { type: string; rate: number }, prices: RoomPrice[], checkIn: string, checkOut: string, keep: Night[] = []): Night[] {
  if (!REAL.test(checkIn) || !REAL.test(checkOut)) return [];
  const count = Math.min(1000, Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86400e3)), own = prices.filter((p) => p.roomType === room.type), kept = new Map(keep.map((k) => [k.date, k]));
  const stay = own.filter((p) => p.kind === "stay" && p.minNights! <= count).sort((a, b) => b.minNights! - a.minNights!)[0];
  return Array.from({ length: Math.max(0, count) }, (_, i) => {
    const date = addDays(checkIn, i);
    if (kept.has(date)) return kept.get(date)!;
    const p = own.find((x) => x.kind === "dates" && x.startDate! <= date && date <= x.endDate!) ?? own.find((x) => x.kind === "weekdays" && x.weekdays.includes(weekday(date))) ?? stay;
    return p ? { date, rate: p.rate, why: p.name } : { date, rate: room.rate };
  });
}
export const stayTotal = (nights: Night[]) => r2(nights.reduce((t, x) => t + x.rate, 0));
/** Nights that follow each other at one price are shown together. */
export function nightRuns(nights: Night[]) {
  const out: { from: string; to: string; count: number; rate: number; amount: number; why?: string }[] = [];
  for (const x of nights) { const l = out[out.length - 1]; if (l && l.rate === x.rate && l.why === x.why) { l.count++; l.to = addDays(x.date, 1); l.amount = r2(l.amount + x.rate); } else out.push({ from: x.date, to: addDays(x.date, 1), count: 1, rate: x.rate, amount: x.rate, why: x.why }); }
  return out;
}
/** "2 nights at KES 3,000, 1 night at KES 3,500" */
export function nightsText(nights: { rate: number }[]) {
  const by = new Map<number, number>();
  for (const x of nights) by.set(x.rate, (by.get(x.rate) ?? 0) + 1);
  return Array.from(by, ([rate, c]) => `${c} night${c === 1 ? "" : "s"} at ${kes(rate)}`).join(", ");
}
export const readNights = (json: string | null | undefined): Night[] => { try { const v = json ? JSON.parse(json) : []; return Array.isArray(v) ? v : []; } catch { return []; } };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const priceWhen = (p: Omit<RoomPrice, "id">) => p.kind === "dates" ? (p.startDate === p.endDate ? `Night of ${day(p.startDate!)}` : `Nights of ${day(p.startDate!)} to ${day(p.endDate!)}`)
  : p.kind === "weekdays" ? [1, 2, 3, 4, 5, 6, 0].filter((d) => p.weekdays.includes(d)).map((d) => WEEKDAYS[d]).join(", ") : `${p.minNights} nights or more`;
/** Two prices of the same kind can't cover the same night, or the price would depend on chance. */
export function priceClash(p: Omit<RoomPrice, "id"> & { id?: number }, all: RoomPrice[]) {
  return all.find((x) => x.id !== p.id && x.roomType === p.roomType && x.kind === p.kind && (p.kind === "dates" ? x.startDate! <= p.endDate! && x.endDate! >= p.startDate! : p.kind === "weekdays" ? x.weekdays.some((d) => p.weekdays.includes(d)) : x.minNights === p.minNights));
}
