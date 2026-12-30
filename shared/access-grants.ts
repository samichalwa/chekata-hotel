import { ACTION_CODES, SCREEN_CODES } from "./access-codes";
import type { OwnPermission } from "./access-types";

/**
 * Giving one permission gives everything needed to do that job: choose "Meter readings" and the person can open
 * the screen, see what it shows and save readings. The User Access code of each area comes with it.
 * Used wherever permissions are assigned, so nobody has to know which codes belong together.
 */

/** Not needed for the daily job, or needs more trust: approvals, cancelling, deleting, reversing, credit notes, overrides. Shown beside the function, never ticked by themselves. */
export const SET_APART = new Set(`
ACC006 ACC007 ACC008 ACC009 ACC012 ACC013 ACC017 ACC020 ACC023 ACC025 ACC026 EVT004 EVT005 EVT006 EVT010 EVT011 EVT014 EVT015 EVT019 CSH004 HSK008 INS004 FNB005 FNB006 HSH002 HSH008 TEN008 TEN012 TEN020
WAT003 WAT004 WAT008 WAT010 WAT011 REQ003 REQ006 REQ009 PUR003 PUR004 PUR007 PUR008 PUR011 PUR012 PUR015 PUR017 INV010 INV011
FIN003 FIN015 FIN016 FIN020 FIN021 FIN022 FIN025 FIN031 FIN034 FIN035 HRM003 HRM008 HRM013 HRM016 HRM017 HRM021 MNT004 MNT005 AST004 AST005 VEH002 VEH008 HRM023 LOG003 LOG004 LOG006 FNB023 ACC034 SYS003 SYS007 SYS022 SYS024 SYS026 SYS028 SYS030 SYS032 SYS034 SYS036 SYS038 SYS040 SYS042 SYS043 SYS045 SYS047 SYS049`.trim().split(/\s+/));

/** Work a screen needs from another one. Only that one permission comes along, not the other screen. */
const FROM_ELSEWHERE: Record<string, string[]> = {
  HSK001: ["MNT002"], HSK003: ["MNT002"], HSK004: ["MNT002"], HSK006: ["MNT002"], // report a fault
  ACC010: ["HSK002"], // clean a room
  PUR005: ["PUR010"], // the Receive button on an order
};

/** Permissions that may stand without their own screen. */
export const BROUGHT = new Set(Object.values(FROM_ELSEWHERE).flat());

/** The screen each action is on. */
export const ACTION_SCREEN = new Map(ACTION_CODES.map((a) => [a.code, a.screen]));
const ACTIONS = new Map(SCREEN_CODES.map((s) => [s.code, ACTION_CODES.filter((a) => a.screen === s.code).map((a) => a.code)]));
const AREA = new Map([...SCREEN_CODES, ...ACTION_CODES].map((c) => [c.code, c.area as string]));

/** What comes with a code. A screen brings its daily actions; an action brings its screen, so it can be used. */
export function comesWith(code: string): string[] {
  const screen = ACTION_SCREEN.get(code);
  if (screen) return [code, screen];
  return [code, ...(ACTIONS.get(code) ?? []).filter((a) => !SET_APART.has(a)), ...(FROM_ELSEWHERE[code] ?? [])];
}
export const give = (held: Iterable<string>, code: string) => new Set([...Array.from(held), ...comesWith(code)]);

/** Taking a screen away takes its actions, and what it brought from elsewhere unless something else still needs it. */
export function take(held: Iterable<string>, code: string): Set<string> {
  const left = new Set(held);
  left.delete(code);
  for (const a of ACTIONS.get(code) ?? []) left.delete(a);
  for (const a of FROM_ELSEWHERE[code] ?? []) if (!left.has(ACTION_SCREEN.get(a)!) && !Object.entries(FROM_ELSEWHERE).some(([s, list]) => left.has(s) && list.includes(a))) left.delete(a);
  return left;
}
/** The person's own entries that turn what their roles give into what is wanted: extras are given, the rest of the roles' codes blocked. Entries that still fit are kept. */
export function ownFor(want: ReadonlySet<string>, fromRoles: ReadonlySet<string>, own: OwnPermission[]): OwnPermission[] {
  const next = own.filter((o) => (o.effect === "allow" ? want.has(o.code) : !want.has(o.code))), has = new Set(next.map((o) => o.code));
  for (const c of Array.from(want)) if (!fromRoles.has(c) && !has.has(c)) next.push({ code: c, effect: "allow", reason: null });
  for (const c of Array.from(fromRoles)) if (!want.has(c) && !has.has(c)) next.push({ code: c, effect: "block", reason: null });
  return next;
}
/** The User Access codes that a set of permissions needs. */
export const areasOf = (codes: Iterable<string>) => new Set(Array.from(codes, (c) => AREA.get(c)!).filter(Boolean));
