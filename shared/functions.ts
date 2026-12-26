import type { ModuleKey } from "./schema";

/**
 * Rights to single functions inside a menu. A user holds either the whole right ("housekeeping")
 * or chosen functions of it ("housekeeping:laundry"), kept in the same users.permissions list.
 * Whoever holds only functions is refused everywhere except the addresses listed here, on the server too.
 *
 * Addresses: "*" is one part, a trailing "/**" is the address itself and everything under it.
 * `read` covers GET; `write` covers every other method.
 */
export type WriteRule = string | { path: string; onlyFields: string[] };
export type AccessFunction = { id: string; title: string; url: string; tabs?: string[]; read: string[]; write?: WriteRule[]; sheet?: string };

const FAULT = { read: ["/api/maintenance/asset-options"], write: ["/api/maintenance-issues"] };
const RENT = ["/api/tenancy-leases", "/api/shops", "/api/tenants-list"];
const ORDER_READ = ["/api/tables", "/api/menu-items", "/api/menu/dishes", "/api/pos/servers", "/api/pos/customers", "/api/pos/customers/*", "/api/pos/table-by-token/*"];
const report = (id: string, title: string, read: string[]): AccessFunction => ({ id, title, url: id === "overview" ? "/reports" : `/reports/${id}`, tabs: [id], read, sheet: id });

export const MODULE_FUNCTIONS: Partial<Record<ModuleKey, AccessFunction[]>> = {
  accommodation: [
    { id: "bookings", title: "Room bookings", url: "/accommodation", tabs: ["bookings"], read: ["/api/accommodation-bookings/**"],
      write: ["/api/accommodation-bookings/**", "/api/accommodation/uploads", { path: "/api/rooms/*", onlyFields: ["status"] }] },
    { id: "rooms", title: "Rooms & rates", url: "/accommodation/rooms", tabs: ["rooms"], read: ["/api/housekeeping"], write: ["/api/rooms/**", "/api/housekeeping/*/ready"] },
  ],
  housekeeping: [
    { id: "rooms", title: "Rooms to clean", url: "/housekeeping", tabs: ["rooms"], read: ["/api/housekeeping", ...FAULT.read], write: ["/api/housekeeping/*/ready", ...FAULT.write] },
    { id: "history", title: "Cleaning history", url: "/housekeeping/history", tabs: ["history"], read: ["/api/housekeeping/history", ...FAULT.read], write: FAULT.write },
    { id: "laundry", title: "Laundry", url: "/housekeeping/laundry", tabs: ["laundry"], read: ["/api/housekeeping/laundry", "/api/housekeeping/laundry/options", ...FAULT.read], write: ["/api/housekeeping/laundry/**", ...FAULT.write] },
    { id: "lost", title: "Lost & found", url: "/housekeeping/lost", tabs: ["lost"], read: ["/api/housekeeping/lost", ...FAULT.read], write: ["/api/housekeeping/lost/**", ...FAULT.write] },
  ],
  "bar-restaurant": [
    { id: "orders", title: "Orders & bills", url: "/bar-restaurant", tabs: ["open", "closed"], read: [...ORDER_READ, "/api/pos/**", "/api/orders/**", "/api/kitchen/tickets"],
      write: ["/api/pos/**", "/api/orders/**", "/api/order-items/**", "/api/tables/*/pay-qr", "/api/outlets/*/pay-qr"] },
    { id: "order-pad", title: "Order pad", url: "/order-pad", read: [...ORDER_READ, "/api/kitchen/tickets"], write: ["/api/pos/customers", "/api/pos/customers/*/orders", "/api/pos/customers/*/send-order"] },
    { id: "reservations", title: "Table reservations", url: "/online-bookings/reservations", tabs: ["reservations"], read: ["/api/table-reservations", "/api/tables"], write: ["/api/table-reservations/*"] },
    { id: "menu", title: "Menu", url: "/bar-restaurant/menu", tabs: ["menu"], read: ["/api/menu-items", "/api/menu/**"], write: ["/api/menu-items/**", "/api/menu/**"] },
  ],
  lists: [
    { id: "tables", title: "Tables list", url: "/lists", tabs: ["tables"], read: ["/api/tables"], write: ["/api/tables/**", "/api/outlets/*/pay-qr"] },
    { id: "menu-items", title: "Menu items list", url: "/lists/menu-items", tabs: ["menu-items"], read: ["/api/menu-items", "/api/menu/**"], write: ["/api/menu-items/**", "/api/menu/**"] },
  ],
  "guest-reviews": [
    { id: "reviews", title: "Read reviews", url: "/guest-reviews", tabs: ["reviews"], read: ["/api/guest-reviews/open"] },
    { id: "download", title: "Download reviews", url: "/guest-reviews/download", tabs: ["download"], read: ["/api/guest-reviews/export"] },
    { id: "alerts", title: "Review alerts", url: "/guest-reviews/alerts", tabs: ["alerts"], read: ["/api/guest-reviews/alerts"], write: ["/api/guest-reviews/alerts"] },
  ],
  inspections: [
    { id: "new", title: "New inspection", url: "/inspections", tabs: ["new"], read: ["/api/inspections/options"], write: ["/api/inspections/new"] },
    { id: "records", title: "Inspection records", url: "/inspections/records", tabs: ["records"], read: ["/api/inspections/records/**"], write: ["/api/inspections/records/*/remove"] },
    { id: "issues", title: "Issues to fix", url: "/inspections/issues", tabs: ["issues"], read: ["/api/inspections/issues"], write: ["/api/inspections/issues/*/fixed"] },
    { id: "reports", title: "Inspection reports", url: "/inspections/reports", tabs: ["reports"], read: ["/api/inspections/report/**"] },
  ],
  shop: [
    { id: "till", title: "Shop till", url: "/shop", tabs: ["till"], read: ["/api/shop/catalog", "/api/shop/guests", "/api/shop/sales/*", "/api/shop/till-setup"], write: ["/api/shop/sales"] },
    { id: "sales", title: "Shop sales list", url: "/shop/sales", tabs: ["sales"], read: ["/api/shop/sales/**", "/api/shop/till-setup"] },
    { id: "voids", title: "Void shop sales", url: "/shop/sales", tabs: ["sales"], read: ["/api/shop/sales/**", "/api/shop/till-setup"], write: ["/api/shop/sales/*/void"] },
    { id: "orders", title: "Shop online orders", url: "/shop/orders", tabs: ["orders"], read: ["/api/shop/orders/**", "/api/shop/files/*", "/api/shop/till-setup"], write: ["/api/shop/orders/**"] },
    { id: "products", title: "Shop products & services", url: "/shop/products", tabs: ["products"], read: ["/api/shop/catalog", "/api/shop/products/**"], write: ["/api/shop/products/**"] },
    { id: "stock", title: "Shop stock & reordering", url: "/shop/stock", tabs: ["stock"], read: ["/api/shop/stock"], write: ["/api/shop/stock/reorder"] },
    { id: "reports", title: "Shop reports", url: "/shop/reports", tabs: ["reports"], read: ["/api/shop/report/**"] },
    { id: "setup", title: "Shop setup", url: "/shop/setup", tabs: ["setup"], read: ["/api/shop/settings/**"], write: ["/api/shop/settings/**"] },
  ],
  wifi: [
    { id: "sessions", title: "Connected devices", url: "/wifi", tabs: ["sessions"], read: ["/api/wifi/sessions"], write: ["/api/wifi/sessions/*/end"] },
    { id: "vouchers", title: "Vouchers", url: "/wifi/vouchers", tabs: ["vouchers"], read: ["/api/wifi/vouchers", "/api/wifi/options"], write: ["/api/wifi/vouchers/**"] },
    { id: "tables", title: "Table QR codes", url: "/wifi/tables", tabs: ["tables"], read: ["/api/wifi/tables", "/api/wifi/options"], write: ["/api/wifi/tables/*/new-code"] },
    { id: "reports", title: "Internet reports", url: "/wifi/reports", tabs: ["reports"], read: ["/api/wifi/report/**"] },
  ],
  "internal-requisitions": [
    { id: "requisitions", title: "Internal requisitions", url: "/internal-requisitions", tabs: ["requisitions"], read: ["/api/internal-requisitions/**", "/api/picking-slips/**", "/api/purchasing/gl-accounts", "/api/inventory/items", "/api/inventory/stores", "/api/inventory/stock-balances"], write: ["/api/internal-requisitions/**", "/api/internal-requisition-lines/*/return"] },
    { id: "picking", title: "Picking slips", url: "/internal-requisitions/picking", tabs: ["picking"], read: ["/api/picking-slips/**", "/api/internal-requisitions"], write: ["/api/picking-slips/*/post"] },
    { id: "reverse", title: "Reverse picking slips", url: "/internal-requisitions/picking", tabs: ["picking"], read: ["/api/picking-slips/**", "/api/internal-requisitions"], write: ["/api/picking-slips/*/reverse"] },
  ],
  purchasing: [
    { id: "requisitions", title: "Purchase requisitions", url: "/purchasing", tabs: ["requisitions"], read: ["/api/purchasing/requisitions/**", "/api/purchasing/suppliers", "/api/purchasing/order-accounts", "/api/purchasing/gl-accounts", "/api/inventory/items", "/api/inventory/stores", "/api/inventory/stock-balances"], write: ["/api/purchasing/requisitions/**"] },
    { id: "orders", title: "Purchase orders", url: "/purchasing/orders", tabs: ["orders"], read: ["/api/purchasing/orders/**", "/api/purchasing/requisitions/**", "/api/purchasing/suppliers", "/api/purchasing/order-accounts", "/api/purchasing/gl-accounts", "/api/inventory/items", "/api/inventory/stores", "/api/inventory/stock-balances"], write: ["/api/purchasing/orders/**"] },
    { id: "receipts", title: "Goods receipts", url: "/purchasing/receipts", tabs: ["receipts"], read: ["/api/purchasing/goods-receipts/**", "/api/purchasing/returns/**", "/api/purchasing/orders/**", "/api/purchasing/suppliers", "/api/inventory/items", "/api/inventory/stores"], write: ["/api/purchasing/orders/*/receive"] },
    { id: "returns", title: "Return to supplier", url: "/purchasing/receipts", tabs: ["receipts"], read: ["/api/purchasing/goods-receipts/**", "/api/purchasing/returns/**", "/api/purchasing/orders", "/api/purchasing/suppliers", "/api/inventory/items", "/api/inventory/stores"], write: ["/api/purchasing/returns/**", "/api/purchasing/goods-receipts/*/return", "/api/purchasing/goods-receipts/*/reverse"] },
    { id: "suppliers", title: "Suppliers", url: "/purchasing/suppliers", tabs: ["suppliers"], read: ["/api/purchasing/suppliers/**"], write: ["/api/purchasing/suppliers/**"] },
  ],
  inventory: [
    { id: "balances", title: "Stock balances", url: "/inventory", tabs: ["balances"], read: ["/api/inventory/stock-balances", "/api/inventory/items", "/api/inventory/items/*/card", "/api/inventory/stores"] },
    { id: "items", title: "Stock items", url: "/inventory/items", tabs: ["items"], read: ["/api/inventory/items", "/api/inventory/items/*/card", "/api/inventory/gl-accounts", "/api/inventory/stores", "/api/inventory/stock-balances"], write: ["/api/inventory/items/**"] },
    { id: "stores", title: "Stores", url: "/inventory/stores", tabs: ["stores"], read: ["/api/inventory/stores", "/api/inventory/stores/*/card", "/api/inventory/storekeepers"], write: ["/api/inventory/stores/**"] },
    { id: "ledger", title: "Stock ledger", url: "/inventory/ledger", tabs: ["ledger"], read: ["/api/inventory/stock-ledger", "/api/inventory/items", "/api/inventory/stores"] },
    { id: "adjustment", title: "Stock adjustment", url: "/inventory/adjustment", tabs: ["adjustment"], read: ["/api/inventory/items", "/api/inventory/stores", "/api/inventory/stock-balances"], write: ["/api/inventory/stock-adjustments"] },
    { id: "stock-take", title: "Stock take sheets", url: "/inventory/stock-take", tabs: ["stock-take"], read: ["/api/inventory/stock-take/**", "/api/inventory/items", "/api/inventory/stores", "/api/inventory/stock-balances"] },
  ],
  "finance-daily": [
    { id: "receipts", title: "Receipts to post", url: "/finance-daily", tabs: ["receipts"], read: ["/api/finance/receipt-posting/pending", "/api/finance/bank-accounts", "/api/finance/accounts"], write: ["/api/finance/receipt-posting/**"] },
    { id: "bills", title: "Supplier bills", url: "/finance-daily/bills", tabs: ["bills"], read: ["/api/finance/supplier-bills/**", "/api/finance/supplier-credits/**", "/api/finance/bank-accounts"], write: ["/api/finance/supplier-bills/**", "/api/finance/supplier-credits/**"] },
    { id: "vouchers", title: "Payment vouchers", url: "/finance-daily/vouchers", tabs: ["vouchers"], read: ["/api/finance/payment-vouchers", "/api/finance/bank-accounts", "/api/finance/accounts", "/api/finance/periods"], write: ["/api/finance/payment-vouchers/**"] },
    { id: "journal", title: "Journal entries", url: "/finance-daily/journal", tabs: ["journal"], read: ["/api/finance/journal-entries/**", "/api/finance/accounts", "/api/finance/periods"], write: ["/api/finance/journal-entries/**"] },
  ],
  documents: [
    { id: "invoices", title: "Customer invoices", url: "/documents", tabs: ["invoices"], read: ["/api/customer-invoices/**", "/api/documents/*/pdf"] },
    { id: "log", title: "Receipts sent", url: "/documents/log", tabs: ["log"], read: ["/api/documents/**"], write: ["/api/documents/*/resend"] },
  ],
  finance: [
    { id: "banking", title: "Bank accounts", url: "/finance/banking", tabs: ["banking"], read: ["/api/finance/bank-accounts", "/api/finance/bank-reconciliations", "/api/finance/accounts"], write: ["/api/finance/bank-accounts/**", "/api/finance/bank-reconciliations/**"] },
    { id: "accounts", title: "Chart of accounts", url: "/finance", tabs: ["accounts"], read: ["/api/finance/accounts/**"], write: ["/api/finance/accounts/**"] },
    { id: "periods", title: "Accounting periods", url: "/finance/periods", tabs: ["periods"], read: ["/api/finance/periods"], write: ["/api/finance/periods/**"] },
    { id: "reports", title: "Financial reports", url: "/finance/reports", tabs: ["reports"], read: ["/api/finance/reports/**", "/api/finance/accounts"], write: ["/api/finance/reports/custom/**"] },
  ],
  leave: [
    { id: "requests", title: "Leave requests", url: "/leave", tabs: ["requests"], read: ["/api/leave-requests", "/api/leave-types", "/api/leave-balances", "/api/leave/staff"], write: ["/api/leave-requests/**"] },
    { id: "balances", title: "Leave balances", url: "/leave/balances", tabs: ["balances"], read: ["/api/leave-balances", "/api/leave-types", "/api/leave/staff"], write: ["/api/leave-balances"] },
    { id: "types", title: "Leave types", url: "/leave/types", tabs: ["types"], read: ["/api/leave-types"], write: ["/api/leave-types/**"] },
  ],
  tenants: [
    { id: "overview", title: "Overview", url: "/tenants", read: ["/api/tenants/overview"] },
    { id: "list", title: "Tenant list", url: "/tenants/list", read: ["/api/tenants-list"], write: ["/api/tenants-list/**", "/api/tenants/uploads"] },
    { id: "shops", title: "Shops", url: "/tenants/shops", read: ["/api/shops"], write: ["/api/shops/**"] },
    { id: "leases", title: "Leases", url: "/tenants/leases", read: [...RENT, "/api/tenants/gl-accounts"], write: ["/api/tenancy-leases/**", "/api/tenants/uploads"] },
    { id: "invoices", title: "Rent & electricity invoices", url: "/tenants/invoices", read: [...RENT, "/api/rent-invoices/**", "/api/tenants/bank-accounts"], write: ["/api/rent-invoices/**"] },
    { id: "payments", title: "Payments", url: "/tenants/payments", read: [...RENT, "/api/shpms/settings", "/api/shpms/declarations", "/api/shpms/payments", "/api/shpms/accounts"], write: ["/api/shpms/declarations/*/confirm", "/api/shpms/declarations/*/query", "/api/shpms/payments"] },
    { id: "deposits", title: "Deposits", url: "/tenants/deposits", read: ["/api/tenants/overview"] },
    { id: "readings", title: "Electricity readings", url: "/tenants/readings", read: ["/api/tenants/electricity-readings", "/api/meter-reader/settings", "/api/meter-reader/income-accounts"], write: ["/api/tenants/electricity-readings/**"] },
    { id: "shpms-link", title: "SHPMS link", url: "/tenants/shpms-link", read: ["/api/shpms/settings", "/api/shpms/accounts", "/api/shpms/events", "/api/shpms/declarations", "/api/shpms/payments"], write: ["/api/shpms/settings", "/api/shpms/generate-secret", "/api/shpms/test", "/api/shpms/pull"] },
  ],
  "water-sales": [
    { id: "history", title: "Water sales", url: "/water-sales", tabs: ["history"], read: ["/api/water-sales", "/api/water-sales/*"], write: ["/api/water-sales", "/api/water-sales/*/cancel", "/api/water-sales/*/credit-note"] },
    { id: "metered", title: "Metered customers", url: "/water-sales/metered", tabs: ["metered"], read: ["/api/water-billing/**", "/api/meter-reader/settings", "/api/meter-reader/income-accounts"], write: ["/api/water-billing/**"] },
    { id: "pricing", title: "Bucket pricing", url: "/water-sales/pricing", tabs: ["pricing"], read: ["/api/water-sales/bucket-prices", "/api/water-sales/rate"], write: ["/api/water-sales/bucket-prices/**", "/api/water-sales/rate"] },
  ],
  maintenance: [
    { id: "issues", title: "Job cards", url: "/maintenance", tabs: ["issues"], read: ["/api/maintenance-issues", "/api/maintenance/asset-options"], write: ["/api/maintenance-issues/**"] },
    { id: "planned", title: "Planned maintenance", url: "/maintenance/planned", tabs: ["planned"], read: ["/api/maintenance-plans", "/api/maintenance/asset-options"], write: ["/api/maintenance-plans/**"] },
  ],
  reports: [
    report("overview", "Summary", ["/api/accommodation-bookings", "/api/facilities", "/api/facility-bookings", "/api/orders", "/api/staff", "/api/expenses", "/api/movie-shows", "/api/movie-seat-bookings", "/api/maintenance-issues", "/api/reports/rent-income", "/api/reports/water-wifi-income", "/api/reports/shop-income"]),
    report("accommodation", "Accommodation", ["/api/accommodation-bookings"]),
    report("facilities", "Conference & movies", ["/api/facilities", "/api/facility-bookings", "/api/movie-shows", "/api/movie-seat-bookings"]),
    report("bar-restaurant", "Bar & restaurant", ["/api/orders"]),
    report("staff", "Personnel & payroll", ["/api/staff"]),
    report("expenses", "Expenses", ["/api/expenses", "/api/maintenance-issues"]),
    report("maintenance", "Maintenance", ["/api/maintenance-issues"]),
    report("budgeting", "Budgeting", ["/api/budget-lines/variance"]),
    report("assets", "Assets", ["/api/assets", "/api/asset-categories"]),
  ],
  "system-admin": [
    { id: "approval", title: "Approval matrix", url: "/system-admin", tabs: ["approval"], read: ["/api/admin/approval-matrix", "/api/admin/people", "/api/admin/definitions/**"], write: ["/api/admin/approval-matrix/**"] },
    { id: "permissions", title: "Table permissions", url: "/system-admin/permissions", tabs: ["permissions"], read: ["/api/admin/table-permissions", "/api/admin/people"], write: ["/api/admin/table-permissions"] },
    { id: "definitions", title: "Definitions", url: "/system-admin/definitions", tabs: ["definitions"], read: ["/api/admin/definitions/**"], write: ["/api/admin/definitions/**"] },
  ],
};

const ALL = Object.entries(MODULE_FUNCTIONS).flatMap(([module, fns]) => fns!.map((f) => ({ ...f, module: module as ModuleKey, right: `${module}:${f.id}` })));
const BY_RIGHT = new Map(ALL.map((f) => [f.right, f]));
export type GrantedFunction = (typeof ALL)[number];

export const isFunctionRight = (p: unknown): p is string => typeof p === "string" && BY_RIGHT.has(p);
export const functionTitle = (right: string) => BY_RIGHT.get(right)?.title;
/** The single functions a user was given (not those inside a whole right). */
export const grantedFunctions = (perms: readonly string[]): GrantedFunction[] => perms.flatMap((p) => BY_RIGHT.get(p) ?? []);
/** Whole right, or at least one function of it. */
export const holdsAny = (perms: readonly string[], module: string) => perms.includes(module) || perms.some((p) => p.startsWith(`${module}:`));
/** Whole right, or the function whose page this is: decides who is notified about that page. */
export const holdsPage = (perms: readonly string[], module: string, url?: string | null) =>
  perms.includes(module) || (!!url && grantedFunctions(perms).some((f) => f.module === module && f.url === url));

function matches(rule: string, path: string): boolean {
  const deep = rule.endsWith("/**");
  const a = (deep ? rule.slice(0, -3) : rule).split("/"), b = path.split("/");
  if (deep ? b.length < a.length : b.length !== a.length) return false;
  return a.every((x, i) => (x === "*" ? b[i] !== "" : x === b[i]));
}

/** May someone holding these functions make this request? Anything not listed is refused. */
export function functionsAllow(perms: readonly string[], req: { method: string; path: string; query?: Record<string, unknown>; body?: unknown }): boolean {
  const path = req.path.length > 1 ? req.path.replace(/\/$/, "") : req.path;
  const reading = req.method === "GET" || req.method === "HEAD";
  // The whole Reports right reads the same figures as its parts.
  const mine = [...grantedFunctions(perms), ...(reading && perms.includes("reports") ? ALL.filter((f) => f.module === "reports") : [])];
  return mine.some((f) => {
    if (reading) return f.read.some((r) => matches(r, path)) || (!!f.sheet && path === "/api/reports/export" && req.query?.sheet === f.sheet);
    return (f.write ?? []).some((w) => {
      if (typeof w === "string") return matches(w, path);
      const keys = req.body && typeof req.body === "object" ? Object.keys(req.body) : [];
      return matches(w.path, path) && req.method === "PATCH" && keys.length > 0 && keys.every((k) => w.onlyFields.includes(k));
    });
  });
}
