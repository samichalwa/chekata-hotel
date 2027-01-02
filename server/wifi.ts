// Guest Wi-Fi hotspot. The router's login page sends people to FreeRADIUS (chekata-billing), which
// asks CHAIMS who they are through the private endpoints below (rlm_rest). CHAIMS answers with the
// password FreeRADIUS must expect, how long the session may last and any speed/data limits, and
// keeps a record of every device let on (wifi_grants) so device limits and time limits hold.
//
// The login page builds the user name from what the person typed:
//   G-<room>        password = last name          hotel guest (checked in, room on the booking)
//   P-<code>-<phone> password = phone (9 digits)   bar & restaurant patron (open bill on that table)
//   S-<national ID> password = last name          staff (active staff record)
//   V-<voucher>     password = phone (9 digits)   anyone else, with a voucher sold in CHAIMS
// Last names are compared lower-case with only the letters kept, so "O'Neil" = "oneil".
import { openEntriesFor, reverseMoney, saleCancelled } from "./reversals";
import { oneAtATime } from "./guards";
import type { Express, Request, Response } from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { issueDocument } from "./documents";
import { sendSms } from "./sms";
import { normalizeRef, isRealRef, inFlight, findReferenceUse, duplicateRefMessage } from "./payment-refs";
import { firstName } from "@shared/names";
import { registerWifiPackageRoutes, wifiPackages } from "./wifi-packages";
import { wifiTerms } from "@shared/wifi-packages";
import { buildWifiWorkbook, periodOf, sendWorkbook, wifiReport } from "./area-reports";

const TZ = 3 * 3600_000;
const today = () => new Date(Date.now() + TZ).toISOString().slice(0, 10);
const n = (v: unknown) => Number(v) || 0;
const who = (req: Request) => (req as any).user?.fullName ?? (req as any).user?.username ?? "staff";
export const lastNameKey = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");
const lastWord = (name: unknown) => { const w = String(name ?? "").trim().split(/\s+/); return w[w.length - 1] ?? ""; };
const phone9 = (s: unknown) => { const d = String(s ?? "").replace(/\D/g, ""); return d.length >= 9 ? d.slice(-9) : ""; };
const roomKey = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const idKey = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const macKey = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^0-9A-F]/g, "").replace(/(..)(?!$)/g, "$1:");
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = (len: number) => Array.from(randomBytes(len), (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
const hm = (ms: number) => new Date(ms + TZ).toISOString().slice(11, 16);
const fmtWhen = (ms: number) => { const d = new Date(ms + TZ); return `${d.toISOString().slice(11, 16)} on ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`; };
const hoursText = (h: number) => (h % 24 === 0 && h >= 24 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${+h.toFixed(2)} hour${h === 1 ? "" : "s"}`);

const voucherOut = (v: any) => ({ ...v, created_at: n(v.created_at), first_used_at: v.first_used_at ? n(v.first_used_at) : null, expires_at: v.expires_at ? n(v.expires_at) : null, cancelled_at: v.cancelled_at ? n(v.cancelled_at) : null });

class WifiError extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const fail = (res: Response, e: any) => res.status(e?.status ?? 500).json({ error: e?.message ?? "Something went wrong" });

// ---------- RADIUS side ----------

/** rlm_rest sends {"User-Name":{"type":"string","value":["x"]}, ...}; plain {"User-Name":"x"} is accepted too. */
function attr(body: any, name: string): string {
  const v = body?.[name];
  if (v == null) return "";
  if (typeof v === "object") return String(Array.isArray(v.value) ? v.value[0] ?? "" : v.value ?? "");
  return String(v);
}

function radiusAllowed(req: Request): boolean {
  const want = process.env.WIFI_RADIUS_TOKEN || "";
  const got = String(req.headers["x-wifi-token"] ?? "");
  if (want.length < 24 || got.length !== want.length) return false;
  if (!timingSafeEqual(Buffer.from(want), Buffer.from(got))) return false;
  // Only from the private network (chekata-billing) or this machine.
  const ip = String(req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  return ip === "127.0.0.1" || ip === "::1" || /^10\.122\.(\d+)\./.test(ip) && Number(ip.split(".")[2]) < 16;
}

type Identity = {
  kind: "guest" | "patron" | "staff" | "voucher";
  subjectKey: string; label: string; password: string;
  devices: number; expiresAt: number; // expiry for a new device starting now
  fixedExpiry: boolean; // guest/voucher: every device ends at the same time
  voucher?: any;
};

async function identify(username: string): Promise<Identity> {
  const s = await storage.getSettings() as any;
  const now = Date.now();
  const m = /^([GPSV])-(.+)$/i.exec(username.trim());
  if (!m) throw new WifiError("Choose how you are connecting and fill in your details.");
  const kind = m[1].toUpperCase(), rest = m[2];

  if (kind === "G") {
    const key = roomKey(rest);
    if (!key) throw new WifiError("Enter your room number.");
    const t = today();
    const rows = await sql`SELECT b.id, b.guest_name, b.check_out, r.name AS room FROM accommodation_bookings b JOIN rooms r ON r.id = b.room_id
      WHERE b.status = 'checked_in' AND b.check_out >= ${t} ORDER BY b.id DESC` as any[];
    const digits = key.replace(/\D/g, "");
    const b = rows.find((r) => roomKey(r.room) === key || (/^\d+$/.test(key) && r.room.replace(/\D/g, "") === digits));
    if (!b) throw new WifiError("We couldn't find a checked-in guest in that room. Please ask reception.");
    const [hh, mm] = String(s.wifiGuestEndTime || "11:00").split(":").map(Number);
    const [y, mo, d] = String(b.check_out).split("-").map(Number);
    const expiresAt = Date.UTC(y, mo - 1, d, hh || 0, mm || 0) - TZ;
    if (expiresAt <= now) throw new WifiError("Your stay has ended. Please ask reception for a voucher.");
    return { kind: "guest", subjectKey: `G:${b.id}`, label: `${b.guest_name} (${b.room})`, password: lastNameKey(lastWord(b.guest_name)),
      devices: Math.max(1, n(s.wifiGuestDevices) || 3), expiresAt, fixedExpiry: true };
  }

  if (kind === "P") {
    const pm = /^([A-Z0-9]+)-(\d{9,})$/i.exec(rest);
    if (!pm) throw new WifiError("Scan the Wi-Fi QR code on your table and enter your phone number.");
    const [tbl] = await sql`SELECT id, name FROM tables WHERE wifi_code = ${pm[1].toUpperCase()}` as any[];
    if (!tbl) throw new WifiError("This table's Wi-Fi code is not recognised. Please scan the QR code on your table again.");
    const ph = phone9(pm[2]);
    const bills = await sql`SELECT id, name, phone FROM pos_customers WHERE status = 'open' AND table_id = ${tbl.id} ORDER BY id DESC` as any[];
    const bill = bills.find((c) => phone9(c.phone) === ph);
    if (!bill) throw new WifiError("Your phone number isn't on an open bill at this table. Ask your waiter to add it to your order.");
    const hours = n(s.wifiPatronHours) || 3;
    return { kind: "patron", subjectKey: `P:${ph}`, label: `${bill.name || "Patron"} (${tbl.name})`, password: ph,
      devices: Math.max(1, n(s.wifiPatronDevices) || 1), expiresAt: now + hours * 3600_000, fixedExpiry: false };
  }

  if (kind === "S") {
    const id = idKey(rest);
    if (!id) throw new WifiError("Enter your national ID number.");
    const rows = await sql`SELECT id, name, national_id FROM staff WHERE status = 'active' AND national_id IS NOT NULL` as any[];
    const st = rows.find((r) => idKey(r.national_id) === id);
    if (!st) throw new WifiError("No active staff member has that ID number. Please see HR.");
    const hours = n(s.wifiStaffHours) || 3;
    return { kind: "staff", subjectKey: `S:${st.id}`, label: `${st.name} (staff)`, password: lastNameKey(lastWord(st.name)),
      devices: Math.max(1, n(s.wifiStaffDevices) || 1), expiresAt: now + hours * 3600_000, fixedExpiry: false };
  }

  const code = idKey(rest);
  const [v] = await sql`SELECT * FROM wifi_vouchers WHERE code = ${code}` as any[];
  if (!v) throw new WifiError("That voucher code is not valid.");
  if (v.status !== "active") throw new WifiError("That voucher has been cancelled.");
  if (v.expires_at && n(v.expires_at) <= now) throw new WifiError("That voucher has expired.");
  // No data limit on the voucher: only its time counts.
  if (v.data_mb != null) {
    const [u] = await sql`SELECT COALESCE(SUM(bytes_in + bytes_out), 0)::float8 AS b FROM wifi_grants WHERE subject_key = ${`V:${v.id}`}` as any[];
    v.remaining_bytes = Math.floor(n(v.data_mb) * 1048576 - n(u?.b));
  }
  if (v.data_mb != null && v.remaining_bytes <= 0) throw new WifiError("All the data on that voucher has been used. Buy a new voucher at reception or the bar.");
  return { kind: "voucher", subjectKey: `V:${v.id}`, label: `${v.customer_name || v.phone} (voucher ${v.code})`, password: phone9(v.phone),
    devices: Math.max(1, n(v.devices) || 1), expiresAt: v.expires_at ? n(v.expires_at) : now + n(v.hours) * 3600_000, fixedExpiry: true, voucher: v };
}

/** What this device would get now: the remaining time, or a refusal (device limit). */
async function decide(id: Identity, mac: string) {
  const now = Date.now();
  const live = await sql`SELECT * FROM wifi_grants WHERE subject_key = ${id.subjectKey} AND expires_at > ${now} AND ended_at IS NULL ORDER BY expires_at` as any[];
  const ended = await sql`SELECT id FROM wifi_grants WHERE subject_key = ${id.subjectKey} AND mac = ${mac} AND ended_at IS NOT NULL AND expires_at > ${now} LIMIT 1` as any[];
  if (ended[0]) throw new WifiError("Access for this device was ended by the hotel. Please see reception.");
  const same = live.find((g) => g.mac === mac);
  if (same) return { grant: same, expiresAt: n(same.expires_at) };
  if (live.length >= id.devices) {
    const free = n(live[0].expires_at);
    throw new WifiError(`You're already connected on ${live.length} device${live.length === 1 ? "" : "s"} (the limit). You can connect another device after ${fmtWhen(free)}.`);
  }
  return { grant: null, expiresAt: id.expiresAt };
}

function replyFor(id: Identity, expiresAt: number) {
  const secs = Math.max(60, Math.floor((expiresAt - Date.now()) / 1000));
  const out: Record<string, any> = {
    "control:Cleartext-Password": id.password,
    "reply:Session-Timeout": secs,
    "reply:Acct-Interim-Interval": 300,
    "reply:Reply-Message": `Welcome. You're online until ${fmtWhen(expiresAt)}.`,
  };
  const v = id.voucher;
  // Upload and download, for each device signed in.
  if (v?.speed_mbps != null) { const k = `${Math.round(n(v.speed_mbps) * 1000)}k`; out["reply:Mikrotik-Rate-Limit"] = `${k}/${k}`; }
  if (v && v.data_mb != null) {
    // Data left on the voucher (across all its sessions); the router stops the session when it is used. Each 4 GB is sent as one gigaword.
    const left = Math.max(1, n(v.remaining_bytes));
    out["reply:Mikrotik-Total-Limit"] = left % 4294967296;
    if (left >= 4294967296) out["reply:Mikrotik-Total-Limit-Gigawords"] = Math.floor(left / 4294967296);
    out["reply:Reply-Message"] = `Welcome. ${Math.max(0, Math.floor(n(v.remaining_bytes) / 1048576)).toLocaleString("en-KE")} MB left, use by ${fmtWhen(expiresAt)}.`;
  }
  return out;
}

async function recordGrant(id: Identity, mac: string, username: string, body: any) {
  const d = await decide(id, mac);
  if (d.grant) return d.grant;
  const now = Date.now();
  const [g] = await sql`INSERT INTO wifi_grants (kind, subject_key, subject_label, mac, username, nas_ip, ip_address, started_at, expires_at, online, last_seen_at)
    VALUES (${id.kind}, ${id.subjectKey}, ${id.label}, ${mac}, ${username}, ${attr(body, "NAS-IP-Address") || null}, ${attr(body, "Framed-IP-Address") || null},
      ${now}, ${d.expiresAt}, 1, ${now}) RETURNING *` as any[];
  if (id.voucher && !id.voucher.first_used_at) {
    await sql`UPDATE wifi_vouchers SET first_used_at = ${now}, expires_at = ${d.expiresAt} WHERE id = ${id.voucher.id} AND first_used_at IS NULL`;
  }
  return g;
}

/** Called by FreeRADIUS only (shared token + private network); mounted before staff sign-in. */
export function registerWifiRadiusRoutes(app: Express) {
  const radius = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    if (!radiusAllowed(req)) { res.status(403).json({ error: "Forbidden" }); return; }
    try { await fn(req, res); } catch (e: any) {
      const msg = e instanceof WifiError ? e.message : "Wi-Fi sign-in is unavailable right now. Please try again shortly.";
      if (!(e instanceof WifiError)) console.error("[wifi] radius:", e);
      res.status(401).json({ "reply:Reply-Message": msg });
    }
  };

  // authorize: who is this and what password should FreeRADIUS expect. Nothing is recorded yet.
  app.post("/api/wifi/radius/authorize", radius(async (req, res) => {
    const username = attr(req.body, "User-Name");
    const mac = macKey(attr(req.body, "Calling-Station-Id"));
    if (!mac) throw new WifiError("Your device could not be identified. Please reconnect to the Wi-Fi.");
    const id = await identify(username);
    const d = await decide(id, mac);
    res.json(replyFor(id, d.expiresAt));
  }));

  // post-auth: only reached after the password matched. The device is now let on.
  app.post("/api/wifi/radius/post-auth", radius(async (req, res) => {
    const username = attr(req.body, "User-Name");
    const mac = macKey(attr(req.body, "Calling-Station-Id"));
    // One at a time, so two devices signing in together can't both take the last place, nor sign in on a voucher being cancelled.
    await oneAtATime(async () => recordGrant(await identify(username), mac, username, req.body));
    res.status(204).end();
  }));

  // accounting: start / interim / stop from the router keeps the "online now" list current.
  app.post("/api/wifi/radius/accounting", radius(async (req, res) => {
    const username = attr(req.body, "User-Name");
    const mac = macKey(attr(req.body, "Calling-Station-Id"));
    const type = attr(req.body, "Acct-Status-Type").toLowerCase();
    const bytes = (o: string, g: string) => n(attr(req.body, o)) + n(attr(req.body, g)) * 4294967296;
    const inB = bytes("Acct-Input-Octets", "Acct-Input-Gigawords"), outB = bytes("Acct-Output-Octets", "Acct-Output-Gigawords");
    const online = type === "stop" ? 0 : 1;
    const sid = attr(req.body, "Acct-Session-Id") || null;
    // The router's counters restart at 0 for each new session, so earlier sessions are carried in prev_in/prev_out.
    // All SET expressions read the row as it was before this update.
    await sql`UPDATE wifi_grants SET online = ${online}, last_seen_at = ${Date.now()}, session_id = COALESCE(${sid}, session_id),
        ip_address = COALESCE(${attr(req.body, "Framed-IP-Address") || null}, ip_address),
        prev_in = CASE WHEN session_id IS NOT NULL AND ${sid}::text IS NOT NULL AND session_id <> ${sid}::text THEN bytes_in ELSE prev_in END,
        prev_out = CASE WHEN session_id IS NOT NULL AND ${sid}::text IS NOT NULL AND session_id <> ${sid}::text THEN bytes_out ELSE prev_out END,
        bytes_in = CASE WHEN session_id IS NOT NULL AND ${sid}::text IS NOT NULL AND session_id <> ${sid}::text THEN bytes_in + ${inB} ELSE GREATEST(bytes_in, prev_in + ${inB}) END,
        bytes_out = CASE WHEN session_id IS NOT NULL AND ${sid}::text IS NOT NULL AND session_id <> ${sid}::text THEN bytes_out + ${outB} ELSE GREATEST(bytes_out, prev_out + ${outB}) END
      WHERE id = (SELECT id FROM wifi_grants WHERE username = ${username} AND mac = ${mac} ORDER BY id DESC LIMIT 1)`;
    res.status(204).end();
  }));

  // Devices the hotel has cut off that the router still has online. chekata-billing asks every few seconds and tells the
  // router to disconnect them (hotspot/disconnect.py); a device leaves this list when the router reports it has stopped.
  // The router finds a hotspot device only by its address, so one that has since gone to another device is left out.
  app.post("/api/wifi/radius/disconnects", radius(async (_req, res) => {
    const rows = await sql`SELECT g.id, g.ip_address FROM wifi_grants g
      WHERE g.ended_at IS NOT NULL AND g.online = 1 AND g.ip_address IS NOT NULL AND g.last_seen_at > ${Date.now() - 15 * 60_000}
      AND NOT EXISTS (SELECT 1 FROM wifi_grants o WHERE o.ip_address = g.ip_address AND o.mac <> g.mac AND o.online = 1 AND o.last_seen_at >= g.last_seen_at)
      ORDER BY g.ended_at LIMIT 50` as any[];
    res.json({ disconnect: rows.map((g) => ({ id: g.id, ip: g.ip_address })) });
  }));
}

/** Staff screens (Wi-Fi Hotspot module). */
export function registerWifiRoutes(app: Express) {
  const W = requireModule("wifi");
  registerWifiPackageRoutes(app);

  app.get("/api/wifi/sessions", W, async (req, res) => {
    try {
      const all = req.query.all === "1";
      const now = Date.now();
      const rows = all
        ? await sql`SELECT * FROM wifi_grants ORDER BY id DESC LIMIT 300` as any[]
        : await sql`SELECT * FROM wifi_grants WHERE expires_at > ${now} AND ended_at IS NULL ORDER BY started_at DESC` as any[];
      // Data left on each voucher (across all its devices and sessions).
      const vIds = Array.from(new Set(rows.filter((g) => String(g.subject_key).startsWith("V:")).map((g) => Number(String(g.subject_key).slice(2))).filter((x) => x > 0)));
      const left = new Map<string, number>();
      if (vIds.length) {
        const vs = await sql`SELECT v.id, v.data_mb, (SELECT COALESCE(SUM(g.bytes_in + g.bytes_out), 0)::float8 FROM wifi_grants g WHERE g.subject_key = 'V:' || v.id) AS used
          FROM wifi_vouchers v WHERE v.id IN ${sql(vIds)}` as any[];
        for (const v of vs) if (v.data_mb != null) left.set(`V:${v.id}`, Math.max(0, n(v.data_mb) - n(v.used) / 1048576));
      }
      res.json(rows.map((g) => ({ id: g.id, kind: g.kind, dataLeftMb: left.has(g.subject_key) ? left.get(g.subject_key) : null, label: g.subject_label, mac: g.mac, ip: g.ip_address, startedAt: n(g.started_at), expiresAt: n(g.expires_at),
        online: !!g.online && !g.ended_at && n(g.last_seen_at) > now - 15 * 60_000, lastSeenAt: n(g.last_seen_at), mbIn: n(g.bytes_in) / 1048576, mbOut: n(g.bytes_out) / 1048576,
        endedAt: g.ended_at ? n(g.ended_at) : null, endedBy: g.ended_by })));
    } catch (e) { fail(res, e); }
  });

  app.post("/api/wifi/sessions/:id/end", W, async (req, res) => {
    try {
      const [g] = await sql`UPDATE wifi_grants SET ended_at = ${Date.now()}, ended_by = ${who(req)} WHERE id = ${Number(req.params.id)} AND ended_at IS NULL RETURNING id` as any[];
      if (!g) throw new WifiError("That device's access has already ended.", 409);
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // The few settings these screens need; the full settings page is for the admin account only.
  app.get("/api/wifi/options", W, async (_req, res) => {
    try {
      const s = await storage.getSettings() as any;
      res.json({ pricePerMb: n(s.wifiPricePerMb), voucherDays: n(s.wifiVoucherDays) || 30, portalUrl: s.wifiPortalUrl ?? "", networkName: s.wifiNetworkName ?? "", packages: (await wifiPackages()).filter((p) => p.active) });
    } catch (e) { fail(res, e); }
  });

  app.get("/api/wifi/report", W, async (req, res) => {
    try { res.json(await wifiReport(periodOf(req.query), req.query.kind)); } catch (e) { fail(res, e); }
  });
  app.get("/api/wifi/report/export", W, async (req, res) => {
    try {
      const period = periodOf(req.query);
      await sendWorkbook(res, buildWifiWorkbook(await wifiReport(period, req.query.kind), period), "Internet-Users", period);
    } catch (e) { fail(res, e); }
  });

  // Vouchers
  app.get("/api/wifi/vouchers", W, async (_req, res) => {
    try {
      const rows = await sql`SELECT v.*, (SELECT COALESCE(SUM(g.bytes_in + g.bytes_out), 0)::float8 FROM wifi_grants g WHERE g.subject_key = 'V:' || v.id) / 1048576 AS used_mb
        FROM wifi_vouchers v ORDER BY v.id DESC LIMIT 500` as any[];
      res.json(rows.map(voucherOut));
    } catch (e) { fail(res, e); }
  });

  app.post("/api/wifi/vouchers", W, async (req, res) => {
    let lock: string | null = null;
    try {
      const b = req.body ?? {};
      const st = await storage.getSettings() as any;
      // A package sets the price and the terms; otherwise the amount paid buys data at the price per MB.
      const pkg = b.packageId == null ? null : (await wifiPackages()).find((p) => p.id === Number(b.packageId) && p.active);
      if (pkg === undefined) throw new WifiError("That package is no longer sold. Choose another one.", 409);
      const rate = pkg ? null : n(st.wifiPricePerMb);
      if (rate !== null && !(rate > 0)) throw new WifiError("Set the Wi-Fi price per MB in Settings → Wi-Fi hotspot settings first.");
      const price = Math.round(n(b.amount) * 100) / 100;
      if (!(price > 0)) throw new WifiError("Enter the amount paid.");
      if (pkg && pkg.price !== price) throw new WifiError(`The price of ${pkg.name} is now KES ${pkg.price.toLocaleString("en-KE")}. Choose the package again.`, 409);
      const dataMb = pkg ? pkg.dataMb : Math.floor(price / rate!);
      if (!pkg && dataMb! < 1) throw new WifiError(`KES ${price} buys less than 1 MB at KES ${rate} per MB.`);
      const hours = pkg ? pkg.hours : (n(st.wifiVoucherDays) || 30) * 24;
      const devices = pkg ? pkg.devices : Math.max(1, n(st.wifiVoucherDevices) || 1);
      const ph = phone9(b.phone);
      if (!ph) throw new WifiError("Enter the customer's phone number. They sign in with it.");
      const customerName = String(b.customerName ?? "").trim() || null;
      const method = String(b.paymentMethod ?? "");
      if (!["cash", "mpesa", "card"].includes(method)) throw new WifiError("Choose how the customer paid.");
      const ref = normalizeRef(b.paymentReference);
      if (method !== "cash" && !isRealRef(ref)) throw new WifiError("Enter the payment reference (e.g. the M-Pesa code).");
      if (b.smsAmount != null && b.smsAmount !== "" && price > n(b.smsAmount)) throw new WifiError(`The payment message is for KES ${n(b.smsAmount).toLocaleString("en-KE")}, less than the KES ${price.toLocaleString("en-KE")} entered.`);
      if (isRealRef(ref)) {
        if (inFlight.has(ref)) throw new WifiError(duplicateRefMessage(ref, "another payment being saved right now"), 409);
        const where = await findReferenceUse(ref);
        if (where) throw new WifiError(duplicateRefMessage(ref, where), 409);
        lock = ref; inFlight.add(ref);
      }
      let code = "";
      for (let i = 0; i < 10 && !code; i++) {
        const c = newCode(6);
        const [hit] = await sql`SELECT 1 FROM wifi_vouchers WHERE code = ${c}` as any[];
        if (!hit) code = c;
      }
      const [v] = await sql`INSERT INTO wifi_vouchers (code, data_mb, price_per_mb, hours, devices, customer_name, phone, amount, payment_method, payment_reference, package_id, package_name, speed_mbps, sold_by, created_at)
        VALUES (${code}, ${dataMb}, ${rate}, ${hours}, ${devices}, ${customerName}, ${"0" + ph}, ${price}, ${method}, ${isRealRef(ref) ? ref : null}, ${pkg?.id ?? null}, ${pkg?.name ?? null}, ${pkg?.speedMbps ?? null}, ${who(req)}, ${Date.now()}) RETURNING *` as any[];

      try {
        const doc = await issueDocument(storage, {
          docType: "receipt", category: "wifi", sourceId: v.id, recipientName: customerName || `0${ph}`, issueDate: today(),
          lineItems: [{ description: pkg ? `Wi-Fi voucher ${code}: ${pkg.name} (${wifiTerms(pkg)})` : `Wi-Fi data voucher ${code}: ${dataMb!.toLocaleString("en-KE")} MB at KES ${rate} per MB`, quantity: 1, unitPrice: price, amount: price } as any],
          totalAmount: price, amountPaid: price, balance: 0, paymentAmount: price, paymentMethod: method, paymentReference: isRealRef(ref) ? ref : null,
          serviceLabel: "Wi-Fi hotspot",
        });
        if (doc?.id) { await sql`UPDATE wifi_vouchers SET document_id = ${doc.id} WHERE id = ${v.id}`; v.document_id = doc.id; }
      } catch (e: any) { console.warn(`[wifi] receipt for voucher ${v.id}: ${e?.message ?? e}`); }

      const net = String(st.wifiNetworkName ?? "").trim() || "the Chekata Wi-Fi";
      const message = `${customerName ? `Hi ${firstName(customerName)}, your` : "Your"} Chekata Wi-Fi voucher is ${code} for ${pkg ? `${pkg.name}: ${wifiTerms(pkg)}` : `${dataMb!.toLocaleString("en-KE")} MB`}. Connect to ${net} and the sign-in page opens: choose Voucher and sign in with this code and your phone number. ${pkg ? "The time starts at" : `Use it within ${hoursText(hours)} of`} first sign-in.`;
      let smsStatus = "not sent";
      if (b.sendSms !== false) {
        const r = await sendSms({ settings: st, to: `0${ph}`, message, source: "Wi-Fi voucher" });
        smsStatus = r.ok ? "sent" : `failed: ${r.error ?? ""}`.slice(0, 200);
        await sql`UPDATE wifi_vouchers SET sms_status = ${smsStatus} WHERE id = ${v.id}`;
      }
      res.status(201).json({ ...voucherOut(v), sms_status: smsStatus, message });
    } catch (e) { fail(res, e); } finally { if (lock) inFlight.delete(lock); }
  });

  app.post("/api/wifi/vouchers/:id/cancel", W, async (req, res) => {
    try {
      const reason = String(req.body?.reason ?? "").trim();
      if (reason.length < 3) throw new WifiError("Give a reason for cancelling.");
      const v = await oneAtATime(async () => {
        const [cur] = await sql`SELECT * FROM wifi_vouchers WHERE id = ${Number(req.params.id)}` as any[];
        if (!cur || cur.status !== "active") throw new WifiError("That voucher is already cancelled.", 409);
        const docs = cur.document_id ? [Number(cur.document_id)] : [], entries = await openEntriesFor(docs);
        const free = req.body?.freeReference === true && !!cur.payment_reference;
        await sql.begin(async (tx: any) => {
          await tx`UPDATE wifi_vouchers SET status = 'cancelled', cancelled_by = ${who(req)}, cancelled_at = ${Date.now()}, cancel_reason = ${reason},
            void_reference = ${free ? cur.payment_reference : null}, payment_reference = ${free ? null : cur.payment_reference} WHERE id = ${cur.id}`;
          await reverseMoney(tx, docs, entries, who(req), reason, `Wi-Fi voucher ${cur.code} cancelled`);
        });
        return cur;
      });
      await sql`UPDATE wifi_grants SET ended_at = ${Date.now()}, ended_by = ${who(req)} WHERE subject_key = ${`V:${v.id}`} AND ended_at IS NULL`;
      void saleCancelled("wifi", `Wi-Fi voucher ${v.code}`, Number(v.amount) || 0, who(req), reason, "/wifi");
      res.json({ ok: true });
    } catch (e) { fail(res, e); }
  });

  // Table Wi-Fi QR codes: each table gets a short code (made on first view) the patron login uses.
  app.get("/api/wifi/tables", W, async (_req, res) => {
    try {
      const rows = await sql`SELECT id, name, outlet, wifi_code FROM tables ORDER BY outlet, name` as any[];
      for (const t of rows) {
        if (t.wifi_code) continue;
        for (let i = 0; i < 10 && !t.wifi_code; i++) {
          const c = newCode(5);
          const [hit] = await sql`SELECT 1 FROM tables WHERE wifi_code = ${c}` as any[];
          if (!hit) { await sql`UPDATE tables SET wifi_code = ${c} WHERE id = ${t.id} AND wifi_code IS NULL`; t.wifi_code = c; }
        }
      }
      res.json(rows.map((t) => ({ id: t.id, name: t.name, outlet: t.outlet, wifiCode: t.wifi_code })));
    } catch (e) { fail(res, e); }
  });
  app.post("/api/wifi/tables/:id/new-code", W, async (req, res) => {
    try {
      let code = "";
      for (let i = 0; i < 10 && !code; i++) { const c = newCode(5); const [hit] = await sql`SELECT 1 FROM tables WHERE wifi_code = ${c}` as any[]; if (!hit) code = c; }
      const [t] = await sql`UPDATE tables SET wifi_code = ${code} WHERE id = ${Number(req.params.id)} RETURNING id` as any[];
      if (!t) throw new WifiError("Table not found", 404);
      res.json({ wifiCode: code });
    } catch (e) { fail(res, e); }
  });
}
