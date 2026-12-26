import { SCREEN_CODES } from "@shared/access-codes";
import { MODULE_FUNCTIONS } from "@shared/functions";

/**
 * The older rights, worked out from the permission codes. Notices, summaries and pages that still ask for a menu
 * right get the same answer the codes give. Nothing here is saved.
 */
const URL_CODE = new Map(SCREEN_CODES.filter((s) => s.url).map((s) => [s.url!, s.code]));
/** Two functions on one address: the action tells them apart. */
const OWN: Record<string, string> = { "shop:voids": "HSH002", "internal-requisitions:reverse": "REQ009", "purchasing:returns": "PUR011" };
/** Menus that were never split into functions. */
const WHOLE: Record<string, string[]> = {
  dashboard: ["GEN001", "GEN006"], facilities: ["EVT001"], "movie-room": ["EVT008"], kitchen: ["FNB009"], "fnb-costing": ["FNB015"], "meter-readings": ["MTR001"],
  budgeting: ["FIN009"], expenses: ["FIN029"], staff: ["HRM001"], attendance: ["HRM004"], hr: ["HRM011"], payroll: ["HRM014"], expiry: ["MNT008"],
  assets: ["AST001"], settings: ["SYS018"], integrity: ["SYS013"], "message-log": ["SYS015"], automations: ["SYS016"],
};
const FUNCTION_CODE = Object.entries(MODULE_FUNCTIONS).map(([module, fns]) => ({ module, functions: fns!.map((f) => ({ right: `${module}:${f.id}`, code: OWN[`${module}:${f.id}`] ?? URL_CODE.get(f.url)! })) }));

const TICK_CODES: Record<string, string[]> = {
  canEditMovieBookings: ["EVT010"], canManageTablesList: ["DEF010"], canManageMenuItemsList: ["DEF012"], canCloseMaintenanceIssues: ["MNT004"],
  canAdjustInventory: ["INV009", "REQ006", "PUR004", "PUR008"], canConfirmBookingWithoutPayment: ["ACC008", "EVT006"], canCheckInWithoutId: ["ACC009"],
  canEditBudget: ["FIN034"], canApproveBudget: ["FIN035"],
};

export function rightsFromCodes(codes: ReadonlySet<string>): string[] {
  const out = Object.entries(WHOLE).filter(([, any]) => any.some((c) => codes.has(c))).map(([m]) => m);
  for (const { module, functions } of FUNCTION_CODE) {
    const held = functions.filter((f) => codes.has(f.code)).map((f) => f.right);
    if (held.length === functions.length) out.push(module); else out.push(...held);
  }
  return out;
}
export const ticksFromCodes = (codes: ReadonlySet<string>) => Object.fromEntries(Object.entries(TICK_CODES).map(([t, any]) => [t, any.some((c) => codes.has(c)) ? 1 : 0]));
