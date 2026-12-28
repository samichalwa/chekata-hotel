import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { usePageTab } from "@/lib/page-tab";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { NOTES, SHIFT_STATUS, type Shift, type Till } from "@shared/cash-shifts";

const P = "/api/cashier-shifts";
const when = (t: number) => new Date(t).toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const gap = (d: number) => `${formatKES(Math.abs(d))} ${d < 0 ? "short" : "over"}`;

function useSend(done?: (r: any) => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { method?: string; url: string; body?: unknown; ok?: string }) => { const r = await apiRequest(v.method ?? "POST", `${P}/${v.url}`, v.body ?? {}); return r.status === 204 ? null : r.json(); },
    onSuccess: (r, v) => { queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(P) }); if (v.ok) toast({ title: v.ok }); done?.(r); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
}
const Loading = ({ error }: { error: unknown }) => <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card>;

function OpenDialog({ tills, onClose }: { tills: Till[]; onClose: () => void }) {
  const free = tills.filter((t) => !t.busy), first = free.length === 1 ? free[0] : null;
  const [till, setTill] = useState(first ? String(first.id) : ""), [cash, setCash] = useState(first ? String(first.float) : ""), send = useSend(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>Open a shift</DialogTitle><DialogDescription>Count the cash already in the till before you take any payment.</DialogDescription></DialogHeader>
    <div className="space-y-3">
      <div className="space-y-1"><Label htmlFor="os-till">Till<Req /></Label><Select value={till} onValueChange={(v) => { setTill(v); setCash(String(tills.find((t) => String(t.id) === v)?.float ?? "")); }}><SelectTrigger id="os-till" data-testid="select-till"><SelectValue placeholder="Choose the till" /></SelectTrigger>
        <SelectContent>{tills.map((t) => <SelectItem key={t.id} value={String(t.id)} disabled={!!t.busy}>{t.name}{t.busy ? ` (in use by ${t.busy})` : ""}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="os-cash">Starting cash (KES)<Req /></Label><Input id="os-cash" type="number" min={0} step="0.01" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} data-testid="input-starting-cash" /></div>
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || !till || cash === ""} onClick={() => send.mutate({ url: "open", body: { tillId: Number(till), opening: Number(cash) }, ok: "Shift opened" })} data-testid="button-open-save">Open shift</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function CountDialog({ shift, onClose, onDone }: { shift: Shift; onClose: () => void; onDone: (s: Shift) => void }) {
  const [n, setN] = useState<Record<number, string>>({}), [total, setTotal] = useState(""), send = useSend(onDone);
  const put = (v: number, x: string) => { const next = { ...n, [v]: x }; setN(next); setTotal(String(NOTES.reduce((t, k) => t + k * (Number(next[k]) || 0), 0))); };
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
    <DialogHeader><DialogTitle>Count the cash</DialogTitle><DialogDescription>{shift.till}. Count everything in the till, including the starting cash of {formatKES(shift.opening)}. {shift.status === "open" ? "Saving the count closes the shift." : `Counting again: ${shift.recountReason}`}</DialogDescription></DialogHeader>
    <div className="grid grid-cols-2 gap-x-4 gap-y-2">{NOTES.map((v) => <div key={v} className="flex items-center gap-2"><Label htmlFor={`n-${v}`} className="w-16 shrink-0 whitespace-nowrap text-right tabular-nums">{v.toLocaleString()} ×</Label><Input id={`n-${v}`} type="number" min={0} step={1} inputMode="numeric" className="min-w-0" value={n[v] ?? ""} onChange={(e) => put(v, e.target.value)} data-testid={`input-note-${v}`} /></div>)}</div>
    <div className="space-y-1"><Label htmlFor="cd-total">Cash counted (KES)<Req /></Label><Input id="cd-total" type="number" min={0} step="0.01" inputMode="decimal" className="text-lg font-semibold" value={total} onChange={(e) => { setN({}); setTotal(e.target.value); }} data-testid="input-counted" /><p className="text-xs text-muted-foreground">Enter the number of each note and coin, or type the total here.</p></div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || total === ""} onClick={() => send.mutate({ url: `${shift.id}/count`, body: { counted: Number(total) } })} data-testid="button-count-save">{shift.status === "open" ? "Save count and close shift" : "Save count"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function WriteDialog({ title, note, label, button, url, field, onClose }: { title: string; note: string; label: string; button: string; url: string; field: string; onClose: () => void }) {
  const [text, setText] = useState(""), send = useSend(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{note}</DialogDescription></DialogHeader>
    <div className="space-y-1"><Label htmlFor="wd-text">{label}<Req /></Label><Textarea id="wd-text" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} data-testid="input-shift-text" /></div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || text.trim().length < 3} onClick={() => send.mutate({ url, body: { [field]: text }, ok: "Saved" })} data-testid="button-shift-text-save">{button}</Button></DialogFooter></DialogContent></Dialog>;
}

const Figure = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className={`tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</dd></div>;

function ShiftCard({ s, allowed, mine, canAccept, onCount }: { s: Shift; allowed: number; mine: boolean; canAccept?: boolean; onCount?: () => void }) {
  const [ask, setAsk] = useState<"reason" | "recount" | null>(null), send = useSend(), closed = s.expected !== null, needs = s.status === "to_accept" && !s.reason && Math.abs(s.difference ?? 0) > allowed;
  const others = new Map<string, number>(); for (const l of s.lines) if (!l.cash) others.set(l.method, (others.get(l.method) ?? 0) + l.amount);
  return <Card className="space-y-3 p-4" data-testid={`card-shift-${s.id}`}>
    <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{mine ? s.till : `${s.cashier}, ${s.till}`}</p><Badge variant={s.status === "accepted" ? "secondary" : s.status === "open" ? "default" : "destructive"}>{SHIFT_STATUS[s.status]}</Badge></div>
    <p className="text-sm text-muted-foreground">Opened {when(s.openedAt)}{s.closedAt ? `, closed ${when(s.closedAt)}` : ` with ${formatKES(s.opening)}`}</p>
    {closed && <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6"><Figure label="Starting cash" value={formatKES(s.opening)} /><Figure label="Cash taken" value={formatKES(s.cashIn!)} /><Figure label="Cash paid out" value={formatKES(s.cashOut!)} /><Figure label="Cash expected" value={formatKES(s.expected!)} /><Figure label="Cash counted" value={formatKES(s.counted!)} /><Figure strong label="Difference" value={s.difference ? gap(s.difference) : "None"} /></dl>}
    {others.size > 0 && <p className="text-sm text-muted-foreground">Not cash: {Array.from(others).map(([k, v]) => `${k} ${formatKES(v)}`).join(", ")}</p>}
    {s.reason && <p className="text-sm">Reason: {s.reason}</p>}
    {s.status === "recount" && <p className="text-sm">Count again: {s.recountReason}</p>}
    {needs && !mine && <p className="text-sm text-muted-foreground">Waiting for the cashier to give the reason.</p>}
    {s.status === "accepted" && !!s.difference && <p className="text-sm text-muted-foreground">Accepted by {s.decidedBy}, {when(s.decidedAt!)}</p>}
    <div className="flex flex-wrap gap-2 empty:hidden">
      {onCount && (s.status === "open" || s.status === "recount") && <Button onClick={onCount} data-testid={`button-count-${s.id}`}>{s.status === "open" ? "Count and close" : "Count again"}</Button>}
      {mine && needs && <Button onClick={() => setAsk("reason")} data-testid={`button-reason-${s.id}`}>Give the reason</Button>}
      {canAccept && !s.mine && s.status === "to_accept" && <><Button disabled={send.isPending || needs} onClick={() => send.mutate({ url: `${s.id}/accept`, ok: "Difference accepted" })} data-testid={`button-accept-${s.id}`}>Accept the difference</Button><Button variant="outline" onClick={() => setAsk("recount")} data-testid={`button-recount-${s.id}`}>Ask for a recount</Button></>}
      {closed && <Button variant="outline" asChild><a href={`${P}/${s.id}/pdf`} target="_blank" rel="noopener noreferrer" data-testid={`button-shift-pdf-${s.id}`}><FileText className="mr-1 h-4 w-4" />Shift report</a></Button>}
    </div>
    {ask === "reason" && <WriteDialog title="Reason for the difference" note={`The till is ${gap(s.difference!)}. The office will see your reason.`} label="Reason" button="Send to the office" url={`${s.id}/reason`} field="reason" onClose={() => setAsk(null)} />}
    {ask === "recount" && <WriteDialog title="Ask for a recount" note={`${s.cashier} will be told to count ${s.till} again.`} label="What to check" button="Ask for a recount" url={`${s.id}/recount`} field="reason" onClose={() => setAsk(null)} />}
  </Card>;
}

function MyShift() {
  const q = useQuery<{ tills: Till[]; allowed: number; shifts: Shift[] }>({ queryKey: [`${P}/mine`] }), { data: user } = useCurrentUser(), can = may(user, "CSH002");
  const [open, setOpen] = useState(false), [count, setCount] = useState<Shift | null>(null), [reason, setReason] = useState<Shift | null>(null), { toast } = useToast();
  if (!q.data) return <Loading error={q.error} />;
  const { shifts, tills, allowed } = q.data, active = shifts.find((s) => s.status === "open" || s.status === "recount");
  const counted = (s: Shift & { needsReason?: boolean }) => { setCount(null); if (s.needsReason) setReason(s); else toast({ title: s.difference ? "Shift closed" : "Shift closed, no difference", description: s.difference ? `The till is ${gap(s.difference)}. Sent to the office.` : "The cash matches the payments recorded." }); };
  return <div className="space-y-4">
    {!active && <Card className="flex flex-wrap items-center justify-between gap-3 p-4"><p className="text-sm">{tills.length ? "You have no shift open." : "No till has been added yet. Tills are added in Shift setup."}</p>{can && tills.length > 0 && <Button onClick={() => setOpen(true)} data-testid="button-open-shift">Open a shift</Button>}</Card>}
    {shifts.map((s) => <ShiftCard key={s.id} s={s} mine allowed={allowed} onCount={can && s === active ? () => setCount(s) : undefined} />)}
    {open && <OpenDialog tills={tills} onClose={() => setOpen(false)} />}
    {count && <CountDialog shift={count} onClose={() => setCount(null)} onDone={counted} />}
    {reason && <WriteDialog title="Reason for the difference" note={`You counted ${formatKES(reason.counted!)}. The payments recorded come to ${formatKES(reason.expected!)}, so the till is ${gap(reason.difference!)}.`} label="Reason" button="Send to the office" url={`${reason.id}/reason`} field="reason" onClose={() => setReason(null)} />}
  </div>;
}

function AllShifts() {
  const q = useQuery<{ shifts: Shift[]; allowed: number; loose: { name: string; amount: number; payments: number; last: number }[]; canAccept: boolean }>({ queryKey: [`${P}/all`] });
  if (!q.data) return <Loading error={q.error} />;
  const { shifts, loose, canAccept, allowed } = q.data;
  return <div className="space-y-4">
    {loose.length > 0 && <Card className="space-y-2 p-4" data-testid="card-loose"><h2 className="text-base font-semibold">Cash taken with no shift open (last 14 days)</h2><ul className="space-y-1 text-sm">{loose.map((l) => <li key={l.name} className="flex flex-wrap justify-between gap-x-4"><span>{l.name}<span className="text-muted-foreground">, {l.payments} payment{l.payments === 1 ? "" : "s"}, last {when(l.last)}</span></span><span className="font-medium tabular-nums">{formatKES(l.amount)}</span></li>)}</ul></Card>}
    {!shifts.length && <Card className="p-6 text-center text-sm text-muted-foreground">No shifts yet.</Card>}
    {shifts.map((s) => <ShiftCard key={s.id} s={s} mine={false} allowed={allowed} canAccept={canAccept} />)}
  </div>;
}

type SetupData = { allowed: number; accountId: number | null; tills: Till[]; accounts: { id: number; code: string; name: string }[] };
function TillDialog({ till, onClose }: { till: Till | null; onClose: () => void }) {
  const [name, setName] = useState(till?.name ?? ""), [cash, setCash] = useState(till ? String(till.float) : ""), [active, setActive] = useState(till?.active ?? true), send = useSend(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{till ? "Change till" : "Add a till"}</DialogTitle><DialogDescription>Each till is one cash drawer, such as Reception or Bar.</DialogDescription></DialogHeader>
    <div className="space-y-3"><div className="space-y-1"><Label htmlFor="td-name">Till name<Req /></Label><Input id="td-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} data-testid="input-till-name" /></div>
      <div className="space-y-1"><Label htmlFor="td-cash">Usual starting cash (KES)<Req /></Label><Input id="td-cash" type="number" min={0} step="0.01" value={cash} onChange={(e) => setCash(e.target.value)} data-testid="input-till-cash" /></div>
      <div className="flex items-center justify-between"><Label htmlFor="td-on">In use</Label><Switch id="td-on" checked={active} onCheckedChange={setActive} /></div></div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || !name.trim() || cash === ""} onClick={() => send.mutate({ method: till ? "PATCH" : "POST", url: till ? `tills/${till.id}` : "tills", body: { name, float: Number(cash), active }, ok: "Till saved" })} data-testid="button-till-save">Save</Button></DialogFooter></DialogContent></Dialog>;
}
function Setup() {
  const q = useQuery<SetupData>({ queryKey: [`${P}/setup`] }), { data: user } = useCurrentUser(), can = may(user, "CSH006"), send = useSend();
  const [allowed, setAllowed] = useState(""), [account, setAccount] = useState(""), [edit, setEdit] = useState<Till | null | "new">(null);
  useEffect(() => { if (q.data) { setAllowed(String(q.data.allowed)); setAccount(q.data.accountId ? String(q.data.accountId) : ""); } }, [q.data]);
  if (!q.data) return <Loading error={q.error} />;
  return <div className="space-y-4">
    <Card><div className="flex items-center justify-between gap-2 border-b border-card-border px-4 py-2"><h2 className="text-base font-semibold">Tills</h2>{can && <Button size="sm" onClick={() => setEdit("new")} data-testid="button-add-till"><Plus className="mr-1 h-4 w-4" />Add a till</Button>}</div>
      {!q.data.tills.length ? <p className="p-4 text-sm text-muted-foreground">No tills yet.</p> : <ul className="divide-y divide-border">{q.data.tills.map((t) => <li key={t.id} className="flex items-center gap-2 px-4 py-2 text-sm" data-testid={`row-till-${t.id}`}><span className="min-w-0 flex-1"><span className="font-medium">{t.name}</span>{!t.active && <Badge variant="secondary" className="ml-2">Off</Badge>}<span className="block text-xs text-muted-foreground">Usual starting cash {formatKES(t.float)}{t.busy ? `. In use by ${t.busy}` : ""}</span></span>
        {can && <><Button size="icon" variant="ghost" title="Change" aria-label={`Change ${t.name}`} onClick={() => setEdit(t)}><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" title="Delete" aria-label={`Delete ${t.name}`} disabled={send.isPending} onClick={() => window.confirm(`Delete ${t.name}?`) && send.mutate({ method: "DELETE", url: `tills/${t.id}`, ok: "Till deleted" })}><Trash2 className="h-4 w-4" /></Button></>}</li>)}</ul>}</Card>
    <fieldset disabled={!can} className="min-w-0"><Card className="space-y-3 p-4"><h2 className="text-base font-semibold">Differences</h2>
      <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1"><Label htmlFor="se-allowed">Difference that needs no reason (KES)<Req /></Label><Input id="se-allowed" type="number" min={0} step="0.01" value={allowed} onChange={(e) => setAllowed(e.target.value)} data-testid="input-allowed" /><p className="text-xs text-muted-foreground">With 0, every difference needs a reason. The office still accepts every difference.</p></div>
        <div className="space-y-1"><Label htmlFor="se-account">Account for shortages and excess<Req /></Label><Select value={account} onValueChange={setAccount}><SelectTrigger id="se-account" data-testid="select-gap-account"><SelectValue placeholder="Choose the account" /></SelectTrigger><SelectContent>{q.data.accounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} {a.name}</SelectItem>)}</SelectContent></Select></div></div>
      {can && <div className="flex justify-end"><Button disabled={send.isPending || !account || allowed === ""} onClick={() => send.mutate({ method: "PUT", url: "setup", body: { allowed: Number(allowed), accountId: Number(account) }, ok: "Shift setup saved" })} data-testid="button-shift-setup-save">Save</Button></div>}</Card></fieldset>
    {edit && <TillDialog till={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
  </div>;
}

export default function CashierShiftPage() {
  const [tab, setTab] = usePageTab("/cashier-shift", "mine");
  return <div className="w-full space-y-4 p-4 sm:p-6">
    <PageHeader title="Cashier shift" description="Open with the starting cash, count the till at the end, and the app compares it with the payments recorded." />
    <Tabs page value={tab} onValueChange={setTab}><TabsList><TabsTrigger value="mine">My shift</TabsTrigger><TabsTrigger value="all">All shifts</TabsTrigger><TabsTrigger value="setup">Setup</TabsTrigger></TabsList>
      <TabsContent value="mine" className="mt-4"><MyShift /></TabsContent><TabsContent value="all" className="mt-4"><AllShifts /></TabsContent><TabsContent value="setup" className="mt-4"><Setup /></TabsContent></Tabs>
  </div>;
}
