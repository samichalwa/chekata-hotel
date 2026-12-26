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
import { firstAllowedUrl } from "@/lib/menu";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notification-bell";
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
import SettingsPage from "@/pages/settings";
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
import { useCurrentUser, useSetupStatus, canAccess, pageLimit, permissionsOf } from "@/hooks/use-auth";
import { LimitedTabs } from "@/lib/limited-page";
import { TestDatabaseBanner } from "@/components/test-database-banner";
import type { ModuleKey } from "@shared/schema";
import { SplitView, goInFocusedScreen } from "@/components/split-view";
import { IN_PANE } from "@/lib/desk";

function Guarded({ moduleKey, component: Component, requireAdminUsername }: { moduleKey: ModuleKey; component: React.ComponentType; requireAdminUsername?: boolean }) {
  const { data: user } = useCurrentUser();
  const [location] = useLocation();
  const limit = pageLimit(user, moduleKey, location);
  if (!limit.open) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
        <ShieldOff className="h-8 w-8" />
        <p>You don't have access to this section. Ask your administrator to grant access.</p>
      </div>
    );
  }
  if (requireAdminUsername && user?.username !== "admin") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
        <ShieldOff className="h-8 w-8" />
        <p>This section is restricted to the primary administrator account.</p>
      </div>
    );
  }
  return <LimitedTabs.Provider value={limit.tabs}><Component /></LimitedTabs.Provider>;
}

// Landing page: the Today briefing, or — for users without Dashboard access (e.g. meter readers) —
// the first section they can open, instead of an access-denied screen.
function HomeRoute() {
  const { data: user } = useCurrentUser();
  if (!canAccess(user, "dashboard")) {
    const url = firstAllowedUrl(user);
    if (url) return <Redirect to={url} />;
  }
  return <Guarded moduleKey="dashboard" component={DailyClosePage} />;
}

function OnlineBookingsGate() {
  const { data: user } = useCurrentUser();
  // Someone given only Table reservations sees that tab alone.
  if (!canAccess(user, "movie-room") && !canAccess(user, "bar-restaurant") && !canAccess(user, "accommodation") && !canAccess(user, "shop") && permissionsOf(user).includes("bar-restaurant:reservations")) {
    return <LimitedTabs.Provider value={["reservations"]}><OnlineBookingsPage /></LimitedTabs.Provider>;
  }
  if (!canAccess(user, "movie-room") && !canAccess(user, "bar-restaurant") && !canAccess(user, "accommodation") && !canAccess(user, "shop")) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
        <ShieldOff className="h-8 w-8" />
        <p>You don't have access to this section. Ask your administrator to grant access.</p>
      </div>
    );
  }
  return <OnlineBookingsPage />;
}

function AppRouter() {
  return (
    <Switch>
      {/* Landing page: the Daily close report. The full Today briefing +
          month overview (Dashboard) lives at /dashboard. */}
      <Route path="/" component={HomeRoute} />
      <Route path="/dashboard" component={() => <Guarded moduleKey="dashboard" component={Dashboard} />} />
      {/* Unified inbox: not a module/permission — its content is filtered by each underlying module. */}
      <Route path="/approvals" component={ApprovalsPage} />
      <Route path="/daily-close/:date?" component={() => <Guarded moduleKey="dashboard" component={DailyClosePage} />} />
      <Route path="/bookings" component={AllBookingsPage} />
      {/* Online bookings & payments: shortcut view (not a module) for movie-room / bar-restaurant holders. */}
      <Route path="/online-bookings/:tab?" component={OnlineBookingsGate} />
      <Route path="/accommodation/:tab?" component={() => <Guarded moduleKey="accommodation" component={Accommodation} />} />
      <Route path="/facilities/:tab?" component={() => <Guarded moduleKey="facilities" component={Facilities} />} />
      <Route path="/movie-room" component={() => <Guarded moduleKey="movie-room" component={MovieRoom} />} />
      <Route path="/bar-restaurant/:tab?" component={() => <Guarded moduleKey="bar-restaurant" component={BarRestaurant} />} />
      <Route path="/order-pad" component={() => <Guarded moduleKey="bar-restaurant" component={OrderPadPage} />} />
      <Route path="/kitchen" component={() => <Guarded moduleKey="kitchen" component={KitchenPage} />} />
      <Route path="/fnb-costing" component={() => <Guarded moduleKey="fnb-costing" component={FnbCosting} />} />
      <Route path="/tenants/:section?" component={() => <Guarded moduleKey="tenants" component={Tenants} />} />
      <Route path="/staff" component={() => <Guarded moduleKey="staff" component={Staff} />} />
      <Route path="/attendance/:tab?" component={() => <Guarded moduleKey="attendance" component={AttendancePage} />} />
      <Route path="/leave/:tab?" component={() => <Guarded moduleKey="leave" component={LeavePage} />} />
      <Route path="/payroll/:tab?" component={() => <Guarded moduleKey="payroll" component={PayrollPage} />} />
      <Route path="/expenses" component={() => <Guarded moduleKey="expenses" component={Expenses} />} />
      <Route path="/maintenance/:tab?" component={() => <Guarded moduleKey="maintenance" component={Maintenance} />} />
      <Route path="/lists/:tab?" component={() => <Guarded moduleKey="lists" component={ListsPage} />} />
      <Route path="/reports/:tab?" component={() => <Guarded moduleKey="reports" component={Reports} />} />
      <Route path="/documents/:tab?" component={() => <Guarded moduleKey="documents" component={Documents} />} />
      <Route path="/finance/:tab?" component={() => <Guarded moduleKey="finance" component={Finance} />} />
      <Route path="/finance-daily/:tab?" component={() => <Guarded moduleKey="finance-daily" component={FinanceDaily} />} />
      <Route path="/inventory/:tab?" component={() => <Guarded moduleKey="inventory" component={Inventory} />} />
      <Route path="/purchasing/:tab?" component={() => <Guarded moduleKey="purchasing" component={Purchasing} />} />
      <Route path="/internal-requisitions/:tab?" component={() => <Guarded moduleKey="internal-requisitions" component={InternalRequisitions} />} />
      <Route path="/temporary-labor-requisitions" component={() => <Guarded moduleKey="hr" component={TemporaryLaborRequisitions} />} />
      <Route path="/budgeting/:tab?" component={() => <Guarded moduleKey="budgeting" component={Budgeting} />} />
      <Route path="/assets/:tab?" component={() => <Guarded moduleKey="assets" component={AssetsPage} />} />
      <Route path="/water-sales/:tab?" component={() => <Guarded moduleKey="water-sales" component={WaterSalesPage} />} />
      <Route path="/shop/:tab?" component={() => <Guarded moduleKey="shop" component={ShopPage} />} />
      <Route path="/wifi/:tab?" component={() => <Guarded moduleKey="wifi" component={WifiPage} />} />
      <Route path="/inspections/:tab?" component={() => <Guarded moduleKey="inspections" component={InspectionsPage} />} />
      <Route path="/housekeeping/:tab?" component={() => <Guarded moduleKey="housekeeping" component={HousekeepingPage} />} />
      <Route path="/guest-reviews/:tab?" component={() => <Guarded moduleKey="guest-reviews" component={GuestReviewsPage} />} />
      <Route path="/expiry" component={() => <Guarded moduleKey="expiry" component={ExpiryPage} />} />
      <Route path="/automations" component={() => <Guarded moduleKey="automations" component={AutomationsPage} />} />
      <Route path="/meter-readings" component={() => <Guarded moduleKey="meter-readings" component={MeterReadingsPage} />} />
      <Route path="/system-admin/:tab?" component={() => <Guarded moduleKey="system-admin" component={SystemAdmin} />} />
      <Route path="/integrity/:tab?" component={() => <Guarded moduleKey="integrity" component={Integrity} />} />
      <Route path="/message-log/:tab?" component={() => <Guarded moduleKey="message-log" component={MessageLogPage} />} />
      <Route path="/settings/:tab?" component={() => <Guarded moduleKey="settings" component={SettingsPage} requireAdminUsername />} />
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
