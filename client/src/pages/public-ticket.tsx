// A guest's movie ticket (#/ticket/<link>): one QR code per seat, shown at the door. No sign-in.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock } from "lucide-react";
import { envUrl, PublicError, PublicFrame } from "@/components/public-frame";
import { niceDate, publicApi } from "@/components/public-booking-parts";
import { QrCode } from "@/components/qr-code";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { clock } from "@/components/form-parts";
import type { GuestTicket } from "@shared/movies";

export default function PublicTicketPage({ token }: { token: string }) {
  const { data, error, isLoading } = useQuery<GuestTicket[]>({ queryKey: ["public-ticket", token], queryFn: () => publicApi("GET", envUrl(`/api/public/movie-ticket/${token}`)), refetchInterval: 15_000 });
  useEffect(() => { document.title = "Movie ticket"; }, []);
  return (
    <PublicFrame hotel={data?.[0]?.hotel} title="Movie ticket">
      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}{error && !data && <PublicError e={error} />}
      {data?.map((t, i) => (
        <Card key={i} className="space-y-4 p-4" data-testid={`card-ticket-${i}`}>
          <div className="text-center"><h1 className="text-xl font-semibold">{t.show}</h1><p className="font-medium">{niceDate(t.day)}, {t.start}{t.end ? ` to ${t.end}` : ""}</p><p className="text-sm text-muted-foreground">{t.guest}</p></div>
          {t.cancelled ? <p className="rounded-md border border-destructive p-3 text-center text-sm text-destructive">This show was cancelled. Please ask our reception.</p>
            : !t.paid ? <p className="flex items-center justify-center gap-2 rounded-md border border-amber-500 p-3 text-sm" data-testid="text-ticket-unpaid"><Clock className="h-4 w-4 shrink-0" />Seats {t.tickets.map((x) => x.seat).join(", ")}. Your payment is being checked. The ticket opens here once it is confirmed; keep this page open.</p>
            : <>{t.tickets.map((x) => (
              <div key={x.seat} className={`flex flex-col items-center gap-1 rounded-lg border p-4 ${x.usedAt && !x.reviewUrl ? "opacity-60" : ""}`} data-testid={`ticket-${x.seat}`}>
                <p className="text-sm text-muted-foreground">Seat{x.kind ? ` · ${x.kind}` : ""}</p><p className="text-3xl font-bold">{x.seat}</p>{x.url && <QrCode text={x.url} size={210} />}<p className="font-mono text-lg font-semibold tracking-wider">{x.code}</p>
                {x.usedAt && <p className="flex items-center gap-1 text-sm"><CheckCircle2 className="h-4 w-4" />Let in at {clock(x.usedAt)}</p>}{x.reviewUrl && <Button variant="outline" className="mt-2" asChild><a href={x.reviewUrl} data-testid={`link-review-${x.seat}`}>Leave a review</a></Button>}</div>))}
              {t.snacks.length > 0 && <p className="text-center text-sm">Snacks: {t.snacks.map((s) => `${s.quantity} × ${s.name}`).join(", ")}</p>}
              <p className="text-center text-sm text-muted-foreground">Show this at the door. Each code lets one person in, once, only for this show, date and time.</p></>}
        </Card>))}
    </PublicFrame>
  );
}
