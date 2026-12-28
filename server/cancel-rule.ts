// The cancellation rule itself, kept apart because documents, quotations and public booking all read it.
import { sql } from "./storage";
import { ruleText, type CancelRule } from "@shared/cancellation";

const TABLE = { accommodation: "accommodation_bookings", facility: "facility_bookings" } as const, KINDS = ["accommodation", "facility", "group_extra"];
export async function ruleAt(at = Date.now()): Promise<CancelRule | null> {
  const [r] = await sql`SELECT data_json FROM cancellation_rules WHERE from_at <= ${at} ORDER BY id DESC LIMIT 1` as any[], v = r ? JSON.parse(r.data_json) as CancelRule : null;
  return v?.on ? v : null;
}
/** The rule for a guest to read before booking, or empty when there is none. */
export async function ruleNote(what: ("rooms" | "halls")[], at?: number): Promise<string> {
  const r = await ruleAt(at); if (!r) return "";
  const rooms = what.includes("rooms") && ruleText(r.rooms, "arrival"), halls = what.includes("halls") && ruleText(r.halls, "the event");
  return rooms && halls ? `Cancelling a room: ${rooms}\nCancelling a hall: ${halls}` : rooms || halls ? `Cancelling: ${rooms || halls}` : "";
}
/** The line on an invoice for a room, a hall or a group. */
export async function invoiceRule(category: string, id: number): Promise<string> {
  if (category === "accommodation" || category === "facility") { const [b] = await sql`SELECT created_at FROM ${sql(TABLE[category])} WHERE id = ${id}` as any[]; return ruleNote([category === "facility" ? "halls" : "rooms"], Number(b?.created_at) || undefined); }
  if (category !== "group_bill") return "";
  const [g] = await sql`SELECT created_at, EXISTS (SELECT 1 FROM accommodation_bookings WHERE group_id = g.id AND status <> 'cancelled') AS r, EXISTS (SELECT 1 FROM facility_bookings WHERE group_id = g.id AND status <> 'cancelled') AS h FROM booking_groups g WHERE id = ${id}` as any[];
  return g ? ruleNote([...(g.r ? ["rooms" as const] : []), ...(g.h ? ["halls" as const] : [])], Number(g.created_at)) : "";
}

/** What may still go back on a cancelled booking. Null: no record, so nothing limits it. */
export async function refundLeft(kind: string, id: number): Promise<number | null> {
  if (!KINDS.includes(kind)) return null;
  const [c] = await sql`SELECT refund, refunded FROM booking_cancellations WHERE kind = ${kind} AND booking_id = ${id}` as any[];
  return c ? Math.max(0, Math.round((Number(c.refund) - Number(c.refunded)) * 100) / 100) : null;
}
export const noteRefund = (kind: string, id: number, amount: number) => sql`UPDATE booking_cancellations SET refunded = refunded + ${amount} WHERE kind = ${kind} AND booking_id = ${id}`;
