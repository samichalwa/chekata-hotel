// Cancelling a room or hall booking: shows what the rule gives back before it is done, and marks no-shows and refunds still due on the lists.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarX2 } from "lucide-react";
import { Req } from "@/components/required";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { CancelCheck, CancelKind, Cancellation } from "@shared/cancellation";

const P = "/api/cancellations", LIST = { accommodation: "/api/accommodation-bookings", facility: "/api/facility-bookings", group_extra: "/api/booking-groups" };
const refresh = (kind: CancelKind) => [P, LIST[kind], "/api/booking-groups", "/api/rooms"].forEach((k) => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(k) }));
export function useCancellations(kind: CancelKind) {
  const { data = [] } = useQuery<Cancellation[]>({ queryKey: [P] });
  return new Map(data.filter((c) => c.kind === kind).map((c) => [c.bookingId, c]));
}
/** The credit note that leaves the guest charged only for what is kept. */
export const cancelCredit = (c: Cancellation | undefined, b: { totalAmount: number; amountPaid: number; creditedAmount?: number | null }) =>
  c ? Math.max(0, Math.round((b.totalAmount - (b.creditedAmount ?? 0) - Math.max(0, b.amountPaid - c.left)) * 100) / 100) : undefined;
const Line = ({ l, v, strong }: { l: string; v: string; strong?: boolean }) => <div className={`flex justify-between gap-3 ${strong ? "font-semibold" : ""}`}><span className={strong ? "" : "text-muted-foreground"}>{l}</span><span className="tabular-nums">{v}</span></div>;

export function CancelBookingDialog({ kind, id, name, trigger }: { kind: "accommodation" | "facility"; id: number; name: string; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false), [how, setHow] = useState("cancel"), [reason, setReason] = useState(""), [typed, setTyped] = useState<string | null>(null), { toast } = useToast();
  const { data: c, error } = useQuery<CancelCheck>({ queryKey: [`${P}/check?kind=${kind}&id=${id}`], enabled: open, staleTime: 0, refetchOnMount: "always", retry: false });
  const noShow = how === "noshow", percent = c ? (noShow ? c.noShowPercent : c.percent) : 0, ruled = c ? Math.round(c.paid * percent) / 100 : 0, refund = typed === null ? ruled : Number(typed), differs = !!c?.ruled && typed !== null && Math.abs(refund - ruled) > 0.004;
  const go = useMutation({
    mutationFn: async () => (await apiRequest("POST", P, { kind, id, noShow, reason, ...(typed !== null ? { refund } : {}) })).json() as Promise<{ refund: number }>,
    onSuccess: (r) => { refresh(kind); setOpen(false); toast({ title: noShow ? "Marked as a no-show" : "Booking cancelled", description: r.refund > 0.5 ? `${formatKES(r.refund)} is due back. Press Issue credit note on the booking to refund it or keep it as a deposit.` : undefined }); },
    onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  const bad = !c || (typed !== null && (typed === "" || !(refund >= 0) || refund > c.paid)) || (differs && reason.trim().length < 3);
  return <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) { setHow("cancel"); setReason(""); setTyped(null); } }}><DialogTrigger asChild>{trigger}</DialogTrigger><DialogContent className="max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>Cancel booking</DialogTitle><DialogDescription>{name}. The {kind === "facility" ? "hall" : "room"} becomes free for others.</DialogDescription></DialogHeader>
    {error ? <p className="text-sm text-destructive">{errText(error)}</p> : !c ? <p className="text-sm text-muted-foreground">Loading…</p> : <div className="space-y-4">
      {c.canNoShow && <RadioGroup value={how} onValueChange={(v) => { setHow(v); setTyped(null); }} className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="cancel" data-testid="radio-cancel" />The guest cancelled</label><label className="flex items-center gap-2 text-sm"><RadioGroupItem value="noshow" data-testid="radio-noshow" />The guest did not come</label></RadioGroup>}
      <div className="space-y-1 rounded-md border p-3 text-sm" data-testid="box-cancel-amounts">
        <Line l="Paid so far" v={formatKES(c.paid)} />
        {c.paid > 0 && <><Line l={c.ruled ? `Refund (${differs ? "changed" : `${percent}%`})` : "Refund"} v={formatKES(refund || 0)} strong /><Line l="Hotel keeps" v={formatKES(Math.max(0, c.paid - (refund || 0)))} /></>}
        {c.ruled && <p className="pt-2 text-xs text-muted-foreground">{noShow ? "" : c.days > 0 ? `${c.days} day${c.days === 1 ? "" : "s"} before. ` : "On or after the day. "}{c.rule}</p>}
      </div>
      {c.paid > 0 && c.mayChange && (typed === null ? <button type="button" className="text-sm font-medium text-primary underline underline-offset-2" onClick={() => setTyped(String(ruled))} data-testid="button-change-refund">Refund a different amount</button>
        : <div className="space-y-1"><Label htmlFor="cb-refund">Refund (KES)<Req /></Label><Input id="cb-refund" type="number" min={0} max={c.paid} value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="input-cancel-refund" /></div>)}
      <div className="space-y-1"><Label htmlFor="cb-reason">Reason{differs ? <Req /> : " (optional)"}</Label><Textarea id="cb-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-cancel-reason" /></div>
    </div>}
    <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Go back</Button><Button variant="destructive" disabled={bad || go.isPending} onClick={() => go.mutate()} data-testid="button-confirm-cancel"><CalendarX2 className="mr-1 h-4 w-4" />{go.isPending ? "Saving…" : noShow ? "Mark as no-show" : "Cancel booking"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

/** Under the status of a cancelled booking. Those allowed can press it to change the refund. */
export function CancelMark({ c, name }: { c?: Cancellation; name: string }) {
  const { data: user } = useCurrentUser(), [open, setOpen] = useState(false), [refund, setRefund] = useState(""), [reason, setReason] = useState(""), { toast } = useToast();
  const go = useMutation({
    mutationFn: () => apiRequest("POST", `${P}/${c!.kind}/${c!.bookingId}/refund`, { refund: Number(refund), reason }),
    onSuccess: () => { refresh(c!.kind); setOpen(false); toast({ title: "Refund changed" }); }, onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }),
  });
  if (!c) return null;
  const text = [c.noShow && "No-show", c.left > 0.5 && `Refund due ${formatKES(c.left)}`].filter(Boolean).join(". ") || (c.paid > 0.5 && c.refund < 0.5 ? "No refund" : ""), cls = "mt-1 block text-xs font-medium text-amber-700 dark:text-amber-400";
  if (!text) return null;
  if (!(c.paid > 0.5) || !may(user, c.kind === "facility" ? "EVT015" : "ACC023")) return <span className={cls} title={c.reason ?? undefined} data-testid={`cancel-mark-${c.bookingId}`}>{text}</span>;
  return <><button type="button" className={`${cls} text-left underline underline-offset-2`} title="Change the refund" onClick={() => { setRefund(String(c.refund)); setReason(""); setOpen(true); }} data-testid={`cancel-mark-${c.bookingId}`}>{text}</button>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogHeader><DialogTitle>Change the refund</DialogTitle><DialogDescription>{name} had paid {formatKES(c.paid)}. {c.percent === null ? "" : `The rule gives back ${c.percent}%. `}{c.reason ? `Reason so far: ${c.reason}` : ""}</DialogDescription></DialogHeader>
      <div className="space-y-3"><div className="space-y-1"><Label htmlFor="cm-refund">Refund (KES)<Req /></Label><Input id="cm-refund" type="number" min={0} max={c.paid} value={refund} onChange={(e) => setRefund(e.target.value)} /></div><div className="space-y-1"><Label htmlFor="cm-reason">Reason<Req /></Label><Textarea id="cm-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div></div>
      <DialogFooter className="gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Go back</Button><Button disabled={go.isPending || refund === "" || reason.trim().length < 3} onClick={() => go.mutate()}>Save</Button></DialogFooter></DialogContent></Dialog></>;
}
/** What cancelling a whole group, or one extra, gives back. */
export function CancelSum({ query }: { query: string }) {
  const { data: c } = useQuery<Pick<CancelCheck, "ruled" | "paid" | "refund" | "kept">>({ queryKey: [`${P}/check?${query}`], staleTime: 0, refetchOnMount: "always" });
  return !c || !(c.paid > 0.5) ? null : <span className="mt-2 block" data-testid="text-cancel-sum">{formatKES(c.paid)} was paid. {c.refund > 0.5 ? `${formatKES(c.refund)} is due back${c.kept > 0.5 ? ` and the hotel keeps ${formatKES(c.kept)}` : ""}. Issue credit notes afterwards to refund it or keep it as a deposit.` : "Under the cancellation rules, nothing is due back."}</span>;
}
