/** Proves the budget gives the planning model's yearly figures when it starts and opens in July 2027, the month the model used, with all five shops let. Run: npx tsx script/check-budget.ts */
import { INCOME_LINES, matchIncomeLines, calculateBudget, financialYears, startingAssumptions, assumptionsSchema, type Assumptions } from "../shared/budget-model";
const a = { ...startingAssumptions(), startMonth: "2027-07", openingMonth: "2027-07" }; assumptionsSchema.parse(a);
const b = calculateBudget(a), year = (v: number[], y: number) => v.slice(y * 12, y * 12 + 12).reduce((s, x) => s + x, 0);
const WANT: Record<string, number[]> = {
  accommodation: [5113112.32, 6245868.91, 6857999.99], restaurant: [2817599.75, 3029638.66, 3138764.45], bar: [658800, 657000, 657000], movie_seats: [280800, 283500, 283500], conference: [864000, 864000, 864000],
  shop_rentals: [354000, 354000, 354000], water_bills: [92865, 92865, 92865], payroll: [3348900, 3616188, 3904859.04], marketing: [722714.7, 549900.85, 564592], interest: [1203093.07, 1063663.99, 896960.05], principal: [712761.38, 852190.46, 1018894.4],
};
const TOTAL: Record<string, number[]> = { income: [10181177.07, 11526872.56, 12248129.44], ebitda: [2610532.9, 3771101.83, 4064802.49], profit: [-3521131.6, -2221133.59, -1760728.99], cash: [694678.45, 1855247.38, 2148948.04] };
let bad = 0;
// The model's own administration split rounds 4 KES up in years 2 and 3.
const see = (k: string, y: number, got: number, want: number, slack = 1) => { const ok = Math.abs(got - want) <= slack; if (!ok) bad++; console.log(ok ? "ok " : "BAD", k, `year ${y + 1}`, got.toFixed(2), want.toFixed(2)); };
for (const [k, w] of Object.entries(WANT)) w.forEach((v, y) => see(k, y, year(b.lines.find((l) => l.code === k)!.amounts, y), v));
for (const [k, w] of Object.entries(TOTAL)) w.forEach((v, y) => see(k, y, year(b.totals.map((t) => (t as any)[k]), y), v, y && k !== "income" ? 5 : 1));
// A budget that started in March is moved to January to December years: nothing in January and February, every later month as it was.
const base = startingAssumptions(), march: Assumptions = { ...base, startMonth: "2027-03", shops: base.shops.map((x, i) => (i ? x : { ...x, start: "2026-11" })), staff: base.staff.map((x, i) => (i ? x : { ...x, start: "2026-12" })), costs: { ...base.costs, admin: { ...base.costs.admin, before: 9000 } }, openingMonth: "2027-05", monthly: { "staff.p2.count": { "2027-03": 1, "2030-01": 4 } } };
const was = calculateBudget(march), now = calculateBudget(assumptionsSchema.parse(financialYears(march)));
const same = now.months[0] === "2027-01" && now.months[35] === "2029-12" && now.lines.every((l, k) => l.amounts.every((v, i) => (i < 2 ? v === 0 : v === was.lines[k].amounts[i - 2])));
console.log(same ? "ok " : "BAD", "January to December years keep every month's figures"); if (!same) bad++;
// A budget saved with the earlier income lines keeps its totals, and unused lines the app doesn't have are dropped.
const row = (id: string, price: number | null = null, volume: number | null = null) => ({ id, name: id, unit: "", price, volume, start: "2027-03", costPct: 0 });
const old: Assumptions = { ...base, streams: [row("events"), row("electricity", 32, 10), row("water", 7738.75, 1), row("pool"), row("showers", 50, 4)], monthly: { "streams.pool.volume": { "2027-04": 0 } } };
const moved = matchIncomeLines(old, { rooms: { "2027-04": 100000 }, s_electricity: { "2027-05": 900 }, s_pool: { "2027-06": 1500 }, movie: { "2027-06": 5 } }), after = calculateBudget(moved.assumptions, moved.adjustments), plain = calculateBudget(old);
const at = (code: string, m: string) => after.lines.find((l) => l.code === code)!.amounts[after.months.indexOf(m)], part = (code: string, m: string) => plain.parts[code][plain.months.indexOf(m)];
const kept = Math.abs(at("accommodation", "2027-04") - 100000 - part("day_use", "2027-04")) < 0.01 && at("shop_rentals", "2027-05") === 30400 && at("other", "2027-06") === 1700 && at("movie_seats", "2027-06") === 5 && !moved.assumptions.streams.some((s) => s.id === "pool") && moved.assumptions.streams.some((s) => s.id === "showers")
  && after.lines.filter((l) => l.group === "income").map((l) => l.name).join() === INCOME_LINES.map((l) => l[1]).join();
console.log(kept ? "ok " : "BAD", "earlier income lines move to the app's lines"); if (!kept) bad++;
// Every income row in a new budget has a start month, so a figure entered later counts straight away.
const dated = [...base.shops, ...base.streams].every((x) => x.start === "2027-03");
console.log(dated ? "ok " : "BAD", "every shop and income row starts in March 2027"); if (!dated) bad++;
process.exit(bad ? 1 : 0);
