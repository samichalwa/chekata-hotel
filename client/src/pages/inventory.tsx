import { Req } from "@/components/required";
import { usePageTab } from "@/lib/page-tab";
import { useContext, useMemo, useState } from "react";
import { LimitedTabs } from "@/lib/limited-page";
import { useQuery, useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Pencil, Trash2, Package, Warehouse, ClipboardList, ArrowUpDown } from "lucide-react";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { StoreCardDialog, StoreFormDialog } from "@/components/inventory/store-card";
import { StockTakeTab } from "@/components/inventory/stock-take";
import { ItemFormDialog } from "@/components/inventory/item-form";
import { ItemCardDialog } from "@/components/inventory/item-card";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { money } from "@/components/inventory/card-parts";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, may } from "@/hooks/use-auth";
import { parseStoreAccess } from "@shared/store-access";
import type { Store, InventoryItem, StockLedgerEntry, DefinitionListItem } from "@shared/schema";
import { ListSearch, nothingFound, useLongList } from "@/components/long-list";

type StockBalance = { itemId: number; storeId: number; balance: number };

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

// ================= Stores =================
function StoresTab({ canDelete }: { canDelete: boolean }) {
  const addStores = parseStoreAccess(useCurrentUser().data) === null;
  const { toast } = useToast();
  const { data: stores = [], isLoading } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const { data: types = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/store_type/items"] });
  const { data: centres = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/cost_centre/items"] });
  const label = (list: DefinitionListItem[], v: string | null) => list.find((x) => x.code === v)?.label ?? v ?? "—";
  const list = useLongList(stores, (s) => [s.code, s.name, s.location, label(types, s.type), label(centres, s.costCentre)]);
  const [cardId, setCardId] = useState<number | null>(null);
  const deleteStore = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/inventory/stores/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/inventory/stores"] }); toast({ title: "Store deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete store", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{list.count("store")}</div>
        <ListSearch list={list} label="Search stores" />
        {addStores && <StoreFormDialog types={types} centres={centres} trigger={<Button size="sm" data-testid="button-new-store"><Plus className="h-4 w-4 mr-1" /> Add store</Button>} />}
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading stores…</div>
      ) : stores.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">{addStores ? "No stores yet. Add the first one." : "You don't have access to any store. Ask an administrator to tick one under Store access in Users & access."}</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store ID</TableHead><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Cost centre</TableHead><TableHead>Location</TableHead>
                <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((s) => (
                <TableRow key={s.id} data-testid={`row-store-${s.id}`}>
                  <TableCell className="whitespace-nowrap font-mono">{s.code}</TableCell>
                  <TableCell className="font-medium"><button type="button" className="text-left text-primary underline-offset-4 hover:underline" onClick={() => setCardId(s.id)} data-testid={`button-store-card-${s.id}`}>{s.name}</button></TableCell>
                  <TableCell>{label(types, s.type)}</TableCell>
                  <TableCell>{label(centres, s.costCentre)}</TableCell>
                  <TableCell>{s.location || "—"}</TableCell>
                  <TableCell><Badge variant={s.active ? "secondary" : "outline"}>{s.active ? "Active" : "Inactive"}</Badge></TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => setCardId(s.id)} data-testid={`button-open-store-${s.id}`}>Card</Button>
                      <StoreFormDialog store={s} types={types} centres={centres} trigger={<Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-store-${s.id}`}><Pencil className="h-4 w-4" /></Button>} />
                      {canDelete ? (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-store-${s.id}`}><Trash2 className="h-4 w-4" /></Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Delete {s.name}?</AlertDialogTitle>
                              <AlertDialogDescription>This removes the store record.</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction onClick={() => deleteStore.mutate(s.id)}>Delete</AlertDialogAction>
                            </AlertDialogFooter>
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
      <StoreCardDialog storeId={cardId} onClose={() => setCardId(null)} types={types} centres={centres} />
    </Card>
  );
}

// ================= Items =================

function ItemsTab({ canDelete }: { canDelete: boolean }) {
  const { toast } = useToast();
  const { data: items = [], isLoading } = useQuery<(InventoryItem & { otherCodes?: string[] })[]>({ queryKey: ["/api/inventory/items"] });
  const { data: categories = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/inventory_category/items"] });
  const { data: units = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/unit_of_measure/items"] });
  const categoryLabel = (code: string | null) => categories.find((c) => c.code === code)?.label ?? code ?? "—";
  const { data: balances = [] } = useQuery<StockBalance[]>({ queryKey: ["/api/inventory/stock-balances"] });
  const [find, setFind] = useState("");
  const [use, setUse] = useState("all");
  const [cardId, setCardId] = useState<number | null>(null);
  const onHand = (id: number) => Math.round(balances.filter((b) => b.itemId === id).reduce((t, b) => t + b.balance, 0) * 1000) / 1000;
  const words = find.trim().toLowerCase();
  const shown = items.filter((i) => (use === "all" || (use === "loan" ? !!i.loanable : !!i.internalUse === (use === "internal"))) && (!words || [i.code, i.name, i.barcode, ...(i.otherCodes ?? [])].some((x) => x?.toLowerCase().includes(words))));
  const deleteItem = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/inventory/items/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/inventory/items"] }); toast({ title: "Item deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete item", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <Input className="w-full sm:max-w-xs" type="search" placeholder="Search name, code or barcode" aria-label="Search items" value={find} onChange={(e) => setFind(e.target.value)} data-testid="input-search-items" />
          <Select value={use} onValueChange={setUse}>
            <SelectTrigger className="w-44" aria-label="Show stock for" data-testid="select-item-use"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All stock</SelectItem><SelectItem value="sale">For sale</SelectItem><SelectItem value="internal">Internal use</SelectItem><SelectItem value="loan">Can be loaned</SelectItem></SelectContent>
          </Select>
          <div className="text-sm text-muted-foreground">{shown.length} item{shown.length === 1 ? "" : "s"}</div>
        </div>
        <ItemFormDialog categories={categories} units={units} trigger={<Button size="sm" data-testid="button-new-item"><Plus className="h-4 w-4 mr-1" /> Add item</Button>} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading items…</div>
      ) : items.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No inventory items yet. Add the first one.</div>
      ) : shown.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No item matches.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Category</TableHead><TableHead>Use</TableHead>
                <TableHead>Unit</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="text-right">Reorder level</TableHead>
                <TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((it) => (
                <TableRow key={it.id} data-testid={`row-item-${it.id}`}>
                  <TableCell className="font-mono">{it.code}</TableCell>
                  <TableCell className="font-medium"><button type="button" className="text-left text-primary underline-offset-4 hover:underline" onClick={() => setCardId(it.id)} data-testid={`button-item-card-${it.id}`}>{it.name}</button></TableCell>
                  <TableCell>{categoryLabel(it.category)}</TableCell>
                  <TableCell className="whitespace-nowrap" data-testid={`text-item-use-${it.id}`}>{it.loanable ? "Internal use, loan" : it.internalUse ? "Internal use" : "For sale"}</TableCell>
                  <TableCell>{it.unitOfMeasure}</TableCell>
                  <TableCell className="text-right tabular-nums">{onHand(it.id)}</TableCell>
                  <TableCell className="text-right tabular-nums">{it.reorderLevel}</TableCell>
                  <TableCell><Badge variant={it.active ? "secondary" : "outline"}>{it.active ? "Active" : "Inactive"}</Badge></TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => setCardId(it.id)} data-testid={`button-open-card-${it.id}`}>Card</Button>
                      <ItemFormDialog itemId={it.id} categories={categories} units={units} trigger={<Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-item-${it.id}`}><Pencil className="h-4 w-4" /></Button>} />
                      {canDelete ? (
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-item-${it.id}`}><Trash2 className="h-4 w-4" /></Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Delete {it.name}?</AlertDialogTitle>
                              <AlertDialogDescription>This removes the inventory item record.</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction onClick={() => deleteItem.mutate(it.id)}>Delete</AlertDialogAction>
                            </AlertDialogFooter>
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
      <ItemCardDialog itemId={cardId} onClose={() => setCardId(null)} categories={categories} units={units} canEdit />
    </Card>
  );
}

// ================= Stock Balances =================
function StockBalancesTab() {
  const { data: items = [] } = useQuery<InventoryItem[]>({ queryKey: ["/api/inventory/items"] });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const { data: balances = [], isLoading } = useQuery<StockBalance[]>({ queryKey: ["/api/inventory/stock-balances"] });
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]), storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores]);
  const itemName = (id: number) => itemById.get(id)?.name ?? `#${id}`;
  const itemCode = (id: number) => itemById.get(id)?.code ?? "—";
  const storeName = (id: number) => storeById.get(id)?.name ?? `#${id}`;
  const { data: categories = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/inventory_category/items"] });
  const { data: units = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/unit_of_measure/items"] });
  const tabs = useContext(LimitedTabs);
  const [cardId, setCardId] = useState<number | null>(null);
  const nonZero = balances.filter((b) => b.balance !== 0);
  const list = useLongList(nonZero, (b) => [itemCode(b.itemId), itemName(b.itemId), storeName(b.storeId)]);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{list.count("balance")} across all stores</div>
        <ListSearch list={list} label="Search balances" />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading stock balances…</div>
      ) : nonZero.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No stock on hand yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow><TableHead>Item</TableHead><TableHead>Store</TableHead><TableHead className="text-right">Balance</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((b) => (
                <TableRow key={`${b.itemId}-${b.storeId}`} data-testid={`row-balance-${b.itemId}-${b.storeId}`}>
                  <TableCell className="font-medium"><button type="button" className="text-left text-primary underline-offset-4 hover:underline" onClick={() => setCardId(b.itemId)} data-testid={`button-balance-card-${b.itemId}-${b.storeId}`}>{itemCode(b.itemId)} — {itemName(b.itemId)}</button></TableCell>
                  <TableCell>{storeName(b.storeId)}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.balance}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <ItemCardDialog itemId={cardId} onClose={() => setCardId(null)} categories={categories} units={units} canEdit={!tabs || tabs.includes("items")} />
    </Card>
  );
}

// ================= Stock Ledger =================
function StockLedgerTab() {
  const { data: items = [] } = useQuery<InventoryItem[]>({ queryKey: ["/api/inventory/items"] });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const [itemFilter, setItemFilter] = useState<string>("all");
  const [storeFilter, setStoreFilter] = useState<string>("all");
  const params = new URLSearchParams();
  if (itemFilter !== "all") params.set("itemId", itemFilter);
  if (storeFilter !== "all") params.set("storeId", storeFilter);
  const qs = params.toString();
  const { data: entries = [], isLoading } = useQuery<StockLedgerEntry[]>({
    queryKey: ["/api/inventory/stock-ledger", itemFilter, storeFilter],
    queryFn: () => fetch(`/api/inventory/stock-ledger${qs ? `?${qs}` : ""}`, { credentials: "include" }).then((r) => r.json()),
  });
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]), storeById = useMemo(() => new Map(stores.map((s) => [s.id, s])), [stores]);
  const itemName = (id: number) => itemById.get(id)?.name ?? `#${id}`;
  const storeName = (id: number) => storeById.get(id)?.name ?? `#${id}`;
  const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
  const list = useLongList(sorted, (e) => [itemName(e.itemId), storeName(e.storeId), e.transactionType.replace(/_/g, " "), e.createdBy, e.notes]);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 p-4 border-b border-border">
        <Select value={itemFilter} onValueChange={setItemFilter}>
          <SelectTrigger className="w-full sm:w-56" data-testid="select-ledger-item-filter"><SelectValue placeholder="All items" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All items</SelectItem>
            {items.map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.code} — {i.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={storeFilter} onValueChange={setStoreFilter}>
          <SelectTrigger className="w-full sm:w-48" data-testid="select-ledger-store-filter"><SelectValue placeholder="All stores" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All stores</SelectItem>
            {stores.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <ListSearch list={list} label="Search stock movements" className="order-none sm:mr-0" />
        <span className="text-sm text-muted-foreground">{list.count("movement")}</span>
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading stock ledger…</div>
      ) : sorted.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No stock movements match these filters.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead><TableHead>Item</TableHead><TableHead>Store</TableHead>
                <TableHead>Type</TableHead><TableHead>Direction</TableHead><TableHead className="text-right">Quantity</TableHead>
                <TableHead className="text-right">Balance after</TableHead><TableHead>By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {nothingFound(list)}
              {list.matches.map((e) => (
                <TableRow key={e.id} data-testid={`row-ledger-${e.id}`}>
                  <TableCell>{new Date(e.createdAt).toLocaleString("en-KE")}</TableCell>
                  <TableCell>{itemName(e.itemId)}</TableCell>
                  <TableCell>{storeName(e.storeId)}</TableCell>
                  <TableCell className="capitalize">{e.transactionType.replace(/_/g, " ")}</TableCell>
                  <TableCell>
                    <Badge variant={e.direction === "in" ? "secondary" : "outline"}>{e.direction === "in" ? "In" : "Out"}</Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{e.quantity}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.balanceAfter}</TableCell>
                  <TableCell>{e.createdBy}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Stock Adjustment =================
const adjustmentFormSchema = z.object({
  itemId: z.number().min(1, "Item is required"),
  storeId: z.number().min(1, "Store is required"),
  direction: z.enum(["in", "out"]),
  quantity: z.number().positive("Quantity must be greater than zero"),
  notes: z.string().optional().nullable(),
});

function StockAdjustmentDialog({ items, stores }: { items: InventoryItem[]; stores: Store[] }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<z.input<typeof adjustmentFormSchema>, any, z.output<typeof adjustmentFormSchema>>({
    resolver: zodResolver(adjustmentFormSchema),
    defaultValues: { itemId: items[0]?.id ?? 0, storeId: stores[0]?.id ?? 0, direction: "in", quantity: 0, notes: "" },
  });
  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof adjustmentFormSchema>) => (await apiRequest("POST", "/api/inventory/stock-adjustments", values)).json() as Promise<{ value: number }>,
    onSuccess: ({ value }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/stock-ledger"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/stock-balances"] });
      toast({ title: "Stock adjustment recorded", description: value ? `${money(value)} posted to the accounts.` : "The item has no unit cost, so nothing was posted to the accounts." });
      setOpen(false); form.reset();
    },
    onError: (err: Error) => toast({ title: "Couldn't record adjustment", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const chosen = items.find((i) => i.id === form.watch("itemId")), out = form.watch("direction") === "out", worth = Math.round((form.watch("quantity") || 0) * (chosen?.lastUnitCost ?? 0) * 100) / 100;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" data-testid="button-new-adjustment"><ArrowUpDown className="h-4 w-4 mr-1" /> New adjustment</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Manual stock adjustment</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField control={form.control} name="itemId" render={({ field }) => (
              <FormItem>
                <FormLabel>Item<Req /></FormLabel>
                <Select onValueChange={(v) => field.onChange(Number(v))} value={String(field.value)}>
                  <FormControl><SelectTrigger data-testid="select-adjustment-item"><SelectValue /></SelectTrigger></FormControl>
                  <SelectContent>{items.map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.code} — {i.name}</SelectItem>)}</SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="storeId" render={({ field }) => (
              <FormItem>
                <FormLabel>Store<Req /></FormLabel>
                <Select onValueChange={(v) => field.onChange(Number(v))} value={String(field.value)}>
                  <FormControl><SelectTrigger data-testid="select-adjustment-store"><SelectValue /></SelectTrigger></FormControl>
                  <SelectContent>{stores.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )} />
            <div className="grid grid-cols-2 gap-4">
              <FormField control={form.control} name="direction" render={({ field }) => (
                <FormItem>
                  <FormLabel>Direction<Req /></FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl><SelectTrigger data-testid="select-adjustment-direction"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value="in">Stock in</SelectItem>
                      <SelectItem value="out">Stock out</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="quantity" render={({ field }) => (
                <FormItem><FormLabel>Quantity<Req /></FormLabel><FormControl><Input type="number" {...field} onChange={(e) => field.onChange(e.target.valueAsNumber || 0)} data-testid="input-adjustment-quantity" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <FormField control={form.control} name="notes" render={({ field }) => (
              <FormItem><FormLabel>Notes (optional)</FormLabel><FormControl><Textarea rows={2} className="min-h-0" {...field} value={field.value ?? ""} data-testid="input-adjustment-notes" /></FormControl><FormMessage /></FormItem>
            )} />
            {chosen && <p className="rounded-md bg-muted px-3 py-2 text-sm" data-testid="text-adjustment-value">{!chosen.lastUnitCost ? "This item has no unit cost, so only the quantity changes." : worth ? <>Stock value goes {out ? "down" : "up"} by <b>{money(worth)}</b>, posted to 5230 Stock Adjustment Gain/Loss as a {out ? "loss" : "gain"}.</> : `Valued at ${money(chosen.lastUnitCost)} per ${chosen.unitOfMeasure}.`}</p>}
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-adjustment">
                {mutation.isPending ? "Saving..." : "Record adjustment"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function StockAdjustmentTab({ canAdjust }: { canAdjust: boolean }) {
  const { data: items = [] } = useQuery<InventoryItem[]>({ queryKey: ["/api/inventory/items"] });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  return (
    <Card className="p-6 space-y-4">
      <p className="text-sm text-muted-foreground max-w-2xl">
        Manually correct stock counts (e.g. after a physical count, breakage, or spoilage). Every adjustment is recorded in the stock ledger and the accounts with your name attached.
      </p>
      {canAdjust ? (
        <StockAdjustmentDialog items={items} stores={stores} />
      ) : null}
    </Card>
  );
}

// ================= Page =================
export default function Inventory() {
  const [pageTab, setPageTab] = usePageTab("/inventory", "balances");
  const { data: currentUser } = useCurrentUser();
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"] });
  const { data: items = [] } = useQuery<InventoryItem[]>({ queryKey: ["/api/inventory/items"] });
  const { data: balances = [] } = useQuery<StockBalance[]>({ queryKey: ["/api/inventory/stock-balances"] });
  const lowStockCount = items.filter((it) => {
    // Someone limited to certain stores is not warned about items kept elsewhere.
    if (parseStoreAccess(currentUser) !== null && !balances.some((b) => b.itemId === it.id)) return false;
    const total = balances.filter((b) => b.itemId === it.id).reduce((s, b) => s + b.balance, 0);
    return it.reorderLevel > 0 && total <= it.reorderLevel;
  }).length;

  return (
  <div className="p-4 sm:p-6 space-y-6 w-full">
      <PageHeader title="Inventory" description="Stores, item catalogue, stock ledger, and manual adjustments." />

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard label="Stores" value={String(stores.length)} icon={Warehouse} testId="stat-stores-count" />
        <StatCard label="Inventory items" value={String(items.length)} icon={Package} testId="stat-items-count" />
        <StatCard label="Items at/below reorder level" value={String(lowStockCount)} icon={ClipboardList} accent="warning" testId="stat-low-stock-count" />
      </div>

      <Tabs page value={pageTab} onValueChange={setPageTab}>
        <TabsList>
          <TabsTrigger value="balances" data-testid="tab-stock-balances">Stock Balances</TabsTrigger>
          <TabsTrigger value="items" data-testid="tab-items">Items</TabsTrigger>
          <TabsTrigger value="stores" data-testid="tab-stores">Stores</TabsTrigger>
          <TabsTrigger value="ledger" data-testid="tab-stock-ledger">Stock Ledger</TabsTrigger>
          <TabsTrigger value="stock-take" data-testid="tab-stock-take">Stock Take Sheets</TabsTrigger>
          <TabsTrigger value="adjustment" data-testid="tab-stock-adjustment">Stock Adjustment</TabsTrigger>
        </TabsList>
        <TabsContent value="balances" className="mt-4"><StockBalancesTab /></TabsContent>
        <TabsContent value="items" className="mt-4"><ItemsTab canDelete={may(currentUser, "INV010")} /></TabsContent>
        <TabsContent value="stores" className="mt-4"><StoresTab canDelete={may(currentUser, "INV011")} /></TabsContent>
        <TabsContent value="ledger" className="mt-4"><StockLedgerTab /></TabsContent>
        <TabsContent value="stock-take" className="mt-4"><StockTakeTab /></TabsContent>
        <TabsContent value="adjustment" className="mt-4"><StockAdjustmentTab canAdjust={may(currentUser, "INV009")} /></TabsContent>
      </Tabs>
    </div>
  );
}
