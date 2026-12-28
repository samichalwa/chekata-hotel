// Customer invoices list (Invoices & Receipts → Customer invoices): row shape and the filters used by both the page and the Excel file.
export const INVOICE_TYPES = {
  water: "Metered water", penalty: "Water penalty", rent: "Shop rent", electricity: "Shop electricity",
  room: "Room", facility: "Conference / Movie room", movie: "Movie seats", bill: "Bar & Restaurant", group: "Group booking",
} as const;
export type InvoiceType = keyof typeof INVOICE_TYPES;
export const INVOICE_STATUSES = {
  unpaid: "Unpaid", part_paid: "Part paid", overdue: "Overdue", paid: "Paid", credited: "Credited", closed_unpaid: "Closed unpaid", cancelled: "Cancelled",
} as const;
export type InvoiceStatus = keyof typeof INVOICE_STATUSES;
export interface CustomerInvoice {
  key: string; number: string; type: InvoiceType; customer: string; phone: string | null; email: string | null; details: string;
  date: string; dueDate: string | null; total: number; paid: number; credited: number; balance: number; status: InvoiceStatus;
  documentId: number | null; // the invoice PDF
  canEmail: boolean; // false when Seanes Homes sends the invoice, or there is no PDF
}
export interface InvoiceFilter { q?: string; customer?: string; type?: string; status?: string; from?: string; to?: string }
const same = (s: string) => s.trim().toLowerCase();
export function filterInvoices(rows: CustomerInvoice[], f: InvoiceFilter): CustomerInvoice[] {
  const q = same(f.q ?? "");
  return rows.filter((r) => (!q || [r.number, r.customer, r.phone, r.email, r.details].some((v) => same(v ?? "").includes(q)))
    && (!f.customer || same(r.customer) === same(f.customer))
    && (!f.type || r.type === f.type)
    && (!f.status || (f.status === "owing" ? r.balance > 0.004 : r.status === f.status))
    && (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to));
}
/** Cancelled invoices are listed but never counted. */
export function invoiceTotals(rows: CustomerInvoice[]) {
  const live = rows.filter((r) => r.status !== "cancelled");
  const sum = (k: "total" | "paid" | "credited" | "balance", list = live) => Math.round(list.reduce((t, r) => t + r[k], 0) * 100) / 100;
  return { count: live.length, cancelled: rows.length - live.length, total: sum("total"), paid: sum("paid"), credited: sum("credited"), balance: sum("balance"),
    overdue: sum("balance", live.filter((r) => r.status === "overdue")), overdueCount: live.filter((r) => r.status === "overdue").length };
}
