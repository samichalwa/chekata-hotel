import {
  LayoutDashboard, CalendarRange, Globe, BedDouble, PartyPopper, Clapperboard, UtensilsCrossed, Users, Receipt, FileBarChart, FileText,
  Settings as SettingsIcon, Wrench, ClipboardList, Wallet, ShieldCheck, ListChecks, Package, ShoppingCart, ClipboardCheck, ChefHat, CalendarClock,
  CalendarDays, Landmark, PiggyBank, Boxes, Droplets, Wifi, Gauge, UserCog, NotebookPen, CookingPot, MessagesSquare, Sparkles, CalendarX2, Workflow, Star,
  History, Shirt, PackageSearch, Ticket, QrCode, BookOpen, SlidersHorizontal, Truck, Warehouse, ScrollText, Tags, KeyRound, ConciergeBell, LineChart, DoorOpen,
  Table2, Building2, Banknote, CalendarCog, PackageCheck, PackageMinus, NotebookTabs, Download, BellRing, ClipboardPen, TriangleAlert, ShoppingBag, ScanBarcode,
} from "lucide-react";
import type { ModuleKey, SafeUser } from "@shared/schema";
import { canAccess, permissionsOf } from "@/hooks/use-auth";
import { MODULE_FUNCTIONS, holdsAny } from "@shared/functions";
import { favoriteUrls } from "@shared/favorites";
import { TENANCY_SECTIONS, tenancyUrl } from "@/lib/tenancy";

/** `key`: the access right the page needs (any one of them, when several). `needs`: a second right, so a shortcut never opens a menu by itself. */
export type NavItem = { title: string; url: string; icon: any; key: ModuleKey | ModuleKey[]; page?: string; needs?: ModuleKey };
/** `block`: menus of one block follow each other, with a line between blocks. */
export type NavGroup = { label: string; block: "Operations" | "Support services" | "Reports & reviews" | "System"; icon: any; items: NavItem[] };

// One menu per area of work. A page can sit in more than one menu; the access right stays the same.
// Labels match the groups in Settings > Users & Access (MODULE_CATEGORY_GROUPS).
export const NAV_GROUPS: NavGroup[] = [
  { label: "Front Office", block: "Operations", icon: ConciergeBell, items: [
    { title: "Room bookings", url: "/accommodation", icon: BedDouble, key: "accommodation", page: "Accommodation" },
    { title: "Rooms & rates", url: "/accommodation/rooms", icon: DoorOpen, key: "accommodation" },
    { title: "Conference & events", url: "/facilities", icon: PartyPopper, key: "facilities" },
    { title: "Movie room seats", url: "/movie-room", icon: Clapperboard, key: "movie-room", page: "Movie room" },
  ] },
  { label: "Housekeeping", block: "Operations", icon: Sparkles, items: [
    { title: "Rooms to clean", url: "/housekeeping", icon: Sparkles, key: "housekeeping", page: "Housekeeping" },
    { title: "Cleaning history", url: "/housekeeping/history", icon: History, key: "housekeeping" },
    { title: "Laundry", url: "/housekeeping/laundry", icon: Shirt, key: "housekeeping" },
    { title: "Lost & found", url: "/housekeeping/lost", icon: PackageSearch, key: "housekeeping" },
    { title: "Request supplies", url: "/internal-requisitions", icon: ClipboardCheck, key: "internal-requisitions", needs: "housekeeping", page: "Internal requisitions" },
  ] },
  { label: "Inspections", block: "Operations", icon: ClipboardPen, items: [
    { title: "New inspection", url: "/inspections", icon: ClipboardPen, key: "inspections", page: "Inspections" },
    { title: "Inspection records", url: "/inspections/records", icon: ScrollText, key: "inspections" },
    { title: "Issues to fix", url: "/inspections/issues", icon: TriangleAlert, key: "inspections" },
  ] },
  { label: "Food & Beverage", block: "Operations", icon: ChefHat, items: [
    { title: "Orders & bills", url: "/bar-restaurant", icon: UtensilsCrossed, key: "bar-restaurant", page: "Bar & Restaurant" },
    { title: "Order pad", url: "/order-pad", icon: NotebookPen, key: "bar-restaurant" },
    { title: "Kitchen screen", url: "/kitchen", icon: CookingPot, key: "kitchen", page: "Kitchen" },
    { title: "Table reservations", url: "/online-bookings/reservations", icon: CalendarClock, key: "bar-restaurant" },
    { title: "Menu", url: "/bar-restaurant/menu", icon: BookOpen, key: "bar-restaurant" },
    { title: "Food & drink costing", url: "/fnb-costing", icon: PiggyBank, key: "fnb-costing", page: "F&B Costing" },
    { title: "Tables list", url: "/lists", icon: Table2, key: "lists", page: "Lists" },
    { title: "Menu items list", url: "/lists/menu-items", icon: ClipboardList, key: "lists" },
  ] },
  { label: "Hotel Shop", block: "Operations", icon: ShoppingBag, items: [
    { title: "Till", url: "/shop", icon: ScanBarcode, key: "shop", page: "Hotel Shop" },
    { title: "Online orders", url: "/shop/orders", icon: ShoppingBag, key: "shop" },
    { title: "Sales", url: "/shop/sales", icon: Receipt, key: "shop" },
    { title: "Items & services", url: "/shop/products", icon: Tags, key: "shop" },
    { title: "Stock & restocking", url: "/shop/stock", icon: Package, key: "shop" },
    { title: "Shop reports", url: "/shop/reports", icon: FileBarChart, key: "shop" },
    { title: "Shop setup", url: "/shop/setup", icon: SlidersHorizontal, key: "shop" },
  ] },
  { label: "Internet Hotspot", block: "Operations", icon: Wifi, items: [
    { title: "Connected devices", url: "/wifi", icon: Wifi, key: "wifi", page: "Wi-Fi Hotspot" },
    { title: "Vouchers", url: "/wifi/vouchers", icon: Ticket, key: "wifi" },
    { title: "Table QR codes", url: "/wifi/tables", icon: QrCode, key: "wifi" },
    { title: "Internet reports", url: "/wifi/reports", icon: FileBarChart, key: "wifi" },
  ] },
  { label: "Utilities Trade", block: "Operations", icon: Droplets, items: [
    { title: "Water sales", url: "/water-sales", icon: Droplets, key: "water-sales" },
    { title: "Metered customers", url: "/water-sales/metered", icon: Users, key: "water-sales" },
    { title: "Meter readings", url: "/meter-readings", icon: Gauge, key: "meter-readings" },
    { title: "Bucket pricing", url: "/water-sales/pricing", icon: Tags, key: "water-sales" },
  ] },
  { label: "Tenants", block: "Operations", icon: Building2, items: TENANCY_SECTIONS.map((s) => ({ title: s.title, url: tenancyUrl(s.slug), icon: s.icon, key: "tenants" as ModuleKey, page: s.slug ? `Tenants: ${s.title}` : "Tenants" })) },
  { label: "Supply Chain", block: "Support services", icon: Truck, items: [
    { title: "Internal requisitions", url: "/internal-requisitions", icon: ClipboardCheck, key: "internal-requisitions" },
    { title: "Picking slips", url: "/internal-requisitions/picking", icon: PackageMinus, key: "internal-requisitions" },
    { title: "Purchase requisitions", url: "/purchasing", icon: ShoppingCart, key: "purchasing", page: "Purchasing" },
    { title: "Purchase orders", url: "/purchasing/orders", icon: FileText, key: "purchasing" },
    { title: "Goods receipts", url: "/purchasing/receipts", icon: PackageCheck, key: "purchasing" },
    { title: "Suppliers", url: "/purchasing/suppliers", icon: Truck, key: "purchasing" },
  ] },
  { label: "Inventory", block: "Support services", icon: Package, items: [
    { title: "Stock balances", url: "/inventory", icon: Package, key: "inventory", page: "Inventory" },
    { title: "Stock items", url: "/inventory/items", icon: Tags, key: "inventory" },
    { title: "Stores", url: "/inventory/stores", icon: Warehouse, key: "inventory" },
    { title: "Stock ledger", url: "/inventory/ledger", icon: ScrollText, key: "inventory" },
    { title: "Stock take sheets", url: "/inventory/stock-take", icon: ClipboardList, key: "inventory" },
    { title: "Stock adjustment", url: "/inventory/adjustment", icon: SlidersHorizontal, key: "inventory" },
  ] },
  { label: "Finance", block: "Support services", icon: Wallet, items: [
    { title: "Receipts to post", url: "/finance-daily", icon: Receipt, key: "finance-daily", page: "Accounting" },
    { title: "Supplier bills", url: "/finance-daily/bills", icon: FileText, key: "finance-daily" },
    { title: "Payment vouchers", url: "/finance-daily/vouchers", icon: Banknote, key: "finance-daily" },
    { title: "Journal entries", url: "/finance-daily/journal", icon: NotebookPen, key: "finance-daily" },
    { title: "Customer invoices", url: "/documents", icon: FileText, key: "documents", page: "Invoices & Receipts" },
    { title: "Receipts sent", url: "/documents/log", icon: ScrollText, key: "documents" },
    { title: "Expenses", url: "/expenses", icon: Wallet, key: "expenses" },
    { title: "Budgeting", url: "/budgeting", icon: PiggyBank, key: "budgeting" },
    { title: "Bank accounts", url: "/finance/banking", icon: Landmark, key: "finance" },
    { title: "Chart of accounts", url: "/finance", icon: NotebookTabs, key: "finance", page: "Finance" },
    { title: "Accounting periods", url: "/finance/periods", icon: CalendarCog, key: "finance" },
    { title: "Financial reports", url: "/finance/reports", icon: LineChart, key: "finance" },
  ] },
  { label: "HR", block: "Support services", icon: Users, items: [
    { title: "Staff", url: "/staff", icon: Users, key: "staff" },
    { title: "Attendance", url: "/attendance", icon: CalendarClock, key: "attendance" },
    { title: "Leave requests", url: "/leave", icon: CalendarDays, key: "leave", page: "Leave" },
    { title: "Leave balances", url: "/leave/balances", icon: CalendarRange, key: "leave" },
    { title: "Leave types", url: "/leave/types", icon: ListChecks, key: "leave" },
    { title: "Payroll", url: "/payroll", icon: Landmark, key: "payroll" },
    { title: "Temporary labour", url: "/temporary-labor-requisitions", icon: UserCog, key: "hr" },
  ] },
  { label: "Maintenance & Assets", block: "Support services", icon: Wrench, items: [
    { title: "Job cards", url: "/maintenance", icon: Wrench, key: "maintenance", page: "Maintenance" },
    { title: "Planned maintenance", url: "/maintenance/planned", icon: CalendarCog, key: "maintenance" },
    { title: "Asset register", url: "/assets", icon: Boxes, key: "assets", page: "Assets" },
    { title: "Permits & expiry", url: "/expiry", icon: CalendarX2, key: "expiry", page: "Expiry Reminders" },
  ] },
  { label: "Reports", block: "Reports & reviews", icon: FileBarChart, items: [
    { title: "Summary", url: "/reports", icon: FileBarChart, key: "reports", page: "Reports" },
    { title: "Accommodation", url: "/reports/accommodation", icon: BedDouble, key: "reports" },
    { title: "Conference & movies", url: "/reports/facilities", icon: PartyPopper, key: "reports" },
    { title: "Bar & restaurant", url: "/reports/bar-restaurant", icon: UtensilsCrossed, key: "reports" },
    { title: "Personnel & payroll", url: "/reports/staff", icon: Users, key: "reports" },
    { title: "Expenses", url: "/reports/expenses", icon: Wallet, key: "reports" },
    { title: "Maintenance", url: "/reports/maintenance", icon: Wrench, key: "reports" },
    { title: "Budgeting", url: "/reports/budgeting", icon: PiggyBank, key: "reports" },
    { title: "Assets", url: "/reports/assets", icon: Boxes, key: "reports" },
    { title: "Inspection reports", url: "/inspections/reports", icon: ClipboardPen, key: "inspections" },
    { title: "Internet hotspot", url: "/wifi/reports", icon: Wifi, key: "wifi" },
    { title: "Hotel shop", url: "/shop/reports", icon: ShoppingBag, key: "shop" },
    { title: "Financial reports", url: "/finance/reports", icon: LineChart, key: "finance" },
  ] },
  { label: "Guest Reviews", block: "Reports & reviews", icon: Star, items: [
    { title: "Read reviews", url: "/guest-reviews", icon: Star, key: "guest-reviews", page: "Guest Reviews" },
    { title: "Download reviews", url: "/guest-reviews/download", icon: Download, key: "guest-reviews" },
    { title: "Review alerts", url: "/guest-reviews/alerts", icon: BellRing, key: "guest-reviews" },
  ] },
  { label: "Administration", block: "System", icon: ShieldCheck, items: [
    { title: "Automations", url: "/automations", icon: Workflow, key: "automations" },
    { title: "Message Log", url: "/message-log", icon: MessagesSquare, key: "message-log" },
    { title: "Integrity Checks", url: "/integrity", icon: ListChecks, key: "integrity" },
    { title: "Approval matrix", url: "/system-admin", icon: ShieldCheck, key: "system-admin", page: "System Administration" },
    { title: "Table permissions", url: "/system-admin/permissions", icon: KeyRound, key: "system-admin" },
    { title: "Definitions", url: "/system-admin/definitions", icon: ClipboardList, key: "system-admin" },
    { title: "Users & access", url: "/settings/users", icon: UserCog, key: "settings" },
    { title: "Settings", url: "/settings", icon: SettingsIcon, key: "settings" },
  ] },
];

export const canOpen = (user: SafeUser | null | undefined, i: NavItem) => {
  const keys = Array.isArray(i.key) ? i.key : [i.key];
  // The whole right, or just this function of it (the same address in shared/functions.ts).
  const mine = permissionsOf(user);
  const holds = (k: ModuleKey) => canAccess(user, k) || (MODULE_FUNCTIONS[k] ?? []).some((f) => f.url === i.url && mine.includes(`${k}:${f.id}`));
  return keys.some(holds) && (!i.needs || holdsAny(user?.isAdmin ? [i.needs] : mine, i.needs)) && (!keys.includes("settings") || user?.username === "admin");
};
const all = NAV_GROUPS.flatMap((g) => g.items);

/** Outside its own menu a page needs its full name: "Sales" becomes "Shop sales". */
const FULL_NAME: Record<string, string> = { "/shop": "Shop till", "/shop/orders": "Shop online orders", "/shop/sales": "Shop sales", "/shop/products": "Shop items & services", "/shop/stock": "Shop stock & restocking", "/wifi/vouchers": "Wi-Fi vouchers", "/wifi": "Wi-Fi devices", "/wifi/tables": "Wi-Fi table QR codes", "/bar-restaurant/menu": "Restaurant menu", "/water-sales/pricing": "Water bucket pricing", "/water-sales/metered": "Metered water customers" };
export type Favorite = { title: string; url: string; icon: any };
/** The user's starred pages, in the order added, leaving out any they can no longer open. */
export function favoritesOf(user: SafeUser | null | undefined): Favorite[] {
  return favoriteUrls(user?.favorites).flatMap((url) => {
    const g = NAV_GROUPS.find((x) => x.items.some((i) => i.url === url && canOpen(user, i))), i = g?.items.find((x) => x.url === url && canOpen(user, x));
    if (!g || !i) return [];
    const title = FULL_NAME[url] ?? (g.label === "Reports" && !/report/i.test(i.title) ? `${i.title} report` : g.label === "Tenants" && !/tenant|electricity/i.test(i.title) ? `Tenants: ${i.title.toLowerCase()}` : i.title);
    return [{ title, url, icon: i.icon }];
  });
}

/** The menu entry for an address: the exact page, or the page its tab belongs to. */
export function activeUrl(location: string): string {
  if (all.some((i) => i.url === location)) return location;
  const parent = location.replace(/\/[^/]*$/, "");
  return all.some((i) => i.url === parent) ? parent : location;
}

/** Names of pages, used to label screens on the taskbar. */
export function pageTitleFor(route: string): string {
  const path = "/" + route.replace(/^#?\/?/, "").split("?")[0];
  if (path === "/" || path.startsWith("/daily-close")) return "Daily close";
  const extra: Record<string, string> = { "/dashboard": "Dashboard", "/approvals": "Approvals", "/bookings": "All bookings", "/online-bookings": "Online bookings" };
  if (extra[path]) return extra[path];
  const i = all.find((x) => x.url === activeUrl(path));
  return i ? i.page ?? i.title : "Screen";
}

/** First page this user can open: the landing page when they have no Dashboard access. */
export function firstAllowedUrl(user: SafeUser | null | undefined): string | null {
  return all.find((i) => canOpen(user, i))?.url ?? null;
}
export { LayoutDashboard, CalendarRange, Globe };
