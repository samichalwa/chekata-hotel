// Supplier bills: the 3-way match (order, goods received, invoice), used by the server and to show the result while a bill is being typed.
export const BILL_DEFAULTS = { priceTolerance: 2, vatRate: 16, claimVat: false, poPricesIncludeVat: true, accounts: {} as Record<string, boolean> };
export type BillSettings = typeof BILL_DEFAULTS;
// Accounts the app or another module posts to itself: payroll, price differences, bank charges, depreciation.
const OWN_POSTING = ["5000", "5010", "5020", "5220", "5230", "5400", "6100"];
type Acc = { id: number; code: string; type: string; active: number; is_system?: number; blocked?: number; kind?: string; control?: string; directPosting?: number; direct_posting?: number };
/** The GL account card lets people choose this account themselves. */
const open = (a: Acc) => !!a.active && !a.blocked && (a.kind ?? "posting") === "posting";
const byHand = (a: Acc) => open(a) && a.control !== "subledger" && (a.directPosting ?? a.direct_posting) !== 0;
/** Accounts a direct order or a bill with no order may be charged to. Expense accounts unless listed above; Bill settings can add or remove any. */
export const billable = (a: Acc, chosen: Record<string, boolean>) => byHand(a) && ["expense", "asset"].includes(a.type) && (chosen[a.id] ?? (a.type === "expense" && !OWN_POSTING.includes(a.code)));
export const BILL_FILE_MAX = 700 * 1024; // the web server refuses requests over 1 MB, and sending adds a third

export const BILL_STATUS_LABELS: Record<string, string> = {
  waiting_goods: "Held: quantity", pending_review: "Awaiting review", pending_approval: "Awaiting approval", approved: "To pay", rejected: "Rejected", cancelled: "Cancelled",
};
export const billStatus = (b: { status: string; paid: number; credited?: number; balance: number }) =>
  b.status !== "approved" ? BILL_STATUS_LABELS[b.status] ?? b.status : b.balance < 0.01 ? "Paid" : b.paid + (b.credited ?? 0) > 0 ? "Part paid" : "To pay";

export type PoLine = { id: number; description: string; unit: string | null; ordered: number; price: number; received: number; receivedValue: number; billed: number; /** Went back to the supplier before it was billed, so an invoice may still charge for it. */ extra?: number };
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

/** Accounts that hold what is owed to suppliers: 2000, and any the hotel adds with "payable" or "creditor" in the name. */
export const supplierPayable = (a: Acc & { name: string; isSystem?: number }) => open(a) && a.type === "liability" && (a.code === "2000" || (!(a.isSystem ?? a.is_system) && /payable|creditor/i.test(a.name)));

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
    else if (l.quantity + p.billed > p.received + (p.extra ?? 0) + 0.0001) m.quantity.push(`${p.description}: billed for ${q(l.quantity)}${unit}, but ${q(p.received)} received${before}.`);
    const back = Math.min(l.quantity, l.quantity + p.billed - p.received);
    if (back > 0.0001 && back <= (p.extra ?? 0) + 0.0001) m.notes.push(`${p.description}: ${q(back)}${unit} went back to the supplier. A credit note of ${money((amounts[i].gross * back) / l.quantity)} will be asked for.`);
    const price = (s.poPricesIncludeVat ? amounts[i].gross : amounts[i].net) / l.quantity;
    if (price > p.price * (1 + s.priceTolerance / 100) + 0.005) m.holds.push(`${p.description}: price ${money(price)} is ${p.price > 0 ? `${r2((price / p.price - 1) * 100)}% ` : ""}above the order price of ${money(p.price)}.`);
    else if (price < p.price - 0.005) m.notes.push(`${p.description}: price ${money(price)} is below the order price of ${money(p.price)}.`);
  });
  return m;
}
