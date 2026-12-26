import { Req } from "@/components/required";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatDate, titleCase } from "@/lib/format";
import { errText } from "@/lib/api-error";
import { MAINTENANCE_CATEGORIES, MAINTENANCE_CATEGORY_LABELS } from "@shared/schema";
import { PLAN_UNITS } from "@shared/automations";

type Asset = { id: number; assetNumber: string; name: string };
type Plan = { id: number; title: string; category: string; assetId: number | null; assetName: string | null; location: string | null; instructions: string | null; assignedTo: string | null; priority: string;
  every: number; unit: string; nextDue: string; leadDays: number; active: boolean; lastOpenedAt: number | null; lastIssueId: number | null; lastIssueStatus: string | null };
type Form = { id: number; title: string; category: string; assetId: string; location: string; instructions: string; assignedTo: string; priority: string; every: string; unit: string; nextDue: string; leadDays: string; active: boolean };
const blank: Form = { id: 0, title: "", category: "electrical", assetId: "none", location: "", instructions: "", assignedTo: "", priority: "normal", every: "3", unit: "month", nextDue: "", leadDays: "0", active: true };
const QUICK: [string, string][] = [["Generator service", "electrical"], ["Water pump service", "plumbing"], ["Fire equipment inspection", "other"]];
const often = (n: number, u: string) => (n === 1 ? `Every ${u}` : `Every ${n} ${u}s`);

export function PlannedMaintenance() {
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery<{ on: boolean; plans: Plan[] }>({ queryKey: ["/api/maintenance-plans"] });
  const { data: assets = [] } = useQuery<Asset[]>({ queryKey: ["/api/maintenance/asset-options"] });
  const [f, setF] = useState<Form | null>(null);
  const [del, setDel] = useState<Plan | null>(null);
  const done = () => queryClient.invalidateQueries({ queryKey: ["/api/maintenance-plans"] });
  const save = useMutation({
    mutationFn: () => apiRequest(f!.id ? "PUT" : "POST", f!.id ? `/api/maintenance-plans/${f!.id}` : "/api/maintenance-plans", {
      title: f!.title, category: f!.category, assetId: f!.assetId === "none" ? null : Number(f!.assetId), location: f!.location || null, instructions: f!.instructions || null, assignedTo: f!.assignedTo || null,
      priority: f!.priority, every: Number(f!.every), unit: f!.unit, nextDue: f!.nextDue, leadDays: Number(f!.leadDays) || 0, active: f!.active,
    }),
    onSuccess: () => { done(); setF(null); toast({ title: "Plan saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: () => apiRequest("DELETE", `/api/maintenance-plans/${del!.id}`),
    onSuccess: () => { done(); setDel(null); toast({ title: "Plan removed" }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });
  const edit = (p: Plan) => setF({ id: p.id, title: p.title, category: p.category, assetId: p.assetId ? String(p.assetId) : "none", location: p.location ?? "", instructions: p.instructions ?? "", assignedTo: p.assignedTo ?? "", priority: p.priority, every: String(p.every), unit: p.unit, nextDue: p.nextDue, leadDays: String(p.leadDays), active: p.active });
  const plans = data?.plans ?? [];
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-card-border">
        <p className="text-sm text-muted-foreground" data-testid="text-plans-status">{data?.on === false ? "Job cards don't open by themselves yet. Planned maintenance is switched on in Automations." : "A job card opens by itself when each item falls due."}</p>
        <Button size="sm" onClick={() => setF({ ...blank })} data-testid="button-add-plan"><Plus className="h-4 w-4 mr-1" />Add plan</Button>
      </div>
      {isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : error ? <p className="p-6 text-sm text-destructive">{errText(error)}</p> : plans.length === 0 ? (
        <div className="p-6 text-center text-sm text-muted-foreground space-y-3">
          <p>No plans yet. Start with one of these:</p>
          <div className="flex flex-wrap justify-center gap-2">{QUICK.map(([title, category]) => <Button key={title} size="sm" variant="outline" onClick={() => setF({ ...blank, title, category })}>{title}</Button>)}</div>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {plans.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-1.5" data-testid={`row-plan-${p.id}`}>
              <div className="min-w-0">
                <p className="font-medium break-words">{p.title}{!p.active && <Badge variant="outline" className="ml-2">Paused</Badge>}</p>
                <p className="text-xs text-muted-foreground">{[often(p.every, p.unit), p.assetName ?? p.location, p.assignedTo].filter(Boolean).join(" · ")}</p>
                {p.lastIssueId && <p className="text-xs text-muted-foreground">Last job #{p.lastIssueId}: {titleCase(p.lastIssueStatus ?? "")}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span className="text-sm text-right"><span className="block text-xs text-muted-foreground">Next due</span>{formatDate(p.nextDue)}</span>
                <Button size="icon" variant="ghost" title="Edit" onClick={() => edit(p)} data-testid={`button-edit-plan-${p.id}`}><Pencil className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" title="Delete" onClick={() => setDel(p)} data-testid={`button-delete-plan-${p.id}`}><Trash2 className="h-4 w-4" /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={!!f} onOpenChange={(o) => !o && setF(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{f?.id ? "Edit plan" : "Add plan"}</DialogTitle></DialogHeader>
          {f && <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <div className="space-y-1"><Label htmlFor="pl-title">What needs doing<Req /></Label><Input id="pl-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Generator service" required data-testid="input-plan-title" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label htmlFor="pl-every">Every<Req /></Label><div className="flex gap-2"><Input id="pl-every" type="number" min={1} max={365} className="w-16" value={f.every} onChange={(e) => setF({ ...f, every: e.target.value })} required data-testid="input-plan-every" />
                <Select value={f.unit} onValueChange={(unit) => setF({ ...f, unit })}><SelectTrigger aria-label="Period" data-testid="select-plan-unit"><SelectValue /></SelectTrigger><SelectContent>{PLAN_UNITS.map((u) => <SelectItem key={u} value={u}>{titleCase(u)}{Number(f.every) === 1 ? "" : "s"}</SelectItem>)}</SelectContent></Select></div></div>
              <div className="space-y-1"><Label htmlFor="pl-due">Next due<Req /></Label><Input id="pl-due" type="date" value={f.nextDue} onChange={(e) => setF({ ...f, nextDue: e.target.value })} required data-testid="input-plan-due" /></div>
              <div className="space-y-1"><Label>Category<Req /></Label><Select value={f.category} onValueChange={(category) => setF({ ...f, category })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{MAINTENANCE_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{MAINTENANCE_CATEGORY_LABELS[c]}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-1"><Label>Priority<Req /></Label><Select value={f.priority} onValueChange={(priority) => setF({ ...f, priority })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["low", "normal", "high", "urgent"].map((c) => <SelectItem key={c} value={c}>{titleCase(c)}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-1"><Label>Asset (optional)</Label><Select value={f.assetId} onValueChange={(assetId) => setF({ ...f, assetId })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">None</SelectItem>{assets.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.assetNumber} — {a.name}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-1"><Label htmlFor="pl-lead">Open days early</Label><Input id="pl-lead" type="number" min={0} max={60} value={f.leadDays} onChange={(e) => setF({ ...f, leadDays: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="pl-loc">Location (optional)</Label><Input id="pl-loc" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="pl-who">Assigned to (optional)</Label><Input id="pl-who" value={f.assignedTo} onChange={(e) => setF({ ...f, assignedTo: e.target.value })} /></div>
            </div>
            <div className="space-y-1"><Label htmlFor="pl-ins">Instructions (optional)</Label><Textarea id="pl-ins" rows={2} value={f.instructions} onChange={(e) => setF({ ...f, instructions: e.target.value })} /></div>
            <div className="flex items-center gap-2"><Switch id="pl-active" checked={f.active} onCheckedChange={(active) => setF({ ...f, active })} /><Label htmlFor="pl-active">Active</Label></div>
            <DialogFooter><Button type="submit" disabled={save.isPending} data-testid="button-save-plan">Save plan</Button></DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Remove this plan?</DialogTitle></DialogHeader>
          <p className="text-sm">{del?.title} will stop opening job cards. Cards already opened are kept.</p>
          <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setDel(null)}>Keep</Button><Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>Remove</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
