// Shared pieces of the item and store cards: a face that never scrolls, and buttons that each open their own screen.
import { useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Lock, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useIsMobile } from "@/hooks/use-mobile";
import { CARD_ROWS, type CardRows } from "@shared/item-card";
import type { DefinitionListItem } from "@shared/schema";

export const amount = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const money = (v: number | null | undefined) => (v == null ? "—" : `KES ${amount(v)}`);
export const qty = (v: number) => v.toLocaleString("en-KE", { maximumFractionDigits: 3 });
export const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });
export const words = (s: string) => { const t = s.replace(/_/g, " "); return t.charAt(0).toUpperCase() + t.slice(1); };
export const labelOf = (list: DefinitionListItem[], v: string | null, none = "—") => list.find((x) => x.code === v)?.label ?? v ?? none;

/** Shows a list a page at a time, sized to the window, so a screen never needs scrolling. */
export function usePage<T>(rows: T[], per: number) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / per)), at = Math.min(page, pages - 1);
  const pager = pages > 1 && (
    <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
      <span className="tabular-nums">{at * per + 1}–{Math.min(rows.length, (at + 1) * per)} of {rows.length}</span>
      <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)}><ChevronLeft className="h-4 w-4" /></Button>
      <Button type="button" size="icon" variant="outline" className="h-8 w-8" aria-label="Next page" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} data-testid="button-next-page"><ChevronRight className="h-4 w-4" /></Button>
    </div>
  );
  return { shown: rows.slice(at * per, (at + 1) * per), pager, first: at * per, go: setPage };
}
const fit = (space: number, row: number, most: number) => Math.max(3, Math.min(most, Math.floor((window.innerHeight * 0.9 - space) / row)));

export type Col<T> = [head: string, cell: (r: T) => React.ReactNode, right?: boolean];
/** `when` adds a choice of period; `totals` sums whatever the period and search leave. */
type ListProps<T> = { cols: Col<T>[]; empty: string; find?: (r: T) => string; when?: (r: T) => number; totals?: (rows: T[]) => [label: string, value: string][] };
const PERIODS = [["all", "All dates"], ["month", "This month"], ["quarter", "Last 3 months"], ["year", "This year"]] as const;
/** Start of the period, in Nairobi time. */
function since(period: string) {
  const now = new Date(Date.now() + 3 * 3600e3), y = now.getUTCFullYear(), m = now.getUTCMonth();
  return period === "all" ? 0 : (period === "month" ? Date.UTC(y, m, 1) : period === "year" ? Date.UTC(y, 0, 1) : Date.UTC(y, m - 3, now.getUTCDate())) - 3 * 3600e3;
}
export function List<T>({ rows, cols, empty, find, when, totals }: ListProps<T> & { rows: T[] }) {
  const phone = useIsMobile();
  const [text, setText] = useState("");
  const [period, setPeriod] = useState("all");
  const asked = text.trim().toLowerCase();
  const from = since(period);
  const kept = rows.filter((r) => (!when || when(r) >= from) && (!find || !asked || find(r).toLowerCase().includes(asked)));
  const space = 250 + (totals ? 62 : 0);
  const { shown, pager, go } = usePage(kept, phone ? fit(space, 78, 8) : fit(space, 41, 12));
  if (!rows.length) return <p className="py-12 text-center text-sm text-muted-foreground">{empty}</p>;
  const last = cols[cols.length - 1];
  return (
    <div className="min-w-0 space-y-3">
      {(when || rows.length > 8) && (
        <div className="flex gap-2">
          {find && <Input type="search" className="min-w-0 max-w-xs flex-1" placeholder="Search" aria-label="Search this list" value={text} onChange={(e) => { setText(e.target.value); go(0); }} data-testid="input-card-search" />}
          {when && <Select value={period} onValueChange={(v) => { setPeriod(v); go(0); }}>
            <SelectTrigger className="w-36 shrink-0" aria-label="Period" data-testid="select-card-period"><SelectValue /></SelectTrigger>
            <SelectContent>{PERIODS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>}
        </div>
      )}
      {totals && <dl className="grid auto-cols-fr grid-flow-col gap-3 rounded-md bg-primary/5 px-3 py-2" data-testid="card-totals">{totals(kept).map(([l, v]) => <Fact key={l} label={l}>{v}</Fact>)}</dl>}
      {!kept.length ? <p className="py-8 text-center text-sm text-muted-foreground">Nothing found.</p> : phone ? (
        <ul className="divide-y divide-border border-y border-border">
          {shown.map((r, i) => (
            <li key={i} className="py-2.5 text-sm">
              <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate font-medium">{cols[0][1](r)}</span><span className="shrink-0 tabular-nums"><span className="mr-1.5 text-xs text-muted-foreground">{last[0]}</span>{last[1](r) || "—"}</span></div>
              <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{cols.slice(1, -1).map(([h, c, right], k) => { const v = c(r); return v === "" || v === "—" ? null : <span key={h}>{right ? `${h} ` : ""}{v}{k < cols.length - 3 ? " · " : ""}</span>; })}</div>
            </li>
          ))}
        </ul>
      ) : (
        <table className="w-full text-sm">
          <thead><tr className="border-b border-border">{cols.map(([h, , r]) => <th key={h} className={`px-2 pb-2 text-xs font-medium text-muted-foreground first:pl-0 last:pr-0 ${r ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
          <tbody>{shown.map((x, i) => <tr key={i} className="border-b border-border/60">{cols.map(([h, c, r]) => <td key={h} className={`max-w-[13rem] truncate px-2 py-2.5 first:pl-0 first:font-medium last:pr-0 ${r ? "text-right tabular-nums" : ""}`}>{c(x)}</td>)}</tr>)}</tbody>
        </table>
      )}
      {pager}
    </div>
  );
}

export function Guarded<T>({ data, ...rest }: ListProps<T> & { data: CardRows<T> }) {
  return data.rows ? <List rows={data.rows} {...rest} /> : <div className="py-12 text-center text-sm text-muted-foreground"><Lock className="mx-auto mb-3 h-5 w-5" />You can't see these records. {data.needs}</div>;
}

export const Fact = ({ label, children, sub, id }: { label: string; children: React.ReactNode; sub?: string; id?: string }) => (
  <div className="min-w-0" data-testid={id ? `card-${id}` : undefined}>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="truncate text-sm font-medium tabular-nums">{children}</dd>
    {sub && <dd className="truncate text-xs text-muted-foreground">{sub}</dd>}
  </div>
);

export type Screen = { key: string; label: string; icon: LucideIcon; count?: number | string; locked?: boolean; small?: boolean; note?: string; body: React.ReactNode };
export const countOf = (d: CardRows<unknown>) => (d.rows ? { count: d.rows.length >= CARD_ROWS ? `${CARD_ROWS}+` : d.rows.length } : { locked: true });

/** The card itself. `screens` become the buttons on its face; each opens in place of the face, with a way back. */
export function CardDialog({ open, onClose, name, sub, badges, face, screens, action, testId, waiting }: {
  open: boolean; onClose: () => void; name: string; sub: string; badges?: React.ReactNode; face: React.ReactNode; screens: Screen[]; action?: React.ReactNode; testId: string; waiting?: string;
}) {
  const [at, setAt] = useState<string | null>(null);
  const screen = screens.find((s) => s.key === at);
  const close = () => { setAt(null); onClose(); };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className={`max-h-[94dvh] grid-cols-[minmax(0,1fr)] gap-0 overflow-x-hidden p-0 focus:outline-none sm:p-0 ${screen && !screen.small ? "sm:max-w-5xl" : "sm:max-w-2xl"}`} data-testid={testId} tabIndex={-1} onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
        onEscapeKeyDown={(e) => { if (screen) { e.preventDefault(); setAt(null); } }}>
        <DialogHeader className="space-y-0.5 border-b border-border px-4 py-3 pr-12 text-left sm:px-6 sm:py-4 sm:pr-14">
          {screen ? (
            <div className="flex min-w-0 items-center gap-3">
              <Button type="button" size="sm" variant="outline" onClick={() => setAt(null)} data-testid="button-card-back"><ArrowLeft className="mr-1 h-4 w-4" /> Back</Button>
              <div className="min-w-0"><DialogTitle className="truncate text-base sm:text-lg">{screen.label}</DialogTitle><DialogDescription className="truncate text-xs">{name} · {sub}</DialogDescription></div>
            </div>
          ) : (
            <div className="flex min-w-0 items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
              <DialogTitle className="line-clamp-2 text-base leading-snug sm:text-xl sm:leading-snug">{name}</DialogTitle>
              <div className="flex min-w-0 items-center gap-2"><DialogDescription className="min-w-0 truncate">{sub}</DialogDescription>{badges && <span className="flex shrink-0 gap-1.5">{badges}</span>}</div>
              </div>
              {action && <div className="shrink-0">{action}</div>}
            </div>
          )}
        </DialogHeader>
        {waiting ? <p className="px-6 py-10 text-sm text-muted-foreground">{waiting}</p> : screen ? (
          <div className="min-w-0 px-4 py-4 sm:min-h-[16rem] sm:px-6" data-testid={`screen-${screen.key}`}>{screen.body}{screen.note && <p className="mt-3 text-xs text-muted-foreground">{screen.note}</p>}</div>
        ) : (
          <div className="min-w-0 space-y-3 px-4 py-3 sm:space-y-5 sm:px-6 sm:py-5">
            {face}
            <div className={`grid gap-2 ${screens.length % 3 ? "grid-cols-2" : "grid-cols-3"}`}>
              {screens.map((s) => (
                <button key={s.key} type="button" onClick={() => setAt(s.key)} data-testid={`button-open-${s.key}`}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-1 rounded-md border border-border px-2.5 py-1.5 text-left transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-nowrap sm:px-3 sm:py-3">
                  <s.icon className="h-4 w-4 shrink-0 text-primary" />
                  <span className="order-last w-full min-w-0 text-[13px] font-medium leading-tight sm:order-none sm:w-auto sm:flex-1">{s.label}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{s.locked ? <Lock className="h-3.5 w-3.5" aria-label="No access" /> : s.count}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
