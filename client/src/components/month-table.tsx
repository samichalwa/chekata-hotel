// Cash by month as one plain table, used by both parts of the cash forecast. It fits a phone without turning into cards.
import { Fragment, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatKES } from "@/lib/format";
import { cn } from "@/lib/utils";

export const whole = (v: number) => Math.round(v).toLocaleString("en-KE");
export const monthName = (m: string, month: "short" | "long" = "short") => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-GB", { month, year: "numeric", timeZone: "UTC" });
/** `group` is the row a line belongs to in the table of every line; `label` is its own name in the month's details. */
export type MonthLine = { direction: "in" | "out"; group: string; label: string; small?: string; amount: number };
export type MonthRow = { key: string; label: string; title: string; hint: string; note?: string; open: number; in: number; out: number; close: number; lines: MonthLine[] };

export const CashBox = ({ label, v, hint, bad, id, className }: { label: string; v: number; hint: string; bad?: boolean; id: string; className?: string }) => <Card className={cn("p-3 sm:p-4", className)}><div className="text-xs text-muted-foreground">{label}</div><div className={cn("text-lg font-semibold", bad && "text-destructive")} data-testid={id}>{formatKES(v)}</div><div className="text-xs text-muted-foreground">{hint}</div></Card>;

function Details({ x, minimum, onClose }: { x: MonthRow; minimum: number; onClose: () => void }) {
  const row = (label: string, v: number, strong = false) => <div className={cn("flex justify-between gap-3 text-sm", strong && "font-semibold")}><span>{label}</span><span className="tabular-nums">{formatKES(v)}</span></div>;
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-lg overflow-y-auto">
    <DialogHeader><DialogTitle>{x.title}</DialogTitle><DialogDescription>{x.hint}</DialogDescription></DialogHeader>
    {row("Cash at the start", x.open)}
    {(["in", "out"] as const).map((d) => <div key={d} className="space-y-1 border-t pt-2" data-testid={`month-${d}`}>{row(d === "in" ? "Money in" : "Money out", x[d], true)}
      {x.lines.filter((l) => l.direction === d).map((l, i) => <div key={i} className="flex justify-between gap-3 text-sm"><span className="min-w-0">{l.label}{l.small && <span className="block text-xs text-muted-foreground">{l.small}</span>}</span><span className="shrink-0 tabular-nums">{formatKES(l.amount)}</span></div>)}</div>)}
    <div className={cn("border-t pt-2", x.close < minimum && "text-destructive")}>{row("Cash at the end", x.close, true)}</div>
  </DialogContent></Dialog>;
}

export function MonthTable({ rows, total, minimum, testId }: { rows: MonthRow[]; total: MonthRow; minimum: number; testId: string }) {
  const [every, setEvery] = useState(false), [open, setOpen] = useState<MonthRow | null>(null), cols = [...rows, total];
  const cell = "px-1.5 py-2 text-right tabular-nums whitespace-nowrap sm:px-3", link = "rounded text-left font-medium underline decoration-dotted underline-offset-2", low = (v: number) => v < minimum && "text-destructive";
  const first = "sticky left-0 z-10 min-w-28 max-w-28 bg-card py-2 pl-3 pr-2 text-left sm:min-w-48 sm:max-w-none", groups = (d: string) => Array.from(new Set(total.lines.filter((l) => l.direction === d).map((l) => l.group))), at = (x: MonthRow, d: string, g: string) => x.lines.filter((l) => l.direction === d && l.group === g).reduce((t, l) => t + l.amount, 0);
  const strong = (label: string, get: (x: MonthRow) => number, red = false) => <tr className="font-semibold"><th scope="row" className={cn(first, "border-t bg-muted")}>{label}</th>{cols.map((x) => <td key={x.key} className={cn(cell, "border-t bg-muted", red && low(get(x)))}>{whole(get(x))}</td>)}</tr>;
  return <Card className="overflow-hidden">
    <div className="flex items-center gap-2 border-b p-2" role="group" aria-label="What to show">{([[false, "Summary"], [true, "Every line"]] as const).map(([v, t]) => <Button key={t} size="sm" variant={every === v ? "secondary" : "ghost"} aria-pressed={every === v} onClick={() => setEvery(v)} data-testid={`button-show-${v ? "lines" : "summary"}`}>{t}</Button>)}<span className="ml-auto pr-1 text-xs text-muted-foreground">KES</span></div>
    <div className="overflow-x-auto">{!every ? <table className="w-full text-xs sm:text-sm" data-testid={testId}>
      <thead><tr className="text-muted-foreground"><th className="py-2 pl-3 pr-1 text-left font-normal">Month</th><th className={cn(cell, "hidden font-normal sm:table-cell")}>Cash at the start</th><th className={cn(cell, "font-normal")}>Money in</th><th className={cn(cell, "font-normal")}>Money out</th><th className={cn(cell, "pr-3 font-normal")}>Cash at the end</th></tr></thead>
      <tbody>{cols.map((x) => <tr key={x.key} className={cn("cursor-pointer border-t hover:bg-muted/50", x === total && "bg-muted font-semibold")} onClick={() => setOpen(x)} data-testid={`row-month-${x.key}`}>
        <th scope="row" className="py-2 pl-3 pr-1 text-left font-normal"><button type="button" className={link}>{x.label}</button>{x.note && <span className="block text-xs text-muted-foreground">{x.note}</span>}</th>
        <td className={cn(cell, "hidden sm:table-cell")}>{whole(x.open)}</td><td className={cell}>{whole(x.in)}</td><td className={cell}>{whole(x.out)}</td><td className={cn(cell, "pr-3 font-semibold", low(x.close))}>{whole(x.close)}</td></tr>)}</tbody></table>
      : <table className="w-full border-separate border-spacing-0 text-xs sm:text-sm" data-testid={`${testId}-lines`}>
        <thead><tr className="text-muted-foreground"><th className={cn(first, "font-normal")}>Line</th>{cols.map((x) => <th key={x.key} className={cn(cell, "font-normal")}><button type="button" className={link} onClick={() => setOpen(x)}>{x.label}</button>{x.note && <span className="block text-xs">{x.note}</span>}</th>)}</tr></thead>
        <tbody>{strong("Cash at the start", (x) => x.open)}
          {(["in", "out"] as const).map((d) => <Fragment key={d}>{groups(d).map((g) => <tr key={g}><th scope="row" className={cn(first, "font-normal")}>{g}</th>{cols.map((x) => { const v = at(x, d, g); return <td key={x.key} className={cn(cell, x === total && "font-medium")}>{v ? whole(v) : "–"}</td>; })}</tr>)}
            {strong(d === "in" ? "Money in" : "Money out", (x) => x[d])}</Fragment>)}
          {strong("Cash at the end", (x) => x.close, true)}</tbody></table>}</div>
    <p className="border-t px-3 py-2 text-xs text-muted-foreground">Choose a month to see what makes it up.</p>
    {open && <Details x={open} minimum={minimum} onClose={() => setOpen(null)} />}
  </Card>;
}
