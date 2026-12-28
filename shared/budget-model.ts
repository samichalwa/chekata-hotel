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

/** assumption -> month -> the value entered for that month alone, in place of the one the starting figures give. */
const monthlySchema = z.record(z.string().max(90), z.record(month, money));
export type Monthly = z.infer<typeof monthlySchema>;
const PERCENT = /^(occupancy|dayUse|dayUseRate|restaurant\.(share|foodCost)|payroll\.benefits|commission\.(rate|share)|streams\..+\.costPct)$/;
const SMALL: Record<string, number> = { "restaurant.sittings": 20, "restaurant.perNight": 20, "bar.markup": 1000, "movie.shows": 20, "conference.events": 100 };
const COUNT = /^(restaurant\.seats|bar\.patrons|movie\.seatsSold|conference\.(delegates|minimum)|(rooms|staff)\..+\.count|streams\..+\.volume)$/;
/** The largest value allowed, the same as in the starting figures. */
export const maxOf = (key: string) => (PERCENT.test(key) ? 100 : SMALL[key] ?? (COUNT.test(key) ? 100000 : 1e10));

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
  /** Missing from budgets made before months could be set one by one. */
  monthly: monthlySchema.optional(),
}).superRefine((a, ctx) => {
  for (const [key, by] of Object.entries(a.monthly ?? {})) if (Object.values(by).some((v) => v > maxOf(key))) ctx.addIssue({ code: "custom", path: ["monthly"], message: `A monthly value is above the highest allowed, ${maxOf(key).toLocaleString("en-KE")}.` });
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
export const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
const daysIn = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
function weekendDays(m: string) {
  let n = 0;
  for (let d = 1; d <= daysIn(m); d++) if ([0, 6].includes(new Date(`${m}-${String(d).padStart(2, "0")}T00:00:00Z`).getUTCDay())) n++;
  return n;
}

export type Group = "income" | "direct" | "operating" | "below" | "cash";
/** `stream`: the income stream (Lists) that posted income is compared with. */
export type LineDef = { code: string; name: string; group: Group; stream?: string };

/** The app's income streams (Lists), in the same order and wording. The budget has one income line for each. */
export const INCOME_LINES: [string, string][] = [["accommodation", "Accommodation"], ["bar", "Bar"], ["restaurant", "Restaurant"], ["conference", "Conference"], ["special_events", "Special Events"], ["movie_seats", "Movie Seats"],
  ["shop_rentals", "Shop Rent & Electricity"], ["wifi_hotspot", "WiFi Hotspot"], ["water_sales", "Water Sales"], ["water_bills", "Metered Water Bills"], ["hotel_shop", "Hotel Shop"], ["other", "Other"]];
/** Rows every budget has under Other income: reference, name, unit, stream. A row somebody adds counts under Other. */
const STREAM_ROWS: [string, string, string, string][] = [["events", "Special Events", "Event", "special_events"], ["electricity", "Shop Rent & Electricity: electricity", "kWh", "shop_rentals"], ["water", "Metered Water Bills", "Average month", "water_bills"],
  ["bucket", "Water Sales", "Sale", "water_sales"], ["wifi", "WiFi Hotspot", "1,000 MB", "wifi_hotspot"], ["shop", "Hotel Shop", "Sale", "hotel_shop"], ["other", "Other", "", "other"]];
export const isAppStream = (id: string) => STREAM_ROWS.some((r) => r[0] === id);
/** Rows in budgets made before the income lines followed the app. */
const RETIRED = ["printing", "pool", "laundry", "showers"];

/** The calculated amounts that make up each income line. Budgets saved earlier had a line for each of these. */
export const incomeParts = (a: Assumptions): { code: string; name: string; stream: string }[] => [
  { code: "rooms", name: "Accommodation: rooms", stream: "accommodation" }, { code: "day_use", name: "Accommodation: day use", stream: "accommodation" }, { code: "restaurant", name: "Restaurant", stream: "restaurant" }, { code: "bar", name: "Bar", stream: "bar" },
  { code: "movie", name: "Movie room", stream: "movie_seats" }, { code: "conference", name: "Conference", stream: "conference" }, { code: "shop_rent", name: "Shop rent", stream: "shop_rentals" },
  ...a.streams.map((s) => ({ code: `s_${s.id}`, name: s.name, stream: STREAM_ROWS.find((r) => r[0] === s.id)?.[3] ?? "other" })),
];

/** Brings a saved budget to the app's income lines. Amounts set by hand on an earlier line move to the line it now belongs to, so totals stay the same. */
export function matchIncomeLines(a: Assumptions, adjustments: Adjustments): { assumptions: Assumptions; adjustments: Adjustments } {
  const parts = incomeParts(a), old = parts.filter((p) => p.code !== p.stream && adjustments[p.code]), next: Adjustments = { ...adjustments };
  if (old.length) {
    const b = calculateBudget(a);
    for (const p of old) {
      delete next[p.code];
      for (const m of Object.keys(adjustments[p.code])) {
        const n = b.months.indexOf(m);
        if (n < 0 || adjustments[p.stream]?.[m] !== undefined) continue;
        const v = parts.reduce((s, x) => s + (x.stream === p.stream ? adjustments[x.code]?.[m] ?? b.parts[x.code][n] : 0), 0);
        next[p.stream] = { ...next[p.stream], [m]: Math.round(v * 100) / 100 };
      }
    }
  }
  const blank = (s: Assumptions["streams"][number]) => s.price === null && s.volume === null && !Object.entries(a.monthly ?? {}).some(([k, by]) => k.startsWith(`streams.${s.id}.`) && Object.values(by).some(Boolean));
  const streams = a.streams.filter((s) => !(RETIRED.includes(s.id) && blank(s))).map((s) => ({ ...s, name: STREAM_ROWS.find((r) => r[0] === s.id)?.[1] ?? s.name }));
  for (const [id, name, unit] of STREAM_ROWS) if (!streams.some((s) => s.id === id)) streams.push({ id, name, unit, price: null, volume: null, start: a.openingMonth, costPct: 0 });
  return { assumptions: tidyMonthly({ ...a, streams }), adjustments: next };
}

export function budgetLines(): LineDef[] {
  return [
    ...INCOME_LINES.map(([code, name]): LineDef => ({ code, name, group: "income", stream: code })),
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
export type Budget = { months: string[]; lines: BudgetLineRow[]; totals: Totals[]; people: number[]; drivers: Driver[]; /** Calculated income before it is put together into lines. */ parts: Record<string, number[]> };

export type DriverSection = "staff" | "rooms" | "food" | "shops" | "streams" | "costs";
/** How months are put together: added up, averaged, or the figure at the end (people in post). */
export type DriverKind = "sum" | "avg" | "end";
/** One assumption, month by month. `closed`: the hotel isn't open that month, so it doesn't apply. */
export type Driver = { key: string; section: DriverSection; group: string; name: string; unit: "KES" | "%" | ""; kind: DriverKind; values: number[]; byHand: boolean[]; closed: boolean[] };

const COST_NAMES: Record<CostCode, string> = { utilities: "Utilities", maintenance: "Maintenance", marketing: "Marketing", insurance: "Insurance and licences", admin: "Administration" };

/** Every assumption that can differ from month to month. The calculation and the screen both read these. */
export function driversOf(a: Assumptions): Driver[] {
  const months = monthsFrom(a.startMonth), at = months.map((m) => Math.min(BUDGET_MONTHS - 1, monthsBetween(a.openingMonth, m))), out: Driver[] = [];
  // The cap keeps the screen working while an opening month before the budget years is being corrected.
  const seasonOf = (m: string) => a.season[Number(m.slice(5, 7)) - 1];
  // Occupancy follows the season but keeps the yearly average that was entered. Years run from opening.
  const base = (i: number) => { const y = a.occupancy[Math.floor(i / 12)]; return y.from + ((i % 12) * (y.to - y.from)) / 11; };
  const seasonal = (value: (i: number) => number, i: number) => {
    const first = Math.floor(i / 12) * 12, year = Array.from({ length: 12 }, (_, k) => first + k);
    const plain = year.reduce((s, k) => s + value(k), 0), shaped = year.reduce((s, k) => s + value(k) * seasonOf(addMonths(a.openingMonth, k)), 0);
    return shaped ? (value(i) * seasonOf(addMonths(a.openingMonth, i)) * plain) / shaped : 0;
  };
  /** `whenOpen`: applies only from the opening month. */
  const add = (section: DriverSection, group: string, key: string, name: string, unit: Driver["unit"], kind: DriverKind, whenOpen: boolean, value: (m: string, i: number, year: number) => number) => {
    const own = a.monthly?.[key] ?? {}, closed = at.map((i) => whenOpen && i < 0);
    out.push({ key, section, group, name, unit, kind, closed, byHand: months.map((m, n) => !closed[n] && own[m] !== undefined), values: months.map((m, n) => (closed[n] ? 0 : own[m] ?? value(m, at[n], at[n] >= 0 ? Math.floor(at[n] / 12) : 0))) });
  };
  const from = (start: string | null, m: string, v: number) => (start && start <= m ? v : 0);

  for (const p of a.staff) add("staff", "People in post", `staff.${p.id}.count`, p.position, "", "end", false, (m) => from(p.start ?? a.openingMonth, m, p.count));
  for (const p of a.staff) add("staff", "Monthly salary each", `staff.${p.id}.salary`, p.position, "KES", "avg", false, (_m, _i, y) => p.salary * Math.pow(1 + a.payroll.raise / 100, y));
  add("staff", "On top of salaries", "payroll.benefits", "Employer contributions", "%", "avg", false, () => a.payroll.benefits);
  add("staff", "On top of salaries", "payroll.nita", "NITA levy per person", "KES", "avg", false, () => a.payroll.nita);

  add("rooms", "Occupancy", "occupancy", "Rooms occupied", "%", "avg", true, (_m, i) => seasonal(base, i));
  add("rooms", "Occupancy", "dayUse", "Day-use", "%", "avg", true, (_m, i) => seasonal((k) => a.dayUse[Math.floor(k / 12)], i));
  for (const r of a.rooms) add("rooms", "Rooms available", `rooms.${r.id}.count`, r.name, "", "end", true, () => r.count);
  for (const r of a.rooms) add("rooms", "Rate a night", `rooms.${r.id}.rate`, r.name, "KES", "avg", true, () => r.rate);
  add("rooms", "Rate a night", "dayUseRate", "Day-use rate, % of room rate", "%", "avg", true, () => a.dayUseRate);

  const food = (group: string, k: "restaurant" | "bar" | "movie" | "conference", rows: [string, string, Driver["unit"], DriverKind?][]) => { for (const [f, name, unit, kind] of rows) add("food", group, `${k}.${f}`, name, unit, kind ?? "avg", true, () => (a[k] as Record<string, number>)[f]); };
  food("Restaurant", "restaurant", [["seats", "Seats", ""], ["sittings", "Sittings a day", ""], ["share", "Seats filled", "%"], ["perNight", "Meals per occupied room-night", ""], ["spend", "Spend per meal", "KES"], ["foodCost", "Food cost, % of sales", "%"]]);
  food("Bar", "bar", [["patrons", "Customers a day", ""], ["spend", "Spend each", "KES"], ["markup", "Markup on cost", "%"]]);
  food("Movie room", "movie", [["seatsSold", "Seats sold per show", ""], ["shows", "Shows per weekend day", ""], ["price", "Ticket price", "KES"]]);
  food("Conference", "conference", [["events", "Events", "", "sum"], ["delegates", "Guests per event", ""], ["minimum", "Minimum guests charged", ""], ["rate", "Rate per guest", "KES"]]);

  // Rent and the other streams count from their own start month, before or after the hotel opens.
  for (const x of a.shops) add("shops", "Rent", `shops.${x.id}.rent`, x.name, "KES", "sum", false, (m) => from(x.start, m, x.rent));
  for (const x of a.streams) add("streams", "Units sold", `streams.${x.id}.volume`, x.name, "", "sum", false, (m) => from(x.start, m, x.volume ?? 0));
  for (const x of a.streams) add("streams", "Price per unit", `streams.${x.id}.price`, x.name, "KES", "avg", false, () => x.price ?? 0);
  for (const x of a.streams) add("streams", "Direct cost, % of sales", `streams.${x.id}.costPct`, x.name, "%", "avg", false, () => x.costPct);

  for (const c of COST_CODES) add("costs", "Running costs", `costs.${c}`, COST_NAMES[c], "KES", "sum", false, (_m, i, y) => (i >= 0 ? a.costs[c].annual[y] / 12 : a.costs[c].before));
  add("costs", "Booking commission", "commission.rate", "Commission", "%", "avg", true, () => a.commission.rate);
  add("costs", "Booking commission", "commission.share", "Rooms booked through agents", "%", "avg", true, () => a.commission.share);
  return out;
}

/** Months counted for a chosen month `i`: the month, its budget year so far, and the whole budget year. */
export const yearStart = (i: number) => Math.floor(i / 12) * 12;
export type Period = { month: number; ytd: number; year: number };
const over = (i: number, f: (a: number, z: number) => number): Period => ({ month: f(i, i + 1), ytd: f(yearStart(i), i + 1), year: f(yearStart(i), yearStart(i) + 12) });
export const periodSum = (v: number[], i: number): Period => over(i, (a, z) => v.slice(a, z).reduce((s, x) => s + x, 0));
export const periodOf = (d: Driver, i: number): Period => (d.kind === "sum" ? periodSum(d.values, i) : over(i, (a, z) => {
  if (d.kind === "end") return d.values[z - 1];
  const v = d.values.slice(a, z).filter((_, k) => !d.closed[a + k]);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0;
}));

/** Only monthly values for assumptions and months the budget still has are kept. */
export function tidyMonthly(a: Assumptions): Assumptions {
  if (!a.monthly) return a;
  const keys = new Set(driversOf(a).map((d) => d.key)), months = new Set(monthsFrom(a.startMonth)), monthly: Monthly = {};
  for (const [k, by] of Object.entries(a.monthly)) if (keys.has(k)) { const kept = Object.fromEntries(Object.entries(by).filter(([m]) => months.has(m))); if (Object.keys(kept).length) monthly[k] = kept; }
  return { ...a, monthly };
}

/**
 * Budget years are financial years, January to December. A budget starting later in the year is moved back to January with
 * nothing in the added months, so every month it had keeps its figures. The months past the third December drop off.
 */
export function financialYears(a: Assumptions): Assumptions {
  const first = a.startMonth, startMonth = `${first.slice(0, 4)}-01`;
  if (first === startMonth || a.openingMonth > addMonths(startMonth, BUDGET_MONTHS - 1)) return a;
  const held = <T extends { start: string | null }>(rows: T[]) => rows.map((x) => (x.start && x.start < first ? { ...x, start: first } : x)), monthly: Monthly = { ...a.monthly };
  for (const c of COST_CODES) if (a.costs[c].before) monthly[`costs.${c}`] = { ...Object.fromEntries(monthsFrom(startMonth).filter((m) => m < first).map((m) => [m, 0])), ...monthly[`costs.${c}`] };
  return tidyMonthly({ ...a, startMonth, staff: held(a.staff), shops: held(a.shops), streams: held(a.streams), ...(a.monthly || Object.keys(monthly).length ? { monthly } : {}) });
}
/** "2027" for January to December, or the first and last month for a budget approved before years ran that way. */
export const yearName = (months: string[], first: number, name: (m: string) => string) => (months[first].endsWith("-01") ? months[first].slice(0, 4) : `${name(months[first])} – ${name(months[first + 11])}`);

/** Assumptions to monthly lines. Kept apart from adjustments so a hand change can always be undone. */
export function calculateBudget(a: Assumptions, adjustments: Adjustments = {}): Budget {
  const months = monthsFrom(a.startMonth), defs = budgetLines(), parts = incomeParts(a), drivers = driversOf(a), by = new Map(drivers.map((d) => [d.key, d.values]));
  const out: Record<string, number[]> = Object.fromEntries([...defs, ...parts].map((d) => [d.code, months.map(() => 0)])), people: number[] = [];
  const monthlyRate = a.loan.rate / 1200, loanMonths = Math.round(a.loan.years * 12);
  const payment = !a.loan.amount ? 0 : monthlyRate ? (a.loan.amount * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -loanMonths)) : a.loan.amount / loanMonths;
  let owed = a.loan.amount;

  months.forEach((m, n) => {
    const i = monthsBetween(a.openingMonth, m), days = daysIn(m), set = (code: string, v: number) => { out[code][n] = v; }, g = (key: string) => by.get(key)![n];
    if (i >= 0) {
      const roomCount = a.rooms.reduce((s, r) => s + g(`rooms.${r.id}.count`), 0), roomValue = a.rooms.reduce((s, r) => s + g(`rooms.${r.id}.count`) * g(`rooms.${r.id}.rate`), 0), occupied = g("occupancy") / 100;
      set("rooms", occupied * days * roomValue);
      set("day_use", (g("dayUse") / 100) * days * roomValue * (g("dayUseRate") / 100));
      const food = (g("restaurant.seats") * g("restaurant.sittings") * (g("restaurant.share") / 100) * days + g("restaurant.perNight") * occupied * roomCount * days) * g("restaurant.spend");
      set("restaurant", food); set("food_cost", food * (g("restaurant.foodCost") / 100));
      const bar = g("bar.patrons") * days * g("bar.spend");
      set("bar", bar); set("bar_cost", bar / (1 + g("bar.markup") / 100));
      set("movie", g("movie.seatsSold") * weekendDays(m) * g("movie.shows") * g("movie.price"));
      set("conference", Math.max(g("conference.minimum"), Math.ceil(g("conference.delegates"))) * g("conference.events") * g("conference.rate"));
      set("depreciation", a.assets.reduce((s, x) => s + (i < Math.round(x.years * 12) ? x.cost / x.years / 12 : 0), 0));
      if (i < loanMonths && owed > 0) { const interest = owed * monthlyRate, principal = Math.min(owed, payment - interest); owed -= principal; set("interest", interest); set("principal", principal); }
    }
    set("shop_rent", a.shops.reduce((s, x) => s + g(`shops.${x.id}.rent`), 0));
    let direct = 0;
    for (const s of a.streams) { const v = g(`streams.${s.id}.price`) * g(`streams.${s.id}.volume`); set(`s_${s.id}`, v); direct += v * (g(`streams.${s.id}.costPct`) / 100); }
    set("other_direct", direct);

    let pay = 0, heads = 0;
    for (const p of a.staff) { const c = g(`staff.${p.id}.count`); pay += c * g(`staff.${p.id}.salary`); heads += c; }
    people.push(heads);
    set("payroll", pay * (1 + g("payroll.benefits") / 100) + heads * g("payroll.nita"));
    for (const c of COST_CODES) set(c, g(`costs.${c}`));
    out.marketing[n] += (out.rooms[n] + out.day_use[n]) * (g("commission.rate") / 100) * (g("commission.share") / 100);
  });

  const lines = defs.map((d): BudgetLineRow => {
    const hand = adjustments[d.code] ?? {}, raw = d.group === "income" ? months.map((_, i) => parts.reduce((s, p) => s + (p.stream === d.code ? out[p.code][i] : 0), 0)) : out[d.code], calculated = raw.map((v) => Math.round(v * 100) / 100);
    return { ...d, calculated, amounts: calculated.map((v, i) => hand[months[i]] ?? v), byHand: months.map((m) => hand[m] !== undefined) };
  });
  return { months, lines, totals: totalsOf(lines, months.length), people, drivers, parts: Object.fromEntries(parts.map((p) => [p.code, out[p.code]])) };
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
  const known: Record<string, [number | null, number | null, string | null]> = { electricity: [32, null, "2027-03"], water: [7738.75, 1, "2027-03"], wifi: [500, null, "2027-03"] };
  const cost = (...annual: [number, number, number]) => ({ annual, before: 0 });
  return {
    startMonth: "2027-01", openingMonth: "2027-03",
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
    shops: ([["SH01", 5000, "2027-03"], ["SH02", 5500, "2027-03"], ["SH03", 6000, "2027-03"], ["SH04", 7000, "2027-03"], ["SH05", 6000, "2027-03"]] as [string, number, string | null][]).map(([name, rent, start]) => ({ id: name.toLowerCase(), name, rent, start })),
    streams: STREAM_ROWS.map(([id, name, unit]) => { const [price, volume, start] = known[id] ?? [null, null, "2027-03"]; return { id, name, unit, price, volume, start, costPct: 0 }; }),
    costs: { utilities: cost(600000, 650000, 700000), maintenance: cost(240000, 408000, 444000), marketing: cost(600000, 400000, 400000), insurance: cost(200000, 200000, 200000), admin: cost(900000, 700000, 700000) },
    commission: { rate: 12, share: 20 },
    assets: [{ id: "building", name: "Building and fit-out", cost: 35000000, years: 10 }, { id: "equipment", name: "Equipment and furniture", cost: 10000000, years: 7 }],
    loan: { amount: 7000000, rate: 18, years: 6 },
  };
}
