// Settings → Users and access: the people who sign in.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Trash2, ShieldCheck } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { parseStoreAccess } from "@shared/store-access";
import type { AccessRole } from "@shared/access-types";
import { refreshAccess } from "@/components/access/parts";
import { ListSearch, nothingFound, useLongList } from "@/components/long-list";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { SafeUser, Store } from "@shared/schema";

const STAFF_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@thechekata\.com$/i;
type StaffOption = { id: number; name: string; role: string };

function StoreRights({ stores, value, onChange }: { stores: Store[]; value: number[] | null; onChange: (v: number[] | null) => void }) {
  return (
    <div className="rounded-md border border-border p-3" data-testid="store-access">
      <p className="text-sm font-medium">Store access</p>
      <p className="mt-1 text-sm text-muted-foreground">This user sees and uses only the stores ticked here. The Hotel Shop needs the store it sells from.</p>
      <label className="mt-3 flex items-center gap-2 text-sm font-semibold"><Checkbox checked={value === null} onCheckedChange={(c) => onChange(c === true ? null : [])} data-testid="checkbox-store-all" />All stores, including any added later</label>
      {value !== null && <div className="ml-6 mt-2 grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-2">
        {stores.map((s) => <label key={s.id} className="flex items-center gap-2 text-sm"><Checkbox checked={value.includes(s.id)} onCheckedChange={(c) => onChange(c === true ? [...value, s.id] : value.filter((x) => x !== s.id))} data-testid={`checkbox-store-${s.id}`} />{s.name}{!s.active && <span className="text-xs text-muted-foreground">Inactive</span>}</label>)}
      </div>}
      {value !== null && !value.length && <p className="mt-2 text-sm text-destructive">{stores.length ? "No store ticked. This user cannot use any store." : "No stores yet. Add one in Inventory, Stores."}</p>}
    </div>
  );
}

const userFormSchema = z.object({
  fullName: z.string().min(1, "Full name is required"),
  username: z.string().min(1, "Email address is required").regex(/^[a-zA-Z0-9._%+-]+@?[a-zA-Z0-9.-]*$/, "Letters, numbers, dots, dashes and underscores only"),
  password: z.string().optional(),
  isAdmin: z.boolean(),
  active: z.boolean(),
  canAccessLive: z.boolean(),
  canAccessTest: z.boolean(),
  storeAccess: z.array(z.number()).nullable(),
  staffId: z.number().nullable().optional(),
}).refine((v) => v.isAdmin || STAFF_EMAIL_REGEX.test(v.username), {
  message: "Staff accounts must use a @thechekata.com email address",
  path: ["username"],
});

type UserFormValues = z.infer<typeof userFormSchema>;
type UserFormInput = z.input<typeof userFormSchema>;

function UserFormDialog({ user, trigger }: { user?: SafeUser; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const { toast } = useToast();
  const startValues = (): UserFormInput => user
      ? {
          fullName: user.fullName, username: user.username, password: "", isAdmin: !!user.isAdmin, active: !!user.active,
          canAccessLive: user.canAccessLive === undefined ? true : !!user.canAccessLive, canAccessTest: !!user.canAccessTest,
          storeAccess: parseStoreAccess({ storeAccess: user.storeAccess }),
          staffId: user.staffId ?? null,
        }
      : { fullName: "", username: "", password: "", isAdmin: false, active: true, canAccessLive: true, canAccessTest: false, storeAccess: [], staffId: null };
  const form = useForm<UserFormInput, any, UserFormValues>({
    resolver: zodResolver(
      userFormSchema.refine((v) => user || (v.password && v.password.length >= 6), {
        message: "Password must be at least 6 characters",
        path: ["password"],
      })
    ),
    defaultValues: startValues(),
  });

  const { data: staffList = [] } = useQuery<StaffOption[]>({ queryKey: ["/api/users/staff-options"], enabled: open });
  const { data: stores = [] } = useQuery<Store[]>({ queryKey: ["/api/inventory/stores"], enabled: open, refetchOnMount: "always" });

  const isAdminWatch = form.watch("isAdmin");
  const { data: me } = useCurrentUser();
  const { data: allRoles = [] } = useQuery<AccessRole[]>({ queryKey: ["/api/access/roles"], enabled: open });
  const [roles, setRoles] = useState<string[]>(user?.roles ?? []);
  const canGiveRoles = may(me, "SYS009") && user?.id !== me?.id;

  const mutation = useMutation({
    mutationFn: async (values: UserFormValues) => {
      const payload = { ...values, password: values.password || undefined, ...(canGiveRoles && !values.isAdmin ? { roles } : {}) };
      // Only what was changed is sent, so a name can be corrected without touching rights the editor may not give.
      const was = startValues() as Record<string, unknown>, same = (k: string, v: unknown) => k in was && JSON.stringify(was[k]) === JSON.stringify(v);
      if (user) {
        const changed = Object.entries(payload).filter(([k, v]) => v !== undefined && !same(k, v));
        return changed.length ? apiRequest("PATCH", `/api/users/${user.id}`, Object.fromEntries(changed)) : null;
      }
      return apiRequest("POST", "/api/users", payload);
    },
    onSuccess: (saved) => {
      setOpen(false);
      if (!saved) return;
      void refreshAccess();
      toast({ title: user ? "User updated" : "User created" });
    },
    onError: (err: Error) => toast({ title: "Something went wrong", description: errText(err), variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => { if (o) { form.reset(startValues()); setRoles(user?.roles ?? []); } setOpen(o); }}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{user ? "Edit user" : "Add user"}</DialogTitle></DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField control={form.control} name="fullName" render={({ field }) => (
                <FormItem>
                  <FormLabel>Full name<Req /></FormLabel>
                  <FormControl><Input {...field} data-testid="input-user-fullname" /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name="username" render={({ field }) => (
                <FormItem>
                  <FormLabel>{isAdminWatch ? "Username or email" : "Email address"}<Req /></FormLabel>
                  <FormControl><Input type={isAdminWatch ? "text" : "email"} placeholder={isAdminWatch ? undefined : "name@thechekata.com"} {...field} data-testid="input-user-username" /></FormControl>
                  {!isAdminWatch && <FormDescription>Staff sign in with their @thechekata.com email address.</FormDescription>}
                  <FormMessage />
                </FormItem>
              )} />
            </div>
            <FormField control={form.control} name="password" render={({ field }) => (
              <FormItem>
                <FormLabel>{user ? "New password (leave blank to keep current)" : "Password"}{!user && <Req />}</FormLabel>
                <FormControl><Input type="password" {...field} value={field.value ?? ""} data-testid="input-user-password" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            {!!me?.isAdmin && <FormField control={form.control} name="isAdmin" render={({ field }) => (
              <FormItem className="flex items-center justify-between rounded-md border border-border p-3">
                <div>
                  <FormLabel className="mb-0">Administrator</FormLabel>
                  <FormDescription>Admins can access every module and manage users &amp; taxes.</FormDescription>
                </div>
                <FormControl>
                  <Switch checked={field.value} onCheckedChange={field.onChange} data-testid="switch-user-admin" />
                </FormControl>
              </FormItem>
            )} />}
            {!isAdminWatch && (
              <div className="space-y-2 rounded-md border border-border p-3 text-sm">
                <p className="font-medium">Roles</p>
                {!canGiveRoles && <p className="text-muted-foreground">{user && user.id === me?.id ? "You can't change your own roles." : "You don't have the right to give roles."}</p>}
                <div className="flex flex-wrap gap-2">
                  {allRoles.filter((r) => r.active || roles.includes(r.code)).map((r) => { const on = roles.includes(r.code); return (
                    <label key={r.code} className={cn("flex min-h-10 items-center gap-2 rounded-md border px-3", on ? "border-primary bg-primary/10" : "border-border", canGiveRoles && "cursor-pointer")}>
                      <Checkbox checked={on} disabled={!canGiveRoles} onCheckedChange={() => setRoles(on ? roles.filter((x) => x !== r.code) : [...roles, r.code])} data-testid={`user-role-${r.code}`} />{r.name}{!r.codes.length && <span className="text-xs text-muted-foreground">(no permissions yet)</span>}
                    </label>); })}
                </div>
                <p className="text-xs text-muted-foreground">What each role allows is set under Roles. For a permission for this person only, use User access.</p>
              </div>
            )}
            <FormField control={form.control} name="staffId" render={({ field }) => (
              <FormItem>
                <FormLabel>Linked HR staff record</FormLabel>
                <FormDescription>Links this login to an HR staff record so position-based approvals (e.g. "Manager") can be resolved. Optional.</FormDescription>
                <Select
                  value={field.value != null ? String(field.value) : "none"}
                  onValueChange={(v) => field.onChange(v === "none" ? null : Number(v))}
                >
                  <FormControl>
                    <SelectTrigger data-testid="select-user-staff-link"><SelectValue placeholder="Not linked" /></SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value="none">Not linked</SelectItem>
                    {staffList.map((s) => (
                      <SelectItem key={s.id} value={String(s.id)}>{s.name} — {s.role}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )} />
            {!isAdminWatch && (
              <FormField control={form.control} name="storeAccess" render={({ field }) => <StoreRights stores={stores} value={field.value} onChange={field.onChange} />} />
            )}
            <FormField control={form.control} name="canAccessLive" render={({ field }) => (
              <FormItem className="flex items-center justify-between rounded-md border border-border p-3">
                <div>
                  <FormLabel className="mb-0">Live environment access</FormLabel>
                  <FormDescription>Allows signing in to the Live (production) environment. Admins always have this right.</FormDescription>
                </div>
                <FormControl>
                  <Switch checked={isAdminWatch || field.value} disabled={isAdminWatch} onCheckedChange={field.onChange} data-testid="switch-user-can-access-live" />
                </FormControl>
              </FormItem>
            )} />
            <FormField control={form.control} name="canAccessTest" render={({ field }) => (
              <FormItem className="flex items-center justify-between rounded-md border border-border p-3">
                <div>
                  <FormLabel className="mb-0">Test environment access</FormLabel>
                  <FormDescription>Allows signing in to the Test environment. Off by default. Admins always have this right.</FormDescription>
                </div>
                <FormControl>
                  <Switch checked={isAdminWatch || field.value} disabled={isAdminWatch} onCheckedChange={field.onChange} data-testid="switch-user-can-access-test" />
                </FormControl>
              </FormItem>
            )} />
            <FormField control={form.control} name="active" render={({ field }) => (
              <FormItem className="flex items-center justify-between rounded-md border border-border p-3">
                <FormLabel className="mb-0">Active</FormLabel>
                <FormControl>
                  <Switch checked={field.value} onCheckedChange={field.onChange} data-testid="switch-user-active" />
                </FormControl>
              </FormItem>
            )} />
            <DialogFooter>
              <Button type="submit" disabled={mutation.isPending} data-testid="button-save-user">
                {mutation.isPending ? "Saving..." : "Save user"}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export function UsersList() {
  const { toast } = useToast();
  const { data: currentUser } = useCurrentUser();
  const canChange = may(currentUser, "SYS002"), canDelete = may(currentUser, "SYS003");
  /** Only administrators look after administrators. */
  const mine = (u: SafeUser) => !u.isAdmin || !!currentUser?.isAdmin;
  const { data: users = [], isLoading } = useQuery<SafeUser[]>({ queryKey: ["/api/users"] });
  const list = useLongList(users, (u) => [u.fullName, u.username]);

  const deleteUser = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/users/${id}`),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/users"] }); toast({ title: "User removed" }); },
    onError: (err: Error) => toast({ title: "Couldn't remove user", description: errText(err), variant: "destructive" }),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground max-w-2xl">
          Create an account for each employee, using their @thechekata.com email address. Choose their roles when you add or edit them.
        </p>
        <ListSearch list={list} label="Search users" className="sm:ml-auto sm:mr-0" />
        {canChange && <UserFormDialog trigger={<Button size="sm" data-testid="button-new-user"><Plus className="h-4 w-4 mr-1" /> Add user</Button>} />}
      </div>
      <Card>
        {isLoading ? (
          <div className="p-6 text-sm text-muted-foreground">Loading users…</div>
        ) : users.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted-foreground">No users yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email address</TableHead>
                  <TableHead>Access</TableHead>
                  <TableHead>Status</TableHead>
                  {(canChange || canDelete) && <TableHead className="text-right">Actions</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {nothingFound(list)}
                {list.matches.map((u) => {
                  return (
                    <TableRow key={u.id} data-testid={`row-user-${u.id}`}>
                      <TableCell className="font-medium">{u.fullName}{u.id === currentUser?.id && <span className="ml-1.5 text-xs text-muted-foreground">(you)</span>}</TableCell>
                      <TableCell>{u.username}</TableCell>
                      <TableCell>
                        {u.isAdmin ? (
                          <Badge className="gap-1"><ShieldCheck className="h-3 w-3" /> Administrator</Badge>
                        ) : u.roles?.length ? (
                          <div className="flex flex-wrap gap-1">{u.roles.map((r) => <Badge key={r} variant="outline" className="font-mono">{r}</Badge>)}</div>
                        ) : (
                          <span className="text-muted-foreground">{u.codes?.length ? "Own permissions" : "No access yet"}</span>
                        )}
                      </TableCell>
                      <TableCell><Badge variant={u.active ? "secondary" : "outline"}>{u.active ? "Active" : "Inactive"}</Badge></TableCell>
                      {(canChange || canDelete) && <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          {canChange && mine(u) && <UserFormDialog user={u} trigger={
                            <Button size="icon" variant="ghost" title="Edit" data-testid={`button-edit-user-${u.id}`}><Pencil className="h-4 w-4" /></Button>
                          } />}
                          {canDelete && mine(u) && <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button size="icon" variant="ghost" title="Delete" disabled={u.id === currentUser?.id} data-testid={`button-delete-user-${u.id}`}><Trash2 className="h-4 w-4" /></Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Remove {u.fullName}?</AlertDialogTitle>
                                <AlertDialogDescription>They will no longer be able to sign in.</AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => deleteUser.mutate(u.id)}>Delete</AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>}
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
