// What a quotation or a group booking is made of: rooms, halls and extras such as meals. The server works out every amount.
import type { Night } from "./room-prices";

/** Where the money for an extra belongs. The keys are the income streams receipts post to. */
export const EXTRA_KINDS = { restaurant: "Meals", bar: "Drinks", facility: "Hall extras" } as const;
export type ExtraKind = keyof typeof EXTRA_KINDS;
export const PAYERS = { group: "The group pays for everything", rooms: "The group pays for the rooms, each guest pays own extras" } as const;
export type Payer = keyof typeof PAYERS;

type Priced = { amount: number; label: string; detail: string };
export type RoomLine = { kind: "room"; roomId: number; checkIn: string; checkOut: string; guests: number; guestName: string | null; rate: number | null; nights: Night[] | null } & Priced;
export type HallLine = { kind: "hall"; facilityId: number; date: string; startTime: string | null; endTime: string | null; rate: number } & Priced;
export type ExtraLine = { kind: "extra"; extra: ExtraKind; /** Its line on the Rates page. */ extraId?: number; description: string; date: string; quantity: number; price: number } & Priced;
export type BookingLine = RoomLine | HallLine | ExtraLine;

const mins = (t?: string | null) => { const m = /^(\d{1,2}):(\d{2})/.exec(t ?? ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** A hall by the hour is charged for the hours booked; any other hall has one price. */
export function hallTotal(facility: { rateType: string } | undefined, rate: number, startTime?: string | null, endTime?: string | null) {
  const a = mins(startTime), z = mins(endTime);
  return facility?.rateType === "hourly" && a !== null && z !== null && z > a ? Math.round(((z - a) / 60) * rate) : rate;
}
export const linesTotal = (lines: { amount: number }[]) => Math.round(lines.reduce((t, l) => t + l.amount, 0) * 100) / 100;

export const QUOTE_STATUS = { draft: "Draft", sent: "Sent", accepted: "Accepted", declined: "Declined", expired: "Expired" } as const;
export type QuoteStatus = keyof typeof QUOTE_STATUS;
export type Quote = {
  id: number; number: string; title: string; name: string; phone: string | null; email: string | null; issuedOn: string; expiresOn: string; terms: string; notes: string | null; payer: Payer;
  lines: BookingLine[]; total: number; status: QuoteStatus; token: string; createdBy: string; sentAt: number | null; decidedAt: number | null; decidedBy: string | null; reason: string | null;
  booked: { kind: "room" | "hall" | "group"; id: number; label: string } | null; taken: string[];
};
export type QuoteSetup = { days: number; terms: string };

export type GroupRoom = { id: number; roomId: number; room: string; guestName: string; guestPhone: string | null; guests: number; checkIn: string; checkOut: string; status: string; hasId: boolean; total: number; extras: number; paid: number; credited: number; groupDue: number; guestDue: number };
export type GroupHall = { id: number; hall: string; date: string; startTime: string | null; endTime: string | null; status: string; total: number; paid: number; credited: number; due: number };
export type GroupExtra = { id: number; description: string; extra: ExtraKind; date: string; quantity: number; price: number; total: number; paid: number; credited: number; due: number; status: string };
export type Group = {
  id: number; number: string; name: string; contact: string; phone: string | null; email: string | null; payer: Payer; notes: string | null; createdBy: string; createdAt: number;
  rooms: GroupRoom[]; halls: GroupHall[]; extras: GroupExtra[]; total: number; paid: number; due: number; guestsOwe: number; onCancelled: number; first: string | null; last: string | null; cancelled: boolean;
};
