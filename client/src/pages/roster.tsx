// Duty roster: a week at a time. Changes are a draft until published; staff see only what is published.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Clock, Copy, Send } from "lucide-react";
import { addDays, FormDialog, Tick, today, useSend } from "@/components/form-parts";
import { Bad, dayLabel, Empty, Loading, stamp } from "@/components/page-parts";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { may, useCurrentUser } from "@/hooks/use-auth";
import type { MyShifts, Roster, ShiftKind } from "@shared/daily";

const P = "/api/roster", REFRESH = /^\/api\/roster/, mondayOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const SELECT = "h-9 w-full min-w-0 rounded-md border bg-background px-1 text-center text-sm font-medium disabled:opacity-60";

function Times({ kinds, onClose }: { kinds: ShiftKind[]; onClose: () => void }) {
  const [list, setList] = useState(kinds.map((k) => ({ ...k, starts: k.starts ?? "", ends: k.ends ?? "" }))), send = useSend(REFRESH, onClose);
  const put = (i: number, x: Partial<ShiftKind>) => setList(list.map((k, j) => (j === i ? { ...k, ...x } as typeof k : k)));
  return (
    <FormDialog title="Shift times" text="New shifts are added under Lists, in the shift list." onClose={onClose} busy={send.isPending} ready={list.every((k) => !k.works || (k.starts && k.ends))} onSave={() => send.mutate({ method: "PUT", url: `${P}/times`, body: { kinds: list }, ok: "Shift times saved" })}>
      {list.map((k, i) => <div key={k.code} className="space-y-2 rounded-lg border border-border p-3"><div className="flex items-center justify-between gap-3"><p className="font-medium">{k.label} <span className="text-muted-foreground">({k.code})</span></p><Tick id={`works-${k.code}`} label="At work" checked={k.works} onChange={(works) => put(i, { works })} /></div>
        {k.works && <div className="grid grid-cols-2 gap-3"><div><Label htmlFor={`from-${k.code}`}>Starts</Label><Input id={`from-${k.code}`} type="time" value={k.starts} onChange={(e) => put(i, { starts: e.target.value })} /></div><div><Label htmlFor={`to-${k.code}`}>Ends</Label><Input id={`to-${k.code}`} type="time" value={k.ends} onChange={(e) => put(i, { ends: e.target.value })} /></div></div>}</div>)}
    </FormDialog>
  );
}

export default function RosterPage() {
  const { data: user } = useCurrentUser(), edit = may(user, "HRM023"), [week, setWeek] = useState(mondayOf(today())), [dept, setDept] = useState(""), [day, setDay] = useState(today()), [open, setOpen] = useState<"times" | "publish" | null>(null), [sms, setSms] = useState(false);
  const { data: r, error } = useQuery<Roster>({ queryKey: [`${P}?week=${week}`], refetchOnMount: "always" }), send = useSend(REFRESH), copy = useSend(REFRESH);
  const publish = useSend(REFRESH, () => setOpen(null));
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i)), go = (n: number) => { setWeek(addDays(week, n)); setDay(addDays(day, n)); };
  const cell = (staffId: number, d: string) => r?.cells.find((c) => c.staffId === staffId && c.day === d), away = (staffId: number, d: string) => !!r?.leave.some((l) => l.staffId === staffId && l.from <= d && l.to >= d);
  const kind = (code?: string | null) => r?.kinds.find((k) => k.code === code), depts = Array.from(new Set(r?.staff.map((s) => s.department))), staff = (r?.staff ?? []).filter((s) => !dept || s.department === dept);
  const working = (d: string) => staff.filter((s) => kind(cell(s.id, d)?.code)?.works && !away(s.id, d)).length;
  const cellBox = (s: Roster["staff"][number], d: string) => {
    const c = cell(s.id, d), leave = away(s.id, d), past = d < today(), a = r!.attended.find((x) => x.staffId === s.id && x.day === d), k = kind(c?.published), changed = !!c && c.code !== c.published;
    const missed = past && k?.works && !leave && !a?.came, extra = past && a?.came && !k?.works;
    if (leave && !c?.code) return <Badge variant="outline">Leave</Badge>;
    return <div className="space-y-0.5">{edit && !past
      ? <select className={`${SELECT} ${changed ? "border-amber-500" : "border-input"}`} aria-label={`${s.name}, ${dayLabel(d)}`} value={c?.code ?? ""} onChange={(e) => send.mutate({ method: "PUT", url: `${P}/shifts`, body: { cells: [{ staffId: s.id, day: d, code: e.target.value || null }] }, ok: "Shift saved" })} data-testid={`shift-${s.id}-${d}`}>
          <option value="">–</option>{r!.kinds.filter((x) => !leave || !x.works).map((x) => <option key={x.code} value={x.code}>{x.code}</option>)}</select>
      : <span className="text-sm font-medium">{(edit ? c?.code : c?.published) ?? "–"}</span>}
      {leave && <p className="text-xs text-destructive">On leave</p>}{missed && <p className="text-xs text-destructive">{a ? a.label : "Not recorded"}</p>}{extra && <p className="text-xs text-muted-foreground">Worked</p>}</div>;
  };
  return (
    <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="Duty roster" description="Who works which shift. Staff see a week once it is published" />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" aria-label="Week before" onClick={() => go(-7)}><ChevronLeft className="h-4 w-4" /></Button><p className="min-w-44 text-center text-sm font-medium" data-testid="text-week">{dayLabel(week)} to {dayLabel(addDays(week, 6))}</p><Button size="icon" variant="outline" aria-label="Week after" onClick={() => go(7)} data-testid="button-next-week"><ChevronRight className="h-4 w-4" /></Button>
        <select className={`${SELECT} border-input px-2 sm:!w-56`} aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{depts.map((d) => <option key={d}>{d}</option>)}</select>
        {edit && r && <div className="flex flex-wrap gap-2 sm:ml-auto"><Button variant="outline" onClick={() => setOpen("times")}><Clock className="mr-1 h-4 w-4" />Shift times</Button><Button variant="outline" disabled={copy.isPending || addDays(week, 6) < today()} onClick={() => copy.mutate({ method: "POST", url: `${P}/copy`, body: { week }, ok: "Copied from the week before", text: "Days already filled were left as they are." })} data-testid="button-copy-week"><Copy className="mr-1 h-4 w-4" />Copy last week</Button><Button disabled={!r.changes} onClick={() => setOpen("publish")} data-testid="button-publish"><Send className="mr-1 h-4 w-4" />Publish{r.changes ? ` ${r.changes} change${r.changes === 1 ? "" : "s"}` : ""}</Button></div>}
      </div>
      {error ? <Bad e={error} /> : !r ? <Loading /> : !staff.length ? <Empty>No active staff yet.</Empty> : <>
        <p className="text-sm text-muted-foreground">{r.published ? `Published by ${r.published.by}, ${stamp(r.published.at)}.` : "Not published yet."} {r.kinds.map((k) => `${k.code} = ${k.label}${k.starts ? ` ${k.starts}–${k.ends}` : ""}`).join(" · ")}</p>
        <Card className="hidden overflow-x-auto md:block"><table className="w-full text-sm"><thead><tr className="border-b border-border"><th className="p-3 text-left font-medium">Staff</th>{days.map((d) => <th key={d} className={`p-2 text-center font-medium ${d === today() ? "text-primary" : ""}`}>{dayLabel(d)}<span className="block text-xs font-normal text-muted-foreground">{working(d)} at work</span></th>)}</tr></thead>
          <tbody>{staff.map((s) => <tr key={s.id} className="border-b border-border last:border-0"><td className="p-3"><p className="font-medium">{s.name}</p><p className="text-xs text-muted-foreground">{s.department}</p></td>{days.map((d) => <td key={d} className="p-2 text-center align-middle">{cellBox(s, d)}</td>)}</tr>)}</tbody></table></Card>
        <div className="space-y-3 md:hidden"><div className="grid grid-cols-7 gap-1">{days.map((d) => <Button key={d} variant={d === day ? "default" : "outline"} className="h-12 flex-col gap-0 px-0 text-xs" onClick={() => setDay(d)}><span>{dayLabel(d).slice(0, 3)}</span><span>{Number(d.slice(8))}</span></Button>)}</div>
          <p className="text-sm text-muted-foreground">{working(day)} at work</p><Card className="divide-y divide-border">{staff.map((s) => <div key={s.id} className="flex items-center justify-between gap-3 p-3"><div className="min-w-0"><p className="truncate font-medium">{s.name}</p><p className="text-xs text-muted-foreground">{s.department}</p></div><div className="w-24 shrink-0 text-right">{cellBox(s, day)}</div></div>)}</Card></div>
      </>}
      {open === "times" && r && <Times kinds={r.kinds} onClose={() => setOpen(null)} />}
      {open === "publish" && r && <FormDialog title="Publish the week" text="Only staff whose shifts changed are told, in the app." onClose={() => setOpen(null)} busy={publish.isPending} save="Publish" onSave={() => publish.mutate({ method: "POST", url: `${P}/publish`, body: { week, sms }, ok: "Roster published" })}><Tick id="roster-sms" label="Also send them an SMS" checked={sms} onChange={setSms} /></FormDialog>}
    </div>
  );
}

export function MyShiftsPage() {
  const { data: m, error } = useQuery<MyShifts>({ queryKey: [`${P}/mine`], refetchOnMount: "always" });
  return (
    <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="My shifts" description="Your published shifts for the next four weeks" />
      {error ? <Bad e={error} /> : !m ? <Loading /> : !m.linked ? <Empty>Your sign-in is not linked to a staff record. Ask the administrator to link it.</Empty> : !m.days.length ? <Empty>No shifts published yet.</Empty>
        : <Card className="divide-y divide-border">{m.days.map((d) => <div key={d.day} className={`flex items-center justify-between gap-3 p-3 ${d.day === today() ? "bg-primary/5" : ""}`} data-testid={`my-shift-${d.day}`}><p className="font-medium">{d.day === today() ? "Today" : dayLabel(d.day)}</p><p className="text-right text-sm">{d.label}{d.hours && <span className="block text-muted-foreground">{d.hours}</span>}</p></div>)}</Card>}
    </div>
  );
}
