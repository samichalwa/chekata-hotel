// Excel downloads for Guest Reviews and the Internet Hotspot.
import ExcelJS from "exceljs";
import type { Response } from "express";
import { sql } from "./storage";
import { addTitleBlock, styleHeaderRow, styleTotalsRow } from "./reports-excel";

const TZ = 3 * 3600_000, DAY = 86400_000;
const n = (v: unknown) => Number(v) || 0;
export type Period = { from?: string; to?: string; start: number; end: number };

/** from/to as YYYY-MM-DD, both days included, Nairobi time. Either may be left out. */
export function periodOf(q: Record<string, unknown>): Period {
  const day = (v: unknown) => {
    if (v == null || v === "") return undefined;
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) throw Object.assign(new Error("Check the dates."), { status: 400 });
    return v;
  };
  const from = day(q.from), to = day(q.to);
  if (from && to && from > to) throw Object.assign(new Error("The first date must be before the last date."), { status: 400 });
  return { from, to, start: from ? Date.parse(from) - TZ : 0, end: to ? Date.parse(to) - TZ + DAY : 8.64e15 };
}

export async function sendWorkbook(res: Response, wb: ExcelJS.Workbook, name: string, p: Period) {
  const buf = await wb.xlsx.writeBuffer();
  const range = p.from || p.to ? `_${p.from ?? "start"}_to_${p.to ?? "today"}` : "";
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="Chekata-${name}${range}.xlsx"`);
  res.setHeader("Cache-Control", "no-store");
  res.end(Buffer.from(buf as ArrayBuffer));
}

// Excel has no time zones: shift so the cell shows Nairobi time.
const cellTime = (ms: number | null | undefined) => (ms ? new Date(ms + TZ) : null);
const TIME = "dd mmm yyyy hh:mm";

function sheet(wb: ExcelJS.Workbook, name: string, title: string, p: Period, head: string[], rows: unknown[][], o: { fmt?: Record<number, string>; total?: unknown[]; wide?: number[] } = {}) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 4 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  addTitleBlock(ws, "The Chekata", title, p.from, p.to, ws.getColumn(Math.min(Math.max(head.length, 4), 10)).letter);
  styleHeaderRow(ws.addRow(head));
  for (const r of rows) ws.addRow(r);
  if (!rows.length) ws.addRow(["Nothing in this period."]);
  if (rows.length && o.total) styleTotalsRow(ws.addRow(o.total));
  // Widths come from the table only: the title is merged across the sheet and would stretch every column. Numbers sit right, under their heading.
  const last = 4 + (rows.length ? rows.length + (o.total ? 1 : 0) : 0);
  head.forEach((h, i) => {
    const vals = [...rows, ...(rows.length && o.total ? [o.total] : [])].map((r) => r[i]), fmt = o.fmt?.[i + 1];
    const number = vals.some((v) => typeof v === "number");
    const text = vals.map((v) => (v instanceof Date ? "00 Mmm 0000 00:00" : typeof v === "number" ? v.toLocaleString("en", { minimumFractionDigits: fmt ? 2 : 0 }) : String(v ?? "")));
    ws.getColumn(i + 1).width = Math.min(42, Math.max(10, h.length + 5, ...text.map((x) => x.length + 3)));
    if (i === 0 && !rows.length) ws.getColumn(1).width = 26;
    for (let r = 4; r <= last; r++) {
      const c = ws.getCell(r, i + 1);
      if (fmt && r > 4) c.numFmt = fmt;
      c.alignment = { vertical: r === 4 ? "middle" : "top", horizontal: number ? "right" : "left", indent: number ? 1 : 0 };
    }
  });
  for (const c of o.wide ?? []) { ws.getColumn(c).width = 50; for (let i = 5; i <= ws.rowCount; i++) ws.getCell(i, c).alignment = { wrapText: true, vertical: "top" }; }
  if (rows.length) ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + rows.length, column: head.length } };
  return ws;
}

// ---------- Guest reviews ----------
export type ReviewRow = { at: number; rating: number; areas: string; comment: string; name: string; phone: string; handledAt: number | null; note: string; menuWish: string; source: string; fake: boolean; details: Record<string, number> };

export function buildReviewsWorkbook(all: ReviewRow[], p: Period): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const rows = all.filter((r) => r.at * 1000 >= p.start && r.at * 1000 < p.end), real = rows.filter((r) => !r.fake);
  sheet(wb, "Reviews", "Guest Reviews", p, ["Date", "Rating", "Used", "Comments", "Add to the menu", "Name", "Phone", "Source", "Handled", "Note", "Fake"],
    rows.map((r) => [cellTime(r.at * 1000), r.rating, r.areas, r.comment, r.menuWish, r.name, r.phone, r.source, cellTime(r.handledAt ? r.handledAt * 1000 : null), r.note, r.fake ? "Yes" : ""]), { fmt: { 1: TIME, 9: TIME }, wide: [4] });
  const t = new Map<string, number[]>();
  for (const r of real) for (const [k, v] of Object.entries(r.details)) t.set(k, [...(t.get(k) ?? []), v]);
  const avg = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null);
  sheet(wb, "Averages", "Average ratings (fake reviews left out)", p, ["Area", "Item", "Average", "Guests", "Low (1 or 2)"],
    real.length ? [["All", "Overall rating", avg(real.map((r) => r.rating)), real.length, real.filter((r) => r.rating < 3).length],
      ...Array.from(t).sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => { const i = k.indexOf(": "); return [k.slice(0, i), k.slice(i + 2), avg(v), v.length, v.filter((x) => x < 3).length]; })] : [], { fmt: { 3: "0.0" } });
  return wb;
}

// ---------- Internet hotspot ----------
export const WIFI_KINDS: Record<string, string> = { guest: "Hotel guest", patron: "Patron", staff: "Staff", voucher: "Voucher" };
export type WifiReport = Awaited<ReturnType<typeof wifiReport>>;

export async function wifiReport(p: Period, kindAsked: unknown) {
  const kind = typeof kindAsked === "string" && kindAsked in WIFI_KINDS ? kindAsked : "";
  // Everyone whose device was let on in the period. Data is the device's total for that sign-in.
  const grants = await sql`SELECT g.*, v.phone AS voucher_phone, v.code FROM wifi_grants g LEFT JOIN wifi_vouchers v ON g.subject_key = 'V:' || v.id
    WHERE g.started_at >= ${p.start} AND g.started_at < ${p.end} AND (${kind} = '' OR g.kind = ${kind}) ORDER BY g.started_at DESC, g.id DESC` as any[];
  const vouchers = kind && kind !== "voucher" ? [] : await sql`SELECT * FROM wifi_vouchers WHERE created_at >= ${p.start} AND created_at < ${p.end} ORDER BY id DESC` as any[];
  const sessions = grants.map((g) => ({
    id: g.id as number, kind: WIFI_KINDS[g.kind] ?? g.kind, who: String(g.subject_label), key: String(g.subject_key),
    phone: g.voucher_phone ?? (g.kind === "patron" ? `0${String(g.subject_key).slice(2)}` : ""), mac: String(g.mac), ip: g.ip_address ?? "",
    startedAt: n(g.started_at), lastSeenAt: g.last_seen_at ? n(g.last_seen_at) : null, upMb: n(g.bytes_in) / 1048576, downMb: n(g.bytes_out) / 1048576, endedBy: g.ended_by ?? "",
  }));
  const users = new Map<string, { kind: string; who: string; phone: string; devices: Set<string>; signIns: number; mb: number; last: number }>();
  for (const s of sessions) {
    const u = users.get(s.key) ?? { kind: s.kind, who: s.who, phone: s.phone, devices: new Set<string>(), signIns: 0, mb: 0, last: 0 };
    u.devices.add(s.mac); u.signIns++; u.mb += s.upMb + s.downMb; u.last = Math.max(u.last, s.lastSeenAt ?? s.startedAt); users.set(s.key, u);
  }
  const people = Array.from(users.values()).map((u) => ({ ...u, devices: u.devices.size })).sort((a, b) => b.mb - a.mb);
  const byKind = Object.values(WIFI_KINDS).map((k) => { const x = people.filter((u) => u.kind === k); return { kind: k, users: x.length, devices: x.reduce((a, u) => a + u.devices, 0), signIns: x.reduce((a, u) => a + u.signIns, 0), mb: x.reduce((a, u) => a + u.mb, 0) }; }).filter((x) => x.users > 0);
  const sold = vouchers.map((v) => ({ code: v.code as string, name: v.customer_name ?? "", phone: v.phone as string, mb: n(v.data_mb), amount: n(v.amount), method: v.payment_method === "mpesa" ? "M-Pesa" : v.payment_method === "card" ? "Card" : "Cash",
    reference: v.payment_reference ?? "", soldBy: v.sold_by as string, soldAt: n(v.created_at), status: v.status === "active" ? "Sold" : "Cancelled" }));
  const good = sold.filter((v) => v.status === "Sold");
  return { users: people, byKind, sessions, vouchers: sold, totals: { users: people.length, signIns: sessions.length, mb: people.reduce((a, u) => a + u.mb, 0), vouchers: good.length, sales: good.reduce((a, v) => a + v.amount, 0) } };
}

export function buildWifiWorkbook(r: WifiReport, p: Period): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook(), MB = "#,##0.0", sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
  sheet(wb, "Summary", "Internet Users", p, ["Type", "Users", "Devices", "Sign-ins", "Data (MB)"], r.byKind.map((k) => [k.kind, k.users, k.devices, k.signIns, k.mb]),
    { fmt: { 5: MB }, total: ["Total", r.totals.users, sum(r.byKind.map((k) => k.devices)), r.totals.signIns, r.totals.mb] });
  sheet(wb, "Users", "Internet Users", p, ["Who", "Type", "Phone", "Devices", "Sign-ins", "Data (MB)", "Last seen"], r.users.map((u) => [u.who, u.kind, u.phone, u.devices, u.signIns, u.mb, cellTime(u.last)]),
    { fmt: { 6: MB, 7: TIME }, total: ["Total", "", "", sum(r.users.map((u) => u.devices)), r.totals.signIns, r.totals.mb, ""] });
  sheet(wb, "Sign-ins", "Internet Sign-ins", p, ["Signed in", "Who", "Type", "Phone", "Device", "Address", "Last seen", "Uploaded (MB)", "Downloaded (MB)", "Ended by"],
    r.sessions.map((s) => [cellTime(s.startedAt), s.who, s.kind, s.phone, s.mac, s.ip, cellTime(s.lastSeenAt), s.upMb, s.downMb, s.endedBy]), { fmt: { 1: TIME, 7: TIME, 8: MB, 9: MB } });
  sheet(wb, "Vouchers sold", "Internet Vouchers Sold", p, ["Sold", "Code", "Customer", "Phone", "Data (MB)", "Amount (KES)", "Paid by", "Reference", "Sold by", "Status"],
    r.vouchers.map((v) => [cellTime(v.soldAt), v.code, v.name, v.phone, v.mb, v.amount, v.method, v.reference, v.soldBy, v.status]),
    { fmt: { 1: TIME, 5: "#,##0", 6: "#,##0.00" }, total: ["Total, cancelled left out", "", "", "", sum(r.vouchers.filter((v) => v.status === "Sold").map((v) => v.mb)), r.totals.sales, "", "", "", ""] });
  return wb;
}
