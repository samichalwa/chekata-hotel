// Movie room door: scan tickets with the phone camera, see who is in, and the record of every scan.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Popcorn, XCircle } from "lucide-react";
import { FormDialog, Pick, useSend } from "@/components/form-parts";
import { Bad, dayLabel, Empty, Loading, stamp } from "@/components/page-parts";
import { QrCamera } from "@/components/scan-table-qr";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { usePageTab } from "@/lib/page-tab";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { DoorHome, MovieSnacks, ScanReply } from "@shared/movies";

const P = "/api/movie-tickets", STATE = { soon: "Door not open yet", open: "Door open", over: "Over" } as const;
function SendSnacks({ s, onClose }: { s: MovieSnacks; onClose: () => void }) {
  const { data: staff = [] } = useQuery<{ id: number; name: string }[]>({ queryKey: ["/api/pos/servers"] }), [by, setBy] = useState(localStorage.getItem("chekata.orderpad.server") ?? ""), send = useSend(/^\/api\/(movie-tickets|pos|orders)/, onClose);
  return <FormDialog title={`Send the snacks of ${s.guest}`} text={`${s.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}. Already paid: ${formatKES(s.total)}.`} onClose={onClose} busy={send.isPending} ready={staff.some((x) => String(x.id) === by)} save="Send" onSave={() => send.mutate({ method: "POST", url: `${P}/snacks/${s.id}/send`, body: { servedByStaffId: Number(by) }, ok: "Snacks sent" })}><Pick id="server" label="Served by" need value={by} onChange={setBy} options={staff.map((x) => ({ v: String(x.id), t: x.name }))} /></FormDialog>;
}

function Check({ h }: { h: DoorHome }) {
  const [camera, setCamera] = useState(false), [showId, setShowId] = useState(""), [code, setCode] = useState(""), [r, setR] = useState<ScanReply | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [snacks, setSnacks] = useState<MovieSnacks | null>(null);
  const scan = async (text: string) => {
    setBusy(true); setError("");
    try { const x: ScanReply = await (await apiRequest("POST", `${P}/scan`, { code: text, showId: Number(showId) || null })).json(); setR(x); navigator.vibrate?.(x.ok ? 120 : [120, 80, 120]); void queryClient.invalidateQueries({ queryKey: [P] }); }
    catch (e) { setR(null); setError(e instanceof TypeError ? "No connection, so the ticket was not checked. Scan it again." : errText(e)); if (!/ticket\//i.test(text)) setCode((c) => c || text); }
    setBusy(false); return null;
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="space-y-4 p-4">
        <Pick id="door-show" label="Show at this door" value={showId} onChange={setShowId} blank="Any show that is open now" options={h.shows.filter((s) => s.state !== "over").map((s) => ({ v: String(s.id), t: `${s.name}, ${dayLabel(s.day)} ${s.start}` }))} />
        {r ? <div className={`space-y-3 rounded-lg p-5 text-center text-white ${r.ok ? "bg-green-700" : "bg-red-700"}`} role="alert" data-testid="box-scan-result">
            {r.ok ? <CheckCircle2 className="mx-auto h-12 w-12" /> : <XCircle className="mx-auto h-12 w-12" />}<p className="text-2xl font-bold" data-testid="text-scan-result">{r.ok ? "Let in" : "Do not let in"}</p>
            {r.seat && <p className="text-4xl font-bold">{r.seat}{r.kind ? <span className="block text-base font-medium">{r.kind}</span> : null}</p>}{!r.ok && <p className="font-medium">{r.result}</p>}{r.guest && <p>{r.guest}</p>}{r.ok && r.show && <p className="text-sm">{r.show}</p>}
            <div className="flex flex-wrap justify-center gap-2">{r.snacks && <Button variant="secondary" onClick={() => setSnacks(r.snacks)}><Popcorn className="mr-1 h-4 w-4" />Send snacks</Button>}<Button variant="secondary" onClick={() => setR(null)} data-testid="button-next-ticket">Next ticket</Button></div></div>
          : camera ? <><QrCamera onText={scan} paused={busy} instead="Type the ticket number below." /><Button variant="outline" onClick={() => setCamera(false)}>Close the camera</Button></>
          : <Button className="h-14 w-full text-base" onClick={() => setCamera(true)} data-testid="button-open-camera">Scan a ticket</Button>}
        {/* A handheld scanner types the ticket here and presses Enter. The box is emptied at once, ready for the next ticket. */}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) { setCode(""); void scan(code); } }}><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Or type the ticket number" aria-label="Ticket number" autoCapitalize="characters" autoComplete="off" data-testid="input-ticket-code" /><Button type="submit" variant="outline" disabled={!code.trim()} data-testid="button-check-code">Check</Button></form>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </Card>
      <div className="space-y-4">
        {h.shows.length ? <Card className="divide-y divide-border">{h.shows.map((s) => <div key={s.id} className="flex items-start justify-between gap-3 p-4" data-testid={`door-show-${s.id}`}><div className="min-w-0"><p className="font-medium">{s.name}</p><p className="text-sm text-muted-foreground">{dayLabel(s.day)} {s.start}{s.end ? `–${s.end}` : ""} · {STATE[s.state]}</p>{s.unpaid > 0 && <p className="text-sm text-destructive">{s.unpaid} {s.unpaid === 1 ? "seat is" : "seats are"} not paid in full</p>}</div><p className="shrink-0 text-right"><b className="text-lg tabular-nums">{s.inside} of {s.sold}</b><span className="block text-xs text-muted-foreground">let in</span></p></div>)}</Card> : <Empty>No show today.</Empty>}
        {h.snacks.length > 0 && <Card className="divide-y divide-border"><p className="p-3 text-sm font-semibold">Snacks paid with the seats</p>{h.snacks.map((s) => <div key={s.id} className="flex items-center justify-between gap-3 p-3 text-sm"><div className="min-w-0"><p className="font-medium">{s.guest}</p><p className="text-muted-foreground">{s.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p></div>{s.sentAt ? <Badge variant="outline">Sent {s.orderNos}</Badge> : <Button size="sm" variant="outline" onClick={() => setSnacks(s)} data-testid={`button-send-snacks-${s.id}`}>Send</Button>}</div>)}</Card>}
      </div>
      {snacks && <SendSnacks s={snacks} onClose={() => { setSnacks(null); setR((x) => x && { ...x, snacks: null }); }} />}
    </div>
  );
}

export default function MovieDoorPage() {
  const { data: user } = useCurrentUser(), scans = may(user, "EVT017"), [tab, setTab] = usePageTab("/movie-tickets", "check"), { data: h, error } = useQuery<DoorHome>({ queryKey: [P], refetchOnMount: "always", refetchInterval: 20_000 }), [find, setFind] = useState(""), [show, setShow] = useState("all");
  const page = scans ? tab : "record", shows = Array.from(new Set(h?.scans.map((s) => s.show).filter(Boolean))) as string[], list = (h?.scans ?? []).filter((s) => (show === "all" || s.show === show) && `${s.code} ${s.guest ?? ""} ${s.seat ?? ""} ${s.by} ${s.result}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="Check movie tickets" description="Each ticket opens once, only for the show, date and time paid for" />
      {error ? <Bad e={error} /> : !h ? <Loading /> : <Tabs value={page} onValueChange={setTab}>
        <TabsList>{scans && <TabsTrigger value="check">Check tickets</TabsTrigger>}<TabsTrigger value="record" data-testid="tab-scan-record">Scan record</TabsTrigger></TabsList>
        {scans && <TabsContent value="check" className="mt-4"><Check h={h} /></TabsContent>}
        <TabsContent value="record" className="mt-4 space-y-3">
          <div className="flex flex-wrap gap-2"><Input className="w-full sm:w-64" placeholder="Search" aria-label="Search scans" value={find} onChange={(e) => setFind(e.target.value)} /><select className="h-10 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm" aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All shows</option>{shows.map((s) => <option key={s}>{s}</option>)}</select></div>
          {!list.length ? <Empty>{h.scans.length ? "Nothing matches." : "No ticket scanned in the last 60 days."}</Empty> : <Card className="divide-y divide-border">{list.map((s) => <div key={s.id} className="flex items-start justify-between gap-3 p-3 text-sm" data-testid={`scan-${s.id}`}><div className="min-w-0"><p className="font-medium">{s.guest ?? "Unknown ticket"}{s.seat ? ` · seat ${s.seat}` : ""}</p><p className="text-muted-foreground">{s.show ?? s.code}</p><p className={s.ok ? "text-muted-foreground" : "text-destructive"}>{s.result}</p></div><div className="shrink-0 text-right"><Badge variant={s.ok ? "secondary" : "destructive"}>{s.ok ? "Let in" : "Refused"}</Badge><p className="mt-1 text-xs text-muted-foreground">{stamp(s.at)}<span className="block">by {s.by}</span>{s.show && <span className="block font-mono">{s.code}</span>}</p></div></div>)}</Card>}
        </TabsContent></Tabs>}
    </div>
  );
}
