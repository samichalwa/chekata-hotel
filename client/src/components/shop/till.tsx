import { Req } from "@/components/required";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Minus, Plus, ScanBarcode, ShoppingCart, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { errText, kes, plural, refreshShop, send, type TillSetup } from "@/lib/shop";
import type { ShopOrder, ShopProduct } from "@shared/shop";
import { PaymentDialog, ReceiptButtons, type Payment } from "./payment";

type Cart = { productId: number; quantity: number }[];
const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function Till() {
  const { toast } = useToast();
  const { data: catalog = [], isLoading } = useQuery<ShopProduct[]>({ queryKey: ["/api/shop/catalog"], refetchInterval: 60_000 });
  const { data: setup } = useQuery<TillSetup>({ queryKey: ["/api/shop/till-setup"] });
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [cart, setCart] = useState<Cart>([]);
  const [pages, setPages] = useState<ShopProduct | null>(null);
  const [count, setCount] = useState("1");
  const [paying, setPaying] = useState<string | null>(null); // the key that stops one sale being saved twice
  const [done, setDone] = useState<(ShopOrder & { warning: string | null }) | null>(null);
  const scan = useRef<HTMLInputElement>(null);
  const cartBox = useRef<HTMLDivElement>(null);

  const items = useMemo(() => catalog.filter((p) => p.active), [catalog]);
  const byId = useMemo(() => new Map(items.map((p) => [p.id, p])), [items]);
  const quick = items.filter((p) => p.quick), cats = Array.from(new Set(items.map((p) => p.category)));
  const words = q.trim().toLowerCase();
  const shown = items.filter((p) => (words ? [p.name, p.sku, p.barcode, ...p.otherCodes].some((x) => x?.toLowerCase().includes(words)) : cat ? p.category === cat : !p.quick));
  const lines = cart.flatMap((l) => { const p = byId.get(l.productId); return p ? [{ ...l, p, amount: r2(l.quantity * p.price) }] : []; });
  const total = r2(lines.reduce((a, l) => a + l.amount, 0));
  const over = lines.filter((l) => l.p.available != null && l.quantity > l.p.available);

  const setQty = (id: number, quantity: number) => setCart((c) => quantity > 0 ? c.map((l) => (l.productId === id ? { ...l, quantity } : l)) : c.filter((l) => l.productId !== id));
  const add = (p: ShopProduct, n = 1) => {
    const have = cart.find((l) => l.productId === p.id)?.quantity ?? 0;
    if (p.available != null && have + n > p.available) return toast({ title: p.available ? `Only ${p.available} ${p.name} in stock` : `${p.name} is out of stock`, variant: "destructive" });
    setCart((c) => c.some((l) => l.productId === p.id) ? c.map((l) => (l.productId === p.id ? { ...l, quantity: r2(l.quantity + n) } : l)) : [...c, { productId: p.id, quantity: n }]);
  };
  const tap = (p: ShopProduct) => { if (p.kind === "service") { setCount("1"); setPages(p); } else add(p); };
  // A scanner types the code and presses Enter.
  const enter = () => {
    if (!words) return;
    const hit = items.find((p) => p.barcode?.toLowerCase() === words || p.sku?.toLowerCase() === words || p.otherCodes.some((c) => c.toLowerCase() === words)) ?? (shown.length === 1 ? shown[0] : null);
    if (!hit) return shown.length ? undefined : void (toast({ title: `Nothing matches "${q.trim()}"`, variant: "destructive" }), setQ(""));
    tap(hit); setQ("");
  };
  const sell = useMutation({
    mutationFn: (p: Payment): Promise<ShopOrder & { warning: string | null }> => send("POST", "/api/shop/sales", { ...p, lines: lines.map((l) => ({ productId: l.productId, quantity: l.quantity })), expectedTotal: total, clientKey: paying }),
    onSuccess: (o) => { setPaying(null); setCart([]); setDone(o); refreshShop(); },
    onError: (e) => { refreshShop(); toast({ title: "Sale not saved", description: errText(e), variant: "destructive" }); },
  });
  const next = () => { setDone(null); setTimeout(() => scan.current?.focus(), 50); };
  const addPages = () => { const n = Number(count); if (pages && Number.isInteger(n) && n > 0) { add(pages, n); setPages(null); scan.current?.focus(); } };

  return (
    <div className="grid gap-4 pb-20 lg:grid-cols-[minmax(0,1fr)_22rem] lg:pb-0">
      <div className="min-w-0 space-y-4">
        {setup && !setup.ready && <p className="flex items-start gap-2 rounded-md border border-border bg-card p-3 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />Goods can't be sold until the shop's store is chosen in Shop setup. Services can be sold now.</p>}
        <div className="relative"><ScanBarcode className="absolute left-3 top-3 h-5 w-5 text-muted-foreground" />
          <Input ref={scan} autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); enter(); } }} placeholder="Scan a barcode, or type a name or SKU" aria-label="Scan or search" className="h-11 pl-10 text-base" data-testid="input-shop-scan" /></div>
        {!words && quick.length > 0 && (
          <section className="space-y-2"><h2 className="text-sm font-semibold">Quick services</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              {quick.map((p) => <Button key={p.id} variant="secondary" className="h-16 flex-col items-start justify-center gap-0.5 whitespace-normal px-3 text-left" onClick={() => tap(p)} data-testid={`tile-quick-${p.id}`}><span className="line-clamp-1 font-semibold">{p.name}</span><span className="text-xs font-normal text-muted-foreground">{kes(p.price)} / {p.unit}</span></Button>)}
            </div></section>
        )}
        <section className="space-y-2"><h2 className="sr-only">Items</h2>
          {!words && cats.length > 1 && <div className="flex flex-wrap gap-2">{["", ...cats].map((c) => <Button key={c || "all"} size="sm" variant={cat === c ? "default" : "outline"} aria-pressed={cat === c} onClick={() => setCat(c)}>{c || "All"}</Button>)}</div>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {shown.map((p) => {
              const out = p.available != null && p.available <= 0;
              return (
                <button key={p.id} type="button" onClick={() => tap(p)} disabled={out} className="flex min-h-20 flex-col justify-between rounded-md border border-border bg-card p-3 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60" data-testid={`tile-item-${p.id}`}>
                  <span className="line-clamp-2 text-sm font-medium">{p.name}</span>
                  <span className="mt-1 flex w-full flex-wrap items-baseline justify-between gap-x-2"><span className="text-sm font-semibold tabular-nums">{kes(p.price)}</span><span className={`text-xs ${out ? "text-destructive" : "text-muted-foreground"}`}>{p.available == null ? p.unit : out ? "Out of stock" : `${p.available} left`}</span></span>
                </button>
              );
            })}
          </div>
          {!shown.length && !isLoading && <p className="py-10 text-center text-sm text-muted-foreground">{items.length ? "Nothing matches." : "No items yet. Add them in Items & services."}</p>}
        </section>
      </div>

      <div ref={cartBox} className="scroll-mt-4 lg:sticky lg:top-0 lg:self-start"><Card className="flex flex-col p-4 lg:max-h-[calc(100vh-9rem)]">
        <div className="flex items-center justify-between"><h2 className="font-semibold">Cart</h2>{lines.length > 0 && <Button size="sm" variant="ghost" onClick={() => setCart([])} data-testid="button-clear-cart">Clear</Button>}</div>
        <div className="min-h-24 flex-1 divide-y divide-border overflow-y-auto">
          {!lines.length && <p className="py-8 text-center text-sm text-muted-foreground">Scan or tap an item to start.</p>}
          {lines.map((l) => (
            <div key={l.productId} className="space-y-1.5 py-2.5" data-testid={`cart-line-${l.productId}`}>
              <div className="flex items-start justify-between gap-2 text-sm"><span className="font-medium">{l.p.name}</span><span className="shrink-0 font-semibold tabular-nums">{kes(l.amount)}</span></div>
              <div className="flex items-center gap-1.5">
                <Button size="icon" variant="outline" aria-label={`One less ${l.p.name}`} onClick={() => setQty(l.productId, r2(l.quantity - 1))}><Minus className="h-4 w-4" /></Button>
                <Input type="number" inputMode="numeric" min={1} aria-label={`Quantity of ${l.p.name}`} value={l.quantity} onChange={(e) => { const n = Number(e.target.value); if (n > 0) setQty(l.productId, n); }} className="h-9 w-16 text-center" data-testid={`input-qty-${l.productId}`} />
                <Button size="icon" variant="outline" aria-label={`One more ${l.p.name}`} onClick={() => add(l.p)}><Plus className="h-4 w-4" /></Button>
                <span className="flex-1 truncate text-xs text-muted-foreground">{l.p.unit} × {kes(l.p.price)}</span>
                <Button size="icon" variant="ghost" aria-label={`Remove ${l.p.name}`} onClick={() => setQty(l.productId, 0)}><Trash2 className="h-4 w-4" /></Button>
              </div>
              {l.p.available != null && l.quantity > l.p.available && <p className="text-xs text-destructive">Only {l.p.available} in stock.</p>}
            </div>
          ))}
        </div>
        <div className="space-y-3 border-t border-border pt-3">
          <div className="flex items-baseline justify-between"><span className="text-sm text-muted-foreground">Total</span><span className="text-xl font-semibold tabular-nums" data-testid="text-cart-total">{kes(total)}</span></div>
          <Button size="lg" className="w-full" disabled={!lines.length || over.length > 0} onClick={() => setPaying(newKey())} data-testid="button-take-payment">Take payment</Button>
        </div>
      </Card></div>

      {lines.length > 0 && <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card p-3 lg:hidden"><Button size="lg" className="w-full justify-between" onClick={() => cartBox.current?.scrollIntoView({ behavior: "smooth" })} data-testid="button-view-cart"><span className="flex items-center gap-2"><ShoppingCart className="h-4 w-4" />View cart ({lines.length})</span><span className="tabular-nums">{kes(total)}</span></Button></div>}

      <Dialog open={!!pages} onOpenChange={(o) => !o && setPages(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>{pages?.name}</DialogTitle><DialogDescription>{pages && `${kes(pages.price)} per ${pages.unit}`}</DialogDescription></DialogHeader>
          <div className="space-y-2"><Label htmlFor="pages">How many ({pages?.unit})?<Req /></Label><Input id="pages" type="number" inputMode="numeric" min={1} autoFocus value={count} onFocus={(e) => e.target.select()} onChange={(e) => setCount(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addPages(); } }} className="h-12 text-lg" data-testid="input-pages" />
            <div className="grid grid-cols-6 gap-1.5">{[1, 2, 5, 10, 20, 50].map((n) => <Button key={n} type="button" variant="secondary" className="px-0" onClick={() => setCount(String(n))}>{n}</Button>)}</div></div>
          <DialogFooter><Button size="lg" className="w-full" onClick={addPages} disabled={!(Number(count) > 0)} data-testid="button-add-pages">Add {pages && kes((Number(count) || 0) * pages.price)}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      {paying && <PaymentDialog total={total} allowRoom={!!setup?.allowRoomCharge} busy={sell.isPending} onPay={(p) => sell.mutate(p)} onClose={() => setPaying(null)} />}

      <Dialog open={!!done} onOpenChange={(o) => !o && next()}>
        <DialogContent className="max-w-md">
          {done && <>
            <DialogHeader><DialogTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-primary" />{done.payMethod === "room" ? "Charged to room" : "Sale complete"}</DialogTitle><DialogDescription>{done.orderNo} · {plural(done.lines.length, "item")} · {kes(done.total)}{done.roomName ? ` · ${done.roomName}` : ""}</DialogDescription></DialogHeader>
            {done.tendered != null && done.tendered > done.total && <p className="text-lg font-semibold" data-testid="text-done-change">Change to give: {kes(done.tendered - done.total)}</p>}
            {done.warning && <p className="text-sm text-destructive">{done.warning}</p>}
            <ReceiptButtons o={done} setup={setup} />
            <DialogFooter><Button variant="secondary" size="lg" className="w-full" onClick={next} data-testid="button-next-sale">Next sale</Button></DialogFooter>
          </>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
