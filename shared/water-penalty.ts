// One penalty invoice per late water bill. It grows each day the bill stays unpaid; every day added is kept in charge_json.days.
export type PenaltyDay = { day: string; on: string; at: number; percent: number; base: number; amount: number; daily: boolean; daysLate: number; catchUp: boolean };
export type PenaltyGroup = { from: string; to: string; count: number; percent: number; base: number; each: number; amount: number; daily: boolean; catchUp: boolean };
const r2 = (v: number) => Math.round(v * 100) / 100;

/** The days on a penalty invoice, oldest first. Invoices made before they could grow hold a single day. */
export function penaltyDays(charge: any, bill: { billDate: string; amount: number; createdAt?: number }): PenaltyDay[] {
  if (Array.isArray(charge?.days) && charge.days.length) return charge.days;
  return [{ day: charge?.forDay ?? bill.billDate, on: bill.billDate, at: Number(bill.createdAt) || 0, percent: Number(charge?.percent) || 0, base: Number(charge?.base) || 0, amount: bill.amount,
    daily: !!charge?.daily, daysLate: Number(charge?.daysLate) || 0, catchUp: !!charge?.catchUp }];
}

/** Days in a row at the same rate on the same amount, as one line. */
export function penaltyGroups(days: PenaltyDay[]): PenaltyGroup[] {
  const out: PenaltyGroup[] = [];
  for (const d of [...days].sort((a, b) => a.day.localeCompare(b.day))) {
    const g = out[out.length - 1];
    if (g && g.daily === d.daily && g.percent === d.percent && g.base === d.base && g.catchUp === d.catchUp && Date.parse(d.day) - Date.parse(g.to) === 86400000) { g.to = d.day; g.count++; g.amount = r2(g.amount + d.amount); }
    else out.push({ from: d.day, to: d.day, count: 1, percent: d.percent, base: d.base, each: d.amount, amount: d.amount, daily: d.daily, catchUp: d.catchUp });
  }
  return out;
}

/** "1% of KES 2,000 = KES 20 a day, 25 Dec to 3 Jan (10 days)" */
export function groupText(g: PenaltyGroup, money: (v: number) => string, date: (d: string) => string) {
  return `${g.percent}% of ${money(g.base)}${g.count > 1 ? ` = ${money(g.each)} a day, ${date(g.from)} to ${date(g.to)} (${g.count} days)` : `, ${date(g.from)}`}${g.catchUp ? ", held while a payment was checked and then rejected" : ""}`;
}
/** "24 Nov to 3 Dec (10 days)" */
export function spanText(days: PenaltyDay[], date: (d: string) => string) {
  const s = days.map((d) => d.day).sort();
  return s.length > 1 ? `${date(s[0])} to ${date(s[s.length - 1])} (${s.length} days)` : date(s[0]);
}
