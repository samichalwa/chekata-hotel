import { Fragment, useState } from "react";
import type { Adjustments, Budget, BudgetLineRow, Group } from "@shared/budget-model";
import { monthName, NumberField, plainAmount } from "@/components/budget-fields";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

type Total = keyof Budget["totals"][number];
const PARTS: { group: Group; title: string; totals: [Total, string][] }[] = [
  { group: "income", title: "Income", totals: [["income", "Total income"]] },
  { group: "direct", title: "Direct costs", totals: [["direct", "Total direct costs"]] },
  { group: "operating", title: "Operating costs", totals: [["operating", "Total operating costs"], ["ebitda", "Operating profit"]] },
  { group: "below", title: "Depreciation and interest", totals: [["profit", "Net profit before tax"]] },
  { group: "cash", title: "Cash", totals: [["cash", "Cash after loan payments"]] },
];

export function BudgetTable({ budget, editable, adjustments, onChange }: { budget: Budget; editable: boolean; adjustments: Adjustments; onChange: (a: Adjustments) => void }) {
  const [shown, setShown] = useState("0"), [cell, setCell] = useState<null | { line: BudgetLineRow; i: number }>(null);
  const years = [0, 1, 2].map((y) => ({ a: y * 12, z: y * 12 + 12, name: `${monthName(budget.months[y * 12])} – ${monthName(budget.months[y * 12 + 11])}` })), all = shown === "all", at = all ? null : years[Number(shown)];
  const sum = (v: number[], a: number, z: number) => v.slice(a, z).reduce((s, x) => s + x, 0);
  const heads = at ? [...budget.months.slice(at.a, at.z).map(monthName), "Total"] : [...years.map((y) => y.name), "36 months"];
  const values = (v: number[]) => (at ? [...v.slice(at.a, at.z), sum(v, at.a, at.z)] : [...years.map((y) => sum(v, y.a, y.z)), sum(v, 0, 36)]);
  const first = "sticky left-0 z-10 bg-card px-3 py-2 text-left", number = "px-3 py-2 text-right tabular-nums whitespace-nowrap";
  const hasHand = budget.lines.some((l) => l.byHand.some(Boolean));
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-card-border p-3">
        <Select value={shown} onValueChange={setShown}>
          <SelectTrigger className="w-full sm:w-64" aria-label="Months shown" data-testid="select-budget-year"><SelectValue /></SelectTrigger>
          <SelectContent>{years.map((y, i) => <SelectItem key={i} value={String(i)}>{y.name}</SelectItem>)}<SelectItem value="all">All 36 months, by year</SelectItem></SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">KES.{editable && !all ? " Select an amount to set it by hand." : ""}{hasHand ? " Highlighted amounts were set by hand." : ""}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-sm" data-testid="table-budget">
          <thead><tr className="text-xs text-muted-foreground"><th className={cn(first, "min-w-36 max-w-36 border-b border-border font-medium sm:min-w-56 sm:max-w-none")}>Line</th>{heads.map((h, i) => <th key={i} className={cn(number, "border-b border-border font-medium")}>{h}</th>)}</tr></thead>
          <tbody>
            {PARTS.map((p) => (
              <Fragment key={p.group}>
                <tr><th scope="colgroup" className={cn(first, "pt-4 text-xs font-semibold text-muted-foreground")}>{p.title}</th><td colSpan={heads.length} /></tr>
                {budget.lines.filter((l) => l.group === p.group).map((l) => (
                  <tr key={l.code} data-testid={`row-budget-${l.code}`}>
                    <th scope="row" className={cn(first, "font-normal")}>{l.name}</th>
                    {values(l.amounts).map((v, k) => {
                      const i = at && k < 12 ? at.a + k : -1, hand = i >= 0 ? l.byHand[i] : false;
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
