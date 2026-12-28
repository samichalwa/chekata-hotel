export type Tier = { days: number; percent: number };
/** One set for rooms and one for halls. `noShow`: percent given back when the guest never comes. */
export type RuleSet = { tiers: Tier[]; noShow: number };
export type CancelRule = { on: boolean; rooms: RuleSet; halls: RuleSet };
export const NO_RULE: CancelRule = { on: false, rooms: { tiers: [{ days: 3, percent: 100 }, { days: 1, percent: 50 }], noShow: 0 }, halls: { tiers: [{ days: 7, percent: 100 }, { days: 3, percent: 50 }], noShow: 0 } };
export type CancelKind = "accommodation" | "facility" | "group_extra";
export type CancelCheck = { ruled: boolean; days: number; percent: number; paid: number; refund: number; kept: number; rule: string; canNoShow: boolean; noShowPercent: number; mayChange: boolean };
export type Cancellation = { kind: CancelKind; bookingId: number; noShow: boolean; percent: number | null; paid: number; refund: number; left: number; reason: string | null; by: string; at: number };

const d = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
const back = (p: number) => (p === 100 ? "full refund" : p === 0 ? "no refund" : `${p}% refund`);
/** The rule in one sentence, as the guest reads it. */
export function ruleText(r: RuleSet, what: "arrival" | "the event"): string {
  const t = [...r.tiers].sort((a, b) => b.days - a.days), parts = t.map((x) => `${back(x.percent)} if cancelled ${x.days === 0 ? `any time before ${what}` : `at least ${d(x.days)} before ${what}`}`);
  if (!t.length || (t[t.length - 1].days > 0 && t[t.length - 1].percent > 0)) parts.push(t.length ? "no refund after that" : "no refund once booked");
  const s = parts.join(", "); return `${s[0].toUpperCase()}${s.slice(1)}. If the guest does not come: ${back(r.noShow)}.`;
}
/** Days of notice, and the percent given back. */
export const percentFor = (r: RuleSet, days: number) => [...r.tiers].sort((a, b) => b.days - a.days).find((t) => days >= t.days)?.percent ?? 0;
