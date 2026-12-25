import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowUpDown, CalendarDays, Layers, Package, Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { StoreCard } from "@shared/item-card";
import type { DefinitionListItem } from "@shared/schema";
import { amount, CardDialog, countOf, DARK_BUTTON, day, Fact, Guarded, labelOf, List, money, qty, HEAD, RecordButtons, SHEET, TITLE, type Screen, words } from "./card-parts";
import { errorText, Field, listOptions } from "./item-form";

type Lists = { types: DefinitionListItem[]; centres: DefinitionListItem[] };
type Editable = { id: number; code: string | null; name: string; type: string | null; costCentre: string | null; storekeeperUserId?: number | null; location: string | null; description: string | null; active: number | boolean };
const NONE = "none";
const RECORDS = [["items", "Items", Package], ["categories", "Stock by category", Layers], ["recent", "Last 30 days", CalendarDays], ["movements", "Movements", ArrowUpDown]] as const;

export function StoreFormDialog({ store, types, centres, trigger }: Lists & { store?: Editable; trigger: React.ReactNode }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const start = () => ({ code: store?.code ?? "", name: store?.name ?? "", type: store?.type ?? "", costCentre: store?.costCentre ?? "", storekeeperUserId: store?.storekeeperUserId ? String(store.storekeeperUserId) : "", location: store?.location ?? "", description: store?.description ?? "", active: store ? !!store.active : true });
  const [f, setF] = useState(start);
  useEffect(() => { if (open) { setF(start()); setProblem(""); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f, v: any) => setF((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => apiRequest(store ? "PATCH" : "POST", store ? `/api/inventory/stores/${store.id}` : "/api/inventory/stores", { ...f, storekeeperUserId: Number(f.storekeeperUserId) || null, active: f.active ? 1 : 0 }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/inventory/stores"] }); toast({ title: store ? "Store updated" : "Store created" }); setOpen(false); },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  const { data: keepers = [] } = useQuery<{ id: number; name: string }[]>({ queryKey: [`/api/inventory/storekeepers?storeId=${store?.id ?? 0}`], enabled: open });
  const pick = (k: "type" | "costCentre", list: DefinitionListItem[], testId: string) => (
    <Select value={f[k] || NONE} onValueChange={(v) => set(k, v === NONE ? "" : v)}>
      <SelectTrigger id={`store-${k}`} data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value={NONE}>Not set</SelectItem>{listOptions(list, f[k]).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
    </Select>
  );
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={`${SHEET} sm:max-w-2xl`}>
        <DialogHeader className={HEAD}><DialogTitle className={`${TITLE} truncate leading-snug`}>{store ? `Edit store: ${store.name}` : "New store"}</DialogTitle><DialogDescription className="sr-only">Store ID, name, type, cost centre and location</DialogDescription></DialogHeader>
        <RecordButtons screens={RECORDS} onOpen={setRecord} waiting={store ? undefined : "These open once the store is saved."} />
        {store && <StoreCardDialog storeId={record ? store.id : null} start={record} onClose={() => setRecord(null)} types={types} centres={centres} />}
        <form className="min-w-0 space-y-2.5 px-4 py-3 sm:space-y-3.5 sm:px-6 sm:py-4" noValidate onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); setProblem(f.name.trim() ? "" : "Enter the store name."); if (f.name.trim()) save.mutate(); }}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:gap-y-4">
            <Field label="Store ID" id="store-code" hint={store ? undefined : "Empty: numbered for you."}><Input id="store-code" value={f.code} onChange={(e) => set("code", e.target.value)} data-testid="input-store-code" /></Field>
            <Field label="Store name" id="store-name"><Input id="store-name" placeholder="e.g. Main Store" value={f.name} onChange={(e) => set("name", e.target.value)} data-testid="input-store-name" /></Field>
            <Field label="Store type" id="store-type">{pick("type", types, "select-store-type")}</Field>
            <Field label="Cost centre" id="store-costCentre">{pick("costCentre", centres, "select-store-cost-centre")}</Field>
          </div>
          <div className="grid grid-cols-2 gap-4">
          <Field label="Location (optional)" id="store-location"><Input id="store-location" value={f.location} onChange={(e) => set("location", e.target.value)} data-testid="input-store-location" /></Field>
          <Field label="Status" id="store-active">
            <Select value={f.active ? "1" : "0"} onValueChange={(v) => set("active", v === "1")}>
              <SelectTrigger id="store-active" data-testid="select-store-active"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="1">Active</SelectItem><SelectItem value="0">Inactive</SelectItem></SelectContent>
            </Select>
          </Field>
          </div>
          <Field label="Storekeeper" id="store-keeper" hint="Gets this store's picking slips.">
            <Select value={f.storekeeperUserId || NONE} onValueChange={(v) => set("storekeeperUserId", v === NONE ? "" : v)}>
              <SelectTrigger id="store-keeper" data-testid="select-store-keeper"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={NONE}>Everyone with the Picking slips right</SelectItem>{keepers.map((k) => <SelectItem key={k.id} value={String(k.id)}>{k.name}</SelectItem>)}{f.storekeeperUserId && !keepers.some((k) => String(k.id) === f.storekeeperUserId) && <SelectItem value={f.storekeeperUserId}>Current storekeeper (no Picking slips right)</SelectItem>}</SelectContent>
            </Select>
          </Field>
          <Field label="Description (optional)" id="store-description"><Textarea rows={1} className="min-h-0 resize-none" id="store-description" value={f.description} onChange={(e) => set("description", e.target.value)} data-testid="input-store-description" /></Field>
          {problem && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="text-store-problem">{problem}</p>}
          <DialogFooter><Button type="submit" disabled={save.isPending} data-testid="button-save-store">{save.isPending ? "Saving..." : "Save store"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StoreCardDialog({ start, storeId, onClose, types, centres }: Lists & { start?: string | null; storeId: number | null; onClose: () => void }) {
  const { data: c, isError, error } = useQuery<StoreCard>({ queryKey: ["/api/inventory/stores", storeId, "card"], enabled: !!storeId, staleTime: 0 });
  const { data: categories = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/inventory_category/items"], enabled: !!storeId });
  const { data: units = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/unit_of_measure/items"], enabled: !!storeId });
  const screens: Screen[] = !c ? [] : [
    { key: "items", main: true, label: "Items", icon: Package, count: c.items.length, note: "Value at purchase cost, in KES.", body: <List rows={c.items} find={(r) => `${r.code} ${r.name} ${labelOf(categories, r.category)} ${r.shelf} ${r.bin}`} empty="No items in this store." cols={[["Item", (r) => r.name], ["Code", (r) => r.code], ["Category", (r) => labelOf(categories, r.category)], ["Shelf", (r) => (r.shelf ? `Shelf ${r.shelf}` : "—")], ["Bin", (r) => (r.bin ? `Bin ${r.bin}` : "—")], ["Balance", (r) => <span className={r.low ? "font-medium text-destructive" : ""}>{qty(r.balance)} {labelOf(units, r.unit)}{r.low ? " (low)" : ""}</span>, true], ["Value", (r) => amount(r.value), true]]} /> },
    { key: "categories", main: true, label: "Stock by category", icon: Layers, count: c.byCategory.length, note: "Value at purchase cost, in KES.", body: <List rows={c.byCategory} empty="No stock in this store." cols={[["Category", (r) => labelOf(categories, r.category, "No category")], ["Items", (r) => qty(r.items), true], ["Value", (r) => amount(r.value), true]]} /> },
    { key: "recent", main: true, label: "Last 30 days", icon: CalendarDays, count: c.recent.length, note: "Value at the cost recorded on each movement, in KES.", body: <List rows={c.recent} empty="No movements in the last 30 days." cols={[["Movement", (r) => words(r.type)], ["Direction", (r) => (r.in ? "In" : "Out")], ["Entries", (r) => qty(r.entries), true], ["Value", (r) => amount(r.value), true]]} /> },
    { key: "movements", main: true, label: "Movements", icon: ArrowUpDown, ...countOf(c.movements), note: "Amounts in KES. Latest 200 records.", body: <Guarded data={c.movements} find={(r) => `${r.item} ${words(r.type)} ${r.by}`} empty="No stock movements yet." cols={[["Item", (r) => r.item], ["Date", (r) => day(r.at)], ["Movement", (r) => words(r.type)], ["By", (r) => r.by], ["Unit cost", (r) => amount(r.unitCost), true], ["Quantity", (r) => `${r.in ? "+" : "−"}${qty(r.quantity)}`, true], ["Balance", (r) => qty(r.balance), true]]} /> },
  ];
  return (
    <CardDialog key={`${storeId ?? 0}-${start ?? ""}`} start={start} open={!!storeId} onClose={onClose} testId="dialog-store-card" name={c?.name ?? "Store card"} sub={c ? `${c.code} · ${labelOf(types, c.type, "No store type")}` : ""}
      waiting={c ? undefined : isError ? errorText((error as Error).message) : "Loading…"}
      badges={c && <>{!c.active && <Badge variant="secondary">Inactive</Badge>}{c.isShop && <Badge variant="secondary">Hotel Shop</Badge>}</>}
      screens={screens}
      face={c && (
        <>
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0" data-testid="card-store-value"><div className="text-xs text-muted-foreground">Stock value at purchase cost</div><div className="truncate text-3xl font-semibold leading-tight tabular-nums">{money(c.summary.value)}</div></div>
            <div className="shrink-0 text-right" data-testid="card-store-items"><div className="text-xs text-muted-foreground">Items in stock</div><div className="text-xl font-semibold tabular-nums">{qty(c.summary.items)}</div></div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border/70 pt-3 sm:grid-cols-3 sm:pt-4">
            <Fact label="Store ID">{c.code}</Fact>
            <Fact label="Store type">{labelOf(types, c.type, "Not set")}</Fact>
            <Fact label="Cost centre">{labelOf(centres, c.costCentre, "Not set")}</Fact>
            <Fact label="Storekeeper">{c.storekeeper || "Not set"}</Fact>
            <Fact label="Location">{c.location || "Not set"}</Fact>
            <Fact label="Low stock"><span className={c.summary.low ? "text-destructive" : ""}>{c.summary.low ? `${c.summary.low} item${c.summary.low === 1 ? "" : "s"}` : "None"}</span></Fact>
            <Fact label="Last movement">{c.summary.lastMovement ? day(c.summary.lastMovement) : "None yet"}</Fact>
          </dl>
        </>
      )}
      action={c && <StoreFormDialog store={c} types={types} centres={centres} trigger={<Button size="sm" variant="outline" className={DARK_BUTTON} data-testid="button-card-edit-store"><Pencil className="mr-1 h-4 w-4" /> Edit store</Button>} />}
    />
  );
}
