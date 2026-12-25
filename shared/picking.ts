// Picking slips: created when an internal requisition is approved. Stock moves only when the storekeeper posts the slip.
export type SlipStatus = "waiting" | "posted" | "reversed" | "cancelled";
export const SLIP_LABEL: Record<SlipStatus, string> = { waiting: "To pick", posted: "Posted", reversed: "Reversed", cancelled: "Cancelled" };
export type SlipRow = {
  id: number; number: string; status: SlipStatus; requisitionId: number; requisition: string; type: string; storeId: number; store: string; storekeeper: string | null;
  requestedBy: string; department: string | null; purpose: string; returnBy: string | null; approvedBy: string | null; items: string; createdAt: number;
  postedBy: string | null; postedAt: number | null; reversedBy: string | null; reversedAt: number | null; reason: string | null;
};
export type Slip = SlipRow & {
  lines: { id: number; code: string; name: string; unit: string; shelf: string | null; bin: string | null; quantity: number; inStock: number; notes: string | null }[];
  /** Empty when allowed, otherwise why not. */
  cantPost: string; cantReverse: string;
};
