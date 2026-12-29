// Company accounts. A room, an event, a group or a restaurant bill is put on a company's account within its credit limit, and the company pays later.
// Income still counts when the money comes in: one company payment is shared over what it owes, oldest first, and each part posts its own receipt.
import type { Express } from "express";
import { randomBytes } from "crypto";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { issued } from "./booking-lines";
import { runWithEnvironment } from "./db-context";
import { hotelToday } from "./director";
import { issueDocument } from "./documents";
import { sendTransactionalEmail } from "./email";
import { payPart, roomDues } from "./groups";
import { holdDeposit } from "./guest-deposits";
import { oneAtATime } from "./guards";
import { sheetPdf } from "./order-pdfs";
import { idOf, nextNumber } from "./payables";
import { inFlight } from "./payment-refs";
import { invoicePaymentLines } from "./pdf";
import { applyCustomerPayment, closeBill, customerBill, getCustomer, hasPendingCustomerPayment } from "./pos";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { stampDate, stampFor } from "./stamp";
import { LINK_KINDS, statementOf, type Company, type CompanyCharge, type LinkKind, type PartKind } from "@shared/companies";
import { firstName } from "@shared/names";

const P = "/api/companies";
type Check = (body: any, due: number) => Promise<{ error: string; status?: number } | { amount: number; excess: number; method: string; reference: string | null; lock: string | null }>;
const pos = (v: number) => r2(Math.max(0, v)), day = (d: string) => stampDate(d), eat = (ms: unknown) => new Date(Number(ms) + 3 * 3600e3).toISOString().slice(0, 10);
const plus = (d: string, k: number) => new Date(Date.parse(d) + k * 86400e3).toISOString().slice(0, 10);

export async function loadCompanies(only?: number): Promise<Company[]> {
  const w = only ? sql`WHERE id = ${only}` : sql``, m = only ? sql`AND l.company_id = ${only}` : sql``;
  const [list, rooms, halls, extras, bills, pays, docs, links] = await Promise.all([
    sql`SELECT * FROM companies ${w} ORDER BY lower(name)`,
    sql`SELECT l.company_id, b.*, r.name AS room FROM company_links l JOIN accommodation_bookings b ON (l.kind = 'room' AND b.id = l.source_id AND b.group_id IS NULL) OR (l.kind = 'group' AND b.group_id = l.source_id) LEFT JOIN rooms r ON r.id = b.room_id WHERE TRUE ${m}`,
    sql`SELECT l.company_id, b.*, f.name AS hall FROM company_links l JOIN facility_bookings b ON (l.kind = 'hall' AND b.id = l.source_id AND b.group_id IS NULL) OR (l.kind = 'group' AND b.group_id = l.source_id) LEFT JOIN facilities f ON f.id = b.facility_id WHERE TRUE ${m}`,
    sql`SELECT l.company_id, x.*, g.name AS group_name FROM company_links l JOIN group_extras x ON l.kind = 'group' AND x.group_id = l.source_id JOIN booking_groups g ON g.id = x.group_id WHERE TRUE ${m}`,
    sql`SELECT l.company_id, c.id, c.customer_no, c.name, c.table_name, c.closed_at, c.created_at, COALESCE((SELECT SUM(GREATEST(0, o.total_amount - o.credited_amount - o.amount_paid)) FROM orders o WHERE o.customer_id = c.id AND o.status = 'closed_unpaid'), 0)::float8 AS due
      FROM company_links l JOIN pos_customers c ON l.kind = 'bill' AND c.id = l.source_id WHERE TRUE ${m}`,
    sql`SELECT * FROM company_payments ${only ? sql`WHERE company_id = ${only}` : sql``} ORDER BY id DESC`,
    sql`SELECT id, source_id, public_token FROM documents WHERE category = 'company_bill' AND doc_type = 'receipt'`,
    sql`SELECT DISTINCT company_id FROM company_links`,
  ]) as any[][];
  const today = hotelToday();
  return list.map((c) => {
    const mine = pays.filter((p) => p.company_id === c.id), paid = new Map<string, number>();
    for (const p of mine) for (const x of JSON.parse(p.parts_json) as { kind: PartKind; id: number; amount: number }[]) paid.set(`${x.kind}:${x.id}`, r2((paid.get(`${x.kind}:${x.id}`) ?? 0) + x.amount));
    const at = (kind: PartKind, id: number, date: string, label: string, detail: string, due: number): CompanyCharge => { const dueOn = plus(date, c.days); return { kind, id, date, label, detail, due, charge: r2(due + (paid.get(`${kind}:${id}`) ?? 0)), dueOn, overdue: due > 0.5 && dueOn < today }; };
    const own = (l: any[]) => l.filter((x) => x.company_id === c.id), off = (x: any) => x.status === "cancelled";
    const charges = [
      ...own(rooms).map((b) => at("room", b.id, b.check_out, `${b.room ?? "Room"}, ${b.guest_name}`, `${day(b.check_in)} to ${day(b.check_out)}${off(b) ? ", cancelled" : ""}`, off(b) ? 0 : roomDues({ totalAmount: b.total_amount, amountPaid: b.amount_paid, creditedAmount: b.credited_amount, posCharges: b.pos_charges, guestExtras: b.guest_extras, guestPaid: b.guest_paid }).group)),
      ...own(halls).map((b) => at("hall", b.id, b.event_date, b.hall ?? "Hall", `${b.client_name}${off(b) ? ", cancelled" : ""}`, off(b) ? 0 : pos(b.total_amount - b.amount_paid - n(b.credited_amount)))),
      ...own(extras).map((x) => at("extra", x.id, x.day, x.description, `${x.group_name}${off(x) ? ", cancelled" : ""}`, off(x) ? 0 : pos(n(x.total) - n(x.amount_paid) - n(x.credited)))),
      ...own(bills).map((b) => at("bill", b.id, eat(b.closed_at ?? b.created_at), `Restaurant and bar bill ${b.customer_no}`, b.name ?? b.table_name ?? "", r2(n(b.due)))),
    ].filter((x) => x.charge > 0.004).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    const owed = r2(charges.reduce((t, x) => t + x.due, 0)), limit = n(c.credit_limit);
    return { id: c.id, number: c.number, name: c.name, contact: c.contact, phone: c.phone, email: c.email, kraPin: c.kra_pin, address: c.address, limit, days: c.days, notes: c.notes, active: !!c.active, token: c.token, sentMonth: c.sent_month, sentAt: c.sent_at ? Number(c.sent_at) : null, sentBy: c.sent_by,
      owed, overdue: r2(charges.reduce((t, x) => t + (x.overdue ? x.due : 0), 0)), left: pos(limit - owed), charges, used: mine.length > 0 || links.some((l) => l.company_id === c.id),
      payments: mine.map((p) => { const d = docs.find((x) => x.source_id === p.id); return { id: p.id, number: p.number, date: p.paid_on, amount: r2(n(p.amount)), extra: n(p.extra), method: p.payment_method, reference: p.payment_reference, by: p.created_by, token: d?.public_token ?? null, documentId: d?.id ?? null }; }) };
  });
}
const load = async (id: number) => { const [c] = id ? await loadCompanies(id) : []; if (!c) throw new ShopError("Company not found", 404); return c; };

/** The company that pays for this booking, through the booking itself or its group. */
export async function companyOf(kind: "room" | "hall", b: { id: number; groupId?: number | null }): Promise<number | null> {
  const [l] = await sql`SELECT company_id FROM company_links WHERE ${b.groupId ? sql`kind = 'group' AND source_id = ${b.groupId}` : sql`kind = ${kind} AND source_id = ${b.id}`}` as any[];
  return l?.company_id ?? null;
}
/** Checking out on account is refused once the company owes more than its limit, for example after bar charges to the room. */
export async function companyRefusal(kind: "room" | "hall", b: { id: number; groupId?: number | null }): Promise<string | null> {
  const id = await companyOf(kind, b); if (!id) return null;
  const c = await load(id);
  if (c.owed <= c.limit + 0.5 || !c.charges.some((x) => x.kind === kind && x.id === b.id && x.due > 0.5)) return null;
  return `${c.name} owes ${kes(c.owed)}, which is ${kes(c.owed - c.limit)} above its credit limit. Record a payment, or have the credit limit raised under Company accounts, then check out.`;
}

/** What a booking or bill still owes, and whether it can go on an account. */
async function target(kind: LinkKind, id: number) {
  if (kind === "bill") {
    const c = await getCustomer(id); if (!c) throw new ShopError("Bill not found", 404);
    if (c.status !== "open" && c.status !== "closed_unpaid") throw new ShopError("This bill is already closed.", 409);
    const b = await customerBill(c); return { due: c.status === "open" ? b.balance : b.unpaidClosed, done: c.status !== "open", name: `Bill ${c.customerNo}` };
  }
  if (kind === "group") {
    const [g] = await sql`SELECT * FROM booking_groups WHERE id = ${id}` as any[]; if (!g) throw new ShopError("Group booking not found", 404);
    const [rooms, rest] = await Promise.all([sql`SELECT * FROM accommodation_bookings WHERE group_id = ${id} AND status <> 'cancelled'`, sql`SELECT total_amount - amount_paid - COALESCE(credited_amount, 0) AS due FROM facility_bookings WHERE group_id = ${id} AND status <> 'cancelled' UNION ALL SELECT (total - amount_paid - credited)::float8 FROM group_extras WHERE group_id = ${id} AND status <> 'cancelled'`]) as any[][];
    return { due: r2(rooms.reduce((t, b) => t + roomDues({ totalAmount: b.total_amount, amountPaid: b.amount_paid, creditedAmount: b.credited_amount, posCharges: b.pos_charges, guestExtras: b.guest_extras, guestPaid: b.guest_paid }).group, 0) + rest.reduce((t, x) => t + pos(n(x.due)), 0)), done: rooms.some((b) => b.status === "checked_out"), name: g.name as string };
  }
  const b: any = kind === "room" ? await storage.getAccommodationBooking(id) : await storage.getFacilityBooking(id);
  if (!b) throw new ShopError("Booking not found", 404);
  if (b.status === "cancelled") throw new ShopError("This booking is cancelled.", 409);
  if (b.groupId) throw new ShopError(`This is part of the group ${b.groupName}. Put the whole group on the account under Group bookings.`, 409);
  return { due: pos(b.totalAmount - b.amountPaid - (b.creditedAmount ?? 0)), done: b.status === "checked_out" || b.status === "completed", name: (b.guestName ?? b.clientName) as string };
}
const setStatus = (kind: LinkKind, id: number, from: string, to: string) => {
  const c = kind === "group" ? sql`group_id = ${id}` : sql`id = ${id}`, unpaid = to === "pending_payment" ? sql`AND COALESCE(amount_paid, 0) <= 0 AND overridden_by IS NULL` : sql``;
  return Promise.all([kind !== "hall" && sql`UPDATE accommodation_bookings SET status = ${to} WHERE ${c} AND status = ${from} ${unpaid}`, kind !== "room" && sql`UPDATE facility_bookings SET status = ${to} WHERE ${c} AND status = ${from} ${unpaid}`]);
};

async function statementPdf(c: Company, month: string) {
  const s = statementOf(c, month, hotelToday()), settings = await storage.getSettings(), stamp = await stampFor("company_statement"), num = (v: number) => (v ? r2(v).toLocaleString("en-KE", { maximumFractionDigits: 2 }) : "");
  const label = new Date(`${month}-15`).toLocaleDateString("en-GB", { month: "long", year: "numeric" }), pay: string[] = []; let head = "";
  for (const l of invoicePaymentLines(settings, c.number)) if (l.heading) { head = l.text; pay.push(`${head}: `); } else pay[pay.length - 1] += `${pay[pay.length - 1].endsWith(": ") ? "" : ", "}${l.label} ${l.text}`;
  const pdf = await sheetPdf({
    title: "STATEMENT", number: c.number, date: stampDate(s.to),
    facts: [["To", c.name], ["Period", `${day(s.from)} to ${day(s.to)}`], ["Contact", [c.contact, c.phone, c.email].filter(Boolean).join("\n")], ["Payment", c.days ? `Within ${c.days} day${c.days === 1 ? "" : "s"} of each charge` : "On the day of each charge"], ...(c.address ? [["Address", c.address] as [string, string]] : []), ...(c.kraPin ? [["KRA PIN", c.kraPin] as [string, string]] : [])],
    cols: [{ title: "Date", x: 58, w: 70, align: "left" }, { title: "Details", x: 130, w: 205, align: "left" }, { title: "Charges", x: 338, w: 62, align: "right" }, { title: "Payments", x: 404, w: 62, align: "right" }, { title: "Balance", x: 470, w: 67, align: "right" }],
    rows: [[day(s.from), "Balance brought forward", "", "", num(s.opening) || "0"], ...s.lines.map((l) => [day(l.date), l.what, num(l.charge), num(l.paid), num(l.balance) || "0"])],
    total: [s.closing < 0 ? "Paid ahead" : "Balance due", Math.abs(s.closing)],
    notes: [...(s.closing > 0.5 ? [s.overdue > 0.5 ? `Overdue: ${kes(s.overdue)}. Not yet due: ${kes(s.closing - s.overdue)}.` : "Nothing is overdue.", ...pay] : [])],
    ...(stamp ? { sign: [{ label: "Authorised signature" }, { label: "Name and date" }], stamp, stampDate: stampDate(Date.now()) } : { sign: [], stamp: null, stampDate: "" }),
  });
  return { pdf, s, label, name: `Statement-${c.number}-${month}.pdf` };
}
const month = (v: unknown) => { const m = String(v ?? ""); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new ShopError("Choose the month."); if (`${m}-01` > hotelToday()) throw new ShopError("That month has not started."); return m; };
const send = (res: any, x: { pdf: Buffer; name: string }) => { res.setHeader("Content-Type", "application/pdf"); res.setHeader("Content-Disposition", `inline; filename="${x.name}"`); res.send(x.pdf); };

/** The link in the WhatsApp message. It opens without signing in, so it is added before the sign-in check. */
export function registerCompanyLink(app: Express) {
  app.get("/api/public/companies/:id/statement", (req, _res, next) => (req.query.env === "test" ? runWithEnvironment("test", next) : next()), wrap(async (req, res) => {
    const [r] = await sql`SELECT id FROM companies WHERE id = ${idOf(req)} AND token = ${String(req.query.token ?? "")}` as any[];
    if (!r) throw new ShopError("Not found", 404);
    send(res, await statementPdf(await load(r.id), month(req.query.month)));
  }));
}
export function registerCompanyRoutes(app: Express, { checkRecordPayment }: { checkRecordPayment: Check }) {
  const A = requireModule("accommodation");
  const details = async (b: any, id = 0) => {
    const v = { name: str(b?.name, 160), contact: str(b?.contact, 120), phone: str(b?.phone, 30) || null, email: str(b?.email, 160) || null, kra_pin: str(b?.kraPin, 20).toUpperCase() || null, address: str(b?.address, 300) || null, credit_limit: r2(Number(b?.limit)), days: Number(b?.days), notes: str(b?.notes, 1000) || null, active: b?.active === false ? 0 : 1 };
    if (v.name.length < 2) throw new ShopError("Enter the company name.");
    if (v.contact.length < 2) throw new ShopError("Enter the contact person.");
    if (!v.phone && !v.email) throw new ShopError("Enter a phone number or an email address, so the statement can be sent.");
    if (v.phone && v.phone.replace(/\D/g, "").length < 9) throw new ShopError("Enter the full phone number.");
    if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) throw new ShopError("That email address doesn't look right.");
    if (b?.limit === "" || b?.limit == null || !(v.credit_limit >= 0) || v.credit_limit > 1e10) throw new ShopError("Enter the credit limit.");
    if (b?.days === "" || b?.days == null || !Number.isInteger(v.days) || v.days < 0 || v.days > 365) throw new ShopError("Enter the payment days, from 0 to 365.");
    const [same] = await sql`SELECT number FROM companies WHERE lower(name) = lower(${v.name}) AND id <> ${id}` as any[];
    if (same) throw new ShopError(`${v.name} is already on the list as ${same.number}.`, 409);
    return v;
  };
  app.get(P, A, wrap(async (_req, res) => { res.json(await loadCompanies()); }));
  app.get(`${P}/links`, A, wrap(async (_req, res) => { res.json(await sql`SELECT l.kind, l.source_id AS id, l.company_id AS "companyId", c.name FROM company_links l JOIN companies c ON c.id = l.company_id`); }));
  app.get(`${P}/choices`, A, wrap(async (_req, res) => { res.json((await loadCompanies()).filter((c) => c.active).map((c) => ({ id: c.id, name: c.name, left: c.left }))); }));
  app.post(P, A, wrap(async (req, res) => {
    const v = await details(req.body);
    const c = await sql.begin(async (tx: any) => { const number = await nextNumber(tx, "company"); const [r] = await tx`INSERT INTO companies ${tx({ ...v, number, token: randomBytes(16).toString("hex"), created_by: who(req), created_at: Date.now() })} RETURNING id`; return r; });
    res.status(201).json(await load(c.id));
  }));
  app.put(`${P}/:id`, A, wrap(async (req, res) => { const c = await load(idOf(req)); await sql`UPDATE companies SET ${sql(await details(req.body, c.id) as any)} WHERE id = ${c.id}`; res.json(await load(c.id)); }));
  app.delete(`${P}/:id`, A, wrap(async (req, res) => { const c = await load(idOf(req)); if (c.used) throw new ShopError(`${c.name} has charges or payments, so it can't be deleted. Switch off "Can be charged" instead.`, 409); await sql`DELETE FROM companies WHERE id = ${c.id}`; res.status(204).end(); }));

  app.put(`${P}/links/:kind/:id`, A, wrap(async (req, res) => {
    const kind = String(req.params.kind) as LinkKind, id = idOf(req), by = who(req), to = req.body?.companyId ? Number(req.body.companyId) : null;
    if (!LINK_KINDS.includes(kind)) throw new ShopError("Not found", 404);
    res.json(await oneAtATime(async () => {
      let t = await target(kind, id);
      const [old] = await sql`SELECT * FROM company_links WHERE kind = ${kind} AND source_id = ${id}` as any[];
      if (old?.company_id === to || (!old && !to)) return { ok: true };
      if (old) {
        const was = await load(old.company_id), ids = kind === "group" ? await sql`SELECT 'room' AS kind, id FROM accommodation_bookings WHERE group_id = ${id} UNION ALL SELECT 'hall', id FROM facility_bookings WHERE group_id = ${id} UNION ALL SELECT 'extra', id FROM group_extras WHERE group_id = ${id}` as any[] : [{ kind, id }];
        if (was.charges.some((c) => c.charge > c.due + 0.004 && ids.some((x) => x.kind === c.kind && x.id === c.id))) throw new ShopError(`${was.name} has already paid part of this, so it stays on its account.`, 409);
        if (!to && t.done && t.due > 0.5) throw new ShopError(`${kes(t.due)} is still owed and the ${kind === "bill" ? "bill is closed" : "guest has left"}. Choose another company, or record the payment first.`, 409);
      }
      if (!to) { await sql`DELETE FROM company_links WHERE kind = ${kind} AND source_id = ${id}`; await setStatus(kind, id, "confirmed", "pending_payment"); return { ok: true }; }
      const c = await load(to);
      if (!c.active) throw new ShopError(`${c.name} can't be charged at the moment. Its account is switched off.`, 409);
      if (kind === "bill") {
        const b = (await getCustomer(id))!;
        if (b.status === "open") {
          if (await hasPendingCustomerPayment(b)) throw new ShopError("The guest has paid this bill by M-Pesa and it is waiting in Online bookings & payments. Verify or reject that payment first.", 409);
          if (!(t.due > 0.5)) throw new ShopError("Nothing is owed on this bill.", 409);
        }
      } else if (!(t.due > 0.5)) throw new ShopError("Nothing is owed on this booking.", 409);
      if (t.due > c.left + 0.5) throw new ShopError(`This is ${kes(t.due)}, and ${c.name} has ${kes(c.left)} left of its ${kes(c.limit)} credit limit. Record a payment first, or have the limit raised.`, 409);
      if (kind === "bill") {
        const b = (await getCustomer(id))!;
        if (b.status === "open") await closeBill(b, `Charged to ${c.name} (${c.number})`, by);
      }
      await sql`INSERT INTO company_links (kind, source_id, company_id, linked_by, linked_at) VALUES (${kind}, ${id}, ${to}, ${by}, ${Date.now()}) ON CONFLICT (kind, source_id) DO UPDATE SET company_id = EXCLUDED.company_id, linked_by = EXCLUDED.linked_by, linked_at = EXCLUDED.linked_at`;
      if (kind !== "bill") await setStatus(kind, id, "pending_payment", "confirmed");
      return { ok: true, name: c.name, due: t.due, left: r2(c.left - t.due) };
    }));
  }));

  /** One payment, shared over what is owed, oldest first. */
  app.post(`${P}/:id/record-payment`, A, wrap(async (req, res) => {
    let lock: string | null = null;
    try {
      const { c, k, p } = await oneAtATime(async () => {
        const c = await load(idOf(req)), k = await checkRecordPayment(req.body, c.owed), by = who(req);
        if ("error" in k) throw new ShopError(k.error.replace("This booking is already fully paid", `${c.name} owes nothing`).replace("the guest", "the company"), k.status ?? 400);
        lock = k.lock;
        const p = await sql.begin(async (tx: any) => { const number = await nextNumber(tx, "company_payment"); const [r] = await tx`INSERT INTO company_payments (number, company_id, amount, extra, payment_method, payment_reference, parts_json, paid_on, created_by, created_at) VALUES (${number}, ${c.id}, ${k.amount}, ${k.excess}, ${k.method}, ${k.reference}, '[]', ${hotelToday()}, ${by}, ${Date.now()}) RETURNING *`; return r; });
        const parts: { kind: PartKind; id: number; amount: number }[] = [], from = { title: c.name, contact: c.contact, partOf: `${c.name}, payment ${p.number}` }; let left = k.amount;
        for (const x of c.charges) {
          const take = r2(Math.min(left, x.due)); if (!(take > 0)) continue;
          if (x.kind === "bill") await applyCustomerPayment((await getCustomer(x.id))!, { amount: take, method: k.method, reference: k.reference, by, partOf: from.partOf });
          else await payPart({ kind: x.kind, id: x.id }, take, { method: k.method, reference: k.reference, keepRef: false }, from);
          parts.push({ kind: x.kind, id: x.id, amount: take }); left = r2(left - take);
          await sql`UPDATE company_payments SET parts_json = ${JSON.stringify(parts)} WHERE id = ${p.id}`;
        }
        return { c, k, p };
      });
      const now = await load(c.id), parts = c.charges.map((x) => { const y = now.charges.find((z) => z.kind === x.kind && z.id === x.id); return { label: x.label, detail: x.detail, amount: r2(x.due - (y?.due ?? 0)) }; }).filter((x) => x.amount > 0.004);
      const doc = await issueDocument(storage, { docType: "receipt", category: "company_bill", sourceId: p.id, customDocNumber: p.number, recipientName: c.name, recipientEmail: c.email, issueDate: issued(), lineItems: parts, totalAmount: c.owed, amountPaid: k.amount, balance: now.owed, paymentAmount: k.amount, paymentMethod: k.method, paymentReference: k.reference, taxSplit: {} });
      if (k.excess) await holdDeposit({ guestName: c.name, phone: c.phone, email: c.email, source: "overpaid", sourceRef: c.number, about: `company account ${c.number}`, amount: k.excess, method: k.method, reference: k.reference, by: who(req) });
      res.json({ ok: true, amount: k.amount, balance: now.owed, _document: { id: doc.id, status: doc.status, errorMessage: doc.errorMessage, publicToken: doc.publicToken } });
    } finally { if (lock) inFlight.delete(lock); }
  }));

  app.get(`${P}/:id/statement`, A, wrap(async (req, res) => { send(res, await statementPdf(await load(idOf(req)), month(req.query.month))); }));
  app.post(`${P}/:id/statement/send`, A, wrap(async (req, res) => {
    const c = await load(idOf(req)), m = month(req.body?.month), settings = await storage.getSettings();
    if (req.body?.by === "email") {
      if (!c.email) throw new ShopError("This company has no email address. Add it first.");
      const x = await statementPdf(c, m), hotel = settings.hotelName || "The Chekata", esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const r = await sendTransactionalEmail({ settings, to: c.email, toName: c.contact, subject: `Statement for ${x.label} from ${hotel}`, attachment: { filename: x.name, content: x.pdf },
        html: `<div style="font-family:Arial,sans-serif;color:#2a2118;line-height:1.5;"><p>Dear ${esc(firstName(c.contact))},</p><p>Please find attached the statement of ${esc(c.name)} for ${x.label}.</p><p><strong>Balance due:</strong> ${kes(Math.max(0, x.s.closing))}${x.s.overdue > 0.5 ? `<br/><strong>Overdue:</strong> ${kes(x.s.overdue)}` : ""}</p><p>${esc(hotel)}</p></div>` });
      if (!r.ok) throw new ShopError(`The statement was not sent. ${r.error ?? ""}`.trim(), 409);
    } else if (req.body?.by !== "whatsapp") throw new ShopError("Choose email or WhatsApp.");
    await sql`UPDATE companies SET sent_month = ${m}, sent_at = ${Date.now()}, sent_by = ${who(req)} WHERE id = ${c.id}`;
    res.json({ ok: true });
  }));
}
