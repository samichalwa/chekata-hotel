import { Req } from "@/components/required";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Banknote, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PaymentSmsPaste } from "@/components/payment-sms-paste";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatKES } from "@/lib/format";
import { ReviewDialog, type Row as OnlineRow } from "@/pages/online-bookings";

// Guest M-Pesa submissions still waiting for staff verification, keyed by booking ref.
export function usePendingOnlinePayments(enabled = true) {
  const { data = [] } = useQuery<OnlineRow[]>({ queryKey: ["/api/online-payments"], enabled, refetchInterval: 60000 });
  const map = new Map<string, OnlineRow>();
  for (const r of data) if (r.status === "pending" && r.targetRef && !map.has(r.targetRef)) map.set(r.targetRef, r);
  return map;
}

/** One-tap way to receive money for a booking or reservation — no edit form, no status field.
 * If the guest already pasted an M-Pesa message online, the button opens that submission for
 * verification instead, so the same payment can't be recorded twice. */
export function RecordPaymentButton({ endpoint, due, guestName, summary, invalidate, pending, testId, compact, extraBody, allowAdvance }: {
  endpoint: string; extraBody?: Record<string, unknown>; due: number; guestName: string; summary: string; invalidate: string[][];
  pending?: OnlineRow | null; testId: string; compact?: boolean;
  allowAdvance?: boolean; // the account keeps anything above the balance as an advance
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(false);
  const [amount, setAmount] = useState(due > 0.5 ? String(Math.round(due)) : "");
  const [method, setMethod] = useState("");
  const [reference, setReference] = useState("");
  const [sms, setSms] = useState("");
  const [keep, setKeep] = useState(false); // the guest paid more: hold the rest as a deposit
  const [paid, setPaid] = useState<{ code: string; on: string } | null>(null); // date on the pasted message
  useEffect(() => { if (open) { setAmount(due > 0.5 ? String(Math.round(due)) : ""); setMethod(""); setReference(""); setSms(""); setPaid(null); setKeep(false); } }, [open, due]);
  const amt = Number(amount);
  const over = amt > Math.max(0, due) + 0.5;
  const valid = amt > 0 && (allowAdvance || !over || keep) && !!method && (method !== "mpesa" || reference.trim().length > 0);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", endpoint, { ...extraBody, ...(over && !allowAdvance ? { keepExcess: true } : {}), amount: amt, paymentMethod: method, paymentReference: reference.trim() || null,
      ...(paid && paid.code === reference.trim() && endpoint.startsWith("/api/water-billing/") ? { paidOn: paid.on } : {}) })).json(),
    onSuccess: (r: any) => {
      for (const k of [...invalidate, ["/api/documents"], ["/api/director/summary"], ["/api/online-payments"], ["/api/guest-deposits"]]) queryClient.invalidateQueries({ queryKey: k });
      toast({ title: "Payment recorded — receipt issued", description: r.balance > 0.5 ? `Balance still due: ${formatKES(r.balance)}` : "Paid in full." });
      setOpen(false);
    },
    onError: (e: any) => toast({ title: "Couldn't record the payment", description: e?.message, variant: "destructive" }),
  });

  if (pending) {
    return (
      <>
        <Button size="sm" variant="outline" className={compact ? "h-8 px-2" : ""} onClick={() => setReview(true)} data-testid={`button-confirm-payment-${testId}`}>
          <ShieldCheck className="h-4 w-4 mr-1" /> Confirm payment
        </Button>
        {review && <ReviewDialog row={pending} onClose={() => setReview(false)} />}
      </>
    );
  }
  if (!(due > 0.5) && !allowAdvance) return null;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className={compact ? "h-8 px-2" : ""} data-testid={`button-record-payment-${testId}`}><Banknote className="h-4 w-4 mr-1" /> Record payment</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Record payment</DialogTitle></DialogHeader>
        <div className="rounded-md bg-muted p-3 text-sm space-y-0.5">
          <div className="font-medium">{guestName}</div>
          <div className="text-muted-foreground">{summary}</div>
          <div className="flex justify-between pt-1"><span className="text-muted-foreground">Balance due</span><span className="font-semibold tabular-nums" data-testid="text-record-payment-due">{formatKES(Math.max(0, due))}</span></div>
        </div>
        <div className="space-y-3">
          <PaymentSmsPaste value={sms} onChange={setSms} testId="record-payment-sms" onRead={(d) => {
            if (d.amount != null) setAmount(String(d.amount));
            if (d.code) { setReference(d.code); setMethod("mpesa"); }
            setPaid(d.code && d.paidOn ? { code: d.code, on: d.paidOn } : null);
          }} />
          <div className="space-y-1.5">
            <Label htmlFor="rp-amount">Amount received (KES)<Req /></Label>
            <Input id="rp-amount" type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-record-payment-amount" />
            {over && (allowAdvance ? <p className="text-xs text-muted-foreground">{formatKES(amt - Math.max(0, due))} will be kept as an advance on the account.</p> : <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={keep} onCheckedChange={(v) => setKeep(v === true)} data-testid="checkbox-keep-excess" /><span>More than the balance due. Keep the extra {formatKES(amt - Math.max(0, due))} as a deposit.<Req /></span></label>)}
          </div>
          <div className="space-y-1.5">
            <Label>Payment method<Req /></Label>
            <Select value={method} onValueChange={setMethod}>
              <SelectTrigger data-testid="select-record-payment-method"><SelectValue placeholder="How did the guest pay?" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="mpesa">M-Pesa</SelectItem>
                <SelectItem value="card">Card</SelectItem>
                <SelectItem value="bank_transfer">Bank transfer</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rp-ref">{method === "mpesa" ? "M-Pesa code" : "Payment reference (optional)"}{method === "mpesa" && <Req />}</Label>
            <Input id="rp-ref" value={reference} onChange={(e) => setReference(e.target.value.toUpperCase())} placeholder={method === "mpesa" ? "e.g. SJR7AB12CD" : "Slip #, bank ref…"} data-testid="input-record-payment-reference" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()} data-testid="button-confirm-record-payment">{save.isPending ? "Saving…" : `Confirm payment${amt > 0 ? ` of ${formatKES(amt)}` : ""}`}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
