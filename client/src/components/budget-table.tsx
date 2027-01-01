import { Fragment, useEffect, useRef, useState } from "react";
import { periodSum, yearName, yearStart, type Adjustments, type Budget, type BudgetLineRow, type Group } from "@shared/budget-model";
import { monthName, NumberField, plainAmount } from "@/components/budget-fields";
import { ViewPicker } from "@/components/budget-monthly";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type Total = keyof Budget["totals"][number];
const PARTS: { group: Group; title: string; totals: [Total, string][] }[] = [
  { group: "income", title: "Income", totals: [["income", "Total income"]] },
  { group: "direct", title: "Direct costs", totals: [["direct", "Total direct costs"]] },
  { group: "operating", title: "Operating costs", totals: [["operating", "Total operating costs"], ["ebitda", "Operating profit"]] },
  { group: "below", title: "Depreciation and interest", totals: [["profit", "Net profit before tax"]] },
  { group: "cash", title: "Cash", totals: [["cash", "Cash after loan payments"]] },
];

export function BudgetTable({ budget, at, editable, adjustments, onChange }: { budget: Budget; at: number; editable: boolean; adjustments: Adjustments; onChange: (a: Adjustments) => void }) {
  const [view, setView] = useState("months"), [cell, setCell] = useState<null | { line: BudgetLineRow; i: number }>(null);
  const start = yearStart(at), months = budget.months.slice(start, start + 12), all = view === "all";
  const heads = view === "period" ? [monthName(budget.months[at]), "YTD", "Full year"] : all ? [...[0, 12, 24].map((y) => yearName(budget.months, y, monthName)), "36 months"] : [...months.map(monthName), "Full year"];
  const values = (v: number[]) => { const p = periodSum(v, at); return view === "period" ? [p.month, p.ytd, p.year] : all ? [...[0, 12, 24].map((y) => periodSum(v, y).year), v.reduce((s, x) => s + x, 0)] : [...v.slice(start, start + 12), p.year]; };
  /** The month a column stands for, or -1 for a column of totals. */
  const monthAt = (k: number) => (view === "period" ? (k ? -1 : at) : !all && k < 12 ? start + k : -1);
  const first = "sticky left-0 z-10 bg-card py-2 pl-3 pr-2 text-left sm:px-3", number = "px-2 py-2 sm:px-3 text-right tabular-nums whitespace-nowrap";
  // The chosen month is brought into sight, next to the line names.
  const box = useRef<HTMLDivElement>(null), now = useRef<HTMLTableCellElement>(null);
  useEffect(() => { const b = box.current, c = now.current; if (b) b.scrollLeft = view === "months" && c ? c.offsetLeft - (c.parentElement!.firstElementChild as HTMLElement).offsetWidth : 0; }, [view, at]);
  const hasHand = budget.lines.some((l) => l.byHand.some(Boolean));
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-card-border p-3">
        <ViewPicker all value={view} onChange={setView} testId="select-budget-view" />
        <span className="text-xs text-muted-foreground">KES.{editable && !all ? " Select an amount to set it by hand." : ""}{hasHand ? " Highlighted amounts were set by hand." : ""}</span>
      </div>
      <div ref={box} className="relative overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-xs sm:text-sm" data-testid="table-budget">
          <thead><tr className="text-xs text-muted-foreground"><th className={cn(first, "min-w-28 max-w-28 border-b border-border font-medium sm:min-w-56 sm:max-w-none")}>Line</th>{heads.map((h, i) => <th key={i} ref={view === "months" && monthAt(i) === at ? now : undefined} className={cn(number, "border-b border-border font-medium", view === "months" && monthAt(i) === at && "text-foreground")}>{h}</th>)}</tr></thead>
          <tbody>
            {PARTS.map((p) => (
              <Fragment key={p.group}>
                <tr><th scope="colgroup" className={cn(first, "pt-4 text-xs font-semibold text-muted-foreground")}>{p.title}</th><td colSpan={heads.length} /></tr>
                {budget.lines.filter((l) => l.group === p.group).map((l) => (
                  <tr key={l.code} data-testid={`row-budget-${l.code}`}>
                    <th scope="row" className={cn(first, "font-normal")}>{l.name}</th>
                    {values(l.amounts).map((v, k) => {
                      const i = monthAt(k), hand = i >= 0 ? l.byHand[i] : false;
                      return i >= 0 && editable ? (
                        <td key={k} className="p-0"><button type="button" onClick={() => setCell({ line: l, i })} aria-label={`${l.name}, ${monthName(budget.months[i])}: ${plainAmount(v)}${hand ? ", set by hand" : ""}`} className={cn(number, "w-full hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", hand && "bg-accent font-medium")} data-testid={`cell-${l.code}-${budget.months[i]}`}>{plainAmount(v)}</button></td>
                      ) : <td key={k} className={cn(number, hand && "bg-accent font-medium", k === heads.length - 1 && "font-medium")}>{plainAmount(v)}</td>;
                    })}
                  </tr>
                ))}
                {p.totals.map(([k, name]) => (
                  <tr key={k} className="font-semibold" data-testid={`row-total-${k}`}><th scope="row" className={cn(first, "border-t border-border bg-muted")}>{name}</th>{values(budget.totals.map((t) => t[k])).map((v, i) => <td key={i} className={cn(number, "border-t border-border bg-muted", v < 0 && "text-destructive")}>{plainAmount(v)}</td>)}</tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {cell && <CellDialog cell={cell} budget={budget} adjustments={adjustments} onClose={() => setCell(null)} onChange={(a) => { onChange(a); setCell(null); }} />}
    </Card>
  );
}

function CellDialog({ cell: { line, i }, budget, adjustments, onClose, onChange }: { cell: { line: BudgetLineRow; i: number }; budget: Budget; adjustments: Adjustments; onClose: () => void; onChange: (a: Adjustments) => void }) {
  const [amount, setAmount] = useState(line.amounts[i]), [rest, setRest] = useState(false);
  const end = Math.floor(i / 12) * 12 + 12, months = budget.months.slice(i, rest ? end : i + 1), last = budget.months[end - 1];
  const put = (v: number | null) => {
    const by = { ...(adjustments[line.code] ?? {}) };
    for (const m of months) if (v === null) delete by[m]; else by[m] = v;
    const next = { ...adjustments, [line.code]: by };
    if (!Object.keys(by).length) delete next[line.code];
    onChange(next);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{line.name}, {monthName(budget.months[i])}</DialogTitle><DialogDescription>Calculated from the assumptions: {plainAmount(line.calculated[i])}</DialogDescription></DialogHeader>
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); put(amount); }}>
          <NumberField label="Amount (KES)" value={amount} onChange={(v) => setAmount(v ?? 0)} testId="input-cell-amount" />
          {i < end - 1 && <div className="flex items-center gap-2"><Checkbox id="cell-rest" checked={rest} onCheckedChange={(c) => setRest(!!c)} data-testid="checkbox-cell-rest" /><Label htmlFor="cell-rest">Apply to every month up to {monthName(last)}</Label></div>}
          <DialogFooter className="gap-2">
            {(line.byHand[i] || rest) && <Button type="button" variant="outline" onClick={() => put(null)} data-testid="button-cell-calculated">Use calculated amount</Button>}
            <Button type="submit" data-testid="button-cell-set">Set amount</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
