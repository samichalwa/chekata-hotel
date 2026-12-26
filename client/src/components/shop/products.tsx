import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ImagePlus, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { errText, kes, readFile, refreshShop, send } from "@/lib/shop";
import type { ShopProduct } from "@shared/shop";

type StockItem = { id: number; code: string; name: string; category: string; unit: string; barcode: string | null; price: number | null };
type Form = { id?: number; kind: "goods" | "service"; itemId: string; name: string; category: string; sku: string; barcode: string; price: string; cost: string; unit: string; reorderLevel: string; description: string; imageUrl: string; online: boolean; quick: boolean; needsFile: boolean; active: boolean; internalUse?: boolean };
const blank = (kind: "goods" | "service"): Form => ({ kind, itemId: "new", name: "", category: kind === "service" ? "Printing & copying" : "", sku: "", barcode: "", price: "", cost: "", unit: kind === "service" ? "page" : "piece", reorderLevel: "0", description: "", imageUrl: "", online: true, quick: kind === "service", needsFile: false, active: true });
const SUGGESTED = ["Stationery", "Toiletries", "IT accessories", "Printing & copying"];

export function Products() {
  const { toast } = useToast();
  const { data: rows = [], isLoading } = useQuery<ShopProduct[]>({ queryKey: ["/api/shop/catalog"] });
  const [q, setQ] = useState("");
  const [f, setF] = useState<Form | null>(null);
  const { data: stock = [] } = useQuery<StockItem[]>({ queryKey: ["/api/shop/products/stock-items"], enabled: !!f && !f.id && f.kind === "goods" });
  const set = (p: Partial<Form>) => setF((x) => x && { ...x, ...p });
  const save = useMutation({
    mutationFn: () => send(f!.id ? "PATCH" : "POST", `/api/shop/products${f!.id ? `/${f!.id}` : ""}`, { ...f, price: Number(f!.price), cost: Number(f!.cost) || 0, reorderLevel: Number(f!.reorderLevel) || 0, inventoryItemId: f!.itemId === "new" ? null : Number(f!.itemId) }),
    onSuccess: () => { refreshShop(); setF(null); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const upload = useMutation({
    mutationFn: async (file: File) => { if (file.size > 5 * 1024 * 1024) throw new Error("Choose a picture under 5 MB."); return send("POST", "/api/shop/products/image", { mimeType: file.type, dataBase64: await readFile(file) }); },
    onSuccess: (r) => set({ imageUrl: r.url }), onError: (e) => toast({ title: "Picture not added", description: errText(e), variant: "destructive" }),
  });
  const edit = (p: ShopProduct) => setF({ id: p.id, kind: p.kind, itemId: "new", name: p.name, category: p.category, sku: p.sku ?? "", barcode: p.barcode ?? "", price: String(p.price), cost: String(p.cost ?? 0), unit: p.unit, reorderLevel: String(p.reorderLevel), description: p.description ?? "", imageUrl: p.imageUrl ?? "", online: p.online, quick: p.quick, needsFile: p.needsFile, active: p.active, internalUse: p.internalUse });
  const words = q.trim().toLowerCase(), shown = rows.filter((p) => !words || [p.name, p.sku, p.barcode, p.category].some((x) => x?.toLowerCase().includes(words)));
  const goods = f?.kind === "goods", linked = goods && !f?.id && f?.itemId !== "new";
  const text = (k: "name" | "category" | "sku" | "barcode" | "unit" | "price" | "cost" | "reorderLevel", label: string, extra: any = {}) => <div className="space-y-1.5"><Label htmlFor={`p-${k}`}>{label}{["name", "category", "sku", "price"].includes(k) && <Req />}</Label><Input id={`p-${k}`} value={f![k]} onChange={(e) => set({ [k]: e.target.value })} data-testid={`input-product-${k}`} {...extra} /></div>;
  const tick = (k: "online" | "quick" | "needsFile" | "active", label: string) => <label className="flex min-h-9 items-center gap-2 text-sm"><Checkbox checked={f![k]} onCheckedChange={(v) => set({ [k]: v === true })} data-testid={`checkbox-product-${k}`} />{label}</label>;
  const number = { type: "number", inputMode: "decimal", min: 0, step: "any" };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find by name, SKU, barcode or category" aria-label="Find an item" className="min-w-52 flex-1" /><Button onClick={() => setF(blank("goods"))} data-testid="button-add-goods"><Plus className="mr-1 h-4 w-4" />Add goods</Button><Button variant="outline" onClick={() => setF(blank("service"))} data-testid="button-add-service"><Plus className="mr-1 h-4 w-4" />Add service</Button></div>
      <Card className="overflow-x-auto p-0"><Table>
        <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="hidden sm:table-cell">Category</TableHead><TableHead className="hidden text-right md:table-cell">Cost</TableHead><TableHead className="text-right">Price</TableHead><TableHead className="hidden text-right sm:table-cell">In stock</TableHead><TableHead className="hidden sm:table-cell">Shown</TableHead></TableRow></TableHeader>
        <TableBody>
          {!shown.length && <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">{isLoading ? "Loading…" : rows.length ? "Nothing matches." : "Nothing on sale yet. Add goods or a service."}</TableCell></TableRow>}
          {shown.map((p) => <TableRow key={p.id} className="cursor-pointer" onClick={() => edit(p)} data-testid={`row-product-${p.id}`}>
            <TableCell><button type="button" className="text-left font-medium underline-offset-2 hover:underline">{p.name}</button><div className="text-xs text-muted-foreground">{p.kind === "service" ? "Service" : [p.sku, p.barcode].filter(Boolean).join(" · ")}</div></TableCell>
            <TableCell className="hidden sm:table-cell">{p.category}</TableCell><TableCell className="hidden text-right tabular-nums md:table-cell">{p.cost == null ? "" : kes(p.cost)}</TableCell><TableCell className="text-right tabular-nums"><div>{kes(p.price)}<div className="text-xs text-muted-foreground">per {p.unit}</div></div></TableCell>
            <TableCell className="hidden text-right tabular-nums sm:table-cell">{p.onHand ?? "—"}</TableCell><TableCell className="hidden sm:table-cell">{p.active ? <Badge variant="secondary">{p.online ? "Till and online" : "Till only"}</Badge> : <Badge variant="destructive">{p.internalUse ? "Internal use" : "Off sale"}</Badge>}</TableCell></TableRow>)}
        </TableBody></Table></Card>
      <Dialog open={!!f} onOpenChange={(o) => !o && setF(null)}><DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">{f && <>
        <DialogHeader><DialogTitle>{f.id ? `Edit ${f.name || "item"}` : goods ? "Add goods" : "Add a service"}</DialogTitle><DialogDescription>{goods ? "Goods are counted in Inventory. Buy them through Purchasing to raise the stock." : "Services have no stock, for example printing or lamination."}</DialogDescription></DialogHeader>
        {goods && !f.id && <div className="space-y-1.5"><Label htmlFor="p-item">Stock item<Req /></Label><Select value={f.itemId} onValueChange={(v) => { const i = stock.find((x) => String(x.id) === v); set(i ? { itemId: v, name: i.name, category: i.category || f.category, sku: i.code, unit: i.unit || "piece", barcode: i.barcode ?? "", price: i.price ? String(i.price) : f.price } : { itemId: "new", sku: "" }); }}><SelectTrigger id="p-item" data-testid="select-stock-item"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="new">Create a new stock item</SelectItem>{stock.map((i) => <SelectItem key={i.id} value={String(i.id)}>{i.code} · {i.name}</SelectItem>)}</SelectContent></Select></div>}
        <div className="grid gap-3 sm:grid-cols-2">
          {text("name", "Name")}{text("category", "Category", { list: "shop-categories" })}<datalist id="shop-categories">{Array.from(new Set([...SUGGESTED, ...rows.map((p) => p.category)])).map((c) => <option key={c} value={c} />)}</datalist>
          {text("sku", goods ? "SKU" : "SKU (optional)", { disabled: linked || (goods && !!f.id) })}{text("barcode", "Barcode (optional)", { placeholder: "Scan it here" })}
          {text("price", "Selling price (KES)", number)}{text("unit", "Sold per", { placeholder: goods ? "piece" : "page" })}
          {goods && f.id ? <div className="space-y-1.5"><Label>Last cost (KES)</Label><p className="flex h-9 items-center text-sm text-muted-foreground">{kes(Number(f.cost))}, set by the last goods receipt</p></div> : !linked && text("cost", goods ? "Cost price (KES)" : "Cost per unit, e.g. paper and ink (KES)", number)}
          {goods && !linked && text("reorderLevel", "Reorder when stock is at", number)}
        </div>
        <div className="space-y-1.5"><Label htmlFor="p-desc">Description for the online shop (optional)</Label><Textarea id="p-desc" rows={2} value={f.description} onChange={(e) => set({ description: e.target.value })} /></div>
        <div className="flex items-center gap-3">{f.imageUrl && <img src={f.imageUrl} alt="" className="h-16 w-16 rounded-md border border-border object-cover" />}
          <Button type="button" variant="outline" asChild><label className="cursor-pointer"><ImagePlus className="mr-1.5 h-4 w-4" />{upload.isPending ? "Adding…" : f.imageUrl ? "Change picture" : "Add picture"}<input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { const x = e.target.files?.[0]; if (x) upload.mutate(x); e.target.value = ""; }} /></label></Button>{f.imageUrl && <Button type="button" variant="ghost" onClick={() => set({ imageUrl: "" })}>Remove</Button>}</div>
        <div className="grid gap-x-4 sm:grid-cols-2">{tick("online", "Sell in the online shop")}{tick("quick", "Quick tile at the till")}{!goods && tick("needsFile", "Customer must send a file")}{!f.internalUse && tick("active", "On sale")}</div>
        {f.internalUse && <p className="rounded-md bg-muted px-3 py-2 text-sm">For internal use, so it can't be sold. To sell it, tick <b>For sale</b> on its stock card in Inventory first.</p>}
        <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setF(null)}>Cancel</Button><Button disabled={save.isPending || upload.isPending || !f.name.trim() || !f.category.trim() || !(Number(f.price) > 0) || (goods && !f.sku.trim())} onClick={() => save.mutate()} data-testid="button-save-product">Save</Button></DialogFooter>
      </>}</DialogContent></Dialog>
    </div>
  );
}
