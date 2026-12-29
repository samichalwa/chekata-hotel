// Shift handover and the incident book. An incident is never edited: later facts are added as notes, so the first account stays as written.
import type { Express, Request } from "express";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { may } from "./access-store";
import { hotelToday, notifyHolders, notifyUserIds, officeAlert } from "./director";
import { idOf, isDate, nextNumber } from "./payables";
import { lookup, pageSettings, savePageSettings, wholeNumber } from "./page-settings";
import { addFiles, filesOf, readFiles } from "./record-files";
import { ShopError, n, str, who, wrap } from "./shop";
import type { Handover, HandoverHome, Incident, IncidentHome } from "@shared/daily";

const H = "/api/handovers", I = "/api/incidents", M = requireModule("dashboard"), me = (req: Request) => (req as any).user.id as number;
const START = { lateMinutes: 60 };
const holders = async (code: string) => (await storage.listUsers()).filter((u: any) => u.active && may(u, code)) as any[];
const asHandover = (h: any, late: number): Handover => ({ id: h.id, department: h.department, shift: h.shift, notes: h.notes, keys: h.keys, cash: h.cash === null ? null : n(h.cash), to: h.to_name, toId: h.to_user_id, by: h.by_name, byId: h.by_user_id, at: Number(h.created_at), takenBy: h.taken_by, takenAt: h.taken_at ? Number(h.taken_at) : null, takenNote: h.taken_note, late: !h.taken_at && Date.now() - Number(h.created_at) > late * 60_000 });
const asPoint = (p: any) => ({ id: p.id, department: p.department, what: p.what, by: p.created_by, at: Number(p.created_at), doneBy: p.done_by, doneAt: p.done_at ? Number(p.done_at) : null, doneNote: p.done_note });

/** Tells the next person and whoever runs the handovers when nobody has taken over in time. */
export async function lateHandovers(claim: (rule: string, ref: string, status: string, detail: string) => Promise<boolean>): Promise<number> {
  const { lateMinutes } = await pageSettings("handover", START); let told = 0;
  for (const h of await sql`SELECT * FROM handovers WHERE taken_at IS NULL AND withdrawn_at IS NULL AND created_at < ${Date.now() - lateMinutes * 60_000}` as any[]) if (await claim("handover", String(h.id), "alerted", h.department)) {
    told++; const ids = [...(h.to_user_id ? [h.to_user_id] : (await holders("LOG002")).filter((u) => u.id !== h.by_user_id).map((u) => u.id)), ...(await holders("LOG003")).map((u) => u.id)];
    await notifyUserIds(ids, { category: "handover", title: `${h.department} handover not taken over`, body: `${h.by_name} handed over more than ${lateMinutes} minutes ago.`, linkPath: "/handover" });
  }
  return told;
}

export function registerLogbookRoutes(app: Express) {
  app.get(H, M, wrap(async (_req, res) => {
    const { lateMinutes } = await pageSettings("handover", START), since = Date.now() - 60 * 86400e3;
    const [departments, shifts, rows, points, people] = await Promise.all([lookup("handover_department"), lookup("shift_code"),
      sql`SELECT * FROM handovers WHERE withdrawn_at IS NULL AND (taken_at IS NULL OR created_at > ${since}) ORDER BY taken_at IS NOT NULL, id DESC`, sql`SELECT * FROM handover_points WHERE done_at IS NULL OR done_at > ${since} ORDER BY done_at IS NOT NULL, id DESC`, holders("LOG002")]);
    const out: HandoverHome = { departments, shifts, lateMinutes, people: people.map((u) => ({ id: u.id, name: u.fullName || u.username })), handovers: (rows as any[]).map((h) => asHandover(h, lateMinutes)), points: (points as any[]).map(asPoint) };
    res.json(out);
  }));
  app.post(H, M, wrap(async (req, res) => {
    const b = req.body ?? {}, department = str(b.department, 60), notes = str(b.notes, 4000), points = (Array.isArray(b.points) ? b.points : []).map((x: unknown) => str(x, 300)).filter(Boolean).slice(0, 30);
    if (!(await lookup("handover_department")).includes(department)) throw new ShopError("Choose the department.");
    if (notes.length < 3) throw new ShopError("Write what happened on the shift.");
    const cash = b.cash === "" || b.cash === null || b.cash === undefined ? null : Number(b.cash); if (cash !== null && !(cash >= 0)) throw new ShopError("Enter the cash counted.");
    const to = b.toUserId ? (await holders("LOG002")).find((u) => u.id === Number(b.toUserId)) : null; if (b.toUserId && !to) throw new ShopError("Choose who is taking over.");
    if (to && to.id === me(req)) throw new ShopError("Choose someone else to take over.");
    const id = await sql.begin(async (tx) => {
      const [h] = await tx`INSERT INTO handovers (department, shift, notes, keys, cash, to_user_id, to_name, by_user_id, by_name, created_at) VALUES (${department}, ${str(b.shift, 60) || null}, ${notes}, ${str(b.keys, 500) || null}, ${cash}, ${to?.id ?? null}, ${to ? to.fullName || to.username : null}, ${me(req)}, ${who(req)}, ${Date.now()}) RETURNING id`;
      for (const p of points) await tx`INSERT INTO handover_points (handover_id, department, what, created_by, created_at) VALUES (${h.id}, ${department}, ${p}, ${who(req)}, ${Date.now()})`;
      return h.id as number;
    }).catch((e: any) => { throw e?.code === "23505" ? new ShopError(`The last ${department} handover hasn't been taken over yet. Take it over first.`, 409) : e; });
    const note = { category: "handover", title: `${department} handover from ${who(req)}`, body: `${points.length ? `${points.length} open ${points.length === 1 ? "point" : "points"}. ` : ""}Read it and take over.`, linkPath: "/handover" };
    if (to) await notifyUserIds([to.id], note); else await notifyHolders("LOG002", note, me(req));
    res.status(201).json({ id });
  }));
  app.post(`${H}/:id/take`, M, wrap(async (req, res) => {
    const [h] = await sql`SELECT * FROM handovers WHERE id = ${idOf(req)} AND withdrawn_at IS NULL` as any[];
    if (!h) throw new ShopError("Handover not found", 404);
    if (h.by_user_id === me(req)) throw new ShopError("You wrote this handover. The next person takes it over.", 409);
    const [ok] = await sql`UPDATE handovers SET taken_by = ${who(req)}, taken_at = ${Date.now()}, taken_note = ${str(req.body?.note, 500) || null} WHERE id = ${h.id} AND taken_at IS NULL RETURNING id` as any[];
    if (!ok) throw new ShopError("This shift was already taken over.", 409);
    await notifyUserIds([h.by_user_id], { category: "handover", title: `${who(req)} took over ${h.department}`, body: str(req.body?.note, 500) || null, linkPath: "/handover" });
    res.json({ ok: true });
  }));
  app.post(`${H}/:id/withdraw`, M, wrap(async (req, res) => {
    const [ok] = await sql`UPDATE handovers SET withdrawn_at = ${Date.now()} WHERE id = ${idOf(req)} AND by_user_id = ${me(req)} AND taken_at IS NULL AND withdrawn_at IS NULL RETURNING id` as any[];
    if (!ok) throw new ShopError("Only the person who wrote it can take it back, before it is taken over.", 409);
    await sql`DELETE FROM handover_points WHERE handover_id = ${ok.id} AND done_at IS NULL`;
    res.json({ ok: true });
  }));
  app.post(`${H}/points/:id/done`, M, wrap(async (req, res) => {
    const [ok] = await sql`UPDATE handover_points SET done_by = ${who(req)}, done_at = ${Date.now()}, done_note = ${str(req.body?.note, 300) || null} WHERE id = ${idOf(req)} AND done_at IS NULL RETURNING id` as any[];
    if (!ok) throw new ShopError("That point is already done.", 409);
    res.json({ ok: true });
  }));
  app.put(`${H}/settings`, M, wrap(async (req, res) => {
    const lateMinutes = wholeNumber(req.body?.lateMinutes, 5, 1440); if (lateMinutes === null) throw new ShopError("Enter the minutes, from 5 to 1440.");
    await savePageSettings("handover", { lateMinutes }); res.json({ ok: true });
  }));

  app.get(I, M, wrap(async (_req, res) => {
    const [kinds, rows, notes, files] = await Promise.all([lookup("incident_kind"), sql`SELECT * FROM incidents ORDER BY closed_at IS NOT NULL, id DESC LIMIT 1000`, sql`SELECT * FROM incident_notes ORDER BY id`, filesOf("incident")]);
    const out: IncidentHome = { kinds, incidents: (rows as any[]).map((i): Incident => ({ id: i.id, number: i.number, kind: i.kind, day: i.day, time: i.time, place: i.place, what: i.what, people: i.people, action: i.action, police: i.police_ref, by: i.created_by, at: Number(i.created_at), outcome: i.outcome, closedBy: i.closed_by, closedAt: i.closed_at ? Number(i.closed_at) : null,
      notes: (notes as any[]).filter((x) => x.incident_id === i.id).map((x) => ({ id: x.id, note: x.note, by: x.created_by, at: Number(x.created_at) })), files: files.get(i.id) ?? [] })) };
    res.json(out);
  }));
  app.post(I, M, wrap(async (req, res) => {
    const b = req.body ?? {}, kind = str(b.kind, 60), day = String(b.day ?? ""), time = String(b.time ?? ""), place = str(b.place, 120), what = str(b.what, 4000), action = str(b.action, 2000), files = readFiles(b.files);
    if (!(await lookup("incident_kind")).includes(kind)) throw new ShopError("Choose the kind of incident.");
    if (!isDate(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new ShopError("Enter the day and time it happened.");
    if (Date.parse(`${day}T${time}:00+03:00`) > Date.now() + 5 * 60_000) throw new ShopError("The time it happened can't be in the future.");
    if (place.length < 2) throw new ShopError("Enter where it happened.");
    if (what.length < 5) throw new ShopError("Write what happened.");
    if (action.length < 3) throw new ShopError("Write what was done about it.");
    const row = await sql.begin(async (tx) => { const number = await nextNumber(tx, "incident"); const [r] = await tx`INSERT INTO incidents (number, kind, day, time, place, what, people, action, police_ref, created_by, created_at) VALUES (${number}, ${kind}, ${day}, ${time}, ${place}, ${what}, ${str(b.people, 1000) || null}, ${action}, ${str(b.police, 60) || null}, ${who(req)}, ${Date.now()}) RETURNING id, number`; return r; });
    await addFiles("incident", row.id, files, who(req));
    // The alert names only the kind and the place; the account itself stays in the book.
    const note = { category: "incident", title: `Incident ${row.number}: ${kind}`, body: `${place}, ${day} ${time}. Recorded by ${who(req)}.`, linkPath: "/incidents" };
    await notifyHolders("LOG004", note, me(req)); void officeAlert("dashboard", note, { only: { ids: [], emails: [] } });
    res.status(201).json(row);
  }));
  const open = async (req: Request) => { const [i] = await sql`SELECT * FROM incidents WHERE id = ${idOf(req)}` as any[]; if (!i) throw new ShopError("Incident not found", 404); return i; };
  const addNote = (id: number, note: string, by: string) => sql`INSERT INTO incident_notes (incident_id, note, created_by, created_at) VALUES (${id}, ${note}, ${by}, ${Date.now()})`;
  app.post(`${I}/:id/notes`, M, wrap(async (req, res) => {
    const i = await open(req), note = str(req.body?.note, 2000), files = readFiles(req.body?.files), police = str(req.body?.police, 60);
    if (i.closed_at) throw new ShopError("This incident is closed. Open it again to add to it.", 409);
    if (note.length < 3) throw new ShopError("Write the note.");
    await addNote(i.id, note, who(req)); await addFiles("incident", i.id, files, who(req));
    if (police && police !== i.police_ref) await sql`UPDATE incidents SET police_ref = ${police} WHERE id = ${i.id}`;
    await notifyHolders("LOG006", { category: "incident", title: `New note on ${i.number}`, body: `Added by ${who(req)}.`, linkPath: "/incidents" }, me(req));
    res.status(201).json({ ok: true });
  }));
  app.post(`${I}/:id/close`, M, wrap(async (req, res) => {
    const i = await open(req), outcome = str(req.body?.outcome, 2000);
    if (outcome.length < 3) throw new ShopError(i.closed_at ? "Write why it is opened again." : "Write the outcome.");
    if (i.closed_at) { await sql`UPDATE incidents SET outcome = NULL, closed_by = NULL, closed_at = NULL WHERE id = ${i.id}`; await addNote(i.id, `Opened again: ${outcome}. Earlier outcome: ${i.outcome}`, who(req)); }
    else { const [ok] = await sql`UPDATE incidents SET outcome = ${outcome}, closed_by = ${who(req)}, closed_at = ${Date.now()} WHERE id = ${i.id} AND closed_at IS NULL RETURNING id` as any[]; if (!ok) throw new ShopError("Already closed.", 409); }
    res.json({ ok: true });
  }));
}
