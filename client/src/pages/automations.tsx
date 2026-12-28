import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Link } from "wouter";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { titleCase } from "@/lib/format";
import { fillMessage, isReviewSite, GUEST_SMS_FROM, GUEST_SMS_TO, type AutomationSettings } from "@shared/automations";

type S = AutomationSettings;
type Info = { settings: S; smsOn: boolean; checkIn: string; checkOut: string; approvalRule: boolean; plans: number; officeEmails: string };
type Preview = Record<"arrival" | "checkout", { name: string; phone: string; message: string }[]>;
type LogRow = { id: number; rule: string; status: string; detail: string | null; createdAt: number };
const RULES: Record<string, string> = { arrival: "Arrival SMS", checkout: "Check-out SMS", thanks: "Thank-you SMS", reorder: "Stock request", maintenance: "Job card", expiry: "Expiry alert", review: "Review alert", loan: "Loan reminder", bill: "Bill reminder", delivery: "Late delivery" };
const link = "underline underline-offset-2";

export default function AutomationsPage() {
  const { toast } = useToast();
  const { data, isLoading, error } = useQuery<Info>({ queryKey: ["/api/automations"] });
  const { data: preview } = useQuery<Preview>({ queryKey: ["/api/automations/preview"] });
  const { data: log = [] } = useQuery<LogRow[]>({ queryKey: ["/api/automations/log"], refetchInterval: 60_000 });
  const [f, setF] = useState<S | null>(null);
  useEffect(() => { if (data && !f) setF(data.settings); }, [data, f]);
  const save = useMutation({
    mutationFn: async (patch: Partial<S>) => (await (await apiRequest("PUT", "/api/automations", patch)).json()) as S,
    onSuccess: (saved, patch) => {
      // Only what was just saved is refreshed, so edits in other sections aren't lost.
      setF((cur) => ({ ...cur!, ...Object.fromEntries(Object.keys(patch).map((k) => [k, (saved as any)[k]])) }));
      queryClient.setQueryData<Info>(["/api/automations"], (o) => o && { ...o, settings: saved });
      for (const k of ["/api/automations/preview", "/api/housekeeping", "/api/rooms", "/api/expiry", "/api/maintenance-plans"]) queryClient.invalidateQueries({ queryKey: [k] });
      toast({ title: "Saved" });
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (error) return <p className="p-6 text-sm text-destructive">{errText(error)}</p>;
  if (isLoading || !f || !data) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;

  const set = (p: Partial<S>) => setF({ ...f, ...p });
  const pick = (keys: (keyof S)[]) => Object.fromEntries(keys.map((k) => [k, f[k]])) as Partial<S>;
  // A section: its switch saves straight away (with anything typed in it); Save appears once something is edited.
  const section = (id: string, title: string, what: string, on: keyof S, keys: (keyof S)[], body?: React.ReactNode) => (
    <Card className="p-4 space-y-3" data-testid={`section-${id}`}>
      <div className="flex items-start justify-between gap-3">
        <div><h2 className="text-base font-semibold">{title}</h2><p className="text-sm text-muted-foreground">{what}</p></div>
        <Switch aria-label={title} checked={Boolean(data.settings[on])} disabled={save.isPending} onCheckedChange={(v) => save.mutate({ ...pick(keys), [on]: v })} data-testid={`switch-${id}`} />
      </div>
      {body}
      {keys.some((k) => f[k] !== data.settings[k]) && <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(pick(keys))} data-testid={`button-save-${id}`}>Save</Button>}
    </Card>
  );
  const timeField = (k: "arrivalTime" | "checkoutTime" | "dailyTime", label: string) => (
    <div className="space-y-1"><Label htmlFor={k}>{label}</Label><Input id={k} type="time" className="w-36" value={f[k]} onChange={(e) => set({ [k]: e.target.value } as Partial<S>)} /></div>
  );
  const message = (k: "arrivalText" | "checkoutText" | "thanksText", sample: Record<string, string>, words: string) => {
    const shown = fillMessage(f[k], { name: "Mary", date: "Fri 25 Dec", balance: "Balance due: KES 4,000.", link: isReviewSite(f.reviewLink) ? "https://reviews.thechekata.com/?g=120-4f9c2a71be03" : f.reviewLink || "(review link)", ...sample });
    return (
      <div className="space-y-1">
        <Label htmlFor={k}>Message</Label>
        <Textarea id={k} rows={3} value={f[k]} onChange={(e) => set({ [k]: e.target.value } as Partial<S>)} />
        <p className="text-xs text-muted-foreground">Fills in: {words}</p>
        <p className="rounded-md bg-muted px-3 py-2 text-sm break-words">{shown}</p>
        <p className="text-xs text-muted-foreground">{shown.length} characters, {shown.length <= 160 ? "1 SMS" : `${Math.ceil(shown.length / 153)} SMS`}</p>
      </div>
    );
  };
  const waiting = (rule: "arrival" | "checkout", label: string) => (preview?.[rule].length ?? 0) > 0 && (
    <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">{label} ({preview![rule].length})</summary>
      <ul className="mt-2 space-y-2">{preview![rule].map((m) => <li key={m.phone} className="rounded-md border border-border px-3 py-2"><span className="block text-xs text-muted-foreground">{m.name} · {m.phone}</span>{m.message}</li>)}</ul>
    </details>
  );
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Automations" description="Each one works only while its switch is on." />
      {!data.smsOn && <Card className="p-3 text-sm" data-testid="text-sms-off">SMS is turned off in Settings, so guest messages won't go out.</Card>}
      <h2 className="text-lg font-semibold">Guest stay messages</h2>
      <p className="text-sm text-muted-foreground !mt-1">Sent only between {GUEST_SMS_FROM} and {GUEST_SMS_TO}. One SMS per phone number, even with several rooms.</p>
      <div className="grid gap-4 lg:grid-cols-3 items-start">
        {section("arrival", "Before arrival", "The day before check-in, with any balance due.", "arrivalOn", ["arrivalTime", "arrivalText"], <>
          {timeField("arrivalTime", "Send at")}{message("arrivalText", { time: data.checkIn }, "{name} {date} {time} {balance}")}{waiting("arrival", "For tomorrow's arrivals")}</>)}
        {section("checkout", "Check-out reminder", "The morning a guest is due to leave.", "checkoutOn", ["checkoutTime", "checkoutText"], <>
          {timeField("checkoutTime", "Send at")}{message("checkoutText", { time: data.checkOut }, "{name} {date} {time} {balance}")}{waiting("checkout", "For today's check-outs")}</>)}
        {section("thanks", "Thank-you and review", "After the guest is checked out.", "thanksOn", ["thanksHours", "thanksText", "reviewLink"], <>
          <div className="space-y-1"><Label htmlFor="thanksHours">Hours after check-out</Label><Input id="thanksHours" type="number" min={0} max={24} className="w-36" value={f.thanksHours} onChange={(e) => set({ thanksHours: Number(e.target.value) })} /></div>
          <div className="space-y-1"><Label htmlFor="reviewLink">Review link</Label><Input id="reviewLink" type="url" placeholder="https://" value={f.reviewLink} onChange={(e) => set({ reviewLink: e.target.value })} data-testid="input-review-link" /></div>
          {message("thanksText", {}, "{name} {link}")}</>)}
      </div>
      <h2 className="text-lg font-semibold">Running the hotel</h2>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {section("housekeeping", "Housekeeping", "Check-outs and daily cleans create cleaning requests and alert housekeeping. A vacant room can't be sold for today until its clean passes.", "housekeepingOn", ["housekeepingPhones"], <>
          <div className="space-y-1"><Label htmlFor="hk">Also send an SMS to (optional)</Label><Input id="hk" placeholder="07…, separate with commas" value={f.housekeepingPhones} onChange={(e) => set({ housekeepingPhones: e.target.value })} /></div>
          <p className="text-xs text-muted-foreground">Staff with the Housekeeping right are alerted in the app. <Link href="/housekeeping" className={link}>Open Housekeeping</Link>. The checklist and times are in <Link href="/housekeeping/setup" className={link}>Housekeeping setup</Link>.</p></>)}
        {section("reviews", "Review alerts", "Alerts staff as soon as a guest sends a review.", "reviewAlertsOn", [],
          <p className="text-xs text-muted-foreground">{f.reviewAlertUsers.length ? `${f.reviewAlertUsers.length} chosen ${f.reviewAlertUsers.length === 1 ? "person is" : "people are"} alerted.` : "Everyone with the Guest Reviews right is alerted."} <Link href="/guest-reviews/alerts" className={link}>Choose who is alerted</Link></p>)}
        {section("reorder", "Stock reordering", "Drafts a purchase request for items at or below their reorder level, one per supplier.", "reorderOn", ["reorderFactor", "reorderSubmit"], <>
          <div className="space-y-1"><Label htmlFor="rf">Top up to this many times the reorder level</Label><Input id="rf" type="number" min={1.1} max={10} step={0.1} className="w-36" value={f.reorderFactor} onChange={(e) => set({ reorderFactor: Number(e.target.value) })} /></div>
          <div className="flex items-center gap-2"><Switch id="rs" checked={f.reorderSubmit} onCheckedChange={(reorderSubmit) => set({ reorderSubmit })} /><Label htmlFor="rs">Send straight to Approvals</Label></div>
          <p className="text-xs text-muted-foreground">{f.reorderSubmit ? (data.approvalRule ? "Nothing is ordered until it is approved." : "There is no approval rule for purchase requests yet, so they will stay as drafts in Purchasing.") : "Requests stay as drafts in Purchasing so quantities can be changed first."}</p></>)}
        {section("maintenance", "Planned maintenance", "Opens a job card when a planned item falls due and alerts maintenance.", "maintenanceOn", [],
          <p className="text-xs text-muted-foreground">{data.plans} active plan{data.plans === 1 ? "" : "s"}. <Link href="/maintenance/planned" className={link}>Set up plans</Link></p>)}
        {section("expiry", "Expiry reminders", "Alerts the office before shop leases, permits or licences expire.", "expiryOn", ["expiryDays"], <>
          <div className="space-y-1"><Label htmlFor="ed">Days before</Label><Input id="ed" className="w-36" value={f.expiryDays} onChange={(e) => set({ expiryDays: e.target.value })} /></div>
          <p className="text-xs text-muted-foreground">{data.officeEmails ? `Also emailed to ${data.officeEmails}.` : "No office alert email is set in Settings."} <Link href="/expiry" className={link}>Open Expiry Reminders</Link></p></>)}
        {section("loans", "Loan reminders", "Reminds staff when stock on loan is due back, and again until it is returned.", "loanOn", ["loanDaysBefore", "loanRepeatDays"], <>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1"><Label htmlFor="lb">Days before</Label><Input id="lb" type="number" min={0} max={14} className="w-36" value={f.loanDaysBefore} onChange={(e) => set({ loanDaysBefore: Number(e.target.value) })} /></div>
            <div className="space-y-1"><Label htmlFor="lr">When overdue, repeat every (days)</Label><Input id="lr" type="number" min={1} max={30} className="w-36" value={f.loanRepeatDays} onChange={(e) => set({ loanRepeatDays: Number(e.target.value) })} /></div>
          </div>
          <p className="text-xs text-muted-foreground">Alerts whoever asked for the stock and everyone with the Internal Requisitions right for that store. {data.officeEmails ? `Also emailed to ${data.officeEmails}.` : "No office alert email is set in Settings."} <Link href="/internal-requisitions" className={link}>Open Internal requisitions</Link></p></>)}
        {section("bills", "Supplier bill reminders", "Reminds accounts when a supplier bill is due, and again until it is paid.", "billOn", ["billDaysBefore", "billRepeatDays"], <>
          <div className="flex flex-wrap gap-4">
            <div className="space-y-1"><Label htmlFor="bb">Days before</Label><Input id="bb" type="number" min={0} max={14} className="w-36" value={f.billDaysBefore} onChange={(e) => set({ billDaysBefore: Number(e.target.value) })} /></div>
            <div className="space-y-1"><Label htmlFor="br">When overdue, repeat every (days)</Label><Input id="br" type="number" min={1} max={30} className="w-36" value={f.billRepeatDays} onChange={(e) => set({ billRepeatDays: Number(e.target.value) })} /></div>
          </div>
          <p className="text-xs text-muted-foreground">Alerts everyone with the Accounting right. {data.officeEmails ? `Also emailed to ${data.officeEmails}.` : "No office alert email is set in Settings."} <Link href="/finance-daily/bills" className={link}>Open Supplier bills</Link></p></>)}
        {section("deliveries", "Late delivery reminders", "Alerts when a purchase order passes its expected delivery date, and again until it arrives or is cancelled.", "deliveryOn", ["deliveryRepeatDays"], <>
          <div className="space-y-1"><Label htmlFor="dr">Repeat every (days)</Label><Input id="dr" type="number" min={1} max={30} className="w-36" value={f.deliveryRepeatDays} onChange={(e) => set({ deliveryRepeatDays: Number(e.target.value) })} /></div>
          <p className="text-xs text-muted-foreground">Alerts everyone with the Purchasing right. {data.officeEmails ? `Also emailed to ${data.officeEmails}.` : "No office alert email is set in Settings."} <Link href="/purchasing/receipts" className={link}>Open Goods receipts</Link></p></>)}
      </div>
      <Card className="flex flex-wrap items-end gap-3 p-4">
        {timeField("dailyTime", "Check stock, maintenance, expiry, loans, supplier bills and deliveries at")}
        {f.dailyTime !== data.settings.dailyTime && <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(pick(["dailyTime"]))}>Save</Button>}
      </Card>
      <Card>
        <h2 className="px-4 py-3 text-base font-semibold border-b border-card-border">Recent activity</h2>
        {log.length === 0 ? <p className="p-6 text-center text-sm text-muted-foreground">Nothing yet.</p> : (
          <ul className="divide-y divide-border">{log.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span className="min-w-0 break-words"><span className="font-medium">{RULES[r.rule] ?? r.rule}</span> {r.detail}<span className="block text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></span>
              <Badge className="shrink-0" variant={r.status === "failed" ? "destructive" : "secondary"}>{titleCase(r.status)}</Badge>
            </li>))}</ul>
        )}
      </Card>
    </div>
  );
}
