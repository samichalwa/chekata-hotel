import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { StatCard } from "@/components/stat-card";
import { Banknote, Percent, Receipt, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ReportPeriod, periodQuery, thisMonth, type Dates } from "@/components/report-period";
import { errText, kes, plural, send } from "@/lib/shop";

type Line = { label: string; sales: number; amount: number };
type Cost = { label: string; amount: number; cost: number; profit: number };
type Report = {
  sales: number; revenue: number; delivery: number; cost: number; profit: number; margin: number; voided: { sales: number; amount: number }; byMethod: Line[]; byCustomer: Line[]; byChannel: Line[]; byCashier: Line[]; daily: Line[];
  byCategory: Cost[]; items: (Cost & { id: number; quantity: number; unit: string })[]; stock: { id: number; costValue: number; saleValue: number }[];
};
const today = (): Dates => { const t = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10); return { from: t, to: t }; };

export function ShopReports() {
  const [dates, setDates] = useState<Dates>(today);
  const wrong = !!dates.from && !!dates.to && dates.from > dates.to, q = periodQuery(dates);
  const { data: r, error } = useQuery<Report>({ queryKey: ["/api/shop/report", q], queryFn: () => send("GET", `/api/shop/report?${q}`), enabled: !wrong });
  const split = (title: string, rows: Line[]) => (
    <Card className="p-4"><h2 className="mb-2 text-sm font-semibold">{title}</h2>
      {!rows.length && <p className="text-sm text-muted-foreground">No sales.</p>}
      {rows.map((x) => <div key={x.label} className="py-1 text-sm"><div className="flex justify-between gap-2"><span>{x.label}</span><span className="font-medium tabular-nums">{kes(x.amount)}</span></div><div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${r?.revenue ? Math.max(2, (x.amount / r.revenue) * 100) : 0}%` }} /></div><p className="text-xs text-muted-foreground">{plural(x.sales, "sale")}</p></div>)}</Card>
  );
  const table = (title: string, rows: (Cost & { note?: string })[]) => (
    <Card className="overflow-x-auto p-0"><h2 className="px-4 pt-4 text-sm font-semibold">{title}</h2><Table>
      <TableHeader><TableRow><TableHead>Name</TableHead><TableHead className="text-right">Revenue</TableHead><TableHead className="hidden text-right sm:table-cell">Cost</TableHead><TableHead className="text-right">Profit</TableHead></TableRow></TableHeader>
      <TableBody>{!rows.length && <TableRow><TableCell colSpan={4} className="py-6 text-center text-sm text-muted-foreground">No sales.</TableCell></TableRow>}
        {rows.map((x) => <TableRow key={x.label}><TableCell>{x.label}{x.note && <div className="text-xs text-muted-foreground">{x.note}</div>}</TableCell><TableCell className="text-right tabular-nums">{kes(x.amount)}</TableCell><TableCell className="hidden text-right tabular-nums sm:table-cell">{kes(x.cost)}</TableCell><TableCell className="text-right tabular-nums">{kes(x.profit)}</TableCell></TableRow>)}</TableBody></Table></Card>
  );
  const stock = r?.stock ?? [];
  return (
    <div className="space-y-4">
      <ReportPeriod dates={dates} onChange={setDates} href={`/api/shop/report/export?${q}`}><div className="flex gap-2"><Button variant="outline" onClick={() => setDates(today())}>Today</Button><Button variant="outline" onClick={() => setDates(thisMonth())}>This month</Button></div></ReportPeriod>
      {error && <p className="text-sm text-destructive">{errText(error)}</p>}
      {r && <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><StatCard label="Sales" value={kes(r.revenue)} hint={plural(r.sales, "sale")} icon={Receipt} testId="stat-shop-revenue" /><StatCard label="Cost of goods" value={kes(r.cost)} icon={Banknote} testId="stat-shop-cost" /><StatCard label="Gross profit" value={kes(r.profit)} icon={TrendingUp} testId="stat-shop-profit" /><StatCard label="Margin" value={`${r.margin}%`} icon={Percent} /></div>
        {r.voided.sales > 0 && <p className="text-sm text-muted-foreground">{plural(r.voided.sales, "sale")} worth {kes(r.voided.amount)} voided in this period, not counted.</p>}
        <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-4">{split("Payment method", r.byMethod)}{split("Guests and walk-ins", r.byCustomer)}{split("Where sold", r.byChannel)}{split("Sold by", r.byCashier)}</div>
        <div className="grid items-start gap-3 lg:grid-cols-2">{table("Sales by category", [...r.byCategory, ...(r.delivery ? [{ label: "Room delivery", amount: r.delivery, cost: 0, profit: r.delivery }] : [])])}{table("Top 10 items", r.items.slice(0, 10).map((i) => ({ ...i, note: `${i.quantity} ${i.unit}` })))}</div>
        <Card className="p-4 text-sm"><h2 className="mb-1 font-semibold">Stock value now</h2>{plural(stock.length, "item")}: <b data-testid="text-stock-value">{kes(stock.reduce((a, s) => a + s.costValue, 0))}</b> at cost, <b>{kes(stock.reduce((a, s) => a + s.saleValue, 0))}</b> at selling price. The Excel file lists every item.</Card>
      </>}
    </div>
  );
}
