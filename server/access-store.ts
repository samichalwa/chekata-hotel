import { AREA_OF } from "@shared/access-map";
import { areasOf, TABLE_PERMISSION_CODES } from "@shared/access-grants";
import { getCurrentEnvironment } from "./db-context";
import { sql } from "./storage";
import { rightsFromCodes, ticksFromCodes } from "./access-shadow";

/** Roles, and what each person was given on top of them. Read once and kept until something changes. */
export type Role = { code: string; name: string; description: string; active: number; codes: Set<string> };
type Own = { code: string; effect: "allow" | "block"; reason: string | null };
export type Access = { at: number; roles: Map<string, Role>; rolesOf: Map<number, string[]>; areas: Map<number, Set<string>>; own: Map<number, Own[]> };

const kept = new Map<string, Access>(), KEEP_MS = 15_000;
let version = 0;
export const forgetAccess = () => { version++; kept.clear(); };

export async function loadAccess(): Promise<Access> {
  const env = getCurrentEnvironment(), known = kept.get(env);
  if (known && Date.now() - known.at < KEEP_MS) return known;
  const started = version;
  const [roles, rolePerms, userRoles, areas, own] = await Promise.all([
    sql`SELECT code, name, description, active FROM roles ORDER BY code`, sql`SELECT role_code, permission_code FROM role_permissions`,
    sql`SELECT user_id, role_code FROM user_roles ORDER BY role_code`, sql`SELECT user_id, area_code FROM user_access`, sql`SELECT user_id, permission_code, effect, reason FROM user_permissions ORDER BY permission_code`,
  ]) as any[][];
  const a: Access = { at: Date.now(), roles: new Map(roles.map((r) => [r.code, { ...r, codes: new Set<string>() } as Role])), rolesOf: new Map(), areas: new Map(), own: new Map() };
  for (const r of rolePerms) a.roles.get(r.role_code)?.codes.add(r.permission_code);
  for (const r of userRoles) if (a.roles.has(r.role_code)) a.rolesOf.set(r.user_id, [...(a.rolesOf.get(r.user_id) ?? []), r.role_code]);
  for (const r of areas) a.areas.set(r.user_id, (a.areas.get(r.user_id) ?? new Set()).add(r.area_code));
  for (const r of own) a.own.set(r.user_id, [...(a.own.get(r.user_id) ?? []), { code: r.permission_code, effect: r.effect, reason: r.reason }]);
  if (started === version) kept.set(env, a); // a change made while reading is never hidden by an older copy
  return a;
}

/** Every permission code from the person's working roles and their own additions, less what is blocked for them. */
export function permissionsOfUser(a: Access, userId: number): Set<string> {
  const codes = new Set<string>(), own = a.own.get(userId) ?? [];
  for (const r of a.rolesOf.get(userId) ?? []) if (a.roles.get(r)!.active) a.roles.get(r)!.codes.forEach((c) => codes.add(c));
  for (const o of own) if (o.effect === "allow") codes.add(o.code);
  for (const o of own) if (o.effect === "block") codes.delete(o.code);
  return codes;
}
/** What the person can really use: the permission, and the user access code of its area. */
export function usableCodes(a: Access, userId: number): Set<string> {
  const areas = a.areas.get(userId) ?? new Set<string>();
  return new Set(Array.from(permissionsOfUser(a, userId)).filter((c) => areas.has(AREA_OF.get(c) ?? "")));
}

const ALL_CODES = Array.from(AREA_OF.keys());
/** The older rights and Table permissions are switched off in Test. Live follows once Test has been seen to work. */
export const oldRightsInUse = () => getCurrentEnvironment() !== "test";
const NO_OLD_RIGHTS = { permissions: "[]", ...ticksFromCodes(new Set()) };
/** Adds the codes and roles to a user as read from the database, and the older rights worked out from them. */
export async function withAccess<T extends { id: number; isAdmin: number; accessCopiedAt?: number | null }>(users: T[]): Promise<(T & { codes?: string[]; roles?: string[] })[]> {
  if (!users.length) return users;
  const a = await loadAccess();
  return users.map((u) => {
    const roles = a.rolesOf.get(u.id) ?? [];
    if (!oldRightsInUse()) return { ...u, ...NO_OLD_RIGHTS, roles, codes: (u.isAdmin ? ALL_CODES : Array.from(usableCodes(a, u.id))).filter((c) => !TABLE_PERMISSION_CODES.has(c)) };
    if (u.isAdmin) return { ...u, codes: ALL_CODES, roles };
    if (!u.accessCopiedAt) return u; // not copied from the old rights yet: those still speak for this person
    const codes = usableCodes(a, u.id);
    return { ...u, codes: Array.from(codes), roles, permissions: JSON.stringify(rightsFromCodes(codes)), ...ticksFromCodes(codes) };
  });
}

/** May this person do it? For the few checks made inside a task rather than at its address. */
export const may = (user: any, code: string): boolean => !!user && (!!user.isAdmin || !!user.codes?.includes(code));

/** Gives everyone who has not been copied yet exactly the codes that `today` says they hold. Nobody gains or loses. */
export async function copyFromOldRights(people: { id: number; codes: Set<string> }[]) {
  await (sql as any).begin(async (tx: any) => {
    for (const p of people) {
      const [free] = await tx`UPDATE users SET access_copied_at = ${Date.now()} WHERE id = ${p.id} AND access_copied_at IS NULL RETURNING id`;
      if (!free) continue; // another start-up got there first
      for (const c of Array.from(p.codes)) await tx`INSERT INTO user_permissions (user_id, permission_code, effect, reason) VALUES (${p.id}, ${c}, 'allow', 'Copied from the old rights') ON CONFLICT DO NOTHING`;
      for (const c of Array.from(areasOf(p.codes))) await tx`INSERT INTO user_access (user_id, area_code) VALUES (${p.id}, ${c}) ON CONFLICT DO NOTHING`;
    }
  });
  forgetAccess();
}
