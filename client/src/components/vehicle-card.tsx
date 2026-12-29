// The vehicle card, built like the stock item card: the basics on its face, and a button for each kind of record.
import { useQuery } from "@tanstack/react-query";
import { Banknote, Bus, Camera, FileText, Fuel, Landmark, Pencil, Route, TriangleAlert, Wrench } from "lucide-react";
import { amount, CardDialog, countOf, DARK_BUTTON, day, Fact, Guarded, List, money, qty, type Screen, words } from "@/components/inventory/card-parts";
import { FileLinks } from "@/components/form-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { errText } from "@/lib/api-error";
import { formatDate } from "@/lib/format";
import { CLAIM_STATUS, COST_KINDS, TRIP_STATUS, type AssetBooks, type Vehicle, type VehicleCard } from "@shared/vehicles";

const atDay = (d: string) => Date.parse(`${d}T12:00:00+03:00`), sum = <T,>(l: T[], f: (r: T) => number) => l.reduce((a, r) => a + f(r), 0);
const Photo = ({ url }: { url: string | null }) => url ? <a href={url} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">Photo</a> : <>—</>;
const SOURCE: Record<string, string> = { trip_out: "Trip out", trip_back: "Trip back", fuel: "Fuel", service: "Service", check: "Check", new_odometer: "New odometer" };
const yearNow = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 4);

/** Service distance used up, like the stock level bar on the item card. */
function ServiceBar({ v }: { v: Vehicle }) {
  if (!v.everyKm || v.servicedKm === null || v.dueKm === null) return null;
  const used = v.lastKm - v.servicedKm, left = v.dueKm - v.lastKm;
  return (
    <div className="space-y-1.5">
      <div className="h-2 rounded-full bg-primary/15" role="img" aria-label={`${qty(used)} of ${qty(v.everyKm)} km since the last service`}><div className={`h-full rounded-full ${v.service === "due" ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.max(0, Math.min(100, (used / v.everyKm) * 100))}%` }} /></div>
      <div className="flex justify-between gap-2 text-xs tabular-nums text-muted-foreground"><span>Serviced at {qty(v.servicedKm)}</span><span>{left > 0 ? `${qty(left)} km to go` : `${qty(-left)} km over`}</span><span>Next at {qty(v.dueKm)}</span></div>
    </div>
  );
}

function Accounts({ a, c }: { a: AssetBooks | null; c: VehicleCard }) {
  const y = yearNow(), dep = a ? sum(a.schedule.filter((s) => s.month.startsWith(y)), (s) => s.amount) : 0;
  if (!a && c.v.ownership === "assigned") return <p className="py-8 text-center text-sm text-muted-foreground">This vehicle belongs to {c.v.owner}. It is not a hotel asset, so only its running costs are the hotel's.</p>;
  return (
    <div className="space-y-5">
      {!a ? <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">Not in the asset register yet. Press Edit vehicle and choose or add its asset record.</p> : <>
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-primary/[0.07] px-4 py-2.5 sm:grid-cols-4" data-testid="vehicle-books">
          <Fact label="Cost">{money(a.cost)}</Fact><Fact label="Depreciation to date">{money(a.accumulated)}</Fact><Fact label={a.status === "disposed" ? "Sold or written off" : "Book value"}>{a.status === "disposed" ? (a.soldFor ? money(a.soldFor) : "Written off") : money(a.bookValue)}</Fact><Fact label="Each month">{money(a.monthly)}</Fact>
        </dl>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <Fact label="Asset number" sub={a.category}>{a.number}</Fact><Fact label="Bought" sub={a.supplier ?? undefined}>{formatDate(a.bought)}</Fact><Fact label="Written off over">{a.months} months</Fact><Fact label="Value at the end">{money(a.salvage)}</Fact>
          <Fact wrap label="Cost account">{a.costAccount ?? "Not set"}</Fact><Fact wrap label="Depreciation to date account">{a.accumAccount ?? "Not set"}</Fact><Fact wrap label="Depreciation expense account">{a.expenseAccount ?? "Not set"}</Fact>
          {a.gain !== null && <Fact label={a.gain < 0 ? "Loss when sold" : "Gain when sold"}>{money(Math.abs(a.gain))}</Fact>}
        </dl></>}
      {c.year.total !== null && <div><h3 className="mb-1 text-sm font-semibold">What it cost in {y}</h3>
        <dl className="grid grid-cols-3 gap-3"><Fact label="Running costs">{money(c.year.total)}</Fact><Fact label="Depreciation">{money(dep)}</Fact><Fact label="Together" sub={c.year.km > 0 ? `${amount((c.year.total + dep) / c.year.km)} a km` : undefined}>{money(c.year.total + dep)}</Fact></dl></div>}
      {c.accounts.length > 0 && <div><h3 className="mb-1 text-sm font-semibold">Accounts charged</h3><ul className="divide-y divide-border text-sm">{c.accounts.map((x) => <li key={x.account} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{x.account}</span><span className="tabular-nums">{money(x.amount)}</span></li>)}</ul></div>}
      {a && <div><h3 className="mb-2 text-sm font-semibold">Depreciation posted</h3><List rows={a.schedule} empty="No depreciation posted yet. It is run each month in the asset register." cols={[["Month", (r) => r.month], ["Journal", (r) => r.journal ?? "—"], ["Amount", (r) => amount(r.amount), true], ["To date", (r) => amount(r.accumulated), true], ["Book value", (r) => amount(r.book), true]]} /></div>}
    </div>
  );
}

export function VehicleCardDialog({ id, onClose, onEdit, onReading }: { id: number; onClose: () => void; onEdit?: (v: Vehicle) => void; onReading?: (v: Vehicle) => void }) {
  const { data: c, error } = useQuery<VehicleCard>({ queryKey: [`/api/vehicles/${id}/card`], staleTime: 0, retry: false });
  const v = c?.v, now = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10), paper = (d: string | null) => (!d ? undefined : d < now ? "Expired" : undefined);
  const papers = v ? ([["Insurance", v.insuranceOn], ["Inspection", v.inspectionOn], ["Road licence", v.licenceOn]] as const) : [], late = papers.filter(([, d]) => d && d < now).map(([l]) => l.toLowerCase());
  const books = c && "asset" in c.books ? c.books.asset : null, seen = !!c && "asset" in c.books;
  const warning = !v ? "" : late.length ? `Expired: ${late.join(", ")}. The vehicle can't go out until the new date is entered.` : v.lastKmAt === null ? "No odometer reading yet. Press New reading and take a photo." : v.ownership === "owned" && !v.assetId ? "Not in the asset register yet, so its cost and depreciation aren't in the accounts." : "";
  const run = (l: { km: number }[]) => qty(sum(l, (r) => r.km));
  const driven = (t: { outKm: number | null; backKm: number | null }) => (t.outKm !== null && t.backKm !== null ? t.backKm - t.outKm : 0);
  const screens: Screen[] = !c || !v ? [] : [
    { key: "trips", main: true, label: "Trips", icon: Route, ...countOf(c.trips), body: <Guarded data={c.trips} when={(r) => atDay(r.day)} find={(r) => `${r.number} ${r.driver} ${r.to} ${r.purpose}`} empty="No trips yet." totals={(l) => [["Trips", qty(l.filter((t) => t.status === "done").length)], ["Kilometres", run(l.map((t) => ({ km: driven(t) })))], ["Driven between trips", `${qty(sum(l, (t) => t.gap))} km`]]}
      cols={[["Trip", (r) => r.number], ["Date", (r) => formatDate(r.day)], ["Driver", (r) => r.driver], ["To", (r) => r.to], ["Reason", (r) => r.purpose], ["State", (r) => TRIP_STATUS[r.status]], ["Kilometres", (r) => (driven(r) ? qty(driven(r)) : "—"), true]]} /> },
    { key: "costs", main: true, label: "Fuel and costs", icon: Banknote, ...(c.costs.rows && c.fuel.rows ? { count: c.costs.rows.length + c.fuel.rows.length } : { locked: true }), note: "Amounts in KES.", body: <Guarded data={c.costs.rows && c.fuel.rows ? { rows: [...c.fuel.rows, ...c.costs.rows].sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id) } : { needs: c.costs.needs ?? "" }} when={(r) => atDay(r.day)} find={(r) => `${COST_KINDS[r.kind]} ${r.what} ${r.supplier ?? ""} ${r.voucher ?? ""}`} empty="Nothing recorded yet." totals={(l) => [["Spent", money(sum(l, (r) => r.amount))], ["No voucher yet", money(sum(l.filter((r) => !r.voucherId), (r) => r.amount))]]}
      cols={[["For", (r) => COST_KINDS[r.kind]], ["Date", (r) => formatDate(r.day)], ["Details", (r) => r.what], ["Paid to", (r) => r.supplier ?? "—"], ["Voucher", (r) => r.voucher ?? "—"], ["Amount", (r) => amount(r.amount), true]]} /> },
    { key: "accounts", main: true, label: "Accounts and asset", icon: Landmark, locked: !seen, count: books ? (books.status === "disposed" ? "Sold" : amount(books.bookValue).replace(/\.\d+$/, "")) : "—", body: <Accounts a={books} c={c} /> },
    { key: "service", main: true, label: "Service and repairs", icon: Wrench, ...(c.jobs.rows ? { count: c.jobs.rows.length } : { locked: true }), body: <div className="space-y-4"><dl className="grid grid-cols-2 gap-3 rounded-lg bg-primary/[0.07] px-4 py-2.5 sm:grid-cols-4"><Fact label="Last service">{v.servicedOn ? formatDate(v.servicedOn) : "—"}</Fact><Fact label="At">{v.servicedKm !== null ? `${qty(v.servicedKm)} km` : "—"}</Fact><Fact label="Next service">{v.dueKm !== null ? `${qty(v.dueKm)} km` : "Not set"}</Fact><Fact label="Or on">{v.dueOn ? formatDate(v.dueOn) : "Not set"}</Fact></dl>
      <Guarded data={c.jobs} when={(r) => r.at} empty="No job cards yet." cols={[["Job card", (r) => `#${r.id}`], ["Opened", (r) => day(r.at)], ["Work", (r) => r.title], ["Given to", (r) => r.to ?? "—"], ["State", (r) => words(r.status)]]} /></div> },
    { key: "fuel", label: "Fuel use", icon: Fuel, ...countOf(c.fuel), note: "Km per litre is worked out between two full tanks.", body: <Guarded data={c.fuel} when={(r) => atDay(r.day)} empty="No fuel recorded yet." totals={(l) => [["Litres", qty(sum(l, (r) => r.litres ?? 0))], ["Spent", money(sum(l, (r) => r.amount))]]}
      cols={[["Date", (r) => formatDate(r.day)], ["Station", (r) => r.supplier ?? "—"], ["Litres", (r) => qty(r.litres ?? 0), true], ["Odometer", (r) => (r.km === null ? "—" : qty(r.km)), true], ["Amount", (r) => amount(r.amount), true], ["Km per litre", (r) => (r.kml === null ? "—" : <span className={r.low ? "font-semibold text-destructive" : ""}>{r.kml}</span>), true]]} /> },
    { key: "shuttle", label: "Shuttle runs", icon: Bus, ...countOf(c.shuttle), body: <Guarded data={c.shuttle} when={(r) => atDay(r.day)} empty="No shuttle runs yet." totals={(l) => [["Runs", qty(l.filter((t) => t.status === "done").length)], ["Passengers", qty(sum(l, (t) => t.passengers ?? 0))], ["Kilometres", qty(sum(l, driven))]]}
      cols={[["Run", (r) => `${r.time} to ${r.to}`], ["Date", (r) => formatDate(r.day)], ["Driver", (r) => r.driver], ["State", (r) => (r.status === "cancelled" ? "Did not run" : TRIP_STATUS[r.status])], ["Passengers", (r) => r.passengers ?? "—", true], ["Kilometres", (r) => (driven(r) ? qty(driven(r)) : "—"), true]]} /> },
    { key: "odometer", label: "Odometer photos", icon: Camera, count: c.readings.length, body: <List rows={c.readings} when={(r) => r.at} empty="No readings yet." cols={[["Date", (r) => day(r.at)], ["Taken for", (r) => SOURCE[r.source] ?? r.source], ["By", (r) => r.by], ["Read from photo", (r) => (r.photoKm === null ? "Typed" : r.photoKm === r.km ? "Same" : <span className="text-destructive">{qty(r.photoKm)}</span>)], ["Photo", (r) => <Photo url={r.photo} />], ["Kilometres", (r) => qty(r.km), true]]} /> },
    { key: "accidents", label: "Accidents and damage", icon: TriangleAlert, ...countOf(c.accidents), body: <Guarded data={c.accidents} when={(r) => atDay(r.day)} empty="Nothing recorded." cols={[["Record", (r) => r.number], ["Date", (r) => formatDate(r.day)], ["Place", (r) => r.place], ["What happened", (r) => r.what], ["Claim", (r) => CLAIM_STATUS[r.claim]], ["State", (r) => (r.open ? "Open" : "Closed")]]} /> },
    { key: "papers", label: "Papers and notes", icon: FileText, small: true, count: v.files.length, body: <div className="space-y-5 py-2"><dl className="grid grid-cols-2 gap-5 sm:grid-cols-3">{papers.map(([l, d]) => <Fact key={l} label={`${l} expires`} sub={paper(d)}>{d ? formatDate(d) : "Not entered"}</Fact>)}<Fact label="Belongs to">{v.ownership === "owned" ? "The hotel" : v.owner}</Fact><Fact label="Passenger seats">{v.seats ?? "—"}</Fact><Fact label="Usual km per litre">{v.expectedKml ?? "—"}</Fact></dl>
      <FileLinks files={v.files} />{!v.files.length && <p className="text-sm text-muted-foreground">No papers attached.</p>}{v.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{v.notes}</p>}</div> },
  ];
  return (
    <CardDialog open onClose={onClose} testId="dialog-vehicle-card" name={v ? v.plate : "Vehicle card"} sub={v ? `${v.make} · ${v.ownership === "owned" ? "Hotel vehicle" : `Assigned by ${v.owner}`}` : ""} waiting={c ? undefined : error ? errText(error) : "Loading…"} screens={screens}
      badges={v && <>{v.sold ? <Badge variant="secondary">Sold or written off</Badge> : !v.active && <Badge variant="secondary">Not in use</Badge>}{v.out && <Badge>On the road</Badge>}{v.service === "due" && <Badge variant="destructive">Service due</Badge>}{v.service === "soon" && <Badge variant="secondary">Service soon</Badge>}</>}
      face={c && v && <>
        <div className="space-y-2.5">
          <div className="flex items-end justify-between gap-4">
            <div className="min-w-0" data-testid="card-km"><div className="text-xs text-muted-foreground">Odometer</div><div className="truncate text-3xl font-semibold leading-tight tabular-nums">{v.lastKmAt === null ? "—" : qty(v.lastKm)} <span className="text-base font-normal text-muted-foreground">km</span></div>{v.lastKmAt && <div className="text-xs text-muted-foreground">{day(v.lastKmAt)}</div>}</div>
            <div className="shrink-0 text-right">{books ? <><div className="text-xs text-muted-foreground">Book value</div><div className="text-xl font-semibold tabular-nums" data-testid="card-book">{books.status === "disposed" ? "—" : money(books.bookValue)}</div><div className="text-xs text-muted-foreground">Cost {money(books.cost)}</div></> : v.expectedKml ? <><div className="text-xs text-muted-foreground">Usual</div><div className="text-xl font-semibold">{v.expectedKml} km per litre</div></> : null}</div>
          </div>
          <ServiceBar v={v} />
        </div>
        {onReading && v.active && !v.sold && <Button size="sm" variant="outline" onClick={() => onReading(v)} data-testid="button-new-reading"><Camera className="mr-1 h-4 w-4" />New reading</Button>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border/70 pt-3 sm:grid-cols-4">
          <Fact id="driver" label="Driver">{v.driver ?? "Not set"}</Fact>
          <Fact id="insurance" label="Insurance" sub={paper(v.insuranceOn)}>{v.insuranceOn ? formatDate(v.insuranceOn) : "Not entered"}</Fact>
          <Fact id="inspection" label="Inspection" sub={paper(v.inspectionOn)}>{v.inspectionOn ? formatDate(v.inspectionOn) : "Not entered"}</Fact>
          <Fact id="service" label="Next service" sub={v.dueKm !== null && v.dueOn ? `or ${formatDate(v.dueOn)}` : undefined}>{v.dueKm !== null ? `${qty(v.dueKm)} km` : v.dueOn ? formatDate(v.dueOn) : "Not set"}</Fact>
          <Fact id="year-km" label="Driven this year">{qty(c.year.km)} km</Fact>
          {c.year.total !== null && <Fact id="year-cost" label="Spent this year" sub={c.year.perKm !== null ? `${amount(c.year.perKm)} a km` : undefined}>{money(c.year.total)}</Fact>}
          <Fact id="kml" label="Last fuel use" sub={v.expectedKml ? `Usual ${v.expectedKml}` : undefined}>{c.kml === null ? "—" : `${c.kml} km per litre`}</Fact>
          <Fact id="seats" label="Passenger seats">{v.seats ?? "—"}</Fact>
        </dl>
        {warning && <p className="rounded-md bg-destructive/10 px-3 py-1 text-xs text-destructive" data-testid="card-warning">{warning}</p>}
      </>}
      action={v && onEdit && <Button size="sm" variant="outline" className={DARK_BUTTON} onClick={() => onEdit(v)} data-testid="button-edit-vehicle"><Pencil className="mr-1 h-4 w-4" />Edit vehicle</Button>} />
  );
}
