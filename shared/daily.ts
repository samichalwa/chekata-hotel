// Duty roster, shift handover, incident book, orders from the table and check-in before arrival.
import type { RecordFile } from "./vehicles";
export type ShiftKind = { code: string; label: string; starts: string | null; ends: string | null; works: boolean };
export type RosterCell = { staffId: number; day: string; code: string | null; published: string | null };
export type Roster = { week: string; staff: { id: number; name: string; department: string }[]; cells: RosterCell[]; leave: { staffId: number; from: string; to: string }[]; attended: { staffId: number; day: string; status: string; label: string; came: boolean }[]; kinds: ShiftKind[]; published: { by: string; at: number } | null; changes: number };
export type MyShifts = { linked: boolean; name: string | null; days: { day: string; code: string | null; label: string; hours: string | null; leave: boolean }[] };

export type HandoverPoint = { id: number; department: string; what: string; by: string; at: number; doneBy: string | null; doneAt: number | null; doneNote: string | null };
export type Handover = { id: number; department: string; shift: string | null; notes: string; keys: string | null; cash: number | null; to: string | null; toId: number | null; by: string; byId: number; at: number; takenBy: string | null; takenAt: number | null; takenNote: string | null; late: boolean };
export type HandoverHome = { departments: string[]; shifts: string[]; people: { id: number; name: string }[]; lateMinutes: number; handovers: Handover[]; points: HandoverPoint[] };

export type Incident = { id: number; number: string; kind: string; day: string; time: string; place: string; what: string; people: string | null; action: string; police: string | null; by: string; at: number; outcome: string | null; closedBy: string | null; closedAt: number | null; notes: { id: number; note: string; by: string; at: number }[]; files: RecordFile[] };
export type IncidentHome = { kinds: string[]; incidents: Incident[] };

export type TableOrderItem = { menuItemId: number; quantity: number; choices: { groupId: number; optionIds: number[] }[]; notes: string | null; name: string; price: number };
export type TableOrder = { id: number; tableId: number; table: string; guest: string; items: TableOrderItem[]; total: number; status: "waiting" | "taking" | "accepted" | "refused" | "missed"; reason: string | null; orderNos: string | null; by: string | null; at: number; decidedAt: number | null; bills: { id: number; number: string; name: string | null }[] };
export type TableOrderSettings = { enabled: boolean; remindMinutes: number; maxWaiting: number };
export type TableOrderHome = { settings: TableOrderSettings; orders: TableOrder[]; tables: { id: number; name: string; token: string }[] };
export type GuestOrderState = { status: TableOrder["status"]; table: string; guest: string; items: { name: string; quantity: number; price: number; notes: string | null }[]; total: number; reason: string | null; billToken: string | null };

export type CheckinGuest = { number: number; name: string; idType: "national_id" | "passport"; idNumber: string; front: string; back: string | null };
export type OnlineCheckin = { bookingId: number; guest: string; phone: string | null; email: string | null; room: string; checkIn: string; checkOut: string; hasIds: boolean; id: number | null; status: "none" | "sent" | "filled" | "accepted"; how: string | null; sentAt: number | null; openedAt: number | null; filledAt: number | null; askAgain: string | null; newPhone: string | null; newEmail: string | null; arrival: string | null; requests: string | null; acceptedBy: string | null; guests: CheckinGuest[] };
export type CheckinSettings = { enabled: boolean; autoDays: number };
export type CheckinHome = { settings: CheckinSettings; rows: OnlineCheckin[] };
export type GuestCheckinPage = { hotel: string; guest: string; checkIn: string; checkOut: string; status: "sent" | "filled" | "accepted"; phone: string | null; email: string | null; askAgain: string | null; names: string[] };
