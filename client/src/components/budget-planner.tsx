import { Req } from "@/components/required";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, FileSpreadsheet, Link2, Plus, Save, Trash2, TrendingDown, TrendingUp, Undo2, Upload, Wallet } from "lucide-react";
import { calculateBudget, assumptionsSchema, addMonths, periodSum, type Adjustments, type Assumptions, type Budget } from "@shared/budget-model";
import type { AccountLinks, BudgetActuals, BudgetPlan, BudgetPlanSummary } from "@shared/budget-plans";
import { AssumptionCards } from "@/components/budget-assumptions";
import { MonthlyAssumptions, PeriodPicker } from "@/components/budget-monthly";
import { UploadBudgetDialog } from "@/components/budget-upload";
import { BudgetTable } from "@/components/budget-table";
import { monthName, plainAmount } from "@/components/budget-fields";
import { DatePair } from "@/components/date-pair";
import { PageHeader, StatCard } from "@/components/stat-card";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrentUser, may } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { usePageTab } from "@/lib/page-tab";
import { apiRequest, authedFetch, queryClient } from "@/lib/queryClient";

type Edit = { revision: number; name: string; note: string; assumptions: Assumptions; adjustments: Adjustments };
/** Changes not saved yet, kept while the person looks at another screen. */
const unsaved = new Map<number, Edit>();
let lastOpened: number | null = null;
/** The month chosen, kept while the person looks at another screen. */
let lastMonth: string | null = null;
const thisMonth = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 7);

const STATUS = { draft: "Draft", approved: "Approved", superseded: "Replaced" } as const;
const StatusBadge = ({ status }: { status: BudgetPlanSummary["status"] }) => <Badge variant={status === "approved" ? "default" : status === "draft" ? "secondary" : "outline"}>{STATUS[status]}</Badge>;
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(budget-|director)/.test(String(q.queryKey[0])) });

export function BudgetPlanner({ targets }: { targets: React.ReactNode }) {
  const { data: me } = useCurrentUser(), { toast } = useToast();
  const canEdit = may(me, "FIN034"), canApprove = may(me, "FIN035");
  const [tab, setTab] = usePageTab("/budgeting", "budget");
  const { data: plans, isLoading, error } = useQuery<BudgetPlanSummary[]>({ queryKey: ["/api/budget-plans"], refetchOnMount: "always" });
  const [chosen, setChosen] = useState<number | null>(lastOpened);
  const id = plans?.some((p) => p.id === chosen) ? chosen : plans?.[0]?.id ?? null;
  const { data: plan } = useQuery<BudgetPlan>({ queryKey: [`/api/budget-plans/${id}`], enabled: id != null, refetchOnMount: "always" });
  const [, redraw] = useState(0);
  const saved: Edit | null = useMemo(() => (plan ? { revision: plan.revision, name: plan.name, note: plan.note, assumptions: plan.assumptions, adjustments: plan.adjustments } : null), [plan]);
  const edit = (plan && unsaved.get(plan.id)) || saved, dirty = !!plan && unsaved.has(plan.id), draft = plan?.status === "draft", open = draft && canEdit;
  const budget = useMemo(() => (edit ? calculateBudget(edit.assumptions, edit.adjustments) : null), [edit]);
  // Starts on this month, or on the opening month while that is still ahead.
  const [month, setMonth] = useState(lastMonth ?? thisMonth()), shown = edit && !lastMonth && month < edit.assumptions.openingMonth ? edit.assumptions.openingMonth : month, at = Math.max(0, budget?.months.indexOf(shown) ?? 0);
  const goTo = (i: number) => { lastMonth = budget!.months[i]; setMonth(lastMonth); };
  const [naming, setNaming] = useState<null | { fromId: number | null; name: string }>(null), [approving, setApproving] = useState(false), [uploading, setUploading] = useState(false), [removing, setRemoving] = useState<BudgetPlanSummary | null>(null);

  const pick = (n: number) => { lastOpened = n; setChosen(n); };
  const change = (part: Partial<Edit>) => { if (!plan || !edit || !open) return; unsaved.set(plan.id, { ...edit, ...part }); redraw((x) => x + 1); };
  const discard = () => { if (plan) unsaved.delete(plan.id); redraw((x) => x + 1); };
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (unsaved.size) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const oops = (title: string) => (e: Error) => { toast({ title, description: errText(e), variant: "destructive" }); };

  const save = useMutation({
    mutationFn: async () => {
      const ok = assumptionsSchema.safeParse(edit!.assumptions);
      if (!ok.success) { const m = ok.error.issues[0].message; throw new Error(/^(Invalid|Too)/.test(m) ? "One of the assumptions is missing or out of range." : m); }
      return (await (await apiRequest("PATCH", `/api/budget-plans/${plan!.id}`, edit)).json()) as BudgetPlan;
    },
    onSuccess: (p) => { unsaved.delete(p.id); queryClient.setQueryData([`/api/budget-plans/${p.id}`], p); refresh(); toast({ title: "Budget saved" }); },
    onError: oops("Not saved"),
  });
  /** Opens a draft that was just made, from the starting figures or a file. */
  const added = (p: BudgetPlan) => { queryClient.setQueryData([`/api/budget-plans/${p.id}`], p); queryClient.setQueryData<BudgetPlanSummary[]>(["/api/budget-plans"], (l = []) => [...l, p]); pick(p.id); setNaming(null); setUploading(false); setTab("assumptions"); refresh(); toast({ title: "Draft created" }); };
  const create = useMutation({
    mutationFn: async (b: { name: string; fromId: number | null }) => (await (await apiRequest("POST", "/api/budget-plans", b)).json()) as BudgetPlan,
    onSuccess: added,
    onError: oops("Draft not created"),
  });
  const approve = useMutation({
    mutationFn: async () => (await (await apiRequest("POST", `/api/budget-plans/${plan!.id}/approve`, { revision: plan!.revision })).json()) as BudgetPlan,
    onSuccess: (p) => { setApproving(false); queryClient.setQueryData([`/api/budget-plans/${p.id}`], p); refresh(); toast({ title: "Budget approved and locked" }); },
    onError: (e: Error) => { setApproving(false); refresh(); oops("Not approved")(e); },
  });
  const remove = useMutation({
    mutationFn: async (n: number) => { await apiRequest("DELETE", `/api/budget-plans/${n}`); return n; },
    onSuccess: (n) => { unsaved.delete(n); setRemoving(null); queryClient.setQueryData<BudgetPlanSummary[]>(["/api/budget-plans"], (l = []) => l.filter((p) => p.id !== n)); refresh(); toast({ title: "Draft deleted" }); },
    onError: (e: Error) => { setRemoving(null); refresh(); oops("Not deleted")(e); },
  });
  const excel = useMutation({
    mutationFn: async (p: BudgetPlanSummary) => {
      const r = await authedFetch(`/api/budget-plans/${p.id}/excel`), url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
      a.href = url; a.download = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "Chekata-Budget.xlsx"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    onError: oops("Excel not downloaded"),
  });

  const startNew = () => setNaming({ fromId: null, name: `Budget ${new Date().getFullYear() + (new Date().getMonth() > 5 ? 1 : 0)}` });
  const revise = (p: BudgetPlanSummary) => setNaming({ fromId: p.id, name: `${p.name} – revised`.slice(0, 80) });
  const none = !isLoading && !error && !plans?.length;

  const empty = (
    <Card className="flex flex-col items-center gap-3 p-8 text-center" data-testid="card-no-budget">
      <Wallet className="h-8 w-8 text-muted-foreground" />
      <div><p className="font-medium">No budget yet</p><p className="mt-1 text-sm text-muted-foreground">A new budget starts with the planning model's figures. You can change every one of them.</p></div>
      {canEdit ? <div className="flex flex-wrap justify-center gap-2"><Button onClick={startNew} data-testid="button-first-budget"><Plus className="mr-1 h-4 w-4" />New budget</Button><Button variant="outline" onClick={() => setUploading(true)} data-testid="button-first-upload"><Upload className="mr-1 h-4 w-4" />Upload budget</Button></div> : <p className="text-sm text-muted-foreground">Creating one needs FINAN and FIN034.</p>}
    </Card>
  );

  return (
    <div className="p-4 sm:p-6 space-y-5 w-full">
      <PageHeader title="Budgeting" description="Plan three financial years, January to December, approve the budget, then follow it against what Finance has posted." />
      <Tabs page value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="budget" data-testid="tab-budget">Budget</TabsTrigger>
          <TabsTrigger value="assumptions" data-testid="tab-assumptions">Assumptions</TabsTrigger>
          <TabsTrigger value="actual" data-testid="tab-actual">Budget vs actual</TabsTrigger>
          <TabsTrigger value="versions" data-testid="tab-versions">Versions</TabsTrigger>
          <TabsTrigger value="targets" data-testid="tab-targets">Income targets</TabsTrigger>
        </TabsList>

        {error && <Card className="mt-4 p-6 text-sm text-destructive">{errText(error)}</Card>}
        {(tab === "budget" || tab === "assumptions") && !none && !!plans && (
          <Card className="mt-4 flex flex-wrap items-center gap-2 p-3" data-testid="card-budget-version">
            <Select value={id ? String(id) : undefined} onValueChange={(v) => pick(Number(v))}>
              <SelectTrigger className="w-full sm:w-72" aria-label="Budget version" data-testid="select-budget-version"><SelectValue placeholder="Budget" /></SelectTrigger>
              <SelectContent>{plans.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name} ({STATUS[p.status].toLowerCase()})</SelectItem>)}</SelectContent>
            </Select>
            {plan && <StatusBadge status={plan.status} />}
            {budget && <PeriodPicker budget={budget} at={at} onChange={goTo} />}
            {dirty && <span className="text-xs text-muted-foreground" data-testid="text-unsaved">Not saved</span>}
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              {dirty && <Button variant="ghost" size="sm" onClick={discard} data-testid="button-discard-budget"><Undo2 className="mr-1 h-4 w-4" />Undo changes</Button>}
              {open && dirty && <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-budget"><Save className="mr-1 h-4 w-4" />{save.isPending ? "Saving…" : "Save"}</Button>}
              {plan && !dirty && <Button variant="outline" size="sm" onClick={() => excel.mutate(plan)} disabled={excel.isPending} data-testid="button-budget-excel"><FileSpreadsheet className="mr-1 h-4 w-4" />Excel</Button>}
              {plan && draft && !dirty && canApprove && <Button size="sm" onClick={() => setApproving(true)} data-testid="button-approve-budget"><CheckCircle2 className="mr-1 h-4 w-4" />Approve</Button>}
              {plan && !draft && canEdit && <Button variant="outline" size="sm" onClick={() => revise(plan)} data-testid="button-revise-budget"><Copy className="mr-1 h-4 w-4" />Revise</Button>}
            </div>
          </Card>
        )}

        <TabsContent value="budget" className="mt-4 space-y-4">
          {isLoading && <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>}
          {none ? empty : budget && edit && plan && (
            <div className="flex flex-col gap-4"><PeriodCards budget={budget} at={at} />
              <BudgetTable key={plan.id} budget={budget} at={at} editable={!!open} onChange={(adjustments) => change({ adjustments })} adjustments={edit.adjustments} /></div>
          )}
        </TabsContent>
        <TabsContent value="assumptions" className="mt-4 space-y-4">
          {none ? empty : budget && edit && plan && (
            <div className="flex flex-col gap-4"><PeriodCards budget={budget} at={at} />
              {!draft && <p className="text-sm text-muted-foreground">This budget is locked.{canEdit ? " Choose Revise to change it in a new draft." : ""}</p>}
              {draft && !canEdit && <p className="text-sm text-muted-foreground">View only. Changes need FINAN and FIN034.</p>}
              <MonthlyAssumptions key={plan.id} value={edit.assumptions} budget={budget} at={at} editable={!!open} onChange={(assumptions) => change({ assumptions })} />
              <div><h2 className="text-lg font-semibold">Starting figures</h2><p className="text-sm text-muted-foreground">These fill every month. A month set in the table keeps its own value.</p></div>
              <AssumptionCards value={edit.assumptions} budget={budget} at={at} editable={!!open} onChange={(assumptions) => change({ assumptions })} /></div>
          )}
        </TabsContent>
        <TabsContent value="actual" className="mt-4 space-y-4"><Actuals canEdit={canEdit} /></TabsContent>
        <TabsContent value="versions" className="mt-4 space-y-4">
          {none ? empty : (
            <>
              {canEdit && <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setUploading(true)} data-testid="button-upload-budget"><Upload className="mr-1 h-4 w-4" />Upload budget</Button><Button size="sm" onClick={startNew} data-testid="button-new-budget"><Plus className="mr-1 h-4 w-4" />New budget</Button></div>}
              {!!plans?.length && (
                <Card className="overflow-hidden">
                  <Table stack={false} className="text-sm" data-testid="table-versions">
                    <TableHeader><TableRow>
                      <TableHead className="h-9 whitespace-nowrap px-2 sm:px-3"><span className="sm:hidden">No.</span><span className="hidden sm:inline">Version</span></TableHead><TableHead className="h-9 w-full px-2 sm:px-3 xl:w-auto">Budget</TableHead><TableHead className="hidden h-9 px-2 sm:px-3 xl:table-cell">File name</TableHead>
                      <TableHead className="hidden h-9 whitespace-nowrap px-2 sm:px-3 lg:table-cell">Date and time</TableHead><TableHead className="hidden h-9 whitespace-nowrap px-2 sm:px-3 lg:table-cell">User ID</TableHead><TableHead className="hidden h-9 px-3 sm:table-cell">Status</TableHead><TableHead className="h-9 px-2 sm:px-3"><span className="sr-only">Actions</span></TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {[...plans].sort((a, b) => b.id - a.id).map((p) => (
                        <TableRow key={p.id} data-testid={`row-version-${p.id}`}>
                          <TableCell className="px-2 sm:px-3 py-1 tabular-nums">{p.id}</TableCell>
                          <TableCell className="w-full max-w-0 px-2 sm:px-3 py-1 xl:w-auto xl:max-w-none"><button type="button" className="mr-2 break-words text-left font-medium underline-offset-4 hover:underline" title={p.basedOnName ? `Revised from ${p.basedOnName}` : undefined} onClick={() => { pick(p.id); setTab("budget"); }} data-testid={`button-open-version-${p.id}`}>{p.name}</button><span className="mr-2 text-xs text-muted-foreground sm:hidden">{STATUS[p.status]}</span>{unsaved.has(p.id) && <span className="text-xs text-muted-foreground">Not saved</span>}{p.fileName && <span className="block truncate text-xs text-muted-foreground xl:hidden" title={p.fileName}>{p.fileName}</span>}<span className="block truncate text-xs text-muted-foreground lg:hidden">{when(p.approvedAt ?? p.updatedAt)}, {p.userId}</span></TableCell>
                          <TableCell className="hidden max-w-64 truncate px-2 sm:px-3 py-1 xl:table-cell" title={p.fileName ?? undefined}>{p.fileName ?? "–"}</TableCell>
                          <TableCell className="hidden whitespace-nowrap px-2 sm:px-3 py-1 tabular-nums lg:table-cell">{when(p.approvedAt ?? p.updatedAt)}</TableCell>
                          <TableCell className="hidden whitespace-nowrap px-2 sm:px-3 py-1 lg:table-cell">{p.userId}</TableCell>
                          <TableCell className="hidden px-3 py-1 sm:table-cell"><StatusBadge status={p.status} /></TableCell>
                          <TableCell className="px-2 sm:px-3 py-1"><div className="flex justify-end">
                            <Button size="icon" variant="ghost" className="h-8 w-7 sm:w-8" title="Excel" aria-label={`Excel, ${p.name}`} onClick={() => excel.mutate(p)} disabled={excel.isPending} data-testid={`button-excel-version-${p.id}`}><FileSpreadsheet className="h-4 w-4" /></Button>
                            {canEdit && <Button size="icon" variant="ghost" className="h-8 w-7 sm:w-8" title={p.status === "draft" ? "Copy" : "Revise"} aria-label={`${p.status === "draft" ? "Copy" : "Revise"} ${p.name}`} onClick={() => revise(p)} data-testid={`button-revise-version-${p.id}`}><Copy className="h-4 w-4" /></Button>}
                            {canEdit && p.status === "draft" && <Button size="icon" variant="ghost" className="h-8 w-7 sm:w-8" title="Delete" aria-label={`Delete ${p.name}, version ${p.id}`} onClick={() => setRemoving(p)} data-testid={`button-delete-version-${p.id}`}><Trash2 className="h-4 w-4" /></Button>}
                          </div></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Card>
              )}
            </>
          )}
        </TabsContent>
        <TabsContent value="targets" className="mt-4">{targets}</TabsContent>
      </Tabs>

      <Dialog open={!!naming} onOpenChange={(o) => !o && setNaming(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{naming?.fromId ? "New draft from this budget" : "New budget"}</DialogTitle><DialogDescription>{naming?.fromId ? "Everything saved in it is copied. The original stays as it is." : "Starts with the planning model's figures."}</DialogDescription></DialogHeader>
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (naming?.name.trim()) create.mutate(naming); }}>
            <div className="space-y-1.5"><Label htmlFor="budget-name">Name<Req /></Label><Input id="budget-name" maxLength={80} value={naming?.name ?? ""} onChange={(e) => setNaming((n) => n && { ...n, name: e.target.value })} data-testid="input-budget-name" /></div>
            <DialogFooter><Button type="submit" disabled={!naming?.name.trim() || create.isPending} data-testid="button-create-budget">{create.isPending ? "Creating…" : "Create draft"}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {uploading && <UploadBudgetDialog plans={plans ?? []} onClose={() => setUploading(false)} onCreated={added} />}
      {approving && plan && <ApproveDialog plan={plan} busy={approve.isPending} onClose={() => setApproving(false)} onApprove={() => approve.mutate()} />}
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete version {removing?.id}, {removing?.name}?</AlertDialogTitle><AlertDialogDescription>This draft and its figures are removed. This can't be undone.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => removing && remove.mutate(removing.id)} data-testid="button-confirm-delete-budget">Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PeriodCards({ budget, at }: { budget: Budget; at: number }) {
  const card = (k: "income" | "profit" | "cash" | "ebitda", label: string) => {
    const p = periodSum(budget.totals.map((t) => t[k]), at), low = p.month < 0, kes = (v: number) => formatKES(v).replace("-", "-\u2060");
    return <StatCard label={label} value={kes(p.month)} hint={<><span className="block">YTD {kes(p.ytd)}</span><span className="block">Full year {kes(p.year)}</span></>} icon={k === "cash" ? Wallet : low ? TrendingDown : TrendingUp} accent={low ? "warning" : "success"} testId={`stat-plan-${k}`} />;
  };
  return (
    <div className="space-y-2 max-sm:order-last">
      <p className="text-xs text-muted-foreground" data-testid="text-period">{monthName(budget.months[at])}, with YTD from {monthName(budget.months[at - (at % 12)])}</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{card("income", "Income")}{card("ebitda", "Operating profit")}{card("profit", "Net profit before tax")}{card("cash", "Cash after loan payments")}</div>
    </div>
  );
}

function ApproveDialog({ plan, busy, onClose, onApprove }: { plan: BudgetPlan; busy: boolean; onClose: () => void; onApprove: () => void }) {
  const { data, error } = useQuery<{ handEntered: number; replaces: string | null }>({ queryKey: [`/api/budget-plans/${plan.id}/approval`], refetchOnMount: "always", gcTime: 0 });
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Approve {plan.name}?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>It will be locked. To change it later, revise it as a new draft.</p>
              <p>Its income becomes the monthly targets on Today, Daily Close and Reports.</p>
              {data?.replaces && <p>It takes the place of {data.replaces}, which is kept under Versions.</p>}
              {!!data?.handEntered && <p className="text-foreground" data-testid="text-replaced-targets">{data.handEntered} income target{data.handEntered === 1 ? "" : "s"} entered by hand will be replaced. The old amounts are kept with this budget.</p>}
              {error && <p className="text-destructive">{errText(error)}</p>}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction disabled={!data || busy} onClick={(e) => { e.preventDefault(); onApprove(); }} data-testid="button-confirm-approve-budget">{busy ? "Approving…" : "Approve"}</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** A line with no activity shows 0, not a dash. */
const zeroAmount = (v: number) => (Math.round(v) === 0 ? "0" : plainAmount(v));
function Actuals({ canEdit }: { canEdit: boolean }) {
  const month = thisMonth();
  const [from, setFrom] = useState(month), [to, setTo] = useState(month), [linking, setLinking] = useState(false);
  const { data, isLoading, error } = useQuery<BudgetActuals>({ queryKey: [`/api/budget-actuals?from=${from}&to=${to}`], enabled: !!from && !!to, refetchOnMount: "always" });
  // The financial year, January to December, holding the last month chosen.
  const yearOf = (m: string) => `${m.slice(0, 4)}-01`, y0 = to ? yearOf(to) : "", y1 = y0 && addMonths(y0, 11);
  // The first month of the calendar quarter. Like the year, it runs up to this month, so only budget already due is compared.
  const quarterOf = (m: string) => addMonths(m, -((Number(m.slice(5)) - 1) % 3));
  const ytd = useQuery<BudgetActuals>({ queryKey: [`/api/budget-actuals?from=${y0}&to=${to}`], enabled: !!data && !!to, refetchOnMount: "always" }).data, whole = useQuery<BudgetActuals>({ queryKey: [`/api/budget-actuals?from=${y0}&to=${y1}`], enabled: !!data && !!to, refetchOnMount: "always" }).data;
  const sum = (g: string, k: "budget" | "actual", d = data) => d?.rows.filter((r) => r.group === g).reduce((s, r) => s + r[k], 0) ?? 0;
  const loose = (t: string, d = data) => d?.unlinked.filter((u) => u.type === t).reduce((s, u) => s + u.amount, 0) ?? 0;
  const result = (k: "budget" | "actual", d = data) => sum("income", k, d) - sum("cost", k, d) + (k === "actual" ? loose("income", d) - loose("expense", d) : 0);
  const hint = (f: (k: "budget" | "actual", d?: BudgetActuals) => number) => <><span className="block">Budget {formatKES(f("budget"))}</span>{ytd && <span className="block">YTD {formatKES(f("actual", ytd))} of {formatKES(f("budget", ytd))}</span>}{whole && <span className="block">Full-year budget {formatKES(f("budget", whole))}</span>}</>;
  const period = from === to ? monthName(to || month) : "Chosen months";
  const flagged = data?.hasBudget ? data.rows.filter((r) => r.flag) : [];
  const early = data?.version && !data.hasBudget;
  return (
    <>
      <Card className="flex flex-wrap items-center gap-2 p-3">
        <DatePair type="month" from={from} to={to} onFrom={setFrom} onTo={setTo} ids={["input-actual-from", "input-actual-to"]} />
        <div className="order-2 flex flex-wrap gap-2 sm:order-none">
          <Button variant="ghost" size="sm" onClick={() => { setFrom(month); setTo(month); }} data-testid="button-actual-month">This month</Button>
          <Button variant="ghost" size="sm" onClick={() => { setFrom(quarterOf(month)); setTo(month); }} data-testid="button-actual-quarter">This quarter</Button>
          <Button variant="ghost" size="sm" onClick={() => { setFrom(yearOf(month)); setTo(month); }} data-testid="button-actual-year">Year to date</Button>
        </div>
        <Button className="order-3 sm:ml-auto" variant="outline" size="sm" onClick={() => setLinking(true)} data-testid="button-account-links"><Link2 className="mr-1 h-4 w-4" />Account links</Button>
      </Card>
      {isLoading && <p className="p-6 text-center text-sm text-muted-foreground">Loading…</p>}
      {error && <Card className="p-6 text-sm text-destructive">{errText(error)}</Card>}
      {data && (
        <div className="flex flex-col gap-4">
          {!data.version && <Card className="p-4 text-sm text-muted-foreground" data-testid="text-no-approved">No budget is approved yet, so only posted figures show.</Card>}
          {early && <Card className="p-4 text-sm text-muted-foreground" data-testid="text-budget-later">The approved budget covers 36 months from {monthName(data.version!.startMonth)}, so there is no budget for these months. <Button variant="outline" size="sm" className="ml-1" onClick={() => { setFrom(data.version!.startMonth); setTo(data.version!.startMonth); }} data-testid="button-actual-first">Show {monthName(data.version!.startMonth)}</Button></Card>}
          <div className="grid grid-cols-2 gap-3 max-sm:order-last lg:grid-cols-4">
            <StatCard label="Income posted" value={formatKES(sum("income", "actual") + loose("income"))} hint={hint((k, d) => sum("income", k, d) + (k === "actual" ? loose("income", d) : 0))} icon={TrendingUp} accent="success" testId="stat-actual-income" />
            <StatCard label="Costs posted" value={formatKES(sum("cost", "actual") + loose("expense"))} hint={hint((k, d) => sum("cost", k, d) + (k === "actual" ? loose("expense", d) : 0))} icon={TrendingDown} accent="warning" testId="stat-actual-costs" />
            <StatCard label="Result" value={formatKES(result("actual"))} hint={hint(result)} icon={Wallet} accent="muted" testId="stat-actual-result" />
            <StatCard label="Lines to check" value={String(flagged.length)} hint={`${flagged.filter((r) => r.flag === "over").length} over budget, ${flagged.filter((r) => r.flag === "behind").length} behind target`} icon={CheckCircle2} accent={flagged.length ? "warning" : "success"} testId="stat-actual-flags" />
          </div>
          {(["income", "cost"] as const).map((g) => {
            // Lines with a budget or posting anywhere in the year stay listed, so YTD and the full year add up.
            const all = new Map([data, ytd, whole].flatMap((d) => d?.rows ?? []).filter((r) => r.group === g).map((r) => [r.key, r.name])), of = (d: BudgetActuals | undefined, key: string) => d?.rows.find((r) => r.key === key);
            const rows = Array.from(all, ([key, name]) => ({ key, name, budget: 0, actual: 0, difference: 0, flag: null as null | "over" | "behind", ...of(data, key), ytd: of(ytd, key), year: of(whole, key) }));
            return (
              <Card key={g} className="overflow-hidden">
                <h2 className="border-b border-card-border p-4 text-lg font-semibold">{g === "income" ? "Income" : "Costs"}</h2>
                <Table stack={false} className="text-xs sm:text-sm [&_td]:px-2 [&_th]:px-2 sm:[&_td]:px-4 sm:[&_th]:px-4">
                  <TableHeader>
                    <TableRow><TableHead rowSpan={2} className="sticky left-0 z-10 bg-card">Line</TableHead><TableHead colSpan={3} className="text-center">{period}</TableHead><TableHead colSpan={3} className="border-l border-border text-center">YTD from {monthName(y0 || month)}</TableHead><TableHead rowSpan={2} className="border-l border-border text-right">Full-year budget</TableHead><TableHead rowSpan={2} className="hidden sm:table-cell"><span className="sr-only">Status</span></TableHead></TableRow>
                    <TableRow>{["Budget", "Actual", "Difference", "Budget", "Actual", "Difference"].map((h, i) => <TableHead key={i} className={`text-right ${i === 3 ? "border-l border-border" : ""}`}>{h}</TableHead>)}</TableRow>
                  </TableHeader>
                  <TableBody>
                    {!rows.length && <TableRow><TableCell colSpan={9} className="py-6 text-center text-muted-foreground">Nothing budgeted or posted in this period.</TableCell></TableRow>}
                    {rows.map((r) => (
                      <TableRow key={r.key} data-testid={`row-actual-${r.key.slice(2)}`}>
                        <TableCell className="sticky left-0 z-10 min-w-28 max-w-28 bg-card sm:max-w-none">{r.name}{data.hasBudget && r.flag && <span className={`block sm:hidden ${r.flag === "over" ? "text-destructive" : "text-muted-foreground"}`}>{r.flag === "over" ? "Over budget" : "Behind target"}</span>}</TableCell>
                        <TableCell className="text-right tabular-nums">{zeroAmount(r.budget)}</TableCell><TableCell className="text-right tabular-nums">{zeroAmount(r.actual)}</TableCell><TableCell className="text-right tabular-nums">{zeroAmount(r.difference)}</TableCell>
                        {([r.ytd?.budget, r.ytd?.actual, r.ytd?.difference, r.year?.budget]).map((v, i) => <TableCell key={i} className={`text-right tabular-nums ${i % 3 ? "" : "border-l border-border"}`}>{zeroAmount(v ?? 0)}</TableCell>)}
                        <TableCell className="hidden whitespace-nowrap sm:table-cell">{data.hasBudget && r.flag && <Badge variant={r.flag === "over" ? "destructive" : "secondary"}>{r.flag === "over" ? "Over budget" : "Behind target"}</Badge>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            );
          })}
          {!!data.unlinked.length && (
            <Card className="p-4" data-testid="card-unlinked">
              <h2 className="font-semibold">Posted to accounts with no budget line</h2>
              <p className="mt-1 text-sm text-muted-foreground">Counted in the totals. Use Account links to place them on a line.</p>
              <div className="mt-3 divide-y divide-border text-sm">{data.unlinked.map((u) => <div key={u.code} className="flex justify-between gap-3 py-2"><span>{u.code} {u.name}</span><span className="tabular-nums">{plainAmount(u.amount)}</span></div>)}</div>
            </Card>
          )}
          {to >= month && data.hasBudget && <p className="text-xs text-muted-foreground">This month's income is compared with the share of the target due by today. Costs are compared with the whole month's budget.</p>}
        </div>
      )}
      {linking && <LinksDialog canEdit={canEdit} onClose={() => setLinking(false)} />}
    </>
  );
}

function LinksDialog({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }) {
  const { toast } = useToast(), { data, error } = useQuery<AccountLinks>({ queryKey: ["/api/budget-account-links"], refetchOnMount: "always" });
  const [changed, setChanged] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () => apiRequest("PUT", "/api/budget-account-links", { links: Object.entries(changed).map(([code, line]) => ({ code, line })) }),
    onSuccess: () => { refresh(); toast({ title: "Account links saved" }); onClose(); },
    onError: (e: Error) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
        <DialogHeader><DialogTitle>Account links</DialogTitle><DialogDescription>The budget line each account is compared with.{canEdit ? "" : " View only. Changes need FINAN and FIN034."}</DialogDescription></DialogHeader>
        {error && <p className="text-sm text-destructive">{errText(error)}</p>}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {(["income", "expense"] as const).map((t) => (
            <section key={t}>
              <h3 className="text-sm font-semibold">{t === "income" ? "Income accounts" : "Cost accounts"}</h3>
              <div className="divide-y divide-border">
                {data?.accounts.filter((a) => a.type === t).map((a) => (
                  <div key={a.code} className="flex flex-col gap-1.5 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-sm">{a.code} {a.name}</span>
                    <Select disabled={!canEdit} value={(changed[a.code] ?? a.line) || "none"} onValueChange={(v) => setChanged((c) => ({ ...c, [a.code]: v === "none" ? "" : v }))}>
                      <SelectTrigger className="w-full sm:w-64" aria-label={`Budget line for ${a.name}`} data-testid={`select-link-${a.code}`}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="none">Not linked</SelectItem>{(t === "income" ? data.streams : data.costs).map((l) => <SelectItem key={l.code} value={l.code}>{l.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
        {canEdit && <DialogFooter><Button onClick={() => save.mutate()} disabled={!Object.keys(changed).length || save.isPending} data-testid="button-save-links">{save.isPending ? "Saving…" : "Save"}</Button></DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
