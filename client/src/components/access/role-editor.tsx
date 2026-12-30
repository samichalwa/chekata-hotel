import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { RETIRED_CODES } from "@shared/access-codes";
import { SET_APART, give, take } from "@shared/access-grants";
import type { AccessPerson, AccessRole } from "@shared/access-types";
import { CodeBox, codesIn, typeCodes, wrongCode } from "@/components/access/code-box";
import { codeList, found, refreshAccess, useRegister, without } from "@/components/access/parts";
import { Req } from "@/components/required";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { may, useCurrentUser } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";

/** One role in one window: its details, what it allows and who has it. Nothing is saved until Save, which first lists what changes. */
export function RoleEditor({ role, onClose }: { role: AccessRole | null; onClose: () => void }) {
  const { data: user } = useCurrentUser(), { register, names } = useRegister(), { toast } = useToast();
  const editDetails = may(user, "SYS005"), editPermissions = editDetails && may(user, "SYS007") && !(!user?.isAdmin && role && user?.roles?.includes(role.code)), editPeople = editDetails && may(user, "SYS009"), seePeople = may(user, "SYS008");
  const { data: people = [] } = useQuery<AccessPerson[]>({ queryKey: ["/api/access/people"], enabled: seePeople, refetchOnMount: "always" });
  const [name, setName] = useState(role?.name ?? ""), [code, setCode] = useState(role?.code ?? ""), [typedCode, setTyped] = useState(false), [about, setAbout] = useState(role?.description ?? ""), [active, setActive] = useState(role?.active ?? true);
  const [was] = useState(() => new Set(role?.codes ?? [])), [now, setNow] = useState(() => new Set(role?.codes ?? []));
  const [flips, setFlips] = useState<number[]>([]); // people whose tick differs from what is saved
  const [open, setOpen] = useState<string[]>([]), [search, setSearch] = useState(""), [said, setSaid] = useState(""), [check, setCheck] = useState(false), [tab, setTab] = useState(role ? "codes" : "details"), [typed, setTypedCodes] = useState(""), [typedSaid, setTypedSaid] = useState("");

  const codes = (register?.codes ?? []).filter((c) => !RETIRED_CODES.has(c.code)), typedWrong = codesIn(typed).some((c) => wrongCode(c, register));
  const label = (c: string) => `${c} ${names.get(c)?.name ?? ""}`;
  const holds = (p: AccessPerson) => !!role && p.roles.includes(role.code);
  const has = (p: AccessPerson) => holds(p) !== flips.includes(p.id);
  const areas = useMemo(() => (register?.areas ?? []).map((a) => {
    const list = codes.filter((c) => c.area === a.code), hit = (c: { code: string; name: string }) => found(search, c.name, c.code, a.name);
    const screens = list.filter((c) => !c.screen).map((s) => { const actions = list.filter((c) => c.screen === s.code); return { ...s, actions: !search.trim() || hit(s) ? actions : actions.filter(hit) }; }).filter((s) => !search.trim() || hit(s) || s.actions.length);
    return { ...a, all: list.map((c) => c.code), screens };
  }).filter((a) => a.screens.length), [register, search]);

  const tick = (c: string) => {
    const after = now.has(c) ? take(now, c) : give(now, c), left = now.has(c) ? [] : codes.filter((x) => x.screen === c && SET_APART.has(x.code) && !after.has(x.code)).map((x) => x.name);
    setNow(after);
    setSaid(left.length ? `Tick these yourself if the role needs them: ${left.join(", ")}.` : "");
  };
  const addTyped = (list: string[]) => { const r = typeCodes(now, list); setNow(r.after); setTypedSaid(r.said); return r.after.size > now.size; };
  /** Codes still in the box count too, so Save never leaves one behind. */
  const toCheck = () => { const more = !!typed.trim() && addTyped(codesIn(typed)); setTypedCodes(""); if (more || changedNow) setCheck(true); };
  const remove = (c: string) => { const after = take(now, c), more = without(now, after).filter((x) => x !== c); setNow(after); setTypedSaid(more.length ? `Removing ${c} also removed ${codeList(more)}.` : ""); };
  const tickArea = (all: string[], full: boolean) => { let s = new Set(now); for (const c of all) s = full ? take(s, c) : give(s, c); setNow(s); setSaid(""); };

  const added = without(now, was), removed = without(was, now), changed = people.filter((p) => flips.includes(p.id)), given = changed.filter((p) => !holds(p)), taken = changed.filter(holds);
  const details = !role || name.trim() !== role.name || about.trim() !== role.description || active !== role.active;
  const changedNow = details || !!added.length || !!removed.length || !!flips.length, dirty = changedNow || !!typed.trim();
  const missing = name.trim().length < 2 ? "Give the role a name on Details." : !role && code.length < 3 ? "Give the role a code of 3 to 8 letters on Details." : typedWrong ? "Correct the code on Type codes." : "";
  const count = people.filter(has).length;

  const save = useMutation({
    mutationFn: async () => { await apiRequest("PUT", `/api/access/roles/${code}/all`, { isNew: !role, name: name.trim(), description: about.trim(), active, add: added, remove: removed, give: given.map((p) => p.id), take: taken.map((p) => p.id) }); },
    onSuccess: async () => { await refreshAccess(); onClose(); toast({ title: role ? "Role saved" : "Role added", description: name.trim() }); },
    onError: (e) => { setCheck(false); toast({ title: "Not saved", description: errText(e), variant: "destructive" }); },
  });

  const list = (title: string, items: string[]) => !!items.length && <div><p className="font-medium">{title} ({items.length})</p><ul className="list-disc pl-5 text-muted-foreground">{items.map((x) => <li key={x}>{x}</li>)}</ul></div>;
  const row = (c: { code: string; name: string; description: string }, action: boolean) => (
    <label key={c.code} className={cn("flex min-h-9 items-center gap-2 py-1 pr-2", action ? "pl-12" : "pl-6 font-medium", editPermissions && "cursor-pointer hover:bg-muted/40")}>
      <Checkbox checked={now.has(c.code)} disabled={!editPermissions} onCheckedChange={() => tick(c.code)} data-testid={`perm-${c.code}`} />
      <span className="min-w-0 flex-1">{c.name}</span><span className="font-mono text-xs font-normal text-muted-foreground">{c.code}</span>
    </label>
  );

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="flex max-h-[92dvh] max-w-2xl flex-col gap-3" onInteractOutside={(e) => { if (dirty && (role || name || now.size)) e.preventDefault(); }}>
        <DialogHeader><DialogTitle>{role ? role.name : "New role"}</DialogTitle><DialogDescription>{check ? "Check the changes, then save. They apply straight away." : "Set what the role allows and who has it."}</DialogDescription></DialogHeader>
        {check ? (
          <div className="min-h-0 space-y-3 overflow-y-auto text-sm" data-testid="role-changes">
            {!role && <p>New role: <span className="font-medium">{name.trim()}</span> ({code})</p>}
            {role && name.trim() !== role.name && <p>Name: {role.name} → <span className="font-medium">{name.trim()}</span></p>}
            {role && about.trim() !== role.description && <p>Description changed</p>}
            {role && active !== role.active && <p>{active ? "Switched on" : "Switched off. It gives nobody anything until it is on again."}</p>}
            {list("People given the role", given.map((p) => p.fullName))}{list("People taken off the role", taken.map((p) => p.fullName))}
            {list("Permissions added", added.map(label))}{list("Permissions removed", removed.map(label))}
            {!now.size && <p className="rounded-md border border-primary/40 px-3 py-2">This role has no permissions, so it gives nobody any access.</p>}
          </div>
        ) : (
          <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-col">
            <TabsList className="self-start"><TabsTrigger value="details" data-testid="tab-role-details">Details</TabsTrigger><TabsTrigger value="codes" data-testid="tab-role-codes">Type codes</TabsTrigger><TabsTrigger value="permissions" data-testid="tab-role-permissions">Permissions ({now.size})</TabsTrigger>{seePeople && <TabsTrigger value="people" data-testid="tab-role-people">People ({count})</TabsTrigger>}</TabsList>
            <TabsContent value="details" className="min-h-0 space-y-3 overflow-y-auto px-1 pb-1">
              <div><Label htmlFor="role-name">Name<Req /></Label><Input id="role-name" value={name} maxLength={60} disabled={!editDetails} onChange={(e) => { setName(e.target.value); if (!role && !typedCode) setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8)); }} data-testid="input-role-name" /></div>
              {!role && <div><Label htmlFor="role-code">Code (3 to 8 letters)<Req /></Label><Input id="role-code" className="font-mono" value={code} maxLength={8} onChange={(e) => { setTyped(true); setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, "")); }} data-testid="input-role-code" /><p className="mt-1 text-xs text-muted-foreground">Can't be changed later.</p></div>}
              <div><Label htmlFor="role-about">Description (optional)</Label><Input id="role-about" value={about} maxLength={200} disabled={!editDetails} onChange={(e) => setAbout(e.target.value)} data-testid="input-role-description" /></div>
              {role && <label className="flex items-center gap-2 text-sm"><Switch checked={active} disabled={!editDetails} onCheckedChange={setActive} data-testid="switch-role-active" />Active. When off, it gives nobody anything.</label>}
            </TabsContent>
            <TabsContent value="codes" className="min-h-0 space-y-2 overflow-y-auto px-1 pb-1">
              <CodeBox ready={!!register} id="role-codes" label="Permission codes" example="ACC001, ACC011" text={typed} onText={setTypedCodes} wrong={(c) => wrongCode(c, register)} nameOf={(c) => names.get(c)?.name} disabled={!editPermissions} said={typedSaid} empty="No permission codes yet."
                onAdd={addTyped} onRemove={remove} lines={Array.from(now, (c) => ({ code: c, name: names.get(c)?.name ?? "", isNew: !!role && !was.has(c) }))} />
              <p className="text-xs text-muted-foreground">{editPermissions ? "People with this role get the user access codes it needs by themselves." : "You can see these but not change them."}</p>
            </TabsContent>
            <TabsContent value="permissions" className="flex min-h-0 flex-col gap-2 data-[state=inactive]:hidden">
              <Input placeholder="Search, for example kitchen" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-search-role-permissions" />
              {said && <p className="rounded-md border border-primary/40 px-3 py-1.5 text-sm" role="status" data-testid="text-role-said">{said}</p>}
              <div className="min-h-0 divide-y divide-border overflow-y-auto rounded-md border border-border text-sm">
                {areas.map((a) => { const n = a.all.filter((c) => now.has(c)).length, full = n === a.all.length, shown = !!search.trim() || open.includes(a.code); return (
                  <div key={a.code} data-testid={`area-${a.code}`}>
                    <div className="flex items-center gap-2 bg-muted/40 px-2">
                      <Checkbox checked={full ? true : n ? "indeterminate" : false} disabled={!editPermissions} onCheckedChange={() => tickArea(a.all, full)} aria-label={`Everything in ${a.name}`} data-testid={`tick-area-${a.code}`} />
                      <button type="button" aria-expanded={shown} className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left font-medium" onClick={() => setOpen((o) => (o.includes(a.code) ? o.filter((x) => x !== a.code) : [...o, a.code]))} data-testid={`open-area-${a.code}`}>
                        <span className="min-w-0 flex-1">{a.name}</span>{n > 0 && <span className="text-xs font-normal text-muted-foreground tabular-nums">{n} of {a.all.length}</span>}{shown ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
                      </button>
                    </div>
                    {shown && <div className="py-1">{a.screens.map((s) => <div key={s.code}>{row(s, false)}{s.actions.map((x) => row(x, true))}</div>)}</div>}
                  </div>); })}
                {register && !areas.length && <p className="p-4 text-center text-muted-foreground">Nothing matches.</p>}
              </div>
              {!editPermissions && <p className="text-xs text-muted-foreground">You can see these but not change them.</p>}
            </TabsContent>
            {seePeople && <TabsContent value="people" className="min-h-0 overflow-y-auto">
              <div className="divide-y divide-border rounded-md border border-border text-sm">
                {people.filter((p) => p.active || holds(p)).map((p) => { const own = p.id === user?.id, locked = !editPeople || own || (p.isAdmin && !holds(p)), others = p.roles.filter((r) => r !== role?.code); return (
                  <label key={p.id} className={cn("flex min-h-11 items-center gap-3 px-3 py-1.5", !locked && "cursor-pointer hover:bg-muted/40")}>
                    <Checkbox checked={p.isAdmin || has(p)} disabled={locked} onCheckedChange={() => setFlips((f) => (f.includes(p.id) ? f.filter((x) => x !== p.id) : [...f, p.id]))} data-testid={`role-person-${p.id}`} />
                    <span className="min-w-0 flex-1"><span className="block font-medium">{p.fullName}</span><span className="block text-xs text-muted-foreground">{p.isAdmin ? "Administrator: already has full access" : own ? "You can't change your own access" : [!p.active && "Not active", others.length ? `Also: ${others.join(", ")}` : "No other role"].filter(Boolean).join(" · ")}</span></span>
                  </label>); })}
              </div>
            </TabsContent>}
          </Tabs>
        )}
        <DialogFooter className="items-center gap-2">
          {!check && missing && dirty && <p className="mr-auto text-sm text-muted-foreground">{missing}</p>}
          {!check && !missing && dirty && <Badge variant="outline" className="mr-auto">Not saved yet</Badge>}
          {check ? <Button variant="outline" onClick={() => setCheck(false)}>Go back</Button> : <Button variant="outline" onClick={onClose}>{dirty ? "Cancel" : "Close"}</Button>}
          {editDetails && <Button disabled={!dirty || !!missing || save.isPending} onClick={() => (check ? save.mutate() : toCheck())} data-testid="button-save-role">{check ? "Save changes" : "Save"}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
