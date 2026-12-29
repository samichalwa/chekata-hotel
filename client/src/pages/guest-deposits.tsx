import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Receipt, Undo2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatKES } from "@/lib/format";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { ListSearch, nothingFound, useLongList } from "@/components/long-list";

type Move = { id: number; kind: "use" | "refund"; amount: number; target: string | null; reason: string | null; by: string; at: number };
type Deposit = { id: number; number: string; guestName: string; phone: string | null; source: string; about: string | null; amount: number; used: number; refunded: number; held: number; method: string; reference: string | null; createdAt: number; documentId: number | null; token: string | null; cancelled: boolean; reservationDate: string | null; moves: Move[] };
const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });

/** Table deposits and money paid above the amount due: held, used on a bill, or refunded. */
export function GuestDeposits() {
  const { data: user } = useCurrentUser();
  const { data, isLoading } = useQuery<{ banks: { id: number; name: string }[]; items: Deposit[] }>({ queryKey: ["/api/guest-deposits"] });
  const [open, setOpen] = useState<Deposit | null>(null);
  const items = data?.items ?? [], held = items.reduce((t, d) => t + d.held, 0);
  const list = useLongList(items, (d) => [d.number, d.guestName, d.phone, d.reference, d.about]);
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Held now: <span className="font-semibold text-foreground tabular-nums" data-testid="text-deposits-held">{formatKES(held)}</span>. A deposit comes off the guest's bar or restaurant bill automatically (same phone number, or the reserved table once seated), or is refunded here.</p>
      <Card>
        {items.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">No deposits yet.</div> : <>
          <div className="flex p-3 empty:hidden"><ListSearch list={list} label="Search deposits" /></div>
          <div className="overflow-x-auto"><Table>
            <TableHeader><TableRow><TableHead>Deposit</TableHead><TableHead>Guest</TableHead><TableHead>For</TableHead><TableHead className="text-right">Received</TableHead><TableHead className="text-right">Held</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((d) => (
                <TableRow key={d.id} data-testid={`row-deposit-${d.id}`}>
                  <TableCell className="whitespace-nowrap font-medium">{d.number}<div className="text-xs font-normal text-muted-foreground">{day(d.createdAt)}</div></TableCell>
                  <TableCell>{d.guestName}<div className="text-xs text-muted-foreground">{d.phone ?? "No phone"}</div></TableCell>
                  <TableCell className="min-w-48">{d.source === "table" ? "Table reservation" : d.source === "movie" ? "Movie snacks" : d.source === "credit" ? "Credit note kept" : "Paid above the amount due"}<div className="text-xs text-muted-foreground">{d.about}{d.reference ? ` · ${d.reference}` : ""}</div>
                    {d.moves.map((m) => <div key={m.id} className="text-xs text-muted-foreground">{m.kind === "use" ? `${formatKES(m.amount)} used on ${m.target}` : `${formatKES(m.amount)} refunded from ${m.target}: ${m.reason}`} · {day(m.at)}</div>)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatKES(d.amount)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{formatKES(d.held)}</TableCell>
                  <TableCell>{d.held > 0 ? (d.cancelled ? <Badge variant="destructive">Refund due</Badge> : <Badge>Held</Badge>) : <Badge variant="secondary">{d.refunded > 0 ? "Refunded" : "Used"}</Badge>}</TableCell>
                  <TableCell><div className="flex justify-end gap-1">
                    {d.documentId && d.token && <Button size="icon" variant="ghost" title="View receipt" asChild><a href={`/api/public/documents/${d.documentId}/pdf?token=${d.token}`} target="_blank" rel="noreferrer"><Receipt className="h-4 w-4" /></a></Button>}
                    {d.held > 0 && may(user, "GEN005") && <Button size="sm" variant="outline" onClick={() => setOpen(d)} data-testid={`button-refund-deposit-${d.id}`}><Undo2 className="h-4 w-4 mr-1" /> Refund</Button>}
                  </div></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table></div>
        </>}
      </Card>
      {open && <RefundDialog d={open} banks={data?.banks ?? []} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RefundDialog({ d, banks, onClose }: { d: Deposit; banks: { id: number; name: string }[]; onClose: () => void }) {
  const { toast } = useToast();
  const [amount, setAmount] = useState(String(d.held)), [bank, setBank] = useState(""), [reason, setReason] = useState(""), [reference, setReference] = useState("");
  const amt = Number(amount), ok = amt > 0 && amt <= d.held + 0.004 && !!bank && reason.trim().length >= 3;
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/guest-deposits/${d.id}/refund`, { amount: amt, bankAccountId: Number(bank), reason: reason.trim(), reference: reference.trim() || null }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/guest-deposits"] }); toast({ title: "Refund recorded" }); onClose(); },
    onError: (e: Error) => toast({ title: "Couldn't record the refund", description: e.message, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Refund {d.number}</DialogTitle><DialogDescription>{d.guestName}{d.phone ? `, ${d.phone}` : ""}. {formatKES(d.held)} held. Send the money first, then record it here.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="rf-amount">Amount refunded (KES)<Req /></Label><Input id="rf-amount" type="number" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="input-refund-amount" />
            {amt > d.held + 0.004 && <p className="text-xs text-destructive">More than the amount held.</p>}</div>
          <div className="space-y-1.5"><Label>Paid from<Req /></Label>
            <Select value={bank} onValueChange={setBank}><SelectTrigger data-testid="select-refund-bank"><SelectValue placeholder="Choose the account" /></SelectTrigger><SelectContent>{banks.map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5"><Label htmlFor="rf-reason">Reason<Req /></Label><Input id="rf-reason" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-refund-reason" /></div>
          <div className="space-y-1.5"><Label htmlFor="rf-ref">Payment reference (optional)</Label><Input id="rf-ref" value={reference} onChange={(e) => setReference(e.target.value.toUpperCase())} placeholder="M-Pesa code or bank ref" data-testid="input-refund-reference" /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ok || save.isPending} onClick={() => save.mutate()} data-testid="button-confirm-refund">{save.isPending ? "Saving…" : "Record refund"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
