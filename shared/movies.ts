// Movie room: the seat plan, prices, seat holds, tickets and the record of who was let in.
export type PlanRow = { row: string; seats: number; aisleAfter: number; area: string };
export type MovieArea = { name: string; extra: number };
export type TicketKind = { name: string; off: number };
export type MovieSetup = { rows: PlanRow[]; closed: string[]; areas: MovieArea[]; kinds: TicketKind[]; holdMinutes: number; opensBefore: number; ticketWidth: 58 | 80; snackIds: number[]; /** The entrance, beside the first or last seat of a row. */ door: MovieEntrance | null };
export type MovieEntrance = { row: string; side: "left" | "right" };
export const MOVIE_START: MovieSetup = { rows: ["A", "B", "C", "D", "E", "F", "G"].map((row) => ({ row, seats: 7, aisleAfter: 0, area: "" })), closed: [], areas: [], kinds: [{ name: "Adult", off: 0 }], holdMinutes: 10, opensBefore: 60, ticketWidth: 80, snackIds: [], door: { row: "F", side: "left" } };
export type Snack = { id: number; name: string; price: number };
export type SnackLine = { menuItemId: number; name: string; price: number; quantity: number };
export type MovieSetupHome = { setup: MovieSetup; snacks: Snack[]; dishes: Snack[]; /** The standard price a new show takes. */ ticketPrice?: number; /** Printed tickets invite a review. */ reviewCodes?: boolean };

export const seatOf = (key: string) => ({ row: key[0], number: Number(key.slice(1)) });
export const isSeat = (s: MovieSetup, key: string) => { const { row, number } = seatOf(key), r = s.rows.find((x) => x.row === row); return !!r && Number.isInteger(number) && number >= 1 && number <= r.seats && !s.closed.includes(key); };
export const allSeats = (s: MovieSetup) => s.rows.flatMap((r) => Array.from({ length: r.seats }, (_, i) => `${r.row}${i + 1}`)).filter((k) => !s.closed.includes(k));
/** Show price, plus the extra of the seat's area, less the reduction of the ticket type. */
export function seatPrice(s: MovieSetup, base: number, key: string, kind?: string | null): number {
  const area = s.areas.find((a) => a.name === s.rows.find((r) => r.row === key[0])?.area), k = s.kinds.find((x) => x.name === kind);
  return Math.max(0, Math.round((base + (area?.extra ?? 0)) * (1 - (k?.off ?? 0) / 100)));
}
/** The best free seats side by side: nearest the middle of the row, a little behind the centre of the room. Null when no row has room for all. */
export function bestSeats(s: MovieSetup, taken: string[], count: number): string[] | null {
  const no = new Set([...taken, ...s.closed]), ideal = (s.rows.length - 1) * 0.6; let best: { score: number; seats: string[] } | null = null;
  s.rows.forEach((r, i) => {
    for (let from = 1; from + count - 1 <= r.seats; from++) {
      const seats = Array.from({ length: count }, (_, k) => `${r.row}${from + k}`);
      if (seats.some((k) => no.has(k)) || (r.aisleAfter && from <= r.aisleAfter && from + count - 1 > r.aisleAfter)) continue;
      const score = Math.abs(from + (count - 1) / 2 - (r.seats + 1) / 2) + Math.abs(i - ideal) * 1.2;
      if (!best || score < best.score) best = { score, seats };
    }
  });
  return best ? (best as { seats: string[] }).seats : null;
}
/** When the doors open and the ticket stops working, in milliseconds. A show without an end time counts as three hours. */
export function showWindow(show: { showDate: string; startTime: string; endTime: string | null }, opensBefore: number) {
  const at = (t: string) => Date.parse(`${show.showDate}T${t}:00+03:00`), start = at(show.startTime); let end = show.endTime ? at(show.endTime) : start + 3 * 3600e3;
  if (end <= start) end += 86400e3; // runs past midnight
  return { opens: start - opensBefore * 60_000, start, end };
}
export type TicketScan = { id: number; at: number; by: string; code: string; ok: boolean; result: string; guest: string | null; seat: string | null; show: string | null; showId: number | null };
export type MovieSnacks = { id: number; ref: string; showId: number; guest: string; items: SnackLine[]; total: number; paid: boolean; sentBy: string | null; sentAt: number | null; orderNos: string | null };
export type DoorShow = { id: number; name: string; day: string; start: string; end: string | null; state: "soon" | "open" | "over"; sold: number; inside: number; unpaid: number };
export type DoorHome = { shows: DoorShow[]; scans: TicketScan[]; snacks: MovieSnacks[]; opensBefore: number };
export type ScanReply = { ok: boolean; result: string; guest: string | null; seat: string | null; kind: string | null; show: string | null; snacks: MovieSnacks | null };
export type GuestTicket = { hotel: string; show: string; day: string; start: string; end: string | null; cancelled: boolean; guest: string; paid: boolean; tickets: { seat: string; kind: string | null; code: string | null; url: string | null; usedAt: number | null; /** Once let in: the guest's one-time review link. */ reviewUrl?: string | null }[]; snacks: { name: string; quantity: number }[] };
