// Check-in before arrival: send the link, look at what the guest filled in and accept it.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, MessageSquare, SlidersHorizontal } from "lucide-react";
import { SiWhatsapp } from "react-icons/si";
import { Field, FormDialog, Tick, useSend } from "@/components/form-parts";
import { Bad, dayLabel, Empty, Loading, stamp } from "@/components/page-parts";
import { PageHeader } from "@/components/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { buildWhatsAppLink } from "@/lib/whatsapp";
import type { CheckinHome, CheckinSettings, OnlineCheckin } from "@shared/daily";

const P = "/api/online-checkins", CHANGED = /^\/api\/(online-checkins|accommodation|bookings)/, STATUS = { none: "Not sent", sent: "Link sent", filled: "To accept", accepted: "Accepted" } as const, ID = { national_id: "National ID", passport: "Passport" } as const;
function Look({ r, act, onClose, onAgain }: { r: OnlineCheckin; act: boolean; onClose: () => void; onAgain: () => void }) {
  const send = useSend(CHANGED, onClose), open = r.status === "filled" && act;
  return <FormDialog wide title={r.guest} text={`Room ${r.room}, ${dayLabel(r.checkIn)} to ${dayLabel(r.checkOut)}`} onClose={onClose} busy={send.isPending} ready={open} save={r.status === "accepted" ? "Accepted" : "Accept"} onSave={() => send.mutate({ method: "POST", url: `${P}/${r.id}/accept`, ok: "Details added to the booking" })}>
    <div className="grid gap-1 text-sm sm:grid-cols-2"><p>Phone: <b>{r.newPhone}</b></p><p>Email: <b>{r.newEmail ?? "Not given"}</b></p><p>Arrives about: <b>{r.arrival}</b></p>{r.requests && <p className="sm:col-span-2">Asked for: <b>{r.requests}</b></p>}</div>
    {r.guests.map((g) => <Card key={g.number} className="space-y-2 p-3 text-sm"><p className="font-medium">{g.name}</p><p className="text-muted-foreground">{ID[g.idType]} {g.idNumber}</p><div className="flex flex-wrap gap-2">{[["Front", g.front], ["Back", g.back]].map(([t, url]) => url && <a key={t} href={url} target="_blank" rel="noreferrer"><img src={url} alt={`${t} of the ID of ${g.name}`} className="h-28 rounded-md border object-cover" /></a>)}</div></Card>)}
    {open && <Button variant="outline" onClick={onAgain} data-testid="button-ask-again">Ask the guest to correct it</Button>}</FormDialog>;
}
function Again({ r, onClose }: { r: OnlineCheckin; onClose: () => void }) {
  const [reason, setReason] = useState(""), send = useSend(CHANGED, onClose);
  return <FormDialog title={`Ask ${r.guest} to correct the details`} text="The guest gets the link again by SMS." onClose={onClose} busy={send.isPending} save="Send" ready={reason.trim().length > 2} onSave={() => send.mutate({ method: "POST", url: `${P}/${r.id}/ask-again`, body: { reason }, ok: "Sent back to the guest" })}><Field id="reason" label="What should the guest correct?" need rows={2} value={reason} onChange={setReason} /></FormDialog>;
}
function Setup({ s, onClose }: { s: CheckinSettings; onClose: () => void }) {
  const [on, setOn] = useState(s.enabled), [d, setD] = useState(String(s.autoDays)), send = useSend(CHANGED, onClose);
  return <FormDialog title="Online check-in" onClose={onClose} busy={send.isPending} ready={d !== ""} onSave={() => send.mutate({ method: "PUT", url: `${P}/settings`, body: { enabled: on, autoDays: Number(d) }, ok: "Set-up saved" })}><Tick id="on" label="Guests can check in before they arrive" checked={on} onChange={setOn} /><Field id="days" label="Send the link by SMS this many days before arrival" need type="number" step="1" max={30} value={d} onChange={setD} hint="0 means staff send it themselves." /></FormDialog>;
}

export default function OnlineCheckinPage() {
  const { data: user } = useCurrentUser(), { toast } = useToast(), { data: h, error } = useQuery<CheckinHome>({ queryKey: [P], refetchOnMount: "always", refetchInterval: 30_000 }), [find, setFind] = useState(""), [look, setLook] = useState<OnlineCheckin | null>(null), [again, setAgain] = useState<OnlineCheckin | null>(null), [setup, setSetup] = useState(false);
  const act = may(user, "ACC033"), send = useSend(CHANGED), list = (h?.rows ?? []).filter((r) => `${r.guest} ${r.room} ${r.phone ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())).sort((a, b) => Number(b.status === "filled") - Number(a.status === "filled"));
  const go = (r: OnlineCheckin, how: "sms" | "whatsapp" | "copy") => {
    const tab = how === "whatsapp" ? window.open("", "_blank") : null; // opened on the tap, so the browser does not block it
    send.mutate({ method: "POST", url: `${P}/send`, body: { bookingId: r.bookingId, how }, ok: how === "sms" ? "SMS sent" : how === "copy" ? "Link ready" : "Opening WhatsApp" }, { onError: () => tab?.close(), onSuccess: async (x: any) => {
      if (how === "whatsapp") { const url = buildWhatsAppLink(x.phone, x.message, user?.environment); if (url && tab) tab.location.href = url; else { tab?.close(); toast({ title: "WhatsApp did not open", description: "Check the phone number on the booking.", variant: "destructive" }); } }
      if (how === "copy") await navigator.clipboard.writeText(x.url).then(() => toast({ title: "Link copied" }), () => toast({ title: "Copy this link", description: x.url }));
    } });
  };
  return (
    <div className="w-full space-y-5 p-4 sm:p-6"><PageHeader title="Online check-in" description="Guests send their names, ID and arrival time before they come" action={h && may(user, "ACC034") ? <Button variant="outline" onClick={() => setSetup(true)} data-testid="button-checkin-setup"><SlidersHorizontal className="mr-1 h-4 w-4" />Set-up</Button> : undefined} />
      {error ? <Bad e={error} /> : !h ? <Loading /> : <>
        {!h.settings.enabled && <Card className="border-amber-500 p-3 text-sm">Online check-in is off. Turn it on under Set-up before sending links.</Card>}
        <Input className="sm:w-72" placeholder="Search guest or room" aria-label="Search" value={find} onChange={(e) => setFind(e.target.value)} />
        {!list.length ? <Empty>{h.rows.length ? "Nothing matches." : "No confirmed booking in the next 60 days."}</Empty> : <Card className="divide-y divide-border">{list.map((r) => <div key={r.bookingId} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid={`checkin-${r.bookingId}`}>
          <div className="min-w-0"><p className="font-medium">{r.guest} <Badge variant={r.status === "filled" ? "default" : "outline"} className="ml-1">{STATUS[r.status]}</Badge></p><p className="text-sm text-muted-foreground">Room {r.room}, {dayLabel(r.checkIn)} to {dayLabel(r.checkOut)}</p>
            <p className="text-sm text-muted-foreground">{r.status === "accepted" ? `Accepted by ${r.acceptedBy}. Arrives about ${r.arrival}` : r.status === "filled" ? `Filled in ${stamp(r.filledAt!)}. Arrives about ${r.arrival}` : r.askAgain ? `Sent back: ${r.askAgain}` : r.openedAt ? `Opened by the guest ${stamp(r.openedAt)}` : r.sentAt ? `Sent ${stamp(r.sentAt)}` : r.hasIds ? "ID already taken at reception" : r.phone ?? "No phone number"}</p></div>
          {r.status === "filled" || r.status === "accepted" ? <Button size="sm" variant={r.status === "filled" ? "default" : "outline"} onClick={() => setLook(r)} data-testid={`button-look-${r.bookingId}`}>{r.status === "filled" ? "Check and accept" : "View"}</Button>
            : act && h.settings.enabled && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={send.isPending || !r.phone} onClick={() => go(r, "sms")}><MessageSquare className="mr-1 h-4 w-4" />SMS</Button><Button size="sm" variant="outline" disabled={send.isPending || !r.phone} onClick={() => go(r, "whatsapp")}><SiWhatsapp className="mr-1 h-4 w-4" />WhatsApp</Button><Button size="sm" variant="outline" disabled={send.isPending} onClick={() => go(r, "copy")} data-testid={`button-copy-${r.bookingId}`}><Copy className="mr-1 h-4 w-4" />Copy link</Button></div>}
        </div>)}</Card>}</>}
      {look && <Look r={look} act={act} onClose={() => setLook(null)} onAgain={() => { setAgain(look); setLook(null); }} />}{again && <Again r={again} onClose={() => setAgain(null)} />}{setup && h && <Setup s={h.settings} onClose={() => setSetup(false)} />}
    </div>
  );
}
