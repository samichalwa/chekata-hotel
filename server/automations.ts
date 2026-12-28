// Automations: guest stay messages, housekeeping, stock reordering, planned maintenance, expiry reminders.
// Every rule is off until switched on in the Automations screen. Anything sent or created first claims a row in
// automation_log (unique rule + ref) or moves its own due date, so restarts and overlapping runs never repeat it.
import type { Express, Request } from "express";
import { randomBytes } from "crypto";
import { z } from "zod";
import { sql, storage } from "./storage";
import { requireModule, requireAnyModule } from "./auth";
import { runWithEnvironment, getCurrentEnvironment } from "./db-context";
import { hotelToday, kesText, notifyModuleUsers, officeAlert } from "./director";
import { notifyApproversOfSubmission } from "./approvals";
import { normalizeKenyanPhone, sendSms } from "./sms";
import { guestReviewLink } from "./reviews";
import { remindBills } from "./bills";
import { remindDeliveries } from "./orders";
import { remindLoans } from "./loans";
import { firstName, tidyGreeting } from "@shared/names";
import { MAINTENANCE_CATEGORIES, type AccommodationBooking } from "@shared/schema";
import {
  automationSettingsSchema, fillMessage, nextPlanDate, EXPIRY_KINDS, GUEST_SMS_FROM, GUEST_SMS_TO, PLAN_UNITS,
  type AutomationSettings,
} from "@shared/automations";

const HOUR = 3600_000;
const BASE = () => (process.env.PUBLIC_BASE_URL || "https://hms.thechekata.com").replace(/\/$/, "");
const nowHHMM = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);
const niceDate = (d: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${d}T00:00:00Z`)).replace(",", "");
const fullDate = (d: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${d}T00:00:00Z`));
const who = (req: Request) => (req as any).user?.fullName ?? (req as any).user?.username ?? "staff";
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s;

export async function getAutomationSettings(): Promise<AutomationSettings> {
  const [row] = await sql`SELECT data FROM automation_settings WHERE id = 1` as any[];
  return automationSettingsSchema.parse(row ? JSON.parse(row.data) : {});
}

/** True only for the first caller with this rule + ref. */
async function claim(rule: string, ref: string, status = "done", detail: string | null = null): Promise<boolean> {
  const rows = await sql`INSERT INTO automation_log (rule, ref, status, detail, created_at) VALUES (${rule}, ${ref}, ${status}, ${detail}, ${Date.now()})
    ON CONFLICT (rule, ref) DO NOTHING RETURNING id` as any[];
  return rows.length > 0;
}
const finish = (rule: string, ref: string, status: string, detail: string) =>
  sql`UPDATE automation_log SET status = ${status}, detail = ${detail} WHERE rule = ${rule} AND ref = ${ref}`;

// ---------- guest stay messages ----------
type GuestRule = "arrival" | "checkout" | "thanks";
type GuestMessage = { rule: GuestRule; ref: string; phone: string; name: string; message: string };

/** One message per phone number per day: several rooms on one number are added together. */
async function guestMessages(rule: GuestRule, a: AutomationSettings, today: string): Promise<GuestMessage[]> {
  let rows: any[];
  if (rule === "arrival") {
    rows = await sql`SELECT * FROM accommodation_bookings WHERE check_in = ${addDays(today, 1)} AND status IN ('confirmed','pending_payment') ORDER BY id`;
  } else if (rule === "checkout") {
    rows = await sql`SELECT * FROM accommodation_bookings WHERE check_out = ${today} AND status = 'checked_in' ORDER BY id`;
  } else {
    // Timed from the actual check-out; anything older than a day and a half is left alone.
    rows = await sql`SELECT b.*, l.created_at AS left_at FROM automation_log l JOIN accommodation_bookings b ON b.id = l.ref::int
      WHERE l.rule = 'checked_out' AND b.status = 'checked_out' AND l.created_at BETWEEN ${Date.now() - 36 * HOUR} AND ${Date.now() - a.thanksHours * HOUR} ORDER BY b.id`;
  }
  const groups = new Map<string, any[]>();
  for (const b of rows) {
    const phone = b.guest_phone ? normalizeKenyanPhone(String(b.guest_phone)) : null;
    if (!phone || phone.replace(/\D/g, "").length < 9) continue;
    groups.set(phone, [...(groups.get(phone) ?? []), b]);
  }
  const s = await storage.getSettings() as any;
  const out: GuestMessage[] = [];
  for (const [phone, list] of Array.from(groups.entries())) {
    const due = list.reduce((t: number, b: any) => t + Math.max(0, b.total_amount - b.amount_paid - (b.credited_amount ?? 0)), 0);
    // A pasted M-Pesa payment still being verified: don't ask the guest for money they may have sent.
    const refs = list.map((b: any) => b.booking_ref).filter(Boolean);
    const checking = refs.length > 0 && (await sql`SELECT 1 FROM online_payments WHERE target_ref IN ${sql(refs)} AND status = 'pending' LIMIT 1` as any[]).length > 0;
    const day = rule === "arrival" ? addDays(today, 1) : rule === "checkout" ? today : hotelToday(new Date(Number(list[0].left_at)));
    const tpl = rule === "arrival" ? a.arrivalText : rule === "checkout" ? a.checkoutText : a.thanksText;
    const message = tidyGreeting(fillMessage(tpl, {
      name: firstName(list[0].guest_name), date: niceDate(day),
      time: rule === "arrival" ? s.publicRoomCheckInTime : s.publicRoomCheckOutTime,
      balance: due > 0.5 && !checking ? `Balance due: ${kesText(due)}.` : "",
      link: rule === "thanks" ? guestReviewLink(a.reviewLink, list[0].id) : a.reviewLink,
    }));
    out.push({ rule, ref: `${phone}:${day}`, phone, name: list[0].guest_name, message });
  }
  return out;
}

const SMS_SOURCE: Record<GuestRule, string> = { arrival: "Arrival reminder", checkout: "Check-out reminder", thanks: "Thank-you message" };

async function runGuestMessages(a: AutomationSettings, today: string, hhmm: string): Promise<number> {
  if (hhmm < GUEST_SMS_FROM || hhmm >= GUEST_SMS_TO) return 0;
  const settings = await storage.getSettings();
  if (!settings.smsEnabled && getCurrentEnvironment() !== "test") return 0; // nothing is claimed, so it resumes when SMS is back on
  const due: GuestRule[] = [];
  if (a.arrivalOn && hhmm >= a.arrivalTime) due.push("arrival");
  // A check-out reminder is no use once the check-out time has passed.
  if (a.checkoutOn && hhmm >= a.checkoutTime && hhmm < settings.publicRoomCheckOutTime) due.push("checkout");
  if (a.thanksOn && a.reviewLink) due.push("thanks");
  let sent = 0;
  for (const rule of due) {
    for (const m of await guestMessages(rule, a, today)) {
      if (!(await claim(rule, m.ref, "sending", `${m.name} · ${m.phone}`))) continue;
      const r = await sendSms({ settings, to: m.phone, message: m.message, source: SMS_SOURCE[rule] });
      await finish(rule, m.ref, r.ok ? "sent" : "failed", `${m.name} · ${m.phone}${r.ok ? "" : ` · ${r.error}`}`);
      if (r.ok) sent++;
    }
  }
  return sent;
}

// ---------- housekeeping ----------
const clock = (what: string) => z.string({ error: `Enter the ${what} time. If you don't see that box, refresh the page.` }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, `Enter the ${what} time`);
const cleaningSchema = z.object({
  cleanerId: z.number().int().positive().max(2 ** 31 - 1).nullish(), name: z.string().trim().max(80).nullish().transform((x) => x || null),
  date: z.string({ error: "Refresh the page, then tap Ready again." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date").refine((d) => !Number.isNaN(Date.parse(d)), "Choose the date"),
  started: clock("start"), finished: clock("finish"), note: z.string().trim().max(300).nullish().transform((x) => x || null),
});
/** Why a room can't take a guest today, or null when it can. */
export async function roomNotReady(roomId: number): Promise<string | null> {
  const room = await storage.getRoom(roomId);
  return room?.status === "to_clean" ? `${room.name} is waiting to be cleaned. Tap Ready in Housekeeping first.` : null;
}

/** Runs on every check-out. Returns the room's new status when housekeeping is on, otherwise null. Never fails the check-out. */
export async function afterCheckOut(b: AccommodationBooking): Promise<string | null> {
  try {
    const a = await getAutomationSettings();
    if (a.thanksOn) {
      await sql`INSERT INTO automation_log (rule, ref, status, detail, created_at) VALUES ('checked_out', ${String(b.id)}, 'done', NULL, ${Date.now()})
        ON CONFLICT (rule, ref) DO UPDATE SET created_at = EXCLUDED.created_at`;
    }
    if (!a.housekeepingOn) return null;
    const room = await storage.getRoom(b.roomId);
    if (!room) return null;
    if (room.status === "maintenance") return room.status;
    await markToClean(room.id, b.id);
    void alertHousekeeping(a, room.id, room.name);
    return "to_clean";
  } catch (e: any) { console.error("[automations] after check-out:", e?.message ?? e); return null; }
}

async function markToClean(roomId: number, bookingId: number | null) {
  await sql`UPDATE rooms SET status = 'to_clean' WHERE id = ${roomId}`;
  await sql`INSERT INTO room_cleanings (room_id, booking_id, marked_at) SELECT ${roomId}, ${bookingId}, ${Date.now()}
    WHERE NOT EXISTS (SELECT 1 FROM room_cleanings WHERE room_id = ${roomId} AND ready_at IS NULL)`;
}

async function alertHousekeeping(a: AutomationSettings, roomId: number, name: string) {
  try {
    const arriving = (await sql`SELECT 1 FROM accommodation_bookings WHERE room_id = ${roomId} AND check_in = ${hotelToday()} AND status IN ('confirmed','pending_payment') LIMIT 1` as any[]).length > 0;
    const title = `${name} is ready to be cleaned`;
    const body = arriving ? "A guest arrives in this room today." : "The guest has checked out.";
    await notifyModuleUsers("housekeeping", { category: "housekeeping", title, body, linkPath: "/housekeeping" });
    const settings = await storage.getSettings();
    for (const to of a.housekeepingPhones.split(/[,;\s]+/).filter(Boolean)) {
      await sendSms({ settings, to, message: `${title}. ${body}`, source: "Housekeeping" });
    }
  } catch (e: any) { console.error("[automations] housekeeping alert:", e?.message ?? e); }
}

// ---------- stock reordering ----------
const OPEN_PR = ["draft", "pending_review", "pending_approval"];
const OPEN_PO = ["draft", "pending_review", "pending_approval", "approved", "partially_received"];

/** Low items not already on an open request or order, and not turned down in the last 7 days. */
async function itemsToReorder(factor: number) {
  const since = Date.now() - 7 * 24 * HOUR;
  const rows = await sql`
    WITH stock AS (SELECT item_id, SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END) AS qty FROM stock_ledger GROUP BY item_id)
    SELECT i.id, i.name, i.unit_of_measure, i.reorder_level, i.max_level, i.last_unit_cost, COALESCE(s.qty, 0) AS on_hand,
      (SELECT o.supplier_id FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id WHERE l.item_id = i.id AND o.status NOT IN ('rejected','cancelled') ORDER BY o.id DESC LIMIT 1) AS supplier_id
    FROM inventory_items i LEFT JOIN stock s ON s.item_id = i.id
    WHERE i.active = 1 AND i.reorder_level > 0 AND COALESCE(s.qty, 0) <= i.reorder_level
      AND NOT EXISTS (SELECT 1 FROM purchase_requisition_lines l JOIN purchase_requisitions r ON r.id = l.requisition_id
        WHERE l.item_id = i.id AND (r.status IN ${sql(OPEN_PR)} OR (r.status IN ('rejected','cancelled') AND r.created_at > ${since})))
      AND NOT EXISTS (SELECT 1 FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id WHERE l.item_id = i.id AND o.status IN ${sql(OPEN_PO)})
    ORDER BY i.name` as any[];
  return rows.map((r) => {
    // Top up to the item's maximum when it has one.
    const want = (r.max_level ?? r.reorder_level * factor) - Math.max(0, Number(r.on_hand));
    return { ...r, quantity: Math.max(1, Math.ceil(want - 1e-6)) };
  });
}

async function runReorder(a: AutomationSettings, today: string): Promise<number> {
  if (!(await claim("reorder_check", today))) return 0; // one check a day
  const items = await itemsToReorder(a.reorderFactor);
  if (!items.length) return 0;
  const suppliers = new Map((await storage.listSuppliers()).map((s: any) => [s.id, s.name]));
  // Each request becomes one order to one supplier, so split by who last supplied the item.
  const groups = new Map<number | null, any[]>();
  for (const i of items) { const k = suppliers.has(i.supplier_id) ? i.supplier_id : null; groups.set(k, [...(groups.get(k) ?? []), i]); }
  const settings = await storage.getSettings();
  let made = 0;
  for (const [supplierId, list] of Array.from(groups.entries())) {
    const purpose = `Low stock reorder${supplierId ? ` (last supplier: ${suppliers.get(supplierId)})` : ""}`;
    const pr = await storage.createPurchaseRequisition(
      { requestedBy: "Automatic reorder", department: null, purpose, type: "stock", createdAt: Date.now() } as any,
      list.map((i) => ({
        itemId: i.id, description: i.name, quantity: i.quantity, unitOfMeasure: i.unit_of_measure, estimatedUnitCost: i.last_unit_cost ?? 0,
        notes: `${Number(i.on_hand)} left, reorder level ${i.reorder_level}`,
      })) as any,
    );
    made++;
    let submitted = false, problem = "";
    if (a.reorderSubmit) {
      try { await storage.submitPurchaseRequisition(pr.id); submitted = true; } catch (e: any) { problem = e?.message ?? "could not be submitted"; }
    }
    await claim("reorder", pr.prNumber, submitted ? "for approval" : "draft", `${pr.prNumber} · ${list.map((i) => i.name).join(", ")}${problem ? ` · ${problem}` : ""}`);
    if (submitted) {
      await notifyApproversOfSubmission({ storage, settings, origin: BASE() }, { doc: (await storage.getPurchaseRequisition(pr.id)) ?? pr, docType: "Purchase Requisition", docNumber: pr.prNumber, requestedBy: "Automatic reorder", purpose, linkPath: "/approvals" });
    } else {
      await officeAlert("purchasing", {
        category: "stock", title: `${pr.prNumber}: low stock request to check and submit`, body: `${plural(list.length, "item")}: ${list.map((i) => i.name).join(", ")}`,
        lines: list.map((i) => `${i.name}: ${i.quantity} ${i.unit_of_measure} (${Number(i.on_hand)} left)`), linkPath: "/purchasing",
      }, { base: BASE() });
    }
  }
  return made;
}

// ---------- planned maintenance ----------
async function openPlanJob(p: any, today: string): Promise<{ issueId: number | null; stillOpen: number | null } | null> {
  const next = nextPlanDate(p.first_due, p.every, p.unit, p.next_due > today ? p.next_due : today);
  return await sql.begin(async (tx: any) => {
    // Moving the due date is the claim: a second run finds no row to update.
    const moved = await tx`UPDATE maintenance_plans SET next_due = ${next} WHERE id = ${p.id} AND next_due = ${p.next_due} AND active = 1 RETURNING id`;
    if (!moved.length) return null;
    const [prev] = p.last_issue_id ? await tx`SELECT id FROM maintenance_issues WHERE id = ${p.last_issue_id} AND status IN ('open','in_progress')` : [];
    if (prev) return { issueId: null, stillOpen: prev.id };
    const [issue] = await tx`INSERT INTO maintenance_issues (category, title, location, description, reported_by, asset_id, priority, status, assigned_to, created_at, public_token)
      VALUES (${p.category}, ${p.title}, ${p.location}, ${[`Planned maintenance, due ${fullDate(p.next_due)}.`, p.instructions].filter(Boolean).join("\n")}, 'Planned maintenance',
        ${p.asset_id}, ${p.priority}, 'open', ${p.assigned_to}, ${Date.now()}, ${randomBytes(16).toString("hex")}) RETURNING id`;
    await tx`UPDATE maintenance_plans SET last_issue_id = ${issue.id}, last_opened_at = ${Date.now()} WHERE id = ${p.id}`;
    return { issueId: issue.id, stillOpen: null };
  }) as any;
}

async function runMaintenance(today: string): Promise<number> {
  const plans = await sql`SELECT * FROM maintenance_plans WHERE active = 1 ORDER BY next_due, id` as any[];
  let opened = 0;
  for (const p of plans) {
    if (addDays(p.next_due, -p.lead_days) > today) continue;
    const r = await openPlanJob(p, today);
    if (!r) continue;
    const ref = `${p.id}:${p.next_due}`;
    if (r.issueId) {
      opened++;
      await claim("maintenance", ref, "opened", `${p.title} · job #${r.issueId}`);
      await officeAlert("maintenance", { category: "maintenance", title: `${p.title}: job card opened`, body: `Due ${fullDate(p.next_due)}${p.assigned_to ? ` · ${p.assigned_to}` : ""}`, linkPath: "/maintenance" }, { base: BASE() });
    } else {
      await claim("maintenance", ref, "still open", `${p.title} · job #${r.stillOpen}`);
      await officeAlert("maintenance", { category: "maintenance", title: `${p.title} is due again but the last job is still open`, body: `Job #${r.stillOpen} has not been finished, so no new card was opened.`, linkPath: "/maintenance" }, { base: BASE() });
    }
  }
  return opened;
}

// ---------- expiry reminders ----------
type ExpiryRow = { source: "item" | "lease"; id: number; name: string; kind: string; reference: string | null; expiresOn: string; notes: string | null; daysLeft: number };

async function expiryRows(today: string): Promise<ExpiryRow[]> {
  const items = await sql`SELECT * FROM expiry_items` as any[];
  const leases = await sql`SELECT l.id, l.lease_end, s.shop_number AS shop, t.name AS tenant FROM tenancy_leases l
    LEFT JOIN shops s ON s.id = l.shop_id LEFT JOIN tenants t ON t.id = l.tenant_id WHERE l.status = 'active' AND l.lease_end IS NOT NULL AND l.lease_end <> ''` as any[];
  return [
    ...items.map((i) => ({ source: "item" as const, id: i.id, name: i.name, kind: i.kind, reference: i.reference, expiresOn: i.expires_on, notes: i.notes })),
    ...leases.filter((l) => isDate(String(l.lease_end).slice(0, 10))).map((l) => ({ source: "lease" as const, id: l.id, name: `Shop ${l.shop ?? ""} – ${l.tenant ?? "tenant"}`, kind: "lease", reference: null, expiresOn: String(l.lease_end).slice(0, 10), notes: null })),
  ].map((r) => ({ ...r, daysLeft: daysBetween(today, r.expiresOn) })).sort((x, y) => x.expiresOn.localeCompare(y.expiresOn));
}

const expiryText = (r: ExpiryRow) => `${r.name}${r.kind === "lease" ? " (lease)" : ""}: ${r.daysLeft < 0 ? `expired ${fullDate(r.expiresOn)}` : r.daysLeft === 0 ? "expires today" : `expires ${fullDate(r.expiresOn)}, ${plural(r.daysLeft, "day")} left`}`;

async function runExpiry(a: AutomationSettings, today: string): Promise<number> {
  const marks = Array.from(new Set([0, ...a.expiryDays.split(",").map((x) => Number(x.trim()))])).sort((x, y) => x - y);
  const due: ExpiryRow[] = [];
  for (const r of await expiryRows(today)) {
    // The tightest mark reached: each mark alerts once, and a missed day is caught up on the next run.
    const mark = r.daysLeft < 0 ? "expired" : marks.find((m) => r.daysLeft <= m);
    if (mark === undefined) continue;
    if (await claim("expiry", `${r.source}:${r.id}:${r.expiresOn}:${mark}`, "alerted", expiryText(r))) due.push(r);
  }
  if (!due.length) return 0;
  await officeAlert("expiry", {
    category: "expiry", title: due.length === 1 ? expiryText(due[0]) : `${due.length} leases, permits or licences need renewing`,
    body: due.length === 1 ? "Renew it, then enter the new date." : due.slice(0, 3).map((r) => r.name).join(", ") + (due.length > 3 ? ` and ${due.length - 3} more` : ""),
    lines: due.length === 1 ? undefined : due.map(expiryText), linkPath: "/expiry",
  }, { base: BASE() });
  return due.length;
}

// ---------- scheduler ----------
export async function runAutomations(log: (m: string) => void = () => {}): Promise<Record<string, number>> {
  const a = await getAutomationSettings();
  const today = hotelToday(), hhmm = nowHHMM();
  const out: Record<string, number> = {};
  const step = async (name: string, on: boolean, fn: () => Promise<number>) => {
    if (!on) return;
    try { out[name] = await fn(); } catch (e: any) { log(`automations: ${name} failed: ${e?.message ?? e}`); }
  };
  await step("guest messages", a.arrivalOn || a.checkoutOn || a.thanksOn, () => runGuestMessages(a, today, hhmm));
  const daily = hhmm >= a.dailyTime;
  await step("purchase requests", a.reorderOn && daily, () => runReorder(a, today));
  await step("job cards", a.maintenanceOn && daily, () => runMaintenance(today));
  await step("expiry alerts", a.expiryOn && daily, () => runExpiry(a, today));
  await step("loan reminders", a.loanOn && daily, () => remindLoans(a, today, claim, BASE()));
  await step("bill reminders", a.billOn && daily, () => remindBills(a, today, claim, BASE()));
  await step("late deliveries", a.deliveryOn && daily, () => remindDeliveries(a, claim, BASE()));
  return out;
}

let busy = false;
export function startAutomationSchedule(log: (m: string) => void) {
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (const env of (process.env.TEST_DATABASE_URL ? ["live", "test"] : ["live"]) as ("live" | "test")[]) {
        await runWithEnvironment(env, async () => {
          const r = await runAutomations(log);
          const did = Object.entries(r).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(", ");
          if (did) log(`automations (${env}): ${did}`);
        }).catch((e: any) => log(`automations (${env}) failed: ${e?.message ?? e}`));
      }
    } finally { busy = false; }
  };
  setTimeout(tick, 90_000);
  setInterval(tick, 5 * 60_000);
}

// ---------- routes (registered after sign-in is required) ----------
const planSchema = z.object({
  title: z.string().trim().min(2, "Enter what needs doing").max(120),
  category: z.enum(MAINTENANCE_CATEGORIES),
  assetId: z.number().int().positive().nullable().default(null),
  location: z.string().trim().max(120).nullable().default(null),
  instructions: z.string().trim().max(1000).nullable().default(null),
  assignedTo: z.string().trim().max(80).nullable().default(null),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  every: z.number().int().min(1, "Enter how often").max(365),
  unit: z.enum(PLAN_UNITS),
  nextDue: z.string().refine(isDate, "Choose the next due date"),
  leadDays: z.number().int().min(0).max(60).default(0),
  active: z.boolean().default(true),
});
const expirySchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(120),
  kind: z.string().refine((k) => k in EXPIRY_KINDS, "Choose a type"),
  reference: z.string().trim().max(80).nullable().default(null),
  expiresOn: z.string().refine(isDate, "Choose the expiry date"),
  notes: z.string().trim().max(500).nullable().default(null),
});

export function registerAutomationRoutes(app: Express) {
  const h = (fn: (req: Request, res: any) => Promise<unknown>) => async (req: Request, res: any) => {
    try { await fn(req, res); } catch (e: any) {
      if (e instanceof z.ZodError) return res.status(400).json({ error: e.issues[0]?.message ?? "Check the details" });
      console.error("[automations]", e); res.status(500).json({ error: e?.message ?? "Something went wrong" });
    }
  };

  // --- Automations screen
  app.get("/api/automations", requireModule("automations"), h(async (_req, res) => {
    const s = await storage.getSettings() as any;
    const rule = await sql`SELECT 1 FROM approval_matrix_rules WHERE document_type = 'purchase_requisition' AND active = 1 LIMIT 1` as any[];
    const [{ plans }] = await sql`SELECT COUNT(*)::int AS plans FROM maintenance_plans WHERE active = 1` as any[];
    res.json({
      settings: await getAutomationSettings(), smsOn: !!s.smsEnabled, checkIn: s.publicRoomCheckInTime, checkOut: s.publicRoomCheckOutTime,
      approvalRule: rule.length > 0, plans, officeEmails: s.officeAlertEmails ?? "",
    });
  }));
  app.put("/api/automations", requireModule("automations"), h(async (req, res) => {
    const before = await getAutomationSettings();
    const a = automationSettingsSchema.parse({ ...before, ...req.body });
    if (a.thanksOn && !/^https?:\/\/\S+\.\S+$/.test(a.reviewLink)) return res.status(400).json({ error: "Add the review link before switching on the thank-you message." });
    if (a.thanksOn && !a.thanksText.includes("{link}")) return res.status(400).json({ error: "Keep {link} in the thank-you message so guests get the review link." });
    await sql`INSERT INTO automation_settings (id, data, updated_by, updated_at) VALUES (1, ${JSON.stringify(a)}, ${who(req)}, ${Date.now()})
      ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    // Switching housekeeping off releases any room it was holding.
    if (before.housekeepingOn && !a.housekeepingOn) {
      await sql`UPDATE rooms SET status = 'available' WHERE status = 'to_clean'`;
      await sql`UPDATE room_cleanings SET ready_at = ${Date.now()}, ready_by = 'Housekeeping switched off' WHERE ready_at IS NULL`;
    }
    res.json(a);
  }));
  // What the current wording would send, without sending it.
  app.get("/api/automations/preview", requireModule("automations"), h(async (_req, res) => {
    const a = await getAutomationSettings(), today = hotelToday();
    res.json({ arrival: await guestMessages("arrival", a, today), checkout: await guestMessages("checkout", a, today) });
  }));
  app.get("/api/automations/log", requireModule("automations"), h(async (_req, res) => {
    res.json(await sql`SELECT id, rule, status, detail, created_at::float8 AS "createdAt" FROM automation_log WHERE rule NOT IN ('checked_out','reorder_check') ORDER BY id DESC LIMIT 50`);
  }));

  // --- Housekeeping: room names and cleaning status only, no guest or money details
  const housekeeping = requireAnyModule(["housekeeping", "accommodation"]);
  app.get("/api/housekeeping", housekeeping, h(async (_req, res) => {
    const today = hotelToday();
    const rooms = await sql`SELECT r.id, r.name, r.status, c.marked_at::float8 AS "markedAt", d.ready_at::float8 AS "readyAt", d.ready_by AS "readyBy", d.cleaner, d.started_at::float8 AS "startedAt", d.finished_at::float8 AS "finishedAt",
        EXISTS (SELECT 1 FROM accommodation_bookings b WHERE b.room_id = r.id AND b.check_in = ${today} AND b.status IN ('confirmed','pending_payment')) AS "arrivalToday",
        EXISTS (SELECT 1 FROM accommodation_bookings b WHERE b.room_id = r.id AND b.check_out = ${today} AND b.status = 'checked_in') AS "leavingToday"
      FROM rooms r
      LEFT JOIN LATERAL (SELECT marked_at FROM room_cleanings WHERE room_id = r.id AND ready_at IS NULL ORDER BY id DESC LIMIT 1) c ON true
      LEFT JOIN LATERAL (SELECT ready_at, ready_by, cleaner, started_at, finished_at FROM room_cleanings WHERE room_id = r.id AND ready_at IS NOT NULL ORDER BY id DESC LIMIT 1) d ON true
      ORDER BY r.name`;
    // Names and job titles only; housekeeping staff first.
    const cleaners = await sql`SELECT id, name, role FROM staff WHERE status = 'active' ORDER BY (department = 'housekeeping') DESC, name`;
    res.json({ on: (await getAutomationSettings()).housekeepingOn, rooms, cleaners });
  }));
  app.post("/api/housekeeping/:roomId/ready", housekeeping, h(async (req, res) => {
    const id = Number(req.params.roomId);
    const v = cleaningSchema.parse(req.body);
    const at = (time: string) => Date.parse(`${v.date}T${time}:00+03:00`);
    const started = at(v.started), finished = at(v.finished);
    if (finished <= started) return res.status(400).json({ error: "The finish time must be after the start time." });
    if (finished > Date.now() + 60_000) return res.status(400).json({ error: "The finish time can't be in the future." });
    const [person] = v.cleanerId ? await sql`SELECT id, name, role FROM staff WHERE id = ${v.cleanerId} AND status = 'active'` as any[] : [];
    if (v.cleanerId && !person) return res.status(400).json({ error: "This cleaner is no longer on the staff list. Choose another." });
    const cleaner = person?.name ?? v.name;
    if (!cleaner) return res.status(400).json({ error: "Choose who cleaned the room. If you don't see that box, refresh the page." });
    const done = await sql`UPDATE rooms SET status = 'available' WHERE id = ${id} AND status = 'to_clean' RETURNING name` as any[];
    if (!done.length) return res.status(409).json({ error: "This room is not waiting to be cleaned." });
    const now = Date.now();
    const saved = await sql`UPDATE room_cleanings SET ready_at = ${now}, ready_by = ${who(req)}, cleaner_id = ${person?.id ?? null}, cleaner = ${cleaner}, cleaner_role = ${person?.role ?? null},
      started_at = ${started}, finished_at = ${finished}, note = ${v.note} WHERE room_id = ${id} AND ready_at IS NULL RETURNING id` as any[];
    // A room set to "To clean" by hand has no waiting record yet.
    if (!saved.length) await sql`INSERT INTO room_cleanings (room_id, marked_at, ready_at, ready_by, cleaner_id, cleaner, cleaner_role, started_at, finished_at, note)
      VALUES (${id}, ${Math.min(started, now)}, ${now}, ${who(req)}, ${person?.id ?? null}, ${cleaner}, ${person?.role ?? null}, ${started}, ${finished}, ${v.note})`;
    void notifyModuleUsers("accommodation", { category: "housekeeping", title: `${done[0].name} is ready`, body: `Cleaned by ${cleaner}, ${v.started} to ${v.finished}`, linkPath: "/accommodation" }, (req as any).user?.id);
    res.json({ ok: true });
  }));

  // --- Planned maintenance
  const maint = requireModule("maintenance");
  const checkAsset = async (id: number | null) => id == null || (await sql`SELECT 1 FROM assets WHERE id = ${id}` as any[]).length > 0;
  app.get("/api/maintenance-plans", maint, h(async (_req, res) => {
    res.json({
      on: (await getAutomationSettings()).maintenanceOn,
      plans: await sql`SELECT p.id, p.title, p.category, p.asset_id AS "assetId", a.name AS "assetName", p.location, p.instructions, p.assigned_to AS "assignedTo", p.priority, p.every, p.unit,
        p.next_due AS "nextDue", p.lead_days AS "leadDays", p.active = 1 AS active, p.last_opened_at::float8 AS "lastOpenedAt", i.id AS "lastIssueId", i.status AS "lastIssueStatus"
        FROM maintenance_plans p LEFT JOIN assets a ON a.id = p.asset_id LEFT JOIN maintenance_issues i ON i.id = p.last_issue_id ORDER BY p.active DESC, p.next_due, p.id`,
    });
  }));
  app.post("/api/maintenance-plans", maint, h(async (req, res) => {
    const p = planSchema.parse(req.body);
    if (!(await checkAsset(p.assetId))) return res.status(400).json({ error: "That asset no longer exists." });
    const [row] = await sql`INSERT INTO maintenance_plans (title, category, asset_id, location, instructions, assigned_to, priority, every, unit, first_due, next_due, lead_days, active, created_by, created_at)
      VALUES (${p.title}, ${p.category}, ${p.assetId}, ${p.location}, ${p.instructions}, ${p.assignedTo}, ${p.priority}, ${p.every}, ${p.unit}, ${p.nextDue}, ${p.nextDue}, ${p.leadDays}, ${p.active ? 1 : 0}, ${who(req)}, ${Date.now()}) RETURNING id` as any[];
    res.status(201).json(row);
  }));
  app.put("/api/maintenance-plans/:id", maint, h(async (req, res) => {
    const p = planSchema.parse(req.body);
    if (!(await checkAsset(p.assetId))) return res.status(400).json({ error: "That asset no longer exists." });
    // The series restarts only when its date or interval actually changes.
    const rows = await sql`UPDATE maintenance_plans SET title = ${p.title}, category = ${p.category}, asset_id = ${p.assetId}, location = ${p.location}, instructions = ${p.instructions}, assigned_to = ${p.assignedTo},
      priority = ${p.priority}, first_due = CASE WHEN next_due = ${p.nextDue} AND every = ${p.every} AND unit = ${p.unit} THEN first_due ELSE ${p.nextDue} END,
      every = ${p.every}, unit = ${p.unit}, next_due = ${p.nextDue}, lead_days = ${p.leadDays}, active = ${p.active ? 1 : 0} WHERE id = ${Number(req.params.id)} RETURNING id` as any[];
    if (!rows.length) return res.status(404).json({ error: "Plan not found" });
    res.json({ ok: true });
  }));
  app.delete("/api/maintenance-plans/:id", maint, h(async (req, res) => {
    await sql`DELETE FROM maintenance_plans WHERE id = ${Number(req.params.id)}`; // job cards already opened are kept
    res.status(204).end();
  }));

  // --- Expiry reminders
  const expiry = requireModule("expiry");
  app.get("/api/expiry", expiry, h(async (_req, res) => {
    const a = await getAutomationSettings();
    res.json({ on: a.expiryOn, days: a.expiryDays, rows: await expiryRows(hotelToday()) });
  }));
  app.post("/api/expiry", expiry, h(async (req, res) => {
    const e = expirySchema.parse(req.body);
    const [row] = await sql`INSERT INTO expiry_items (name, kind, reference, expires_on, notes, created_by, created_at) VALUES (${e.name}, ${e.kind}, ${e.reference}, ${e.expiresOn}, ${e.notes}, ${who(req)}, ${Date.now()}) RETURNING id` as any[];
    res.status(201).json(row);
  }));
  app.put("/api/expiry/:id", expiry, h(async (req, res) => {
    const e = expirySchema.parse(req.body);
    const rows = await sql`UPDATE expiry_items SET name = ${e.name}, kind = ${e.kind}, reference = ${e.reference}, expires_on = ${e.expiresOn}, notes = ${e.notes} WHERE id = ${Number(req.params.id)} RETURNING id` as any[];
    if (!rows.length) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  }));
  app.delete("/api/expiry/:id", expiry, h(async (req, res) => {
    await sql`DELETE FROM expiry_items WHERE id = ${Number(req.params.id)}`;
    res.status(204).end();
  }));
}
