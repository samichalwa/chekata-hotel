import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";

export type Cleaner = { id: number; name: string; role: string };
const TZ = { timeZone: "Africa/Nairobi" } as const;
const OTHER = "other";

/** Asked when a room is marked Ready: who cleaned it, and when. */
export function CleaningDialog({ room, onClose }: { room: { id: number; name: string }; onClose: () => void }) {
  const { toast } = useToast();
  const { data: user } = useCurrentUser();
  const { data, isLoading } = useQuery<{ cleaners: Cleaner[] }>({ queryKey: ["/api/housekeeping"] });
  const cleaners = data?.cleaners ?? [];
  const [picked, setPicked] = useState("");
  const [v, setV] = useState(() => ({ name: "", date: new Date().toLocaleDateString("en-CA", TZ), started: "", finished: new Date().toLocaleTimeString("en-GB", { ...TZ, hour: "2-digit", minute: "2-digit" }), note: "" }));
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  // The signed-in cleaner is already chosen when their login is linked to their staff record.
  const mine = cleaners.find((c) => c.id === (user as any)?.staffId);
  const choice = picked || (mine ? String(mine.id) : cleaners.length === 0 ? OTHER : "");
  const save = useMutation({
    mutationFn: () => apiRequest("POST", `/api/housekeeping/${room.id}/ready`, { ...v, name: choice === OTHER ? v.name : "", cleanerId: choice && choice !== OTHER ? Number(choice) : null }),
    onSuccess: () => { toast({ title: `${room.name} is ready`, description: "It can be sold again." }); onClose(); },
    onError: (e) => toast({ title: "Couldn't mark the room ready", description: errText(e), variant: "destructive" }),
    onSettled: () => { for (const k of ["/api/housekeeping", "/api/housekeeping/history", "/api/rooms"]) queryClient.invalidateQueries({ queryKey: [k] }); },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader><DialogTitle>{room.name} is clean</DialogTitle><DialogDescription>Enter who cleaned it and when.</DialogDescription></DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          {cleaners.length > 0 && <div className="space-y-1"><Label htmlFor="clean-who">Cleaned by<Req /></Label>
            <Select value={choice} onValueChange={setPicked}>
              <SelectTrigger id="clean-who" data-testid="select-cleaner"><SelectValue placeholder="Choose the cleaner" /></SelectTrigger>
              <SelectContent>
                {cleaners.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name} ({c.role})</SelectItem>)}
                <SelectItem value={OTHER}>Someone not on the staff list</SelectItem>
              </SelectContent>
            </Select></div>}
          {!isLoading && choice === OTHER && <div className="space-y-1"><Label htmlFor="clean-name">Cleaner's name<Req /></Label><Input id="clean-name" required maxLength={80} value={v.name} onChange={set("name")} data-testid="input-cleaner-name" /></div>}
          <div className="space-y-1"><Label htmlFor="clean-date">Date</Label><Input id="clean-date" type="date" required max={new Date().toLocaleDateString("en-CA", TZ)} value={v.date} onChange={set("date")} data-testid="input-clean-date" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor="clean-start">Started</Label><Input id="clean-start" type="time" required value={v.started} onChange={set("started")} data-testid="input-clean-start" /></div>
            <div className="space-y-1"><Label htmlFor="clean-end">Finished</Label><Input id="clean-end" type="time" required value={v.finished} onChange={set("finished")} data-testid="input-clean-end" /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="clean-note">Note (optional)</Label><Input id="clean-note" maxLength={300} placeholder="e.g. Changed the bedding" value={v.note} onChange={set("note")} data-testid="input-clean-note" /></div>
          <DialogFooter><Button type="submit" disabled={save.isPending || !choice} data-testid="button-clean-save">{save.isPending ? "Saving…" : "Save and mark Ready"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
