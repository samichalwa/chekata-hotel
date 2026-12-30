import { useToast } from "@/hooks/use-toast";
import { errText } from "@/lib/api-error";
import AccessPage from "@/pages/access";
import DefinitionsPage from "@/pages/definitions";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useState, useEffect } from "react";
import { Switch, Route, Router, Redirect, useLocation } from "wouter";
import { useHashLocation } from "wouter/use-hash-location";
import { Button } from "@/components/ui/button";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { firstAllowedUrl, NAV_GROUPS } from "@/lib/menu";
import { deniedMessage } from "@shared/access-map";
import { screenAt } from "@shared/access-codes";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notification-bell";
import { SwitchedElsewhere } from "@/components/environment-switch";
import ApprovalsPage from "@/pages/approvals";
import DailyClosePage from "@/pages/daily-close";
import AllBookingsPage from "@/pages/all-bookings";
import OnlineBookingsPage from "@/pages/online-bookings";
import PublicBookPage from "@/pages/public-book";
import PublicPayPage, { PublicTablePayPage } from "@/pages/public-pay";
import { Loader2, ShieldOff, Home } from "lucide-react";
import NotFound from "@/pages/not-found";
import Dashboard from "@/pages/dashboard";
import Accommodation from "@/pages/accommodation";
import Facilities from "@/pages/facilities";
import MovieRoom from "@/pages/movie-room";
import BarRestaurant from "@/pages/bar-restaurant";
import KitchenPage from "@/pages/kitchen";
import OrderPadPage from "@/pages/order-pad";
import FnbCosting from "@/pages/fnb-costing";
import Tenants from "@/pages/tenants";
import Staff from "@/pages/staff";
import AttendancePage from "@/pages/attendance";
import LeavePage from "@/pages/leave";
import PayrollPage from "@/pages/payroll";
import Expenses from "@/pages/expenses";
import Maintenance from "@/pages/maintenance";
import ListsPage from "@/pages/lists";
import Reports from "@/pages/reports";
import Documents from "@/pages/documents";
import * as SettingsScreens from "@/pages/settings";
import Finance, { FinanceDaily } from "@/pages/finance";
import SystemAdmin from "@/pages/system-admin";
import Integrity from "@/pages/integrity";
import MessageLogPage from "@/pages/message-log";
import Budgeting from "@/pages/budgeting";
import AssetsPage from "@/pages/assets";
import WaterSalesPage from "@/pages/water-sales";
import WifiPage from "@/pages/wifi";
import ShopPage from "@/pages/shop";
import PublicShopPage, { PublicShopOrder } from "@/pages/public-shop";
import InspectionsPage from "@/pages/inspections";
import CashForecastPage from "@/pages/cash-forecast";
import GuestsPage from "@/pages/guests";
import GroupsPage from "@/pages/groups";
import BookingSitesPage from "@/pages/booking-sites";
import CompaniesPage from "@/pages/companies";
import CancellationRulesPage from "@/pages/cancellation-rules";
import WastePage from "@/pages/waste";
import VehiclesPage from "@/pages/vehicles";
import RosterPage, { MyShiftsPage } from "@/pages/roster";
import { HandoverPage, IncidentsPage } from "@/pages/logbook";
import TableOrdersPage from "@/pages/table-orders";
import OnlineCheckinPage from "@/pages/online-checkin";
import MovieDoorPage from "@/pages/movie-door";
import RatesPage from "@/pages/rates";
import MovieSetupPage from "@/pages/movie-setup";
import PublicTicketPage from "@/pages/public-ticket";
import PublicCheckinPage from "@/pages/public-checkin";
import EventSheetsPage from "@/pages/event-sheets";
import QuotationsPage from "@/pages/quotations";
import CashierShiftPage from "@/pages/cashier-shift";
import HousekeepingPage from "@/pages/housekeeping";
import ExpiryPage from "@/pages/expiry";
import AutomationsPage from "@/pages/automations";
import GuestReviewsPage from "@/pages/guest-reviews";
import MeterReadingsPage from "@/pages/meter-readings";
import Inventory from "@/pages/inventory";
import Purchasing from "@/pages/purchasing";
import InternalRequisitions from "@/pages/internal-requisitions";
import TemporaryLaborRequisitions from "@/pages/temporary-labor-requisitions";
import LoginPage from "@/pages/login";
import SetupPage from "@/pages/setup";
import ResetPasswordPage from "@/pages/reset-password";
import { useCurrentUser, useSetupStatus, allowedTabs, mayOpen } from "@/hooks/use-auth";
import { LimitedTabs } from "@/lib/limited-page";
import { TestDatabaseBanner } from "@/components/test-database-banner";
import type { ModuleKey } from "@shared/schema";
import { SplitView, goInFocusedScreen } from "@/components/split-view";
import { IN_PANE } from "@/lib/desk";

/** A screen the person has no right to: the two codes and a way back. */
function AccessDenied() {
  const [location] = useLocation();
  const { toast } = useToast();
  const code = screenAt(location)?.code;
  const ask = useMutation({
    mutationFn: async () => { await apiRequest("POST", "/api/access/request", { permission: code }); },
    onSuccess: () => toast({ title: "Request sent", description: "You will see the screen in your menu once access is given." }),
    onError: (e: Error) => toast({ title: "Request not sent", description: errText(e), variant: "destructive" }),
  });
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center" data-testid="access-denied">
      <ShieldOff className="h-8 w-8 text-muted-foreground" />
      <p role="alert">{deniedMessage(code)}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {code && <Button onClick={() => ask.mutate()} disabled={ask.isPending || ask.isSuccess} data-testid="button-request-access">{ask.isSuccess ? "Request sent" : "Request access"}</Button>}
        <Button variant="outline" onClick={() => (window.history.length > 1 ? window.history.back() : (window.location.hash = "/"))} data-testid="button-go-back">Go back</Button>
      </div>
    </div>
  );
}

/** Opens a page only with the permission of its address, and shows only the tabs the person may open. */
function Guarded({ component: Component }: { component: React.ComponentType }) {
  const { data: user } = useCurrentUser();
  const [location] = useLocation();
  if (location === "/system-admin/permissions" && mayOpen(user, "/system-admin")) return <Redirect to="/system-admin" />; // an old bookmark: the page is gone
  if (!mayOpen(user, location)) return <AccessDenied key={location} />;
  return <LimitedTabs.Provider value={allowedTabs(user, location)}><Component /></LimitedTabs.Provider>;
}

/** Old Settings addresses open the screen that took their place, or the first one the person may open. */
function SettingsHome() {
  const { data: user } = useCurrentUser(), [location] = useLocation();
  const moved = ({ "/settings/connections": "/settings/wifi", "/settings/images": "/settings/stamps" } as Record<string, string>)[location];
  const to = [moved, ...NAV_GROUPS.find((g) => g.label === "Settings")!.items.map((i) => i.url)].find((u) => u && mayOpen(user, u));
  return to ? <Redirect to={to} /> : <AccessDenied />;
}

// Landing page: the Today briefing, or, for users without it (e.g. meter readers),
// the first section they can open, instead of an access-denied screen.
function HomeRoute() {
  const { data: user } = useCurrentUser();
  if (!mayOpen(user, "/")) {
    const url = firstAllowedUrl(user);
    if (url) return <Redirect to={url} />;
  }
  return <Guarded component={DailyClosePage} />;
}

function AppRouter() {
  return (
    <Switch>
      {/* Landing page: the Daily close report. The full Today briefing +
          month overview (Dashboard) lives at /dashboard. */}
      <Route path="/" component={HomeRoute} />
      <Route path="/dashboard" component={() => <Guarded component={Dashboard} />} />
      {/* Unified inbox: not a module/permission — its content is filtered by each underlying module. */}
      <Route path="/approvals" component={() => <Guarded component={ApprovalsPage} />} />
      <Route path="/daily-close/:date?" component={() => <Guarded component={DailyClosePage} />} />
      <Route path="/bookings" component={() => <Guarded component={AllBookingsPage} />} />
      {/* Online bookings & payments: shortcut view (not a module) for movie-room / bar-restaurant holders. */}
      <Route path="/online-bookings/:tab?" component={() => <Guarded component={OnlineBookingsPage} />} />
      <Route path="/accommodation/:tab?" component={() => <Guarded component={Accommodation} />} />
      <Route path="/facilities/:tab?" component={() => <Guarded component={Facilities} />} />
      <Route path="/movie-room" component={() => <Guarded component={MovieRoom} />} />
      <Route path="/bar-restaurant/:tab?" component={() => <Guarded component={BarRestaurant} />} />
      <Route path="/order-pad" component={() => <Guarded component={OrderPadPage} />} />
      <Route path="/kitchen" component={() => <Guarded component={KitchenPage} />} />
      <Route path="/fnb-costing" component={() => <Guarded component={FnbCosting} />} />
      <Route path="/tenants/:section?" component={() => <Guarded component={Tenants} />} />
      <Route path="/staff" component={() => <Guarded component={Staff} />} />
      <Route path="/attendance/:tab?" component={() => <Guarded component={AttendancePage} />} />
      <Route path="/leave/:tab?" component={() => <Guarded component={LeavePage} />} />
      <Route path="/payroll/:tab?" component={() => <Guarded component={PayrollPage} />} />
      <Route path="/expenses" component={() => <Guarded component={Expenses} />} />
      <Route path="/maintenance/:tab?" component={() => <Guarded component={Maintenance} />} />
      <Route path="/lists/:tab?" component={() => <Guarded component={ListsPage} />} />
      <Route path="/reports/:tab?" component={() => <Guarded component={Reports} />} />
      <Route path="/documents/:tab?" component={() => <Guarded component={Documents} />} />
      <Route path="/finance/:tab?" component={() => <Guarded component={Finance} />} />
      <Route path="/finance-daily/:tab?" component={() => <Guarded component={FinanceDaily} />} />
      <Route path="/inventory/:tab?" component={() => <Guarded component={Inventory} />} />
      <Route path="/purchasing/:tab?" component={() => <Guarded component={Purchasing} />} />
      <Route path="/internal-requisitions/:tab?" component={() => <Guarded component={InternalRequisitions} />} />
      <Route path="/temporary-labor-requisitions" component={() => <Guarded component={TemporaryLaborRequisitions} />} />
      <Route path="/budgeting/:tab?" component={() => <Guarded component={Budgeting} />} />
      <Route path="/assets/:tab?" component={() => <Guarded component={AssetsPage} />} />
      <Route path="/water-sales/:tab?" component={() => <Guarded component={WaterSalesPage} />} />
      <Route path="/shop/:tab?" component={() => <Guarded component={ShopPage} />} />
      <Route path="/wifi/:tab?" component={() => <Guarded component={WifiPage} />} />
      <Route path="/inspections/:tab?" component={() => <Guarded component={InspectionsPage} />} />
      <Route path="/cash-forecast" component={() => <Guarded component={CashForecastPage} />} />
      <Route path="/guests" component={() => <Guarded component={GuestsPage} />} />
      <Route path="/booking-sites" component={() => <Guarded component={BookingSitesPage} />} />
      <Route path="/companies" component={() => <Guarded component={CompaniesPage} />} />
      <Route path="/cancellation-rules" component={() => <Guarded component={CancellationRulesPage} />} />
      <Route path="/vehicles/:tab?" component={() => <Guarded component={VehiclesPage} />} />
      <Route path="/roster" component={() => <Guarded component={RosterPage} />} />
      <Route path="/my-shifts" component={() => <Guarded component={MyShiftsPage} />} />
      <Route path="/handover" component={() => <Guarded component={HandoverPage} />} />
      <Route path="/incidents" component={() => <Guarded component={IncidentsPage} />} />
      <Route path="/table-orders" component={() => <Guarded component={TableOrdersPage} />} />
      <Route path="/online-checkin" component={() => <Guarded component={OnlineCheckinPage} />} />
      <Route path="/movie-tickets/:tab?" component={() => <Guarded component={MovieDoorPage} />} />
      <Route path="/settings/rates" component={() => <Guarded component={RatesPage} />} />
      <Route path="/movie-setup" component={() => <Guarded component={MovieSetupPage} />} />
      <Route path="/waste/:tab?" component={() => <Guarded component={WastePage} />} />
      <Route path="/event-sheets" component={() => <Guarded component={EventSheetsPage} />} />
      <Route path="/groups" component={() => <Guarded component={GroupsPage} />} />
      <Route path="/quotations/:tab?" component={() => <Guarded component={QuotationsPage} />} />
      <Route path="/cashier-shift/:tab?" component={() => <Guarded component={CashierShiftPage} />} />
      <Route path="/housekeeping/:tab?" component={() => <Guarded component={HousekeepingPage} />} />
      <Route path="/guest-reviews/:tab?" component={() => <Guarded component={GuestReviewsPage} />} />
      <Route path="/expiry" component={() => <Guarded component={ExpiryPage} />} />
      <Route path="/automations" component={() => <Guarded component={AutomationsPage} />} />
      <Route path="/meter-readings" component={() => <Guarded component={MeterReadingsPage} />} />
      <Route path="/system-admin/:tab?" component={() => <Guarded component={SystemAdmin} />} />
      <Route path="/access/:page" component={() => <Guarded component={AccessPage} />} />
      <Route path="/definitions/:page" component={() => <Guarded component={DefinitionsPage} />} />
      <Route path="/integrity/:tab?" component={() => <Guarded component={Integrity} />} />
      <Route path="/message-log/:tab?" component={() => <Guarded component={MessageLogPage} />} />
      {SettingsScreens.SCREENS.map(([url, Screen]) => <Route key={url} path={url} component={() => <Guarded component={Screen} />} />)}
      <Route path="/settings/:tab?" component={SettingsHome} />
      <Route component={NotFound} />
    </Switch>
  );
}

function getResetToken(hash: string): string | null {
  const m = hash.match(/^#?\/?reset-password(?:\?(.*))?$/);
  if (!m) return null;
  const params = new URLSearchParams(m[1] ?? "");
  return params.get("token");
}

function useHashChangeTick(): string {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  return hash;
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const hash = useHashChangeTick();
  const resetToken = getResetToken(hash);
  const { data: setupStatus, isLoading: setupLoading } = useSetupStatus();
  const { data: user, isLoading: userLoading } = useCurrentUser();

  // Public booking page for guests (movie seats / tables) — no sign-in.
  if (hash.replace(/^#\/?/, "").split("?")[0] === "book") {
    return <PublicBookPage />;
  }
  // The movie page from the booking QR code, a guest's ticket, and check-in before arrival — no sign-in.
  const open = hash.replace(/^#\/?/, "").split("?")[0], link = open.match(/^(ticket|checkin)\/([A-Za-z0-9-]+)$/);
  if (open === "movies") return <PublicBookPage movies />;
  if (link) return link[1] === "ticket" ? <PublicTicketPage token={link[2]} /> : <PublicCheckinPage token={link[2]} />;

  // Hotel Shop online store and order tracking — no sign-in.
  const storePath = hash.replace(/^#\/?/, "").split("?")[0];
  if (storePath === "store") return <PublicShopPage />;
  const shopOrder = storePath.match(/^shop-order\/([a-f0-9]+)$/);
  if (shopOrder) return <PublicShopOrder token={shopOrder[1]} />;

  // Guest "pay your bill" link from a bar/restaurant bill — no sign-in.
  const payMatch = hash.replace(/^#\/?/, "").split("?")[0].match(/^pay\/([A-Za-z0-9]+)$/);
  if (payMatch) {
    return <PublicPayPage token={payMatch[1]} />;
  }
  const tablePayMatch = hash.replace(/^#\/?/, "").split("?")[0].match(/^pay\/t\/([A-Za-z0-9]+)$/);
  if (tablePayMatch) {
    return <PublicTablePayPage token={tablePayMatch[1]} />;
  }
  const counterPayMatch = hash.replace(/^#\/?/, "").split("?")[0].match(/^pay\/o\/([A-Za-z0-9]+)$/);
  if (counterPayMatch) {
    return <PublicTablePayPage token={counterPayMatch[1]} counter />;
  }

  // Password reset via an emailed link is reachable regardless of sign-in state.
  if (hash.replace(/^#\/?/, "").split("?")[0] === "reset-password") {
    return <ResetPasswordPage token={resetToken} />;
  }

  if (setupLoading || userLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (setupStatus?.needsSetup) {
    return <SetupPage />;
  }

  if (!user) {
    return <LoginPage />;
  }

  return <>{children}</>;
}

function App() {
  const style = {
    "--sidebar-width": "16.5rem",
    "--sidebar-width-icon": "3.5rem",
  };

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider>
          <Router hook={useHashLocation}>
            <AuthGate>
              <SidebarProvider style={style as React.CSSProperties}>
                <div className="flex h-screen w-full flex-col overflow-hidden">
                  {!IN_PANE && <TestDatabaseBanner />}
                  {!IN_PANE && <SwitchedElsewhere />}
                  <div className="flex flex-1 overflow-hidden">
                    {!IN_PANE && <AppSidebar />}
                    <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
                      {!IN_PANE && (
                      <header className="flex items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 shrink-0">
                        <div className="flex items-center gap-1">
                          <SidebarTrigger data-testid="button-sidebar-toggle" />
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Home"
                            onClick={() => goInFocusedScreen("/")}
                            data-testid="button-home"
                          >
                            <Home className="h-4 w-4" />
                          </Button>
                        </div>
                        <div className="flex items-center gap-1">
                          <NotificationBell />
                          <ThemeToggle />
                        </div>
                      </header>
                      )}
                      <SplitView>
                        <AppRouter />
                      </SplitView>
                    </div>
                  </div>
                </div>
              </SidebarProvider>
            </AuthGate>
          </Router>
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
