// Checks that keep records consistent: no double bookings, no deleting a record others depend on,
// and no cancelling a Finance entry behind the back of the record that made it.
import type { NextFunction, Request, Response } from "express";
import { sql } from "./storage";

let queue: Promise<unknown> = Promise.resolve();
/** Runs booking saves one at a time, so two people can't take the same room between the check and the save. */
export function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

/** Rooms taken on Booking.com, Airbnb and the like. Once the guest's details are added, the booking here holds the room instead. */
export async function outsideTaken(checkIn: string, checkOut: string, exceptId = 0): Promise<{ roomId: number; room: string; site: string; start: string; end: string }[]> {
  return await sql`SELECT o.room_id AS "roomId", r.name AS room, c.site, o.start_on AS start, o.end_on AS end FROM outside_dates o JOIN room_calendars c ON c.id = o.calendar_id JOIN rooms r ON r.id = o.room_id
    WHERE o.ignored = 0 AND o.start_on < ${checkOut} AND o.end_on > ${checkIn} AND o.booking_id IS DISTINCT FROM ${exceptId}
    AND NOT EXISTS (SELECT 1 FROM accommodation_bookings b WHERE b.id = o.booking_id AND b.status <> 'cancelled') ORDER BY o.start_on` as any[];
}

/** Why a room can't be booked for these nights, or null when it is free. */
export async function roomClash(roomId: number, checkIn: string, checkOut: string, exceptId = 0): Promise<string | null> {
  if (!(checkOut > checkIn)) return "Check-out must be after check-in.";
  const [b] = await sql`SELECT b.guest_name, b.check_in, b.check_out, r.name AS room FROM accommodation_bookings b LEFT JOIN rooms r ON r.id = b.room_id
    WHERE b.room_id = ${roomId} AND b.id <> ${exceptId} AND b.status NOT IN ('cancelled', 'checked_out') AND b.check_in < ${checkOut} AND b.check_out > ${checkIn} ORDER BY b.check_in LIMIT 1` as any[];
  if (b) return `${b.room ?? "This room"} is already booked for ${b.guest_name}, ${b.check_in} to ${b.check_out}. Choose another room or other dates.`;
  const [o] = (await outsideTaken(checkIn, checkOut, exceptId)).filter((x) => x.roomId === roomId);
  return o ? `${o.room} is booked on ${o.site}, ${o.start} to ${o.end}. Choose another room or other dates.` : null;
}

const mins = (t: unknown): number | null => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? "").trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** Why a facility can't be booked at this time, or null. A booking without times takes the whole day. */
export async function facilityClash(b: { facilityId: number; eventDate: string; startTime?: string | null; endTime?: string | null }, exceptId = 0): Promise<string | null> {
  const span = (s: unknown, e: unknown) => { const a = mins(s), z = mins(e); return a === null ? [0, 1440] : [a, z === null || z <= a ? 1440 : z]; };
  const [from, to] = span(b.startTime, b.endTime);
  const rows = await sql`SELECT b.client_name, b.start_time, b.end_time, f.name AS facility FROM facility_bookings b LEFT JOIN facilities f ON f.id = b.facility_id
    WHERE b.facility_id = ${b.facilityId} AND b.id <> ${exceptId} AND b.event_date = ${b.eventDate} AND b.status <> 'cancelled' ORDER BY b.id` as any[];
  for (const r of rows) {
    const [s, e] = span(r.start_time, r.end_time);
    if (s < to && e > from) return `${r.facility ?? "This facility"} is already booked for ${r.client_name} on ${b.eventDate}${r.start_time ? `, ${r.start_time}${r.end_time ? ` to ${r.end_time}` : " onwards"}` : " (whole day)"}. Choose another time or date.`;
  }
  return null;
}

// ---------- deleting ----------
type Uses = { what: string; instead: string; checks: [table: string, where: string, label: string][] };
const DELETES: Record<string, Uses> = {
  room: { what: "This room", instead: "Set it to Maintenance instead.", checks: [["accommodation_bookings", "room_id = $1", "bookings"], ["room_calendars", "room_id = $1", "a booking site connection"]] },
  facility: { what: "This facility", instead: "Keep it, so past bookings stay correct.", checks: [["facility_bookings", "facility_id = $1", "bookings"]] },
  "room booking": { what: "This booking", instead: "Cancel it instead.", checks: [["accommodation_bookings", "id = $1 AND (amount_paid > 0 OR pos_charges > 0 OR status IN ('checked_in', 'checked_out'))", "payments, charges or a stay"]] },
  "facility booking": { what: "This booking", instead: "Cancel it instead.", checks: [["facility_bookings", "id = $1 AND amount_paid > 0", "a payment"]] },
  "seat booking": { what: "This booking", instead: "Cancel it instead.", checks: [["movie_seat_bookings", "id = $1 AND amount_paid > 0", "a payment"]] },
  staff: { what: "This staff member", instead: "Set the status to inactive instead.", checks: [["payroll_lines", "staff_id = $1", "payslips"], ["attendance_records", "staff_id = $1", "attendance records"], ["leave_requests", "staff_id = $1", "leave requests"], ["salary_advances", "staff_id = $1", "salary advances"]] },
  "bank account": { what: "This account", instead: "Keep it, so past records stay correct.", checks: [
    ["journal_entry_lines", "account_id = (SELECT gl_account_id FROM bank_accounts WHERE id = $1)", "Finance entries"], ["bank_reconciliations", "bank_account_id = $1", "reconciliations"], ["payment_vouchers", "bank_account_id = $1", "payment vouchers"], ["shpms_link", "bank_account_id = $1", "the SHPMS link"]] },
  period: { what: "This period", instead: "Close it instead.", checks: [["journal_entries", "period_id = $1", "Finance entries"]] },
  store: { what: "This store", instead: "Keep it, so past records stay correct.", checks: [["stock_ledger", "store_id = $1", "stock movements"], ["goods_receipts", "store_id = $1", "goods receipts"], ["internal_requisitions", "store_id = $1", "internal requisitions"]] },
  item: { what: "This item", instead: "Keep it, so past records stay correct.", checks: [["stock_ledger", "item_id = $1", "stock movements"], ["purchase_requisition_lines", "item_id = $1", "purchase requisitions"], ["purchase_order_lines", "item_id = $1", "purchase orders"],
    ["internal_requisition_lines", "item_id = $1", "internal requisitions"], ["recipe_ingredients", "inventory_item_id = $1", "recipes"], ["shop_products", "inventory_item_id = $1", "Hotel Shop products"]] },
  "leave type": { what: "This leave type", instead: "Keep it, so past leave stays correct.", checks: [["leave_requests", "leave_type_id = $1", "leave requests"]] },
  asset: { what: "This asset", instead: "Dispose of it instead.", checks: [["asset_depreciation_schedules", "asset_id = $1", "depreciation"]] },
  "asset category": { what: "This category", instead: "Move its assets to another category first.", checks: [["assets", "category_id = $1", "assets"]] },
};
/** Put after the access check on a delete route. Refuses when other records depend on this one. */
export const deleteGuard = (kind: keyof typeof DELETES) => async (req: Request, res: Response, next: NextFunction) => {
  const { what, instead, checks } = DELETES[kind], id = Number(req.params.id) || 0;
  for (const [table, where, label] of checks) {
    const hit = await sql.unsafe(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`, [id]) as any[];
    if (hit.length) return void res.status(409).json({ error: `${what} has ${label}, so it can't be deleted. ${instead}` });
  }
  next();
};

// ---------- Finance entries made by other screens ----------
const OWNERS: Record<string, string> = {
  payroll: "This entry came from a pay run. Reverse the pay run under Payroll instead.",
  inventory: "This entry came from stock. Reverse the goods receipt or correct the stock instead.",
  tenants: "This entry came from a tenant invoice or payment. Cancel the invoice under Tenants, or post a correcting entry.",
  shpms: "This entry came from SHPMS. Correct it in SHPMS and it will update here.",
  shop: "This entry came from the Hotel Shop. Correct the sale there instead.",
  "guest-deposits": "This entry came from a guest deposit. Correct it under Online bookings & payments, Deposits held.",
  "fnb-cost": "This entry came from bar and restaurant sales. It is corrected when the order is.",
  waste: "This entry came from kitchen and bar waste. Put the item back with a stock adjustment instead.",
  expenses: "This entry came from Expenses. Change or delete the expense there instead.",
  "credit-notes": "This entry came from a credit note. Post a correcting entry instead.",
  "asset-disposal": "This entry came from an asset sold or written off. Put the asset back under Assets instead.",
  "payroll-payment": "This entry came from paying salaries. Undo the payment under Payroll instead.",
  "salary-advance": "This entry came from a salary advance. Undo it under Payroll, Salary advances instead.",
  integrity: "This entry was posted by the integrity checks. Clear or reverse it under Integrity checks, Integrity Suspense instead.",
  "group-bookings": "This entry moved a group's payment from a cancelled booking to the rest of the group. Post a correcting entry instead.",
  "water-deposits": "This entry came from a water deposit. Correct the deposit under Water instead.",
};
/** Why a Finance entry can't be cancelled on its own, or null. */
export async function entryOwner(id: number): Promise<string | null> {
  const [j] = await sql`SELECT source_module FROM journal_entries WHERE id = ${id}` as any[];
  return OWNERS[j?.source_module] ?? null;
}

/** Depreciation: once its entry is cancelled the month can be run again, latest month first. */
export async function depreciationBlock(entryId: number): Promise<string | null> {
  const [m] = await sql`SELECT MAX(period_month) AS m FROM asset_depreciation_schedules WHERE journal_entry_id = ${entryId}` as any[];
  if (!m?.m) return null;
  const [gone] = await sql`SELECT a.asset_number FROM asset_depreciation_schedules s JOIN assets a ON a.id = s.asset_id WHERE s.journal_entry_id = ${entryId} AND a.status = 'disposed' LIMIT 1` as any[];
  if (gone) return `${gone.asset_number} has since been sold or written off using this depreciation. Put it back under Assets first.`;
  const [later] = await sql`SELECT MAX(period_month) AS m FROM asset_depreciation_schedules WHERE period_month > ${m.m}` as any[];
  return later?.m ? `Depreciation has since been run for ${later.m}. Cancel that entry first, then this one.` : null;
}
export const releaseDepreciation = (entryId: number) => sql`DELETE FROM asset_depreciation_schedules WHERE journal_entry_id = ${entryId}`;
