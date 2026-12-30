import { X } from "lucide-react";
import { RETIRED_CODES } from "@shared/access-codes";
import { ACTION_SCREEN } from "@shared/access-grants";
import type { AccessRegister } from "@shared/access-types";
import { codeList } from "@/components/access/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/** The codes in a piece of typed or pasted text, in capitals, each once. */
export const codesIn = (text: string) => Array.from(new Set(text.toUpperCase().split(/[\s,;]+/).filter(Boolean)));

/** Typed permission codes: exactly those, and the screen an action is on, because it can't be used without it. */
export function typeCodes(held: ReadonlySet<string>, typed: string[]) {
  const after = new Set(held), notes: string[] = [];
  for (const c of typed) after.add(c);
  for (const c of typed) { const s = ACTION_SCREEN.get(c); if (s && !after.has(s)) { after.add(s); notes.push(`${s} added too: ${c} is on that screen.`); } }
  const already = typed.filter((c) => held.has(c));
  if (already.length) notes.push(`Already there: ${codeList(already)}.`);
  return { after, said: notes.join(" ") };
}
/** Why a typed permission code can't be used, or nothing if it can. */
export function wrongCode(code: string, register: AccessRegister | undefined): string {
  if (RETIRED_CODES.has(code)) return `${code} is no longer used.`;
  if (register?.codes.some((c) => c.code === code)) return "";
  return register?.areas.some((a) => a.code === code) ? `${code} is a user access code, not a permission code.` : `${code} is not a permission code.`;
}

export type CodeLine = { code: string; name: string; isNew?: boolean; note?: string };
/** A box to type or paste codes in, and the codes held under it. Right codes move to the list; wrong ones stay in the box and are named. */
export function CodeBox({ id, label, example, text, onText, wrong, nameOf, onAdd, onRemove, lines, said, off, disabled, empty, ready }: {
  id: string; label: string; example: string; text: string; onText: (t: string) => void; wrong: (code: string) => string; nameOf: (code: string) => string | undefined;
  onAdd: (codes: string[]) => void; onRemove: (code: string) => void; lines: CodeLine[]; said?: string; off?: string; disabled?: boolean; empty: string; ready: boolean;
}) {
  const enter = (value: string) => {
    const all = codesIn(value), bad = all.filter(wrong), good = all.filter((c) => !wrong(c));
    if (good.length) onAdd(good);
    // Keep the gap after a wrong code, so the next code typed isn't joined to it.
    onText(bad.join(" ") + (bad.length && /[\s,;]$/.test(value) ? " " : ""));
  };
  // While a code is still being typed it isn't called wrong; its name shows as soon as it is complete.
  const parts = codesIn(text), last = parts[parts.length - 1], bad = parts.map(wrong).filter(Boolean), typing = parts.length === 1 && !!last && last.length < 6 && !/[\s,;]$/.test(text), next = last && !wrong(last) ? nameOf(last) : undefined;
  const list = [...lines].sort((a, b) => Number(!!b.isNew) - Number(!!a.isNew) || a.code.localeCompare(b.code));
  // Nothing can be checked or named until the list of codes is here.
  if (!ready) return <div className="space-y-2"><p className="text-sm font-medium">{label}</p><p className="rounded-md border border-border p-3 text-center text-sm text-muted-foreground" role="status" data-testid={`loading-${id}`}>Loading codes…</p></div>;
  return (
    <div className="space-y-2" data-testid={`box-${id}`}>
      {!disabled && <div className="space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <div className="flex items-start gap-2">
          <Textarea id={id} rows={1} className="min-h-10 flex-1 resize-y font-mono uppercase placeholder:normal-case" placeholder={example} value={text} autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-invalid={!!bad.length && !typing} aria-describedby={`${id}-said`}
            onChange={(e) => { const v = e.target.value; if (/[\s,;]$/.test(v) && codesIn(v).some((c) => !wrong(c))) enter(v); else onText(v); }}
            onPaste={(e) => { e.preventDefault(); const t = e.currentTarget; enter(`${text.slice(0, t.selectionStart)}${e.clipboardData.getData("text")}${text.slice(t.selectionEnd)}`); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); enter(text); } }} data-testid={`input-${id}`} />
          <Button type="button" variant="outline" className="h-10" disabled={!text.trim()} onClick={() => enter(text)} data-testid={`button-add-${id}`}>Add</Button>
        </div>
        <p id={`${id}-said`} role="status" className="min-h-5 text-sm" data-testid={`text-said-${id}`}>
          {bad.length && !typing ? <span className="text-destructive">{bad.slice(0, 4).join(" ")}{bad.length > 4 && ` And ${bad.length - 4} more.`} Correct or clear it.</span>
            : next ? <span className="text-muted-foreground"><span className="font-mono text-xs">{last}</span> {next}</span> : said ? <span>{said}</span> : null}
        </p>
      </div>}
      {disabled && <p className="text-sm font-medium">{label}</p>}
      {list.length ? <ul className="grid gap-x-4 rounded-md border border-border px-2 text-sm sm:max-h-64 sm:grid-cols-2 sm:overflow-y-auto" data-testid={`list-${id}`}>
        {list.map((l) => <li key={l.code} className="flex min-h-9 items-center gap-2 border-b border-border/60 py-1" data-testid={`held-${l.code}`}>
          <span className="w-14 shrink-0 font-mono text-xs font-semibold">{l.code}</span><span className="min-w-0 flex-1 leading-tight">{l.name}{l.note && <span className="block text-xs text-muted-foreground">{l.note}</span>}</span>
          {l.isNew && <Badge variant="secondary">New</Badge>}
          {!disabled && <Button type="button" size="icon" variant="ghost" className="h-8 w-8 shrink-0" title={`Remove ${l.code}`} aria-label={`Remove ${l.code}`} onClick={() => onRemove(l.code)} data-testid={`remove-${l.code}`}><X className="h-4 w-4" /></Button>}
        </li>)}
      </ul> : <p className="rounded-md border border-border p-3 text-center text-sm text-muted-foreground">{empty}</p>}
      {off && <p className="text-xs text-muted-foreground" data-testid={`text-off-${id}`}>{off}</p>}
    </div>
  );
}
