import { CancelSum, cancelCredit, useCancellations } from "@/components/cancel-booking";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Mail, MessageCircle, Pencil, Plus, Undo2, X } from "lucide-react";
import { BookingLinesEditor, NOTHING, newDraft, toLines, type Draft } from "@/components/booking-lines";
import { CreditNoteDialog } from "@/components/credit-note-dialog";
import { CompanyCharge, OnAccount, useCompanyLinks } from "@/components/company-charge";
import { RecordPaymentButton } from "@/components/record-payment-button";
import { GuestHint } from "@/components/guest-hint";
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
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES, titleCase } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { buildDocumentPdfUrl, buildWhatsAppLink } from "@/lib/whatsapp";
import { PAYERS, type Group, type GroupRoom, type Payer } from "@shared/booking-lines";
import { firstName } from "@shared/names";

const P = "/api/booking-groups";
const KEYS = [["/api/cancellations"], [P], ["/api/accommodation-bookings"], ["/api/facility-bookings"], ["/api/documents"], ["/api/customer-invoices"]];
const refresh = () => KEYS.forEach((k) => queryClient.invalidateQueries({ queryKey: k }));
function useSend(done?: (r: any) => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { method?: string; url: string; body?: unknown; ok?: string }) => (await apiRequest(v.method ?? "POST", `${P}${v.url}`, v.body ?? {})).json(),
    onSuccess: (r, v) => { refresh(); if (v.ok) toast({ title: v.ok }); done?.(r); },
    onError: (e) => { refresh(); toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });
}
const dates = (g: Group) => (!g.first ? "" : g.first === g.last ? formatDate(g.first) : `${formatDate(g.first)} to ${formatDate(g.last!)}`);
type Contact = { name: string; contact: string; phone: string; email: string; notes: string; payer: Payer };
const BLANK: Contact = { name: "", contact: "", phone: "", email: "", notes: "", payer: "group" };

function Details({ v, set, fresh }: { v: Contact; set: (c: Contact) => void; fresh?: boolean }) {
  const put = (k: keyof Contact) => (e: { target: { value: string } }) => set({ ...v, [k]: e.target.value });
  return <div className="grid gap-3 sm:grid-cols-2">
    <div className="space-y-1"><Label htmlFor="gr-name">Group name<Req /></Label><Input id="gr-name" value={v.name} onChange={put("name")} placeholder="e.g. Otieno wedding" data-testid="input-group-name" /></div>
    <div className="space-y-1"><Label htmlFor="gr-contact">Contact person<Req /></Label><Input id="gr-contact" value={v.contact} onChange={put("contact")} data-testid="input-group-contact" /></div>
    <div className="space-y-1"><Label htmlFor="gr-phone">Phone{!v.email && <Req />}</Label><Input id="gr-phone" type="tel" value={v.phone} onChange={put("phone")} data-testid="input-group-phone" />{fresh && <GuestHint phone={v.phone} name={v.contact} email={v.email} onFill={(g) => set({ ...v, ...(g.name !== undefined ? { contact: g.name } : {}), ...(g.email !== undefined ? { email: g.email } : {}) })} />}</div>
    <div className="space-y-1"><Label htmlFor="gr-email">Email{!v.phone && <Req />}</Label><Input id="gr-email" type="email" value={v.email} onChange={put("email")} data-testid="input-group-email" /></div>
    <div className="space-y-1 sm:col-span-2"><Label htmlFor="gr-payer">Who pays<Req /></Label><Select value={v.payer} onValueChange={(p) => set({ ...v, payer: p as Payer })}><SelectTrigger id="gr-payer" data-testid="select-payer"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(PAYERS).map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent></Select></div>
    <div className="space-y-1 sm:col-span-2"><Label htmlFor="gr-notes">Notes</Label><Textarea id="gr-notes" rows={2} value={v.notes} onChange={put("notes")} /></div>
  </div>;
}
const wide = "max-h-[90dvh] max-w-3xl overflow-y-auto";
const okDetails = (v: Contact) => v.name.trim().length > 1 && v.contact.trim().length > 1 && !!(v.phone.trim() || v.email.trim());

function NewDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const [v, setV] = useState<Contact>(BLANK), [lines, setLines] = useState<Draft[]>(() => [newDraft("room")]), [priced, setPriced] = useState(NOTHING), send = useSend((r) => onDone(r.id));
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}>
    <DialogHeader><DialogTitle>New group booking</DialogTitle><DialogDescription>Everything is booked together. The contact person gets one invoice.</DialogDescription></DialogHeader>
    <Details v={v} set={setV} fresh /><BookingLinesEditor value={lines} onChange={setLines} onPriced={setPriced} guestNames />
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || !priced.ready || !okDetails(v)} onClick={() => send.mutate({ url: "", body: { ...v, lines: toLines(lines) }, ok: "Group booked" })} data-testid="button-save-group">{send.isPending ? "Saving…" : "Book the group"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
function EditDialog({ g, onClose }: { g: Group; onClose: () => void }) {
  const [v, setV] = useState<Contact>({ name: g.name, contact: g.contact, phone: g.phone ?? "", email: g.email ?? "", notes: g.notes ?? "", payer: g.payer }), send = useSend(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}><DialogHeader><DialogTitle>Edit group details</DialogTitle><DialogDescription>{g.number}</DialogDescription></DialogHeader><Details v={v} set={setV} />
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || !okDetails(v)} onClick={() => send.mutate({ method: "PATCH", url: `/${g.id}`, body: v, ok: "Saved" })} data-testid="button-save-details">Save</Button></DialogFooter></DialogContent></Dialog>;
}
function AddDialog({ g, onClose }: { g: Group; onClose: () => void }) {
  const [lines, setLines] = useState<Draft[]>([]), [priced, setPriced] = useState(NOTHING), send = useSend(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}><DialogHeader><DialogTitle>Add to {g.name}</DialogTitle><DialogDescription>Added to the group's invoice.</DialogDescription></DialogHeader><BookingLinesEditor value={lines} onChange={setLines} onPriced={setPriced} guestNames />
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || !priced.ready} onClick={() => send.mutate({ url: `/${g.id}/lines`, body: { lines: toLines(lines) }, ok: "Added" })} data-testid="button-save-lines">Add to the group</Button></DialogFooter></DialogContent></Dialog>;
}
function GuestDialog({ g, r, onClose }: { g: Group; r: GroupRoom; onClose: () => void }) {
  const [name, setName] = useState(r.guestName === g.name ? "" : r.guestName), [phone, setPhone] = useState(r.guestPhone ?? ""), [guests, setGuests] = useState(String(r.guests)), send = useSend(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>Guest in {r.room}</DialogTitle><DialogDescription>{formatDate(r.checkIn)} to {formatDate(r.checkOut)}</DialogDescription></DialogHeader>
    <div className="space-y-3"><div className="space-y-1"><Label htmlFor="gu-name">Guest name<Req /></Label><Input id="gu-name" value={name} onChange={(e) => setName(e.target.value)} data-testid="input-guest-name" /></div>
      <div className="space-y-1"><Label htmlFor="gu-phone">Phone</Label><Input id="gu-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="gu-n">Guests<Req /></Label><Select value={guests} onValueChange={setGuests}><SelectTrigger id="gu-n"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="1">1</SelectItem><SelectItem value="2">2</SelectItem></SelectContent></Select></div></div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || name.trim().length < 2} onClick={() => send.mutate({ method: "PATCH", url: `/${g.id}/rooms/${r.id}`, body: { guestName: name, guestPhone: phone, guests: Number(guests) }, ok: "Guest saved" })} data-testid="button-save-guest">Save</Button></DialogFooter></DialogContent></Dialog>;
}

type Ask = { check?: string; title: string; text: string; url: string; ok: string; button: string };
const State = ({ s }: { s: string }) => <Badge variant={s === "cancelled" ? "outline" : s === "pending_payment" ? "secondary" : "default"}>{titleCase(s)}</Badge>;
function Row({ title, sub, total, due, off, children }: { title: React.ReactNode; sub: string; total: number; due: number; off: boolean; children?: React.ReactNode }) {
  return <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-2 text-sm ${off ? "text-muted-foreground" : ""}`}>
    <div className="min-w-0 flex-1 basis-48"><div className="font-medium">{title}</div><div className="text-xs text-muted-foreground">{sub}</div></div>
    <div className="text-right tabular-nums"><div className={off ? "line-through" : ""}>{formatKES(total)}</div>{!off && <div className="text-xs text-muted-foreground">{due > 0.5 ? `${formatKES(due)} due` : "Paid"}</div>}</div>
    <div className="flex items-center gap-1">{children}</div>
  </div>;
}

function Open({ g, onClose }: { g: Group; onClose: () => void }) {
  const { data: user } = useCurrentUser(), { toast } = useToast(), edit = may(user, "ACC015"), money = may(user, "ACC016"), undo = may(user, "ACC017");
  const ended = useCancellations("group_extra"), onAccount = useCompanyLinks("group").get(g.id);
  const [dialog, setDialog] = useState<"edit" | "add" | null>(null), [guest, setGuest] = useState<GroupRoom | null>(null), [ask, setAsk] = useState<Ask | null>(null), send = useSend(() => setAsk(null));
  const whats = useMutation({ mutationFn: async () => (await apiRequest("POST", `${P}/${g.id}/invoice`, {})).json(), onSuccess: (d: any) => {
    const link = buildWhatsAppLink(g.phone, `Hi ${firstName(g.contact)}, here is the invoice for ${g.name} (${g.number}). ${g.due > 0.5 ? `Balance: ${formatKES(g.due)}.` : "It is paid in full."} ${buildDocumentPdfUrl(d.id, d.publicToken)}`, user?.environment); if (link) window.location.assign(link);
  }, onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }) });
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}>
    <DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2">{g.name}{g.cancelled && <Badge variant="outline">Cancelled</Badge>}</DialogTitle><DialogDescription>{g.number}. {[g.contact, g.phone, g.email].filter(Boolean).join(", ")}. {PAYERS[g.payer]}.</DialogDescription></DialogHeader>
    {g.notes && <p className="text-sm">{g.notes}</p>}<OnAccount l={onAccount} />
    <div className="grid grid-cols-3 gap-2 rounded-md bg-muted p-3 text-sm">{([["Total", g.total], ["Paid", g.paid], ["Balance", g.due]] as const).map(([k, x]) => <div key={k}><div className="text-xs text-muted-foreground">{k}</div><div className="font-semibold tabular-nums" data-testid={`text-group-${k.toLowerCase()}`}>{formatKES(x)}</div></div>)}</div>
    {g.guestsOwe > 0.5 && <p className="text-sm text-muted-foreground">Guests also owe {formatKES(g.guestsOwe)} for their own extras. That is paid on each room booking.</p>}
    {g.onCancelled > 0.5 && <div className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"><span className="flex-1 basis-56">{formatKES(g.onCancelled)} is due back on something now cancelled. Issue a credit note on it to refund the money or keep it as a deposit.</span>{money && g.due > 0.5 && <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate({ url: `/${g.id}/use-cancelled`, ok: "Moved to the rest of the group" })} data-testid="button-use-cancelled">Use it for the rest of the group</Button>}</div>}
    <div className="flex flex-wrap gap-2">
      {money && !g.cancelled && <RecordPaymentButton endpoint={`${P}/${g.id}/record-payment`} due={g.due} guestName={g.name} summary={`${g.number}, ${g.contact}`} testId="group" invalidate={KEYS} />}
      {!g.cancelled && <CompanyCharge kind="group" id={g.id} due={g.due} what={g.name} link={onAccount} wide />}
      {(edit || money) && !g.cancelled && g.email && <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate({ url: `/${g.id}/invoice`, body: { email: true }, ok: "Invoice emailed" })} data-testid="button-email-invoice"><Mail className="mr-1 h-4 w-4" />Email invoice</Button>}
      {(edit || money) && !g.cancelled && g.phone && <Button size="sm" variant="outline" disabled={whats.isPending} onClick={() => whats.mutate()} data-testid="button-whatsapp-invoice"><MessageCircle className="mr-1 h-4 w-4" />WhatsApp invoice</Button>}
      {g.rooms.length > 0 && <Button size="sm" variant="outline" asChild><a href={`${P}/${g.id}/rooms/pdf`} target="_blank" rel="noreferrer" data-testid="link-room-list"><FileText className="mr-1 h-4 w-4" />Room list</a></Button>}
      {edit && !g.cancelled && <Button size="sm" variant="outline" onClick={() => setDialog("add")} data-testid="button-add-lines"><Plus className="mr-1 h-4 w-4" />Add</Button>}
      {edit && <Button size="sm" variant="outline" onClick={() => setDialog("edit")} data-testid="button-edit-group"><Pencil className="mr-1 h-4 w-4" />Edit</Button>}
      {undo && !g.cancelled && <Button size="sm" variant="outline" className="text-destructive" onClick={() => setAsk({ title: `Cancel ${g.name}?`, text: `Every room, hall and extra is cancelled and becomes free for others.`, check: `group=${g.id}`, url: `/${g.id}/cancel`, ok: "Group cancelled", button: "Cancel the group" })} data-testid="button-cancel-group">Cancel group</Button>}
    </div>
    <div>
      {g.rooms.map((r) => <Row key={`r${r.id}`} title={<span className="flex flex-wrap items-center gap-2">{r.room}<State s={r.status} /></span>} sub={`${r.guestName === g.name ? "No guest name yet" : r.guestName}, ${r.guests} guest${r.guests === 1 ? "" : "s"}. ${formatDate(r.checkIn)} to ${formatDate(r.checkOut)}${r.guestDue > 0.5 ? `. Guest owes ${formatKES(r.guestDue)}` : ""}`} total={r.total - r.credited} due={r.groupDue} off={r.status === "cancelled"}>
        {edit && !["cancelled", "checked_out"].includes(r.status) && <Button size="icon" variant="ghost" title="Guest name" onClick={() => setGuest(r)} data-testid={`button-guest-${r.id}`}><Pencil className="h-4 w-4" /></Button>}</Row>)}
      {g.halls.map((h) => <Row key={`h${h.id}`} title={<span className="flex flex-wrap items-center gap-2">{h.hall}<State s={h.status} /></span>} sub={`${formatDate(h.date)}${h.startTime ? `, ${h.startTime}${h.endTime ? ` to ${h.endTime}` : ""}` : ""}`} total={h.total - h.credited} due={h.due} off={h.status === "cancelled"} />)}
      {g.extras.map((x) => <Row key={`x${x.id}`} title={<span className="flex flex-wrap items-center gap-2">{x.description}{x.status === "cancelled" && <State s="cancelled" />}</span>} sub={`${formatDate(x.date)}, ${x.quantity} at ${formatKES(x.price)}`} total={x.total - x.credited} due={x.due} off={x.status === "cancelled"}>
        {undo && x.total - x.credited > 0.004 && x.paid > 0 && <CreditNoteDialog endpoint={`${P}/${g.id}/extras/${x.id}/credit-note`} invalidateKeys={KEYS} maxAmount={x.total - x.credited} paid={x.paid} suggest={x.status === "cancelled" ? cancelCredit(ended.get(x.id), { totalAmount: x.total, creditedAmount: x.credited, amountPaid: x.paid }) : undefined} recipientName={g.contact} recipientPhone={g.phone} trigger={<Button size="icon" variant="ghost" title="Issue credit note" data-testid={`button-credit-extra-${x.id}`}><Undo2 className="h-4 w-4" /></Button>} />}
        {undo && x.status !== "cancelled" && <Button size="icon" variant="ghost" title="Cancel this extra" onClick={() => setAsk({ title: `Cancel ${x.description}?`, text: `It comes off the group's bill.`, check: `kind=group_extra&id=${x.id}`, url: `/${g.id}/extras/${x.id}/cancel`, ok: "Extra cancelled", button: "Cancel this extra" })} data-testid={`button-cancel-extra-${x.id}`}><X className="h-4 w-4" /></Button>}</Row>)}
    </div>
    <p className="text-xs text-muted-foreground">Check in, check out and cancel one room under Room bookings, and one hall under Conference & events.</p>
    {dialog === "edit" && <EditDialog g={g} onClose={() => setDialog(null)} />}{dialog === "add" && <AddDialog g={g} onClose={() => setDialog(null)} />}{guest && <GuestDialog g={g} r={guest} onClose={() => setGuest(null)} />}
    {ask && <AlertDialog open onOpenChange={(o) => !o && setAsk(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{ask.title}</AlertDialogTitle><AlertDialogDescription>{ask.text}{ask.check && <CancelSum query={ask.check} />}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Go back</AlertDialogCancel><AlertDialogAction disabled={send.isPending} onClick={(e) => { e.preventDefault(); send.mutate({ url: ask.url, ok: ask.ok }); }} data-testid="button-confirm-ask">{ask.button}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>}
  </DialogContent></Dialog>;
}

export default function GroupsPage() {
  const { data, error } = useQuery<Group[]>({ queryKey: [P] }), { data: user } = useCurrentUser(), [open, setOpen] = useState<number | null>(() => Number(new URLSearchParams(window.location.search).get("open")) || null), [add, setAdd] = useState(false), [q, setQ] = useState("");
  // Kept in the address until the group is closed, so a reload opens it again.
  const close = () => { setOpen(null); if (window.location.search) history.replaceState(history.state, "", window.location.pathname + window.location.hash); };
  const shown = (data ?? []).filter((g) => `${g.name} ${g.contact} ${g.phone ?? ""} ${g.number}`.toLowerCase().includes(q.trim().toLowerCase())), g = data?.find((x) => x.id === open);
  return <div className="space-y-4 p-4 sm:p-6">
    <PageHeader title="Group bookings" description="Rooms, halls and meals for one group, on one invoice" action={may(user, "ACC015") ? <Button onClick={() => setAdd(true)} data-testid="button-new-group"><Plus className="mr-1 h-4 w-4" />New group</Button> : undefined} />
    {(data?.length ?? 0) > 5 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search group, contact or number" className="max-w-sm" />}
    {!data ? <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card> : !shown.length ? <Card className="p-6 text-sm text-muted-foreground">{q ? "No group matches that." : "No group bookings yet."}</Card>
      : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{shown.map((x) => <Card key={x.id} role="button" tabIndex={0} className="hover-elevate cursor-pointer space-y-2 p-4" onClick={() => setOpen(x.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(x.id); }} data-testid={`card-group-${x.id}`}>
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold">{x.name}</div><div className="text-xs text-muted-foreground">{x.number}, {x.contact}</div></div><Badge className="shrink-0 whitespace-nowrap" variant={x.cancelled ? "outline" : x.due > 0.5 ? "secondary" : "default"}>{x.cancelled ? "Cancelled" : x.due > 0.5 ? (x.paid > 0 ? "Part paid" : "Unpaid") : "Paid"}</Badge></div>
        <div className="text-sm">{[[x.rooms, "room"], [x.halls, "hall"], [x.extras, "extra"]].map(([l, w]) => { const k = (l as { status: string }[]).filter((y) => y.status !== "cancelled").length; return k ? `${k} ${w}${k === 1 ? "" : "s"}` : ""; }).filter(Boolean).join(", ") || "Everything cancelled"}</div>
        <div className="flex justify-between gap-2 text-sm"><span className="text-muted-foreground">{dates(x)}</span><span className="whitespace-nowrap font-medium tabular-nums">{x.due > 0.5 ? `${formatKES(x.due)} due` : formatKES(x.total)}</span></div>
      </Card>)}</div>}
    {add && <NewDialog onClose={() => setAdd(false)} onDone={(id) => { setAdd(false); setOpen(id); }} />}{g && <Open g={g} onClose={close} />}
  </div>;
}
