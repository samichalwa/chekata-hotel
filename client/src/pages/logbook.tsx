// Shift handover and the incident book.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus, Settings2, X } from "lucide-react";
import { clock, Field, FileLinks, Files, FormDialog, Pick, type Picked, today, Two, useSend } from "@/components/form-parts";
import { Bad, dayLabel, Empty, Loading, stamp } from "@/components/page-parts";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { formatKES } from "@/lib/format";
import type { Handover, HandoverHome, Incident, IncidentHome } from "@shared/daily";

const H = "/api/handovers", I = "/api/incidents", opt = (l: string[]) => l.map((v) => ({ v, t: v }));

// ---------- handover ----------
function WriteHandover({ h, me, onClose }: { h: HandoverHome; me: number; onClose: () => void }) {
  const [f, setF] = useState({ department: "", shift: "", notes: "", keys: "", cash: "", toUserId: "" }), [points, setPoints] = useState<string[]>([]), [point, setPoint] = useState(""), send = useSend(/^\/api\/handovers/, onClose), put = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const add = () => { if (point.trim()) { setPoints([...points, point.trim()]); setPoint(""); } }, open = h.points.filter((p) => !p.doneAt && p.department === f.department);
  return (
    <FormDialog title="Hand over a shift" onClose={onClose} busy={send.isPending} save="Hand over" ready={!!f.department && f.notes.trim().length > 2} onSave={() => send.mutate({ method: "POST", url: H, body: { ...f, points: point.trim() ? [...points, point.trim()] : points }, ok: "Shift handed over", text: "The next person has been told." })}>
      <Two><Pick id="department" label="Department" need value={f.department} onChange={(department) => put({ department })} options={opt(h.departments)} /><Pick id="shift" label="Shift" value={f.shift} onChange={(shift) => put({ shift })} options={opt(h.shifts)} blank="Not chosen" /></Two>
      <Field id="notes" label="What happened on the shift" need rows={4} value={f.notes} onChange={(notes) => put({ notes })} />
      <div className="space-y-2"><Label htmlFor="point">Still to be done</Label><div className="flex gap-2"><Input id="point" value={point} placeholder="One thing at a time" onChange={(e) => setPoint(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} data-testid="input-point" /><Button type="button" variant="outline" disabled={!point.trim()} onClick={add} data-testid="button-add-point">Add</Button></div>
        {points.map((p, i) => <div key={i} className="flex items-start justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm"><span>{p}</span><button type="button" aria-label={`Remove ${p}`} onClick={() => setPoints(points.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button></div>)}
        {open.length > 0 && <p className="text-xs text-muted-foreground">{open.length} earlier open {open.length === 1 ? "point is" : "points are"} passed on as well.</p>}</div>
      <Two><Field id="keys" label="Keys and items" value={f.keys} onChange={(keys) => put({ keys })} /><Field id="cash" label="Cash counted (KES)" type="number" value={f.cash} onChange={(cash) => put({ cash })} /></Two>
      <Pick id="to" label="Taking over" value={f.toUserId} onChange={(toUserId) => put({ toUserId })} blank="Whoever comes next" options={h.people.filter((p) => p.id !== me).map((p) => ({ v: String(p.id), t: p.name }))} />
    </FormDialog>
  );
}
export function HandoverPage() {
  const { data: user } = useCurrentUser(), { data: h, error } = useQuery<HandoverHome>({ queryKey: [H], refetchOnMount: "always", refetchInterval: 60_000 }), [dept, setDept] = useState("all"), [open, setOpen] = useState<"write" | "settings" | null>(null), [take, setTake] = useState<Handover | null>(null), [back, setBack] = useState<Handover | null>(null), [done, setDone] = useState<{ id: number; what: string } | null>(null), [note, setNote] = useState(""), [late, setLate] = useState("");
  const close = () => { setOpen(null); setTake(null); setBack(null); setDone(null); setNote(""); }, send = useSend(/^\/api\/handovers/, close), write = may(user, "LOG002"), of = <T extends { department: string }>(l: T[]) => l.filter((x) => dept === "all" || x.department === dept);
  const waiting = h ? of(h.handovers).filter((x) => !x.takenAt) : [], past = h ? of(h.handovers).filter((x) => x.takenAt) : [], points = h ? of(h.points).filter((p) => !p.doneAt) : [];
  const card = (x: Handover) => (
    <Card key={x.id} className="space-y-3 p-4" data-testid={`handover-${x.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold">{x.department}{x.shift ? ` · ${x.shift}` : ""}</p><p className="text-sm text-muted-foreground">From {x.by}, {stamp(x.at)}{x.to ? ` · for ${x.to}` : ""}</p></div>{x.takenAt ? <Badge variant="outline">Taken over</Badge> : <Badge variant={x.late ? "destructive" : "secondary"}>{x.late ? "Late: not taken over" : "Waiting"}</Badge>}</div>
      <p className="whitespace-pre-wrap text-sm">{x.notes}</p>
      {(x.keys || x.cash !== null) && <p className="text-sm text-muted-foreground">{[x.keys && `Keys and items: ${x.keys}`, x.cash !== null && `Cash: ${formatKES(x.cash)}`].filter(Boolean).join(" · ")}</p>}
      {x.takenAt && <p className="text-sm text-muted-foreground">Taken over by {x.takenBy}, {stamp(x.takenAt)}{x.takenNote ? `: ${x.takenNote}` : ""}</p>}
      {!x.takenAt && write && (x.byId === user?.id ? <Button size="sm" variant="outline" onClick={() => setBack(x)}>Take back</Button> : <Button size="sm" onClick={() => setTake(x)} data-testid={`button-take-${x.id}`}><Check className="mr-1 h-4 w-4" />Take over</Button>)}
    </Card>);
  return (
    <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="Shift handover" description="What the next shift needs to know and still has to do" />
      {error ? <Bad e={error} /> : !h ? <Loading /> : <>
        <div className="flex flex-wrap items-center gap-2"><Select value={dept} onValueChange={setDept}><SelectTrigger className="w-52" aria-label="Department"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All departments</SelectItem>{h.departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select>
          {write && <Button onClick={() => setOpen("write")} data-testid="button-hand-over"><Plus className="mr-1 h-4 w-4" />Hand over a shift</Button>}{may(user, "LOG003") && <Button variant="outline" onClick={() => { setLate(String(h.lateMinutes)); setOpen("settings"); }}><Settings2 className="mr-1 h-4 w-4" />Settings</Button>}</div>
        <section className="space-y-3"><h2 className="font-semibold">Waiting to be taken over</h2>{waiting.length ? waiting.map(card) : <Empty>Nothing is waiting.</Empty>}</section>
        <section className="space-y-3"><h2 className="font-semibold">Still to be done</h2>{points.length ? <Card className="divide-y divide-border">{points.map((p) => <div key={p.id} className="flex items-center justify-between gap-3 p-3" data-testid={`point-${p.id}`}><div className="min-w-0"><p className="text-sm font-medium">{p.what}</p><p className="text-xs text-muted-foreground">{p.department} · {p.by}, {stamp(p.at)}</p></div>{write && <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDone(p)} data-testid={`button-point-done-${p.id}`}>Done</Button>}</div>)}</Card> : <Empty>No open points.</Empty>}</section>
        {past.length > 0 && <section className="space-y-3"><h2 className="font-semibold">Last 60 days</h2>{past.map(card)}</section>}
      </>}
      {open === "write" && h && user && <WriteHandover h={h} me={user.id} onClose={close} />}
      {open === "settings" && <FormDialog title="Handover settings" text="Departments are changed under Lists." onClose={close} busy={send.isPending} ready={!!late} onSave={() => send.mutate({ method: "PUT", url: `${H}/settings`, body: { lateMinutes: Number(late) }, ok: "Settings saved" })}><Field id="late" label="Alert when nobody has taken over after (minutes)" need type="number" step="1" min={5} value={late} onChange={setLate} /></FormDialog>}
      {take && <FormDialog title={`Take over ${take.department}`} text="You confirm that you have read it and received the keys, items and cash listed." onClose={close} busy={send.isPending} save="Take over" onSave={() => send.mutate({ method: "POST", url: `${H}/${take.id}/take`, body: { note }, ok: "Shift taken over" })}>{take.cash !== null && <p className="text-sm">Cash to count: <b>{formatKES(take.cash)}</b></p>}<Field id="take-note" label="Anything missing or different" rows={2} value={note} onChange={setNote} /></FormDialog>}
      {back && <FormDialog danger title="Take back this handover?" text="It is removed with its new points, so it can be written again." onClose={close} busy={send.isPending} save="Take back" onSave={() => send.mutate({ method: "POST", url: `${H}/${back.id}/withdraw`, ok: "Handover taken back" })}><span /></FormDialog>}
      {done && <FormDialog title="Mark as done" text={done.what} onClose={close} busy={send.isPending} save="Done" onSave={() => send.mutate({ method: "POST", url: `${H}/points/${done.id}/done`, body: { note }, ok: "Point done" })}><Field id="done-note" label="Note" value={note} onChange={setNote} /></FormDialog>}
    </div>
  );
}

// ---------- incidents ----------
function IncidentForm({ kinds, onClose }: { kinds: string[]; onClose: () => void }) {
  const [f, setF] = useState({ kind: "", day: today(), time: clock(Date.now()), place: "", what: "", people: "", action: "", police: "" }), [files, setFiles] = useState<Picked[]>([]), send = useSend(/^\/api\/incidents/, onClose), put = (x: Partial<typeof f>) => setF({ ...f, ...x });
  return (
    <FormDialog wide title="Record an incident" text="It can't be changed afterwards; later facts are added as notes." onClose={onClose} busy={send.isPending} ready={!!f.kind && !!f.day && !!f.time && f.place.trim().length > 1 && f.what.trim().length > 4 && f.action.trim().length > 2} onSave={() => send.mutate({ method: "POST", url: I, body: { ...f, files }, ok: "Incident recorded" })}>
      <Two><Pick id="kind" label="Kind" need value={f.kind} onChange={(kind) => put({ kind })} options={opt(kinds)} /><Field id="place" label="Where" need value={f.place} onChange={(place) => put({ place })} /></Two>
      <Two><Field id="day" label="Day" need type="date" max={today()} value={f.day} onChange={(day) => put({ day })} /><Field id="time" label="Time" need type="time" value={f.time} onChange={(time) => put({ time })} /></Two>
      <Field id="what" label="What happened" need rows={4} value={f.what} onChange={(what) => put({ what })} />
      <Field id="people" label="People involved and witnesses" rows={2} value={f.people} onChange={(people) => put({ people })} />
      <Field id="action" label="What was done about it" need rows={2} value={f.action} onChange={(action) => put({ action })} />
      <Field id="police" label="Police report number (OB)" value={f.police} onChange={(police) => put({ police })} />
      <Files id="incident-files" label="Photos and papers" value={files} onChange={setFiles} />
    </FormDialog>
  );
}
function IncidentView({ i, onClose }: { i: Incident; onClose: () => void }) {
  const { data: user } = useCurrentUser(), canClose = may(user, "LOG006"), canNote = !i.closedAt && (may(user, "LOG005") || canClose), [note, setNote] = useState(""), [police, setPolice] = useState(i.police ?? ""), [files, setFiles] = useState<Picked[]>([]), [outcome, setOutcome] = useState("");
  const send = useSend(/^\/api\/incidents/, () => { setNote(""); setOutcome(""); setFiles([]); }), Line = ({ label, children }: { label: string; children: React.ReactNode }) => <div><p className="text-xs text-muted-foreground">{label}</p><p className="whitespace-pre-wrap text-sm">{children}</p></div>;
  return (
    <FormDialog wide title={`${i.number} · ${i.kind}`} text={`${i.place}, ${dayLabel(i.day)} ${i.time}. Recorded by ${i.by}, ${stamp(i.at)}`} onClose={onClose} busy={send.isPending} ready={note.trim().length > 2} save="Add note" onSave={() => send.mutate({ method: "POST", url: `${I}/${i.id}/notes`, body: { note, police, files }, ok: "Note added" })}>
      <Line label="What happened">{i.what}</Line>{i.people && <Line label="People involved and witnesses">{i.people}</Line>}<Line label="What was done about it">{i.action}</Line>{i.police && <Line label="Police report number (OB)">{i.police}</Line>}<FileLinks files={i.files} />
      {i.notes.map((n) => <div key={n.id} className="border-l-2 border-border pl-3"><p className="whitespace-pre-wrap text-sm">{n.note}</p><p className="text-xs text-muted-foreground">{n.by}, {stamp(n.at)}</p></div>)}
      {i.closedAt && <Line label={`Outcome, closed by ${i.closedBy}, ${stamp(i.closedAt)}`}>{i.outcome}</Line>}
      {canNote && <div className="space-y-3 border-t border-border pt-4"><Field id="incident-note" label="New note" rows={2} value={note} onChange={setNote} /><Field id="incident-police" label="Police report number (OB)" value={police} onChange={setPolice} /><Files id="note-files" label="Photos and papers" value={files} onChange={setFiles} /></div>}
      {canClose && <div className="space-y-3 border-t border-border pt-4"><Field id="outcome" label={i.closedAt ? "Why it is opened again" : "Outcome"} rows={2} value={outcome} onChange={setOutcome} /><Button variant="outline" disabled={outcome.trim().length < 3 || send.isPending} onClick={() => send.mutate({ method: "POST", url: `${I}/${i.id}/close`, body: { outcome }, ok: i.closedAt ? "Incident opened again" : "Incident closed" })} data-testid="button-close-incident">{i.closedAt ? "Open again" : "Close incident"}</Button></div>}
    </FormDialog>
  );
}
export function IncidentsPage() {
  const { data: user } = useCurrentUser(), { data: h, error } = useQuery<IncidentHome>({ queryKey: [I], refetchOnMount: "always" }), [add, setAdd] = useState(false), [id, setId] = useState<number | null>(null), [find, setFind] = useState(""), [state, setState] = useState("open");
  const list = (h?.incidents ?? []).filter((i) => (state === "all" || (state === "open") === !i.closedAt) && `${i.number} ${i.kind} ${i.place} ${i.what} ${i.people ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())), one = h?.incidents.find((i) => i.id === id);
  return (
    <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="Incident book" description="Theft, injuries, damage and other events, with what was done" />
      <div className="flex flex-wrap gap-2"><Input className="w-full sm:w-64" placeholder="Search" aria-label="Search incidents" value={find} onChange={(e) => setFind(e.target.value)} /><Select value={state} onValueChange={setState}><SelectTrigger className="w-32" aria-label="Which incidents"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="open">Open</SelectItem><SelectItem value="closed">Closed</SelectItem><SelectItem value="all">All</SelectItem></SelectContent></Select>{may(user, "LOG005") && <Button onClick={() => setAdd(true)} data-testid="button-record-incident"><Plus className="mr-1 h-4 w-4" />Record an incident</Button>}</div>
      {error ? <Bad e={error} /> : !h ? <Loading /> : !list.length ? <Empty>{find ? "Nothing matches." : state === "closed" ? "No closed incidents." : "No open incidents."}</Empty> : <Card className="divide-y divide-border">{list.map((i) => <button key={i.id} type="button" className="flex w-full items-start justify-between gap-3 p-4 text-left hover:bg-muted/50" onClick={() => setId(i.id)} data-testid={`incident-${i.id}`}><span className="min-w-0"><span className="block font-medium">{i.number} · {i.kind}</span><span className="block text-sm text-muted-foreground">{i.place}, {dayLabel(i.day)} {i.time}</span><span className="line-clamp-2 text-sm">{i.what}</span></span><Badge variant={i.closedAt ? "outline" : "secondary"}>{i.closedAt ? "Closed" : "Open"}</Badge></button>)}</Card>}
      {add && h && <IncidentForm kinds={h.kinds} onClose={() => setAdd(false)} />}{one && <IncidentView i={one} onClose={() => setId(null)} />}
    </div>
  );
}
