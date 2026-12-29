// Orders guests send from the table QR: staff accept them on to a bill, or refuse with a reason.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { Link } from "wouter";
import { Field, FormDialog, Pick, Tick, Two, useSend } from "@/components/form-parts";
import { Bad, Empty, Loading, stamp } from "@/components/page-parts";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { formatKES } from "@/lib/format";
import type { TableOrder, TableOrderHome, TableOrderSettings } from "@shared/daily";

const P = "/api/table-orders", CHANGED = /^\/api\/(table-orders|pos|orders|kitchen)/, SERVER = "chekata.orderpad.server";
const STATUS = { waiting: "Waiting", taking: "Being accepted", accepted: "Accepted", refused: "Refused", missed: "Not answered" } as const;
const lines = (o: TableOrder) => o.items.map((i, k) => <p key={k} className="text-sm"><b>{i.quantity} ×</b> {i.name}{i.notes ? <span className="text-muted-foreground"> · {i.notes}</span> : null}</p>);

function Accept({ o, onClose }: { o: TableOrder; onClose: () => void }) {
  const { data: staff = [] } = useQuery<{ id: number; name: string }[]>({ queryKey: ["/api/pos/servers"] }), [by, setBy] = useState(localStorage.getItem(SERVER) ?? ""), [bill, setBill] = useState(o.bills.length === 1 ? String(o.bills[0].id) : o.bills.length ? "" : "new"), send = useSend(CHANGED, onClose);
  return <FormDialog title={`${o.guest} at ${o.table}`} text="Food goes to the kitchen and everything goes on the bill." onClose={onClose} busy={send.isPending} save="Accept order" ready={!!bill && staff.some((s) => String(s.id) === by)} onSave={() => { localStorage.setItem(SERVER, by); send.mutate({ method: "POST", url: `${P}/${o.id}/accept`, body: { servedByStaffId: Number(by), customerId: bill === "new" ? null : Number(bill) }, ok: "Order accepted" }); }}>
    <div className="rounded-md border p-3">{lines(o)}<p className="mt-1 text-sm font-semibold">{formatKES(o.total)}</p></div>
    <Pick id="bill" label="Bill" need value={bill} onChange={setBill} options={[...o.bills.map((b) => ({ v: String(b.id), t: `${b.name ?? "Customer"} · ${b.number}` })), { v: "new", t: `New bill for ${o.guest}` }]} />
    <Pick id="server" label="Served by" need value={by} onChange={setBy} options={staff.map((x) => ({ v: String(x.id), t: x.name }))} /></FormDialog>;
}
function Refuse({ o, onClose }: { o: TableOrder; onClose: () => void }) {
  const [reason, setReason] = useState(""), send = useSend(CHANGED, onClose);
  return <FormDialog danger title={`Refuse the order of ${o.guest}`} onClose={onClose} busy={send.isPending} save="Refuse order" ready={reason.trim().length > 2} onSave={() => send.mutate({ method: "POST", url: `${P}/${o.id}/refuse`, body: { reason }, ok: "Order refused" })}><Field id="reason" label="Reason" need rows={2} value={reason} onChange={setReason} hint="The guest sees this on the phone." /></FormDialog>;
}
function Setup({ s, onClose }: { s: TableOrderSettings; onClose: () => void }) {
  const [on, setOn] = useState(s.enabled), [r, setR] = useState(String(s.remindMinutes)), [m, setM] = useState(String(s.maxWaiting)), send = useSend(CHANGED, onClose);
  return <FormDialog title="Orders from tables" onClose={onClose} busy={send.isPending} ready={!!r && !!m} onSave={() => send.mutate({ method: "PUT", url: `${P}/settings`, body: { enabled: on, remindMinutes: Number(r), maxWaiting: Number(m) }, ok: "Set-up saved" })}><Tick id="on" label="Guests can order by scanning the table QR code" checked={on} onChange={setOn} /><Two><Field id="remind" label="Remind staff after (minutes)" need type="number" step="1" min={1} value={r} onChange={setR} /><Field id="max" label="Orders a table can have waiting" need type="number" step="1" min={1} value={m} onChange={setM} /></Two></FormDialog>;
}

export default function TableOrdersPage() {
  const { data: user } = useCurrentUser(), { data: h, error } = useQuery<TableOrderHome>({ queryKey: [P], refetchOnMount: "always", refetchInterval: 10_000 }), [accept, setAccept] = useState<TableOrder | null>(null), [refuse, setRefuse] = useState<TableOrder | null>(null), [setup, setSetup] = useState(false);
  const act = may(user, "FNB022"), waiting = h?.orders.filter((o) => o.status === "waiting" || o.status === "taking") ?? [], done = h?.orders.filter((o) => !waiting.includes(o)) ?? [];
  return (
    <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="Orders from tables" description="Guests order from the table QR code. You accept before it reaches the kitchen" action={h && may(user, "FNB023") ? <Button variant="outline" onClick={() => setSetup(true)} data-testid="button-table-order-setup"><SlidersHorizontal className="mr-1 h-4 w-4" />Set-up</Button> : undefined} />
      {error ? <Bad e={error} /> : !h ? <Loading /> : <>
        {!h.settings.enabled && <Card className="border-amber-500 p-3 text-sm">Ordering from tables is off. Guests who scan a table QR code can only see and pay their bill.</Card>}
        {!waiting.length ? <Empty>No order is waiting.</Empty> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{waiting.map((o) => <Card key={o.id} className="flex flex-col gap-3 p-4" data-testid={`table-order-${o.id}`}><div className="flex justify-between gap-3"><div><p className="text-lg font-semibold">{o.table}</p><p className="text-sm text-muted-foreground">{o.guest} · {stamp(o.at)}</p></div><b className="tabular-nums">{formatKES(o.total)}</b></div><div className="flex-1">{lines(o)}</div>{o.status === "taking" ? <Badge variant="secondary" className="self-start">{STATUS.taking} by {o.by}</Badge> : act && <div className="flex gap-2"><Button className="flex-1" onClick={() => setAccept(o)} data-testid={`button-accept-${o.id}`}>Accept</Button><Button variant="outline" onClick={() => setRefuse(o)} data-testid={`button-refuse-${o.id}`}>Refuse</Button></div>}</Card>)}</div>}
        {done.length > 0 && <Card className="divide-y divide-border"><p className="p-3 text-sm font-semibold">Answered today</p>{done.map((o) => <div key={o.id} className="flex items-start justify-between gap-3 p-3 text-sm"><div className="min-w-0"><p className="font-medium">{o.table} · {o.guest}</p><p className="text-muted-foreground">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>{o.reason && <p className="text-destructive">{o.reason}</p>}{o.orderNos && <p className="text-muted-foreground">Order {o.orderNos}</p>}</div><div className="shrink-0 text-right"><Badge variant={o.status === "accepted" ? "secondary" : "outline"}>{STATUS[o.status]}</Badge><p className="mt-1 text-xs text-muted-foreground">{stamp(o.decidedAt ?? o.at)}{o.by ? <span className="block">by {o.by}</span> : null}</p></div></div>)}</Card>}</>}
      {accept && <Accept o={accept} onClose={() => setAccept(null)} />}{refuse && <Refuse o={refuse} onClose={() => setRefuse(null)} />}{setup && h && <Setup s={h.settings} onClose={() => setSetup(false)} />}
    </div>
  );
}
/** The line on the order pad while guests wait for an answer. */
export function TableOrdersWaiting() {
  const { data: user } = useCurrentUser(), on = may(user, "FNB021"), { data } = useQuery<TableOrderHome>({ queryKey: [P], enabled: on, refetchInterval: 15_000 }), n = data?.orders.filter((o) => o.status === "waiting").length ?? 0;
  return on && n ? <Link href="/table-orders" className="block rounded-md border border-amber-500 bg-amber-500/10 p-3 text-sm font-medium" data-testid="link-table-orders-waiting">{n} order{n === 1 ? "" : "s"} from tables waiting. Open</Link> : null;
}
