import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet, FileText } from "lucide-react";
import { CashBox, MonthTable, monthName, whole, type MonthRow } from "@/components/month-table";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { errText } from "@/lib/api-error";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { yearsOf, type BudgetCash, type BudgetCashLine } from "@shared/cash-forecast";

const P = "/api/cash-forecast/budget";
const HINT = { done: "What really came in and went out", now: "What has happened so far, and the rest of this month's budget", ahead: "What the budget expects this month" }, NOTE = { done: "Actual", now: "This month", ahead: undefined };
const linesOf = (l: BudgetCashLine[]): MonthRow["lines"] => l.map((x) => ({ direction: x.direction, group: x.kind === "actual" ? (x.direction === "in" ? "Received" : "Paid") : x.label, label: x.label, small: x.kind === "item" ? "Expected money" : undefined, amount: x.amount }));

export function BudgetCashTab() {
  const [items, setItems] = useState(true), [picked, setPicked] = useState<string | null>(null), q = `?items=${items ? 1 : 0}`;
  const { data: f, error } = useQuery<BudgetCash>({ queryKey: ["/api/cash-forecast", "budget", items], queryFn: async () => (await apiRequest("GET", P + q)).json(), placeholderData: (old) => old, refetchOnMount: "always" });
  if (!f) return <Card className={cn("p-6 text-sm", error ? "text-destructive" : "text-muted-foreground")}>{error ? errText(error) : "Loading…"}</Card>;
  if (!f.months.length) return <Card className="p-6 text-sm text-muted-foreground" data-testid="text-no-budget">There is no approved budget yet. Approve one under Budgeting and the forecast appears here.</Card>;

  const years = yearsOf(f.months), year = years.find((y) => y.year === (picked ?? f.today.slice(0, 4))) ?? years[0], min = f.minimum, ahead = f.months.filter((m) => m.state !== "done"), low = ahead.reduce((a, m) => (m.close < a.close ? m : a)), short = ahead.find((m) => m.close < min), limit = min ? "the minimum cash" : "zero";
  return <div className="flex flex-col gap-4">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="text-sm text-muted-foreground" data-testid="text-budget-name">{f.budget}</span>
      {f.items > 0 && <label className="flex items-center gap-2 text-sm"><Switch checked={items} onCheckedChange={setItems} data-testid="switch-items" />Add expected money</label>}
      <div className="flex gap-2 sm:ml-auto"><Button size="sm" variant="outline" asChild><a href={`${P}/excel${q}`} data-testid="link-budget-cash-excel"><FileSpreadsheet className="mr-1 h-4 w-4" />Excel</a></Button><Button size="sm" variant="outline" asChild><a href={`${P}/pdf${q}`} target="_blank" rel="noreferrer" data-testid="link-budget-cash-pdf"><FileText className="mr-1 h-4 w-4" />PDF</a></Button></div>
    </div>
    <div className="grid grid-cols-2 gap-3 max-sm:order-last sm:grid-cols-3">
      <CashBox label="Cash now" v={f.cashNow} hint={f.accounts.map((a) => `${a.name} ${whole(a.balance)}`).join(", ") || "No bank account is counted"} id="text-budget-cash-now" />
      <CashBox label="Lowest month end" v={low.close} hint={short ? `${monthName(low.month)}. Cash first falls below ${limit} in ${monthName(short.month)}` : `${monthName(low.month)}. Cash stays above ${limit}`} bad={!!short} id="text-budget-cash-low" />
      <CashBox label={`End of ${year.year}`} v={year.close} hint={`In ${whole(year.in)}, out ${whole(year.out)}`} bad={year.close < min} id="text-budget-cash-end" className="col-span-2 sm:col-span-1" />
    </div>
    <div className="flex gap-2" role="group" aria-label="Year">{years.map((y) => <Button key={y.year} size="sm" variant={y === year ? "default" : "outline"} aria-pressed={y === year} onClick={() => setPicked(y.year)} data-testid={`button-year-${y.year}`}>{y.year}</Button>)}</div>
    <MonthTable key={year.year} rows={year.months.map((m) => ({ ...m, key: m.month, label: monthName(m.month), title: monthName(m.month, "long"), hint: HINT[m.state], note: NOTE[m.state], lines: linesOf(m.lines) }))} total={{ ...year, key: year.year, label: `${year.year} total`, title: year.year, hint: "The whole year", lines: linesOf(year.lines) }} minimum={min} testId="table-budget-cash" />
    <p className="text-xs text-muted-foreground">Budgeted amounts are taken as received and paid in their own month. Depreciation is left out because no money is paid.</p>
  </div>;
}
