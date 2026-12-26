import { useEffect, useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
/** 1,234 or (1,234), without the currency: for tables where every figure is KES. */
export const plainAmount = (v: number) => { const n = Math.round(v); return n < 0 ? `(${Math.abs(n).toLocaleString("en-KE")})` : n === 0 ? "–" : n.toLocaleString("en-KE"); };

type NumberProps = { value: number | null; onChange: (v: number | null) => void; label: string; empty?: boolean; max?: number; negative?: boolean; className?: string; testId?: string; id?: string };
/** A number that can be cleared while typing. `empty`: a blank box means "not set"; otherwise it means 0. */
export function NumberBox({ value, onChange, label, empty, max = 1e10, negative, className, testId, id }: NumberProps) {
  const [text, setText] = useState(value == null ? "" : String(value)), [typing, setTyping] = useState(false);
  useEffect(() => { const now = text.trim() === "" ? (empty ? null : 0) : Number(text); if (now !== value) setText(value == null ? "" : String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = Number(text), bad = text.trim() !== "" && (!Number.isFinite(n) || (!negative && n < 0) || Math.abs(n) > max);
  return <Input id={id} inputMode="decimal" aria-label={label} aria-invalid={bad} title={bad ? `Enter a number${negative ? "" : " from 0"} up to ${max.toLocaleString("en-KE")}` : undefined} value={typing || bad || text.trim() === "" ? text : n.toLocaleString("en-KE", { maximumFractionDigits: 6 })} className={cn("text-right tabular-nums", bad && "border-destructive", className)} data-testid={testId}
    onChange={(e) => { const t = e.target.value.replace(/,/g, ""); setText(t); const v = Number(t); if (t.trim() === "") onChange(empty ? null : 0); else if (Number.isFinite(v) && (negative || v >= 0) && Math.abs(v) <= max) onChange(v); }}
    onFocus={() => setTyping(true)} onBlur={() => { setTyping(false); if (bad || text.trim() === "") setText(value == null ? "" : String(value)); }} />;
}
export function NumberField({ hint, ...p }: NumberProps & { hint?: string }) {
  const id = useId();
  return <div className="space-y-1.5"><Label htmlFor={id}>{p.label}</Label><NumberBox {...p} id={id} />{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>;
}
/** A month that may be left blank. */
export function MonthBox({ value, onChange, label, testId, required }: { value: string | null; onChange: (v: string | null) => void; label: string; testId?: string; required?: boolean }) {
  return <Input type="month" min="2020-01" max="2099-12" aria-label={label} value={value ?? ""} onChange={(e) => { const v = e.target.value; if (/^20\d{2}-\d{2}$/.test(v)) onChange(v); else if (!v && !required) onChange(null); }} data-testid={testId} />;
}
