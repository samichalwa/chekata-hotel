import { readFileSync } from "node:fs";
import { ACCESS_AREAS, ACTION_CODES, CODE_PREFIXES, SCREEN_CODES, screenAt } from "../shared/access-codes";
import { DEFINITIONS, ELSEWHERE, PLACES } from "../server/access-definitions";

/** Stops a build when a page has no code of its own, or a code is wrong or used twice. */
export function checkCodes() {
  const bad: string[] = [], all = [...SCREEN_CODES, ...ACTION_CODES], read = (f: string) => readFileSync(f, "utf8");
  const twice = (what: string, list: string[]) => list.forEach((v, i) => { if (list.indexOf(v) !== i) bad.push(`${what} used twice: ${v}`); });
  twice("Code", all.map((c) => c.code)); twice("Name", all.map((c) => c.name)); twice("Address", SCREEN_CODES.flatMap((s) => s.url ?? []));
  for (const c of all) {
    if (!/^[A-Z]{3}\d{3}$/.test(c.code) || !CODE_PREFIXES[c.code.slice(0, 3)]) bad.push(`Not a valid code: ${c.code}`);
    if (!ACCESS_AREAS[c.area]) bad.push(`${c.code} has no area`);
  }
  for (const c of all) if (!DEFINITIONS.get(c.code)?.trim() || DEFINITIONS.get(c.code)!.length > 200) bad.push(`${c.code} needs a definition of up to 200 letters (server/access-definitions.ts)`);
  for (const c of [...Array.from(DEFINITIONS.keys()), ...Object.keys(ELSEWHERE)]) if (!all.some((x) => x.code === c)) bad.push(`Definition for a code that doesn't exist: ${c}`);
  const own = new Set(SCREEN_CODES.map((s) => s.url));
  const pages = [
    ...Array.from(read("client/src/lib/menu.ts").matchAll(/url: "([^"]+)"/g), (m) => m[1]),
    ...Array.from(read("client/src/lib/tenancy.ts").matchAll(/slug: "([^"]*)", title/g), (m) => (m[1] ? `/tenants/${m[1]}` : "/tenants")),
  ];
  // Where each page is in the menu, as the Excel downloads say it.
  const places: Record<string, string> = {}, titles = new Map(Array.from(read("client/src/lib/tenancy.ts").matchAll(/slug: "([^"]*)", title: "([^"]+)"/g), (m) => [m[1], m[2]]));
  let group = "";
  for (const line of read("client/src/lib/menu.ts").split("\n")) {
    group = line.match(/\{ label: "([^"]+)", block/)?.[1] ?? group;
    const item = line.match(/sub: "([^"]+)", title: "([^"]+)", url: "([^"]+)"/), tenants = line.match(/tenancy\("([^"]+)", \[(.*)\]\)/);
    if (item) places[item[3]] ??= [group, item[1], item[2]].join(" → ");
    if (tenants) for (const m of Array.from(tenants[2].matchAll(/"([^"]*)"/g))) places[m[1] ? `/tenants/${m[1]}` : "/tenants"] = [group, tenants[1], titles.get(m[1])].join(" → ");
  }
  for (const s of SCREEN_CODES) if (s.url && places[s.url] !== PLACES[s.url]) bad.push(`${s.code} is at "${places[s.url] ?? "the top of the menu"}", but server/access-definitions.ts says "${PLACES[s.url] ?? "nothing"}"`);
  for (const p of Array.from(new Set(pages))) if (!own.has(p)) bad.push(`Page without a code: ${p}`);
  for (const m of Array.from(read("client/src/App.tsx").matchAll(/<Route path="([^":]+?)\/?(?::[^"]*)?"/g))) if (!screenAt(m[1]) && !SCREEN_CODES.some((c) => c.url?.startsWith(`${m[1]}/`))) bad.push(`Route without a code: ${m[1]}`);
  if (bad.length) throw new Error(`Access codes (shared/access-codes.ts):\n${bad.join("\n")}`);
  console.log(`access codes: ${SCREEN_CODES.length} screens, ${ACTION_CODES.length} actions`);
}
