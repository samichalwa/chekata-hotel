/**
 * The budget calculation: planning assumptions in, monthly budget lines out. No database and no screen, so the
 * server and the browser get the same figures. Percentages are whole numbers (35 means 35%). Months are "YYYY-MM".
 */
import { z } from "zod";

export const BUDGET_MONTHS = 36;
const month = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "Choose a month");
const money = z.number().min(0).max(1e10), pct = z.number().min(0).max(100), count = z.number().min(0).max(100000);
const three = z.tuple([money, money, money]), name = z.string().trim().min(1).max(80), id = z.string().regex(/^[a-z0-9_-]{1,40}$/);

export const COST_CODES = ["utilities", "maintenance", "marketing", "insurance", "admin"] as const;
export type CostCode = (typeof COST_CODES)[number];
const cost = z.object({ annual: three, before: money });

export const assumptionsSchema = z.object({
  startMonth: month,
  openingMonth: month,
  rooms: z.array(z.object({ id, name, count, rate: money })).max(20),
  occupancy: z.array(z.object({ from: pct, to: pct })).length(3),
  dayUse: z.tuple([pct, pct, pct]),
  dayUseRate: pct,
  season: z.array(z.number().min(0).max(5)).length(12),
  restaurant: z.object({ seats: count, sittings: z.number().min(0).max(20), share: pct, perNight: z.number().min(0).max(20), spend: money, foodCost: pct }),
  bar: z.object({ patrons: count, spend: money, markup: z.number().min(0).max(1000) }),
  movie: z.object({ seatsSold: count, shows: z.number().min(0).max(20), price: money }),
  conference: z.object({ delegates: count, minimum: count, events: z.number().min(0).max(100), rate: money }),
  staff: z.array(z.object({ id, position: name, count, salary: money, start: month.nullable() })).max(100),
  payroll: z.object({ raise: pct, benefits: pct, nita: money }),
  shops: z.array(z.object({ id, name, rent: money, start: month.nullable() })).max(60),
  streams: z.array(z.object({ id, name, unit: z.string().max(40), price: money.nullable(), volume: count.nullable(), start: month.nullable(), costPct: pct })).max(40),
  costs: z.object({ utilities: cost, maintenance: cost, marketing: cost, insurance: cost, admin: cost }),
  commission: z.object({ rate: pct, share: pct }),
  assets: z.array(z.object({ id, name, cost: money, years: z.number().min(1).max(50) })).max(20),
  loan: z.object({ amount: money, rate: z.number().min(0).max(100), years: z.number().min(0.5).max(40) }),
}).superRefine((a, ctx) => {
  if (a.openingMonth < a.startMonth || a.openingMonth > addMonths(a.startMonth, BUDGET_MONTHS - 1)) ctx.addIssue({ code: "custom", path: ["openingMonth"], message: "The opening month must fall inside the 36 budget months." });
  for (const k of ["rooms", "staff", "shops", "streams", "assets"] as const) if (new Set(a[k].map((x) => x.id)).size !== a[k].length) ctx.addIssue({ code: "custom", path: [k], message: "Two rows have the same reference. Remove one and add it again." });
});
export type Assumptions = z.infer<typeof assumptionsSchema>;

/** line -> month -> the amount set by hand in place of the calculated one. */
export const adjustmentsSchema = z.record(z.string().max(60), z.record(month, z.number().min(-1e10).max(1e10)));
export type Adjustments = z.infer<typeof adjustmentsSchema>;

export function addMonths(m: string, n: number): string {
  const i = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}
export const monthsFrom = (start: string, n = BUDGET_MONTHS) => Array.from({ length: n }, (_, i) => addMonths(start, i));
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
const daysIn = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
function weekendDays(m: string) {
  let n = 0;
  for (let d = 1; d <= daysIn(m); d++) if ([0, 6].includes(new Date(`${m}-${String(d).padStart(2, "0")}T00:00:00Z`).getUTCDay())) n++;
  return n;
}

export type Group = "income" | "direct" | "operating" | "below" | "cash";
/** `stream`: the income stream (Lists) that posted income is compared with. */
export type LineDef = { code: string; name: string; group: Group; stream?: string };

const STREAM_OF: Record<string, string> = { events: "special_events", water: "water_sales", bucket: "water_sales", wifi: "wifi_hotspot" };
export function budgetLinesOf(a: Assumptions): LineDef[] {
  return [
    { code: "rooms", name: "Rooms", group: "income", stream: "accommodation" },
    { code: "day_use", name: "Day-use rooms", group: "income", stream: "accommodation" },
    { code: "restaurant", name: "Restaurant", group: "income", stream: "restaurant" },
    { code: "bar", name: "Bar", group: "income", stream: "bar" },
    { code: "movie", name: "Movie room", group: "income", stream: "movie_seats" },
    { code: "conference", name: "Conference", group: "income", stream: "conference" },
    { code: "shop_rent", name: "Shop rent", group: "income", stream: "shop_rentals" },
    ...a.streams.map((s): LineDef => ({ code: `s_${s.id}`, name: s.name, group: "income", stream: STREAM_OF[s.id] ?? "other" })),
    { code: "food_cost", name: "Food cost", group: "direct" },
    { code: "bar_cost", name: "Bar stock cost", group: "direct" },
    { code: "other_direct", name: "Other direct costs", group: "direct" },
    { code: "payroll", name: "Payroll", group: "operating" },
    { code: "utilities", name: "Utilities", group: "operating" },
    { code: "maintenance", name: "Maintenance", group: "operating" },
    { code: "marketing", name: "Marketing and booking commission", group: "operating" },
    { code: "insurance", name: "Insurance and licences", group: "operating" },
    { code: "admin", name: "Administration", group: "operating" },
    { code: "depreciation", name: "Depreciation", group: "below" },
    { code: "interest", name: "Loan interest", group: "below" },
    { code: "principal", name: "Loan repayment", group: "cash" },
  ];
}
/** Budget lines that posted costs can be linked to. */
export const COST_LINES: { code: string; name: string }[] = [
  { code: "food_cost", name: "Food cost" }, { code: "bar_cost", name: "Bar stock cost" }, { code: "other_direct", name: "Other direct costs" }, { code: "payroll", name: "Payroll" },
  { code: "utilities", name: "Utilities" }, { code: "maintenance", name: "Maintenance" }, { code: "marketing", name: "Marketing and booking commission" }, { code: "insurance", name: "Insurance and licences" },
  { code: "admin", name: "Administration" }, { code: "depreciation", name: "Depreciation" }, { code: "interest", name: "Loan interest" },
];

export type Totals = { income: number; direct: number; operating: number; ebitda: number; below: number; profit: number; cash: number };
export type BudgetLineRow = LineDef & { calculated: number[]; amounts: number[]; byHand: boolean[] };
export type Budget = { months: string[]; lines: BudgetLineRow[]; totals: Totals[]; people: number[] };

/** What is worked out for one month. Kept apart from adjustments so a hand change can always be undone. */
export function calculateBudget(a: Assumptions, adjustments: Adjustments = {}): Budget {
  const months = monthsFrom(a.startMonth), defs = budgetLinesOf(a);
  const out: Record<string, number[]> = Object.fromEntries(defs.map((d) => [d.code, months.map(() => 0)])), people: number[] = [];
  const seasonOf = (m: string) => a.season[Number(m.slice(5, 7)) - 1];

  // Occupancy follows the season but keeps the yearly average that was entered. Years run from opening.
  const base = Array.from({ length: 36 }, (_, i) => { const y = a.occupancy[Math.floor(i / 12)]; return (y.from + ((i % 12) * (y.to - y.from)) / 11) / 100; });
  const seasonal = (value: (i: number) => number, i: number) => {
    const first = Math.floor(i / 12) * 12, year = Array.from({ length: 12 }, (_, k) => first + k);
    const plain = year.reduce((s, k) => s + value(k), 0), shaped = year.reduce((s, k) => s + value(k) * seasonOf(addMonths(a.openingMonth, k)), 0);
    return shaped ? (value(i) * seasonOf(addMonths(a.openingMonth, i)) * plain) / shaped : 0;
  };

  const roomCount = a.rooms.reduce((s, r) => s + r.count, 0), roomValue = a.rooms.reduce((s, r) => s + r.count * r.rate, 0);
  const monthlyRate = a.loan.rate / 1200, loanMonths = Math.round(a.loan.years * 12);
  const payment = !a.loan.amount ? 0 : monthlyRate ? (a.loan.amount * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -loanMonths)) : a.loan.amount / loanMonths;
  let owed = a.loan.amount;

  months.forEach((m, n) => {
    const i = monthsBetween(a.openingMonth, m), open = i >= 0, y = open ? Math.floor(i / 12) : 0, days = daysIn(m), set = (code: string, v: number) => { out[code][n] = v; };
    if (open) {
      const occupied = seasonal((k) => base[k], i), dayUse = seasonal((k) => a.dayUse[Math.floor(k / 12)] / 100, i);
      set("rooms", occupied * days * roomValue);
      set("day_use", dayUse * days * roomValue * (a.dayUseRate / 100));
      const r = a.restaurant, food = (r.seats * r.sittings * (r.share / 100) * days + r.perNight * occupied * roomCount * days) * r.spend;
      set("restaurant", food); set("food_cost", food * (r.foodCost / 100));
      const bar = a.bar.patrons * days * a.bar.spend;
      set("bar", bar); set("bar_cost", bar / (1 + a.bar.markup / 100));
      set("movie", a.movie.seatsSold * weekendDays(m) * a.movie.shows * a.movie.price);
      set("conference", Math.max(a.conference.minimum, Math.ceil(a.conference.delegates)) * a.conference.events * a.conference.rate);
      set("depreciation", a.assets.reduce((s, x) => s + (i < Math.round(x.years * 12) ? x.cost / x.years / 12 : 0), 0));
      if (i < loanMonths && owed > 0) { const interest = owed * monthlyRate, principal = Math.min(owed, payment - interest); owed -= principal; set("interest", interest); set("principal", principal); }
    }
    // Rent and the other streams count from their own start month, before or after the hotel opens.
    set("shop_rent", a.shops.reduce((s, x) => s + (x.start && x.start <= m ? x.rent : 0), 0));
    let direct = 0;
    for (const s of a.streams) if (s.start && s.start <= m && s.price && s.volume) { const v = s.price * s.volume; set(`s_${s.id}`, v); direct += v * (s.costPct / 100); }
    set("other_direct", direct);

    let pay = 0, heads = 0;
    for (const p of a.staff) if ((p.start ?? a.openingMonth) <= m) { pay += p.count * p.salary; heads += p.count; }
    people.push(heads);
    set("payroll", pay * Math.pow(1 + a.payroll.raise / 100, y) * (1 + a.payroll.benefits / 100) + heads * a.payroll.nita);
    for (const c of COST_CODES) set(c, open ? a.costs[c].annual[y] / 12 : a.costs[c].before);
    out.marketing[n] += (out.rooms[n] + out.day_use[n]) * (a.commission.rate / 100) * (a.commission.share / 100);
  });

  const lines = defs.map((d): BudgetLineRow => {
    const hand = adjustments[d.code] ?? {}, calculated = out[d.code].map((v) => Math.round(v * 100) / 100);
    return { ...d, calculated, amounts: calculated.map((v, i) => hand[months[i]] ?? v), byHand: months.map((m) => hand[m] !== undefined) };
  });
  return { months, lines, totals: totalsOf(lines, months.length), people };
}

export function totalsOf(lines: { group: Group; amounts: number[] }[], n: number): Totals[] {
  return Array.from({ length: n }, (_, i) => {
    const sum = (g: Group) => lines.reduce((s, l) => s + (l.group === g ? l.amounts[i] : 0), 0);
    const income = sum("income"), direct = sum("direct"), operating = sum("operating"), below = sum("below"), ebitda = income - direct - operating;
    // Depreciation is not cash; interest and repayments are.
    const interest = (lines as any[]).find((l) => l.code === "interest")?.amounts[i] ?? 0;
    return { income, direct, operating, ebitda, below, profit: ebitda - below, cash: ebitda - interest - sum("cash") };
  });
}

/** The planning model's figures. The hotel's opening month is a planning date until the Owner sets it. */
export function startingAssumptions(): Assumptions {
  const staff: [string, number, number][] = [["Operations Manager", 1, 60000], ["Front Office Associate (AM/PM flex)", 1, 20000], ["Accounts / eTIMS (part-time 3–4 days/wk)", 1, 12000], ["Chef (Head of Kitchen)", 1, 30000], ["Cook", 1, 22000],
    ["F&B Service / Waitstaff", 2, 15000], ["Bartender", 1, 18000], ["Housekeeping Attendant (incl. Laundry)", 2, 15000], ["Maintenance Technician", 1, 10000], ["Security", 1, 12000], ["Pool Attendant / grounds", 1, 15000], ["Conference/Events Coordinator", 0, 20000], ["Stores / Receiving", 0, 22000]];
  const streams: [string, string, string, number | null, number | null, string | null][] = [["events", "Special events", "Event", null, null, null], ["electricity", "Shop electricity", "kWh", 32, null, "2027-01"], ["water", "Metered water", "Average month", 7738.75, 1, "2026-11"],
    ["bucket", "Bucket and bulk water", "Sale", null, null, null], ["wifi", "Wi-Fi hotspot", "1,000 MB", 500, null, null], ["shop", "Hotel shop", "Sale", null, null, "2026-12"], ["printing", "Printing and copying", "Page", null, null, "2026-12"],
    ["pool", "Swimming pool", "Entry", null, null, null], ["laundry", "Guest laundry", "Load", null, null, null], ["showers", "Showers", "Ticket", null, null, null]];
  const cost = (...annual: [number, number, number]) => ({ annual, before: 0 });
  return {
    startMonth: "2027-01", openingMonth: "2027-07",
    rooms: [{ id: "standard", name: "Standard rooms", count: 8, rate: 2500 }, { id: "executive", name: "Executive rooms", count: 2, rate: 4500 }],
    occupancy: [{ from: 35, to: 55 }, { from: 55, to: 55 }, { from: 56, to: 64 }],
    dayUse: [4, 5, 6], dayUseRate: 80,
    season: [1, 1.02, 0.95, 0.9, 0.92, 0.98, 1, 1.05, 1, 0.94, 0.96, 1.18],
    restaurant: { seats: 50, sittings: 2, share: 10, perNight: 1.2, spend: 500, foodCost: 35 },
    bar: { patrons: 6, spend: 300, markup: 15 },
    movie: { seatsSold: 18, shows: 3, price: 50 },
    conference: { delegates: 60, minimum: 30, events: 1, rate: 1200 },
    staff: staff.map(([position, count, salary], i) => ({ id: `p${i + 1}`, position, count, salary, start: null })),
    payroll: { raise: 8, benefits: 7.5, nita: 50 },
    shops: ([["SH01", 5000, null], ["SH02", 5500, null], ["SH03", 6000, null], ["SH04", 7000, "2027-01"], ["SH05", 6000, null]] as [string, number, string | null][]).map(([name, rent, start]) => ({ id: name.toLowerCase(), name, rent, start })),
    streams: streams.map(([id, name, unit, price, volume, start]) => ({ id, name, unit, price, volume, start, costPct: 0 })),
    costs: { utilities: cost(600000, 650000, 700000), maintenance: cost(240000, 408000, 444000), marketing: cost(600000, 400000, 400000), insurance: cost(200000, 200000, 200000), admin: cost(900000, 700000, 700000) },
    commission: { rate: 12, share: 20 },
    assets: [{ id: "building", name: "Building and fit-out", cost: 35000000, years: 10 }, { id: "equipment", name: "Equipment and furniture", cost: 10000000, years: 7 }],
    loan: { amount: 7000000, rate: 18, years: 6 },
  };
}
