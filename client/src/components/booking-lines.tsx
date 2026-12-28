// The rooms, halls and extras of a quotation or group booking, priced by the server while they are typed.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BedDouble, PartyPopper, Trash2, UtensilsCrossed } from "lucide-react";
import { Req } from "@/components/required";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { apiRequest } from "@/lib/queryClient";
import { EXTRA_KINDS, linesTotal, type BookingLine } from "@shared/booking-lines";

export type Draft = { key: number; kind: "room" | "hall" | "extra"; id: string; from: string; to: string; start: string; end: string; guests: string; guestName: string; price: string; extra: string; description: string; quantity: string };
let next = 1;
export const newDraft = (kind: Draft["kind"], like?: Draft): Draft => ({ key: next++, kind, id: "", from: like?.from ?? "", to: like?.to ?? "", start: "", end: "", guests: like?.kind === "room" ? like.guests : "1", guestName: "", price: "", extra: "restaurant", description: "", quantity: "" });
export const toDrafts = (lines: BookingLine[]): Draft[] => lines.map((l) => ({ ...newDraft(l.kind),
  ...(l.kind === "room" ? { id: String(l.roomId), from: l.checkIn, to: l.checkOut, guests: String(l.guests), guestName: l.guestName ?? "", price: l.rate === null ? "" : String(l.rate) }
    : l.kind === "hall" ? { id: String(l.facilityId), from: l.date, start: l.startTime ?? "", end: l.endTime ?? "", price: String(l.rate) }
    : { from: l.date, extra: l.extra, description: l.description, quantity: String(l.quantity), price: String(l.price) }) }));
const num = (v: string) => (v.trim() === "" ? null : Number(v));
export const toLines = (d: Draft[]) => d.map((x) => x.kind === "room" ? { kind: "room", roomId: Number(x.id), checkIn: x.from, checkOut: x.to, guests: Number(x.guests), guestName: x.guestName.trim() || null, rate: num(x.price) }
  : x.kind === "hall" ? { kind: "hall", facilityId: Number(x.id), date: x.from, startTime: x.start || null, endTime: x.end || null, rate: num(x.price) }
  : { kind: "extra", extra: x.extra, description: x.description.trim(), date: x.from, quantity: Number(x.quantity), price: Number(x.price) });
const filled = (x: Draft) => (x.kind === "room" ? !!x.id && !!x.from && !!x.to : x.kind === "hall" ? !!x.id && !!x.from : !!x.from && x.description.trim().length > 1 && Number(x.quantity) > 0 && x.price !== "");

type Choices = { rooms: { id: number; name: string; type: string; rate: number }[]; halls: { id: number; name: string; rate: number; rateType: string }[] };
export type Priced = { lines: BookingLine[]; taken: string[]; total: number; ready: boolean };
export const NOTHING: Priced = { lines: [], taken: [], total: 0, ready: false };

export function BookingLinesEditor({ value, onChange, onPriced, guestNames }: { value: Draft[]; onChange: (d: Draft[]) => void; onPriced: (p: Priced) => void; guestNames?: boolean }) {
  const { data } = useQuery<Choices>({ queryKey: ["/api/booking-lines/choices"] });
  const [priced, setPriced] = useState<Priced>(NOTHING), [error, setError] = useState("");
  const full = value.length > 0 && value.every(filled), sent = JSON.stringify(full ? toLines(value) : null);
  useEffect(() => {
    let live = true; const put = (p: Priced) => { setPriced(p); onPriced(p); };
    put(NOTHING); setError("");
    if (!full) return;
    const t = setTimeout(() => { apiRequest("POST", "/api/booking-lines/price", { lines: JSON.parse(sent) }).then((r) => r.json()).then((r) => { if (live) put({ ...r, total: linesTotal(r.lines), ready: !r.taken.length }); }).catch((e) => { if (live) setError(errText(e)); }); }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [sent]);
  const set = (key: number, p: Partial<Draft>) => onChange(value.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const add = (kind: Draft["kind"]) => onChange([...value, newDraft(kind, value[value.length - 1])]);
  const field = (x: Draft, id: string, label: string, el: (id: string) => React.ReactNode, must = true, wide = "") => <div className={`min-w-0 space-y-1 ${wide}`}><Label htmlFor={`${id}-${x.key}`}>{label}{must && <Req />}</Label>{el(`${id}-${x.key}`)}</div>;
  const inp = (x: Draft, k: keyof Draft, type: string, extra: object = {}) => (id: string) => <Input id={id} type={type} value={String(x[k])} onChange={(e) => set(x.key, { [k]: e.target.value } as Partial<Draft>)} data-testid={`line-${k}-${value.indexOf(x)}`} {...extra} />;
  const money = { min: 0, step: "0.01", inputMode: "decimal" };
  return <div className="space-y-3">
    {value.map((x, i) => { const p = priced.lines[i], Icon = x.kind === "room" ? BedDouble : x.kind === "hall" ? PartyPopper : UtensilsCrossed, set1 = x.kind === "room" ? data?.rooms.find((r) => String(r.id) === x.id)?.rate : data?.halls.find((r) => String(r.id) === x.id)?.rate;
      return <div key={x.key} className="rounded-md border p-3" data-testid={`line-${i}`}>
        <div className="mb-2 flex items-center gap-2 text-sm font-medium"><Icon className="h-4 w-4 text-muted-foreground" />{x.kind === "room" ? "Room" : x.kind === "hall" ? "Hall" : "Extra"}<span className="ml-auto tabular-nums" data-testid={`line-amount-${i}`}>{p ? formatKES(p.amount) : ""}</span><Button type="button" size="icon" variant="ghost" className="h-8 w-8" title="Remove" onClick={() => onChange(value.filter((y) => y.key !== x.key))} data-testid={`line-remove-${i}`}><Trash2 className="h-4 w-4" /></Button></div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {x.kind === "room" && <>
            {field(x, "bl-room", "Room", (id) => <Select value={x.id} onValueChange={(v) => set(x.key, { id: v })}><SelectTrigger id={id} data-testid={`line-room-${i}`}><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{data?.rooms.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.name}</SelectItem>)}</SelectContent></Select>)}
            {field(x, "bl-guests", "Guests", (id) => <Select value={x.guests} onValueChange={(v) => set(x.key, { guests: v })}><SelectTrigger id={id}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="1">1</SelectItem><SelectItem value="2">2</SelectItem></SelectContent></Select>)}
            {field(x, "bl-in", "Check in", inp(x, "from", "date"))}{field(x, "bl-out", "Check out", inp(x, "to", "date", { min: x.from }))}
            {field(x, "bl-rate", "Price per night (KES)", inp(x, "price", "number", { ...money, placeholder: "Set price" }), false, "col-span-2")}
            {guestNames && field(x, "bl-name", "Guest name", inp(x, "guestName", "text", { placeholder: "Can be added later" }), false, "col-span-2")}
          </>}
          {x.kind === "hall" && <>
            {field(x, "bl-hall", "Hall", (id) => <Select value={x.id} onValueChange={(v) => set(x.key, { id: v })}><SelectTrigger id={id} data-testid={`line-hall-${i}`}><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{data?.halls.map((h) => <SelectItem key={h.id} value={String(h.id)}>{h.name}</SelectItem>)}</SelectContent></Select>, true, "col-span-2")}
            {field(x, "bl-date", "Date", inp(x, "from", "date"), true, "col-span-2")}
            {field(x, "bl-start", "From", inp(x, "start", "time"), false)}{field(x, "bl-end", "To", inp(x, "end", "time"), false)}
            {field(x, "bl-hrate", data?.halls.find((h) => String(h.id) === x.id)?.rateType === "hourly" ? "Price per hour (KES)" : "Price (KES)", inp(x, "price", "number", { ...money, placeholder: set1 ? String(set1) : "Set price" }), false, "col-span-2")}
          </>}
          {x.kind === "extra" && <>
            {field(x, "bl-kind", "Type", (id) => <Select value={x.extra} onValueChange={(v) => set(x.key, { extra: v })}><SelectTrigger id={id}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(EXTRA_KINDS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select>, true, "col-span-2 sm:col-span-1")}
            {field(x, "bl-desc", "Description", inp(x, "description", "text", { placeholder: "e.g. Buffet lunch" }), true, "col-span-2 sm:col-span-3")}
            {field(x, "bl-day", "Date", inp(x, "from", "date"), true, "col-span-2")}
            {field(x, "bl-qty", "Quantity", inp(x, "quantity", "number", { min: 0, inputMode: "decimal" }))}{field(x, "bl-price", "Price each (KES)", inp(x, "price", "number", money))}
          </>}
        </div>
        {p && <p className="mt-2 text-xs text-muted-foreground">{p.detail}</p>}
      </div>; })}
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => add("room")} data-testid="button-add-room-line"><BedDouble className="mr-1 h-4 w-4" />Add room</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => add("hall")} data-testid="button-add-hall-line"><PartyPopper className="mr-1 h-4 w-4" />Add hall</Button>
      <Button type="button" size="sm" variant="outline" onClick={() => add("extra")} data-testid="button-add-extra-line"><UtensilsCrossed className="mr-1 h-4 w-4" />Add meals or other extras</Button>
    </div>
    {error && <p className="text-sm text-destructive" data-testid="text-lines-error">{error}</p>}
    {priced.taken.length > 0 && <ul className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive" data-testid="text-lines-taken">{priced.taken.map((t) => <li key={t}>{t}</li>)}</ul>}
    <div className="flex justify-between border-t pt-2 font-semibold"><span>Total</span><span className="tabular-nums" data-testid="text-lines-total">{priced.lines.length ? formatKES(priced.total) : "–"}</span></div>
  </div>;
}

