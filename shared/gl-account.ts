import type { CardRows } from "./item-card";

/** Posting accounts take entries. The other three only add up the accounts under them. */
export const GL_KINDS = [["posting", "Posting"], ["heading", "Heading"], ["begin_total", "Begin-Total"], ["end_total", "End-Total"]] as const;
export const GL_STATUSES = [["active", "Active"], ["blocked", "Blocked"], ["inactive", "Inactive"]] as const;
export const GL_CONTROLS = [["none", "Not a control account"], ["subledger", "Subledger-only"], ["reconciliation", "Reconciliation"]] as const;
export const GL_NORMALS = [["debit", "Debit"], ["credit", "Credit"]] as const;
export const GL_TAX_GROUPS = [["standard", "Standard rate (16%)"], ["reduced", "Reduced rate (8%)"], ["zero", "Zero-rated"], ["exempt", "Exempt"], ["none", "Outside VAT"]] as const;
export const GL_SUBLEDGERS = [["suppliers", "Suppliers"], ["customers", "Customers & guests"], ["tenants", "Tenants"], ["bank", "Bank & cash"], ["stock", "Stock"], ["assets", "Fixed assets"], ["payroll", "Payroll"], ["vat", "VAT"]] as const;
export const GL_DIMENSION_RULES = [["none", "Not used"], ["optional", "Optional"], ["required", "Required"]] as const;
export const GL_CATEGORIES: Record<string, readonly string[]> = {
  asset: ["Cash and bank", "Receivables", "Inventory", "Other current assets", "Fixed assets", "Accumulated depreciation", "Other non-current assets"],
  liability: ["Payables", "Taxes payable", "Payroll liabilities", "Deposits held", "Other current liabilities", "Long-term liabilities"],
  equity: ["Capital", "Retained earnings", "Reserves"],
  income: ["Rooms", "Food and beverage", "Events and facilities", "Rent", "Shop sales", "Other income"],
  expense: ["Cost of sales", "Payroll costs", "Utilities", "Repairs and maintenance", "Supplies", "Administration", "Finance costs", "Depreciation"],
};
export const glLabel = (list: readonly (readonly [string, string])[], v: string | null | undefined, none = "Not set") => list.find(([k]) => k === v)?.[1] ?? v ?? none;
export const glStatement = (type: string) => (type === "income" || type === "expense" ? "Income Statement" : "Balance Sheet");
export const glUsualNormal = (type: string) => (type === "asset" || type === "expense" ? "debit" : "credit");

export type GlRules = { code: string; name: string; type: string; active: number; blocked?: number | null; kind?: string | null; directPosting?: number | null; control?: string | null; costCentreRule?: string | null; costCentre?: string | null };
/** Why an entry can't go on this account, or null. `typed` is an entry made by hand, not one the app makes from a document. */
export function postingProblem(a: GlRules, typed: boolean): string | null {
  const name = `${a.code} ${a.name}`;
  if ((a.kind ?? "posting") !== "posting") return `${name} is a ${glLabel(GL_KINDS, a.kind)} account, which only adds up other accounts. Choose a posting account.`;
  if (a.blocked) return `${name} is blocked, so nothing can be posted to it. Unblock it on its GL account card first.`;
  if (!typed) return null;
  if (!a.active) return `${name} is inactive. Choose another account.`;
  if (a.control === "subledger") return `${name} is a Subledger-only control account. It is posted from its own documents, not by hand.`;
  if (a.directPosting === 0) return `${name} has Direct posting set to No, so it can't be used by hand.`;
  return null;
}

/** Can be chosen in a set-up screen: an open posting account. */
export const postable = (a: { active: number; blocked?: number | null; kind?: string | null }) => !!a.active && !a.blocked && (a.kind ?? "posting") === "posting";

export type GlStatus = "active" | "blocked" | "inactive";
export type GlEntry = { entryId: number; number: string; date: string; description: string; source: string; debit: number; credit: number; balance: number };
export type GlMoney = { balance: number; month: number; year: number; entries: CardRows<GlEntry>["rows"]; months: { month: string; debit: number; credit: number; net: number; balance: number }[]; needs?: undefined };
export type GlCard = {
  id: number; code: string; name: string; description: string | null; type: string; system: boolean; status: GlStatus; kind: string; category: string | null; subcategory: string | null; normal: string;
  parentId: number | null; parent: string | null; directPosting: boolean; control: string; taxGroup: string | null; taxCode: string | null; postingGroup: string | null; subledger: string | null;
  costCentreRule: string; costCentre: string | null; costCentreLabel: string | null; reconcile: boolean; audit: boolean; consolidationCode: string | null; reportingLine: string | null; incomeStreamCode: string | null;
  under: { id: number; code: string; name: string; kind: string; balance: number | null }[]; uses: { label: string; count: number }[]; changes: { at: number; by: string; what: string }[];
  money: GlMoney | { needs: string };
};

// ---------- custom reports ----------
export const REPORT_LAYOUTS = [["summary", "One row per account"], ["monthly", "Month by month"], ["entries", "Every entry"]] as const;
export const REPORT_COLUMNS = [["opening", "Opening balance"], ["debit", "Debit"], ["credit", "Credit"], ["net", "Net change"], ["closing", "Closing balance"]] as const;
export const REPORT_PERIODS = [["month", "This month"], ["last_month", "Last month"], ["quarter", "This quarter"], ["year", "This year"], ["last_year", "Last year"], ["dates", "Chosen dates"]] as const;
export const REPORT_GROUPS = [["type", "Account type"], ["category", "Category"], ["none", "No groups"]] as const;
export type ReportDef = { layout: string; types: string[]; accountIds: number[]; columns: string[]; groupBy: string; period: string; from?: string; to?: string; costCentre?: string; hideZero: boolean };
export const REPORT_BLANK: ReportDef = { layout: "summary", types: [], accountIds: [], columns: ["opening", "debit", "credit", "closing"], groupBy: "type", period: "month", hideZero: true };
export type SavedReport = { id: number; name: string; by: string; mine: boolean; def: ReportDef };
export type ReportResult = { from: string; to: string; head: string[]; /** The first numeric column. */ firstNumber: number; rows: { kind: "row" | "group" | "total"; cells: (string | number)[] }[]; total: number };
/** First and last day of a named period, from today's date in Nairobi. */
export function reportDates(period: string, today: string, from = "", to = ""): [string, string] {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), d = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10);
  if (period === "last_month") return [d(y, m - 2, 1), d(y, m - 1, 0)];
  if (period === "quarter") return [d(y, Math.floor((m - 1) / 3) * 3, 1), today];
  if (period === "year") return [d(y, 0, 1), today];
  if (period === "last_year") return [d(y - 1, 0, 1), d(y - 1, 11, 31)];
  if (period === "dates") return [from, to];
  return [d(y, m - 1, 1), today];
}
