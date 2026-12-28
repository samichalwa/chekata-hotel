import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Mail, MessageCircle, Pencil, Plus, Trash2 } from "lucide-react";
import { refreshCompanies } from "@/components/company-charge";
import { RecordPaymentButton } from "@/components/record-payment-button";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { apiRequest } from "@/lib/queryClient";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import { statementOf, type Company } from "@shared/companies";
import { firstName } from "@shared/names";

const P = "/api/companies", eat = (t = Date.now()) => new Date(t + 3 * 3600e3).toISOString().slice(0, 10);
const HOW: Record<string, string> = { cash: "Cash", mpesa: "M-Pesa", card: "Card", bank_transfer: "Bank transfer" };
const monthName = (m: string) => new Date(`${m}-15`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

function Edit({ c, onClose, onDone }: { c: Company | null; onClose: () => void; onDone: (id: number) => void }) {
  const { toast } = useToast(), [v, setV] = useState({ name: c?.name ?? "", contact: c?.contact ?? "", phone: c?.phone ?? "", email: c?.email ?? "", kraPin: c?.kraPin ?? "", address: c?.address ?? "", limit: c ? String(c.limit) : "", days: c ? String(c.days) : "", notes: c?.notes ?? "", active: c?.active ?? true });
  const save = useMutation({ mutationFn: async () => (await apiRequest(c ? "PUT" : "POST", c ? `${P}/${c.id}` : P, v)).json(), onSuccess: (r: Company) => { refreshCompanies(); toast({ title: "Company saved" }); onDone(r.id); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }) });
  const box = (k: "name" | "contact" | "phone" | "email" | "kraPin" | "address" | "limit" | "days", label: string, req = false, type = "text", more = "") => <div className={`space-y-1 ${more}`}><Label htmlFor={`co-${k}`}>{label}{req && <Req />}</Label><Input id={`co-${k}`} type={type} min={type === "number" ? 0 : undefined} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} data-testid={`input-company-${k}`} /></div>;
  const ok = v.name.trim().length > 1 && v.contact.trim().length > 1 && (v.phone.trim() || v.email.trim()) && v.limit !== "" && v.days !== "";
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"><DialogHeader className="text-left"><DialogTitle>{c ? `Edit ${c.name}` : "New company"}</DialogTitle><DialogDescription>The credit limit is the most it can owe at one time, bookings still to come included.</DialogDescription></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">{box("name", "Company name", true)}{box("contact", "Contact person", true)}{box("phone", "Phone", !v.email.trim(), "tel")}{box("email", "Email", !v.phone.trim(), "email")}{box("limit", "Credit limit, KES", true, "number")}{box("days", "Payment days", true, "number")}{box("kraPin", "KRA PIN")}{box("address", "Address")}
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="co-notes">Notes for staff</Label><Textarea id="co-notes" rows={2} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></div>
      <div className="flex items-center justify-between gap-3 rounded-md border p-3 sm:col-span-2"><Label htmlFor="co-on">Can be charged</Label><Switch id="co-on" checked={v.active} onCheckedChange={(active) => setV({ ...v, active })} data-testid="switch-company-active" /></div></div>
    <DialogFooter><Button disabled={!ok || save.isPending} onClick={() => save.mutate()} data-testid="button-save-company">{save.isPending ? "Saving…" : "Save"}</Button></DialogFooter></DialogContent></Dialog>;
}

function Open({ c, onClose, onEdit }: { c: Company; onClose: () => void; onEdit: () => void }) {
  const { data: user } = useCurrentUser(), { toast } = useToast(), edit = may(user, "ACC025"), write = may(user, "ACC028"), now = eat().slice(0, 7), [month, setMonth] = useState(now), [gone, setGone] = useState(false), [paid, setPaid] = useState(false);
  const good = /^\d{4}-\d{2}$/.test(month) && month <= now, s = good ? statementOf(c, month, eat()) : null, test = user?.environment === "test";
  const send = useMutation({ mutationFn: (by: string) => apiRequest("POST", `${P}/${c.id}/statement/send`, { month, by }), onSuccess: (_r, by) => { refreshCompanies(); if (by === "email") toast({ title: "Statement emailed" }); }, onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }) });
  const del = useMutation({ mutationFn: () => apiRequest("DELETE", `${P}/${c.id}`), onSuccess: () => { refreshCompanies(); onClose(); toast({ title: "Company deleted" }); }, onError: (e) => { setGone(false); toast({ title: "Not deleted", description: errText(e), variant: "destructive" }); } });
  const link = `${window.location.origin}/api/public/companies/${c.id}/statement?month=${month}&token=${c.token}${test ? "&env=test" : ""}`;
  const whats = s && buildWhatsAppLink(c.phone, `Hi ${firstName(c.contact)}, here is the statement of ${c.name} for ${monthName(month)}. Balance due: ${formatKES(Math.max(0, s.closing))}${s.overdue > 0.5 ? `, of which ${formatKES(s.overdue)} is overdue` : ""}. ${link}`, user?.environment);
  const owing = c.charges.filter((x) => paid || x.due > 0.5);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
    <DialogHeader className="text-left"><DialogTitle className="flex flex-wrap items-center gap-2">{c.name}{!c.active && <Badge variant="outline">Can't be charged</Badge>}</DialogTitle><DialogDescription>{c.number}. {[c.contact, c.phone, c.email].filter(Boolean).join(", ")}. Pays within {c.days} day{c.days === 1 ? "" : "s"}.</DialogDescription></DialogHeader>
    {c.notes && <p className="text-sm">{c.notes}</p>}
    <div className="grid grid-cols-2 gap-2 rounded-md bg-muted p-3 text-sm sm:grid-cols-4">{([["Owes", c.owed], ["Overdue", c.overdue], ["Credit limit", c.limit], ["Left to charge", c.left]] as const).map(([k, x]) => <div key={k}><div className="text-xs text-muted-foreground">{k}</div><div className={`font-semibold tabular-nums ${k === "Overdue" && x > 0.5 ? "text-destructive" : ""}`} data-testid={`text-company-${k.toLowerCase().replace(/ /g, "-")}`}>{formatKES(x)}</div></div>)}</div>
    <div className="flex flex-wrap gap-2">{may(user, "ACC027") && c.owed > 0.5 && <RecordPaymentButton endpoint={`${P}/${c.id}/record-payment`} due={c.owed} guestName={c.name} summary={`${c.number}, ${c.contact}`} testId="company" invalidate={[[P], [`${P}/links`], ["/api/accommodation-bookings"], ["/api/facility-bookings"], ["/api/booking-groups"], ["/api/pos/customers"]]} />}
      {edit && <Button size="sm" variant="outline" onClick={onEdit} data-testid="button-edit-company"><Pencil className="mr-1 h-4 w-4" />Edit</Button>}{edit && !c.used && <Button size="sm" variant="outline" className="text-destructive" onClick={() => setGone(true)} data-testid="button-delete-company"><Trash2 className="mr-1 h-4 w-4" />Delete</Button>}</div>
    <Card className="space-y-3 p-4"><div className="flex flex-wrap items-end gap-3"><div className="space-y-1"><Label htmlFor="co-month">Statement for</Label><Input id="co-month" type="month" max={now} className="w-44" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="input-statement-month" /></div>
        <div className="flex flex-wrap gap-2">{good && <Button size="sm" variant="outline" asChild><a href={`${P}/${c.id}/statement?month=${month}`} target="_blank" rel="noreferrer" data-testid="link-statement-pdf"><FileText className="mr-1 h-4 w-4" />Open PDF</a></Button>}
          {write && good && c.email && <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate("email")} data-testid="button-email-statement"><Mail className="mr-1 h-4 w-4" />Email statement</Button>}
          {write && whats && <Button size="sm" variant="outline" asChild><a href={whats} target="_blank" rel="noreferrer" onClick={() => send.mutate("whatsapp")} data-testid="link-whatsapp-statement"><MessageCircle className="mr-1 h-4 w-4" />WhatsApp statement</a></Button>}</div></div>
      {s && <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">{([["Brought forward", s.opening], ["Charges", s.charged], ["Payments", s.paid], [s.closing < 0 ? "Paid ahead" : "Balance due", Math.abs(s.closing)]] as const).map(([k, x]) => <div key={k}><div className="text-xs text-muted-foreground">{k}</div><div className="font-medium tabular-nums">{formatKES(x)}</div></div>)}</div>}
      <p className="text-xs text-muted-foreground">A charge goes on the statement on the day the guest leaves, the event is held or the bill is closed.{c.sentMonth && c.sentAt ? ` Last sent: ${monthName(c.sentMonth)}, by ${c.sentBy} on ${formatDate(eat(c.sentAt))}.` : ""}</p></Card>
    <div><div className="mb-1 flex items-center justify-between gap-2"><h3 className="font-semibold">{paid ? "All charges" : "Still to pay"}</h3><Button size="sm" variant="ghost" onClick={() => setPaid(!paid)} data-testid="button-toggle-paid">{paid ? "Show unpaid only" : "Show paid too"}</Button></div>
      {!owing.length ? <p className="text-sm text-muted-foreground">Nothing is owed.</p> : <div className="divide-y rounded-md border">{owing.map((x) => <div key={`${x.kind}${x.id}`} className="flex items-start justify-between gap-3 p-3 text-sm"><div className="min-w-0"><div className="font-medium">{x.label}</div><div className="text-muted-foreground">{x.detail}</div><div className={x.overdue ? "text-destructive" : "text-muted-foreground"}>{x.due > 0.5 ? `${x.overdue ? "Was due" : "Due"} ${formatDate(x.dueOn)}` : "Paid"}</div></div><div className="shrink-0 text-right tabular-nums"><div className="font-medium">{formatKES(x.due > 0.5 ? x.due : x.charge)}</div>{x.due > 0.5 && x.charge > x.due + 0.5 && <div className="text-xs text-muted-foreground">of {formatKES(x.charge)}</div>}</div></div>)}</div>}</div>
    {c.payments.length > 0 && <div><h3 className="mb-1 font-semibold">Payments</h3><div className="divide-y rounded-md border">{c.payments.map((p) => <div key={p.id} className="flex items-start justify-between gap-3 p-3 text-sm"><div className="min-w-0"><div className="font-medium">{p.number}, {formatDate(p.date)}</div><div className="text-muted-foreground">{HOW[p.method] ?? p.method}{p.reference ? `, ${p.reference}` : ""}, recorded by {p.by}{p.extra > 0.5 ? `. ${formatKES(p.extra)} more is held as a deposit` : ""}</div></div><div className="shrink-0 font-medium tabular-nums">{formatKES(p.amount)}</div></div>)}</div></div>}
    <AlertDialog open={gone} onOpenChange={setGone}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete {c.name}?</AlertDialogTitle><AlertDialogDescription>It has no charges or payments.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Go back</AlertDialogCancel><AlertDialogAction onClick={() => del.mutate()}>Delete</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </DialogContent></Dialog>;
}

export default function CompaniesPage() {
  const { data: user } = useCurrentUser(), { data, error } = useQuery<Company[]>({ queryKey: [P] }), [find, setFind] = useState(""), [open, setOpen] = useState<number | null>(null), [edit, setEdit] = useState<Company | "new" | null>(null);
  const rows = (data ?? []).filter((c) => `${c.name} ${c.number} ${c.contact} ${c.phone ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())), c = data?.find((x) => x.id === open);
  return <div className="space-y-4 p-4 sm:p-6"><PageHeader title="Company accounts" description="Companies that are charged for rooms, events and meals, and pay later" />
    <div className="flex flex-wrap gap-2"><Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search company or contact" className="w-full sm:w-64" />{may(user, "ACC025") && <Button className="ml-auto" onClick={() => setEdit("new")} data-testid="button-new-company"><Plus className="mr-1 h-4 w-4" />New company</Button>}</div>
    {!data ? <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card> : !rows.length ? <Card className="p-6 text-sm text-muted-foreground">{data.length ? "No company matches that." : "No companies yet."}</Card>
      : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((x) => { const over = x.owed > x.limit + 0.5; return <Card key={x.id} role="button" tabIndex={0} className="hover-elevate cursor-pointer space-y-2 p-4" onClick={() => setOpen(x.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(x.id); }} data-testid={`card-company-${x.id}`}>
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold">{x.name}</div><div className="truncate text-sm text-muted-foreground">{x.number}, {x.contact}</div></div>{!x.active ? <Badge variant="outline" className="shrink-0">Can't be charged</Badge> : over ? <Badge variant="destructive" className="shrink-0">Above limit</Badge> : x.overdue > 0.5 ? <Badge variant="destructive" className="shrink-0">Overdue</Badge> : null}</div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={`h-full ${over ? "bg-destructive" : "bg-primary"}`} style={{ width: `${x.limit > 0 ? Math.min(100, x.owed / x.limit * 100) : x.owed > 0 ? 100 : 0}%` }} /></div>
        <div className="flex justify-between gap-2 text-sm"><span className="font-medium tabular-nums">Owes {formatKES(x.owed)}</span><span className="text-muted-foreground tabular-nums">Limit {formatKES(x.limit)}</span></div>{x.overdue > 0.5 && <div className="text-xs text-destructive">{formatKES(x.overdue)} is overdue</div>}</Card>; })}</div>}
    {c && !edit && <Open c={c} onClose={() => setOpen(null)} onEdit={() => setEdit(c)} />}{edit && <Edit c={edit === "new" ? null : edit} onClose={() => setEdit(null)} onDone={(id) => { setEdit(null); setOpen(id); }} />}
  </div>;
}
