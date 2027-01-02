import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { Req } from "@/components/required";
import { refreshChanges, WaitingChanges } from "@/components/waiting-changes";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { wifiTerms, type WifiPackage } from "@shared/wifi-packages";

const P = "/api/wifi/packages";
const refresh = () => { queryClient.invalidateQueries({ queryKey: [P] }); queryClient.invalidateQueries({ queryKey: ["/api/wifi/options"] }); };
const price = (x: number) => Number.isInteger(x) ? formatKES(x) : `KES ${x.toLocaleString("en-KE", { minimumFractionDigits: 2 })}`;

function PackageDialog({ pkg, onClose }: { pkg: WifiPackage | null; onClose: () => void }) {
  const { toast } = useToast(), days = !!pkg && pkg.hours >= 24 && pkg.hours % 24 === 0, gb = !!pkg?.dataMb && pkg.dataMb >= 1024 && pkg.dataMb % 1024 === 0;
  const [f, setF] = useState({ name: pkg?.name ?? "", price: pkg ? String(pkg.price) : "", time: pkg ? String(days ? pkg.hours / 24 : pkg.hours) : "", unit: pkg && !days ? "hours" : "days",
    data: pkg?.dataMb ? String(gb ? pkg.dataMb / 1024 : pkg.dataMb) : "", size: pkg?.dataMb && !gb ? "MB" : "GB", speed: pkg?.speedMbps ? String(pkg.speedMbps) : "", devices: String(pkg?.devices ?? 1) });
  const put = (v: Partial<typeof f>) => setF((x) => ({ ...x, ...v }));
  const save = useMutation({
    mutationFn: async () => (await apiRequest(pkg ? "PATCH" : "POST", pkg ? `${P}/${pkg.id}` : P, { name: f.name, price: Number(f.price), hours: Number(f.time) * (f.unit === "days" ? 24 : 1),
      dataMb: f.data.trim() ? Math.round(Number(f.data) * (f.size === "GB" ? 1024 : 1)) : null, speedMbps: f.speed.trim() ? Number(f.speed) : null, devices: Number(f.devices) })).json() as Promise<{ number: string | null }>,
    onSuccess: (r) => { refresh(); refreshChanges(); toast(r.number ? { title: "Sent for approval", description: pkg ? "The package stays as it is until the change is approved." : "The package can be sold once it is approved." } : { title: "Package saved" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const ready = f.name.trim().length >= 2 && Number(f.price) > 0 && Number(f.time) > 0 && Number(f.devices) >= 1;
  const number = { type: "number", inputMode: "decimal" as const, step: "any" };
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[90dvh] max-w-md overflow-y-auto">
    <DialogHeader><DialogTitle>{pkg ? "Change package" : "Add package"}</DialogTitle><DialogDescription>{pkg ? "Vouchers already sold keep their terms. Only a new name saves without approval." : "It can be sold once it is approved."}</DialogDescription></DialogHeader>
    <div className="grid grid-cols-2 gap-4">
      <div className="col-span-2 space-y-1"><Label htmlFor="wp-name">Name<Req /></Label><Input id="wp-name" maxLength={40} placeholder="e.g. Day pass" value={f.name} onChange={(e) => put({ name: e.target.value })} data-testid="input-package-name" /></div>
      <div className="space-y-1"><Label htmlFor="wp-price">Price (KES)<Req /></Label><Input id="wp-price" {...number} min={1} value={f.price} onChange={(e) => put({ price: e.target.value })} data-testid="input-package-price" /></div>
      <div className="space-y-1"><Label htmlFor="wp-devices">Devices<Req /></Label><Input id="wp-devices" type="number" min={1} max={10} step={1} inputMode="numeric" value={f.devices} onChange={(e) => put({ devices: e.target.value })} data-testid="input-package-devices" /></div>
      <div className="col-span-2 space-y-1"><Label htmlFor="wp-time">Lasts<Req /></Label><div className="grid grid-cols-2 gap-4"><Input id="wp-time" {...number} min={0.5} value={f.time} onChange={(e) => put({ time: e.target.value })} data-testid="input-package-time" />
        <Select value={f.unit} onValueChange={(unit) => put({ unit })}><SelectTrigger aria-label="Hours or days" data-testid="select-package-unit"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="hours">Hours</SelectItem><SelectItem value="days">Days</SelectItem></SelectContent></Select></div></div>
      <div className="col-span-2 space-y-1"><Label htmlFor="wp-data">Data limit</Label><div className="grid grid-cols-2 gap-4"><Input id="wp-data" {...number} placeholder="Unlimited" value={f.data} onChange={(e) => put({ data: e.target.value })} data-testid="input-package-data" />
        <Select value={f.size} onValueChange={(size) => put({ size })}><SelectTrigger aria-label="MB or GB" data-testid="select-package-size"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="MB">MB</SelectItem><SelectItem value="GB">GB</SelectItem></SelectContent></Select></div></div>
      <div className="col-span-2 space-y-1"><Label htmlFor="wp-speed">Speed limit for each device (Mbps)</Label><Input id="wp-speed" {...number} placeholder="No limit" value={f.speed} onChange={(e) => put({ speed: e.target.value })} data-testid="input-package-speed" /></div>
    </div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ready || save.isPending} onClick={() => save.mutate()} data-testid="button-package-save">{save.isPending ? "Saving…" : "Save"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

/** The Wi-Fi packages staff can sell as vouchers. */
export function WifiPackagesCard() {
  const { data: user } = useCurrentUser(), can = may(user, "SYS034"), { toast } = useToast(), [edit, setEdit] = useState<WifiPackage | "new" | null>(null);
  const { data, error } = useQuery<WifiPackage[]>({ queryKey: [P], refetchOnMount: "always" });
  const turn = useMutation({ mutationFn: (p: WifiPackage) => apiRequest("POST", `${P}/${p.id}/active`, { active: !p.active }), onSuccess: (_r, p) => { refresh(); toast({ title: p.active ? `${p.name} switched off` : `${p.name} switched on` }); }, onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }) });
  return <div className="space-y-4"><WaitingChanges type="price_change" target="wifi_package" />
    <Card data-testid="card-wifi-packages"><div className="flex items-center justify-between gap-3 border-b border-card-border p-4"><div className="min-w-0"><h2 className="text-sm font-semibold">Packages</h2><p className="mt-1 text-xs text-muted-foreground">Sold as vouchers in Wi-Fi Hotspot. Time runs from first sign-in, even while the customer is offline.</p></div>
      {can && <Button size="sm" className="shrink-0" onClick={() => setEdit("new")} data-testid="button-add-package"><Plus className="mr-1 h-4 w-4" />Add package</Button>}</div>
      {error ? <p className="p-4 text-sm text-destructive">{errText(error)}</p> : !data ? <p className="p-4 text-sm text-muted-foreground">Loading…</p> : !data.length ? <p className="p-6 text-center text-sm text-muted-foreground">No packages yet.</p>
        : <ul className="divide-y divide-border">{data.map((p) => <li key={p.id} className="flex items-center gap-3 px-4 py-3 text-sm" data-testid={`row-package-${p.id}`}>
          <div className="min-w-0 flex-1"><p className="font-medium [overflow-wrap:anywhere]">{p.name}{!p.active && <span className="font-normal text-muted-foreground"> (off)</span>}</p><p className="text-muted-foreground">{wifiTerms(p)}</p></div><span className="shrink-0 font-medium tabular-nums">{price(p.price)}</span>
          {can && <div className="flex shrink-0 items-center gap-1"><Switch checked={p.active} disabled={turn.isPending} aria-label={`Sell ${p.name}`} onCheckedChange={() => turn.mutate(p)} data-testid={`switch-package-${p.id}`} /><Button size="icon" variant="ghost" title="Edit" aria-label={`Edit ${p.name}`} onClick={() => setEdit(p)}><Pencil className="h-4 w-4" /></Button></div>}</li>)}</ul>}</Card>
    {edit && <PackageDialog pkg={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}</div>;
}
