import { Req, StillNeeded } from "@/components/required";
import { usePageTab } from "@/lib/page-tab";
import { Fragment, useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, ShoppingCart, Truck, FileText, Printer, PackageCheck, Ban, CheckCircle2, Send } from "lucide-react";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, may } from "@/hooks/use-auth";
import { formatKES } from "@/lib/format";
import { StatusBadge, SupplierCardDialog, SupplierFormDialog, useSupplierOptions } from "@/components/supplier-card";
import { ReplacementNote, ReceiptStatus, ReturnDialog, ReturnsList } from "@/components/supplier-returns";
import { PO_PRINTABLE } from "@shared/stamp";
import { PO_AWAITING, PO_CANCELLABLE, dateChanges, openChange, poHeld, poLabel, prChanges, LINE_CODE, LINE_TYPE, lineType, typeCode, typeText, type LineType, type OrderExtra } from "@shared/orders";
import { lateText, loanDate } from "@shared/loans";
import { supplierStatus, supplies } from "@shared/supplier-card";
import type {
  Supplier, InventoryItem, Store, ChartOfAccount,
  PurchaseRequisition, PurchaseRequisitionLine,
  PurchaseOrder, PurchaseOrderLine,
  GoodsReceipt, GoodsReceiptLine,
} from "@shared/schema";
import { PriceRulesButton, PriceTable, SupplierPricesButton, usePrices } from "@/components/supplier-prices";
import { ListSearch, nothingFound, useLongList } from "@/components/long-list";

function extractErrorMessage(raw: string): string {
  const match = raw.match(/^\d+:\s*([\s\S]*)$/);
  const body = match ? match[1] : raw;
  try {
    const parsed = JSON.parse(body);
    if (parsed?.error) return parsed.error;
  } catch {
    // not JSON, fall through
  }
  return body;
}

const prStatusVariant: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  draft: "outline", pending_review: "outline", pending_approval: "default", approved: "secondary", rejected: "destructive", cancelled: "destructive",
};
const poStatusVariant: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  draft: "outline", pending_review: "outline", pending_approval: "default", approved: "secondary", rejected: "destructive", partially_received: "default", received: "secondary", completed: "outline", cancelled: "destructive",
};
type Order = PurchaseOrder & OrderExtra;
type Receipt = GoodsReceipt & { poNumber: string; supplierName: string; reversedBy: string | null; reversedAt: number | null; reason: string | null };

function titleCase(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

// ================= Suppliers =================
function SuppliersTab({ canDelete }: { canDelete: boolean }) {
  const { toast } = useToast();
  const { data: suppliers = [], isLoading } = useQuery<Supplier[]>({ queryKey: ["/api/purchasing/suppliers"] });
  const { data: options } = useSupplierOptions();
  const [cardId, setCardId] = useState<number | null>(null);
  const [text, setText] = useState("");
  const category = (v: string | null) => options?.categories.find((x) => x.code === v)?.label ?? v ?? "—";
  const asked = text.trim().toLowerCase();
  const shown = [...suppliers].sort((a, b) => a.name.localeCompare(b.name)).filter((s) => !asked || [s.code, s.name, s.contactPerson, s.phone, s.kraPin, supplierStatus(s.status), s.category && category(s.category)].join(" ").toLowerCase().includes(asked));
  const deleteSupplier = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/purchasing/suppliers/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/suppliers"] }); toast({ title: "Supplier deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete supplier", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="shrink-0 text-sm text-muted-foreground">{suppliers.length} supplier{suppliers.length === 1 ? "" : "s"}</div>
          {suppliers.length > 8 && <Input type="search" className="h-9 min-w-0 max-w-xs" placeholder="Search" aria-label="Search suppliers" value={text} onChange={(e) => setText(e.target.value)} data-testid="input-search-suppliers" />}
        </div>
        <SupplierFormDialog trigger={<Button size="sm" data-testid="button-new-supplier"><Plus className="h-4 w-4 mr-1" /> Add supplier</Button>} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading suppliers…</div>
      ) : shown.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">{suppliers.length ? "Nothing found." : "No suppliers yet. Add the first one."}</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead><TableHead>Contact</TableHead><TableHead>Phone</TableHead>
                <TableHead>Terms</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((s) => (
                <TableRow key={s.id} data-testid={`row-supplier-${s.id}`}>
                  <TableCell className="whitespace-nowrap font-mono">{s.code}</TableCell>
                  <TableCell className="font-medium"><button type="button" className="text-left text-primary underline-offset-4 hover:underline" onClick={() => setCardId(s.id)} data-testid={`button-supplier-card-${s.id}`}>{s.name}</button></TableCell>
                  <TableCell>{category(s.category)}</TableCell>
                  <TableCell>{s.contactPerson || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{s.phone || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{s.paymentTerms || "—"}</TableCell>
                  <TableCell><StatusBadge status={s.status} /></TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => setCardId(s.id)} data-testid={`button-open-supplier-${s.id}`}>Card</Button>
                      <SupplierFormDialog supplierId={s.id} trigger={<Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-supplier-${s.id}`}><Pencil className="h-4 w-4" /></Button>} />
                      {canDelete ? (
                        <AlertDialog>
                          <AlertDialogTrigger asChild><Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-supplier-${s.id}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader><AlertDialogTitle>Delete {s.name}?</AlertDialogTitle><AlertDialogDescription>This removes the supplier record.</AlertDialogDescription></AlertDialogHeader>
                            <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => deleteSupplier.mutate(s.id)}>Delete</AlertDialogAction></AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <SupplierCardDialog supplierId={cardId} onClose={() => setCardId(null)} canEdit />
    </Card>
  );
}

// ================= Reason dialog (reject/cancel) =================
function ReasonDialog({ trigger, title, label, note, onConfirm, confirmLabel = "Confirm", variant = "destructive" }: { trigger: React.ReactNode; title: string; label: string; note?: string; onConfirm: (reason: string) => void; confirmLabel?: string; variant?: "destructive" | "default" }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>{title}</DialogTitle>{note && <DialogDescription>{note}</DialogDescription>}</DialogHeader>
        <div className="space-y-2">
          <label className="text-sm font-medium">{label}<Req /></label>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-reason" />
        </div>
        <DialogFooter>
          <Button variant={variant} disabled={!reason.trim()} onClick={() => { onConfirm(reason); setOpen(false); setReason(""); }} data-testid="button-confirm-reason">
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ================= Purchase Requisitions =================
type PrLineForm = { type: LineType; accountId: string; itemId: string; description: string; quantity: string; unitOfMeasure: string; estimatedUnitCost: string; notes: string };

const blankLine = (type: LineType = "stock"): PrLineForm => ({ type, accountId: "", itemId: "", description: "", quantity: "", unitOfMeasure: "", estimatedUnitCost: "", notes: "" });
/** S or D, with the full words for anyone who hovers or listens. */
const TypeCode = ({ type }: { type: string }) => <span className="whitespace-nowrap font-medium" title={typeText(type)} aria-label={typeText(type)}>{typeCode(type)}</span>;
const TYPE_KEY = "S = stock, D = direct expense";

/** What a change to an approved requisition altered, for whoever approves it. */
export const changeNote = (raw?: string | null) => { const c = openChange(raw); return c ? `Changed after approval by ${c.by}: ${c.reason}. ${c.what.join("; ")}` : undefined; };

/** New requisition, or the same form on an existing one: a draft is edited, an approved one is changed and goes back for approval. */
function NewPrDialog({ items, pr, trigger }: { items: InventoryItem[]; pr?: PurchaseRequisition; trigger?: React.ReactNode }) {
  const change = pr?.status === "approved";
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [department, setDepartment] = useState("");
  const [purpose, setPurpose] = useState("");
  const [lines, setLines] = useState<PrLineForm[]>([blankLine()]);
  const offered = useOrderAccounts(open);
  const { toast } = useToast();
  const saved = useQuery<PurchaseRequisitionLine[]>({ queryKey: [`/api/purchasing/requisitions/${pr?.id}/lines`], enabled: open && !!pr, staleTime: 0 });
  useEffect(() => {
    if (!open || !pr || !saved.data || saved.isFetching) return;
    setDepartment(pr.department ?? ""); setPurpose(pr.purpose); setReason("");
    setLines(saved.data.map((l) => ({ type: lineType(l.type), accountId: l.accountId ? String(l.accountId) : "", itemId: l.itemId ? String(l.itemId) : "", description: l.description, quantity: String(l.quantity), unitOfMeasure: l.unitOfMeasure ?? "", estimatedUnitCost: String(l.estimatedUnitCost), notes: l.notes ?? "" })));
  }, [open, saved.data, saved.isFetching]);

  const updateLine = (idx: number, patch: Partial<PrLineForm>) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const mutation = useMutation({
    mutationFn: async () => apiRequest(pr && !change ? "PATCH" : "POST", `/api/purchasing/requisitions${pr ? `/${pr.id}${change ? "/change" : ""}` : ""}`, {
      ...(change ? { reason } : {}),
      department: department || (pr ? null : undefined),
      purpose,
      lines: lines.filter((l) => l.description).map((l) => ({
        type: l.type,
        itemId: l.type === "stock" && l.itemId ? Number(l.itemId) : undefined,
        accountId: l.type === "direct" && l.accountId ? Number(l.accountId) : undefined,
        description: l.description,
        quantity: Number(l.quantity) || 0,
        unitOfMeasure: l.unitOfMeasure || undefined,
        estimatedUnitCost: Number(l.estimatedUnitCost) || 0,
        notes: l.notes || undefined,
      })),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/requisitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] });
      if (pr) queryClient.invalidateQueries({ queryKey: [`/api/purchasing/requisitions/${pr.id}/lines`] });
      toast(change ? { title: `${pr.prNumber} sent for approval again`, description: "Its order is on hold until then." } : { title: pr ? `${pr.prNumber} saved` : "Purchase requisition created as draft" });
      setOpen(false);
      if (pr) return;
      setDepartment(""); setPurpose("");
      setLines([blankLine()]);
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger ?? <Button size="sm" data-testid="button-new-pr"><Plus className="h-4 w-4 mr-1" /> New requisition</Button>}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-3xl">
        <DialogHeader><DialogTitle>{pr ? `${change ? "Change" : "Edit"} ${pr.prNumber}` : "New purchase requisition"}</DialogTitle>{change && <DialogDescription>It needs approval again. Its order is on hold until then.</DialogDescription>}</DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
            <div>
              <label className="text-sm font-medium">Department (optional)</label>
              <Input value={department} onChange={(e) => setDepartment(e.target.value)} data-testid="input-pr-department" />
            </div>
            <div>
              <label className="text-sm font-medium">Purpose<Req /></label>
              <Input value={purpose} onChange={(e) => setPurpose(e.target.value)} data-testid="input-pr-purpose" />
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">{TYPE_KEY}</p>
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-[5rem_0.7fr_1.3fr_auto] sm:grid-cols-[4rem_2fr_1.5fr_0.8fr_0.8fr_1fr_auto] gap-2 items-start">
                <Select value={line.type} onValueChange={(v) => updateLine(idx, { type: lineType(v) })}>
                  <SelectTrigger className="px-2 sm:px-3" aria-label="Type" title={LINE_TYPE[line.type]} data-testid={`select-pr-line-type-${idx}`}><SelectValue>{LINE_CODE[line.type]}</SelectValue></SelectTrigger>
                  <SelectContent><SelectItem value="stock">S: Stock</SelectItem><SelectItem value="direct">D: Direct expense</SelectItem></SelectContent>
                </Select>
                {line.type === "direct" ? <Select value={line.accountId} onValueChange={(v) => updateLine(idx, { accountId: v })}>
                  <SelectTrigger className="col-span-3 min-w-0 sm:col-span-1 [&>span]:text-left" aria-label="GL expense account" data-testid={`select-pr-line-account-${idx}`}><SelectValue placeholder="GL expense account *" /></SelectTrigger>
                  <SelectContent>{offered.expense.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
                </Select> : <Select value={line.itemId} onValueChange={(v) => updateLine(idx, { itemId: v })}>
                  <SelectTrigger className="col-span-3 min-w-0 sm:col-span-1 [&>span]:text-left" aria-label="Item" data-testid={`select-pr-line-item-${idx}`}><SelectValue placeholder="Choose the item" /></SelectTrigger>
                  <SelectContent>
                    {items.map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.code} — {i.name}</SelectItem>)}
                  </SelectContent>
                </Select>}
                <Input aria-label="Description (required)" placeholder="Description *" value={line.description} onChange={(e) => updateLine(idx, { description: e.target.value })} className="col-span-full sm:col-span-1" data-testid={`input-pr-line-desc-${idx}`} />
                <Input type="number" className="px-2 sm:px-3" aria-label="Quantity (required)" placeholder="Qty *" value={line.quantity} onChange={(e) => updateLine(idx, { quantity: e.target.value })} data-testid={`input-pr-line-qty-${idx}`} />
                <Input placeholder="Unit" value={line.unitOfMeasure} onChange={(e) => updateLine(idx, { unitOfMeasure: e.target.value })} data-testid={`input-pr-line-unit-${idx}`} />
                <Input type="number" className="px-2 sm:px-3" placeholder="Est. unit cost" value={line.estimatedUnitCost} onChange={(e) => updateLine(idx, { estimatedUnitCost: e.target.value })} data-testid={`input-pr-line-cost-${idx}`} />
                <Button variant="ghost" size="icon" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} disabled={lines.length <= 1} title="Remove line" data-testid={`button-remove-pr-line-${idx}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines((prev) => [...prev, blankLine(prev[prev.length - 1]?.type)])} data-testid="button-add-pr-line">
              <Plus className="h-4 w-4 mr-1" /> Add line
            </Button>
          </div>
          {change && <div><label className="text-sm font-medium">Reason for the change<Req /></label><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} data-testid="input-pr-change-reason" /></div>}
        </div>
        <DialogFooter className="gap-2">
          <StillNeeded fields={[!purpose.trim() && "Purpose", lines.every((l) => !l.description) && "Description", change && !reason.trim() && "Reason for the change"]} />
          <Button onClick={() => mutation.mutate()} disabled={!purpose.trim() || (change && !reason.trim()) || (!!pr && saved.isFetching) || lines.every((l) => !l.description) || mutation.isPending} data-testid="button-save-pr">
            {mutation.isPending ? "Saving..." : change ? "Send for approval" : pr ? "Save" : "Create draft requisition"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The accounts an order may use. The one supplier account is chosen already, so staff only change it if the hotel has more. */
function useOrderAccounts(open: boolean, payable = "", setPayable?: (v: string) => void) {
  const { data } = useQuery<{ expense: ChartOfAccount[]; payable: ChartOfAccount[] }>({ queryKey: ["/api/purchasing/order-accounts"], enabled: open, staleTime: 0 });
  useEffect(() => { if (open && !payable && data?.payable.length) setPayable?.(String(data.payable[0].id)); }, [open, payable, data]);
  return { expense: [...(data?.expense ?? [])].sort((a, b) => a.code.localeCompare(b.code)), payable: data?.payable ?? [] };
}
/** Choosing a supplier fills in its usual payable account, if it is still offered. */
const usualPayable = (s: Supplier | undefined, offered: { payable: ChartOfAccount[] }, setPayable: (v: string) => void) => {
  if (offered.payable.length) setPayable(String((offered.payable.find((a) => a.id === s?.payableAccountId) ?? offered.payable[0]).id));
};
/** Today at the hotel, or a number of days from now. */
const hotelDay = (days = 0) => new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
function LeadTime({ supplier }: { supplier?: Supplier }) {
  if (supplier?.leadDays == null) return null;
  return <p className="mt-1 text-xs text-muted-foreground" data-testid="text-lead-time">{supplier.name} usually delivers in {supplier.leadDays} day{supplier.leadDays === 1 ? "" : "s"}.</p>;
}
export function ApprovePrDialog({ pr, suppliers, accounts, trigger, onApproved }: { pr: Pick<PurchaseRequisition, "id" | "prNumber" | "type">; suppliers: Supplier[]; accounts: ChartOfAccount[]; trigger: React.ReactNode; onApproved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState<string>("");
  const [payableAccountId, setPayableAccountId] = useState<string>("");
  const [chosen, setChosen] = useState<Record<number, string>>({});
  const [expectedDate, setExpectedDate] = useState("");
  const offered = useOrderAccounts(open, payableAccountId, setPayableAccountId);
  const { toast } = useToast();
  const { data: lines = [], isSuccess: ready } = useQuery<PurchaseRequisitionLine[]>({ queryKey: [`/api/purchasing/requisitions/${pr.id}/lines`], enabled: open, staleTime: 0 });
  const direct = lines.filter((l) => l.type === "direct"), supplier = suppliers.find((s) => String(s.id) === supplierId);
  // Each direct line keeps the account it was asked for on, or takes the supplier's usual one. The approver can change it.
  const accountOf = (l: PurchaseRequisitionLine) => chosen[l.id] ?? String([l.accountId, supplier?.expenseAccountId].find((id) => offered.expense.some((a) => a.id === id)) ?? "");
  const [reason, setReason] = useState(""), prices = usePrices(pr.id, open), offer = prices.c?.list.find((q) => String(q.supplierId) === supplierId), why = supplierId ? prices.c?.why(Number(supplierId)) : "";
  const mutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/purchasing/requisitions/${pr.id}/approve`, {
      seen: offer?.total, choiceReason: reason,
      supplierId: Number(supplierId),
      payableAccountId: Number(payableAccountId),
      accounts: Object.fromEntries(direct.map((l) => [l.id, Number(accountOf(l))])),
      expectedDate,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/requisitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] });
      queryClient.invalidateQueries({ queryKey: ["/api/director/summary"] });
      onApproved?.();
      toast({ title: "Requisition approved", description: held ? `${held.poNumber} is back on order.` : "A purchase order has been generated." });
      setOpen(false); setSupplierId(""); setPayableAccountId(""); setChosen({}); setExpectedDate(""); setReason("");
    },
    onError: (err: Error) => toast({ title: "Couldn't approve requisition", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  // A changed requisition starts from the supplier and accounts its order already has.
  const orders = useQuery<PurchaseOrder[]>({ queryKey: ["/api/purchasing/orders"], enabled: open });
  const held = orders.data?.find((o) => o.requisitionId === pr.id && poHeld(o));
  useEffect(() => { if (open && held) { setSupplierId(String(held.supplierId)); setPayableAccountId(String(held.payableAccountId)); setExpectedDate(held.expectedDate && held.expectedDate >= hotelDay() ? held.expectedDate : ""); } }, [open, held?.id]);
  const canSubmit = supplierId && payableAccountId && expectedDate >= hotelDay() && ready && !!prices.c && (!offer || offer.usable) && (!why || !!reason.trim()) && direct.every(accountOf);
  const pick = (v: string) => { const s = suppliers.find((x) => String(x.id) === v), days = prices.c?.list.find((q) => String(q.supplierId) === v)?.days ?? s?.leadDays; setSupplierId(v); usualPayable(s, offered, setPayableAccountId); if (days != null) setExpectedDate(hotelDay(days)); };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={`max-h-[90vh] overflow-y-auto [&>*]:min-w-0 ${prices.data?.quotes.length ? "sm:max-w-2xl" : ""}`}>
        <DialogHeader><DialogTitle>Approve {pr.prNumber}</DialogTitle>{held && <DialogDescription>{held.poNumber} is updated and goes back on order.</DialogDescription>}</DialogHeader>
        <div className="space-y-4">
          {!!prices.data?.quotes.length && prices.c && <PriceTable sheet={prices.data} c={prices.c} chosen={Number(supplierId)} onPick={(id) => pick(String(id))} />}
          <div>
            <label className="text-sm font-medium">Supplier<Req /></label>
            <Select value={supplierId} onValueChange={pick}>
              <SelectTrigger data-testid="select-approve-pr-supplier"><SelectValue placeholder="Select supplier" /></SelectTrigger>
              <SelectContent>{suppliers.filter((s) => s.active && lines.every((l) => supplies(s.supplierType, l.type))).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
            {offer && !offer.usable && <p className="mt-1 text-sm text-destructive">{offer.expired ? `The prices from ${offer.supplier} have expired. Enter new ones first.` : `${offer.supplier} has no price for ${offer.missing.join(", ")}.`}</p>}
          </div>
          {why && (!offer || offer.usable) && <div><label className="text-sm font-medium" htmlFor="approve-reason">Reason for this supplier<Req /></label><p className="text-xs text-muted-foreground">{why}</p><Textarea id="approve-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-approve-pr-reason" /></div>}
          <div>
            <label className="text-sm font-medium" htmlFor="approve-expected">Expected delivery date<Req /></label>
            <Input id="approve-expected" type="date" min={hotelDay()} value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} data-testid="input-approve-pr-expected" />
            <LeadTime supplier={supplier} />
          </div>
          <div>
            <label className="text-sm font-medium">Payable account<Req /></label>
            {offered.payable.length === 1 ? <Input readOnly value={`${offered.payable[0].code} — ${offered.payable[0].name}`} data-testid="text-approve-pr-payable" /> : <Select value={payableAccountId} onValueChange={setPayableAccountId}>
              <SelectTrigger data-testid="select-approve-pr-payable"><SelectValue placeholder="Select account" /></SelectTrigger>
              <SelectContent>
                {offered.payable.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}
              </SelectContent>
            </Select>}
          </div>
          {direct.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">GL expense account of each direct expense line</legend>
              <p className="text-xs text-muted-foreground">Recorded on the order now. The expense is posted when the line is received.</p>
              {direct.map((l) => (
                <div key={l.id} className="grid gap-1 sm:grid-cols-2 sm:items-center sm:gap-3">
                  <span className="min-w-0 break-words text-sm">{l.description} <span className="whitespace-nowrap text-muted-foreground">{formatKES(l.quantity * l.estimatedUnitCost)}</span></span>
                  <Select value={accountOf(l)} onValueChange={(v) => setChosen((c) => ({ ...c, [l.id]: v }))}>
                    <SelectTrigger className="min-w-0 [&>span]:text-left" aria-label={`GL expense account for ${l.description}`} data-testid={`select-approve-pr-expense-${l.id}`}><SelectValue placeholder="Select account" /></SelectTrigger>
                    <SelectContent>{offered.expense.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              ))}
            </fieldset>
          )}
        </div>
        <DialogFooter className="gap-2">
          <StillNeeded fields={[!supplierId && "Supplier", why && !reason.trim() && "Reason for this supplier", !(expectedDate >= hotelDay()) && "Expected delivery date", !payableAccountId && "Payable account", ready && !direct.every(accountOf) && "GL expense account"]} />
          <Button onClick={() => mutation.mutate()} disabled={!canSubmit || mutation.isPending} data-testid="button-confirm-approve-pr">
            {mutation.isPending ? "Approving..." : held ? "Approve & update PO" : "Approve & generate PO"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PrLinesPreview({ prId }: { prId: number }) {
  const { data: lines = [] } = useQuery<PurchaseRequisitionLine[]>({ queryKey: [`/api/purchasing/requisitions/${prId}/lines`] });
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/purchasing/gl-accounts"] });
  const accountOf = (id: number | null) => { const a = accounts.find((x) => x.id === id); return a ? `${a.code} ${a.name}` : "Chosen at approval"; };
  if (lines.length === 0) return <div className="text-sm text-muted-foreground p-3">No lines.</div>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Unit</TableHead><TableHead className="text-right">Est. unit cost</TableHead></TableRow></TableHeader>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell><TypeCode type={l.type} /></TableCell>
              <TableCell>{l.description}{l.type === "direct" && <span className="block text-xs text-muted-foreground">Account: {accountOf(l.accountId)}</span>}</TableCell>
              <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
              <TableCell>{l.unitOfMeasure || "—"}</TableCell>
              <TableCell className="text-right tabular-nums">{formatKES(l.estimatedUnitCost)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function PurchaseRequisitionsTab({ canCancel }: { canCancel: boolean }) {
  const { toast } = useToast();
  const { data: prs = [], isLoading } = useQuery<PurchaseRequisition[]>({ queryKey: ["/api/purchasing/requisitions"] });
  const { data: items = [] } = useQuery<InventoryItem[]>({ queryKey: ["/api/inventory/items"] });
  const { data: suppliers = [] } = useQuery<Supplier[]>({ queryKey: ["/api/purchasing/suppliers"] });
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/purchasing/gl-accounts"] });
  const { data: orders = [] } = useQuery<PurchaseOrder[]>({ queryKey: ["/api/purchasing/orders"] });
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const submitPr = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/purchasing/requisitions/${id}/submit`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/requisitions"] }); toast({ title: "Requisition submitted for approval" }); },
    onError: (err: Error) => toast({ title: "Couldn't submit requisition", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const reviewPr = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/purchasing/requisitions/${id}/review`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/requisitions"] }); toast({ title: "Requisition marked as reviewed" }); },
    onError: (err: Error) => toast({ title: "Couldn't review requisition", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const rejectPr = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => apiRequest("POST", `/api/purchasing/requisitions/${id}/reject`, { reason }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/requisitions"] }); toast({ title: "Requisition rejected" }); },
    onError: (err: Error) => toast({ title: "Couldn't reject requisition", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const cancelPr = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => apiRequest("POST", `/api/purchasing/requisitions/${id}/cancel`, { reason }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/requisitions"] }); toast({ title: "Requisition cancelled" }); },
    onError: (err: Error) => toast({ title: "Couldn't cancel requisition", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const sorted = [...prs].sort((a, b) => b.createdAt - a.createdAt);
  const list = useLongList(sorted, (r) => [r.prNumber, r.purpose, r.requestedBy, titleCase(r.status)]);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{list.count("requisition")}</div>
        <ListSearch list={list} label="Search purchase requisitions" />
        <div className="flex flex-wrap gap-2"><PriceRulesButton /><NewPrDialog items={items} /></div>
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading purchase requisitions…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No purchase requisitions yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>PR #</TableHead><TableHead>Type</TableHead><TableHead>Purpose</TableHead>
                <TableHead>Requested by</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((pr) => (
                <Fragment key={pr.id}>
                  <TableRow key={pr.id} data-testid={`row-pr-${pr.id}`}>
                    <TableCell className="font-mono">
                      <button className="underline-offset-2 hover:underline" onClick={() => setExpandedId(expandedId === pr.id ? null : pr.id)} data-testid={`button-expand-pr-${pr.id}`}>
                        {pr.prNumber}
                      </button>
                    </TableCell>
                    <TableCell><TypeCode type={pr.type} /></TableCell>
                    <TableCell>{pr.purpose}</TableCell>
                    <TableCell>{pr.requestedBy}</TableCell>
                    <TableCell><Badge variant={prStatusVariant[pr.status]}>{titleCase(pr.status)}</Badge>{openChange(pr.changes) && <span className="mt-0.5 block text-xs text-amber-700 dark:text-amber-400">Changed, order on hold</span>}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end items-center gap-1">
                        <SupplierPricesButton pr={pr} suppliers={suppliers} />
                        {(pr.status === "draft" || (pr.status === "approved" && orders.some((o) => o.requisitionId === pr.id && o.status === "approved"))) && (
                          <NewPrDialog items={items} pr={pr} trigger={<Button size="sm" variant="outline" data-testid={`button-change-pr-${pr.id}`}><Pencil className="h-3.5 w-3.5 mr-1" /> {pr.status === "draft" ? "Edit" : "Change"}</Button>} />
                        )}
                        {pr.status === "draft" && (
                          <Button size="sm" variant="outline" onClick={() => submitPr.mutate(pr.id)} disabled={submitPr.isPending} data-testid={`button-submit-pr-${pr.id}`}>
                            <Send className="h-3.5 w-3.5 mr-1" /> Submit
                          </Button>
                        )}
                        {pr.status === "pending_review" && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => reviewPr.mutate(pr.id)} disabled={reviewPr.isPending} data-testid={`button-review-pr-${pr.id}`}>
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Mark reviewed
                            </Button>
                            <ReasonDialog
                              title={`Reject ${pr.prNumber}?`}
                              label="Reason for rejection"
                              confirmLabel="Reject requisition"
                              onConfirm={(reason) => rejectPr.mutate({ id: pr.id, reason })}
                              trigger={<Button size="icon" variant="ghost" title="Reject" data-testid={`button-reject-pr-${pr.id}`}><Ban className="h-4 w-4" /></Button>}
                            />
                          </>
                        )}
                        {pr.status === "pending_approval" && (
                          <>
                            <ApprovePrDialog pr={pr} suppliers={suppliers} accounts={accounts} trigger={
                              <Button size="sm" variant="outline" data-testid={`button-approve-pr-${pr.id}`}><CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve</Button>
                            } />
                            <ReasonDialog
                              title={`Reject ${pr.prNumber}?`}
                              label="Reason for rejection"
                              confirmLabel="Reject requisition"
                              onConfirm={(reason) => rejectPr.mutate({ id: pr.id, reason })}
                              trigger={<Button size="icon" variant="ghost" title="Reject" data-testid={`button-reject-pr-${pr.id}`}><Ban className="h-4 w-4" /></Button>}
                            />
                          </>
                        )}
                        {(pr.status === "draft" || pr.status === "pending_review" || pr.status === "pending_approval") && !openChange(pr.changes) && (
                          canCancel ? (
                            <ReasonDialog
                              title={`Cancel ${pr.prNumber}?`}
                              label="Reason for cancellation"
                              confirmLabel="Confirm cancellation"
                              onConfirm={(reason) => cancelPr.mutate({ id: pr.id, reason })}
                              trigger={<Button size="icon" variant="ghost" title="Cancel" data-testid={`button-cancel-pr-${pr.id}`}><Ban className="h-4 w-4" /></Button>}
                            />
                          ) : null
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  {expandedId === pr.id && (
                    <TableRow>
                      <TableCell colSpan={6} className="bg-muted/30">
                        <div className="w-full min-w-0 text-left">
                        <PrLinesPreview prId={pr.id} />
                        {prChanges(pr.changes).map((c) => <p key={c.at} className="px-3 py-1 text-xs text-muted-foreground">Changed by {c.by}: {c.reason}. {c.what.join("; ")}. {c.outcome ? `${titleCase(c.outcome)}.` : "Awaiting approval."}</p>)}
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Purchase Orders =================
function ReceiveGoodsDialog({ po, stores, trigger }: { po: PurchaseOrder; stores: Store[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [storeId, setStoreId] = useState("");
  const [notes, setNotes] = useState("");
  const { toast } = useToast();
  const { data: lines = [] } = useQuery<PurchaseOrderLine[]>({ queryKey: [`/api/purchasing/orders/${po.id}/lines`], enabled: open });
  const [receipts, setReceipts] = useState<Record<number, { quantityReceived: string; unitCost: string }>>({});

  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/purchasing/gl-accounts"], enabled: open });
  const taken = (l: PurchaseOrderLine) => Number(receipts[l.id]?.quantityReceived) > 0;
  // A store is only asked for when stock is still to come.
  const stock = lines.filter((l) => l.type === "stock"), needStore = stock.some((l) => l.quantity - l.quantityReceived > 0.0001);
  const outstanding = (l: PurchaseOrderLine) => Math.round((l.quantity - l.quantityReceived) * 1000) / 1000;

  const mutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/purchasing/orders/${po.id}/receive`, {
      storeId: storeId ? Number(storeId) : undefined,
      notes: notes || undefined,
      lines: lines
        .filter((l) => receipts[l.id]?.quantityReceived && Number(receipts[l.id].quantityReceived) > 0)
        .map((l) => ({
          poLineId: l.id,
          quantityReceived: Number(receipts[l.id].quantityReceived),
          unitCost: Number(receipts[l.id].unitCost) || l.unitCost,
        })),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] });
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/goods-receipts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/stock-balances"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/stock-ledger"] });
      toast({ title: "Received", description: [lines.some((l) => l.type === "stock" && taken(l)) && "The goods are in stock.", lines.some((l) => l.type === "direct" && taken(l)) && "The direct expense is posted."].filter(Boolean).join(" ") });
      setOpen(false); setStoreId(""); setNotes(""); setReceipts({});
    },
    onError: (err: Error) => toast({ title: "Couldn't receive goods", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const hasAnyQty = Object.values(receipts).some((r) => Number(r.quantityReceived) > 0);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-3xl">
        <DialogHeader><DialogTitle>Receive — {po.poNumber}</DialogTitle><DialogDescription>S lines go into the store. D lines are posted to their GL expense account.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <ReplacementNote order={po.poNumber} />
          {needStore && <div>
            <label className="text-sm font-medium">Receiving store<Req /></label>
            <Select value={storeId} onValueChange={setStoreId}>
              <SelectTrigger data-testid="select-receive-store"><SelectValue placeholder="Select store" /></SelectTrigger>
              <SelectContent>{stores.filter((s) => s.active).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow><TableHead>Type</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead className="text-right">Qty received</TableHead><TableHead className="text-right">Unit cost</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((l) => (
                  <TableRow key={l.id} data-testid={`row-receive-line-${l.id}`}>
                    <TableCell><TypeCode type={l.type} /></TableCell>
                    <TableCell>{l.description}{l.type === "direct" && accounts.filter((a) => a.id === l.accountId).map((a) => <span key={a.id} className="block text-xs text-muted-foreground">{a.code} {a.name}</span>)}</TableCell>
                    <TableCell className="text-right tabular-nums">{outstanding(l)}</TableCell>
                    <TableCell className="text-right">
                      <Input
                        type="number"
                        className="w-24 ml-auto"
                        disabled={outstanding(l) <= 0}
                        value={receipts[l.id]?.quantityReceived ?? ""}
                        onChange={(e) => setReceipts((prev) => ({ ...prev, [l.id]: { quantityReceived: e.target.value, unitCost: prev[l.id]?.unitCost ?? String(l.unitCost) } }))}
                        data-testid={`input-receive-qty-${l.id}`}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <Input
                        type="number"
                        className="w-28 ml-auto"
                        disabled={outstanding(l) <= 0}
                        value={receipts[l.id]?.unitCost ?? String(l.unitCost)}
                        onChange={(e) => setReceipts((prev) => ({ ...prev, [l.id]: { quantityReceived: prev[l.id]?.quantityReceived ?? "", unitCost: e.target.value } }))}
                        data-testid={`input-receive-cost-${l.id}`}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <Textarea placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="input-receive-notes" />
        </div>
        <DialogFooter>
          <Button onClick={() => mutation.mutate()} disabled={(!storeId && stock.some(taken)) || !hasAnyQty || mutation.isPending} data-testid="button-confirm-receive">
            {mutation.isPending ? "Receiving..." : "Confirm receipt"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PoLinesPreview({ po }: { po: Order }) {
  const poId = po.id, closed = po.status !== "cancelled" && !!po.cancelledAt;
  const { data: lines = [] } = useQuery<PurchaseOrderLine[]>({ queryKey: [`/api/purchasing/orders/${poId}/lines`] });
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/purchasing/gl-accounts"] });
  const accountOf = (id: number | null) => { const a = accounts.find((x) => x.id === id); return a && `${a.code} ${a.name}`; };
  if (lines.length === 0) return <div className="text-sm text-muted-foreground p-3">No lines.</div>;
  return (
    <div className="overflow-x-auto">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 pt-2 text-sm">
        {po.prNumber && <span><span className="text-muted-foreground">Requisition</span> {po.prNumber}</span>}
        <span><span className="text-muted-foreground">Supplier</span> {po.supplierName}</span>
        <span className={po.daysLeft != null && po.daysLeft < 0 ? "font-medium text-destructive" : ""}><span className="font-normal text-muted-foreground">Expected delivery date</span> {po.due ?? po.expectedDate ? loanDate((po.due ?? po.expectedDate)!) : "Not set"}</span>
        {PO_AWAITING.includes(po.status) && <ChangeDate po={po} />}
      </div>
      {po.choiceNote && <p className="px-3 pt-1 text-sm" data-testid={`text-po-choice-${po.id}`}><span className="text-muted-foreground">Supplier choice</span> {po.choiceNote}</p>}
      {dateChanges(po.dateChanges).map((c) => <p key={c.at} className="px-3 pt-1 text-xs text-muted-foreground">{c.from ? `Moved from ${loanDate(c.from)} to` : "Set to"} {loanDate(c.to)} by {c.by}: {c.reason}</p>)}
      {po.cancelReason && <p className="px-3 pt-2 text-sm" data-testid={`text-po-cancelled-${po.id}`}>{closed ? "Balance cancelled" : "Cancelled"}{po.cancelledBy ? ` by ${po.cancelledBy}` : ""}{po.cancelledAt ? ` on ${new Date(po.cancelledAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}: {po.cancelReason}</p>}
      <Table>
        <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Received</TableHead>{closed && <TableHead className="text-right">Cancelled</TableHead>}<TableHead className="text-right">Unit cost</TableHead><TableHead className="text-right">Line total</TableHead></TableRow></TableHeader>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell><TypeCode type={l.type} /></TableCell>
              <TableCell>{l.description}{accountOf(l.accountId) && <span className="block text-xs text-muted-foreground" data-testid={`text-order-line-account-${l.id}`}>Account: {accountOf(l.accountId)}</span>}</TableCell>
              <TableCell className="text-right tabular-nums">{l.quantity}</TableCell>
              <TableCell className="text-right tabular-nums">{l.quantityReceived}</TableCell>
              {closed && <TableCell className="text-right tabular-nums">{Math.round((l.quantity - l.quantityReceived) * 100) / 100}</TableCell>}
              <TableCell className="text-right tabular-nums">{formatKES(l.unitCost)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatKES(l.lineTotal)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function OrderStatus({ po }: { po: Order }) {
  return (
    <div className="space-y-0.5">
      <Badge className="whitespace-nowrap" variant={poStatusVariant[po.status]} data-testid={`status-po-${po.id}`}>{poLabel(po.status)}</Badge>
      {po.status !== "cancelled" && po.cancelledAt && <span className="block text-xs text-muted-foreground">Balance cancelled</span>}
      {poHeld(po) && <span className="block text-xs text-amber-700 dark:text-amber-400">On hold: {po.prNumber} changed</span>}
      {po.daysLeft != null && <span className={`block whitespace-nowrap text-xs ${po.daysLeft < 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}>{lateText(po.daysLeft)}</span>}
    </div>
  );
}

/** Moves the expected delivery date. The reason and the old date stay on the order. */
function ChangeDate({ po }: { po: Order }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false), [date, setDate] = useState(""), [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/purchasing/orders/${po.id}/expected-date`, { expectedDate: date, reason: reason.trim() }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); setOpen(false); toast({ title: "Expected delivery date changed" }); },
    onError: (err: Error) => toast({ title: "Couldn't change the date", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setDate(po.due ?? ""); setReason(""); } }}>
      <DialogTrigger asChild><Button size="sm" variant="outline" data-testid={`button-change-date-${po.id}`}>Change date</Button></DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Expected delivery of {po.poNumber}</DialogTitle><DialogDescription>{po.supplierName}{po.due ? `, now ${loanDate(po.due)}` : ""}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div><label className="text-sm font-medium" htmlFor="new-date">Expected delivery date<Req /></label><Input id="new-date" type="date" min={hotelDay()} value={date} onChange={(e) => setDate(e.target.value)} data-testid="input-new-date" /></div>
          <div><label className="text-sm font-medium" htmlFor="date-reason">Reason<Req /></label><Input id="date-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-date-reason" /></div>
        </div>
        <DialogFooter><Button onClick={() => save.mutate()} disabled={!reason.trim() || date < hotelDay() || date === po.due || save.isPending} data-testid="button-save-date">{save.isPending ? "Saving..." : "Save"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CancelOrder({ po, canCancel }: { po: Order; canCancel: boolean }) {
  const { toast } = useToast();
  const part = po.status === "partially_received", label = part ? "Cancel balance" : "Cancel";
  const cancel = useMutation({
    mutationFn: (reason: string) => apiRequest("POST", `/api/purchasing/orders/${po.id}/cancel`, { reason }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: part ? "Balance cancelled" : "Purchase order cancelled" }); },
    onError: (err: Error) => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: "Couldn't cancel", description: extractErrorMessage(err.message), variant: "destructive" }); },
  });
  if (!canCancel) return null;
  return (
    <ReasonDialog title={part ? `Cancel the balance of ${po.poNumber}?` : `Cancel ${po.poNumber}?`} label="Reason for cancellation" confirmLabel="Confirm cancellation"
      note={part ? `Not coming: ${po.outstanding}. What was received is kept and still has to be paid for.` : "Nothing has been received, so stock and accounts don't change."}
      onConfirm={(reason) => cancel.mutate(reason.trim())}
      trigger={<Button size="sm" variant="ghost" disabled={cancel.isPending} data-testid={`button-cancel-po-${po.id}`}>{label}</Button>} />
  );
}

function LateBanner({ orders, onShow }: { orders: Order[]; onShow?: () => void }) {
  const late = orders.filter((o) => o.daysLeft != null && o.daysLeft < 0);
  if (!late.length) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive" data-testid="banner-late-deliveries">
      <span className="font-medium">{late.length === 1 ? `${late[0].poNumber} from ${late[0].supplierName} is overdue. It was expected on ${loanDate(late[0].due!)}` : `${late.length} purchase orders are overdue`}</span>
      {onShow && <Button size="sm" variant="outline" className="text-foreground" onClick={onShow} data-testid="button-show-late">Show deliveries</Button>}
    </div>
  );
}

function PurchaseOrdersTab({ canCancel }: { canCancel: boolean }) {
  const { toast } = useToast();
  const { data: orders = [], isLoading } = useQuery<Order[]>({ queryKey: ["/api/purchasing/orders"] });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const sorted = [...orders].sort((a, b) => b.createdAt - a.createdAt);
  const list = useLongList(sorted, (o) => [o.poNumber, o.supplierName, titleCase(o.status)]);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{list.count("order")}</div>
        <ListSearch list={list} label="Search purchase orders" />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading purchase orders…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No purchase orders yet. One is made when a purchase requisition is approved.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>PO #</TableHead><TableHead>Supplier</TableHead><TableHead>Type</TableHead>
                <TableHead className="text-right">Total</TableHead><TableHead>Expected delivery</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((po) => (
                <Fragment key={po.id}>
                  <TableRow key={po.id} data-testid={`row-po-${po.id}`}>
                    <TableCell className="font-mono">
                      <button className="underline-offset-2 hover:underline" onClick={() => setExpandedId(expandedId === po.id ? null : po.id)} data-testid={`button-expand-po-${po.id}`}>
                        {po.poNumber}
                      </button>
                    </TableCell>
                    <TableCell>{po.supplierName}</TableCell>
                    <TableCell><TypeCode type={po.type} /></TableCell>
                    <TableCell className="text-right tabular-nums">{formatKES(po.totalAmount)}</TableCell>
                    <TableCell className="whitespace-nowrap" data-testid={`text-po-expected-${po.id}`}>{po.due ?? po.expectedDate ? loanDate((po.due ?? po.expectedDate)!) : "Not set"}</TableCell>
                    <TableCell><OrderStatus po={po} /></TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end items-center gap-1">
                        {(po.status === "approved" || po.status === "partially_received") && (
                          <ReceiveGoodsDialog po={po} stores={stores} trigger={
                            <Button size="sm" variant="outline" data-testid={`button-receive-po-${po.id}`}><PackageCheck className="h-3.5 w-3.5 mr-1" /> Receive</Button>
                          } />
                        )}
                        {PO_PRINTABLE.includes(po.status) && <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" title="Print order" aria-label={`Print ${po.poNumber}`} asChild><a href={`/api/purchasing/orders/${po.id}/pdf`} target="_blank" rel="noopener noreferrer" data-testid={`button-print-po-${po.id}`}><Printer className="h-4 w-4" /></a></Button>}
                        {PO_CANCELLABLE.includes(po.status) && <CancelOrder po={po} canCancel={canCancel} />}
                      </div>
                    </TableCell>
                  </TableRow>
                  {expandedId === po.id && (
                    <TableRow>
                      <TableCell colSpan={7} className="bg-muted/30">
                        <PoLinesPreview po={po} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Goods Receipts (read-only trail) =================
function GrnLinesPreview({ grnId }: { grnId: number }) {
  const { data: lines = [] } = useQuery<(GoodsReceiptLine & { type: string; itemName: string; itemCode: string; unit: string; value: number })[]>({ queryKey: [`/api/purchasing/goods-receipts/${grnId}/lines`] });
  if (lines.length === 0) return <div className="text-sm text-muted-foreground p-3">No lines.</div>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Type</TableHead><TableHead>Item</TableHead><TableHead className="text-right">Qty received</TableHead><TableHead className="text-right">Unit cost</TableHead><TableHead className="text-right">Value</TableHead></TableRow></TableHeader>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell><TypeCode type={l.type} /></TableCell>
              <TableCell>{l.itemName} <span className="text-xs text-muted-foreground">{l.itemCode}</span></TableCell>
              <TableCell className="text-right tabular-nums">{l.quantityReceived} {l.unit}</TableCell>
              <TableCell className="text-right tabular-nums">{formatKES(l.unitCost)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatKES(l.value)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function AwaitingDelivery() {
  const { data: orders = [] } = useQuery<Order[]>({ queryKey: ["/api/purchasing/orders"] });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const waiting = orders.filter((o) => PO_AWAITING.includes(o.status)).sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999) || a.id - b.id);
  return (
    <Card data-testid="card-awaiting-delivery">
      <div className="flex items-center justify-between gap-2 border-b border-border p-4"><h2 className="font-semibold">Awaiting delivery</h2><span className="text-sm text-muted-foreground">{waiting.length} order{waiting.length === 1 ? "" : "s"}</span></div>
      {waiting.length === 0 ? <div className="p-6 text-center text-sm text-muted-foreground">Nothing is on order. Orders appear here once approved.</div> : (
        <ul className="divide-y divide-border">{waiting.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid={`row-awaiting-${o.id}`}>
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-medium"><span className="font-mono">{o.poNumber}</span> · {o.supplierName}</p>
              <p className="line-clamp-2 break-words text-sm text-muted-foreground" title={o.outstanding}>{o.outstanding}</p>
              {o.due && <p className="text-xs text-muted-foreground">Expected {loanDate(o.due)}</p>}
            </div>
            <OrderStatus po={o} />
            <ReceiveGoodsDialog po={o} stores={stores} trigger={<Button size="sm" data-testid={`button-receive-awaiting-${o.id}`}><PackageCheck className="h-3.5 w-3.5 mr-1" /> Receive</Button>} />
          </li>))}</ul>
      )}
    </Card>
  );
}

function GoodsReceiptsTab() {
  const { data: receipts = [], isLoading } = useQuery<Receipt[]>({ queryKey: ["/api/purchasing/goods-receipts"] });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const storeName = (id: number | null) => id == null ? "None" : stores.find((s) => s.id === id)?.name ?? `#${id}`;
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [act, setAct] = useState<{ g: Receipt; mode: "return" | "reverse" } | null>(null);
  const sorted = [...receipts].sort((a, b) => b.receivedAt - a.receivedAt);
  const list = useLongList(sorted, (g) => [g.grnNumber, g.poNumber, g.supplierName, storeName(g.storeId), g.receivedBy, titleCase(g.status)]);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{list.count("goods receipt")}</div>
        <ListSearch list={list} label="Search goods receipts" />
        <ReturnDialog receipt={act?.g ?? null} mode={act?.mode ?? "return"} onClose={() => setAct(null)} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading goods receipts…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No goods receipts yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow><TableHead>GRN #</TableHead><TableHead>PO #</TableHead><TableHead>Supplier</TableHead><TableHead>Store</TableHead><TableHead>Received by</TableHead><TableHead>Date</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((g) => (
                <Fragment key={g.id}>
                  <TableRow key={g.id} data-testid={`row-grn-${g.id}`}>
                    <TableCell className="whitespace-nowrap font-mono">
                      <button className="underline-offset-2 hover:underline" onClick={() => setExpandedId(expandedId === g.id ? null : g.id)} data-testid={`button-expand-grn-${g.id}`}>
                        {g.grnNumber}
                      </button>
                    </TableCell>
                    <TableCell className="font-mono whitespace-nowrap">{g.poNumber}</TableCell>
                    <TableCell>{g.supplierName}</TableCell>
                    <TableCell>{storeName(g.storeId)}</TableCell>
                    <TableCell>{g.receivedBy}</TableCell>
                    <TableCell>{new Date(g.receivedAt).toLocaleString("en-KE")}</TableCell>
                    <TableCell><ReceiptStatus s={g.status} />{g.reversedBy && <span className="mt-1 block max-w-48 text-xs text-muted-foreground">{g.reversedBy}: {g.reason}</span>}</TableCell>
                    <TableCell className="text-right"><div className="flex justify-end gap-1">
                      {(g.status === "completed" || g.status === "part") && <Button size="sm" variant="outline" onClick={() => setAct({ g, mode: "return" })} data-testid={`button-return-grn-${g.id}`}>Return</Button>}
                      {g.status === "completed" && <Button size="sm" variant="ghost" onClick={() => setAct({ g, mode: "reverse" })} data-testid={`button-reverse-grn-${g.id}`}>Reverse</Button>}
                    </div></TableCell>
                  </TableRow>
                  {expandedId === g.id && (
                    <TableRow>
                      <TableCell colSpan={8} className="bg-muted/30">
                        <GrnLinesPreview grnId={g.id} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Page =================
export default function Purchasing() {
  const [pageTab, setPageTab] = usePageTab("/purchasing", "requisitions");
  const { data: currentUser } = useCurrentUser();
  const { data: suppliers = [] } = useQuery<Supplier[]>({ queryKey: ["/api/purchasing/suppliers"] });
  const { data: prs = [] } = useQuery<PurchaseRequisition[]>({ queryKey: ["/api/purchasing/requisitions"] });
  const { data: orders = [] } = useQuery<Order[]>({ queryKey: ["/api/purchasing/orders"] });

  const pendingPrs = prs.filter((p) => p.status === "pending_approval").length;
  const openPos = orders.filter((o) => o.status === "approved" || o.status === "partially_received").length;

  return (
  <div className="p-4 sm:p-6 space-y-6 w-full">
      <PageHeader title="Purchasing" description="Suppliers, purchase requisitions, purchase orders, and goods receipts." />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Suppliers" value={String(suppliers.length)} icon={Truck} testId="stat-suppliers-count" />
        <StatCard label="PRs pending approval" value={String(pendingPrs)} icon={FileText} accent="warning" testId="stat-pending-prs" />
        <StatCard label="Awaiting delivery" value={String(openPos)} icon={ShoppingCart} testId="stat-open-pos" />
        <StatCard label="Total purchase orders" value={String(orders.length)} icon={PackageCheck} accent="muted" testId="stat-total-pos" />
      </div>

      <Tabs page value={pageTab} onValueChange={setPageTab}>
        <TabsList>
          <TabsTrigger value="requisitions" data-testid="tab-purchase-requisitions">Purchase Requisitions</TabsTrigger>
          <TabsTrigger value="orders" data-testid="tab-purchase-orders">Purchase Orders</TabsTrigger>
          <TabsTrigger value="receipts" data-testid="tab-goods-receipts">Goods Receipts</TabsTrigger>
          <TabsTrigger value="suppliers" data-testid="tab-suppliers">Suppliers</TabsTrigger>
        </TabsList>
        <TabsContent value="requisitions" className="mt-4"><PurchaseRequisitionsTab canCancel={may(currentUser, "PUR004")} /></TabsContent>
        <TabsContent value="orders" className="mt-4 space-y-4"><LateBanner orders={orders} onShow={orders.some((o) => o.type === "stock" && o.daysLeft != null && o.daysLeft < 0) ? () => setPageTab("receipts") : undefined} /><PurchaseOrdersTab canCancel={may(currentUser, "PUR008")} /></TabsContent>
        <TabsContent value="receipts" className="mt-4 space-y-4"><LateBanner orders={orders} /><AwaitingDelivery /><ReturnsList /><GoodsReceiptsTab /></TabsContent>
        <TabsContent value="suppliers" className="mt-4"><SuppliersTab canDelete={may(currentUser, "PUR015")} /></TabsContent>
      </Tabs>
    </div>
  );
}
