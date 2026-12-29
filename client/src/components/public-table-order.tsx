// Ordering from the table QR: the guest picks dishes, sends them and follows the answer.
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, Minus, Plus, XCircle } from "lucide-react";
import { ChoiceDialog } from "@/components/menu-builder";
import { envUrl } from "@/components/public-frame";
import { publicApi } from "@/components/public-booking-parts";
import { Field } from "@/components/form-parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatKES } from "@/lib/format";
import type { MenuDish } from "@shared/schema";
import type { GuestOrderState } from "@shared/daily";

type Line = { dish: MenuDish; choices: { groupId: number; optionIds: number[] }[]; notes: string; quantity: number };
const id = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const price = (l: Line) => l.dish.price + l.dish.groups.flatMap((g) => g.options.filter((o) => l.choices.find((c) => c.groupId === g.id)?.optionIds.includes(o.id))).reduce((a, o) => a + o.extraPrice, 0);
const picks = (l: Line) => [...l.dish.groups.flatMap((g) => g.options.filter((o) => l.choices.find((c) => c.groupId === g.id)?.optionIds.includes(o.id)).map((o) => o.name)), l.notes].filter(Boolean).join(", ");

function Sent({ token, onBill }: { token: string; onBill: (t: string) => void }) {
  const { data: o } = useQuery<GuestOrderState>({ queryKey: ["public-table-order", token], queryFn: () => publicApi("GET", envUrl(`/api/public/table-orders/${token}`)), refetchInterval: (q) => (["waiting", "taking", undefined].includes(q.state.data?.status) ? 5_000 : false) });
  if (!o) return null;
  const Icon = o.status === "accepted" ? CheckCircle2 : o.status === "waiting" || o.status === "taking" ? Clock : XCircle;
  return <Card className="space-y-2 p-4" data-testid="card-order-state"><p className="flex items-center gap-2 font-semibold"><Icon className="h-5 w-5 shrink-0" />{o.status === "accepted" ? "Your order is accepted" : o.status === "refused" ? "Your order was not accepted" : o.status === "missed" ? "Nobody answered this order. Please ask our staff." : "Your order is sent. Our staff will confirm it."}</p>{o.reason && <p className="text-sm text-destructive">{o.reason}</p>}<p className="text-sm text-muted-foreground">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")} · {formatKES(o.total)}</p>{o.billToken && <Button size="sm" variant="outline" onClick={() => onBill(o.billToken!)}>See and pay my bill</Button>}</Card>;
}

export function TableOrdering({ token, onBill }: { token: string; onBill: (t: string) => void }) {
  const KEY = `chekata.tableorder.${token}`, { data } = useQuery<{ enabled: boolean; table: string; dishes: MenuDish[] }>({ queryKey: ["public-table-menu", token], queryFn: () => publicApi("GET", envUrl(`/api/public/table-menu/${token}`)) });
  const [sent, setSent] = useState<string[]>(() => { try { const x = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return Date.now() - x.at < 6 * 3600e3 ? x.tokens : []; } catch { return []; } }), [open, setOpen] = useState(false), [cart, setCart] = useState<Line[]>([]), [ask, setAsk] = useState<MenuDish | null>(null), [name, setName] = useState(localStorage.getItem("chekata.guestname") ?? ""), [find, setFind] = useState(""), [round, setRound] = useState(id);
  useEffect(() => { if (sent.length) localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), tokens: sent })); }, [sent, KEY]);
  const send = useMutation({ mutationFn: () => publicApi<{ token: string }>("POST", envUrl("/api/public/table-orders"), { table: token, guestName: name, roundId: round, items: cart.map((l) => ({ menuItemId: l.dish.id, quantity: l.quantity, choices: l.choices, notes: l.notes })) }), onSuccess: (r) => { localStorage.setItem("chekata.guestname", name); setSent((s) => [r.token, ...s.filter((x) => x !== r.token)].slice(0, 5)); setCart([]); setOpen(false); setRound(id()); window.scrollTo(0, 0); } });
  const add = (dish: MenuDish, choices: Line["choices"] = [], notes = "") => setCart((c) => { const k = c.findIndex((l) => l.dish.id === dish.id && l.notes === notes && JSON.stringify(l.choices) === JSON.stringify(choices)); return k < 0 ? [...c, { dish, choices, notes, quantity: 1 }] : c.map((l, i) => (i === k ? { ...l, quantity: Math.min(20, l.quantity + 1) } : l)); });
  const step = (i: number, by: number) => setCart((c) => c.flatMap((l, k) => (k !== i ? [l] : l.quantity + by > 0 ? [{ ...l, quantity: Math.min(20, l.quantity + by) }] : [])));
  if (!data) return null;
  const list = data.dishes.filter((d) => `${d.name} ${d.section ?? ""}`.toLowerCase().includes(find.trim().toLowerCase())), groups = Array.from(new Set(list.map((d) => d.section || (d.category === "drink" ? "Drinks" : "Food")))), total = cart.reduce((a, l) => a + price(l) * l.quantity, 0), count = cart.reduce((a, l) => a + l.quantity, 0);
  return <>
    {sent.map((t) => <Sent key={t} token={t} onBill={onBill} />)}
    {data.enabled && !open && <Button className="h-12 w-full text-base" onClick={() => setOpen(true)} data-testid="button-order-from-menu">{sent.length ? "Order more" : "Order from the menu"}</Button>}
    {data.enabled && open && <Card className="space-y-4 p-4"><div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Menu</h2><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Close</Button></div>
      <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search the menu" aria-label="Search the menu" />
      {groups.map((g) => <div key={g}><h3 className="mb-1 text-sm font-semibold text-muted-foreground">{g}</h3><div className="divide-y divide-border">{list.filter((d) => (d.section || (d.category === "drink" ? "Drinks" : "Food")) === g).map((d) => <div key={d.id} className="flex items-center justify-between gap-3 py-2"><div className="min-w-0"><p className="font-medium">{d.name}</p><p className="text-sm tabular-nums text-muted-foreground">{formatKES(d.price)}</p></div><Button size="sm" variant="outline" onClick={() => (d.groups.length ? setAsk(d) : add(d))} aria-label={`Add ${d.name}`} data-testid={`button-add-dish-${d.id}`}><Plus className="mr-1 h-4 w-4" />Add</Button></div>)}</div></div>)}{!list.length && <p className="text-sm text-muted-foreground">Nothing matches.</p>}
    </Card>}
    {data.enabled && open && count > 0 && <Card className="sticky bottom-3 max-h-[60dvh] space-y-3 overflow-y-auto border-primary p-4 shadow-lg" data-testid="card-cart">
      {cart.map((l, i) => <div key={i} className="flex items-center justify-between gap-3 text-sm"><div className="min-w-0"><p className="font-medium">{l.dish.name}</p>{picks(l) && <p className="text-muted-foreground">{picks(l)}</p>}</div><div className="flex shrink-0 items-center gap-2"><Button size="icon" variant="outline" aria-label={`Less ${l.dish.name}`} onClick={() => step(i, -1)}><Minus className="h-4 w-4" /></Button><b className="w-5 text-center tabular-nums">{l.quantity}</b><Button size="icon" variant="outline" aria-label={`More ${l.dish.name}`} onClick={() => step(i, 1)}><Plus className="h-4 w-4" /></Button></div></div>)}
      <Field id="guest-name" label="Your first name" need value={name} onChange={setName} />{send.error && <p className="text-sm text-destructive">{(send.error as Error).message}</p>}
      <Button className="w-full" disabled={name.trim().length < 2 || send.isPending} onClick={() => send.mutate()} data-testid="button-send-table-order">{send.isPending ? "Sending…" : `Send order · ${formatKES(total)}`}</Button><p className="text-center text-xs text-muted-foreground">Pay after you are served.</p></Card>}
    {ask && <ChoiceDialog dish={ask} onCancel={() => setAsk(null)} onConfirm={(c, notes) => { add(ask, c, notes.trim()); setAsk(null); }} />}
  </>;
}
