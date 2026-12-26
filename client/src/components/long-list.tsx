// Long lists: at most 200 records on the screen at a time, with a search and Previous / Next to reach the rest.
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const LIST_MAX = 200;

/** Which page is open. It goes back to the first one when the list gets shorter, as it does when someone searches. */
export function usePages(total: number) {
  const [state, setState] = useState({ page: 0, total });
  let page = state.page;
  if (total !== state.total) {
    if (total < state.total) page = 0;
    setState({ page, total });
  }
  const start = page * LIST_MAX;
  return { start, end: Math.min(start + LIST_MAX, total), total, go: (by: number) => setState({ page: page + by, total }) };
}
export type Pages = ReturnType<typeof usePages>;

export function PageButtons({ pages, className }: { pages: Pages; className?: string }) {
  if (pages.total <= LIST_MAX) return null;
  const go = (by: number) => (e: MouseEvent<HTMLElement>) => {
    const list = e.currentTarget.closest("table, [data-long-list]");
    pages.go(by);
    requestAnimationFrame(() => list?.scrollIntoView({ block: "start", inline: "start" }));
  };
  const n = (v: number) => v.toLocaleString("en-KE");
  return (
    <div className={cn("flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-sm font-normal", className)} data-testid="list-pages">
      <span className="tabular-nums text-muted-foreground">{n(pages.start + 1)} to {n(pages.end)} of {n(pages.total)}</span>
      <span className="flex gap-2">
        <Button type="button" size="sm" variant="outline" disabled={pages.start === 0} onClick={go(-1)} data-testid="button-list-previous">Previous</Button>
        <Button type="button" size="sm" variant="outline" disabled={pages.end >= pages.total} onClick={go(1)} data-testid="button-list-next">Next</Button>
      </span>
    </div>
  );
}

/** `words` gives the text a record can be found by. `rows` is what to draw. */
export function useLongList<T>(all: T[], words?: (row: T) => unknown[]) {
  const [text, setText] = useState("");
  const asked = text.trim().toLowerCase();
  const found = asked && words ? all.filter((r) => words(r).filter(Boolean).join(" ").toLowerCase().includes(asked)) : all;
  const pages = usePages(found.length);
  return {
    text, setText, pages, matches: found, total: all.length, found: found.length, rows: found.slice(pages.start, pages.end),
    /** "12 orders", or "3 of 12 orders" while searching. */
    count: (one: string, many = `${one}s`) => `${asked ? `${found.length} of ` : ""}${all.length} ${all.length === 1 ? one : many}`,
  };
}
type List = Pick<ReturnType<typeof useLongList>, "text" | "setText" | "pages" | "total" | "found">;

export function ListSearch({ list, label, className }: { list: List; label: string; className?: string }) {
  if (list.total <= 8 && !list.text) return null;
  return <Input type="search" className={cn("order-last h-9 w-full sm:order-none sm:mr-auto sm:w-64", className)} placeholder="Search" aria-label={label} value={list.text} onChange={(e) => list.setText(e.target.value)} data-testid="input-list-search" />;
}

/** For lists that are not tables: "Nothing found." or the Previous / Next row. Tables bring their own Previous / Next. */
export function ListEnd({ list }: { list: List }) {
  if (list.text && !list.found) return <p className="p-8 text-center text-sm text-muted-foreground">Nothing found.</p>;
  return <PageButtons pages={list.pages} className="border-t border-border p-3 sm:px-4" />;
}

/** The same message as a table row. */
export const nothingFound = (list: List) => list.text && !list.found ? <tr><td colSpan={99} className="p-8 text-center text-sm text-muted-foreground">Nothing found.</td></tr> : null;
