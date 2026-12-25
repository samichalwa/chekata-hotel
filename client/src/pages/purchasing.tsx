import { usePageTab } from "@/lib/page-tab";
import { Fragment, useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, ShoppingCart, Truck, FileText, PackageCheck, Ban, CheckCircle2, Send, Lock } from "lucide-react";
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
import { useCurrentUser } from "@/hooks/use-auth";
import { formatKES } from "@/lib/format";
import { StatusBadge, SupplierCardDialog, SupplierFormDialog, useSupplierOptions } from "@/components/supplier-card";
import { PO_AWAITING, PO_CANCELLABLE, openChange, poHeld, poLabel, prChanges, type OrderExtra } from "@shared/orders";
import { lateText, loanDate } from "@shared/loans";
import { supplierStatus, supplies } from "@shared/supplier-card";
import type {
  Supplier, InventoryItem, Store, ChartOfAccount,
  PurchaseRequisition, PurchaseRequisitionLine,
  PurchaseOrder, PurchaseOrderLine,
  GoodsReceipt, GoodsReceiptLine,
} from "@shared/schema";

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
type Receipt = GoodsReceipt & { poNumber: string; supplierName: string };

function titleCase(s: string): string {
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

// ================= Suppliers =================
function SuppliersTab({ canAdjust }: { canAdjust: boolean }) {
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
                      {canAdjust ? (
                        <AlertDialog>
                          <AlertDialogTrigger asChild><Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-supplier-${s.id}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader><AlertDialogTitle>Delete {s.name}?</AlertDialogTitle><AlertDialogDescription>This removes the supplier record.</AlertDialogDescription></AlertDialogHeader>
                            <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => deleteSupplier.mutate(s.id)}>Delete</AlertDialogAction></AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      ) : (
                        <Button size="icon" variant="ghost" disabled title="Requires the 'adjust inventory' right" data-testid={`button-delete-supplier-${s.id}`}><Lock className="h-4 w-4" /></Button>
                      )}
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
          <label className="text-sm font-medium">{label}</label>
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
type PrLineForm = { itemId: string; description: string; quantity: string; unitOfMeasure: string; estimatedUnitCost: string; notes: string };

/** What a change to an approved requisition altered, for whoever approves it. */
export const changeNote = (raw?: string | null) => { const c = openChange(raw); return c ? `Changed after approval by ${c.by}: ${c.reason}. ${c.what.join("; ")}` : undefined; };

/** New requisition, or the same form on an existing one: a draft is edited, an approved one is changed and goes back for approval. */
function NewPrDialog({ items, pr, trigger }: { items: InventoryItem[]; pr?: PurchaseRequisition; trigger?: React.ReactNode }) {
  const change = pr?.status === "approved";
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState(false);
  const [department, setDepartment] = useState("");
  const [purpose, setPurpose] = useState("");
  const [type, setType] = useState<"stock" | "direct">("stock");
  const [lines, setLines] = useState<PrLineForm[]>([{ itemId: "", description: "", quantity: "", unitOfMeasure: "", estimatedUnitCost: "", notes: "" }]);
  const { toast } = useToast();
  const saved = useQuery<PurchaseRequisitionLine[]>({ queryKey: [`/api/purchasing/requisitions/${pr?.id}/lines`], enabled: open && !!pr, staleTime: 0 });
  useEffect(() => {
    if (!open || !pr || !saved.data || saved.isFetching) return;
    setDepartment(pr.department ?? ""); setPurpose(pr.purpose); setType(pr.type as "stock" | "direct"); setReason("");
    setLines(saved.data.map((l) => ({ itemId: l.itemId ? String(l.itemId) : "", description: l.description, quantity: String(l.quantity), unitOfMeasure: l.unitOfMeasure ?? "", estimatedUnitCost: String(l.estimatedUnitCost), notes: l.notes ?? "" })));
  }, [open, saved.data, saved.isFetching]);

  const updateLine = (idx: number, patch: Partial<PrLineForm>) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const mutation = useMutation({
    mutationFn: async () => apiRequest(pr && !change ? "PATCH" : "POST", `/api/purchasing/requisitions${pr ? `/${pr.id}${change ? "/change" : ""}` : ""}`, {
      ...(change ? { reason } : {}),
      department: department || (pr ? null : undefined),
      purpose,
      type,
      lines: lines.filter((l) => l.description).map((l) => ({
        itemId: l.itemId && l.itemId !== "none" ? Number(l.itemId) : undefined,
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
      setDepartment(""); setPurpose(""); setType("stock");
      setLines([{ itemId: "", description: "", quantity: "", unitOfMeasure: "", estimatedUnitCost: "", notes: "" }]);
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger ?? <Button size="sm" data-testid="button-new-pr"><Plus className="h-4 w-4 mr-1" /> New requisition</Button>}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-3xl">
        <DialogHeader><DialogTitle>{pr ? `${change ? "Change" : "Edit"} ${pr.prNumber}` : "New purchase requisition"}</DialogTitle>{change && <DialogDescription>It needs approval again. Its order is on hold until then.</DialogDescription>}</DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
            <div>
              <label className="text-sm font-medium">Type</label>
              <Select value={type} disabled={change} onValueChange={(v) => setType(v as "stock" | "direct")}>
                <SelectTrigger data-testid="select-pr-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="stock">Stock</SelectItem>
                  <SelectItem value="direct">Direct expense</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-sm font-medium">Department (optional)</label>
              <Input value={department} onChange={(e) => setDepartment(e.target.value)} data-testid="input-pr-department" />
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="text-sm font-medium">Purpose</label>
              <Input value={purpose} onChange={(e) => setPurpose(e.target.value)} data-testid="input-pr-purpose" />
            </div>
          </div>
          <div className="space-y-2">
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-[0.85fr_0.7fr_1.6fr_auto] sm:grid-cols-[2fr_1.5fr_1fr_1fr_1fr_auto] gap-2 items-start">
                <Select value={line.itemId} onValueChange={(v) => updateLine(idx, { itemId: v })}>
                  <SelectTrigger className="col-span-full sm:col-span-1" data-testid={`select-pr-line-item-${idx}`}><SelectValue placeholder={type === "stock" ? "Choose the item" : "Catalogue item (optional)"} /></SelectTrigger>
                  <SelectContent>
                    {type === "direct" && <SelectItem value="none">None (custom description)</SelectItem>}
                    {items.map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.code} — {i.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input placeholder="Description" value={line.description} onChange={(e) => updateLine(idx, { description: e.target.value })} className="col-span-full sm:col-span-1" data-testid={`input-pr-line-desc-${idx}`} />
                <Input type="number" className="px-2 sm:px-3" placeholder="Qty" value={line.quantity} onChange={(e) => updateLine(idx, { quantity: e.target.value })} data-testid={`input-pr-line-qty-${idx}`} />
                <Input placeholder="Unit" value={line.unitOfMeasure} onChange={(e) => updateLine(idx, { unitOfMeasure: e.target.value })} data-testid={`input-pr-line-unit-${idx}`} />
                <Input type="number" className="px-2 sm:px-3" placeholder="Est. unit cost" value={line.estimatedUnitCost} onChange={(e) => updateLine(idx, { estimatedUnitCost: e.target.value })} data-testid={`input-pr-line-cost-${idx}`} />
                <Button variant="ghost" size="icon" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} disabled={lines.length <= 1} data-testid={`button-remove-pr-line-${idx}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines((prev) => [...prev, { itemId: "", description: "", quantity: "", unitOfMeasure: "", estimatedUnitCost: "", notes: "" }])} data-testid="button-add-pr-line">
              <Plus className="h-4 w-4 mr-1" /> Add line
            </Button>
          </div>
          {change && <div><label className="text-sm font-medium">Reason for the change</label><Input value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} data-testid="input-pr-change-reason" /></div>}
        </div>
        <DialogFooter>
          <Button onClick={() => mutation.mutate()} disabled={!purpose || (change && !reason.trim()) || (!!pr && saved.isFetching) || lines.every((l) => !l.description) || mutation.isPending} data-testid="button-save-pr">
            {mutation.isPending ? "Saving..." : change ? "Send for approval" : pr ? "Save" : "Create draft requisition"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The accounts an order may use. The one supplier account is chosen already, so staff only change it if the hotel has more. */
function useOrderAccounts(open: boolean, payable: string, setPayable: (v: string) => void) {
  const { data } = useQuery<{ expense: ChartOfAccount[]; payable: ChartOfAccount[] }>({ queryKey: ["/api/purchasing/order-accounts"], enabled: open, staleTime: 0 });
  useEffect(() => { if (open && !payable && data?.payable.length) setPayable(String(data.payable[0].id)); }, [open, payable, data]);
  return { expense: [...(data?.expense ?? [])].sort((a, b) => a.code.localeCompare(b.code)), payable: data?.payable ?? [] };
}
/** Choosing a supplier fills in its usual accounts, if they are still offered. */
const usualAccounts = (s: Supplier | undefined, offered: { expense: ChartOfAccount[]; payable: ChartOfAccount[] }, setPayable: (v: string) => void, setExpense: (v: string) => void) => {
  if (offered.payable.length) setPayable(String((offered.payable.find((a) => a.id === s?.payableAccountId) ?? offered.payable[0]).id));
  const e = offered.expense.find((a) => a.id === s?.expenseAccountId);
  setExpense(e ? String(e.id) : "");
};
/** When to expect the goods, from the supplier's usual lead time. */
function LeadTime({ supplier }: { supplier?: Supplier }) {
  if (supplier?.leadDays == null) return null;
  return <p className="mt-1 text-xs text-muted-foreground" data-testid="text-lead-time">Usually delivers in {supplier.leadDays} day{supplier.leadDays === 1 ? "" : "s"}, about {new Date(Date.now() + supplier.leadDays * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Nairobi" })}.</p>;
}
/** Under each order line: the account it will be charged to, or why it can't be ordered yet. */
function LineAccount({ item, itemId, accounts, idx }: { item?: InventoryItem; itemId: string; accounts: ChartOfAccount[]; idx: number }) {
  if (!itemId || itemId === "none") return null;
  const a = accounts.find((x) => x.id === item?.glAssetAccountId);
  return <p className={`col-span-full -mt-1 text-xs ${item?.glAssetAccountId ? "text-muted-foreground" : "text-destructive"}`} data-testid={`text-po-line-account-${idx}`}>{item?.glAssetAccountId ? `Account: ${a ? `${a.code} ${a.name}` : "set on the item card"}` : "No stock account. Choose one under GL mapping on the item card first."}</p>;
}
export function ApprovePrDialog({ pr, suppliers, accounts, trigger, onApproved }: { pr: Pick<PurchaseRequisition, "id" | "prNumber" | "type">; suppliers: Supplier[]; accounts: ChartOfAccount[]; trigger: React.ReactNode; onApproved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState<string>("");
  const [payableAccountId, setPayableAccountId] = useState<string>("");
  const [expenseAccountId, setExpenseAccountId] = useState<string>("");
  const offered = useOrderAccounts(open, payableAccountId, setPayableAccountId);
  const { toast } = useToast();
  const mutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/purchasing/requisitions/${pr.id}/approve`, {
      supplierId: Number(supplierId),
      payableAccountId: Number(payableAccountId),
      expenseAccountId: pr.type === "direct" ? Number(expenseAccountId) : undefined,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/requisitions"] });
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] });
      queryClient.invalidateQueries({ queryKey: ["/api/director/summary"] });
      onApproved?.();
      toast({ title: "Requisition approved", description: held ? `${held.poNumber} is back on order.` : "A purchase order has been generated." });
      setOpen(false); setSupplierId(""); setPayableAccountId(""); setExpenseAccountId("");
    },
    onError: (err: Error) => toast({ title: "Couldn't approve requisition", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  // A changed requisition starts from the supplier and accounts its order already has.
  const orders = useQuery<PurchaseOrder[]>({ queryKey: ["/api/purchasing/orders"], enabled: open });
  const held = orders.data?.find((o) => o.requisitionId === pr.id && poHeld(o));
  useEffect(() => { if (open && held) { setSupplierId(String(held.supplierId)); setPayableAccountId(String(held.payableAccountId)); setExpenseAccountId(held.expenseAccountId ? String(held.expenseAccountId) : ""); } }, [open, held?.id]);
  const canSubmit = supplierId && payableAccountId && (pr.type !== "direct" || expenseAccountId);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Approve {pr.prNumber}</DialogTitle>{held && <DialogDescription>{held.poNumber} is updated and goes back on order.</DialogDescription>}</DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="text-sm font-medium">Supplier</label>
            <Select value={supplierId} onValueChange={(v) => { setSupplierId(v); usualAccounts(suppliers.find((s) => String(s.id) === v), offered, setPayableAccountId, setExpenseAccountId); }}>
              <SelectTrigger data-testid="select-approve-pr-supplier"><SelectValue placeholder="Select supplier" /></SelectTrigger>
              <SelectContent>{suppliers.filter((s) => s.active && supplies(s.supplierType, pr.type)).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
              <LeadTime supplier={suppliers.find((s) => String(s.id) === supplierId)} />
          </div>
          <div>
            <label className="text-sm font-medium">Payable account</label>
            {offered.payable.length === 1 ? <Input readOnly value={`${offered.payable[0].code} — ${offered.payable[0].name}`} data-testid="text-approve-pr-payable" /> : <Select value={payableAccountId} onValueChange={setPayableAccountId}>
              <SelectTrigger data-testid="select-approve-pr-payable"><SelectValue placeholder="Select account" /></SelectTrigger>
              <SelectContent>
                {offered.payable.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}
              </SelectContent>
            </Select>}
          </div>
          {pr.type === "direct" && (
            <div>
              <label className="text-sm font-medium">Expense account</label>
              <Select value={expenseAccountId} onValueChange={setExpenseAccountId}>
                <SelectTrigger data-testid="select-approve-pr-expense"><SelectValue placeholder="Select account" /></SelectTrigger>
                <SelectContent>
                  {offered.expense.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <DialogFooter>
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
  if (lines.length === 0) return <div className="text-sm text-muted-foreground p-3">No lines.</div>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Description</TableHead><TableHead className="text-right">Qty</TableHead><TableHead>Unit</TableHead><TableHead className="text-right">Est. unit cost</TableHead></TableRow></TableHeader>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
              <TableCell>{l.description}</TableCell>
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

function PurchaseRequisitionsTab({ canAdjust }: { canAdjust: boolean }) {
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
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{prs.length} requisition{prs.length === 1 ? "" : "s"}</div>
        <NewPrDialog items={items} />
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
              {sorted.map((pr) => (
                <Fragment key={pr.id}>
                  <TableRow key={pr.id} data-testid={`row-pr-${pr.id}`}>
                    <TableCell className="font-mono">
                      <button className="underline-offset-2 hover:underline" onClick={() => setExpandedId(expandedId === pr.id ? null : pr.id)} data-testid={`button-expand-pr-${pr.id}`}>
                        {pr.prNumber}
                      </button>
                    </TableCell>
                    <TableCell className="capitalize">{pr.type}</TableCell>
                    <TableCell>{pr.purpose}</TableCell>
                    <TableCell>{pr.requestedBy}</TableCell>
                    <TableCell><Badge variant={prStatusVariant[pr.status]}>{titleCase(pr.status)}</Badge>{openChange(pr.changes) && <span className="mt-0.5 block text-xs text-amber-700 dark:text-amber-400">Changed, order on hold</span>}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end items-center gap-1">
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
                          canAdjust ? (
                            <ReasonDialog
                              title={`Cancel ${pr.prNumber}?`}
                              label="Reason for cancellation"
                              confirmLabel="Confirm cancellation"
                              onConfirm={(reason) => cancelPr.mutate({ id: pr.id, reason })}
                              trigger={<Button size="icon" variant="ghost" title="Cancel" data-testid={`button-cancel-pr-${pr.id}`}><Ban className="h-4 w-4" /></Button>}
                            />
                          ) : (
                            <Button size="icon" variant="ghost" disabled title="Requires the 'adjust inventory' right" data-testid={`button-cancel-pr-${pr.id}`}><Lock className="h-4 w-4" /></Button>
                          )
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
type PoLineForm = { itemId: string; description: string; quantity: string; unitOfMeasure: string; unitCost: string };

function NewPoDialog({ items, suppliers, accounts }: { items: InventoryItem[]; suppliers: Supplier[]; accounts: ChartOfAccount[] }) {
  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [type, setType] = useState<"stock" | "direct">("stock");
  const [payableAccountId, setPayableAccountId] = useState("");
  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<PoLineForm[]>([{ itemId: "", description: "", quantity: "", unitOfMeasure: "", unitCost: "" }]);
  const offered = useOrderAccounts(open, payableAccountId, setPayableAccountId);
  const { toast } = useToast();

  const updateLine = (idx: number, patch: Partial<PoLineForm>) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const mutation = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/purchasing/orders", {
      supplierId: Number(supplierId),
      type,
      payableAccountId: Number(payableAccountId),
      expenseAccountId: type === "direct" ? Number(expenseAccountId) : undefined,
      notes: notes || undefined,
      lines: lines.filter((l) => l.description).map((l) => ({
        itemId: l.itemId && l.itemId !== "none" ? Number(l.itemId) : undefined,
        description: l.description,
        quantity: Number(l.quantity) || 0,
        unitOfMeasure: l.unitOfMeasure || undefined,
        unitCost: Number(l.unitCost) || 0,
        lineTotal: (Number(l.quantity) || 0) * (Number(l.unitCost) || 0),
      })),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] });
      toast({ title: "Purchase order created as draft" });
      setOpen(false);
      setSupplierId(""); setType("stock"); setPayableAccountId(""); setExpenseAccountId(""); setNotes("");
      setLines([{ itemId: "", description: "", quantity: "", unitOfMeasure: "", unitCost: "" }]);
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const canSubmit = supplierId && payableAccountId && (type !== "direct" || expenseAccountId) && lines.some((l) => l.description)
    && (type === "direct" || lines.filter((l) => l.description).every((l) => items.some((i) => String(i.id) === l.itemId && i.glAssetAccountId)));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="outline" data-testid="button-new-po"><Plus className="h-4 w-4 mr-1" /> New purchase order</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-3xl">
        <DialogHeader><DialogTitle>New purchase order</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium">Supplier</label>
              <Select value={supplierId} onValueChange={(v) => { setSupplierId(v); usualAccounts(suppliers.find((s) => String(s.id) === v), offered, setPayableAccountId, setExpenseAccountId); }}>
                <SelectTrigger data-testid="select-po-supplier"><SelectValue placeholder="Select supplier" /></SelectTrigger>
                <SelectContent>{suppliers.filter((s) => s.active && supplies(s.supplierType, type)).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
              </Select>
              <LeadTime supplier={suppliers.find((s) => String(s.id) === supplierId)} />
            </div>
            <div>
              <label className="text-sm font-medium">Type</label>
              <Select value={type} onValueChange={(v) => { setType(v as "stock" | "direct"); if (!supplies(suppliers.find((s) => String(s.id) === supplierId)?.supplierType, v)) setSupplierId(""); }}>
                <SelectTrigger data-testid="select-po-type"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="stock">Stock</SelectItem><SelectItem value="direct">Direct expense</SelectItem></SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium">Payable account</label>
              {offered.payable.length === 1 ? <Input readOnly value={`${offered.payable[0].code} — ${offered.payable[0].name}`} data-testid="text-po-payable" /> : <Select value={payableAccountId} onValueChange={setPayableAccountId}>
                <SelectTrigger data-testid="select-po-payable"><SelectValue placeholder="Select account" /></SelectTrigger>
                <SelectContent>{offered.payable.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
              </Select>}
            </div>
            {type === "direct" && (
              <div>
                <label className="text-sm font-medium">Expense account</label>
                <Select value={expenseAccountId} onValueChange={setExpenseAccountId}>
                  <SelectTrigger data-testid="select-po-expense"><SelectValue placeholder="Select account" /></SelectTrigger>
                  <SelectContent>{offered.expense.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
          </div>
          <div className="space-y-2">
            {lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-[0.85fr_0.7fr_1.6fr_auto] sm:grid-cols-[2fr_1.5fr_1fr_1fr_1fr_auto] gap-2 items-start">
                <Select value={line.itemId} onValueChange={(v) => updateLine(idx, { itemId: v })}>
                  <SelectTrigger className="col-span-full sm:col-span-1" data-testid={`select-po-line-item-${idx}`}><SelectValue placeholder={type === "stock" ? "Choose the item" : "Catalogue item (optional)"} /></SelectTrigger>
                  <SelectContent>
                    {type === "direct" && <SelectItem value="none">None (custom description)</SelectItem>}
                    {items.map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.code} — {i.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input placeholder="Description" value={line.description} onChange={(e) => updateLine(idx, { description: e.target.value })} className="col-span-full sm:col-span-1" data-testid={`input-po-line-desc-${idx}`} />
                <Input type="number" className="px-2 sm:px-3" placeholder="Qty" value={line.quantity} onChange={(e) => updateLine(idx, { quantity: e.target.value })} data-testid={`input-po-line-qty-${idx}`} />
                <Input placeholder="Unit" value={line.unitOfMeasure} onChange={(e) => updateLine(idx, { unitOfMeasure: e.target.value })} data-testid={`input-po-line-unit-${idx}`} />
                <Input type="number" className="px-2 sm:px-3" placeholder="Unit cost" value={line.unitCost} onChange={(e) => updateLine(idx, { unitCost: e.target.value })} data-testid={`input-po-line-cost-${idx}`} />
                <Button variant="ghost" size="icon" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))} disabled={lines.length <= 1} data-testid={`button-remove-po-line-${idx}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
                {type === "stock" && <LineAccount idx={idx} itemId={line.itemId} item={items.find((i) => String(i.id) === line.itemId)} accounts={accounts} />}
              </div>
            ))}
            <Button variant="outline" size="sm" onClick={() => setLines((prev) => [...prev, { itemId: "", description: "", quantity: "", unitOfMeasure: "", unitCost: "" }])} data-testid="button-add-po-line">
              <Plus className="h-4 w-4 mr-1" /> Add line
            </Button>
          </div>
          <Textarea placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="input-po-notes" />
        </div>
        <DialogFooter>
          <Button onClick={() => mutation.mutate()} disabled={!canSubmit || mutation.isPending} data-testid="button-save-po">
            {mutation.isPending ? "Saving..." : "Create draft order"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReceiveGoodsDialog({ po, stores, trigger }: { po: PurchaseOrder; stores: Store[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [storeId, setStoreId] = useState("");
  const [notes, setNotes] = useState("");
  const { toast } = useToast();
  const { data: lines = [] } = useQuery<PurchaseOrderLine[]>({ queryKey: [`/api/purchasing/orders/${po.id}/lines`], enabled: open });
  const [receipts, setReceipts] = useState<Record<number, { quantityReceived: string; unitCost: string }>>({});

  const outstanding = (l: PurchaseOrderLine) => Math.round((l.quantity - l.quantityReceived) * 1000) / 1000;

  const mutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/purchasing/orders/${po.id}/receive`, {
      storeId: Number(storeId),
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
      toast({ title: "Goods received into stock" });
      setOpen(false); setStoreId(""); setNotes(""); setReceipts({});
    },
    onError: (err: Error) => toast({ title: "Couldn't receive goods", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const hasAnyQty = Object.values(receipts).some((r) => Number(r.quantityReceived) > 0);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-3xl">
        <DialogHeader><DialogTitle>Receive goods — {po.poNumber}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="text-sm font-medium">Receiving store</label>
            <Select value={storeId} onValueChange={setStoreId}>
              <SelectTrigger data-testid="select-receive-store"><SelectValue placeholder="Select store" /></SelectTrigger>
              <SelectContent>{stores.filter((s) => s.active).map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow><TableHead>Description</TableHead><TableHead className="text-right">Outstanding</TableHead><TableHead className="text-right">Qty received</TableHead><TableHead className="text-right">Unit cost</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {lines.map((l) => (
                  <TableRow key={l.id} data-testid={`row-receive-line-${l.id}`}>
                    <TableCell>{l.description}</TableCell>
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
          <Button onClick={() => mutation.mutate()} disabled={!storeId || !hasAnyQty || mutation.isPending} data-testid="button-confirm-receive">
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
      {po.prNumber && <p className="px-3 pt-2 text-sm text-muted-foreground">From requisition {po.prNumber}</p>}
      {po.cancelReason && <p className="px-3 pt-2 text-sm" data-testid={`text-po-cancelled-${po.id}`}>{closed ? "Balance cancelled" : "Cancelled"}{po.cancelledBy ? ` by ${po.cancelledBy}` : ""}{po.cancelledAt ? ` on ${new Date(po.cancelledAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}` : ""}: {po.cancelReason}</p>}
      <Table>
        <TableHeader><TableRow><TableHead>Description</TableHead><TableHead className="text-right">Qty</TableHead><TableHead className="text-right">Received</TableHead>{closed && <TableHead className="text-right">Cancelled</TableHead>}<TableHead className="text-right">Unit cost</TableHead><TableHead className="text-right">Line total</TableHead></TableRow></TableHeader>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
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

function CancelOrder({ po, canAdjust }: { po: Order; canAdjust: boolean }) {
  const { toast } = useToast();
  const part = po.status === "partially_received", label = part ? "Cancel balance" : "Cancel";
  const cancel = useMutation({
    mutationFn: (reason: string) => apiRequest("POST", `/api/purchasing/orders/${po.id}/cancel`, { reason }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: part ? "Balance cancelled" : "Purchase order cancelled" }); },
    onError: (err: Error) => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: "Couldn't cancel", description: extractErrorMessage(err.message), variant: "destructive" }); },
  });
  if (!canAdjust) return <Button size="sm" variant="ghost" disabled title="Requires the 'adjust inventory' right" data-testid={`button-cancel-po-${po.id}`}><Lock className="h-3.5 w-3.5 mr-1" /> {label}</Button>;
  return (
    <ReasonDialog title={part ? `Cancel the balance of ${po.poNumber}?` : `Cancel ${po.poNumber}?`} label="Reason for cancellation" confirmLabel="Confirm cancellation"
      note={part ? `Not coming: ${po.outstanding}. What was received stays in stock and still has to be paid for.` : "Nothing has been received, so stock and accounts don't change."}
      onConfirm={(reason) => cancel.mutate(reason.trim())}
      trigger={<Button size="sm" variant="ghost" disabled={cancel.isPending} data-testid={`button-cancel-po-${po.id}`}>{label}</Button>} />
  );
}

function LateBanner({ orders, onShow }: { orders: Order[]; onShow?: () => void }) {
  const late = orders.filter((o) => o.daysLeft != null && o.daysLeft < 0);
  if (!late.length) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-2 text-sm text-destructive" data-testid="banner-late-deliveries">
      <span className="font-medium">{late.length === 1 ? `${late[0].poNumber} from ${late[0].supplierName} is overdue` : `${late.length} deliveries are overdue`}</span>
      {onShow && <Button size="sm" variant="outline" className="text-foreground" onClick={onShow} data-testid="button-show-late">Show deliveries</Button>}
    </div>
  );
}

function PurchaseOrdersTab({ canAdjust }: { canAdjust: boolean }) {
  const { toast } = useToast();
  const { data: orders = [], isLoading } = useQuery<Order[]>({ queryKey: ["/api/purchasing/orders"] });
  const { data: items = [] } = useQuery<InventoryItem[]>({ queryKey: ["/api/inventory/items"] });
  const { data: suppliers = [] } = useQuery<Supplier[]>({ queryKey: ["/api/purchasing/suppliers"] });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/purchasing/gl-accounts"] });
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const submitPo = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/purchasing/orders/${id}/submit`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: "Purchase order submitted for approval" }); },
    onError: (err: Error) => toast({ title: "Couldn't submit order", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const reviewPo = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/purchasing/orders/${id}/review`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: "Purchase order marked as reviewed" }); },
    onError: (err: Error) => toast({ title: "Couldn't review order", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const approvePo = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/purchasing/orders/${id}/approve`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: "Approved. The order is now on order." }); },
    onError: (err: Error) => toast({ title: "Couldn't approve order", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const rejectPo = useMutation({
    mutationFn: ({ id, reason }: { id: number; reason: string }) => apiRequest("POST", `/api/purchasing/orders/${id}/reject`, { reason }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: "Purchase order rejected" }); },
    onError: (err: Error) => toast({ title: "Couldn't reject order", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const receiveDirect = useMutation({
    mutationFn: (id: number) => apiRequest("POST", `/api/purchasing/orders/${id}/receive-direct`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/purchasing/orders"] }); toast({ title: "Direct expense posted" }); },
    onError: (err: Error) => toast({ title: "Couldn't post direct expense", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const sorted = [...orders].sort((a, b) => b.createdAt - a.createdAt);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{orders.length} order{orders.length === 1 ? "" : "s"}</div>
        <NewPoDialog items={items} suppliers={suppliers} accounts={accounts} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading purchase orders…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No purchase orders yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>PO #</TableHead><TableHead>Supplier</TableHead><TableHead>Type</TableHead>
                <TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((po) => (
                <Fragment key={po.id}>
                  <TableRow key={po.id} data-testid={`row-po-${po.id}`}>
                    <TableCell className="font-mono">
                      <button className="underline-offset-2 hover:underline" onClick={() => setExpandedId(expandedId === po.id ? null : po.id)} data-testid={`button-expand-po-${po.id}`}>
                        {po.poNumber}
                      </button>
                    </TableCell>
                    <TableCell>{po.supplierName}</TableCell>
                    <TableCell className="capitalize">{po.type}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatKES(po.totalAmount)}</TableCell>
                    <TableCell><OrderStatus po={po} /></TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end items-center gap-1">
                        {po.status === "draft" && (
                          <Button size="sm" variant="outline" onClick={() => submitPo.mutate(po.id)} disabled={submitPo.isPending} data-testid={`button-submit-po-${po.id}`}>
                            <Send className="h-3.5 w-3.5 mr-1" /> Submit
                          </Button>
                        )}
                        {po.status === "pending_review" && !poHeld(po) && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => reviewPo.mutate(po.id)} disabled={reviewPo.isPending} data-testid={`button-review-po-${po.id}`}>
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Mark reviewed
                            </Button>
                            <ReasonDialog
                              title={`Reject ${po.poNumber}?`}
                              label="Reason for rejection"
                              confirmLabel="Reject order"
                              onConfirm={(reason) => rejectPo.mutate({ id: po.id, reason })}
                              trigger={<Button size="icon" variant="ghost" title="Reject" data-testid={`button-reject-po-${po.id}`}><Ban className="h-4 w-4" /></Button>}
                            />
                          </>
                        )}
                        {po.status === "pending_approval" && !poHeld(po) && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => approvePo.mutate(po.id)} disabled={approvePo.isPending} data-testid={`button-approve-po-${po.id}`}>
                              <CheckCircle2 className="h-3.5 w-3.5 mr-1" /> Approve
                            </Button>
                            <ReasonDialog
                              title={`Reject ${po.poNumber}?`}
                              label="Reason for rejection"
                              confirmLabel="Reject order"
                              onConfirm={(reason) => rejectPo.mutate({ id: po.id, reason })}
                              trigger={<Button size="icon" variant="ghost" title="Reject" data-testid={`button-reject-po-${po.id}`}><Ban className="h-4 w-4" /></Button>}
                            />
                          </>
                        )}
                        {(po.status === "approved" || po.status === "partially_received") && po.type === "stock" && (
                          <ReceiveGoodsDialog po={po} stores={stores} trigger={
                            <Button size="sm" variant="outline" data-testid={`button-receive-po-${po.id}`}><PackageCheck className="h-3.5 w-3.5 mr-1" /> Receive</Button>
                          } />
                        )}
                        {po.status === "approved" && po.type === "direct" && (
                          <Button size="sm" variant="outline" onClick={() => receiveDirect.mutate(po.id)} disabled={receiveDirect.isPending} data-testid={`button-receive-direct-po-${po.id}`}>
                            <FileText className="h-3.5 w-3.5 mr-1" /> Post expense
                          </Button>
                        )}
                        {PO_CANCELLABLE.includes(po.status) && <CancelOrder po={po} canAdjust={canAdjust} />}
                      </div>
                    </TableCell>
                  </TableRow>
                  {expandedId === po.id && (
                    <TableRow>
                      <TableCell colSpan={6} className="bg-muted/30">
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
  const { data: lines = [] } = useQuery<(GoodsReceiptLine & { itemName: string; itemCode: string; unit: string; value: number })[]>({ queryKey: [`/api/purchasing/goods-receipts/${grnId}/lines`] });
  if (lines.length === 0) return <div className="text-sm text-muted-foreground p-3">No lines.</div>;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">Qty received</TableHead><TableHead className="text-right">Unit cost</TableHead><TableHead className="text-right">Value</TableHead></TableRow></TableHeader>
        <TableBody>
          {lines.map((l) => (
            <TableRow key={l.id}>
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
  const waiting = orders.filter((o) => o.type === "stock" && PO_AWAITING.includes(o.status)).sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999) || a.id - b.id);
  return (
    <Card data-testid="card-awaiting-delivery">
      <div className="flex items-center justify-between gap-2 border-b border-border p-4"><h2 className="font-semibold">Awaiting delivery</h2><span className="text-sm text-muted-foreground">{waiting.length} order{waiting.length === 1 ? "" : "s"}</span></div>
      {waiting.length === 0 ? <div className="p-6 text-center text-sm text-muted-foreground">Nothing is on order. Orders appear here once approved.</div> : (
        <ul className="divide-y divide-border">{waiting.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid={`row-awaiting-${o.id}`}>
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-medium"><span className="font-mono">{o.poNumber}</span> · {o.supplierName}</p>
              <p className="line-clamp-2 break-words text-sm text-muted-foreground" title={o.outstanding}>{o.outstanding}</p>
              {o.due && <p className="text-xs text-muted-foreground">Due {loanDate(o.due)}</p>}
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
  const storeName = (id: number) => stores.find((s) => s.id === id)?.name ?? `#${id}`;
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const sorted = [...receipts].sort((a, b) => b.receivedAt - a.receivedAt);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{receipts.length} goods receipt{receipts.length === 1 ? "" : "s"}</div>
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading goods receipts…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No goods receipts yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow><TableHead>GRN #</TableHead><TableHead>PO #</TableHead><TableHead>Supplier</TableHead><TableHead>Store</TableHead><TableHead>Received by</TableHead><TableHead>Date</TableHead><TableHead>Status</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((g) => (
                <Fragment key={g.id}>
                  <TableRow key={g.id} data-testid={`row-grn-${g.id}`}>
                    <TableCell className="font-mono">
                      <button className="underline-offset-2 hover:underline" onClick={() => setExpandedId(expandedId === g.id ? null : g.id)} data-testid={`button-expand-grn-${g.id}`}>
                        {g.grnNumber}
                      </button>
                    </TableCell>
                    <TableCell className="font-mono whitespace-nowrap">{g.poNumber}</TableCell>
                    <TableCell>{g.supplierName}</TableCell>
                    <TableCell>{storeName(g.storeId)}</TableCell>
                    <TableCell>{g.receivedBy}</TableCell>
                    <TableCell>{new Date(g.receivedAt).toLocaleString("en-KE")}</TableCell>
                    <TableCell><Badge variant={g.status === "cancelled" ? "outline" : "secondary"}>{titleCase(g.status)}</Badge></TableCell>
                  </TableRow>
                  {expandedId === g.id && (
                    <TableRow>
                      <TableCell colSpan={7} className="bg-muted/30">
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
  const canAdjust = Boolean(currentUser?.isAdmin || currentUser?.canAdjustInventory);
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
        <TabsContent value="requisitions" className="mt-4"><PurchaseRequisitionsTab canAdjust={canAdjust} /></TabsContent>
        <TabsContent value="orders" className="mt-4 space-y-4"><LateBanner orders={orders} onShow={() => setPageTab("receipts")} /><PurchaseOrdersTab canAdjust={canAdjust} /></TabsContent>
        <TabsContent value="receipts" className="mt-4 space-y-4"><LateBanner orders={orders} /><AwaitingDelivery /><GoodsReceiptsTab /></TabsContent>
        <TabsContent value="suppliers" className="mt-4"><SuppliersTab canAdjust={canAdjust} /></TabsContent>
      </Tabs>
    </div>
  );
}
