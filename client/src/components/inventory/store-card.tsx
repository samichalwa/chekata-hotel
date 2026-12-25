import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { StoreCard } from "@shared/item-card";
import type { DefinitionListItem } from "@shared/schema";
import { day, Fact, Guarded, List, money, qty, Tile, words } from "./item-card";
import { errorText, Field, listOptions } from "./item-form";

type Lists = { types: DefinitionListItem[]; centres: DefinitionListItem[] };
type Editable = { id: number; code: string | null; name: string; type: string | null; costCentre: string | null; location: string | null; description: string | null; active: number | boolean };
const NONE = "none";

export function StoreFormDialog({ store, types, centres, trigger }: Lists & { store?: Editable; trigger: React.ReactNode }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const start = () => ({ code: store?.code ?? "", name: store?.name ?? "", type: store?.type ?? "", costCentre: store?.costCentre ?? "", location: store?.location ?? "", description: store?.description ?? "", active: store ? !!store.active : true });
  const [f, setF] = useState(start);
  useEffect(() => { if (open) { setF(start()); setProblem(""); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f, v: any) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => apiRequest(store ? "PATCH" : "POST", store ? `/api/inventory/stores/${store.id}` : "/api/inventory/stores", { ...f, active: f.active ? 1 : 0 }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/inventory/stores"] }); toast({ title: store ? "Store updated" : "Store created" }); setOpen(false); },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  const pick = (k: "type" | "costCentre", list: DefinitionListItem[], testId: string) => (
    <Select value={f[k] || NONE} onValueChange={(v) => set(k, v === NONE ? "" : v)}>
      <SelectTrigger id={`store-${k}`} data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value={NONE}>Not set</SelectItem>{listOptions(list, f[k]).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{store ? "Edit store" : "New store"}</DialogTitle><DialogDescription className="sr-only">Store ID, name, type, cost centre and location</DialogDescription></DialogHeader>
        <form className="min-w-0 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); setProblem(f.name.trim() ? "" : "Enter the store name."); if (f.name.trim()) save.mutate(); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Store ID" id="store-code" hint={store ? undefined : "Leave empty to number it automatically."}><Input id="store-code" value={f.code} onChange={(e) => set("code", e.target.value)} data-testid="input-store-code" /></Field>
            <Field label="Store name" id="store-name"><Input id="store-name" placeholder="e.g. Main Store" value={f.name} onChange={(e) => set("name", e.target.value)} data-testid="input-store-name" /></Field>
            <Field label="Store type" id="store-type">{pick("type", types, "select-store-type")}</Field>
            <Field label="Cost centre" id="store-costCentre">{pick("costCentre", centres, "select-store-cost-centre")}</Field>
          </div>
          <Field label="Location (optional)" id="store-location"><Input id="store-location" value={f.location} onChange={(e) => set("location", e.target.value)} data-testid="input-store-location" /></Field>
          <Field label="Description (optional)" id="store-description"><Textarea id="store-description" value={f.description} onChange={(e) => set("description", e.target.value)} data-testid="input-store-description" /></Field>
          <Field label="Status" id="store-active">
            <Select value={f.active ? "1" : "0"} onValueChange={(v) => set("active", v === "1")}>
              <SelectTrigger id="store-active" data-testid="select-store-active"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="1">Active</SelectItem><SelectItem value="0">Inactive</SelectItem></SelectContent>
            </Select>
          </Field>
          {problem && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="text-store-problem">{problem}</p>}
          <DialogFooter><Button type="submit" disabled={save.isPending} data-testid="button-save-store">{save.isPending ? "Saving..." : "Save store"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StoreCardDialog({ storeId, onClose, types, centres }: Lists & { storeId: number | null; onClose: () => void }) {
  const { data: c, isError, error } = useQuery<StoreCard>({ queryKey: ["/api/inventory/stores", storeId, "card"], enabled: !!storeId, staleTime: 0 });
  const { data: categories = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/inventory_category/items"], enabled: !!storeId });
  const { data: units = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/unit_of_measure/items"], enabled: !!storeId });
  const label = (list: DefinitionListItem[], v: string | null, none = "Not set") => list.find((x) => x.code === v)?.label ?? v ?? none;
  return (
    <Dialog open={!!storeId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-5xl" data-testid="dialog-store-card">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <span>{c?.name ?? "Store card"}</span>
            {c && !c.active && <Badge variant="outline">Inactive</Badge>}
            {c?.isShop && <Badge variant="secondary">Hotel Shop sells from here</Badge>}
          </DialogTitle>
          <DialogDescription>{c ? `${c.code} · ${label(types, c.type, "No store type")}` : isError ? errorText((error as Error).message) : "Loading…"}</DialogDescription>
        </DialogHeader>
        {c && (
          <div className="min-w-0 space-y-4">
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              <Tile id="store-value" label="Stock value" value={money(c.summary.value)} sub="At purchase cost" />
              <Tile id="store-items" label="Items in stock" value={qty(c.summary.items)} sub={c.summary.noCost ? `${c.summary.noCost} with no purchase cost` : "All have a purchase cost"} />
              <Tile id="store-low" label="Low stock" value={qty(c.summary.low)} sub="At or below reorder level hotel-wide" />
              <Tile id="store-last" label="Last movement" value={c.summary.lastMovement ? day(c.summary.lastMovement) : "None yet"} sub="Any stock in or out" />
            </div>
            <Tabs defaultValue="overview" className="min-w-0">
              <TabsList className="flex h-auto w-full flex-wrap justify-start">
                {[["overview", "Overview"], ["items", "Items"], ["movements", "Movements"]].map(([v, l]) => <TabsTrigger key={v} value={v} data-testid={`tab-store-${v}`}>{l}</TabsTrigger>)}
              </TabsList>
              <TabsContent value="overview" className="space-y-5 pt-2">
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Fact label="Store ID">{c.code}</Fact>
                  <Fact label="Store type">{label(types, c.type)}</Fact>
                  <Fact label="Cost centre">{label(centres, c.costCentre)}</Fact>
                  <Fact label="Location">{c.location || "Not set"}</Fact>
                </dl>
                {c.description && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{c.description}</p>}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Stock by category</h3>
                  <List rows={c.byCategory} empty="No stock in this store." cols={[["Category", (r) => label(categories, r.category, "No category")], ["Items", (r) => qty(r.items), true], ["Value", (r) => money(r.value), true]]} />
                </div>
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Last 30 days</h3>
                  <List rows={c.recent} empty="No movements in the last 30 days." cols={[["Movement", (r) => words(r.type)], ["Direction", (r) => (r.in ? "In" : "Out")], ["Entries", (r) => qty(r.entries), true], ["Value", (r) => money(r.value), true]]} />
                </div>
              </TabsContent>
              <TabsContent value="items" className="pt-2">
                <List limit={null} rows={c.items} empty="No items in this store." cols={[["Code", (r) => r.code], ["Item", (r) => <span>{r.name}{r.low && <Badge variant="destructive" className="ml-2">Low stock</Badge>}</span>], ["Category", (r) => label(categories, r.category, "—")], ["Shelf", (r) => r.shelf ?? "—"], ["Bin", (r) => r.bin ?? "—"], ["Balance", (r) => `${qty(r.balance)} ${label(units, r.unit)}`, true], ["Purchase cost", (r) => money(r.cost), true], ["Value", (r) => money(r.value), true]]} />
              </TabsContent>
              <TabsContent value="movements" className="pt-2">
                <Guarded data={c.movements} empty="No stock movements yet." cols={[["Date", (r) => day(r.at)], ["Item", (r) => r.item], ["Type", (r) => words(r.type)], ["In", (r) => (r.in ? qty(r.quantity) : ""), true], ["Out", (r) => (r.in ? "" : qty(r.quantity)), true], ["Balance", (r) => qty(r.balance), true], ["Unit cost", (r) => money(r.unitCost), true], ["By", (r) => r.by]]} />
              </TabsContent>
            </Tabs>
            <div className="flex justify-end"><StoreFormDialog store={c} types={types} centres={centres} trigger={<Button variant="outline" data-testid="button-card-edit-store"><Pencil className="mr-1 h-4 w-4" /> Edit store</Button>} /></div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
