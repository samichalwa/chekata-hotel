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
