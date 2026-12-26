import { deniedMessage } from "@shared/access-map";
import { holdsAny } from "@shared/functions";
import { usePageTab } from "@/lib/page-tab";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Pencil, Trash2, ShieldCheck, ListChecks, Sliders, ChevronDown, ChevronRight, FlaskConical, Loader2 } from "lucide-react";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, useSetupStatus, inTest, may } from "@/hooks/use-auth";
import { formatKES } from "@/lib/format";
import {
  APPROVAL_DOCUMENT_TYPES, APPROVAL_DOCUMENT_TYPE_LABELS,
  PERMISSION_TABLE_KEYS, PERMISSION_TABLE_LABELS, PERMISSION_TABLE_MODULES, type PermissionTableKey,
  type ApprovalMatrixRule, type PermissionTableRule, type DefinitionList, type DefinitionListItem,
  type SafeUser,
} from "@shared/schema";

// ================= Approval Matrix =================
const ruleFormSchema = z.object({
  documentType: z.string().min(1),
  name: z.string().min(1, "Rule name is required"),
  minAmount: z.coerce.number().min(0).default(0),
  maxAmount: z.union([z.coerce.number().positive(), z.literal("")]).optional().nullable(),
  itemCategory: z.string().optional().nullable(),
  reviewerUserId: z.union([z.coerce.number().positive(), z.literal("")]).optional().nullable(),
  approverUserId: z.coerce.number().min(1, "Approver is required"),
  active: z.coerce.number().default(1),
});

const CATEGORY_ROUTED_DOC_TYPES = ["internal_requisition"];
const DAY_BANDED_DOC_TYPES = ["leave_request"];

function ApprovalRuleFormDialog({ rule, users, trigger }: { rule?: ApprovalMatrixRule; users: SafeUser[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<z.input<typeof ruleFormSchema>, any, z.output<typeof ruleFormSchema>>({
    resolver: zodResolver(ruleFormSchema),
    defaultValues: rule
      ? { documentType: rule.documentType, name: rule.name, minAmount: rule.minAmount, maxAmount: rule.maxAmount ?? "", itemCategory: rule.itemCategory ?? "", reviewerUserId: rule.reviewerUserId ?? "", approverUserId: rule.approverUserId, active: rule.active }
      : { documentType: APPROVAL_DOCUMENT_TYPES[0], name: "", minAmount: 0, maxAmount: "", itemCategory: "", reviewerUserId: "", approverUserId: users[0]?.id ?? 0, active: 1 },
  });
  const { data: categories = [] } = useQuery<DefinitionListItem[]>({ queryKey: ["/api/definitions/inventory_category/items"], enabled: open });
  const docType = form.watch("documentType");
  const isCategoryRouted = CATEGORY_ROUTED_DOC_TYPES.includes(docType);
  const isDayBanded = DAY_BANDED_DOC_TYPES.includes(docType);
  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof ruleFormSchema>) => {
      const categoryRouted = CATEGORY_ROUTED_DOC_TYPES.includes(values.documentType);
      const payload = {
        ...values,
        minAmount: categoryRouted ? 0 : values.minAmount,
        maxAmount: categoryRouted ? null : (values.maxAmount === "" ? null : Number(values.maxAmount)),
        itemCategory: categoryRouted ? ((values.itemCategory ?? "").trim() === "" ? null : values.itemCategory!.trim()) : null,
        reviewerUserId: values.reviewerUserId === "" ? null : Number(values.reviewerUserId),
      };
      if (rule) return apiRequest("PATCH", `/api/admin/approval-matrix/${rule.id}`, payload);
      return apiRequest("POST", "/api/admin/approval-matrix", payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/approval-matrix"] });
      toast({ title: rule ? "Rule updated" : "Rule created" });
      setOpen(false); form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: err.message, variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{rule ? "Edit approval rule" : "New approval rule"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem><FormLabel>Rule name</FormLabel><FormControl><Input placeholder="e.g. Payments up to 50,000" {...field} data-testid="input-rule-name" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="documentType" render={({ field }) => (
              <FormItem>
                <FormLabel>Document type</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl><SelectTrigger data-testid="select-rule-doctype"><SelectValue /></SelectTrigger></FormControl>
                  <SelectContent>{APPROVAL_DOCUMENT_TYPES.map((t) => <SelectItem key={t} value={t}>{APPROVAL_DOCUMENT_TYPE_LABELS[t]}</SelectItem>)}</SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )} />
            {isCategoryRouted ? (
              <FormField control={form.control} name="itemCategory" render={({ field }) => (
                <FormItem>
                  <FormLabel>Item category</FormLabel>
                  <Select onValueChange={(v) => field.onChange(v === "any" ? "" : v)} value={field.value || "any"}>
                    <FormControl><SelectTrigger data-testid="select-rule-category"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value="any">Any category</SelectItem>
                      {field.value && !categories.some((c) => c.label === field.value) && <SelectItem value={field.value}>{field.value}</SelectItem>}
                      {categories.filter((c) => c.active && c.label !== "any").map((c) => <SelectItem key={c.id} value={c.label}>{c.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField control={form.control} name="minAmount" render={({ field }) => (
                  <FormItem><FormLabel>{isDayBanded ? "Min days" : "Min amount (KES)"}</FormLabel><FormControl><Input type="number" {...field} value={field.value as any} data-testid="input-rule-min" /></FormControl><FormMessage /></FormItem>
                )} />
                <FormField control={form.control} name="maxAmount" render={({ field }) => (
                  <FormItem><FormLabel>{isDayBanded ? "Max days (blank = unbounded)" : "Max amount (leave blank = unbounded)"}</FormLabel><FormControl><Input type="number" {...field} value={field.value as any} data-testid="input-rule-max" /></FormControl><FormMessage /></FormItem>
                )} />
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="reviewerUserId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Reviewer (optional)</FormLabel>
                  <Select onValueChange={field.onChange} value={String(field.value ?? "")}>
                    <FormControl><SelectTrigger data-testid="select-rule-reviewer"><SelectValue placeholder="None" /></SelectTrigger></FormControl>
                    <SelectContent>
                      <SelectItem value="">None</SelectItem>
                      {users.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.fullName}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="approverUserId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Final approver</FormLabel>
                  <Select onValueChange={(v) => field.onChange(Number(v))} value={String(field.value)}>
                    <FormControl><SelectTrigger data-testid="select-rule-approver"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      {users.map((u) => <SelectItem key={u.id} value={String(u.id)}>{u.fullName}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-rule">{mutation.isPending ? "Saving..." : "Save rule"}</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function ApprovalMatrixTab() {
  const { toast } = useToast();
  const { data: rules = [], isLoading } = useQuery<ApprovalMatrixRule[]>({ queryKey: ["/api/admin/approval-matrix"] });
  const { data: users = [] } = useQuery<SafeUser[]>({ queryKey: ["/api/admin/people"] });
  const deleteRule = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/admin/approval-matrix/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/approval-matrix"] }); toast({ title: "Rule deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete rule", description: err.message, variant: "destructive" }),
  });
  const userName = (id: number | null) => users.find((u) => u.id === id)?.fullName ?? "—";
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 border-b border-border">
        <div className="text-sm text-muted-foreground">{rules.length} rule{rules.length === 1 ? "" : "s"} — routes requester → reviewer → approver by document type and amount band.</div>
        <ApprovalRuleFormDialog users={users} trigger={<Button size="sm" data-testid="button-new-rule"><Plus className="h-4 w-4 mr-1" /> New rule</Button>} />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading approval matrix…</div>
      ) : rules.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No approval rules configured yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rule</TableHead><TableHead>Document type</TableHead><TableHead className="text-right">Band / Category</TableHead>
                <TableHead>Reviewer</TableHead><TableHead>Approver</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((r) => (
                <TableRow key={r.id} data-testid={`row-rule-${r.id}`}>
                  <TableCell className="font-medium">{r.name}</TableCell>
                  <TableCell>{APPROVAL_DOCUMENT_TYPE_LABELS[r.documentType as keyof typeof APPROVAL_DOCUMENT_TYPE_LABELS] ?? r.documentType}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {r.documentType === "internal_requisition"
                      ? (r.itemCategory ? r.itemCategory : "Any category")
                      : r.documentType === "leave_request"
                        ? `${r.minAmount} – ${r.maxAmount != null ? r.maxAmount : "∞"} days`
                        : `${formatKES(r.minAmount)} – ${r.maxAmount != null ? formatKES(r.maxAmount) : "∞"}`}
                  </TableCell>
                  <TableCell>{userName(r.reviewerUserId)}</TableCell>
                  <TableCell>{userName(r.approverUserId)}</TableCell>
                  <TableCell><Badge variant={r.active ? "secondary" : "outline"}>{r.active ? "Active" : "Inactive"}</Badge></TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <ApprovalRuleFormDialog rule={r} users={users} trigger={<Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-rule-${r.id}`}><Pencil className="h-4 w-4" /></Button>} />
                      <AlertDialog>
                        <AlertDialogTrigger asChild><Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-rule-${r.id}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader><AlertDialogTitle>Delete {r.name}?</AlertDialogTitle><AlertDialogDescription>This removes the approval rule.</AlertDialogDescription></AlertDialogHeader>
                          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => deleteRule.mutate(r.id)}>Delete</AlertDialogAction></AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

// ================= Table Permissions =================
function TablePermissionsTab() {
  const { toast } = useToast();
  const { data: users = [] } = useQuery<SafeUser[]>({ queryKey: ["/api/admin/people"] });
  const { data: perms } = useQuery<{ tableKeys: readonly PermissionTableKey[]; rules: PermissionTableRule[] }>({ queryKey: ["/api/admin/table-permissions"] });
  const setRule = useMutation({
    mutationFn: (payload: { userId: number; tableKey: PermissionTableKey; canWrite: boolean }) => apiRequest("PUT", "/api/admin/table-permissions", payload),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/table-permissions"] }); },
    onError: (err: Error) => toast({ title: "Couldn't save permission", description: err.message, variant: "destructive" }),
  });
  const nonAdminUsers = users.filter((u) => !u.isAdmin).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const [userId, setUserId] = useState("");
  const u = nonAdminUsers.find((x) => String(x.id) === userId) ?? nonAdminUsers[0];
  const tableKeys = perms?.tableKeys ?? PERMISSION_TABLE_KEYS;
  const hasModule = (u: SafeUser, k: PermissionTableKey) => { const mine: string[] = JSON.parse(u.permissions || "[]"); return PERMISSION_TABLE_MODULES[k].some((m) => holdsAny(mine, m)); };
  const canWrite = (userId: number, tableKey: PermissionTableKey) => {
    const rule = perms?.rules.find((r) => r.userId === userId && r.tableKey === tableKey);
    return rule ? !!rule.canWrite : true; // no row = no restriction configured, defaults to allowed
  };
  return (
    <Card className="p-4 space-y-4">
      <p className="text-sm text-muted-foreground">
        Choose a user, then switch off a table to let them view but not change it. A dash means they have no access to it. Administrators can always change everything.
      </p>
      {nonAdminUsers.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No non-administrator users yet.</div>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <Label htmlFor="table-permissions-user">User</Label>
            <Select value={String(u.id)} onValueChange={setUserId}>
              <SelectTrigger id="table-permissions-user" className="min-w-0 flex-1 sm:w-72 sm:flex-none" data-testid="select-table-permissions-user"><SelectValue /></SelectTrigger>
              <SelectContent>{nonAdminUsers.map((x) => <SelectItem key={x.id} value={String(x.id)}>{x.fullName}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <ul className="divide-y divide-border rounded-md border border-border">
            {tableKeys.map((k) => (
              <li key={k} className="flex min-h-10 items-center justify-between gap-4 px-3 py-1.5 text-sm sm:px-4" data-testid={`row-table-permissions-${k}`}>
                <span className="font-medium">{PERMISSION_TABLE_LABELS[k]}</span>
                {hasModule(u, k) ? <Switch
                  aria-label={`${u.fullName}: ${PERMISSION_TABLE_LABELS[k]}`}
                  checked={canWrite(u.id, k)}
                  onCheckedChange={(checked) => setRule.mutate({ userId: u.id, tableKey: k, canWrite: checked })}
                  data-testid={`switch-permission-${u.id}-${k}`}
                /> : <span className="w-9 text-center text-muted-foreground" aria-label="No access">–</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

// ================= Definitions (admin-editable dropdown lists) =================
function DefinitionItemEditRow({ item, listKey, onDone }: { item: DefinitionListItem; listKey: string; onDone: () => void }) {
  const [code, setCode] = useState(item.code);
  const [label, setLabel] = useState(item.label);
  const [sortOrder, setSortOrder] = useState(String(item.sortOrder));
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: () => apiRequest("PATCH", `/api/admin/definitions/items/${item.id}`, { code, label, sortOrder: Number(sortOrder) || 0 }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`/api/admin/definitions/${listKey}/items`] }); toast({ title: "Option updated" }); onDone(); },
    onError: (err: Error) => toast({ title: "Couldn't update option", description: err.message, variant: "destructive" }),
  });
  return (
    <TableRow data-testid={`row-edit-definition-item-${item.id}`}>
      <TableCell><Input value={code} onChange={(e) => setCode(e.target.value)} className="h-8 font-mono" data-testid={`input-edit-item-code-${item.id}`} /></TableCell>
      <TableCell><Input value={label} onChange={(e) => setLabel(e.target.value)} className="h-8" data-testid={`input-edit-item-label-${item.id}`} /></TableCell>
      <TableCell><Input value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} className="h-8 w-20" type="number" data-testid={`input-edit-item-sort-${item.id}`} /></TableCell>
      <TableCell className="text-right">
        <div className="flex justify-end gap-1">
          <Button size="sm" disabled={!code || !label || save.isPending} onClick={() => save.mutate()} data-testid={`button-save-item-${item.id}`}>Save</Button>
          <Button size="sm" variant="ghost" onClick={onDone} data-testid={`button-cancel-item-${item.id}`}>Cancel</Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function EditDefinitionListDialog({ list }: { list: DefinitionList }) {
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(list.label);
  const [description, setDescription] = useState(list.description ?? "");
  const { toast } = useToast();
  const mutation = useMutation({
    mutationFn: () => apiRequest("PATCH", `/api/admin/definitions/${list.id}`, { label, description: description || null }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/definitions"] }); toast({ title: "List updated" }); setOpen(false); },
    onError: (err: Error) => toast({ title: "Couldn't update list", description: err.message, variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (v) { setLabel(list.label); setDescription(list.description ?? ""); } }}>
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" title="Edit list" onClick={(e) => e.stopPropagation()} data-testid={`button-edit-list-${list.listKey}`}>
          <Pencil className="h-4 w-4" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Edit definition list</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><label className="text-sm font-medium">Display label</label><Input value={label} onChange={(e) => setLabel(e.target.value)} data-testid={`input-edit-list-label-${list.listKey}`} /></div>
          <div><label className="text-sm font-medium">Description (optional)</label><Input value={description} onChange={(e) => setDescription(e.target.value)} data-testid={`input-edit-list-description-${list.listKey}`} /></div>
          <p className="text-xs text-muted-foreground">List key ({list.listKey}) can't be changed since it's referenced directly by the system.</p>
        </div>
        <DialogFooter>
          <Button disabled={!label || mutation.isPending} onClick={() => mutation.mutate()} data-testid={`button-save-definition-list-${list.listKey}`}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DefinitionListItemsRow({ list }: { list: DefinitionList }) {
  const [expanded, setExpanded] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const { toast } = useToast();
  const { data: items = [] } = useQuery<DefinitionListItem[]>({
    queryKey: [`/api/admin/definitions/${list.listKey}/items`],
    enabled: expanded,
  });
  const [newCode, setNewCode] = useState("");
  const [newLabel, setNewLabel] = useState("");

  const createItem = useMutation({
    mutationFn: () => apiRequest("POST", `/api/admin/definitions/${list.listKey}/items`, { code: newCode, label: newLabel, sortOrder: items.length, active: 1 }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`/api/admin/definitions/${list.listKey}/items`] }); setNewCode(""); setNewLabel(""); toast({ title: "Option added" }); },
    onError: (err: Error) => toast({ title: "Couldn't add option", description: err.message, variant: "destructive" }),
  });
  const toggleActive = useMutation({
    mutationFn: (item: DefinitionListItem) => apiRequest("PATCH", `/api/admin/definitions/items/${item.id}`, { active: item.active ? 0 : 1 }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [`/api/admin/definitions/${list.listKey}/items`] }),
  });
  const deleteItem = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/admin/definitions/items/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`/api/admin/definitions/${list.listKey}/items`] }); toast({ title: "Option removed" }); },
  });
  const deleteList = useMutation({
    mutationFn: () => apiRequest("DELETE", `/api/admin/definitions/${list.id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/definitions"] }); toast({ title: "List deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete list", description: err.message, variant: "destructive" }),
  });

  return (
    <div data-testid={`row-list-${list.listKey}`}>
      <div className="slim-row flex w-full items-center justify-between gap-2 px-3 py-0.5">
        <button className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-2 text-left text-sm" onClick={() => setExpanded((v) => !v)} data-testid={`button-toggle-list-${list.listKey}`}>
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          <span className="font-medium">{list.label}</span>
          <span className="hidden text-xs text-muted-foreground sm:inline">({list.listKey})</span>
        </button>
        <div className="flex items-center gap-1">
          {list.isSystem ? <Badge variant="outline">Built-in list</Badge> : null}
          <EditDefinitionListDialog list={list} />
          {!list.isSystem && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button size="icon" variant="ghost" title="Delete list" data-testid={`button-delete-list-${list.listKey}`}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete "{list.label}"?</AlertDialogTitle>
                  <AlertDialogDescription>This removes the list and all of its options. This can't be undone.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => deleteList.mutate()} data-testid={`button-confirm-delete-list-${list.listKey}`}>Delete</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </div>
      {expanded && (
        <div className="space-y-2 border-t border-border bg-muted/30 px-3 py-2">
          {list.description && <p className="text-sm text-muted-foreground">{list.description}</p>}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Label</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {items.sort((a, b) => a.sortOrder - b.sortOrder).map((item) => (
                  editingId === item.id ? (
                    <DefinitionItemEditRow key={item.id} item={item} listKey={list.listKey} onDone={() => setEditingId(null)} />
                  ) : (
                    <TableRow key={item.id} data-testid={`row-definition-item-${item.id}`}>
                      <TableCell className="font-mono">{item.code}</TableCell>
                      <TableCell>{item.label}</TableCell>
                      <TableCell><Badge variant={item.active ? "secondary" : "outline"}>{item.active ? "Active" : "Inactive"}</Badge></TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="icon" variant="ghost" title="Edit" onClick={() => setEditingId(item.id)} data-testid={`button-edit-item-${item.id}`}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => toggleActive.mutate(item)} data-testid={`button-toggle-item-${item.id}`}>
                            {item.active ? "Deactivate" : "Activate"}
                          </Button>
                          <Button size="icon" variant="ghost" title="Delete" onClick={() => deleteItem.mutate(item.id)} data-testid={`button-delete-item-${item.id}`}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex gap-2 items-end">
            <div className="flex-1">
              <label className="text-xs text-muted-foreground">Code</label>
              <Input value={newCode} onChange={(e) => setNewCode(e.target.value)} data-testid={`input-new-item-code-${list.listKey}`} />
            </div>
            <div className="flex-1">
              <label className="text-xs text-muted-foreground">Label</label>
              <Input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} data-testid={`input-new-item-label-${list.listKey}`} />
            </div>
            <Button size="sm" disabled={!newCode || !newLabel || createItem.isPending} onClick={() => createItem.mutate()} data-testid={`button-add-item-${list.listKey}`}>
              <Plus className="h-4 w-4 mr-1" /> Add option
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function NewDefinitionListDialog() {
  const [open, setOpen] = useState(false);
  const [listKey, setListKey] = useState("");
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const { toast } = useToast();
  const mutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/admin/definitions", { listKey, label, description, isSystem: 0 }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/admin/definitions"] }); toast({ title: "List created" }); setOpen(false); setListKey(""); setLabel(""); setDescription(""); },
    onError: (err: Error) => toast({ title: "Couldn't create list", description: err.message, variant: "destructive" }),
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" data-testid="button-new-definition-list"><Plus className="h-4 w-4 mr-1" /> New list</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>New definition list</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div><label className="text-sm font-medium">List key (stable, no spaces)</label><Input value={listKey} onChange={(e) => setListKey(e.target.value.trim().replace(/\s+/g, "_"))} data-testid="input-new-list-key" /></div>
          <div><label className="text-sm font-medium">Display label</label><Input value={label} onChange={(e) => setLabel(e.target.value)} data-testid="input-new-list-label" /></div>
          <div><label className="text-sm font-medium">Description (optional)</label><Input value={description} onChange={(e) => setDescription(e.target.value)} data-testid="input-new-list-description" /></div>
        </div>
        <DialogFooter>
          <Button disabled={!listKey || !label || mutation.isPending} onClick={() => mutation.mutate()} data-testid="button-save-definition-list">Create list</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DefinitionsTab() {
  const { data: lists = [], isLoading } = useQuery<DefinitionList[]>({ queryKey: ["/api/admin/definitions"] });
  return (
    <Card className="max-w-4xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Options shown in dropdowns across the system. Open a list to edit its options.</p>
        <NewDefinitionListDialog />
      </div>
      {isLoading ? (
        <div className="p-6 text-sm text-muted-foreground">Loading definitions…</div>
      ) : lists.length === 0 ? (
        <div className="p-8 text-center text-sm text-muted-foreground">No definition lists yet.</div>
      ) : (
        <div className="divide-y divide-border rounded-md border border-border">
          {lists.map((list) => <DefinitionListItemsRow key={list.id} list={list} />)}
        </div>
      )}
    </Card>
  );
}

// ================= Test/Live Environment =================
interface CopyRunProgress {
  id: number;
  startedByUserId: number | null;
  startedByUsername: string | null;
  status: "running" | "done" | "error";
  currentStep: string | null;
  tablesDone: number;
  tablesTotal: number;
  rowsCopied: number;
  filesCopied: number;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
  lastCopiedAt: number | null;
}

const copyTime = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" });

const COPY_CONFIRM_PHRASE = "COPY LIVE TO TEST";

// Phase 6 decision #5: any isAdmin user may trigger this — deliberately NOT
// restricted to the literal "admin" username, which is why this control lives
// on System Administration (moduleKey-gated) rather than on the Settings page
// (requireAdminUsername-gated).
function EnvironmentTab() {
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();
  const { data: setupStatus } = useSetupStatus();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  const { data: run } = useQuery<CopyRunProgress | { status: "none"; lastCopiedAt: number | null }>({
    queryKey: ["/api/settings/test-copy-status"],
    enabled: may(currentUser, "SYS022"),
    refetchInterval: (query) => (query.state.data && "status" in query.state.data && query.state.data.status === "running" ? 1500 : false),
  });

  const isRunning = !!run && "status" in run && run.status === "running";

  const startCopy = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/settings/copy-live-to-test", {});
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Copy started", description: "Live data is being copied into the Test database." });
      setConfirmOpen(false);
      setConfirmText("");
      queryClient.invalidateQueries({ queryKey: ["/api/settings/test-copy-status"] });
    },
    onError: (err: any) => toast({ title: "Could not start the copy", description: err?.message ?? "", variant: "destructive" }),
  });

  const lastCopied = run ? (run.lastCopiedAt ? copyTime(run.lastCopiedAt) : "Never") : "…";
  const isLive = currentUser?.environment !== "test";
  const testDbConfigured = !!setupStatus?.testDbConfigured;
  const canCopy = may(currentUser, "SYS022") && isLive && testDbConfigured;

  return (
    <Card className="p-6 space-y-4">
      <div className="flex items-center gap-2">
        <FlaskConical className="h-5 w-5 text-muted-foreground" />
        <h3 className="font-medium">Test database</h3>
        <Badge variant={currentUser?.environment === "test" ? "default" : "secondary"} data-testid="badge-current-environment">
          You are in {currentUser?.environment === "test" ? "Test" : "Live"}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Test is a separate, isolated copy of the database used for training and trying out changes safely. Real emails, SMS, and WhatsApp
        messages are never sent from Test. Sign in to Test from the login page using the Live/Test switch (administrators only).
      </p>
      {may(currentUser, "SYS022") && (
        <p className="text-sm" data-testid="text-last-copied">
          Last copied from Live: <span className="font-medium">{lastCopied}</span>
        </p>
      )}

      {!may(currentUser, "SYS022") ? (
        <p className="text-sm text-muted-foreground" data-testid="text-copy-requires-admin">
          {deniedMessage("SYS022")}
        </p>
      ) : !testDbConfigured ? (
        <p className="text-sm text-muted-foreground" data-testid="text-test-db-not-configured">
          The Test database has not been configured on this server yet.
        </p>
      ) : !isLive ? (
        <p className="text-sm text-muted-foreground" data-testid="text-copy-requires-live">
          Switch to Live to copy Live data into Test.
        </p>
      ) : (
        <div className="space-y-3">
          <AlertDialog open={confirmOpen} onOpenChange={(open) => { setConfirmOpen(open); if (!open) setConfirmText(""); }}>
            <AlertDialogTrigger asChild>
              <Button variant="outline" disabled={!canCopy || isRunning} data-testid="button-copy-live-to-test">
                {isRunning ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <FlaskConical className="h-4 w-4 mr-1" />}
                {isRunning ? "Copy in progress…" : "Copy Live to Test"}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Overwrite Test with Live data?</AlertDialogTitle>
                <AlertDialogDescription>
                  This replaces everything currently in the Test database — all records and uploaded files — with a fresh copy of Live. This
                  cannot be undone. Type <span className="font-mono font-semibold">{COPY_CONFIRM_PHRASE}</span> to confirm.
                  <span className="mt-2 block">Last copied from Live: <span className="font-medium text-foreground">{lastCopied}</span></span>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <Input
                autoFocus
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={COPY_CONFIRM_PHRASE}
                data-testid="input-copy-confirm-phrase"
              />
              <AlertDialogFooter>
                <AlertDialogCancel data-testid="button-cancel-copy">Cancel</AlertDialogCancel>
                <AlertDialogAction
                  disabled={confirmText.trim() !== COPY_CONFIRM_PHRASE || startCopy.isPending}
                  onClick={(e) => { e.preventDefault(); startCopy.mutate(); }}
                  data-testid="button-confirm-copy"
                >
                  {startCopy.isPending ? "Starting…" : "Overwrite Test"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {run && "tablesTotal" in run && (
            <div className="space-y-1.5" data-testid="panel-copy-progress">
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground" data-testid="text-copy-current-step">
                  {run.status === "running" ? (run.currentStep ?? "Working…") : run.status === "done" ? "Last copy completed" : `Last copy failed${run.finishedAt ? ` · ${copyTime(run.finishedAt)}` : ""}`}
                </span>
                <span className="text-muted-foreground" data-testid="text-copy-table-count">{run.tablesDone}/{run.tablesTotal} tables</span>
              </div>
              <Progress value={run.tablesTotal ? (run.tablesDone / run.tablesTotal) * 100 : 0} data-testid="progress-copy-live-to-test" />
              <p className="text-xs text-muted-foreground" data-testid="text-copy-summary">
                {run.rowsCopied.toLocaleString()} rows{run.filesCopied ? `, ${run.filesCopied} files` : ""} copied
                {run.startedByUsername ? ` · started by ${run.startedByUsername}` : ""}
              </p>
              {run.status === "error" && run.error && (
                <p className="text-xs text-destructive" data-testid="text-copy-error">{run.error}</p>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ================= Page =================
export default function SystemAdmin() {
  const [pageTab, setPageTab] = usePageTab("/system-admin", "approval");
  const { data: rules = [] } = useQuery<ApprovalMatrixRule[]>({ queryKey: ["/api/admin/approval-matrix"] });
  const { data: lists = [] } = useQuery<DefinitionList[]>({ queryKey: ["/api/admin/definitions"] });
  const { data: user } = useCurrentUser(), tables = !inTest(user);

  return (
  <div className="p-4 sm:p-6 space-y-6 w-full">
      <PageHeader title="System Administration" description={`Approval matrix${tables ? ", table-level permissions," : ""} and admin-editable option lists used across every module.`} />

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        <StatCard label="Approval rules" value={String(rules.length)} icon={ShieldCheck} testId="stat-approval-rules" />
        <StatCard label="Definition lists" value={String(lists.length)} icon={ListChecks} accent="success" testId="stat-definition-lists" />
        {tables && <StatCard label="Permission tables" value={String(PERMISSION_TABLE_KEYS.length)} icon={Sliders} accent="warning" testId="stat-permission-tables" />}
      </div>

      <Tabs page value={pageTab} onValueChange={setPageTab}>
        <TabsList>
          <TabsTrigger value="approval" data-testid="tab-approval-matrix">Approval Matrix</TabsTrigger>
          {tables && <TabsTrigger value="permissions" data-testid="tab-table-permissions">Table Permissions</TabsTrigger>}
          <TabsTrigger value="definitions" data-testid="tab-definitions">Definitions</TabsTrigger>
          <TabsTrigger value="environment" data-testid="tab-environment"><FlaskConical className="h-4 w-4 mr-1" /> Test/Live</TabsTrigger>
        </TabsList>
        <TabsContent value="approval" className="mt-4"><ApprovalMatrixTab /></TabsContent>
        {tables && <TabsContent value="permissions" className="mt-4"><TablePermissionsTab /></TabsContent>}
        <TabsContent value="definitions" className="mt-4"><DefinitionsTab /></TabsContent>
        <TabsContent value="environment" className="mt-4"><EnvironmentTab /></TabsContent>
      </Tabs>
    </div>
  );
}
