// Guest history: one record for each person, linked to their bookings by phone number.
export const VISIT_KINDS = { room: "Room", group: "Group", hall: "Event", movie: "Movie", table: "Table" } as const;
export type VisitKind = keyof typeof VISIT_KINDS;
export type Visit = { key: string; name: string; email: string | null; kind: VisitKind; what: string; from: string; to: string | null; status: string; total: number; paid: number; due: number; cancelled: boolean; created: number; link: string; note: string | null };
export type Guest = {
  id: number; name: string; email: string | null; notes: string | null; offers: boolean; offersAt: number | null; offersBy: string | null; phones: { key: string; phone: string }[];
  visits: number; spent: number; due: number; last: string | null; next: string | null;
};
export type GuestPage = Guest & { history: Visit[] };
export type GuestHint = { id: number; name: string; email: string | null; notes: string | null; visits: number };
/** The last nine digits, so 0712…, 712… and +254712… are one number. Null when it is too short to be one. */
export const phoneKey = (raw: unknown): string | null => { const d = String(raw ?? "").replace(/\D/g, ""); return d.length < 9 ? null : d.slice(-9); };
