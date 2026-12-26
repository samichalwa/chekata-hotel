import { Req } from "@/components/required";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { titleCase } from "@/lib/format";

type Setup = { barStoreId: number | null; restaurantStoreId: number | null; cogsAccountId: number | null; from: number | null; stores: { id: number; name: string }[]; accounts: { id: number; code: string; name: string }[]; missing: { name: string; category: string }[] };

/** Which store each outlet sells from, and the account its cost goes to. */
export function FnbStockCard() {
  const { toast } = useToast();
  const { data: user } = useCurrentUser();
  const { data } = useQuery<Setup>({ queryKey: ["/api/fnb-stock/setup"] });
  const [bar, setBar] = useState("none"), [rest, setRest] = useState("none"), [cogs, setCogs] = useState("");
  useEffect(() => { if (data) { setBar(String(data.barStoreId ?? "none")); setRest(String(data.restaurantStoreId ?? "none")); setCogs(data.cogsAccountId ? String(data.cogsAccountId) : ""); } }, [data]);
  const save = useMutation({
    mutationFn: () => apiRequest("PUT", "/api/fnb-stock/setup", { barStoreId: bar === "none" ? null : Number(bar), restaurantStoreId: rest === "none" ? null : Number(rest), cogsAccountId: cogs ? Number(cogs) : null }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/fnb-stock/setup"] }); toast({ title: "Saved" }); },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });
  if (!data) return null;
  const edit = may(user, "FNB016"), on = bar !== "none" || rest !== "none";
  const store = (label: string, value: string, set: (v: string) => void, id: string) => (
    <div className="space-y-1.5"><Label>{label}</Label>
      <Select value={value} onValueChange={set} disabled={!edit}><SelectTrigger data-testid={id}><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value="none">Not taking from stock</SelectItem>{data.stores.map((s) => <SelectItem key={s.id} value={String(s.id)}>{s.name}</SelectItem>)}</SelectContent></Select></div>);
  return (
    <Card className="space-y-3 p-4" data-testid="card-fnb-stock">
      <div><h2 className="font-semibold">Stock from sales</h2><p className="text-sm text-muted-foreground">When a dish is sold, its recipe ingredients leave the store chosen here and their cost goes to Finance.</p></div>
      <div className="grid gap-3 sm:grid-cols-3">
        {store("Bar sells from", bar, setBar, "select-bar-store")}
        {store("Restaurant sells from", rest, setRest, "select-restaurant-store")}
        <div className="space-y-1.5"><Label>Cost of sales account{on && <Req />}</Label>
          <Select value={cogs} onValueChange={setCogs} disabled={!edit}><SelectTrigger data-testid="select-fnb-cogs"><SelectValue placeholder="Choose the account" /></SelectTrigger>
            <SelectContent>{data.accounts.map((a) => <SelectItem key={a.id} value={String(a.id)}>{a.code} {a.name}</SelectItem>)}</SelectContent></Select></div>
      </div>
      {data.missing.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground" data-testid="text-missing-recipes">{data.missing.length} menu {data.missing.length === 1 ? "item has" : "items have"} no recipe, so selling them takes nothing from stock</summary>
        <p className="pt-2">{data.missing.map((m) => `${m.name} (${titleCase(m.category)})`).join(", ")}</p></details>}
      {edit && <div className="flex justify-end"><Button size="sm" disabled={save.isPending || (on && !cogs)} onClick={() => save.mutate()} data-testid="button-save-fnb-stock">{save.isPending ? "Saving…" : "Save"}</Button></div>}
    </Card>
  );
}
