import { ChartNoAxesCombined, Contact,
  LayoutDashboard, CalendarRange, Globe, BedDouble, PartyPopper, Clapperboard, UtensilsCrossed, Users, Receipt, FileBarChart, FileText,
  Settings as SettingsIcon, Wrench, ClipboardList, Wallet, ShieldCheck, ListChecks, Package, ShoppingCart, ClipboardCheck, ChefHat, CalendarClock,
  CalendarDays, Landmark, PiggyBank, Boxes, Droplets, Wifi, Gauge, UserCog, NotebookPen, CookingPot, MessagesSquare, Sparkles, CalendarX2, Workflow, Star,
  History, Shirt, PackageSearch, Ticket, QrCode, BookOpen, SlidersHorizontal, Truck, Warehouse, ScrollText, Tags, KeyRound, ConciergeBell, LineChart, DoorOpen,
  Table2, Building2, Banknote, CalendarCog, PackageCheck, PackageMinus, NotebookTabs, Download, BellRing, ClipboardPen, TriangleAlert, ShoppingBag, ScanBarcode, Percent, FlaskConical,
  Mail, MailCheck, MessageSquare, MessageSquareText, Signature, HandCoins, Scale, UsersRound, Trash2, RefreshCw, Car, Route, Bus, Fuel } from "lucide-react";
import type { SafeUser } from "@shared/schema";
import { mayOpen } from "@/hooks/use-auth";
import { favoriteUrls } from "@shared/favorites";
import { TENANCY_SECTIONS, tenancyUrl } from "@/lib/tenancy";

/** `sub`: the sub-menu it sits under. The permission a page needs is the one registered for its address. */
export type NavItem = { sub: string; title: string; url: string; icon: any; page?: string };
/** `block`: menus of one block follow each other, with a line between blocks. */
export type NavGroup = { label: string; block: "Operations" | "Support services" | "Reports" | "System"; icon: any; items: NavItem[] };

// One menu per department, each split into short sub-menus. Every page has one home and appears once.
// Names are the ones in shared/access-codes.ts; the codes themselves never show in the menu.
const tenancy = (sub: string, slugs: string[]): NavItem[] => TENANCY_SECTIONS.filter((s) => slugs.includes(s.slug)).map((s) => ({ sub, title: s.title, url: tenancyUrl(s.slug), icon: s.icon, page: s.slug ? `Tenants: ${s.title}` : "Tenants" }));
export const NAV_GROUPS: NavGroup[] = [
  { label: "Front Office", block: "Operations", icon: ConciergeBell, items: [
    { sub: "Accommodation", title: "Room bookings", url: "/accommodation", icon: BedDouble, page: "Accommodation" },
    { sub: "Accommodation", title: "Rooms", url: "/accommodation/rooms", icon: DoorOpen },
    { sub: "Accommodation", title: "Online check-in", url: "/online-checkin", icon: ClipboardCheck },
    { sub: "Accommodation", title: "Group bookings", url: "/groups", icon: UsersRound },
    { sub: "Accommodation", title: "Guests", url: "/guests", icon: Contact },
    { sub: "Accommodation", title: "Booking sites", url: "/booking-sites", icon: RefreshCw },
    { sub: "Accommodation", title: "Company accounts", url: "/companies", icon: Building2 },
    { sub: "Accommodation", title: "Cancellation rules", url: "/cancellation-rules", icon: CalendarX2 },
    { sub: "Quotations", title: "Quotations", url: "/quotations", icon: FileText },
    { sub: "Quotations", title: "Quotation setup", url: "/quotations/setup", icon: SlidersHorizontal },
    { sub: "Events", title: "Conference & events", url: "/facilities", icon: PartyPopper },
    { sub: "Events", title: "Event work sheets", url: "/event-sheets", icon: ClipboardList },
    { sub: "Cashier shifts", title: "My shift", url: "/cashier-shift", icon: Banknote, page: "Cashier shift" },
    { sub: "Cashier shifts", title: "All shifts", url: "/cashier-shift/all", icon: ScrollText },
    { sub: "Cashier shifts", title: "Shift setup", url: "/cashier-shift/setup", icon: SlidersHorizontal },
    { sub: "Handover and incidents", title: "Shift handover", url: "/handover", icon: NotebookPen },
    { sub: "Handover and incidents", title: "Incident book", url: "/incidents", icon: TriangleAlert },
    { sub: "Guest reviews", title: "Read reviews", url: "/guest-reviews", icon: Star, page: "Guest Reviews" },
    { sub: "Guest reviews", title: "Download reviews", url: "/guest-reviews/download", icon: Download },
    { sub: "Guest reviews", title: "Review alerts", url: "/guest-reviews/alerts", icon: BellRing },
  ] },
  { label: "Movie Room", block: "Operations", icon: Clapperboard, items: [
    { sub: "Seats and tickets", title: "Movie room seats", url: "/movie-room", icon: Clapperboard, page: "Movie room" },
    { sub: "Seats and tickets", title: "Check movie tickets", url: "/movie-tickets", icon: ScanBarcode },
    { sub: "Set-up", title: "Movie room setup", url: "/movie-setup", icon: SlidersHorizontal },
  ] },
  { label: "Housekeeping & Inspections", block: "Operations", icon: Sparkles, items: [
    { sub: "Housekeeping", title: "Rooms to clean", url: "/housekeeping", icon: Sparkles, page: "Housekeeping" },
    { sub: "Housekeeping", title: "Cleaning history", url: "/housekeeping/history", icon: History },
    { sub: "Housekeeping", title: "Laundry", url: "/housekeeping/laundry", icon: Shirt },
    { sub: "Housekeeping", title: "Lost & found", url: "/housekeeping/lost", icon: PackageSearch },
    { sub: "Housekeeping", title: "Cleaning report", url: "/housekeeping/report", icon: FileBarChart },
    { sub: "Housekeeping", title: "Housekeeping setup", url: "/housekeeping/setup", icon: SlidersHorizontal },
    { sub: "Inspections", title: "New inspection", url: "/inspections", icon: ClipboardPen, page: "Inspections" },
    { sub: "Inspections", title: "Inspection records", url: "/inspections/records", icon: ScrollText },
    { sub: "Inspections", title: "Issues to fix", url: "/inspections/issues", icon: TriangleAlert },
  ] },
  { label: "Food & Beverage", block: "Operations", icon: ChefHat, items: [
    { sub: "Service", title: "Orders & bills", url: "/bar-restaurant", icon: UtensilsCrossed, page: "Bar & Restaurant" },
    { sub: "Service", title: "Order pad", url: "/order-pad", icon: NotebookPen },
    { sub: "Service", title: "Orders from tables", url: "/table-orders", icon: QrCode },
    { sub: "Service", title: "Kitchen screen", url: "/kitchen", icon: CookingPot, page: "Kitchen" },
    { sub: "Service", title: "Table reservations", url: "/online-bookings/reservations", icon: CalendarClock },
    { sub: "Service", title: "Waste record", url: "/waste", icon: Trash2 },
    { sub: "Service", title: "Waste report", url: "/waste/report", icon: FileBarChart },
    { sub: "Menu and costing", title: "Menu", url: "/bar-restaurant/menu", icon: BookOpen },
    { sub: "Menu and costing", title: "Food & drink costing", url: "/fnb-costing", icon: PiggyBank, page: "F&B Costing" },
  ] },
  { label: "Hotel Shop", block: "Operations", icon: ShoppingBag, items: [
    { sub: "Selling", title: "Hotel Shop Sales", url: "/shop/sales", icon: Receipt },
    { sub: "Selling", title: "Till", url: "/shop", icon: ScanBarcode, page: "Hotel Shop" },
    { sub: "Selling", title: "Online orders", url: "/shop/orders", icon: ShoppingBag },
    { sub: "Shop stock and set-up", title: "Items & services", url: "/shop/products", icon: Tags },
    { sub: "Shop stock and set-up", title: "Stock & restocking", url: "/shop/stock", icon: Package },
    { sub: "Shop stock and set-up", title: "Shop setup", url: "/shop/setup", icon: SlidersHorizontal },
  ] },
  { label: "Tenants", block: "Operations", icon: Building2, items: [
    ...tenancy("Tenancies", ["", "list", "shops", "leases"]),
    ...tenancy("Rent and payments", ["invoices", "payments", "deposits", "readings", "shpms-link"]),
  ] },
  { label: "Utilities & Internet", block: "Operations", icon: Droplets, items: [
    { sub: "Water", title: "Water sales", url: "/water-sales", icon: Droplets },
    { sub: "Water", title: "Metered customers", url: "/water-sales/metered", icon: Users },
    { sub: "Water", title: "Bucket pricing", url: "/water-sales/pricing", icon: Tags },
    { sub: "Metering", title: "Meter readings", url: "/meter-readings", icon: Gauge },
    { sub: "Internet hotspot", title: "Connected devices", url: "/wifi", icon: Wifi, page: "Wi-Fi Hotspot" },
    { sub: "Internet hotspot", title: "Vouchers", url: "/wifi/vouchers", icon: Ticket },
    { sub: "Internet hotspot", title: "Table QR codes", url: "/wifi/tables", icon: QrCode },
  ] },
  { label: "Vehicles & Shuttle", block: "Operations", icon: Car, items: [
    { sub: "Trips and shuttle", title: "Trips", url: "/vehicles/trips", icon: Route },
    { sub: "Trips and shuttle", title: "Shuttle", url: "/vehicles/shuttle", icon: Bus },
    { sub: "Vehicles", title: "Vehicles", url: "/vehicles", icon: Car, page: "Vehicles" },
    { sub: "Vehicles", title: "Fuel and costs", url: "/vehicles/costs", icon: Fuel },
    { sub: "Vehicles", title: "Accidents and damage", url: "/vehicles/accidents", icon: TriangleAlert },
    { sub: "Vehicles", title: "Vehicle report", url: "/vehicles/report", icon: FileBarChart },
  ] },
  { label: "Inventory & Procurement", block: "Support services", icon: Package, items: [
    { sub: "Requests", title: "Internal requisitions", url: "/internal-requisitions", icon: ClipboardCheck, page: "Internal requisitions" },
    { sub: "Requests", title: "Picking slips", url: "/internal-requisitions/picking", icon: PackageMinus },
    { sub: "Purchasing", title: "Purchase requisitions", url: "/purchasing", icon: ShoppingCart, page: "Purchasing" },
    { sub: "Purchasing", title: "Purchase orders", url: "/purchasing/orders", icon: FileText },
    { sub: "Purchasing", title: "Goods receipts", url: "/purchasing/receipts", icon: PackageCheck },
    { sub: "Purchasing", title: "Suppliers", url: "/purchasing/suppliers", icon: Truck },
    { sub: "Stock", title: "Stock balances", url: "/inventory", icon: Package, page: "Inventory" },
    { sub: "Stock", title: "Stock items", url: "/inventory/items", icon: Tags },
    { sub: "Stock", title: "Stores", url: "/inventory/stores", icon: Warehouse },
    { sub: "Stock", title: "Stock ledger", url: "/inventory/ledger", icon: ScrollText },
    { sub: "Stock", title: "Stock take sheets", url: "/inventory/stock-take", icon: ClipboardList },
    { sub: "Stock", title: "Stock adjustment", url: "/inventory/adjustment", icon: SlidersHorizontal },
  ] },
  { label: "Finance & Accounting", block: "Support services", icon: Wallet, items: [
    { sub: "Set-up and banking", title: "Chart of Accounts", url: "/finance", icon: NotebookTabs, page: "Finance" },
    { sub: "Set-up and banking", title: "Accounting periods", url: "/finance/periods", icon: CalendarCog },
    { sub: "Set-up and banking", title: "Bank accounts", url: "/finance/banking", icon: Landmark },
    { sub: "Set-up and banking", title: "Cash forecast", url: "/cash-forecast", icon: ChartNoAxesCombined },
    { sub: "Set-up and banking", title: "Budgeting", url: "/budgeting", icon: PiggyBank },
    { sub: "Daily accounting", title: "Receipts to post", url: "/finance-daily", icon: Receipt, page: "Accounting" },
    { sub: "Daily accounting", title: "Supplier bills", url: "/finance-daily/bills", icon: FileText },
    { sub: "Daily accounting", title: "Payment vouchers", url: "/finance-daily/vouchers", icon: Banknote },
    { sub: "Daily accounting", title: "Journal entries", url: "/finance-daily/journal", icon: NotebookPen },
    { sub: "Invoices and expenses", title: "Customer invoices", url: "/documents", icon: FileText, page: "Invoices & Receipts" },
    { sub: "Invoices and expenses", title: "Receipts sent", url: "/documents/log", icon: ScrollText },
    { sub: "Invoices and expenses", title: "Expenses", url: "/expenses", icon: Wallet },
  ] },
  { label: "HR & Payroll", block: "Support services", icon: Users, items: [
    { sub: "Staff and leave", title: "Staff", url: "/staff", icon: Users },
    { sub: "Staff and leave", title: "Attendance", url: "/attendance", icon: CalendarClock },
    { sub: "Staff and leave", title: "Leave requests", url: "/leave", icon: CalendarDays, page: "Leave" },
    { sub: "Staff and leave", title: "Leave balances", url: "/leave/balances", icon: CalendarRange },
    { sub: "Staff and leave", title: "Duty roster", url: "/roster", icon: CalendarCog },
    { sub: "Staff and leave", title: "My shifts", url: "/my-shifts", icon: CalendarClock },
    { sub: "Staff and leave", title: "Temporary labour", url: "/temporary-labor-requisitions", icon: UserCog },
    { sub: "Payroll", title: "Payroll", url: "/payroll", icon: Landmark },
    { sub: "Payroll", title: "Salary advances", url: "/payroll/advances", icon: HandCoins },
  ] },
  { label: "Maintenance & Assets", block: "Support services", icon: Wrench, items: [
    { sub: "Maintenance", title: "Job cards", url: "/maintenance", icon: Wrench, page: "Maintenance" },
    { sub: "Maintenance", title: "Planned maintenance", url: "/maintenance/planned", icon: CalendarCog },
    { sub: "Maintenance", title: "Permits & expiry", url: "/expiry", icon: CalendarX2, page: "Expiry Reminders" },
    { sub: "Assets", title: "Asset register", url: "/assets", icon: Boxes, page: "Assets" },
  ] },
  { label: "Reports", block: "Reports", icon: FileBarChart, items: [
    { sub: "Department reports", title: "Summary", url: "/reports", icon: FileBarChart, page: "Reports" },
    { sub: "Department reports", title: "Accommodation report", url: "/reports/accommodation", icon: BedDouble },
    { sub: "Department reports", title: "Conference & movies report", url: "/reports/facilities", icon: PartyPopper },
    { sub: "Department reports", title: "Bar & restaurant report", url: "/reports/bar-restaurant", icon: UtensilsCrossed },
    { sub: "Department reports", title: "Personnel & payroll report", url: "/reports/staff", icon: Users },
    { sub: "Department reports", title: "Expenses report", url: "/reports/expenses", icon: Wallet },
    { sub: "Department reports", title: "Maintenance report", url: "/reports/maintenance", icon: Wrench },
    { sub: "Department reports", title: "Budgeting report", url: "/reports/budgeting", icon: PiggyBank },
    { sub: "Department reports", title: "Assets report", url: "/reports/assets", icon: Boxes },
    { sub: "Specialist reports", title: "Inspection reports", url: "/inspections/reports", icon: ClipboardPen },
    { sub: "Specialist reports", title: "Internet reports", url: "/wifi/reports", icon: FileBarChart },
    { sub: "Specialist reports", title: "Shop reports", url: "/shop/reports", icon: FileBarChart },
    { sub: "Specialist reports", title: "Financial reports", url: "/finance/reports", icon: LineChart },
  ] },
  // Each Settings screen has its own view and change permission.
  { label: "Settings", block: "System", icon: SettingsIcon, items: [
    { sub: "Hotel", title: "Company info", url: "/settings/company", icon: Landmark },
    { sub: "Hotel", title: "Hotel and email", url: "/settings/hotel", icon: Building2 },
    { sub: "Hotel", title: "Stamps and signatures", url: "/settings/stamps", icon: Signature },
    { sub: "Hotel", title: "Online booking", url: "/settings/online-booking", icon: Globe, page: "Online booking settings" },
    { sub: "Hotel", title: "Wi-Fi hotspot settings", url: "/settings/wifi", icon: Wifi },
    { sub: "Email and SMS", title: "Email service", url: "/settings/email-service", icon: Mail },
    { sub: "Email and SMS", title: "Transactional email", url: "/settings/transactional-email", icon: MailCheck },
    { sub: "Email and SMS", title: "SMS configuration", url: "/settings/sms", icon: MessageSquare },
    { sub: "Email and SMS", title: "SMS confirmations", url: "/settings/sms-confirmations", icon: MessageSquareText },
    { sub: "Email and SMS", title: "Daily report", url: "/settings/daily-report", icon: FileBarChart, page: "Daily report settings" },
    { sub: "Finance", title: "Taxes", url: "/settings/taxes", icon: Percent },
    { sub: "Finance", title: "Receipts to Finance", url: "/settings/receipt-posting", icon: Receipt },
    { sub: "Users", title: "Users and access", url: "/settings/users", icon: UserCog },
  ] },
  { label: "System Definitions", block: "System", icon: ListChecks, items: [
    { sub: "Access codes", title: "User access codes", url: "/definitions/access-codes", icon: KeyRound },
    { sub: "Access codes", title: "Permission codes", url: "/definitions/permission-codes", icon: ShieldCheck },
    { sub: "Access codes", title: "Module prefixes", url: "/definitions/prefixes", icon: Tags },
    { sub: "General", title: "All lookup lists", url: "/system-admin/definitions", icon: ClipboardList },
    { sub: "Food & Beverage", title: "Tables list", url: "/lists", icon: Table2, page: "Lists" },
    { sub: "Food & Beverage", title: "Menu items list", url: "/lists/menu-items", icon: ClipboardList },
    { sub: "Inventory & Procurement", title: "Item categories", url: "/definitions/item-categories", icon: Tags },
    { sub: "Inventory & Procurement", title: "Units of measure", url: "/definitions/units", icon: SlidersHorizontal },
    { sub: "Inventory & Procurement", title: "Store types", url: "/definitions/store-types", icon: Warehouse },
    { sub: "Inventory & Procurement", title: "Supplier categories", url: "/definitions/supplier-categories", icon: Truck },
    { sub: "Finance", title: "Cost centres", url: "/definitions/cost-centres", icon: Building2 },
    { sub: "Finance", title: "Income streams", url: "/definitions/income-streams", icon: LineChart },
    { sub: "HR", title: "Attendance statuses", url: "/definitions/attendance-statuses", icon: CalendarClock },
    { sub: "HR", title: "Shift codes", url: "/definitions/shift-codes", icon: CalendarCog },
    { sub: "HR", title: "Attendance leave types", url: "/definitions/attendance-leave-types", icon: CalendarDays },
    { sub: "HR", title: "Leave types", url: "/leave/types", icon: ListChecks },
    { sub: "Assets", title: "Asset categories", url: "/assets/categories", icon: Tags },
  ] },
  { label: "System Administration", block: "System", icon: ShieldCheck, items: [
    { sub: "Users and roles", title: "Roles", url: "/access/roles", icon: Users },
    { sub: "Users and roles", title: "Permission matrix", url: "/access/matrix", icon: Table2 },
    { sub: "Users and roles", title: "User access", url: "/access/people", icon: KeyRound },
    { sub: "Users and roles", title: "Access log", url: "/access/log", icon: History },
    { sub: "Controls", title: "Approval matrix", url: "/system-admin", icon: ShieldCheck },
    { sub: "Controls", title: "Integrity checks", url: "/integrity", icon: ListChecks },
    { sub: "Controls", title: "Integrity Suspense", url: "/integrity/suspense", icon: Scale },
    { sub: "Controls", title: "Message log", url: "/message-log", icon: MessagesSquare },
    { sub: "Set-up", title: "Rates", url: "/settings/rates", icon: Tags },
    { sub: "Set-up", title: "Automations", url: "/automations", icon: Workflow },
    { sub: "Set-up", title: "Test and Live", url: "/system-admin/environment", icon: FlaskConical },
  ] },
];

export const canOpen = (user: SafeUser | null | undefined, i: NavItem) => mayOpen(user, i.url);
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
  return items.filter((i) => { const name = `${i.title} ${FULL_NAME[i.url] ?? ""} ${i.url.startsWith("/settings/") ? "settings" : ""}`.toLowerCase(); return words.every((w) => name.includes(w)); });
}

export { LayoutDashboard, CalendarRange, Globe };
