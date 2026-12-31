import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReportPeriod, periodQuery, thisMonth } from "@/components/report-period";
import { useToast } from "@/hooks/use-toast";
import { usePageTab } from "@/lib/page-tab";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { errText } from "@/lib/api-error";

export default function GuestReviewsPage() {
  const [tab, setTab] = usePageTab("/guest-reviews", "reviews");
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Guest Reviews" />
      <Tabs page value={tab} onValueChange={setTab}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="reviews">Reviews</TabsTrigger>
          <TabsTrigger value="download">Download</TabsTrigger>
          <TabsTrigger value="alerts">Alerts</TabsTrigger>
        </TabsList>
        <TabsContent value="reviews" className="pt-3"><OpenReviews /></TabsContent>
        <TabsContent value="download" className="pt-3"><DownloadReviews /></TabsContent>
        <TabsContent value="alerts" className="pt-3"><ReviewAlerts /></TabsContent>
      </Tabs>
    </div>
  );
}

/** Reviews are kept on their own site; this signs the staff member in there. */
function OpenReviews() {
  const [error, setError] = useState("");
  const started = useRef(false);
  // The reviews site can't show inside a split screen, so there it opens in its own tab.
  const split = window.self !== window.top;
  const open = async () => {
    setError("");
    const tab = split ? window.open("", "_blank") : window;
    try { (tab ?? window.top!).location.replace((await (await apiRequest("GET", "/api/guest-reviews/open")).json()).url); }
    catch (e) { if (split) tab?.close(); setError(errText(e)); }
  };
  useEffect(() => { if (!split && !started.current) { started.current = true; void open(); } }, []);
  return (
    <div className="space-y-3">
      <p className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{error || (split ? "Reviews open in a new tab." : "Opening reviews…")}</p>
      {(error || split) && <Button size="sm" onClick={open}>{error ? "Try again" : "Open reviews"}</Button>}
    </div>
  );
}

function DownloadReviews() {
  const [dates, setDates] = useState(thisMonth);
  return (
    <Card className="p-4 space-y-3 max-w-3xl">
      <ReportPeriod dates={dates} onChange={setDates} href={`/api/guest-reviews/export?${periodQuery(dates)}`} />
      <p className="text-xs text-muted-foreground">One sheet lists every review, another the average for each item. Clear both dates to download all reviews.</p>
    </Card>
  );
}

type Alerts = { on: boolean; codes: boolean; users: number[]; office: boolean; phones: string; officeEmails: string; canChange: boolean; people: { id: number; name: string; email: string }[] };

function ReviewAlerts() {
  const { toast } = useToast();
  const { data, error } = useQuery<Alerts>({ queryKey: ["/api/guest-reviews/alerts"] });
  const [f, setF] = useState<Alerts | null>(null);
  const [chosen, setChosen] = useState(false);
  useEffect(() => { if (data) { const users = data.users.filter((id) => data.people.some((p) => p.id === id)); setF({ ...data, users }); setChosen(users.length > 0); } }, [data]);
  const save = useMutation({
    mutationFn: async () => apiRequest("PUT", "/api/guest-reviews/alerts", { on: f!.on, codes: f!.codes, users: chosen ? f!.users : [], office: f!.office, phones: f!.phones }),
    onSuccess: () => { for (const k of ["/api/guest-reviews/alerts", "/api/automations"]) queryClient.invalidateQueries({ queryKey: [k] }); toast({ title: "Review alerts saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (error) return <p className="text-sm text-destructive">{errText(error)}</p>;
  if (!f) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const set = (p: Partial<Alerts>) => setF({ ...f, ...p });
  const off = !f.canChange;
  return (
    <Card className="p-4 space-y-4 max-w-2xl">
      <div className="flex items-center justify-between gap-3"><Label htmlFor="ra-on">Alert staff when a review is posted</Label><Switch id="ra-on" checked={f.on} disabled={off} onCheckedChange={(on) => set({ on })} /></div>
      <div className="flex items-center justify-between gap-3"><Label htmlFor="ra-codes">Put a one-time review code on paid bar and restaurant bills and movie tickets</Label><Switch id="ra-codes" checked={f.codes} disabled={off} onCheckedChange={(codes) => set({ codes })} data-testid="switch-review-codes" /></div>
      {f.on && <>
        <fieldset className="space-y-2" disabled={off}>
          <legend className="text-sm font-medium mb-2">Who is alerted</legend>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="ra-who" className="accent-primary" checked={!chosen} onChange={() => setChosen(false)} />Everyone who can read reviews</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name="ra-who" className="accent-primary" checked={chosen} onChange={() => setChosen(true)} data-testid="radio-chosen" />Only these people</label>
          {chosen && <div className="rounded-md border border-border divide-y divide-border ml-6">{f.people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <Checkbox checked={f.users.includes(p.id)} disabled={off} onCheckedChange={(v) => set({ users: v ? [...f.users, p.id] : f.users.filter((x) => x !== p.id) })} data-testid={`checkbox-alert-${p.id}`} />
              <span className="flex-1 min-w-0 truncate">{p.name}</span><span className="text-xs text-muted-foreground truncate">{p.email || "In the app only"}</span>
            </label>))}</div>}
          <p className="text-xs text-muted-foreground">{chosen ? "Chosen people are alerted in the app and by email. Only staff with the right to read reviews are listed." : "Alerts show in the app."}</p>
        </fieldset>
        <div className="space-y-1"><Label htmlFor="ra-sms">Also send an SMS to (optional)</Label><Input id="ra-sms" placeholder="07…, separate with commas" value={f.phones} disabled={off} onChange={(e) => set({ phones: e.target.value })} /></div>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.office} disabled={off} onCheckedChange={(v) => set({ office: !!v })} />{f.officeEmails ? `Also email the office (${f.officeEmails})` : "Also email the office (no office alert email is set in Settings)"}</label>
      </>}
      {off ? <p className="text-sm text-muted-foreground">Access denied, REVWS and REV004 required</p>
        : <div className="flex items-center gap-3"><Button size="sm" disabled={save.isPending || (f.on && chosen && f.users.length === 0)} onClick={() => save.mutate()} data-testid="button-save-alerts">Save</Button>{f.on && chosen && f.users.length === 0 && <span className="text-xs text-muted-foreground">Tick at least one person.</span>}</div>}
    </Card>
  );
}
