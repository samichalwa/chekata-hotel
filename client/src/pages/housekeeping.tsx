import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePageTab } from "@/lib/page-tab";
import { CleaningHistory, Laundry, LostFound } from "@/components/housekeeping-tabs";
import { CleaningReport, HousekeepingSetup } from "@/components/housekeeping-setup";
import { AssignDialog, CancelCleanDialog, CheckDialog, FinishDialog, RequestCleanDialog, StartButton, useCleanStep, type CleanBoard, type CleanRoom, type Job } from "@/components/room-cleaning";
import { ReportIssueDialog } from "@/pages/maintenance";
import { useQuery } from "@tanstack/react-query";
import { BedDouble, ConciergeBell, Wrench } from "lucide-react";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { errText } from "@/lib/api-error";
import { formatDate } from "@/lib/format";
import { CLEAN_KIND } from "@shared/automations";

const LABEL: Record<string, string> = { available: "Ready", occupied: "Occupied", maintenance: "Under maintenance", to_clean: "To clean" };
const TZ = { timeZone: "Africa/Nairobi" } as const;
const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", TZ), hour = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...TZ });
/** Today shows the time alone; any other day shows the date too. */
const at = (ms: number) => day(ms) === day(Date.now()) ? hour(ms) : `${new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...TZ })} ${hour(ms)}`;
const on = (d: string) => d === day(Date.now()) ? "today" : formatDate(d);

export default function HousekeepingPage() {
  const [tab, setTab] = usePageTab("/housekeeping", "rooms");
  const { data: user } = useCurrentUser(), clean = may(user, "HSK002"), check = may(user, "HSK008");
  const { data, isLoading, error } = useQuery<CleanBoard>({ queryKey: ["/api/housekeeping"], refetchInterval: 60_000 });
  const [open, setOpen] = useState<{ what: "finish" | "check" | "assign" | "cancel"; job: Job; room: CleanRoom } | null>(null);
  const step = useCleanStep(), rooms = data?.rooms ?? [], roomOf = new Map(rooms.map((r) => [r.id, r])), today = day(Date.now());
  const arrives = (j: Job) => roomOf.get(j.roomId)?.nextArrival === today, staffId = (user as any)?.staffId;
  // A cleaner's own rooms first, then rooms with a guest arriving today, then the longest waiting.
  const order = (a: Job, b: Job) => Number(!!staffId && b.assignedId === staffId) - Number(!!staffId && a.assignedId === staffId) || Number(arrives(b)) - Number(arrives(a)) || a.markedAt - b.markedAt;
  const jobs = (data?.jobs ?? []).filter((j) => roomOf.has(j.roomId)).sort(order), busy = new Set(jobs.map((j) => j.roomId)), others = rooms.filter((r) => !busy.has(r.id));
  const card = (j: Job) => { const r = roomOf.get(j.roomId)!; return <Card key={j.id} className="space-y-2 px-4 py-3" data-testid={`card-clean-${j.roomId}`}>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><p className="font-semibold">{r.name}</p><Badge variant="secondary">{CLEAN_KIND[j.kind]}</Badge>{arrives(j) && <Badge>Guest arrives {data!.checkIn}</Badge>}{j.returned > 0 && j.stage !== "to_check" && <Badge variant="destructive">Sent back</Badge>}</div>
    <div className="space-y-0.5 text-xs text-muted-foreground">
      {j.request && <p className="text-sm text-foreground">{j.request}</p>}
      {j.returnReason && j.stage !== "to_check" && <p className="text-sm text-foreground">{j.returnReason}</p>}
      <p>{j.stage === "to_check" ? `Finished ${at(j.finishedAt!)} by ${j.cleaner}` : j.stage === "cleaning" ? `Started ${at(j.startedAt!)} by ${j.cleaner}` : `Waiting since ${at(j.markedAt)}`}{j.stage === "to_clean" && j.assigned ? `, given to ${j.assigned}` : ""}</p>
      {j.kind === "daily" && j.linenDue && j.stage !== "to_check" && <p>Linen is due today</p>}
      {j.stage === "to_check" && j.mine && <p>Another person must check it</p>}
    </div>
    <div className="flex flex-wrap gap-2">
      {j.stage === "to_clean" && clean && <StartButton job={j} room={r} cleaners={data!.cleaners} />}
      {j.stage === "cleaning" && clean && <Button size="sm" className="h-11 px-5 sm:h-9 sm:px-4" onClick={() => setOpen({ what: "finish", job: j, room: r })} data-testid={`button-finish-${j.id}`}>{j.kind === "request" ? "Finish" : "Fill in checklist"}</Button>}
      {j.stage === "to_check" && check && !j.mine && <Button size="sm" className="h-11 px-5 sm:h-9 sm:px-4" onClick={() => setOpen({ what: "check", job: j, room: r })} data-testid={`button-check-${j.id}`}>Check</Button>}
      {j.stage === "to_clean" && check && <Button size="sm" variant="outline" className="h-11 sm:h-9" onClick={() => setOpen({ what: "assign", job: j, room: r })} data-testid={`button-assign-${j.id}`}>{j.assigned ? "Change cleaner" : "Assign"}</Button>}
      {(j.kind === "daily" || j.kind === "request") && j.stage !== "to_check" && clean && <Button size="sm" variant="outline" className="h-11 sm:h-9" disabled={step.isPending} onClick={() => step.mutate({ url: `jobs/${j.id}/declined`, done: `${r.name}: guest declined` })} data-testid={`button-declined-${j.id}`}>Guest declined</Button>}
      {j.kind !== "checkout" && j.stage === "to_clean" && check && <Button size="sm" variant="ghost" className="h-11 sm:h-9" onClick={() => setOpen({ what: "cancel", job: j, room: r })} data-testid={`button-cancel-${j.id}`}>Cancel</Button>}
    </div></Card>; };
  const group = (title: string, stage: Job["stage"], empty?: string) => { const list = jobs.filter((j) => j.stage === stage); return (list.length > 0 || empty) && <section className="space-y-3"><h2 className="text-base font-semibold">{title} ({list.length})</h2>
    {list.length ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{list.map(card)}</div> : <Card className="p-6 text-center text-sm text-muted-foreground">{empty}</Card>}</section>; };
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Housekeeping" description="Start a room, fill in its checklist, then another person checks it." action={<div className="flex flex-wrap gap-2">
        {clean && <RequestCleanDialog rooms={rooms} trigger={(show) => <Button size="sm" onClick={show} data-testid="button-hk-ask"><ConciergeBell className="mr-1 h-4 w-4" />Ask for a clean</Button>} />}
        <ReportIssueDialog trigger={<Button size="sm" variant="outline" data-testid="button-hk-fault"><Wrench className="mr-1 h-4 w-4" />Report a fault</Button>} /></div>} />
      <Tabs page value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="rooms">Rooms</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="laundry">Laundry</TabsTrigger>
          <TabsTrigger value="lost">Lost &amp; found</TabsTrigger>
          <TabsTrigger value="report">Report</TabsTrigger>
          <TabsTrigger value="setup">Setup</TabsTrigger>
        </TabsList>
        <TabsContent value="history" className="mt-4"><CleaningHistory /></TabsContent>
        <TabsContent value="laundry" className="mt-4"><Laundry /></TabsContent>
        <TabsContent value="lost" className="mt-4"><LostFound /></TabsContent>
        <TabsContent value="report" className="mt-4"><CleaningReport /></TabsContent>
        <TabsContent value="setup" className="mt-4"><HousekeepingSetup /></TabsContent>
        <TabsContent value="rooms" className="mt-4 space-y-5">
      {data && !data.on && <Card className="p-3 text-sm text-muted-foreground" data-testid="text-housekeeping-off">Housekeeping is switched off, so check-outs and daily cleans don't appear by themselves. It is switched on in Automations. You can still ask for a clean here.</Card>}
      {isLoading ? <p className="text-sm text-muted-foreground">Loading rooms…</p> : error ? <p className="text-sm text-destructive">{errText(error)}</p> : (
        <>
          {group("To check", "to_check")}
          {group("Cleaning now", "cleaning")}
          {group("To clean", "to_clean", "No rooms are waiting to be cleaned.")}
          {others.length > 0 && (
            <Card>
              <h2 className="px-4 py-2 text-base font-semibold border-b border-card-border">Other rooms</h2>
              <ul className="divide-y divide-border">
                {others.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm" data-testid={`row-room-${r.id}`}>
                    <span className="min-w-0"><BedDouble className="mr-2 inline h-4 w-4 text-muted-foreground" />{r.name}
                      <span className="block pl-6 text-xs text-muted-foreground">{[
                        r.finishedAt ? `Cleaned ${at(r.finishedAt)}${r.cleaner ? ` by ${r.cleaner}` : ""}${r.checkedAt ? `, checked ${at(r.checkedAt)} by ${r.checkedBy}` : ""}` : "No clean recorded yet",
                        r.linenAt && `Linen changed ${on(day(r.linenAt))}`, r.leavingToday && "Checks out today", r.nextArrival && r.status !== "maintenance" && `Next guest ${on(r.nextArrival)}${r.nextArrival === today ? ` ${data!.checkIn}` : ""}`,
                      ].filter(Boolean).join(". ")}</span></span>
                    <Badge className="shrink-0" variant={r.status === "maintenance" ? "destructive" : r.status === "occupied" ? "default" : "secondary"}>{LABEL[r.status] ?? r.status}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
        </TabsContent>
      </Tabs>
      {open?.what === "finish" && data && <FinishDialog job={open.job} room={open.room} board={data} onClose={() => setOpen(null)} />}
      {open?.what === "check" && <CheckDialog job={open.job} room={open.room} onClose={() => setOpen(null)} />}
      {open?.what === "assign" && data && <AssignDialog job={open.job} room={open.room} cleaners={data.cleaners} onClose={() => setOpen(null)} />}
      {open?.what === "cancel" && <CancelCleanDialog job={open.job} room={open.room} onClose={() => setOpen(null)} />}
    </div>
  );
}
