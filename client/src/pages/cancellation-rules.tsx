import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Req } from "@/components/required";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { ruleText, type CancelRule, type RuleSet } from "@shared/cancellation";

const URL_ = "/api/cancellations/setup";
type T = { days: string; percent: string }; type S = { tiers: T[]; noShow: string };
const open = (r: RuleSet): S => ({ tiers: r.tiers.map((t) => ({ days: String(t.days), percent: String(t.percent) })), noShow: String(r.noShow) });
const num = (r: S): RuleSet => ({ tiers: r.tiers.map((t) => ({ days: t.days === "" ? NaN : Number(t.days), percent: t.percent === "" ? NaN : Number(t.percent) })), noShow: r.noShow === "" ? NaN : Number(r.noShow) });
const whole = (r: RuleSet) => [r.noShow, ...r.tiers.flatMap((t) => [t.days, t.percent])].every((v) => Number.isInteger(v) && v >= 0);

function Set({ id, title, what, v, onChange, off }: { id: string; title: string; what: "arrival" | "the event"; v: S; onChange: (v: S) => void; off: boolean }) {
  const put = (i: number, k: keyof T, x: string) => onChange({ ...v, tiers: v.tiers.map((t, j) => (j === i ? { ...t, [k]: x } : t)) }), r = num(v);
  return <Card className="space-y-4 p-4"><h2 className="font-semibold">{title}</h2>
    <div className="space-y-2">{v.tiers.length > 0 && <div className="grid grid-cols-[1fr_1fr_2.25rem] gap-2 text-xs text-muted-foreground"><span>Days before, at least<Req /></span><span>Refund %<Req /></span></div>}
      {v.tiers.map((t, i) => <div key={i} className="grid grid-cols-[1fr_1fr_2.25rem] items-center gap-2">
        <Input type="number" min={0} disabled={off} value={t.days} aria-label={`Days before ${what}`} onChange={(e) => put(i, "days", e.target.value)} data-testid={`input-${id}-days-${i}`} />
        <Input type="number" min={0} max={100} disabled={off} value={t.percent} aria-label="Refund percent" onChange={(e) => put(i, "percent", e.target.value)} data-testid={`input-${id}-percent-${i}`} />
        {!off && <Button size="icon" variant="ghost" title="Remove" onClick={() => onChange({ ...v, tiers: v.tiers.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>}</div>)}
      {!off && <Button size="sm" variant="outline" onClick={() => onChange({ ...v, tiers: [...v.tiers, { days: "", percent: "" }] })} data-testid={`button-add-${id}`}><Plus className="mr-1 h-4 w-4" />Add a line</Button>}</div>
    <div className="space-y-1"><Label htmlFor={`${id}-ns`}>Refund % if the guest does not come<Req /></Label><Input id={`${id}-ns`} type="number" min={0} max={100} disabled={off} value={v.noShow} onChange={(e) => onChange({ ...v, noShow: e.target.value })} data-testid={`input-${id}-noshow`} /></div>
    <div className="rounded-md bg-muted p-3 text-sm"><div className="text-xs text-muted-foreground">What the guest reads</div>{whole(r) ? ruleText(r, what) : "Fill in every box with a whole number."}</div></Card>;
}

export default function CancellationRulesPage() {
  const { data: user } = useCurrentUser(), { toast } = useToast(), { data } = useQuery<{ rule: CancelRule; setBy: string | null; setAt: number | null }>({ queryKey: [URL_] }), edit = may(user, "ACC022");
  const [v, setV] = useState<{ on: boolean; rooms: S; halls: S } | null>(null);
  useEffect(() => { if (data) setV({ on: data.rule.on, rooms: open(data.rule.rooms), halls: open(data.rule.halls) }); }, [data]);
  const save = useMutation({ mutationFn: () => apiRequest("PUT", URL_, { on: v!.on, rooms: num(v!.rooms), halls: num(v!.halls) }), onSuccess: () => { queryClient.invalidateQueries({ queryKey: [URL_] }); toast({ title: "Rules saved" }); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }) });
  return <div className="w-full space-y-6 p-4 sm:p-6"><PageHeader title="Cancellation rules" description="How much is refunded, and by when. Guests see the rule when booking and on the invoice." />
    {!v ? <p className="text-sm text-muted-foreground">Loading…</p> : <>
      <Card className="flex items-center justify-between gap-4 p-4"><div><Label htmlFor="cr-on" className="font-semibold">Use these rules</Label><p className="text-sm text-muted-foreground">When off, everything the guest paid is due back.</p></div><Switch id="cr-on" checked={v.on} disabled={!edit} onCheckedChange={(on) => setV({ ...v, on })} data-testid="switch-rules-on" /></Card>
      <div className="grid gap-4 lg:grid-cols-2"><Set id="rooms" title="Rooms" what="arrival" v={v.rooms} onChange={(rooms) => setV({ ...v, rooms })} off={!edit} /><Set id="halls" title="Halls and events" what="the event" v={v.halls} onChange={(halls) => setV({ ...v, halls })} off={!edit} /></div>
      <div className="flex flex-wrap items-center gap-3">{edit && <Button disabled={save.isPending || !whole(num(v.rooms)) || !whole(num(v.halls))} onClick={() => save.mutate()} data-testid="button-save-rules">{save.isPending ? "Saving…" : "Save rules"}</Button>}
        <span className="text-sm text-muted-foreground">A change applies to bookings made after it.{data?.setAt ? ` Last saved by ${data.setBy} on ${formatDate(new Date(data.setAt + 3 * 3600e3).toISOString().slice(0, 10))}.` : ""}</span></div></>}
  </div>;
}
