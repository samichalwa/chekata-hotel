// Finance reports: choose one and only that one is loaded and shown. People can also build and keep their own.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileBarChart, Pencil, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDate, formatKES, todayISO } from "@/lib/format";
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS, type ChartOfAccount } from "@shared/schema";
import { REPORT_BLANK, REPORT_COLUMNS, REPORT_GROUPS, REPORT_LAYOUTS, REPORT_PERIODS, type ReportDef, type ReportResult, type SavedReport } from "@shared/gl-account";
import { amount, HEAD, SHEET, TITLE, usePage } from "./inventory/card-parts";
import { errorText, Field } from "./inventory/item-form";

const API = "/api/finance/reports", CUSTOM = `${API}/custom`, ALL = "all";
const STANDARD = [["trial-balance", "Trial Balance"], ["profit-loss", "Profit & Loss"], ["balance-sheet", "Balance Sheet"], ["general-ledger", "General Ledger"]] as const;
const PERIOD = (k: string) => k === "profit-loss" || k === "general-ledger";

export function ReportsTab() {
  const [at, setAt] = useState(""), [asOf, setAsOf] = useState(todayISO()), [from, setFrom] = useState(todayISO().slice(0, 8) + "01"), [to, setTo] = useState(todayISO());
  const { toast } = useToast();
  const { data: saved = [] } = useQuery<SavedReport[]>({ queryKey: [CUSTOM] });
  const mine = saved.find((r) => `c${r.id}` === at), standard = STANDARD.find(([k]) => k === at);
  const dates = PERIOD(at) ? `from=${from}&to=${to}` : `asOf=${asOf}`;
  const excel = mine ? `${CUSTOM}/run.xlsx?name=${encodeURIComponent(mine.name)}&def=${encodeURIComponent(JSON.stringify(mine.def))}` : `${API}/export?sections=${at}&${dates}`;
  const remove = useMutation({ mutationFn: (id: number) => apiRequest("DELETE", `${CUSTOM}/${id}`), onSuccess: () => { setAt(""); queryClient.invalidateQueries({ queryKey: [CUSTOM] }); toast({ title: "Report deleted" }); }, onError: (e: Error) => toast({ title: "Couldn't delete the report", description: errorText(e.message), variant: "destructive" }) });
  const date = (label: string, v: string, f: (v: string) => void, id: string) => <Field label={label} id={id} className="w-full sm:w-40"><Input id={id} type="date" value={v} onChange={(e) => e.target.value && f(e.target.value)} data-testid={`input-${id}`} /></Field>;
  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
        <Field label="Report" id="report-choice" className="w-full sm:w-64">
          <Select value={at} onValueChange={setAt}>
            <SelectTrigger id="report-choice" data-testid="select-report"><SelectValue placeholder="Choose a report" /></SelectTrigger>
            <SelectContent>
              <SelectGroup><SelectLabel>Standard</SelectLabel>{STANDARD.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectGroup>
              {saved.length > 0 && <SelectGroup><SelectLabel>Custom</SelectLabel>{saved.map((r) => <SelectItem key={r.id} value={`c${r.id}`}>{r.name}</SelectItem>)}</SelectGroup>}
            </SelectContent>
          </Select>
        </Field>
        {standard && (PERIOD(at) ? <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto">{date("From", from, setFrom, "report-from")}{date("To", to, setTo, "report-to")}</div> : date("As at", asOf, setAsOf, "report-as-of"))}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          {at && <Button size="sm" variant="outline" asChild><a href={excel} download data-testid="button-report-excel"><Download className="mr-1 h-4 w-4" /> Excel</a></Button>}
          {mine?.mine && <>
            <ReportBuilder key={mine.id} report={mine} done={(id) => setAt(`c${id}`)} trigger={<Button size="sm" variant="outline" data-testid="button-edit-report"><Pencil className="mr-1 h-4 w-4" /> Edit</Button>} />
            <AlertDialog>
              <AlertDialogTrigger asChild><Button size="sm" variant="outline" data-testid="button-delete-report"><Trash2 className="mr-1 h-4 w-4" /> Delete</Button></AlertDialogTrigger>
              <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete {mine.name}?</AlertDialogTitle><AlertDialogDescription>Only the report layout is removed. No accounts or entries change.</AlertDialogDescription></AlertDialogHeader>
                <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => remove.mutate(mine.id)} data-testid="button-confirm-delete-report">Delete</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
            </AlertDialog>
          </>}
          <ReportBuilder done={(id) => setAt(`c${id}`)} trigger={<Button size="sm" data-testid="button-new-report"><Plus className="mr-1 h-4 w-4" /> Custom report</Button>} />
        </div>
      </div>
      <div className="p-4" data-testid="report-body">
        {!at ? <div className="py-10 text-center text-sm text-muted-foreground"><FileBarChart className="mx-auto mb-3 h-6 w-6" />Choose a report to see it here.</div>
          : mine ? <CustomReport key={JSON.stringify(mine)} report={mine} /> : standard ? <Standard key={at} kind={at} dates={dates} /> : null}
      </div>
    </Card>
  );
}

const Waiting = ({ error }: { error: unknown }) => <p className={`py-8 text-center text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>{error ? errorText((error as Error).message) : "Loading…"}</p>;
function Standard({ kind, dates }: { kind: string; dates: string }) {
  const { data: d, error } = useQuery<any>({ queryKey: [`${API}/${kind}?${dates}`], staleTime: 0 });
  if (!d) return <Waiting error={error} />;
  if (kind === "trial-balance") return <TrialBalance rows={d} />;
  if (kind === "general-ledger") return <Ledger d={d} />;
  if (kind === "profit-loss") return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      <Block title="Income" lines={d.income.map((l: any) => [l.name, l.amount])} total={["Total income", d.totalIncome]} />
      <Block title="Expenses" lines={d.expense.map((l: any) => [l.name, l.amount])} total={["Total expenses", d.totalExpense]} />
      <Final label="Net profit" value={d.netProfit} />
    </div>);
  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
      <Block title="Assets" lines={d.assets.map((l: any) => [l.name, l.balance])} total={["Total assets", d.totalAssets]} />
      <div className="space-y-4">
        <Block title="Liabilities" lines={d.liabilities.map((l: any) => [l.name, l.balance])} total={["Total liabilities", d.totalLiabilities]} />
        <Block title="Equity" lines={[...d.equity.map((l: any) => [l.name, l.balance]), ["Retained earnings (net income to date)", d.retainedEarnings]]} total={["Total equity", d.totalEquity]} />
      </div>
      <Final label="Total liabilities & equity" value={d.totalLiabilitiesAndEquity} />
    </div>);
}
function Block({ title, lines, total }: { title: string; lines: [string, number][]; total: [string, number] }) {
  return (
    <div>
      <div className="mb-2 text-sm font-medium">{title}</div>
      {lines.map(([l, v], i) => <div key={i} className="flex justify-between gap-4 py-1 text-sm"><span>{l}</span><span className="shrink-0 tabular-nums">{formatKES(v)}</span></div>)}
      <div className="mt-1 flex justify-between gap-4 border-t border-border pt-1 text-sm font-semibold"><span>{total[0]}</span><span className="shrink-0 tabular-nums">{formatKES(total[1])}</span></div>
    </div>);
}
const Final = ({ label, value }: { label: string; value: number }) => <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-bold md:col-span-2"><span>{label}</span><span className="shrink-0 tabular-nums">{formatKES(value)}</span></div>;
function TrialBalance({ rows }: { rows: any[] }) {
  const sum = (s: number) => rows.reduce((t, r) => t + Math.max(0, s * r.balance), 0);
  return (
    <Table>
      <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
      <TableBody whole>
        {rows.map((r) => <TableRow key={r.accountId}><TableCell className="font-mono">{r.code}</TableCell><TableCell>{r.name}</TableCell><TableCell className="text-right tabular-nums">{r.balance > 0.004 ? formatKES(r.balance) : "—"}</TableCell><TableCell className="text-right tabular-nums">{r.balance < -0.004 ? formatKES(-r.balance) : "—"}</TableCell></TableRow>)}
        <TableRow className="font-semibold"><TableCell /><TableCell>Total</TableCell><TableCell className="text-right tabular-nums">{formatKES(sum(1))}</TableCell><TableCell className="text-right tabular-nums">{formatKES(sum(-1))}</TableCell></TableRow>
      </TableBody>
    </Table>);
}
function Ledger({ d }: { d: { lines: any[] } }) {
  const [account, setAccount] = useState(ALL), kept = d.lines.filter((l) => account === ALL || l.accountCode === account), { shown, pager, go } = usePage(kept, 50);
  const accounts = Array.from(new Map(d.lines.map((l) => [l.accountCode, l.accountName]))).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  if (!d.lines.length) return <p className="py-8 text-center text-sm text-muted-foreground">No entries in this period.</p>;
  return (
    <div className="space-y-3">
      <Select value={account} onValueChange={(v) => { setAccount(v); go(0); }}><SelectTrigger className="w-full sm:w-72" aria-label="Account" data-testid="select-ledger-account"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={ALL}>All accounts</SelectItem>{accounts.map(([k, l]) => <SelectItem key={k} value={k}>{k} · {l}</SelectItem>)}</SelectContent></Select>
      <Table>
        <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Entry</TableHead><TableHead>Account</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead></TableRow></TableHeader>
        <TableBody>
          {shown.map((l, i) => <TableRow key={i}><TableCell className="whitespace-nowrap">{formatDate(l.entryDate)}</TableCell><TableCell className="whitespace-nowrap">{l.entryNumber}</TableCell><TableCell>{l.accountCode} {l.accountName}</TableCell><TableCell>{l.description}</TableCell><TableCell className="text-right tabular-nums">{l.debit ? amount(l.debit) : "—"}</TableCell><TableCell className="text-right tabular-nums">{l.credit ? amount(l.credit) : "—"}</TableCell></TableRow>)}
          <TableRow className="font-semibold"><TableCell colSpan={4}>Total for the period</TableCell><TableCell className="text-right tabular-nums">{amount(kept.reduce((t, l) => t + l.debit, 0))}</TableCell><TableCell className="text-right tabular-nums">{amount(kept.reduce((t, l) => t + l.credit, 0))}</TableCell></TableRow>
        </TableBody>
      </Table>
      {pager}
    </div>);
}

function CustomReport({ report: r }: { report: SavedReport }) {
  const { data: d, error } = useQuery<ReportResult>({ queryKey: [`${CUSTOM}/run?def=${encodeURIComponent(JSON.stringify(r.def))}`], staleTime: 0 });
  if (!d) return <Waiting error={error} />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground" data-testid="text-report-period">{formatDate(d.from)} to {formatDate(d.to)}. Amounts in KES. Made by {r.by}.</p>
      {!d.rows.length ? <p className="py-8 text-center text-sm text-muted-foreground">Nothing to show for this period.</p> : (
        <Table>
          <TableHeader><TableRow>{d.head.map((h, i) => <TableHead key={i} className={i >= d.firstNumber ? "whitespace-nowrap text-right" : ""}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody whole>{d.rows.map((x, k) => x.kind === "group" ? <TableRow key={k} className="bg-muted/40"><TableCell colSpan={d.head.length} className="font-semibold">{x.cells[0]}</TableCell></TableRow>
            : <TableRow key={k} className={x.kind === "total" ? "font-semibold" : ""}>{x.kind === "total" && <TableCell colSpan={d.firstNumber}>{x.cells[0]}</TableCell>}{x.cells.map((v, i) => x.kind === "total" && i < d.firstNumber ? null : <TableCell key={i} className={i >= d.firstNumber ? "text-right tabular-nums" : ""}>{typeof v === "number" ? amount(v) : d.head[i] === "Date" ? formatDate(v) : v}</TableCell>)}</TableRow>)}</TableBody>
        </Table>)}
      {d.total > 200 && d.head[0] === "Date" && <p className="text-xs text-muted-foreground">Showing the first 200 of {d.total.toLocaleString("en-KE")} entries. Excel has them all.</p>}
    </div>);
}

const PARTS = [["layout", "Layout"], ["accounts", "Accounts"]] as const;
function ReportBuilder({ report, trigger, done }: { report?: SavedReport; trigger: React.ReactNode; done: (id: number) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={`${SHEET} sm:max-w-2xl`} data-testid="dialog-report-builder">
        <DialogHeader className={HEAD}><DialogTitle className={`${TITLE} truncate leading-snug`}>{report ? `Edit report: ${report.name}` : "New custom report"}</DialogTitle><DialogDescription className="sr-only">Choose the layout, period and accounts</DialogDescription></DialogHeader>
        <BuilderForm report={report} done={(id) => { setOpen(false); done(id); }} />
      </DialogContent>
    </Dialog>);
}
function BuilderForm({ report, done }: { report?: SavedReport; done: (id: number) => void }) {
  const { toast } = useToast(), phone = useIsMobile();
  const [name, setName] = useState(report?.name ?? ""), [d, setD] = useState<ReportDef>({ ...REPORT_BLANK, ...report?.def }), [part, setPart] = useState<string>("layout"), [problem, setProblem] = useState(""), [find, setFind] = useState("");
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/finance/accounts"] });
  const { data: o } = useQuery<{ costCentres: { code: string; label: string }[] }>({ queryKey: ["/api/finance/accounts/options"] });
  const set = (v: Partial<ReportDef>) => { setProblem(""); setD((x) => ({ ...x, ...v })); }, flip = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const asked = find.trim().toLowerCase(), list = accounts.filter((a) => a.kind === "posting" && (!asked || `${a.code} ${a.name} ${a.category ?? ""}`.toLowerCase().includes(asked))).sort((a, b) => a.code.localeCompare(b.code)), { shown, pager, go } = usePage(list, phone ? 6 : 8);
  const save = useMutation({
    mutationFn: async () => (await apiRequest(report ? "PATCH" : "POST", report ? `${CUSTOM}/${report.id}` : CUSTOM, { name, def: d })).json() as Promise<{ id: number }>,
    onSuccess: async (s) => { await queryClient.invalidateQueries({ queryKey: [CUSTOM] }); toast({ title: "Report saved" }); done(s.id); },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  const pick = (k: "layout" | "period" | "groupBy" | "costCentre", label: string, l: readonly (readonly [string, string])[], none?: string) => (
    <Field label={label} id={`rep-${k}`}><Select value={d[k] || "none"} onValueChange={(v) => set({ [k]: none && v === "none" ? undefined : v })}><SelectTrigger className="text-left" id={`rep-${k}`} data-testid={`select-rep-${k}`}><SelectValue /></SelectTrigger><SelectContent>{none && <SelectItem value="none">{none}</SelectItem>}{l.map(([v, t]) => <SelectItem key={v} value={v}>{t}</SelectItem>)}</SelectContent></Select></Field>);
  const tick = (label: string, on: boolean, f: () => void, id: string) => <label key={id} className="flex min-w-0 cursor-pointer items-center gap-2 text-sm"><Checkbox checked={on} onCheckedChange={f} data-testid={`check-${id}`} /><span className="truncate">{label}</span></label>;
  const chosen = d.types.length || d.accountIds.length;
  return (
    <form className="min-w-0 space-y-4 px-4 pb-4 pt-2 sm:px-6 sm:pb-5" noValidate onSubmit={(e) => { e.preventDefault(); if (!name.trim()) { setPart("layout"); setProblem("Enter the report name."); } else save.mutate(); }}>
      <div className="flex gap-6 border-b border-border" role="tablist" aria-label="Parts of the report">{PARTS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={part === k} onClick={() => setPart(k)} data-testid={`button-rep-${k}`} className={`-mb-px border-b-2 px-1 py-2 text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${part === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>)}</div>
      <div className="space-y-4 sm:min-h-[19rem]" role="tabpanel">
        {part === "layout" ? <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            <Field label="Report name" id="rep-name" className="col-span-2"><Input id="rep-name" value={name} onChange={(e) => { setProblem(""); setName(e.target.value); }} placeholder="e.g. Monthly utilities" data-testid="input-rep-name" /></Field>
            {pick("layout", "Show", REPORT_LAYOUTS)}{pick("period", "Period", REPORT_PERIODS)}
            {d.period === "dates" && <><Field label="From" id="rep-from"><Input id="rep-from" type="date" value={d.from ?? ""} onChange={(e) => set({ from: e.target.value })} data-testid="input-rep-from" /></Field><Field label="To" id="rep-to"><Input id="rep-to" type="date" value={d.to ?? ""} onChange={(e) => set({ to: e.target.value })} data-testid="input-rep-to" /></Field></>}
            {d.layout !== "entries" && pick("groupBy", "Group by", REPORT_GROUPS)}
            {pick("costCentre", "Cost centre", (o?.costCentres ?? []).map((c) => [c.code, c.label] as const), "All")}
          </div>
          {d.layout === "summary" && <div className="space-y-2"><div className="text-sm font-medium">Columns</div><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{REPORT_COLUMNS.map(([k, l]) => tick(l, d.columns.includes(k), () => set({ columns: flip(d.columns, k as string) }), `col-${k}`))}</div></div>}
          {d.layout !== "entries" && tick("Leave out accounts with no entries", d.hideZero, () => set({ hideZero: !d.hideZero }), "hide-zero")}
        </> : <>
          <div className="space-y-2"><div className="text-sm font-medium">Whole types</div><div className="flex flex-wrap gap-x-5 gap-y-2">{ACCOUNT_TYPES.map((t) => tick(ACCOUNT_TYPE_LABELS[t], d.types.includes(t), () => set({ types: flip(d.types, t as string) }), `type-${t}`))}</div></div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2"><div className="text-sm font-medium">Single accounts</div><Input type="search" className="h-9 w-full sm:w-56" placeholder="Search accounts" aria-label="Search accounts" value={find} onChange={(e) => { setFind(e.target.value); go(0); }} data-testid="input-rep-find" /></div>
            <div className="grid gap-x-5 gap-y-2.5 sm:grid-cols-2">{shown.map((a) => tick(`${a.code} · ${a.name}`, d.accountIds.includes(a.id) || d.types.includes(a.type), () => !d.types.includes(a.type) && set({ accountIds: flip(d.accountIds, a.id) }), `acc-${a.code}`))}</div>
            {pager}
          </div>
          <p className="text-xs text-muted-foreground">{chosen ? `${accounts.filter((a) => a.kind === "posting" && (d.types.includes(a.type) || d.accountIds.includes(a.id))).length} accounts chosen.` : "Nothing ticked means every account."}</p>
        </>}
      </div>
      <div className="flex items-center justify-end gap-3">
        {problem && <p role="alert" className="min-w-0 flex-1 rounded-md bg-destructive/10 px-3 py-2 text-[13px] text-destructive" data-testid="text-rep-problem">{problem}</p>}
        <Button type="submit" className="shrink-0" disabled={save.isPending} data-testid="button-save-report">{save.isPending ? "Saving..." : "Save report"}</Button>
      </div>
    </form>);
}
