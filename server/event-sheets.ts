// Event work sheet: one page for each hall booking, telling the kitchen, waiters and housekeeping what to prepare. It starts from the booking and the meals of its group. No prices are shown.
import type { Express } from "express";
import PDFDocument from "pdfkit";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { day } from "./booking-lines";
import { hotelToday, notifyHolders, notifyUserByFullName } from "./director";
import { idOf } from "./payables";
import { companyDisplayName, drawCompanyHeaderName } from "./pdf";
import { ShopError, n, str, who, wrap } from "./shop";
import { drawReportEnd, nextPage, stampFor } from "./stamp";
import { EMPTY_SHEET, type EventSheet, type SheetChoices, type SheetData } from "@shared/event-sheets";

const P = "/api/event-sheets", LINK = "/event-sheets";
const list = (v: unknown, max = 60): any[] => (Array.isArray(v) ? v.slice(0, max) : []);
const time = (v: unknown) => { const t = str(v, 5); if (t && !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw new ShopError("Enter times as hours and minutes, such as 13:00."); return t; };
const byTime = (a: { time: string }, b: { time: string }) => (a.time || "99").localeCompare(b.time || "99");
function read(b: any): SheetData {
  const guests = str(b?.guests, 6);
  if (!/^[1-9]\d*$/.test(guests)) throw new ShopError("Enter the number of guests.");
  return { guests, layout: str(b.layout, 80), contact: str(b.contact, 120), phone: str(b.phone, 25), lead: str(b.lead, 120), notes: str(b.notes, 2000),
    meals: list(b.meals).map((m) => ({ time: time(m?.time), what: str(m?.what, 160), quantity: str(m?.quantity, 20), note: str(m?.note, 200) })).filter((m) => m.what).sort(byTime),
    tasks: list(b.tasks).map((t) => ({ time: time(t?.time), what: str(t?.what, 200), team: str(t?.team, 60) })).filter((t) => t.what).sort(byTime),
    equipment: list(b.equipment).map((e) => ({ item: str(e?.item, 80), quantity: str(e?.quantity, 20) })).filter((e) => e.item) };
}
/** What the teams were sent. If any of it changes, the sheet has to be sent again. */
const key = (r: any, d: SheetData) => JSON.stringify([r.facility_id, r.event_date, r.start_time || "", r.end_time || "", d]);

async function load(only?: number): Promise<{ sheet: EventSheet; row: any }[]> {
  const rows = await sql`SELECT b.*, f.name AS hall, f.capacity, s.booking_id AS has, s.data_json, s.saved_by, s.sent_at, s.sent_by, s.sent_key, g.contact AS g_contact, g.phone AS g_phone
    FROM facility_bookings b LEFT JOIN facilities f ON f.id = b.facility_id LEFT JOIN event_sheets s ON s.booking_id = b.id LEFT JOIN booking_groups g ON g.id = b.group_id
    WHERE ${only ? sql`b.id = ${only}` : sql`b.event_date >= ${new Date(Date.parse(hotelToday()) - 30 * 86400e3).toISOString().slice(0, 10)} AND (b.status <> 'cancelled' OR s.sent_at IS NOT NULL)`} ORDER BY b.event_date, b.start_time, b.id` as any[];
  const groups = Array.from(new Set(rows.filter((r) => !r.has && r.group_id).map((r) => r.group_id))), extras = groups.length ? await sql`SELECT * FROM group_extras WHERE group_id IN ${sql(groups)} AND status = 'active' ORDER BY id` as any[] : [];
  return rows.map((r) => {
    // A group with two halls on one day: its meals go on the first sheet only, so nothing is cooked twice.
    const first = rows.find((x) => x.group_id === r.group_id && x.event_date === r.event_date && x.status !== "cancelled")?.id === r.id;
    const meals = r.group_id && first ? extras.filter((x) => x.group_id === r.group_id && x.day === r.event_date).map((x) => ({ time: "", what: x.description, quantity: String(n(x.quantity)), note: "" })) : [];
    const data: SheetData = r.has ? { ...EMPTY_SHEET, ...JSON.parse(r.data_json) } : { ...EMPTY_SHEET, contact: r.g_contact ?? r.client_name, phone: r.g_phone ?? r.client_phone ?? "", notes: r.notes ?? "", meals };
    return { row: r, sheet: { id: r.id, hall: r.hall ?? "Hall", capacity: r.capacity, client: r.client_name, group: r.group_name, date: r.event_date, startTime: r.start_time || null, endTime: r.end_time || null, status: r.status, data,
      saved: !!r.has, savedBy: r.saved_by, sentAt: r.sent_at ? Number(r.sent_at) : null, sentBy: r.sent_by, changed: !!r.sent_at && r.sent_key !== key(r, data) } };
  });
}
const one = async (id: number) => { const [x] = id ? await load(id) : []; if (!x) throw new ShopError("Event booking not found", 404); return x; };
const when = (s: EventSheet) => `${day(s.date)}${s.startTime ? `, ${s.startTime}${s.endTime ? ` to ${s.endTime}` : ""}` : ""}`;

/** The day, time or hall changed, or the event was cancelled, after the teams got the sheet. */
export async function eventMoved(id: number, by: string) {
  try {
    const { sheet: s } = await one(id);
    if (!s.sentAt) return;
    if (s.status === "cancelled") return void notifyHolders("EVT013", { category: "booking", title: `Event cancelled: ${s.client}`, body: `${s.hall}, ${when(s)}. Stop any preparation.`, linkPath: LINK });
    if (s.changed && s.sentBy) void notifyUserByFullName(s.sentBy, { category: "booking", title: `Send the work sheet again: ${s.client}`, body: `${by} changed the booking to ${s.hall}, ${when(s)}. The teams still have the old sheet.`, linkPath: `${LINK}?booking=${id}` });
  } catch (e) { console.error("[event-sheets]", e); }
}

async function pdf(s: EventSheet): Promise<Buffer> {
  const stamp = s.status === "cancelled" ? null : await stampFor("event_sheet");
  const settings = await storage.getSettings(), d = s.data, doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true, info: { Title: `Event work sheet, ${s.client}` } }), chunks: Buffer[] = [], ended = new Promise<Buffer>((ok) => { doc.on("data", (c) => chunks.push(c)); doc.on("end", () => ok(Buffer.concat(chunks))); });
  const accent = "#b5502f", dark = "#2a2118", muted = "#6b6157", rule = "#d9d0c4";
  let y = 92;
  const room = (h: number) => { if (y + h > 785) { y = nextPage(doc, `Event work sheet, ${s.client}`); return true; } return false; };
  drawCompanyHeaderName(doc, companyDisplayName(settings), 50, 50, 260, accent);
  doc.fillColor(dark).font("Helvetica-Bold").fontSize(15).text("EVENT WORK SHEET", 320, 52, { width: 225, align: "right" });
  doc.fontSize(14).text(s.client, 50, y, { width: 495 }); y = doc.y + 3;
  doc.fontSize(11).fillColor(accent).text(`${s.hall}. ${when(s)}`, 50, y, { width: 495 }); y = doc.y + 10;
  if (s.status === "cancelled") { doc.fontSize(12).fillColor("#b91c1c").text("CANCELLED. Do not prepare.", 50, y); y = doc.y + 10; }
  const facts: [string, string][] = [["Guests", d.guests || "Not filled in"], ["Hall layout", d.layout || "Not filled in"], ["Contact on the day", [d.contact, d.phone].filter(Boolean).join(", ") || "-"], ["Person in charge", d.lead || "Not filled in"]];
  for (let i = 0; i < 4; i += 2) {
    const pair = facts.slice(i, i + 2); doc.font("Helvetica-Bold").fontSize(11); const h = Math.max(...pair.map(([, v]) => doc.heightOfString(v, { width: 235 })));
    pair.forEach(([l, v], k) => { const x = k ? 310 : 50; doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(l, x, y); doc.font("Helvetica-Bold").fontSize(11).fillColor(dark).text(v, x, y + 11, { width: 235 }); });
    y += h + 20;
  }
  const table = (title: string, cols: [string, number, number][], rows: string[][]) => {
    if (!rows.length) return;
    const head = () => { doc.font("Helvetica-Bold").fontSize(11).fillColor(dark).text(title, 50, y); y += 17; doc.rect(50, y, 495, 18).fill(accent); doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#ffffff"); for (const [t, x, w] of cols) doc.text(t, x, y + 5, { width: w, lineBreak: false }); y += 23; };
    y += 6; room(70); head();
    for (const r of rows) {
      doc.font("Helvetica").fontSize(10); const h = Math.max(...r.map((t, i) => doc.heightOfString(t || " ", { width: cols[i][2] })));
      if (room(h + 10)) head();
      r.forEach((t, i) => doc.font("Helvetica").fontSize(10).fillColor(dark).text(t, cols[i][1], y, { width: cols[i][2] }));
      y += h + 4; doc.moveTo(50, y).lineTo(545, y).lineWidth(0.5).strokeColor(rule).stroke(); y += 5;
    }
  };
  table("Food and drinks", [["Serve at", 58, 50], ["What", 115, 205], ["Quantity", 328, 60], ["Note", 392, 148]], d.meals.map((m) => [m.time, m.what, m.quantity, m.note]));
  table("What to do", [["Time", 58, 50], ["Task", 115, 270], ["Team", 392, 148]], d.tasks.map((t) => [t.time, t.what, t.team]));
  table("Equipment", [["Quantity", 58, 50], ["Item", 115, 425]], d.equipment.map((e) => [e.quantity, e.item]));
  if (d.notes) { doc.font("Helvetica").fontSize(10); const h = doc.heightOfString(d.notes, { width: 495 }); y += 6; room(h + 20); doc.font("Helvetica-Bold").fontSize(11).fillColor(dark).text("Special requests", 50, y); doc.font("Helvetica").fontSize(10).text(d.notes, 50, y + 16, { width: 495 }); y += h + 16; }
  drawReportEnd(doc, y, stamp, () => nextPage(doc, `Event work sheet, ${s.client}`));
  doc.end(); return ended;
}

export function registerEventSheetRoutes(app: Express) {
  const M = requireModule("facilities");
  app.get(P, M, wrap(async (_req, res) => {
    const items = async (k: string) => (await sql`SELECT i.label FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = ${k} AND i.active = 1 ORDER BY i.sort_order, i.label` as any[]).map((x) => x.label as string);
    const [sheets, layouts, equipment, teams, dishes] = await Promise.all([load(), items("hall_layout"), items("event_equipment"), items("event_team"), sql`SELECT DISTINCT name FROM menu_items WHERE active = 1 ORDER BY name`]);
    res.json({ sheets: sheets.map((x) => x.sheet), choices: { layouts, equipment, teams, dishes: (dishes as any[]).map((d) => d.name) } satisfies SheetChoices });
  }));
  app.put(`${P}/:id`, M, wrap(async (req, res) => {
    const { row } = await one(idOf(req)), data = read(req.body);
    if (row.status === "cancelled") throw new ShopError("This event is cancelled.", 409);
    if (row.capacity && Number(data.guests) > row.capacity && !req.body?.overCapacity) throw new ShopError(`${row.hall} takes ${row.capacity} guests. Choose a larger hall on the booking, or tick that the number is agreed.`, 409);
    await sql`INSERT INTO event_sheets (booking_id, data_json, saved_by, saved_at) VALUES (${row.id}, ${JSON.stringify(data)}, ${who(req)}, ${Date.now()}) ON CONFLICT (booking_id) DO UPDATE SET data_json = EXCLUDED.data_json, saved_by = EXCLUDED.saved_by, saved_at = EXCLUDED.saved_at`;
    res.json((await one(row.id)).sheet);
  }));
  app.post(`${P}/:id/send`, M, wrap(async (req, res) => {
    const { row, sheet: s } = await one(idOf(req));
    if (s.status === "cancelled") throw new ShopError("This event is cancelled.", 409);
    if (!s.saved) throw new ShopError("Fill in and save the work sheet first.", 409);
    await sql`UPDATE event_sheets SET sent_at = ${Date.now()}, sent_by = ${who(req)}, sent_key = ${key(row, s.data)} WHERE booking_id = ${s.id}`;
    void notifyHolders("EVT013", { category: "booking", title: `${s.sentAt ? "Work sheet changed" : "Event to prepare"}: ${s.client}`, body: `${s.hall}, ${when(s)}. ${s.data.guests} guests.${s.sentAt ? " Use this one and throw away the old one." : ""}`, linkPath: `${LINK}?booking=${s.id}` }, (req as any).user?.id);
    res.json((await one(s.id)).sheet);
  }));
  app.get(`${P}/:id/pdf`, M, wrap(async (req, res) => { const { sheet } = await one(idOf(req)); res.setHeader("Content-Type", "application/pdf"); res.setHeader("Content-Disposition", `inline; filename="event-work-sheet-${sheet.id}.pdf"`); res.send(await pdf(sheet)); }));
}
