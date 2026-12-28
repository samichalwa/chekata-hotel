import { Req } from "@/components/required";
import { usePageTab } from "@/lib/page-tab";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Download, RotateCw, FileText, Mail, CheckCircle2, XCircle, MinusCircle } from "lucide-react";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CustomerInvoices } from "@/components/customer-invoices";
import { formatDate, formatKES, titleCase } from "@/lib/format";
import type { DocumentRecord } from "@shared/schema";
import { ListEnd, ListSearch, useLongList } from "@/components/long-list";

const statusConfig: Record<string, { variant: "default" | "secondary" | "outline" | "destructive"; icon: any; label: string }> = {
  sent: { variant: "default", icon: CheckCircle2, label: "Sent" },
  failed: { variant: "destructive", icon: XCircle, label: "Failed" },
  skipped: { variant: "outline", icon: MinusCircle, label: "Skipped" },
};

const categoryLabel: Record<string, string> = {
  accommodation: "Accommodation",
  facility: "Conference / Movie room",
  bar: "Bar",
  restaurant: "Restaurant",
  movie: "Movie Room (Seat)",
  water: "Water Sales",
  water_bill: "Metered water",
  wifi: "Wi-Fi hotspot",
  shop: "Hotel shop",
  water_deposit: "Water deposit",
  guest_deposit: "Deposit held",
  tenancy: "Shop rent",
  pos_bill: "Bar & Restaurant bill",
  group_bill: "Group booking",
  company_bill: "Company account",
  group_extra: "Group booking",
};

function formatDateTime(ts: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("en-KE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function ResendDialog({ doc, trigger }: { doc: Pick<DocumentRecord, "id" | "docType" | "recipientEmail">; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(doc.recipientEmail ?? "");
  const { toast } = useToast();

  const resend = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/documents/${doc.id}/resend`, email ? { email } : {});
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      const status = data?.status;
      if (status === "sent") toast({ title: "Resent", description: "The document was emailed successfully." });
      else if (status === "failed") toast({ title: "Email not sent", description: data?.errorMessage ?? "Check your Settings.", variant: "destructive" });
      else toast({ title: "No email on file", description: "Add an email address to send this document." });
      setOpen(false);
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div onClick={() => setOpen(true)}>{trigger}</div>
      <DialogContent>
        <DialogHeader><DialogTitle>Resend {titleCase(doc.docType).toLowerCase()}</DialogTitle></DialogHeader>
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground">Recipient email<Req /></label>
          <Input type="email" placeholder="guest@example.com" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="input-resend-email" />
        </div>
        <DialogFooter>
          <Button onClick={() => resend.mutate()} disabled={!email || resend.isPending} data-testid="button-confirm-resend">
            {resend.isPending ? "Sending..." : "Resend"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type LogRow = DocumentRecord & { paidInvoice: boolean };

function DocActions({ doc }: { doc: LogRow }) {
  return (
    <div className="flex shrink-0 justify-end gap-1">
      <Button size="icon" variant="ghost" className="h-7 w-7" title="Download PDF" data-testid={`button-download-document-${doc.id}`} asChild>
        <a href={`/api/documents/${doc.id}/pdf`} target="_blank" rel="noopener noreferrer"><Download className="h-4 w-4" /></a>
      </Button>
      {/* A paid invoice is never sent again; the gap keeps the download buttons in line. */}
      {doc.paidInvoice ? <span className="w-7" /> : <ResendDialog doc={doc} trigger={
        <Button size="icon" variant="ghost" className="h-7 w-7" title="Resend" data-testid={`button-resend-document-${doc.id}`}><RotateCw className="h-4 w-4" /></Button>
      } />}
    </div>
  );
}

function DocumentLog() {
  const { data: documents = [], isLoading } = useQuery<LogRow[]>({ queryKey: ["/api/documents"] });

  const sorted = [...documents].sort((a, b) => b.createdAt - a.createdAt);
  const list = useLongList(sorted, (d) => [d.recipientName, d.recipientEmail, titleCase(d.docType), categoryLabel[d.category] ?? titleCase(d.category), statusConfig[d.status]?.label]);
  const sentCount = documents.filter((d) => d.status === "sent").length;
  const failedCount = documents.filter((d) => d.status === "failed").length;
  const skippedCount = documents.filter((d) => d.status === "skipped").length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total documents" value={String(documents.length)} icon={FileText} testId="stat-documents-total" />
        <StatCard label="Emailed" value={String(sentCount)} icon={Mail} accent="success" testId="stat-documents-sent" />
        <StatCard label="Failed" value={String(failedCount)} icon={XCircle} accent="warning" testId="stat-documents-failed" />
        <StatCard label="Skipped" value={String(skippedCount)} icon={MinusCircle} accent="muted" testId="stat-documents-skipped" />
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-card-border">
          <h2 className="text-lg font-semibold">Document log</h2>
          <ListSearch list={list} label="Search documents" className="sm:mr-0" />
        </div>
        {isLoading ? (
          <div className="p-6 text-sm text-muted-foreground">Loading documents…</div>
        ) : sorted.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">No invoices or receipts yet. They'll appear here as bookings and orders are created and paid.</div>
        ) : (
          <div data-long-list>
          {/* Phones and tablets: two lines per document */}
          <div className="xl:hidden divide-y divide-card-border">
            {list.rows.map((doc) => {
              const cfg = statusConfig[doc.status] ?? statusConfig.skipped;
              return (
                <div key={doc.id} className="flex items-center gap-2 px-3 py-1.5" data-testid={`card-document-${doc.id}`}>
                  <div className="min-w-0 flex-1">
                    <div className="flex justify-between gap-2 text-sm"><span className="truncate font-medium">{doc.recipientName || "—"}</span><span className="shrink-0 tabular-nums">{formatKES(doc.amount)}</span></div>
                    <div className="truncate text-xs text-muted-foreground"><span className={doc.status === "failed" ? "text-destructive" : ""}>{cfg.label}</span> · {titleCase(doc.docType)} · {categoryLabel[doc.category] ?? titleCase(doc.category)} · {formatDate(new Date(doc.createdAt + 3 * 3600_000).toISOString().slice(0, 10))}</div>
                  </div>
                  <DocActions doc={doc} />
                </div>
              );
            })}
          </div>
          <div className="hidden xl:block overflow-x-auto">
            <Table className="[&_th]:h-8 [&_th]:px-2 [&_td]:px-2 [&_td]:py-0.5 [&_td]:whitespace-nowrap [&_:is(th,td):first-child]:pl-4 [&_:is(th,td):last-child]:pr-4">
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.rows.map((doc) => {
                  const cfg = statusConfig[doc.status] ?? statusConfig.skipped;
                  const Icon = cfg.icon;
                  return (
                    <TableRow key={doc.id} data-testid={`row-document-${doc.id}`}>
                      <TableCell>{formatDateTime(doc.createdAt)}</TableCell>
                      <TableCell className="font-medium">{titleCase(doc.docType)}</TableCell>
                      <TableCell>{categoryLabel[doc.category] ?? titleCase(doc.category)}</TableCell>
                      <TableCell className="w-full max-w-0">
                        <div className="min-w-[10rem] truncate" title={[doc.recipientName, doc.recipientEmail].filter(Boolean).join(" · ")}>
                          {doc.recipientName || "—"}
                          {doc.recipientEmail && <span className="ml-2 text-xs text-muted-foreground">{doc.recipientEmail}</span>}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{formatKES(doc.amount)}</TableCell>
                      <TableCell>
                        <Badge variant={cfg.variant} className="gap-1">
                          <Icon className="h-3 w-3" /> {cfg.label}
                        </Badge>
                        {doc.status === "failed" && doc.errorMessage && (
                          <span className="ml-2 inline-block max-w-[130px] truncate align-middle text-xs text-destructive" title={doc.errorMessage}>{doc.errorMessage}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <DocActions doc={doc} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <ListEnd list={list} />
          </div>
        )}
      </Card>
    </div>
  );
}

export default function Documents() {
  const [pageTab, setPageTab] = usePageTab("/documents", "invoices");
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Invoices & Receipts" description="All customer invoices with what is paid and still owed, and a log of every document sent." />
      <Tabs page value={pageTab} onValueChange={setPageTab}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="invoices" data-testid="tab-customer-invoices">Customer invoices</TabsTrigger>
          <TabsTrigger value="log" data-testid="tab-document-log">Receipts & sent log</TabsTrigger>
        </TabsList>
        <TabsContent value="invoices" className="pt-3">
          <CustomerInvoices renderEmail={(inv, trigger) => <ResendDialog doc={{ id: inv.documentId!, docType: "invoice", recipientEmail: inv.email }} trigger={trigger} />} />
        </TabsContent>
        <TabsContent value="log" className="pt-3"><DocumentLog /></TabsContent>
      </Tabs>
    </div>
  );
}
