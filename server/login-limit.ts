// Sign-in protection: slows password guessing and reset-link flooding. Counts are kept in memory
// (one server process), so a restart clears them. The limits are editable in Settings > Users and access.
import type { Response } from "express";
import { storage } from "./storage";
import { runWithEnvironment } from "./db-context";

const attempts = new Map<string, number[]>();
const MAX_KEEP_MS = 24 * 3600_000;
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of Array.from(attempts)) if (now - (v[v.length - 1] ?? 0) > MAX_KEEP_MS) attempts.delete(k);
}, 10 * 60_000).unref?.();

const recent = (key: string, windowMs: number) => (attempts.get(key) ?? []).filter((t) => Date.now() - t < windowMs);
const add = (key: string, t: number) => attempts.set(key, [...(attempts.get(key) ?? []), t].slice(-1000));

/** The configured limits. One connection may miss 4 accounts' worth of attempts, since staff share the hotel's internet address. */
export async function signInLimits() {
  const s = await runWithEnvironment("live", () => storage.getSettings()) as any;
  const max = Math.min(50, Math.max(3, Math.round(Number(s.loginMaxAttempts)) || 5));
  const minutes = Math.min(1440, Math.max(1, Math.round(Number(s.loginLockMinutes)) || 15));
  return { max, perIp: max * 4, windowMs: minutes * 60_000 };
}

/**
 * Books an attempt against every key at once (before any slow work, so parallel requests can't slip through).
 * Returns the minutes to wait when a limit is already reached, otherwise an undo for a successful sign-in.
 */
export function takeAttempt(limits: { key: string; max: number }[], windowMs: number): { waitMinutes: number } | { undo: () => void } {
  let waitMs = 0;
  for (const { key, max } of limits) {
    const list = recent(key, windowMs);
    if (list.length >= max) waitMs = Math.max(waitMs, list[list.length - max] + windowMs - Date.now());
  }
  if (waitMs > 0) return { waitMinutes: Math.max(1, Math.ceil(waitMs / 60_000)) };
  const t = Date.now();
  for (const { key } of limits) add(key, t);
  return {
    undo: () => {
      for (const { key } of limits) {
        const list = attempts.get(key) ?? [];
        const i = list.lastIndexOf(t);
        if (i >= 0) list.splice(i, 1);
        if (!list.length) attempts.delete(key);
      }
    },
  };
}
export const clearAttempts = (key: string) => { attempts.delete(key); };

export function tooMany(res: Response, waitMinutes: number, what: string) {
  res.setHeader("Retry-After", String(waitMinutes * 60));
  return res.status(429).json({ error: `Too many ${what}. Try again in ${waitMinutes} minute${waitMinutes === 1 ? "" : "s"}.` });
}
