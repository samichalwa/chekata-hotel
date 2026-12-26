import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCurrentUser } from "@/hooks/use-auth";
import { NAV_GROUPS, canOpen } from "@/lib/menu";
import { useToast } from "@/hooks/use-toast";
import { errText, kes, plural, refreshShop, send } from "@/lib/shop";
import type { ShopProduct } from "@shared/shop";

type Row = ShopProduct & { value: number; low: boolean; onOrder: string | null };
const STEPS = ["/purchasing", "/purchasing/orders", "/purchasing/receipts", "/purchasing/suppliers", "/inventory/adjustment"];

export function Stock() {
  const { toast } = useToast();
  const { data: user } = useCurrentUser();
  const { data: rows = [], isLoading } = useQuery<Row[]>({ queryKey: ["/api/shop/stock"] });
  const [lowOnly, setLowOnly] = useState(false);
  const [qty, setQty] = useState<Record<number, string>>({});
  const asked = rows.filter((r) => Number(qty[r.id]) > 0), low = rows.filter((r) => r.low), shown = lowOnly ? low : rows;
  const order = useMutation({
    mutationFn: () => send("POST", "/api/shop/stock/reorder", { lines: asked.map((r) => ({ productId: r.id, quantity: Number(qty[r.id]) })) }),
    onSuccess: (r) => { refreshShop(); setQty({}); toast({ title: `Request ${r.prNumber} created`, description: "Submit it for approval in Inventory & Procurement → Purchase requisitions." }); },
    onError: (e) => toast({ title: "Request not created", description: errText(e), variant: "destructive" }),
  });
  const links = NAV_GROUPS.flatMap((g) => g.items).filter((i, k, all) => STEPS.includes(i.url) && all.findIndex((x) => x.url === i.url) === k && canOpen(user, i)).sort((a, b) => STEPS.indexOf(a.url) - STEPS.indexOf(b.url));
  return (
    <div className="space-y-3 pb-16 sm:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm" data-testid="text-stock-summary"><b>{plural(rows.length, "item")}</b> worth <b>{kes(rows.reduce((a, r) => a + r.value, 0))}</b> at cost{low.length > 0 && <>, <b className="text-destructive">{low.length} low</b></>}</p>
        <div className="flex gap-2"><Button size="sm" variant={lowOnly ? "outline" : "default"} aria-pressed={!lowOnly} onClick={() => setLowOnly(false)}>All</Button><Button size="sm" variant={lowOnly ? "default" : "outline"} aria-pressed={lowOnly} onClick={() => setLowOnly(true)} data-testid="button-low-stock">Low stock ({low.length})</Button></div>
      </div>
      <Card className="overflow-x-auto p-0"><Table>
        <TableHeader><TableRow><TableHead>Item</TableHead><TableHead className="text-right">In stock</TableHead><TableHead className="hidden text-right sm:table-cell">Reorder at</TableHead><TableHead className="hidden text-right md:table-cell">Cost each</TableHead><TableHead className="hidden text-right md:table-cell">Value</TableHead><TableHead className="text-right">Order</TableHead></TableRow></TableHeader>
        <TableBody>
          {!shown.length && <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">{isLoading ? "Loading…" : lowOnly ? "Nothing is low." : "No goods yet. Add them in Items & services."}</TableCell></TableRow>}
          {shown.map((r) => <TableRow key={r.id} data-testid={`row-stock-${r.id}`}>
            <TableCell><span className="font-medium">{r.name}</span><div className="text-xs text-muted-foreground">{r.sku}</div></TableCell>
            <TableCell className="text-right tabular-nums"><div>{r.onHand} {r.low && <Badge variant="destructive" className="ml-1">{r.onHand ? "Low" : "Out"}</Badge>}{r.available !== r.onHand && <div className="text-xs text-muted-foreground">{r.available} free</div>}</div></TableCell>
            <TableCell className="hidden text-right tabular-nums sm:table-cell">{r.reorderLevel}</TableCell><TableCell className="hidden text-right tabular-nums md:table-cell">{kes(r.cost ?? 0)}</TableCell><TableCell className="hidden text-right tabular-nums md:table-cell">{kes(r.value)}</TableCell>
            <TableCell className="text-right">{r.onOrder ? <span className="text-xs text-muted-foreground">On {r.onOrder}</span> : <Input type="number" inputMode="numeric" min={0} aria-label={`Quantity of ${r.name} to order`} className="ml-auto h-9 w-20 text-right" value={qty[r.id] ?? ""} onChange={(e) => setQty((x) => ({ ...x, [r.id]: e.target.value }))} data-testid={`input-reorder-${r.id}`} />}</TableCell></TableRow>)}
        </TableBody></Table></Card>
      <div className="flex flex-wrap items-center gap-2"><Button disabled={!asked.length || order.isPending} onClick={() => order.mutate()} data-testid="button-create-requisition">Create purchase request{asked.length ? ` (${asked.length})` : ""}</Button><p className="text-sm text-muted-foreground">Stock goes up when the goods receipt is saved in Purchasing.</p></div>
      {links.length > 0 && <div className="flex flex-wrap gap-2">{links.map((l) => <Button key={l.url} variant="outline" size="sm" asChild><a href={`#${l.url}`}><l.icon className="mr-1.5 h-4 w-4" />{l.title}</a></Button>)}</div>}
    </div>
  );
}
