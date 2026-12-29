// One list of every customer invoice with its LIVE balance. Amounts come from the bill or booking itself, not from the
// PDF, so payments, credit notes and cancellations show at once. Resent copies never add a second row.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { loadGroups } from "./groups";
import type { Group } from "@shared/booking-lines";
import { requireModule } from "./auth";
import { penaltyDays } from "@shared/water-penalty";
import { filterInvoices, invoiceTotals, INVOICE_STATUSES, INVOICE_TYPES, type CustomerInvoice, type InvoiceFilter, type InvoiceStatus, type InvoiceType } from "@shared/customer-invoices";

const n = (v: unknown) => Number(v) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;
const TZ = 3 * 3600_000;
const dayOf = (ms: unknown) => new Date(Number(ms) + TZ).toISOString().slice(0, 10);
const today = () => dayOf(Date.now());
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const pretty = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const penaltyDetails = (b: any) => { let c: any = {}; try { c = JSON.parse(b.charge_json); } catch { /* old row */ } const k = penaltyDays(c, { billDate: b.bill_date, amount: n(b.current_charges) }).length;
  return `${b.account_no} · ${c.forBillNumber ? `on ${c.forBillNumber}` : monthName(b.period_month)} · ${k} day${k === 1 ? "" : "s"}`; };

type Doc = { id: number; category: string; number: string; created: number; name: string | null; email: string | null; amount: number; label: string };
type Raw = { type: InvoiceType; id: number; number: string; customer: string | null; phone?: string | null; email?: string | null; details: string; date: string; dueDate?: string | null;
  total: number; paid: number; credited?: number; cancelled?: boolean; closedUnpaid?: boolean; doc?: Doc; noEmail?: boolean };

function row(r: Raw): CustomerInvoice {
  let credited = r2(r.credited ?? 0);
  let balance = r.cancelled ? 0 : r2(Math.max(0, r.total - r.paid - credited));
  if (r.closedUnpaid) { credited = r2(credited + balance); balance = 0; }
  const status: InvoiceStatus = r.cancelled ? "cancelled" : r.closedUnpaid ? "closed_unpaid"
    : balance <= 0.004 ? (credited > 0.004 && r.paid <= 0.004 ? "credited" : "paid")
    : r.dueDate && r.dueDate < today() ? "overdue" : r.paid > 0.004 ? "part_paid" : "unpaid";
  return { key: `${r.type}-${r.id}`, number: r.number, type: r.type, customer: (r.customer ?? "").trim() || "—", phone: r.phone || null, email: r.email || null, details: r.details, date: r.date, dueDate: r.dueDate || null,
    total: r2(r.total), paid: r2(r.paid), credited, balance, status, documentId: r.doc?.id ?? null, canEmail: !!r.doc && !r.noEmail };
}

export async function listCustomerInvoices(): Promise<CustomerInvoice[]> {
  const [docRows, water, rent, rooms, halls, seats, bills, booked] = await Promise.all([
    sql`SELECT id, category, source_id, recipient_name, recipient_email, amount, created_at, payload_json FROM documents WHERE doc_type = 'invoice' ORDER BY id`,
    sql`SELECT b.*, c.name, c.account_no, c.phone, c.email FROM water_bills b JOIN water_customers c ON c.id = b.customer_id`,
    sql`SELECT i.*, t.name, t.phone, t.email, s.shop_number, j.entry_date FROM rent_invoices i LEFT JOIN tenancy_leases l ON l.id = i.lease_id
      LEFT JOIN tenants t ON t.id = l.tenant_id LEFT JOIN shops s ON s.id = l.shop_id LEFT JOIN journal_entries j ON j.id = i.journal_entry_id`,
    sql`SELECT b.*, r.name AS room_name FROM accommodation_bookings b LEFT JOIN rooms r ON r.id = b.room_id`,
    sql`SELECT b.*, f.name AS facility_name FROM facility_bookings b LEFT JOIN facilities f ON f.id = b.facility_id`,
    sql`SELECT b.*, s.name AS show_name, s.show_date FROM movie_seat_bookings b LEFT JOIN movie_shows s ON s.id = b.show_id ORDER BY b.id`,
    // A bill charged to a room keeps only what was paid at the outlet; the rest is on the room's invoice.
    sql`SELECT c.*, SUM(CASE WHEN o.status = 'room_posted' THEN o.amount_paid ELSE o.total_amount - o.credited_amount END) AS total,
      SUM(o.amount_paid) AS paid, BOOL_AND(o.status IN ('closed_unpaid','paid')) AND BOOL_OR(o.status = 'closed_unpaid') AS closed_unpaid
      FROM pos_customers c JOIN orders o ON o.customer_id = c.id AND o.status <> 'cancelled' GROUP BY c.id`,
    loadGroups(),
  ]) as any[][];

  // Latest PDF for each bill or booking, numbered exactly as printed on it.
  const docs = new Map<string, Doc>(), first = new Map<string, number>();
  for (const d of docRows) {
    let p: any = {}; try { p = JSON.parse(d.payload_json || "{}"); } catch { /* old row */ }
    const k = `${d.category}:${d.source_id}`;
    if (!first.has(k)) first.set(k, Number(d.created_at));
    docs.set(k, { id: Number(d.id), category: d.category, number: p.customDocNumber ?? `INV-${String(d.source_id).padStart(5, "0")}`, created: first.get(k)!, name: d.recipient_name, email: d.recipient_email, amount: n(p.totalAmount ?? d.amount), label: String(p.lineItems?.[0]?.label ?? "") });
  }
  const doc = (category: string, id: unknown) => docs.get(`${category}:${Number(id)}`);
  const out: CustomerInvoice[] = [];

  for (const b of water) out.push(row({ type: b.kind === "penalty" ? "penalty" : "water", id: Number(b.id), number: b.bill_number, customer: b.name, phone: b.phone, email: b.email,
    details: b.kind === "penalty" ? penaltyDetails(b) : `${b.account_no} · ${monthName(b.period_month)}`, date: b.bill_date, dueDate: b.due_date,
    total: n(b.current_charges), paid: n(b.amount_paid), cancelled: b.status === "cancelled", doc: doc("water_bill", b.id) }));

  for (const i of rent) out.push(row({ type: i.invoice_kind === "electricity" ? "electricity" : "rent", id: Number(i.id), number: i.invoice_number, customer: i.name, phone: i.phone, email: i.email,
    details: `Shop ${i.shop_number ?? ""} · ${monthName(i.period_month)}`, date: i.entry_date ?? dayOf(i.created_at), dueDate: i.due_date,
    total: n(i.total_amount), paid: n(i.amount_paid), cancelled: i.status === "cancelled", doc: doc("tenancy", i.id), noEmail: i.shpms_invoice_id != null }));

  // Bookings and restaurant bills are listed once an invoice has been issued for them.
  // A group has one invoice for all its rooms, halls and extras.
  for (const g of booked as Group[]) { const d = doc("group_bill", g.id); if (!d) continue;
    out.push(row({ type: "group", id: g.id, number: g.number, customer: g.name, phone: g.phone, email: g.email, details: `${[[g.rooms, "room"], [g.halls, "hall"], [g.extras, "extra"]].map(([l, w]) => [(l as any[]).filter((x) => x.status !== "cancelled").length, w] as const).filter(([k]) => k).map(([k, w]) => `${k} ${w}${k === 1 ? "" : "s"}`).join(", ") || "Everything cancelled"}${g.first ? ` · ${pretty(g.first)}${g.last !== g.first ? ` to ${pretty(g.last!)}` : ""}` : ""}`,
      date: dayOf(d.created), total: g.total, paid: g.paid, cancelled: g.cancelled, doc: d })); }
  for (const b of rooms) { const d = doc("accommodation", b.id); if (!d) continue;
    if (b.group_id) { // only what the guest owes himself
      if (b.guest_extras && n(b.pos_charges) > 0) out.push(row({ type: "room", id: Number(b.id), number: d.number, customer: b.guest_name, phone: b.guest_phone, email: b.guest_email, details: `${b.room_name ?? "Room"} · items charged to the room · ${b.group_name}`, date: dayOf(d.created), total: n(b.pos_charges), paid: n(b.guest_paid), cancelled: b.status === "cancelled" }));
      continue; }
    out.push(row({ type: "room", id: Number(b.id), number: d.number, customer: b.guest_name, phone: b.guest_phone, email: b.guest_email,
      details: `${b.room_name ?? "Room"} · ${pretty(b.check_in)} to ${pretty(b.check_out)}${n(b.pos_charges) > 0 ? " · includes bar, restaurant or shop charges" : ""}`, date: dayOf(d.created),
      total: n(b.total_amount), paid: n(b.amount_paid), credited: n(b.credited_amount), cancelled: b.status === "cancelled", doc: d })); }
  for (const b of halls) { const d = doc("facility", b.id); if (!d || b.group_id) continue;
    out.push(row({ type: "facility", id: Number(b.id), number: d.number, customer: b.client_name, phone: b.client_phone, email: b.client_email,
      details: `${b.facility_name ?? "Facility"} · ${pretty(b.event_date)}`, date: dayOf(d.created),
      total: n(b.total_amount), paid: n(b.amount_paid), credited: n(b.credited_amount), cancelled: b.status === "cancelled", doc: d })); }

  // Seats bought together share one invoice.
  const groups = new Map<string, any[]>();
  for (const s of seats) groups.set(s.booking_ref, [...(groups.get(s.booking_ref) ?? []), s]);
  for (const g of Array.from(groups.values())) {
    const d = g.map((s) => doc("movie", s.id)).find(Boolean); if (!d) continue;
    const live = g.filter((s) => s.status !== "cancelled"), list = live.length ? live : g, sum = (k: string) => list.reduce((t: number, s: any) => t + n(s[k]), 0);
    const shows = Array.from(new Set(list.map((s) => s.show_name ?? "Movie")));
    out.push(row({ type: "movie", id: Number(g[0].id), number: d.number, customer: g[0].guest_name, phone: g[0].guest_phone, email: g[0].guest_email,
      details: `${shows.join(", ")} · ${list.length} seat${list.length === 1 ? "" : "s"}${list[0].show_date ? ` · ${pretty(list[0].show_date)}` : ""}`, date: dayOf(d.created),
      total: sum("ticket_price"), paid: sum("amount_paid"), credited: sum("credited_amount"), cancelled: !live.length, doc: d }));
  }
  for (const c of bills) { const d = doc("pos_bill", c.id); if (!d || !(n(c.total) > 0)) continue;
    out.push(row({ type: "bill", id: Number(c.id), number: c.customer_no, customer: c.name || c.customer_no, phone: c.phone, email: c.email, details: c.table_name || "Bar & Restaurant", date: dayOf(d.created),
      total: n(c.total), paid: n(c.paid), closedUnpaid: !!c.closed_unpaid, doc: d })); }

  // An invoice whose booking was later deleted stays on the list, as cancelled.
  const KIND: Record<string, [InvoiceType, Set<string>]> = {
    accommodation: ["room", new Set(rooms.map((b) => String(b.id)))], facility: ["facility", new Set(halls.map((b) => String(b.id)))], movie: ["movie", new Set(seats.map((b) => String(b.id)))],
  };
  for (const [k, d] of Array.from(docs)) {
    const kind = KIND[d.category], id = k.split(":")[1]; if (!kind || kind[1].has(id)) continue;
    out.push(row({ type: kind[0], id: Number(id), number: d.number, customer: d.name, email: d.email, details: [d.label, "booking deleted"].filter(Boolean).join(" · "), date: dayOf(d.created), total: d.amount, paid: 0, cancelled: true, doc: d }));
  }

  return out.sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number));
}

/** Ids of invoice documents that are fully paid, including every resent copy. Paid invoices are never sent again. */
export async function paidInvoiceDocIds(): Promise<Set<number>> {
  const [list, docs] = await Promise.all([
    listCustomerInvoices(),
    sql`SELECT id, category, source_id, payload_json FROM documents WHERE doc_type = 'invoice'` as unknown as Promise<any[]>,
  ]);
  const status = new Map(list.filter((r) => r.documentId).map((r) => [r.documentId!, r.status]));
  const key = (d: any) => `${d.category}:${d.source_id}`;
  const byBill = new Map<string, InvoiceStatus>();
  for (const d of docs) { const s = status.get(Number(d.id)); if (s) byBill.set(key(d), s); }
  const out = new Set<number>();
  for (const d of docs) {
    const s = byBill.get(key(d));
    if (s) { if (s === "paid") out.add(Number(d.id)); continue; }
    // Not on the live list (e.g. bulk water): go by what the invoice itself says was paid.
    let p: any = {}; try { p = JSON.parse(d.payload_json || "{}"); } catch { /* old row */ }
    if (n(p.totalAmount) > 0 && n(p.amountPaid) >= n(p.totalAmount) - 0.004) out.add(Number(d.id));
  }
  return out;
}
export const PAID_RESEND = "This invoice is paid, so it can't be sent again.";

export function registerCustomerInvoiceRoutes(app: Express) {
  app.get("/api/customer-invoices", requireModule("documents"), async (_req, res) => {
    try { res.json(await listCustomerInvoices()); }
    catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load invoices" }); }
  });
  app.get("/api/customer-invoices/excel", requireModule("documents"), async (req, res) => {
    try {
      const s = (k: string) => (typeof req.query[k] === "string" ? String(req.query[k]).slice(0, 200) : undefined);
      const f: InvoiceFilter = { q: s("q"), customer: s("customer"), type: s("type"), status: s("status"), from: s("from"), to: s("to") };
      const rows = filterInvoices(await listCustomerInvoices(), f), t = invoiceTotals(rows), settings = await storage.getSettings();
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook(); wb.creator = settings.hotelName || "The Chekata";
      const ws = wb.addWorksheet("Customer invoices"), money = "#,##0.00";
      const col = (header: string, key: string, width: number, numFmt?: string) => ({ header, key, width, style: numFmt ? { numFmt } : {} });
      ws.columns = [col("Date", "date", 12), col("Invoice no.", "number", 16), col("Customer", "customer", 28), col("Phone", "phone", 15), col("Type", "type", 24), col("Details", "details", 46), col("Due date", "dueDate", 12),
        col("Total (KES)", "total", 14, money), col("Paid (KES)", "paid", 14, money), col("Credited (KES)", "credited", 15, money), col("Balance (KES)", "balance", 14, money), col("Status", "status", 14)];
      const h = ws.getRow(1); h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2A2118" } };
      ws.views = [{ state: "frozen", ySplit: 1 }]; ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 12 } };
      for (const r of rows) ws.addRow({ ...r, type: INVOICE_TYPES[r.type], status: INVOICE_STATUSES[r.status] });
      ws.addRow({ customer: t.cancelled ? "Total (excluding cancelled)" : "Total", total: t.total, paid: t.paid, credited: t.credited, balance: t.balance }).font = { bold: true };
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="customer-invoices-${today()}.xlsx"`);
      res.send(Buffer.from(await wb.xlsx.writeBuffer()));
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to create the Excel file" }); }
  });
}
