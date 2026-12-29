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
      {totals && <dl className="grid auto-cols-fr grid-flow-col gap-3 rounded-lg bg-primary/[0.07] px-4 py-2.5" data-testid="card-totals">{totals(kept).map(([l, v]) => <Fact key={l} label={l}>{v}</Fact>)}</dl>}
      {!kept.length ? <p className="py-8 text-center text-sm text-muted-foreground">Nothing found.</p> : phone ? (
        <ul className="divide-y divide-border border-y border-border">
          {shown.map((r, i) => (
            <li key={i} className="py-2.5 text-sm">
              <div className="flex items-baseline justify-between gap-3"><span className="min-w-0 truncate font-medium">{cols[0][1](r)}</span><span className="shrink-0 tabular-nums"><span className="mr-1.5 text-xs text-muted-foreground">{last[0]}</span>{last[1](r) || "—"}</span></div>
              <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{cols.slice(1, -1).map(([h, c, right]) => ({ h, v: c(r), right })).filter(({ v }) => v !== "" && v !== "—").map(({ h, v, right }, k) => <span key={h}>{k ? " · " : ""}{right ? `${h} ` : ""}{v}</span>)}</div>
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

export const Fact = ({ label, children, sub, id, wrap }: { label: string; children: React.ReactNode; sub?: string; id?: string; wrap?: boolean }) => (
  <div className="min-w-0" data-testid={id ? `card-${id}` : undefined}>
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className={`${wrap ? "break-words" : "truncate"} text-sm font-medium tabular-nums`}>{children}</dd>
    {sub && <dd className="truncate text-xs text-muted-foreground">{sub}</dd>}
  </div>
);

export type Screen = { key: string; label: string; icon: LucideIcon; count?: number | string; locked?: boolean; small?: boolean; /** One of the large buttons. */ main?: boolean; note?: string; body: React.ReactNode };
export const countOf = (d: CardRows<unknown>) => (d.rows ? { count: d.rows.length >= CARD_ROWS ? `${CARD_ROWS}+` : d.rows.length } : { locked: true });

/** Shared look of the cards, their screens and their edit forms: dark header, light body. */
export const SHEET = "max-h-[94dvh] grid-cols-[minmax(0,1fr)] gap-0 overflow-x-hidden border-0 bg-card p-0 shadow-2xl focus:outline-none sm:p-0 [&>button:last-child]:right-4 [&>button:last-child]:top-4 [&>button:last-child]:text-sidebar-foreground sm:[&>button:last-child]:right-5 sm:[&>button:last-child]:top-5";
export const HEAD = "space-y-0 border-b-2 border-sidebar-primary bg-sidebar px-4 py-3.5 pr-12 text-left text-sidebar-foreground sm:px-6 sm:py-4 sm:pr-14";
export const TITLE = "!font-sans font-semibold normal-case !tracking-normal text-sidebar-accent-foreground";
/** The main button on the dark header. */
export const DARK_BUTTON = "border-transparent bg-sidebar-primary font-semibold text-sidebar-primary-foreground hover:bg-sidebar-primary/90";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The card itself. `screens` become the buttons on its face; each opens in place of the face, with a way back. */
export function CardDialog({ start = null, open, onClose, name, sub, badges, face, screens, action, testId, waiting }: {
  /** Opens one screen straight away; Back then closes. */
  start?: string | null; open: boolean; onClose: () => void; name: string; sub: string; badges?: React.ReactNode; face: React.ReactNode; screens: Screen[]; action?: React.ReactNode; testId: string; waiting?: string;
}) {
  const [at, setAt] = useState<string | null>(start);
  const screen = screens.find((s) => s.key === at);
  const close = () => { setAt(start); onClose(); };
  const back = () => (start ? close() : setAt(null));
  // What someone has no right to see isn't offered at all.
  const shown = screens.filter((s) => !s.locked), main = shown.filter((s) => s.main), more = shown.filter((s) => !s.main);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className={`${SHEET} ${(screen && !screen.small) || (start && !screen) ? "sm:max-w-5xl" : "sm:max-w-2xl"}`} data-testid={testId} tabIndex={-1} onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}
        onEscapeKeyDown={(e) => { if (screen) { e.preventDefault(); back(); } }}>
        <DialogHeader className={HEAD}>
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            {screen && <Button type="button" size="sm" variant="outline" className="shrink-0 border-transparent bg-sidebar-foreground/15 text-sidebar-accent-foreground hover:bg-sidebar-foreground/25" onClick={back} data-testid="button-card-back"><ArrowLeft className="mr-1 h-4 w-4" /> Back</Button>}
            <div className="min-w-0 flex-1">
              <DialogTitle className={`${TITLE} line-clamp-2 text-base leading-snug sm:text-lg sm:leading-snug`}>{screen ? screen.label : name}</DialogTitle>
              <div className="mt-0.5 flex min-w-0 items-center gap-2"><DialogDescription className="min-w-0 truncate text-xs text-sidebar-foreground/70 sm:text-[13px]">{screen ? `${name} · ${sub}` : sub}</DialogDescription>{!screen && badges && <span className="flex shrink-0 gap-1.5">{badges}</span>}</div>
            </div>
            {!screen && action && <div className="shrink-0">{action}</div>}
          </div>
        </DialogHeader>
        {waiting ? <p className="px-6 py-10 text-sm text-muted-foreground">{waiting}</p> : screen ? (
          <div className="min-w-0 px-4 py-4 sm:min-h-[16rem] sm:px-6 sm:py-5" data-testid={`screen-${screen.key}`}>{screen.body}{screen.note && <p className="mt-3 text-xs text-muted-foreground">{screen.note}</p>}</div>
        ) : (
          <div className="min-w-0 space-y-3 px-4 py-3.5 sm:space-y-5 sm:px-6 sm:py-5">
            {face}
            {main.length > 0 && <div className={`grid gap-2 sm:gap-3 ${main.length === 1 ? "grid-cols-1" : main.length === 2 ? "grid-cols-2" : main.length % 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
              {main.map((s) => (
                <button key={s.key} type="button" onClick={() => setAt(s.key)} data-testid={`button-open-${s.key}`}
                  className={`group min-w-0 rounded-lg bg-primary/[0.07] p-2.5 text-left transition-colors hover:bg-primary/[0.14] sm:p-3.5 ${FOCUS}`}>
                  <span className="flex items-center justify-between gap-2"><s.icon className="h-[18px] w-[18px] text-primary" /><span className="text-base font-semibold leading-none tabular-nums sm:text-lg">{s.count}</span></span>
                  <span className="mt-2 block text-[13px] font-medium leading-tight sm:mt-3">{s.label}</span>
                </button>
              ))}
            </div>}
            {more.length > 0 && (
              <div className="grid grid-cols-2 gap-x-4 border-t border-border/70 pt-1 sm:grid-cols-3 sm:gap-x-6 sm:pt-2">
                {more.map((s) => (
                  <button key={s.key} type="button" onClick={() => setAt(s.key)} data-testid={`button-open-${s.key}`}
                    className={`group flex min-w-0 items-center gap-2 rounded-md py-1.5 text-left text-[13px] transition-colors hover:text-primary sm:py-2 ${FOCUS}`}>
                    <s.icon className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" />
                    <span className="min-w-0 flex-1 leading-tight">{s.label}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{s.count}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The records buttons on an edit form, so history is one click away from either the card or the form. */
export function RecordButtons({ screens: all, onOpen, waiting, hide }: { /** Left out: what this person has no right to see. */ hide?: (key: string) => boolean; /** Shown instead of opening records, while there is nothing saved yet. */ waiting?: string; screens: readonly (readonly [key: string, label: string, icon: LucideIcon])[]; onOpen: (key: string) => void }) {
  const screens = all.filter(([k]) => !hide?.(k));
  if (!screens.length) return null;
  return (
    <div className="bg-primary/[0.07] px-4 py-2 sm:px-6">
    <div className={`grid gap-2 ${screens.length === 1 ? "grid-cols-1" : screens.length === 2 ? "grid-cols-2" : screens.length % 3 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`} role="group" aria-label="Records">
      {screens.map(([key, label, Icon]) => (
        <button key={key} type="button" disabled={!!waiting} onClick={() => onOpen(key)} data-testid={`button-record-${key}`}
          className={`flex min-h-9 min-w-0 items-center justify-center gap-2 rounded-md bg-card px-2 py-1.5 text-[13px] font-medium leading-tight shadow-sm transition-colors enabled:hover:text-primary disabled:cursor-not-allowed disabled:text-muted-foreground disabled:shadow-none ${FOCUS}`}>
          <Icon className="hidden h-4 w-4 shrink-0 text-primary sm:block" /><span className="min-w-0">{label}</span>
        </button>
      ))}
    </div>
    {waiting && <p className="mt-1.5 text-center text-xs text-muted-foreground">{waiting}</p>}
    </div>
  );
}
