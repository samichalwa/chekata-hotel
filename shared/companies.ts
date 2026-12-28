// Company accounts: a company is billed for rooms, events and meals, and pays later.
export const LINK_KINDS = ["room", "hall", "group", "bill"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
export type PartKind = "room" | "hall" | "extra" | "bill";
/** One thing the company is charged for. `charge` is what it owes on it plus what it has already paid on it. */
export type CompanyCharge = { kind: PartKind; id: number; date: string; label: string; detail: string; charge: number; due: number; dueOn: string; overdue: boolean };
export type CompanyPayment = { id: number; number: string; date: string; amount: number; extra: number; method: string; reference: string | null; by: string; token: string | null; documentId: number | null };
export type Company = {
  id: number; number: string; name: string; contact: string; phone: string | null; email: string | null; kraPin: string | null; address: string | null; limit: number; days: number; notes: string | null; active: boolean; token: string;
  sentMonth: string | null; sentAt: number | null; sentBy: string | null; owed: number; overdue: number; left: number; charges: CompanyCharge[]; payments: CompanyPayment[]; used: boolean;
};
export type StatementLine = { date: string; what: string; charge: number; paid: number; balance: number };
export type Statement = { from: string; to: string; opening: number; lines: StatementLine[]; charged: number; paid: number; closing: number; overdue: number };

/** The month's opening balance, charges and payments, and what is owed at the end of it. */
export function statementOf(c: Pick<Company, "charges" | "payments">, month: string, today: string): Statement {
  const [y, m] = month.split("-").map(Number), from = `${month}-01`, last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), to = last > today && from <= today ? today : last, r2 = (v: number) => Math.round(v * 100) / 100;
  const all = [...c.charges.map((x) => ({ date: x.date, what: [x.label, x.detail].filter(Boolean).join(", "), charge: x.charge, paid: 0 })), ...[...c.payments].reverse().map((p) => ({ date: p.date, what: `Payment ${p.number}${p.reference ? `, ${p.reference}` : ""}`, charge: 0, paid: p.amount }))]
    .filter((x) => x.date <= to && (x.charge || x.paid)).sort((a, b) => a.date.localeCompare(b.date) || Number(b.charge > 0) - Number(a.charge > 0));
  let run = r2(all.filter((x) => x.date < from).reduce((t, x) => t + x.charge - x.paid, 0)); const opening = run;
  const lines = all.filter((x) => x.date >= from).map((x) => ({ ...x, balance: (run = r2(run + x.charge - x.paid)) }));
  const paid = r2(all.reduce((t, x) => t + x.paid, 0)), sum = (k: "charge" | "paid") => r2(lines.reduce((t, l) => t + l[k], 0));
  const dueByThen = r2(c.charges.filter((x) => x.date <= to && x.dueOn < to).reduce((t, x) => t + x.charge, 0));
  return { from, to, opening, lines, charged: sum("charge"), paid: sum("paid"), closing: run, overdue: Math.min(Math.max(0, run), Math.max(0, r2(dueByThen - paid))) };
}
