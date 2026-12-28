// Posts receipts into Finance (see shared/receipt-posting.ts). Best-effort: a posting problem never
// blocks the receipt itself; it is logged and the receipt can be posted later from Settings.
import { sql, type IStorage } from "./storage";
import { parseReceiptPosting, normalizeMethod } from "@shared/receipt-posting";

export interface PostableDoc { id: number; docType: string; category: string; sourceId: number; recipientName: string; createdAt: number; payloadJson?: string | null }

// A resent invoice/receipt is stored as a new documents row with the same payload. Only the
// original counts as money received / gets posted. Resends made from now on carry `resendOf`;
// older resends are recognised by an identical payload on the same record. A receipt marked
// `reversed` (payment recorded in error and reversed) no longer counts as money received.
export const ORIGINAL_DOC = (alias: string) => sql.unsafe(`(COALESCE(${alias}.payload_json::jsonb ->> 'resendOf', '') = '' AND COALESCE(${alias}.payload_json::jsonb ->> 'reversed', '') = '' AND NOT EXISTS (
  SELECT 1 FROM documents o WHERE o.doc_type = ${alias}.doc_type AND o.category = ${alias}.category AND o.source_id = ${alias}.source_id AND o.id < ${alias}.id
    AND (o.payload_json::jsonb - 'recipientEmail' - 'resendOf' - 'taxBreakdown' - 'reversed' - 'reversedReason' - 'moneyDate') = (${alias}.payload_json::jsonb - 'recipientEmail' - 'resendOf' - 'taxBreakdown' - 'reversed' - 'reversedReason' - 'moneyDate')))`);

// Shop-rent payments on a lease with an income account already post their own journal
// (see rent-cash.ts) in the Tenants module — never post those receipts a second time.
// Water meter deposits post their own journal (Dr bank, Cr deposits held) and are never income.
// A bill paid from a deposit held is not new money: guest-deposits.ts moves it from Deposits to income.
// Bar & restaurant customer bills (pos_bill) group bills (group_bill) and company payments (company_bill) are statements only — the receipts of each order, room, hall or extra carry the money.
export const NOT_SELF_POSTED = (alias: string) => sql.unsafe(`NOT (${alias}.category = 'water_deposit' OR ${alias}.category IN ('pos_bill', 'group_bill', 'company_bill') OR COALESCE(${alias}.payload_json::jsonb ->> 'paymentMethod', '') = 'deposit' OR ${alias}.category = 'tenancy' AND ${alias}.doc_type = 'receipt' AND EXISTS (
  SELECT 1 FROM journal_entries j WHERE j.source_module = 'tenants' AND j.source_id = ${alias}.source_id AND j.status = 'posted' AND j.description LIKE 'Payment received%'))`);

const nairobiDate = (ms: number) => new Date(ms + 3 * 3600_000).toISOString().slice(0, 10);
/** The day the money was received: the date on the customer's M-Pesa/bank message when the receipt carries one
 *  (`moneyDate`, metered water), otherwise the day the receipt was issued. */
export function moneyDay(doc: { createdAt: number; payloadJson?: string | null }): string {
  try { const d = JSON.parse(doc.payloadJson || "{}").moneyDate; if (/^\d{4}-\d{2}-\d{2}$/.test(String(d ?? ""))) return d; } catch { /* old row */ }
  return nairobiDate(doc.createdAt);
}

/** Amount actually received on this document, and how. */
export function receivedOn(doc: { docType: string; amount?: number; payloadJson?: string | null }) {
  let p: any = {};
  try { p = JSON.parse(doc.payloadJson || "{}"); } catch { /* old row */ }
  const amount = doc.docType === "receipt" ? Number(p.paymentAmount ?? doc.amount ?? 0) : doc.docType === "invoice" ? Number(p.amountPaid ?? 0) : 0;
  return { amount: Math.round((amount || 0) * 100) / 100, method: normalizeMethod(p.paymentMethod), reference: p.paymentReference ?? null, docNumber: p.customDocNumber ?? null };
}

export type PostResult = { status: "posted" | "skipped" | "failed"; reason?: string; entryId?: number };

export async function postReceiptToFinance(storage: IStorage, doc: PostableDoc, opts: { force?: boolean; by?: string; bankAccountId?: number } = {}): Promise<PostResult> {
  const settings = await storage.getSettings();
  const cfg = parseReceiptPosting((settings as any).receiptPosting);
  // A person posting one receipt by hand (choosing the receiving account) doesn't need automatic posting on.
  if (!cfg.enabled && !opts.bankAccountId) return { status: "skipped", reason: "Receipt posting is off" };
  const r = receivedOn(doc);
  if (!(r.amount > 0)) return { status: "skipped", reason: "No payment on this document" };
  const date = moneyDay(doc);
  if (!opts.force && cfg.startDate && nairobiDate(doc.createdAt) < cfg.startDate) return { status: "skipped", reason: "Before the posting start date" };
  const orig = await sql`SELECT ${ORIGINAL_DOC("d")} AS ok FROM documents d WHERE d.id = ${doc.id}` as any[];
  if (orig[0] && !orig[0].ok) return { status: "skipped", reason: "Resent copy of an earlier document" };
  const own = await sql`SELECT ${NOT_SELF_POSTED("d")} AS ok FROM documents d WHERE d.id = ${doc.id}` as any[];
  if (own[0] && !own[0].ok) return { status: "skipped", reason: "Already posted by the Tenants module" };
  const already = await sql`SELECT id FROM journal_entries WHERE source_module = 'receipts' AND source_id = ${doc.id} AND status = 'posted' LIMIT 1` as any[];
  if (already[0]) return { status: "skipped", reason: "Already posted", entryId: already[0].id };
  if (await (await import("./suspense")).receiptCleared(doc.id)) return { status: "skipped", reason: "Already corrected through Integrity Suspense" };
  if (!r.method && !opts.bankAccountId) return { status: "failed", reason: "Payment method not recorded on the receipt" };
  const bankId = opts.bankAccountId || cfg.accounts[r.method];
  if (!bankId) return { status: "failed", reason: `No cash/bank account chosen for ${r.method} in Settings` };
  const bank = await storage.getBankAccount(Number(bankId));
  if (!bank) return { status: "failed", reason: "The chosen cash/bank account no longer exists" };
  // Money held for a guest is owed back, so it goes to the Deposits account.
  const held = doc.category === "guest_deposit";
  const incomeId = held ? (settings as any).waterDepositAccountId : cfg.income[doc.category] || cfg.income.default;
  // A room bill that includes bar/restaurant orders posted to the room: the payment is split so each
  // part goes to its own income account (set on the document when it was issued).
  let split: Record<string, number> | null = null;
  try { const p = JSON.parse(doc.payloadJson || "{}"); if (p.incomeSplit && typeof p.incomeSplit === "object") split = p.incomeSplit; } catch { /* old row */ }
  const elsewhere = split ? Object.entries(split).reduce((t, [cat, amt]) => t + (cat === doc.category ? 0 : Number(amt) || 0), 0) : 0;
  if (!incomeId && r.amount - elsewhere > 0.004) return { status: "failed", reason: held ? "No Deposits account chosen in Water → Tariffs" : `No income account chosen for ${doc.category} in Settings` };
  const creditLines: { accountId: number; debit: number; credit: number; description: string }[] = [];
  if (split) {
    let rest = r.amount;
    for (const [cat, amt] of Object.entries(split)) {
      const a = Math.round(Number(amt) * 100) / 100;
      if (!(a > 0) || cat === doc.category) continue;
      const acc = cfg.income[cat] || cfg.income.default;
      if (!acc) return { status: "failed", reason: `No income account chosen for ${cat} in Settings` };
      const take = Math.min(a, rest);
      if (take > 0) { creditLines.push({ accountId: Number(acc), debit: 0, credit: take, description: `${cat} income (${doc.category === "group_extra" ? "group booking" : "posted to room"})` }); rest = Math.round((rest - take) * 100) / 100; }
    }
    if (rest > 0) creditLines.unshift({ accountId: Number(incomeId), debit: 0, credit: rest, description: `${doc.category} income` });
  } else {
    creditLines.push({ accountId: Number(incomeId), debit: 0, credit: r.amount, description: held ? "Guest deposit held" : `${doc.category} income` });
  }
  const label = `${doc.docType === "receipt" ? "Receipt" : "Payment on invoice"} #${doc.id} — ${doc.recipientName}${r.reference ? ` (${r.reference})` : ""}`;
  try {
    const entry = await storage.postJournalEntry(
      { entryDate: date, description: label, sourceModule: "receipts", sourceId: doc.id, createdBy: opts.by ?? "System (receipt posting)", createdAt: Date.now() } as any,
      [
        { accountId: bank.glAccountId, debit: r.amount, credit: 0, description: `${label} → ${bank.name}` },
        ...creditLines,
      ],
    );
    return { status: "posted", entryId: entry.id };
  } catch (e: any) {
    return { status: "failed", reason: e?.message ?? "Posting failed" };
  }
}
