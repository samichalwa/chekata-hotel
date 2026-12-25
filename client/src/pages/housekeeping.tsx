import { useState } from "react";
import { CleaningDialog } from "@/components/cleaning-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { usePageTab } from "@/lib/page-tab";
import { CleaningHistory, Laundry, LostFound } from "@/components/housekeeping-tabs";
import { ReportIssueDialog } from "@/pages/maintenance";
import { useQuery } from "@tanstack/react-query";
import { BedDouble, Check, Wrench } from "lucide-react";
import { PageHeader } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { errText } from "@/lib/api-error";

type Room = { id: number; name: string; status: string; markedAt: number | null; readyAt: number | null; readyBy: string | null; cleaner: string | null; startedAt: number | null; finishedAt: number | null; arrivalToday: boolean; leavingToday: boolean };
const LABEL: Record<string, string> = { available: "Ready", occupied: "Occupied", maintenance: "Under maintenance" };
const at = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });
const hour = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });

export default function HousekeepingPage() {
  const [tab, setTab] = usePageTab("/housekeeping", "rooms");
  const { data, isLoading, error } = useQuery<{ on: boolean; rooms: Room[] }>({ queryKey: ["/api/housekeeping"], refetchInterval: 60_000 });
  const [cleaning, setCleaning] = useState<Room | null>(null);
  const rooms = data?.rooms ?? [];
  // Rooms with a guest arriving today come first.
  const toClean = rooms.filter((r) => r.status === "to_clean").sort((a, b) => Number(b.arrivalToday) - Number(a.arrivalToday) || (a.markedAt ?? 0) - (b.markedAt ?? 0));
  const others = rooms.filter((r) => r.status !== "to_clean");
  return (
    <div className="p-4 sm:p-6 space-y-4 w-full">
      <PageHeader title="Housekeeping" description="Tap Ready when a room is done, then enter the cleaner and times." action={<ReportIssueDialog trigger={<Button size="sm" variant="outline" data-testid="button-hk-fault"><Wrench className="mr-1 h-4 w-4" />Report a fault</Button>} />} />
      <Tabs page value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto"><TabsList>
          <TabsTrigger value="rooms">Rooms</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
          <TabsTrigger value="laundry">Laundry</TabsTrigger>
          <TabsTrigger value="lost">Lost &amp; found</TabsTrigger>
        </TabsList></div>
        <TabsContent value="history" className="mt-4"><CleaningHistory /></TabsContent>
        <TabsContent value="laundry" className="mt-4"><Laundry /></TabsContent>
        <TabsContent value="lost" className="mt-4"><LostFound /></TabsContent>
        <TabsContent value="rooms" className="mt-4 space-y-4">
      {data && !data.on && <Card className="p-3 text-sm text-muted-foreground" data-testid="text-housekeeping-off">Housekeeping is switched off, so check-outs don't mark rooms To clean. It is switched on in Automations.</Card>}
      {isLoading ? <p className="text-sm text-muted-foreground">Loading rooms…</p> : error ? <p className="text-sm text-destructive">{errText(error)}</p> : (
        <>
          <h2 className="text-base font-semibold">To clean ({toClean.length})</h2>
          {toClean.length === 0 && <Card className="p-6 text-center text-sm text-muted-foreground">No rooms are waiting to be cleaned.</Card>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {toClean.map((r) => (
              <Card key={r.id} className="flex items-center justify-between gap-3 px-4 py-2" data-testid={`card-clean-${r.id}`}>
                <div className="min-w-0">
                  <p className="font-semibold">{r.name}</p>
                  {r.markedAt && <p className="text-xs text-muted-foreground">Since {at(r.markedAt)}</p>}
                  {r.arrivalToday && <Badge className="mt-1">Guest arrives today</Badge>}
                </div>
                <Button className="h-12 px-5 sm:h-9 sm:px-4" onClick={() => setCleaning(r)} data-testid={`button-ready-${r.id}`}><Check className="h-5 w-5 mr-1" />Ready</Button>
              </Card>
            ))}
          </div>
          {others.length > 0 && (
            <Card>
              <h2 className="px-4 py-2 text-base font-semibold border-b border-card-border">Other rooms</h2>
              <ul className="divide-y divide-border">
                {others.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-1.5 text-sm">
                    <span className="min-w-0"><BedDouble className="mr-2 inline h-4 w-4 text-muted-foreground" />{r.name}
                      {r.leavingToday && <span className="ml-2 text-xs text-muted-foreground">Checks out today</span>}
                      {r.status === "available" && r.readyAt && <span className="block pl-6 text-xs text-muted-foreground">Cleaned {r.startedAt && r.finishedAt ? `${at(r.startedAt)} to ${hour(r.finishedAt)}` : at(r.readyAt)}{r.cleaner ?? r.readyBy ? ` by ${r.cleaner ?? r.readyBy}` : ""}</span>}</span>
                    <Badge variant={r.status === "maintenance" ? "destructive" : r.status === "occupied" ? "default" : "secondary"}>{LABEL[r.status] ?? r.status}</Badge>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
        </TabsContent>
      </Tabs>
      {cleaning && <CleaningDialog room={cleaning} onClose={() => setCleaning(null)} />}
    </div>
  );
}
