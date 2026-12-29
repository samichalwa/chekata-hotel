// Payment vouchers: draft, Submit for approval, review and approve, Post. Vouchers that pay supplier bills are made from the bills.
import { signFor } from "./stamp";
import { postingProblem } from "@shared/gl-account";
import type { Express } from "express";
import { sql } from "./storage";
import { requireModule } from "./auth";
import { notifyModuleUsers } from "./director";
import { buildOriginFromRequest } from "./approvals";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { settled } from "./credits";
import { actor, askApprovers, idOf, isDate, mustDecide, nextNumber, plain, postJournal, routeTo, tellRequester } from "./payables";

const V = "/api/finance/payment-vouchers";
const METHODS = ["cash", "mpesa", "card", "bank_transfer", "cheque"];
const camel = (v: any) => ({ id: v.id, voucherNumber: v.voucher_number, voucherDate: v.voucher_date, payeeName: v.payee_name, amount: n(v.amount), paymentMethod: v.payment_method, paymentReference: v.payment_reference, expenseAccountId: v.expense_account_id, bankAccountId: v.bank_account_id,
  description: v.description, status: v.status, requestedBy: v.requested_by, approvalRuleId: v.approval_rule_id, reviewedBy: v.reviewed_by, approvedBy: v.approved_by, journalEntryId: v.journal_entry_id, cancelReason: v.cancel_reason, createdAt: n(v.created_at) });
const read = async (id: number) => { const [v] = await sql`SELECT * FROM payment_vouchers WHERE id = ${id}` as any[]; if (!v) throw new ShopError("Payment voucher not found.", 404); return v; };
const lock = async (tx: any, id: number) => { const [v] = await tx`SELECT * FROM payment_vouchers WHERE id = ${id} FOR UPDATE` as any[]; if (!v) throw new ShopError("Payment voucher not found.", 404); return v; };
const what = (v: any) => `${v.payee_name}, ${kes(n(v.amount))}. ${v.description}`;

async function checkBank(id: number) { if (!(await sql`SELECT 1 FROM bank_accounts WHERE id = ${id} AND active = 1`).length) throw new ShopError("Bank/cash account is required"); }
async function fields(b: any, cur?: any) {
  const pick = (k: string, c: string) => (b?.[k] === undefined && cur ? cur[c] : b?.[k]);
  const v = { voucher_date: pick("voucherDate", "voucher_date"), payee_name: str(pick("payeeName", "payee_name"), 160), amount: r2(n(pick("amount", "amount"))), payment_method: pick("paymentMethod", "payment_method"), payment_reference: str(pick("paymentReference", "payment_reference"), 80) || null,
    expense_account_id: Number(pick("expenseAccountId", "expense_account_id")) || 0, bank_account_id: Number(pick("bankAccountId", "bank_account_id")) || 0, description: str(pick("description", "description"), 500) };
  if (!isDate(v.voucher_date)) throw new ShopError("Enter the date.");
  if (!v.payee_name) throw new ShopError("Payee is required");
  if (!(v.amount > 0) || v.amount > 1e9) throw new ShopError("Amount must be greater than zero");
  if (!METHODS.includes(v.payment_method)) throw new ShopError("Choose the payment method.");
  if (!v.description) throw new ShopError("Description is required");
  await checkBank(v.bank_account_id);
  const [a] = await sql`SELECT code, name, type, active, blocked, kind, control, direct_posting AS "directPosting", (code = '2000' OR id IN (SELECT payable_account_id FROM purchase_orders UNION SELECT payable_account_id FROM supplier_bills)) AS payable FROM chart_of_accounts WHERE id = ${v.expense_account_id}` as any[];
  if (!a) throw new ShopError("Expense account is required");
  if (a.payable) throw new ShopError(`${a.code} ${a.name} holds what is owed to suppliers. Record the invoice under Supplier bills, then pay it from there.`, 409);
  const why = v.expense_account_id !== cur?.expense_account_id && postingProblem(a, true);
  if (why) throw new ShopError(why, 409);
  return v;
}
const insert = async (tx: any, v: any, status: string, ruleId: number | null, by: string) =>
  (await tx`INSERT INTO payment_vouchers ${tx({ ...v, voucher_number: await nextNumber(tx, "payment_voucher"), status, approval_rule_id: ruleId, requested_by: by, created_at: Date.now() })} RETURNING *` as any[])[0];

export function registerVoucherRoutes(app: Express) {
  const write = [requireModule("finance-daily")];
  app.post(V, ...write, wrap(async (req, res) => {
    const v = await fields(req.body);
    res.status(201).json(camel(await sql.begin((tx: any) => insert(tx, v, "draft", null, who(req)))));
  }));
  app.post(`${V}/for-bills`, ...write, wrap(async (req, res) => {
    const b = req.body ?? {}, asked = new Map<number, number>();
    for (const x of Array.isArray(b.bills) ? b.bills : []) {
      const id = Number(x?.id) || 0, amount = r2(n(x?.amount));
      if (!id || asked.has(id)) throw new ShopError("Choose each bill once.");
      if (!(amount > 0)) throw new ShopError("Enter the amount to pay on each bill.");
      asked.set(id, amount);
    }
    if (!asked.size || asked.size > 100) throw new ShopError("Choose at least one bill.");
    if (!isDate(b.voucherDate)) throw new ShopError("Enter the date.");
    if (!METHODS.includes(b.paymentMethod)) throw new ShopError("Choose the payment method.");
    await checkBank(Number(b.bankAccountId) || 0);
    const ids = Array.from(asked.keys()), amount = r2(Array.from(asked.values()).reduce((s, x) => s + x, 0)), to = await routeTo("payment_voucher", amount);
    const v: any = await sql.begin(async (tx: any) => {
      const bills = await tx`SELECT b.*, s.name AS supplier FROM supplier_bills b JOIN suppliers s ON s.id = b.supplier_id WHERE b.id IN ${tx(ids)} ORDER BY b.id FOR UPDATE OF b` as any[];
      if (bills.length !== ids.length) throw new ShopError("Bill not found.", 404);
      if (new Set(bills.map((x) => x.supplier_id)).size > 1) throw new ShopError("One voucher pays one supplier.");
      if (new Set(bills.map((x) => x.payable_account_id)).size > 1) throw new ShopError("These bills use different payable accounts. Pay them on separate vouchers.");
      for (const x of bills) {
        if (x.status !== "approved") throw new ShopError(`${x.bill_number} isn't approved.`, 409);
        const left = r2(n(x.total) - await settled(tx, x.id));
        if (asked.get(x.id)! > left + 0.001) throw new ShopError(left > 0 ? `${x.bill_number} has ${kes(left)} left to pay.` : `${x.bill_number} is already paid or on another voucher.`, 409);
      }
      const v = await insert(tx, { voucher_date: b.voucherDate, payee_name: bills[0].supplier, amount, payment_method: b.paymentMethod, payment_reference: str(b.paymentReference, 80) || null, expense_account_id: bills[0].payable_account_id, bank_account_id: Number(b.bankAccountId),
        description: `Payment of ${bills.map((x) => `${x.bill_number} (invoice ${x.invoice_number})`).join(", ")}`.slice(0, 500) }, to.status, to.ruleId, who(req));
      for (const x of bills) await tx`INSERT INTO supplier_bill_payments (voucher_id, bill_id, amount) VALUES (${v.id}, ${x.id}, ${asked.get(x.id)!})`;
      return v;
    });
    res.status(201).json(camel(v));
    void askApprovers(buildOriginFromRequest(req), "voucher", v.voucher_number, v.requested_by, what(v), { approvalRuleId: v.approval_rule_id, status: v.status });
  }));
  // Only a draft can be changed, and never its status or approval.
  app.patch(`${V}/:id`, ...write, wrap(async (req, res) => {
    const cur = await read(idOf(req)), v = await fields(req.body, cur);
    res.json(camel(await sql.begin(async (tx: any) => {
      if ((await lock(tx, cur.id)).status !== "draft") throw new ShopError("Only a draft voucher can be changed.", 409);
      return (await tx`UPDATE payment_vouchers SET ${tx(v)} WHERE id = ${cur.id} RETURNING *`)[0];
    })));
  }));
  app.post(`${V}/:id/submit`, ...write, wrap(async (req, res) => {
    const cur = await read(idOf(req));
    if (cur.status !== "draft") throw new ShopError(`${cur.voucher_number} is ${plain(cur.status)}, so it can't be submitted.`, 409);
    await fields({}, cur);
    const to = await routeTo("payment_voucher", n(cur.amount));
    const v = await sql.begin(async (tx: any) => {
      const now = await lock(tx, cur.id);
      if (now.status !== "draft" || n(now.amount) !== n(cur.amount)) throw new ShopError("Someone else has just changed this voucher. Refresh the page.", 409);
      return (await tx`UPDATE payment_vouchers SET status = ${to.status}, approval_rule_id = ${to.ruleId} WHERE id = ${cur.id} RETURNING *`)[0];
    }) as any;
    res.json(camel(v));
    void askApprovers(buildOriginFromRequest(req), "voucher", v.voucher_number, who(req), what(v), { approvalRuleId: v.approval_rule_id, status: v.status });
  }));
  const decide = (step: "review" | "approve" | "reject") => wrap(async (req, res) => {
    const cur = await read(idOf(req)), reason = str(req.body?.reason, 300), at = step === "review" ? ["pending_review"] : step === "approve" ? ["pending_approval"] : ["pending_review", "pending_approval"];
    if (!at.includes(cur.status)) throw new ShopError(cur.status === "draft" ? `Submit ${cur.voucher_number} for approval first.` : `${cur.voucher_number} is ${plain(cur.status)}.`, 409);
    if (step === "reject" && !reason) throw new ShopError("Enter the reason.");
    await mustDecide(cur.approval_rule_id, cur.status, actor(req), `${step} this voucher`, step === "reject" ? null : cur.requested_by);
    const now = Date.now(), set: any = step === "review" ? { status: "pending_approval", reviewed_by: who(req), reviewed_at: now } : step === "approve" ? { status: "approved", approved_by: who(req), approved_at: now } : { status: "rejected", cancel_reason: reason };
    const v = await sql.begin(async (tx: any) => {
      const [x] = await tx`UPDATE payment_vouchers SET ${tx(set)} WHERE id = ${cur.id} AND status = ${cur.status} RETURNING *`;
      if (x && step === "approve") await signFor(tx, "payment_voucher", x.id, actor(req).id);
      return x;
    }) as any;
    if (!v) throw new ShopError("Someone else has just dealt with this voucher. Refresh the page.", 409);
    res.json(camel(v));
    if (step === "review") return void askApprovers(buildOriginFromRequest(req), "voucher", v.voucher_number, v.requested_by, what(v), { approvalRuleId: v.approval_rule_id, status: v.status });
    void tellRequester(req, "voucher", v.voucher_number, v.requested_by, step === "approve" ? "approved" : "rejected", reason);
    if (step === "approve") void notifyModuleUsers("finance-daily", { category: "approval", title: `${v.voucher_number} is approved: pay it, then post it`, body: what(v), linkPath: "/finance-daily/vouchers" });
  });
  for (const s of ["review", "approve", "reject"] as const) app.post(`${V}/:id/${s}`, ...write, decide(s));
  app.post(`${V}/:id/post`, ...write, wrap(async (req, res) => {
    const date = req.body?.voucherDate, ref = str(req.body?.paymentReference, 80);
    if (date !== undefined && !isDate(date)) throw new ShopError("Enter the date paid.");
    res.json(camel(await sql.begin(async (tx: any) => {
      const v = await lock(tx, idOf(req));
      if (v.status !== "approved") throw new ShopError(v.status === "draft" ? `Submit ${v.voucher_number} for approval first.` : v.status.startsWith("pending") ? `${v.voucher_number} still needs approval.` : `${v.voucher_number} is already ${v.status}.`, 409);
      const [bank] = await tx`SELECT gl_account_id FROM bank_accounts WHERE id = ${v.bank_account_id}`;
      if (!bank) throw new ShopError("The bank account linked to this voucher no longer exists", 409);
      const amount = n(v.amount), on = date ?? v.voucher_date;
      const j = await postJournal(tx, { date: on, description: `Payment voucher ${v.voucher_number} — ${v.description}`, source: "finance", sourceId: v.id, by: who(req) }, [
        { accountId: v.expense_account_id, debit: amount, credit: 0, description: v.description }, { accountId: bank.gl_account_id, debit: 0, credit: amount, description: `Payment to ${v.payee_name}` }]);
      return (await tx`UPDATE payment_vouchers SET status = 'posted', journal_entry_id = ${j}, voucher_date = ${on}, payment_reference = ${ref || v.payment_reference} WHERE id = ${v.id} RETURNING *`)[0];
    })));
  }));
  app.post(`${V}/:id/cancel`, ...write, wrap(async (req, res) => {
    const reason = str(req.body?.reason, 300);
    if (!reason) throw new ShopError("A cancellation reason is required");
    res.json(camel(await sql.begin(async (tx: any) => {
      const v = await lock(tx, idOf(req));
      if (v.status === "posted") throw new ShopError("Cannot cancel a posted payment voucher — cancel the linked journal entry instead, or raise a reversing entry", 409);
      if (v.status === "cancelled" || v.status === "rejected") throw new ShopError(`${v.voucher_number} is already ${v.status}.`, 409);
      return (await tx`UPDATE payment_vouchers SET status = 'cancelled', cancel_reason = ${reason} WHERE id = ${v.id} RETURNING *`)[0];
    })));
  }));
}
