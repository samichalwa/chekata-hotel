import { Req } from "@/components/required";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { CLEAN_GROUPS, type CleanGroup, type CleanItem, type CleaningSetup } from "@shared/automations";

type SetupData = { setup: CleaningSetup; on: boolean; stores: { id: number; name: string }[]; accounts: { id: number; code: string; name: string }[]; items: { id: number; code: string; name: string; unit: string }[] };
const HELP: Record<CleanGroup, string> = {
  linen: "The number is the pieces in the room. Changed after check-out, and for a guest staying on as set above. It goes to Laundry, not to the store. New linen is requested on an internal requisition, with the reason.",
  toiletries: "The number is the pieces put in the room. The stock item is requested from the store each time it is used in a room.", cleaning: "", tidiness: "", working: "If the cleaner marks an item Not working, a maintenance job is opened.",
};

export function HousekeepingSetup() {
  const q = useQuery<SetupData>({ queryKey: ["/api/housekeeping/setup"] }), { toast } = useToast(), { data: user } = useCurrentUser(), can = may(user, "HSK011");
  const [f, setF] = useState<CleaningSetup | null>(null);
  useEffect(() => { if (q.data && !f) setF(q.data.setup); }, [q.data, f]);
  const save = useMutation({
    mutationFn: () => apiRequest("PUT", "/api/housekeeping/setup", f),
    onSuccess: () => { queryClient.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith("/api/housekeeping") }); toast({ title: "Housekeeping setup saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (q.error) return <Card className="p-6 text-sm text-destructive">{errText(q.error)}</Card>;
  if (!f || !q.data) return <Card className="p-6 text-sm text-muted-foreground">Loading…</Card>;
  const set = (x: Partial<CleaningSetup>) => setF({ ...f, ...x }), line = (id: string, x: Partial<CleanItem>) => set({ hkChecklist: f.hkChecklist.map((i) => (i.id === id ? { ...i, ...x } : i)) });
  const linked = f.hkChecklist.some((i) => i.itemId);
  const toggle = (k: "hkCheckOn" | "hkDailyOn" | "hkLaundryOn", label: string, help: string) => <div className="flex items-start justify-between gap-4"><div><Label htmlFor={k}>{label}</Label><p className="text-xs text-muted-foreground">{help}</p></div><Switch id={k} checked={f[k]} onCheckedChange={(x) => set({ [k]: x })} data-testid={`switch-${k}`} /></div>;
  const choose = (k: "hkStoreId" | "hkExpenseAccountId", label: string, list: { id: number; name: string }[]) => <div className="space-y-1"><Label htmlFor={k}>{label}{linked && <Req />}</Label>
    <Select value={f[k] ? String(f[k]) : "none"} onValueChange={(v) => set({ [k]: v === "none" ? null : Number(v) })}><SelectTrigger id={k} data-testid={`select-${k}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Not chosen</SelectItem>{list.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}</SelectContent></Select></div>;
  return <fieldset disabled={!can} className="min-w-0 space-y-4">
    <Card className="space-y-4 p-4">
      <h2 className="text-base font-semibold">Cleaning</h2>
      {!q.data.on && <p className="text-sm text-muted-foreground">Check-outs and daily cleans create cleaning requests only when Housekeeping is switched on in Automations.</p>}
      {toggle("hkCheckOn", "A second person checks each room", "The room is Ready only after someone other than the cleaner passes it.")}
      {toggle("hkDailyOn", "Clean occupied rooms every day", "Every room whose guest is staying on gets a clean each morning.")}
      {toggle("hkLaundryOn", "Send used linen to Laundry", "Linen changed in a room is added to the Laundry list. Mark it back when it is clean.")}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="hk-time">Daily clean starts at<Req /></Label><Input id="hk-time" type="time" value={f.hkDailyTime} onChange={(e) => set({ hkDailyTime: e.target.value })} data-testid="input-hk-time" /></div>
        <div className="space-y-1"><Label htmlFor="hk-nights">Change linen every (nights of a stay)<Req /></Label><Input id="hk-nights" type="number" min={1} max={14} value={f.hkLinenNights || ""} onChange={(e) => set({ hkLinenNights: Number(e.target.value) })} data-testid="input-hk-nights" /></div>
      </div>
    </Card>
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">Requisitions from the store</h2>
      <p className="text-sm text-muted-foreground">When a room is finished, the app raises an internal requisition for the toiletries used. Stock goes down when the storekeeper issues it.</p>
      <div className="grid gap-3 sm:grid-cols-2">{choose("hkStoreId", "Store", q.data.stores)}{choose("hkExpenseAccountId", "Expense account", q.data.accounts.map((a) => ({ id: a.id, name: `${a.code} ${a.name}` })))}</div>
    </Card>
    <Card className="space-y-5 p-4">
      <h2 className="text-base font-semibold">Checklist</h2>
      {(Object.keys(CLEAN_GROUPS) as CleanGroup[]).map((g) => { const counted = g === "linen" || g === "toiletries"; return <section key={g} className="space-y-2">
        <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">{CLEAN_GROUPS[g]}</h3>
          {can && <Button type="button" size="sm" variant="outline" onClick={() => set({ hkChecklist: [...f.hkChecklist, { id: `item-${Date.now().toString(36)}`, group: g, name: "", daily: true, pieces: 1, itemId: null }] })} data-testid={`button-add-${g}`}><Plus className="mr-1 h-4 w-4" />Add</Button>}</div>
        {HELP[g] && <p className="text-xs text-muted-foreground">{HELP[g]}</p>}
        <ul className="divide-y divide-border rounded-md border border-border">
          {f.hkChecklist.filter((i) => i.group === g).map((i) => <li key={i.id} className={`flex flex-wrap items-center gap-2 px-3 py-2 ${counted ? "" : "justify-between"}`}>
            <Input aria-label="Item name (required)" placeholder="Item *" className={`min-w-0 flex-1 ${counted ? "basis-40" : "basis-28"}`} maxLength={80} value={i.name} onChange={(e) => line(i.id, { name: e.target.value })} data-testid={`input-item-${i.id}`} />
            {counted && <Input aria-label="Pieces in the room (required)" title="Pieces in the room" type="number" min={1} max={50} className="w-16" value={i.pieces || ""} onChange={(e) => line(i.id, { pieces: Number(e.target.value) })} data-testid={`input-pieces-${i.id}`} />}
            {g === "toiletries" && <Select value={i.itemId ? String(i.itemId) : "none"} onValueChange={(v) => line(i.id, { itemId: v === "none" ? null : Number(v) })}><SelectTrigger aria-label="Stock item" className="min-w-0 flex-1 basis-32 [&>span]:truncate" data-testid={`select-stock-${i.id}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">No stock item</SelectItem>{q.data!.items.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name} ({x.unit})</SelectItem>)}</SelectContent></Select>}
            {g !== "linen" && <label className="flex items-center shrink-0 gap-1.5 text-xs"><Checkbox checked={i.daily} onCheckedChange={(x) => line(i.id, { daily: x === true })} data-testid={`check-daily-${i.id}`} />Daily clean too</label>}
            {can && <Button type="button" size="icon" variant="ghost" className="shrink-0" title="Remove" aria-label={`Remove ${i.name || "item"}`} onClick={() => set({ hkChecklist: f.hkChecklist.filter((x) => x.id !== i.id) })} data-testid={`button-remove-${i.id}`}><Trash2 className="h-4 w-4" /></Button>}
          </li>)}
          {!f.hkChecklist.some((i) => i.group === g) && <li className="px-3 py-2 text-sm text-muted-foreground">Nothing here yet.</li>}
        </ul></section>; })}
    </Card>
    {can && <div className="flex justify-end"><Button disabled={save.isPending} onClick={() => save.mutate()} data-testid="button-hk-setup-save">{save.isPending ? "Saving…" : "Save setup"}</Button></div>}
  </fieldset>;
}

type Report = { from: string; to: string; declined: number; missed: number; waiting: number; back: { reason: string; room: string; cleaner: string; by: string; at: number }[]; people: { name: string; rooms: number; minutes: number; back: number }[]; rooms: { name: string; cleans: number; cost: number }[]; misses: { name: string; times: number; why: string }[] };
export function CleaningReport() {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }), [from, setFrom] = useState(`${today.slice(0, 7)}-01`), [to, setTo] = useState(today);
  const q = useQuery<Report>({ queryKey: [`/api/housekeeping/report?from=${from}&to=${to}`] }), r = q.data;
  const box = (title: string, empty: string | false, head: string[], rows: React.ReactNode[][]) => <Card><h2 className="border-b border-card-border px-4 py-2 text-base font-semibold">{title}</h2>
    {empty ? <p className="p-4 text-sm text-muted-foreground">{empty}</p> : <div className="overflow-x-auto"><Table><TableHeader><TableRow>{head.map((h, i) => <TableHead key={h} className={i ? "text-right" : ""}>{h}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{rows.map((x, i) => <TableRow key={i}>{x.map((c, j) => <TableCell key={j} className={j ? "text-right tabular-nums" : "font-medium"}>{c}</TableCell>)}</TableRow>)}</TableBody></Table></div>}</Card>;
  return <div className="space-y-4">
    <div className="grid max-w-md grid-cols-2 gap-3"><div className="space-y-1"><Label htmlFor="rep-from">From</Label><Input id="rep-from" type="date" max={to} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></div><div className="space-y-1"><Label htmlFor="rep-to">To</Label><Input id="rep-to" type="date" min={from} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></div></div>
    {q.error ? <Card className="p-6 text-sm text-destructive">{errText(q.error)}</Card> : !r ? <Card className="p-6 text-sm text-muted-foreground">Loading…</Card> : <>
      <p className="text-sm text-muted-foreground" data-testid="text-report-counts">{r.waiting} waiting, {r.missed} missed, {r.declined} declined by the guest</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {box("Cleaners", !r.people.length && "No rooms were cleaned in these dates.", ["Cleaner", "Rooms", "Average time", "Sent back"], r.people.map((p) => [p.name, p.rooms, `${p.minutes} min`, p.back]))}
        {box("Rooms", !r.rooms.length && "No rooms were cleaned in these dates.", ["Room", "Cleans", "Cost of items issued"], r.rooms.map((x) => [x.name, x.cleans, formatKES(x.cost)]))}
        {box("Often not done or not working", !r.misses.length && "Nothing was marked not done or not working.", ["Item", "Times"], r.misses.map((m) => [<>{m.name}<span className="block text-xs font-normal text-muted-foreground">{m.why}</span></>, m.times]))}
        {box("Sent back", !r.back.length && "No room was sent back.", ["Room and reason", "When"], r.back.map((b) => [<>{b.room}, {b.cleaner}<span className="block text-xs font-normal text-muted-foreground">{b.reason} ({b.by})</span></>, formatDate(new Date(b.at).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }))]))}
      </div></>}
  </div>;
}
