// How a purchase order's status reads on screen. "completed" is worked out, never stored: delivered, billed and paid in full.
export const PO_LABELS: Record<string, string> = {
  draft: "Draft", pending_review: "Awaiting approval", pending_approval: "Awaiting approval", approved: "On order", partially_received: "Partially delivered",
  received: "Delivered", completed: "Completed", rejected: "Rejected", cancelled: "Cancelled",
};
export const poLabel = (s: string) => PO_LABELS[s] ?? s;
/** The same, inside a sentence. */
export const poPlain = (s: string) => poLabel(s).toLowerCase();
/** Orders that can still be cancelled. Once something has arrived, only the balance is. */
export const PO_CANCELLABLE = ["draft", "pending_review", "pending_approval", "approved", "partially_received"];
/** Every order comes from an approved purchase requisition. */
export const PO_NEEDS_PR = "A purchase order needs an approved purchase requisition. Raise one under Purchase Requisitions. The order is made when it is approved.";
/** A moved delivery date: who moved it, from what to what, and why. */
export type DateChange = { at: number; by: string; from: string | null; to: string; reason: string };
export const dateChanges = (raw?: string | null): DateChange[] => { try { return JSON.parse(raw ?? "[]") ?? []; } catch { return []; } };
export const PO_AWAITING = ["approved", "partially_received"];
export type OrderExtra = { supplierName: string; due: string | null; daysLeft: number | null; outstanding: string; prNumber: string | null };

/** A change made to an approved requisition. Its order is held until the change is decided. `before` is what was last approved. */
export type PrChange = { at: number; by: string; reason: string; what: string[]; outcome?: "approved" | "rejected" | "cancelled"; before: Record<string, any> };
export const prChanges = (raw?: string | null): PrChange[] => { try { return JSON.parse(raw ?? "[]") ?? []; } catch { return []; } };
/** The change still waiting for approval, if there is one. */
export const openChange = (raw?: string | null) => prChanges(raw).find((c) => !c.outcome);
/** An order raised from a requisition that waits for approval is held by a change to that requisition. */
export const poHeld = (p: { requisitionId?: number | null; status: string }) => p.requisitionId != null && (p.status === "pending_approval" || p.status === "pending_review");

// Each line is a stock item (S) or a direct expense (D). A document's own type sums its lines up.
export type LineType = "stock" | "direct";
export const lineType = (v: unknown): LineType => (v === "direct" ? "direct" : "stock");
export const LINE_CODE: Record<LineType, string> = { stock: "S", direct: "D" };
export const LINE_TYPE: Record<LineType, string> = { stock: "Stock", direct: "Direct expense" };
export const typeOf = (lines: { type?: string | null }[]) => { const d = lines.filter((l) => l.type === "direct").length; return !d ? "stock" : d === lines.length ? "direct" : "mixed"; };
export const typeCode = (t: string) => (t === "mixed" ? "S + D" : LINE_CODE[lineType(t)]);
export const typeText = (t: string) => (t === "mixed" ? "Stock and direct expense" : LINE_TYPE[lineType(t)]);
