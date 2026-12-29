import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { CLEAN_GROUPS, linesFor, type CleanGroup, type CleanItem, type CleanKind, type CleanResult, type CleanStage } from "@shared/automations";

export type Cleaner = { id: number; name: string; role: string };
export type Job = {
  id: number; roomId: number; kind: CleanKind; stage: CleanStage; markedAt: number; startedAt: number | null; finishedAt: number | null; cleaner: string | null; cleanerId: number | null; assigned: string | null; assignedId: number | null;
  request: string | null; requestedBy: string | null; linenDue: boolean; lines: CleanResult[]; submittedBy: string | null; returned: number; returnReason: string | null; stockNote: string | null; note: string | null; mine: boolean;
};
export type CleanRoom = { id: number; name: string; status: string; nextArrival: string | null; leavingToday: boolean; finishedAt: number | null; cleaner: string | null; checkedBy: string | null; checkedAt: number | null; linenAt: number | null };
export type CleanBoard = { on: boolean; checkOn: boolean; checkIn: string; checklist: CleanItem[]; stock: { itemId: number; available: number }[]; rooms: CleanRoom[]; cleaners: Cleaner[]; jobs: Job[] };

const OTHER = "other";
const refresh = () => { for (const k of ["/api/housekeeping", "/api/rooms"]) queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(k) }); };

/** Saves one step of a clean, then refreshes the rooms. */
export function useCleanStep(onDone?: () => void) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async (v: { url: string; body?: unknown; done: string }) => (await apiRequest("POST", `/api/housekeeping/${v.url}`, v.body ?? {})).json(),
    onSuccess: (r: any, v) => {
      toast(r?.problems?.length ? { title: `${v.done}, but check this`, description: r.problems.join(" "), variant: "destructive" } : { title: v.done });
      onDone?.();
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
    onSettled: refresh,
  });
}

function CleanerPicker({ cleaners, value, name, onValue, onName }: { cleaners: Cleaner[]; value: string; name: string; onValue: (v: string) => void; onName: (v: string) => void }) {
  return <>
    {cleaners.length > 0 && <div className="space-y-1"><Label htmlFor="clean-who">Cleaned by<Req /></Label>
      <Select value={value} onValueChange={onValue}>
        <SelectTrigger id="clean-who" data-testid="select-cleaner"><SelectValue placeholder="Choose the cleaner" /></SelectTrigger>
        <SelectContent>{cleaners.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name} ({c.role})</SelectItem>)}<SelectItem value={OTHER}>Someone not on the staff list</SelectItem></SelectContent>
      </Select></div>}
    {(value === OTHER || cleaners.length === 0) && <div className="space-y-1"><Label htmlFor="clean-name">Cleaner's name<Req /></Label><Input id="clean-name" maxLength={80} value={name} onChange={(e) => onName(e.target.value)} data-testid="input-cleaner-name" /></div>}
  </>;
}
const picked = (value: string, name: string) => value && value !== OTHER ? { cleanerId: Number(value) } : { name: name.trim() };

/** Starts at once when the app knows who is cleaning, otherwise asks. */
export function StartButton({ job, room, cleaners }: { job: Job; room: CleanRoom; cleaners: Cleaner[] }) {
  const { data: user } = useCurrentUser();
  const [open, setOpen] = useState(false), [value, setValue] = useState(""), [name, setName] = useState("");
  const step = useCleanStep(() => setOpen(false));
  const known = job.assignedId ?? job.cleanerId ?? cleaners.find((c) => c.id === (user as any)?.staffId)?.id;
  const start = (body: unknown) => step.mutate({ url: `jobs/${job.id}/start`, body, done: `${room.name}: cleaning started` });
  return <>
    <Button size="sm" className="h-11 px-5 sm:h-9 sm:px-4" disabled={step.isPending} onClick={() => (known ? start({ cleanerId: known }) : setOpen(true))} data-testid={`button-start-${job.id}`}>Start</Button>
    {open && <Dialog open onOpenChange={setOpen}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Start cleaning {room.name}</DialogTitle><DialogDescription>Choose who is cleaning it.</DialogDescription></DialogHeader>
      <CleanerPicker cleaners={cleaners} value={value} name={name} onValue={setValue} onName={setName} />
      <DialogFooter><Button disabled={step.isPending || (value && value !== OTHER ? false : !name.trim())} onClick={() => start(picked(value, name))} data-testid="button-start-save">Start</Button></DialogFooter></DialogContent></Dialog>}
  </>;
}

type Entry = { done?: boolean; note: string; used: string; replacing: boolean; replace: string; replaceWhy: string };
/** Equipment is Working or Not working; everything else is Done or Not done. */
const doneWord = (g: CleanGroup, ok: boolean) => g === "working" ? (ok ? "Working" : "Not working") : ok ? "Done" : "Not done";
/** The cleaner's checklist. Each line is marked, with a reason when it is not done or not working. */
export function FinishDialog({ job, room, board, onClose }: { job: Job; room: CleanRoom; board: CleanBoard; onClose: () => void }) {
  const items = linesFor(board.checklist, job.kind, job.linenDue), before = new Map(job.lines.map((l) => [l.id, l])), again = job.lines.length > 0, asked = job.kind === "request";
  const [v, setV] = useState<Record<string, Entry>>(() => Object.fromEntries(items.map((i) => {
    const old = before.get(i.id);
    // On a second try, toiletries start at nought so nothing is requested from the store twice.
    return [i.id, { done: old?.done, note: old?.note ?? "", used: String(asked || again ? 0 : i.pieces), replacing: false, replace: "1", replaceWhy: "" }];
  })));
  const [note, setNote] = useState(""), [found, setFound] = useState(""), [out, setOut] = useState(false);
  const step = useCleanStep(onClose), set = (id: string, x: Partial<Entry>) => setV((o) => ({ ...o, [id]: { ...o[id], ...x } }));
  const left = (id: number | null) => id ? board.stock.find((s) => s.itemId === id)?.available ?? 0 : null;
  const faults = items.filter((i) => i.group === "working" && v[i.id].done === false), full = job.kind === "checkout" || job.kind === "vacant";
  const missing = asked ? 0 : items.filter((i) => { const e = v[i.id]; return e.done === undefined || (!e.done && !e.note.trim()) || (e.replacing && (!e.replaceWhy.trim() || !(Number(e.replace) > 0))); }).length;
  const save = () => step.mutate({
    url: `jobs/${job.id}/finish`, done: asked ? "Guest request done" : board.checkOn ? `${room.name} is waiting to be checked` : `${room.name} is ready`,
    body: { note, found, outOfUse: out && faults.length > 0, lines: items.map((i) => { const e = v[i.id]; return { id: i.id, done: asked ? true : e.done, note: e.done === false ? e.note : null, used: i.group === "toiletries" ? Number(e.used) || 0 : 0, replace: e.replacing ? Number(e.replace) || 0 : 0, replaceWhy: e.replacing ? e.replaceWhy : null }; }) },
  });
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
    <DialogHeader><DialogTitle>{asked ? `Finish the request for ${room.name}` : `Checklist for ${room.name}`}</DialogTitle>
      <DialogDescription>{job.request ? `Guest asked: ${job.request}` : "Mark every item. If one is not done or not working, say why."}</DialogDescription></DialogHeader>
    {job.returnReason && <p className="rounded-md border border-destructive/40 p-2 text-sm" data-testid="text-return-reason"><span className="font-medium">Sent back:</span> {job.returnReason}</p>}
    <div className="space-y-4">
      {(Object.keys(CLEAN_GROUPS) as CleanGroup[]).map((g) => {
        const list = items.filter((i) => i.group === g);
        if (!list.length) return null;
        return <section key={g}>
          <div className="mb-1 flex min-h-8 items-center justify-between"><h3 className="text-sm font-semibold">{CLEAN_GROUPS[g]}{asked && <span className="font-normal text-muted-foreground"> given to the guest</span>}</h3>
            {!asked && list.length > 1 && <Button type="button" size="sm" variant="ghost" onClick={() => list.forEach((i) => set(i.id, { done: true }))} data-testid={`button-all-${g}`}>{g === "working" ? "All working" : "All done"}</Button>}</div>
          <ul className="divide-y divide-border rounded-md border border-border">
            {list.map((i) => { const e = v[i.id], n = left(i.itemId); return <li key={i.id} className="space-y-2 px-3 py-2">
              <div className="flex items-center justify-between gap-2"><span className="min-w-0 text-sm">{i.name}{g === "linen" ? ` (${i.pieces})` : ""}</span>
                {!asked && <span className="flex shrink-0 gap-1">
                  <Button type="button" size="sm" variant={e.done === true ? "default" : "outline"} aria-pressed={e.done === true} onClick={() => set(i.id, { done: true })} data-testid={`button-done-${i.id}`}>{doneWord(g, true)}</Button>
                  <Button type="button" size="sm" variant={e.done === false ? "destructive" : "outline"} aria-pressed={e.done === false} onClick={() => set(i.id, { done: false })} data-testid={`button-notdone-${i.id}`}>{doneWord(g, false)}</Button></span>}</div>
              {e.done === false && <Input aria-label={g === "working" ? `What is wrong with ${i.name} (required)` : `Reason ${i.name} was not done (required)`} placeholder={g === "working" ? "What is wrong *" : "Reason *"} maxLength={200} value={e.note} onChange={(x) => set(i.id, { note: x.target.value })} data-testid={`input-reason-${i.id}`} />}
              {g === "toiletries" && (i.itemId || asked) && <div className="flex items-center gap-2 text-xs text-muted-foreground"><Label htmlFor={`used-${i.id}`} className="text-xs font-normal">{again ? "Extra used" : "Used"}</Label>
                <Input id={`used-${i.id}`} type="number" min={0} max={50} inputMode="numeric" className="h-8 w-16" value={e.used} onChange={(x) => set(i.id, { used: x.target.value })} data-testid={`input-used-${i.id}`} />{n !== null && <span>{n} available in the store</span>}</div>}
              {g === "linen" && (e.replacing
                ? <div className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2"><Input type="number" min={1} max={i.pieces} inputMode="numeric" aria-label={`${i.name}: pieces torn or missing (required)`} value={e.replace} onChange={(x) => set(i.id, { replace: x.target.value })} data-testid={`input-replace-${i.id}`} />
                    <Input aria-label="What happened to it (required)" placeholder="What happened *" maxLength={120} value={e.replaceWhy} onChange={(x) => set(i.id, { replaceWhy: x.target.value })} data-testid={`input-replace-why-${i.id}`} />
                    <Button type="button" size="sm" variant="ghost" onClick={() => set(i.id, { replacing: false })}>Undo</Button>
                    <p className="col-span-full text-xs text-muted-foreground">Not sent to Laundry. For a new one, raise an internal requisition and give the reason.</p></div>
                : <button type="button" className="py-1 text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => set(i.id, { replacing: true })} data-testid={`button-replace-${i.id}`}>A piece is torn or missing</button>)}
            </li>; })}
          </ul></section>;
      })}
      {faults.length > 0 && <div className="space-y-2 rounded-md border border-border p-3 text-sm"><p>Maintenance is told about: {faults.map((f) => f.name).join(", ")}.</p>
        {full && <label className="flex items-center gap-2"><Checkbox checked={out} onCheckedChange={(x) => setOut(x === true)} data-testid="check-out-of-use" />The room can't be used until it is fixed</label>}</div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="clean-found">Item left behind (optional)</Label><Input id="clean-found" maxLength={200} placeholder="e.g. Phone charger" value={found} onChange={(e) => setFound(e.target.value)} data-testid="input-found" /></div>
        <div className="space-y-1"><Label htmlFor="clean-note">Note (optional)</Label><Input id="clean-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} data-testid="input-clean-note" /></div>
      </div>
    </div>
    <DialogFooter className="items-center gap-2">{missing > 0 && <span className="text-sm text-muted-foreground" data-testid="text-left">{missing} still to complete</span>}<Button disabled={step.isPending || missing > 0} onClick={save} data-testid="button-finish-save">{step.isPending ? "Saving…" : "Finished"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

/** The recorded checklist, grouped, for the person checking and in the history. */
export function CleanLines({ lines }: { lines: CleanResult[] }) {
  if (!lines.length) return <p className="text-sm text-muted-foreground">No checklist was filled in.</p>;
  return <div className="space-y-3">{(Object.keys(CLEAN_GROUPS) as CleanGroup[]).map((g) => {
    const list = lines.filter((l) => l.group === g);
    return list.length ? <section key={g}><h3 className="mb-1 text-sm font-semibold">{CLEAN_GROUPS[g]}</h3><ul className="divide-y divide-border rounded-md border border-border">
      {list.map((l) => <li key={l.id} className="flex items-start justify-between gap-3 px-3 py-1.5 text-sm"><span className="min-w-0">{l.name}{l.used > 0 && ` (${l.used} used)`}
        {(l.note || l.replace > 0) && <span className="block text-xs text-muted-foreground">{[l.note, l.replace > 0 && `${l.replace} torn or missing: ${l.replaceWhy}`, l.issueId && `Fault reported, job ${l.issueId}`].filter(Boolean).join(". ")}</span>}</span>
        <span className={l.done ? "shrink-0 text-muted-foreground" : "shrink-0 font-medium text-destructive"}>{doneWord(g, l.done)}</span></li>)}</ul></section> : null;
  })}</div>;
}

/** The second person walks the room with the cleaner's checklist, then passes it or sends it back. */
export function CheckDialog({ job, room, onClose }: { job: Job; room: CleanRoom; onClose: () => void }) {
  const [reason, setReason] = useState(""), [back, setBack] = useState(false);
  const step = useCleanStep(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
    <DialogHeader><DialogTitle>Check {room.name}</DialogTitle><DialogDescription>Cleaned by {job.cleaner}. Look at the room, then pass it or send it back.</DialogDescription></DialogHeader>
    <CleanLines lines={job.lines} />
    {job.stockNote && <p className="text-sm text-muted-foreground">{job.stockNote}</p>}{job.note && <p className="text-sm">Note: {job.note}</p>}
    {back && <div className="space-y-1"><Label htmlFor="back-why">What needs doing again<Req /></Label><Input id="back-why" autoFocus maxLength={300} placeholder="e.g. Bathroom floor is still wet" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-back-reason" /></div>}
    <DialogFooter className="gap-2">{back
      ? <><Button variant="outline" onClick={() => setBack(false)}>Cancel</Button><Button variant="destructive" disabled={step.isPending || reason.trim().length < 3} onClick={() => step.mutate({ url: `jobs/${job.id}/return`, body: { reason }, done: `${room.name} sent back` })} data-testid="button-back-save">Send back</Button></>
      : <><Button variant="outline" onClick={() => setBack(true)} data-testid="button-back">Send back</Button><Button disabled={step.isPending} onClick={() => step.mutate({ url: `jobs/${job.id}/pass`, done: `${room.name} passed` })} data-testid="button-pass">Pass</Button></>}</DialogFooter>
  </DialogContent></Dialog>;
}

export function AssignDialog({ job, room, cleaners, onClose }: { job: Job; room: CleanRoom; cleaners: Cleaner[]; onClose: () => void }) {
  const [value, setValue] = useState(job.assignedId ? String(job.assignedId) : "none"), step = useCleanStep(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Who cleans {room.name}?</DialogTitle><DialogDescription>The cleaner is told and sees it at the top of the list.</DialogDescription></DialogHeader>
    <Select value={value} onValueChange={setValue}><SelectTrigger aria-label="Cleaner" data-testid="select-assign"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Anyone</SelectItem>{cleaners.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name} ({c.role})</SelectItem>)}</SelectContent></Select>
    <DialogFooter><Button disabled={step.isPending} onClick={() => step.mutate({ url: `jobs/${job.id}/assign`, body: { cleanerId: value === "none" ? null : Number(value) }, done: "Cleaner saved" })} data-testid="button-assign-save">Save</Button></DialogFooter></DialogContent></Dialog>;
}

export function CancelCleanDialog({ job, room, onClose }: { job: Job; room: CleanRoom; onClose: () => void }) {
  const [reason, setReason] = useState(""), step = useCleanStep(onClose);
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Cancel this clean of {room.name}?</DialogTitle><DialogDescription>It is kept in Cleaning history with the reason.</DialogDescription></DialogHeader>
    <div className="space-y-1"><Label htmlFor="cancel-why">Why it is not needed<Req /></Label><Input id="cancel-why" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-cancel-reason" /></div>
    <DialogFooter className="gap-2"><Button variant="outline" onClick={onClose}>Keep it</Button><Button variant="destructive" disabled={step.isPending || reason.trim().length < 3} onClick={() => step.mutate({ url: `jobs/${job.id}/cancel`, body: { reason }, done: "Clean cancelled" })} data-testid="button-cancel-save">Cancel the clean</Button></DialogFooter></DialogContent></Dialog>;
}

/** Asked for from Housekeeping or from a guest's booking. */
export function RequestCleanDialog({ rooms, roomId, trigger }: { rooms?: { id: number; name: string; status: string }[]; roomId?: number; trigger: (open: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false), [picked, setPicked] = useState<number[]>(roomId ? [roomId] : []), [what, setWhat] = useState("clean"), [text, setText] = useState("");
  const step = useCleanStep(() => { setOpen(false); setText(""); setPicked(roomId ? [roomId] : []); });
  const q = useQuery<{ id: number; name: string; status: string }[]>({ queryKey: ["/api/rooms"], enabled: open && !rooms }), list = (rooms ?? q.data ?? []).filter((r) => r.status !== "maintenance");
  const empty = list.filter((r) => picked.includes(r.id) && r.status !== "occupied"), vacant = empty.length > 0, kind = vacant ? "clean" : what;
  // A room already waiting for a full clean can't be asked for again.
  const free = list.filter((r) => r.status !== "to_clean"), all = free.length > 0 && free.every((r) => picked.includes(r.id));
  const tick = (id: number) => setPicked((v) => v.includes(id) ? v.filter((x) => x !== id) : [...v, id]);
  return <>{trigger(() => setOpen(true))}
    {open && <Dialog open onOpenChange={setOpen}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Ask housekeeping</DialogTitle><DialogDescription>Housekeeping is told straight away.</DialogDescription></DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1" role="group" aria-labelledby="ask-rooms"><div className="flex items-center justify-between gap-2"><Label id="ask-rooms">Rooms<Req /></Label><span className="text-xs text-muted-foreground" data-testid="text-ask-count">{picked.length} chosen</span></div>
          <div className="rounded-md border border-border text-sm">
            {free.length > 1 && <label className="flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2 font-medium"><Checkbox checked={all ? true : picked.length ? "indeterminate" : false} onCheckedChange={() => setPicked(all ? [] : free.map((r) => r.id))} data-testid="check-ask-all" />All rooms</label>}
            <div className="grid max-h-56 grid-cols-2 overflow-y-auto py-1">{list.map((r) => { const waits = r.status === "to_clean"; return <label key={r.id} className={`flex items-start gap-3 px-3 py-2 ${waits ? "opacity-60" : "cursor-pointer"}`}><Checkbox className="mt-0.5" checked={picked.includes(r.id)} disabled={waits} onCheckedChange={() => tick(r.id)} data-testid={`check-ask-room-${r.id}`} /><span className="min-w-0 break-words">{r.name}<span className="block text-xs text-muted-foreground">{waits ? "Waiting for a clean" : r.status === "occupied" ? "Guest staying" : "No guest"}</span></span></label>; })}</div>
          </div></div>
        <div className="space-y-1"><Label htmlFor="ask-what">What is needed<Req /></Label><Select value={kind} onValueChange={setWhat} disabled={vacant}><SelectTrigger id="ask-what" data-testid="select-ask-what"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="clean">{picked.length > 1 ? "Clean the rooms" : "Clean the room"}</SelectItem><SelectItem value="other">Towels, toiletries or something else</SelectItem></SelectContent></Select>
          {vacant && <p className="text-xs text-muted-foreground">No guest is in {empty.map((r) => r.name).join(", ")}. {empty.length === 1 ? "It" : "They"} can't be given to a guest until the clean passes.</p>}</div>
        <div className="space-y-1"><Label htmlFor="ask-text">Details{kind === "other" ? <Req /> : " (optional)"}</Label><Input id="ask-text" maxLength={200} placeholder={kind === "other" ? "e.g. Two extra towels" : "e.g. After 11 AM"} value={text} onChange={(e) => setText(e.target.value)} data-testid="input-ask-text" /></div>
      </div>
      <DialogFooter><Button disabled={step.isPending || !picked.length || (kind === "other" && !text.trim())} onClick={() => step.mutate({ url: "request", body: { roomIds: picked, what: kind, text }, done: "Housekeeping has been told" })} data-testid="button-ask-save">Send</Button></DialogFooter></DialogContent></Dialog>}</>;
}
