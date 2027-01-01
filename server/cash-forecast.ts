// Cash forecast. Nothing here posts or changes money: it reads what is already owed to the hotel and by the hotel, adds the items staff expect, and runs the cash forward.
import type { Express } from "express";
import { requireModule } from "./auth";
import { openBills } from "./bills";
import { hotelToday } from "./director";
import { idOf, isDate } from "./payables";
import { ShopError, n, r2, str, who, wrap } from "./shop";
import { sql } from "./storage";
import { addDaysIso } from "@shared/bills";
import { addMonths, monthsBetween, monthsFrom } from "@shared/budget-model";
import { PAYROLL_FROM, REPEATS, datesOf, dayOf, type CashForecast, type CashItem, type CashLine, type CashSetup, type Repeat } from "@shared/cash-forecast";

const P = "/api/cash-forecast";
/** The income stream each kind of expected money belongs to, so budgeted sales never count it a second time. */
const STREAM: Record<string, string> = { "Room bookings": "accommodation", "Hall bookings": "conference", "Group meals and extras": "restaurant", "Movie seats": "movie_seats", "Rent and electricity": "shop_rentals", "Water bills": "water_bills" };

export async function readSetup(): Promise<CashSetup> {
  const [s] = await sql`SELECT * FROM cash_forecast_setup WHERE id = 1` as any[];
  return s ? { minimum: n(s.minimum), weeks: s.weeks, payDay: s.pay_day, statutoryDay: s.statutory_day, payrollFrom: s.payroll_from, countOverdue: !!s.count_overdue, leaveOut: JSON.parse(s.leave_out) }
    : { minimum: 0, weeks: 12, payDay: 28, statutoryDay: 9, payrollFrom: "last", countOverdue: false, leaveOut: [] };
}
export async function readItems(today: string): Promise<CashItem[]> {
  const rows = await sql`SELECT * FROM cash_forecast_items ORDER BY id` as any[], far = addDaysIso(today, 800);
  return rows.map((r) => { const i = { id: r.id, direction: r.direction, name: r.name, amount: n(r.amount), firstOn: r.first_on, repeat: r.repeat as Repeat, until: r.until, doneTo: r.done_to, notes: r.notes, createdBy: r.created_by }; return { ...i, next: datesOf(i, today, far)[0] ?? null }; })
    .sort((a, b) => (a.next ?? "9").localeCompare(b.next ?? "9") || a.id - b.id);
}

export const cashAccounts = async () => await sql`SELECT ba.id, ba.name, ba.gl_account_id AS gl, ba.opening_balance + COALESCE((SELECT SUM(l.debit - l.credit) FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE j.status = 'posted' AND l.account_id = ba.gl_account_id), 0) AS balance FROM bank_accounts ba WHERE ba.active = 1 ORDER BY ba.name` as any[];

async function forecast(sales: boolean, costs: boolean): Promise<CashForecast> {
  const today = hotelToday(), setup = await readSetup(), last = addDaysIso(today, setup.weeks * 7 - 1), months = monthsFrom(today.slice(0, 7), monthsBetween(today.slice(0, 7), last.slice(0, 7)) + 1);
  const [accounts, items, rooms, halls, extras, seats, rent, leases, water, bills, vouchers, advances, runs, budget] = await Promise.all([
    cashAccounts(),
    readItems(today),
    sql`SELECT b.guest_name AS name, b.group_name, r.name AS what, b.check_in, b.check_out, b.status, (b.total_amount - COALESCE(b.credited_amount, 0) - b.amount_paid)::float8 AS due FROM accommodation_bookings b LEFT JOIN rooms r ON r.id = b.room_id WHERE b.status IN ('confirmed', 'checked_in', 'checked_out')`,
    sql`SELECT b.client_name AS name, b.group_name, f.name AS what, b.event_date AS day, (b.total_amount - COALESCE(b.credited_amount, 0) - b.amount_paid)::float8 AS due FROM facility_bookings b LEFT JOIN facilities f ON f.id = b.facility_id WHERE b.status IN ('confirmed', 'completed')`,
    sql`SELECT g.name, e.description AS what, e.day, (e.total - e.credited - e.amount_paid)::float8 AS due FROM group_extras e JOIN booking_groups g ON g.id = e.group_id WHERE e.status = 'active'`,
    sql`SELECT s.name AS what, s.show_date AS day, SUM(b.ticket_price - COALESCE(b.credited_amount, 0) - b.amount_paid)::float8 AS due FROM movie_seat_bookings b JOIN movie_shows s ON s.id = b.show_id WHERE b.status <> 'cancelled' AND s.status <> 'cancelled' GROUP BY s.id, s.name, s.show_date`,
    sql`SELECT i.lease_id, i.period_month, i.invoice_number, i.due_date AS day, i.status, t.name, (i.total_amount - i.amount_paid)::float8 AS due FROM rent_invoices i LEFT JOIN tenancy_leases l ON l.id = i.lease_id LEFT JOIN tenants t ON t.id = l.tenant_id WHERE i.status <> 'cancelled'`,
    sql`SELECT l.id, l.monthly_rent::float8 AS rent, l.lease_start, l.lease_end, l.due_day_of_month AS day, t.name, s.shop_number FROM tenancy_leases l LEFT JOIN tenants t ON t.id = l.tenant_id LEFT JOIN shops s ON s.id = l.shop_id WHERE l.status = 'active'`,
    sql`SELECT b.bill_number, b.due_date AS day, c.name, (b.current_charges - b.amount_paid)::float8 AS due FROM water_bills b LEFT JOIN water_customers c ON c.id = b.customer_id WHERE b.status IN ('unpaid', 'partially_paid')`,
    openBills(),
    sql`SELECT voucher_number, voucher_date AS day, payee_name, amount::float8 AS due FROM payment_vouchers v WHERE status = 'approved' AND NOT EXISTS (SELECT 1 FROM supplier_bill_payments p WHERE p.voucher_id = v.id)`,
    sql`SELECT a.number, a.amount::float8 AS due, s.name FROM salary_advances a LEFT JOIN staff s ON s.id = a.staff_id WHERE a.status = 'approved'`,
    sql`SELECT r.run_number, r.period_month AS month, r.status, r.paid_on, SUM(l.net_pay)::float8 AS net, SUM(l.advance_recovered)::float8 AS recovered,
      SUM(l.paye_amount + l.nssf_employee_amount + l.nssf_employer_amount + l.shif_amount + l.housing_levy_employee_amount + l.housing_levy_employer_amount)::float8 AS statutory
      FROM payroll_runs r JOIN payroll_lines l ON l.payroll_run_id = r.id WHERE r.status NOT IN ('cancelled', 'rejected') GROUP BY r.id ORDER BY r.period_month, r.id`,
    sql`SELECT v.name, l.month, l.line_code AS code, l.line_group AS grp, l.amount::float8 AS amount FROM budget_versions v JOIN budget_version_lines l ON l.version_id = v.id WHERE v.status = 'approved'`,
  ]) as [any[], CashItem[], ...any[][]];

  const lines: CashLine[] = [], overdue = { amount: 0, count: 0 };
  const weekOf = (d: string) => Math.floor((Date.parse(d) - Date.parse(today)) / 604_800_000);
  const add = (direction: "in" | "out", kind: string, label: string, amount: number, date: string) => { if (amount >= 0.5 && date >= today && date <= last) lines.push({ week: weekOf(date), direction, kind, label, amount: r2(amount), date }); };
  /** Money a customer should have paid already is only counted when the setup says so. */
  const owed = (kind: string, label: string, amount: number, due: string) => {
    if (!(amount >= 0.5)) return;
    if (due >= today) return add("in", kind, label, amount, due);
    overdue.amount = r2(overdue.amount + amount); overdue.count++;
    if (setup.countOverdue) lines.push({ week: 0, direction: "in", kind: "Overdue from customers", label, amount: r2(amount), date: due });
  };
  const joined = (...p: (string | null | undefined)[]) => p.filter(Boolean).join(", ");
  // Guests pay on arrival. Whoever is already in the hotel pays by check-out.
  for (const b of rooms) owed("Room bookings", joined(b.group_name ?? b.name, b.what), b.due, b.status === "confirmed" && b.check_in >= today ? b.check_in : b.check_out);
  for (const b of halls) owed("Hall bookings", joined(b.group_name ?? b.name, b.what), b.due, b.day);
  for (const b of extras) owed("Group meals and extras", joined(b.name, b.what), b.due, b.day);
  for (const b of seats) owed("Movie seats", b.what, b.due, b.day);
  for (const b of rent) if (b.status !== "paid") owed("Rent and electricity", joined(b.name, b.invoice_number), b.due, b.day);
  for (const b of water) owed("Water bills", joined(b.name, b.bill_number), b.due, b.day);
  const invoiced = new Set(rent.map((i) => `${i.lease_id}:${i.period_month}`));
  for (const l of leases) for (const m of months) {
    if (invoiced.has(`${l.id}:${m}`) || l.lease_start.slice(0, 7) > m || (l.lease_end && l.lease_end.slice(0, 7) < m)) continue;
    const from = dayOf(m, l.day); add("in", "Rent and electricity", joined(l.name, l.shop_number, "rent not yet invoiced"), l.rent, from < l.lease_start ? l.lease_start : from);
  }

  const soon = (d: string) => (d < today ? today : d);
  for (const b of bills) add("out", "Supplier bills", joined(b.supplier, b.number), b.balance, soon(b.dueDate));
  for (const v of vouchers) add("out", "Payment vouchers", joined(v.payee_name, v.voucher_number), v.due, soon(v.day));
  for (const a of advances) add("out", "Payroll", joined(a.name, `salary advance ${a.number}`), a.due, today);

  // Payroll: pay runs already made, then the months ahead from the last approved one or the budget.
  const PAYE = "PAYE, SHIF, NSSF and Housing Levy", byMonth = new Map<string, any[]>();
  for (const r of runs) byMonth.set(r.month, [...(byMonth.get(r.month) ?? []), r]);
  for (const r of runs) {
    if (!r.paid_on) add("out", "Payroll", `Salaries, ${r.run_number}`, r.net, soon(dayOf(r.month, setup.payDay)));
    add("out", "Payroll", `${PAYE}, ${r.run_number}`, r.statutory, dayOf(addMonths(r.month, 1), setup.statutoryDay));
  }
  const model = Array.from(byMonth.values()).filter((l) => l.every((r) => r.status === "approved")).pop(), sum = (l: any[], k: string) => l.reduce((t, r) => t + n(r[k]), 0);
  for (const m of months) {
    if (byMonth.has(m)) continue;
    const pay = soon(dayOf(m, setup.payDay));
    if (setup.payrollFrom === "budget") add("out", "Payroll", `Payroll for ${m}, from the budget`, sum(budget.filter((b) => b.month === m && b.code === "payroll"), "amount"), pay);
    if (setup.payrollFrom === "last" && model && m > model[0].month) {
      add("out", "Payroll", `Salaries for ${m}, as in ${model[0].month}`, sum(model, "net") + sum(model, "recovered"), pay);
      add("out", "Payroll", `${PAYE} for ${m}, as in ${model[0].month}`, sum(model, "statutory"), dayOf(addMonths(m, 1), setup.statutoryDay));
    }
  }
  for (const i of items) for (const d of datesOf(i, today, last)) add(i.direction, i.direction === "in" ? "Other expected money in" : "Regular and expected costs", i.name, i.amount, d);

  // The budget fills in only what the lines above don't already cover in that month, spread evenly over the days left.
  const spread = (direction: "in" | "out", kind: string, label: string, month: string, amount: number, already: number) => {
    const total = Number(dayOf(month, 31).slice(8)), from = soon(`${month}-01`), end = dayOf(month, 31) < last ? dayOf(month, 31) : last, days: string[] = [];
    for (let d = from; d <= end; d = addDaysIso(d, 1)) days.push(d);
    const left = (amount * days.length) / total - already; if (left < 1) return;
    const per = new Map<number, number>(); for (const d of days) per.set(weekOf(d), (per.get(weekOf(d)) ?? 0) + 1);
    per.forEach((k, week) => { const amount = r2((left * k) / days.length), same = lines.find((l) => l.week === week && l.kind === kind && l.label === label); if (same) same.amount = r2(same.amount + amount); else lines.push({ week, direction, kind, label, amount, date: null }); });
  };
  const known = lines.slice(), inMonth = (m: string, f: (l: CashLine) => boolean) => known.filter((l) => l.date && l.date >= today && l.date.startsWith(m) && f(l)).reduce((t, l) => t + l.amount, 0);
  if (sales) {
    const targets = await sql`SELECT b.month, b.income_stream_code AS code, COALESCE(i.label, b.income_stream_code) AS label, SUM(b.budgeted_amount)::float8 AS amount FROM budget_lines b
      LEFT JOIN (SELECT i.code, i.label FROM definition_list_items i JOIN definition_lists d ON d.id = i.list_id AND d.list_key = 'income_stream') i ON i.code = b.income_stream_code WHERE b.month IN ${sql(months)} GROUP BY 1, 2, 3` as any[];
    for (const t of targets) spread("in", "Budgeted sales", t.label, t.month, t.amount, inMonth(t.month, (l) => STREAM[l.kind] === t.code));
  }
  if (costs) for (const m of months) {
    const all = budget.filter((b) => b.month === m && b.grp !== "income" && !["payroll", "depreciation"].includes(b.code));
    spread("out", "Budgeted costs", "Running costs, loan and stock in the budget", m, sum(all, "amount"), inMonth(m, (l) => l.direction === "out" && l.kind !== "Payroll"));
  }

  const counted = accounts.map((a) => ({ id: a.id, name: a.name, balance: r2(n(a.balance)), counted: !setup.leaveOut.includes(a.id) })), opening = r2(counted.reduce((t, a) => t + (a.counted ? a.balance : 0), 0));
  let cash = opening;
  const weeks = Array.from({ length: setup.weeks }, (_, w) => {
    const of = (d: string) => r2(lines.filter((l) => l.week === w && l.direction === d).reduce((t, l) => t + l.amount, 0)), open = cash, i = of("in"), o = of("out"); cash = r2(open + i - o);
    return { from: addDaysIso(today, w * 7), to: addDaysIso(today, w * 7 + 6), open, in: i, out: o, close: cash };
  });
  return { today, opening, accounts: counted, weeks, lines, overdue, items, setup, budget: budget[0]?.name ?? null };
}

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
  app.get(P, A, wrap(async (req, res) => res.json(await forecast(req.query.sales === "1", req.query.costs === "1"))));
  app.post(`${P}/items`, A, wrap(async (req, res) => { const [r] = await sql`INSERT INTO cash_forecast_items ${sql({ ...readItem(req.body), created_by: who(req), created_at: Date.now() } as any)} RETURNING id` as any[]; res.status(201).json({ id: r.id }); }));
  app.put(`${P}/items/:id`, A, wrap(async (req, res) => { found(await sql`UPDATE cash_forecast_items SET ${sql(readItem(req.body) as any)} WHERE id = ${idOf(req)}`); res.json({ ok: true }); }));
  app.delete(`${P}/items/:id`, A, wrap(async (req, res) => { found(await sql`DELETE FROM cash_forecast_items WHERE id = ${idOf(req)}`); res.status(204).end(); }));
  // Paid or received before its date: that date no longer counts. An empty date takes this back.
  app.post(`${P}/items/:id/done`, A, wrap(async (req, res) => {
    const to = req.body?.date ?? null; if (to !== null && !isDate(to)) throw new ShopError("Enter the date.");
    found(await sql`UPDATE cash_forecast_items SET done_to = ${to} WHERE id = ${idOf(req)}`); res.json({ ok: true });
  }));
  app.put(`${P}/setup`, A, wrap(async (req, res) => {
    const b = req.body ?? {}, whole = (v: unknown, min: number, max: number, what: string) => { const x = Number(v); if (!Number.isInteger(x) || x < min || x > max) throw new ShopError(`${what} must be between ${min} and ${max}.`); return x; };
    const minimum = r2(Number(b.minimum)); if (!(minimum >= 0) || minimum > 1e10) throw new ShopError("Enter the minimum cash. Use 0 for none.");
    if (!Object.hasOwn(PAYROLL_FROM, b.payrollFrom)) throw new ShopError("Choose how payroll is estimated.");
    const v = { minimum, weeks: whole(b.weeks, 4, 26, "Weeks"), pay_day: whole(b.payDay, 1, 31, "The pay day"), statutory_day: whole(b.statutoryDay, 1, 31, "The payroll tax day"), payroll_from: b.payrollFrom, count_overdue: b.countOverdue ? 1 : 0,
      leave_out: JSON.stringify((Array.isArray(b.leaveOut) ? b.leaveOut : []).map(Number).filter(Number.isInteger)), updated_by: who(req), updated_at: Date.now() };
    await sql`INSERT INTO cash_forecast_setup ${sql({ id: 1, ...v } as any)} ON CONFLICT (id) DO UPDATE SET ${sql(v as any)}`;
    res.json(await readSetup());
  }));
}
