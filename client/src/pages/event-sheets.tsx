import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, titleCase } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { EventSheet, SheetChoices, SheetData } from "@shared/event-sheets";

const P = "/api/event-sheets";
type List = { sheets: EventSheet[]; choices: SheetChoices };
const when = (s: EventSheet) => `${formatDate(s.date)}${s.startTime ? `, ${s.startTime}${s.endTime ? ` to ${s.endTime}` : ""}` : ""}`;
const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const wide = "max-h-[90dvh] max-w-3xl overflow-y-auto";
function useSend(done?: () => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { method?: string; url: string; body?: unknown; ok: string }) => (await apiRequest(v.method ?? "POST", `${P}${v.url}`, v.body ?? {})).json(),
    onSuccess: (_r, v) => { queryClient.invalidateQueries({ queryKey: [P] }); toast({ title: v.ok }); done?.(); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
}
const state = (s: EventSheet): [string, "default" | "secondary" | "outline" | "destructive"] =>
  s.status === "cancelled" ? ["Cancelled", "destructive"] : s.changed ? ["Changed, send again", "destructive"] : s.sentAt ? ["Sent to teams", "default"] : s.saved ? ["Not sent yet", "secondary"] : ["Not filled in", "outline"];

type Row = Record<string, string>;
type Col = { k: string; label: string; w: string; type?: string; choices?: string[]; pick?: boolean };
/** Rows that can be added and removed. `pick`: only from the list; otherwise the list is only a suggestion. */
function Rows({ id, title, add, cols, rows, onChange }: { id: string; title: string; add: string; cols: Col[]; rows: Row[]; onChange: (r: Row[]) => void }) {
  const put = (i: number, k: string, v: string) => onChange(rows.map((r, x) => (x === i ? { ...r, [k]: v } : r)));
  return <div className="space-y-2"><div className="text-sm font-semibold">{title}</div>
    {rows.map((r, i) => <div key={i} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
      {cols.map((c) => c.pick ? <Select key={c.k} value={r[c.k] || undefined} onValueChange={(v) => put(i, c.k, v)}><SelectTrigger className={c.w} aria-label={c.label} data-testid={`select-${id}-${c.k}-${i}`}><SelectValue placeholder={c.label} /></SelectTrigger><SelectContent>{Array.from(new Set([...(c.choices ?? []), ...(r[c.k] ? [r[c.k]] : [])])).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select>
        : <span key={c.k} className={c.w}><Input type={c.type} value={r[c.k]} placeholder={c.label} aria-label={c.label} list={c.choices ? `${id}-${c.k}` : undefined} onChange={(e) => put(i, c.k, e.target.value)} data-testid={`input-${id}-${c.k}-${i}`} /></span>)}
      <Button size="icon" variant="ghost" className="ml-auto" title="Remove" onClick={() => onChange(rows.filter((_, x) => x !== i))}><Trash2 className="h-4 w-4" /></Button></div>)}
    {cols.filter((c) => c.choices && !c.pick).map((c) => <datalist key={c.k} id={`${id}-${c.k}`}>{c.choices!.map((x) => <option key={x} value={x} />)}</datalist>)}
    <Button size="sm" variant="outline" onClick={() => onChange([...rows, Object.fromEntries(cols.map((c) => [c.k, ""]))])} data-testid={`button-add-${id}`}><Plus className="mr-1 h-4 w-4" />{add}</Button></div>;
}

function Edit({ s, choices, onClose }: { s: EventSheet; choices: SheetChoices; onClose: () => void }) {
  const [v, setV] = useState<SheetData>(s.data), [agreed, setAgreed] = useState(false), send = useSend(onClose), over = !!s.capacity && Number(v.guests) > s.capacity;
  const put = (k: "guests" | "contact" | "phone" | "lead" | "notes") => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}>
    <DialogHeader><DialogTitle>Work sheet for {s.client}</DialogTitle><DialogDescription>{s.hall}, {when(s)}. The date, time and hall come from the booking.</DialogDescription></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="es-guests">Number of guests<Req /></Label><Input id="es-guests" type="number" min={1} value={v.guests} onChange={put("guests")} data-testid="input-sheet-guests" />{over && <label className="flex items-center gap-2 pt-1 text-sm text-destructive"><Checkbox checked={agreed} onCheckedChange={(c) => setAgreed(c === true)} data-testid="check-over-capacity" />{s.hall} takes {s.capacity}. This number is agreed.</label>}</div>
      <div className="space-y-1"><Label htmlFor="es-layout">Hall layout</Label><Select value={v.layout || undefined} onValueChange={(x) => setV({ ...v, layout: x })}><SelectTrigger id="es-layout" data-testid="select-sheet-layout"><SelectValue placeholder="Choose a layout" /></SelectTrigger><SelectContent>{Array.from(new Set([...choices.layouts, ...(v.layout ? [v.layout] : [])])).map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="es-contact">Contact on the day</Label><Input id="es-contact" value={v.contact} onChange={put("contact")} /></div>
      <div className="space-y-1"><Label htmlFor="es-phone">Contact phone</Label><Input id="es-phone" type="tel" value={v.phone} onChange={put("phone")} /></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="es-lead">Hotel person in charge</Label><Input id="es-lead" value={v.lead} onChange={put("lead")} data-testid="input-sheet-lead" /></div>
    </div>
    <Rows id="meal" title="Food and drinks" add="Add food or drink" rows={v.meals} onChange={(r) => setV({ ...v, meals: r as SheetData["meals"] })} cols={[{ k: "time", label: "Serve at", w: "w-32", type: "time" }, { k: "what", label: "Dish or menu", w: "min-w-40 flex-1", choices: choices.dishes }, { k: "quantity", label: "Quantity", w: "w-24" }, { k: "note", label: "Note, such as 3 vegetarian", w: "w-full sm:w-52" }]} />
    <Rows id="task" title="What to do" add="Add a task" rows={v.tasks} onChange={(r) => setV({ ...v, tasks: r as SheetData["tasks"] })} cols={[{ k: "time", label: "Time", w: "w-32", type: "time" }, { k: "what", label: "Task, such as arrange the hall", w: "min-w-40 flex-1" }, { k: "team", label: "Team", w: "w-40", choices: choices.teams, pick: true }]} />
    <Rows id="gear" title="Equipment" add="Add equipment" rows={v.equipment} onChange={(r) => setV({ ...v, equipment: r as SheetData["equipment"] })} cols={[{ k: "item", label: "Item", w: "min-w-40 flex-1", choices: choices.equipment, pick: true }, { k: "quantity", label: "Quantity", w: "w-24" }]} />
    <div className="space-y-1"><Label htmlFor="es-notes">Special requests</Label><Textarea id="es-notes" rows={3} value={v.notes} onChange={put("notes")} data-testid="input-sheet-notes" /></div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || !(Number(v.guests) > 0) || (over && !agreed)} onClick={() => send.mutate({ method: "PUT", url: `/${s.id}`, body: { ...v, overCapacity: agreed }, ok: "Work sheet saved" })} data-testid="button-save-sheet">Save work sheet</Button></DialogFooter>
  </DialogContent></Dialog>;
}

const Part = ({ title, rows }: { title: string; rows: [string, string, string][] }) => !rows.length ? null : <div><div className="pb-1 text-sm font-semibold">{title}</div>{rows.map(([a, b, c], i) => <div key={i} className="flex gap-3 border-t py-2 text-sm"><span className="w-14 shrink-0 font-medium tabular-nums">{a}</span><span className="min-w-0 flex-1">{b}</span>{c && <span className="shrink-0 text-right text-muted-foreground">{c}</span>}</div>)}</div>;
function Open({ s, onClose, onEdit }: { s: EventSheet; onClose: () => void; onEdit: () => void }) {
  const { data: user } = useCurrentUser(), write = may(user, "EVT014") && s.status !== "cancelled", send = useSend(), d = s.data, [label, variant] = state(s);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className={wide}>
    <DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2">{s.client}<Badge variant={variant}>{label}</Badge></DialogTitle><DialogDescription>{s.hall}, {when(s)}.{s.sentAt ? ` Sent by ${s.sentBy} on ${new Date(s.sentAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Nairobi" })}.` : ""}</DialogDescription></DialogHeader>
    {s.changed && <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">This changed after it was sent. Press Send to teams so everyone works from the new one.</p>}
    <div className="grid grid-cols-2 gap-3 text-sm">{[["Guests", d.guests || "Not filled in"], ["Hall layout", d.layout || "Not filled in"], ["Contact on the day", [d.contact, d.phone].filter(Boolean).join(", ") || "Not filled in"], ["Person in charge", d.lead || "Not filled in"]].map(([l, v]) => <div key={l}><div className="text-xs text-muted-foreground">{l}</div><div className="font-medium">{v}</div></div>)}</div>
    <Part title="Food and drinks" rows={d.meals.map((m) => [m.time || "Any", `${m.what}${m.note ? ` (${m.note})` : ""}`, m.quantity])} />
    <Part title="What to do" rows={d.tasks.map((t) => [t.time || "Any", t.what, t.team])} />
    <Part title="Equipment" rows={d.equipment.map((e) => [e.quantity || "1", e.item, ""])} />
    {d.notes && <div><div className="pb-1 text-sm font-semibold">Special requests</div><p className="whitespace-pre-wrap text-sm">{d.notes}</p></div>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" asChild><a href={`${P}/${s.id}/pdf`} target="_blank" rel="noreferrer" data-testid="link-sheet-pdf"><FileText className="mr-1 h-4 w-4" />Open PDF</a></Button>
      {write && <Button size="sm" variant="outline" onClick={onEdit} data-testid="button-edit-sheet"><Pencil className="mr-1 h-4 w-4" />{s.saved ? "Change" : "Fill in"}</Button>}
      {write && s.saved && (!s.sentAt || s.changed) && <Button size="sm" disabled={send.isPending} onClick={() => send.mutate({ url: `/${s.id}/send`, ok: "Sent to the teams" })} data-testid="button-send-sheet"><Send className="mr-1 h-4 w-4" />Send to teams</Button>}
    </div></DialogContent></Dialog>;
}

export default function EventSheetsPage() {
  const { data, error } = useQuery<List>({ queryKey: [P] }), [open, setOpen] = useState<number | null>(() => Number(new URLSearchParams(window.location.search).get("booking")) || null), [edit, setEdit] = useState(false), [past, setPast] = useState(false);
  const close = () => { setOpen(null); if (window.location.search) history.replaceState(history.state, "", window.location.pathname + window.location.hash); };
  const all = data?.sheets ?? [], rows = all.filter((s) => (past ? s.date < today() : s.date >= today())), s = all.find((x) => x.id === open);
  return <div className="space-y-4 p-4 sm:p-6"><PageHeader title="Event work sheets" description="What the kitchen, waiters and housekeeping prepare for each event" />
    <div className="flex gap-2"><Button size="sm" variant={past ? "outline" : "default"} onClick={() => setPast(false)}>Coming up</Button><Button size="sm" variant={past ? "default" : "outline"} onClick={() => setPast(true)} data-testid="button-past-events">Last 30 days</Button></div>
    {!data ? <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card>
      : !rows.length ? <Card className="p-6 text-sm text-muted-foreground">{past ? "No events in the last 30 days." : "No events coming up. Halls booked under Conference & events or in a group appear here."}</Card>
      : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{rows.map((x) => { const [label, variant] = state(x); return <Card key={x.id} role="button" tabIndex={0} className="hover-elevate cursor-pointer space-y-2 p-4" onClick={() => setOpen(x.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpen(x.id); }} data-testid={`card-sheet-${x.id}`}>
        <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold">{x.client}</div><div className="truncate text-sm">{x.hall}</div></div><Badge className="shrink-0" variant={variant}>{label}</Badge></div>
        <div className="flex justify-between gap-2 text-sm text-muted-foreground"><span>{when(x)}</span><span>{x.data.guests ? `${x.data.guests} guests` : titleCase(x.status)}</span></div></Card>; })}</div>}
    {s && !edit && <Open s={s} onClose={close} onEdit={() => setEdit(true)} />}{s && edit && data && <Edit s={s} choices={data.choices} onClose={() => setEdit(false)} />}
  </div>;
}
