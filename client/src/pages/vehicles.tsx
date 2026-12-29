import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bus, IdCard, Plus, Settings2 } from "lucide-react";
import { addDays, clock, Field, FileLinks, Files, FormDialog, odoBody, Odometer, odoReady, type OdoValue, Pick, type Picked, Tick, today, Two, useSend } from "@/components/form-parts";
import { PageHeader } from "@/components/stat-card";
import { WaitingChanges } from "@/components/waiting-changes";
import { VehicleCardDialog } from "@/components/vehicle-card";
import { Req } from "@/components/required";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { usePageTab } from "@/lib/page-tab";
import { type Accident, CLAIM_STATUS, COST_KINDS, DAYS, type ShuttleRun, type ShuttleTime, type Trip, TRIP_STATUS, type Vehicle, type VehicleCost, type VehicleHome, type VehicleReport, type VoucherChoice } from "@shared/vehicles";

const P = "/api/vehicles", REFRESH = /^\/api\/(vehicles|assets|maintenance|expiry|changes)/, km = (v: number) => v.toLocaleString("en-KE", { maximumFractionDigits: 1 }), s = (v: number | string | null) => (v === null ? "" : String(v));
const Empty = ({ children }: { children: React.ReactNode }) => <Card className="p-8 text-center text-sm text-muted-foreground">{children}</Card>;
const Loading = () => <p className="text-sm text-muted-foreground">Loading…</p>;
const Bad = ({ e }: { e: unknown }) => <p className="text-sm text-destructive">{errText(e)}</p>;
const carsOf = (h: VehicleHome) => h.vehicles.filter((v) => v.active && !v.sold).map((v) => ({ v: String(v.id), t: `${v.plate} ${v.make}` }));
const driversOf = (h: VehicleHome) => h.drivers.filter((d) => d.active).map((d) => ({ v: String(d.staffId), t: d.name }));
const NO_CAR = "Add a vehicle first", NO_DRIVER = "Add a driver first, under Vehicles";

// ---------- vehicles ----------
type Choices = { assets: { id: number; name: string; category: string | null; vehicle: number | null }[]; staff: { id: number; name: string }[]; categories: { id: number; name: string; months: number }[] };
const PAPERS = ["Logbook", "Insurance", "Inspection", "Road licence", "Photo", "Other"];
function VehicleForm({ v, onClose }: { v: Vehicle | null; onClose: () => void }) {
  const { data: user } = useCurrentUser(), { data: c } = useQuery<Choices>({ queryKey: [`${P}/choices`], refetchOnMount: "always" }), send = useSend(REFRESH, onClose);
  const [f, setF] = useState({ plate: v?.plate ?? "", make: v?.make ?? "", ownership: v?.ownership ?? "owned", owner: v?.owner ?? "", assetId: s(v?.assetId ?? null), driverId: s(v?.driverId ?? null), seats: s(v?.seats ?? null), expectedKml: s(v?.expectedKml ?? null), insuranceOn: v?.insuranceOn ?? "", inspectionOn: v?.inspectionOn ?? "", licenceOn: v?.licenceOn ?? "",
    everyKm: s(v?.everyKm ?? null), everyMonths: s(v?.everyMonths ?? null), servicedKm: s(v?.servicedKm ?? null), servicedOn: v?.servicedOn ?? "", notes: v?.notes ?? "", active: v?.active ?? true });
  const [files, setFiles] = useState<Picked[]>([]), [a, setA] = useState({ categoryId: "", bought: "", cost: "", salvage: "", months: "", supplier: "" }), put = (x: Partial<typeof f>) => setF({ ...f, ...x }), fresh = f.assetId === "new";
  const cat = a.categoryId || s(c?.categories[0]?.id ?? null), months = a.months || s(c?.categories.find((x) => String(x.id) === cat)?.months ?? null);
  const ready = f.plate.trim().length > 2 && f.make.trim().length > 1 && (f.ownership === "owned" || f.owner.trim().length > 1) && (!f.everyKm || f.servicedKm !== "") && (!f.everyMonths || !!f.servicedOn) && (!fresh || f.ownership !== "owned" || (!!cat && !!a.bought && Number(a.cost) > 0 && Number(months) > 0));
  const save = () => send.mutate({ method: v ? "PUT" : "POST", url: v ? `${P}/${v.id}` : P, ok: v ? "Vehicle saved" : "Vehicle added", body: { ...f, assetId: fresh ? null : f.assetId || null, newAsset: fresh ? { ...a, categoryId: cat, months } : undefined, files } });
  return (
    <FormDialog wide title={v ? `Edit ${v.plate}` : "Add vehicle"} onClose={onClose} onSave={save} ready={!!ready} busy={send.isPending}>
      <Two><Field id="plate" label="Number plate" need value={f.plate} onChange={(plate) => put({ plate: plate.toUpperCase() })} placeholder="KDA 123A" /><Field id="make" label="Make and model" need value={f.make} onChange={(make) => put({ make })} /></Two>
      <Two><Pick id="ownership" label="Belongs to" need value={f.ownership} onChange={(o) => put({ ownership: o as "owned", assetId: o === "owned" ? f.assetId : "" })} options={[{ v: "owned", t: "The hotel" }, { v: "assigned", t: "Someone else, assigned to the hotel" }]} />
        {f.ownership === "assigned" ? <Field id="owner" label="Owner" need value={f.owner} onChange={(owner) => put({ owner })} />
          : <Pick id="asset" label="Asset record" value={f.assetId} onChange={(assetId) => put({ assetId })} blank="Not in the asset register" hint="Carries the cost, depreciation and book value" options={[...(may(user, "AST002") ? [{ v: "new", t: "Add to the asset register now" }] : []), ...(c?.assets ?? []).filter((x) => !x.vehicle || x.vehicle === v?.id).map((x) => ({ v: String(x.id), t: x.name }))]} />}</Two>
      {fresh && f.ownership === "owned" && <div className="space-y-4 rounded-lg border border-border p-3">
        <Two><Pick id="category" label="Asset category" need value={cat} onChange={(categoryId) => setA({ ...a, categoryId, months: "" })} options={(c?.categories ?? []).map((x) => ({ v: String(x.id), t: x.name }))} /><Field id="bought" label="Date bought" need type="date" max={today()} value={a.bought} onChange={(bought) => setA({ ...a, bought })} /></Two>
        <Two><Field id="cost" label="Cost (KES)" need type="number" value={a.cost} onChange={(cost) => setA({ ...a, cost })} /><Field id="salvage" label="Value at the end (KES)" type="number" value={a.salvage} onChange={(salvage) => setA({ ...a, salvage })} /></Two>
        <Two><Field id="months" label="Written off over (months)" need type="number" step="1" value={months} onChange={(m) => setA({ ...a, months: m })} /><Field id="supplier" label="Bought from" value={a.supplier} onChange={(supplier) => setA({ ...a, supplier })} /></Two>
        <p className="text-xs text-muted-foreground">This adds the asset record. The purchase itself is paid through a payment voucher.</p></div>}
      <Two><Pick id="driver" label="Usual driver" value={f.driverId} onChange={(driverId) => put({ driverId })} blank="None" options={(c?.staff ?? []).map((x) => ({ v: String(x.id), t: x.name }))} /><Field id="seats" label="Passenger seats" type="number" step="1" value={f.seats} onChange={(seats) => put({ seats })} /></Two>
      <div className="grid gap-4 sm:grid-cols-3"><Field id="insurance" label="Insurance expires" type="date" value={f.insuranceOn} onChange={(insuranceOn) => put({ insuranceOn })} /><Field id="inspection" label="Inspection expires" type="date" value={f.inspectionOn} onChange={(inspectionOn) => put({ inspectionOn })} /><Field id="licence" label="Road licence expires" type="date" value={f.licenceOn} onChange={(licenceOn) => put({ licenceOn })} /></div>
      <Two><Field id="every-km" label="Service every (km)" type="number" step="1" value={f.everyKm} onChange={(everyKm) => put({ everyKm })} /><Field id="every-months" label="Or every (months)" type="number" step="1" value={f.everyMonths} onChange={(everyMonths) => put({ everyMonths })} /></Two>
      <Two><Field id="serviced-km" label="Km at the last service" need={!!f.everyKm} type="number" step="1" value={f.servicedKm} onChange={(servicedKm) => put({ servicedKm })} /><Field id="serviced-on" label="Date of the last service" need={!!f.everyMonths} type="date" max={today()} value={f.servicedOn} onChange={(servicedOn) => put({ servicedOn })} /></Two>
      <Field id="kml" label="Usual km per litre" type="number" value={f.expectedKml} onChange={(expectedKml) => put({ expectedKml })} hint="Left empty, the average of earlier full tanks is used" />
      <Files id="papers" label="Papers and photos" kinds={PAPERS} value={files} onChange={setFiles} />{v && <FileLinks files={v.files} />}
      <Field id="notes" label="Notes" rows={2} value={f.notes} onChange={(notes) => put({ notes })} />
      {v && <Tick id="active" label="In use" checked={f.active} onChange={(active) => put({ active })} />}
    </FormDialog>
  );
}
function Drivers({ h, onClose }: { h: VehicleHome; onClose: () => void }) {
  const { data: c } = useQuery<Choices>({ queryKey: [`${P}/choices`] }), blank = { staffId: "", licenceNo: "", licenceOn: "", active: true }, [f, setF] = useState(blank), send = useSend(REFRESH, () => setF(blank));
  return (
    <FormDialog title="Drivers" text="Only these staff can take a vehicle out. An expired driving licence stops a trip." onClose={onClose} save="Save driver" ready={!!f.staffId && f.licenceNo.trim().length > 2 && !!f.licenceOn} busy={send.isPending} onSave={() => send.mutate({ method: "POST", url: `${P}/drivers`, body: f, ok: "Driver saved" })}>
      {h.drivers.length > 0 && <div className="divide-y divide-border rounded-md border border-border">{h.drivers.map((d) => <button key={d.id} type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm" onClick={() => setF({ staffId: String(d.staffId), licenceNo: d.licenceNo, licenceOn: d.licenceOn, active: d.active })}><span className="min-w-0"><span className="font-medium">{d.name}</span><span className="block text-xs text-muted-foreground">{d.licenceNo}, expires {formatDate(d.licenceOn)}</span></span>{!d.active ? <Badge variant="outline">Not driving</Badge> : d.licenceOn < today() && <Badge variant="destructive">Expired</Badge>}</button>)}</div>}
      <Pick id="driver-staff" label="Staff member" need value={f.staffId} onChange={(staffId) => { const d = h.drivers.find((x) => String(x.staffId) === staffId); setF(d ? { staffId, licenceNo: d.licenceNo, licenceOn: d.licenceOn, active: d.active } : { ...blank, staffId }); }} options={(c?.staff ?? []).map((x) => ({ v: String(x.id), t: x.name }))} none="No active staff" />
      <Two><Field id="licence-no" label="Driving licence number" need value={f.licenceNo} onChange={(licenceNo) => setF({ ...f, licenceNo })} /><Field id="licence-on" label="Expires" need type="date" value={f.licenceOn} onChange={(licenceOn) => setF({ ...f, licenceOn })} /></Two>
      <Tick id="driver-active" label="May drive hotel vehicles" checked={f.active} onChange={(active) => setF({ ...f, active })} />
    </FormDialog>
  );
}
function Setup({ h, onClose }: { h: VehicleHome; onClose: () => void }) {
  const x = h.settings, [f, setF] = useState({ fuelDrop: s(x.fuelDrop), serviceKm: s(x.serviceKm), serviceDays: s(x.serviceDays), maxJump: s(x.maxJump), lateMinutes: s(x.lateMinutes) }), send = useSend(REFRESH, onClose);
  const row = (k: keyof typeof f, label: string, hint?: string) => <Field id={`set-${k}`} label={label} need type="number" step="1" hint={hint} value={f[k]} onChange={(v) => setF({ ...f, [k]: v })} />;
  return (
    <FormDialog title="Vehicle settings" onClose={onClose} busy={send.isPending} ready={Object.values(f).every((v) => v !== "")} onSave={() => send.mutate({ method: "PUT", url: `${P}/settings`, body: f, ok: "Settings saved" })}>
      {row("fuelDrop", "Alert when km per litre falls by (%)")}
      <Two>{row("serviceKm", "Open the service job card (km before)")}{row("serviceDays", "Or (days before)")}</Two>
      {row("maxJump", "Ask again when a reading rises by more than (km)")}
      {row("lateMinutes", "Alert when a shuttle is late by (minutes)")}
    </FormDialog>
  );
}
function Reading({ v, h, onClose }: { v: Vehicle; h: VehicleHome; onClose: () => void }) {
  const [odo, setOdo] = useState<OdoValue | null>(null), [replaced, setReplaced] = useState(false), send = useSend(REFRESH, onClose);
  return (
    <FormDialog title={`Odometer of ${v.plate}`} onClose={onClose} ready={replaced ? !!odo && odo.km !== "" : odoReady(odo, h.settings.maxJump)} busy={send.isPending} onSave={() => send.mutate({ method: "POST", url: `${P}/${v.id}/reading`, body: { ...odoBody(odo), replaced }, ok: "Reading saved" })}>
      <Odometer need vehicleId={v.id} value={odo} onChange={setOdo} maxJump={h.settings.maxJump} />
      {v.lastKmAt !== null && <Tick id="replaced" label="A new odometer was fitted, so counting starts again from this reading" checked={replaced} onChange={setReplaced} />}
    </FormDialog>
  );
}
function VehiclesTab({ h }: { h: VehicleHome }) {
  const { data: user } = useCurrentUser(), edit = may(user, "VEH002"), [card, setCard] = useState<number | null>(null), [form, setForm] = useState<{ v: Vehicle | null } | null>(null), [dialog, setDialog] = useState<"drivers" | "settings" | null>(null), [reading, setReading] = useState<Vehicle | null>(null), [find, setFind] = useState("");
  const rows = h.vehicles.filter((v) => `${v.plate} ${v.make} ${v.driver ?? ""}`.toLowerCase().includes(find.toLowerCase())), now = today();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {edit && <><Button onClick={() => setForm({ v: null })} data-testid="button-add-vehicle"><Plus className="mr-1 h-4 w-4" />Add vehicle</Button><Button variant="outline" onClick={() => setDialog("drivers")} data-testid="button-drivers"><IdCard className="mr-1 h-4 w-4" />Drivers</Button><Button variant="outline" onClick={() => setDialog("settings")} data-testid="button-vehicle-settings"><Settings2 className="mr-1 h-4 w-4" />Settings</Button></>}
        {h.vehicles.length > 6 && <Input className="w-full sm:ml-auto sm:w-64" placeholder="Search" aria-label="Search vehicles" value={find} onChange={(e) => setFind(e.target.value)} />}
      </div>
      {!rows.length ? <Empty>{find ? "Nothing matches." : "No vehicles yet."}</Empty> : <Card className="divide-y divide-border">{rows.map((v) => {
        const late = [v.insuranceOn, v.inspectionOn, v.licenceOn].some((d) => d && d < now);
        return <button key={v.id} type="button" className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-muted/40" onClick={() => setCard(v.id)} data-testid={`row-vehicle-${v.id}`}>
          <span className="min-w-0"><span className="block font-medium">{v.plate} <span className="font-normal text-muted-foreground">{v.make}</span></span><span className="block text-sm text-muted-foreground">{v.lastKmAt === null ? "No reading yet" : `${km(v.lastKm)} km`}{v.driver && `, ${v.driver}`}</span></span>
          <span className="flex shrink-0 flex-col items-end gap-1">{v.sold ? <Badge variant="outline">Sold or written off</Badge> : !v.active && <Badge variant="outline">Not in use</Badge>}{v.out && <Badge>On the road</Badge>}{late && v.active && <Badge variant="destructive">Paper expired</Badge>}{v.service === "due" && v.active && <Badge variant="destructive">Service due</Badge>}{v.service === "soon" && v.active && <Badge variant="secondary">Service soon</Badge>}</span></button>;
      })}</Card>}
      {card !== null && !form && !reading && <VehicleCardDialog id={card} onClose={() => setCard(null)} onEdit={edit ? (v) => setForm({ v }) : undefined} onReading={edit ? setReading : undefined} />}
      {form && <VehicleForm v={form.v} onClose={() => setForm(null)} />}{reading && <Reading v={reading} h={h} onClose={() => setReading(null)} />}
      {dialog === "drivers" && <Drivers h={h} onClose={() => setDialog(null)} />}{dialog === "settings" && <Setup h={h} onClose={() => setDialog(null)} />}
    </div>
  );
}

// ---------- trips ----------
function NewTrip({ h, onClose }: { h: VehicleHome; onClose: () => void }) {
  const [f, setF] = useState({ vehicleId: "", driverId: "", from: "Hotel", to: "", purpose: "", day: today(), time: "", passengers: "" }), put = (x: Partial<typeof f>) => setF({ ...f, ...x }), send = useSend(REFRESH, onClose);
  const [leaving, setLeaving] = useState(!h.tripApproval), [odo, setOdo] = useState<OdoValue | null>(null);
  return (
    <FormDialog title="New trip" onClose={onClose} save={leaving ? "Start trip" : "Save trip"} busy={send.isPending} ready={(!leaving || odoReady(odo, h.settings.maxJump)) && !!f.vehicleId && !!f.driverId && f.to.trim().length > 1 && f.purpose.trim().length > 2 && !!f.day} onSave={() => send.mutate({ method: "POST", url: `${P}/trips`, body: leaving ? { ...f, day: today(), time: "", leaving, odometer: odoBody(odo) } : f, ok: leaving ? "Trip started" : "Trip saved" })}>
      <Pick id="trip-vehicle" label="Vehicle" need value={f.vehicleId} onChange={(vehicleId) => { const v = h.vehicles.find((x) => String(x.id) === vehicleId), d = h.drivers.find((x) => x.active && x.staffId === v?.driverId); setOdo(null); put({ vehicleId, driverId: f.driverId || s(d?.staffId ?? null) }); }} options={carsOf(h)} none={NO_CAR} />
      <Pick id="trip-driver" label="Driver" need value={f.driverId} onChange={(driverId) => put({ driverId })} options={driversOf(h)} none={NO_DRIVER} />
      <Two><Field id="trip-from" label="From" need value={f.from} onChange={(from) => put({ from })} /><Field id="trip-to" label="To" need value={f.to} onChange={(to) => put({ to })} /></Two>
      <Field id="trip-purpose" label="Reason" need value={f.purpose} onChange={(purpose) => put({ purpose })} />
      {h.tripApproval ? <p className="text-sm text-muted-foreground">This trip needs approval first. The odometer photo is taken when you press Start trip.</p> : <Tick id="trip-leaving" label="The vehicle is leaving now" checked={leaving} onChange={(x) => { setLeaving(x); setOdo(null); }} />}
      {leaving ? <><Field id="trip-people" label="Passengers" type="number" step="1" value={f.passengers} onChange={(passengers) => put({ passengers })} /><Odometer need key={f.vehicleId} vehicleId={Number(f.vehicleId) || null} value={odo} onChange={setOdo} maxJump={h.settings.maxJump} /></> :
        <div className="grid gap-4 sm:grid-cols-3"><Field id="trip-day" label="Day" need type="date" min={today()} value={f.day} onChange={(day) => put({ day })} /><Field id="trip-time" label="Time" type="time" value={f.time} onChange={(time) => put({ time })} /><Field id="trip-people" label="Passengers" type="number" step="1" value={f.passengers} onChange={(passengers) => put({ passengers })} /></div>}
    </FormDialog>
  );
}
function Move({ t, h, onClose }: { t: Trip; h: VehicleHome; onClose: () => void }) {
  const back = t.status === "out", [odo, setOdo] = useState<OdoValue | null>(null), [note, setNote] = useState(""), send = useSend(REFRESH, onClose);
  return (
    <FormDialog title={back ? `End ${t.number}` : `Start ${t.number}`} text={`${t.plate}, ${t.driver}, to ${t.to}`} onClose={onClose} save={back ? "End trip" : "Start trip"} ready={odoReady(odo, h.settings.maxJump)} busy={send.isPending} onSave={() => send.mutate({ method: "POST", url: `${P}/trips/${t.id}/${back ? "end" : "start"}`, body: { odometer: odoBody(odo), note }, ok: back ? "Trip ended" : "Trip started" })}>
      <Odometer need vehicleId={t.vehicleId} value={odo} onChange={setOdo} maxJump={h.settings.maxJump} />
      {back && <Field id="trip-note" label="Note" value={note} onChange={setNote} />}
    </FormDialog>
  );
}
function Reason({ title, url, body, ok, save, onClose }: { title: string; url: string; body?: object; ok: string; save: string; onClose: () => void }) {
  const [reason, setReason] = useState(""), send = useSend(REFRESH, onClose);
  return <FormDialog title={title} onClose={onClose} save={save} ready={reason.trim().length > 2} busy={send.isPending} onSave={() => send.mutate({ method: "POST", url, body: { ...body, reason }, ok })}><Field id="reason" label="Reason" need value={reason} onChange={setReason} /></FormDialog>;
}
const tripTone = (x: string) => (x === "out" ? "default" : x === "waiting" || x === "ready" ? "secondary" : "outline") as "default";
function TripsTab({ h }: { h: VehicleHome }) {
  const { data: user } = useCurrentUser(), act = may(user, "VEH005"), { data, error } = useQuery<Trip[]>({ queryKey: [`${P}/trips`], refetchOnMount: "always" }), [adding, setAdding] = useState(false), [move, setMove] = useState<Trip | null>(null), [cancel, setCancel] = useState<Trip | null>(null), [open, setOpen] = useState<number | null>(null), [find, setFind] = useState("");
  const rows = (data ?? []).filter((t) => `${t.number} ${t.plate} ${t.driver} ${t.to} ${t.purpose}`.toLowerCase().includes(find.toLowerCase())).slice(0, 200);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">{act && <Button onClick={() => setAdding(true)} data-testid="button-new-trip"><Plus className="mr-1 h-4 w-4" />New trip</Button>}{(data?.length ?? 0) > 6 && <Input className="w-full sm:ml-auto sm:w-64" placeholder="Search" aria-label="Search trips" value={find} onChange={(e) => setFind(e.target.value)} />}</div>
      <WaitingChanges type="vehicle_trip" />
      {error ? <Bad e={error} /> : !data ? <Loading /> : !rows.length ? <Empty>{find ? "Nothing matches." : "No trips yet."}</Empty> : <Card className="divide-y divide-border">{rows.map((t) => <div key={t.id} className="p-4" data-testid={`row-trip-${t.id}`}>
        <button type="button" className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === t.id ? null : t.id)}>
          <span className="min-w-0"><span className="block font-medium">{t.plate} to {t.to}</span><span className="block text-sm text-muted-foreground">{t.shuttle ? "Shuttle" : t.purpose}. {t.driver}, {formatDate(t.day)}{t.time && `, ${t.time}`}</span></span>
          <span className="flex shrink-0 flex-col items-end gap-1"><Badge className="whitespace-nowrap" variant={tripTone(t.status)}>{t.shuttle && t.status === "cancelled" ? "Did not run" : TRIP_STATUS[t.status]}</Badge>{t.backKm !== null && t.outKm !== null && <span className="text-sm tabular-nums">{km(t.backKm - t.outKm)} km</span>}</span></button>
        {act && (t.status === "ready" || t.status === "out" || t.status === "waiting") && <div className="mt-3 flex flex-wrap gap-2">{t.status !== "waiting" && (t.status === "out" || t.day <= today()) && <Button size="sm" onClick={() => setMove(t)} data-testid={`button-move-${t.id}`}>{t.status === "out" ? "End trip" : "Start trip"}</Button>}{t.status !== "out" && <Button size="sm" variant="outline" onClick={() => setCancel(t)}>Cancel trip</Button>}</div>}
        {open === t.id && <div className="mt-3 space-y-1 text-sm">
          <div>{t.number}, from {t.from}{t.passengers !== null && `, ${t.passengers} passengers`}, entered by {t.by}</div>
          {t.outKm !== null && <div>Left at {km(t.outKm)} km{t.outAt && `, ${clock(t.outAt)}`} {t.outPhoto && <a className="text-primary underline" href={t.outPhoto} target="_blank" rel="noreferrer">Photo</a>}</div>}
          {t.backKm !== null && <div>Back at {km(t.backKm)} km{t.backAt && `, ${clock(t.backAt)}`} {t.backPhoto && <a className="text-primary underline" href={t.backPhoto} target="_blank" rel="noreferrer">Photo</a>}</div>}
          {t.gap > 0 && <div className="text-destructive">{km(t.gap)} km were driven between the last reading and this trip.</div>}{t.mismatch && <div className="text-destructive">The kilometres typed differ from what was read in the photo.</div>}{t.note && <div>{t.note}</div>}</div>}
      </div>)}</Card>}
      {adding && <NewTrip h={h} onClose={() => setAdding(false)} />}{move && <Move t={move} h={h} onClose={() => setMove(null)} />}{cancel && <Reason title={`Cancel ${cancel.number}`} url={`${P}/trips/${cancel.id}/cancel`} ok="Trip cancelled" save="Cancel trip" onClose={() => setCancel(null)} />}
    </div>
  );
}

// ---------- shuttle ----------
const RUN_STATE: Record<ShuttleRun["state"], [string, "default" | "secondary" | "destructive" | "outline"]> = { coming: ["To run", "secondary"], late: ["Not started", "destructive"], out: ["On the road", "default"], done: ["Arrived", "outline"], cancelled: ["Did not run", "outline"] };
const seatText = (n: number) => `${n} seat${n === 1 ? "" : "s"}`;
function Seat({ r, day, onClose }: { r: ShuttleRun; day: string; onClose: () => void }) {
  const [f, setF] = useState({ name: "", phone: "", seats: "1", note: "" }), send = useSend(REFRESH, onClose);
  return <FormDialog title={`Book a seat, ${r.depart}`} text={`${r.from} to ${r.to}. ${seatText(r.left)} left.`} onClose={onClose} save="Book" busy={send.isPending} ready={f.name.trim().length > 1 && Number(f.seats) >= 1} onSave={() => send.mutate({ method: "POST", url: `${P}/shuttle/${r.id}/seats`, body: { ...f, day }, ok: "Seat booked" })}>
    <Field id="seat-name" label="Passenger" need value={f.name} onChange={(name) => setF({ ...f, name })} /><Two><Field id="seat-phone" label="Phone" type="tel" value={f.phone} onChange={(phone) => setF({ ...f, phone })} /><Field id="seat-count" label="Seats" need type="number" step="1" min={1} max={r.left} value={f.seats} onChange={(seats) => setF({ ...f, seats })} /></Two><Field id="seat-note" label="Pick-up point or note" value={f.note} onChange={(note) => setF({ ...f, note })} />
  </FormDialog>;
}
function Leave({ r, h, onClose }: { r: ShuttleRun; h: VehicleHome; onClose: () => void }) {
  const [odo, setOdo] = useState<OdoValue | null>(null), [driverId, setDriver] = useState(s(r.driverId)), [on, setOn] = useState<number[]>(r.booked.map((b) => b.id)), [count, setCount] = useState(String(r.booked.reduce((a, b) => a + b.seats, 0))), send = useSend(REFRESH, onClose);
  const mark = (id: number, yes: boolean) => { const next = yes ? [...on, id] : on.filter((x) => x !== id), before = r.booked.filter((b) => on.includes(b.id)).reduce((a, b) => a + b.seats, 0), after = r.booked.filter((b) => next.includes(b.id)).reduce((a, b) => a + b.seats, 0); setOn(next); setCount(String(Math.max(0, Number(count) + after - before))); };
  return <FormDialog title={`${r.depart} to ${r.to}`} text={`${r.plate}, ${seatText(r.seats)}`} onClose={onClose} save="Leave now" busy={send.isPending} ready={!!driverId && count !== "" && Number(count) <= r.seats && odoReady(odo, h.settings.maxJump)} onSave={() => send.mutate({ method: "POST", url: `${P}/shuttle/${r.id}/start`, body: { driverId, passengers: count, boarded: on, odometer: odoBody(odo) }, ok: "The shuttle has left" })}>
    <Pick id="run-driver" label="Driver" need value={driverId} onChange={setDriver} options={driversOf(h)} none={NO_DRIVER} />
    {r.booked.length > 0 && <div className="space-y-2"><Label>On board</Label>{r.booked.map((b) => <Tick key={b.id} id={`board-${b.id}`} label={`${b.name}, ${seatText(b.seats)}${b.note ? `. ${b.note}` : ""}`} checked={on.includes(b.id)} onChange={(v) => mark(b.id, v)} />)}</div>}
    <Field id="run-count" label="Passengers in all" need type="number" step="1" max={r.seats} value={count} onChange={setCount} hint="Enter 0 if there are none" />
    <Odometer need vehicleId={r.vehicleId} value={odo} onChange={setOdo} maxJump={h.settings.maxJump} />
  </FormDialog>;
}
function Timetable({ times, h, onClose }: { times: ShuttleTime[]; h: VehicleHome; onClose: () => void }) {
  const [f, setF] = useState<{ id: number | null; vehicleId: string; driverId: string; from: string; to: string; depart: string; days: string; seats: string; active: boolean } | null>(null), send = useSend(REFRESH, () => setF(null));
  const last = times[times.length - 1], add = () => setF({ id: null, vehicleId: s(last?.vehicleId ?? null), driverId: s(last?.driverId ?? null), from: last?.to ?? "Kolongolo", to: last?.from ?? "Kitale town", depart: "", days: last?.days ?? "1234567", seats: s(last?.seats ?? null), active: true });
  if (f) { const put = (x: Partial<typeof f>) => setF({ ...f, ...x }); return <FormDialog title={f.id ? "Change departure" : "Add departure"} onClose={() => setF(null)} busy={send.isPending} ready={!!f.vehicleId && !!f.depart && !!f.days && Number(f.seats) > 0 && f.from.trim().length > 1 && f.to.trim().length > 1} onSave={() => send.mutate({ method: f.id ? "PUT" : "POST", url: `${P}/shuttle/times${f.id ? `/${f.id}` : ""}`, body: f, ok: "Timetable saved" })}>
    <Two><Field id="time-from" label="From" need value={f.from} onChange={(from) => put({ from })} /><Field id="time-to" label="To" need value={f.to} onChange={(to) => put({ to })} /></Two>
    <Two><Field id="time-depart" label="Leaves at" need type="time" value={f.depart} onChange={(depart) => put({ depart })} /><Field id="time-seats" label="Seats for passengers" need type="number" step="1" min={1} value={f.seats} onChange={(seats) => put({ seats })} /></Two>
    <Two><Pick id="time-vehicle" label="Vehicle" need value={f.vehicleId} onChange={(vehicleId) => put({ vehicleId, seats: f.seats || s(h.vehicles.find((v) => String(v.id) === vehicleId)?.seats ?? null) })} options={carsOf(h)} none={NO_CAR} /><Pick id="time-driver" label="Driver" value={f.driverId} onChange={(driverId) => put({ driverId })} blank="Chosen on the day" options={driversOf(h)} /></Two>
    <div className="space-y-2"><Label>Days<Req /></Label><div className="flex flex-wrap gap-x-4 gap-y-2">{DAYS.map((d, i) => { const k = String(i + 1); return <Tick key={k} id={`day-${k}`} label={d} checked={f.days.includes(k)} onChange={(v) => put({ days: (v ? f.days + k : f.days.replace(k, "")).split("").sort().join("") })} />; })}</div></div>
    <Tick id="time-active" label="Running" checked={f.active} onChange={(active) => put({ active })} />
  </FormDialog>; }
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Shuttle timetable</DialogTitle><DialogDescription>Each way is its own departure.</DialogDescription></DialogHeader>
    {times.length > 0 && <div className="divide-y divide-border rounded-md border border-border">{times.map((t) => <button key={t.id} type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm" data-testid={`row-time-${t.id}`} onClick={() => setF({ id: t.id, vehicleId: String(t.vehicleId), driverId: s(t.driverId), from: t.from, to: t.to, depart: t.depart, days: t.days, seats: String(t.seats), active: t.active })}><span className="min-w-0"><span className="block font-medium">{t.depart} {t.from} to {t.to}</span><span className="block text-xs text-muted-foreground">{t.plate}, {seatText(t.seats)}, {t.days.length === 7 ? "every day" : t.days.split("").map((d) => DAYS[Number(d) - 1]).join(", ")}</span></span>{!t.active && <Badge variant="outline">Stopped</Badge>}</button>)}</div>}
    <Button onClick={add} data-testid="button-add-departure"><Plus className="mr-1 h-4 w-4" />Add departure</Button></DialogContent></Dialog>;
}
function ShuttleTab({ h }: { h: VehicleHome }) {
  const { data: user } = useCurrentUser(), act = may(user, "VEH007"), [day, setDay] = useState(today()), { data, error } = useQuery<{ runs: ShuttleRun[]; times: ShuttleTime[] }>({ queryKey: [`${P}/shuttle?day=${day}`], refetchOnMount: "always", refetchInterval: 60_000 }), [table, setTable] = useState(false), [seat, setSeat] = useState<ShuttleRun | null>(null), [leave, setLeave] = useState<ShuttleRun | null>(null), [arrive, setArrive] = useState<Trip | null>(null), [skip, setSkip] = useState<ShuttleRun | null>(null), send = useSend(REFRESH), now = today();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2"><Button variant={day === now ? "default" : "outline"} onClick={() => setDay(now)}>Today</Button><Button variant={day === addDays(now, 1) ? "default" : "outline"} onClick={() => setDay(addDays(now, 1))}>Tomorrow</Button><Input type="date" className="w-40" aria-label="Day" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
        {may(user, "VEH008") && <Button variant="outline" className="sm:ml-auto" onClick={() => setTable(true)} data-testid="button-timetable"><Bus className="mr-1 h-4 w-4" />Timetable</Button>}</div>
      {error ? <Bad e={error} /> : !data ? <Loading /> : !data.runs.length ? <Empty>{data.times.length ? "No shuttle runs on this day." : "No departures yet. Add them under Timetable."}</Empty> : <div className="grid gap-4 lg:grid-cols-2">{data.runs.map((r) => {
        const [label, tone] = RUN_STATE[r.state], open = r.state === "coming" || r.state === "late";
        return <Card key={r.id} className="space-y-3 p-4" data-testid={`card-run-${r.id}`}>
          <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="text-lg font-semibold tabular-nums">{r.depart}</div><div className="font-medium">{r.from} to {r.to}</div><div className="text-sm text-muted-foreground">{r.plate}{(r.trip?.driver ?? r.driver) && `, ${r.trip?.driver ?? r.driver}`}</div></div>
            <div className="flex shrink-0 flex-col items-end gap-1"><Badge variant={tone}>{label}</Badge><span className="text-sm text-muted-foreground">{open ? (r.left > 0 ? `${seatText(r.left)} left` : "Full") : r.trip?.passengers != null ? `${r.trip.passengers} passengers` : r.trip?.note}</span></div></div>
          {r.booked.length > 0 && <div className="divide-y divide-border border-y border-border text-sm">{r.booked.map((b) => <div key={b.id} className="flex items-center justify-between gap-3 py-1.5"><span className="min-w-0">{b.name}, {seatText(b.seats)}{b.phone && <a href={`tel:${b.phone}`} className="ml-2 text-primary">{b.phone}</a>}{b.note && <span className="block text-xs text-muted-foreground">{b.note}</span>}</span>{open && act && day >= now ? <Button size="sm" variant="ghost" onClick={() => send.mutate({ method: "POST", url: `${P}/shuttle/seats/${b.id}/cancel`, ok: "Seat given back" })}>Remove</Button> : !open && r.trip?.status !== "cancelled" && <span className="shrink-0 text-xs text-muted-foreground">{b.boarded ? "On board" : "Did not come"}</span>}</div>)}</div>}
          {act && day >= now && open && <div className="flex flex-wrap gap-2">{day === now && <Button size="sm" onClick={() => setLeave(r)} data-testid={`button-leave-${r.id}`}>Leave now</Button>}{r.left > 0 && <Button size="sm" variant="outline" onClick={() => setSeat(r)} data-testid={`button-seat-${r.id}`}>Book a seat</Button>}{day === now && <Button size="sm" variant="outline" onClick={() => setSkip(r)}>Not running</Button>}</div>}
          {act && r.state === "out" && <Button size="sm" onClick={() => setArrive(r.trip)} data-testid={`button-arrive-${r.id}`}>Arrived</Button>}
        </Card>;
      })}</div>}
      {table && <Timetable times={data?.times ?? []} h={h} onClose={() => setTable(false)} />}{seat && <Seat r={seat} day={day} onClose={() => setSeat(null)} />}{leave && <Leave r={leave} h={h} onClose={() => setLeave(null)} />}{arrive && <Move t={arrive} h={h} onClose={() => setArrive(null)} />}{skip && <Reason title={`${skip.depart} is not running`} url={`${P}/shuttle/${skip.id}/start`} body={{ notRunning: true }} ok="Marked as not running" save="Save" onClose={() => setSkip(null)} />}
    </div>
  );
}

// ---------- fuel and costs ----------
function NewCost({ h, vouchers, onClose }: { h: VehicleHome; vouchers: VoucherChoice[]; onClose: () => void }) {
  const [f, setF] = useState({ vehicleId: "", kind: "fuel", day: today(), what: "", amount: "", supplier: "", litres: "", full: true, voucherId: "" }), put = (x: Partial<typeof f>) => setF({ ...f, ...x }), [odo, setOdo] = useState<OdoValue | null>(null), [files, setFiles] = useState<Picked[]>([]), send = useSend(REFRESH, onClose);
  const fuel = f.kind === "fuel", photo = fuel || f.kind === "service", ready = !!f.vehicleId && Number(f.amount) > 0 && !!f.day && (fuel ? Number(f.litres) > 0 && files.length > 0 : f.what.trim().length > 2) && (photo || odo ? odoReady(odo, h.settings.maxJump) : true);
  return (
    <FormDialog title="Record fuel or a cost" onClose={onClose} ready={ready} busy={send.isPending} onSave={() => send.mutate({ method: "POST", url: `${P}/costs`, body: { ...f, odometer: odoBody(odo), files }, ok: "Saved" })}>
      <Two><Pick id="cost-vehicle" label="Vehicle" need value={f.vehicleId} onChange={(vehicleId) => { put({ vehicleId }); setOdo(null); }} options={carsOf(h)} none={NO_CAR} /><Pick id="cost-kind" label="For" need value={f.kind} onChange={(kind) => put({ kind })} options={Object.entries(COST_KINDS).map(([v, t]) => ({ v, t }))} /></Two>
      {!fuel && <Field id="cost-what" label="What was done or bought" need value={f.what} onChange={(what) => put({ what })} />}
      <Two><Field id="cost-amount" label="Amount (KES)" need type="number" value={f.amount} onChange={(amount) => put({ amount })} />{fuel ? <Field id="cost-litres" label="Litres" need type="number" value={f.litres} onChange={(litres) => put({ litres })} /> : <Field id="cost-day" label="Day" need type="date" max={today()} value={f.day} onChange={(day) => put({ day })} />}</Two>
      {fuel && <Tick id="cost-full" label="The tank was filled up" checked={f.full} onChange={(full) => put({ full })} />}
      <Two>{fuel && <Field id="cost-day" label="Day" need type="date" max={today()} value={f.day} onChange={(day) => put({ day })} />}<Field id="cost-supplier" label={fuel ? "Station" : "Paid to"} value={f.supplier} onChange={(supplier) => put({ supplier })} /></Two>
      {(photo || odo) && <Odometer need vehicleId={Number(f.vehicleId) || null} value={odo} onChange={setOdo} maxJump={h.settings.maxJump} />}
      <Files id="cost-files" label="Receipt" need={fuel} value={files} onChange={setFiles} />
      <Pick id="cost-voucher" label="Payment voucher" value={f.voucherId} onChange={(voucherId) => put({ voucherId })} blank="Not yet" options={vouchers.map((v) => ({ v: String(v.id), t: `${v.number} ${v.payee}, ${formatKES(v.left)} left` }))} hint="The voucher is what puts the money in the accounts" />
    </FormDialog>
  );
}
function LinkVoucher({ c, vouchers, onClose }: { c: VehicleCost; vouchers: VoucherChoice[]; onClose: () => void }) {
  const [id, setId] = useState(""), send = useSend(REFRESH, onClose), fit = vouchers.filter((v) => v.left + 0.009 >= c.amount);
  return <FormDialog title="Link a payment voucher" text={`${c.plate}, ${c.what}, ${formatKES(c.amount)}`} onClose={onClose} ready={!!id} busy={send.isPending} onSave={() => send.mutate({ method: "PUT", url: `${P}/costs/${c.id}/voucher`, body: { voucherId: Number(id) }, ok: "Voucher linked" })}><Pick id="link-voucher" label="Payment voucher" need value={id} onChange={setId} options={fit.map((v) => ({ v: String(v.id), t: `${v.number} ${v.payee}, ${formatKES(v.left)} left` }))} none="No approved voucher covers this amount" /></FormDialog>;
}
function CostsTab({ h }: { h: VehicleHome }) {
  const { data: user } = useCurrentUser(), act = may(user, "VEH010"), { data, error } = useQuery<{ costs: VehicleCost[]; vouchers: VoucherChoice[] }>({ queryKey: [`${P}/costs`], refetchOnMount: "always" }), [adding, setAdding] = useState(false), [link, setLink] = useState<VehicleCost | null>(null), [open, setOpen] = useState<number | null>(null), [kind, setKind] = useState("");
  const rows = (data?.costs ?? []).filter((c) => !kind || c.kind === kind).slice(0, 200);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">{act && <Button disabled={!data} onClick={() => setAdding(true)} data-testid="button-new-cost"><Plus className="mr-1 h-4 w-4" />Record fuel or a cost</Button>}<div className="w-full sm:w-56"><Pick id="cost-filter" label="Show" value={kind} onChange={setKind} blank="Everything" options={Object.entries(COST_KINDS).map(([v, t]) => ({ v, t }))} /></div></div>
      {error ? <Bad e={error} /> : !data ? <Loading /> : !rows.length ? <Empty>Nothing recorded yet.</Empty> : <Card className="divide-y divide-border">{rows.map((c) => <div key={c.id} className="p-4" data-testid={`row-cost-${c.id}`}>
        <button type="button" className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === c.id ? null : c.id)}><span className="min-w-0"><span className="block font-medium">{c.plate}, {COST_KINDS[c.kind].toLowerCase()}</span><span className="block text-sm text-muted-foreground">{c.litres !== null ? `${km(c.litres)} litres` : c.what}, {formatDate(c.day)}</span></span><span className="flex shrink-0 flex-col items-end gap-1"><span className="font-medium tabular-nums">{formatKES(c.amount)}</span>{c.low ? <Badge variant="destructive">{c.kml} km per litre</Badge> : c.kml !== null && <span className="text-sm text-muted-foreground">{c.kml} km per litre</span>}{!c.voucherId && <Badge variant="outline">No voucher</Badge>}</span></button>
        {open === c.id && <div className="mt-3 space-y-2 text-sm"><div>{[c.supplier, c.km !== null && `at ${km(c.km)} km`, c.voucher && `voucher ${c.voucher}`, `entered by ${c.by}`].filter(Boolean).join(", ")} {c.photo && <a className="text-primary underline" href={c.photo} target="_blank" rel="noreferrer">Odometer photo</a>}</div><FileLinks files={c.files} />{act && !c.voucherId && <Button size="sm" variant="outline" onClick={() => setLink(c)}>Link a voucher</Button>}</div>}
      </div>)}</Card>}
      {adding && <NewCost h={h} vouchers={data?.vouchers ?? []} onClose={() => setAdding(false)} />}{link && <LinkVoucher c={link} vouchers={data?.vouchers ?? []} onClose={() => setLink(null)} />}
    </div>
  );
}

// ---------- accidents and damage ----------
function AccidentForm({ a, h, onClose }: { a: Accident | null; h: VehicleHome; onClose: () => void }) {
  const [f, setF] = useState({ vehicleId: s(a?.vehicleId ?? null), driverId: "", day: a?.day ?? today(), place: a?.place ?? "", what: a?.what ?? "", others: a?.others ?? "", police: a?.police ?? "", claim: a?.claim ?? "none", claimNo: a?.claimNo ?? "", cost: s(a?.cost ?? null), repair: false, close: false, outcome: "" }), put = (x: Partial<typeof f>) => setF({ ...f, ...x }), [files, setFiles] = useState<Picked[]>([]), send = useSend(REFRESH, onClose);
  return (
    <FormDialog wide title={a ? `${a.number}, ${a.plate}` : "Record an accident or damage"} onClose={onClose} busy={send.isPending} ready={!!f.vehicleId && !!f.day && f.place.trim().length > 1 && f.what.trim().length > 4 && (!f.close || f.outcome.trim().length > 2)} onSave={() => send.mutate({ method: a ? "PUT" : "POST", url: `${P}/accidents${a ? `/${a.id}` : ""}`, body: { ...f, files }, ok: f.close ? "Record closed" : "Saved" })}>
      {!a && <Two><Pick id="acc-vehicle" label="Vehicle" need value={f.vehicleId} onChange={(vehicleId) => put({ vehicleId })} options={carsOf(h)} none={NO_CAR} /><Pick id="acc-driver" label="Driver" value={f.driverId} onChange={(driverId) => put({ driverId })} blank="Nobody was driving" options={driversOf(h)} /></Two>}
      <Two><Field id="acc-day" label="Day" need type="date" max={today()} value={f.day} onChange={(day) => put({ day })} /><Field id="acc-place" label="Place" need value={f.place} onChange={(place) => put({ place })} /></Two>
      <Field id="acc-what" label="What happened" need rows={3} value={f.what} onChange={(what) => put({ what })} /><Field id="acc-others" label="Other people or vehicles" rows={2} value={f.others} onChange={(others) => put({ others })} />
      <Two><Field id="acc-police" label="Police report number" value={f.police} onChange={(police) => put({ police })} /><Field id="acc-cost" label="Repair cost (KES)" type="number" value={f.cost} onChange={(cost) => put({ cost })} /></Two>
      <Two><Pick id="acc-claim" label="Insurance claim" need value={f.claim} onChange={(claim) => put({ claim })} options={Object.entries(CLAIM_STATUS).map(([v, t]) => ({ v, t }))} /><Field id="acc-claim-no" label="Claim number" value={f.claimNo} onChange={(claimNo) => put({ claimNo })} /></Two>
      <Files id="acc-files" label="Photos and papers" kinds={["Photo", "Police report", "Claim form", "Other"]} value={files} onChange={setFiles} />{a && <FileLinks files={a.files} />}
      {!a ? <Tick id="acc-repair" label="Open a repair job card" checked={f.repair} onChange={(repair) => put({ repair })} /> : <><Tick id="acc-close" label="Close this record" checked={f.close} onChange={(close) => put({ close })} />{f.close && <Field id="acc-outcome" label="How it ended" need value={f.outcome} onChange={(outcome) => put({ outcome })} />}</>}
    </FormDialog>
  );
}
function AccidentsTab({ h }: { h: VehicleHome }) {
  const { data: user } = useCurrentUser(), act = may(user, "VEH012"), { data, error } = useQuery<Accident[]>({ queryKey: [`${P}/accidents`], refetchOnMount: "always" }), [form, setForm] = useState<{ a: Accident | null } | null>(null), [open, setOpen] = useState<number | null>(null);
  return (
    <div className="space-y-4">{act && <Button onClick={() => setForm({ a: null })} data-testid="button-new-accident"><Plus className="mr-1 h-4 w-4" />Record an accident or damage</Button>}
      {error ? <Bad e={error} /> : !data ? <Loading /> : !data.length ? <Empty>Nothing recorded.</Empty> : <Card className="divide-y divide-border">{data.map((a) => <div key={a.id} className="p-4" data-testid={`row-accident-${a.id}`}>
        <button type="button" className="flex w-full items-start justify-between gap-3 text-left" onClick={() => setOpen(open === a.id ? null : a.id)}><span className="min-w-0"><span className="block font-medium">{a.plate}, {a.place}</span><span className="line-clamp-2 text-sm text-muted-foreground">{formatDate(a.day)}. {a.what}</span></span><span className="flex shrink-0 flex-col items-end gap-1"><Badge variant={a.open ? "default" : "outline"}>{a.open ? "Open" : "Closed"}</Badge>{a.claim !== "none" && <span className="text-xs text-muted-foreground">{CLAIM_STATUS[a.claim]}</span>}</span></button>
        {open === a.id && <div className="mt-3 space-y-2 text-sm"><div>{[a.number, a.driver && `driver ${a.driver}`, a.others && `others: ${a.others}`, a.police && `police report ${a.police}`, a.claimNo && `claim ${a.claimNo}`, a.cost !== null && `repair ${formatKES(a.cost)}`, a.issueId && `job card #${a.issueId}`, `entered by ${a.by}`].filter(Boolean).join(", ")}</div>{a.outcome && <div>Outcome: {a.outcome}</div>}<FileLinks files={a.files} />{act && a.open && <Button size="sm" variant="outline" onClick={() => setForm({ a })}>Update or close</Button>}</div>}
      </div>)}</Card>}
      {form && <AccidentForm a={form.a} h={h} onClose={() => setForm(null)} />}</div>
  );
}

// ---------- report ----------
function ReportTab() {
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`), [to, setTo] = useState(today()), { data, error } = useQuery<VehicleReport>({ queryKey: [`${P}/report?from=${from}&to=${to}`], enabled: !!from && !!to, retry: false, refetchOnMount: "always" });
  return (
    <div className="space-y-4"><Card className="grid grid-cols-2 gap-3 p-4 sm:max-w-md"><Field id="rep-from" label="From" type="date" value={from} onChange={setFrom} /><Field id="rep-to" label="To" type="date" value={to} onChange={setTo} /></Card>
      {error ? <Bad e={error} /> : !data ? <Loading /> : !data.length ? <Empty>No vehicles in these dates.</Empty> : <div className="grid gap-4 lg:grid-cols-2">{data.map((r) => <Card key={r.id} className="space-y-3 p-4" data-testid={`card-report-${r.id}`}>
        <div className="flex items-baseline justify-between gap-3"><h2 className="font-semibold">{r.plate}</h2><span className="text-lg font-semibold tabular-nums">{formatKES(r.total)}</span></div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">{([["Driven", `${km(r.km)} km`], ["Cost a km", r.perKm === null ? "—" : `KES ${r.perKm}`], ["Km per litre", r.kml ?? "—"], ["Litres", km(r.litres)], ["Trips", r.trips], ["Shuttle runs", r.runs], ["Passengers", r.passengers], ["Between trips", `${km(r.gap)} km`]] as const).map(([l, v]) => <div key={l}><dt className="text-xs text-muted-foreground">{l}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}</dl>
        {Object.keys(r.costs).length > 0 && <div className="border-t border-border pt-2 text-sm">{Object.entries(r.costs).map(([k, v]) => <div key={k} className="flex justify-between py-0.5"><span>{COST_KINDS[k]}</span><span className="tabular-nums">{formatKES(v)}</span></div>)}</div>}
        {r.months.length > 1 && <div className="border-t border-border pt-2 text-sm">{r.months.map((m) => <div key={m.month} className="grid grid-cols-3 py-0.5 tabular-nums"><span>{m.month}</span><span className="text-right">{km(m.km)} km</span><span className="text-right">{formatKES(m.total)}</span></div>)}</div>}
      </Card>)}</div>}</div>
  );
}

const TABS = [["list", "VEH001", "Vehicles"], ["trips", "VEH004", "Trips"], ["shuttle", "VEH006", "Shuttle"], ["costs", "VEH009", "Fuel and costs"], ["accidents", "VEH011", "Accidents"], ["report", "VEH013", "Report"]] as const;
export default function VehiclesPage() {
  const { data: user } = useCurrentUser(), [tab, setTab] = usePageTab("/vehicles", "list"), { data: h, error } = useQuery<VehicleHome>({ queryKey: [P], refetchOnMount: "always" });
  return (
    <div className="w-full space-y-6 p-4 sm:p-6"><PageHeader title="Vehicles" description="Hotel vehicles, trips, the shuttle and what they cost" />
      <Tabs page value={tab} onValueChange={setTab}><TabsList>{TABS.map(([k, code, label]) => may(user, code) && <TabsTrigger key={k} value={k} data-testid={`tab-vehicles-${k}`}>{label}</TabsTrigger>)}</TabsList>
        {error ? <Bad e={error} /> : !h ? <Loading /> : <><TabsContent value="list" className="mt-4"><VehiclesTab h={h} /></TabsContent><TabsContent value="trips" className="mt-4"><TripsTab h={h} /></TabsContent><TabsContent value="shuttle" className="mt-4"><ShuttleTab h={h} /></TabsContent><TabsContent value="costs" className="mt-4"><CostsTab h={h} /></TabsContent><TabsContent value="accidents" className="mt-4"><AccidentsTab h={h} /></TabsContent><TabsContent value="report" className="mt-4"><ReportTab /></TabsContent></>}
      </Tabs></div>
  );
}
