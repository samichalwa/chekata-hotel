// Online bookings: the guest proves the phone number is theirs with a code sent by SMS, before paying or booking.
import type { Express } from "express";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { storage } from "./storage";
import { sendSms } from "./sms";
import { getCurrentEnvironment } from "./db-context";

const LIFE = 10 * 60_000, PROOF_LIFE = 3 * 3600_000, HOUR = 3600_000, WAIT = 60_000, TRIES = 5;
const PER_PHONE = 4, PER_ADDRESS = 30, ALL = 150; // codes an hour: one phone, one internet address (guests on the hotel Wi-Fi share one), everybody
const KEY = createHmac("sha256", process.env.SESSION_SECRET || "chekata-hotel-dev-secret-change-in-production").update("booking-phone").digest();
const codes = new Map<string, { code: string; until: number; tries: number }>(), sent = new Map<string, number[]>();
const PHONE_RE = /^(?:\+?254|0)?[17]\d{8}$/;
const phoneKey = (p: unknown) => { const s = String(p ?? "").replace(/[\s-]/g, ""); return PHONE_RE.test(s) ? s.slice(-9) : ""; };
const slot = (key: string) => `${getCurrentEnvironment()}:${key}`;
const sign = (key: string, until: number) => createHmac("sha256", KEY).update(slot(`${key}:${until}`)).digest("hex").slice(0, 40);
const recent = (k: string) => (sent.get(k) ?? []).filter((t) => Date.now() - t < HOUR);
setInterval(() => { for (const k of Array.from(sent.keys())) if (!recent(k).length) sent.delete(k); for (const [k, c] of Array.from(codes)) if (c.until < Date.now()) codes.delete(k); }, 10 * 60_000).unref?.();

/** Off when Settings says so, or when no SMS can be sent: bookings must not stop because of the SMS service. */
export const phoneCodeNeeded = (s: any) => !!s.onlinePhoneCode && !!s.smsEnabled && !!s.smsProvider;

/** Error text when the booking's phone number has not been confirmed, otherwise null. */
export function phoneCodeError(s: any, phone: string, proof: unknown): string | null {
  if (!phoneCodeNeeded(s)) return null;
  const m = /^(\d{13})\.([0-9a-f]{40})$/.exec(String(proof ?? "")), key = phoneKey(phone);
  if (m && key && Number(m[1]) > Date.now() && timingSafeEqual(Buffer.from(sign(key, Number(m[1]))), Buffer.from(m[2]))) return null;
  return "Confirm your mobile number first, with the code we send you by SMS.";
}

export function registerPhoneCodeRoutes(app: Express) {
  app.post("/api/public/phone-code", async (req, res) => {
    try {
      const key = phoneKey(req.body?.phone), s = await storage.getSettings() as any;
      if (!key) return res.status(400).json({ error: "Enter a valid Kenyan mobile number, e.g. 0712 345 678." });
      if (!phoneCodeNeeded(s)) return res.status(409).json({ error: "No code is needed. Refresh the page and book." });
      const limits: [string, number][] = [[slot(key), PER_PHONE], [`ip:${req.ip}`, PER_ADDRESS], ["all", ALL]], mine = recent(slot(key));
      if (mine.length && Date.now() - mine[mine.length - 1] < WAIT) return res.status(429).json({ error: "We have just sent you a code. Wait a minute before asking for another." });
      if (limits.some(([k, max]) => recent(k).length >= max)) return res.status(429).json({ error: `Too many codes were asked for. Please try again in an hour${s.hotelPhone ? `, or call ${s.hotelPhone}` : ""}.` });
      for (const [k] of limits) sent.set(k, [...recent(k), Date.now()]); // counted first, so quick repeated taps can't pass the limit
      const code = String(randomInt(100_000, 1_000_000));
      const r = await sendSms({ source: "Booking code", settings: s, to: `0${key}`, message: `${code} is your code to book at ${s.hotelName}. It lasts 10 minutes. If you did not ask for it, ignore this message.` });
      if (!r.ok) { console.error("[phone-code] not sent:", r.error); return res.status(503).json({ error: `We couldn't send the code. Check the number and try again${s.hotelPhone ? `, or call ${s.hotelPhone}` : ""}.` }); }
      codes.set(slot(key), { code, until: Date.now() + LIFE, tries: 0 });
      res.json({ sent: true });
    } catch (e: any) { console.error("[phone-code]", e?.message ?? e); res.status(500).json({ error: "We couldn't send the code. Please try again." }); }
  });

  app.post("/api/public/phone-code/check", (req, res) => {
    const key = phoneKey(req.body?.phone), c = codes.get(slot(key));
    if (!key || !c || c.until < Date.now()) return res.status(409).json({ error: "This code has expired. Ask for a new one." });
    if (String(req.body?.code ?? "").replace(/\s/g, "") !== c.code) {
      if (++c.tries >= TRIES) { codes.delete(slot(key)); return res.status(409).json({ error: "Too many wrong codes. Ask for a new one." }); }
      return res.status(400).json({ error: "That code is not right. Check the SMS and try again." });
    }
    codes.delete(slot(key));
    const until = Date.now() + PROOF_LIFE;
    res.json({ proof: `${until}.${sign(key, until)}`, until });
  });
}
