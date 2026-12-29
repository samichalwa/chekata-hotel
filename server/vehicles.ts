// Hotel vehicles: cards, trips, the shuttle, fuel and other costs, accidents. The odometer is read from a photo, like the meters, and it can't go backwards.
// Nothing here is posted: money goes through payment vouchers, and a cost can point to the voucher that paid it.
import type { Express, Request } from "express";
import { randomBytes } from "node:crypto";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { may } from "./access-store";
import { prepareChange } from "./changes";
import { getCurrentEnvironment } from "./db-context";
import { hotelToday, notifyHolders, officeAlert } from "./director";
import { readMeterPhoto } from "./meter-vision";
import { idOf, isDate, nextNumber } from "./payables";
import { addFiles, filesOf, readFiles, saveFile } from "./record-files";
import { needs } from "./item-card";
import { assetBooks } from "./settlements";
import { ShopError, cleanPhone, n, r2, str, who, wrap } from "./shop";
import { CARD_ROWS } from "@shared/item-card";
import { COST_KINDS, CLAIM_STATUS, type RecordFile, type Accident, type Driver, type ShuttleRun, type ShuttleTime, type Trip, type Vehicle, type VehicleCard, type VehicleCost, type VehicleReport, type VehicleSettings } from "@shared/vehicles";

const P = "/api/vehicles", M = requireModule("maintenance");
const opt = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v)), num = (v: any) => (v === null || v === undefined ? null : n(v)), whole = (v: number) => Math.round(v).toLocaleString("en-KE");
const hhmm = (v: unknown): v is string => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v));
const nowTime = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(11, 16);
const addMonths = (day: string, m: number) => { const [y, mo, d] = day.split("-").map(Number), last = new Date(Date.UTC(y, mo - 1 + m + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, mo - 1 + m, Math.min(d, last))).toISOString().slice(0, 10); };
const plus = (day: string, d: number) => new Date(Date.parse(`${day}T12:00:00Z`) + d * 86400e3).toISOString().slice(0, 10);
const weekday = (day: string) => String(((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1);
const unique = (text: string) => (e: any) => { throw e?.code === "23505" ? new ShopError(text, 409) : e; };

async function settings(): Promise<VehicleSettings> {
  const [s] = await sql`SELECT * FROM vehicle_settings WHERE id = 1` as any[];
  return s ? { fuelDrop: n(s.fuel_drop), serviceKm: s.service_km, serviceDays: s.service_days, maxJump: s.max_jump, lateMinutes: s.late_minutes } : { fuelDrop: 20, serviceKm: 500, serviceDays: 7, maxJump: 1000, lateMinutes: 15 };
}
const loadVehicles = async (): Promise<Vehicle[]> => {
  const s = await settings(), files = await filesOf("vehicle"), today = hotelToday();
  const rows = await sql`SELECT v.*, a.asset_number || ' ' || a.name AS asset, (a.status = 'disposed') AS sold, st.name AS driver, EXISTS (SELECT 1 FROM vehicle_trips t WHERE t.vehicle_id = v.id AND t.status = 'out') AS out FROM vehicles v LEFT JOIN assets a ON a.id = v.asset_id LEFT JOIN staff st ON st.id = v.driver_staff_id ORDER BY v.active DESC, v.plate` as any[];
  return rows.map((v) => {
    const lastKm = n(v.last_km), dueKm = v.every_km && v.serviced_km !== null ? n(v.serviced_km) + v.every_km : null, dueOn = v.every_months && v.serviced_on ? addMonths(v.serviced_on, v.every_months) : null;
    const due = (dueKm !== null && lastKm >= dueKm) || (dueOn !== null && today >= dueOn), soon = (dueKm !== null && lastKm >= dueKm - s.serviceKm) || (dueOn !== null && plus(today, s.serviceDays) >= dueOn);
    return { id: v.id, plate: v.plate, make: v.make, ownership: v.ownership, owner: v.owner, assetId: v.asset_id, asset: v.asset, driverId: v.driver_staff_id, driver: v.driver, seats: v.seats, lastKm, lastKmAt: v.last_km_at ? Number(v.last_km_at) : null, expectedKml: num(v.expected_kml),
      insuranceOn: v.insurance_on, inspectionOn: v.inspection_on, licenceOn: v.licence_on, everyKm: v.every_km, everyMonths: v.every_months, servicedKm: num(v.serviced_km), servicedOn: v.serviced_on, dueKm, dueOn, service: dueKm === null && dueOn === null ? null : due ? "due" : soon ? "soon" : "ok",
      jobId: v.job_id, active: !!v.active, sold: !!v.sold, notes: v.notes, out: v.out, files: files.get(v.id) ?? [] };
  });
};
const loadDrivers = async (): Promise<Driver[]> => (await sql`SELECT d.*, s.name FROM vehicle_drivers d JOIN staff s ON s.id = d.staff_id ORDER BY d.active DESC, s.name` as any[]).map((d) => ({ id: d.id, staffId: d.staff_id, name: d.name, licenceNo: d.licence_no, licenceOn: d.licence_on, active: !!d.active }));
const asTrip = (t: any): Trip => ({ id: t.id, number: t.number, vehicleId: t.vehicle_id, plate: t.plate, driverId: t.driver_staff_id, driver: t.driver_name, purpose: t.purpose, from: t.from_place, to: t.to_place, day: t.day, time: t.time, passengers: t.passengers, status: t.status,
  outKm: num(t.out_km), outAt: t.out_at ? Number(t.out_at) : null, outPhoto: t.out_photo, backKm: num(t.back_km), backAt: t.back_at ? Number(t.back_at) : null, backPhoto: t.back_photo, gap: n(t.gap), note: t.note, by: t.created_by, shuttle: !!t.shuttle_time_id, mismatch: !!t.mismatch });
const tripRows = (where: any) => sql`SELECT t.*, v.plate, o.photo_url AS out_photo, b.photo_url AS back_photo, (COALESCE(o.photo_km <> o.km, FALSE) OR COALESCE(b.photo_km <> b.km, FALSE)) AS mismatch
  FROM vehicle_trips t JOIN vehicles v ON v.id = t.vehicle_id LEFT JOIN vehicle_readings o ON o.id = t.out_reading_id LEFT JOIN vehicle_readings b ON b.id = t.back_reading_id WHERE ${where} ORDER BY (t.status = 'out') DESC, t.day DESC, t.id DESC LIMIT 1000` as any as Promise<any[]>;

// ---------- odometer photos ----------
type Scan = { env: string; vehicleId: number; url: string; km: number | null; expires: number };
const scans = new Map<string, Scan>();
async function scan(vehicleId: number, image: unknown) {
  const m = /^data:(image\/(?:jpeg|png));base64,/.exec(String(image ?? ""));
  if (!m) throw new ShopError("Take a photo of the odometer.");
  const [v] = await sql`SELECT last_km FROM vehicles WHERE id = ${vehicleId}` as any[];
  if (!v) throw new ShopError("Vehicle not found", 404);
  const s = await storage.getSettings() as any, url = saveFile("odometers", image as string, m[1]);
  let km: number | null = null, message = "Type the kilometres shown in the photo.";
  if (s.meterVisionProvider && s.meterVisionApiKey) try {
    const seen = await readMeterPhoto({ provider: s.meterVisionProvider, apiKey: s.meterVisionApiKey, model: s.meterVisionModel, imageBase64: image as string, mimeType: m[1], kind: "odometer" });
    km = seen.reading === null ? null : Math.floor(seen.reading);
    message = km === null ? "The kilometres couldn't be read from the photo. Type them." : seen.confidence === "low" ? "The photo isn't clear. Check the kilometres before saving." : "Check the kilometres against the photo.";
  } catch (e: any) { message = `The photo is attached, but it couldn't be read (${e?.message ?? "reader error"}). Type the kilometres.`; }
  for (const [k, x] of Array.from(scans)) if (x.expires < Date.now()) scans.delete(k);
  const token = randomBytes(16).toString("hex"); scans.set(token, { env: getCurrentEnvironment(), vehicleId, url, km, expires: Date.now() + 6 * 3600e3 });
  return { token, url, km, message, lastKm: n(v.last_km) };
}
type Odo = { token?: string; km?: unknown; sure?: boolean };
/** Saves the reading from its photo and moves the vehicle on. The vehicle row stays locked until the caller's transaction ends. */
async function takeReading(tx: any, vehicleId: number, o: Odo | undefined, source: string, by: string, replaced = false) {
  const s = scans.get(String(o?.token ?? "")), [v] = await tx`SELECT * FROM vehicles WHERE id = ${vehicleId} FOR UPDATE`;
  if (!v) throw new ShopError("Vehicle not found", 404);
  if (!s || s.vehicleId !== vehicleId || s.env !== getCurrentEnvironment() || s.expires < Date.now()) throw new ShopError("Take a photo of the odometer.");
  const km = Number(o?.km), last = n(v.last_km), first = v.last_km_at === null;
  if (o?.km === "" || o?.km == null || !Number.isInteger(km) || km < 0 || km > 9_999_999) throw new ShopError("Enter the kilometres shown on the odometer, without decimals.");
  if (!replaced && !first) {
    if (km < last) throw new ShopError(`${whole(km)} km is below the last reading of ${v.plate}, ${whole(last)} km. Check the photo.`, 409);
    if (km - last > (await settings()).maxJump && !o?.sure) throw new ShopError(`That is ${whole(km - last)} km more than the last reading of ${v.plate}. Check the photo, then tick The reading is right.`, 409);
  }
  const delta = replaced || first ? 0 : km - last;
  const [r] = await tx`INSERT INTO vehicle_readings (vehicle_id, day, km, delta, photo_url, photo_km, source, created_by, created_at) VALUES (${vehicleId}, ${hotelToday()}, ${km}, ${delta}, ${s.url}, ${s.km}, ${source}, ${by}, ${Date.now()}) RETURNING id`;
  // After a new odometer, the distance since the last service stays the same.
  await tx`UPDATE vehicles SET last_km = ${km}, last_km_at = ${Date.now()}, serviced_km = ${replaced && v.serviced_km !== null ? km - (last - n(v.serviced_km)) : v.serviced_km} WHERE id = ${vehicleId}`;
  return { id: r.id as number, km, last, delta, vehicle: v, done: () => scans.delete(String(o!.token)) };
}

// ---------- service ----------
/** Opens one job card for a service that is near or due. The card stays linked until the service is recorded. */
export async function openServiceJobs(): Promise<number> {
  let opened = 0;
  for (const v of await loadVehicles()) {
    if (!v.active || (v.service !== "due" && v.service !== "soon")) continue;
    const when = [v.dueKm !== null && `at ${whole(v.dueKm)} km (now ${whole(v.lastKm)} km)`, v.dueOn && `on ${v.dueOn.split("-").reverse().join("/")}`].filter(Boolean).join(" or ");
    const issue = await sql.begin(async (tx: any) => {
      const [free] = await tx`SELECT id FROM vehicles WHERE id = ${v.id} AND job_id IS NULL FOR UPDATE`;
      if (!free) return null;
      const [i] = await tx`INSERT INTO maintenance_issues (category, title, location, description, reported_by, asset_id, priority, status, created_at, public_token) VALUES ('other', ${`Service ${v.plate}`}, 'Vehicles', ${`${v.make}. Service due ${when}, whichever comes first.`}, 'Vehicles', ${v.assetId}, ${v.service === "due" ? "high" : "normal"}, 'open', ${Date.now()}, ${randomBytes(16).toString("hex")}) RETURNING id`;
      await tx`UPDATE vehicles SET job_id = ${i.id} WHERE id = ${v.id}`; return i.id as number;
    }) as number | null;
    if (!issue) continue;
    opened++;
    await officeAlert("maintenance", { category: "maintenance", title: `${v.plate} needs a service`, body: `Due ${when}. Job card #${issue} is open.`, linkPath: "/maintenance" });
  }
  return opened;
}
/** Insurance, inspection, road licence and driving licences, for Permits & expiry and its reminders. */
export async function vehicleExpiry() {
  const out: { source: "vehicle"; id: number; name: string; kind: string; reference: string | null; expiresOn: string; notes: null }[] = [];
  for (const v of await sql`SELECT id, plate, insurance_on, inspection_on, licence_on FROM vehicles WHERE active = 1` as any[])
    [["insurance", v.insurance_on], ["inspection", v.inspection_on], ["road licence", v.licence_on]].forEach(([k, d], i) => { if (d) out.push({ source: "vehicle", id: v.id * 10 + i, name: `${v.plate} ${k}`, kind: "vehicle", reference: null, expiresOn: d, notes: null }); });
  for (const d of await sql`SELECT d.id, d.licence_no, d.licence_on, s.name FROM vehicle_drivers d JOIN staff s ON s.id = d.staff_id WHERE d.active = 1` as any[]) out.push({ source: "vehicle", id: d.id * 10 + 9, name: `${d.name} driving licence`, kind: "vehicle", reference: d.licence_no, expiresOn: d.licence_on, notes: null });
  return out;
}

// ---------- trips ----------
/** After approval the trip may start; a refused or withdrawn one is closed. */
export async function tripDecided(changeId: number, status: "ready" | "rejected" | "cancelled") { await sql`UPDATE vehicle_trips SET status = ${status} WHERE change_id = ${changeId} AND status = 'waiting'`; }
async function driverFor(id: unknown, day: string) {
  const d = (await loadDrivers()).find((x) => x.staffId === Number(id) && x.active);
  if (!d) throw new ShopError("Choose the driver.");
  if (d.licenceOn < day) throw new ShopError(`${d.name}'s driving licence expired on ${d.licenceOn.split("-").reverse().join("/")}. Enter the new date under Drivers first.`, 409);
  return d;
}
const roadworthy = async (tx: any, v: any, day: string) => { if (v.asset_id && (await tx`SELECT 1 FROM assets WHERE id = ${v.asset_id} AND status = 'disposed'`).length) throw new ShopError(`${v.plate} is sold or written off in the asset register.`, 409); const x = [["insurance", v.insurance_on], ["inspection", v.inspection_on]].find(([, d]) => d && d < day); if (x) throw new ShopError(`The ${x[0]} of ${v.plate} expired on ${x[1].split("-").reverse().join("/")}. It can't go out until the new date is entered.`, 409); if (!v.active) throw new ShopError(`${v.plate} is not in use.`, 409); };
const tripsNeedApproval = async () => (await storage.listApprovalMatrixRules()).some((r) => r.documentType === "vehicle_trip" && r.active);
async function start(tx: any, trip: { id: number; vehicle_id: number }, odo: Odo, passengers: number | null, by: string) {
  const [busy] = await tx`SELECT number FROM vehicle_trips WHERE vehicle_id = ${trip.vehicle_id} AND status = 'out'`;
  const r = await takeReading(tx, trip.vehicle_id, odo, "trip_out", by);
  if (busy) throw new ShopError(`${r.vehicle.plate} is still out on ${busy.number}. End that trip first.`, 409);
  await roadworthy(tx, r.vehicle, hotelToday());
  await tx`UPDATE vehicle_trips SET status = 'out', out_km = ${r.km}, out_at = ${Date.now()}, out_reading_id = ${r.id}, gap = ${r.delta}, passengers = COALESCE(${passengers}, passengers) WHERE id = ${trip.id}`;
  return r;
}
const people = (v: unknown, seats: number | null) => { const x = opt(v); if (x === null) return null; if (!Number.isInteger(x) || x < 0 || x > 100) throw new ShopError("Enter the number of passengers."); if (seats && x > seats) throw new ShopError(`This vehicle has ${seats} passenger seats.`); return x; };

// ---------- shuttle ----------
const asTime = (t: any): ShuttleTime => ({ id: t.id, vehicleId: t.vehicle_id, plate: t.plate, driverId: t.driver_staff_id, driver: t.driver, from: t.from_place, to: t.to_place, depart: t.depart, days: t.days, seats: t.seats, active: !!t.active });
const times = async () => (await sql`SELECT t.*, v.plate, s.name AS driver FROM shuttle_times t JOIN vehicles v ON v.id = t.vehicle_id LEFT JOIN staff s ON s.id = t.driver_staff_id ORDER BY t.depart, t.id` as any[]).map(asTime);
async function runs(day: string): Promise<ShuttleRun[]> {
  const [all, seats, trips, s] = await Promise.all([times(), sql`SELECT * FROM shuttle_seats WHERE day = ${day} AND cancelled_at IS NULL ORDER BY id` as any as Promise<any[]>, tripRows(sql`t.day = ${day} AND t.shuttle_time_id IS NOT NULL`), settings()]), wd = weekday(day), today = hotelToday();
  const late = plus(today, 0) === day ? new Date(Date.now() + 3 * 3600e3 - s.lateMinutes * 60e3).toISOString().slice(0, 16) : null;
  return all.filter((t) => trips.some((x) => x.shuttle_time_id === t.id) || seats.some((x) => x.time_id === t.id) || (t.active && t.days.includes(wd))).map((t) => {
    const raw = trips.find((x) => x.shuttle_time_id === t.id), trip = raw ? asTrip(raw) : null, booked = seats.filter((x) => x.time_id === t.id).map((x) => ({ id: x.id, name: x.name, phone: x.phone, seats: x.seats, note: x.note, boarded: !!x.boarded, by: x.created_by }));
    return { ...t, trip, booked, left: t.seats - booked.reduce((a, b) => a + b.seats, 0), state: trip ? (trip.status === "out" ? "out" : trip.status === "done" ? "done" : "cancelled") : day < today || (late && `${day}T${t.depart}` < late) ? "late" : "coming" };
  });
}
/** A departure that hasn't left some minutes after its time is reported once to the people who run the shuttle. */
export async function lateShuttles(claim: (rule: string, ref: string, status: string, detail: string) => Promise<boolean>): Promise<number> {
  const day = hotelToday(); let told = 0;
  for (const r of await runs(day)) if (r.state === "late" && await claim("shuttle", `${r.id}:${day}`, "alerted", `${r.depart} ${r.from} to ${r.to}`)) {
    told++; await notifyHolders("VEH006", { category: "vehicle", title: `Shuttle not started: ${r.depart} ${r.from} to ${r.to}`, body: `${r.plate}${r.driver ? `, ${r.driver}` : ""}. ${r.booked.length ? `${r.seats - r.left} seats are booked.` : "No seats are booked."}`, linkPath: "/vehicles/shuttle" });
  }
  return told;
}
async function runOf(timeId: number, day: unknown) {
  if (!isDate(day)) throw new ShopError("Choose the day.");
  const r = (await runs(day as string)).find((x) => x.id === timeId);
  if (!r) throw new ShopError("The shuttle doesn't run at that time on that day.", 404);
  return r;
}

// ---------- fuel ----------
async function loadCosts(): Promise<VehicleCost[]> {
  const files = await filesOf("vehicle_cost"), s = await settings();
  const rows = await sql`SELECT c.*, v.plate, v.expected_kml, r.photo_url, p.voucher_number FROM vehicle_costs c JOIN vehicles v ON v.id = c.vehicle_id LEFT JOIN vehicle_readings r ON r.id = c.reading_id LEFT JOIN payment_vouchers p ON p.id = c.voucher_id ORDER BY c.id` as any[];
  const since = new Map<number, { km: number; litres: number; ratios: number[] }>(), out: VehicleCost[] = [];
  for (const c of rows) {
    let kml: number | null = null, low = false;
    if (c.kind === "fuel") {
      const at = since.get(c.vehicle_id), litres = n(c.litres);
      if (at) at.litres += litres;
      if (c.full_tank) {
        // Between two full tanks: the distance driven over the litres put in since the first.
        if (at && n(c.run_km) > at.km && at.litres > 0) {
          kml = r2((n(c.run_km) - at.km) / at.litres);
          const usual = num(c.expected_kml) ?? (at.ratios.length ? at.ratios.reduce((a, b) => a + b, 0) / at.ratios.length : null);
          low = usual !== null && kml < usual * (1 - s.fuelDrop / 100); at.ratios.push(kml);
        }
        since.set(c.vehicle_id, { km: n(c.run_km), litres: 0, ratios: at?.ratios ?? [] });
      }
    }
    out.push({ id: c.id, vehicleId: c.vehicle_id, plate: c.plate, day: c.day, kind: c.kind, what: c.what, amount: n(c.amount), supplier: c.supplier, km: num(c.km), photo: c.photo_url, litres: num(c.litres), full: !!c.full_tank, kml, low, voucherId: c.voucher_id, voucher: c.voucher_number, by: c.created_by, files: files.get(c.id) ?? [] });
  }
  return out.reverse();
}
const vouchers = (tx: any = sql) => tx`SELECT p.id, p.voucher_number AS number, p.payee_name AS payee, p.voucher_date AS day, p.amount::float8 - COALESCE((SELECT SUM(c.amount) FROM vehicle_costs c WHERE c.voucher_id = p.id), 0)::float8 AS left FROM payment_vouchers p WHERE p.status IN ('approved', 'posted') ORDER BY p.id DESC LIMIT 200` as Promise<any[]>;

const accidents = async (files: Map<number, RecordFile[]>) => (await sql`SELECT a.*, v.plate FROM vehicle_accidents a JOIN vehicles v ON v.id = a.vehicle_id ORDER BY a.closed_at IS NOT NULL, a.id DESC` as any[]).map((a): Accident => ({ id: a.id, number: a.number, vehicleId: a.vehicle_id, plate: a.plate, driver: a.driver_name, day: a.day, place: a.place, what: a.what, others: a.others, police: a.police_ref, claim: a.claim_status, claimNo: a.claim_no, cost: num(a.cost), issueId: a.issue_id, open: !a.closed_at, outcome: a.outcome, by: a.created_by, files: files.get(a.id) ?? [] }));

export function registerVehicleRoutes(app: Express) {
  app.get(P, M, wrap(async (_req, res) => { const s = await storage.getSettings() as any; res.json({ vehicles: await loadVehicles(), drivers: await loadDrivers(), settings: await settings(), tripApproval: await tripsNeedApproval(), reader: !!(s.meterVisionProvider && s.meterVisionApiKey) }); }));
  app.get(`${P}/choices`, M, wrap(async (_req, res) => { const [assets, staff, categories] = await Promise.all([sql`SELECT a.id, a.asset_number || ' ' || a.name AS name, c.name AS category, (SELECT v.id FROM vehicles v WHERE v.asset_id = a.id LIMIT 1) AS vehicle FROM assets a LEFT JOIN asset_categories c ON c.id = a.category_id WHERE a.status <> 'disposed' ORDER BY (c.name = 'Vehicles') DESC, a.name`, sql`SELECT id, name, role FROM staff WHERE status = 'active' ORDER BY name`, sql`SELECT id, name, default_useful_life_months AS months FROM asset_categories WHERE active = 1 ORDER BY (name = 'Vehicles') DESC, name`]); res.json({ assets, staff, categories }); }));
  app.get(`${P}/:id/card`, M, wrap(async (req, res) => {
    const id = idOf(req), u = (req as any).user, v = (await loadVehicles()).find((x) => x.id === id); if (!v) throw new ShopError("Vehicle not found", 404);
    const see = async <T,>(code: string, get: () => Promise<T[]>) => (may(u, code) ? { rows: (await get()).slice(0, CARD_ROWS) } : needs(code));
    const all = async () => (await tripRows(sql`t.vehicle_id = ${id}`)).map(asTrip), costs = (await loadCosts()).filter((c) => c.vehicleId === id), year = hotelToday().slice(0, 4), thisYear = costs.filter((c) => c.day.startsWith(year)), total = r2(thisYear.reduce((a, c) => a + c.amount, 0));
    const [{ km }] = await sql`SELECT COALESCE(SUM(delta), 0)::float8 AS km FROM vehicle_readings WHERE vehicle_id = ${id} AND day LIKE ${`${year}%`}` as any[], kml = costs.find((c) => c.kml !== null)?.kml ?? null;
    let books: VehicleCard["books"] = needs("AST001");
    if (may(u, "AST001")) {
      if (!v.assetId) books = { asset: null };
      else {
        const b = await assetBooks(v.assetId), a = b.a, name = async (x: number | null, code: string) => { const [g] = await (x ? sql`SELECT code, name FROM chart_of_accounts WHERE id = ${x}` : sql`SELECT code, name FROM chart_of_accounts WHERE code = ${code}`) as any[]; return g ? `${g.code} ${g.name}` : null; };
        const [c] = await sql`SELECT * FROM asset_categories WHERE id = ${a.category_id}` as any[], months = await sql`SELECT d.period_month AS month, d.depreciation_amount::float8 AS amount, d.accumulated_depreciation::float8 AS accumulated, d.net_book_value::float8 AS book, j.entry_number AS journal FROM asset_depreciation_schedules d LEFT JOIN journal_entries j ON j.id = d.journal_entry_id WHERE d.asset_id = ${a.id} ORDER BY d.period_month DESC` as any[];
        books = { asset: { id: a.id, number: a.asset_number, name: a.name, category: c?.name ?? "", bought: a.acquisition_date, supplier: a.supplier, cost: b.cost, accumulated: b.accumulated, bookValue: a.status === "disposed" ? 0 : b.bookValue, salvage: n(a.salvage_value), months: a.useful_life_months, monthly: r2((b.cost - n(a.salvage_value)) / Math.max(1, a.useful_life_months)), status: a.status, soldFor: num(a.disposal_value), gain: num(a.disposal_gain), costAccount: await name(c?.asset_account_id, "1500"), accumAccount: await name(c?.accumulated_depreciation_account_id, "1600"), expenseAccount: await name(c?.depreciation_expense_account_id, "6100"), schedule: months } };
      }
    }
    const accounts = may(u, "VEH009") ? await sql`SELECT COALESCE(a.code || ' ' || a.name, 'No voucher linked') AS account, COUNT(*)::int AS count, SUM(c.amount)::float8 AS amount FROM vehicle_costs c LEFT JOIN payment_vouchers p ON p.id = c.voucher_id LEFT JOIN chart_of_accounts a ON a.id = p.expense_account_id WHERE c.vehicle_id = ${id} GROUP BY 1 ORDER BY 3 DESC` as any[] : [];
    const files = await filesOf("vehicle_accident");
    res.json({ v, books, accounts, year: { km, total: may(u, "VEH009") ? total : null, perKm: may(u, "VEH009") && km > 0 ? r2(total / km) : null }, kml,
      trips: await see("VEH004", async () => (await all()).filter((t) => !t.shuttle)), shuttle: await see("VEH006", async () => (await all()).filter((t) => t.shuttle)), fuel: await see("VEH009", async () => costs.filter((c) => c.kind === "fuel")), costs: await see("VEH009", async () => costs.filter((c) => c.kind !== "fuel")),
      accidents: await see("VEH011", async () => (await accidents(files)).filter((a) => a.vehicleId === id)), jobs: await see("MNT001", async () => (await sql`SELECT id, title, status, priority, assigned_to, created_at, closed_at FROM maintenance_issues WHERE (${v.assetId}::int IS NOT NULL AND asset_id = ${v.assetId}) OR id = ${v.jobId ?? 0} OR title IN (${`Service ${v.plate}`}, ${`Repair ${v.plate}`}) ORDER BY id DESC` as any[]).map((j) => ({ id: j.id, title: j.title, status: j.status, priority: j.priority, to: j.assigned_to, at: Number(j.created_at) }))),
      readings: (await sql`SELECT * FROM vehicle_readings WHERE vehicle_id = ${id} ORDER BY id DESC LIMIT ${CARD_ROWS}` as any[]).map((r) => ({ id: r.id, km: n(r.km), delta: n(r.delta), photo: r.photo_url, photoKm: num(r.photo_km), source: r.source, by: r.created_by, at: Number(r.created_at) })) } satisfies VehicleCard);
  }));
  app.post(`${P}/:id/odometer`, M, wrap(async (req, res) => { res.json(await scan(idOf(req), req.body?.image)); }));

  const readVehicle = (b: any) => {
    const plate = str(b?.plate, 20).toUpperCase(), make = str(b?.make, 80), ownership = b?.ownership === "assigned" ? "assigned" : "owned", owner = str(b?.owner, 120);
    if (plate.length < 3) throw new ShopError("Enter the number plate.");
    if (make.length < 2) throw new ShopError("Enter the make and model.");
    if (ownership === "assigned" && owner.length < 2) throw new ShopError("Enter who owns the vehicle.");
    for (const [k, l] of [["insuranceOn", "insurance"], ["inspectionOn", "inspection"], ["licenceOn", "road licence"], ["servicedOn", "last service"]]) if (b?.[k] && !isDate(b[k])) throw new ShopError(`Enter a proper date for the ${l}.`);
    const pos = (k: string, label: string, int = true) => { const v = opt(b?.[k]); if (v !== null && (!(v > 0) || (int && !Number.isInteger(v)))) throw new ShopError(`Enter ${label}, or leave it empty.`); return v; };
    const everyKm = pos("everyKm", "the kilometres between services"), everyMonths = pos("everyMonths", "the months between services"), servicedKm = opt(b?.servicedKm);
    if (servicedKm !== null && !(servicedKm >= 0)) throw new ShopError("Enter the kilometres at the last service, or leave it empty.");
    if (everyKm && servicedKm === null) throw new ShopError("Enter the kilometres at the last service.");
    if (everyMonths && !b?.servicedOn) throw new ShopError("Enter the date of the last service.");
    return { plate, make, ownership, owner: ownership === "assigned" ? owner : null, asset_id: ownership === "owned" ? opt(b?.assetId) : null, driver_staff_id: opt(b?.driverId), seats: pos("seats", "the passenger seats"), expected_kml: pos("expectedKml", "the usual km per litre", false), insurance_on: b?.insuranceOn || null, inspection_on: b?.inspectionOn || null, licence_on: b?.licenceOn || null,
      every_km: everyKm, every_months: everyMonths, serviced_km: servicedKm, serviced_on: b?.servicedOn || null, notes: str(b?.notes, 500) || null };
  };
  /** A hotel vehicle is also an asset: its record carries the cost, the depreciation and the book value. A vehicle that belongs to someone else never does. */
  const asset = async (req: Request, v: ReturnType<typeof readVehicle>, own: number): Promise<number | null> => {
    if (v.asset_id) {
      const [a] = await sql`SELECT a.status, (SELECT v.plate FROM vehicles v WHERE v.asset_id = a.id AND v.id <> ${own} LIMIT 1) AS other FROM assets a WHERE a.id = ${v.asset_id}` as any[];
      if (!a) throw new ShopError("Choose the asset record.");
      if (a.other) throw new ShopError(`That asset record already belongs to ${a.other}.`, 409);
      return v.asset_id;
    }
    const x = req.body?.newAsset; if (!x || v.ownership !== "owned") return null;
    if (!may((req as any).user, "AST002")) throw new ShopError("You need the right to add an asset. Leave the asset record empty, and the office can add it later.", 403);
    const cost = Number(x.cost), left = Number(x.salvage || 0), months = Number(x.months), [c] = await sql`SELECT id FROM asset_categories WHERE id = ${Number(x.categoryId) || 0}` as any[];
    if (!c) throw new ShopError("Choose the asset category.");
    if (!isDate(x.bought) || x.bought > hotelToday()) throw new ShopError("Enter the day the vehicle was bought.");
    if (!(cost > 0)) throw new ShopError("Enter what the vehicle cost.");
    if (!(left >= 0) || left > cost) throw new ShopError("The value at the end can't be more than the cost.");
    if (!Number.isInteger(months) || months < 1) throw new ShopError("Enter how many months it is written off over.");
    return (await storage.createAsset({ name: `${v.plate} ${v.make}`, categoryId: c.id, serialNumber: v.plate, supplier: str(x.supplier, 120) || null, acquisitionDate: x.bought, acquisitionCost: r2(cost), salvageValue: r2(left), usefulLifeMonths: months, depreciationMethod: "straight_line", status: "active" } as any)).id;
  };
  const taken = async (plate: string, own: number) => { if ((await sql`SELECT 1 FROM vehicles WHERE plate = ${plate} AND id <> ${own}` as any[]).length) throw new ShopError(`${plate} is already on the list.`, 409); };
  app.post(P, M, wrap(async (req, res) => {
    const v = readVehicle(req.body), files = readFiles(req.body?.files); await taken(v.plate, 0); v.asset_id = await asset(req, v, 0);
    const [r] = await sql`INSERT INTO vehicles ${sql({ ...v, last_km: 0, active: 1, created_by: who(req), created_at: Date.now() } as any)} RETURNING id`.catch(unique(`${v.plate} is already on the list.`)) as any[];
    await addFiles("vehicle", r.id, files, who(req)); res.status(201).json({ id: r.id });
  }));
  app.put(`${P}/:id`, M, wrap(async (req, res) => {
    const id = idOf(req), v = readVehicle(req.body), files = readFiles(req.body?.files), active = req.body?.active === false ? 0 : 1;
    if (!active && (await sql`SELECT 1 FROM vehicle_trips WHERE vehicle_id = ${id} AND status = 'out'` as any[]).length) throw new ShopError("This vehicle is out. End the trip first.", 409);
    if (!(await sql`SELECT 1 FROM vehicles WHERE id = ${id}` as any[]).length) throw new ShopError("Vehicle not found", 404);
    await taken(v.plate, id); v.asset_id = await asset(req, v, id);
    const [r] = await sql`UPDATE vehicles SET ${sql({ ...v, active } as any)} WHERE id = ${id} RETURNING id, job_id`.catch(unique(`${v.plate} is already on the list.`)) as any[];
    if (!r) throw new ShopError("Vehicle not found", 404);
    const now = (await loadVehicles()).find((x) => x.id === id)!;
    if (r.job_id && (now.service === "ok" || now.service === null)) await sql`UPDATE vehicles SET job_id = NULL WHERE id = ${id}`;
    await addFiles("vehicle", id, files, who(req)); res.json({ ok: true });
  }));
  /** The first reading, a check, or a new odometer. */
  app.post(`${P}/:id/reading`, M, wrap(async (req, res) => {
    const fitted = req.body?.replaced === true, r = await sql.begin((tx: any) => takeReading(tx, idOf(req), req.body, fitted ? "new_odometer" : "check", who(req), fitted)) as any; r.done(); res.status(201).json({ km: r.km });
  }));
  app.put(`${P}/settings`, M, wrap(async (req, res) => {
    const b = req.body ?? {}, get = (k: string, label: string, max: number) => { const v = Number(b[k]); if (b[k] === "" || !Number.isInteger(v) || v < 0 || v > max) throw new ShopError(`Enter ${label}.`); return v; };
    const s = { fuel_drop: get("fuelDrop", "a percentage from 0 to 100", 100), service_km: get("serviceKm", "the kilometres before a service", 20000), service_days: get("serviceDays", "the days before a service", 365), max_jump: get("maxJump", "the kilometres that need a second look", 100000), late_minutes: get("lateMinutes", "the minutes before a shuttle counts as late", 240) };
    await sql`INSERT INTO vehicle_settings ${sql({ id: 1, ...s } as any)} ON CONFLICT (id) DO UPDATE SET fuel_drop = EXCLUDED.fuel_drop, service_km = EXCLUDED.service_km, service_days = EXCLUDED.service_days, max_jump = EXCLUDED.max_jump, late_minutes = EXCLUDED.late_minutes`; res.json(await settings());
  }));
  app.post(`${P}/drivers`, M, wrap(async (req, res) => {
    const b = req.body ?? {}, staffId = Number(b.staffId) || 0, no = str(b.licenceNo, 40), active = b.active === false ? 0 : 1;
    if (!(await sql`SELECT 1 FROM staff WHERE id = ${staffId}` as any[]).length) throw new ShopError("Choose the staff member.");
    if (no.length < 3) throw new ShopError("Enter the driving licence number.");
    if (!isDate(b.licenceOn)) throw new ShopError("Enter the date the driving licence expires.");
    await sql`INSERT INTO vehicle_drivers (staff_id, licence_no, licence_on, active) VALUES (${staffId}, ${no}, ${b.licenceOn}, ${active}) ON CONFLICT (staff_id) DO UPDATE SET licence_no = EXCLUDED.licence_no, licence_on = EXCLUDED.licence_on, active = EXCLUDED.active`; res.json({ ok: true });
  }));

  // ---------- trips ----------
  app.get(`${P}/trips`, M, wrap(async (_req, res) => { res.json((await tripRows(sql`TRUE`)).map(asTrip)); }));
  app.post(`${P}/trips`, M, wrap(async (req, res) => {
    const b = req.body ?? {}, day = str(b.day, 10) || hotelToday(), purpose = str(b.purpose, 200), to = str(b.to, 120), from = str(b.from, 120) || "Hotel", [v] = await sql`SELECT * FROM vehicles WHERE id = ${Number(b.vehicleId) || 0} AND active = 1` as any[];
    if (!v) throw new ShopError("Choose the vehicle.");
    if (!isDate(day) || day < hotelToday()) throw new ShopError("Choose today or a later day.");
    const d = await driverFor(b.driverId, day);
    if (to.length < 2) throw new ShopError("Enter where the vehicle is going.");
    if (purpose.length < 3) throw new ShopError("Enter the reason for the trip.");
    if (b.time && !hhmm(b.time)) throw new ShopError("Enter a proper time.");
    const passengers = people(b.passengers, v.seats), rule = await tripsNeedApproval(), now = b.leaving === true;
    if (now && rule) throw new ShopError("Trips need approval before the vehicle leaves. Save the trip, then press Start trip once it is approved.", 409);
    if (now && day !== hotelToday()) throw new ShopError("This trip is for a later day.", 409);
    const add = async (tx: any, number: string) => (await tx`INSERT INTO vehicle_trips (number, vehicle_id, driver_staff_id, driver_name, purpose, from_place, to_place, day, time, passengers, status, created_by, created_at) VALUES (${number}, ${v.id}, ${d.staffId}, ${d.name}, ${purpose}, ${from}, ${to}, ${day}, ${now ? null : b.time || null}, ${passengers}, ${rule ? "waiting" : "ready"}, ${who(req)}, ${Date.now()}) RETURNING id, number, vehicle_id`)[0];
    // Leaving now: the trip and its starting photo are saved together or not at all.
    if (now) {
      const x = await sql.begin(async (tx: any) => { const t = await add(tx, await nextNumber(tx, "vehicle_trip")); return { t, r: await start(tx, t, b.odometer, null, who(req)) }; }) as any;
      x.r.done(); return void res.status(201).json({ id: x.t.id, number: x.t.number, status: "out", gap: x.r.delta });
    }
    const number = await sql.begin((tx: any) => nextNumber(tx, "vehicle_trip")) as string;
    const send = rule ? await prepareChange(req, { type: "vehicle_trip", amount: 0, title: `Trip ${number}: ${v.plate} to ${to}`, page: "/vehicles/trips", payload: {}, staffId: d.staffId, lines: [{ label: "Driver", to: d.name }, { label: "From", to: from }, { label: "When", to: [day.split("-").reverse().join("/"), b.time].filter(Boolean).join(", ") }, { label: "Reason", to: purpose }] }) : null;
    const t = await add(sql, number);
    if (send) try { const c = await send(); await sql`UPDATE vehicle_trips SET change_id = ${c.id} WHERE id = ${t.id}`; } catch (e) { await sql`DELETE FROM vehicle_trips WHERE id = ${t.id}`; throw e; }
    res.status(201).json({ id: t.id, number, status: rule ? "waiting" : "ready" });
  }));
  app.post(`${P}/trips/:id/start`, M, wrap(async (req, res) => {
    const r = await sql.begin(async (tx: any) => {
      const [t] = await tx`SELECT * FROM vehicle_trips WHERE id = ${idOf(req)} FOR UPDATE`;
      if (!t) throw new ShopError("Trip not found", 404);
      if (t.status !== "ready") throw new ShopError(t.status === "waiting" ? "This trip is waiting for approval." : "This trip can't be started.", 409);
      if (t.day > hotelToday()) throw new ShopError("This trip is for a later day.", 409);
      return start(tx, t, req.body?.odometer, null, who(req));
    }) as any; r.done(); res.json({ gap: r.delta });
  }));
  app.post(`${P}/trips/:id/end`, M, wrap(async (req, res) => {
    const r = await sql.begin(async (tx: any) => {
      const [t] = await tx`SELECT * FROM vehicle_trips WHERE id = ${idOf(req)} FOR UPDATE`;
      if (!t) throw new ShopError("Trip not found", 404);
      if (t.status !== "out") throw new ShopError("This trip isn't on the road.", 409);
      const x = await takeReading(tx, t.vehicle_id, req.body?.odometer, "trip_back", who(req));
      await tx`UPDATE vehicle_trips SET status = 'done', back_km = ${x.km}, back_at = ${Date.now()}, back_reading_id = ${x.id}, note = ${str(req.body?.note, 300) || t.note} WHERE id = ${t.id}`;
      return { ...x, driven: x.km - n(t.out_km) };
    }) as any; r.done(); res.json({ driven: r.driven }); void openServiceJobs().catch((e) => console.error("[vehicles]", e));
  }));
  app.post(`${P}/trips/:id/cancel`, M, wrap(async (req, res) => {
    const reason = str(req.body?.reason, 200); if (reason.length < 3) throw new ShopError("Give the reason.");
    const [t] = await sql`UPDATE vehicle_trips SET status = 'cancelled', note = ${reason} WHERE id = ${idOf(req)} AND status IN ('waiting', 'ready') RETURNING change_id` as any[];
    if (!t) throw new ShopError("This trip can't be cancelled now.", 409);
    if (t.change_id) await sql`UPDATE held_changes SET status = 'cancelled', decided_by = ${who(req)}, decided_at = ${Date.now()} WHERE id = ${t.change_id} AND status IN ('pending_review', 'pending_approval')`;
    res.json({ ok: true });
  }));

  // ---------- shuttle ----------
  app.get(`${P}/shuttle`, M, wrap(async (req, res) => { const day = str(req.query.day, 10) || hotelToday(); if (!isDate(day)) throw new ShopError("Choose the day."); res.json({ day, runs: await runs(day), times: await times() }); }));
  const readTime = async (b: any) => {
    const [v] = await sql`SELECT * FROM vehicles WHERE id = ${Number(b?.vehicleId) || 0} AND active = 1` as any[], from = str(b?.from, 80), to = str(b?.to, 80), days = Array.from(new Set(String(b?.days ?? "").split(""))).filter((d) => /[1-7]/.test(d)).sort().join(""), seats = Number(b?.seats);
    if (!v) throw new ShopError("Choose the vehicle.");
    if (from.length < 2 || to.length < 2) throw new ShopError("Enter where the shuttle leaves from and goes to.");
    if (!hhmm(b?.depart)) throw new ShopError("Enter the time it leaves.");
    if (!days) throw new ShopError("Tick at least one day.");
    if (!Number.isInteger(seats) || seats < 1 || seats > 100) throw new ShopError("Enter the seats for passengers.");
    if (v.seats && seats > v.seats) throw new ShopError(`${v.plate} has ${v.seats} passenger seats.`);
    const d = b.driverId ? await driverFor(b.driverId, hotelToday()) : null;
    return { vehicle_id: v.id, driver_staff_id: d?.staffId ?? null, from_place: from, to_place: to, depart: b.depart, days, seats, active: b.active === false ? 0 : 1 };
  };
  app.post(`${P}/shuttle/times`, M, wrap(async (req, res) => { const t = await readTime(req.body); const [r] = await sql`INSERT INTO shuttle_times ${sql(t as any)} RETURNING id`.catch(unique("That departure is already on the timetable.")) as any[]; res.status(201).json(r); }));
  app.put(`${P}/shuttle/times/:id`, M, wrap(async (req, res) => { const t = await readTime(req.body); const [r] = await sql`UPDATE shuttle_times SET ${sql(t as any)} WHERE id = ${idOf(req)} RETURNING id`.catch(unique("That departure is already on the timetable.")) as any[]; if (!r) throw new ShopError("Departure not found", 404); res.json({ ok: true }); }));
  app.post(`${P}/shuttle/:id/seats`, M, wrap(async (req, res) => {
    const b = req.body ?? {}, name = str(b.name, 80), phone = b.phone ? cleanPhone(b.phone) : "", seats = Number(b.seats ?? 1);
    if (name.length < 2) throw new ShopError("Enter the passenger's name.");
    if (b.phone && !phone) throw new ShopError("Enter a proper mobile number.");
    if (!Number.isInteger(seats) || seats < 1) throw new ShopError("Enter the number of seats.");
    await sql.begin(async (tx: any) => {
      await tx`SELECT id FROM shuttle_times WHERE id = ${idOf(req)} FOR UPDATE`; const r = await runOf(idOf(req), b.day);
      if (r.state !== "coming" && r.state !== "late" || b.day < hotelToday()) throw new ShopError("This shuttle has already gone.", 409);
      if (seats > r.left) throw new ShopError(r.left > 0 ? `Only ${r.left} seat${r.left === 1 ? " is" : "s are"} left.` : "This shuttle is full.", 409);
      await tx`INSERT INTO shuttle_seats (time_id, day, name, phone, seats, note, created_by, created_at) VALUES (${r.id}, ${b.day}, ${name}, ${phone || null}, ${seats}, ${str(b.note, 200) || null}, ${who(req)}, ${Date.now()})`;
    }); res.status(201).json({ ok: true });
  }));
  app.post(`${P}/shuttle/seats/:id/cancel`, M, wrap(async (req, res) => { const [r] = await sql`UPDATE shuttle_seats SET cancelled_at = ${Date.now()}, cancelled_by = ${who(req)} WHERE id = ${idOf(req)} AND cancelled_at IS NULL RETURNING id` as any[]; if (!r) throw new ShopError("Seat not found", 404); res.json({ ok: true }); }));
  /** Leaving, or not running today. Either makes the run's trip, so its kilometres and passengers are counted with the others. */
  app.post(`${P}/shuttle/:id/start`, M, wrap(async (req, res) => {
    const b = req.body ?? {}, run = await runOf(idOf(req), hotelToday()), cancel = b.notRunning === true, reason = str(b.reason, 200);
    if (run.trip) throw new ShopError("This departure has already been dealt with.", 409);
    if (cancel && reason.length < 3) throw new ShopError("Give the reason.");
    const d = cancel ? null : await driverFor(b.driverId, hotelToday()), count = cancel ? null : people(b.passengers, run.seats);
    if (!cancel && count === null) throw new ShopError("Enter the number of passengers. Enter 0 if there are none.");
    const number = await sql.begin((tx: any) => nextNumber(tx, "vehicle_trip")) as string;
    const r = await sql.begin(async (tx: any) => {
      const [t] = await tx`INSERT INTO vehicle_trips (number, vehicle_id, driver_staff_id, driver_name, purpose, from_place, to_place, day, time, passengers, status, note, shuttle_time_id, created_by, created_at) VALUES (${number}, ${run.vehicleId}, ${d?.staffId ?? run.driverId}, ${d?.name ?? run.driver ?? "No driver"}, 'Shuttle', ${run.from}, ${run.to}, ${hotelToday()}, ${run.depart}, ${count}, ${cancel ? "cancelled" : "ready"}, ${cancel ? reason : null}, ${run.id}, ${who(req)}, ${Date.now()}) RETURNING *`;
      if (cancel) return null;
      const on = Array.isArray(b.boarded) ? b.boarded.map(Number).filter(Number.isInteger) : [];
      if (on.length) await tx`UPDATE shuttle_seats SET boarded = 1 WHERE time_id = ${run.id} AND day = ${hotelToday()} AND id IN ${tx(on)}`;
      return start(tx, t, b.odometer, count, who(req));
    }).catch(unique("This departure has already been dealt with.")) as any; r?.done(); res.json({ ok: true });
  }));

  // ---------- fuel and other costs ----------
  app.get(`${P}/costs`, M, wrap(async (_req, res) => { res.json({ costs: await loadCosts(), vouchers: (await vouchers()).filter((v) => v.left > 0.009) }); }));
  app.post(`${P}/costs`, M, wrap(async (req, res) => {
    const b = req.body ?? {}, vehicleId = Number(b.vehicleId) || 0, kind = String(b.kind), day = str(b.day, 10), amount = r2(Number(b.amount)), litres = Number(b.litres), files = readFiles(b.files), what = str(b.what, 200);
    if (!(await sql`SELECT 1 FROM vehicles WHERE id = ${vehicleId}` as any[]).length) throw new ShopError("Choose the vehicle.");
    if (!COST_KINDS[kind]) throw new ShopError("Choose what the money was for.");
    if (!isDate(day) || day > hotelToday()) throw new ShopError("Enter the day, not later than today.");
    if (!(amount > 0)) throw new ShopError("Enter the amount.");
    if (kind === "fuel" && !(litres > 0)) throw new ShopError("Enter the litres.");
    if (kind !== "fuel" && what.length < 3) throw new ShopError("Describe what was done or bought.");
    if (kind === "fuel" && !files.length) throw new ShopError("Add a photo of the fuel receipt.");
    const made = await sql.begin(async (tx: any) => {
      const r = kind === "fuel" || kind === "service" || b.odometer?.token ? await takeReading(tx, vehicleId, b.odometer, kind, who(req)) : null, voucherId = opt(b.voucherId);
      if (voucherId) {
        await tx`SELECT id FROM payment_vouchers WHERE id = ${voucherId} FOR UPDATE`; const v = (await vouchers(tx)).find((x) => x.id === voucherId);
        if (!v) throw new ShopError("Choose an approved payment voucher.");
        if (amount > v.left + 0.009) throw new ShopError(`Voucher ${v.number} has only KES ${whole(v.left)} left to link.`, 409);
      }
      // run_km counts on through a changed odometer, so km per litre stays right.
      const [{ km }] = await tx`SELECT COALESCE(SUM(delta), 0)::float8 AS km FROM vehicle_readings WHERE vehicle_id = ${vehicleId}`;
      const [c] = await tx`INSERT INTO vehicle_costs (vehicle_id, day, kind, what, amount, supplier, km, run_km, reading_id, litres, full_tank, voucher_id, created_by, created_at) VALUES (${vehicleId}, ${day}, ${kind}, ${what || COST_KINDS[kind]}, ${amount}, ${str(b.supplier, 120) || null}, ${r?.km ?? null}, ${km}, ${r?.id ?? null}, ${kind === "fuel" ? litres : null}, ${kind === "fuel" && b.full !== false ? 1 : 0}, ${voucherId}, ${who(req)}, ${Date.now()}) RETURNING id`;
      if (kind === "service") await tx`UPDATE vehicles SET serviced_km = ${r!.km}, serviced_on = ${day}, job_id = NULL WHERE id = ${vehicleId}`;
      return { id: c.id as number, done: r?.done };
    }) as any; made.done?.();
    await addFiles("vehicle_cost", made.id, files, who(req));
    const c = (await loadCosts()).find((x) => x.id === made.id)!;
    if (c.low) void notifyHolders("VEH009", { category: "vehicle", title: `${c.plate} is using more fuel than usual`, body: `${c.kml} km per litre on the last tank.`, linkPath: "/vehicles/costs" });
    if (kind !== "service") void openServiceJobs().catch((e) => console.error("[vehicles]", e));
    res.status(201).json({ id: c.id, kml: c.kml, low: c.low });
  }));
  app.put(`${P}/costs/:id/voucher`, M, wrap(async (req, res) => {
    await sql.begin(async (tx: any) => {
      const id = Number(req.body?.voucherId) || 0; await tx`SELECT id FROM payment_vouchers WHERE id = ${id} FOR UPDATE`;
      const [c] = await tx`SELECT amount FROM vehicle_costs WHERE id = ${idOf(req)} AND voucher_id IS NULL FOR UPDATE`, v = (await vouchers(tx)).find((x) => x.id === id);
      if (!c) throw new ShopError("This cost already has a voucher.", 409);
      if (!v) throw new ShopError("Choose an approved payment voucher.");
      if (n(c.amount) > v.left + 0.009) throw new ShopError(`Voucher ${v.number} has only KES ${whole(v.left)} left to link.`, 409);
      await tx`UPDATE vehicle_costs SET voucher_id = ${id} WHERE id = ${idOf(req)}`;
    }); res.json({ ok: true });
  }));

  // ---------- accidents and damage ----------
  app.get(`${P}/accidents`, M, wrap(async (_req, res) => { res.json(await accidents(await filesOf("vehicle_accident"))); }));
  const readAccident = (b: any) => {
    const place = str(b?.place, 120), what = str(b?.what, 2000), claim = String(b?.claim || "none"), cost = opt(b?.cost);
    if (!isDate(b?.day) || b.day > hotelToday()) throw new ShopError("Enter the day it happened, not later than today.");
    if (place.length < 2) throw new ShopError("Enter where it happened.");
    if (what.length < 5) throw new ShopError("Describe what happened.");
    if (!CLAIM_STATUS[claim]) throw new ShopError("Choose the state of the claim.");
    if (cost !== null && !(cost >= 0)) throw new ShopError("Enter the repair cost, or leave it empty.");
    return { day: b.day, place, what, others: str(b?.others, 500) || null, police_ref: str(b?.police, 80) || null, claim_status: claim, claim_no: str(b?.claimNo, 80) || null, cost };
  };
  app.post(`${P}/accidents`, M, wrap(async (req, res) => {
    const b = req.body ?? {}, a = readAccident(b), files = readFiles(b.files), [v] = await sql`SELECT * FROM vehicles WHERE id = ${Number(b.vehicleId) || 0}` as any[], d = b.driverId ? (await loadDrivers()).find((x) => x.staffId === Number(b.driverId)) : null;
    if (!v) throw new ShopError("Choose the vehicle.");
    const made = await sql.begin(async (tx: any) => {
      const number = await nextNumber(tx, "vehicle_accident"), job = b.repair === true ? (await tx`INSERT INTO maintenance_issues (category, title, location, description, reported_by, asset_id, priority, status, created_at, public_token) VALUES ('other', ${`Repair ${v.plate}`}, 'Vehicles', ${`${number}: ${a.what}`}, ${who(req)}, ${v.asset_id}, 'high', 'open', ${Date.now()}, ${randomBytes(16).toString("hex")}) RETURNING id`)[0].id : null;
      const [r] = await tx`INSERT INTO vehicle_accidents ${tx({ ...a, number, vehicle_id: v.id, driver_name: d?.name ?? null, issue_id: job, created_by: who(req), created_at: Date.now() })} RETURNING id`; return { id: r.id, number, job };
    }) as any;
    await addFiles("vehicle_accident", made.id, files, who(req));
    void notifyHolders("VEH011", { category: "vehicle", title: `${v.plate}: accident or damage at ${a.place}`, body: `${made.number}. ${a.what.slice(0, 160)}`, linkPath: "/vehicles/accidents" }, (req as any).user?.id);
    if (made.job) void officeAlert("maintenance", { category: "maintenance", title: `Repair ${v.plate}`, body: `Job card #${made.job} is open after ${made.number}.`, linkPath: "/maintenance" });
    res.status(201).json({ id: made.id, number: made.number });
  }));
  app.put(`${P}/accidents/:id`, M, wrap(async (req, res) => {
    const a = readAccident(req.body), files = readFiles(req.body?.files), close = req.body?.close === true, outcome = str(req.body?.outcome, 500);
    if (close && outcome.length < 3) throw new ShopError("Write how it ended.");
    const [r] = await sql`UPDATE vehicle_accidents SET ${sql({ ...a, ...(close ? { outcome, closed_at: Date.now(), closed_by: who(req) } : {}) } as any)} WHERE id = ${idOf(req)} AND closed_at IS NULL RETURNING id` as any[];
    if (!r) throw new ShopError("This record is closed.", 409);
    await addFiles("vehicle_accident", r.id, files, who(req)); res.json({ ok: true });
  }));

  app.get(`${P}/report`, M, wrap(async (req, res) => {
    const from = str(req.query.from, 10), to = str(req.query.to, 10); if (!isDate(from) || !isDate(to) || from > to) throw new ShopError("Choose the dates.");
    const [vs, km, trips, costs] = await Promise.all([loadVehicles(), sql`SELECT vehicle_id AS v, SUBSTR(day, 1, 7) AS month, SUM(delta)::float8 AS km FROM vehicle_readings WHERE day BETWEEN ${from} AND ${to} GROUP BY 1, 2` as any as Promise<any[]>,
      sql`SELECT vehicle_id AS v, COUNT(*) FILTER (WHERE shuttle_time_id IS NULL)::int AS trips, COUNT(*) FILTER (WHERE shuttle_time_id IS NOT NULL)::int AS runs, COALESCE(SUM(passengers) FILTER (WHERE shuttle_time_id IS NOT NULL), 0)::int AS passengers, COALESCE(SUM(gap), 0)::float8 AS gap FROM vehicle_trips WHERE status IN ('out', 'done') AND day BETWEEN ${from} AND ${to} GROUP BY 1` as any as Promise<any[]>, loadCosts()]);
    res.json(vs.map((v): VehicleReport[number] => {
      const mine = costs.filter((c) => c.vehicleId === v.id && c.day >= from && c.day <= to), k = km.filter((x) => x.v === v.id), t = trips.find((x) => x.v === v.id), driven = k.reduce((a, x) => a + x.km, 0), by: Record<string, number> = {}, kml = mine.filter((c) => c.kml !== null).map((c) => c.kml!);
      for (const c of mine) by[c.kind] = r2((by[c.kind] ?? 0) + c.amount);
      const total = r2(mine.reduce((a, c) => a + c.amount, 0)), months = Array.from(new Set([...k.map((x) => x.month as string), ...mine.map((c) => c.day.slice(0, 7))])).sort();
      return { id: v.id, plate: v.plate, km: driven, gap: t?.gap ?? 0, trips: t?.trips ?? 0, runs: t?.runs ?? 0, passengers: t?.passengers ?? 0, litres: r2(mine.reduce((a, c) => a + (c.litres ?? 0), 0)), kml: kml.length ? r2(kml.reduce((a, x) => a + x, 0) / kml.length) : null, costs: by, total, perKm: driven > 0 ? r2(total / driven) : null,
        months: months.map((m) => ({ month: m, km: k.find((x) => x.month === m)?.km ?? 0, total: r2(mine.filter((c) => c.day.startsWith(m)).reduce((a, c) => a + c.amount, 0)) })) };
    }).filter((r) => r.km || r.total || r.trips || r.runs || vs.find((v) => v.id === r.id)!.active));
  }));
}
