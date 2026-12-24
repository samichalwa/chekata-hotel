// Health and safety inspections of every area: the checklist, issues to fix, and reports. The checklists are in shared/inspections.ts.
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { sql } from "./storage";
import { requireModule } from "./auth";
import { officeAlert } from "./director";
import { buildInspectionWorkbook, inspectionReport, periodOf, sendWorkbook } from "./area-reports";
import { INSPECTION_AREAS, INSPECTION_AREA_KEYS, checklistFor } from "@shared/inspections";

const who = (req: Request) => (req as any).user?.fullName ?? (req as any).user?.username ?? "staff";
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const newSchema = z.object({
  kind: z.enum(INSPECTION_AREA_KEYS, { error: "Choose the area" }), place: text(80),
  date: z.string({ error: "Choose the date" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date"), time: z.string({ error: "Enter the time" }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter the time"),
  inspectorId: z.number().int().positive().max(2 ** 31 - 1).nullish(), inspector: text(80), note: text(500),
  answers: z.record(z.string(), z.object({ result: z.enum(["ok", "fix", "na"]), note: text(300) })),
});

export function registerInspectionRoutes(app: Express) {
  const I = requireModule("inspections");
  const h = (fn: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try { await fn(req, res); } catch (e: any) {
      if (e instanceof z.ZodError) return res.status(400).json({ error: e.issues[0]?.message ?? "Check the details" });
      if (e?.status === 400) return res.status(400).json({ error: e.message });
      console.error("[inspections]", e); res.status(500).json({ error: "Something went wrong. Please try again." });
    }
  };
  const id = (req: Request) => { const n = Number(req.params.id); return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0; };

  app.get("/api/inspections/options", I, h(async (req, res) => {
    const rooms = (await sql`SELECT name FROM rooms ORDER BY name` as any[]).map((r) => r.name);
    const staff = await sql`SELECT id, name, role FROM staff WHERE status = 'active' ORDER BY name` as any[];
    res.json({ rooms, staff, me: staff.find((x) => x.id === (req as any).user?.staffId)?.id ?? null });
  }));

  app.post("/api/inspections/new", I, h(async (req, res) => {
    const v = newSchema.parse(req.body);
    const bad = (error: string) => res.status(400).json({ error });
    const at = Date.parse(`${v.date}T${v.time}:00+03:00`);
    if (Number.isNaN(at)) return bad("Choose the date");
    if (at > Date.now() + 60_000) return bad("The date and time can't be in the future.");
    let area: string = INSPECTION_AREAS[v.kind];
    if (v.kind === "room") {
      if (!v.place || !(await sql`SELECT 1 FROM rooms WHERE name = ${v.place}` as any[]).length) return bad("Choose the room");
      area = v.place;
    } else if (v.kind === "other") { if (!v.place) return bad("Enter the area"); area = v.place; }
    const [person] = v.inspectorId ? await sql`SELECT id, name, role FROM staff WHERE id = ${v.inspectorId} AND status = 'active'` as any[] : [];
    if (v.inspectorId && !person) return bad("This person is no longer on the staff list. Choose another.");
    const inspector = person?.name ?? v.inspector;
    if (!inspector) return bad("Choose who inspected the area");
    const rows: { section: string; item: string; result: string; note: string | null }[] = [];
    for (const s of checklistFor(v.kind)) for (const c of s.items) {
      const a = v.answers[c.id];
      if (!a) return bad(`Not answered yet: ${c.text}`);
      if (a.result === "fix" && !a.note) return bad(`Write what needs fixing: ${c.text}`);
      rows.push({ section: s.section, item: c.text, result: a.result, note: a.note });
    }
    if (rows.every((r) => r.result === "na")) return bad("At least one check must be answered OK or Fix.");
    const saved = await sql.begin(async (tx: any) => {
      const [row] = await tx`INSERT INTO inspections (area_kind, area, inspected_at, inspector_id, inspector, inspector_role, note, created_by, created_at)
        VALUES (${v.kind}, ${area}, ${at}, ${person?.id ?? null}, ${inspector}, ${person?.role ?? null}, ${v.note}, ${who(req)}, ${Date.now()}) RETURNING id`;
      await tx`INSERT INTO inspection_items ${tx(rows.map((r) => ({ inspection_id: row.id, ...r })))}`;
      return row;
    });
    const issues = rows.filter((r) => r.result === "fix");
    if (issues.length) void officeAlert("inspections", {
      category: "inspection", title: `${area}: ${issues.length} ${issues.length === 1 ? "issue" : "issues"} to fix`, body: issues.map((r) => r.note).join("; ").slice(0, 160),
      lines: [`Inspected by ${inspector}, ${v.date} ${v.time}`, ...issues.map((r) => `${r.item}: ${r.note}`)], linkPath: "/inspections/issues",
    }, { base: (process.env.PUBLIC_BASE_URL || "https://hms.thechekata.com").replace(/\/$/, ""), excludeUserId: (req as any).user?.id });
    res.status(201).json({ id: saved.id, issues: issues.length });
  }));

  app.get("/api/inspections/records", I, h(async (_req, res) => {
    res.json(await sql`SELECT i.id, i.area, i.inspected_at::float8 AS at, i.inspector, i.inspector_role AS role, i.created_by AS "recordedBy", i.note,
        count(*) FILTER (WHERE t.result = 'ok')::int AS ok, count(*) FILTER (WHERE t.result = 'fix')::int AS issues, count(*) FILTER (WHERE t.result = 'fix' AND t.fixed_at IS NULL)::int AS open
      FROM inspections i JOIN inspection_items t ON t.inspection_id = i.id WHERE i.removed_at IS NULL GROUP BY i.id ORDER BY i.inspected_at DESC, i.id DESC LIMIT 300`);
  }));
  app.get("/api/inspections/records/:id", I, h(async (req, res) => {
    const [i] = await sql`SELECT id FROM inspections WHERE id = ${id(req)} AND removed_at IS NULL` as any[];
    if (!i) return res.status(404).json({ error: "This inspection was removed." });
    res.json(await sql`SELECT id, section, item, result, note, fixed_at::float8 AS "fixedAt", fixed_by AS "fixedBy", fix_note AS "fixNote" FROM inspection_items WHERE inspection_id = ${i.id} ORDER BY id`);
  }));
  // Kept in the database with the name of the person who removed it; left out of lists and reports.
  app.post("/api/inspections/records/:id/remove", I, h(async (req, res) => {
    const done = await sql`UPDATE inspections SET removed_at = ${Date.now()}, removed_by = ${who(req)} WHERE id = ${id(req)} AND removed_at IS NULL RETURNING id` as any[];
    if (!done.length) return res.status(409).json({ error: "This inspection was already removed." });
    res.json({ ok: true });
  }));

  app.get("/api/inspections/issues", I, h(async (_req, res) => {
    res.json(await sql`SELECT t.id, t.item, t.note, i.area, i.inspected_at::float8 AS at, i.inspector, t.fixed_at::float8 AS "fixedAt", t.fixed_by AS "fixedBy", t.fix_note AS "fixNote"
      FROM inspection_items t JOIN inspections i ON i.id = t.inspection_id WHERE t.result = 'fix' AND i.removed_at IS NULL ORDER BY (t.fixed_at IS NULL) DESC, coalesce(t.fixed_at, i.inspected_at) DESC, t.id DESC LIMIT 300`);
  }));
  app.post("/api/inspections/issues/:id/fixed", I, h(async (req, res) => {
    const { note } = z.object({ note: text(300) }).parse(req.body);
    const done = await sql`UPDATE inspection_items SET fixed_at = ${Date.now()}, fixed_by = ${who(req)}, fix_note = ${note} WHERE id = ${id(req)} AND result = 'fix' AND fixed_at IS NULL RETURNING id` as any[];
    if (!done.length) return res.status(409).json({ error: "This issue was already marked fixed." });
    res.json({ ok: true });
  }));

  app.get("/api/inspections/report", I, h(async (req, res) => {
    const r = await inspectionReport(periodOf(req.query), req.query.kind);
    res.json({ areas: r.areas, totals: r.totals });
  }));
  app.get("/api/inspections/report/export", I, h(async (req, res) => {
    const period = periodOf(req.query);
    await sendWorkbook(res, buildInspectionWorkbook(await inspectionReport(period, req.query.kind), period), "Inspections", period);
  }));
}
