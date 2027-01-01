import { Fragment, useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { BudgetCashTab } from "@/components/budget-cash";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { PAYROLL_FROM, REPEATS, type CashForecast, type CashItem, type CashSetup, type PayrollFrom, type Repeat } from "@shared/cash-forecast";

const P = "/api/cash-forecast";
function useSend(done?: () => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { method?: string; url: string; body?: unknown; ok: string }) => { await apiRequest(v.method ?? "POST", `${P}/${v.url}`, v.body); },
    onSuccess: (_r, v) => { queryClient.invalidateQueries({ queryKey: [P] }); toast({ title: v.ok }); done?.(); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
}
const whole = (v: number) => Math.round(v).toLocaleString("en-KE"), day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const now = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

function WeekDialog({ f, week, onClose }: { f: CashForecast; week: number; onClose: () => void }) {
  const w = f.weeks[week], mine = f.lines.filter((l) => l.week === week).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9"));
  const row = (label: string, v: number, strong = false) => <div className={`flex justify-between gap-3 text-sm ${strong ? "font-semibold" : ""}`}><span>{label}</span><span className="tabular-nums">{formatKES(v)}</span></div>;
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
    <DialogHeader><DialogTitle>{day(w.from)} to {day(w.to)}</DialogTitle><DialogDescription>What makes up this week</DialogDescription></DialogHeader>
    {row("Cash at the start", w.open)}
    {(["in", "out"] as const).map((d) => { const l = mine.filter((x) => x.direction === d); return <div key={d} className="space-y-1 border-t pt-2" data-testid={`week-${d}`}>{row(d === "in" ? "Money in" : "Money out", w[d], true)}
      {l.map((x, i) => <div key={i} className="flex justify-between gap-3 text-sm"><span className="min-w-0"><span className="block">{x.label}</span><span className="block text-xs text-muted-foreground">{x.kind}{x.date ? `, ${day(x.date)}` : ""}</span></span><span className="shrink-0 tabular-nums">{formatKES(x.amount)}</span></div>)}</div>; })}
    <div className={`border-t pt-2 ${w.close < f.setup.minimum ? "text-destructive" : ""}`}>{row("Cash at the end", w.close, true)}</div>
  </DialogContent></Dialog>;
}

function Forecast({ f }: { f: CashForecast }) {
  const [open, setOpen] = useState<number | null>(null), min = f.setup.minimum, low = f.weeks.reduce((a, w) => (w.close < a.close ? w : a)), short = f.weeks.find((w) => w.close < min);
  const kinds = (d: string) => Array.from(new Set(f.lines.filter((l) => l.direction === d).map((l) => l.kind))), at = (d: string, k: string, w: number) => f.lines.filter((l) => l.week === w && l.direction === d && l.kind === k).reduce((t, l) => t + l.amount, 0);
  const first = "sticky left-0 z-10 bg-card py-1.5 pl-3 pr-2 text-left font-normal", cell = "px-1.5 py-1.5 text-right tabular-nums whitespace-nowrap", red = (v: number) => (v < min ? "text-destructive font-semibold" : "font-semibold");
  const total = (label: string, get: (w: CashForecast["weeks"][number]) => number, tone: (v: number) => string) => <tr className="border-t"><th scope="row" className={`${first} font-semibold`}>{label}</th>{f.weeks.map((w, i) => <td key={i} className={`${cell} ${tone(get(w))}`}>{whole(get(w))}</td>)}</tr>;
  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-3">
      <Card className="p-4"><div className="text-xs text-muted-foreground">Cash now</div><div className="text-lg font-semibold" data-testid="text-cash-now">{formatKES(f.opening)}</div><div className="text-xs text-muted-foreground">{f.accounts.filter((a) => a.counted).map((a) => `${a.name} ${whole(a.balance)}`).join(", ") || "No bank account is counted"}</div></Card>
      <Card className="p-4"><div className="text-xs text-muted-foreground">Lowest point</div><div className={`text-lg font-semibold ${low.close < min ? "text-destructive" : ""}`} data-testid="text-cash-low">{formatKES(low.close)}</div><div className="text-xs text-muted-foreground">At the end of the week to {day(low.to)}</div></Card>
      <Card className="p-4"><div className="text-xs text-muted-foreground">Minimum cash</div><div className="text-lg font-semibold">{formatKES(min)}</div><div className={`text-xs ${short ? "text-destructive" : "text-muted-foreground"}`} data-testid="text-cash-short">{short ? `Cash falls below it in the week of ${day(short.from)}` : `Cash stays above it for all ${f.weeks.length} weeks`}</div></Card>
    </div>
    <Card className="hidden overflow-x-auto md:block"><table className="w-full text-xs" data-testid="table-forecast">
      <thead><tr><th className={`${first} text-muted-foreground`}>KES, week from</th>{f.weeks.map((w, i) => <th key={i} className="px-0.5 py-1.5 text-right"><button type="button" className="whitespace-nowrap rounded px-1 py-1 font-semibold underline decoration-dotted underline-offset-2 hover:bg-muted" onClick={() => setOpen(i)} data-testid={`button-week-${i}`}>{day(w.from)}</button></th>)}</tr></thead>
      <tbody>{total("Cash at the start", (w) => w.open, () => "font-semibold")}
        {(["in", "out"] as const).map((d) => <Fragment key={d}>{kinds(d).map((k) => <tr key={k}><th scope="row" className={`${first} text-muted-foreground`}>{k}</th>{f.weeks.map((_w, i) => { const v = at(d, k, i); return <td key={i} className={cell}>{v ? whole(v) : <span className="text-muted-foreground">-</span>}</td>; })}</tr>)}
          {total(d === "in" ? "Money in" : "Money out", (w) => w[d], () => "font-semibold")}</Fragment>)}
        {total("Cash at the end", (w) => w.close, red)}</tbody></table></Card>
    <div className="space-y-2 md:hidden">{f.weeks.map((w, i) => <Card key={i} role="button" tabIndex={0} className="cursor-pointer space-y-1 p-3 text-sm" onClick={() => setOpen(i)} onKeyDown={(e) => e.key === "Enter" && setOpen(i)} data-testid={`card-week-${i}`}>
      <div className="flex justify-between gap-2 font-semibold"><span>{day(w.from)} to {day(w.to)}</span><span className={`tabular-nums ${w.close < min ? "text-destructive" : ""}`}>{formatKES(w.close)}</span></div>
      <div className="flex justify-between gap-2 text-xs text-muted-foreground"><span>In {whole(w.in)}</span><span>Out {whole(w.out)}</span></div></Card>)}</div>
    {f.overdue.count > 0 && <p className="text-sm text-muted-foreground" data-testid="text-overdue">{formatKES(f.overdue.amount)} from customers is already overdue. {f.setup.countOverdue ? "It is counted in the first week." : "It is not counted here."}</p>}
    {open !== null && <WeekDialog f={f} week={open} onClose={() => setOpen(null)} />}
  </div>;
}

function ItemDialog({ item, onClose }: { item: CashItem | null; onClose: () => void }) {
  const [v, setV] = useState({ direction: item?.direction ?? "out", name: item?.name ?? "", amount: item ? String(item.amount) : "", firstOn: item?.firstOn ?? now(), repeat: (item?.repeat ?? "monthly") as Repeat, until: item?.until ?? "", notes: item?.notes ?? "" }), send = useSend(onClose);
  const put = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
    <DialogHeader><DialogTitle>{item ? "Change expected money" : "Add expected money"}</DialogTitle><DialogDescription>For the forecast only. Nothing is posted to the accounts.</DialogDescription></DialogHeader>
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor="cf-dir">Money in or out<Req /></Label><Select value={v.direction} onValueChange={(d) => setV({ ...v, direction: d as "in" })}><SelectTrigger id="cf-dir" data-testid="select-direction"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="out">Money out</SelectItem><SelectItem value="in">Money in</SelectItem></SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="cf-amount">Amount (KES)<Req /></Label><Input id="cf-amount" type="number" min={0} step="0.01" value={v.amount} onChange={put("amount")} data-testid="input-amount" /></div>
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="cf-name">What it is for<Req /></Label><Input id="cf-name" value={v.name} onChange={put("name")} placeholder="e.g. Bank loan payment" data-testid="input-name" /></div>
      <div className="space-y-1"><Label htmlFor="cf-repeat">How often<Req /></Label><Select value={v.repeat} onValueChange={(d) => setV({ ...v, repeat: d as Repeat })}><SelectTrigger id="cf-repeat" data-testid="select-repeat"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(REPEATS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="cf-first">{v.repeat === "once" ? "Date" : "First date"}<Req /></Label><Input id="cf-first" type="date" value={v.firstOn} onChange={put("firstOn")} data-testid="input-first" /></div>
      {v.repeat !== "once" && <div className="space-y-1"><Label htmlFor="cf-until">Last date</Label><Input id="cf-until" type="date" min={v.firstOn} value={v.until} onChange={put("until")} data-testid="input-until" /></div>}
      <div className={`space-y-1 ${v.repeat === "once" ? "sm:col-span-2" : ""}`}><Label htmlFor="cf-notes">Notes</Label><Input id="cf-notes" value={v.notes} onChange={put("notes")} /></div>
    </div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={send.isPending || v.name.trim().length < 2 || !(Number(v.amount) > 0) || !v.firstOn} onClick={() => send.mutate({ method: item ? "PUT" : "POST", url: item ? `items/${item.id}` : "items", body: { ...v, amount: Number(v.amount) }, ok: "Saved" })} data-testid="button-save-item">Save</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function Items({ f }: { f: CashForecast }) {
  const { data: user } = useCurrentUser(), can = may(user, "FIN037"), [edit, setEdit] = useState<CashItem | "new" | null>(null), send = useSend();
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted-foreground">Loan payments, regular bills and other money the app has no bill or booking for.</p>{can && <Button onClick={() => setEdit("new")} data-testid="button-add-item"><Plus className="mr-1 h-4 w-4" />Add expected money</Button>}</div>
    {!f.items.length ? <Card className="p-6 text-sm text-muted-foreground">Nothing added yet.</Card> : <Card><ul className="divide-y divide-border">{f.items.map((i) => { const word = i.direction === "in" ? "received" : "paid"; return <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm" data-testid={`row-item-${i.id}`}>
      <span className="min-w-0 flex-1 basis-48"><span className="font-medium">{i.name}</span><span className="block text-xs text-muted-foreground">{REPEATS[i.repeat]}{i.until ? ` until ${formatDate(i.until)}` : ""}. {i.next ? `Next ${formatDate(i.next)}` : "Finished"}{i.doneTo ? `. Already ${word} up to ${formatDate(i.doneTo)}` : ""}</span>{i.notes && <span className="block text-xs text-muted-foreground">{i.notes}</span>}</span>
      <span className="whitespace-nowrap font-medium tabular-nums">{i.direction === "in" ? "In" : "Out"} {formatKES(i.amount)}</span>
      {can && <span className="flex items-center">{i.next && <Button size="sm" variant="outline" disabled={send.isPending} onClick={() => send.mutate({ url: `items/${i.id}/done`, body: { date: i.next }, ok: `${formatDate(i.next!)} marked as ${word}` })} data-testid={`button-done-${i.id}`}><Check className="mr-1 h-4 w-4" />Already {word}</Button>}
        {i.doneTo && <Button size="icon" variant="ghost" title="Undo" aria-label={`Undo already ${word} for ${i.name}`} disabled={send.isPending} onClick={() => send.mutate({ url: `items/${i.id}/done`, body: { date: null }, ok: "Undone" })} data-testid={`button-undo-${i.id}`}><Undo2 className="h-4 w-4" /></Button>}
        <Button size="icon" variant="ghost" title="Change" aria-label={`Change ${i.name}`} onClick={() => setEdit(i)} data-testid={`button-edit-${i.id}`}><Pencil className="h-4 w-4" /></Button>
        <Button size="icon" variant="ghost" title="Delete" aria-label={`Delete ${i.name}`} disabled={send.isPending} onClick={() => window.confirm(`Delete ${i.name}?`) && send.mutate({ method: "DELETE", url: `items/${i.id}`, ok: "Deleted" })}><Trash2 className="h-4 w-4" /></Button></span>}</li>; })}</ul></Card>}
    {edit && <ItemDialog item={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
  </div>;
}

function Setup({ f }: { f: CashForecast }) {
  const { data: user } = useCurrentUser(), can = may(user, "FIN038"), send = useSend(), text = (s: CashSetup) => ({ ...s, minimum: String(s.minimum), weeks: String(s.weeks), payDay: String(s.payDay), statutoryDay: String(s.statutoryDay) });
  const [v, setV] = useState(() => text(f.setup)), saved = JSON.stringify(f.setup);
  useEffect(() => setV(text(JSON.parse(saved))), [saved]);
  const num = (k: "minimum" | "weeks" | "payDay" | "statutoryDay", label: string, min: number, max?: number) => <div className="flex flex-col justify-end space-y-1"><Label htmlFor={`cs-${k}`}>{label}<Req /></Label><Input id={`cs-${k}`} type="number" min={min} max={max} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} data-testid={`input-${k}`} /></div>;
  return <fieldset disabled={!can} className="min-w-0"><Card className="max-w-3xl space-y-4 p-4">
    <div className="grid gap-3 sm:grid-cols-2">{num("minimum", "Minimum cash (KES)", 0)}{num("weeks", "Weeks to show (4 to 26)", 4, 26)}{num("payDay", "Day of the month salaries are paid", 1, 31)}{num("statutoryDay", "Day of the next month payroll taxes are paid", 1, 31)}
      <div className="space-y-1 sm:col-span-2"><Label htmlFor="cs-pay">Payroll for months with no pay run yet<Req /></Label><Select value={v.payrollFrom} onValueChange={(p) => setV({ ...v, payrollFrom: p as PayrollFrom })} disabled={!can}><SelectTrigger id="cs-pay" data-testid="select-payroll"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(PAYROLL_FROM).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div></div>
    <div className="flex items-center justify-between gap-3 rounded-md border p-3"><Label htmlFor="cs-over">Count overdue customer money in the first week</Label><Switch id="cs-over" checked={v.countOverdue} onCheckedChange={(c) => setV({ ...v, countOverdue: c })} data-testid="switch-overdue" /></div>
    <div className="space-y-2"><div className="text-sm font-medium">Accounts counted as cash</div>{f.accounts.map((a) => <label key={a.id} className="flex items-center gap-2 text-sm"><Checkbox checked={!v.leaveOut.includes(a.id)} disabled={!can} onCheckedChange={(c) => setV({ ...v, leaveOut: c ? v.leaveOut.filter((x) => x !== a.id) : [...v.leaveOut, a.id] })} data-testid={`check-account-${a.id}`} />{a.name}</label>)}</div>
    {can && <div className="flex justify-end"><Button disabled={send.isPending || v.minimum === ""} onClick={() => send.mutate({ method: "PUT", url: "setup", body: { ...v, minimum: Number(v.minimum), weeks: Number(v.weeks), payDay: Number(v.payDay), statutoryDay: Number(v.statutoryDay) }, ok: "Setup saved" })} data-testid="button-save-setup">Save</Button></div>}
  </Card></fieldset>;
}

export default function CashForecastPage() {
  const [sales, setSales] = useState(false), [costs, setCosts] = useState(false), [tab, setTab] = useState("weeks");
  const { data: f, error } = useQuery<CashForecast>({ queryKey: [P, sales, costs], queryFn: async () => (await apiRequest("GET", `${P}?sales=${sales ? 1 : 0}&costs=${costs ? 1 : 0}`)).json(), placeholderData: (old) => old });
  return <div className="space-y-4 p-4 sm:p-6"><PageHeader title="Cash forecast" description="Week by week from what is already in the app, or month by month from the approved budget" />
    {!f ? <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card> : <Tabs value={tab} onValueChange={setTab} className="space-y-4"><TabsList className="h-auto flex-wrap justify-start"><TabsTrigger value="weeks">Forecast</TabsTrigger><TabsTrigger value="budget" data-testid="tab-from-budget">From the budget</TabsTrigger><TabsTrigger value="items">Expected money</TabsTrigger><TabsTrigger value="setup">Setup</TabsTrigger></TabsList>
      <TabsContent value="weeks" className="space-y-4"><div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-sm"><Switch checked={sales} onCheckedChange={setSales} data-testid="switch-sales" />Add budgeted sales</label>
        <label className="flex items-center gap-2 text-sm"><Switch checked={costs} onCheckedChange={setCosts} disabled={!f.budget} data-testid="switch-costs" />Add budgeted costs</label>
        {!f.budget && <span className="text-xs text-muted-foreground">Budgeted costs need an approved budget.</span>}</div><Forecast f={f} /></TabsContent>
      <TabsContent value="budget"><BudgetCashTab /></TabsContent>
      <TabsContent value="items"><Items f={f} /></TabsContent><TabsContent value="setup"><Setup f={f} /></TabsContent></Tabs>}
  </div>;
}
