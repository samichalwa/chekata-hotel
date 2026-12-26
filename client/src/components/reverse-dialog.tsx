import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

/** Cancels a paid record: asks for the reason, and whether its payment code may be used again. */
export function ReverseDialog({ title, description, endpoint, reference, invalidate, done, confirm, onClose }: {
  title: string; description: string; endpoint: string; reference?: string | null; invalidate: string[]; done: string; confirm: string; onClose: () => void;
}) {
  const { toast } = useToast();
  const [reason, setReason] = useState(""), [free, setFree] = useState(false);
  const save = useMutation({
    mutationFn: () => apiRequest("POST", endpoint, { reason: reason.trim(), freeReference: free }),
    onSuccess: () => { for (const k of [...invalidate, "/api/documents"]) queryClient.invalidateQueries({ queryKey: [k] }); toast({ title: done }); onClose(); },
    onError: (e: Error) => toast({ title: "Couldn't do that", description: e.message, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="reverse-reason">Reason<Req /></Label><Input id="reverse-reason" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-reverse-reason" /></div>
          {reference && <label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={free} onCheckedChange={(v) => setFree(v === true)} data-testid="checkbox-free-reference" /><span>Entered by mistake: let {reference} be used on the right record.</span></label>}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Keep it</Button><Button variant="destructive" disabled={reason.trim().length < 3 || save.isPending} onClick={() => save.mutate()} data-testid="button-confirm-reverse">{save.isPending ? "Saving…" : confirm}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
