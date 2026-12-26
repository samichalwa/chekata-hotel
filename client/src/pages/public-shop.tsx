// Hotel Shop for customers, no login: https://hms.thechekata.com/store and the order page linked in the SMS.
import { Req } from "@/components/required";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, BedDouble, Check, FileText, Loader2, Minus, Package, Plus, Printer, Search, ShoppingCart, Store, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import chekataLogo from "@/assets/chekata-logo.jpg";
import { kes, readFile, when } from "@/lib/shop";
import { type Info, MpesaPaste, PayInstructions, mpesaReady, publicApi } from "@/components/public-booking-parts";
import { SHOP_FILE_MAX, SHOP_FILE_TYPES, stageLabel, type ShopStage } from "@shared/shop";

type Item = { id: number; kind: "goods" | "service"; name: string; category: string; price: number; unit: string; description: string | null; imageUrl: string | null; needsFile: boolean; available: number | null };
type ShopInfo = { open: boolean; note: string; hours: string; allowRoomCharge: boolean; allowPayOnCollection: boolean; deliveryFee: number; hotelName: string; hotelPhone: string | null; mpesa: Info["mpesa"]; products: Item[] };
type Tracked = { orderNo: string; stage: ShopStage; stageLabel: string; fulfilment: "pickup" | "delivery"; roomName: string | null; customerName: string; createdAt: number; subtotal: number; deliveryFee: number; total: number; payStatus: string; payChoice: string | null; cancelReason: string | null; lines: { name: string; quantity: number; unit: string; amount: number }[]; files: { name: string }[]; receipt: string | null };
type Sent = { token: string; name: string };
const useShop = () => useQuery<ShopInfo>({ queryKey: ["public-shop"], queryFn: () => publicApi("GET", "/api/public/shop"), refetchInterval: 60_000 });
const r2 = (n: number) => Math.round(n * 100) / 100;

function Shell({ name, children }: { name?: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card"><div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3"><img src={chekataLogo} alt="" className="h-10 w-10 rounded-md object-cover" /><div className="leading-tight"><p className="font-semibold">{name ?? "The Chekata"}</p><p className="text-xs text-muted-foreground">Hotel Shop</p></div></div></header>
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-5 pb-28">{children}</main>
    </div>
  );
}
const Spin = () => <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
const Err = ({ text }: { text: string | null }) => text ? <p role="alert" className="flex items-start gap-1.5 text-sm text-destructive" data-testid="text-shop-error"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{text}</p> : null;

export default function PublicShopPage() {
  const { data: shop, isLoading, error, refetch } = useShop();
  const [cart, setCart] = useState<Record<number, number>>({});
  const [step, setStep] = useState<"browse" | "checkout">("browse");
  const [q, setQ] = useState(""), [cat, setCat] = useState("");
  const [guest, setGuest] = useState<{ firstName: string; room: string } | null>(null);
  const [visitor, setVisitor] = useState(false);
  const [room, setRoom] = useState(""), [last, setLast] = useState("");
  const [name, setName] = useState(""), [phone, setPhone] = useState(""), [note, setNote] = useState("");
  const [how, setHow] = useState<"pickup" | "delivery">("pickup");
  const [pay, setPay] = useState<"mpesa" | "room" | "collect" | "">("");
  const [msg, setMsg] = useState(""), [files, setFiles] = useState<Sent[]>([]), [err, setErr] = useState<string | null>(null);
  useEffect(() => { window.scrollTo(0, 0); }, [step]);

  const items = shop?.products ?? [], cats = Array.from(new Set(items.map((p) => p.category)));
  const lines = useMemo(() => items.filter((p) => cart[p.id] > 0).map((p) => ({ p, quantity: cart[p.id], amount: r2(cart[p.id] * p.price) })), [items, cart]);
  const subtotal = r2(lines.reduce((a, l) => a + l.amount, 0)), fee = how === "delivery" ? shop?.deliveryFee ?? 0 : 0, total = r2(subtotal + fee);
  const over = lines.find((l) => l.p.available != null && l.quantity > l.p.available), wantsFile = lines.some((l) => l.p.needsFile), hasPrint = wantsFile || lines.some((l) => l.p.kind === "service");
  const words = q.trim().toLowerCase(), shown = items.filter((p) => words ? `${p.name} ${p.category} ${p.description ?? ""}`.toLowerCase().includes(words) : !cat || p.category === cat);
  const setQty = (p: Item, n: number) => setCart((c) => ({ ...c, [p.id]: Math.max(0, Math.min(p.available ?? 9999, Math.floor(n) || 0)) }));

  const check = useMutation({
    mutationFn: () => publicApi<{ firstName: string; room: string }>("POST", "/api/public/shop/guest", { room, lastName: last }),
    onSuccess: (g) => { setGuest(g); setErr(null); setHow("delivery"); setPay(shop?.allowRoomCharge ? "room" : "mpesa"); }, onError: (e: Error) => setErr(e.message),
  });
  const [code, setCode] = useState("");
  const askCode = useMutation({ mutationFn: () => publicApi<{ phoneEnd: string }>("POST", "/api/public/shop/room-code", { room, lastName: last }), onSuccess: () => { setCode(""); setErr(null); }, onError: (e: Error) => setErr(e.message) });
  const upload = useMutation({
    mutationFn: async (list: File[]) => { for (const f of list) {
      if (!SHOP_FILE_TYPES[f.name.split(".").pop()?.toLowerCase() ?? ""]) throw new Error("Send a PDF, Word, Excel, PowerPoint, JPG or PNG file.");
      if (f.size > SHOP_FILE_MAX) throw new Error(`${f.name} is over 10 MB.`);
      const s = await publicApi<Sent>("POST", "/api/public/shop/files", { filename: f.name, dataBase64: await readFile(f) });
      setFiles((x) => [...x, s]);
    } }, onMutate: () => setErr(null), onError: (e: Error) => setErr(e.message),
  });
  const place = useMutation({
    mutationFn: () => publicApi<{ token: string }>("POST", "/api/public/shop/orders", { lines: lines.map((l) => ({ productId: l.p.id, quantity: l.quantity })), guestPhone: phone, guestName: name, guest: guest ? { room, lastName: last } : null, fulfilment: how, payment: pay, mpesaMessage: pay === "mpesa" ? msg : undefined, roomCode: pay === "room" ? code : undefined, files: hasPrint ? files.map((f) => f.token) : [], note }),
    onSuccess: (r) => { window.location.hash = `/shop-order/${r.token}`; }, onError: (e: Error) => { setErr(e.message); refetch(); },
  });

  if (isLoading) return <Shell><Spin /></Shell>;
  if (error || !shop) return <Shell><Card className="p-6 text-sm text-destructive">{(error as Error)?.message ?? "The shop is unavailable right now."}</Card></Shell>;
  if (!shop.open) return <Shell name={shop.hotelName}><Card className="space-y-2 p-8 text-center" data-testid="text-shop-closed"><Store className="mx-auto h-8 w-8 text-muted-foreground" /><p className="font-semibold">Online ordering is closed right now</p><p className="text-sm text-muted-foreground">Please visit the shop at the hotel{shop.hotelPhone ? ` or call ${shop.hotelPhone}` : ""}.{shop.hours ? ` Open ${shop.hours}.` : ""}</p></Card></Shell>;

  const stepper = (p: Item, n: number) => (
    <div className="flex items-center gap-1"><Button size="icon" variant="outline" aria-label={`One less ${p.name}`} onClick={() => setQty(p, n - 1)}><Minus className="h-4 w-4" /></Button><Input type="number" inputMode="numeric" min={0} aria-label={`Quantity of ${p.name}`} value={n || ""} onChange={(e) => setQty(p, Number(e.target.value))} className="h-9 w-14 px-1 text-center" data-testid={`input-shop-qty-${p.id}`} /><Button size="icon" variant="outline" aria-label={`One more ${p.name}`} disabled={p.available != null && n >= p.available} onClick={() => setQty(p, n + 1)}><Plus className="h-4 w-4" /></Button></div>
  );

  if (step === "browse" || !lines.length) return (
    <Shell name={shop.hotelName}>
      {(shop.note || shop.hours) && <p className="rounded-md border border-border bg-card p-3 text-sm text-muted-foreground">{[shop.note, shop.hours && `Open ${shop.hours}.`].filter(Boolean).join(" ")}</p>}
      <div className="relative"><Search className="absolute left-3 top-3 h-5 w-5 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the shop" aria-label="Search the shop" className="h-11 pl-10 text-base" data-testid="input-store-search" /></div>
      {!words && cats.length > 1 && <div className="flex flex-wrap gap-2">{["", ...cats].map((c) => <Button key={c || "all"} size="sm" variant={cat === c ? "default" : "outline"} aria-pressed={cat === c} onClick={() => setCat(c)}>{c || "All"}</Button>)}</div>}
      {!shown.length && <p className="py-10 text-center text-sm text-muted-foreground">{items.length ? "Nothing matches." : "Nothing is on sale online yet."}</p>}
      <div className="space-y-2">{shown.map((p) => { const n = cart[p.id] ?? 0, out = p.available === 0, Icon = p.kind === "service" ? Printer : Package; return (
        <Card key={p.id} className="flex items-center gap-3 p-3" data-testid={`card-store-${p.id}`}>
          {p.imageUrl ? <img src={p.imageUrl} alt="" loading="lazy" className="h-16 w-16 shrink-0 rounded-md object-cover" /> : <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-muted"><Icon className="h-6 w-6 text-muted-foreground" /></div>}
          <div className="min-w-0 flex-1"><p className="font-medium leading-snug">{p.name}</p>{p.description && <p className="line-clamp-2 text-xs text-muted-foreground">{p.description}</p>}
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2"><p className="text-sm"><span className="font-semibold">{kes(p.price)}</span> <span className="text-muted-foreground">/ {p.unit}</span></p>
              {out ? <span className="text-sm text-destructive">Out of stock</span> : n ? stepper(p, n) : <Button size="sm" onClick={() => setQty(p, 1)} data-testid={`button-store-add-${p.id}`}><Plus className="mr-1 h-4 w-4" />Add</Button>}</div></div>
        </Card>); })}</div>
      {lines.length > 0 && <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card p-3"><div className="mx-auto max-w-2xl"><Button size="lg" className="w-full justify-between" onClick={() => { setErr(null); setStep("checkout"); }} data-testid="button-store-checkout"><span className="flex items-center gap-2"><ShoppingCart className="h-4 w-4" />Continue ({lines.length})</span><span className="tabular-nums">{kes(subtotal)}</span></Button></div></div>}
    </Shell>
  );

  const known = !!guest || visitor, phoneOk = /^(?:\+?254|0)?[17]\d{8}$/.test(phone.replace(/[\s-]/g, ""));
  const missing = over ? `Only ${over.p.available} ${over.p.name} left.` : wantsFile && !files.length ? "Add the file to print." : !known ? "Tell us if you are staying with us." : !guest && name.trim().length < 2 ? "Enter your name." : !phoneOk ? "Enter your phone number." : !pay ? "Choose how to pay." : pay === "mpesa" && !mpesaReady(msg, total) ? "Pay, then paste the M-Pesa message." : pay === "room" && !/^\d{6}$/.test(code) ? (askCode.data ? "Enter the code we sent you." : "Get a code to charge your room.") : null;
  const choice = <T extends string>(value: T, now: string, set: (v: T) => void, title: string, sub: string) => <button key={value} type="button" aria-pressed={now === value} onClick={() => set(value)} className={`flex min-h-14 w-full items-center gap-3 rounded-md border p-3 text-left ${now === value ? "border-primary bg-primary/5" : "border-border bg-card"}`} data-testid={`choice-${value}`}><span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${now === value ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground"}`}>{now === value && <Check className="h-3.5 w-3.5" />}</span><span><span className="block text-sm font-medium">{title}</span><span className="block text-xs text-muted-foreground">{sub}</span></span></button>;
  return (
    <Shell name={shop.hotelName}>
      <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setStep("browse")}><ArrowLeft className="mr-1 h-4 w-4" />Back to the shop</Button>
      <Card className="divide-y divide-border p-4">{lines.map((l) => <div key={l.p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"><div className="min-w-0 flex-1"><p className="text-sm font-medium">{l.p.name}</p><p className="text-xs text-muted-foreground">{kes(l.amount)}</p></div>{stepper(l.p, l.quantity)}</div>)}</Card>
      {hasPrint && <Card className="space-y-3 p-4"><div><h2 className="font-semibold">Files to print{wantsFile ? "" : " (optional)"}</h2><p className="text-sm text-muted-foreground">PDF, Word, Excel, PowerPoint or photo, up to 10 MB each. Set the quantity to the number of pages; we correct it if the count differs.</p></div>
        {files.map((f) => <div key={f.token} className="flex items-center gap-2 text-sm"><FileText className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 truncate">{f.name}</span><Button size="icon" variant="ghost" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((y) => y.token !== f.token))}><X className="h-4 w-4" /></Button></div>)}
        {files.length < 10 && <Button variant="outline" asChild><label className="cursor-pointer">{upload.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}{upload.isPending ? "Sending…" : "Add a file"}<input type="file" multiple className="sr-only" disabled={upload.isPending} accept={Object.keys(SHOP_FILE_TYPES).map((x) => `.${x}`).join(",")} onChange={(e) => { const l = Array.from(e.target.files ?? []).slice(0, 10 - files.length); if (l.length) upload.mutate(l); e.target.value = ""; }} data-testid="input-print-file" /></label></Button>}</Card>}
      <Card className="space-y-3 p-4"><h2 className="font-semibold">Your details</h2>
        {guest ? <div className="flex items-center justify-between gap-2 text-sm" data-testid="text-verified-guest"><span className="flex items-center gap-2"><BedDouble className="h-4 w-4 shrink-0" />{guest.firstName}, {guest.room}</span><Button size="sm" variant="ghost" onClick={() => { setGuest(null); setHow("pickup"); setPay(""); setCode(""); askCode.reset(); }}>Change</Button></div>
          : visitor ? <div className="space-y-1.5"><Label htmlFor="v-name">Name<Req /></Label><Input id="v-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} data-testid="input-store-name" /><button type="button" className="py-1 text-sm underline underline-offset-2" onClick={() => setVisitor(false)}>I'm staying at the hotel</button></div>
          : <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); check.mutate(); }}><div className="grid gap-3 sm:grid-cols-2"><div className="space-y-1.5"><Label htmlFor="g-room">Room or booking number<Req /></Label><Input id="g-room" value={room} onChange={(e) => setRoom(e.target.value)} data-testid="input-store-room" /></div><div className="space-y-1.5"><Label htmlFor="g-last">Last name on the booking<Req /></Label><Input id="g-last" autoComplete="family-name" value={last} onChange={(e) => setLast(e.target.value)} data-testid="input-store-last" /></div></div><div className="flex flex-wrap gap-2"><Button type="submit" disabled={!room.trim() || last.trim().length < 2 || check.isPending} data-testid="button-store-verify">I'm staying here</Button><Button type="button" variant="outline" onClick={() => { setVisitor(true); setErr(null); }} data-testid="button-store-visitor">I'm a visitor</Button></div></form>}
        {known && <div className="space-y-1.5"><Label htmlFor="s-phone">Phone number<Req /></Label><Input id="s-phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} data-testid="input-store-phone" /></div>}</Card>
      {known && <>
        {guest && <div className="grid gap-2 sm:grid-cols-2">{choice("delivery", how, setHow, `Deliver to ${guest.room}`, shop.deliveryFee ? `${kes(shop.deliveryFee)} fee` : "Free")}{choice("pickup", how, setHow, "I'll collect it", "At the shop counter")}</div>}
        <Card className="space-y-3 p-4"><h2 className="font-semibold">How will you pay?</h2>
          {guest && shop.allowRoomCharge && choice("room", pay, setPay, "Charge to my room", "Pay with your room bill")}
          {pay === "room" && <div className="space-y-2 rounded-md border border-border p-3">{askCode.data
            ? <><Label htmlFor="s-code">Code sent to the phone on your booking, ending {askCode.data.phoneEnd}</Label><Input id="s-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="max-w-40 text-base tracking-widest" data-testid="input-room-code" /></>
            : <p className="text-sm text-muted-foreground">We send a code to the phone number on your booking, so only you can charge your room.</p>}
            <Button type="button" size="sm" variant={askCode.data ? "outline" : "default"} disabled={askCode.isPending} onClick={() => askCode.mutate()} data-testid="button-room-code">{askCode.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{askCode.data ? "Send a new code" : "Send code"}</Button></div>}{choice("mpesa", pay, setPay, "M-Pesa now", "We check it, then prepare your order")}{shop.allowPayOnCollection && choice("collect", pay, setPay, how === "delivery" ? "Pay on delivery" : "Pay at the counter", "Cash, M-Pesa or card")}
          {pay === "mpesa" && <><PayInstructions info={shop as unknown as Info} amount={total} /><MpesaPaste value={msg} onChange={setMsg} amountDue={total} mpesa={shop.mpesa} /></>}</Card>
        <div className="space-y-1.5"><Label htmlFor="s-notes">Note to the shop (optional)</Label><Textarea id="s-notes" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={hasPrint ? "e.g. both sides, 2 copies, stapled" : ""} data-testid="input-store-note" /></div>
      </>}
      <Err text={err} />
      <div className="space-y-2">{fee > 0 && <div className="flex justify-between text-sm"><span>Room delivery</span><span>{kes(fee)}</span></div>}<div className="flex justify-between font-semibold"><span>Total</span><span className="tabular-nums" data-testid="text-store-total">{kes(total)}</span></div>
        <Button size="lg" className="w-full" disabled={!!missing || place.isPending || upload.isPending} onClick={() => { setErr(null); place.mutate(); }} data-testid="button-place-order">{place.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Place order</Button>{missing && <p className="text-center text-sm text-muted-foreground">{missing}</p>}</div>
    </Shell>
  );
}

const STEPS: ShopStage[] = ["new", "preparing", "ready", "completed"];
export function PublicShopOrder({ token }: { token: string }) {
  const { data: shop } = useShop();
  const { data: o, isLoading, error, refetch } = useQuery<Tracked>({ queryKey: ["public-shop-order", token], queryFn: () => publicApi("GET", `/api/public/shop/orders/${token}`), refetchInterval: (q) => (["completed", "cancelled"].includes(q.state.data?.stage ?? "") ? false : 10_000) });
  const [msg, setMsg] = useState(""), [paying, setPaying] = useState(false);
  const send = useMutation({ mutationFn: () => publicApi("POST", `/api/public/shop/orders/${token}/pay`, { mpesaMessage: msg }), onSuccess: () => { setMsg(""); setPaying(false); refetch(); }, onError: () => refetch() });
  if (isLoading) return <Shell><Spin /></Shell>;
  if (!o) return <Shell><Card className="p-6 text-sm text-destructive">{(error as Error)?.message ?? "Order not found"}</Card></Shell>;
  const at = STEPS.indexOf(o.stage), open = o.stage !== "cancelled" && o.stage !== "completed";
  const payText = ({ paid: "Paid", room: "Charged to your room", checking: "We are checking your M-Pesa payment", voided: "This sale was cancelled" } as Record<string, string>)[o.payStatus] ?? (o.stage === "cancelled" ? "Not paid" : o.payChoice === "room" ? "Will be charged to your room" : o.payChoice === "collect" ? (o.fulfilment === "delivery" ? "Pay on delivery" : "Pay at the counter") : "Not paid yet");
  return (
    <Shell name={shop?.hotelName}>
      <Card className="space-y-4 p-4"><div><p className="text-sm text-muted-foreground">{o.orderNo} · {when(o.createdAt)}</p><h1 className="text-xl font-semibold" data-testid="text-order-stage">{o.stageLabel}</h1>{o.roomName && <p className="text-sm">Delivery to {o.roomName}</p>}</div>
        {o.stage === "cancelled" ? o.cancelReason && <p className="text-sm">Reason: {o.cancelReason}</p> : <ol className="grid grid-cols-4 gap-1.5">{STEPS.map((s, i) => <li key={s} className="space-y-1.5" aria-current={i === at ? "step" : undefined}><div className={`h-1.5 rounded-full ${i <= at ? "bg-primary" : "bg-muted"}`} /><p className={`text-xs ${i === at ? "font-semibold" : "text-muted-foreground"}`}>{stageLabel(s, o.fulfilment)}</p></li>)}</ol>}</Card>
      <Card className="space-y-1.5 p-4 text-sm">{o.lines.map((l, i) => <div key={i} className="flex justify-between gap-2"><span>{l.quantity} × {l.name}</span><span className="tabular-nums">{kes(l.amount)}</span></div>)}{o.deliveryFee > 0 && <div className="flex justify-between"><span>Room delivery</span><span>{kes(o.deliveryFee)}</span></div>}<div className="flex justify-between border-t border-border pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{kes(o.total)}</span></div>
        <p className="pt-1 font-medium" data-testid="text-order-pay">{payText}</p>{o.files.length > 0 && <p className="break-words text-muted-foreground">Files: {o.files.map((f) => f.name).join(", ")}</p>}</Card>
      {o.receipt && <Button variant="outline" className="w-full" asChild><a href={o.receipt} target="_blank" rel="noreferrer" data-testid="link-order-receipt"><FileText className="mr-1.5 h-4 w-4" />{o.payStatus === "room" ? "Invoice" : "Receipt"} (PDF)</a></Button>}
      {open && o.payStatus === "unpaid" && o.payChoice !== "room" && shop && (o.payChoice === "mpesa" || paying ? <Card className="space-y-3 p-4"><PayInstructions info={shop as unknown as Info} amount={o.total} /><MpesaPaste value={msg} onChange={setMsg} amountDue={o.total} mpesa={shop.mpesa} /><Err text={send.isError ? (send.error as Error).message : null} /><Button className="w-full" disabled={!mpesaReady(msg, o.total) || send.isPending} onClick={() => send.mutate()} data-testid="button-order-send-payment">Send payment</Button></Card> : <Button variant="outline" className="w-full" onClick={() => setPaying(true)} data-testid="button-order-pay-now">Pay now by M-Pesa</Button>)}
      <p className="text-center text-sm text-muted-foreground">{open ? "This page updates by itself. " : ""}{shop?.hotelPhone ? `Questions? Call ${shop.hotelPhone}.` : ""}</p>
      <Button variant="ghost" className="w-full" asChild><a href="#/store">Back to the shop</a></Button>
    </Shell>
  );
}
