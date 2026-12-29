// Small pieces shared by the vehicle, roster, handover, incident and check-in screens.
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Camera, Paperclip, X } from "lucide-react";
import { photoToJpeg } from "@/components/metered-water";
import { Req } from "@/components/required";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { RecordFile } from "@shared/vehicles";

export const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
export const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });

type Send = { method: string; url: string; body?: unknown; ok: string; text?: string };
/** Sends a form, refreshes the screens it changes and says how it went. */
export function useSend(refresh: RegExp, done?: (reply: any) => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: Send) => { const r = await apiRequest(v.method, v.url, v.body); return r.status === 204 ? null : r.json(); },
    onSuccess: (r, v) => { queryClient.invalidateQueries({ predicate: (q) => refresh.test(String(q.queryKey[0])) }); toast({ title: v.ok, description: v.text }); done?.(r); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
}

type FieldProps = { id: string; label: string; value: string; onChange: (v: string) => void; need?: boolean; type?: string; hint?: string; rows?: number; placeholder?: string; min?: string | number; max?: string | number; step?: string };
export function Field({ id, label, value, onChange, need, type = "text", hint, rows, placeholder, min, max, step }: FieldProps) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}{need && <Req />}</Label>
      {rows ? <Textarea id={id} rows={rows} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} data-testid={`input-${id}`} />
        : <Input id={id} type={type} value={value} placeholder={placeholder} min={min ?? (type === "number" ? 0 : undefined)} max={max} step={step ?? (type === "number" ? "any" : undefined)} onChange={(e) => onChange(e.target.value)} data-testid={`input-${id}`} />}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
export type Option = { v: string; t: string };
export function Pick({ id, label, value, onChange, options, need, none = "Nothing to choose", hint, blank }: { id: string; label: string; value: string; onChange: (v: string) => void; options: Option[]; need?: boolean; none?: string; hint?: string; /** Text for the empty choice. */ blank?: string }) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>{label}{need && <Req />}</Label>
      <Select value={value || (blank ? "none" : undefined)} onValueChange={(v) => onChange(v === "none" && blank ? "" : v)} disabled={!options.length && !blank}>
        <SelectTrigger id={id} data-testid={`select-${id}`}><SelectValue placeholder={options.length ? "Choose" : none} /></SelectTrigger>
        <SelectContent>{blank && <SelectItem value="none">{blank}</SelectItem>}{options.map((o) => <SelectItem key={o.v} value={o.v}>{o.t}</SelectItem>)}</SelectContent>
      </Select>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
export const Tick = ({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label htmlFor={id} className="flex items-start gap-2 text-sm"><Checkbox id={id} className="mt-0.5" checked={checked} onCheckedChange={(x) => onChange(x === true)} data-testid={`check-${id}`} /><span>{label}</span></label>
);
export const Two = ({ children }: { children: React.ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;

export function FormDialog({ title, text, onClose, onSave, ready = true, busy, save = "Save", children, wide, danger }: { title: string; text?: string; onClose: () => void; onSave: () => void; ready?: boolean; busy?: boolean; save?: string; children: React.ReactNode; wide?: boolean; danger?: boolean }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className={`max-h-[90dvh] overflow-y-auto ${wide ? "sm:max-w-2xl" : ""}`}>
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription className={text ? "" : "sr-only"}>{text ?? title}</DialogDescription></DialogHeader>
        <div className="space-y-4">{children}</div>
        <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Go back</Button><Button variant={danger ? "destructive" : "default"} disabled={!ready || busy} onClick={onSave} data-testid="button-save-form">{busy ? "Saving…" : save}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- photos and papers ----------
export type Picked = { label: string; data: string };
const asData = (file: File) => file.type === "application/pdf" ? new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error("That file can't be read.")); r.readAsDataURL(file); }) : photoToJpeg(file);
export function Files({ id, label, value, onChange, kinds, need }: { id: string; label: string; value: Picked[]; onChange: (v: Picked[]) => void; /** Names to choose from, such as Logbook. */ kinds?: string[]; need?: boolean }) {
  const ref = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null), { toast } = useToast(), [kind, setKind] = useState(kinds?.[0] ?? "Photo");
  const add = async (list: FileList | null) => {
    try { const got: Picked[] = []; for (const f of Array.from(list ?? [])) got.push({ label: kind, data: await asData(f) }); onChange([...value, ...got].slice(0, 10)); }
    catch (e) { toast({ title: "Not added", description: (e as Error).message, variant: "destructive" }); }
    for (const x of [ref, camera]) if (x.current) x.current.value = "";
  };
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}{need && <Req />}</Label>
      <div className="flex flex-wrap gap-2">
        {kinds && <Select value={kind} onValueChange={setKind}><SelectTrigger className="w-full sm:w-44" aria-label="Kind of paper"><SelectValue /></SelectTrigger><SelectContent>{kinds.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent></Select>}
        <Button type="button" variant="outline" onClick={() => camera.current?.click()} data-testid={`button-camera-${id}`}><Camera className="mr-1 h-4 w-4" />Take photo</Button>
        <Button type="button" variant="outline" onClick={() => ref.current?.click()}><Paperclip className="mr-1 h-4 w-4" />Add photo or file</Button>
        <input ref={ref} id={id} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={(e) => void add(e.target.files)} data-testid={`input-${id}`} />
        <input ref={camera} type="file" accept="image/*" capture="environment" aria-label={`${label}: take photo`} className="hidden" onChange={(e) => void add(e.target.files)} data-testid={`input-camera-${id}`} />
      </div>
      {value.length > 0 && <div className="flex flex-wrap gap-2">{value.map((f, i) => (
        <div key={i} className="flex items-center gap-2 rounded-md border border-border py-1 pl-1 pr-2 text-sm">
          {f.data.startsWith("data:image") ? <img src={f.data} alt="" className="h-9 w-9 rounded object-cover" /> : <Paperclip className="mx-2 h-4 w-4" />}{f.label}
          <button type="button" aria-label={`Remove ${f.label}`} onClick={() => onChange(value.filter((_, k) => k !== i))}><X className="h-4 w-4" /></button>
        </div>))}</div>}
    </div>
  );
}
export const FileLinks = ({ files }: { files: RecordFile[] }) => !files.length ? null : (
  <div className="flex flex-wrap gap-2">{files.map((f) => (
    <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-md border border-border py-1 pl-1 pr-3 text-sm hover:text-primary">
      {/\.pdf$/i.test(f.url) ? <Paperclip className="mx-2 h-4 w-4" /> : <img src={f.url} alt="" className="h-9 w-9 rounded object-cover" />}{f.label}
    </a>))}</div>
);

// ---------- odometer ----------
export type OdoValue = { token: string; km: string; sure: boolean; photo: string; lastKm: number };
/** The kilometres come from a photo of the dashboard, the same way as a meter reading. They can be corrected before saving. */
export function Odometer({ vehicleId, value, onChange, need, maxJump }: { vehicleId: number | null; value: OdoValue | null; onChange: (v: OdoValue | null) => void; need?: boolean; maxJump: number }) {
  const ref = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const read = async (file?: File) => {
    if (!file || !vehicleId) return;
    setBusy(true); setMessage("");
    try { const photo = await photoToJpeg(file), r = await (await apiRequest("POST", `/api/vehicles/${vehicleId}/odometer`, { image: photo })).json(); onChange({ token: r.token, km: r.km === null ? "" : String(r.km), sure: false, photo, lastKm: r.lastKm }); setMessage(r.message); }
    catch (e) { setMessage(errText(e)); }
    setBusy(false); if (ref.current) ref.current.value = "";
  };
  const more = value && value.km !== "" ? Number(value.km) - value.lastKm : 0, far = !!value && value.lastKm > 0 && more > maxJump;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <Label htmlFor="odometer-photo">Odometer{need && <Req />}</Label>
      <div className="flex items-center gap-3">
        {value && <img src={value.photo} alt="Odometer photo" className="h-20 w-28 shrink-0 rounded object-cover" />}
        <Button type="button" variant="outline" disabled={!vehicleId || busy} onClick={() => ref.current?.click()} data-testid="button-odometer"><Camera className="mr-1 h-4 w-4" />{busy ? "Reading the photo…" : value ? "Take it again" : "Take photo"}</Button>
        <input ref={ref} id="odometer-photo" type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void read(e.target.files?.[0])} data-testid="input-odometer-photo" />
      </div>
      {!vehicleId && <p className="text-xs text-muted-foreground">Choose the vehicle first.</p>}
      {message && <p className="text-sm text-muted-foreground" data-testid="text-odometer">{message}</p>}
      {value && <><Field id="odometer-km" label="Kilometres" need type="number" step="1" value={value.km} onChange={(km) => onChange({ ...value, km, sure: false })} hint={value.lastKm > 0 ? `Last reading ${value.lastKm.toLocaleString("en-KE")} km` : undefined} />
        {far && <Tick id="odometer-sure" label={`The reading is right: ${more.toLocaleString("en-KE")} km more than the last one`} checked={value.sure} onChange={(sure) => onChange({ ...value, sure })} />}</>}
    </div>
  );
}
export const odoReady = (v: OdoValue | null, maxJump: number) => !!v && v.km !== "" && (v.lastKm === 0 || Number(v.km) - v.lastKm <= maxJump || v.sure);
export const odoBody = (v: OdoValue | null) => (v ? { token: v.token, km: Number(v.km), sure: v.sure } : undefined);
