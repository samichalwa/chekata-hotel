// "Confirm without payment", "Check in without ID" and "Check out with balance", used on room and event booking rows. The reason goes to the
// approver named in the Approval Matrix, and the booking stays as it is until they decide. Only people with the
// permission can ask; anyone else sees the server's refusal.
import { formatKES } from "@/lib/format";
import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { SUMMARY_KEY } from "@/lib/director";
import { CHANGE_STATUS, refreshChanges, type Change } from "@/components/waiting-changes";

export function extractErrorMessage(raw: string): string {
  const match = raw.match(/^\d+:\s*([\s\S]*)$/);
  const body = match ? match[1] : raw;
  try {
    const parsed = JSON.parse(body);
    if (parsed?.error) return parsed.error;
  } catch {
    // not JSON, fall through
  }
  return body;
}

interface ConfirmOverrideDialogProps {
  /** e.g. `/api/accommodation-bookings/42/confirm-override` */
  endpoint: string;
  recipientName: string;
  trigger: React.ReactNode;
  kind?: "payment" | "id" | "balance";
  /** What is still owed, for a check-out. */
  due?: number;
  /** Shown beside Cancel, for example a Record payment button. */
  other?: React.ReactNode;
}

/** What is waiting on these bookings, by booking id. */
export function useWaitingExceptions(type: string) {
  const { data = [] } = useQuery<Change[]>({ queryKey: [`/api/changes?type=${type}&target=`], refetchOnMount: "always" });
  return new Map(data.filter((c) => c.status.startsWith("pending")).map((c) => [Number(c.target.split(":")[1]), c]));
}
export function WaitingBadge({ change }: { change?: Change }) {
  if (!change) return null;
  return <span className="mt-1 block text-xs font-medium text-amber-700 dark:text-amber-400" title={change.title} data-testid={`waiting-booking-${change.target.replace(":", "-")}`}>{change.type === "checkin_without_id" ? "No ID" : change.type === "checkout_with_balance" ? "Check-out" : "No payment"}: {CHANGE_STATUS[change.status].toLowerCase()}</span>;
}

export function ConfirmOverrideDialog({ endpoint, recipientName, trigger, kind = "payment", due = 0, other }: ConfirmOverrideDialogProps) {
  const noId = kind === "id", out = kind === "balance";
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const { toast } = useToast();

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", endpoint, { reason });
      return res.json();
    },
    onSuccess: (c: { number: string }) => {
      void refreshChanges();
      queryClient.invalidateQueries({ queryKey: SUMMARY_KEY });
      toast({ title: `Sent for approval: ${c.number}`, description: out ? "The guest is checked out once it is approved. You will be told." : noId ? "The guest is checked in once it is approved. You will be told." : "The booking is confirmed once it is approved. You will be told." });
      setOpen(false);
      setReason("");
    },
    onError: (err: Error) => toast({ title: "Not sent", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setReason(""); }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{out ? "Check out with balance" : noId ? "Check in without ID" : "Confirm without payment"}</DialogTitle>
          <DialogDescription>
            {out ? `${recipientName} still owes ${formatKES(due)}. Record the payment, then check out. If it will be paid later, give the reason and send it for approval. ` : noId ? `Asks for approval to check in ${recipientName} with no guest ID saved. ` : `Asks for approval to confirm ${recipientName}'s booking with no payment recorded. `}The booking stays as it is until then.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="override-reason">Reason<Req /></Label>
          <Textarea
            id="override-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            placeholder={out ? "e.g. Company pays by invoice at the end of the month" : noId ? "e.g. Lost ID, police abstract seen" : "e.g. Company pays by invoice at the end of the month"}
            data-testid="input-override-reason"
          />
        </div>
        <DialogFooter>
          {other}
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || reason.trim().length < 3}
            data-testid="button-confirm-override"
          >
            <ShieldCheck className="h-4 w-4 mr-1.5" /> {mutation.isPending ? "Sending..." : "Send for approval"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
