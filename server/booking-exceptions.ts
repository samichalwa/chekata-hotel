// The three booking exceptions that wait for approval: a room or event confirmed without a payment, and a check-in without an ID.
// The booking stays as it is until the approver named in the Approval Matrix decides (server/changes.ts).
import { sql, storage } from "./storage";
import { ShopError, kes, n, r2 } from "./shop";
import { roomNotReady } from "./automations";
import type { NewChange } from "./changes";

export type ExceptionType = "room_without_payment" | "event_without_payment" | "checkin_without_id";
export const EXCEPTION_TARGET: Record<ExceptionType, string> = { room_without_payment: "stay", event_without_payment: "event", checkin_without_id: "checkin" };
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const unpaid = (b: any) => !(n(b.amountPaid) > 0) && !b.overriddenBy;
const due = (b: any) => r2(Math.max(0, n(b.totalAmount) - n(b.amountPaid) - n(b.creditedAmount)));

/** What approving would change, or a refusal. Run when it is asked for and again when it is approved. */
async function check(type: ExceptionType, id: number) {
  const event = type === "event_without_payment";
  const b: any = event ? await storage.getFacilityBooking(id) : await storage.getAccommodationBooking(id);
  if (!b) throw new ShopError("Booking not found", 404);
  if (type === "checkin_without_id") {
    if (b.status !== "confirmed") throw new ShopError("Only a confirmed booking can be checked in without ID.");
    if (unpaid(b)) throw new ShopError("No payment is recorded on this booking. Record a payment or get Confirm without payment approved first, then check in.", 409);
    if ((await storage.listGuestIdentityDocuments(id)).length) throw new ShopError("A guest ID is already saved on this booking. Use Check in.", 409);
    const notReady = await roomNotReady(b.roomId);
    if (notReady) throw new ShopError(notReady, 409);
  } else if (!["pending_payment", "confirmed"].includes(b.status) || (b.status === "confirmed" && !unpaid(b))) throw new ShopError("Only a booking awaiting payment can be confirmed without payment.");
  const place = event ? (await storage.getFacility(b.facilityId))?.name ?? "Hall" : (await storage.getRoom(b.roomId))?.name ?? "Room";
  const when = event ? `${day(b.eventDate)}${b.startTime && b.endTime ? `, ${b.startTime} to ${b.endTime}` : ""}` : `${day(b.checkIn)} to ${day(b.checkOut)}`;
  return { name: String(event ? b.clientName : b.guestName), place, when, due: due(b) };
}

/** The request to send for approval, with the reason the staff member gave. */
export async function bookingException(type: ExceptionType, id: number, reason: string): Promise<NewChange> {
  const event = type === "event_without_payment", noId = type === "checkin_without_id", b = await check(type, id);
  return {
    type, amount: noId ? 0 : b.due, target: `${EXCEPTION_TARGET[type]}:${id}`, page: event ? "/facilities" : "/accommodation", note: `Reason: ${reason}`,
    title: `${noId ? "Check in without ID" : "Confirm without payment"}: ${b.name}, ${b.place}`,
    lines: [{ label: event ? "Event" : "Stay", to: b.when }, ...(noId ? [] : [{ label: "Not paid", to: kes(b.due) }]), { label: "Reason", to: reason }],
    payload: { id, reason, ...b },
  };
}

/** Approved: the booking is confirmed or the guest checked in, with who asked, who approved, when and why. */
export async function applyException(c: any, p: any, by: string) {
  const type = c.type as ExceptionType, now = await check(type, p.id);
  if (now.name !== p.name || now.place !== p.place || now.when !== p.when || (type !== "checkin_without_id" && now.due > n(p.due) + 0.004)) throw new ShopError("The booking has changed since this was asked for. Reject it and ask again.", 409);
  const who = c.requested_by === by ? by : `${c.requested_by}, approved by ${by}`, at = Date.now();
  const rows = type === "checkin_without_id"
    ? await sql`UPDATE accommodation_bookings SET status = 'checked_in', id_overridden_by = ${who}, id_overridden_at = ${at}, id_override_reason = ${p.reason} WHERE id = ${p.id} AND status = 'confirmed' RETURNING room_id`
    : await sql`UPDATE ${sql(type === "event_without_payment" ? "facility_bookings" : "accommodation_bookings")} SET status = 'confirmed', overridden_by = ${who}, overridden_at = ${at}, override_reason = ${p.reason}
        WHERE id = ${p.id} AND status IN ('pending_payment', 'confirmed') AND COALESCE(amount_paid, 0) <= 0 AND overridden_by IS NULL RETURNING id`;
  if (!rows.length) throw new ShopError("The booking has just been changed by someone else. Refresh the page.", 409);
  if (type === "checkin_without_id") await sql`UPDATE rooms SET status = 'occupied' WHERE id = ${(rows as any)[0].room_id}`;
}

/** Closes requests nobody needs to decide any more: the booking was paid, given an ID, cancelled or deleted. */
export async function closeSettledExceptions() {
  await sql`UPDATE held_changes c SET status = 'cancelled', decided_by = 'CHAIMS', decided_at = ${Date.now()}, reason = 'No longer needed. The booking has been paid, updated or cancelled.'
    WHERE c.status IN ('pending_review', 'pending_approval') AND (
      (c.type = 'room_without_payment' AND NOT EXISTS (SELECT 1 FROM accommodation_bookings b WHERE b.id::text = split_part(c.target, ':', 2) AND b.status IN ('pending_payment', 'confirmed') AND COALESCE(b.amount_paid, 0) <= 0 AND b.overridden_by IS NULL))
      OR (c.type = 'event_without_payment' AND NOT EXISTS (SELECT 1 FROM facility_bookings b WHERE b.id::text = split_part(c.target, ':', 2) AND b.status IN ('pending_payment', 'confirmed') AND COALESCE(b.amount_paid, 0) <= 0 AND b.overridden_by IS NULL))
      OR (c.type = 'checkin_without_id' AND NOT EXISTS (SELECT 1 FROM accommodation_bookings b WHERE b.id::text = split_part(c.target, ':', 2) AND b.status = 'confirmed' AND NOT EXISTS (SELECT 1 FROM guest_identity_documents d WHERE d.booking_id = b.id))))`;
}
