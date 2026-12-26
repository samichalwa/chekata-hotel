/** Every old right turned into codes and back must come out the same. Run: npx tsx script/check-shadow.ts */
import express from "express"; import { createServer } from "node:http";
import { MODULE_FUNCTIONS } from "../shared/functions"; import { MODULE_KEYS } from "../shared/schema";
import { codesFromToday, readToday } from "../server/access-compare"; import { rightsFromCodes, ticksFromCodes } from "../server/access-shadow";
import { registerRoutes } from "../server/routes"; import { schemaReady } from "../server/storage";
/** Expected: two functions share one screen, so the screen's own function shows too; Taxes no longer needs the Settings menu. */
const EXPECTED = new Set(["settings", "shop:voids", "internal-requisitions:reverse", "purchasing:returns"]);
(async () => {
  await schemaReady; const app = express(); await registerRoutes(createServer(app), app); const today = readToday(app); let bad = 0;
  const rights = [...MODULE_KEYS, ...Object.entries(MODULE_FUNCTIONS).flatMap(([m, f]) => f!.map((x) => `${m}:${x.id}`))] as string[];
  for (const r of rights) {
    const { codes } = codesFromToday({ username: "x", isAdmin: 0, permissions: JSON.stringify([r]) }, new Set(), today), back = rightsFromCodes(codes);
    if (back.join() !== r && !EXPECTED.has(r)) { bad++; console.log(`${r} -> ${back.join(", ") || "nothing"}   [${Array.from(codes).join(" ")}]`); }
    const t = Object.entries(ticksFromCodes(codes)).filter(([, v]) => v).map(([k]) => k); if (t.length) console.log("  tick from", r, t.join());
  }
  console.log(`${rights.length} rights, ${bad} differ`); process.exit(bad ? 1 : 0);
})();
