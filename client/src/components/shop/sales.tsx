import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { canAccess, permissionsOf, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText, kes, plural, refreshShop, send, when, type TillSetup } from "@/lib/shop";
import { SHOP_METHOD_LABEL, type ShopOrder } from "@shared/shop";
import { ReceiptButtons } from "./payment";

const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

export function Sales() {
  const { toast } = useToast();
  const { data: user } = useCurrentUser();
  const canVoid = canAccess(user, "shop") || permissionsOf(user).includes("shop:voids");
  const [from, setFrom] = useState(today), [to, setTo] = useState(today), [q, setQ] = useState("");
  const wrong = !!from && !!to && from > to;
  const { data: rows = [], isLoading, error } = useQuery<ShopOrder[]>({ queryKey: [`/api/shop/sales?${new URLSearchParams({ from, to, q })}`], enabled: !wrong });
  const { data: setup } = useQuery<TillSetup>({ queryKey: ["/api/shop/till-setup"] });
  const [open, setOpen] = useState<ShopOrder | null>(null);
  const [voiding, setVoiding] = useState(false), [reason, setReason] = useState(""), [free, setFree] = useState(false);
  const close = () => { setOpen(null); setVoiding(false); setReason(""); setFree(false); };
  const doVoid = useMutation({
    mutationFn: () => send("POST", `/api/shop/sales/${open!.id}/void`, { reason, freeReference: free }),
    onSuccess: () => { refreshShop(); close(); toast({ title: "Sale voided", description: "The goods are back in stock." }); },
    onError: (e) => toast({ title: "Sale not voided", description: errText(e), variant: "destructive" }),
  });
  const good = rows.filter((o) => !o.voidedAt), sum = good.reduce((a, o) => a + o.total, 0);
  const status = (o: ShopOrder) => o.voidedAt ? <Badge variant="destructive">Voided</Badge> : <span>{SHOP_METHOD_LABEL[o.payMethod ?? ""]}</span>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label htmlFor="s-from">From</Label><Input id="s-from" type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="s-to">To</Label><Input id="s-to" type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <div className="min-w-48 flex-1 space-y-1"><Label htmlFor="s-q">Find</Label><Input id="s-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Sale number, customer or payment code" data-testid="input-sales-search" /></div>
      </div>
      {wrong && <p className="text-sm text-destructive">The first date must be before the last date.</p>}
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      <p className="text-sm" data-testid="text-sales-total"><b>{plural(good.length, "sale")}</b> for <b>{kes(sum)}</b>{rows.length > good.length ? `, ${rows.length - good.length} voided` : ""}{rows.length === 500 ? " (first 500 shown; choose fewer days)" : ""}</p>
      <Card className="overflow-x-auto p-0"><Table>
        <TableHeader><TableRow><TableHead>Sale</TableHead><TableHead className="hidden sm:table-cell">Customer</TableHead><TableHead className="hidden md:table-cell">Items</TableHead><TableHead>Paid by</TableHead><TableHead className="text-right">Total</TableHead></TableRow></TableHeader>
        <TableBody>
          {!rows.length && <TableRow><TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">{isLoading ? "Loading…" : "No sales found."}</TableCell></TableRow>}
          {rows.map((o) => <TableRow key={o.id} className="cursor-pointer" onClick={() => setOpen(o)} data-testid={`row-sale-${o.id}`}>
            <TableCell><button type="button" className="text-left font-medium underline-offset-2 hover:underline">{o.orderNo}</button><div className="text-xs text-muted-foreground">{when(o.soldAt)}</div></TableCell>
            <TableCell className="hidden sm:table-cell"><div>{o.customerName ?? "Walk-in"}{o.roomName && <div className="text-xs text-muted-foreground">{o.roomName}</div>}</div></TableCell>
            <TableCell className="hidden max-w-xs truncate text-sm md:table-cell">{o.lines.map((l) => `${l.quantity} ${l.name}`).join(", ")}</TableCell>
            <TableCell className="text-sm"><div>{status(o)}{o.paymentReference && <div className="text-xs text-muted-foreground">{o.paymentReference}</div>}</div></TableCell>
            <TableCell className={`text-right tabular-nums ${o.voidedAt ? "text-muted-foreground line-through" : "font-medium"}`}>{kes(o.total)}</TableCell></TableRow>)}
        </TableBody></Table></Card>
      <Dialog open={!!open} onOpenChange={(v) => !v && close()}><DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">{open && <>
        <DialogHeader><DialogTitle>{open.orderNo}</DialogTitle><DialogDescription>{when(open.soldAt)} · {open.soldBy} · {open.channel === "online" ? "Online order" : "Shop counter"}</DialogDescription></DialogHeader>
        <div className="space-y-1 text-sm"><p>{open.customerName ?? "Walk-in customer"}{open.roomName ? ` · ${open.roomName}` : ""}</p>
          {open.lines.map((l) => <div key={l.id} className="flex justify-between gap-2"><span>{l.quantity} × {l.name}</span><span className="tabular-nums">{kes(l.amount)}</span></div>)}
          {open.deliveryFee > 0 && <div className="flex justify-between"><span>Room delivery</span><span>{kes(open.deliveryFee)}</span></div>}
          <div className="flex justify-between border-t border-border pt-1 font-semibold"><span>{open.voidedAt ? "Total (voided)" : SHOP_METHOD_LABEL[open.payMethod ?? ""]}</span><span className="tabular-nums">{kes(open.total)}</span></div>
          {open.voidedAt && <p className="text-destructive">Voided by {open.voidedBy}, {when(open.voidedAt)}: {open.voidReason}</p>}</div>
        {!voiding ? <div className="flex flex-wrap gap-2">{!open.voidedAt && <ReceiptButtons o={open} setup={setup} />}{!open.voidedAt && canVoid && <Button variant="outline" onClick={() => setVoiding(true)} data-testid="button-void-sale">Void sale</Button>}</div>
          : <div className="space-y-3"><div className="space-y-1.5"><Label htmlFor="v-reason">Why is this sale being voided?</Label><Textarea id="v-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-void-reason" /></div>
            {open.paymentReference && <label className="flex items-start gap-2 text-sm"><Checkbox checked={free} onCheckedChange={(v) => setFree(v === true)} className="mt-0.5" data-testid="checkbox-free-reference" /><span>Entered by mistake: let {open.paymentReference} be used on the correct sale.</span></label>}
            <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setVoiding(false)}>Back</Button><Button variant="destructive" disabled={reason.trim().length < 3 || doVoid.isPending} onClick={() => doVoid.mutate()} data-testid="button-void-confirm">Void {kes(open.total)}</Button></DialogFooter></div>}
      </>}</DialogContent></Dialog>
    </div>
  );
}
