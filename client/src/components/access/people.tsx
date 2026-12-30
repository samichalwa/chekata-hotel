import { Req } from "@/components/required";
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Copy, Minus } from "lucide-react";
import { RETIRED_CODES } from "@shared/access-codes";
import { SET_APART, areasOf, give, ownFor, take } from "@shared/access-grants";
import type { AccessPerson, AccessRole, OwnPermission } from "@shared/access-types";
import { CodeBox, codesIn, typeCodes, wrongCode } from "@/components/access/code-box";
import { CodeNames, PrefixPicker, codeList, found, refreshAccess, useColumns, useRegister, whatCame, without } from "@/components/access/parts";
import { DownloadExcel } from "@/components/report-period";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

/** Rows are people, columns are user access codes. Click a person to change what they may do. */
export function UserAccess() {
  const { data: user } = useCurrentUser(), { register, names } = useRegister();
  const { data: people = [], isLoading } = useQuery<AccessPerson[]>({ queryKey: ["/api/access/people"], refetchOnMount: "always" });
  const { data: roles = [] } = useQuery<AccessRole[]>({ queryKey: ["/api/access/roles"] });
  const [search, setSearch] = useState(""), [open, setOpen] = useState<AccessPerson | null>(null);
  const { ref, shown, pager } = useColumns(register?.areas ?? [], 150, 62);
  const rows = people.filter((p) => found(search, p.fullName, p.username, p.roles.join(" "), p.areas.join(" "))).slice(0, 200);
  return (
    <Card className="space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-2"><Input className="w-full sm:w-64" placeholder="Search by person, role or code" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-people" />{pager}<div className="sm:ml-auto"><DownloadExcel href="/api/access/people/export" /></div></div>
      <CodeNames names={names} idle="Choose a person to change their access.">
        <div ref={ref} className="overflow-hidden rounded-md border border-border">
          <table className="w-full table-fixed text-sm">
            <thead><tr className="border-b border-border bg-muted/50"><th scope="col" className="w-[150px] px-3 py-2 text-left font-medium">Person</th>
              {shown.map((a) => <th key={a.code} scope="col" data-code={a.code} title={a.name} className="px-0.5 py-2 text-center font-mono text-[11px] font-medium">{a.code}</th>)}</tr></thead>
            <tbody>
              {rows.map((p) => <tr key={p.id} className="border-b border-border last:border-0 hover:bg-muted/40" data-testid={`row-person-${p.id}`}>
                <th scope="row" className="p-0 text-left font-normal"><button type="button" onClick={() => setOpen(p)} className="block min-h-10 w-full px-3 py-1.5 text-left hover:underline" data-testid={`button-person-${p.id}`}>
                  <span className={cn("block truncate font-medium", !p.active && "text-muted-foreground")}>{p.fullName}</span>
                  <span className="block truncate text-xs text-muted-foreground">{p.isAdmin ? "Administrator" : p.active ? p.roles.join(", ") || "No role" : "Not active"}</span></button></th>
                {shown.map((a) => { const on = p.isAdmin || p.areas.includes(a.code); return <td key={a.code} data-code={a.code} className="text-center">{on ? <Check className="inline h-4 w-4 text-primary" aria-label={`${a.code} on`} /> : <Minus className="inline h-3 w-3 text-muted-foreground/40" aria-label={`${a.code} off`} />}</td>; })}
              </tr>)}
              {!isLoading && !rows.length && <tr><td colSpan={shown.length + 1} className="p-4 text-center text-muted-foreground">Nobody matches.</td></tr>}
            </tbody>
          </table>
        </div>
      </CodeNames>
      {open && <PersonDialog key={open.id + open.stamp} person={open} people={people} roles={roles} canEdit={may(user, "SYS009") && open.id !== user?.id && !open.isAdmin} mine={open.id === user?.id} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function PersonDialog({ person, people, roles, canEdit, mine, onClose }: { person: AccessPerson; people: AccessPerson[]; roles: AccessRole[]; canEdit: boolean; mine: boolean; onClose: () => void }) {
  const { register, names } = useRegister(), { toast } = useToast();
  const [mineRoles, setRoles] = useState(person.roles), [own, setOwn] = useState<OwnPermission[]>(person.own), [reason, setReason] = useState(""), [said, setSaid] = useState(""), [check, setCheck] = useState(false);
  const [typed, setTyped] = useState(""), [typedSaid, setTypedSaid] = useState(""), [typedArea, setTypedArea] = useState(""), [areaSaid, setAreaSaid] = useState(""), [tab, setTab] = useState("codes");
  const [copying, setCopying] = useState(false), [fromId, setFromId] = useState(""), [how, setHow] = useState<"add" | "same">("add"), others = people.filter((p) => !p.isAdmin && p.id !== person.id);
  const roleCodes = useMemo(() => (list: string[]) => new Set(roles.filter((r) => r.active && list.includes(r.code)).flatMap((r) => r.codes)), [roles]);
  const total = (list: string[], o: OwnPermission[]) => { const s = roleCodes(list); for (const x of o) if (x.effect === "allow") s.add(x.code); else s.delete(x.code); return s; };
  const fromRoles = roleCodes(mineRoles), now = total(mineRoles, own), was = total(person.roles, person.own);
  const [areasOff, setOff] = useState(() => new Set(without(areasOf(was), new Set(person.areas))));
  const needed = areasOf(now), [prefix, setPrefix] = useState(() => Array.from(was)[0]?.slice(0, 3) ?? "GEN");
  const codes = (register?.codes ?? []).filter((c) => !RETIRED_CODES.has(c.code)), screens = codes.filter((c) => !c.screen && c.code.startsWith(prefix));
  const fresh = own.filter((o) => !person.own.some((x) => x.code === o.code && x.effect === o.effect));

  /** Makes the permissions these: what the roles don't give is given to the person, what they give and isn't wanted is blocked. */
  const setWanted = (want: ReadonlySet<string>) => setOwn(ownFor(want, fromRoles, own));
  /** Copies another person's roles, permissions, blocks and user access once. Nothing is saved until the changes are checked. */
  const copyUser = () => {
    const from = others.find((p) => String(p.id) === fromId);
    if (!from) return;
    const theirs = from.own.filter((o) => !RETIRED_CODES.has(o.code)), theirAreas = new Set(from.areas);
    if (how === "same") {
      setRoles(from.roles); setOwn(theirs.map((o) => ({ ...o, reason: null })));
      setOff(new Set(without(areasOf(total(from.roles, theirs)), theirAreas)));
    } else {
      const list = Array.from(new Set([...mineRoles, ...from.roles])), want = new Set([...Array.from(now), ...Array.from(total(from.roles, theirs))]);
      const next = ownFor(want, roleCodes(list), own), has = new Set(next.map((o) => o.code));
      setRoles(list); setOwn([...next, ...theirs.filter((o) => o.effect === "block" && !want.has(o.code) && !has.has(o.code)).map((o) => ({ ...o, reason: null }))]);
      setOff(new Set(without(areasOf(want), new Set([...without(needed, areasOff), ...from.areas]))));
    }
    setReason(`Copied from ${from.fullName}`.slice(0, 200)); setTypedSaid(""); setAreaSaid(""); setSaid(""); setCopying(false); setCheck(true);
  };
  const tick = (code: string) => {
    const on = now.has(code), want = on ? take(now, code) : give(now, code);
    setWanted(want);
    setSaid(on ? (now.size - want.size > 1 ? `Taking away ${code} also took ${codeList(without(now, want).filter((c) => c !== code))}.` : "") : whatCame(code, now, want, codes.filter((c) => c.screen === code && SET_APART.has(c.code)).map((c) => c.code)));
  };
  const removeCode = (code: string) => { const want = take(now, code), more = without(now, want).filter((c) => c !== code); setWanted(want); setTypedSaid(more.length ? `Removing ${code} also removed ${codeList(more)}.` : ""); };
  const addTyped = (list: string[]) => { const r = typeCodes(now, list); setWanted(r.after); setTypedSaid(r.said); return r.after; };
  const wrongArea = (c: string) => (register?.areas.some((a) => a.code === c) ? "" : register?.codes.some((x) => x.code === c) ? `${c} is a permission code. Type it in the first box.` : `${c} is not a user access code.`);
  const addAreas = (list: string[], need: ReadonlySet<string> = needed) => {
    const idle = list.filter((c) => !need.has(c)), on = list.filter((c) => needed.has(c) && !areasOff.has(c));
    setOff((o) => new Set(Array.from(o).filter((c) => !list.includes(c))));
    setAreaSaid([idle.length && `${codeList(idle)} not added: it opens nothing until a permission in it is given, and then switches on by itself.`, on.length && `Already on: ${codeList(on)}.`].filter(Boolean).join(" "));
    return !idle.length && list.some((c) => areasOff.has(c)) ? "changed" : idle.length ? "idle" : "same";
  };
  /** Codes still in the boxes count too, so Save never leaves one behind. An access code that opens nothing is explained first. */
  const toCheck = () => {
    const after = typed.trim() ? addTyped(codesIn(typed)) : now, areas = typedArea.trim() ? addAreas(codesIn(typedArea), areasOf(after)) : "same";
    setTyped(""); setTypedArea("");
    if (areas === "idle") setTab("codes"); else if (changedNow || after.size > now.size || areas === "changed") setCheck(true);
  };
  const pending = !!typed.trim() || !!typedArea.trim(), badCode = codesIn(typed).some((c) => wrongCode(c, register)) || codesIn(typedArea).some(wrongArea);
  const blocked = own.filter((o) => o.effect === "block" && fromRoles.has(o.code)).map((o) => o.code), areasDown = Array.from(needed).filter((a) => areasOff.has(a)).sort();
  const added = without(now, was).sort(), removed = without(was, now).sort(), newRoles = mineRoles.filter((r) => !person.roles.includes(r)), oldRoles = person.roles.filter((r) => !mineRoles.includes(r));
  const areasWere = new Set(person.areas), areasNow = new Set(without(needed, areasOff)), areasOn = without(areasNow, areasWere).sort(), areasGone = without(areasWere, areasNow).sort();
  const changedNow = !!(added.length || removed.length || newRoles.length || oldRoles.length || areasOn.length || areasGone.length || fresh.length || own.length !== person.own.length), dirty = changedNow || pending;
  const save = useMutation({
    mutationFn: async () => { await apiRequest("PUT", `/api/access/people/${person.id}`, { stamp: person.stamp, roles: mineRoles, areasOff: Array.from(areasOff), own: own.map((o) => (fresh.includes(o) ? { ...o, reason: reason.trim() } : person.own.find((x) => x.code === o.code) ?? o)) }); },
    onSuccess: async () => { await refreshAccess(); onClose(); toast({ title: "Access saved", description: person.fullName }); },
    onError: (e) => { setCheck(false); toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });
  const box = (code: string, small: boolean) => {
    const c = names.get(code), on = now.has(code), byRole = fromRoles.has(code);
    return <button key={code} type="button" data-code={code} role="checkbox" aria-checked={on} aria-label={`${code}, ${c?.name}`} title={c?.name} disabled={!canEdit} onClick={() => tick(code)} data-testid={`own-${code}`}
      className={cn("min-h-8 rounded border px-1.5 font-mono text-xs disabled:cursor-default", on ? "border-primary bg-primary text-primary-foreground" : byRole ? "border-destructive text-destructive line-through" : "border-border bg-card text-muted-foreground", on && !byRole && "ring-1 ring-primary ring-offset-1 ring-offset-background", small && "font-normal", !small && "font-semibold")}>{code}</button>;
  };
  const line = (label: string, list: string[]) => !!list.length && <p>{label}: <span className="font-mono text-xs">{list.join(", ")}</span></p>;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] max-w-3xl flex-col gap-3">
        <DialogHeader><DialogTitle>{person.fullName}</DialogTitle><DialogDescription>{person.isAdmin ? "Administrator: has every permission." : mine ? "You can't change your own access." : check ? "Check the changes, then save." : copying ? "Copy user" : person.username}</DialogDescription></DialogHeader>
        {!person.isAdmin && (check ? (
          <div className="-mx-1 min-h-0 space-y-2 overflow-y-auto px-1 pb-1 text-sm" data-testid="access-changes">
            {line("Roles given", newRoles)}{line("Roles taken away", oldRoles)}{line("Permissions added", added)}{line("Permissions removed", removed)}{line("User access on", areasOn)}{line("User access off", areasGone)}
            {!added.length && !removed.length && !areasOn.length && !areasGone.length && <p>What this person can do stays the same.</p>}
            {fresh.length > 0 && <div className="space-y-2 pt-1"><Label htmlFor="access-reason">Reason for {codeList(fresh.map((f) => f.code), 4)}<Req /></Label><Input id="access-reason" autoFocus value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} data-testid="input-access-reason" /></div>}
          </div>
        ) : copying ? (
          <div className="min-h-0 space-y-4 overflow-y-auto px-1 pb-1" data-testid="copy-user">
            <div className="space-y-1"><Label htmlFor="copy-from">Copy from<Req /></Label>
              <Select value={fromId} onValueChange={setFromId}><SelectTrigger id="copy-from" data-testid="select-copy-from"><SelectValue placeholder="Choose a user" /></SelectTrigger>
                <SelectContent>{others.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.fullName}{!p.active && " (not active)"}</SelectItem>)}</SelectContent></Select></div>
            <RadioGroup value={how} onValueChange={(v) => setHow(v as "add" | "same")} aria-label="How to copy">
              {([["add", "Add to what they have", `${person.fullName} keeps what they have now.`], ["same", "Make the same", `Also takes away what the other user doesn't have.`]] as const).map(([v, title, about]) => (
                <label key={v} className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 text-sm"><RadioGroupItem value={v} className="mt-0.5" data-testid={`copy-${v}`} /><span><span className="block font-medium">{title}</span><span className="text-muted-foreground">{about}</span></span></label>))}
            </RadioGroup>
          </div>
        ) : (
          <Tabs value={tab} onValueChange={setTab} className="min-h-0 overflow-y-auto px-1">
            <TabsList><TabsTrigger value="codes" data-testid="tab-person-codes">Type codes</TabsTrigger><TabsTrigger value="roles" data-testid="tab-person-roles">Roles</TabsTrigger><TabsTrigger value="permissions" data-testid="tab-person-permissions">Permissions</TabsTrigger><TabsTrigger value="areas" data-testid="tab-person-areas">User access</TabsTrigger></TabsList>
            <TabsContent value="codes" className="space-y-4">
              <CodeBox ready={!!register} id="permission-codes" label="Permission codes" example="ACC001, ACC011" text={typed} onText={setTyped} wrong={(c) => wrongCode(c, register)} nameOf={(c) => names.get(c)?.name} disabled={!canEdit} said={typedSaid} empty="No permission codes yet."
                onAdd={addTyped} onRemove={removeCode} off={blocked.length ? `Blocked for this person: ${blocked.join(", ")}` : ""}
                lines={Array.from(now, (c) => ({ code: c, name: names.get(c)?.name ?? "", isNew: !was.has(c), note: fromRoles.has(c) ? "From a role" : "" }))} />
              <CodeBox ready={!!register} id="access-codes" label="User access codes" example="ACCOM" text={typedArea} onText={setTypedArea} wrong={wrongArea} nameOf={(c) => names.get(c)?.name} disabled={!canEdit} said={areaSaid} empty="No user access codes on."
                onAdd={addAreas} onRemove={(c) => { setOff((o) => new Set(o).add(c)); setAreaSaid(`${c} is off. Its permissions are kept but don't work.`); }} off={areasDown.length ? `Needed but off: ${areasDown.join(", ")}` : ""}
                lines={Array.from(needed).filter((a) => !areasOff.has(a)).map((a) => ({ code: a, name: names.get(a)?.name ?? "", isNew: !person.areas.includes(a) }))} />
            </TabsContent>
            <TabsContent value="roles"><div className="flex flex-wrap gap-2">
              {roles.filter((r) => r.active || mineRoles.includes(r.code)).map((r) => { const on = mineRoles.includes(r.code); return <button key={r.code} type="button" role="checkbox" aria-checked={on} disabled={!canEdit} onClick={() => setRoles(on ? mineRoles.filter((x) => x !== r.code) : [...mineRoles, r.code])} data-testid={`role-${r.code}`}
                className={cn("min-h-10 rounded-md border px-3 text-left text-sm", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card")}><span className="font-mono text-xs">{r.code}</span> · {r.name}</button>; })}
              {!roles.length && <p className="text-sm text-muted-foreground">No roles yet.</p>}
            </div></TabsContent>
            <TabsContent value="permissions"><CodeNames names={names} idle="Tap a code to give it or take it away.">
              <PrefixPicker value={prefix} onPick={setPrefix} marked={new Set(Array.from(now, (c) => c.slice(0, 3)))} />
              {said && <p className="rounded-md border border-primary/40 px-3 py-1.5 text-sm" role="status" data-testid="text-also-given">{said}</p>}
              <div className="divide-y divide-border rounded-md border border-border">{screens.map((s) => <div key={s.code} className="flex flex-wrap items-center gap-1.5 px-2 py-1.5">{box(s.code, false)}{codes.some((c) => c.screen === s.code) && <span className="mx-1 text-muted-foreground" aria-hidden>·</span>}{codes.filter((c) => c.screen === s.code).map((c) => box(c.code, true))}</div>)}</div>
              <p className="text-xs text-muted-foreground">Filled: has it. Outlined twice: given to this person only. Crossed out: blocked for this person.</p>
            </CodeNames></TabsContent>
            <TabsContent value="areas"><CodeNames names={names} idle="Switch an area off to stop everything in it, without losing the permissions.">
              <div className="flex flex-wrap gap-2">{Array.from(needed).sort().map((a) => { const on = !areasOff.has(a); return <button key={a} type="button" role="switch" aria-checked={on} data-code={a} title={names.get(a)?.name} disabled={!canEdit} data-testid={`area-${a}`}
                onClick={() => setOff((o) => { const n = new Set(o); if (on) n.add(a); else n.delete(a); return n; })} className={cn("min-h-9 rounded-md border px-3 font-mono text-xs", on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground line-through")}>{a}</button>; })}
              {!needed.size && <p className="text-sm text-muted-foreground">Give a role or a permission first.</p>}</div>
            </CodeNames></TabsContent>
          </Tabs>
        ))}
        <DialogFooter className="items-center gap-2">
          {canEdit && !check && !copying && others.length > 0 && <Button variant="outline" disabled={pending} title={pending ? "Add or clear the typed codes first" : undefined} onClick={() => setCopying(true)} data-testid="button-copy-user"><Copy className="mr-1 h-4 w-4" />Copy user</Button>}
          {canEdit && !check && !copying && dirty && (badCode ? <p className="mr-auto text-sm text-muted-foreground">Correct the code on Type codes.</p> : <Badge variant="outline" className="mr-auto">{added.length} added, {removed.length} removed</Badge>)}
          {(check || copying) && <Button variant="outline" onClick={() => { setCheck(false); setCopying(false); }}>Go back</Button>}
          {copying ? <Button disabled={!fromId} onClick={copyUser} data-testid="button-copy-next">Next</Button> : canEdit ? <Button disabled={!dirty || badCode || save.isPending || (check && fresh.length > 0 && !reason.trim())} onClick={() => (check ? save.mutate() : toCheck())} data-testid="button-save-person">{check ? "Save changes" : "Save"}</Button> : <Button variant="outline" onClick={onClose}>Close</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
