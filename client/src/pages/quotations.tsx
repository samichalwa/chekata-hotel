import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Check, FileText, Mail, MessageCircle, Pencil, Plus, Trash2, X } from "lucide-react";
import { BookingLinesEditor, NOTHING, newDraft, toDrafts, toLines, type Draft } from "@/components/booking-lines";
import { GuestHint } from "@/components/guest-hint";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { usePageTab } from "@/lib/page-tab";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import { PAYERS, QUOTE_STATUS, type Payer, type Quote, type QuoteSetup } from "@shared/booking-lines";
import { firstName } from "@shared/names";

const P = "/api/quotations";
type List = { quotes: Quote[]; setup: QuoteSetup };
function useSend(done?: (r: any) => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { method?: string; url: string; body?: unknown; ok?: string }) => { const r = await apiRequest(v.method ?? "POST", `${P}${v.url}`, v.body ?? {}); return r.status === 204 ? null : r.json(); },
    onSuccess: (r, v) => { for (const k of [P, `${P}/setup`, "/api/booking-groups", "/api/accommodation-bookings", "/api/facility-bookings"]) queryClient.invalidateQueries({ queryKey: [k] }); if (v.ok) toast({ title: v.ok }); done?.(r); },
    onError: (e) => { queryClient.invalidateQueries({ queryKey: [P] }); toast({ title: "Not done", description: errText(e), variant: "destructive" }); },
  });
}
const plus = (days: number) => new Date(Date.now() + 3 * 3600e3 + days * 86400e3).toISOString().slice(0, 10);
const wide = "max-h-[90dvh] max-w-3xl overflow-y-auto";
const tone = (s: Quote["status"]) => (s === "accepted" ? "default" : s === "sent" ? "secondary" : "outline") as "default";

function QuoteDialog({ q, setup, onClose, onDone }: { q: Quote | null; setup: QuoteSetup; onClose: () => void; onDone: (id: number) => void }) {
  const [v, setV] = useState({ name: q?.name ?? "", title: q?.title ?? "", phone: q?.phone ?? "", email: q?.email ?? "", expiresOn: q && q.expiresOn >= plus(0) ? q.expiresOn : plus(setup.days), notes: q?.notes ?? "", terms: q?.terms ?? setup.terms, payer: (q?.payer ?? "group") as Payer });
  const [lines, setLines] = useState<Draft[]>(() => (q ? toDrafts(q.lines) : [newDraft("room")])), [priced, setPriced] = useState(NOTHING), send = useSend((r) => onDone(r.id));
  const put = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value }), rooms = lines.filter((l) => l.kind === "room").length;
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}>
    <DialogHeader><DialogTitle>{q ? `Change ${q.number}` : "New quotation"}</DialogTitle><DialogDescription>A quotation does not hold the dates. They are booked when the customer accepts.</DialogDescription></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="qu-name">Customer or group<Req /></Label><Input id="qu-name" value={v.name} onChange={put("name")} data-testid="input-quote-name" /></div>
      <div className="space-y-1"><Label htmlFor="qu-title">What it is for<Req /></Label><Input id="qu-title" value={v.title} onChange={put("title")} placeholder="e.g. Two-day staff retreat" data-testid="input-quote-title" /></div>
      <div className="space-y-1"><Label htmlFor="qu-phone">Phone{!v.email && <Req />}</Label><Input id="qu-phone" type="tel" value={v.phone} onChange={put("phone")} data-testid="input-quote-phone" />{!q && <GuestHint phone={v.phone} name={v.name} email={v.email} onFill={(g) => setV({ ...v, ...g })} />}</div>
      <div className="space-y-1"><Label htmlFor="qu-email">Email{!v.phone && <Req />}</Label><Input id="qu-email" type="email" value={v.email} onChange={put("email")} data-testid="input-quote-email" /></div>
      <div className="space-y-1"><Label htmlFor="qu-exp">Valid until<Req /></Label><Input id="qu-exp" type="date" min={plus(0)} value={v.expiresOn} onChange={put("expiresOn")} data-testid="input-quote-expires" /></div>
      {rooms > 0 && lines.length > 1 && <div className="space-y-1 sm:col-span-2"><Label htmlFor="qu-payer">Who pays once booked<Req /></Label><Select value={v.payer} onValueChange={(p) => setV({ ...v, payer: p as Payer })}><SelectTrigger id="qu-payer"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(PAYERS).map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent></Select></div>}
    </div>
    <BookingLinesEditor value={lines} onChange={setLines} onPriced={setPriced} />
    <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="qu-notes">Message to the customer</Label><Textarea id="qu-notes" rows={3} value={v.notes} onChange={put("notes")} /></div><div className="space-y-1"><Label htmlFor="qu-terms">Terms</Label><Textarea id="qu-terms" rows={3} value={v.terms} onChange={put("terms")} /></div></div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || !priced.lines.length || v.name.trim().length < 2 || v.title.trim().length < 2 || !v.expiresOn || !(v.phone.trim() || v.email.trim())} onClick={() => send.mutate({ method: q ? "PUT" : "POST", url: q ? `/${q.id}` : "", body: { ...v, lines: toLines(lines) }, ok: "Quotation saved" })} data-testid="button-save-quote">Save quotation</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function Open({ q, onClose, onEdit }: { q: Quote; onClose: () => void; onEdit: () => void }) {
  const { data: user } = useCurrentUser(), [, go] = useLocation(), write = may(user, "QUO002"), accept = may(user, "QUO003"), [no, setNo] = useState(false), [reason, setReason] = useState(""), send = useSend(), live = q.status === "draft" || q.status === "sent";
  const link = `${window.location.origin}/api/public/quotations/${q.id}/pdf?token=${q.token}${user?.environment === "test" ? "&env=test" : ""}`;
  const whats = buildWhatsAppLink(q.phone, `Hi ${firstName(q.name)}, here is our quotation for ${q.title}. Total: ${formatKES(q.total)}, valid until ${formatDate(q.expiresOn)}. ${link}`, user?.environment);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}>
    <DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2">{q.title}<Badge variant={tone(q.status)}>{QUOTE_STATUS[q.status]}</Badge></DialogTitle><DialogDescription>{q.number}, for {[q.name, q.phone, q.email].filter(Boolean).join(", ")}. {q.status === "expired" ? "Expired on" : "Valid until"} {formatDate(q.expiresOn)}.</DialogDescription></DialogHeader>
    {q.taken.length > 0 && <ul className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" data-testid="text-quote-taken">{q.taken.map((t) => <li key={t}>{t}</li>)}</ul>}
    {q.reason && <p className="text-sm">Declined: {q.reason}</p>}
    {q.booked && <p className="flex flex-wrap items-center gap-2 text-sm">{q.booked.label} made by {q.decidedBy}.<Button size="sm" variant="outline" onClick={() => go(q.booked!.kind === "group" ? `/groups?open=${q.booked!.id}` : q.booked!.kind === "room" ? "/accommodation" : "/facilities")} data-testid="button-open-booking">Open the booking</Button></p>}
    <div>{q.lines.map((l, i) => <div key={i} className="flex justify-between gap-3 border-t py-2 text-sm"><div className="min-w-0"><div className="font-medium">{l.label}</div><div className="text-xs text-muted-foreground">{l.detail}</div></div><div className="whitespace-nowrap tabular-nums">{formatKES(l.amount)}</div></div>)}<div className="flex justify-between border-t py-2 font-semibold"><span>Total</span><span className="tabular-nums" data-testid="text-quote-total">{formatKES(q.total)}</span></div></div>
    {no ? <div className="space-y-2 rounded-md border p-3"><Label htmlFor="qu-why">Why the customer declined</Label><Input id="qu-why" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-decline-reason" /><div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => setNo(false)}>Go back</Button><Button size="sm" disabled={send.isPending} onClick={() => { send.mutate({ url: `/${q.id}/decline`, body: { reason }, ok: "Marked as declined" }); setNo(false); }} data-testid="button-confirm-decline">Mark as declined</Button></div></div>
      : <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" asChild><a href={`${P}/${q.id}/pdf`} target="_blank" rel="noreferrer" data-testid="link-quote-pdf"><FileText className="mr-1 h-4 w-4" />Open PDF</a></Button>
        {write && live && q.email && <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate({ url: `/${q.id}/send`, body: { by: "email" }, ok: "Quotation emailed" })} data-testid="button-email-quote"><Mail className="mr-1 h-4 w-4" />Email it</Button>}
        {write && live && whats && <Button size="sm" variant="outline" asChild><a href={whats} target="_blank" rel="noreferrer" onClick={() => send.mutate({ url: `/${q.id}/send`, body: { by: "whatsapp" } })} data-testid="link-whatsapp-quote"><MessageCircle className="mr-1 h-4 w-4" />WhatsApp</a></Button>}
        {write && q.status !== "accepted" && <Button size="sm" variant="outline" onClick={onEdit} data-testid="button-edit-quote"><Pencil className="mr-1 h-4 w-4" />Change</Button>}
        {write && q.status === "draft" && <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate({ method: "DELETE", url: `/${q.id}`, ok: "Draft deleted" })} data-testid="button-delete-quote"><Trash2 className="mr-1 h-4 w-4" />Delete</Button>}
        {(write || accept) && live && <Button size="sm" variant="outline" onClick={() => setNo(true)} data-testid="button-decline-quote"><X className="mr-1 h-4 w-4" />Declined</Button>}
        {accept && live && <Button size="sm" disabled={send.isPending || q.taken.length > 0} onClick={() => send.mutate({ url: `/${q.id}/accept`, ok: "Accepted and booked" })} data-testid="button-accept-quote"><Check className="mr-1 h-4 w-4" />Accepted, make the booking</Button>}
      </div>}
  </DialogContent></Dialog>;
}

function Setup() {
  const { data } = useQuery<QuoteSetup>({ queryKey: [`${P}/setup`] }), { data: user } = useCurrentUser(), can = may(user, "QUO005"), [days, setDays] = useState(""), [terms, setTerms] = useState(""), send = useSend();
  useEffect(() => { if (data) { setDays(String(data.days)); setTerms(data.terms); } }, [data]);
  return <Card className="max-w-2xl space-y-3 p-4"><div className="space-y-1"><Label htmlFor="qs-days">Days a quotation stays valid<Req /></Label><Input id="qs-days" type="number" min={1} max={365} className="max-w-32" value={days} disabled={!can} onChange={(e) => setDays(e.target.value)} data-testid="input-quote-days" /></div>
    <div className="space-y-1"><Label htmlFor="qs-terms">Standard terms</Label><Textarea id="qs-terms" rows={6} value={terms} disabled={!can} onChange={(e) => setTerms(e.target.value)} placeholder="e.g. A deposit of half the total confirms the booking." data-testid="input-quote-terms" /><p className="text-xs text-muted-foreground">Printed on every new quotation. Each one can be changed before it is sent.</p></div>
    {can && <Button disabled={send.isPending || !Number(days)} onClick={() => send.mutate({ method: "PUT", url: "/setup", body: { days: Number(days), terms }, ok: "Saved" })} data-testid="button-save-setup">Save</Button>}</Card>;
}

function Quotes() {
  const { data, error } = useQuery<List>({ queryKey: [P] }), { data: user } = useCurrentUser(), [open, setOpen] = useState<number | null>(null), [edit, setEdit] = useState<Quote | "new" | null>(null), [show, setShow] = useState("all"), [find, setFind] = useState("");
  if (!data) return <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card>;
  const rows = data.quotes.filter((q) => (show === "all" || q.status === show) && `${q.name} ${q.title} ${q.number} ${q.phone ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())), q = data.quotes.find((x) => x.id === open);
  return <div className="space-y-4">
    <div className="flex flex-wrap gap-2"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search customer or number" className="w-full sm:w-64" /><Select value={show} onValueChange={setShow}><SelectTrigger className="w-40" aria-label="Status"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All</SelectItem>{Object.entries(QUOTE_STATUS).map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent></Select>{may(user, "QUO002") && <Button className="ml-auto" onClick={() => setEdit("new")} data-testid="button-new-quote"><Plus className="mr-1 h-4 w-4" />New quotation</Button>}</div>
    {!rows.length ? <Card className="p-6 text-sm text-muted-foreground">{data.quotes.length ? "No quotation matches that." : "No quotations yet."}</Card> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((x) => <Card key={x.id} role="button" tabIndex={0} className="hover-elevate cursor-pointer space-y-2 p-4" onClick={() => setOpen(x.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(x.id); }} data-testid={`card-quote-${x.id}`}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold">{x.name}</div><div className="truncate text-sm">{x.title}</div></div><Badge className="shrink-0" variant={tone(x.status)}>{QUOTE_STATUS[x.status]}</Badge></div>
      <div className="flex justify-between gap-2 text-sm"><span className="text-muted-foreground">{x.number}, {x.status === "expired" ? "expired" : "valid until"} {formatDate(x.expiresOn)}</span><span className="whitespace-nowrap font-medium tabular-nums">{formatKES(x.total)}</span></div>
      {x.taken.length > 0 && <div className="text-xs text-destructive">Something on it is no longer free.</div>}</Card>)}</div>}
    {q && !edit && <Open q={q} onClose={() => setOpen(null)} onEdit={() => setEdit(q)} />}{edit && <QuoteDialog q={edit === "new" ? null : edit} setup={data.setup} onClose={() => setEdit(null)} onDone={(id) => { setEdit(null); setOpen(id); }} />}
  </div>;
}

export default function QuotationsPage() {
  const [tab, setTab] = usePageTab("/quotations", "list"), { data: user } = useCurrentUser(), list = may(user, "QUO001"), setup = may(user, "QUO004");
  return <div className="space-y-4 p-4 sm:p-6"><PageHeader title="Quotations" description="Priced offers for rooms, halls and meals" />
    <Tabs value={tab} onValueChange={setTab} className="space-y-4">{list && setup && <TabsList><TabsTrigger value="list">Quotations</TabsTrigger><TabsTrigger value="setup">Setup</TabsTrigger></TabsList>}{list && <TabsContent value="list"><Quotes /></TabsContent>}{setup && <TabsContent value="setup"><Setup /></TabsContent>}</Tabs></div>;
}
