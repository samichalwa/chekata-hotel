// Supplier credit notes: raised when billed goods go back, recorded when the supplier's note arrives, then set against a bill or refunded.
import type { Express } from "express";
import { sql } from "./storage";
import { requireModule } from "./auth";
import { hotelToday } from "./director";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { accountByCode, idOf, isDate, nextNumber, postJournal, signed, type JLine } from "./payables";
import { addDaysIso, invoiceKey, lineAmounts } from "@shared/bills";
import type { Credit } from "@shared/returns";

const C = "/api/finance/supplier-credits";
export const difference = (tx: any) => accountByCode(tx, "5220", "Purchase Price Differences");

/** What approved bills charged for one unit of an order line, and the VAT in it that was claimed. */
export async function billedPrice(tx: any, poLineId: number): Promise<{ gross: number; vat: number }> {
  const rows = await tx`SELECT x.id, x.bill_id, x.po_line_id, x.quantity, x.unit_price, x.vatable, b.vat, b.includes_vat, b.claim_vat FROM supplier_bill_lines x JOIN supplier_bills b ON b.id = x.bill_id
    WHERE b.status = 'approved' AND b.id IN (SELECT bill_id FROM supplier_bill_lines WHERE po_line_id = ${poLineId}) ORDER BY x.id` as any[];
  let q = 0, gross = 0, vat = 0;
  for (const id of Array.from(new Set(rows.map((r) => r.bill_id)))) {
    const own = rows.filter((r) => r.bill_id === id), amounts = lineAmounts(own.map((r) => ({ quantity: n(r.quantity), unitPrice: n(r.unit_price), vatable: !!r.vatable })), n(own[0].vat), !!own[0].includes_vat);
    own.forEach((r, i) => { if (r.po_line_id !== poLineId) return; q += n(r.quantity); gross += amounts[i].gross; if (r.claim_vat) vat += amounts[i].gross - amounts[i].net; });
  }
  return q > 0 ? { gross: gross / q, vat: vat / q } : { gross: 0, vat: 0 };
}

/** Splits a cost between the lines it came from: a direct expense line's own account, or price differences for stock. */
async function spread(tx: any, lines: { poLineId: number; amount: number }[], total: number, text: string): Promise<JLine[]> {
  const rows = await tx`SELECT id, type, account_id FROM purchase_order_lines WHERE id IN ${tx(lines.map((l) => l.poLineId).concat(0))}` as any[];
  const by = new Map<number, number>();
  let left = total;
  for (const [i, l] of Array.from(lines.entries())) {
    const o = rows.find((x) => x.id === l.poLineId), account = o?.type === "direct" && o.account_id ? o.account_id : await difference(tx), amount = i === lines.length - 1 ? left : r2(l.amount);
    by.set(account, r2((by.get(account) ?? 0) + amount)); left = r2(left - amount);
  }
  return Array.from(by).filter(([, v]) => v).map(([a, v]) => signed(a, v, text));
}

export type CreditLine = { returnLineId: number | null; poLineId: number; quantity: number; /** Taken back out of what the bill cleared. */ cleared: number; amount: number; vat: number };
/** The supplier owes this back. What we owe goes down now; the note itself is recorded when it arrives. */
export async function raiseCredit(tx: any, c: { supplierId: number; poId: number; poNumber: string; payable: number; returnId?: number; billId?: number; by: string }, lines: CreditLine[]) {
  const amount = r2(lines.reduce((t, l) => t + l.amount, 0)), cleared = r2(lines.reduce((t, l) => t + l.cleared, 0)), vat = r2(lines.reduce((t, l) => t + l.vat, 0)), number = await nextNumber(tx, "supplier_credit");
  const [{ id }] = await tx`INSERT INTO supplier_credits (credit_number, supplier_id, po_id, return_id, bill_id, payable_account_id, expected, amount, status, created_by, created_at)
    VALUES (${number}, ${c.supplierId}, ${c.poId}, ${c.returnId ?? null}, ${c.billId ?? null}, ${c.payable}, ${amount}, ${amount}, ${amount >= 0.01 ? "awaiting" : "open"}, ${c.by}, ${Date.now()}) RETURNING id`;
  for (const l of lines) await tx`INSERT INTO supplier_credit_lines (credit_id, return_line_id, po_line_id, quantity, cleared_value, amount, vat) VALUES (${id}, ${l.returnLineId}, ${l.poLineId}, ${l.quantity}, ${l.cleared}, ${l.amount}, ${l.vat})`;
  const text = `Credit due ${number} on ${c.poNumber}`, post: JLine[] = [signed(c.payable, r2(amount - cleared), text)], rest = r2(amount - cleared - vat);
  if (vat) post.push(signed(await accountByCode(tx, "1220", "Input VAT Claimable"), -vat, `${text}: VAT`));
  if (rest) post.push(...await spread(tx, lines.map((l) => ({ poLineId: l.poLineId, amount: -r2(l.amount - l.cleared - l.vat) })), -rest, text));
  const j = await postJournal(tx, { date: hotelToday(), description: text, source: "supplier_credit", sourceId: id, by: c.by }, post);
  await tx`UPDATE supplier_credits SET journal_entry_id = ${j} WHERE id = ${id}`;
  return { id: id as number, number, amount };
}

/** An opposite entry dated today. The first entry stays as it was. */
export async function opposite(tx: any, journalId: number | null, description: string, source: string, sourceId: number, by: string): Promise<number | null> {
  if (!journalId) return null;
  const lines = await tx`SELECT l.* FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE j.id = ${journalId} AND j.status <> 'cancelled' ORDER BY l.id` as any[];
  return postJournal(tx, { date: hotelToday(), description, source, sourceId, by }, lines.map((l) => ({ accountId: l.account_id, debit: n(l.credit), credit: n(l.debit), description: `Reversal of ${l.description ?? description}` })));
}
/** Withdraws a credit that nobody has recorded or used yet. */
export async function dropCredit(tx: any, id: number, why: string, by: string, what: string) {
  const [c] = await tx`SELECT * FROM supplier_credits WHERE id = ${id} FOR UPDATE` as any[];
  if (!c || c.status === "cancelled") return;
  if (c.status !== "awaiting" && n(c.expected) >= 0.01) throw new ShopError(`${c.credit_number} is already ${c.status === "refused" ? "marked as not credited" : "recorded"}, so ${what}.`, 409);
  const j = await opposite(tx, c.journal_entry_id, `${c.credit_number} cancelled: ${why}`, "supplier_credit", id, by);
  await tx`UPDATE supplier_credits SET status = 'cancelled', amount = 0, reason = ${why}, reversal_journal_id = ${j} WHERE id = ${id}`;
}

export async function listCredits(where: any = sql`TRUE`, limit = 200): Promise<Credit[]> {
  const rows = await sql`SELECT c.*, s.name AS supplier, p.po_number, r.return_number, b.bill_number,
      (SELECT STRING_AGG(ROUND(l.quantity::numeric, 3)::float8 || COALESCE(' ' || NULLIF(o.unit_of_measure, ''), '') || ' ' || o.description, ', ' ORDER BY l.id) FROM supplier_credit_lines l JOIN purchase_order_lines o ON o.id = l.po_line_id WHERE l.credit_id = c.id) AS items
    FROM supplier_credits c JOIN suppliers s ON s.id = c.supplier_id LEFT JOIN purchase_orders p ON p.id = c.po_id LEFT JOIN supplier_returns r ON r.id = c.return_id LEFT JOIN supplier_bills b ON b.id = c.bill_id
    WHERE ${where} ORDER BY (c.status = 'awaiting') DESC, c.id DESC LIMIT ${limit}` as any[];
  const uses = rows.length ? await sql`SELECT u.*, b.bill_number FROM supplier_credit_uses u LEFT JOIN supplier_bills b ON b.id = u.bill_id WHERE u.cancelled_at IS NULL AND u.credit_id IN ${sql(rows.map((r) => r.id))} ORDER BY u.id` as any[] : [];
  return rows.map((c) => {
    const own = uses.filter((u) => u.credit_id === c.id), amount = n(c.amount);
    return { id: c.id, number: c.credit_number, supplierId: c.supplier_id, supplier: c.supplier, order: c.po_number ?? "", from: c.return_number ?? c.bill_number ?? "", items: c.items ?? "", expected: n(c.expected), amount, left: c.status === "open" ? r2(amount - own.reduce((t, u) => t + n(u.amount), 0)) : 0,
      status: c.status, noteNumber: c.note_number, noteDate: c.note_date, reason: c.reason, payableAccountId: c.payable_account_id, at: n(c.created_at), uses: own.map((u) => ({ id: u.id, kind: u.kind, bill: u.bill_number, amount: n(u.amount), date: u.use_date, reference: u.reference, by: u.created_by })) };
  });
}
export const awaitingCredits = () => listCredits(sql`c.status = 'awaiting'`, 5000);

/** Whose posting this is. It is undone on its own record, so the record and the accounts never disagree. */
export async function creditOwning(journalId: number): Promise<string | null> {
  const [r] = await sql`SELECT return_number AS x, 'Cancel the return under Goods Receipts' AS how FROM supplier_returns WHERE ${journalId} IN (journal_entry_id, reversal_journal_id)
    UNION ALL SELECT grn_number, 'It reverses that receipt, so it stays' FROM goods_receipts WHERE reversal_journal_id = ${journalId}
    UNION ALL SELECT credit_number, 'Change the credit note under Supplier bills' FROM supplier_credits WHERE ${journalId} IN (journal_entry_id, reversal_journal_id) OR id IN (SELECT source_id FROM journal_entries WHERE id = ${journalId} AND source_module = 'supplier_credit')
    UNION ALL SELECT c.credit_number, 'Undo the refund on the credit note under Supplier bills' FROM supplier_credit_uses u JOIN supplier_credits c ON c.id = u.credit_id WHERE u.journal_entry_id = ${journalId} LIMIT 1` as any[];
  return r ? `This entry belongs to ${r.x}. ${r.how}.` : null;
}

export function registerCreditRoutes(app: Express) {
  const can = requireModule("finance-daily");
  const one = async (id: number) => { const [c] = await listCredits(sql`c.id = ${id}`, 1); if (!c) throw new ShopError("Credit note not found.", 404); return c; };
  const lock = async (tx: any, id: number) => { const [c] = await tx`SELECT * FROM supplier_credits WHERE id = ${id} FOR UPDATE` as any[]; if (!c) throw new ShopError("Credit note not found.", 404); return c; };
  const used = async (tx: any, id: number) => n((await tx`SELECT COALESCE(SUM(amount), 0) AS t FROM supplier_credit_uses WHERE credit_id = ${id} AND cancelled_at IS NULL`)[0].t);
  /** Moves the amount we expect to get back, up or down, and posts only the change. */
  const settle = async (tx: any, c: any, to: number, by: string, why: string) => {
    const less = r2(n(c.amount) - to);
    if (!less) return;
    const own = await tx`SELECT po_line_id, amount FROM supplier_credit_lines WHERE credit_id = ${c.id} ORDER BY id` as any[], all = own.reduce((t, l) => t + n(l.amount), 0);
    await postJournal(tx, { date: hotelToday(), description: `${c.credit_number}: ${why}`, source: "supplier_credit", sourceId: c.id, by }, [...await spread(tx, own.map((l) => ({ poLineId: l.po_line_id, amount: all ? (less * n(l.amount)) / all : 0 })), less, `${c.credit_number}: ${why}`), signed(c.payable_account_id, -less, `${c.credit_number}: ${why}`)]);
  };
  const free = async (tx: any, c: any) => {
    if (c.status === "cancelled") throw new ShopError(`${c.credit_number} is cancelled.`, 409);
    if (await used(tx, c.id) >= 0.01) throw new ShopError(`${c.credit_number} is already used. Undo that first.`, 409);
  };

  app.get(C, can, wrap(async (req, res) => { const s = Number(req.query.supplier) || 0; res.json(await listCredits(s ? sql`c.supplier_id = ${s}` : sql`c.status <> 'cancelled'`)); }));
  app.post(`${C}/:id/record`, can, wrap(async (req, res) => {
    const id = idOf(req), number = str(req.body?.number, 60), date = req.body?.date, amount = r2(n(req.body?.amount)), today = hotelToday(), key = invoiceKey(number);
    if (!key) throw new ShopError("Enter the supplier's credit note number.");
    if (!isDate(date) || date > today) throw new ShopError("Enter the date on the credit note. It can't be in the future.");
    if (date < addDaysIso(today, -730)) throw new ShopError("The credit note date is more than two years ago.");
    await sql.begin(async (tx: any) => {
      const [f] = await tx`SELECT supplier_id FROM supplier_credits WHERE id = ${id}` as any[];
      if (f) await tx`SELECT 1 FROM suppliers WHERE id = ${f.supplier_id} FOR UPDATE`;
      const c = await lock(tx, id); await free(tx, c);
      if (!(amount > 0) || amount > n(c.expected) + 0.001) throw new ShopError(`Enter an amount up to ${kes(n(c.expected))}, the value of the goods returned.`);
      const same = (await tx`SELECT credit_number, note_number FROM supplier_credits WHERE supplier_id = ${c.supplier_id} AND id <> ${id} AND status = 'open' AND note_number IS NOT NULL` as any[]).find((x) => invoiceKey(x.note_number) === key);
      if (same) throw new ShopError(`Credit note ${same.note_number} is already recorded on ${same.credit_number}.`, 409);
      await settle(tx, c, amount, who(req), `credit note ${number} for ${kes(amount)}`);
      await tx`UPDATE supplier_credits SET status = 'open', amount = ${amount}, note_number = ${number}, note_date = ${date}, reason = NULL, recorded_by = ${who(req)}, recorded_at = ${Date.now()} WHERE id = ${id}`;
    });
    res.json(await one(id));
  }));
  app.post(`${C}/:id/refuse`, can, wrap(async (req, res) => {
    const id = idOf(req), reason = str(req.body?.reason, 300);
    if (!reason) throw new ShopError("Enter the reason.");
    await sql.begin(async (tx: any) => {
      const c = await lock(tx, id); await free(tx, c);
      if (c.status === "refused") throw new ShopError(`${c.credit_number} is already marked as not credited.`, 409);
      await settle(tx, c, 0, who(req), `not credited by the supplier. ${reason}`);
      await tx`UPDATE supplier_credits SET status = 'refused', amount = 0, note_number = NULL, note_date = NULL, reason = ${reason}, recorded_by = ${who(req)}, recorded_at = ${Date.now()} WHERE id = ${id}`;
    });
    res.json(await one(id));
  }));
  const left = async (tx: any, id: number, amount: number) => {
    const c = await lock(tx, id);
    if (c.status !== "open") throw new ShopError(c.status === "awaiting" ? `Record the supplier's credit note on ${c.credit_number} first.` : `${c.credit_number} can't be used.`, 409);
    const have = r2(n(c.amount) - await used(tx, id));
    if (!(amount > 0) || amount > have + 0.001) throw new ShopError(have >= 0.01 ? `${c.credit_number} has ${kes(have)} left.` : `${c.credit_number} is fully used.`, 409);
    return c;
  };
  // The bill is locked before the credit, as a voucher locks bills, so the same money can't be settled twice.
  app.post(`${C}/:id/use`, can, wrap(async (req, res) => {
    const id = idOf(req), billId = Number(req.body?.billId) || 0, amount = r2(n(req.body?.amount));
    await sql.begin(async (tx: any) => {
      const [b] = await tx`SELECT * FROM supplier_bills WHERE id = ${billId} FOR UPDATE` as any[];
      if (!b) throw new ShopError("Choose the bill.");
      const c = await left(tx, id, amount);
      if (b.supplier_id !== c.supplier_id) throw new ShopError(`${b.bill_number} is from another supplier.`);
      if (b.payable_account_id !== c.payable_account_id) throw new ShopError(`${b.bill_number} uses a different payable account from ${c.credit_number}. Record a refund instead.`, 409);
      if (b.status !== "approved") throw new ShopError(`${b.bill_number} isn't approved.`, 409);
      const toPay = r2(n(b.total) - await settled(tx, billId));
      if (amount > toPay + 0.001) throw new ShopError(toPay >= 0.01 ? `${b.bill_number} has ${kes(toPay)} left to pay.` : `${b.bill_number} is already paid or on a voucher.`, 409);
      await tx`INSERT INTO supplier_credit_uses (credit_id, kind, bill_id, amount, use_date, created_by, created_at) VALUES (${id}, 'bill', ${billId}, ${amount}, ${hotelToday()}, ${who(req)}, ${Date.now()})`;
    });
    res.json(await one(id));
  }));
  app.post(`${C}/:id/refund`, can, wrap(async (req, res) => {
    const id = idOf(req), amount = r2(n(req.body?.amount)), date = req.body?.date, reference = str(req.body?.reference, 80) || null;
    if (!isDate(date) || date > hotelToday()) throw new ShopError("Enter the date the refund came in. It can't be in the future.");
    await sql.begin(async (tx: any) => {
      const c = await left(tx, id, amount);
      const [bank] = await tx`SELECT id, gl_account_id FROM bank_accounts WHERE id = ${Number(req.body?.bankAccountId) || 0} AND active = 1`;
      if (!bank) throw new ShopError("Choose the account the refund was paid into.");
      const text = `Refund on ${c.credit_number}, credit note ${c.note_number}`;
      const j = await postJournal(tx, { date, description: text, source: "supplier_refund", sourceId: id, by: who(req) }, [signed(bank.gl_account_id, amount, text), signed(c.payable_account_id, -amount, text)]);
      await tx`INSERT INTO supplier_credit_uses (credit_id, kind, bank_account_id, amount, use_date, reference, journal_entry_id, created_by, created_at) VALUES (${id}, 'refund', ${bank.id}, ${amount}, ${date}, ${reference}, ${j}, ${who(req)}, ${Date.now()})`;
    });
    res.json(await one(id));
  }));
  app.post(`${C}/:id/uses/:use/undo`, can, wrap(async (req, res) => {
    const id = idOf(req), useId = Number(req.params.use) || 0;
    await sql.begin(async (tx: any) => {
      const c = await lock(tx, id);
      const [u] = await tx`SELECT * FROM supplier_credit_uses WHERE id = ${useId} AND credit_id = ${id} AND cancelled_at IS NULL FOR UPDATE` as any[];
      if (!u) throw new ShopError("That is already undone. Refresh the page.", 409);
      if (u.journal_entry_id) {
        const [j] = await tx`SELECT p.status AS period, p.name FROM journal_entries j LEFT JOIN accounting_periods p ON p.id = j.period_id WHERE j.id = ${u.journal_entry_id}` as any[];
        if (j?.period === "closed") throw new ShopError(`Accounting period "${j.name}" is closed. Reopen it to undo this refund.`, 409);
        await tx`UPDATE journal_entries SET status = 'cancelled', cancelled_at = ${Date.now()}, cancelled_by = ${who(req)}, cancel_reason = ${`Refund on ${c.credit_number} undone`} WHERE id = ${u.journal_entry_id} AND status <> 'cancelled'`;
      }
      await tx`UPDATE supplier_credit_uses SET cancelled_by = ${who(req)}, cancelled_at = ${Date.now()} WHERE id = ${useId}`;
    });
    res.json(await one(id));
  }));
}

/** Paid, on a voucher still in progress, or covered by a credit note. */
export async function settled(tx: any, billId: number): Promise<number> {
  const [u] = await tx`SELECT COALESCE((SELECT SUM(a.amount) FROM supplier_bill_payments a JOIN payment_vouchers v ON v.id = a.voucher_id LEFT JOIN journal_entries j ON j.id = v.journal_entry_id WHERE a.bill_id = ${billId} AND v.status NOT IN ('cancelled', 'rejected') AND COALESCE(j.status, 'posted') <> 'cancelled'), 0)
    + COALESCE((SELECT SUM(amount) FROM supplier_credit_uses WHERE bill_id = ${billId} AND cancelled_at IS NULL), 0) AS used` as any[];
  return n(u.used);
}
