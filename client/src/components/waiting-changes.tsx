import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";

export type Change = { id: number; number: string; type: string; typeLabel: string; status: string; title: string; target: string; amount: number | null; page: string; lines: { label: string; from?: string; to: string }[]; requestedBy: string; createdAt: number; reviewedBy: string | null; decidedBy: string | null; decidedAt: number | null; reason: string | null; canDecide: boolean; canCancel: boolean };
export const refreshChanges = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/changes") });
export const CHANGE_STATUS: Record<string, string> = { pending_review: "Awaiting review", pending_approval: "Awaiting approval", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" };
const waiting = (c: Change) => c.status.startsWith("pending");

export function ChangeLines({ lines }: { lines: Change["lines"] }) {
  return <dl className="space-y-1 text-sm">{lines.map((l, i) => <div key={i} className="flex flex-wrap gap-x-2"><dt className="text-muted-foreground">{l.label}:</dt><dd className="[overflow-wrap:anywhere]">{l.from !== undefined && <><span className="text-muted-foreground">{l.from}</span> → </>}<b className="font-medium">{l.to}</b></dd></div>)}</dl>;
}

/** What is still waiting for approval on this screen, and with `past`, what was decided in the last 30 days. */
export function WaitingChanges({ type, target = "", past, className = "" }: { type: string; target?: string; past?: boolean; className?: string }) {
  const { toast } = useToast(), [busy, setBusy] = useState<number | null>(null);
  const { data = [] } = useQuery<Change[]>({ queryKey: [`/api/changes?type=${type}&target=${target}`], refetchOnMount: "always" });
  const cancel = useMutation({
    mutationFn: (id: number) => { setBusy(id); return apiRequest("POST", `/api/changes/${id}/cancel`, {}); },
    onSuccess: () => { refreshChanges(); toast({ title: "Request cancelled" }); }, onError: (e) => { toast({ title: "Not cancelled", description: errText(e), variant: "destructive" }); }, onSettled: () => setBusy(null),
  });
  const rows = data.filter((c) => past || waiting(c));
  if (!rows.length) return null;
  return (
    <Card className={`divide-y divide-border ${className}`} data-testid={`waiting-${type}`}>
      {rows.map((c) => (
        <div key={c.id} className="flex flex-wrap items-start justify-between gap-3 p-3 sm:px-4" data-testid={`change-${c.id}`}>
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium">{c.title}{c.amount ? <span className="font-normal text-muted-foreground"> · {formatKES(c.amount)}</span> : null}</p>
            <ChangeLines lines={c.lines} />
            <p className="text-xs text-muted-foreground">{c.number}, requested by {c.requestedBy}{c.decidedBy && !waiting(c) ? `. ${CHANGE_STATUS[c.status]} by ${c.decidedBy}` : ""}{c.reason ? `: ${c.reason}` : ""}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Badge variant={waiting(c) ? "secondary" : c.status === "approved" ? "outline" : "destructive"}>{CHANGE_STATUS[c.status] ?? c.status}</Badge>
            {c.canCancel && <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => cancel.mutate(c.id)} data-testid={`button-cancel-change-${c.id}`}>Cancel</Button>}
          </div>
        </div>
      ))}
    </Card>
  );
}
