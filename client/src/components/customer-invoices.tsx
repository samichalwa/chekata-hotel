import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, FileText, Mail, Wallet, X } from "lucide-react";
import { StatCard } from "@/components/stat-card";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { formatDate } from "@/lib/format";
import { filterInvoices, invoiceTotals, INVOICE_STATUSES, INVOICE_TYPES, type CustomerInvoice, type InvoiceFilter } from "@shared/customer-invoices";
import { useLongList } from "@/components/long-list";

const num = (v: number) => v.toLocaleString("en-KE", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
const kes = (v: number) => `KES ${num(v)}`;
const badge: Record<string, "default" | "secondary" | "outline" | "destructive"> = { overdue: "destructive", unpaid: "secondary", part_paid: "secondary", paid: "default" };
const EMPTY: InvoiceFilter = { q: "", customer: "", type: "", status: "", from: "", to: "" };

/** Every customer invoice in one list, with its live balance. `renderEmail` supplies the shared "Resend" dialog. */
export function CustomerInvoices({ renderEmail }: { renderEmail: (inv: CustomerInvoice, trigger: React.ReactNode) => React.ReactNode }) {
  const { data = [], isLoading, isError, error, refetch } = useQuery<CustomerInvoice[]>({ queryKey: ["/api/customer-invoices"], refetchOnMount: "always" });
  const [f, setF] = useState<InvoiceFilter>(EMPTY);
  const set = (p: Partial<InvoiceFilter>) => setF((x) => ({ ...x, ...p }));
  const rows = useMemo(() => filterInvoices(data, f), [data, f]);
  const t = invoiceTotals(rows);
  const customers = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of data) if (!m.has(r.customer.toLowerCase())) m.set(r.customer.toLowerCase(), r.customer);
    return Array.from(m.values()).sort((a, b) => a.localeCompare(b));
  }, [data]);
  const types = (Object.keys(INVOICE_TYPES) as (keyof typeof INVOICE_TYPES)[]).filter((k) => data.some((r) => r.type === k));
  const filtered = Object.values(f).some(Boolean);
  const excel = `/api/customer-invoices/excel?${new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][])}`;
  const pick = (v: string) => (v === "all" ? "" : v);

  const list = useLongList(rows);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Invoiced" value={kes(t.total)} hint={`${t.count} invoice${t.count === 1 ? "" : "s"}${t.cancelled ? `, ${t.cancelled} cancelled not counted` : ""}`} icon={FileText} testId="stat-invoices-total" />
        <StatCard label="Paid" value={kes(t.paid)} hint={t.credited > 0 ? `Credited or closed unpaid: ${kes(t.credited)}` : undefined} icon={CheckCircle2} accent="success" testId="stat-invoices-paid" />
        <StatCard label="Still owed" value={kes(t.balance)} icon={Wallet} accent="warning" testId="stat-invoices-balance" />
        <StatCard label="Overdue" value={kes(t.overdue)} hint={`${t.overdueCount} invoice${t.overdueCount === 1 ? "" : "s"}`} icon={AlertTriangle} accent="warning" testId="stat-invoices-overdue" />
      </div>

      <Card>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 p-4 border-b border-card-border">
          <div className="space-y-1.5 col-span-2 md:col-span-1"><Label htmlFor="inv-q">Search</Label>
            <Input id="inv-q" placeholder="Name or number" value={f.q} onChange={(e) => set({ q: e.target.value })} data-testid="input-invoice-search" /></div>
          <div className="space-y-1.5 min-w-0 col-span-2 md:col-span-1"><Label>Customer</Label>
            <Select value={f.customer || "all"} onValueChange={(v) => set({ customer: pick(v) })}><SelectTrigger data-testid="select-invoice-customer"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All customers</SelectItem>{customers.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5 min-w-0"><Label>Type</Label>
            <Select value={f.type || "all"} onValueChange={(v) => set({ type: pick(v) })}><SelectTrigger data-testid="select-invoice-type"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All types</SelectItem>{types.map((k) => <SelectItem key={k} value={k}>{INVOICE_TYPES[k]}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5 min-w-0"><Label>Status</Label>
            <Select value={f.status || "all"} onValueChange={(v) => set({ status: pick(v) })}><SelectTrigger data-testid="select-invoice-status"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All</SelectItem><SelectItem value="owing">Still owed</SelectItem>{Object.entries(INVOICE_STATUSES).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1.5 min-w-0"><Label htmlFor="inv-from">From</Label><Input id="inv-from" type="date" value={f.from} max={f.to || undefined} onChange={(e) => set({ from: e.target.value })} data-testid="input-invoice-from" /></div>
          <div className="space-y-1.5 min-w-0"><Label htmlFor="inv-to">To</Label><Input id="inv-to" type="date" value={f.to} min={f.from || undefined} onChange={(e) => set({ to: e.target.value })} data-testid="input-invoice-to" /></div>
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground" data-testid="text-invoice-count">{isLoading ? "" : `${rows.length} of ${data.length} invoices`}</span>
            <div className="flex gap-2">
              {filtered && <Button variant="ghost" size="sm" onClick={() => setF(EMPTY)} data-testid="button-clear-invoice-filters"><X className="h-4 w-4 mr-1" />Clear filters</Button>}
              <Button variant="outline" size="sm" asChild><a href={excel} data-testid="button-invoices-excel"><FileSpreadsheet className="h-4 w-4 mr-1" />Excel</a></Button>
            </div>
          </div>
        </div>

        {isLoading ? <div className="p-6 text-sm text-muted-foreground">Loading invoices…</div>
          : isError ? <div className="p-6 text-sm text-destructive">Couldn't load the invoices. {(error as Error)?.message} <Button variant="outline" size="sm" className="ml-2" onClick={() => refetch()}>Try again</Button></div>
          : rows.length === 0 ? <div className="p-8 text-center text-sm text-muted-foreground">{filtered ? "No invoices match these filters." : "No customer invoices yet."}</div>
          : (
            <>
              {/* Phones: one block per invoice */}
              <div className="xl:hidden divide-y divide-card-border">
                {list.rows.map((r) => (
                  <div key={r.key} className={`px-3 py-2 space-y-0.5 ${r.status === "cancelled" ? "text-muted-foreground" : ""}`} data-testid={`card-invoice-${r.key}`}>
                    <div className="flex items-start justify-between gap-2"><span className="font-medium min-w-0 break-words">{r.customer}</span><StatusBadge r={r} /></div>
                    <div className="text-xs text-muted-foreground">{r.number} · {INVOICE_TYPES[r.type]} · {r.details} · {formatDate(r.date)}{r.dueDate ? `, due ${formatDate(r.dueDate)}` : ""}</div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs tabular-nums">Total {num(r.total)} · Paid {num(r.paid)} · <span className="font-semibold">Balance {num(r.balance)}</span></div>
                      <Actions r={r} renderEmail={renderEmail} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden xl:block overflow-x-auto">
                <Table className="[&_th]:px-2 [&_td]:px-2 [&_:is(th,td):first-child]:pl-4 [&_:is(th,td):last-child]:pr-4 [&_th]:h-8 [&_td]:py-0.5 [&_td]:whitespace-nowrap">
                  <TableHeader><TableRow>
                    <TableHead>Date</TableHead><TableHead>Due</TableHead><TableHead>Invoice no.</TableHead><TableHead>Customer</TableHead><TableHead>For</TableHead>
                    <TableHead className="text-right">Total</TableHead><TableHead className="text-right">Paid</TableHead><TableHead className="text-right">Balance</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Invoice</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {list.rows.map((r) => (
                      <TableRow key={r.key} className={r.status === "cancelled" ? "text-muted-foreground" : ""} data-testid={`row-invoice-${r.key}`}>
                        <TableCell className="whitespace-nowrap">{formatDate(r.date)}</TableCell>
                        <TableCell>{r.dueDate ? formatDate(r.dueDate) : "—"}</TableCell>
                        <TableCell className="font-medium whitespace-nowrap">{r.number}</TableCell>
                        <TableCell className="w-[38%] max-w-0"><button type="button" className="block w-full truncate text-left hover:underline" title={[r.customer, r.phone].filter(Boolean).join(" · ")} onClick={() => set({ customer: r.customer })}>{r.customer}{r.phone && <span className="ml-2 text-xs text-muted-foreground">{r.phone}</span>}</button></TableCell>
                        <TableCell className="w-[62%] max-w-0"><div className="truncate" title={`${INVOICE_TYPES[r.type]} · ${r.details}`}>{INVOICE_TYPES[r.type]}<span className="ml-2 text-xs text-muted-foreground">{r.details}</span></div></TableCell>
                        <TableCell className="text-right tabular-nums">{num(r.total)}</TableCell>
                        <TableCell className="text-right tabular-nums">{num(r.paid)}{r.credited > 0 && <span className="ml-1 text-xs text-muted-foreground">+{num(r.credited)} credited</span>}</TableCell>
                        <TableCell className="text-right tabular-nums font-semibold">{num(r.balance)}</TableCell>
                        <TableCell><StatusBadge r={r} /></TableCell>
                        <TableCell><Actions r={r} renderEmail={renderEmail} /></TableCell>
                      </TableRow>
                    ))}
                    <TableRow className="font-semibold" data-testid="row-invoice-totals">
                      <TableCell colSpan={5}>Total{t.cancelled ? " (excluding cancelled)" : ""}, KES</TableCell>
                      <TableCell className="text-right tabular-nums">{num(t.total)}</TableCell><TableCell className="text-right tabular-nums">{num(t.paid)}</TableCell><TableCell className="text-right tabular-nums">{num(t.balance)}</TableCell><TableCell colSpan={2} />
                    </TableRow>
                  </TableBody>
                </Table>
              </div>
            </>
          )}
      </Card>
    </div>
  );
}

function StatusBadge({ r }: { r: CustomerInvoice }) {
  return <Badge variant={badge[r.status] ?? "outline"} className="whitespace-nowrap shrink-0">{INVOICE_STATUSES[r.status]}</Badge>;
}
function Actions({ r, renderEmail }: { r: CustomerInvoice; renderEmail: (inv: CustomerInvoice, trigger: React.ReactNode) => React.ReactNode }) {
  if (!r.documentId) return <div className="text-right text-xs text-muted-foreground">No PDF</div>;
  return (
    <div className="flex justify-end gap-1">
      <Button size="icon" variant="ghost" className="h-7 w-7" title="View invoice" aria-label={`View invoice ${r.number}`} asChild><a href={`/api/documents/${r.documentId}/pdf`} target="_blank" rel="noopener noreferrer" data-testid={`button-view-invoice-${r.key}`}><FileText className="h-4 w-4" /></a></Button>
      {!r.canEmail || r.status === "cancelled" || r.status === "paid" ? <span className="w-7" /> : renderEmail(r, <Button size="icon" variant="ghost" className="h-7 w-7" title="Email this invoice" aria-label={`Email invoice ${r.number}`} data-testid={`button-email-invoice-${r.key}`}><Mail className="h-4 w-4" /></Button>)}
    </div>
  );
}
