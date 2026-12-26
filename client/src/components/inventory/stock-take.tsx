import { Req } from "@/components/required";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileDown, FileSpreadsheet, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { List, qty } from "./card-parts";
import { errorText } from "./item-form";

type Row = { id: number; store: string; active: boolean; items: number; categories: { name: string; items: number }[] };
type Line = { code: string; name: string; unit: string; place: string; stock: number; store: string };
const T = "/api/inventory/stock-take", ALL = "all", NONE = "cat:";

/** Choose a store and a category, and only that is listed, printed and downloaded. */
export function StockTakeTab() {
  const { data: rows = [], isLoading, error } = useQuery<Row[]>({ queryKey: [T], staleTime: 0 });
  const [store, setStore] = useState(""), [category, setCategory] = useState(ALL);
  const active = rows.filter((r) => r.active), held = store === ALL ? active : rows.filter((r) => String(r.id) === store);
  const counts = new Map<string, number>();
  for (const r of held) for (const c of r.categories) counts.set(c.name, (counts.get(c.name) ?? 0) + c.items);
  const categories = Array.from(counts).sort(([a], [b]) => (a ? (b ? a.localeCompare(b) : -1) : 1));
  const query = (extra = "") => { const q = [store !== ALL && `store=${store}`, category !== ALL && `category=${encodeURIComponent(category.slice(NONE.length))}`, extra].filter(Boolean).join("&"); return q ? `?${q}` : ""; };
  const list = useQuery<{ total: number; rows: Line[] }>({ queryKey: [`${T}/lines${query()}`], enabled: !!store, staleTime: 0 });
  const choose = (v: string) => { setStore(v); setCategory(ALL); };
  const total = list.data?.total ?? 0, shown = list.data?.rows ?? [];
  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 p-4">
        <div className="w-full min-w-0 sm:w-56"><label className="text-sm font-medium" id="take-store">Store<Req /></label>
          <Select value={store} onValueChange={choose}><SelectTrigger aria-labelledby="take-store" data-testid="select-take-store"><SelectValue placeholder={isLoading ? "Loading…" : "Select store"} /></SelectTrigger>
            <SelectContent>{active.length > 1 && <SelectItem value={ALL}>All stores</SelectItem>}{rows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.store}{r.active ? "" : " (inactive)"}</SelectItem>)}</SelectContent></Select></div>
        <div className="w-full min-w-0 sm:w-56"><label className="text-sm font-medium" id="take-category">Category</label>
          <Select value={category} onValueChange={setCategory} disabled={!store}><SelectTrigger aria-labelledby="take-category" data-testid="select-take-category"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All categories</SelectItem>{categories.map(([c, k]) => <SelectItem key={c} value={NONE + c}>{c || "No category"} ({k})</SelectItem>)}</SelectContent></Select></div>
        {store && !list.error && <div className="flex flex-wrap gap-1.5 sm:ml-auto">
          <Button size="sm" asChild><a href={`${T}/sheet.pdf${query()}`} target="_blank" rel="noopener noreferrer" data-testid="button-print-take"><Printer className="mr-1 h-4 w-4" /> Print</a></Button>
          <Button size="sm" variant="outline" asChild><a href={`${T}/sheet.pdf${query("download=1")}`} download data-testid="button-pdf-take"><FileDown className="mr-1 h-4 w-4" /> PDF</a></Button>
          <Button size="sm" variant="outline" asChild><a href={`${T}/sheet.xlsx${query()}`} download data-testid="button-excel-take"><FileSpreadsheet className="mr-1 h-4 w-4" /> Excel</a></Button>
        </div>}
      </div>
      {(error || list.error) && <p role="alert" className="border-t border-border p-4 text-sm text-destructive">{errorText(((error ?? list.error) as Error).message)}</p>}
      {store && !list.error && <div className="border-t border-border p-4" data-testid="list-take">
        {list.isLoading ? <p className="text-sm text-muted-foreground">Loading items…</p> : !total ? <p className="text-sm text-muted-foreground">No items are recorded here. The sheet prints with blank rows for what is found.</p> : <>
          <p className="mb-2 text-sm text-muted-foreground" data-testid="text-take-count">{total} item{total === 1 ? "" : "s"} to count{total > shown.length ? `. The first ${shown.length} are shown; the sheet has them all` : ""}</p>
          <List rows={shown} empty="" find={(l: Line) => `${l.name} ${l.code} ${l.store}`} cols={[["Item", (l: Line) => l.name], ["Code", (l: Line) => l.code], ...(store === ALL ? [["Store", (l: Line) => l.store] as [string, (l: Line) => React.ReactNode]] : [["Shelf / bin", (l: Line) => l.place || "—"] as [string, (l: Line) => React.ReactNode]]), ["Stock at Hand", (l: Line) => `${qty(l.stock)} ${l.unit}`, true]]} />
        </>}
      </div>}
    </Card>
  );
}
