import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { errText, plural, refreshShop, send } from "@/lib/shop";
import type { ShopSettings } from "@shared/shop";

type Named = { id: number; name: string; code?: string };
type Options = { stores: Named[]; assets: Named[]; expenses: Named[]; costProblems: number; costProblem: string | null };

export function Setup() {
  const { toast } = useToast();
  const { data } = useQuery<ShopSettings>({ queryKey: ["/api/shop/settings"] });
  const { data: o } = useQuery<Options>({ queryKey: ["/api/shop/settings/options"] });
  const [s, setS] = useState<ShopSettings | null>(null);
  useEffect(() => { if (data) setS(data); }, [data]);
  const set = (p: Partial<ShopSettings>) => setS((x) => x && { ...x, ...p });
  const fail = (e: unknown) => toast({ title: "Not saved", description: errText(e), variant: "destructive" });
  const save = useMutation({ mutationFn: () => send("PUT", "/api/shop/settings", s), onSuccess: () => { refreshShop(); toast({ title: "Shop setup saved" }); }, onError: fail });
  const repost = useMutation({ mutationFn: () => send("POST", "/api/shop/settings/repost-costs"), onSuccess: (r) => { refreshShop(); toast({ title: r.left ? `${plural(r.left, "sale")} still not posted` : "Costs posted to Finance" }); }, onError: fail });
  if (!s) return <p className="py-10 text-center text-sm text-muted-foreground">Loading…</p>;
  const link = `${window.location.origin}/store`;
  const pick = (k: "storeId" | "assetAccountId" | "cogsAccountId", label: string, help: string, rows: Named[] = []) => (
    <div className="space-y-1.5"><Label htmlFor={`s-${k}`}>{label}</Label><Select value={s[k] ? String(s[k]) : "none"} onValueChange={(v) => set({ [k]: v === "none" ? null : Number(v) })}><SelectTrigger id={`s-${k}`} data-testid={`select-${k}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Not chosen</SelectItem>{rows.map((r) => <SelectItem key={r.id} value={String(r.id)}>{r.code ? `${r.code} · ` : ""}{r.name}</SelectItem>)}</SelectContent></Select><p className="text-xs text-muted-foreground">{help}</p></div>
  );
  const num = (k: "roomChargeLimit" | "deliveryFee" | "keepFilesDays" | "maxOpenOrders", label: string) => <div className="space-y-1.5"><Label htmlFor={`s-${k}`}>{label}</Label><Input id={`s-${k}`} type="number" inputMode="numeric" min={0} value={s[k]} onChange={(e) => set({ [k]: e.target.value === "" ? "" : Number(e.target.value) } as any)} data-testid={`input-${k}`} /></div>;
  const onOff = (k: "onlineOpen" | "allowRoomCharge" | "allowPayOnCollection", label: string) => <div className="flex min-h-10 items-center justify-between gap-3"><Label htmlFor={`s-${k}`}>{label}</Label><Switch id={`s-${k}`} checked={s[k]} onCheckedChange={(v) => set({ [k]: v })} data-testid={`switch-${k}`} /></div>;
  return (
    <div className="max-w-3xl space-y-4">
      {!!o?.costProblems && <Card className="flex flex-wrap items-center gap-3 p-4 text-sm"><TriangleAlert className="h-5 w-5 shrink-0 text-destructive" /><p className="min-w-48 flex-1">The cost of {plural(o.costProblems, "sale")} did not reach Finance: {o.costProblem}</p><Button size="sm" disabled={repost.isPending} onClick={() => repost.mutate()} data-testid="button-repost-costs">Try again</Button></Card>}
      <Card className="space-y-4 p-4"><h2 className="font-semibold">Stock and Finance</h2>
        <div className="grid gap-4 sm:grid-cols-2">{pick("storeId", "The shop sells from", "The store whose stock goes down with each sale. Receive shop goods into this store.", o?.stores)}{pick("assetAccountId", "Stock account", "Used for new shop goods.", o?.assets)}{pick("cogsAccountId", "Cost of goods sold account", "Each sale moves the cost of goods here. If not chosen, the cost shows in shop reports only.", o?.expenses)}</div></Card>
      <Card className="space-y-4 p-4"><h2 className="font-semibold">Online shop</h2>{onOff("onlineOpen", "Take online orders")}
        <div className="flex flex-wrap items-center gap-2 text-sm"><span className="break-all">{link}</span><Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(link).then(() => toast({ title: "Link copied" }))}><Copy className="mr-1.5 h-4 w-4" />Copy link</Button></div>
        {onOff("allowPayOnCollection", "Customers may pay on pickup or delivery")}
        <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-1.5"><Label htmlFor="s-hours">Opening hours</Label><Input id="s-hours" value={s.hours} onChange={(e) => set({ hours: e.target.value })} placeholder="Daily 8am to 8pm" /></div>{num("deliveryFee", "Room delivery fee (KES)")}{num("maxOpenOrders", "Unpaid orders allowed per phone (0 = no limit)")}{num("keepFilesDays", "Days to keep print files after an order ends")}</div>
        <div className="space-y-1.5"><Label htmlFor="s-note">Message at the top of the online shop (optional)</Label><Textarea id="s-note" rows={2} value={s.onlineNote} onChange={(e) => set({ onlineNote: e.target.value })} /></div></Card>
      <Card className="space-y-4 p-4"><h2 className="font-semibold">Room charges and receipts</h2>{onOff("allowRoomCharge", "Guests may charge to their room")}
        <p className="text-xs text-muted-foreground">Online, the guest must enter a code sent by SMS to the phone number on the booking. SMS must be on in Settings.</p>
        <div className="grid gap-4 sm:grid-cols-2">{num("roomChargeLimit", "Most a room may owe the shop (KES, 0 = no limit)")}
          <div className="space-y-1.5"><Label htmlFor="s-width">Receipt paper</Label><Select value={String(s.receiptWidth)} onValueChange={(v) => set({ receiptWidth: Number(v) as 58 | 80 })}><SelectTrigger id="s-width"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="80">80 mm</SelectItem><SelectItem value="58">58 mm</SelectItem></SelectContent></Select></div></div>
        <div className="space-y-1.5"><Label htmlFor="s-foot">Last line on the receipt</Label><Input id="s-foot" value={s.receiptFooter} onChange={(e) => set({ receiptFooter: e.target.value })} /></div></Card>
      <Button size="lg" disabled={save.isPending} onClick={() => save.mutate()} data-testid="button-save-shop-setup">Save</Button>
    </div>
  );
}
