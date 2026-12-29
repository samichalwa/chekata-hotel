// A booking's status follows what happened to it. Staff never pick it: money (or an approved exception, or a company account) confirms, check-in and check-out move a stay on, and the date closes an event or a show.
import { sql, storage } from "./storage";
import { hotelToday } from "./director";
import { showWindow } from "@shared/movies";
export const paidStatus = (settled: boolean) => (settled ? "confirmed" : "pending_payment");
export const eventStatus = (settled: boolean, eventDate: string) => (settled && eventDate < hotelToday() ? "completed" : paidStatus(settled));
export const showOver = (s: { showDate: string; startTime: string; endTime: string | null }) => showWindow(s, 0).end < Date.now();

/** Closes events and shows whose time has passed. */
export async function closePast(): Promise<void> {
  await sql`UPDATE facility_bookings SET status = 'completed' WHERE status = 'confirmed' AND event_date < ${hotelToday()}`;
  for (const s of await storage.listMovieShows()) if (s.status === "scheduled" && showOver(s)) await storage.updateMovieShow(s.id, { status: "completed" });
}
