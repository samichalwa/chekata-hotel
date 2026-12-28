// Prices from two or more suppliers on one purchase requisition, compared before the order is made. The approver picks the supplier; its prices go on the order.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { hotelToday } from "./director";
import { idOf, isDate } from "./payables";
import { ShopError, n, str, who, wrap } from "./shop";
import { supplies } from "@shared/supplier-card";
import { compare, lineKey, type PriceRules, type PriceSheet } from "@shared/supplier-prices";

const OPEN = ["draft", "pending_review", "pending_approval"];
const rules = async (): Promise<PriceRules> => { const [s] = await sql`SELECT quote_min_count, quote_min_amount FROM settings ORDER BY id LIMIT 1` as any[]; return { count: n(s?.quote_min_count), amount: n(s?.quote_min_amount) }; };

export async function priceSheet(id: number): Promise<PriceSheet> {
  const pr = await storage.getPurchaseRequisition(id);
  if (!pr) throw new ShopError("Purchase requisition not found", 404);
  const rows = await sql`SELECT q.*, s.name FROM supplier_quotes q JOIN suppliers s ON s.id = q.supplier_id WHERE q.requisition_id = ${id} ORDER BY s.name` as any[];
  return {
    lines: (await storage.getPurchaseRequisitionLines(id)).sort((a, b) => a.id - b.id), rules: await rules(), open: OPEN.includes(pr.status),
    quotes: rows.map((q) => ({ id: q.id, supplierId: q.supplier_id, supplier: q.name, reference: q.reference, quotedOn: q.quoted_on, validUntil: q.valid_until, days: q.delivery_days, note: q.note, prices: JSON.parse(q.prices_json), by: q.created_by })),
  };
}

/** The prices and the note the order takes from the chosen supplier. `seen` is the total the approver was shown. */
export async function chosenPrices(id: number, supplierId: number, body: { choiceReason?: unknown; seen?: unknown }) {
  const s = await priceSheet(id), c = compare(s, hotelToday()), q = c.list.find((x) => x.supplierId === supplierId), why = c.why(supplierId), reason = str(body.choiceReason, 300);
  if (q?.expired) throw new ShopError(`The prices from ${q.supplier} expired on ${q.validUntil}. Enter new ones first.`, 409);
  if (q?.missing.length) throw new ShopError(`${q.supplier} has no price for ${q.missing.join(", ")}. Enter it first.`, 409);
  if (q && Number(body.seen) !== q.total) throw new ShopError(`The prices from ${q.supplier} have changed and now total KES ${q.total.toLocaleString("en-KE")}. Check them again.`, 409);
  if (why && !reason) throw new ShopError(`Give the reason for this supplier: ${why}.`);
  const first = !c.usable.length ? "" : why || (c.usable.length > 1 ? `Cheapest of ${c.usable.length} suppliers` : "Only supplier with a price");
  return { prices: q ? Object.fromEntries(s.lines.map((l) => [l.id, q.prices[lineKey(l)]])) as Record<number, number> : undefined, note: [first || why, why && `Reason: ${reason}`].filter(Boolean).join(". ") || null };
}

export function registerSupplierPriceRoutes(app: Express) {
  const R = "/api/purchasing/requisitions/:id/prices", M = requireModule("purchasing");
  app.get(R, M, wrap(async (req, res) => { res.json(await priceSheet(idOf(req))); }));
  app.put(`${R}/:supplier`, M, wrap(async (req, res) => {
    const id = idOf(req), s = await priceSheet(id), b = req.body ?? {}, supplier = await storage.getSupplier(Number(req.params.supplier) || 0), on = str(b.quotedOn, 10), until = str(b.validUntil, 10), days = b.days === "" || b.days == null ? null : Number(b.days);
    if (!s.open) throw new ShopError("This requisition is already decided, so its prices can't change.", 409);
    if (!supplier || supplier.status !== "active") throw new ShopError("Choose an active supplier.");
    const no = s.lines.find((l) => !supplies(supplier.supplierType, l.type as any));
    if (no) throw new ShopError(`${supplier.name} is not set up to supply ${no.description}. Change the supplier type on its card first.`);
    if (!isDate(on) || on > hotelToday()) throw new ShopError("Enter the date of the prices, not later than today.");
    if (until && (!isDate(until) || until < on)) throw new ShopError("The prices can't expire before their date.");
    if (days != null && !(Number.isInteger(days) && days >= 0 && days <= 365)) throw new ShopError("Enter the delivery days as a whole number.");
    const prices: Record<string, number> = {};
    for (const l of s.lines) { const v = b.prices?.[l.id]; if (v === "" || v == null) continue; const p = Math.round(Number(v) * 100) / 100; if (!(p > 0)) throw new ShopError(`Enter the price of ${l.description}, or leave it blank.`); prices[lineKey(l)] = p; }
    if (!Object.keys(prices).length) throw new ShopError("Enter at least one price.");
    await sql`INSERT INTO supplier_quotes (requisition_id, supplier_id, reference, quoted_on, valid_until, delivery_days, note, prices_json, created_by, created_at)
      VALUES (${id}, ${supplier.id}, ${str(b.reference, 60) || null}, ${on}, ${until || null}, ${days}, ${str(b.note, 300) || null}, ${JSON.stringify(prices)}, ${who(req)}, ${Date.now()})
      ON CONFLICT (requisition_id, supplier_id) DO UPDATE SET reference = EXCLUDED.reference, quoted_on = EXCLUDED.quoted_on, valid_until = EXCLUDED.valid_until, delivery_days = EXCLUDED.delivery_days, note = EXCLUDED.note, prices_json = EXCLUDED.prices_json, created_by = EXCLUDED.created_by, created_at = EXCLUDED.created_at`;
    res.json(await priceSheet(id));
  }));
  app.delete(`${R}/:supplier`, M, wrap(async (req, res) => {
    const id = idOf(req); if (!(await priceSheet(id)).open) throw new ShopError("This requisition is already decided, so its prices can't change.", 409);
    await sql`DELETE FROM supplier_quotes WHERE requisition_id = ${id} AND supplier_id = ${Number(req.params.supplier) || 0}`; res.json(await priceSheet(id));
  }));
  app.get("/api/purchasing/price-rules", M, wrap(async (_req, res) => { res.json(await rules()); }));
  app.put("/api/purchasing/price-rules", M, wrap(async (req, res) => {
    const count = Number(req.body?.count), amount = Number(req.body?.amount);
    if (![0, 2, 3, 4, 5].includes(count)) throw new ShopError("Choose how many prices are needed.");
    if (!(amount >= 0)) throw new ShopError("Enter the amount.");
    await sql`UPDATE settings SET quote_min_count = ${count}, quote_min_amount = ${amount}`; res.json(await rules());
  }));
}
