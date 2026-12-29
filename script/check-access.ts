/**
 * Proves that every address is covered by permission codes, and that one function brings what it needs. Run: npx tsx script/check-access.ts
 */
import express from "express";
import { createServer } from "node:http";
import { ACTION_CODES, SCREEN_CODES } from "../shared/access-codes";
import { ACCESS_LINES, AREA_OF, lineFor, type Asked } from "../shared/access-map";
import { SET_APART, areasOf, give, take } from "../shared/access-grants";
import { codesAllow } from "../server/access-compare";
import { requireAuth } from "../server/auth";
import { registerRoutes } from "../server/routes";
import { schemaReady } from "../server/storage";

const SAMPLES = ACCESS_LINES.flatMap((l) => l.cases.map((c) => ({
  key: l.key, codes: c.codes,
  asked: { method: l.method, path: l.path.replace(/:[A-Za-z]+/g, "1"), query: {}, body: !c.when ? { sample: 1, note: "x" } : "only" in c.when ? { [c.when.only]: "x" } : "has" in c.when ? { [c.when.has]: 1, name: "x" } : { [c.when.field]: c.when.is } } as Asked,
})));

(async () => {
  await schemaReady;
  const app = express(); await registerRoutes(createServer(app), app);
  const bad: string[] = [], served = new Set<string>();
  let signedIn = false; // addresses registered before the sign-in check are public
  for (const layer of (app as any).router.stack) {
    const r = layer.route;
    if (!r && layer.handle === requireAuth) signedIn = true;
    if (!signedIn || !r || typeof r.path !== "string" || !r.path.startsWith("/api/") || r.methods._all || r.methods.propfind) continue;
    if (r.path === "/api/inventory/stock-take/:file") continue; // only checks the store; the file addresses behind it have codes
    for (const m of Object.keys(r.methods)) if (m !== "head") served.add(`${m.toUpperCase()} ${r.path.slice(5)}`);
  }
  for (const key of Array.from(served)) if (!lineFor(...(key.replace(/:[A-Za-z]+/g, "1").split(" ") as [string, string]))) bad.push(`No code: ${key}`);
  for (const l of ACCESS_LINES) {
    if (!served.has(l.key)) bad.push(`No such address: ${l.key}`);
    if (lineFor(l.method, l.path.replace(/:[A-Za-z]+/g, "1"))?.key !== l.key) bad.push(`Hidden by another line: ${l.key}`);
    for (const c of l.cases) for (const x of c.codes.split(/[|+]/).filter(Boolean)) if (!AREA_OF.has(x)) bad.push(`Unknown code ${x}: ${l.key}`);
  }
  const used = new Set(SAMPLES.flatMap((s) => s.codes.split(/[|+]/))), person = { username: "x", isAdmin: 0 };
  console.log("Actions without an address:", ACTION_CODES.filter((a) => !used.has(a.code)).map((a) => `${a.code} ${a.name}`).join(", ") || "none");
  for (const s of SAMPLES) if (s.codes && codesAllow(person, { codes: new Set(), areas: new Set() }, s.asked)) bad.push(`Open to someone with no permissions: ${s.key}`);
  for (const code of Array.from(SET_APART)) if (!ACTION_CODES.some((a) => a.code === code)) bad.push(`Set apart, but not an action: ${code}`);
  // Each screen or action, given on its own, opens every address that asks for it alone, and leaves nothing behind when taken away.
  let jobs = 0;
  for (const { code } of [...SCREEN_CODES, ...ACTION_CODES]) {
    const codes = give([], code), held = { codes, areas: areasOf(codes) };
    for (const s of SAMPLES) if (s.codes.split("|").includes(code)) { jobs++; if (!codesAllow({ ...person, username: "admin" }, held, s.asked)) bad.push(`${code} can't do ${s.key} [${s.codes}]`); }
  }
  for (const s of SCREEN_CODES) if (take(give([], s.code), s.code).size) bad.push(`Something is left after taking ${s.code} away`);
  for (const a of ACTION_CODES) if (!give([], a.code).has(a.screen)) bad.push(`${a.code} comes without its screen`);
  bad.forEach((b) => console.log(b));
  console.log(`${served.size} addresses, ${jobs} tasks checked, ${bad.length} problems`);
  process.exit(bad.length ? 1 : 0);
})();
