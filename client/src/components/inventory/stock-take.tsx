import { useQuery } from "@tanstack/react-query";
import { FileDown, FileSpreadsheet, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { errorText } from "./item-form";

type Row = { id: number; code: string; store: string; location: string | null; keeper: string | null; active: boolean; items: number };
const url = (kind: "pdf" | "xlsx", store?: number, download = false) => { const q = [store && `store=${store}`, download && "download=1"].filter(Boolean).join("&"); return `/api/inventory/stock-take/sheet.${kind}${q ? `?${q}` : ""}`; };

function Buttons({ store, name }: { store?: number; name: string }) {
  const id = store ?? "all";
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" variant={store ? "outline" : "default"} asChild><a href={url("pdf", store)} target="_blank" rel="noopener noreferrer" aria-label={`Print the sheet for ${name}`} data-testid={`button-print-take-${id}`}><Printer className="mr-1 h-4 w-4" /> Print</a></Button>
      <Button size="sm" variant="outline" asChild><a href={url("pdf", store, true)} download aria-label={`Download the PDF for ${name}`} data-testid={`button-pdf-take-${id}`}><FileDown className="mr-1 h-4 w-4" /> PDF</a></Button>
      <Button size="sm" variant="outline" asChild><a href={url("xlsx", store)} download aria-label={`Download the Excel file for ${name}`} data-testid={`button-excel-take-${id}`}><FileSpreadsheet className="mr-1 h-4 w-4" /> Excel</a></Button>
    </div>
  );
}

export function StockTakeTab() {
  const { data: rows = [], isLoading, error } = useQuery<Row[]>({ queryKey: ["/api/inventory/stock-take"], staleTime: 0 });
  const active = rows.filter((r) => r.active).length;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
        <div className="min-w-0"><h2 className="font-semibold">Stock take sheets</h2><p className="text-sm text-muted-foreground">Stock at Hand is taken at the moment you print or download.</p></div>
        {active > 1 && <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-muted-foreground">All {active} stores</span><Buttons name="all stores" /></div>}
      </div>
      {isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading stores…</p>
        : error ? <p role="alert" className="p-6 text-sm text-destructive">{errorText((error as Error).message)}</p>
        : !rows.length ? <p className="p-8 text-center text-sm text-muted-foreground">There is no store to count.</p>
        : <ul className="divide-y divide-border">{rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3" data-testid={`row-take-${r.id}`}>
            <div className="min-w-0"><div className="flex items-center gap-2 font-medium"><span className="truncate">{r.store}</span>{!r.active && <Badge variant="outline">Inactive</Badge>}</div>
              <div className="text-sm text-muted-foreground">{r.items ? `${r.items} item${r.items === 1 ? "" : "s"} to count` : "No items recorded"}{r.keeper ? ` · ${r.keeper}` : ""}</div></div>
            <Buttons store={r.id} name={r.store} />
          </li>))}</ul>}
    </Card>
  );
}
