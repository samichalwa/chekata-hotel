import { Req } from "@/components/required";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { AccessRole } from "@shared/access-types";
import { refreshAccess } from "@/components/access/parts";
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
import { apiRequest } from "@/lib/queryClient";

type Form = { isNew: boolean; code: string; name: string; description: string; active: boolean };
export function Roles() {
  const { data: user } = useCurrentUser(), { toast } = useToast(), canEdit = may(user, "SYS005");
  const { data: roles = [], isLoading } = useQuery<AccessRole[]>({ queryKey: ["/api/access/roles"] });
  const [form, setForm] = useState<Form | null>(null), [gone, setGone] = useState<AccessRole | null>(null);
  const oops = (e: unknown) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); };
  const save = useMutation({
    mutationFn: async ({ isNew, code, ...rest }: Form) => { await apiRequest(isNew ? "POST" : "PUT", isNew ? "/api/access/roles" : `/api/access/roles/${code}`, isNew ? { code, name: rest.name, description: rest.description } : rest); },
    onSuccess: async (_x, f) => { await refreshAccess(); setForm(null); toast({ title: f.isNew ? "Role added" : "Role saved", description: f.isNew ? "Give it permissions on Permission matrix." : undefined }); }, onError: oops,
  });
  const remove = useMutation({ mutationFn: async (r: AccessRole) => { await apiRequest("DELETE", `/api/access/roles/${r.code}`); }, onSuccess: async () => { await refreshAccess(); setGone(null); toast({ title: "Role deleted" }); }, onError: (e) => { setGone(null); oops(e); } });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3 sm:p-4">
        <p className="text-sm text-muted-foreground">A role is a set of permissions given to people together.</p>
        {canEdit && <Button size="sm" onClick={() => setForm({ isNew: true, code: "", name: "", description: "", active: true })} data-testid="button-new-role"><Plus className="mr-1 h-4 w-4" />New role</Button>}
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Permissions</TableHead><TableHead className="text-right">People</TableHead><TableHead>Status</TableHead>{canEdit && <TableHead className="text-right">Actions</TableHead>}</TableRow></TableHeader>
        <TableBody>
          {roles.map((r) => <TableRow key={r.code} data-testid={`row-role-${r.code}`}>
            <TableCell className="font-mono">{r.code}</TableCell><TableCell>{r.name}</TableCell><TableCell className="text-muted-foreground">{r.description}</TableCell>
            <TableCell className="text-right tabular-nums">{r.codes.length}</TableCell><TableCell className="text-right tabular-nums">{r.holders}</TableCell>
            <TableCell><Badge variant={r.active ? "secondary" : "outline"}>{r.active ? "Active" : "Off"}</Badge></TableCell>
            {canEdit && <TableCell className="text-right"><div className="flex justify-end gap-1">
              <Button size="icon" variant="ghost" title="Edit" onClick={() => setForm({ isNew: false, code: r.code, name: r.name, description: r.description, active: r.active })} data-testid={`button-edit-role-${r.code}`}><Pencil className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" title={r.holders ? "People still hold this role" : "Delete"} disabled={r.holders > 0} onClick={() => setGone(r)} data-testid={`button-delete-role-${r.code}`}><Trash2 className="h-4 w-4" /></Button>
            </div></TableCell>}
          </TableRow>)}
          {!isLoading && !roles.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No roles yet.</TableCell></TableRow>}
        </TableBody>
      </Table>
      <Dialog open={!!form} onOpenChange={(o) => { if (!o) setForm(null); }}>
        {form && <DialogContent>
          <DialogHeader><DialogTitle>{form.isNew ? "New role" : `Edit ${form.code}`}</DialogTitle><DialogDescription>{form.isNew ? "The code can't be changed later." : "The code stays the same."}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            {form.isNew && <div><Label htmlFor="role-code">Code (3 to 8 letters)<Req /></Label><Input id="role-code" className="font-mono" value={form.code} maxLength={8} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z]/g, "") })} data-testid="input-role-code" /></div>}
            <div><Label htmlFor="role-name">Name<Req /></Label><Input id="role-name" value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="input-role-name" /></div>
            <div><Label htmlFor="role-about">Description (optional)</Label><Input id="role-about" value={form.description} maxLength={200} onChange={(e) => setForm({ ...form, description: e.target.value })} data-testid="input-role-description" /></div>
            {!form.isNew && <label className="flex items-center gap-2 text-sm"><Switch checked={form.active} onCheckedChange={(active) => setForm({ ...form, active })} data-testid="switch-role-active" />Active. When off, it gives nobody anything.</label>}
          </div>
          <DialogFooter><Button disabled={save.isPending || form.name.trim().length < 2 || (form.isNew && form.code.length < 3)} onClick={() => save.mutate(form)} data-testid="button-save-role">Save</Button></DialogFooter>
        </DialogContent>}
      </Dialog>
      <AlertDialog open={!!gone} onOpenChange={(o) => { if (!o) setGone(null); }}><AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete {gone?.name}?</AlertDialogTitle><AlertDialogDescription>Nobody holds this role. Its permissions go with it.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => gone && remove.mutate(gone)} data-testid="button-confirm-delete-role">Delete</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent></AlertDialog>
    </Card>
  );
}
