import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { CardRows, ItemCard } from "@shared/item-card";
import type { DefinitionListItem } from "@shared/schema";
import { errorText, ItemFormDialog } from "./item-form";

export const money = (v: number | null | undefined) => (v == null ? "—" : `KES ${v.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export const qty = (v: number) => v.toLocaleString("en-KE", { maximumFractionDigits: 3 });
export const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
export const words = (s: string) => { const t = s.replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };

type Col<T> = [head: string, cell: (r: T) => React.ReactNode, right?: boolean];
export function List<T>({ rows, cols, empty, limit = 100 }: { limit?: number | null; rows: T[]; cols: Col<T>[]; empty: string }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <Table>
        <TableHeader><TableRow>{cols.map(([h, , r]) => <TableHead key={h} className={`whitespace-nowrap ${r ? "text-right" : ""}`}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{rows.map((x, i) => <TableRow key={i}>{cols.map(([h, c, r]) => <TableCell key={h} className={`whitespace-nowrap ${r ? "text-right tabular-nums" : ""}`}>{c(x)}</TableCell>)}</TableRow>)}</TableBody>
      </Table>
      {limit && rows.length >= limit && <p className="px-4 py-2 text-xs text-muted-foreground">Showing the latest 100.</p>}
    </div>
  );
}
export function Guarded<T>({ data, ...rest }: { data: CardRows<T>; cols: Col<T>[]; empty: string }) {
  return data.rows ? <List rows={data.rows} {...rest} /> : <p className="py-6 text-center text-sm text-muted-foreground">You can't see these records. {data.needs}</p>;
}
export const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words text-sm">{children}</dd></div>;
export const Tile = ({ label, value, sub, id }: { label: string; value: string; sub: string; id: string }) => (
  <div className="min-w-0 rounded-md border border-border p-3" data-testid={`card-${id}`}><div className="text-xs text-muted-foreground">{label}</div><div className="truncate text-base font-semibold tabular-nums">{value}</div><div className="text-xs text-muted-foreground">{sub}</div></div>
);

export function ItemCardDialog({ itemId, onClose, categories, units, canEdit }: { itemId: number | null; onClose: () => void; categories: DefinitionListItem[]; units: DefinitionListItem[]; canEdit: boolean }) {
  const { data: c, isError, error } = useQuery<ItemCard>({ queryKey: ["/api/inventory/items", itemId, "card"], enabled: !!itemId, staleTime: 0 });
  const label = (list: DefinitionListItem[], v: string | null) => list.find((x) => x.code === v)?.label ?? v ?? "—";
  const unit = c ? label(units, c.unit) : "";
  const low = !!c && c.active && c.balance <= Math.max(c.reorderLevel, c.minLevel ?? 0) && (c.reorderLevel > 0 || !!c.minLevel);
  return (
    <Dialog open={!!itemId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl" data-testid="dialog-item-card">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{c?.name ?? "Item card"}</span>
            {c && !c.active && <Badge variant="outline">Inactive</Badge>}
            {low && <Badge variant="destructive">Low stock</Badge>}
            {c && c.maxLevel != null && c.balance > c.maxLevel && <Badge variant="secondary">Above maximum</Badge>}
          </DialogTitle>
          <DialogDescription>{c ? `${c.code} · ${label(categories, c.category)}` : isError ? errorText((error as Error).message) : "Loading…"}</DialogDescription>
        </DialogHeader>
        {c && (
          <div className="min-w-0 space-y-4">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Tile id="balance" label="Balance" value={`${qty(c.balance)} ${unit}`} sub={`Worth ${money(c.value)} at purchase cost`} />
              <Tile id="price" label="Selling price" value={money(c.sellingPrice)} sub={c.onSale ? "On sale in the Hotel Shop" : c.inShop ? "In the Hotel Shop, not on sale" : "Not in the Hotel Shop"} />
              <Tile id="last-purchase" label="Last purchase" value={c.lastPurchase ? money(c.lastPurchase.price) : "None yet"} sub={c.lastPurchase ? day(c.lastPurchase.at) : "No goods received"} />
              <Tile id="last-sale" label="Last sale" value={c.lastSale ? money(c.lastSale.price) : "None yet"} sub={c.lastSale ? day(c.lastSale.at) : "No shop sales"} />
            </div>
            {!c.gl.assetId && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">No stock account, so goods can't be received or issued. Choose one under GL mapping in Edit item.</p>}
            {c.cost <= 0 && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">No purchase cost, so internal issues go out at zero and nothing posts to the accounts.</p>}
            <Tabs defaultValue="overview" className="min-w-0">
              <TabsList className="flex h-auto w-full flex-wrap justify-start">
                {[["overview", "Overview"], ["orders", "Purchase orders"], ["requisitions", "Requisitions"], ["purchases", "Purchases"], ["sales", "Sales"], ["movements", "Movements"], ["gl", "GL mapping"]].map(([v, l]) => <TabsTrigger key={v} value={v} data-testid={`tab-item-${v}`}>{l}</TabsTrigger>)}
              </TabsList>
              <TabsContent value="overview" className="space-y-5 pt-2">
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Fact label="Stock code">{c.code}</Fact>
                  <Fact label="Stock category">{label(categories, c.category)}</Fact>
                  <Fact label="Unit of measure">{unit}</Fact>
                  <Fact label="Purchase cost">{money(c.cost)}</Fact>
                  <Fact label="Minimum">{c.minLevel == null ? "Not set" : qty(c.minLevel)}</Fact>
                  <Fact label="Reorder level">{qty(c.reorderLevel)}</Fact>
                  <Fact label="Maximum">{c.maxLevel == null ? "Not set" : qty(c.maxLevel)}</Fact>
                  <Fact label="On order">{qty(c.onOrder)}</Fact>
                  <Fact label="Main barcode">{c.barcode ?? "—"}</Fact>
                  {c.codes.map((x, i) => <Fact key={i} label={x.kind}>{x.code}</Fact>)}
                </dl>
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Location</h3>
                  <List rows={c.stores} empty="No stores available to you." cols={[["Store", (s) => s.store], ["Shelf", (s) => s.shelf ?? "—"], ["Bin", (s) => s.bin ?? "—"], ["Balance", (s) => qty(s.balance), true]]} />
                </div>
                {c.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{c.notes}</p>}
              </TabsContent>
              <TabsContent value="orders" className="pt-2">
                <Guarded data={c.purchaseOrders} empty="No purchase orders for this item." cols={[["Order", (r) => r.number], ["Date", (r) => day(r.at)], ["Supplier", (r) => r.supplier ?? "—"], ["Status", (r) => words(r.status)], ["Ordered", (r) => qty(r.quantity), true], ["Received", (r) => qty(r.received), true], ["Unit cost", (r) => money(r.unitCost), true]]} />
              </TabsContent>
              <TabsContent value="requisitions" className="space-y-5 pt-2">
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Internal requisitions</h3>
                  <Guarded data={c.internal} empty="No internal requisitions for this item." cols={[["Requisition", (r) => r.number], ["Date", (r) => day(r.at)], ["For", (r) => r.department ?? r.by], ["Store", (r) => r.store], ["Type", (r) => words(r.type)], ["Status", (r) => words(r.status)], ["Requested", (r) => qty(r.requested), true], ["Issued", (r) => qty(r.issued), true], ["Purchase cost", (r) => money(r.unitCost), true], ["Value", (r) => (r.unitCost == null ? "—" : money(r.unitCost * r.issued)), true]]} />
                </div>
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Purchase requisitions</h3>
                  <Guarded data={c.purchaseRequisitions} empty="No purchase requisitions for this item." cols={[["Requisition", (r) => r.number], ["Date", (r) => day(r.at)], ["Requested by", (r) => r.by], ["Status", (r) => words(r.status)], ["Quantity", (r) => qty(r.quantity), true], ["Estimated cost", (r) => money(r.unitCost), true]]} />
                </div>
              </TabsContent>
              <TabsContent value="purchases" className="pt-2">
                <Guarded data={c.purchases} empty="Nothing received yet." cols={[["Goods receipt", (r) => r.number], ["Date", (r) => day(r.at)], ["Supplier", (r) => r.supplier ?? "—"], ["Order", (r) => r.order ?? "—"], ["Store", (r) => r.store], ["Quantity", (r) => qty(r.quantity), true], ["Unit cost", (r) => money(r.unitCost), true]]} />
              </TabsContent>
              <TabsContent value="sales" className="pt-2">
                <Guarded data={c.sales} empty="No shop sales yet." cols={[["Sale", (r) => r.number], ["Date", (r) => day(r.at)], ["Customer", (r) => r.customer || "Walk-in"], ["Quantity", (r) => qty(r.quantity), true], ["Price", (r) => money(r.price), true], ["Amount", (r) => money(r.amount), true], ["Purchase cost", (r) => money(r.cost), true], ["Status", (r) => (r.voided ? "Voided" : "Sold")]]} />
              </TabsContent>
              <TabsContent value="movements" className="pt-2">
                <Guarded data={c.movements} empty="No stock movements yet." cols={[["Date", (r) => day(r.at)], ["Store", (r) => r.store], ["Type", (r) => words(r.type)], ["In", (r) => (r.in ? qty(r.quantity) : ""), true], ["Out", (r) => (r.in ? "" : qty(r.quantity)), true], ["Balance", (r) => qty(r.balance), true], ["Unit cost", (r) => money(r.unitCost), true], ["By", (r) => r.by]]} />
              </TabsContent>
              <TabsContent value="gl" className="pt-2">
                <dl className="grid gap-4 sm:grid-cols-2">
                  <Fact label="Stock account">{c.gl.asset ?? "Not set"}</Fact>
                  <Fact label="Internal issue account">{c.gl.expense ?? "The requisition's account"}</Fact>
                  <Fact label="Cost of sales account">{c.gl.cogs ?? (c.gl.shopCogs ? `${c.gl.shopCogs} (from Shop setup)` : "Not set")}</Fact>
                  <Fact label="Sales income account">{c.gl.income ? `${c.gl.income} (from Settings)` : "Not set in Settings"}</Fact>
                </dl>
                <p className="mt-4 text-sm text-muted-foreground">Internal issues charge the internal issue account and credit the stock account at purchase cost, never at selling price.</p>
              </TabsContent>
            </Tabs>
            {canEdit && <div className="flex justify-end"><ItemFormDialog itemId={c.id} categories={categories} units={units} trigger={<Button variant="outline" data-testid="button-card-edit"><Pencil className="mr-1 h-4 w-4" /> Edit item</Button>} /></div>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
