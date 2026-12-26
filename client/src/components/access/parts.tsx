import { useEffect, useMemo, useRef, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CODE_PREFIXES } from "@shared/access-codes";
import type { AccessRegister } from "@shared/access-types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { queryClient } from "@/lib/queryClient";

/** The register of codes, with the names an administrator has given them. */
export function useRegister() {
  const { data } = useQuery<AccessRegister>({ queryKey: ["/api/access/register"] });
  const names = useMemo(() => new Map([...(data?.areas ?? []), ...(data?.codes ?? [])].map((c) => [c.code, c])), [data]);
  return { register: data, names };
}
export const refreshAccess = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(access|auth\/me|users)/.test(String(q.queryKey[0])) });

/** Tables show codes only. The name of the code under the pointer, finger or keyboard shows on this line, which never moves. */
export function CodeNames({ names, idle, className, children }: { names: Map<string, { name: string; description: string }>; idle: string; className?: string; children: ReactNode }) {
  const [code, setCode] = useState<string | null>(null), at = code ? names.get(code) : undefined;
  const show = (e: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => { const c = (e.target as HTMLElement).closest?.("[data-code]")?.getAttribute("data-code"); if (c) setCode(c); };
  return (
    <div className={cn("space-y-2", className)} onMouseOver={show} onFocus={show} onClick={show}>
      <p className="truncate rounded-md bg-muted px-3 py-1.5 text-sm" data-testid="text-code-name">
        {at ? <><span className="font-mono text-xs">{code}</span> <span className="font-medium">{at.name}</span>{at.description && <span className="text-muted-foreground"> · {at.description}</span>}</> : <span className="text-muted-foreground">{idle}</span>}
      </p>
      {children}
    </div>
  );
}

/** One group of codes at a time, chosen by its three letters. */
export function PrefixPicker({ value, onPick, marked }: { value: string; onPick: (p: string) => void; marked?: ReadonlySet<string> }) {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label="Code group">
      {Object.keys(CODE_PREFIXES).map((p) => (
        <button key={p} type="button" aria-pressed={p === value} title={CODE_PREFIXES[p]} onClick={() => onPick(p)} data-testid={`prefix-${p}`}
          className={cn("min-h-8 rounded-md border px-2 font-mono text-xs", p === value ? "border-primary bg-primary text-primary-foreground" : marked?.has(p) ? "border-primary bg-card" : "border-border bg-card text-muted-foreground hover:text-foreground")}>
          {p}
        </button>
      ))}
    </div>
  );
}

/** As many columns as the screen has room for, with Previous and Next for the rest, so a table never scrolls sideways. */
export function useColumns<T>(all: T[], first: number, each: number) {
  const ref = useRef<HTMLDivElement>(null), [width, setWidth] = useState(0), [start, setStart] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    o.observe(ref.current);
    return () => o.disconnect();
  }, []);
  const fit = Math.max(1, Math.floor((width - first) / each)), from = Math.min(start, Math.max(0, all.length - fit)), shown = all.slice(from, from + fit);
  const pager = all.length > fit && width > 0 ? (
    <div className="flex items-center gap-1 text-sm">
      <Button size="icon" variant="outline" aria-label="Previous columns" disabled={from === 0} onClick={() => setStart(Math.max(0, from - fit))} data-testid="button-columns-back"><ChevronLeft className="h-4 w-4" /></Button>
      <span className="px-1 tabular-nums" data-testid="text-columns">{from + 1} to {from + shown.length} of {all.length}</span>
      <Button size="icon" variant="outline" aria-label="Next columns" disabled={from + fit >= all.length} onClick={() => setStart(from + fit)} data-testid="button-columns-next"><ChevronRight className="h-4 w-4" /></Button>
    </div>
  ) : null;
  return { ref, shown, pager };
}

export const found = (text: string, ...parts: string[]) => text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => parts.join(" ").toLowerCase().includes(w));
export const codeList = (codes: string[], most = 8) => codes.slice(0, most).join(", ") + (codes.length > most ? ` and ${codes.length - most} more` : "");
export const without = (a: Iterable<string>, b: ReadonlySet<string>) => Array.from(a).filter((x) => !b.has(x));
/** What a tick brought along, and what stays for the person to decide. */
export const whatCame = (code: string, before: ReadonlySet<string>, after: ReadonlySet<string>, apart: string[]) => {
  const more = without(after, before).filter((c) => c !== code), left = apart.filter((c) => !after.has(c));
  return [more.length && `${code} also gave ${codeList(more)}.`, left.length && `Not given, tick if needed: ${codeList(left)}.`].filter(Boolean).join(" ");
};
