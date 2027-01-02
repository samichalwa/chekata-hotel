import { incomeAgainstTargets } from "./budget-plans";
import {
  rooms, accommodationBookings, facilities, facilityBookings,
  movieShows, movieSeatBookings,
  menuItems, orders, orderItems, staff, expenses, settings, documents,
  users, passwordResetTokens, taxes, tables, maintenanceIssues, MODULE_KEYS,
  chartOfAccounts, accountingPeriods, journalEntries, journalEntryLines,
  bankAccounts, paymentVouchers, documentSequences,
  approvalMatrixRules, definitionLists, definitionListItems,
  stores, inventoryItems, stockLedger, suppliers,
  purchaseRequisitions, purchaseRequisitionLines, purchaseOrders, purchaseOrderLines,
  goodsReceipts, goodsReceiptLines, internalRequisitions, internalRequisitionLines, loanReturns,
  guestIdentityDocuments, shops, tenants, tenancyLeases, meterReadings,
  rentInvoices, rentInvoicePayments, recipes, recipeIngredients,
  attendanceRecords, leaveTypes, leaveRequests, leaveBalances,
  statutoryRateTables, payeBands, payrollRuns, payrollLines,
  budgetLines, assetCategories, assets, assetDepreciationSchedules,
  waterBucketPrices, waterSales,
  temporaryLaborRequisitions, temporaryLaborRequisitionLines,
} from '@shared/schema';
import { returnByProblem } from "@shared/loans";
import { LINE_TYPE, PO_NEEDS_PR, lineType, openChange, poHeld, poPlain, prChanges, typeOf } from "@shared/orders";
import type {
  Room, InsertRoom,
  AttendanceRecord, InsertAttendanceRecord,
  LeaveType, InsertLeaveType,
  LeaveRequest, InsertLeaveRequest,
  LeaveBalance, InsertLeaveBalance,
  StatutoryRateTable, InsertStatutoryRateTable,
  PayeBand, InsertPayeBand,
  PayrollRun, InsertPayrollRun,
  PayrollLine, InsertPayrollLine,
  AccommodationBooking, InsertAccommodationBooking,
  Facility, InsertFacility,
  FacilityBooking, InsertFacilityBooking,
  MovieShow, InsertMovieShow,
  MovieSeatBooking, InsertMovieSeatBooking,
  MenuItem, InsertMenuItem,
  Order, InsertOrder,
  OrderItem, InsertOrderItem,
  Staff, InsertStaff,
  Expense, InsertExpense,
  Settings, InsertSettings,
  DocumentRecord, InsertDocument,
  User, InsertUser,
  PasswordResetToken, InsertPasswordResetToken,
  Tax, InsertTax,
  TableRow, InsertTableRow,
  MaintenanceIssue, InsertMaintenanceIssue,
  ChartOfAccount, InsertChartOfAccount,
  AccountingPeriod, InsertAccountingPeriod,
  JournalEntry, InsertJournalEntry,
  JournalEntryLine, InsertJournalEntryLine,
  BankAccount, InsertBankAccount,
  PaymentVoucher, InsertPaymentVoucher,
  ApprovalMatrixRule, InsertApprovalMatrixRule,
  DefinitionList, InsertDefinitionList,
  DefinitionListItem, InsertDefinitionListItem,
  Store, InsertStore,
  InventoryItem, InsertInventoryItem,
  StockLedgerEntry, InsertStockLedger,
  Supplier,
  PurchaseRequisition, InsertPurchaseRequisition,
  PurchaseRequisitionLine, InsertPurchaseRequisitionLine,
  PurchaseOrder, InsertPurchaseOrder,
  PurchaseOrderLine, InsertPurchaseOrderLine,
  GoodsReceipt, InsertGoodsReceipt,
  GoodsReceiptLine, InsertGoodsReceiptLine,
  InternalRequisition, InsertInternalRequisition,
  InternalRequisitionLine, InsertInternalRequisitionLine,
  LoanReturn, InsertLoanReturn,
  GuestIdentityDocument, InsertGuestIdentityDocument,
  Shop, InsertShop,
  Tenant, InsertTenant,
  TenancyLease, InsertTenancyLease,
  MeterReading, InsertMeterReading,
  RentInvoice, InsertRentInvoice,
  RentInvoicePayment, InsertRentInvoicePayment,
  Recipe, InsertRecipe,
  RecipeIngredient, InsertRecipeIngredient,
  BudgetLine, InsertBudgetLine,
  AssetCategory, InsertAssetCategory,
  Asset, InsertAsset,
  AssetDepreciationSchedule, InsertAssetDepreciationSchedule,
  WaterBucketPrice, InsertWaterBucketPrice,
  WaterSale, InsertWaterSale,
  TemporaryLaborRequisition, InsertTemporaryLaborRequisition,
  TemporaryLaborRequisitionLine, InsertTemporaryLaborRequisitionLine,
} from '@shared/schema';
import { drizzle } from "drizzle-orm/postgres-js";
import { postingProblem } from "@shared/gl-account";
import { BILL_DEFAULTS, billable, supplierPayable } from "@shared/bills";
import { supplierStatus, supplierType, supplies } from "@shared/supplier-card";
import postgres from "postgres";
import { currentPerson, getCurrentEnvironment } from "./db-context";
import { forgetAccess, withAccess } from "./access-store";
import { eq, and, ne, desc, gte, lte, inArray, sql as dsql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { randomBytes, randomInt } from "node:crypto";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error(
    "DATABASE_URL environment variable is not set. Set it to your Postgres (e.g. Supabase) connection string.",
  );
}

/** Today's date in Nairobi (the server clock runs on UTC). */
const nairobiDay = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
/** A rule has a review step when a person or a position is named to review. */
const hasReview = (r: { reviewerUserId?: number | null; reviewerPosition?: string | null }) => r.reviewerUserId != null || !!r.reviewerPosition?.trim();

// `prepare: false` is required against Supabase's transaction pooler (port 6543).
// This is the real, production database — every call site in this file
// (and everywhere `storage`/`db`/`sql` is imported from) that runs outside
// of a request/job that opted into the Test environment ends up here.
export const liveSql = postgres(connectionString, { ssl: "require", prepare: false });
export const liveDb = drizzle(liveSql);

// The isolated Test database (Phase 6 — Test/Live environment split). Only
// configured when TEST_DATABASE_URL is set (production, and any local dev
// setup that opts in); local/preview sandboxes without it simply run with
// Test unavailable, which is fine since nothing there depends on it.
const testConnectionString = process.env.TEST_DATABASE_URL;
export const testSql = testConnectionString
  ? postgres(testConnectionString, { ssl: "require", prepare: false, max: 5, idle_timeout: 60 }) // the Test database allows few connections
  : null;
export const testDb = testSql ? drizzle(testSql) : null;

export function isTestDbConfigured(): boolean {
  return testSql !== null;
}

function activeSql() {
  if (getCurrentEnvironment() === "test") {
    if (!testSql) throw new Error("The Test database is not configured on this server (TEST_DATABASE_URL is not set).");
    return testSql;
  }
  return liveSql;
}

function activeDb() {
  if (getCurrentEnvironment() === "test") {
    if (!testDb) throw new Error("The Test database is not configured on this server (TEST_DATABASE_URL is not set).");
    return testDb;
  }
  return liveDb;
}

// `sql` and `db` below are environment-routing proxies, not fixed
// connections. Every one of the ~300 storage methods in this file (and the
// session-agnostic raw-SQL helpers throughout the codebase) calls `db.select(...)`,
// `sql\`...\``, etc. exactly as before — but which physical database that
// hits is now decided per-call by `getCurrentEnvironment()`, which middleware
// sets from the signed-in user's session (see server/auth.ts). This is what
// lets a single running server transparently serve both Live and Test
// traffic without duplicating a single query.
export const sql = new Proxy(function () {} as unknown as ReturnType<typeof postgres>, {
  get(_target, prop, _receiver) {
    const target = activeSql() as any;
    const value = target[prop];
    return typeof value === "function" ? value.bind(target) : value;
  },
  apply(_target, _thisArg, args) {
    return (activeSql() as any)(...args);
  },
});

export const db = new Proxy({} as ReturnType<typeof drizzle>, {
  get(_target, prop, _receiver) {
    const target = activeDb() as any;
    const value = target[prop];
    return typeof value === "function" ? value.bind(target) : value;
  },
});

// ---- Schema bootstrap (no migrations tooling in this sandbox) ----
// Takes an explicit target connection (Live or Test) rather than going
// through the environment-routing `sql` proxy above: this runs at server
// startup, before any request has established an environment context, and
// needs to deliberately bootstrap BOTH databases with the identical schema
// (see the two `bootstrapSchema(...)` calls in the schemaReady block below).
// Shadowing the module-level `sql`/`db` names with local params means the
// ~1000 lines of `sql\`...\`` calls below need no other changes.
async function bootstrapSchema(targetSql: typeof liveSql) {
  const sql = targetSql;
  await sql.unsafe(`
CREATE TABLE IF NOT EXISTS rooms (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  rate REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'available',
  notes TEXT
);
CREATE TABLE IF NOT EXISTS accommodation_bookings (
  id SERIAL PRIMARY KEY,
  room_id INTEGER NOT NULL,
  guest_name TEXT NOT NULL,
  guest_phone TEXT,
  guest_email TEXT,
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  rate REAL NOT NULL,
  total_amount REAL NOT NULL,
  amount_paid REAL NOT NULL DEFAULT 0,
  payment_method TEXT,
  payment_reference TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed',
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS facilities (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  rate_type TEXT NOT NULL DEFAULT 'hourly',
  rate REAL NOT NULL,
  capacity INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS facility_bookings (
  id SERIAL PRIMARY KEY,
  facility_id INTEGER NOT NULL,
  client_name TEXT NOT NULL,
  client_phone TEXT,
  client_email TEXT,
  event_date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  rate REAL NOT NULL,
  total_amount REAL NOT NULL,
  amount_paid REAL NOT NULL DEFAULT 0,
  payment_method TEXT,
  payment_reference TEXT,
  status TEXT NOT NULL DEFAULT 'confirmed',
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS movie_shows (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  show_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT,
  ticket_price REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS movie_seat_bookings (
  id SERIAL PRIMARY KEY,
  show_id INTEGER NOT NULL,
  seat_row TEXT NOT NULL,
  seat_number INTEGER NOT NULL,
  guest_name TEXT NOT NULL,
  guest_phone TEXT,
  guest_email TEXT,
  ticket_price REAL NOT NULL,
  amount_paid REAL NOT NULL DEFAULT 0,
  payment_method TEXT,
  payment_reference TEXT,
  status TEXT NOT NULL DEFAULT 'booked',
  booking_ref TEXT NOT NULL,
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS menu_items (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  outlet TEXT NOT NULL,
  reference TEXT,
  customer_name TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  order_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  payment_method TEXT,
  payment_reference TEXT,
  total_amount REAL NOT NULL DEFAULT 0,
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  menu_item_id INTEGER,
  item_name TEXT NOT NULL,
  price REAL NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  subtotal REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS staff (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  department TEXT NOT NULL,
  salary REAL NOT NULL,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  hire_date TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  paid_to TEXT,
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  id SERIAL PRIMARY KEY,
  hotel_name TEXT NOT NULL DEFAULT 'The Chekata',
  hotel_address TEXT,
  hotel_phone TEXT,
  hotel_email TEXT,
  email_provider TEXT NOT NULL DEFAULT '',
  email_api_key TEXT,
  email_from TEXT,
  email_from_name TEXT,
  mailgun_domain TEXT,
  invoices_enabled INTEGER NOT NULL DEFAULT 1,
  sms_provider TEXT NOT NULL DEFAULT '',
  sms_username TEXT,
  sms_api_key TEXT,
  sms_sender_id TEXT,
  sms_enabled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS documents (
  id SERIAL PRIMARY KEY,
  doc_type TEXT NOT NULL,
  category TEXT NOT NULL,
  source_id INTEGER NOT NULL,
  recipient_name TEXT,
  recipient_email TEXT,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT,
  payload_json TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  permissions TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS taxes (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  rate_percent REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  applies_accommodation INTEGER NOT NULL DEFAULT 0,
  applies_facilities INTEGER NOT NULL DEFAULT 0,
  applies_bar INTEGER NOT NULL DEFAULT 0,
  applies_restaurant INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  sess TEXT NOT NULL,
  expire BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS test_message_log (
  id SERIAL PRIMARY KEY,
  channel TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT,
  body_preview TEXT,
  attachment_filename TEXT,
  blocked INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS test_copy_runs (
  id SERIAL PRIMARY KEY,
  started_by_user_id INTEGER,
  started_by_username TEXT,
  status TEXT NOT NULL DEFAULT 'running',
  current_step TEXT,
  tables_done INTEGER NOT NULL DEFAULT 0,
  tables_total INTEGER NOT NULL DEFAULT 0,
  rows_copied INTEGER NOT NULL DEFAULT 0,
  files_copied INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at BIGINT NOT NULL,
  finished_at BIGINT
);
CREATE TABLE IF NOT EXISTS tables (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  outlet TEXT NOT NULL DEFAULT 'both',
  capacity INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS maintenance_issues (
  id SERIAL PRIMARY KEY,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  description TEXT,
  reported_by TEXT NOT NULL,
  reported_phone TEXT,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  assigned_to TEXT,
  notes TEXT,
  created_at BIGINT NOT NULL,
  resolved_at BIGINT,
  closed_at BIGINT,
  closed_by TEXT
);
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  expires_at BIGINT NOT NULL,
  used_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS chart_of_accounts (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  parent_id INTEGER,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounting_periods (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  closed_at BIGINT,
  closed_by TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS journal_entries (
  id SERIAL PRIMARY KEY,
  entry_number TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  period_id INTEGER,
  description TEXT NOT NULL,
  source_module TEXT NOT NULL DEFAULT 'finance',
  source_id INTEGER,
  status TEXT NOT NULL DEFAULT 'posted',
  created_by TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  cancelled_at BIGINT,
  cancelled_by TEXT,
  cancel_reason TEXT
);
CREATE TABLE IF NOT EXISTS journal_entry_lines (
  id SERIAL PRIMARY KEY,
  journal_entry_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  debit REAL NOT NULL DEFAULT 0,
  credit REAL NOT NULL DEFAULT 0,
  description TEXT
);
CREATE TABLE IF NOT EXISTS bank_accounts (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  bank_name TEXT,
  account_number TEXT,
  gl_account_id INTEGER NOT NULL,
  opening_balance REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS bank_reconciliations (
  id SERIAL PRIMARY KEY,
  bank_account_id INTEGER NOT NULL,
  statement_date TEXT NOT NULL,
  statement_balance REAL NOT NULL,
  gl_balance REAL NOT NULL,
  variance REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  notes TEXT,
  completed_at BIGINT,
  completed_by TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS payment_vouchers (
  id SERIAL PRIMARY KEY,
  voucher_number TEXT NOT NULL UNIQUE,
  voucher_date TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  amount REAL NOT NULL,
  payment_method TEXT NOT NULL,
  payment_reference TEXT,
  expense_account_id INTEGER NOT NULL,
  bank_account_id INTEGER NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  requested_by TEXT NOT NULL,
  reviewed_by TEXT,
  approved_by TEXT,
  journal_entry_id INTEGER,
  cancel_reason TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS document_sequences (
  sequence_key TEXT PRIMARY KEY,
  prefix TEXT NOT NULL,
  next_number INTEGER NOT NULL DEFAULT 1,
  pad_length INTEGER NOT NULL DEFAULT 6
);
CREATE TABLE IF NOT EXISTS approval_matrix_rules (
  id SERIAL PRIMARY KEY,
  document_type TEXT NOT NULL,
  name TEXT NOT NULL,
  min_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  max_amount DOUBLE PRECISION,
  reviewer_user_id INTEGER,
  approver_user_id INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS permission_table_rules (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  table_key TEXT NOT NULL,
  can_write INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS definition_lists (
  id SERIAL PRIMARY KEY,
  list_key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT,
  is_system INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS definition_list_items (
  id SERIAL PRIMARY KEY,
  list_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS stores (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  location TEXT,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS inventory_items (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT,
  unit_of_measure TEXT NOT NULL,
  reorder_level REAL NOT NULL DEFAULT 0,
  last_unit_cost REAL NOT NULL DEFAULT 0,
  gl_asset_account_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS stock_ledger (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL,
  store_id INTEGER NOT NULL,
  transaction_type TEXT NOT NULL,
  quantity REAL NOT NULL,
  direction TEXT NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0,
  reference_type TEXT,
  reference_id INTEGER,
  balance_after REAL NOT NULL,
  notes TEXT,
  created_by TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS suppliers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  payment_terms TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS purchase_requisitions (
  id SERIAL PRIMARY KEY,
  pr_number TEXT NOT NULL UNIQUE,
  requested_by TEXT NOT NULL,
  department TEXT,
  purpose TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'stock',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at BIGINT NOT NULL,
  approved_by TEXT,
  approved_at BIGINT,
  rejected_reason TEXT,
  cancel_reason TEXT
);
CREATE TABLE IF NOT EXISTS purchase_requisition_lines (
  id SERIAL PRIMARY KEY,
  requisition_id INTEGER NOT NULL,
  item_id INTEGER,
  description TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_of_measure TEXT,
  estimated_unit_cost REAL NOT NULL DEFAULT 0,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id SERIAL PRIMARY KEY,
  po_number TEXT NOT NULL UNIQUE,
  requisition_id INTEGER,
  supplier_id INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'stock',
  status TEXT NOT NULL DEFAULT 'draft',
  payable_account_id INTEGER NOT NULL,
  expense_account_id INTEGER,
  total_amount REAL NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  approved_by TEXT,
  approved_at BIGINT,
  rejected_reason TEXT,
  cancel_reason TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id SERIAL PRIMARY KEY,
  po_id INTEGER NOT NULL,
  item_id INTEGER,
  description TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_of_measure TEXT,
  unit_cost REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL DEFAULT 0,
  quantity_received REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS goods_receipts (
  id SERIAL PRIMARY KEY,
  grn_number TEXT NOT NULL UNIQUE,
  po_id INTEGER NOT NULL,
  store_id INTEGER NOT NULL,
  received_by TEXT NOT NULL,
  received_at BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed',
  notes TEXT
);
CREATE TABLE IF NOT EXISTS goods_receipt_lines (
  id SERIAL PRIMARY KEY,
  grn_id INTEGER NOT NULL,
  po_line_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  quantity_received REAL NOT NULL,
  unit_cost REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS internal_requisitions (
  id SERIAL PRIMARY KEY,
  ir_number TEXT NOT NULL UNIQUE,
  requested_by TEXT NOT NULL,
  department TEXT,
  store_id INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'permanent',
  expense_account_id INTEGER,
  status TEXT NOT NULL DEFAULT 'draft',
  purpose TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  approved_by TEXT,
  approved_at BIGINT,
  rejected_reason TEXT,
  cancel_reason TEXT
);
CREATE TABLE IF NOT EXISTS internal_requisition_lines (
  id SERIAL PRIMARY KEY,
  requisition_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  quantity_requested REAL NOT NULL,
  quantity_issued REAL NOT NULL DEFAULT 0,
  quantity_returned REAL NOT NULL DEFAULT 0,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS loan_returns (
  id SERIAL PRIMARY KEY,
  requisition_line_id INTEGER NOT NULL,
  quantity_returned REAL NOT NULL,
  returned_at BIGINT NOT NULL,
  returned_by TEXT NOT NULL,
  condition TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS temporary_labor_requisitions (
  id SERIAL PRIMARY KEY,
  tlr_number TEXT NOT NULL UNIQUE,
  requested_by TEXT NOT NULL,
  purpose TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at BIGINT NOT NULL,
  approval_rule_id INTEGER,
  reviewed_by TEXT,
  reviewed_at BIGINT,
  approved_by TEXT,
  approved_at BIGINT,
  rejected_reason TEXT,
  cancel_reason TEXT
);
CREATE TABLE IF NOT EXISTS temporary_labor_requisition_lines (
  id SERIAL PRIMARY KEY,
  requisition_id INTEGER NOT NULL,
  role TEXT NOT NULL,
  headcount INTEGER NOT NULL,
  duration_value REAL NOT NULL,
  duration_unit TEXT NOT NULL DEFAULT 'days',
  date_needed TEXT,
  notes TEXT
);
CREATE TABLE IF NOT EXISTS guest_identity_documents (
  id SERIAL PRIMARY KEY,
  booking_id INTEGER NOT NULL,
  guest_number INTEGER NOT NULL DEFAULT 1,
  guest_name TEXT NOT NULL,
  id_type TEXT NOT NULL DEFAULT 'national_id',
  front_image_url TEXT NOT NULL,
  back_image_url TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS shops (
  id SERIAL PRIMARY KEY,
  shop_number TEXT NOT NULL UNIQUE,
  description TEXT,
  location TEXT,
  size_sqm REAL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS tenants (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  id_number TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS tenancy_leases (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL,
  tenant_id INTEGER NOT NULL,
  monthly_rent REAL NOT NULL,
  electricity_rate_per_unit REAL NOT NULL DEFAULT 0,
  lease_start TEXT NOT NULL,
  lease_end TEXT,
  due_day_of_month INTEGER NOT NULL DEFAULT 5,
  reminder_days_before INTEGER NOT NULL DEFAULT 3,
  document_url TEXT,
  receivable_account_id INTEGER,
  income_account_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS meter_readings (
  id SERIAL PRIMARY KEY,
  lease_id INTEGER NOT NULL,
  period_month TEXT NOT NULL,
  start_reading REAL NOT NULL,
  end_reading REAL NOT NULL,
  consumption REAL NOT NULL,
  amount REAL NOT NULL,
  reading_date TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS rent_invoices (
  id SERIAL PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  lease_id INTEGER NOT NULL,
  period_month TEXT NOT NULL,
  rent_amount REAL NOT NULL,
  electricity_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL,
  amount_paid REAL NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid',
  reminder_sent_at BIGINT,
  journal_entry_id INTEGER,
  cancel_reason TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS rent_invoice_payments (
  id SERIAL PRIMARY KEY,
  invoice_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  payment_method TEXT,
  payment_reference TEXT,
  journal_entry_id INTEGER,
  paid_at BIGINT NOT NULL,
  recorded_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS recipes (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  menu_item_id INTEGER,
  servings_per_batch REAL NOT NULL DEFAULT 1,
  labor_cost_percent REAL NOT NULL DEFAULT 0,
  target_margin_percent REAL NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS recipe_ingredients (
  id SERIAL PRIMARY KEY,
  recipe_id INTEGER NOT NULL,
  inventory_item_id INTEGER NOT NULL,
  quantity_per_serving REAL NOT NULL,
  unit TEXT
);
CREATE TABLE IF NOT EXISTS attendance_records (
  id SERIAL PRIMARY KEY,
  staff_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present',
  time_in TEXT,
  time_out TEXT,
  hours_worked REAL NOT NULL DEFAULT 0,
  notes TEXT,
  recorded_by TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  UNIQUE(staff_id, date)
);
CREATE TABLE IF NOT EXISTS leave_types (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  entitlement_days_per_year REAL NOT NULL DEFAULT 0,
  accrual_method TEXT NOT NULL DEFAULT 'annual',
  is_paid INTEGER NOT NULL DEFAULT 1,
  gender_restriction TEXT,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS leave_requests (
  id SERIAL PRIMARY KEY,
  staff_id INTEGER NOT NULL,
  leave_type_id INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days REAL NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  approved_by TEXT,
  approved_at BIGINT,
  cancel_reason TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS leave_balances (
  id SERIAL PRIMARY KEY,
  staff_id INTEGER NOT NULL,
  leave_type_id INTEGER NOT NULL,
  year INTEGER NOT NULL,
  entitlement REAL NOT NULL DEFAULT 0,
  taken REAL NOT NULL DEFAULT 0,
  UNIQUE(staff_id, leave_type_id, year)
);
CREATE TABLE IF NOT EXISTS statutory_rate_tables (
  id SERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  rate_percent REAL NOT NULL DEFAULT 0,
  lower_limit REAL,
  upper_limit REAL,
  min_amount REAL,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS paye_bands (
  id SERIAL PRIMARY KEY,
  band_from REAL NOT NULL,
  band_to REAL,
  rate_percent REAL NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payroll_runs (
  id SERIAL PRIMARY KEY,
  run_number TEXT NOT NULL UNIQUE,
  period_month TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  total_gross REAL NOT NULL DEFAULT 0,
  total_deductions REAL NOT NULL DEFAULT 0,
  total_net REAL NOT NULL DEFAULT 0,
  total_employer_cost REAL NOT NULL DEFAULT 0,
  journal_entry_id INTEGER,
  approved_by TEXT,
  approved_at BIGINT,
  cancel_reason TEXT,
  created_by TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS payroll_lines (
  id SERIAL PRIMARY KEY,
  payroll_run_id INTEGER NOT NULL,
  staff_id INTEGER NOT NULL,
  employment_type TEXT NOT NULL,
  days_or_hours REAL NOT NULL DEFAULT 0,
  gross_pay REAL NOT NULL DEFAULT 0,
  paye_amount REAL NOT NULL DEFAULT 0,
  nssf_employee_amount REAL NOT NULL DEFAULT 0,
  nssf_employer_amount REAL NOT NULL DEFAULT 0,
  shif_amount REAL NOT NULL DEFAULT 0,
  housing_levy_employee_amount REAL NOT NULL DEFAULT 0,
  housing_levy_employer_amount REAL NOT NULL DEFAULT 0,
  total_deductions REAL NOT NULL DEFAULT 0,
  net_pay REAL NOT NULL DEFAULT 0,
  bank_name TEXT,
  bank_account_number TEXT,
  payslip_email_status TEXT,
  payslip_email_error TEXT
);
`);

  // ---- Phase 5: Budgeting + Assets (fresh-install bootstrap) ----
  await sql.unsafe(`
CREATE TABLE IF NOT EXISTS budget_lines (
  id SERIAL PRIMARY KEY,
  month TEXT NOT NULL,
  income_stream_code TEXT NOT NULL,
  budgeted_amount REAL NOT NULL DEFAULT 0,
  notes TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  UNIQUE(month, income_stream_code)
);
CREATE TABLE IF NOT EXISTS asset_categories (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  default_useful_life_months INTEGER NOT NULL DEFAULT 60,
  default_depreciation_method TEXT NOT NULL DEFAULT 'straight_line',
  depreciation_expense_account_id INTEGER,
  accumulated_depreciation_account_id INTEGER,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS assets (
  id SERIAL PRIMARY KEY,
  asset_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id INTEGER NOT NULL,
  description TEXT,
  serial_number TEXT,
  location TEXT,
  supplier TEXT,
  acquisition_date TEXT NOT NULL,
  acquisition_cost REAL NOT NULL DEFAULT 0,
  salvage_value REAL NOT NULL DEFAULT 0,
  useful_life_months INTEGER NOT NULL DEFAULT 60,
  depreciation_method TEXT NOT NULL DEFAULT 'straight_line',
  status TEXT NOT NULL DEFAULT 'active',
  photo_url TEXT,
  notes TEXT,
  disposed_at BIGINT,
  disposal_value REAL,
  disposal_notes TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS asset_depreciation_schedules (
  id SERIAL PRIMARY KEY,
  asset_id INTEGER NOT NULL,
  period_month TEXT NOT NULL,
  depreciation_amount REAL NOT NULL DEFAULT 0,
  accumulated_depreciation REAL NOT NULL DEFAULT 0,
  net_book_value REAL NOT NULL DEFAULT 0,
  journal_entry_id INTEGER,
  created_at BIGINT NOT NULL,
  UNIQUE(asset_id, period_month)
);
`);
  await ensureColumn("chart_of_accounts", "income_stream_code", "TEXT");
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS gl_account_changes (id SERIAL PRIMARY KEY, account_id INTEGER NOT NULL, at BIGINT NOT NULL, by_name TEXT NOT NULL, what TEXT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS finance_reports (id SERIAL PRIMARY KEY, name TEXT NOT NULL, def TEXT NOT NULL, user_id INTEGER NOT NULL, by_name TEXT NOT NULL, at BIGINT NOT NULL)`);
  await ensureColumn("journal_entry_lines", "cost_centre", "TEXT");
  const [glOld] = await sql`SELECT 1 FROM information_schema.columns WHERE table_name = 'chart_of_accounts' AND column_name = 'category' LIMIT 1`;
  for (const [c, t] of [["kind", "TEXT NOT NULL DEFAULT 'posting'"], ["category", "TEXT"], ["subcategory", "TEXT"], ["normal_balance", "TEXT"], ["blocked", "INTEGER NOT NULL DEFAULT 0"], ["direct_posting", "INTEGER NOT NULL DEFAULT 1"], ["control", "TEXT NOT NULL DEFAULT 'none'"], ["subledger", "TEXT"], ["posting_group", "TEXT"],
    ["tax_group", "TEXT"], ["tax_code", "TEXT"], ["cost_centre_rule", "TEXT NOT NULL DEFAULT 'none'"], ["cost_centre", "TEXT"], ["reconcile", "INTEGER NOT NULL DEFAULT 0"], ["audit", "INTEGER NOT NULL DEFAULT 0"], ["consolidation_code", "TEXT"], ["reporting_line", "TEXT"]]) await ensureColumn("chart_of_accounts", c, t);
  await ensureColumn("maintenance_issues", "asset_id", "INTEGER");
  // Credit notes (Phase 7): amounts already credited against each booking/order's invoice,
  // and the invoice/reason a credit_note document references.
  await ensureColumn("accommodation_bookings", "credited_amount", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("facility_bookings", "credited_amount", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("movie_seat_bookings", "credited_amount", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("orders", "credited_amount", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("documents", "related_document_id", "INTEGER");
  await ensureColumn("documents", "reason", "TEXT");
  // Older installs created document_sequences (via a pre-PRIMARY-KEY schema revision) without a
  // unique constraint on sequence_key, so the ON CONFLICT (sequence_key) upserts below throw
  // 42P10 "no unique or exclusion constraint matching" until we backfill the constraint here.
  await ensureUniqueConstraint("document_sequences", "sequence_key", "document_sequences_sequence_key_key");
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('credit_note', 'CN', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('journal_entry', 'JE', 1, 6), ('payment_voucher', 'PV', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;

  // ---- Idempotent column additions for installs upgraded from an earlier version ----
  async function ensureColumn(table: string, column: string, ddl: string) {
    try {
      await sql.unsafe(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
    } catch (e: any) {
      if (!/already exists/i.test(String(e?.message))) throw e;
    }
  }
  // Idempotent column type widening — safe to re-run every startup (a no-op once the column is already the target type).
  async function ensureColumnType(table: string, column: string, targetType: string) {
    await sql.unsafe(`ALTER TABLE ${table} ALTER COLUMN ${column} TYPE ${targetType}`);
  }
  // Idempotent single-column UNIQUE constraint backfill for tables whose original
  // CREATE TABLE IF NOT EXISTS predates a PRIMARY KEY/UNIQUE on `column` (so it never
  // applied on already-provisioned databases). Deduplicates any pre-existing duplicate
  // rows first (keeping the lowest ctid) so the ADD CONSTRAINT itself cannot fail on dirty data.
  async function ensureUniqueConstraint(table: string, column: string, constraintName: string) {
    const [{ exists: hasConstraint }] = await sql`
      SELECT EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class rel ON rel.oid = con.conrelid
        WHERE rel.relname = ${table} AND con.contype IN ('p', 'u')
          AND con.conkey = (
            SELECT array_agg(attnum ORDER BY attnum) FROM pg_attribute
            WHERE attrelid = rel.oid AND attname = ${column}
          )
      ) AS exists
    `;
    if (hasConstraint) return;
    await sql.unsafe(`
      DELETE FROM ${table} a USING ${table} b
      WHERE a.${column} = b.${column} AND a.ctid < b.ctid
    `);
    try {
      await sql.unsafe(`ALTER TABLE ${table} ADD CONSTRAINT ${constraintName} UNIQUE (${column})`);
    } catch (e: any) {
      if (!/already exists/i.test(String(e?.message))) throw e;
    }
  }
  // approval_matrix_rules.min_amount/max_amount were briefly created as REAL (float32, ~8.3M safe range) —
  // widen to DOUBLE PRECISION so large capex/procurement approval bands don't get clipped or lose precision.
  await ensureColumnType("approval_matrix_rules", "min_amount", "DOUBLE PRECISION");
  await ensureColumnType("approval_matrix_rules", "max_amount", "DOUBLE PRECISION");
  await ensureColumn("accommodation_bookings", "guest_email", "TEXT");
  await ensureColumn("facility_bookings", "client_email", "TEXT");
  await ensureColumn("orders", "customer_name", "TEXT");
  await ensureColumn("orders", "customer_email", "TEXT");
  await ensureColumn("orders", "customer_phone", "TEXT");
  await ensureColumn("users", "can_edit_movie_bookings", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_manage_tables_list", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_manage_menu_items_list", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_close_maintenance_issues", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_adjust_inventory", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_confirm_booking_without_payment", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_check_in_without_id", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_edit_budget", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("users", "can_approve_budget", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("budget_lines", "version_id", "INTEGER"); // set when the amount comes from an approved budget
  await (await import("./budget-plans")).createBudgetPlanTables(sql);
  await (await import("./stamp")).createStampTable(sql);
  await (await import("./signatures")).createSignatureTables(sql);
  await ensureColumn("users", "store_access", "TEXT");
  await ensureColumn("users", "favorites", "TEXT");
  for (const [c, t] of [["min_level", "REAL"], ["max_level", "REAL"], ["barcode", "TEXT"], ["selling_price", "REAL"], ["gl_expense_account_id", "INTEGER"], ["gl_cogs_account_id", "INTEGER"], ["internal_use", "INTEGER NOT NULL DEFAULT 0"], ["loanable", "INTEGER NOT NULL DEFAULT 0"]]) await ensureColumn("inventory_items", c, t);
  await ensureColumn("internal_requisitions", "return_by", "TEXT");
  await ensureColumn("stores", "storekeeper_user_id", "INTEGER");
  await ensureColumn("purchase_requisitions", "changes", "TEXT");
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS picking_slips (id SERIAL PRIMARY KEY, slip_number TEXT NOT NULL UNIQUE, requisition_id INTEGER NOT NULL, store_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'waiting', created_at BIGINT NOT NULL,
    posted_by TEXT, posted_at BIGINT, journal_entry_id INTEGER, reversed_by TEXT, reversed_at BIGINT, reverse_reason TEXT, reversal_journal_entry_id INTEGER)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS picking_slips_one_open ON picking_slips (requisition_id) WHERE status IN ('waiting', 'posted')`);
  await ensureColumn("purchase_order_lines", "account_id", "INTEGER");
  // Stock or direct expense is set on each line. Lines made before that take the type their document had.
  await ensureColumn("purchase_requisition_lines", "account_id", "INTEGER");
  for (const [t, h, k] of [["purchase_requisition_lines", "purchase_requisitions", "requisition_id"], ["purchase_order_lines", "purchase_orders", "po_id"]]) {
    await ensureColumn(t, "type", "TEXT");
    await sql.unsafe(`UPDATE ${t} l SET type = CASE WHEN h.type = 'direct' THEN 'direct' ELSE 'stock' END FROM ${h} h WHERE h.id = l.${k} AND l.type IS NULL`);
  }
  await sql.unsafe(`ALTER TABLE goods_receipts ALTER COLUMN store_id DROP NOT NULL`);
  await sql.unsafe(`ALTER TABLE goods_receipt_lines ALTER COLUMN item_id DROP NOT NULL`);
  // Direct orders used to be received whole, with no goods receipt.
  await sql.unsafe(`UPDATE purchase_order_lines l SET quantity_received = l.quantity FROM purchase_orders p WHERE p.id = l.po_id AND p.type = 'direct' AND p.status = 'received' AND l.quantity_received = 0 AND NOT EXISTS (SELECT 1 FROM goods_receipts g WHERE g.po_id = p.id)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS loan_date_changes (id SERIAL PRIMARY KEY, requisition_id INTEGER NOT NULL, old_date TEXT, new_date TEXT NOT NULL, reason TEXT, changed_by TEXT NOT NULL, changed_at BIGINT NOT NULL)`);
  // Supplier bills (bills.ts, vouchers.ts)
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_bills (id SERIAL PRIMARY KEY, bill_number TEXT NOT NULL UNIQUE, supplier_id INTEGER NOT NULL, po_id INTEGER, invoice_number TEXT NOT NULL, invoice_key TEXT NOT NULL, invoice_date TEXT NOT NULL, due_date TEXT NOT NULL, payable_account_id INTEGER NOT NULL,
    includes_vat INTEGER NOT NULL DEFAULT 1, vat DOUBLE PRECISION NOT NULL DEFAULT 0, claim_vat INTEGER NOT NULL DEFAULT 0, total DOUBLE PRECISION NOT NULL, status TEXT NOT NULL, reasons TEXT, match_notes TEXT, approval_rule_id INTEGER, requested_by TEXT NOT NULL, created_at BIGINT NOT NULL,
    reviewed_by TEXT, reviewed_at BIGINT, approved_by TEXT, approved_at BIGINT, rejected_reason TEXT, cancel_reason TEXT, journal_entry_id INTEGER, notes TEXT, file_name TEXT, file_ext TEXT, file_stored TEXT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_bill_lines (id SERIAL PRIMARY KEY, bill_id INTEGER NOT NULL, po_line_id INTEGER, account_id INTEGER, description TEXT NOT NULL, quantity DOUBLE PRECISION NOT NULL, unit_price DOUBLE PRECISION NOT NULL, vatable INTEGER NOT NULL DEFAULT 1, cleared_value DOUBLE PRECISION NOT NULL DEFAULT 0)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_bill_payments (id SERIAL PRIMARY KEY, voucher_id INTEGER NOT NULL, bill_id INTEGER NOT NULL, amount DOUBLE PRECISION NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS bill_settings (id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_by TEXT, updated_at BIGINT)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_supplier_bills_invoice ON supplier_bills (supplier_id, invoice_key) WHERE status NOT IN ('rejected', 'cancelled')`);
  // Returns to suppliers (returns.ts) and their credit notes (credits.ts)
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_returns (id SERIAL PRIMARY KEY, return_number TEXT NOT NULL UNIQUE, grn_id INTEGER NOT NULL, po_id INTEGER NOT NULL, supplier_id INTEGER NOT NULL, store_id INTEGER NOT NULL, replace INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL, status TEXT NOT NULL,
    created_by TEXT NOT NULL, created_at BIGINT NOT NULL, journal_entry_id INTEGER, cancelled_by TEXT, cancelled_at BIGINT, cancel_reason TEXT, reversal_journal_id INTEGER)`);
  // value: what we owed for these goods. billed: they were on an approved bill. replaced: come in since. short: never will be.
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_return_lines (id SERIAL PRIMARY KEY, return_id INTEGER NOT NULL, grn_line_id INTEGER NOT NULL, po_line_id INTEGER NOT NULL, item_id INTEGER NOT NULL, quantity DOUBLE PRECISION NOT NULL, billed INTEGER NOT NULL DEFAULT 0, unit_cost DOUBLE PRECISION NOT NULL, value DOUBLE PRECISION NOT NULL, replaced DOUBLE PRECISION NOT NULL DEFAULT 0, short DOUBLE PRECISION NOT NULL DEFAULT 0)`);
  await sql.unsafe(`ALTER TABLE supplier_returns ALTER COLUMN store_id DROP NOT NULL`); // direct expense lines have no store or item
  await sql.unsafe(`ALTER TABLE supplier_return_lines ALTER COLUMN item_id DROP NOT NULL`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_credits (id SERIAL PRIMARY KEY, credit_number TEXT NOT NULL UNIQUE, supplier_id INTEGER NOT NULL, po_id INTEGER NOT NULL, return_id INTEGER, bill_id INTEGER, payable_account_id INTEGER NOT NULL, expected DOUBLE PRECISION NOT NULL, amount DOUBLE PRECISION NOT NULL, status TEXT NOT NULL,
    note_number TEXT, note_date TEXT, reason TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, recorded_by TEXT, recorded_at BIGINT, journal_entry_id INTEGER, reversal_journal_id INTEGER)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_credit_lines (id SERIAL PRIMARY KEY, credit_id INTEGER NOT NULL, return_line_id INTEGER, po_line_id INTEGER NOT NULL, quantity DOUBLE PRECISION NOT NULL, cleared_value DOUBLE PRECISION NOT NULL DEFAULT 0, amount DOUBLE PRECISION NOT NULL, vat DOUBLE PRECISION NOT NULL DEFAULT 0)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_credit_uses (id SERIAL PRIMARY KEY, credit_id INTEGER NOT NULL, kind TEXT NOT NULL, bill_id INTEGER, bank_account_id INTEGER, amount DOUBLE PRECISION NOT NULL, use_date TEXT NOT NULL, reference TEXT, journal_entry_id INTEGER, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, cancelled_by TEXT, cancelled_at BIGINT)`);
  for (const [t, c] of [["purchase_order_lines", "po_id"], ["goods_receipt_lines", "grn_id"], ["goods_receipt_lines", "po_line_id"], ["goods_receipts", "po_id"], ["supplier_returns", "grn_id"], ["supplier_returns", "po_id"], ["supplier_return_lines", "return_id"], ["supplier_return_lines", "po_line_id"], ["supplier_return_lines", "grn_line_id"], ["supplier_credits", "supplier_id"], ["supplier_credit_lines", "credit_id"], ["supplier_credit_lines", "po_line_id"], ["supplier_credit_uses", "credit_id"], ["supplier_credit_uses", "bill_id"]]) await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_${t}_${c} ON ${t} (${c})`);
  for (const [c, t] of [["reversed_by", "TEXT"], ["reversed_at", "BIGINT"], ["reverse_reason", "TEXT"], ["reversal_journal_id", "INTEGER"]]) await ensureColumn("goods_receipts", c, t);
  await ensureColumn("goods_receipt_lines", "replaces", "INTEGER"); // the return line these goods replaced
  for (const [t, c] of [["supplier_bills", "po_id"], ["supplier_bill_lines", "bill_id"], ["supplier_bill_lines", "po_line_id"], ["supplier_bill_payments", "bill_id"]]) await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_${t}_${c} ON ${t} (${c})`);
  // Supplier card (supplier-card.ts)
  for (const [c, t] of [["code", "TEXT"], ["supplier_type", "TEXT NOT NULL DEFAULT 'both'"], ["category", "TEXT"], ["status", "TEXT"], ["registration_number", "TEXT"], ["address", "TEXT"], ["kra_pin", "TEXT"], ["bank_name", "TEXT"], ["bank_branch", "TEXT"], ["bank_account_name", "TEXT"], ["bank_account_number", "TEXT"],
    ["expense_account_id", "INTEGER"], ["payable_account_id", "INTEGER"], ["lead_days", "INTEGER"]]) await ensureColumn("suppliers", c, t);
  await ensureColumn("purchase_orders", "expected_date", "TEXT");
  await ensureColumn("purchase_orders", "date_changes", "TEXT");
  await sql`UPDATE suppliers SET code = 'SUP-' || LPAD(id::text, GREATEST(3, LENGTH(id::text)), '0') WHERE code IS NULL`;
  await sql`UPDATE suppliers SET status = CASE WHEN active = 1 THEN 'active' ELSE 'inactive' END WHERE status IS NULL`;
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_suppliers_code ON suppliers (UPPER(code))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_items (id SERIAL PRIMARY KEY, supplier_id INTEGER NOT NULL, item_id INTEGER NOT NULL, sku TEXT, UNIQUE (supplier_id, item_id))`);
  for (const c of ["code", "type", "cost_centre"]) await ensureColumn("stores", c, "TEXT");
  await ensureColumn("definition_list_items", "description", "TEXT");
  for (const c of ["expense_account_id", "payable_account_id"]) await ensureColumn("definition_list_items", c, "INTEGER");
  await sql`UPDATE stores SET code = 'ST-' || LPAD(id::text, 3, '0') WHERE code IS NULL`;
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_stores_code ON stores (UPPER(code))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS inventory_item_codes (id SERIAL PRIMARY KEY, item_id INTEGER NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS inventory_item_locations (id SERIAL PRIMARY KEY, item_id INTEGER NOT NULL, store_id INTEGER NOT NULL, shelf TEXT, bin TEXT, UNIQUE (item_id, store_id))`);
  await ensureColumn("users", "can_access_live", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("users", "can_access_test", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("settings", "sms_provider", "TEXT NOT NULL DEFAULT ''");
  await ensureColumn("settings", "sms_username", "TEXT");
  await ensureColumn("settings", "sms_api_key", "TEXT");
  await ensureColumn("settings", "sms_sender_id", "TEXT");
  await ensureColumn("settings", "sms_enabled", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("accommodation_bookings", "payment_method", "TEXT");
  await ensureColumn("accommodation_bookings", "payment_reference", "TEXT");
  await ensureColumn("facility_bookings", "payment_method", "TEXT");
  await ensureColumn("facility_bookings", "payment_reference", "TEXT");
  await ensureColumn("movie_seat_bookings", "payment_method", "TEXT");
  await ensureColumn("movie_seat_bookings", "payment_reference", "TEXT");
  await ensureColumn("orders", "payment_reference", "TEXT");
  await ensureColumn("documents", "public_token", "TEXT");
  await ensureColumn("maintenance_issues", "public_token", "TEXT");
  await ensureColumn("accommodation_bookings", "number_of_guests", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("taxes", "applies_tenancy", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("taxes", "applies_water", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("taxes", "applies_shop", "INTEGER NOT NULL DEFAULT 0");

  // ---- Phase 4: additive staff (Employee Register) columns ----
  await ensureColumn("staff", "photo_url", "TEXT");
  await ensureColumn("staff", "employment_type", "TEXT NOT NULL DEFAULT 'permanent'");
  await ensureColumn("staff", "day_rate", "REAL");
  await ensureColumn("staff", "hour_rate", "REAL");
  await ensureColumn("staff", "national_id", "TEXT");
  await ensureColumn("staff", "next_of_kin_name", "TEXT");
  await ensureColumn("staff", "next_of_kin_phone", "TEXT");
  await ensureColumn("staff", "bank_name", "TEXT");
  await ensureColumn("staff", "bank_account_number", "TEXT");
  await ensureColumn("staff", "bank_branch", "TEXT");
  await ensureColumn("staff", "email", "TEXT");
  // PAYE personal relief lives on settings (a single configurable figure), not a table —
  // editable in the Payroll → Statutory Rates screen without a code change.
  await ensureColumn("settings", "paye_personal_relief", "REAL NOT NULL DEFAULT 2400");
  await ensureColumn("settings", "water_rate_per_litre", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("settings", "daily_report_enabled", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("settings", "daily_report_time", "TEXT NOT NULL DEFAULT '21:00'");
  await ensureColumn("settings", "daily_report_emails", "TEXT");
  await ensureColumn("settings", "daily_report_sms_phones", "TEXT");
  await ensureColumn("settings", "daily_report_whatsapp_phone", "TEXT");
  await ensureColumn("settings", "daily_report_push", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "public_movie_booking_enabled", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "public_table_booking_enabled", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "mpesa_payment_type", "TEXT NOT NULL DEFAULT 'till'");
  await ensureColumn("settings", "mpesa_number", "TEXT");
  await ensureColumn("settings", "mpesa_account_number", "TEXT");
  await ensureColumn("settings", "mpesa_business_name", "TEXT");
  await ensureColumn("settings", "mpesa_message_max_age_hours", "INTEGER NOT NULL DEFAULT 24");
  await ensureColumn("settings", "online_hold_hours", "INTEGER NOT NULL DEFAULT 12");
  await ensureColumn("settings", "online_max_unpaid", "INTEGER NOT NULL DEFAULT 3");
  await ensureColumn("settings", "online_phone_code", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "login_max_attempts", "INTEGER NOT NULL DEFAULT 5");
  await ensureColumn("settings", "login_lock_minutes", "INTEGER NOT NULL DEFAULT 15");
  await sql`ALTER TABLE IF EXISTS online_payments ADD COLUMN IF NOT EXISTS hold_released_at BIGINT`; // a new database gets it with the table below
  await ensureColumn("settings", "receipt_posting", "TEXT");
  await ensureColumn("settings", "integrity_check_time", "TEXT NOT NULL DEFAULT '02:00'");
  await ensureColumn("settings", "integrity_tax_day", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("orders", "pay_token", "TEXT");
  // ---- Bar & Restaurant: customer per visit, numbered orders, part payments, post to room ----
  await sql`CREATE TABLE IF NOT EXISTS pos_customers (
    id SERIAL PRIMARY KEY, customer_no TEXT NOT NULL UNIQUE, name TEXT, phone TEXT, email TEXT,
    table_id INTEGER, table_name TEXT, status TEXT NOT NULL DEFAULT 'open', accommodation_booking_id INTEGER,
    close_reason TEXT, closed_by TEXT, closed_at BIGINT, created_by TEXT, created_at BIGINT NOT NULL, pay_token TEXT UNIQUE)`;
  await sql`CREATE TABLE IF NOT EXISTS pos_payments (
    id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL, amount REAL NOT NULL, payment_method TEXT NOT NULL,
    payment_reference TEXT, allocations_json TEXT, created_by TEXT, created_at BIGINT NOT NULL)`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS pos_payments_ref_uq ON pos_payments (UPPER(REPLACE(payment_reference, ' ', ''))) WHERE COALESCE(payment_reference, '') <> ''`;
  await ensureColumn("orders", "customer_id", "INTEGER");
  await ensureColumn("orders", "order_no", "TEXT");
  await ensureColumn("orders", "served_by_staff_id", "INTEGER");
  await ensureColumn("orders", "served_by_name", "TEXT");
  await ensureColumn("orders", "billed_by", "TEXT");
  await ensureColumn("orders", "ordered_at", "BIGINT");
  await ensureColumn("orders", "amount_paid", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("orders", "room_booking_id", "INTEGER");
  await ensureColumn("accommodation_bookings", "pos_charges", "REAL NOT NULL DEFAULT 0");
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('pos_customer', 'C', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('bar_order', 'B', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('restaurant_order', 'R', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  // ---- Menu builder (components, chef-defined choices) and the kitchen screen ----
  await ensureColumn("menu_items", "section", "TEXT");
  await ensureColumn("menu_items", "description", "TEXT");
  {
    // First run only: restaurant dishes go to the kitchen by default (bar drinks don't).
    const had = (await sql`SELECT 1 FROM information_schema.columns WHERE table_name = 'menu_items' AND column_name = 'send_to_kitchen'`).length > 0;
    await ensureColumn("menu_items", "send_to_kitchen", "INTEGER NOT NULL DEFAULT 0");
    if (!had) await sql`UPDATE menu_items SET send_to_kitchen = 1 WHERE category = 'restaurant'`;
  }
  await ensureColumn("menu_items", "sort_order", "INTEGER NOT NULL DEFAULT 0");
  await sql`CREATE TABLE IF NOT EXISTS menu_components (
    id SERIAL PRIMARY KEY, menu_item_id INTEGER NOT NULL, name TEXT NOT NULL, included_menu_item_id INTEGER,
    portion TEXT, preparation TEXT NOT NULL DEFAULT 'cooked', serving TEXT NOT NULL DEFAULT 'separate', sort_order INTEGER NOT NULL DEFAULT 0)`;
  await sql`CREATE TABLE IF NOT EXISTS menu_option_groups (
    id SERIAL PRIMARY KEY, menu_item_id INTEGER NOT NULL, name TEXT NOT NULL, required INTEGER NOT NULL DEFAULT 1,
    max_choices INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0)`;
  await sql`CREATE TABLE IF NOT EXISTS menu_options (
    id SERIAL PRIMARY KEY, group_id INTEGER NOT NULL, name TEXT NOT NULL, extra_price REAL NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0)`;
  await ensureColumn("order_items", "choices_json", "TEXT");
  await ensureColumn("order_items", "components_text", "TEXT");
  await ensureColumn("order_items", "notes", "TEXT");
  await ensureColumn("order_items", "kitchen_status", "TEXT");
  await ensureColumn("order_items", "kitchen_sent_at", "BIGINT");
  await ensureColumn("order_items", "kitchen_ready_at", "BIGINT");
  await ensureColumn("order_items", "kitchen_served_at", "BIGINT");
  await ensureColumn("tables", "pay_token", "TEXT");
  await ensureColumn("settings", "company_legal_name", "TEXT");
  await ensureColumn("settings", "company_registration_number", "TEXT");
  await ensureColumn("settings", "company_business_permit_number", "TEXT");
  await ensureColumn("settings", "company_kra_pin", "TEXT");
  await ensureColumn("settings", "company_vat_number", "TEXT");
  await ensureColumn("settings", "company_extra_fields", "TEXT");
  await ensureColumn("settings", "invoice_show_company_ids", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "invoice_show_bank", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "invoice_bank_name", "TEXT");
  await ensureColumn("settings", "invoice_bank_account_name", "TEXT");
  await ensureColumn("settings", "invoice_bank_account_number", "TEXT");
  await ensureColumn("settings", "invoice_bank_branch", "TEXT");
  await ensureColumn("settings", "invoice_bank_swift", "TEXT");
  await ensureColumn("settings", "invoice_show_mpesa", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "invoice_payment_note", "TEXT");
  await ensureColumn("settings", "public_table_deposit", "REAL NOT NULL DEFAULT 1000");
  await ensureColumn("settings", "public_table_max_party", "INTEGER NOT NULL DEFAULT 12");
  await ensureColumn("settings", "public_table_open_time", "TEXT NOT NULL DEFAULT '07:00'");
  await ensureColumn("settings", "public_table_close_time", "TEXT NOT NULL DEFAULT '22:00'");
  await ensureColumn("settings", "public_movie_max_seats", "INTEGER NOT NULL DEFAULT 6");
  await ensureColumn("settings", "public_booking_note", "TEXT");
  await ensureColumn("settings", "public_room_booking_enabled", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "public_room_pay_percent", "REAL NOT NULL DEFAULT 100");
  await ensureColumn("settings", "public_room_max_nights", "INTEGER NOT NULL DEFAULT 30");
  await ensureColumn("settings", "public_room_advance_days", "INTEGER NOT NULL DEFAULT 365");
  await ensureColumn("settings", "public_room_check_in_time", "TEXT NOT NULL DEFAULT '14:00'");
  await ensureColumn("settings", "public_room_check_out_time", "TEXT NOT NULL DEFAULT '10:00'");
  await ensureColumn("accommodation_bookings", "booking_ref", "TEXT");
  await ensureColumn("accommodation_bookings", "nightly", "TEXT");
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS room_prices (id SERIAL PRIMARY KEY, name TEXT NOT NULL, room_type TEXT NOT NULL, kind TEXT NOT NULL, start_date TEXT, end_date TEXT, weekdays TEXT, min_nights INTEGER,
    rate NUMERIC(14,2) NOT NULL, created_by TEXT, created_at BIGINT NOT NULL)`);
  await ensureColumn("accommodation_bookings", "source", "TEXT");
  await sql.unsafe(`
CREATE TABLE IF NOT EXISTS table_reservations (
  id SERIAL PRIMARY KEY,
  reservation_ref TEXT NOT NULL UNIQUE,
  outlet TEXT NOT NULL DEFAULT 'restaurant',
  table_id INTEGER,
  guest_name TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  guest_email TEXT,
  reservation_date TEXT NOT NULL,
  reservation_time TEXT NOT NULL,
  party_size INTEGER NOT NULL DEFAULT 2,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'awaiting_verification',
  source TEXT NOT NULL DEFAULT 'online',
  deposit_amount REAL NOT NULL DEFAULT 0,
  deposit_paid REAL NOT NULL DEFAULT 0,
  payment_reference TEXT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS online_payments (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  target_ref TEXT NOT NULL,
  guest_name TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  guest_email TEXT,
  mpesa_code TEXT NOT NULL UNIQUE,
  amount REAL NOT NULL,
  amount_due REAL NOT NULL,
  paid_at BIGINT,
  payer_name TEXT,
  recipient TEXT,
  raw_message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by TEXT,
  reviewed_at BIGINT,
  review_note TEXT,
  summary TEXT,
  hold_released_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS integrity_runs (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  period TEXT NOT NULL,
  ran_at BIGINT NOT NULL,
  ran_by TEXT NOT NULL,
  fails INTEGER NOT NULL DEFAULT 0,
  warns INTEGER NOT NULL DEFAULT 0,
  result_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS outlet_pay_tokens (
  outlet TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE
);`);

  // ---- Approval matrix wiring (Sept 2026): PR/PO/IR/leave/payment voucher routing ----
  await ensureColumn("approval_matrix_rules", "item_category", "TEXT");
  await ensureColumn("purchase_requisitions", "approval_rule_id", "INTEGER");
  await ensureColumn("purchase_requisitions", "reviewed_by", "TEXT");
  await ensureColumn("purchase_requisitions", "reviewed_at", "BIGINT");
  await ensureColumn("purchase_orders", "approval_rule_id", "INTEGER");
  await ensureColumn("purchase_orders", "reviewed_by", "TEXT");
  await ensureColumn("purchase_orders", "reviewed_at", "BIGINT");
  await ensureColumn("internal_requisitions", "approval_rule_id", "INTEGER");
  await ensureColumn("internal_requisitions", "reviewed_by", "TEXT");
  await ensureColumn("internal_requisitions", "reviewed_at", "BIGINT");
  await ensureColumn("leave_requests", "approval_rule_id", "INTEGER");
  await ensureColumn("leave_requests", "reviewed_by", "TEXT");
  await ensureColumn("leave_requests", "reviewed_at", "BIGINT");
  await ensureColumn("leave_requests", "rejected_reason", "TEXT");
  await ensureColumn("payment_vouchers", "approval_rule_id", "INTEGER");
  await ensureColumn("payment_vouchers", "reviewed_at", "BIGINT");
  await ensureColumn("payment_vouchers", "approved_at", "BIGINT");

  // ---- Phase 7 (Sept 2026): Temporary Labor Requisitions + position-based approval routing ----
  await ensureColumn("users", "staff_id", "INTEGER");
  await ensureColumn("staff", "temporary_labor_requisition_line_id", "INTEGER");
  await ensureColumn("approval_matrix_rules", "reviewer_position", "TEXT");
  await ensureColumn("approval_matrix_rules", "approver_position", "TEXT");
  // Position-based rules have no fixed approver_user_id — relax the original NOT NULL
  // constraint (idempotent: dropping an already-dropped NOT NULL is a no-op, no error).
  await sql.unsafe(`ALTER TABLE approval_matrix_rules ALTER COLUMN approver_user_id DROP NOT NULL`);
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('temporary_labor_requisition', 'TLR', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;

  // ---- Water Sales (Sept 2026) ----
  // NOTE: postgres.js sends each tagged-template query as a single prepared statement,
  // which rejects multiple semicolon-separated commands in one call ("cannot insert
  // multiple commands into a prepared statement") — especially over the pgbouncer
  // transaction-mode pooler used for the Test DB. Each CREATE TABLE must be its own call.
  await sql`
CREATE TABLE IF NOT EXISTS water_bucket_prices (
  id SERIAL PRIMARY KEY,
  size_litres REAL NOT NULL UNIQUE,
  price REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
)`;
  await sql`
CREATE TABLE IF NOT EXISTS water_sales (
  id SERIAL PRIMARY KEY,
  sale_number TEXT NOT NULL UNIQUE,
  sale_date TEXT NOT NULL,
  sale_type TEXT NOT NULL,
  bucket_size_litres REAL,
  bucket_count INTEGER,
  meter_start REAL,
  meter_end REAL,
  litres_sold REAL NOT NULL,
  unit_price REAL,
  rate_per_litre REAL,
  total_amount REAL NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT,
  customer_email TEXT,
  payment_method TEXT,
  payment_reference TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  notes TEXT,
  cancel_reason TEXT,
  credited_amount REAL NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at BIGINT NOT NULL
)`;
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('water_sale', 'WS', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  // ---- Metered water billing (server/water-billing.ts) ----
  await sql.unsafe(`
CREATE TABLE IF NOT EXISTS water_tariffs (
  id SERIAL PRIMARY KEY, name TEXT NOT NULL, bands_json TEXT NOT NULL DEFAULT '[]', service_charge REAL NOT NULL DEFAULT 0,
  minimum_charge REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, notes TEXT, created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS water_customers (
  id SERIAL PRIMARY KEY, account_no TEXT NOT NULL UNIQUE, name TEXT NOT NULL, phone TEXT, email TEXT, location TEXT,
  meter_number TEXT, tariff_id INTEGER NOT NULL, opening_reading REAL NOT NULL DEFAULT 0, connection_date TEXT,
  status TEXT NOT NULL DEFAULT 'active', deposit_amount REAL NOT NULL DEFAULT 0, deposit_reference TEXT, deposit_date TEXT,
  notes TEXT, created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS water_readings (
  id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL, period_month TEXT NOT NULL, previous_reading REAL NOT NULL,
  current_reading REAL NOT NULL, meter_replaced INTEGER NOT NULL DEFAULT 0, old_meter_final REAL, new_meter_start REAL,
  consumption REAL NOT NULL, reading_date TEXT NOT NULL, bill_id INTEGER, recorded_by TEXT NOT NULL, created_at BIGINT NOT NULL,
  UNIQUE (customer_id, period_month)
);
CREATE TABLE IF NOT EXISTS water_bills (
  id SERIAL PRIMARY KEY, bill_number TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL, period_month TEXT NOT NULL,
  reading_id INTEGER NOT NULL, previous_reading REAL NOT NULL, current_reading REAL NOT NULL, consumption REAL NOT NULL,
  tariff_name TEXT NOT NULL, charge_json TEXT NOT NULL, current_charges REAL NOT NULL, balance_brought_forward REAL NOT NULL DEFAULT 0,
  total_due REAL NOT NULL, amount_paid REAL NOT NULL DEFAULT 0, bill_date TEXT NOT NULL, due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid', cancel_reason TEXT, sms_status TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS water_bill_payments (
  id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL, bill_id INTEGER, amount REAL NOT NULL, payment_method TEXT NOT NULL,
  payment_reference TEXT, allocation_json TEXT NOT NULL DEFAULT '[]', paid_at BIGINT NOT NULL, recorded_by TEXT NOT NULL
);`);
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('water_bill', 'WB', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('water_customer', 'WC', 1, 4) ON CONFLICT (sequence_key) DO NOTHING`;
  await ensureColumn("settings", "water_bill_due_days", "INTEGER NOT NULL DEFAULT 14");
  await ensureColumn("settings", "water_bill_sms", "INTEGER NOT NULL DEFAULT 1");
  // Water: daily payment reminders and late-payment penalties (configurable in Water → Tariffs & settings).
  await ensureColumn("settings", "water_reminder_enabled", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("settings", "water_reminder_time", "TEXT NOT NULL DEFAULT '09:00'");
  await ensureColumn("settings", "office_alert_emails", "TEXT");
  await ensureColumn("settings", "water_reminder_sms", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "water_reminder_email", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "water_penalty_enabled", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "water_penalty_percent", "REAL NOT NULL DEFAULT 5");
  await ensureColumn("settings", "water_penalty_grace_days", "INTEGER NOT NULL DEFAULT 10");
  await ensureColumn("settings", "water_penalty_from", "TEXT");
  await ensureColumn("settings", "water_penalty_time", "TEXT NOT NULL DEFAULT '00:01'");
  await ensureColumn("settings", "water_penalty_daily_percent", "REAL NOT NULL DEFAULT 1"); // added every further day a penalised bill stays unpaid
  // Penalties only apply to bills falling due from the day the feature arrived, unless moved earlier in settings.
  await sql`UPDATE settings SET water_penalty_from = ${new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)} WHERE water_penalty_from IS NULL`;
  // A penalty is a water_bills row of kind 'penalty' (no meter reading) so balances, payments, statements and reports include it.
  await ensureColumn("water_bills", "kind", "TEXT NOT NULL DEFAULT 'water'");
  await ensureColumn("water_bills", "penalty_for_bill_id", "INTEGER");
  await sql.unsafe(`ALTER TABLE water_bills ALTER COLUMN reading_id DROP NOT NULL`);
  // One penalty invoice per overdue bill, growing daily (shared/water-penalty.ts). Older ones were one invoice per day.
  // penalty_day = the day a penalty is for (normally the day it is charged; earlier for days held while a payment was checked and then rejected).
  await ensureColumn("water_bills", "penalty_day", "TEXT");
  await sql`UPDATE water_bills SET penalty_day = bill_date WHERE kind = 'penalty' AND penalty_day IS NULL`;
  await sql.unsafe(`DROP INDEX IF EXISTS uq_water_penalty_for_bill`);
  await sql.unsafe(`DROP INDEX IF EXISTS uq_water_penalty_bill_day`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_water_penalty_day ON water_bills (penalty_for_bill_id, penalty_day) WHERE penalty_for_bill_id IS NOT NULL`);
  // M-Pesa messages pasted by meter readers for a water customer: checked automatically, then confirmed
  // (posted as a payment) or rejected by the office. While pending, reminders and penalties pause.
  // A water payment recorded in error is reversed, never deleted: it stays on the statement as "Reversed",
  // its receipt stops counting as money received, any Finance journal is cancelled and the reference is freed.
  await ensureColumn("water_bill_payments", "status", "TEXT NOT NULL DEFAULT 'posted'");
  await ensureColumn("water_bill_payments", "void_reference", "TEXT");
  await ensureColumn("water_bill_payments", "reverse_reason", "TEXT");
  await ensureColumn("water_bill_payments", "reversed_by", "TEXT");
  await ensureColumn("water_bill_payments", "reversed_at", "BIGINT");
  await ensureColumn("settings", "wifi_guest_devices", "INTEGER NOT NULL DEFAULT 3");
  await ensureColumn("settings", "wifi_guest_end_time", "TEXT NOT NULL DEFAULT '11:00'");
  await ensureColumn("settings", "wifi_patron_hours", "REAL NOT NULL DEFAULT 3");
  await ensureColumn("settings", "wifi_patron_devices", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "wifi_staff_hours", "REAL NOT NULL DEFAULT 3");
  await ensureColumn("settings", "wifi_staff_devices", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "wifi_network_name", "TEXT");
  await ensureColumn("settings", "movie_ticket_price", "REAL NOT NULL DEFAULT 500");
  await ensureColumn("settings", "wifi_price_per_mb", "REAL NOT NULL DEFAULT 0.5");
  await ensureColumn("settings", "wifi_voucher_days", "REAL NOT NULL DEFAULT 30");
  await ensureColumn("settings", "wifi_voucher_devices", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "wifi_portal_url", "TEXT");
  await ensureColumn("tables", "wifi_code", "TEXT");
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_tables_wifi_code ON tables (wifi_code)`);
  // Requests where the permission codes would decide differently from today's rights (server/access-compare.ts).
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS access_differences (
    id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, method TEXT NOT NULL, address TEXT NOT NULL, today INTEGER NOT NULL, codes INTEGER NOT NULL, needs TEXT NOT NULL,
    times INTEGER NOT NULL DEFAULT 1, first_at BIGINT NOT NULL, last_at BIGINT NOT NULL, UNIQUE (user_id, method, address, today, codes))`);
  // Roles, permissions and user access (server/access-store.ts). No foreign keys, so Live can be copied to Test table by table.
  await ensureColumn("users", "access_copied_at", "BIGINT");
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS roles (id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS role_permissions (role_code TEXT NOT NULL, permission_code TEXT NOT NULL, PRIMARY KEY (role_code, permission_code))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS user_roles (user_id INTEGER NOT NULL, role_code TEXT NOT NULL, PRIMARY KEY (user_id, role_code))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS user_access (user_id INTEGER NOT NULL, area_code TEXT NOT NULL, PRIMARY KEY (user_id, area_code))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS user_permissions (user_id INTEGER NOT NULL, permission_code TEXT NOT NULL, effect TEXT NOT NULL CHECK (effect IN ('allow','block')), reason TEXT, PRIMARY KEY (user_id, permission_code))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS access_changes (id SERIAL PRIMARY KEY, at BIGINT NOT NULL, changed_by TEXT NOT NULL, target TEXT NOT NULL, code TEXT NOT NULL, change TEXT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS access_denials (id SERIAL PRIMARY KEY, at BIGINT NOT NULL, user_id INTEGER NOT NULL, area_code TEXT NOT NULL, permission_code TEXT NOT NULL, missing TEXT NOT NULL)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_access_denials_at ON access_denials (at DESC)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS access_names (code TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '')`);
  await seedRoles(sql);
  // Automations: guest messages, housekeeping, stock reordering, planned maintenance, expiry reminders.
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS automation_settings (id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_by TEXT, updated_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS automation_log (
    id SERIAL PRIMARY KEY, rule TEXT NOT NULL, ref TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'done', detail TEXT, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_automation_log ON automation_log (rule, ref)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS room_cleanings (
    id SERIAL PRIMARY KEY, room_id INTEGER NOT NULL, booking_id INTEGER, marked_at BIGINT NOT NULL, ready_at BIGINT, ready_by TEXT)`);
  // Who cleaned the room and when. ready_by stays the person who recorded it.
  await sql.unsafe(`ALTER TABLE room_cleanings ADD COLUMN IF NOT EXISTS cleaner_id INTEGER, ADD COLUMN IF NOT EXISTS cleaner TEXT, ADD COLUMN IF NOT EXISTS cleaner_role TEXT,
    ADD COLUMN IF NOT EXISTS started_at BIGINT, ADD COLUMN IF NOT EXISTS finished_at BIGINT, ADD COLUMN IF NOT EXISTS note TEXT`);
  // The steps of a clean: to clean, cleaning, to check, passed. Older rows had only marked and ready.
  await sql.unsafe(`ALTER TABLE room_cleanings ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'checkout', ADD COLUMN IF NOT EXISTS stage TEXT, ADD COLUMN IF NOT EXISTS day TEXT,
    ADD COLUMN IF NOT EXISTS request TEXT, ADD COLUMN IF NOT EXISTS requested_by TEXT, ADD COLUMN IF NOT EXISTS assigned_id INTEGER, ADD COLUMN IF NOT EXISTS assigned TEXT,
    ADD COLUMN IF NOT EXISTS linen_due INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS linen_changed INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS checklist TEXT,
    ADD COLUMN IF NOT EXISTS submitted_by TEXT, ADD COLUMN IF NOT EXISTS submitted_by_id INTEGER, ADD COLUMN IF NOT EXISTS checked_by TEXT, ADD COLUMN IF NOT EXISTS checked_at BIGINT,
    ADD COLUMN IF NOT EXISTS returned INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS return_reason TEXT, ADD COLUMN IF NOT EXISTS stock_note TEXT`);
  await sql.unsafe(`UPDATE room_cleanings SET stage = CASE WHEN ready_at IS NULL THEN 'to_clean' ELSE 'passed' END WHERE stage IS NULL`);
  await sql.unsafe(`UPDATE room_cleanings c SET stage = 'cancelled' WHERE stage IN ('to_clean', 'cleaning', 'to_check') AND EXISTS (SELECT 1 FROM room_cleanings d WHERE d.room_id = c.room_id AND d.id > c.id AND d.stage IN ('to_clean', 'cleaning', 'to_check'))`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_room_cleaning_open ON room_cleanings (room_id) WHERE stage IN ('to_clean', 'cleaning', 'to_check')`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS room_cleaning_returns (id SERIAL PRIMARY KEY, cleaning_id INTEGER NOT NULL, reason TEXT NOT NULL, returned_by TEXT NOT NULL, at BIGINT NOT NULL)`);
  await sql.unsafe(`ALTER TABLE internal_requisitions ADD COLUMN IF NOT EXISTS cleaning_id INTEGER`);
  // Cashier shifts: who recorded each payment and ledger entry, the tills, and each shift with its cash count.
  await ensureColumn("documents", "taken_by_id", "INTEGER");
  await ensureColumn("documents", "taken_by", "TEXT");
  await ensureColumn("journal_entries", "taken_by_id", "INTEGER");
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_journal_entries_taken ON journal_entries (taken_by_id, created_at)`);
  // Bank matching: statement lines, the ledger entries each one covers, and entries recorded from a line.
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS bank_match_setup (bank_account_id INTEGER PRIMARY KEY, map_json TEXT, start_date TEXT NOT NULL, start_balance NUMERIC(16,2))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS bank_statement_lines (
    id SERIAL PRIMARY KEY, bank_account_id INTEGER NOT NULL, upload_id TEXT NOT NULL, file_name TEXT NOT NULL, uploaded_by TEXT NOT NULL, uploaded_at BIGINT NOT NULL,
    day TEXT NOT NULL, reference TEXT, details TEXT NOT NULL DEFAULT '', amount NUMERIC(16,2) NOT NULL, balance NUMERIC(16,2), line_key TEXT NOT NULL,
    how TEXT, matched_by TEXT, matched_at BIGINT, held INTEGER NOT NULL DEFAULT 0, UNIQUE (bank_account_id, line_key))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS bank_matches (id SERIAL PRIMARY KEY, line_id INTEGER NOT NULL, journal_entry_id INTEGER NOT NULL, gl_account_id INTEGER NOT NULL, UNIQUE (journal_entry_id, gl_account_id))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS bank_line_entries (id SERIAL PRIMARY KEY, line_id INTEGER NOT NULL, journal_entry_id INTEGER NOT NULL, payment_reference TEXT)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_reconciliation_month ON bank_reconciliations (bank_account_id, statement_date)`);
  // One record for each guest, linked to the bookings by phone number (last nine digits).
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS guests (id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT, notes TEXT, offers INTEGER NOT NULL DEFAULT 0, offers_at BIGINT, offers_by TEXT, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS guest_phones (key TEXT PRIMARY KEY, phone TEXT NOT NULL, guest_id INTEGER NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS cash_forecast_items (id SERIAL PRIMARY KEY, direction TEXT NOT NULL, name TEXT NOT NULL, amount NUMERIC(14,2) NOT NULL, first_on TEXT NOT NULL, repeat TEXT NOT NULL, until TEXT, done_to TEXT, notes TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS cash_forecast_setup (id INTEGER PRIMARY KEY, minimum NUMERIC(14,2) NOT NULL, weeks INTEGER NOT NULL, pay_day INTEGER NOT NULL, statutory_day INTEGER NOT NULL, payroll_from TEXT NOT NULL, count_overdue INTEGER NOT NULL, leave_out TEXT NOT NULL, updated_by TEXT, updated_at BIGINT)`);
  await sql.unsafe(`ALTER TABLE cash_forecast_setup ADD COLUMN IF NOT EXISTS months INTEGER NOT NULL DEFAULT 6, ALTER COLUMN weeks SET DEFAULT 12`);
  // Group bookings and quotations. Rooms and halls of a group are ordinary bookings that carry its id; meals and other extras are kept here.
  for (const t of ["accommodation_bookings", "facility_bookings"]) { await ensureColumn(t, "group_id", "INTEGER"); await ensureColumn(t, "group_name", "TEXT"); }
  await ensureColumn("accommodation_bookings", "guest_extras", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("accommodation_bookings", "guest_paid", "REAL NOT NULL DEFAULT 0");
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS booking_groups (
    id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, name TEXT NOT NULL, contact TEXT NOT NULL, phone TEXT, email TEXT, payer TEXT NOT NULL, notes TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS group_extras (
    id SERIAL PRIMARY KEY, group_id INTEGER NOT NULL, extra TEXT NOT NULL, description TEXT NOT NULL, day TEXT NOT NULL, quantity NUMERIC(12,2) NOT NULL, price NUMERIC(14,2) NOT NULL, total NUMERIC(14,2) NOT NULL,
    amount_paid NUMERIC(14,2) NOT NULL DEFAULT 0, credited NUMERIC(14,2) NOT NULL DEFAULT 0, payment_method TEXT, payment_reference TEXT, status TEXT NOT NULL DEFAULT 'active', created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_group_extras ON group_extras (group_id)`);
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('booking_group', 'GRP', 1, 4), ('quotation', 'QUO', 1, 4), ('waste', 'WST', 1, 4), ('company', 'CMP', 1, 4), ('company_payment', 'CPY', 1, 4) ON CONFLICT (sequence_key) DO NOTHING`;
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS quotations (
    id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, title TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, email TEXT, issued_on TEXT NOT NULL, expires_on TEXT NOT NULL, terms TEXT NOT NULL DEFAULT '', notes TEXT, payer TEXT NOT NULL,
    lines_json TEXT NOT NULL, total NUMERIC(14,2) NOT NULL, status TEXT NOT NULL DEFAULT 'draft', token TEXT NOT NULL, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, sent_at BIGINT, decided_at BIGINT, decided_by TEXT, reason TEXT, booked_json TEXT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS cancellation_rules (id SERIAL PRIMARY KEY, data_json TEXT NOT NULL, set_by TEXT NOT NULL, from_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS booking_cancellations (id SERIAL PRIMARY KEY, kind TEXT NOT NULL, booking_id INTEGER NOT NULL, no_show INTEGER NOT NULL DEFAULT 0, percent NUMERIC(5,2), paid NUMERIC(14,2) NOT NULL, refund NUMERIC(14,2) NOT NULL,
    refunded NUMERIC(14,2) NOT NULL DEFAULT 0, reason TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, UNIQUE (kind, booking_id))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS waste_records (id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, store_id INTEGER NOT NULL, day TEXT NOT NULL, what TEXT NOT NULL, lines_json TEXT NOT NULL, reason TEXT NOT NULL, note TEXT, value NUMERIC(14,2) NOT NULL,
    change_id INTEGER, done_at BIGINT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await ensureColumn("settings", "waste_account_id", "INTEGER");
  await ensureColumn("settings", "site_check_minutes", "INTEGER");
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS room_calendars (id SERIAL PRIMARY KEY, room_id INTEGER NOT NULL, site TEXT NOT NULL, url TEXT, token TEXT NOT NULL, last_ok BIGINT, last_try BIGINT, last_error TEXT, fails INTEGER NOT NULL DEFAULT 0,
    served_json TEXT, read_at BIGINT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, UNIQUE (room_id, site))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS outside_dates (id SERIAL PRIMARY KEY, calendar_id INTEGER NOT NULL, room_id INTEGER NOT NULL, start_on TEXT NOT NULL, end_on TEXT NOT NULL, booking_id INTEGER, told INTEGER NOT NULL DEFAULT 0,
    clash_told INTEGER NOT NULL DEFAULT 0, ignored INTEGER NOT NULL DEFAULT 0, ignored_by TEXT, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_outside_dates_room ON outside_dates (room_id, end_on)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS companies (id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, name TEXT NOT NULL, contact TEXT NOT NULL, phone TEXT, email TEXT, kra_pin TEXT, address TEXT,
    credit_limit NUMERIC(14,2) NOT NULL DEFAULT 0, days INTEGER NOT NULL, notes TEXT, active INTEGER NOT NULL DEFAULT 1, token TEXT NOT NULL, sent_month TEXT, sent_at BIGINT, sent_by TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_companies_name ON companies (lower(name))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS company_links (kind TEXT NOT NULL, source_id INTEGER NOT NULL, company_id INTEGER NOT NULL, linked_by TEXT NOT NULL, linked_at BIGINT NOT NULL, PRIMARY KEY (kind, source_id))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS company_payments (id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, company_id INTEGER NOT NULL, amount NUMERIC(14,2) NOT NULL, extra NUMERIC(14,2) NOT NULL DEFAULT 0, payment_method TEXT NOT NULL, payment_reference TEXT,
    parts_json TEXT NOT NULL, paid_on TEXT NOT NULL, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS supplier_quotes (id SERIAL PRIMARY KEY, requisition_id INTEGER NOT NULL, supplier_id INTEGER NOT NULL, reference TEXT, quoted_on TEXT NOT NULL, valid_until TEXT, delivery_days INTEGER, note TEXT,
    prices_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, UNIQUE (requisition_id, supplier_id))`);
  await ensureColumn("settings", "quote_min_count", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("settings", "quote_min_amount", "NUMERIC(14,2) NOT NULL DEFAULT 0");
  await ensureColumn("purchase_orders", "choice_note", "TEXT");
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS event_sheets (booking_id INTEGER PRIMARY KEY, data_json TEXT NOT NULL, saved_by TEXT NOT NULL, saved_at BIGINT NOT NULL, sent_at BIGINT, sent_by TEXT, sent_key TEXT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS quotation_setup (id INTEGER PRIMARY KEY, days INTEGER NOT NULL, terms TEXT NOT NULL, updated_by TEXT, updated_at BIGINT)`);
  await sql.unsafe(`ALTER TABLE document_stamp ADD COLUMN IF NOT EXISTS known TEXT`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS cash_tills (id SERIAL PRIMARY KEY, name TEXT NOT NULL, float_amount NUMERIC(14,2) NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_till_name ON cash_tills (lower(name))`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS cash_shift_setup (id INTEGER PRIMARY KEY, allowed NUMERIC(14,2) NOT NULL DEFAULT 0, account_id INTEGER, updated_by TEXT, updated_at BIGINT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS cash_shifts (
    id SERIAL PRIMARY KEY, till_id INTEGER NOT NULL, till TEXT NOT NULL, user_id INTEGER NOT NULL, cashier TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
    opened_at BIGINT NOT NULL, opening NUMERIC(14,2) NOT NULL, closed_at BIGINT, counted NUMERIC(14,2), expected NUMERIC(14,2), cash_in NUMERIC(14,2), cash_out NUMERIC(14,2), lines_json TEXT,
    reason TEXT, recount_reason TEXT, decided_by TEXT, decided_at BIGINT, journal_entry_id INTEGER)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_shift_user ON cash_shifts (user_id) WHERE status IN ('open', 'recount')`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_shift_till ON cash_shifts (till_id) WHERE status = 'open'`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS laundry_batches (
    id SERIAL PRIMARY KEY, items TEXT NOT NULL, sent_qty INTEGER NOT NULL, sent_on TEXT NOT NULL, sent_to TEXT, returned_qty INTEGER, returned_on TEXT, note TEXT,
    status TEXT NOT NULL DEFAULT 'out', created_by TEXT, created_at BIGINT NOT NULL, closed_by TEXT)`);
  await sql.unsafe(`ALTER TABLE laundry_batches ADD COLUMN IF NOT EXISTS sent_by TEXT, ADD COLUMN IF NOT EXISTS area TEXT, ADD COLUMN IF NOT EXISTS lines_json TEXT`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS lost_items (
    id SERIAL PRIMARY KEY, item TEXT NOT NULL, place TEXT NOT NULL, found_on TEXT NOT NULL, found_by TEXT, kept_at TEXT, guest TEXT, note TEXT,
    status TEXT NOT NULL DEFAULT 'kept', closed_on TEXT, given_to TEXT, created_by TEXT, created_at BIGINT NOT NULL, closed_by TEXT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS inspections (
    id SERIAL PRIMARY KEY, area_kind TEXT NOT NULL, area TEXT NOT NULL, inspected_at BIGINT NOT NULL, inspector_id INTEGER, inspector TEXT NOT NULL, inspector_role TEXT, note TEXT,
    created_by TEXT, created_at BIGINT NOT NULL, removed_by TEXT, removed_at BIGINT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS inspection_items (
    id SERIAL PRIMARY KEY, inspection_id INTEGER NOT NULL, section TEXT NOT NULL, item TEXT NOT NULL, result TEXT NOT NULL, note TEXT, fixed_at BIGINT, fixed_by TEXT, fix_note TEXT)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_inspection_items ON inspection_items (inspection_id)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS maintenance_plans (
    id SERIAL PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, asset_id INTEGER, location TEXT, instructions TEXT, assigned_to TEXT,
    priority TEXT NOT NULL DEFAULT 'normal', every INTEGER NOT NULL, unit TEXT NOT NULL, first_due TEXT NOT NULL, next_due TEXT NOT NULL,
    lead_days INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, last_issue_id INTEGER, last_opened_at BIGINT, created_by TEXT, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS expiry_items (
    id SERIAL PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, reference TEXT, expires_on TEXT NOT NULL, notes TEXT, created_by TEXT, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS wifi_vouchers (
    id SERIAL PRIMARY KEY, code TEXT NOT NULL UNIQUE, data_mb REAL NOT NULL, price_per_mb REAL NOT NULL, hours REAL NOT NULL, devices INTEGER NOT NULL DEFAULT 1,
    customer_name TEXT, phone TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, payment_method TEXT, payment_reference TEXT,
    document_id INTEGER, sms_status TEXT, status TEXT NOT NULL DEFAULT 'active', sold_by TEXT, created_at BIGINT NOT NULL,
    first_used_at BIGINT, expires_at BIGINT, cancelled_by TEXT, cancelled_at BIGINT, cancel_reason TEXT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS wifi_grants (
    id SERIAL PRIMARY KEY, kind TEXT NOT NULL, subject_key TEXT NOT NULL, subject_label TEXT NOT NULL, mac TEXT NOT NULL,
    username TEXT NOT NULL, nas_ip TEXT, ip_address TEXT, started_at BIGINT NOT NULL, expires_at BIGINT NOT NULL,
    online INTEGER NOT NULL DEFAULT 0, last_seen_at BIGINT, bytes_in BIGINT NOT NULL DEFAULT 0, bytes_out BIGINT NOT NULL DEFAULT 0,
    session_id TEXT, ended_at BIGINT, ended_by TEXT, prev_in BIGINT NOT NULL DEFAULT 0, prev_out BIGINT NOT NULL DEFAULT 0)`);
  // prev_in/prev_out: data used by this device's earlier (finished) router sessions.
  await ensureColumn("wifi_grants", "prev_in", "BIGINT NOT NULL DEFAULT 0");
  await ensureColumn("wifi_grants", "prev_out", "BIGINT NOT NULL DEFAULT 0");
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS idx_wifi_grants_subject ON wifi_grants (subject_key, expires_at)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS water_payment_claims (
    id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL, raw_message TEXT NOT NULL, payment_reference TEXT NOT NULL, amount REAL NOT NULL,
    paid_at BIGINT, payer_name TEXT, recipient TEXT, account TEXT, checks_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'pending',
    submitted_by TEXT NOT NULL, submitted_at BIGINT NOT NULL, reviewed_by TEXT, reviewed_at BIGINT, review_note TEXT, payment_id INTEGER, posted_amount REAL
  )`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_water_claim_ref ON water_payment_claims (payment_reference)`);
  // Duty roster, shift handover, incident book, orders from the table and check-in before arrival.
  await sql.unsafe(`
CREATE TABLE IF NOT EXISTS rate_extras (id SERIAL PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, price REAL NOT NULL);
CREATE TABLE IF NOT EXISTS page_settings (key TEXT PRIMARY KEY, value JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS shift_times (code TEXT PRIMARY KEY, starts TEXT, ends TEXT, works INTEGER NOT NULL DEFAULT 1);
INSERT INTO shift_times (code, starts, ends, works) SELECT * FROM (VALUES ('D', '06:00', '18:00', 1), ('N', '18:00', '06:00', 1), ('OFF', NULL, NULL, 0)) v WHERE NOT EXISTS (SELECT 1 FROM shift_times);
CREATE TABLE IF NOT EXISTS roster_shifts (id SERIAL PRIMARY KEY, staff_id INTEGER NOT NULL, day TEXT NOT NULL, code TEXT, published_code TEXT, changed_by TEXT NOT NULL, changed_at BIGINT NOT NULL, UNIQUE (staff_id, day));
CREATE INDEX IF NOT EXISTS ix_roster_day ON roster_shifts (day);
CREATE TABLE IF NOT EXISTS roster_weeks (week TEXT PRIMARY KEY, published_by TEXT NOT NULL, published_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS handovers (id SERIAL PRIMARY KEY, department TEXT NOT NULL, shift TEXT, notes TEXT NOT NULL, keys TEXT, cash NUMERIC(14,2), to_user_id INTEGER, to_name TEXT, by_user_id INTEGER NOT NULL, by_name TEXT NOT NULL, created_at BIGINT NOT NULL,
  taken_by TEXT, taken_at BIGINT, taken_note TEXT, withdrawn_at BIGINT);
CREATE UNIQUE INDEX IF NOT EXISTS uq_handover_waiting ON handovers (department) WHERE taken_at IS NULL AND withdrawn_at IS NULL;
CREATE TABLE IF NOT EXISTS handover_points (id SERIAL PRIMARY KEY, handover_id INTEGER NOT NULL, department TEXT NOT NULL, what TEXT NOT NULL, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, done_by TEXT, done_at BIGINT, done_note TEXT);
CREATE TABLE IF NOT EXISTS incidents (id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, day TEXT NOT NULL, time TEXT NOT NULL, place TEXT NOT NULL, what TEXT NOT NULL, people TEXT, action TEXT NOT NULL, police_ref TEXT,
  created_by TEXT NOT NULL, created_at BIGINT NOT NULL, outcome TEXT, closed_by TEXT, closed_at BIGINT);
CREATE TABLE IF NOT EXISTS incident_notes (id SERIAL PRIMARY KEY, incident_id INTEGER NOT NULL, note TEXT NOT NULL, created_by TEXT NOT NULL, created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS table_orders (id SERIAL PRIMARY KEY, token TEXT NOT NULL UNIQUE, round_id TEXT NOT NULL UNIQUE, table_id INTEGER NOT NULL, table_name TEXT NOT NULL, guest_name TEXT NOT NULL, items JSONB NOT NULL, total NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting', reason TEXT, customer_id INTEGER, order_nos TEXT, decided_by TEXT, decided_at BIGINT, created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_table_orders ON table_orders (status, created_at);
CREATE TABLE IF NOT EXISTS online_checkins (id SERIAL PRIMARY KEY, booking_id INTEGER NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'sent', sent_how TEXT, sent_by TEXT, sent_at BIGINT, opened_at BIGINT, phone TEXT, email TEXT, arrival TEXT, requests TEXT,
  filled_at BIGINT, ask_again TEXT, accepted_by TEXT, accepted_at BIGINT);
CREATE TABLE IF NOT EXISTS online_checkin_guests (id SERIAL PRIMARY KEY, checkin_id INTEGER NOT NULL, guest_number INTEGER NOT NULL, name TEXT NOT NULL, id_type TEXT NOT NULL, id_number TEXT NOT NULL, front_url TEXT NOT NULL, back_url TEXT, UNIQUE (checkin_id, guest_number));
INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('incident', 'INC', 1, 4) ON CONFLICT (sequence_key) DO NOTHING;`);
  // Movie room: seats held while a guest pays, QR tickets, scans at the door and snacks ordered with the seat.
  for (const [c, t] of [["ticket_type", "TEXT"], ["ticket_code", "TEXT"], ["link_token", "TEXT"], ["admitted_at", "BIGINT"], ["admitted_by", "TEXT"]]) await ensureColumn("movie_seat_bookings", c, t);
  await sql.unsafe(`
UPDATE movie_seat_bookings SET ticket_code = UPPER(TRANSLATE(SUBSTR(MD5(id::text || GEN_RANDOM_UUID()::text), 1, 10), '01', 'xy')) WHERE ticket_code IS NULL;
UPDATE movie_seat_bookings b SET link_token = g.t FROM (SELECT booking_ref, SUBSTR(MD5(booking_ref || GEN_RANDOM_UUID()::text), 1, 24) AS t FROM movie_seat_bookings WHERE link_token IS NULL GROUP BY booking_ref) g WHERE b.booking_ref = g.booking_ref AND b.link_token IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_movie_ticket ON movie_seat_bookings (ticket_code);
CREATE TABLE IF NOT EXISTS movie_holds (show_id INTEGER NOT NULL, seat TEXT NOT NULL, token TEXT NOT NULL, until BIGINT NOT NULL, UNIQUE (show_id, seat));
CREATE TABLE IF NOT EXISTS movie_ticket_scans (id SERIAL PRIMARY KEY, at BIGINT NOT NULL, by_user_id INTEGER NOT NULL, by_name TEXT NOT NULL, code TEXT NOT NULL, ok INTEGER NOT NULL, result TEXT NOT NULL, booking_id INTEGER, show_id INTEGER, guest_name TEXT, seat TEXT, show_label TEXT);
CREATE INDEX IF NOT EXISTS ix_movie_scans ON movie_ticket_scans (at);
CREATE TABLE IF NOT EXISTS movie_snacks (id SERIAL PRIMARY KEY, booking_ref TEXT NOT NULL UNIQUE, show_id INTEGER NOT NULL, guest_name TEXT NOT NULL, guest_phone TEXT, items JSONB NOT NULL, total NUMERIC(14,2) NOT NULL, paid INTEGER NOT NULL DEFAULT 0, customer_id INTEGER, order_nos TEXT, sent_by TEXT, sent_at BIGINT, created_at BIGINT NOT NULL);`);
  // A seat can't be sold twice for one show. If old records already clash, the start-up goes on and says so.
  try { await sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_movie_seat ON movie_seat_bookings (show_id, seat_row, seat_number) WHERE status <> 'cancelled'`; }
  catch (e: any) { console.error("[movie] two bookings already hold the same seat:", e?.detail ?? e?.message); }
  // Hotel vehicles: cards, drivers, odometer photos, trips, the shuttle, costs and accidents.
  await sql.unsafe(`
CREATE TABLE IF NOT EXISTS record_files (id SERIAL PRIMARY KEY, kind TEXT NOT NULL, record_id INTEGER NOT NULL, label TEXT NOT NULL, url TEXT NOT NULL, added_by TEXT NOT NULL, added_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_record_files ON record_files (kind, record_id);
CREATE TABLE IF NOT EXISTS vehicle_settings (id INTEGER PRIMARY KEY, fuel_drop INTEGER NOT NULL, service_km INTEGER NOT NULL, service_days INTEGER NOT NULL, max_jump INTEGER NOT NULL, late_minutes INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vehicles (
  id SERIAL PRIMARY KEY, plate TEXT NOT NULL UNIQUE, make TEXT NOT NULL, ownership TEXT NOT NULL, owner TEXT, asset_id INTEGER, driver_staff_id INTEGER, seats INTEGER, last_km DOUBLE PRECISION NOT NULL DEFAULT 0, last_km_at BIGINT,
  expected_kml DOUBLE PRECISION, insurance_on TEXT, inspection_on TEXT, licence_on TEXT, every_km INTEGER, every_months INTEGER, serviced_km DOUBLE PRECISION, serviced_on TEXT, job_id INTEGER, active INTEGER NOT NULL DEFAULT 1, notes TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS vehicle_drivers (id SERIAL PRIMARY KEY, staff_id INTEGER NOT NULL UNIQUE, licence_no TEXT NOT NULL, licence_on TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS vehicle_readings (
  id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL, day TEXT NOT NULL, km DOUBLE PRECISION NOT NULL, delta DOUBLE PRECISION NOT NULL, photo_url TEXT NOT NULL, photo_km DOUBLE PRECISION, source TEXT NOT NULL, created_by TEXT NOT NULL, created_at BIGINT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_vehicle_readings ON vehicle_readings (vehicle_id, day);
CREATE TABLE IF NOT EXISTS shuttle_times (
  id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL, driver_staff_id INTEGER, from_place TEXT NOT NULL, to_place TEXT NOT NULL, depart TEXT NOT NULL, days TEXT NOT NULL, seats INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, UNIQUE (vehicle_id, depart, from_place));
CREATE TABLE IF NOT EXISTS vehicle_trips (
  id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, vehicle_id INTEGER NOT NULL, driver_staff_id INTEGER, driver_name TEXT NOT NULL, purpose TEXT NOT NULL, from_place TEXT NOT NULL, to_place TEXT NOT NULL, day TEXT NOT NULL, time TEXT, passengers INTEGER, status TEXT NOT NULL, note TEXT,
  out_km DOUBLE PRECISION, out_at BIGINT, out_reading_id INTEGER, back_km DOUBLE PRECISION, back_at BIGINT, back_reading_id INTEGER, gap DOUBLE PRECISION NOT NULL DEFAULT 0, shuttle_time_id INTEGER, change_id INTEGER, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, UNIQUE (shuttle_time_id, day));
CREATE TABLE IF NOT EXISTS shuttle_seats (
  id SERIAL PRIMARY KEY, time_id INTEGER NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL, phone TEXT, seats INTEGER NOT NULL, note TEXT, boarded INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, cancelled_at BIGINT, cancelled_by TEXT);
CREATE INDEX IF NOT EXISTS ix_shuttle_seats ON shuttle_seats (day, time_id);
CREATE TABLE IF NOT EXISTS vehicle_costs (
  id SERIAL PRIMARY KEY, vehicle_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, what TEXT NOT NULL, amount NUMERIC(14,2) NOT NULL, supplier TEXT, km DOUBLE PRECISION, run_km DOUBLE PRECISION, reading_id INTEGER, litres DOUBLE PRECISION, full_tank INTEGER NOT NULL DEFAULT 0, voucher_id INTEGER, created_by TEXT NOT NULL, created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS vehicle_accidents (
  id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, vehicle_id INTEGER NOT NULL, driver_name TEXT, day TEXT NOT NULL, place TEXT NOT NULL, what TEXT NOT NULL, others TEXT, police_ref TEXT, claim_status TEXT NOT NULL, claim_no TEXT, cost NUMERIC(14,2), issue_id INTEGER, outcome TEXT, closed_at BIGINT, closed_by TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL);
INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('vehicle_trip', 'TR', 1, 5), ('vehicle_accident', 'VA', 1, 4) ON CONFLICT (sequence_key) DO NOTHING;`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS water_reminder_log (
    run_date TEXT NOT NULL, customer_id INTEGER NOT NULL, balance REAL NOT NULL DEFAULT 0, sms_status TEXT, email_status TEXT, sent_at BIGINT NOT NULL,
    PRIMARY KEY (run_date, customer_id)
  )`);
  await sql`CREATE TABLE IF NOT EXISTS water_deposits (
    id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL, amount REAL NOT NULL, paid_on TEXT NOT NULL,
    payment_method TEXT NOT NULL, payment_reference TEXT, void_reference TEXT, bank_account_id INTEGER NOT NULL,
    journal_entry_id INTEGER, document_id INTEGER, replaces_hand_entered REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'posted', cancel_reason TEXT, reversal_journal_id INTEGER,
    recorded_by TEXT, created_at BIGINT NOT NULL, cancelled_by TEXT, cancelled_at BIGINT)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_water_deposits_customer ON water_deposits(customer_id)`;
  await ensureColumn("settings", "water_deposit_account_id", "INTEGER");
  await ensureColumn("settings", "water_disconnect_enabled", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "water_disconnect_day", "INTEGER NOT NULL DEFAULT 25");
  await ensureColumn("settings", "water_deposit_months", "INTEGER NOT NULL DEFAULT 3");
  await ensureColumn("water_bill_payments", "journal_entry_id", "INTEGER");
  // Deposits held for guests (server/guest-deposits.ts): table deposits and money paid above what was owed.
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS guest_deposits (
    id SERIAL PRIMARY KEY, guest_name TEXT NOT NULL, phone TEXT, email TEXT, source TEXT NOT NULL, source_ref TEXT, about TEXT,
    amount REAL NOT NULL, used REAL NOT NULL DEFAULT 0, refunded REAL NOT NULL DEFAULT 0, payment_method TEXT NOT NULL, payment_reference TEXT,
    document_id INTEGER, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS guest_deposit_moves (
    id SERIAL PRIMARY KEY, deposit_id INTEGER NOT NULL REFERENCES guest_deposits(id), kind TEXT NOT NULL, amount REAL NOT NULL, target TEXT,
    journal_entry_id INTEGER, payment_reference TEXT, reason TEXT, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS idx_guest_deposit_moves ON guest_deposit_moves(deposit_id)`);
  // Money given back, or kept as a deposit, when a paid bill is credited (server/settlements.ts).
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS credit_refunds (
    id SERIAL PRIMARY KEY, document_id INTEGER NOT NULL, category TEXT NOT NULL, source_id INTEGER NOT NULL, kind TEXT NOT NULL, amount REAL NOT NULL,
    payment_method TEXT, payment_reference TEXT, bank_account_id INTEGER, deposit_id INTEGER, journal_entry_id INTEGER, created_by TEXT NOT NULL, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS idx_credit_refunds_source ON credit_refunds(category, source_id)`);
  await ensureColumn("staff", "leaving_date", "TEXT");
  for (const [c, t] of [["paid_on", "TEXT"], ["paid_by", "TEXT"], ["paid_method", "TEXT"], ["paid_account_id", "INTEGER"], ["payment_reference", "TEXT"], ["payment_journal_id", "INTEGER"]]) await ensureColumn("payroll_runs", c, t);
  for (const c of ["asset_account_id", "disposal_account_id"]) await ensureColumn("asset_categories", c, "INTEGER");
  for (const [c, t] of [["disposal_kind", "TEXT"], ["disposal_gain", "REAL"], ["disposal_journal_id", "INTEGER"], ["payment_method", "TEXT"], ["payment_reference", "TEXT"]]) await ensureColumn("assets", c, t);
  await ensureColumn("water_customers", "closed_at", "BIGINT");
  // Changes waiting for approval (server/changes.ts) and salary advances (server/advances.ts).
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS held_changes (
    id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, type TEXT NOT NULL, module TEXT NOT NULL, status TEXT NOT NULL, rule_id INTEGER, target TEXT, title TEXT NOT NULL, lines_json TEXT NOT NULL,
    amount DOUBLE PRECISION NOT NULL DEFAULT 0, payload_json TEXT NOT NULL, page TEXT NOT NULL, staff_id INTEGER, requested_by TEXT NOT NULL, requested_by_id INTEGER, created_at BIGINT NOT NULL,
    reviewed_by TEXT, reviewed_at BIGINT, decided_by TEXT, decided_at BIGINT, reason TEXT)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_held_changes_target ON held_changes(target) WHERE status IN ('pending_review', 'pending_approval')`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS salary_advances (
    id SERIAL PRIMARY KEY, number TEXT NOT NULL UNIQUE, staff_id INTEGER NOT NULL, amount DOUBLE PRECISION NOT NULL, months INTEGER NOT NULL, first_month TEXT NOT NULL, reason TEXT, status TEXT NOT NULL, change_id INTEGER,
    created_by TEXT NOT NULL, created_at BIGINT NOT NULL, approved_by TEXT, approved_at BIGINT, paid_on TEXT, paid_by TEXT, payment_method TEXT, payment_reference TEXT, bank_account_id INTEGER, payment_journal_id INTEGER, cancel_reason TEXT)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS salary_advance_recoveries (
    id SERIAL PRIMARY KEY, advance_id INTEGER NOT NULL REFERENCES salary_advances(id), payroll_run_id INTEGER, amount DOUBLE PRECISION NOT NULL, paid_on TEXT, payment_method TEXT, payment_reference TEXT, void_reference TEXT,
    bank_account_id INTEGER, journal_entry_id INTEGER, created_by TEXT NOT NULL, created_at BIGINT NOT NULL, reversed_at BIGINT, reversed_by TEXT)`);
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('held_change', 'CR', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  for (const [c, t] of [["reviewed_by", "TEXT"], ["reviewed_at", "BIGINT"]]) await ensureColumn("payroll_runs", c, t);
  await ensureColumn("payroll_lines", "advance_recovered", "REAL NOT NULL DEFAULT 0");
  // Differences found by the integrity checks and parked in Integrity Suspense (server/suspense.ts).
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS integrity_suspense (
    id SERIAL PRIMARY KEY, check_id TEXT NOT NULL, issue_key TEXT NOT NULL, title TEXT NOT NULL, issue TEXT NOT NULL, detail TEXT, link TEXT, amount DOUBLE PRECISION NOT NULL DEFAULT 0, side TEXT, account_id INTEGER, account_name TEXT,
    status TEXT NOT NULL, why TEXT, journal_entry_id INTEGER, in_place INTEGER NOT NULL DEFAULT 0, found_at BIGINT NOT NULL, found_by TEXT NOT NULL, fixed_at BIGINT, cleared_journal_id INTEGER, cleared_note TEXT, cleared_by TEXT, cleared_at BIGINT)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_integrity_suspense_key ON integrity_suspense(issue_key) WHERE status IN ('not_posted', 'open', 'cleared')`);
  // Bar and restaurant sales take ingredients out of stock (server/fnb-stock.ts).
  await ensureColumn("orders", "stock_used_at", "BIGINT");
  await ensureColumn("settings", "bar_store_id", "INTEGER");
  await ensureColumn("settings", "restaurant_store_id", "INTEGER");
  await ensureColumn("settings", "fnb_cogs_account_id", "INTEGER");
  await ensureColumn("settings", "fnb_stock_from", "BIGINT");
  // Expenses post to Finance (server/expenses.ts).
  await ensureColumn("expenses", "bank_account_id", "INTEGER");
  await ensureColumn("expenses", "account_id", "INTEGER");
  await ensureColumn("expenses", "journal_entry_id", "INTEGER");
  // Cancelled sales and reversed payments (server/reversals.ts).
  await ensureColumn("water_sales", "void_reference", "TEXT");
  await ensureColumn("wifi_vouchers", "void_reference", "TEXT");
  // Wi-Fi packages. A voucher keeps the terms it was sold with; no data limit is stored as blank, and only vouchers sold by amount have a price per MB.
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS wifi_packages (id SERIAL PRIMARY KEY, name TEXT NOT NULL, price NUMERIC(14,2) NOT NULL, hours NUMERIC(10,2) NOT NULL, data_mb INTEGER, speed_mbps NUMERIC(8,2),
    devices INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, created_by TEXT, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_wifi_package_name ON wifi_packages (LOWER(name))`);
  await ensureColumn("wifi_vouchers", "package_id", "INTEGER");
  await ensureColumn("wifi_vouchers", "package_name", "TEXT");
  await ensureColumn("wifi_vouchers", "speed_mbps", "REAL");
  await sql.unsafe(`ALTER TABLE wifi_vouchers ALTER COLUMN data_mb DROP NOT NULL, ALTER COLUMN price_per_mb DROP NOT NULL`);
  await ensureColumn("rent_invoice_payments", "void_reference", "TEXT");
  await ensureColumn("rent_invoice_payments", "reversed_at", "BIGINT");
  await ensureColumn("rent_invoice_payments", "reversed_by", "TEXT");
  await ensureColumn("rent_invoice_payments", "reverse_reason", "TEXT");
  // ---- Hotel Shop (server/shop.ts). Stock, suppliers, purchase orders and goods receipts stay in Inventory and Purchasing. ----
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS shop_settings (id INTEGER PRIMARY KEY, data TEXT NOT NULL, updated_by TEXT, updated_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS shop_products (
    id SERIAL PRIMARY KEY, kind TEXT NOT NULL, inventory_item_id INTEGER UNIQUE, name TEXT NOT NULL, category TEXT NOT NULL,
    sku TEXT, barcode TEXT, price REAL NOT NULL, unit TEXT NOT NULL DEFAULT 'piece', cost REAL NOT NULL DEFAULT 0, description TEXT, image_url TEXT,
    online INTEGER NOT NULL DEFAULT 1, quick INTEGER NOT NULL DEFAULT 0, needs_file INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    created_by TEXT, created_at BIGINT NOT NULL, updated_by TEXT, updated_at BIGINT)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_products_barcode ON shop_products (barcode)`);
  await sql.unsafe(`CREATE UNIQUE INDEX IF NOT EXISTS uq_shop_products_sku ON shop_products (UPPER(sku))`);
  await sql.unsafe(`UPDATE inventory_items i SET barcode = p.barcode FROM shop_products p WHERE p.inventory_item_id = i.id AND i.barcode IS NULL AND p.barcode IS NOT NULL`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS shop_orders (
    id SERIAL PRIMARY KEY, order_no TEXT NOT NULL UNIQUE, token TEXT UNIQUE, client_key TEXT UNIQUE, channel TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'new',
    fulfilment TEXT NOT NULL DEFAULT 'counter', customer_type TEXT NOT NULL DEFAULT 'walk_in', customer_name TEXT, phone TEXT, email TEXT,
    booking_id INTEGER, room_name TEXT, subtotal REAL NOT NULL, delivery_fee REAL NOT NULL DEFAULT 0, total REAL NOT NULL,
    pay_choice TEXT, pay_status TEXT NOT NULL DEFAULT 'unpaid', pay_method TEXT, payment_reference TEXT, void_reference TEXT, tendered REAL, room_paid REAL NOT NULL DEFAULT 0,
    document_id INTEGER, journal_entry_id INTEGER, cost_note TEXT, note TEXT, cancel_reason TEXT, stage_by TEXT, stage_at BIGINT,
    sold_at BIGINT, sold_by TEXT, voided_at BIGINT, voided_by TEXT, void_reason TEXT, created_by TEXT, created_at BIGINT NOT NULL)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_shop_orders_sold ON shop_orders (sold_at)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_shop_orders_booking ON shop_orders (booking_id)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS shop_order_lines (
    id SERIAL PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE, product_id INTEGER NOT NULL REFERENCES shop_products(id),
    inventory_item_id INTEGER, store_id INTEGER, kind TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, unit TEXT NOT NULL,
    quantity REAL NOT NULL, unit_price REAL NOT NULL, amount REAL NOT NULL, unit_cost REAL NOT NULL DEFAULT 0, note TEXT)`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_shop_order_lines ON shop_order_lines (order_id)`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS shop_files (
    id SERIAL PRIMARY KEY, token TEXT NOT NULL UNIQUE, order_id INTEGER REFERENCES shop_orders(id) ON DELETE CASCADE, name TEXT NOT NULL, ext TEXT NOT NULL,
    size INTEGER NOT NULL, stored TEXT NOT NULL, created_at BIGINT NOT NULL, removed_at BIGINT)`);
  await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('shop_order', 'SHP', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  await sql`CREATE TABLE IF NOT EXISTS water_disconnect_notices (
    id SERIAL PRIMARY KEY, customer_id INTEGER NOT NULL, bill_id INTEGER NOT NULL UNIQUE, run_date TEXT NOT NULL,
    deposit_applied REAL NOT NULL DEFAULT 0, deposit_left REAL NOT NULL DEFAULT 0, deposit_required REAL NOT NULL DEFAULT 0,
    top_up REAL NOT NULL DEFAULT 0, balance_after REAL NOT NULL DEFAULT 0, payment_id INTEGER, journal_entry_id INTEGER,
    sms_status TEXT, email_status TEXT, created_at BIGINT NOT NULL)`;
  // Pump operator alerts: when "do not pump" was sent, and when "you can pump again" followed the payment.
  await ensureColumn("water_disconnect_notices", "pump_stop_at", "BIGINT");
  await ensureColumn("water_disconnect_notices", "pump_resume_at", "BIGINT");
  await sql`CREATE TABLE IF NOT EXISTS sms_log (
    id SERIAL PRIMARY KEY, created_at BIGINT NOT NULL, recipient TEXT, phone TEXT, message TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'Other',
    status TEXT NOT NULL, error TEXT, provider_status TEXT, cost TEXT, message_id TEXT)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_sms_log_created ON sms_log(created_at)`;
  await ensureColumn("settings", "water_deposit_bank_account_id", "INTEGER");
  await ensureColumn("settings", "meter_vision_provider", "TEXT");
  await ensureColumn("settings", "meter_vision_api_key", "TEXT");
  await ensureColumn("settings", "meter_vision_model", "TEXT");
  await ensureColumn("water_readings", "photo_url", "TEXT");
  await ensureColumn("water_readings", "photo_meter_number", "TEXT");
  await ensureColumn("water_readings", "photo_reading", "REAL");
  await ensureColumn("water_readings", "photo_meter_verified", "INTEGER");
  await ensureColumn("water_readings", "photo_confidence", "TEXT");
  await ensureColumn("water_readings", "updated_at", "BIGINT");
  // Water meters can be read any time, more than once a month: each reading is billed on its own.
  await sql`DO $$ DECLARE c text; BEGIN
    FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'water_readings'::regclass AND contype = 'u' LOOP
      EXECUTE format('ALTER TABLE water_readings DROP CONSTRAINT %I', c);
    END LOOP; END $$`;
  await sql`CREATE INDEX IF NOT EXISTS idx_water_readings_customer ON water_readings(customer_id, reading_date, id)`;
  await ensureColumn("tenancy_leases", "meter_number", "TEXT");
  await ensureColumn("meter_readings", "updated_at", "BIGINT");
  await ensureColumn("meter_readings", "invoice_id", "INTEGER");
  await ensureColumn("meter_readings", "photo_url", "TEXT");
  await ensureColumn("meter_readings", "photo_meter_number", "TEXT");
  await ensureColumn("meter_readings", "photo_reading", "REAL");
  await ensureColumn("meter_readings", "photo_meter_verified", "INTEGER");
  await ensureColumn("meter_readings", "photo_confidence", "TEXT");
  // Electricity meters follow the water rules: read any time, more than once a month, and a meter can be replaced.
  await ensureColumn("meter_readings", "meter_replaced", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("meter_readings", "old_meter_final", "REAL");
  await ensureColumn("meter_readings", "new_meter_start", "REAL");
  await sql`DO $$ DECLARE c text; BEGIN
    FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'meter_readings'::regclass AND contype = 'u' LOOP
      EXECUTE format('ALTER TABLE meter_readings DROP CONSTRAINT %I', c);
    END LOOP; END $$`;
  await sql`CREATE INDEX IF NOT EXISTS idx_meter_readings_lease ON meter_readings(lease_id, reading_date, id)`;
  await ensureColumn("rent_invoices", "invoice_kind", "TEXT NOT NULL DEFAULT 'rent'");
  await ensureColumn("rent_invoices", "meter_reading_id", "INTEGER");
  // A month can hold the rent invoice plus several electricity invoices (duplicate rent is refused when it is raised).
  await sql`ALTER TABLE rent_invoices DROP CONSTRAINT IF EXISTS rent_invoices_lease_id_period_month_key`;
  await ensureColumn("settings", "meter_bill_delay_hours", "INTEGER NOT NULL DEFAULT 24");
  await ensureColumn("settings", "meter_auto_billing_from", "BIGINT");
  await ensureColumn("settings", "electricity_due_days", "INTEGER NOT NULL DEFAULT 14");
  await ensureColumn("settings", "electricity_income_account_id", "INTEGER");
  await ensureColumn("settings", "electricity_sms", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("settings", "electricity_rate", "REAL NOT NULL DEFAULT 0");
  // SHPMS link — Seanes Homes PMS is the master for linked tenancies (see server/shpms.ts).
  await ensureColumn("tenants", "shpms_tenant_id", "INTEGER");
  await ensureColumn("shops", "shpms_unit_id", "INTEGER");
  await ensureColumn("tenancy_leases", "shpms_lease_id", "INTEGER");
  await ensureColumn("rent_invoices", "shpms_invoice_id", "INTEGER");
  await ensureColumn("rent_invoices", "shpms_status", "TEXT");
  await ensureColumn("rent_invoices", "split_json", "TEXT"); // what the invoice is made of: rent / other / deposit (server/rent-cash.ts)
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_tenancy_leases_shpms ON tenancy_leases(shpms_lease_id) WHERE shpms_lease_id IS NOT NULL`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_rent_invoices_shpms ON rent_invoices(shpms_invoice_id) WHERE shpms_invoice_id IS NOT NULL`;
  await sql`CREATE TABLE IF NOT EXISTS shpms_link (
    id INTEGER PRIMARY KEY DEFAULT 1, enabled INTEGER NOT NULL DEFAULT 0, base_url TEXT, secret TEXT,
    bank_account_id INTEGER, receivable_account_id INTEGER, rent_income_account_id INTEGER,
    other_income_account_id INTEGER, deposit_account_id INTEGER, last_snapshot_at BIGINT, updated_at BIGINT, updated_by TEXT)`;
  await ensureColumn("shpms_link", "unpaid_account_id", "INTEGER");
  await sql`INSERT INTO shpms_link (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
  await sql`CREATE TABLE IF NOT EXISTS shpms_events (
    id SERIAL PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, event_type TEXT NOT NULL, status TEXT NOT NULL,
    error TEXT, attempts INTEGER NOT NULL DEFAULT 1, payload_json TEXT, received_at BIGINT NOT NULL, processed_at BIGINT)`;
  await sql`CREATE TABLE IF NOT EXISTS shpms_declarations (
    id SERIAL PRIMARY KEY, shpms_declaration_id INTEGER NOT NULL UNIQUE, declaration_no TEXT, lease_id INTEGER NOT NULL,
    amount REAL NOT NULL, paid_on TEXT, method TEXT, reference TEXT, period_start TEXT, narrative TEXT,
    status TEXT NOT NULL DEFAULT 'declared', query_reason TEXT, confirmed_by TEXT, confirmed_at BIGINT, confirmed_in TEXT,
    payment_id INTEGER, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)`;
  await sql`CREATE TABLE IF NOT EXISTS shpms_payments (
    id SERIAL PRIMARY KEY, source TEXT NOT NULL, lease_id INTEGER NOT NULL, shpms_declaration_id INTEGER,
    shpms_receipt_id INTEGER, receipt_no TEXT, rent_invoice_id INTEGER, amount REAL NOT NULL, paid_on TEXT NOT NULL,
    payment_method TEXT, payment_reference TEXT, attempted_reference TEXT, bank_account_id INTEGER, journal_entry_id INTEGER,
    reversal_journal_id INTEGER, status TEXT NOT NULL DEFAULT 'pending', error TEXT, recorded_by TEXT, created_at BIGINT NOT NULL)`;
  await sql`CREATE TABLE IF NOT EXISTS shpms_credit_notes (
    id SERIAL PRIMARY KEY, shpms_credit_note_id INTEGER NOT NULL UNIQUE, rent_invoice_id INTEGER NOT NULL, amount REAL NOT NULL,
    journal_entry_id INTEGER, created_at BIGINT NOT NULL)`;
  await ensureColumn("shpms_payments", "allocation_json", "TEXT"); // what the payment covered (server/rent-cash.ts)
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS uq_shpms_payments_receipt ON shpms_payments(shpms_receipt_id) WHERE shpms_receipt_id IS NOT NULL`;
  // Auto-billing of saved meter readings starts from the first boot that has this feature —
  // older unbilled readings are never billed automatically (staff can still bill them by hand).
  await sql`UPDATE settings SET meter_auto_billing_from = ${Date.now()} WHERE meter_auto_billing_from IS NULL`;
  // In-app notifications (Owner/Director briefing + bell). One row per recipient.
  await sql`
CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'system',
  title TEXT NOT NULL,
  body TEXT,
  link_path TEXT,
  created_at BIGINT NOT NULL,
  read_at BIGINT
)`;
  await sql`CREATE INDEX IF NOT EXISTS notifications_user_created_idx ON notifications (user_id, created_at DESC)`;
  // Web Push: generated VAPID keys (per environment DB) and device subscriptions.
  await sql`CREATE TABLE IF NOT EXISTS app_keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)`;
  await sql`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created_at BIGINT NOT NULL
  )`;
  await sql`CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id)`;
  // Daily close report: one row per date once sent, so restarts never double-send.
  await sql`CREATE TABLE IF NOT EXISTS daily_report_log (
    report_date TEXT PRIMARY KEY,
    sent_at BIGINT NOT NULL,
    result TEXT
  )`;

  // Approval-workflow additions: standalone purchase orders now go through the same
  // draft -> pending_approval -> approved/rejected flow as requisitions.
  await ensureColumn("purchase_orders", "rejected_reason", "TEXT");
  await ensureColumn("purchase_orders", "cancelled_by", "TEXT");
  await ensureColumn("purchase_orders", "cancelled_at", "BIGINT");

  // Payment-gated booking confirmation: pending_payment status + override audit trail.
  await ensureColumn("accommodation_bookings", "overridden_by", "TEXT");
  await ensureColumn("accommodation_bookings", "overridden_at", "BIGINT");
  await ensureColumn("accommodation_bookings", "override_reason", "TEXT");
  await ensureColumn("accommodation_bookings", "id_overridden_by", "TEXT");
  await ensureColumn("accommodation_bookings", "out_overridden_by", "TEXT");
  await ensureColumn("accommodation_bookings", "out_overridden_at", "BIGINT");
  await ensureColumn("accommodation_bookings", "out_override_reason", "TEXT");
  await ensureColumn("accommodation_bookings", "id_overridden_at", "BIGINT");
  await ensureColumn("accommodation_bookings", "id_override_reason", "TEXT");
  await ensureColumn("facility_bookings", "overridden_by", "TEXT");
  await ensureColumn("facility_bookings", "overridden_at", "BIGINT");
  await ensureColumn("facility_bookings", "override_reason", "TEXT");

  // Attendance bulk-upload additions: fields captured by the Excel import that the
  // manual daily-entry screen doesn't need but the template/report expects.
  await ensureColumn("attendance_records", "shift_code", "TEXT");
  await ensureColumn("attendance_records", "overtime_hours", "REAL NOT NULL DEFAULT 0");
  await ensureColumn("attendance_records", "leave_type_id", "INTEGER");

  // ---- Backfill public_token for any pre-existing rows created before that column existed ----
  // (each row needs its OWN random token, so this can't be a single UPDATE ... SET public_token = <one value>).
  async function backfillPublicTokens(table: string) {
    const rows = await sql.unsafe(`SELECT id FROM ${table} WHERE public_token IS NULL`);
    for (const row of rows as unknown as { id: number }[]) {
      const token = randomBytes(16).toString("hex");
      await sql.unsafe(`UPDATE ${table} SET public_token = $1 WHERE id = $2`, [token, row.id]);
    }
  }
  await backfillPublicTokens("documents");
  await backfillPublicTokens("maintenance_issues");

  // ---- Seed a default settings row (idempotent) ----
  async function seedSettings() {
    const [{ c }] = await sql`SELECT COUNT(*)::int as c FROM settings`;
    if (c === 0) {
      await sql`INSERT INTO settings (hotel_name, hotel_address, hotel_phone, email_provider, invoices_enabled) VALUES ('The Chekata', 'Highway Hotel', '', '', 1)`;
    }
  }
  await seedSettings();

  // ---- Seed default Chart of Accounts, document sequences, and definition lists (idempotent) ----
  async function seedFinanceFoundations() {
    const [{ c: coaCount }] = await sql`SELECT COUNT(*)::int as c FROM chart_of_accounts`;
    if (coaCount === 0) {
      const now = Date.now();
      const defaults: { code: string; name: string; type: string }[] = [
        { code: "1000", name: "Cash on Hand", type: "asset" },
        { code: "1010", name: "Bank Account", type: "asset" },
        { code: "1200", name: "Accounts Receivable", type: "asset" },
        { code: "2000", name: "Accounts Payable", type: "liability" },
        { code: "2100", name: "VAT Payable", type: "liability" },
        { code: "3000", name: "Owner's Equity", type: "equity" },
        { code: "3900", name: "Retained Earnings", type: "equity" },
        { code: "4000", name: "Accommodation Revenue", type: "income" },
        { code: "4010", name: "Facilities & Conference Revenue", type: "income" },
        { code: "4020", name: "Movie Room Revenue", type: "income" },
        { code: "4030", name: "Bar & Restaurant Revenue", type: "income" },
        { code: "5000", name: "Staff Salaries & Wages", type: "expense" },
        { code: "5100", name: "Utilities Expense", type: "expense" },
        { code: "5200", name: "Maintenance & Repairs Expense", type: "expense" },
        { code: "5300", name: "General & Administrative Expense", type: "expense" },
        { code: "5400", name: "Bank Charges", type: "expense" },
      ];
      for (const acc of defaults) {
        await sql`INSERT INTO chart_of_accounts (code, name, type, active, is_system, created_at) VALUES (${acc.code}, ${acc.name}, ${acc.type}, 1, 1, ${now})`;
      }
    }

    const [{ c: seqCount }] = await sql`SELECT COUNT(*)::int as c FROM document_sequences`;
    if (seqCount === 0) {
      await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('journal_entry', 'JE', 1, 6)`;
      await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('payment_voucher', 'PV', 1, 6)`;
    }

    const [{ c: listCount }] = await sql`SELECT COUNT(*)::int as c FROM definition_lists`;
    if (listCount === 0) {
      const listDefs: { key: string; label: string; items: { code: string; label: string }[] }[] = [
        {
          key: "attendance_status",
          label: "Attendance Status",
          items: [
            { code: "present", label: "Present" },
            { code: "absent", label: "Absent" },
            { code: "leave", label: "Leave" },
            { code: "public_holiday", label: "Public Holiday" },
            { code: "rest_day", label: "Rest Day" },
          ],
        },
        {
          key: "shift_code",
          label: "Shift Code",
          items: [
            { code: "D", label: "Day" },
            { code: "N", label: "Night" },
            { code: "OFF", label: "Off Day" },
          ],
        },
        {
          key: "leave_type",
          label: "Leave Type",
          items: [
            { code: "annual_leave", label: "Annual Leave" },
            { code: "sick_leave", label: "Sick Leave" },
            { code: "compassionate_leave", label: "Compassionate Leave" },
            { code: "unpaid_leave", label: "Unpaid Leave" },
          ],
        },
      ];
      for (const list of listDefs) {
        const [{ id: listId }] = await sql`INSERT INTO definition_lists (list_key, label, is_system) VALUES (${list.key}, ${list.label}, 1) RETURNING id`;
        let sortOrder = 0;
        for (const item of list.items) {
          await sql`INSERT INTO definition_list_items (list_id, code, label, sort_order, active) VALUES (${listId}, ${item.code}, ${item.label}, ${sortOrder}, 1)`;
          sortOrder += 1;
        }
      }
    }
  }
  await seedFinanceFoundations();

  // ---- Seed Phase 2 (Inventory/Purchasing/Internal Requisitions) foundations ----
  // Per-row ON CONFLICT DO NOTHING rather than a whole-table count===0 gate, since
  // installs that already ran seedFinanceFoundations() must still pick up these new
  // chart-of-accounts/document-sequence/definition-list rows on upgrade.
  async function seedPhase2Foundations() {
    const now = Date.now();
    const coaDefaults: { code: string; name: string; type: string }[] = [
      { code: "1300", name: "Inventory - Stores", type: "asset" },
      { code: "5210", name: "Supplies & Consumables Expense", type: "expense" },
      { code: "1220", name: "Input VAT Claimable", type: "asset" },
      { code: "5220", name: "Purchase Price Differences", type: "expense" },
      { code: "5230", name: "Stock Adjustment Gain/Loss", type: "expense" },
    ];
    for (const acc of coaDefaults) {
      await sql`INSERT INTO chart_of_accounts (code, name, type, active, is_system, created_at) VALUES (${acc.code}, ${acc.name}, ${acc.type}, 1, 1, ${now}) ON CONFLICT (code) DO NOTHING`;
    }

    const seqDefaults: { key: string; prefix: string }[] = [
      { key: "purchase_requisition", prefix: "PR" },
      { key: "purchase_order", prefix: "PO" },
      { key: "internal_requisition", prefix: "IR" },
      { key: "goods_receipt", prefix: "GRN" },
      { key: "supplier_bill", prefix: "BILL" },
      { key: "picking_slip", prefix: "PS" },
      { key: "supplier_return", prefix: "RTS" },
      { key: "supplier_credit", prefix: "SCN" },
    ];
    for (const seq of seqDefaults) {
      await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES (${seq.key}, ${seq.prefix}, 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
    }
    // Requisitions approved before picking slips existed get theirs now.
    for (const r of await sql`SELECT id, store_id FROM internal_requisitions r WHERE status = 'approved' AND NOT EXISTS (SELECT 1 FROM picking_slips p WHERE p.requisition_id = r.id AND p.status = 'waiting') ORDER BY id` as any[]) await sql.begin((tx: any) => openSlip(tx, r.id, r.store_id));

    const listDefs: { key: string; label: string; items: { code: string; label: string }[] }[] = [
      {
        key: "inventory_category",
        label: "Inventory Category",
        items: [
          { code: "consumables", label: "Consumables" },
          { code: "spare_parts", label: "Spare Parts" },
          { code: "tools_equipment", label: "Tools & Equipment" },
          { code: "stationery", label: "Stationery" },
          { code: "cleaning_supplies", label: "Cleaning Supplies" },
        ],
      },
      {
        key: "unit_of_measure",
        label: "Unit of Measure",
        items: [
          { code: "pcs", label: "Pieces" },
          { code: "kg", label: "Kilograms" },
          { code: "litre", label: "Litres" },
          { code: "box", label: "Box" },
          { code: "carton", label: "Carton" },
          { code: "roll", label: "Roll" },
          { code: "set", label: "Set" },
        ],
      },
      {
        key: "store_type",
        label: "Store Type",
        items: [
          { code: "main", label: "Main store" },
          { code: "shop", label: "Shop" },
          { code: "kitchen", label: "Kitchen" },
          { code: "bar", label: "Bar" },
          { code: "housekeeping", label: "Housekeeping" },
          { code: "maintenance", label: "Maintenance" },
        ],
      },
      {
        key: "supplier_category",
        label: "Supplier Category",
        items: [
          { code: "food", label: "Food & Beverage" },
          { code: "housekeeping", label: "Housekeeping & Linen" },
          { code: "maintenance", label: "Maintenance & Hardware" },
          { code: "stationery", label: "Stationery & IT" },
          { code: "utilities", label: "Utilities" },
          { code: "services", label: "Professional Services" },
          { code: "transport", label: "Transport" },
        ],
      },
      {
        key: "cost_centre",
        label: "Cost Centre",
        items: [
          { code: "administration", label: "Administration" },
          { code: "rooms", label: "Rooms & Housekeeping" },
          { code: "kitchen", label: "Kitchen & Restaurant" },
          { code: "bar", label: "Bar" },
          { code: "hotel_shop", label: "Hotel Shop" },
          { code: "maintenance", label: "Maintenance" },
        ],
      },
      { key: "hall_layout", label: "Hall Layout", items: [["theatre", "Theatre (rows of chairs)"], ["classroom", "Classroom (tables and chairs)"], ["u_shape", "U-shape"], ["boardroom", "Boardroom"], ["banquet", "Banquet (round tables)"], ["cocktail", "Cocktail (standing)"]].map(([code, label]) => ({ code, label })) },
      { key: "event_equipment", label: "Event Equipment", items: [["projector", "Projector and screen"], ["microphone", "Microphone"], ["speakers", "Speakers"], ["flip_chart", "Flip chart and markers"], ["extension", "Extension cable"], ["podium", "Podium"], ["water", "Drinking water"], ["notepads", "Notepads and pens"]].map(([code, label]) => ({ code, label })) },
      { key: "booking_site", label: "Booking Site", items: [["booking_com", "Booking.com"], ["airbnb", "Airbnb"]].map(([code, label]) => ({ code, label })) },
      { key: "waste_reason", label: "Waste Reason", items: [["spoiled", "Spoiled or expired"], ["spilled", "Spilled"], ["broken", "Broken"], ["burnt", "Burnt or overcooked"], ["wrong", "Wrong order"], ["returned", "Returned by guest"], ["other", "Other"]].map(([code, label]) => ({ code, label })) },
      { key: "handover_department", label: "Handover Department", items: [["front_office", "Front office"], ["kitchen", "Kitchen"], ["service", "Bar and restaurant"], ["housekeeping", "Housekeeping"], ["security", "Security"], ["maintenance", "Maintenance"]].map(([code, label]) => ({ code, label })) },
      { key: "incident_kind", label: "Incident Kind", items: [["theft", "Theft or loss"], ["injury", "Injury or illness"], ["damage", "Damage"], ["fire", "Fire"], ["fight", "Fight or disturbance"], ["safety", "Safety risk"], ["other", "Other"]].map(([code, label]) => ({ code, label })) },
      { key: "event_team", label: "Event Team", items: [["everyone", "Everyone"], ["kitchen", "Kitchen"], ["waiters", "Waiters"], ["housekeeping", "Housekeeping"], ["front_office", "Front office"], ["maintenance", "Maintenance"]].map(([code, label]) => ({ code, label })) },
    ];
    for (const list of listDefs) {
      const existing = await sql`SELECT id FROM definition_lists WHERE list_key = ${list.key}`;
      let listId: number;
      if (existing.length === 0) {
        const [{ id }] = await sql`INSERT INTO definition_lists (list_key, label, is_system) VALUES (${list.key}, ${list.label}, 1) RETURNING id`;
        listId = id;
      } else {
        listId = (existing[0] as { id: number }).id;
      }
      const [{ c: itemCount }] = await sql`SELECT COUNT(*)::int as c FROM definition_list_items WHERE list_id = ${listId}`;
      if (itemCount === 0) {
        let sortOrder = 0;
        for (const item of list.items) {
          await sql`INSERT INTO definition_list_items (list_id, code, label, sort_order, active) VALUES (${listId}, ${item.code}, ${item.label}, ${sortOrder}, 1)`;
          sortOrder += 1;
        }
      }
    }
  }
  await seedPhase2Foundations();

  // ---- Phase 3: Tenants + F&B Costing foundational data (idempotent) ----
  async function seedPhase3Foundations() {
    const now = Date.now();
    const coaDefaults: { code: string; name: string; type: string }[] = [
      { code: "1210", name: "Tenant Rent Receivable", type: "asset" },
      { code: "4040", name: "Rental Income", type: "income" },
    ];
    for (const acc of coaDefaults) {
      await sql`INSERT INTO chart_of_accounts (code, name, type, active, is_system, created_at) VALUES (${acc.code}, ${acc.name}, ${acc.type}, 1, 1, ${now}) ON CONFLICT (code) DO NOTHING`;
    }
    await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('rent_invoice', 'RENT', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;
  }
  await seedPhase3Foundations();
  // Rent invoiced but not yet paid sits here until the money arrives (server/rent-cash.ts). Editable in Tenants → SHPMS link.
  if ((await sql`SELECT 1 FROM shpms_link WHERE id = 1 AND unpaid_account_id IS NULL`).length) {
    await sql`INSERT INTO chart_of_accounts (code, name, type, active, is_system, created_at) VALUES ('2160', 'Rent Invoiced, Not Yet Paid', 'liability', 1, 1, ${Date.now()}) ON CONFLICT (code) DO NOTHING`;
    await sql`UPDATE shpms_link SET unpaid_account_id = (SELECT id FROM chart_of_accounts WHERE code = '2160' AND type = 'liability') WHERE id = 1`;
  }

  // ---- Phase 4: HR & Payroll foundational data (idempotent) ----
  // Chart-of-accounts codes for payroll postings, the payroll_run document
  // sequence, statutory rate rows (Sept 2026 Kenyan rates — KRA/RSM/SmartHR/PayKenya,
  // see PHASE4_IMPLEMENTATION_PLAN.md for sources), default PAYE bands, and a
  // starter set of leave types. All editable afterwards from the Payroll/Leave screens.
  async function seedPhase4Foundations() {
    const now = Date.now();
    const coaDefaults: { code: string; name: string; type: string }[] = [
      { code: "5010", name: "Employer NSSF Contributions", type: "expense" },
      { code: "5020", name: "Employer Housing Levy Contributions", type: "expense" },
      { code: "2200", name: "PAYE Payable", type: "liability" },
      { code: "2210", name: "NSSF Payable", type: "liability" },
      { code: "2220", name: "SHIF Payable", type: "liability" },
      { code: "2230", name: "Housing Levy Payable", type: "liability" },
      { code: "2240", name: "Net Salaries Payable", type: "liability" },
    ];
    for (const acc of coaDefaults) {
      await sql`INSERT INTO chart_of_accounts (code, name, type, active, is_system, created_at) VALUES (${acc.code}, ${acc.name}, ${acc.type}, 1, 1, ${now}) ON CONFLICT (code) DO NOTHING`;
    }
    await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('payroll_run', 'PAY', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;

    const [{ c: rateCount }] = await sql`SELECT COUNT(*)::int as c FROM statutory_rate_tables`;
    if (rateCount === 0) {
      const rates: { key: string; label: string; ratePercent: number; lowerLimit?: number; upperLimit?: number }[] = [
        { key: "nssf_employee", label: "NSSF — Employee (6%, capped)", ratePercent: 6, lowerLimit: 9000, upperLimit: 108000 },
        { key: "nssf_employer", label: "NSSF — Employer (6%, capped)", ratePercent: 6, lowerLimit: 9000, upperLimit: 108000 },
        { key: "shif_employee", label: "SHIF — Employee (2.75% of gross, no cap)", ratePercent: 2.75 },
        { key: "housing_levy_employee", label: "Affordable Housing Levy — Employee (1.5%)", ratePercent: 1.5 },
        { key: "housing_levy_employer", label: "Affordable Housing Levy — Employer (1.5%)", ratePercent: 1.5 },
      ];
      for (const r of rates) {
        await sql`INSERT INTO statutory_rate_tables (key, label, rate_percent, lower_limit, upper_limit, active, updated_at) VALUES (${r.key}, ${r.label}, ${r.ratePercent}, ${r.lowerLimit ?? null}, ${r.upperLimit ?? null}, 1, ${now}) ON CONFLICT (key) DO NOTHING`;
      }
    }

    const [{ c: bandCount }] = await sql`SELECT COUNT(*)::int as c FROM paye_bands`;
    if (bandCount === 0) {
      // Kenya PAYE bands per KRA (Finance Act 2023), confirmed current as of Aug 2026.
      const bands: { from: number; to: number | null; rate: number; order: number }[] = [
        { from: 0, to: 24000, rate: 10, order: 0 },
        { from: 24000, to: 32333, rate: 25, order: 1 },
        { from: 32333, to: 500000, rate: 30, order: 2 },
        { from: 500000, to: 800000, rate: 32.5, order: 3 },
        { from: 800000, to: null, rate: 35, order: 4 },
      ];
      for (const b of bands) {
        await sql`INSERT INTO paye_bands (band_from, band_to, rate_percent, sort_order) VALUES (${b.from}, ${b.to}, ${b.rate}, ${b.order})`;
      }
    }

    const [{ c: leaveTypeCount }] = await sql`SELECT COUNT(*)::int as c FROM leave_types`;
    if (leaveTypeCount === 0) {
      const types: { name: string; days: number; paid: number }[] = [
        { name: "Annual Leave", days: 21, paid: 1 },
        { name: "Sick Leave", days: 14, paid: 1 },
        { name: "Compassionate Leave", days: 3, paid: 1 },
        { name: "Unpaid Leave", days: 0, paid: 0 },
      ];
      for (const t of types) {
        await sql`INSERT INTO leave_types (name, entitlement_days_per_year, accrual_method, is_paid, active) VALUES (${t.name}, ${t.days}, 'annual', ${t.paid}, 1) ON CONFLICT (name) DO NOTHING`;
      }
    }
  }
  await seedPhase4Foundations();

  async function seedPhase5Foundations() {
    // Income streams for Budgeting: a fully admin-editable definition list
    // (System Administration → Definitions), not a hardcoded enum. Seeded
    // with a starter set that can be added to, renamed, or deactivated at
    // any time without a code change.
    let [incomeStreamList] = await sql<{ id: number }[]>`SELECT id FROM definition_lists WHERE list_key = 'income_stream'`;
    if (!incomeStreamList) {
      [incomeStreamList] = await sql<{ id: number }[]>`
        INSERT INTO definition_lists (list_key, label, description, is_system)
        VALUES ('income_stream', 'Income Streams', 'Revenue categories used for Budgeting (actual-vs-budget variance)', 1)
        RETURNING id`;
    }
    const [{ c: streamItemCount }] = await sql`SELECT COUNT(*)::int as c FROM definition_list_items WHERE list_id = ${incomeStreamList.id}`;
    if (streamItemCount === 0) {
      const streams: { code: string; label: string }[] = [
        { code: "accommodation", label: "Accommodation" },
        { code: "bar", label: "Bar" },
        { code: "restaurant", label: "Restaurant" },
        { code: "conference", label: "Conference" },
        { code: "special_events", label: "Special Events" },
        { code: "movie_seats", label: "Movie Seats" },
        { code: "shop_rentals", label: "Shop Rentals" },
        { code: "wifi_hotspot", label: "WiFi Hotspot" },
        { code: "water_sales", label: "Water Sales" },
        { code: "other", label: "Other" },
      ];
      for (let i = 0; i < streams.length; i++) {
        const s = streams[i];
        await sql`INSERT INTO definition_list_items (list_id, code, label, sort_order, active) VALUES (${incomeStreamList.id}, ${s.code}, ${s.label}, ${i}, 1)`;
      }
    }

    // Today reports these on their own, so budgets do too. A name someone has changed stays.
    for (const [code, label] of [["water_bills", "Metered Water Bills"], ["hotel_shop", "Hotel Shop"]])
      await sql`INSERT INTO definition_list_items (list_id, code, label, sort_order, active) SELECT ${incomeStreamList.id}::int, ${code}::text, ${label}::text, COALESCE(MAX(sort_order), 0) + 1, 1
        FROM definition_list_items WHERE list_id = ${incomeStreamList.id} HAVING COUNT(*) FILTER (WHERE code = ${code}) = 0`;
    await sql`UPDATE definition_list_items SET label = 'Shop Rent & Electricity' WHERE list_id = ${incomeStreamList.id} AND code = 'shop_rentals' AND label = 'Shop Rentals'`;

    const [{ c: categoryCount }] = await sql`SELECT COUNT(*)::int as c FROM asset_categories`;
    if (categoryCount === 0) {
      const categories: { name: string; months: number }[] = [
        { name: "Vehicles", months: 60 },
        { name: "IT Equipment", months: 36 },
        { name: "CCTV", months: 60 },
        { name: "Furniture", months: 84 },
      ];
      for (const c of categories) {
        await sql`INSERT INTO asset_categories (name, default_useful_life_months, default_depreciation_method, active) VALUES (${c.name}, ${c.months}, 'straight_line', 1) ON CONFLICT (name) DO NOTHING`;
      }
    }
    await sql`INSERT INTO document_sequences (sequence_key, prefix, next_number, pad_length) VALUES ('asset', 'AST', 1, 6) ON CONFLICT (sequence_key) DO NOTHING`;

    const depreciationCoaDefaults: { code: string; name: string; type: string }[] = [
      { code: "6100", name: "Depreciation Expense", type: "expense" },
      { code: "1600", name: "Accumulated Depreciation", type: "asset" },
      { code: "1500", name: "Fixed Assets at Cost", type: "asset" },
      { code: "6110", name: "Gain or Loss on Asset Disposal", type: "expense" },
      { code: "1230", name: "Staff Advances", type: "asset" },
      { code: "2990", name: "Integrity Suspense", type: "liability" },
    ];
    for (const acc of depreciationCoaDefaults) {
      await sql`INSERT INTO chart_of_accounts (code, name, type, active, is_system, created_at) VALUES (${acc.code}, ${acc.name}, ${acc.type}, 1, 1, ${Date.now()}) ON CONFLICT (code) DO NOTHING`;
    }
  }
  await seedPhase5Foundations();
  // Once only, when the GL account card arrives: usual categories for the app's own accounts. Nothing here changes what can be posted.
  if (!glOld) {
    const cats: [string, string[]][] = [["Cash and bank", ["1000", "1010"]], ["Receivables", ["1200", "1210"]], ["Other current assets", ["1220"]], ["Inventory", ["1300"]], ["Accumulated depreciation", ["1600"]], ["Payables", ["2000"]], ["Taxes payable", ["2100"]], ["Other current liabilities", ["2160"]], ["Payroll liabilities", ["2200", "2210", "2220", "2230", "2240"]],
      ["Capital", ["3000"]], ["Retained earnings", ["3900"]], ["Rooms", ["4000"]], ["Events and facilities", ["4010", "4020"]], ["Food and beverage", ["4030"]], ["Rent", ["4040"]], ["Payroll costs", ["5000", "5010", "5020"]], ["Utilities", ["5100"]], ["Repairs and maintenance", ["5200"]], ["Supplies", ["5210"]], ["Cost of sales", ["5220", "5230"]], ["Administration", ["5300"]], ["Finance costs", ["5400"]], ["Depreciation", ["6100"]]];
    for (const [category, codes] of cats) await sql`UPDATE chart_of_accounts SET category = ${category} WHERE code IN ${sql(codes)} AND is_system = 1`;
    const subs: [string, string[]][] = [["bank", ["1000", "1010"]], ["customers", ["1200"]], ["tenants", ["1210", "2160"]], ["vat", ["1220", "2100"]], ["stock", ["1300"]], ["assets", ["1600"]], ["suppliers", ["2000"]], ["payroll", ["2200", "2210", "2220", "2230", "2240"]]];
    for (const [sub, codes] of subs) await sql`UPDATE chart_of_accounts SET subledger = ${sub} WHERE code IN ${sql(codes)} AND is_system = 1`;
    await sql`UPDATE chart_of_accounts SET normal_balance = 'credit' WHERE code = '1600' AND is_system = 1`;
  }

  // ---- Seed default rooms & facilities to match The Chekata's layout (idempotent) ----
  async function seed() {
    const [{ c: roomCount }] = await sql`SELECT COUNT(*)::int as c FROM rooms`;
    if (roomCount === 0) {
      for (let i = 1; i <= 8; i++) {
        await sql`INSERT INTO rooms (name, type, rate, status) VALUES (${`Standard ${i}`}, 'standard', 4500, 'available')`;
      }
      for (let i = 1; i <= 2; i++) {
        await sql`INSERT INTO rooms (name, type, rate, status) VALUES (${`Executive ${i}`}, 'executive', 9000, 'available')`;
      }
    }
    const [{ c: facilityCount }] = await sql`SELECT COUNT(*)::int as c FROM facilities`;
    if (facilityCount === 0) {
      await sql`INSERT INTO facilities (name, rate_type, rate, capacity, active) VALUES ('Conference Hall', 'daily', 25000, 80, 1)`;
      await sql`INSERT INTO facilities (name, rate_type, rate, capacity, active) VALUES ('Movie Room', 'hourly', 1500, 30, 1)`;
    }
  }
  await seed();

  // ---- Seed a default administrator if the users table is empty (idempotent) ----
  // This guarantees the app is always reachable after a fresh database (e.g. a
  // clean deploy, or a fresh Postgres database) instead of locking everyone out.
  async function seedDefaultAdmin() {
    const [{ c }] = await sql`SELECT COUNT(*)::int as c FROM users`;
    if (c === 0) {
      const defaultPassword = process.env.DEFAULT_ADMIN_PASSWORD || "admin123";
      const hash = bcrypt.hashSync(defaultPassword, 10);
      const allPermissions = JSON.stringify(MODULE_KEYS);
      await sql`INSERT INTO users (username, password_hash, full_name, is_admin, permissions, can_edit_movie_bookings, can_manage_tables_list, can_manage_menu_items_list, can_close_maintenance_issues, can_adjust_inventory, active, created_at) VALUES ('admin', ${hash}, 'Administrator', 1, ${allPermissions}, 1, 1, 1, 1, 1, 1, ${Date.now()})`;
      console.log(
        `[storage] No users found — created default administrator (username: admin, password: ${defaultPassword}). Change this password after first login.`,
      );
    }
  }
  await seedDefaultAdmin();

  // Look-ups made on almost every screen.
  for (const [t, c] of [["journal_entry_lines", "journal_entry_id"], ["journal_entry_lines", "account_id"], ["journal_entries", "source_module, source_id"], ["stock_ledger", "item_id, store_id"], ["purchase_requisition_lines", "requisition_id"],
    ["internal_requisition_lines", "requisition_id"], ["temporary_labor_requisition_lines", "requisition_id"], ["loan_returns", "requisition_line_id"], ["order_items", "order_id"], ["orders", "customer_id"], ["documents", "category, source_id"],
    ["accommodation_bookings", "room_id"], ["movie_seat_bookings", "show_id"], ["rent_invoices", "lease_id"], ["rent_invoice_payments", "invoice_id"], ["water_bills", "customer_id"], ["water_bill_payments", "customer_id"], ["online_payments", "target_ref"], ["payroll_lines", "payroll_run_id"]])
    await sql.unsafe(`CREATE INDEX IF NOT EXISTS ix_${t}_${c.replace(", ", "_")} ON ${t} (${c})`);
  await sql`CREATE TABLE IF NOT EXISTS app_migrations (key TEXT PRIMARY KEY, run_at BIGINT NOT NULL)`;
  // The same structure in Live and Test, so a copy of Live always fits. These four came with the tables but not in an older database.
  for (const [t, c] of [["attendance_records", "staff_id, date"], ["leave_balances", "staff_id, leave_type_id, year"], ["budget_lines", "month, income_stream_code"], ["asset_depreciation_schedules", "asset_id, period_month"]]) {
    const [has] = await sql`SELECT 1 FROM pg_constraint WHERE conrelid = ${t}::regclass AND contype = 'u' AND pg_get_constraintdef(oid) = ${`UNIQUE (${c})`}`;
    if (has) continue;
    const [twice] = await sql.unsafe(`SELECT 1 FROM ${t} GROUP BY ${c} HAVING count(*) > 1 LIMIT 1`);
    if (twice) console.error(`[storage] ${t} holds the same ${c} twice; its rule was not added.`);
    else await sql.unsafe(`ALTER TABLE ${t} ADD UNIQUE (${c})`);
  }
  await sql`ALTER TABLE settings ALTER COLUMN water_reminder_enabled SET DEFAULT 0`;
}

/** Starter roles, with nobody in them. Added once: a role that is later renamed or deleted never comes back. */
async function seedRoles(sql: any) {
  const [seeded] = await sql`SELECT 1 FROM access_changes WHERE target = 'starter-roles' LIMIT 1`;
  if (seeded) return;
  const STARTER: [string, string, string, string][] = [
    ["FRONTDSK", "Front desk", "Bookings, check-in and check-out", "GEN002 GEN003 GEN004 ACC001 ACC002 ACC003 ACC004 ACC005 ACC010 EVT001 EVT002 EVT003"],
    ["SHOPCASH", "Shop cashier", "Shop till, online orders and past sales", "GEN002 HSH001 HSH003 HSH004 HSH005 HSH006"],
    ["METERRDR", "Meter reader", "Water and electricity readings", "MTR001 MTR002 MTR003"],
    ["STOREKPR", "Storekeeper", "Picking, receiving and stock", "GEN002 REQ001 REQ004 REQ005 REQ007 REQ008 PUR009 PUR010 INV001 INV002 INV004 INV006 INV007"],
    ["HOUSEKPR", "Housekeeper", "Room cleaning, laundry and stock requests", "GEN002 HSK001 HSK002 HSK003 HSK004 HSK005 HSK006 HSK007 REQ001 REQ002"],
    ["ACCOUNTS", "Accounts", "Daily accounting, bills and payments", "GEN002 FIN001 FIN004 FIN006 FIN008 FIN011 FIN012 FIN013 FIN014 FIN018 FIN019 FIN023 FIN024 FIN026 FIN032"],
  ];
  await sql.begin(async (tx: any) => {
    for (const [code, name, description, list] of STARTER) {
      const [made] = await tx`INSERT INTO roles (code, name, description) VALUES (${code}, ${name}, ${description}) ON CONFLICT DO NOTHING RETURNING id`;
      if (made) for (const p of list.split(" ")) await tx`INSERT INTO role_permissions (role_code, permission_code) VALUES (${code}, ${p})`;
    }
    await tx`INSERT INTO access_changes (at, changed_by, target, code, change) VALUES (${Date.now()}, 'System', 'starter-roles', '-', 'added')`;
  });
}

export const schemaReady = (async () => {
  await bootstrapSchema(liveSql);
  if (testSql) {
    try {
      await bootstrapSchema(testSql);
    } catch (err) {
      // Non-fatal: Test is a bonus environment. A broken/unreachable Test
      // database must never take Live down at startup.
      console.error("[storage] Failed to bootstrap the TEST database schema (Test environment may be unavailable):", err);
    }
  }
})().catch((err) => {
  console.error("[storage] Failed to bootstrap schema:", err);
  throw err;
});

// Minimal identity shape the approval-matrix identity guard needs from the acting user.
export interface ApprovalActor { id: number; isAdmin: number; }

const newTicketCode = () => Array.from({ length: 10 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[randomInt(31)]).join("");
const seatTaken = (seat: string) => (e: any): never => { throw (e?.code ?? e?.cause?.code) === "23505" ? Object.assign(new Error(`${seat} has just been taken. Please choose another seat.`), { status: 409 }) : e; };

export interface IStorage {
  // Rooms
  listRooms(): Promise<Room[]>;
  getRoom(id: number): Promise<Room | undefined>;
  createRoom(data: InsertRoom): Promise<Room>;
  updateRoom(id: number, data: Partial<InsertRoom>): Promise<Room | undefined>;
  deleteRoom(id: number): Promise<{ changes: number }>;

  // Accommodation bookings
  listAccommodationBookings(): Promise<AccommodationBooking[]>;
  getAccommodationBooking(id: number): Promise<AccommodationBooking | undefined>;
  createAccommodationBooking(data: InsertAccommodationBooking): Promise<AccommodationBooking>;
  updateAccommodationBooking(id: number, data: Partial<InsertAccommodationBooking>): Promise<AccommodationBooking | undefined>;
  deleteAccommodationBooking(id: number): Promise<{ changes: number }>;

  // Facilities
  listFacilities(): Promise<Facility[]>;
  getFacility(id: number): Promise<Facility | undefined>;
  createFacility(data: InsertFacility): Promise<Facility>;
  updateFacility(id: number, data: Partial<InsertFacility>): Promise<Facility | undefined>;
  deleteFacility(id: number): Promise<{ changes: number }>;

  // Facility bookings
  listFacilityBookings(): Promise<FacilityBooking[]>;
  getFacilityBooking(id: number): Promise<FacilityBooking | undefined>;
  createFacilityBooking(data: InsertFacilityBooking): Promise<FacilityBooking>;
  updateFacilityBooking(id: number, data: Partial<InsertFacilityBooking>): Promise<FacilityBooking | undefined>;
  deleteFacilityBooking(id: number): Promise<{ changes: number }>;

  // Movie shows
  listMovieShows(): Promise<MovieShow[]>;
  getMovieShow(id: number): Promise<MovieShow | undefined>;
  createMovieShow(data: InsertMovieShow): Promise<MovieShow>;
  updateMovieShow(id: number, data: Partial<InsertMovieShow>): Promise<MovieShow | undefined>;
  deleteMovieShow(id: number): Promise<{ changes: number }>;

  // Movie seat bookings
  listMovieSeatBookings(): Promise<MovieSeatBooking[]>;
  getMovieSeatBooking(id: number): Promise<MovieSeatBooking | undefined>;
  listMovieSeatBookingsByRef(bookingRef: string): Promise<MovieSeatBooking[]>;
  createMovieSeatBooking(data: InsertMovieSeatBooking): Promise<MovieSeatBooking>;
  updateMovieSeatBooking(id: number, data: Partial<InsertMovieSeatBooking>): Promise<MovieSeatBooking | undefined>;
  deleteMovieSeatBooking(id: number): Promise<{ changes: number }>;

  // Menu items
  listMenuItems(): Promise<MenuItem[]>;
  createMenuItem(data: InsertMenuItem): Promise<MenuItem>;
  updateMenuItem(id: number, data: Partial<InsertMenuItem>): Promise<MenuItem | undefined>;
  deleteMenuItem(id: number): Promise<{ changes: number }>;

  // Orders + items
  listOrders(): Promise<Order[]>;
  getOrder(id: number): Promise<Order | undefined>;
  createOrder(data: InsertOrder): Promise<Order>;
  updateOrder(id: number, data: Partial<InsertOrder>): Promise<Order | undefined>;
  deleteOrder(id: number): Promise<{ changes: number }>;
  listOrderItems(orderId: number): Promise<OrderItem[]>;
  getOrderItem(id: number): Promise<OrderItem | undefined>;
  createOrderItem(data: InsertOrderItem): Promise<OrderItem>;
  deleteOrderItem(id: number): Promise<{ changes: number }>;

  // Staff
  listStaff(): Promise<Staff[]>;
  getStaff(id: number): Promise<Staff | undefined>;
  createStaff(data: InsertStaff): Promise<Staff>;
  updateStaff(id: number, data: Partial<InsertStaff>): Promise<Staff | undefined>;
  deleteStaff(id: number): Promise<{ changes: number }>;

  // Attendance (Phase 4)
  listAttendanceRecords(filters?: { staffId?: number; from?: string; to?: string }): Promise<AttendanceRecord[]>;
  upsertAttendanceRecord(data: InsertAttendanceRecord): Promise<AttendanceRecord>;
  deleteAttendanceRecord(id: number): Promise<{ changes: number }>;

  // Leave (Phase 4)
  listLeaveTypes(): Promise<LeaveType[]>;
  createLeaveType(data: InsertLeaveType): Promise<LeaveType>;
  updateLeaveType(id: number, data: Partial<InsertLeaveType>): Promise<LeaveType | undefined>;
  deleteLeaveType(id: number): Promise<{ changes: number }>;
  listLeaveRequests(staffId?: number): Promise<LeaveRequest[]>;
  getLeaveRequest(id: number): Promise<LeaveRequest | undefined>;
  createLeaveRequest(data: InsertLeaveRequest): Promise<LeaveRequest>;
  reviewLeaveRequest(id: number, actor: ApprovalActor, reviewedBy: string): Promise<LeaveRequest | undefined>;
  decideLeaveRequest(id: number, actor: ApprovalActor, status: "approved" | "rejected", decidedBy: string, reason?: string): Promise<LeaveRequest | undefined>;
  cancelLeaveRequest(id: number, reason: string): Promise<LeaveRequest | undefined>;
  listLeaveBalances(staffId?: number, year?: number): Promise<LeaveBalance[]>;
  upsertLeaveBalance(data: InsertLeaveBalance): Promise<LeaveBalance>;

  // Payroll (Phase 4)
  listStatutoryRates(): Promise<StatutoryRateTable[]>;
  updateStatutoryRate(id: number, data: Partial<InsertStatutoryRateTable>): Promise<StatutoryRateTable | undefined>;
  listPayeBands(): Promise<PayeBand[]>;
  createPayeBand(data: InsertPayeBand): Promise<PayeBand>;
  updatePayeBand(id: number, data: Partial<InsertPayeBand>): Promise<PayeBand | undefined>;
  deletePayeBand(id: number): Promise<{ changes: number }>;
  listPayrollRuns(): Promise<PayrollRun[]>;
  getPayrollRun(id: number): Promise<PayrollRun | undefined>;
  listPayrollLines(payrollRunId: number): Promise<PayrollLine[]>;
  createPayrollRun(periodMonth: string, periodStart: string, periodEnd: string, createdBy: string): Promise<PayrollRun>;
  approvePayrollRun(id: number, approvedBy: string): Promise<PayrollRun>;
  cancelPayrollRun(id: number, reason: string, cancelledBy: string): Promise<PayrollRun | undefined>;
  setPayslipEmailStatus(lineId: number, status: string, error?: string): Promise<void>;

  // Expenses
  listExpenses(): Promise<Expense[]>;
  createExpense(data: InsertExpense): Promise<Expense>;
  updateExpense(id: number, data: Partial<InsertExpense>): Promise<Expense | undefined>;
  deleteExpense(id: number): Promise<{ changes: number }>;

  // Settings (singleton)
  getSettings(): Promise<Settings>;
  updateSettings(data: Partial<InsertSettings>): Promise<Settings>;

  // Documents (invoice/receipt log)
  listDocuments(): Promise<DocumentRecord[]>;
  getDocument(id: number): Promise<DocumentRecord | undefined>;
  createDocument(data: InsertDocument): Promise<DocumentRecord>;
  getLatestDocumentBySource(category: string, sourceId: number): Promise<DocumentRecord | undefined>;
  getBillingDocumentBySource(category: string, sourceId: number): Promise<DocumentRecord | undefined>;

  // Users (auth + module access)
  listUsers(): Promise<User[]>;
  getUser(id: number): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  countUsers(): Promise<number>;
  createUser(data: InsertUser): Promise<User>;
  updateUser(id: number, data: Partial<InsertUser>): Promise<User | undefined>;
  deleteUser(id: number): Promise<{ changes: number }>;
  createPasswordResetToken(data: InsertPasswordResetToken): Promise<PasswordResetToken>;
  getPasswordResetToken(token: string): Promise<PasswordResetToken | undefined>;
  markPasswordResetTokenUsed(token: string): Promise<void>;

  // Taxes
  listTaxes(): Promise<Tax[]>;
  getTax(id: number): Promise<Tax | undefined>;
  createTax(data: InsertTax): Promise<Tax>;
  updateTax(id: number, data: Partial<InsertTax>): Promise<Tax | undefined>;
  deleteTax(id: number): Promise<{ changes: number }>;

  // Tables (Lists module)
  listTables(): Promise<TableRow[]>;
  createTable(data: InsertTableRow): Promise<TableRow>;
  updateTable(id: number, data: Partial<InsertTableRow>): Promise<TableRow | undefined>;
  deleteTable(id: number): Promise<{ changes: number }>;

  // Maintenance issues
  listMaintenanceIssues(): Promise<MaintenanceIssue[]>;
  getMaintenanceIssue(id: number): Promise<MaintenanceIssue | undefined>;
  createMaintenanceIssue(data: InsertMaintenanceIssue): Promise<MaintenanceIssue>;
  updateMaintenanceIssue(id: number, data: Partial<InsertMaintenanceIssue>): Promise<MaintenanceIssue | undefined>;
  deleteMaintenanceIssue(id: number): Promise<{ changes: number }>;

  // Finance: Chart of Accounts
  listChartOfAccounts(): Promise<ChartOfAccount[]>;
  getChartOfAccount(id: number): Promise<ChartOfAccount | undefined>;
  createChartOfAccount(data: InsertChartOfAccount): Promise<ChartOfAccount>;
  updateChartOfAccount(id: number, data: Partial<InsertChartOfAccount>): Promise<ChartOfAccount | undefined>;
  deleteChartOfAccount(id: number): Promise<{ changes: number }>;

  // Finance: Accounting Periods
  listAccountingPeriods(): Promise<AccountingPeriod[]>;
  getAccountingPeriod(id: number): Promise<AccountingPeriod | undefined>;
  createAccountingPeriod(data: InsertAccountingPeriod): Promise<AccountingPeriod>;
  updateAccountingPeriod(id: number, data: Partial<InsertAccountingPeriod>): Promise<AccountingPeriod | undefined>;
  deleteAccountingPeriod(id: number): Promise<{ changes: number }>;
  findOpenPeriodForDate(dateStr: string): Promise<AccountingPeriod | undefined>;

  // Finance: Journal Entries
  listJournalEntries(): Promise<JournalEntry[]>;
  getJournalEntry(id: number): Promise<JournalEntry | undefined>;
  listJournalEntryLines(journalEntryId: number): Promise<JournalEntryLine[]>;
  postJournalEntry(entry: Omit<InsertJournalEntry, "entryNumber">, lines: Omit<InsertJournalEntryLine, "journalEntryId">[]): Promise<JournalEntry>;
  cancelJournalEntry(id: number, cancelledBy: string, reason: string): Promise<JournalEntry | undefined>;

  // Finance: Bank Accounts
  listBankAccounts(): Promise<BankAccount[]>;
  getBankAccount(id: number): Promise<BankAccount | undefined>;
  createBankAccount(data: InsertBankAccount): Promise<BankAccount>;
  updateBankAccount(id: number, data: Partial<InsertBankAccount>): Promise<BankAccount | undefined>;
  deleteBankAccount(id: number): Promise<{ changes: number }>;

  // Finance: Bank Reconciliations

  // Finance: Payment Vouchers
  listPaymentVouchers(): Promise<PaymentVoucher[]>;
  getPaymentVoucher(id: number): Promise<PaymentVoucher | undefined>;

  // System Administration: Approval Matrix
  listApprovalMatrixRules(): Promise<ApprovalMatrixRule[]>;
  getApprovalMatrixRule(id: number): Promise<ApprovalMatrixRule | undefined>;
  createApprovalMatrixRule(data: InsertApprovalMatrixRule): Promise<ApprovalMatrixRule>;
  updateApprovalMatrixRule(id: number, data: Partial<InsertApprovalMatrixRule>): Promise<ApprovalMatrixRule | undefined>;
  deleteApprovalMatrixRule(id: number): Promise<{ changes: number }>;
  resolveApprovalRuleByAmount(documentType: string, amount: number): Promise<ApprovalMatrixRule | undefined>;
  resolveApprovalRuleByCategory(documentType: string, category: string | null): Promise<ApprovalMatrixRule | undefined>;

  // System Administration: Table-level permissions

  // System Administration: Definitions
  listDefinitionLists(): Promise<DefinitionList[]>;
  getDefinitionListByKey(listKey: string): Promise<DefinitionList | undefined>;
  createDefinitionList(data: InsertDefinitionList): Promise<DefinitionList>;
  updateDefinitionList(id: number, data: { label?: string; description?: string | null }): Promise<DefinitionList | undefined>;
  deleteDefinitionList(id: number): Promise<{ changes: number }>;
  listDefinitionListItems(listId: number): Promise<DefinitionListItem[]>;
  createDefinitionListItem(data: InsertDefinitionListItem): Promise<DefinitionListItem>;
  updateDefinitionListItem(id: number, data: Partial<InsertDefinitionListItem>): Promise<DefinitionListItem | undefined>;
  deleteDefinitionListItem(id: number): Promise<{ changes: number }>;

  // Generic document sequence numbering (reused across modules)
  getNextSequenceNumber(sequenceKey: string): Promise<string>;

  // Finance reports
  getTrialBalance(asOfDate?: string): Promise<any[]>;
  getProfitAndLoss(from?: string, to?: string): Promise<any>;
  getBalanceSheet(asOfDate?: string): Promise<any>;
  getGeneralLedger(from?: string, to?: string): Promise<{ lines: any[]; openingBalances: Map<string, number> }>;

  // ---------------- Phase 2: Inventory ----------------
  listStores(): Promise<Store[]>;
  getStore(id: number): Promise<Store | undefined>;
  createStore(data: InsertStore): Promise<Store>;
  updateStore(id: number, data: Partial<InsertStore>): Promise<Store | undefined>;
  deleteStore(id: number): Promise<{ changes: number }>;

  listInventoryItems(): Promise<InventoryItem[]>;
  getInventoryItem(id: number): Promise<InventoryItem | undefined>;
  createInventoryItem(data: InsertInventoryItem): Promise<InventoryItem>;
  updateInventoryItem(id: number, data: Partial<InsertInventoryItem>): Promise<InventoryItem | undefined>;
  deleteInventoryItem(id: number): Promise<{ changes: number }>;

  listStockLedger(filter?: { itemId?: number; storeId?: number }): Promise<StockLedgerEntry[]>;
  getStockBalance(itemId: number, storeId: number): Promise<number>;
  getStockBalancesByItem(): Promise<{ itemId: number; storeId: number; balance: number }[]>;
  createStockAdjustment(data: { itemId: number; storeId: number; direction: "in" | "out"; quantity: number; notes?: string; createdBy: string }): Promise<{ id: number; value: number }>;

  // ---------------- Phase 2: Purchasing ----------------
  listSuppliers(): Promise<Supplier[]>;
  getSupplier(id: number): Promise<Supplier | undefined>;

  listPurchaseRequisitions(): Promise<PurchaseRequisition[]>;
  getPurchaseRequisition(id: number): Promise<PurchaseRequisition | undefined>;
  getPurchaseRequisitionLines(requisitionId: number): Promise<PurchaseRequisitionLine[]>;
  createPurchaseRequisition(data: Omit<InsertPurchaseRequisition, "prNumber">, lines: Omit<InsertPurchaseRequisitionLine, "requisitionId">[]): Promise<PurchaseRequisition>;
  updatePurchaseRequisition(id: number, data: Partial<InsertPurchaseRequisition>, lines?: Omit<InsertPurchaseRequisitionLine, "requisitionId">[]): Promise<PurchaseRequisition | undefined>;
  submitPurchaseRequisition(id: number): Promise<PurchaseRequisition | undefined>;
  reviewPurchaseRequisition(id: number, actor: ApprovalActor, reviewedBy: string): Promise<PurchaseRequisition | undefined>;
  approvePurchaseRequisition(id: number, actor: ApprovalActor, approvedBy: string, poDetails: { supplierId: number; payableAccountId: number; accounts?: Record<string, number>; expenseAccountId?: number | null; expectedDate: string; prices?: Record<number, number>; choiceNote?: string | null }): Promise<{ requisition: PurchaseRequisition; purchaseOrder: PurchaseOrder }>;
  rejectPurchaseRequisition(id: number, actor: ApprovalActor, reason: string): Promise<PurchaseRequisition | undefined>;
  cancelPurchaseRequisition(id: number, reason: string): Promise<PurchaseRequisition | undefined>;

  listPurchaseOrders(): Promise<PurchaseOrder[]>;
  getPurchaseOrder(id: number): Promise<PurchaseOrder | undefined>;
  getPurchaseOrderLines(poId: number): Promise<PurchaseOrderLine[]>;
  submitPurchaseOrder(id: number): Promise<PurchaseOrder | undefined>;
  reviewPurchaseOrder(id: number, actor: ApprovalActor, reviewedBy: string): Promise<PurchaseOrder | undefined>;
  approvePurchaseOrder(id: number, actor: ApprovalActor, approvedBy: string): Promise<PurchaseOrder | undefined>;
  rejectPurchaseOrder(id: number, actor: ApprovalActor, reason: string): Promise<PurchaseOrder | undefined>;
  receiveGoods(poId: number, data: { storeId?: number | null; receivedBy: string; lines: { poLineId: number; quantityReceived: number; unitCost: number }[]; notes?: string }): Promise<GoodsReceipt>;

  listGoodsReceipts(): Promise<GoodsReceipt[]>;
  getGoodsReceipt(id: number): Promise<GoodsReceipt | undefined>;
  getGoodsReceiptLines(grnId: number): Promise<GoodsReceiptLine[]>;

  // ---------------- Phase 2: Internal Requisitions ----------------
  listInternalRequisitions(): Promise<InternalRequisition[]>;
  getInternalRequisition(id: number): Promise<InternalRequisition | undefined>;
  getInternalRequisitionLines(requisitionId: number): Promise<InternalRequisitionLine[]>;
  createInternalRequisition(data: Omit<InsertInternalRequisition, "irNumber">, lines: Omit<InsertInternalRequisitionLine, "requisitionId">[]): Promise<InternalRequisition>;
  updateInternalRequisition(id: number, data: Partial<InsertInternalRequisition>, lines?: Omit<InsertInternalRequisitionLine, "requisitionId">[]): Promise<InternalRequisition | undefined>;
  submitInternalRequisition(id: number): Promise<InternalRequisition | undefined>;
  reviewInternalRequisition(id: number, actor: ApprovalActor, reviewedBy: string): Promise<InternalRequisition | undefined>;
  approveInternalRequisition(id: number, actor: ApprovalActor, approvedBy: string): Promise<InternalRequisition | undefined>;
  rejectInternalRequisition(id: number, actor: ApprovalActor, reason: string): Promise<InternalRequisition | undefined>;
  assertApprovalActor(rule: ApprovalMatrixRule | undefined, stage: "review" | "approve", actor: { id: number; isAdmin: number }): Promise<void>;
  assertNotOwnRequest(actor: { id: number; isAdmin: number }, requestedBy: string | null | undefined, staffId?: number | null): Promise<void>;
  assertFinalApprover(ruleId: number | null, actor: { id: number; isAdmin: number }, what: string): Promise<void>;
  returnLoanItem(lineId: number, data: { quantityReturned: number; returnedBy: string; condition?: string; notes?: string }): Promise<LoanReturn>;
  cancelInternalRequisition(id: number, reason: string): Promise<InternalRequisition | undefined>;
  listTemporaryLaborRequisitions(): Promise<TemporaryLaborRequisition[]>;
  getTemporaryLaborRequisition(id: number): Promise<TemporaryLaborRequisition | undefined>;
  getTemporaryLaborRequisitionLines(requisitionId: number): Promise<TemporaryLaborRequisitionLine[]>;
  createTemporaryLaborRequisition(data: Omit<InsertTemporaryLaborRequisition, "tlrNumber">, lines: Omit<InsertTemporaryLaborRequisitionLine, "requisitionId">[]): Promise<TemporaryLaborRequisition>;
  updateTemporaryLaborRequisition(id: number, data: Partial<InsertTemporaryLaborRequisition>, lines?: Omit<InsertTemporaryLaborRequisitionLine, "requisitionId">[]): Promise<TemporaryLaborRequisition | undefined>;
  submitTemporaryLaborRequisition(id: number): Promise<TemporaryLaborRequisition | undefined>;
  reviewTemporaryLaborRequisition(id: number, actor: ApprovalActor, reviewedBy: string): Promise<TemporaryLaborRequisition | undefined>;
  approveTemporaryLaborRequisition(id: number, actor: ApprovalActor, approvedBy: string): Promise<{ requisition: TemporaryLaborRequisition; placeholderStaff: Staff[] }>;
  rejectTemporaryLaborRequisition(id: number, actor: ApprovalActor, reason: string): Promise<TemporaryLaborRequisition | undefined>;
  cancelTemporaryLaborRequisition(id: number, reason: string): Promise<TemporaryLaborRequisition | undefined>;

  // ================= Phase 3: Accommodation ID capture =================
  listGuestIdentityDocuments(bookingId: number): Promise<GuestIdentityDocument[]>;
  createGuestIdentityDocument(data: Omit<InsertGuestIdentityDocument, "createdAt">): Promise<GuestIdentityDocument>;

  // ================= Phase 3: Tenants =================
  listShops(): Promise<Shop[]>;
  getShop(id: number): Promise<Shop | undefined>;
  createShop(data: Omit<InsertShop, "createdAt">): Promise<Shop>;
  updateShop(id: number, data: Partial<InsertShop>): Promise<Shop | undefined>;
  deleteShop(id: number): Promise<{ changes: number }>;

  listTenants(): Promise<Tenant[]>;
  getTenant(id: number): Promise<Tenant | undefined>;
  createTenant(data: Omit<InsertTenant, "createdAt">): Promise<Tenant>;
  updateTenant(id: number, data: Partial<InsertTenant>): Promise<Tenant | undefined>;
  deleteTenant(id: number): Promise<{ changes: number }>;

  listTenancyLeases(): Promise<TenancyLease[]>;
  getTenancyLease(id: number): Promise<TenancyLease | undefined>;
  createTenancyLease(data: Omit<InsertTenancyLease, "createdAt">): Promise<TenancyLease>;
  updateTenancyLease(id: number, data: Partial<InsertTenancyLease>): Promise<TenancyLease | undefined>;
  endTenancyLease(id: number): Promise<TenancyLease | undefined>;

  listMeterReadings(leaseId?: number): Promise<MeterReading[]>;

  listRentInvoices(leaseId?: number): Promise<RentInvoice[]>;
  getRentInvoice(id: number): Promise<RentInvoice | undefined>;
  getRentInvoiceForPeriod(leaseId: number, periodMonth: string, withCancelled?: boolean): Promise<RentInvoice | undefined>;
  createRentInvoiceForPeriod(leaseId: number, periodMonth: string, createdBy: string): Promise<RentInvoice>;
  postRentInvoice(invoiceId: number, receivableAccountId: number, entryDate: string, createdBy: string): Promise<RentInvoice>;
  recordRentInvoicePayment(invoiceId: number, data: { amount: number; bankAccountId: number; paymentMethod?: string; paymentReference?: string; recordedBy: string }): Promise<RentInvoicePayment>;
  listRentInvoicePayments(invoiceId: number): Promise<RentInvoicePayment[]>;
  cancelRentInvoice(id: number, reason: string): Promise<RentInvoice | undefined>;
  markRentInvoiceReminderSent(id: number): Promise<void>;
  listUnpaidRentInvoicesDueForReminder(): Promise<(RentInvoice & { tenantEmail: string | null; tenantPhone: string | null; tenantName: string })[]>;

  // ================= Phase 3: F&B Costing =================
  listRecipes(): Promise<Recipe[]>;
  getRecipe(id: number): Promise<Recipe | undefined>;
  getRecipeIngredients(recipeId: number): Promise<RecipeIngredient[]>;
  createRecipe(data: Omit<InsertRecipe, "createdAt">, ingredients: Omit<InsertRecipeIngredient, "recipeId">[]): Promise<Recipe>;
  updateRecipe(id: number, data: Partial<InsertRecipe>, ingredients?: Omit<InsertRecipeIngredient, "recipeId">[]): Promise<Recipe | undefined>;
  deleteRecipe(id: number): Promise<{ changes: number }>;

  // ================= Phase 5: Budgeting =================
  listBudgetLines(filters?: { from?: string; to?: string }): Promise<BudgetLine[]>;
  upsertBudgetLine(data: InsertBudgetLine): Promise<BudgetLine>;
  deleteBudgetLine(id: number): Promise<{ changes: number }>;
  getBudgetVariance(from: string, to: string, until?: string): Promise<{ month: string; incomeStreamCode: string; incomeStreamLabel: string; budgetedAmount: number; actualAmount: number; variance: number }[]>;

  // ================= Phase 5: Assets =================
  listAssetCategories(): Promise<AssetCategory[]>;
  getAssetCategory(id: number): Promise<AssetCategory | undefined>;
  createAssetCategory(data: InsertAssetCategory): Promise<AssetCategory>;
  updateAssetCategory(id: number, data: Partial<InsertAssetCategory>): Promise<AssetCategory | undefined>;
  deleteAssetCategory(id: number): Promise<{ changes: number }>;

  listAssets(filters?: { status?: string; categoryId?: number }): Promise<Asset[]>;
  getAsset(id: number): Promise<Asset | undefined>;
  createAsset(data: Omit<InsertAsset, "assetNumber" | "createdAt">): Promise<Asset>;
  updateAsset(id: number, data: Partial<InsertAsset>): Promise<Asset | undefined>;
  deleteAsset(id: number): Promise<{ changes: number }>;

  listAssetDepreciationSchedules(assetId?: number): Promise<AssetDepreciationSchedule[]>;
  runDepreciationForPeriod(periodMonth: string, createdBy: string): Promise<{ journalEntryId: number | null; scheduleRows: AssetDepreciationSchedule[]; totalDepreciation: number }>;

  // Water Sales
  listWaterBucketPrices(): Promise<WaterBucketPrice[]>;
  createWaterBucketPrice(data: InsertWaterBucketPrice): Promise<WaterBucketPrice>;
  updateWaterBucketPrice(id: number, data: Partial<InsertWaterBucketPrice>): Promise<WaterBucketPrice | undefined>;
  deleteWaterBucketPrice(id: number): Promise<{ changes: number }>;

  listWaterSales(filters?: { from?: string; to?: string }): Promise<WaterSale[]>;
  getWaterSale(id: number): Promise<WaterSale | undefined>;
  createWaterSale(data: InsertWaterSale, createdBy: string): Promise<WaterSale>;
  cancelWaterSale(id: number, reason: string): Promise<WaterSale | undefined>;
  creditWaterSale(id: number, amount: number): Promise<WaterSale | undefined>;
}

/** Creates the picking slip of an approved requisition, inside the caller's transaction. */
export async function openSlip(tx: any, requisitionId: number, storeId: number): Promise<string> {
  const [q] = await tx`UPDATE document_sequences SET next_number = next_number + 1 WHERE sequence_key = 'picking_slip' RETURNING prefix, next_number - 1 AS used, pad_length`;
  const number = `${q.prefix}-${String(q.used).padStart(q.pad_length, "0")}`;
  await tx`INSERT INTO picking_slips (slip_number, requisition_id, store_id, created_at) VALUES (${number}, ${requisitionId}, ${storeId}, ${Date.now()})`;
  return number;
}

export class DatabaseStorage implements IStorage {
  // Rooms
  async listRooms() {
    return db.select().from(rooms);
  }
  async getRoom(id: number) {
    return (await db.select().from(rooms).where(eq(rooms.id, id)))[0];
  }
  async createRoom(data: InsertRoom) {
    return (await db.insert(rooms).values(data).returning())[0];
  }
  async updateRoom(id: number, data: Partial<InsertRoom>) {
    return (await db.update(rooms).set(data).where(eq(rooms.id, id)).returning())[0];
  }
  async deleteRoom(id: number) {
    const result = await db.delete(rooms).where(eq(rooms.id, id));
    return { changes: result.count ?? 0 };
  }

  // Accommodation bookings
  async listAccommodationBookings() {
    return db.select().from(accommodationBookings);
  }
  async getAccommodationBooking(id: number) {
    return (await db.select().from(accommodationBookings).where(eq(accommodationBookings.id, id)))[0];
  }
  async createAccommodationBooking(data: InsertAccommodationBooking) {
    return (await db.insert(accommodationBookings).values(data).returning())[0];
  }
  async updateAccommodationBooking(id: number, data: Partial<InsertAccommodationBooking>) {
    return (await db.update(accommodationBookings).set(data).where(eq(accommodationBookings.id, id)).returning())[0];
  }
  async deleteAccommodationBooking(id: number) {
    const result = await db.delete(accommodationBookings).where(eq(accommodationBookings.id, id));
    return { changes: result.count ?? 0 };
  }

  // Facilities
  async listFacilities() {
    return db.select().from(facilities);
  }
  async getFacility(id: number) {
    return (await db.select().from(facilities).where(eq(facilities.id, id)))[0];
  }
  async createFacility(data: InsertFacility) {
    return (await db.insert(facilities).values(data).returning())[0];
  }
  async updateFacility(id: number, data: Partial<InsertFacility>) {
    return (await db.update(facilities).set(data).where(eq(facilities.id, id)).returning())[0];
  }
  async deleteFacility(id: number) {
    const result = await db.delete(facilities).where(eq(facilities.id, id));
    return { changes: result.count ?? 0 };
  }

  // Facility bookings
  async listFacilityBookings() {
    return db.select().from(facilityBookings);
  }
  async getFacilityBooking(id: number) {
    return (await db.select().from(facilityBookings).where(eq(facilityBookings.id, id)))[0];
  }
  async createFacilityBooking(data: InsertFacilityBooking) {
    return (await db.insert(facilityBookings).values(data).returning())[0];
  }
  async updateFacilityBooking(id: number, data: Partial<InsertFacilityBooking>) {
    return (await db.update(facilityBookings).set(data).where(eq(facilityBookings.id, id)).returning())[0];
  }
  async deleteFacilityBooking(id: number) {
    const result = await db.delete(facilityBookings).where(eq(facilityBookings.id, id));
    return { changes: result.count ?? 0 };
  }

  // Movie shows
  async listMovieShows() {
    return db.select().from(movieShows);
  }
  async getMovieShow(id: number) {
    return (await db.select().from(movieShows).where(eq(movieShows.id, id)))[0];
  }
  async createMovieShow(data: InsertMovieShow) {
    return (await db.insert(movieShows).values(data).returning())[0];
  }
  async updateMovieShow(id: number, data: Partial<InsertMovieShow>) {
    return (await db.update(movieShows).set(data).where(eq(movieShows.id, id)).returning())[0];
  }
  async deleteMovieShow(id: number) {
    const result = await db.delete(movieShows).where(eq(movieShows.id, id));
    return { changes: result.count ?? 0 };
  }

  // Movie seat bookings
  async listMovieSeatBookings() {
    return db.select().from(movieSeatBookings);
  }
  async getMovieSeatBooking(id: number) {
    return (await db.select().from(movieSeatBookings).where(eq(movieSeatBookings.id, id)))[0];
  }
  async listMovieSeatBookingsByRef(bookingRef: string) {
    return db.select().from(movieSeatBookings).where(eq(movieSeatBookings.bookingRef, bookingRef));
  }
  // One seat, one booking: the database refuses the second of two people paying for a seat at the same moment.
  async createMovieSeatBooking(data: InsertMovieSeatBooking) {
    const [same] = await sql`SELECT link_token FROM movie_seat_bookings WHERE booking_ref = ${data.bookingRef} AND link_token IS NOT NULL LIMIT 1` as any[];
    return (await db.insert(movieSeatBookings).values({ ...data, ticketCode: newTicketCode(), linkToken: same?.link_token ?? randomBytes(12).toString("hex") }).returning().catch(seatTaken(`Seat ${data.seatRow}${data.seatNumber}`)))[0];
  }
  async updateMovieSeatBooking(id: number, data: Partial<InsertMovieSeatBooking>) {
    return (await db.update(movieSeatBookings).set(data).where(eq(movieSeatBookings.id, id)).returning().catch(seatTaken("That seat")))[0];
  }
  async deleteMovieSeatBooking(id: number) {
    const result = await db.delete(movieSeatBookings).where(eq(movieSeatBookings.id, id));
    return { changes: result.count ?? 0 };
  }

  // Menu items
  async listMenuItems() {
    return db.select().from(menuItems);
  }
  async createMenuItem(data: InsertMenuItem) {
    return (await db.insert(menuItems).values(data).returning())[0];
  }
  async updateMenuItem(id: number, data: Partial<InsertMenuItem>) {
    return (await db.update(menuItems).set(data).where(eq(menuItems.id, id)).returning())[0];
  }
  async deleteMenuItem(id: number) {
    const result = await db.delete(menuItems).where(eq(menuItems.id, id));
    return { changes: result.count ?? 0 };
  }

  // Orders
  async listOrders() {
    return db.select().from(orders);
  }
  async getOrder(id: number) {
    return (await db.select().from(orders).where(eq(orders.id, id)))[0];
  }
  async createOrder(data: InsertOrder) {
    return (await db.insert(orders).values(data).returning())[0];
  }
  async updateOrder(id: number, data: Partial<InsertOrder>) {
    return (await db.update(orders).set(data).where(eq(orders.id, id)).returning())[0];
  }
  async deleteOrder(id: number) {
    await db.delete(orderItems).where(eq(orderItems.orderId, id));
    const result = await db.delete(orders).where(eq(orders.id, id));
    return { changes: result.count ?? 0 };
  }
  async listOrderItems(orderId: number) {
    return db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  }
  async getOrderItem(id: number) {
    return (await db.select().from(orderItems).where(eq(orderItems.id, id)))[0];
  }
  async createOrderItem(data: InsertOrderItem) {
    return (await db.insert(orderItems).values(data).returning())[0];
  }
  async deleteOrderItem(id: number) {
    const result = await db.delete(orderItems).where(eq(orderItems.id, id));
    return { changes: result.count ?? 0 };
  }

  // Staff
  async listStaff() {
    return db.select().from(staff);
  }
  async getStaff(id: number) {
    return (await db.select().from(staff).where(eq(staff.id, id)))[0];
  }
  async createStaff(data: InsertStaff) {
    return (await db.insert(staff).values(data).returning())[0];
  }
  async updateStaff(id: number, data: Partial<InsertStaff>) {
    return (await db.update(staff).set(data).where(eq(staff.id, id)).returning())[0];
  }
  async deleteStaff(id: number) {
    const result = await db.delete(staff).where(eq(staff.id, id));
    return { changes: result.count ?? 0 };
  }

  // ---- Attendance (Phase 4) ----
  async listAttendanceRecords(filters?: { staffId?: number; from?: string; to?: string }) {
    const conditions = [];
    if (filters?.staffId) conditions.push(eq(attendanceRecords.staffId, filters.staffId));
    if (filters?.from) conditions.push(gte(attendanceRecords.date, filters.from));
    if (filters?.to) conditions.push(lte(attendanceRecords.date, filters.to));
    const query = db.select().from(attendanceRecords);
    if (conditions.length) return query.where(and(...conditions)).orderBy(desc(attendanceRecords.date));
    return query.orderBy(desc(attendanceRecords.date));
  }
  async upsertAttendanceRecord(data: InsertAttendanceRecord) {
    const [existing] = await db.select().from(attendanceRecords).where(and(eq(attendanceRecords.staffId, data.staffId), eq(attendanceRecords.date, data.date)));
    if (existing) {
      return (await db.update(attendanceRecords).set({ ...data, createdAt: existing.createdAt }).where(eq(attendanceRecords.id, existing.id)).returning())[0];
    }
    return (await db.insert(attendanceRecords).values({ ...data, createdAt: Date.now() } as InsertAttendanceRecord & { createdAt: number }).returning())[0];
  }
  async deleteAttendanceRecord(id: number) {
    const result = await db.delete(attendanceRecords).where(eq(attendanceRecords.id, id));
    return { changes: result.count ?? 0 };
  }

  // ---- Leave (Phase 4) ----
  async listLeaveTypes() {
    return db.select().from(leaveTypes).orderBy(leaveTypes.id);
  }
  async createLeaveType(data: InsertLeaveType) {
    return (await db.insert(leaveTypes).values(data).returning())[0];
  }
  async updateLeaveType(id: number, data: Partial<InsertLeaveType>) {
    return (await db.update(leaveTypes).set(data).where(eq(leaveTypes.id, id)).returning())[0];
  }
  async deleteLeaveType(id: number) {
    const result = await db.delete(leaveTypes).where(eq(leaveTypes.id, id));
    return { changes: result.count ?? 0 };
  }
  async listLeaveRequests(staffId?: number) {
    if (staffId) return db.select().from(leaveRequests).where(eq(leaveRequests.staffId, staffId)).orderBy(desc(leaveRequests.id));
    return db.select().from(leaveRequests).orderBy(desc(leaveRequests.id));
  }
  async getLeaveRequest(id: number) {
    return (await db.select().from(leaveRequests).where(eq(leaveRequests.id, id)))[0];
  }
  /** Refuses paid leave beyond the days left this year. Requests still waiting count when asking; at approval only days taken do. */
  async leaveLeft(o: { staffId: number; leaveTypeId: number; year: number }, countWaiting: boolean): Promise<{ name: string; left: number | null; waiting: number }> {
    const [t] = await db.select().from(leaveTypes).where(eq(leaveTypes.id, o.leaveTypeId));
    if (!t) throw new Error("Choose a leave type");
    if (t.isPaid === 0) return { name: t.name, left: null, waiting: 0 };
    const year = o.year;
    const [b] = await db.select().from(leaveBalances).where(and(eq(leaveBalances.staffId, o.staffId), eq(leaveBalances.leaveTypeId, o.leaveTypeId), eq(leaveBalances.year, year)));
    const [w] = countWaiting ? await sql`SELECT COALESCE(SUM(days), 0)::float8 AS d FROM leave_requests WHERE staff_id = ${o.staffId} AND leave_type_id = ${o.leaveTypeId} AND status IN ('pending_review', 'pending_approval') AND start_date LIKE ${`${year}-%`}` as any[] : [{ d: 0 }];
    const left = Math.max(0, Math.round(((b?.entitlement ?? t.entitlementDaysPerYear) - (b?.taken ?? 0) - Number(w.d)) * 100) / 100);
    return { name: t.name, left, waiting: Number(w.d) };
  }
  private async assertLeaveLeft(o: { staffId: number; leaveTypeId: number; startDate: string; days: number }, countWaiting: boolean) {
    const year = Number(o.startDate.slice(0, 4)), { name, left, waiting } = await this.leaveLeft({ ...o, year }, countWaiting);
    if (left !== null && o.days > left + 0.001) throw new Error(`Only ${left} day${left === 1 ? "" : "s"} of ${name} left in ${year}${waiting ? `, after ${waiting} already requested` : ""}. This request is for ${o.days}. Use unpaid leave for the rest, or change the balance under Leave balances`);
  }
  async createLeaveRequest(data: InsertLeaveRequest) {
    const span = Math.round((Date.parse(data.endDate) - Date.parse(data.startDate)) / 86400000) + 1;
    if (!(span >= 1)) throw new Error("The last day of leave can't be before the first day");
    if (!(data.days > 0) || data.days > span) throw new Error(`${data.startDate} to ${data.endDate} is ${span} day${span === 1 ? "" : "s"}; the leave days can't be more than that`);
    const [clash] = await sql`SELECT start_date, end_date, status FROM leave_requests WHERE staff_id = ${data.staffId} AND status IN ('pending_review', 'pending_approval', 'approved')
      AND start_date <= ${data.endDate} AND end_date >= ${data.startDate} LIMIT 1` as any[];
    if (clash) throw new Error(`This person already has leave from ${clash.start_date} to ${clash.end_date} (${String(clash.status).replace("_", " ")})`);
    await this.assertLeaveLeft(data, true);
    // Leave has no separate draft/submit step — creation IS the submission, so
    // routing is resolved immediately, banding on days requested (not KES).
    const rule = await this.resolveApprovalRuleByAmount("leave_request", data.days);
    if (!rule) throw new Error("No approval rule is configured for a leave request of this length — ask an administrator to add one in the Approval Matrix before requesting leave");
    const status = hasReview(rule) ? "pending_review" : "pending_approval";
    return (await db.insert(leaveRequests).values({ ...data, status, approvalRuleId: rule.id, createdAt: Date.now() } as InsertLeaveRequest & { status: string; approvalRuleId: number; createdAt: number }).returning())[0];
  }
  async reviewLeaveRequest(id: number, actor: ApprovalActor, reviewedBy: string) {
    const current = await this.getLeaveRequest(id);
    if (!current) return undefined;
    if (current.status !== "pending_review") throw new Error(`Cannot review a leave request that is ${current.status.replace("_", " ")}`);
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "review", actor);
    await this.assertNotOwnRequest(actor, null, current.staffId);
    return (await db.update(leaveRequests).set({ status: "pending_approval", reviewedBy, reviewedAt: Date.now() }).where(eq(leaveRequests.id, id)).returning())[0];
  }
  async decideLeaveRequest(id: number, actor: ApprovalActor, status: "approved" | "rejected", decidedBy: string, reason?: string) {
    const current = await this.getLeaveRequest(id);
    if (!current) return undefined;
    if (status === "approved") {
      if (current.status !== "pending_approval") throw new Error(`This leave request is ${current.status.replace("_", " ")}, not pending approval`);
    } else {
      if (current.status !== "pending_approval" && current.status !== "pending_review") {
        throw new Error(`This leave request is already ${current.status.replace("_", " ")}`);
      }
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, current.status === "pending_review" ? "review" : "approve", actor);
    if (status === "approved") { await this.assertNotOwnRequest(actor, null, current.staffId); await this.assertLeaveLeft(current, false); }
    const updated = (await db.update(leaveRequests).set(
      status === "approved"
        ? { status, approvedBy: decidedBy, approvedAt: Date.now() }
        : { status, rejectedReason: reason ?? null },
    ).where(and(eq(leaveRequests.id, id), eq(leaveRequests.status, current.status))).returning())[0];
    if (!updated) throw new Error("This leave request was just changed by someone else. Refresh and try again");
    if (status === "approved") {
      const year = Number(current.startDate.slice(0, 4));
      const [balance] = await db.select().from(leaveBalances).where(and(eq(leaveBalances.staffId, current.staffId), eq(leaveBalances.leaveTypeId, current.leaveTypeId), eq(leaveBalances.year, year)));
      if (balance) {
        await db.update(leaveBalances).set({ taken: balance.taken + current.days }).where(eq(leaveBalances.id, balance.id));
      } else {
        const [leaveType] = await db.select().from(leaveTypes).where(eq(leaveTypes.id, current.leaveTypeId));
        await db.insert(leaveBalances).values({ staffId: current.staffId, leaveTypeId: current.leaveTypeId, year, entitlement: leaveType?.entitlementDaysPerYear ?? 0, taken: current.days } as InsertLeaveBalance);
      }
    }
    return updated;
  }
  async cancelLeaveRequest(id: number, reason: string) {
    const current = await this.getLeaveRequest(id);
    if (!current) return undefined;
    if (current.status === "cancelled" || current.status === "rejected") throw new Error(`This leave request is already ${current.status}`);
    const updated = (await db.update(leaveRequests).set({ status: "cancelled", cancelReason: reason }).where(and(eq(leaveRequests.id, id), eq(leaveRequests.status, current.status))).returning())[0];
    if (!updated) throw new Error("This leave request was just changed by someone else. Refresh and try again");
    if (current.status === "approved") {
      const year = Number(current.startDate.slice(0, 4));
      const [balance] = await db.select().from(leaveBalances).where(and(eq(leaveBalances.staffId, current.staffId), eq(leaveBalances.leaveTypeId, current.leaveTypeId), eq(leaveBalances.year, year)));
      if (balance) await db.update(leaveBalances).set({ taken: Math.max(0, balance.taken - current.days) }).where(eq(leaveBalances.id, balance.id));
    }
    return updated;
  }
  async listLeaveBalances(staffId?: number, year?: number) {
    const conditions = [];
    if (staffId) conditions.push(eq(leaveBalances.staffId, staffId));
    if (year) conditions.push(eq(leaveBalances.year, year));
    const query = db.select().from(leaveBalances);
    if (conditions.length) return query.where(and(...conditions));
    return query;
  }
  async upsertLeaveBalance(data: InsertLeaveBalance) {
    const [existing] = await db.select().from(leaveBalances).where(and(eq(leaveBalances.staffId, data.staffId), eq(leaveBalances.leaveTypeId, data.leaveTypeId), eq(leaveBalances.year, data.year)));
    if (existing) return (await db.update(leaveBalances).set(data).where(eq(leaveBalances.id, existing.id)).returning())[0];
    return (await db.insert(leaveBalances).values(data).returning())[0];
  }

  // ---- Payroll (Phase 4) ----
  async listStatutoryRates() {
    return db.select().from(statutoryRateTables).orderBy(statutoryRateTables.id);
  }
  async updateStatutoryRate(id: number, data: Partial<InsertStatutoryRateTable>) {
    return (await db.update(statutoryRateTables).set({ ...data, updatedAt: Date.now() }).where(eq(statutoryRateTables.id, id)).returning())[0];
  }
  async listPayeBands() {
    return db.select().from(payeBands).orderBy(payeBands.sortOrder);
  }
  async createPayeBand(data: InsertPayeBand) {
    return (await db.insert(payeBands).values(data).returning())[0];
  }
  async updatePayeBand(id: number, data: Partial<InsertPayeBand>) {
    return (await db.update(payeBands).set(data).where(eq(payeBands.id, id)).returning())[0];
  }
  async deletePayeBand(id: number) {
    const result = await db.delete(payeBands).where(eq(payeBands.id, id));
    return { changes: result.count ?? 0 };
  }
  async listPayrollRuns() {
    return db.select().from(payrollRuns).orderBy(desc(payrollRuns.id));
  }
  async getPayrollRun(id: number) {
    return (await db.select().from(payrollRuns).where(eq(payrollRuns.id, id)))[0];
  }
  async listPayrollLines(payrollRunId: number) {
    return db.select().from(payrollLines).where(eq(payrollLines.payrollRunId, payrollRunId)).orderBy(payrollLines.id);
  }
  async setPayslipEmailStatus(lineId: number, status: string, error?: string) {
    await db.update(payrollLines).set({ payslipEmailStatus: status, payslipEmailError: error ?? null }).where(eq(payrollLines.id, lineId));
  }
  private async getAccountIdByCode(code: string): Promise<number> {
    const [acc] = await db.select().from(chartOfAccounts).where(eq(chartOfAccounts.code, code));
    if (!acc) throw new Error(`Chart-of-accounts code ${code} is missing — re-run setup or add it in Finance & Accounting → Chart of Accounts`);
    return acc.id;
  }
  async createPayrollRun(periodMonth: string, periodStart: string, periodEnd: string, createdBy: string) {
    const existingActive = (await db.select().from(payrollRuns).where(eq(payrollRuns.periodMonth, periodMonth))).find((r) => r.status !== "cancelled");
    if (existingActive) throw new Error(`A payroll run for ${periodMonth} already exists (run ${existingActive.runNumber})`);

    const [settingsRow] = await db.select().from(settings);
    const personalRelief = settingsRow?.payePersonalRelief ?? 2400;
    const rates = await this.listStatutoryRates();
    const rateMap: Record<string, StatutoryRateTable> = {};
    for (const r of rates) rateMap[r.key] = r;
    const bands = await this.listPayeBands();
    // Everyone employed for any part of the month, including people who left during it.
    const [py, pm] = periodMonth.split("-").map(Number), monthDays = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const monthStart = `${periodMonth}-01`, monthEnd = `${periodMonth}-${String(monthDays).padStart(2, "0")}`;
    const isDay = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const employed = (s: Staff) => ({ from: isDay(s.hireDate) && s.hireDate > monthStart ? s.hireDate : monthStart, to: isDay(s.leavingDate) && s.leavingDate < monthEnd ? s.leavingDate : monthEnd });
    const activeStaff = (await db.select().from(staff)).filter((s) => (s.status === "active" || isDay(s.leavingDate)) && employed(s).from <= employed(s).to);

    const round2 = (n: number) => Math.round(n * 100) / 100;
    const calcPaye = (taxablePay: number): number => {
      let tax = 0;
      for (const band of bands) {
        if (taxablePay <= band.bandFrom) break;
        const upper = band.bandTo ?? Infinity;
        const taxableInBand = Math.min(taxablePay, upper) - band.bandFrom;
        if (taxableInBand > 0) tax += taxableInBand * (band.ratePercent / 100);
      }
      return round2(Math.max(0, tax - personalRelief));
    };
    const daysOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string): number => {
      const s = Math.max(new Date(aStart).getTime(), new Date(bStart).getTime());
      const e = Math.min(new Date(aEnd).getTime(), new Date(bEnd).getTime());
      if (e < s) return 0;
      return Math.round((e - s) / 86400000) + 1;
    };

    const allLeaveRequests = await db.select().from(leaveRequests).where(eq(leaveRequests.status, "approved"));
    const allLeaveTypes = await db.select().from(leaveTypes);
    const unpaidLeaveTypeIds = new Set(allLeaveTypes.filter((t) => t.isPaid === 0).map((t) => t.id));
    const attendanceInPeriod = await db.select().from(attendanceRecords).where(and(gte(attendanceRecords.date, periodStart), lte(attendanceRecords.date, periodEnd)));

    const nssfEmployeeRate = rateMap["nssf_employee"];
    const nssfEmployerRate = rateMap["nssf_employer"];
    const shifRate = rateMap["shif_employee"];
    const ahlEmployeeRate = rateMap["housing_levy_employee"];
    const ahlEmployerRate = rateMap["housing_levy_employer"];

    const lineInputs: (InsertPayrollLine & { payrollRunId: 0 })[] = [];
    const { advancesDue } = await import("./advances"), recovered = new Map<number, { advanceId: number; amount: number }[]>();
    for (const s of activeStaff) {
      let gross = 0;
      let daysOrHours = 0;
      if (s.employmentType === "temporary") {
        const myAttendance = attendanceInPeriod.filter((a) => a.staffId === s.id);
        if (s.dayRate && s.dayRate > 0) {
          const daysWorked = myAttendance.reduce((sum, a) => sum + (a.status === "present" ? 1 : a.status === "half_day" ? 0.5 : 0), 0);
          daysOrHours = daysWorked;
          gross = round2(daysWorked * s.dayRate);
        } else if (s.hourRate && s.hourRate > 0) {
          const hoursWorked = myAttendance.reduce((sum, a) => sum + (a.hoursWorked || 0), 0);
          daysOrHours = hoursWorked;
          gross = round2(hoursWorked * s.hourRate);
        }
      } else {
        const span = employed(s), days = daysOverlap(span.from, span.to, monthStart, monthEnd);
        gross = days < monthDays ? round2((s.salary || 0) * days / monthDays) : s.salary || 0;
        if (days < monthDays) daysOrHours = days;
        const daily = (s.salary || 0) / 30;
        const myUnpaidLeave = allLeaveRequests.filter((lr) => lr.staffId === s.id && unpaidLeaveTypeIds.has(lr.leaveTypeId));
        let unpaidDays = 0;
        for (const lr of myUnpaidLeave) {
          unpaidDays += daysOverlap(lr.startDate < span.from ? span.from : lr.startDate, lr.endDate > span.to ? span.to : lr.endDate, periodStart, periodEnd);
        }
        if (unpaidDays > 0) gross = round2(Math.max(0, gross - daily * unpaidDays));
      }

      const nssfEmployeeAmount = nssfEmployeeRate ? round2(Math.min(gross, nssfEmployeeRate.upperLimit ?? gross) * (nssfEmployeeRate.ratePercent / 100)) : 0;
      const nssfEmployerAmount = nssfEmployerRate ? round2(Math.min(gross, nssfEmployerRate.upperLimit ?? gross) * (nssfEmployerRate.ratePercent / 100)) : 0;
      const shifAmount = shifRate && gross > 0 ? round2(Math.max(gross * (shifRate.ratePercent / 100), shifRate.minAmount ?? 0)) : 0;
      const housingLevyEmployeeAmount = ahlEmployeeRate ? round2(gross * (ahlEmployeeRate.ratePercent / 100)) : 0;
      const housingLevyEmployerAmount = ahlEmployerRate ? round2(gross * (ahlEmployerRate.ratePercent / 100)) : 0;
      const taxablePay = Math.max(0, gross - nssfEmployeeAmount - shifAmount - housingLevyEmployeeAmount);
      const payeAmount = calcPaye(taxablePay);
      const statutory = round2(payeAmount + nssfEmployeeAmount + shifAmount + housingLevyEmployeeAmount);
      const advances = await advancesDue(s.id, periodMonth, gross, round2(gross - statutory), s.status !== "active" || (isDay(s.leavingDate) && s.leavingDate <= monthEnd));
      const advanceRecovered = round2(advances.reduce((t, a) => t + a.amount, 0));
      if (advances.length) recovered.set(s.id, advances);
      const totalDeductions = round2(statutory + advanceRecovered);
      const netPay = round2(gross - totalDeductions);

      lineInputs.push({
        payrollRunId: 0,
        staffId: s.id,
        employmentType: s.employmentType,
        daysOrHours,
        grossPay: gross,
        payeAmount,
        nssfEmployeeAmount,
        nssfEmployerAmount,
        shifAmount,
        housingLevyEmployeeAmount,
        housingLevyEmployerAmount,
        advanceRecovered,
        totalDeductions,
        netPay,
        bankName: s.bankName ?? null,
        bankAccountNumber: s.bankAccountNumber ?? null,
        payslipEmailStatus: null,
        payslipEmailError: null,
      } as any);
    }

    const totalGross = round2(lineInputs.reduce((sum, l) => sum + (l.grossPay ?? 0), 0));
    const totalDeductionsSum = round2(lineInputs.reduce((sum, l) => sum + (l.totalDeductions ?? 0), 0));
    const totalNet = round2(lineInputs.reduce((sum, l) => sum + (l.netPay ?? 0), 0));
    const totalEmployerCost = round2(lineInputs.reduce((sum, l) => sum + (l.nssfEmployerAmount ?? 0) + (l.housingLevyEmployerAmount ?? 0), 0));
    const runNumber = await this.getNextSequenceNumber("payroll_run");

    return db.transaction(async (tx) => {
      const [run] = await tx.insert(payrollRuns).values({
        runNumber, periodMonth, periodStart, periodEnd, status: "draft",
        totalGross, totalDeductions: totalDeductionsSum, totalNet, totalEmployerCost,
        createdBy, createdAt: Date.now(),
      } as InsertPayrollRun & { runNumber: string; status: string; totalGross: number; totalDeductions: number; totalNet: number; totalEmployerCost: number; createdAt: number }).returning();
      for (const line of lineInputs) {
        await tx.insert(payrollLines).values({ ...line, payrollRunId: run.id });
        for (const a of recovered.get(line.staffId) ?? []) await tx.execute(dsql`INSERT INTO salary_advance_recoveries (advance_id, payroll_run_id, amount, created_by, created_at) VALUES (${a.advanceId}, ${run.id}, ${a.amount}, ${createdBy}, ${Date.now()})`);
      }
      return run;
    });
  }
  async approvePayrollRun(id: number, approvedBy: string) {
    const run = await this.getPayrollRun(id);
    if (!run) throw new Error("Payroll run not found");
    if (run.status !== "draft") throw new Error(`This payroll run is already ${run.status}`);
    const lines = await this.listPayrollLines(id);
    if (lines.length === 0) throw new Error("This payroll run has no employee lines to post");

    const [salariesExpense, nssfEmployerExpense, ahlEmployerExpense, payePayable, nssfPayable, shifPayable, ahlPayable, netPayable] = await Promise.all([
      this.getAccountIdByCode("5000"), this.getAccountIdByCode("5010"), this.getAccountIdByCode("5020"),
      this.getAccountIdByCode("2200"), this.getAccountIdByCode("2210"), this.getAccountIdByCode("2220"),
      this.getAccountIdByCode("2230"), this.getAccountIdByCode("2240"),
    ]);

    const sum = (f: (l: PayrollLine) => number) => round2ForJournal(lines.reduce((s2, l) => s2 + f(l), 0));
    function round2ForJournal(n: number) { return Math.round(n * 100) / 100; }
    const gross = sum((l) => l.grossPay);
    const nssfEmployer = sum((l) => l.nssfEmployerAmount);
    const ahlEmployer = sum((l) => l.housingLevyEmployerAmount);
    const paye = sum((l) => l.payeAmount);
    const nssfEmployee = sum((l) => l.nssfEmployeeAmount);
    const shif = sum((l) => l.shifAmount);
    const ahlEmployee = sum((l) => l.housingLevyEmployeeAmount);
    const net = sum((l) => l.netPay), advances = sum((l) => l.advanceRecovered);
    const advancesId = advances > 0 ? await (await import("./advances")).advancesAccount() : 0;

    const debitLines = [
      { accountId: salariesExpense, debit: gross, credit: 0, description: `Payroll ${run.runNumber} — gross pay` },
      { accountId: nssfEmployerExpense, debit: nssfEmployer, credit: 0, description: `Payroll ${run.runNumber} — employer NSSF` },
      { accountId: ahlEmployerExpense, debit: ahlEmployer, credit: 0, description: `Payroll ${run.runNumber} — employer AHL` },
    ].filter((l) => l.debit > 0);
    const creditLines = [
      { accountId: payePayable, debit: 0, credit: paye, description: `Payroll ${run.runNumber} — PAYE payable` },
      { accountId: nssfPayable, debit: 0, credit: round2ForJournal(nssfEmployee + nssfEmployer), description: `Payroll ${run.runNumber} — NSSF payable` },
      { accountId: shifPayable, debit: 0, credit: shif, description: `Payroll ${run.runNumber} — SHIF payable` },
      { accountId: ahlPayable, debit: 0, credit: round2ForJournal(ahlEmployee + ahlEmployer), description: `Payroll ${run.runNumber} — AHL payable` },
      { accountId: advancesId, debit: 0, credit: advances, description: `Payroll ${run.runNumber}, salary advances recovered` },
      { accountId: netPayable, debit: 0, credit: net, description: `Payroll ${run.runNumber} — net pay payable` },
    ].filter((l) => l.credit > 0);

    // Claimed first, so two people approving together can't post it twice.
    const claimed = await db.update(payrollRuns).set({ status: "approved", approvedBy, approvedAt: Date.now() }).where(and(eq(payrollRuns.id, id), eq(payrollRuns.status, "draft"))).returning();
    if (!claimed.length) throw new Error("This payroll run has just been approved or cancelled by someone else");
    const entry = await this.postJournalEntry(
      {
        entryDate: nairobiDay(),
        description: `Payroll run ${run.runNumber} — ${run.periodMonth}`,
        sourceModule: "payroll",
        sourceId: run.id,
        createdBy: approvedBy,
        createdAt: Date.now(),
      } as any,
      [...debitLines, ...creditLines],
    ).catch(async (e) => {
      await db.update(payrollRuns).set({ status: "draft", approvedBy: null, approvedAt: null }).where(eq(payrollRuns.id, id));
      throw e;
    });

    return (await db.update(payrollRuns).set({ journalEntryId: entry.id }).where(eq(payrollRuns.id, id)).returning())[0];
  }
  async cancelPayrollRun(id: number, reason: string, cancelledBy: string) {
    if (!reason) throw new Error("Give a reason");
    const run = await this.getPayrollRun(id);
    if (!run) return undefined;
    if (run.status === "cancelled") throw new Error("This payroll run is already cancelled");
    if (run.paidOn) throw new Error("These salaries are already paid. Undo the payment first");
    // An approved run has posted to Finance, so its entry is cancelled too (refused when that period is closed).
    if (run.status === "approved" && run.journalEntryId) {
      const entry = await this.getJournalEntry(run.journalEntryId);
      if (entry && entry.status !== "cancelled") await this.cancelJournalEntry(entry.id, cancelledBy, `Payroll run ${run.runNumber} reversed: ${reason}`);
    }
    return (await db.update(payrollRuns).set({ status: "cancelled", cancelReason: reason }).where(eq(payrollRuns.id, id)).returning())[0];
  }

  // Expenses
  async listExpenses() {
    return db.select().from(expenses);
  }
  async createExpense(data: InsertExpense) {
    return (await db.insert(expenses).values(data).returning())[0];
  }
  async updateExpense(id: number, data: Partial<InsertExpense>) {
    return (await db.update(expenses).set(data).where(eq(expenses.id, id)).returning())[0];
  }
  async deleteExpense(id: number) {
    const result = await db.delete(expenses).where(eq(expenses.id, id));
    return { changes: result.count ?? 0 };
  }

  // Settings
  async getSettings() {
    const rows = await db.select().from(settings).limit(1);
    if (rows[0]) return rows[0];
    return (await db.insert(settings).values({}).returning())[0];
  }
  async updateSettings(data: Partial<InsertSettings>) {
    const current = await this.getSettings();
    return (await db.update(settings).set(data).where(eq(settings.id, current.id)).returning())[0];
  }

  // Documents
  async listDocuments() {
    return db.select().from(documents);
  }
  async getDocument(id: number) {
    return (await db.select().from(documents).where(eq(documents.id, id)))[0];
  }
  async createDocument(data: InsertDocument) {
    const by = currentPerson();
    return (await db.insert(documents).values({ ...data, takenById: by?.id ?? null, takenBy: by?.name ?? null }).returning())[0];
  }
  // Most recent document (invoice or receipt) issued for a given booking/order, used to embed
  // a PDF link in a WhatsApp confirmation sent later (e.g. from an edit/detail dialog) without
  // the caller having to track which document belongs to that record.
  async getLatestDocumentBySource(category: string, sourceId: number) {
    return (
      await db
        .select()
        .from(documents)
        .where(and(eq(documents.category, category), eq(documents.sourceId, sourceId)))
        .orderBy(desc(documents.createdAt))
        .limit(1)
    )[0];
  }
  // The original bill (invoice for accommodation/facility/movie, or receipt for bar/restaurant
  // orders which never get a separate invoice step) for a booking/order. Credit notes require
  // this to exist before they can be issued, and reference its amount + document number.
  // Returns the earliest matching document (there should only ever be one per source record).
  async getBillingDocumentBySource(category: string, sourceId: number) {
    return (
      await db
        .select()
        .from(documents)
        .where(and(eq(documents.category, category), eq(documents.sourceId, sourceId), inArray(documents.docType, ["invoice", "receipt"])))
        .orderBy(documents.createdAt)
        .limit(1)
    )[0];
  }

  // Users
  async listUsers() {
    return withAccess(await db.select().from(users));
  }
  /** Users exactly as saved, before roles and permissions are worked out. */
  async listStoredUsers() {
    return db.select().from(users);
  }
  async getUser(id: number) {
    return (await withAccess(await db.select().from(users).where(eq(users.id, id))))[0];
  }
  async getUserByUsername(username: string) {
    return (await withAccess(await db.select().from(users).where(eq(users.username, username))))[0];
  }
  async countUsers() {
    const rows = await db.select().from(users);
    return rows.length;
  }
  async createUser(data: InsertUser) {
    return (await withAccess(await db.insert(users).values({ ...data, accessCopiedAt: Date.now() }).returning()))[0]; // new people start with nothing
  }
  async updateUser(id: number, data: Partial<InsertUser>) {
    return (await withAccess(await db.update(users).set(data).where(eq(users.id, id)).returning()))[0];
  }
  async deleteUser(id: number) {
    const result = await db.delete(users).where(eq(users.id, id));
    for (const t of ["user_roles", "user_access", "user_permissions"]) await sql.unsafe(`DELETE FROM ${t} WHERE user_id = $1`, [id]);
    forgetAccess();
    return { changes: result.count ?? 0 };
  }

  // Password reset tokens
  async createPasswordResetToken(data: InsertPasswordResetToken) {
    return (await db.insert(passwordResetTokens).values(data).returning())[0];
  }
  async getPasswordResetToken(token: string) {
    return (await db.select().from(passwordResetTokens).where(eq(passwordResetTokens.token, token)))[0];
  }
  async markPasswordResetTokenUsed(token: string) {
    await db.update(passwordResetTokens).set({ usedAt: Date.now() }).where(eq(passwordResetTokens.token, token));
  }

  // Taxes
  async listTaxes() {
    return db.select().from(taxes);
  }
  async getTax(id: number) {
    return (await db.select().from(taxes).where(eq(taxes.id, id)))[0];
  }
  async createTax(data: InsertTax) {
    return (await db.insert(taxes).values(data).returning())[0];
  }
  async updateTax(id: number, data: Partial<InsertTax>) {
    return (await db.update(taxes).set(data).where(eq(taxes.id, id)).returning())[0];
  }
  async deleteTax(id: number) {
    const result = await db.delete(taxes).where(eq(taxes.id, id));
    return { changes: result.count ?? 0 };
  }

  // Tables (Lists module)
  async listTables() {
    return db.select().from(tables);
  }
  async createTable(data: InsertTableRow) {
    return (await db.insert(tables).values(data).returning())[0];
  }
  async updateTable(id: number, data: Partial<InsertTableRow>) {
    return (await db.update(tables).set(data).where(eq(tables.id, id)).returning())[0];
  }
  async deleteTable(id: number) {
    const result = await db.delete(tables).where(eq(tables.id, id));
    return { changes: result.count ?? 0 };
  }

  // Maintenance issues
  async listMaintenanceIssues() {
    return db.select().from(maintenanceIssues);
  }
  async getMaintenanceIssue(id: number) {
    return (await db.select().from(maintenanceIssues).where(eq(maintenanceIssues.id, id)))[0];
  }
  async createMaintenanceIssue(data: InsertMaintenanceIssue) {
    return (await db.insert(maintenanceIssues).values(data).returning())[0];
  }
  async updateMaintenanceIssue(id: number, data: Partial<InsertMaintenanceIssue>) {
    return (await db.update(maintenanceIssues).set(data).where(eq(maintenanceIssues.id, id)).returning())[0];
  }
  async deleteMaintenanceIssue(id: number) {
    const result = await db.delete(maintenanceIssues).where(eq(maintenanceIssues.id, id));
    return { changes: result.count ?? 0 };
  }

  // ---------------- Finance: Chart of Accounts ----------------
  async listChartOfAccounts() {
    return db.select().from(chartOfAccounts);
  }
  async getChartOfAccount(id: number) {
    return (await db.select().from(chartOfAccounts).where(eq(chartOfAccounts.id, id)))[0];
  }
  async createChartOfAccount(data: InsertChartOfAccount) {
    return (await db.insert(chartOfAccounts).values(data).returning())[0];
  }
  async updateChartOfAccount(id: number, data: Partial<InsertChartOfAccount>) {
    return (await db.update(chartOfAccounts).set(data).where(eq(chartOfAccounts.id, id)).returning())[0];
  }
  async deleteChartOfAccount(id: number) {
    const result = await db.delete(chartOfAccounts).where(eq(chartOfAccounts.id, id));
    return { changes: result.count ?? 0 };
  }

  // ---------------- Finance: Accounting Periods ----------------
  async listAccountingPeriods() {
    return db.select().from(accountingPeriods);
  }
  async getAccountingPeriod(id: number) {
    return (await db.select().from(accountingPeriods).where(eq(accountingPeriods.id, id)))[0];
  }
  async createAccountingPeriod(data: InsertAccountingPeriod) {
    return (await db.insert(accountingPeriods).values(data).returning())[0];
  }
  async updateAccountingPeriod(id: number, data: Partial<InsertAccountingPeriod>) {
    return (await db.update(accountingPeriods).set(data).where(eq(accountingPeriods.id, id)).returning())[0];
  }
  async deleteAccountingPeriod(id: number) {
    const result = await db.delete(accountingPeriods).where(eq(accountingPeriods.id, id));
    return { changes: result.count ?? 0 };
  }
  async findOpenPeriodForDate(dateStr: string) {
    const rows = await sql<AccountingPeriod[]>`SELECT * FROM accounting_periods WHERE ${dateStr} BETWEEN start_date AND end_date ORDER BY id DESC LIMIT 1`;
    return rows[0] as AccountingPeriod | undefined;
  }

  // ---------------- Finance: Journal Entries (General Ledger) ----------------
  async listJournalEntries() {
    return db.select().from(journalEntries);
  }
  async getJournalEntry(id: number) {
    return (await db.select().from(journalEntries).where(eq(journalEntries.id, id)))[0];
  }
  async listJournalEntryLines(journalEntryId: number) {
    return db.select().from(journalEntryLines).where(eq(journalEntryLines.journalEntryId, journalEntryId));
  }
  async postJournalEntry(entry: Omit<InsertJournalEntry, "entryNumber">, lines: Omit<InsertJournalEntryLine, "journalEntryId">[]) {
    if (!lines || lines.length < 2) {
      throw new Error("A journal entry needs at least two lines");
    }
    const totalDebit = lines.reduce((sum, l) => sum + (l.debit || 0), 0);
    const totalCredit = lines.reduce((sum, l) => sum + (l.credit || 0), 0);
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      throw new Error(`Journal entry is not balanced: total debit ${totalDebit.toFixed(2)} does not equal total credit ${totalCredit.toFixed(2)}`);
    }
    const period = await this.findOpenPeriodForDate(entry.entryDate);
    if (period && period.status === "closed") {
      throw new Error(`Accounting period "${period.name}" covering ${entry.entryDate} is closed. Reopen it before posting, or use a date in an open period.`);
    }
    const accounts = await sql<any[]>`SELECT id, code, name, type, active, blocked, kind, direct_posting AS "directPosting", control, cost_centre_rule AS "costCentreRule", cost_centre AS "costCentre" FROM chart_of_accounts WHERE id IN ${sql(lines.map((l) => l.accountId))}`;
    for (const l of lines) { const a = accounts.find((x) => x.id === l.accountId), why = a && postingProblem(a, false); if (why) throw new Error(why); }
    const entryNumber = await this.getNextSequenceNumber("journal_entry");
    return db.transaction(async (tx) => {
      const [created] = await tx.insert(journalEntries).values({
        ...entry,
        entryNumber,
        periodId: period ? period.id : (entry as any).periodId ?? null,
        status: "posted",
        takenById: currentPerson()?.id ?? null,
      }).returning();
      for (const line of lines) {
        await tx.insert(journalEntryLines).values({ ...line, costCentre: line.costCentre ?? accounts.find((x) => x.id === line.accountId)?.costCentre ?? null, journalEntryId: created.id });
      }
      return created;
    });
  }
  async cancelJournalEntry(id: number, cancelledBy: string, reason: string) {
    const entryRow = await this.getJournalEntry(id);
    if (!entryRow) return undefined;
    if (entryRow.status === "cancelled") throw new Error("This journal entry is already cancelled");
    if (entryRow.periodId) {
      const period = await this.getAccountingPeriod(entryRow.periodId);
      if (period && period.status === "closed") {
        throw new Error(`Cannot cancel: accounting period "${period.name}" is closed`);
      }
    }
    return (await db.update(journalEntries).set({
      status: "cancelled",
      cancelledAt: Date.now(),
      cancelledBy,
      cancelReason: reason,
    }).where(eq(journalEntries.id, id)).returning())[0];
  }

  // ---------------- Finance: Bank Accounts ----------------
  async listBankAccounts() {
    return db.select().from(bankAccounts);
  }
  async getBankAccount(id: number) {
    return (await db.select().from(bankAccounts).where(eq(bankAccounts.id, id)))[0];
  }
  async createBankAccount(data: InsertBankAccount) {
    return (await db.insert(bankAccounts).values(data).returning())[0];
  }
  async updateBankAccount(id: number, data: Partial<InsertBankAccount>) {
    return (await db.update(bankAccounts).set(data).where(eq(bankAccounts.id, id)).returning())[0];
  }
  async deleteBankAccount(id: number) {
    const result = await db.delete(bankAccounts).where(eq(bankAccounts.id, id));
    return { changes: result.count ?? 0 };
  }

  // ---------------- Finance: Bank Reconciliations ----------------

  // ---------------- Finance: Payment Vouchers ----------------
  async listPaymentVouchers() {
    return db.select().from(paymentVouchers);
  }
  async getPaymentVoucher(id: number) {
    return (await db.select().from(paymentVouchers).where(eq(paymentVouchers.id, id)))[0];
  }

  // ---------------- System Administration: Approval Matrix ----------------
  async listApprovalMatrixRules() {
    return db.select().from(approvalMatrixRules);
  }
  async getApprovalMatrixRule(id: number) {
    return (await db.select().from(approvalMatrixRules).where(eq(approvalMatrixRules.id, id)))[0];
  }
  async createApprovalMatrixRule(data: InsertApprovalMatrixRule) {
    return (await db.insert(approvalMatrixRules).values(data).returning())[0];
  }
  async updateApprovalMatrixRule(id: number, data: Partial<InsertApprovalMatrixRule>) {
    return (await db.update(approvalMatrixRules).set(data).where(eq(approvalMatrixRules.id, id)).returning())[0];
  }
  async deleteApprovalMatrixRule(id: number) {
    const result = await db.delete(approvalMatrixRules).where(eq(approvalMatrixRules.id, id));
    return { changes: result.count ?? 0 };
  }
  // Amount-banded resolution — used by payment_voucher, purchase_requisition,
  // purchase_order (KES) and leave_request (day-count reusing the same band fields).
  // Picks the first active rule whose [minAmount, maxAmount] band contains `amount`;
  // null maxAmount means unbounded. Returns undefined when nothing matches — callers
  // must block submission in that case per the "no-match blocks" policy.
  async resolveApprovalRuleByAmount(documentType: string, amount: number) {
    const rules = await db.select().from(approvalMatrixRules)
      .where(and(eq(approvalMatrixRules.documentType, documentType), eq(approvalMatrixRules.active, 1)));
    return rules.find((r) => amount >= r.minAmount && (r.maxAmount == null || amount <= r.maxAmount));
  }
  // Category-routed resolution — used by internal_requisition. Matches `category`
  // case-insensitively against a rule's itemCategory; falls back to a wildcard rule
  // (itemCategory left null) if no category-specific rule matches. Returns undefined
  // when nothing matches (including when there is no wildcard rule configured).
  async resolveApprovalRuleByCategory(documentType: string, category: string | null) {
    const rules = await db.select().from(approvalMatrixRules)
      .where(and(eq(approvalMatrixRules.documentType, documentType), eq(approvalMatrixRules.active, 1)));
    const normalized = (category ?? "").trim().toLowerCase();
    // Items store the category's code; a rule may hold its code or its name ("cleaning_supplies" or "Cleaning Supplies").
    const list = await this.getDefinitionListByKey("inventory_category");
    const label = list && normalized ? (await this.listDefinitionListItems(list.id)).find((i) => i.code.toLowerCase() === normalized)?.label.trim().toLowerCase() : undefined;
    const exact = rules.find((r) => { const c = r.itemCategory?.trim().toLowerCase(); return !!c && (c === normalized || c === label); });
    if (exact) return exact;
    return rules.find((r) => !r.itemCategory || !r.itemCategory.trim());
  }
  // Shared identity guard for the review/approve steps of any approval-matrix-routed
  // document. Admins always pass. Otherwise the acting user's id must match the
  // rule's reviewerUserId (stage "review") or approverUserId (stage "approve") —
  // OR, for position-routed rules (reviewerPosition/approverPosition set), the
  // acting user's linked staff record's role must match that position, case-
  // insensitively (e.g. "only the Director may approve", independent of who
  // currently holds that title).
  /** For changes to something already submitted. The refusal says who can make them. */
  async assertFinalApprover(ruleId: number | null, actor: { id: number; isAdmin: number }, what: string) {
    if (actor.isAdmin) return;
    const rule = ruleId ? await this.getApprovalMatrixRule(ruleId) : undefined;
    try { if (rule?.approverPosition?.trim() || rule?.approverUserId != null) return await this.assertApprovalActor(rule, "approve", actor); } catch { /* refused below, by name */ }
    const [person] = rule?.approverUserId != null && !rule.approverPosition?.trim() ? await db.select().from(users).where(eq(users.id, rule.approverUserId)) : [];
    const name = rule?.approverPosition?.trim() ? `someone in the "${rule.approverPosition.trim()}" position` : person ? `the final approver, ${person.fullName ?? person.username},` : "";
    throw Object.assign(new Error(`Only ${name ? `${name} or ` : ""}an administrator can ${what}.`), { status: 403 });
  }
  /** Nobody reviews or approves their own request. Administrators may, so a request never gets stuck. */
  async assertNotOwnRequest(actor: { id: number; isAdmin: number }, requestedBy: string | null | undefined, staffId?: number | null) {
    if (actor.isAdmin) return;
    const [u] = await db.select().from(users).where(eq(users.id, actor.id));
    const by = (requestedBy ?? "").trim().toLowerCase(), names = [u?.fullName, u?.username].map((x) => (x ?? "").trim().toLowerCase()).filter(Boolean);
    if ((by && names.includes(by)) || (staffId != null && u?.staffId === staffId)) throw Object.assign(new Error("You raised this request, so someone else must approve it. An administrator can."), { status: 403 });
  }
  async assertApprovalActor(rule: ApprovalMatrixRule | undefined, stage: "review" | "approve", actor: { id: number; isAdmin: number }) {
    if (actor.isAdmin) return;
    if (!rule) throw new Error("No approval rule is linked to this request — an administrator must reconfigure the Approval Matrix");
    const requiredPosition = stage === "review" ? rule.reviewerPosition : rule.approverPosition;
    if (requiredPosition && requiredPosition.trim()) {
      const [actingUser] = await db.select().from(users).where(eq(users.id, actor.id));
      const staffId = actingUser?.staffId;
      const actingStaff = staffId != null ? (await db.select().from(staff).where(eq(staff.id, staffId)))[0] : undefined;
      const actualRole = (actingStaff?.role ?? "").trim().toLowerCase();
      if (!actingStaff || actualRole !== requiredPosition.trim().toLowerCase()) {
        throw new Error(`Only a staff member in the "${requiredPosition}" position may ${stage} this request`);
      }
      return;
    }
    const requiredUserId = stage === "review" ? rule.reviewerUserId : rule.approverUserId;
    if (requiredUserId != null && actor.id !== requiredUserId) {
      throw new Error(`You are not the designated ${stage === "review" ? "reviewer" : "approver"} for this request`);
    }
  }

  // ---------------- System Administration: Table-level permissions ----------------

  // ---------------- System Administration: Definitions ----------------
  async listDefinitionLists() {
    return db.select().from(definitionLists);
  }
  async getDefinitionListByKey(listKey: string) {
    return (await db.select().from(definitionLists).where(eq(definitionLists.listKey, listKey)))[0];
  }
  async createDefinitionList(data: InsertDefinitionList) {
    return (await db.insert(definitionLists).values(data).returning())[0];
  }
  // Label/description are editable for every list, including seeded ("Built-in")
  // ones — only listKey and isSystem are immutable here, since code elsewhere
  // references listKey directly. Use updateDefinitionListItem for the options.
  async updateDefinitionList(id: number, data: { label?: string; description?: string | null }) {
    return (await db.update(definitionLists).set(data).where(eq(definitionLists.id, id)).returning())[0];
  }
  // Built-in (isSystem) lists cannot be deleted — enforced in the route layer —
  // because their listKey is referenced directly elsewhere in the codebase.
  async deleteDefinitionList(id: number) {
    await db.delete(definitionListItems).where(eq(definitionListItems.listId, id));
    const result = await db.delete(definitionLists).where(eq(definitionLists.id, id));
    return { changes: result.count ?? 0 };
  }
  async listDefinitionListItems(listId: number) {
    return db.select().from(definitionListItems).where(eq(definitionListItems.listId, listId));
  }
  async createDefinitionListItem(data: InsertDefinitionListItem) {
    return (await db.insert(definitionListItems).values(data).returning())[0];
  }
  async updateDefinitionListItem(id: number, data: Partial<InsertDefinitionListItem>) {
    return (await db.update(definitionListItems).set(data).where(eq(definitionListItems.id, id)).returning())[0];
  }
  async deleteDefinitionListItem(id: number) {
    const result = await db.delete(definitionListItems).where(eq(definitionListItems.id, id));
    return { changes: result.count ?? 0 };
  }

  // ---------------- Generic document sequence numbering ----------------
  async getNextSequenceNumber(sequenceKey: string): Promise<string> {
    const rows = await sql<{ prefix: string; next_number: number; pad_length: number }[]>`
      UPDATE document_sequences SET next_number = next_number + 1
      WHERE sequence_key = ${sequenceKey}
      RETURNING prefix, next_number, pad_length
    `;
    if (!rows[0]) {
      throw new Error(`Unknown document sequence "${sequenceKey}" — add it to document_sequences first`);
    }
    const { prefix, next_number, pad_length } = rows[0];
    const used = next_number - 1;
    return `${prefix}-${String(used).padStart(pad_length, "0")}`;
  }

  // ---------------- Finance: Reports (Trial Balance, P&L, Balance Sheet) ----------------
  // All reports only ever consider status = 'posted' journal entries —
  // cancelled entries are excluded, never physically deleted.
  async getTrialBalance(asOfDate?: string) {
    const rows = await sql<{ id: number; code: string; name: string; type: string; total_debit: number; total_credit: number }[]>`
      SELECT a.id, a.code, a.name, a.type,
        COALESCE(SUM(CASE WHEN je.status = 'posted' ${asOfDate ? sql`AND je.entry_date <= ${asOfDate}` : sql``} THEN l.debit::float8 ELSE 0 END), 0) AS total_debit,
        COALESCE(SUM(CASE WHEN je.status = 'posted' ${asOfDate ? sql`AND je.entry_date <= ${asOfDate}` : sql``} THEN l.credit::float8 ELSE 0 END), 0) AS total_credit
      FROM chart_of_accounts a
      LEFT JOIN journal_entry_lines l ON l.account_id = a.id
      LEFT JOIN journal_entries je ON je.id = l.journal_entry_id
      WHERE a.kind = 'posting'
      GROUP BY a.id, a.code, a.name, a.type
      ORDER BY a.code
    `;
    return rows.map((r) => ({
      accountId: r.id,
      code: r.code,
      name: r.name,
      type: r.type,
      totalDebit: Number(r.total_debit) || 0,
      totalCredit: Number(r.total_credit) || 0,
      balance: (Number(r.total_debit) || 0) - (Number(r.total_credit) || 0),
    }));
  }

  async getProfitAndLoss(from?: string, to?: string) {
    const rows = await sql<{ id: number; code: string; name: string; type: string; total_debit: number; total_credit: number }[]>`
      SELECT a.id, a.code, a.name, a.type,
        COALESCE(SUM(l.debit::float8), 0) AS total_debit,
        COALESCE(SUM(l.credit::float8), 0) AS total_credit
      FROM chart_of_accounts a
      JOIN journal_entry_lines l ON l.account_id = a.id
      JOIN journal_entries je ON je.id = l.journal_entry_id AND je.status = 'posted'
      WHERE a.type IN ('income', 'expense')
        ${from ? sql`AND je.entry_date >= ${from}` : sql``}
        ${to ? sql`AND je.entry_date <= ${to}` : sql``}
      GROUP BY a.id, a.code, a.name, a.type
      ORDER BY a.type DESC, a.code
    `;
    const income: any[] = [];
    const expense: any[] = [];
    for (const r of rows) {
      const net = r.type === "income" ? Number(r.total_credit) - Number(r.total_debit) : Number(r.total_debit) - Number(r.total_credit);
      const line = { accountId: r.id, code: r.code, name: r.name, amount: net };
      if (r.type === "income") income.push(line); else expense.push(line);
    }
    const totalIncome = income.reduce((s, l) => s + l.amount, 0);
    const totalExpense = expense.reduce((s, l) => s + l.amount, 0);
    return { income, expense, totalIncome, totalExpense, netProfit: totalIncome - totalExpense };
  }

  async getBalanceSheet(asOfDate?: string) {
    const rows = await sql<{ id: number; code: string; name: string; type: string; total_debit: number; total_credit: number }[]>`
      SELECT a.id, a.code, a.name, a.type,
        COALESCE(SUM(CASE WHEN je.status = 'posted' ${asOfDate ? sql`AND je.entry_date <= ${asOfDate}` : sql``} THEN l.debit::float8 ELSE 0 END), 0) AS total_debit,
        COALESCE(SUM(CASE WHEN je.status = 'posted' ${asOfDate ? sql`AND je.entry_date <= ${asOfDate}` : sql``} THEN l.credit::float8 ELSE 0 END), 0) AS total_credit
      FROM chart_of_accounts a
      LEFT JOIN journal_entry_lines l ON l.account_id = a.id
      LEFT JOIN journal_entries je ON je.id = l.journal_entry_id
      WHERE a.type IN ('asset', 'liability', 'equity') AND a.kind = 'posting'
      GROUP BY a.id, a.code, a.name, a.type
      ORDER BY a.code
    `;
    const assets: any[] = [];
    const liabilities: any[] = [];
    const equity: any[] = [];
    for (const r of rows) {
      const debit = Number(r.total_debit) || 0;
      const credit = Number(r.total_credit) || 0;
      const balance = r.type === "asset" ? debit - credit : credit - debit;
      const line = { accountId: r.id, code: r.code, name: r.name, balance };
      if (r.type === "asset") assets.push(line);
      else if (r.type === "liability") liabilities.push(line);
      else equity.push(line);
    }
    const pnl = await this.getProfitAndLoss(undefined, asOfDate);
    const totalAssets = assets.reduce((s, l) => s + l.balance, 0);
    const totalLiabilities = liabilities.reduce((s, l) => s + l.balance, 0);
    const totalEquityAccounts = equity.reduce((s, l) => s + l.balance, 0);
    const retainedEarnings = pnl.netProfit;
    const totalEquity = totalEquityAccounts + retainedEarnings;
    return {
      assets, liabilities, equity,
      retainedEarnings,
      totalAssets, totalLiabilities, totalEquity,
      totalLiabilitiesAndEquity: totalLiabilities + totalEquity,
    };
  }

  async getGeneralLedger(from?: string, to?: string) {
    const [rows, openingRows] = await Promise.all([
      sql<{
        entry_number: string; entry_date: string; je_description: string; source_module: string; status: string;
        code: string; name: string; debit: number; credit: number; line_description: string | null;
      }[]>`
        SELECT je.entry_number, je.entry_date, je.description AS je_description, je.source_module, je.status,
          a.code, a.name, l.debit, l.credit, l.description AS line_description
        FROM journal_entry_lines l
        JOIN journal_entries je ON je.id = l.journal_entry_id
        JOIN chart_of_accounts a ON a.id = l.account_id
        WHERE je.status = 'posted'
          ${from ? sql`AND je.entry_date >= ${from}` : sql``}
          ${to ? sql`AND je.entry_date <= ${to}` : sql``}
        ORDER BY je.entry_date, je.entry_number, l.id
      `,
      // Opening balance per account = everything posted strictly before the range start.
      // With no `from`, the ledger already starts at account inception, so there is nothing to carry forward.
      from
        ? sql<{ code: string; name: string; total_debit: number; total_credit: number }[]>`
            SELECT a.code, a.name,
              COALESCE(SUM(l.debit::float8) FILTER (WHERE je.id IS NOT NULL), 0) AS total_debit,
              COALESCE(SUM(l.credit::float8) FILTER (WHERE je.id IS NOT NULL), 0) AS total_credit
            FROM chart_of_accounts a
            LEFT JOIN journal_entry_lines l ON l.account_id = a.id
            LEFT JOIN journal_entries je ON je.id = l.journal_entry_id AND je.status = 'posted' AND je.entry_date < ${from}
            GROUP BY a.code, a.name
          `
        : Promise.resolve([]),
    ]);

    const lines = rows.map((r) => ({
      entryNumber: r.entry_number,
      entryDate: r.entry_date,
      description: r.line_description || r.je_description,
      sourceModule: r.source_module,
      status: r.status,
      accountCode: r.code,
      accountName: r.name,
      debit: Number(r.debit) || 0,
      credit: Number(r.credit) || 0,
    }));

    const openingBalances = new Map<string, number>();
    for (const r of openingRows as { code: string; name: string; total_debit: number; total_credit: number }[]) {
      openingBalances.set(r.code, (Number(r.total_debit) || 0) - (Number(r.total_credit) || 0));
    }

    return { lines, openingBalances };
  }

  // ================= Phase 2: Inventory =================
  async listStores() {
    return db.select().from(stores);
  }
  async getStore(id: number) {
    return (await db.select().from(stores).where(eq(stores.id, id)))[0];
  }
  async createStore(data: InsertStore) {
    return (await db.insert(stores).values(data).returning())[0];
  }
  async updateStore(id: number, data: Partial<InsertStore>) {
    return (await db.update(stores).set(data).where(eq(stores.id, id)).returning())[0];
  }
  async deleteStore(id: number) {
    await sql`DELETE FROM inventory_item_locations WHERE store_id = ${id}`;
    const result = await db.delete(stores).where(eq(stores.id, id));
    return { changes: result.count ?? 0 };
  }

  async listInventoryItems() {
    return db.select().from(inventoryItems);
  }
  async getInventoryItem(id: number) {
    return (await db.select().from(inventoryItems).where(eq(inventoryItems.id, id)))[0];
  }
  async createInventoryItem(data: InsertInventoryItem) {
    return (await db.insert(inventoryItems).values(data).returning())[0];
  }
  async updateInventoryItem(id: number, data: Partial<InsertInventoryItem>) {
    return (await db.update(inventoryItems).set(data).where(eq(inventoryItems.id, id)).returning())[0];
  }
  async deleteInventoryItem(id: number) {
    await sql`DELETE FROM inventory_item_codes WHERE item_id = ${id}`;
    await sql`DELETE FROM inventory_item_locations WHERE item_id = ${id}`;
    const result = await db.delete(inventoryItems).where(eq(inventoryItems.id, id));
    return { changes: result.count ?? 0 };
  }

  async listStockLedger(filter?: { itemId?: number; storeId?: number }) {
    if (filter?.itemId && filter?.storeId) {
      return db.select().from(stockLedger).where(and(eq(stockLedger.itemId, filter.itemId), eq(stockLedger.storeId, filter.storeId))).orderBy(desc(stockLedger.id));
    }
    if (filter?.itemId) {
      return db.select().from(stockLedger).where(eq(stockLedger.itemId, filter.itemId)).orderBy(desc(stockLedger.id));
    }
    if (filter?.storeId) {
      return db.select().from(stockLedger).where(eq(stockLedger.storeId, filter.storeId)).orderBy(desc(stockLedger.id));
    }
    return db.select().from(stockLedger).orderBy(desc(stockLedger.id));
  }
  async getStockBalance(itemId: number, storeId: number) {
    const rows = await sql<{ balance: number }[]>`
      SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0) AS balance
      FROM stock_ledger WHERE item_id = ${itemId} AND store_id = ${storeId}
    `;
    return Number(rows[0]?.balance) || 0;
  }
  async getStockBalancesByItem() {
    const rows = await sql<{ item_id: number; store_id: number; balance: number }[]>`
      SELECT item_id, store_id, COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0) AS balance
      FROM stock_ledger GROUP BY item_id, store_id
    `;
    return rows.map((r) => ({ itemId: r.item_id, storeId: r.store_id, balance: Number(r.balance) || 0 }));
  }
  /** Changes the quantity and, in the same step, the value of stock in the accounts: at the item's last unit cost, against Stock Adjustment Gain/Loss. */
  async createStockAdjustment(data: { itemId: number; storeId: number; direction: "in" | "out"; quantity: number; notes?: string; createdBy: string }) {
    const { accountByCode, postJournal, signed } = await import("./payables");
    const { hotelToday } = await import("./director");
    return sql.begin(async (tx: any) => {
      const [i] = await tx`SELECT * FROM inventory_items WHERE id = ${data.itemId} FOR UPDATE`;
      if (!i) throw new Error("Stock item not found");
      const [{ b }] = await tx`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0) AS b FROM stock_ledger WHERE item_id = ${data.itemId} AND store_id = ${data.storeId}`;
      const before = Number(b) || 0, sign = data.direction === "in" ? 1 : -1, cost = Number(i.last_unit_cost) || 0, value = Math.round(data.quantity * cost * 100) / 100;
      if (sign < 0 && data.quantity > before + 0.0001) throw new Error(`Cannot adjust out ${data.quantity}. Only ${before} in stock.`);
      if (value && !i.gl_asset_account_id) throw new Error(`${i.name} has no stock account. Choose one under GL mapping on its item card.`);
      const [e] = await tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, balance_after, notes, created_by, created_at)
        VALUES (${data.itemId}, ${data.storeId}, 'adjustment', ${data.quantity}, ${data.direction}, ${cost}, 'adjustment', ${before + sign * data.quantity}, ${data.notes ?? null}, ${data.createdBy}, ${Date.now()}) RETURNING id`;
      const text = `Stock adjustment: ${i.name}, ${data.quantity} ${i.unit_of_measure} ${data.direction}${data.notes ? ` (${data.notes})` : ""}`;
      if (value) await postJournal(tx, { date: hotelToday(), description: text, source: "inventory", sourceId: e.id, by: data.createdBy },
        [signed(i.gl_asset_account_id, sign * value, text), signed(await accountByCode(tx, "5230", "Stock Adjustment Gain/Loss"), -sign * value, text)]);
      return { id: e.id as number, value };
    }) as Promise<{ id: number; value: number }>;
  }

  // ================= Phase 2: Purchasing =================
  async listSuppliers() {
    return db.select().from(suppliers);
  }
  async getSupplier(id: number) {
    return (await db.select().from(suppliers).where(eq(suppliers.id, id)))[0];
  }
  /** Orders go only to active suppliers of the right type. Checked when an order is raised, submitted and approved. */
  private async mustSupply(supplierId: number, lines: { type: string }[]) {
    const s = await this.getSupplier(supplierId);
    if (!s) throw new Error("Choose the supplier.");
    if (s.status !== "active") throw new Error(`${s.name} is ${supplierStatus(s.status).toLowerCase()}, so it can't be given an order. Change the status on the supplier card first.`);
    const no = lines.map((l) => lineType(l.type)).find((t) => !supplies(s.supplierType, t));
    if (no) throw new Error(`${s.name} is set up as "${supplierType(s.supplierType)}" only, so it can't take ${LINE_TYPE[no].toLowerCase()} lines. Change the supplier type to Both on the supplier card first.`);
  }

  /** Checks an account is one purchases may be charged to. */
  private async expenseCheck() {
    const accounts = await this.listChartOfAccounts(), [saved] = await sql`SELECT data FROM bill_settings WHERE id = 1` as any[];
    let chosen = BILL_DEFAULTS.accounts;
    try { chosen = JSON.parse(saved?.data ?? "{}").accounts ?? chosen; } catch { /* defaults */ }
    return (id: number | null | undefined, what: string) => {
      const a = accounts.find((x) => x.id === id);
      if (!id) throw new Error(`Choose the GL expense account for "${what}".`);
      if (!a || !billable(a, chosen)) throw new Error(`${a ? `${a.code} ${a.name} isn't` : "That account isn't"} offered for purchases. Choose another account, or ask an administrator to add it in Bill settings.`);
      return a;
    };
  }
  /** A stock line has an item and no account of its own. A direct expense line has a GL expense account and no item. */
  private async readLines<T extends { type?: string; itemId?: number | null; accountId?: number | null; description: string }>(lines: T[]) {
    const check = await this.expenseCheck();
    return lines.map((l) => {
      const type = lineType(l.type), direct = type === "direct";
      if (direct && l.accountId) check(l.accountId, l.description);
      return { ...l, type, itemId: direct ? null : l.itemId ?? null, accountId: direct ? l.accountId || null : null };
    });
  }

  async listPurchaseRequisitions() {
    return db.select().from(purchaseRequisitions).orderBy(desc(purchaseRequisitions.id));
  }
  async getPurchaseRequisition(id: number) {
    return (await db.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.id, id)))[0];
  }
  async getPurchaseRequisitionLines(requisitionId: number) {
    return db.select().from(purchaseRequisitionLines).where(eq(purchaseRequisitionLines.requisitionId, requisitionId));
  }
  async createPurchaseRequisition(data: Omit<InsertPurchaseRequisition, "prNumber">, lines: Omit<InsertPurchaseRequisitionLine, "requisitionId">[]) {
    if (!lines || lines.length === 0) throw new Error("A purchase requisition needs at least one line");
    lines = await this.readLines(lines);
    const prNumber = await this.getNextSequenceNumber("purchase_requisition");
    return db.transaction(async (tx) => {
      const [created] = await tx.insert(purchaseRequisitions).values({ ...data, type: typeOf(lines), prNumber, status: "draft" } as InsertPurchaseRequisition).returning();
      for (const line of lines) {
        await tx.insert(purchaseRequisitionLines).values({ ...line, requisitionId: created.id });
      }
      return created;
    });
  }
  async updatePurchaseRequisition(id: number, data: Partial<InsertPurchaseRequisition>, lines?: Omit<InsertPurchaseRequisitionLine, "requisitionId">[]) {
    const current = await this.getPurchaseRequisition(id);
    if (!current) return undefined;
    if (current.status !== "draft") throw new Error(`Cannot edit a purchase requisition that is ${current.status.replace("_", " ")}`);
    const { type: _t, ...head } = data;
    if (lines) lines = await this.readLines(lines);
    return db.transaction(async (tx) => {
      const [updated] = await tx.update(purchaseRequisitions).set({ ...head, type: lines ? typeOf(lines) : current.type }).where(eq(purchaseRequisitions.id, id)).returning();
      if (lines) {
        await tx.delete(purchaseRequisitionLines).where(eq(purchaseRequisitionLines.requisitionId, id));
        for (const line of lines) {
          await tx.insert(purchaseRequisitionLines).values({ ...line, requisitionId: id });
        }
      }
      return updated;
    });
  }
  async submitPurchaseRequisition(id: number) {
    const current = await this.getPurchaseRequisition(id);
    if (!current) return undefined;
    if (current.status !== "draft") throw new Error(`Only a draft purchase requisition can be submitted (this one is ${current.status.replace("_", " ")})`);
    const lines = await this.getPurchaseRequisitionLines(id);
    const loose = lines.find((l) => l.type === "stock" && !l.itemId);
    if (loose) throw new Error(`"${loose.description}" isn't a stock item. Choose the item, or change its type to D (direct expense).`);
    const amount = lines.reduce((s, l) => s + l.quantity * l.estimatedUnitCost, 0);
    const rule = await this.resolveApprovalRuleByAmount("purchase_requisition", amount);
    if (!rule) throw new Error("No approval rule is configured for a purchase requisition of this amount — ask an administrator to add one in the Approval Matrix before submitting");
    const nextStatus = hasReview(rule) ? "pending_review" : "pending_approval";
    return (await db.update(purchaseRequisitions).set({ status: nextStatus, approvalRuleId: rule.id }).where(eq(purchaseRequisitions.id, id)).returning())[0];
  }
  async reviewPurchaseRequisition(id: number, actor: ApprovalActor, reviewedBy: string) {
    const current = await this.getPurchaseRequisition(id);
    if (!current) return undefined;
    if (current.status !== "pending_review") throw new Error(`Cannot review a purchase requisition that is ${current.status.replace("_", " ")}`);
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "review", actor);
    await this.assertNotOwnRequest(actor, current.requestedBy);
    return (await db.update(purchaseRequisitions).set({ status: "pending_approval", reviewedBy, reviewedAt: Date.now() }).where(eq(purchaseRequisitions.id, id)).returning())[0];
  }
  async approvePurchaseRequisition(id: number, actor: ApprovalActor, approvedBy: string, poDetails: { supplierId: number; payableAccountId: number; accounts?: Record<string, number>; expenseAccountId?: number | null; expectedDate: string; prices?: Record<number, number>; choiceNote?: string | null }) {
    const current = await this.getPurchaseRequisition(id);
    if (!current) throw new Error("Purchase requisition not found");
    if (current.status !== "pending_approval") {
      throw new Error(`Cannot approve a purchase requisition that is ${current.status.replace("_", " ")}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "approve", actor);
    await this.assertNotOwnRequest(actor, current.requestedBy);
    const lines = await this.getPurchaseRequisitionLines(id);
    if (lines.length === 0) throw new Error("Cannot approve a purchase requisition with no lines");
    // The approver settles the GL expense account of each direct line. It is recorded now and charged when the line is received.
    const check = await this.expenseCheck(), direct = lines.filter((l) => l.type === "direct");
    for (const l of direct) l.accountId = check(poDetails.accounts?.[l.id] ?? l.accountId ?? poDetails.expenseAccountId, l.description).id;
    const type = typeOf(lines), expenseAccountId = type === "direct" && direct.every((l) => l.accountId === direct[0].accountId) ? direct[0].accountId : null;
    await this.mustSupply(poDetails.supplierId, lines);
    const changes = prChanges(current.changes), change = changes.find((c) => !c.outcome);
    if (change) change.outcome = "approved";
    const poNumber = change ? "" : await this.getNextSequenceNumber("purchase_order");
    // The chosen supplier's own prices, when they were entered, go on the order in place of the estimate.
    const estimate = lines.reduce((s, l) => s + l.quantity * l.estimatedUnitCost, 0), priceOf = (l: { id: number; estimatedUnitCost: number }) => poDetails.prices?.[l.id] ?? l.estimatedUnitCost, totalAmount = lines.reduce((s, l) => s + l.quantity * priceOf(l), 0);
    if (rule && totalAmount > estimate + 0.005 && (await this.resolveApprovalRuleByAmount("purchase_requisition", totalAmount))?.id !== rule.id) throw new Error(`These prices bring the order to KES ${totalAmount.toLocaleString("en-KE")}, which another approval rule covers. Reject this requisition and raise it again with the new prices.`);
    return db.transaction(async (tx) => {
      const [held] = change ? await tx.select().from(purchaseOrders).where(eq(purchaseOrders.requisitionId, id)).for("update") : [];
      if (change && (!held || !poHeld(held))) throw new Error("The order held for this requisition can no longer be changed");
      const [updatedPr] = await tx.update(purchaseRequisitions).set({
        status: "approved", approvedBy, approvedAt: Date.now(), changes: change ? JSON.stringify(changes) : current.changes,
      }).where(and(eq(purchaseRequisitions.id, id), eq(purchaseRequisitions.status, "pending_approval"))).returning();
      if (!updatedPr) throw new Error("This purchase requisition has already been decided");
      // A changed requisition brings its own order up to date under the same number. The first approval raises the order.
      const [po] = held ? await tx.update(purchaseOrders).set({
        supplierId: poDetails.supplierId, type, payableAccountId: poDetails.payableAccountId, expenseAccountId,
        expectedDate: poDetails.expectedDate, choiceNote: poDetails.choiceNote ?? null, status: "approved", totalAmount, approvedBy, approvedAt: Date.now(),
      }).where(eq(purchaseOrders.id, held.id)).returning() : await tx.insert(purchaseOrders).values({
        poNumber,
        requisitionId: id,
        supplierId: poDetails.supplierId,
        type,
        status: "approved",
        payableAccountId: poDetails.payableAccountId,
        expenseAccountId,
        expectedDate: poDetails.expectedDate,
        choiceNote: poDetails.choiceNote ?? null,
        totalAmount,
        createdBy: approvedBy,
        createdAt: Date.now(),
        approvedBy,
        approvedAt: Date.now(),
      } as InsertPurchaseOrder).returning();
      await this.signOrder(tx, po.id, actor.id);
      if (held) await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.poId, held.id));
      for (const line of lines) {
        if (line.type === "direct") await tx.update(purchaseRequisitionLines).set({ accountId: line.accountId }).where(eq(purchaseRequisitionLines.id, line.id));
        await tx.insert(purchaseOrderLines).values({
          poId: po.id,
          type: line.type,
          accountId: line.accountId,
          itemId: line.itemId,
          description: line.description,
          quantity: line.quantity,
          unitOfMeasure: line.unitOfMeasure,
          unitCost: priceOf(line),
          lineTotal: line.quantity * priceOf(line),
          quantityReceived: 0,
        } as typeof purchaseOrderLines.$inferInsert);
      }
      await this.fixOrderAccounts(tx, po.id);
      return { requisition: updatedPr, purchaseOrder: po };
    });
  }
  async rejectPurchaseRequisition(id: number, actor: ApprovalActor, reason: string) {
    const current = await this.getPurchaseRequisition(id);
    if (!current) return undefined;
    if (current.status !== "pending_approval" && current.status !== "pending_review") {
      throw new Error(`Cannot reject a purchase requisition that is ${current.status.replace("_", " ")}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, current.status === "pending_review" ? "review" : "approve", actor);
    if (openChange(current.changes)) return this.undoChange(id, reason);
    return (await db.update(purchaseRequisitions).set({ status: "rejected", rejectedReason: reason }).where(eq(purchaseRequisitions.id, id)).returning())[0];
  }
  /** Changing an approved requisition sends it back for approval and holds its order, which can't be received or billed until then. */
  async changePurchaseRequisition(id: number, by: string, reason: string, data: { purpose: string; department: string | null }, lines: Omit<InsertPurchaseRequisitionLine, "requisitionId">[]) {
    lines = await this.readLines(lines);
    const names = new Map((await this.listChartOfAccounts()).map((a) => [a.id, `${a.code} ${a.name}`]));
    const amount = lines.reduce((s, l) => s + l.quantity * (l.estimatedUnitCost ?? 0), 0);
    const rule = await this.resolveApprovalRuleByAmount("purchase_requisition", amount);
    if (!rule) throw new Error("No approval rule is configured for a purchase requisition of this amount — ask an administrator to add one in the Approval Matrix first");
    return db.transaction(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.requisitionId, id)).for("update");
      const [pr] = await tx.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.id, id)).for("update");
      if (!pr) return undefined;
      if (pr.status !== "approved") throw new Error(`Only an approved purchase requisition is changed this way (this one is ${pr.status.replace("_", " ")})`);
      if (!po || po.status !== "approved") throw new Error(`${pr.prNumber} can't be changed: its order${po ? ` ${po.poNumber} is ${poPlain(po.status)}` : " is missing"}. Raise a new requisition for anything else needed.`);
      const bad = lines.find((l) => l.type === "stock" && !l.itemId);
      if (bad) throw new Error(`"${bad.description}" isn't a stock item. Choose the item, or change its type to D (direct expense).`);
      const bills = await tx.execute(dsql`SELECT bill_number FROM supplier_bills WHERE po_id = ${po.id} AND status NOT IN ('cancelled', 'rejected') ORDER BY id LIMIT 1`) as any;
      const bill = (bills.rows ?? bills)[0];
      const [came] = await tx.select().from(goodsReceipts).where(eq(goodsReceipts.poId, po.id)).limit(1);
      if (came) throw new Error(`${pr.prNumber} can't be changed: ${came.grnNumber} was recorded on its order ${po.poNumber}. Cancel the order and raise a new requisition.`);
      if (bill) throw new Error(`${bill.bill_number} is recorded against ${po.poNumber}. Cancel the bill first.`);
      const old = await tx.select().from(purchaseRequisitionLines).where(eq(purchaseRequisitionLines.requisitionId, id)).orderBy(purchaseRequisitionLines.id);
      const show = (l: any) => `${l.description}: ${l.quantity}${l.unitOfMeasure ? ` ${l.unitOfMeasure}` : ""} at KES ${Number(l.estimatedUnitCost ?? 0).toLocaleString("en-KE")}${l.type === "direct" ? `, direct expense${l.accountId ? ` on ${names.get(l.accountId) ?? "another account"}` : ""}` : ""}`;
      const was = old.map(show), now = lines.map(show), what = [...was.filter((x) => !now.includes(x)).map((x) => `Was ${x}`), ...now.filter((x) => !was.includes(x)).map((x) => `Now ${x}`)];
      if (pr.purpose !== data.purpose) what.push(`Purpose was ${pr.purpose}`);
      if ((pr.department ?? "") !== (data.department ?? "")) what.push(`Department was ${pr.department || "blank"}`);
      if (!what.length && JSON.stringify(old.map((l) => [l.type === "direct" ? null : l.itemId, l.notes])) === JSON.stringify(lines.map((l) => [l.itemId ?? null, l.notes ?? null]))) throw new Error("Nothing was changed");
      const { purpose, department, type, approvalRuleId, reviewedBy, reviewedAt, approvedBy, approvedAt } = pr;
      const changes = [...prChanges(pr.changes), { at: Date.now(), by, reason, what, before: { purpose, department, type, approvalRuleId, reviewedBy, reviewedAt, approvedBy, approvedAt, lines: old.map(({ id: _i, requisitionId: _r, ...l }) => l) } }];
      const [updated] = await tx.update(purchaseRequisitions).set({ ...data, type: typeOf(lines), status: hasReview(rule) ? "pending_review" : "pending_approval", approvalRuleId: rule.id, reviewedBy: null, reviewedAt: null, approvedBy: null, approvedAt: null, changes: JSON.stringify(changes) }).where(eq(purchaseRequisitions.id, id)).returning();
      await tx.delete(purchaseRequisitionLines).where(eq(purchaseRequisitionLines.requisitionId, id));
      for (const line of lines) await tx.insert(purchaseRequisitionLines).values({ ...line, requisitionId: id });
      await tx.update(purchaseOrders).set({ status: "pending_approval" }).where(eq(purchaseOrders.id, po.id));
      return { requisition: updated, order: po };
    });
  }
  /** A rejected change leaves the requisition and its order as they were last approved. */
  private async undoChange(id: number, reason: string) {
    return db.transaction(async (tx) => {
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.requisitionId, id)).for("update");
      const [pr] = await tx.select().from(purchaseRequisitions).where(eq(purchaseRequisitions.id, id)).for("update");
      const changes = prChanges(pr.changes), change = changes.find((c) => !c.outcome);
      if (!change || !po || !poHeld(po)) throw new Error("This change has already been decided");
      change.outcome = "rejected";
      const { lines, ...before } = change.before;
      await tx.delete(purchaseRequisitionLines).where(eq(purchaseRequisitionLines.requisitionId, id));
      for (const line of lines) await tx.insert(purchaseRequisitionLines).values({ ...line, type: lineType(line.type ?? pr.type), requisitionId: id });
      await tx.update(purchaseOrders).set({ status: "approved" }).where(eq(purchaseOrders.id, po.id));
      return (await tx.update(purchaseRequisitions).set({ ...before, status: "approved", rejectedReason: reason, changes: JSON.stringify(changes) }).where(eq(purchaseRequisitions.id, id)).returning())[0];
    });
  }
  async cancelPurchaseRequisition(id: number, reason: string) {
    const current = await this.getPurchaseRequisition(id);
    if (!current) return undefined;
    if (current.status === "approved") throw new Error("Cannot cancel an approved purchase requisition — cancel its linked purchase order instead");
    if (current.status === "cancelled") throw new Error("This purchase requisition is already cancelled");
    if (openChange(current.changes)) throw new Error("This requisition's order is on hold. Cancel the order under Purchase Orders, and the requisition is cancelled with it.");
    return (await db.update(purchaseRequisitions).set({ status: "cancelled", cancelReason: reason }).where(eq(purchaseRequisitions.id, id)).returning())[0];
  }

  async listPurchaseOrders() {
    return db.select().from(purchaseOrders).orderBy(desc(purchaseOrders.id));
  }
  async getPurchaseOrder(id: number) {
    return (await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)))[0];
  }
  async getPurchaseOrderLines(poId: number) {
    return db.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
  }
  /** Settles which accounts an order uses while it is being raised. Receipts and bills follow it and can't change it. */
  private async fixOrderAccounts(tx: any, poId: number) {
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    const accounts = await tx.select().from(chartOfAccounts) as any[], owed = accounts.find((a) => a.id === po.payableAccountId);
    if (!owed || !supplierPayable(owed)) throw new Error("Choose Accounts Payable as the payable account.");
    const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId)) as any[];
    const check = await this.expenseCheck();
    for (const l of lines) {
      if (l.type === "direct") {
        const { id } = check(l.accountId ?? po.expenseAccountId, l.description);
        if (id !== l.accountId) await tx.update(purchaseOrderLines).set({ accountId: id }).where(eq(purchaseOrderLines.id, l.id));
        continue;
      }
      if (!l.itemId) throw new Error(`"${l.description}" isn't a stock item. Choose the item, or change its type to D (direct expense).`);
      const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, l.itemId));
      if (!item?.glAssetAccountId) throw new Error(`"${item?.name ?? l.description}" has no stock account. Choose one under GL mapping on its item card first.`);
      await tx.update(purchaseOrderLines).set({ accountId: item.glAssetAccountId }).where(eq(purchaseOrderLines.id, l.id));
    }
  }
  async submitPurchaseOrder(id: number) {
    const current = await this.getPurchaseOrder(id);
    if (!current) return undefined;
    if (current.status !== "draft") throw new Error(`Only a draft purchase order can be submitted (this one is ${poPlain(current.status)})`);
    if (current.requisitionId == null) throw new Error(PO_NEEDS_PR);
    await this.mustSupply(current.supplierId, await this.getPurchaseOrderLines(id));
    await db.transaction((tx) => this.fixOrderAccounts(tx, id));
    const rule = await this.resolveApprovalRuleByAmount("purchase_order", current.totalAmount);
    if (!rule) throw new Error("No approval rule is configured for a purchase order of this amount — ask an administrator to add one in the Approval Matrix before submitting");
    const nextStatus = hasReview(rule) ? "pending_review" : "pending_approval";
    return (await db.update(purchaseOrders).set({ status: nextStatus, approvalRuleId: rule.id }).where(eq(purchaseOrders.id, id)).returning())[0];
  }
  async reviewPurchaseOrder(id: number, actor: ApprovalActor, reviewedBy: string) {
    const current = await this.getPurchaseOrder(id);
    if (!current) return undefined;
    if (poHeld(current)) throw new Error(`${current.poNumber} is on hold until the change to its requisition is approved. Decide it on the requisition.`);
    if (current.requisitionId == null) throw new Error(PO_NEEDS_PR);
    if (current.status !== "pending_review") throw new Error(`Cannot review a purchase order that is ${poPlain(current.status)}`);
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "review", actor);
    await this.assertNotOwnRequest(actor, (await this.getPurchaseRequisition(current.requisitionId))?.requestedBy); // the order itself is made by the requisition's approver
    return (await db.update(purchaseOrders).set({ status: "pending_approval", reviewedBy, reviewedAt: Date.now() }).where(eq(purchaseOrders.id, id)).returning())[0];
  }
  /** The approver's signature goes on the order in the same save as the approval. */
  private async signOrder(tx: any, id: number, userId: number) {
    const { signFor } = await import("./stamp");
    await signFor((s: TemplateStringsArray, ...v: any[]) => tx.execute(dsql(s, ...v)), "purchase_order", id, userId);
  }
  async approvePurchaseOrder(id: number, actor: ApprovalActor, approvedBy: string) {
    const current = await this.getPurchaseOrder(id);
    if (!current) return undefined;
    if (poHeld(current)) throw new Error(`${current.poNumber} is on hold until the change to its requisition is approved. Decide it on the requisition.`);
    if (current.requisitionId == null) throw new Error(PO_NEEDS_PR);
    if (current.status !== "pending_approval") {
      throw new Error(`Cannot approve a purchase order that is ${poPlain(current.status)}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "approve", actor);
    await this.assertNotOwnRequest(actor, (await this.getPurchaseRequisition(current.requisitionId))?.requestedBy); // the order itself is made by the requisition's approver
    await this.mustSupply(current.supplierId, await this.getPurchaseOrderLines(id));
    return db.transaction(async (tx) => {
      const [po] = await tx.update(purchaseOrders).set({ status: "approved", approvedBy, approvedAt: Date.now() }).where(eq(purchaseOrders.id, id)).returning();
      await this.signOrder(tx, id, actor.id);
      return po;
    });
  }
  async rejectPurchaseOrder(id: number, actor: ApprovalActor, reason: string) {
    const current = await this.getPurchaseOrder(id);
    if (!current) return undefined;
    if (poHeld(current)) throw new Error(`${current.poNumber} is on hold until the change to its requisition is approved. Decide it on the requisition.`);
    if (current.status !== "pending_approval" && current.status !== "pending_review") {
      throw new Error(`Cannot reject a purchase order that is ${poPlain(current.status)}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, current.status === "pending_review" ? "review" : "approve", actor);
    return (await db.update(purchaseOrders).set({ status: "rejected", rejectedReason: reason }).where(eq(purchaseOrders.id, id)).returning())[0];
  }
  async receiveGoods(poId: number, data: { storeId?: number | null; receivedBy: string; lines: { poLineId: number; quantityReceived: number; unitCost: number }[]; notes?: string }) {
    const po = await this.getPurchaseOrder(poId);
    if (!po) throw new Error("Purchase order not found");
    if (po.status !== "approved" && po.status !== "partially_received") {
      throw new Error(`Cannot receive goods against a purchase order that is ${poPlain(po.status)}`);
    }
    if (!data.lines || data.lines.length === 0) throw new Error("At least one line must be received");
    if (data.lines.some((l) => !(l.quantityReceived > 0) || !(l.unitCost >= 0))) throw new Error("Enter a quantity above zero and a unit cost for each line received");
    if (new Set(data.lines.map((l) => l.poLineId)).size !== data.lines.length) throw new Error("Enter each order line once");
    // Checked first, so stock never comes in without its accounting entry.
    const today = nairobiDay(), period = await this.findOpenPeriodForDate(today);
    if (period?.status === "closed") throw new Error(`Accounting period "${period.name}" covering ${today} is closed. Reopen it before receiving goods.`);
    const grnNumber = await this.getNextSequenceNumber("goods_receipt");

    const { grn, jeLines, totalReceivedValue } = await db.transaction(async (tx) => {
      // The order is held while goods come in, so two receipts can't share a balance and a cancellation can't slip between.
      const [now] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId)).for("update");
      if (now.status !== "approved" && now.status !== "partially_received") throw new Error(`Cannot receive goods against a purchase order that is ${poPlain(now.status)}`);
      const poLines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
      // Stock lines go into a store. Direct expense lines need none.
      const stocked = data.lines.some((r) => poLines.find((l) => l.id === r.poLineId)?.type === "stock"), storeId = stocked ? Number(data.storeId) || 0 : null;
      if (stocked && !(await tx.select().from(stores).where(eq(stores.id, storeId!)))[0]) throw new Error("Choose the store the stock items go into");
      const [grnRow] = await tx.insert(goodsReceipts).values({
        grnNumber, poId, storeId, receivedBy: data.receivedBy, receivedAt: Date.now(), status: "completed", notes: data.notes,
      } as InsertGoodsReceipt).returning();

      const lines: { accountId: number; debit: number; credit: number; description: string }[] = [];
      let totalValue = 0;

      for (const recvLine of data.lines) {
        const poLine = poLines.find((l) => l.id === recvLine.poLineId);
        if (!poLine) throw new Error(`Purchase order line ${recvLine.poLineId} not found on this order`);
        const direct = poLine.type === "direct";
        if (!direct && !poLine.itemId) throw new Error(`Purchase order line ${recvLine.poLineId} has no catalogued item and cannot be received into stock`);
        const remaining = poLine.quantity - poLine.quantityReceived;
        if (recvLine.quantityReceived > remaining + 0.0001) {
          throw new Error(`Cannot receive ${recvLine.quantityReceived} of "${poLine.description}" — only ${Math.round(remaining * 1000) / 1000} remaining`);
        }
        // Goods that replace a return come in first, at the cost the returned ones went out at. The rest come in at the cost entered.
        const owed = await tx.execute(dsql`SELECT l.id, l.quantity, l.value, l.quantity - l.replaced - l.short AS rest FROM supplier_return_lines l JOIN supplier_returns r ON r.id = l.return_id
          WHERE l.po_line_id = ${poLine.id} AND r.status = 'posted' AND r.replace = 1 AND l.quantity - l.replaced - l.short > 0.0001 ORDER BY l.id FOR UPDATE OF l`) as any;
        const parts: { quantity: number; unitCost: number; replaces: number | null }[] = [];
        let left = recvLine.quantityReceived;
        for (const o of (owed.rows ?? owed) as any[]) {
          if (left <= 0.0001) break;
          const quantity = Math.min(left, Number(o.rest));
          parts.push({ quantity, unitCost: Number(o.value) / Number(o.quantity), replaces: o.id });
          await tx.execute(dsql`UPDATE supplier_return_lines SET replaced = replaced + ${quantity} WHERE id = ${o.id}`);
          left -= quantity;
        }
        if (left > 0.0001) parts.push({ quantity: left, unitCost: recvLine.unitCost, replaces: null });
        for (const p of parts) await tx.insert(goodsReceiptLines).values({ grnId: grnRow.id, poLineId: poLine.id, itemId: direct ? null : poLine.itemId, quantityReceived: p.quantity, unitCost: p.unitCost, replaces: p.replaces });
        await tx.update(purchaseOrderLines).set({ quantityReceived: poLine.quantityReceived + recvLine.quantityReceived }).where(eq(purchaseOrderLines.id, poLine.id));

        const lineValue = parts.reduce((s, p) => s + p.quantity * p.unitCost, 0);
        totalValue += lineValue;
        const charge = (accountId: number, name: string) => {
          const same = lines.find((l) => l.accountId === accountId);
          if (same) same.debit += lineValue;
          else lines.push({ accountId, debit: lineValue, credit: 0, description: `Goods receipt ${grnNumber} — ${name}` });
        };
        if (direct) {
          // This is where the expense recorded on the order is recognised. Stock is not touched.
          const account = poLine.accountId ?? po.expenseAccountId;
          if (!account) throw new Error(`"${poLine.description}" has no GL expense account. Change the requisition and choose one.`);
          charge(account, poLine.description);
          continue;
        }

        const [item] = await tx.select().from(inventoryItems).where(eq(inventoryItems.id, poLine.itemId!));
        if (!item) throw new Error(`Inventory item ${poLine.itemId} not found`);
        const stockAccount = poLine.accountId ?? item.glAssetAccountId;
        if (!stockAccount) throw new Error(`Item "${item.name}" has no stock account. Choose one under GL mapping on its item card, then receive the goods.`);

        const priorRows = await tx.select().from(stockLedger).where(and(eq(stockLedger.itemId, item.id), eq(stockLedger.storeId, storeId!)));
        let balanceAfter = priorRows.reduce((s, r) => s + (r.direction === "in" ? r.quantity : -r.quantity), 0);
        for (const p of parts) await tx.insert(stockLedger).values({
          itemId: item.id, storeId, transactionType: "goods_receipt",
          quantity: p.quantity, direction: "in", unitCost: p.unitCost,
          referenceType: "goods_receipt", referenceId: grnRow.id, balanceAfter: (balanceAfter += p.quantity),
          notes: data.notes, createdBy: data.receivedBy, createdAt: Date.now(),
        } as InsertStockLedger);

        await tx.update(inventoryItems).set({ lastUnitCost: parts[parts.length - 1].unitCost }).where(eq(inventoryItems.id, item.id));
        charge(stockAccount, item.name);
      }

      const refreshedLines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.poId, poId));
      const allReceived = refreshedLines.every((l) => l.quantityReceived >= l.quantity - 0.0001);
      await tx.update(purchaseOrders).set({ status: allReceived ? "received" : "partially_received" }).where(eq(purchaseOrders.id, poId));

      return { grn: grnRow, jeLines: lines, totalReceivedValue: totalValue };
    });

    if (totalReceivedValue > 0) {
      jeLines.push({ accountId: po.payableAccountId, debit: 0, credit: totalReceivedValue, description: `Goods receipt ${grnNumber} — PO ${po.poNumber}` });
      await this.postJournalEntry(
        {
          entryDate: nairobiDay(),
          description: `Goods receipt ${grnNumber} against PO ${po.poNumber}`,
          sourceModule: "inventory",
          sourceId: grn.id,
          createdBy: data.receivedBy,
          createdAt: Date.now(),
        } as any,
        jeLines,
      );
    }

    return grn;
  }

  async listGoodsReceipts() {
    return db.select().from(goodsReceipts).orderBy(desc(goodsReceipts.id));
  }
  async getGoodsReceipt(id: number) {
    return (await db.select().from(goodsReceipts).where(eq(goodsReceipts.id, id)))[0];
  }
  async getGoodsReceiptLines(grnId: number) {
    return db.select().from(goodsReceiptLines).where(eq(goodsReceiptLines.grnId, grnId));
  }

  // ================= Phase 2: Internal Requisitions =================
  async listInternalRequisitions() {
    return db.select().from(internalRequisitions).orderBy(desc(internalRequisitions.id));
  }
  async getInternalRequisition(id: number) {
    return (await db.select().from(internalRequisitions).where(eq(internalRequisitions.id, id)))[0];
  }
  async getInternalRequisitionLines(requisitionId: number) {
    return db.select().from(internalRequisitionLines).where(eq(internalRequisitionLines.requisitionId, requisitionId));
  }
  /** Only items ticked "Can be loaned" may go out on loan. Checked when drafted, submitted and issued. */
  private async assertLoanable(type: string | null | undefined, lines: { itemId: number }[]) {
    if (type !== "loan" || !lines.length) return;
    const items = await db.select().from(inventoryItems).where(inArray(inventoryItems.id, lines.map((l) => l.itemId)));
    const not = items.find((i) => !i.loanable || !i.internalUse);
    if (not) throw new Error(`${not.name} can't be loaned. Tick "Can be loaned" on its stock card in Inventory first.`);
  }
  /** A loan needs a date to come back by; anything else has none. */
  private returnBy(type: string | null | undefined, date: string | null | undefined): string | null {
    if (type !== "loan") return null;
    const problem = returnByProblem(date);
    if (problem) throw new Error(problem);
    return date!;
  }
  async createInternalRequisition(data: Omit<InsertInternalRequisition, "irNumber">, lines: Omit<InsertInternalRequisitionLine, "requisitionId">[]) {
    if (!lines || lines.length === 0) throw new Error("An internal requisition needs at least one line");
    if (data.type === "permanent" && !data.expenseAccountId) {
      throw new Error("A permanent-type internal requisition requires an expense account");
    }
    await this.assertLoanable(data.type, lines);
    const returnBy = this.returnBy(data.type, data.returnBy);
    const irNumber = await this.getNextSequenceNumber("internal_requisition");
    return db.transaction(async (tx) => {
      const [created] = await tx.insert(internalRequisitions).values({ ...data, returnBy, irNumber, status: "draft" } as InsertInternalRequisition).returning();
      for (const line of lines) {
        await tx.insert(internalRequisitionLines).values({ ...line, requisitionId: created.id, quantityIssued: 0, quantityReturned: 0 });
      }
      return created;
    });
  }
  async updateInternalRequisition(id: number, data: Partial<InsertInternalRequisition>, lines?: Omit<InsertInternalRequisitionLine, "requisitionId">[]) {
    const current = await this.getInternalRequisition(id);
    if (!current) return undefined;
    if (current.status !== "draft") throw new Error(`Cannot edit an internal requisition that is ${current.status.replace("_", " ")}`);
    await this.assertLoanable(data.type ?? current.type, lines ?? await this.getInternalRequisitionLines(id));
    if (data.returnBy !== undefined || data.type !== undefined) data = { ...data, returnBy: this.returnBy(data.type ?? current.type, data.returnBy === undefined ? current.returnBy : data.returnBy) };
    return db.transaction(async (tx) => {
      const [updated] = await tx.update(internalRequisitions).set(data).where(eq(internalRequisitions.id, id)).returning();
      if (lines) {
        await tx.delete(internalRequisitionLines).where(eq(internalRequisitionLines.requisitionId, id));
        for (const line of lines) {
          await tx.insert(internalRequisitionLines).values({ ...line, requisitionId: id, quantityIssued: 0, quantityReturned: 0 });
        }
      }
      return updated;
    });
  }
  // Determines the single item category this requisition's lines route by.
  // Throws if lines span more than one distinct category — category-based
  // routing is ambiguous in that case and the requisition should be split.
  private async resolveInternalRequisitionCategory(lines: InternalRequisitionLine[]): Promise<string | null> {
    const itemIds = Array.from(new Set(lines.map((l) => l.itemId)));
    const items = itemIds.length ? await db.select().from(inventoryItems).where(inArray(inventoryItems.id, itemIds)) : [];
    const categories = Array.from(new Set(items.map((i) => (i.category || "").trim().toLowerCase()).filter(Boolean)));
    if (categories.length > 1) {
      throw new Error("This internal requisition's items span more than one category, so approval routing is ambiguous — please split it into separate requisitions, one per category");
    }
    return categories[0] ?? null;
  }
  async submitInternalRequisition(id: number) {
    const current = await this.getInternalRequisition(id);
    if (!current) return undefined;
    if (current.status !== "draft") throw new Error(`Only a draft internal requisition can be submitted (this one is ${current.status.replace("_", " ")})`);
    const lines = await this.getInternalRequisitionLines(id);
    await this.assertLoanable(current.type, lines);
    this.returnBy(current.type, current.returnBy);
    const category = await this.resolveInternalRequisitionCategory(lines);
    const rule = await this.resolveApprovalRuleByCategory("internal_requisition", category);
    if (!rule) throw new Error("No approval rule is configured for this item category — ask an administrator to add one (or a catch-all rule) in the Approval Matrix before submitting");
    const nextStatus = hasReview(rule) ? "pending_review" : "pending_approval";
    return (await db.update(internalRequisitions).set({ status: nextStatus, approvalRuleId: rule.id }).where(eq(internalRequisitions.id, id)).returning())[0];
  }
  async reviewInternalRequisition(id: number, actor: ApprovalActor, reviewedBy: string) {
    const current = await this.getInternalRequisition(id);
    if (!current) return undefined;
    if (current.status !== "pending_review") throw new Error(`Cannot review an internal requisition that is ${current.status.replace("_", " ")}`);
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "review", actor);
    await this.assertNotOwnRequest(actor, current.requestedBy);
    return (await db.update(internalRequisitions).set({ status: "pending_approval", reviewedBy, reviewedAt: Date.now() }).where(eq(internalRequisitions.id, id)).returning())[0];
  }
  async approveInternalRequisition(id: number, actor: ApprovalActor, approvedBy: string) {
    const current = await this.getInternalRequisition(id);
    if (!current) return undefined;
    if (current.status !== "pending_approval") {
      throw new Error(`Cannot approve an internal requisition that is ${current.status.replace("_", " ")}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "approve", actor);
    await this.assertNotOwnRequest(actor, current.requestedBy);
    // One at a time, so two requisitions can't both be promised the same stock.
    const [{ oneAtATime }, { availableStock }] = await Promise.all([import("./guards"), import("./available")]);
    await oneAtATime(async () => {
    const wanted = await sql`SELECT l.item_id, i.name, i.unit_of_measure AS unit, SUM(l.quantity_requested - l.quantity_issued)::float8 AS qty FROM internal_requisition_lines l JOIN inventory_items i ON i.id = l.item_id WHERE l.requisition_id = ${id} GROUP BY 1, 2, 3 ORDER BY i.name` as any[];
    const free = (await availableStock(id)).filter((a) => a.storeId === current.storeId);
    const short = wanted.map((w) => ({ ...w, has: free.find((a) => a.itemId === w.item_id)?.available ?? 0 })).filter((w) => w.qty > w.has + 0.0001);
    if (short.length) throw new Error(`Not enough available to issue: ${short.map((w) => `${w.name} (asked ${w.qty}, available ${w.has} ${w.unit ?? ""})`.replace(" )", ")")).join(", ")}. Reduce the quantity or buy more first`);
    // Approval and its picking slip are saved together. Stock moves later, when the slip is posted.
    await sql.begin(async (tx: any) => {
      const [r] = await tx`UPDATE internal_requisitions SET status = 'approved', approved_by = ${approvedBy}, approved_at = ${Date.now()} WHERE id = ${id} AND status = 'pending_approval' RETURNING store_id`;
      if (!r) throw new Error("This internal requisition has already been changed. Refresh the page.");
      await openSlip(tx, id, r.store_id);
      await (await import("./stamp")).signFor(tx, "internal_requisition", id, actor.id);
    });
    });
    return this.getInternalRequisition(id);
  }
  async rejectInternalRequisition(id: number, actor: ApprovalActor, reason: string) {
    const current = await this.getInternalRequisition(id);
    if (!current) return undefined;
    if (current.status !== "pending_approval" && current.status !== "pending_review") {
      throw new Error(`Cannot reject an internal requisition that is ${current.status.replace("_", " ")}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, current.status === "pending_review" ? "review" : "approve", actor);
    return (await db.update(internalRequisitions).set({ status: "rejected", rejectedReason: reason }).where(eq(internalRequisitions.id, id)).returning())[0];
  }
  async returnLoanItem(lineId: number, data: { quantityReturned: number; returnedBy: string; condition?: string; notes?: string }) {
    const [line] = await db.select().from(internalRequisitionLines).where(eq(internalRequisitionLines.id, lineId));
    if (!line) throw new Error("Internal requisition line not found");
    const [requisition] = await db.select().from(internalRequisitions).where(eq(internalRequisitions.id, line.requisitionId));
    if (!requisition) throw new Error("Internal requisition not found");
    if (requisition.type !== "loan") throw new Error("Only loan-type internal requisitions accept returns");
    if (requisition.status !== "issued") throw new Error(`Cannot return items for a requisition that is ${requisition.status.replace("_", " ")}`);
    const outstandingQty = line.quantityIssued - line.quantityReturned;
    if (data.quantityReturned > outstandingQty + 0.0001) {
      throw new Error(`Cannot return ${data.quantityReturned} — only ${outstandingQty} outstanding on loan`);
    }
    return db.transaction(async (tx) => {
      // The picking slip may have been reversed, or the item returned, since the page was opened.
      const [held] = await tx.select().from(internalRequisitions).where(eq(internalRequisitions.id, requisition.id)).for("update");
      const [now] = await tx.select().from(internalRequisitionLines).where(eq(internalRequisitionLines.id, lineId));
      if (held?.status !== "issued" || now.quantityReturned !== line.quantityReturned) throw new Error("This loan has just been changed. Refresh the page.");
      const priorRows = await tx.select().from(stockLedger).where(and(eq(stockLedger.itemId, line.itemId), eq(stockLedger.storeId, requisition.storeId)));
      const currentBalance = priorRows.reduce((s, r) => s + (r.direction === "in" ? r.quantity : -r.quantity), 0);
      const balanceAfter = currentBalance + data.quantityReturned;
      await tx.insert(stockLedger).values({
        itemId: line.itemId, storeId: requisition.storeId, transactionType: "loan_return",
        quantity: data.quantityReturned, direction: "in", unitCost: 0,
        referenceType: "internal_requisition", referenceId: requisition.id,
        balanceAfter, notes: data.notes, createdBy: data.returnedBy, createdAt: Date.now(),
      } as InsertStockLedger);
      await tx.update(internalRequisitionLines).set({ quantityReturned: line.quantityReturned + data.quantityReturned }).where(eq(internalRequisitionLines.id, lineId));
      const [created] = await tx.insert(loanReturns).values({
        requisitionLineId: lineId, quantityReturned: data.quantityReturned, returnedAt: Date.now(),
        returnedBy: data.returnedBy, condition: data.condition, notes: data.notes,
      } as InsertLoanReturn).returning();
      return created;
    });
  }
  async cancelInternalRequisition(id: number, reason: string) {
    const current = await this.getInternalRequisition(id);
    if (!current) return undefined;
    if (current.status === "issued") throw new Error("Cannot cancel an internal requisition that has already been issued");
    if (current.status === "cancelled") throw new Error("This internal requisition is already cancelled");
    await sql.begin(async (tx: any) => {
      const [r] = await tx`UPDATE internal_requisitions SET status = 'cancelled', cancel_reason = ${reason} WHERE id = ${id} AND status NOT IN ('issued', 'cancelled') RETURNING id`;
      if (!r) throw new Error("This internal requisition has already been changed. Refresh the page.");
      await tx`UPDATE picking_slips SET status = 'cancelled' WHERE requisition_id = ${id} AND status = 'waiting'`;
    });
    return this.getInternalRequisition(id);
  }

  // ================= Phase 7: Temporary Labor Requisitions =================
  // Authorizes hiring temporary workers, per role, ahead of time. Requester must
  // hold the "hr" module (enforced in routes.ts via requireModule). Routed through
  // the same Approval Matrix as PR/PO/IR/Leave, banded on total worker-days/hours
  // (headcount × duration summed across all lines, hours normalized to a day-
  // equivalent count is NOT performed — days and hours are summed as raw units per
  // the confirmed "total worker-days/hours" metric). The final approver is almost
  // always resolved dynamically by position (e.g. "Director") rather than a fixed
  // user — see assertApprovalActor. Approving auto-creates blank placeholder staff
  // records, one per headcount unit per line, for HR to fill in with real names.
  async listTemporaryLaborRequisitions() {
    return db.select().from(temporaryLaborRequisitions).orderBy(desc(temporaryLaborRequisitions.id));
  }
  async getTemporaryLaborRequisition(id: number) {
    return (await db.select().from(temporaryLaborRequisitions).where(eq(temporaryLaborRequisitions.id, id)))[0];
  }
  async getTemporaryLaborRequisitionLines(requisitionId: number) {
    return db.select().from(temporaryLaborRequisitionLines).where(eq(temporaryLaborRequisitionLines.requisitionId, requisitionId));
  }
  async createTemporaryLaborRequisition(data: Omit<InsertTemporaryLaborRequisition, "tlrNumber">, lines: Omit<InsertTemporaryLaborRequisitionLine, "requisitionId">[]) {
    if (!lines || lines.length === 0) throw new Error("A temporary labor requisition needs at least one role line");
    for (const line of lines) {
      if (!line.role || !line.role.trim()) throw new Error("Every line needs a role");
      if (!line.headcount || line.headcount < 1) throw new Error(`"${line.role}" needs a headcount of at least 1`);
      if (!line.durationValue || line.durationValue <= 0) throw new Error(`"${line.role}" needs a duration greater than 0`);
    }
    const tlrNumber = await this.getNextSequenceNumber("temporary_labor_requisition");
    return db.transaction(async (tx) => {
      const [created] = await tx.insert(temporaryLaborRequisitions).values({ ...data, tlrNumber, status: "draft" } as InsertTemporaryLaborRequisition).returning();
      for (const line of lines) {
        await tx.insert(temporaryLaborRequisitionLines).values({ ...line, requisitionId: created.id });
      }
      return created;
    });
  }
  async updateTemporaryLaborRequisition(id: number, data: Partial<InsertTemporaryLaborRequisition>, lines?: Omit<InsertTemporaryLaborRequisitionLine, "requisitionId">[]) {
    const current = await this.getTemporaryLaborRequisition(id);
    if (!current) return undefined;
    if (current.status !== "draft") throw new Error(`Cannot edit a temporary labor requisition that is ${current.status.replace("_", " ")}`);
    return db.transaction(async (tx) => {
      const [updated] = await tx.update(temporaryLaborRequisitions).set(data).where(eq(temporaryLaborRequisitions.id, id)).returning();
      if (lines) {
        await tx.delete(temporaryLaborRequisitionLines).where(eq(temporaryLaborRequisitionLines.requisitionId, id));
        for (const line of lines) {
          await tx.insert(temporaryLaborRequisitionLines).values({ ...line, requisitionId: id });
        }
      }
      return updated;
    });
  }
  async submitTemporaryLaborRequisition(id: number) {
    const current = await this.getTemporaryLaborRequisition(id);
    if (!current) return undefined;
    if (current.status !== "draft") throw new Error(`Only a draft temporary labor requisition can be submitted (this one is ${current.status.replace("_", " ")})`);
    const lines = await this.getTemporaryLaborRequisitionLines(id);
    if (lines.length === 0) throw new Error("Cannot submit a temporary labor requisition with no lines");
    const workerUnits = lines.reduce((s, l) => s + l.headcount * l.durationValue, 0);
    const rule = await this.resolveApprovalRuleByAmount("temporary_labor_requisition", workerUnits);
    if (!rule) throw new Error("No approval rule is configured for this many worker-days/hours — ask an administrator to add one in the Approval Matrix before submitting");
    const hasReviewStage = rule.reviewerUserId != null || !!(rule.reviewerPosition && rule.reviewerPosition.trim());
    const nextStatus = hasReviewStage ? "pending_review" : "pending_approval";
    return (await db.update(temporaryLaborRequisitions).set({ status: nextStatus, approvalRuleId: rule.id }).where(eq(temporaryLaborRequisitions.id, id)).returning())[0];
  }
  async reviewTemporaryLaborRequisition(id: number, actor: ApprovalActor, reviewedBy: string) {
    const current = await this.getTemporaryLaborRequisition(id);
    if (!current) return undefined;
    if (current.status !== "pending_review") throw new Error(`Cannot review a temporary labor requisition that is ${current.status.replace("_", " ")}`);
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "review", actor);
    await this.assertNotOwnRequest(actor, current.requestedBy);
    return (await db.update(temporaryLaborRequisitions).set({ status: "pending_approval", reviewedBy, reviewedAt: Date.now() }).where(eq(temporaryLaborRequisitions.id, id)).returning())[0];
  }
  // Approving creates one blank placeholder staff record per headcount unit per
  // line (e.g. headcount 3 on "Waiter" → "Waiter #1", "Waiter #2", "Waiter #3"),
  // tagged with employmentType "temporary" and the day/hour rate field matching
  // the line's duration unit left blank for HR to fill in alongside the real name.
  async approveTemporaryLaborRequisition(id: number, actor: ApprovalActor, approvedBy: string) {
    const current = await this.getTemporaryLaborRequisition(id);
    if (!current) throw new Error("Temporary labor requisition not found");
    if (current.status !== "pending_approval") {
      throw new Error(`Cannot approve a temporary labor requisition that is ${current.status.replace("_", " ")}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, "approve", actor);
    await this.assertNotOwnRequest(actor, current.requestedBy);
    const lines = await this.getTemporaryLaborRequisitionLines(id);
    if (lines.length === 0) throw new Error("Cannot approve a temporary labor requisition with no lines");
    return db.transaction(async (tx) => {
      const [updated] = await tx.update(temporaryLaborRequisitions).set({
        status: "approved", approvedBy, approvedAt: Date.now(),
      }).where(eq(temporaryLaborRequisitions.id, id)).returning();
      const createdStaff: Staff[] = [];
      for (const line of lines) {
        for (let n = 1; n <= line.headcount; n++) {
          const [placeholder] = await tx.insert(staff).values({
            name: `${line.role} #${n}`,
            role: line.role,
            department: "other",
            salary: 0,
            employmentType: "temporary",
            dayRate: line.durationUnit === "days" ? 0 : null,
            hourRate: line.durationUnit === "hours" ? 0 : null,
            status: "active",
            hireDate: line.dateNeeded ?? null,
            notes: `Auto-created placeholder from Temporary Labor Requisition ${current.tlrNumber} — fill in real name, ID and rate.`,
            temporaryLaborRequisitionLineId: line.id,
          } as InsertStaff).returning();
          createdStaff.push(placeholder);
        }
      }
      return { requisition: updated, placeholderStaff: createdStaff };
    });
  }
  async rejectTemporaryLaborRequisition(id: number, actor: ApprovalActor, reason: string) {
    const current = await this.getTemporaryLaborRequisition(id);
    if (!current) return undefined;
    if (current.status !== "pending_approval" && current.status !== "pending_review") {
      throw new Error(`Cannot reject a temporary labor requisition that is ${current.status.replace("_", " ")}`);
    }
    const rule = current.approvalRuleId ? await this.getApprovalMatrixRule(current.approvalRuleId) : undefined;
    await this.assertApprovalActor(rule, current.status === "pending_review" ? "review" : "approve", actor);
    return (await db.update(temporaryLaborRequisitions).set({ status: "rejected", rejectedReason: reason }).where(eq(temporaryLaborRequisitions.id, id)).returning())[0];
  }
  async cancelTemporaryLaborRequisition(id: number, reason: string) {
    const current = await this.getTemporaryLaborRequisition(id);
    if (!current) return undefined;
    if (current.status === "approved") throw new Error("Cannot cancel a temporary labor requisition that has already been approved — the placeholder staff slots it created must be handled on the Staff page instead");
    if (current.status === "cancelled") throw new Error("This temporary labor requisition is already cancelled");
    return (await db.update(temporaryLaborRequisitions).set({ status: "cancelled", cancelReason: reason }).where(eq(temporaryLaborRequisitions.id, id)).returning())[0];
  }

  // ================= Phase 3: Accommodation ID capture =================
  async listGuestIdentityDocuments(bookingId: number) {
    return db.select().from(guestIdentityDocuments).where(eq(guestIdentityDocuments.bookingId, bookingId));
  }
  async createGuestIdentityDocument(data: Omit<InsertGuestIdentityDocument, "createdAt">) {
    const existing = await this.listGuestIdentityDocuments(data.bookingId);
    if (existing.length >= 2) throw new Error("This booking already has identity documents recorded for 2 guests — the maximum allowed per room");
    return (await db.insert(guestIdentityDocuments).values({ ...data, createdAt: Date.now() } as InsertGuestIdentityDocument).returning())[0];
  }

  // ================= Phase 3: Tenants — Shops =================
  async listShops() {
    return db.select().from(shops).orderBy(desc(shops.id));
  }
  async getShop(id: number) {
    return (await db.select().from(shops).where(eq(shops.id, id)))[0];
  }
  async createShop(data: Omit<InsertShop, "createdAt">) {
    return (await db.insert(shops).values({ ...data, createdAt: Date.now() } as InsertShop).returning())[0];
  }
  async updateShop(id: number, data: Partial<InsertShop>) {
    return (await db.update(shops).set(data).where(eq(shops.id, id)).returning())[0];
  }
  async deleteShop(id: number) {
    const leases = await db.select().from(tenancyLeases).where(eq(tenancyLeases.shopId, id));
    if (leases.length > 0) throw new Error("Cannot delete a shop that has tenancy leases on record — deactivate it instead");
    const result = await db.delete(shops).where(eq(shops.id, id));
    return { changes: result.count ?? 0 };
  }

  // ================= Phase 3: Tenants — Tenants =================
  async listTenants() {
    return db.select().from(tenants).orderBy(desc(tenants.id));
  }
  async getTenant(id: number) {
    return (await db.select().from(tenants).where(eq(tenants.id, id)))[0];
  }
  async createTenant(data: Omit<InsertTenant, "createdAt">) {
    return (await db.insert(tenants).values({ ...data, createdAt: Date.now() } as InsertTenant).returning())[0];
  }
  async updateTenant(id: number, data: Partial<InsertTenant>) {
    return (await db.update(tenants).set(data).where(eq(tenants.id, id)).returning())[0];
  }
  async deleteTenant(id: number) {
    const leases = await db.select().from(tenancyLeases).where(eq(tenancyLeases.tenantId, id));
    if (leases.length > 0) throw new Error("Cannot delete a tenant that has tenancy leases on record — deactivate it instead");
    const result = await db.delete(tenants).where(eq(tenants.id, id));
    return { changes: result.count ?? 0 };
  }

  // ================= Phase 3: Tenants — Tenancy Leases =================
  async listTenancyLeases() {
    return db.select().from(tenancyLeases).orderBy(desc(tenancyLeases.id));
  }
  async getTenancyLease(id: number) {
    return (await db.select().from(tenancyLeases).where(eq(tenancyLeases.id, id)))[0];
  }
  async createTenancyLease(data: Omit<InsertTenancyLease, "createdAt">) {
    const activeOnShop = await db.select().from(tenancyLeases).where(and(eq(tenancyLeases.shopId, data.shopId), eq(tenancyLeases.status, "active")));
    if (activeOnShop.length > 0) throw new Error("This shop already has an active lease — end it before starting a new one");
    return (await db.insert(tenancyLeases).values({ ...data, createdAt: Date.now() } as InsertTenancyLease).returning())[0];
  }
  async updateTenancyLease(id: number, data: Partial<InsertTenancyLease>) {
    return (await db.update(tenancyLeases).set(data).where(eq(tenancyLeases.id, id)).returning())[0];
  }
  async endTenancyLease(id: number) {
    return (await db.update(tenancyLeases).set({ status: "ended" }).where(eq(tenancyLeases.id, id)).returning())[0];
  }

  // ================= Phase 3: Tenants — Meter Readings =================
  async listMeterReadings(leaseId?: number) {
    if (leaseId) return db.select().from(meterReadings).where(eq(meterReadings.leaseId, leaseId)).orderBy(desc(meterReadings.id));
    return db.select().from(meterReadings).orderBy(desc(meterReadings.id));
  }

  // ================= Phase 3: Tenants — Rent Invoices =================
  async listRentInvoices(leaseId?: number) {
    if (leaseId) return db.select().from(rentInvoices).where(eq(rentInvoices.leaseId, leaseId)).orderBy(desc(rentInvoices.id));
    return db.select().from(rentInvoices).orderBy(desc(rentInvoices.id));
  }
  async getRentInvoice(id: number) {
    return (await db.select().from(rentInvoices).where(eq(rentInvoices.id, id)))[0];
  }
  async getRentInvoiceForPeriod(leaseId: number, periodMonth: string, withCancelled = false) {
    // Rent only — a month can also have a separate electricity invoice (invoice_kind = 'electricity').
    return (await db.select().from(rentInvoices).where(and(eq(rentInvoices.leaseId, leaseId), eq(rentInvoices.periodMonth, periodMonth), eq(rentInvoices.invoiceKind, "rent"), withCancelled ? undefined : ne(rentInvoices.status, "cancelled"))))[0];
  }
  async createRentInvoiceForPeriod(leaseId: number, periodMonth: string, createdBy: string) {
    const lease = await this.getTenancyLease(leaseId);
    if (!lease) throw new Error("Tenancy lease not found");
    const existing = await this.getRentInvoiceForPeriod(leaseId, periodMonth);
    if (existing) throw new Error(`A rent invoice for ${periodMonth} already exists for this lease`);
    if (!lease.receivableAccountId || !lease.incomeAccountId) {
      throw new Error("This lease has no receivable or income account — set them on the lease before generating invoices");
    }
    // Electricity is invoiced separately from each saved meter reading (Meter Readings → auto-invoice
    // after the review window), so rent invoices carry rent only.
    const electricityAmount = 0;
    const rentAmount = lease.monthlyRent;
    const totalAmount = rentAmount + electricityAmount;
    const invoiceNumber = await this.getNextSequenceNumber("rent_invoice");
    const dueDay = Math.min(lease.dueDayOfMonth, 28);
    const dueDate = `${periodMonth}-${String(dueDay).padStart(2, "0")}`;

    const created = await db.transaction(async (tx) => {
      const [invoice] = await tx.insert(rentInvoices).values({
        invoiceNumber, leaseId, periodMonth, rentAmount, electricityAmount, totalAmount,
        amountPaid: 0, dueDate, status: "unpaid", createdAt: Date.now(),
      } as InsertRentInvoice).returning();
      return invoice;
    });

    try { return await this.postRentInvoice(created.id, lease.receivableAccountId, new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10), createdBy); }
    catch (e) { await db.delete(rentInvoices).where(eq(rentInvoices.id, created.id)); throw e; }
  }
  /** The holding account for rent invoiced but not yet paid (server/rent-cash.ts). */
  async rentUnpaidAccountId(): Promise<number> {
    const id = Number(((await sql`SELECT unpaid_account_id AS id FROM shpms_link WHERE id = 1`) as any[])[0]?.id);
    if (!id) throw new Error("Choose Invoiced, not yet paid in Tenants → SHPMS link.");
    return id;
  }
  /** Dr tenant receivable / Cr invoiced, not yet paid. Income is posted when the tenant pays. */
  async postRentInvoice(invoiceId: number, receivableAccountId: number, entryDate: string, createdBy: string) {
    const invoice = (await this.getRentInvoice(invoiceId))!;
    const kind = invoice.invoiceKind === "electricity" ? "Electricity" : "Rent";
    const label = `${kind} invoice ${invoice.invoiceNumber}`;
    const unpaid = await this.rentUnpaidAccountId();
    const entry = await this.postJournalEntry(
      { entryDate, description: `${label} — period ${invoice.periodMonth}`, sourceModule: "tenants", sourceId: invoice.id, createdBy, createdAt: Date.now() } as any,
      [{ accountId: receivableAccountId, debit: invoice.totalAmount, credit: 0, description: label }, { accountId: unpaid, debit: 0, credit: invoice.totalAmount, description: label }],
    );
    const splitJson = JSON.stringify(kind === "Rent" ? { rent: invoice.totalAmount } : { other: invoice.totalAmount });
    return (await db.update(rentInvoices).set({ journalEntryId: entry.id, splitJson }).where(eq(rentInvoices.id, invoice.id)).returning())[0];
  }
  async recordRentInvoicePayment(invoiceId: number, data: { amount: number; bankAccountId: number; paymentMethod?: string; paymentReference?: string; recordedBy: string }) {
    const invoice = await this.getRentInvoice(invoiceId);
    if (!invoice) throw new Error("Rent invoice not found");
    if (invoice.status === "cancelled") throw new Error("Cannot record a payment against a cancelled invoice");
    const newAmountPaid = invoice.amountPaid + data.amount;
    if (newAmountPaid > invoice.totalAmount + 0.01) throw new Error("Payment exceeds the outstanding balance on this invoice");
    const newStatus = newAmountPaid >= invoice.totalAmount - 0.01 ? "paid" : "partially_paid";

    const lease = await this.getTenancyLease(invoice.leaseId);
    const bankAccount = await this.getBankAccount(data.bankAccountId);
    if (!bankAccount) throw new Error("The selected bank/cash account was not found");

    let journalEntryId: number | undefined;
    // The income is recorded now. An old invoice (no split saved) had it recorded when raised, so only its receivable clears.
    let creditAccountId: number | null = null;
    if (!invoice.journalEntryId || invoice.splitJson) {
      if (invoice.invoiceKind === "electricity") creditAccountId = Number(((await sql`SELECT electricity_income_account_id AS id FROM settings ORDER BY id LIMIT 1`) as any[])[0]?.id) || null;
      creditAccountId = creditAccountId ?? lease?.incomeAccountId ?? null;
    }
    const receivable = invoice.journalEntryId ? lease?.receivableAccountId ?? null : null;
    if (receivable || creditAccountId) {
      const label = `Rent payment — ${invoice.invoiceNumber}`;
      const unpaid = receivable && creditAccountId ? await this.rentUnpaidAccountId() : null;
      const entry = await this.postJournalEntry(
        {
          entryDate: new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10), // Nairobi date
          description: `Payment received — rent invoice ${invoice.invoiceNumber}`,
          sourceModule: "tenants",
          sourceId: invoice.id,
          createdBy: data.recordedBy,
          createdAt: Date.now(),
        } as any,
        [
          { accountId: bankAccount.glAccountId, debit: data.amount, credit: 0, description: label },
          ...(receivable ? [{ accountId: receivable, debit: 0, credit: data.amount, description: label }] : []),
          ...(unpaid ? [{ accountId: unpaid, debit: data.amount, credit: 0, description: label }] : []),
          ...(creditAccountId ? [{ accountId: creditAccountId, debit: 0, credit: data.amount, description: label }] : []),
        ],
      );
      journalEntryId = entry.id;
    }

    const payment = await db.transaction(async (tx) => {
      const [created] = await tx.insert(rentInvoicePayments).values({
        invoiceId, amount: data.amount, paymentMethod: data.paymentMethod, paymentReference: data.paymentReference,
        journalEntryId, paidAt: Date.now(), recordedBy: data.recordedBy,
      } as InsertRentInvoicePayment).returning();
      await tx.update(rentInvoices).set({ amountPaid: newAmountPaid, status: newStatus }).where(eq(rentInvoices.id, invoiceId));
      return created;
    }).catch(async (e) => {
      // No payment, no journal.
      if (journalEntryId) await this.cancelJournalEntry(journalEntryId, data.recordedBy ?? "System", "The payment was not saved");
      throw e;
    });

    return payment;
  }
  async listRentInvoicePayments(invoiceId: number) {
    return db.select().from(rentInvoicePayments).where(eq(rentInvoicePayments.invoiceId, invoiceId)).orderBy(desc(rentInvoicePayments.id));
  }
  async cancelRentInvoice(id: number, reason: string) {
    const current = await this.getRentInvoice(id);
    if (!current) return undefined;
    if (current.amountPaid > 0) throw new Error("Cannot cancel a rent invoice that already has payments recorded against it");
    if (current.journalEntryId) await this.cancelJournalEntry(current.journalEntryId, "Tenants", `Invoice ${current.invoiceNumber} cancelled: ${reason}`);
    return (await db.update(rentInvoices).set({ status: "cancelled", cancelReason: reason }).where(eq(rentInvoices.id, id)).returning())[0];
  }
  async markRentInvoiceReminderSent(id: number) {
    await db.update(rentInvoices).set({ reminderSentAt: Date.now() }).where(eq(rentInvoices.id, id));
  }
  async listUnpaidRentInvoicesDueForReminder() {
    const rows = await db.select({
      invoice: rentInvoices,
      lease: tenancyLeases,
      tenant: tenants,
    }).from(rentInvoices)
      .innerJoin(tenancyLeases, eq(rentInvoices.leaseId, tenancyLeases.id))
      .innerJoin(tenants, eq(tenancyLeases.tenantId, tenants.id))
      .where(and(ne(rentInvoices.status, "paid"), ne(rentInvoices.status, "cancelled")));

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due: (RentInvoice & { tenantEmail: string | null; tenantPhone: string | null; tenantName: string })[] = [];
    for (const row of rows) {
      if (row.invoice.reminderSentAt) continue;
      const dueDate = new Date(row.invoice.dueDate + "T00:00:00");
      const daysUntilDue = Math.round((dueDate.getTime() - today.getTime()) / 86400000);
      if (daysUntilDue <= row.lease.reminderDaysBefore) {
        due.push({ ...row.invoice, tenantEmail: row.tenant.email, tenantPhone: row.tenant.phone, tenantName: row.tenant.name });
      }
    }
    return due;
  }

  // ================= Phase 3: F&B Costing — Recipes =================
  async listRecipes() {
    return db.select().from(recipes).orderBy(desc(recipes.id));
  }
  async getRecipe(id: number) {
    return (await db.select().from(recipes).where(eq(recipes.id, id)))[0];
  }
  async getRecipeIngredients(recipeId: number) {
    return db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, recipeId));
  }
  async createRecipe(data: Omit<InsertRecipe, "createdAt">, ingredients: Omit<InsertRecipeIngredient, "recipeId">[]) {
    return db.transaction(async (tx) => {
      const [created] = await tx.insert(recipes).values({ ...data, createdAt: Date.now() } as InsertRecipe).returning();
      for (const ing of ingredients) {
        await tx.insert(recipeIngredients).values({ ...ing, recipeId: created.id });
      }
      return created;
    });
  }
  async updateRecipe(id: number, data: Partial<InsertRecipe>, ingredients?: Omit<InsertRecipeIngredient, "recipeId">[]) {
    return db.transaction(async (tx) => {
      const [updated] = await tx.update(recipes).set(data).where(eq(recipes.id, id)).returning();
      if (ingredients) {
        await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, id));
        for (const ing of ingredients) {
          await tx.insert(recipeIngredients).values({ ...ing, recipeId: id });
        }
      }
      return updated;
    });
  }
  async deleteRecipe(id: number) {
    await db.delete(recipeIngredients).where(eq(recipeIngredients.recipeId, id));
    const result = await db.delete(recipes).where(eq(recipes.id, id));
    return { changes: result.count ?? 0 };
  }

  // ---- Budgeting (Phase 5) ----
  async listBudgetLines(filters?: { from?: string; to?: string }) {
    if (filters?.from && filters?.to) {
      return db.select().from(budgetLines).where(and(gte(budgetLines.month, filters.from), lte(budgetLines.month, filters.to))).orderBy(budgetLines.month, budgetLines.incomeStreamCode);
    }
    return db.select().from(budgetLines).orderBy(budgetLines.month, budgetLines.incomeStreamCode);
  }
  async upsertBudgetLine(data: InsertBudgetLine) {
    const [existing] = await db.select().from(budgetLines).where(and(eq(budgetLines.month, data.month), eq(budgetLines.incomeStreamCode, data.incomeStreamCode)));
    if (existing) {
      return (await db.update(budgetLines).set({ ...data, createdAt: existing.createdAt, updatedAt: Date.now() }).where(eq(budgetLines.id, existing.id)).returning())[0];
    }
    return (await db.insert(budgetLines).values({ ...data, createdAt: Date.now(), updatedAt: Date.now() } as InsertBudgetLine & { createdAt: number; updatedAt: number }).returning())[0];
  }
  async deleteBudgetLine(id: number) {
    const result = await db.delete(budgetLines).where(eq(budgetLines.id, id));
    return { changes: result.count ?? 0 };
  }
  async getBudgetVariance(from: string, to: string, until?: string) {
    return incomeAgainstTargets(from, to, until);
  }

  // ---- Assets (Phase 5) ----
  async listAssetCategories() {
    return db.select().from(assetCategories).orderBy(assetCategories.name);
  }
  async getAssetCategory(id: number) {
    return (await db.select().from(assetCategories).where(eq(assetCategories.id, id)))[0];
  }
  async createAssetCategory(data: InsertAssetCategory) {
    return (await db.insert(assetCategories).values(data).returning())[0];
  }
  async updateAssetCategory(id: number, data: Partial<InsertAssetCategory>) {
    return (await db.update(assetCategories).set(data).where(eq(assetCategories.id, id)).returning())[0];
  }
  async deleteAssetCategory(id: number) {
    const result = await db.delete(assetCategories).where(eq(assetCategories.id, id));
    return { changes: result.count ?? 0 };
  }

  async listAssets(filters?: { status?: string; categoryId?: number }) {
    const conditions = [];
    if (filters?.status) conditions.push(eq(assets.status, filters.status));
    if (filters?.categoryId) conditions.push(eq(assets.categoryId, filters.categoryId));
    if (conditions.length) return db.select().from(assets).where(and(...conditions)).orderBy(desc(assets.id));
    return db.select().from(assets).orderBy(desc(assets.id));
  }
  async getAsset(id: number) {
    return (await db.select().from(assets).where(eq(assets.id, id)))[0];
  }
  async createAsset(data: Omit<InsertAsset, "assetNumber" | "createdAt">) {
    const assetNumber = await this.getNextSequenceNumber("asset");
    return (await db.insert(assets).values({ ...data, assetNumber, createdAt: Date.now() } as typeof assets.$inferInsert).returning())[0];
  }
  async updateAsset(id: number, data: Partial<InsertAsset>) {
    return (await db.update(assets).set(data).where(eq(assets.id, id)).returning())[0];
  }
  async deleteAsset(id: number) {
    await db.delete(assetDepreciationSchedules).where(eq(assetDepreciationSchedules.assetId, id));
    const result = await db.delete(assets).where(eq(assets.id, id));
    return { changes: result.count ?? 0 };
  }

  async listAssetDepreciationSchedules(assetId?: number) {
    if (assetId) return db.select().from(assetDepreciationSchedules).where(eq(assetDepreciationSchedules.assetId, assetId)).orderBy(assetDepreciationSchedules.periodMonth);
    return db.select().from(assetDepreciationSchedules).orderBy(desc(assetDepreciationSchedules.id));
  }
  async runDepreciationForPeriod(periodMonth: string, createdBy: string) {
    const [{ c: alreadyRun }] = await sql<{ c: number }[]>`SELECT COUNT(*)::int as c FROM asset_depreciation_schedules WHERE period_month = ${periodMonth}`;
    if (alreadyRun > 0) {
      throw new Error(`Depreciation for ${periodMonth} has already been run. Reverse the existing journal entry first if you need to redo it.`);
    }
    const activeAssets = await db.select().from(assets).where(eq(assets.status, "active"));
    const categories = await db.select().from(assetCategories);
    const categoryById = new Map(categories.map((c) => [c.id, c]));

    // Fall back to the system default Depreciation Expense / Accumulated Depreciation accounts
    // (seeded codes 6100/1600) when a category has no specific GL mapping configured.
    const [defaultExpenseAccount] = await db.select().from(chartOfAccounts).where(eq(chartOfAccounts.code, "6100"));
    const [defaultAccumAccount] = await db.select().from(chartOfAccounts).where(eq(chartOfAccounts.code, "1600"));

    type Line = { assetId: number; amount: number; expenseAccountId: number; accumAccountId: number };
    const lines: Line[] = [];
    const scheduleInserts: (InsertAssetDepreciationSchedule & { createdAt: number })[] = [];

    for (const asset of activeAssets) {
      if (asset.depreciationMethod === "none") continue;
      const depreciableBase = Math.max(0, asset.acquisitionCost - asset.salvageValue);
      if (depreciableBase <= 0 || asset.usefulLifeMonths <= 0) continue;
      const monthlyAmount = depreciableBase / asset.usefulLifeMonths;
      const [{ accum }] = await sql<{ accum: number | null }[]>`SELECT MAX(accumulated_depreciation) as accum FROM asset_depreciation_schedules WHERE asset_id = ${asset.id}`;
      const priorAccumulated = accum ?? 0;
      const remainingDepreciable = depreciableBase - priorAccumulated;
      if (remainingDepreciable <= 0.01) continue; // fully depreciated
      const amount = Math.min(monthlyAmount, remainingDepreciable);
      const newAccumulated = priorAccumulated + amount;
      const category = categoryById.get(asset.categoryId);
      const expenseAccountId = category?.depreciationExpenseAccountId ?? defaultExpenseAccount?.id;
      const accumAccountId = category?.accumulatedDepreciationAccountId ?? defaultAccumAccount?.id;
      if (!expenseAccountId || !accumAccountId) {
        throw new Error(`No Depreciation Expense / Accumulated Depreciation account configured for asset "${asset.name}" (category "${category?.name ?? "unknown"}") and no system default account found.`);
      }
      lines.push({ assetId: asset.id, amount, expenseAccountId, accumAccountId });
      scheduleInserts.push({
        assetId: asset.id,
        periodMonth,
        depreciationAmount: amount,
        accumulatedDepreciation: newAccumulated,
        netBookValue: asset.acquisitionCost - newAccumulated,
        journalEntryId: null,
        createdAt: Date.now(),
      });
    }

    if (lines.length === 0) {
      return { journalEntryId: null, scheduleRows: [], totalDepreciation: 0 };
    }

    // One summarized journal entry for the whole batch: total debit to each distinct expense
    // account, total credit to each distinct accumulated-depreciation account.
    const byExpenseAccount = new Map<number, number>();
    const byAccumAccount = new Map<number, number>();
    for (const l of lines) {
      byExpenseAccount.set(l.expenseAccountId, (byExpenseAccount.get(l.expenseAccountId) ?? 0) + l.amount);
      byAccumAccount.set(l.accumAccountId, (byAccumAccount.get(l.accumAccountId) ?? 0) + l.amount);
    }
    const journalLines: Omit<InsertJournalEntryLine, "journalEntryId">[] = [];
    for (const [accountId, amount] of Array.from(byExpenseAccount.entries())) journalLines.push({ accountId, debit: amount, credit: 0, description: `Depreciation for ${periodMonth}` });
    for (const [accountId, amount] of Array.from(byAccumAccount.entries())) journalLines.push({ accountId, debit: 0, credit: amount, description: `Depreciation for ${periodMonth}` });
    const totalDepreciation = lines.reduce((sum, l) => sum + l.amount, 0);

    const entryDate = `${periodMonth}-01`;
    const created = await this.postJournalEntry(
      { entryDate, description: `Asset depreciation — ${periodMonth}`, sourceModule: "assets", sourceId: null, createdBy, createdAt: Date.now(), periodId: null } as any,
      journalLines,
    );

    const scheduleRows = await db.insert(assetDepreciationSchedules).values(
      scheduleInserts.map((s) => ({ ...s, journalEntryId: created.id })),
    ).returning();

    return { journalEntryId: created.id, scheduleRows, totalDepreciation };
  }

  // ---- Water Sales ----
  async listWaterBucketPrices() {
    return db.select().from(waterBucketPrices).orderBy(waterBucketPrices.sizeLitres);
  }
  async createWaterBucketPrice(data: InsertWaterBucketPrice) {
    return (await db.insert(waterBucketPrices).values(data).returning())[0];
  }
  async updateWaterBucketPrice(id: number, data: Partial<InsertWaterBucketPrice>) {
    return (await db.update(waterBucketPrices).set(data).where(eq(waterBucketPrices.id, id)).returning())[0];
  }
  async deleteWaterBucketPrice(id: number) {
    const result = await db.delete(waterBucketPrices).where(eq(waterBucketPrices.id, id));
    return { changes: result.count ?? 0 };
  }

  async listWaterSales(filters?: { from?: string; to?: string }) {
    const conditions = [];
    if (filters?.from) conditions.push(gte(waterSales.saleDate, filters.from));
    if (filters?.to) conditions.push(lte(waterSales.saleDate, filters.to));
    const query = db.select().from(waterSales).orderBy(desc(waterSales.id));
    if (conditions.length) return query.where(and(...conditions));
    return query;
  }
  async getWaterSale(id: number) {
    return (await db.select().from(waterSales).where(eq(waterSales.id, id)))[0];
  }
  async createWaterSale(data: InsertWaterSale, createdBy: string) {
    let litresSold = 0;
    let unitPrice: number | null = null;
    let ratePerLitre: number | null = null;
    let totalAmount = 0;

    if (data.saleType === "bucket") {
      if (!data.bucketSizeLitres || !data.bucketCount || data.bucketCount <= 0) {
        throw new Error("Bucket sales require a bucket size and a positive bucket count");
      }
      const [priceRow] = await db.select().from(waterBucketPrices)
        .where(and(eq(waterBucketPrices.sizeLitres, data.bucketSizeLitres), eq(waterBucketPrices.active, 1)));
      if (!priceRow) throw new Error(`No active price is configured for a ${data.bucketSizeLitres}L bucket`);
      unitPrice = priceRow.price;
      litresSold = data.bucketSizeLitres * data.bucketCount;
      totalAmount = unitPrice * data.bucketCount;
    } else if (data.saleType === "bulk") {
      if (data.meterStart == null || data.meterEnd == null) {
        throw new Error("Bulk sales require a meter start and end reading");
      }
      if (data.meterEnd <= data.meterStart) {
        throw new Error("Meter end reading must be greater than the meter start reading");
      }
      const settings = await this.getSettings();
      ratePerLitre = settings.waterRatePerLitre;
      if (!ratePerLitre || ratePerLitre <= 0) {
        throw new Error("Configure a water rate per litre in Settings before recording bulk sales");
      }
      litresSold = data.meterEnd - data.meterStart;
      totalAmount = litresSold * ratePerLitre;
    } else {
      throw new Error(`Unknown water sale type "${data.saleType}"`);
    }

    const saleNumber = await this.getNextSequenceNumber("water_sale");
    const [created] = await db.insert(waterSales).values({
      ...data,
      saleNumber,
      litresSold,
      unitPrice,
      ratePerLitre,
      totalAmount,
      status: "completed",
      creditedAmount: 0,
      createdBy,
      createdAt: Date.now(),
    }).returning();
    return created;
  }
  async cancelWaterSale(id: number, reason: string) {
    return (await db.update(waterSales).set({ status: "cancelled", cancelReason: reason })
      .where(eq(waterSales.id, id)).returning())[0];
  }
  async creditWaterSale(id: number, amount: number) {
    const [sale] = await db.select().from(waterSales).where(eq(waterSales.id, id));
    if (!sale) return undefined;
    return (await db.update(waterSales).set({ creditedAmount: sale.creditedAmount + amount })
      .where(eq(waterSales.id, id)).returning())[0];
  }
}

export const storage = new DatabaseStorage();
