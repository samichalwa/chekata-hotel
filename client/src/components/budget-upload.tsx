import { Req } from "@/components/required";
import { addMonths } from "@shared/budget-model";
import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Download, FileSpreadsheet } from "lucide-react";
import type { BudgetFileCheck, BudgetPlan, BudgetPlanSummary } from "@shared/budget-plans";
import { monthName } from "@/components/budget-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { apiRequest, authedFetch } from "@/lib/queryClient";

const asText = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error("The file couldn't be opened.")); r.readAsDataURL(f); });

/** Download the budget file, fill it in, upload it: the file is checked first, then becomes a new draft. */
export function UploadBudgetDialog({ plans, from, onClose, onCreated }: { plans: BudgetPlanSummary[]; from: number | null; onClose: () => void; onCreated: (p: BudgetPlan) => void }) {
  const { toast } = useToast(), box = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState(from ? String(from) : "start"), [file, setFile] = useState<{ name: string; data: string } | null>(null), [name, setName] = useState("");
  const download = useMutation({
    mutationFn: async () => {
      const r = await authedFetch(`/api/budget-file${source === "start" ? "" : `?from=${source}`}`), url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
      a.href = url; a.download = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "Chekata-Budget-File.xlsx"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    onError: (e: Error) => { toast({ title: "File not downloaded", description: errText(e), variant: "destructive" }); },
  });
  const check = useMutation({
    mutationFn: async (f: File) => { if (f.size > 5 * 1024 * 1024) throw new Error("The file is larger than 5 MB."); const data = await asText(f); setFile({ name: f.name, data }); return (await (await apiRequest("POST", "/api/budget-file", { dataBase64: data })).json()) as BudgetFileCheck; },
    onSuccess: (c) => setName(c.name),
  });
  const create = useMutation({
    mutationFn: async () => (await (await apiRequest("POST", "/api/budget-file", { dataBase64: file!.data, fileName: file!.name, name, create: true })).json()) as BudgetPlan,
    onSuccess: onCreated,
    onError: (e: Error) => { toast({ title: "Draft not created", description: errText(e), variant: "destructive" }); },
  });
  const c = check.data, p = c?.preview, step = "text-sm font-semibold";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-xl">
        <DialogHeader><DialogTitle>Upload budget</DialogTitle><DialogDescription>The file holds every assumption. Uploading it makes a new draft, and other budgets stay as they are.</DialogDescription></DialogHeader>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-0.5 pb-1">
          <section className="space-y-2">
            <h3 className={step}>1. Download the file and fill it in</h3>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger className="min-w-0 sm:flex-1" aria-label="Figures in the file" data-testid="select-file-source"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="start">Planning model's figures</SelectItem>{plans.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.name}</SelectItem>)}</SelectContent>
              </Select>
              <Button type="button" variant="outline" onClick={() => download.mutate()} disabled={download.isPending} data-testid="button-download-file"><Download className="mr-1 h-4 w-4" />Download file</Button>
            </div>
          </section>
          <section className="space-y-2">
            <h3 className={step}>2. Choose the filled-in file</h3>
            <input ref={box} type="file" accept=".xlsx" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) check.mutate(f); }} data-testid="input-budget-file" />
            <div className="flex min-w-0 flex-wrap items-center gap-2"><Button type="button" variant="outline" onClick={() => box.current?.click()} disabled={check.isPending} data-testid="button-choose-file"><FileSpreadsheet className="mr-1 h-4 w-4" />{check.isPending ? "Checking…" : file ? "Choose another file" : "Choose file"}</Button>{file && <span className="min-w-0 break-all text-sm text-muted-foreground">{file.name}</span>}</div>
            {check.error && <p className="text-sm text-destructive">{errText(check.error)}</p>}
            {!!c?.problems.length && (
              <div className="rounded-md border border-destructive p-3 text-sm" data-testid="list-file-problems">
                <p className="font-medium">{c.problems.length === 1 ? "One thing" : `${c.problems.length} things`} to correct, then choose the file again</p>
                <ul className="mt-2 max-h-52 list-disc space-y-1 overflow-y-auto pl-5">{c.problems.slice(0, 50).map((x, i) => <li key={i}>{x}</li>)}</ul>
                {c.problems.length > 50 && <p className="mt-2 text-muted-foreground">And {c.problems.length - 50} more.</p>}
              </div>
            )}
          </section>
          {p && (
            <section className="space-y-3" data-testid="section-file-preview">
              <h3 className={step}>3. Check and create the draft</h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-border p-3 text-sm sm:grid-cols-3">
                {([["Budget starts", monthName(p.startMonth)], ["Hotel opens", monthName(p.openingMonth)], [`People, ${monthName(addMonths(p.startMonth, 11))}`, p.people.toLocaleString("en-KE")], [`Income, ${p.startMonth.slice(0, 4)}`, formatKES(p.income)], [`Operating profit, ${p.startMonth.slice(0, 4)}`, formatKES(p.ebitda)], [`Net profit, ${p.startMonth.slice(0, 4)}`, formatKES(p.profit)], [`Cash after loan, ${p.startMonth.slice(0, 4)}`, formatKES(p.cash)], ["Monthly values set", p.monthly.toLocaleString("en-KE")], ["Amounts by hand", p.byHand.toLocaleString("en-KE")]]).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}
              </dl>
              <div className="space-y-1.5"><Label htmlFor="upload-name">Name<Req /></Label><Input id="upload-name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="input-upload-name" /></div>
            </section>
          )}
        </div>
        {p && <DialogFooter><Button onClick={() => create.mutate()} disabled={!name.trim() || create.isPending || check.isPending} data-testid="button-create-from-file">{create.isPending ? "Creating…" : "Create draft"}</Button></DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}
