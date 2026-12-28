import { BankMatching } from "@/components/bank-matching";
import { VOUCHER_PRINTABLE } from "@shared/stamp";
import { Req } from "@/components/required";
import { usePageTab } from "@/lib/page-tab";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Pencil, Trash2, Wallet, BookOpen, Landmark, Receipt, FileBarChart, Ban, CheckCircle2, CalendarRange, Lock, LockOpen, Download, Printer } from "lucide-react";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ReportsTab } from "@/components/finance-reports";
import { GlAccountCardDialog, GlAccountFormDialog, GlStatusBadge } from "@/components/gl-account-card";
import { GL_KINDS, glLabel, postable, postingProblem } from "@shared/gl-account";
import { ReceiptsToPostTab } from "@/components/receipts-to-post";
import { PAY_METHODS, SupplierBillsTab, refreshPayables } from "@/components/supplier-bills";
import { errText } from "@/lib/api-error";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { titleCase, formatKES, formatDate, todayISO } from "@/lib/format";
import {
  ACCOUNT_TYPE_LABELS,
  type ChartOfAccount, type AccountingPeriod, type JournalEntry, type JournalEntryLine,
  type BankAccount, type PaymentVoucher, type DefinitionListItem,
} from "@shared/schema";
import { ListEnd, ListSearch, nothingFound, useLongList } from "@/components/long-list";

// ================= Chart of Accounts =================
function ChartOfAccountsTab() {
  const { toast } = useToast();
  const { data: accounts = [], isLoading } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/finance/accounts"] });
  const deleteAccount = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/finance/accounts/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/finance/accounts"] }); toast({ title: "Account deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete account", description: errText(err), variant: "destructive" }),
  });
  const [open, setOpen] = useState<number | null>(null), [find, setFind] = useState("");
  const asked = find.trim().toLowerCase();
  const sorted = [...accounts].sort((a, b) => a.code.localeCompare(b.code)), shown = sorted.filter((a) => !asked || `${a.code} ${a.name} ${a.category ?? ""} ${a.type}`.toLowerCase().includes(asked));
  return (
    <Card>
      <GlAccountCardDialog accountId={open} onClose={() => setOpen(null)} canEdit />
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <Input type="search" className="w-full sm:max-w-xs" placeholder="Search accounts" aria-label="Search accounts" value={find} onChange={(e) => setFind(e.target.value)} data-testid="input-account-find" />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild><a href="/api/finance/accounts/export.xlsx" download data-testid="button-accounts-excel"><Download className="h-4 w-4 mr-1" /> Excel</a></Button>
          <GlAccountFormDialog trigger={<Button size="sm" data-testid="button-new-account"><Plus className="h-4 w-4 mr-1" /> Add account</Button>} />
        </div>
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading chart of accounts…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No accounts yet. Add the first one.</div>
      ) : shown.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">Nothing found.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((a) => (
                <TableRow key={a.id} data-testid={`row-account-${a.id}`}>
                  <TableCell className="font-mono">{a.code}</TableCell>
                  <TableCell className="font-medium"><button type="button" className={`text-left hover:text-primary hover:underline ${a.kind === "posting" ? "" : "font-bold"}`} onClick={() => setOpen(a.id)} data-testid={`button-account-card-${a.id}`}>{a.name}</button>{a.kind !== "posting" && <span className="ml-2 text-xs font-normal text-muted-foreground">{glLabel(GL_KINDS, a.kind)}</span>}</TableCell>
                  <TableCell>{ACCOUNT_TYPE_LABELS[a.type as keyof typeof ACCOUNT_TYPE_LABELS] ?? a.type}</TableCell>
                  <TableCell><GlStatusBadge status={a.active ? (a.blocked ? "blocked" : "active") : "inactive"} /></TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <GlAccountFormDialog accountId={a.id} trigger={<Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-account-${a.id}`}><Pencil className="h-4 w-4" /></Button>} />
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-account-${a.id}`}><Trash2 className="h-4 w-4" /></Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete {a.name}?</AlertDialogTitle>
                            <AlertDialogDescription>This removes the account from the Chart of Accounts. An account that has entries or is in use can't be deleted.</AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={() => deleteAccount.mutate(a.id)}>Delete</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Accounting Periods =================
const periodFormSchema = z.object({
  name: z.string().min(1, "Period name is required"),
  financialYear: z.string().min(1, "Financial year is required"),
  startDate: z.string().min(1, "Start date is required"),
  endDate: z.string().min(1, "End date is required"),
  status: z.string().default("open"),
});

function PeriodFormDialog({ period, trigger }: { period?: AccountingPeriod; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const today = todayISO();
  const form = useForm<z.input<typeof periodFormSchema>, any, z.output<typeof periodFormSchema>>({
    resolver: zodResolver(periodFormSchema),
    defaultValues: period
      ? { name: period.name, financialYear: period.financialYear, startDate: period.startDate, endDate: period.endDate, status: period.status }
      : { name: "", financialYear: `FY${today.slice(0, 4)}`, startDate: today.slice(0, 8) + "01", endDate: today, status: "open" },
  });
  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof periodFormSchema>) => {
      if (period) return apiRequest("PATCH", `/api/finance/periods/${period.id}`, values);
      return apiRequest("POST", "/api/finance/periods", values);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/finance/periods"] });
      toast({ title: period ? "Period updated" : "Period created" });
      setOpen(false); form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: err.message, variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{period ? "Edit period" : "New accounting period"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="name" render={({ field }) => (
                <FormItem><FormLabel>Period name<Req /></FormLabel><FormControl><Input placeholder="e.g. September 2026" {...field} data-testid="input-period-name" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="financialYear" render={({ field }) => (
                <FormItem><FormLabel>Financial year<Req /></FormLabel><FormControl><Input placeholder="e.g. FY2026" {...field} data-testid="input-period-fy" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="startDate" render={({ field }) => (
                <FormItem><FormLabel>Start date<Req /></FormLabel><FormControl><Input type="date" {...field} data-testid="input-period-start" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="endDate" render={({ field }) => (
                <FormItem><FormLabel>End date<Req /></FormLabel><FormControl><Input type="date" {...field} data-testid="input-period-end" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <FormField control={form.control} name="status" render={({ field }) => (
              <FormItem>
                <FormLabel>Status<Req /></FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl><SelectTrigger data-testid="select-period-status"><SelectValue /></SelectTrigger></FormControl>
                  <SelectContent>
                    <SelectItem value="open">Open</SelectItem>
                    <SelectItem value="closed">Closed</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )} />
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-period">
                {mutation.isPending ? "Saving..." : "Save period"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function PeriodsTab() {
  const { toast } = useToast();
  const { data: periods = [], isLoading } = useQuery<AccountingPeriod[]>({ queryKey: ["/api/finance/periods"] });
  const deletePeriod = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/finance/periods/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/finance/periods"] }); toast({ title: "Period deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete period", description: err.message, variant: "destructive" }),
  });
  const toggleStatus = useMutation({
    mutationFn: (p: AccountingPeriod) => apiRequest("PATCH", `/api/finance/periods/${p.id}`, { status: p.status === "open" ? "closed" : "open" }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/finance/periods"] }); toast({ title: "Period status updated" }); },
    onError: (err: Error) => toast({ title: "Couldn't update period status", description: err.message, variant: "destructive" }),
  });
  const sorted = [...periods].sort((a, b) => b.startDate.localeCompare(a.startDate));
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{periods.length} period{periods.length === 1 ? "" : "s"} — postings are blocked once a period is closed.</div>
        <PeriodFormDialog trigger={<Button size="sm" data-testid="button-new-period"><Plus className="h-4 w-4 mr-1" /> New period</Button>} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading accounting periods…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No accounting periods yet. Create one to enable journal posting and period-close controls.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead><TableHead>Financial year</TableHead><TableHead>Date range</TableHead>
                <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((p) => (
                <TableRow key={p.id} data-testid={`row-period-${p.id}`}>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell>{p.financialYear}</TableCell>
                  <TableCell>{formatDate(p.startDate)} – {formatDate(p.endDate)}</TableCell>
                  <TableCell><Badge variant={p.status === "open" ? "secondary" : "outline"}>{p.status === "open" ? "Open" : "Closed"}</Badge></TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="icon" variant="ghost" title={p.status === "open" ? "Close period" : "Reopen period"} onClick={() => toggleStatus.mutate(p)} data-testid={`button-toggle-period-${p.id}`}>
                        {p.status === "open" ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}
                      </Button>
                      <PeriodFormDialog period={p} trigger={<Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-period-${p.id}`}><Pencil className="h-4 w-4" /></Button>} />
                      <AlertDialog>
                        <AlertDialogTrigger asChild><Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-period-${p.id}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader><AlertDialogTitle>Delete {p.name}?</AlertDialogTitle><AlertDialogDescription>This removes the accounting period.</AlertDialogDescription></AlertDialogHeader>
                          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => deletePeriod.mutate(p.id)}>Delete</AlertDialogAction></AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Journal Entries =================
// Journals dated more than this many days ago move to the Archive view. They are only listed separately:
// nothing is deleted, and account balances and reports still include them.
const JOURNAL_ARCHIVE_DAYS = 21;
const journalArchiveCutoff = () => new Date(Date.now() - JOURNAL_ARCHIVE_DAYS * 86400000).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
const JOURNAL_SOURCES: Record<string, string> = { "bar-restaurant": "Bar & Restaurant", shpms: "Seanes Homes" };
const journalSource = (s: string) => JOURNAL_SOURCES[s] ?? titleCase(s.replace(/-/g, "_"));
const isArchivedJournal = (entryDate: string) => entryDate < journalArchiveCutoff();
type JournalLineForm = { accountId: string; debit: string; credit: string; description: string; costCentre?: string };

function NewJournalEntryDialog({ accounts }: { accounts: ChartOfAccount[] }) {
  const [open, setOpen] = useState(false);
  const [entryDate, setEntryDate] = useState(todayISO());
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState<JournalLineForm[]>([
    { accountId: "", debit: "", credit: "", description: "" },
    { accountId: "", debit: "", credit: "", description: "" },
  ]);
  const { toast } = useToast();

  const { data: centres = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/cost_centre/items"], enabled: open });
  const ruleOf = (id: string) => accounts.find((a) => String(a.id) === id);
  const totalDebit = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const totalCredit = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  const balanced = Math.abs(totalDebit - totalCredit) < 0.01 && totalDebit > 0;

  const mutation = useMutation({
    mutationFn: async () => {
      return apiRequest("POST", "/api/finance/journal-entries", {
        entryDate, description,
        lines: lines.filter((l) => l.accountId).map((l) => ({
          accountId: Number(l.accountId), debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, description: l.description || undefined, costCentre: l.costCentre || undefined,
        })),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/finance/journal-entries"] });
      toast({ title: "Journal entry posted", description: isArchivedJournal(entryDate) ? `Dated more than ${JOURNAL_ARCHIVE_DAYS} days ago, so it is listed under Archive.` : undefined });
      setOpen(false);
      setEntryDate(todayISO()); setDescription("");
      setLines([{ accountId: "", debit: "", credit: "", description: "" }, { accountId: "", debit: "", credit: "", description: "" }]);
    },
    onError: (err: Error) => toast({ title: "Couldn't post journal entry", description: errText(err), variant: "destructive" }),
  });

  const updateLine = (idx: number, patch: Partial<JournalLineForm>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" data-testid="button-new-journal-entry"><Plus className="h-4 w-4 mr-1" /> New journal entry</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-3xl">
        <DialogHeader><DialogTitle>New journal entry</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium">Entry date<Req /></label>
              <Input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} data-testid="input-je-date" />
            </div>
            <div>
              <label className="text-sm font-medium">Description<Req /></label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} data-testid="input-je-description" />
            </div>
          </div>
          <div className="space-y-2">
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-[2fr_1fr_1fr_2fr_auto] gap-2 items-start">
                <Select value={line.accountId} onValueChange={(v) => updateLine(idx, { accountId: v, costCentre: undefined })}>
                  <SelectTrigger data-testid={`select-je-account-${idx}`}><SelectValue placeholder="Account" /></SelectTrigger>
                  <SelectContent>
                    {accounts.filter((a) => !postingProblem(a, true)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input type="number" placeholder="Debit" value={line.debit} onChange={(e) => updateLine(idx, { debit: e.target.value, credit: e.target.value ? "" : line.credit })} data-testid={`input-je-debit-${idx}`} />
                <Input type="number" placeholder="Credit" value={line.credit} onChange={(e) => updateLine(idx, { credit: e.target.value, debit: e.target.value ? "" : line.debit })} data-testid={`input-je-credit-${idx}`} />
                <Input placeholder="Line description (optional)" value={line.description} onChange={(e) => updateLine(idx, { description: e.target.value })} data-testid={`input-je-line-desc-${idx}`} />
                <Button variant="ghost" size="icon" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} disabled={lines.length <= 2} title="Remove line" data-testid={`button-remove-je-line-${idx}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
                {ruleOf(line.accountId) && ruleOf(line.accountId)!.costCentreRule !== "none" && (
                  <Select value={line.costCentre || ruleOf(line.accountId)!.costCentre || ""} onValueChange={(v) => updateLine(idx, { costCentre: v })}>
                    <SelectTrigger className="col-span-full sm:col-span-1" aria-label="Cost centre" data-testid={`select-je-centre-${idx}`}><SelectValue placeholder={ruleOf(line.accountId)!.costCentreRule === "required" ? "Cost centre (required)" : "Cost centre (optional)"} /></SelectTrigger>
                    <SelectContent>{centres.filter((c) => c.active).map((c) => <SelectItem key={c.code} value={c.code}>{c.label}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines((prev) => [...prev, { accountId: "", debit: "", credit: "", description: "" }])} data-testid="button-add-je-line">
              <Plus className="h-4 w-4 mr-1" /> Add line
            </Button>
          </div>
          <div className="flex items-center justify-between text-sm border-t border-border pt-3">
            <span>Total debit: <strong className="tabular-nums">{formatKES(totalDebit)}</strong></span>
            <span>Total credit: <strong className="tabular-nums">{formatKES(totalCredit)}</strong></span>
            <Badge variant={balanced ? "secondary" : "destructive"}>{balanced ? "Balanced" : "Not balanced"}</Badge>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => mutation.mutate()} disabled={!balanced || !description || mutation.isPending} data-testid="button-post-journal-entry">
            {mutation.isPending ? "Posting..." : "Post entry"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelEntryDialog({ onConfirm, label }: { onConfirm: (reason: string) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="icon" variant="ghost" title="Cancel"><Ban className="h-4 w-4" /></Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        <div className="space-y-2">
          <label className="text-sm font-medium">Reason for cancellation<Req /></label>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-cancel-reason" />
        </div>
        <DialogFooter>
          <Button variant="destructive" disabled={!reason} onClick={() => { onConfirm(reason); setOpen(false); setReason(""); }} data-testid="button-confirm-cancel">
            Confirm cancellation
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function JournalEntriesTab() {
  const { toast } = useToast();
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/finance/accounts"] });
  const { data: entries = [], isLoading } = useQuery<JournalEntry[]>({ queryKey: ["/api/finance/journal-entries"] });
  const cancelEntry = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => apiRequest("POST", `/api/finance/journal-entries/${id}/cancel`, { reason }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/finance/journal-entries"] }); toast({ title: "Journal entry cancelled" }); },
    onError: (err: Error) => toast({ title: "Couldn't cancel entry", description: err.message, variant: "destructive" }),
  });
  const [view, setView] = useState<"current" | "archive">("current");
  const archived = entries.filter((e) => isArchivedJournal(e.entryDate));
  const current = entries.filter((e) => !isArchivedJournal(e.entryDate));
  const shown = view === "archive" ? archived : current;
  const list = useLongList(shown, (e) => [e.entryNumber, e.description, journalSource(e.sourceModule), formatDate(e.entryDate)]);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-border">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={view === "current" ? "default" : "outline"} aria-pressed={view === "current"} onClick={() => setView("current")} data-testid="button-journals-current">Current ({current.length})</Button>
          <Button size="sm" variant={view === "archive" ? "default" : "outline"} aria-pressed={view === "archive"} onClick={() => setView("archive")} data-testid="button-journals-archive">Archive ({archived.length})</Button>
          <span className="text-xs text-muted-foreground">Journals move to Archive after {JOURNAL_ARCHIVE_DAYS} days.</span>
        </div>
        <ListSearch list={list} label="Search journal entries" />
        <NewJournalEntryDialog accounts={accounts} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading journal entries…</div>
      ) : shown.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">
          {entries.length === 0 ? "No journal entries yet." : view === "archive" ? "No archived journals." : `No journals in the last ${JOURNAL_ARCHIVE_DAYS} days.`}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Entry #</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((e) => (
                <TableRow key={e.id} data-testid={`row-journal-entry-${e.id}`}>
                  <TableCell className="font-mono">{e.entryNumber}</TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(e.entryDate)}</TableCell>
                  <TableCell>{e.description}</TableCell>
                  <TableCell>{journalSource(e.sourceModule)}</TableCell>
                  <TableCell><Badge variant={e.status === "cancelled" ? "outline" : "secondary"}>{e.status === "cancelled" ? "Cancelled" : "Posted"}</Badge></TableCell>
                  <TableCell className="text-right">
                    {e.status === "posted" && (
                      <CancelEntryDialog label={`Cancel ${e.entryNumber}?`} onConfirm={(reason) => cancelEntry.mutate({ id: e.id, reason })} />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Bank Accounts =================
const bankAccountFormSchema = z.object({
  name: z.string().min(1, "Name is required"),
  bankName: z.string().optional().nullable(),
  accountNumber: z.string().optional().nullable(),
  glAccountId: z.coerce.number().min(1, "Linked GL account is required"),
  openingBalance: z.coerce.number().default(0),
  active: z.coerce.number().default(1),
  notes: z.string().optional().nullable(),
});

function BankAccountFormDialog({ account, accounts, trigger }: { account?: BankAccount; accounts: ChartOfAccount[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<z.input<typeof bankAccountFormSchema>, any, z.output<typeof bankAccountFormSchema>>({
    resolver: zodResolver(bankAccountFormSchema),
    defaultValues: account
      ? { name: account.name, bankName: account.bankName ?? "", accountNumber: account.accountNumber ?? "", glAccountId: account.glAccountId, openingBalance: account.openingBalance, active: account.active, notes: account.notes ?? "" }
      : { name: "", bankName: "", accountNumber: "", glAccountId: accounts[0]?.id ?? 0, openingBalance: 0, active: 1, notes: "" },
  });
  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof bankAccountFormSchema>) => {
      if (account) return apiRequest("PATCH", `/api/finance/bank-accounts/${account.id}`, values);
      return apiRequest("POST", "/api/finance/bank-accounts", values);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/finance/bank-accounts"] });
      toast({ title: account ? "Bank account updated" : "Bank account created" });
      setOpen(false); form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: err.message, variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{account ? "Edit bank account" : "New bank account"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem><FormLabel>Account name<Req /></FormLabel><FormControl><Input {...field} data-testid="input-bank-name" /></FormControl><FormMessage /></FormItem>
            )} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="bankName" render={({ field }) => (
                <FormItem><FormLabel>Bank (optional)</FormLabel><FormControl><Input {...field} value={field.value ?? ""} data-testid="input-bank-bank-name" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="accountNumber" render={({ field }) => (
                <FormItem><FormLabel>Account number (optional)</FormLabel><FormControl><Input {...field} value={field.value ?? ""} data-testid="input-bank-account-number" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <FormField control={form.control} name="glAccountId" render={({ field }) => (
              <FormItem>
                <FormLabel>Linked GL account<Req /></FormLabel>
                <Select onValueChange={(v) => field.onChange(Number(v))} value={String(field.value)}>
                  <FormControl><SelectTrigger data-testid="select-bank-gl-account"><SelectValue /></SelectTrigger></FormControl>
                  <SelectContent>
                    {accounts.filter((a) => a.type === "asset" && postable(a)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => (
                      <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="openingBalance" render={({ field }) => (
              <FormItem><FormLabel>Opening balance (KES)</FormLabel><FormControl><Input type="number" {...field} value={field.value as any} data-testid="input-bank-opening-balance" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="notes" render={({ field }) => (
              <FormItem><FormLabel>Notes (optional)</FormLabel><FormControl><Textarea {...field} value={field.value ?? ""} data-testid="input-bank-notes" /></FormControl><FormMessage /></FormItem>
            )} />
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-bank-account">{mutation.isPending ? "Saving..." : "Save"}</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function BankAccountsTab() {
  const { toast } = useToast();
  const [matching, setMatching] = useState<BankAccount | null>(null);
  const { data: bankAccounts = [], isLoading } = useQuery<BankAccount[]>({ queryKey: ["/api/finance/bank-accounts"] });
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/finance/accounts"] });
  const deleteBankAccount = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/finance/bank-accounts/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/finance/bank-accounts"] }); toast({ title: "Bank account deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete bank account", description: err.message, variant: "destructive" }),
  });
  if (matching) return <BankMatching accountId={matching.id} name={matching.name} onBack={() => setMatching(null)} />;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{bankAccounts.length} bank account{bankAccounts.length === 1 ? "" : "s"}</div>
        <BankAccountFormDialog accounts={accounts} trigger={<Button size="sm" data-testid="button-new-bank-account"><Plus className="h-4 w-4 mr-1" /> Add bank account</Button>} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading bank accounts…</div>
      ) : bankAccounts.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No bank accounts yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead><TableHead>Bank</TableHead><TableHead>Account #</TableHead>
                <TableHead className="text-right">Opening balance</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bankAccounts.map((b) => (
                <TableRow key={b.id} data-testid={`row-bank-account-${b.id}`}>
                  <TableCell className="font-medium">{b.name}</TableCell>
                  <TableCell>{b.bankName || "—"}</TableCell>
                  <TableCell>{b.accountNumber || "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatKES(b.openingBalance)}</TableCell>
                  <TableCell><Badge variant={b.active ? "secondary" : "outline"}>{b.active ? "Active" : "Inactive"}</Badge></TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => setMatching(b)} data-testid={`button-match-${b.id}`}>Match statement</Button>
                      <BankAccountFormDialog account={b} accounts={accounts} trigger={<Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-bank-account-${b.id}`}><Pencil className="h-4 w-4" /></Button>} />
                      <AlertDialog>
                        <AlertDialogTrigger asChild><Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-bank-account-${b.id}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader><AlertDialogTitle>Delete {b.name}?</AlertDialogTitle><AlertDialogDescription>This removes the bank account record.</AlertDialogDescription></AlertDialogHeader>
                          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => deleteBankAccount.mutate(b.id)}>Delete</AlertDialogAction></AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Payment Vouchers =================
const voucherFormSchema = z.object({
  voucherDate: z.string().min(1),
  payeeName: z.string().min(1, "Payee is required"),
  amount: z.coerce.number().positive("Amount must be greater than zero"),
  paymentMethod: z.string().min(1),
  paymentReference: z.string().optional().nullable(),
  expenseAccountId: z.coerce.number().min(1, "Expense account is required"),
  bankAccountId: z.coerce.number().min(1, "Bank/cash account is required"),
  description: z.string().min(1, "Description is required"),
});

function VoucherFormDialog({ accounts, bankAccounts, trigger }: { accounts: ChartOfAccount[]; bankAccounts: BankAccount[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<z.input<typeof voucherFormSchema>, any, z.output<typeof voucherFormSchema>>({
    resolver: zodResolver(voucherFormSchema),
    defaultValues: { voucherDate: todayISO(), payeeName: "", amount: 0, paymentMethod: "cash", paymentReference: "", expenseAccountId: 0, bankAccountId: bankAccounts[0]?.id ?? 0, description: "" },
  });
  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof voucherFormSchema>) => apiRequest("POST", "/api/finance/payment-vouchers", values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/finance/payment-vouchers"] });
      toast({ title: "Draft saved", description: "Submit it for approval when it is ready." });
      setOpen(false); form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: errText(err), variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>New payment voucher</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="voucherDate" render={({ field }) => (
                <FormItem><FormLabel>Date<Req /></FormLabel><FormControl><Input type="date" {...field} data-testid="input-pv-date" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="payeeName" render={({ field }) => (
                <FormItem><FormLabel>Payee<Req /></FormLabel><FormControl><Input {...field} data-testid="input-pv-payee" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="amount" render={({ field }) => (
                <FormItem><FormLabel>Amount (KES)<Req /></FormLabel><FormControl><Input type="number" {...field} value={field.value as any} data-testid="input-pv-amount" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="paymentMethod" render={({ field }) => (
                <FormItem>
                  <FormLabel>Payment method<Req /></FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl><SelectTrigger data-testid="select-pv-method"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>{Object.entries(PAY_METHODS).map(([m, l]) => <SelectItem key={m} value={m}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <FormField control={form.control} name="paymentReference" render={({ field }) => (
              <FormItem><FormLabel>Payment reference (optional)</FormLabel><FormControl><Input {...field} value={field.value ?? ""} data-testid="input-pv-reference" /></FormControl><FormMessage /></FormItem>
            )} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="expenseAccountId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Expense / liability account (debit)<Req /></FormLabel>
                  <Select onValueChange={(v) => field.onChange(Number(v))} value={String(field.value)}>
                    <FormControl><SelectTrigger data-testid="select-pv-expense-account"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      {accounts.filter((a) => (a.type === "expense" || a.type === "liability") && !postingProblem(a, true)).sort((a, b) => a.code.localeCompare(b.code)).map((a) => (
                        <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="bankAccountId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Pay from (credit)<Req /></FormLabel>
                  <Select onValueChange={(v) => field.onChange(Number(v))} value={String(field.value)}>
                    <FormControl><SelectTrigger data-testid="select-pv-bank-account"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      {bankAccounts.filter((b) => b.active).map((b) => <SelectItem key={b.id} value={String(b.id)}>{b.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <FormField control={form.control} name="description" render={({ field }) => (
              <FormItem><FormLabel>Description<Req /></FormLabel><FormControl><Textarea {...field} data-testid="input-pv-description" /></FormControl><FormMessage /></FormItem>
            )} />
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-voucher">{mutation.isPending ? "Saving..." : "Create draft voucher"}</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

const voucherStatusVariant: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  draft: "outline", pending_review: "secondary", pending_approval: "secondary", approved: "default", posted: "secondary", rejected: "destructive", cancelled: "destructive",
};
const VOUCHER_STATUS: Record<string, string> = { draft: "Draft", pending_review: "Awaiting review", pending_approval: "Awaiting approval", approved: "Approved: to post", posted: "Posted", rejected: "Rejected", cancelled: "Cancelled" };

/** Posting asks for the day the money left and its reference, which are only known once it is paid. */
function PostVoucherDialog({ v, busy, onPost, onClose }: { v: PaymentVoucher; busy: boolean; onPost: (b: { voucherDate: string; paymentReference: string }) => void; onClose: () => void }) {
  const [f, setF] = useState({ voucherDate: v.voucherDate, paymentReference: v.paymentReference ?? "" });
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader><DialogTitle>Post {v.voucherNumber}</DialogTitle><DialogDescription>{v.payeeName}, {formatKES(v.amount)}. This records the payment in the accounts.</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="post-date">Date paid<Req /></Label><Input id="post-date" type="date" value={f.voucherDate} onChange={(e) => setF({ ...f, voucherDate: e.target.value })} data-testid="input-post-date" /></div>
          <div className="space-y-1.5"><Label htmlFor="post-ref">Payment reference</Label><Input id="post-ref" value={f.paymentReference} onChange={(e) => setF({ ...f, paymentReference: e.target.value })} data-testid="input-post-reference" /></div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0"><Button variant="outline" onClick={onClose}>Back</Button><Button disabled={busy || !f.voucherDate} onClick={() => onPost(f)} data-testid="button-confirm-post-voucher">{busy ? "Posting…" : "Post payment"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PaymentVouchersTab() {
  const { toast } = useToast();
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/finance/accounts"] });
  const { data: bankAccounts = [] } = useQuery<BankAccount[]>({ queryKey: ["/api/finance/bank-accounts"] });
  const { data: vouchers = [], isLoading } = useQuery<PaymentVoucher[]>({ queryKey: ["/api/finance/payment-vouchers"], refetchOnMount: "always" });
  const [posting, setPosting] = useState<PaymentVoucher | null>(null);
  const [rejecting, setRejecting] = useState<PaymentVoucher | null>(null);
  const [reason, setReason] = useState("");
  const act = useMutation({
    mutationFn: ({ v, step, body }: { v: PaymentVoucher; step: "submit" | "review" | "approve" | "reject" | "post" | "cancel"; body?: Record<string, unknown> }) => apiRequest("POST", `/api/finance/payment-vouchers/${v.id}/${step}`, body ?? {}),
    onSuccess: (_r, { v, step }) => { refreshPayables(); setPosting(null); setRejecting(null); setReason(""); toast({ title: `${v.voucherNumber} ${{ submit: "sent for approval", review: "reviewed", approve: "approved", reject: "rejected", post: "posted", cancel: "cancelled" }[step]}` }); },
    onError: (err: Error) => toast({ title: "Not done", description: errText(err), variant: "destructive" }),
  });
  const list = useLongList(vouchers, (v) => [v.voucherNumber, v.payeeName, v.description, v.paymentReference, VOUCHER_STATUS[v.status] ?? v.status]);
  const buttons = (v: PaymentVoucher) => (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {v.status === "draft" && <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ v, step: "submit" })} data-testid={`button-submit-voucher-${v.id}`}>Submit for approval</Button>}
      {v.status === "pending_review" && <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ v, step: "review" })} data-testid={`button-review-voucher-${v.id}`}>Mark reviewed</Button>}
      {v.status === "pending_approval" && <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ v, step: "approve" })} data-testid={`button-approve-voucher-${v.id}`}>Approve</Button>}
      {v.status.startsWith("pending") && <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => setRejecting(v)} data-testid={`button-reject-voucher-${v.id}`}>Reject</Button>}
      {v.status === "approved" && <Button size="sm" onClick={() => setPosting(v)} data-testid={`button-post-voucher-${v.id}`}><CheckCircle2 className="h-4 w-4 mr-1" />Post</Button>}
      {!["posted", "cancelled", "rejected"].includes(v.status) && <CancelEntryDialog label={`Cancel ${v.voucherNumber}?`} onConfirm={(reason) => act.mutate({ v, step: "cancel", body: { reason } })} />}
    </div>
  );
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{list.count("voucher")}</div>
        <ListSearch list={list} label="Search payment vouchers" />
        <VoucherFormDialog accounts={accounts} bankAccounts={bankAccounts} trigger={<Button size="sm" data-testid="button-new-voucher"><Plus className="h-4 w-4 mr-1" /> New payment voucher</Button>} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading payment vouchers…</div>
      ) : vouchers.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No payment vouchers yet.</div>
      ) : (
        <div data-long-list>
        <ul className="divide-y divide-border">
          {list.rows.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5" data-testid={`row-voucher-${v.id}`}>
              <div className="min-w-0 flex-1 basis-56">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium break-words">{v.payeeName}</span><Badge variant={voucherStatusVariant[v.status]}>{VOUCHER_STATUS[v.status] ?? v.status}</Badge></div>
                <p className="text-xs text-muted-foreground break-words">{v.voucherNumber} · {formatDate(v.voucherDate)} · {PAY_METHODS[v.paymentMethod] ?? v.paymentMethod}{v.paymentReference ? ` · ${v.paymentReference}` : ""}</p>
                <p className="text-xs text-muted-foreground break-words">{v.description}{v.cancelReason ? ` · ${v.cancelReason}` : ""}</p>
              </div>
              <span className="font-semibold tabular-nums">{formatKES(v.amount)}</span>
              <div className="ml-auto flex items-center gap-1">
                {VOUCHER_PRINTABLE.includes(v.status) && <Button size="icon" variant="ghost" title="Print voucher" aria-label={`Print ${v.voucherNumber}`} asChild><a href={`/api/finance/payment-vouchers/${v.id}/pdf`} target="_blank" rel="noopener noreferrer" data-testid={`button-print-voucher-${v.id}`}><Printer className="h-4 w-4" /></a></Button>}
                {!["posted", "cancelled", "rejected"].includes(v.status) && buttons(v)}
              </div>
            </li>
          ))}
        </ul>
        <ListEnd list={list} />
        </div>
      )}
      {posting && <PostVoucherDialog v={posting} busy={act.isPending} onClose={() => setPosting(null)} onPost={(body) => act.mutate({ v: posting, step: "post", body })} />}
      {rejecting && (
        <Dialog open onOpenChange={() => setRejecting(null)}>
          <DialogContent>
            <DialogHeader><DialogTitle>Reject {rejecting.voucherNumber}</DialogTitle><DialogDescription>{rejecting.requestedBy} will be told the reason.</DialogDescription></DialogHeader>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Reason" data-testid="input-voucher-reject-reason" />
            <DialogFooter className="gap-2 sm:gap-0"><Button variant="outline" onClick={() => setRejecting(null)}>Back</Button><Button variant="destructive" disabled={!reason.trim() || act.isPending} onClick={() => act.mutate({ v: rejecting, step: "reject", body: { reason } })} data-testid="button-confirm-reject-voucher">Reject</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

// ================= Pages =================
// Finance setup & reports (occasional): chart of accounts, periods, bank accounts, reports.
export default function Finance() {
  const [pageTab, setPageTab] = usePageTab("/finance", "accounts");
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/finance/accounts"] });
  const { data: banks = [] } = useQuery<BankAccount[]>({ queryKey: ["/api/finance/bank-accounts"] });
  const { data: pnl } = useQuery<any>({ queryKey: ["/api/finance/reports/profit-loss", "stat"], queryFn: () => fetch(`/api/finance/reports/profit-loss`, { credentials: "include" }).then((r) => r.json()) });

  return (
  <div className="p-4 sm:p-6 space-y-6 w-full">
      <PageHeader title="Finance setup & reports" description="Chart of accounts, accounting periods, bank accounts and financial reports." />

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard label="Chart of accounts" value={String(accounts.length)} icon={BookOpen} testId="stat-accounts-count" />
        <StatCard label="Bank & cash accounts" value={String(banks.length)} icon={Receipt} testId="stat-bank-accounts" />
        <StatCard label="Net profit (all-time)" value={pnl ? formatKES(pnl.netProfit) : "—"} icon={Wallet} accent="success" testId="stat-net-profit" />
      </div>

      <Tabs page value={pageTab} onValueChange={setPageTab}>
        <TabsList>
          <TabsTrigger value="accounts" data-testid="tab-accounts">Chart of Accounts</TabsTrigger>
          <TabsTrigger value="periods" data-testid="tab-periods">Accounting Periods</TabsTrigger>
          <TabsTrigger value="banking" data-testid="tab-banking">Bank Accounts</TabsTrigger>
          <TabsTrigger value="reports" data-testid="tab-reports">Reports</TabsTrigger>
        </TabsList>
        <TabsContent value="accounts" className="mt-4"><ChartOfAccountsTab /></TabsContent>
        <TabsContent value="periods" className="mt-4"><PeriodsTab /></TabsContent>
        <TabsContent value="banking" className="mt-4"><BankAccountsTab /></TabsContent>
        <TabsContent value="reports" className="mt-4"><ReportsTab /></TabsContent>
      </Tabs>
    </div>
  );
}

// Accounting (everyday work): receipts to post, payment vouchers, journal entries.
export function FinanceDaily() {
  const [pageTab, setPageTab] = usePageTab("/finance-daily", "receipts");
  const { data: vouchers = [] } = useQuery<PaymentVoucher[]>({ queryKey: ["/api/finance/payment-vouchers"] });
  const { data: waiting } = useQuery<{ count: number; total: number }>({ queryKey: [`/api/finance/receipt-posting/pending?from=${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }).slice(0, 8)}01`] });
  const draftVouchers = vouchers.filter((v) => !["posted", "cancelled", "rejected"].includes(v.status)).length;

  return (
  <div className="p-4 sm:p-6 space-y-6 w-full">
      <PageHeader title="Accounting" description="Post receipts into the right account, record supplier bills, raise and post payment vouchers, and record journal entries." />

      {pageTab !== "bills" && (
      <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:max-w-2xl">
        <StatCard label="Receipts to post (this month)" value={waiting ? String(waiting.count) : "—"} icon={Receipt} accent="warning" testId="stat-receipts-waiting" />
        <StatCard label="Pending vouchers" value={String(draftVouchers)} icon={Wallet} accent="warning" testId="stat-pending-vouchers" />
      </div>)}

      <Tabs page value={pageTab} onValueChange={setPageTab}>
        <TabsList>
          <TabsTrigger value="receipts" data-testid="tab-receipts-to-post">Receipts to post</TabsTrigger>
          <TabsTrigger value="bills" data-testid="tab-bills">Supplier bills</TabsTrigger>
          <TabsTrigger value="vouchers" data-testid="tab-vouchers">Payment Vouchers</TabsTrigger>
          <TabsTrigger value="journal" data-testid="tab-journal">Journal Entries</TabsTrigger>
        </TabsList>
        <TabsContent value="receipts" className="mt-4"><ReceiptsToPostTab /></TabsContent>
        <TabsContent value="bills" className="mt-4"><SupplierBillsTab /></TabsContent>
        <TabsContent value="vouchers" className="mt-4"><PaymentVouchersTab /></TabsContent>
        <TabsContent value="journal" className="mt-4"><JournalEntriesTab /></TabsContent>
      </Tabs>
    </div>
  );
}
