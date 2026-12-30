// Settings → Taxes: the taxes and the income each applies to.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Req } from "@/components/required";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { errText } from "@/lib/api-error";
import { useToast } from "@/hooks/use-toast";
import { may, useCurrentUser } from "@/hooks/use-auth";
import type { Tax } from "@shared/schema";

const taxFormSchema = z.object({
  name: z.string().min(1, "Tax name is required"),
  ratePercent: z.coerce.number().min(0, "Rate can't be negative").max(100, "Rate can't exceed 100%"),
  active: z.coerce.number(),
  appliesAccommodation: z.coerce.number(),
  appliesFacilities: z.coerce.number(),
  appliesBar: z.coerce.number(),
  appliesRestaurant: z.coerce.number(),
  appliesTenancy: z.coerce.number(),
  appliesWater: z.coerce.number(),
  appliesShop: z.coerce.number(),
});

type TaxFormValues = z.infer<typeof taxFormSchema>;
type TaxFormInput = z.input<typeof taxFormSchema>;

function TaxFormDialog({ tax, trigger }: { tax?: Tax; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const form = useForm<TaxFormInput, any, TaxFormValues>({
    resolver: zodResolver(taxFormSchema),
    defaultValues: tax
      ? { name: tax.name, ratePercent: tax.ratePercent, active: tax.active, appliesAccommodation: tax.appliesAccommodation, appliesFacilities: tax.appliesFacilities, appliesBar: tax.appliesBar, appliesRestaurant: tax.appliesRestaurant, appliesTenancy: tax.appliesTenancy, appliesWater: tax.appliesWater, appliesShop: tax.appliesShop }
      : { name: "", ratePercent: 0, active: 1, appliesAccommodation: 0, appliesFacilities: 0, appliesBar: 0, appliesRestaurant: 0, appliesTenancy: 0, appliesWater: 0, appliesShop: 0 },
  });

  const mutation = useMutation({
    mutationFn: async (values: TaxFormValues) => {
      if (tax) return apiRequest("PATCH", `/api/taxes/${tax.id}`, values);
      return apiRequest("POST", "/api/taxes", values);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/taxes"] });
      toast({ title: tax ? "Tax updated" : "Tax added" });
      setOpen(false);
      form.reset();
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: errText(err), variant: "destructive" }),
  });

  const revenueStreams: { key: keyof TaxFormValues; label: string }[] = [
    { key: "appliesAccommodation", label: "Accommodation" },
    { key: "appliesFacilities", label: "Conference & Movie Room" },
    { key: "appliesBar", label: "Bar" },
    { key: "appliesRestaurant", label: "Restaurant" },
    { key: "appliesTenancy", label: "Tenancy" },
    { key: "appliesWater", label: "Water Sales" },
    { key: "appliesShop", label: "Hotel Shop" },
  ];

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{tax ? "Edit tax" : "Add tax"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="name" render={({ field }) => (
                <FormItem>
                  <FormLabel>Tax name<Req /></FormLabel>
                  <FormControl><Input placeholder="e.g. VAT, Catering Levy" {...field} data-testid="input-tax-name" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="ratePercent" render={({ field }) => (
                <FormItem>
                  <FormLabel>Rate (%)<Req /></FormLabel>
                  <FormControl><Input type="number" step="0.01" {...field} value={field.value as any} data-testid="input-tax-rate" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <FormItem>
              <FormLabel>Applies to (revenue streams)</FormLabel>
              <FormDescription>Prices are entered tax-inclusive; this tax's share will be back-calculated and shown on invoices for the streams checked below.</FormDescription>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {revenueStreams.map((rs) => (
                  <FormField key={rs.key} control={form.control} name={rs.key} render={({ field }) => (
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox checked={field.value === 1} onCheckedChange={(c) => field.onChange(c ? 1 : 0)} data-testid={`checkbox-tax-${rs.key}`} />
                      {rs.label}
                    </label>
                  )} />
                ))}
              </div>
            </FormItem>
            <FormField control={form.control} name="active" render={({ field }) => (
              <FormItem className="flex items-center justify-between rounded-md border border-border p-3">
                <FormLabel className="mb-0">Active</FormLabel>
                <FormControl>
                  <Switch checked={field.value === 1} onCheckedChange={(c) => field.onChange(c ? 1 : 0)} data-testid="switch-tax-active" />
                </FormControl>
              </FormItem>
            )} />
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-tax">
                {mutation.isPending ? "Saving..." : "Save tax"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export function TaxesList() {
  const { toast } = useToast();
  const { data: me } = useCurrentUser(), can = may(me, "DEF026");
  const { data: taxes = [], isLoading } = useQuery<Tax[]>({ queryKey: ["/api/taxes"] });

  const deleteTax = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/taxes/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/taxes"] }); toast({ title: "Tax removed" }); },
    onError: (err: Error) => toast({ title: "Couldn't remove tax", description: errText(err), variant: "destructive" }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground max-w-2xl">
          Prices entered elsewhere in the system already include tax. Add up to several taxes and tick which revenue streams each one applies to — the amount is back-calculated and shown on invoices without changing the total the guest pays.
        </p>
        {can && <TaxFormDialog trigger={<Button size="sm" data-testid="button-new-tax"><Plus className="h-4 w-4 mr-1" /> Add tax</Button>} />}
      </div>
      <Card>
        {isLoading ? (
          <div className="p-6 text-sm text-muted-foreground">Loading taxes…</div>
        ) : taxes.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">No taxes configured yet. Add one when you're ready — invoices work fine without any.</div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead>Applies to</TableHead>
                  <TableHead>Status</TableHead>
                  {can && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {taxes.map((t) => {
                  const streams = [
                    t.appliesAccommodation && "Accommodation",
                    t.appliesFacilities && "Conference & Movie Room",
                    t.appliesBar && "Bar",
                    t.appliesRestaurant && "Restaurant",
                    t.appliesTenancy && "Tenancy",
                    t.appliesWater && "Water Sales",
                    t.appliesShop && "Hotel Shop",
                  ].filter(Boolean) as string[];
                  return (
                    <TableRow key={t.id} data-testid={`row-tax-${t.id}`}>
                      <TableCell className="font-medium">{t.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{t.ratePercent}%</TableCell>
                      <TableCell>
                        {streams.length === 0 ? <span className="text-muted-foreground">None</span> : (
                          <div className="flex flex-wrap gap-1">{streams.map((s) => <Badge key={s} variant="outline">{s}</Badge>)}</div>
                        )}
                      </TableCell>
                      <TableCell><Badge variant={t.active ? "secondary" : "outline"}>{t.active ? "Active" : "Inactive"}</Badge></TableCell>
                      {can && <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <TaxFormDialog tax={t} trigger={
                            <Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-tax-${t.id}`}><Pencil className="h-4 w-4" /></Button>
                          } />
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button size="icon" variant="ghost" title="Delete" data-testid={`button-delete-tax-${t.id}`}><Trash2 className="h-4 w-4" /></Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Remove {t.name}?</AlertDialogTitle>
                                <AlertDialogDescription>This tax will no longer apply to future invoices.</AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => deleteTax.mutate(t.id)}>Delete</AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </TableCell>}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
}
