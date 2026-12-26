import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatKES, todayISO } from "@/lib/format";

export type Money = { paymentMethod: string; bankAccountId: string; paymentReference: string };
export const NO_MONEY: Money = { paymentMethod: "", bankAccountId: "", paymentReference: "" };
export const moneyReady = (m: Money) => !!m.paymentMethod && !!m.bankAccountId && (m.paymentMethod !== "mpesa" || m.paymentReference.trim().length > 4);
export const moneyBody = (m: Money) => ({ paymentMethod: m.paymentMethod, bankAccountId: Number(m.bankAccountId), paymentReference: m.paymentReference.trim() || null });

/** How money was paid, from (or into) which account, and its reference. */
export function MoneyRoute({ value, onChange, into }: { value: Money; onChange: (m: Money) => void; into?: boolean }) {
  const { data: accounts = [] } = useQuery<{ id: number; name: string }[]>({ queryKey: ["/api/money-accounts"] });
  const set = (p: Partial<Money>) => onChange({ ...value, ...p });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5"><Label>{into ? "Received by" : "Paid by"}<Req /></Label>
        <Select value={value.paymentMethod} onValueChange={(v) => set({ paymentMethod: v })}><SelectTrigger data-testid="select-money-method"><SelectValue placeholder="Choose" /></SelectTrigger>
          <SelectContent><SelectItem value="cash">Cash</SelectItem><SelectItem value="mpesa">M-Pesa</SelectItem><SelectItem value="bank_transfer">Bank transfer</SelectItem></SelectContent></Select></div>
      <div className="space-y-1.5"><Label>{into ? "Paid into" : "Paid from"}<Req /></Label>
        <Select value={value.bankAccountId} onValueChange={(v) => set({ bankAccountId: v })}><SelectTrigger data-testid="select-money-account"><SelectValue placeholder="Choose account" /></SelectTrigger>
          <SelectContent>{accounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.name}</SelectItem>)}</SelectContent></Select></div>
      {value.paymentMethod && value.paymentMethod !== "cash" && (
        <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="money-ref">{value.paymentMethod === "mpesa" ? <>M-Pesa code<Req /></> : "Bank reference (optional)"}</Label>
          <Input id="money-ref" className="uppercase" value={value.paymentReference} onChange={(e) => set({ paymentReference: e.target.value.toUpperCase() })} data-testid="input-money-reference" /></div>
      )}
    </div>
  );
}

/** Records net pay leaving the bank. */
export function PaySalariesDialog({ run, onClose }: { run: { id: number; runNumber: string; totalNet: number }; onClose: () => void }) {
  const { toast } = useToast();
  const [m, setM] = useState<Money>(NO_MONEY), [on, setOn] = useState(todayISO());
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/payroll/runs/${run.id}/pay`, { ...moneyBody(m), paidOn: on }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/payroll/runs"] }); toast({ title: "Salary payment recorded" }); onClose(); },
    onError: (e: Error) => toast({ title: "Couldn't record the payment", description: e.message, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Pay salaries, {run.runNumber}</DialogTitle><DialogDescription>Records that {formatKES(run.totalNet)} net pay has left the account.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="pay-date">Date paid<Req /></Label><Input id="pay-date" type="date" max={todayISO()} value={on} onChange={(e) => setOn(e.target.value)} data-testid="input-pay-date" /></div>
          <MoneyRoute value={m} onChange={setM} />
        </div>
        <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!on || !moneyReady(m) || save.isPending} onClick={() => save.mutate()} data-testid="button-confirm-pay-salaries">{save.isPending ? "Saving…" : "Pay salaries"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asset sold or written off, with the gain or loss worked out before saving. */
export function DisposeDialog({ asset, onClose }: { asset: { id: number; name: string; assetNumber: string }; onClose: () => void }) {
  const { toast } = useToast();
  const { data: book } = useQuery<{ cost: number; accumulated: number; bookValue: number }>({ queryKey: [`/api/assets/${asset.id}/book-value`], staleTime: 0 });
  const [kind, setKind] = useState(""), [on, setOn] = useState(todayISO()), [sale, setSale] = useState(""), [why, setWhy] = useState(""), [m, setM] = useState<Money>(NO_MONEY);
  const sold = kind === "sold", gain = (sold ? Number(sale) || 0 : 0) - (book?.bookValue ?? 0);
  const ready = !!kind && !!on && !!book && (sold ? Number(sale) > 0 && moneyReady(m) : why.trim().length > 2);
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/assets/${asset.id}/dispose`, { kind, disposedOn: on, disposalNotes: why.trim(), ...(sold ? { disposalValue: Number(sale), ...moneyBody(m) } : {}) }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/assets"] }); toast({ title: sold ? "Asset sold" : "Asset written off", description: "Finance is updated." }); onClose(); },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });
  const row = (l: string, v: string, strong = false) => <div className={`flex justify-between ${strong ? "border-t border-border pt-1 font-semibold" : ""}`}><span>{l}</span><span className="tabular-nums">{v}</span></div>;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Sell or write off {asset.name}</DialogTitle><DialogDescription>{asset.assetNumber} leaves the books and the gain or loss goes to Finance.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label>What happened<Req /></Label>
              <Select value={kind} onValueChange={setKind}><SelectTrigger data-testid="select-dispose-kind"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent><SelectItem value="sold">Sold</SelectItem><SelectItem value="written_off">Written off</SelectItem></SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="dispose-date">Date<Req /></Label><Input id="dispose-date" type="date" max={todayISO()} value={on} onChange={(e) => setOn(e.target.value)} data-testid="input-dispose-date" /></div>
          </div>
          {sold && <>
            <div className="space-y-1.5"><Label htmlFor="dispose-sale">Sold for (KES)<Req /></Label><Input id="dispose-sale" type="number" min={0} value={sale} onChange={(e) => setSale(e.target.value)} data-testid="input-dispose-value" /></div>
            <MoneyRoute value={m} onChange={setM} into />
          </>}
          {kind && <div className="space-y-1.5"><Label htmlFor="dispose-why">{sold ? "Notes (optional)" : <>Reason<Req /></>}</Label><Input id="dispose-why" value={why} onChange={(e) => setWhy(e.target.value)} data-testid="input-dispose-notes" /></div>}
          {book && <div className="space-y-1 rounded-md bg-muted p-3 text-sm">
            {row("Cost", formatKES(book.cost))}{row("Depreciation to date", formatKES(book.accumulated))}{row("Value in the books", formatKES(book.bookValue))}
            {kind && row(gain < 0 ? "Loss" : "Gain", formatKES(Math.abs(gain)), true)}
          </div>}
        </div>
        <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="destructive" disabled={!ready || save.isPending} onClick={() => save.mutate()} data-testid="button-confirm-dispose">{save.isPending ? "Saving…" : sold ? "Record the sale" : "Write off"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Closing = { owed: number; deposit: number; applied: number; depositBack: number; advance: number; refund: number; stillOwed: number; blocked: string | null };
/** A metered water customer leaving: the deposit pays the bills and the rest goes back. */
export function CloseWaterAccountDialog({ customer, onClose, onDone }: { customer: { id: number; name: string; accountNo: string }; onClose: () => void; onDone: () => void }) {
  const { toast } = useToast();
  const { data: p } = useQuery<Closing>({ queryKey: [`/api/water-billing/customers/${customer.id}/closing`], staleTime: 0 });
  const [m, setM] = useState<Money>(NO_MONEY), [on, setOn] = useState(todayISO());
  const refund = (p?.refund ?? 0) > 0.004;
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/water-billing/customers/${customer.id}/close-account`, { date: on, ...(refund ? moneyBody(m) : {}) }),
    onSuccess: () => { onDone(); toast({ title: "Account closed", description: refund ? `${formatKES(p!.refund)} refunded to ${customer.name}.` : undefined }); onClose(); },
    onError: (e: Error) => toast({ title: "Couldn't close the account", description: e.message, variant: "destructive" }),
  });
  const row = (l: string, v: number, strong = false) => <div className={`flex justify-between ${strong ? "border-t border-border pt-1 font-semibold" : ""}`}><span>{l}</span><span className="tabular-nums">{formatKES(v)}</span></div>;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        <DialogHeader><DialogTitle>Close {customer.name}'s account</DialogTitle><DialogDescription>{customer.accountNo}. Unpaid bills come off the deposit and the rest is refunded.</DialogDescription></DialogHeader>
        {!p ? <p className="text-sm text-muted-foreground">Loading…</p> : p.blocked ? <p className="text-sm text-destructive" data-testid="text-closing-blocked">{p.blocked}</p> : (
          <div className="space-y-3">
            <div className="space-y-1 rounded-md bg-muted p-3 text-sm">
              {row("Unpaid bills", p.owed)}{row("Deposit held", p.deposit)}{p.advance > 0.004 && row("Paid in advance", p.advance)}{row("Deposit used on bills", p.applied)}
              {row("To refund", p.refund, true)}{p.stillOwed > 0.004 && row("Customer still owes", p.stillOwed, true)}
            </div>
            {refund && <>
              <div className="space-y-1.5"><Label htmlFor="close-date">Date refunded<Req /></Label><Input id="close-date" type="date" max={todayISO()} value={on} onChange={(e) => setOn(e.target.value)} data-testid="input-close-date" /></div>
              <MoneyRoute value={m} onChange={setM} />
            </>}
          </div>
        )}
        <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button>{p && !p.blocked && <Button disabled={!on || (refund && !moneyReady(m)) || save.isPending} onClick={() => save.mutate()} data-testid="button-confirm-close-account">{save.isPending ? "Saving…" : refund ? "Refund and close" : "Close account"}</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
