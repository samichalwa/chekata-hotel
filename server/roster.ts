// Duty roster: who works which shift. Changes stay a draft until the week is published; only published shifts reach the staff.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { hotelToday, notifyUserIds } from "./director";
import { isDate } from "./payables";
import { ShopError, str, who, wrap } from "./shop";
import { sendSms } from "./sms";
import { firstName } from "@shared/names";
import type { MyShifts, Roster, ShiftKind } from "@shared/daily";

const P = "/api/roster", M = requireModule("staff");
const plus = (day: string, d: number) => new Date(Date.parse(`${day}T12:00:00Z`) + d * 86400e3).toISOString().slice(0, 10);
const mondayOf = (day: string) => plus(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const weekOf = (v: unknown) => { const d = String(v ?? ""); if (!isDate(d)) throw new ShopError("Choose the week."); return mondayOf(d); };
const nice = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const isTime = (v: unknown) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v));
const hours = (k?: ShiftKind) => (k?.starts && k.ends ? `${k.starts} to ${k.ends}` : null);

const kinds = async (): Promise<ShiftKind[]> => (await sql`SELECT i.code, i.label, t.starts, t.ends, COALESCE(t.works, 1) AS works FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id LEFT JOIN shift_times t ON t.code = i.code WHERE l.list_key = 'shift_code' AND i.active = 1 ORDER BY i.sort_order, i.id` as any[]).map((k) => ({ ...k, works: !!k.works }));
const leaveIn = async (from: string, to: string) => (await sql`SELECT staff_id, start_date, end_date FROM leave_requests WHERE status = 'approved' AND start_date <= ${to} AND end_date >= ${from}` as any[]).map((l) => ({ staffId: l.staff_id as number, from: l.start_date as string, to: l.end_date as string }));
const onLeave = (leave: { staffId: number; from: string; to: string }[], staffId: number, day: string) => leave.some((l) => l.staffId === staffId && l.from <= day && l.to >= day);

async function load(week: string): Promise<Roster> {
  const to = plus(week, 6);
  const [staff, cells, leave, attended, k, [pub]] = await Promise.all([
    sql`SELECT id, name, COALESCE(NULLIF(department, ''), 'Other') AS department FROM staff WHERE status = 'active' OR id IN (SELECT staff_id FROM roster_shifts WHERE day BETWEEN ${week} AND ${to}) ORDER BY 3, 2`,
    sql`SELECT staff_id AS "staffId", day, code, published_code AS published FROM roster_shifts WHERE day BETWEEN ${week} AND ${to}`,
    leaveIn(week, to),
    sql`SELECT a.staff_id AS "staffId", a.date AS day, a.status, COALESCE(i.label, a.status) AS label, (a.time_in IS NOT NULL OR a.hours_worked > 0 OR a.status = 'present') AS came FROM attendance_records a LEFT JOIN definition_lists l ON l.list_key = 'attendance_status' LEFT JOIN definition_list_items i ON i.list_id = l.id AND i.code = a.status WHERE a.date BETWEEN ${week} AND ${to}`,
    kinds(), sql`SELECT published_by, published_at FROM roster_weeks WHERE week = ${week}`,
  ]) as any[];
  return { week, staff, cells, leave, attended, kinds: k, published: pub ? { by: pub.published_by, at: Number(pub.published_at) } : null, changes: cells.filter((c: any) => c.code !== c.published).length };
}
const put = (tx: any, staffId: number, day: string, code: string | null, by: string) => tx`INSERT INTO roster_shifts (staff_id, day, code, changed_by, changed_at) VALUES (${staffId}, ${day}, ${code}, ${by}, ${Date.now()}) ON CONFLICT (staff_id, day) DO UPDATE SET code = EXCLUDED.code, changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at`;

export function registerRosterRoutes(app: Express) {
  app.get(P, M, wrap(async (req, res) => res.json(await load(weekOf(req.query.week ?? hotelToday())))));

  // Anyone signed in sees their own published shifts for four weeks.
  app.get(`${P}/mine`, wrap(async (req, res) => {
    const id = Number((req as any).user?.staffId) || 0, [s] = await sql`SELECT name FROM staff WHERE id = ${id}` as any[];
    const out: MyShifts = { linked: !!s, name: s?.name ?? null, days: [] };
    if (s) {
      const from = hotelToday(), to = plus(from, 27), k = await kinds(), leave = await leaveIn(from, to);
      const mine = new Map((await sql`SELECT day, published_code FROM roster_shifts WHERE staff_id = ${id} AND day BETWEEN ${from} AND ${to} AND published_code IS NOT NULL` as any[]).map((r) => [r.day, r.published_code]));
      for (let day = from; day <= to; day = plus(day, 1)) {
        const code = mine.get(day) ?? null, x = k.find((y) => y.code === code), away = onLeave(leave, id, day);
        if (code || away) out.days.push({ day, code, label: away ? "Leave" : x?.label ?? code!, hours: away ? null : hours(x), leave: away });
      }
    }
    res.json(out);
  }));

  app.put(`${P}/shifts`, M, wrap(async (req, res) => {
    const list = Array.isArray(req.body?.cells) ? req.body.cells.slice(0, 500) : [], k = await kinds(), today = hotelToday();
    if (!list.length) throw new ShopError("Choose a shift.");
    const days = list.map((c: any) => String(c?.day)); if (!days.every(isDate)) throw new ShopError("Choose the day.");
    const leave = await leaveIn(days.reduce((a: string, b: string) => (a < b ? a : b)), days.reduce((a: string, b: string) => (a > b ? a : b)));
    const staff = new Map((await sql`SELECT id, name FROM staff WHERE status = 'active'` as any[]).map((s) => [s.id, s.name]));
    await sql.begin(async (tx) => {
      for (const c of list) {
        const staffId = Number(c.staffId), code = c.code ? String(c.code) : null, kind = k.find((x) => x.code === code);
        if (!staff.has(staffId)) throw new ShopError("That staff member is no longer active.");
        if (c.day < today) throw new ShopError(`${nice(c.day)} has passed, so its shifts can't be changed.`, 409);
        if (code && !kind) throw new ShopError("That shift is no longer in the list.");
        if (kind?.works && onLeave(leave, staffId, c.day)) throw new ShopError(`${staff.get(staffId)} is on approved leave on ${nice(c.day)}.`, 409);
        await put(tx, staffId, c.day, code, who(req));
      }
    });
    res.json({ ok: true });
  }));

  // Fills only the empty days, so work already done on this week stays.
  app.post(`${P}/copy`, M, wrap(async (req, res) => {
    const week = weekOf(req.body?.week), last = await load(plus(week, -7)), now = await load(week), today = hotelToday(); let done = 0;
    const active = new Set((await sql`SELECT id FROM staff WHERE status = 'active'` as any[]).map((s) => s.id));
    if (!last.cells.some((c) => c.code)) throw new ShopError("The week before has no shifts to copy.", 409);
    await sql.begin(async (tx) => {
      for (const c of last.cells) {
        const day = plus(c.day, 7), kind = now.kinds.find((x) => x.code === c.code);
        if (!kind || day < today || !active.has(c.staffId) || now.cells.some((x) => x.staffId === c.staffId && x.day === day && x.code) || (kind.works && onLeave(now.leave, c.staffId, day))) continue;
        await put(tx, c.staffId, day, c.code, who(req)); done++;
      }
    });
    if (!done) throw new ShopError("Nothing to copy: the days are already filled, passed or on leave.", 409);
    res.json({ copied: done });
  }));

  app.post(`${P}/publish`, M, wrap(async (req, res) => {
    const week = weekOf(req.body?.week), to = plus(week, 6), today = hotelToday(), k = await kinds(), leave = await leaveIn(week, to);
    const changed = await sql.begin(async (tx) => {
      const rows = await tx`SELECT r.*, s.name, s.phone FROM roster_shifts r JOIN staff s ON s.id = r.staff_id WHERE r.day BETWEEN ${week} AND ${to} ORDER BY r.day FOR UPDATE OF r` as any[];
      const diff = rows.filter((r) => r.code !== r.published_code);
      if (!diff.length) throw new ShopError("There are no changes to publish.", 409);
      const clash = diff.find((r) => k.find((x) => x.code === r.code)?.works && onLeave(leave, r.staff_id, r.day));
      if (clash) throw new ShopError(`${clash.name} is now on approved leave on ${nice(clash.day)}. Clear that shift first.`, 409);
      await tx`UPDATE roster_shifts SET published_code = code WHERE day BETWEEN ${week} AND ${to}`;
      await tx`INSERT INTO roster_weeks (week, published_by, published_at) VALUES (${week}, ${who(req)}, ${Date.now()}) ON CONFLICT (week) DO UPDATE SET published_by = EXCLUDED.published_by, published_at = EXCLUDED.published_at`;
      const ids = Array.from(new Set(diff.map((r) => r.staff_id as number)));
      return ids.map((id) => ({ id, name: rows.find((r) => r.staff_id === id).name as string, phone: rows.find((r) => r.staff_id === id).phone as string | null, days: rows.filter((r) => r.staff_id === id && r.code && r.day >= today) }));
    });
    const users = (await storage.listUsers()).filter((u: any) => u.active && u.staffId) as any[], s = await storage.getSettings(); let texts = 0; const failed: string[] = [];
    for (const c of changed) {
      const list = c.days.map((d: any) => { const x = k.find((y) => y.code === d.code), h = hours(x); return `${nice(d.day)} ${x?.label ?? d.code}${h ? ` ${h}` : ""}`; }).join(", ") || "no shifts";
      await notifyUserIds(users.filter((u) => u.staffId === c.id).map((u) => u.id), { category: "roster", title: `Your shifts, week of ${nice(week)}`, body: list, linkPath: "/my-shifts" });
      if (req.body?.sms === true) { const r = c.phone ? await sendSms({ source: "Duty roster", settings: s, to: c.phone, message: `Hi ${firstName(c.name)}, your shifts: ${list}. - ${s.hotelName}` }) : { ok: false }; if (r.ok) texts++; else failed.push(c.name); }
    }
    res.json({ people: changed.length, texts, failed });
  }));

  app.put(`${P}/times`, M, wrap(async (req, res) => {
    const k = await kinds(), list = Array.isArray(req.body?.kinds) ? req.body.kinds : [];
    for (const x of list) {
      const kind = k.find((y) => y.code === x?.code); if (!kind) throw new ShopError("That shift is no longer in the list.");
      if (x.works && (!isTime(x.starts) || !isTime(x.ends) || x.starts === x.ends)) throw new ShopError(`Enter the start and end time of ${kind.label}.`);
    }
    for (const x of list) await sql`INSERT INTO shift_times (code, starts, ends, works) VALUES (${x.code}, ${x.works ? x.starts : null}, ${x.works ? x.ends : null}, ${x.works ? 1 : 0}) ON CONFLICT (code) DO UPDATE SET starts = EXCLUDED.starts, ends = EXCLUDED.ends, works = EXCLUDED.works`;
    res.json({ ok: true });
  }));
}
