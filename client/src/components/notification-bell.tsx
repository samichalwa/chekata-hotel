import { useEffect, useState } from "react";
import { Bell, CheckCheck, AlertOctagon, AlertTriangle, Info, CheckSquare, BedDouble, Wrench, CalendarDays, FileCheck2, BellRing, BellOff, FileBarChart, Star, X } from "lucide-react";
import { usePush } from "@/lib/push";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  useNotifications, useRemoveNotifications, useDismissedAlerts, useDirectorSummary, relativeTime,
  type NotificationItem, type DirectorAlert,
} from "@/lib/director";

const CATEGORY_ICON: Record<string, typeof Info> = {
  approval: CheckSquare, decision: FileCheck2, report: FileBarChart, booking: BedDouble, maintenance: Wrench, leave: CalendarDays, review: Star,
};
const SEVERITY_ICON: Record<DirectorAlert["severity"], { icon: typeof Info; cls: string }> = {
  critical: { icon: AlertOctagon, cls: "text-destructive" },
  warning: { icon: AlertTriangle, cls: "text-amber-600 dark:text-amber-400" },
  info: { icon: Info, cls: "text-primary" },
};

function go(path: string | null | undefined) {
  if (path) window.location.hash = path.startsWith("/") ? path : `/${path}`;
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const { data } = useNotifications();
  const { data: summary } = useDirectorSummary();
  const remove = useRemoveNotifications();
  const dismissed = useDismissedAlerts();

  const unread = data?.unread ?? 0;
  const items = data?.items ?? [];
  const alerts = (summary?.alerts ?? []).filter((a) => !dismissed.isDismissed(a));
  const urgentAlerts = alerts.filter((a) => a.severity !== "info").length;
  const badge = unread + urgentAlerts;

  // Home-screen icon badge for the installed app (supported on Android/desktop Chrome and iOS 16.4+ PWAs).
  useEffect(() => {
    const nav = navigator as any;
    try {
      if (badge > 0) nav.setAppBadge?.(badge)?.catch?.(() => {});
      else nav.clearAppBadge?.()?.catch?.(() => {});
    } catch { /* unsupported */ }
  }, [badge]);

  const openItem = (n: NotificationItem) => {
    remove.mutate([n.id]); // opened = read = removed
    setOpen(false);
    go(n.linkPath);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={badge > 0 ? `Notifications, ${badge} new` : "Notifications"} data-testid="button-notifications">
          <Bell className="h-4 w-4" />
          {badge > 0 && (
            <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold leading-4 text-destructive-foreground tabular-nums" data-testid="badge-notifications">
              {badge > 99 ? "99+" : badge}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-[min(22rem,calc(100vw-1.5rem))] p-0" data-testid="popover-notifications">
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <p className="text-sm font-semibold">Notifications</p>
          <div className="flex items-center gap-1">
            {(items.length > 0 || alerts.length > 0) && (
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => { if (items.length) remove.mutate(undefined); dismissed.dismissAll(alerts); }} disabled={remove.isPending} data-testid="button-clear-all">
                <CheckCheck className="h-3.5 w-3.5 mr-1" />Clear all
              </Button>
            )}
          </div>
        </div>
        <div className="max-h-[70vh] overflow-y-auto overscroll-contain">
          <div>
            {alerts.length > 0 && (
              <div className="border-b border-border py-1">
                <p className="px-3 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Live alerts</p>
                {alerts.map((a) => {
                  const sev = SEVERITY_ICON[a.severity];
                  return (
                    <div key={a.id} className="group flex items-start hover-elevate">
                    <button type="button" onClick={() => { setOpen(false); go(a.link); }} className="flex min-w-0 flex-1 items-start gap-2.5 py-2 pl-3 text-left" data-testid={`bell-alert-${a.id}`}>
                      <sev.icon className={`mt-0.5 h-4 w-4 shrink-0 ${sev.cls}`} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium leading-snug">{a.title}</span>
                        {a.detail && <span className="block text-xs text-muted-foreground truncate">{a.detail}</span>}
                      </span>
                    </button>
                    <Button variant="ghost" size="icon" className="mr-1 mt-1 h-7 w-7 shrink-0 text-muted-foreground" aria-label={`Dismiss alert: ${a.title}`} title="Dismiss" onClick={() => dismissed.dismiss(a)} data-testid={`button-dismiss-alert-${a.id}`}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                    </div>
                  );
                })}
              </div>
            )}
            <div className="py-1">
              <p className="px-3 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Activity</p>
              {items.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted-foreground" data-testid="text-no-notifications">You’re all caught up. New bookings, approval requests and decisions will appear here.</p>
              ) : items.map((n) => {
                const Icon = CATEGORY_ICON[n.category] ?? Info;
                return (
                  <div key={n.id} className="flex items-start bg-primary/5 hover-elevate">
                    <button type="button" onClick={() => openItem(n)} className="flex min-w-0 flex-1 items-start gap-2.5 py-2 pl-3 text-left" data-testid={`notification-${n.id}`}>
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold leading-snug">{n.title}</span>
                        {n.body && <span className="block text-xs text-muted-foreground line-clamp-2">{n.body}</span>}
                        <span className="block text-[11px] text-muted-foreground mt-0.5">{relativeTime(n.createdAt)}</span>
                      </span>
                    </button>
                    <Button variant="ghost" size="icon" className="mr-1 mt-1 h-7 w-7 shrink-0 text-muted-foreground" aria-label={`Delete notification: ${n.title}`} title="Delete" onClick={() => remove.mutate([n.id])} data-testid={`button-delete-notification-${n.id}`}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <PushFooter />
      </PopoverContent>
    </Popover>
  );
}

/** On Approvals: this device won't ring for new requests until its owner turns alerts on, so say so until they do. */
export function PushPrompt() {
  const { state, error, enable } = usePush();
  if (state !== "off" && state !== "denied" && state !== "needs-install") return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 border-amber-500/50 bg-amber-500/10 p-3 sm:px-4" data-testid="push-prompt">
      <div className="min-w-0 flex-1 basis-60 text-sm">
        <p className="font-medium">Alerts are off on this device</p>
        <p className="text-muted-foreground">{state === "off" ? "Turn them on to be told when something needs your approval, even when CHAIMS is closed."
          : state === "denied" ? "They are blocked. Allow notifications for CHAIMS in your browser or phone settings, then reopen this page."
          : "On this iPhone or iPad, tap Share, then “Add to Home Screen”. Open CHAIMS from the home screen and turn alerts on here."}</p>
        {error && <p className="mt-1 text-destructive">{error}</p>}
      </div>
      {state === "off" && <Button size="sm" onClick={() => void enable()} data-testid="button-push-prompt"><BellRing className="mr-1 h-4 w-4" />Turn on</Button>}
    </Card>
  );
}

function PushFooter() {
  const { state, error, enable, disable } = usePush();
  if (state === "unsupported") return null;
  return (
    <div className="border-t border-border px-3 py-2" data-testid="push-footer">
      {state === "needs-install" ? (
        <p className="text-xs text-muted-foreground" data-testid="text-push-install">
          To get alerts on this iPhone/iPad when CHAIMS is closed: tap Share, then “Add to Home Screen”, open CHAIMS from the home screen and turn alerts on here.
        </p>
      ) : state === "denied" ? (
        <p className="text-xs text-muted-foreground" data-testid="text-push-denied">
          Alerts are blocked for this site. Allow notifications for CHAIMS in your browser or phone settings, then reopen this panel.
        </p>
      ) : state === "on" ? (
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><BellRing className="h-3.5 w-3.5 text-primary" />Alerts on for this device</span>
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => void disable()} data-testid="button-push-off">
            <BellOff className="h-3.5 w-3.5 mr-1" />Turn off
          </Button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">Get these alerts on this device even when CHAIMS is closed.</span>
          <Button size="sm" className="h-7 shrink-0 px-2 text-xs" onClick={() => void enable()} disabled={state === "loading"} data-testid="button-push-on">
            <BellRing className="h-3.5 w-3.5 mr-1" />{state === "loading" ? "…" : "Turn on"}
          </Button>
        </div>
      )}
      {error && <p className="mt-1 text-xs text-destructive" data-testid="text-push-error">{error}</p>}
    </div>
  );
}
