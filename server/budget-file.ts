// The budget file: a workbook with every assumption to fill in, uploaded again as a new draft. Column A (hidden) holds each row's reference, so rows can be moved or renamed.
import ExcelJS from "exceljs";
import { COST_CODES, addMonths, assumptionsSchema, budgetLines, driversOf, financialYears, incomeParts, matchIncomeLines, maxOf, monthsFrom, type Adjustments, type Assumptions, type Monthly } from "@shared/budget-model";
import { addTitleBlock, styleHeaderRow } from "./reports-excel";

type Kind = "text" | "unit" | "number" | "optional" | "month" | "monthOrBlank";
type Col = { head: string; kind: Kind; max?: number; min?: number; width?: number };
type ListKey = "staff" | "rooms" | "shops" | "streams" | "assets";
const MONEY = 1e10, PCT = 100, COUNT = 100000, HEAD = 4;

/** Lists that can be made longer or shorter. `fields` follow the columns. */
const LISTS: Record<ListKey, { sheet: string; note: string; prefix: string; fields: string[]; cols: Col[] }> = {
  staff: { sheet: "Staffing", note: "One row per position. Leave Start month blank to start when the hotel opens.", prefix: "p", fields: ["position", "count", "salary", "start"], cols: [{ head: "Position", kind: "text", width: 44 }, { head: "Number", kind: "number", max: COUNT }, { head: "Monthly salary (KES)", kind: "number" }, { head: "Start month", kind: "monthOrBlank" }] },
  rooms: { sheet: "Rooms", note: "One row per room type.", prefix: "r", fields: ["name", "count", "rate"], cols: [{ head: "Room type", kind: "text", width: 34 }, { head: "Rooms", kind: "number", max: COUNT }, { head: "Rate a night (KES)", kind: "number" }] },
  shops: { sheet: "Shop rent", note: "Rent counts from the start month. Leave it blank until a start is agreed.", prefix: "shop-", fields: ["name", "rent", "start"], cols: [{ head: "Shop", kind: "text", width: 34 }, { head: "Monthly rent (KES)", kind: "number" }, { head: "Start month", kind: "monthOrBlank" }] },
  streams: { sheet: "Other income", note: "A line counts from its start month once price and units a month are both entered. A line you add counts under Other.", prefix: "x", fields: ["name", "unit", "price", "volume", "start", "costPct"], cols: [{ head: "Income", kind: "text", width: 34 }, { head: "Unit", kind: "unit", width: 18 }, { head: "Price (KES)", kind: "optional" }, { head: "Units a month", kind: "optional", max: COUNT }, { head: "Start month", kind: "monthOrBlank" }, { head: "Direct cost %", kind: "number", max: PCT }] },
  assets: { sheet: "Buildings and equipment", note: "Depreciation starts when the hotel opens.", prefix: "a", fields: ["name", "cost", "years"], cols: [{ head: "Asset", kind: "text", width: 34 }, { head: "Cost (KES)", kind: "number" }, { head: "Years of use", kind: "number", min: 1, max: 50 }] },
};
const COST_NAMES = { utilities: "Utilities", maintenance: "Maintenance", marketing: "Marketing", insurance: "Insurance and licences", admin: "Administration" };
const longMonth = (i: number) => new Date(Date.UTC(2026, i, 15)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
/** Single figures: reference, wording, largest and smallest value. */
const SINGLES: [string, [string, string, number, number?][]][] = [
  ["Restaurant", [["restaurant.seats", "Seats", COUNT], ["restaurant.sittings", "Sittings a day", 20], ["restaurant.share", "Seats filled %", PCT], ["restaurant.perNight", "Meals per occupied room-night", 20], ["restaurant.spend", "Spend per meal (KES)", MONEY], ["restaurant.foodCost", "Food cost, % of sales", PCT]]],
  ["Bar", [["bar.patrons", "Customers a day", COUNT], ["bar.spend", "Spend each (KES)", MONEY], ["bar.markup", "Markup on cost %", 1000]]],
  ["Movie room", [["movie.seatsSold", "Seats sold per show", COUNT], ["movie.shows", "Shows per weekend day", 20], ["movie.price", "Ticket price (KES)", MONEY]]],
  ["Conference", [["conference.events", "Events a month", 100], ["conference.delegates", "Guests per event", COUNT], ["conference.minimum", "Minimum guests charged", COUNT], ["conference.rate", "Rate per guest (KES)", MONEY]]],
  ["Payroll", [["payroll.raise", "Yearly pay rise %", PCT], ["payroll.benefits", "Employer contributions %", PCT], ["payroll.nita", "NITA levy per person (KES)", MONEY]]],
  ["Booking commission and day-use", [["commission.rate", "Booking commission %", PCT], ["commission.share", "Rooms booked through agents %", PCT], ["dayUseRate", "Day-use rate, % of room rate", PCT]]],
  ["Loan", [["loan.amount", "Loan (KES)", MONEY], ["loan.rate", "Interest % a year", PCT], ["loan.years", "Years to repay", 40, 0.5]]],
  ["Busy and quiet months (1 is an average month)", Array.from({ length: 12 }, (_, i): [string, string, number] => [`season.${i}`, longMonth(i), 5])],
];
const YEARS: Record<"occupancy" | "costs", { sheet: string; note: string; cols: Col[] }> = {
  occupancy: { sheet: "Occupancy", note: "Years run from the opening month. Occupancy moves evenly from the first month to the last.", cols: [{ head: "Year", kind: "text", width: 26 }, { head: "First month %", kind: "number", max: PCT }, { head: "Last month %", kind: "number", max: PCT }, { head: "Day-use %", kind: "number", max: PCT }] },
  costs: { sheet: "Running costs", note: "Yearly amounts from opening, spread evenly. The last column is for each month before opening.", cols: [{ head: "Cost", kind: "text", width: 30 }, { head: "Year 1 (KES)", kind: "number" }, { head: "Year 2 (KES)", kind: "number" }, { head: "Year 3 (KES)", kind: "number" }, { head: "Each month before opening (KES)", kind: "number", width: 32 }] },
};
const GENERAL = "General figures", START = "Start here", MONTHLY = "Monthly values", BY_HAND = "Amounts by hand";
const HEADS_BY_MONTH: Record<string, string[]> = { [MONTHLY]: ["Group", "Assumption"], [BY_HAND]: ["Group", "Budget line"] };
const GROUP_NAMES = { income: "Income", direct: "Direct costs", operating: "Operating costs", below: "Depreciation and interest", cash: "Loan repayment" };

const asDate = (m: string) => new Date(`${m}-01T00:00:00Z`);
const INPUT: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF8E1" } }, LINE = { style: "thin" as const, color: { argb: "FFD9D2C5" } };

/** Excel formulas that carry a starting figure into each month of "Monthly values". `rowOf` finds the row a reference is on in this workbook. Null when that row isn't there. */
type RowOf = (sheet: string, ref: string) => number | undefined;
function monthFormula(key: string, col: string, rowOf: RowOf): string | null {
  const [part, id, field] = key.split("."), q = (s: string) => (/^\w+$/.test(s) ? s : `'${s}'`), month = `${col}$${HEAD}`;
  const cell = (sheet: string, ref: string, c: string) => { const n = rowOf(sheet, ref); return n ? `${q(sheet)}!$${c}$${n}` : null; };
  const range = (sheet: string, first: string, last: string, c: string, d = c) => { const a = rowOf(sheet, first), z = rowOf(sheet, last); return a && z ? `${q(sheet)}!$${c}$${a}:$${d}$${z}` : null; };
  const opens = cell(START, "openingMonth", "C"); if (!opens) return null;
  const since = `((YEAR(${month})-YEAR(${opens}))*12+MONTH(${month})-MONTH(${opens}))`, year = `INT(MAX(0,${since})/12)`, open = (v: string) => `IF(${since}>=0,${v},0)`;
  if (part === "staff") {
    const v = cell(LISTS.staff.sheet, id, field === "count" ? "C" : "D"), start = cell(LISTS.staff.sheet, id, "E"), raise = cell(GENERAL, "payroll.raise", "C"); if (!v || !start || !raise) return null;
    return field === "count" ? `IF(IF(${start}="",${opens},${start})<=EOMONTH(${month},0),${v},0)` : `${v}*(1+${raise}/100)^${year}`;
  }
  if (part === "rooms") { const v = cell(LISTS.rooms.sheet, id, field === "count" ? "C" : "D"); return v && open(v); }
  if (part === "shops" || (part === "streams" && field === "volume")) {
    const l = LISTS[part], v = cell(l.sheet, id, part === "shops" ? "C" : "E"), start = cell(l.sheet, id, part === "shops" ? "D" : "F"); return v && start && `IF(${start}="",0,IF(${start}<=EOMONTH(${month},0),${v},0))`;
  }
  if (part === "streams") { const v = cell(LISTS.streams.sheet, id, field === "price" ? "D" : "G"); return v && `${v}+0`; }
  if (part === "costs") { const v = range(YEARS.costs.sheet, key, key, "C", "E"), before = cell(YEARS.costs.sheet, key, "F"); return v && before && `IF(${since}>=0,INDEX(${v},${year}+1)/12,${before})`; }
  if (part === "occupancy" || part === "dayUse") {
    const occ = (c: string) => range(YEARS.occupancy.sheet, "occupancy.0", "occupancy.2", c), season = range(GENERAL, "season.0", "season.11", "C"), jan = cell(GENERAL, "season.0", "C"); if (!occ("C") || !season || !jan) return null;
    const of = (c: string) => `INDEX(${occ(c)},${year}+1)`, now = `INDEX(${season},MONTH(${month}))`;
    if (part === "dayUse") return open(`IFERROR(${of("E")}*${now}*12/SUM(${season}),0)`);
    // The month's place between the first and last figure, shaped by the season, keeping the yearly average.
    const at = (k: string) => `(${of("C")}+${k}*(${of("D")}-${of("C")})/11)`;
    return open(`IFERROR(${at(`MOD(${since},12)`)}*${now}*6*(${of("C")}+${of("D")})/SUMPRODUCT(${at(`MOD(ROW(${season})-ROW(${jan})+1-MONTH(${opens}),12)`)}*${season}),0)`);
  }
  const v = cell(GENERAL, key, "C"); return v && (part === "payroll" ? v : open(v));
}
/** The row each reference in column A is on, sheet by sheet. */
const rowFinder = (wb: ExcelJS.Workbook): RowOf => {
  const found = new Map<string, Map<string, number>>();
  return (sheet, ref) => { let rows = found.get(sheet); if (!rows) { rows = new Map(); const ws = wb.getWorksheet(sheet)!; for (let n = HEAD + 1; n <= Math.min(ws.rowCount, 2000); n++) { const k = String(ws.getCell(n, 1).value ?? "").trim(); if (k && !rows.has(k)) rows.set(k, n); } found.set(sheet, rows); } return rows.get(ref); };
};

export function budgetFile(name: string, a: Assumptions, adjustments: Adjustments): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook(); wb.calcProperties.fullCalcOnLoad = true;
  const page = { orientation: "landscape" as const, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  const sheet = (title: string, note: string, xSplit = 0) => {
    const ws = wb.addWorksheet(title, { pageSetup: page, views: [{ state: "frozen", xSplit, ySplit: HEAD, showGridLines: false }] });
    addTitleBlock(ws, "The Chekata", title, undefined, undefined, "H"); ws.getCell("A2").value = note; ws.getColumn(1).hidden = true;
    // Column A is hidden, so the title sits in B.
    ws.unMergeCells("A1:H1"); ws.unMergeCells("A2:H2");
    for (const r of [1, 2]) { const c = ws.getCell(r, 1), b = ws.getCell(r, 2); b.value = c.value; b.font = c.font; b.alignment = { horizontal: "left" }; c.value = null; }
    return ws;
  };
  const input = (c: ExcelJS.Cell, col: Col) => {
    c.fill = INPUT; c.border = { top: LINE, left: LINE, bottom: LINE, right: LINE };
    if (col.kind === "text" || col.kind === "unit") return;
    c.alignment = { horizontal: "right" };
    if (col.kind === "month" || col.kind === "monthOrBlank") { c.numFmt = "mmm yyyy"; return; }
    c.numFmt = "#,##0.######"; if (typeof c.value === "number") c.numFmt = Number.isInteger(c.value) ? "#,##0" : "#,##0.00";
    c.dataValidation = { type: "decimal", operator: "between", allowBlank: true, showErrorMessage: true, errorTitle: "Check this figure", error: `Enter a number from ${col.min ?? 0} to ${(col.max ?? MONEY).toLocaleString("en-KE")}. Type percentages as 35, not 35%.`, formulae: [col.min ?? 0, col.max ?? MONEY] };
  };
  const table = (ws: ExcelJS.Worksheet, cols: Col[], rows: { ref: string; values: unknown[] }[], spare: number, fixedName = false) => {
    const h = ws.addRow(["Reference", ...cols.map((c) => c.head)]); styleHeaderRow(h);
    cols.forEach((c, i) => { if (c.kind !== "text" && c.kind !== "unit") h.getCell(i + 2).alignment = { vertical: "middle", horizontal: "right" }; ws.getColumn(i + 2).width = c.width ?? 21; });
    for (const r of [...rows, ...Array.from({ length: spare }, () => ({ ref: "", values: [] as unknown[] }))]) {
      const row = ws.addRow([r.ref || null, ...cols.map((c, i) => { const v = r.values[i] ?? null; return v && c.kind.startsWith("month") ? asDate(String(v)) : v as any; })]);
      cols.forEach((c, i) => { if (!(fixedName && !i)) input(row.getCell(i + 2), c); });
    }
  };

  const home = sheet(START, "Fill in the cream cells on each sheet, save, then upload the file under Finance & Accounting → Budgeting → Versions → Upload budget.");
  table(home, [{ head: "Budget", kind: "text", width: 30 }, { head: "Your entry", kind: "text", width: 40 }], [{ ref: "name", values: ["Budget name", name] }], 0, true);
  for (const [ref, label, m] of [["startMonth", "Budget starts", a.startMonth], ["openingMonth", "Hotel opens", a.openingMonth]]) { const r = home.addRow([ref, label, asDate(m)]); input(r.getCell(3), { head: "", kind: "month" }); r.getCell(3).alignment = { horizontal: "left" }; }
  home.addRow([]);
  for (const t of ["The upload makes a new draft. Budgets already in the app stay as they are.", "Type months as Mar 2027 and percentages as 35, not 35%.", "To add a position, shop, room type, income line or asset, use an empty row. To remove one, clear or delete its row.", `"${MONTHLY}" follows the starting figures by formula. Type over a month only where it differs.`, `Type your monthly income for each line on "${BY_HAND}". A month left blank uses the calculated amount.`, "Keep the sheet names and column headings as they are."]) home.addRow([null, t]);

  for (const k of ["staff", "rooms"] as const) list(k);
  function list(k: ListKey) { const l = LISTS[k]; table(sheet(l.sheet, l.note), l.cols, (a[k] as any[]).map((x) => ({ ref: x.id, values: l.fields.map((f) => x[f]) })), k === "staff" ? 15 : 8); }
  table(sheet(YEARS.occupancy.sheet, YEARS.occupancy.note), YEARS.occupancy.cols, a.occupancy.map((o, i) => ({ ref: `occupancy.${i}`, values: [`Year ${i + 1}`, o.from, o.to, a.dayUse[i]] })), 0, true);
  for (const k of ["shops", "streams"] as const) list(k);

  const general = sheet(GENERAL, "Single figures behind restaurant, bar, events, payroll, commission, loan and the season.");
  styleHeaderRow(general.addRow(["Reference", "Figure", "Value"])); general.getCell(HEAD, 3).alignment = { vertical: "middle", horizontal: "right" }; general.getColumn(2).width = 46; general.getColumn(3).width = 21;
  for (const [title, rows] of SINGLES) {
    general.addRow([null, title]).font = { bold: true };
    for (const [ref, label, max, min] of rows) { const [p, f] = ref.split("."); const r = general.addRow([ref, label, f === undefined ? (a as any)[p] : (a as any)[p][f]]); input(r.getCell(3), { head: "", kind: "number", max, min }); }
  }
  table(sheet(YEARS.costs.sheet, YEARS.costs.note), YEARS.costs.cols, COST_CODES.map((c) => ({ ref: `costs.${c}`, values: [COST_NAMES[c], ...a.costs[c].annual, a.costs[c].before] })), 0, true);
  list("assets");

  const months = monthsFrom(a.startMonth);
  const byMonth = (title: string, note: string, spare: number, rows: { ref: string; group: string; name: string; max?: number; values: (number | null | ExcelJS.CellFormulaValue)[] }[]) => {
    const ws = sheet(title, note, 3), h = ws.addRow(["Reference", ...HEADS_BY_MONTH[title], ...months.map((m, i) => ({ formula: `EDATE('${START}'!$C$6,${i})`, result: asDate(m) }))]);
    styleHeaderRow(h); ws.getColumn(2).width = 26; ws.getColumn(3).width = 42;
    months.forEach((_, i) => { h.getCell(i + 4).numFmt = "mmm yyyy"; h.getCell(i + 4).alignment = { horizontal: "right", vertical: "middle" }; ws.getColumn(i + 4).width = 12; });
    for (const r of [...rows, ...Array.from({ length: spare }, () => ({ ref: "", group: "", name: "", max: undefined, values: months.map(() => null) }))]) {
      const row = ws.addRow([r.ref || null, r.group || null, r.name || null, ...r.values]);
      months.forEach((_, i) => { const c = row.getCell(i + 4); c.fill = INPUT; c.border = { top: LINE, left: LINE, bottom: LINE, right: LINE }; c.numFmt = "#,##0.######"; const v = r.values[i] !== null && typeof r.values[i] === "object" ? (r.values[i] as ExcelJS.CellFormulaValue).result : c.value; if (typeof v === "number") c.numFmt = Number.isInteger(v) ? "#,##0" : "#,##0.00"; });
      if (!r.ref) for (const i of [2, 3]) { row.getCell(i).fill = INPUT; row.getCell(i).border = { top: LINE, left: LINE, bottom: LINE, right: LINE }; }
    }
  };
  const rowOf = rowFinder(wb), starting = new Map(driversOf({ ...a, monthly: undefined }).map((d) => [d.key, d.values]));
  byMonth(MONTHLY, "Each month follows the starting figure by formula. Type over a month to change it. For a row you added elsewhere, copy its group and name into an empty row at the bottom.", 15, driversOf(a).map((d) => ({ ref: d.key, group: d.group, name: d.name, values: months.map((m, i) => { const own = d.byHand[i] ? a.monthly![d.key][m] : null, formula = own === null && monthFormula(d.key, wb.getWorksheet(START)!.getColumn(i + 4).letter, rowOf); return formula ? { formula, result: starting.get(d.key)![i] } as ExcelJS.CellFormulaValue : own; }) })));
  byMonth(BY_HAND, "KES. Type your own amount for each month, such as the income you budget for a line. A blank month uses the calculated amount.", 0, budgetLines().map((l) => ({ ref: l.code, group: GROUP_NAMES[l.group], name: l.name, values: months.map((m) => adjustments[l.code]?.[m] ?? null) })));
  return wb;
}

export type ReadFile = { name: string; assumptions: Assumptions | null; adjustments: Adjustments; problems: string[] };

/** Reads an uploaded file. Every problem is listed with its sheet and cell so it can be corrected in one go. */
export async function readBudgetFile(buf: Buffer): Promise<ReadFile> {
  const wb = new ExcelJS.Workbook(), problems: string[] = [], bad = (at: string, m: string) => { problems.push(`${at}: ${m}`); };
  const nothing = (m: string): ReadFile => ({ name: "", assumptions: null, adjustments: {}, problems: [m] });
  try { await wb.xlsx.load(buf as any); } catch { return nothing("This file can't be read. Save it as an Excel workbook (.xlsx) and try again."); }
  const wanted = [START, ...Object.values(LISTS).map((l) => l.sheet), YEARS.occupancy.sheet, YEARS.costs.sheet, GENERAL, MONTHLY, BY_HAND], missing = wanted.filter((s) => !wb.getWorksheet(s));
  if (missing.length === wanted.length) return nothing("This isn't a budget file. Use Download file to get one, fill it in and upload it.");
  if (missing.length) return nothing(`Sheet missing: ${missing.join(", ")}. Download the file again and copy your figures into it.`);

  const at = (c: ExcelJS.Cell) => `${c.worksheet.name}, cell ${c.address}`;
  const raw = (c: ExcelJS.Cell): unknown => { const v: any = c.value; if (v == null) return null; if (typeof v === "object" && !(v instanceof Date)) { if ("formula" in v || "sharedFormula" in v) return v.result ?? null; if (v.richText) return v.richText.map((t: any) => t.text).join("").trim() || null; if ("text" in v) return String(v.text).trim() || null; return v; } return typeof v === "string" ? v.trim() || null : v; };
  const text = (c: ExcelJS.Cell) => { const v = raw(c); return v == null ? "" : typeof v === "object" ? "" : String(v); };
  const number = (c: ExcelJS.Cell, max = MONEY, min = 0): number | null => {
    const v = raw(c); if (v == null) return null;
    let n = typeof v === "number" ? v : typeof v === "string" && /^-?[\d,]*\.?\d+%?$/.test(v) ? Number(v.replace(/[,%]/g, "")) : NaN;
    if (typeof v === "number" && /%/.test(c.numFmt ?? "")) n = Math.round(n * 1e8) / 1e6; // 35% typed in Excel is kept as 0.35
    if (!Number.isFinite(n)) { bad(at(c), "enter a number."); return null; }
    if (n < min || n > max) { bad(at(c), `enter a number from ${min.toLocaleString("en-KE")} to ${max.toLocaleString("en-KE")}.`); return null; }
    return n;
  };
  const month = (c: ExcelJS.Cell): string | null => {
    const v = raw(c); if (v == null) return null;
    let m = "";
    if (v instanceof Date && !Number.isNaN(+v)) m = v.toISOString().slice(0, 7);
    else if (typeof v === "string") {
      const names = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], w = /^([a-z]{3,9})\.?[\s-]+(20\d{2})$/i.exec(v), n = /^(?:\d{1,2}[/-])?(\d{1,2})[/-](20\d{2})$/.exec(v), y = /^(20\d{2})-(\d{1,2})$/.exec(v);
      const [year, k] = w ? [w[2], names.indexOf(w[1].slice(0, 3).toLowerCase()) + 1] : n ? [n[2], +n[1]] : y ? [y[1], +y[2]] : ["", 0];
      if (k >= 1 && k <= 12) m = `${year}-${String(k).padStart(2, "0")}`;
    }
    if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(m)) { bad(at(c), "enter a month such as Mar 2027."); return null; }
    return m;
  };
  const open = (name: string, heads: string[]) => {
    const ws = wb.getWorksheet(name)!, head = heads.findIndex((h, i) => text(ws.getCell(HEAD, i + 2)) !== h);
    if (head >= 0) bad(`${name}, row ${HEAD}`, `the heading in column ${head + 2 > 26 ? head + 2 : String.fromCharCode(66 + head)} should be "${heads[head]}".`);
    return { ws, ok: head < 0 };
  };
  const rowsOf = (ws: ExcelJS.Worksheet) => Array.from({ length: Math.max(0, Math.min(ws.rowCount, 2000) - HEAD) }, (_, i) => ws.getRow(HEAD + 1 + i));
  const need = (c: ExcelJS.Cell, max?: number, min?: number) => { const before = problems.length, v = number(c, max, min); if (v === null && problems.length === before) bad(at(c), "enter a number. Use 0 for none."); return v ?? 0; };
  const byRef = (ws: ExcelJS.Worksheet) => new Map(rowsOf(ws).map((r) => [text(r.getCell(1)), r] as const).filter(([k]) => k));
  const gone = (sheet: string, what: string) => bad(sheet, `the row for "${what}" is missing. Download the file again to get it back.`);

  const a: any = { occupancy: [], dayUse: [], season: [], costs: {}, restaurant: {}, bar: {}, movie: {}, conference: {}, payroll: {}, commission: {}, loan: {} };
  const home = open(START, ["Budget", "Your entry"]), top = byRef(home.ws), name = top.get("name") ? text(top.get("name")!.getCell(3)) : "";
  if (name.length > 80) bad(START, "the budget name can have up to 80 characters.");
  for (const [ref, label] of [["startMonth", "Budget starts"], ["openingMonth", "Hotel opens"]]) { const r = top.get(ref); if (!r) gone(START, label); else { const before = problems.length; a[ref] = month(r.getCell(3)); if (!a[ref] && problems.length === before) bad(at(r.getCell(3)), "enter a month such as Mar 2027."); } }

  for (const k of Object.keys(LISTS) as ListKey[]) {
    const l = LISTS[k], { ws, ok } = open(l.sheet, l.cols.map((c) => c.head)), used = new Set<string>(); a[k] = [];
    if (!ok) continue;
    const rows = rowsOf(ws).filter((r) => l.cols.some((_, i) => raw(r.getCell(i + 2)) != null));
    for (const r of rows) {
      const x: any = {}, ref = text(r.getCell(1));
      // A copied row carries its reference along; the second one gets a new reference below.
      if (/^[a-z0-9_-]{1,40}$/.test(ref) && !used.has(ref)) used.add((x.id = ref));
      l.cols.forEach((c, i) => {
        const cell = r.getCell(i + 2), f = l.fields[i];
        if (c.kind === "text") { x[f] = text(cell); if (!x[f]) bad(at(cell), `enter a name under "${c.head}", or clear the whole row.`); else if (x[f].length > 80) bad(at(cell), "use up to 80 characters."); }
        else if (c.kind === "unit") { x[f] = text(cell); if (x[f].length > 40) bad(at(cell), "use up to 40 characters."); }
        else if (c.kind === "monthOrBlank") x[f] = month(cell);
        else if (c.kind === "optional") x[f] = number(cell, c.max);
        else x[f] = k === "streams" && f === "costPct" && raw(cell) == null ? 0 : need(cell, c.max, c.min);
      });
      a[k].push(x);
    }
    // References of removed rows are not used again, or their monthly values would land on the new row.
    const taken = new Set(rowsOf(ws).map((r) => text(r.getCell(1)))); let n = 1;
    for (const r of rowsOf(wb.getWorksheet(MONTHLY)!)) { const [part, ref] = text(r.getCell(1)).split("."); if (part === k && ref) taken.add(ref); }
    for (const x of a[k]) if (!x.id) { while (taken.has(`${l.prefix}${n}`)) n++; x.id = `${l.prefix}${n}`; taken.add(x.id); }
  }
  const occ = open(YEARS.occupancy.sheet, YEARS.occupancy.cols.map((c) => c.head)), occRows = byRef(occ.ws);
  if (occ.ok) for (const i of [0, 1, 2]) { const r = occRows.get(`occupancy.${i}`); if (!r) { gone(YEARS.occupancy.sheet, `Year ${i + 1}`); continue; } a.occupancy.push({ from: need(r.getCell(3), PCT), to: need(r.getCell(4), PCT) }); a.dayUse.push(need(r.getCell(5), PCT)); }
  const cost = open(YEARS.costs.sheet, YEARS.costs.cols.map((c) => c.head)), costRows = byRef(cost.ws);
  if (cost.ok) for (const c of COST_CODES) { const r = costRows.get(`costs.${c}`); if (!r) { gone(YEARS.costs.sheet, COST_NAMES[c]); continue; } a.costs[c] = { annual: [3, 4, 5].map((i) => need(r.getCell(i))), before: need(r.getCell(6)) }; }
  const gen = open(GENERAL, ["Figure", "Value"]), genRows = byRef(gen.ws);
  if (gen.ok) for (const [, rows] of SINGLES) for (const [ref, label, max, min] of rows) { const r = genRows.get(ref), [p, f] = ref.split("."); if (!r) { gone(GENERAL, label); continue; } const v = need(r.getCell(3), max, min); if (f === undefined) a[p] = v; else a[p][f] = v; }
  if (problems.length) return { name, assumptions: null, adjustments: {}, problems };

  const parsed = assumptionsSchema.safeParse(a);
  if (!parsed.success) return { name, assumptions: null, adjustments: {}, problems: Array.from(new Set(parsed.error.issues.map((i) => (/^(Invalid|Too|Array)/.test(i.message) ? `Too many rows or a figure out of range in "${LISTS[i.path[0] as ListKey]?.sheet ?? String(i.path[0])}".` : i.message)))) };
  const plan = parsed.data, months = monthsFrom(plan.startMonth);

  /** Rows are found by reference while the name still agrees, then by group and name, then by reference alone (a renamed row). */
  const rowOf = rowFinder(wb), plain = (f: string) => f.replace(/[\s']/g, "").toUpperCase(), shape = (f: string) => plain(f).replace(/\$\d+/g, "$#");
  const isFormula = (c: ExcelJS.Cell) => c.type === ExcelJS.ValueType.Formula;
  const grid = (title: string, known: { key: string; group: string; name: string; closed?: boolean[]; values?: number[] }[], max: (key: string) => number, min: number) => {
    const { ws, ok } = open(title, HEADS_BY_MONTH[title]), out: Monthly = {}, seen = new Map<string, number>();
    if (!ok) return out;
    for (const r of rowsOf(ws)) {
      if (!months.some((_, i) => raw(r.getCell(i + 4)) != null)) continue;
      const ref = text(r.getCell(1)), group = text(r.getCell(2)).toLowerCase(), label = text(r.getCell(3)), same = (k: { group: string; name: string }) => k.name.toLowerCase() === label.toLowerCase() && k.group.toLowerCase() === group;
      const hit = known.find((k) => k.key === ref && same(k)) ?? known.find(same) ?? known.find((k) => k.key === ref);
      // The formulas left behind by a row that was removed carry nothing.
      if (!hit && title === MONTHLY && ref && months.every((_, i) => { const c = r.getCell(i + 4); return c.value == null || isFormula(c); })) continue;
      if (!hit) { bad(`${title}, row ${r.number}`, `"${label || "this row"}" isn't in the budget. Check its group and name, or clear the row.`); continue; }
      if (seen.has(hit.key)) { bad(`${title}, row ${r.number}`, `"${hit.name}" is already on row ${seen.get(hit.key)}. Keep one of them.`); continue; }
      seen.set(hit.key, r.number);
      months.forEach((m, i) => {
        const c = r.getCell(i + 4);
        // A month still on its own formula isn't a change: the app works it out from the starting figures.
        if (hit.values && isFormula(c)) {
          const own = monthFormula(hit.key, ws.getColumn(i + 4).letter, rowOf), v = raw(c);
          if (own && plain(c.formula) === plain(own)) return;
          if (typeof v === "number" && Math.abs(v - hit.values[i]) <= 1e-6 * Math.max(1, Math.abs(v))) return;
          if (own && shape(c.formula) === shape(own)) { bad(at(c), `this formula points at a different row, not "${hit.name}". Correct it or type the figure.`); return; }
          if (v !== null && typeof v === "object") { bad(at(c), "this formula shows an error. Correct it or clear the cell."); return; }
        }
        if (raw(c) == null) return;
        if (hit.closed?.[i]) { if (raw(c) === 0) return; bad(at(c), "the hotel isn't open yet in this month. Clear the cell."); return; }
        const v = number(c, max(hit.key), min); if (v !== null) (out[hit.key] ??= {})[m] = v;
      });
    }
    return out;
  };
  const monthly = grid(MONTHLY, driversOf(plan), maxOf, 0);
  // Files downloaded before the income lines followed the app have a row for each part of a line.
  const lines = budgetLines(), known = [...lines, ...incomeParts(plan).filter((p) => !lines.some((l) => l.code === p.code)).map((p) => ({ ...p, group: "income" as const }))];
  const typed = grid(BY_HAND, known.map((l) => ({ key: l.code, group: GROUP_NAMES[l.group], name: l.name })), () => MONEY, -MONEY);
  if (problems.length) return { name, assumptions: null, adjustments: typed, problems };
  const own = matchIncomeLines({ ...plan, monthly }, typed);
  return { name, assumptions: financialYears(own.assumptions), adjustments: own.adjustments, problems };
}
