import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Save, Undo2 } from "lucide-react";
import { SET_APART, give, take } from "@shared/access-grants";
import type { AccessRole } from "@shared/access-types";
import { CodeNames, PrefixPicker, codeList, found, refreshAccess, useColumns, useRegister, whatCame, without } from "@/components/access/parts";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

/** Rows are permission codes, columns are roles. Nothing is saved until Save, which first lists what changes. */
export function PermissionMatrix() {
  const { data: user } = useCurrentUser(), { toast } = useToast(), { register, names } = useRegister();
  const { data: roles = [] } = useQuery<AccessRole[]>({ queryKey: ["/api/access/roles"] });
  const [draft, setDraft] = useState<Record<string, Set<string>>>({}), [prefix, setPrefix] = useState("GEN"), [search, setSearch] = useState(""), [said, setSaid] = useState(""), [check, setCheck] = useState(false);
  const canEdit = may(user, "SYS007");
  const saved = useMemo(() => new Map(roles.map((r) => [r.code, new Set(r.codes)])), [roles]);
  const held = (role: string) => draft[role] ?? saved.get(role) ?? new Set<string>();
  const changes = roles.map((r) => ({ role: r.code, add: without(held(r.code), saved.get(r.code)!), remove: without(saved.get(r.code)!, held(r.code)), holders: r.holders })).filter((c) => c.add.length || c.remove.length);
  const rows = (register?.codes ?? []).filter((c) => (search.trim() ? found(search, c.code, c.name) : c.code.startsWith(prefix)));
  const { ref, shown, pager } = useColumns(roles, 116, 92);
  const allNames = useMemo(() => new Map([...Array.from(names), ...roles.map((r) => [r.code, { name: r.name, description: r.description }] as const)]), [names, roles]);

  const tick = (role: string, code: string) => {
    const before = held(role), on = before.has(code), after = on ? take(before, code) : give(before, code);
    setDraft((d) => ({ ...d, [role]: after }));
    const apart = register!.codes.filter((c) => c.screen === code && SET_APART.has(c.code)).map((c) => c.code);
    setSaid(on ? (before.size - after.size > 1 ? `${role}: taking away ${code} also took ${codeList(without(before, after).filter((c) => c !== code))}.` : "") : whatCame(code, before, after, apart) && `${role}: ${whatCame(code, before, after, apart)}`);
  };
  const save = useMutation({
    mutationFn: async () => { await apiRequest("PUT", "/api/access/matrix", { changes: changes.map(({ role, add, remove }) => ({ role, add, remove })) }); },
    onSuccess: async () => { await refreshAccess(); setDraft({}); setSaid(""); setCheck(false); toast({ title: "Permission matrix saved" }); },
    onError: (e) => { setCheck(false); toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });

  return (
    <Card className="space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-full sm:w-64" placeholder="Search by code or name" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-codes" />
        {pager}
        {canEdit && <div className="ml-auto flex gap-2">
          {changes.length > 0 && <Button variant="outline" onClick={() => { setDraft({}); setSaid(""); }} data-testid="button-undo-matrix"><Undo2 className="mr-1 h-4 w-4" />Undo</Button>}
          <Button disabled={!changes.length} onClick={() => setCheck(true)} data-testid="button-save-matrix"><Save className="mr-1 h-4 w-4" />Save</Button>
        </div>}
      </div>
      {!search.trim() && <PrefixPicker value={prefix} onPick={setPrefix} />}
      <CodeNames names={allNames} idle="Point at or tap a code to see its name.">
        {said && <p className="rounded-md border border-primary/40 px-3 py-1.5 text-sm" role="status" data-testid="text-also-given">{said}</p>}
        <div ref={ref} className="overflow-hidden rounded-md border border-border">
          <table className="w-full table-fixed text-sm">
            <thead><tr className="border-b border-border bg-muted/50">
              <th scope="col" className="w-[116px] px-3 py-2 text-left font-medium">Permission</th>
              {shown.map((r) => <th key={r.code} scope="col" data-code={r.code} title={r.name} className={cn("px-1 py-2 text-center font-mono text-xs font-medium", !r.active && "text-muted-foreground line-through")}>{r.code}</th>)}
            </tr></thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.code} data-code={c.code} className="border-b border-border last:border-0 hover:bg-muted/40" data-testid={`row-code-${c.code}`}>
                  <th scope="row" className={cn("py-0 text-left font-mono text-xs", c.screen ? "pl-7 font-normal text-muted-foreground" : "pl-3 font-semibold")}><span tabIndex={0} title={c.name} aria-label={`${c.code}, ${c.name}`} className="inline-block py-2">{c.code}</span></th>
                  {shown.map((r) => {
                    const now = held(r.code).has(c.code), was = saved.get(r.code)!.has(c.code);
                    return <td key={r.code} className={cn("text-center", now !== was && "bg-primary/10")}>
                      <label className="flex min-h-9 cursor-pointer items-center justify-center"><Checkbox checked={now} disabled={!canEdit} onCheckedChange={() => tick(r.code, c.code)} aria-label={`${c.code} ${c.name}, role ${r.code}`} data-testid={`tick-${r.code}-${c.code}`} /></label>
                    </td>;
                  })}
                </tr>
              ))}
              {register && !rows.length && <tr><td colSpan={shown.length + 1} className="p-4 text-center text-muted-foreground">No code or name matches.</td></tr>}
            </tbody>
          </table>
        </div>
      </CodeNames>
      <AlertDialog open={check} onOpenChange={setCheck}>
        <AlertDialogContent className="max-h-[85dvh] overflow-y-auto">
          <AlertDialogHeader><AlertDialogTitle>Save these changes?</AlertDialogTitle><AlertDialogDescription>They apply to everyone in the role straight away.</AlertDialogDescription></AlertDialogHeader>
          <div className="space-y-3 text-sm">
            {changes.map((c) => <div key={c.role} data-testid={`change-${c.role}`}>
              <p className="font-medium"><span className="font-mono">{c.role}</span> · {c.holders} {c.holders === 1 ? "person" : "people"}</p>
              {!!c.add.length && <p>Added: <span className="font-mono text-xs">{c.add.sort().join(", ")}</span></p>}
              {!!c.remove.length && <p>Removed: <span className="font-mono text-xs">{c.remove.sort().join(", ")}</span></p>}
            </div>)}
          </div>
          <AlertDialogFooter><AlertDialogCancel>Go back</AlertDialogCancel><AlertDialogAction disabled={save.isPending} onClick={(e) => { e.preventDefault(); save.mutate(); }} data-testid="button-confirm-matrix">Save changes</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
