// Return-by dates on loan requisitions. Dates are YYYY-MM-DD in Nairobi time; a loan is late from the day after its date.
const DAY = 86400_000;
export const nairobiToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date());
export const realDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
/** Days until the date: 0 today, negative once late. */
export const daysTo = (d: string, today = nairobiToday()) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / DAY);
export const loanDate = (d: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));
export const lateText = (days: number) => (days < 0 ? `${-days} day${days === -1 ? "" : "s"} overdue` : days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due in ${days} days`);
/** What is wrong with a loan's return-by date, if anything. */
export function returnByProblem(d: unknown, today = nairobiToday()): string | null {
  if (!d) return "Enter the return-by date for this loan. If you don't see that box, refresh the page.";
  if (!realDate(d)) return "Enter a real return-by date.";
  if (d < today) return "The return-by date can't be in the past.";
  if (daysTo(d, today) > 366) return "The return-by date can't be more than a year away.";
  return null;
}
export type LoanDateChange = { id: number; oldDate: string | null; newDate: string; reason: string | null; changedBy: string; changedAt: number };
