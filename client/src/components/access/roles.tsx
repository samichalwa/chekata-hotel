import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { AccessRole } from "@shared/access-types";
import { refreshAccess } from "@/components/access/parts";
import { RoleEditor } from "@/components/access/role-editor";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { apiRequest } from "@/lib/queryClient";

export function Roles() {
  const { data: user } = useCurrentUser(), { toast } = useToast(), canEdit = may(user, "SYS005");
  const { data: roles = [], isLoading } = useQuery<AccessRole[]>({ queryKey: ["/api/access/roles"] });
  const [form, setForm] = useState<AccessRole | null | undefined>(undefined), [gone, setGone] = useState<AccessRole | null>(null);
  const oops = (e: unknown) => { toast({ title: "Not saved", description: errText(e), variant: "destructive" }); };
  const remove = useMutation({ mutationFn: async (r: AccessRole) => { await apiRequest("DELETE", `/api/access/roles/${r.code}`); }, onSuccess: async () => { await refreshAccess(); setGone(null); toast({ title: "Role deleted" }); }, onError: (e) => { setGone(null); oops(e); } });
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3 sm:p-4">
        <p className="text-sm text-muted-foreground">Click a role to set what it allows and who has it.</p>
        {canEdit && <Button size="sm" onClick={() => setForm(null)} data-testid="button-new-role"><Plus className="mr-1 h-4 w-4" />New role</Button>}
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Permissions</TableHead><TableHead className="text-right">People</TableHead><TableHead>Status</TableHead>{canEdit && <TableHead className="text-right">Actions</TableHead>}</TableRow></TableHeader>
        <TableBody>
          {roles.map((r) => <TableRow key={r.code} data-testid={`row-role-${r.code}`}>
            <TableCell className="font-mono">{r.code}</TableCell><TableCell><button type="button" className="min-h-8 text-left font-medium underline-offset-2 hover:underline" onClick={() => setForm(r)} data-testid={`button-open-role-${r.code}`}>{r.name}</button></TableCell><TableCell className="text-muted-foreground">{r.description}</TableCell>
            <TableCell className="text-right tabular-nums">{r.codes.length}</TableCell><TableCell className="text-right tabular-nums">{r.holders}</TableCell>
            <TableCell><Badge variant={r.active ? "secondary" : "outline"}>{r.active ? "Active" : "Off"}</Badge></TableCell>
            {canEdit && <TableCell className="text-right"><div className="flex justify-end gap-1">
              <Button size="icon" variant="ghost" title="Edit" onClick={() => setForm(r)} data-testid={`button-edit-role-${r.code}`}><Pencil className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" title={r.holders ? "People still hold this role" : "Delete"} disabled={r.holders > 0} onClick={() => setGone(r)} data-testid={`button-delete-role-${r.code}`}><Trash2 className="h-4 w-4" /></Button>
            </div></TableCell>}
          </TableRow>)}
          {!isLoading && !roles.length && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">No roles yet.</TableCell></TableRow>}
        </TableBody>
      </Table>
      {form !== undefined && <RoleEditor key={form?.code ?? "new"} role={form} onClose={() => setForm(undefined)} />}
      <AlertDialog open={!!gone} onOpenChange={(o) => { if (!o) setGone(null); }}><AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete {gone?.name}?</AlertDialogTitle><AlertDialogDescription>Nobody holds this role. Its permissions go with it.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => gone && remove.mutate(gone)} data-testid="button-confirm-delete-role">Delete</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent></AlertDialog>
    </Card>
  );
}
