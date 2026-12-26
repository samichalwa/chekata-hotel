import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ClipboardList, Plus, Receipt, ShoppingCart, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ITEM_CODE_KINDS, type ItemCard } from "@shared/item-card";
import type { DefinitionListItem, Store } from "@shared/schema";
import { HEAD, RecordButtons, SHEET, TITLE, usePage } from "./card-parts";
import { ItemCardDialog } from "./item-card";
import { StockUse } from "./stock-use";

type Account = { id: number; code: string; name: string; type: string };
type Lists = { categories: DefinitionListItem[]; units: DefinitionListItem[] };
const NONE = "none";

export function errorText(raw: string): string {
  const body = raw.replace(/^\d+:\s*/, "");
  try { return JSON.parse(body).error ?? body; } catch { return body; }
}

const RECORDS = [["orders", "PO history", ShoppingCart], ["sales", "Sales history", Receipt], ["internal", "Internal issue history", ClipboardList]] as const;
const STEPS = [["item", "Item"], ["levels", "Levels & prices"], ["codes", "Codes"], ["location", "Location"], ["gl", "GL mapping"]] as const;

/** A definition list, plus the present value when it isn't on the list. */
export function listOptions(list: DefinitionListItem[], now: string) {
  const o = list.filter((x) => x.active || x.code === now).map((x) => ({ value: x.code, label: x.label }));
  return now && !o.some((x) => x.value === now) ? [{ value: now, label: now }, ...o] : o;
}

export function Field({ label, hint, id, children, className = "", required }: { required?: boolean; className?: string; label: string; hint?: string; id: string; children: React.ReactNode }) {
  return <div className={`min-w-0 space-y-1.5 ${className}`}><Label htmlFor={id}>{label}{required && <Req />}</Label>{children}{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}

export function ItemFormDialog({ itemId, categories, units, trigger }: Lists & { itemId?: number; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState<string | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const { data: card, isError, error } = useQuery<ItemCard>({ queryKey: ["/api/inventory/items", itemId, "card"], enabled: open && !!itemId, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const { data: stores } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"], enabled: open });
  const ready = stores && (!itemId || card);
  return (<>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={`${SHEET} sm:max-w-2xl`}>
        <DialogHeader className={HEAD}>
          <DialogTitle className={`${TITLE} truncate leading-snug`}>{itemId ? `Edit item${card ? `: ${card.name}` : ""}` : "New inventory item"}</DialogTitle>
          <DialogDescription className="sr-only">Item details, stock levels, prices, identifiers, locations and GL mapping</DialogDescription>
        </DialogHeader>
        <RecordButtons screens={RECORDS} onOpen={setRecord} hide={(k) => !!card && ((k === "orders" && !card.purchaseOrders.rows) || (k === "sales" && !card.sales.rows) || (k === "internal" && !card.internal.rows))} waiting={itemId ? undefined : "History opens once the item is saved."} />
        {itemId && <ItemCardDialog itemId={record ? itemId : null} start={record} onClose={() => setRecord(null)} categories={categories} units={units} canEdit={false} />}
        {ready ? <ItemForm card={itemId ? card : undefined} stores={stores} categories={categories} units={units} done={(id) => { setOpen(false); if (!itemId) setSaved(id); }} />
          : <p className="px-6 py-8 text-sm text-muted-foreground">{isError ? errorText((error as Error).message) : "Loading…"}</p>}
      </DialogContent>
    </Dialog>
    {/* A new item goes straight to its card. */}
    {!itemId && <ItemCardDialog itemId={saved} onClose={() => setSaved(null)} categories={categories} units={units} canEdit />}
  </>);
}

function ItemForm({ card, stores, categories, units, done }: Lists & { card?: ItemCard; stores: Store[]; done: (id: number) => void }) {
  const { toast } = useToast();
  const { data: accounts = [] } = useQuery<Account[]>({ queryKey: ["/api/inventory/gl-accounts"] });
  const text = (v: number | null | undefined) => (v == null ? "" : String(v));
  const [f, setF] = useState({
    code: card?.code ?? "", name: card?.name ?? "", category: card?.category ?? "", unitOfMeasure: card?.unit ?? "", active: card ? card.active : true, internalUse: card ? card.internalUse : null as boolean | null, loanable: card ? card.loanable : false, notes: card?.notes ?? "",
    minLevel: text(card?.minLevel), reorderLevel: text(card?.reorderLevel ?? 0), maxLevel: text(card?.maxLevel),
    lastUnitCost: text(card?.cost ?? 0), sellingPrice: text(card?.sellingPrice), barcode: card?.barcode ?? "",
    glAssetAccountId: card?.gl.assetId ?? null as number | null, glExpenseAccountId: card?.gl.expenseId ?? null as number | null, glCogsAccountId: card?.gl.cogsId ?? null as number | null,
  });
  const [codes, setCodes] = useState<{ kind: string; code: string }[]>(card?.codes ?? []);
  const [places, setPlaces] = useState(() => stores.filter((s) => s.active || card?.stores.some((x) => x.storeId === s.id && (x.shelf || x.bin || x.balance)))
    .map((s) => { const p = card?.stores.find((x) => x.storeId === s.id); return { storeId: s.id, store: s.name, shelf: p?.shelf ?? "", bin: p?.bin ?? "" }; }));
  const phone = useIsMobile();
  const [step, setStep] = useState<string>("item");
  const codePage = usePage(codes, 4), placePage = usePage(places, phone ? 3 : 4);
  const [problem, setProblem] = useState("");
  const set = (k: keyof typeof f, v: any) => { setProblem(""); setF((x) => ({ ...x, [k]: v })); };

  const save = useMutation({
    mutationFn: async () => {
      const num = (v: string) => (v.trim() === "" ? null : Number(v));
      const body: Record<string, any> = {
        code: f.code, name: f.name, category: f.category || null, unitOfMeasure: f.unitOfMeasure, active: f.active ? 1 : 0, internalUse: f.internalUse ? 1 : 0, loanable: f.loanable ? 1 : 0, notes: f.notes || null,
        minLevel: num(f.minLevel), maxLevel: num(f.maxLevel), reorderLevel: num(f.reorderLevel) ?? 0, barcode: f.barcode || null,
        glAssetAccountId: f.glAssetAccountId, glExpenseAccountId: f.glExpenseAccountId, glCogsAccountId: f.glCogsAccountId, codes, locations: places.map(({ storeId, shelf, bin }) => ({ storeId, shelf, bin })),
      };
      if (!card?.costLocked) body.lastUnitCost = num(f.lastUnitCost) ?? 0;
      if (!f.internalUse && (!card || f.sellingPrice !== text(card.sellingPrice))) body.sellingPrice = num(f.sellingPrice);
      return (await apiRequest(card ? "PATCH" : "POST", card ? `/api/inventory/items/${card.id}` : "/api/inventory/items", body)).json() as Promise<{ id: number }>;
    },
    onSuccess: (item) => {
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/items"] });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/shop") });
      toast({ title: card ? "Item updated" : "Item created" });
      done(item.id);
    },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); e.stopPropagation();
    const missing = f.internalUse === null ? "Tick For sale or Internal use." : !f.code.trim() ? "Enter the item code." : !f.name.trim() ? "Enter the item name." : !f.unitOfMeasure ? "Choose the unit of measure." : "";
    setProblem(missing);
    if (missing) setStep("item");
    if (!missing) save.mutate();
  };

  const number = (k: "minLevel" | "reorderLevel" | "maxLevel" | "lastUnitCost" | "sellingPrice", testId: string, disabled = false) =>
    <Input id={`item-${k}`} type="number" min={0} step="any" inputMode="decimal" value={f[k]} disabled={disabled} onChange={(e) => set(k, e.target.value)} data-testid={testId} />;
  const account = (k: "glAssetAccountId" | "glExpenseAccountId" | "glCogsAccountId", type: string, empty: string, now: string | null | undefined) => {
    const list = accounts.filter((a) => a.type === type);
    return (
      <Select value={f[k] ? String(f[k]) : NONE} onValueChange={(v) => set(k, v === NONE ? null : Number(v))}>
        <SelectTrigger id={`item-${k}`} data-testid={`select-item-${k}`}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{empty}</SelectItem>
          {f[k] && !list.some((a) => a.id === f[k]) && <SelectItem value={String(f[k])}>{now ?? `Account ${f[k]}`}</SelectItem>}
          {list.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} · {a.name}</SelectItem>)}
        </SelectContent>
      </Select>
    );
  };

  return (
    <form onSubmit={submit} className="min-w-0 space-y-3 px-4 pb-4 pt-2 sm:space-y-4 sm:px-6 sm:pb-5" noValidate>
      <div className="-mx-1 flex justify-between border-b border-border sm:mx-0 sm:justify-start sm:gap-6" role="tablist" aria-label="Parts of the item">
        {STEPS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={step === k} onClick={() => setStep(k)} data-testid={`button-form-${k}`}
          className={`-mb-px whitespace-nowrap border-b-2 px-1 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px] ${step === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{l}</button>)}
      </div>
      <div className="space-y-3 sm:space-y-4 sm:min-h-[15rem]" role="tabpanel">
        {step === "item" && <>
        <div className="space-y-1.5">
          <StockUse id="item" internal={f.internalUse} loanable={f.loanable} onChange={(u) => { set("internalUse", u.internalUse); set("loanable", u.loanable); }} />
          <p className="text-xs text-muted-foreground">Internal use stock is never sold. Loans need approval before issue.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 sm:gap-4">
          <Field className="sm:col-span-3" required label="Stock code (SKU)" id="item-code"><Input id="item-code" placeholder="e.g. INV-0001" value={f.code} onChange={(e) => set("code", e.target.value)} data-testid="input-item-code" /></Field>
          <Field className="sm:col-span-3" required label="Item name" id="item-name"><Input id="item-name" value={f.name} onChange={(e) => set("name", e.target.value)} data-testid="input-item-name" /></Field>
          <Field className="sm:col-span-2" label="Stock category" id="item-category">
            <Select value={f.category} onValueChange={(v) => set("category", v)}>
              <SelectTrigger id="item-category" data-testid="select-item-category"><SelectValue placeholder="Select category" /></SelectTrigger>
              <SelectContent>{listOptions(categories, f.category).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field className="sm:col-span-2" required label="Unit of measure" id="item-unit">
            <Select value={f.unitOfMeasure} onValueChange={(v) => set("unitOfMeasure", v)}>
              <SelectTrigger id="item-unit" data-testid="select-item-unit"><SelectValue placeholder="Select unit" /></SelectTrigger>
              <SelectContent>{listOptions(units, f.unitOfMeasure).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field className="sm:col-span-2" label="Status" id="item-active">
            <Select value={f.active ? "1" : "0"} onValueChange={(v) => set("active", v === "1")}>
              <SelectTrigger id="item-active" data-testid="select-item-active"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="1">Active</SelectItem><SelectItem value="0">Inactive</SelectItem></SelectContent>
            </Select>
          </Field>
          <Field className="sm:col-span-6" label="Notes (optional)" id="item-notes"><Textarea id="item-notes" rows={1} className="min-h-0 resize-none" value={f.notes} onChange={(e) => set("notes", e.target.value)} data-testid="input-item-notes" /></Field>
        </div>
        </>}
        {step === "levels" && <>
        <div className="grid grid-cols-3 gap-4">
          <Field label="Minimum" id="item-minLevel">{number("minLevel", "input-item-min")}</Field>
          <Field label="Reorder level" id="item-reorderLevel">{number("reorderLevel", "input-item-reorder-level")}</Field>
          <Field label="Maximum" id="item-maxLevel">{number("maxLevel", "input-item-max")}</Field>
        </div>
        <p className="text-xs text-muted-foreground">Levels are hotel-wide. Automatic reordering tops up to the maximum.</p>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <Field label="Purchase cost (KES)" id="item-lastUnitCost" hint={card?.costLocked ? "Set by the last goods receipt." : "Internal issues use this. Goods receipts update it."}>{number("lastUnitCost", "input-item-unit-cost", card?.costLocked)}</Field>
          <Field label="Selling price (KES)" id="item-sellingPrice" hint={f.internalUse ? "For internal use, so it is never sold." : card && !card.mayPrice ? "On sale in the Hotel Shop. Access denied, HSHOP and HSH010 required to change it." : card?.inShop ? "This is the Hotel Shop price." : "Used when the item is put on sale in the Hotel Shop."}>{number("sellingPrice", "input-item-selling-price", !!f.internalUse || (card ? !card.mayPrice : false))}</Field>
        </div>
        </>}
        {step === "codes" && <>
        <Field label="Main barcode" id="item-barcode"><Input id="item-barcode" value={f.barcode} onChange={(e) => set("barcode", e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} data-testid="input-item-barcode" /></Field>
        {codePage.shown.map((c, k) => { const i = codePage.first + k; return (
          <div key={i} className="flex gap-2">
            <Select value={c.kind} onValueChange={(v) => setCodes((l) => l.map((x, j) => (j === i ? { ...x, kind: v } : x)))}>
              <SelectTrigger className="w-36 shrink-0 sm:w-44" aria-label="Type of identifier" data-testid={`select-item-code-kind-${i}`}><SelectValue /></SelectTrigger>
              <SelectContent>{ITEM_CODE_KINDS.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent>
            </Select>
            <Input className="min-w-0" aria-label="Identifier" value={c.code} onChange={(e) => setCodes((l) => l.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} data-testid={`input-item-code-${i}`} />
            <Button type="button" size="icon" variant="ghost" title="Remove" aria-label="Remove identifier" onClick={() => setCodes((l) => l.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
          </div>
        ); })}
        {codePage.pager}
        {codes.length < 20 && <Button type="button" size="sm" variant="outline" onClick={() => { setCodes((l) => [...l, { kind: "Barcode", code: "" }]); codePage.go(Math.floor(codes.length / 4)); }} data-testid="button-add-item-code"><Plus className="mr-1 h-4 w-4" /> Add identifier</Button>}
        </>}
        {step === "location" && <>
        {places.length === 0 && <p className="text-sm text-muted-foreground">No stores available. Add one under Stores.</p>}
        {placePage.shown.map((p, k) => { const i = placePage.first + k; return (
          <div key={p.storeId} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-3">
            <div className="col-span-2 truncate text-sm font-medium sm:col-span-1">{p.store}</div>
            {(["shelf", "bin"] as const).map((k) => <Input key={k} placeholder={k === "shelf" ? "Shelf" : "Bin"} aria-label={`${p.store} ${k}`} value={p[k]} onChange={(e) => setPlaces((l) => l.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} data-testid={`input-item-${k}-${p.storeId}`} />)}
          </div>
        ); })}
        {placePage.pager}
        </>}
        {step === "gl" && <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Stock account" id="item-glAssetAccountId" hint="Needed to receive goods and issue stock.">{account("glAssetAccountId", "asset", "Not set", card?.gl.asset)}</Field>
          <Field label="Internal issue account" id="item-glExpenseAccountId" hint="Charged at purchase cost when stock is issued.">{account("glExpenseAccountId", "expense", "Use the requisition's account", card?.gl.expense)}</Field>
          <Field label="Cost of sales account" id="item-glCogsAccountId" hint="Charged when the Hotel Shop sells the item.">{account("glCogsAccountId", "expense", "Use the Shop setup account", card?.gl.cogs)}</Field>
        </div>
        </>}
      </div>
      {/* The warning sits beside the button, so it never makes the form taller than the screen. */}
      <div className="flex items-center justify-end gap-3">
        {problem && <p role="alert" className="min-w-0 flex-1 rounded-md bg-destructive/10 px-3 py-2 text-[13px] leading-snug text-destructive" data-testid="text-item-problem">{problem}</p>}
        <Button type="submit" className="shrink-0" disabled={save.isPending} data-testid="button-save-item">{save.isPending ? "Saving..." : "Save item"}</Button>
      </div>
    </form>
  );
}
