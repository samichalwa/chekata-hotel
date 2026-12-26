import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { loanDate } from "@shared/loans";
import { SLIP_LABEL, type Slip, type SlipRow, type SlipStatus } from "@shared/picking";
import { day, Fact, HEAD, List, qty, SHEET, TITLE } from "@/components/inventory/card-parts";
import { errorText } from "@/components/inventory/item-form";

const VARIANT: Record<SlipStatus, "default" | "secondary" | "destructive" | "outline"> = { waiting: "default", posted: "secondary", reversed: "destructive", cancelled: "outline" };
const useSlips = () => useQuery<SlipRow[]>({ queryKey: ["/api/picking-slips"], staleTime: 0 });
const Status = ({ s }: { s: SlipStatus }) => <Badge variant={VARIANT[s]}>{SLIP_LABEL[s]}</Badge>;

/** Slips nobody has posted yet. */
export function SlipsBanner({ onShow }: { onShow?: () => void }) {
  const { data = [] } = useSlips();
  const open = data.filter((s) => s.status === "waiting");
  if (!open.length) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-600/60 bg-amber-500/15 px-4 py-2 text-sm" data-testid="banner-picking-slips">
      <span className="font-medium">{open.length === 1 ? `${open[0].number} is waiting to be picked from ${open[0].store}` : `${open.length} picking slips are waiting to be picked`}</span>
      {onShow && <Button size="sm" variant="outline" onClick={onShow} data-testid="button-show-slips">Show picking slips</Button>}
    </div>
  );
}

export function SlipsTab() {
  const { data = [], isLoading } = useSlips();
  const [show, setShow] = useState<"all" | SlipStatus>("all"), [find, setFind] = useState(""), [id, setId] = useState<number | null>(null);
  const rows = data.filter((s) => (show === "all" || s.status === show) && `${s.number} ${s.requisition} ${s.store} ${s.requestedBy} ${s.items}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <Card>
      <SlipDialog id={id} onClose={() => setId(null)} />
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <Select value={show} onValueChange={(v) => setShow(v as typeof show)}>
          <SelectTrigger className="w-36" aria-label="Show" data-testid="select-slip-show"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">All slips</SelectItem>{(Object.keys(SLIP_LABEL) as SlipStatus[]).map((k) => <SelectItem key={k} value={k}>{SLIP_LABEL[k]}</SelectItem>)}</SelectContent>
        </Select>
        <Input className="w-full sm:w-56" placeholder="Find a slip" aria-label="Find a slip" value={find} onChange={(e) => setFind(e.target.value)} data-testid="input-find-slip" />
        <span className="text-sm text-muted-foreground">{rows.length} shown</span>
      </div>
      {isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading picking slips…</p>
        : !rows.length ? <p className="p-8 text-center text-sm text-muted-foreground">{data.length ? "No slips match." : "No picking slips yet. One is created when an internal requisition is approved."}</p>
        : <div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>Slip</TableHead><TableHead>Status</TableHead><TableHead>Store</TableHead><TableHead>Items</TableHead><TableHead>Requested by</TableHead><TableHead>Date</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map((s) => (
            <TableRow key={s.id} data-testid={`row-slip-${s.id}`}>
              <TableCell className="whitespace-nowrap font-mono">{s.number}<span className="block text-xs text-muted-foreground">{s.requisition}</span></TableCell>
              <TableCell><Status s={s.status} /></TableCell><TableCell>{s.store}</TableCell>
              <TableCell><span className="line-clamp-2 min-w-40">{s.items}</span></TableCell><TableCell>{s.requestedBy}</TableCell><TableCell className="whitespace-nowrap">{day(s.createdAt)}</TableCell>
              <TableCell className="text-right"><Button size="sm" variant={s.status === "waiting" ? "default" : "outline"} onClick={() => setId(s.id)} data-testid={`button-open-slip-${s.id}`}>Open</Button></TableCell>
            </TableRow>))}</TableBody>
        </Table></div>}
    </Card>
  );
}

export function SlipDialog({ id, onClose }: { id: number | null; onClose: () => void }) {
  return (
    <Dialog open={!!id} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className={`${SHEET} sm:max-w-2xl`} data-testid="dialog-slip">{id && <SlipBody key={id} id={id} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function SlipBody({ id, onClose }: { id: number; onClose: () => void }) {
  const { toast } = useToast();
  const { data: s, error } = useQuery<Slip>({ queryKey: ["/api/picking-slips", id], staleTime: 0 });
  const [reversing, setReversing] = useState(false), [reason, setReason] = useState(""), [again, setAgain] = useState("yes"), [problem, setProblem] = useState("");
  const act = useMutation({
    mutationFn: (what: "post" | "reverse") => apiRequest("POST", `/api/picking-slips/${id}/${what}`, what === "post" ? {} : { reason, pickAgain: again === "yes" }),
    onSuccess: (_r, what) => {
      for (const k of ["/api/picking-slips", "/api/internal-requisitions", "/api/inventory/stock-balances", "/api/inventory/stock-ledger"]) queryClient.invalidateQueries({ queryKey: [k] });
      queryClient.invalidateQueries({ queryKey: [`/api/internal-requisitions/${s!.requisitionId}/lines`] });
      toast({ title: what === "post" ? `${s!.number} posted` : `${s!.number} reversed`, description: what === "post" ? "Stock has been issued." : again === "yes" ? "Stock is back. A new slip has been created." : "Stock is back and the requisition is cancelled." });
      onClose();
    },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  const short = s?.status === "waiting" ? s.lines.filter((l) => l.inStock < l.quantity) : [];
  return (
    <>
      <DialogHeader className={HEAD}><DialogTitle className={`${TITLE} leading-snug`}>{s ? `Picking slip ${s.number}` : "Picking slip"}</DialogTitle><DialogDescription className="text-xs text-sidebar-foreground">{s ? `${s.requisition}${s.type === "loan" ? " · Loan" : ""} · ${day(s.createdAt)}` : "Loading…"}</DialogDescription></DialogHeader>
      <div className="min-w-0 space-y-4 px-4 py-4 sm:px-6">
        {error && <p role="alert" className="text-sm text-destructive">{errorText((error as Error).message)}</p>}
        {s && !reversing && <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            <Fact label="Status"><Status s={s.status} /></Fact>
            <Fact label="Store">{s.store}</Fact>
            <Fact label="Storekeeper">{s.storekeeper || "Not set"}</Fact>
            <Fact label="Requested by"><span className="line-clamp-3 whitespace-normal">{s.requestedBy}{s.department ? `, ${s.department}` : ""}</span></Fact>
            <Fact label="Purpose"><span className="line-clamp-3 whitespace-normal">{s.purpose}</span></Fact>
            <Fact label={s.type === "loan" ? "Return by" : "Approved by"}>{s.type === "loan" ? (s.returnBy ? loanDate(s.returnBy) : "Not set") : s.approvedBy || "—"}</Fact>
          </dl>
          <List rows={s.lines} empty="No items." cols={[["Item", (l) => l.name], ["Code", (l) => l.code], ["Shelf", (l) => (l.shelf ? `Shelf ${l.shelf}` : "—")], ["Bin", (l) => (l.bin ? `Bin ${l.bin}` : "—")], ["To pick", (l) => <b>{qty(l.quantity)} {l.unit}</b>, true], ...(s.status === "waiting" ? [["In stock", (l: Slip["lines"][number]) => <span className={l.inStock < l.quantity ? "font-medium text-destructive" : ""}>{qty(l.inStock)}</span>, true] as [string, (l: Slip["lines"][number]) => React.ReactNode, boolean]] : [])]} />
          {s.postedAt && <p className="text-sm text-muted-foreground">Posted by {s.postedBy}, {day(s.postedAt)}</p>}
          {s.reversedAt && <p className="text-sm" data-testid="text-slip-reason">Reversed by {s.reversedBy}, {day(s.reversedAt)}: {s.reason}</p>}
          {short.length > 0 && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">Not enough stock of {short.map((l) => l.name).join(", ")}. The slip can be posted once stock is received.</p>}
        </>}
        {s && reversing && <>
          <p className="text-sm">The stock goes back to {s.store}{s.type === "loan" ? "." : " and the cost is taken off the expense account."}</p>
          <div className="space-y-1"><label className="text-sm font-medium" htmlFor="slip-reason">Reason<Req /></label><Textarea id="slip-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-slip-reason" /></div>
          <div className="space-y-1"><label className="text-sm font-medium" htmlFor="slip-again">After reversing</label>
            <Select value={again} onValueChange={setAgain}><SelectTrigger id="slip-again" data-testid="select-slip-again"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="yes">Create a new slip to pick again</SelectItem><SelectItem value="no">Cancel the requisition</SelectItem></SelectContent></Select></div>
        </>}
        {problem && <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" data-testid="text-slip-problem">{problem}</p>}
        {s && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/70 pt-4">
          {reversing ? <>
            <Button variant="outline" onClick={() => { setReversing(false); setProblem(""); }}>Back</Button>
            <Button variant="destructive" disabled={!reason.trim() || act.isPending} onClick={() => act.mutate("reverse")} data-testid="button-confirm-reverse">{act.isPending ? "Reversing..." : "Reverse slip"}</Button>
          </> : <>
            {((s.status === "waiting" && s.cantPost) || (s.status === "posted" && s.cantReverse)) && <p className="mr-auto text-xs text-muted-foreground">{s.status === "waiting" ? `To post: ${s.cantPost}` : `To reverse: ${s.cantReverse}`}</p>}
            <Button variant="outline" asChild><a href={`/api/picking-slips/${id}/pdf`} target="_blank" rel="noopener noreferrer" data-testid="button-print-slip"><Printer className="mr-1 h-4 w-4" /> Print</a></Button>
            {s.status === "posted" && !s.cantReverse && <Button variant="outline" onClick={() => { setProblem(""); setReversing(true); }} data-testid="button-reverse-slip">Reverse</Button>}
            {s.status === "waiting" && !s.cantPost && <Button disabled={act.isPending || short.length > 0} onClick={() => act.mutate("post")} data-testid="button-post-slip">{act.isPending ? "Posting..." : "Post slip"}</Button>}
          </>}
        </div>}
      </div>
    </>
  );
}
