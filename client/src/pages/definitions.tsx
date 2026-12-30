import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ACTION_CODES, screenAt } from "@shared/access-codes";
import type { Named } from "@shared/access-types";
import type { DefinitionListItem } from "@shared/schema";
import { PrefixPicker, found, refreshAccess, useRegister } from "@/components/access/parts";
import { DownloadExcel } from "@/components/report-period";
import { PageHeader } from "@/components/stat-card";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { apiRequest, queryClient } from "@/lib/queryClient";
import NotFound from "@/pages/not-found";

/** Address → what it lists: a set of access codes, or one lookup list. */
const CODES: Record<string, "areas" | "permissions" | "prefixes"> = { "access-codes": "areas", "permission-codes": "permissions", prefixes: "prefixes" };
const LISTS: Record<string, string> = {
  "item-categories": "inventory_category", units: "unit_of_measure", "store-types": "store_type", "supplier-categories": "supplier_category", "cost-centres": "cost_centre", "income-streams": "income_stream",
  "attendance-statuses": "attendance_status", "shift-codes": "shift_code", "attendance-leave-types": "leave_type",
};

export default function DefinitionsPage() {
  const [location] = useLocation(), { data: user } = useCurrentUser(), page = location.split("/")[2], screen = screenAt(location);
  if (!screen || !(CODES[page] || LISTS[page])) return <NotFound />;
  const canEdit = may(user, ACTION_CODES.find((a) => a.screen === screen.code)!.code);
  return (
    <div className="w-full space-y-4 p-4 sm:p-6">
      <PageHeader title={screen.name} />
      {CODES[page] ? <CodeList key={page} kind={CODES[page]} canEdit={canEdit} /> : <LookupList key={page} listKey={LISTS[page]} canEdit={canEdit} />}
    </div>
  );
}

function CodeList({ kind, canEdit }: { kind: "areas" | "permissions" | "prefixes"; canEdit: boolean }) {
  const { register } = useRegister(), { toast } = useToast(), [prefix, setPrefix] = useState("GEN"), [search, setSearch] = useState(""), [edit, setEdit] = useState<Named | null>(null);
  const all: Named[] = (kind === "permissions" ? register?.codes.map((c) => ({ ...c, description: c.description || c.definition })) : register?.[kind]) ?? [], rows = all.filter((c) => (search.trim() ? found(search, c.code, c.name) : kind !== "permissions" || c.code.startsWith(prefix)));
  const save = useMutation({
    mutationFn: async (c: Named) => { await apiRequest("PUT", `/api/access/names/${kind}/${c.code}`, { name: c.name, description: c.description }); },
    onSuccess: async () => { await refreshAccess(); setEdit(null); toast({ title: "Name saved" }); }, onError: (e) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });
  return (
    <Card>
      <div className="space-y-3 border-b border-border p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2"><Input className="w-full sm:w-64" placeholder="Search by code or name" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-codes" />{kind === "permissions" && <div className="sm:ml-auto"><DownloadExcel href="/api/access/permission-codes/export" /></div>}</div>
        {kind === "permissions" && !search.trim() && <PrefixPicker value={prefix} onPick={setPrefix} />}
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Description</TableHead>{canEdit && <TableHead className="text-right">Actions</TableHead>}</TableRow></TableHeader>
        <TableBody>
          {rows.map((c) => <TableRow key={c.code} data-testid={`row-name-${c.code}`}><TableCell className="font-mono">{c.code}</TableCell><TableCell>{c.name}</TableCell><TableCell className="text-muted-foreground">{c.description}</TableCell>
            {canEdit && <TableCell className="text-right"><Button size="icon" variant="ghost" title="Edit" onClick={() => setEdit({ code: c.code, name: c.name, description: c.description })} data-testid={`button-edit-name-${c.code}`}><Pencil className="h-4 w-4" /></Button></TableCell>}</TableRow>)}
          {register && !rows.length && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No code or name matches.</TableCell></TableRow>}
        </TableBody>
      </Table>
      <Dialog open={!!edit} onOpenChange={(o) => { if (!o) setEdit(null); }}>{edit && <DialogContent>
        <DialogHeader><DialogTitle>Edit {edit.code}</DialogTitle><DialogDescription>The code stays the same. Menu names don't change.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor="code-name">Name<Req /></Label><Input id="code-name" value={edit.name} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} data-testid="input-code-name" /></div>
          <div><Label htmlFor="code-about">Description (optional)</Label><Input id="code-about" value={edit.description} maxLength={200} onChange={(e) => setEdit({ ...edit, description: e.target.value })} data-testid="input-code-description" /></div>
        </div>
        <DialogFooter><Button disabled={save.isPending || edit.name.trim().length < 2} onClick={() => save.mutate(edit)} data-testid="button-save-name">Save</Button></DialogFooter>
      </DialogContent>}</Dialog>
    </Card>
  );
}

type Option = { id: number | null; code: string; label: string; active: boolean; description: string; accountIds: number[]; expenseAccountId: number | null; payableAccountId: number | null };
type Account = { id: number; code: string; name: string; under: string | null; used: string | null };
type Accounts = { options: Account[]; payable: Account[]; mapped: Record<string, number[]>; names: Record<string, string>; receipts?: string[]; fallback?: number | null };
const NEW: Option = { id: null, code: "", label: "", active: true, description: "", accountIds: [], expenseAccountId: null, payableAccountId: null };
const ACCOUNT_HEAD: Record<string, string> = { income_stream: "Income GL account", cost_centre: "Expense GL accounts", supplier_category: "GL accounts" };

/** One Finance account from the list, with its main account under it. */
function AccountPick({ id, label, list, value, now, onChange, required, none, hint }: { id: string; label: string; list: Account[]; value: number | null; now?: string; onChange: (id: number | null) => void; required?: boolean; none: string; hint?: string }) {
  return (
    <div className="space-y-1.5"><Label htmlFor={id}>{label}{required && <Req />}</Label>
      <Select value={value ? String(value) : required ? "" : "none"} onValueChange={(v) => onChange(v === "none" ? null : Number(v))}>
        <SelectTrigger id={id} data-testid={`select-${id}`}><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>
          {!required && <SelectItem value="none">{none}</SelectItem>}
          {value && !list.some((a) => a.id === value) ? <SelectItem value={String(value)}>{now ?? `Account ${value}`}</SelectItem> : null}
          {list.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} · {a.name}{a.under ? ` (under ${a.under})` : ""}</SelectItem>)}
        </SelectContent>
      </Select>{hint && <p className="text-xs text-muted-foreground">{hint}</p>}</div>
  );
}

/** The expense accounts of a cost centre. An account has one usual cost centre, so ticking it here moves it. */
function AccountTicks({ list, value, code, names, onChange }: { list: Account[]; value: number[]; code: string; names: (code: string) => string; onChange: (ids: number[]) => void }) {
  const [find, setFind] = useState(""), rows = list.filter((a) => found(find, a.code, a.name)).sort((a, b) => Number(value.includes(b.id)) - Number(value.includes(a.id)) || a.code.localeCompare(b.code));
  return (
    <div className="space-y-1.5"><Label htmlFor="option-accounts">Expense GL accounts ({value.length} chosen)</Label>
      <Input id="option-accounts" placeholder="Search by code or name" value={find} onChange={(e) => setFind(e.target.value)} data-testid="input-find-account" />
      <div className="max-h-52 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {rows.map((a) => <label key={a.id} className="flex cursor-pointer items-start gap-2 px-3 py-2 text-sm"><Checkbox className="mt-0.5" checked={value.includes(a.id)} onCheckedChange={(on) => onChange(on ? [...value, a.id] : value.filter((x) => x !== a.id))} data-testid={`check-account-${a.code}`} />
          <span className="min-w-0">{a.code} · {a.name}{a.used && a.used !== code && <span className="block text-xs text-muted-foreground">{value.includes(a.id) ? "Moves from" : "Now under"} {names(a.used)}</span>}</span></label>)}
        {!rows.length && <p className="px-3 py-4 text-center text-sm text-muted-foreground">No account matches.</p>}
      </div>
      <p className="text-xs text-muted-foreground">These accounts fill in this cost centre by themselves when used.</p></div>
  );
}

function LookupList({ listKey, canEdit }: { listKey: string; canEdit: boolean }) {
  const { toast } = useToast(), url = `/api/admin/definitions/${listKey}/items`, { data, isLoading, error } = useQuery<DefinitionListItem[]>({ queryKey: [url], refetchOnMount: "always" });
  const [form, setForm] = useState<Option | null>(null), [gone, setGone] = useState<DefinitionListItem | null>(null), items = [...(data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const mapped = !!ACCOUNT_HEAD[listKey], { data: acc } = useQuery<Accounts>({ queryKey: [`${url}/accounts`], enabled: mapped, refetchOnMount: "always" });
  const nameOf = (id: number | null | undefined) => (id ? acc?.names[id] ?? `Account ${id}` : null), needed = listKey === "income_stream" && !!form && !!acc?.receipts?.includes(form.code);
  const accountsOf = (i: DefinitionListItem): string[] => listKey === "supplier_category" ? [i.expenseAccountId ? `Expense: ${nameOf(i.expenseAccountId)}` : "", i.payableAccountId ? `Payable: ${nameOf(i.payableAccountId)}` : ""].filter(Boolean) : (acc?.mapped[i.code] ?? []).map((id) => nameOf(id)!);
  const usual = (code: string) => (acc?.receipts?.includes(code) && acc.fallback ? `${nameOf(acc.fallback)} (usual account)` : "Not set");
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(admin\/)?definitions/.test(String(q.queryKey[0])) });
  const oops = (e: unknown) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); };
  const save = useMutation({
    mutationFn: async (o: Option) => { const more = { description: o.description.trim() || null, ...(listKey === "supplier_category" ? { expenseAccountId: o.expenseAccountId, payableAccountId: o.payableAccountId } : mapped && acc ? { accountIds: o.accountIds } : {}) }; await (o.id === null ? apiRequest("POST", url, { code: o.code.trim(), label: o.label.trim(), ...more, sortOrder: Math.max(-1, ...items.map((i) => i.sortOrder)) + 1, active: 1 }) : apiRequest("PATCH", `/api/admin/definitions/items/${o.id}?list=${listKey}`, { label: o.label.trim(), ...more, active: o.active ? 1 : 0 })); },
    onSuccess: async () => { await refresh(); setForm(null); toast({ title: "Saved" }); }, onError: oops,
  });
  const remove = useMutation({ mutationFn: async (id: number) => { await apiRequest("DELETE", `/api/admin/definitions/items/${id}?list=${listKey}`); }, onSuccess: async () => { await refresh(); setGone(null); toast({ title: "Deleted" }); }, onError: (e) => { setGone(null); oops(e); } });
  return (
    <Card className={mapped ? "" : "max-w-4xl"}>
      {canEdit && <div className="flex justify-end border-b border-border p-3"><Button size="sm" onClick={() => setForm(NEW)} data-testid="button-add-option"><Plus className="mr-1 h-4 w-4" />Add</Button></div>}
      <Table>
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Description</TableHead>{mapped && <TableHead>{ACCOUNT_HEAD[listKey]}</TableHead>}<TableHead>Status</TableHead>{canEdit && <TableHead className="text-right">Actions</TableHead>}</TableRow></TableHeader>
        <TableBody>
          {items.map((i) => <TableRow key={i.id} data-testid={`row-option-${i.id}`}><TableCell className="font-mono">{i.code}</TableCell><TableCell className="font-medium">{i.label}</TableCell><TableCell className="min-w-[10rem] text-muted-foreground">{i.description || "—"}</TableCell>{mapped && <TableCell className="min-w-[12rem]" data-testid={`text-accounts-${i.code}`}>{!acc ? "…" : accountsOf(i).length ? <div>{accountsOf(i).map((x) => <div key={x}>{x}</div>)}</div> : <span className="text-muted-foreground">{usual(i.code)}</span>}</TableCell>}<TableCell><Badge variant={i.active ? "secondary" : "outline"}>{i.active ? "Active" : "Off"}</Badge></TableCell>
            {canEdit && <TableCell className="text-right"><div className="flex justify-end gap-1">
              <Button size="icon" variant="ghost" title="Edit" onClick={() => setForm({ id: i.id, code: i.code, label: i.label, active: !!i.active, description: i.description ?? "", accountIds: acc?.mapped[i.code] ?? [], expenseAccountId: i.expenseAccountId ?? null, payableAccountId: i.payableAccountId ?? null })} disabled={mapped && !acc} data-testid={`button-edit-option-${i.id}`}><Pencil className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" title="Delete" onClick={() => setGone(i)} data-testid={`button-delete-option-${i.id}`}><Trash2 className="h-4 w-4" /></Button></div></TableCell>}</TableRow>)}
          {!isLoading && !items.length && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{error ? errText(error) : "Nothing here yet."}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <Dialog open={!!form} onOpenChange={(o) => { if (!o) setForm(null); }}>{form && <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{form.id === null ? "Add" : `Edit ${items.find((i) => i.id === form.id)?.label ?? form.code}`}</DialogTitle><DialogDescription>{form.id === null ? "The code can't be changed later." : "Records already using it keep it."}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {form.id === null && <div><Label htmlFor="option-code">Code<Req /></Label><Input id="option-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} data-testid="input-option-code" /></div>}
          <div><Label htmlFor="option-name">Name<Req /></Label><Input id="option-name" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} data-testid="input-option-name" /></div>
          <div><Label htmlFor="option-about">Description (optional)</Label><Input id="option-about" value={form.description} maxLength={200} onChange={(e) => setForm({ ...form, description: e.target.value })} data-testid="input-option-description" /></div>
          {acc && listKey === "income_stream" && <AccountPick id="income-account" label="Income GL account" list={acc.options} value={form.accountIds[0] ?? null} now={nameOf(form.accountIds[0]) ?? undefined} required={needed} none="Not set" onChange={(id) => setForm({ ...form, accountIds: id ? [id] : [] })} hint={needed ? "Money received for this stream posts here from now on." : undefined} />}
          {acc && listKey === "cost_centre" && <AccountTicks list={acc.options} value={form.accountIds} code={form.code} names={(c) => items.find((i) => i.code === c)?.label ?? c} onChange={(accountIds) => setForm({ ...form, accountIds })} />}
          {acc && listKey === "supplier_category" && <>
            <AccountPick id="category-expense" label="Expense / purchase account" list={acc.options} value={form.expenseAccountId} now={nameOf(form.expenseAccountId) ?? undefined} none="Not set" onChange={(expenseAccountId) => setForm({ ...form, expenseAccountId })} hint="Used for suppliers of this category that have no account of their own." />
            <AccountPick id="category-payable" label="Accounts payable account" list={acc.payable} value={form.payableAccountId} now={nameOf(form.payableAccountId) ?? undefined} none="Usual payable account" onChange={(payableAccountId) => setForm({ ...form, payableAccountId })} /></>}
          {form.id !== null && <label className="flex items-center gap-2 text-sm"><Switch checked={form.active} onCheckedChange={(active) => setForm({ ...form, active })} data-testid="switch-option-active" />Active. When off, it isn't offered on new records.</label>}
        </div>
        <DialogFooter><Button disabled={save.isPending || !form.label.trim() || !form.code.trim() || (needed && !!acc && !form.accountIds.length)} onClick={() => save.mutate(form)} data-testid="button-save-option">Save</Button></DialogFooter>
      </DialogContent>}</Dialog>
      <AlertDialog open={!!gone} onOpenChange={(o) => { if (!o) setGone(null); }}><AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete {gone?.label}?</AlertDialogTitle><AlertDialogDescription>If records already use it, switch it off instead: use Edit.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => gone && remove.mutate(gone.id)} data-testid="button-confirm-delete-option">Delete</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent></AlertDialog>
    </Card>
  );
}
