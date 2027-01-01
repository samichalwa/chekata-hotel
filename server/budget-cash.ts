// Cash forecast from the approved budget, month by month. Nothing here posts or changes money. Finished months show what really came in and went out, and the months ahead run on from the cash the hotel has now.
import ExcelJS from "exceljs";
import type { Express } from "express";
import PDFDocument from "pdfkit";
import { requireModule } from "./auth";
import { sendWorkbook } from "./area-reports";
import { incomeAgainstTargets } from "./budget-plans";
import { cashAccounts, readItems, readSetup } from "./cash-forecast";
import { hotelToday } from "./director";
import { companyDisplayName, drawCompanyHeaderName } from "./pdf";
import { addTitleBlock, styleHeaderRow, styleTotalsRow } from "./reports-excel";
import { n, r2, wrap } from "./shop";
import { drawReportEnd, nextPage, stampFor } from "./stamp";
import { sql, storage } from "./storage";
import { monthsBetween, monthsFrom } from "@shared/budget-model";
import { datesOf, dayOf, joinLines, yearsOf, type BudgetCash, type BudgetCashLine, type BudgetCashMonth } from "@shared/cash-forecast";

const P = "/api/cash-forecast/budget";
const monthName = (m: string) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

async function budgetCash(withItems: boolean): Promise<BudgetCash> {
  const today = hotelToday(), now = today.slice(0, 7), [setup, accounts, items, budget] = await Promise.all([
    readSetup(), cashAccounts(), readItems(today),
    // Depreciation is not money paid out.
    sql`SELECT v.name, l.month, l.line_code AS code, l.line_name AS label, l.line_group AS grp, l.amount::float8 AS amount FROM budget_versions v JOIN budget_version_lines l ON l.version_id = v.id WHERE v.status = 'approved' AND l.line_code <> 'depreciation' ORDER BY l.month, l.sort`,
  ]) as [Awaited<ReturnType<typeof readSetup>>, any[], Awaited<ReturnType<typeof readItems>>, any[]];
  const counted = accounts.filter((a) => !setup.leaveOut.includes(a.id)), cashNow = r2(counted.reduce((t, a) => t + n(a.balance), 0));
  const base = { today, budget: budget[0]?.name ?? null, cashNow, accounts: counted.map((a) => ({ name: a.name, balance: r2(n(a.balance)) })), minimum: setup.minimum, items: items.filter((i) => i.next).length };
  if (!budget.length) return { ...base, months: [] };

  const first = budget[0].month < now ? budget[0].month : now, end = budget[budget.length - 1].month, last = end > now ? end : now, months = monthsFrom(first, monthsBetween(first, last) + 1);
  // Money moved between two of the hotel's own accounts is neither in nor out.
  const moved = counted.length ? await sql`SELECT month, SUM(GREATEST(net, 0))::float8 AS "in", SUM(GREATEST(-net, 0))::float8 AS "out" FROM (SELECT left(j.entry_date, 7) AS month, SUM(l.debit - l.credit) AS net
    FROM journal_entry_lines l JOIN journal_entries j ON j.id = l.journal_entry_id WHERE j.status = 'posted' AND l.account_id IN ${sql(counted.map((a) => a.gl))} AND left(j.entry_date, 7) >= ${first} GROUP BY j.id, j.entry_date) e GROUP BY month` as any[] : [];
  const actual = (f: (m: string) => boolean) => moved.filter((x) => f(x.month)).reduce((t, x) => ({ in: r2(t.in + x.in), out: r2(t.out + x.out) }), { in: 0, out: 0 });
  const all = actual(() => true);
  let cash = r2(cashNow - all.in + all.out);

  // Rent already received for a month, even if it was paid in an earlier one, is not expected again.
  const rent = new Map((await incomeAgainstTargets(now, last)).filter((r) => r.incomeStreamCode === "shop_rentals").map((r) => [r.month, r.actualAmount]));
  const days = Number(dayOf(now, 31).slice(8)), left = (days - Number(today.slice(8)) + 1) / days;
  const out = months.map((month): BudgetCashMonth => {
    const state = month < now ? "done" : month === now ? "now" : "ahead", lines: BudgetCashLine[] = [], mine = budget.filter((b) => b.month === month);
    const add = (direction: "in" | "out", kind: BudgetCashLine["kind"], label: string, amount: number) => { if (Math.abs(amount) >= 0.005) lines.push({ direction, kind, label, amount: r2(amount) }); };
    const so = state === "ahead" ? { in: 0, out: 0 } : state === "now" ? actual((m) => m >= now) : actual((m) => m === month);
    add("in", "actual", state === "now" ? "Received so far" : "Received", so.in); add("out", "actual", state === "now" ? "Paid so far" : "Paid", so.out);
    if (state !== "done") {
      // This month: daily sales still to come in the days left, rent not yet paid, and costs not yet paid.
      const costs = mine.filter((b) => b.grp !== "income"), total = costs.reduce((t, b) => t + b.amount, 0), unpaid = state === "now" ? (total > 0 ? Math.max(0, total - so.out) / total : 0) : 1;
      for (const b of mine) if (b.grp === "income") add("in", "budget", b.label, b.code === "shop_rentals" ? Math.max(0, b.amount - (rent.get(month) ?? 0)) : state === "ahead" ? b.amount : b.amount * left);
      for (const b of costs) add("out", "budget", b.label, b.amount * unpaid);
      if (withItems) for (const i of items) for (const _ of datesOf(i, `${month}-01` > today ? `${month}-01` : today, dayOf(month, 31))) add(i.direction, "item", i.name, i.amount);
    }
    const sum = (d: string) => r2(lines.filter((l) => l.direction === d).reduce((t, l) => t + l.amount, 0)), open = cash, i = sum("in"), o = sum("out");
    cash = r2(open + i - o);
    return { month, state, open, in: i, out: o, close: cash, lines: joinLines(lines) };
  });
  return { ...base, months: out };
}

// ---------- Excel ----------
function workbook(f: BudgetCash): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook(), KES = "#,##0;[Red]-#,##0;-", page = { orientation: "landscape" as const, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }, years = yearsOf(f.months), count = f.months.length;
  const yearly = wb.addWorksheet("Yearly", { pageSetup: page }), ws = wb.addWorksheet("Monthly", { views: [{ state: "frozen", xSplit: 1, ySplit: 4 }], pageSetup: { ...page, fitToWidth: years.length, printTitlesColumn: "A:A" } }), col = (c: number) => ws.getColumn(c).letter;
  const names = (d: string) => joinLines(f.months.flatMap((m) => m.lines)).filter((l) => l.direction === d), note = `From ${f.budget}, KES. Cash now ${f.cashNow.toLocaleString("en-KE")}.`;
  const at: Record<string, number> = {}, get = (m: { lines: BudgetCashLine[] }, k: BudgetCashLine) => m.lines.find((l) => l.direction === k.direction && l.kind === k.kind && l.label === k.label)?.amount ?? 0;
  addTitleBlock(ws, "The Chekata", "Cash forecast from the budget", undefined, undefined, "H"); ws.getCell("A2").value = `${note} Finished months show the money that really came in and went out.`;
  styleHeaderRow(ws.addRow(["KES", ...f.months.map((m) => monthName(m.month))]));
  const open = ws.addRow(["Cash at the start"]), openAt = open.number;
  for (const d of ["in", "out"] as const) {
    const list = names(d), from = ws.rowCount + 1;
    for (const k of list) { at[`${d}:${k.kind}:${k.label}`] = ws.addRow([k.label, ...f.months.map((m) => get(m, k))]).number; }
    const r = ws.addRow([d === "in" ? "Money in" : "Money out", ...f.months.map((m, i) => (list.length ? { formula: `SUM(${col(i + 2)}${from}:${col(i + 2)}${from + list.length - 1})`, result: m[d] } : 0))]); at[d] = r.number; styleTotalsRow(r);
  }
  const close = ws.addRow(["Cash at the end", ...f.months.map((m, i) => ({ formula: `${col(i + 2)}${openAt}+${col(i + 2)}${at.in}-${col(i + 2)}${at.out}`, result: m.close }))]);
  f.months.forEach((m, i) => { open.getCell(i + 2).value = i ? { formula: `${col(i + 1)}${close.number}`, result: m.open } : m.open; }); styleTotalsRow(open); styleTotalsRow(close);

  addTitleBlock(yearly, "The Chekata", "Cash forecast from the budget", undefined, undefined, "E"); yearly.getCell("A2").value = note;
  styleHeaderRow(yearly.addRow(["KES", ...years.map((y) => y.year)]));
  const span = years.map((y) => { const a = f.months.indexOf(y.months[0]); return [col(a + 2), col(a + 1 + y.months.length)]; });
  const total = (name: string, v: ExcelJS.CellValue[], strong = true) => { const r = yearly.addRow([name, ...v]); if (strong) styleTotalsRow(r); };
  total("Cash at the start", years.map((y, i) => ({ formula: `Monthly!${span[i][0]}${openAt}`, result: y.open })));
  for (const d of ["in", "out"] as const) {
    for (const k of names(d)) total(k.label, years.map((y, i) => ({ formula: `SUM(Monthly!${span[i][0]}${at[`${d}:${k.kind}:${k.label}`]}:${span[i][1]}${at[`${d}:${k.kind}:${k.label}`]})`, result: get(y, k) })), false);
    total(d === "in" ? "Money in" : "Money out", years.map((y, i) => ({ formula: `SUM(Monthly!${span[i][0]}${at[d]}:${span[i][1]}${at[d]})`, result: y[d] })));
  }
  total("Cash at the end", years.map((y, i) => ({ formula: `Monthly!${span[i][1]}${close.number}`, result: y.close })));
  for (const [s, last, w] of [[ws, count + 1, 13], [yearly, years.length + 1, 18]] as const) { s.getColumn(1).width = 36; for (let c = 2; c <= last; c++) { s.getColumn(c).width = w; for (let r = 4; r <= s.rowCount; r++) { s.getCell(r, c).alignment = { horizontal: "right", vertical: "middle" }; if (r > 4) s.getCell(r, c).numFmt = KES; } } }
  ws.pageSetup.printArea = `A$4:${col(count + 1)}$${ws.rowCount}`; ws.headerFooter.oddHeader = "&L&BThe Chekata: Cash forecast from the budget, KES"; // each printed page is one year
  return wb;
}

// ---------- PDF ----------
async function pdf(f: BudgetCash): Promise<Buffer> {
  const settings = await storage.getSettings(), stamp = await stampFor("cash_forecast"), years = yearsOf(f.months);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 }), chunks: Buffer[] = [], dark = "#2a2118", muted = "#6b6157", rule = "#d9d0c4", brand = "#b5502f", red = "#b42318", title = "CASH FORECAST FROM THE BUDGET";
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const date = new Date(`${f.today}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }), fig = (v: number) => Math.round(v).toLocaleString("en-KE");
    drawCompanyHeaderName(doc, companyDisplayName(settings), 50, 48, 250, brand);
    doc.fillColor(dark).font("Helvetica-Bold").fontSize(17).text("CASH FORECAST", 305, 50, { width: 240, align: "right" });
    doc.font("Helvetica").fontSize(10).fillColor(muted).text(`From the approved budget\n${date}`, 305, 74, { width: 240, align: "right" });
    let y = 116;
    doc.fontSize(10).fillColor(dark).text(`Budget: ${f.budget}`, 50, y, { width: 495 }); y = doc.y + 3;
    doc.text(`Cash now: KES ${fig(f.cashNow)}.  ${f.minimum ? `Minimum cash: KES ${fig(f.minimum)}.  Months that end below it are in red.` : "Months that end below zero are in red."}`, 50, y, { width: 495 }); y = doc.y + 3;
    doc.fillColor(muted).fontSize(9).text("All amounts in KES. Finished months show the money that really came in and went out.", 50, y, { width: 495 }); y = doc.y + 12;
    const row = (cells: string[], x: number[], w: number, o: { bold?: boolean; color?: string; lastColor?: string } = {}) => {
      const font = o.bold ? "Helvetica-Bold" : "Helvetica"; doc.font(font).fontSize(9); const h = Math.max(14, doc.heightOfString(cells[0], { width: x[0] - 56 }) + 3.5);
      cells.forEach((c, i) => doc.font(font).fontSize(9).fillColor(i && i === cells.length - 1 && o.lastColor ? o.lastColor : o.color ?? dark).text(c, i ? x[i - 1] : 50, y, { width: i ? w : x[0] - 56, align: i ? "right" : "left" })); y += h;
    };
    const line = () => { doc.moveTo(50, y - 3).lineTo(545, y - 3).strokeColor(rule).lineWidth(0.7).stroke(); y += 1; };
    const room = (need: number, head: () => void) => { if (y + need > 770) { y = nextPage(doc, title); head(); } };
    const MX = [145, 245, 345, 445], head = () => { row(["Month", "Cash at the start", "Money in", "Money out", "Cash at the end"], MX, 100, { bold: true, color: brand }); line(); };
    head();
    for (const yr of years) {
      for (const m of yr.months) { room(16, head); row([`${monthName(m.month)}${m.state === "done" ? " (actual)" : ""}`, fig(m.open), fig(m.in), fig(m.out), fig(m.close)], MX, 100, m.close < f.minimum ? { lastColor: red } : {}); }
      room(18, head); line(); row([`${yr.year} total`, fig(yr.open), fig(yr.in), fig(yr.out), fig(yr.close)], MX, 100, { bold: true, ...(yr.close < f.minimum ? { lastColor: red } : {}) }); y += 6;
    }
    const w = 90, YX = years.map((_, i) => 545 - w * (years.length - i)), yHead = () => { row(["What makes up each year", ...years.map((r) => r.year)], YX, w, { bold: true, color: brand }); line(); };
    y += 10; room(120, () => {}); yHead();
    const all = joinLines(f.months.flatMap((m) => m.lines));
    for (const d of ["in", "out"] as const) {
      for (const k of all.filter((l) => l.direction === d)) { room(16, yHead); row([k.label, ...years.map((r) => fig(r.lines.find((l) => l.direction === d && l.kind === k.kind && l.label === k.label)?.amount ?? 0))], YX, w); }
      room(18, yHead); line(); row([d === "in" ? "Money in" : "Money out", ...years.map((r) => fig(r[d]))], YX, w, { bold: true }); y += 6;
    }
    drawReportEnd(doc, y, stamp, () => nextPage(doc, title));
    doc.end();
  });
}

export function registerBudgetCashRoutes(app: Express) {
  const A = requireModule("finance"), items = (q: any) => q.items !== "0", need = (f: BudgetCash) => { if (!f.months.length) throw Object.assign(new Error("There is no approved budget yet."), { status: 409 }); return f; };
  app.get(P, A, wrap(async (req, res) => res.json(await budgetCash(items(req.query)))));
  app.get(`${P}/excel`, A, wrap(async (req, res) => { await sendWorkbook(res, workbook(need(await budgetCash(items(req.query)))), "Cash-Forecast", { start: 0, end: 0 }); }));
  app.get(`${P}/pdf`, A, wrap(async (req, res) => { res.setHeader("Content-Type", "application/pdf").setHeader("Content-Disposition", `inline; filename="Chekata-Cash-Forecast.pdf"`).send(await pdf(need(await budgetCash(items(req.query))))); }));
}
