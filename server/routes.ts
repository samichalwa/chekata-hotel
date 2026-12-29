import { may } from "./access-store";
import { noRate, rateForNewRoom, registerRateRoutes } from "./rates";
import { hallTotal } from "@shared/booking-lines";
import { eventStatus, paidStatus, showOver } from "./booking-status";
import { registerAccessRoles, checkUserRoles, logChange, saveUserRoles } from "./access-roles";
import { lockedTarget, registerBudgetPlanRoutes } from "./budget-plans";
import { parseReceiptPosting } from "@shared/receipt-posting";
import { registerAutomationRoutes } from "./automations";
import { registerWaterBillingRoutes } from "./water-billing";
import { registerCustomerInvoiceRoutes, paidInvoiceDocIds, PAID_RESEND } from "./customer-invoices";
import { registerShopPublicRoutes } from "./shop-public";
import { registerShopRoutes } from "./shop-routes";
import { registerStoreRoutes } from "./store-card";
import { registerItemRoutes } from "./item-card";
import { registerSupplierRoutes } from "./supplier-card";
import { chosenPrices, registerSupplierPriceRoutes } from "./supplier-prices";
import { registerLoanRoutes } from "./loans";
import { registerPickingRoutes, sendSlip } from "./picking";
import { registerSignatureRoutes } from "./signatures";
import { registerStampRoutes, stampForIssued } from "./stamp";
import { registerOrderPdfRoutes } from "./order-pdfs";
import { registerGlAccountRoutes } from "./gl-accounts";
import { postingProblem } from "@shared/gl-account";
import { registerStockTakeRoutes } from "./stock-take";
import { deliveryDate, registerOrderRoutes } from "./orders";
import { PO_NEEDS_PR, lineType } from "@shared/orders";
import { MAX_FAVORITES, favoriteUrls } from "@shared/favorites";
import { registerReturnRoutes } from "./returns";
import { creditOwning, registerCreditRoutes } from "./credits";
import { billOwning, billSettings, recheckBills, registerBillRoutes } from "./bills";
import { billable, supplierPayable } from "@shared/bills";
import { registerVoucherRoutes } from "./vouchers";
import { daysTo, loanDate } from "@shared/loans";
import { canUseStore, inMyStores, readStoreAccess, registerStoreAccess } from "./store-access";
import { registerWifiRadiusRoutes, registerWifiRoutes } from "./wifi";
import { registerHousekeepingRoutes } from "./housekeeping";
import { afterCheckOut, registerCleaningRoutes, roomNotReady, roomStatusChange } from "./cleaning";
import { registerBankMatchingRoutes } from "./bank-matching";
import { registerBookingLineRoutes } from "./booking-lines";
import { registerCashForecastRoutes } from "./cash-forecast";
import { registerGuestRoutes } from "./guests";
import { groupRefusal, registerGroupRoutes, roomDues } from "./groups";
import { registerWasteRoutes } from "./waste";
import { registerVehicleRoutes } from "./vehicles";
import { registerRosterRoutes } from "./roster";
import { registerMovieRoutes, registerPublicMovieRoutes, seatSale, showChanged, ticketLink } from "./movies";
import { registerLogbookRoutes } from "./logbook";
import { registerPublicTableOrderRoutes, registerTableOrderRoutes } from "./table-orders";
import { registerOnlineCheckinRoutes, registerPublicCheckinRoutes } from "./online-checkin";
import { registerBookingSiteRoutes, registerSiteCalendar } from "./booking-sites";
import { companyOf, companyRefusal, registerCompanyLink, registerCompanyRoutes } from "./companies";
import { recordCancel, registerCancellationRoutes, undoCancel } from "./cancellations";
import { eventMoved, registerEventSheetRoutes } from "./event-sheets";
import { registerQuotationLink, registerQuotationRoutes } from "./quotations";
import { registerCashShiftRoutes } from "./cash-shifts";
import { quoteStay, registerRoomPriceRoutes, stayLines } from "./room-prices";
import { registerInspectionRoutes } from "./inspections";
import { registerReviewAlertRoute, registerReviewStaffRoutes } from "./reviews";
import { holdDeposit, registerGuestDepositRoutes } from "./guest-deposits";
import { fnbStockAfterSave, registerFnbStockRoutes } from "./fnb-stock";
import { registerExpenseRoutes } from "./expenses";
import { creditAndSettle, registerSettlementRoutes } from "./settlements";
import { holdPrices, holdSettingPrices, mustHaveRule, prepareChange, registerChangeRoutes, tellDeciders } from "./changes";
import { registerAdvanceRoutes } from "./advances";
import { registerSuspenseRoutes } from "./suspense";
import { actor, may as mayDecideRule, mustDecide } from "./payables";
import { registerReversalRoutes, approverInUse } from "./reversals";
import { registerPosRoutes, recomputeOrderTotal, getCustomer } from "./pos";
import { registerMenuRoutes, priceDish } from "./menu";
import { registerWaterDepositRoutes } from "./water-deposits";
import { registerShpmsPublicRoutes, registerShpmsRoutes, shpmsWriteGuard } from "./shpms";
import { registerMeterReadingRoutes, saveElectricityReadings } from "./meter-readings";
import { postReceiptToFinance, receivedOn, moneyDay, ORIGINAL_DOC, NOT_SELF_POSTED } from "./receipt-posting";
import { ShopError, who, wrap } from "./shop";
import { ACCOUNT_LISTS, listAccounts, prepareListAccounts } from "./list-accounts";
import { DAILY_CHECKS, isCheck, runDailyChecks, runTaxCheck, latestRun, runHistory, previousMonth, integrityWorkbook } from "./integrity";
import { paymentReferenceGuard, normalizeRef, isRealRef, inFlight, duplicateRefMessage, findReferenceUse } from "./payment-refs";
import { signInLimits, takeAttempt, clearAttempts, tooMany } from "./login-limit";
import { registerPublicBookingRoutes, registerOnlineBookingStaffRoutes, hasPendingBillPayment } from "./public-booking";
import type { Express, Request, Response } from "express";
import { bookingException, due, owes, type ExceptionType } from "./booking-exceptions";
import { deniedMessage } from "@shared/access-map";
import { z } from "zod";
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { randomBytes } from 'node:crypto';
import { sql, storage } from "./storage";
import { holdsMenu } from "./access-menus";
import { registerMyApprovalRoutes } from "./my-approvals";
import { registerAccess } from "./access-compare";
import {
  insertRoomSchema, insertAccommodationBookingSchema,
  insertFacilitySchema, insertFacilityBookingSchema,
  insertMovieShowSchema, insertMovieSeatBookingSchema,
  insertMenuItemSchema, insertOrderSchema, insertOrderItemSchema,
  insertStaffSchema, insertExpenseSchema, insertSettingsSchema,
  insertUserSchema, insertTaxSchema, MODULE_KEYS, type ModuleKey,
  insertTableSchema, insertMaintenanceIssueSchema, MAINTENANCE_CATEGORIES,
  insertChartOfAccountSchema, insertAccountingPeriodSchema,
  insertJournalEntrySchema, insertJournalEntryLineSchema,
  insertBankAccountSchema,
  insertApprovalMatrixRuleSchema, approvalMatrixRuleBaseSchema,
  insertDefinitionListSchema, insertDefinitionListItemSchema,
  insertInventoryItemSchema,
  insertPurchaseRequisitionSchema, insertPurchaseRequisitionLineSchema,
  insertInternalRequisitionSchema, insertInternalRequisitionLineSchema,
  PR_TYPES, IR_TYPES,
  insertGuestIdentityDocumentSchema, ID_DOCUMENT_TYPES,
  insertShopSchema, insertTenantSchema, insertTenancyLeaseSchema, insertMeterReadingSchema,
  insertRecipeSchema, insertRecipeIngredientSchema,
  insertAttendanceRecordSchema, insertLeaveTypeSchema, insertLeaveRequestSchema, insertLeaveBalanceSchema,
  insertStatutoryRateTableSchema, insertPayeBandSchema,
  insertBudgetLineSchema, insertAssetCategorySchema, insertAssetSchema, DEPRECIATION_METHODS, ASSET_STATUSES,
  insertWaterBucketPriceSchema, insertWaterSaleSchema, WATER_SALE_TYPES,
  insertTemporaryLaborRequisitionSchema, insertTemporaryLaborRequisitionLineSchema, TLR_DURATION_UNITS,
} from "@shared/schema";
import { issueDocument, issueCreditNote } from "./documents";
import { issueOrderReceipt } from "./order-receipt";
import { buildDocumentPdf, buildMaintenanceReportPdf, buildPayslipPdf } from "./pdf";
import { emailPayslipsForRun } from "./payroll-pdf-email";
import { sendTransactionalEmail } from "./email";
import { notifyApproversOfSubmission, notifyRequesterOfDecision, buildOriginFromRequest } from "./approvals";
import { registerDirectorRoutes, notifyModuleUsers, notifyUserByFullName, notifyUserIds, officeAlert, kesText, hotelToday } from "./director";
import { registerPushRoutes } from "./push";
import { registerDailyReportRoutes, registerPublicDailyReportRoute } from "./daily-report";
import ExcelJS from "exceljs";
import { sendSms } from "./sms";
import { rentIncome } from "./rent-income";
import { availableStock } from "./available";
import { deleteGuard, depreciationBlock, entryOwner, facilityClash, oneAtATime, releaseDepreciation, roomClash } from "./guards";
import { waterSalesIncome, meteredWaterIncome, wifiIncome, payrollCost, shopIncome, groupExtrasIncome } from "./stream-income";
import { saveBase64Upload, UploadValidationError, UPLOADS_ROOT, TEST_UPLOADS_ROOT } from "./uploads";
import { runTenantBillingCycle } from "./billing";
import express from "express";
import { buildReportsWorkbook, buildFinanceReportsWorkbook, REPORT_SHEET_LABELS, type ReportSheetKey, type FinanceReportKey } from "./reports-excel";
import { buildAttendanceTemplateWorkbook } from "./attendance-template";
import { parseAttendanceWorkbook } from "./attendance-import";
import { requireAuth, requireModule, requireAdmin, requireAnyModule, requireAdminUsername, hashPassword, verifyPassword, toSafeUser, resolveSessionFromHeaderToken, resolveUserIdFromHeaderToken } from "./auth";
import { isTestDbConfigured } from "./storage";
import { runWithEnvironment, getCurrentEnvironment, type DbEnvironment } from "./db-context";
import { startCopyLiveToTest, getLatestCopyRun, getLastCopiedAt } from "./copy-live-to-test";
import { firstName } from "@shared/names";

const STAFF_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@thechekata\.com$/i;

function handleZodError(res: any, err: any) {
  res.status(err?.status ?? 400).json({ error: err?.message ?? "Invalid request" });
}

/** Part-month pay uses the hire and leaving dates, so they must make sense. */
function checkEmployment<T extends { status?: string; hireDate?: string | null; leavingDate?: string | null }>(d: T, cur?: { status: string; hireDate: string | null; leavingDate: string | null }): T {
  const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
  if (d.leavingDate === "") d.leavingDate = null;
  if (d.status === "active" && cur && cur.status !== "active" && d.leavingDate === undefined) d.leavingDate = null; // back at work
  const status = d.status ?? cur?.status ?? "active", hired = d.hireDate !== undefined ? d.hireDate : cur?.hireDate, left = d.leavingDate !== undefined ? d.leavingDate : cur?.leavingDate;
  if (left && !isDay(left)) throw new Error("Enter a valid leaving date.");
  if (left && hired && left < hired) throw new Error("The leaving date can't be before the hire date.");
  if (d.status && status === "inactive" && cur?.status !== "inactive" && !left) throw new Error("Enter the leaving date, so the last month's pay is right.");
  return d;
}

function formatDate(): string {
  return new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function nightsBetween(checkIn: string, checkOut: string): number {
  const a = new Date(checkIn).getTime();
  const b = new Date(checkOut).getTime();
  const diff = Math.round((b - a) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff);
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  // Serves uploaded ID-document / lease-document files. Mounted before the SPA
  // catch-all (registered later, in server/static.ts) so it always takes
  // priority. Files themselves are gated only by an unguessable random
  // filename — acceptable for the same class of data (guest ID photos) already
  // shown in Phase 1/2 WhatsApp PDF links; the upload/write endpoints below are
  // still permission-gated.
  app.use("/uploads", express.static(UPLOADS_ROOT));
  // Isolated Test-environment copy of uploaded files (Phase 6) — see
  // server/uploads.ts and server/copy-live-to-test.ts.
  app.use("/test-uploads", express.static(TEST_UPLOADS_ROOT));

  // ---------- Auth (unprotected: setup, login, logout, current user) ----------
  app.get("/api/auth/setup-status", async (_req, res) => {
    const count = await storage.countUsers();
    res.json({ needsSetup: count === 0, testDbConfigured: isTestDbConfigured() });
  });

  app.post("/api/auth/setup", async (req, res) => {
    try {
      const count = await storage.countUsers();
      if (count > 0) return res.status(403).json({ error: "Setup has already been completed." });
      const { username, password, fullName } = req.body as { username?: string; password?: string; fullName?: string };
      if (!username || !password || !fullName) return res.status(400).json({ error: "Username, password and full name are required." });
      if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters." });
      const passwordHash = await hashPassword(password);
      const user = await storage.createUser({
        username: username.trim().toLowerCase(),
        passwordHash,
        fullName: fullName.trim(),
        isAdmin: 1,
        permissions: JSON.stringify(MODULE_KEYS),
        active: 1,
        createdAt: Date.now(),
      });
      req.session.userId = user.id;
      res.status(201).json({ ...toSafeUser(user), sessionToken: req.sessionID });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to complete setup" }); }
  });

  app.post("/api/auth/login", async (req, res) => {
    try {
      const { username, password, environment } = req.body as { username?: string; password?: string; environment?: string };
      if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password) return res.status(400).json({ error: "Username and password are required." });
      const wantsTest = environment === "test";
      if (wantsTest && !isTestDbConfigured()) {
        return res.status(400).json({ error: "The Test database has not been configured on this server yet." });
      }
      // Too many wrong passwords from this connection (for this account, or overall)? Wait first.
      const limits = await signInLimits();
      const pairKey = `login|${req.ip}|${username.trim().toLowerCase().slice(0, 200)}`;
      const taken = takeAttempt([{ key: pairKey, max: limits.max }, { key: `login-ip|${req.ip}`, max: limits.perIp }], limits.windowMs);
      if ("waitMinutes" in taken) return tooMany(res, taken.waitMinutes, "failed sign-in attempts");
      // The whole lookup + verify runs INSIDE the target environment so
      // `storage.getUserByUsername` reads the right database — by default
      // (no `environment` in the request) this is a no-op, since
      // environmentMiddleware already put us in "live".
      const attempt = async () => {
        const user = await storage.getUserByUsername(username.trim().toLowerCase());
        if (!user || !user.active) return { error: "Invalid username or password." as const };
        const ok = await verifyPassword(password, user.passwordHash);
        if (!ok) return { error: "Invalid username or password." as const };
        // Environment access is per-user (canAccessLive/canAccessTest),
        // checked here, at the point of the SAME database the credentials
        // were just verified against, rather than against Live's copy of
        // the user (which "Copy live to test" keeps in sync but may briefly
        // diverge from). Admins always bypass both checks.
        if (wantsTest && !user.isAdmin && !user.canAccessTest) return { error: "You don't have Test environment access. Ask an administrator to grant it." as const, forbidden: true };
        if (!wantsTest && !user.isAdmin && !user.canAccessLive) return { error: "You don't have Live environment access. Ask an administrator to grant it." as const, forbidden: true };
        return { user };
      };
      const result = await (wantsTest ? runWithEnvironment("test", attempt) : attempt()).catch((e) => { taken.undo(); throw e; });
      if (!("error" in result) || result.forbidden) { taken.undo(); clearAttempts(pairKey); } // the password was right
      if ("error" in result) {
        return res.status(result.forbidden ? 403 : 401).json({ error: result.error });
      }
      req.session.userId = result.user.id;
      req.session.environment = wantsTest ? "test" : "live";
      // One sign-in covers both when the same password opens the Live account of the same name, so Test can go to Live in one press.
      req.session.liveUserId = undefined;
      if (wantsTest) {
        const live = await runWithEnvironment("live", () => storage.getUserByUsername(result.user.username));
        if (live?.active && (live.isAdmin || live.canAccessLive) && await verifyPassword(password, live.passwordHash)) req.session.liveUserId = live.id;
      }
      res.json({ ...toSafeUser(result.user), sessionToken: req.sessionID, environment: req.session.environment });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to sign in" }); }
  });

  // Live and Test keep separate accounts. Live decides who may go to Test; coming back uses only the Live account already proved in this
  // sign-in, so nobody can reach Live through an account made in Test. Otherwise the person signs in once (signIn: true).
  app.post("/api/auth/switch", async (req, res) => {
    try {
      const to = req.body?.to;
      if (to !== "live" && to !== "test") return res.status(400).json({ error: "Choose Live or Test." });
      const s = req.session.userId ? req.session : await resolveSessionFromHeaderToken(req);
      if (!s?.userId) return res.status(401).json({ error: "Not signed in" });
      const from = s.environment === "test" ? "test" : "live", liveId = from === "live" ? s.userId : s.liveUserId;
      if (from === to) return res.json({ environment: to, sessionToken: req.sessionID });
      if (!liveId) return res.json({ signIn: true });
      if (to === "test" && !isTestDbConfigured()) return res.status(400).json({ error: "The Test database has not been configured on this server yet." });
      const live = await runWithEnvironment("live", () => storage.getUser(liveId));
      if (!live?.active) return res.status(401).json({ error: "Not signed in" });
      if (to === "live" && !live.isAdmin && !live.canAccessLive) return res.status(403).json({ error: "You don't have Live environment access. Ask an administrator to grant it." });
      let id = live.id;
      if (to === "test") {
        if (!live.isAdmin && !live.canAccessTest) return res.status(403).json({ error: "You don't have Test environment access. Ask an administrator to grant it." });
        const test = await runWithEnvironment("test", () => storage.getUserByUsername(live.username));
        if (!test?.active) return res.status(403).json({ error: `${live.username} has no active account in Test. Add it there, or copy Live to Test.` });
        if (!test.isAdmin && !test.canAccessTest) return res.status(403).json({ error: "Your account in Test doesn't have Test environment access. Ask an administrator to grant it." });
        id = test.id;
      }
      req.session.userId = id;
      req.session.environment = to;
      req.session.liveUserId = live.id;
      // Saved before the answer, because the page reloads at once.
      await new Promise<void>((ok, no) => req.session.save((e) => (e ? no(e) : ok())));
      res.json({ environment: to, sessionToken: req.sessionID });
    } catch (err) { console.error("[auth] switch:", err); res.status(500).json({ error: "Could not switch. Please try again." }); }
  });

  app.post("/api/auth/logout", (req, res) => {
    req.session.destroy(() => res.status(204).end());
  });

  app.get("/api/auth/me", async (req, res) => {
    const userId = req.session.userId ?? (await resolveUserIdFromHeaderToken(req));
    if (!userId) return res.status(401).json({ error: "Not signed in" });
    const user = await storage.getUser(userId);
    if (!user || !user.active) return res.status(401).json({ error: "Not signed in" });
    // getCurrentEnvironment() (not req.session.environment) so the label is
    // correct even for the cookie-less header-token fallback, where the
    // active environment was resolved by environmentMiddleware from the
    // stored session rather than from this request's own req.session.
    res.json({ ...toSafeUser(user), environment: getCurrentEnvironment() });
  });

  // Everyone's own starred menu pages. A star only saves a shortcut, it never opens a page the user has no right to.
  app.put("/api/auth/favorites", async (req, res) => {
    const userId = req.session.userId ?? (await resolveUserIdFromHeaderToken(req));
    const user = userId ? await storage.getUser(userId) : undefined;
    if (!user || !user.active) return res.status(401).json({ error: "Not signed in" });
    const url = req.body?.url, on = req.body?.on;
    if (typeof url !== "string" || !/^\/[a-z0-9/-]{0,80}$/.test(url) || typeof on !== "boolean") return res.status(400).json({ error: "Choose a page from the menu." });
    // Changed in one step, so two quick taps can't undo each other.
    const favorites = await sql.begin(async (tx: any) => {
      const [u] = await tx`SELECT favorites FROM users WHERE id = ${user.id} FOR UPDATE`;
      const rest = favoriteUrls(u.favorites).filter((x) => x !== url), next = on ? [...rest, url] : rest;
      if (next.length > MAX_FAVORITES) return null;
      await tx`UPDATE users SET favorites = ${JSON.stringify(next)} WHERE id = ${user.id}`;
      return next;
    });
    if (!favorites) return res.status(409).json({ error: `You can have up to ${MAX_FAVORITES} favorites. Remove one first.` });
    res.json({ favorites: JSON.stringify(favorites) });
  });

  const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour
  const GENERIC_RESET_RESPONSE = { message: "If that account has an email on file, a password reset link has been sent to it." };

  app.post("/api/auth/forgot-password", async (req, res) => {
    try {
      const { username } = req.body as { username?: string };
      if (typeof username !== "string" || !username.trim()) return res.json(GENERIC_RESET_RESPONSE);
      const uname = username.trim().toLowerCase();
      const limits = await signInLimits();
      const taken = takeAttempt([{ key: `forgot-ip|${req.ip}`, max: limits.max }], limits.windowMs);
      if ("waitMinutes" in taken) return tooMany(res, taken.waitMinutes, "password reset requests");
      // One account can't be flooded with reset emails from many connections; the reply stays the same.
      if ("waitMinutes" in takeAttempt([{ key: `forgot-user|${uname.slice(0, 200)}`, max: limits.max }], limits.windowMs)) return res.json(GENERIC_RESET_RESPONSE);
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(uname);
      const user = await storage.getUserByUsername(uname);
      // Only accounts whose username IS an email address can receive a reset link this way
      // (e.g. the initial administrator account created during setup may not have one).
      if (user && user.active && isEmail) {
        const token = randomBytes(32).toString("hex");
        await storage.createPasswordResetToken({
          userId: user.id,
          token,
          expiresAt: Date.now() + RESET_TOKEN_TTL_MS,
          usedAt: null,
          createdAt: Date.now(),
        });
        const settings = await storage.getSettings();
        const proto = (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() || req.protocol;
        const origin = `${proto}://${req.get("host")}`;
        const resetLink = `${origin}/#/reset-password?token=${token}`;
        const hotelName = settings.hotelName || "The Chekata";
        const html = `
          <p>Hello ${firstName(user.fullName)},</p>
          <p>We received a request to reset the password for your ${hotelName} account.</p>
          <p><a href="${resetLink}" style="display:inline-block;background:#0f172a;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;">Reset your password</a></p>
          <p>Or copy and paste this link into your browser:<br/>${resetLink}</p>
          <p>This link expires in 1 hour. If you didn't request this, you can safely ignore this email.</p>
        `;
        const result = await sendTransactionalEmail({
          settings,
          to: uname,
          toName: user.fullName,
          subject: `Reset your password — ${hotelName}`,
          html,
        });
        if (!result.ok) console.error("Failed to send password reset email:", result.error);
      }
      // Always return the same generic response so we never reveal whether an account exists.
      res.json(GENERIC_RESET_RESPONSE);
    } catch (err: any) {
      console.error("forgot-password error:", err);
      res.json(GENERIC_RESET_RESPONSE);
    }
  });

  app.post("/api/auth/reset-password", async (req, res) => {
    try {
      const { token, password } = req.body as { token?: string; password?: string };
      if (typeof token !== "string" || typeof password !== "string" || !token || !password) return res.status(400).json({ error: "Token and new password are required." });
      const limits = await signInLimits();
      const taken = takeAttempt([{ key: `reset-ip|${req.ip}`, max: limits.perIp }], limits.windowMs);
      if ("waitMinutes" in taken) return tooMany(res, taken.waitMinutes, "password reset attempts");
      if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters." });
      const record = await storage.getPasswordResetToken(token);
      if (!record || record.usedAt || record.expiresAt < Date.now()) {
        return res.status(400).json({ error: "This reset link is invalid or has expired. Request a new one." });
      }
      const passwordHash = await hashPassword(password);
      await storage.updateUser(record.userId, { passwordHash });
      await storage.markPasswordResetTokenUsed(token);
      res.json({ message: "Your password has been updated. You can now sign in." });
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Failed to reset password" });
    }
  });

  // ---------- Public, tokenized PDF links (no login) — embedded in free WhatsApp click-to-send
  // messages, which can only carry text, never a real file attachment. Each token is an
  // unguessable random string; a mismatch or missing document returns a generic 404 so we never
  // reveal whether a given id exists. ----------
  registerQuotationLink(app);
  registerCompanyLink(app);
  registerSiteCalendar(app);
  app.get("/api/public/documents/:id/pdf", async (req, res) => {
    try {
      const token = typeof req.query.token === "string" ? req.query.token : "";
      const doc = await storage.getDocument(Number(req.params.id));
      if (!doc || !doc.publicToken || !token || doc.publicToken !== token) {
        return res.status(404).json({ error: "Not found" });
      }
      const settings = await storage.getSettings();
      const payload = JSON.parse(doc.payloadJson);
      const pdf = await buildDocumentPdf(settings, { docNumber: doc.sourceId, ...payload, stamp: await stampForIssued(doc, payload.stamped) });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${doc.docType}-${doc.sourceId}.pdf"`);
      res.send(pdf);
    } catch {
      res.status(404).json({ error: "Not found" });
    }
  });
  app.get("/api/public/maintenance/:id/pdf", async (req, res) => {
    try {
      const token = typeof req.query.token === "string" ? req.query.token : "";
      const issue = await storage.getMaintenanceIssue(Number(req.params.id));
      if (!issue || !issue.publicToken || !token || issue.publicToken !== token) {
        return res.status(404).json({ error: "Not found" });
      }
      const settings = await storage.getSettings();
      const pdf = await buildMaintenanceReportPdf(settings, issue);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="maintenance-${issue.id}.pdf"`);
      res.send(pdf);
    } catch {
      res.status(404).json({ error: "Not found" });
    }
  });

  registerPublicDailyReportRoute(app);
  registerPublicBookingRoutes(app);
  registerShpmsPublicRoutes(app);
  registerWifiRadiusRoutes(app);
  registerShopPublicRoutes(app);
  registerPublicTableOrderRoutes(app);
  registerPublicCheckinRoutes(app);
  registerPublicMovieRoutes(app);
  registerReviewAlertRoute(app);

  // ---------- Everything below requires a signed-in, active user ----------
  app.use("/api", requireAuth);
  registerAccess(app);
  registerAccessRoles(app);
  registerStoreAccess(app);
  // No payment reference (M-Pesa code, slip, bank ref) may ever be recorded twice.
  app.use("/api", paymentReferenceGuard);
  app.use("/api", fnbStockAfterSave);
  // SHPMS is the master for linked tenants/leases/invoices (server/shpms.ts).
  app.use("/api", shpmsWriteGuard);
  registerOnlineBookingStaffRoutes(app);

  // ---------- Uploads (ID-document photos, lease documents) ----------
  function handleUpload(category: string) {
    return (req: any, res: any) => {
      try {
        const { filename, dataBase64, mimeType } = req.body as { filename?: string; dataBase64?: string; mimeType?: string };
        if (!dataBase64 || !mimeType) return res.status(400).json({ error: "dataBase64 and mimeType are required." });
        const result = saveBase64Upload({ category, filename, dataBase64, mimeType });
        res.status(201).json(result);
      } catch (err) {
        if (err instanceof UploadValidationError) return res.status(400).json({ error: err.message });
        res.status(500).json({ error: (err as any)?.message ?? "Upload failed" });
      }
    };
  }
  app.post("/api/tenants/uploads", requireModule("tenants"), handleUpload("tenants"));
  app.post("/api/accommodation/uploads", requireModule("accommodation"), handleUpload("accommodation"));
  app.post("/api/staff/uploads", requireModule("staff"), handleUpload("staff"));

  // Lets an admin trigger the tenant billing cycle on demand (QA / "I don't want to wait for
  // the hourly tick") instead of only running automatically at boot + hourly (see server/index.ts).
  app.post("/api/tenants/run-billing-cycle", requireModule("tenants"), async (req, res) => {
    try {
      const result = await runTenantBillingCycle(storage, req.session.userId ? String(req.session.userId) : "system");
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Billing cycle failed" });
    }
  });

  // Cross-module utility: lets a WhatsApp button in an edit/detail dialog fetch the CURRENT
  // latest document for a given source record at click time (live form/booking state is not
  // tied to any fresh mutation response). Any signed-in user may call this — it is not gated by
  // a specific module permission since the calling page has already authorized the user.
  app.get("/api/documents/latest/:category/:sourceId", async (req, res) => {
    try {
      const doc = await storage.getLatestDocumentBySource(req.params.category, Number(req.params.sourceId));
      if (!doc || !doc.publicToken) return res.status(404).json({ error: "No document found" });
      res.json({ id: doc.id, publicToken: doc.publicToken, docType: doc.docType });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to look up document" }); }
  });

  // ---------- Users ----------
  // What a person may do is set on User access (server/access-roles.ts), not here.
  type UserBody = { username?: string; password?: string; fullName?: string; isAdmin?: boolean; active?: boolean; canAccessLive?: boolean; canAccessTest?: boolean; staffId?: number | null; storeAccess?: unknown };
  /** Only administrators look after administrators, and nobody signs in as someone who can do more than they can. */
  const accountRefusal = (by: any, target: any | null, b: UserBody): string | null => {
    if (by.isAdmin) return null;
    if (target?.isAdmin || b.isAdmin === true) return "Only an administrator can add or change an administrator.";
    if (!target) return null;
    if ((b.password || b.username) && (target.codes ?? []).some((c: string) => !by.codes?.includes(c))) return "This person holds permissions you don't, so an administrator has to change their email or password.";
    if (target.id === by.id && (b.canAccessLive !== undefined || b.canAccessTest !== undefined || b.storeAccess !== undefined)) return "You can't change your own access. Someone else has to do it.";
    return null;
  };
  const lastAdmin = async (id: number) => !(await storage.listStoredUsers()).some((u) => u.isAdmin && u.active && u.id !== id);
  app.get("/api/users", requireAdmin, async (_req, res) => {
    const list = await storage.listUsers();
    res.json(list.map(toSafeUser));
  });
  app.post("/api/users", requireAdmin, async (req, res) => {
    try {
      const b = req.body as UserBody, { username, password, fullName, isAdmin, active, canAccessLive, canAccessTest, staffId } = b, no = accountRefusal((req as any).user, null, b);
      if (no) return res.status(403).json({ error: no });
      if (!username || !password || !fullName) return res.status(400).json({ error: "Username, password and full name are required." });
      if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters." });
      if (!isAdmin && !STAFF_EMAIL_REGEX.test(username.trim())) {
        return res.status(400).json({ error: "Staff accounts must use a @thechekata.com email address as their username." });
      }
      if (staffId != null && !(await storage.getStaff(Number(staffId)))) {
        return res.status(400).json({ error: "The selected staff record does not exist." });
      }
      const roles = isAdmin ? null : await checkUserRoles(req, null, req.body.roles);
      const user = await storage.createUser({
        username: username.trim().toLowerCase(),
        passwordHash: await hashPassword(password),
        fullName: fullName.trim(),
        isAdmin: isAdmin ? 1 : 0,
        canAccessLive: canAccessLive === false ? 0 : 1,
        canAccessTest: canAccessTest ? 1 : 0,
        storeAccess: await readStoreAccess(req.body.storeAccess === undefined ? [] : req.body.storeAccess), // a new user gets only the stores chosen
        active: active === false ? 0 : 1,
        staffId: staffId != null ? Number(staffId) : null,
        createdAt: Date.now(),
      });
      await logChange(sql, (req as any).user.username, `user:${user.id}`, "-", isAdmin ? "administrator added" : "user added");
      if (roles) await saveUserRoles(req, user.id, roles);
      res.status(201).json(toSafeUser(roles ? (await storage.getUser(user.id)) ?? user : user));
    } catch (err: any) {
      if (/unique/i.test(String(err?.message))) return res.status(400).json({ error: "That username is already taken." });
      res.status(err?.status ?? 500).json({ error: err?.message ?? "Failed to create user" });
    }
  });
  app.patch("/api/users/:id", requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const target = await storage.getUser(id);
      if (!target) return res.status(404).json({ error: "User not found" });
      const b = req.body as UserBody, { username, password, fullName, isAdmin, active, canAccessLive, canAccessTest, staffId } = b, by = (req as any).user, no = accountRefusal(by, target, b);
      if (no) return res.status(403).json({ error: no });
      if (by.id === id && isAdmin === false && target.isAdmin) {
        return res.status(400).json({ error: "You can't remove your own administrator access." });
      }
      if (by.id === id && active === false) {
        return res.status(400).json({ error: "You can't deactivate your own account." });
      }
      if (target.isAdmin && target.active && (isAdmin === false || active === false) && await lastAdmin(id)) return res.status(400).json({ error: "This is the last active administrator." });
      if (active === false && target.active) { const inUse = await approverInUse(id); if (inUse) return res.status(409).json({ error: inUse }); }
      const willBeAdmin = typeof isAdmin === "boolean" ? isAdmin : !!target.isAdmin;
      if (username && !willBeAdmin && !STAFF_EMAIL_REGEX.test(username.trim())) {
        return res.status(400).json({ error: "Staff accounts must use a @thechekata.com email address as their username." });
      }
      const patch: Record<string, any> = {};
      if (username) patch.username = username.trim().toLowerCase();
      if (fullName) patch.fullName = fullName.trim();
      if (typeof isAdmin === "boolean") patch.isAdmin = isAdmin ? 1 : 0;
      if (typeof active === "boolean") patch.active = active ? 1 : 0;
      if (typeof canAccessLive === "boolean") patch.canAccessLive = canAccessLive ? 1 : 0;
      if (req.body.storeAccess !== undefined) patch.storeAccess = await readStoreAccess(req.body.storeAccess);
      if (typeof canAccessTest === "boolean") patch.canAccessTest = canAccessTest ? 1 : 0;
      if (target.isAdmin && isAdmin === false) patch.accessCopiedAt = target.accessCopiedAt ?? Date.now(); // starts with what User access shows, never the old rights
      if (staffId !== undefined) {
        if (staffId != null && !(await storage.getStaff(Number(staffId)))) {
          return res.status(400).json({ error: "The selected staff record does not exist." });
        }
        patch.staffId = staffId != null ? Number(staffId) : null;
      }
      if (password) {
        if (password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters." });
        patch.passwordHash = await hashPassword(password);
      }
      const roles = willBeAdmin ? null : await checkUserRoles(req, id, req.body.roles);
      const updated = await storage.updateUser(id, patch);
      if (!updated) return res.status(404).json({ error: "User not found" });
      if (roles) await saveUserRoles(req, id, roles);
      if (!!target.isAdmin !== !!updated.isAdmin) await logChange(sql, by.username, `user:${id}`, "-", updated.isAdmin ? "made administrator" : "no longer administrator");
      if (!!target.active !== !!updated.active) await logChange(sql, by.username, `user:${id}`, "-", updated.active ? "account switched on" : "account switched off");
      res.json(toSafeUser(roles ? (await storage.getUser(id)) ?? updated : updated));
    } catch (err: any) {
      if (/unique/i.test(String(err?.message))) return res.status(400).json({ error: "That username is already taken." });
      res.status(err?.status ?? 500).json({ error: err?.message ?? "Failed to update user" });
    }
  });
  app.delete("/api/users/:id", requireAdmin, async (req, res) => {
    const id = Number(req.params.id), by = (req as any).user, target = await storage.getUser(id);
    if (by.id === id) return res.status(400).json({ error: "You can't delete your own account while signed in." });
    if (!target) return res.status(404).json({ error: "User not found" });
    if (target.isAdmin && !by.isAdmin) return res.status(403).json({ error: "Only an administrator can delete an administrator." });
    if (target.isAdmin && target.active && await lastAdmin(id)) return res.status(400).json({ error: "This is the last active administrator." });
    const inUse = await approverInUse(id);
    if (inUse) return res.status(409).json({ error: inUse });
    await storage.deleteUser(id);
    await logChange(sql, by.username, target.fullName, "-", "user deleted");
    res.status(204).end();
  });

  // ---------- Taxes (Settings module) ----------
  app.get("/api/taxes", requireModule("settings"), async (_req, res) => {
    res.json(await storage.listTaxes());
  });
  app.post("/api/taxes", requireModule("settings"), async (req, res) => {
    try {
      const data = insertTaxSchema.parse(req.body);
      res.status(201).json(await storage.createTax(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/taxes/:id", requireModule("settings"), async (req, res) => {
    try {
      const data = insertTaxSchema.partial().parse(req.body);
      const updated = await storage.updateTax(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Tax not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/taxes/:id", requireModule("settings"), async (req, res) => {
    await storage.deleteTax(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Rooms ----------
  app.get("/api/rooms", async (_req, res) => {
    res.json(await storage.listRooms());
  });
  app.post("/api/rooms", requireModule("accommodation"), async (req, res) => {
    try {
      const data = insertRoomSchema.parse({ ...req.body, rate: await rateForNewRoom(String(req.body?.type ?? "")) });
      res.status(201).json(await storage.createRoom(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/rooms/:id", requireModule("accommodation"), async (req, res) => {
    try {
      const data = insertRoomSchema.partial().parse(req.body);
      // A room can't skip its clean by having its status changed.
      if (data.status !== undefined) data.status = await roomStatusChange(Number(req.params.id), data.status, (req as any).user?.fullName ?? "staff");
      const send = await holdPrices(req, res, "room", Number(req.params.id), data);
      const updated = Object.keys(data).length ? await storage.updateRoom(Number(req.params.id), data) : await storage.getRoom(Number(req.params.id));
      if (!updated) return res.status(404).json({ error: "Room not found" });
      await send();
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/rooms/:id", requireModule("accommodation"), deleteGuard("room"), async (req, res) => {
    await storage.deleteRoom(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Accommodation Bookings ----------
  // The records of the two exceptions (no payment, no ID) are written only by their own actions, never by a plain save.
  const bookingInput = insertAccommodationBookingSchema.omit({ nightly: true, groupId: true, groupName: true, guestExtras: true, overriddenBy: true, overriddenAt: true, overrideReason: true, idOverriddenBy: true, idOverriddenAt: true, idOverrideReason: true, outOverriddenBy: true, outOverriddenAt: true, outOverrideReason: true });
  const groupOwed = (b: any) => { const d = roomDues(b); return `${[d.group > 0.5 ? `${kesText(d.group)} is still owed by the group ${b.groupName} for this room. Record it under Group bookings` : "", d.guest > 0.5 ? `${kesText(d.guest)} is still owed by the guest. Use Record payment on this booking` : ""].filter(Boolean).join(". ")}, then check out.`; };
  const owedRefusal = (user: any, b: { totalAmount: number; amountPaid?: number | null; creditedAmount?: number | null }) => !owes(b) ? null
    : `${(b as any).groupId ? groupOwed(b as any) : `${kesText(due(b))} is still owed on this booking. Record the payment, then check out.`}${may(user, "ACC013") ? " If the guest will pay later, use Check out with balance and give the reason. It is sent for approval." : ""}`;
  const unpaidRefusal = (user: any, b: { amountPaid: number | null; overriddenBy: string | null }, to: "confirmed" | "checked_in" | "completed", code = "ACC008") =>
    (b.amountPaid ?? 0) > 0 || b.overriddenBy ? null
      : `No payment is recorded on this booking. Record a payment first, then ${{ confirmed: "confirm it", checked_in: "check in", completed: "mark it completed" }[to]}.${may(user, code) ? ` If the ${code === "ACC008" ? "guest" : "client"} will pay later, use Confirm without payment and give the reason. It is sent for approval.` : ""}`;
  // The booking stays as it is. The Approval Matrix says who decides, and approving applies it (server/booking-exceptions.ts).
  const askException = (type: ExceptionType) => async (req: Request, res: Response) => {
    try {
      const reason = String(req.body?.reason ?? "").trim();
      if (reason.length < 3) return res.status(400).json({ error: "Give the reason." });
      if (reason.length > 300) return res.status(400).json({ error: "Keep the reason under 300 characters." });
      const send = await prepareChange(req, await bookingException(type, Number(req.params.id), reason));
      const c = await send();
      res.status(202).json({ number: c.number, status: c.status });
    } catch (err) { handleZodError(res, err); }
  };
  app.get("/api/accommodation-bookings", requireModule("accommodation"), async (_req, res) => {
    res.json(await storage.listAccommodationBookings());
  });
  app.post("/api/accommodation-bookings", requireModule("accommodation"), async (req, res) => {
    try {
      const data: z.infer<typeof bookingInput> & { nightly?: string | null } = bookingInput.parse({ ...req.body, rate: 0, totalAmount: 0 });
      // The rates of the Rates page, night by night, worked out here and never taken from the screen.
      { const q = await quoteStay(data.roomId, data.checkIn, data.checkOut); Object.assign(data, { rate: q.rate, totalAmount: q.total, nightly: JSON.stringify(q.nights) }); }
      if ((data.numberOfGuests ?? 1) > 2) {
        return res.status(400).json({ error: "A booking cannot have more than 2 guests. Please create a separate booking for additional guests." });
      }
      if (data.status === "checked_out") {
        const no = owedRefusal((req as any).user, data as any);
        if (no) return res.status(409).json({ error: no });
      }
      if (data.status !== "cancelled" && data.status !== "checked_out" && data.checkIn <= hotelToday() && data.checkOut > hotelToday()) {
        const notReady = await roomNotReady(data.roomId);
        if (notReady) return res.status(409).json({ error: notReady });
      }
      // Payment-gated confirmation: a booking only starts "confirmed" when a
      // payment has already been recorded (amountPaid > 0). Otherwise it
      // starts "pending_payment" — the exception goes through the
      // dedicated /confirm-override endpoint below. Status is server-computed
      // here so client input can't bypass the gate.
      data.status = (data.amountPaid ?? 0) > 0 ? "confirmed" : "pending_payment";
      const booking = await oneAtATime(async () => {
        const clash = await roomClash(data.roomId, data.checkIn, data.checkOut);
        if (clash) throw new Error(clash);
        return storage.createAccommodationBooking(data);
      });
      const room = await storage.getRoom(booking.roomId);
      const doc = await issueDocument(storage, {
        docType: "invoice",
        category: "accommodation",
        sourceId: booking.id,
        recipientName: booking.guestName,
        recipientEmail: booking.guestEmail,
        issueDate: formatDate(),
        lineItems: stayLines(room?.name ?? "Room", booking),
        totalAmount: booking.totalAmount,
        amountPaid: booking.amountPaid,
        balance: booking.totalAmount - booking.amountPaid,
        paymentMethod: booking.paymentMethod,
        paymentReference: booking.paymentReference,
      });
      res.status(201).json({ ...booking, _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } });
      void notifyModuleUsers("accommodation", { category: "booking", title: `New booking: ${booking.guestName}`, body: `${booking.checkIn} → ${booking.checkOut} · ${kesText(booking.totalAmount)}`, linkPath: "/accommodation" }, (req as any).user?.id);
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/accommodation-bookings/:id", requireModule("accommodation"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const before = await storage.getAccommodationBooking(id);
      if (!before) return res.status(404).json({ error: "Booking not found" });
      if (before.groupId && req.body?.amountPaid !== undefined && Math.abs(Number(req.body.amountPaid) - before.amountPaid) > 0.004) return res.status(409).json({ error: groupRefusal(before) });
      const data: Partial<z.infer<typeof bookingInput>> & { nightly?: string | null } = bookingInput.partial().parse(req.body);
      // A booking keeps its price. Other dates or another room are priced again from the Rates page; nothing typed is used.
      delete data.rate; delete data.totalAmount;
      const stay = { roomId: data.roomId ?? before.roomId, checkIn: data.checkIn ?? before.checkIn, checkOut: data.checkOut ?? before.checkOut };
      if (stay.roomId !== before.roomId || stay.checkIn !== before.checkIn || stay.checkOut !== before.checkOut) {
        const [was, now] = [await storage.getRoom(before.roomId), await storage.getRoom(stay.roomId)], nights = Math.round((Date.parse(stay.checkOut) - Date.parse(stay.checkIn)) / 86400e3);
        if (!before.nightly && was?.type === now?.type) { if (!(nights > 0)) throw new Error("Check-out must be after check-in."); data.totalAmount = nights * before.rate; } // made at one agreed price
        else { const q = await quoteStay(stay.roomId, stay.checkIn, stay.checkOut, before); Object.assign(data, { rate: q.rate, totalAmount: q.total, nightly: JSON.stringify(q.nights) }); }
      }
      if (data.numberOfGuests !== undefined && data.numberOfGuests > 2) {
        return res.status(400).json({ error: "A booking cannot have more than 2 guests. Please create a separate booking for additional guests." });
      }
      // Bar and restaurant orders posted to the room stay on the bill.
      if (data.totalAmount !== undefined && (before.posCharges ?? 0) > 0) {
        data.totalAmount = Math.round((data.totalAmount + (before.posCharges ?? 0)) * 100) / 100;
      }
      // Confirming or checking in needs a payment (this same save counts), or a recorded
      // confirm-without-payment. Nobody can skip that by setting the status directly.
      if ((data.status === "confirmed" || data.status === "checked_in") && data.status !== before.status) {
        const no = (await companyOf("room", before)) || req.body?.restore === true ? null : unpaidRefusal((req as any).user, { ...before, amountPaid: data.amountPaid ?? before.amountPaid }, data.status);
        if (no) return res.status(409).json({ error: no });
      }
      // Before arrival the status is worked out from the money, whatever the screen sent.
      if (["pending_payment", "confirmed"].includes(data.status ?? before.status)) data.status = paidStatus((data.amountPaid ?? before.amountPaid ?? 0) > 0 || !!before.overriddenBy || !!(await companyOf("room", before)));
      // Check in always needs a saved guest ID, whoever is signed in. The only way round it is
      // /checkin-override, which waits for approval and records who asked, who approved and why. Undoing a check-out keeps that record.
      if (data.status === "checked_in" && before.status !== "checked_in" && !before.idOverriddenBy && (await storage.listGuestIdentityDocuments(id)).length === 0) {
        return res.status(409).json({ error: `No guest ID is saved on this booking. Add it under Guest ID documents, then check in.${may((req as any).user, "ACC009") ? " If the guest has no ID, use Check in without ID and give the reason. It is sent for approval." : ""}` });
      }
      // Check-out needs the bill settled, bar and restaurant charges to the room included. A payment in this same save counts.
      if (data.status === "checked_out" && before.status !== "checked_out") {
        const no = await companyRefusal("room", before) ?? ((await companyOf("room", before)) ? null : owedRefusal((req as any).user, { ...before, ...data } as any));
        if (no) return res.status(409).json({ error: no });
      }
      // A room waiting for housekeeping can't take a guest until it is marked Ready (undoing a check-out is fine).
      if (data.status === "checked_in" && before.status !== "checked_in" && before.status !== "checked_out") {
        const notReady = await roomNotReady(data.roomId ?? before.roomId);
        if (notReady) return res.status(409).json({ error: notReady });
      }
      const done = (s?: string | null) => s === "cancelled" || s === "checked_out";
      const next = { roomId: data.roomId ?? before.roomId, checkIn: data.checkIn ?? before.checkIn, checkOut: data.checkOut ?? before.checkOut };
      const moved = next.roomId !== before.roomId || next.checkIn !== before.checkIn || next.checkOut !== before.checkOut || done(before.status);
      let updated = await oneAtATime(async () => {
        const clash = moved && !done(data.status ?? before.status) ? await roomClash(next.roomId, next.checkIn, next.checkOut, id) : null;
        if (clash) throw new Error(clash);
        return storage.updateAccommodationBooking(id, data);
      });
      if (!updated) return res.status(404).json({ error: "Booking not found" });
      const roomStatus = data.status === "checked_out" && before.status !== "checked_out" ? await afterCheckOut(updated) : null;
      // The room follows the guest: occupied from check-in, free again after check-out unless housekeeping has it to clean.
      if (updated.status === "checked_in" && before.status !== "checked_in") await sql`UPDATE rooms SET status = 'occupied' WHERE id = ${updated.roomId}`;
      if (updated.status === "checked_out" && before.status === "checked_in" && !roomStatus) await sql`UPDATE rooms SET status = 'available' WHERE id = ${updated.roomId} AND status = 'occupied'`;
      // Undoing a check-in frees the room.
      if (before.status === "checked_in" && updated.status === "confirmed") await sql`UPDATE rooms SET status = 'available' WHERE id = ${updated.roomId} AND status = 'occupied'`;
      // An online booking cancelled here releases its pending M-Pesa submission too.
      if (data.status === "cancelled" && before.status !== "cancelled" && before.bookingRef) {
        const who = (req as any).user?.fullName ?? "staff";
        await sql`UPDATE online_payments SET status = 'rejected', reviewed_by = ${who}, reviewed_at = ${Date.now()}, review_note = 'Booking cancelled in Accommodation' WHERE target_ref = ${before.bookingRef} AND status = 'pending'`;
      }
      if (updated.status === "cancelled" && before.status !== "cancelled") await recordCancel(req, "accommodation", id);
      else if (before.status === "cancelled" && updated.status !== "cancelled") await undoCancel("accommodation", id);
      let docResult: any = null;
      const paymentDelta = (updated.amountPaid ?? 0) - (before.amountPaid ?? 0);
      if (paymentDelta > 0) {
        const room = await storage.getRoom(updated.roomId);
        const doc = await issueDocument(storage, {
          docType: "receipt",
          category: "accommodation",
          sourceId: updated.id,
          recipientName: updated.guestName,
          recipientEmail: updated.guestEmail,
          issueDate: formatDate(),
          lineItems: [{ label: `${room?.name ?? "Room"} \u2014 payment received`, amount: paymentDelta }],
          totalAmount: updated.totalAmount,
          amountPaid: updated.amountPaid,
          balance: updated.totalAmount - updated.amountPaid,
          paymentAmount: paymentDelta,
          paymentMethod: updated.paymentMethod,
          paymentReference: updated.paymentReference,
        });
        docResult = { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken };
      }
      res.json({ ...updated, _document: docResult, _roomStatus: roomStatus });
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/accommodation-bookings/:id", requireModule("accommodation"), deleteGuard("room booking"), async (req, res) => {
    const gone = await storage.getAccommodationBooking(Number(req.params.id));
    await storage.deleteAccommodationBooking(Number(req.params.id));
    if (gone?.bookingRef) {
      const who = (req as any).user?.fullName ?? "staff";
      await sql`UPDATE online_payments SET status = 'rejected', reviewed_by = ${who}, reviewed_at = ${Date.now()}, review_note = 'Booking deleted in Accommodation' WHERE target_ref = ${gone.bookingRef} AND status = 'pending'`;
    }
    res.status(204).end();
  });
  // Exceptions: no payment yet, or no guest ID. Both need their own permission to ask, and wait for approval.
  app.post("/api/accommodation-bookings/:id/confirm-override", requireModule("accommodation"), askException("room_without_payment"));
  app.post("/api/accommodation-bookings/:id/checkin-override", requireModule("accommodation"), askException("checkin_without_id"));
  app.post("/api/accommodation-bookings/:id/checkout-override", requireModule("accommodation"), askException("checkout_with_balance"));
  app.post("/api/accommodation-bookings/:id/credit-note", requireModule("accommodation"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const booking = await storage.getAccommodationBooking(id);
      if (!booking) return res.status(404).json({ error: "Booking not found" });
      const { amount, reason } = z.object({ amount: z.number(), reason: z.string().optional() }).parse(req.body);
      const room = await storage.getRoom(booking.roomId);
      const settle = { category: "accommodation", sourceId: id, due: booking.amountPaid - (booking.totalAmount - (booking.creditedAmount ?? 0) - amount), name: booking.guestName, phone: booking.guestPhone, email: booking.guestEmail, what: `room booking ${id}`, link: "/accommodation", module: "accommodation" as const };
      const result = await creditAndSettle(req, settle, () => issueCreditNote(storage, {
        category: "accommodation",
        sourceId: booking.id,
        requestedAmount: amount,
        reason,
        recipientName: booking.guestName,
        recipientEmail: booking.guestEmail,
        currentCreditedAmount: booking.creditedAmount ?? 0,
        totalAmount: booking.totalAmount,
        amountPaid: booking.amountPaid,
        lineItemLabel: `${room?.name ?? "Room"} \u2014 credit note`,
      }), (d) => sql`UPDATE accommodation_bookings SET amount_paid = GREATEST(0, amount_paid - ${d}) WHERE id = ${id}`);
      if (!result.ok) return res.status(400).json({ error: result.error });
      await storage.updateAccommodationBooking(id, { creditedAmount: result.newCreditedAmount });
      const doc = result.document;
      res.status(201).json({ status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken, settled: (result as any).settled ?? null });
    } catch (err) { handleZodError(res, err); }
  });

  // ---------- Facilities ----------
  app.get("/api/facilities", requireModule("facilities"), async (_req, res) => {
    res.json(await storage.listFacilities());
  });
  app.post("/api/facilities", requireModule("facilities"), async (req, res) => {
    try {
      const data = insertFacilitySchema.parse({ ...req.body, rate: 0, rateType: "hourly" }); // its rate is set on the Rates page
      res.status(201).json(await storage.createFacility(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/facilities/:id", requireModule("facilities"), async (req, res) => {
    try {
      const data = insertFacilitySchema.partial().parse(req.body);
      const send = await holdPrices(req, res, "facility", Number(req.params.id), data);
      const updated = Object.keys(data).length ? await storage.updateFacility(Number(req.params.id), data) : await storage.getFacility(Number(req.params.id));
      if (!updated) return res.status(404).json({ error: "Facility not found" });
      await send();
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/facilities/:id", requireModule("facilities"), deleteGuard("facility"), async (req, res) => {
    await storage.deleteFacility(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Facility Bookings ----------
  // As for rooms: the record of a confirm without payment is written only by that action.
  const eventInput = insertFacilityBookingSchema.omit({ groupId: true, groupName: true, overriddenBy: true, overriddenAt: true, overrideReason: true });
  app.get("/api/facility-bookings", requireModule("facilities"), async (_req, res) => {
    res.json(await storage.listFacilityBookings());
  });
  app.post("/api/facility-bookings", requireModule("facilities"), async (req, res) => {
    try {
      const data = eventInput.parse({ ...req.body, rate: 0, totalAmount: 0 }), hall = await storage.getFacility(data.facilityId);
      if (!hall) return res.status(400).json({ error: "Choose the hall." });
      if (!(hall.rate > 0)) throw noRate(hall.name);
      data.rate = hall.rate; data.totalAmount = hallTotal(hall, hall.rate, data.startTime, data.endTime);
      data.status = eventStatus((data.amountPaid ?? 0) > 0, data.eventDate);
      const booking = await oneAtATime(async () => {
        const clash = await facilityClash(data);
        if (clash) throw new Error(clash);
        return storage.createFacilityBooking(data);
      });
      const facility = await storage.getFacility(booking.facilityId);
      const doc = await issueDocument(storage, {
        docType: "invoice",
        category: "facility",
        sourceId: booking.id,
        recipientName: booking.clientName,
        recipientEmail: booking.clientEmail,
        issueDate: formatDate(),
        lineItems: [{
          label: `${facility?.name ?? "Facility"} booking`,
          detail: `${booking.eventDate}${booking.startTime ? ` ${booking.startTime}-${booking.endTime ?? ""}` : ""}`,
          amount: booking.totalAmount,
        }],
        totalAmount: booking.totalAmount,
        amountPaid: booking.amountPaid,
        balance: booking.totalAmount - booking.amountPaid,
        paymentMethod: booking.paymentMethod,
        paymentReference: booking.paymentReference,
      });
      res.status(201).json({ ...booking, _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } });
      void notifyModuleUsers("facilities", { category: "booking", title: `New event booking: ${booking.clientName}`, body: `${booking.eventDate}${booking.startTime ? " " + booking.startTime : ""} · ${kesText(booking.totalAmount)}`, linkPath: "/facilities" }, (req as any).user?.id);
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/facility-bookings/:id", requireModule("facilities"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const before = await storage.getFacilityBooking(id);
      if (!before) return res.status(404).json({ error: "Booking not found" });
      if (before.groupId && req.body?.amountPaid !== undefined && Math.abs(Number(req.body.amountPaid) - before.amountPaid) > 0.004) return res.status(409).json({ error: groupRefusal(before) });
      const data = eventInput.partial().parse(req.body);
      // The event keeps its rate. Another hall takes that hall's rate; other times change the hours charged.
      delete data.rate; delete data.totalAmount;
      const at = { facilityId: data.facilityId ?? before.facilityId, startTime: data.startTime === undefined ? before.startTime : data.startTime, endTime: data.endTime === undefined ? before.endTime : data.endTime };
      if (at.facilityId !== before.facilityId || (at.startTime || null) !== (before.startTime || null) || (at.endTime || null) !== (before.endTime || null)) {
        const hall = await storage.getFacility(at.facilityId); if (!hall) return res.status(400).json({ error: "Choose the hall." });
        const rate = at.facilityId === before.facilityId ? before.rate : hall.rate; if (!(rate > 0)) throw noRate(hall.name);
        Object.assign(data, { rate, totalAmount: hallTotal(hall, rate, at.startTime, at.endTime) });
      }
      // Same rule as rooms: confirming or completing needs a payment or a recorded reason.
      if ((data.status === "confirmed" || data.status === "completed") && data.status !== before.status) {
        const no = (await companyOf("hall", before)) || req.body?.restore === true ? null : unpaidRefusal((req as any).user, { ...before, amountPaid: data.amountPaid ?? before.amountPaid }, data.status, "EVT006");
        if (no) return res.status(409).json({ error: no });
      }
      // Money confirms an event and its date completes it, whatever the screen sent.
      if ((data.status ?? before.status) !== "cancelled") data.status = eventStatus((data.amountPaid ?? before.amountPaid ?? 0) > 0 || !!before.overriddenBy || !!(await companyOf("hall", before)), data.eventDate ?? before.eventDate);
      const next = { facilityId: data.facilityId ?? before.facilityId, eventDate: data.eventDate ?? before.eventDate,
        startTime: data.startTime === undefined ? before.startTime : data.startTime, endTime: data.endTime === undefined ? before.endTime : data.endTime };
      const moved = next.facilityId !== before.facilityId || next.eventDate !== before.eventDate || (next.startTime || null) !== (before.startTime || null) || (next.endTime || null) !== (before.endTime || null) || before.status === "cancelled";
      let updated = await oneAtATime(async () => {
        const clash = moved && (data.status ?? before.status) !== "cancelled" ? await facilityClash(next, id) : null;
        if (clash) throw new Error(clash);
        return storage.updateFacilityBooking(id, data);
      });
      if (!updated) return res.status(404).json({ error: "Booking not found" });
      if (moved || (updated.status === "cancelled" && before.status !== "cancelled")) void eventMoved(id, (req as any).user?.fullName ?? "Staff");
      if (updated.status === "cancelled" && before.status !== "cancelled") await recordCancel(req, "facility", id);
      else if (before.status === "cancelled" && updated.status !== "cancelled") await undoCancel("facility", id);
      let docResult: any = null;
      const paymentDelta = (updated.amountPaid ?? 0) - (before.amountPaid ?? 0);
      if (paymentDelta > 0) {
        const facility = await storage.getFacility(updated.facilityId);
        const doc = await issueDocument(storage, {
          docType: "receipt",
          category: "facility",
          sourceId: updated.id,
          recipientName: updated.clientName,
          recipientEmail: updated.clientEmail,
          issueDate: formatDate(),
          lineItems: [{ label: `${facility?.name ?? "Facility"} \u2014 payment received`, amount: paymentDelta }],
          totalAmount: updated.totalAmount,
          amountPaid: updated.amountPaid,
          balance: updated.totalAmount - updated.amountPaid,
          paymentAmount: paymentDelta,
          paymentMethod: updated.paymentMethod,
          paymentReference: updated.paymentReference,
        });
        docResult = { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken };
      }
      res.json({ ...updated, _document: docResult });
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/facility-bookings/:id", requireModule("facilities"), deleteGuard("facility booking"), async (req, res) => {
    await storage.deleteFacilityBooking(Number(req.params.id));
    res.status(204).end();
  });
  app.post("/api/facility-bookings/:id/confirm-override", requireModule("facilities"), askException("event_without_payment"));
  app.post("/api/facility-bookings/:id/credit-note", requireModule("facilities"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const booking = await storage.getFacilityBooking(id);
      if (!booking) return res.status(404).json({ error: "Booking not found" });
      const { amount, reason } = z.object({ amount: z.number(), reason: z.string().optional() }).parse(req.body);
      const facility = await storage.getFacility(booking.facilityId);
      const settle = { category: "facility", sourceId: id, due: booking.amountPaid - (booking.totalAmount - (booking.creditedAmount ?? 0) - amount), name: booking.clientName, phone: booking.clientPhone, email: booking.clientEmail, what: `event booking ${id}`, link: "/facilities", module: "facilities" as const };
      const result = await creditAndSettle(req, settle, () => issueCreditNote(storage, {
        category: "facility",
        sourceId: booking.id,
        requestedAmount: amount,
        reason,
        recipientName: booking.clientName,
        recipientEmail: booking.clientEmail,
        currentCreditedAmount: booking.creditedAmount ?? 0,
        totalAmount: booking.totalAmount,
        amountPaid: booking.amountPaid,
        lineItemLabel: `${facility?.name ?? "Facility"} \u2014 credit note`,
      }), (d) => sql`UPDATE facility_bookings SET amount_paid = GREATEST(0, amount_paid - ${d}) WHERE id = ${id}`);
      if (!result.ok) return res.status(400).json({ error: result.error });
      await storage.updateFacilityBooking(id, { creditedAmount: result.newCreditedAmount });
      const doc = result.document;
      res.status(201).json({ status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken, settled: (result as any).settled ?? null });
    } catch (err) { handleZodError(res, err); }
  });

  // ---------- Movie Room: Shows ----------
  app.get("/api/movie-shows", requireModule("movie-room"), async (_req, res) => {
    res.json(await storage.listMovieShows());
  });
  app.post("/api/movie-shows", requireModule("movie-room"), async (req, res) => {
    try {
      const data = insertMovieShowSchema.parse({ ...req.body, status: "scheduled", ticketPrice: (await storage.getSettings()).movieTicketPrice, createdAt: Date.now() });
      if (!(data.ticketPrice > 0)) throw noRate("movie tickets");
      if (showOver({ ...data, endTime: data.endTime ?? null })) data.status = "completed";
      res.status(201).json(await storage.createMovieShow(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/movie-shows/:id", requireModule("movie-room"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const before = await storage.getMovieShow(id);
      if (!before) return res.status(404).json({ error: "Show not found" });
      const currentUser = (req as any).user;
      if (before.status === "completed" && !currentUser.isAdmin) {
        return res.status(403).json({ error: "Only an administrator can edit a completed show." });
      }
      const data = insertMovieShowSchema.partial().parse(req.body);
      // A show is completed once its time has passed; only cancelling and bringing back are chosen.
      if ((data.status ?? before.status) !== "cancelled") data.status = showOver({ ...before, ...data }) ? "completed" : "scheduled";
      const send = await holdPrices(req, res, "movie", id, data);
      const updated = Object.keys(data).length ? await storage.updateMovieShow(id, data) : before;
      if (!updated) return res.status(404).json({ error: "Show not found" });
      await send();
      res.json({ ...updated, told: await showChanged(before, updated) });
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/movie-shows/:id", requireModule("movie-room"), async (req, res) => {
    const showId = Number(req.params.id);
    const linkedSeats = (await storage.listMovieSeatBookings()).filter((b) => b.showId === showId && b.status !== "cancelled");
    if (linkedSeats.length > 0) {
      return res.status(400).json({ error: "This show has active seat bookings. Cancel those bookings first." });
    }
    await storage.deleteMovieShow(showId);
    res.status(204).end();
  });

  // ---------- Movie Room: Seat bookings ----------
  app.get("/api/movie-seat-bookings", requireModule("movie-room"), async (_req, res) => {
    res.json(await storage.listMovieSeatBookings());
  });

  // Books one or more seats across one or two consecutive shows in a single
  // transaction/receipt ("booking_ref" groups the rows). Body:
  // { guestName, guestPhone?, guestEmail?, amountPaid, notes?,
  //   legs: [{ showId, seats: [{ row: "B", number: 4 }, ...] }, ...] }
  app.post("/api/movie-seat-bookings", requireModule("movie-room"), async (req, res) => {
    try {
      const body = req.body as {
        guestName?: string; guestPhone?: string; guestEmail?: string;
        amountPaid?: number; notes?: string; paymentMethod?: string; paymentReference?: string;
        legs?: { showId: number; seats: { row: string; number: number; kind?: string | null }[] }[];
      };
      const guestName = (body.guestName ?? "").trim();
      if (!guestName) return res.status(400).json({ error: "Guest name is required." });
      const legs = Array.isArray(body.legs) ? body.legs : [];
      if (legs.length === 0) return res.status(400).json({ error: "Select at least one seat." });
      if (legs.length > 2) return res.status(400).json({ error: "You can book at most two shows in one transaction." });

      // Validate legs, shows, and seat coordinates up front.
      const shows: Record<number, Awaited<ReturnType<typeof storage.getMovieShow>>> = {}, sales: Record<number, Awaited<ReturnType<typeof seatSale>>> = {};
      if (new Set(legs.map((l) => l.showId)).size !== legs.length) return res.status(400).json({ error: "Choose two different shows." });
      for (const leg of legs) {
        const show = await storage.getMovieShow(leg.showId);
        if (!show) return res.status(400).json({ error: `Show #${leg.showId} was not found.` });
        if (show.status === "cancelled") return res.status(400).json({ error: `"${show.name}" has been cancelled.` });
        shows[leg.showId] = show;
        if (!Array.isArray(leg.seats) || leg.seats.length === 0) {
          return res.status(400).json({ error: `Select at least one seat for "${show.name}".` });
        }
        sales[leg.showId] = await seatSale(show, leg.seats);
      }

      // Reception sells a seat for exactly what is due. Guests who pay online go through the public booking page.
      const due = legs.reduce((sum, l) => sum + sales[l.showId].reduce((x, y) => x + y.price, 0), 0);
      if (due > 0 && !["cash", "mpesa", "card", "bank_transfer"].includes(body.paymentMethod ?? "")) return res.status(400).json({ error: "Choose how the guest paid." });
      if (due > 0 && body.paymentMethod !== "cash" && !String(body.paymentReference ?? "").trim()) return res.status(400).json({ error: "Enter the payment reference." });

      // Check for seat conflicts against existing active bookings.
      const existing = await storage.listMovieSeatBookings();
      for (const leg of legs) {
        for (const seat of leg.seats) {
          const conflict = existing.find(
            (b) => b.showId === leg.showId && b.status !== "cancelled" && b.seatRow === seat.row && b.seatNumber === seat.number,
          );
          if (conflict) {
            return res.status(409).json({ error: `Seat ${seat.row}${seat.number} is already booked for "${shows[leg.showId]!.name}".` });
          }
        }
      }

      const bookingRef = `MOV-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const createdAt = Date.now();
      const created: Awaited<ReturnType<typeof storage.createMovieSeatBooking>>[] = [];
      const lineItems: { label: string; detail?: string; amount: number }[] = [];
      const smsLegLines: string[] = [];

      try { for (const leg of legs) {
        const show = shows[leg.showId]!;
        const seatCodes = leg.seats.map((s) => `${s.row}${s.number}`).sort();
        smsLegLines.push(`${show.name} \u2014 ${show.showDate} ${show.startTime}${show.endTime ? `-${show.endTime}` : ""} \u2014 Seat(s): ${seatCodes.join(", ")}`);
        for (const seat of sales[leg.showId]) {
          const pay = seat.price;
          const row = await storage.createMovieSeatBooking({
            showId: leg.showId,
            seatRow: seat.row,
            seatNumber: seat.number,
            guestName,
            guestPhone: body.guestPhone || null,
            guestEmail: body.guestEmail || null,
            ticketPrice: seat.price, ticketType: seat.kind,
            amountPaid: pay,
            paymentMethod: body.paymentMethod || null,
            paymentReference: body.paymentReference || null,
            status: "booked",
            bookingRef,
            notes: body.notes || null,
            createdAt,
          });
          created.push(row);
          lineItems.push({
            label: `${show.name} \u2014 Seat ${seat.row}${seat.number}${seat.kind ? ` (${seat.kind})` : ""}`,
            detail: `${show.showDate} ${show.startTime}${show.endTime ? `-${show.endTime}` : ""}`,
            amount: seat.price,
          });
        }
      } } catch (err) { for (const c of created) await storage.deleteMovieSeatBooking(c.id).catch(() => {}); throw err; } // a seat went to someone else: none of them is kept

      const totalAmount = created.reduce((sum, r) => sum + r.ticketPrice, 0);
      const amountPaid = created.reduce((sum, r) => sum + r.amountPaid, 0);
      const doc = await issueDocument(storage, {
        docType: "invoice",
        category: "movie",
        sourceId: created[0]!.id,
        recipientName: guestName,
        recipientEmail: body.guestEmail || null,
        issueDate: formatDate(),
        lineItems,
        totalAmount,
        amountPaid,
        balance: totalAmount - amountPaid,
        paymentMethod: body.paymentMethod || null,
        paymentReference: body.paymentReference || null,
      });

      let smsResult: { status: "sent" | "skipped"; errorMessage?: string } | null = null;
      if (amountPaid > 0 && body.guestPhone) {
        const paymentDetailLine = (body.paymentMethod || body.paymentReference)
          ? `\nPayment: ${[body.paymentMethod, body.paymentReference].filter(Boolean).join(" / ")}`
          : "";
        const message = `Hi ${firstName(guestName)}, your Movie Room booking at The Chekata is confirmed:\n${smsLegLines.join("\n")}\nTotal paid: KES ${amountPaid.toLocaleString()}.${paymentDetailLine}${amountPaid + 0.5 >= totalAmount ? `\nTicket: ${await ticketLink(bookingRef)}` : ""}\nEnjoy the show!`;
        const sms = await sendSms({ source: "Movie booking", settings: await storage.getSettings(), to: body.guestPhone, message });
        smsResult = sms.ok ? { status: "sent" } : { status: "skipped", errorMessage: sms.error };
      }

      res.status(201).json({ bookingRef, bookings: created, ticketUrl: await ticketLink(bookingRef), _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken }, _sms: smsResult });
    } catch (err) { handleZodError(res, err); }
  });

  app.patch("/api/movie-seat-bookings/:id", requireModule("movie-room"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const before = await storage.getMovieSeatBooking(id);
      if (!before) return res.status(404).json({ error: "Booking not found" });
      const data = insertMovieSeatBookingSchema.partial().parse(req.body);
      if ((data.status ?? before.status) !== "cancelled" && (data.seatRow || typeof data.seatNumber === "number" || data.showId !== undefined || before.status === "cancelled")) {
        const newRow = data.seatRow ?? before.seatRow;
        const newNumber = data.seatNumber ?? before.seatNumber;
        const showId = data.showId ?? before.showId;
        const conflict = (await storage.listMovieSeatBookings()).find(
          (b) => b.id !== id && b.showId === showId && b.status !== "cancelled" && b.seatRow === newRow && b.seatNumber === newNumber,
        );
        if (conflict) return res.status(409).json({ error: `Seat ${newRow}${newNumber} is already booked for that show.` });
      }
      const updated = await storage.updateMovieSeatBooking(id, data);
      if (!updated) return res.status(404).json({ error: "Booking not found" });
      let docResult: any = null;
      const paymentDelta = (updated.amountPaid ?? 0) - (before.amountPaid ?? 0);
      if (paymentDelta > 0) {
        const show = await storage.getMovieShow(updated.showId);
        const doc = await issueDocument(storage, {
          docType: "receipt",
          category: "movie",
          sourceId: updated.id,
          recipientName: updated.guestName,
          recipientEmail: updated.guestEmail,
          issueDate: formatDate(),
          lineItems: [{
            label: `${show?.name ?? "Movie Room"} \u2014 Seat ${updated.seatRow}${updated.seatNumber} \u2014 payment received`,
            detail: show ? `${show.showDate} ${show.startTime}${show.endTime ? `-${show.endTime}` : ""}` : undefined,
            amount: paymentDelta,
          }],
          totalAmount: updated.ticketPrice,
          amountPaid: updated.amountPaid,
          balance: updated.ticketPrice - updated.amountPaid,
          paymentAmount: paymentDelta,
          paymentMethod: updated.paymentMethod,
          paymentReference: updated.paymentReference,
        });
        docResult = { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken };
        if (updated.guestPhone) {
          const balance = updated.ticketPrice - updated.amountPaid;
          const paymentDetailLine = (updated.paymentMethod || updated.paymentReference)
            ? ` Payment: ${[updated.paymentMethod, updated.paymentReference].filter(Boolean).join(" / ")}.`
            : "";
          const message = `Hi ${firstName(updated.guestName)}, payment received for your Movie Room booking at The Chekata: ${show?.name ?? "Movie Room"} \u2014 Seat ${updated.seatRow}${updated.seatNumber}. Paid KES ${paymentDelta.toLocaleString()}${balance > 0 ? `, balance KES ${balance.toLocaleString()}` : ""}.${paymentDetailLine} Enjoy the show!`;
          await sendSms({ source: "Movie payment", settings: await storage.getSettings(), to: updated.guestPhone, message });
        }
      }
      res.json({ ...updated, _document: docResult });
    } catch (err) { handleZodError(res, err); }
  });


  // ---- "Record payment" buttons (accommodation, conference/facility, movie seats) ----
  // Validates a staff-received payment: positive amount, not above the balance, a known method,
  // an M-Pesa code for M-Pesa, the code not used anywhere else, and no guest M-Pesa submission
  // still waiting in Online bookings & payments for this booking (that one is verified there).
  async function checkRecordPayment(body: any, due: number, opts: { targetRef?: string | null; movieBookingRef?: string } = {}) {
    const amount = Math.round(Number(body?.amount) * 100) / 100;
    const method = String(body?.paymentMethod ?? "").trim();
    const reference = String(body?.paymentReference ?? "").trim().toUpperCase() || null;
    if (!(due > 0.004)) return { error: "This booking is already fully paid.", status: 409 } as const;
    if (!(amount > 0)) return { error: "Enter the amount received.", status: 400 } as const;
    const over = amount > due + 0.5 ? Math.round((amount - due) * 100) / 100 : 0;
    if (over && body?.keepExcess !== true) return { error: `That is more than the balance of KES ${Math.round(due).toLocaleString("en-KE")}. Tick "Keep the extra as a deposit" if the guest really paid it.`, status: 400 } as const;
    if (!["cash", "mpesa", "card", "bank_transfer"].includes(method)) return { error: "Choose how the guest paid.", status: 400 } as const;
    if (method === "mpesa" && !reference) return { error: "Enter the M-Pesa code.", status: 400 } as const;
    if (opts.targetRef) {
      const pend = await sql`SELECT mpesa_code FROM online_payments WHERE target_ref = ${opts.targetRef} AND status = 'pending' LIMIT 1` as any[];
      if (pend[0]) return { error: `The guest already submitted M-Pesa ${pend[0].mpesa_code} for this booking. Confirm or reject it in Online bookings & payments first.`, status: 409 } as const;
    }
    let lock: string | null = null;
    if (reference) {
      const key = normalizeRef(reference);
      if (isRealRef(key)) {
        if (inFlight.has(key)) return { error: duplicateRefMessage(reference, "another payment being saved right now"), status: 409 } as const;
        const used = await findReferenceUse(reference, opts.movieBookingRef ? { movieBookingRef: opts.movieBookingRef } : {});
        if (used) return { error: duplicateRefMessage(reference, used), status: 409 } as const;
        lock = key; inFlight.add(key);
      }
    }
    return { amount: over ? Math.round(due * 100) / 100 : amount, excess: over, method, reference, lock } as const;
  }
  const actingName = (req: any): string => req.user?.fullName ?? req.user?.username ?? "staff";
  const paidSms = (name: string, what: string, amount: number, reference: string | null, balance: number) =>
    `Hi ${firstName(name)}, payment received for your ${what} at The Chekata: KES ${amount.toLocaleString("en-KE")}${reference ? ` (${reference})` : ""}. ${balance > 0.5 ? `Balance: KES ${Math.round(balance).toLocaleString("en-KE")}.` : "Paid in full."} Thank you!`;

  app.post("/api/accommodation-bookings/:id/record-payment", requireModule("accommodation"), async (req, res) => {
    let lock: string | null = null;
    try {
      const b = await storage.getAccommodationBooking(Number(req.params.id));
      if (!b) return res.status(404).json({ error: "Booking not found" });
      if (b.status === "cancelled") return res.status(409).json({ error: "This booking is cancelled." });
      // A room of a group: the group pays for the room, and the guest pays here only for what was charged to it.
      const own = !!b.groupId && !!b.guestExtras;
      if (b.groupId && !(own && (b.posCharges ?? 0) > 0)) return res.status(409).json({ error: groupRefusal(b) });
      const due = own ? roomDues(b).guest : b.totalAmount - b.amountPaid - (b.creditedAmount ?? 0);
      const c = await checkRecordPayment(req.body, due, { targetRef: b.bookingRef });
      if ("error" in c) return res.status(c.status ?? 400).json({ error: c.error });
      lock = c.lock;
      // A payment confirms a booking that was waiting for one (same rule as the edit form).
      const updated = await storage.updateAccommodationBooking(b.id, {
        amountPaid: b.amountPaid + c.amount, ...(own ? { guestPaid: b.guestPaid + c.amount } : {}), paymentMethod: c.method, paymentReference: c.reference ?? b.paymentReference,
        ...(b.status === "pending_payment" && !own ? { status: "confirmed" } : {}),
      });
      if (!updated) return res.status(404).json({ error: "Booking not found" });
      const room = await storage.getRoom(updated.roomId);
      const balance = own ? roomDues(updated).guest : updated.totalAmount - updated.amountPaid - (updated.creditedAmount ?? 0);
      const doc = await issueDocument(storage, {
        docType: "receipt", category: "accommodation", sourceId: updated.id,
        recipientName: updated.guestName, recipientEmail: updated.guestEmail, issueDate: formatDate(),
        lineItems: [{ label: own ? `${room?.name ?? "Room"}, items charged to the room` : `${room?.name ?? "Room"} \u2014 payment received`, amount: c.amount }],
        ...(own ? { totalAmount: updated.posCharges ?? 0, amountPaid: updated.guestPaid, balance, covers: "extras" as const, bookingPaid: updated.amountPaid } : { totalAmount: updated.totalAmount, amountPaid: updated.amountPaid, balance: updated.totalAmount - updated.amountPaid }),
        paymentAmount: c.amount, paymentMethod: c.method, paymentReference: c.reference,
      });
      if (c.excess) await holdDeposit({ guestName: updated.guestName, phone: updated.guestPhone, email: updated.guestEmail, source: "overpaid", sourceRef: updated.bookingRef ?? `Room booking ${updated.id}`, about: `${room?.name ?? "room"} booking`, amount: c.excess, method: c.method, reference: c.reference, by: actingName(req) });
      if (updated.guestPhone) void sendSms({ source: "Room payment", settings: await storage.getSettings(), to: updated.guestPhone, message: paidSms(updated.guestName, "room booking", c.amount, c.reference, balance) }).catch(() => {});
      res.json({ ok: true, amount: c.amount, balance, status: updated.status, _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } });
    } catch (err) { handleZodError(res, err); }
    finally { if (lock) inFlight.delete(lock); }
  });

  app.post("/api/facility-bookings/:id/record-payment", requireModule("facilities"), async (req, res) => {
    let lock: string | null = null;
    try {
      const b = await storage.getFacilityBooking(Number(req.params.id));
      if (!b) return res.status(404).json({ error: "Booking not found" });
      if (b.status === "cancelled") return res.status(409).json({ error: "This booking is cancelled." });
      if (b.groupId) return res.status(409).json({ error: groupRefusal(b) });
      const due = b.totalAmount - b.amountPaid - (b.creditedAmount ?? 0);
      const c = await checkRecordPayment(req.body, due);
      if ("error" in c) return res.status(c.status ?? 400).json({ error: c.error });
      lock = c.lock;
      const updated = await storage.updateFacilityBooking(b.id, {
        amountPaid: b.amountPaid + c.amount, paymentMethod: c.method, paymentReference: c.reference ?? b.paymentReference,
        ...(b.status === "pending_payment" ? { status: "confirmed" } : {}),
      });
      if (!updated) return res.status(404).json({ error: "Booking not found" });
      const facility = await storage.getFacility(updated.facilityId);
      const balance = updated.totalAmount - updated.amountPaid - (updated.creditedAmount ?? 0);
      const doc = await issueDocument(storage, {
        docType: "receipt", category: "facility", sourceId: updated.id,
        recipientName: updated.clientName, recipientEmail: updated.clientEmail, issueDate: formatDate(),
        lineItems: [{ label: `${facility?.name ?? "Facility"} \u2014 payment received`, amount: c.amount }],
        totalAmount: updated.totalAmount, amountPaid: updated.amountPaid, balance: updated.totalAmount - updated.amountPaid,
        paymentAmount: c.amount, paymentMethod: c.method, paymentReference: c.reference,
      });
      if (c.excess) await holdDeposit({ guestName: updated.clientName, phone: updated.clientPhone, email: updated.clientEmail, source: "overpaid", sourceRef: `Event ${updated.id}`, about: `${facility?.name ?? "facility"} booking`, amount: c.excess, method: c.method, reference: c.reference, by: actingName(req) });
      if (updated.clientPhone) void sendSms({ source: "Facility payment", settings: await storage.getSettings(), to: updated.clientPhone, message: paidSms(updated.clientName, `${facility?.name ?? "booking"} booking`, c.amount, c.reference, balance) }).catch(() => {});
      res.json({ ok: true, amount: c.amount, balance, status: updated.status, _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } });
    } catch (err) { handleZodError(res, err); }
    finally { if (lock) inFlight.delete(lock); }
  });

  // "Record payment" button: receive money against a seat booking (all seats bought together
  // share one bookingRef and get ONE receipt). Never changes the booking status.
  app.post("/api/movie-seat-bookings/:id/record-payment", requireModule("movie-room"), async (req, res) => {
    let lock: string | null = null;
    try {
      const b = await storage.getMovieSeatBooking(Number(req.params.id));
      if (!b) return res.status(404).json({ error: "Booking not found" });
      // Optional seatIds narrows the payment to some seats of the purchase (e.g. one of two shows).
      const only = Array.isArray(req.body?.seatIds) ? new Set((req.body.seatIds as unknown[]).map(Number)) : null;
      const group = (await storage.listMovieSeatBookings()).filter((x) => x.bookingRef === b.bookingRef && x.status !== "cancelled" && (!only || only.has(x.id))).sort((x, y) => x.id - y.id);
      const due = group.reduce((t, x) => t + Math.max(0, x.ticketPrice - x.amountPaid), 0);
      const c = await checkRecordPayment(req.body, due, { targetRef: b.bookingRef, movieBookingRef: b.bookingRef });
      if ("error" in c) return res.status(c.status ?? 400).json({ error: c.error });
      lock = c.lock;
      const { amount, method, reference } = c;
      let left = amount;
      const paidLines: { label: string; detail?: string; amount: number }[] = [];
      let last = b;
      for (const x of group) {
        const owe = Math.max(0, x.ticketPrice - x.amountPaid);
        if (owe <= 0 || left <= 0) continue;
        const part = Math.min(owe, left);
        left = Math.round((left - part) * 100) / 100;
        const u = await storage.updateMovieSeatBooking(x.id, { amountPaid: x.amountPaid + part, paymentMethod: method, paymentReference: reference ?? x.paymentReference });
        if (u) last = u;
        const show = await storage.getMovieShow(x.showId);
        paidLines.push({ label: `${show?.name ?? "Movie Room"} \u2014 Seat ${x.seatRow}${x.seatNumber} \u2014 payment received`, detail: show ? `${show.showDate} ${show.startTime}${show.endTime ? `-${show.endTime}` : ""}` : undefined, amount: part });
      }
      const after = (await storage.listMovieSeatBookings()).filter((x) => x.bookingRef === b.bookingRef && x.status !== "cancelled");
      const total = after.reduce((t, x) => t + x.ticketPrice, 0);
      const paid = after.reduce((t, x) => t + x.amountPaid, 0);
      const primary = after.sort((x, y) => x.id - y.id)[0] ?? last;
      const doc = await issueDocument(storage, {
        docType: "receipt", category: "movie", sourceId: primary.id,
        recipientName: primary.guestName, recipientEmail: primary.guestEmail, issueDate: formatDate(),
        lineItems: paidLines, totalAmount: total, amountPaid: paid, balance: total - paid,
        paymentAmount: amount, paymentMethod: method, paymentReference: reference,
      });
      if (c.excess) await holdDeposit({ guestName: primary.guestName, phone: primary.guestPhone, email: primary.guestEmail, source: "overpaid", sourceRef: b.bookingRef, about: "movie room booking", amount: c.excess, method, reference, by: actingName(req) });
      if (primary.guestPhone) {
        const bal = total - paid;
        const msg = `Hi ${firstName(primary.guestName)}, payment received for your Movie Room booking at The Chekata: KES ${amount.toLocaleString("en-KE")}${reference ? ` (${reference})` : ""}. ${bal > 0.5 ? `Balance: KES ${Math.round(bal).toLocaleString("en-KE")}.` : `Paid in full. Ticket: ${await ticketLink(b.bookingRef)}`} Thank you!`;
        void sendSms({ source: "Movie payment", settings: await storage.getSettings(), to: primary.guestPhone, message: msg }).catch(() => {});
      }
      res.json({ ok: true, amount, balance: total - paid, _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } });
    } catch (err) { handleZodError(res, err); }
    finally { if (lock) inFlight.delete(lock); }
  });

  app.delete("/api/movie-seat-bookings/:id", requireModule("movie-room"), deleteGuard("seat booking"), async (req, res) => {
    await storage.deleteMovieSeatBooking(Number(req.params.id));
    res.status(204).end();
  });
  // Movie Room invoices are issued once per multi-seat booking group, against the FIRST
  // (lowest-id) seat's booking id, for the group's combined total (see the POST route
  // above). Credit notes therefore resolve whichever seat id is passed back to that same
  // group and validate/track the credited amount against the group's combined total —
  // any seat in the group can be used to trigger it.
  app.post("/api/movie-seat-bookings/:id/credit-note", requireModule("movie-room"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const booking = await storage.getMovieSeatBooking(id);
      if (!booking) return res.status(404).json({ error: "Booking not found" });
      const { amount, reason } = z.object({ amount: z.number(), reason: z.string().optional() }).parse(req.body);
      const group = (await storage.listMovieSeatBookings())
        .filter((b) => b.bookingRef === booking.bookingRef)
        .sort((a, b) => a.id - b.id);
      const primary = group[0] ?? booking;
      const totalAmount = group.reduce((sum, b) => sum + b.ticketPrice, 0);
      const amountPaid = group.reduce((sum, b) => sum + b.amountPaid, 0);
      const show = await storage.getMovieShow(booking.showId);
      const seatCodes = group.map((b) => `${b.seatRow}${b.seatNumber}`).join(", ");
      const settle = { category: "movie", sourceId: primary.id, due: amountPaid - (totalAmount - (primary.creditedAmount ?? 0) - amount), name: booking.guestName, phone: booking.guestPhone, email: booking.guestEmail, what: `movie booking ${booking.bookingRef}`, link: "/movie-room", module: "movie-room" as const };
      const result = await creditAndSettle(req, settle, () => issueCreditNote(storage, {
        category: "movie",
        sourceId: primary.id,
        requestedAmount: amount,
        reason,
        recipientName: booking.guestName,
        recipientEmail: booking.guestEmail,
        currentCreditedAmount: primary.creditedAmount ?? 0,
        totalAmount,
        amountPaid,
        lineItemLabel: `${show?.name ?? "Movie Room"} \u2014 Seat(s) ${seatCodes} \u2014 credit note`,
      }), async (d) => {
        // The booking is paid as a group, so the refund comes off its seats in order.
        let left = d;
        for (const b of group) { const take = Math.min(left, b.amountPaid); if (take > 0) await sql`UPDATE movie_seat_bookings SET amount_paid = amount_paid - ${take} WHERE id = ${b.id}`; left -= take; }
      });
      if (!result.ok) return res.status(400).json({ error: result.error });
      await storage.updateMovieSeatBooking(primary.id, { creditedAmount: result.newCreditedAmount });
      const doc = result.document;
      res.status(201).json({ status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken, settled: (result as any).settled ?? null });
    } catch (err) { handleZodError(res, err); }
  });

  // ---------- Menu Items (managed from the Lists module; read from Bar & Restaurant too) ----------
  app.get("/api/menu-items", requireAnyModule(["bar-restaurant", "lists", "kitchen"]), async (_req, res) => {
    res.json(await storage.listMenuItems());
  });
  app.post("/api/menu-items", requireAnyModule(["bar-restaurant", "lists"]), async (req, res) => {
    try {
      const data = insertMenuItemSchema.parse(req.body);
      res.status(201).json(await storage.createMenuItem(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/menu-items/:id", requireAnyModule(["bar-restaurant", "lists"]), async (req, res) => {
    try {
      const data = insertMenuItemSchema.partial().parse(req.body);
      const updated = await storage.updateMenuItem(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Menu item not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/menu-items/:id", requireAnyModule(["bar-restaurant", "lists"]), async (req, res) => {
    await storage.deleteMenuItem(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Tables (Lists module; read from Bar & Restaurant too) ----------
  app.get("/api/tables", requireAnyModule(["bar-restaurant", "lists"]), async (_req, res) => {
    res.json(await storage.listTables());
  });
  app.post("/api/tables", requireModule("lists"), async (req, res) => {
    try {
      const data = insertTableSchema.parse(req.body);
      res.status(201).json(await storage.createTable(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/tables/:id", requireModule("lists"), async (req, res) => {
    try {
      const data = insertTableSchema.partial().parse(req.body);
      const updated = await storage.updateTable(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Table not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/tables/:id", requireModule("lists"), async (req, res) => {
    await storage.deleteTable(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Orders ----------
  app.get("/api/orders", requireModule("bar-restaurant"), async (_req, res) => {
    res.json(await storage.listOrders());
  });
  // Orders are created per customer visit (POST /api/pos/customers/:id/orders); this keeps older
  // integrations working for bills without a customer.
  app.post("/api/orders", requireModule("bar-restaurant"), async (req, res) => {
    try {
      const data = insertOrderSchema.parse(req.body);
      res.status(201).json(await storage.createOrder({ ...data, status: "open", amountPaid: 0 } as any));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/orders/:id", requireModule("bar-restaurant"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const before = await storage.getOrder(id);
      if (!before) return res.status(404).json({ error: "Order not found" });
      const data = insertOrderSchema.partial().parse(req.body);
      // Money and numbering are server-controlled.
      delete (data as any).amountPaid; delete (data as any).totalAmount; delete (data as any).orderNo; delete (data as any).customerId;
      delete (data as any).roomBookingId; delete (data as any).creditedAmount;
      if (before.customerId) {
        // Visit orders: notes / server can change; the only status change allowed here is cancelling an unpaid order.
        if (data.status && data.status !== before.status) {
          if (data.status !== "cancelled" || before.status !== "open" || (before.amountPaid ?? 0) > 0) {
            return res.status(400).json({ error: "Payments, closing and posting to a room are done on the customer's bill." });
          }
        }
        if (data.status === "cancelled" && (await sql`SELECT 1 FROM order_items WHERE order_id = ${id} AND kitchen_status IN ('preparing','ready','served') LIMIT 1` as any[]).length) {
          return res.status(400).json({ error: "The kitchen has already started on this order, so it can't be cancelled. Close the bill with a reason instead." });
        }
        const allowed: any = {};
        if (data.notes !== undefined) allowed.notes = data.notes;
        if (data.status === "cancelled") allowed.status = "cancelled";
        if (data.servedByStaffId !== undefined && data.servedByStaffId) {
          const st = (await sql`SELECT id, name FROM staff WHERE id = ${data.servedByStaffId} AND status = 'active'` as any[])[0];
          if (!st) return res.status(400).json({ error: "Choose who is serving from the staff register." });
          allowed.servedByStaffId = Number(st.id); allowed.servedByName = st.name;
        }
        const updated = await storage.updateOrder(id, allowed);
        return res.json(updated);
      }
      if (before.status === "open" && data.status && data.status !== "open" && await hasPendingBillPayment(id)) {
        return res.status(409).json({ error: "The guest has paid this bill by M-Pesa and it is waiting in Online bookings & payments. Verify or reject that payment first." });
      }
      if (data.status && data.status !== before.status) {
        if (before.status !== "open") return res.status(400).json({ error: "This order is closed, so its status can't change." });
        if (data.status !== "cancelled" && data.status !== "paid") return res.status(400).json({ error: "An order can only be paid or cancelled." });
        if (data.status === "paid") {
          if (!(before.totalAmount > 0)) return res.status(400).json({ error: "Add items before taking the payment." });
          if (!["cash", "mpesa", "card", "bank_transfer"].includes(String(data.paymentMethod ?? ""))) return res.status(400).json({ error: "Record how it was paid: cash, M-Pesa, card or bank transfer." });
          const ref = String(data.paymentReference ?? "").trim();
          if (data.paymentMethod !== "cash" && ref.length < 3) return res.status(400).json({ error: data.paymentMethod === "mpesa" ? "Enter the M-Pesa code." : "Enter the payment reference." });
        }
      }
      const updated = await storage.updateOrder(id, data);
      if (!updated) return res.status(404).json({ error: "Order not found" });
      let docResult: any = null;
      if (updated.status === "paid" && before.status !== "paid") {
        await sql`UPDATE orders SET amount_paid = total_amount WHERE id = ${id}`;
        docResult = await issueOrderReceipt(storage, updated);
      }
      res.json({ ...updated, _document: docResult });
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/orders/:id", requireModule("bar-restaurant"), async (req, res) => {
    const o = await storage.getOrder(Number(req.params.id));
    if (o && (o.status !== "open" || (o.amountPaid ?? 0) > 0)) return res.status(400).json({ error: "Only an unpaid open order can be deleted." });
    await storage.deleteOrder(Number(req.params.id));
    res.status(204).end();
  });
  // A credit note can only be issued against money received on the order (its receipts).
  app.post("/api/orders/:id/credit-note", requireModule("bar-restaurant"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const order = await storage.getOrder(id);
      if (!order) return res.status(404).json({ error: "Order not found" });
      const { amount, reason } = z.object({ amount: z.number(), reason: z.string().optional() }).parse(req.body);
      const category = order.outlet === "bar" ? "bar" : "restaurant";
      const credited = order.creditedAmount ?? 0, net = order.totalAmount - credited;
      const paid = order.amountPaid || (order.customerId || credited > 0 ? 0 : order.status === "paid" ? order.totalAmount : 0);
      const received = Math.min(paid, net);
      if (!(received > 0)) return res.status(400).json({ error: "Nothing has been paid on this order yet, so there is nothing to credit." });
      const settle = { category, sourceId: id, due: paid - (net - amount), name: order.customerName || "Guest", phone: order.customerPhone, email: order.customerEmail, what: `order ${order.orderNo ?? id}`, link: "/bar-restaurant", module: "bar-restaurant" as const };
      const result = await creditAndSettle(req, settle, () => issueCreditNote(storage, {
        category,
        sourceId: order.id,
        requestedAmount: amount,
        reason,
        recipientName: order.customerName || "Guest",
        recipientEmail: order.customerEmail,
        currentCreditedAmount: order.creditedAmount ?? 0,
        totalAmount: received + credited,
        amountPaid: received,
        lineItemLabel: `${order.orderNo ?? `Order #${order.id}`} \u2014 credit note`,
      }), (d) => sql`UPDATE orders SET amount_paid = GREATEST(0, amount_paid - ${d}) WHERE id = ${id}`);
      if (!result.ok) return res.status(400).json({ error: result.error });
      await storage.updateOrder(id, { creditedAmount: result.newCreditedAmount });
      const doc = result.document;
      res.status(201).json({ status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken, settled: (result as any).settled ?? null });
    } catch (err) { handleZodError(res, err); }
  });

  // ---------- Order Items ----------
  // Items may only be added/removed while the order is open and its customer's bill is open; the
  // order total always follows its items (worked out here, never sent by the browser).
  async function orderEditable(orderId: number): Promise<string | null> {
    const order = await storage.getOrder(orderId);
    if (!order) return "Order not found";
    if (order.status !== "open") return "This order is closed — items can no longer be changed.";
    if (order.customerId) {
      const c = await getCustomer(order.customerId);
      if (!c || c.status !== "open") return "This customer's bill is closed — items can no longer be changed.";
    }
    return null;
  }
  app.get("/api/orders/:orderId/items", requireModule("bar-restaurant"), async (req, res) => {
    res.json(await storage.listOrderItems(Number(req.params.orderId)));
  });
  app.post("/api/order-items", requireModule("bar-restaurant"), async (req, res) => {
    try {
      const data = insertOrderItemSchema.parse(req.body);
      const why = await orderEditable(data.orderId);
      if (why) return res.status(why === "Order not found" ? 404 : 400).json({ error: why });
      const target = await storage.getOrder(data.orderId);
      if ((target?.amountPaid ?? 0) > 0) return res.status(400).json({ error: "Part of this order is already paid — start a new order for more items." });
      if (!((data.quantity ?? 1) > 0)) return res.status(400).json({ error: "Quantity must be at least 1." });
      let extra: Record<string, any> = {};
      if (data.menuItemId) {
        // Name, price and chosen options always come from the menu, never from the browser.
        let priced;
        try { priced = await priceDish(data.menuItemId, Array.isArray(req.body?.choices) ? req.body.choices : undefined); }
        catch (e: any) { return res.status(e?.status ?? 400).json({ error: e?.message ?? "Couldn't add that dish." }); }
        if (target?.customerId && priced.dish.category !== target.outlet) return res.status(400).json({ error: `That item is not on the ${target.outlet} menu.` });
        data.itemName = priced.itemName; data.price = priced.price;
        extra = { choicesJson: priced.choicesJson, componentsText: priced.componentsText, ...(priced.dish.sendToKitchen ? { kitchenStatus: "new", kitchenSentAt: Date.now() } : {}) };
      }
      const notes = typeof req.body?.notes === "string" && req.body.notes.trim() ? req.body.notes.trim().slice(0, 300) : null;
      const item = await storage.createOrderItem({ ...data, ...extra, notes, subtotal: Math.round(data.price * (data.quantity ?? 1) * 100) / 100 } as any);
      await recomputeOrderTotal(data.orderId);
      res.status(201).json(item);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/order-items/:id", requireModule("bar-restaurant"), async (req, res) => {
    const item = await storage.getOrderItem(Number(req.params.id));
    if (item) {
      const why = await orderEditable(item.orderId);
      if (why) return res.status(400).json({ error: why });
      if (item.kitchenStatus && item.kitchenStatus !== "new") {
        return res.status(400).json({ error: `The kitchen has already ${item.kitchenStatus === "preparing" ? "started" : item.kitchenStatus === "ready" ? "prepared" : "served"} this item, so it can't be removed.` });
      }
      const order = await storage.getOrder(item.orderId);
      if (order && (order.amountPaid ?? 0) > order.totalAmount - item.subtotal + 0.004) {
        return res.status(400).json({ error: "Part of this order has already been paid — removing this item would take it below what was paid." });
      }
      await storage.deleteOrderItem(item.id);
      await recomputeOrderTotal(item.orderId);
    }
    res.status(204).end();
  });

  // ---------- Staff ----------
  // Names only, so Leave works for people without the Staff right.
  app.get("/api/leave/staff", requireModule("leave"), async (_req, res) => {
    res.json((await storage.listStaff()).map((s) => ({ id: s.id, name: s.name })));
  });
  app.get("/api/staff", requireModule("staff"), async (_req, res) => {
    res.json(await storage.listStaff());
  });
  app.post("/api/staff", requireModule("staff"), async (req, res) => {
    try {
      const data = checkEmployment(insertStaffSchema.parse(req.body));
      res.status(201).json(await storage.createStaff(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/staff/:id", requireModule("staff"), async (req, res) => {
    try {
      const cur = await storage.getStaff(Number(req.params.id));
      const data = checkEmployment(insertStaffSchema.partial().parse(req.body), cur);
      const updated = await storage.updateStaff(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Staff not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/staff/:id", requireModule("staff"), deleteGuard("staff"), async (req, res) => {
    await storage.deleteStaff(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Maintenance (issue register — tracked separately from Expenses) ----------
  // Maintenance ↔ Assets: an issue can be attached to an asset when reported or any time later.
  const checkIssueAsset = async (assetId: unknown, current: number | null = null): Promise<string | null> => {
    if (assetId === undefined || assetId === null) return null;
    const id = Number(assetId);
    if (!Number.isInteger(id) || id <= 0) return "Choose a valid asset.";
    const [a] = await sql`SELECT status FROM assets WHERE id = ${id}` as any[];
    if (!a) return "That asset no longer exists.";
    if (a.status === "disposed" && id !== current) return "That asset has been disposed — choose another.";
    return null;
  };
  // Asset picker for maintenance staff (they may not have the Assets module).
  app.get("/api/maintenance/asset-options", requireAnyModule(["maintenance", "assets", "housekeeping"]), async (_req, res) => {
    const rows = await sql`SELECT id, asset_number, name, location, status FROM assets ORDER BY asset_number` as any[];
    res.json(rows.map((a) => ({ id: Number(a.id), assetNumber: a.asset_number, name: a.name, location: a.location ?? null, status: a.status })));
  });
  app.get("/api/assets/maintenance-counts", requireAnyModule(["assets", "maintenance"]), async (_req, res) => {
    const rows = await sql`SELECT asset_id, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status IN ('open','in_progress'))::int AS open FROM maintenance_issues WHERE asset_id IS NOT NULL GROUP BY asset_id` as any[];
    res.json(Object.fromEntries(rows.map((r) => [Number(r.asset_id), { total: r.total, open: r.open }])));
  });
  app.get("/api/assets/:id/maintenance", requireAnyModule(["assets", "maintenance"]), async (req, res) => {
    const rows = await sql`SELECT id, title, category, location, reported_by, priority, status, assigned_to, created_at, resolved_at, closed_at FROM maintenance_issues WHERE asset_id = ${Number(req.params.id)} ORDER BY created_at DESC` as any[];
    res.json(rows.map((r) => ({ id: Number(r.id), title: r.title, category: r.category, location: r.location, reportedBy: r.reported_by, priority: r.priority, status: r.status, assignedTo: r.assigned_to,
      createdAt: Number(r.created_at), resolvedAt: r.resolved_at ? Number(r.resolved_at) : null, closedAt: r.closed_at ? Number(r.closed_at) : null })));
  });
  app.get("/api/maintenance-issues", requireModule("maintenance"), async (_req, res) => {
    res.json(await storage.listMaintenanceIssues());
  });
  // Housekeeping can report a fault without seeing the job cards.
  app.post("/api/maintenance-issues", requireAnyModule(["maintenance", "housekeeping"]), async (req, res) => {
    try {
      const data = insertMaintenanceIssueSchema.parse({
        ...req.body,
        status: "open",
        createdAt: Date.now(),
        resolvedAt: null,
        closedAt: null,
        closedBy: null,
        // Generated inline for immediate availability (the startup backfill would otherwise leave
        // a brief null-token window for issues created between deploys).
        publicToken: randomBytes(16).toString("hex"),
      });
      if (!(MAINTENANCE_CATEGORIES as readonly string[]).includes(data.category)) {
        return res.status(400).json({ error: "Invalid maintenance category." });
      }
      const assetErr = await checkIssueAsset(data.assetId);
      if (assetErr) return res.status(400).json({ error: assetErr });
      const created = await storage.createMaintenanceIssue(data);
      let smsResult: { status: "sent" | "skipped"; errorMessage?: string } | null = null;
      if (created.reportedPhone) {
        const message = `The Chekata Maintenance: your report "${created.title}" has been logged (ref #${created.id}). We'll notify you once it's resolved.`;
        const sms = await sendSms({ source: "Maintenance", settings: await storage.getSettings(), to: created.reportedPhone, message });
        smsResult = sms.ok ? { status: "sent" } : { status: "skipped", errorMessage: sms.error };
      }
      res.status(201).json({ ...created, _sms: smsResult });
      void notifyModuleUsers("maintenance", { category: "maintenance", title: `Maintenance reported: ${created.title}`, body: `${String(created.priority).toUpperCase()} priority${created.location ? " · " + created.location : ""} · by ${created.reportedBy}`, linkPath: "/maintenance" }, (req as any).user?.id);
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/maintenance-issues/:id", requireModule("maintenance"), async (req, res) => {
    try {
      const id = Number(req.params.id);
      const before = await storage.getMaintenanceIssue(id);
      if (!before) return res.status(404).json({ error: "Maintenance issue not found" });
      const data = insertMaintenanceIssueSchema.partial().parse(req.body);
      if (data.category && !(MAINTENANCE_CATEGORIES as readonly string[]).includes(data.category)) {
        return res.status(400).json({ error: "Invalid maintenance category." });
      }
      if (data.assetId !== undefined) {
        const assetErr = await checkIssueAsset(data.assetId, before.assetId ?? null);
        if (assetErr) return res.status(400).json({ error: assetErr });
      }
      const currentUser = (req as any).user;
      const closingNow = data.status === "closed" && before.status !== "closed";
      if (closingNow && !may(currentUser, "MNT004")) {
        return res.status(403).json({ error: deniedMessage("MNT004") });
      }
      const patch: Partial<typeof data> & Record<string, any> = { ...data };
      if (data.status === "resolved" && before.status !== "resolved") patch.resolvedAt = Date.now();
      if (data.status === "open" || data.status === "in_progress") { patch.resolvedAt = null; patch.closedAt = null; patch.closedBy = null; }
      if (closingNow) { patch.closedAt = Date.now(); patch.closedBy = currentUser.fullName; }
      const updated = await storage.updateMaintenanceIssue(id, patch);
      if (!updated) return res.status(404).json({ error: "Maintenance issue not found" });
      let smsResult: { status: "sent" | "skipped"; errorMessage?: string } | null = null;
      if (closingNow && updated.reportedPhone) {
        const message = `The Chekata Maintenance: your report "${updated.title}" (ref #${updated.id}) has been resolved and closed. Thank you for reporting it.`;
        const sms = await sendSms({ source: "Maintenance", settings: await storage.getSettings(), to: updated.reportedPhone, message });
        smsResult = sms.ok ? { status: "sent" } : { status: "skipped", errorMessage: sms.error };
      }
      res.json({ ...updated, _sms: smsResult });
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/maintenance-issues/:id", requireAdmin, async (req, res) => {
    await storage.deleteMaintenanceIssue(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Settings ----------
  app.get("/api/settings", requireModule("settings"), requireAdminUsername, async (_req, res) => {
    res.json(await storage.getSettings());
  });
  app.put("/api/settings", requireModule("settings"), requireAdminUsername, async (req, res) => {
    try {
      const data = insertSettingsSchema.partial().parse(req.body);
      const outside = (v: unknown, min: number, max: number) => v !== undefined && !(Number.isInteger(v) && (v as number) >= min && (v as number) <= max);
      if (outside(data.loginMaxAttempts, 3, 50)) return res.status(400).json({ error: "Wrong passwords allowed must be a whole number from 3 to 50." });
      if (outside(data.loginLockMinutes, 1, 1440)) return res.status(400).json({ error: "Waiting time must be a whole number from 1 to 1440 minutes." });
      if (outside(data.onlineHoldHours, 0, 720)) return res.status(400).json({ error: "Booking hold must be a whole number from 0 to 720 hours." });
      if (outside(data.onlineMaxUnpaid, 0, 50)) return res.status(400).json({ error: "Unpaid bookings per phone number must be a whole number from 0 to 50." });
      const send = await holdSettingPrices(req, res, data);
      const saved = Object.keys(data).length ? await storage.updateSettings(data) : await storage.getSettings();
      await send();
      res.json(saved);
    } catch (err) { handleZodError(res, err); }
  });
  // Any isAdmin user (deliberately NOT requireAdminUsername — see Phase 6
  // decision log) may trigger a full Live → Test refresh, but only from a
  // session that is itself currently working in Live: this button lives on
  // the Live Settings page, and running it while already in Test would be
  // both meaningless (Test overwriting itself) and a way to dodge the
  // isAdmin-only Test login gate via a stale Test session.
  app.post("/api/settings/copy-live-to-test", requireAuth, requireAdmin, async (req, res) => {
    try {
      if (getCurrentEnvironment() !== "live") {
        return res.status(400).json({ error: "Switch to Live before copying Live data into Test." });
      }
      if (!isTestDbConfigured()) {
        return res.status(400).json({ error: "The Test database has not been configured on this server yet." });
      }
      const existing = await getLatestCopyRun();
      if (existing && existing.status === "running") {
        return res.status(409).json({ error: "A copy is already in progress.", run: existing });
      }
      const user = (req as any).user;
      const { runId } = await startCopyLiveToTest(user.id, user.username);
      res.status(202).json({ runId });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to start the copy." }); }
  });
  app.get("/api/settings/test-copy-status", requireAuth, requireAdmin, async (_req, res) => {
    try {
      const [run, lastCopiedAt] = await Promise.all([getLatestCopyRun(), getLastCopiedAt()]);
      res.json({ ...(run ?? { status: "none" }), lastCopiedAt });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load copy status." }); }
  });

  app.post("/api/settings/test-email", requireModule("settings"), requireAdminUsername, async (req, res) => {
    try {
      const { email } = req.body as { email?: string };
      if (!email) return res.status(400).json({ error: "Provide an email address to test." });
      const settings = await storage.getSettings();
      const result = await sendTransactionalEmail({
        settings,
        to: email,
        subject: `Test email from ${settings.hotelName || "The Chekata"}`,
        html: `<p>This is a test email from your ${settings.hotelName || "The Chekata"} management system. If you received this, your email settings are working.</p>`,
      });
      if (!result.ok) return res.status(400).json({ error: result.error });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to send test email" }); }
  });
  app.post("/api/settings/test-sms", requireModule("settings"), requireAdminUsername, async (req, res) => {
    try {
      const { phone } = req.body as { phone?: string };
      if (!phone) return res.status(400).json({ error: "Provide a phone number to test." });
      const settings = await storage.getSettings();
      const result = await sendSms({ source: "Test SMS",
        settings,
        to: phone,
        message: `This is a test SMS from your ${settings.hotelName || "The Chekata"} management system. If you received this, your SMS settings are working.`,
      });
      if (!result.ok) return res.status(400).json({ error: result.error });
      res.json({ ok: true });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to send test SMS" }); }
  });

  // ---------- Message Log: every SMS the system tried to send, and every emailed document ----------
  const dayRange = (req: any) => {
    const isDay = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""));
    const from = isDay(req.query.from) ? String(req.query.from) : hotelToday();
    const to = isDay(req.query.to) ? String(req.query.to) : from;
    return { from, to, fromMs: Date.parse(`${from}T00:00:00+03:00`), toMs: Date.parse(`${to}T00:00:00+03:00`) + 86_400_000 };
  };
  app.get("/api/message-log/emails", requireModule("message-log"), async (req, res) => {
    try {
      const { from, to, fromMs, toMs } = dayRange(req);
      if (to < from) return res.status(400).json({ error: "The end date is before the start date." });
      const status = ["sent", "failed", "skipped"].includes(String(req.query.status)) ? String(req.query.status) : null;
      const q = String(req.query.q ?? "").trim().toLowerCase();
      const like = `%${q.replace(/[%_]/g, "")}%`;
      const rows = await sql`SELECT id, created_at, doc_type, category, source_id, recipient_name, recipient_email, amount, status, error_message, public_token FROM documents
        WHERE created_at >= ${fromMs} AND created_at < ${toMs} AND payload_json NOT LIKE '%"partOf":%'
          ${status ? sql`AND status = ${status}` : sql``}
          ${q ? sql`AND (LOWER(COALESCE(recipient_name, '')) LIKE ${like} OR LOWER(COALESCE(recipient_email, '')) LIKE ${like} OR LOWER(doc_type) LIKE ${like} OR LOWER(category) LIKE ${like})` : sql``}
        ORDER BY created_at DESC LIMIT 2000` as any[];
      res.json({
        from, to,
        summary: { total: rows.length, sent: rows.filter((r) => r.status === "sent").length, failed: rows.filter((r) => r.status === "failed").length, skipped: rows.filter((r) => r.status === "skipped").length },
        rows: rows.map((r) => ({ id: r.id, createdAt: Number(r.created_at), docType: r.doc_type, category: r.category, sourceId: r.source_id, recipientName: r.recipient_name,
          recipientEmail: r.recipient_email, amount: Number(r.amount), status: r.status, error: r.error_message, pdfUrl: r.public_token ? `/api/public/documents/${r.id}/pdf?token=${r.public_token}` : null })),
        truncated: rows.length >= 2000,
      });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load emails" }); }
  });
  app.get("/api/message-log/sms", requireModule("message-log"), async (req, res) => {
    try {
      const isDay = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? ""));
      const from = isDay(req.query.from) ? String(req.query.from) : hotelToday();
      const to = isDay(req.query.to) ? String(req.query.to) : from;
      if (to < from) return res.status(400).json({ error: "The end date is before the start date." });
      const fromMs = Date.parse(`${from}T00:00:00+03:00`);
      const toMs = Date.parse(`${to}T00:00:00+03:00`) + 86_400_000;
      const status = ["sent", "failed", "test"].includes(String(req.query.status)) ? String(req.query.status) : null;
      const q = String(req.query.q ?? "").trim().toLowerCase();
      const like = `%${q.replace(/[%_]/g, "")}%`;
      const rows = await sql`SELECT id, created_at, recipient, phone, message, source, status, error, provider_status, cost, message_id FROM sms_log
        WHERE created_at >= ${fromMs} AND created_at < ${toMs}
          ${status ? sql`AND status = ${status}` : sql``}
          ${q ? sql`AND (LOWER(message) LIKE ${like} OR LOWER(COALESCE(phone, '')) LIKE ${like} OR LOWER(COALESCE(recipient, '')) LIKE ${like} OR LOWER(source) LIKE ${like})` : sql``}
        ORDER BY created_at DESC LIMIT 2000` as any[];
      const costOf = (c: string | null) => { const m = String(c ?? "").match(/([\d.]+)/); return m ? Number(m[1]) : 0; };
      res.json({
        from, to,
        summary: { total: rows.length, sent: rows.filter((r) => r.status === "sent").length, failed: rows.filter((r) => r.status === "failed").length,
          test: rows.filter((r) => r.status === "test").length, cost: Math.round(rows.reduce((t, r) => t + costOf(r.cost), 0) * 100) / 100 },
        rows: rows.map((r) => ({ id: r.id, createdAt: Number(r.created_at), recipient: r.recipient, phone: r.phone, message: r.message, source: r.source,
          status: r.status, error: r.error, providerStatus: r.provider_status, cost: r.cost, messageId: r.message_id })),
        truncated: rows.length >= 2000,
      });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load the SMS log" }); }
  });

  // ---------- Documents (Invoices & Receipts) ----------
  app.get("/api/documents", requireModule("documents"), async (_req, res) => {
    const [docs, paid] = await Promise.all([storage.listDocuments(), paidInvoiceDocIds()]);
    // The parts of a group booking are covered by the group's own invoice and receipt.
    res.json(docs.filter((d) => !/"partOf":/.test(d.payloadJson)).sort((a, b) => b.createdAt - a.createdAt).map((d) => ({ ...d, paidInvoice: paid.has(d.id) })));
  });
  app.get("/api/documents/:id/pdf", requireModule("documents"), async (req, res) => {
    try {
      const doc = await storage.getDocument(Number(req.params.id));
      if (!doc) return res.status(404).json({ error: "Document not found" });
      const settings = await storage.getSettings();
      const payload = JSON.parse(doc.payloadJson);
      const pdf = await buildDocumentPdf(settings, { docNumber: doc.sourceId, ...payload, stamp: await stampForIssued(doc, payload.stamped) });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${doc.docType}-${doc.sourceId}.pdf"`);
      res.send(pdf);
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to generate PDF" }); }
  });
  app.post("/api/documents/:id/resend", requireModule("documents"), async (req, res) => {
    try {
      const doc = await storage.getDocument(Number(req.params.id));
      if (!doc) return res.status(404).json({ error: "Document not found" });
      if (doc.docType === "invoice" && (await paidInvoiceDocIds()).has(doc.id)) return res.status(409).json({ error: PAID_RESEND });
      const payload = JSON.parse(doc.payloadJson);
      const overrideEmail = (req.body as { email?: string })?.email;
      const newDoc = await issueDocument(storage, {
        ...payload,
        resendOf: payload.resendOf ?? doc.id,
        recipientEmail: overrideEmail || payload.recipientEmail || doc.recipientEmail,
      });
      res.status(201).json(newDoc);
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to resend document" }); }
  });

  app.get("/api/reports/rent-income", requireModule("reports", "tenants"), async (req, res) => {
    try {
      const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      res.json(await rentIncome(day(req.query.from), day(req.query.to)));
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load rent income" }); }
  });
  app.get("/api/reports/payroll-cost", requireModule("reports", "payroll", "staff"), async (req, res) => {
    try {
      const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      res.json(await payrollCost(day(req.query.from), day(req.query.to)));
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load payroll cost" }); }
  });
  app.get("/api/reports/group-extras-income", requireModule("reports", "bar-restaurant"), async (req, res) => {
    const iso = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : undefined), r = await groupExtrasIncome(iso(req.query.from), iso(req.query.to));
    res.json({ restaurant: r.restaurant.amount, bar: r.bar.amount, facility: r.facility.amount });
  });
  app.get("/api/reports/shop-income", requireModule("reports", "shop"), async (req, res) => {
    try {
      const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      res.json({ shop: (await shopIncome(day(req.query.from), day(req.query.to))).amount });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load shop income" }); }
  });
  app.get("/api/reports/water-wifi-income", requireModule("reports", "water-sales", "wifi"), async (req, res) => {
    try {
      const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
      const from = day(req.query.from), to = day(req.query.to), u = (req as any).user;
      const can = (k: "water-sales" | "wifi") => holdsMenu(u, k) || holdsMenu(u, "reports");
      const [sales, metered, wifi] = await Promise.all([waterSalesIncome(from, to), meteredWaterIncome(from, to), wifiIncome(from, to)]);
      res.json({ water: can("water-sales") ? sales.amount + metered.amount : 0, wifi: can("wifi") ? wifi.amount : 0 });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load water and Wi-Fi income" }); }
  });
  app.get("/api/reports/export", requireModule("reports"), async (req, res) => {
    try {
      const from = typeof req.query.from === "string" && req.query.from ? req.query.from : undefined;
      const to = typeof req.query.to === "string" && req.query.to ? req.query.to : undefined;
      if ([from, to].some((d) => d && Number.isNaN(Date.parse(d)))) return res.status(400).json({ error: "Check the dates." });
      const sheetParam = typeof req.query.sheet === "string" ? req.query.sheet : "all";
      const validSheets: (ReportSheetKey | "all")[] = ["all", "overview", "accommodation", "facilities", "bar-restaurant", "staff", "expenses", "maintenance", "taxes", "budgeting", "assets"];
      const sheet = (validSheets as string[]).includes(sheetParam) ? (sheetParam as ReportSheetKey | "all") : "all";

      const workbook = await buildReportsWorkbook(storage, { from, to, sheet });
      const label = sheet === "all" ? "Full-Report" : REPORT_SHEET_LABELS[sheet].replace(/[^a-zA-Z0-9]+/g, "-");
      const rangeLabel = from || to ? `_${from ?? "start"}_to_${to ?? "today"}` : "";
      const filename = `Chekata-${label}${rangeLabel}.xlsx`;

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      await workbook.xlsx.write(res);
      res.end();
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Failed to generate report export" });
    }
  });

  // ================= Finance =================
  // ---------- Chart of Accounts ----------
  app.get("/api/finance/accounts", requireModule("finance", "finance-daily"), async (_req, res) => {
    res.json(await storage.listChartOfAccounts());
  });
  registerGlAccountRoutes(app); // the card, changes, the Excel list and custom reports

  // ---------- Accounting Periods ----------
  app.get("/api/finance/periods", requireModule("finance", "finance-daily"), async (_req, res) => {
    res.json(await storage.listAccountingPeriods());
  });
  app.post("/api/finance/periods", requireModule("finance"), async (req, res) => {
    try {
      const data = insertAccountingPeriodSchema.parse({ ...req.body, createdAt: Date.now() });
      res.status(201).json(await storage.createAccountingPeriod(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/finance/periods/:id", requireModule("finance"), async (req, res) => {
    try {
      const data = insertAccountingPeriodSchema.partial().parse(req.body);
      const user = (req as any).user;
      if (data.status === "closed") { (data as any).closedAt = Date.now(); (data as any).closedBy = user?.username; }
      const updated = await storage.updateAccountingPeriod(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Period not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/finance/periods/:id", requireModule("finance"), deleteGuard("period"), async (req, res) => {
    await storage.deleteAccountingPeriod(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Journal Entries (General Ledger) ----------
  app.get("/api/finance/journal-entries", requireModule("finance", "finance-daily"), async (_req, res) => {
    const entries = await storage.listJournalEntries();
    res.json(entries.slice().sort((a, b) => b.id - a.id));
  });
  app.get("/api/finance/journal-entries/:id/lines", requireModule("finance", "finance-daily"), async (req, res) => {
    res.json(await storage.listJournalEntryLines(Number(req.params.id)));
  });
  app.post("/api/finance/journal-entries", requireModule("finance-daily"), async (req, res) => {
    try {
      const user = (req as any).user;
      const body = req.body as { entryDate: string; description: string; sourceModule?: string; sourceId?: number; lines: { accountId: number; debit?: number; credit?: number; description?: string; costCentre?: string }[] };
      const entry = insertJournalEntrySchema.omit({ entryNumber: true, status: true, createdBy: true, createdAt: true }).parse({
        entryDate: body.entryDate,
        description: body.description,
        sourceModule: body.sourceModule ?? "finance",
        sourceId: body.sourceId,
      });
      const lines = (body.lines || []).map((l) => insertJournalEntryLineSchema.omit({ journalEntryId: true }).parse({
        accountId: l.accountId, debit: l.debit ?? 0, credit: l.credit ?? 0, description: l.description, costCentre: l.costCentre || null,
      }));
      const accounts = await storage.listChartOfAccounts();
      for (const l of lines) {
        const a = accounts.find((x) => x.id === l.accountId), why = a ? postingProblem(a, true) : "Choose the account on each line.";
        if (why) return res.status(400).json({ error: why });
        if (a!.costCentreRule === "required" && !l.costCentre && !a!.costCentre) return res.status(400).json({ error: `${a!.code} ${a!.name} needs a cost centre. Choose one on that line.` });
      }
      const created = await storage.postJournalEntry(
        { ...entry, createdBy: user.username, createdAt: Date.now() } as any,
        lines as any,
      );
      res.status(201).json(created);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to post journal entry" }); }
  });
  app.post("/api/finance/journal-entries/:id/cancel", requireModule("finance-daily"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A cancellation reason is required" });
      const bill = await billOwning(Number(req.params.id));
      if (bill) return res.status(409).json({ error: `This entry belongs to ${bill}. Cancel the bill under Supplier bills instead.` });
      const owner = await creditOwning(Number(req.params.id));
      if (owner) return res.status(409).json({ error: owner });
      const madeBy = (await entryOwner(Number(req.params.id))) ?? (await depreciationBlock(Number(req.params.id)));
      if (madeBy) return res.status(409).json({ error: madeBy });
      const updated = await storage.cancelJournalEntry(Number(req.params.id), user.username, reason);
      if (!updated) return res.status(404).json({ error: "Journal entry not found" });
      await releaseDepreciation(updated.id);
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to cancel journal entry" }); }
  });

  // ---------- Bank Accounts ----------
  // ---- Integrity checks (see server/integrity.ts; differences in money go to server/suspense.ts) ----
  app.get("/api/integrity/latest", requireModule("integrity"), async (req, res) => {
    try {
      const kind = req.query.kind === "tax" ? "tax" : "daily";
      const period = typeof req.query.period === "string" && req.query.period ? req.query.period : undefined;
      res.json({ run: await latestRun(kind, period), history: await runHistory(kind), previousMonth: previousMonth(), checks: kind === "daily" ? DAILY_CHECKS : [] });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/integrity/runs/:id", requireModule("integrity"), async (req, res) => {
    const rows = await sql`SELECT result_json FROM integrity_runs WHERE id = ${Number(req.params.id)}` as any[];
    if (!rows[0]) return res.status(404).json({ error: "Run not found" });
    res.json({ ...JSON.parse(rows[0].result_json), id: Number(req.params.id) });
  });
  app.post("/api/integrity/run", requireModule("integrity"), async (req, res) => {
    try {
      const by = (req as any).user?.fullName ?? (req as any).user?.username ?? "staff";
      const only = req.body?.check ? String(req.body.check) : undefined;
      if (only && !isCheck(req.body?.kind === "tax" ? "tax" : "daily", only)) return res.status(400).json({ error: "Choose a check from the list." });
      if (req.body?.kind === "tax") {
        const month = String(req.body?.month ?? "");
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: "Choose a month (YYYY-MM)." });
        return res.json(await runTaxCheck(month, by, only));
      }
      res.json(await runDailyChecks(by, only));
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.get("/api/integrity/runs/:id/excel", requireModule("integrity"), async (req, res) => {
    try {
      const rows = await sql`SELECT result_json FROM integrity_runs WHERE id = ${Number(req.params.id)}` as any[];
      if (!rows[0]) return res.status(404).json({ error: "Run not found" });
      const run = JSON.parse(rows[0].result_json);
      const settings = await storage.getSettings();
      const buf = await integrityWorkbook(run, settings.hotelName || "The Chekata");
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="integrity-${run.kind}-${run.period}.xlsx"`);
      res.send(buf);
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });

  // ---- Receipts → Finance: review and catch-up posting (Settings → Receipts to Finance) ----
  app.get("/api/finance/receipt-posting/pending", requireModule("finance-daily"), async (req, res) => {
    try {
      const from = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.from)) ? String(req.query.from) : hotelToday();
      const fromMs = Date.parse(`${from}T00:00:00+03:00`);
      const rows = await sql`SELECT d.id, d.doc_type, d.category, d.source_id, d.recipient_name, d.amount, d.payload_json, d.created_at
        FROM documents d WHERE d.doc_type IN ('receipt','invoice') AND d.created_at >= ${fromMs} AND ${ORIGINAL_DOC("d")} AND ${NOT_SELF_POSTED("d")}
          AND NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.source_module = 'receipts' AND je.source_id = d.id AND je.status = 'posted')
        ORDER BY d.created_at` as any[];
      // Say up front why a receipt can't post (closed period, or no account chosen for its method/stream).
      const periods = await sql`SELECT name, start_date, end_date, status FROM accounting_periods` as any[];
      const cfg = parseReceiptPosting(((await storage.getSettings()) as any).receiptPosting);
      const issue = (r: { day: string; method: string; category: string }) => {
        const d = r.day;
        const per = periods.filter((p) => d >= p.start_date && d <= p.end_date).pop();
        if (per && per.status === "closed") return `Accounting period "${per.name}" is closed — reopen it in Accounting Periods.`;
        if (r.category === "guest_deposit") return null;
        if (r.category !== "group_extra" && !(cfg.income[r.category] || cfg.income.default)) return `No income account chosen for ${r.category} (Settings → Receipts to Finance).`;
        return null;
      };
      const out = rows.map((r) => ({ id: r.id, docType: r.doc_type, category: r.category, recipientName: r.recipient_name, createdAt: Number(r.created_at), day: moneyDay({ createdAt: Number(r.created_at), payloadJson: r.payload_json }), ...receivedOn({ docType: r.doc_type, amount: Number(r.amount), payloadJson: r.payload_json }) }))
        .filter((r) => r.amount > 0).map((r) => ({ ...r, issue: issue(r), defaultBankAccountId: cfg.accounts[r.method] ? Number(cfg.accounts[r.method]) : null }));
      res.json({ from, enabled: cfg.enabled, count: out.length, total: out.reduce((t, r) => t + r.amount, 0), items: out });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  // Post one receipt into the cash/bank account the user chooses (Finance & Accounting → Receipts to post).
  app.post("/api/finance/receipt-posting/post-one", requireModule("finance-daily"), async (req, res) => {
    try {
      const docId = Number(req.body?.docId), bankAccountId = Number(req.body?.bankAccountId);
      if (!docId) return res.status(400).json({ error: "Choose the receipt to post." });
      if (!bankAccountId) return res.status(400).json({ error: "Choose the account the money went into." });
      const rows = await sql`SELECT id, doc_type, category, source_id, recipient_name, payload_json, created_at FROM documents WHERE id = ${docId} AND doc_type IN ('receipt','invoice')` as any[];
      const r = rows[0];
      if (!r) return res.status(404).json({ error: "Receipt not found." });
      const doc = { id: r.id, docType: r.doc_type, category: r.category, sourceId: r.source_id, recipientName: r.recipient_name, payloadJson: r.payload_json, createdAt: Number(r.created_at) };
      const result = await postReceiptToFinance(storage, doc, { force: true, by: (req as any).user?.fullName ?? "admin", bankAccountId });
      if (result.status === "posted") return res.json({ posted: true, entryId: result.entryId, amount: receivedOn(doc).amount });
      res.status(409).json({ error: result.reason ?? "Not posted" });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });
  app.post("/api/finance/receipt-posting/post", requireModule("finance-daily"), async (req, res) => {
    try {
      const from = String(req.body?.from ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return res.status(400).json({ error: "Choose the date to post from." });
      const fromMs = Date.parse(`${from}T00:00:00+03:00`);
      const rows = await sql`SELECT id, doc_type, category, source_id, recipient_name, payload_json, created_at FROM documents
        WHERE doc_type IN ('receipt','invoice') AND created_at >= ${fromMs} ORDER BY created_at` as any[];
      const by = (req as any).user?.fullName ?? "admin";
      let posted = 0, amount = 0; const failed: { id: number; reason: string }[] = [];
      for (const r of rows) {
        const doc = { id: r.id, docType: r.doc_type, category: r.category, sourceId: r.source_id, recipientName: r.recipient_name, payloadJson: r.payload_json, createdAt: Number(r.created_at) };
        const result = await postReceiptToFinance(storage, doc, { force: true, by });
        if (result.status === "posted") { posted++; amount += receivedOn(doc).amount; }
        else if (result.status === "failed") failed.push({ id: r.id, reason: result.reason ?? "Failed" });
        else if (result.reason === "Receipt posting is off") return res.status(409).json({ error: "Turn on receipt posting and save first." });
      }
      res.json({ posted, amount, failed });
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed" }); }
  });

  app.get("/api/finance/bank-accounts", requireModule("finance", "finance-daily"), async (_req, res) => {
    res.json(await storage.listBankAccounts());
  });
  app.post("/api/finance/bank-accounts", requireModule("finance"), async (req, res) => {
    try {
      const data = insertBankAccountSchema.parse(req.body);
      res.status(201).json(await storage.createBankAccount(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/finance/bank-accounts/:id", requireModule("finance"), async (req, res) => {
    try {
      const data = insertBankAccountSchema.partial().parse(req.body);
      const updated = await storage.updateBankAccount(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Bank account not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/finance/bank-accounts/:id", requireModule("finance"), deleteGuard("bank account"), async (req, res) => {
    await storage.deleteBankAccount(Number(req.params.id));
    res.status(204).end();
  });

  registerBankMatchingRoutes(app);

  // ---------- Payment Vouchers ----------
  app.get("/api/finance/payment-vouchers", requireModule("finance-daily"), async (_req, res) => {
    const vouchers = await storage.listPaymentVouchers();
    res.json(vouchers.slice().sort((a, b) => b.id - a.id));
  });
  registerVoucherRoutes(app);
  registerOrderPdfRoutes(app);
  registerBillRoutes(app);
  registerCreditRoutes(app);

  // ---------- Reports ----------
  app.get("/api/finance/reports/trial-balance", requireModule("finance"), async (req, res) => {
    const asOf = typeof req.query.asOf === "string" && req.query.asOf ? req.query.asOf : undefined;
    res.json(await storage.getTrialBalance(asOf));
  });
  app.get("/api/finance/reports/profit-loss", requireModule("finance"), async (req, res) => {
    const from = typeof req.query.from === "string" && req.query.from ? req.query.from : undefined;
    const to = typeof req.query.to === "string" && req.query.to ? req.query.to : undefined;
    res.json(await storage.getProfitAndLoss(from, to));
  });
  app.get("/api/finance/reports/balance-sheet", requireModule("finance"), async (req, res) => {
    const asOf = typeof req.query.asOf === "string" && req.query.asOf ? req.query.asOf : undefined;
    res.json(await storage.getBalanceSheet(asOf));
  });
  app.get("/api/finance/reports/export", requireModule("finance"), async (req, res) => {
    try {
      const asOf = typeof req.query.asOf === "string" && req.query.asOf ? req.query.asOf : undefined;
      const from = typeof req.query.from === "string" && req.query.from ? req.query.from : undefined;
      const to = typeof req.query.to === "string" && req.query.to ? req.query.to : undefined;
      const validSections: FinanceReportKey[] = ["trial-balance", "profit-loss", "balance-sheet", "general-ledger"];
      const sectionsParam = typeof req.query.sections === "string" ? req.query.sections : "";
      const sections = sectionsParam.split(",").map((s) => s.trim()).filter((s): s is FinanceReportKey => (validSections as string[]).includes(s));
      if (sections.length === 0) {
        return res.status(400).json({ error: "Select at least one report to export (sections=trial-balance,profit-loss,balance-sheet,general-ledger)." });
      }

      const workbook = await buildFinanceReportsWorkbook(storage, { sections, asOf, from, to });
      const label = sections.length === validSections.length ? "Financial-Reports" : sections.map((s) => s.replace(/[^a-zA-Z0-9]+/g, "-")).join("_");
      const dateLabel = asOf ? `_as-of_${asOf}` : from || to ? `_${from ?? "start"}_to_${to ?? "today"}` : "";
      const filename = `Chekata-${label}${dateLabel}.xlsx`;

      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      await workbook.xlsx.write(res);
      res.end();
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Failed to generate financial report export" });
    }
  });

  // ================= System Administration =================
  // ---------- Approval Matrix ----------
  app.get("/api/admin/approval-matrix", requireModule("system-admin"), async (_req, res) => {
    res.json(await storage.listApprovalMatrixRules());
  });
  app.post("/api/admin/approval-matrix", requireModule("system-admin"), async (req, res) => {
    try {
      const data = insertApprovalMatrixRuleSchema.parse(req.body);
      res.status(201).json(await storage.createApprovalMatrixRule(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/admin/approval-matrix/:id", requireModule("system-admin"), async (req, res) => {
    try {
      const data = approvalMatrixRuleBaseSchema.partial().parse(req.body);
      const existing = (await storage.listApprovalMatrixRules()).find((r) => r.id === Number(req.params.id));
      if (!existing) return res.status(404).json({ error: "Approval rule not found" });
      const merged = { ...existing, ...data };
      if (merged.approverUserId == null && !(merged.approverPosition ?? "").trim()) return res.status(400).json({ error: "Set either a final approver or an approver position" });
      const updated = await storage.updateApprovalMatrixRule(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Approval rule not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/admin/approval-matrix/:id", requireModule("system-admin"), async (req, res) => {
    await storage.deleteApprovalMatrixRule(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Definitions (admin-editable dropdown option lists) ----------
  // Names and rights only: System Administration screens list people, but the user accounts themselves stay with administrators.
  app.get("/api/admin/people", requireModule("system-admin"), async (_req, res) => {
    res.json((await storage.listUsers()).filter((u) => u.active).map((u) => ({ id: u.id, fullName: u.fullName, isAdmin: !!u.isAdmin })));
  });
  app.get("/api/admin/definitions", requireModule("system-admin"), async (_req, res) => {
    res.json(await storage.listDefinitionLists());
  });
  app.post("/api/admin/definitions", requireModule("system-admin"), async (req, res) => {
    try {
      const data = insertDefinitionListSchema.parse(req.body);
      res.status(201).json(await storage.createDefinitionList(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/admin/definitions/:id", requireModule("system-admin"), async (req, res) => {
    try {
      const data = z.object({ label: z.string().min(1).optional(), description: z.string().nullable().optional() }).parse(req.body);
      const updated = await storage.updateDefinitionList(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Definition list not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/admin/definitions/:id", requireModule("system-admin"), async (req, res) => {
    const lists = await storage.listDefinitionLists();
    const list = lists.find((l) => l.id === Number(req.params.id));
    if (!list) return res.status(404).json({ error: "Definition list not found" });
    if (list.isSystem) return res.status(400).json({ error: "Built-in lists cannot be deleted — they're referenced directly by the system. You can still edit its label, description, and every option in it." });
    await storage.deleteDefinitionList(list.id);
    res.status(204).end();
  });
  /** `?list=` names the list whose permission was checked; an item of any other list is not found. */
  const inList = async (req: Request) => !req.query.list || !!(await sql`SELECT 1 FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE i.id = ${Number(req.params.id)} AND l.list_key = ${String(req.query.list)}` as any[])[0];
  app.get("/api/admin/definitions/:listKey/items", requireModule("system-admin"), async (req, res) => {
    const list = await storage.getDefinitionListByKey(String(req.params.listKey));
    if (!list) return res.status(404).json({ error: "Definition list not found" });
    res.json(await storage.listDefinitionListItems(list.id));
  });
  app.get("/api/admin/definitions/:listKey/items/accounts", requireModule("system-admin"), wrap(async (req, res) => {
    if (!ACCOUNT_LISTS.includes(String(req.params.listKey))) throw new ShopError("This list has no accounts.", 404);
    res.json(await listAccounts(String(req.params.listKey)));
  }));
  app.post("/api/admin/definitions/:listKey/items", requireModule("system-admin"), async (req, res) => {
    try {
      const list = await storage.getDefinitionListByKey(String(req.params.listKey));
      if (!list) return res.status(404).json({ error: "Definition list not found" });
      const data = insertDefinitionListItemSchema.omit({ listId: true }).parse(req.body);
      if ((await storage.listDefinitionListItems(list.id)).some((i) => i.code.toLowerCase() === data.code.trim().toLowerCase())) return res.status(409).json({ error: `Code ${data.code} is already in this list.` });
      const link = await prepareListAccounts(list.listKey, null, req.body, who(req)), made = await storage.createDefinitionListItem({ ...data, listId: list.id });
      await link(made.code);
      res.status(201).json(made);
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/admin/definitions/items/:id", requireModule("system-admin"), async (req, res) => {
    try {
      if (!(await inList(req))) return res.status(404).json({ error: "Definition item not found" });
      const data = insertDefinitionListItemSchema.omit({ listId: true, code: true }).partial().parse(req.body);
      const [cur] = await sql`SELECT i.code, l.list_key FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE i.id = ${Number(req.params.id)}` as any[];
      if (!cur) return res.status(404).json({ error: "Definition item not found" });
      const link = await prepareListAccounts(cur.list_key, cur.code, req.body, who(req));
      const updated = await storage.updateDefinitionListItem(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Definition item not found" });
      await link(cur.code);
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/admin/definitions/items/:id", requireModule("system-admin"), async (req, res) => {
    if (!(await inList(req))) return res.status(404).json({ error: "Definition item not found" });
    await storage.deleteDefinitionListItem(Number(req.params.id));
    res.status(204).end();
  });


  // ================= Phase 2: Inventory, Purchasing, Internal Requisitions =================

  // ---------- Shared read-only lookups (needed by more than one Phase 2 module) ----------
  app.get("/api/inventory/stores", requireAnyModule(["inventory", "purchasing", "internal-requisitions"]), async (req, res) => {
    res.json((await storage.listStores()).filter((s) => canUseStore(req, s.id)));
  });
  app.get("/api/inventory/items", requireAnyModule(["inventory", "purchasing", "internal-requisitions", "fnb-costing"]), async (_req, res) => {
    const codes = await sql`SELECT item_id, code FROM inventory_item_codes` as any[];
    res.json((await storage.listInventoryItems()).map((i) => ({ ...i, otherCodes: codes.filter((c) => c.item_id === i.id).map((c) => c.code as string) })));
  });
  app.get("/api/inventory/stock-balances", requireAnyModule(["inventory", "purchasing", "internal-requisitions"]), async (req, res) => {
    res.json(inMyStores(req, await storage.getStockBalancesByItem()));
  });
  // The accounts an order may use, so the lists show only those.
  app.get("/api/purchasing/order-accounts", requireModule("purchasing"), async (_req, res) => {
    const [all, s] = await Promise.all([storage.listChartOfAccounts(), billSettings()]);
    res.json({ expense: all.filter((a) => billable(a, s.accounts)), payable: all.filter(supplierPayable) });
  });
  app.get("/api/purchasing/gl-accounts", requireAnyModule(["purchasing", "internal-requisitions"]), async (_req, res) => {
    res.json(await storage.listChartOfAccounts());
  });
  // Read-only GL account / bank account lookups for the Tenants module (lease setup, rent
  // payment recording) — kept separate from /api/finance/* so Tenants access never implies
  // Finance module access, mirroring the purchasing/internal-requisitions pattern above.
  app.get("/api/tenants/gl-accounts", requireModule("tenants"), async (_req, res) => {
    res.json(await storage.listChartOfAccounts());
  });
  app.get("/api/tenants/bank-accounts", requireModule("tenants"), async (_req, res) => {
    res.json(await storage.listBankAccounts());
  });
  app.get("/api/definitions/:listKey/items", requireAuth, async (req, res) => {
    const list = await storage.getDefinitionListByKey(String(req.params.listKey));
    if (!list) return res.json([]);
    res.json(await storage.listDefinitionListItems(list.id));
  });

  // ---------- Inventory: Stores (master data) ----------
  registerStoreRoutes(app); // add, change and the store card
  app.delete("/api/inventory/stores/:id", requireModule("inventory"), deleteGuard("store"), async (req, res) => {
    await storage.deleteStore(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Inventory: Items (master data) ----------
  registerItemRoutes(app); // add, change and the item card
  app.delete("/api/inventory/items/:id", requireModule("inventory"), deleteGuard("item"), async (req, res) => {
    await storage.deleteInventoryItem(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Inventory: Stock Ledger & Adjustments ----------
  app.get("/api/inventory/stock-ledger", requireModule("inventory"), async (req, res) => {
    const itemId = req.query.itemId ? Number(req.query.itemId) : undefined;
    const storeId = req.query.storeId ? Number(req.query.storeId) : undefined;
    res.json(inMyStores(req, await storage.listStockLedger({ itemId, storeId })));
  });
  app.post("/api/inventory/stock-adjustments", requireModule("inventory"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { itemId, storeId, direction, quantity, notes } = req.body as {
        itemId: number; storeId: number; direction: "in" | "out"; quantity: number; notes?: string;
      };
      if (!itemId || !storeId || (direction !== "in" && direction !== "out") || !quantity || quantity <= 0) {
        return res.status(400).json({ error: "itemId, storeId, direction (in/out), and a positive quantity are required" });
      }
      const item = (await storage.listInventoryItems()).find((i) => i.id === Number(itemId)), store = (await storage.listStores()).find((x) => x.id === Number(storeId));
      if (!item || !store) return res.status(400).json({ error: "Choose the item and the store." });
      const [{ b }] = await sql`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0)::float8 AS b FROM stock_ledger WHERE item_id = ${item.id} AND store_id = ${store.id}` as any[];
      if (direction === "out" && quantity > Number(b) + 0.0001) return res.status(400).json({ error: `Cannot adjust out ${quantity}. Only ${b} in stock.` });
      const value = Math.round(quantity * (Number(item.lastUnitCost) || 0) * 100) / 100, unit = item.unitOfMeasure;
      if (value && !item.glAssetAccountId) return res.status(400).json({ error: `${item.name} has no stock account. Choose one under GL mapping on its item card.` });
      const send = await prepareChange(req, { type: "stock_adjustment", amount: value, target: `stock:${item.id}:${store.id}`, title: `${item.name}, ${quantity} ${unit} ${direction} at ${store.name}`, page: "/inventory/adjustment",
        payload: { itemId: item.id, storeId: store.id, direction, quantity: Number(quantity), notes: notes ?? "" },
        lines: [{ label: "In stock", from: `${b} ${unit}`, to: `${Math.round((Number(b) + (direction === "in" ? 1 : -1) * quantity) * 10000) / 10000} ${unit}` }, { label: "Value", to: `KES ${value.toLocaleString("en-KE")}` }, ...(notes ? [{ label: "Reason", to: notes }] : [])] });
      res.status(201).json({ ...(await send()), value });
    } catch (err: any) { res.status(err?.status ?? 400).json({ error: err?.message ?? "Failed to record stock adjustment" }); }
  });

  // ---------- Purchasing: Suppliers (master data) ----------
  registerSupplierPriceRoutes(app); // prices from several suppliers on one requisition
  registerSupplierRoutes(app); // list, add, change, delete and the supplier card

  // ---------- Purchasing: Purchase Requisitions ----------
  /** Each line has its own type. A line sent without one takes the type sent for the whole requisition. */
  const readPrLines = (lines: any[], type?: unknown) => lines.map((l) => {
    if (l?.type != null && !(PR_TYPES as readonly string[]).includes(l.type)) throw new Error("Choose S (stock) or D (direct expense) for each line");
    return insertPurchaseRequisitionLineSchema.omit({ requisitionId: true }).parse({ ...l, type: lineType(l?.type ?? type) });
  });
  app.get("/api/purchasing/requisitions", requireModule("purchasing"), async (_req, res) => {
    res.json(await storage.listPurchaseRequisitions());
  });
  app.get("/api/purchasing/requisitions/:id/lines", requireModule("purchasing"), async (req, res) => {
    res.json(await storage.getPurchaseRequisitionLines(Number(req.params.id)));
  });
  app.post("/api/purchasing/requisitions", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { lines, ...body } = req.body as { lines: any[] } & Record<string, any>;
      if (!Array.isArray(lines) || lines.length === 0) return res.status(400).json({ error: "At least one requisition line is required" });
      const data = insertPurchaseRequisitionSchema.pick({ purpose: true, department: true }).parse(body);
      const parsedLines = readPrLines(lines, body.type);
      const created = await storage.createPurchaseRequisition(
        { ...data, requestedBy: user.fullName ?? user.username, createdAt: Date.now(), status: "draft" } as any,
        parsedLines as any,
      );
      res.status(201).json(created);
    } catch (err: any) { err?.issues ? handleZodError(res, err) : res.status(400).json({ error: err?.message ?? "Failed to save the requisition" }); }
  });
  app.patch("/api/purchasing/requisitions/:id", requireModule("purchasing"), async (req, res) => {
    try {
      const { lines, ...body } = req.body as { lines?: any[] } & Record<string, any>;
      // Status and sign-off are set only by the submit, review, approve, change and cancel steps.
      const data = insertPurchaseRequisitionSchema.pick({ purpose: true, department: true }).partial().parse(body);
      const parsedLines = Array.isArray(lines) ? readPrLines(lines, body.type ?? (await storage.getPurchaseRequisition(Number(req.params.id)))?.type) : undefined;
      const updated = await storage.updatePurchaseRequisition(Number(req.params.id), data, parsedLines as any);
      if (!updated) return res.status(404).json({ error: "Purchase requisition not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to update purchase requisition" }); }
  });
  app.post("/api/purchasing/requisitions/:id/change", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user, by = user.fullName ?? user.username;
      const { lines, reason, purpose, department } = req.body as Record<string, any>;
      if (!String(reason ?? "").trim()) return res.status(400).json({ error: "Give the reason for the change" });
      if (!String(purpose ?? "").trim()) return res.status(400).json({ error: "Enter the purpose" });
      if (!Array.isArray(lines) || !lines.length) return res.status(400).json({ error: "At least one requisition line is required" });
      const parsed = readPrLines(lines, req.body.type ?? (await storage.getPurchaseRequisition(Number(req.params.id)))?.type);
      if (parsed.some((l) => !(l.quantity > 0) || !((l.estimatedUnitCost ?? 0) >= 0))) return res.status(400).json({ error: "Enter a quantity above zero on every line" });
      const done = await storage.changePurchaseRequisition(Number(req.params.id), by, String(reason).trim().slice(0, 300), { purpose: String(purpose).trim(), department: String(department ?? "").trim() || null }, parsed as any);
      if (!done) return res.status(404).json({ error: "Purchase requisition not found" });
      res.json(done.requisition);
      const { requisition: pr, order: po } = done, note = { category: "approval" as const, linkPath: "/purchasing/orders", title: `${po.poNumber} is on hold`, body: `${pr.prNumber} was changed by ${by}: ${String(reason).trim()}. Nothing can be received until it is approved again.` };
      void (async () => {
        await notifyApproversOfSubmission({ storage, settings: await storage.getSettings(), origin: buildOriginFromRequest(req) }, { doc: pr, docType: "Changed purchase requisition", docNumber: pr.prNumber, requestedBy: by, purpose: `${reason}. ${po.poNumber} is on hold`, linkPath: "/purchasing" });
        await officeAlert("purchasing", note, { excludeUserId: user.id, base: buildOriginFromRequest(req) });
        if (pr.requestedBy !== by) await notifyUserByFullName(pr.requestedBy, note);
      })().catch((e) => console.error("[requisition change] notify:", e));
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to change purchase requisition" }); }
  });
  app.post("/api/purchasing/requisitions/:id/submit", requireModule("purchasing"), async (req, res) => {
    try {
      const updated = await storage.submitPurchaseRequisition(Number(req.params.id));
      if (!updated) return res.status(404).json({ error: "Purchase requisition not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyApproversOfSubmission({ storage, settings, origin: buildOriginFromRequest(req) }, {
          doc: updated, docType: "Purchase Requisition", docNumber: updated.prNumber,
          requestedBy: updated.requestedBy, purpose: updated.purpose, linkPath: "/purchasing",
        });
      } catch (notifyErr) { console.error("Failed to send PR submission notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to submit purchase requisition" }); }
  });
  app.post("/api/purchasing/requisitions/:id/review", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.reviewPurchaseRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Purchase requisition not found" });
      res.json(updated);
      if (updated.status === "pending_approval") void (async () => notifyApproversOfSubmission({ storage, settings: await storage.getSettings(), origin: buildOriginFromRequest(req) }, {
        doc: updated, docType: "Purchase Requisition", docNumber: updated.prNumber, requestedBy: updated.requestedBy, purpose: updated.purpose, linkPath: "/purchasing",
      }))().catch((e) => console.error("[approvals] next approver:", e));
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to review purchase requisition" }); }
  });
  app.post("/api/purchasing/requisitions/:id/approve", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { supplierId, payableAccountId, expenseAccountId, accounts } = req.body as { supplierId: number; payableAccountId: number; expenseAccountId?: number; accounts?: Record<string, number> };
      if (!supplierId || !payableAccountId) return res.status(400).json({ error: "supplierId and payableAccountId are required" });
      const expectedDate = await deliveryDate(req.body.expectedDate, supplierId);
      const pick = await chosenPrices(Number(req.params.id), Number(supplierId), req.body);
      const result = await storage.approvePurchaseRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username, { supplierId, payableAccountId, accounts, expenseAccountId: expenseAccountId ?? null, expectedDate, prices: pick.prices, choiceNote: pick.note });
      res.json(result);
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Purchase Requisition", docNumber: result.requisition.prNumber, requestedBy: result.requisition.requestedBy,
          decision: "approved", decidedBy: user.fullName ?? user.username, linkPath: "/purchasing",
        });
      } catch (notifyErr) { console.error("Failed to send PR approval notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to approve purchase requisition" }); }
  });
  app.post("/api/purchasing/requisitions/:id/reject", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A rejection reason is required" });
      const updated = await storage.rejectPurchaseRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, reason);
      if (!updated) return res.status(404).json({ error: "Purchase requisition not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Purchase Requisition", docNumber: updated.prNumber, requestedBy: updated.requestedBy,
          decision: "rejected", decidedBy: user.fullName ?? user.username, reason, linkPath: "/purchasing",
        });
      } catch (notifyErr) { console.error("Failed to send PR rejection notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to reject purchase requisition" }); }
  });
  app.post("/api/purchasing/requisitions/:id/cancel", requireModule("purchasing"), async (req, res) => {
    try {
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A cancellation reason is required" });
      const updated = await storage.cancelPurchaseRequisition(Number(req.params.id), reason);
      if (!updated) return res.status(404).json({ error: "Purchase requisition not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to cancel purchase requisition" }); }
  });

  // ---------- Purchasing: Purchase Orders ----------
  registerReturnRoutes(app);
  registerOrderRoutes(app); // the list, cancelling and goods receipts
  app.get("/api/purchasing/orders/:id/lines", requireModule("purchasing"), async (req, res) => {
    res.json(await storage.getPurchaseOrderLines(Number(req.params.id)));
  });
  // Orders are only made by approving a requisition, and changed through it.
  app.post("/api/purchasing/orders", requireModule("purchasing"), (_req, res) => { res.status(409).json({ error: PO_NEEDS_PR }); });
  app.post("/api/purchasing/orders/:id/submit", requireModule("purchasing"), async (req, res) => {
    try {
      const updated = await storage.submitPurchaseOrder(Number(req.params.id));
      if (!updated) return res.status(404).json({ error: "Purchase order not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyApproversOfSubmission({ storage, settings, origin: buildOriginFromRequest(req) }, {
          doc: updated, docType: "Purchase Order", docNumber: updated.poNumber,
          requestedBy: updated.createdBy, purpose: updated.notes, linkPath: "/purchasing/orders",
        });
      } catch (notifyErr) { console.error("Failed to send PO submission notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to submit purchase order" }); }
  });
  app.post("/api/purchasing/orders/:id/review", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.reviewPurchaseOrder(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Purchase order not found" });
      res.json(updated);
      if (updated.status === "pending_approval") void (async () => notifyApproversOfSubmission({ storage, settings: await storage.getSettings(), origin: buildOriginFromRequest(req) }, {
        doc: updated, docType: "Purchase Order", docNumber: updated.poNumber, requestedBy: updated.createdBy, purpose: updated.notes, linkPath: "/purchasing/orders",
      }))().catch((e) => console.error("[approvals] next approver:", e));
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to review purchase order" }); }
  });
  app.post("/api/purchasing/orders/:id/approve", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.approvePurchaseOrder(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Purchase order not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Purchase Order", docNumber: updated.poNumber, requestedBy: updated.createdBy,
          decision: "approved", decidedBy: user.fullName ?? user.username, linkPath: "/purchasing/orders",
        });
      } catch (notifyErr) { console.error("Failed to send PO approval notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to approve purchase order" }); }
  });
  app.post("/api/purchasing/orders/:id/reject", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A rejection reason is required" });
      const updated = await storage.rejectPurchaseOrder(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, reason);
      if (!updated) return res.status(404).json({ error: "Purchase order not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Purchase Order", docNumber: updated.poNumber, requestedBy: updated.createdBy,
          decision: "rejected", decidedBy: user.fullName ?? user.username, reason, linkPath: "/purchasing/orders",
        });
      } catch (notifyErr) { console.error("Failed to send PO rejection notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to reject purchase order" }); }
  });
  app.post("/api/purchasing/orders/:id/receive", requireModule("purchasing"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { storeId, lines, notes } = req.body as { storeId?: number; lines: { poLineId: number; quantityReceived: number; unitCost: number }[]; notes?: string };
      if (!Array.isArray(lines) || lines.length === 0) return res.status(400).json({ error: "Enter the quantity received on at least one line" });
      const grn = await storage.receiveGoods(Number(req.params.id), { storeId, receivedBy: user.fullName ?? user.username, lines, notes });
      res.status(201).json(grn);
      void recheckBills(Number(req.params.id), buildOriginFromRequest(req));
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to receive goods" }); }
  });
  // ---------- Internal Requisitions ----------
  // What the requester fills in. Status and sign-off are set only by the submit, review, approve and issue steps.
  const irDetails = insertInternalRequisitionSchema.omit({ irNumber: true, requestedBy: true, createdAt: true, status: true, approvalRuleId: true, reviewedBy: true, reviewedAt: true, approvedBy: true, approvedAt: true, rejectedReason: true, cancelReason: true });
  app.get("/api/internal-requisitions", requireModule("internal-requisitions"), async (req, res) => {
    const out = await sql`SELECT requisition_id AS id, SUM(quantity_issued - quantity_returned)::float8 AS q FROM internal_requisition_lines GROUP BY 1` as any[];
    const left = new Map(out.map((r) => [r.id, r.q]));
    const slips = new Map((await sql`SELECT DISTINCT ON (requisition_id) requisition_id, id, slip_number FROM picking_slips ORDER BY requisition_id, id DESC` as any[]).map((s) => [s.requisition_id, s]));
    res.json(inMyStores(req, await storage.listInternalRequisitions()).map((r) => ({ ...r, onLoan: r.type === "loan" && r.status === "issued" ? left.get(r.id) ?? 0 : 0, daysLeft: r.returnBy ? daysTo(r.returnBy) : null, slipId: slips.get(r.id)?.id ?? null, slipNumber: slips.get(r.id)?.slip_number ?? null })));
  });
  registerLoanRoutes(app);
  // What each store can still issue, for the lines of a new requisition.
  app.get("/api/internal-requisitions/available", requireModule("internal-requisitions"), async (req, res) => {
    try { res.json(inMyStores(req, await availableStock())); } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load available stock" }); }
  });
  app.get("/api/internal-requisitions/:id/lines", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const id = Number(req.params.id), [r, lines, stock] = await Promise.all([storage.getInternalRequisition(id), storage.getInternalRequisitionLines(id), availableStock(id)]);
      res.json(lines.map((l) => ({ ...l, stock: stock.find((x) => x.storeId === r?.storeId && x.itemId === l.itemId) ?? { storeId: r?.storeId ?? 0, itemId: l.itemId, inStock: 0, booked: 0, shop: 0, available: 0 } })));
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to load requisition lines" }); }
  });
  app.post("/api/internal-requisitions", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { lines, ...body } = req.body as { lines: any[] } & Record<string, any>;
      if (!Array.isArray(lines) || lines.length === 0) return res.status(400).json({ error: "At least one requisition line is required" });
      if (body.type && !(IR_TYPES as readonly string[]).includes(body.type)) return res.status(400).json({ error: "Invalid requisition type" });
      const data = irDetails.parse(body);
      if (data.type === "permanent" && !data.expenseAccountId) return res.status(400).json({ error: "expenseAccountId is required for a permanent internal requisition" });
      const parsedLines = lines.map((l) => insertInternalRequisitionLineSchema.omit({ requisitionId: true, quantityIssued: true, quantityReturned: true }).parse(l));
      const created = await storage.createInternalRequisition(
        { ...data, requestedBy: user.fullName ?? user.username, createdAt: Date.now(), status: "draft" } as any,
        parsedLines as any,
      );
      res.status(201).json(created);
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/internal-requisitions/:id", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const { lines, ...body } = req.body as { lines?: any[] } & Record<string, any>;
      const data = irDetails.partial().parse(body);
      const parsedLines = Array.isArray(lines) ? lines.map((l) => insertInternalRequisitionLineSchema.omit({ requisitionId: true, quantityIssued: true, quantityReturned: true }).parse(l)) : undefined;
      const updated = await storage.updateInternalRequisition(Number(req.params.id), data, parsedLines as any);
      if (!updated) return res.status(404).json({ error: "Internal requisition not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to update internal requisition" }); }
  });
  app.post("/api/internal-requisitions/:id/submit", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const updated = await storage.submitInternalRequisition(Number(req.params.id));
      if (!updated) return res.status(404).json({ error: "Internal requisition not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyApproversOfSubmission({ storage, settings, origin: buildOriginFromRequest(req) }, {
          doc: updated, docType: "Internal Requisition", docNumber: updated.irNumber,
          requestedBy: updated.requestedBy, purpose: updated.returnBy ? `${updated.purpose} (loan, return by ${loanDate(updated.returnBy)})` : updated.purpose, linkPath: "/internal-requisitions",
        });
      } catch (notifyErr) { console.error("Failed to send IR submission notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to submit internal requisition" }); }
  });
  app.post("/api/internal-requisitions/:id/review", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.reviewInternalRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Internal requisition not found" });
      res.json(updated);
      if (updated.status === "pending_approval") void (async () => notifyApproversOfSubmission({ storage, settings: await storage.getSettings(), origin: buildOriginFromRequest(req) }, {
        doc: updated, docType: "Internal Requisition", docNumber: updated.irNumber, requestedBy: updated.requestedBy, purpose: updated.purpose, linkPath: "/internal-requisitions",
      }))().catch((e) => console.error("[approvals] next approver:", e));
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to review internal requisition" }); }
  });
  app.post("/api/internal-requisitions/:id/approve", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.approveInternalRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Internal requisition not found" });
      res.json(updated);
      void sendSlip(updated.id, buildOriginFromRequest(req));
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Internal Requisition", docNumber: updated.irNumber, requestedBy: updated.requestedBy,
          decision: "approved", decidedBy: user.fullName ?? user.username, linkPath: "/internal-requisitions",
        });
      } catch (notifyErr) { console.error("Failed to send IR approval notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to approve internal requisition" }); }
  });
  app.post("/api/internal-requisitions/:id/reject", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A rejection reason is required" });
      const updated = await storage.rejectInternalRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, reason);
      if (!updated) return res.status(404).json({ error: "Internal requisition not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Internal Requisition", docNumber: updated.irNumber, requestedBy: updated.requestedBy,
          decision: "rejected", decidedBy: user.fullName ?? user.username, reason, linkPath: "/internal-requisitions",
        });
      } catch (notifyErr) { console.error("Failed to send IR rejection notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to reject internal requisition" }); }
  });
  // Pages opened before picking slips existed still have this button.
  app.post("/api/internal-requisitions/:id/issue", requireModule("internal-requisitions"), (_req, res) => void res.status(409).json({ error: "Stock is now issued by posting the picking slip. Refresh the page and open Picking slips." }));
  registerPickingRoutes(app);
  registerStampRoutes(app);
  registerSignatureRoutes(app);
  registerStockTakeRoutes(app);
  app.post("/api/internal-requisition-lines/:lineId/return", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { quantityReturned, condition, notes } = req.body as { quantityReturned: number; condition?: string; notes?: string };
      if (!quantityReturned || quantityReturned <= 0) return res.status(400).json({ error: "A positive quantityReturned is required" });
      const result = await storage.returnLoanItem(Number(req.params.lineId), { quantityReturned, returnedBy: user.fullName ?? user.username, condition, notes });
      res.status(201).json(result);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to record loan return" }); }
  });
  app.post("/api/internal-requisitions/:id/cancel", requireModule("internal-requisitions"), async (req, res) => {
    try {
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A cancellation reason is required" });
      const updated = await storage.cancelInternalRequisition(Number(req.params.id), reason);
      if (!updated) return res.status(404).json({ error: "Internal requisition not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to cancel internal requisition" }); }
  });

  // ================= Phase 7: Temporary Labor Requisitions =================
  app.get("/api/temporary-labor-requisitions", requireModule("hr"), async (_req, res) => {
    res.json(await storage.listTemporaryLaborRequisitions());
  });
  app.get("/api/temporary-labor-requisitions/:id/lines", requireModule("hr"), async (req, res) => {
    res.json(await storage.getTemporaryLaborRequisitionLines(Number(req.params.id)));
  });
  app.post("/api/temporary-labor-requisitions", requireModule("hr"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { lines, ...body } = req.body as { lines: any[] } & Record<string, any>;
      if (!Array.isArray(lines) || lines.length === 0) return res.status(400).json({ error: "At least one role line is required" });
      for (const l of lines) {
        if (l.durationUnit && !(TLR_DURATION_UNITS as readonly string[]).includes(l.durationUnit)) return res.status(400).json({ error: "Invalid duration unit" });
      }
      const data = insertTemporaryLaborRequisitionSchema.omit({ tlrNumber: true, requestedBy: true, createdAt: true, status: true, approvalRuleId: true, reviewedBy: true, reviewedAt: true, approvedBy: true, approvedAt: true, rejectedReason: true, cancelReason: true }).parse(body);
      const parsedLines = lines.map((l) => insertTemporaryLaborRequisitionLineSchema.omit({ requisitionId: true }).parse(l));
      const created = await storage.createTemporaryLaborRequisition(
        { ...data, requestedBy: user.fullName ?? user.username, createdAt: Date.now(), status: "draft" } as any,
        parsedLines as any,
      );
      res.status(201).json(created);
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/temporary-labor-requisitions/:id", requireModule("hr"), async (req, res) => {
    try {
      const { lines, ...body } = req.body as { lines?: any[] } & Record<string, any>;
      const data = insertTemporaryLaborRequisitionSchema.omit({ tlrNumber: true, requestedBy: true, createdAt: true, status: true, approvalRuleId: true, reviewedBy: true, reviewedAt: true, approvedBy: true, approvedAt: true, rejectedReason: true, cancelReason: true }).partial().parse(body);
      const parsedLines = Array.isArray(lines) ? lines.map((l) => insertTemporaryLaborRequisitionLineSchema.omit({ requisitionId: true }).parse(l)) : undefined;
      const updated = await storage.updateTemporaryLaborRequisition(Number(req.params.id), data, parsedLines as any);
      if (!updated) return res.status(404).json({ error: "Temporary labor requisition not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to update temporary labor requisition" }); }
  });
  app.post("/api/temporary-labor-requisitions/:id/submit", requireModule("hr"), async (req, res) => {
    try {
      const updated = await storage.submitTemporaryLaborRequisition(Number(req.params.id));
      if (!updated) return res.status(404).json({ error: "Temporary labor requisition not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyApproversOfSubmission({ storage, settings, origin: buildOriginFromRequest(req) }, {
          doc: updated, docType: "Temporary Labor Requisition", docNumber: updated.tlrNumber,
          requestedBy: updated.requestedBy, purpose: updated.purpose, linkPath: "/temporary-labor-requisitions",
        });
      } catch (notifyErr) { console.error("Failed to send TLR submission notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to submit temporary labor requisition" }); }
  });
  app.post("/api/temporary-labor-requisitions/:id/review", requireModule("hr"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.reviewTemporaryLaborRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Temporary labor requisition not found" });
      res.json(updated);
      if (updated.status === "pending_approval") void (async () => notifyApproversOfSubmission({ storage, settings: await storage.getSettings(), origin: buildOriginFromRequest(req) }, {
        doc: updated, docType: "Temporary Labor Requisition", docNumber: updated.tlrNumber, requestedBy: updated.requestedBy, purpose: updated.purpose, linkPath: "/temporary-labor-requisitions",
      }))().catch((e) => console.error("[approvals] next approver:", e));
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to review temporary labor requisition" }); }
  });
  app.post("/api/temporary-labor-requisitions/:id/approve", requireModule("hr"), async (req, res) => {
    try {
      const user = (req as any).user;
      const result = await storage.approveTemporaryLaborRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      res.json(result.requisition);
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Temporary Labor Requisition", docNumber: result.requisition.tlrNumber, requestedBy: result.requisition.requestedBy,
          decision: "approved", decidedBy: user.fullName ?? user.username, linkPath: "/temporary-labor-requisitions",
        });
      } catch (notifyErr) { console.error("Failed to send TLR approval notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to approve temporary labor requisition" }); }
  });
  app.post("/api/temporary-labor-requisitions/:id/reject", requireModule("hr"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A rejection reason is required" });
      const updated = await storage.rejectTemporaryLaborRequisition(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, reason);
      if (!updated) return res.status(404).json({ error: "Temporary labor requisition not found" });
      res.json(updated);
      try {
        const settings = await storage.getSettings();
        await notifyRequesterOfDecision({ storage, settings, origin: buildOriginFromRequest(req) }, {
          docType: "Temporary Labor Requisition", docNumber: updated.tlrNumber, requestedBy: updated.requestedBy,
          decision: "rejected", decidedBy: user.fullName ?? user.username, reason, linkPath: "/temporary-labor-requisitions",
        });
      } catch (notifyErr) { console.error("Failed to send TLR rejection notification:", notifyErr); }
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to reject temporary labor requisition" }); }
  });
  app.post("/api/temporary-labor-requisitions/:id/cancel", requireModule("hr"), async (req, res) => {
    try {
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A cancellation reason is required" });
      const updated = await storage.cancelTemporaryLaborRequisition(Number(req.params.id), reason);
      if (!updated) return res.status(404).json({ error: "Temporary labor requisition not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to cancel temporary labor requisition" }); }
  });

  // ================= Phase 3: Accommodation guest ID capture =================
  app.get("/api/accommodation-bookings/:bookingId/identity-documents", requireModule("accommodation"), async (req, res) => {
    try {
      const docs = await storage.listGuestIdentityDocuments(Number(req.params.bookingId));
      res.json(docs);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to load identity documents" }); }
  });
  app.post("/api/accommodation-bookings/:bookingId/identity-documents", requireModule("accommodation"), async (req, res) => {
    try {
      const bookingId = Number(req.params.bookingId);
      const data = insertGuestIdentityDocumentSchema.omit({ createdAt: true, bookingId: true }).parse(req.body);
      if (!ID_DOCUMENT_TYPES.includes(data.idType as any)) {
        return res.status(400).json({ error: `idType must be one of: ${ID_DOCUMENT_TYPES.join(", ")}` });
      }
      if (!data.frontImageUrl.trim()) return res.status(400).json({ error: "Add a photo of the ID." });
      if (data.idType === "national_id" && !data.backImageUrl) {
        return res.status(400).json({ error: "backImageUrl is required for a national ID document." });
      }
      const doc = await storage.createGuestIdentityDocument({ ...data, bookingId });
      res.status(201).json(doc);
    } catch (err) { handleZodError(res, err); }
  });

  // ================= Phase 3: Tenants — Shops =================
  app.get("/api/shops", requireModule("tenants"), async (_req, res) => {
    res.json(await storage.listShops());
  });
  app.post("/api/shops", requireModule("tenants"), async (req, res) => {
    try {
      const data = insertShopSchema.omit({ createdAt: true }).parse(req.body);
      res.status(201).json(await storage.createShop(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/shops/:id", requireModule("tenants"), async (req, res) => {
    try {
      const data = insertShopSchema.omit({ createdAt: true }).partial().parse(req.body);
      const updated = await storage.updateShop(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Shop not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/shops/:id", requireModule("tenants"), async (req, res) => {
    try {
      await storage.deleteShop(Number(req.params.id));
      res.status(204).end();
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to delete shop" }); }
  });

  // ================= Phase 3: Tenants — Tenants =================
  app.get("/api/tenants-list", requireModule("tenants"), async (_req, res) => {
    res.json(await storage.listTenants());
  });
  app.post("/api/tenants-list", requireModule("tenants"), async (req, res) => {
    try {
      const data = insertTenantSchema.omit({ createdAt: true }).parse(req.body);
      res.status(201).json(await storage.createTenant(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/tenants-list/:id", requireModule("tenants"), async (req, res) => {
    try {
      const data = insertTenantSchema.omit({ createdAt: true }).partial().parse(req.body);
      const updated = await storage.updateTenant(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Tenant not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/tenants-list/:id", requireModule("tenants"), async (req, res) => {
    try {
      await storage.deleteTenant(Number(req.params.id));
      res.status(204).end();
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to delete tenant" }); }
  });

  // ================= Phase 3: Tenants — Leases =================
  app.get("/api/tenancy-leases", requireModule("tenants"), async (_req, res) => {
    res.json(await storage.listTenancyLeases());
  });
  app.post("/api/tenancy-leases", requireModule("tenants"), async (req, res) => {
    try {
      const data = insertTenancyLeaseSchema.omit({ createdAt: true }).parse(req.body);
      res.status(201).json(await storage.createTenancyLease({ ...data, status: "active" }));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/tenancy-leases/:id", requireModule("tenants"), async (req, res) => {
    try {
      const data = insertTenancyLeaseSchema.omit({ createdAt: true }).partial().parse(req.body);
      const lease = await storage.getTenancyLease(Number(req.params.id));
      if (!lease) return res.status(404).json({ error: "Lease not found" });
      // An ended lease is a closed record. A tenant who comes back gets a new lease.
      if (lease.status !== "active") return res.status(409).json({ error: "This lease has ended and can't be changed. Add a new lease if the tenant is back." });
      delete data.status; // a lease ends with End lease only
      if (data.shopId !== undefined && data.shopId !== lease.shopId) {
        const other = (await storage.listTenancyLeases()).find((l) => l.id !== lease.id && l.shopId === data.shopId && l.status === "active");
        if (other) return res.status(409).json({ error: "This shop already has an active lease. End it first." });
      }
      const send = await holdPrices(req, res, "lease", Number(req.params.id), data);
      const updated = Object.keys(data).length ? await storage.updateTenancyLease(Number(req.params.id), data) : lease;
      if (!updated) return res.status(404).json({ error: "Lease not found" });
      await send();
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.post("/api/tenancy-leases/:id/end", requireModule("tenants"), async (req, res) => {
    try {
      if ((await storage.getTenancyLease(Number(req.params.id)))?.status === "ended") return res.status(409).json({ error: "This lease has already ended." });
      const updated = await storage.endTenancyLease(Number(req.params.id));
      if (!updated) return res.status(404).json({ error: "Lease not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to end lease" }); }
  });

  // ================= Phase 3: Tenants — Meter Readings =================
  app.get("/api/meter-readings", requireModule("tenants"), async (req, res) => {
    const leaseId = req.query.leaseId ? Number(req.query.leaseId) : undefined;
    res.json(await storage.listMeterReadings(leaseId));
  });
  app.post("/api/meter-readings", requireModule("tenants"), async (req, res) => {
    try {
      // Same rules as Meter Readings: previous reading carries forward, start only for a meter's first reading,
      // readings in date order, no edits once invoiced. Electricity is invoiced separately after the review window.
      const data = insertMeterReadingSchema.omit({ createdAt: true, consumption: true, amount: true, recordedBy: true }).partial({ startReading: true }).parse(req.body);
      const user = (req as any).user;
      const r = await saveElectricityReadings({ month: data.periodMonth, readings: [{ leaseId: data.leaseId, currentReading: data.endReading, startReading: data.startReading ?? null, readingDate: data.readingDate }] }, user?.fullName ?? user?.username ?? "staff");
      if (r.errors.length) return res.status(400).json({ error: r.errors[0].error });
      res.status(201).json({ ok: true });
    } catch (err) { handleZodError(res, err); }
  });

  // ================= Phase 3: Tenants — Rent Invoices =================
  app.get("/api/rent-invoices", requireModule("tenants"), async (req, res) => {
    const leaseId = req.query.leaseId ? Number(req.query.leaseId) : undefined;
    res.json(await storage.listRentInvoices(leaseId));
  });
  app.get("/api/rent-invoices/:id", requireModule("tenants"), async (req, res) => {
    const invoice = await storage.getRentInvoice(Number(req.params.id));
    if (!invoice) return res.status(404).json({ error: "Rent invoice not found" });
    res.json(invoice);
  });
  // Ad-hoc single-lease invoice generation (e.g. staff wants this period's invoice right now,
  // instead of waiting for the hourly billing cycle in server/billing.ts to pick it up).
  app.post("/api/rent-invoices/generate", requireModule("tenants"), async (req, res) => {
    try {
      const { leaseId, periodMonth } = req.body as { leaseId?: number; periodMonth?: string };
      if (!leaseId || !periodMonth || !/^\d{4}-\d{2}$/.test(periodMonth)) {
        return res.status(400).json({ error: "leaseId and periodMonth (YYYY-MM) are required." });
      }
      const user = (req as any).user;
      const invoice = await storage.createRentInvoiceForPeriod(leaseId, periodMonth, user.fullName ?? user.username);
      const lease = await storage.getTenancyLease(leaseId);
      const tenant = lease ? await storage.getTenant(lease.tenantId) : undefined;
      const shop = lease ? await storage.getShop(lease.shopId) : undefined;
      const lineItems = [
        { label: `Shop ${shop?.shopNumber ?? leaseId} rent — ${periodMonth}`, amount: invoice.rentAmount },
        ...(invoice.electricityAmount > 0 ? [{ label: "Electricity", detail: `${periodMonth} consumption`, amount: invoice.electricityAmount }] : []),
      ];
      const doc = await issueDocument(storage, {
        docType: "invoice",
        category: "tenancy",
        sourceId: invoice.id,
        customDocNumber: invoice.invoiceNumber,
        recipientName: tenant?.name ?? "Tenant",
        recipientEmail: tenant?.email ?? null,
        issueDate: formatDate(),
        lineItems,
        totalAmount: invoice.totalAmount,
        amountPaid: 0,
        balance: invoice.totalAmount,
        notes: `Due ${invoice.dueDate}`,
      });
      res.status(201).json({ ...invoice, _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to generate rent invoice" }); }
  });
  app.get("/api/rent-invoices/:id/payments", requireModule("tenants"), async (req, res) => {
    res.json(await storage.listRentInvoicePayments(Number(req.params.id)));
  });
  app.post("/api/rent-invoices/:id/payments", requireModule("tenants"), async (req, res) => {
    try {
      const invoiceId = Number(req.params.id);
      const { amount, bankAccountId, paymentMethod, paymentReference } = req.body as { amount?: number; bankAccountId?: number; paymentMethod?: string; paymentReference?: string };
      if (!amount || amount <= 0) return res.status(400).json({ error: "A positive amount is required." });
      if (!bankAccountId) return res.status(400).json({ error: "bankAccountId is required." });
      const user = (req as any).user;
      const payment = await storage.recordRentInvoicePayment(invoiceId, { amount, bankAccountId, paymentMethod, paymentReference, recordedBy: user.fullName ?? user.username });
      const invoice = await storage.getRentInvoice(invoiceId);
      let docResult: any = null;
      if (invoice) {
        const lease = await storage.getTenancyLease(invoice.leaseId);
        const tenant = lease ? await storage.getTenant(lease.tenantId) : undefined;
        const shop = lease ? await storage.getShop(lease.shopId) : undefined;
        const doc = await issueDocument(storage, {
          docType: "receipt",
          category: "tenancy",
          serviceLabel: invoice.invoiceKind === "electricity" ? "Tenancy (Electricity)" : undefined,
          sourceId: invoice.id,
          customDocNumber: invoice.invoiceNumber,
          recipientName: tenant?.name ?? "Tenant",
          recipientEmail: tenant?.email ?? null,
          issueDate: formatDate(),
          lineItems: [{ label: `Shop ${shop?.shopNumber ?? invoice.leaseId} ${invoice.invoiceKind === "electricity" ? "electricity" : "rent"} — payment received`, amount }],
          totalAmount: invoice.totalAmount,
          amountPaid: invoice.amountPaid,
          balance: invoice.totalAmount - invoice.amountPaid,
          paymentAmount: amount,
          paymentMethod,
          paymentReference,
        });
        docResult = { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken };
      }
      res.status(201).json({ ...payment, _document: docResult });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to record payment" }); }
  });
  app.post("/api/rent-invoices/:id/cancel", requireModule("tenants"), async (req, res) => {
    try {
      const { reason } = req.body as { reason?: string };
      if (!reason) return res.status(400).json({ error: "A cancellation reason is required." });
      const updated = await storage.cancelRentInvoice(Number(req.params.id), reason);
      if (!updated) return res.status(404).json({ error: "Rent invoice not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to cancel rent invoice" }); }
  });
  // Re-sends the current invoice email/PDF on demand (same document trail as creation —
  // shows up as a fresh row in Invoices & Receipts, and refreshes the WhatsApp PDF link).
  app.post("/api/rent-invoices/:id/resend", requireModule("tenants"), async (req, res) => {
    try {
      const invoice = await storage.getRentInvoice(Number(req.params.id));
      if (!invoice) return res.status(404).json({ error: "Rent invoice not found" });
      if (invoice.status === "paid") return res.status(409).json({ error: PAID_RESEND });
      if (invoice.status === "cancelled") return res.status(409).json({ error: "This invoice is cancelled, so it can't be sent." });
      const lease = await storage.getTenancyLease(invoice.leaseId);
      const tenant = lease ? await storage.getTenant(lease.tenantId) : undefined;
      const shop = lease ? await storage.getShop(lease.shopId) : undefined;
      const lineItems = invoice.invoiceKind === "electricity"
        ? [{ label: `Shop ${shop?.shopNumber ?? invoice.leaseId} electricity — ${invoice.periodMonth}`, amount: invoice.electricityAmount }]
        : [
          { label: `Shop ${shop?.shopNumber ?? invoice.leaseId} rent — ${invoice.periodMonth}`, amount: invoice.rentAmount },
          ...(invoice.electricityAmount > 0 ? [{ label: "Electricity", detail: `${invoice.periodMonth} consumption`, amount: invoice.electricityAmount }] : []),
        ];
      const doc = await issueDocument(storage, {
        docType: "invoice",
        category: "tenancy",
        serviceLabel: invoice.invoiceKind === "electricity" ? "Tenancy (Electricity)" : undefined,
        sourceId: invoice.id,
        customDocNumber: invoice.invoiceNumber,
        recipientName: tenant?.name ?? "Tenant",
        recipientEmail: tenant?.email ?? null,
        issueDate: formatDate(),
        lineItems,
        totalAmount: invoice.totalAmount,
        amountPaid: invoice.amountPaid,
        balance: invoice.totalAmount - invoice.amountPaid,
        notes: `Due ${invoice.dueDate}`,
      });
      res.status(201).json({ status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken });
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to resend invoice" }); }
  });

  // ================= Phase 3: F&B Costing — Recipes =================
  async function computeRecipeCost(recipe: { laborCostPercent: number; targetMarginPercent: number }, ingredients: { quantityPerServing: number; inventoryItemId: number }[]) {
    let ingredientCostPerServing = 0;
    for (const ing of ingredients) {
      const item = await storage.getInventoryItem(ing.inventoryItemId);
      ingredientCostPerServing += ing.quantityPerServing * (item?.lastUnitCost ?? 0);
    }
    const laborCostPerServing = ingredientCostPerServing * (recipe.laborCostPercent / 100);
    const costPerServing = laborCostPerServing + ingredientCostPerServing;
    const marginFraction = Math.min(0.99, Math.max(0, recipe.targetMarginPercent / 100));
    const suggestedPrice = marginFraction > 0 ? costPerServing / (1 - marginFraction) : costPerServing;
    return { costPerServing, suggestedPrice };
  }
  app.get("/api/recipes", requireModule("fnb-costing"), async (_req, res) => {
    const recipeList = await storage.listRecipes();
    const withCost = await Promise.all(recipeList.map(async (r) => {
      const ingredients = await storage.getRecipeIngredients(r.id);
      const cost = await computeRecipeCost(r, ingredients);
      return { ...r, ingredients, ...cost };
    }));
    res.json(withCost);
  });
  app.get("/api/recipes/:id", requireModule("fnb-costing"), async (req, res) => {
    const recipe = await storage.getRecipe(Number(req.params.id));
    if (!recipe) return res.status(404).json({ error: "Recipe not found" });
    const ingredients = await storage.getRecipeIngredients(recipe.id);
    const cost = await computeRecipeCost(recipe, ingredients);
    res.json({ ...recipe, ingredients, ...cost });
  });
  app.post("/api/recipes", requireModule("fnb-costing"), async (req, res) => {
    try {
      const { ingredients, ...rest } = req.body as any;
      const data = insertRecipeSchema.omit({ createdAt: true }).parse(rest);
      const parsedIngredients = z.array(insertRecipeIngredientSchema.omit({ recipeId: true })).parse(ingredients ?? []);
      const recipe = await storage.createRecipe(data, parsedIngredients);
      res.status(201).json(recipe);
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/recipes/:id", requireModule("fnb-costing"), async (req, res) => {
    try {
      const { ingredients, ...rest } = req.body as any;
      const data = insertRecipeSchema.omit({ createdAt: true }).partial().parse(rest);
      const parsedIngredients = ingredients !== undefined ? z.array(insertRecipeIngredientSchema.omit({ recipeId: true })).parse(ingredients) : undefined;
      const updated = await storage.updateRecipe(Number(req.params.id), data, parsedIngredients);
      if (!updated) return res.status(404).json({ error: "Recipe not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/recipes/:id", requireModule("fnb-costing"), async (req, res) => {
    await storage.deleteRecipe(Number(req.params.id));
    res.status(204).end();
  });


  // ---------- Attendance (Phase 4) ----------
  app.get("/api/attendance", requireModule("attendance"), async (req, res) => {
    const staffId = req.query.staffId ? Number(req.query.staffId) : undefined;
    const from = typeof req.query.from === "string" ? req.query.from : undefined;
    const to = typeof req.query.to === "string" ? req.query.to : undefined;
    res.json(await storage.listAttendanceRecords({ staffId, from, to }));
  });
  app.post("/api/attendance", requireModule("attendance"), async (req, res) => {
    try {
      const data = insertAttendanceRecordSchema.parse(req.body);
      res.status(201).json(await storage.upsertAttendanceRecord(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/attendance/:id", requireModule("attendance"), async (req, res) => {
    await storage.deleteAttendanceRecord(Number(req.params.id));
    res.status(204).end();
  });

  // ---------- Attendance bulk upload (Excel) ----------
  app.get("/api/attendance/bulk-import/template", requireModule("attendance"), async (_req, res) => {
    try {
      const workbook = await buildAttendanceTemplateWorkbook(storage);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="Chekata-Time-Attendance-Upload-Template.xlsx"`);
      await workbook.xlsx.write(res);
      res.end();
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Failed to generate the attendance upload template" });
    }
  });
  app.post("/api/attendance/bulk-import/preview", requireModule("attendance"), async (req, res) => {
    try {
      const { dataBase64 } = req.body as { dataBase64?: string };
      if (!dataBase64) return res.status(400).json({ error: "dataBase64 is required." });
      const commaIdx = dataBase64.indexOf(",");
      const raw = dataBase64.startsWith("data:") && commaIdx !== -1 ? dataBase64.slice(commaIdx + 1) : dataBase64;
      const buffer = Buffer.from(raw, "base64");
      const [staffList, leaveTypesList, shiftList] = await Promise.all([
        storage.listStaff(),
        storage.listLeaveTypes(),
        storage.getDefinitionListByKey("shift_code"),
      ]);
      const shiftCodeItems = shiftList ? await storage.listDefinitionListItems(shiftList.id) : [];
      const result = await parseAttendanceWorkbook(buffer, staffList, leaveTypesList, shiftCodeItems);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Failed to parse the uploaded file." });
    }
  });
  app.post("/api/attendance/bulk-import/commit", requireModule("attendance"), async (req, res) => {
    try {
      const { rows } = req.body as { rows?: Array<Record<string, any>> };
      if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ error: "No rows to import." });
      const recordedBy = (req.session as any)?.username ? String((req.session as any).username) : "bulk-upload";
      let created = 0;
      const failures: { rowNumber: number; error: string }[] = [];
      for (const row of rows) {
        try {
          if (Array.isArray(row.errors) && row.errors.length > 0) {
            failures.push({ rowNumber: row.rowNumber ?? -1, error: "Skipped — row still has validation errors." });
            continue;
          }
          if (!row.staffId || !row.date || !row.status) {
            failures.push({ rowNumber: row.rowNumber ?? -1, error: "Skipped — missing Employee ID, Date, or Status." });
            continue;
          }
          const data = insertAttendanceRecordSchema.parse({
            staffId: row.staffId,
            date: row.date,
            status: row.status,
            timeIn: row.timeIn || null,
            timeOut: row.timeOut || null,
            hoursWorked: row.hoursWorked ?? 0,
            notes: [row.notes, row.department ? `Dept/Loc (uploaded): ${row.department}` : null].filter(Boolean).join(" | ") || null,
            recordedBy,
            shiftCode: row.shiftCode || null,
            overtimeHours: row.overtimeHours ?? 0,
            leaveTypeId: row.leaveTypeId ?? null,
          });
          await storage.upsertAttendanceRecord(data);
          created += 1;
        } catch (err: any) {
          failures.push({ rowNumber: row.rowNumber ?? -1, error: err?.message ?? "Failed to save this row." });
        }
      }
      res.json({ created, failed: failures.length, failures });
    } catch (err: any) {
      res.status(500).json({ error: err?.message ?? "Failed to commit the attendance import." });
    }
  });

  // ---------- Leave (Phase 4) ----------
  app.get("/api/leave-types", requireModule("leave"), async (_req, res) => {
    res.json(await storage.listLeaveTypes());
  });
  app.post("/api/leave-types", requireModule("leave"), async (req, res) => {
    try {
      const data = insertLeaveTypeSchema.parse(req.body);
      res.status(201).json(await storage.createLeaveType(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/leave-types/:id", requireModule("leave"), async (req, res) => {
    try {
      const data = insertLeaveTypeSchema.partial().parse(req.body);
      const updated = await storage.updateLeaveType(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Leave type not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/leave-types/:id", requireModule("leave"), deleteGuard("leave type"), async (req, res) => {
    await storage.deleteLeaveType(Number(req.params.id));
    res.status(204).end();
  });

  app.get("/api/leave-requests/days-left", requireModule("leave"), async (req, res) => {
    try { res.json(await storage.leaveLeft({ staffId: Number(req.query.staffId), leaveTypeId: Number(req.query.leaveTypeId), year: Number(req.query.year) }, true)); } catch (err) { handleZodError(res, err); }
  });
  app.get("/api/leave-requests", requireModule("leave"), async (req, res) => {
    const staffId = req.query.staffId ? Number(req.query.staffId) : undefined;
    res.json(await storage.listLeaveRequests(staffId));
  });
  // The people the Approval Matrix names for this step are asked, by bell, phone alert and email.
  const askLeave = async (r: { staffId: number; approvalRuleId: number | null; status: string; days: number; startDate: string; endDate: string }, title: string) => {
    const [rule, staff] = await Promise.all([r.approvalRuleId ? storage.getApprovalMatrixRule(r.approvalRuleId) : undefined, storage.getStaff(r.staffId)]);
    await tellDeciders(rule, r.status === "pending_review" ? "review" : "approve", title, `${staff?.name ?? "Staff"}: ${r.days} day${r.days === 1 ? "" : "s"}, ${r.startDate} to ${r.endDate}.`, null, r.staffId);
  };
  // The staff member (if they sign in) and the leave office hear what was decided.
  const tellLeaveDecision = async (r: { staffId: number; status: string; startDate: string; endDate: string; rejectedReason?: string | null }, by?: number) => {
    const note = { category: "leave", title: `Leave ${r.status}`, body: `${r.startDate} → ${r.endDate}${r.status === "rejected" && r.rejectedReason ? ` · ${r.rejectedReason}` : ""}`, linkPath: "/leave" };
    const own = (await storage.listUsers()).filter((u: any) => u.active && u.staffId === r.staffId && u.id !== by).map((u: any) => u.id as number);
    await notifyUserIds(own, { ...note, title: `Your leave was ${r.status}` });
  };
  app.post("/api/leave-requests", requireModule("leave"), async (req, res) => {
    try {
      const data = insertLeaveRequestSchema.parse(req.body);
      const created = await storage.createLeaveRequest(data);
      res.status(201).json(created);
      void askLeave(created, created.status === "pending_review" ? "Leave request to review" : "Leave request to approve");
    } catch (err) { handleZodError(res, err); }
  });
  app.post("/api/leave-requests/:id/review", requireModule("leave"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.reviewLeaveRequest(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Leave request not found" });
      res.json(updated);
      void askLeave(updated, "Leave request reviewed, needs approval");
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to review leave request" }); }
  });
  app.post("/api/leave-requests/:id/approve", requireModule("leave"), async (req, res) => {
    try {
      const user = (req as any).user;
      const updated = await storage.decideLeaveRequest(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, "approved", user.fullName ?? user.username);
      if (!updated) return res.status(404).json({ error: "Leave request not found" });
      res.json(updated);
      void tellLeaveDecision(updated, (req as any).user?.id);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to approve leave request" }); }
  });
  app.post("/api/leave-requests/:id/reject", requireModule("leave"), async (req, res) => {
    try {
      const user = (req as any).user;
      const { reason } = req.body as { reason?: string };
      const updated = await storage.decideLeaveRequest(Number(req.params.id), { id: user.id, isAdmin: user.isAdmin }, "rejected", user.fullName ?? user.username, reason);
      if (!updated) return res.status(404).json({ error: "Leave request not found" });
      res.json(updated);
      void tellLeaveDecision(updated, (req as any).user?.id);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to reject leave request" }); }
  });
  app.post("/api/leave-requests/:id/cancel", requireModule("leave"), async (req, res) => {
    try {
      const { reason } = req.body as { reason?: string };
      const updated = await storage.cancelLeaveRequest(Number(req.params.id), reason ?? "");
      if (!updated) return res.status(404).json({ error: "Leave request not found" });
      res.json(updated);
      void tellLeaveDecision(updated, (req as any).user?.id);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to cancel leave request" }); }
  });

  app.get("/api/leave-balances", requireModule("leave"), async (req, res) => {
    const staffId = req.query.staffId ? Number(req.query.staffId) : undefined;
    const year = req.query.year ? Number(req.query.year) : undefined;
    res.json(await storage.listLeaveBalances(staffId, year));
  });
  app.post("/api/leave-balances", requireModule("leave"), async (req, res) => {
    try {
      const data = insertLeaveBalanceSchema.parse(req.body);
      res.status(201).json(await storage.upsertLeaveBalance(data));
    } catch (err) { handleZodError(res, err); }
  });

  // ---------- Payroll (Phase 4) ----------
  app.get("/api/payroll/statutory-rates", requireModule("payroll"), async (_req, res) => {
    res.json(await storage.listStatutoryRates());
  });
  app.patch("/api/payroll/statutory-rates/:id", requireModule("payroll"), async (req, res) => {
    try {
      const data = insertStatutoryRateTableSchema.partial().parse(req.body);
      const updated = await storage.updateStatutoryRate(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Statutory rate not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });

  app.get("/api/payroll/paye-bands", requireModule("payroll"), async (_req, res) => {
    res.json(await storage.listPayeBands());
  });
  app.post("/api/payroll/paye-bands", requireModule("payroll"), async (req, res) => {
    try {
      const data = insertPayeBandSchema.parse(req.body);
      res.status(201).json(await storage.createPayeBand(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/payroll/paye-bands/:id", requireModule("payroll"), async (req, res) => {
    try {
      const data = insertPayeBandSchema.partial().parse(req.body);
      const updated = await storage.updatePayeBand(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "PAYE band not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/payroll/paye-bands/:id", requireModule("payroll"), async (req, res) => {
    await storage.deletePayeBand(Number(req.params.id));
    res.status(204).end();
  });

  // Personal relief lives on the settings table but is editable from the
  // Payroll screen too (per Phase 4 decision #8), gated only by the payroll
  // module — no separate settings/admin access required.
  app.get("/api/payroll/personal-relief", requireModule("payroll"), async (_req, res) => {
    const settings = await storage.getSettings();
    res.json({ payePersonalRelief: settings.payePersonalRelief ?? 2400 });
  });
  app.patch("/api/payroll/personal-relief", requireModule("payroll"), async (req, res) => {
    const value = Number(req.body?.payePersonalRelief);
    if (!Number.isFinite(value) || value < 0) {
      res.status(400).json({ error: "payePersonalRelief must be a non-negative number." });
      return;
    }
    const updated = await storage.updateSettings({ payePersonalRelief: value });
    res.json({ payePersonalRelief: updated.payePersonalRelief });
  });

  // Each draft says which step it is at under the Approval Matrix, and whether this person can take it.
  const runStep = async (req: Request, run: { totalGross: number; status: string; createdBy: string; reviewedBy?: string | null }) => {
    if (run.status !== "draft") return { step: null, canDecide: false, needsRule: false };
    const rule = await storage.resolveApprovalRuleByAmount("payroll", run.totalGross), u = actor(req);
    const step = rule && !run.reviewedBy && (rule.reviewerUserId != null || !!rule.reviewerPosition?.trim()) ? "review" : "approve";
    const own = u.isAdmin ? false : await storage.assertNotOwnRequest(u, run.createdBy).then(() => false, () => true);
    return { step, needsRule: !rule, canDecide: !!rule && !own && await mayDecideRule(rule.id, step === "review" ? "pending_review" : "pending_approval", u) };
  };
  app.get("/api/payroll/runs", requireModule("payroll"), async (req, res) => {
    res.json(await Promise.all((await storage.listPayrollRuns()).map(async (r) => ({ ...r, ...(await runStep(req, r)) }))));
  });
  app.post("/api/payroll/runs", requireModule("payroll"), async (req, res) => {
    try {
      const { periodMonth, periodStart, periodEnd } = req.body as { periodMonth?: string; periodStart?: string; periodEnd?: string };
      if (!periodMonth || !periodStart || !periodEnd) return res.status(400).json({ error: "periodMonth, periodStart and periodEnd are required." });
      const createdBy = (req as any).user?.fullName ?? (req as any).user?.username ?? "system";
      const run = await storage.createPayrollRun(periodMonth, periodStart, periodEnd, createdBy);
      const rule = await storage.resolveApprovalRuleByAmount("payroll", run.totalGross), review = rule && (rule.reviewerUserId != null || rule.reviewerPosition?.trim());
      void tellDeciders(rule, review ? "review" : "approve", `Approval needed: ${run.runNumber}`, `Payroll for ${run.periodMonth}, KES ${run.totalGross.toLocaleString("en-KE")} gross, prepared by ${createdBy}.`, createdBy);
      res.status(201).json(run);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to create payroll run" }); }
  });
  app.get("/api/payroll/runs/:id", requireModule("payroll"), async (req, res) => {
    const run = await storage.getPayrollRun(Number(req.params.id));
    if (!run) return res.status(404).json({ error: "Payroll run not found" });
    res.json(run);
  });
  app.get("/api/payroll/runs/:id/lines", requireModule("payroll"), async (req, res) => {
    res.json(await storage.listPayrollLines(Number(req.params.id)));
  });
  app.post("/api/payroll/runs/:id/approve", requireModule("payroll"), async (req, res) => {
    try {
      const approvedBy = (req as any).user?.fullName ?? (req as any).user?.username ?? "system";
      const draft = await storage.getPayrollRun(Number(req.params.id));
      if (!draft) return res.status(404).json({ error: "Payroll run not found" });
      const rule = await mustHaveRule("payroll", draft.totalGross);
      if (draft.status === "draft" && !(draft as any).reviewedBy && (rule.reviewerUserId != null || rule.reviewerPosition?.trim())) return res.status(409).json({ error: "This pay run must be reviewed first." });
      await mustDecide(rule.id, "pending_approval", actor(req), "approve this pay run", draft.createdBy);
      const run = await storage.approvePayrollRun(draft.id, approvedBy);
      void officeAlert("payroll", { category: "payment", title: `Salaries to pay: ${run.runNumber}`, body: `${run.periodMonth} was approved by ${approvedBy}. Pay the staff, then record it with Pay salaries.`, linkPath: "/payroll" });
      const settings = await storage.getSettings();
      // Fire-and-forget-ish: we await it so the response reflects real send status, but a slow
      // email provider never blocks the ledger posting above, which has already committed.
      const payslipEmailSummary = await emailPayslipsForRun(storage, settings, run);
      res.json({ ...run, payslipEmailSummary });
    } catch (err: any) { res.status(err?.status ?? 400).json({ error: err?.message ?? "Failed to approve payroll run" }); }
  });
  app.post("/api/payroll/runs/:id/review", requireModule("payroll"), async (req, res) => {
    try {
      const run = await storage.getPayrollRun(Number(req.params.id)), by = (req as any).user?.fullName ?? (req as any).user?.username ?? "system";
      if (!run) return res.status(404).json({ error: "Payroll run not found" });
      if (run.status !== "draft" || (run as any).reviewedBy) return res.status(409).json({ error: "This pay run is not waiting for review." });
      const rule = await mustHaveRule("payroll", run.totalGross);
      if (rule.reviewerUserId == null && !rule.reviewerPosition?.trim()) return res.status(409).json({ error: "This pay run needs no review. It can be approved." });
      await mustDecide(rule.id, "pending_review", actor(req), "review this pay run", run.createdBy);
      await sql`UPDATE payroll_runs SET reviewed_by = ${by}, reviewed_at = ${Date.now()} WHERE id = ${run.id} AND status = 'draft'`;
      void tellDeciders(rule, "approve", `Approval needed: ${run.runNumber}`, `Payroll for ${run.periodMonth}, KES ${run.totalGross.toLocaleString("en-KE")} gross, reviewed by ${by}.`, run.createdBy);
      res.json(await storage.getPayrollRun(run.id));
    } catch (err: any) { res.status(err?.status ?? 400).json({ error: err?.message ?? "Failed to review payroll run" }); }
  });
  app.post("/api/payroll/runs/:id/cancel", requireModule("payroll"), async (req, res) => {
    try {
      const { reason } = req.body as { reason?: string };
      const updated = await storage.cancelPayrollRun(Number(req.params.id), String(reason ?? "").trim(), (req as any).user?.fullName ?? (req as any).user?.username ?? "system");
      if (!updated) return res.status(404).json({ error: "Payroll run not found" });
      res.json(updated);
    } catch (err: any) { res.status(400).json({ error: err?.message ?? "Failed to cancel payroll run" }); }
  });

  // Dedicated payslip PDF download — deliberately NOT routed through the generic
  // documents/issueDocument/public-token system (privacy-by-design; gated only by requireModule("payroll")).
  app.get("/api/payroll/lines/:id/payslip-pdf", requireModule("payroll"), async (req, res) => {
    try {
      const lineId = Number(req.params.id);
      const runs = await storage.listPayrollRuns();
      let line: Awaited<ReturnType<typeof storage.listPayrollLines>>[number] | undefined;
      let run: Awaited<ReturnType<typeof storage.getPayrollRun>> | undefined;
      for (const r of runs) {
        const lines = await storage.listPayrollLines(r.id);
        const found = lines.find((l) => l.id === lineId);
        if (found) { line = found; run = r; break; }
      }
      if (!line || !run) return res.status(404).json({ error: "Payslip not found" });
      const staffMember = await storage.getStaff(line.staffId);
      if (!staffMember) return res.status(404).json({ error: "Staff record not found" });
      const settings = await storage.getSettings();
      const [y, m] = run.periodMonth.split("-").map(Number);
      const periodLabel = y && m ? new Date(y, m - 1, 1).toLocaleDateString("en-KE", { month: "long", year: "numeric" }) : run.periodMonth;
      const pdf = await buildPayslipPdf(settings, {
        runNumber: run.runNumber,
        periodLabel,
        staffName: staffMember.name,
        staffRole: staffMember.role,
        staffDepartment: staffMember.department,
        employmentType: line.employmentType,
        daysOrHours: line.daysOrHours,
        nationalId: staffMember.nationalId,
        bankName: line.bankName,
        bankAccountNumber: line.bankAccountNumber,
        grossPay: line.grossPay,
        payeAmount: line.payeAmount,
        nssfEmployeeAmount: line.nssfEmployeeAmount,
        shifAmount: line.shifAmount,
        housingLevyEmployeeAmount: line.housingLevyEmployeeAmount,
        advanceRecovered: line.advanceRecovered,
        totalDeductions: line.totalDeductions,
        netPay: line.netPay,
        nssfEmployerAmount: line.nssfEmployerAmount,
        housingLevyEmployerAmount: line.housingLevyEmployerAmount,
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="Payslip-${run.runNumber}-${staffMember.name.replace(/\s+/g, "_")}.pdf"`);
      res.send(pdf);
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to generate payslip" }); }
  });

  // Bank-advice Excel export for a pay run (in scope for Phase 4).
  app.get("/api/payroll/runs/:id/bank-advice", requireModule("payroll"), async (req, res) => {
    try {
      const run = await storage.getPayrollRun(Number(req.params.id));
      if (!run) return res.status(404).json({ error: "Payroll run not found" });
      const lines = await storage.listPayrollLines(run.id);
      const staffList = await storage.listStaff();
      const staffMap = new Map(staffList.map((s) => [s.id, s]));

      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Bank Advice");
      sheet.columns = [
        { header: "Employee Name", key: "name", width: 28 },
        { header: "National ID", key: "nationalId", width: 16 },
        { header: "Bank Name", key: "bankName", width: 22 },
        { header: "Account Number", key: "accountNumber", width: 20 },
        { header: "Net Pay (KES)", key: "netPay", width: 16 },
      ];
      sheet.getRow(1).font = { bold: true };
      let totalNet = 0;
      for (const line of lines) {
        const s = staffMap.get(line.staffId);
        sheet.addRow({
          name: s?.name ?? `Staff #${line.staffId}`,
          nationalId: s?.nationalId ?? "",
          bankName: line.bankName ?? "",
          accountNumber: line.bankAccountNumber ?? "",
          netPay: line.netPay,
        });
        totalNet += line.netPay;
      }
      const totalRow = sheet.addRow({ name: "TOTAL", netPay: Math.round(totalNet * 100) / 100 });
      totalRow.font = { bold: true };
      sheet.getColumn("netPay").numFmt = "#,##0.00";

      const filename = `Bank-Advice-${run.runNumber}.xlsx`;
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      await workbook.xlsx.write(res);
      res.end();
    } catch (err: any) { res.status(500).json({ error: err?.message ?? "Failed to generate bank advice export" }); }
  });

  // ================= Phase 5: Budgeting =================
  app.get("/api/budget-lines", requireModule("budgeting"), async (req, res) => {
    const { from, to } = req.query as { from?: string; to?: string };
    res.json(await storage.listBudgetLines(from && to ? { from, to } : undefined));
  });
  app.post("/api/budget-lines", requireModule("budgeting"), async (req, res) => {
    try {
      const data = insertBudgetLineSchema.parse(req.body), locked = await lockedTarget({ month: data.month, stream: data.incomeStreamCode });
      if (locked) return res.status(409).json({ error: locked });
      res.status(201).json(await storage.upsertBudgetLine(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/budget-lines/:id", requireModule("budgeting"), async (req, res) => {
    const locked = await lockedTarget({ id: Number(req.params.id) });
    if (locked) return res.status(409).json({ error: locked });
    await storage.deleteBudgetLine(Number(req.params.id));
    res.status(204).end();
  });
  app.get("/api/budget-lines/variance", requireModule("budgeting"), async (req, res) => {
    const { from, to } = req.query as { from?: string; to?: string };
    if (!from || !to) return res.status(400).json({ error: "from and to (YYYY-MM) query params are required" });
    res.json(await storage.getBudgetVariance(from, to));
  });

  registerBudgetPlanRoutes(app); // versions built from planning assumptions, and budget against posted figures

  // ================= Phase 5: Assets =================
  app.get("/api/assets/gl-accounts", requireModule("assets"), async (_req, res) => {
    res.json(await storage.listChartOfAccounts());
  });
  app.get("/api/asset-categories", requireModule("assets"), async (_req, res) => {
    res.json(await storage.listAssetCategories());
  });
  app.post("/api/asset-categories", requireModule("assets"), async (req, res) => {
    try {
      const data = insertAssetCategorySchema.parse(req.body);
      res.status(201).json(await storage.createAssetCategory(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/asset-categories/:id", requireModule("assets"), async (req, res) => {
    try {
      const data = insertAssetCategorySchema.partial().parse(req.body);
      const updated = await storage.updateAssetCategory(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Asset category not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/asset-categories/:id", requireAdmin, deleteGuard("asset category"), async (req, res) => {
    await storage.deleteAssetCategory(Number(req.params.id));
    res.status(204).end();
  });

  app.get("/api/assets", requireModule("assets"), async (req, res) => {
    const { status, categoryId } = req.query as { status?: string; categoryId?: string };
    res.json(await storage.listAssets({ status, categoryId: categoryId ? Number(categoryId) : undefined }));
  });
  app.get("/api/assets/:id", requireModule("assets"), async (req, res) => {
    const row = await storage.getAsset(Number(req.params.id));
    if (!row) return res.status(404).json({ error: "Asset not found" });
    res.json(row);
  });
  app.post("/api/assets", requireModule("assets"), async (req, res) => {
    try {
      const data = insertAssetSchema.parse({ ...req.body, status: !req.body.status || req.body.status === "disposed" ? "active" : req.body.status });
      res.status(201).json(await storage.createAsset(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/assets/:id", requireModule("assets"), async (req, res) => {
    try {
      const data = insertAssetSchema.partial().parse(req.body);
      const cur = await storage.getAsset(Number(req.params.id));
      if (cur?.status === "disposed") return res.status(409).json({ error: "This asset is sold or written off, so it can't be changed. Put it back first." });
      if (data.status === "disposed") return res.status(400).json({ error: "Use Sell or write off, so the asset leaves the books in Finance too." });
      const updated = await storage.updateAsset(Number(req.params.id), data);
      if (!updated) return res.status(404).json({ error: "Asset not found" });
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/assets/:id", requireAdmin, deleteGuard("asset"), async (req, res) => {
    await storage.deleteAsset(Number(req.params.id));
    // Its maintenance history stays, just no longer attached to an asset.
    await sql`UPDATE maintenance_issues SET asset_id = NULL WHERE asset_id = ${Number(req.params.id)}`;
    res.status(204).end();
  });

  app.get("/api/assets/:id/depreciation-schedule", requireModule("assets"), async (req, res) => {
    res.json(await storage.listAssetDepreciationSchedules(Number(req.params.id)));
  });
  app.post("/api/assets/run-depreciation", requireModule("assets"), async (req, res) => {
    try {
      const schema = z.object({ periodMonth: z.string().regex(/^\d{4}-\d{2}$/, "periodMonth must be YYYY-MM") });
      const { periodMonth } = schema.parse(req.body);
      const currentUser = (req as any).user;
      const result = await storage.runDepreciationForPeriod(periodMonth, currentUser.fullName);
      res.status(201).json(result);
    } catch (err: any) {
      if (err instanceof z.ZodError) return handleZodError(res, err);
      res.status(400).json({ error: err?.message ?? "Failed to run depreciation" });
    }
  });

  // ---------- Water Sales ----------
  // Scoped rate-per-litre endpoint (bulk sales), gated only by the water-sales module —
  // NOT the generic /api/settings route, which additionally requires requireAdminUsername.
  // Anyone granted the Water Sales module checkbox can configure this without full admin access.
  app.get("/api/water-sales/rate", requireModule("water-sales"), async (_req, res) => {
    const settings = await storage.getSettings();
    res.json({ waterRatePerLitre: settings.waterRatePerLitre });
  });
  app.patch("/api/water-sales/rate", requireModule("water-sales"), async (req, res) => {
    try {
      const schema = z.object({ waterRatePerLitre: z.coerce.number().min(0, "Rate can't be negative") });
      const { waterRatePerLitre } = schema.parse(req.body);
      await (await holdPrices(req, res, "water", 1, { waterRatePerLitre }))();
      res.json({ waterRatePerLitre: (await storage.getSettings()).waterRatePerLitre });
    } catch (err) { handleZodError(res, err); }
  });

  app.get("/api/water-sales/bucket-prices", requireModule("water-sales"), async (_req, res) => {
    res.json(await storage.listWaterBucketPrices());
  });
  app.post("/api/water-sales/bucket-prices", requireModule("water-sales"), async (req, res) => {
    try {
      const data = insertWaterBucketPriceSchema.parse(req.body);
      res.status(201).json(await storage.createWaterBucketPrice(data));
    } catch (err) { handleZodError(res, err); }
  });
  app.patch("/api/water-sales/bucket-prices/:id", requireModule("water-sales"), async (req, res) => {
    try {
      const data = insertWaterBucketPriceSchema.partial().parse(req.body);
      const id = Number(req.params.id), send = await holdPrices(req, res, "bucket", id, data);
      const updated = Object.keys(data).length ? await storage.updateWaterBucketPrice(id, data) : (await storage.listWaterBucketPrices()).find((b) => b.id === id);
      if (!updated) return res.status(404).json({ error: "Bucket price not found" });
      await send();
      res.json(updated);
    } catch (err) { handleZodError(res, err); }
  });
  app.delete("/api/water-sales/bucket-prices/:id", requireModule("water-sales"), async (req, res) => {
    await storage.deleteWaterBucketPrice(Number(req.params.id));
    res.status(204).end();
  });

  app.get("/api/water-sales", requireModule("water-sales"), async (req, res) => {
    const { from, to } = req.query as { from?: string; to?: string };
    res.json(await storage.listWaterSales({ from, to }));
  });
  app.get("/api/water-sales/:id", requireModule("water-sales"), async (req, res) => {
    const row = await storage.getWaterSale(Number(req.params.id));
    if (!row) return res.status(404).json({ error: "Water sale not found" });
    res.json(row);
  });
  app.post("/api/water-sales", requireModule("water-sales"), async (req, res) => {
    try {
      const data = insertWaterSaleSchema.parse(req.body);
      const currentUser = (req as any).user;
      const sale = await storage.createWaterSale(data, currentUser?.fullName ?? "system");
      const label = sale.saleType === "bucket"
        ? `${sale.bucketCount} x ${sale.bucketSizeLitres}L bucket${(sale.bucketCount ?? 0) > 1 ? "s" : ""}`
        : `Bulk water \u2014 ${sale.litresSold.toFixed(1)}L (meter ${sale.meterStart} \u2192 ${sale.meterEnd})`;
      const doc = await issueDocument(storage, {
        docType: "receipt",
        category: "water",
        sourceId: sale.id,
        customDocNumber: sale.saleNumber,
        recipientName: sale.customerName,
        recipientEmail: sale.customerEmail,
        issueDate: formatDate(),
        lineItems: [{ label: "Water sale", detail: label, amount: sale.totalAmount }],
        totalAmount: sale.totalAmount,
        amountPaid: sale.totalAmount,
        balance: 0,
        paymentAmount: sale.totalAmount,
        paymentMethod: sale.paymentMethod,
        paymentReference: sale.paymentReference,
      });
      res.status(201).json({ ...sale, _document: { status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken } });
    } catch (err: any) {
      if (err instanceof z.ZodError) return handleZodError(res, err);
      res.status(400).json({ error: err?.message ?? "Failed to record water sale" });
    }
  });
  app.post("/api/water-sales/:id/credit-note", requireModule("water-sales"), async (req, res) => {
    try {
      const schema = z.object({ amount: z.number().positive(), reason: z.string().min(1) });
      const { amount, reason } = schema.parse(req.body);
      const id = Number(req.params.id);
      const sale = await storage.getWaterSale(id);
      if (!sale) return res.status(404).json({ error: "Water sale not found" });
      const settle = { category: "water", sourceId: id, due: amount, name: sale.customerName || "Walk-in customer", phone: sale.customerPhone, email: sale.customerEmail, what: `water sale ${sale.saleNumber}`, link: "/water-sales", module: "water-sales" as const };
      const result = await creditAndSettle(req, settle, () => issueCreditNote(storage, {
        category: "water",
        sourceId: id,
        requestedAmount: amount,
        reason,
        recipientName: sale.customerName,
        recipientEmail: sale.customerEmail,
        currentCreditedAmount: sale.creditedAmount ?? 0,
        totalAmount: sale.totalAmount,
        amountPaid: sale.totalAmount,
        lineItemLabel: `Water sale ${sale.saleNumber} \u2014 credit note`,
      }), async () => {});
      if (!result.ok) return res.status(400).json({ error: result.error });
      await storage.creditWaterSale(id, amount);
      const doc = result.document;
      res.status(201).json({ status: doc.status, errorMessage: doc.errorMessage, id: doc.id, publicToken: doc.publicToken, settled: (result as any).settled ?? null });
    } catch (err: any) {
      if (err instanceof z.ZodError) return handleZodError(res, err);
      res.status(400).json({ error: err?.message ?? "Failed to issue credit note" });
    }
  });

  // ---------- Owner / Director briefing + in-app notifications ----------
  registerWaterBillingRoutes(app);
  registerShopRoutes(app);
  registerWifiRoutes(app);
  registerAutomationRoutes(app);
  registerReviewStaffRoutes(app);
  registerHousekeepingRoutes(app);
  registerCleaningRoutes(app);
  registerCashShiftRoutes(app);
  registerRoomPriceRoutes(app);
  registerRateRoutes(app);
  registerBookingLineRoutes(app);
  registerGroupRoutes(app, { checkRecordPayment });
  registerQuotationRoutes(app);
  registerEventSheetRoutes(app);
  registerCancellationRoutes(app);
  registerWasteRoutes(app);
  registerVehicleRoutes(app);
  registerRosterRoutes(app);
  registerMovieRoutes(app);
  registerLogbookRoutes(app);
  registerTableOrderRoutes(app);
  registerOnlineCheckinRoutes(app);
  registerBookingSiteRoutes(app);
  registerCompanyRoutes(app, { checkRecordPayment });
  registerGuestRoutes(app);
  registerCashForecastRoutes(app);
  registerInspectionRoutes(app);
  registerCustomerInvoiceRoutes(app);
  registerPosRoutes(app, { checkRecordPayment });
  registerGuestDepositRoutes(app);
  registerFnbStockRoutes(app);
  registerExpenseRoutes(app);
  registerReversalRoutes(app);
  registerSettlementRoutes(app);
  registerChangeRoutes(app);
  registerMyApprovalRoutes(app);
  registerAdvanceRoutes(app);
  registerSuspenseRoutes(app);
  registerMenuRoutes(app);
  registerWaterDepositRoutes(app);
  registerMeterReadingRoutes(app);
  registerShpmsRoutes(app);
  registerDirectorRoutes(app);
  registerPushRoutes(app);
  registerDailyReportRoutes(app, requireAdmin);

  return httpServer;
}
