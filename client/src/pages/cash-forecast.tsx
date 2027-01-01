import { useEffect, useState } from "react";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { REPEATS, type CashPage, type CashItem, type CashSetup, type Repeat } from "@shared/cash-forecast";

const P = "/api/cash-forecast";
function useSend(done?: () => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { method?: string; url: string; body?: unknown; ok: string }) => { await apiRequest(v.method ?? "POST", `${P}/${v.url}`, v.body); },
    onSuccess: (_r, v) => { queryClient.invalidateQueries({ queryKey: [P] }); toast({ title: v.ok }); done?.(); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
}
const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const now = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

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

function Items({ f }: { f: CashPage }) {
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

function Setup({ f }: { f: CashPage }) {
  const { data: user } = useCurrentUser(), can = may(user, "FIN038"), send = useSend(), text = (s: CashSetup) => ({ ...s, minimum: String(s.minimum) });
  const [v, setV] = useState(() => text(f.setup)), saved = JSON.stringify(f.setup);
  useEffect(() => setV(text(JSON.parse(saved))), [saved]);
  return <fieldset disabled={!can} className="min-w-0"><Card className="max-w-md space-y-4 p-4">
    <div className="space-y-1"><Label htmlFor="cs-minimum">Minimum cash (KES)<Req /></Label><Input id="cs-minimum" type="number" min={0} value={v.minimum} onChange={(e) => setV({ ...v, minimum: e.target.value })} data-testid="input-minimum" /></div>
    <div className="space-y-2"><div className="text-sm font-medium">Accounts counted as cash</div>{f.accounts.map((a) => <label key={a.id} className="flex items-center gap-2 text-sm"><Checkbox checked={!v.leaveOut.includes(a.id)} disabled={!can} onCheckedChange={(c) => setV({ ...v, leaveOut: c ? v.leaveOut.filter((x) => x !== a.id) : [...v.leaveOut, a.id] })} data-testid={`check-account-${a.id}`} />{a.name}</label>)}</div>
    {can && <div className="flex justify-end"><Button disabled={send.isPending || v.minimum === ""} onClick={() => send.mutate({ method: "PUT", url: "setup", body: { ...v, minimum: Number(v.minimum) }, ok: "Setup saved" })} data-testid="button-save-setup">Save</Button></div>}
  </Card></fieldset>;
}

export default function CashForecastPage() {
  const { data: f, error } = useQuery<CashPage>({ queryKey: [P], queryFn: async () => (await apiRequest("GET", P)).json() });
  return <div className="space-y-4 p-4 sm:p-6"><PageHeader title="Cash forecast" description="Month by month, from the cash the hotel has now and the approved budget" />
    {!f ? <Card className={`p-6 text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errText(error) : "Loading…"}</Card> : <Tabs defaultValue="budget" className="space-y-4"><TabsList className="h-auto flex-wrap justify-start"><TabsTrigger value="budget" data-testid="tab-from-budget">Forecast</TabsTrigger><TabsTrigger value="items">Expected money</TabsTrigger><TabsTrigger value="setup">Setup</TabsTrigger></TabsList>
      <TabsContent value="budget"><BudgetCashTab /></TabsContent>
      <TabsContent value="items"><Items f={f} /></TabsContent><TabsContent value="setup"><Setup f={f} /></TabsContent></Tabs>}
  </div>;
}
