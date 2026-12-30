import type { Express, NextFunction, Request, Response } from "express";
import { OWNER_ONLY, OWNER_OR_CODE, codesNeeded, deniedReply, holdsCodes, lineFor, type Asked, type Held } from "@shared/access-map";
import { areasOf } from "@shared/access-grants";
import { loadAccess, permissionsOfUser } from "./access-store";
import { sql } from "./storage";

/**
 * The permission codes decide every request after sign-in. The codes come from the person's roles and what they were given
 * themselves (server/access-store.ts).
 */
export type Person = { username: string; isAdmin: number };

/** The decision. Settings stay with the account named "admin" on top of the code. */
export function codesAllow(p: Person, held: Held, a: Asked): boolean {
  const line = lineFor(a.method, a.path);
  if (line && OWNER_ONLY.has(line.key) && p.username !== "admin") return false;
  if (line && OWNER_OR_CODE.has(line.key) && p.isAdmin && p.username !== "admin") return false;
  return holdsCodes(held, codesNeeded(a));
}

export const heldBy = (user: any): Held => { const codes = new Set<string>(user.codes ?? []); return { codes, areas: areasOf(codes) }; };

/** Decides each request after sign-in by the person's permission codes, and keeps a note of each refusal. */
export function registerAccess(app: Express) {
  app.use("/api", (req: Request, res: Response, next: NextFunction) => {
    const a: Asked = { method: req.method === "HEAD" ? "GET" : req.method, path: req.path.slice(1), query: req.query as any, body: req.body && typeof req.body === "object" ? { ...req.body } : undefined };
    (async () => {
      const user = (req as any).user;
      if (!lineFor(a.method, a.path)) return void res.status(404).json({ error: "Not found" }); // an address without a code is never served
      const held = heldBy(user), needed = codesNeeded(a);
      if (codesAllow(user, held, a)) { (req as any).allowedByCodes = true; return next(); }
      const reply = deniedReply(needed, held);
      res.status(403).json(reply);
      if (reply.required.permission) await noteRefusal(user.id, reply.required.access, reply.required.permission);
    })().catch(next); // if the rights can't be read, the request fails; it is never let through
  });
}

/** One line for the same person and code within ten minutes, so a screen that keeps asking doesn't fill the log. */
export async function noteRefusal(userId: number, area: string, code: string) {
  try {
    const a = await loadAccess(), missing = [!a.areas.get(userId)?.has(area) && "access", !permissionsOfUser(a, userId).has(code) && "permission"].filter(Boolean);
    await sql`INSERT INTO access_denials (at, user_id, area_code, permission_code, missing)
      SELECT ${Date.now()}, ${userId}, ${area}, ${code}, ${missing.length === 2 ? "both" : missing[0] ?? "permission"}
      WHERE NOT EXISTS (SELECT 1 FROM access_denials WHERE user_id = ${userId} AND permission_code = ${code} AND at > ${Date.now() - 600_000})`;
  } catch (e: any) { console.error("access log:", e?.message ?? e); }
}
