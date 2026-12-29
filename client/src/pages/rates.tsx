// Rates: the only page where a booking price is changed.
import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ConfirmAction } from "@/components/confirm-action";
import { Field, FormDialog, Pick, Two, useSend } from "@/components/form-parts";
import { Bad, Loading } from "@/components/page-parts";
import { RoomPricesCard } from "@/components/room-prices";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { WaitingChanges } from "@/components/waiting-changes";
import { may, mayOpen, useCurrentUser } from "@/hooks/use-auth";
import { formatDate, formatKES, titleCase } from "@/lib/format";
import { EXTRA_KINDS } from "@shared/booking-lines";
import { HALL_RATES, type RatesHome } from "@shared/rates";

type Edit = { kind: "room" | "hall" | "ticket" | "show" | "extra"; id: number; name: string; rate: number; rateType?: string };
const OTHERS = [["Movie seat areas and ticket types", "/movie-setup"], ["Menu items", "/lists/menu-items"], ["Shop items", "/shop/products"], ["Water by the bucket", "/water-sales/pricing"], ["Wi-Fi", "/settings/connections"]];
const options = (o: Record<string, string>) => Object.entries(o).map(([v, t]) => ({ v, t }));

export default function RatesPage() {
  const { data: user } = useCurrentUser(), can = may(user, "SYS026"), { data, error } = useQuery<RatesHome>({ queryKey: ["/api/rates"] });
  const [edit, setEdit] = useState<Edit | null>(null), [rate, setRate] = useState(""), [type, setType] = useState(""), [extra, setExtra] = useState<{ name: string; kind: string; price: string } | null>(null);
  const close = () => { setEdit(null); setExtra(null); }, send = useSend(/^\/api\/(rates|changes|booking-lines)/, close);
  const open = (e: Edit) => { setEdit(e); setRate(e.rate ? String(e.rate) : ""); setType(e.rateType ?? ""); };
  const row = (e: Edit, sub: string, after = "", more?: React.ReactNode) => <li key={`${e.kind}${e.id}`} className="flex items-center gap-3 px-4 py-2 text-sm" data-testid={`rate-${e.kind}-${e.id}`}>
    <div className="min-w-0 flex-1"><p className="font-medium">{e.name}</p>{sub && <p className="text-muted-foreground">{sub}</p>}</div><span className={`shrink-0 text-right tabular-nums ${e.rate > 0 ? "font-medium" : "text-destructive"}`}>{e.rate > 0 ? `${formatKES(e.rate)}${after}` : "Not set"}</span>
    {can && <div className="flex shrink-0"><Button size="icon" variant="ghost" title="Change" aria-label={`Change ${e.name}`} onClick={() => open(e)} data-testid={`button-rate-${e.kind}-${e.id}`}><Pencil className="h-4 w-4" /></Button>{more}</div>}</li>;
  const card = (title: string, text: string, rows: React.ReactNode[], none: string, action?: React.ReactNode) => <Card><div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-border p-4"><div className="min-w-0"><h2 className="text-lg font-semibold">{title}</h2><p className="text-sm text-muted-foreground">{text}</p></div>{action}</div>{rows.length ? <ul className="divide-y divide-border">{rows}</ul> : <p className="p-6 text-center text-sm text-muted-foreground">{none}</p>}</Card>;
  return (
    <div className="w-full space-y-5 p-4 sm:p-6">
      <PageHeader title="Rates" description="The only page where booking rates are changed" />
      {error ? <Bad e={error} /> : !data ? <Loading /> : <>
        {["room", "facility", "movie", "movie_ticket", "extra"].map((t) => <WaitingChanges key={t} type="price_change" target={`${t}:`} />)}
        <div className="grid items-start gap-4 xl:grid-cols-2">
          {card("Rooms", "Rate for each night.", data.rooms.map((r) => row({ kind: "room", id: r.id, name: r.name, rate: r.rate }, titleCase(r.type))), "No rooms yet.")}
          <div className="space-y-4">
            {card("Halls and facilities", "Used for events and conferences.", data.halls.map((h) => row({ kind: "hall", id: h.id, name: h.name, rate: h.rate, rateType: h.rateType }, HALL_RATES[h.rateType as keyof typeof HALL_RATES] ?? titleCase(h.rateType), h.rateType === "hourly" ? " an hour" : h.rateType === "daily" ? " a day" : "")), "No halls yet.")}
            {card("Movie tickets", "A new show takes the standard price. A show can have its own.", [row({ kind: "ticket", id: 1, name: "Standard ticket price", rate: data.ticketPrice }, "For new shows"), ...data.shows.map((s) => row({ kind: "show", id: s.id, name: s.name, rate: s.ticketPrice }, `${formatDate(s.showDate)}, ${s.startTime}`))], "")}
            {card("Meals and other extras", "Chosen on group bookings and quotations.", data.extras.map((x) => row({ kind: "extra", id: x.id, name: x.name, rate: x.price }, EXTRA_KINDS[x.kind], " each", <ConfirmAction title="Remove" text={`${x.name} can no longer be chosen. Bookings that have it keep it.`} icon={Trash2} method="DELETE" url={`/api/rates/extras/${x.id}`} ok="Removed" refresh={/^\/api\/(rates|booking-lines)/} testId={`button-remove-extra-${x.id}`} />)), "None yet. Add the meals and extras you offer.",
              can && <Button size="sm" onClick={() => setExtra({ name: "", kind: "", price: "" })} data-testid="button-add-extra"><Plus className="mr-1 h-4 w-4" />Add extra</Button>)}
          </div>
        </div>
        <RoomPricesCard types={Array.from(new Set(data.rooms.map((r) => r.type))).sort()} />
        <Card className="p-4 text-sm"><h2 className="mb-2 font-semibold">Other prices</h2><div className="flex flex-wrap gap-x-5 gap-y-2">{OTHERS.filter(([, u]) => mayOpen(user, u)).map(([t, u]) => <Link key={u} href={u} className="underline underline-offset-2">{t}</Link>)}</div></Card>
      </>}
      {edit && <FormDialog title={`Change ${edit.name}`} text="Bookings already made keep their price." onClose={close} busy={send.isPending} save="Send for approval" ready={Number(rate) > 0 && (edit.kind !== "hall" || !!type) && (Number(rate) !== edit.rate || type !== (edit.rateType ?? ""))} onSave={() => send.mutate({ method: "PUT", url: `/api/rates/${edit.kind}/${edit.id}`, body: { rate: Number(rate), ...(edit.kind === "hall" ? { rateType: type } : {}) }, ok: "Sent for approval", text: "The new rate is used once it is approved." })}>
        {edit.kind === "hall" && <Pick id="rate-type" label="How it is charged" need value={type} onChange={setType} options={options(HALL_RATES)} />}
        <Field id="rate" label={edit.kind === "room" ? "Rate per night (KES)" : edit.kind === "hall" ? "Rate (KES)" : "Price (KES)"} need type="number" min={1} value={rate} onChange={setRate} /></FormDialog>}
      {extra && <FormDialog title="Add extra" onClose={close} busy={send.isPending} ready={!!extra.name.trim() && !!extra.kind && Number(extra.price) > 0} onSave={() => send.mutate({ method: "POST", url: "/api/rates/extras", body: { ...extra, price: Number(extra.price) }, ok: "Extra added" })}>
        <Field id="extra-name" label="Name" need placeholder="e.g. Buffet lunch" value={extra.name} onChange={(name) => setExtra({ ...extra, name })} /><Two><Pick id="extra-kind" label="Type" need value={extra.kind} onChange={(kind) => setExtra({ ...extra, kind })} options={options(EXTRA_KINDS)} /><Field id="extra-price" label="Price each (KES)" need type="number" min={1} value={extra.price} onChange={(price) => setExtra({ ...extra, price })} /></Two></FormDialog>}
    </div>
  );
}
