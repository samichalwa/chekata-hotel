import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Download, Pencil, Phone, Plus, Users } from "lucide-react";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { may, mayOpen, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES, titleCase } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { VISIT_KINDS, type Guest, type GuestPage } from "@shared/guests";

const P = "/api/guests";
const day = (at: number) => formatDate(new Date(at + 108e5).toISOString().slice(0, 10));
const nums = (g: Guest) => g.phones.map((p) => p.phone).join(", ");
const wide = "max-h-[90dvh] max-w-2xl overflow-y-auto";
function useSend(done?: (r: GuestPage) => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { method?: string; url: string; body?: unknown; ok: string }): Promise<GuestPage> => (await apiRequest(v.method ?? "POST", `${P}${v.url}`, v.body ?? {})).json(),
    onSuccess: (r, v) => { queryClient.setQueryData([P, r.id], r); queryClient.invalidateQueries({ queryKey: [P] }); queryClient.invalidateQueries({ queryKey: [`${P}/lookup`] }); toast({ title: v.ok }); done?.(r); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
}

function EditDialog({ g, onClose, onDone }: { g: Guest | null; onClose: () => void; onDone: (id: number) => void }) {
  const [v, setV] = useState({ name: g?.name ?? "", phone: "", email: g?.email ?? "", notes: g?.notes ?? "", offers: g?.offers ?? false }), send = useSend((r) => onDone(r.id));
  const put = (k: "name" | "phone" | "email" | "notes") => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
    <DialogHeader><DialogTitle>{g ? "Change guest" : "Add guest"}</DialogTitle><DialogDescription>{g ? "Names already on bookings and invoices stay as they are." : "Guests who book are added by themselves."}</DialogDescription></DialogHeader>
    <div className="space-y-3">
      {!g && <div className="space-y-1"><Label htmlFor="gu-phone">Phone<Req /></Label><Input id="gu-phone" type="tel" value={v.phone} onChange={put("phone")} data-testid="input-guest-phone" /></div>}
      <div className="space-y-1"><Label htmlFor="gu-name">Name<Req /></Label><Input id="gu-name" value={v.name} onChange={put("name")} data-testid="input-guest-name" /></div>
      <div className="space-y-1"><Label htmlFor="gu-email">Email</Label><Input id="gu-email" type="email" value={v.email} onChange={put("email")} data-testid="input-guest-email" /></div>
      <div className="space-y-1"><Label htmlFor="gu-notes">Notes</Label><Textarea id="gu-notes" rows={3} value={v.notes} onChange={put("notes")} placeholder="e.g. Prefers a quiet room upstairs" data-testid="input-guest-notes" /></div>
      <div className="flex items-center justify-between gap-3 rounded-md border p-3"><Label htmlFor="gu-offers" className="font-normal">The guest agreed to be contacted with offers</Label><Switch id="gu-offers" checked={v.offers} onCheckedChange={(offers) => setV({ ...v, offers })} data-testid="switch-offers" /></div>
    </div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || v.name.trim().length < 2 || (!g && !v.phone.trim())} onClick={() => send.mutate({ method: g ? "PATCH" : "POST", url: g ? `/${g.id}` : "", body: v, ok: "Guest saved" })} data-testid="button-save-guest">Save</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function PhoneDialog({ g, onClose }: { g: GuestPage; onClose: () => void }) {
  const [phone, setPhone] = useState(""), send = useSend(() => setPhone(""));
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>Phone numbers</DialogTitle><DialogDescription>Bookings with any of these numbers are shown for {g.name}.</DialogDescription></DialogHeader>
    <div>{g.phones.map((p) => <div key={p.key} className="flex items-center justify-between gap-2 border-t py-2 text-sm"><span className="tabular-nums">{p.phone}</span>{g.phones.length > 1 && <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate({ url: `/${g.id}/phones/${p.key}/separate`, ok: `${p.phone} now has its own record` })} data-testid={`button-separate-${p.key}`}>Not this guest</Button>}</div>)}</div>
    <div className="flex items-end gap-2"><div className="flex-1 space-y-1"><Label htmlFor="gp-new">Another number</Label><Input id="gp-new" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="input-new-phone" /></div><Button disabled={send.isPending || !phone.trim()} onClick={() => send.mutate({ url: `/${g.id}/phones`, body: { phone }, ok: "Number added" })} data-testid="button-add-phone">Add</Button></div>
  </DialogContent></Dialog>;
}

function JoinDialog({ g, all, onClose }: { g: GuestPage; all: Guest[]; onClose: () => void }) {
  const [q, setQ] = useState(""), [o, setO] = useState<Guest | null>(null), send = useSend(onClose), t = q.trim().toLowerCase(), first = g.name.split(/\s+/)[0].toLowerCase();
  const list = all.filter((x) => x.id !== g.id && (t ? `${x.name} ${nums(x)} ${x.email ?? ""}`.toLowerCase().includes(t) : x.name.toLowerCase().includes(first) || (!!g.email && x.email === g.email))).slice(0, 8);
  return <><Dialog open onOpenChange={(x) => !x && onClose()}><DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
    <DialogHeader><DialogTitle>Join another record</DialogTitle><DialogDescription>Choose the other record of {g.name}. Its numbers and bookings move here.</DialogDescription></DialogHeader>
    <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or phone" data-testid="input-join-search" />
    <div>{list.map((x) => <button key={x.id} type="button" className="hover-elevate flex w-full items-center justify-between gap-3 rounded-md border-t px-2 py-2 text-left text-sm" onClick={() => setO(x)} data-testid={`button-join-${x.id}`}><span className="min-w-0"><span className="block truncate font-medium">{x.name}</span><span className="text-xs text-muted-foreground">{nums(x)}</span></span><span className="whitespace-nowrap text-xs text-muted-foreground">{x.visits} visit{x.visits === 1 ? "" : "s"}</span></button>)}{!list.length && <p className="py-2 text-sm text-muted-foreground">{t ? "No other guest matches that." : "No similar name found. Search above."}</p>}</div>
  </DialogContent></Dialog>
  {o && <AlertDialog open onOpenChange={(x) => !x && setO(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Join these two records?</AlertDialogTitle><AlertDialogDescription>{o.name} ({nums(o)}) becomes part of {g.name} ({nums(g)}). Bookings and payments do not change.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Go back</AlertDialogCancel><AlertDialogAction disabled={send.isPending} onClick={(e) => { e.preventDefault(); send.mutate({ url: `/${g.id}/join`, body: { other: o.id }, ok: "Records joined" }); }} data-testid="button-confirm-join">Join</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>}</>;
}

function Open({ id, all, onClose }: { id: number; all: Guest[]; onClose: () => void }) {
  const { data: g, error } = useQuery<GuestPage>({ queryKey: [P, id], queryFn: async () => (await apiRequest("GET", `${P}/${id}`)).json() }), { data: user } = useCurrentUser(), [, go] = useLocation(), [dialog, setDialog] = useState<"edit" | "phones" | "join" | null>(null), write = may(user, "ACC019");
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}>
    <DialogHeader><DialogTitle>{g?.name ?? "Guest"}</DialogTitle><DialogDescription>{g ? [nums(g), g.email].filter(Boolean).join(", ") : error ? errText(error) : "Loading…"}</DialogDescription></DialogHeader>
    {g && <>
      <div className="grid grid-cols-3 gap-2 rounded-md bg-muted/50 p-3 text-sm">{([["Visits", String(g.visits), "visits"], ["Total spent", formatKES(g.spent), "spent"], ["Money owed", formatKES(g.due), "due"]] as const).map(([l, v, k]) => <div key={k}><div className="text-xs text-muted-foreground">{l}</div><div className={`font-semibold tabular-nums ${k === "due" && g.due > 0.5 ? "text-destructive" : ""}`} data-testid={`text-guest-${k}`}>{v}</div></div>)}</div>
      {g.notes && <p className="whitespace-pre-line rounded-md border p-3 text-sm" data-testid="text-guest-notes">{g.notes}</p>}
      <p className="text-xs text-muted-foreground">{g.offers ? `Agreed to be contacted with offers${g.offersAt ? ` on ${day(g.offersAt)}, recorded by ${g.offersBy}` : ""}.` : "Has not agreed to be contacted with offers."}</p>
      {write && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => setDialog("edit")} data-testid="button-edit-guest"><Pencil className="mr-1 h-4 w-4" />Change</Button><Button size="sm" variant="outline" onClick={() => setDialog("phones")} data-testid="button-guest-phones"><Phone className="mr-1 h-4 w-4" />Phone numbers</Button>{may(user, "ACC020") && <Button size="sm" variant="outline" onClick={() => setDialog("join")} data-testid="button-join-guest"><Users className="mr-1 h-4 w-4" />Join another record</Button>}</div>}
      <div>{g.history.map((v, i) => { const page = v.link.split("?")[0], can = mayOpen(user, page); return <div key={i} className={`flex items-start justify-between gap-3 border-t py-2 text-sm ${v.cancelled ? "opacity-60" : ""}`} data-testid={`row-visit-${i}`}>
        <div className="min-w-0">{can ? <button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => go(v.link)}>{v.what}</button> : <span className="font-medium">{v.what}</span>}
          <div className="text-xs text-muted-foreground">{VISIT_KINDS[v.kind]}, {formatDate(v.from)}{v.to ? ` to ${formatDate(v.to)}` : ""}, {titleCase(v.status)}{v.note ? `. ${v.note}` : ""}</div></div>
        <div className="shrink-0 text-right tabular-nums">{formatKES(v.total)}{v.due > 0.5 && <div className="text-xs text-destructive">{formatKES(v.due)} owed</div>}</div></div>; })}{!g.history.length && <p className="border-t py-3 text-sm text-muted-foreground">No bookings yet.</p>}</div>
    </>}
    {g && dialog === "edit" && <EditDialog g={g} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}{g && dialog === "phones" && <PhoneDialog g={g} onClose={() => setDialog(null)} />}{g && dialog === "join" && <JoinDialog g={g} all={all} onClose={() => setDialog(null)} />}
  </DialogContent></Dialog>;
}

const SHOW = { all: "All guests", owing: "Owing money", coming: "Coming soon", offers: "Agreed to offers" } as const;
export default function GuestsPage() {
  const { data, error } = useQuery<Guest[]>({ queryKey: [P] }), { data: user } = useCurrentUser(), [open, setOpen] = useState<number | null>(null), [add, setAdd] = useState(false), [q, setQ] = useState(""), [show, setShow] = useState<keyof typeof SHOW>("all"), [max, setMax] = useState(60);
  const t = q.trim().toLowerCase(), digits = t.replace(/\D/g, ""), list = (data ?? []).filter((g) => (show === "all" || (show === "owing" ? g.due > 0.5 : show === "coming" ? !!g.next : g.offers)) && (!t || `${g.name} ${g.email ?? ""}`.toLowerCase().includes(t) || (digits.length > 2 && g.phones.some((p) => p.key.includes(digits.replace(/^(254|0)/, ""))))));
  return <div className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Guests" description="Everyone who has booked, with their visits and payments" action={may(user, "ACC019") ? <Button onClick={() => setAdd(true)} data-testid="button-add-guest"><Plus className="mr-1 h-4 w-4" />Add guest</Button> : undefined} />
    <div className="flex flex-wrap gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone or email" className="w-full sm:w-72" data-testid="input-search-guests" />
      <Select value={show} onValueChange={(v) => setShow(v as keyof typeof SHOW)}><SelectTrigger className="w-44" aria-label="Show" data-testid="select-show"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SHOW).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select>
      {show === "offers" && list.length > 0 && <Button variant="outline" asChild><a href={`${P}/offers.csv`} data-testid="button-offers-list"><Download className="mr-1 h-4 w-4" />Download list</a></Button>}</div>
    {!data ? <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card> : !list.length ? <Card className="p-6 text-sm text-muted-foreground">{data.length ? "No guest matches that." : "No guests yet. They appear here once a booking has a phone number."}</Card>
      : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{list.slice(0, max).map((g) => <Card key={g.id} role="button" tabIndex={0} className="hover-elevate cursor-pointer space-y-2 p-4" onClick={() => setOpen(g.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(g.id); }} data-testid={`card-guest-${g.id}`}>
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold">{g.name}</div><div className="truncate text-xs text-muted-foreground">{nums(g)}</div></div>{g.due > 0.5 && <Badge variant="secondary" className="shrink-0 whitespace-nowrap">Owes {formatKES(g.due)}</Badge>}</div>
        <div className="flex justify-between gap-2 text-sm"><span className="text-muted-foreground">{g.next ? `Coming ${formatDate(g.next)}` : g.last ? `Last came ${formatDate(g.last)}` : "Not visited yet"}</span><span className="whitespace-nowrap">{g.visits} visit{g.visits === 1 ? "" : "s"}</span></div>
      </Card>)}</div>}
    {list.length > max && <Button variant="outline" onClick={() => setMax(max + 60)}>Show more</Button>}
    {add && <EditDialog g={null} onClose={() => setAdd(false)} onDone={(id) => { setAdd(false); setOpen(id); }} />}{open !== null && <Open id={open} all={data ?? []} onClose={() => setOpen(null)} />}
  </div>;
}
