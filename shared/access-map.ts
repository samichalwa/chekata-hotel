/**
 * Which permission code each server address needs. Addresses are without "/api/".
 * "A|B" means any one of them; "A+B" means all of them. Reading needs the code of a screen that shows the figures.
 * Checking a photo or a payment message saves nothing, so it needs the screen; saving needs the action.
 * script/check-access.ts stops a release when an address has no line here, or a line has no address.
 */
import { ACTION_CODES, SCREEN_CODES } from "./access-codes";

/** Open to everyone who is signed in: their own notices, and small look-ups shared by every screen. */
export const SIGNED_IN = new Set(`
GET rooms|GET definitions/:listKey/items|GET documents/latest/:category/:sourceId|GET shop/store-access
GET director/summary|GET director/daily-report/pdf|GET director/daily-report/data
GET notifications|POST access/request|POST notifications/read|POST notifications/delete|DELETE notifications/read|DELETE notifications/:id
GET roster/mine|GET approvals/mine|GET changes|POST changes/:id/review|POST changes/:id/approve|POST changes/:id/reject|POST changes/:id/cancel
GET push/public-key|GET push/status|POST push/subscribe|POST push/unsubscribe|POST push/test`.trim().split(/[|\n]/));

/** All settings at once stay with the account named "admin", on top of the code. */
export const OWNER_ONLY = new Set(["GET settings", "PUT settings"]);
/** The Settings screens follow the codes. Another administrator holds every code by default, so for them these stay with "admin". */
export const OWNER_OR_CODE = new Set([...["company", "hotel", "sms", "wifi", "online-booking", "daily-report", "receipt-posting", "sign-in", "email-service", "transactional-email", "sms-confirmations"].flatMap((s) => [`GET settings/${s}`, `PUT settings/${s}`]), "POST settings/test-email", "POST settings/test-sms"]);

/** One address can hold several actions; the first line that fits what was sent decides. */
type Case = { when?: { field: string; is: string } | { only: string } | { has: string }; codes: string };
const by = (field: string, other: string, values: Record<string, string>): Case[] => [...Object.entries(values).map(([is, codes]) => ({ when: { field, is }, codes })), { codes: other }];

/** Two old addresses and one report answer only to someone with the whole Tenants menu. */
const ALL_TENANTS = "TEN001+TEN002+TEN004+TEN006+TEN009+TEN013+TEN015+TEN016+TEN019";

const WRITES: Record<string, string | Case[]> = {
  // General
  "POST online-payments/:id/verify": "GEN005", "POST online-payments/:id/reject": "GEN005", "POST guest-deposits/:id/refund": "GEN005",
  // Accommodation
  "POST accommodation/uploads": "ACC002", "POST accommodation-bookings": "ACC002", "POST accommodation-bookings/:bookingId/identity-documents": "ACC002",
  "PATCH accommodation-bookings/:id": by("status", "ACC002", { checked_in: "ACC004", checked_out: "ACC005", cancelled: "ACC006" }),
  "DELETE accommodation-bookings/:id": "ACC006", "POST accommodation-bookings/:id/record-payment": "ACC003", "POST accommodation-bookings/:id/credit-note": "ACC007",
  "POST accommodation-bookings/:id/confirm-override": "ACC008", "POST accommodation-bookings/:id/checkin-override": "ACC009", "POST accommodation-bookings/:id/checkout-override": "ACC013",
  "POST room-prices": "SYS026", "PATCH room-prices/:id": "SYS026", "DELETE room-prices/:id": "SYS026",
  "PUT rates/:kind/:id": "SYS026", "POST rates/extras": "SYS026", "DELETE rates/extras/:id": "SYS026",
  "POST booking-lines/price": "ACC015|QUO002", "POST booking-groups": "ACC015", "PATCH booking-groups/:id": "ACC015", "POST booking-groups/:id/lines": "ACC015", "PATCH booking-groups/:id/rooms/:bookingId": "ACC015|ACC002", "POST booking-groups/:id/invoice": "ACC015|ACC016",
  "POST booking-groups/:id/record-payment": "ACC016", "POST booking-groups/:id/use-cancelled": "ACC016", "POST booking-groups/:id/cancel": "ACC017", "POST booking-groups/:id/extras/:extraId/cancel": "ACC017", "POST booking-groups/:id/extras/:extraId/credit-note": "ACC017",
  "POST quotations": "QUO002", "PUT quotations/setup": "QUO005", "PUT quotations/:id": "QUO002", "DELETE quotations/:id": "QUO002", "POST quotations/:id/send": "QUO002", "POST quotations/:id/decline": "QUO002|QUO003", "POST quotations/:id/accept": "QUO003",
  "POST cash-forecast/items": "FIN037", "PUT cash-forecast/items/:id": "FIN037", "DELETE cash-forecast/items/:id": "FIN037", "POST cash-forecast/items/:id/done": "FIN037", "PUT cash-forecast/setup": "FIN038",
  "POST guests": "ACC019", "PATCH guests/:id": "ACC019", "POST guests/:id/phones": "ACC019", "POST guests/:id/phones/:key/separate": "ACC019", "POST guests/:id/join": "ACC020",
  "POST rooms": "ACC011", "PATCH rooms/:id": [{ when: { only: "status" }, codes: "ACC002|ACC011" }, { when: { has: "rate" }, codes: "SYS026" }, { codes: "ACC011" }], "DELETE rooms/:id": "ACC012",
  // Conference, events and movie room
  "POST facilities": "EVT007", "PATCH facilities/:id": [{ when: { has: "rate" }, codes: "SYS026" }, { when: { has: "rateType" }, codes: "SYS026" }, { codes: "EVT007" }], "DELETE facilities/:id": "EVT007",
  "POST facility-bookings": "EVT002", "PATCH facility-bookings/:id": by("status", "EVT002", { cancelled: "EVT004" }), "DELETE facility-bookings/:id": "EVT004",
  "POST facility-bookings/:id/record-payment": "EVT003", "POST facility-bookings/:id/credit-note": "EVT005", "POST facility-bookings/:id/confirm-override": "EVT006",
  "POST waste": "FNB018", "PUT waste/setup": "FNB019",
  "POST booking-sites": "ACC030", "PUT booking-sites/:id": "ACC030", "DELETE booking-sites/:id": "ACC030", "PUT booking-sites-setup": "ACC030", "POST booking-sites/check": "ACC029", "POST booking-sites/dates/:id/guest": "ACC031", "POST booking-sites/dates/:id/same": "ACC031", "POST booking-sites/dates/:id/not-a-booking": "ACC031",
  "POST companies": "ACC025", "PUT companies/:id": "ACC025", "DELETE companies/:id": "ACC025", "PUT companies/links/:kind/:id": "ACC026", "POST companies/:id/record-payment": "ACC027", "POST companies/:id/statement/send": "ACC028",
  "PUT cancellations/setup": "ACC022", "POST cancellations": by("kind", "ACC006", { accommodation: "ACC006", facility: "EVT004" }), "POST cancellations/:kind/:id/refund": "ACC023|EVT015",
  "PUT event-sheets/:id": "EVT014", "POST event-sheets/:id/send": "EVT014",
  "POST movie-shows": "EVT012", "PATCH movie-shows/:id": [{ when: { has: "ticketPrice" }, codes: "SYS026" }, { codes: "EVT012" }], "DELETE movie-shows/:id": "EVT012",
  "POST movie-seat-bookings": "EVT009", "POST movie-seat-bookings/move": "EVT010", "POST movie-tickets/scan": "EVT017", "POST movie-tickets/snacks/:id/send": "EVT017", "PUT movie-setup": "EVT019", "PATCH movie-seat-bookings/:id": "EVT010", "DELETE movie-seat-bookings/:id": "EVT010", "POST movie-seat-bookings/:id/record-payment": "EVT010", "POST movie-seat-bookings/:id/credit-note": "EVT011",
  "PUT guest-reviews/alerts": "REV004",
  // Housekeeping and inspections
  "POST housekeeping/request": "ACC002|ACC004|HSK002", "POST housekeeping/jobs/:id/start": "HSK002", "POST housekeeping/jobs/:id/finish": "HSK002", "POST housekeeping/jobs/:id/declined": "HSK002",
  "POST housekeeping/jobs/:id/assign": "HSK008", "POST housekeeping/jobs/:id/pass": "HSK008", "POST housekeeping/jobs/:id/return": "HSK008", "POST housekeeping/jobs/:id/cancel": "HSK008", "PUT housekeeping/setup": "HSK011",
  "POST housekeeping/laundry": "HSK005", "POST housekeeping/laundry/:id/return": "HSK005", "POST housekeeping/laundry/:id/remove": "HSK005",
  "POST cashier-shifts/open": "CSH002", "POST cashier-shifts/:id/count": "CSH002", "POST cashier-shifts/:id/reason": "CSH002", "POST cashier-shifts/:id/accept": "CSH004", "POST cashier-shifts/:id/recount": "CSH004",
  "PUT cashier-shifts/setup": "CSH006", "POST cashier-shifts/tills": "CSH006", "PATCH cashier-shifts/tills/:id": "CSH006", "DELETE cashier-shifts/tills/:id": "CSH006",
  "POST housekeeping/lost": "HSK007", "POST housekeeping/lost/:id/close": "HSK007",
  "POST inspections/new": "INS002", "POST inspections/records/:id/remove": "INS004", "POST inspections/issues/:id/fixed": "INS006",
  // Bar, restaurant and kitchen
  "POST orders": "FNB002", "PATCH orders/:id": "FNB002", "DELETE orders/:id": "FNB005", "POST orders/:id/credit-note": "FNB006", "POST orders/:id/pay-link": "FNB002",
  "POST order-items": "FNB002", "DELETE order-items/:id": "FNB005",
  "POST outlets/:outlet/pay-qr": "FNB001|DEF009", "POST tables/:id/pay-qr": "FNB001|DEF009",
  "POST pos/customers": "FNB002|FNB008", "PATCH pos/customers/:id": "FNB002", "POST pos/customers/:id/orders": "FNB002|FNB008", "POST pos/customers/:id/send-order": "FNB002|FNB008",
  "POST pos/customers/:id/payments": "FNB003", "POST pos/customers/:id/use-deposit": "FNB003", "POST pos/customers/:id/close": "FNB002", "POST pos/customers/:id/post-to-room": "FNB004", "POST pos/customers/:id/bill": "FNB002", "POST pos/customers/:id/pay-link": "FNB002",
  "POST kitchen/items/status": "FNB010", "PATCH table-reservations/:id": "FNB012",
  "POST menu-items": "FNB014|DEF012", "PATCH menu-items/:id": "FNB014|DEF012", "DELETE menu-items/:id": "FNB014|DEF012",
  "POST menu/dishes": "FNB014|DEF012", "PUT menu/dishes/:id": "FNB014|DEF012", "DELETE menu/dishes/:id": "FNB014|DEF012",
  "POST tables": "DEF010", "PATCH tables/:id": "DEF010", "DELETE tables/:id": "DEF010",
  "POST recipes": "FNB016", "PUT fnb-stock/setup": "FNB016", "PATCH recipes/:id": "FNB016", "DELETE recipes/:id": "FNB016",
  // Hotel Shop
  "POST shop/sales": "HSH004", "POST shop/sales/:id/void": "HSH002", "POST shop/orders/:id/stage": "HSH006", "PATCH shop/orders/:id/lines": "HSH006",
  "POST shop/orders/:id/confirm-payment": "HSH007", "POST shop/orders/:id/reject-payment": "HSH007", "POST shop/orders/:id/collect-payment": "HSH007", "POST shop/orders/:id/cancel": "HSH008",
  "POST shop/products": "HSH010", "PATCH shop/products/:id": "HSH010", "POST shop/products/image": "HSH010", "POST shop/stock/reorder": "HSH012", "PUT shop/settings": "HSH014", "POST shop/settings/repost-costs": "HSH014",
  // Tenants
  "POST tenants/uploads": "TEN003|TEN007", "POST tenants-list": "TEN003", "PATCH tenants-list/:id": "TEN003", "DELETE tenants-list/:id": "TEN003",
  "POST shops": "TEN005", "PATCH shops/:id": "TEN005", "DELETE shops/:id": "TEN005",
  "POST tenancy-leases": "TEN007", "PATCH tenancy-leases/:id": "TEN007", "POST tenancy-leases/:id/end": "TEN008",
  "POST rent-invoices/generate": "TEN010", "POST rent-invoices/:id/resend": "TEN010", "POST tenants/run-billing-cycle": ALL_TENANTS, "POST rent-invoices/:id/payments": "TEN011", "POST rent-invoices/:id/payments/:pid/reverse": "TEN012", "POST rent-invoices/:id/cancel": "TEN012",
  "POST shpms/declarations/:id/confirm": "TEN014", "POST shpms/declarations/:id/query": "TEN014", "POST shpms/payments": "TEN014",
  "POST meter-readings": ALL_TENANTS, "PUT tenants/electricity-readings": "TEN017", "POST tenants/electricity-readings/scan": "TEN016", "DELETE tenants/electricity-readings/:id": "TEN017", "POST tenants/electricity-readings/:id/invoice": "TEN018",
  "PATCH shpms/settings": "TEN020", "POST shpms/generate-secret": "TEN020", "POST shpms/test": "TEN020", "POST shpms/pull": "TEN020",
  // Water and meters
  "POST water-sales": "WAT002", "POST water-sales/:id/cancel": "WAT003", "POST water-sales/:id/credit-note": "WAT004",
  "POST water-billing/customers": "WAT006", "PATCH water-billing/customers/:id": "WAT006", "DELETE water-billing/customers/:id": "WAT006", "POST water-billing/customers/:id/close-account": "WAT010",
  "PUT water-billing/readings": "WAT014", "POST water-billing/scan": "WAT005", "DELETE water-billing/readings/:id": "WAT014",
  "POST water-billing/bills/raise": "WAT007", "POST water-billing/bills/:id/resend": "WAT007", "POST water-billing/reminders/run": "WAT007", "POST water-billing/bills/:id/cancel": "WAT008",
  "POST water-billing/payment-claims/:id/confirm": "WAT009", "POST water-billing/payment-claims/:id/reject": "WAT009", "POST water-billing/payment-message/check": "WAT005", "POST water-billing/payment-message/post": "WAT009",
  "POST water-billing/customers/:id/record-payment": "WAT009", "POST water-billing/customers/:id/deposits": "WAT009", "POST water-billing/payments/:id/reverse": "WAT010", "POST water-billing/deposits/:id/cancel": "WAT010",
  "POST water-billing/tariffs": "WAT011", "PATCH water-billing/tariffs/:id": "WAT011", "DELETE water-billing/tariffs/:id": "WAT011", "PATCH water-billing/settings": "WAT011",
  "PATCH water-sales/rate": "WAT013", "POST water-sales/bucket-prices": "WAT013", "PATCH water-sales/bucket-prices/:id": "WAT013", "DELETE water-sales/bucket-prices/:id": "WAT013",
  "PUT meter-reader/water": "MTR002", "PUT meter-reader/electricity": "MTR003", "POST meter-reader/scan": "MTR001", "POST meter-reader/payment-claims": "MTR004", "POST meter-reader/payment-claims/check": "MTR001",
  // Internet hotspot
  "POST wifi/sessions/:id/end": "WIF002", "POST wifi/packages": "SYS034", "PATCH wifi/packages/:id": "SYS034", "POST wifi/packages/:id/active": "SYS034", "POST wifi/vouchers": "WIF004", "POST wifi/vouchers/:id/cancel": "WIF004", "POST wifi/tables/:id/new-code": "WIF006",
  // Requisitions and purchasing
  "POST internal-requisitions": "REQ002", "PATCH internal-requisitions/:id": "REQ002", "POST internal-requisitions/:id/submit": "REQ002",
  "POST internal-requisitions/:id/review": "REQ003", "POST internal-requisitions/:id/approve": "REQ003", "POST internal-requisitions/:id/reject": "REQ003", "POST internal-requisitions/:id/return-by": "REQ003",
  "POST internal-requisitions/:id/issue": "REQ004", "POST internal-requisition-lines/:lineId/return": "REQ005", "POST internal-requisitions/:id/cancel": "REQ006",
  "POST picking-slips/:id/post": "REQ008", "POST picking-slips/:id/reverse": "REQ009",
  "POST purchasing/requisitions": "PUR002", "PATCH purchasing/requisitions/:id": "PUR002", "POST purchasing/requisitions/:id/change": "PUR002", "POST purchasing/requisitions/:id/submit": "PUR002",
  "POST purchasing/requisitions/:id/review": "PUR003", "POST purchasing/requisitions/:id/approve": "PUR003", "POST purchasing/requisitions/:id/reject": "PUR003", "POST purchasing/requisitions/:id/cancel": "PUR004",
  "PUT purchasing/requisitions/:id/prices/:supplier": "PUR016", "DELETE purchasing/requisitions/:id/prices/:supplier": "PUR016", "PUT purchasing/price-rules": "PUR017",
  "POST purchasing/orders": "PUR006", "POST purchasing/orders/:id/submit": "PUR006", "POST purchasing/orders/:id/expected-date": "PUR006",
  "POST purchasing/orders/:id/review": "PUR007", "POST purchasing/orders/:id/approve": "PUR007", "POST purchasing/orders/:id/reject": "PUR007", "POST purchasing/orders/:id/cancel": "PUR008",
  "POST purchasing/orders/:id/receive": "PUR010", "POST purchasing/goods-receipts/:id/return": "PUR011", "POST purchasing/returns/:id/cancel": "PUR011", "POST purchasing/goods-receipts/:id/reverse": "PUR012",
  "POST purchasing/suppliers": "PUR014", "PATCH purchasing/suppliers/:id": "PUR014", "DELETE purchasing/suppliers/:id": "PUR015",
  // Inventory
  "POST inventory/items": "INV003", "PATCH inventory/items/:id": "INV003", "DELETE inventory/items/:id": "INV010",
  "POST inventory/stores": "INV005", "PATCH inventory/stores/:id": "INV005", "DELETE inventory/stores/:id": "INV011", "POST inventory/stock-adjustments": "INV009",
  // Finance and accounting
  "POST finance/accounts": "FIN002", "PATCH finance/accounts/:id": "FIN002", "DELETE finance/accounts/:id": "FIN003",
  "POST finance/bank-accounts/:id/matching/statement": "FIN008", "DELETE finance/bank-accounts/:id/matching/uploads/:upload": "FIN008", "POST finance/bank-accounts/:id/matching/match": "FIN008", "POST finance/bank-accounts/:id/matching/unmatch": "FIN008",
  "POST finance/bank-accounts/:id/matching/record": "FIN008", "POST finance/bank-accounts/:id/matching/complete": "FIN008", "POST finance/bank-accounts/:id/matching/reopen": "FIN008",
  "POST finance/periods": "FIN005", "PATCH finance/periods/:id": "FIN005", "DELETE finance/periods/:id": "FIN005",
  "POST finance/bank-accounts": "FIN007", "PATCH finance/bank-accounts/:id": "FIN007", "DELETE finance/bank-accounts/:id": "FIN007",
  "POST budget-lines": "FIN010", "DELETE budget-lines/:id": "FIN010", "POST budget-plans": "FIN034", "POST budget-file": "FIN034", "PATCH budget-plans/:id": "FIN034", "DELETE budget-plans/:id": "FIN034", "PUT budget-account-links": "FIN034", "POST budget-plans/:id/approve": "FIN035",
  "POST finance/receipt-posting/post-one": "FIN012", "POST finance/receipt-posting/post": "FIN012",
  "POST finance/supplier-bills": "FIN014", "PUT finance/supplier-bills/:id": "FIN014", "POST finance/supplier-bills/:id/review": "FIN015", "POST finance/supplier-bills/:id/approve": "FIN015", "POST finance/supplier-bills/:id/reject": "FIN015", "POST finance/supplier-bills/:id/cancel": "FIN016",
  "POST finance/supplier-credits/:id/record": "FIN017", "POST finance/supplier-credits/:id/refuse": "FIN017", "POST finance/supplier-credits/:id/use": "FIN017", "POST finance/supplier-credits/:id/refund": "FIN017", "POST finance/supplier-credits/:id/uses/:use/undo": "FIN017",
  "POST finance/payment-vouchers": "FIN019", "POST finance/payment-vouchers/for-bills": "FIN019", "PATCH finance/payment-vouchers/:id": "FIN019", "POST finance/payment-vouchers/:id/submit": "FIN019",
  "POST finance/payment-vouchers/:id/review": "FIN020", "POST finance/payment-vouchers/:id/approve": "FIN020", "POST finance/payment-vouchers/:id/reject": "FIN020", "POST finance/payment-vouchers/:id/post": "FIN021", "POST finance/payment-vouchers/:id/cancel": "FIN022",
  "POST finance/journal-entries": "FIN024", "POST finance/journal-entries/:id/cancel": "FIN025", "POST documents/:id/resend": "FIN028",
  "POST expenses": "FIN030", "PATCH expenses/:id": "FIN030", "DELETE expenses/:id": "FIN031",
  "POST finance/reports/custom": "FIN033", "PATCH finance/reports/custom/:id": "FIN033", "DELETE finance/reports/custom/:id": "FIN033",
  // HR and payroll
  "POST staff": "HRM002", "PATCH staff/:id": "HRM002", "POST staff/uploads": "HRM002", "DELETE staff/:id": "HRM003",
  "POST attendance": "HRM005", "DELETE attendance/:id": "HRM005", "POST attendance/bulk-import/preview": "HRM005", "POST attendance/bulk-import/commit": "HRM005",
  "POST leave-requests": "HRM007", "POST leave-requests/:id/cancel": "HRM007", "POST leave-requests/:id/review": "HRM008", "POST leave-requests/:id/approve": "HRM008", "POST leave-requests/:id/reject": "HRM008", "POST leave-balances": "HRM010",
  "POST leave-types": "DEF028", "PATCH leave-types/:id": "DEF028", "DELETE leave-types/:id": "DEF028",
  "POST temporary-labor-requisitions": "HRM012", "PATCH temporary-labor-requisitions/:id": "HRM012", "POST temporary-labor-requisitions/:id/submit": "HRM012", "POST temporary-labor-requisitions/:id/cancel": "HRM012",
  "POST temporary-labor-requisitions/:id/review": "HRM013", "POST temporary-labor-requisitions/:id/approve": "HRM013", "POST temporary-labor-requisitions/:id/reject": "HRM013",
  "POST payroll/runs": "HRM015", "POST payroll/runs/:id/cancel": "HRM015", "POST payroll/runs/:id/approve": "HRM016", "POST payroll/runs/:id/pay": "HRM018", "POST payroll/runs/:id/undo-payment": "HRM018",
  "POST payroll/runs/:id/review": "HRM016", "POST payroll/advances": "HRM020", "POST payroll/advances/:id/pay": "HRM021", "POST payroll/advances/:id/repay": "HRM021", "POST payroll/advances/:id/undo": "HRM021",
  "PATCH payroll/statutory-rates/:id": "HRM017", "POST payroll/paye-bands": "HRM017", "PATCH payroll/paye-bands/:id": "HRM017", "DELETE payroll/paye-bands/:id": "HRM017", "PATCH payroll/personal-relief": "HRM017",
  // Maintenance and assets
  "POST maintenance-issues": "MNT002", "PATCH maintenance-issues/:id": by("status", "MNT003", { closed: "MNT004" }), "DELETE maintenance-issues/:id": "MNT005",
  "POST maintenance-plans": "MNT007", "PUT maintenance-plans/:id": "MNT007", "DELETE maintenance-plans/:id": "MNT007", "POST expiry": "MNT009", "PUT expiry/:id": "MNT009", "DELETE expiry/:id": "MNT009",
  "POST assets": "AST002", "PATCH assets/:id": "AST002", "POST assets/run-depreciation": "AST003", "POST assets/:id/dispose": "AST004", "POST assets/:id/undo-disposal": "AST004", "DELETE assets/:id": "AST005", "DELETE asset-categories/:id": "AST005",
  // Roster, handover, incidents, orders from tables, online check-in
  "PUT roster/shifts": "HRM023", "POST roster/copy": "HRM023", "POST roster/publish": "HRM023", "PUT roster/times": "HRM023",
  "POST handovers": "LOG002", "POST handovers/:id/take": "LOG002", "POST handovers/:id/withdraw": "LOG002", "POST handovers/points/:id/done": "LOG002", "PUT handovers/settings": "LOG003",
  "POST incidents": "LOG005", "POST incidents/:id/notes": "LOG005|LOG006", "POST incidents/:id/close": "LOG006",
  "POST table-orders/:id/accept": "FNB022", "POST table-orders/:id/refuse": "FNB022", "PUT table-orders/settings": "FNB023",
  "POST online-checkins/send": "ACC033", "POST online-checkins/:id/accept": "ACC033", "POST online-checkins/:id/ask-again": "ACC033", "PUT online-checkins/settings": "ACC034",
  "POST vehicles": "VEH002", "PUT vehicles/:id": "VEH002", "PUT vehicles/settings": "VEH002", "POST vehicles/drivers": "VEH002", "POST vehicles/:id/odometer": "VEH002|VEH005|VEH007|VEH010", "POST vehicles/:id/reading": "VEH002|VEH005|VEH010",
  "POST vehicles/trips": "VEH005", "POST vehicles/trips/:id/start": "VEH005", "POST vehicles/trips/:id/end": "VEH005|VEH007", "POST vehicles/trips/:id/cancel": "VEH005",
  "POST vehicles/shuttle/times": "VEH008", "PUT vehicles/shuttle/times/:id": "VEH008", "POST vehicles/shuttle/:id/seats": "VEH007", "POST vehicles/shuttle/:id/start": "VEH007", "POST vehicles/shuttle/seats/:id/cancel": "VEH007",
  "POST vehicles/costs": "VEH010", "PUT vehicles/costs/:id/voucher": "VEH010", "POST vehicles/accidents": "VEH012", "PUT vehicles/accidents/:id": "VEH012",
  "POST asset-categories": "DEF036", "PATCH asset-categories/:id": "DEF036",
  // System
  "POST taxes": "DEF026", "PATCH taxes/:id": "DEF026", "DELETE taxes/:id": "DEF026",
  "POST access/roles": "SYS005", "PUT access/roles/:code": "SYS005", "PUT access/roles/:code/all": "SYS005", "DELETE access/roles/:code": "SYS005", "PUT access/people/:id": "SYS009",
  "PUT access/names/areas/:code": "DEF002", "PUT access/names/permissions/:code": "DEF004", "PUT access/names/prefixes/:code": "DEF006",
  "POST admin/definitions": "DEF008", "PATCH admin/definitions/:id": "DEF008", "DELETE admin/definitions/:id": "DEF008", "POST admin/definitions/:listKey/items": "DEF008", "PATCH admin/definitions/items/:id": "DEF008", "DELETE admin/definitions/items/:id": "DEF008",
  "POST users": "SYS002", "PATCH users/:id": "SYS002", "DELETE users/:id": "SYS003",
  "POST admin/approval-matrix": "SYS012", "PATCH admin/approval-matrix/:id": "SYS012", "DELETE admin/approval-matrix/:id": "SYS012",
  "POST integrity/run": "SYS014", "POST integrity/suspense/:id/clear": "SYS024", "POST integrity/suspense/:id/reverse": "SYS024", "PUT automations": "SYS017", "POST settings/copy-live-to-test": "SYS022", "POST director/daily-report/send": "SYS020|SYS040",
  "PUT settings": "SYS019", "PUT settings/document-stamp": "SYS036", "PUT settings/signatures/:id": "SYS036", "PUT settings/document-logo": "SYS036", "POST settings/test-email": "SYS045", "POST settings/test-sms": "SYS032",
  "PUT settings/company": "SYS028", "PUT settings/hotel": "SYS030", "PUT settings/sms": "SYS032", "PUT settings/wifi": "SYS034", "PUT settings/online-booking": "SYS038", "PUT settings/daily-report": "SYS040", "PUT settings/receipt-posting": "SYS042", "PUT settings/sign-in": "SYS043", "PUT settings/email-service": "SYS045", "PUT settings/transactional-email": "SYS047", "PUT settings/sms-confirmations": "SYS049",
  "PUT finance/supplier-bills/settings": "SYS019", "PATCH meter-reader/settings": "SYS019", "POST meter-reader/run-auto-billing": "SYS019", "PATCH water-billing/deposit-accounts": "SYS019",
};

/** Reading: "address": the screens that show it. */
const READS: Record<string, string> = {
  "accommodation-bookings": "ACC001|RPT002|RPT001", "room-prices": "ACC001|ACC010|SYS025", "rates": "SYS025",
  "cash-forecast": "FIN036",
  "cash-forecast/budget": "FIN036",
  "cash-forecast/budget/excel": "FIN036",
  "cash-forecast/budget/pdf": "FIN036",
  "guests": "ACC018", "guests/lookup": "ACC018|ACC002|ACC015|EVT002|EVT009|QUO002", "guests/offers.csv": "ACC018", "guests/:id": "ACC018",
  "booking-lines/choices": "ACC014|QUO001", "booking-groups": "ACC014", "booking-groups/:id/rooms/pdf": "ACC014", "quotations": "QUO001", "quotations/setup": "QUO004", "quotations/:id/pdf": "QUO001",
  "accommodation-bookings/:bookingId/identity-documents": "ACC001",
  "admin/approval-matrix": "SYS011",
  "access/register": "SYS004|SYS008|SYS010|DEF001|DEF003|DEF005",
  "access/roles": "SYS004|SYS008|SYS001",
  "access/people": "SYS008",
  "access/people/export": "SYS008",
  "access/permission-codes/export": "DEF003",
  "access/log": "SYS010",
  "admin/definitions": "SYS011|DEF007",
  "admin/definitions/:listKey/items": "SYS011|DEF007",
  "admin/definitions/:listKey/items/accounts": "SYS011|DEF007",
  "admin/people": "SYS011",
  "asset-categories": "RPT009|AST001",
  "assets": "RPT009|AST001",
  "movie-setup": "EVT008|EVT018", "movie-holds": "EVT008", "movie-tickets": "EVT016",
  "roster": "HRM022", "handovers": "LOG001", "incidents": "LOG004", "table-orders": "FNB021", "online-checkins": "ACC032",
  "vehicles": "VEH001|VEH004|VEH006|VEH009|VEH011|VEH013", "vehicles/choices": "VEH002", "vehicles/:id/card": "VEH001", "vehicles/trips": "VEH004", "vehicles/shuttle": "VEH006", "vehicles/costs": "VEH009", "vehicles/accidents": "VEH011", "vehicles/report": "VEH013",
  "assets/:id": "AST001",
  "assets/:id/book-value": "AST001",
  "assets/:id/depreciation-schedule": "AST001",
  "money-accounts": "ACC007|ACC017|EVT005|EVT011|FNB006|WAT004|WAT010|HRM018|HRM021|AST004",
  "assets/:id/maintenance": "AST001|MNT001+MNT006",
  "assets/gl-accounts": "AST001",
  "assets/maintenance-counts": "AST001|MNT001+MNT006",
  "attendance": "HRM004",
  "attendance/bulk-import/template": "HRM004",
  "automations": "SYS016",
  "automations/log": "SYS016",
  "automations/preview": "SYS016",
  "budget-account-links": "FIN009",
  "budget-actuals": "FIN009",
  "budget-file": "FIN009",
  "budget-lines": "FIN009",
  "budget-plans": "FIN009",
  "budget-plans/:id": "FIN009",
  "budget-plans/:id/approval": "FIN009",
  "budget-plans/:id/excel": "FIN009",
  "budget-lines/variance": "RPT008|FIN009",
  "customer-invoices": "FIN026",
  "customer-invoices/excel": "FIN026",
  "director/daily-report/log": "SYS018|SYS039",
  "director/daily-report/share": "SYS018",
  "documents": "FIN027",
  "documents/:id/pdf": "FIN026|FIN027",
  "expenses": "RPT006|RPT001|FIN029",
  "expenses/choices": "FIN029",
  "fnb-stock/setup": "FNB015",
  "guest-deposits": "GEN004",
  "expiry": "MNT008",
  "facilities": "RPT003|RPT001|EVT001",
  "waste": "FNB017", "waste/choices": "FNB017|FNB020", "waste/report": "FNB020",
  "booking-sites": "ACC029", "booking-sites/dates": "ACC001|ACC029",
  "companies": "ACC024", "companies/links": "ACC001|EVT001|ACC014|ACC024|FNB001|FNB002", "companies/choices": "ACC026", "companies/:id/statement": "ACC024",
  "cancellations": "ACC001|EVT001|ACC014|ACC021", "cancellations/setup": "ACC021", "cancellations/check": "ACC006|EVT004|ACC017",
  "event-sheets": "EVT013", "event-sheets/:id/pdf": "EVT013",
  "facility-bookings": "RPT003|RPT001|EVT001",
  "finance/accounts": "FIN023|FIN011|FIN018|FIN001|FIN006|FIN032|SYS041",
  "finance/accounts/:id/card": "FIN001",
  "finance/accounts/entries/:id": "FIN001",
  "finance/accounts/export.xlsx": "FIN001",
  "finance/accounts/options": "FIN001",
  "finance/bank-accounts": "FIN013|FIN011|FIN018|FIN006|SYS041",
  "finance/bank-accounts/:id/matching": "FIN006",
  "finance/bank-accounts/:id/matching/report": "FIN006",
  "finance/journal-entries": "FIN023|FIN006+FIN001+FIN004+FIN032",
  "finance/journal-entries/:id/lines": "FIN023|FIN006+FIN001+FIN004+FIN032",
  "finance/payment-vouchers": "FIN018",
  "finance/payment-vouchers/:id/pdf": "FIN018",
  "finance/periods": "FIN023|FIN018|FIN004",
  "finance/receipt-posting/pending": "FIN011",
  "finance/reports/balance-sheet": "FIN032",
  "finance/reports/custom": "FIN032",
  "finance/reports/custom/run": "FIN032",
  "finance/reports/custom/run.xlsx": "FIN032",
  "finance/reports/export": "FIN032",
  "finance/reports/general-ledger": "FIN032",
  "finance/reports/profit-loss": "FIN032",
  "finance/reports/trial-balance": "FIN032",
  "finance/supplier-bills": "FIN013",
  "finance/supplier-bills/:id": "FIN013",
  "finance/supplier-bills/:id/file": "FIN013",
  "finance/supplier-bills/:id/lines": "FIN013",
  "finance/supplier-bills/account-choices": "SYS018",
  "finance/supplier-bills/ageing": "FIN013",
  "finance/supplier-bills/options": "FIN013",
  "finance/supplier-bills/orders/:id": "FIN013",
  "finance/supplier-bills/statement/:id": "FIN013",
  "finance/supplier-bills/unbilled": "FIN013",
  "finance/supplier-credits": "FIN013",
  "guest-reviews/alerts": "REV003",
  "guest-reviews/export": "REV002",
  "guest-reviews/open": "REV001",
  "cashier-shifts/mine": "CSH001",
  "cashier-shifts/all": "CSH003",
  "cashier-shifts/setup": "CSH005",
  "cashier-shifts/:id/pdf": "CSH001|CSH003",
  "housekeeping": "ACC010|HSK001",
  "housekeeping/history": "HSK003",
  "housekeeping/laundry": "HSK004",
  "housekeeping/laundry/options": "HSK004",
  "housekeeping/lost": "HSK006",
  "housekeeping/report": "HSK009",
  "housekeeping/setup": "HSK010",
  "inspections/issues": "INS005",
  "inspections/options": "INS001",
  "inspections/records": "INS003",
  "inspections/records/:id": "INS003",
  "inspections/report": "INS007",
  "inspections/report/export": "INS007",
  "integrity/latest": "SYS013",
  "integrity/runs/:id": "SYS013",
  "integrity/runs/:id/excel": "SYS013",
  "integrity/suspense": "SYS023",
  "integrity/suspense/accounts": "SYS024",
  "integrity/suspense/excel": "SYS023",
  "integrity/suspense/:id/journals": "SYS024",
  "internal-requisitions": "REQ007|REQ001",
  "internal-requisitions/available": "REQ001",
  "internal-requisitions/:id/lines": "REQ001",
  "internal-requisitions/:id/return-by": "REQ001",
  "inventory/gl-accounts": "INV002",
  "inventory/items": "REQ001|INV008|INV001|INV002|INV006|INV007|PUR005|PUR009|PUR001|FNB015",
  "inventory/items/:id/card": "INV001|INV002",
  "inventory/stock-balances": "REQ001|INV008|INV001|INV002|INV007|PUR005|PUR001",
  "inventory/stock-ledger": "INV006",
  "inventory/stock-take": "INV007",
  "inventory/stock-take/lines": "INV007",
  "inventory/stock-take/sheet.pdf": "INV007",
  "inventory/stock-take/sheet.xlsx": "INV007",
  "inventory/storekeepers": "INV004",
  "inventory/stores": "REQ001|INV008|INV001|INV002|INV006|INV007|INV004|PUR005|PUR009|PUR001|SYS002",
  "inventory/stores/:id/card": "INV004",
  "kitchen/tickets": "FNB007|FNB001|FNB009",
  "leave-balances": "HRM009|HRM006",
  "leave-requests/days-left": "HRM006",
  "leave-requests": "HRM006",
  "leave-types": "HRM009|HRM006|DEF027",
  "leave/staff": "HRM009|HRM006",
  "maintenance-issues": "MNT001|RPT006|RPT007|RPT001",
  "maintenance-plans": "MNT006",
  "maintenance/asset-options": "HSK003|HSK004|HSK006|HSK001|MNT001|MNT006|AST001",
  "menu-items": "FNB013|FNB007|FNB001|DEF011|FNB009",
  "menu/dishes": "FNB013|FNB007|FNB001|DEF011|FNB009",
  "message-log/emails": "SYS015",
  "message-log/sms": "SYS015",
  "meter-reader/electricity": "MTR001",
  "meter-reader/income-accounts": "TEN016|WAT005|MTR001",
  "meter-reader/payment-claims": "MTR001",
  "meter-reader/settings": "TEN016|WAT005|MTR001",
  "meter-reader/water": "MTR001",
  "meter-readings": ALL_TENANTS,
  "movie-seat-bookings": "RPT003|RPT001|EVT008",
  "movie-shows": "RPT003|RPT001|EVT008",
  "online-payments": "GEN004",
  "online-payments/pending-count": "GEN004",
  "orders": "FNB001|RPT004|RPT001",
  "orders/:orderId/items": "FNB001",
  "payroll/advances": "HRM019",
  "payroll/advances/staff": "HRM020",
  "payroll/lines/:id/payslip-pdf": "HRM014",
  "payroll/paye-bands": "HRM014",
  "payroll/personal-relief": "HRM014",
  "payroll/runs": "HRM014",
  "payroll/runs/:id": "HRM014",
  "payroll/runs/:id/bank-advice": "HRM014",
  "payroll/runs/:id/lines": "HRM014",
  "payroll/statutory-rates": "HRM014",
  "picking-slips": "REQ007|REQ001",
  "picking-slips/:id": "REQ007|REQ001",
  "picking-slips/:id/pdf": "REQ007|REQ001",
  "pos/customers": "FNB007|FNB001",
  "pos/customers/:id": "FNB007|FNB001",
  "pos/customers/:id/payments": "FNB001",
  "pos/room-guests": "FNB001",
  "pos/servers": "FNB007|FNB001|FNB021|EVT016",
  "pos/table-by-token/:token": "FNB007|FNB001",
  "purchasing/gl-accounts": "REQ001|PUR005|PUR001",
  "purchasing/goods-receipts": "PUR009",
  "purchasing/goods-receipts/:id/lines": "PUR009",
  "purchasing/goods-receipts/:id/returnable": "PUR009",
  "purchasing/order-accounts": "PUR005|PUR001",
  "purchasing/orders": "PUR005|PUR009",
  "purchasing/orders/:id/lines": "PUR005|PUR009",
  "purchasing/orders/:id/pdf": "PUR005|PUR009",
  "purchasing/requisitions": "PUR005|PUR001",
  "purchasing/requisitions/:id/lines": "PUR005|PUR001",
  "purchasing/requisitions/:id/prices": "PUR005|PUR001",
  "purchasing/price-rules": "PUR001",
  "purchasing/returns": "PUR009",
  "purchasing/returns/:id": "PUR009",
  "purchasing/returns/:id/pdf": "PUR009",
  "purchasing/suppliers": "PUR005|PUR009|PUR001|PUR013",
  "purchasing/suppliers/:id/card": "PUR013",
  "purchasing/suppliers/options": "PUR013",
  "recipes": "FNB015",
  "recipes/:id": "FNB015",
  "rent-invoices": "TEN009",
  "rent-invoices/:id": "TEN009",
  "rent-invoices/:id/payments": "TEN009",
  "reports/export": "RPT001+RPT002+RPT003+RPT004+RPT005+RPT006+RPT007+RPT008+RPT009",
  "reports/rent-income": "RPT001|" + ALL_TENANTS,
  "reports/payroll-cost": "RPT001|RPT005|HRM001|HRM014",
  "reports/group-extras-income": "RPT001|ACC014|FNB001",
  "reports/shop-income": "RPT001|HSH003+HSH001+HSH005+HSH009+HSH011+HSH015+HSH013",
  "reports/water-wifi-income": "RPT001|WAT001+WAT005+WAT012|WIF001+WIF003+WIF005+WIF007",
  "settings": "SYS018",
  "settings/document-stamp": "SYS035",
  "settings/signatures": "SYS035",
  "settings/company": "SYS027",
  "settings/hotel": "SYS029",
  "settings/sms": "SYS031",
  "settings/wifi": "SYS033",
  "settings/online-booking": "SYS037",
  "settings/daily-report": "SYS039",
  "settings/receipt-posting": "SYS041",
  "settings/sign-in": "SYS001",
  "settings/email-service": "SYS044",
  "settings/transactional-email": "SYS046",
  "settings/sms-confirmations": "SYS048",
  "settings/test-copy-status": "SYS021",
  "shop/catalog": "HSH009|HSH003",
  "shop/files/:id": "HSH005",
  "shop/guests": "HSH003",
  "shop/orders": "HSH005",
  "shop/orders/pending-count": "HSH005",
  "shop/products/stock-items": "HSH009",
  "shop/report": "HSH015",
  "shop/report/export": "HSH015",
  "shop/sales": "HSH001",
  "shop/sales/:id": "HSH001|HSH003",
  "shop/settings": "HSH013",
  "shop/settings/options": "HSH013",
  "shop/stock": "HSH011",
  "shop/till-setup": "HSH005|HSH001|HSH003",
  "shops": "TEN009|TEN006|TEN013|TEN004",
  "shpms/accounts": "TEN013|TEN019",
  "shpms/declarations": "TEN013|TEN019",
  "shpms/events": "TEN019",
  "shpms/payments": "TEN013|TEN019",
  "shpms/settings": "TEN013|TEN019",
  "staff": "RPT001|RPT005|HRM001",
  "table-reservations": "FNB011",
  "tables": "FNB007|FNB001|FNB011|DEF009",
  "taxes": "DEF025",
  "temporary-labor-requisitions": "HRM011",
  "temporary-labor-requisitions/:id/lines": "HRM011",
  "tenancy-leases": "TEN009|TEN006|TEN013",
  "tenants-list": "TEN009|TEN006|TEN002|TEN013",
  "tenants/bank-accounts": "TEN009",
  "tenants/electricity-readings": "TEN016",
  "tenants/gl-accounts": "TEN006",
  "tenants/overview": "TEN015|TEN001",
  "users": "SYS001",
  "users/staff-options": "SYS002",
  "water-billing/bills": "WAT005",
  "water-billing/customers": "WAT005",
  "water-billing/customers/:id/closing": "WAT005",
  "water-billing/customers/:id/deposits": "WAT005",
  "water-billing/customers/:id/notice-whatsapp": "WAT005",
  "water-billing/customers/:id/payments": "WAT005",
  "water-billing/customers/:id/statement": "WAT005",
  "water-billing/customers/:id/statement/excel": "WAT005",
  "water-billing/customers/:id/statement/pdf": "WAT005",
  "water-billing/deposit-accounts": "WAT005",
  "water-billing/payment-claims": "WAT005",
  "water-billing/penalties/excel": "WAT005",
  "water-billing/readings": "WAT005",
  "water-billing/reminders": "WAT005",
  "water-billing/report/excel": "WAT005",
  "water-billing/settings": "WAT005",
  "water-billing/summary": "WAT005",
  "water-billing/tariffs": "WAT005",
  "water-sales": "WAT001",
  "water-sales/:id": "WAT001",
  "water-sales/bucket-prices": "WAT001|WAT012",
  "water-sales/rate": "WAT001|WAT012",
  "wifi/options": "WIF005|WIF003",
  "wifi/packages": "SYS033",
  "wifi/report": "WIF007",
  "wifi/report/export": "WIF007",
  "wifi/sessions": "WIF001",
  "wifi/tables": "WIF005",
  "wifi/vouchers": "WIF003",
};
/** The report workbook holds one sheet for each report screen. */
const SHEET: Record<string, string> = { overview: "RPT001", accommodation: "RPT002", facilities: "RPT003", "bar-restaurant": "RPT004", staff: "RPT005", expenses: "RPT006", maintenance: "RPT007", budgeting: "RPT008", assets: "RPT009" };

export type Asked = { method: string; path: string; query?: Record<string, unknown>; body?: unknown };
type Line = { method: string; path: string; key: string; test: RegExp; cases: Case[] };
const line = (key: string, v: string | Case[]): Line => {
  const [method, path] = key.split(" ");
  return { method, path, key, test: new RegExp(`^${path.replace(/[.]/g, "\\.").replace(/:[A-Za-z]+/g, "[^/]+")}$`, "i"), cases: typeof v === "string" ? [{ codes: v }] : v };
};
// Fixed words come before ":id", so "users/new" is never taken for a user.
export const ACCESS_LINES: Line[] = [
  ...Array.from(SIGNED_IN, (k) => line(k, "")), ...Object.entries(READS).map(([p, c]) => line(`GET ${p}`, c)), ...Object.entries(WRITES).map(([k, v]) => line(k, v)),
].sort((a, b) => (a.path.match(/:/g)?.length ?? 0) - (b.path.match(/:/g)?.length ?? 0));

export function lineFor(method: string, path: string): Line | undefined {
  const m = method === "HEAD" ? "GET" : method, p = path.replace(/^\/api\//, "").replace(/\/+$/, "");
  return ACCESS_LINES.find((l) => l.method === m && l.test.test(p));
}

/** Lookup lists with a page of their own: the screen that shows it, then the action that changes it. */
export const LIST_CODES: Record<string, [string, string]> = {
  inventory_category: ["DEF013", "DEF014"], unit_of_measure: ["DEF015", "DEF016"], store_type: ["DEF017", "DEF018"], supplier_category: ["DEF019", "DEF020"], cost_centre: ["DEF021", "DEF022"],
  income_stream: ["DEF023", "DEF024"], attendance_status: ["DEF029", "DEF030"], shift_code: ["DEF031", "DEF032"], leave_type: ["DEF033", "DEF034"],
};

/** The codes this request needs: "" when signing in is enough, undefined when the address has no code (refused). */
export function codesNeeded(a: Asked): string | undefined {
  const l = lineFor(a.method, a.path);
  if (!l) return undefined;
  if (l.path === "reports/export") return SHEET[String(a.query?.sheet ?? "")] ?? l.cases[0].codes;
  if (l.path.startsWith("admin/definitions/") && l.path.includes("items")) {
    const key = l.path.includes(":listKey") ? a.path.replace(/^\/api\//, "").split("/")[2] : String(a.query?.list ?? ""), own = LIST_CODES[key];
    if (own) return `${own[a.method === "GET" ? 0 : 1]}|${l.cases[0].codes}`;
  }
  const body = (a.body && typeof a.body === "object" ? a.body : {}) as Record<string, unknown>;
  const fits = (w: Case["when"]) => !w || ("only" in w ? Object.keys(body).length > 0 && Object.keys(body).every((k) => k === w.only) : "has" in w ? w.has in body : body[w.field] === w.is);
  return l.cases.find((c) => fits(c.when))!.codes;
}

export const AREA_OF = new Map([...SCREEN_CODES, ...ACTION_CODES].map((c) => [c.code, c.area as string]));
export const SCREEN_OF = new Map(ACTION_CODES.map((c) => [c.code, c.screen]));
export type Held = { areas: Set<string>; codes: Set<string> };
/** Both codes are needed: the permission, and the user access code of its area. */
export const holdsCode = (h: Held, code: string) => h.codes.has(code) && h.areas.has(AREA_OF.get(code) ?? "");
export const holdsCodes = (h: Held, needed: string | undefined) => needed !== undefined && (needed === "" || needed.split("|").some((all) => all.split("+").every((c) => holdsCode(h, c))));

/** The one refusal message: the two codes and nothing else. With a choice of codes it names the first. */
export function deniedMessage(needed: string | undefined): string {
  const code = (needed ?? "").split("|")[0].split("+")[0];
  return code ? `Access denied, ${AREA_OF.get(code)} and ${code} required` : "Access denied";
}

/** What the server sends with a refusal. `error` is the only wording a person sees. */
export function deniedReply(needed: string | undefined, held?: Held) {
  const permission = (needed ?? "").split("|")[0].split("+")[0], access = AREA_OF.get(permission) ?? "";
  const missing = !held ? undefined : [!held.areas.has(access) && "access", !held.codes.has(permission) && "permission"].filter(Boolean);
  return { error: deniedMessage(needed), code: "ACCESS_DENIED", required: { access, permission }, missing, screen: SCREEN_OF.get(permission) ?? permission };
}
