// Shop rent for the dashboard, daily report and Reports, counted on the date it was PAID, the same as Finance
// (see rent-cash.ts): payments on invoices raised here, plus payments that came through the SHPMS link.
// Deposits are held, not earned, so they are left out. Voided payments don't count.
import { sql } from "./storage";
import { incomePart, parseJson, type Allocation } from "./rent-cash";

const n = (v: unknown) => Number(v) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;
const nextDay = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

export async function rentIncome(from?: string, to?: string): Promise<{ amount: number; count: number }> {
  const a = from ? Date.parse(`${from}T00:00:00+03:00`) : null;
  const b = to ? Date.parse(`${nextDay(to)}T00:00:00+03:00`) : null;
  const [[own], payments] = await Promise.all([
    sql`SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*)::int AS count FROM rent_invoice_payments
      WHERE reversed_at IS NULL ${a !== null ? sql`AND paid_at >= ${a}` : sql``} ${b !== null ? sql`AND paid_at < ${b}` : sql``}`,
    sql`SELECT amount, allocation_json FROM shpms_payments WHERE status = 'posted'
      ${from ? sql`AND paid_on >= ${from}` : sql``} ${to ? sql`AND paid_on <= ${to}` : sql``}`,
  ]) as any[][];
  const linked = payments.map((p) => incomePart(parseJson<Allocation[]>(p.allocation_json), n(p.amount))).filter((v) => v > 0);
  return { amount: r2(n(own.amount) + linked.reduce((t, v) => t + v, 0)), count: n(own.count) + linked.length };
}
