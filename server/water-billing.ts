// Metered water billing: customers with water meters, tariffs (bands + service charge + minimum),
// monthly readings, monthly bills (balance brought forward), payments with receipts, statements.
// Bills are invoices in the documents table (category "water_bill") so they email as PDFs, show in
// Invoices & Receipts, carry the water tax from Settings, and receipts post via Receipts to Finance.
import { drawReportEnd, nextPage, stampFor } from "./stamp";
import { holdPrices } from "./changes";
import { deniedMessage } from "@shared/access-map";
import { may } from "./access-store";
import type { Express, Request } from "express";
import { z } from "zod";
import PDFDocument from "pdfkit";
import crypto from "node:crypto";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { issueDocument, refreshInvoice, issueCreditNote } from "./documents";
import { sendSms } from "./sms";
import { sendTransactionalEmail } from "./email";
import { runWithEnvironment } from "./db-context";
import { normalizeRef, isRealRef, inFlight, findReferenceUse, duplicateRefMessage } from "./payment-refs";
import { parseMpesaMessage, recipientMatches, MPESA_CODE_RE } from "@shared/mpesa";
import { companyDisplayName, drawCompanyHeaderName, LOGO_EXISTS, LOGO_PATH } from "./pdf";
import { saveBase64Upload, UploadValidationError } from "./uploads";
import { readMeterPhoto, normSerial } from "./meter-vision";
import { calcWaterCharge, calcWaterChargeStep, consumptionOf, validateTariff, normalizeBands, monthLabel, type WaterBand } from "@shared/water-billing";
import { firstName } from "@shared/names";
import { moneyDate, moneyRoute, withFreeRef } from "./settlements";
import { oneAtATime } from "./guards";
import { ShopError } from "./shop";
import { officeAlert } from "./director";
import { recordWaterDeposit, depositShortfall } from "./water-deposits";
import { notifyModuleUsers } from "./director";
import { groupText, penaltyDays, penaltyGroups, spanText, type PenaltyDay } from "@shared/water-penalty";

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const ordinal = (d: number) => `${d}${d % 100 >= 11 && d % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][d % 10] ?? "th")}`;
const kes = (v: number) => `KES ${Math.round(v).toLocaleString("en-KE")}`;
/** Exact amount: shows cents only when there are any (KES 77.50, KES 50). */
const kesExact = (v: number) => `KES ${(Math.round(v * 100) / 100).toLocaleString("en-KE", { minimumFractionDigits: Number.isInteger(Math.round(v * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 })}`;
const TZ = 3 * 3600_000;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const addDays = (iso: string, d: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86400_000).toISOString().slice(0, 10);
/** "2026-10" → "2026-11-01": metered water bills are due on the 1st of the following month. */
const firstOfNextMonth = (month: string) => { const [y, m] = month.split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; };
const prettyDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const isMonth = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
const who = (req: Request) => (req as any).user?.fullName ?? (req as any).user?.username ?? "staff";
const fmtM3 = (v: number) => `${Math.round(v * 1000) / 1000} m³`;

function baseUrl(req: Request): string {
  if (process.env.PUBLIC_BASE_URL) return process.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  const proto = (req.headers["x-forwarded-proto"] as string)?.split(",")[0] || req.protocol || "https";
  return `${proto}://${req.get("host")}`;
}

// Photo scans waiting to be confirmed (token → what was read and for whom). In memory; tokens last 6 hours.
const scans = new Map<string, { kind: "water" | "electricity"; targetId: number; photoUrl: string; meterNumber: string | null; reading: number | null; verified: boolean | null; confidence: string; expires: number }>(); // verified null = photo attached without the AI reader
export class UserError extends Error { status = 400; }
setInterval(() => { const now = Date.now(); for (const [k, v] of Array.from(scans)) if (v.expires < now) scans.delete(k); }, 3600_000).unref?.();

// ---------- data access ----------
const tariffRow = (t: any) => ({ id: t.id, name: t.name, bands: normalizeBands(JSON.parse(t.bands_json || "[]")), serviceCharge: n(t.service_charge), minimumCharge: n(t.minimum_charge), active: Number(t.active), notes: t.notes ?? null });
async function getTariff(id: number) { const [t] = await sql`SELECT * FROM water_tariffs WHERE id = ${id}` as any[]; return t ? tariffRow(t) : null; }

async function customerBalances(): Promise<Map<number, { billed: number; paid: number; balance: number }>> {
  const b = await sql`SELECT customer_id, COALESCE(SUM(current_charges),0) AS billed FROM water_bills WHERE status <> 'cancelled' GROUP BY customer_id` as any[];
  const p = await sql`SELECT customer_id, COALESCE(SUM(amount),0) AS paid FROM water_bill_payments WHERE status = 'posted' GROUP BY customer_id` as any[];
  const out = new Map<number, { billed: number; paid: number; balance: number }>();
  for (const r of b) out.set(Number(r.customer_id), { billed: n(r.billed), paid: 0, balance: n(r.billed) });
  for (const r of p) { const x = out.get(Number(r.customer_id)) ?? { billed: 0, paid: 0, balance: 0 }; x.paid = n(r.paid); x.balance = r2(x.billed - x.paid); out.set(Number(r.customer_id), x); }
  return out;
}
async function balanceOf(customerId: number) { return (await customerBalances()).get(customerId)?.balance ?? 0; }

/** A customer's latest reading by date (meters can be read any time, more than once a month). */
async function latestReading(customerId: number, exceptId: number | null = null) {
  const [r] = await sql`SELECT r.*, b.status AS bill_status, b.bill_number FROM water_readings r LEFT JOIN water_bills b ON b.id = r.bill_id
    WHERE r.customer_id = ${customerId} AND (${exceptId}::int IS NULL OR r.id <> ${exceptId}) ORDER BY r.reading_date DESC, r.id DESC LIMIT 1` as any[];
  return r ?? null;
}
const editable = (r: any) => !!r && (!r.bill_id || r.bill_status === "cancelled");
/** Units and charges already billed to a customer in a month (earlier, non-cancelled bills). */
async function monthBilled(customerId: number, month: string, exceptBillId: number | null = null) {
  const [x] = await sql`SELECT COALESCE(SUM(consumption),0) AS used, COALESCE(SUM(current_charges),0) AS charged, COUNT(*)::int AS bills FROM water_bills
    WHERE customer_id = ${customerId} AND period_month = ${month} AND kind = 'water' AND status <> 'cancelled' AND (${exceptBillId}::int IS NULL OR id <> ${exceptBillId})` as any[];
  return { used: n(x.used), charged: n(x.charged), bills: Number(x.bills) };
}

function chargeLines(charge: any, bill: any) {
  const items = charge.lines.map((l: any) => ({ label: `Water: ${l.label.charAt(0).toLowerCase()}${l.label.slice(1)}`, detail: `${fmtM3(l.units)} × KES ${l.rate.toLocaleString("en-KE")}`, amount: l.amount }));
  if (!items.length) items.push({ label: "Water consumption", detail: fmtM3(0), amount: 0 });
  items[0].detail = `Meter ${bill.previous_reading} to ${bill.current_reading} (${fmtM3(n(bill.consumption))} used)${n(charge.monthUsedBefore) > 0 ? ` · continues from ${fmtM3(n(charge.monthUsedBefore))} already billed this month` : ""} · ${items[0].detail}`;
  if (charge.serviceCharge > 0) items.push({ label: "Monthly service charge", amount: charge.serviceCharge });
  if (charge.minimumTopUp > 0) items.push({ label: "Minimum charge adjustment", detail: `Minimum monthly bill`, amount: charge.minimumTopUp });
  if (charge.minimumTopUp < 0) items.push({ label: "Less minimum charge billed earlier this month", amount: charge.minimumTopUp });
  return items;
}

const daysOf = (bill: any): PenaltyDay[] => penaltyDays(JSON.parse(bill.charge_json || "{}"), { billDate: bill.bill_date, amount: n(bill.current_charges), createdAt: Number(bill.created_at) });
/** The penalty invoice as it stands today: the first charge, then the daily increases in as few lines as possible. */
function penaltyDocument(bill: any, customer: any) {
  const charge = JSON.parse(bill.charge_json), days = daysOf(bill);
  return {
    docType: "invoice" as const, category: "water_bill" as const, sourceId: Number(bill.id), customDocNumber: bill.bill_number,
    recipientName: customer.name, recipientEmail: customer.email || null, issueDate: prettyDate(bill.bill_date),
    lineItems: penaltyGroups(days).map((g) => ({ label: g.daily ? "Daily late payment penalty" : "Late payment penalty", detail: groupText(g, kesExact, prettyDate), amount: g.amount })),
    totalAmount: n(bill.current_charges), amountPaid: 0, balance: Math.max(0, n(bill.total_due)), broughtForward: n(bill.balance_brought_forward),
    notes: `Late payment penalty on water bill ${charge.forBillNumber}, due ${prettyDate(charge.forDueDate)}${days.length > 1 ? `, up to ${prettyDate(days.map((d) => d.day).sort()[days.length - 1])}` : ""} · Account ${customer.account_no}${customer.meter_number ? ` · Meter ${customer.meter_number}` : ""}. Please pay ${kesExact(Math.max(0, n(bill.total_due)))} now to clear your water account.`,
  };
}

async function issueBillDocument(bill: any, customer: any) {
  const charge = JSON.parse(bill.charge_json);
  if (bill.kind === "penalty") return issueDocument(storage, penaltyDocument(bill, customer));
  const [photo] = await sql`SELECT photo_url, photo_meter_verified, reading_date FROM water_readings WHERE id = ${bill.reading_id}` as any[];
  const bf = n(bill.balance_brought_forward);
  return issueDocument(storage, {
    docType: "invoice", category: "water_bill", sourceId: bill.id, customDocNumber: bill.bill_number,
    recipientName: customer.name, recipientEmail: customer.email || null, issueDate: prettyDate(bill.bill_date),
    lineItems: chargeLines(charge, bill), totalAmount: n(bill.current_charges), amountPaid: 0, balance: Math.max(0, n(bill.total_due)), broughtForward: bf,
    meterPhotoUrl: photo?.photo_url ?? null,
    meterPhotoCaption: photo?.photo_url ? `Meter ${customer.meter_number ?? ""} read ${prettyDate(photo.reading_date)}: ${bill.current_reading} m³${photo.photo_meter_verified === 0 ? " (meter number not readable in the photo)" : ""}.` : undefined,
    notes: [
      `Water bill for ${monthLabel(bill.period_month)}${photo?.reading_date ? ` (meter read ${prettyDate(photo.reading_date)})` : ""} · Account ${customer.account_no}${customer.meter_number ? ` · Meter ${customer.meter_number}` : ""}${customer.location ? ` · ${customer.location}` : ""}.`,
      `Please pay ${kesExact(Math.max(0, n(bill.total_due)))} by ${prettyDate(bill.due_date)}${Math.abs(bf) > 0.5 ? ` (this month's charges ${bf > 0 ? "plus arrears" : "less credit"} brought forward)` : ""}.`,
    ].filter(Boolean).join(" "),
  });
}

const penaltyDetail = (ch: any) => `${ch.daily ? "daily " : ""}${n(ch.percent)}% of ${kesExact(n(ch.base))} unpaid on bill ${ch.forBillNumber} (due ${prettyDate(ch.forDueDate)}${ch.daysLate ? `, ${ch.daysLate} days late` : ""})${ch.catchUp ? ` for ${prettyDate(ch.forDay)}, held while a payment was checked and then rejected` : ""}`;
const payText = (settings: any, customer: any) => settings.mpesaNumber
  ? settings.mpesaPaymentType === "paybill" ? ` Pay via M-Pesa Paybill ${settings.mpesaNumber}, Acc ${settings.mpesaAccountNumber || customer.account_no}.` : settings.mpesaPaymentType === "phone" ? ` Pay via M-Pesa to ${settings.mpesaNumber}.` : ` Pay via M-Pesa Till ${settings.mpesaNumber}.`
  : "";
function billSms(settings: any, bill: any, customer: any, pdfUrl: string | null) {
  const pay = payText(settings, customer);
  if (bill.kind === "penalty") {
    const ch = JSON.parse(bill.charge_json), days = daysOf(bill), last = days[days.length - 1];
    const due = `Total due ${kesExact(Math.max(0, n(bill.total_due)))}.${pay}${pdfUrl ? ` Invoice: ${pdfUrl}` : ""}`, account = `${settings.hotelName || "The Chekata"} water account ${customer.account_no}`;
    return days.length > 1 ? `Dear ${firstName(customer.name)}, the late payment penalty on bill ${ch.forBillNumber}, ${account}, is now ${kesExact(n(bill.current_charges))} (${kesExact(last.amount)} added for ${prettyDate(last.day)}). ${due}`
      : `Dear ${firstName(customer.name)}, a late payment penalty of ${kesExact(n(bill.current_charges))} (${penaltyDetail({ ...ch, ...last, forDay: last.day })}) has been added to your ${account}. ${due}`;
  }
  const bf = n(bill.balance_brought_forward);
  return `Dear ${firstName(customer.name)}, your ${settings.hotelName || "The Chekata"} water bill ${bill.bill_number} for ${monthLabel(bill.period_month)}${bill.reading_date ? ` (meter read ${prettyDate(bill.reading_date)})` : ""}: ${fmtM3(n(bill.consumption))}, ${kesExact(n(bill.current_charges))}.${Math.abs(bf) > 0.5 ? ` ${bf > 0 ? "Arrears" : "Credit"} ${kesExact(Math.abs(bf))}.` : ""} Total due ${kesExact(Math.max(0, n(bill.total_due)))} by ${prettyDate(bill.due_date)}.${pay}${pdfUrl ? ` Bill: ${pdfUrl}` : ""}`;
}

/** Applies payments oldest-bill-first and rewrites each bill's amount_paid/status. */
async function reallocate(customerId: number) {
  const bills = await sql`SELECT id, current_charges FROM water_bills WHERE customer_id = ${customerId} AND status <> 'cancelled' ORDER BY period_month, id` as any[];
  let pool = n((await sql`SELECT COALESCE(SUM(amount),0) AS paid FROM water_bill_payments WHERE customer_id = ${customerId} AND status = 'posted'` as any[])[0].paid);
  for (const b of bills) {
    const due = n(b.current_charges);
    const paid = r2(Math.min(due, Math.max(0, pool)));
    pool = r2(pool - paid);
    const status = paid >= due - 0.01 ? "paid" : paid > 0.01 ? "partially_paid" : "unpaid";
    await sql`UPDATE water_bills SET amount_paid = ${paid}, status = ${status} WHERE id = ${b.id}`;
  }
  await pumpResumeCheck(customerId);
}

/** Once a customer the pump operator was told to stop has cleared the balance, tell them they can pump again (once). */
async function pumpResumeCheck(customerId: number) {
  try {
    const [w] = await sql`SELECT 1 FROM water_disconnect_notices WHERE customer_id = ${customerId} AND pump_stop_at IS NOT NULL AND pump_resume_at IS NULL LIMIT 1` as any[];
    if (!w || (await balanceOf(customerId)) > 0.5) return;
    const done = await sql`UPDATE water_disconnect_notices SET pump_resume_at = ${Date.now()} WHERE customer_id = ${customerId} AND pump_stop_at IS NOT NULL AND pump_resume_at IS NULL RETURNING id` as any[];
    if (!done.length) return;
    const [c] = await sql`SELECT name, account_no FROM water_customers WHERE id = ${customerId}` as any[];
    await notifyModuleUsers("meter-readings", { category: "water", title: `You can pump water to ${c?.name ?? "this customer"} again`, body: `${c?.account_no ?? ""} has paid the overdue water bill.`, linkPath: "/meter-readings" });
  } catch (e) { console.error("[water] pump resume alert failed:", e); }
}

// ---------- payments ----------
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
/** What is left to pay after a payment: the water balance, plus any deposit the customer still has to replace.
 *  `toDeposit` is the part of the same payment about to be recorded as deposit. */
export async function afterPaymentText(customerId: number, balance: number, toDeposit = 0) {
  const deposit = r2(Math.max(0, (await depositShortfall(customerId)) - toDeposit));
  const water = balance > 0.5 ? `Water balance: ${kesExact(balance)}.` : balance < -0.5 ? `Credit on account: ${kesExact(-balance)}.` : "Your water bill is paid in full.";
  if (!(deposit > 0.5)) return water;
  const [x] = await sql`SELECT deposit_applied FROM water_disconnect_notices WHERE customer_id = ${customerId} ORDER BY id DESC LIMIT 1` as any[];
  const used = n(x?.deposit_applied);
  return `${water} Deposit to reinstate: ${kesExact(deposit)}${used > 0.5 ? ` (${kesExact(used)} of your deposit was used on your bill)` : ""}.${balance > 0.5 ? ` Total to pay: ${kesExact(r2(balance + deposit))}.` : ""}`;
}
/** When the money counts: the date and time on the customer's M-Pesa/bank message. Falls back to now when there is
 *  no message date, it is in the future, or it falls in a closed accounting period (closed months stay as they are). */
async function moneyTime(paidAt: unknown): Promise<number> {
  const now = Date.now(), at = Number(paidAt);
  if (!(at > 0) || at >= now) return now;
  const day = new Date(at + TZ).toISOString().slice(0, 10);
  const [closed] = await sql`SELECT 1 FROM accounting_periods WHERE status = 'closed' AND start_date <= ${day} AND end_date >= ${day} LIMIT 1` as any[];
  return closed ? now : at;
}
/** Posts a payment to a water account (oldest bill first), issues the receipt and texts the customer. */
export async function postWaterPayment(o: { customerId: number; amount: number; method: string; reference?: unknown; by: string; claimId?: number; allowAdvance?: boolean; toDeposit?: number; paidAt?: number | null }) {
  let lock: string | null = null;
  try {
    const id = o.customerId;
    const [c] = await sql`SELECT * FROM water_customers WHERE id = ${id}` as any[];
    if (!c) throw new HttpError(404, "Customer not found");
    const due = await balanceOf(id);
    const amount = r2(Number(o.amount));
    const method = String(o.method ?? "").trim();
    const reference = String(o.reference ?? "").trim().toUpperCase() || null;
    if (!o.allowAdvance && !(due > 0.004)) throw new HttpError(409, "This account has nothing to pay.");
    if (!(amount > 0)) throw new HttpError(400, "Enter the amount received.");
    if (!o.allowAdvance && amount > due + 0.5) throw new HttpError(400, `That is more than the balance of ${kesExact(due)}.`);
    if (!["cash", "mpesa", "card", "bank_transfer"].includes(method)) throw new HttpError(400, "Choose how the customer paid.");
    if (method === "mpesa" && !reference) throw new HttpError(400, "Enter the M-Pesa code.");
    if (reference) {
      const k = normalizeRef(reference);
      if (isRealRef(k)) {
        if (inFlight.has(k)) throw new HttpError(409, duplicateRefMessage(reference, "another payment being saved right now"));
        const used = await findReferenceUse(reference, o.claimId ? { table: "water_payment_claims", id: o.claimId } : {});
        if (used) throw new HttpError(409, duplicateRefMessage(reference, used));
        lock = k; inFlight.add(k);
      }
    }
    const open = await sql`SELECT id, bill_number, current_charges - amount_paid AS owing FROM water_bills WHERE customer_id = ${id} AND status IN ('unpaid','partially_paid') ORDER BY period_month, id` as any[];
    let left = amount; const alloc: { billId: number; billNumber: string; amount: number }[] = [];
    for (const b of open) { if (left <= 0.004) break; const a = r2(Math.min(left, n(b.owing))); if (a > 0) { alloc.push({ billId: b.id, billNumber: b.bill_number, amount: a }); left = r2(left - a); } }
    const advance = r2(left);
    const [lastBill] = alloc.length || open.length ? [] : await sql`SELECT id FROM water_bills WHERE customer_id = ${id} AND status <> 'cancelled' ORDER BY period_month DESC, id DESC LIMIT 1` as any[];
    const paidAt = await moneyTime(o.paidAt);
    const moneyDate = new Date(paidAt + TZ).toISOString().slice(0, 10);
    const messageDay = Number(o.paidAt) > 0 ? new Date(Number(o.paidAt) + TZ).toISOString().slice(0, 10) : null;
    const firstBill = alloc[0]?.billId ?? open[0]?.id ?? lastBill?.id ?? null;
    const [p] = await sql`INSERT INTO water_bill_payments (customer_id, bill_id, amount, payment_method, payment_reference, allocation_json, paid_at, recorded_by)
      VALUES (${id}, ${firstBill}, ${amount}, ${method}, ${reference}, ${JSON.stringify(alloc)}, ${paidAt}, ${o.by}) RETURNING *` as any[];
    await reallocate(id);
    const balance = r2(due - amount);
    const remaining = await afterPaymentText(id, balance, o.toDeposit);
    const doc = firstBill ? await issueDocument(storage, {
      docType: "receipt", category: "water_bill", sourceId: firstBill, customDocNumber: `${c.account_no}-P${p.id}`,
      recipientName: c.name, recipientEmail: c.email || null, issueDate: prettyDate(today()),
      lineItems: [...alloc.map((a) => ({ label: `Payment towards water bill ${a.billNumber}`, amount: a.amount })), ...(advance > 0.004 ? [{ label: "Advance payment (credit on account)", amount: advance }] : [])],
      totalAmount: Math.max(0, due), amountPaid: amount, balance: Math.max(0, balance), paymentAmount: amount, paymentMethod: method, paymentReference: reference,
      notes: `Account ${c.account_no}${c.meter_number ? ` · Meter ${c.meter_number}` : ""}. ${messageDay && messageDay < today() ? `Paid ${prettyDate(messageDay)}. ` : ""}${remaining}`,
      ...(moneyDate < today() ? { moneyDate } : {}),
    }).catch(() => null) : null;
    if (c.phone) {
      const settings = await storage.getSettings();
      void sendSms({ source: "Water payment", settings, to: c.phone, message: `Hi ${firstName(c.name)}, payment received for your water account ${c.account_no}: ${kesExact(amount)}${reference ? ` (${reference})` : ""}. ${remaining} Thank you.` }).catch(() => null);
    }
    return { ok: true, paymentId: Number(p.id), amount, balance, allocation: alloc, _document: doc ? { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } : null };
  } finally { if (lock) inFlight.delete(lock); }
}

// ---------- pasted M-Pesa messages (meter readers) checked by the office ----------
type ClaimCheck = { key: string; label: string; ok: boolean; block?: boolean; detail: string };
/** M-Pesa code, or a bank's own transaction reference when the alert has no M-Pesa code. */
function messageRef(text: string, p: ReturnType<typeof parseMpesaMessage>): string | null {
  if (p.code) return p.code;
  const m = text.toUpperCase().match(/\b(?:REF(?:ERENCE)?|TRANSACTION\s+(?:ID|REF(?:ERENCE)?)|TRN|TXN)(?:\s+(?:NUMBER|NO\.?|CODE))?\s*[:.#-]?\s*([A-Z0-9]{6,20})\b/) ?? text.toUpperCase().match(/\b(FT[A-Z0-9]{8,16})\b/);
  return m && /\d/.test(m[1]) && /[A-Z]/.test(m[1]) ? m[1] : null;
}
const isMpesaMessage = (text: string) => /M-?PESA/i.test(text) || /\bConfirmed\b/i.test(text);
/** Reads a pasted M-Pesa/bank SMS and checks that it looks genuine. Blocking failures stop the submission. */
export async function checkPaymentMessage(message: string, customer: any, excludeClaimId?: number) {
  const s = await storage.getSettings() as any;
  const p = parseMpesaMessage(message);
  const ref = messageRef(message, p);
  const viaMpesa = isMpesaMessage(message);
  const checks: ClaimCheck[] = [];
  const add = (key: string, label: string, ok: boolean, detail: string, block = false) => checks.push({ key, label, ok, block: !ok && block, detail });
  add("code", viaMpesa ? "M-Pesa code" : "Bank reference", !!ref && (!p.code || MPESA_CODE_RE.test(p.code)), ref ? `${ref}${viaMpesa ? "" : " (bank transfer)"}` : "No M-Pesa code or bank reference found in the message", true);
  add("amount", "Amount", p.amount != null && p.amount > 0, p.amount != null ? kesExact(p.amount) : "No amount found in the message", true);
  if (ref) {
    const used = await findReferenceUse(ref, excludeClaimId ? { table: "water_payment_claims", id: excludeClaimId } : {});
    add("unused", "Code not used before", !used, used ? `Already used on ${used}` : "Not used anywhere in the system", true);
  }
  const now = Date.now();
  const maxAgeH = Math.max(1, Number(s.mpesaMessageMaxAgeHours) || 24);
  if (p.paidAt == null) add("date", "Payment date", false, "No date and time found in the message");
  else if (p.paidAt - now > 2 * 3600_000) add("date", "Payment date", false, `${p.paidAtText} is in the future`, true);
  else add("date", "Payment date", now - p.paidAt <= maxAgeH * 3600_000, `${p.paidAtText}${now - p.paidAt > maxAgeH * 3600_000 ? ` (older than ${maxAgeH} hours)` : ""}`);
  // Paid to us: business name/number on the customer's message, or our account digits on a bank/paybill message.
  const banks = await sql`SELECT account_number FROM bank_accounts WHERE active = 1 AND account_number IS NOT NULL` as any[];
  const ours = [s.mpesaAccountNumber, s.invoiceBankAccountNumber, customer?.account_no, ...banks.map((b) => b.account_number)].map((x: any) => String(x ?? "").replace(/\D/g, "")).filter((x: string) => x.length >= 3);
  const acct = String(p.account ?? "").replace(/\D/g, "");
  const accountOk = !!acct && ours.some((o: string) => o.endsWith(acct.slice(-4)) || acct.endsWith(o.slice(-4)));
  const toUs = (p.direction === "received" && !acct) || recipientMatches(p, s.mpesaBusinessName || s.hotelName, s.mpesaNumber) || accountOk;
  add("recipient", "Paid to us", toUs, p.direction === "received" ? `Received by the business${p.counterpartyName ? ` from ${p.counterpartyName}` : ""}${p.account ? ` · account ${p.account}${accountOk ? "" : " (not one of our accounts)"}` : ""}` : `${p.recipient ?? "Recipient not found"}${p.account ? ` · account ${p.account}` : ""}`);
  if (customer) {
    const due = await balanceOf(Number(customer.id));
    if (p.amount != null) add("balance", "Within balance", p.amount <= due + 0.5, `Balance ${kesExact(due)}${p.amount > due + 0.5 ? ` — the message is ${kesExact(p.amount - due)} more` : ""}`);
  }
  return { parsed: { ...p, code: ref }, method: viaMpesa ? "mpesa" : "bank_transfer", checks, blocked: checks.filter((c) => c.block) };
}
async function pendingClaimCustomers(): Promise<Set<number>> {
  const rows = await sql`SELECT DISTINCT customer_id FROM water_payment_claims WHERE status IN ('pending', 'posting')` as any[];
  return new Set(rows.map((r) => Number(r.customer_id)));
}
const claimOut = (r: any) => ({ id: r.id, customerId: r.customer_id, customerName: r.name ?? null, accountNo: r.account_no ?? null, message: r.raw_message, reference: r.payment_reference, amount: n(r.amount),
  paidAt: r.paid_at === null ? null : Number(r.paid_at), payerName: r.payer_name, recipient: r.recipient, account: r.account, checks: JSON.parse(r.checks_json || "[]"), status: r.status,
  submittedBy: r.submitted_by, submittedAt: Number(r.submitted_at), reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at === null ? null : Number(r.reviewed_at), reviewNote: r.review_note, postedAmount: r.posted_amount === null ? null : n(r.posted_amount) });

/** Meter reader: submit a pasted message for a water customer. */
export async function submitWaterPaymentClaim(customerId: number, message: string, by: string, alert: { excludeUserId?: number; base?: string } = {}) {
  const text = String(message ?? "").trim().slice(0, 1500);
  if (!text) throw new HttpError(400, "Paste the M-Pesa or bank message.");
  const [c] = await sql`SELECT * FROM water_customers WHERE id = ${customerId}` as any[];
  if (!c) throw new HttpError(404, "Customer not found");
  const k = normalizeRef(messageRef(text, parseMpesaMessage(text)) ?? "");
  if (k && inFlight.has(k)) throw new HttpError(409, duplicateRefMessage(k, "another payment being saved right now"));
  if (k) inFlight.add(k);
  try {
    const r = await checkPaymentMessage(text, c);
    if (r.blocked.length) throw new HttpError(400, r.blocked.map((b) => `${b.label}: ${b.detail}`).join(". "));
    const p = r.parsed;
    const [row] = await sql`INSERT INTO water_payment_claims (customer_id, raw_message, payment_reference, amount, paid_at, payer_name, recipient, account, checks_json, status, submitted_by, submitted_at)
      VALUES (${customerId}, ${text}, ${p.code}, ${p.amount}, ${p.paidAt}, ${p.counterpartyName}, ${p.recipient}, ${p.account}, ${JSON.stringify(r.checks)}, 'pending', ${by}, ${Date.now()})
      ON CONFLICT (payment_reference) DO NOTHING RETURNING *` as any[];
    if (!row) throw new HttpError(409, duplicateRefMessage(p.code, "a water payment sent to the office for checking"));
    const warn = r.checks.filter((x) => !x.ok && x.key !== "balance").length; // over the balance is fine: the rest goes to deposit/advance
    const { officeAlert } = await import("./director");
    void officeAlert("water-sales", { category: "system", title: `Water payment to check: ${c.name} ${kesExact(n(p.amount))}`,
      body: `${p.code} pasted by ${by}${warn ? ` · ${warn} check${warn === 1 ? "" : "s"} need attention` : " · all checks passed"}`, linkPath: "/water-sales/metered",
      lines: [`Customer: ${c.name} (${c.account_no})`, `Amount: ${kesExact(n(p.amount))}`, `Reference: ${p.code}`, ...r.checks.filter((x) => !x.ok && x.key !== "balance").map((x) => `Check: ${x.label}: ${x.detail}`)] }, alert);
    return claimOut({ ...row, name: c.name, account_no: c.account_no });
  } finally { if (k) inFlight.delete(k); }
}
export async function listWaterPaymentClaims(o: { status?: string | null; submittedBy?: string | null; limit?: number }) {
  const rows = await sql`SELECT w.*, c.name, c.account_no FROM water_payment_claims w JOIN water_customers c ON c.id = w.customer_id
    WHERE (${o.status ?? null}::text IS NULL OR w.status = ${o.status ?? null}) AND (${o.submittedBy ?? null}::text IS NULL OR w.submitted_by = ${o.submittedBy ?? null})
    ORDER BY (w.status = 'pending') DESC, w.submitted_at DESC LIMIT ${o.limit ?? 100}` as any[];
  return rows.map(claimOut);
}

// ---------- statement ----------
async function statement(customerId: number) {
  const [c] = await sql`SELECT * FROM water_customers WHERE id = ${customerId}` as any[];
  if (!c) return null;
  const bills = await sql`SELECT b.*, r.reading_date FROM water_bills b LEFT JOIN water_readings r ON r.id = b.reading_id WHERE b.customer_id = ${customerId} AND b.status <> 'cancelled' ORDER BY b.bill_date, b.id` as any[];
  const pays = await sql`SELECT * FROM water_bill_payments WHERE customer_id = ${customerId} ORDER BY paid_at, id` as any[];
  const rows: { date: string; ref: string; description: string; charges: number; payments: number; balance: number; paymentId?: number; reversed?: boolean }[] = [];
  const dayOf = (ms: number) => new Date(ms + TZ).toISOString().slice(0, 10);
  const events: { t: number; date: string; ref: string; description: string; charges: number; payments: number; paymentId?: number; reversed?: boolean; penalty?: { days: PenaltyDay[]; on: string } }[] = [
    ...bills.filter((b) => b.kind === "penalty").flatMap((b) => { const ch = JSON.parse(b.charge_json); return daysOf(b).map((d) => ({ t: d.at || Number(b.created_at), date: d.on, ref: b.bill_number, description: `Late payment penalty · ${penaltyDetail({ ...ch, ...d, forDay: d.day })}`, charges: n(d.amount), payments: 0, penalty: { days: [d], on: String(ch.forBillNumber) } })); }),
    ...bills.filter((b) => b.kind !== "penalty").map((b) => ({ t: Number(b.created_at), date: b.bill_date, ref: b.bill_number, description: `Water bill ${monthLabel(b.period_month)}${b.reading_date ? ` (read ${prettyDate(b.reading_date)})` : ""} · ${fmtM3(n(b.consumption))}`, charges: n(b.current_charges), payments: 0 })),
    ...pays.map((p) => ({ t: Number(p.paid_at), date: dayOf(Number(p.paid_at)), ref: p.payment_reference || p.void_reference || `${c.account_no}-P${p.id}`, description: `${p.payment_method === "deposit" ? "Deposit applied" : `${n(p.amount) < 0 ? "Advance refunded" : "Payment"} · ${String(p.payment_method).replace("_", " ")}`}${p.status === "reversed" ? " (reversed)" : ""}`, charges: Math.max(0, -n(p.amount)), payments: Math.max(0, n(p.amount)), paymentId: Number(p.id), reversed: p.status === "reversed" })),
    // A reversed payment shows twice: the original payment, then the reversal adding the amount back.
    ...pays.filter((p) => p.status === "reversed").map((p) => ({ t: Number(p.reversed_at), date: dayOf(Number(p.reversed_at)), ref: `${c.account_no}-P${p.id}`, description: `Payment reversed${p.reverse_reason ? ` · ${p.reverse_reason}` : ""}`, charges: Math.max(0, n(p.amount)), payments: Math.max(0, -n(p.amount)) })),
  ].sort((a, b) => a.t - b.t);
  // Days added to the same penalty with nothing else in between show as one line, dated the last day added.
  const lines: typeof events = [];
  for (const e of events) {
    let i = lines.length - 1;
    if (e.penalty) while (i >= 0 && lines[i].penalty && lines[i].ref !== e.ref) i--;
    const x = e.penalty && i >= 0 && lines[i].penalty ? lines[i] : null;
    if (!x) { lines.push({ ...e }); continue; }
    const days = [...x.penalty!.days, ...e.penalty!.days];
    Object.assign(x, { date: e.date, charges: r2(x.charges + e.charges), penalty: { ...x.penalty!, days }, description: `Late payment penalty on bill ${x.penalty!.on} · ${spanText(days, prettyDate)}` });
  }
  let bal = 0;
  for (const e of lines) { bal = r2(bal + e.charges - e.payments); rows.push({ date: e.date, ref: e.ref, description: e.description, charges: e.charges, payments: e.payments, balance: bal, paymentId: e.paymentId, reversed: e.reversed }); }
  const kept = pays.filter((p) => p.status !== "reversed");
  return { customer: c, rows, balance: bal, totalBilled: r2(bills.reduce((t, b) => t + n(b.current_charges), 0)), totalPaid: r2(kept.reduce((t, p) => t + n(p.amount), 0)) };
}

async function statementPdf(st: NonNullable<Awaited<ReturnType<typeof statement>>>): Promise<Buffer> {
  const settings = await storage.getSettings();
  const doc = new PDFDocument({ size: "A4", margin: 48 });
  const chunks: Buffer[] = [];
  doc.on("data", (c) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  const dark = "#2A2118", muted = "#6B6157", brand = "#B5502F";
  if (LOGO_EXISTS) { try { doc.image(LOGO_PATH, 48, 44, { width: 46 }); } catch { /* logo optional */ } }
  drawCompanyHeaderName(doc, companyDisplayName(settings), LOGO_EXISTS ? 104 : 48, 50, LOGO_EXISTS ? 266 : 322, dark);
  doc.font("Helvetica").fontSize(9).fillColor(muted).text([settings.hotelPhone, settings.hotelEmail].filter(Boolean).join(" · "), LOGO_EXISTS ? 104 : 48, 76, { width: 266 });
  doc.font("Helvetica-Bold").fontSize(14).fillColor(brand).text("WATER STATEMENT", 380, 52, { width: 167, align: "right" });
  doc.font("Helvetica").fontSize(9).fillColor(muted).text(`Issued ${prettyDate(today())}`, 380, 72, { width: 167, align: "right" });
  const c = st.customer;
  let y = 116;
  doc.font("Helvetica-Bold").fontSize(11).fillColor(dark).text(c.name, 48, y);
  doc.font("Helvetica").fontSize(9).fillColor(muted).text([`Account ${c.account_no}`, c.meter_number ? `Meter ${c.meter_number}` : "", c.location || "", c.phone || ""].filter(Boolean).join(" · "), 48, y + 16, { width: 499 });
  y += 44;
  const cols = [{ x: 48, w: 62, h: "Date" }, { x: 112, w: 78, h: "Reference" }, { x: 192, w: 170, h: "Description" }, { x: 364, w: 60, h: "Charges", r: true }, { x: 426, w: 60, h: "Payments", r: true }, { x: 488, w: 59, h: "Balance", r: true }];
  const header = () => {
    doc.rect(48, y, 499, 20).fill(dark);
    doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#FFFFFF");
    for (const col of cols) doc.text(col.h, col.x + 3, y + 6, { width: col.w - 6, align: col.r ? "right" : "left" });
    y += 22;
  };
  header();
  doc.font("Helvetica").fontSize(8.5);
  const num = (v: number) => (Math.abs(v) < 0.005 ? "" : Math.round(v).toLocaleString("en-KE"));
  for (const r of st.rows) {
    const h = Math.max(16, doc.heightOfString(r.description, { width: 164 }) + 6);
    if (y + h > 770) { doc.addPage(); y = 48; header(); doc.font("Helvetica").fontSize(8.5); }
    doc.fillColor(dark);
    doc.text(prettyDate(r.date), 51, y + 3, { width: 56 });
    doc.text(r.ref, 115, y + 3, { width: 72 });
    doc.text(r.description, 195, y + 3, { width: 164 });
    doc.text(num(r.charges), 367, y + 3, { width: 54, align: "right" });
    doc.text(num(r.payments), 429, y + 3, { width: 54, align: "right" });
    doc.text(Math.round(r.balance).toLocaleString("en-KE"), 491, y + 3, { width: 53, align: "right" });
    y += h;
    doc.moveTo(48, y).lineTo(547, y).strokeColor("#E4DED4").lineWidth(0.5).stroke();
  }
  if (!st.rows.length) { doc.fillColor(muted).text("No bills or payments yet.", 51, y + 4); y += 20; }
  y += 10;
  if (y > 720) { doc.addPage(); y = 48; }
  doc.font("Helvetica").fontSize(9.5).fillColor(dark);
  doc.text(`Total billed: ${kesExact(st.totalBilled)}`, 300, y, { width: 247, align: "right" });
  doc.text(`Total paid: ${kesExact(st.totalPaid)}`, 300, y + 15, { width: 247, align: "right" });
  doc.font("Helvetica-Bold").fontSize(11).fillColor(st.balance > 0.5 ? brand : dark)
    .text(st.balance >= -0.5 ? `Balance due: ${kesExact(Math.max(0, st.balance))}` : `In credit: ${kesExact(-st.balance)}`, 300, y + 32, { width: 247, align: "right" });
  doc.font("Helvetica").fontSize(8).fillColor(muted).text("All amounts in Kenya Shillings (KES), tax inclusive.", 48, y + 36, { width: 240 });
  drawReportEnd(doc, y + 50, await stampFor("water_statement"), () => nextPage(doc, `Water statement, ${c.name}`));
  doc.end();
  return done;
}

// ---------- Excel ----------
async function excelReport(fromMonth: string, toMonth: string, hotelName: string): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook(); wb.creator = hotelName;
  const money = "#,##0.00";
  const head = (ws: any, cols: any[]) => {
    ws.columns = cols;
    const r = ws.getRow(1); r.font = { bold: true, color: { argb: "FFFFFFFF" } }; r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2A2118" } };
    ws.views = [{ state: "frozen", ySplit: 1 }]; ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  };
  const bills = await sql`SELECT b.*, c.account_no, c.name, c.meter_number, c.location, c.phone, r.photo_url, r.photo_reading, r.photo_meter_verified, r.reading_date FROM water_bills b JOIN water_customers c ON c.id = b.customer_id LEFT JOIN water_readings r ON r.id = b.reading_id
    WHERE b.period_month BETWEEN ${fromMonth} AND ${toMonth} ORDER BY b.period_month, c.account_no, r.reading_date, b.id` as any[];
  const ws = wb.addWorksheet("Bills");
  head(ws, [
    { header: "Month", key: "month", width: 10 }, { header: "Bill no.", key: "bill", width: 12 }, { header: "Type", key: "type", width: 14 }, { header: "Date read", key: "read", width: 11 }, { header: "Account", key: "acc", width: 10 }, { header: "Customer", key: "name", width: 26 },
    { header: "Meter", key: "meter", width: 12 }, { header: "Location", key: "loc", width: 18 }, { header: "Tariff", key: "tariff", width: 14 },
    { header: "Previous", key: "prev", width: 10 }, { header: "Current", key: "cur", width: 10 }, { header: "Used (m³)", key: "used", width: 10 },
    { header: "Water (KES)", key: "water", width: 13, style: { numFmt: money } }, { header: "Service (KES)", key: "service", width: 13, style: { numFmt: money } },
    { header: "Min. adj. (KES)", key: "min", width: 13, style: { numFmt: money } }, { header: "Current charges (KES)", key: "charges", width: 16, style: { numFmt: money } },
    { header: "Brought forward (KES)", key: "bf", width: 16, style: { numFmt: money } }, { header: "Total due (KES)", key: "due", width: 14, style: { numFmt: money } },
    { header: "Paid on this bill (KES)", key: "paid", width: 16, style: { numFmt: money } }, { header: "Bill balance (KES)", key: "bal", width: 14, style: { numFmt: money } },
    { header: "Reading source", key: "src", width: 22 }, { header: "Bill date", key: "date", width: 11 }, { header: "Due date", key: "duedate", width: 11 }, { header: "Status", key: "status", width: 13 },
  ]);
  for (const b of bills) {
    const ch = JSON.parse(b.charge_json);
    const cancelled = b.status === "cancelled";
    const pen = b.kind === "penalty";
    ws.addRow({ month: b.period_month, bill: b.bill_number, type: pen ? `Penalty (${ch.forBillNumber})` : "Water", read: b.reading_date ?? "", acc: b.account_no, name: b.name, meter: b.meter_number, loc: b.location, tariff: b.tariff_name,
      prev: n(b.previous_reading), cur: n(b.current_reading), used: n(b.consumption), water: n(ch.consumptionAmount), service: n(ch.serviceCharge), min: n(ch.minimumTopUp),
      charges: n(b.current_charges), bf: n(b.balance_brought_forward), due: n(b.total_due), paid: n(b.amount_paid), bal: cancelled ? 0 : r2(n(b.current_charges) - n(b.amount_paid)),
      src: pen ? `Added ${spanText(daysOf(b), prettyDate)}` : !b.photo_url ? "Typed" : `Photo${b.photo_meter_verified === 0 ? ", meter no. not verified" : ""}${b.photo_reading !== null && Math.abs(n(b.photo_reading) - n(b.current_reading)) > 0.0005 ? `, edited (photo ${n(b.photo_reading)})` : ""}`,
      date: b.bill_date, duedate: b.due_date, status: cancelled ? `cancelled: ${b.cancel_reason ?? ""}` : String(b.status).replace("_", " ") });
  }
  const live = bills.filter((b) => b.status !== "cancelled");
  const tot = ws.addRow({ name: "Total (excluding cancelled)", used: live.reduce((t, b) => t + n(b.consumption), 0), charges: live.reduce((t, b) => t + n(b.current_charges), 0), paid: live.reduce((t, b) => t + n(b.amount_paid), 0), bal: live.reduce((t, b) => t + n(b.current_charges) - n(b.amount_paid), 0) });
  tot.font = { bold: true };

  const fromMs = Date.parse(`${fromMonth}-01T00:00:00+03:00`);
  const [ty, tm] = toMonth.split("-").map(Number);
  const toMs = Date.parse(`${tm === 12 ? ty + 1 : ty}-${String(tm === 12 ? 1 : tm + 1).padStart(2, "0")}-01T00:00:00+03:00`);
  const pays = await sql`SELECT p.*, c.account_no, c.name FROM water_bill_payments p JOIN water_customers c ON c.id = p.customer_id WHERE p.paid_at >= ${fromMs} AND p.paid_at < ${toMs} ORDER BY p.paid_at` as any[];
  const wp = wb.addWorksheet("Payments");
  head(wp, [{ header: "Date", key: "date", width: 12 }, { header: "Account", key: "acc", width: 10 }, { header: "Customer", key: "name", width: 26 }, { header: "Method", key: "method", width: 14 }, { header: "Reference", key: "ref", width: 16 }, { header: "Amount (KES)", key: "amt", width: 14, style: { numFmt: money } }, { header: "Recorded by", key: "by", width: 18 }, { header: "Status", key: "status", width: 12 }, { header: "Reversed by", key: "rby", width: 18 }, { header: "Reversed on", key: "ron", width: 12 }, { header: "Reversal reason", key: "rwhy", width: 30 }]);
  for (const p of pays) wp.addRow({ date: new Date(Number(p.paid_at) + TZ).toISOString().slice(0, 10), acc: p.account_no, name: p.name, method: String(p.payment_method).replace("_", " "), ref: p.payment_reference || p.void_reference, amt: n(p.amount), by: p.recorded_by,
    status: p.status === "reversed" ? "Reversed" : "Posted", rby: p.reversed_by ?? "", ron: p.reversed_at ? new Date(Number(p.reversed_at) + TZ).toISOString().slice(0, 10) : "", rwhy: p.reverse_reason ?? "" });
  wp.addRow({ name: "Total (excluding reversed)", amt: pays.filter((p) => p.status !== "reversed").reduce((t, p) => t + n(p.amount), 0) }).font = { bold: true };

  const customers = await sql`SELECT c.*, t.name AS tariff FROM water_customers c LEFT JOIN water_tariffs t ON t.id = c.tariff_id ORDER BY c.account_no` as any[];
  const bal = await customerBalances();
  const now = today();
  const open = await sql`SELECT customer_id, due_date, current_charges - amount_paid AS owing FROM water_bills WHERE status IN ('unpaid','partially_paid')` as any[];
  const wa = wb.addWorksheet("Arrears");
  head(wa, [{ header: "Account", key: "acc", width: 10 }, { header: "Customer", key: "name", width: 26 }, { header: "Phone", key: "phone", width: 14 }, { header: "Meter", key: "meter", width: 12 }, { header: "Tariff", key: "tariff", width: 14 }, { header: "Status", key: "status", width: 12 },
    { header: "Not yet due (KES)", key: "current", width: 15, style: { numFmt: money } }, { header: "Overdue 1–30 days", key: "d30", width: 15, style: { numFmt: money } }, { header: "Overdue 31–60", key: "d60", width: 14, style: { numFmt: money } }, { header: "Overdue 60+", key: "d90", width: 14, style: { numFmt: money } }, { header: "Total balance (KES)", key: "bal", width: 16, style: { numFmt: money } }]);
  for (const c of customers) {
    const age = { current: 0, d30: 0, d60: 0, d90: 0 };
    for (const o of open.filter((x) => Number(x.customer_id) === Number(c.id))) {
      const days = Math.floor((Date.parse(`${now}T00:00:00Z`) - Date.parse(`${o.due_date}T00:00:00Z`)) / 86400_000);
      const k = days <= 0 ? "current" : days <= 30 ? "d30" : days <= 60 ? "d60" : "d90"; age[k] += n(o.owing);
    }
    wa.addRow({ acc: c.account_no, name: c.name, phone: c.phone, meter: c.meter_number, tariff: c.tariff, status: c.status, ...age, bal: bal.get(Number(c.id))?.balance ?? 0 });
  }
  wa.addRow({ name: "Total", bal: Array.from(bal.values()).reduce((t, b) => t + b.balance, 0) }).font = { bold: true };

  const wc = wb.addWorksheet("Customers");
  head(wc, [{ header: "Account", key: "acc", width: 10 }, { header: "Customer", key: "name", width: 26 }, { header: "Phone", key: "phone", width: 14 }, { header: "Email", key: "email", width: 24 }, { header: "Location / plot", key: "loc", width: 20 }, { header: "Meter no.", key: "meter", width: 12 }, { header: "Tariff", key: "tariff", width: 14 }, { header: "Opening reading", key: "open", width: 14 }, { header: "Connected", key: "conn", width: 12 }, { header: "Status", key: "status", width: 12 }, { header: "Deposit (KES)", key: "dep", width: 13, style: { numFmt: money } }, { header: "Deposit ref.", key: "depref", width: 14 }]);
  for (const c of customers) wc.addRow({ acc: c.account_no, name: c.name, phone: c.phone, email: c.email, loc: c.location, meter: c.meter_number, tariff: c.tariff, open: n(c.opening_reading), conn: c.connection_date, status: c.status, dep: n(c.deposit_amount), depref: c.deposit_reference });

  const tariffs = await sql`SELECT * FROM water_tariffs ORDER BY name` as any[];
  const wt = wb.addWorksheet("Tariffs");
  head(wt, [{ header: "Tariff", key: "name", width: 18 }, { header: "Bands", key: "bands", width: 50 }, { header: "Service charge (KES)", key: "svc", width: 16 }, { header: "Minimum bill (KES)", key: "min", width: 16 }, { header: "Active", key: "active", width: 8 }]);
  for (const t of tariffs) {
    const bands = normalizeBands(JSON.parse(t.bands_json || "[]"));
    let from = 0;
    const text = bands.map((b) => { const s = b.upTo === null ? `above ${from} m³ @ ${b.rate}` : `${from}–${b.upTo} m³ @ ${b.rate}`; from = b.upTo ?? from; return s; }).join("; ");
    wt.addRow({ name: t.name, bands: text, svc: n(t.service_charge), min: n(t.minimum_charge), active: Number(t.active) ? "Yes" : "No" });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// ---------- routes ----------
const tariffSchema = z.object({
  name: z.string().trim().min(1), bands: z.array(z.object({ upTo: z.number().positive().nullable(), rate: z.number().min(0) })).min(1),
  serviceCharge: z.number().min(0).default(0), minimumCharge: z.number().min(0).default(0), active: z.number().int().min(0).max(1).default(1), notes: z.string().nullable().optional(),
});
const customerSchema = z.object({
  name: z.string().trim().min(1, "Enter the customer's name"), phone: z.string().trim().nullable().optional(), email: z.string().trim().email("Enter a valid email").or(z.literal("")).nullable().optional(),
  location: z.string().trim().nullable().optional(), meterNumber: z.string().trim().nullable().optional(), tariffId: z.number().int().positive("Choose a tariff"),
  openingReading: z.number().min(0).default(0), connectionDate: z.string().nullable().optional(), status: z.enum(["active", "disconnected"]).default("active"),
  depositAmount: z.number().min(0).default(0), depositReference: z.string().trim().nullable().optional(), depositDate: z.string().nullable().optional(), notes: z.string().nullable().optional(),
});

const readingOut = (r: any) => ({ id: r.id, currentReading: n(r.current_reading), previousReading: n(r.previous_reading), meterReplaced: !!r.meter_replaced, oldMeterFinal: r.old_meter_final === null ? null : n(r.old_meter_final), newMeterStart: r.new_meter_start === null ? null : n(r.new_meter_start), consumption: n(r.consumption), readingDate: r.reading_date, billId: r.bill_id, billNumber: r.bill_number ?? null, billStatus: r.bill_status ?? null, billAmount: r.bill_amount === null || r.bill_amount === undefined ? null : n(r.bill_amount), savedAt: Number(r.updated_at ?? r.created_at),
  photoUrl: r.photo_url ?? null, photoMeterNumber: r.photo_meter_number ?? null, photoReading: r.photo_reading === null ? null : n(r.photo_reading), photoMeterVerified: r.photo_meter_verified === null ? null : Number(r.photo_meter_verified), photoConfidence: r.photo_confidence ?? null });

/** One row per customer for a month. `reading` is the reading that can still be corrected (the customer's latest,
 *  not yet billed); otherwise null and the row takes a new reading. `history` lists the month's readings. */
export async function waterReadingRows(month: string) {
    const customers = await sql`SELECT c.*, t.name AS tariff_name, t.bands_json, t.service_charge, t.minimum_charge FROM water_customers c LEFT JOIN water_tariffs t ON t.id = c.tariff_id
      WHERE c.status = 'active' OR EXISTS (SELECT 1 FROM water_readings r WHERE r.customer_id = c.id AND r.period_month = ${month}) ORDER BY c.location NULLS LAST, c.name` as any[];
    const readings = await sql`SELECT r.*, b.bill_number, b.status AS bill_status, b.current_charges AS bill_amount FROM water_readings r LEFT JOIN water_bills b ON b.id = r.bill_id WHERE r.period_month = ${month} ORDER BY r.reading_date, r.id` as any[];
    const out = [];
    for (const c of customers) {
      const mine = readings.filter((x) => Number(x.customer_id) === Number(c.id));
      const last = await latestReading(Number(c.id));
      const laterMonth = last && last.period_month > month ? last.period_month : null;
      const r = last && !laterMonth && last.period_month === month && editable(last) ? mine.find((x) => Number(x.id) === Number(last.id)) ?? null : null;
      const before = last && !r ? (laterMonth ? null : last) : r ? await latestReading(Number(c.id), Number(r.id)) : null;
      const shown = laterMonth ? mine[mine.length - 1] : null; // locked month: show where the month ended
      const prev = r ? n(r.previous_reading) : shown ? n(shown.current_reading) : before ? n(before.current_reading) : n(c.opening_reading);
      const mb = await monthBilled(Number(c.id), month, r?.bill_id ? Number(r.bill_id) : null);
      out.push({ customerId: c.id, accountNo: c.account_no, name: c.name, location: c.location, meterNumber: c.meter_number, status: c.status,
        tariff: { name: c.tariff_name, bands: normalizeBands(JSON.parse(c.bands_json || "[]")), serviceCharge: n(c.service_charge), minimumCharge: n(c.minimum_charge) },
        previousReading: prev, lastReadingDate: (r ? before?.reading_date : last?.reading_date) ?? null,
        reading: r ? readingOut(r) : null,
        history: mine.filter((x) => !r || Number(x.id) !== Number(r.id)).map(readingOut),
        monthBilled: mb,
        laterMonth });
    }
    return out;
}

export async function saveWaterReadings(input: unknown, by: string) {
      const body = z.object({ month: z.string(), readings: z.array(z.object({
        customerId: z.number().int(), currentReading: z.number().min(0), readingDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        meterReplaced: z.boolean().optional(), oldMeterFinal: z.number().min(0).nullable().optional(), newMeterStart: z.number().min(0).nullable().optional(),
        photoToken: z.string().nullable().optional(),
      })) }).parse(input);
      if (!isMonth(body.month)) throw new UserError("Choose a month.");
      const errors: { customerId: number; error: string }[] = []; let saved = 0;
      for (const r of body.readings) {
        const [c] = await sql`SELECT * FROM water_customers WHERE id = ${r.customerId}` as any[];
        if (!c) { errors.push({ customerId: r.customerId, error: "Customer not found" }); continue; }
        if (r.readingDate.slice(0, 7) !== body.month) { errors.push({ customerId: c.id, error: `${c.name}: the date read (${prettyDate(r.readingDate)}) is not in ${monthLabel(body.month)}.` }); continue; }
        if (r.readingDate > today()) { errors.push({ customerId: c.id, error: `${c.name}: the date read can't be in the future.` }); continue; }
        // The latest reading is corrected while it is not billed yet; once billed, a new reading is added.
        const last = await latestReading(Number(c.id));
        if (last && last.period_month > body.month) { errors.push({ customerId: c.id, error: `${c.name}: a reading for ${monthLabel(last.period_month)} already exists — readings must be entered in order.` }); continue; }
        const existing = last && last.period_month === body.month && editable(last) ? last : null;
        const prior = existing ? await latestReading(Number(c.id), Number(existing.id)) : last;
        if (prior && r.readingDate < prior.reading_date) { errors.push({ customerId: c.id, error: `${c.name}: the date read can't be before the last reading (${prettyDate(prior.reading_date)}).` }); continue; }
        const prev = prior ? n(prior.current_reading) : n(c.opening_reading);
        const replaced = r.meterReplaced ? { oldFinal: n(r.oldMeterFinal), newStart: n(r.newMeterStart) } : null;
        if (replaced) {
          if (replaced.oldFinal < prev) { errors.push({ customerId: c.id, error: `${c.name}: the old meter's final reading can't be below the previous reading (${prev}).` }); continue; }
          if (r.currentReading < replaced.newStart) { errors.push({ customerId: c.id, error: `${c.name}: the new meter's reading can't be below its start reading.` }); continue; }
        } else if (r.currentReading < prev) { errors.push({ customerId: c.id, error: `${c.name}: ${r.currentReading} is lower than the last reading (${prev}). If the meter was replaced or reset, tick "Meter replaced".` }); continue; }
        const used = consumptionOf(prev, r.currentReading, replaced);
        // A photo scan is attached via the one-time token the scan returned — only for the customer it was matched to.
        let photo: any = null;
        if (r.photoToken) {
          const scan = scans.get(r.photoToken);
          if (!scan || scan.kind !== "water" || scan.targetId !== Number(c.id) || scan.expires < Date.now()) { errors.push({ customerId: c.id, error: `${c.name}: the meter photo has expired or belongs to another customer — scan it again or save without it.` }); continue; }
          photo = scan; scans.delete(r.photoToken);
        }
        const keepPhoto = !r.photoToken && existing ? true : false;
        if (existing) {
          await sql`UPDATE water_readings SET previous_reading = ${prev}, current_reading = ${r.currentReading}, meter_replaced = ${replaced ? 1 : 0}, old_meter_final = ${replaced?.oldFinal ?? null},
            new_meter_start = ${replaced?.newStart ?? null}, consumption = ${used}, reading_date = ${r.readingDate}, period_month = ${body.month}, bill_id = NULL, recorded_by = ${by}, updated_at = ${Date.now()} WHERE id = ${existing.id}`;
          if (photo) await sql`UPDATE water_readings SET photo_url = ${photo.photoUrl}, photo_meter_number = ${photo.meterNumber}, photo_reading = ${photo.reading}, photo_meter_verified = ${photo.verified === null ? null : photo.verified ? 1 : 0}, photo_confidence = ${photo.confidence} WHERE id = ${existing.id}`;
          else if (!keepPhoto) await sql`UPDATE water_readings SET photo_url = NULL, photo_meter_number = NULL, photo_reading = NULL, photo_meter_verified = NULL, photo_confidence = NULL WHERE id = ${existing.id}`;
        } else {
          await sql`INSERT INTO water_readings (customer_id, period_month, previous_reading, current_reading, meter_replaced, old_meter_final, new_meter_start, consumption, reading_date, recorded_by, created_at, updated_at,
              photo_url, photo_meter_number, photo_reading, photo_meter_verified, photo_confidence)
            VALUES (${c.id}, ${body.month}, ${prev}, ${r.currentReading}, ${replaced ? 1 : 0}, ${replaced?.oldFinal ?? null}, ${replaced?.newStart ?? null}, ${used}, ${r.readingDate}, ${by}, ${Date.now()}, ${Date.now()},
              ${photo?.photoUrl ?? null}, ${photo?.meterNumber ?? null}, ${photo?.reading ?? null}, ${photo && photo.verified !== null ? (photo.verified ? 1 : 0) : null}, ${photo?.confidence ?? null})`;
        }
        saved++;
      }
      return { saved, errors };
}

type ScanTarget = { id: number; name: string; ref: string; meterNumber: string | null; active: boolean };
async function scanTargets(kind: "water" | "electricity"): Promise<ScanTarget[]> {
  if (kind === "water") {
    const rows = await sql`SELECT id, name, account_no, meter_number, status FROM water_customers WHERE meter_number IS NOT NULL` as any[];
    return rows.map((c) => ({ id: Number(c.id), name: c.name, ref: c.account_no, meterNumber: c.meter_number, active: c.status === "active" }));
  }
  const rows = await sql`SELECT l.id, l.meter_number, l.status, t.name, s.shop_number FROM tenancy_leases l JOIN tenants t ON t.id = l.tenant_id LEFT JOIN shops s ON s.id = l.shop_id WHERE l.meter_number IS NOT NULL` as any[];
  return rows.map((l) => ({ id: Number(l.id), name: l.name, ref: `Shop ${l.shop_number ?? l.id}`, meterNumber: l.meter_number, active: l.status === "active" }));
}

/** Photo of a meter → AI reads meter number + reading → matched to the registered meter (water customer or
 *  tenant lease). Only the photo is stored; staff confirm, and saving attaches it via the returned token. */
export async function scanMeterPhoto(opts: { kind: "water" | "electricity"; imageBase64: string; mimeType: "image/jpeg" | "image/png"; targetId: number | null }) {
  const settings = await storage.getSettings() as any;
  const visionReady = !!(settings.meterVisionProvider && settings.meterVisionApiKey);
  if (!visionReady && !opts.targetId) throw new UserError("Photo reading is not set up, so a photo can't find the customer by itself. Use the camera button on the customer's row to attach a photo to their reading.");
  const targets = await scanTargets(opts.kind);
  // The row the photo is for, also when that customer/tenant is not on the active list.
  const findWanted = async (): Promise<ScanTarget | null> => {
    if (!opts.targetId) return null;
    const t = targets.find((c) => c.id === opts.targetId); if (t) return t;
    if (opts.kind === "water") { const [c] = await sql`SELECT id, name, account_no, meter_number, status FROM water_customers WHERE id = ${opts.targetId}` as any[]; return c ? { id: Number(c.id), name: c.name, ref: c.account_no, meterNumber: c.meter_number, active: c.status === "active" } : null; }
    const [l] = await sql`SELECT l.id, l.meter_number, l.status, t.name, s.shop_number FROM tenancy_leases l JOIN tenants t ON t.id = l.tenant_id LEFT JOIN shops s ON s.id = l.shop_id WHERE l.id = ${opts.targetId}` as any[];
    return l ? { id: Number(l.id), name: l.name, ref: `Shop ${l.shop_number ?? l.id}`, meterNumber: l.meter_number, active: l.status === "active" } : null;
  };
  if (opts.targetId && !(await findWanted())) throw new UserError("That meter was not found.");
  const { url: photoUrl } = saveBase64Upload({ category: opts.kind === "water" ? "water-meters" : "electricity-meters", dataBase64: opts.imageBase64, mimeType: opts.mimeType });
  // Without the AI reader (or if it fails), the photo is simply attached to the row's reading as evidence.
  const photoOnly = async (why: string) => {
    const w = (await findWanted())!;
    const token = crypto.randomBytes(16).toString("hex");
    scans.set(token, { kind: opts.kind, targetId: w.id, photoUrl, meterNumber: null, reading: null, verified: null, confidence: "", expires: Date.now() + 6 * 3600_000 });
    return { status: "photo_only" as const, message: why, photoUrl, token, detected: { meterNumber: null, reading: null, confidence: "" }, customer: { id: w.id, name: w.name, accountNo: w.ref, meterNumber: w.meterNumber } };
  };
  if (!visionReady) return photoOnly("Type the reading from the meter.");
  let seen: Awaited<ReturnType<typeof readMeterPhoto>>;
  try {
    seen = await readMeterPhoto({ provider: settings.meterVisionProvider, apiKey: settings.meterVisionApiKey, model: settings.meterVisionModel, imageBase64: opts.imageBase64, mimeType: opts.mimeType, kind: opts.kind });
  } catch (e: any) {
    if (opts.targetId) return photoOnly(`The photo couldn't be read automatically (${e?.message ?? "reader error"}), but it is attached. Type the reading from the meter.`);
    throw e;
  }
  const d = normSerial(seen.meterNumber);
  let match: ScanTarget | null = null; let partial = false;
  if (d) {
    const exact = targets.filter((c) => normSerial(c.meterNumber) === d);
    if (exact.length === 1) match = exact[0];
    else if (!exact.length && d.length >= 4) {
      const near = targets.filter((c) => { const k = normSerial(c.meterNumber); return k.length >= 4 && (k.includes(d) || d.includes(k)); });
      if (near.length === 1) { match = near[0]; partial = true; }
    }
  }
  const noun = opts.kind === "water" ? "customer" : "tenant";
  const wanted: ScanTarget | null = await findWanted();
  let status: "matched" | "unverified" | "mismatch" | "unregistered" | "serial_unreadable" | "disconnected";
  let message: string;
  if (!d) {
    if (wanted) { status = "unverified"; message = `The meter number isn't readable in this photo, so it can't be checked against ${wanted.meterNumber ?? "the registered meter"}. Check the meter yourself before saving.`; }
    else { status = "serial_unreadable"; message = `The meter number isn't readable in this photo, so the ${noun} can't be found. Retake it with the serial number in view, or use the camera button on the ${noun}'s row.`; }
  } else if (!match) {
    status = "unregistered"; message = `Meter ${seen.meterNumber} isn't registered to any ${noun}. Check the photo, or correct the ${noun}'s meter number, then try again.`;
  } else if (wanted && match.id !== wanted.id) {
    status = "mismatch"; message = `This photo shows meter ${seen.meterNumber}, which belongs to ${match.name} (${match.ref}) — not ${wanted.name}. The reading was not used.`;
  } else if (!match.active) {
    status = "disconnected"; message = `Meter ${seen.meterNumber} belongs to ${match.name} (${match.ref}), who is ${opts.kind === "water" ? "marked disconnected" : "no longer on an active lease"}.`;
  } else { status = "matched"; message = `Meter ${seen.meterNumber} matches ${match.name} (${match.ref})${partial ? ` — registered as ${match.meterNumber}` : ""}.`; }
  const target = status === "matched" ? match : status === "unverified" ? wanted : null;
  let token: string | null = null;
  if (target) {
    token = crypto.randomBytes(16).toString("hex");
    scans.set(token, { kind: opts.kind, targetId: target.id, photoUrl, meterNumber: seen.meterNumber, reading: seen.reading, verified: status === "matched", confidence: seen.confidence, expires: Date.now() + 6 * 3600_000 });
  }
  const who2 = target ?? match;
  return { status, message, photoUrl, token, detected: seen, customer: who2 ? { id: who2.id, name: who2.name, accountNo: who2.ref, meterNumber: who2.meterNumber } : null };
}
/** Takes a confirmed scan token for this meter (one use). Returns null if missing/expired/for someone else. */
export function takeScan(token: string, kind: "water" | "electricity", targetId: number) {
  const scan = scans.get(token);
  if (!scan || scan.kind !== kind || scan.targetId !== targetId || scan.expires < Date.now()) return null;
  scans.delete(token); return scan;
}

export async function raiseWaterBills(body: { month?: string; billDate?: string; customerIds?: number[]; readingIds?: number[]; by: string; base: string }) {

      const settings = await storage.getSettings() as any;
      const billDate = body.billDate || today();
      // Water bills fall due on the 1st of the month after the reading month (or the bill date, if billed later).
      const pending = body.readingIds
        ? await sql`SELECT r.*, c.tariff_id FROM water_readings r JOIN water_customers c ON c.id = r.customer_id WHERE r.id = ANY(${body.readingIds}) AND r.bill_id IS NULL ORDER BY r.reading_date, r.id` as any[]
        : await sql`SELECT r.*, c.tariff_id FROM water_readings r JOIN water_customers c ON c.id = r.customer_id
        WHERE r.period_month = ${body.month ?? ""} AND (r.bill_id IS NULL OR EXISTS (SELECT 1 FROM water_bills b WHERE b.id = r.bill_id AND b.status = 'cancelled')) ORDER BY r.reading_date, r.id` as any[];
      const results: any[] = [];
      for (const r of pending.filter((p) => !body.customerIds || body.customerIds.includes(Number(p.customer_id)))) {
        const [c] = await sql`SELECT * FROM water_customers WHERE id = ${r.customer_id}` as any[];
        const tariff = await getTariff(Number(c.tariff_id));
        if (!tariff) { results.push({ customer: c.name, error: "No tariff" }); continue; }
        // Each reading is billed on its own; the price steps and the minimum run across the month's bills.
        const mb = await monthBilled(Number(c.id), r.period_month);
        const charge = calcWaterChargeStep(mb.used, mb.charged, n(r.consumption), tariff, mb.bills === 0);
        const bf = await balanceOf(Number(c.id));
        const dueDate = [firstOfNextMonth(r.period_month), billDate].sort()[1];
        // Skip any number already used (a counter behind existing bills must never clash).
        let number = await storage.getNextSequenceNumber("water_bill");
        for (let i = 0; i < 200 && (await sql`SELECT 1 FROM water_bills WHERE bill_number = ${number}` as any[]).length; i++) number = await storage.getNextSequenceNumber("water_bill");
        const [bill] = await sql`INSERT INTO water_bills (bill_number, customer_id, period_month, reading_id, previous_reading, current_reading, consumption, tariff_name, charge_json, current_charges, balance_brought_forward, total_due, bill_date, due_date, status, created_by, created_at)
          VALUES (${number}, ${c.id}, ${r.period_month}, ${r.id}, ${n(r.previous_reading)}, ${n(r.current_reading)}, ${n(r.consumption)}, ${tariff.name}, ${JSON.stringify(charge)}, ${charge.total}, ${bf}, ${r2(charge.total + bf)}, ${billDate}, ${dueDate}, 'unpaid', ${body.by}, ${Date.now()}) RETURNING *` as any[];
        await sql`UPDATE water_readings SET bill_id = ${bill.id} WHERE id = ${r.id}`;
        await reallocate(Number(c.id)); // a credit on the account pays the new bill straight away
        let doc: any = null;
        try { doc = await issueBillDocument(bill, c); } catch (e: any) { doc = { status: "failed", errorMessage: e?.message }; }
        const pdfUrl = doc?.id && doc?.publicToken ? `${body.base}/api/public/documents/${doc.id}/pdf?token=${doc.publicToken}` : null;
        let sms = "skipped";
        if (settings.waterBillSms !== 0 && c.phone) {
          const s = await sendSms({ source: "Water bill", settings, to: c.phone, message: billSms(settings, { ...bill, reading_date: r.reading_date }, c, pdfUrl) }).catch((e: any) => ({ ok: false, error: e?.message }));
          sms = s.ok ? "sent" : `failed: ${(s as any).error ?? ""}`;
        }
        await sql`UPDATE water_bills SET sms_status = ${sms} WHERE id = ${bill.id}`;
        results.push({ billNumber: number, dueDate, customer: c.name, amount: charge.total, totalDue: r2(charge.total + bf), email: doc?.status ?? "failed", sms });
      }
      return { raised: results.filter((x) => x.billNumber).length, results, dueDate: results.find((x) => x.dueDate)?.dueDate ?? null };
}

// ---------- late payment penalties and daily reminders ----------
async function nextBillNumber() {
  let number = await storage.getNextSequenceNumber("water_bill");
  for (let i = 0; i < 200 && (await sql`SELECT 1 FROM water_bills WHERE bill_number = ${number}` as any[]).length; i++) number = await storage.getNextSequenceNumber("water_bill");
  return number;
}
const pdfLink = (base: string, doc: any) => doc?.id && doc?.publicToken ? `${base}/api/public/documents/${doc.id}/pdf?token=${doc.publicToken}` : null;

/** Late payment penalties on water bills (all on what is still unpaid on the bill):
 *  - the first, at the penalty %, once a bill is more than the grace days past its due date;
 *  - then the daily increase % every further day the bill stays unpaid, added to the same penalty invoice.
 *  While a pasted payment awaits the office, the customer is paused. If the office rejects it (or later reverses it),
 *  the days skipped while it was waiting are charged on the next run; if it is confirmed, skipped days are not charged.
 *  Only bills due on/after the "apply from" date; penalties never attract penalties; waiving any penalty on a bill stops further ones. */
export async function applyWaterPenalties(base: string) {
  const s = await storage.getSettings() as any;
  const pct = n(s.waterPenaltyPercent ?? 5), daily = n(s.waterPenaltyDailyPercent ?? 1);
  if (Number(s.waterPenaltyEnabled ?? 1) !== 1 || pct <= 0) return [];
  const date = today(), grace = Number(s.waterPenaltyGraceDays ?? 10);
  const cutoff = addDays(date, -grace); // due on or before cutoff = grace days used up (due 1st + 12 days → penalty on the 13th)
  const over = await sql`SELECT b.* FROM water_bills b WHERE b.kind = 'water' AND b.status IN ('unpaid', 'partially_paid')
    AND b.due_date >= ${s.waterPenaltyFrom || date} AND b.due_date <= ${cutoff}
    AND NOT EXISTS (SELECT 1 FROM water_bills p WHERE p.penalty_for_bill_id = b.id AND p.status = 'cancelled')
    AND NOT EXISTS (SELECT 1 FROM water_payment_claims w WHERE w.customer_id = b.customer_id AND w.status IN ('pending', 'posting')) ORDER BY b.customer_id, b.id` as any[]; // paused while a pasted payment awaits the office
  const out: { customerId: number; billNumber: string; forBillNumber: string; amount: number; percent: number; daily: boolean; forDay: string; catchUp: boolean; bill: any; pdfUrl: string | null; email: string }[] = [];
  const dayOf = (ms: number) => new Date(Number(ms) + TZ).toISOString().slice(0, 10);
  for (const w of over) {
    const firstDay = addDays(w.due_date, grace);
    const made = await sql`SELECT * FROM water_bills WHERE penalty_for_bill_id = ${w.id} ORDER BY id` as any[];
    const done = new Set<string>(made.flatMap((r) => [String(r.penalty_day), ...daysOf(r).map((d) => d.day)]));
    let invoice = made[made.length - 1] ?? null; // the one penalty invoice for this bill
    // Days skipped while a since-rejected payment was waiting for the office.
    const rejected = await sql`SELECT submitted_at, reviewed_at FROM water_payment_claims WHERE customer_id = ${w.customer_id} AND status = 'rejected' AND reviewed_at IS NOT NULL` as any[];
    const days = new Set<string>([date]);
    for (const r of rejected) for (let d = dayOf(r.submitted_at), end = dayOf(r.reviewed_at), k = 0; d <= end && k < 400; d = addDays(d, 1), k++) days.add(d);
    const due = Array.from(days).filter((d) => d >= firstDay && d <= date && !done.has(d)).sort();
    let charged = done.size, last: any = null;
    const added: PenaltyDay[] = [];
    for (const day of due) {
      const isDaily = charged > 0;
      const rate = isDaily ? daily : pct;
      if (rate <= 0) continue;
      const [fresh] = await sql`SELECT current_charges, amount_paid, status FROM water_bills WHERE id = ${w.id}` as any[];
      if (!fresh || !["unpaid", "partially_paid"].includes(fresh.status)) break;
      const outstanding = r2(n(fresh.current_charges) - n(fresh.amount_paid));
      const amount = r2(outstanding * rate / 100);
      if (amount < 1) break;
      const daysLate = Math.round((Date.parse(day) - Date.parse(w.due_date)) / 86400000);
      const entry: PenaltyDay = { day, on: date, at: Date.now(), percent: rate, base: outstanding, amount, daily: isDaily, daysLate, catchUp: day !== date };
      const before = await balanceOf(Number(w.customer_id));
      let bill: any;
      if (invoice) {
        const total = r2(n(invoice.current_charges) + amount), bf = r2(before - n(invoice.current_charges));
        const charge = { ...JSON.parse(invoice.charge_json), total, days: [...daysOf(invoice), entry] };
        // Only if nothing else changed it meanwhile (another run, or a waiver).
        [bill] = await sql`UPDATE water_bills SET current_charges = ${total}, balance_brought_forward = ${bf}, total_due = ${r2(bf + total)}, charge_json = ${JSON.stringify(charge)}
          WHERE id = ${invoice.id} AND status <> 'cancelled' AND charge_json = ${invoice.charge_json} RETURNING *` as any[];
        if (!bill) break;
      } else {
        const number = await nextBillNumber();
        const charge = { kind: "penalty", daily: isDaily, percent: rate, base: outstanding, forBillNumber: w.bill_number, forDueDate: w.due_date, graceDays: grace, daysLate, forDay: day, catchUp: entry.catchUp, total: amount, lines: [], days: [entry] };
        [bill] = await sql`INSERT INTO water_bills (bill_number, customer_id, period_month, reading_id, previous_reading, current_reading, consumption, tariff_name, charge_json, current_charges, balance_brought_forward, total_due, bill_date, due_date, status, created_by, created_at, kind, penalty_for_bill_id, penalty_day)
          VALUES (${number}, ${w.customer_id}, ${date.slice(0, 7)}, ${null}, 0, 0, 0, ${"Late payment penalty"}, ${JSON.stringify(charge)}, ${amount}, ${before}, ${r2(amount + before)}, ${date}, ${date}, 'unpaid', ${"Automatic penalty"}, ${Date.now()}, 'penalty', ${w.id}, ${day})
          ON CONFLICT (penalty_for_bill_id, penalty_day) WHERE penalty_for_bill_id IS NOT NULL DO NOTHING RETURNING *` as any[];
        if (!bill) break;
      }
      invoice = last = bill; added.push(entry); charged++;
      await reallocate(Number(w.customer_id)); // credit on the account pays it straight away
    }
    if (!last) continue;
    // One invoice, one link: made and emailed the first time, then brought up to date.
    const [c] = await sql`SELECT * FROM water_customers WHERE id = ${w.customer_id}` as any[];
    let doc: any = null;
    try { doc = (made.length ? await refreshInvoice(storage, penaltyDocument(last, c)) : null) ?? await issueBillDocument(last, c); } catch (e: any) { doc = { status: "failed", errorMessage: e?.message }; }
    for (const d of added) out.push({ customerId: Number(w.customer_id), billNumber: last.bill_number, forBillNumber: w.bill_number, amount: d.amount, percent: d.percent, daily: d.daily, forDay: d.day, catchUp: d.catchUp, bill: last, pdfUrl: pdfLink(base, doc), email: made.length ? "in reminder" : doc?.status ?? "failed" });
  }
  return out;
}

/** Deposit to reinstate: enough for one month's water, taken as the average monthly bill over the last N billed months.
 *  A month with several bills counts once, with its bills added together. */
async function depositRequired(customerId: number, months: number) {
  const rows = await sql`SELECT period_month, SUM(current_charges) AS total FROM water_bills WHERE customer_id = ${customerId} AND kind = 'water' AND status <> 'cancelled'
    GROUP BY period_month ORDER BY period_month DESC LIMIT ${months}` as any[];
  if (!rows.length) return 0;
  return Math.round(rows.reduce((t, r) => t + n(r.total), 0) / rows.length);
}

const depositBasis = (months: number) => months > 1 ? `one month's water, averaged over the last ${months} months` : "one month's water";
/** The overdue-notice wording, shared by the SMS, the email and the WhatsApp message. */
function noticeParts(o: { hotel: string; c: any; bf: string; dueDate: string; applied: number; balance: number; left: number; required: number; topUp: number; months: number; day: number }) {
  const { hotel, c, bf, dueDate, applied, balance, left, required, topUp, months, day } = o;
  const payBy = day > 1 ? ordinal(day - 1) : "1st";
  return [
      `Dear ${firstName(c.name)}, your ${hotel} water account ${c.account_no} is overdue (bill ${bf}, due ${prettyDate(dueDate)}).`,
      applied > 0.5 ? (balance > 0.5 ? `Your deposit of ${kesExact(applied)} has been applied to the bill.` : `Your deposit of ${kesExact(applied)} has been applied and your bill is now cleared.`) : (balance > 0.5 ? "" : "Your bill is now cleared."),
      balance > 0.5 ? `Balance still owing: ${kesExact(balance)}. Water will not be pumped to you until this balance is paid.` : "",
      `Paying your water bill on time is your obligation and does not depend on reminders. From now on each month's bill must be paid by the ${payBy} of the following month, or pumping stops.`,
      topUp > 0 ? (left > 0.5 ? `Please also top up your deposit by ${kesExact(topUp)} to ${kesExact(required)} (${depositBasis(months)}).` : `Please also pay a deposit of ${kesExact(required)} (${depositBasis(months)}).`) : "",
  ].filter(Boolean);
}

function waterAccounts(s: any) {
  const cfg = (() => { try { return JSON.parse(s.receiptPosting || "{}"); } catch { return {}; } })();
  return { incomeId: Number(cfg?.income?.water_bill || cfg?.income?.water || cfg?.income?.default) || null, liabilityId: Number(s.waterDepositAccountId) || null };
}
/** Uses part of the deposit held to pay the customer's unpaid bills, oldest first (Dr deposits held, Cr water income). */
async function applyDepositToBills(c: any, applied: number, by: string) {
  const s = await storage.getSettings() as any, { incomeId, liabilityId } = waterAccounts(s), customerId = Number(c.id), date = today();
  const open = await sql`SELECT id, bill_number, current_charges - amount_paid AS owing FROM water_bills WHERE customer_id = ${customerId} AND status IN ('unpaid','partially_paid') ORDER BY period_month, id` as any[];
  let left = applied, journalId: number | null = null; const alloc: { billId: number; billNumber: string; amount: number }[] = [];
  for (const b of open) { if (left <= 0.004) break; const a = r2(Math.min(left, n(b.owing))); if (a > 0) { alloc.push({ billId: b.id, billNumber: b.bill_number, amount: a }); left = r2(left - a); } }
  if (liabilityId && incomeId) {
    const entry = await storage.postJournalEntry(
      { entryDate: date, description: `Water deposit applied to unpaid bills — ${c.account_no} ${c.name}`, sourceModule: "water-deposits", sourceId: customerId, createdBy: by, createdAt: Date.now() } as any,
      [{ accountId: liabilityId, debit: applied, credit: 0, description: `Deposit held for ${c.account_no} applied` },
        { accountId: incomeId, debit: 0, credit: applied, description: `Water bills ${alloc.map((b) => b.billNumber).join(", ")} paid from deposit` }] as any,
    );
    journalId = entry.id;
  }
  const [p] = await sql`INSERT INTO water_bill_payments (customer_id, bill_id, amount, payment_method, payment_reference, allocation_json, paid_at, recorded_by, journal_entry_id)
    VALUES (${customerId}, ${alloc[0]?.billId ?? null}, ${applied}, 'deposit', ${null}, ${JSON.stringify(alloc)}, ${Date.now()}, ${by}, ${journalId}) RETURNING id` as any[];
  const [lastDep] = await sql`SELECT bank_account_id FROM water_deposits WHERE customer_id = ${customerId} AND status = 'posted' ORDER BY id DESC LIMIT 1` as any[];
  await sql`INSERT INTO water_deposits (customer_id, amount, paid_on, payment_method, payment_reference, bank_account_id, journal_entry_id, recorded_by, created_at)
    VALUES (${customerId}, ${-applied}, ${date}, 'applied', ${null}, ${Number(lastDep?.bank_account_id ?? s.waterDepositBankAccountId ?? 0)}, ${journalId}, ${`${by}: applied to unpaid bills`}, ${Date.now()})`;
  await sql`UPDATE water_customers SET deposit_amount = GREATEST(0, deposit_amount - ${applied}) WHERE id = ${customerId}`;
  await reallocate(customerId);
  return { paymentId: Number(p.id), journalId };
}

/** What closing a customer's account does: the deposit pays what is owed, then whatever is left goes back to them. */
async function closingPlan(c: any) {
  const id = Number(c.id), balance = await balanceOf(id), deposit = r2(Math.max(0, n(c.deposit_amount)));
  const applied = r2(Math.min(deposit, Math.max(0, balance))), advance = r2(Math.max(0, -balance));
  const depositBack = r2(deposit - applied);
  const [q] = await sql`SELECT (SELECT COUNT(*) FROM water_payment_claims WHERE customer_id = ${id} AND status IN ('pending', 'posting'))::int AS claims,
    (SELECT COUNT(*) FROM water_readings r WHERE r.customer_id = ${id} AND (r.bill_id IS NULL OR EXISTS (SELECT 1 FROM water_bills b WHERE b.id = r.bill_id AND b.status = 'cancelled')))::int AS readings,
    (SELECT COALESCE(SUM(amount), 0) FROM water_deposits WHERE customer_id = ${id} AND status = 'posted')::float8 AS posted` as any[];
  const blocked = c.status !== "active" ? "This account is already closed."
    : q.claims ? "A payment from this customer is waiting to be checked. Confirm or reject it first."
    : q.readings ? "This customer has a reading that is not billed yet. Raise the bill first."
    : deposit - n(q.posted) > 0.5 ? "Part of this deposit was typed in and never recorded in Finance. Record it with the Deposit button first." : null;
  return { owed: r2(Math.max(0, balance)), deposit, applied, depositBack, advance, refund: r2(depositBack + advance), stillOwed: r2(Math.max(0, balance) - applied), blocked };
}

/**
 * On the disconnection day (default the 25th of the month after the bill month) a still-unpaid bill
 * triggers, once per bill: the deposit held is applied to the unpaid balance (Dr deposits held, Cr water
 * income), the customer is told the supply is due for disconnection and asked to reinstate the deposit
 * at one month's average consumption. Paused while a pasted payment awaits the office.
 */
export async function applyDisconnectNotices(base: string) {
  const s = await storage.getSettings() as any;
  if (Number(s.waterDisconnectEnabled ?? 1) !== 1) return [];
  const day = Math.max(1, Number(s.waterDisconnectDay ?? 25)), months = Math.max(1, Number(s.waterDepositMonths ?? 3));
  const date = today();
  const late = await sql`SELECT b.* FROM water_bills b WHERE b.kind = 'water' AND b.status IN ('unpaid', 'partially_paid')
    AND b.due_date >= ${s.waterPenaltyFrom || date} AND b.due_date <= ${addDays(date, -(day - 1))}
    AND NOT EXISTS (SELECT 1 FROM water_disconnect_notices x WHERE x.bill_id = b.id)
    AND NOT EXISTS (SELECT 1 FROM water_payment_claims w WHERE w.customer_id = b.customer_id AND w.status IN ('pending', 'posting')) ORDER BY b.customer_id, b.id` as any[];
  const byCustomer = new Map<number, any[]>();
  for (const b of late) { const k = Number(b.customer_id); byCustomer.set(k, [...(byCustomer.get(k) ?? []), b]); }
  const hotel = s.hotelName || "The Chekata";
  const out: { customerId: number; customer: string; applied: number; balance: number; required: number; topUp: number; sms: string; email: string; note?: string }[] = [];
  for (const [customerId, bills] of Array.from(byCustomer)) {
    const [c] = await sql`SELECT * FROM water_customers WHERE id = ${customerId}` as any[];
    if (!c) continue;
    // Claim the bills first so a second run can never apply the deposit twice.
    const claimed: number[] = [];
    for (const b of bills) {
      const [x] = await sql`INSERT INTO water_disconnect_notices (customer_id, bill_id, run_date, created_at) VALUES (${customerId}, ${b.id}, ${date}, ${Date.now()}) ON CONFLICT (bill_id) DO NOTHING RETURNING id` as any[];
      if (x) claimed.push(Number(x.id));
    }
    if (!claimed.length) continue;
    const before = await balanceOf(customerId);
    const held = r2(Math.max(0, n(c.deposit_amount)));
    const applied = r2(Math.min(held, Math.max(0, before)));
    let paymentId: number | null = null, journalId: number | null = null;
    if (applied > 0.5) {
      try {
        ({ paymentId, journalId } = await applyDepositToBills(c, applied, "Automatic (disconnection day)"));
      } catch (e: any) {
        // Nothing sent: release the bills so the next run tries again (e.g. once the accounting period is reopened).
        for (const id of claimed) await sql`DELETE FROM water_disconnect_notices WHERE id = ${id}`;
        out.push({ customerId, customer: c.name, applied: 0, balance: before, required: 0, topUp: 0, sms: "skipped", email: "skipped", note: `Deposit not applied, will retry: ${e?.message ?? e}` });
        continue;
      }
    }
    const balance = await balanceOf(customerId);
    const left = r2(held - applied);
    const required = await depositRequired(customerId, months);
    const topUp = Math.max(0, r2(required - left));
    const bf = bills.map((b) => b.bill_number).join(", ");
    const parts = noticeParts({ hotel, c, bf, dueDate: bills[0].due_date, applied, balance, left, required, topUp, months, day });
    const message = parts.join(" ") + payText(s, c);
    let sms = "skipped", email = "skipped";
    if (c.phone) {
      const r = await sendSms({ source: "Water disconnection notice", settings: s, to: c.phone, message }).catch((e: any) => ({ ok: false, error: e?.message }));
      sms = r.ok ? "sent" : `failed: ${(r as any).error ?? ""}`;
    }
    if (c.email) {
      try {
        const st = await statement(customerId);
        const pdf = await statementPdf(st!);
        const r = await sendTransactionalEmail({ settings: s, to: c.email, toName: c.name, subject: `Water account ${c.account_no}: due for disconnection`,
          html: `<p>Dear ${firstName(c.name)},</p><p>Your ${hotel} water account <b>${c.account_no}</b> is overdue (bill ${bf}, due ${prettyDate(bills[0].due_date)}).</p>`
            + parts.slice(1).map((t) => `<p>${t}</p>`).join("")
            + `${payText(s, c) ? `<p>${payText(s, c).trim()}</p>` : ""}<p>Your statement is attached.</p><p>${hotel}</p>`,
          attachment: { filename: `Water-statement-${c.account_no}-${date}.pdf`, content: pdf } });
        email = r.ok ? "sent" : `failed: ${(r as any).error ?? ""}`;
      } catch (e: any) { email = `failed: ${e?.message ?? e}`; }
    }
    let pumpStopAt: number | null = null;
    if (balance > 0.5) {
      await notifyModuleUsers("meter-readings", { category: "water", title: `Do not pump water to ${c.name}`, body: `${c.account_no} owes ${kesExact(balance)}. Do not pump until the bill is paid. You'll get an alert when it is.`, linkPath: "/meter-readings" });
      pumpStopAt = Date.now();
    }
    for (const id of claimed) await sql`UPDATE water_disconnect_notices SET pump_stop_at = ${pumpStopAt}, deposit_applied = ${applied}, deposit_left = ${left}, deposit_required = ${required}, top_up = ${topUp},
      balance_after = ${balance}, payment_id = ${paymentId}, journal_entry_id = ${journalId}, sms_status = ${sms}, email_status = ${email} WHERE id = ${id}`;
    out.push({ customerId, customer: c.name, applied, balance, required, topUp, sms, email });
  }
  return out;
}

/** Sends one reminder a day (SMS, and email with the statement PDF) to every customer with an unpaid water balance. */
export async function sendWaterReminders(base: string, penalties: Awaited<ReturnType<typeof applyWaterPenalties>> = []) {
  const s = await storage.getSettings() as any;
  const date = today();
  const bal = await customerBalances();
  const open = await sql`SELECT b.*, (SELECT d.id FROM documents d WHERE d.category = 'water_bill' AND d.source_id = b.id AND d.doc_type = 'invoice' ORDER BY d.id DESC LIMIT 1) AS doc_id,
      (SELECT d.public_token FROM documents d WHERE d.category = 'water_bill' AND d.source_id = b.id AND d.doc_type = 'invoice' ORDER BY d.id DESC LIMIT 1) AS doc_token
    FROM water_bills b WHERE b.status IN ('unpaid', 'partially_paid') ORDER BY b.customer_id, b.due_date, b.id` as any[];
  const byCustomer = new Map<number, any[]>();
  for (const b of open) { const k = Number(b.customer_id); byCustomer.set(k, [...(byCustomer.get(k) ?? []), b]); }
  const pct = n(s.waterPenaltyPercent ?? 5), grace = Number(s.waterPenaltyGraceDays ?? 10), penaltyOn = Number(s.waterPenaltyEnabled ?? 1) === 1 && pct > 0;
  const paused = await pendingClaimCustomers();
  const noticedToday = new Set((await sql`SELECT DISTINCT customer_id FROM water_disconnect_notices WHERE run_date = ${date} AND sms_status IS NOT NULL` as any[]).map((r) => Number(r.customer_id)));
  const results: { customerId: number; customer: string; balance: number; sms: string; email: string }[] = [];
  for (const [customerId, bills] of Array.from(byCustomer)) {
    const balance = bal.get(customerId)?.balance ?? 0;
    if (balance <= 0.5) continue; // settled (or in credit): reminders stop
    if (paused.has(customerId)) continue; // a pasted M-Pesa payment is waiting for the office to confirm
    if (noticedToday.has(customerId)) continue; // got the disconnection notice today: one message a day
    const newToday = penalties.some((p) => p.customerId === customerId) || bills.some((b) => b.kind === "penalty" && daysOf(b).some((d) => d.on === date));
    if (!newToday && bills.every((b) => b.bill_date === date)) continue; // the bill itself went out today
    const [claim] = await sql`INSERT INTO water_reminder_log (run_date, customer_id, balance, sent_at) VALUES (${date}, ${customerId}, ${balance}, ${Date.now()}) ON CONFLICT DO NOTHING RETURNING customer_id` as any[];
    if (!claim) continue; // already reminded today
    const [c] = await sql`SELECT * FROM water_customers WHERE id = ${customerId}` as any[];
    const unpaid = (b: any) => r2(n(b.current_charges) - n(b.amount_paid));
    const overdue = r2(bills.filter((b) => b.due_date < date).reduce((t, b) => t + unpaid(b), 0));
    const oldest = bills[0];
    // The most recent invoice: a penalty counts from the last day added to it.
    const asOf = (b: any) => b.kind === "penalty" ? daysOf(b).reduce((m, d) => d.on > m ? d.on : m, b.bill_date) : b.bill_date;
    const latest = bills.filter((b) => b.doc_id && b.doc_token).sort((x, y) => asOf(y).localeCompare(asOf(x)) || y.id - x.id)[0];
    const link = latest ? `${base}/api/public/documents/${latest.doc_id}/pdf?token=${latest.doc_token}` : null;
    const hotel = s.hotelName || "The Chekata";
    // Plain reminder: what is owed on the bill, plus any penalty, and the total. Nothing else.
    const billOwed = r2(bills.filter((b) => b.kind !== "penalty").reduce((t, b) => t + unpaid(b), 0));
    const penaltyOwed = r2(bills.filter((b) => b.kind === "penalty").reduce((t, b) => t + unpaid(b), 0));
    const owedText = penaltyOwed > 0.005
      ? `${kesExact(billOwed)} + late payment penalty ${kesExact(penaltyOwed)} = ${kesExact(balance)} owed`
      : `${kesExact(balance)} owed${overdue > 0.5 ? "" : `, due ${prettyDate(oldest.due_date)}`}`;
    const [dn] = await sql`SELECT x.deposit_applied, x.top_up FROM water_disconnect_notices x JOIN water_bills b ON b.id = x.bill_id WHERE x.customer_id = ${customerId} AND b.status IN ('unpaid', 'partially_paid') ORDER BY x.id DESC LIMIT 1` as any[];
    const depositText = dn ? `${n(dn.deposit_applied) > 0.5 ? ` Your deposit of ${kesExact(n(dn.deposit_applied))} has been applied to your pending bill.` : ""}${n(dn.top_up) > 0.5 ? ` Please reinstate your deposit of ${kesExact(n(dn.top_up))}.` : ""}` : "";
    const message = `Dear ${firstName(c.name)}, your ${hotel} water account ${c.account_no}: ${owedText}.${depositText}${payText(s, c)}${link ? ` Bill: ${link}` : ""}`;
    let sms = "skipped", email = "skipped";
    if (Number(s.waterReminderSms ?? 1) === 1 && c.phone) {
      const r = await sendSms({ source: "Water reminder", settings: s, to: c.phone, message }).catch((e: any) => ({ ok: false, error: e?.message }));
      sms = r.ok ? "sent" : `failed: ${(r as any).error ?? ""}`;
    }
    if (Number(s.waterReminderEmail ?? 1) === 1 && c.email) {
      try {
        const st = await statement(customerId);
        const pdf = await statementPdf(st!);
        const rows = bills.map((b) => `<tr><td style="padding:4px 10px 4px 0">${b.bill_number}</td><td style="padding:4px 10px 4px 0">${b.kind === "penalty" ? "Late payment penalty" : `Water bill ${monthLabel(b.period_month)}`}</td><td style="padding:4px 10px 4px 0">Due ${prettyDate(b.due_date)}</td><td style="padding:4px 0;text-align:right">${kesExact(unpaid(b))}</td></tr>`).join("");
        const r = await sendTransactionalEmail({ settings: s, to: c.email, toName: c.name, subject: `Water account ${c.account_no}: ${kesExact(balance)} owed`,
          html: `<p>Dear ${firstName(c.name)},</p><p>Your ${hotel} water account <b>${c.account_no}</b>: <b>${owedText}</b>.</p>${depositText ? `<p>${depositText.trim()}</p>` : ""}<table style="border-collapse:collapse;font-size:14px">${rows}</table><p>${payText(s, c).trim()}</p><p>Your statement is attached.</p><p>${hotel}</p>`,
          attachment: { filename: `Water-statement-${c.account_no}-${date}.pdf`, content: pdf } });
        email = r.ok ? "sent" : `failed: ${(r as any).error ?? ""}`;
      } catch (e: any) { email = `failed: ${e?.message ?? e}`; }
    }
    await sql`UPDATE water_reminder_log SET sms_status = ${sms}, email_status = ${email} WHERE run_date = ${date} AND customer_id = ${customerId}`;
    results.push({ customerId, customer: c.name, balance, sms, email });
  }
  return results;
}

/** The daily run: penalties first, then reminders. If reminders are off, each new penalty gets its own SMS. */
export async function runWaterDaily(base: string, opts: { reminders: boolean }) {
  const s = await storage.getSettings() as any;
  const notices = await applyDisconnectNotices(base); // deposit applied first, so today's penalty is on what is still unpaid
  const penalties = await applyWaterPenalties(base);
  const remindersOn = opts.reminders && Number(s.waterReminderEnabled ?? 0) === 1;
  const reminders = remindersOn ? await sendWaterReminders(base, penalties) : [];
  // One SMS per customer: a single penalty uses the invoice SMS; several (e.g. days held while a payment was checked) are summed up.
  const byCust = new Map<number, typeof penalties>();
  for (const p of penalties) byCust.set(p.customerId, [...(byCust.get(p.customerId) ?? []), p]);
  for (const [customerId, list] of Array.from(byCust)) {
    const covered = reminders.some((r) => r.customerId === customerId && r.sms === "sent"); // the reminder SMS already told them
    let sms = covered ? "in reminder" : "skipped";
    const [c] = await sql`SELECT * FROM water_customers WHERE id = ${customerId}` as any[];
    if (!covered && Number(s.waterBillSms ?? 1) !== 0 && c?.phone) {
      const last = list[list.length - 1];
      const total = r2(list.reduce((t, p) => t + p.amount, 0));
      const days = list.map((p) => p.forDay).sort();
      const [bal] = await sql`SELECT total_due FROM water_bills WHERE id = ${last.bill.id}` as any[];
      const message = list.length === 1 ? billSms(s, last.bill, c, last.pdfUrl)
        : `Dear ${firstName(c.name)}, late payment penalties of ${kesExact(total)} (${new Set(days).size === 1 ? `for ${prettyDate(days[0])}` : `${new Set(days).size} days, ${prettyDate(days[0])} to ${prettyDate(days[days.length - 1])}`}, on bill${new Set(list.map((p) => p.forBillNumber)).size > 1 ? "s" : ""} ${Array.from(new Set(list.map((p) => p.forBillNumber))).join(", ")}) have been added to your ${s.hotelName || "The Chekata"} water account ${c.account_no}${list.some((p) => p.catchUp) ? ", including days held while your payment was checked and then rejected" : ""}. Total due ${kesExact(Math.max(0, n(bal?.total_due ?? last.bill.total_due)))}.${payText(s, c)}${last.pdfUrl ? ` Invoice: ${last.pdfUrl}` : ""}`;
      const r = await sendSms({ source: "Water bill", settings: s, to: c.phone, message }).catch((e: any) => ({ ok: false, error: e?.message }));
      sms = r.ok ? "sent" : `failed: ${(r as any).error ?? ""}`;
    }
    for (const p of list) await sql`UPDATE water_bills SET sms_status = ${sms} WHERE id = ${p.bill.id}`;
  }
  return { penalties: penalties.map(({ bill, ...p }) => p), reminders, notices };
}

const nairobiTime = () => new Date(Date.now() + TZ).toISOString().slice(11, 16);
const waterDailyBusy = new Set<string>();
/** Every 10 minutes: from the penalty time, new penalties are charged and sent; from the reminder time, the day's reminders go out (once per customer per day). */
export function startWaterReminderSchedule(log: (m: string) => void) {
  const base = (process.env.PUBLIC_BASE_URL || "https://hms.thechekata.com").replace(/\/$/, "");
  const tick = async () => {
    for (const env of (process.env.TEST_DATABASE_URL ? ["live", "test"] : ["live"]) as ("live" | "test")[]) {
      if (waterDailyBusy.has(env)) continue;
      waterDailyBusy.add(env);
      await runWithEnvironment(env, async () => {
        try {
          const s = await storage.getSettings() as any;
          const now = nairobiTime();
          if (now < (s.waterPenaltyTime || "00:01")) return; // penalties are charged (and sent) from the penalty time
          const r = await runWaterDaily(base, { reminders: now >= (s.waterReminderTime || "09:00") }); // reminders from the reminder time
          if (r.penalties.length || r.reminders.length || r.notices.length) log(`water daily (${env}): ${r.penalties.length} penalt${r.penalties.length === 1 ? "y" : "ies"}, ${r.notices.length} disconnection notice(s), ${r.reminders.length} reminder(s)`);
        } catch (e: any) { log(`water daily (${env}) failed: ${e?.message ?? e}`); }
      }).finally(() => waterDailyBusy.delete(env));
    }
  };
  setTimeout(tick, 120_000);
  setInterval(tick, 10 * 60 * 1000);
}

const visionInfo = (s: any) => ({ waterBillDueDays: Number(s.waterBillDueDays ?? 14), waterBillSms: Number(s.waterBillSms ?? 1), smsEnabled: !!s.smsEnabled,
  waterReminderEnabled: Number(s.waterReminderEnabled ?? 0), waterReminderTime: s.waterReminderTime || "09:00", waterPenaltyTime: s.waterPenaltyTime || "00:01", waterReminderSms: Number(s.waterReminderSms ?? 1), waterReminderEmail: Number(s.waterReminderEmail ?? 1),
  waterPenaltyEnabled: Number(s.waterPenaltyEnabled ?? 1), waterPenaltyPercent: n(s.waterPenaltyPercent ?? 5), waterPenaltyGraceDays: Number(s.waterPenaltyGraceDays ?? 10), waterPenaltyDailyPercent: n(s.waterPenaltyDailyPercent ?? 1), waterPenaltyFrom: s.waterPenaltyFrom || today(),
  waterDisconnectEnabled: Number(s.waterDisconnectEnabled ?? 1), waterDisconnectDay: Number(s.waterDisconnectDay ?? 25), waterDepositMonths: Number(s.waterDepositMonths ?? 3),
  visionProvider: s.meterVisionProvider || "", visionModel: s.meterVisionModel || "", visionKeySet: !!s.meterVisionApiKey,
  visionReady: !!(s.meterVisionProvider && s.meterVisionApiKey), visionKeyHint: s.meterVisionApiKey ? `…${String(s.meterVisionApiKey).slice(-4)}` : "" });

export function registerWaterBillingRoutes(app: Express) {
  const W = requireModule("water-sales");
  const fail = (res: any, err: any, status = 400) => res.status(err?.issues ? 400 : status).json({ error: err?.issues ? err.issues[0]?.message : err?.message ?? "Failed" });

  // Tariffs
  app.get("/api/water-billing/tariffs", W, async (_req, res) => {
    const rows = await sql`SELECT t.*, (SELECT COUNT(*) FROM water_customers c WHERE c.tariff_id = t.id)::int AS customers FROM water_tariffs t ORDER BY t.active DESC, t.name` as any[];
    res.json(rows.map((t) => ({ ...tariffRow(t), customers: t.customers })));
  });
  app.post("/api/water-billing/tariffs", W, async (req, res) => {
    try {
      const t = tariffSchema.parse(req.body); const err = validateTariff(t); if (err) return res.status(400).json({ error: err });
      const [row] = await sql`INSERT INTO water_tariffs (name, bands_json, service_charge, minimum_charge, active, notes, created_at)
        VALUES (${t.name}, ${JSON.stringify(normalizeBands(t.bands))}, ${t.serviceCharge}, ${t.minimumCharge}, ${t.active}, ${t.notes ?? null}, ${Date.now()}) RETURNING *` as any[];
      res.status(201).json(tariffRow(row));
    } catch (e) { fail(res, e); }
  });
  app.patch("/api/water-billing/tariffs/:id", W, async (req, res) => {
    try {
      const t = tariffSchema.parse(req.body); const err = validateTariff(t); if (err) return res.status(400).json({ error: err });
      const [cur] = await sql`SELECT * FROM water_tariffs WHERE id = ${Number(req.params.id)}` as any[];
      if (!cur) return res.status(404).json({ error: "Tariff not found" });
      // Changed prices wait for approval; the rest saves now.
      const price: Record<string, any> = { bands: normalizeBands(t.bands), serviceCharge: t.serviceCharge, minimumCharge: t.minimumCharge }, send = await holdPrices(req, res, "tariff", cur.id, price);
      const [row] = await sql`UPDATE water_tariffs SET name = ${t.name}, bands_json = ${price.bands ? JSON.stringify(price.bands) : cur.bands_json}, service_charge = ${price.serviceCharge ?? cur.service_charge},
        minimum_charge = ${price.minimumCharge ?? cur.minimum_charge}, active = ${t.active}, notes = ${t.notes ?? null} WHERE id = ${Number(req.params.id)} RETURNING *` as any[];
      if (!row) return res.status(404).json({ error: "Tariff not found" });
      await send();
      res.json(tariffRow(row));
    } catch (e) { fail(res, e); }
  });
  app.delete("/api/water-billing/tariffs/:id", W, async (req, res) => {
    const id = Number(req.params.id);
    const [u] = await sql`SELECT COUNT(*)::int AS c FROM water_customers WHERE tariff_id = ${id}` as any[];
    if (u.c > 0) return res.status(409).json({ error: `${u.c} customer${u.c === 1 ? " uses" : "s use"} this tariff. Move them to another tariff, or mark it inactive instead.` });
    await sql`DELETE FROM water_tariffs WHERE id = ${id}`;
    res.json({ ok: true });
  });

  // Billing settings (water module users can change these without full Settings access)
  app.get("/api/water-billing/settings", W, async (_req, res) => {
    const s = await storage.getSettings() as any;
    res.json(visionInfo(s));
  });
  app.patch("/api/water-billing/settings", W, async (req, res) => {
    try {
      const b = z.object({ waterBillDueDays: z.number().int().min(0).max(90).optional(), waterBillSms: z.number().int().min(0).max(1).optional(),
        waterReminderEnabled: z.number().int().min(0).max(1).optional(), waterReminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter the reminder time as HH:MM").optional(),
        waterPenaltyTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter the penalty time as HH:MM").optional(),
        waterReminderSms: z.number().int().min(0).max(1).optional(), waterReminderEmail: z.number().int().min(0).max(1).optional(),
        waterPenaltyEnabled: z.number().int().min(0).max(1).optional(), waterPenaltyPercent: z.number().min(0, "Penalty can't be negative").max(100, "Penalty can't be over 100%").optional(),
        waterPenaltyGraceDays: z.number().int().min(0).max(365).optional(), waterPenaltyDailyPercent: z.number().min(0, "Daily increase can't be negative").max(100, "Daily increase can't be over 100%").optional(), waterPenaltyFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date").optional(),
        waterDisconnectEnabled: z.number().int().min(0).max(1).optional(), waterDisconnectDay: z.number().int().min(1, "Choose a day from 1 to 28").max(28, "Choose a day from 1 to 28").optional(),
        waterDepositMonths: z.number().int().min(1, "At least 1 month").max(12, "At most 12 months").optional(),
        visionProvider: z.enum(["gemini", "openai", ""]).optional(), visionModel: z.string().max(80).optional(), visionApiKey: z.string().max(400).optional(), clearVisionKey: z.boolean().optional() }).parse(req.body);
      const patch: any = {};
      if (b.waterBillDueDays !== undefined) patch.waterBillDueDays = b.waterBillDueDays;
      if (b.waterBillSms !== undefined) patch.waterBillSms = b.waterBillSms;
      for (const k of ["waterReminderEnabled", "waterReminderTime", "waterPenaltyTime", "waterReminderSms", "waterReminderEmail", "waterPenaltyEnabled", "waterPenaltyPercent", "waterPenaltyGraceDays", "waterPenaltyDailyPercent", "waterPenaltyFrom", "waterDisconnectEnabled", "waterDisconnectDay", "waterDepositMonths"] as const)
        if (b[k] !== undefined) patch[k] = b[k];
      const touchesVision = b.visionProvider !== undefined || b.visionModel !== undefined || !!b.visionApiKey || b.clearVisionKey;
      if (touchesVision && !may((req as any).user, "SYS019")) return res.status(403).json({ error: deniedMessage("SYS019") });
      if (b.visionProvider !== undefined) patch.meterVisionProvider = b.visionProvider || null;
      if (b.visionModel !== undefined) patch.meterVisionModel = b.visionModel.trim() || null;
      if (b.visionApiKey && b.visionApiKey.trim()) patch.meterVisionApiKey = b.visionApiKey.trim();
      if (b.clearVisionKey) patch.meterVisionApiKey = null;
      const s = await storage.updateSettings(patch) as any;
      res.json(visionInfo(s));
    } catch (e) { fail(res, e); }
  });

  // Customers
  app.get("/api/water-billing/customers", W, async (_req, res) => {
    const rows = await sql`SELECT c.*, t.name AS tariff_name,
        (SELECT r.current_reading FROM water_readings r WHERE r.customer_id = c.id ORDER BY r.period_month DESC, r.reading_date DESC, r.id DESC LIMIT 1) AS last_reading,
        (SELECT r.period_month FROM water_readings r WHERE r.customer_id = c.id ORDER BY r.period_month DESC, r.reading_date DESC, r.id DESC LIMIT 1) AS last_month,
        (SELECT COALESCE(SUM(d.amount), 0) FROM water_deposits d WHERE d.customer_id = c.id AND d.status = 'posted') AS deposit_posted,
        (SELECT row_to_json(x) FROM (SELECT n.run_date, n.top_up, n.deposit_applied FROM water_disconnect_notices n JOIN water_bills nb ON nb.id = n.bill_id
          WHERE n.customer_id = c.id AND nb.status IN ('unpaid', 'partially_paid') ORDER BY n.id DESC LIMIT 1) x) AS cut_notice,
        (SELECT row_to_json(x) FROM (SELECT n.run_date, n.top_up, n.deposit_required FROM water_disconnect_notices n WHERE n.customer_id = c.id AND n.deposit_required > 0 ORDER BY n.id DESC LIMIT 1) x) AS last_notice
      FROM water_customers c LEFT JOIN water_tariffs t ON t.id = c.tariff_id ORDER BY c.status, c.name` as any[];
    const bal = await customerBalances();
    res.json(rows.map((c) => ({ id: c.id, accountNo: c.account_no, name: c.name, phone: c.phone, email: c.email, location: c.location, meterNumber: c.meter_number,
      tariffId: c.tariff_id, tariffName: c.tariff_name, openingReading: n(c.opening_reading), connectionDate: c.connection_date, status: c.status,
      depositAmount: n(c.deposit_amount), depositPosted: n(c.deposit_posted), disconnectNotice: c.cut_notice ? { date: c.cut_notice.run_date, topUp: n(c.cut_notice.top_up) } : null,
      depositToReinstate: c.status === "active" && c.last_notice && n(c.last_notice.deposit_required) > n(c.deposit_amount) + 0.5 ? r2(n(c.last_notice.deposit_required) - n(c.deposit_amount)) : 0, noticeDate: c.last_notice?.run_date ?? null, depositReference: c.deposit_reference, depositDate: c.deposit_date, notes: c.notes,
      lastReading: c.last_reading === null ? null : n(c.last_reading), lastMonth: c.last_month, balance: bal.get(Number(c.id))?.balance ?? 0 })));
  });
  // The latest overdue notice as a WhatsApp message (click-to-send), with the bill PDF link.
  app.get("/api/water-billing/customers/:id/notice-whatsapp", W, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const s = await storage.getSettings() as any;
      const [c] = await sql`SELECT * FROM water_customers WHERE id = ${id}` as any[];
      if (!c) return res.status(404).json({ error: "Customer not found" });
      const [last] = await sql`SELECT run_date FROM water_disconnect_notices WHERE customer_id = ${id} AND deposit_required > 0 ORDER BY id DESC LIMIT 1` as any[];
      if (!last) return res.status(404).json({ error: "No overdue notice has been sent to this customer" });
      const rows = await sql`SELECT n.*, b.bill_number, b.due_date,
          (SELECT d.id FROM documents d WHERE d.category = 'water_bill' AND d.source_id = b.id AND d.doc_type = 'invoice' ORDER BY d.id DESC LIMIT 1) AS doc_id,
          (SELECT d.public_token FROM documents d WHERE d.category = 'water_bill' AND d.source_id = b.id AND d.doc_type = 'invoice' ORDER BY d.id DESC LIMIT 1) AS doc_token
        FROM water_disconnect_notices n JOIN water_bills b ON b.id = n.bill_id WHERE n.customer_id = ${id} AND n.run_date = ${last.run_date} ORDER BY b.id` as any[];
      const f = rows[0];
      const months = Math.max(1, Number(s.waterDepositMonths ?? 3)), day = Math.max(1, Number(s.waterDisconnectDay ?? 25));
      const parts = noticeParts({ hotel: s.hotelName || "The Chekata", c, bf: rows.map((r) => r.bill_number).join(", "), dueDate: f.due_date,
        applied: n(f.deposit_applied), balance: n(f.balance_after), left: n(f.deposit_left), required: n(f.deposit_required), topUp: n(f.top_up), months, day });
      const docs = rows.filter((r) => r.doc_id && r.doc_token).map((r) => `${baseUrl(req)}/api/public/documents/${r.doc_id}/pdf?token=${r.doc_token}`);
      const text = parts.join(" ") + payText(s, c) + (docs.length ? `\n\nView/download your bill (PDF): ${docs.join(" ")}` : "");
      res.json({ phone: c.phone, text, date: last.run_date });
    } catch (e) { fail(res, e); }
  });
  app.post("/api/water-billing/customers", W, async (req, res) => {
    try {
      const c = customerSchema.parse(req.body);
      if (!(await getTariff(c.tariffId))) return res.status(400).json({ error: "Choose a valid tariff." });
      if (c.meterNumber) { const [d] = await sql`SELECT account_no FROM water_customers WHERE LOWER(meter_number) = LOWER(${c.meterNumber}) LIMIT 1` as any[]; if (d) return res.status(409).json({ error: `Meter ${c.meterNumber} is already on account ${d.account_no}.` }); }
      const acc = await storage.getNextSequenceNumber("water_customer");
      const [row] = await sql`INSERT INTO water_customers (account_no, name, phone, email, location, meter_number, tariff_id, opening_reading, connection_date, status, deposit_amount, deposit_reference, deposit_date, notes, created_at)
        VALUES (${acc}, ${c.name}, ${c.phone || null}, ${c.email || null}, ${c.location || null}, ${c.meterNumber || null}, ${c.tariffId}, ${c.openingReading}, ${c.connectionDate || null}, ${c.status}, ${c.depositAmount}, ${c.depositReference || null}, ${c.depositDate || null}, ${c.notes || null}, ${Date.now()}) RETURNING *` as any[];
      res.status(201).json(row);
    } catch (e) { fail(res, e); }
  });
  app.patch("/api/water-billing/customers/:id", W, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const c = customerSchema.parse(req.body);
      if (!(await getTariff(c.tariffId))) return res.status(400).json({ error: "Choose a valid tariff." });
      if (c.meterNumber) { const [d] = await sql`SELECT account_no FROM water_customers WHERE LOWER(meter_number) = LOWER(${c.meterNumber}) AND id <> ${id} LIMIT 1` as any[]; if (d) return res.status(409).json({ error: `Meter ${c.meterNumber} is already on account ${d.account_no}.` }); }
      const [cur] = await sql`SELECT opening_reading FROM water_customers WHERE id = ${id}` as any[];
      if (!cur) return res.status(404).json({ error: "Customer not found" });
      const [hasReadings] = await sql`SELECT COUNT(*)::int AS c FROM water_readings WHERE customer_id = ${id}` as any[];
      if (hasReadings.c > 0 && Math.abs(n(cur.opening_reading) - c.openingReading) > 0.0001) return res.status(409).json({ error: "The opening reading can't change once readings have been entered." });
      const [row] = await sql`UPDATE water_customers SET name = ${c.name}, phone = ${c.phone || null}, email = ${c.email || null}, location = ${c.location || null}, meter_number = ${c.meterNumber || null},
        tariff_id = ${c.tariffId}, opening_reading = ${c.openingReading}, connection_date = ${c.connectionDate || null}, status = ${c.status}, deposit_amount = ${c.depositAmount},
        deposit_reference = ${c.depositReference || null}, deposit_date = ${c.depositDate || null}, notes = ${c.notes || null} WHERE id = ${id} RETURNING *` as any[];
      res.json(row);
    } catch (e) { fail(res, e); }
  });
  app.delete("/api/water-billing/customers/:id", W, async (req, res) => {
    const id = Number(req.params.id);
    const [u] = await sql`SELECT (SELECT COUNT(*) FROM water_readings WHERE customer_id = ${id})::int + (SELECT COUNT(*) FROM water_bill_payments WHERE customer_id = ${id})::int AS c` as any[];
    if (u.c > 0) return res.status(409).json({ error: "This customer has readings or payments, so they can't be deleted. Mark them disconnected instead." });
    await sql`DELETE FROM water_customers WHERE id = ${id}`;
    res.json({ ok: true });
  });

  // Customer leaving: the deposit pays the unpaid bills and the rest is refunded.
  app.get("/api/water-billing/customers/:id/closing", W, async (req, res) => {
    const [c] = await sql`SELECT * FROM water_customers WHERE id = ${Number(req.params.id)}` as any[];
    if (!c) return res.status(404).json({ error: "Customer not found" });
    res.json(await closingPlan(c));
  });
  app.post("/api/water-billing/customers/:id/close-account", W, async (req, res) => {
    try {
      const id = Number(req.params.id), by = who(req);
      const [first] = await sql`SELECT * FROM water_customers WHERE id = ${id}` as any[];
      if (!first) throw new ShopError("Customer not found", 404);
      const quick = await closingPlan(first);
      if (quick.blocked) throw new ShopError(quick.blocked, 409);
      const date = await moneyDate(req.body?.date), route = quick.refund > 0.004 ? await moneyRoute(req.body) : null;
      const done = await withFreeRef(route?.reference ?? null, () => oneAtATime(async () => {
        const [c] = await sql`SELECT * FROM water_customers WHERE id = ${id}` as any[], p = await closingPlan(c);
        if (p.blocked) throw new ShopError(p.blocked, 409);
        if (Math.abs(p.refund - quick.refund) > 0.004) throw new ShopError("The balance has just changed. Open this again and check the amounts.", 409);
        const { incomeId, liabilityId } = waterAccounts(await storage.getSettings());
        if ((p.applied > 0.004 || p.depositBack > 0.004) && !liabilityId) throw new ShopError("Choose the Deposits account in Tariffs first.", 409);
        if ((p.applied > 0.004 || p.advance > 0.004) && !incomeId) throw new ShopError("Choose the water income account in Settings, Receipts to Finance, first.", 409);
        await moneyDate(null); // the bills are paid from the deposit today, so this month must be open too
        const entry = (accountId: number, amount: number, label: string) => storage.postJournalEntry({ entryDate: date, description: label, sourceModule: "water-deposits", sourceId: id, createdBy: by, createdAt: Date.now() } as any,
          [{ accountId, debit: amount, credit: 0, description: label }, { accountId: route!.bank.glAccountId, debit: 0, credit: amount, description: `Paid from ${route!.bank.name}` }] as any);
        if (p.applied > 0.004) await applyDepositToBills(c, p.applied, by);
        if (p.depositBack > 0.004) {
          const j = await entry(liabilityId!, p.depositBack, `Water deposit refunded, ${c.account_no} ${c.name}`);
          await sql`INSERT INTO water_deposits (customer_id, amount, paid_on, payment_method, payment_reference, bank_account_id, journal_entry_id, recorded_by, created_at)
            VALUES (${id}, ${-p.depositBack}, ${date}, ${route!.method}, ${route!.reference}, ${route!.bank.id}, ${j.id}, ${by}, ${Date.now()})`;
        }
        if (p.advance > 0.004) {
          const j = await entry(incomeId!, p.advance, `Water advance refunded, ${c.account_no} ${c.name}`);
          // One transfer can cover both refunds, so its code is kept on the deposit part only.
          await sql`INSERT INTO water_bill_payments (customer_id, bill_id, amount, payment_method, payment_reference, allocation_json, paid_at, recorded_by, journal_entry_id)
            VALUES (${id}, ${null}, ${-p.advance}, ${route!.method}, ${p.depositBack > 0.004 ? null : route!.reference}, '[]', ${Date.now()}, ${by}, ${j.id})`;
          await reallocate(id);
        }
        await sql`UPDATE water_customers SET status = 'disconnected', closed_at = ${Date.now()}, deposit_amount = 0 WHERE id = ${id}`;
        return { c, p };
      }));
      const { c, p } = done, s = await storage.getSettings() as any;
      const parts = [p.applied > 0.004 ? `${kesExact(p.applied)} of your deposit paid your bills.` : "", p.refund > 0.004 ? `${kesExact(p.refund)} has been refunded to you${route?.reference ? ` (${route.reference})` : ""}.` : "", p.stillOwed > 0.5 ? `Balance still owing: ${kesExact(p.stillOwed)}.${payText(s, c)}` : "Nothing is owed."].filter(Boolean);
      const sms = c.phone ? await sendSms({ source: "Water account closed", settings: s, to: c.phone, message: `Dear ${firstName(c.name)}, your ${s.hotelName || "The Chekata"} water account ${c.account_no} is closed. ${parts.join(" ")}` }).catch(() => ({ ok: false })) : null;
      void officeAlert("water-sales", { category: "payment", title: `Water account closed: ${c.name}`, body: `${c.account_no}, by ${by}. Deposit used on bills ${kesExact(p.applied)}, refunded ${kesExact(p.refund)}${route ? ` from ${route.bank.name}` : ""}, still owed ${kesExact(p.stillOwed)}.`, linkPath: "/water-sales/metered" });
      res.json({ ...p, sms: !!sms?.ok });
    } catch (e: any) { res.status(e?.status ?? 400).json({ error: e?.message ?? "Couldn't close the account" }); }
  });

  // Statement
  app.get("/api/water-billing/customers/:id/statement", W, async (req, res) => {
    const st = await statement(Number(req.params.id));
    if (!st) return res.status(404).json({ error: "Customer not found" });
    res.json({ rows: st.rows, balance: st.balance, totalBilled: st.totalBilled, totalPaid: st.totalPaid });
  });
  app.get("/api/water-billing/customers/:id/statement/pdf", W, async (req, res) => {
    const st = await statement(Number(req.params.id));
    if (!st) return res.status(404).json({ error: "Customer not found" });
    const pdf = await statementPdf(st);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="water-statement-${st.customer.account_no}.pdf"`);
    res.send(pdf);
  });
  app.get("/api/water-billing/customers/:id/statement/excel", W, async (req, res) => {
    const st = await statement(Number(req.params.id));
    if (!st) return res.status(404).json({ error: "Customer not found" });
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Statement");
    ws.addRow([`Water statement — ${st.customer.name} (${st.customer.account_no})`]).font = { bold: true, size: 13 };
    ws.addRow([[st.customer.meter_number ? `Meter ${st.customer.meter_number}` : "", st.customer.location || "", st.customer.phone || ""].filter(Boolean).join(" · ")]);
    ws.addRow([]);
    const h = ws.addRow(["Date", "Reference", "Description", "Charges (KES)", "Payments (KES)", "Balance (KES)"]); h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2A2118" } };
    for (const r of st.rows) ws.addRow([r.date, r.ref, r.description, r.charges || null, r.payments || null, r.balance]);
    ws.addRow([]); ws.addRow(["", "", "Total billed", st.totalBilled]); ws.addRow(["", "", "Total paid", null, st.totalPaid]);
    ws.addRow(["", "", st.balance >= 0 ? "Balance due" : "In credit", null, null, Math.abs(st.balance)]).font = { bold: true };
    ws.columns = [{ width: 12 }, { width: 16 }, { width: 40 }, { width: 15, style: { numFmt: "#,##0.00" } }, { width: 15, style: { numFmt: "#,##0.00" } }, { width: 15, style: { numFmt: "#,##0.00" } }];
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="water-statement-${st.customer.account_no}.xlsx"`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  });

  // Late payment penalties for a date range (Water Sales → Metered customers → Penalties → Excel)
  app.get("/api/water-billing/penalties/excel", W, async (req, res) => {
    const isDay = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""));
    const from = isDay(req.query.from) ? String(req.query.from) : "0000-01-01";
    const to = isDay(req.query.to) ? String(req.query.to) : "9999-12-31";
    const rows = (await sql`SELECT b.*, c.name, c.account_no, c.phone FROM water_bills b JOIN water_customers c ON c.id = b.customer_id
      WHERE b.kind = 'penalty' AND b.bill_date <= ${to} ORDER BY b.bill_date, b.id` as any[]).filter((b) => daysOf(b).some((d) => d.on >= from && d.on <= to));
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Penalties");
    ws.addRow([`Water late payment penalties — ${from === "0000-01-01" ? "all dates" : `${prettyDate(from)} to ${prettyDate(to)}`}`]).font = { bold: true, size: 13 };
    ws.addRow([]);
    const styleHead = (r: any) => { r.font = { bold: true, color: { argb: "FFFFFFFF" } }; r.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2A2118" } }; };
    styleHead(ws.addRow(["Penalty no.", "Account", "Customer", "Phone", "On bill", "Bill due", "First day", "Last day", "Days", "Added in these dates (KES)", "Total penalty (KES)", "Paid (KES)", "Outstanding (KES)", "Status", "SMS", "Note"]));
    const wd = wb.addWorksheet("Day by day");
    styleHead(wd.addRow(["Date added", "For day", "Penalty no.", "Account", "Customer", "On bill", "Days late", "Rate %", "Unpaid base (KES)", "Added (KES)", "Status", "Note"]));
    let tot = 0, paid = 0, out = 0, waived = 0, added = 0;
    for (const b of rows) {
      const ch = (() => { try { return JSON.parse(b.charge_json); } catch { return {}; } })();
      const cancelled = b.status === "cancelled", days = daysOf(b), inRange = days.filter((d) => d.on >= from && d.on <= to), sorted = days.map((d) => d.day).sort();
      const o = cancelled ? 0 : Math.max(0, n(b.current_charges) - n(b.amount_paid)), here = r2(inRange.reduce((t, d) => t + n(d.amount), 0));
      if (cancelled) waived += n(b.current_charges); else { tot += n(b.current_charges); paid += n(b.amount_paid); out += o; added += here; }
      const status = cancelled ? "Waived" : b.status === "paid" ? "Paid" : b.status === "partially_paid" ? "Part paid" : "Unpaid";
      ws.addRow([b.bill_number, b.account_no, b.name, b.phone || "", ch.forBillNumber || "", ch.forDueDate || "", sorted[0], sorted[sorted.length - 1], days.length, cancelled ? 0 : here, n(b.current_charges), cancelled ? 0 : n(b.amount_paid), o, status, b.sms_status || "",
        cancelled ? (b.cancel_reason || "") : days.some((d) => d.catchUp) ? "Includes days held while a payment was checked, then rejected" : ""]);
      for (const d of inRange) wd.addRow([d.on, d.day, b.bill_number, b.account_no, b.name, ch.forBillNumber || "", d.daysLate || null, n(d.percent), n(d.base), n(d.amount), status, d.catchUp ? "Held while a payment was checked, then rejected" : ""]);
    }
    ws.addRow([]);
    ws.addRow(["", "", "Total, not counting waived", "", "", "", "", "", "", r2(added), r2(tot), r2(paid), r2(out)]).font = { bold: true };
    if (waived) ws.addRow(["", "", "Waived", "", "", "", "", "", "", null, r2(waived)]);
    const money = { numFmt: "#,##0.00" };
    ws.columns = [{ width: 13 }, { width: 10 }, { width: 28 }, { width: 14 }, { width: 13 }, { width: 12 }, { width: 12 }, { width: 12 }, { width: 7 }, { width: 25, style: money }, { width: 19, style: money }, { width: 12, style: money }, { width: 18, style: money }, { width: 10 }, { width: 12 }, { width: 44 }];
    wd.columns = [{ width: 12 }, { width: 12 }, { width: 13 }, { width: 10 }, { width: 28 }, { width: 13 }, { width: 9 }, { width: 8 }, { width: 18, style: money }, { width: 12, style: money }, { width: 10 }, { width: 44 }];
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="water-penalties-${from === "0000-01-01" ? "all" : `${from}-to-${to}`}.xlsx"`);
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  });

  // Readings for a month: every active customer (plus anyone already read that month)
  app.get("/api/water-billing/readings", W, async (req, res) => {
    const month = String(req.query.month ?? "");
    if (!isMonth(month)) return res.status(400).json({ error: "Choose a month." });
    res.json(await waterReadingRows(month));
  });
  app.put("/api/water-billing/readings", W, async (req, res) => {
    try { res.json(await saveWaterReadings(req.body, who(req))); } catch (e) { fail(res, e); }
  });
  // Photo of a meter → AI reads meter number + reading → matched to the registered meter. Nothing is saved
  // here except the photo; staff confirm, and Save readings attaches it via the returned token.
  app.post("/api/water-billing/scan", W, async (req, res) => {
    try {
      const body = z.object({ imageBase64: z.string().min(100), mimeType: z.enum(["image/jpeg", "image/png"]), customerId: z.number().int().nullable().optional() }).parse(req.body);
      res.json(await scanMeterPhoto({ kind: "water", imageBase64: body.imageBase64, mimeType: body.mimeType, targetId: body.customerId ?? null }));
    } catch (e: any) {
      if (e instanceof UploadValidationError) return res.status(400).json({ error: e.message });
      fail(res, e);
    }
  });

  app.delete("/api/water-billing/readings/:id", W, async (req, res) => {
    const [r] = await sql`SELECT r.*, b.status FROM water_readings r LEFT JOIN water_bills b ON b.id = r.bill_id WHERE r.id = ${Number(req.params.id)}` as any[];
    if (!r) return res.status(404).json({ error: "Reading not found" });
    if (r.bill_id && r.status !== "cancelled") return res.status(409).json({ error: "This reading has been billed. Cancel the bill first." });
    const [later] = await sql`SELECT 1 FROM water_readings WHERE customer_id = ${r.customer_id} AND id <> ${r.id} AND (reading_date > ${r.reading_date} OR (reading_date = ${r.reading_date} AND id > ${r.id})) LIMIT 1` as any[];
    if (later) return res.status(409).json({ error: "A later reading exists, so this one can't be removed." });
    await sql`DELETE FROM water_readings WHERE id = ${r.id}`;
    res.json({ ok: true });
  });

  // Bills
  app.get("/api/water-billing/bills", W, async (req, res) => {
    const month = isMonth(req.query.month) ? String(req.query.month) : null;
    const customerId = req.query.customerId ? Number(req.query.customerId) : null;
    const rows = await sql`SELECT b.*, c.name, c.account_no, c.phone, c.email, c.meter_number, c.location,
        (SELECT d.id FROM documents d WHERE d.category = 'water_bill' AND d.source_id = b.id AND d.doc_type = 'invoice' ORDER BY d.id DESC LIMIT 1) AS doc_id,
        (SELECT d.public_token FROM documents d WHERE d.category = 'water_bill' AND d.source_id = b.id AND d.doc_type = 'invoice' ORDER BY d.id DESC LIMIT 1) AS doc_token,
        (SELECT d.status FROM documents d WHERE d.category = 'water_bill' AND d.source_id = b.id AND d.doc_type = 'invoice' ORDER BY d.id DESC LIMIT 1) AS email_status
      FROM water_bills b JOIN water_customers c ON c.id = b.customer_id
      WHERE (${month}::text IS NULL OR b.period_month = ${month}) AND (${customerId}::int IS NULL OR b.customer_id = ${customerId})
      ORDER BY b.period_month DESC, c.name` as any[];
    const bal = await customerBalances();
    res.json(rows.map((b) => ({ id: b.id, billNumber: b.bill_number, customerId: b.customer_id, customerName: b.name, accountNo: b.account_no, phone: b.phone, email: b.email,
      meterNumber: b.meter_number, location: b.location, periodMonth: b.period_month, previousReading: n(b.previous_reading), currentReading: n(b.current_reading), consumption: n(b.consumption),
      tariffName: b.tariff_name, charge: JSON.parse(b.charge_json), currentCharges: n(b.current_charges), balanceBroughtForward: n(b.balance_brought_forward), totalDue: n(b.total_due),
      amountPaid: n(b.amount_paid), billDate: b.bill_date, dueDate: b.due_date, status: b.status, cancelReason: b.cancel_reason, smsStatus: b.sms_status, emailStatus: b.email_status,
      kind: b.kind ?? "water", penaltyForBillId: b.penalty_for_bill_id ?? null,
      documentId: b.doc_id, documentToken: b.doc_token, customerBalance: bal.get(Number(b.customer_id))?.balance ?? 0 })));
  });
  app.post("/api/water-billing/bills/raise", W, async (req, res) => {
    const key = "water-raise";
    if (inFlight.has(key)) return res.status(409).json({ error: "Bills are already being raised. Wait a moment." });
    inFlight.add(key);
    try {
      const body = z.object({ month: z.string(), billDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), customerIds: z.array(z.number().int()).optional() }).parse(req.body);
      if (!isMonth(body.month)) return res.status(400).json({ error: "Choose a month." });
      res.json(await raiseWaterBills({ month: body.month, billDate: body.billDate, customerIds: body.customerIds, by: who(req), base: baseUrl(req) }));
    } catch (e) { fail(res, e); }
    finally { inFlight.delete(key); }
  });
  app.post("/api/water-billing/bills/:id/resend", W, async (req, res) => {
    try {
      const [bill] = await sql`SELECT b.*, r.reading_date FROM water_bills b LEFT JOIN water_readings r ON r.id = b.reading_id WHERE b.id = ${Number(req.params.id)}` as any[];
      if (!bill || bill.status === "cancelled") return res.status(404).json({ error: "Bill not found" });
      if (bill.status === "paid") return res.status(409).json({ error: "This bill is paid, so it can't be sent again." });
      const [c] = await sql`SELECT * FROM water_customers WHERE id = ${bill.customer_id}` as any[];
      const [orig] = await sql`SELECT id FROM documents WHERE category = 'water_bill' AND source_id = ${bill.id} AND doc_type = 'invoice' ORDER BY id LIMIT 1` as any[];
      const doc = orig ? await (async () => { const d = await storage.getDocument(orig.id); const p = JSON.parse(d!.payloadJson); return issueDocument(storage, { ...p, resendOf: orig.id, recipientEmail: c.email || p.recipientEmail }); })() : await issueBillDocument(bill, c);
      let sms = "skipped";
      const settings = await storage.getSettings() as any;
      if (req.body?.sms && c.phone) {
        const pdfUrl = doc?.id && doc?.publicToken ? `${baseUrl(req)}/api/public/documents/${doc.id}/pdf?token=${doc.publicToken}` : null;
        const s = await sendSms({ source: "Water bill", settings, to: c.phone, message: billSms(settings, bill, c, pdfUrl) }).catch((e: any) => ({ ok: false, error: e?.message }));
        sms = s.ok ? "sent" : `failed: ${(s as any).error ?? ""}`;
        await sql`UPDATE water_bills SET sms_status = ${sms} WHERE id = ${bill.id}`;
      }
      res.json({ email: doc.status, errorMessage: doc.errorMessage, sms });
    } catch (e) { fail(res, e); }
  });
  app.post("/api/water-billing/bills/:id/cancel", W, async (req, res) => {
    try {
      const reason = String(req.body?.reason ?? "").trim();
      if (!reason) return res.status(400).json({ error: "Give a reason for cancelling." });
      const [bill] = await sql`SELECT * FROM water_bills WHERE id = ${Number(req.params.id)}` as any[];
      if (!bill) return res.status(404).json({ error: "Bill not found" });
      if (bill.status === "cancelled") return res.status(409).json({ error: "Already cancelled." });
      // A penalty can be waived at any time; a water bill only if no later water bill continues from it.
      const [later] = bill.kind === "penalty" ? [] : await sql`SELECT bill_number FROM water_bills WHERE customer_id = ${bill.customer_id} AND kind = 'water' AND status <> 'cancelled' AND (period_month > ${bill.period_month} OR (period_month = ${bill.period_month} AND id > ${bill.id})) LIMIT 1` as any[];
      if (later) return res.status(409).json({ error: `Bill ${later.bill_number} was raised after this one. Cancel the later bill first.` });
      const [c] = await sql`SELECT * FROM water_customers WHERE id = ${bill.customer_id}` as any[];
      // Cancelling a water bill also cancels the late payment penalty charged on it.
      const linked = bill.kind === "penalty" ? [] : await sql`SELECT * FROM water_bills WHERE penalty_for_bill_id = ${bill.id} AND status <> 'cancelled'` as any[];
      const why = (b: any) => b.id === bill.id ? reason : `Water bill ${bill.bill_number} cancelled: ${reason}`;
      for (const b of [bill, ...linked]) await sql`UPDATE water_bills SET status = 'cancelled', cancel_reason = ${why(b)}, amount_paid = 0 WHERE id = ${b.id}`;
      await reallocate(Number(bill.customer_id)); // any payment on it stays on the account as credit
      for (const b of [bill, ...linked]) if (n(b.current_charges) > 0) {
        await issueCreditNote(storage, { category: "water_bill", sourceId: b.id, requestedAmount: n(b.current_charges), reason: why(b), recipientName: c.name, recipientEmail: c.email || null,
          currentCreditedAmount: 0, totalAmount: n(b.current_charges), amountPaid: 0, lineItemLabel: b.kind === "penalty" ? `Late payment penalty ${b.bill_number} waived` : `Water bill ${b.bill_number} cancelled` }).catch(() => null);
      }
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // A pasted payment clears the pending consumption bills first; anything left goes to the deposit the customer
  // has been asked to reinstate (e.g. after the deposit was used on a bill). Never more than the message shows.
  async function postBillsThenDeposit(a: { customerId: number; amount: number; cap: number; method: string; reference: string; by: string; claimId: number; paidAt: any; base: string }) {
    const due = await balanceOf(a.customerId);
    const shortfall = await depositShortfall(a.customerId);
    if (!(a.amount > 0)) throw new HttpError(400, "Enter the amount received.");
    if (a.cap > 0 && a.amount > a.cap + 0.5) throw new HttpError(400, `That is more than the message amount of ${kesExact(a.cap)}.`);
    // 1) pending bills, 2) deposit still to reinstate, 3) the rest stays on the account as an advance.
    const billPart = r2(Math.min(a.amount, Math.max(0, due)));
    const depositPart = r2(Math.min(a.amount - billPart, Math.max(0, shortfall)));
    const accountPart = r2(a.amount - depositPart);
    const out = accountPart > 0.004 ? await postWaterPayment({ customerId: a.customerId, amount: accountPart, method: a.method, reference: a.reference, by: a.by, claimId: a.claimId, allowAdvance: true, toDeposit: depositPart, paidAt: a.paidAt }) : null;
    let deposit: any = null;
    if (depositPart > 0.004) {
      const paidOn = a.paidAt ? new Date(Number(a.paidAt) + TZ).toISOString().slice(0, 10) : today();
      deposit = await recordWaterDeposit({ customerId: a.customerId, amount: depositPart, paymentMethod: a.method, paymentReference: a.reference, paidOn: paidOn > today() ? today() : paidOn, sharedReference: true }, a.by, a.base);
    }
    return { due, out, deposit, advance: r2(accountPart - billPart) };
  }
  // Pasted M-Pesa messages waiting for the office
  app.get("/api/water-billing/payment-claims", W, async (req, res) => {
    const status = ["pending", "confirmed", "rejected"].includes(String(req.query.status)) ? String(req.query.status) : null;
    const rows = await listWaterPaymentClaims({ status, limit: 200 });
    const bal = await customerBalances();
    const dep = new Map<number, number>();
    for (const r of rows) if (r.status === "pending" && !dep.has(Number(r.customerId))) dep.set(Number(r.customerId), await depositShortfall(Number(r.customerId)));
    res.json(rows.map((r) => ({ ...r, balance: bal.get(Number(r.customerId))?.balance ?? 0, depositToReinstate: dep.get(Number(r.customerId)) ?? 0 })));
  });
  app.post("/api/water-billing/payment-claims/:id/confirm", W, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const [cl] = await sql`SELECT * FROM water_payment_claims WHERE id = ${id}` as any[];
      if (!cl) return res.status(404).json({ error: "Not found" });
      if (cl.status !== "pending") return res.status(409).json({ error: `Already ${cl.status}.` });
      const customerId = req.body?.customerId ? Number(req.body.customerId) : Number(cl.customer_id);
      const amount = req.body?.amount !== undefined ? Number(req.body.amount) : n(cl.amount);
      // Claim it first so two office users can't post it twice.
      const [mine] = await sql`UPDATE water_payment_claims SET status = 'posting' WHERE id = ${id} AND status = 'pending' RETURNING id` as any[];
      if (!mine) return res.status(409).json({ error: "Someone else is confirming this payment." });
      try {
        const { due, out, deposit, advance } = await postBillsThenDeposit({ customerId, amount, cap: n(cl.amount), method: isMpesaMessage(cl.raw_message) ? "mpesa" : "bank_transfer", reference: cl.payment_reference, by: who(req), claimId: id, paidAt: cl.paid_at, base: baseUrl(req) });
        const note = [String(req.body?.note ?? "").trim(), deposit ? `${kesExact(deposit.amount)} to deposit` : ""].filter(Boolean).join(" · ") || null;
        await sql`UPDATE water_payment_claims SET status = 'confirmed', customer_id = ${customerId}, reviewed_by = ${who(req)}, reviewed_at = ${Date.now()}, payment_id = ${out?.paymentId ?? null}, posted_amount = ${r2((out?.amount ?? 0) + (deposit?.amount ?? 0))},
          review_note = ${note} WHERE id = ${id}`;
        res.json({ ...(out ?? { ok: true, amount: 0, balance: due }), depositAmount: deposit?.amount ?? 0, depositTotal: deposit?.total ?? null, advance });
      } catch (e: any) {
        await sql`UPDATE water_payment_claims SET status = 'pending' WHERE id = ${id} AND status = 'posting'`;
        res.status(e?.status ?? 400).json({ error: e?.message ?? "Failed" });
      }
    } catch (e) { fail(res, e); }
  });
  app.post("/api/water-billing/payment-claims/:id/reject", W, async (req, res) => {
    const reason = String(req.body?.reason ?? "").trim();
    if (reason.length < 3) return res.status(400).json({ error: "Give a reason for rejecting." });
    const [r] = await sql`UPDATE water_payment_claims SET status = 'rejected', reviewed_by = ${who(req)}, reviewed_at = ${Date.now()}, review_note = ${reason}
      WHERE id = ${Number(req.params.id)} AND status = 'pending' RETURNING *` as any[];
    if (!r) return res.status(409).json({ error: "This payment is no longer pending." });
    const { notifyUserByFullName } = await import("./director");
    void notifyUserByFullName(r.submitted_by, { category: "system", title: `Water payment ${r.payment_reference} rejected`, body: reason, linkPath: "/meter-readings" });
    res.json({ ok: true });
  });

  // Daily reminders and late payment penalties
  app.get("/api/water-billing/reminders", W, async (_req, res) => {
    const rows = await sql`SELECT l.*, c.name, c.account_no FROM water_reminder_log l JOIN water_customers c ON c.id = l.customer_id
      WHERE l.run_date >= ${addDays(today(), -13)} ORDER BY l.run_date DESC, c.name` as any[];
    res.json(rows.map((r) => ({ date: r.run_date, customerId: r.customer_id, customer: r.name, accountNo: r.account_no, balance: n(r.balance), sms: r.sms_status, email: r.email_status })));
  });
  app.post("/api/water-billing/reminders/run", W, async (req, res) => {
    const key = "water-daily";
    if (inFlight.has(key)) return res.status(409).json({ error: "Reminders are already going out. Wait a moment." });
    inFlight.add(key);
    try { res.json(await runWaterDaily(baseUrl(req), { reminders: true })); }
    catch (e) { fail(res, e); }
    finally { inFlight.delete(key); }
  });

  // Office: paste a customer's M-Pesa or bank message and post it straight away (same checks as meter readers' pastes).
  app.post("/api/water-billing/payment-message/check", W, async (req, res) => {
    try {
      const [c] = await sql`SELECT * FROM water_customers WHERE id = ${Number(req.body?.customerId)}` as any[];
      const r = await checkPaymentMessage(String(req.body?.message ?? "").slice(0, 1500), c ?? null);
      res.json({ code: r.parsed.code, amount: r.parsed.amount, paidAtText: r.parsed.paidAtText, payer: r.parsed.counterpartyName, method: r.method,
        balance: c ? await balanceOf(Number(c.id)) : null, depositToReinstate: c ? await depositShortfall(Number(c.id)) : 0, checks: r.checks, blocked: r.blocked.length > 0 });
    } catch (e) { fail(res, e); }
  });
  app.post("/api/water-billing/payment-message/post", W, async (req, res) => {
    const text = String(req.body?.message ?? "").trim().slice(0, 1500);
    const customerId = Number(req.body?.customerId);
    let claimId: number | null = null;
    try {
      if (!text) return res.status(400).json({ error: "Paste the M-Pesa or bank message." });
      const [c] = await sql`SELECT * FROM water_customers WHERE id = ${customerId}` as any[];
      if (!c) return res.status(404).json({ error: "Choose the customer." });
      const r = await checkPaymentMessage(text, c);
      if (r.blocked.length) return res.status(400).json({ error: r.blocked.map((b) => `${b.label}: ${b.detail}`).join(". ") });
      const p = r.parsed;
      const amount = req.body?.amount !== undefined && req.body?.amount !== null ? Number(req.body.amount) : n(p.amount);
      // Kept as a confirmed paste (message on record, reference reserved) so the same message can't be posted twice.
      const [row] = await sql`INSERT INTO water_payment_claims (customer_id, raw_message, payment_reference, amount, paid_at, payer_name, recipient, account, checks_json, status, submitted_by, submitted_at)
        VALUES (${customerId}, ${text}, ${p.code}, ${p.amount}, ${p.paidAt}, ${p.counterpartyName}, ${p.recipient}, ${p.account}, ${JSON.stringify(r.checks)}, 'posting', ${who(req)}, ${Date.now()})
        ON CONFLICT (payment_reference) DO NOTHING RETURNING id` as any[];
      if (!row) return res.status(409).json({ error: duplicateRefMessage(p.code, "a water payment already pasted") });
      claimId = Number(row.id);
      const { due, out, deposit, advance } = await postBillsThenDeposit({ customerId, amount, cap: n(p.amount), method: r.method, reference: p.code!, by: who(req), claimId, paidAt: p.paidAt, base: baseUrl(req) });
      await sql`UPDATE water_payment_claims SET status = 'confirmed', reviewed_by = ${who(req)}, reviewed_at = ${Date.now()}, payment_id = ${out?.paymentId ?? null}, posted_amount = ${r2((out?.amount ?? 0) + (deposit?.amount ?? 0))},
        review_note = ${deposit ? `Pasted and posted by the office · ${kesExact(deposit.amount)} to deposit` : "Pasted and posted by the office"} WHERE id = ${claimId}`;
      res.status(201).json({ ...(out ?? { ok: true, amount: 0, balance: due }), reference: p.code, depositAmount: deposit?.amount ?? 0, depositTotal: deposit?.total ?? null, advance });
    } catch (e: any) {
      if (claimId) await sql`DELETE FROM water_payment_claims WHERE id = ${claimId} AND status = 'posting'`.catch(() => null);
      res.status(e?.status ?? 400).json({ error: e?.message ?? "Failed" });
    }
  });

  // Payments — on the customer's account, applied oldest bill first.
  app.post("/api/water-billing/customers/:id/record-payment", W, async (req, res) => {
    try {
      const [billed] = await sql`SELECT 1 FROM water_bills WHERE customer_id = ${Number(req.params.id)} AND status <> 'cancelled' LIMIT 1` as any[];
      if (!billed) return res.status(409).json({ error: "This account has no bill yet. Record the money with the Deposit button instead." });
      const r = await postWaterPayment({ customerId: Number(req.params.id), amount: Number(req.body?.amount), method: String(req.body?.paymentMethod ?? ""), reference: req.body?.paymentReference, by: who(req), allowAdvance: true,
        paidAt: /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.paidOn ?? "")) && String(req.body.paidOn) < today() ? Date.parse(`${req.body.paidOn}T12:00:00+03:00`) : null });
      res.status(201).json(r);
    } catch (e: any) { res.status(e?.status ?? 400).json({ error: e?.message ?? "Failed" }); }
  });
  // Reverse a payment recorded in error: kept on record as "Reversed", the bills owe again, the receipt
  // stops counting as money received, its Finance journal (if posted) is cancelled and the reference is freed.
  app.post("/api/water-billing/payments/:id/reverse", W, async (req, res) => {
    try {
      const reason = String(req.body?.reason ?? "").trim();
      if (reason.length < 3) return res.status(400).json({ error: "Give a reason for reversing this payment." });
      const [p] = await sql`SELECT * FROM water_bill_payments WHERE id = ${Number(req.params.id)}` as any[];
      if (!p) return res.status(404).json({ error: "Payment not found" });
      if (p.status === "reversed") return res.status(409).json({ error: "This payment is already reversed." });
      const [c] = await sql`SELECT * FROM water_customers WHERE id = ${p.customer_id}` as any[];
      const receiptNo = `${c?.account_no}-P${p.id}`;
      const docs = await sql`SELECT id FROM documents WHERE doc_type = 'receipt' AND category = 'water_bill' AND payload_json::jsonb ->> 'customDocNumber' = ${receiptNo}` as any[];
      const docIds = docs.map((d) => Number(d.id));
      const jes = docIds.length ? await sql`SELECT id FROM journal_entries WHERE source_module = 'receipts' AND status = 'posted' AND source_id IN ${sql(docIds)}` as any[] : [];
      // Check every journal can be cancelled before changing anything.
      for (const j of jes) {
        const e = await storage.getJournalEntry(Number(j.id));
        const period = e?.periodId ? await storage.getAccountingPeriod(e.periodId) : null;
        if (period && period.status === "closed") return res.status(409).json({ error: `This payment is already in Finance, in the closed period "${period.name}". Reopen that period (Finance & Accounting → Accounting periods) to reverse it.` });
      }
      if (p.journal_entry_id) {
        const e = await storage.getJournalEntry(Number(p.journal_entry_id));
        const period = e?.periodId ? await storage.getAccountingPeriod(e.periodId) : null;
        if (period && period.status === "closed") return res.status(409).json({ error: `This deposit use is already in Finance, in the closed period "${period.name}". Reopen that period (Finance & Accounting → Accounting periods) to reverse it.` });
      }
      const by = who(req);
      for (const j of jes) await storage.cancelJournalEntry(Number(j.id), by, `Water payment ${receiptNo} reversed: ${reason}`);
      if (p.payment_method !== "deposit" && n(p.amount) < 0 && p.journal_entry_id) await storage.cancelJournalEntry(Number(p.journal_entry_id), by, `Advance refund ${receiptNo} undone: ${reason}`);
      if (p.payment_method === "deposit") { // deposit applied on the disconnection day: the deposit is held again
        if (p.journal_entry_id) await storage.cancelJournalEntry(Number(p.journal_entry_id), by, `Deposit use ${receiptNo} reversed: ${reason}`);
        const [d] = await sql`SELECT id FROM water_deposits WHERE customer_id = ${p.customer_id} AND payment_method = 'applied' AND status = 'posted' AND ABS(amount + ${n(p.amount)}) < 0.01
          AND (journal_entry_id IS NOT DISTINCT FROM ${p.journal_entry_id ?? null}) ORDER BY id DESC LIMIT 1` as any[];
        if (d) await sql`UPDATE water_deposits SET status = 'cancelled', cancel_reason = ${`Deposit use reversed: ${reason}`}, cancelled_by = ${by}, cancelled_at = ${Date.now()} WHERE id = ${d.id}`;
        await sql`UPDATE water_customers SET deposit_amount = deposit_amount + ${n(p.amount)} WHERE id = ${p.customer_id}`;
      }
      for (const id of docIds) await sql`UPDATE documents SET payload_json = (payload_json::jsonb || ${JSON.stringify({ reversed: true, reversedReason: reason })}::jsonb)::text WHERE id = ${id}`;
      await sql`UPDATE water_bill_payments SET status = 'reversed', reverse_reason = ${reason}, reversed_by = ${by}, reversed_at = ${Date.now()},
        void_reference = payment_reference, payment_reference = NULL WHERE id = ${p.id}`;
      // A payment confirmed from a pasted message: the message's code is freed too so the money can be posted correctly.
      await sql`UPDATE water_payment_claims SET status = 'rejected', review_note = ${`Payment reversed: ${reason}`}, payment_reference = ${`REV-${p.id}-`} || payment_reference WHERE payment_id = ${p.id}`;
      await reallocate(Number(p.customer_id));
      res.json({ ok: true, amount: n(p.amount), balance: await balanceOf(Number(p.customer_id)), journalsCancelled: jes.length });
    } catch (e: any) { res.status(e?.status ?? 400).json({ error: e?.message ?? "Failed" }); }
  });
  app.get("/api/water-billing/customers/:id/payments", W, async (req, res) => {
    res.json(await sql`SELECT * FROM water_bill_payments WHERE customer_id = ${Number(req.params.id)} ORDER BY paid_at DESC` as any[]);
  });

  // Summary + Excel report
  app.get("/api/water-billing/summary", W, async (req, res) => {
    const month = isMonth(req.query.month) ? String(req.query.month) : today().slice(0, 7);
    const [cust] = await sql`SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active, COUNT(*)::int AS total FROM water_customers` as any[];
    const [rd] = await sql`SELECT COUNT(DISTINCT customer_id)::int AS read, COUNT(*) FILTER (WHERE bill_id IS NOT NULL AND EXISTS (SELECT 1 FROM water_bills b WHERE b.id = bill_id AND b.status <> 'cancelled'))::int AS billed, COALESCE(SUM(consumption),0) AS m3 FROM water_readings WHERE period_month = ${month}` as any[];
    const [bl] = await sql`SELECT COALESCE(SUM(current_charges),0) AS billed, COALESCE(SUM(amount_paid),0) AS paid FROM water_bills WHERE period_month = ${month} AND status <> 'cancelled'` as any[];
    const bal = await customerBalances();
    const [overdue] = await sql`SELECT COALESCE(SUM(current_charges - amount_paid),0) AS amt, COUNT(DISTINCT customer_id)::int AS customers FROM water_bills WHERE status IN ('unpaid','partially_paid') AND due_date < ${today()}` as any[];
    res.json({ month, activeCustomers: cust.active, customers: cust.total, readings: rd.read, billed: rd.billed, consumption: n(rd.m3), billedAmount: n(bl.billed), paidOnMonth: n(bl.paid),
      outstanding: r2(Array.from(bal.values()).reduce((t, b) => t + Math.max(0, b.balance), 0)), overdue: n(overdue.amt), overdueCustomers: overdue.customers });
  });
  app.get("/api/water-billing/report/excel", W, async (req, res) => {
    const from = isMonth(req.query.from) ? String(req.query.from) : today().slice(0, 7);
    const to = isMonth(req.query.to) ? String(req.query.to) : from;
    const settings = await storage.getSettings();
    const buf = await excelReport(from <= to ? from : to, from <= to ? to : from, settings.hotelName || "The Chekata");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="water-billing-${from}-to-${to}.xlsx"`);
    res.send(buf);
  });
}

export type { WaterBand };
