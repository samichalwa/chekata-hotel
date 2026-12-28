import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Pencil, Plus, Scale, Settings2, Trash2 } from "lucide-react";
import { Req } from "@/components/required";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { PurchaseRequisition, Supplier } from "@shared/schema";
import { supplies } from "@shared/supplier-card";
import { compare, lineKey, type PriceRules, type PriceSheet, type SupplierQuote } from "@shared/supplier-prices";

const url = (id: number) => `/api/purchasing/requisitions/${id}/prices`, today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
type Compared = ReturnType<typeof compare>;
export function usePrices(id: number, on: boolean) {
  const { data } = useQuery<PriceSheet>({ queryKey: [url(id)], enabled: on, staleTime: 0, refetchOnMount: "always" });
  return { data, c: data && compare(data, today()) };
}

/** One column a supplier, one row a line. The lowest price of each line is marked, and the lowest full total. */
export function PriceTable({ sheet, c, chosen, onPick, onEdit, onDelete }: { sheet: PriceSheet; c: Compared; chosen?: number; onPick?: (id: number) => void; onEdit?: (q: SupplierQuote) => void; onDelete?: (q: SupplierQuote) => void }) {
  return <div className="overflow-x-auto rounded-md border border-border"><table className="w-full text-sm" data-testid="table-supplier-prices"><thead><tr className="border-b border-border align-top"><th className="min-w-[6.25rem] p-2 sm:min-w-[8.5rem] sm:p-3 text-left font-medium text-muted-foreground">Price of one</th>
    {c.list.map((q) => <th key={q.id} className={`min-w-[6.25rem] p-2 sm:min-w-[8.5rem] sm:p-3 text-right font-medium ${chosen === q.supplierId ? "bg-muted" : ""}`}><div>{q.supplier}</div><div className="text-xs font-normal text-muted-foreground">{q.expired ? <span className="text-destructive">Expired {formatDate(q.validUntil!)}</span> : q.validUntil ? `Until ${formatDate(q.validUntil)}` : formatDate(q.quotedOn)}</div>{q.days != null && <div className="text-xs font-normal text-muted-foreground">{q.days === 0 ? "Same day" : `${q.days} day${q.days === 1 ? "" : "s"}`}</div>}{q.reference && <div className="break-words text-xs font-normal text-muted-foreground">{q.reference}</div>}</th>)}</tr></thead>
    <tbody>{sheet.lines.map((l) => <tr key={l.id} className="border-b border-border"><td className="p-2 sm:p-3">{l.description}<div className="text-xs text-muted-foreground">{l.quantity} {l.unitOfMeasure ?? ""}</div></td>
      {c.list.map((q) => { const p = q.prices[lineKey(l)], low = p != null && !q.expired && c.list.length > 1 && p === c.low[l.id]; return <td key={q.id} className={`p-2 text-right sm:p-3 tabular-nums ${chosen === q.supplierId ? "bg-muted" : ""} ${low ? "font-semibold text-emerald-700 dark:text-emerald-400" : ""}`}>{p == null ? <span className="text-muted-foreground">No price</span> : formatKES(p)}{low && <span className="sr-only"> lowest</span>}</td>; })}</tr>)}
      <tr className="align-top"><td className="p-2 font-medium sm:p-3">Total</td>{c.list.map((q) => <td key={q.id} className={`p-2 text-right sm:p-3 tabular-nums ${chosen === q.supplierId ? "bg-muted" : ""}`}><div className="font-semibold">{q.missing.length ? "Not complete" : formatKES(q.total)}</div>{c.usable.length > 1 && q.usable && q.total === c.best.total && <Badge className="mt-1">Cheapest</Badge>}
        {onPick && q.usable && <div className="mt-2"><Button size="sm" variant={chosen === q.supplierId ? "default" : "outline"} onClick={() => onPick(q.supplierId)} data-testid={`button-use-supplier-${q.supplierId}`}>{chosen === q.supplierId && <Check className="mr-1 h-3.5 w-3.5" />}{chosen === q.supplierId ? "Chosen" : "Choose"}</Button></div>}
        {(onEdit || onDelete) && <div className="mt-1 flex justify-end">{onEdit && <Button size="icon" variant="ghost" title={`Change the prices from ${q.supplier}`} onClick={() => onEdit(q)} data-testid={`button-edit-prices-${q.supplierId}`}><Pencil className="h-4 w-4" /></Button>}{onDelete && <Button size="icon" variant="ghost" title={`Remove the prices from ${q.supplier}`} onClick={() => onDelete(q)} data-testid={`button-remove-prices-${q.supplierId}`}><Trash2 className="h-4 w-4" /></Button>}</div>}</td>)}</tr></tbody></table></div>;
}

function Form({ id, sheet, suppliers, quote, onDone }: { id: number; sheet: PriceSheet; suppliers: Supplier[]; quote?: SupplierQuote; onDone: () => void }) {
  const { toast } = useToast(), [v, setV] = useState({ supplier: quote ? String(quote.supplierId) : "", reference: quote?.reference ?? "", quotedOn: quote?.quotedOn ?? today(), validUntil: quote?.validUntil ?? "", days: quote?.days != null ? String(quote.days) : "", note: quote?.note ?? "" });
  const [prices, setPrices] = useState<Record<number, string>>(() => Object.fromEntries(sheet.lines.map((l) => [l.id, quote?.prices[lineKey(l)] != null ? String(quote.prices[lineKey(l)]) : ""]))), put = (x: Partial<typeof v>) => setV({ ...v, ...x });
  const save = useMutation({ mutationFn: () => apiRequest("PUT", `${url(id)}/${v.supplier}`, { ...v, prices }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: [url(id)] }); toast({ title: "Prices saved" }); onDone(); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }) });
  const left = suppliers.filter((s) => s.active && !sheet.quotes.some((q) => q.supplierId === s.id) && sheet.lines.every((l) => supplies(s.supplierType, l.type as any))), total = sheet.lines.reduce((t, l) => t + l.quantity * (Number(prices[l.id]) || 0), 0);
  return <div className="space-y-4"><div className="space-y-1"><Label htmlFor="sp-supplier">Supplier<Req /></Label>{quote ? <Input id="sp-supplier" readOnly value={quote.supplier} /> : <Select value={v.supplier || undefined} onValueChange={(supplier) => put({ supplier })} disabled={!left.length}><SelectTrigger id="sp-supplier" data-testid="select-price-supplier"><SelectValue placeholder={left.length ? "Choose" : "No other supplier for these items"} /></SelectTrigger><SelectContent>{left.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent></Select>}</div>
    <fieldset className="space-y-2"><legend className="text-sm font-medium">Price of one, in KES<Req /></legend><p className="text-xs text-muted-foreground">Leave a line blank if the supplier does not have it.</p>{sheet.lines.map((l) => <div key={l.id} className="grid grid-cols-[1fr_8rem] items-center gap-3"><Label htmlFor={`sp-${l.id}`} className="min-w-0 break-words font-normal">{l.description}, {l.quantity} {l.unitOfMeasure ?? ""}</Label><Input id={`sp-${l.id}`} type="number" min={0} step="any" value={prices[l.id]} onChange={(e) => setPrices({ ...prices, [l.id]: e.target.value })} data-testid={`input-price-${l.id}`} /></div>)}<div className="flex justify-between text-sm font-medium"><span>Total</span><span className="tabular-nums">{formatKES(total)}</span></div></fieldset>
    <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="sp-on">Date of the prices<Req /></Label><Input id="sp-on" type="date" max={today()} value={v.quotedOn} onChange={(e) => put({ quotedOn: e.target.value })} /></div><div className="space-y-1"><Label htmlFor="sp-until">Good until (optional)</Label><Input id="sp-until" type="date" min={v.quotedOn} value={v.validUntil} onChange={(e) => put({ validUntil: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor="sp-days">Delivery days (optional)</Label><Input id="sp-days" type="number" min={0} step={1} value={v.days} onChange={(e) => put({ days: e.target.value })} /></div><div className="space-y-1"><Label htmlFor="sp-ref">Quotation number (optional)</Label><Input id="sp-ref" value={v.reference} onChange={(e) => put({ reference: e.target.value })} /></div></div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onDone}>Go back</Button><Button disabled={!v.supplier || !v.quotedOn || !total || save.isPending} onClick={() => save.mutate()} data-testid="button-save-prices">{save.isPending ? "Saving…" : "Save prices"}</Button></DialogFooter></div>;
}

export function SupplierPricesButton({ pr, suppliers }: { pr: PurchaseRequisition; suppliers: Supplier[] }) {
  const { data: user } = useCurrentUser(), { toast } = useToast(), [open, setOpen] = useState(false), [form, setForm] = useState<SupplierQuote | true | null>(null), { data, c } = usePrices(pr.id, open), edit = !!data?.open && may(user, "PUR016");
  const drop = useMutation({ mutationFn: (q: SupplierQuote) => apiRequest("DELETE", `${url(pr.id)}/${q.supplierId}`), onSuccess: () => { queryClient.invalidateQueries({ queryKey: [url(pr.id)] }); toast({ title: "Prices removed" }); }, onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }) });
  if (["cancelled", "rejected"].includes(pr.status)) return null;
  return <><Button size="sm" variant="outline" onClick={() => { setForm(null); setOpen(true); }} data-testid={`button-supplier-prices-${pr.id}`}><Scale className="mr-1 h-3.5 w-3.5" />Prices</Button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl [&>*]:min-w-0"><DialogHeader><DialogTitle>Supplier prices, {pr.prNumber}</DialogTitle><DialogDescription>{form ? "What this supplier charges." : data?.open === false ? "The prices compared before the order was made." : "Enter the prices from two or three suppliers. The cheapest is marked for whoever approves."}</DialogDescription></DialogHeader>
      {!data || !c ? <p className="text-sm text-muted-foreground">Loading…</p> : form ? <Form id={pr.id} sheet={data} suppliers={suppliers} quote={form === true ? undefined : form} onDone={() => setForm(null)} /> : <div className="space-y-4">
        {data.quotes.length ? <PriceTable sheet={data} c={c} onEdit={edit ? setForm : undefined} onDelete={edit ? (q) => drop.mutate(q) : undefined} /> : <p className="rounded-md border border-border p-6 text-center text-sm text-muted-foreground">No prices entered{data.open ? " yet" : ""}.</p>}
        {data.open && data.rules.count > 1 && <p className="text-sm text-muted-foreground">Orders from {formatKES(data.rules.amount)} need prices from {data.rules.count} suppliers, or a reason.</p>}
        {edit && <Button onClick={() => setForm(true)} data-testid="button-add-prices"><Plus className="mr-1 h-4 w-4" />Add a supplier's prices</Button>}</div>}
    </DialogContent></Dialog></>;
}

export function PriceRulesButton() {
  const { data: user } = useCurrentUser(), { toast } = useToast(), [v, setV] = useState<{ count: string; amount: string } | null>(null), can = may(user, "PUR017"), { data } = useQuery<PriceRules>({ queryKey: ["/api/purchasing/price-rules"], enabled: can });
  const save = useMutation({ mutationFn: () => apiRequest("PUT", "/api/purchasing/price-rules", { count: Number(v!.count), amount: Number(v!.amount) }), onSuccess: () => { queryClient.invalidateQueries({ predicate: (q) => /price/.test(String(q.queryKey[0])) }); toast({ title: "Saved" }); setV(null); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }) });
  if (!can) return null;
  return <><Button variant="outline" disabled={!data} onClick={() => setV({ count: String(data!.count), amount: String(data!.amount) })} data-testid="button-price-rules"><Settings2 className="mr-1 h-4 w-4" />Price rules</Button>
    <Dialog open={!!v} onOpenChange={(o) => !o && setV(null)}>{v && <DialogContent><DialogHeader><DialogTitle>Supplier price rules</DialogTitle><DialogDescription>An order with fewer prices than this needs a reason from whoever approves it.</DialogDescription></DialogHeader>
      <div className="space-y-4"><div className="space-y-1"><Label htmlFor="pr-count">Suppliers to compare<Req /></Label><Select value={v.count} onValueChange={(count) => setV({ ...v, count })}><SelectTrigger id="pr-count" data-testid="select-price-count"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="0">No minimum</SelectItem>{[2, 3, 4, 5].map((k) => <SelectItem key={k} value={String(k)}>{k} suppliers</SelectItem>)}</SelectContent></Select></div>
        {v.count !== "0" && <div className="space-y-1"><Label htmlFor="pr-amount">For orders from, in KES<Req /></Label><Input id="pr-amount" type="number" min={0} value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} data-testid="input-price-amount" /></div>}</div>
      <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setV(null)}>Go back</Button><Button disabled={v.amount === "" || save.isPending} onClick={() => save.mutate()}>Save</Button></DialogFooter></DialogContent>}</Dialog></>;
}
