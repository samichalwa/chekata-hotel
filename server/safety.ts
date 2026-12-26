import type { Express, NextFunction, Request, Response } from "express";
import { getCurrentEnvironment } from "./db-context";

/** Shared protection for every address: sound record numbers, plain error messages, and no double saving. */

const RECORD_PARAMS = ["id", "orderId", "bookingId", "roomId", "lineId", "use", "sourceId"];

/** An address whose record number isn't a real number is treated as not existing. */
export function registerRecordNumbers(app: Express) {
  for (const name of RECORD_PARAMS) app.param(name, (_req, _res, next, value) => {
    if (/^\d{1,10}$/.test(String(value)) && Number(value) >= 1 && Number(value) <= 2147483647) return next();
    next("route");
  });
}

const TECHNICAL = /^Failed query|invalid input syntax|out of range for type|violates [\w-]+( [\w-]+)? constraint|duplicate key value|column .* does not exist|relation .* does not exist|syntax error at|Cannot read propert|is not (a function|iterable|defined)|Invalid time value|ECONNREFUSED|ENOENT/i;
const PLAIN = "Something went wrong. Please try again.";

const MISSING = "Some details are missing or not valid. Check the form and try again.";

const words = (s: string) => { const w = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/ Id$/, "").toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };

/** The first thing wrong with a form, in words. Undefined when the text isn't a list of form problems. */
export function formProblem(text: string): string | undefined {
  if (/^(Invalid (input|option): expected|Too (small|big): expected)/.test(text)) return MISSING;
  if (!/^\s*\[\s*\{/.test(text)) return undefined;
  try {
    const i = JSON.parse(text)[0], field = [...(i.path ?? [])].reverse().find((p: unknown) => typeof p === "string"), name = field ? words(field) : "";
    if (!i.code) return undefined;
    if (!/^(Invalid|Too (small|big)|Unrecognized|Required|Expected)/.test(i.message)) return i.message; // written for people already
    if (!name) return MISSING;
    return /received (undefined|null)|^Required/.test(i.message) ? `${name} is required.` : `${name} is not valid.`;
  } catch { return undefined; }
}

/** Keeps database and code errors in the server log and gives the user a sentence, always under both names. */
export function plainErrors(req: Request, res: Response, next: NextFunction) {
  const json = res.json;
  res.json = function (body: any) {
    if (res.statusCode >= 400 && body && typeof body === "object" && !Array.isArray(body)) {
      const said = typeof body.error === "string" ? body.error : typeof body.message === "string" ? body.message : null;
      if (said !== null) {
        let shown = formProblem(said) ?? said;
        if (said === "No values to set") { res.status(400); shown = "There is nothing to change."; }
        else if (TECHNICAL.test(said)) { console.error(`${req.method} ${req.path} ${res.statusCode}:`, said.slice(0, 500)); shown = /duplicate key value/.test(said) ? "That already exists." : PLAIN; }
        body = { ...body, error: shown, message: shown };
      }
    }
    return json.call(this, body);
  };
  next();
}

const RECORD = /^\/api\/((?:[a-z][\w-]*\/)+)(\d+)(?:\/|$)/i;
/** Saving one of these twice means money, stock or a request recorded twice. */
const ONCE = /^\/api\/(water-sales|expenses|accommodation-bookings|facility-bookings|movie-seat-bookings|payroll\/(?:runs|advances)|assets\/run-depreciation|finance\/journal-entries|inventory\/stock-adjustments|purchasing\/requisitions|internal-requisitions|temporary-labor-requisitions|leave-requests)$|\/(record-payment|payments|credit-note|deposits)$/;
const AGAIN = 3000, WAIT = 30_000;

/** One change at a time per record, and the same save sent twice counts once. */
export function oneAtATime() {
  const busy = new Map<string, Promise<void>>(), seen = new Map<string, number>();
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!/^(POST|PATCH|PUT|DELETE)$/.test(req.method) || !req.path.startsWith("/api/")) return next();
    const env = getCurrentEnvironment(), record = RECORD.exec(req.path);
    if (req.method === "POST" && ONCE.test(req.path)) {
      const key = [env, (req as any).sessionID, req.headers["x-session-token"], req.path, JSON.stringify(req.body ?? null)].join("|"), at = seen.get(key);
      if (at !== undefined && (at === 0 || Date.now() - at < AGAIN)) return res.status(409).json({ error: "This has just been saved. Check the record before saving it again." });
      seen.set(key, 0);
      res.on("close", () => { if (res.statusCode >= 400) return void seen.delete(key); seen.set(key, Date.now()); setTimeout(() => seen.delete(key), AGAIN).unref(); });
    }
    if (!record) return next();
    const key = `${env}|${record[1]}${record[2]}`, before = busy.get(key);
    let done!: () => void;
    const mine = new Promise<void>((r) => { done = r; }), chain = (before ?? Promise.resolve()).then(() => mine);
    busy.set(key, chain);
    res.on("close", () => { done(); if (busy.get(key) === chain) busy.delete(key); });
    if (before) await Promise.race([before, new Promise((r) => setTimeout(r, WAIT).unref())]);
    if (res.destroyed) return;
    next();
  };
}
