// Salary advances: asked for, approved under the Approval Matrix, paid, then taken off pay over the months chosen. What staff still owe sits in Staff Advances.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { hotelToday, officeAlert } from "./director";
import { moneyDate, moneyRoute, withFreeRef } from "./settlements";
import { oneAtATime } from "./guards";
import { openEntriesFor } from "./reversals";
import { idOf } from "./payables";
import { prepareChange } from "./changes";

export const ADVANCES_CODE = "1230";
const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export async function advancesAccount(q: any = sql): Promise<number> {
  const [a] = await q`SELECT id FROM chart_of_accounts WHERE code = ${ADVANCES_CODE} AND active = 1`;
  if (!a) throw new ShopError(`Account ${ADVANCES_CODE} Staff Advances is missing or inactive in Finance.`, 409);
  return a.id;
}
// A draft pay run already counts, so two runs can't take the same money. A cancelled one doesn't.
const LIVE = sql`r.reversed_at IS NULL AND (r.payroll_run_id IS NULL OR EXISTS (SELECT 1 FROM payroll_runs p WHERE p.id = r.payroll_run_id AND p.status <> 'cancelled'))`;

/** What to take off one person's pay this month, leaving at least a third of the gross. Someone leaving repays the whole balance if the pay allows. */
export async function advancesDue(staffId: number, month: string, gross: number, net: number, leaving: boolean) {
  const rows = await sql`SELECT a.id, a.amount, a.months, COALESCE((SELECT SUM(r.amount) FROM salary_advance_recoveries r WHERE r.advance_id = a.id AND ${LIVE}), 0)::float8 AS back
    FROM salary_advances a WHERE a.staff_id = ${staffId} AND a.status = 'paid' AND a.first_month <= ${month} ORDER BY a.id` as any[];
  let room = Math.max(0, r2(net - gross / 3)); const out: { advanceId: number; amount: number }[] = [];
  for (const a of rows) {
    const left = r2(n(a.amount) - n(a.back)), part = leaving ? left : Math.min(left, Math.ceil((n(a.amount) / Math.max(1, n(a.months))) * 100) / 100), take = r2(Math.min(part, room));
    if (take > 0) { out.push({ advanceId: a.id, amount: take }); room = r2(room - take); }
  }
  return out;
}

async function list() {
  const rows = await sql`SELECT a.*, s.name AS staff_name, b.name AS bank_name,
      COALESCE((SELECT SUM(r.amount) FROM salary_advance_recoveries r LEFT JOIN payroll_runs p ON p.id = r.payroll_run_id WHERE r.advance_id = a.id AND r.reversed_at IS NULL AND (r.payroll_run_id IS NULL OR p.status = 'approved')), 0)::float8 AS back
    FROM salary_advances a LEFT JOIN staff s ON s.id = a.staff_id LEFT JOIN bank_accounts b ON b.id = a.bank_account_id ORDER BY a.id DESC` as any[];
  const moves = await sql`SELECT r.id, r.advance_id, r.amount, r.created_at, r.created_by, r.paid_on, r.reversed_at, p.run_number, p.period_month, p.status FROM salary_advance_recoveries r LEFT JOIN payroll_runs p ON p.id = r.payroll_run_id
    WHERE r.reversed_at IS NULL AND (p.id IS NULL OR p.status <> 'cancelled') ORDER BY r.id` as any[];
  return rows.map((a) => {
    const balance = a.status === "paid" ? r2(n(a.amount) - n(a.back)) : 0;
    return { id: a.id, number: a.number, staffId: a.staff_id, staffName: a.staff_name ?? `Staff #${a.staff_id}`, amount: n(a.amount), months: a.months, firstMonth: a.first_month, reason: a.reason, status: a.status === "paid" && balance < 0.01 ? "recovered" : a.status,
      recovered: r2(n(a.back)), balance, createdBy: a.created_by, approvedBy: a.approved_by, paidOn: a.paid_on, paidFrom: a.bank_name, paymentReference: a.payment_reference,
      recoveries: moves.filter((m) => m.advance_id === a.id).map((m) => ({ id: m.id, amount: n(m.amount), from: m.run_number ? `${m.run_number} (${m.period_month})` : "Paid back", on: m.paid_on ?? null, waiting: !!m.run_number && m.status !== "approved", cash: !m.run_number })) };
  });
}

export function registerAdvanceRoutes(app: Express) {
  const P = requireModule("payroll"), U = "/api/payroll/advances";
  const one = async (id: number) => { const a = (await list()).find((x) => x.id === id); if (!a) throw new ShopError("Salary advance not found", 404); return a; };
  app.get(U, P, wrap(async (_req, res) => { res.json(await list()); }));
  app.get(`${U}/staff`, P, wrap(async (_req, res) => { res.json((await storage.listStaff()).filter((s) => s.status === "active").map((s) => ({ id: s.id, name: s.name }))); }));

  app.post(U, P, wrap(async (req, res) => {
    const b = req.body ?? {}, staffId = Number(b.staffId) || 0, amount = r2(n(b.amount)), months = Number(b.months), reason = str(b.reason, 300), firstMonth = b.firstMonth;
    const s = (await storage.listStaff()).find((x) => x.id === staffId);
    if (!s || s.status !== "active") throw new ShopError("Choose an active member of staff.");
    if (!(amount > 0)) throw new ShopError("Enter the amount.");
    if (!Number.isInteger(months) || months < 1 || months > 24) throw new ShopError("Recover over 1 to 24 whole months.");
    if (!isMonth(firstMonth) || firstMonth < hotelToday().slice(0, 7)) throw new ShopError("The first month to recover can't be in the past.");
    if (reason.length < 3) throw new ShopError("Give the reason.");
    await advancesAccount();
    const owes = (await list()).filter((a) => a.staffId === staffId).reduce((t, a) => t + a.balance, 0);
    const send = await prepareChange(req, { type: "salary_advance", amount, target: `advance:${staffId}`, title: `Salary advance of ${kes(amount)} for ${s.name}`, staffId, page: "/payroll/advances", payload: { staffId, amount, months, reason, firstMonth },
      lines: [{ label: "Staff member", to: s.name }, { label: "Reason", to: reason }, { label: "Recovered from pay", to: `${months} month${months === 1 ? "" : "s"} from ${new Date(`${firstMonth}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })}, about ${kes(Math.ceil(amount / months))} a month` }, { label: "Already owes", to: kes(owes) }] });
    res.status(201).json(await send());
  }));

  app.post(`${U}/:id/pay`, P, wrap(async (req, res) => {
    const id = idOf(req), by = who(req), date = await moneyDate(req.body?.paidOn), route = await moneyRoute(req.body);
    const a = await withFreeRef(route.reference, () => oneAtATime(async () => {
      const x = await one(id);
      if (x.status !== "approved") throw new ShopError(x.paidOn ? "This advance is already paid." : `This advance is ${x.status}.`, 409);
      const label = `Salary advance ${x.number}, ${x.staffName}`;
      const j = await storage.postJournalEntry({ entryDate: date, description: label, sourceModule: "salary-advance", sourceId: id, createdBy: by, createdAt: Date.now() } as any,
        [{ accountId: await advancesAccount(), debit: x.amount, credit: 0, description: label }, { accountId: route.bank.glAccountId, debit: 0, credit: x.amount, description: `Paid from ${route.bank.name}` }]).catch((e: any) => { throw new ShopError(e?.message ?? "Finance refused the entry.", 409); });
      await sql`UPDATE salary_advances SET status = 'paid', paid_on = ${date}, paid_by = ${by}, payment_method = ${route.method}, payment_reference = ${route.reference}, bank_account_id = ${route.bank.id}, payment_journal_id = ${j.id} WHERE id = ${id}`;
      return x;
    }));
    void officeAlert("payroll", { category: "payment", title: `Salary advance paid: ${kes(a.amount)}`, body: `${a.staffName}, ${a.number}, by ${route.how} from ${route.bank.name}. Recorded by ${by}.`, linkPath: "/payroll/advances", page: "/payroll/advances" });
    res.json(await one(id));
  }));

  /** Money handed back outside pay, for example by someone who has left. */
  app.post(`${U}/:id/repay`, P, wrap(async (req, res) => {
    const id = idOf(req), by = who(req), amount = r2(n(req.body?.amount)), date = await moneyDate(req.body?.paidOn), route = await moneyRoute(req.body);
    const a = await withFreeRef(route.reference, () => oneAtATime(async () => {
      const x = await one(id);
      if (x.status !== "paid") throw new ShopError("Nothing is owed on this advance.", 409);
      const held = x.recoveries.filter((r) => r.waiting).reduce((t, r) => t + r.amount, 0), left = r2(x.balance - held);
      if (!(amount > 0)) throw new ShopError("Enter the amount.");
      if (amount > left + 0.004) throw new ShopError(`Only ${kes(left)} is still owed${held ? `, after ${kes(held)} on a pay run waiting for approval` : ""}.`);
      const label = `Salary advance ${x.number} paid back, ${x.staffName}`;
      const j = await storage.postJournalEntry({ entryDate: date, description: label, sourceModule: "salary-advance", sourceId: id, createdBy: by, createdAt: Date.now() } as any,
        [{ accountId: route.bank.glAccountId, debit: amount, credit: 0, description: `Paid into ${route.bank.name}` }, { accountId: await advancesAccount(), debit: 0, credit: amount, description: label }]).catch((e: any) => { throw new ShopError(e?.message ?? "Finance refused the entry.", 409); });
      await sql`INSERT INTO salary_advance_recoveries (advance_id, amount, paid_on, payment_method, payment_reference, bank_account_id, journal_entry_id, created_by, created_at) VALUES (${id}, ${amount}, ${date}, ${route.method}, ${route.reference}, ${route.bank.id}, ${j.id}, ${by}, ${Date.now()})`;
      return x;
    }));
    void officeAlert("payroll", { category: "payment", title: `Salary advance paid back: ${kes(amount)}`, body: `${a.staffName}, ${a.number}, into ${route.bank.name}. Recorded by ${by}.`, linkPath: "/payroll/advances", page: "/payroll/advances" });
    res.json(await one(id));
  }));

  /** An unpaid advance is dropped. A paid one goes back to unpaid, as long as nothing has been recovered. */
  app.post(`${U}/:id/undo`, P, wrap(async (req, res) => {
    const id = idOf(req), by = who(req), reason = str(req.body?.reason, 300);
    if (reason.length < 3) throw new ShopError("Give the reason.");
    await oneAtATime(async () => {
      const x = await one(id), [a] = await sql`SELECT payment_journal_id FROM salary_advances WHERE id = ${id}` as any[];
      if (x.status === "approved") return void await sql`UPDATE salary_advances SET status = 'cancelled', cancel_reason = ${`${reason} (${by})`} WHERE id = ${id}`;
      if (x.status !== "paid") throw new ShopError(`This advance is ${x.status}.`, 409);
      const last = [...x.recoveries].reverse().find((r) => r.cash);
      if (last) {
        const [r] = await sql`SELECT journal_entry_id FROM salary_advance_recoveries WHERE id = ${last.id}` as any[];
        await openEntriesFor([], [r.journal_entry_id]);
        await storage.cancelJournalEntry(r.journal_entry_id, by, `Money back on ${x.number} undone: ${reason}`);
        return void await sql`UPDATE salary_advance_recoveries SET reversed_at = ${Date.now()}, reversed_by = ${by}, payment_reference = NULL, void_reference = payment_reference WHERE id = ${last.id}`;
      }
      if (x.recoveries.length) throw new ShopError("Some of this advance is already taken off pay. Cancel that pay run first.", 409);
      if (a.payment_journal_id) { await openEntriesFor([], [a.payment_journal_id]); await storage.cancelJournalEntry(a.payment_journal_id, by, `Salary advance ${x.number} payment undone: ${reason}`); }
      await sql`UPDATE salary_advances SET status = 'approved', paid_on = NULL, paid_by = NULL, payment_method = NULL, payment_reference = NULL, bank_account_id = NULL, payment_journal_id = NULL WHERE id = ${id}`;
    });
    res.json(await one(id));
  }));
}
