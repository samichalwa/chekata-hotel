/**
 * Proves that the permission codes decide exactly as today's rights do. Run: npx tsx script/check-access.ts
 * Every address, with every whole right, single function, tick box and table limit, alone and with its menu.
 */
import express from "express";
import { createServer } from "node:http";
import { MODULE_FUNCTIONS } from "../shared/functions";
import { MODULE_KEYS, PERMISSION_TABLE_LABELS } from "../shared/schema";
import { ACTION_CODES, SCREEN_CODES } from "../shared/access-codes";
import { ACCESS_LINES, AREA_OF, codesNeeded, lineFor } from "../shared/access-map";
import { SAMPLES, codesAllow, codesFromToday, readToday, todayAllows, type Person } from "../server/access-compare";
import { SET_APART, areasOf, give, take } from "../shared/access-grants";
import { registerRoutes } from "../server/routes";
import { schemaReady, storage } from "../server/storage";

/** Agreed differences. Both only let someone read more on a screen they already have. */
const AGREED = new Set([
  "GET purchasing/orders/:id/lines", // "Return to supplier" shares the Goods receipts screen, so it shows the ordered lines too
  "POST access/request", // new: anyone signed in may ask for access
  "GET assets/maintenance-counts", "GET assets/:id/maintenance", // Job cards and Planned maintenance together are the whole Maintenance menu
]);

(async () => {
  await schemaReady;
  const app = express(); await registerRoutes(createServer(app), app);
  const today = readToday(app), bad = new Map<string, string[]>(), add = (k: string, who: string) => bad.set(k, [...(bad.get(k) ?? []), who]);


  for (const key of Array.from(today.keys())) if (!lineFor(...(key.replace(/:[A-Za-z]+/g, "1").split(" ") as [string, string]))) add(`No code: ${key}`, "");
  for (const l of ACCESS_LINES) {
    if (!today.has(l.key)) add(`No such address: ${l.key}`, "");
    if (lineFor(l.method, l.path.replace(/:[A-Za-z]+/g, "1"))?.key !== l.key) add(`Hidden by another line: ${l.key}`, "");
    for (const c of l.cases) for (const x of c.codes.split(/[|+]/).filter(Boolean)) if (!AREA_OF.has(x)) add(`Unknown code ${x}: ${l.key}`, "");
  }
  const used = new Set(SAMPLES.flatMap((s) => s.codes.split(/[|+]/)));
  console.log("Actions without an address yet:", ACTION_CODES.filter((a) => !used.has(a.code)).map((a) => `${a.code} ${a.name}`).join(", ") || "none");
  console.log("Screens without an address:", SCREEN_CODES.filter((s) => !used.has(s.code)).map((a) => `${a.code} ${a.name}`).join(", ") || "none");

  const TICKS = ["canEditMovieBookings", "canManageTablesList", "canManageMenuItemsList", "canCloseMaintenanceIssues", "canAdjustInventory", "canConfirmBookingWithoutPayment", "canCheckInWithoutId", "canEditBudget", "canApproveBudget"];
  const all = Object.fromEntries(TICKS.map((t) => [t, 1])), person = (permissions: string[], extra: object = {}): Person => ({ username: "x", isAdmin: 0, permissions: JSON.stringify(permissions), ...extra });
  const fns = Object.entries(MODULE_FUNCTIONS).flatMap(([m, f]) => f!.map((x) => `${m}:${x.id}`)), rights = [...MODULE_KEYS, ...fns] as string[];
  const cases: [string, Person, string[]][] = [["nothing", person([]), []], ["admin", { ...person([]), username: "admin", isAdmin: 1 }, []], ["another administrator", { ...person([]), isAdmin: 1 }, []], ["everything", person([...MODULE_KEYS], all), []], ["all tick boxes only", person([], all), []]];
  for (const r of rights) { cases.push([r, person([r]), []], [`${r} + ticks`, person([r], all), []]); for (const t of TICKS) cases.push([`${r} + ${t}`, person([r], { [t]: 1 }), []]); }
  for (const t of Object.keys(PERMISSION_TABLE_LABELS)) for (const r of [...rights, ...MODULE_KEYS.map((m) => `all but ${m}`)]) cases.push([`${r} without ${t}`, person(r.startsWith("all but ") ? MODULE_KEYS.filter((m) => m !== r.slice(8)) : [r], all), [t]]);
  for (let i = 0; i < rights.length; i++) for (let j = i + 1; j < rights.length; j++) cases.push([`${rights[i]} & ${rights[j]}`, person([rights[i], rights[j]], all), []]);
  for (const u of await storage.listStoredUsers()) cases.push([`user ${u.username}`, u as any, (await storage.listPermissionTableRulesForUser(u.id)).filter((r) => !r.canWrite).map((r) => r.tableKey)]);

  for (const c of Array.from(codesFromToday(person([]), new Set(), today).codes)) add(`Given to someone with no rights: ${c}`, "");
  let n = 0, agreed = 0;
  for (const [who, p, tables] of cases) {
    const blocked = new Set(tables), held = codesFromToday(p, blocked, today);
    for (const s of SAMPLES) {
      n++;
      const old = todayAllows(p, blocked, today.get(s.key) ?? [], s.asked), now = codesAllow(p, held, s.asked);
      if (!old && now && AGREED.has(s.key)) agreed++;
      else if (old !== now) add(`${old ? "allowed -> refused" : "refused -> allowed"}  ${s.key}  [${codesNeeded(s.asked)}]`, who);
    }
  }
  // Choosing one function must be enough to do its job: every address today's function reaches, except what is set apart.
  let jobs = 0;
  for (const code of Array.from(SET_APART)) if (!ACTION_CODES.some((a) => a.code === code)) add(`Set apart, but not an action: ${code}`, "");
  for (const f of Object.entries(MODULE_FUNCTIONS).flatMap(([m, list]) => list!.map((x) => ({ right: `${m}:${x.id}`, url: x.url })))) {
    const screen = SCREEN_CODES.find((s) => s.url === f.url)!.code, codes = give([], screen), held = { codes, areas: areasOf(codes) };
    for (const s of SAMPLES) if (todayAllows(person([f.right]), new Set(), today.get(s.key) ?? [], s.asked)) {
      jobs++;
      if (!codesAllow(person([]), held, s.asked) && !s.codes.split("|").every((c) => SET_APART.has(c))) add(`Function ${screen} (${f.right}) can't do ${s.key} [${s.codes}]`, "");
    }
    if (take(codes, screen).size) add(`Something is left after taking ${screen} away`, "");
  }
  for (const a of ACTION_CODES) { const c = give([], a.code); if (!c.has(a.screen)) add(`${a.code} comes without its screen`, ""); }
  console.log(`${jobs} tasks checked with one function chosen`);
  for (const [k, who] of Array.from(bad)) console.log(k, who.length > 1 || who[0] ? `(${who.length}: ${who.slice(0, 4).join("; ")})` : "");
  console.log(`${n} decisions for ${cases.length} sets of rights on ${today.size} addresses: ${bad.size} kinds of difference, ${agreed} agreed`);
  process.exit(bad.size ? 1 : 0);
})();
