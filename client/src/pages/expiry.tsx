import { Req } from "@/components/required";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatDate } from "@/lib/format";
import { errText } from "@/lib/api-error";
import { EXPIRY_KINDS } from "@shared/automations";

type Row = { source: "item" | "lease" | "vehicle"; id: number; name: string; kind: string; reference: string | null; expiresOn: string; notes: string | null; daysLeft: number };
const blank = { id: 0, name: "", kind: "permit", reference: "", expiresOn: "", notes: "" };

const left = (r: Row) => r.daysLeft < 0 ? <Badge variant="destructive">Expired</Badge> : r.daysLeft === 0 ? <Badge variant="destructive">Today</Badge>
  : <Badge variant={r.daysLeft <= 30 ? "default" : "secondary"}>{r.daysLeft} day{r.daysLeft === 1 ? "" : "s"} left</Badge>;

export default function ExpiryPage() {
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery<{ on: boolean; days: string; rows: Row[] }>({ queryKey: ["/api/expiry"] });
  const [f, setF] = useState<typeof blank | null>(null);
  const [del, setDel] = useState<Row | null>(null);
  const done = () => queryClient.invalidateQueries({ queryKey: ["/api/expiry"] });
  const save = useMutation({
    mutationFn: () => apiRequest(f!.id ? "PUT" : "POST", f!.id ? `/api/expiry/${f!.id}` : "/api/expiry", { name: f!.name, kind: f!.kind, reference: f!.reference || null, expiresOn: f!.expiresOn, notes: f!.notes || null }),
    onSuccess: () => { done(); setF(null); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: () => apiRequest("DELETE", `/api/expiry/${del!.id}`),
    onSuccess: () => { done(); setDel(null); toast({ title: "Removed" }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });
  const rows = data?.rows ?? [];
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Expiry Reminders" description="Business permits, licences and shop leases, soonest first."
        action={<Button onClick={() => setF({ ...blank })} data-testid="button-add-expiry"><Plus className="h-4 w-4 mr-1" />Add permit or licence</Button>} />
      {data && <p className="text-sm text-muted-foreground" data-testid="text-expiry-status">{data.on ? `The office is alerted ${data.days} days before, on the day, and once if it has expired.` : "Alerts are switched off. They are switched on in Automations."}</p>}
      <Card>
        {isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : error ? <p className="p-6 text-sm text-destructive">{errText(error)}</p>
          : rows.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">Nothing here yet. Active shop leases with an end date appear by themselves.</p> : (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={`${r.source}${r.id}`} className="flex items-center justify-between gap-3 px-4 py-1.5" data-testid={`row-expiry-${r.source}-${r.id}`}>
                <div className="min-w-0">
                  <p className="font-medium break-words">{r.name}</p>
                  <p className="text-xs text-muted-foreground">{r.source === "vehicle" ? "Vehicles" : r.source === "lease" ? "Shop lease" : EXPIRY_KINDS[r.kind] ?? r.kind}{r.reference ? ` · ${r.reference}` : ""} · {formatDate(r.expiresOn)}</p>
                  {r.notes && <p className="text-xs text-muted-foreground break-words">{r.notes}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {left(r)}
                  {r.source === "item" ? <>
                    <Button size="icon" variant="ghost" title="Edit" onClick={() => setF({ id: r.id, name: r.name, kind: r.kind, reference: r.reference ?? "", expiresOn: r.expiresOn, notes: r.notes ?? "" })} data-testid={`button-edit-expiry-${r.id}`}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" title="Delete" onClick={() => setDel(r)} data-testid={`button-delete-expiry-${r.id}`}><Trash2 className="h-4 w-4" /></Button>
                  </> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Dialog open={!!f} onOpenChange={(o) => !o && setF(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{f?.id ? "Edit or renew" : "Add permit or licence"}</DialogTitle></DialogHeader>
          {f && <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <div className="space-y-1"><Label htmlFor="ex-name">Name<Req /></Label><Input id="ex-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Liquor licence" required data-testid="input-expiry-name" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>Type<Req /></Label><Select value={f.kind} onValueChange={(kind) => setF({ ...f, kind })}><SelectTrigger data-testid="select-expiry-kind"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(EXPIRY_KINDS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div>
              <div className="space-y-1"><Label htmlFor="ex-date">Expiry date<Req /></Label><Input id="ex-date" type="date" value={f.expiresOn} onChange={(e) => setF({ ...f, expiresOn: e.target.value })} required data-testid="input-expiry-date" /></div>
            </div>
            <div className="space-y-1"><Label htmlFor="ex-ref">Number (optional)</Label><Input id="ex-ref" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></div>
            <div className="space-y-1"><Label htmlFor="ex-notes">Notes (optional)</Label><Textarea id="ex-notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
            <DialogFooter><Button type="submit" disabled={save.isPending} data-testid="button-save-expiry">Save</Button></DialogFooter>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Remove {del?.name}?</DialogTitle></DialogHeader>
          <p className="text-sm">The office will no longer be reminded about it.</p>
          <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setDel(null)}>Keep</Button><Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>Remove</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
