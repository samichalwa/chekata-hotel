import { Req } from "@/components/required";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Clock, FileText, Paperclip, Plus, Settings, Trash2, Wallet } from "lucide-react";
import { StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCurrentUser, may } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate } from "@/lib/format";
import { apiRequest, authedFetch, queryClient } from "@/lib/queryClient";
import { BILL_FILE_MAX, addDaysIso, billStatus, matchBill, termDays, type BillLineInput, type BillSettings, type PoLine } from "@shared/bills";
import type { BankAccount } from "@shared/schema";
import { CreditNotes, CreditOffer } from "@/components/supplier-credits";

const API = "/api/finance/supplier-bills", PV = "/api/finance/payment-vouchers";
type Bill = { id: number; number: string; supplierId: number; supplier: string; poId: number | null; poNumber: string | null; invoiceNumber: string; invoiceDate: string; dueDate: string; includesVat: boolean; vat: number; claimVat: boolean; total: number; status: string; reasons: string[]; matchNotes: string[];
  requestedBy: string; reviewedBy: string | null; approvedBy: string | null; rejectedReason: string | null; cancelReason: string | null; notes: string | null; file: string | null; payableAccountId: number; paid: number; credited: number; pending: number; balance: number; toPay: number; daysLate: number };
type Line = BillLineInput & { id: number; amount: number; account: string | null; order: { ordered: number; received: number; billed: number; price: number; unit: string | null } | null };
type Full = Bill & { journal: string | null; mayDecide: boolean; lines: Line[]; payments: { id: number; number: string; date: string; status: string; reference: string | null; amount: number }[]; credits: { id: number; number: string; note: string | null; date: string; amount: number }[] };
type Summary = { credits: number; creditsValue: number; toUse: number; owed: number; openCount: number; overdue: number; overdueCount: number; held: number };
type Options = { suppliers: { id: number; name: string; paymentTerms: string | null; expenseAccountId: number | null }[]; accounts: { id: number; code: string; name: string }[]; orders: { id: number; number: string; supplierId: number; supplier: string; total: number }[]; settings: BillSettings };
type Order = { id: number; number: string; supplier: string; terms: string | null; account: string | null; lines: (PoLine & { account: string | null })[] };
type Choice = { id: number; code: string; name: string; type: string; on: boolean };

const num = (v: number) => v.toLocaleString("en-KE", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
const kes = (v: number) => `KES ${num(v)}`;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
const box = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
export const PAY_METHODS: Record<string, string> = { bank_transfer: "Bank transfer", mpesa: "M-Pesa", cheque: "Cheque", cash: "Cash", card: "Card" };
/** Bills, vouchers, approvals and the dashboard all change together. */
export const refreshPayables = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(finance|director|notifications|purchasing\/(orders|goods-receipts|returns|suppliers))/.test(String(q.queryKey[0])) });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

function StatusBadge({ b }: { b: Bill }) {
  const s = billStatus(b);
  return <Badge className="shrink-0 whitespace-nowrap" variant={b.daysLate > 0 || b.status === "rejected" ? "destructive" : s === "Paid" ? "default" : b.status === "cancelled" ? "outline" : "secondary"}>{b.daysLate > 0 ? `Overdue ${plural(b.daysLate, "day")}` : s}</Badge>;
}

const VIEWS = { open: "To pay", overdue: "Overdue", held: "Held", paid: "Paid", all: "All" };
type View = keyof typeof VIEWS;

export function SupplierBillsTab() {
  const { data: user } = useCurrentUser();
  const [screen, setScreen] = useState<"bills" | "owed" | "unbilled" | "credits">("bills");
  const [view, setView] = useState<View>("open"), [typed, setTyped] = useState(""), [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null), [form, setForm] = useState<{ bill?: Full; poId?: number } | null>(null), [pay, setPay] = useState<{ supplierId: number; supplier: string; billId?: number } | null>(null), [setup, setSetup] = useState(false);
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(t); }, [typed]);
  const { data, isLoading, error } = useQuery<{ rows: Bill[]; summary: Summary }>({ queryKey: [`${API}?view=${view}&q=${encodeURIComponent(q)}`], refetchOnMount: "always", placeholderData: (p) => p });
  const s = data?.summary, rows = data?.rows ?? [];
  const show = (v: View) => { setScreen("bills"); setView(v); setTyped(""); };
  return (
    <div className="space-y-4">
      {s && s.overdueCount + s.held > 0 && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm" data-testid="banner-bills">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1 basis-40 font-medium">{[s.overdueCount && `${plural(s.overdueCount, "bill")} overdue, ${kes(s.overdue)}`, s.held && `${plural(s.held, "bill")} held`].filter(Boolean).join(". ")}.</span>
          {s.overdueCount > 0 && <Button size="sm" variant="destructive" onClick={() => show("overdue")} data-testid="button-show-overdue-bills">Show overdue</Button>}
          {s.held > 0 && <Button size="sm" variant="outline" onClick={() => show("held")} data-testid="button-show-held-bills">Show held</Button>}
        </div>)}
      {s && s.credits > 0 && screen !== "credits" && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-600/60 bg-amber-500/15 px-4 py-3 text-sm" data-testid="banner-credits">
          <span className="min-w-0 flex-1 basis-40 font-medium">{plural(s.credits, "credit note")} to get from suppliers, {kes(s.creditsValue)}.</span>
          <Button size="sm" variant="outline" onClick={() => setScreen("credits")} data-testid="button-show-credits">Show credit notes</Button>
        </div>)}
      <div className="grid grid-cols-2 gap-3 sm:max-w-2xl sm:gap-4">
        <StatCard label="Owed to suppliers" value={s ? kes(s.owed) : "—"} hint={s ? plural(s.openCount, "bill") : undefined} icon={Wallet} accent="warning" testId="stat-bills-owed" />
        <StatCard label="Overdue" value={s ? kes(s.overdue) : "—"} hint={s ? plural(s.overdueCount, "bill") : undefined} icon={Clock} accent="warning" testId="stat-bills-overdue" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {([["bills", "Bills"], ["owed", "Owed by supplier"], ["unbilled", "Received, not billed"], ["credits", "Credit notes"]] as const).map(([k, l]) => <Button key={k} size="sm" variant={screen === k ? "default" : "outline"} aria-pressed={screen === k} onClick={() => setScreen(k)} data-testid={`button-screen-${k}`}>{l}</Button>)}
        <div className="flex gap-2 sm:ml-auto">
          {may(user, "SYS019") && <Button size="sm" variant="outline" onClick={() => setSetup(true)} data-testid="button-bill-settings"><Settings className="mr-1 h-4 w-4" />Bill settings</Button>}
          <Button size="sm" onClick={() => setForm({})} data-testid="button-record-bill"><Plus className="mr-1 h-4 w-4" />Record bill</Button>
        </div>
      </div>
      {screen === "owed" ? <Owed onPay={(supplierId, supplier) => setPay({ supplierId, supplier })} /> : screen === "unbilled" ? <Unbilled onBill={(poId) => setForm({ poId })} /> : screen === "credits" ? <CreditNotes /> : (
        <Card>
          <div className="flex flex-wrap items-center gap-2 border-b border-card-border p-3">
            <Input className="h-9 w-full sm:w-64" placeholder="Supplier, invoice, bill or PO number" aria-label="Search bills" value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="input-bill-search" />
            <div className="flex flex-wrap gap-1">{(Object.keys(VIEWS) as View[]).map((v) => <Button key={v} size="sm" variant={view === v ? "secondary" : "ghost"} aria-pressed={view === v} onClick={() => setView(v)} data-testid={`filter-bills-${v}`}>{VIEWS[v]}</Button>)}</div>
          </div>
          {error ? <p className="p-6 text-sm text-destructive">{errText(error)}</p> : isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading bills…</p> : !rows.length ? <p className="p-8 text-center text-sm text-muted-foreground">{q ? "No bills match." : view === "open" ? "Nothing to pay." : "No bills here."}</p> : (
            <ul className="divide-y divide-card-border">
              {rows.map((b) => (
                <li key={b.id}><button type="button" onClick={() => setOpen(b.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50" data-testid={`row-bill-${b.id}`}>
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{b.supplier}</span><span className="block truncate text-xs text-muted-foreground">Invoice {b.invoiceNumber} · due {formatDate(b.dueDate)}{b.poNumber ? ` · ${b.poNumber}` : ""}</span></span>
                  <span className="shrink-0 text-right"><span className="block font-semibold tabular-nums">{kes(b.status === "approved" && b.balance >= 0.01 ? b.balance : b.total)}</span><StatusBadge b={b} /></span>
                </button></li>))}
            </ul>)}
          {rows.length === 200 && <p className="border-t border-card-border p-3 text-center text-xs text-muted-foreground">First 200 shown. Search to find others.</p>}
        </Card>)}
      {open !== null && <BillDialog id={open} onClose={() => setOpen(null)} onEdit={(bill) => { setOpen(null); setForm({ bill }); }} onPay={(b) => { setOpen(null); setPay({ supplierId: b.supplierId, supplier: b.supplier, billId: b.id }); }} />}
      {form && <BillForm start={form} onClose={() => setForm(null)} onSaved={(b) => { setForm(null); setOpen(b.id); }} />}
      {pay && <PayDialog {...pay} onClose={() => setPay(null)} />}
      {setup && <SettingsDialog onClose={() => setSetup(false)} />}
    </div>
  );
}

// ---------- one bill ----------
function BillDialog({ id, onClose, onEdit, onPay }: { id: number; onClose: () => void; onEdit: (b: Full) => void; onPay: (b: Full) => void }) {
  const { toast } = useToast();
  const { data: b, error } = useQuery<Full>({ queryKey: [`${API}/${id}`], refetchOnMount: "always" });
  const [part, setPart] = useState<"summary" | "match" | "payments">("summary"), [ask, setAsk] = useState<"reject" | "cancel" | null>(null), [reason, setReason] = useState("");
  const act = useMutation({
    mutationFn: async (a: string) => apiRequest("POST", `${API}/${id}/${a}`, { reason }),
    onSuccess: (_r, a) => { refreshPayables(); setAsk(null); setReason(""); toast({ title: `${b?.number} ${{ review: "reviewed", approve: "approved", reject: "rejected", cancel: "cancelled" }[a]}` }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const copy = async () => {
    try { const url = URL.createObjectURL(await (await authedFetch(`${API}/${id}/file`)).blob()); const a = document.createElement("a"); a.href = url; a.download = b!.file!; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000); }
    catch (e) { toast({ title: "Couldn't open the copy", description: errText(e), variant: "destructive" }); }
  };
  if (!b) return <Dialog open onOpenChange={onClose}><DialogContent><DialogHeader><DialogTitle>Supplier bill</DialogTitle></DialogHeader><p className="text-sm text-muted-foreground">{error ? errText(error) : "Loading…"}</p></DialogContent></Dialog>;
  const facts: [string, string][] = [["Invoice", b.invoiceNumber], ["Invoice date", formatDate(b.invoiceDate)], ["Due", formatDate(b.dueDate)], ["Order", b.poNumber ?? "None"], ["Total", kes(b.total)], ["VAT", b.vat ? `${kes(b.vat)}${b.claimVat ? ", claimed" : ""}` : "None"], ["Paid", kes(b.paid)], ...(b.credited > 0 ? [["Credit used", kes(b.credited)] as [string, string]] : []), ["Left to pay", kes(b.status === "approved" ? b.balance : b.total)]];
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-2xl" data-testid="dialog-bill">
        <DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2 pr-6 text-left"><span className="min-w-0 break-words">{b.supplier}</span><StatusBadge b={b} /></DialogTitle><DialogDescription className="text-left">{b.number}, recorded by {b.requestedBy}</DialogDescription></DialogHeader>
        {b.reasons.length > 0 && !["approved", "cancelled", "rejected"].includes(b.status) && <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm" data-testid="text-bill-held"><p className="font-medium">{b.status === "waiting_goods" ? "Held until the quantity matches" : "Needs approval"}</p>{b.reasons.map((r) => <p key={r}>{r}</p>)}</div>}
        {b.rejectedReason && <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">Rejected: {b.rejectedReason}</p>}
        {b.cancelReason && <p className="rounded-md bg-muted px-3 py-2 text-sm">Cancelled: {b.cancelReason}</p>}
        <div className="flex flex-wrap gap-1">{([["summary", "Summary"], ["match", b.poId ? "Order match" : "Lines"], ["payments", "Payments"]] as const).map(([k, l]) => <Button key={k} size="sm" variant={part === k ? "secondary" : "ghost"} aria-pressed={part === k} onClick={() => setPart(k)} data-testid={`button-bill-${k}`}>{l}</Button>)}</div>
        {part === "summary" && <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="break-words font-medium tabular-nums">{v}</dd></div>)}</dl>
          <p className="text-xs text-muted-foreground">{[b.reviewedBy && `Reviewed by ${b.reviewedBy}`, b.approvedBy && (b.approvedBy === "Matched to order" ? "Approved automatically: matched to the order" : `Approved by ${b.approvedBy}`), b.journal && `Journal ${b.journal}`, b.pending > 0 && `${kes(b.pending)} on a voucher`].filter(Boolean).join(" · ")}</p>
          {b.notes && <p className="text-sm">{b.notes}</p>}
        </>}
        {part === "match" && <ul className="divide-y divide-border rounded-md border border-border">{b.lines.map((l) => (
          <li key={l.id} className="px-3 py-2 text-sm">
            <div className="flex justify-between gap-3"><span className="min-w-0 break-words font-medium">{l.description}</span><span className="shrink-0 tabular-nums">{kes(l.amount)}</span></div>
            {l.order ? <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-5">{([["Ordered", num(l.order.ordered)], ["Received", num(l.order.received)], ["On this bill", num(l.quantity)], ["On other bills", num(l.order.billed)], ["Price, order / bill", `${num(l.order.price)} / ${num(l.unitPrice)}`]] as const).map(([k, v]) => <div key={k}><dt className="text-muted-foreground">{k}</dt><dd className="tabular-nums">{v}</dd></div>)}{l.account && <div className="col-span-full"><dt className="inline text-muted-foreground">Account </dt><dd className="inline">{l.account}</dd></div>}</dl>
              : <p className="text-xs text-muted-foreground">{num(l.quantity)} × {num(l.unitPrice)}{l.account ? ` · ${l.account}` : ""}</p>}
          </li>))}{b.matchNotes.map((m) => <li key={m} className="px-3 py-2 text-xs text-muted-foreground">{m}</li>)}</ul>}
        {part === "payments" && (b.payments.length + b.credits.length ? <ul className="divide-y divide-border rounded-md border border-border">{b.credits.map((c) => <li key={`c${c.id}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm"><span className="min-w-0"><span className="block font-medium">Credit note {c.note}</span><span className="block text-xs text-muted-foreground">{formatDate(c.date)} · {c.number}</span></span><span className="shrink-0 tabular-nums">{kes(c.amount)}</span></li>)}{b.payments.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm"><span className="min-w-0"><span className="block font-medium">{p.number}</span><span className="block break-words text-xs text-muted-foreground">{formatDate(p.date)} · {p.status.replace(/_/g, " ")}{p.reference ? ` · ${p.reference}` : ""}</span></span><span className="shrink-0 tabular-nums">{kes(p.amount)}</span></li>)}</ul> : <p className="text-sm text-muted-foreground">No payments yet.</p>)}
        {ask && <div className="space-y-2 rounded-md border border-border p-3"><Label htmlFor="bill-reason">Reason<Req /></Label><Textarea id="bill-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-bill-reason" />
          <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setAsk(null)}>Back</Button><Button size="sm" variant="destructive" disabled={!reason.trim() || act.isPending} onClick={() => act.mutate(ask)} data-testid="button-confirm-bill-reason">{ask === "reject" ? "Reject bill" : "Cancel bill"}</Button></div></div>}
        {!ask && <div className="flex flex-wrap justify-end gap-2">
          {b.file && <Button size="sm" variant="outline" className="mr-auto" onClick={copy} data-testid="button-bill-copy"><Paperclip className="mr-1 h-4 w-4" />Invoice copy</Button>}
          {b.status !== "cancelled" && b.paid + b.pending + b.credited < 0.01 && <Button size="sm" variant="ghost" onClick={() => setAsk("cancel")} data-testid="button-cancel-bill">Cancel bill</Button>}
          {b.status !== "cancelled" && b.status !== "approved" && <Button size="sm" variant="outline" onClick={() => onEdit(b)} data-testid="button-edit-bill">Edit</Button>}
          {b.mayDecide && <Button size="sm" variant="outline" onClick={() => setAsk("reject")} data-testid="button-reject-bill">Reject</Button>}
          {b.mayDecide && <Button size="sm" disabled={act.isPending} onClick={() => act.mutate(b.status === "pending_review" ? "review" : "approve")} data-testid="button-approve-bill">{b.status === "pending_review" ? "Mark reviewed" : "Approve"}</Button>}
          {b.toPay >= 0.01 && <Button size="sm" onClick={() => onPay(b)} data-testid="button-pay-bill"><Wallet className="mr-1 h-4 w-4" />Pay</Button>}
        </div>}
      </DialogContent>
    </Dialog>
  );
}

// ---------- recording ----------
type FormLine = { poLineId: number | null; accountId: string; description: string; quantity: string; unitPrice: string; vatable: boolean };
type Copy = { filename: string; dataBase64: string };
const blankLine = (): FormLine => ({ poLineId: null, accountId: "", description: "", quantity: "1", unitPrice: "", vatable: true });
const toUrl = (f: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error("The file couldn't be read.")); r.readAsDataURL(f); });
/** Phone photos are several MB, so they are made smaller before sending. */
async function readCopy(f: File): Promise<Copy> {
  if (/^image\//.test(f.type) && f.size > 300 * 1024) {
    const bmp = await createImageBitmap(f).catch(() => { throw new Error("This photo can't be opened. Use a JPG, PNG or PDF."); });
    for (const [side, quality] of [[2000, 0.8], [1600, 0.7], [1200, 0.6]]) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", quality));
      if (blob && blob.size <= BILL_FILE_MAX) return { filename: `${f.name.replace(/\.\w+$/, "")}.jpg`, dataBase64: await toUrl(blob) };
    }
  }
  if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) throw new Error("Attach a PDF, JPG or PNG.");
  if (f.size > BILL_FILE_MAX) throw new Error("The invoice copy is over 700 KB. Attach a smaller scan or a photo.");
  return { filename: f.name, dataBase64: await toUrl(f) };
}

function BillForm({ start, onClose, onSaved }: { start: { bill?: Full; poId?: number }; onClose: () => void; onSaved: (b: Bill) => void }) {
  const { toast } = useToast(), old = start.bill;
  const { data: o, error } = useQuery<Options>({ queryKey: [`${API}/options`], refetchOnMount: "always" });
  const [poId, setPoId] = useState(old ? (old.poId ? String(old.poId) : "none") : start.poId ? String(start.poId) : "");
  const [supplierId, setSupplierId] = useState(old && !old.poId ? String(old.supplierId) : "");
  const [f, setF] = useState({ invoiceNumber: old?.invoiceNumber ?? "", invoiceDate: old?.invoiceDate ?? today(), dueDate: old?.dueDate ?? "", total: old ? String(old.total) : "", vat: old?.vat ? String(old.vat) : "", includesVat: old?.includesVat ?? true, claimVat: old?.claimVat ?? false, notes: old?.notes ?? "" });
  const [lines, setLines] = useState<FormLine[]>(old?.lines.map((l) => ({ poLineId: l.poLineId, accountId: String(l.accountId ?? ""), description: l.description, quantity: String(l.quantity), unitPrice: String(l.unitPrice), vatable: l.vatable })) ?? [blankLine()]);
  const [file, setFile] = useState<Copy | null>(null), [dueTouched, setDueTouched] = useState(!!old), [filled, setFilled] = useState(old?.poId ? old.poId : 0), [claimSet, setClaimSet] = useState(!!old);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p })), line = (i: number, p: Partial<FormLine>) => setLines((x) => x.map((l, k) => (k === i ? { ...l, ...p } : l)));
  const order = useQuery<Order>({ queryKey: [`${API}/orders/${poId}${old ? `?bill=${old.id}` : ""}`], enabled: Number(poId) > 0, refetchOnMount: "always" }), po = Number(poId) > 0 ? order.data : undefined;
  // Fresh figures only: a cached order could offer goods that have since been billed.
  useEffect(() => {
    if (!po || order.isFetching || filled === po.id) return;
    setFilled(po.id);
    const left = po.lines.map((l) => ({ l, q: Math.round(Math.max(0, l.received - l.billed) * 1000) / 1000 })), any = left.some((x) => x.q > 0);
    setLines(left.filter((x) => (any ? x.q > 0 : x.l.ordered > x.l.billed)).map(({ l, q }) => ({ ...blankLine(), poLineId: l.id, description: l.description, quantity: String(any ? q : Math.round((l.ordered - l.billed) * 1000) / 1000), unitPrice: String(l.price) })));
  }, [po, order.isFetching, filled]);
  const terms = po ? po.terms : o?.suppliers.find((s) => String(s.id) === supplierId)?.paymentTerms;
  useEffect(() => { if (!dueTouched && (po || supplierId) && f.invoiceDate) set({ dueDate: addDaysIso(f.invoiceDate, termDays(terms)) }); }, [terms, po, supplierId, f.invoiceDate, dueTouched]);
  useEffect(() => { if (o && !claimSet) { setClaimSet(true); set({ claimVat: o.settings.claimVat }); } }, [o, claimSet]);
  const input: BillLineInput[] = useMemo(() => lines.map((l) => ({ poLineId: l.poLineId, accountId: Number(l.accountId) || null, description: l.description, quantity: Number(l.quantity) || 0, unitPrice: Number(l.unitPrice) || 0, vatable: l.vatable })), [lines]);
  const needAccount = !po?.account && lines.some((l) => !l.poLineId && !o?.accounts.some((a) => String(a.id) === l.accountId));
  const total = Number(f.total) || 0, vat = Number(f.vat) || 0, typedAll = input.length > 0 && input.every((l) => l.quantity > 0 && l.unitPrice > 0);
  const m = o && typedAll ? matchBill({ lines: input, vat, includesVat: f.includesVat, total }, po?.lines ?? null, o.settings) : null;
  const save = useMutation({
    mutationFn: async () => (await (await apiRequest(old ? "PUT" : "POST", old ? `${API}/${old.id}` : API, { ...f, total, vat, poId: Number(poId) || null, supplierId: Number(supplierId) || null, lines: input, file })).json()) as Bill,
    onSuccess: (b) => { refreshPayables(); toast({ title: `${b.number}: ${billStatus(b).toLowerCase()}` }); onSaved(b); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const chosen = Number(poId) > 0 ? !!po && filled === po.id : poId === "none" && !!supplierId;
  const missing = po?.lines.filter((l) => !lines.some((x) => x.poLineId === l.id)) ?? [];
  const pickOrder = (v: string) => { setPoId(v); setFilled(0); if (v === "none") setLines([{ ...blankLine(), accountId: usual(supplierId) }]); };
  // The supplier's usual account fills the lines not charged yet, or still on the last supplier's usual account.
  const usual = (id: string) => { const a = o?.suppliers.find((x) => String(x.id) === id)?.expenseAccountId; return a && o?.accounts.some((x) => x.id === a) ? String(a) : ""; };
  const pickSupplier = (v: string) => { const was = usual(supplierId); setSupplierId(v); setLines((x) => x.map((l) => (!l.accountId || l.accountId === was ? { ...l, accountId: usual(v) } : l))); };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-3xl" onInteractOutside={(e) => e.preventDefault()} data-testid="dialog-bill-form">
        <DialogHeader><DialogTitle className="text-left">{old ? `Edit ${old.number}` : "Record bill"}</DialogTitle><DialogDescription className="text-left">Enter the supplier's invoice as printed.</DialogDescription></DialogHeader>
        {error ? <p className="text-sm text-destructive">{errText(error)}</p> : !o ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1"><Label htmlFor="b-po">Purchase order<Req /></Label><select id="b-po" className={box} value={poId} onChange={(e) => pickOrder(e.target.value)} data-testid="select-bill-order"><option value="" disabled>Choose the order</option><option value="none">No purchase order</option>
              {old?.poId && !o.orders.some((x) => x.id === old.poId) && <option value={old.poId}>{old.poNumber} · {old.supplier}</option>}{start.poId && !o.orders.some((x) => x.id === start.poId) && <option value={start.poId}>{po?.number ?? "This order"}</option>}
              {o.orders.map((x) => <option key={x.id} value={x.id}>{x.number} · {x.supplier} · {kes(x.total)}</option>)}</select></div>
            <div className="min-w-0 space-y-1"><Label htmlFor="b-sup">Supplier<Req /></Label>{poId === "none" ? <select id="b-sup" className={box} value={supplierId} onChange={(e) => pickSupplier(e.target.value)} data-testid="select-bill-supplier"><option value="" disabled>Choose the supplier</option>{o.suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : <Input id="b-sup" className="h-9" readOnly value={po?.supplier ?? ""} placeholder="From the order" />}</div>
          </div>
          {order.error && Number(poId) > 0 && <p className="text-sm text-destructive">{errText(order.error)}</p>}
          {chosen && <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="space-y-1"><Label htmlFor="b-no">Invoice number<Req /></Label><Input id="b-no" className="h-9" value={f.invoiceNumber} onChange={(e) => set({ invoiceNumber: e.target.value })} data-testid="input-bill-invoice" /></div>
              <div className="space-y-1"><Label htmlFor="b-date">Invoice date<Req /></Label><Input id="b-date" type="date" className="h-9" max={today()} value={f.invoiceDate} onChange={(e) => set({ invoiceDate: e.target.value })} data-testid="input-bill-date" /></div>
              <div className="space-y-1"><Label htmlFor="b-due">Due date</Label><Input id="b-due" type="date" className="h-9" min={f.invoiceDate} value={f.dueDate} onChange={(e) => { setDueTouched(true); set({ dueDate: e.target.value }); }} data-testid="input-bill-due" /></div>
              <div className="space-y-1"><Label htmlFor="b-total">Invoice total (KES)<Req /></Label><Input id="b-total" type="number" min={0} step="0.01" className="h-9" value={f.total} onChange={(e) => set({ total: e.target.value })} data-testid="input-bill-total" /></div>
              <div className="space-y-1"><Label htmlFor="b-vat">VAT in the total (KES)</Label><Input id="b-vat" type="number" min={0} step="0.01" className="h-9" placeholder="0" value={f.vat} onChange={(e) => set({ vat: e.target.value })} data-testid="input-bill-vat" /></div>
              <div className="space-y-1"><Label htmlFor="b-inc">Line prices</Label><select id="b-inc" className={box} value={f.includesVat ? "1" : "0"} onChange={(e) => set({ includesVat: e.target.value === "1" })} data-testid="select-bill-includes"><option value="1">Include VAT</option><option value="0">Exclude VAT</option></select></div>
            </div>
            <div className="space-y-2"><p className="text-sm font-medium">Lines</p>
              {lines.map((l, i) => { const p = po?.lines.find((x) => x.id === l.poLineId); return (
                <div key={`${l.poLineId ?? "own"}-${i}`} className="space-y-2 rounded-md border border-border p-2" data-testid={`bill-line-${i}`}>
                  {p ? <div className="flex items-start justify-between gap-2 text-sm"><span className="min-w-0 break-words"><span className="font-medium">{p.description}</span> <span className="text-xs text-muted-foreground">Ordered {num(p.ordered)}, received {num(p.received)}{p.billed ? `, billed ${num(p.billed)}` : ""}{p.unit ? ` ${p.unit}` : ""}</span>{p.account && <span className="block text-xs text-muted-foreground" data-testid={`text-line-account-${i}`}>Account: {p.account}, set on the order</span>}</span></div>
                    : <div className="grid gap-2 sm:grid-cols-2"><Input className="h-9" placeholder="What it is for" aria-label="What it is for" value={l.description} onChange={(e) => line(i, { description: e.target.value })} data-testid={`input-line-text-${i}`} />{po?.account ? <Input className="h-9" readOnly aria-label="Account" title="Set on the order" value={po.account} data-testid={`text-own-account-${i}`} /> : <select className={box} aria-label="Account" value={l.accountId} onChange={(e) => line(i, { accountId: e.target.value })} data-testid={`select-line-account-${i}`}><option value="" disabled>Choose the account</option>{o.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select>}</div>}
                  <div className="grid grid-cols-[1fr_1fr_auto_auto] items-end gap-2">
                    <div className="space-y-1"><Label className="text-xs" htmlFor={`q${i}`}>Quantity<Req /></Label><Input id={`q${i}`} type="number" min={0} step="any" className="h-9" value={l.quantity} onChange={(e) => line(i, { quantity: e.target.value })} data-testid={`input-line-qty-${i}`} /></div>
                    <div className="space-y-1"><Label className="text-xs" htmlFor={`p${i}`}>Price each<Req /></Label><Input id={`p${i}`} type="number" min={0} step="any" className="h-9" value={l.unitPrice} onChange={(e) => line(i, { unitPrice: e.target.value })} data-testid={`input-line-price-${i}`} /></div>
                    <label className="flex h-9 items-center gap-1.5 text-sm"><Checkbox checked={l.vatable} onCheckedChange={(v) => line(i, { vatable: !!v })} />VAT</label>
                    <Button type="button" size="icon" variant="ghost" className="h-9 w-9" aria-label="Remove line" title="Remove line" disabled={lines.length === 1} onClick={() => setLines((x) => x.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </div>); })}
              <div className="flex flex-wrap gap-2">
                {missing.map((l) => <Button key={l.id} type="button" size="sm" variant="outline" className="max-w-full" onClick={() => setLines((x) => [...x, { ...blankLine(), poLineId: l.id, description: l.description, quantity: String(Math.max(0, l.received - l.billed)), unitPrice: String(l.price) }])}><Plus className="mr-1 h-4 w-4 shrink-0" /><span className="truncate">{l.description}</span></Button>)}
                <Button type="button" size="sm" variant="outline" onClick={() => setLines((x) => [...x, { ...blankLine(), accountId: po ? "" : usual(supplierId) }])} data-testid="button-add-bill-line"><Plus className="mr-1 h-4 w-4" />{po ? "Line not on the order" : "Add line"}</Button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="b-file">Invoice copy (PDF or photo)</Label><Input id="b-file" type="file" accept=".pdf,.jpg,.jpeg,.png,image/*" className="h-9" onChange={async (e) => { const t = e.target, x = t.files?.[0]; if (!x) return setFile(null); try { setFile(await readCopy(x)); } catch (er) { t.value = ""; setFile(null); toast({ title: "Not attached", description: errText(er), variant: "destructive" }); } }} data-testid="input-bill-file" />{old?.file && !file && <p className="text-xs text-muted-foreground">Attached: {old.file}</p>}</div>
              <div className="space-y-1"><Label htmlFor="b-notes">Notes (optional)</Label><Input id="b-notes" className="h-9" value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
            </div>
            {vat > 0 && <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.claimVat} onCheckedChange={(v) => set({ claimVat: !!v })} data-testid="checkbox-claim-vat" />Claim this VAT back from KRA</label>}
            {m && total > 0 && <MatchResult m={m} po={!!po} />}
          </>}
          <DialogFooter className="gap-2 sm:gap-0"><Button variant="outline" onClick={onClose}>Close</Button><Button disabled={!chosen || !f.invoiceNumber.trim() || !(total > 0) || !m || m.errors.length > 0 || needAccount || save.isPending} onClick={() => save.mutate()} data-testid="button-save-bill">{save.isPending ? "Saving…" : "Save bill"}</Button></DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  );
}
function MatchResult({ m, po }: { m: ReturnType<typeof matchBill>; po: boolean }) {
  const [title, text, bad] = m.errors.length ? ["Check the figures", m.errors, true] : m.quantity.length ? ["Will be held until the quantity matches", [...m.quantity, ...m.holds], true] : !po ? ["Will go for approval", ["No purchase order."], false] : m.holds.length ? ["Will go for approval", m.holds, true] : ["Matches the order: ready to pay once saved", m.notes, false];
  return <div role="status" className={`rounded-md border px-3 py-2 text-sm ${bad ? "border-destructive/50 bg-destructive/10" : "border-border bg-muted"}`} data-testid="text-bill-match"><p className="font-medium">{title as string}</p>{(text as string[]).map((t) => <p key={t}>{t}</p>)}</div>;
}

// ---------- paying ----------
function PayDialog({ supplierId, supplier, billId, onClose }: { supplierId: number; supplier: string; billId?: number; onClose: () => void }) {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ rows: Bill[] }>({ queryKey: [`${API}?view=open&q=${encodeURIComponent(supplier)}`], refetchOnMount: "always" });
  const { data: banks = [] } = useQuery<BankAccount[]>({ queryKey: ["/api/finance/bank-accounts"] });
  const [amounts, setAmounts] = useState<Record<number, string>>({}), [f, setF] = useState({ voucherDate: today(), paymentMethod: "bank_transfer", bankAccountId: "" }), [ready, setReady] = useState(false);
  const all = (data?.rows ?? []).filter((b) => b.supplierId === supplierId && b.toPay >= 0.01), first = all.find((b) => b.id === billId) ?? all[0], rows = all.filter((b) => b.payableAccountId === first.payableAccountId);
  useEffect(() => { if (!data || ready) return; setReady(true); setAmounts(Object.fromEntries(rows.filter((b) => !billId || b.id === billId).map((b) => [b.id, String(b.toPay)]))); }, [data, ready]);
  const live = banks.filter((b) => b.active);
  useEffect(() => { if (!f.bankAccountId && live.length) setF((x) => ({ ...x, bankAccountId: String(live[0].id) })); }, [live.length]);
  const picked = rows.filter((b) => amounts[b.id] !== undefined), total = Math.round(picked.reduce((s, b) => s + (Number(amounts[b.id]) || 0), 0) * 100) / 100, wrong = picked.some((b) => !(Number(amounts[b.id]) > 0) || Number(amounts[b.id]) > b.toPay + 0.001);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${PV}/for-bills`, { ...f, bankAccountId: Number(f.bankAccountId), bills: picked.map((b) => ({ id: b.id, amount: Number(amounts[b.id]) })) })).json(),
    onSuccess: (v) => { refreshPayables(); toast({ title: `${v.voucherNumber} sent for approval`, description: "Post it under Payment Vouchers once it is approved and paid." }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={onClose}><DialogContent className="max-w-xl" data-testid="dialog-pay-bills">
      <DialogHeader><DialogTitle className="pr-6 text-left">Pay {supplier}</DialogTitle><DialogDescription className="text-left">Makes one payment voucher and sends it for approval.</DialogDescription></DialogHeader>
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !rows.length ? <p className="text-sm text-muted-foreground">Nothing left to pay.</p> : <>
        <CreditOffer supplierId={supplierId} bill={picked[0] ?? first} onUsed={() => { setAmounts({}); setReady(false); }} />
        <ul className="max-h-44 sm:max-h-60 divide-y divide-border overflow-y-auto rounded-md border border-border">{rows.map((b) => (
          <li key={b.id} className="flex items-center gap-3 px-3 py-2 text-sm"><Checkbox aria-label={`Pay ${b.number}`} checked={amounts[b.id] !== undefined} onCheckedChange={(v) => setAmounts(({ [b.id]: _, ...x }) => (v ? { ...x, [b.id]: String(b.toPay) } : x))} data-testid={`checkbox-pay-${b.id}`} />
            <span className="min-w-0 flex-1"><span className="block break-words font-medium">Invoice {b.invoiceNumber}</span><span className="block text-xs text-muted-foreground">Due {formatDate(b.dueDate)}, {kes(b.toPay)} left</span></span>
            <Input type="number" min={0} max={b.toPay} step="0.01" className="h-9 w-28 shrink-0 text-right" aria-label={`Amount for ${b.invoiceNumber}`} disabled={amounts[b.id] === undefined} value={amounts[b.id] ?? ""} onChange={(e) => setAmounts((x) => ({ ...x, [b.id]: e.target.value }))} data-testid={`input-pay-${b.id}`} /></li>))}</ul>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="space-y-1"><Label htmlFor="pay-date">Date<Req /></Label><Input id="pay-date" type="date" className="h-9" value={f.voucherDate} onChange={(e) => setF({ ...f, voucherDate: e.target.value })} /></div>
          <div className="min-w-0 space-y-1"><Label>Method<Req /></Label><Select value={f.paymentMethod} onValueChange={(paymentMethod) => setF({ ...f, paymentMethod })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(PAY_METHODS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div>
          <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1"><Label>Pay from<Req /></Label><Select value={f.bankAccountId} onValueChange={(bankAccountId) => setF({ ...f, bankAccountId })}><SelectTrigger className="h-9" data-testid="select-pay-from"><SelectValue placeholder="Choose the account" /></SelectTrigger><SelectContent>{live.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}</SelectContent></Select></div>
        </div>
        {!live.length && <p className="text-sm text-destructive">Add a bank or cash account in Finance &amp; Accounting → Bank accounts first.</p>}
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold tabular-nums" data-testid="text-pay-total">Total {kes(total)}</span><Button disabled={!picked.length || wrong || !f.bankAccountId || !f.voucherDate || save.isPending} onClick={() => save.mutate()} data-testid="button-send-payment">{save.isPending ? "Sending…" : "Send for approval"}</Button></div>
      </>}
    </DialogContent></Dialog>
  );
}

// ---------- owed by supplier, statement, received not billed ----------
type Age = { supplierId: number; supplier: string; notDue: number; d30: number; d60: number; d90: number; over: number; total: number; toPay: number; credit: number };
const AGES = [["notDue", "Not due"], ["d30", "1–30 days"], ["d60", "31–60 days"], ["d90", "61–90 days"], ["over", "Over 90 days"]] as const;
function Owed({ onPay }: { onPay: (id: number, name: string) => void }) {
  const { data = [], isLoading, error } = useQuery<Age[]>({ queryKey: [`${API}/ageing`], refetchOnMount: "always" }), [one, setOne] = useState<number | null>(null);
  if (one !== null) return <Statement id={one} onBack={() => setOne(null)} />;
  if (error || isLoading || !data.length) return <Card className="p-6 text-center text-sm text-muted-foreground">{error ? errText(error) : isLoading ? "Loading…" : "Nothing is owed to suppliers."}</Card>;
  const all = data.reduce((t, a) => ({ ...t, ...Object.fromEntries([...AGES.map(([k]) => k), "total" as const, "credit" as const].map((k) => [k, t[k] + a[k]])) }), { supplierId: 0, supplier: "All suppliers", notDue: 0, d30: 0, d60: 0, d90: 0, over: 0, total: 0, toPay: 0, credit: 0 } as Age);
  return <Card className="divide-y divide-card-border">{[...data, ...(data.length > 1 ? [all] : [])].map((a) => (
    <div key={a.supplierId} className="space-y-2 px-4 py-3" data-testid={`row-owed-${a.supplierId}`}>
      <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 basis-40 break-words font-medium">{a.supplier}</span><span className="font-semibold tabular-nums">{kes(a.total)}</span>
        {a.supplierId > 0 && <><Button size="sm" variant="outline" onClick={() => setOne(a.supplierId)} data-testid={`button-statement-${a.supplierId}`}>Statement</Button><Button size="sm" disabled={a.toPay < 0.01} onClick={() => onPay(a.supplierId, a.supplier)} data-testid={`button-pay-supplier-${a.supplierId}`}>Pay</Button></>}</div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs sm:grid-cols-5">{AGES.map(([k, l]) => <div key={k}><dt className="text-muted-foreground">{l}</dt><dd className={`tabular-nums ${k !== "notDue" && a[k] > 0 ? "font-medium text-destructive" : ""}`}>{num(a[k])}</dd></div>)}</dl>
      {a.credit > 0 && <p className="text-xs">Credit notes to use: <span className="font-medium tabular-nums">{kes(a.credit)}</span></p>}
    </div>))}</Card>;
}
function Statement({ id, onBack }: { id: number; onBack: () => void }) {
  const [r, setR] = useState({ from: addDaysIso(today(), -90), to: today() });
  const { data: s, error } = useQuery<{ supplier: { name: string; terms: string | null }; opening: number; closing: number; more: number; lines: { date: string; ref: string; what: string; billed: number; paid: number; balance: number }[] }>({ queryKey: [`${API}/statement/${id}?from=${r.from}&to=${r.to}`], enabled: !!r.from && !!r.to, refetchOnMount: "always", placeholderData: (p) => p });
  return (
    <Card data-testid="card-statement">
      <div className="flex flex-wrap items-end gap-3 border-b border-card-border p-3"><Button size="sm" variant="ghost" className="self-center" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" />Back</Button><span className="min-w-0 flex-1 basis-40 self-center break-words font-semibold">{s?.supplier.name}</span>
        {(["from", "to"] as const).map((k) => <div key={k} className="min-w-0 flex-1 basis-[40%] space-y-1 sm:flex-none"><Label className="text-xs" htmlFor={`st-${k}`}>{k === "from" ? "From" : "To"}</Label><Input id={`st-${k}`} type="date" className="h-9 w-full px-2 sm:w-40" value={r[k]} onChange={(e) => setR({ ...r, [k]: e.target.value })} /></div>)}</div>
      {error ? <p className="p-6 text-sm text-destructive">{errText(error)}</p> : !s ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : <ul className="divide-y divide-card-border text-sm">
        <li className="flex justify-between gap-3 px-4 py-2"><span>Opening balance</span><span className="tabular-nums">{kes(s.opening)}</span></li>
        {s.more > 0 && <li className="px-4 py-2 text-xs text-muted-foreground">{s.more} earlier lines not shown. Choose a later From date.</li>}
        {s.lines.map((l, i) => <li key={i} className="flex items-start justify-between gap-3 px-4 py-2"><span className="min-w-0"><span className="block break-words font-medium">{l.what}</span><span className="block text-xs text-muted-foreground">{formatDate(l.date)} · {l.ref}</span></span><span className="shrink-0 text-right tabular-nums"><span className="block">{l.billed ? num(l.billed) : `−${num(l.paid)}`}</span><span className="block text-xs text-muted-foreground">Balance {num(l.balance)}</span></span></li>)}
        <li className="flex justify-between gap-3 px-4 py-2 font-semibold"><span>Owed</span><span className="tabular-nums">{kes(s.closing)}</span></li></ul>}
    </Card>
  );
}
function Unbilled({ onBill }: { onBill: (poId: number) => void }) {
  const { data = [], isLoading, error } = useQuery<{ poId: number; poNumber: string; supplier: string; value: number; lastReceived: number; held: string | null }[]>({ queryKey: [`${API}/unbilled`], refetchOnMount: "always" });
  if (error || isLoading || !data.length) return <Card className="p-6 text-center text-sm text-muted-foreground">{error ? errText(error) : isLoading ? "Loading…" : "Everything received has been billed."}</Card>;
  return <Card className="divide-y divide-card-border">{data.map((u) => <div key={u.poId} className="flex flex-wrap items-center gap-3 px-4 py-2.5" data-testid={`row-unbilled-${u.poId}`}><span className="min-w-0 flex-1 basis-40"><span className="block break-words font-medium">{u.supplier}</span><span className="block text-xs text-muted-foreground">{u.poNumber} · received {new Date(u.lastReceived).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric" })}{u.held ? ` · on ${u.held}, not approved` : ""}</span></span><span className="font-semibold tabular-nums">{kes(u.value)}</span><Button size="sm" variant="outline" onClick={() => onBill(u.poId)}><FileText className="mr-1 h-4 w-4" />Record bill</Button></div>)}</Card>;
}

// ---------- settings ----------
function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast(), { data } = useQuery<Options>({ queryKey: [`${API}/options`], refetchOnMount: "always" });
  const { data: choices = [] } = useQuery<Choice[]>({ queryKey: [`${API}/account-choices`], refetchOnMount: "always" });
  const [f, setF] = useState<{ priceTolerance: string; vatRate: string; claimVat: boolean; poPricesIncludeVat: boolean; accounts: Record<string, boolean> } | null>(null), [part, setPart] = useState<"rules" | "accounts">("rules");
  useEffect(() => { if (data && !f) setF({ ...data.settings, priceTolerance: String(data.settings.priceTolerance), vatRate: String(data.settings.vatRate) }); }, [data, f]);
  const save = useMutation({ mutationFn: () => apiRequest("PUT", `${API}/settings`, f), onSuccess: () => { refreshPayables(); toast({ title: "Saved" }); onClose(); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }) });
  return (
    <Dialog open onOpenChange={onClose}><DialogContent className="max-w-md"><DialogHeader><DialogTitle className="text-left">Bill settings</DialogTitle><DialogDescription className="text-left">Who approves is set in the Approval Matrix, under Supplier Bill.</DialogDescription></DialogHeader>
      {f && <div className="space-y-4">
        <div className="flex gap-1">{([["rules", "Price & VAT"], ["accounts", "Accounts"]] as const).map(([k, l]) => <Button key={k} size="sm" variant={part === k ? "secondary" : "ghost"} aria-pressed={part === k} onClick={() => setPart(k)} data-testid={`button-settings-${k}`}>{l}</Button>)}</div>
        {part === "accounts" ? <div className="space-y-2"><p className="text-sm text-muted-foreground">Ticked accounts are offered on direct orders and on bills with no order.</p>
          <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">{choices.map((a) => <label key={a.id} className="flex items-center gap-2 px-3 py-1.5 text-sm"><Checkbox checked={f.accounts[a.id] ?? a.on} onCheckedChange={(v) => setF({ ...f, accounts: { ...f.accounts, [a.id]: !!v } })} data-testid={`checkbox-account-${a.code}`} /><span className="min-w-0 break-words">{a.code} {a.name}</span></label>)}</div></div> : <>
        <div className="grid grid-cols-2 gap-3"><div className="space-y-1"><Label htmlFor="s-tol">Price above order allowed (%)</Label><Input id="s-tol" type="number" min={0} max={50} step="0.5" value={f.priceTolerance} onChange={(e) => setF({ ...f, priceTolerance: e.target.value })} data-testid="input-bill-tolerance" /></div>
          <div className="space-y-1"><Label htmlFor="s-vat">VAT rate (%)</Label><Input id="s-vat" type="number" min={0} max={30} step="0.5" value={f.vatRate} onChange={(e) => setF({ ...f, vatRate: e.target.value })} /></div></div>
        <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={f.poPricesIncludeVat} onCheckedChange={(v) => setF({ ...f, poPricesIncludeVat: !!v })} />Purchase order prices include VAT</label>
        <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={f.claimVat} onCheckedChange={(v) => setF({ ...f, claimVat: !!v })} />Tick "Claim this VAT back from KRA" on new bills</label></>}
        <DialogFooter><Button disabled={save.isPending} onClick={() => save.mutate()} data-testid="button-save-bill-settings">Save</Button></DialogFooter></div>}
    </DialogContent></Dialog>
  );
}
