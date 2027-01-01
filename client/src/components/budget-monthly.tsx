import { Fragment, useState } from "react";
import { maxOf, periodOf, yearName, yearStart, type Assumptions, type Budget, type Driver, type DriverSection } from "@shared/budget-model";
import { monthName, NumberField } from "@/components/budget-fields";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** The budget year and month that every figure on the screen follows. */
export function PeriodPicker({ budget, at, onChange }: { budget: Budget; at: number; onChange: (i: number) => void }) {
  const first = yearStart(at), years = [0, 12, 24];
  return (
    <div className="flex w-full gap-2 sm:w-auto">
      <Select value={String(first)} onValueChange={(v) => onChange(Number(v) + (at - first))}>
        <SelectTrigger className="min-w-0 flex-1 sm:w-52 sm:flex-none" aria-label="Budget year" data-testid="select-period-year"><SelectValue /></SelectTrigger>
        <SelectContent>{years.map((y) => <SelectItem key={y} value={String(y)}>{yearName(budget.months, y, monthName)}</SelectItem>)}</SelectContent>
      </Select>
      <Select value={String(at)} onValueChange={(v) => onChange(Number(v))}>
        <SelectTrigger className="w-28 shrink-0 sm:w-32" aria-label="Month" data-testid="select-period-month"><SelectValue /></SelectTrigger>
        <SelectContent>{budget.months.slice(first, first + 12).map((m, k) => <SelectItem key={m} value={String(first + k)}>{monthName(m)}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

const SECTIONS: [DriverSection, string][] = [["staff", "Staffing"], ["rooms", "Rooms and occupancy"], ["food", "Restaurant, bar and events"], ["shops", "Shop rent"], ["streams", "Other income"], ["costs", "Running costs"]];
const two = (v: number) => Math.round(v * 100) / 100;
const show = (d: Driver, v: number) => (v ? `${(d.unit === "KES" && Math.abs(v) >= 100 ? Math.round(v) : two(v)).toLocaleString("en-KE")}${d.unit === "%" ? "%" : ""}` : d.unit === "%" ? "0%" : "–");
const label = (d: Driver) => (d.section === "food" && d.unit === "KES" ? `${d.name} (KES)` : d.name);

export function MonthlyAssumptions({ value: a, budget, at, editable, onChange }: { value: Assumptions; budget: Budget; at: number; editable: boolean; onChange: (a: Assumptions) => void }) {
  const [section, setSection] = useState<DriverSection>("staff"), [view, setView] = useState("period"), [open, setOpen] = useState<string | null>(null);
  const first = yearStart(at), months = budget.months.slice(first, first + 12), rows = budget.drivers.filter((d) => d.section === section), groups = Array.from(new Set(rows.map((d) => d.group)));
  const heads = view === "period" ? [monthName(budget.months[at]), "YTD", "Full year"] : [...months.map(monthName), "Full year"];
  const name = "sticky left-0 z-10 bg-card py-2 pl-3 pr-2 text-left sm:px-3", number = "px-2 py-2 sm:px-3 text-right tabular-nums whitespace-nowrap";
  const now = budget.drivers.find((d) => d.key === open);
  return (
    <Card className="overflow-hidden" data-testid="card-monthly-assumptions">
      <div className="flex flex-wrap items-center gap-2 border-b border-card-border p-3">
        <Select value={section} onValueChange={(v) => setSection(v as DriverSection)}>
          <SelectTrigger className="min-w-0 flex-1 sm:w-60 sm:flex-none" aria-label="Assumptions shown" data-testid="select-assumption-section"><SelectValue /></SelectTrigger>
          <SelectContent>{SECTIONS.map(([k, t]) => <SelectItem key={k} value={k}>{t}</SelectItem>)}</SelectContent>
        </Select>
        <ViewPicker value={view} onChange={setView} testId="select-assumption-view" />
        <span className="w-full text-xs text-muted-foreground lg:w-auto">{editable ? "Select a line to set its months." : "Select a line to see its months."}{rows.some((d) => d.byHand.some(Boolean)) ? " Highlighted values were set for that month." : ""}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-xs sm:text-sm" data-testid="table-monthly-assumptions">
          <thead><tr className="text-xs text-muted-foreground"><th className={cn(name, "min-w-32 max-w-32 border-b border-border font-medium sm:min-w-56 sm:max-w-none")}>Assumption</th>{heads.map((h, i) => <th key={i} className={cn(number, "border-b border-border font-medium", view === "months" && i === at - first && "text-foreground")}>{h}</th>)}</tr></thead>
          <tbody>
            {!rows.length && <tr><td colSpan={heads.length + 1} className="p-6 text-center text-muted-foreground">Nothing entered yet.</td></tr>}
            {groups.map((g) => (
              <Fragment key={g}>
                <tr><th scope="colgroup" className={cn(name, "pt-4 text-xs font-semibold text-muted-foreground")}>{g}</th><td colSpan={heads.length} /></tr>
                {rows.filter((d) => d.group === g).map((d) => {
                  const p = periodOf(d, at), cells = view === "period" ? [{ v: p.month, i: at }, { v: p.ytd, i: -1 }, { v: p.year, i: -1 }] : [...months.map((_, k) => ({ v: d.values[first + k], i: first + k })), { v: p.year, i: -1 }];
                  const shut = (k: number) => cells[k].i >= 0 ? d.closed[cells[k].i] : d.closed.slice(first, view === "period" && k === 1 ? at + 1 : first + 12).every(Boolean);
                  return (
                    <tr key={d.key} className="group cursor-pointer" onClick={() => setOpen(d.key)} data-testid={`row-driver-${d.key}`}>
                      <th scope="row" className={cn(name, "font-normal group-hover:bg-accent")}><button type="button" className="text-left underline-offset-4 group-hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{label(d)}</button></th>
                      {cells.map((c, k) => <td key={k} className={cn(number, "group-hover:bg-accent", c.i >= 0 && d.byHand[c.i] && "bg-accent font-medium", k === cells.length - 1 && "font-medium")}>{shut(k) ? "–" : show(d, c.v)}</td>)}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-card-border px-3 py-2 text-xs text-muted-foreground">YTD and full year add up amounts and units, average rates and percentages, and show people and rooms at the end of the period.</p>
      {now && <MonthsDialog d={now} budget={budget} first={first} a={a} editable={editable} onChange={onChange} onClose={() => setOpen(null)} />}
    </Card>
  );
}

export function ViewPicker({ value, onChange, testId, all }: { value: string; onChange: (v: string) => void; testId: string; all?: boolean }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="min-w-0 flex-1 sm:w-56 sm:flex-none" aria-label="Columns shown" data-testid={testId}><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="period">Month, YTD and full year</SelectItem><SelectItem value="months">Every month</SelectItem>{all && <SelectItem value="all">All 36 months, by year</SelectItem>}</SelectContent>
    </Select>
  );
}

function MonthsDialog({ d, budget, first, a, editable, onChange, onClose }: { d: Driver; budget: Budget; first: number; a: Assumptions; editable: boolean; onChange: (a: Assumptions) => void; onClose: () => void }) {
  const idx = Array.from({ length: 12 }, (_, k) => first + k), usable = idx.filter((i) => !d.closed[i]), value = (i: number) => (d.byHand[i] ? d.values[i] : two(d.values[i]));
  const put = (v: Record<number, number | null>) => {
    const by = { ...(a.monthly?.[d.key] ?? {}) };
    for (const [i, x] of Object.entries(v)) if (x === null) delete by[budget.months[Number(i)]]; else by[budget.months[Number(i)]] = x;
    const monthly = { ...(a.monthly ?? {}), [d.key]: by };
    if (!Object.keys(by).length) delete monthly[d.key];
    onChange({ ...a, monthly });
  };
  const year = periodOf(d, first).year;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="px-5 sm:px-0">{d.name}{d.group !== d.name ? `, ${d.group.charAt(0).toLowerCase()}${d.group.slice(1)}` : ""}</DialogTitle>
          <DialogDescription>{yearName(budget.months, first, monthName)}. {d.kind === "sum" ? "Full year" : d.kind === "avg" ? "Average" : "At year end"}: {usable.length ? show(d, year) : "–"}{!editable && ". View only"}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={!editable} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-0.5 pb-1">
          {!usable.length ? <p className="py-4 text-sm text-muted-foreground">The hotel isn't open in this year.</p> : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {usable.map((i) => <NumberField key={i} label={monthName(budget.months[i])} value={value(i)} max={maxOf(d.key)} className={d.byHand[i] ? "bg-accent font-medium" : undefined} onChange={(v) => put({ [i]: v ?? 0 })} testId={`input-month-${budget.months[i]}`} />)}
            </div>
          )}
        </fieldset>
        <DialogFooter className="gap-2">
          {editable && usable.length > 0 && <>
            {idx.some((i) => d.byHand[i]) && <Button type="button" variant="ghost" onClick={() => put(Object.fromEntries(idx.map((i) => [i, null])))} data-testid="button-months-reset">Use starting figures</Button>}
            <Button type="button" variant="outline" onClick={() => put(Object.fromEntries(usable.map((i) => [i, value(usable[0])])))} data-testid="button-months-fill">Copy {monthName(budget.months[usable[0]])} to all</Button>
          </>}
          <Button onClick={onClose} data-testid="button-months-done">{editable ? "Done" : "Close"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
