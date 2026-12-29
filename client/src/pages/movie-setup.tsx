// Movie room setup: seat plan, prices of areas and ticket types, holding time, door, ticket paper and snacks.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { Field, Pick, Tick, Two, useSend } from "@/components/form-parts";
import { Bad, Loading } from "@/components/page-parts";
import { SeatPlan } from "@/components/seat-plan";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { formatKES } from "@/lib/format";
import type { MovieSetup, MovieSetupHome } from "@shared/movies";

const SELECT = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const Remove = ({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) => <Button type="button" size="icon" variant="ghost" aria-label={label} disabled={disabled} onClick={onClick}><X className="h-4 w-4" /></Button>;

function Setup({ home, edit }: { home: MovieSetupHome; edit: boolean }) {
  const [s, setS] = useState<MovieSetup>(home.setup), [find, setFind] = useState(""), put = (x: Partial<MovieSetup>) => setS({ ...s, ...x }), send = useSend(/^\/api\/movie/), num = (v: string) => (v === "" ? NaN : Number(v)), show = (v: number) => (Number.isNaN(v) ? "" : String(v));
  const row = (i: number, x: Partial<MovieSetup["rows"][number]>) => put({ rows: s.rows.map((r, j) => (j === i ? { ...r, ...x } : r)) });
  const letters = () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((l) => !s.rows.some((r) => r.row === l)), ok = s.rows.every((r) => r.seats >= 1 && r.seats <= 30), dishes = home.dishes.filter((d) => s.snackIds.includes(d.id) || d.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <fieldset disabled={!edit} className="space-y-4">
      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="space-y-3 p-4"><h2 className="font-semibold">Rows, from the screen to the back</h2>
          <div className="grid grid-cols-[2rem_1fr_1fr_1.4fr_2.25rem] items-center gap-2 text-xs text-muted-foreground"><span>Row</span><span>Seats</span><span>Gap after seat</span><span>Area</span><span /></div>
          {s.rows.map((r, i) => <div key={r.row} className="grid grid-cols-[2rem_1fr_1fr_1.4fr_2.25rem] items-center gap-2"><b>{r.row}</b><Input type="number" min={1} max={30} aria-label={`Seats in row ${r.row}`} value={show(r.seats)} onChange={(e) => row(i, { seats: num(e.target.value) })} data-testid={`row-seats-${r.row}`} /><Input type="number" min={0} max={29} aria-label={`Gap in row ${r.row}`} value={r.aisleAfter || ""} placeholder="–" onChange={(e) => row(i, { aisleAfter: Number(e.target.value) || 0 })} /><select className={SELECT} aria-label={`Area of row ${r.row}`} value={r.area} onChange={(e) => row(i, { area: e.target.value })} data-testid={`row-area-${r.row}`}><option value="">Standard</option>{s.areas.filter((a) => a.name).map((a) => <option key={a.name}>{a.name}</option>)}</select><Remove label={`Remove row ${r.row}`} disabled={s.rows.length < 2} onClick={() => put({ rows: s.rows.filter((_, j) => j !== i), door: s.door?.row === r.row ? null : s.door })} /></div>)}
          <Button type="button" variant="outline" disabled={!letters()} onClick={() => put({ rows: [...s.rows, { row: letters()!, seats: s.rows.at(-1)?.seats || 7, aisleAfter: s.rows.at(-1)?.aisleAfter ?? 0, area: "" }] })} data-testid="button-add-row"><Plus className="mr-1 h-4 w-4" />Add row</Button>
        </Card>
        <Card className="space-y-3 p-4"><h2 className="font-semibold">Seat plan</h2><p className="text-sm text-muted-foreground">Tap a seat to close it, such as a broken chair or a pillar. Tap again to open it.</p>
          {ok ? <SeatPlan setup plan={s} selected={[]} onToggle={(k) => edit && put({ closed: s.closed.includes(k) ? s.closed.filter((x) => x !== k) : [...s.closed, k] })} /> : <p className="text-sm text-destructive">Enter 1 to 30 seats for every row.</p>}</Card>
        <Card className="space-y-3 p-4"><h2 className="font-semibold">Seat areas</h2><p className="text-sm text-muted-foreground">The extra is added to the ticket price of the show. Choose the area on each row.</p>
          {s.areas.map((a, i) => { const set = (x: Partial<typeof a>) => { const next = { ...a, ...x }; put({ areas: s.areas.map((y, j) => (j === i ? next : y)), rows: s.rows.map((r) => (r.area && r.area === a.name ? { ...r, area: next.name } : r)) }); }; return <div key={i} className="grid grid-cols-[1.4fr_1fr_2.25rem] gap-2"><Input aria-label="Area name" placeholder="Name, such as Premium" value={a.name} onChange={(e) => set({ name: e.target.value })} data-testid={`area-name-${i}`} /><Input type="number" min={0} aria-label="Extra per seat (KES)" placeholder="Extra (KES)" value={show(a.extra)} onChange={(e) => set({ extra: num(e.target.value) })} data-testid={`area-extra-${i}`} /><Remove label={`Remove ${a.name || "area"}`} onClick={() => put({ areas: s.areas.filter((_, j) => j !== i), rows: s.rows.map((r) => (r.area === a.name ? { ...r, area: "" } : r)) })} /></div>; })}
          <Button type="button" variant="outline" onClick={() => put({ areas: [...s.areas, { name: "", extra: NaN }] })} data-testid="button-add-area"><Plus className="mr-1 h-4 w-4" />Add area</Button></Card>
        <Card className="space-y-3 p-4"><h2 className="font-semibold">Ticket types</h2><p className="text-sm text-muted-foreground">The first is used when nobody chooses.</p>
          <div className="grid grid-cols-[1.4fr_1fr_2.25rem] gap-2 text-xs text-muted-foreground"><span>Name</span><span>Reduction (%)</span></div>
          {s.kinds.map((k, i) => { const set = (x: Partial<typeof k>) => put({ kinds: s.kinds.map((y, j) => (j === i ? { ...y, ...x } : y)) }); return <div key={i} className="grid grid-cols-[1.4fr_1fr_2.25rem] gap-2"><Input aria-label="Ticket type" placeholder="Name, such as Child" value={k.name} onChange={(e) => set({ name: e.target.value })} data-testid={`kind-name-${i}`} /><Input type="number" min={0} max={100} aria-label="Reduction (%)" value={show(k.off)} onChange={(e) => set({ off: num(e.target.value) })} data-testid={`kind-off-${i}`} /><Remove label={`Remove ${k.name || "type"}`} disabled={s.kinds.length < 2} onClick={() => put({ kinds: s.kinds.filter((_, j) => j !== i) })} /></div>; })}
          <Button type="button" variant="outline" onClick={() => put({ kinds: [...s.kinds, { name: "", off: 0 }] })} data-testid="button-add-kind"><Plus className="mr-1 h-4 w-4" />Add ticket type</Button></Card>
        <Card className="space-y-4 p-4"><h2 className="font-semibold">Booking and door</h2>
          <Two><Field id="hold" label="Keep seats while paying (minutes)" need type="number" step="1" min={2} max={60} value={show(s.holdMinutes)} onChange={(v) => put({ holdMinutes: num(v) })} /><Field id="opens" label="Door opens before the start (minutes)" need type="number" step="1" value={show(s.opensBefore)} onChange={(v) => put({ opensBefore: num(v) })} /></Two>
          <Pick id="paper" label="Ticket printer paper" value={String(s.ticketWidth)} onChange={(v) => put({ ticketWidth: v === "58" ? 58 : 80 })} options={[{ v: "80", t: "80 mm" }, { v: "58", t: "58 mm" }]} />
          <Two><Pick id="entrance" label="Entrance, beside row" value={s.door?.row ?? ""} onChange={(row) => put({ door: row ? { row, side: s.door?.side ?? "left" } : null })} blank="Not shown" options={s.rows.map((r) => ({ v: r.row, t: `Row ${r.row}` }))} />{s.door && <Pick id="entrance-side" label="Side of the entrance" value={s.door.side} onChange={(side) => put({ door: { row: s.door!.row, side: side === "right" ? "right" : "left" } })} options={[{ v: "left", t: "Next to seat 1" }, { v: "right", t: "Next to the last seat" }]} />}</Two></Card>
        <Card className="space-y-3 p-4"><h2 className="font-semibold">Snacks sold with the seat</h2><p className="text-sm text-muted-foreground">Guests can add these when booking online. Dishes that need a choice are not listed.</p>
          <Input placeholder="Search the menu" aria-label="Search the menu" value={find} onChange={(e) => setFind(e.target.value)} /><div className="max-h-64 space-y-2 overflow-y-auto pr-1">{dishes.map((d) => <Tick key={d.id} id={`snack-${d.id}`} label={`${d.name} · ${formatKES(d.price)}`} checked={s.snackIds.includes(d.id)} onChange={(on) => put({ snackIds: on ? [...s.snackIds, d.id] : s.snackIds.filter((x) => x !== d.id) })} />)}{!dishes.length && <p className="text-sm text-muted-foreground">Nothing matches.</p>}</div></Card>
      </div>
      {edit && <Button disabled={!ok || send.isPending} onClick={() => send.mutate({ method: "PUT", url: "/api/movie-setup", body: s, ok: "Movie room setup saved" })} data-testid="button-save-setup">{send.isPending ? "Saving…" : "Save setup"}</Button>}
    </fieldset>
  );
}
export default function MovieSetupPage() {
  const { data: user } = useCurrentUser(), { data, error } = useQuery<MovieSetupHome>({ queryKey: ["/api/movie-setup"], refetchOnMount: "always" });
  return <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="Movie room setup" description="Seat plan, prices, tickets and snacks" />{error ? <Bad e={error} /> : !data ? <Loading /> : <Setup home={data} edit={may(user, "EVT019")} />}</div>;
}
