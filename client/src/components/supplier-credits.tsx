import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate } from "@/lib/format";
import { apiRequest } from "@/lib/queryClient";
import { creditLabel, type Credit } from "@shared/returns";
import type { BankAccount } from "@shared/schema";
import { refreshPayables } from "@/components/supplier-bills";

export const CREDITS = "/api/finance/supplier-credits";
const kes = (v: number) => `KES ${v.toLocaleString("en-KE", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
const box = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const Status = ({ c }: { c: Credit }) => <Badge className="shrink-0 whitespace-nowrap" variant={c.status === "awaiting" ? "default" : c.status === "refused" ? "destructive" : c.left >= 0.01 ? "secondary" : "outline"}>{creditLabel(c)}</Badge>;

export function CreditNotes() {
  const { data = [], isLoading, error } = useQuery<Credit[]>({ queryKey: [CREDITS], refetchOnMount: "always" }), [id, setId] = useState<number | null>(null), [q, setQ] = useState("");
  const rows = data.filter((c) => `${c.number} ${c.noteNumber ?? ""} ${c.supplier} ${c.from} ${c.order} ${c.items}`.toLowerCase().includes(q.trim().toLowerCase())), one = data.find((c) => c.id === id);
  return <Card data-testid="card-credits">
    {data.length > 5 && <div className="border-b border-card-border p-3"><Input className="h-9 w-full sm:w-64" placeholder="Supplier, credit or return number" aria-label="Search credit notes" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
    {error ? <p className="p-6 text-sm text-destructive">{errText(error)}</p> : isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading credit notes…</p> : !rows.length ? <p className="p-8 text-center text-sm text-muted-foreground">{data.length ? "No credit notes match." : "No credit notes. One is created when goods already billed go back to the supplier."}</p>
      : <ul className="divide-y divide-card-border">{rows.map((c) => <li key={c.id}><button type="button" onClick={() => setId(c.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50" data-testid={`row-credit-${c.id}`}>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{c.supplier}</span><span className="block truncate text-xs text-muted-foreground">{c.number} · {c.from} · {c.items}</span></span>
        <span className="shrink-0 text-right"><span className="block font-semibold tabular-nums">{kes(c.status === "open" ? (c.left >= 0.01 ? c.left : c.amount) : c.expected)}</span><Status c={c} /></span></button></li>)}</ul>}
    {one && <CreditDialog key={one.id} c={one} onClose={() => setId(null)} />}
  </Card>;
}

type Bill = { id: number; supplierId: number; invoiceNumber: string; dueDate: string; toPay: number; payableAccountId: number };
type Step = "record" | "refuse" | "use" | "refund";
function CreditDialog({ c, onClose }: { c: Credit; onClose: () => void }) {
  const { toast } = useToast();
  const [step, setStep] = useState<Step | null>(null), [f, setF] = useState({ number: "", date: today(), amount: "", reason: "", billId: "", bankAccountId: "", reference: "" });
  const { data: bills } = useQuery<{ rows: Bill[] }>({ queryKey: [`/api/finance/supplier-bills?view=open&q=${encodeURIComponent(c.supplier)}`], enabled: step === "use", refetchOnMount: "always" });
  const { data: banks = [] } = useQuery<BankAccount[]>({ queryKey: ["/api/finance/bank-accounts"], enabled: step === "refund" });
  const owed = (bills?.rows ?? []).filter((b) => b.supplierId === c.supplierId && b.payableAccountId === c.payableAccountId && b.toPay >= 0.01), live = banks.filter((b) => b.active);
  const bill = owed.find((b) => String(b.id) === f.billId) ?? owed[0], bank = f.bankAccountId || String(live[0]?.id ?? ""), most = step === "use" ? Math.min(c.left, bill?.toPay ?? 0) : step === "refund" ? c.left : c.expected, amount = f.amount === "" ? most : Number(f.amount);
  const act = useMutation({
    mutationFn: (p: { path: string; body: object; done: string }) => apiRequest("POST", `${CREDITS}/${c.id}/${p.path}`, p.body),
    onSuccess: (_r, p) => { refreshPayables(); setStep(null); toast({ title: `${c.number} ${p.done}` }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const go = (s: Step) => { setF({ ...f, amount: "", number: c.noteNumber ?? "", date: c.noteDate && s === "record" ? c.noteDate : today() }); setStep(s); };
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const send = () => act.mutate(step === "record" ? { path: "record", body: { number: f.number, date: f.date, amount }, done: "recorded" } : step === "refuse" ? { path: "refuse", body: { reason: f.reason }, done: "marked as not credited" }
    : step === "use" ? { path: "use", body: { billId: bill?.id, amount }, done: `used on invoice ${bill?.invoiceNumber}` } : { path: "refund", body: { bankAccountId: Number(bank), date: f.date, amount, reference: f.reference }, done: "refund recorded" });
  const ok = step === "refuse" ? !!f.reason.trim() : amount > 0 && amount <= most + 0.001 && (step === "record" ? !!f.number.trim() && !!f.date : step === "use" ? !!bill : !!bank && !!f.date);
  const field = (id: keyof typeof f, label: string, props: object = {}) => <div className="min-w-0 space-y-1"><Label htmlFor={`cr-${id}`}>{label}{id !== "reference" && <Req />}</Label><Input id={`cr-${id}`} className="h-9" value={id === "amount" ? (f.amount === "" ? String(most) : f.amount) : f[id]} onChange={set(id)} data-testid={`input-credit-${id}`} {...props} /></div>;
  const facts: [string, string][] = [["From", c.from], ["Order", c.order], ["Expected", kes(c.expected)], ...(c.noteNumber ? [["Credit note", c.noteNumber], ["Dated", formatDate(c.noteDate!)], ["Credited", kes(c.amount)], ["Left to use", kes(c.left)]] as [string, string][] : [])];
  return (
    <Dialog open onOpenChange={onClose}><DialogContent className="max-w-xl" data-testid="dialog-credit">
      <DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2 pr-6 text-left"><span className="min-w-0 break-words">{c.supplier}</span><Status c={c} /></DialogTitle><DialogDescription className="text-left">{c.number}, {c.items}</DialogDescription></DialogHeader>
      {!step && <>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-words font-medium tabular-nums">{v}</dd></div>)}</dl>
        {c.reason && <p className="break-words text-sm">{c.reason}</p>}
        {c.uses.length > 0 && <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-md border border-border">{c.uses.map((u) => <li key={u.id} className="flex items-center gap-3 px-3 py-2 text-sm"><span className="min-w-0 flex-1"><span className="block break-words font-medium">{u.kind === "bill" ? `Used on ${u.bill}` : "Refund received"}</span><span className="block break-words text-xs text-muted-foreground">{[formatDate(u.date), u.reference, u.by].filter(Boolean).join(" · ")}</span></span><span className="tabular-nums">{kes(u.amount)}</span><Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ path: `uses/${u.id}/undo`, body: {}, done: "undone" })} data-testid={`button-undo-${u.id}`}>Undo</Button></li>)}</ul>}
        <div className="flex flex-wrap justify-end gap-2">
          {c.uses.length === 0 && c.status !== "refused" && <Button size="sm" variant="ghost" onClick={() => go("refuse")} data-testid="button-credit-refuse">Not credited</Button>}
          {c.uses.length === 0 && c.expected >= 0.01 && <Button size="sm" variant={c.status === "awaiting" ? "default" : "outline"} onClick={() => go("record")} data-testid="button-credit-record">{c.status === "open" ? "Change credit note" : "Record credit note"}</Button>}
          {c.left >= 0.01 && <><Button size="sm" variant="outline" onClick={() => go("refund")} data-testid="button-credit-refund">Refund received</Button><Button size="sm" onClick={() => go("use")} data-testid="button-credit-use">Use on a bill</Button></>}
        </div></>}
      {step && <>
        {step === "record" ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{field("number", "Credit note number")}{field("date", "Date", { type: "date", max: today() })}{field("amount", "Amount", { type: "number", min: 0, max: most, step: "0.01" })}</div>
          : step === "refuse" ? <div className="space-y-1"><p className="text-sm">Use this if the supplier won't give a credit note. {kes(c.expected)} is owed again and goes to purchase price differences.</p><Label htmlFor="cr-reason">Reason<Req /></Label><Textarea id="cr-reason" rows={2} value={f.reason} onChange={set("reason")} data-testid="input-credit-reason" /></div>
          : step === "use" ? (!bills ? <p className="text-sm text-muted-foreground">Loading…</p> : !owed.length ? <p className="text-sm">No approved bill from {c.supplier} is left to pay. The credit stays here for the next one.</p>
            : <div className="grid gap-3 sm:grid-cols-[2fr_1fr]"><div className="min-w-0 space-y-1"><Label htmlFor="cr-bill">Bill<Req /></Label><select id="cr-bill" className={box} value={String(bill?.id ?? "")} onChange={(e) => setF({ ...f, billId: e.target.value, amount: "" })} data-testid="select-credit-bill">{owed.map((b) => <option key={b.id} value={b.id}>Invoice {b.invoiceNumber}, {kes(b.toPay)} left</option>)}</select></div>{field("amount", "Amount", { type: "number", min: 0, max: most, step: "0.01" })}</div>)
          : <div className="grid grid-cols-2 gap-3"><div className="min-w-0 space-y-1"><Label htmlFor="cr-bank">Paid into<Req /></Label><select id="cr-bank" className={box} value={bank} onChange={set("bankAccountId")} data-testid="select-credit-bank">{!live.length && <option value="">No account set up</option>}{live.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>{field("amount", "Amount", { type: "number", min: 0, max: most, step: "0.01" })}{field("date", "Date", { type: "date", max: today() })}{field("reference", "Reference")}</div>}
        {step !== "refuse" && f.amount !== "" && !(amount > 0 && amount <= most + 0.001) && <p role="alert" className="text-sm text-destructive">Enter an amount up to {kes(most)}.</p>}
        <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setStep(null)}>Back</Button><Button size="sm" variant={step === "refuse" ? "destructive" : "default"} disabled={!ok || act.isPending} onClick={send} data-testid="button-credit-save">{act.isPending ? "Saving…" : step === "record" ? "Save credit note" : step === "refuse" ? "Not credited" : step === "use" ? "Use credit" : "Save refund"}</Button></div></>}
    </DialogContent></Dialog>
  );
}

/** Credit from this supplier that can come off the bill before it is paid. */
export function CreditOffer({ supplierId, bill, onUsed }: { supplierId: number; bill?: Bill; onUsed: () => void }) {
  const { toast } = useToast();
  const { data = [] } = useQuery<Credit[]>({ queryKey: [`${CREDITS}?supplier=${supplierId}`], refetchOnMount: "always" });
  const c = data.find((x) => x.left >= 0.01 && x.payableAccountId === bill?.payableAccountId), amount = c && bill ? Math.min(c.left, bill.toPay) : 0;
  const use = useMutation({
    mutationFn: () => apiRequest("POST", `${CREDITS}/${c!.id}/use`, { billId: bill!.id, amount }),
    onSuccess: () => { refreshPayables(); onUsed(); toast({ title: `${kes(amount)} taken off invoice ${bill!.invoiceNumber}` }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  if (!c || !bill) return null;
  return <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-600/60 bg-amber-500/15 px-3 py-2 text-sm" data-testid="banner-credit-offer"><span className="min-w-0 flex-1 basis-48">Credit note {c.noteNumber} has {kes(c.left)} to use.</span><Button size="sm" variant="outline" disabled={use.isPending} onClick={() => use.mutate()} data-testid="button-use-credit">Use {kes(amount)} on invoice {bill.invoiceNumber}</Button></div>;
}
