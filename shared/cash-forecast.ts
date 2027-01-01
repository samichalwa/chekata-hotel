// Cash forecast: week by week, starting from today's cash. The dates are worked out here so the server and the screen agree.
import { addDaysIso } from "./bills";
import { addMonths } from "./budget-model";

export type Repeat = "once" | "weekly" | "monthly" | "quarterly" | "yearly";
export const REPEATS: Record<Repeat, string> = { once: "Once", weekly: "Every week", monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year" };
export type PayrollFrom = "last" | "budget" | "none";
export const PAYROLL_FROM: Record<PayrollFrom, string> = { last: "Same as the last approved pay run", budget: "Payroll in the approved budget", none: "Leave out until the pay run is made" };

export type CashItem = { id: number; direction: "in" | "out"; name: string; amount: number; firstOn: string; repeat: Repeat; until: string | null; doneTo: string | null; next: string | null; notes: string | null; createdBy: string };
export type CashSetup = { minimum: number; weeks: number; payDay: number; statutoryDay: number; payrollFrom: PayrollFrom; countOverdue: boolean; leaveOut: number[] };
export type CashLine = { week: number; direction: "in" | "out"; kind: string; label: string; amount: number; date: string | null };
export type CashWeek = { from: string; to: string; open: number; in: number; out: number; close: number };
export type CashForecast = {
  today: string; opening: number; accounts: { id: number; name: string; balance: number; counted: boolean }[]; weeks: CashWeek[]; lines: CashLine[];
  overdue: { amount: number; count: number }; items: CashItem[]; setup: CashSetup; budget: string | null;
};

/** The day of a month, or its last day in a shorter month. */
export const dayOf = (month: string, day: number) => `${month}-${String(Math.min(day, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate())).padStart(2, "0")}`;

/** Every date an item falls on between two dates, leaving out those already paid or received. */
export function datesOf(i: { firstOn: string; repeat: Repeat; until: string | null; doneTo: string | null }, from: string, to: string): string[] {
  const out: string[] = [], start = i.doneTo && i.doneTo >= from ? addDaysIso(i.doneTo, 1) : from, end = i.until && i.until < to ? i.until : to;
  const take = (d: string) => { if (d >= start && d <= end) out.push(d); };
  if (i.repeat === "once") take(i.firstOn);
  else if (i.repeat === "weekly") {
    const gap = Math.max(0, Math.ceil((Date.parse(start) - Date.parse(i.firstOn)) / 604_800_000));
    for (let d = addDaysIso(i.firstOn, gap * 7); d <= end; d = addDaysIso(d, 7)) take(d);
  } else {
    const step = { monthly: 1, quarterly: 3, yearly: 12 }[i.repeat], day = Number(i.firstOn.slice(8));
    for (let m = i.firstOn.slice(0, 7); m <= end.slice(0, 7); m = addMonths(m, step)) take(dayOf(m, day));
  }
  return out;
}

// ---------- from the budget, month by month ----------
export type BudgetCashLine = { direction: "in" | "out"; kind: "actual" | "budget" | "item"; label: string; amount: number };
/** `done`: finished, so it shows the money that really came in and went out. `now`: this month, what has happened plus the rest of its budget. */
export type BudgetCashMonth = { month: string; state: "done" | "now" | "ahead"; open: number; in: number; out: number; close: number; lines: BudgetCashLine[] };
export type BudgetCash = { today: string; budget: string | null; cashNow: number; accounts: { name: string; balance: number }[]; minimum: number; items: number; months: BudgetCashMonth[] };
export type BudgetCashYear = Omit<BudgetCashMonth, "month" | "state"> & { year: string; months: BudgetCashMonth[] };

/** Lines with the same name added together, keeping the order they first appear in. */
export function joinLines(lines: BudgetCashLine[]): BudgetCashLine[] {
  const by = new Map<string, BudgetCashLine>();
  for (const l of lines) { const k = `${l.direction}:${l.kind}:${l.label}`, same = by.get(k); if (same) same.amount = Math.round((same.amount + l.amount) * 100) / 100; else by.set(k, { ...l }); }
  return Array.from(by.values());
}
export function yearsOf(months: BudgetCashMonth[]): BudgetCashYear[] {
  return Array.from(new Set(months.map((m) => m.month.slice(0, 4)))).map((year) => {
    const own = months.filter((m) => m.month.startsWith(year)), sum = (k: "in" | "out") => Math.round(own.reduce((t, m) => t + m[k], 0) * 100) / 100;
    return { year, months: own, open: own[0].open, in: sum("in"), out: sum("out"), close: own[own.length - 1].close, lines: joinLines(own.flatMap((m) => m.lines)) };
  });
}
