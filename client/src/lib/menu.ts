import {
  LayoutDashboard, CalendarRange, Globe, BedDouble, PartyPopper, Clapperboard, UtensilsCrossed, Users, Receipt, FileBarChart, FileText,
  Settings as SettingsIcon, Wrench, ClipboardList, Wallet, ShieldCheck, ListChecks, Package, ShoppingCart, ClipboardCheck, ChefHat, CalendarClock,
  CalendarDays, Landmark, PiggyBank, Boxes, Droplets, Wifi, Gauge, UserCog, NotebookPen, CookingPot, MessagesSquare, Sparkles, CalendarX2, Workflow, Star,
  History, Shirt, PackageSearch, Ticket, QrCode, BookOpen, SlidersHorizontal, Truck, Warehouse, ScrollText, Tags, KeyRound, ConciergeBell, LineChart, DoorOpen,
  Table2, Building2, Banknote, CalendarCog, PackageCheck, PackageMinus, NotebookTabs, Download, BellRing, ClipboardPen, TriangleAlert, ShoppingBag, ScanBarcode, Percent, FlaskConical,
} from "lucide-react";
import type { ModuleKey, SafeUser } from "@shared/schema";
import { canAccess, permissionsOf } from "@/hooks/use-auth";
import { MODULE_FUNCTIONS } from "@shared/functions";
import { favoriteUrls } from "@shared/favorites";
import { TENANCY_SECTIONS, tenancyUrl } from "@/lib/tenancy";

/** `sub`: the sub-menu it sits under. `key`: the access right the page needs (any one of them, when several). */
export type NavItem = { sub: string; title: string; url: string; icon: any; key: ModuleKey | ModuleKey[]; page?: string };
/** `block`: menus of one block follow each other, with a line between blocks. */
export type NavGroup = { label: string; block: "Operations" | "Support services" | "Reports" | "System"; icon: any; items: NavItem[] };

// One menu per department, each split into short sub-menus. Every page has one home and appears once.
// Names are the ones in shared/access-codes.ts; the codes themselves never show in the menu.
const tenancy = (sub: string, slugs: string[]): NavItem[] => TENANCY_SECTIONS.filter((s) => slugs.includes(s.slug)).map((s) => ({ sub, title: s.title, url: tenancyUrl(s.slug), icon: s.icon, key: "tenants" as ModuleKey, page: s.slug ? `Tenants: ${s.title}` : "Tenants" }));
export const NAV_GROUPS: NavGroup[] = [
  { label: "Front Office", block: "Operations", icon: ConciergeBell, items: [
    { sub: "Accommodation", title: "Room bookings", url: "/accommodation", icon: BedDouble, key: "accommodation", page: "Accommodation" },
    { sub: "Accommodation", title: "Rooms & rates", url: "/accommodation/rooms", icon: DoorOpen, key: "accommodation" },
    { sub: "Events", title: "Conference & events", url: "/facilities", icon: PartyPopper, key: "facilities" },
    { sub: "Events", title: "Movie room seats", url: "/movie-room", icon: Clapperboard, key: "movie-room", page: "Movie room" },
    { sub: "Guest reviews", title: "Read reviews", url: "/guest-reviews", icon: Star, key: "guest-reviews", page: "Guest Reviews" },
    { sub: "Guest reviews", title: "Download reviews", url: "/guest-reviews/download", icon: Download, key: "guest-reviews" },
    { sub: "Guest reviews", title: "Review alerts", url: "/guest-reviews/alerts", icon: BellRing, key: "guest-reviews" },
  ] },
  { label: "Housekeeping & Inspections", block: "Operations", icon: Sparkles, items: [
    { sub: "Housekeeping", title: "Rooms to clean", url: "/housekeeping", icon: Sparkles, key: "housekeeping", page: "Housekeeping" },
    { sub: "Housekeeping", title: "Cleaning history", url: "/housekeeping/history", icon: History, key: "housekeeping" },
    { sub: "Housekeeping", title: "Laundry", url: "/housekeeping/laundry", icon: Shirt, key: "housekeeping" },
    { sub: "Housekeeping", title: "Lost & found", url: "/housekeeping/lost", icon: PackageSearch, key: "housekeeping" },
    { sub: "Inspections", title: "New inspection", url: "/inspections", icon: ClipboardPen, key: "inspections", page: "Inspections" },
    { sub: "Inspections", title: "Inspection records", url: "/inspections/records", icon: ScrollText, key: "inspections" },
    { sub: "Inspections", title: "Issues to fix", url: "/inspections/issues", icon: TriangleAlert, key: "inspections" },
  ] },
  { label: "Food & Beverage", block: "Operations", icon: ChefHat, items: [
    { sub: "Service", title: "Orders & bills", url: "/bar-restaurant", icon: UtensilsCrossed, key: "bar-restaurant", page: "Bar & Restaurant" },
    { sub: "Service", title: "Order pad", url: "/order-pad", icon: NotebookPen, key: "bar-restaurant" },
    { sub: "Service", title: "Kitchen screen", url: "/kitchen", icon: CookingPot, key: "kitchen", page: "Kitchen" },
    { sub: "Service", title: "Table reservations", url: "/online-bookings/reservations", icon: CalendarClock, key: "bar-restaurant" },
    { sub: "Menu and costing", title: "Menu", url: "/bar-restaurant/menu", icon: BookOpen, key: "bar-restaurant" },
    { sub: "Menu and costing", title: "Food & drink costing", url: "/fnb-costing", icon: PiggyBank, key: "fnb-costing", page: "F&B Costing" },
  ] },
  { label: "Hotel Shop", block: "Operations", icon: ShoppingBag, items: [
    { sub: "Selling", title: "Hotel Shop Sales", url: "/shop/sales", icon: Receipt, key: "shop" },
    { sub: "Selling", title: "Till", url: "/shop", icon: ScanBarcode, key: "shop", page: "Hotel Shop" },
    { sub: "Selling", title: "Online orders", url: "/shop/orders", icon: ShoppingBag, key: "shop" },
    { sub: "Shop stock and set-up", title: "Items & services", url: "/shop/products", icon: Tags, key: "shop" },
    { sub: "Shop stock and set-up", title: "Stock & restocking", url: "/shop/stock", icon: Package, key: "shop" },
    { sub: "Shop stock and set-up", title: "Shop setup", url: "/shop/setup", icon: SlidersHorizontal, key: "shop" },
  ] },
  { label: "Tenants", block: "Operations", icon: Building2, items: [
    ...tenancy("Tenancies", ["", "list", "shops", "leases"]),
    ...tenancy("Rent and payments", ["invoices", "payments", "deposits", "readings", "shpms-link"]),
  ] },
  { label: "Utilities & Internet", block: "Operations", icon: Droplets, items: [
    { sub: "Water", title: "Water sales", url: "/water-sales", icon: Droplets, key: "water-sales" },
    { sub: "Water", title: "Metered customers", url: "/water-sales/metered", icon: Users, key: "water-sales" },
    { sub: "Water", title: "Bucket pricing", url: "/water-sales/pricing", icon: Tags, key: "water-sales" },
    { sub: "Metering", title: "Meter readings", url: "/meter-readings", icon: Gauge, key: "meter-readings" },
    { sub: "Internet hotspot", title: "Connected devices", url: "/wifi", icon: Wifi, key: "wifi", page: "Wi-Fi Hotspot" },
    { sub: "Internet hotspot", title: "Vouchers", url: "/wifi/vouchers", icon: Ticket, key: "wifi" },
    { sub: "Internet hotspot", title: "Table QR codes", url: "/wifi/tables", icon: QrCode, key: "wifi" },
  ] },
  { label: "Inventory & Procurement", block: "Support services", icon: Package, items: [
    { sub: "Requests", title: "Internal requisitions", url: "/internal-requisitions", icon: ClipboardCheck, key: "internal-requisitions", page: "Internal requisitions" },
    { sub: "Requests", title: "Picking slips", url: "/internal-requisitions/picking", icon: PackageMinus, key: "internal-requisitions" },
    { sub: "Purchasing", title: "Purchase requisitions", url: "/purchasing", icon: ShoppingCart, key: "purchasing", page: "Purchasing" },
    { sub: "Purchasing", title: "Purchase orders", url: "/purchasing/orders", icon: FileText, key: "purchasing" },
    { sub: "Purchasing", title: "Goods receipts", url: "/purchasing/receipts", icon: PackageCheck, key: "purchasing" },
    { sub: "Purchasing", title: "Suppliers", url: "/purchasing/suppliers", icon: Truck, key: "purchasing" },
    { sub: "Stock", title: "Stock balances", url: "/inventory", icon: Package, key: "inventory", page: "Inventory" },
    { sub: "Stock", title: "Stock items", url: "/inventory/items", icon: Tags, key: "inventory" },
    { sub: "Stock", title: "Stores", url: "/inventory/stores", icon: Warehouse, key: "inventory" },
    { sub: "Stock", title: "Stock ledger", url: "/inventory/ledger", icon: ScrollText, key: "inventory" },
    { sub: "Stock", title: "Stock take sheets", url: "/inventory/stock-take", icon: ClipboardList, key: "inventory" },
    { sub: "Stock", title: "Stock adjustment", url: "/inventory/adjustment", icon: SlidersHorizontal, key: "inventory" },
  ] },
  { label: "Finance & Accounting", block: "Support services", icon: Wallet, items: [
    { sub: "Set-up and banking", title: "Chart of Accounts", url: "/finance", icon: NotebookTabs, key: "finance", page: "Finance" },
    { sub: "Set-up and banking", title: "Accounting periods", url: "/finance/periods", icon: CalendarCog, key: "finance" },
    { sub: "Set-up and banking", title: "Bank accounts", url: "/finance/banking", icon: Landmark, key: "finance" },
    { sub: "Set-up and banking", title: "Budgeting", url: "/budgeting", icon: PiggyBank, key: "budgeting" },
    { sub: "Daily accounting", title: "Receipts to post", url: "/finance-daily", icon: Receipt, key: "finance-daily", page: "Accounting" },
    { sub: "Daily accounting", title: "Supplier bills", url: "/finance-daily/bills", icon: FileText, key: "finance-daily" },
    { sub: "Daily accounting", title: "Payment vouchers", url: "/finance-daily/vouchers", icon: Banknote, key: "finance-daily" },
    { sub: "Daily accounting", title: "Journal entries", url: "/finance-daily/journal", icon: NotebookPen, key: "finance-daily" },
    { sub: "Invoices and expenses", title: "Customer invoices", url: "/documents", icon: FileText, key: "documents", page: "Invoices & Receipts" },
    { sub: "Invoices and expenses", title: "Receipts sent", url: "/documents/log", icon: ScrollText, key: "documents" },
    { sub: "Invoices and expenses", title: "Expenses", url: "/expenses", icon: Wallet, key: "expenses" },
  ] },
  { label: "HR & Payroll", block: "Support services", icon: Users, items: [
    { sub: "Staff and leave", title: "Staff", url: "/staff", icon: Users, key: "staff" },
    { sub: "Staff and leave", title: "Attendance", url: "/attendance", icon: CalendarClock, key: "attendance" },
    { sub: "Staff and leave", title: "Leave requests", url: "/leave", icon: CalendarDays, key: "leave", page: "Leave" },
    { sub: "Staff and leave", title: "Leave balances", url: "/leave/balances", icon: CalendarRange, key: "leave" },
    { sub: "Staff and leave", title: "Temporary labour", url: "/temporary-labor-requisitions", icon: UserCog, key: "hr" },
    { sub: "Payroll", title: "Payroll", url: "/payroll", icon: Landmark, key: "payroll" },
  ] },
  { label: "Maintenance & Assets", block: "Support services", icon: Wrench, items: [
    { sub: "Maintenance", title: "Job cards", url: "/maintenance", icon: Wrench, key: "maintenance", page: "Maintenance" },
    { sub: "Maintenance", title: "Planned maintenance", url: "/maintenance/planned", icon: CalendarCog, key: "maintenance" },
    { sub: "Maintenance", title: "Permits & expiry", url: "/expiry", icon: CalendarX2, key: "expiry", page: "Expiry Reminders" },
    { sub: "Assets", title: "Asset register", url: "/assets", icon: Boxes, key: "assets", page: "Assets" },
  ] },
  { label: "Reports", block: "Reports", icon: FileBarChart, items: [
    { sub: "Department reports", title: "Summary", url: "/reports", icon: FileBarChart, key: "reports", page: "Reports" },
    { sub: "Department reports", title: "Accommodation report", url: "/reports/accommodation", icon: BedDouble, key: "reports" },
    { sub: "Department reports", title: "Conference & movies report", url: "/reports/facilities", icon: PartyPopper, key: "reports" },
    { sub: "Department reports", title: "Bar & restaurant report", url: "/reports/bar-restaurant", icon: UtensilsCrossed, key: "reports" },
    { sub: "Department reports", title: "Personnel & payroll report", url: "/reports/staff", icon: Users, key: "reports" },
    { sub: "Department reports", title: "Expenses report", url: "/reports/expenses", icon: Wallet, key: "reports" },
    { sub: "Department reports", title: "Maintenance report", url: "/reports/maintenance", icon: Wrench, key: "reports" },
    { sub: "Department reports", title: "Budgeting report", url: "/reports/budgeting", icon: PiggyBank, key: "reports" },
    { sub: "Department reports", title: "Assets report", url: "/reports/assets", icon: Boxes, key: "reports" },
    { sub: "Specialist reports", title: "Inspection reports", url: "/inspections/reports", icon: ClipboardPen, key: "inspections" },
    { sub: "Specialist reports", title: "Internet reports", url: "/wifi/reports", icon: FileBarChart, key: "wifi" },
    { sub: "Specialist reports", title: "Shop reports", url: "/shop/reports", icon: FileBarChart, key: "shop" },
    { sub: "Specialist reports", title: "Financial reports", url: "/finance/reports", icon: LineChart, key: "finance" },
  ] },
  { label: "System Definitions", block: "System", icon: ListChecks, items: [
    { sub: "General", title: "All lookup lists", url: "/system-admin/definitions", icon: ClipboardList, key: "system-admin" },
    { sub: "Food & Beverage", title: "Tables list", url: "/lists", icon: Table2, key: "lists", page: "Lists" },
    { sub: "Food & Beverage", title: "Menu items list", url: "/lists/menu-items", icon: ClipboardList, key: "lists" },
    { sub: "Finance", title: "Taxes", url: "/settings/taxes", icon: Percent, key: "settings" },
    { sub: "HR", title: "Leave types", url: "/leave/types", icon: ListChecks, key: "leave" },
    { sub: "Assets", title: "Asset categories", url: "/assets/categories", icon: Tags, key: "assets" },
  ] },
  { label: "System Administration", block: "System", icon: ShieldCheck, items: [
    { sub: "Users and roles", title: "Users", url: "/settings/users", icon: UserCog, key: "settings" },
    { sub: "Controls", title: "Approval matrix", url: "/system-admin", icon: ShieldCheck, key: "system-admin", page: "System Administration" },
    { sub: "Controls", title: "Integrity checks", url: "/integrity", icon: ListChecks, key: "integrity" },
    { sub: "Controls", title: "Message log", url: "/message-log", icon: MessagesSquare, key: "message-log" },
    { sub: "Controls", title: "Table permissions", url: "/system-admin/permissions", icon: KeyRound, key: "system-admin" },
    { sub: "Set-up", title: "Automations", url: "/automations", icon: Workflow, key: "automations" },
    { sub: "Set-up", title: "Settings", url: "/settings", icon: SettingsIcon, key: "settings" },
    { sub: "Set-up", title: "Test and Live", url: "/system-admin/environment", icon: FlaskConical, key: "system-admin" },
  ] },
];

export const canOpen = (user: SafeUser | null | undefined, i: NavItem) => {
  const keys = Array.isArray(i.key) ? i.key : [i.key];
  // The whole right, or just this function of it (the same address in shared/functions.ts).
  const mine = permissionsOf(user);
  const holds = (k: ModuleKey) => canAccess(user, k) || (MODULE_FUNCTIONS[k] ?? []).some((f) => f.url === i.url && mine.includes(`${k}:${f.id}`));
  return keys.some(holds) && (!keys.includes("settings") || user?.username === "admin");
};
const all = NAV_GROUPS.flatMap((g) => g.items);

/** Outside its own menu a page needs its full name: "Till" becomes "Shop till". */
const FULL_NAME: Record<string, string> = { "/shop": "Shop till", "/shop/orders": "Shop online orders", "/shop/products": "Shop items & services", "/shop/stock": "Shop stock & restocking", "/wifi/vouchers": "Wi-Fi vouchers", "/wifi": "Wi-Fi devices", "/wifi/tables": "Wi-Fi table QR codes", "/bar-restaurant/menu": "Restaurant menu", "/water-sales/pricing": "Water bucket pricing", "/water-sales/metered": "Metered water customers", "/reports": "Reports summary" };
export type Favorite = { title: string; url: string; icon: any };
/** The user's starred pages, in the order added, leaving out any they can no longer open. */
export function favoritesOf(user: SafeUser | null | undefined): Favorite[] {
  return favoriteUrls(user?.favorites).flatMap((url) => {
    const g = NAV_GROUPS.find((x) => x.items.some((i) => i.url === url && canOpen(user, i))), i = g?.items.find((x) => x.url === url && canOpen(user, x));
    if (!g || !i) return [];
    const title = FULL_NAME[url] ?? (g.label === "Tenants" && !/tenant|electricity/i.test(i.title) ? `Tenants: ${i.title.toLowerCase()}` : i.title);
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
  const first = all.find((i) => canOpen(user, i))?.url;
  // The main page of that area when they have it: the shop opens on the till, not on past sales.
  const main = first?.replace(/^(\/[^/]+)\/.*$/, "$1");
  return all.find((i) => i.url === main && canOpen(user, i))?.url ?? first ?? null;
}

/** Pages whose name holds every word typed. Codes are not searched. */
export function findPages(items: NavItem[], text: string): NavItem[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => { const name = `${i.title} ${FULL_NAME[i.url] ?? ""}`.toLowerCase(); return words.every((w) => name.includes(w)); });
}

export { LayoutDashboard, CalendarRange, Globe };
