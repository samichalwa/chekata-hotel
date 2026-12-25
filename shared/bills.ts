// Supplier bills: the 3-way match (order, goods received, invoice), used by the server and to show the result while a bill is being typed.
export const BILL_DEFAULTS = { priceTolerance: 2, vatRate: 16, claimVat: false, poPricesIncludeVat: true };
export type BillSettings = typeof BILL_DEFAULTS;
export const BILL_FILE_MAX = 700 * 1024; // the web server refuses requests over 1 MB, and sending adds a third

export const BILL_STATUS_LABELS: Record<string, string> = {
  waiting_goods: "Held: quantity", pending_review: "Awaiting review", pending_approval: "Awaiting approval", approved: "To pay", rejected: "Rejected", cancelled: "Cancelled",
};
export const billStatus = (b: { status: string; paid: number; balance: number }) =>
  b.status !== "approved" ? BILL_STATUS_LABELS[b.status] ?? b.status : b.balance < 0.01 ? "Paid" : b.paid > 0 ? "Part paid" : "To pay";

export type PoLine = { id: number; description: string; unit: string | null; ordered: number; price: number; received: number; receivedValue: number; billed: number };
export type BillLineInput = { poLineId: number | null; accountId: number | null; description: string; quantity: number; unitPrice: number; vatable: boolean };

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const q = (v: number) => String(Math.round(v * 1000) / 1000);
const money = (v: number) => `KES ${r2(v).toLocaleString("en-KE")}`;

/** Same invoice however it is typed: "INV-0012", "inv 0012". */
export const invoiceKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Days to pay from a supplier's payment terms ("Net 30", "14 days", "Cash on delivery"). */
export function termDays(terms: string | null | undefined): number {
  const m = String(terms ?? "").match(/\d{1,3}/);
  return m ? Math.min(365, Number(m[0])) : /cash|cod|delivery|immediate/i.test(terms ?? "") ? 0 : 30;
}
export const addDaysIso = (iso: string, d: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

/** Each line without and with VAT. The invoice's VAT is shared over the lines ticked as carrying VAT. */
export function lineAmounts(lines: Pick<BillLineInput, "quantity" | "unitPrice" | "vatable">[], vat: number, includesVat: boolean) {
  const typed = lines.map((l) => r2(l.quantity * l.unitPrice)), base = lines.reduce((s, l, i) => s + (l.vatable ? typed[i] : 0), 0);
  return lines.map((l, i) => {
    const share = l.vatable && base > 0 ? (vat * typed[i]) / base : 0;
    return includesVat ? { net: typed[i] - share, gross: typed[i] } : { net: typed[i], gross: typed[i] + share };
  });
}

export type Match = { errors: string[]; quantity: string[]; holds: string[]; notes: string[]; worked: number };
/** errors: can't be saved. quantity: held until the goods are in. holds: need an approver. notes: for information. */
export function matchBill(b: { lines: BillLineInput[]; vat: number; includesVat: boolean; total: number }, po: PoLine[] | null, s: BillSettings): Match {
  const m: Match = { errors: [], quantity: [], holds: [], notes: [], worked: 0 };
  const amounts = lineAmounts(b.lines, b.vat, b.includesVat);
  m.worked = r2(amounts.reduce((t, a) => t + a.gross, 0));
  const vatNet = amounts.reduce((t, a, i) => t + (b.lines[i].vatable ? a.net : 0), 0);
  if (b.vat > 0 && b.vat > (vatNet * s.vatRate) / 100 + 1) m.errors.push(`VAT of ${money(b.vat)} is more than ${s.vatRate}% of the lines that carry VAT.`);
  if (Math.abs(m.worked - b.total) > 1) m.errors.push(`The lines${b.vat > 0 && !b.includesVat ? " and VAT" : ""} come to ${money(m.worked)}, but the invoice total is ${money(b.total)}.`);
  b.lines.forEach((l, i) => {
    const p = l.poLineId ? po?.find((x) => x.id === l.poLineId) : undefined;
    if (!p) { if (po) m.holds.push(`${l.description || "Extra line"}: not on the purchase order.`); return; }
    const unit = p.unit ? ` ${p.unit}` : "", before = p.billed > 0 ? `, ${q(p.billed)} already billed` : "";
    if (l.quantity + p.billed > p.ordered + 0.0001) m.quantity.push(`${p.description}: billed for ${q(l.quantity)}${unit}, but ${q(p.ordered)} ordered${before}.`);
    else if (l.quantity + p.billed > p.received + 0.0001) m.quantity.push(`${p.description}: billed for ${q(l.quantity)}${unit}, but ${q(p.received)} received${before}.`);
    const price = (s.poPricesIncludeVat ? amounts[i].gross : amounts[i].net) / l.quantity;
    if (price > p.price * (1 + s.priceTolerance / 100) + 0.005) m.holds.push(`${p.description}: price ${money(price)} is ${p.price > 0 ? `${r2((price / p.price - 1) * 100)}% ` : ""}above the order price of ${money(p.price)}.`);
    else if (price < p.price - 0.005) m.notes.push(`${p.description}: price ${money(price)} is below the order price of ${money(p.price)}.`);
  });
  return m;
}
