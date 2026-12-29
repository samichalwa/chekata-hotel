// Group bookings: rooms, halls and extras under one name. Each room and hall is an ordinary booking that carries the group's id, so check-in, cleaning and reports work as always.
// The contact gets one invoice and one receipt (group_bill). Those are statements: the money is posted by the silent receipt of each room, hall and extra.
import type { Express, Request } from "express";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { bookHall, bookRoom, day, invoiceHall, invoiceRoom, issued, priceLines, readContact, takenLines, type For } from "./booking-lines";
import { notifyModuleUsers } from "./director";
import { issueCreditNote, issueDocument } from "./documents";
import { holdDeposit } from "./guest-deposits";
import { oneAtATime } from "./guards";
import { idOf, nextNumber } from "./payables";
import { inFlight } from "./payment-refs";
import { companyDisplayName, drawCompanyHeaderName, type DocLineItem } from "./pdf";
import { stayLines } from "./room-prices";
import { noteRefund, refundLeft } from "./cancel-rule";
import { recordCancel } from "./cancellations";
import { eventMoved } from "./event-sheets";
import { creditAndSettle, moneyDate } from "./settlements";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { sendSms } from "./sms";
import { drawReportEnd, nextPage, stampFor } from "./stamp";
import { parseReceiptPosting } from "@shared/receipt-posting";
import { PAYERS, linesTotal, type BookingLine, type ExtraLine, type Group, type Payer } from "@shared/booking-lines";
import { firstName } from "@shared/names";

const P = "/api/booking-groups", LINK = "/groups";
type Check = (body: any, due: number) => Promise<{ error: string; status?: number } | { amount: number; excess: number; method: string; reference: string | null; lock: string | null }>;
const pos = (v: number) => r2(Math.max(0, v));

/** What the group and the guest each still owe on a room. */
export const roomDues = (b: { totalAmount: number; amountPaid: number; creditedAmount?: number | null; posCharges?: number | null; guestExtras?: number | null; guestPaid?: number | null }) => {
  const own = b.guestExtras ? n(b.posCharges) : 0, guestPaid = n(b.guestPaid);
  return { group: pos(b.totalAmount - own - n(b.creditedAmount) - (b.amountPaid - guestPaid)), guest: pos(own - guestPaid) };
};

export async function loadGroups(only?: number): Promise<Group[]> {
  const w = only ? sql`WHERE id = ${only}` : sql``, m = only ? sql`b.group_id = ${only}` : sql`b.group_id IS NOT NULL`;
  const [groups, rooms, halls, extras, ended] = await Promise.all([
    sql`SELECT * FROM booking_groups ${w} ORDER BY id DESC`,
    sql`SELECT b.*, r.name AS room, EXISTS (SELECT 1 FROM guest_identity_documents d WHERE d.booking_id = b.id) AS has_id FROM accommodation_bookings b LEFT JOIN rooms r ON r.id = b.room_id WHERE ${m} ORDER BY b.check_in, r.name, b.id`,
    sql`SELECT b.*, f.name AS hall FROM facility_bookings b LEFT JOIN facilities f ON f.id = b.facility_id WHERE ${m} ORDER BY b.event_date, b.start_time, b.id`,
    sql`SELECT * FROM group_extras b WHERE ${m} ORDER BY day, id`,
    sql`SELECT kind, booking_id, refund - refunded AS left_ FROM booking_cancellations`,
  ]) as any[][];
  // Of the money on something cancelled, only what the rule gives back can be refunded or used elsewhere. The rest is kept.
  const left = new Map(ended.map((c) => [`${c.kind}:${c.booking_id}`, n(c.left_)])), free = (kind: string, x: { id: number; status: string; paid: number }) => (x.status === "cancelled" ? pos(Math.min(x.paid, left.get(`${kind}:${x.id}`) ?? x.paid)) : 0);
  return groups.map((g) => {
    const R = rooms.filter((b) => b.group_id === g.id).map((b) => {
      const off = b.status === "cancelled", d = roomDues({ totalAmount: b.total_amount, amountPaid: b.amount_paid, creditedAmount: b.credited_amount, posCharges: b.pos_charges, guestExtras: b.guest_extras, guestPaid: b.guest_paid }), extras = b.guest_extras ? n(b.pos_charges) : 0;
      return { id: b.id, roomId: b.room_id, room: b.room ?? "Room", guestName: b.guest_name, guestPhone: b.guest_phone, guests: b.number_of_guests, checkIn: b.check_in, checkOut: b.check_out, status: b.status, hasId: !!b.has_id || !!b.id_overridden_by,
        total: r2(b.total_amount - extras), extras: r2(extras), paid: r2(b.amount_paid - n(b.guest_paid)), credited: r2(n(b.credited_amount)), groupDue: off ? 0 : d.group, guestDue: off ? 0 : d.guest };
    });
    const H = halls.filter((b) => b.group_id === g.id).map((b) => ({ id: b.id, hall: b.hall ?? "Hall", date: b.event_date, startTime: b.start_time, endTime: b.end_time, status: b.status, total: r2(b.total_amount), paid: r2(b.amount_paid), credited: r2(n(b.credited_amount)), due: b.status === "cancelled" ? 0 : pos(b.total_amount - b.amount_paid - n(b.credited_amount)) }));
    const E = extras.filter((x) => x.group_id === g.id).map((x) => ({ id: x.id, description: x.description, extra: x.extra, date: x.day, quantity: n(x.quantity), price: n(x.price), total: n(x.total), paid: n(x.amount_paid), credited: n(x.credited), due: x.status === "cancelled" ? 0 : pos(n(x.total) - n(x.amount_paid) - n(x.credited)), status: x.status }));
    const live = [...R, ...H, ...E].filter((x) => x.status !== "cancelled"), sum = (k: "total" | "paid" | "credited") => r2(live.reduce((t, x) => t + x[k], 0));
    const days = [...R.filter((x) => x.status !== "cancelled").flatMap((x) => [x.checkIn, x.checkOut]), ...H.filter((x) => x.status !== "cancelled").map((x) => x.date), ...E.filter((x) => x.status !== "cancelled").map((x) => x.date)].sort();
    return { id: g.id, number: g.number, name: g.name, contact: g.contact, phone: g.phone, email: g.email, payer: g.payer as Payer, notes: g.notes, createdBy: g.created_by, createdAt: Number(g.created_at), rooms: R, halls: H, extras: E,
      total: r2(sum("total") - sum("credited")), paid: sum("paid"), due: r2(R.reduce((t, x) => t + x.groupDue, 0) + H.reduce((t, x) => t + x.due, 0) + E.reduce((t, x) => t + x.due, 0)), guestsOwe: r2(R.reduce((t, x) => t + x.guestDue, 0)),
      onCancelled: r2(R.reduce((t, x) => t + free("accommodation", x), 0) + H.reduce((t, x) => t + free("facility", x), 0) + E.reduce((t, x) => t + free("group_extra", x), 0)), first: days[0] ?? null, last: days[days.length - 1] ?? null, cancelled: !live.length };
  });
}
const load = async (id: number): Promise<Group> => { const [g] = id ? await loadGroups(id) : []; if (!g) throw new ShopError("Group booking not found", 404); return g; };

/** The group's own invoice or receipt. Without `send` it is kept for printing and WhatsApp but not emailed. */
async function groupBill(id: number, send: boolean, payment?: { amount: number; method: string; reference: string | null }) {
  const g = await load(id), taxSplit: Record<string, number> = {}, items: DocLineItem[] = [], add = (k: string, v: number) => { if (v) taxSplit[k] = r2((taxSplit[k] ?? 0) + v); };
  for (const x of g.rooms.filter((r) => r.status !== "cancelled")) {
    const b = (await storage.getAccommodationBooking(x.id))!, posted = b.guestExtras ? 0 : r2(b.posCharges ?? 0), room = r2(x.total - posted);
    items.push(...stayLines(x.room, { ...b, totalAmount: room, posCharges: 0 }).map((l) => ({ ...l, label: l.label.replace(" — ", ", ").replace(/(\d+) night\(s\)/, (_, k) => `${k} night${k === "1" ? "" : "s"}`), detail: `${b.guestName !== g.name ? `${b.guestName}, ` : ""}${(l.detail ?? "").replace(/\d{4}-\d{2}-\d{2}/g, day)}` })));
    add("accommodation", room);
    if (posted) {
      items.push({ label: `${x.room}, bar, restaurant and shop charges`, amount: posted });
      const by = await sql`SELECT k, SUM(v)::float8 AS v FROM (SELECT CASE WHEN outlet = 'bar' THEN 'bar' ELSE 'restaurant' END AS k, total_amount - credited_amount AS v FROM orders WHERE room_booking_id = ${x.id} AND status = 'room_posted'
        UNION ALL SELECT 'shop', total FROM shop_orders WHERE booking_id = ${x.id} AND pay_method = 'room' AND sold_at IS NOT NULL AND voided_at IS NULL) o GROUP BY k` as any[], all = by.reduce((t, o) => t + n(o.v), 0);
      for (const o of by) add(o.k, all > 0 ? r2(posted * n(o.v) / all) : 0);
    }
  }
  for (const h of g.halls.filter((x) => x.status !== "cancelled")) { items.push({ label: h.hall, detail: `${day(h.date)}${h.startTime ? `, ${h.startTime}${h.endTime ? ` to ${h.endTime}` : ""}` : ""}`, amount: h.total }); add("facility", h.total); }
  for (const e of g.extras.filter((x) => x.status !== "cancelled")) { items.push({ label: e.description, detail: `${day(e.date)}, ${e.quantity} at ${kes(e.price)}`, amount: e.total }); add(e.extra, e.total); }
  const credited = r2([...g.rooms, ...g.halls, ...g.extras].filter((x) => x.status !== "cancelled").reduce((t, x) => t + x.credited, 0));
  if (credited) items.push({ label: "Credit notes", amount: -credited });
  const [{ c }] = await sql`SELECT COUNT(*)::int AS c FROM documents WHERE category = 'group_bill' AND doc_type = 'receipt' AND source_id = ${id}` as any[];
  return issueDocument(storage, { docType: payment ? "receipt" : "invoice", category: "group_bill", sourceId: id, customDocNumber: payment ? `${g.number}-R${c + 1}` : g.number, recipientName: g.contact, recipientEmail: send ? g.email : null, issueDate: issued(),
    lineItems: payment ? [{ label: `${g.name}, payment received`, amount: payment.amount }] : items, totalAmount: g.total, amountPaid: g.paid, balance: g.due, taxSplit, serviceLabel: "Group booking",
    ...(payment ? { paymentAmount: payment.amount, paymentMethod: payment.method, paymentReference: payment.reference } : {}), ...(g.payer === "rooms" && !payment ? { notes: "Food, drinks and other items charged to a room are paid by the guest in that room." } : {}) });
}
const brief = (d: { id: number; status: string; errorMessage?: string | null; publicToken?: string | null }) => ({ id: d.id, status: d.status, errorMessage: d.errorMessage, publicToken: d.publicToken });
/** After a change, so the invoice list and WhatsApp always open the latest one. */
const refresh = (id: number) => groupBill(id, false).catch((e) => console.warn(`[groups] invoice ${id}: ${e?.message ?? e}`));

async function addExtra(id: number, number: string, contact: string, l: ExtraLine, by: string) {
  const [x] = await sql`INSERT INTO group_extras (group_id, extra, description, day, quantity, price, total, created_by, created_at) VALUES (${id}, ${l.extra}, ${l.description}, ${l.date}, ${l.quantity}, ${l.price}, ${l.amount}, ${by}, ${Date.now()}) RETURNING id` as any[];
  return () => issueDocument(storage, { docType: "invoice", category: "group_extra", sourceId: x.id, recipientName: contact, issueDate: issued(), lineItems: [{ label: l.label, detail: l.detail, amount: l.amount }], totalAmount: l.amount, amountPaid: 0, balance: l.amount, taxSplit: { [l.extra]: l.amount }, partOf: `group booking ${number}` });
}
/** Everything is checked first, so the group gets all of it or none of it. */
async function saveLines(g: { id: number; number: string; name: string; contact: string; payer: Payer }, lines: BookingLine[], by: string) {
  const f: For = { name: g.name, phone: null, email: null, notes: null, group: { id: g.id, number: g.number, name: g.name, guestsPay: g.payer === "rooms" } }, invoices: (() => Promise<unknown>)[] = [];
  for (const l of lines) {
    if (l.kind === "room") { const b = await bookRoom(l, f); invoices.push(() => invoiceRoom(b, f)); }
    else if (l.kind === "hall") { const b = await bookHall(l, f); invoices.push(() => invoiceHall(b, l, f)); }
    else invoices.push(await addExtra(g.id, g.number, g.contact, l, by));
  }
  return invoices;
}
const refuseTaken = async (lines: BookingLine[]) => { const t = await takenLines(lines); if (t.length) throw new ShopError(t.join(" "), 409); };
function tell(g: { name: string; number: string }, lines: BookingLine[], userId: number, more = false) {
  const has = (k: string) => lines.some((l) => l.kind === k), body = `${g.number}. ${lines.map((l) => `${l.label}, ${l.detail}`).join("; ")}`.slice(0, 480), title = `${more ? "Added to group" : "New group booking"}: ${g.name}`;
  void notifyModuleUsers("accommodation", { category: "booking", title, body, linkPath: LINK }, userId);
  if (has("hall")) void notifyModuleUsers("facilities", { category: "booking", title, body, linkPath: "/facilities" }, userId);
  const food = lines.filter((l) => l.kind === "extra" && l.extra !== "facility");
  if (food.length) void notifyModuleUsers("bar-restaurant", { category: "booking", title: `To prepare for ${g.name}`, body: food.map((l) => `${l.label}, ${l.detail.split(" at ")[0]}`).join("; ").slice(0, 480), linkPath: "/bar-restaurant" }, userId);
}
export type NewGroup = { name: string; contact: string; phone: string | null; email: string | null; notes: string | null; payer: Payer };
export async function createGroup(req: Request, d: NewGroup, lines: BookingLine[]) {
  if (!lines.length) throw new ShopError("Add at least one room, hall or extra.");
  const by = who(req), made = await oneAtATime(async () => {
    await refuseTaken(lines);
    const number = await nextNumber(sql, "booking_group");
    const [r] = await sql`INSERT INTO booking_groups (number, name, contact, phone, email, payer, notes, created_by, created_at) VALUES (${number}, ${d.name}, ${d.contact}, ${d.phone}, ${d.email}, ${d.payer}, ${d.notes}, ${by}, ${Date.now()}) RETURNING id` as any[];
    const g = { id: r.id as number, number, ...d };
    return { g, invoices: await saveLines(g, lines, by) };
  });
  for (const x of made.invoices) await x();
  const doc = await groupBill(made.g.id, true);
  tell(made.g, lines, (req as any).user?.id);
  return { id: made.g.id, number: made.g.number, name: made.g.name, total: linesTotal(lines), document: brief(doc) };
}
const details = (b: any): NewGroup => {
  const name = str(b?.name, 120), contact = str(b?.contact, 120);
  if (name.length < 2) throw new ShopError("Enter the group name.");
  if (contact.length < 2) throw new ShopError("Enter the contact person.");
  return { name, contact, ...readContact(b, "contact person") };
};

type Part = { kind: "room" | "hall" | "extra"; id: number; due: number };
const parts = (g: Group): Part[] => [...g.rooms.map((x) => ({ kind: "room" as const, id: x.id, due: x.groupDue })), ...g.halls.map((x) => ({ kind: "hall" as const, id: x.id, due: x.due })), ...g.extras.map((x) => ({ kind: "extra" as const, id: x.id, due: x.due }))].filter((x) => x.due > 0);
/** Puts money on one room, hall or extra and issues its silent receipt. With `keepRef` false the reference stays on the payment that was shared out. */
export async function payPart(x: { kind: "room" | "hall" | "extra"; id: number }, take: number, how: { method: string; reference: string | null; moved?: boolean; keepRef?: boolean }, from: { title: string; contact: string; partOf: string }) {
  const ref = how.keepRef === false ? null : how.reference;
  const pay = { docType: "receipt" as const, issueDate: issued(), paymentAmount: take, paymentMethod: how.moved ? "deposit" : how.method, paymentReference: how.reference, partOf: from.partOf };
  let doc: any;
  if (x.kind === "room") {
    const b = (await storage.getAccommodationBooking(x.id))!, u = (await storage.updateAccommodationBooking(x.id, { amountPaid: r2(b.amountPaid + take), paymentMethod: how.method, paymentReference: ref ?? b.paymentReference, ...(b.status === "pending_payment" ? { status: "confirmed" } : {}) }))!;
    doc = await issueDocument(storage, { ...pay, category: "accommodation", sourceId: x.id, recipientName: u.guestName, lineItems: [{ label: `${from.title}, room payment`, amount: take }], totalAmount: u.totalAmount, amountPaid: u.amountPaid, balance: u.totalAmount - u.amountPaid, ...(u.guestExtras ? { covers: "room" as const } : {}) });
  } else if (x.kind === "hall") {
    const b = (await storage.getFacilityBooking(x.id))!, u = (await storage.updateFacilityBooking(x.id, { amountPaid: r2(b.amountPaid + take), paymentMethod: how.method, paymentReference: ref ?? b.paymentReference, ...(b.status === "pending_payment" ? { status: "confirmed" } : {}) }))!;
    doc = await issueDocument(storage, { ...pay, category: "facility", sourceId: x.id, recipientName: u.clientName, lineItems: [{ label: `${from.title}, hall payment`, amount: take }], totalAmount: u.totalAmount, amountPaid: u.amountPaid, balance: u.totalAmount - u.amountPaid });
  } else {
    const [u] = await sql`UPDATE group_extras SET amount_paid = amount_paid + ${take}, payment_method = ${how.method}, payment_reference = COALESCE(${ref}, payment_reference) WHERE id = ${x.id} RETURNING *` as any[], total = n(u.total), paid = n(u.amount_paid);
    doc = await issueDocument(storage, { ...pay, category: "group_extra", sourceId: x.id, recipientName: from.contact, lineItems: [{ label: `${from.title}, ${u.description}`, amount: take }], totalAmount: total, amountPaid: paid, balance: total - paid, taxSplit: { [u.extra]: total }, incomeSplit: { [u.extra]: take } });
  }
  return doc;
}
/** Shares money across everything the group owes, in proportion, so each room has a payment and can be checked in. Returns the income each part went to. */
async function share(g: Group, amount: number, how: { method: string; reference: string | null; moved?: boolean }) {
  const list = parts(g), owed = r2(list.reduce((t, x) => t + x.due, 0)), income: Record<string, number> = {}; let left = amount;
  for (const [i, x] of Array.from(list.entries())) {
    const take = i === list.length - 1 ? Math.min(x.due, left) : Math.min(left, x.due, r2(amount * x.due / owed));
    if (!(take > 0)) continue;
    left = r2(left - take);
    const doc = await payPart(x, take, how, { title: g.name, contact: g.contact, partOf: `group booking ${g.number}` });
    let split: Record<string, number> = { [x.kind === "hall" ? "facility" : "accommodation"]: take };
    try { split = JSON.parse(doc.payloadJson).incomeSplit ?? split; } catch { /* the whole share */ }
    for (const [k, v] of Object.entries(split)) income[k] = r2((income[k] ?? 0) + n(v));
  }
  return income;
}

export function registerGroupRoutes(app: Express, { checkRecordPayment }: { checkRecordPayment: Check }) {
  const A = requireModule("accommodation");
  app.get(P, A, wrap(async (_req, res) => { res.json(await loadGroups()); }));
  app.post(P, A, wrap(async (req, res) => { res.status(201).json(await createGroup(req, details(req.body), await priceLines(req.body?.lines))); }));

  app.patch(`${P}/:id`, A, wrap(async (req, res) => {
    const g = await load(idOf(req)), d = details(req.body);
    if (d.payer !== g.payer) {
      const [x] = await sql`SELECT COUNT(*)::int AS c FROM accommodation_bookings WHERE group_id = ${g.id} AND (pos_charges > 0 OR guest_paid > 0)` as any[];
      if (x.c) throw new ShopError("Something has already been charged to a room, so who pays can't be changed now.", 409);
    }
    await sql.begin(async (tx: any) => {
      await tx`UPDATE booking_groups SET ${tx({ name: d.name, contact: d.contact, phone: d.phone, email: d.email, notes: d.notes, payer: d.payer })} WHERE id = ${g.id}`;
      await tx`UPDATE accommodation_bookings SET group_name = ${d.name}, guest_extras = ${d.payer === "rooms" ? 1 : 0}, guest_name = CASE WHEN guest_name = ${g.name} THEN ${d.name} ELSE guest_name END WHERE group_id = ${g.id}`;
      await tx`UPDATE facility_bookings SET group_name = ${d.name}, client_name = ${d.name} WHERE group_id = ${g.id}`;
    });
    await refresh(g.id); res.json({ ok: true });
  }));

  app.post(`${P}/:id/lines`, A, wrap(async (req, res) => {
    const g = await load(idOf(req)), lines = await priceLines(req.body?.lines);
    if (!lines.length) throw new ShopError("Add at least one room, hall or extra.");
    const invoices = await oneAtATime(async () => { await refuseTaken(lines); return saveLines(g, lines, who(req)); });
    for (const x of invoices) await x();
    await refresh(g.id); tell(g, lines, (req as any).user?.id, true); res.status(201).json({ ok: true });
  }));

  // The names for the rooms, usually sent by the group a few days before.
  app.patch(`${P}/:id/rooms/:bookingId`, A, wrap(async (req, res) => {
    const p = z.object({ guestName: z.string().trim().min(2, "Enter the guest's name").max(120), guestPhone: z.string().trim().max(25).nullish(), guests: z.number().int().min(1).max(2, "A room takes no more than 2 guests") }).safeParse(req.body);
    if (!p.success) throw new ShopError(p.error.issues[0].message);
    const hit = await sql`UPDATE accommodation_bookings SET guest_name = ${p.data.guestName}, guest_phone = ${p.data.guestPhone || null}, number_of_guests = ${p.data.guests} WHERE id = ${Number(req.params.bookingId) || 0} AND group_id = ${idOf(req)} AND status NOT IN ('cancelled', 'checked_out') RETURNING id`;
    if (!hit.length) throw new ShopError("That room is no longer part of the group.", 409);
    await refresh(idOf(req)); res.json({ ok: true });
  }));

  app.post(`${P}/:id/record-payment`, A, wrap(async (req, res) => {
    let lock: string | null = null;
    try {
      const paid = await oneAtATime(async () => {
        const g = await load(idOf(req)), c = await checkRecordPayment(req.body, g.due);
        if ("error" in c) throw new ShopError(c.error.replace("This booking is", "This group is"), c.status ?? 400);
        lock = c.lock;
        await share(g, c.amount, c);
        return { g, c };
      });
      const { g, c } = paid, now = await load(g.id), doc = await groupBill(g.id, true, { amount: c.amount, method: c.method, reference: c.reference });
      if (c.excess) await holdDeposit({ guestName: g.contact, phone: g.phone, email: g.email, source: "overpaid", sourceRef: g.number, about: `group booking ${g.name}`, amount: c.excess, method: c.method, reference: c.reference, by: who(req) });
      if (g.phone) void (async () => sendSms({ source: "Group payment", settings: await storage.getSettings(), to: g.phone!, message: `Hi ${firstName(g.contact)}, payment received for ${g.name} at The Chekata: ${kes(c.amount)}${c.reference ? ` (${c.reference})` : ""}. ${now.due > 0.5 ? `Balance: ${kes(now.due)}.` : "Paid in full."} Thank you!` }))().catch(() => {});
      res.json({ ok: true, amount: c.amount, balance: now.due, status: "confirmed", _document: brief(doc) });
    } finally { if (lock) inFlight.delete(lock); }
  }));

  /** The latest figures as an invoice: emailed to the contact, or returned for WhatsApp. */
  app.post(`${P}/:id/invoice`, A, wrap(async (req, res) => {
    const g = await load(idOf(req)), email = req.body?.email === true;
    if (g.cancelled) throw new ShopError("This group is cancelled.", 409);
    if (email && !g.email) throw new ShopError("This group has no email address. Add it first.");
    const doc = await groupBill(g.id, email);
    if (email && doc.status !== "sent") throw new ShopError(`The invoice was not sent. ${doc.errorMessage ?? ""}`.trim(), 409);
    res.json(brief(doc));
  }));

  app.post(`${P}/:id/extras/:extraId/cancel`, A, wrap(async (req, res) => {
    const hit = await sql`UPDATE group_extras SET status = 'cancelled' WHERE id = ${Number(req.params.extraId) || 0} AND group_id = ${idOf(req)} AND status = 'active' RETURNING id`;
    if (!hit.length) throw new ShopError("That is already cancelled.", 409);
    await recordCancel(req, "group_extra", Number(req.params.extraId));
    await refresh(idOf(req)); res.json({ ok: true });
  }));
  app.post(`${P}/:id/extras/:extraId/credit-note`, A, wrap(async (req, res) => {
    const g = await load(idOf(req)), x = g.extras.find((e) => e.id === Number(req.params.extraId)), amount = r2(n(req.body?.amount));
    if (!x) throw new ShopError("Extra not found", 404);
    const credited = x.credited, r = await creditAndSettle(req, { category: "group_extra", income: x.extra, sourceId: x.id, due: x.paid - (x.total - credited - amount), name: g.contact, phone: g.phone, email: g.email, what: `${x.description}, ${g.number}`, link: LINK, module: "accommodation" as const },
      () => issueCreditNote(storage, { category: "group_extra", stream: x.extra, sourceId: x.id, requestedAmount: amount, reason: str(req.body?.reason, 300) || undefined, recipientName: g.contact, recipientEmail: g.email, currentCreditedAmount: credited, totalAmount: x.total, amountPaid: x.paid, lineItemLabel: `${x.description}, credit note` }),
      (d) => sql`UPDATE group_extras SET amount_paid = GREATEST(0, amount_paid - ${d}) WHERE id = ${x.id}`);
    if (!r.ok) throw new ShopError(r.error);
    await sql`UPDATE group_extras SET credited = ${r.newCreditedAmount} WHERE id = ${x.id}`;
    await refresh(g.id); res.status(201).json({ ...brief(r.document), settled: (r as any).settled ?? null });
  }));

  /** Cancels everything that has not started. Money already paid stays until it is refunded. */
  app.post(`${P}/:id/cancel`, A, wrap(async (req, res) => {
    const id = idOf(req), g = await load(id);
    if (g.cancelled) throw new ShopError("This group is already cancelled.", 409);
    const inside = g.rooms.filter((r) => r.status === "checked_in" || r.status === "checked_out");
    if (inside.length) throw new ShopError(`${inside.map((r) => r.room).join(", ")} ${inside.length === 1 ? "has" : "have"} already been used. Cancel the other rooms one by one.`, 409);
    await sql.begin(async (tx: any) => { for (const t of ["accommodation_bookings", "facility_bookings", "group_extras"]) await tx`UPDATE ${tx(t)} SET status = 'cancelled' WHERE group_id = ${id} AND status <> 'cancelled'`; });
    let back = 0;
    for (const [kind, list] of [["accommodation", g.rooms], ["facility", g.halls], ["group_extra", g.extras]] as const) for (const x of list) if (x.status !== "cancelled") { back = r2(back + await recordCancel(req, kind, x.id, { quiet: true, reason: str(req.body?.reason, 300) })); if (kind === "facility") void eventMoved(x.id, who(req)); }
    await refresh(id);
    void notifyModuleUsers("accommodation", { category: "booking", title: `Group cancelled: ${g.name}`, body: `${g.number}, by ${who(req)}.${g.paid ? ` ${kes(g.paid)} was paid and ${kes(back)} is due back.${back ? " Issue credit notes on the cancelled items to refund it or keep it as a deposit." : ""}` : ""}`, linkPath: LINK }, (req as any).user?.id);
    res.json({ ok: true });
  }));

  /** Money paid for a room, hall or extra that was cancelled goes to what the group still owes. No new money, so only the income accounts move. */
  app.post(`${P}/:id/use-cancelled`, A, wrap(async (req, res) => {
    const by = who(req), done = await oneAtATime(async () => {
      const g = await load(idOf(req)), amount = r2(Math.min(g.onCancelled, g.due));
      if (!(amount > 0)) throw new ShopError(g.onCancelled ? "The group owes nothing more. Issue a credit note on the cancelled booking to refund it or keep it as a deposit." : "There is no payment on a cancelled booking.", 409);
      const date = await moneyDate(null), cfg = parseReceiptPosting((await storage.getSettings() as any).receiptPosting), move: Record<string, number> = {}, put = (k: string, v: number) => { const a = String(cfg.income[k] || cfg.income.default || ""); if (cfg.enabled && !a) throw new ShopError(`Choose the income account for ${k} in Settings, Receipts to Finance, first.`, 409); move[a] = r2((move[a] ?? 0) + v); };
      for (const k of ["accommodation", ...(g.halls.length ? ["facility"] : []), ...g.extras.map((x) => x.extra)]) put(k, 0);
      let left = amount, method = "cash", reference: string | null = null;
      for (const [t, k, list] of [["accommodation_bookings", "accommodation", g.rooms], ["facility_bookings", "facility", g.halls], ["group_extras", "", g.extras]] as const) for (const x of list) {
        const kind = k || "group_extra", take = x.status === "cancelled" ? r2(Math.min(x.paid, left, (await refundLeft(kind, x.id)) ?? x.paid)) : 0; if (!(take > 0)) continue;
        await noteRefund(kind, x.id, take);
        const [u] = await sql`UPDATE ${sql(t)} SET amount_paid = amount_paid - ${take} WHERE id = ${x.id} RETURNING payment_method, payment_reference` as any[];
        method = u.payment_method ?? method; reference = u.payment_reference ?? reference; left = r2(left - take); put(k || (x as any).extra, take);
      }
      for (const [k, v] of Object.entries(await share(g, amount, { method, reference, moved: true }))) put(k, -v);
      const lines = Object.entries(move).filter(([, v]) => Math.abs(v) > 0.004).map(([a, v]) => ({ accountId: Number(a), debit: Math.max(0, v), credit: Math.max(0, -v), description: v > 0 ? "Payment on a cancelled booking" : "Used for the rest of the group" }));
      if (cfg.enabled && lines.length) await storage.postJournalEntry({ entryDate: date, description: `${g.name} (${g.number}): payment moved from a cancelled booking`, sourceModule: "group-bookings", sourceId: g.id, createdBy: by, createdAt: Date.now() } as any, lines as any);
      return { id: g.id, amount };
    });
    await refresh(done.id); res.json(done);
  }));

  app.get(`${P}/:id/rooms/pdf`, A, wrap(async (req, res) => {
    const g = await load(idOf(req)), s = await storage.getSettings(), doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true }), chunks: Buffer[] = [], ended = new Promise<Buffer>((ok) => { doc.on("data", (c) => chunks.push(c)); doc.on("end", () => ok(Buffer.concat(chunks))); });
    const dark = "#2a2118", muted = "#6b6157", cell = (t: string, x: number, y: number, width: number) => doc.text(t, x, y, { width, height: 12, ellipsis: true, lineBreak: false });
    drawCompanyHeaderName(doc, companyDisplayName(s), 50, 50, 300, "#b5502f");
    doc.fillColor(dark).font("Helvetica-Bold").fontSize(16).text("ROOM LIST", 350, 52, { width: 195, align: "right" });
    doc.fontSize(12).text(g.name, 50, 92, { width: 495 }).font("Helvetica").fontSize(9).fillColor(muted).text(`${g.number}. Contact: ${[g.contact, g.phone].filter(Boolean).join(", ")}. ${PAYERS[g.payer]}.`, { width: 495 });
    let y = doc.y + 14; const list = g.rooms.filter((r) => r.status !== "cancelled");
    const head = () => { doc.rect(50, y, 495, 20).fill("#b5502f"); doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(9); cell("Room", 58, y + 6, 80); cell("Guest", 140, y + 6, 150); cell("Guests", 294, y + 6, 40); cell("In", 338, y + 6, 62); cell("Out", 402, y + 6, 62); cell("Signature", 468, y + 6, 74); y += 20; };
    head();
    for (const r of list) {
      if (y > 720) { y = nextPage(doc, `Room list, ${g.name}`); head(); }
      doc.font("Helvetica").fontSize(9.5).fillColor(dark); cell(r.room, 58, y + 9, 78); cell(r.guestName === g.name ? "" : r.guestName, 140, y + 9, 150); cell(String(r.guests), 294, y + 9, 40); cell(day(r.checkIn), 338, y + 9, 64); cell(day(r.checkOut), 402, y + 9, 64);
      y += 28; doc.moveTo(50, y).lineTo(545, y).lineWidth(0.5).strokeColor("#d9d0c4").stroke();
    }
    if (!list.length) doc.font("Helvetica").fontSize(10).fillColor(muted).text("This group has no rooms.", 58, y + 10);
    const others = [...g.halls.filter((h) => h.status !== "cancelled").map((h) => `${h.hall}, ${day(h.date)}${h.startTime ? `, ${h.startTime}${h.endTime ? ` to ${h.endTime}` : ""}` : ""}`), ...g.extras.filter((e) => e.status !== "cancelled").map((e) => `${e.description}, ${day(e.date)}, ${e.quantity}`)];
    if (others.length) { y += 20; if (y + 20 + others.length * 14 > 760) y = nextPage(doc, `Room list, ${g.name}`); doc.font("Helvetica-Bold").fontSize(10).fillColor(dark).text("Also booked", 50, y, { width: 495 }).font("Helvetica").fontSize(9.5); for (const o of others) doc.text(o, { width: 495 }); y = doc.y; } else if (!list.length) y += 26;
    drawReportEnd(doc, y, await stampFor("room_list"), () => nextPage(doc, `Room list, ${g.name}`));
    doc.end();
    res.setHeader("Content-Type", "application/pdf"); res.setHeader("Content-Disposition", `inline; filename="room-list-${g.number}.pdf"`); res.send(await ended);
  }));
}
/** Why money for a room or hall of a group is not taken on the booking itself, or null. */
export const groupRefusal = (b: { groupId?: number | null; groupName?: string | null }) => (b.groupId ? `This is part of the group ${b.groupName}. Record the payment under Group bookings, so it covers the whole group.` : null);
