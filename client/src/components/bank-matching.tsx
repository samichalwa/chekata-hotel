import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, FileSpreadsheet, FileText, Trash2, Upload } from "lucide-react";
import { Req } from "@/components/required";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatDate, formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { STATEMENT_COLUMNS, type AppEntry, type BankLine, type Matching, type StatementColumn, type StatementMap, type StatementPreview } from "@shared/bank-matching";

const asText = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error("The file couldn't be opened.")); r.readAsDataURL(f); });
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const r2 = (x: number) => Math.round(x * 100) / 100;
const signed = (a: number) => !a ? formatKES(0) : `${a < 0 ? "−" : "+"}${formatKES(Math.abs(a))}`;
const HOW = { code: "Matched on code", person: "Matched by", recorded: "Recorded by" } as const;

function UploadDialog({ base, onClose, onSaved }: { base: string; onClose: () => void; onSaved: (added: number) => void }) {
  const { toast } = useToast(), box = useRef<HTMLInputElement>(null), [file, setFile] = useState<{ fileName: string; dataBase64: string } | null>(null), [map, setMap] = useState<StatementMap | null>(null);
  const read = useMutation({
    mutationFn: async (v: { file: { fileName: string; dataBase64: string }; map: StatementMap | null }) => (await (await apiRequest("POST", `${base}/statement`, { ...v.file, map: v.map })).json()) as StatementPreview,
    onSuccess: (p) => setMap(p.map),
  });
  const save = useMutation({
    mutationFn: async () => (await (await apiRequest("POST", `${base}/statement`, { ...file!, map, save: true })).json()) as { added: number },
    onSuccess: (r) => onSaved(r.added), onError: (e) => toast({ title: "Statement not added", description: errText(e), variant: "destructive" }),
  });
  const pick = async (f: File) => { if (f.size > 8 * 1024 * 1024) return toast({ title: "The file is larger than 8 MB", variant: "destructive" }); const x = { fileName: f.name, dataBase64: await asText(f) }; setFile(x); read.mutate({ file: x, map: null }); };
  const p = read.data, change = (k: StatementColumn, h: string) => { const next = { ...map, [k]: h === "none" ? undefined : h }; setMap(next); read.mutate({ file: file!, map: next }); };
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-2xl">
    <DialogHeader><DialogTitle>Upload a statement</DialogTitle><DialogDescription>Excel (.xlsx) or CSV from the bank or M-Pesa. Lines already in the app are not added again.</DialogDescription></DialogHeader>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-0.5">
      <input ref={box} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pick(f); }} data-testid="input-statement-file" />
      <div className="flex min-w-0 flex-wrap items-center gap-2"><Button type="button" variant="outline" disabled={read.isPending} onClick={() => box.current?.click()} data-testid="button-choose-statement"><FileSpreadsheet className="mr-1 h-4 w-4" />Choose file</Button><span className="min-w-0 break-all text-sm text-muted-foreground">{file?.fileName ?? "No file chosen"}</span></div>
      {read.error && <p className="text-sm text-destructive">{errText(read.error)}</p>}
      {p && map && <>
        <section className="space-y-2"><h3 className="text-sm font-semibold">Columns in the file</h3><div className="grid gap-2 sm:grid-cols-2">{(Object.keys(STATEMENT_COLUMNS) as StatementColumn[]).map((k) => <div key={k} className="space-y-1"><Label htmlFor={`col-${k}`}>{STATEMENT_COLUMNS[k]}{k === "date" && <Req />}</Label>
          <Select value={map[k] ?? "none"} onValueChange={(v) => change(k, v)}><SelectTrigger id={`col-${k}`} data-testid={`select-col-${k}`}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Not in the file</SelectItem>{p.headers.map((h) => <SelectItem key={h} value={h}>{h}</SelectItem>)}</SelectContent></Select></div>)}</div></section>
        {p.problem ? <p className="text-sm text-destructive">{p.problem}</p> : <section className="space-y-2"><p className="text-sm" data-testid="text-statement-found">{p.total} lines, {formatDate(p.from!)} to {formatDate(p.to!)}. {p.added === p.total ? "All are new." : `${p.added} are new.`} The first ones are below. Check that they are right.</p>
          <ul className="divide-y divide-border rounded-md border border-border text-sm">{p.lines.map((l, i) => <li key={i} className="flex justify-between gap-3 px-3 py-2"><span className="min-w-0"><span className="font-medium">{formatDate(l.date)}</span>{l.reference ? `, ${l.reference}` : ""}<span className="block break-words text-xs text-muted-foreground">{l.details}</span></span><span className="shrink-0 text-right tabular-nums">{signed(l.amount)}{l.balance !== null && <span className="block text-xs text-muted-foreground">Balance {formatKES(l.balance)}</span>}</span></li>)}</ul></section>}
      </>}
    </div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!p || !!p.problem || !p.added || read.isPending || save.isPending} onClick={() => save.mutate()} data-testid="button-statement-save">{p?.added ? `Add ${p.added} line${p.added === 1 ? "" : "s"}` : "Add"}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function ChooseDialog({ line, entries, busy, onClose, onMatch }: { line: BankLine; entries: AppEntry[]; busy: boolean; onClose: () => void; onMatch: (ids: number[]) => void }) {
  const [on, setOn] = useState<number[]>(line.sameCode ? [line.sameCode.id] : []), [find, setFind] = useState(""), t = r2(entries.filter((e) => on.includes(e.id)).reduce((x, e) => x + e.amount, 0));
  const list = entries.filter((e) => !find.trim() || `${e.text} ${e.number} ${e.amount} ${e.date}`.toLowerCase().includes(find.trim().toLowerCase()));
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-xl"><DialogHeader><DialogTitle>Match with the app</DialogTitle><DialogDescription>Tick the payments that make up {signed(line.amount)} on {formatDate(line.date)}.</DialogDescription></DialogHeader>
    <Input placeholder="Search name, code or amount" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search" />
    <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">{list.map((e) => <li key={e.id}><label className="flex cursor-pointer items-start gap-3 px-3 py-2"><Checkbox className="mt-0.5" checked={on.includes(e.id)} onCheckedChange={(x) => setOn(x ? [...on, e.id] : on.filter((i) => i !== e.id))} data-testid={`check-entry-${e.id}`} /><span className="min-w-0 flex-1 break-words">{e.text}<span className="block text-xs text-muted-foreground">{formatDate(e.date)}, {e.number}</span></span><span className="shrink-0 tabular-nums">{signed(e.amount)}</span></label></li>)}{!list.length && <li className="p-4 text-muted-foreground">Nothing in the app is waiting to be matched.</li>}</ul>
    <p className="text-sm">Chosen: <span className="font-semibold tabular-nums">{signed(t)}</span>{t !== line.amount && on.length > 0 ? `. It must come to ${signed(line.amount)}.` : ""}</p>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || t !== line.amount || !on.length} onClick={() => onMatch(on)} data-testid="button-match-save">Match</Button></DialogFooter></DialogContent></Dialog>;
}

function RecordDialog({ line, accounts, busy, onClose, onSave }: { line: BankLine; accounts: Matching["accounts"]; busy: boolean; onClose: () => void; onSave: (v: { accountId: number; description: string }) => void }) {
  const [account, setAccount] = useState(""), [text, setText] = useState(line.details.slice(0, 200));
  return <Dialog open onOpenChange={(o) => !o && onClose()}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>Record in the app</DialogTitle><DialogDescription>{signed(line.amount)} on {formatDate(line.date)}{line.reference ? `, ${line.reference}` : ""}. {line.amount > 0 ? "For a customer's payment, record it on the customer's bill or booking with this code instead. It then matches here by itself." : "Use this for bank charges and other money out that has no voucher."}</DialogDescription></DialogHeader>
    <div className="space-y-3"><div className="space-y-1"><Label htmlFor="rd-account">Account<Req /></Label><Select value={account} onValueChange={setAccount}><SelectTrigger id="rd-account" data-testid="select-record-account"><SelectValue placeholder="Choose the account" /></SelectTrigger><SelectContent>{accounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} {a.name}</SelectItem>)}</SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="rd-text">Description<Req /></Label><Input id="rd-text" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} data-testid="input-record-text" /></div></div>
    <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy || !account || text.trim().length < 3} onClick={() => onSave({ accountId: Number(account), description: text })} data-testid="button-record-save">Record</Button></DialogFooter></DialogContent></Dialog>;
}

/** One account: its statement beside what the app holds, month by month. */
export function BankMatching({ accountId, name, onBack }: { accountId: number; name: string; onBack: () => void }) {
  const base = `/api/finance/bank-accounts/${accountId}/matching`, { data: user } = useCurrentUser(), can = may(user, "FIN008"), { toast } = useToast();
  const [month, setMonth] = useState(""), [show, setShow] = useState<"open" | "matched">("open"), [open, setOpen] = useState<{ what: "choose" | "record"; line: BankLine } | null>(null), [upload, setUpload] = useState(false);
  const url = `${base}${month ? `?month=${month}` : ""}`, q = useQuery<Matching>({ queryKey: [url] }), m = q.data;
  const act = useMutation({
    mutationFn: async (v: { method?: string; path: string; body?: unknown; ok: string }) => { await apiRequest(v.method ?? "POST", `${base}/${v.path}`, v.body ?? {}); return v.ok; },
    onSuccess: (ok) => { setOpen(null); refresh(); toast({ title: ok }); }, onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const refresh = () => queryClient.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith(base) });
  const head = <div className="flex flex-wrap items-center justify-between gap-2"><div className="flex min-w-0 items-center gap-2"><Button size="icon" variant="ghost" title="Back to bank accounts" aria-label="Back to bank accounts" onClick={onBack}><ArrowLeft className="h-4 w-4" /></Button><h2 className="min-w-0 text-lg font-semibold">{name}</h2></div>
    <div className="flex flex-wrap gap-2">{m?.month && <Select value={m.month} onValueChange={setMonth}><SelectTrigger className="w-44" aria-label="Month" data-testid="select-match-month"><SelectValue /></SelectTrigger><SelectContent>{m.months.map((x) => <SelectItem key={x.month} value={x.month}>{monthName(x.month)}{x.complete ? " (complete)" : ""}</SelectItem>)}</SelectContent></Select>}
      {can && <Button onClick={() => setUpload(true)} data-testid="button-upload-statement"><Upload className="mr-1 h-4 w-4" />Upload statement</Button>}</div></div>;
  const dialogs = upload && <UploadDialog base={base} onClose={() => setUpload(false)} onSaved={(n) => { setUpload(false); setMonth(""); refresh(); toast({ title: `${n} statement line${n === 1 ? "" : "s"} added` }); }} />;
  if (!m) return <div className="space-y-4">{head}<Card className={`p-6 text-sm ${q.error ? "text-destructive" : "text-muted-foreground"}`}>{q.error ? errText(q.error) : "Loading…"}</Card></div>;
  if (!m.month) return <div className="space-y-4">{head}<Card className="p-6 text-center text-sm text-muted-foreground">No statement has been uploaded for this account yet.</Card>{dialogs}</div>;
  const f = m.figures, waiting = m.lines.filter((l) => !l.how), matched = m.lines.filter((l) => l.how), free = m.missingInBank, edit = can && !m.complete, startGap = f.startStatement === null ? 0 : r2(f.startStatement - f.startApp);
  const fig = (label: string, v: string, bad = false) => <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className={`font-semibold tabular-nums ${bad ? "text-destructive" : ""}`}>{v}</dd></div>;
  const row = (l: BankLine) => <li key={l.id} className="space-y-2 px-4 py-3 text-sm" data-testid={`row-line-${l.id}`}>
    <div className="flex justify-between gap-3"><span className="min-w-0"><span className="font-medium">{formatDate(l.date)}</span>{l.reference ? `, ${l.reference}` : ""}<span className="block break-words text-xs text-muted-foreground">{l.details}</span></span><span className="shrink-0 font-medium tabular-nums">{signed(l.amount)}</span></div>
    {l.how && <p className="text-xs text-muted-foreground">{HOW[l.how]}{l.how === "code" ? "" : ` ${l.by}`}: {l.entries.map((e) => `${e.text} (${formatDate(e.date)})`).join("; ")}</p>}
    {l.suggestion && <p className="rounded-md bg-muted px-3 py-2">Same amount in the app: {l.suggestion.text}, {formatDate(l.suggestion.date)}</p>}
    {l.sameCode && <p className="rounded-md bg-muted px-3 py-2">Same code in the app, but for {formatKES(Math.abs(l.sameCode.amount))}: {l.sameCode.text}</p>}
    {edit && <div className="flex flex-wrap gap-2">{!l.how ? <>{l.suggestion && <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ path: "match", body: { lineId: l.id, entryIds: [l.suggestion!.id] }, ok: "Matched" })} data-testid={`button-confirm-${l.id}`}>Yes, same payment</Button>}
      <Button size="sm" variant="outline" onClick={() => setOpen({ what: "choose", line: l })} data-testid={`button-choose-${l.id}`}>Choose match</Button><Button size="sm" variant="outline" onClick={() => setOpen({ what: "record", line: l })} data-testid={`button-record-${l.id}`}>Record in the app</Button></>
      : l.how !== "recorded" && <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ path: "unmatch", body: { lineId: l.id }, ok: "Match removed" })} data-testid={`button-unmatch-${l.id}`}>Remove match</Button>}</div>}</li>;
  return <div className="space-y-4">{head}
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2"><h3 className="text-base font-semibold">{monthName(m.month)}</h3><Badge variant={m.complete ? "secondary" : "default"}>{m.complete ? "Complete" : "In progress"}</Badge>{m.complete && <span className="text-sm text-muted-foreground">by {m.complete.by}</span>}</div>
      {m.note && <p className="text-sm text-muted-foreground">{m.note}</p>}
      <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-5">{fig("Balance in the app", formatKES(f.app))}{fig("Not at the bank yet", formatKES(f.notAtBank))}{fig("Not in the app", formatKES(f.notInApp))}{fig("Balance on the statement", f.statement === null ? "Not shown" : formatKES(f.statement))}{fig("Difference", f.difference === null ? "Not known" : f.difference ? formatKES(f.difference) : "None", !!f.difference)}</dl>
      {!!f.difference && !!startGap && <p className="text-sm">The statement starts at {formatKES(f.startStatement!)}, but the app had {formatKES(f.startApp)} on that day. Correct the Opening balance of this account by {signed(startGap)} with Edit in the list of bank accounts.</p>}
      <div className="flex flex-wrap gap-2">{edit && <Button disabled={act.isPending || waiting.length > 0 || f.difference !== 0} onClick={() => act.mutate({ path: "complete", body: { month: m.month }, ok: `${monthName(m.month!)} is complete` })} data-testid="button-complete-month">Mark month complete</Button>}{can && m.complete && <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate({ path: "reopen", body: { month: m.month }, ok: "Month reopened" })} data-testid="button-reopen-month">Reopen month</Button>}
        <Button variant="outline" asChild><a href={`${base}/report?month=${m.month}`} target="_blank" rel="noopener noreferrer"><FileText className="mr-1 h-4 w-4" />Report</a></Button></div>
      {edit && (waiting.length > 0 || f.difference !== 0) && <p className="text-xs text-muted-foreground">The month can be marked complete when every statement line is matched and there is no difference.</p>}
    </Card>
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <Card><div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-border px-4 py-2"><h3 className="text-base font-semibold">On the statement</h3><div className="flex gap-1"><Button size="sm" variant={show === "open" ? "default" : "outline"} onClick={() => setShow("open")} data-testid="button-show-open">Not matched ({waiting.length})</Button><Button size="sm" variant={show === "matched" ? "default" : "outline"} onClick={() => setShow("matched")} data-testid="button-show-matched">Matched ({matched.length})</Button></div></div>
        <ul className="divide-y divide-border">{(show === "open" ? waiting : matched).map(row)}{!(show === "open" ? waiting : matched).length && <li className="p-4 text-sm text-muted-foreground">{show === "open" ? "Every line is matched." : "Nothing is matched yet."}</li>}</ul></Card>
      <Card><h3 className="border-b border-card-border px-4 py-3 text-base font-semibold">In the app, not at the bank ({free.length})</h3>
        <ul className="divide-y divide-border">{free.map((e) => <li key={e.id} className="flex justify-between gap-3 px-4 py-3 text-sm"><span className="min-w-0 break-words">{e.text}<span className="block text-xs text-muted-foreground">{formatDate(e.date)}, {e.number}</span></span><span className="shrink-0 font-medium tabular-nums">{signed(e.amount)}</span></li>)}{!free.length && <li className="p-4 text-sm text-muted-foreground">Everything in the app is at the bank.</li>}</ul></Card>
    </div>
    <Card><h3 className="border-b border-card-border px-4 py-2 text-base font-semibold">Statements uploaded</h3><ul className="divide-y divide-border">{m.uploads.map((u) => <li key={u.id} className="flex items-center gap-2 px-4 py-2 text-sm"><span className="min-w-0 flex-1 break-words">{u.name}<span className="block text-xs text-muted-foreground">{u.lines} lines, {u.by}, {formatDate(new Date(u.at).toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }))}</span></span>{can && <Button size="icon" variant="ghost" title="Remove" aria-label={`Remove ${u.name}`} disabled={act.isPending} onClick={() => window.confirm(`Remove ${u.name}? Its lines and matches are removed.`) && act.mutate({ method: "DELETE", path: `uploads/${u.id}`, ok: "Statement removed" })}><Trash2 className="h-4 w-4" /></Button>}</li>)}</ul></Card>
    {dialogs}
    {open?.what === "choose" && <ChooseDialog line={open.line} entries={free.filter((e) => Math.sign(e.amount) === Math.sign(open.line.amount))} busy={act.isPending} onClose={() => setOpen(null)} onMatch={(ids) => act.mutate({ path: "match", body: { lineId: open.line.id, entryIds: ids }, ok: "Matched" })} />}
    {open?.what === "record" && <RecordDialog line={open.line} accounts={m.accounts} busy={act.isPending} onClose={() => setOpen(null)} onSave={(v) => act.mutate({ path: "record", body: { lineId: open.line.id, ...v }, ok: "Recorded and matched" })} />}
  </div>;
}
