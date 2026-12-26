import type { Express, NextFunction, Request, Response } from "express";
import { ACCESS_LINES, AREA_OF, OWNER_ONLY, SCREEN_OF, codesNeeded, deniedReply, holdsCodes, lineFor, type Asked, type Held } from "@shared/access-map";
import { ACTION_CODES, SCREEN_CODES } from "@shared/access-codes";
import { MODULE_FUNCTIONS, functionsAllow } from "@shared/functions";
import type { ModuleKey } from "@shared/schema";
import { getCurrentEnvironment } from "./db-context";
import { sql, storage } from "./storage";
import { parsePermissions, requireAdmin, requireAuth, tableKeyForWrite } from "./auth";

/**
 * The permission codes decide every request after sign-in. The codes are worked out from the rights each person
 * holds, and the older checks still stand behind them, so nobody gains anything. Any difference between the two is kept.
 * ACCESS_DECIDED_BY=rights in the server's .env, then a restart, hands the decision back to the older checks.
 */
const CODES_DECIDE = process.env.ACCESS_DECIDED_BY !== "rights";
export type Person = { username: string; isAdmin: number; permissions: string; [tick: string]: unknown };
type Guard = { modules?: readonly ModuleKey[]; tick?: string; admin?: boolean; owner?: boolean; anyBooking?: boolean; tableKey?: string };
export type Today = Map<string, Guard[]>;

const TICKS: Record<string, string> = {
  requireCanEditMovieBookings: "canEditMovieBookings", requireCanManageTablesList: "canManageTablesList", requireCanManageMenuItemsList: "canManageMenuItemsList",
  requireCanAdjustInventory: "canAdjustInventory", requireCanConfirmBookingWithoutPayment: "canConfirmBookingWithoutPayment", requireCanCheckInWithoutId: "canCheckInWithoutId", requireCanEditBudget: "canEditBudget", requireCanApproveBudget: "canApproveBudget",
};
const BOOKING: ModuleKey[] = ["movie-room", "bar-restaurant", "accommodation", "shop"];
/** Limits written inside the route instead of in front of it. */
const INSIDE = new Set(["PATCH shpms/settings", "POST shpms/generate-secret", "POST shpms/test", "POST shpms/pull", "PATCH meter-reader/settings", "POST meter-reader/run-auto-billing", "PATCH water-billing/deposit-accounts"]);

/** Stands in front of the stock take files to check the store; the files have their own guard. */
const IN_FRONT = new Set(["GET inventory/stock-take/:file"]);

/** Read what guards every address from the routes themselves, so it can't drift from the code. */
export function readToday(app: Express): Today {
  const out: Today = new Map();
  let signedIn = false; // addresses registered before the sign-in check are public
  for (const layer of (app as any).router.stack) {
    const r = layer.route;
    if (!r && layer.handle === requireAuth) signedIn = true;
    if (!signedIn || !r || typeof r.path !== "string" || !r.path.startsWith("/api/") || r.methods._all || r.methods.propfind) continue; // `app.all` only adds the store checks
    for (const m of Object.keys(r.methods)) {
      const method = m.toUpperCase();
      if (method === "HEAD") continue;
      const key = `${method} ${r.path.slice(5)}`, guards = out.get(key) ?? [];
      if (IN_FRONT.has(key)) continue;
      // More than one handler means the last one is the route and the rest stand in front of it.
      for (const { handle: h } of r.stack.slice(0, -1)) {
        if (h.modules) guards.push({ modules: h.modules });
        else if (h.tableKey) guards.push({ tableKey: h.tableKey });
        else if (h === requireAdmin) guards.push({ admin: true });
        else if (TICKS[h.name]) guards.push({ tick: TICKS[h.name] });
        else if (h.name === "requireAdminUsername") guards.push({ owner: true });
        else if (h.name === "requireAnyBookingModule") guards.push({ anyBooking: true });
        else if (h.name !== "requireAuth") throw new Error(`Access map: unknown guard "${h.name}" on ${key}`);
      }
      const byAddress = method === "GET" ? null : tableKeyForWrite(r.path.slice(4));
      if (byAddress && !guards.some((g) => g.tableKey === byAddress)) guards.push({ tableKey: byAddress });
      if (INSIDE.has(key)) guards.push({ admin: true });
      out.set(key, guards);
    }
  }
  return out;
}

/** Today's decision. `blocked`: the tables this person may not write to. */
export function todayAllows(p: Person, blocked: ReadonlySet<string>, guards: Guard[], a: Asked): boolean {
  if (guards.some((g) => g.owner) && p.username !== "admin") return false;
  if (p.isAdmin) return true;
  const perms = parsePermissions(p.permissions);
  if (a.method === "PATCH" && /^(\/api\/)?maintenance-issues\/[^/]+$/.test(a.path) && (a.body as any)?.status === "closed" && !p.canCloseMaintenanceIssues) return false;
  return guards.every((g) => {
    if (g.modules) return g.modules.some((k) => perms.includes(k)) || functionsAllow(perms, { ...a, path: a.path.startsWith("/api/") ? a.path : `/api/${a.path}` });
    if (g.tick) return !!p[g.tick];
    if (g.anyBooking) return BOOKING.some((k) => perms.includes(k));
    if (g.tableKey) return !blocked.has(g.tableKey);
    return !g.admin;
  });
}

const OWN_MENU: Partial<Record<string, ModuleKey[]>> = {
  GEN001: ["dashboard"], GEN002: ["purchasing", "internal-requisitions", "hr", "leave", "payroll", "finance-daily"], GEN003: ["accommodation", "facilities", "movie-room"], GEN004: BOOKING, GEN006: ["dashboard"], EVT001: ["facilities"], EVT008: ["movie-room"], FNB009: ["kitchen"], FNB015: ["fnb-costing"], MTR001: ["meter-readings"],
  FIN009: ["budgeting"], FIN029: ["expenses"], HRM001: ["staff"], HRM004: ["attendance"], HRM011: ["hr"], HRM014: ["payroll"], MNT008: ["expiry"], AST001: ["assets"],
  DEF025: ["settings"], DEF035: ["assets"], SYS013: ["integrity"], SYS015: ["message-log"], SYS016: ["automations"],
};
const FUNCTIONS = Object.entries(MODULE_FUNCTIONS).flatMap(([m, fns]) => fns!.map((f) => ({ module: m, right: `${m}:${f.id}`, url: f.url })));
export function screenFromToday(code: string, perms: readonly string[]): boolean {
  if (OWN_MENU[code]) return OWN_MENU[code]!.some((m) => perms.includes(m));
  const url = SCREEN_CODES.find((s) => s.code === code)?.url;
  return !!url && FUNCTIONS.some((f) => f.url === url && (perms.includes(f.module) || perms.includes(f.right)));
}

/** One sample request for each case of each address. */
export const SAMPLES = ACCESS_LINES.flatMap((l) => l.cases.map((c) => ({
  key: l.key, codes: c.codes,
  asked: { method: l.method, path: l.path.replace(/:[A-Za-z]+/g, "1"), query: {}, body: !c.when ? { sample: 1, note: "x" } : "only" in c.when ? { [c.when.only]: "x" } : { [c.when.field]: c.when.is } } as Asked,
})));
const SAMPLES_OF = new Map(ACTION_CODES.map((a) => [a.code, SAMPLES.filter((s) => s.codes.split(/[|+]/).includes(a.code))]));

/** The codes that carry exactly what this person may do today. */
export function codesFromToday(p: Person, blocked: ReadonlySet<string>, today: Today): Held {
  if (p.isAdmin) return { codes: new Set(AREA_OF.keys()), areas: new Set(AREA_OF.values()) };
  const perms = parsePermissions(p.permissions) as string[], codes = new Set(SCREEN_CODES.filter((s) => screenFromToday(s.code, perms)).map((s) => s.code));
  for (const [code, samples] of Array.from(SAMPLES_OF)) if (samples.length && samples.every((s) => todayAllows(p, blocked, today.get(s.key) ?? [{ admin: true }], s.asked))) codes.add(code);
  // An action on a screen the person can't open is left out when their other codes already cover it.
  for (const [code, samples] of Array.from(SAMPLES_OF)) {
    if (codes.has(code) && !codes.has(SCREEN_OF.get(code)!) && samples.every((s) => s.codes.split("|").some((c) => c !== code && codes.has(c)))) codes.delete(code);
  }
  return { codes, areas: new Set(Array.from(codes, (c) => AREA_OF.get(c)!)) };
}

/** The new decision. Settings stay with the account named "admin" on top of the code. */
export function codesAllow(p: Person, held: Held, a: Asked): boolean {
  const line = lineFor(a.method, a.path);
  if (line && OWNER_ONLY.has(line.key) && p.username !== "admin") return false;
  return holdsCodes(held, codesNeeded(a));
}

/** Decides each request after sign-in by the codes, and records where the older checks would have said otherwise. */
export function registerAccessCompare(app: Express) {
  let today: Today | undefined;
  const people = new Map<string, { at: number; blocked: Set<string>; held: Held }>();
  const lookUp = async (u: any) => {
    const key = [getCurrentEnvironment(), u.id, u.isAdmin, u.permissions, ...Object.values(TICKS).map((t) => u[t])].join("|"), known = people.get(key);
    if (known && Date.now() - known.at < 60_000) return known;
    const blocked = new Set(u.isAdmin ? [] : (await storage.listPermissionTableRulesForUser(u.id)).filter((r) => !r.canWrite).map((r) => r.tableKey as string));
    const fresh = { at: Date.now(), blocked, held: codesFromToday(u, blocked, today!) };
    if (people.size > 200) people.clear();
    people.set(key, fresh);
    return fresh;
  };
  app.use("/api", (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user, a: Asked = { method: req.method === "HEAD" ? "GET" : req.method, path: req.path.slice(1), query: req.query as any, body: req.body && typeof req.body === "object" ? { ...req.body } : undefined };
    res.on("finish", () => void (async () => {
      if (!user || res.statusCode === 401 || res.statusCode === 404) return;
      today ??= readToday(app);
      const line = lineFor(a.method, a.path), who = await lookUp(user), let_through = res.statusCode !== 403;
      const old = line ? todayAllows(user, who.blocked, today.get(line.key) ?? [], a) : let_through, now = codesAllow(user, who.held, a);
      // Refused although both would allow it is an extra check (store, approver), not a difference.
      if (old === now && (old || !let_through)) return;
      const address = line?.path ?? a.path.replace(/\d+/g, ":id").slice(0, 200), needs = codesNeeded(a) ?? "no code";
      await sql`INSERT INTO access_differences (user_id, method, address, today, codes, needs, times, first_at, last_at)
        VALUES (${user.id}, ${a.method}, ${address}, ${old || let_through ? 1 : 0}, ${now ? 1 : 0}, ${needs}, 1, ${Date.now()}, ${Date.now()})
        ON CONFLICT (user_id, method, address, today, codes) DO UPDATE SET times = access_differences.times + 1, needs = EXCLUDED.needs, last_at = EXCLUDED.last_at`;
    })().catch((e) => console.error("access compare:", e?.message ?? e)));
    if (!CODES_DECIDE) return next();
    (async () => {
      today ??= readToday(app);
      if (!lineFor(a.method, a.path)) return void res.status(404).json({ error: "Not found" }); // an address without a code is never served
      const { held } = await lookUp(user);
      if (codesAllow(user, held, a)) return next();
      res.status(403).json(deniedReply(codesNeeded(a), held));
    })().catch(next); // if the rights can't be read, the request fails; it is never let through
  });
  app.get("/api/admin/access-differences", requireAdmin, async (_req, res) => {
    try {
      res.json(await sql`SELECT d.*, u.username FROM access_differences d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.last_at DESC LIMIT 200`);
    } catch (e: any) { res.status(500).json({ error: e.message }); }
  });
}
