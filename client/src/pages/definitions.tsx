import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { ACTION_CODES, screenAt } from "@shared/access-codes";
import type { Named } from "@shared/access-types";
import type { DefinitionListItem } from "@shared/schema";
import { PrefixPicker, found, refreshAccess, useRegister } from "@/components/access/parts";
import { PageHeader } from "@/components/stat-card";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  const all: Named[] = (kind === "permissions" ? register?.codes : register?.[kind]) ?? [], rows = all.filter((c) => (search.trim() ? found(search, c.code, c.name) : kind !== "permissions" || c.code.startsWith(prefix)));
  const save = useMutation({
    mutationFn: async (c: Named) => { await apiRequest("PUT", `/api/access/names/${kind}/${c.code}`, { name: c.name, description: c.description }); },
    onSuccess: async () => { await refreshAccess(); setEdit(null); toast({ title: "Name saved" }); }, onError: (e) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });
  return (
    <Card>
      <div className="space-y-3 border-b border-border p-3 sm:p-4">
        <Input className="w-full sm:w-64" placeholder="Search by code or name" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-codes" />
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

type Option = { id: number | null; code: string; label: string; active: boolean };
function LookupList({ listKey, canEdit }: { listKey: string; canEdit: boolean }) {
  const { toast } = useToast(), url = `/api/admin/definitions/${listKey}/items`, { data, isLoading, error } = useQuery<DefinitionListItem[]>({ queryKey: [url], refetchOnMount: "always" });
  const [form, setForm] = useState<Option | null>(null), [gone, setGone] = useState<DefinitionListItem | null>(null), items = [...(data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(admin\/)?definitions/.test(String(q.queryKey[0])) });
  const oops = (e: unknown) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); };
  const save = useMutation({
    mutationFn: async (o: Option) => { await (o.id === null ? apiRequest("POST", url, { code: o.code.trim(), label: o.label.trim(), sortOrder: Math.max(-1, ...items.map((i) => i.sortOrder)) + 1, active: 1 }) : apiRequest("PATCH", `/api/admin/definitions/items/${o.id}?list=${listKey}`, { label: o.label.trim(), active: o.active ? 1 : 0 })); },
    onSuccess: async () => { await refresh(); setForm(null); toast({ title: "Saved" }); }, onError: oops,
  });
  const remove = useMutation({ mutationFn: async (id: number) => { await apiRequest("DELETE", `/api/admin/definitions/items/${id}?list=${listKey}`); }, onSuccess: async () => { await refresh(); setGone(null); toast({ title: "Deleted" }); }, onError: (e) => { setGone(null); oops(e); } });
  return (
    <Card className="max-w-3xl">
      {canEdit && <div className="flex justify-end border-b border-border p-3"><Button size="sm" onClick={() => setForm({ id: null, code: "", label: "", active: true })} data-testid="button-add-option"><Plus className="mr-1 h-4 w-4" />Add</Button></div>}
      <Table>
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Status</TableHead>{canEdit && <TableHead className="text-right">Actions</TableHead>}</TableRow></TableHeader>
        <TableBody>
          {items.map((i) => <TableRow key={i.id} data-testid={`row-option-${i.id}`}><TableCell className="font-mono">{i.code}</TableCell><TableCell>{i.label}</TableCell><TableCell><Badge variant={i.active ? "secondary" : "outline"}>{i.active ? "Active" : "Off"}</Badge></TableCell>
            {canEdit && <TableCell className="text-right"><div className="flex justify-end gap-1">
              <Button size="icon" variant="ghost" title="Edit" onClick={() => setForm({ id: i.id, code: i.code, label: i.label, active: !!i.active })} data-testid={`button-edit-option-${i.id}`}><Pencil className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" title="Delete" onClick={() => setGone(i)} data-testid={`button-delete-option-${i.id}`}><Trash2 className="h-4 w-4" /></Button></div></TableCell>}</TableRow>)}
          {!isLoading && !items.length && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">{error ? errText(error) : "Nothing here yet."}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <Dialog open={!!form} onOpenChange={(o) => { if (!o) setForm(null); }}>{form && <DialogContent>
        <DialogHeader><DialogTitle>{form.id === null ? "Add" : `Edit ${form.code}`}</DialogTitle><DialogDescription>{form.id === null ? "The code can't be changed later." : "Records already using it keep it."}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          {form.id === null && <div><Label htmlFor="option-code">Code<Req /></Label><Input id="option-code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} data-testid="input-option-code" /></div>}
          <div><Label htmlFor="option-name">Name<Req /></Label><Input id="option-name" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} data-testid="input-option-name" /></div>
          {form.id !== null && <label className="flex items-center gap-2 text-sm"><Switch checked={form.active} onCheckedChange={(active) => setForm({ ...form, active })} data-testid="switch-option-active" />Active. When off, it isn't offered on new records.</label>}
        </div>
        <DialogFooter><Button disabled={save.isPending || !form.label.trim() || !form.code.trim()} onClick={() => save.mutate(form)} data-testid="button-save-option">Save</Button></DialogFooter>
      </DialogContent>}</Dialog>
      <AlertDialog open={!!gone} onOpenChange={(o) => { if (!o) setGone(null); }}><AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete {gone?.label}?</AlertDialogTitle><AlertDialogDescription>If records already use it, switch it off instead: use Edit.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => gone && remove.mutate(gone.id)} data-testid="button-confirm-delete-option">Delete</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent></AlertDialog>
    </Card>
  );
}
