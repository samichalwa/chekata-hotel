import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCurrentUser, useSetupStatus, type DbEnvironment } from "@/hooks/use-auth";
import { toast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import { forgetRecords } from "@/lib/desk";
import { apiRequest, getPageEnvironment, SWITCHED_EVENT } from "@/lib/queryClient";

const NAME = { live: "Live", test: "Test" } as const;

/** Opens the app again in the other environment, on the same page. A single record's page goes to the start, because its number means something else there. */
function reopen(to: DbEnvironment) {
  const page = window.location.hash, hash = page && !/\d/.test(page) ? page : "#/";
  window.history.replaceState(null, "", `${window.location.pathname}${to === "test" ? "?env=test" : ""}${hash}`);
  forgetRecords();
  window.location.reload();
}

function useSwitch(done: (to: DbEnvironment, signIn: boolean) => void) {
  return useMutation({
    mutationFn: async (to: DbEnvironment) => {
      const r = await (await apiRequest("POST", "/api/auth/switch", { to })).json() as { signIn?: boolean };
      // Signed in to Test with a password that does not open Live: Live asks for its own, once.
      if (r.signIn) await apiRequest("POST", "/api/auth/logout");
      return !!r.signIn;
    },
    onSuccess: (signIn, to) => done(to, signIn),
    onError: (e) => toast({ title: "Not switched", description: errText(e), variant: "destructive" }),
  });
}

/** Live and Test, one press apart. Shown only to people who may use both. */
export function EnvironmentSwitch() {
  const { data: user } = useCurrentUser(), { data: setup } = useSetupStatus(), go = useSwitch((to) => reopen(to));
  if (!user || !setup?.testDbConfigured || !(user.isAdmin || (user.canAccessLive && user.canAccessTest))) return null;
  const now = user.environment;
  return <div role="group" aria-label="Live or Test" className="flex rounded-md border border-sidebar-border p-0.5 group-data-[collapsible=icon]:flex-col">
    {(["live", "test"] as const).map((e) => <button key={e} type="button" aria-pressed={e === now} disabled={go.isPending} title={e === now ? `You are in ${NAME[e]}` : `Go to ${NAME[e]}`}
      onClick={() => { if (e !== now) go.mutate(e); }} data-testid={`button-env-${e}`}
      className={`h-8 flex-1 rounded px-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:h-6 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:text-[10px] ${e !== now ? "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground" : e === "test" ? "bg-amber-500 text-amber-950" : "bg-primary text-primary-foreground"}`}>{go.isPending && go.variables === e ? "…" : NAME[e]}</button>)}
  </div>;
}

/** This tab was left open while another tab switched. Nothing more is loaded or saved here until the person chooses. */
export function SwitchedElsewhere() {
  const [open, setOpen] = useState(false), back = useSwitch((to, signIn) => (signIn ? reopen(to) : setOpen(false)));
  useEffect(() => { const f = () => setOpen(true); window.addEventListener(SWITCHED_EVENT, f); return () => window.removeEventListener(SWITCHED_EVENT, f); }, []);
  const mine = getPageEnvironment();
  if (!open || !mine) return null;
  const other = mine === "live" ? "test" : "live";
  return <Dialog open><DialogContent className="sm:max-w-md [&>button]:hidden" data-testid="dialog-switched"><DialogHeader><DialogTitle>You switched to {NAME[other]}</DialogTitle>
    <DialogDescription>This tab is still showing {NAME[mine]}. Nothing can be saved here until you choose. Staying in {NAME[mine]} keeps what you have typed.</DialogDescription></DialogHeader>
    <DialogFooter className="gap-2"><Button variant="outline" disabled={back.isPending} onClick={() => reopen(other)} data-testid="button-switched-follow">Open {NAME[other]}</Button><Button disabled={back.isPending} onClick={() => back.mutate(mine)} data-testid="button-switched-stay">Stay in {NAME[mine]}</Button></DialogFooter></DialogContent></Dialog>;
}
