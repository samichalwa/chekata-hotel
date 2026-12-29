// The guest's check-in page (#/checkin/<link>): names, ID photos and arrival time. No sign-in.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Camera, CheckCircle2 } from "lucide-react";
import { Field, Pick, Two } from "@/components/form-parts";
import { photoToJpeg } from "@/components/metered-water";
import { envUrl, PublicError, PublicFrame } from "@/components/public-frame";
import { niceDate, publicApi } from "@/components/public-booking-parts";
import { Req } from "@/components/required";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import type { GuestCheckinPage } from "@shared/daily";

type G = { name: string; idType: "national_id" | "passport"; idNumber: string; front: string; back: string };
const blank = (name = ""): G => ({ name, idType: "national_id", idNumber: "", front: "", back: "" });
function Photo({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null), [error, setError] = useState("");
  const add = async (f?: File) => { if (!f) return; setError(""); try { onChange(await photoToJpeg(f)); } catch (e) { setError((e as Error).message); } if (ref.current) ref.current.value = ""; };
  return <div className="space-y-1"><Label htmlFor={id}>{label}<Req /></Label><button type="button" onClick={() => ref.current?.click()} className="flex h-32 w-full items-center justify-center overflow-hidden rounded-md border border-dashed text-sm text-muted-foreground">{value ? <img src={value} alt={label} className="h-full w-full object-contain" /> : <><Camera className="mr-2 h-5 w-5" />Add photo</>}</button><input ref={ref} id={id} type="file" accept="image/*" className="hidden" onChange={(e) => void add(e.target.files?.[0])} data-testid={`input-${id}`} />{error && <p className="text-sm text-destructive">{error}</p>}</div>;
}
function Form({ d, token, onDone }: { d: GuestCheckinPage; token: string; onDone: () => void }) {
  const [f, setF] = useState({ phone: d.phone ?? "", email: d.email ?? "", arrival: "", requests: "" }), [guests, setGuests] = useState<G[]>((d.names.length ? d.names : [d.guest]).map(blank)), put = (i: number, x: Partial<G>) => setGuests((l) => l.map((g, k) => (k === i ? { ...g, ...x } : g)));
  const send = useMutation({ mutationFn: () => publicApi("POST", envUrl(`/api/public/checkin/${token}`), { ...f, guests }), onSuccess: onDone }), ready = f.phone.replace(/\D/g, "").length >= 9 && !!f.arrival && guests.every((g) => g.name.trim().length > 2 && g.idNumber.trim().length > 3 && g.front && (g.idType === "passport" || g.back));
  return <>
    {d.askAgain && <Card className="border-amber-500 p-4 text-sm" data-testid="text-ask-again">Please correct this: <b>{d.askAgain}</b></Card>}
    {guests.map((g, i) => <Card key={i} className="space-y-4 p-4"><div className="flex items-center justify-between"><h2 className="font-semibold">{guests.length > 1 ? `Guest ${i + 1}` : "Your details"}</h2>{i > 0 && <Button size="sm" variant="ghost" onClick={() => setGuests(guests.slice(0, 1))}>Remove</Button>}</div>
      <Field id={`name-${i}`} label="Full name as on the ID" need value={g.name} onChange={(v) => put(i, { name: v })} />
      <Two><Pick id={`type-${i}`} label="ID" need value={g.idType} onChange={(v) => put(i, { idType: v as G["idType"], back: "" })} options={[{ v: "national_id", t: "National ID" }, { v: "passport", t: "Passport" }]} /><Field id={`number-${i}`} label={g.idType === "passport" ? "Passport number" : "ID number"} need value={g.idNumber} onChange={(v) => put(i, { idNumber: v })} /></Two>
      <Two><Photo id={`front-${i}`} label={g.idType === "passport" ? "Photo page" : "Front of the ID"} value={g.front} onChange={(v) => put(i, { front: v })} />{g.idType === "national_id" && <Photo id={`back-${i}`} label="Back of the ID" value={g.back} onChange={(v) => put(i, { back: v })} />}</Two></Card>)}
    {guests.length < 2 && <Button variant="outline" className="w-full" onClick={() => setGuests([...guests, blank()])} data-testid="button-second-guest">Add a second guest</Button>}
    <Card className="space-y-4 p-4"><Two><Field id="phone" label="Phone" need type="tel" value={f.phone} onChange={(phone) => setF({ ...f, phone })} /><Field id="email" label="Email" type="email" value={f.email} onChange={(email) => setF({ ...f, email })} /></Two><Field id="arrival" label="Time you expect to arrive" need type="time" value={f.arrival} onChange={(arrival) => setF({ ...f, arrival })} /><Field id="requests" label="Anything you need" rows={2} value={f.requests} onChange={(requests) => setF({ ...f, requests })} /></Card>
    {send.error && <p className="text-sm text-destructive">{(send.error as Error).message}</p>}<Button className="h-12 w-full text-base" disabled={!ready || send.isPending} onClick={() => send.mutate()} data-testid="button-send-checkin">{send.isPending ? "Sending…" : "Send my details"}</Button><p className="text-center text-xs text-muted-foreground">Only our reception sees your ID.</p></>;
}
export default function PublicCheckinPage({ token }: { token: string }) {
  const { data: d, error, isLoading, refetch } = useQuery<GuestCheckinPage>({ queryKey: ["public-checkin", token], queryFn: () => publicApi("GET", envUrl(`/api/public/checkin/${token}`)), refetchOnWindowFocus: false });
  useEffect(() => { document.title = "Check in before you arrive"; }, []);
  return <PublicFrame hotel={d?.hotel} title="Check in before you arrive">{isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}{error && !d && <PublicError e={error} />}
    {d && <><div><h1 className="text-xl font-semibold">{d.guest}</h1><p className="text-sm text-muted-foreground">{niceDate(d.checkIn)} to {niceDate(d.checkOut)}</p></div>
      {d.status === "sent" ? <Form d={d} token={token} onDone={() => { window.scrollTo(0, 0); void refetch(); }} /> : <Card className="space-y-2 p-6 text-center" data-testid="card-checkin-done"><CheckCircle2 className="mx-auto h-10 w-10 text-primary" /><p className="text-lg font-semibold">{d.status === "accepted" ? "You are checked in online" : "Your details are with our reception"}</p><p className="text-sm text-muted-foreground">When you arrive, collect your key at reception.</p></Card>}</>}
  </PublicFrame>;
}
