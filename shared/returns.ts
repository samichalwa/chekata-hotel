// Goods sent back to a supplier, and the credit notes that follow when they were already billed.
export type ReturnStatus = "posted" | "cancelled";
/** A goods receipt as listed: "completed" until some or all of it goes back. */
export const RECEIPT_LABEL: Record<string, string> = { completed: "Received", part: "Part returned", returned: "Returned", reversed: "Reversed", cancelled: "Cancelled" };
export type ReturnRow = { id: number; number: string; receipt: string; order: string; supplier: string; storeId: number | null; store: string; replace: boolean; reason: string; status: ReturnStatus; by: string; at: number; items: string; value: number;
  waiting: number; credit: { number: string; status: string; expected: number } | null; cancelledBy: string | null; cancelledAt: number | null; cancelReason: string | null };
export type ReturnLine = { code: string; name: string; unit: string; quantity: number; cost: number; replaced: number };
export type ReturnFull = ReturnRow & { lines: ReturnLine[]; cant: string };
/** What can still go back from one receipt. */
export type Returnable = { cant: string; replaceCant: string; leadDays: number | null; lines: { id: number; code: string; name: string; unit: string; received: number; returned: number; direct: boolean; inStore: number; most: number; cost: number }[] };

export type CreditStatus = "awaiting" | "open" | "refused" | "cancelled";
export type CreditUse = { id: number; kind: "bill" | "refund"; bill: string | null; amount: number; date: string; reference: string | null; by: string };
export type Credit = { id: number; number: string; supplierId: number; supplier: string; order: string; from: string; items: string; expected: number; amount: number; left: number; status: CreditStatus; noteNumber: string | null; noteDate: string | null; reason: string | null; payableAccountId: number; at: number; uses: CreditUse[] };
export const creditLabel = (c: { status: CreditStatus; amount: number; left: number }) =>
  c.status === "awaiting" ? "Awaiting credit note" : c.status === "refused" ? "Not credited" : c.status === "cancelled" ? "Cancelled" : c.left < 0.01 ? "Used" : c.left < c.amount - 0.005 ? "Part used" : "To use";
