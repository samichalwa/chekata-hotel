// Water and Wi-Fi income for the Today table, the daily close report, the dashboard and Reports.
// Metered water counts when it is PAID (as in Finance), including a deposit used on an unpaid bill.
import { sql } from "./storage";

const n = (v: unknown) => Number(v) || 0;
type Income = { amount: number; count: number };
const start = (day?: string) => (day ? Date.parse(`${day}T00:00:00+03:00`) : 0);
const end = (day?: string) => (day ? Date.parse(`${day}T00:00:00+03:00`) + 86400_000 : Number.MAX_SAFE_INTEGER);

/** Bulk and bucket water, on the sale date. */
export async function waterSalesIncome(from?: string, to?: string): Promise<Income> {
  const [r] = await sql`SELECT COALESCE(SUM(total_amount - credited_amount),0) AS amount, COUNT(*)::int AS count
    FROM water_sales WHERE status = 'completed' AND sale_date >= ${from ?? "0000-01-01"} AND sale_date <= ${to ?? "9999-12-31"}` as any[];
  return { amount: n(r.amount), count: n(r.count) };
}
/** Metered water, on the day the payment is recorded. Reversed payments don't count. */
export async function meteredWaterIncome(from?: string, to?: string): Promise<Income> {
  const [r] = await sql`SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*)::int AS count
    FROM water_bill_payments WHERE status = 'posted' AND paid_at >= ${start(from)} AND paid_at < ${end(to)}` as any[];
  return { amount: n(r.amount), count: n(r.count) };
}
/** Hotel shop: counter sales and online orders, on the day they are paid or charged to a room. Voided sales don't count. */
export async function shopIncome(from?: string, to?: string): Promise<Income> {
  const [r] = await sql`SELECT COALESCE(SUM(total),0) AS amount, COUNT(*)::int AS count
    FROM shop_orders WHERE sold_at >= ${start(from)} AND sold_at < ${end(to)} AND voided_at IS NULL` as any[];
  return { amount: n(r.amount), count: n(r.count) };
}
/** Meals, drinks and hall extras sold on group bookings, by the day they are for. They belong to the restaurant, bar and conference income. */
export async function groupExtrasIncome(from?: string, to?: string): Promise<Record<"restaurant" | "bar" | "facility", Income>> {
  const rows = await sql`SELECT extra, COALESCE(SUM(total - credited),0) AS amount, COUNT(*)::int AS count FROM group_extras WHERE status <> 'cancelled' AND day >= ${from || "0000"} AND day <= ${to || "9999"} GROUP BY extra` as any[];
  const of = (k: string) => { const r = rows.find((x) => x.extra === k); return { amount: n(r?.amount), count: n(r?.count) }; };
  return { restaurant: of("restaurant"), bar: of("bar"), facility: of("facility") };
}
export async function wifiIncome(from?: string, to?: string): Promise<Income> {
  const [r] = await sql`SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*)::int AS count
    FROM wifi_vouchers WHERE status <> 'cancelled' AND created_at >= ${start(from)} AND created_at < ${end(to)}` as any[];
  return { amount: n(r.amount), count: n(r.count) };
}
/** Payroll as a cost: what approving a payroll run posted to expense accounts, on the posting date, as Finance shows it. Salaries on the staff list are not a cost until then. */
export async function payrollCost(from?: string, to?: string): Promise<Income> {
  const [r] = await sql`SELECT COALESCE(SUM(l.debit::float8::numeric - l.credit::float8::numeric),0) AS amount, COUNT(DISTINCT j.id)::int AS count
    FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id JOIN chart_of_accounts a ON a.id = l.account_id
    WHERE j.source_module = 'payroll' AND j.status = 'posted' AND a.type = 'expense' AND j.entry_date BETWEEN ${from || "0000-01-01"} AND ${to || "9999-12-31"}`;
  return { amount: n(r.amount), count: n(r.count) };
}
