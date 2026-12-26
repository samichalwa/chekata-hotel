import { Req } from "@/components/required";
import { postable } from "@shared/gl-account";
import { usePageTab } from "@/lib/page-tab";
import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Pencil, Trash2, Boxes, Wallet, PackageX, Undo2, Tags, PlayCircle, Eye, Wrench, Unlink } from "lucide-react";
import { PageHeader, StatCard } from "@/components/stat-card";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DisposeDialog } from "@/components/money-route";
import { ReverseDialog } from "@/components/reverse-dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useCurrentUser, may } from "@/hooks/use-auth";
import { ReportIssueDialog, invalidateMaintenanceLinks, type AssetOption } from "@/pages/maintenance";
import { MAINTENANCE_CATEGORY_LABELS } from "@shared/schema";
import type { MaintenanceIssue } from "@shared/schema";
import { formatKES, titleCase, todayISO } from "@/lib/format";
import { DEPRECIATION_METHODS, ASSET_STATUSES } from "@shared/schema";
import type { Asset, AssetCategory, AssetDepreciationSchedule, ChartOfAccount } from "@shared/schema";

function extractErrorMessage(raw: string): string {
  const match = raw.match(/^\d+:\s*([\s\S]*)$/);
  const body = match ? match[1] : raw;
  try {
    const parsed = JSON.parse(body);
    if (parsed?.error) return parsed.error;
  } catch {
    // not JSON
  }
  return body;
}

const statusVariant: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  active: "secondary",
  under_maintenance: "default",
  disposed: "outline",
};

/* ---------------- Asset Categories ---------------- */

const categoryFormSchema = z.object({
  name: z.string().min(1, "Name is required"),
  description: z.string().optional().nullable(),
  defaultUsefulLifeMonths: z.coerce.number().min(1, "Must be at least 1 month"),
  defaultDepreciationMethod: z.enum(DEPRECIATION_METHODS),
  depreciationExpenseAccountId: z.coerce.number().optional().nullable(),
  accumulatedDepreciationAccountId: z.coerce.number().optional().nullable(),
  assetAccountId: z.coerce.number().optional().nullable(),
  disposalAccountId: z.coerce.number().optional().nullable(),
  active: z.number(),
});
type CategoryFormValues = z.output<typeof categoryFormSchema>;
type CategoryFormInput = z.input<typeof categoryFormSchema>;

function CategoryFormDialog({ category, accounts, trigger }: { category?: AssetCategory; accounts: ChartOfAccount[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<CategoryFormInput, any, CategoryFormValues>({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: category
      ? {
          name: category.name,
          description: category.description ?? "",
          defaultUsefulLifeMonths: category.defaultUsefulLifeMonths,
          defaultDepreciationMethod: category.defaultDepreciationMethod as CategoryFormValues["defaultDepreciationMethod"],
          depreciationExpenseAccountId: category.depreciationExpenseAccountId ?? undefined,
          accumulatedDepreciationAccountId: category.accumulatedDepreciationAccountId ?? undefined,
          assetAccountId: category.assetAccountId ?? undefined,
          disposalAccountId: category.disposalAccountId ?? undefined,
          active: category.active,
        }
      : { name: "", description: "", defaultUsefulLifeMonths: 60, defaultDepreciationMethod: "straight_line", depreciationExpenseAccountId: undefined, accumulatedDepreciationAccountId: undefined, assetAccountId: undefined, disposalAccountId: undefined, active: 1 },
  });

  const mutation = useMutation({
    mutationFn: (values: CategoryFormValues) => {
      const payload = { ...values, depreciationExpenseAccountId: values.depreciationExpenseAccountId || null, accumulatedDepreciationAccountId: values.accumulatedDepreciationAccountId || null, assetAccountId: values.assetAccountId || null, disposalAccountId: values.disposalAccountId || null };
      if (category) return apiRequest("PATCH", `/api/asset-categories/${category.id}`, payload);
      return apiRequest("POST", "/api/asset-categories", payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/asset-categories"] });
      toast({ title: category ? "Category updated" : "Category created" });
      setOpen(false);
      form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const expenseAccounts = accounts.filter((a) => a.type === "expense" && postable(a));
  const assetAccounts = accounts.filter((a) => a.type === "asset" && postable(a));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-lg">
        <DialogHeader><DialogTitle>{category ? "Edit asset category" : "New asset category"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem><FormLabel>Category name<Req /></FormLabel><FormControl><Input {...field} data-testid="input-category-name" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="description" render={({ field }) => (
              <FormItem><FormLabel>Description (optional)</FormLabel><FormControl><Textarea {...field} value={field.value ?? ""} data-testid="input-category-description" /></FormControl><FormMessage /></FormItem>
            )} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="defaultUsefulLifeMonths" render={({ field }) => (
                <FormItem><FormLabel>Default useful life (months)<Req /></FormLabel><FormControl><Input type="number" {...field} value={field.value as any} data-testid="input-category-useful-life" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="defaultDepreciationMethod" render={({ field }) => (
                <FormItem>
                  <FormLabel>Default method<Req /></FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl><SelectTrigger data-testid="select-category-method"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>{DEPRECIATION_METHODS.map((m) => <SelectItem key={m} value={m}>{titleCase(m)}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="depreciationExpenseAccountId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Depreciation expense account</FormLabel>
                  <Select onValueChange={(v) => field.onChange(Number(v))} value={field.value ? String(field.value) : undefined}>
                    <FormControl><SelectTrigger data-testid="select-category-expense-account"><SelectValue placeholder="System default" /></SelectTrigger></FormControl>
                    <SelectContent>{expenseAccounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="accumulatedDepreciationAccountId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Accumulated depreciation account</FormLabel>
                  <Select onValueChange={(v) => field.onChange(Number(v))} value={field.value ? String(field.value) : undefined}>
                    <FormControl><SelectTrigger data-testid="select-category-accum-account"><SelectValue placeholder="System default" /></SelectTrigger></FormControl>
                    <SelectContent>{assetAccounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="assetAccountId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Asset cost account</FormLabel>
                  <Select onValueChange={(v) => field.onChange(Number(v))} value={field.value ? String(field.value) : undefined}>
                    <FormControl><SelectTrigger data-testid="select-category-cost-account"><SelectValue placeholder="System default" /></SelectTrigger></FormControl>
                    <SelectContent>{assetAccounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="disposalAccountId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Gain or loss on sale account</FormLabel>
                  <Select onValueChange={(v) => field.onChange(Number(v))} value={field.value ? String(field.value) : undefined}>
                    <FormControl><SelectTrigger data-testid="select-category-disposal-account"><SelectValue placeholder="System default" /></SelectTrigger></FormControl>
                    <SelectContent>{expenseAccounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} — {a.name}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <p className="text-xs text-muted-foreground">Leave these blank to use the system accounts: 6100 depreciation, 1600 accumulated depreciation, 1500 asset cost and 6110 gain or loss.</p>
            <FormField control={form.control} name="active" render={({ field }) => (
              <FormItem>
                <FormLabel>Status<Req /></FormLabel>
                <Select onValueChange={(v) => field.onChange(Number(v))} value={String(field.value)}>
                  <FormControl><SelectTrigger data-testid="select-category-active"><SelectValue /></SelectTrigger></FormControl>
                  <SelectContent><SelectItem value="1">Active</SelectItem><SelectItem value="0">Inactive</SelectItem></SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )} />
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-category">{mutation.isPending ? "Saving..." : "Save category"}</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Asset Register ---------------- */

const assetFormSchema = z.object({
  name: z.string().min(1, "Name is required"),
  categoryId: z.coerce.number().min(1, "Select a category"),
  description: z.string().optional().nullable(),
  serialNumber: z.string().optional().nullable(),
  location: z.string().optional().nullable(),
  supplier: z.string().optional().nullable(),
  acquisitionDate: z.string().min(1, "Acquisition date is required"),
  acquisitionCost: z.coerce.number().min(0, "Cost can't be negative"),
  salvageValue: z.coerce.number().min(0, "Salvage value can't be negative"),
  usefulLifeMonths: z.coerce.number().min(1, "Must be at least 1 month"),
  depreciationMethod: z.enum(DEPRECIATION_METHODS),
  notes: z.string().optional().nullable(),
});
type AssetFormValues = z.output<typeof assetFormSchema>;
type AssetFormInput = z.input<typeof assetFormSchema>;

function AssetFormDialog({ asset, categories, trigger }: { asset?: Asset; categories: AssetCategory[]; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<AssetFormInput, any, AssetFormValues>({
    resolver: zodResolver(assetFormSchema),
    defaultValues: asset
      ? {
          name: asset.name,
          categoryId: asset.categoryId,
          description: asset.description ?? "",
          serialNumber: asset.serialNumber ?? "",
          location: asset.location ?? "",
          supplier: asset.supplier ?? "",
          acquisitionDate: asset.acquisitionDate,
          acquisitionCost: asset.acquisitionCost,
          salvageValue: asset.salvageValue,
          usefulLifeMonths: asset.usefulLifeMonths,
          depreciationMethod: asset.depreciationMethod as AssetFormValues["depreciationMethod"],
          notes: asset.notes ?? "",
        }
      : { name: "", categoryId: 0, description: "", serialNumber: "", location: "", supplier: "", acquisitionDate: todayISO(), acquisitionCost: 0, salvageValue: 0, usefulLifeMonths: 60, depreciationMethod: "straight_line", notes: "" },
  });

  const mutation = useMutation({
    mutationFn: (values: AssetFormValues) => {
      if (asset) return apiRequest("PATCH", `/api/assets/${asset.id}`, values);
      return apiRequest("POST", "/api/assets", values);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/assets"] });
      toast({ title: asset ? "Asset updated" : "Asset registered" });
      setOpen(false);
      form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const onCategoryChange = (id: number) => {
    form.setValue("categoryId", id);
    if (!asset) {
      const cat = categories.find((c) => c.id === id);
      if (cat) {
        form.setValue("usefulLifeMonths", cat.defaultUsefulLifeMonths);
        form.setValue("depreciationMethod", cat.defaultDepreciationMethod as AssetFormValues["depreciationMethod"]);
      }
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl">
        <DialogHeader><DialogTitle>{asset ? "Edit asset" : "Register new asset"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="name" render={({ field }) => (
                <FormItem><FormLabel>Asset name<Req /></FormLabel><FormControl><Input {...field} data-testid="input-asset-name" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="categoryId" render={({ field }) => (
                <FormItem>
                  <FormLabel>Category<Req /></FormLabel>
                  <Select onValueChange={(v) => onCategoryChange(Number(v))} value={field.value ? String(field.value) : undefined}>
                    <FormControl><SelectTrigger data-testid="select-asset-category"><SelectValue placeholder="Select category" /></SelectTrigger></FormControl>
                    <SelectContent>{categories.filter((c) => c.active).map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="serialNumber" render={({ field }) => (
                <FormItem><FormLabel>Serial number (optional)</FormLabel><FormControl><Input {...field} value={field.value ?? ""} data-testid="input-asset-serial" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="location" render={({ field }) => (
                <FormItem><FormLabel>Location (optional)</FormLabel><FormControl><Input {...field} value={field.value ?? ""} data-testid="input-asset-location" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <FormField control={form.control} name="supplier" render={({ field }) => (
              <FormItem><FormLabel>Supplier (optional)</FormLabel><FormControl><Input {...field} value={field.value ?? ""} data-testid="input-asset-supplier" /></FormControl><FormMessage /></FormItem>
            )} />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <FormField control={form.control} name="acquisitionDate" render={({ field }) => (
                <FormItem><FormLabel>Acquisition date<Req /></FormLabel><FormControl><Input type="date" {...field} data-testid="input-asset-acquisition-date" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="acquisitionCost" render={({ field }) => (
                <FormItem><FormLabel>Acquisition cost (KES)<Req /></FormLabel><FormControl><Input type="number" step="0.01" {...field} value={field.value as any} data-testid="input-asset-cost" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="salvageValue" render={({ field }) => (
                <FormItem><FormLabel>Salvage value (KES)</FormLabel><FormControl><Input type="number" step="0.01" {...field} value={field.value as any} data-testid="input-asset-salvage" /></FormControl><FormMessage /></FormItem>
              )} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="usefulLifeMonths" render={({ field }) => (
                <FormItem><FormLabel>Useful life (months)<Req /></FormLabel><FormControl><Input type="number" {...field} value={field.value as any} data-testid="input-asset-useful-life" /></FormControl><FormMessage /></FormItem>
              )} />
              <FormField control={form.control} name="depreciationMethod" render={({ field }) => (
                <FormItem>
                  <FormLabel>Depreciation method<Req /></FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl><SelectTrigger data-testid="select-asset-method"><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>{DEPRECIATION_METHODS.map((m) => <SelectItem key={m} value={m}>{titleCase(m)}</SelectItem>)}</SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <FormField control={form.control} name="description" render={({ field }) => (
              <FormItem><FormLabel>Description (optional)</FormLabel><FormControl><Textarea {...field} value={field.value ?? ""} data-testid="input-asset-description" /></FormControl><FormMessage /></FormItem>
            )} />
            <FormField control={form.control} name="notes" render={({ field }) => (
              <FormItem><FormLabel>Notes (optional)</FormLabel><FormControl><Textarea {...field} value={field.value ?? ""} data-testid="input-asset-notes" /></FormControl><FormMessage /></FormItem>
            )} />
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-asset">{mutation.isPending ? "Saving..." : "Save asset"}</Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function DepreciationScheduleDialog({ asset, trigger }: { asset: Asset; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { data: schedule = [] } = useQuery<AssetDepreciationSchedule[]>({ queryKey: [`/api/assets/${asset.id}/depreciation-schedule`], enabled: open });
  const latestNbv = schedule.length > 0 ? schedule[schedule.length - 1].netBookValue : asset.acquisitionCost;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-lg">
        <DialogHeader><DialogTitle>Depreciation schedule — {asset.name}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-4 text-sm">
          <div><p className="text-xs text-muted-foreground">Acquisition cost</p><p className="font-medium tabular-nums">{formatKES(asset.acquisitionCost)}</p></div>
          <div><p className="text-xs text-muted-foreground">Current net book value</p><p className="font-medium tabular-nums">{formatKES(latestNbv)}</p></div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Period</TableHead>
              <TableHead className="text-right">Depreciation</TableHead>
              <TableHead className="text-right">Accumulated</TableHead>
              <TableHead className="text-right">NBV</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {schedule.length === 0 && (
              <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground py-6">No depreciation runs yet for this asset.</TableCell></TableRow>
            )}
            {schedule.map((row) => (
              <TableRow key={row.id} data-testid={`row-depreciation-${row.id}`}>
                <TableCell>{row.periodMonth}</TableCell>
                <TableCell className="text-right tabular-nums">{formatKES(row.depreciationAmount)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatKES(row.accumulatedDepreciation)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatKES(row.netBookValue)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </DialogContent>
    </Dialog>
  );
}

function RunDepreciationDialog({ trigger }: { trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [periodMonth, setPeriodMonth] = useState(todayISO().slice(0, 7));
  const { toast } = useToast();

  const mutation = useMutation({
    mutationFn: () => apiRequest("POST", "/api/assets/run-depreciation", { periodMonth }),
    onSuccess: async (res) => {
      const data = await res.json();
      queryClient.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith("/api/assets") });
      toast({ title: "Depreciation posted", description: `Total depreciation: ${formatKES(data.totalDepreciation)} — journal entry posted to Finance.` });
      setOpen(false);
    },
    onError: (err: Error) => toast({ title: "Could not run depreciation", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader><DialogTitle>Run depreciation for a period</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div>
            <label className="text-sm font-medium">Period month</label>
            <Input type="month" value={periodMonth} onChange={(e) => setPeriodMonth(e.target.value)} data-testid="input-depreciation-period" />
          </div>
          <p className="text-xs text-muted-foreground">
            This computes straight-line depreciation for every active asset for the selected month, posts one summarized journal entry to Finance (debiting Depreciation Expense, crediting Accumulated Depreciation per asset category's GL mapping, or the system defaults), and records a schedule row per asset. A period can only be run once.
          </p>
          <DialogFooter>
            <Button onClick={() => mutation.mutate()} disabled={mutation.isPending} data-testid="button-confirm-run-depreciation">
              {mutation.isPending ? "Running..." : "Run depreciation"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type AssetIssue = { id: number; title: string; category: string; location: string | null; reportedBy: string; priority: string; status: string; assignedTo: string | null; createdAt: number; resolvedAt: number | null; closedAt: number | null };
const issueStatusVariant: Record<string, "default" | "secondary" | "outline" | "destructive"> = { open: "destructive", in_progress: "default", resolved: "secondary", closed: "outline" };
const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** An asset's maintenance history; Maintenance users can also report a new issue or attach an existing one here. */
function AssetMaintenanceDialog({ asset, counts }: { asset: Asset; counts?: { total: number; open: number } }) {
  const { toast } = useToast();
  const { data: user } = useCurrentUser();
  const canMaintain = may(user, "MNT002");
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState("");
  const key = `/api/assets/${asset.id}/maintenance`;
  const { data: issues = [], isLoading } = useQuery<AssetIssue[]>({ queryKey: [key], enabled: open });
  const { data: all = [] } = useQuery<MaintenanceIssue[]>({ queryKey: ["/api/maintenance-issues"], enabled: open && canMaintain });
  const unattached = all.filter((i) => !i.assetId).sort((a, b) => b.createdAt - a.createdAt);
  const link = useMutation({
    mutationFn: async ({ id, assetId }: { id: number; assetId: number | null }) => (await apiRequest("PATCH", `/api/maintenance-issues/${id}`, { assetId })).json(),
    onSuccess: (_d, v) => { invalidateMaintenanceLinks(); setPick(""); toast({ title: v.assetId ? "Issue attached" : "Issue detached", description: `Issue #${v.id} · ${asset.name}` }); },
    onError: (err: Error) => toast({ title: "Couldn't update the issue", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const preset: AssetOption = { id: asset.id, assetNumber: asset.assetNumber, name: asset.name, location: asset.location ?? null, status: asset.status };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" className="relative" title="Maintenance" aria-label={`Maintenance for ${asset.name}`} data-testid={`button-asset-maintenance-${asset.id}`}>
          <Wrench className="h-4 w-4" />
          {!!counts?.total && <span className={`absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full text-[10px] leading-4 text-center ${counts.open ? "bg-destructive text-destructive-foreground" : "bg-muted text-foreground"}`} data-testid={`badge-asset-maintenance-${asset.id}`}>{counts.open || counts.total}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-w-2xl">
        <DialogHeader><DialogTitle>Maintenance — {asset.name}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">{asset.assetNumber}{asset.location ? ` · ${asset.location}` : ""} · {issues.length} issue{issues.length === 1 ? "" : "s"} on record</p>
        {canMaintain && asset.status !== "disposed" && (
          <div className="flex flex-wrap items-end gap-2 rounded-md border p-3">
            <ReportIssueDialog presetAsset={preset} trigger={<Button size="sm" data-testid={`button-asset-report-issue-${asset.id}`}><Plus className="h-4 w-4 mr-1" />Report an issue</Button>} />
            <div className="flex-1 min-w-[12rem]">
              <Select value={pick} onValueChange={setPick}>
                <SelectTrigger data-testid={`select-asset-attach-issue-${asset.id}`}><SelectValue placeholder={unattached.length ? "Attach an existing issue…" : "No unattached issues"} /></SelectTrigger>
                <SelectContent>{unattached.map((i) => <SelectItem key={i.id} value={String(i.id)}>#{i.id} {i.title}{i.location ? ` (${i.location})` : ""} · {titleCase(i.status)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button size="sm" variant="outline" disabled={!pick || link.isPending} onClick={() => link.mutate({ id: Number(pick), assetId: asset.id })} data-testid={`button-asset-attach-issue-${asset.id}`}>Attach</Button>
          </div>
        )}
        {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : issues.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center" data-testid={`empty-asset-maintenance-${asset.id}`}>No maintenance recorded for this asset yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Ref</TableHead><TableHead>Reported</TableHead><TableHead>Issue</TableHead><TableHead>Status</TableHead>{canMaintain && <TableHead className="text-right"></TableHead>}</TableRow></TableHeader>
              <TableBody>
                {issues.map((i) => (
                  <TableRow key={i.id} data-testid={`row-asset-issue-${i.id}`}>
                    <TableCell className="font-mono text-xs">#{i.id}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{day(i.createdAt)}</TableCell>
                    <TableCell><div className="font-medium">{i.title}</div><div className="text-xs text-muted-foreground">{[(MAINTENANCE_CATEGORY_LABELS as Record<string, string>)[i.category] ?? titleCase(i.category), titleCase(i.priority), i.reportedBy, i.closedAt ? `closed ${day(i.closedAt)}` : i.resolvedAt ? `resolved ${day(i.resolvedAt)}` : null].filter(Boolean).join(" · ")}</div></TableCell>
                    <TableCell><Badge variant={issueStatusVariant[i.status] ?? "outline"}>{titleCase(i.status)}</Badge></TableCell>
                    {canMaintain && <TableCell className="text-right"><Button size="sm" variant="ghost" className="h-8 px-2 text-muted-foreground" title="Detach from this asset" aria-label={`Detach issue ${i.id}`} disabled={link.isPending} onClick={() => link.mutate({ id: i.id, assetId: null })} data-testid={`button-detach-issue-${i.id}`}><Unlink className="h-3.5 w-3.5 mr-1" />Detach</Button></TableCell>}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function Assets() {
  const [pageTab, setPageTab] = usePageTab("/assets", "register");
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();
  const canDelete = may(currentUser, "AST005");
  const [dispose, setDispose] = useState<Asset | null>(null), [undo, setUndo] = useState<Asset | null>(null);

  const { data: assets = [], isLoading } = useQuery<Asset[]>({ queryKey: ["/api/assets"] });
  const { data: categories = [] } = useQuery<AssetCategory[]>({ queryKey: ["/api/asset-categories"] });
  const { data: accounts = [] } = useQuery<ChartOfAccount[]>({ queryKey: ["/api/assets/gl-accounts"] });
  const { data: mCounts = {} } = useQuery<Record<number, { total: number; open: number }>>({ queryKey: ["/api/assets/maintenance-counts"] });

  const deleteAsset = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/assets/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/assets"] }); toast({ title: "Asset removed" }); },
    onError: (err: Error) => toast({ title: "Could not remove asset", description: extractErrorMessage(err.message), variant: "destructive" }),
  });
  const deleteCategory = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/asset-categories/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/asset-categories"] }); toast({ title: "Category removed" }); },
    onError: (err: Error) => toast({ title: "Could not remove category", description: extractErrorMessage(err.message), variant: "destructive" }),
  });

  const categoryName = (id: number) => categories.find((c) => c.id === id)?.name ?? "—";
  const activeCount = assets.filter((a) => a.status === "active").length;
  const disposedCount = assets.filter((a) => a.status === "disposed").length;
  const totalCost = assets.filter((a) => a.status !== "disposed").reduce((s, a) => s + a.acquisitionCost, 0);

  return (
  <div className="p-4 sm:p-6 space-y-6 w-full">
      <PageHeader
        title="Assets"
        description="Fixed asset register with automatic straight-line depreciation, posted to Finance as journal entries each period."
        action={<RunDepreciationDialog trigger={<Button size="sm" variant="default" data-testid="button-run-depreciation"><PlayCircle className="h-4 w-4 mr-1" /> Run depreciation</Button>} />}
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Active assets" value={String(activeCount)} icon={Boxes} accent="muted" testId="stat-assets-active" />
        <StatCard label="Cost of assets held" value={formatKES(totalCost)} icon={Wallet} accent="success" testId="stat-assets-cost" />
        <StatCard label="Sold or written off" value={String(disposedCount)} icon={PackageX} accent="warning" testId="stat-assets-disposed" />
        <StatCard label="Categories" value={String(categories.length)} icon={Tags} testId="stat-assets-categories" />
      </div>

      <Tabs page value={pageTab} onValueChange={setPageTab} className="w-full">
        <TabsList>
          <TabsTrigger value="register" data-testid="tab-asset-register">Asset Register</TabsTrigger>
          <TabsTrigger value="categories" data-testid="tab-asset-categories">Categories</TabsTrigger>
        </TabsList>

        <TabsContent value="register" className="space-y-4 mt-4">
          <div className="flex justify-end">
            <AssetFormDialog categories={categories} trigger={<Button size="sm" data-testid="button-new-asset"><Plus className="h-4 w-4 mr-1" /> Register asset</Button>} />
          </div>
          <Card>
            {isLoading ? (
              <div className="p-6 text-sm text-muted-foreground">Loading assets…</div>
            ) : assets.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No assets registered yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Asset #</TableHead>
                      <TableHead>Name</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Acquired</TableHead>
                      <TableHead className="text-right">Cost</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {assets.map((a) => (
                      <TableRow key={a.id} data-testid={`row-asset-${a.id}`}>
                        <TableCell className="font-mono text-xs">{a.assetNumber}</TableCell>
                        <TableCell className="font-medium">{a.name}</TableCell>
                        <TableCell>{categoryName(a.categoryId)}</TableCell>
                        <TableCell>{a.acquisitionDate}</TableCell>
                        <TableCell className="text-right tabular-nums">{formatKES(a.acquisitionCost)}</TableCell>
                        <TableCell><Badge variant={statusVariant[a.status] ?? "outline"}>{a.disposalKind === "sold" ? "Sold" : a.disposalKind === "written_off" ? "Written off" : titleCase(a.status)}</Badge>
                          {a.status === "disposed" && a.disposalGain !== null && <div className="mt-0.5 whitespace-nowrap text-xs text-muted-foreground">{a.disposalGain < 0 ? "Loss" : "Gain"} {formatKES(Math.abs(a.disposalGain))}</div>}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <AssetMaintenanceDialog asset={a} counts={mCounts[a.id]} />
                            <DepreciationScheduleDialog asset={a} trigger={<Button size="icon" variant="ghost" data-testid={`button-view-schedule-${a.id}`}><Eye className="h-4 w-4" /></Button>} />
                            {a.status !== "disposed" && (
                              <AssetFormDialog asset={a} categories={categories} trigger={<Button size="icon" variant="ghost" data-testid={`button-edit-asset-${a.id}`}><Pencil className="h-4 w-4" /></Button>} />
                            )}
                            {a.status !== "disposed" && (
                              may(currentUser, "AST004") && <Button size="icon" variant="ghost" title="Sell or write off" onClick={() => setDispose(a)} data-testid={`button-dispose-asset-${a.id}`}><PackageX className="h-4 w-4" /></Button>
                            )}
                            {a.status === "disposed" && may(currentUser, "AST004") && (
                              <Button size="icon" variant="ghost" title="Put back" onClick={() => setUndo(a)} data-testid={`button-undo-dispose-${a.id}`}><Undo2 className="h-4 w-4" /></Button>
                            )}
                            {canDelete && (
                              <AlertDialog>
                                <AlertDialogTrigger asChild><Button size="icon" variant="ghost" data-testid={`button-delete-asset-${a.id}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader><AlertDialogTitle>Delete asset {a.name}?</AlertDialogTitle><AlertDialogDescription>This can't be undone.</AlertDialogDescription></AlertDialogHeader>
                                  <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => deleteAsset.mutate(a.id)}>Delete</AlertDialogAction></AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="categories" className="space-y-4 mt-4">
          <div className="flex justify-end">
            <CategoryFormDialog accounts={accounts} trigger={<Button size="sm" data-testid="button-new-category"><Plus className="h-4 w-4 mr-1" /> Add category</Button>} />
          </div>
          <Card>
            {categories.length === 0 ? (
              <div className="p-8 text-center text-sm text-muted-foreground">No asset categories yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Default useful life</TableHead>
                      <TableHead>Default method</TableHead>
                      <TableHead>GL mapping</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {categories.map((c) => (
                      <TableRow key={c.id} data-testid={`row-category-${c.id}`}>
                        <TableCell className="font-medium">{c.name}</TableCell>
                        <TableCell>{c.defaultUsefulLifeMonths} months</TableCell>
                        <TableCell>{titleCase(c.defaultDepreciationMethod)}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {c.depreciationExpenseAccountId || c.accumulatedDepreciationAccountId || c.assetAccountId || c.disposalAccountId ? "Custom" : "System default"}
                        </TableCell>
                        <TableCell><Badge variant={c.active ? "secondary" : "outline"}>{c.active ? "Active" : "Inactive"}</Badge></TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <CategoryFormDialog category={c} accounts={accounts} trigger={<Button size="icon" variant="ghost" data-testid={`button-edit-category-${c.id}`}><Pencil className="h-4 w-4" /></Button>} />
                            {canDelete && (
                              <AlertDialog>
                                <AlertDialogTrigger asChild><Button size="icon" variant="ghost" data-testid={`button-delete-category-${c.id}`}><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader><AlertDialogTitle>Delete category {c.name}?</AlertDialogTitle><AlertDialogDescription>This can't be undone. Assets already using this category will keep their reference.</AlertDialogDescription></AlertDialogHeader>
                                  <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => deleteCategory.mutate(c.id)}>Delete</AlertDialogAction></AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>
      {dispose && <DisposeDialog asset={dispose} onClose={() => setDispose(null)} />}
      {undo && <ReverseDialog title={`Put ${undo.name} back?`} description="It returns to the asset register and its Finance entry is cancelled." endpoint={`/api/assets/${undo.id}/undo-disposal`} invalidate={["/api/assets"]} done="Asset put back" confirm="Put back" onClose={() => setUndo(null)} />}
    </div>
  );
}
