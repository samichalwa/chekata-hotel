import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { MoneyRoute, NO_MONEY, moneyBody, moneyReady, type Money } from "@/components/money-route";
import { Req } from "@/components/required";
import { WaitingChanges, refreshChanges } from "@/components/waiting-changes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES, todayISO } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";

const API = "/api/payroll/advances";
type Advance = { id: number; number: string; staffId: number; staffName: string; amount: number; months: number; firstMonth: string; reason: string; status: string; recovered: number; balance: number; createdBy: string; approvedBy: string; paidOn: string | null; paidFrom: string | null; paymentReference: string | null; recoveries: { id: number; amount: number; from: string; on: string | null; waiting: boolean; cash: boolean }[] };
const STATUS: Record<string, string> = { approved: "Approved, to pay", paid: "Being recovered", recovered: "Recovered", cancelled: "Cancelled" };
const month = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const refresh = () => { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(API) }); void refreshChanges(); };

export function SalaryAdvances() {
  const { data: me } = useCurrentUser(), canAsk = may(me, "HRM020"), canPay = may(me, "HRM021");
  const { data = [], isLoading, error } = useQuery<Advance[]>({ queryKey: [API], refetchOnMount: "always" });
  const [asking, setAsking] = useState(false), [act, setAct] = useState<{ kind: "pay" | "repay" | "undo"; a: Advance } | null>(null), [seen, setSeen] = useState<number | null>(null);
  const owed = data.reduce((t, a) => t + a.balance, 0);
  return (
    <div className="space-y-4">
      <WaitingChanges type="salary_advance" />
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <p className="text-sm" data-testid="text-advances-owed">Staff owe <b className="tabular-nums">{formatKES(owed)}</b></p>
          {canAsk && <Button size="sm" onClick={() => setAsking(true)} data-testid="button-new-advance"><Plus className="mr-1 h-4 w-4" />Request an advance</Button>}
        </div>
        <Table>
          <TableHeader><TableRow><TableHead>Staff</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Recovery</TableHead><TableHead className="text-right">Still owed</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {data.map((a) => (
              <TableRow key={a.id} data-testid={`row-advance-${a.id}`} className="align-top">
                <TableCell><p className="whitespace-nowrap font-medium">{a.staffName}</p><p className="text-xs text-muted-foreground">{a.number}, {a.reason}</p></TableCell>
                <TableCell className="text-right tabular-nums">{formatKES(a.amount)}</TableCell>
                <TableCell className="min-w-[11rem]"><div>
                  <p>{a.months} month{a.months === 1 ? "" : "s"} from {month(a.firstMonth)}</p>
                  {a.recoveries.length > 0 && <button type="button" className="text-xs text-primary underline-offset-4 hover:underline" onClick={() => setSeen(seen === a.id ? null : a.id)}>{seen === a.id ? "Hide" : "Show"} {a.recoveries.length} recovered</button>}
                  {seen === a.id && <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">{a.recoveries.map((r) => <li key={r.id}>{formatKES(r.amount)}, {r.from}{r.on ? ` on ${r.on}` : ""}{r.waiting ? " (run not approved yet)" : ""}</li>)}</ul>}
                </div></TableCell>
                <TableCell className="text-right tabular-nums">{a.status === "approved" ? "—" : formatKES(a.balance)}</TableCell>
                <TableCell><Badge className="whitespace-nowrap" variant={a.status === "cancelled" ? "outline" : "secondary"}>{STATUS[a.status] ?? a.status}</Badge></TableCell>
                <TableCell><div className="flex flex-wrap justify-end gap-1">
                  {canPay && a.status === "approved" && <Button size="sm" onClick={() => setAct({ kind: "pay", a })} data-testid={`button-pay-advance-${a.id}`}>Pay</Button>}
                  {canPay && a.status === "paid" && <Button size="sm" variant="outline" onClick={() => setAct({ kind: "repay", a })} data-testid={`button-repay-advance-${a.id}`}>Paid back</Button>}
                  {canPay && (a.status === "approved" || a.status === "paid" || (a.status === "recovered" && a.recoveries.some((r) => r.cash))) && <Button size="sm" variant="ghost" onClick={() => setAct({ kind: "undo", a })} data-testid={`button-undo-advance-${a.id}`}>{a.status === "approved" ? "Cancel" : "Undo"}</Button>}
                </div></TableCell>
              </TableRow>))}
            {!data.length && <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">{isLoading ? "Loading…" : error ? errText(error) : "No salary advances yet."}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </Card>
      {asking && <AskDialog onClose={() => setAsking(false)} />}
      {act && <ActDialog {...act} onClose={() => setAct(null)} />}
    </div>
  );
}

function AskDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast(), { data: staff = [] } = useQuery<{ id: number; name: string }[]>({ queryKey: [`${API}/staff`] });
  const [f, setF] = useState({ staffId: "", amount: "", months: "1", firstMonth: todayISO().slice(0, 7), reason: "" }), set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const amount = Number(f.amount) || 0, months = Number(f.months) || 0;
  const save = useMutation({
    mutationFn: () => apiRequest("POST", API, { ...f, staffId: Number(f.staffId), amount, months }),
    onSuccess: () => { refresh(); toast({ title: "Salary advance sent for approval" }); onClose(); }, onError: (e) => { toast({ title: "Not sent", description: errText(e), variant: "destructive" }); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Request a salary advance</DialogTitle><DialogDescription>Once approved and paid, it is taken off the person's pay.</DialogDescription></DialogHeader>
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2 space-y-1.5"><Label htmlFor="adv-staff">Staff member<Req /></Label><Select value={f.staffId} onValueChange={(staffId) => set({ staffId })}><SelectTrigger id="adv-staff" data-testid="select-advance-staff"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{staff.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1.5"><Label htmlFor="adv-amount">Amount (KES)<Req /></Label><Input id="adv-amount" type="number" min={1} value={f.amount} onChange={(e) => set({ amount: e.target.value })} data-testid="input-advance-amount" /></div>
        <div className="space-y-1.5"><Label htmlFor="adv-months">Months to recover<Req /></Label><Input id="adv-months" type="number" min={1} max={24} value={f.months} onChange={(e) => set({ months: e.target.value })} data-testid="input-advance-months" /></div>
        <div className="col-span-2 space-y-1.5"><Label htmlFor="adv-first">First month to recover<Req /></Label><Input id="adv-first" type="month" min={todayISO().slice(0, 7)} value={f.firstMonth} onChange={(e) => set({ firstMonth: e.target.value })} data-testid="input-advance-first" /></div>
        <div className="col-span-2 space-y-1.5"><Label htmlFor="adv-reason">Reason<Req /></Label><Textarea id="adv-reason" rows={2} value={f.reason} onChange={(e) => set({ reason: e.target.value })} data-testid="input-advance-reason" /></div>
        {amount > 0 && months > 0 && <p className="col-span-2 rounded-md bg-muted px-3 py-2 text-sm">About <b>{formatKES(Math.ceil(amount / months))}</b> a month. At least a third of gross pay is always left; any shortfall moves to the next month.</p>}
      </div>
      <DialogFooter><Button disabled={save.isPending || !f.staffId || !(amount > 0) || !(months > 0) || !f.firstMonth || f.reason.trim().length < 3} onClick={() => save.mutate()} data-testid="button-send-advance">{save.isPending ? "Sending…" : "Send for approval"}</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}

function ActDialog({ kind, a, onClose }: { kind: "pay" | "repay" | "undo"; a: Advance; onClose: () => void }) {
  const { toast } = useToast(), [m, setM] = useState<Money>(NO_MONEY), [on, setOn] = useState(todayISO()), [amount, setAmount] = useState(String(a.balance)), [reason, setReason] = useState("");
  const drop = kind === "undo" && a.status === "approved", title = kind === "pay" ? "Pay this advance" : kind === "repay" ? "Money paid back" : drop ? "Cancel this advance" : a.recoveries.some((r) => r.cash) ? "Undo the last money paid back" : "Undo this payment";
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `${API}/${a.id}/${kind}`, kind === "undo" ? { reason } : { ...moneyBody(m), paidOn: on, ...(kind === "repay" ? { amount: Number(amount) } : {}) }),
    onSuccess: () => { refresh(); toast({ title: "Saved" }); onClose(); }, onError: (e) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-w-md">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{a.staffName}, {a.number}, {formatKES(kind === "repay" ? a.balance : a.amount)}{kind === "repay" ? " still owed" : ""}</DialogDescription></DialogHeader>
      <div className="space-y-3">
        {kind === "undo" ? <div className="space-y-1.5"><Label htmlFor="adv-why">Reason<Req /></Label><Textarea id="adv-why" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-advance-undo-reason" />{!drop && <p className="text-xs text-muted-foreground">Its Finance entry is cancelled.</p>}</div> : <>
          <div className="grid grid-cols-2 gap-3">
            {kind === "repay" && <div className="space-y-1.5"><Label htmlFor="adv-back">Amount (KES)<Req /></Label><Input id="adv-back" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-advance-back" /></div>}
            <div className="space-y-1.5"><Label htmlFor="adv-on">Date<Req /></Label><Input id="adv-on" type="date" max={todayISO()} value={on} onChange={(e) => setOn(e.target.value)} data-testid="input-advance-date" /></div>
          </div>
          <MoneyRoute value={m} onChange={setM} into={kind === "repay"} /></>}
      </div>
      <DialogFooter><Button disabled={save.isPending || (kind === "undo" ? reason.trim().length < 3 : !on || !moneyReady(m) || (kind === "repay" && !(Number(amount) > 0)))} onClick={() => save.mutate()} data-testid="button-save-advance-action">{save.isPending ? "Saving…" : kind === "pay" ? "Record payment" : kind === "repay" ? "Record money back" : drop ? "Cancel advance" : "Undo"}</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}
