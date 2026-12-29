import { Req } from "@/components/required";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatDate, formatKES } from "@/lib/format";
import { CleanLines } from "@/components/room-cleaning";
import { CLEAN_KIND, CLEAN_STAGE, type CleanKind, type CleanResult, type CleanStage } from "@shared/automations";
import { errText } from "@/lib/api-error";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
const at = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
const hour = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
const took = (ms: number) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`; };
const join = (...x: (string | null | false | undefined)[]) => x.filter(Boolean).join(" · ");

function List({ q, empty, children }: { q: { isLoading: boolean; error: unknown }; empty: string | false; children: React.ReactNode }) {
  return <Card>{q.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : q.error ? <p className="p-6 text-sm text-destructive">{errText(q.error)}</p>
    : empty ? <p className="p-8 text-center text-sm text-muted-foreground">{empty}</p> : <ul className="divide-y divide-border">{children}</ul>}</Card>;
}
function Row({ title, sub, right, id }: { title: string; sub: string; right: React.ReactNode; id: string }) {
  return <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2" data-testid={id}>
    <div className="min-w-0 flex-1 basis-56"><p className="text-sm font-medium break-words">{title}</p><p className="text-xs text-muted-foreground break-words">{sub}</p></div>
    <div className="flex items-center gap-1.5">{right}</div></li>;
}

type Field = { k: string; label: string; type?: string; required?: boolean; placeholder?: string; choose?: { label?: string; items: string[] }[]; other?: string };
const OTHER = "\u0000other";
/** A small form in a pop-up: the fields, then one or more buttons that save. */
function FormDialog({ title, fields, start, url, onClose, actions, done, body, blocked, children }: { title: string; fields: Field[]; start: Record<string, string>; url: string; onClose: () => void; done: string; body?: object; blocked?: boolean; children?: React.ReactNode; actions: { label: string; extra?: Record<string, string>; outline?: boolean }[] }) {
  const { toast } = useToast();
  const [v, setV] = useState(start);
  const save = useMutation({
    mutationFn: (extra: Record<string, string>) => apiRequest("POST", url, { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === OTHER ? v[`${k}Other`] ?? "" : x])), ...body, ...extra }),
    onSuccess: () => { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/housekeeping/") }); toast({ title: done }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(actions[0].extra ?? {}); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((f) => <div key={f.k} className="space-y-1"><Label htmlFor={`hk-${f.k}`}>{f.label}{f.required ? "" : " (optional)"}{f.required && <Req />}</Label>
              {f.choose && <Select value={v[f.k] ?? ""} onValueChange={(x) => setV({ ...v, [f.k]: x })}>
                <SelectTrigger id={`hk-${f.k}`} data-testid={`select-hk-${f.k}`}><SelectValue placeholder={f.placeholder} /></SelectTrigger>
                <SelectContent>{f.choose.filter((g) => g.items.length > 0).map((g, i) => <SelectGroup key={i}>{g.label && <SelectLabel>{g.label}</SelectLabel>}{g.items.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectGroup>)}
                  <SelectItem value={OTHER}>{f.other}</SelectItem></SelectContent></Select>}
              {f.choose && v[f.k] === OTHER && <Input aria-label={f.other} required placeholder="Type it here" maxLength={80} value={v[`${f.k}Other`] ?? ""} onChange={(e) => setV({ ...v, [`${f.k}Other`]: e.target.value })} data-testid={`input-hk-${f.k}-other`} />}
              {!f.choose && <Input id={`hk-${f.k}`} type={f.type ?? "text"} min={f.type === "number" ? 0 : undefined} max={f.type === "date" ? today() : undefined} inputMode={f.type === "number" ? "numeric" : undefined} required={f.required} placeholder={f.placeholder} value={v[f.k] ?? ""} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} data-testid={`input-hk-${f.k}`} />}</div>)}
          </div>
          {children}
          <DialogFooter className="gap-2">
            {actions.slice(1).map((a) => <Button key={a.label} type="button" variant="outline" disabled={save.isPending} onClick={() => save.mutate(a.extra ?? {})}>{a.label}</Button>)}
            <Button type="submit" disabled={save.isPending || blocked} data-testid="button-hk-save">{actions[0].label}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Past = { id: number; room: string; kind: CleanKind; stage: CleanStage; markedAt: number; readyAt: number | null; readyBy: string | null; request: string | null; requestedBy: string | null; cleaner: string | null; cleanerRole: string | null; startedAt: number | null; finishedAt: number | null;
  checkedBy: string | null; checkedAt: number | null; note: string | null; lines: CleanResult[]; returned: number; returnReason: string | null; stockNote: string | null; cost: number | null };
export function CleaningHistory() {
  const q = useQuery<Past[]>({ queryKey: ["/api/housekeeping/history"] });
  const rows = q.data ?? [], [show, setShow] = useState<Past | null>(null);
  return <><List q={q} empty={rows.length === 0 && "No rooms have been cleaned yet. Every clean and guest request is recorded here."}>
    {rows.map((r) => <Row key={r.id} id={`row-cleaning-${r.id}`} title={join(r.room, CLEAN_KIND[r.kind], r.cleaner)}
      sub={join(r.request, !!r.startedAt && !!r.finishedAt ? `Cleaned ${at(r.startedAt)} to ${hour(r.finishedAt)} (${took(r.finishedAt - r.startedAt)})` : `Asked ${at(r.markedAt)}${r.requestedBy ? ` by ${r.requestedBy}` : ""}`, !!r.checkedAt && `Checked ${hour(r.checkedAt)} by ${r.checkedBy}`,
        r.returned > 0 && `Sent back ${r.returned === 1 ? "once" : `${r.returned} times`}`, !!r.cost && `Items issued ${formatKES(r.cost)}`, r.note)}
      right={<>{r.lines.length > 0 && <Button size="sm" variant="outline" onClick={() => setShow(r)} data-testid={`button-lines-${r.id}`}>Checklist</Button>}<Badge variant={r.stage === "missed" ? "destructive" : r.stage === "passed" ? "secondary" : "outline"}>{r.kind === "request" && r.stage === "passed" ? "Done" : CLEAN_STAGE[r.stage]}</Badge></>} />)}
  </List>
  {show && <Dialog open onOpenChange={(o) => !o && setShow(null)}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{show.room}, {at(show.finishedAt ?? show.markedAt)}</DialogTitle></DialogHeader>
    {show.returnReason && <p className="text-sm">Sent back: {show.returnReason}</p>}<CleanLines lines={show.lines} />{show.stockNote && <p className="text-sm text-muted-foreground">{show.stockNote}</p>}</DialogContent></Dialog>}</>;
}

type Batch = { id: number; items: string; sentQty: number; sentOn: string; sentTo: string | null; sentBy: string | null; area: string | null; closedBy: string | null; returnedQty: number | null; returnedOn: string | null; note: string | null; status: string; lines: Line[] | null };
type Line = { name: string; sent: number; back?: number };
const AREAS = ["Kitchen", "Restaurant", "Bar", "Conference & events", "Movie room"];
const LINEN = ["Bed sheets", "Pillow cases", "Duvet covers", "Blankets", "Bath towels", "Table cloths", "Napkins", "Kitchen towels", "Aprons", "Staff uniforms", "Curtains"];
const whole = (x?: string) => /^\d+$/.test(x ?? "") ? Number(x) : 0;
/** One pieces box for each item. */
function Pieces({ rows, total }: { rows: { key: string; name: React.ReactNode; label: string; hint?: string; value: string; max?: number; required?: boolean; set: (v: string) => void }[]; total: string }) {
  return <div className="rounded-md border border-border text-sm"><div className="grid gap-x-6 p-2 sm:max-h-72 sm:grid-cols-2 sm:overflow-y-auto">{rows.map((r) => <div key={r.key} className="flex items-center justify-between gap-3 px-1 py-1">
    <div className="min-w-0 flex-1 break-words">{r.name}{r.hint && <span className="block text-xs text-muted-foreground">{r.hint}</span>}</div>
    <Input type="number" inputMode="numeric" min={0} max={r.max ?? 100000} step={1} required={r.required} className="h-9 w-20 shrink-0 text-right" placeholder="0" aria-label={`${r.label}, pieces`} value={r.value} onChange={(e) => r.set(e.target.value)} data-testid={`input-pieces-${r.key}`} /></div>)}</div>
    <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground" data-testid="text-pieces-total">{total}</p></div>;
}
function SendLaundry({ opt, onClose }: { opt?: { rooms: string[]; staff: string[]; me: string | null }; onClose: () => void }) {
  const [n, setN] = useState<Record<string, string>>({}), [more, setMore] = useState<{ name: string; n: string }[]>([]);
  const change = (i: number, x: Partial<{ name: string; n: string }>) => setMore(more.map((m, k) => k === i ? { ...m, ...x } : m));
  const lines = [...LINEN.map((name) => ({ name, sent: whole(n[name]) })), ...more.map((m) => ({ name: m.name.trim(), sent: whole(m.n) }))].filter((l) => l.sent > 0);
  const total = lines.reduce((t, l) => t + l.sent, 0), half = more.some((m) => !!m.name.trim() !== whole(m.n) > 0);
  return <FormDialog title="Send laundry" done="Laundry recorded" url="/api/housekeeping/laundry" onClose={onClose} body={{ lines }} blocked={!total || half} start={{ sentOn: today(), area: "", sentBy: "", ...(opt?.me ? { sentBy: opt.me } : {}), ...(opt && opt.staff.length === 0 ? { sentBy: OTHER } : {}) }} actions={[{ label: "Save" }]} fields={[
    { k: "area", label: "From", required: true, placeholder: "Choose the room or area", other: "Another area", choose: [{ label: "Areas", items: AREAS }, { label: "Rooms", items: opt?.rooms ?? [] }] },
    { k: "sentBy", label: "Sent by", required: true, placeholder: "Choose the person", other: "Someone not on the staff list", choose: [{ items: opt?.staff ?? [] }] },
    { k: "sentOn", label: "Date sent", type: "date", required: true }, { k: "sentTo", label: "Sent to", placeholder: "e.g. Hotel laundry" }, { k: "note", label: "Note" }]}>
    <div className="space-y-1"><div className="flex flex-wrap items-end justify-between gap-2"><div><Label>What was sent<Req /></Label><p className="text-xs text-muted-foreground">Enter the pieces beside each item sent.</p></div>
      <Button type="button" size="sm" variant="outline" onClick={() => setMore([...more, { name: "", n: "" }])} data-testid="button-another-item"><Plus className="mr-1 h-4 w-4" />Another item</Button></div>
      <Pieces total={total ? `${lines.length} ${lines.length === 1 ? "item" : "items"}, ${total} ${total === 1 ? "piece" : "pieces"}` : "Nothing entered yet"} rows={[
        ...more.map((m, i) => ({ key: `more-${i}`, label: m.name || "Another item", name: <Input className="h-9" autoFocus maxLength={80} placeholder="Item name" aria-label="Item name" value={m.name} onChange={(e) => change(i, { name: e.target.value })} data-testid={`input-item-${i}`} />, value: m.n, set: (x: string) => change(i, { n: x }) })),
        ...LINEN.map((name) => ({ key: name.toLowerCase().replace(/ /g, "-"), name, label: name, value: n[name] ?? "", set: (x: string) => setN({ ...n, [name]: x }) }))]} /></div>
  </FormDialog>;
}
function LaundryBack({ b, onClose }: { b: Batch; onClose: () => void }) {
  const lines = b.lines ?? [], [n, setN] = useState(lines.map((l) => String(l.sent))), back = n.map(whole), total = back.reduce((t, x) => t + x, 0), missing = b.sentQty - total;
  return <FormDialog title={`Laundry back${b.area ? ` for ${b.area}` : ""}`} done="Laundry marked back" url={`/api/housekeeping/laundry/${b.id}/return`} onClose={onClose} body={{ back }} blocked={n.some((x, i) => x === "" || back[i] > lines[i].sent)} start={{ returnedOn: today() }} actions={[{ label: "Save" }]} fields={[
    { k: "returnedOn", label: "Date back", type: "date", required: true }, { k: "note", label: "Note" }]}>
    <div className="space-y-1"><Label>Pieces back<Req /></Label><Pieces total={missing > 0 ? `${total} of ${b.sentQty} back, ${missing} missing` : `All ${b.sentQty} back`} rows={lines.map((l, i) => ({ key: String(i), name: l.name, label: l.name, hint: `${l.sent} sent`, value: n[i], max: l.sent, required: true, set: (x: string) => setN(n.map((o, k) => k === i ? x : o)) }))} /></div>
  </FormDialog>;
}
export function Laundry() {
  const opt = useQuery<{ rooms: string[]; staff: string[]; me: string | null }>({ queryKey: ["/api/housekeeping/laundry/options"] });
  const q = useQuery<Batch[]>({ queryKey: ["/api/housekeeping/laundry"] });
  const [add, setAdd] = useState(false), [back, setBack] = useState<Batch | null>(null), [gone, setGone] = useState<Batch | null>(null);
  const rows = q.data ?? [], out = rows.filter((r) => r.status === "out");
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted-foreground">{out.reduce((s, r) => s + r.sentQty, 0)} pieces out</p>
      <Button size="sm" disabled={opt.isLoading} onClick={() => setAdd(true)} data-testid="button-add-laundry"><Plus className="mr-1 h-4 w-4" />Send laundry</Button></div>
    <List q={q} empty={rows.length === 0 && "No laundry has been recorded yet."}>
      {rows.map((r) => { const missing = r.returnedQty == null ? 0 : r.sentQty - r.returnedQty; return <Row key={r.id} id={`row-laundry-${r.id}`} title={`${r.items} (${r.sentQty})${r.area ? ` from ${r.area}` : ""}`}
        sub={join(`Sent ${formatDate(r.sentOn)}${r.sentTo ? ` to ${r.sentTo}` : ""}${r.sentBy ? ` by ${r.sentBy}` : ""}`, r.returnedOn && `Back ${formatDate(r.returnedOn)}${r.closedBy ? `, received by ${r.closedBy}` : ""}`, missing > 0 && (r.lines?.length ?? 0) > 1 && r.lines!.some((l) => l.back != null) && `Missing: ${r.lines!.filter((l) => (l.back ?? 0) < l.sent).map((l) => `${l.name} ${l.sent - (l.back ?? 0)}`).join(", ")}`, r.note)}
        right={r.status === "out" ? <><Button size="sm" variant="ghost" onClick={() => setGone(r)}>Remove</Button><Button size="sm" variant="outline" onClick={() => setBack(r)} data-testid={`button-laundry-back-${r.id}`}>Mark back</Button></>
          : missing > 0 ? <Badge variant="destructive">{missing} missing</Badge> : <Badge variant="secondary">All back</Badge>} />; })}
    </List>
    {add && <SendLaundry opt={opt.data} onClose={() => setAdd(false)} />}
    {back?.lines && <LaundryBack b={back} onClose={() => setBack(null)} />}
    {back && !back.lines && <FormDialog title={`${back.items}: ${back.sentQty} sent`} done="Laundry marked back" url={`/api/housekeeping/laundry/${back.id}/return`} onClose={() => setBack(null)} start={{ returnedQty: String(back.sentQty), returnedOn: today() }} actions={[{ label: "Save" }]} fields={[
      { k: "returnedQty", label: "Pieces back", type: "number", required: true }, { k: "returnedOn", label: "Date back", type: "date", required: true }, { k: "note", label: "Note" }]} />}
    {gone && <FormDialog title={`Remove ${gone.items}? Use this if it was entered by mistake.`} done="Removed" url={`/api/housekeeping/laundry/${gone.id}/remove`} onClose={() => setGone(null)} start={{}} actions={[{ label: "Remove" }]} fields={[]} />}
  </div>;
}

type Lost = { id: number; item: string; place: string; foundOn: string; foundBy: string | null; keptAt: string | null; guest: string | null; note: string | null; status: string; closedOn: string | null; givenTo: string | null };
export function LostFound() {
  const q = useQuery<Lost[]>({ queryKey: ["/api/housekeeping/lost"] });
  const [add, setAdd] = useState(false), [shut, setShut] = useState<Lost | null>(null);
  const rows = q.data ?? [];
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted-foreground">{rows.filter((r) => r.status === "kept").length} waiting for their owner</p>
      <Button size="sm" onClick={() => setAdd(true)} data-testid="button-add-lost"><Plus className="mr-1 h-4 w-4" />Add found item</Button></div>
    <List q={q} empty={rows.length === 0 && "No found items have been recorded yet."}>
      {rows.map((r) => <Row key={r.id} id={`row-lost-${r.id}`} title={r.item} sub={join(`Found in ${r.place}, ${formatDate(r.foundOn)}`, r.foundBy && `by ${r.foundBy}`, r.status === "kept" && r.keptAt && `Kept in ${r.keptAt}`, r.guest && `Guest: ${r.guest}`, r.givenTo && `Collected by ${r.givenTo}`, r.closedOn && formatDate(r.closedOn), r.note)}
        right={r.status === "kept" ? <Button size="sm" variant="outline" onClick={() => setShut(r)} data-testid={`button-lost-close-${r.id}`}>Close</Button> : <Badge variant="secondary">{r.status === "returned" ? "Returned" : "Disposed"}</Badge>} />)}
    </List>
    {add && <FormDialog title="Add found item" done="Item recorded" url="/api/housekeeping/lost" onClose={() => setAdd(false)} start={{ foundOn: today() }} actions={[{ label: "Save" }]} fields={[
      { k: "item", label: "Item", required: true, placeholder: "e.g. Black phone charger" }, { k: "place", label: "Where it was found", required: true, placeholder: "e.g. Room 4" }, { k: "foundOn", label: "Date found", type: "date", required: true }, { k: "foundBy", label: "Found by" }, { k: "keptAt", label: "Kept in", placeholder: "e.g. Reception" }, { k: "guest", label: "Guest name or phone" }, { k: "note", label: "Note" }]} />}
    {shut && <FormDialog title={shut.item} done="Item closed" url={`/api/housekeeping/lost/${shut.id}/close`} onClose={() => setShut(null)} start={{}} actions={[{ label: "Returned to owner", extra: { status: "returned" } }, { label: "Disposed of", extra: { status: "disposed" }, outline: true }, { label: "Entered by mistake", extra: { status: "error" }, outline: true }]} fields={[
      { k: "givenTo", label: "Collected by" }, { k: "note", label: "Note" }]} />}
  </div>;
}
