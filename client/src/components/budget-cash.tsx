import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { yearsOf, type BudgetCash, type BudgetCashMonth, type BudgetCashYear } from "@shared/cash-forecast";

const P = "/api/cash-forecast/budget";
const whole = (v: number) => Math.round(v).toLocaleString("en-KE");
const name = (m: string, month: "short" | "long" = "short") => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-GB", { month, year: "numeric", timeZone: "UTC" });
type Open = BudgetCashMonth | BudgetCashYear;

function Lines({ x, minimum, onClose }: { x: Open; minimum: number; onClose: () => void }) {
  const state = "state" in x ? x.state : null;
  const row = (label: string, v: number, strong = false) => <div className={cn("flex justify-between gap-3 text-sm", strong && "font-semibold")}><span>{label}</span><span className="tabular-nums">{formatKES(v)}</span></div>;
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
    <DialogHeader><DialogTitle>{"year" in x ? x.year : name(x.month, "long")}</DialogTitle><DialogDescription>{state === "done" ? "What really came in and went out" : state === "now" ? "What has happened so far, and the rest of this month's budget" : state === "ahead" ? "What the budget expects this month" : "The whole year"}</DialogDescription></DialogHeader>
    {row("Cash at the start", x.open)}
    {(["in", "out"] as const).map((d) => <div key={d} className="space-y-1 border-t pt-2" data-testid={`budget-${d}`}>{row(d === "in" ? "Money in" : "Money out", x[d], true)}
      {x.lines.filter((l) => l.direction === d).map((l) => <div key={`${l.kind}${l.label}`} className="flex justify-between gap-3 text-sm"><span className="min-w-0">{l.label}{l.kind === "item" && <span className="text-xs text-muted-foreground"> (expected money)</span>}</span><span className="shrink-0 tabular-nums">{formatKES(l.amount)}</span></div>)}</div>)}
    <div className={cn("border-t pt-2", x.close < minimum && "text-destructive")}>{row("Cash at the end", x.close, true)}</div>
  </DialogContent></Dialog>;
}

export function BudgetCashTab() {
  const [items, setItems] = useState(true), [picked, setPicked] = useState<string | null>(null), [open, setOpen] = useState<Open | null>(null), q = `?items=${items ? 1 : 0}`;
  const { data: f, error } = useQuery<BudgetCash>({ queryKey: ["/api/cash-forecast", "budget", items], queryFn: async () => (await apiRequest("GET", P + q)).json(), placeholderData: (old) => old, refetchOnMount: "always" });
  if (!f) return <Card className={cn("p-6 text-sm", error ? "text-destructive" : "text-muted-foreground")}>{error ? errText(error) : "Loading…"}</Card>;
  if (!f.months.length) return <Card className="p-6 text-sm text-muted-foreground" data-testid="text-no-budget">There is no approved budget yet. Approve one under Budgeting and the forecast appears here.</Card>;

  const years = yearsOf(f.months), year = years.find((y) => y.year === (picked ?? f.today.slice(0, 4))) ?? years[0], min = f.minimum, ahead = f.months.filter((m) => m.state !== "done"), low = ahead.reduce((a, m) => (m.close < a.close ? m : a)), short = ahead.find((m) => m.close < min), limit = min ? "the minimum cash" : "zero";
  const cell = "px-1.5 py-2 text-right tabular-nums whitespace-nowrap sm:px-3", link = "rounded text-left font-medium underline decoration-dotted underline-offset-2";
  const line = (x: Open, label: string, key: string, strong = false) => <tr key={key} className={cn("cursor-pointer border-t hover:bg-muted/50", strong && "bg-muted/40 font-semibold")} onClick={() => setOpen(x)} data-testid={`row-budget-${key}`}>
    <th scope="row" className="py-2 pl-3 pr-1 text-left font-normal"><button type="button" className={link}>{label}</button>{"state" in x && x.state !== "ahead" && <span className="block text-xs text-muted-foreground">{x.state === "done" ? "Actual" : "This month"}</span>}</th>
    <td className={cn(cell, "hidden sm:table-cell")}>{whole(x.open)}</td><td className={cell}>{whole(x.in)}</td><td className={cell}>{whole(x.out)}</td><td className={cn(cell, "pr-3 font-semibold", x.close < min && "text-destructive")}>{whole(x.close)}</td></tr>;
  const box = (label: string, v: number, hint: string, bad = false, id = "") => <Card className="p-4"><div className="text-xs text-muted-foreground">{label}</div><div className={cn("text-lg font-semibold", bad && "text-destructive")} data-testid={id}>{formatKES(v)}</div><div className="text-xs text-muted-foreground">{hint}</div></Card>;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="text-sm text-muted-foreground" data-testid="text-budget-name">{f.budget}</span>
      {f.items > 0 && <label className="flex items-center gap-2 text-sm"><Switch checked={items} onCheckedChange={setItems} data-testid="switch-items" />Add expected money</label>}
      <div className="flex gap-2 sm:ml-auto"><Button size="sm" variant="outline" asChild><a href={`${P}/excel${q}`} data-testid="link-budget-cash-excel"><FileSpreadsheet className="mr-1 h-4 w-4" />Excel</a></Button><Button size="sm" variant="outline" asChild><a href={`${P}/pdf${q}`} target="_blank" rel="noreferrer" data-testid="link-budget-cash-pdf"><FileText className="mr-1 h-4 w-4" />PDF</a></Button></div>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      {box("Cash now", f.cashNow, f.accounts.map((a) => `${a.name} ${whole(a.balance)}`).join(", ") || "No bank account is counted", false, "text-budget-cash-now")}
      {box("Lowest month end", low.close, short ? `${name(low.month)}. Cash first falls below ${limit} in ${name(short.month)}` : `${name(low.month)}. Cash stays above ${limit}`, !!short, "text-budget-cash-low")}
      {box(`End of ${year.year}`, year.close, `In ${whole(year.in)}, out ${whole(year.out)}`, year.close < min, "text-budget-cash-end")}
    </div>
    <div className="flex gap-2" role="group" aria-label="Year">{years.map((y) => <Button key={y.year} size="sm" variant={y === year ? "default" : "outline"} aria-pressed={y === year} onClick={() => setPicked(y.year)} data-testid={`button-year-${y.year}`}>{y.year}</Button>)}</div>
    <Card className="overflow-x-auto"><table className="w-full text-xs sm:text-sm" data-testid="table-budget-cash">
      <thead><tr className="text-muted-foreground"><th className="py-2 pl-3 pr-1 text-left font-normal">KES</th><th className={cn(cell, "hidden font-normal sm:table-cell")}>Cash at the start</th><th className={cn(cell, "font-normal")}>Money in</th><th className={cn(cell, "font-normal")}>Money out</th><th className={cn(cell, "pr-3 font-normal")}>Cash at the end</th></tr></thead>
      <tbody>{year.months.map((m) => line(m, name(m.month), m.month))}{line(year, `${year.year} total`, year.year, true)}</tbody></table></Card>
    <p className="text-xs text-muted-foreground">Choose a month to see what makes it up. Budgeted amounts are taken as received and paid in their own month. Depreciation is left out because no money is paid.</p>
    {open && <Lines x={open} minimum={min} onClose={() => setOpen(null)} />}
  </div>;
}
