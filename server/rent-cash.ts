// Shop rent in Finance. Income counts on the day it is PAID, while an invoice still shows as a receivable:
//   invoice raised   Dr tenant receivable / Cr "rent invoiced, not yet paid" (a holding account, not income)
//   tenant pays      Dr bank / Cr tenant receivable, and Dr holding account / Cr rent income, other income, deposits
// A payment is split over the lease's open invoices, oldest first; that split is what gets posted and what the
// reports count. Money paid ahead of any invoice is rent, and the later invoice clears it in both balance accounts.
export type Kind = "rent" | "other" | "deposit" | "receivable"; // receivable = an old invoice whose income was already posted when raised
export type Split = Partial<Record<Kind, number>>;
export type Allocation = { invoiceId: number | null; kind: Kind; amount: number };
export type CashInvoice = { id: number; total: number; split: Split | null; accrued: boolean };
export type CashPayment = { amount: number; alloc: Allocation[] | null };

const r2 = (v: number) => Math.round(v * 100) / 100;
const sum = (s: Split) => r2(Object.values(s).reduce((a, b) => a + (b ?? 0), 0));
export const kindOf = (category: string): Kind => { const c = (category || "").toLowerCase(); return c.includes("deposit") ? "deposit" : c === "rent" ? "rent" : "other"; };

/** What an invoice is made of. Any gap between the lines and the total goes to a line that isn't a deposit. */
export function splitOf(lines: { category: string; amount: unknown }[], total: number): Split {
  const s: Split = {};
  for (const l of lines) { const k = kindOf(l.category); s[k] = r2((s[k] ?? 0) + Number(l.amount || 0)); }
  const gap = r2(total - sum(s));
  if (gap) { const k: Kind = s.rent !== undefined ? "rent" : s.other !== undefined ? "other" : s.deposit !== undefined ? "deposit" : "rent"; s[k] = r2((s[k] ?? 0) + gap); }
  return s;
}

/** Takes a credit note off the matching part first, then off the others. */
export function creditSplit(split: Split, category: string, amount: number): Split {
  const s = { ...split }; const first = kindOf(category); let left = amount;
  for (const k of [first, "rent", "other", "deposit"] as Kind[]) { const t = Math.min(left, Math.max(0, s[k] ?? 0)); if (t > 0) { s[k] = r2((s[k] ?? 0) - t); left = r2(left - t); } }
  return s;
}

/** Takes `amount` off `left` in proportion, exact to the cent; returns the parts taken. */
function take(left: Split, amount: number): Split {
  const total = sum(left); const out: Split = {};
  if (total <= 0.004 || amount <= 0.004) return out;
  const t = Math.min(amount, total); const keys = (Object.keys(left) as Kind[]).filter((k) => left[k]);
  let rest = r2(t);
  keys.forEach((k, i) => { const v = i === keys.length - 1 ? rest : r2((left[k]! * t) / total); out[k] = v; rest = r2(rest - v); left[k] = r2(left[k]! - v); });
  return out;
}

/** Splits one payment. `invoices` (not cancelled) and `paid` (already posted) are oldest first. */
export function allocate(invoices: CashInvoice[], paid: CashPayment[], amount: number, preferInvoiceId?: number | null): Allocation[] {
  const open = invoices.map((i) => ({ id: i.id, left: (i.accrued ? { receivable: i.total } : { ...(i.split ?? { rent: i.total }) }) as Split }));
  const byId = new Map(open.map((o) => [o.id, o]));
  let income = 0, deposit = 0, unknown = 0; // money received that isn't tied to an invoice any more
  for (const p of paid) {
    if (!p.alloc) { unknown += p.amount; continue; }
    for (const a of p.alloc) {
      const o = a.invoiceId ? byId.get(a.invoiceId) : undefined;
      if (o) o.left[a.kind] = r2((o.left[a.kind] ?? 0) - a.amount);
      else if (a.kind === "deposit") deposit += a.amount; else income += a.amount;
    }
  }
  // Paid more than the invoice now asks for (a later credit note): the extra covers other invoices.
  for (const o of open) if (sum(o.left) < 0) { const d = Math.min(0, o.left.deposit ?? 0); deposit -= d; income -= sum(o.left) - d; o.left = {}; }
  for (const o of open) {
    const d = Math.min(deposit, Math.max(0, o.left.deposit ?? 0)); if (d > 0) { o.left.deposit = r2(o.left.deposit! - d); deposit -= d; }
    for (const k of ["rent", "other", "receivable"] as Kind[]) { const v = Math.min(income, Math.max(0, o.left[k] ?? 0)); if (v > 0) { o.left[k] = r2(o.left[k]! - v); income -= v; } }
    unknown -= sum(take(o.left, unknown));
  }
  const order = [...open.filter((o) => o.id === preferInvoiceId), ...open.filter((o) => o.id !== preferInvoiceId)];
  const out: Allocation[] = []; let left = r2(amount);
  for (const o of order) {
    if (left <= 0.004) break;
    for (const [k, v] of Object.entries(take(o.left, left))) if (v) { out.push({ invoiceId: o.id, kind: k as Kind, amount: v }); left = r2(left - v); }
  }
  if (left > 0.004) out.push({ invoiceId: null, kind: "rent", amount: left });
  return out;
}

/** Everything in a payment that is income, i.e. not a deposit. */
export const incomePart = (alloc: Allocation[] | null, amount: number) => alloc ? r2(alloc.filter((a) => a.kind !== "deposit").reduce((t, a) => t + a.amount, 0)) : amount;
export const parseJson = <T,>(v: unknown): T | null => { try { return v ? JSON.parse(String(v)) as T : null; } catch { return null; } };
