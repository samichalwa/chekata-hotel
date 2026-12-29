// Finishing the money on records that used to stop halfway: credit notes on paid bills, assets sold or
// written off, and net pay leaving the bank. Each one posts to Finance and can be traced to its record.
import type { Express, Request } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { parseReceiptPosting } from "@shared/receipt-posting";
import { ShopError, holdReference, kes, n, r2, str, who, wrap } from "./shop";
import { hotelToday, officeAlert } from "./director";
import { duplicateRefMessage, findReferenceUse, isRealRef, normalizeRef } from "./payment-refs";
import { oneAtATime } from "./guards";
import { openEntriesFor } from "./reversals";
import { depositNo } from "./guest-deposits";
import { noteRefund, refundLeft } from "./cancel-rule";

const METHODS: Record<string, string> = { cash: "cash", mpesa: "M-Pesa", bank_transfer: "bank transfer" };
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

/** Refuses a date in the future or in a closed month. */
export async function moneyDate(raw: unknown): Promise<string> {
  const date = raw ? String(raw) : hotelToday();
  if (!isDate(date)) throw new ShopError("Enter a valid date.");
  if (date > hotelToday()) throw new ShopError("The date can't be in the future.");
  const period = await storage.findOpenPeriodForDate(date);
  if (period?.status === "closed") throw new ShopError(`The accounting period "${period.name}" is closed. Reopen it in Finance, or use a later date.`, 409);
  return date;
}
/** How money left or came in: method, cash or bank account and reference, all checked. */
export async function moneyRoute(b: any) {
  const method = str(b?.paymentMethod, 20), bank = await storage.getBankAccount(Number(b?.bankAccountId) || 0), ref = normalizeRef(b?.paymentReference);
  if (!METHODS[method]) throw new ShopError("Choose cash, M-Pesa or bank transfer.");
  if (!bank || !bank.active) throw new ShopError("Choose the cash or bank account.");
  if (method === "mpesa" && !isRealRef(ref)) throw new ShopError("Enter the M-Pesa code.");
  return { method, how: METHODS[method], bank, reference: isRealRef(ref) ? ref : null };
}
/** Runs with the reference held, after checking it was never used before. */
export async function withFreeRef<T>(ref: string | null, run: () => Promise<T>): Promise<T> {
  if (!ref) return run();
  return holdReference(ref, async () => {
    const used = await findReferenceUse(ref);
    if (used) throw new ShopError(duplicateRefMessage(ref, used), 409);
    return run();
  });
}
const post = (date: string, description: string, sourceModule: string, sourceId: number, by: string, lines: { accountId: number; debit: number; credit: number; description: string }[]) =>
  storage.postJournalEntry({ entryDate: date, description, sourceModule, sourceId, createdBy: by, createdAt: Date.now() } as any, lines.filter((l) => l.debit > 0.004 || l.credit > 0.004) as any)
    .catch((e: any) => { throw new ShopError(e?.message ?? "Finance refused the entry.", 409); });

/** A cancelled booking gives back no more than was agreed. */
async function checkRefund(kind: string, id: number, due: number) {
  const left = await refundLeft(kind, id);
  if (left !== null && due > left + 0.5) throw new ShopError(left ? `Only ${kes(left)} is due back on this cancelled booking. Issue the credit note so that ${kes(left)} is refunded, or change the refund first.` : "Nothing is due back on this cancelled booking. Change the refund first if it was agreed.", 409);
}

// ---------- credit notes on a paid bill ----------
type CreditOf = { category: string; income?: string; sourceId: number; due: number; name: string; phone?: string | null; email?: string | null; what: string; link: string; module: Parameters<typeof officeAlert>[0] };
type Issued = { ok: true; document: { id: number } } | { ok: false; error: string };
/** Issues a credit note. When the customer has then paid more than the bill, the extra is refunded or kept as a deposit, and `lower` takes it off what they have paid. */
export async function creditAndSettle<T extends Issued>(req: Request, c: CreditOf, issue: () => Promise<T>, lower: (amount: number) => Promise<unknown>): Promise<T> {
  const due = r2(c.due), by = who(req), r = req.body?.refund;
  if (!(due > 0.004)) return issue();
  await checkRefund(c.category, c.sourceId, due);
  const kind = r?.kind;
  if (kind !== "refund" && kind !== "deposit") return { ok: false, error: `${kes(due)} was already paid. Choose whether to refund it or keep it as a deposit.` } as any;
  const settings = await storage.getSettings() as any, cfg = parseReceiptPosting(settings.receiptPosting);
  const income = Number(cfg.income[c.income ?? c.category] || cfg.income.default) || 0, held = Number(settings.waterDepositAccountId) || 0;
  if (cfg.enabled && !income) throw new ShopError("Choose the income account for this in Settings, Receipts to Finance, first.", 409);
  if (cfg.enabled && kind === "deposit" && !held) throw new ShopError("Choose the Deposits account in Water, Tariffs first.", 409);
  const date = await moneyDate(null), route = kind === "refund" ? await moneyRoute(r) : null;
  return withFreeRef(route?.reference ?? null, async () => {
    const label = route ? `Refund to ${c.name}, ${c.what}` : `Credit kept as a deposit for ${c.name}, ${c.what}`;
    const j = cfg.enabled ? await post(date, label, "credit-notes", c.sourceId, by, [
      { accountId: income, debit: due, credit: 0, description: `${c.income ?? c.category} income returned` },
      route ? { accountId: route.bank.glAccountId, debit: 0, credit: due, description: `Paid from ${route.bank.name}` } : { accountId: held, debit: 0, credit: due, description: "Guest deposit held" },
    ]) : null;
    let out: T;
    try { out = await issue(); } catch (e) { if (j) await storage.cancelJournalEntry(j.id, by, "Credit note not issued"); throw e; }
    if (!out.ok) { if (j) await storage.cancelJournalEntry(j.id, by, "Credit note not issued"); return out; }
    let depositId: number | null = null;
    if (!route) {
      const [d] = await sql`INSERT INTO guest_deposits (guest_name, phone, email, source, source_ref, about, amount, payment_method, document_id, created_by, created_at)
        VALUES (${c.name}, ${c.phone || null}, ${c.email || null}, 'credit', ${c.what}, ${`credit note on ${c.what}`}, ${due}, 'credit_note', ${null}, ${by}, ${Date.now()}) RETURNING id` as any[];
      depositId = d.id;
    }
    await sql`INSERT INTO credit_refunds (document_id, category, source_id, kind, amount, payment_method, payment_reference, bank_account_id, deposit_id, journal_entry_id, created_by, created_at)
      VALUES (${out.document.id}, ${c.category}, ${c.sourceId}, ${kind}, ${due}, ${route?.method ?? null}, ${route?.reference ?? null}, ${route?.bank.id ?? null}, ${depositId}, ${j?.id ?? null}, ${by}, ${Date.now()})`;
    await lower(due); await noteRefund(c.category, c.sourceId, due);
    void officeAlert(c.module, { category: "payment", title: route ? `Refund paid: ${kes(due)}` : `Credit kept as a deposit: ${kes(due)}`, body: route ? `${c.name}, ${c.what}, by ${route.how} from ${route.bank.name}${route.reference ? ` (${route.reference})` : ""}. By ${by}.` : `${c.name}, ${c.what}. Held as ${depositNo(depositId!)}. By ${by}.`, linkPath: c.link });
    return { ...out, settled: { kind, amount: due, deposit: depositId ? depositNo(depositId) : null } };
  });
}

// ---------- assets sold or written off ----------
async function accountByCode(code: string) { return (await sql`SELECT id FROM chart_of_accounts WHERE code = ${code}` as any[])[0]?.id as number | undefined; }
export async function assetBooks(id: number) {
  const [a] = await sql`SELECT a.*, c.asset_account_id, c.disposal_account_id, c.accumulated_depreciation_account_id AS accum_id, (SELECT MAX(accumulated_depreciation) FROM asset_depreciation_schedules s WHERE s.asset_id = a.id) AS accum
    FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id WHERE a.id = ${id}` as any[];
  if (!a) throw new ShopError("Asset not found", 404);
  const cost = r2(n(a.acquisition_cost)), accumulated = Math.min(cost, r2(n(a.accum)));
  return { a, cost, accumulated, bookValue: r2(cost - accumulated) };
}

export function registerSettlementRoutes(app: Express) {
  const A = requireModule("assets"), P = requireModule("payroll");
  // Active cash and bank accounts, for choosing where money was paid from or into.
  app.get("/api/money-accounts", wrap(async (req, res) => {
    if (!(req as any).user) throw new ShopError("Sign in first.", 401);
    res.json(await sql`SELECT id, name FROM bank_accounts WHERE active = 1 ORDER BY id`);
  }));

  app.get("/api/assets/:id/book-value", A, wrap(async (req, res) => {
    const b = await assetBooks(Number(req.params.id));
    res.json({ cost: b.cost, accumulated: b.accumulated, bookValue: b.bookValue });
  }));

  app.post("/api/assets/:id/dispose", A, wrap(async (req, res) => {
    const id = Number(req.params.id), by = who(req), kind = req.body?.kind, notes = str(req.body?.disposalNotes, 500);
    if (kind !== "sold" && kind !== "written_off") throw new ShopError("Choose sold or written off.");
    const sale = kind === "sold" ? r2(n(req.body?.disposalValue)) : 0;
    if (kind === "sold" && !(sale > 0)) throw new ShopError("Enter the amount it was sold for.");
    if (kind === "written_off" && notes.length < 3) throw new ShopError("Give the reason for writing it off.");
    const date = await moneyDate(req.body?.disposedOn), route = kind === "sold" ? await moneyRoute(req.body) : null;
    const done = await withFreeRef(route?.reference ?? null, () => oneAtATime(async () => {
      const { a, cost, accumulated, bookValue } = await assetBooks(id);
      if (a.status === "disposed") throw new ShopError("This asset is already sold or written off.", 409);
      if (date < a.acquisition_date) throw new ShopError(`The date can't be before the asset was bought (${a.acquisition_date}).`);
      const costId = a.asset_account_id ?? await accountByCode("1500"), accumId = a.accum_id ?? await accountByCode("1600"), gainId = a.disposal_account_id ?? await accountByCode("6110");
      if (!costId || !accumId || !gainId) throw new ShopError("Choose the asset cost, depreciation and gain or loss accounts on the asset category first.", 409);
      const gain = r2(sale - bookValue), label = `${a.asset_number} ${a.name} ${kind === "sold" ? "sold" : "written off"}`;
      const lines = [
        { accountId: accumId, debit: accumulated, credit: 0, description: "Depreciation to date removed" },
        ...(route ? [{ accountId: route.bank.glAccountId, debit: sale, credit: 0, description: `Sale money into ${route.bank.name}` }] : []),
        { accountId: gainId, debit: gain < 0 ? -gain : 0, credit: gain > 0 ? gain : 0, description: gain < 0 ? "Loss on disposal" : "Gain on disposal" },
        { accountId: costId, debit: 0, credit: cost, description: "Asset cost removed" },
      ].filter((l) => l.debit > 0.004 || l.credit > 0.004);
      const j = lines.length > 1 ? await post(date, label, "asset-disposal", id, by, lines) : null;
      await sql`UPDATE assets SET status = 'disposed', disposed_at = ${Date.parse(`${date}T12:00:00+03:00`)}, disposal_kind = ${kind}, disposal_value = ${sale}, disposal_notes = ${notes || null}, disposal_journal_id = ${j?.id ?? null},
        disposal_gain = ${gain}, payment_method = ${route?.method ?? null}, payment_reference = ${route?.reference ?? null} WHERE id = ${id}`;
      return { label, gain };
    }));
    void officeAlert("assets", { category: "payment", title: `Asset ${kind === "sold" ? `sold for ${kes(sale)}` : "written off"}`, body: `${done.label}, by ${by}. ${done.gain < 0 ? `Loss ${kes(-done.gain)}` : `Gain ${kes(done.gain)}`}, posted to Finance.`, linkPath: "/assets" });
    res.json(await storage.getAsset(id));
  }));

  app.post("/api/assets/:id/undo-disposal", A, wrap(async (req, res) => {
    const id = Number(req.params.id), by = who(req), reason = str(req.body?.reason, 300);
    if (reason.length < 3) throw new ShopError("Give the reason.");
    const a = await oneAtATime(async () => {
      const [x] = await sql`SELECT * FROM assets WHERE id = ${id}` as any[];
      if (!x) throw new ShopError("Asset not found", 404);
      if (x.status !== "disposed") throw new ShopError("This asset is not sold or written off.", 409);
      await openEntriesFor([], x.disposal_journal_id ? [x.disposal_journal_id] : []);
      if (x.disposal_journal_id) await storage.cancelJournalEntry(x.disposal_journal_id, by, `${x.asset_number} put back: ${reason}`);
      await sql`UPDATE assets SET status = 'active', disposed_at = NULL, disposal_kind = NULL, disposal_value = NULL, disposal_notes = NULL, disposal_journal_id = NULL, disposal_gain = NULL, payment_method = NULL, payment_reference = NULL WHERE id = ${id}`;
      return x;
    });
    void officeAlert("assets", { category: "payment", title: `Asset put back: ${a.asset_number}`, body: `${a.name}, by ${by}: ${reason}. Its Finance entry is cancelled.`, linkPath: "/assets" });
    res.json(await storage.getAsset(id));
  }));

  // ---------- net pay ----------
  app.post("/api/payroll/runs/:id/pay", P, wrap(async (req, res) => {
    const id = Number(req.params.id), by = who(req), date = await moneyDate(req.body?.paidOn), route = await moneyRoute(req.body);
    const run = await withFreeRef(route.reference, () => oneAtATime(async () => {
      const r = await storage.getPayrollRun(id) as any;
      if (!r) throw new ShopError("Pay run not found", 404);
      if (r.status !== "approved") throw new ShopError("Approve the pay run before paying it.", 409);
      if (r.paidOn) throw new ShopError("These salaries are already paid.", 409);
      const net = r2((await storage.listPayrollLines(id)).reduce((t, l) => t + l.netPay, 0)), payable = await accountByCode("2240");
      if (!(net > 0)) throw new ShopError("There is no net pay on this run.", 409);
      if (!payable) throw new ShopError("Account 2240 Net Salaries Payable is missing in Finance.", 409);
      const label = `Salaries paid, ${r.runNumber} (${r.periodMonth})`;
      const j = await post(date, label, "payroll-payment", id, by, [{ accountId: payable, debit: net, credit: 0, description: label }, { accountId: route.bank.glAccountId, debit: 0, credit: net, description: `Paid from ${route.bank.name}` }]);
      await sql`UPDATE payroll_runs SET paid_on = ${date}, paid_by = ${by}, paid_method = ${route.method}, paid_account_id = ${route.bank.id}, payment_reference = ${route.reference}, payment_journal_id = ${j.id} WHERE id = ${id}`;
      return { ...r, net };
    }));
    void officeAlert("payroll", { category: "payment", title: `Salaries paid: ${kes(run.net)}`, body: `${run.runNumber}, ${run.periodMonth}, from ${route.bank.name}, by ${by}.`, linkPath: "/payroll" });
    res.json(await storage.getPayrollRun(id));
  }));

  app.post("/api/payroll/runs/:id/undo-payment", P, wrap(async (req, res) => {
    const id = Number(req.params.id), by = who(req), reason = str(req.body?.reason, 300);
    if (reason.length < 3) throw new ShopError("Give the reason.");
    const run = await oneAtATime(async () => {
      const r = await storage.getPayrollRun(id) as any;
      if (!r) throw new ShopError("Pay run not found", 404);
      if (!r.paidOn) throw new ShopError("These salaries are not marked paid.", 409);
      await openEntriesFor([], r.paymentJournalId ? [r.paymentJournalId] : []);
      if (r.paymentJournalId) await storage.cancelJournalEntry(r.paymentJournalId, by, `Salary payment ${r.runNumber} undone: ${reason}`);
      await sql`UPDATE payroll_runs SET paid_on = NULL, paid_by = NULL, paid_method = NULL, paid_account_id = NULL, payment_reference = NULL, payment_journal_id = NULL WHERE id = ${id}`;
      return r;
    });
    void officeAlert("payroll", { category: "payment", title: `Salary payment undone: ${run.runNumber}`, body: `By ${by}: ${reason}. Its Finance entry is cancelled.`, linkPath: "/payroll" });
    res.json(await storage.getPayrollRun(id));
  }));
}
