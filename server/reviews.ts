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
import { canWriteTable, requireModule } from "./auth";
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
        await officeAlert("guest-reviews", { category: "review", title, body: brief.length > 160 ? `${brief.slice(0, 157)}...` : brief, lines, linkPath: "/guest-reviews" }, { base: (process.env.PUBLIC_BASE_URL || "https://hms.thechekata.com").replace(/\/$/, "") });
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
      // From Test, or without the write right, reviews open to view only.
      const write = getCurrentEnvironment() !== "test" && await canWriteTable((req as any).user, "guest-reviews.reviews");
      const t = `${Math.floor(Date.now() / 1000) + 60}.${write ? 1 : 0}.${randomBytes(9).toString("hex")}`;
      res.set("Cache-Control", "no-store").json({ url: `${REVIEWS_STAFF_URL}/enter?t=${t}.${mac(key, `staff:${t}`).slice(0, 40)}` });
    } catch (e: any) { res.status(500).json({ error: e?.message ?? "Something went wrong" }); }
  });
}
