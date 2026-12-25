import { useState } from "react";
import { lateText } from "@shared/loans";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowUpDown, Barcode, BookOpen, ClipboardList, FileText, MapPin, Pencil, Receipt, ShoppingCart, Truck } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { poLabel } from "@shared/orders";
import type { ItemCard } from "@shared/item-card";
import type { DefinitionListItem } from "@shared/schema";
import { amount, CardDialog, countOf, DARK_BUTTON, day, Fact, Guarded, labelOf, List, money, qty, type Screen, words } from "./card-parts";
import { errorText, ItemFormDialog } from "./item-form";
import { StockUse, type Use } from "./stock-use";

const KES = "Amounts in KES. Latest 200 records.";
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((t, r) => t + f(r), 0);
const DEAD = ["cancelled", "rejected"];

/** The ticks on the card save straight away. Taking something off sale is asked first. */
function CardUse({ c, canEdit }: { c: ItemCard; canEdit: boolean }) {
  const { toast } = useToast();
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: (u: Use) => apiRequest("PATCH", `/api/inventory/items/${c.id}`, { internalUse: u.internalUse ? 1 : 0, loanable: u.loanable ? 1 : 0 }),
    onSuccess: (_r, u) => {
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/items"] });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/shop") });
      toast(!u.internalUse ? { title: "Marked for sale", description: "Put it on sale in Hotel Shop, Items & services." } : u.loanable ? { title: "Can be loaned", description: "Each loan needs approval before issue." } : { title: "Marked for internal use" });
    },
    onError: (e: Error) => toast({ title: "Not changed", description: errorText(e.message), variant: "destructive" }),
  });
  const now = save.isPending ? save.variables : c;
  return (<>
    <StockUse id="card" internal={now.internalUse} loanable={now.loanable} disabled={!canEdit || save.isPending} onChange={(u) => (u.internalUse && c.onSale ? setAsking(true) : save.mutate(u))} />
    <AlertDialog open={asking} onOpenChange={setAsking}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Take {c.name} off sale?</AlertDialogTitle><AlertDialogDescription>It is on sale in the Hotel Shop now. Once marked for internal use, the shop can no longer sell it.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => save.mutate({ internalUse: true, loanable: false })} data-testid="button-confirm-internal">Take off sale</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>);
}

/** Where the balance sits between empty and the maximum, with the reorder level marked. */
function LevelBar({ c, low }: { c: ItemCard; low: boolean }) {
  const top = c.maxLevel ?? Math.max(c.balance, c.reorderLevel * 2);
  if (!(top > 0)) return null;
  const at = (v: number) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`;
  return (
    <div className="relative h-2 rounded-full bg-primary/15" role="img" aria-label={`Balance ${qty(c.balance)}, reorder level ${qty(c.reorderLevel)}, maximum ${c.maxLevel == null ? "not set" : qty(c.maxLevel)}`}>
      <div className={`h-full rounded-full ${low ? "bg-destructive" : "bg-primary"}`} style={{ width: at(c.balance) }} />
      {c.reorderLevel > 0 && <div className="absolute -top-1 h-4 w-0.5 rounded-full bg-foreground" style={{ left: at(c.reorderLevel) }} />}
    </div>
  );
}

export function ItemCardDialog({ start, itemId, onClose, categories, units, canEdit }: { start?: string | null; itemId: number | null; onClose: () => void; categories: DefinitionListItem[]; units: DefinitionListItem[]; canEdit: boolean }) {
  const { data: c, isError, error } = useQuery<ItemCard>({ queryKey: ["/api/inventory/items", itemId, "card"], enabled: !!itemId, staleTime: 0 });
  const unit = c ? labelOf(units, c.unit) : "";
  const low = !!c && c.active && c.balance <= Math.max(c.reorderLevel, c.minLevel ?? 0) && (c.reorderLevel > 0 || !!c.minLevel);
  const kept = c ? c.stores.filter((s) => s.balance !== 0 || s.shelf || s.bin) : [];
  const place = kept.length === 1 ? [kept[0].shelf && `Shelf ${kept[0].shelf}`, kept[0].bin && `Bin ${kept[0].bin}`].filter(Boolean).join(", ") : "";
  const warning = !c ? "" : !c.gl.assetId ? "No stock account. Set one in Edit item, GL mapping." : c.cost <= 0 ? "No purchase cost. Issues go out at zero." : "";

  const screens: Screen[] = !c ? [] : [
    { key: "orders", main: true, label: "PO history", icon: ShoppingCart, ...countOf(c.purchaseOrders), note: `${KES} Totals leave out cancelled and rejected orders.`, body: <Guarded data={c.purchaseOrders} when={(r) => r.at} totals={(l) => { const k = l.filter((r) => !DEAD.includes(r.status)); return [["Ordered", qty(sum(k, (r) => r.quantity))], ["Received", qty(sum(k, (r) => r.received))], ["Order value", amount(sum(k, (r) => r.quantity * r.unitCost))]]; }} find={(r) => `${r.number} ${r.supplier} ${poLabel(r.status)}`} empty="No purchase orders for this item." cols={[["Order", (r) => r.number], ["Date", (r) => day(r.at)], ["Supplier", (r) => r.supplier ?? "—"], ["Status", (r) => poLabel(r.status)], ["Ordered", (r) => qty(r.quantity), true], ["Received", (r) => qty(r.received), true], ["Unit cost", (r) => amount(r.unitCost), true]]} /> },
    { key: "purchases", label: "Goods received", icon: Truck, ...countOf(c.purchases), note: KES, body: <Guarded data={c.purchases} when={(r) => r.at} find={(r) => `${r.number} ${r.supplier} ${r.order} ${r.store}`} empty="Nothing received yet." cols={[["Goods receipt", (r) => r.number], ["Date", (r) => day(r.at)], ["Supplier", (r) => r.supplier ?? "—"], ["Order", (r) => r.order ?? "—"], ["Store", (r) => r.store], ["Quantity", (r) => qty(r.quantity), true], ["Unit cost", (r) => amount(r.unitCost), true]]} /> },
    { key: "requisitions", label: "Purchase requisitions", icon: FileText, ...countOf(c.purchaseRequisitions), note: KES, body: <Guarded data={c.purchaseRequisitions} when={(r) => r.at} find={(r) => `${r.number} ${r.by} ${r.status}`} empty="No purchase requisitions for this item." cols={[["Requisition", (r) => r.number], ["Date", (r) => day(r.at)], ["Requested by", (r) => r.by], ["Status", (r) => words(r.status)], ["Quantity", (r) => qty(r.quantity), true], ["Estimated cost", (r) => amount(r.unitCost), true]]} /> },
    { key: "sales", main: true, label: "Sales history", icon: Receipt, ...countOf(c.sales), note: `${KES} Totals leave out voided sales.`, body: <Guarded data={c.sales} when={(r) => r.at} totals={(l) => { const k = l.filter((r) => !r.voided), a = sum(k, (r) => r.amount); return [["Sold", qty(sum(k, (r) => r.quantity))], ["Amount", amount(a)], ["Profit", amount(a - sum(k, (r) => r.quantity * r.cost))]]; }} find={(r) => `${r.number} ${r.customer ?? "walk-in"}`} empty="No shop sales yet." cols={[["Sale", (r) => (r.voided ? `${r.number} (voided)` : r.number)], ["Date", (r) => day(r.at)], ["Customer", (r) => r.customer || "Walk-in"], ["Quantity", (r) => qty(r.quantity), true], ["Price", (r) => amount(r.price), true], ["Purchase cost", (r) => amount(r.cost), true], ["Amount", (r) => amount(r.amount), true]]} /> },
    { key: "internal", main: true, label: "Internal issue history", icon: ClipboardList, ...countOf(c.internal), note: `Issued at purchase cost, loans included. ${KES}`, body: <Guarded data={c.internal} when={(r) => r.at} totals={(l) => [["Requested", qty(sum(l, (r) => r.requested))], ["Issued", qty(sum(l, (r) => r.issued))], ["Value issued", amount(sum(l, (r) => r.issued * (r.unitCost ?? 0)))]]} find={(r) => `${r.number} ${r.department} ${r.by} ${r.store} ${r.status}`} empty="No internal requisitions for this item." cols={[["Requisition", (r) => r.number], ["Date", (r) => day(r.at)], ["For", (r) => r.department ?? r.by], ["Store", (r) => r.store], ["Status", (r) => (r.type !== "loan" ? words(r.status) : r.status !== "issued" ? `${words(r.status)} (loan)` : r.issued > r.returned ? `${qty(r.issued - r.returned)} on loan${r.daysLeft == null ? "" : `, ${lateText(r.daysLeft).toLowerCase()}`}` : "Loan returned")], ["Issued", (r) => `${qty(r.issued)} of ${qty(r.requested)}`, true], ["Purchase cost", (r) => amount(r.unitCost), true], ["Value", (r) => (r.unitCost == null ? "—" : amount(r.unitCost * r.issued)), true]]} /> },
    { key: "movements", label: "Movements", icon: ArrowUpDown, ...countOf(c.movements), note: KES, body: <Guarded data={c.movements} when={(r) => r.at} find={(r) => `${r.store} ${words(r.type)} ${r.by}`} empty="No stock movements yet." cols={[["Movement", (r) => words(r.type)], ["Date", (r) => day(r.at)], ["Store", (r) => r.store], ["By", (r) => r.by], ["Unit cost", (r) => amount(r.unitCost), true], ["Quantity", (r) => `${r.in ? "+" : "−"}${qty(r.quantity)}`, true], ["Balance", (r) => qty(r.balance), true]]} /> },
    { key: "stores", label: "Stores & bins", icon: MapPin, count: kept.length, body: <List rows={[...kept, ...c.stores.filter((s) => !kept.includes(s))]} find={(s) => `${s.store} ${s.shelf} ${s.bin}`} empty="No stores available to you." cols={[["Store", (s) => s.store], ["Shelf", (s) => (s.shelf ? `Shelf ${s.shelf}` : "—")], ["Bin", (s) => (s.bin ? `Bin ${s.bin}` : "—")], ["Balance", (s) => qty(s.balance), true]]} /> },
    { key: "gl", label: "GL mapping", icon: BookOpen, small: true, body: (
      <dl className="grid gap-5 py-2 sm:grid-cols-2">
        <Fact label="Stock account">{c.gl.asset ?? "Not set"}</Fact>
        <Fact label="Internal issue account" sub="Charged at purchase cost">{c.gl.expense ?? "The requisition's account"}</Fact>
        <Fact label="Cost of sales account" sub={!c.gl.cogs && c.gl.shopCogs ? "From Shop setup" : undefined}>{c.gl.cogs ?? c.gl.shopCogs ?? "Not set"}</Fact>
        <Fact label="Sales income account" sub="From Settings">{c.gl.income ?? "Not set"}</Fact>
      </dl>) },
    { key: "codes", label: "Codes & notes", icon: Barcode, small: true, count: c.codes.length + (c.barcode ? 1 : 0), body: (
      <div className="space-y-5 py-2">
        <dl className="grid grid-cols-2 gap-5 sm:grid-cols-3"><Fact label="Stock code">{c.code}</Fact><Fact label="Main barcode">{c.barcode ?? "—"}</Fact>{c.codes.map((x, i) => <Fact key={i} label={x.kind}>{x.code}</Fact>)}</dl>
        {c.notes && <p className="line-clamp-6 whitespace-pre-wrap text-sm text-muted-foreground">{c.notes}</p>}
      </div>) },
  ];

  return (
    <CardDialog key={`${itemId ?? 0}-${start ?? ""}`} start={start} open={!!itemId} onClose={onClose} testId="dialog-item-card" name={c?.name ?? "Item card"} sub={c ? `${c.code} · ${labelOf(categories, c.category, "No category")}` : ""}
      waiting={c ? undefined : isError ? errorText((error as Error).message) : "Loading…"}
      badges={c && <>{!c.active && <Badge variant="secondary">Inactive</Badge>}{low && <Badge variant="destructive">Low stock</Badge>}{c.overdue > 0 && <Badge variant="destructive" data-testid="badge-loan-overdue">{qty(c.overdue)} overdue</Badge>}{c.maxLevel != null && c.balance > c.maxLevel && <Badge variant="secondary">Above maximum</Badge>}</>}
      screens={screens}
      face={c && (
        <>
          <div className="space-y-2.5">
            <div className="flex items-end justify-between gap-4">
              <div className="min-w-0" data-testid="card-balance"><div className="text-xs text-muted-foreground">Balance</div><div className="truncate text-3xl font-semibold leading-tight tabular-nums">{qty(c.balance)} <span className="text-base font-normal text-muted-foreground">{unit}{c.onLoan > 0 && ` · ${qty(c.onLoan)} on loan`}</span></div></div>
              <div className="shrink-0 text-right" data-testid="card-price"><div className="text-xs text-muted-foreground">Selling price</div><div className="text-xl font-semibold tabular-nums">{c.internalUse ? "Not for sale" : money(c.sellingPrice)}</div></div>
            </div>
            <LevelBar c={c} low={low} />
            <div className="flex justify-between gap-2 text-xs tabular-nums text-muted-foreground"><span>Min {c.minLevel == null ? "not set" : qty(c.minLevel)}</span><span>Reorder at {qty(c.reorderLevel)}</span><span>Max {c.maxLevel == null ? "not set" : qty(c.maxLevel)}</span></div>
          </div>
          <CardUse c={c} canEdit={canEdit} />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border/70 pt-3 sm:grid-cols-4">
            <Fact id="last-purchase" label="Last purchase" sub={c.lastPurchase ? day(c.lastPurchase.at) : undefined}>{c.lastPurchase ? money(c.lastPurchase.price) : "None yet"}</Fact>
            <Fact id="last-sale" label="Last sale" sub={c.lastSale ? day(c.lastSale.at) : undefined}>{c.lastSale ? money(c.lastSale.price) : "None yet"}</Fact>
            <Fact id="value" label="Stock value" sub={`Cost ${money(c.cost)}`}>{money(c.value)}</Fact>
            <Fact id="location" label="Location" sub={place || undefined}>{kept.length === 0 ? "Not set" : kept.length === 1 ? kept[0].store : `${kept.length} stores`}</Fact>
          </dl>
          {warning && <p className="rounded-md bg-destructive/10 px-3 py-0.5 text-xs text-destructive">{warning}</p>}
        </>
      )}
      action={c && canEdit && <ItemFormDialog itemId={c.id} categories={categories} units={units} trigger={<Button size="sm" variant="outline" className={DARK_BUTTON} data-testid="button-card-edit"><Pencil className="mr-1 h-4 w-4" /> Edit item</Button>} />}
    />
  );
}
