import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Req } from "@/components/required";
import { refreshChanges, WaitingChanges } from "@/components/waiting-changes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES, titleCase } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Room } from "@shared/schema";
import { ROOM_PRICE_KINDS, WEEKDAYS, nightRuns, priceWhen, stayTotal, type Night, type RoomPrice, type RoomPriceKind } from "@shared/room-prices";

export const useRoomPrices = () => useQuery<RoomPrice[]>({ queryKey: ["/api/room-prices"] }).data ?? [];

/** The stay night by night, nights at one price together. */
export function StayPrice({ nights }: { nights: Night[] }) {
  return <ul className="space-y-1" data-testid="list-nights">{nightRuns(nights).map((r) => <li key={r.from} className="flex justify-between gap-3"><span className="text-muted-foreground">{r.count} night{r.count === 1 ? "" : "s"} at {formatKES(r.rate)}{r.why ? ` (${r.why})` : ""}</span><span className="tabular-nums">{formatKES(r.amount)}</span></li>)}
    <li className="flex justify-between gap-3 border-t border-border pt-1 font-semibold"><span>{nights.length} night{nights.length === 1 ? "" : "s"}</span><span className="tabular-nums" data-testid="text-stay-total">{formatKES(stayTotal(nights))}</span></li></ul>;
}

function PriceDialog({ price, types, onClose }: { price: RoomPrice | null; types: string[]; onClose: () => void }) {
  const { toast } = useToast(), [f, setF] = useState({ name: price?.name ?? "", roomType: price?.roomType ?? (types.length === 1 ? types[0] : ""), kind: (price?.kind ?? "dates") as RoomPriceKind, startDate: price?.startDate ?? "", endDate: price?.endDate ?? "", weekdays: price?.weekdays ?? [], minNights: price?.minNights ? String(price.minNights) : "", rate: price ? String(price.rate) : "" });
  const put = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }));
  const save = useMutation({
    mutationFn: () => apiRequest(price ? "PATCH" : "POST", `/api/room-prices${price ? `/${price.id}` : ""}`, { ...f, startDate: f.startDate || null, endDate: f.endDate || null, minNights: f.minNights ? Number(f.minNights) : null, rate: Number(f.rate) }),
    onSuccess: () => { refreshChanges(); toast({ title: "Sent for approval", description: "The price is used once it is approved." }); onClose(); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const ready = f.name.trim().length >= 2 && f.roomType && Number(f.rate) > 0 && (f.kind === "dates" ? f.startDate && f.endDate : f.kind === "weekdays" ? f.weekdays.length : Number(f.minNights) >= 2);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
    <DialogHeader><DialogTitle>{price ? "Change price" : "Add price"}</DialogTitle><DialogDescription>Bookings already made keep their price.</DialogDescription></DialogHeader>
    <div className="space-y-4">
      <div className="space-y-1"><Label htmlFor="rp-name">Name<Req /></Label><Input id="rp-name" maxLength={60} placeholder="e.g. Christmas" value={f.name} onChange={(e) => put({ name: e.target.value })} data-testid="input-price-name" /><p className="text-xs text-muted-foreground">Shown on the bill.</p></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="rp-type">Room type<Req /></Label><Select value={f.roomType} onValueChange={(v) => put({ roomType: v })}><SelectTrigger id="rp-type" data-testid="select-price-type"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{types.map((t) => <SelectItem key={t} value={t}>{titleCase(t)}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label htmlFor="rp-kind">Applies to<Req /></Label><Select value={f.kind} onValueChange={(v) => put({ kind: v as RoomPriceKind })}><SelectTrigger id="rp-kind" data-testid="select-price-kind"><SelectValue /></SelectTrigger><SelectContent>{(Object.keys(ROOM_PRICE_KINDS) as RoomPriceKind[]).map((k) => <SelectItem key={k} value={k}>{ROOM_PRICE_KINDS[k]}</SelectItem>)}</SelectContent></Select></div>
      </div>
      {f.kind === "dates" && <div className="grid grid-cols-2 gap-4"><div className="min-w-0 space-y-1"><Label htmlFor="rp-from">First night<Req /></Label><Input id="rp-from" type="date" className="px-2 text-sm" value={f.startDate} onChange={(e) => put({ startDate: e.target.value, ...(f.endDate && f.endDate < e.target.value ? { endDate: e.target.value } : {}) })} data-testid="input-price-from" /></div><div className="min-w-0 space-y-1"><Label htmlFor="rp-to">Last night<Req /></Label><Input id="rp-to" type="date" className="px-2 text-sm" min={f.startDate} value={f.endDate} onChange={(e) => put({ endDate: e.target.value })} data-testid="input-price-to" /></div></div>}
      {f.kind === "weekdays" && <fieldset className="space-y-2"><legend className="text-sm font-medium">Nights<Req /></legend><div className="grid grid-cols-2 gap-2">{[1, 2, 3, 4, 5, 6, 0].map((d) => <label key={d} className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={f.weekdays.includes(d)} onCheckedChange={(on) => put({ weekdays: on ? [...f.weekdays, d] : f.weekdays.filter((x) => x !== d) })} data-testid={`check-day-${d}`} />{WEEKDAYS[d]}</label>)}</div></fieldset>}
      {f.kind === "stay" && <div className="space-y-1"><Label htmlFor="rp-min">Stays of at least (nights)<Req /></Label><Input id="rp-min" type="number" min={2} max={365} step={1} inputMode="numeric" value={f.minNights} onChange={(e) => put({ minNights: e.target.value })} data-testid="input-price-min" /></div>}
      <div className="space-y-1"><Label htmlFor="rp-rate">Price per night (KES)<Req /></Label><Input id="rp-rate" type="number" min={1} inputMode="decimal" value={f.rate} onChange={(e) => put({ rate: e.target.value })} data-testid="input-price-rate" /></div>
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ready || save.isPending} onClick={() => save.mutate()} data-testid="button-price-save">Send for approval</Button></DialogFooter>
  </DialogContent></Dialog>;
}

export function RoomPricesCard({ rooms }: { rooms: Room[] }) {
  const { data: user } = useCurrentUser(), can = may(user, "ACC011"), prices = useRoomPrices(), { toast } = useToast(), [edit, setEdit] = useState<RoomPrice | "new" | null>(null);
  const types = Array.from(new Set(rooms.map((r) => r.type))).sort();
  const remove = useMutation({ mutationFn: (id: number) => apiRequest("DELETE", `/api/room-prices/${id}`), onSuccess: () => { refreshChanges(); toast({ title: "Sent for approval", description: "The price stays in use until its removal is approved." }); }, onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }) });
  return <div className="space-y-4"><WaitingChanges type="price_change" target="room_price" />
    <Card data-testid="card-room-prices"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-border p-4"><div className="min-w-0"><h2 className="text-lg font-semibold">Prices by date and day</h2><p className="text-sm text-muted-foreground">If two cover one night, chosen dates are used first, then days of the week, then long stay. Other nights use the room's rate.</p></div>
      {can && <Button size="sm" disabled={!types.length} onClick={() => setEdit("new")} data-testid="button-add-price"><Plus className="mr-1 h-4 w-4" />Add price</Button>}</div>
      {prices.length ? <ul className="divide-y divide-border">{prices.map((p) => <li key={p.id} className="flex items-center gap-3 px-4 py-3 text-sm" data-testid={`row-price-${p.id}`}><div className="min-w-0 flex-1"><p className="font-medium">{p.name}</p><p className="text-muted-foreground">{titleCase(p.roomType)}. {priceWhen(p)}</p></div><span className="shrink-0 font-medium tabular-nums">{formatKES(p.rate)}</span>
        {can && <div className="flex shrink-0"><Button size="icon" variant="ghost" title="Edit" aria-label={`Edit ${p.name}`} onClick={() => setEdit(p)}><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" title="Delete" aria-label={`Delete ${p.name}`} disabled={remove.isPending} onClick={() => window.confirm(`Ask to remove ${p.name}?`) && remove.mutate(p.id)}><Trash2 className="h-4 w-4" /></Button></div>}</li>)}</ul>
        : <p className="p-6 text-center text-sm text-muted-foreground">No other prices yet. Every night uses the room's rate.</p>}</Card>
    {edit && <PriceDialog price={edit === "new" ? null : edit} types={types} onClose={() => setEdit(null)} />}</div>;
}
