// Cash forecast: the expected items and the setup. The forecast itself is in budget-cash.ts. Nothing here posts or changes money.
import type { Express } from "express";
import { requireModule } from "./auth";
import { hotelToday } from "./director";
import { idOf, isDate } from "./payables";
import { ShopError, n, r2, str, who, wrap } from "./shop";
import { sql } from "./storage";
import { addDaysIso } from "@shared/bills";
import { REPEATS, datesOf, type CashItem, type CashPage, type CashSetup, type Repeat } from "@shared/cash-forecast";

const P = "/api/cash-forecast";
export async function readSetup(): Promise<CashSetup> {
  const [s] = await sql`SELECT * FROM cash_forecast_setup WHERE id = 1` as any[];
  return s ? { minimum: n(s.minimum), leaveOut: JSON.parse(s.leave_out) } : { minimum: 0, leaveOut: [] };
}
export async function readItems(today: string): Promise<CashItem[]> {
  const rows = await sql`SELECT * FROM cash_forecast_items ORDER BY id` as any[], far = addDaysIso(today, 800);
  return rows.map((r) => { const i = { id: r.id, direction: r.direction, name: r.name, amount: n(r.amount), firstOn: r.first_on, repeat: r.repeat as Repeat, until: r.until, doneTo: r.done_to, notes: r.notes, createdBy: r.created_by }; return { ...i, next: datesOf(i, today, far)[0] ?? null }; })
    .sort((a, b) => (a.next ?? "9").localeCompare(b.next ?? "9") || a.id - b.id);
}

export const cashAccounts = async () => await sql`SELECT ba.id, ba.name, ba.gl_account_id AS gl, ba.opening_balance + COALESCE((SELECT SUM(l.debit - l.credit) FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE j.status = 'posted' AND l.account_id = ba.gl_account_id), 0) AS balance FROM bank_accounts ba WHERE ba.active = 1 ORDER BY ba.name` as any[];

function readItem(b: any) {
  const v = { direction: b?.direction, name: str(b?.name, 120), amount: r2(n(b?.amount)), first_on: b?.firstOn, repeat: b?.repeat as Repeat, until: b?.repeat !== "once" && b?.until ? b.until : null, notes: str(b?.notes, 300) || null };
  if (!["in", "out"].includes(v.direction)) throw new ShopError("Choose money in or money out.");
  if (v.name.length < 2) throw new ShopError("Enter what it is for.");
  if (!(v.amount > 0) || v.amount > 1e9) throw new ShopError("Enter the amount.");
  if (!isDate(v.first_on)) throw new ShopError("Enter the date.");
  if (!Object.hasOwn(REPEATS, v.repeat)) throw new ShopError("Choose how often it happens.");
  if (v.until && (!isDate(v.until) || v.until < v.first_on)) throw new ShopError("The last date can't be before the first date.");
  return v;
}

export function registerCashForecastRoutes(app: Express) {
  const A = requireModule("finance"), found = (r: any) => { if (!r.count) throw new ShopError("That item was not found.", 404); };
  app.get(P, A, wrap(async (_req, res) => {
    const today = hotelToday(), [accounts, items, setup] = await Promise.all([cashAccounts(), readItems(today), readSetup()]);
    res.json({ today, accounts: accounts.map((a) => ({ id: a.id, name: a.name })), items, setup } satisfies CashPage);
  }));
  app.post(`${P}/items`, A, wrap(async (req, res) => { const [r] = await sql`INSERT INTO cash_forecast_items ${sql({ ...readItem(req.body), created_by: who(req), created_at: Date.now() } as any)} RETURNING id` as any[]; res.status(201).json({ id: r.id }); }));
  app.put(`${P}/items/:id`, A, wrap(async (req, res) => { found(await sql`UPDATE cash_forecast_items SET ${sql(readItem(req.body) as any)} WHERE id = ${idOf(req)}`); res.json({ ok: true }); }));
  app.delete(`${P}/items/:id`, A, wrap(async (req, res) => { found(await sql`DELETE FROM cash_forecast_items WHERE id = ${idOf(req)}`); res.status(204).end(); }));
  // Paid or received before its date: that date no longer counts. An empty date takes this back.
  app.post(`${P}/items/:id/done`, A, wrap(async (req, res) => {
    const to = req.body?.date ?? null; if (to !== null && !isDate(to)) throw new ShopError("Enter the date.");
    found(await sql`UPDATE cash_forecast_items SET done_to = ${to} WHERE id = ${idOf(req)}`); res.json({ ok: true });
  }));
  app.put(`${P}/setup`, A, wrap(async (req, res) => {
    const b = req.body ?? {}, minimum = r2(Number(b.minimum)); if (!(minimum >= 0) || minimum > 1e10) throw new ShopError("Enter the minimum cash. Use 0 for none.");
    const v = { minimum, leave_out: JSON.stringify((Array.isArray(b.leaveOut) ? b.leaveOut : []).map(Number).filter(Number.isInteger)), updated_by: who(req), updated_at: Date.now() };
    await sql`INSERT INTO cash_forecast_setup ${sql({ id: 1, pay_day: 28, statutory_day: 9, payroll_from: "budget", count_overdue: 0, ...v } as any)} ON CONFLICT (id) DO UPDATE SET ${sql(v as any)}`;
    res.json(await readSetup());
  }));
}
