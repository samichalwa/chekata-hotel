// Puts a booking, a group or a restaurant bill on a company's account, and shows which company it is on.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { Req } from "@/components/required";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { formatKES } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { LinkKind } from "@shared/companies";

const P = "/api/companies";
type Link = { kind: LinkKind; id: number; companyId: number; name: string };
export const refreshCompanies = () => [P, "/api/accommodation-bookings", "/api/facility-bookings", "/api/booking-groups", "/api/pos/customers", "/api/orders", "/api/documents", "/api/guest-deposits"].forEach((k) => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(k) }));
/** Bookings and bills on a company's account. */
export function useCompanyLinks(kind: LinkKind) {
  const { data = [] } = useQuery<Link[]>({ queryKey: [`${P}/links`] });
  return new Map(data.filter((l) => l.kind === kind).map((l) => [l.id, l]));
}
export const OnAccount = ({ l }: { l?: Link }) => (l ? <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground" data-testid={`text-on-account-${l.kind}-${l.id}`}><Building2 className="h-3 w-3 shrink-0" />On account: {l.name}</div> : null);

export function CompanyCharge({ kind, id, due, what, link, wide }: { kind: LinkKind; id: number; due: number; what: string; link?: Link; wide?: boolean }) {
  const { data: user } = useCurrentUser(), can = may(user, "ACC026"), [open, setOpen] = useState(false), [to, setTo] = useState(""), { toast } = useToast();
  const { data: list } = useQuery<{ id: number; name: string; left: number }[]>({ queryKey: [`${P}/choices`], enabled: open });
  const save = useMutation({ mutationFn: async (companyId: number | null) => (await apiRequest("PUT", `${P}/links/${kind}/${id}`, { companyId })).json(), onSuccess: (r: any) => { refreshCompanies(); setOpen(false); toast({ title: r.name ? `Charged to ${r.name}` : "Taken off the company account", description: r.name ? `${formatKES(r.left)} of its credit limit is left.` : undefined }); }, onError: (e) => toast({ title: "Not done", description: errText(e), variant: "destructive" }) });
  if (!can || (!link && !(due > 0.5))) return null;
  const pick = list?.find((c) => String(c.id) === to), short = !!pick && !link && due > pick.left + 0.5, title = link ? "Company account" : "Charge to a company";
  return <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (o) setTo(link ? String(link.companyId) : ""); }}><DialogTrigger asChild>{wide ? <Button size="sm" variant="outline" data-testid={`button-company-${kind}-${id}`}><Building2 className="mr-1 h-4 w-4" />{title}</Button> : <Button size="icon" variant="ghost" title={title} data-testid={`button-company-${kind}-${id}`}><Building2 className="h-4 w-4" /></Button>}</DialogTrigger>
    <DialogContent><DialogHeader className="text-left"><DialogTitle>{title}</DialogTitle><DialogDescription>{what}. {formatKES(due)} is owed.{!link && (kind === "bill" ? " The bill is closed and the company pays later." : " The booking is confirmed and the company pays later.")}</DialogDescription></DialogHeader>
      <div className="space-y-1"><Label htmlFor="cc-to">Company<Req /></Label><Select value={to} onValueChange={setTo}><SelectTrigger id="cc-to" data-testid="select-company"><SelectValue placeholder={list && !list.length ? "No companies yet" : "Choose"} /></SelectTrigger><SelectContent>{list?.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent></Select>
        {pick && <p className={`text-sm ${short ? "text-destructive" : "text-muted-foreground"}`}>{formatKES(pick.left)} of its credit limit is left.</p>}{list && !list.length && <p className="text-sm text-muted-foreground">Add the company first under Company accounts.</p>}</div>
      <DialogFooter className="gap-2">{link && <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate(null)} data-testid="button-company-remove">Take off the account</Button>}<Button disabled={!to || short || save.isPending || (!!link && Number(to) === link.companyId)} onClick={() => save.mutate(Number(to))} data-testid="button-company-save">{link ? "Change company" : "Charge to this company"}</Button></DialogFooter></DialogContent></Dialog>;
}
