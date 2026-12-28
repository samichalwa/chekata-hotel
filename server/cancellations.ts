// Cancellation and no-show rules. A changed rule applies to bookings made after it, so a guest always gets what was shown when booking.
// Cancelling records what is due back. The money itself goes out through the credit note, which can't give back more than was agreed.
import type { Express, Request } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { may } from "./access-store";
import { hotelToday, notifyHolders } from "./director";
import { eventMoved } from "./event-sheets";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { ruleAt } from "./cancel-rule";
import { NO_RULE, percentFor, ruleText, type CancelCheck, type CancelKind, type CancelRule, type Cancellation, type RuleSet } from "@shared/cancellation";

const P = "/api/cancellations", KINDS = ["accommodation", "facility", "group_extra"];
const TABLE = { accommodation: "accommodation_bookings", facility: "facility_bookings", group_extra: "group_extras" } as const;
const REFUND = { accommodation: "ACC007", facility: "EVT005", group_extra: "ACC017" } as const, OVER = { accommodation: "ACC023", facility: "EVT015", group_extra: "ACC023" } as const;
const pos = (v: number) => r2(Math.max(0, v));

const row = async (kind: CancelKind, id: number) => {
  const [b] = kind === "accommodation" ? await sql`SELECT id, guest_name AS name, check_in AS day, status, amount_paid - COALESCE(guest_paid, 0) AS paid, created_at, booking_ref, group_id, group_name FROM accommodation_bookings WHERE id = ${id}` as any[]
    : kind === "facility" ? await sql`SELECT id, client_name AS name, event_date AS day, status, amount_paid AS paid, created_at, group_id, group_name FROM facility_bookings WHERE id = ${id}` as any[]
    : await sql`SELECT x.id, g.name, x.day, x.status, x.amount_paid AS paid, x.created_at, x.group_id, g.name AS group_name FROM group_extras x JOIN booking_groups g ON g.id = x.group_id WHERE x.id = ${id}` as any[];
  if (!b) throw new ShopError("Booking not found", 404);
  return { ...b, paid: pos(n(b.paid)) };
};
async function work(kind: CancelKind, b: any, noShow: boolean) {
  const all = await ruleAt(Number(b.created_at)), r: RuleSet | null = all ? (kind === "accommodation" ? all.rooms : all.halls) : null;
  const days = Math.round((Date.parse(b.day) - Date.parse(hotelToday())) / 86400e3), percent = !r ? 100 : noShow ? r.noShow : percentFor(r, days), refund = r2(b.paid * percent / 100);
  return { r, days, percent, refund };
}
export async function checkCancel(user: any, kind: CancelKind, id: number): Promise<CancelCheck> {
  const b = await row(kind, id), w = await work(kind, b, false);
  return { ruled: !!w.r, days: w.days, percent: w.percent, paid: b.paid, refund: w.refund, kept: r2(b.paid - w.refund), rule: w.r ? ruleText(w.r, kind === "accommodation" ? "arrival" : "the event") : "", canNoShow: kind !== "group_extra" && w.days <= 0, noShowPercent: w.r ? w.r.noShow : 100, mayChange: !w.r || may(user, OVER[kind]) };
}

/** Called once a booking is cancelled, wherever that was done. Without an amount the rule decides; without a rule everything paid is due back. */
export async function recordCancel(req: Request, kind: CancelKind, id: number, o: { noShow?: boolean; reason?: string; refund?: number; quiet?: boolean } = {}): Promise<number> {
  const b = await row(kind, id), w = await work(kind, b, !!o.noShow), refund = o.refund === undefined ? w.refund : r2(o.refund);
  await sql`INSERT INTO booking_cancellations (kind, booking_id, no_show, percent, paid, refund, reason, created_by, created_at) VALUES (${kind}, ${id}, ${o.noShow ? 1 : 0}, ${w.r ? w.percent : null}, ${b.paid}, ${refund}, ${o.reason || null}, ${who(req)}, ${Date.now()})
    ON CONFLICT (kind, booking_id) DO UPDATE SET no_show = EXCLUDED.no_show, percent = EXCLUDED.percent, paid = EXCLUDED.paid, refund = EXCLUDED.refund, refunded = 0, reason = EXCLUDED.reason, created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at`;
  if (refund > 0.5 && !o.quiet) void notifyHolders(REFUND[kind], { category: "payment", title: `Refund due: ${kes(refund)}`, body: `${b.name}'s booking for ${b.day} was ${o.noShow ? "marked as a no-show" : "cancelled"} by ${who(req)}. ${kes(b.paid)} was paid. Press Issue credit note on the booking to refund it or keep it as a deposit.`, linkPath: b.group_id ? `/groups?open=${b.group_id}` : kind === "facility" ? "/facilities" : "/accommodation" });
  return refund;
}
/** Brought back to life: the record no longer applies. */
export const undoCancel = (kind: CancelKind, id: number) => sql`DELETE FROM booking_cancellations WHERE kind = ${kind} AND booking_id = ${id}`;

const readSet = (v: any, what: string): RuleSet => {
  const pct = (x: unknown, label: string) => { const k = Number(x); if (x === "" || x == null || !Number.isInteger(k) || k < 0 || k > 100) throw new ShopError(`Enter ${label} for ${what} as a whole number from 0 to 100.`); return k; };
  const tiers = (Array.isArray(v?.tiers) ? v.tiers.slice(0, 10) : []).map((t: any) => { const days = Number(t?.days); if (t?.days === "" || !Number.isInteger(days) || days < 0 || days > 365) throw new ShopError(`Enter the days before for ${what} as a whole number.`); return { days, percent: pct(t?.percent, "the refund percent") }; }).sort((a: any, b: any) => b.days - a.days);
  if (new Set(tiers.map((t: any) => t.days)).size < tiers.length) throw new ShopError(`Two lines for ${what} have the same number of days.`);
  if (tiers.some((t: any, i: number) => i && t.percent > tiers[i - 1].percent)) throw new ShopError(`For ${what}, a guest who cancels later can't get back more than one who cancels earlier.`);
  return { tiers, noShow: pct(v?.noShow, "the no-show refund") };
};
const kindOf = (v: unknown): CancelKind => { if (!KINDS.includes(String(v))) throw new ShopError("Choose the booking."); return v as CancelKind; };

export function registerCancellationRoutes(app: Express) {
  const A = requireModule("accommodation");
  app.get(`${P}/setup`, A, wrap(async (_req, res) => { const [r] = await sql`SELECT data_json, set_by, from_at FROM cancellation_rules ORDER BY id DESC LIMIT 1` as any[], rule = r ? JSON.parse(r.data_json) : NO_RULE; res.json({ rule, setBy: r?.set_by ?? null, setAt: r ? Number(r.from_at) : null }); }));
  app.put(`${P}/setup`, A, wrap(async (req, res) => {
    const rule: CancelRule = { on: req.body?.on === true, rooms: readSet(req.body?.rooms, "rooms"), halls: readSet(req.body?.halls, "halls") };
    await sql`INSERT INTO cancellation_rules (data_json, set_by, from_at) VALUES (${JSON.stringify(rule)}, ${who(req)}, ${Date.now()})`; res.json({ rule });
  }));
  // Marks on the booking lists: no-shows and refunds still to pay.
  app.get(P, A, wrap(async (_req, res) => { const rows = await sql`SELECT * FROM booking_cancellations ORDER BY id` as any[]; res.json(rows.map((c): Cancellation => ({ kind: c.kind, bookingId: c.booking_id, noShow: !!c.no_show, percent: c.percent == null ? null : n(c.percent), paid: n(c.paid), refund: n(c.refund), left: pos(n(c.refund) - n(c.refunded)), reason: c.reason, by: c.created_by, at: Number(c.created_at) }))); }));
  app.get(`${P}/check`, A, wrap(async (req, res) => {
    const user = (req as any).user, group = Number(req.query.group) || 0;
    if (!group) return res.json(await checkCancel(user, kindOf(req.query.kind), Number(req.query.id) || 0));
    const parts = await sql`SELECT 'accommodation' AS kind, id FROM accommodation_bookings WHERE group_id = ${group} AND status <> 'cancelled' UNION ALL SELECT 'facility', id FROM facility_bookings WHERE group_id = ${group} AND status <> 'cancelled' UNION ALL SELECT 'group_extra', id FROM group_extras WHERE group_id = ${group} AND status <> 'cancelled'` as any[];
    const all: CancelCheck[] = []; for (const x of parts) all.push(await checkCancel(user, x.kind, x.id));
    const sum = (k: "paid" | "refund" | "kept") => r2(all.reduce((t, x) => t + x[k], 0));
    res.json({ ruled: all.some((x) => x.ruled), paid: sum("paid"), refund: sum("refund"), kept: sum("kept") });
  }));
  /** Cancels a booking, or marks a guest who never came. `refund` differs from the rule only with permission and a reason. */
  app.post(P, A, wrap(async (req, res) => {
    const kind = kindOf(req.body?.kind), id = Number(req.body?.id) || 0, noShow = req.body?.noShow === true, reason = str(req.body?.reason, 300), b = await row(kind, id);
    if (kind === "group_extra") throw new ShopError("Cancel this under Group bookings.");
    if (["cancelled", "checked_in", "checked_out", "completed"].includes(b.status)) throw new ShopError(b.status === "cancelled" ? "This booking is already cancelled." : "This booking has already been used, so it can't be cancelled.", 409);
    const w = await work(kind, b, noShow);
    if (noShow && w.days > 0) throw new ShopError("The guest is not due yet.", 409);
    let refund: number | undefined;
    if (req.body?.refund !== undefined && req.body.refund !== null) {
      refund = r2(Number(req.body.refund));
      if (!(refund >= 0)) throw new ShopError("Enter the refund.");
      if (refund > b.paid + 0.004) throw new ShopError(`Only ${kes(b.paid)} was paid.`);
      if (w.r && Math.abs(refund - w.refund) > 0.004) {
        if (!may((req as any).user, OVER[kind])) throw new ShopError(`The rule gives back ${kes(w.refund)}. You do not have the right to change it (${OVER[kind]}).`, 403);
        if (reason.length < 3) throw new ShopError("Give the reason for a refund that differs from the rule.");
      }
    }
    const hit = await sql`UPDATE ${sql(TABLE[kind])} SET status = 'cancelled' WHERE id = ${id} AND status NOT IN ('cancelled', 'checked_in', 'checked_out', 'completed') RETURNING id`;
    if (!hit.length) throw new ShopError("Someone else has just changed this booking.", 409);
    if (b.booking_ref) await sql`UPDATE online_payments SET status = 'rejected', reviewed_by = ${who(req)}, reviewed_at = ${Date.now()}, review_note = 'Booking cancelled in Accommodation' WHERE target_ref = ${b.booking_ref} AND status = 'pending'`;
    if (kind === "facility") void eventMoved(id, who(req));
    res.json({ refund: await recordCancel(req, kind, id, { noShow, reason, refund }) });
  }));
  /** A refund agreed after cancelling. */
  app.post(`${P}/:kind/:id/refund`, A, wrap(async (req, res) => {
    const kind = kindOf(req.params.kind), id = Number(req.params.id) || 0, refund = r2(Number(req.body?.refund)), reason = str(req.body?.reason, 300), [c] = await sql`SELECT * FROM booking_cancellations WHERE kind = ${kind} AND booking_id = ${id}` as any[], b = await row(kind, id);
    if (!may((req as any).user, OVER[kind])) throw new ShopError(`You do not have the right to change a refund (${OVER[kind]}).`, 403);
    if (!c) throw new ShopError("This booking has no cancellation on record.", 404);
    if (!(refund >= 0) || refund > r2(b.paid + n(c.refunded)) + 0.004) throw new ShopError(`Enter an amount up to ${kes(r2(b.paid + n(c.refunded)))}.`);
    if (refund < n(c.refunded) - 0.004) throw new ShopError(`${kes(n(c.refunded))} has already gone back.`, 409);
    if (reason.length < 3) throw new ShopError("Give the reason.");
    await sql`UPDATE booking_cancellations SET refund = ${refund}, reason = ${[c.reason, `Refund changed from ${kes(n(c.refund))} to ${kes(refund)} by ${who(req)}: ${reason}`].filter(Boolean).join(". ")} WHERE id = ${c.id}`;
    res.json({ ok: true });
  }));
}
