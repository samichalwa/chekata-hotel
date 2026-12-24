import { Link, useLocation } from "wouter";
import { useFocusedRoute } from "@/lib/desk";
import { useState } from "react";
import { Star,
  LayoutDashboard,
  CalendarCheck,
  CalendarRange,
  Globe,
  Plus,
  Minus,
  BedDouble,
  PartyPopper,
  Clapperboard,
  UtensilsCrossed,
  Users,
  Receipt,
  FileBarChart,
  FileText,
  Settings as SettingsIcon,
  LogOut,
  Wrench,
  ClipboardList,
  Wallet,
  ShieldCheck, ListChecks,
  Package,
  ShoppingCart,
  ClipboardCheck,
  Building2,
  ChefHat,
  CalendarClock,
  CalendarDays,
  Landmark,
  PiggyBank,
  Boxes,
  Droplets,
  Wifi,
  Gauge,
  UserCog,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
  SidebarHeader,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useQuery } from "@tanstack/react-query";
import chekataLogo from "@/assets/chekata-logo.jpg";
import { useCurrentUser, useLogout, canAccess, useSetupStatus } from "@/hooks/use-auth";
import type { ModuleKey, Settings } from "@shared/schema";
import { MODULE_CATEGORY_GROUPS } from "@shared/schema";
import { CheckSquare, FlaskConical, CookingPot, NotebookPen, MessagesSquare, Sparkles, CalendarX2, Workflow } from "lucide-react";
import { TENANCY_SECTIONS, tenancyUrl } from "@/lib/tenancy";
import { useDirectorSummary, hasAnyApprovalModule } from "@/lib/director";

const items: { title: string; url: string; icon: any; key: ModuleKey }[] = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard, key: "dashboard" },
  { title: "Accommodation", url: "/accommodation", icon: BedDouble, key: "accommodation" },
  { title: "Conference & Movie Room", url: "/facilities", icon: PartyPopper, key: "facilities" },
  { title: "Movie Room (Seats)", url: "/movie-room", icon: Clapperboard, key: "movie-room" },
  { title: "Bar & Restaurant", url: "/bar-restaurant", icon: UtensilsCrossed, key: "bar-restaurant" },
  { title: "Kitchen", url: "/kitchen", icon: CookingPot, key: "kitchen" },
  { title: "F&B Costing", url: "/fnb-costing", icon: ChefHat, key: "fnb-costing" },
  { title: "Tenants", url: "/tenants", icon: Building2, key: "tenants" },
  { title: "Staff", url: "/staff", icon: Users, key: "staff" },
  { title: "Attendance", url: "/attendance", icon: CalendarClock, key: "attendance" },
  { title: "Leave", url: "/leave", icon: CalendarDays, key: "leave" },
  { title: "Payroll", url: "/payroll", icon: Landmark, key: "payroll" },
  { title: "Expenses", url: "/expenses", icon: Receipt, key: "expenses" },
  { title: "Housekeeping", url: "/housekeeping", icon: Sparkles, key: "housekeeping" },
  { title: "Guest Reviews", url: "/guest-reviews", icon: Star, key: "guest-reviews" },
  { title: "Maintenance", url: "/maintenance", icon: Wrench, key: "maintenance" },
  { title: "Meter Readings", url: "/meter-readings", icon: Gauge, key: "meter-readings" },
  { title: "Lists", url: "/lists", icon: ClipboardList, key: "lists" },
  { title: "Reports", url: "/reports", icon: FileBarChart, key: "reports" },
  { title: "Invoices & Receipts", url: "/documents", icon: FileText, key: "documents" },
  { title: "Accounting", url: "/finance-daily", icon: NotebookPen, key: "finance-daily" },
  { title: "Finance setup & reports", url: "/finance", icon: Wallet, key: "finance" },
  { title: "Budgeting", url: "/budgeting", icon: PiggyBank, key: "budgeting" },
  { title: "Assets", url: "/assets", icon: Boxes, key: "assets" },
  { title: "Water Sales", url: "/water-sales", icon: Droplets, key: "water-sales" },
  { title: "Wi-Fi Hotspot", url: "/wifi", icon: Wifi, key: "wifi" },
  { title: "Inventory", url: "/inventory", icon: Package, key: "inventory" },
  { title: "Purchasing", url: "/purchasing", icon: ShoppingCart, key: "purchasing" },
  { title: "Internal Requisitions", url: "/internal-requisitions", icon: ClipboardCheck, key: "internal-requisitions" },
  { title: "Temporary Labor Requisitions", url: "/temporary-labor-requisitions", icon: UserCog, key: "hr" },
  { title: "System Administration", url: "/system-admin", icon: ShieldCheck, key: "system-admin" },
  { title: "Integrity Checks", url: "/integrity", icon: ListChecks, key: "integrity" },
  { title: "Message Log", url: "/message-log", icon: MessagesSquare, key: "message-log" },
  { title: "Expiry Reminders", url: "/expiry", icon: CalendarX2, key: "expiry" },
  { title: "Automations", url: "/automations", icon: Workflow, key: "automations" },
  { title: "Settings", url: "/settings", icon: SettingsIcon, key: "settings" },
];

// "Settings" is intentionally not part of any MODULE_CATEGORY_GROUPS category
// (it's never permission-assignable), so it always renders in its own
// trailing, unlabeled group at the bottom of the menu.
const itemsByKey = new Map(items.map((item) => [item.key, item]));
// Tenants is a menu of its own: one access right, several pages.
type NavItem = { title: string; url: string; icon: any };
const tenancyItems: NavItem[] = TENANCY_SECTIONS.map((s) => ({ title: s.title, url: tenancyUrl(s.slug), icon: s.icon }));
/** Names of pages, used to label screens on the taskbar. */
export function pageTitleFor(route: string): string {
  const path = "/" + route.replace(/^#?\/?/, "").split("?")[0];
  if (path === "/" || path.startsWith("/daily-close")) return "Daily close";
  const extra: Record<string, string> = { "/approvals": "Approvals", "/bookings": "All bookings", "/online-bookings": "Online bookings", "/order-pad": "Order pad" };
  const tenancy = tenancyItems.find((i) => i.url === path);
  if (tenancy) return path === "/tenants" ? "Tenants" : `Tenants: ${tenancy.title}`;
  return extra[path] ?? items.find((i) => i.url === path)?.title ?? "Screen";
}
/** First page this user can open — used as the landing page when they have no Dashboard access. */
export function firstAllowedUrl(user: Parameters<typeof canAccess>[0]): string | null {
  return items.find((i) => i.key !== "settings" && canAccess(user, i.key))?.url ?? null;
}

export function AppSidebar() {
  const [mainLocation] = useLocation();
  // With several screens open, the menu shows the page in the screen in focus.
  const location = useFocusedRoute(mainLocation);
  // On phones the sidebar is a slide-out drawer; close it after a menu tap so
  // the chosen page is visible straight away.
  const { isMobile, setOpenMobile } = useSidebar();
  const closeMobileNav = () => { if (isMobile) setOpenMobile(false); };
  const { data: user } = useCurrentUser();
  const { data: settings } = useQuery<Settings>({ queryKey: ["/api/settings"] });
  const logout = useLogout();
  const { data: setupStatus } = useSetupStatus();
  // Link from Live to the Test environment, for people allowed into Test.
  // Environments are separate databases with separate sign-ins, so this signs
  // out of Live and opens the Test sign-in page (hms.thechekata.com/?env=test).
  const showTestLink = !!user && user.environment === "live" && !!setupStatus?.testDbConfigured && (user.isAdmin || !!user.canAccessTest);
  const switchToTest = () => {
    logout.mutate(undefined, { onSettled: () => { window.location.href = "/?env=test"; } });
  };
  // "Approvals" is a shortcut inbox, not a module: shown whenever the user holds
  // any module that has an approval workflow. Never part of MODULE_CATEGORY_GROUPS.
  const showApprovals = hasAnyApprovalModule(user);
  // "All bookings" is likewise a shortcut view (rooms + events + movie seats), not a module.
  const showAllBookings = (["accommodation", "facilities", "movie-room"] as const).some((m) => canAccess(user, m));
  // "Online bookings & payments" is a shortcut view (public-page M-Pesa verification), not a module.
  const showOnlineBookings = canAccess(user, "movie-room") || canAccess(user, "bar-restaurant") || canAccess(user, "accommodation");
  // "Daily close report" is a shortcut view (same gate as the Today briefing it
  // comes from), not a module — figures inside are filtered per module access.
  const showDailyClose = canAccess(user, "dashboard");
  // Top-of-sidebar Dashboard shortcut (the same page as Operations → Dashboard).
  const showDashboardShortcut = canAccess(user, "dashboard");
  const { data: onlinePending } = useQuery<{ count: number }>({ queryKey: ["/api/online-payments/pending-count"], enabled: showOnlineBookings, refetchInterval: 60000 });
  const onlineCount = onlinePending?.count ?? 0;
  const { data: summary } = useDirectorSummary();
  const approvalsCount = summary?.approvals.total ?? 0;

  const visibleItems = items.filter((item) => canAccess(user, item.key));
  const visibleKeys = new Set(visibleItems.map((item) => item.key));
  // Same category grouping as Settings > Users, applied to the actual
  // navigation menu. A category header is only shown if at least one of its
  // items is visible to this user; "Settings" always renders in its own
  // trailing group since it sits outside every category.
  const groupedMenu = MODULE_CATEGORY_GROUPS
    .map((group) => ({ label: group.label, items: group.keys.filter((k) => visibleKeys.has(k)).flatMap((k): NavItem[] => (k === "tenants" ? tenancyItems : [itemsByKey.get(k)!])) }))
    .filter((group) => group.items.length > 0);
  const settingsItem = visibleItems.find((item) => item.key === "settings");
  const hotelName = settings?.hotelName || "The Chekata";
  const copyrightYear = new Date().getFullYear();

  // Each nav group is independently collapsible, collapsed by default so only
  // the group heading shows. A group that contains the page currently being
  // viewed starts expanded, so a refresh/deep link never hides the active item.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const group of groupedMenu) {
      initial[group.label] = group.items.some((item) => item.url === location);
    }
    return initial;
  });
  const toggleGroup = (label: string) => setOpenGroups((prev) => ({ ...prev, [label]: !prev[label] }));

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-1.5 text-sidebar-foreground">
          <img
            src={chekataLogo}
            alt={`${hotelName} logo`}
            className="h-8 w-8 shrink-0 rounded-md object-cover"
            data-testid="img-sidebar-logo"
          />
          <div className="flex flex-col leading-tight group-data-[collapsible=icon]:hidden">
            <span className="text-sm font-semibold" data-testid="text-sidebar-hotel-name">{hotelName}</span>
            <span className="text-xs text-sidebar-foreground/60">Highway Hotel</span>
          </div>
        </div>
      </SidebarHeader>
      <SidebarContent className="gap-0">
        {(showDashboardShortcut || showApprovals || showAllBookings || showOnlineBookings || showDailyClose) && (
          <SidebarGroup className="p-0 px-2 pt-1 pb-0.5">
            <SidebarGroupContent>
              <SidebarMenu>
                {showDashboardShortcut && (
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/dashboard"} data-testid="link-dashboard-shortcut">
                      <Link href="/dashboard" onClick={closeMobileNav}>
                        <LayoutDashboard />
                        <span>Dashboard</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                {showApprovals && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild isActive={location === "/approvals"} data-testid="link-approvals">
                    <Link href="/approvals" onClick={closeMobileNav}>
                      <CheckSquare />
                      <span>Approvals</span>
                      {approvalsCount > 0 && (
                        <span className="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-[11px] font-semibold leading-5 text-destructive-foreground tabular-nums group-data-[collapsible=icon]:hidden" data-testid="badge-sidebar-approvals">
                          {approvalsCount > 99 ? "99+" : approvalsCount}
                        </span>
                      )}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                )}
                {showAllBookings && (
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/bookings"} data-testid="link-all-bookings">
                      <Link href="/bookings" onClick={closeMobileNav}>
                        <CalendarRange />
                        <span>All bookings</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                {showOnlineBookings && (
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/online-bookings"} className="h-auto min-h-8 py-1.5" data-testid="link-online-bookings">
                      <Link href="/online-bookings" onClick={closeMobileNav}>
                        <Globe />
                        <span className="leading-tight">Online bookings & payments</span>
                        {onlineCount > 0 && (
                          <span className="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-[11px] font-semibold leading-5 text-destructive-foreground tabular-nums group-data-[collapsible=icon]:hidden" data-testid="badge-sidebar-online-bookings">
                            {onlineCount > 99 ? "99+" : onlineCount}
                          </span>
                        )}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
                {showDailyClose && (
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild isActive={location === "/" || location.startsWith("/daily-close")} data-testid="link-daily-close">
                      <Link href="/" onClick={closeMobileNav}>
                        <CalendarCheck />
                        <span>Daily close report</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {groupedMenu.map((group) => {
          const isOpen = openGroups[group.label] ?? false;
          return (
            <SidebarGroup key={group.label} className="p-0 px-2 py-0.5">
              <Collapsible open={isOpen} onOpenChange={() => toggleGroup(group.label)}>
                <CollapsibleTrigger asChild>
                  <SidebarGroupLabel
                    className="flex w-full cursor-pointer items-center justify-between hover-elevate active-elevate-2 rounded-md"
                    data-testid={`button-group-toggle-${group.label.toLowerCase().replace(/\s+/g, "-")}`}
                  >
                    <span>{group.label}</span>
                    {isOpen ? <Minus className="h-3.5 w-3.5 shrink-0" /> : <Plus className="h-3.5 w-3.5 shrink-0" />}
                  </SidebarGroupLabel>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <SidebarGroupContent>
                    <SidebarMenu>
                      {group.items.map((item) => (
                        <SidebarMenuItem key={item.title}>
                          <SidebarMenuButton asChild isActive={location === item.url} data-testid={`link-${item.title.toLowerCase().replace(/\s+/g, "-")}`}>
                            <Link href={item.url} onClick={closeMobileNav}>
                              <item.icon />
                              <span>{item.title}</span>
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </CollapsibleContent>
              </Collapsible>
            </SidebarGroup>
          );
        })}
        {settingsItem && (
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem key={settingsItem.title}>
                  <SidebarMenuButton asChild isActive={location === settingsItem.url} data-testid={`link-${settingsItem.title.toLowerCase().replace(/\s+/g, "-")}`}>
                    <Link href={settingsItem.url} onClick={closeMobileNav}>
                      <settingsItem.icon />
                      <span>{settingsItem.title}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        {user && (
          <div className="flex items-center justify-between gap-2 px-2 py-1.5 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-1">
            <div className="flex min-w-0 flex-col leading-tight group-data-[collapsible=icon]:hidden">
              <span className="truncate text-xs font-medium text-sidebar-foreground" data-testid="text-current-user">{user.fullName}</span>
              <span className="text-[11px] text-sidebar-foreground/50">{user.isAdmin ? "Administrator" : "Staff"}</span>
            </div>
            <button
              type="button"
              onClick={() => logout.mutate()}
              className="shrink-0 rounded-md p-1.5 text-sidebar-foreground/60 hover-elevate active-elevate-2"
              title="Sign out"
              data-testid="button-logout"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
        {showTestLink && (
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={switchToTest} disabled={logout.isPending} title="Signs you out of Live and opens the Test sign-in page" data-testid="link-switch-to-test">
                <FlaskConical />
                <span className="flex flex-col leading-tight">
                  <span>Go to Test environment</span>
                  <span className="text-[11px] text-sidebar-foreground/50">Signs out of Live</span>
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
        <div className="px-2 py-1.5 text-xs text-sidebar-foreground/50 group-data-[collapsible=icon]:hidden">
          Currency: KES · All figures in Kenyan Shillings
        </div>
        <div className="px-2 pb-1.5 text-[11px] text-sidebar-foreground/40 group-data-[collapsible=icon]:hidden" data-testid="text-copyright">
          © {copyrightYear} CHAIMS (Chalwa Integrated Hotel Management System).
        </div>
        <div className="px-2 pb-2 text-[11px] text-sidebar-foreground/40 group-data-[collapsible=icon]:hidden" data-testid="text-developer-credit">
          Developed by SAMIC
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
