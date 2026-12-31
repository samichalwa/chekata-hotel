// Guest reviews live on chekata-billing (reviews.thechekata.com, source in /reviews). This side does two things:
//  - signs each guest's review link, so a review can be tied to a real stay and used once
//  - receives a private call for every new review and alerts the office
// Both use keys derived from the token the two servers already share for guest Wi-Fi.
import type { Express, Request } from "express";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql, storage } from "./storage";
import { officeAlert } from "./director";
import { sendSms } from "./sms";
import { requireModule } from "./auth";
import { may } from "./access-store";
import { getAutomationSettings } from "./automations";
import { buildReviewsWorkbook, sendWorkbook, periodOf, type ReviewRow } from "./area-reports";
import { getCurrentEnvironment, runWithEnvironment } from "./db-context";
import { automationSettingsSchema, isReviewSite, REVIEWS_STAFF_URL } from "@shared/automations";

const mac = (key: string, text: string) => createHmac("sha256", key).update(text).digest("hex");
const reviewKey = () => { const t = process.env.WIFI_RADIUS_TOKEN || ""; return t.length >= 24 ? mac(t, "chekata-reviews") : ""; };

/** The guest's own review link. Other sites (a Google link, say) are left as they are, and Test never makes a working link. */
export function guestReviewLink(link: string, bookingId: number): string {
  const key = reviewKey();
  if (!key || !isReviewSite(link) || getCurrentEnvironment() === "test") return link;
  return `${new URL(link).origin}/?g=${bookingId}-${mac(key, `stay:${bookingId}`).slice(0, 12)}`;
}

/** One review for one paid visit: c = bar or restaurant customer, b = order without one, m = movie ticket. Null when switched off, or in Test. */
export async function visitReviewLink(kind: "b" | "c" | "m", id: number): Promise<string | null> {
  const key = reviewKey();
  if (!key || getCurrentEnvironment() === "test" || !(await getAutomationSettings()).reviewCodesOn) return null;
  return `${new URL(REVIEWS_STAFF_URL).origin}/?g=${kind}${id}-${mac(key, `stay:${kind}${id}`).slice(0, 12)}`;
}
/** Orders of one customer share one review, however many receipts they got. */
export const orderReviewLink = (o: { id: number; customerId?: number | null }) => (o.customerId ? visitReviewLink("c", o.customerId) : visitReviewLink("b", o.id));

function allowed(req: Request): boolean {
  const key = reviewKey(), got = Buffer.from(String(req.headers["x-review-key"] ?? "")), want = Buffer.from(key ? mac(key, "alert") : "");
  if (!key || got.length !== want.length || !timingSafeEqual(got, want)) return false;
  // Only from the private network, and never through the public website (Nginx adds X-Forwarded-For).
  const ip = String(req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  return !req.headers["x-forwarded-for"] && (ip === "127.0.0.1" || /^10\.122\.(\d|1[0-5])\.\d+$/.test(ip));
}

const reviewSchema = z.object({
  id: z.number().int().positive(), rating: z.number().int().min(1).max(5), source: z.string().max(40), areas: z.string().max(200).default(""),
  comment: z.string().max(8000).default(""), name: z.string().max(400).default(""), phone: z.string().max(80).default(""),
  low: z.array(z.string().max(60)).max(40).default([]), menuWish: z.string().max(1500).default(""),
});

/** Active staff who can read reviews: the only people who can be alerted, since the alert opens them. */
async function reviewReaders() {
  return (await storage.listUsers()).filter((u) => u.active && may(u, "REV001"))
    .map((u) => ({ id: u.id, name: u.fullName, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.username) ? u.username : "" })).sort((x, y) => x.name.localeCompare(y.name));
}

/** Mounted before staff sign-in: called by the review service only. */
export function registerReviewAlertRoute(app: Express) {
  app.post("/api/internal/review-alert", async (req, res) => {
    if (!allowed(req)) return res.status(403).json({ error: "Forbidden" });
    const p = reviewSchema.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: "Bad review" });
    try {
      await runWithEnvironment("live", async () => {
        const r = p.data;
        const [row] = await sql`SELECT data FROM automation_settings WHERE id = 1` as any[];
        const a = automationSettingsSchema.parse(row ? JSON.parse(row.data) : {});
        if (!a.reviewAlertsOn) return;
        const title = `New review: ${r.rating} of 5${r.name ? ` from ${r.name}` : ""}`;
        // The service retries until it gets an answer; one review alerts once.
        const first = await sql`INSERT INTO automation_log (rule, ref, status, detail, created_at) VALUES ('review', ${String(r.id)}, 'alerted', ${`${r.rating} of 5${r.name ? ` · ${r.name}` : ""} · ${r.source}`}, ${Date.now()})
          ON CONFLICT (rule, ref) DO NOTHING RETURNING id` as any[];
        if (!first.length) return;
        const lines = [
          r.source, r.areas && `Used: ${r.areas}`, r.comment && `Comment: ${r.comment}`, r.low.length > 0 && `Rated low: ${r.low.join(", ")}`,
          r.menuWish && `Add to the menu: ${r.menuWish}`, r.phone && `Phone: ${r.phone}`,
        ].filter(Boolean) as string[];
        const brief = r.comment || (r.low.length ? `Rated low: ${r.low.join(", ")}` : r.areas || r.source);
        // Chosen people who can still read reviews; if nobody is chosen (or left), everyone with the right.
        const people = a.reviewAlertUsers.length ? (await reviewReaders()).filter((u) => a.reviewAlertUsers.includes(u.id)) : [];
        const only = people.length ? { ids: people.map((u) => u.id), emails: people.map((u) => u.email).filter(Boolean) } : undefined;
        await officeAlert("guest-reviews", { category: "review", title, body: brief.length > 160 ? `${brief.slice(0, 157)}...` : brief, lines, linkPath: "/guest-reviews" }, { base: (process.env.PUBLIC_BASE_URL || "https://hms.thechekata.com").replace(/\/$/, ""), only, office: a.reviewAlertOffice });
        const settings = await storage.getSettings();
        for (const to of a.reviewAlertPhones.split(/[,;\s]+/).filter(Boolean)) {
          await sendSms({ settings, to, message: `${title}. ${brief.length > 80 ? `${brief.slice(0, 77)}...` : brief}`, source: "Review alert" });
        }
      });
      res.json({ ok: true });
    } catch (e: any) { console.error("[reviews] alert:", e?.message ?? e); res.status(500).json({ error: "Not sent" }); }
  });
}

/** Opens the reviews for signed-in staff with the Guest Reviews right: a link that works once, within a minute. */
export function registerReviewStaffRoutes(app: Express) {
  app.get("/api/guest-reviews/open", requireModule("guest-reviews"), async (req, res) => {
    try {
      const key = reviewKey();
      if (!key) return res.status(503).json({ error: "Guest reviews are not connected on this server." });
      // From Test, reviews open to view only.
      const write = getCurrentEnvironment() !== "test";
      const user = (req as any).user, download = may(user, "REV002");
      const t = `${Math.floor(Date.now() / 1000) + 60}.${(write ? 1 : 0) + (download ? 2 : 0)}.${randomBytes(9).toString("hex")}`;
      res.set("Cache-Control", "no-store").json({ url: `${REVIEWS_STAFF_URL}/enter?t=${t}.${mac(key, `staff:${t}`).slice(0, 40)}` });
    } catch (e: any) { res.status(500).json({ error: e?.message ?? "Something went wrong" }); }
  });

  app.get("/api/guest-reviews/export", requireModule("guest-reviews"), async (req, res) => {
    try {
      const key = reviewKey();
      if (!key) return res.status(503).json({ error: "Guest reviews are not connected on this server." });
      const period = periodOf(req.query), t = String(Math.floor(Date.now() / 1000) + 60);
      const r = await fetch(`${process.env.REVIEWS_STAFF_URL || REVIEWS_STAFF_URL}/export?t=${t}.${mac(key, `export:${t}`).slice(0, 40)}`, { headers: { "User-Agent": "CHAIMS" }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`the review site answered ${r.status}`);
      await sendWorkbook(res, buildReviewsWorkbook(await r.json() as ReviewRow[], period), "Guest-Reviews", period);
    } catch (e: any) {
      if (e?.status === 400) return res.status(400).json({ error: e.message });
      console.error("[reviews] export:", e?.message ?? e);
      res.status(502).json({ error: "The reviews could not be fetched just now. Please try again." });
    }
  });

  // Who is told about a new review. Saving needs its own permission.
  app.get("/api/guest-reviews/alerts", requireModule("guest-reviews"), async (req, res) => {
    try {
      const a = await getAutomationSettings(), s = await storage.getSettings() as any;
      res.json({ on: a.reviewAlertsOn, codes: a.reviewCodesOn, users: a.reviewAlertUsers, office: a.reviewAlertOffice, phones: a.reviewAlertPhones, officeEmails: s.officeAlertEmails ?? "",
        people: await reviewReaders(), canChange: may((req as any).user, "REV004") });
    } catch (e: any) { res.status(500).json({ error: e?.message ?? "Something went wrong" }); }
  });
  app.put("/api/guest-reviews/alerts", requireModule("guest-reviews"), async (req, res) => {
    try {
      const p = z.object({ on: z.boolean(), codes: z.boolean().optional(), users: z.array(z.number().int().positive()).max(200), office: z.boolean(), phones: z.string().trim().max(200) }).safeParse(req.body);
      if (!p.success) return res.status(400).json({ error: "Check the details" });
      const phones = p.data.phones.split(/[,;]+/).map((x) => x.replace(/\s/g, "")).filter(Boolean);
      const bad = phones.find((x) => !/^(\+?254|0)\d{9}$/.test(x));
      if (bad) return res.status(400).json({ error: `Check the phone number ${bad}` });
      const known = new Set((await reviewReaders()).map((u) => u.id));
      const a = { ...await getAutomationSettings(), reviewAlertsOn: p.data.on, ...(p.data.codes === undefined ? {} : { reviewCodesOn: p.data.codes }), reviewAlertUsers: p.data.users.filter((id) => known.has(id)), reviewAlertOffice: p.data.office, reviewAlertPhones: phones.join(", ") };
      await sql`INSERT INTO automation_settings (id, data, updated_by, updated_at) VALUES (1, ${JSON.stringify(a)}, ${(req as any).user.fullName ?? (req as any).user.username}, ${Date.now()})
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
      res.json({ ok: true });
    } catch (e: any) { res.status(500).json({ error: e?.message ?? "Something went wrong" }); }
  });
}
