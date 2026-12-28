// A cashier's shift: starting cash, the count at the end, and the difference the office accepts.
export type ShiftStatus = "open" | "recount" | "to_accept" | "accepted";
export const SHIFT_STATUS: Record<ShiftStatus, string> = { open: "Open", recount: "Count again", to_accept: "Waiting for the office", accepted: "Closed" };
/** One payment or pay-out in the shift. Cash is true when it went through the till. */
export type ShiftLine = { at: number; what: string; from: string | null; method: string; cash: boolean; reference: string | null; amount: number };
export type Shift = {
  id: number; tillId: number; till: string; cashier: string; status: ShiftStatus; openedAt: number; opening: number; closedAt: number | null; counted: number | null;
  expected: number | null; cashIn: number | null; cashOut: number | null; difference: number | null; lines: ShiftLine[]; reason: string | null; recountReason: string | null;
  decidedBy: string | null; decidedAt: number | null; mine: boolean;
};
export type Till = { id: number; name: string; float: number; active: boolean; busy: string | null };
export const NOTES = [1000, 500, 200, 100, 50, 40, 20, 10, 5, 1] as const;
