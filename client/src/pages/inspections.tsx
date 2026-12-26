import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/stat-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ReportPeriod, periodQuery, thisMonth } from "@/components/report-period";
import { usePageTab } from "@/lib/page-tab";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { INSPECTION_AREAS, INSPECTION_RESULTS, checklistFor, type InspectionArea, type InspectionResult } from "@shared/inspections";

const TZ = { timeZone: "Africa/Nairobi" } as const;
const at = (ms: number) => new Date(ms).toLocaleString("en-GB", { ...TZ, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const today = () => new Date().toLocaleDateString("en-CA", TZ);
const now = () => new Date().toLocaleTimeString("en-GB", { ...TZ, hour: "2-digit", minute: "2-digit" });
const pc = (x: number | null) => (x == null ? "—" : `${(x * 100).toFixed(1)}%`);
const join = (...x: (string | null | false | undefined)[]) => x.filter(Boolean).join(" · ");
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/inspections/") });

export default function InspectionsPage() {
  const [tab, setTab] = usePageTab("/inspections", "new");
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Inspections" description="Health and safety checks for every area." />
      <Tabs page value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="new">New</TabsTrigger><TabsTrigger value="records">Records</TabsTrigger><TabsTrigger value="issues">Issues to fix</TabsTrigger><TabsTrigger value="reports">Reports</TabsTrigger>
        </TabsList>
        <TabsContent value="new" className="pt-3"><NewInspection /></TabsContent>
        <TabsContent value="records" className="pt-3"><Records /></TabsContent>
        <TabsContent value="issues" className="pt-3"><Issues /></TabsContent>
        <TabsContent value="reports" className="pt-3"><InspectionReports /></TabsContent>
      </Tabs>
    </div>
  );
}

type Answer = { result: InspectionResult; note: string };
const CHOICES: [InspectionResult, string][] = [["ok", "OK"], ["fix", "Fix"], ["na", "N/A"]];
const OTHER = "other";

function NewInspection() {
  const { toast } = useToast();
  const { data: opt, error } = useQuery<{ rooms: string[]; staff: { id: number; name: string; role: string }[]; me: number | null }>({ queryKey: ["/api/inspections/options"] });
  const [area, setArea] = useState(""); // "room:Standard 1", or the kind of area
  const [place, setPlace] = useState("");
  const [date, setDate] = useState(today), [time, setTime] = useState(now);
  const [picked, setPicked] = useState(""), [name, setName] = useState(""), [note, setNote] = useState("");
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const kind = (area.startsWith("room:") ? "room" : area) as InspectionArea | "";
  const list = kind ? checklistFor(kind) : [];
  const person = picked || (opt?.me ? String(opt.me) : opt && opt.staff.length === 0 ? OTHER : "");
  const all = list.flatMap((s) => s.items), done = all.filter((i) => answers[i.id]).length, issues = all.filter((i) => answers[i.id]?.result === "fix");
  const missing = issues.find((i) => !answers[i.id].note.trim());
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/inspections/new", { kind, place: kind === "room" ? area.slice(5) : place, date, time, inspectorId: person && person !== OTHER ? Number(person) : null, inspector: person === OTHER ? name : "", note, answers })).json(),
    onSuccess: (r: { issues: number }) => {
      toast({ title: "Inspection saved", description: r.issues ? `${r.issues} ${r.issues === 1 ? "issue" : "issues"} added to Issues to fix.` : "Everything passed." });
      setArea(""); setPlace(""); setNote(""); setAnswers({}); setTime(now()); setDate(today()); refresh(); window.scrollTo({ top: 0 });
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const set = (id: string, a: Partial<Answer>) => setAnswers((x) => ({ ...x, [id]: { ...(x[id] ?? { result: "ok", note: "" }), ...a } }));
  if (error) return <p className="text-sm text-destructive">{errText(error)}</p>;
  return (
    <form className="space-y-3 max-w-3xl" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <Card className="grid gap-3 p-4 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="in-area">Area<Req /></Label>
          <Select value={area} onValueChange={(x) => { setArea(x); setAnswers({}); }}>
            <SelectTrigger id="in-area" data-testid="select-area"><SelectValue placeholder="Choose the area" /></SelectTrigger>
            <SelectContent>
              {Object.entries(INSPECTION_AREAS).filter(([k]) => k !== "room" && k !== OTHER).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
              {opt?.rooms.map((r) => <SelectItem key={r} value={`room:${r}`}>Room: {r}</SelectItem>)}
              <SelectItem value={OTHER}>{INSPECTION_AREAS.other}</SelectItem>
            </SelectContent>
          </Select>
          {kind === OTHER && <Input aria-label="Name of the area" placeholder="Name of the area" required maxLength={80} value={place} onChange={(e) => setPlace(e.target.value)} data-testid="input-place" />}</div>
        <div className="space-y-1"><Label htmlFor="in-who">Inspected by<Req /></Label>
          <Select value={person} onValueChange={setPicked}>
            <SelectTrigger id="in-who" data-testid="select-inspector"><SelectValue placeholder="Choose the person" /></SelectTrigger>
            <SelectContent>{opt?.staff.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name} ({s.role})</SelectItem>)}<SelectItem value={OTHER}>Someone not on the staff list</SelectItem></SelectContent>
          </Select>
          {person === OTHER && <Input aria-label="Inspector's name" placeholder="Inspector's name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="input-inspector" />}</div>
        <div className="space-y-1"><Label htmlFor="in-date">Date<Req /></Label><Input id="in-date" type="date" required max={today()} value={date} onChange={(e) => setDate(e.target.value)} data-testid="input-date" /></div>
        <div className="space-y-1"><Label htmlFor="in-time">Time<Req /></Label><Input id="in-time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} data-testid="input-time" /></div>
      </Card>
      {!kind && <p className="text-sm text-muted-foreground">Choose the area to see its checklist.</p>}
      {list.map((s) => (
        <Card key={s.section} className="p-0">
          <div className="flex items-center justify-between gap-2 border-b border-card-border px-4 py-1.5"><h2 className="text-sm font-semibold">{s.section}</h2>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAnswers((x) => ({ ...Object.fromEntries(s.items.map((i) => [i.id, { result: "ok" as const, note: "" }])), ...x }))} data-testid={`button-rest-ok-${s.items[0].id}`}>Rest are OK</Button></div>
          <ul className="divide-y divide-border">
            {s.items.map((i) => { const a = answers[i.id]; return (
              <li key={i.id} className="px-4 py-1.5 space-y-1.5" data-testid={`check-${i.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 flex-1 basis-56 text-sm">{i.text}</span>
                  <div className="flex gap-1" role="group" aria-label={i.text}>
                    {CHOICES.map(([r, l]) => <Button key={r} type="button" size="sm" aria-pressed={a?.result === r} variant={a?.result !== r ? "outline" : r === "fix" ? "destructive" : r === "ok" ? "default" : "secondary"} className="w-14" onClick={() => set(i.id, { result: r })} data-testid={`button-${i.id}-${r}`}>{l}</Button>)}
                  </div>
                </div>
                {a?.result === "fix" && <Input aria-label={`What needs fixing: ${i.text}`} placeholder="What needs fixing?" maxLength={300} value={a.note} onChange={(e) => set(i.id, { note: e.target.value })} data-testid={`input-note-${i.id}`} />}
              </li>); })}
          </ul>
        </Card>
      ))}
      {kind && <>
        <div className="space-y-1"><Label htmlFor="in-note">Note (optional)</Label><Input id="in-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={save.isPending || done < all.length || !person || !!missing} data-testid="button-save-inspection">{save.isPending ? "Saving…" : "Save inspection"}</Button>
          <span className="text-sm text-muted-foreground" data-testid="text-progress">{done < all.length ? `${done} of ${all.length} checks answered` : missing ? "Write what needs fixing for each Fix" : !person ? "Choose who inspected the area" : `${issues.length || "No"} ${issues.length === 1 ? "issue" : "issues"} to fix`}</span>
        </div></>}
    </form>
  );
}

function List({ q, empty, children }: { q: { isLoading: boolean; error: unknown }; empty: string | false; children: React.ReactNode }) {
  return <Card>{q.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : q.error ? <p className="p-6 text-sm text-destructive">{errText(q.error)}</p>
    : empty ? <p className="p-8 text-center text-sm text-muted-foreground">{empty}</p> : <ul className="divide-y divide-border">{children}</ul>}</Card>;
}

type Rec = { id: number; area: string; at: number; inspector: string; role: string | null; recordedBy: string | null; note: string | null; ok: number; issues: number; open: number };
type Item = { id: number; section: string; item: string; result: InspectionResult; note: string | null; fixedAt: number | null; fixedBy: string | null; fixNote: string | null };

function Records() {
  const q = useQuery<Rec[]>({ queryKey: ["/api/inspections/records"] });
  const [open, setOpen] = useState<Rec | null>(null);
  const rows = q.data ?? [];
  return <>
    <List q={q} empty={rows.length === 0 && "No inspections have been recorded yet."}>
      {rows.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2" data-testid={`row-inspection-${r.id}`}>
        <div className="min-w-0 flex-1 basis-56"><p className="text-sm font-medium break-words">{r.area}</p><p className="text-xs text-muted-foreground break-words">{join(at(r.at), `${r.inspector}${r.role ? ` (${r.role})` : ""}`, `${r.ok} OK`, r.note)}</p></div>
        <div className="flex items-center gap-1.5">{r.open > 0 ? <Badge variant="destructive">{r.open} to fix</Badge> : <Badge variant="secondary">{r.issues > 0 ? "All fixed" : "Passed"}</Badge>}<Button size="sm" variant="outline" onClick={() => setOpen(r)} data-testid={`button-view-${r.id}`}>View</Button></div>
      </li>)}
    </List>
    {open && <Details rec={open} onClose={() => setOpen(null)} />}
  </>;
}

function Details({ rec, onClose }: { rec: Rec; onClose: () => void }) {
  const { toast } = useToast();
  const { data, error } = useQuery<Item[]>({ queryKey: [`/api/inspections/records/${rec.id}`] });
  const [sure, setSure] = useState(false);
  const remove = useMutation({
    mutationFn: () => apiRequest("POST", `/api/inspections/records/${rec.id}/remove`, {}),
    onSuccess: () => { onClose(); refresh(); toast({ title: "Inspection removed" }); }, onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });
  const sections = Array.from(new Set((data ?? []).map((i) => i.section)));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{rec.area}</DialogTitle><DialogDescription>{join(at(rec.at), `Inspected by ${rec.inspector}${rec.role ? ` (${rec.role})` : ""}`, rec.recordedBy && rec.recordedBy !== rec.inspector && `Recorded by ${rec.recordedBy}`, rec.note)}</DialogDescription></DialogHeader>
        {error ? <p className="text-sm text-destructive">{errText(error)}</p> : !data ? <p className="text-sm text-muted-foreground">Loading…</p> : sections.map((s) => (
          <div key={s}><h3 className="text-sm font-semibold border-b border-border pb-1">{s}</h3>
            <ul className="divide-y divide-border">{data.filter((i) => i.section === s).map((i) => <li key={i.id} className="flex items-start justify-between gap-3 py-1.5 text-sm">
              <span className="min-w-0">{i.item}{i.note && <span className="block text-xs text-muted-foreground">{i.note}</span>}{i.fixedAt && <span className="block text-xs text-muted-foreground">{join(`Fixed ${at(i.fixedAt)}`, i.fixedBy, i.fixNote)}</span>}</span>
              <Badge className="shrink-0" variant={i.result === "fix" && !i.fixedAt ? "destructive" : "secondary"}>{i.fixedAt ? "Fixed" : INSPECTION_RESULTS[i.result]}</Badge></li>)}</ul></div>))}
        <DialogFooter className="items-center gap-2">
          {sure ? <><span className="text-sm">Remove this inspection? Its issues go too.</span><Button variant="outline" onClick={() => setSure(false)}>Keep</Button><Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()} data-testid="button-remove-yes">Remove</Button></>
            : <><Button variant="ghost" onClick={() => setSure(true)} data-testid="button-remove">Entered by mistake</Button><Button variant="outline" onClick={onClose}>Close</Button></>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type Issue = { id: number; item: string; note: string; area: string; at: number; inspector: string; fixedAt: number | null; fixedBy: string | null; fixNote: string | null };
function Issues() {
  const { toast } = useToast();
  const q = useQuery<Issue[]>({ queryKey: ["/api/inspections/issues"] });
  const [fix, setFix] = useState<Issue | null>(null), [note, setNote] = useState("");
  const rows = q.data ?? [];
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/inspections/issues/${fix!.id}/fixed`, { note }),
    onSuccess: () => { setFix(null); refresh(); toast({ title: "Marked fixed" }); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground" data-testid="text-open-issues">{rows.filter((r) => !r.fixedAt).length} still to fix</p>
    <List q={q} empty={rows.length === 0 && "No issues have been found."}>
      {rows.map((r) => <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-4 py-2" data-testid={`row-issue-${r.id}`}>
        <div className="min-w-0 flex-1 basis-56"><p className="text-sm font-medium break-words">{r.area}: {r.note}</p><p className="text-xs text-muted-foreground break-words">{join(r.item, `Found ${at(r.at)} by ${r.inspector}`, !!r.fixedAt && `Fixed ${at(r.fixedAt)} by ${r.fixedBy}`, r.fixNote)}</p></div>
        {r.fixedAt ? <Badge variant="secondary">Fixed</Badge> : <Button size="sm" variant="outline" onClick={() => { setNote(""); setFix(r); }} data-testid={`button-fixed-${r.id}`}>Mark fixed</Button>}
      </li>)}
    </List>
    {fix && <Dialog open onOpenChange={(o) => !o && setFix(null)}><DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>{fix.area}</DialogTitle><DialogDescription>{fix.note}</DialogDescription></DialogHeader>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <div className="space-y-1"><Label htmlFor="fx-note">What was done (optional)</Label><Input id="fx-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} data-testid="input-fix-note" /></div>
        <DialogFooter><Button type="submit" disabled={save.isPending} data-testid="button-fix-save">Mark fixed</Button></DialogFooter></form>
    </DialogContent></Dialog>}
  </div>;
}

type Report = { areas: { area: string; inspections: number; last: number | null; issues: number; open: number; score: number | null }[]; totals: { inspections: number; missed: number; issues: number; open: number; score: number | null } };
function InspectionReports() {
  const [dates, setDates] = useState(thisMonth), [kind, setKind] = useState("all");
  const qs = periodQuery(dates, { kind: kind === "all" ? "" : kind });
  const wrong = !!dates.from && !!dates.to && dates.from > dates.to;
  const { data, error, isLoading } = useQuery<Report>({ queryKey: ["/api/inspections/report", qs], queryFn: async () => (await apiRequest("GET", `/api/inspections/report?${qs}`)).json(), enabled: !wrong });
  const t = data?.totals;
  return (
    <div className="space-y-3">
      <ReportPeriod dates={dates} onChange={setDates} href={`/api/inspections/report/export?${qs}`}>
        <div className="space-y-1"><Label htmlFor="ir-kind">Area</Label>
          <Select value={kind} onValueChange={setKind}><SelectTrigger id="ir-kind" className="w-52" data-testid="select-report-area"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All areas</SelectItem>{Object.entries(INSPECTION_AREAS).map(([k, l]) => <SelectItem key={k} value={k}>{k === "room" ? "Rooms" : k === OTHER ? "Other areas" : l}</SelectItem>)}</SelectContent></Select></div>
      </ReportPeriod>
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      {t && <p className="text-sm" data-testid="text-inspection-totals"><b>{t.inspections}</b> inspection{t.inspections === 1 ? "" : "s"}, <b>{pc(t.score)}</b> of checks passed, <b>{t.issues}</b> issue{t.issues === 1 ? "" : "s"} found, <b>{t.open}</b> still open, <b>{t.missed}</b> area{t.missed === 1 ? "" : "s"} not inspected</p>}
      <Card className="p-0 overflow-x-auto">
        <Table className="[&_th]:h-8 sm:[&_td]:!py-1">
          <TableHeader><TableRow><TableHead>Area</TableHead><TableHead className="text-right">Inspections</TableHead><TableHead>Last inspected</TableHead><TableHead className="text-right">Passed</TableHead><TableHead className="text-right">Issues</TableHead><TableHead className="text-right">Still open</TableHead></TableRow></TableHeader>
          <TableBody>
            {!data?.areas.length && <TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-8">{isLoading ? "Loading…" : "Nothing in this period."}</TableCell></TableRow>}
            {data?.areas.map((a, i) => <TableRow key={i}><TableCell className="font-medium py-1.5">{a.area}</TableCell><TableCell className="text-right py-1.5">{a.inspections}</TableCell><TableCell className="py-1.5 whitespace-nowrap">{a.last ? at(a.last) : <span className="text-muted-foreground">Not inspected</span>}</TableCell>
              <TableCell className="text-right py-1.5">{pc(a.score)}</TableCell><TableCell className="text-right py-1.5">{a.issues}</TableCell><TableCell className="text-right py-1.5">{a.open > 0 ? <b className="text-destructive">{a.open}</b> : 0}</TableCell></TableRow>)}
          </TableBody>
        </Table>
      </Card>
      <p className="text-xs text-muted-foreground">The Excel file also lists every inspection with its date, time and inspector, every issue, and every check.</p>
    </div>
  );
}
