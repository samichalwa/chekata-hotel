// Shop rent for the dashboard, daily report and Reports, counted on the date it was PAID: payments on invoices
// raised here, plus payments that came through the SHPMS link. (Finance itself posts rent on the invoice date.)
// A linked payment covers its lease's invoices oldest first; the share of an invoice that is a deposit (posted to
// a liability account) is left out, so deposits are never counted as income. Voided payments don't count.
import { sql } from "./storage";

const n = (v: unknown) => Number(v) || 0;
const r2 = (v: number) => Math.round(v * 100) / 100;
const nextDay = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };

export type LinkedInvoice = { lease_id: unknown; total: unknown; deposit: unknown };
export type LinkedPayment = { lease_id: unknown; amount: unknown; paid_on: string };

/** Rent part of each payment. Both lists must be in order, oldest first. Money paid ahead of an invoice is rent. */
export function rentParts(invoices: LinkedInvoice[], payments: LinkedPayment[]): { paidOn: string; amount: number }[] {
  const open = new Map<number, { left: number; rentShare: number }[]>();
  for (const i of invoices) {
    const total = n(i.total);
    if (total <= 0) continue;
    const k = Number(i.lease_id);
    open.set(k, [...(open.get(k) ?? []), { left: total, rentShare: Math.min(1, Math.max(0, (total - n(i.deposit)) / total)) }]);
  }
  return payments.map((p) => {
    let left = n(p.amount), rent = 0;
    for (const i of open.get(Number(p.lease_id)) ?? []) {
      if (left <= 0.004) break;
      const take = Math.min(left, i.left);
      i.left -= take; left -= take; rent += take * i.rentShare;
    }
    return { paidOn: String(p.paid_on).slice(0, 10), amount: r2(rent + Math.max(0, left)) };
  });
}

export async function rentIncome(from?: string, to?: string): Promise<{ amount: number; count: number }> {
  const a = from ? Date.parse(`${from}T00:00:00+03:00`) : null;
  const b = to ? Date.parse(`${nextDay(to)}T00:00:00+03:00`) : null;
  const [[own], invoices, payments] = await Promise.all([
    sql`SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*)::int AS count FROM rent_invoice_payments
      WHERE TRUE ${a !== null ? sql`AND paid_at >= ${a}` : sql``} ${b !== null ? sql`AND paid_at < ${b}` : sql``}`,
    sql`SELECT i.lease_id, i.total_amount AS total, COALESCE((SELECT SUM(l.credit - l.debit) FROM journal_entry_lines l
        JOIN chart_of_accounts c ON c.id = l.account_id WHERE l.journal_entry_id = i.journal_entry_id AND c.type = 'liability'),0) AS deposit
      FROM rent_invoices i WHERE i.shpms_invoice_id IS NOT NULL AND i.status <> 'cancelled' ORDER BY i.id`,
    sql`SELECT lease_id, amount, paid_on FROM shpms_payments WHERE status = 'posted' ORDER BY paid_on, id`,
  ]) as any[][];
  const linked = rentParts(invoices as LinkedInvoice[], payments as LinkedPayment[]).filter((p) => p.amount > 0 && (!from || p.paidOn >= from) && (!to || p.paidOn <= to));
  return { amount: r2(n(own.amount) + linked.reduce((t, p) => t + p.amount, 0)), count: n(own.count) + linked.length };
}
