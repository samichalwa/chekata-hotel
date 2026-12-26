// Undoing money already recorded: a cancelled water sale or Wi-Fi voucher, or a rent payment entered in error.
// The receipt is marked reversed and its Finance entry cancelled, so income, cash and the record agree again.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { ShopError, kes, n, r2, str, who, wrap } from "./shop";
import { hotelToday, officeAlert } from "./director";
import { oneAtATime } from "./guards";

type Entry = { id: number };
/** Finance entries of these receipts (plus any given), refused when the month is closed. */
export async function openEntriesFor(docIds: number[], extra: number[] = []): Promise<Entry[]> {
  if (!docIds.length && !extra.length) return [];
  const rows = await sql`SELECT j.id, p.name, p.status AS period_status FROM journal_entries j LEFT JOIN accounting_periods p ON p.id = j.period_id
    WHERE j.status = 'posted' AND (${docIds.length ? sql`(j.source_module = 'receipts' AND j.source_id IN ${sql(docIds)})` : sql`FALSE`} OR ${extra.length ? sql`j.id IN ${sql(extra)}` : sql`FALSE`})` as any[];
  const shut = rows.find((r) => r.period_status === "closed");
  if (shut) throw new ShopError(`This is in the closed period "${shut.name}". Reopen that period in Finance to cancel it.`, 409);
  return rows.map((r) => ({ id: r.id }));
}
/** Marks the receipts reversed and cancels the Finance entries, inside the caller's transaction. */
export async function reverseMoney(tx: any, docIds: number[], entries: Entry[], by: string, reason: string, label: string) {
  for (const d of docIds) await tx`UPDATE documents SET payload_json = (payload_json::jsonb || jsonb_build_object('reversed', true, 'reversedReason', ${reason}::text))::text WHERE id = ${d}`;
  for (const j of entries) await tx`UPDATE journal_entries SET status = 'cancelled', cancelled_at = ${Date.now()}, cancelled_by = ${by}, cancel_reason = ${`${label}: ${reason}`} WHERE id = ${j.id} AND status = 'posted'`;
}
export function saleCancelled(module: Parameters<typeof officeAlert>[0], what: string, amount: number, by: string, reason: string, link: string) {
  return officeAlert(module, { category: "payment", title: `${what} cancelled: ${kes(amount)}`, body: `By ${by}: ${reason}. Its receipt and Finance entry are reversed. If the customer paid, return the money.`, linkPath: link });
}
const receiptsOf = async (category: string, sourceId: number) => (await sql`SELECT id FROM documents WHERE category = ${category} AND source_id = ${sourceId} AND doc_type = 'receipt'` as any[]).map((d) => d.id as number);

/** A user named on an active approval rule can't be removed: requests would wait for nobody. */
export async function approverInUse(userId: number): Promise<string | null> {
  const rows = await sql`SELECT name FROM approval_matrix_rules WHERE active = 1 AND (reviewer_user_id = ${userId} OR approver_user_id = ${userId}) ORDER BY id` as any[];
  return rows.length ? `This user reviews or approves requests under: ${rows.map((r) => r.name).join(", ")}. Choose someone else in the Approval Matrix first.` : null;
}

export function registerReversalRoutes(app: Express) {
  app.post("/api/water-sales/:id/cancel", requireModule("water-sales"), wrap(async (req, res) => {
    const id = Number(req.params.id), reason = str(req.body?.reason, 300), by = who(req);
    if (reason.length < 3) throw new ShopError("Give the reason for cancelling this sale.");
    const sale = await oneAtATime(async () => {
      const [s] = await sql`SELECT * FROM water_sales WHERE id = ${id}` as any[];
      if (!s) throw new ShopError("Water sale not found", 404);
      if (s.status === "cancelled") throw new ShopError("This sale is already cancelled.", 409);
      if (n(s.credited_amount) > 0) throw new ShopError("This sale already has a credit note, so it can't be cancelled.", 409);
      const docs = await receiptsOf("water", id), entries = await openEntriesFor(docs);
      const free = req.body?.freeReference === true && !!s.payment_reference;
      await sql.begin(async (tx: any) => {
        await tx`UPDATE water_sales SET status = 'cancelled', cancel_reason = ${reason}, void_reference = ${free ? s.payment_reference : null}, payment_reference = ${free ? null : s.payment_reference} WHERE id = ${id}`;
        await reverseMoney(tx, docs, entries, by, reason, `Water sale ${s.sale_number} cancelled`);
      });
      return s;
    });
    void saleCancelled("water-sales", `Water sale ${sale.sale_number}`, n(sale.total_amount), by, reason, "/water-sales");
    res.json(await storage.getWaterSale(id));
  }));

  app.post("/api/rent-invoices/:id/payments/:pid/reverse", requireModule("tenants"), wrap(async (req, res) => {
    const id = Number(req.params.id), pid = Number(req.params.pid), reason = str(req.body?.reason, 300), by = who(req);
    if (reason.length < 3) throw new ShopError("Give the reason for reversing this payment.");
    const done = await oneAtATime(async () => {
      const [i] = await sql`SELECT * FROM rent_invoices WHERE id = ${id}` as any[], [p] = await sql`SELECT * FROM rent_invoice_payments WHERE id = ${pid} AND invoice_id = ${id}` as any[];
      if (!i || !p) throw new ShopError("Payment not found", 404);
      if (i.shpms_invoice_id) throw new ShopError("This invoice belongs to Seanes Homes. Reverse the payment there and it updates here.", 409);
      if (p.reversed_at) throw new ShopError("This payment is already reversed.", 409);
      const [doc] = await sql`SELECT id FROM documents WHERE category = 'tenancy' AND doc_type = 'receipt' AND source_id = ${id} AND created_at >= ${Number(p.paid_at) - 1000}
        AND ABS(COALESCE((payload_json::jsonb ->> 'paymentAmount')::numeric, 0) - ${n(p.amount)}::numeric) < 0.01 AND COALESCE(payload_json::jsonb ->> 'paymentReference', '') = ${p.payment_reference ?? ""}
        AND COALESCE(payload_json::jsonb ->> 'reversed', 'false') <> 'true' ORDER BY id LIMIT 1` as any[];
      const docs = doc ? [doc.id as number] : [], entries = await openEntriesFor(docs, p.journal_entry_id ? [p.journal_entry_id] : []);
      const paid = Math.max(0, r2(n(i.amount_paid) - n(p.amount)));
      const status = i.status === "cancelled" ? "cancelled" : paid > 0.004 ? "partially_paid" : String(i.due_date) < hotelToday() ? "overdue" : "unpaid";
      await sql.begin(async (tx: any) => {
        await tx`UPDATE rent_invoice_payments SET reversed_at = ${Date.now()}, reversed_by = ${by}, reverse_reason = ${reason}, void_reference = payment_reference, payment_reference = NULL WHERE id = ${pid}`;
        await tx`UPDATE rent_invoices SET amount_paid = ${paid}, status = ${status} WHERE id = ${id}`;
        await reverseMoney(tx, docs, entries, by, reason, `Payment on ${i.invoice_number} reversed`);
      });
      return { number: i.invoice_number as string, amount: n(p.amount) };
    });
    void officeAlert("tenants", { category: "payment", title: `Tenant payment reversed: ${kes(done.amount)}`, body: `${done.number}, by ${by}: ${reason}. The invoice is owed again.`, linkPath: "/tenants/invoices" });
    res.json(await storage.getRentInvoice(id));
  }));
}
