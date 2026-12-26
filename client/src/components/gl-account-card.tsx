import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookOpen, CalendarDays, ClipboardCheck, History, Layers, Link2, ListTree, Lock, Pencil, Percent, Split, Tags, ToggleRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDate } from "@/lib/format";
import { ACCOUNT_TYPES, ACCOUNT_TYPE_LABELS, type ChartOfAccount } from "@shared/schema";
import { GL_CATEGORIES, GL_CONTROLS, GL_DIMENSION_RULES, GL_KINDS, GL_NORMALS, GL_STATUSES, GL_SUBLEDGERS, GL_TAX_GROUPS, glLabel, glStatement, glUsualNormal, type GlCard, type GlEntry } from "@shared/gl-account";
import { amount, CardDialog, DARK_BUTTON, day, Fact, HEAD, List, money, RecordButtons, SHEET, TITLE, type Screen } from "./inventory/card-parts";
import { errorText, Field } from "./inventory/item-form";

const API = "/api/finance/accounts", NONE = "-";
const RECORDS = [["entries", "Ledger entries", BookOpen], ["months", "Net change by month", CalendarDays], ["uses", "Linked records", Link2]] as const;
const STEPS = [["account", "Account"], ["posting", "Posting"], ["class", "Classification"], ["vat", "VAT & cost centre"], ["report", "Reporting & audit"]] as const;
const typeName = (t: string) => ACCOUNT_TYPE_LABELS[t as "asset"] ?? t;
const yes = (v: boolean) => (v ? "Yes" : "No");
const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
export const GlStatusBadge = ({ status }: { status: string }) => <Badge className="whitespace-nowrap" variant={status === "active" ? "secondary" : status === "blocked" ? "destructive" : "outline"}>{glLabel(GL_STATUSES, status)}</Badge>;

/** The entries on the account, and behind each one its full set of lines. */
function Entries({ rows, normal }: { rows: GlEntry[]; normal: string }) {
  const [at, setAt] = useState<number | null>(null);
  const { data: e, error } = useQuery<{ number: string; date: string; description: string; by: string | null; lines: { code: string; name: string; debit: number; credit: number; description: string }[] }>({ queryKey: [API, "entries", at], enabled: !!at });
  if (at) return (
    <div className="space-y-4" data-testid="screen-entry">
      <Button type="button" size="sm" variant="outline" onClick={() => setAt(null)} data-testid="button-all-entries">All entries</Button>
      {!e ? <p className="text-sm text-muted-foreground">{error ? errorText((error as Error).message) : "Loading…"}</p> : <>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4"><Fact label="Entry">{e.number}</Fact><Fact label="Date">{formatDate(e.date)}</Fact><div className="col-span-2"><dt className="text-xs text-muted-foreground">Description</dt><dd className="line-clamp-2 text-sm font-medium">{e.description}</dd></div></dl>
        <List rows={e.lines} empty="No lines." cols={[["Account", (r) => `${r.code} ${r.name}`], ["Description", (r) => r.description], ["Debit", (r) => (r.debit ? amount(r.debit) : "—"), true], ["Credit", (r) => (r.credit ? amount(r.credit) : "—"), true]]} />
      </>}
    </div>);
  return <List rows={rows} when={(r) => Date.parse(r.date)} find={(r) => `${r.number} ${r.description} ${r.source}`} empty="No entries on this account yet."
    totals={(l) => { const d = l.reduce((t, r) => t + r.debit, 0), c = l.reduce((t, r) => t + r.credit, 0); return [["Debit", amount(d)], ["Credit", amount(c)], ["Net change", amount((normal === "debit" ? 1 : -1) * (d - c))]]; }}
    cols={[["Entry", (r) => <button type="button" className="text-primary hover:underline" onClick={() => setAt(r.entryId)} data-testid={`button-entry-${r.entryId}`}>{r.number}</button>], ["Date", (r) => formatDate(r.date)], ["Description", (r) => r.description], ["Debit", (r) => (r.debit ? amount(r.debit) : "—"), true], ["Credit", (r) => (r.credit ? amount(r.credit) : "—"), true], ["Balance", (r) => amount(r.balance), true]]} />;
}

export function GlAccountCardDialog({ accountId, start, onClose, canEdit }: { accountId: number | null; start?: string | null; onClose: () => void; canEdit: boolean }) {
  const { data: c, isError, error } = useQuery<GlCard>({ queryKey: [API, accountId, "card"], enabled: !!accountId, staleTime: 0 });
  const m = c && "balance" in c.money ? c.money : null, locked = c && !m ? <div className="py-12 text-center text-sm text-muted-foreground"><Lock className="mx-auto mb-3 h-5 w-5" />You can't see these records. {c.money.needs}</div> : null;
  const grid = "grid grid-cols-2 gap-x-4 gap-y-4 py-1 sm:gap-5";
  const screens: Screen[] = !c ? [] : [
    { key: "entries", main: true, label: "Ledger entries", icon: BookOpen, ...(m ? { count: m.entries!.length >= 200 ? "200+" : m.entries!.length } : { locked: true }), note: "Amounts in KES. Latest 200 entries, newest first. Click an entry number to see all its lines.", body: locked ?? <Entries rows={m!.entries!} normal={c.normal} /> },
    { key: "months", main: true, label: "Net change by month", icon: CalendarDays, ...(m ? { count: m.months.length } : { locked: true }), note: "Amounts in KES. Months with no entries are left out.", body: locked ?? <List rows={m!.months} empty="No entries on this account yet."
      cols={[["Month", (r) => month(r.month)], ["Debit", (r) => amount(r.debit), true], ["Credit", (r) => amount(r.credit), true], ["Net change", (r) => amount(r.net), true], ["Balance", (r) => amount(r.balance), true]]} /> },
    { key: "uses", main: true, label: "Linked records", icon: Link2, count: c.uses.length, small: true, note: c.uses.length ? "An account used here can't be blocked, deleted or made a total." : undefined, body: <List rows={c.uses} empty="Nothing in the set-up points at this account." cols={[["Used by", (r) => r.label], ["Records", (r) => (r.label === "Entries the app makes itself" ? "—" : r.count), true]]} /> },
    { key: "class", label: "Classification", icon: Tags, small: true, body: (<dl className={grid}>
      <Fact label="Income / Balance">{glStatement(c.type)}</Fact><Fact label="Type">{typeName(c.type)}</Fact><Fact label="Account type">{glLabel(GL_KINDS, c.kind)}</Fact><Fact label="Normal balance">{glLabel(GL_NORMALS, c.normal)}</Fact>
      <Fact label="Category">{c.category ?? "Not set"}</Fact><Fact label="Subcategory">{c.subcategory ?? "Not set"}</Fact><div className="col-span-full"><Fact label="Parent account">{c.parent ?? "None"}</Fact></div></dl>) },
    { key: "posting", label: "Posting rules", icon: ToggleRight, small: true, body: (<dl className={grid}>
      <Fact label="Direct posting" sub={c.directPosting ? "Can be used by hand" : "Not on journals, bills or vouchers"}>{yes(c.directPosting)}</Fact><Fact label="Control account" sub={c.control === "subledger" ? "Posted from its own documents only" : undefined}>{glLabel(GL_CONTROLS, c.control)}</Fact>
      <Fact label="Subledger">{glLabel(GL_SUBLEDGERS, c.subledger)}</Fact><Fact label="Posting group">{c.postingGroup ?? "Not set"}</Fact><Fact label="Status" sub={c.status === "blocked" ? "Nothing can be posted" : undefined}>{glLabel(GL_STATUSES, c.status)}</Fact></dl>) },
    { key: "vat", label: "VAT defaults", icon: Percent, small: true, note: "Kept for reference and the Excel list. VAT on bills and sales still follows their own settings.", body: <dl className={grid}><Fact label="VAT group">{glLabel(GL_TAX_GROUPS, c.taxGroup)}</Fact><Fact label="VAT reporting code">{c.taxCode ?? "Not set"}</Fact></dl> },
    { key: "centre", label: "Cost centre rule", icon: Split, small: true, note: "Required applies to journals entered by hand. Entries the app makes take the usual cost centre.", body: <dl className={grid}><Fact label="Cost centre">{glLabel(GL_DIMENSION_RULES, c.costCentreRule)}</Fact><Fact label="Usual cost centre">{c.costCentreLabel ?? "Not set"}</Fact></dl> },
    { key: "audit", label: "Reconcile & audit", icon: ClipboardCheck, small: true, body: <dl className={grid}><Fact label="Reconcile" sub="Marks it for checking at month end">{yes(c.reconcile)}</Fact><Fact label="Audit" sub="Tells the office when its set-up changes">{yes(c.audit)}</Fact></dl> },
    { key: "report", label: "Consolidation", icon: Layers, small: true, note: "Kept for reference and the Excel list.", body: <dl className={grid}><Fact label="Consolidation account">{c.consolidationCode ?? "Not set"}</Fact><Fact label="Reporting line">{c.reportingLine ?? "Not set"}</Fact></dl> },
    { key: "under", label: c.kind === "begin_total" || c.kind === "end_total" ? "Accounts added up" : "Accounts under it", icon: ListTree, count: c.under.length, small: true, body: <List rows={c.under} find={(r) => `${r.code} ${r.name}`} empty="No accounts under this one." cols={[["Account", (r) => `${r.code} ${r.name}`], ["Account type", (r) => glLabel(GL_KINDS, r.kind)], ["Balance", (r) => amount(r.balance), true]]} /> },
    { key: "changes", label: "Changes", icon: History, count: c.changes.length, small: true, body: <List rows={c.changes} find={(r) => `${r.by} ${r.what}`} empty="No changes recorded yet." cols={[["Change", (r) => <span title={r.what}>{r.what}</span>], ["By", (r) => r.by], ["Date", (r) => day(r.at), true]]} /> },
  ];
  return (
    <CardDialog key={`${accountId ?? 0}-${start ?? ""}`} start={start} open={!!accountId} onClose={onClose} testId="dialog-gl-card" name={c ? `${c.code} · ${c.name}` : "GL account card"} sub={c ? c.description || [typeName(c.type), c.category].filter(Boolean).join(" · ") : ""}
      waiting={c ? undefined : isError ? errorText((error as Error).message) : "Loading…"} badges={c && <GlStatusBadge status={c.status} />} screens={screens}
      face={c && <>
        <div className="flex items-end justify-between gap-4">
          <div className="min-w-0" data-testid="card-balance"><div className="text-xs text-muted-foreground">Balance</div>
            {m ? <><div className="text-xl font-semibold leading-tight tabular-nums sm:text-3xl">{money(m.balance)}</div><div className="text-xs text-muted-foreground">{c.kind === "posting" && !c.under.length ? "All posted entries to date" : "Includes the accounts it adds up"}</div></>
              : <div className="flex items-start gap-1.5 pt-1 text-xs text-muted-foreground"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />{c.money.needs}</div>}</div>
          {m && <div className="shrink-0 text-right" data-testid="card-net"><div className="text-xs text-muted-foreground">Net change this month</div><div className="text-base font-semibold tabular-nums sm:text-xl">{money(m.month)}</div><div className="text-xs tabular-nums text-muted-foreground">This year {money(m.year)}</div></div>}
        </div>
        {c.status === "blocked" && <p className="rounded-md bg-destructive/10 px-3 py-1.5 text-xs text-destructive">Blocked: nothing can be posted to this account.</p>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-border/70 pt-3 sm:grid-cols-3 sm:gap-y-3">
          <Fact id="type" label="Type">{typeName(c.type)}</Fact><Fact id="statement" label="Income / Balance">{glStatement(c.type)}</Fact><Fact id="kind" label="Account type">{glLabel(GL_KINDS, c.kind)}</Fact>
          <Fact id="normal" label="Normal balance">{glLabel(GL_NORMALS, c.normal)}</Fact><Fact id="direct" label="Direct posting">{yes(c.directPosting)}</Fact><Fact id="parent" label="Parent account">{c.parent ?? "None"}</Fact>
        </dl>
      </>}
      action={c && canEdit && <GlAccountFormDialog accountId={c.id} trigger={<Button size="sm" variant="outline" className={DARK_BUTTON} data-testid="button-card-edit"><Pencil className="mr-1 h-4 w-4" /> Edit<span className="-ml-1 hidden sm:inline">account</span></Button>} />}
    />
  );
}

export function GlAccountFormDialog({ accountId, trigger }: { accountId?: number; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false), [record, setRecord] = useState<string | null>(null), [saved, setSaved] = useState<number | null>(null);
  const { data: card, isError, error } = useQuery<GlCard>({ queryKey: [API, accountId, "card"], enabled: open && !!accountId, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const { data: all } = useQuery<ChartOfAccount[]>({ queryKey: [API], enabled: open });
  const { data: o } = useQuery<{ costCentres: { code: string; label: string }[] }>({ queryKey: [`${API}/options`], enabled: open });
  return (<>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={`${SHEET} sm:max-w-2xl`} data-testid="dialog-gl-form">
        <DialogHeader className={HEAD}><DialogTitle className={`${TITLE} truncate leading-snug`}>{accountId ? `Edit account${card ? `: ${card.code} ${card.name}` : ""}` : "New account"}</DialogTitle><DialogDescription className="sr-only">Account details, posting rules, classification, VAT, cost centre and reporting</DialogDescription></DialogHeader>
        <RecordButtons screens={RECORDS} onOpen={setRecord} waiting={accountId ? undefined : "These open once the account is saved."} />
        {accountId && <GlAccountCardDialog accountId={record ? accountId : null} start={record} onClose={() => setRecord(null)} canEdit={false} />}
        {all && o && (!accountId || card) ? <GlForm card={accountId ? card : undefined} all={all} centres={o.costCentres} done={(id) => { setOpen(false); if (!accountId) setSaved(id); }} />
          : <p className="px-6 py-8 text-sm text-muted-foreground">{isError ? errorText((error as Error).message) : "Loading…"}</p>}
      </DialogContent>
    </Dialog>
    {!accountId && <GlAccountCardDialog accountId={saved} onClose={() => setSaved(null)} canEdit />}
  </>);
}

function GlForm({ card: c, all, centres, done }: { card?: GlCard; all: ChartOfAccount[]; centres: { code: string; label: string }[]; done: (id: number) => void }) {
  const { toast } = useToast(), phone = useIsMobile();
  const [f, setF] = useState({
    code: c?.code ?? "", name: c?.name ?? "", description: c?.description ?? "", type: c?.type ?? "expense", status: c?.status ?? "active", parentId: c?.parentId ? String(c.parentId) : "", kind: c?.kind ?? "posting", directPosting: c && !c.directPosting ? "no" : "yes", control: c?.control ?? "none", subledger: c?.subledger ?? "", postingGroup: c?.postingGroup ?? "",
    category: c?.category ?? "", subcategory: c?.subcategory ?? "", normal: c?.normal ?? "", taxGroup: c?.taxGroup ?? "", taxCode: c?.taxCode ?? "", costCentreRule: c?.costCentreRule ?? "none", costCentre: c?.costCentre ?? "", reconcile: c?.reconcile ? "yes" : "no", audit: c?.audit ? "yes" : "no", consolidationCode: c?.consolidationCode ?? "", reportingLine: c?.reportingLine ?? "",
  });
  const [step, setStep] = useState<string>("account"), [problem, setProblem] = useState("");
  const set = (k: keyof typeof f, v: string) => { setProblem(""); setF((x) => ({ ...x, [k]: v, ...(k === "type" ? { parentId: "", category: "", normal: glUsualNormal(v) } : {}) })); };
  const save = useMutation({
    mutationFn: async () => {
      const usual = glUsualNormal(f.type), body = { ...f, parentId: Number(f.parentId) || null, normal: !f.normal || f.normal === usual ? null : f.normal, directPosting: f.directPosting === "yes", reconcile: f.reconcile === "yes", audit: f.audit === "yes" };
      return (await apiRequest(c ? "PATCH" : "POST", c ? `${API}/${c.id}` : API, body)).json() as Promise<{ id: number }>;
    },
    onSuccess: (s) => { queryClient.invalidateQueries({ queryKey: [API] }); toast({ title: c ? "Account updated" : "Account created" }); done(s.id); },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); e.stopPropagation();
    const missing = !f.code.trim() ? "Enter the account code." : !f.name.trim() ? "Enter the account name." : "";
    setProblem(missing); if (missing) setStep("account"); else save.mutate();
  };
  const text = (k: keyof typeof f, label: string, extra: { hint?: string; className?: string; placeholder?: string; disabled?: boolean } = {}) => { const { hint, className, ...rest } = extra; return <Field className={className} label={label} hint={hint} id={`gl-${k}`}><Input id={`gl-${k}`} autoComplete="off" value={f[k]} onChange={(e) => set(k, e.target.value)} data-testid={`input-gl-${k}`} {...rest} /></Field>; };
  const pick = (k: keyof typeof f, label: string, list: readonly (readonly [string, string])[], { none, hint, className, disabled }: { none?: string; hint?: string; className?: string; disabled?: boolean } = {}) => (
    <Field className={className} label={label} hint={hint} id={`gl-${k}`}>
      <Select value={f[k] || NONE} onValueChange={(v) => set(k, none && v === NONE ? "" : v)} disabled={disabled}>
        <SelectTrigger className="text-left" id={`gl-${k}`} data-testid={`select-gl-${k}`}><SelectValue /></SelectTrigger>
        <SelectContent>{none && <SelectItem value={NONE}>{none}</SelectItem>}{list.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
      </Select>
    </Field>);
  const YES = [["yes", "Yes"], ["no", "No"]] as const, own = !!c?.system, cats = GL_CATEGORIES[f.type] ?? [];
  const parents = all.filter((a) => a.type === f.type && a.id !== c?.id && (a.active || String(a.id) === f.parentId)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => [String(a.id), `${a.code} · ${a.name}`] as const);
  return (
    <form onSubmit={submit} className="min-w-0 space-y-3 px-4 pb-4 pt-2 sm:space-y-4 sm:px-6 sm:pb-5" noValidate>
      <div className="-mx-1 flex justify-between border-b border-border sm:mx-0 sm:justify-start sm:gap-6" role="tablist" aria-label="Parts of the account">
        {STEPS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={step === k} onClick={() => setStep(k)} data-testid={`button-form-${k}`}
          className={`-mb-px whitespace-nowrap border-b-2 px-1 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px] ${step === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{phone ? ({ class: "Class", vat: "VAT", report: "Audit" } as Record<string, string>)[k] ?? l : l}</button>)}
      </div>
      <div className="space-y-3 sm:min-h-[15rem] sm:space-y-4" role="tabpanel">
        {step === "account" && <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 sm:gap-4">
          {text("code", "Account code", { className: "sm:col-span-2", placeholder: "e.g. 5310", disabled: own })}
          {pick("status", "Status", GL_STATUSES, { className: "sm:col-span-2" })}
          {text("name", "Account name", { className: "col-span-2 sm:order-first sm:col-span-6" })}
          {pick("type", "Type", ACCOUNT_TYPES.map((t) => [t, ACCOUNT_TYPE_LABELS[t]] as const), { className: "sm:col-span-2", disabled: own })}
          <Field className="sm:col-span-2" label="Income / Balance" id="gl-statement"><Input id="gl-statement" value={glStatement(f.type)} readOnly tabIndex={-1} className="bg-muted/50" /></Field>
          {pick("parentId", "Parent account", parents, { none: "None", className: "col-span-2 sm:col-span-4" })}
          <Field className="col-span-2 sm:col-span-6" label="Description (optional)" id="gl-description"><Textarea id="gl-description" rows={1} className="min-h-0 resize-none" value={f.description} onChange={(e) => set("description", e.target.value)} data-testid="input-gl-description" /></Field>
        </div>}
        {step === "posting" && <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {pick("kind", "Account type", GL_KINDS, { hint: f.kind === "posting" ? undefined : f.kind === "heading" ? "Adds up the accounts that have it as parent." : "Adds up the accounts between Begin-Total and End-Total, by code." })}
          {pick("directPosting", "Direct posting allowed", YES, { hint: "No keeps it off journals, bills and vouchers." })}
          {pick("control", "Control account", GL_CONTROLS, { hint: f.control === "subledger" ? "Posted from its own documents only." : undefined })}
          {pick("subledger", "Subledger", GL_SUBLEDGERS, { none: "Not set" })}
          {text("postingGroup", "Posting group", { className: "col-span-2 sm:col-span-1" })}
        </div>}
        {step === "class" && <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {pick("category", "Category", [...(f.category && !cats.includes(f.category) ? [[f.category, f.category] as const] : []), ...cats.map((x) => [x, x] as const)], { none: "Not set" })}
          {text("subcategory", "Subcategory")}
          {pick("normal", "Normal balance", GL_NORMALS.map(([k, l]) => [k, k === glUsualNormal(f.type) ? `${l} (usual)` : l] as const), { hint: "The side that increases it. Balances show on this side." })}
        </div>}
        {step === "vat" && <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {pick("taxGroup", "VAT group", GL_TAX_GROUPS, { none: "Not set" })}
          {text("taxCode", "VAT reporting code")}
          {pick("costCentreRule", "Cost centre", GL_DIMENSION_RULES, { hint: "Required applies to journals entered by hand." })}
          {pick("costCentre", "Usual cost centre", [...(f.costCentre && !centres.some((x) => x.code === f.costCentre) ? [[f.costCentre, f.costCentre] as const] : []), ...centres.map((x) => [x.code, x.label] as const)], { none: "Not set" })}
        </div>}
        {step === "report" && <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {pick("reconcile", "Reconcile", YES, { hint: "Marks it for checking at month end." })}
          {pick("audit", "Audit", YES, { hint: "Tells the office when its set-up changes." })}
          {text("consolidationCode", "Consolidation account")}
          {text("reportingLine", "Reporting line", { placeholder: "e.g. Operating costs" })}
        </div>}
      </div>
      <div className="flex items-center justify-end gap-3">
        {problem && <p role="alert" className="min-w-0 flex-1 rounded-md bg-destructive/10 px-3 py-2 text-[13px] leading-snug text-destructive" data-testid="text-gl-problem">{problem}</p>}
        <Button type="submit" className="shrink-0" disabled={save.isPending} data-testid="button-save-account">{save.isPending ? "Saving..." : "Save account"}</Button>
      </div>
    </form>
  );
}
