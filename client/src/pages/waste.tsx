import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Settings2 } from "lucide-react";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { CHANGE_STATUS } from "@/components/waiting-changes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { usePageTab } from "@/lib/page-tab";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { WasteChoices, WasteReport, WasteRow } from "@shared/waste";

const P = "/api/waste", today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), num = (v: number) => v.toLocaleString("en-KE", { maximumFractionDigits: 3 });
function useSend(done: () => void) {
  const { toast } = useToast();
  return useMutation({ mutationFn: async (v: { method: string; url: string; body: unknown; ok: string; text?: string }) => apiRequest(v.method, `${P}${v.url}`, v.body), onSuccess: (_r, v) => { queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(waste|changes)/.test(String(q.queryKey[0])) }); toast({ title: v.ok, description: v.text }); done(); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }) });
}
const Pick = ({ id, label, value, onChange, options, none }: { id: string; label: string; value: string; onChange: (v: string) => void; options: { v: string; t: string }[]; none: string }) => <div className="space-y-1"><Label htmlFor={`w-${id}`}>{label}<Req /></Label>
  <Select value={value || undefined} onValueChange={onChange} disabled={!options.length}><SelectTrigger id={`w-${id}`} data-testid={`select-waste-${id}`}><SelectValue placeholder={options.length ? "Choose" : none} /></SelectTrigger><SelectContent>{options.map((o) => <SelectItem key={o.v} value={o.v}>{o.t}</SelectItem>)}</SelectContent></Select></div>;

function Add({ c, onClose }: { c: WasteChoices; onClose: () => void }) {
  const [v, setV] = useState({ kind: "item", store: c.stores.length === 1 ? String(c.stores[0].id) : "", itemId: "", dishId: "", quantity: "", reason: "", note: "", day: today() }), send = useSend(onClose), put = (x: Partial<typeof v>) => setV({ ...v, ...x });
  const store = c.stores.find((s) => String(s.id) === v.store), item = store?.items.find((i) => String(i.id) === v.itemId), over = v.kind === "item" && item && Number(v.quantity) > item.balance;
  const ready = v.store && (v.kind === "item" ? v.itemId : v.dishId) && Number(v.quantity) > 0 && v.reason && v.day && !over;
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>Record waste</DialogTitle><DialogDescription>It leaves stock once it is approved.</DialogDescription></DialogHeader>
    <div className="space-y-4">
      <RadioGroup value={v.kind} onValueChange={(kind) => put({ kind, quantity: "" })} className="flex flex-wrap gap-4">{[["item", "Stock item"], ["dish", "Dish or drink from the menu"]].map(([k, t]) => <label key={k} className="flex items-center gap-2 text-sm"><RadioGroupItem value={k} data-testid={`radio-waste-${k}`} />{t}</label>)}</RadioGroup>
      <Pick id="store" label="Store" value={v.store} onChange={(s) => put({ store: s, itemId: "" })} options={c.stores.map((s) => ({ v: String(s.id), t: s.name }))} none="No store you can use" />
      {v.kind === "item" ? <Pick id="item" label="Item" value={v.itemId} onChange={(itemId) => put({ itemId })} options={(store?.items ?? []).map((i) => ({ v: String(i.id), t: `${i.name} (${num(i.balance)} ${i.unit} in stock)` }))} none={store ? "Nothing in stock" : "Choose the store first"} />
        : <Pick id="dish" label="Dish or drink" value={v.dishId} onChange={(dishId) => put({ dishId })} options={c.dishes.map((d) => ({ v: String(d.id), t: d.name }))} none="No dish has a recipe yet" />}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="w-qty">Quantity{v.kind === "item" ? (item ? ` (${item.unit})` : "") : " (servings)"}<Req /></Label><Input id="w-qty" type="number" min={0} step="any" value={v.quantity} onChange={(e) => put({ quantity: e.target.value })} data-testid="input-waste-quantity" />{over && <p className="text-xs text-destructive">Only {num(item.balance)} {item.unit} in stock.</p>}</div>
        <div className="space-y-1"><Label htmlFor="w-day">Day it happened<Req /></Label><Input id="w-day" type="date" max={today()} value={v.day} onChange={(e) => put({ day: e.target.value })} /></div></div>
      <Pick id="reason" label="Reason" value={v.reason} onChange={(reason) => put({ reason })} options={c.reasons.map((r) => ({ v: r, t: r }))} none="Add reasons under All lookup lists" />
      <div className="space-y-1"><Label htmlFor="w-note">What happened (optional)</Label><Textarea id="w-note" rows={2} value={v.note} onChange={(e) => put({ note: e.target.value })} data-testid="input-waste-note" /></div>
    </div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Go back</Button><Button disabled={!ready || send.isPending} onClick={() => send.mutate({ method: "POST", url: "", body: { storeId: Number(v.store), [v.kind === "item" ? "itemId" : "dishId"]: Number(v.kind === "item" ? v.itemId : v.dishId), quantity: Number(v.quantity), reason: v.reason, note: v.note, day: v.day }, ok: "Waste recorded", text: "Sent for approval." })} data-testid="button-save-waste">{send.isPending ? "Saving…" : "Save"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
function Setup({ c, onClose }: { c: WasteChoices; onClose: () => void }) {
  const [id, setId] = useState(c.account ? String(c.account.id) : "0"), send = useSend(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent><DialogHeader><DialogTitle>Waste setup</DialogTitle><DialogDescription>The account that carries the cost of waste. The reasons are under All lookup lists, Waste Reason.</DialogDescription></DialogHeader>
    <div className="space-y-1"><Label htmlFor="w-acc">Account for waste<Req /></Label><Select value={id} onValueChange={setId}><SelectTrigger id="w-acc" data-testid="select-waste-account"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="0">Same as stock adjustments (5230)</SelectItem>{c.accounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} {a.name}</SelectItem>)}</SelectContent></Select></div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Go back</Button><Button disabled={send.isPending} onClick={() => send.mutate({ method: "PUT", url: "/setup", body: { accountId: Number(id) || null }, ok: "Saved" })}>Save</Button></DialogFooter></DialogContent></Dialog>;
}
const State = ({ s }: { s: string }) => <Badge className="shrink-0 whitespace-nowrap" variant={s === "approved" ? "default" : s.startsWith("pending") ? "secondary" : "outline"}>{CHANGE_STATUS[s] ?? s}</Badge>;

function Records({ c }: { c?: WasteChoices }) {
  const { data: user } = useCurrentUser(), { data, isLoading } = useQuery<WasteRow[]>({ queryKey: [P], refetchOnMount: "always" }), [dialog, setDialog] = useState<"add" | "setup" | null>(null), [find, setFind] = useState(""), [open, setOpen] = useState<number | null>(null);
  const rows = (data ?? []).filter((r) => [r.number, r.what, r.reason, r.store, r.by, r.note ?? ""].join(" ").toLowerCase().includes(find.toLowerCase()));
  return <div className="space-y-4"><div className="flex flex-wrap items-center gap-2">{may(user, "FNB018") && <Button disabled={!c} onClick={() => setDialog("add")} data-testid="button-record-waste"><Plus className="mr-1 h-4 w-4" />Record waste</Button>}
    {may(user, "FNB019") && <Button variant="outline" disabled={!c} onClick={() => setDialog("setup")} data-testid="button-waste-setup"><Settings2 className="mr-1 h-4 w-4" />Setup</Button>}
    {(data?.length ?? 0) > 5 && <Input className="w-full sm:ml-auto sm:w-64" placeholder="Search" aria-label="Search waste records" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
    {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !rows.length ? <Card className="p-8 text-center text-sm text-muted-foreground">{find ? "Nothing matches." : "No waste recorded yet."}</Card>
      : <Card className="divide-y divide-border">{rows.map((r) => <button key={r.id} type="button" className="block w-full p-4 text-left" onClick={() => setOpen(open === r.id ? null : r.id)} data-testid={`row-waste-${r.id}`}>
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="font-medium">{r.what}</div><div className="text-sm text-muted-foreground">{r.reason}. {formatDate(r.day)}, {r.store}</div></div><div className="flex flex-col items-end gap-1"><State s={r.status} /><span className="text-sm tabular-nums">{formatKES(r.value)}</span></div></div>
        {open === r.id && <div className="mt-3 space-y-1 text-sm">{r.lines.map((l) => <div key={l.itemId} className="flex justify-between gap-3"><span>{l.name}, {num(l.quantity)} {l.unit}</span><span className="tabular-nums">{formatKES(l.cost)}</span></div>)}{r.note && <div>{r.note}</div>}<div className="text-xs text-muted-foreground">{r.number}, recorded by {r.by}. Approval {r.changeNumber}.</div></div>}</button>)}</Card>}
    {c && dialog === "add" && <Add c={c} onClose={() => setDialog(null)} />}{c && dialog === "setup" && <Setup c={c} onClose={() => setDialog(null)} />}</div>;
}
function Report({ c }: { c?: WasteChoices }) {
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`), [to, setTo] = useState(today()), [store, setStore] = useState("0");
  const { data: r, error } = useQuery<WasteReport>({ queryKey: [`${P}/report?from=${from}&to=${to}&store=${store}`], enabled: !!from && !!to, retry: false, refetchOnMount: "always" });
  const off = (x: WasteReport["items"][number]) => x.missing > 0.0001 ? `${num(x.missing)} short` : x.missing < -0.0001 ? `${num(-x.missing)} over` : "None", sum = (k: "wastedValue" | "missingValue") => (r?.items ?? []).reduce((t, x) => t + x[k], 0);
  return <div className="space-y-4"><Card className="grid gap-3 p-4 sm:grid-cols-3"><div className="space-y-1"><Label htmlFor="wr-from">From</Label><Input id="wr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div><div className="space-y-1"><Label htmlFor="wr-to">To</Label><Input id="wr-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
    <div className="space-y-1"><Label htmlFor="wr-store">Store</Label><Select value={store} onValueChange={setStore}><SelectTrigger id="wr-store"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="0">All stores</SelectItem>{c?.stores.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent></Select></div></Card>
    {error ? <p className="text-sm text-destructive">{errText(error)}</p> : !r ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
      <div className="grid gap-3 sm:grid-cols-2"><Card className="p-4"><div className="text-sm text-muted-foreground">Recorded as waste</div><div className="text-xl font-semibold tabular-nums" data-testid="text-waste-total">{formatKES(sum("wastedValue"))}</div></Card><Card className="p-4"><div className="text-sm text-muted-foreground">Unexplained at stock counts</div><div className="text-xl font-semibold tabular-nums">{formatKES(sum("missingValue"))}</div></Card></div>
      <Card className="p-4"><h2 className="font-semibold">By item</h2><p className="text-sm text-muted-foreground">Unexplained is what stock adjustments took out or put back, apart from sales and waste.</p>
        {!r.items.length ? <p className="py-6 text-center text-sm text-muted-foreground">Nothing sold, wasted or adjusted in these dates.</p> : <div className="mt-2 divide-y divide-border">{r.items.map((x) => <div key={x.id} className="py-3 text-sm" data-testid={`row-waste-item-${x.id}`}><div className="flex justify-between gap-3 font-medium"><span>{x.name}</span><span className="tabular-nums">{formatKES(x.wastedValue + x.missingValue)}</span></div>
          <div className="mt-1 grid grid-cols-3 gap-2">{[["Sold", `${num(x.sold)} ${x.unit}`], ["Wasted", `${num(x.wasted)} ${x.unit}`], ["Unexplained", off(x)]].map(([l, t]) => <div key={l}><div className="text-xs text-muted-foreground">{l}</div><div className={`tabular-nums ${l === "Unexplained" && x.missing > 0.0001 ? "font-medium text-destructive" : ""}`}>{t}</div></div>)}</div></div>)}</div>}</Card>
      {r.reasons.length > 0 && <div className="grid gap-4 sm:grid-cols-2">{([["By reason", r.reasons], ["By person who recorded it", r.people]] as const).map(([t, list]) => <Card key={t} className="p-4"><h2 className="mb-2 font-semibold">{t}</h2>{list.map((x) => <div key={x.name} className="flex justify-between gap-3 py-1 text-sm"><span>{x.name} ({x.times})</span><span className="tabular-nums">{formatKES(x.value)}</span></div>)}</Card>)}</div>}</>}
  </div>;
}
export default function WastePage() {
  const { data: user } = useCurrentUser(), [tab, setTab] = usePageTab("/waste", "records"), { data: c } = useQuery<WasteChoices>({ queryKey: [`${P}/choices`], refetchOnMount: "always" });
  return <div className="w-full space-y-6 p-4 sm:p-6"><PageHeader title="Kitchen and bar waste" description="What was spoiled or spilled, and why" />
    <Tabs page value={tab} onValueChange={setTab}><TabsList>{may(user, "FNB017") && <TabsTrigger value="records" data-testid="tab-waste-records">Records</TabsTrigger>}{may(user, "FNB020") && <TabsTrigger value="report" data-testid="tab-waste-report">Report</TabsTrigger>}</TabsList>
      <TabsContent value="records" className="mt-4"><Records c={c} /></TabsContent><TabsContent value="report" className="mt-4"><Report c={c} /></TabsContent></Tabs></div>;
}
