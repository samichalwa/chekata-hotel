import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { addDaysIso } from "@shared/bills";
import { RECEIPT_LABEL, type Returnable, type ReturnFull, type ReturnRow } from "@shared/returns";
import { day, Fact, HEAD, List, money, qty, SHEET, TITLE } from "@/components/inventory/card-parts";
import { errorText } from "@/components/inventory/item-form";

const R = "/api/purchasing/returns", G = "/api/purchasing/goods-receipts";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
/** Orders, stock, bills and credit notes all change together. */
export const refreshReturns = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(purchasing|inventory|finance|director|notifications)/.test(String(q.queryKey[0])) });
const Problem = ({ text }: { text: string }) => (text ? <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="text-return-problem">{text}</p> : null);
const Head = ({ title, sub }: { title: string; sub: string }) => <DialogHeader className={HEAD}><DialogTitle className={`${TITLE} leading-snug`}>{title}</DialogTitle><DialogDescription className="text-xs text-sidebar-foreground">{sub}</DialogDescription></DialogHeader>;

export const ReceiptStatus = ({ s }: { s: string }) => <Badge className="whitespace-nowrap" variant={s === "completed" ? "secondary" : s === "part" ? "default" : "outline"}>{RECEIPT_LABEL[s] ?? s}</Badge>;
/** What happens next on a return. */
function ReturnStatus({ r }: { r: ReturnRow }) {
  const [label, variant] = r.status === "cancelled" ? ["Cancelled", "outline"] as const
    : r.replace && r.waiting > 0 ? ["Awaiting replacement", "default"] as const
    : r.credit?.status === "awaiting" ? ["Awaiting credit note", "default"] as const
    : r.credit?.status === "open" ? ["Credited", "secondary"] as const
    : r.credit?.status === "refused" ? ["Not credited", "destructive"] as const
    : r.replace ? ["Replaced", "secondary"] as const : ["Returned", "secondary"] as const;
  return <Badge className="whitespace-nowrap" variant={variant}>{label}</Badge>;
}

export type ReceiptRef = { id: number; grnNumber: string; poNumber: string; supplierName: string };
/** Return some of a receipt to the supplier, or reverse one recorded by mistake. */
export function ReturnDialog({ receipt, mode, onClose }: { receipt: ReceiptRef | null; mode: "return" | "reverse"; onClose: () => void }) {
  return <Dialog open={!!receipt} onOpenChange={(v) => !v && onClose()}><DialogContent className={`${SHEET} sm:max-w-xl`} data-testid="dialog-return">{receipt && <ReturnBody key={`${receipt.id}${mode}`} g={receipt} mode={mode} onClose={onClose} />}</DialogContent></Dialog>;
}
function ReturnBody({ g, mode, onClose }: { g: ReceiptRef; mode: "return" | "reverse"; onClose: () => void }) {
  const { toast } = useToast();
  const { data: d, error } = useQuery<Returnable>({ queryKey: [`${G}/${g.id}/returnable`], staleTime: 0 });
  const [q, setQ] = useState<Record<number, string>>({}), [reason, setReason] = useState(""), [replace, setReplace] = useState<boolean | null>(null), [due, setDue] = useState(""), [problem, setProblem] = useState("");
  const back = mode === "return", date = due || addDaysIso(today(), d?.leadDays ?? 7);
  const lines = (d?.lines ?? []).filter((l) => l.received - l.returned > 0.0001), picked = lines.filter((l) => Number(q[l.id]) > 0), wrong = lines.some((l) => q[l.id] && !(Number(q[l.id]) >= 0 && Number(q[l.id]) <= l.most + 0.0001));
  const off = d?.lines.every((l) => l.direct) ? "The expense is reversed." : d?.lines.some((l) => l.direct) ? "Stock and expenses are corrected." : "The goods are off stock.";
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${G}/${g.id}/${mode}`, back ? { lines: picked.map((l) => ({ id: l.id, quantity: Number(q[l.id]) })), reason, replace, expectedDate: replace ? date : undefined } : { reason })).json() as Promise<ReturnFull>,
    onSuccess: (r) => {
      refreshReturns();
      toast(back ? { title: `${r.number} saved`, description: r.credit ? `Finance has been told to get a credit note of ${money(r.credit.expected)}.` : r.replace ? `${off} The order is open again for the replacement.` : off } : { title: `${g.grnNumber} reversed`, description: `${off} The order is open again.` });
      onClose();
    },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  return <>
    <Head title={back ? "Return to supplier" : `Reverse ${g.grnNumber}`} sub={`${g.supplierName} · ${back ? `${g.grnNumber} · ` : ""}${g.poNumber}`} />
    <div className="min-w-0 space-y-4 px-4 py-4 sm:px-6">
      {error ? <Problem text={errorText((error as Error).message)} /> : !d ? <p className="text-sm text-muted-foreground">Loading…</p> : d.cant ? <Problem text={d.cant} /> : back && !lines.length ? <p className="text-sm">Everything on this receipt has gone back.</p> : <>
        {back ? <>
          <ul className="max-h-60 divide-y divide-border overflow-y-auto rounded-md border border-border">{lines.map((l) => (
            <li key={l.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="block break-words font-medium">{l.name}</span><span className="block text-xs text-muted-foreground">Received {qty(l.received)}{l.returned > 0 ? `, returned ${qty(l.returned)}` : ""}. Up to {qty(l.most)} {l.unit}{!l.direct && l.most < l.received - l.returned ? " in the store" : ""}</span></span>
              <Input type="number" min={0} max={l.most} step="any" inputMode="decimal" disabled={l.most <= 0} className="h-9 w-24 shrink-0 text-right" aria-label={`Quantity of ${l.name} going back`} value={q[l.id] ?? ""} onChange={(e) => setQ({ ...q, [l.id]: e.target.value })} data-testid={`input-return-${l.id}`} />
            </li>))}</ul>
          <fieldset className="space-y-1"><legend className="text-sm font-medium">What the supplier will do</legend>
            <div className="grid grid-cols-2 gap-2">{([[true, "Replacement", "Send the goods again"], [false, "Credit", "Reduce what we owe"]] as const).map(([v, l, t]) => <button key={l} type="button" aria-pressed={replace === v} disabled={v && !!d.replaceCant} onClick={() => setReplace(v)} className={`rounded-md border px-3 py-2 text-left text-sm disabled:opacity-50 ${replace === v ? "border-primary bg-primary/10" : "border-border hover:bg-muted/50"}`} data-testid={`button-return-${v ? "replace" : "credit"}`}><span className="block font-medium">{l}</span><span className="block text-xs text-muted-foreground">{t}</span></button>)}</div>
            {d.replaceCant && <p className="text-xs text-muted-foreground">{d.replaceCant}</p>}
          </fieldset>
          {replace && <div className="space-y-1"><label className="text-sm font-medium" htmlFor="return-due">Replacement expected</label><Input id="return-due" type="date" min={today()} className="w-44" value={date} onChange={(e) => setDue(e.target.value)} data-testid="input-return-date" /></div>}
        </> : <p className="text-sm">Use this when the receipt was recorded by mistake. Stock and accounts are put back and the order opens again. If the goods are going back to the supplier, use <b>Return</b>.</p>}
        <div className="space-y-1"><label className="text-sm font-medium" htmlFor="return-reason">Reason<Req /></label><Textarea id="return-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-return-reason" /></div>
      </>}
      <Problem text={problem || (wrong ? "A quantity is more than can go back." : "")} />
      <div className="flex justify-end gap-2 border-t border-border/70 pt-4">
        <Button variant="outline" onClick={onClose}>Close</Button>
        {d && !d.cant && (!back || lines.length > 0) && <Button variant={back ? "default" : "destructive"} disabled={!reason.trim() || save.isPending || (back && (!picked.length || wrong || replace === null))} onClick={() => { setProblem(""); save.mutate(); }} data-testid="button-save-return">{save.isPending ? "Saving…" : back ? "Return goods" : "Reverse receipt"}</Button>}
      </div>
    </div>
  </>;
}

/** Shown while receiving: which goods are replacements, and that they come in at their first cost. */
export function ReplacementNote({ order }: { order: string }) {
  const { data = [] } = useQuery<ReturnRow[]>({ queryKey: [R], staleTime: 0 });
  const due = data.filter((r) => r.order === order && r.waiting > 0);
  return due.length ? <p className="rounded-md border border-amber-600/60 bg-amber-500/15 px-3 py-2 text-sm" data-testid="text-replacement-note">Replacement awaited: {due.map((r) => `${r.items} (${r.number})`).join(", ")}. It comes in first, at its original cost.</p> : null;
}

/** Goods sent back, newest first. */
export function ReturnsList() {
  const { data = [] } = useQuery<ReturnRow[]>({ queryKey: [R], staleTime: 0 });
  const [id, setId] = useState<number | null>(null), [find, setFind] = useState("");
  if (!data.length) return null;
  const rows = data.filter((r) => `${r.number} ${r.receipt} ${r.order} ${r.supplier} ${r.items}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <Card data-testid="card-returns">
      <Dialog open={!!id} onOpenChange={(v) => !v && setId(null)}><DialogContent className={`${SHEET} sm:max-w-2xl`} data-testid="dialog-return-note">{id && <NoteBody key={id} id={id} onClose={() => setId(null)} />}</DialogContent></Dialog>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-4"><h2 className="font-semibold">Returns to suppliers</h2>{data.length > 5 && <Input className="w-full sm:w-56" placeholder="Find a return" aria-label="Find a return" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
      {!rows.length ? <p className="p-6 text-center text-sm text-muted-foreground">No returns match.</p> : <div className="overflow-x-auto"><Table>
        <TableHeader><TableRow><TableHead>Return</TableHead><TableHead>Status</TableHead><TableHead>Supplier</TableHead><TableHead>Items</TableHead><TableHead>Date</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((r) => <TableRow key={r.id} data-testid={`row-return-${r.id}`}>
          <TableCell className="whitespace-nowrap font-mono">{r.number}<span className="block text-xs text-muted-foreground">{r.receipt}</span></TableCell><TableCell><ReturnStatus r={r} /></TableCell><TableCell>{r.supplier}</TableCell>
          <TableCell><span className="line-clamp-2 min-w-40">{r.items}</span></TableCell><TableCell className="whitespace-nowrap">{day(r.at)}</TableCell>
          <TableCell className="text-right"><Button size="sm" variant="outline" onClick={() => setId(r.id)} data-testid={`button-open-return-${r.id}`}>Open</Button></TableCell>
        </TableRow>)}</TableBody></Table></div>}
    </Card>
  );
}
function NoteBody({ id, onClose }: { id: number; onClose: () => void }) {
  const { toast } = useToast();
  const { data: r, error } = useQuery<ReturnFull>({ queryKey: [`${R}/${id}`], staleTime: 0 });
  const [ask, setAsk] = useState(false), [reason, setReason] = useState(""), [problem, setProblem] = useState("");
  const cancel = useMutation({
    mutationFn: () => apiRequest("POST", `${R}/${id}/cancel`, { reason }),
    onSuccess: () => { refreshReturns(); toast({ title: `${r!.number} cancelled`, description: r!.store ? "The goods are back in stock." : "The expense is back on." }); onClose(); },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  return <>
    <Head title={r ? `Return ${r.number}` : "Return"} sub={r ? `${r.supplier} · ${day(r.at)}` : "Loading…"} />
    <div className="min-w-0 space-y-4 px-4 py-4 sm:px-6">
      {error && <Problem text={errorText((error as Error).message)} />}
      {r && !ask && <>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
          <Fact label="Status"><ReturnStatus r={r} /></Fact><Fact label="Receipt">{r.receipt}</Fact><Fact label="Order">{r.order}</Fact>
          <Fact label="Store">{r.store || "None"}</Fact><Fact label="Returned by">{r.by}</Fact><Fact label="Credit note"><span className="block whitespace-normal">{r.credit ? `${r.credit.number}, ${money(r.credit.expected)}` : "None"}</span></Fact>
        </dl>
        <List rows={r.lines} empty="No items." cols={[["Item", (l) => l.name], ["Code", (l) => l.code], ["Returned", (l) => <b>{qty(l.quantity)} {l.unit}</b>, true], ...(r.replace ? [["Replaced", (l: ReturnFull["lines"][number]) => qty(l.replaced), true] as [string, (l: ReturnFull["lines"][number]) => React.ReactNode, boolean]] : []), ["Cost", (l) => money(l.cost * l.quantity), true]]} />
        <p className="break-words text-sm">Reason: {r.reason}</p>
        {r.cancelledAt && <p className="break-words text-sm">Cancelled by {r.cancelledBy}, {day(r.cancelledAt)}: {r.cancelReason}</p>}
      </>}
      {r && ask && <><p className="text-sm">{r.store ? `The goods go back into ${r.store}` : "The expense is charged again"}{r.credit ? ` and ${r.credit.number} is cancelled` : ""}.</p>
        <div className="space-y-1"><label className="text-sm font-medium" htmlFor="cancel-return-reason">Reason<Req /></label><Textarea id="cancel-return-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-cancel-return-reason" /></div></>}
      <Problem text={problem} />
      {r && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 pt-4">{ask ? <>
        <Button variant="outline" onClick={() => { setAsk(false); setProblem(""); }}>Back</Button>
        <Button variant="destructive" disabled={!reason.trim() || cancel.isPending} onClick={() => cancel.mutate()} data-testid="button-confirm-cancel-return">{cancel.isPending ? "Cancelling…" : "Cancel return"}</Button>
      </> : <>
        {r.status === "posted" && r.cant && <p className="mr-auto text-xs text-muted-foreground">{r.cant}</p>}
        <Button variant="outline" asChild><a href={`${R}/${id}/pdf`} target="_blank" rel="noopener noreferrer" data-testid="button-print-return"><Printer className="mr-1 h-4 w-4" /> Print</a></Button>
        {r.status === "posted" && !r.cant && <Button variant="outline" onClick={() => { setProblem(""); setAsk(true); }} data-testid="button-cancel-return">Cancel return</Button>}
      </>}</div>}
    </div>
  </>;
}
