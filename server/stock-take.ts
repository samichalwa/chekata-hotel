// Stock take sheets: what the records say each store holds, with a blank column for what is counted. One store or all of them, as a PDF or an Excel file.
import { SIGN_H, drawSignBlock, stampDate, stampFor } from "./stamp";
import type { Express, Request } from "express";
import PDFDocument from "pdfkit";
import ExcelJS from "exceljs";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { hotelToday } from "./director";
import { canUseStore } from "./store-access";
import { ShopError, n, r2, who, wrap } from "./shop";
import { companyDisplayName, drawCompanyHeaderName } from "./pdf";

const T = "/api/inventory/stock-take";
type Line = { code: string; name: string; unit: string; place: string; stock: number; category: string };
type Sheet = { id: number; code: string; store: string; location: string | null; keeper: string | null; active: boolean; lines: Line[]; category?: string };
const COUNT_LINES = 3; // blank rows for goods found that aren't listed

/** Everything a store holds or has ever held, so an item the records show as finished is still looked for. */
async function sheets(req: Request, only: number | null, category?: string): Promise<Sheet[]> {
  const stores = (await sql`SELECT s.id, s.code, s.name, s.location, s.active, u.full_name AS keeper FROM stores s LEFT JOIN users u ON u.id = s.storekeeper_user_id ORDER BY LOWER(s.name)` as any[]).filter((s) => canUseStore(req, s.id) && (!only || s.id === only));
  const rows = await sql`SELECT k.store_id, i.code, i.name, i.unit_of_measure AS unit, COALESCE(TRIM(i.category), '') AS category, x.shelf, x.bin, k.q FROM (SELECT store_id, item_id, SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END) AS q FROM stock_ledger GROUP BY 1, 2) k
    JOIN inventory_items i ON i.id = k.item_id LEFT JOIN inventory_item_locations x ON x.item_id = i.id AND x.store_id = k.store_id WHERE i.active = 1 OR ABS(k.q) > 0.0001
    ORDER BY x.shelf NULLS LAST, x.bin NULLS LAST, LOWER(i.name), i.code` as any[];
  return stores.map((s) => ({ id: s.id, code: s.code ?? "", store: s.name, location: s.location, keeper: s.keeper, active: !!s.active, category,
    lines: rows.filter((r) => r.store_id === s.id && (category === undefined || r.category === category)).map((r) => ({ code: r.code, name: r.name, unit: r.unit, place: [r.shelf, r.bin].filter(Boolean).join(" / "), stock: r2(n(r.q)), category: r.category })) }));
}

const catName = (c: string) => c || "No category";
const emptyText = (s: Sheet) => `No ${s.category === undefined ? "items" : `"${catName(s.category)}" items`} are recorded in this store. Write down what is found.`;
const HEAD = ["No.", "Code", "Item", "Shelf / bin", "Unit", "Stock at Hand", "Physical count"];
const stamp = () => new Date().toLocaleString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function pdf(list: Sheet[], by: string): Promise<Buffer> {
  const name = companyDisplayName(await storage.getSettings() as any), at = stamp(), seal = await stampFor("stock_take");
  return new Promise((resolve, reject) => {
    // The bottom margin is 0 so the page number can sit in it; rows stop at END.
    const doc = new PDFDocument({ size: "A4", margins: { top: 40, left: 40, right: 40, bottom: 0 }, autoFirstPage: false, bufferPages: true, info: { Title: "Stock take sheets" } }), chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const dark = "#1f1f1f", muted = "#595959", rule = "#9a9a9a", L = 40, R = 555, END = 780;
    const w = [28, 74, 157, 68, 40, 76, 72], x = w.map((_, i) => L + w.slice(0, i).reduce((a, b) => a + b, 0)), num = (i: number) => i === 0 || i === 5;
    let y = 0;
    const box = (h: number) => { doc.lineWidth(0.6).strokeColor(rule).rect(L, y, R - L, h).stroke(); for (const v of x.slice(1)) doc.moveTo(v, y).lineTo(v, y + h).stroke(); };
    const head = () => { doc.rect(L, y, R - L, 20).fill("#ececec"); box(20); doc.font("Helvetica-Bold").fontSize(8.5).fillColor(dark); HEAD.forEach((t, i) => doc.text(t, x[i] + 4, y + 6, { width: w[i] - 8, align: num(i) ? "right" : "left", lineBreak: false })); y += 20; };
    const from: { page: number; id: number; store: string }[] = [];
    let page = -1;
    const newPage = (s: Sheet) => { doc.addPage(); from.push({ page: ++page, id: s.id, store: s.store }); y = 40; };
    for (const s of list) {
      newPage(s);
      drawCompanyHeaderName(doc, name, L, 38, 280, dark);
      doc.fillColor(dark).font("Helvetica-Bold").fontSize(16).text("STOCK TAKE SHEET", 335, 42, { width: 220, align: "right" });
      if (s.category !== undefined) doc.font("Helvetica").fontSize(9.5).text(`Category: ${catName(s.category)}`, 335, 61, { width: 220, height: 12, align: "right", ellipsis: true, lineBreak: false });
      y = 76;
      const facts: [string, string][] = [["Store", `${s.store}${s.code ? ` (${s.code})` : ""}`], ["Location", s.location || "-"], ["Storekeeper", s.keeper || "-"], ["Stock at Hand as at", at], ["Prepared by", by], ["Count date", ""]];
      facts.forEach(([l, v], i) => { const fx = L + (i % 3) * 174; doc.font("Helvetica").fontSize(8).fillColor(muted).text(l, fx, y); if (v) doc.font("Helvetica-Bold").fontSize(9.5).fillColor(dark).text(v, fx, y + 10, { width: 164, height: 12, ellipsis: true, lineBreak: false }); else doc.moveTo(fx, y + 21).lineTo(fx + 120, y + 21).lineWidth(0.6).strokeColor(muted).stroke(); if (i % 3 === 2) y += 32; });
      y += 4; head();
      const row = (c: string[]) => {
        doc.font("Helvetica").fontSize(9);
        const h = Math.max(22, ...[1, 2, 3].map((i) => doc.heightOfString(c[i] || " ", { width: w[i] - 8 }) + 10));
        if (y + h > END) { newPage(s); head(); }
        box(h); doc.fillColor(dark); doc.font("Helvetica").fontSize(9);
        c.forEach((t, i) => { if (t) doc.text(t, x[i] + 4, y + 6, { width: w[i] - 8, align: num(i) ? "right" : "left" }); });
        y += h;
      };
      s.lines.forEach((l, i) => row([String(i + 1), l.code, l.name, l.place, l.unit, l.stock.toLocaleString("en-KE"), ""]));
      if (y + (seal ? SIGN_H + 26 : 96) + COUNT_LINES * 22 > END) { newPage(s); head(); }
      const title = s.lines.length ? "Found but not listed" : emptyText(s);
      doc.lineWidth(0.6).strokeColor(rule).rect(L, y, R - L, 18).stroke(); doc.font("Helvetica-Oblique").fontSize(8.5).fillColor(muted).text(title, L + 4, y + 5); y += 18;
      for (let i = 0; i < COUNT_LINES; i++) row(["", "", "", "", "", "", ""]);
      if (seal) { drawSignBlock(doc, y + 8, ["Counted by", "Checked by"].map((t) => ({ label: `${t}: name, signature, date` })), seal, stampDate(Date.now())); continue; }
      y += 34;
      ["Counted by", "Checked by"].forEach((t, i) => { const sx = i ? 310 : L; doc.moveTo(sx, y).lineTo(sx + 245, y).lineWidth(0.6).strokeColor(dark).stroke(); doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(`${t}: name, signature, date`, sx, y + 5); });
    }
    // Pages are numbered within each store, so one store's sheets can be handed out on their own.
    from.forEach((p) => { const own = from.filter((q) => q.id === p.id); doc.switchToPage(p.page); doc.font("Helvetica").fontSize(8).fillColor(muted).text(`${p.store}  ·  ${at}`, L, 812, { width: 380, height: 11, ellipsis: true, lineBreak: false }); doc.text(`Page ${own.indexOf(p) + 1} of ${own.length}`, 455, 812, { width: 100, align: "right", lineBreak: false }); });
    doc.end();
  });
}

async function excel(list: Sheet[], by: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook(), name = companyDisplayName(await storage.getSettings() as any), at = stamp(), used = new Set<string>();
  const thin = { style: "thin" as const, color: { argb: "FF9A9A9A" } }, border = { top: thin, left: thin, bottom: thin, right: thin };
  for (const s of list) {
    // Excel tab names: 31 characters at most, some signs not allowed, no two alike.
    const base = s.store.replace(/[\\/*?:[\]]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || `Store ${s.id}`; let tab = base;
    for (let i = 2; used.has(tab.toLowerCase()); i++) tab = `${base.slice(0, 26)} (${i})`;
    used.add(tab.toLowerCase());
    const ws = wb.addWorksheet(tab, { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "5:5" }, headerFooter: { oddFooter: "&L&A&RPage &P of &N" }, views: [{ state: "frozen", ySplit: 5 }] });
    [6, 16, 38, 14, 9, 15, 16].forEach((v, i) => { ws.getColumn(i + 1).width = v; });
    ws.addRow([name]).font = { bold: true, size: 14 }; ws.addRow([`Stock take sheet: ${s.store}${s.code ? ` (${s.code})` : ""}${s.category !== undefined ? `, category: ${catName(s.category)}` : ""}`]).font = { bold: true, size: 12 };
    ws.addRow([`Stock at Hand as at ${at}. Prepared by ${by}. Storekeeper: ${s.keeper || "-"}`]); ws.addRow(["Count date:"]);
    const h = ws.addRow(HEAD); h.font = { bold: true }; h.eachCell((c) => { c.border = border; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECECEC" } }; });
    const add = (v: (string | number | null)[]) => { const r = ws.addRow(v); for (let i = 1; i <= HEAD.length; i++) { const c = r.getCell(i); c.border = border; c.alignment = { vertical: "top", wrapText: i === 3 }; } r.getCell(6).numFmt = r.getCell(7).numFmt = "#,##0.00"; };
    s.lines.forEach((l, i) => add([i + 1, l.code, l.name, l.place, l.unit, l.stock, null]));
    ws.addRow([s.lines.length ? "Found but not listed" : emptyText(s)]).font = { italic: true };
    for (let i = 0; i < COUNT_LINES; i++) add([null, null, null, null, null, null, null]);
    ws.addRow([]); ws.addRow(["Counted by:", null, null, "Checked by:"]);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function registerStockTakeRoutes(app: Express) {
  const can = requireModule("inventory");
  app.get(T, can, wrap(async (req, res) => { res.json((await sheets(req, null)).map(({ lines, ...s }) => {
    const by = new Map<string, number>();
    for (const l of lines) by.set(l.category, (by.get(l.category) ?? 0) + 1);
    return { ...s, items: lines.length, categories: Array.from(by, ([name, items]) => ({ name, items })) };
  })); }));
  /** ?store=ID for one store; without it, every active store the user may use. ?category=NAME keeps to one category (empty = items with none). */
  const pick = async (req: Request) => {
    const only = req.query.store === undefined ? null : Number(req.query.store) || -1, category = req.query.category === undefined ? undefined : String(req.query.category), all = await sheets(req, only, category);
    // Across all stores, one category prints only the stores that hold it.
    const list = only ? all : all.filter((s) => s.active && (category === undefined || s.lines.length));
    if (!list.length) throw new ShopError(only ? "Store not found." : category === undefined ? "There is no active store to count." : `No store has "${catName(category)}" items.`, 404);
    const name = `Stock take ${list.length === 1 ? list[0].store : "all stores"}${category === undefined ? "" : ` ${catName(category)}`} ${hotelToday()}`.replace(/[^\w ().-]/g, "-");
    return { list, name };
  };
  /** What was chosen, for the screen. */
  app.get(`${T}/lines`, can, wrap(async (req, res) => {
    const { list } = await pick(req), rows = list.flatMap((s) => s.lines.map(({ category, ...l }) => ({ ...l, store: s.store })));
    res.json({ total: rows.length, rows: rows.slice(0, 200) });
  }));
  app.get(`${T}/sheet.pdf`, can, wrap(async (req, res) => {
    const { list, name } = await pick(req), file = await pdf(list, who(req));
    res.setHeader("Content-Type", "application/pdf").setHeader("Cache-Control", "private, no-store").setHeader("Content-Disposition", `${req.query.download ? "attachment" : "inline"}; filename="${name}.pdf"`).send(file);
  }));
  app.get(`${T}/sheet.xlsx`, can, wrap(async (req, res) => {
    const { list, name } = await pick(req), file = await excel(list, who(req));
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").setHeader("Cache-Control", "private, no-store").setHeader("Content-Disposition", `attachment; filename="${name}.xlsx"`).send(file);
  }));
}
