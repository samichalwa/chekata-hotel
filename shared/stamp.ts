// Documents that can carry the hotel stamp. Receipts and payslips never do.
export const STAMP_DOCS = [
  { key: "invoice", label: "Invoices", when: "When the invoice is issued" },
  { key: "purchase_order", label: "Purchase orders", when: "After approval" },
  { key: "payment_voucher", label: "Payment vouchers", when: "After approval" },
  { key: "credit_note", label: "Credit notes", when: "When the credit note is issued" },
  { key: "picking_slip", label: "Picking slips", when: "Once the requisition is approved" },
  { key: "quotation", label: "Quotations", when: "When the quotation is printed or sent" },
  { key: "return_note", label: "Goods return notes", when: "When the return is recorded" },
  { key: "daily_report", label: "Daily close reports", when: "Every copy" },
  { key: "shift_report", label: "Shift reports", when: "Once the cashier has closed the shift" },
  { key: "bank_matching", label: "Bank matching reports", when: "Once the month is completed" },
  { key: "cash_forecast", label: "Cash forecasts", when: "Every copy" },
  { key: "water_statement", label: "Water statements", when: "Every copy" },
  { key: "company_statement", label: "Company statements", when: "Every copy" },
  { key: "maintenance_report", label: "Maintenance reports", when: "Every copy" },
  { key: "event_sheet", label: "Event work sheets", when: "Unless the event is cancelled" },
  { key: "room_list", label: "Group room lists", when: "Every copy" },
  { key: "stock_take", label: "Stock take sheets", when: "Every copy" },
] as const;
export type StampDoc = (typeof STAMP_DOCS)[number]["key"];
export type StampSettings = { docs: StampDoc[]; custom: boolean; preview: string; updatedBy: string | null; updatedAt: number | null };
export const SIGNATURE_MIN = { width: 60, height: 20 };
export type SignatureSettings = { people: { id: number; name: string; username: string; image: string | null; by: string | null; at: number | null }[]; logo: { image: string; by: string; at: number } | null };
/** Purchase orders that are approved and not on hold or cancelled. Only these can be printed. */
export const PO_PRINTABLE = ["approved", "partially_received", "received", "completed"];
export const VOUCHER_PRINTABLE = ["approved", "posted"];
