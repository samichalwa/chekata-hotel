import type { ModuleKey } from "@shared/schema";
import { may } from "./access-store";

/**
 * Which permission codes make up each menu. Summaries and notices ask here, so they follow the codes alone.
 * Pages: the codes of the menu's pages. Whole: a menu that is one page, held with any of its codes.
 */
const PAGES: Partial<Record<ModuleKey, Record<string, string>>> = {
  accommodation: { "/accommodation": "ACC001", "/accommodation/rooms": "ACC010" },
  housekeeping: { "/housekeeping": "HSK001", "/housekeeping/history": "HSK003", "/housekeeping/laundry": "HSK004", "/housekeeping/lost": "HSK006", "/housekeeping/report": "HSK009", "/housekeeping/setup": "HSK010" },
  "bar-restaurant": { "/bar-restaurant": "FNB001", "/order-pad": "FNB007", "/online-bookings/reservations": "FNB011", "/bar-restaurant/menu": "FNB013" },
  lists: { "/lists": "DEF009", "/lists/menu-items": "DEF011" },
  "guest-reviews": { "/guest-reviews": "REV001", "/guest-reviews/download": "REV002", "/guest-reviews/alerts": "REV003" },
  inspections: { "/inspections": "INS001", "/inspections/records": "INS003", "/inspections/issues": "INS005", "/inspections/reports": "INS007" },
  shop: { "/shop": "HSH003", "/shop/sales": "HSH001 HSH002", "/shop/orders": "HSH005", "/shop/products": "HSH009", "/shop/stock": "HSH011", "/shop/reports": "HSH015", "/shop/setup": "HSH013" },
  wifi: { "/wifi": "WIF001", "/wifi/vouchers": "WIF003", "/wifi/tables": "WIF005", "/wifi/reports": "WIF007" },
  "internal-requisitions": { "/internal-requisitions": "REQ001", "/internal-requisitions/picking": "REQ007 REQ009" },
  purchasing: { "/purchasing": "PUR001", "/purchasing/orders": "PUR005", "/purchasing/receipts": "PUR009 PUR011", "/purchasing/suppliers": "PUR013" },
  inventory: { "/inventory": "INV001", "/inventory/items": "INV002", "/inventory/stores": "INV004", "/inventory/ledger": "INV006", "/inventory/adjustment": "INV008", "/inventory/stock-take": "INV007" },
  "finance-daily": { "/finance-daily": "FIN011", "/finance-daily/bills": "FIN013", "/finance-daily/vouchers": "FIN018", "/finance-daily/journal": "FIN023" },
  documents: { "/documents": "FIN026", "/documents/log": "FIN027" },
  finance: { "/finance/banking": "FIN006", "/finance": "FIN001", "/finance/periods": "FIN004", "/finance/reports": "FIN032" },
  leave: { "/leave": "HRM006", "/leave/balances": "HRM009", "/leave/types": "DEF027" },
  tenants: { "/tenants": "TEN001", "/tenants/list": "TEN002", "/tenants/shops": "TEN004", "/tenants/leases": "TEN006", "/tenants/invoices": "TEN009", "/tenants/payments": "TEN013", "/tenants/deposits": "TEN015", "/tenants/readings": "TEN016", "/tenants/shpms-link": "TEN019" },
  "water-sales": { "/water-sales": "WAT001", "/water-sales/metered": "WAT005", "/water-sales/pricing": "WAT012" },
  maintenance: { "/maintenance": "MNT001", "/maintenance/planned": "MNT006" },
  reports: { "/reports": "RPT001", "/reports/accommodation": "RPT002", "/reports/facilities": "RPT003", "/reports/bar-restaurant": "RPT004", "/reports/staff": "RPT005", "/reports/expenses": "RPT006", "/reports/maintenance": "RPT007", "/reports/budgeting": "RPT008", "/reports/assets": "RPT009" },
  payroll: { "/payroll": "HRM014", "/payroll/advances": "HRM019" },
  settings: { "/settings/wifi": "SYS033" },
  integrity: { "/integrity": "SYS013", "/integrity/suspense": "SYS023" },
  "system-admin": { "/system-admin": "SYS011", "/system-admin/definitions": "DEF007" },
};
const WHOLE: Partial<Record<ModuleKey, string>> = {
  dashboard: "GEN001 GEN006", facilities: "EVT001", "movie-room": "EVT008", kitchen: "FNB009", "fnb-costing": "FNB015", "meter-readings": "MTR001",
  budgeting: "FIN009", expenses: "FIN029", staff: "HRM001", attendance: "HRM004", hr: "HRM011", expiry: "MNT008",
  assets: "AST001", settings: "SYS018", "message-log": "SYS015", automations: "SYS016",
};

/** Every page of the menu: needed to see its figures in a summary. */
export function holdsMenu(user: any, menu: ModuleKey): boolean {
  if (!user) return false;
  if (user.isAdmin) return true;
  if (WHOLE[menu]) return WHOLE[menu]!.split(" ").some((c) => may(user, c));
  const pages = PAGES[menu];
  return !!pages && Object.values(pages).every((codes) => codes.split(" ").every((c) => may(user, c)));
}
/** The whole menu, or this page of it: decides who is told about the page. */
export const holdsPage = (user: any, menu: ModuleKey, url?: string | null): boolean =>
  holdsMenu(user, menu) || !!url && !!PAGES[menu]?.[url]?.split(" ").some((c) => may(user, c));
