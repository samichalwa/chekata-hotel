import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Link } from "wouter";
import { Req } from "@/components/required";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, todayISO } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";

const API = "/api/integrity/suspense";
type Item = { id: number; checkId: string; check: string; issue: string; detail: string; link: string | null; amount: number; postedTo: string | null; side: "debit" | "credit" | null; status: string; statusLabel: string; why: string | null; journal: string | null; date: string | null; foundAt: number; fixed: boolean; clearedJournal: string | null; clearedBy: string | null; note: string | null };
type Report = { account: string; balance: number; open: number; items: Item[] };
const kes = (v: number) => `KES ${Math.abs(v).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sided = (v: number) => (Math.abs(v) < 0.005 ? "KES 0.00" : `${kes(v)} ${v > 0 ? "credit" : "debit"}`);
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/integrity") || String(q.queryKey[0]).startsWith("/api/finance") });

export function IntegritySuspense() {
  const { toast } = useToast(), { data: me } = useCurrentUser(), can = may(me, "SYS024");
  const { data: r, error } = useQuery<Report>({ queryKey: [API], refetchOnMount: "always" });
  const [all, setAll] = useState(false), [clearing, setClearing] = useState<Item | null>(null), [back, setBack] = useState<Item | null>(null);
  const reverse = useMutation({ mutationFn: (id: number) => apiRequest("POST", `${API}/${id}/reverse`, {}), onSuccess: () => { void refresh(); setBack(null); toast({ title: "Entry reversed" }); }, onError: (e) => { setBack(null); toast({ title: "Not reversed", description: errText(e), variant: "destructive" }); } });
  if (!r) return <Card className="p-6 text-sm text-muted-foreground">{error ? errText(error) : "Loading…"}</Card>;
  const live = r.items.filter((x) => ["open", "not_posted"].includes(x.status)), rows = all ? r.items : live, other = Math.abs(r.balance - r.open) > 0.005;
  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <p className="text-xs text-muted-foreground">Balance of {r.account}</p>
          <p className="text-xl font-semibold tabular-nums" data-testid="text-suspense-balance">{sided(r.balance)}</p>
          <p className="text-xs text-muted-foreground">{live.filter((x) => x.status === "open").length} to correct{other ? `. ${kes(r.balance - r.open)} of the balance is from entries posted to this account by hand.` : ""}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setAll(!all)} data-testid="button-suspense-all">{all ? "Only open items" : "Show corrected too"}</Button>
          <Button size="sm" variant="outline" asChild><a href={`${API}/excel`} data-testid="button-suspense-excel"><Download className="mr-1.5 h-3.5 w-3.5" />Excel</a></Button>
        </div>
      </Card>
      {rows.map((x) => (
        <Card key={x.id} className="p-4" data-testid={`card-suspense-${x.id}`}>
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-xs text-muted-foreground">{x.checkId} · {x.check}</p>
              <p className="font-medium [overflow-wrap:anywhere]">{x.link ? <Link href={x.link} className="underline-offset-2 hover:underline">{x.issue}</Link> : x.issue}</p>
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{x.detail}</p>
            </div>
            <div className="text-right"><p className="font-semibold tabular-nums">{kes(x.amount)}</p><Badge className="mt-1" variant={x.status === "open" ? "secondary" : x.status === "not_posted" ? "destructive" : "outline"}>{x.statusLabel}</Badge></div>
          </div>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-border pt-3">
            <div className="min-w-0 text-sm">
              {x.journal ? <p>{x.postedTo === "Added to the journal itself" ? <>Balancing line added to journal <b>{x.journal}</b>, {formatDate(x.date!)}, on {r.account}</> : <>Journal <b>{x.journal}</b>, {formatDate(x.date!)}: {x.side} {x.postedTo}, {x.side === "debit" ? "credit" : "debit"} {r.account}</>}</p> : <p>Not posted: {x.why ?? "it was put right first."}</p>}
              {x.clearedBy && <p className="text-muted-foreground">{x.clearedJournal ? `Journal ${x.clearedJournal}, ` : ""}{x.clearedBy}{x.note ? `: ${x.note}` : ""}</p>}
            </div>
            {can && x.status === "open" && <div className="flex gap-2">{x.fixed && <Button size="sm" onClick={() => setBack(x)} data-testid={`button-reverse-suspense-${x.id}`}>Reverse the entry</Button>}<Button size="sm" variant={x.fixed ? "outline" : "default"} onClick={() => setClearing(x)} data-testid={`button-clear-suspense-${x.id}`}>Correct</Button></div>}
          </div>
        </Card>))}
      {!rows.length && <Card className="p-8 text-center text-sm text-muted-foreground" data-testid="text-suspense-empty">Nothing is waiting in {r.account}.</Card>}
      {clearing && <ClearDialog x={clearing} account={r.account} onClose={() => setClearing(null)} />}
      <AlertDialog open={!!back} onOpenChange={(o) => !o && setBack(null)}><AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Reverse journal {back?.journal}?</AlertDialogTitle><AlertDialogDescription>The check no longer finds this problem, so the {back ? kes(back.amount) : ""} held in {r.account} comes back out.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Back</AlertDialogCancel><AlertDialogAction disabled={reverse.isPending} onClick={(e) => { e.preventDefault(); if (back) reverse.mutate(back.id); }} data-testid="button-confirm-reverse-suspense">Reverse</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent></AlertDialog>
    </div>
  );
}

function ClearDialog({ x, account, onClose }: { x: Item; account: string; onClose: () => void }) {
  const { toast } = useToast(), [how, setHow] = useState<"new" | "old">("new"), [f, setF] = useState({ accountId: "", costCentre: "", date: todayISO(), journalId: "", note: "" }), set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const { data: o } = useQuery<{ accounts: { id: number; code: string; name: string; needsCentre: boolean }[]; centres: { code: string; label: string }[] }>({ queryKey: [`${API}/accounts`] });
  const { data: journals = [] } = useQuery<{ id: number; number: string; date: string; description: string }[]>({ queryKey: [`${API}/${x.id}/journals`], staleTime: 0 });
  const a = o?.accounts.find((y) => String(y.id) === f.accountId);
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `${API}/${x.id}/clear`, how === "new" ? { accountId: Number(f.accountId), costCentre: f.costCentre || null, date: f.date, note: f.note } : { journalId: Number(f.journalId), note: f.note }),
    onSuccess: () => { void refresh(); toast({ title: "Corrected" }); onClose(); }, onError: (e) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}><DialogContent className="max-h-[90vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Correct {kes(x.amount)}</DialogTitle><DialogDescription>{x.issue}</DialogDescription></DialogHeader>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {([["new", "Post the correction"], ["old", "Already posted"]] as const).map(([k, l]) => <Button key={k} type="button" variant={how === k ? "default" : "outline"} onClick={() => setHow(k)} data-testid={`button-clear-${k}`}>{l}</Button>)}
        </div>
        {how === "new" ? <>
          <div className="space-y-1.5"><Label htmlFor="sus-account">Account it belongs to<Req /></Label><Select value={f.accountId} onValueChange={(accountId) => set({ accountId })}><SelectTrigger id="sus-account" data-testid="select-suspense-account"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{o?.accounts.map((y) => <SelectItem key={y.id} value={String(y.id)}>{y.code} · {y.name}</SelectItem>)}</SelectContent></Select></div>
          {a?.needsCentre && <div className="space-y-1.5"><Label htmlFor="sus-centre">Cost centre<Req /></Label><Select value={f.costCentre} onValueChange={(costCentre) => set({ costCentre })}><SelectTrigger id="sus-centre"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{o?.centres.map((c) => <SelectItem key={c.code} value={c.code}>{c.label}</SelectItem>)}</SelectContent></Select></div>}
          <div className="space-y-1.5"><Label htmlFor="sus-date">Date<Req /></Label><Input id="sus-date" type="date" max={todayISO()} value={f.date} onChange={(e) => set({ date: e.target.value })} data-testid="input-suspense-date" /></div>
          {a && <p className="rounded-md bg-muted px-3 py-2 text-sm">{x.side === "debit" ? <>Debit {account}, credit <b>{a.code} {a.name}</b></> : <>Debit <b>{a.code} {a.name}</b>, credit {account}</>}</p>}
        </> : <div className="space-y-1.5"><Label htmlFor="sus-journal">Journal entry<Req /></Label>{journals.length ? <Select value={f.journalId} onValueChange={(journalId) => set({ journalId })}><SelectTrigger id="sus-journal" data-testid="select-suspense-journal"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{journals.map((j) => <SelectItem key={j.id} value={String(j.id)}>{j.number}, {formatDate(j.date)}: {j.description}</SelectItem>)}</SelectContent></Select>
          : <p className="text-sm text-muted-foreground">No journal takes {kes(x.amount)} out of {account} yet. Post it in Finance & Accounting, Journal entries, then come back here.</p>}</div>}
        <div className="space-y-1.5"><Label htmlFor="sus-note">What was wrong<Req /></Label><Input id="sus-note" value={f.note} onChange={(e) => set({ note: e.target.value })} data-testid="input-suspense-note" /></div>
      </div>
      <DialogFooter><Button disabled={save.isPending || f.note.trim().length < 3 || (how === "new" ? !f.accountId || !f.date || (a?.needsCentre && !f.costCentre) : !f.journalId)} onClick={() => save.mutate()} data-testid="button-save-suspense">{save.isPending ? "Saving…" : how === "new" ? "Post correction" : "Mark corrected"}</Button></DialogFooter>
    </DialogContent></Dialog>
  );
}
