import { Link, useLocation } from "wouter";
import { useFocusedRoute } from "@/lib/desk";
import { Fragment, useEffect, useState } from "react";
import { LayoutDashboard, CalendarCheck, CalendarRange, Globe, Plus, Minus, LogOut, CheckSquare, FlaskConical, Star, Search, X } from "lucide-react";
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
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import chekataLogo from "@/assets/chekata-logo.jpg";
import { useCurrentUser, useLogout, canAccess, useSetupStatus } from "@/hooks/use-auth";
import type { SafeUser, Settings } from "@shared/schema";
import { favoriteUrls } from "@shared/favorites";
import { NAV_GROUPS, activeUrl, canOpen, favoritesOf, findPages, type NavItem } from "@/lib/menu";
import { useDirectorSummary, hasAnyApprovalModule } from "@/lib/director";

/** Stars a page or takes the star off. The menu changes at once and goes back if it couldn't be saved. */
function useStar(user: SafeUser | null | undefined) {
  const { toast } = useToast(), KEY = ["/api/auth/me"];
  const put = (favorites: string | null) => queryClient.setQueryData<SafeUser | null>(KEY, (u) => u && { ...u, favorites });
  const save = useMutation({
    mutationFn: async (v: { url: string; on: boolean }) => (await (await apiRequest("PUT", "/api/auth/favorites", v)).json()) as { favorites: string },
    onMutate: ({ url, on }) => { const rest = favoriteUrls(user?.favorites).filter((x) => x !== url); put(JSON.stringify(on ? [...rest, url] : rest)); },
    onSuccess: (r) => put(r.favorites),
    onError: (e: Error) => { queryClient.invalidateQueries({ queryKey: KEY }); let why = "Try again."; try { why = JSON.parse(e.message.replace(/^\d+:\s*/, "")).error ?? why; } catch { /* not a message for people */ } toast({ title: "Favorite not saved", description: why, variant: "destructive" }); },
  });
  const urls = favoriteUrls(user?.favorites);
  return { starred: (url: string) => urls.includes(url), toggle: (url: string) => save.mutate({ url, on: !urls.includes(url) }) };
}
function StarButton({ title, on, onClick, testId }: { title: string; on: boolean; onClick: () => void; testId: string }) {
  const label = on ? `Remove ${title} from favorites` : `Add ${title} to favorites`;
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} aria-pressed={on} data-testid={testId}
      className="absolute inset-y-0 right-0 flex w-8 items-center justify-center rounded-md text-sidebar-foreground/35 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:hidden">
      <Star className={`h-3.5 w-3.5 ${on ? "fill-amber-400 text-amber-400" : ""}`} />
    </button>
  );
}

export function AppSidebar() {
  const [mainLocation] = useLocation();
  // With several screens open, the menu shows the page in the screen in focus.
  const location = activeUrl(useFocusedRoute(mainLocation));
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
  const showOnlineBookings = canAccess(user, "movie-room") || canAccess(user, "bar-restaurant") || canAccess(user, "accommodation") || canAccess(user, "shop");
  // "Daily close report" is a shortcut view (same gate as the Today briefing it
  // comes from), not a module — figures inside are filtered per module access.
  const showDailyClose = canAccess(user, "dashboard");
  // Top-of-sidebar Dashboard shortcut.
  const showDashboardShortcut = canAccess(user, "dashboard");
  const { data: onlinePending } = useQuery<{ count: number }>({ queryKey: ["/api/online-payments/pending-count"], enabled: showOnlineBookings, refetchInterval: 60000 });
  const onlineCount = onlinePending?.count ?? 0;
  const { data: summary } = useDirectorSummary();
  const approvalsCount = summary?.approvals.total ?? 0;

  // One menu per area of work; a person sees only the pages they have rights to, and no empty menus.
  const groupedMenu = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => canOpen(user, i)) })).filter((g) => g.items.length > 0);
  const favorites = favoritesOf(user), star = useStar(user);
  const hotelName = settings?.hotelName || "The Chekata";
  const copyrightYear = new Date().getFullYear();

  // One menu open at a time, so the list stays short. The menu of the page in view opens by itself.
  const here = (label: string | null) => groupedMenu.find((g) => g.label === label && g.items.some((i) => i.url === location))?.label
    ?? groupedMenu.find((g) => g.items.some((i) => i.url === location))?.label ?? null;
  const [openGroup, setOpenGroup] = useState<string | null>(() => (groupedMenu.length === 1 ? groupedMenu[0].label : here(null)));
  useEffect(() => { setOpenGroup((g) => here(g) ?? g); }, [location, groupedMenu.length]);
  const { state, setOpen } = useSidebar();
  const toggleGroup = (label: string) => {
    // With the menu narrowed to icons, tapping an area widens it and opens that area.
    if (state === "collapsed" && !isMobile) { setOpen(true); setOpenGroup(label); return; }
    setOpenGroup((g) => (g === label ? null : label));
  };

  // Finds a page by its name among the ones this person can open.
  const [find, setFind] = useState("");
  const found = find.trim() ? findPages(groupedMenu.flatMap((g) => g.items), find) : null;
  const pageRow = (item: NavItem) => (
        <SidebarMenuItem key={item.url}>
          <SidebarMenuButton size="sm" className="h-auto min-h-7 py-1 pr-8 text-[13px] leading-tight [&>span:last-child]:whitespace-normal" asChild isActive={location === item.url} data-testid={`link-${item.title.toLowerCase().replace(/\s+/g, "-")}`}>
            <Link href={item.url} onClick={() => { setFind(""); closeMobileNav(); }}>
              <item.icon />
              <span>{item.title}</span>
            </Link>
          </SidebarMenuButton>
          <StarButton title={item.title} on={star.starred(item.url)} onClick={() => star.toggle(item.url)} testId={`star-${item.url.slice(1).replace(/\//g, "-")}`} />
        </SidebarMenuItem>
  );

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
        {groupedMenu.length > 0 && (
          <div className="relative group-data-[collapsible=icon]:hidden">
            <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-sidebar-foreground/60" />
            <input value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setFind(""); }} placeholder="Search menu" aria-label="Search menu" data-testid="input-menu-search"
              className="h-8 w-full rounded-md border border-sidebar-border bg-transparent pl-8 pr-8 text-[13px] text-sidebar-foreground placeholder:text-sidebar-foreground/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring" />
            {find && <button type="button" onClick={() => setFind("")} aria-label="Clear menu search" className="absolute right-0 top-0 flex h-8 w-8 items-center justify-center text-sidebar-foreground/60 hover:text-sidebar-foreground"><X className="h-3.5 w-3.5" /></button>}
          </div>
        )}
      </SidebarHeader>
      <SidebarContent className="gap-0 group-data-[collapsible=icon]:overflow-y-auto group-data-[collapsible=icon]:[scrollbar-width:none]">
        {found && (
          <SidebarGroup className="p-0 px-2 py-0.5" data-testid="menu-found">
            {found.length === 0 ? <p className="px-2 py-1 text-[13px] text-sidebar-foreground/70">No page with that name.</p> : <SidebarMenu className="gap-0">{found.map(pageRow)}</SidebarMenu>}
          </SidebarGroup>
        )}
        {!found && groupedMenu.length > 0 && (
          <SidebarGroup className="p-0 px-2 py-0.5" data-testid="menu-favorites">
            <SidebarGroupLabel className="h-7 px-2 text-xs">Favorites</SidebarGroupLabel>
            {favorites.length === 0 && <p className="px-2 pb-1 text-xs text-sidebar-foreground/60 group-data-[collapsible=icon]:hidden">Tap the star beside a page below to keep it here.</p>}
            <SidebarMenu className="gap-0">
              {favorites.map((f) => (
                <SidebarMenuItem key={f.url}>
                  <SidebarMenuButton size="sm" className="pr-8 text-[13px]" asChild tooltip={f.title} isActive={location === f.url} data-testid={`favorite-${f.url.slice(1).replace(/\//g, "-")}`}>
                    <Link href={f.url} onClick={closeMobileNav}><f.icon /><span>{f.title}</span></Link>
                  </SidebarMenuButton>
                  <StarButton title={f.title} on onClick={() => star.toggle(f.url)} testId={`unstar-${f.url.slice(1).replace(/\//g, "-")}`} />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        )}
        {!found && (showDashboardShortcut || showApprovals || showAllBookings || showOnlineBookings || showDailyClose) && (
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
                      <span className="group-data-[collapsible=icon]:hidden">Approvals</span>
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
        {!found && groupedMenu.map((group, n) => {
          const isOpen = openGroup === group.label;
          return (
            <SidebarGroup key={group.label} className={`p-0 px-2 py-0.5 ${n === 0 || groupedMenu[n - 1].block !== group.block ? "mt-1 border-t border-sidebar-border pt-1.5" : ""}`}>
              <Collapsible open={isOpen} onOpenChange={() => toggleGroup(group.label)}>
                <CollapsibleTrigger asChild>
                  <SidebarMenuButton title={group.label} className={isOpen ? "font-semibold" : ""} data-testid={`button-group-toggle-${group.label.toLowerCase().replace(/[^a-z]+/g, "-")}`}>
                    <group.icon />
                    <span className="group-data-[collapsible=icon]:hidden">{group.label}</span>
                    {isOpen ? <Minus className="ml-auto h-3.5 w-3.5 shrink-0 opacity-60 group-data-[collapsible=icon]:hidden" /> : <Plus className="ml-auto h-3.5 w-3.5 shrink-0 opacity-60 group-data-[collapsible=icon]:hidden" />}
                  </SidebarMenuButton>
                </CollapsibleTrigger>
                <CollapsibleContent className="group-data-[collapsible=icon]:hidden">
                  <SidebarGroupContent>
                    <SidebarMenu className="ml-4 w-auto gap-0 border-l border-sidebar-border pl-2">
                      {group.items.map((item, k) => (
                        <Fragment key={item.url}>
                          {group.items[k - 1]?.sub !== item.sub && <li className="px-2 pb-0.5 pt-2 text-[11px] font-medium text-sidebar-foreground/70 first:pt-1">{item.sub}</li>}
                          {pageRow(item)}
                        </Fragment>
                      ))}
                    </SidebarMenu>
                  </SidebarGroupContent>
                </CollapsibleContent>
              </Collapsible>
            </SidebarGroup>
          );
        })}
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
