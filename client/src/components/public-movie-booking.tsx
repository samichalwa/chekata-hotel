// Movie seats for guests (#/movies and the Movies tab of #/book): show, seats, M-Pesa, paste the SMS. No sign-in.
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, CalendarDays, Clock, Loader2, Minus, Plus, Sparkles } from "lucide-react";
import { Done, GuestFields, type Guest, type Info, MpesaPaste, mpesaReady, niceDate, PayInstructions, publicApi, type PublicShow, type Result, usePhoneLimit } from "@/components/public-booking-parts";
import { SeatPlan } from "@/components/seat-plan";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PhoneCode, usePhoneCode } from "@/components/phone-code";
import { formatKES } from "@/lib/format";
import { bestSeats, type MovieSetupHome, seatPrice } from "@shared/movies";

const KEEP = "chekata.movie-booking", SELECT = "h-10 rounded-md border border-input bg-background px-2 text-sm";
type Draft = { showId: number | null; seats: string[]; kinds: Record<string, string>; snacks: Record<number, number>; g: Guest; msg: string; token: string; until: number | null };
const EMPTY: Draft = { showId: null, seats: [], kinds: {}, snacks: {}, g: { name: "", phone: "", email: "" }, msg: "", token: "", until: null };
/** The choices survive a reload: phones often reload the page after a visit to the M-Pesa app. */
const kept = (): Draft => { try { return { ...EMPTY, ...JSON.parse(sessionStorage.getItem(KEEP) ?? "{}") }; } catch { return EMPTY; } };

export function MovieTab({ info }: { info: Info }) {
  const [d, setD] = useState<Draft>(kept), put = (x: Partial<Draft>) => setD((o) => ({ ...o, ...x })), [err, setErr] = useState<string | null>(null), [done, setDone] = useState<Result | null>(null), [many, setMany] = useState(2), [now, setNow] = useState(Date.now());
  const { data: home } = useQuery<MovieSetupHome>({ queryKey: ["public-movie-setup"], queryFn: () => publicApi("GET", "/api/public/movie-setup") });
  const { data: shows, isLoading, error, refetch } = useQuery<PublicShow[]>({ queryKey: ["public-shows", d.token], queryFn: () => publicApi("GET", `/api/public/movie-shows?hold=${d.token}`), refetchInterval: 15_000, placeholderData: (x) => x });
  const code = usePhoneCode(info.phoneCode, d.g.phone), limit = usePhoneLimit(d.g.phone), token = useRef(d.token), line = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0), safe = useRef<string[]>(d.seats);
  useEffect(() => { try { sessionStorage.setItem(KEEP, JSON.stringify(d)); } catch { /* private window */ } }, [d]);
  useEffect(() => { if (!d.until) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [d.until]);
  const show = shows?.find((s) => s.id === d.showId) ?? null, plan = home?.setup;

  /** Holds the seats on the server, one change after the other, so quick taps can't cross. */
  const choose = (seats: string[]) => {
    const showId = d.showId; setErr(null); put({ seats }); waiting.current++;
    line.current = line.current.then(async () => {
      try { const r = await publicApi<{ token: string; until: number | null }>("POST", "/api/public/movie-holds", { showId, seats, token: token.current }); token.current = r.token; safe.current = seats; setNow(Date.now()); put({ token: r.token, until: r.until }); }
      catch (e) { setErr((e as Error).message); put({ seats: safe.current }); void refetch(); }
      finally { waiting.current--; }
    });
  };
  // A seat someone else got after the hold ran out leaves the choice.
  const gone = show ? [...show.takenSeats, ...show.heldSeats].join(",") : "";
  useEffect(() => { if (!show || waiting.current) return; const lost = d.seats.filter((k) => gone.split(",").includes(k)); if (lost.length) { const seats = d.seats.filter((k) => !lost.includes(k)); safe.current = seats; put({ seats }); setErr(`Seat ${lost.join(", ")} went to another guest. Choose another seat.`); } }, [gone]);

  const kindOf = (k: string) => d.kinds[k] ?? plan?.kinds[0]?.name ?? "", price = (k: string) => (plan && show ? seatPrice(plan, show.ticketPrice, k, kindOf(k)) : 0);
  const snacks = (home?.snacks ?? []).filter((s) => d.snacks[s.id] > 0), total = d.seats.reduce((a, k) => a + price(k), 0) + snacks.reduce((a, s) => a + s.price * d.snacks[s.id], 0);
  const submit = useMutation({
    mutationFn: async () => { await line.current; return publicApi<Result>("POST", "/api/public/movie-bookings", { showId: d.showId, seats: d.seats.map((k) => ({ row: k[0], number: Number(k.slice(1)), kind: kindOf(k) })), snacks: snacks.map((s) => ({ menuItemId: s.id, quantity: d.snacks[s.id] })), holdToken: token.current, guestName: d.g.name, guestPhone: d.g.phone, guestEmail: d.g.email || undefined, phoneProof: code.proof, mpesaMessage: d.msg }); },
    onSuccess: (r) => { setDone(r); setErr(null); token.current = ""; safe.current = []; setD({ ...EMPTY, g: d.g }); void refetch(); window.scrollTo(0, 0); },
    onError: (e: Error) => { setErr(e.message); void refetch(); },
  });
  const leave = () => { if (d.seats.length) choose([]); safe.current = []; put({ showId: null, seats: [], kinds: {}, until: null }); setErr(null); };

  if (done) return <Done r={done} onAgain={() => setDone(null)} />;
  if (isLoading || !plan) return error ? <Card className="p-6 text-sm text-destructive">{(error as Error).message}</Card> : <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (!shows?.length) return <Card className="p-8 text-center text-sm text-muted-foreground" data-testid="text-no-shows">No shows are scheduled right now. Please check again soon.</Card>;

  if (!show) return (
    <div className="space-y-3" data-testid="list-public-shows">
      <h2 className="text-base font-semibold">Choose a show</h2>
      {shows.map((s) => (
        <Card key={s.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" data-testid={`card-show-${s.id}`}>
          <div className="space-y-1"><p className="font-semibold">{s.name}</p>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground"><span className="flex items-center gap-1"><CalendarDays className="h-4 w-4" />{niceDate(s.showDate)}</span><span className="flex items-center gap-1 tabular-nums"><Clock className="h-4 w-4" />{s.startTime}{s.endTime ? `–${s.endTime}` : ""}</span><span className="tabular-nums">{plan.areas.some((a) => a.extra) ? "From " : ""}{formatKES(s.ticketPrice)} a seat</span></p>
            {s.notes && <p className="text-sm text-muted-foreground">{s.notes}</p>}</div>
          <div className="flex items-center justify-between gap-3 sm:justify-end"><span className={`text-sm tabular-nums ${s.freeSeats ? "text-muted-foreground" : "text-destructive"}`}>{s.freeSeats ? `${s.freeSeats} seats left` : s.heldSeats.length ? "No free seat just now" : "Sold out"}</span>
            {info.movieEnabled && <Button disabled={!s.freeSeats} onClick={() => { safe.current = []; put({ showId: s.id, seats: [], kinds: {} }); setErr(null); window.scrollTo(0, 0); }} data-testid={`button-choose-show-${s.id}`}>Choose seats</Button>}</div>
        </Card>))}
    </div>
  );

  const busy = [...show.takenSeats, ...show.heldSeats], left = d.until ? Math.max(0, Math.round((d.until - now) / 1000)) : 0;
  const toggle = (k: string) => { if (d.seats.includes(k)) choose(d.seats.filter((x) => x !== k)); else if (d.seats.length < info.movieMaxSeats) choose([...d.seats, k]); else setErr(`You can book up to ${info.movieMaxSeats} seats online.`); };
  const best = () => { const seats = bestSeats(plan, busy, many); if (seats) choose(seats); else setErr(`No ${many} free seats side by side. Choose the seats yourself.`); };
  const ready = d.seats.length > 0 && d.g.name.trim().length >= 2 && d.g.phone.trim().length >= 9 && mpesaReady(d.msg, total) && !!info.mpesa.number;
  const Err = () => err ? <p className="flex items-start gap-1 text-sm text-destructive" role="alert" data-testid="text-booking-error"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{err}</p> : null;
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" className="-ml-2" onClick={leave} data-testid="button-back-to-shows"><ArrowLeft className="mr-1 h-4 w-4" />All shows</Button>
      <Card className="space-y-4 p-4">
        <div><p className="font-semibold">{show.name}</p><p className="text-sm tabular-nums text-muted-foreground">{niceDate(show.showDate)} · {show.startTime}{show.endTime ? `–${show.endTime}` : ""} · {formatKES(show.ticketPrice)} a seat</p></div>
        <div className="flex flex-wrap items-center gap-2"><label htmlFor="how-many" className="text-sm">How many?</label><select id="how-many" className={SELECT} value={many} onChange={(e) => setMany(Number(e.target.value))}>{Array.from({ length: info.movieMaxSeats }, (_, i) => <option key={i + 1}>{i + 1}</option>)}</select><Button variant="outline" onClick={best} data-testid="button-best-seats"><Sparkles className="mr-1 h-4 w-4" />Choose best seats for me</Button></div>
        <SeatPlan plan={plan} base={show.ticketPrice} taken={show.takenSeats} held={show.heldSeats} selected={d.seats} onToggle={toggle} />
        <p className="text-center text-sm" data-testid="text-seat-summary">{d.seats.length ? <>Seats {[...d.seats].sort().join(", ")}</> : `Tap up to ${info.movieMaxSeats} seats.`}</p>
        {d.seats.length === 0 && <Err />}
      </Card>
      {d.seats.length > 0 && <>
        <Card className={`flex flex-wrap items-center justify-between gap-3 p-4 text-sm ${left ? "" : "border-amber-500"}`} data-testid="box-hold">{left ? <><span>These seats are kept for you while you pay.</span><b className="text-lg tabular-nums">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</b></> : d.until ? <><span>The seats are no longer kept for you.</span><Button variant="outline" onClick={() => choose(d.seats)} data-testid="button-hold-again">Keep them again</Button></> : <span>Keeping your seats…</span>}</Card>
        {(plan.kinds.length > 1 || home.snacks.length > 0) && <Card className="space-y-4 p-4">
          {plan.kinds.length > 1 && <div className="space-y-2"><p className="text-sm font-medium">Ticket type</p>{[...d.seats].sort().map((k) => <div key={k} className="flex items-center justify-between gap-3 text-sm"><span className="font-medium">Seat {k}</span><select className={SELECT} aria-label={`Ticket type of seat ${k}`} value={kindOf(k)} onChange={(e) => put({ kinds: { ...d.kinds, [k]: e.target.value } })} data-testid={`kind-${k}`}>{plan.kinds.map((x) => <option key={x.name} value={x.name}>{x.name} · {formatKES(seatPrice(plan, show.ticketPrice, k, x.name))}</option>)}</select></div>)}</div>}
          {home.snacks.length > 0 && <div className="space-y-2"><p className="text-sm font-medium">Snacks and drinks (optional)</p>{home.snacks.map((s) => { const q = d.snacks[s.id] ?? 0, set = (v: number) => put({ snacks: { ...d.snacks, [s.id]: Math.min(20, Math.max(0, v)) } }); return <div key={s.id} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0">{s.name}<span className="block text-muted-foreground">{formatKES(s.price)}</span></span><span className="flex shrink-0 items-center gap-2"><Button size="icon" variant="outline" disabled={!q} aria-label={`Less ${s.name}`} onClick={() => set(q - 1)}><Minus className="h-4 w-4" /></Button><span className="w-5 text-center tabular-nums">{q}</span><Button size="icon" variant="outline" aria-label={`More ${s.name}`} onClick={() => set(q + 1)} data-testid={`button-snack-${s.id}`}><Plus className="h-4 w-4" /></Button></span></div>; })}</div>}
        </Card>}
        <Card className="space-y-4 p-4">
          <div className="flex items-center justify-between"><span className="font-medium">To pay</span><b className="text-lg tabular-nums" data-testid="text-movie-total">{formatKES(total)}</b></div>
          <GuestFields g={d.g} set={(k, v) => put({ g: { ...d.g, [k]: v } })} limit={limit} />
          {!limit && <PhoneCode c={code} phone={d.g.phone} />}
          {!limit && code.ok && <PayInstructions info={info} amount={total} />}{!limit && code.ok && <MpesaPaste value={d.msg} onChange={(msg) => put({ msg })} amountDue={total} mpesa={info.mpesa} />}
          <Err />
          <Button className="w-full" disabled={!ready || !code.ok || !!limit || submit.isPending} onClick={() => submit.mutate()} data-testid="button-submit-movie-booking">{submit.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit booking</Button>
        </Card>
      </>}
    </div>
  );
}
