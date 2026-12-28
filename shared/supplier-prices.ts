/** Prices from suppliers for the lines of one purchase requisition, and which is cheapest. */
export type PriceLine = { id: number; itemId: number | null; type: string; description: string; quantity: number; unitOfMeasure: string | null; estimatedUnitCost: number };
export type SupplierQuote = { id: number; supplierId: number; supplier: string; reference: string | null; quotedOn: string; validUntil: string | null; days: number | null; note: string | null; prices: Record<string, number>; by: string };
export type PriceRules = { count: number; amount: number };
export type PriceSheet = { lines: PriceLine[]; quotes: SupplierQuote[]; rules: PriceRules; open: boolean };

/** A line keeps its prices when the requisition is edited, as long as what is bought stays the same. */
export const lineKey = (l: Pick<PriceLine, "itemId" | "description" | "unitOfMeasure">) => `${l.itemId ? `item ${l.itemId}` : l.description.trim().toLowerCase()}|${(l.unitOfMeasure ?? "").trim().toLowerCase()}`;
const r2 = (v: number) => Math.round(v * 100) / 100;

export function compare(s: PriceSheet, today: string) {
  const list = s.quotes.map((q) => {
    const missing = s.lines.filter((l) => q.prices[lineKey(l)] == null).map((l) => l.description), expired = !!q.validUntil && q.validUntil < today;
    return { ...q, missing, expired, usable: !missing.length && !expired, total: r2(s.lines.reduce((t, l) => t + l.quantity * (q.prices[lineKey(l)] ?? 0), 0)) };
  });
  const usable = list.filter((q) => q.usable).sort((a, b) => a.total - b.total), best = usable[0], live = list.filter((q) => !q.expired);
  const low = Object.fromEntries(s.lines.map((l) => [l.id, Math.min(...live.map((q) => q.prices[lineKey(l)] ?? Infinity))]));
  const estimate = r2(s.lines.reduce((t, l) => t + l.quantity * l.estimatedUnitCost, 0));
  /** Why this choice needs a reason, or nothing when it doesn't. */
  const why = (supplierId: number) => {
    const q = list.find((x) => x.supplierId === supplierId), out: string[] = [], total = q?.usable ? q.total : estimate, k = (v: number) => `KES ${v.toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
    if (best && q?.usable && q.total > best.total) out.push(`${k(r2(q.total - best.total))} dearer than ${best.supplier}`);
    if (best && !q) out.push(`${usable.length === 1 ? `${best.supplier} gave a price` : "other suppliers gave prices"}, but not this one`);
    if (s.rules.count > 1 && total >= s.rules.amount && usable.length < s.rules.count) out.push(`${usable.length} of the ${s.rules.count} prices needed`);
    return out.join("; ");
  };
  return { list, usable, best, low, estimate, why };
}
