import type { Express, Request, Response } from "express";
import { z } from "zod";
import { ACCESS_AREAS, ACTION_CODES, CODE_PREFIXES, SCREEN_CODES } from "@shared/access-codes";
import { BROUGHT, areasOf } from "@shared/access-grants";
import { AREA_OF, SCREEN_OF } from "@shared/access-map";
import type { AccessLog, AccessPerson, AccessRegister, AccessRole } from "@shared/access-types";
import { codesWorkbook, registerWorkbook, sendExcel } from "./access-excel";
import { DEFINITIONS } from "./access-definitions";
import { forgetAccess, loadAccess, permissionsOfUser, usableCodes, type Access } from "./access-store";
import { notifyUserIds } from "./director";
import { ShopError, wrap } from "./shop";
import { sql, storage } from "./storage";

const A = "/api/access";
const me = (req: Request) => (req as any).user as { id: number; username: string; fullName: string; isAdmin: number; codes?: string[] };
const fail = (message: string, status = 400): never => { throw new ShopError(message, status); };
const minus = (a: Iterable<string>, b: ReadonlySet<string>) => Array.from(a).filter((x) => !b.has(x));
const knownCodes = z.array(z.string()).max(600).refine((l) => l.every((c) => AREA_OF.has(c)), "One of the permission codes doesn't exist.");
const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> => { const r = schema.safeParse(body); return r.success ? r.data : fail(r.error.issues[0].message); };

type Tx = any;
/** One access change at a time, so two people saving together can't undo each other's check. */
async function change<T>(work: (tx: Tx, a: Access) => Promise<T>): Promise<T> {
  try {
    return await (sql as any).begin(async (tx: Tx) => {
      await tx`SELECT pg_advisory_xact_lock(771001)`;
      forgetAccess();
      return work(tx, await loadAccess());
    }) as T;
  } finally { forgetAccess(); }
}
export const logChange = (tx: Tx, by: string, target: string, code: string, what: string) => tx`INSERT INTO access_changes (at, changed_by, target, code, change) VALUES (${Date.now()}, ${by}, ${target}, ${code}, ${what})`;

/** People give only what they hold themselves. Administrators hold everything. */
function mustHold(req: Request, given: Iterable<string>) {
  const u = me(req);
  if (u.isAdmin) return;
  const lacks = minus(given, new Set(u.codes ?? []));
  if (lacks.length) fail(`You can only give permissions you hold yourself. Not held: ${lacks.slice(0, 6).join(", ")}${lacks.length > 6 ? ` and ${lacks.length - 6} more` : ""}`, 403);
}

/** After a role changes, everyone in it gets the user access codes they now need. One deliberately switched off stays off. */
async function syncAreas(tx: Tx, before: Access, after: Access, by: string, userIds: number[]) {
  for (const id of userIds) {
    const had = before.areas.get(id) ?? new Set<string>(), off = new Set(minus(areasOf(permissionsOfUser(before, id)), had));
    await saveAreas(tx, by, id, had, new Set(minus(areasOf(permissionsOfUser(after, id)), off)));
  }
}
async function saveAreas(tx: Tx, by: string, id: number, had: ReadonlySet<string>, now: ReadonlySet<string>) {
  for (const c of minus(now, had)) { await tx`INSERT INTO user_access (user_id, area_code) VALUES (${id}, ${c}) ON CONFLICT DO NOTHING`; await logChange(tx, by, `user:${id}`, c, "added"); }
  for (const c of minus(had, now)) { await tx`DELETE FROM user_access WHERE user_id = ${id} AND area_code = ${c}`; await logChange(tx, by, `user:${id}`, c, "removed"); }
}
const holdersOf = (a: Access, code: string) => Array.from(a.rolesOf).filter(([, r]) => r.includes(code)).map(([id]) => id);
const withRole = (a: Access, code: string, patch: Partial<{ codes: Set<string>; active: number }>): Access => ({ ...a, roles: new Map(a.roles).set(code, { ...a.roles.get(code)!, ...patch }) });
function notOwnRole(req: Request, a: Access, code: string) {
  if (!me(req).isAdmin && (a.rolesOf.get(me(req).id) ?? []).includes(code)) fail("You hold this role, so someone else has to change it.", 403);
}

const can = (req: Request, code: string) => !!me(req).isAdmin || !!me(req).codes?.includes(code);

/** The roles sent with a user on the Users screen. Checked before the account is saved, so a refusal leaves nothing half done. */
export async function checkUserRoles(req: Request, id: number | null, sent: unknown): Promise<string[] | null> {
  if (sent === undefined) return null;
  const roles = Array.from(new Set(parse(z.array(z.string()).max(50), sent))), a = await loadAccess(), had = id ? a.rolesOf.get(id) ?? [] : [];
  if (roles.length === had.length && roles.every((r) => had.includes(r))) return null;
  if (!can(req, "SYS009")) fail("You don't have the right to give roles (SYS009).", 403);
  if (id === me(req).id) fail("You can't change your own access. Someone else has to do it.", 403);
  for (const r of roles) if (!a.roles.has(r)) fail(`Role ${r} not found.`, 404);
  mustHold(req, roles.filter((r) => !had.includes(r)).flatMap((r) => Array.from(a.roles.get(r)!.codes)));
  return roles;
}
export const saveUserRoles = (req: Request, id: number, roles: string[]) => change(async (tx, a) => {
  const had = a.rolesOf.get(id) ?? [];
  await giveRoles(tx, me(req).username, id, roles.filter((r) => a.roles.has(r) && !had.includes(r)), had.filter((r) => !roles.includes(r)));
  await syncAreas(tx, a, { ...a, rolesOf: new Map(a.rolesOf).set(id, roles) }, me(req).username, [id]);
});
async function giveRoles(tx: Tx, by: string, id: number, add: string[], remove: string[]) {
  for (const r of add) { await tx`INSERT INTO user_roles (user_id, role_code) VALUES (${id}, ${r}) ON CONFLICT DO NOTHING`; await logChange(tx, by, `user:${id}`, r, "role given"); }
  for (const r of remove) { await tx`DELETE FROM user_roles WHERE user_id = ${id} AND role_code = ${r}`; await logChange(tx, by, `user:${id}`, r, "role taken away"); }
}

async function register(): Promise<AccessRegister> {
  const own = new Map((await sql`SELECT code, name, description FROM access_names` as any[]).map((r) => [r.code as string, r]));
  const named = (code: string, name: string) => ({ code, name: own.get(code)?.name ?? name, description: own.get(code)?.description ?? "" });
  return {
    areas: Object.entries(ACCESS_AREAS).map(([c, n]) => named(c, n)),
    prefixes: Object.entries(CODE_PREFIXES).map(([c, n]) => named(c, n)),
    codes: [...SCREEN_CODES.map((s) => ({ ...named(s.code, s.name), definition: DEFINITIONS.get(s.code)!, area: s.area as string, screen: null })), ...ACTION_CODES.map((c) => ({ ...named(c.code, c.name), definition: DEFINITIONS.get(c.code)!, area: c.area as string, screen: c.screen }))].sort((x, y) => x.code.localeCompare(y.code)),
  };
}
const stamp = (a: Access, id: number) => JSON.stringify([a.rolesOf.get(id) ?? [], (a.own.get(id) ?? []).map((o) => [o.code, o.effect, o.reason ?? ""]), Array.from(a.areas.get(id) ?? []).sort()]);

export function registerAccessRoles(app: Express) {
  app.get(`${A}/register`, wrap(async (_req, res) => { res.json(await register()); }));

  app.get(`${A}/roles`, wrap(async (_req, res) => {
    const a = await loadAccess(), active = new Set((await storage.listStoredUsers()).map((u) => u.id));
    res.json(Array.from(a.roles.values(), (r): AccessRole => ({ code: r.code, name: r.name, description: r.description, active: !!r.active, codes: Array.from(r.codes).sort(), holders: holdersOf(a, r.code).filter((id) => active.has(id)).length })));
  }));
  const text = { name: z.string().trim().min(2, "Give the role a name.").max(60), description: z.string().trim().max(200).default("") };
  app.post(`${A}/roles`, wrap(async (req, res) => {
    const b = parse(z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z]{3,8}$/, "The role code must be 3 to 8 capital letters."), ...text }), req.body);
    if (b.code === "ADMIN" || b.code in ACCESS_AREAS) fail("That code is already used.");
    await change(async (tx, a) => {
      if (a.roles.has(b.code) || Array.from(a.roles.values()).some((r) => r.name.toLowerCase() === b.name.toLowerCase())) fail("That role code or name is already used.", 409);
      await tx`INSERT INTO roles (code, name, description) VALUES (${b.code}, ${b.name}, ${b.description})`;
      await logChange(tx, me(req).username, `role:${b.code}`, "-", "role added");
    });
    res.status(201).json({ ok: true });
  }));
  app.put(`${A}/roles/:code`, wrap(async (req, res) => {
    const code = String(req.params.code), b = parse(z.object({ ...text, active: z.boolean() }), req.body), by = me(req).username;
    await change(async (tx, a) => {
      const r = a.roles.get(code) ?? fail("Role not found.", 404);
      if (Array.from(a.roles.values()).some((x) => x.code !== code && x.name.toLowerCase() === b.name.toLowerCase())) fail("That role name is already used.", 409);
      if (!!r.active !== b.active) {
        notOwnRole(req, a, code);
        if (b.active) mustHold(req, r.codes);
      }
      await tx`UPDATE roles SET name = ${b.name}, description = ${b.description}, active = ${b.active ? 1 : 0} WHERE code = ${code}`;
      if (r.name !== b.name) await logChange(tx, by, `role:${code}`, "-", `renamed from ${r.name} to ${b.name}`);
      if (!!r.active !== b.active) { await logChange(tx, by, `role:${code}`, "-", b.active ? "switched on" : "switched off"); await syncAreas(tx, a, withRole(a, code, { active: b.active ? 1 : 0 }), by, holdersOf(a, code)); }
    });
    res.json({ ok: true });
  }));
  // The Roles screen: details, permissions and people of one role, saved together or not at all. Only what changed is sent.
  app.put(`${A}/roles/:code/all`, wrap(async (req, res) => {
    const code = String(req.params.code).toUpperCase(), by = me(req).username, target = `role:${code}`, ids = z.array(z.number().int()).max(500).default([]);
    const b = parse(z.object({ ...text, isNew: z.boolean().default(false), active: z.boolean().default(true), add: knownCodes.default([]), remove: knownCodes.default([]), give: ids, take: ids }), req.body);
    if ((b.add.length || b.remove.length) && !can(req, "SYS007")) fail("You don't have the right to change role permissions (SYS007).", 403);
    if ((b.give.length || b.take.length) && !can(req, "SYS009")) fail("You don't have the right to give roles to people (SYS009).", 403);
    if (b.isNew && (!/^[A-Z]{3,8}$/.test(code) || code === "ADMIN" || code in ACCESS_AREAS)) fail("The role code must be 3 to 8 capital letters, and not one already used.");
    const users = new Map((await storage.listStoredUsers()).map((u) => [u.id, u]));
    for (const id of [...b.give, ...b.take]) {
      const u = users.get(id) ?? fail("User not found.", 404);
      if (id === me(req).id) fail("You can't change your own access. Someone else has to do it.", 403);
      if (u.isAdmin && b.give.includes(id)) fail(`${u.fullName} is an administrator and already has every permission.`);
    }
    await change(async (tx, start) => {
      if (Array.from(start.roles.values()).some((x) => x.name.toLowerCase() === b.name.toLowerCase() && (b.isNew || x.code !== code))) fail("That role name is already used.", 409);
      let a = start;
      if (b.isNew) {
        if (a.roles.has(code)) fail("That role code is already used.", 409);
        await tx`INSERT INTO roles (code, name, description) VALUES (${code}, ${b.name}, ${b.description})`; await logChange(tx, by, target, "-", "role added");
        a = { ...a, roles: new Map(a.roles).set(code, { code, name: b.name, description: b.description, active: 1, codes: new Set<string>() } as any) };
      }
      const r = a.roles.get(code) ?? fail("Role not found.", 404), add = b.add.filter((x) => !r.codes.has(x)), remove = b.remove.filter((x) => r.codes.has(x));
      const codes = new Set([...minus(r.codes, new Set(remove)), ...add]), had = holdersOf(a, code), gives = b.give.filter((id) => !had.includes(id)), takes = b.take.filter((id) => had.includes(id));
      const switched = !!r.active !== b.active;
      if (add.length || remove.length || switched) notOwnRole(req, start, code);
      mustHold(req, gives.length || (switched && b.active) ? codes : add);
      const alone = Array.from(codes).find((x) => (add.includes(x) || remove.includes(SCREEN_OF.get(x) ?? "")) && SCREEN_OF.has(x) && !codes.has(SCREEN_OF.get(x)!) && !BROUGHT.has(x));
      if (alone) fail(`${alone} needs ${SCREEN_OF.get(alone)}, the screen it is on.`);
      await tx`UPDATE roles SET name = ${b.name}, description = ${b.description}, active = ${b.active ? 1 : 0} WHERE code = ${code}`;
      if (r.name !== b.name) await logChange(tx, by, target, "-", `renamed from ${r.name} to ${b.name}`);
      if (switched) await logChange(tx, by, target, "-", b.active ? "switched on" : "switched off");
      for (const x of add) { await tx`INSERT INTO role_permissions (role_code, permission_code) VALUES (${code}, ${x}) ON CONFLICT DO NOTHING`; await logChange(tx, by, target, x, "added"); }
      for (const x of remove) { await tx`DELETE FROM role_permissions WHERE role_code = ${code} AND permission_code = ${x}`; await logChange(tx, by, target, x, "removed"); }
      const rolesOf = new Map(a.rolesOf);
      for (const id of gives) { await giveRoles(tx, by, id, [code], []); rolesOf.set(id, [...(rolesOf.get(id) ?? []), code]); }
      for (const id of takes) { await giveRoles(tx, by, id, [], [code]); rolesOf.set(id, (rolesOf.get(id) ?? []).filter((x) => x !== code)); }
      await syncAreas(tx, a, { ...withRole(a, code, { codes, active: b.active ? 1 : 0 }), rolesOf }, by, Array.from(new Set([...had, ...gives])));
    });
    res.json({ ok: true });
  }));
  app.delete(`${A}/roles/:code`, wrap(async (req, res) => {
    const code = String(req.params.code);
    await change(async (tx, a) => {
      if (!a.roles.has(code)) fail("Role not found.", 404);
      const n = holdersOf(a, code).length;
      if (n) fail(`${n} ${n === 1 ? "person holds" : "people hold"} this role. Take it off them first.`, 409);
      await tx`DELETE FROM role_permissions WHERE role_code = ${code}`; await tx`DELETE FROM roles WHERE code = ${code}`;
      await logChange(tx, me(req).username, `role:${code}`, "-", "role deleted");
    });
    res.json({ ok: true });
  }));

  // The matrix sends only what was ticked and unticked, so a second person's work on other boxes is kept.
  app.put(`${A}/matrix`, wrap(async (req, res) => {
    const { changes } = parse(z.object({ changes: z.array(z.object({ role: z.string(), add: knownCodes, remove: knownCodes })).min(1, "Nothing to save.").max(100) }), req.body), by = me(req).username;
    await change(async (tx, start) => {
      let a = start;
      for (const c of changes) {
        const r = a.roles.get(c.role) ?? fail(`Role ${c.role} not found.`, 404), add = c.add.filter((x) => !r.codes.has(x)), remove = c.remove.filter((x) => r.codes.has(x));
        notOwnRole(req, a, c.role); mustHold(req, add);
        const codes = new Set([...minus(r.codes, new Set(remove)), ...add]);
        const alone = add.find((x) => SCREEN_OF.has(x) && !codes.has(SCREEN_OF.get(x)!) && !BROUGHT.has(x));
        if (alone) fail(`${alone} needs ${SCREEN_OF.get(alone)}, the screen it is on.`);
        for (const x of add) { await tx`INSERT INTO role_permissions (role_code, permission_code) VALUES (${c.role}, ${x}) ON CONFLICT DO NOTHING`; await logChange(tx, by, `role:${c.role}`, x, "added"); }
        for (const x of remove) { await tx`DELETE FROM role_permissions WHERE role_code = ${c.role} AND permission_code = ${x}`; await logChange(tx, by, `role:${c.role}`, x, "removed"); }
        a = withRole(a, c.role, { codes });
      }
      await syncAreas(tx, start, a, by, Array.from(new Set(changes.flatMap((c) => holdersOf(start, c.role)))));
    });
    res.json({ ok: true });
  }));

  app.get(`${A}/people`, wrap(async (_req, res) => {
    const a = await loadAccess();
    res.json((await storage.listUsers()).map((u): AccessPerson => ({
      id: u.id, fullName: u.fullName, username: u.username, isAdmin: !!u.isAdmin, active: !!u.active, roles: a.rolesOf.get(u.id) ?? [], own: a.own.get(u.id) ?? [], areas: Array.from(a.areas.get(u.id) ?? []).sort(), stamp: stamp(a, u.id),
    })).sort((x, y) => Number(y.active) - Number(x.active) || x.fullName.localeCompare(y.fullName)));
  }));
  app.get(`${A}/people/export`, wrap(async (_req, res) => {
    forgetAccess(); // the register shows access as it is at this moment
    const a = await loadAccess();
    await sendExcel(res, registerWorkbook(await register(), a, await storage.listUsers()), "Access-Register");
  }));
  app.get(`${A}/permission-codes/export`, wrap(async (_req, res) => { await sendExcel(res, codesWorkbook(await register()), "Permission-Codes"); }));
  app.put(`${A}/people/:id`, wrap(async (req, res) => {
    const id = Number(req.params.id), u = me(req), by = u.username, target = `user:${id}`;
    const b = parse(z.object({ stamp: z.string(), roles: z.array(z.string()).max(50), areasOff: z.array(z.string()).max(60),
      own: z.array(z.object({ code: z.string().refine((c) => AREA_OF.has(c), "One of the permission codes doesn't exist."), effect: z.enum(["allow", "block"]), reason: z.string().trim().max(200).nullable() })).max(600) }), req.body);
    if (id === u.id) fail("You can't change your own access. Someone else has to do it.", 403);
    const person = await storage.getUser(id);
    if (!person) fail("User not found.", 404);
    if (person!.isAdmin) fail("Administrators have every permission, so there is nothing to change here.");
    if (new Set(b.own.map((o) => o.code)).size !== b.own.length) fail("A permission can be given or blocked, not both.");
    await change(async (tx, a) => {
      if (stamp(a, id) !== b.stamp) fail("Someone else has just changed this person's access. Close this window and open it again.", 409);
      const old = a.own.get(id) ?? [], roles = Array.from(new Set(b.roles)), hadRoles = a.rolesOf.get(id) ?? [];
      for (const r of roles) if (!a.roles.has(r)) fail(`Role ${r} not found.`, 404);
      const fresh = b.own.find((o) => !o.reason && old.every((x) => x.code !== o.code || x.effect !== o.effect));
      if (fresh) fail(`Write a short reason for ${fresh.code}.`);
      const after: Access = { ...a, rolesOf: new Map(a.rolesOf).set(id, roles), own: new Map(a.own).set(id, b.own) };
      const needed = areasOf(permissionsOfUser(after, id)), areas = new Set(minus(needed, new Set(b.areasOff)));
      after.areas = new Map(a.areas).set(id, areas);
      // What the person gains now, and what they would gain when an area or a role is switched on later.
      mustHold(req, new Set([...minus(usableCodes(after, id), usableCodes(a, id)), ...minus(permissionsOfUser(after, id), permissionsOfUser(a, id)), ...roles.filter((r) => !hadRoles.includes(r)).flatMap((r) => Array.from(a.roles.get(r)!.codes))]));
      for (const r of roles.filter((x) => !hadRoles.includes(x))) { await tx`INSERT INTO user_roles (user_id, role_code) VALUES (${id}, ${r}) ON CONFLICT DO NOTHING`; await logChange(tx, by, target, r, "role given"); }
      for (const r of hadRoles.filter((x) => !roles.includes(x))) { await tx`DELETE FROM user_roles WHERE user_id = ${id} AND role_code = ${r}`; await logChange(tx, by, target, r, "role taken away"); }
      for (const o of old) if (!b.own.some((x) => x.code === o.code)) { await tx`DELETE FROM user_permissions WHERE user_id = ${id} AND permission_code = ${o.code}`; await logChange(tx, by, target, o.code, o.effect === "allow" ? "removed" : "no longer blocked"); }
      for (const o of b.own) {
        const was = old.find((x) => x.code === o.code);
        if (was?.effect === o.effect && (was.reason ?? "") === (o.reason ?? "")) continue;
        await tx`INSERT INTO user_permissions (user_id, permission_code, effect, reason) VALUES (${id}, ${o.code}, ${o.effect}, ${o.reason}) ON CONFLICT (user_id, permission_code) DO UPDATE SET effect = EXCLUDED.effect, reason = EXCLUDED.reason`;
        if (was?.effect !== o.effect) await logChange(tx, by, target, o.code, o.effect === "allow" ? "added" : "blocked");
      }
      await saveAreas(tx, by, id, a.areas.get(id) ?? new Set(), areas);
    });
    res.json({ ok: true });
  }));

  app.get(`${A}/log`, wrap(async (_req, res) => {
    const people = new Map((await storage.listStoredUsers()).map((u) => [u.id, u.fullName])), whose = (t: string) => (t.startsWith("user:") ? people.get(Number(t.slice(5))) ?? "Deleted user" : t.replace(/^role:/, ""));
    const changes = await sql`SELECT id, at, changed_by, target, code, change FROM access_changes WHERE target <> 'starter-roles' ORDER BY id DESC LIMIT 200` as any[];
    const denials = await sql`SELECT id, at, user_id, area_code, permission_code, missing FROM access_denials ORDER BY id DESC LIMIT 200` as any[];
    res.json({ changes: changes.map((c) => ({ id: c.id, at: Number(c.at), by: c.changed_by, target: whose(c.target), code: c.code, change: c.change })),
      denials: denials.map((d) => ({ id: d.id, at: Number(d.at), person: people.get(d.user_id) ?? "Deleted user", access: d.area_code, permission: d.permission_code, missing: d.missing })) } satisfies AccessLog);
  }));

  // Names only: a code itself never changes.
  for (const [path, known] of [["areas", (c: string) => c in ACCESS_AREAS], ["permissions", (c: string) => AREA_OF.has(c)], ["prefixes", (c: string) => c in CODE_PREFIXES]] as [string, (c: string) => boolean][]) {
    app.put(`${A}/names/${path}/:code`, wrap(async (req: Request, res: Response) => {
      const code = String(req.params.code), b = parse(z.object({ name: z.string().trim().min(2, "Give it a name.").max(80), description: z.string().trim().max(200).default("") }), req.body);
      if (!known(code)) fail("That code doesn't exist.", 404);
      const r = await register(), list = path === "areas" ? r.areas : path === "prefixes" ? r.prefixes : r.codes, was = list.find((x) => x.code === code)!;
      if (list.some((x) => x.code !== code && x.name.toLowerCase() === b.name.toLowerCase())) fail("Another code already has that name.", 409);
      await change(async (tx) => {
        await tx`INSERT INTO access_names (code, name, description) VALUES (${code}, ${b.name}, ${b.description === DEFINITIONS.get(code) ? "" : b.description}) ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description`;
        if (was.name !== b.name) await logChange(tx, me(req).username, code, code, `renamed from ${was.name} to ${b.name}`);
      });
      res.json({ ok: true });
    }));
  }

  // Anyone signed in can ask. Those who can give access are told, once a day for the same permission.
  app.post(`${A}/request`, wrap(async (req, res) => {
    const u = me(req), { permission } = parse(z.object({ permission: z.string().refine((c) => AREA_OF.has(c), "That code doesn't exist.") }), req.body);
    const [asked] = await sql`SELECT 1 FROM access_changes WHERE target = ${`user:${u.id}`} AND code = ${permission} AND change = 'requested' AND at > ${Date.now() - 86_400_000}` as any[];
    if (!asked) {
      await logChange(sql, u.username, `user:${u.id}`, permission, "requested");
      const can = (await storage.listUsers()).filter((x) => x.active && x.id !== u.id && (x.isAdmin || x.codes?.includes("SYS009")));
      await notifyUserIds(can.map((x) => x.id), { category: "system", title: `${u.fullName} asked for access`, body: `${AREA_OF.get(permission)} and ${permission}`, linkPath: "/access/people" } as any);
    }
    res.json({ ok: true });
  }));
}
