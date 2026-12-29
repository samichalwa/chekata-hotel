import type { Request, Response, NextFunction } from "express";
import session from "express-session";
import bcrypt from "bcryptjs";
import { storage } from "./storage";
import { PgSessionStore } from "./session-store";
import { runAsPerson, runWithEnvironment, type DbEnvironment } from "./db-context";
import { type ModuleKey, type SafeUser } from "@shared/schema";

declare module "express-session" {
  interface SessionData {
    userId?: number;
    // Which database this session's user is currently working in. Absent
    // (or "live") for every session created before Phase 6, and for every
    // ordinary login — only an admin who explicitly chose "Test" at sign-in
    // carries "test" here. See requireAuth/environmentMiddleware below for
    // how this routes the rest of the request to the right database.
    environment?: DbEnvironment;
    // The Live account this person has proved is theirs (signed in to Live, or gave a password that also
    // opens Live). Going from Test to Live without a password uses this id only, never a Test user name.
    liveUserId?: number;
  }
}

const SESSION_SECRET = process.env.SESSION_SECRET || "chekata-hotel-dev-secret-change-in-production";

// Shared instance so the header-token fallback below can query the same
// backing store that express-session uses for cookie-based sessions.
export const pgSessionStore = new PgSessionStore();

export const sessionMiddleware = session({
  store: pgSessionStore,
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: "auto", // HTTPS-only whenever the visitor came over HTTPS (told by the proxy); plain only for local use
    maxAge: 1000 * 60 * 60 * 24 * 14, // 14 days
  },
});

// Some hosting/preview environments (e.g. sandboxed iframe previews) strip
// Set-Cookie headers entirely, so the normal cookie-based session never
// reaches the browser. As a fallback, the client can send back the raw
// session id it received at login in an `x-session-token` header, and we
// resolve it directly against the session store here — no cookie required.
export async function resolveUserIdFromHeaderToken(req: Request): Promise<number | undefined> {
  const session = await resolveSessionFromHeaderToken(req);
  return session?.userId;
}

// Same fallback lookup as above, but returns the whole stored session
// object (used by environmentMiddleware, which needs `environment` too,
// not just `userId`).
export async function resolveSessionFromHeaderToken(req: Request): Promise<(session.SessionData & { userId?: number }) | undefined> {
  const token = req.headers["x-session-token"];
  if (!token || typeof token !== "string") return undefined;
  return new Promise((resolve) => {
    pgSessionStore.get(token, (err, sess) => {
      if (err || !sess) return resolve(undefined);
      resolve(sess as any);
    });
  });
}

export function toSafeUser(user: {
  id: number;
  username: string;
  fullName: string;
  isAdmin: number;
  permissions: string;
  canEditMovieBookings?: number;
  canManageTablesList?: number;
  canManageMenuItemsList?: number;
  canCloseMaintenanceIssues?: number;
  canAdjustInventory?: number;
  canConfirmBookingWithoutPayment?: number;
  canCheckInWithoutId?: number;
  canEditBudget?: number;
  canApproveBudget?: number;
  canAccessLive?: number;
  canAccessTest?: number;
  storeAccess?: string | null;
  favorites?: string | null;
  active: number;
  createdAt: number;
  staffId?: number | null;
  codes?: string[];
  roles?: string[];
}): SafeUser {
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    isAdmin: user.isAdmin,
    permissions: user.permissions,
    canEditMovieBookings: user.canEditMovieBookings ?? 0,
    canManageTablesList: user.canManageTablesList ?? 0,
    canManageMenuItemsList: user.canManageMenuItemsList ?? 0,
    canCloseMaintenanceIssues: user.canCloseMaintenanceIssues ?? 0,
    canAdjustInventory: user.canAdjustInventory ?? 0,
    canConfirmBookingWithoutPayment: user.canConfirmBookingWithoutPayment ?? 0,
    canCheckInWithoutId: user.canCheckInWithoutId ?? 0,
    canEditBudget: user.canEditBudget ?? 0,
    canApproveBudget: user.canApproveBudget ?? 0,
    canAccessLive: user.canAccessLive ?? 1,
    canAccessTest: user.canAccessTest ?? 0,
    favorites: user.favorites ?? null,
    storeAccess: user.storeAccess ?? null,
    active: user.active,
    createdAt: user.createdAt,
    staffId: user.staffId ?? null,
    codes: user.codes ?? [],
    roles: user.roles ?? [],
  };
}

export function parsePermissions(json: string): ModuleKey[] {
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

// Establishes the Live/Test database context for the WHOLE rest of this
// request (every `storage`/`db`/`sql` call any downstream middleware or
// route handler makes) from the session's `environment` field, before any
// route-level auth check runs. Mounted once, directly after the session
// middleware, in server/index.ts. Requests with no session (not yet signed
// in) simply run in Live, same as before Phase 6 existed.
const FREE_OF_ENVIRONMENT = /^\/api\/(auth\/(login|logout|switch|setup|setup-status|forgot-password|reset-password)$|public\/)/;
export async function environmentMiddleware(req: Request, res: Response, next: NextFunction) {
  let env: DbEnvironment = req.session?.environment === "test" ? "test" : "live", signedIn = !!req.session?.userId;
  // Cookie-less fallback (see resolveUserIdFromHeaderToken below): the real
  // session — and its environment — lives under the x-session-token the
  // client sends back, not under req.session, when Set-Cookie got stripped.
  if (env === "live" && !req.session?.userId) {
    const fallback = await resolveSessionFromHeaderToken(req);
    if (fallback?.environment === "test") env = "test";
    signedIn = !!fallback?.userId;
  }
  // A page left open in Live must not save into Test (or the other way round) after a switch in another tab.
  const page = req.headers["x-environment"];
  if (signedIn && (page === "live" || page === "test") && page !== env && !FREE_OF_ENVIRONMENT.test(req.path)) {
    res.setHeader("X-Environment-Now", env);
    return res.status(409).json({ error: `Nothing was saved. This page is from ${page === "test" ? "Test" : "Live"}, but you have switched to ${env === "test" ? "Test" : "Live"}.` });
  }
  runWithEnvironment(env, next);
}

// Requires a logged-in, active user for any /api route it guards.
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const userId = req.session.userId ?? (await resolveUserIdFromHeaderToken(req));
  if (!userId) {
    return res.status(401).json({ error: "Not signed in" });
  }
  const user = await storage.getUser(userId);
  if (!user || !user.active) {
    req.session.userId = undefined;
    return res.status(401).json({ error: "Not signed in" });
  }
  // Environment access is enforced again here (not just at login) so an
  // account that loses canAccessTest/canAccessLive mid-session is immediately
  // cut off on its very next request, rather than only at its next login.
  // Admins always bypass both checks.
  if (req.session.environment === "test" && !user.isAdmin && !user.canAccessTest) {
    req.session.userId = undefined;
    return res.status(403).json({ error: "You don't have Test environment access. Ask an administrator to grant it." });
  }
  if (req.session.environment !== "test" && !user.isAdmin && !user.canAccessLive) {
    req.session.userId = undefined;
    return res.status(403).json({ error: "You don't have Live environment access. Ask an administrator to grant it." });
  }
  (req as any).user = user;
  runAsPerson({ id: user.id, name: user.fullName || user.username }, next);
}

// The permission codes decide every request before a route is reached (registerAccess in access-compare.ts).
// These stand on the routes as a second lock: a request that was not decided there is never served.
function decided(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Not signed in" });
  if (user.isAdmin || (req as any).allowedByCodes) return next();
  return res.status(403).json({ error: "Access denied" });
}
export const requireModule = (..._menus: ModuleKey[]) => decided;
export const requireAnyModule = (_menus: ModuleKey[]) => decided;
export const requireAdmin = decided;

// Settings is restricted to the literal "admin" account only, per governance
// spec, even for other users who otherwise hold isAdmin rights. This is
// intentionally username-based (not the isAdmin flag) so that Settings stays
// a single-owner area regardless of how many administrator accounts exist.
export function requireAdminUsername(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  if (!user) return res.status(401).json({ error: "Not signed in" });
  if (user.username === "admin") return next();
  return res.status(403).json({ error: "Settings is restricted to the admin account" });
}

