import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BedDouble, Check, FileDown, Loader2, Phone, Store, TriangleAlert, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errText, kes, refreshShop, send, when, type TillSetup } from "@/lib/shop";
import { stageLabel, type ShopOrder } from "@shared/shop";
import { PaymentDialog, ReceiptButtons } from "./payment";
import { LIST_MAX, ListEnd, ListSearch, useLongList } from "@/components/long-list";

const COLUMNS = [{ id: "new", title: "Pending" }, { id: "preparing", title: "Preparing" }, { id: "ready", title: "Ready" }] as const;
const NEXT: Record<string, { to: string; label: (o: ShopOrder) => string }> = {
  new: { to: "preparing", label: (o) => (o.payChoice === "room" && !o.soldAt ? "Charge room and start" : "Start preparing") },
  preparing: { to: "ready", label: (o) => (o.fulfilment === "delivery" ? "Send to room" : "Mark ready") },
  ready: { to: "completed", label: (o) => (o.fulfilment === "delivery" ? "Mark delivered" : "Mark collected") },
};

export function PayBadge({ o }: { o: ShopOrder }) {
  if (o.payStatus === "paid") return <Badge>Paid</Badge>;
  if (o.payStatus === "room") return <Badge>On room bill</Badge>;
  if (o.payStatus === "voided") return <Badge variant="destructive">Voided</Badge>;
  if (o.payStatus === "checking") return <Badge variant="destructive">Check M-Pesa</Badge>;
  return <Badge variant="secondary">{o.stage === "cancelled" ? "Not paid" : o.payChoice === "room" ? "Will charge room" : o.payChoice === "collect" ? (o.fulfilment === "delivery" ? "Pays on delivery" : "Pays on pickup") : "Not paid"}</Badge>;
}

export function OnlineOrders() {
  const { toast } = useToast();
  const [done, setDone] = useState(false);
  const { data: rows = [], isLoading } = useQuery<ShopOrder[]>({ queryKey: [`/api/shop/orders${done ? "?done=1" : ""}`], refetchInterval: 10_000 });
  const { data: setup } = useQuery<TillSetup>({ queryKey: ["/api/shop/till-setup"] });
  const [pay, setPay] = useState<ShopOrder | null>(null);
  const [ask, setAsk] = useState<{ o: ShopOrder; what: "cancel" | "reject-payment" } | null>(null);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState<ShopOrder | null>(null);
  const [edit, setEdit] = useState<{ o: ShopOrder; lineId: number; quantity: string } | null>(null);
  const act = useMutation({
    mutationFn: ({ url, method = "POST", body }: { url: string; method?: string; body?: unknown; ok: string }) => send(method, url, body ?? {}),
    onSuccess: (r: any, v) => { refreshShop(); setPay(null); setAsk(null); setConfirm(null); setEdit(null); setReason(""); toast({ title: v.ok, description: r.warning ?? undefined }); },
    onError: (e) => { refreshShop(); toast({ title: "Not done", description: errText(e), variant: "destructive" }); },
  });
  const list = useLongList(rows, (o) => [o.orderNo, o.customerName, o.phone, o.roomName]);
  const url = (o: ShopOrder, what: string) => `/api/shop/orders/${o.id}/${what}`;

  const card = (o: ShopOrder) => {
    const n = NEXT[o.stage], unpaidReady = o.stage === "ready" && !o.soldAt, payFirst = o.stage === "new" && !o.soldAt && o.payChoice === "mpesa";
    return (
      <Card key={o.id} className="space-y-3 p-4" data-testid={`card-order-${o.id}`}>
        <div className="flex items-start justify-between gap-2"><div><p className="font-semibold">{o.orderNo}</p><p className="text-xs text-muted-foreground">{when(o.createdAt)}</p></div><div className="flex flex-col items-end gap-1"><PayBadge o={o} />{done && <span className="text-xs text-muted-foreground">{stageLabel(o.stage, o.fulfilment)}</span>}</div></div>
        <div className="space-y-0.5 text-sm"><p className="font-medium">{o.customerName}</p>
          <p className="flex items-center gap-1.5 text-muted-foreground">{o.fulfilment === "delivery" ? <><BedDouble className="h-4 w-4 shrink-0" />Deliver to {o.roomName}</> : <><Store className="h-4 w-4 shrink-0" />Pickup{o.roomName ? ` · staying in ${o.roomName}` : ""}</>}</p>
          {o.phone && <a href={`tel:${o.phone}`} className="flex items-center gap-1.5 text-muted-foreground underline-offset-2 hover:underline"><Phone className="h-4 w-4 shrink-0" />{o.phone}</a>}</div>
        <ul className="space-y-1 border-y border-border py-2 text-sm">
          {o.lines.map((l) => <li key={l.id}><div className="flex justify-between gap-2"><span>{l.quantity} × {l.name}</span><span className="tabular-nums">{kes(l.amount)}</span></div>{l.note && <p className="text-xs text-muted-foreground">{l.note}</p>}
            {!done && !o.soldAt && o.payStatus === "unpaid" && <button type="button" className="text-xs font-medium underline underline-offset-2" onClick={() => setEdit({ o, lineId: l.id, quantity: String(l.quantity) })} data-testid={`button-edit-line-${l.id}`}>Change quantity</button>}</li>)}
          {o.deliveryFee > 0 && <li className="flex justify-between"><span>Room delivery</span><span className="tabular-nums">{kes(o.deliveryFee)}</span></li>}
          <li className="flex justify-between pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{kes(o.total)}</span></li>
        </ul>
        {o.note && <p className="rounded-md bg-muted p-2 text-sm">{o.note}</p>}
        {o.files.length > 0 && <div className="flex flex-col gap-1.5">{o.files.map((f) => f.removed ? <span key={f.id} className="text-xs text-muted-foreground">{f.name} (removed)</span> : <Button key={f.id} variant="outline" size="sm" className="justify-start" asChild><a href={`/api/shop/files/${f.id}`} data-testid={`link-file-${f.id}`}><FileDown className="mr-1.5 h-4 w-4 shrink-0" /><span className="truncate">{f.name}</span></a></Button>)}</div>}
        {o.cancelReason && <p className="text-sm text-muted-foreground">Reason: {o.cancelReason}</p>}
        {o.payStatus === "checking" ? <Button className="w-full" onClick={() => setConfirm(o)} data-testid={`button-check-payment-${o.id}`}>Check M-Pesa payment</Button>
          : n && <div className="flex flex-wrap gap-2">
            {unpaidReady || payFirst ? <Button className="flex-1" onClick={() => setPay(o)} data-testid={`button-order-pay-${o.id}`}>Take payment</Button>
              : <Button className="flex-1" disabled={act.isPending} onClick={() => act.mutate({ url: url(o, "stage"), body: { stage: n.to }, ok: `${o.orderNo}: ${stageLabel(n.to as any, o.fulfilment)}` })} data-testid={`button-order-next-${o.id}`}>{n.label(o)}</Button>}
            {!o.soldAt && <Button variant="outline" onClick={() => setAsk({ o, what: "cancel" })} data-testid={`button-order-cancel-${o.id}`}>Cancel</Button>}
          </div>}
        {o.soldAt && !o.voidedAt && <ReceiptButtons o={o} setup={setup} />}
      </Card>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2"><Button size="sm" variant={done ? "outline" : "default"} aria-pressed={!done} onClick={() => setDone(false)}>Open orders</Button><Button size="sm" variant={done ? "default" : "outline"} aria-pressed={done} onClick={() => setDone(true)} data-testid="button-finished-orders">Finished</Button><ListSearch list={list} label="Search orders" className="order-none ml-auto min-w-0 flex-1 sm:mr-0 sm:flex-none" /></div>
      {isLoading ? <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-muted-foreground" /> : done
        ? (rows.length ? <div data-long-list className="space-y-3"><div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">{list.rows.map(card)}</div><ListEnd list={list} /></div> : <Card className="p-8 text-center text-sm text-muted-foreground">No finished orders yet.</Card>)
        : <div className="grid items-start gap-4 lg:grid-cols-3">{COLUMNS.map((c) => { const mine = list.matches.filter((o) => o.stage === c.id); return (
          <section key={c.id} className="space-y-3"><h2 className="text-sm font-semibold">{c.title} ({mine.length})</h2>{mine.slice(0, LIST_MAX).map(card)}{mine.length > LIST_MAX && <p className="text-center text-sm text-muted-foreground">First {LIST_MAX} shown. Search to find the others.</p>}{!mine.length && <p className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nothing here.</p>}</section>); })}</div>}

      {pay && <PaymentDialog total={pay.total} order={pay} allowRoom={!!setup?.allowRoomCharge} busy={act.isPending} onClose={() => setPay(null)} onPay={(p) => act.mutate({ url: url(pay, "collect-payment"), body: p, ok: `${pay.orderNo}: payment saved` })} />}
      <Dialog open={!!confirm} onOpenChange={(v) => !v && setConfirm(null)}>
        <DialogContent className="max-w-md">{confirm?.mpesa && <>
          <DialogHeader><DialogTitle>Check M-Pesa {confirm.mpesa.code}</DialogTitle><DialogDescription>{confirm.orderNo} · {confirm.customerName}</DialogDescription></DialogHeader>
          <div className="grid grid-cols-2 gap-1 text-sm"><span className="text-muted-foreground">Amount paid</span><span className="text-right font-semibold">{kes(confirm.mpesa.amount)}</span><span className="text-muted-foreground">Amount due</span><span className="text-right">{kes(confirm.total)}</span></div>
          {!confirm.mpesa.recipientOk && <p className="flex gap-1.5 text-sm text-destructive"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />The message shows a different account from the hotel's. Check carefully.</p>}
          <p className="text-sm">Confirm only after you see this code and amount in the hotel's own M-Pesa or bank messages.</p>
          <DialogFooter className="gap-2"><Button variant="destructive" onClick={() => { setAsk({ o: confirm, what: "reject-payment" }); setConfirm(null); }} data-testid="button-reject-payment"><X className="mr-1 h-4 w-4" />Not received</Button><Button disabled={act.isPending} onClick={() => act.mutate({ url: url(confirm, "confirm-payment"), ok: `${confirm.orderNo}: payment confirmed` })} data-testid="button-confirm-payment"><Check className="mr-1 h-4 w-4" />Money received</Button></DialogFooter>
        </>}</DialogContent>
      </Dialog>
      <Dialog open={!!ask} onOpenChange={(v) => !v && setAsk(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>{ask?.what === "cancel" ? `Cancel ${ask.o.orderNo}?` : "Payment not received"}</DialogTitle><DialogDescription>{ask?.what === "cancel" ? "The items go back on sale and the customer gets this reason by SMS." : "The customer gets this reason by SMS and can pay again."}</DialogDescription></DialogHeader>
          <Label htmlFor="ask-reason">Reason<Req /></Label><Textarea id="ask-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-order-reason" />
          <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setAsk(null)}>Back</Button><Button variant="destructive" disabled={reason.trim().length < 3 || act.isPending} onClick={() => ask && act.mutate({ url: url(ask.o, ask.what), body: { reason }, ok: ask.what === "cancel" ? `${ask.o.orderNo} cancelled` : "Payment rejected" })} data-testid="button-order-reason-ok">{ask?.what === "cancel" ? "Cancel order" : "Reject payment"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!edit} onOpenChange={(v) => !v && setEdit(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{edit?.o.lines.find((l) => l.id === edit.lineId)?.name}</DialogTitle><DialogDescription>Correct the quantity, for example after counting the pages.</DialogDescription></DialogHeader>
          <Label htmlFor="edit-qty">Quantity<Req /></Label><Input id="edit-qty" type="number" inputMode="numeric" min={1} value={edit?.quantity ?? ""} onChange={(e) => setEdit((x) => x && { ...x, quantity: e.target.value })} data-testid="input-edit-qty" />
          <DialogFooter><Button disabled={act.isPending || !(Number(edit?.quantity) > 0)} onClick={() => edit && act.mutate({ url: url(edit.o, "lines"), method: "PATCH", body: { lineId: edit.lineId, quantity: Number(edit.quantity) }, ok: "Quantity changed" })} data-testid="button-save-qty">Save</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
