import { WaitingChanges } from "@/components/waiting-changes";
import { PaymentSmsPaste } from "@/components/payment-sms-paste";
import { GuestHint } from "@/components/guest-hint";
import { SeatPlan } from "@/components/seat-plan";
import { QrCode } from "@/components/qr-code";
import { FormDialog, Pick, useSend } from "@/components/form-parts";
import { stamp } from "@/components/page-parts";
import { MOVIE_PAGE, printPoster, printTickets } from "@/lib/movie-print";
import { bestSeats, type MovieSetup, type MovieSetupHome, seatPrice } from "@shared/movies";
import { ConfirmAction } from "@/components/confirm-action";
import { RateNote } from "@/components/rate-note";
import { Req } from "@/components/required";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Pencil, Trash2, Clapperboard, Armchair, MessageCircle, Ticket, Undo2, Printer, QrCode as QrIcon, ArrowRightLeft, Sparkles, Ban, RotateCcw } from "lucide-react";
import { RecordPaymentButton, usePendingOnlinePayments } from "@/components/record-payment-button";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, may } from "@/hooks/use-auth";
import { formatKES, formatDate, todayISO, titleCase } from "@/lib/format";
import { buildWhatsAppLink, buildDocumentPdfUrl, fetchLatestDocumentPdfUrl } from "@/lib/whatsapp";
import { CreditNoteDialog } from "@/components/credit-note-dialog";
import { type MovieShow, type MovieSeatBooking } from "@shared/schema";
import { firstName } from "@shared/names";

// ---------- Shared helpers ----------

function seatKey(row: string, number: number) {
  return `${row}${number}`;
}

function showTimeLabel(show: MovieShow) {
  return `${formatDate(show.showDate)} · ${show.startTime}${show.endTime ? `–${show.endTime}` : ""}`;
}

const showStatusVariant: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  scheduled: "secondary",
  completed: "outline",
  cancelled: "destructive",
};

const bookingStatusVariant: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  booked: "secondary",
  cancelled: "destructive",
};

// ---------- Show management ----------

const showFormSchema = z.object({
  name: z.string().min(1, "Movie / event name is required"),
  showDate: z.string().min(1, "Show date is required"),
  startTime: z.string().min(1, "Start time is required"),
  endTime: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

function ShowFormDialog({ show, trigger }: { show?: MovieShow; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<z.input<typeof showFormSchema>, any, z.output<typeof showFormSchema>>({
    resolver: zodResolver(showFormSchema),
    defaultValues: show
      ? { name: show.name, showDate: show.showDate, startTime: show.startTime, endTime: show.endTime ?? "", notes: show.notes ?? "" }
      : { name: "", showDate: todayISO(), startTime: "18:00", endTime: "20:00", notes: "" },
  });

  const { data: plan } = useQuery<MovieSetupHome>({ queryKey: ["/api/movie-setup"], enabled: open });
  const { data: seats = [] } = useQuery<MovieSeatBooking[]>({ queryKey: ["/api/movie-seat-bookings"], enabled: open && !!show });
  const booked = show ? new Set(seats.filter((b) => b.showId === show.id && b.status !== "cancelled").map((b) => b.bookingRef)).size : 0;
  const v = form.watch(), tells = booked > 0 && show?.status === "scheduled" && (v.showDate !== show.showDate || v.startTime !== show.startTime);

  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof showFormSchema>) => {
      if (show) return apiRequest("PATCH", `/api/movie-shows/${show.id}`, values);
      return apiRequest("POST", "/api/movie-shows", values);
    },
    onSuccess: async (res) => {
      queryClient.invalidateQueries({ queryKey: ["/api/movie-shows"] });
      const told = (await res.json().catch(() => null))?.told ?? 0;
      toast({ title: show ? "Show updated" : "Show scheduled", description: told ? `${told} guest${told === 1 ? " was" : "s were"} texted about the change.` : undefined });
      setOpen(false);
      form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{show ? "Edit show" : "Schedule a movie / event"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem>
                <FormLabel>Movie / event name<Req /></FormLabel>
                <FormControl><Input placeholder="e.g. Friday Night Screening" {...field} data-testid="input-show-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="showDate" render={({ field }) => (
              <FormItem>
                <FormLabel>Show date<Req /></FormLabel>
                <FormControl><Input type="date" {...field} data-testid="input-show-date" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="startTime" render={({ field }) => (
                <FormItem>
                  <FormLabel>Start time<Req /></FormLabel>
                  <FormControl><Input type="time" {...field} data-testid="input-show-start" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="endTime" render={({ field }) => (
                <FormItem>
                  <FormLabel>End time (optional)</FormLabel>
                  <FormControl><Input type="time" {...field} value={field.value ?? ""} data-testid="input-show-end" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <div className="flex items-center justify-between rounded-md bg-muted p-3 text-sm"><span className="text-muted-foreground">Ticket price per seat</span><span className="font-semibold tabular-nums" data-testid="text-show-price">{formatKES(show?.ticketPrice ?? plan?.ticketPrice ?? 0)}</span></div>
            <RateNote className="!mt-1" />

            <FormField control={form.control} name="notes" render={({ field }) => (
              <FormItem>
                <FormLabel>Notes (optional)</FormLabel>
                <FormControl><Textarea {...field} value={field.value ?? ""} data-testid="input-show-notes" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            {tells && <p className="rounded-md border border-amber-500 p-3 text-sm" data-testid="text-show-change">{booked} booking{booked === 1 ? "" : "s"} for this show. The guests get an SMS about the change when you save.</p>}
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-show">
                {mutation.isPending ? "Saving..." : "Save show"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Seats ----------
const useSetup = () => useQuery<MovieSetupHome>({ queryKey: ["/api/movie-setup"] }).data;
type Kinds = Record<string, string>;
const priceOf = (plan: MovieSetup | undefined, show: MovieShow | undefined, seats: Set<string>, kinds: Kinds) => (plan && show ? Array.from(seats).reduce((a, k) => a + seatPrice(plan, show.ticketPrice, k, kinds[k] ?? plan.kinds[0]?.name), 0) : 0);

function SeatChooser({ show, bookings, plan, selected, onChange, kinds, onKinds }: { show: MovieShow | undefined; bookings: MovieSeatBooking[]; plan: MovieSetup | undefined; selected: Set<string>; onChange: (s: Set<string>) => void; kinds?: Kinds; onKinds?: (k: Kinds) => void }) {
  const { toast } = useToast(), [many, setMany] = useState("2");
  const { data: holds = [] } = useQuery<{ showId: number; seat: string }[]>({ queryKey: ["/api/movie-holds"], refetchInterval: 15_000 });
  if (!show) return <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">Select a show to view the seat map.</div>;
  if (!plan) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const taken = bookings.filter((b) => b.showId === show.id && b.status !== "cancelled").map((b) => seatKey(b.seatRow, b.seatNumber)), held = holds.filter((h) => h.showId === show.id && !taken.includes(h.seat)).map((h) => h.seat), seats = Array.from(selected).sort();
  const best = () => { const n = Number(many), got = n >= 1 && n <= 30 ? bestSeats(plan, [...taken, ...held], n) : null; if (got) onChange(new Set(got)); else toast({ title: "No free seats side by side", description: "Choose the seats on the map.", variant: "destructive" }); };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Label htmlFor={`many-${show.id}`}>How many?</Label><Input id={`many-${show.id}`} type="number" min={1} max={30} className="w-20" value={many} onChange={(e) => setMany(e.target.value)} /><Button type="button" variant="outline" onClick={best} data-testid="button-best-seats"><Sparkles className="mr-1 h-4 w-4" />Choose best seats</Button></div>
      <SeatPlan plan={plan} base={show.ticketPrice} taken={taken} held={held} selected={seats} onToggle={(k) => { const next = new Set(selected); if (!next.delete(k)) next.add(k); onChange(next); }} />
      {seats.length > 0 && <p className="text-center text-sm text-muted-foreground">Selected: {seats.join(", ")}</p>}
      {onKinds && plan.kinds.length > 1 && seats.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{seats.map((k) => <label key={k} className="flex items-center justify-between gap-3 text-sm"><span className="font-medium">Seat {k}</span><select className="h-9 min-w-0 rounded-md border border-input bg-background px-2" value={kinds?.[k] ?? plan.kinds[0].name} onChange={(e) => onKinds({ ...kinds, [k]: e.target.value })} data-testid={`kind-${k}`}>{plan.kinds.map((x) => <option key={x.name} value={x.name}>{x.name} · {formatKES(seatPrice(plan, show.ticketPrice, k, x.name))}</option>)}</select></label>)}</div>}
    </div>
  );
}

// ---------- The QR code guests scan to book ----------
function BookingQr({ width }: { width: 58 | 80 }) {
  const { toast } = useToast(), [open, setOpen] = useState(false), url = MOVIE_PAGE();
  return <Dialog open={open} onOpenChange={setOpen}><DialogTrigger asChild><Button variant="outline" data-testid="button-booking-qr"><QrIcon className="mr-1 h-4 w-4" />Booking QR code</Button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md"><DialogHeader><DialogTitle>Scan to book a movie seat</DialogTitle></DialogHeader>
      <div className="flex flex-col items-center gap-2"><QrCode text={url} size={240} /><p className="font-medium" data-testid="text-movie-address">{url.replace(/^https?:\/\//, "")}</p><p className="text-center text-sm text-muted-foreground">The guest chooses a show and seats, pays by M-Pesa, pastes the message and gets the ticket on the phone. No sign-in.</p></div>
      <div className="grid gap-2 sm:grid-cols-2"><Button onClick={() => printPoster(null)} data-testid="button-print-poster"><Printer className="mr-1 h-4 w-4" />Print A4 poster</Button><Button variant="outline" onClick={() => printPoster(width)}><Printer className="mr-1 h-4 w-4" />Print on receipt paper</Button><Button variant="outline" className="sm:col-span-2" onClick={() => navigator.clipboard.writeText(url).then(() => toast({ title: "Address copied" }), () => toast({ title: "Not copied", description: url, variant: "destructive" }))}>Copy the address</Button></div>
    </DialogContent></Dialog>;
}

// ---------- A booking of a cancelled show goes to another show ----------
function MoveDialog({ seats, from, shows, bookings, plan, onClose }: { seats: MovieSeatBooking[]; from: MovieShow; shows: MovieShow[]; bookings: MovieSeatBooking[]; plan: MovieSetup | undefined; onClose: () => void }) {
  const [to, setTo] = useState(""), [picked, setPicked] = useState(new Set<string>()), send = useSend(/^\/api\/movie/, onClose), open = shows.filter((s) => s.status === "scheduled" && s.id !== from.id && s.showDate >= todayISO()).sort((a, b) => (a.showDate + a.startTime).localeCompare(b.showDate + b.startTime));
  return <FormDialog wide title={`Move ${seats[0].guestName} to another show`} text={`${seats.length} seat${seats.length === 1 ? "" : "s"}. What was paid moves along, and the guest gets an SMS.`} onClose={onClose} busy={send.isPending} save="Move" ready={!!to && picked.size === seats.length} onSave={() => send.mutate({ method: "POST", url: "/api/movie-seat-bookings/move", body: { bookingRef: seats[0].bookingRef, showId: from.id, toShowId: Number(to), seats: Array.from(picked) }, ok: "Booking moved" })}>
    <Pick id="move-to" label="New show" need value={to} onChange={(v) => { setTo(v); setPicked(new Set()); }} none="No other show is scheduled" options={open.map((s) => ({ v: String(s.id), t: `${s.name}, ${showTimeLabel(s)}` }))} />
    {to && <SeatChooser show={open.find((s) => String(s.id) === to)} bookings={bookings} plan={plan} selected={picked} onChange={setPicked} />}{to && picked.size !== seats.length && <p className="text-sm text-muted-foreground">Choose {seats.length} seat{seats.length === 1 ? "" : "s"}.</p>}
  </FormDialog>;
}

// ---------- Booking flow (create) ----------

function BookSeatsPanel({ shows, bookings }: { shows: MovieShow[]; bookings: MovieSeatBooking[] }) {
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();
  const bookableShows = useMemo(
    () => [...shows].filter((s) => s.status !== "cancelled" && s.status !== "completed").sort((a, b) => (a.showDate + a.startTime).localeCompare(b.showDate + b.startTime)),
    [shows],
  );

  const [showFilter, setShowFilter] = useState("");
  const filteredShows = useMemo(() => {
    const q = showFilter.trim().toLowerCase();
    if (!q) return bookableShows;
    return bookableShows.filter((s) => s.name.toLowerCase().includes(q) || s.showDate.includes(q));
  }, [bookableShows, showFilter]);

  const [showId1, setShowId1] = useState<number | null>(null);
  const [seats1, setSeats1] = useState<Set<string>>(new Set());
  const [addSecond, setAddSecond] = useState(false);
  const [showId2, setShowId2] = useState<number | null>(null);
  const [seats2, setSeats2] = useState<Set<string>>(new Set());

  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<string>("");
  const [paymentReference, setPaymentReference] = useState<string>("");
  const [sms, setSms] = useState(""), [smsAmount, setSmsAmount] = useState<number | null>(null);
  const [lastConfirmation, setLastConfirmation] = useState<{ message: string; phone: string; tickets: { b: MovieSeatBooking; show: MovieShow }[] } | null>(null);
  const home = useSetup(), plan = home?.setup, [kinds1, setKinds1] = useState<Kinds>({}), [kinds2, setKinds2] = useState<Kinds>({});

  const show1 = bookableShows.find((s) => s.id === showId1);
  const show2 = bookableShows.find((s) => s.id === showId2);

  const seatCount1 = seats1.size;
  const seatCount2 = addSecond ? seats2.size : 0;
  const total = priceOf(plan, show1, seats1, kinds1) + (addSecond ? priceOf(plan, show2, seats2, kinds2) : 0);

  const resetForm = () => {
    setShowId1(null); setSeats1(new Set()); setAddSecond(false); setShowId2(null); setSeats2(new Set()); setKinds1({}); setKinds2({});
    setGuestName(""); setGuestPhone(""); setGuestEmail(""); setPaymentMethod(""); setPaymentReference(""); setSms(""); setSmsAmount(null);
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const legs = [
        { showId: showId1, seats: Array.from(seats1).map((k) => ({ row: k[0], number: Number(k.slice(1)), kind: kinds1[k] ?? null })) },
        ...(addSecond && showId2 ? [{ showId: showId2, seats: Array.from(seats2).map((k) => ({ row: k[0], number: Number(k.slice(1)), kind: kinds2[k] ?? null })) }] : []),
      ];
      const res = await apiRequest("POST", "/api/movie-seat-bookings", {
        guestName, guestPhone: guestPhone || null, guestEmail: guestEmail || null,
        amountPaid: total, paymentMethod: paymentMethod || null, paymentReference: (paymentMethod !== "cash" && paymentReference.trim()) || null, legs,
      });
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/movie-seat-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      toast({ title: "Booking confirmed", description: `Booking ref ${data.bookingRef}` });
      const doc = data?._document;
      if (doc?.status === "sent") toast({ title: "Invoice emailed", description: "Sent to the guest's email address." });
      else if (doc?.status === "failed") toast({ title: "Email not sent", description: doc.errorMessage ?? "Check your Settings.", variant: "destructive" });

      const sms = data?._sms;
      if (sms?.status === "sent") toast({ title: "SMS sent", description: "Confirmation texted to the guest's phone." });
      else if (sms?.status === "skipped" && sms.errorMessage) toast({ title: "SMS not sent", description: sms.errorMessage, variant: "destructive" });

      const seatList1 = Array.from(seats1).sort().join(", ");
      const seatList2 = Array.from(seats2).sort().join(", ");
      let message = `Hi ${firstName(guestName)}, this confirms your Movie Room booking at The Chekata.\n\n${show1?.name ?? ""} — ${show1 ? showTimeLabel(show1) : ""} — Seat(s): ${seatList1}`;
      if (addSecond && show2) {
        message += `\n${show2.name} — ${showTimeLabel(show2)} — Seat(s): ${seatList2}`;
      }
      message += `\n\nTotal: ${formatKES(total)}.`;
      if (paymentMethod || paymentReference) {
        message += ` Payment: ${[paymentMethod, paymentReference].filter(Boolean).join(" / ")}.`;
      }

      if (data.ticketUrl) message += `\n\nYour ticket: ${data.ticketUrl}`;
      message += "\n\nSee you there!";
      if (doc?.id && doc?.publicToken) {
        message += `\n\nView/download your invoice/receipt: ${buildDocumentPdfUrl(doc.id, doc.publicToken)}`;
      }
      setLastConfirmation({ message, phone: guestPhone, tickets: (data.bookings as MovieSeatBooking[]).flatMap((b) => { const show = shows.find((s) => s.id === b.showId); return show && b.ticketCode ? [{ b, show }] : []; }) });
      queryClient.invalidateQueries({ queryKey: ["/api/movie-holds"] });
      resetForm();
    },
    onError: (err: Error) => toast({ title: "Booking failed", description: err.message, variant: "destructive" }),
  });

  const short = paymentMethod === "mpesa" && smsAmount !== null && smsAmount + 0.5 < total;
  const canSubmit = (total <= 0 || (!!paymentMethod && (paymentMethod === "cash" || paymentReference.trim().length > 3) && !short)) && guestName.trim().length > 0 && seatCount1 > 0 && (!addSecond || seatCount2 > 0) && !mutation.isPending;

  return (
    <div className="space-y-6">
      <Card className="p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Ticket className="h-4 w-4 text-primary" />
          <h3 className="font-semibold">Show 1</h3>
        </div>
        <Input
          value={showFilter}
          onChange={(e) => setShowFilter(e.target.value)}
          placeholder="Filter shows by name or date (YYYY-MM-DD)"
          data-testid="input-filter-shows"
        />
        <Select onValueChange={(v) => { setShowId1(Number(v)); setSeats1(new Set()); }} value={showId1 ? String(showId1) : ""}>
          <SelectTrigger data-testid="select-booking-show-1"><SelectValue placeholder="Choose a movie / event" /></SelectTrigger>
          <SelectContent>
            {filteredShows.length === 0 ? (
              <div className="px-3 py-2 text-sm text-muted-foreground">No shows match this filter</div>
            ) : (
              filteredShows.map((s) => (
                <SelectItem key={s.id} value={String(s.id)}>{s.name} — {showTimeLabel(s)} ({formatKES(s.ticketPrice)}/seat)</SelectItem>
              ))
            )}
          </SelectContent>
        </Select>
        <SeatChooser show={show1} bookings={bookings} plan={plan} selected={seats1} onChange={setSeats1} kinds={kinds1} onKinds={setKinds1} />
      </Card>

      <div className="flex items-center justify-between rounded-md border p-3">
        <div>
          <p className="text-sm font-medium">Book a second, back-to-back show</p>
          <p className="text-xs text-muted-foreground">Pay for two events in one transaction and receipt.</p>
        </div>
        <Switch checked={addSecond} onCheckedChange={(v) => { setAddSecond(v); if (!v) { setShowId2(null); setSeats2(new Set()); } }} data-testid="switch-add-second-show" />
      </div>

      {addSecond && (
        <Card className="p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Ticket className="h-4 w-4 text-primary" />
            <h3 className="font-semibold">Show 2</h3>
          </div>
          <Select onValueChange={(v) => { setShowId2(Number(v)); setSeats2(new Set()); }} value={showId2 ? String(showId2) : ""}>
            <SelectTrigger data-testid="select-booking-show-2"><SelectValue placeholder="Choose a second movie / event" /></SelectTrigger>
            <SelectContent>
              {filteredShows.filter((s) => s.id !== showId1).length === 0 ? (
                <div className="px-3 py-2 text-sm text-muted-foreground">No shows match this filter</div>
              ) : (
                filteredShows.filter((s) => s.id !== showId1).map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>{s.name} — {showTimeLabel(s)} ({formatKES(s.ticketPrice)}/seat)</SelectItem>
                ))
              )}
            </SelectContent>
          </Select>
          <SeatChooser show={show2} bookings={bookings} plan={plan} selected={seats2} onChange={setSeats2} kinds={kinds2} onKinds={setKinds2} />
        </Card>
      )}

      <Card className="space-y-3 p-4">
        <h3 className="font-semibold">Guest details & payment</h3>
        <div className="grid grid-cols-2 items-start gap-3 lg:grid-cols-4">
          <div className="col-span-2">
            <PaymentSmsPaste compact value={sms} testId="movie-sms" onChange={(v) => { setSms(v); if (!v.trim()) setSmsAmount(null); }} onRead={(d) => {
              setPaymentMethod("mpesa"); setSmsAmount(d.amount); if (d.code) setPaymentReference(d.code);
              if (d.payerPhone && !guestPhone) setGuestPhone(d.payerPhone.replace(/^254/, "0"));
              if (d.payerName && !guestName) setGuestName(d.payerName.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()));
            }} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="movie-method">Paid by{total > 0 && <Req />}</Label>
            <Select onValueChange={setPaymentMethod} value={paymentMethod}>
              <SelectTrigger id="movie-method" data-testid="select-booking-payment-method"><SelectValue placeholder="Choose" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="cash">Cash</SelectItem>
                <SelectItem value="mpesa">M-Pesa</SelectItem>
                <SelectItem value="card">Card</SelectItem>
                <SelectItem value="bank_transfer">Bank transfer</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="movie-ref">Payment reference{!!paymentMethod && paymentMethod !== "cash" && total > 0 && <Req />}</Label>
            <Input id="movie-ref" disabled={paymentMethod === "cash"} value={paymentMethod === "cash" ? "" : paymentReference} onChange={(e) => setPaymentReference(e.target.value.toUpperCase())} data-testid="input-booking-payment-reference" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="movie-phone">Phone</Label>
            <Input id="movie-phone" inputMode="tel" value={guestPhone} onChange={(e) => setGuestPhone(e.target.value)} placeholder="07XXXXXXXX" data-testid="input-guest-phone" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="movie-name">Guest name<Req /></Label>
            <Input id="movie-name" value={guestName} onChange={(e) => setGuestName(e.target.value)} data-testid="input-guest-name" />
          </div>
          <div className="col-span-2 space-y-1">
            <Label htmlFor="movie-email">Email for the invoice</Label>
            <Input id="movie-email" type="email" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} data-testid="input-guest-email" />
          </div>
        </div>
        <GuestHint phone={guestPhone} name={guestName} email={guestEmail} onFill={(v) => { if (v.name !== undefined) setGuestName(v.name); if (v.email !== undefined) setGuestEmail(v.email); }} />
        {short && <p className="text-sm text-destructive" data-testid="text-sms-short">The message is for {formatKES(smsAmount!)}, and {formatKES(total)} is due.</p>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>To pay <b className="tabular-nums" data-testid="text-booking-total">{formatKES(total)}</b></p>
          <Button disabled={!canSubmit} onClick={() => mutation.mutate()} data-testid="button-confirm-booking">{mutation.isPending ? "Booking…" : "Confirm booking"}</Button>
        </div>
      </Card>

      {lastConfirmation && (
        <Card className="p-4 flex items-center justify-between gap-4 flex-wrap">
          <div>
            <p className="text-sm font-medium">Booking confirmed</p>
            <p className="text-xs text-muted-foreground">{lastConfirmation.tickets.length ? "The ticket link went by SMS if a phone number was given. You can also send it by WhatsApp or print it." : "The ticket link goes to the guest once the booking is paid in full."}</p>
          </div>
          <div className="flex flex-wrap gap-2">{lastConfirmation.tickets.length > 0 && <Button variant="outline" onClick={() => printTickets(lastConfirmation.tickets, plan?.ticketWidth ?? 80, currentUser?.environment === "test", home?.reviewCodes)} data-testid="button-print-tickets"><Printer className="mr-1.5 h-4 w-4" />Print ticket{lastConfirmation.tickets.length === 1 ? "" : "s"}</Button>}
          <Button
            variant="outline"
            disabled={!buildWhatsAppLink(lastConfirmation.phone, "x")}
            onClick={() => { const link = buildWhatsAppLink(lastConfirmation.phone, lastConfirmation.message, currentUser?.environment); if (link) window.open(link, "_blank"); }}
            data-testid="button-send-whatsapp-movie-booking"
          >
            <MessageCircle className="h-4 w-4 mr-1.5" /> WhatsApp confirmation
          </Button></div>
        </Card>
      )}
    </div>
  );
}

// ---------- Edit / cancel an existing seat booking ----------

const editBookingSchema = z.object({
  guestName: z.string().min(1, "Guest name is required"),
  guestPhone: z.string().optional().nullable(),
  guestEmail: z.string().optional().nullable().refine((v) => !v || /\S+@\S+\.\S+/.test(v), { message: "Enter a valid email" }),
  amountPaid: z.coerce.number().nonnegative(),
  paymentMethod: z.string().optional().nullable(),
  paymentReference: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

function EditBookingDialog({ booking, show, trigger }: { booking: MovieSeatBooking; show?: MovieShow; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();
  const form = useForm<z.input<typeof editBookingSchema>, any, z.output<typeof editBookingSchema>>({
    resolver: zodResolver(editBookingSchema),
    defaultValues: {
      guestName: booking.guestName, guestPhone: booking.guestPhone ?? "", guestEmail: booking.guestEmail ?? "",
      amountPaid: booking.amountPaid, paymentMethod: booking.paymentMethod ?? "", paymentReference: booking.paymentReference ?? "",
      notes: booking.notes ?? "",
    },
  });

  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof editBookingSchema>) => {
      const res = await apiRequest("PATCH", `/api/movie-seat-bookings/${booking.id}`, values);
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/movie-seat-bookings"] });
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      toast({ title: "Booking updated" });
      const doc = data?._document;
      if (doc?.status === "sent") toast({ title: "Receipt emailed" });
      setOpen(false);
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit booking — Seat {booking.seatRow}{booking.seatNumber}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground -mt-2">{show?.name ?? "Movie Room"} · {show ? showTimeLabel(show) : ""}</p>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField control={form.control} name="guestName" render={({ field }) => (
              <FormItem><FormLabel>Guest name<Req /></FormLabel><FormControl><Input {...field} data-testid="input-edit-guest-name" /></FormControl><FormMessage /></FormItem>
            )} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="guestPhone" render={({ field }) => (
                <FormItem><FormLabel>Phone</FormLabel><FormControl><Input {...field} value={field.value ?? ""} data-testid="input-edit-guest-phone" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="amountPaid" render={({ field }) => (
                <FormItem><FormLabel>Amount paid (KES)</FormLabel><FormControl><Input type="number" {...field} value={field.value as any} data-testid="input-edit-amount-paid" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="paymentMethod" render={({ field }) => (
                <FormItem>
                  <FormLabel>Payment method</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value ?? ""}>
                    <FormControl><SelectTrigger data-testid="select-edit-payment-method"><SelectValue placeholder="Select method" /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value="cash">Cash</SelectItem>
                      <SelectItem value="mpesa">M-Pesa</SelectItem>
                      <SelectItem value="card">Card</SelectItem>
                      <SelectItem value="bank_transfer">Bank transfer</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="paymentReference" render={({ field }) => (
                <FormItem><FormLabel>Payment reference</FormLabel><FormControl><Input placeholder="M-Pesa code, slip #, etc." {...field} value={field.value ?? ""} data-testid="input-edit-payment-reference" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <FormField control={form.control} name="guestEmail" render={({ field }) => (
              <FormItem><FormLabel>Email</FormLabel><FormControl><Input type="email" {...field} value={field.value ?? ""} data-testid="input-edit-guest-email" /></FormControl><FormMessage /></FormItem>
            )} />
            {booking.notes && <FormField control={form.control} name="notes" render={({ field }) => (
              <FormItem><FormLabel>Notes</FormLabel><FormControl><Textarea {...field} value={field.value ?? ""} data-testid="input-edit-booking-notes" /></FormControl><FormMessage /></FormItem>
            )} />}
            <DialogFooter className="gap-2 sm:justify-between">
              <Button
                type="button"
                variant="outline"
                disabled={!buildWhatsAppLink(form.watch("guestPhone"), "x")}
                onClick={async () => {
                  const pm = form.watch("paymentMethod");
                  const pr = form.watch("paymentReference");
                  const paid = form.watch("amountPaid");
                  const paymentDetail = (pm || pr) ? ` Payment: ${[pm, pr].filter(Boolean).join(" / ")}.` : "";
                  let message = `Hi ${firstName(form.watch("guestName") || booking.guestName)}, payment received for your Movie Room booking at The Chekata \u2014 Seat ${booking.seatRow}${booking.seatNumber}. Paid KES ${Number(paid || 0).toLocaleString()}.${paymentDetail} Enjoy the show!`;
                  const pdfUrl = await fetchLatestDocumentPdfUrl("movie", booking.id);
                  if (pdfUrl) message += `\n\nView/download your invoice/receipt: ${pdfUrl}`;
                  const link = buildWhatsAppLink(form.watch("guestPhone"), message, currentUser?.environment);
                  if (link) window.open(link, "_blank");
                }}
                data-testid="button-send-whatsapp-edit-booking"
              >
                <MessageCircle className="h-4 w-4 mr-1.5" /> WhatsApp
              </Button>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-edit-booking">
                {mutation.isPending ? "Saving..." : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Main page ----------

export default function MovieRoom() {
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();
  const canEdit = may(currentUser, "EVT010");

  const { data: shows = [], isLoading: showsLoading } = useQuery<MovieShow[]>({ queryKey: ["/api/movie-shows"] });
  const { data: bookings = [], isLoading: bookingsLoading } = useQuery<MovieSeatBooking[]>({ queryKey: ["/api/movie-seat-bookings"] });

  const home = useSetup(), plan = home?.setup, [moving, setMoving] = useState<{ seats: MovieSeatBooking[]; from: MovieShow } | null>(null);
  const showById = useMemo(() => new Map(shows.map((s) => [s.id, s])), [shows]);

  const deleteShow = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/movie-shows/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/movie-shows"] }); toast({ title: "Show removed" }); },
    onError: (err: Error) => toast({ title: "Couldn't remove show", description: err.message, variant: "destructive" }),
  });
  const deleteBooking = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/movie-seat-bookings/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/movie-seat-bookings"] }); toast({ title: "Booking cancelled" }); },
    onError: (err: Error) => toast({ title: "Couldn't cancel booking", description: err.message, variant: "destructive" }),
  });

  const activeBookings = bookings.filter((b) => b.status !== "cancelled");
  const revenue = activeBookings.reduce((s, b) => s + b.amountPaid, 0);
  const upcomingShows = shows.filter((s) => s.status === "scheduled").length;
  // Tab: honour ?tab=… (used by the All bookings / Today links), otherwise open
  // on "Book Seats" when a show is scheduled and on "Bookings" when none is.
  const [tabChoice, setTabChoice] = useState<string | null>(() => new URLSearchParams(window.location.search).get("tab"));
  useEffect(() => {
    if (window.location.search) history.replaceState(history.state, "", window.location.pathname + window.location.hash);
  }, []);
  const activeTab = tabChoice ?? (showsLoading || upcomingShows > 0 ? "book" : "bookings");
  const sortedBookings = [...bookings].sort((a, b) => b.createdAt - a.createdAt);
  const sortedShows = [...shows].sort((a, b) => (b.showDate + b.startTime).localeCompare(a.showDate + a.startTime));

  // Bookings tab filter: narrow the list down to one specific show (its name +
  // date/time uniquely identifies it), so front desk can quickly find every
  // seat booked for a single showing instead of scrolling the full history.
  const [bookingsShowFilter, setBookingsShowFilter] = useState<string>("all");
  const showsForFilter = useMemo(
    () => [...shows].sort((a, b) => (b.showDate + b.startTime).localeCompare(a.showDate + a.startTime)),
    [shows]
  );
  const filteredBookings = bookingsShowFilter === "all"
    ? sortedBookings
    : sortedBookings.filter((b) => String(b.showId) === bookingsShowFilter);
  // One "Record payment" button per transaction (bookingRef): on the first visible, non-cancelled
  // seat of a group that still has a balance.
  const groupDue = new Map<string, number>();
  for (const b of bookings) if (b.status !== "cancelled") groupDue.set(b.bookingRef, (groupDue.get(b.bookingRef) ?? 0) + Math.max(0, b.ticketPrice - b.amountPaid));
  const payRowId = new Map<string, number>();
  const pendingOnline = usePendingOnlinePayments(canEdit);
  for (const b of filteredBookings) if (b.status !== "cancelled" && ((groupDue.get(b.bookingRef) ?? 0) > 0.5 || pendingOnline.has(b.bookingRef)) && !payRowId.has(b.bookingRef)) payRowId.set(b.bookingRef, b.id);

  // Invoices/credit notes are issued once per multi-seat group (bookingRef), tracked on the
  // lowest-id "primary" seat — mirrors the grouping logic in the credit-note backend route.
  const bookingGroups = useMemo(() => {
    const map = new Map<string, MovieSeatBooking[]>();
    for (const b of bookings) {
      const arr = map.get(b.bookingRef) ?? [];
      arr.push(b);
      map.set(b.bookingRef, arr);
    }
    Array.from(map.values()).forEach((arr) => arr.sort((a, b) => a.id - b.id));
    return map;
  }, [bookings]);

  return (
  <div className="p-4 sm:p-6 space-y-6 w-full">
      <PageHeader title="Movie Room (Seat Booking)" description="Seats for movie nights and events" action={<BookingQr width={plan?.ticketWidth ?? 80} />} />

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard label="Scheduled shows" value={String(upcomingShows)} icon={Clapperboard} testId="stat-upcoming-shows" />
        <StatCard label="Seats booked" value={String(activeBookings.length)} icon={Armchair} testId="stat-seats-booked" />
        <StatCard label="Movie room revenue" value={formatKES(revenue)} icon={Ticket} accent="success" testId="stat-movie-revenue" />
      </div>

      <Tabs value={activeTab} onValueChange={setTabChoice}>
        <TabsList>
          <TabsTrigger value="book" data-testid="tab-book-seats">Book Seats</TabsTrigger>
          <TabsTrigger value="bookings" data-testid="tab-bookings">Bookings</TabsTrigger>
          <TabsTrigger value="shows" data-testid="tab-shows">Shows</TabsTrigger>
        </TabsList>

        <TabsContent value="book" className="mt-4">
          {showsLoading ? (
            <div className="p-6 text-sm text-muted-foreground">Loading shows\u2026</div>
          ) : shows.filter((s) => s.status !== "cancelled").length === 0 ? (
            <Card className="p-8 text-center text-sm text-muted-foreground">No shows scheduled yet. Add one in the Shows tab first.</Card>
          ) : (
            <BookSeatsPanel shows={shows} bookings={bookings} />
          )}
        </TabsContent>

        <TabsContent value="bookings" className="mt-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 border-b border-card-border">
              <h2 className="text-lg font-semibold">Seat bookings</h2>
              <Select value={bookingsShowFilter} onValueChange={setBookingsShowFilter}>
                <SelectTrigger className="w-full sm:w-72" data-testid="select-bookings-show-filter">
                  <SelectValue placeholder="Filter by show" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All shows</SelectItem>
                  {showsForFilter.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>{s.name} — {showTimeLabel(s)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {bookingsLoading ? (
              <div className="p-6 text-sm text-muted-foreground">Loading bookings\u2026</div>
            ) : sortedBookings.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No seat bookings yet.</div>
            ) : filteredBookings.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No bookings match the selected show.</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Guest</TableHead>
                      <TableHead>Show</TableHead>
                      <TableHead>Date & time</TableHead>
                      <TableHead>Seat</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredBookings.map((b) => {
                      const show = showById.get(b.showId);
                      const group = bookingGroups.get(b.bookingRef) ?? [b];
                      const primary = group[0] ?? b;
                      const isPrimary = primary.id === b.id;
                      const groupTotal = group.reduce((sum, x) => sum + x.ticketPrice, 0);
                      const live = group.filter((x) => x.status !== "cancelled"), paidUp = live.reduce((a, x) => a + x.ticketPrice - x.amountPaid - (x.creditedAmount ?? 0), 0) <= 0.5;
                      const groupRemaining = groupTotal - (primary.creditedAmount ?? 0);
                      return (
                        <TableRow key={b.id} data-testid={`row-movie-booking-${b.id}`}>
                          <TableCell className="font-medium">{b.guestName}</TableCell>
                          <TableCell>{show?.name ?? "—"}</TableCell>
                          <TableCell>{show ? showTimeLabel(show) : "—"}</TableCell>
                          <TableCell><Badge variant="outline">{b.seatRow}{b.seatNumber}</Badge>{b.ticketType && <span className="mt-1 block text-xs text-muted-foreground">{b.ticketType}</span>}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatKES(b.ticketPrice)}</TableCell>
                          <TableCell className="text-right tabular-nums">{formatKES(b.amountPaid)}</TableCell>
                          <TableCell><Badge variant={bookingStatusVariant[b.status] ?? "secondary"}>{titleCase(b.status)}</Badge>{b.admittedAt && <span className="mt-1 block text-xs text-muted-foreground">Let in {stamp(Number(b.admittedAt))} by {b.admittedBy}</span>}</TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              {canEdit && b.status !== "cancelled" && payRowId.get(b.bookingRef) === b.id && (
                                <RecordPaymentButton endpoint={`/api/movie-seat-bookings/${b.id}/record-payment`} due={groupDue.get(b.bookingRef) ?? 0}
                                  guestName={b.guestName} testId={`movie-${b.id}`} invalidate={[["/api/movie-seat-bookings"]]} pending={pendingOnline.get(b.bookingRef)} compact
                                  summary={`${show?.name ?? "Movie Room"} · Seats ${group.filter((x) => x.status !== "cancelled").map((x) => `${x.seatRow}${x.seatNumber}`).join(", ")}`} />
                              )}
                              {live[0]?.id === b.id && paidUp && show && show.status !== "cancelled" && b.ticketCode && (
                                <Button size="icon" variant="ghost" title="Print tickets" aria-label="Print tickets" onClick={() => printTickets(live.flatMap((x) => { const s = showById.get(x.showId); return s && s.status !== "cancelled" ? [{ b: x, show: s }] : []; }), plan?.ticketWidth ?? 80, currentUser?.environment === "test", home?.reviewCodes)} data-testid={`button-print-ticket-${b.id}`}><Printer className="h-4 w-4" /></Button>
                              )}
                              {canEdit && show?.status === "cancelled" && live.find((x) => x.showId === b.showId)?.id === b.id && (
                                <Button size="icon" variant="ghost" title="Move to another show" aria-label="Move to another show" onClick={() => setMoving({ seats: live.filter((x) => x.showId === b.showId), from: show })} data-testid={`button-move-booking-${b.id}`}><ArrowRightLeft className="h-4 w-4" /></Button>
                              )}
                              {canEdit && (
                                <>
                                  {b.status !== "cancelled" ? <ConfirmAction title="Cancel seat" text={`Seat ${b.seatRow}${b.seatNumber} of ${b.guestName} is free for someone else. Money paid stays on record until you issue a credit note.`} icon={Ban} url={`/api/movie-seat-bookings/${b.id}`} body={{ status: "cancelled" }} ok="Seat cancelled" refresh={/^\/api\/movie/} testId={`button-cancel-seat-${b.id}`} />
                                    : show?.status === "scheduled" && <ConfirmAction title="Bring the seat back" text={`${b.guestName} gets seat ${b.seatRow}${b.seatNumber} again if it is still free.`} icon={RotateCcw} url={`/api/movie-seat-bookings/${b.id}`} body={{ status: "booked" }} ok="Seat is back" refresh={/^\/api\/movie/} testId={`button-restore-seat-${b.id}`} />}
                                  <EditBookingDialog booking={b} show={show} trigger={
                                    <Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-movie-booking-${b.id}`}><Pencil className="h-4 w-4" /></Button>
                                  } />
                                  <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                      <Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-movie-booking-${b.id}`}><Trash2 className="h-4 w-4" /></Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                      <AlertDialogHeader>
                                        <AlertDialogTitle>Delete this booking?</AlertDialogTitle>
                                        <AlertDialogDescription>This permanently removes {b.guestName}'s booking for seat {b.seatRow}{b.seatNumber} and frees it up.</AlertDialogDescription>
                                      </AlertDialogHeader>
                                      <AlertDialogFooter>
                                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                                        <AlertDialogAction onClick={() => deleteBooking.mutate(b.id)}>Delete</AlertDialogAction>
                                      </AlertDialogFooter>
                                    </AlertDialogContent>
                                  </AlertDialog>
                                </>
                              )}
                              {isPrimary && groupRemaining > 0 && (
                                <CreditNoteDialog
                                  endpoint={`/api/movie-seat-bookings/${primary.id}/credit-note`}
                                  invalidateKeys={[["/api/movie-seat-bookings"], ["/api/documents"]]}
                                  maxAmount={groupRemaining} paid={group.reduce((sum, x) => sum + x.amountPaid, 0)}
                                  recipientName={primary.guestName}
                                  recipientPhone={primary.guestPhone}
                                  trigger={
                                    <Button size="icon" variant="ghost" title="Issue credit note" data-testid={`button-credit-note-${b.id}`}><Undo2 className="h-4 w-4" /></Button>
                                  }
                                />
                              )}
                              {!canEdit && !(isPrimary && groupRemaining > 0) && (
                                <span className="text-xs text-muted-foreground">No edit rights</span>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="shows" className="mt-4">
          <WaitingChanges type="price_change" target="movie" className="mb-4" />
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-card-border">
              <h2 className="text-lg font-semibold">Shows</h2>
              <ShowFormDialog trigger={<Button size="sm" data-testid="button-new-show"><Plus className="h-4 w-4 mr-1" /> Schedule show</Button>} />
            </div>
            {showsLoading ? (
              <div className="p-6 text-sm text-muted-foreground">Loading shows\u2026</div>
            ) : sortedShows.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No shows yet. Schedule the first one.</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Time</TableHead>
                      <TableHead className="text-right">Ticket price</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sortedShows.map((s) => (
                      <TableRow key={s.id} data-testid={`row-show-${s.id}`}>
                        <TableCell className="font-medium">{s.name}</TableCell>
                        <TableCell>{formatDate(s.showDate)}</TableCell>
                        <TableCell>{s.startTime}{s.endTime ? `–${s.endTime}` : ""}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatKES(s.ticketPrice)}</TableCell>
                        <TableCell><Badge variant={showStatusVariant[s.status] ?? "secondary"}>{titleCase(s.status)}</Badge></TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {s.status === "completed" && !currentUser?.isAdmin ? null : (
                              <ShowFormDialog show={s} trigger={
                                <Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-show-${s.id}`}><Pencil className="h-4 w-4" /></Button>
                              } />
                            )}
                            {s.status === "scheduled" && <ConfirmAction title="Cancel show" text={`Guests with a seat for ${s.name} get an SMS. Then move them to another show or give the money back.`} icon={Ban} url={`/api/movie-shows/${s.id}`} body={{ status: "cancelled" }} ok="Show cancelled" refresh={/^\/api\/movie/} testId={`button-cancel-show-${s.id}`} />}
                            {s.status === "cancelled" && s.showDate >= todayISO() && <ConfirmAction title="Bring the show back" text={`Guests with a seat for ${s.name} get an SMS that it is on again.`} icon={RotateCcw} url={`/api/movie-shows/${s.id}`} body={{ status: "scheduled" }} ok="Show is on again" refresh={/^\/api\/movie/} testId={`button-restore-show-${s.id}`} />}
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-show-${s.id}`}><Trash2 className="h-4 w-4" /></Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogHeader>
                                  <AlertDialogTitle>Remove {s.name}?</AlertDialogTitle>
                                  <AlertDialogDescription>Shows with active seat bookings can't be removed — cancel those bookings first.</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                                  <AlertDialogAction onClick={() => deleteShow.mutate(s.id)}>Remove</AlertDialogAction>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>
      {moving && <MoveDialog {...moving} shows={shows} bookings={bookings} plan={plan} onClose={() => setMoving(null)} />}
    </div>
  );
}
