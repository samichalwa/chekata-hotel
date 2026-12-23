// Shop rent for the dashboard and Reports: rent paid on invoices raised here, plus rent invoiced through
// the SHPMS link. The SHPMS part is read from the ledger's income lines, so deposits (a liability) are never
// counted as income, voids and credit notes reduce it, and it always agrees with Finance.
import { sql } from "./storage";

const n = (v: unknown) => Number(v) || 0;
const nextDay = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

export async function rentIncome(from?: string, to?: string): Promise<{ amount: number; count: number }> {
  const a = from ? Date.parse(`${from}T00:00:00+03:00`) : null;
  const b = to ? Date.parse(`${nextDay(to)}T00:00:00+03:00`) : null;
  const [[own], [link]] = await Promise.all([
    sql`SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*)::int AS count FROM rent_invoice_payments
      WHERE TRUE ${a !== null ? sql`AND paid_at >= ${a}` : sql``} ${b !== null ? sql`AND paid_at < ${b}` : sql``}`,
    sql`SELECT COALESCE(SUM(l.credit - l.debit),0) AS amount, COUNT(DISTINCT je.id)::int AS count
      FROM journal_entries je JOIN journal_entry_lines l ON l.journal_entry_id = je.id JOIN chart_of_accounts c ON c.id = l.account_id
      WHERE je.source_module = 'shpms' AND je.status = 'posted' AND c.type = 'income'
        ${from ? sql`AND je.entry_date >= ${from}` : sql``} ${to ? sql`AND je.entry_date <= ${to}` : sql``}`,
  ]) as any[][];
  return { amount: Math.round((n(own.amount) + n(link.amount)) * 100) / 100, count: n(own.count) + n(link.count) };
}
