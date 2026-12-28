// Rooms that are also sold on Booking.com, Airbnb and the like. Each side reads the other's calendar of taken dates.
export interface OutsideDates { id: number; roomId: number; room: string; site: string; start: string; end: string; guest: string | null; bookingId: number | null; clash: string | null; own: { id: number; name: string } | null }
export interface SiteLink { id: number; roomId: number; room: string; site: string; url: string | null; token: string; lastOk: number | null; lastError: string | null; readAt: number | null }
export interface SitesView { links: SiteLink[]; dates: OutsideDates[]; rooms: { id: number; name: string }[]; sites: string[]; minutes: number }
export const EVERY = [5, 10, 15, 30, 60, 120];
export const nextDay = (d: string, k = 1) => new Date(Date.parse(`${d}T00:00:00Z`) + k * 86400e3).toISOString().slice(0, 10);
export const nightsIn = (start: string, end: string): string[] => { const out: string[] = []; for (let d = start; d < end && out.length < 800; d = nextDay(d)) out.push(d); return out; };
/** Nights next to each other become one stay. `key` keeps different bookings apart. */
export function runs(nights: string[], key: (n: string) => unknown = () => 0): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = []; let last: unknown;
  for (const d of Array.from(new Set(nights)).sort()) { const r = out[out.length - 1], k = key(d); if (r && r.end === d && k === last) r.end = nextDay(d); else out.push({ start: d, end: nextDay(d) }); last = k; }
  return out;
}

/** The stays in a calendar file. Times are read as Nairobi days. */
export function readCalendar(text: string): { start: string; end: string; sure: boolean }[] {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("The link did not open a calendar. Copy the calendar export link from the site again.");
  const date = (v: string): string | null => {
    const m = /(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{0,2}(Z)?)?/.exec(v); if (!m) return null;
    return m[6] ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 3, +m[5])).toISOString().slice(0, 10) : `${m[1]}-${m[2]}-${m[3]}`;
  };
  return text.replace(/\r?\n[ \t]/g, "").split(/BEGIN:VEVENT/i).slice(1).flatMap((part) => {
    const body = part.split(/END:VEVENT/i)[0], get = (k: string) => new RegExp(`^${k}(?:;[^:\\r\\n]*)?:(.*)$`, "im").exec(body)?.[1].trim() ?? "";
    const start = date(get("DTSTART")), end = date(get("DTEND")), what = get("SUMMARY");
    if (!start || /^CANCELLED$/i.test(get("STATUS"))) return [];
    return [{ start, end: end && end > start ? end : nextDay(start), sure: /reserv|booked/i.test(what) && !/not available/i.test(what) }];
  });
}
