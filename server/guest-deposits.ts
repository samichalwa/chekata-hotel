// Deposits held for guests: table reservation deposits, and money paid above what was owed.
// Money in: a receipt (category guest_deposit) that Finance credits to the Deposits account, not income.
// Used on a bar/restaurant bill: Dr Deposits / Cr bar or restaurant income. Refunded: Dr Deposits / Cr the bank or cash account.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { issueDocument } from "./documents";
import { parseReceiptPosting } from "@shared/receipt-posting";
import { ShopError, holdReference, kes, n, r2, str, who, wrap } from "./shop";
import { hotelToday, officeAlert } from "./director";
import { sendSms } from "./sms";
import { firstName } from "@shared/names";
import { oneAtATime } from "./guards";
import { duplicateRefMessage, findReferenceUse, isRealRef, normalizeRef } from "./payment-refs";
import { applyCustomerPayment, customerBill } from "./pos";
import type { PosCustomer } from "@shared/schema";

const issueDate = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
const phone9 = (v: unknown) => { const d = String(v ?? "").replace(/\D/g, ""); return d.length >= 9 ? d.slice(-9) : ""; };
export const depositNo = (id: number) => `DEP-${String(id).padStart(5, "0")}`;

export interface HoldInput {
  guestName: string; phone?: string | null; email?: string | null; source: "table" | "overpaid" | "movie"; sourceRef?: string | null;
  about: string; amount: number; method: string; reference?: string | null; by: string;
}
/** Records money held for a guest and gives a receipt for it. */
export async function holdDeposit(d: HoldInput) {
  const amount = r2(d.amount);
  if (!(amount > 0)) return null;
  const [row] = await sql`INSERT INTO guest_deposits (guest_name, phone, email, source, source_ref, about, amount, payment_method, payment_reference, created_by, created_at)
    VALUES (${d.guestName || "Guest"}, ${d.phone || null}, ${d.email || null}, ${d.source}, ${d.sourceRef || null}, ${d.about}, ${amount}, ${d.method}, ${d.reference || null}, ${d.by}, ${Date.now()}) RETURNING *` as any[];
  const doc = await issueDocument(storage, {
    docType: "receipt", category: "guest_deposit", sourceId: row.id, customDocNumber: depositNo(row.id), recipientName: row.guest_name, recipientEmail: row.email, issueDate: issueDate(),
    lineItems: [{ label: d.source === "table" ? "Table reservation deposit" : d.source === "movie" ? "Movie snacks, paid with the seats" : "Paid above the amount due, kept as a deposit", detail: d.about, amount }],
    totalAmount: amount, amountPaid: amount, balance: 0, paymentAmount: amount, paymentMethod: d.method, paymentReference: d.reference ?? null,
    notes: "This deposit is taken off your next bar or restaurant bill, or refunded.",
  });
  await sql`UPDATE guest_deposits SET document_id = ${doc.id} WHERE id = ${row.id}`;
  if (d.source === "overpaid") {
    void officeAlert("bar-restaurant", { category: "payment", title: `${kes(amount)} paid above the amount due`, body: `${row.guest_name}, ${d.about}. It is held as deposit ${depositNo(row.id)}. Refund it or leave it for the guest's next bar or restaurant bill.`, linkPath: "/online-bookings" });
    if (d.phone) void (async () => sendSms({ source: "Deposit", settings: await storage.getSettings(), to: d.phone!, message: `Hi ${firstName(row.guest_name)}, you paid ${kes(amount)} above the amount due. We are holding it as a deposit for your next bar or restaurant bill, or ask us for a refund. - The Chekata` }))().catch(() => {});
  }
  return { id: row.id as number, number: depositNo(row.id), amount, document: { id: doc.id, status: doc.status, publicToken: doc.publicToken } };
}

/** Deposits that belong to this bill: same phone, or the reservation seated at this table today. */
async function depositsFor(c: PosCustomer): Promise<any[]> {
  const ph = phone9(c.phone), today = hotelToday(), table = c.tableId ?? 0;
  if (!ph && !table) return [];
  return await sql`SELECT d.*, d.amount - d.used - d.refunded AS remaining FROM guest_deposits d
    LEFT JOIN table_reservations t ON d.source = 'table' AND t.reservation_ref = d.source_ref
    WHERE d.amount - d.used - d.refunded > 0.004
      AND (d.source <> 'table' OR t.id IS NULL OR t.reservation_date <= ${today} OR t.status = 'cancelled')
      AND ((${ph} <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(d.phone, ''), '[^0-9]', '', 'g'), 9) = ${ph})
        OR (t.table_id = ${table} AND t.status = 'seated' AND t.reservation_date = ${today}))
    ORDER BY (d.source = 'table') DESC, d.id` as any[];
}
/** What the guest still has to pay on this bill once the deposit held is taken off. */
export async function billDue(c: PosCustomer, balance?: number) {
  const bill = balance === undefined ? await customerBill(c) : null;
  const owed = balance ?? (c.status === "closed_unpaid" ? bill!.unpaidClosed : bill!.balance);
  if (c.status !== "open" || !(owed > 0)) return { balance: owed, deposit: 0, due: owed };
  const held = r2((await depositsFor(c)).reduce((t, d) => t + n(d.remaining), 0));
  const deposit = r2(Math.min(held, owed));
  return { balance: owed, deposit, due: r2(owed - deposit) };
}

/** Takes the deposit held off the bill. Returns null when there is none. */
export const settleDeposit = (c: PosCustomer, by: string) => oneAtATime(async () => {
  const bill = await customerBill(c), list = bill.balance > 0 ? await depositsFor(c) : [];
  if (!list.length) return null;
  const settings = await storage.getSettings() as any, cfg = parseReceiptPosting(settings.receiptPosting), today = hotelToday();
  const held = Number(settings.waterDepositAccountId) || 0;
  if (cfg.enabled) {
    if (!held) throw new ShopError("Choose the Deposits account in Water → Tariffs first, so the deposit can be moved to income.", 409);
    const period = await storage.findOpenPeriodForDate(today);
    if (period?.status === "closed") throw new ShopError(`The accounting period "${period.name}" is closed, so the deposit can't be used today.`, 409);
    for (const o of bill.orders) if (!(cfg.income[o.outlet === "bar" ? "bar" : "restaurant"] || cfg.income.default)) throw new ShopError("No income account is chosen for bar and restaurant in Settings → Receipts to Finance.", 409);
  }
  let left = bill.balance, used = 0; const receipts: any[] = [];
  let last: Awaited<ReturnType<typeof applyCustomerPayment>> | null = null;
  for (const d of list) {
    const take = r2(Math.min(left, n(d.remaining)));
    if (!(take > 0)) break;
    const [ok] = await sql`UPDATE guest_deposits SET used = used + ${take} WHERE id = ${d.id} AND amount - used - refunded + 0.004 >= ${take} RETURNING id` as any[];
    if (!ok) continue;
    const [move] = await sql`INSERT INTO guest_deposit_moves (deposit_id, kind, amount, target, created_by, created_at) VALUES (${d.id}, 'use', ${take}, ${c.customerNo}, ${by}, ${Date.now()}) RETURNING id` as any[];
    last = await applyCustomerPayment(c, { amount: take, method: "deposit", reference: null, by, note: `Paid from deposit ${depositNo(d.id)}${d.source_ref ? ` (${d.source_ref})` : ""}` });
    receipts.push(...last.receipts); used = r2(used + take); left = r2(left - take);
    if (cfg.enabled) {
      const label = `Deposit ${depositNo(d.id)} used on bill ${c.customerNo}`, income = new Map<string, number>();
      for (const a of last.allocations) { const k = a.outlet === "bar" ? "bar" : "restaurant"; income.set(k, r2((income.get(k) ?? 0) + a.amount)); }
      const j = await storage.postJournalEntry({ entryDate: today, description: `${label}: ${d.guest_name}`, sourceModule: "guest-deposits", sourceId: d.id, createdBy: by, createdAt: Date.now() } as any,
        [{ accountId: held, debit: take, credit: 0, description: label }, ...Array.from(income).map(([k, v]) => ({ accountId: Number(cfg.income[k] || cfg.income.default), debit: 0, credit: v, description: `${k} income (${label})` }))]);
      await sql`UPDATE guest_deposit_moves SET journal_entry_id = ${j.id} WHERE id = ${move.id}`;
    }
  }
  return last ? { used, receipts, settled: last.settled, balance: last.balance } : null;
});

export function registerGuestDepositRoutes(app: Express) {
  const M = requireModule("bar-restaurant");
  app.get("/api/guest-deposits", M, wrap(async (_req, res) => {
    const rows = await sql`SELECT d.*, x.public_token, t.status AS reservation_status, t.reservation_date FROM guest_deposits d LEFT JOIN documents x ON x.id = d.document_id
      LEFT JOIN table_reservations t ON d.source = 'table' AND t.reservation_ref = d.source_ref ORDER BY (d.amount - d.used - d.refunded > 0.004) DESC, d.id DESC LIMIT 500` as any[];
    const moves = rows.length ? await sql`SELECT * FROM guest_deposit_moves WHERE deposit_id IN ${sql(rows.map((r) => r.id))} ORDER BY id` as any[] : [];
    const banks = await sql`SELECT id, name FROM bank_accounts WHERE active = 1 ORDER BY id` as any[];
    res.json({
      banks,
      items: rows.map((r) => ({
        id: r.id, number: depositNo(r.id), guestName: r.guest_name, phone: r.phone, source: r.source, sourceRef: r.source_ref, about: r.about, amount: r2(n(r.amount)), used: r2(n(r.used)), refunded: r2(n(r.refunded)),
        held: Math.max(0, r2(n(r.amount) - n(r.used) - n(r.refunded))), method: r.payment_method, reference: r.payment_reference, createdAt: Number(r.created_at), documentId: r.document_id, token: r.public_token,
        cancelled: r.reservation_status === "cancelled", reservationDate: r.reservation_date,
        moves: moves.filter((m) => m.deposit_id === r.id).map((m) => ({ id: m.id, kind: m.kind, amount: r2(n(m.amount)), target: m.target, reference: m.payment_reference, reason: m.reason, by: m.created_by, at: Number(m.created_at) })),
      })),
    });
  }));

  app.post("/api/guest-deposits/:id/refund", M, wrap(async (req, res) => {
    const id = Number(req.params.id), amount = r2(n(req.body?.amount)), reason = str(req.body?.reason, 300), by = who(req);
    const bank = await storage.getBankAccount(Number(req.body?.bankAccountId) || 0), raw = normalizeRef(req.body?.reference);
    if (!(amount > 0)) throw new ShopError("Enter the amount refunded.");
    if (!bank) throw new ShopError("Choose the account the refund was paid from.");
    if (reason.length < 3) throw new ShopError("Give the reason for the refund.");
    const refund = () => oneAtATime(async () => {
      const [d] = await sql`SELECT *, amount - used - refunded AS remaining FROM guest_deposits WHERE id = ${id}` as any[];
      if (!d) throw new ShopError("Deposit not found", 404);
      if (amount > n(d.remaining) + 0.004) throw new ShopError(`Only ${kes(Math.max(0, n(d.remaining)))} of this deposit is left.`, 409);
      const settings = await storage.getSettings() as any, held = Number(settings.waterDepositAccountId) || 0, today = hotelToday();
      if (!held) throw new ShopError("Choose the Deposits account in Water → Tariffs first.", 409);
      const label = `Deposit ${depositNo(id)} refunded to ${d.guest_name}`;
      let j: any;
      try {
        j = await storage.postJournalEntry({ entryDate: today, description: label, sourceModule: "guest-deposits", sourceId: id, createdBy: by, createdAt: Date.now() } as any,
          [{ accountId: held, debit: amount, credit: 0, description: label }, { accountId: bank.glAccountId, debit: 0, credit: amount, description: `${label} from ${bank.name}` }]);
      } catch (e: any) { throw new ShopError(e?.message ?? "Finance refused the refund.", 409); }
      await sql.begin(async (tx: any) => {
        await tx`UPDATE guest_deposits SET refunded = refunded + ${amount} WHERE id = ${id}`;
        await tx`INSERT INTO guest_deposit_moves (deposit_id, kind, amount, target, journal_entry_id, payment_reference, reason, created_by, created_at) VALUES (${id}, 'refund', ${amount}, ${bank.name}, ${j.id}, ${isRealRef(raw) ? raw : null}, ${reason}, ${by}, ${Date.now()})`;
      });
      return d;
    });
    const d = isRealRef(raw) ? await holdReference(raw, async () => { const used = await findReferenceUse(raw); if (used) throw new ShopError(duplicateRefMessage(raw, used), 409); return refund(); }) : await refund();
    void officeAlert("bar-restaurant", { category: "payment", title: `Deposit refunded: ${kes(amount)}`, body: `${depositNo(id)}, ${d.guest_name}, by ${by}: ${reason}`, linkPath: "/online-bookings" });
    res.json({ ok: true });
  }));
}
