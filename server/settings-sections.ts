// One address for each Settings screen. The permission codes for each are in shared/access-map.ts.
import type { Express, Request, Response } from "express";
import { insertSettingsSchema, type Settings } from "@shared/schema";
import { SETTINGS_SECTIONS, type SectionValues, type SettingsSection } from "@shared/settings-sections";
import { requireAdmin } from "./auth";
import { holdSettingPrices } from "./changes";
import { ShopError, wrap } from "./shop";
import { storage } from "./storage";

/** Limits that hold however the settings are saved. */
export function settingsProblem(data: Partial<Settings>): string | null {
  const outside = (v: unknown, min: number, max: number) => v !== undefined && !(Number.isInteger(v) && (v as number) >= min && (v as number) <= max);
  if (outside(data.loginMaxAttempts, 3, 50)) return "Wrong passwords allowed must be a whole number from 3 to 50.";
  if (outside(data.loginLockMinutes, 1, 1440)) return "Waiting time must be a whole number from 1 to 1440 minutes.";
  if (outside(data.onlineHoldHours, 0, 720)) return "Booking hold must be a whole number from 0 to 720 hours.";
  if (outside(data.onlineMaxUnpaid, 0, 50)) return "Unpaid bookings per phone number must be a whole number from 0 to 50.";
  return null;
}

export function registerSettingsSections(app: Express) {
  for (const name of Object.keys(SETTINGS_SECTIONS) as SettingsSection[]) {
    const s = SETTINGS_SECTIONS[name] as { saves: readonly (keyof Settings)[]; see?: readonly (keyof Settings)[]; secret?: keyof Settings };
    const show = (all: Settings): SectionValues => ({
      ...Object.fromEntries([...s.saves, ...(s.see ?? [])].filter((k) => k !== s.secret).map((k) => [k, all[k]])),
      ...(s.secret ? { keySaved: !!all[s.secret] } : {}),
    });
    app.get(`/api/settings/${name}`, requireAdmin, wrap(async (_req: Request, res: Response) => { res.json(show(await storage.getSettings())); }));
    app.put(`/api/settings/${name}`, requireAdmin, wrap(async (req: Request, res: Response) => {
      const sent = { ...(req.body ?? {}) } as Record<string, unknown>;
      if (Object.keys(sent).some((k) => !(s.saves as readonly string[]).includes(k))) throw new ShopError("Those settings are not on this screen.");
      if (s.secret && !String(sent[s.secret] ?? "").trim()) delete sent[s.secret]; // left blank: the saved key stays
      const read = insertSettingsSchema.partial().safeParse(sent);
      if (!read.success) throw new ShopError(`Check ${read.error.issues[0]?.path.join(".") || "the values"}: ${read.error.issues[0]?.message ?? "not valid"}.`);
      const data = read.data as Partial<Settings>, no = settingsProblem(data);
      if (no) throw new ShopError(no);
      const send = await holdSettingPrices(req, res, data);
      const saved = Object.keys(data).length ? await storage.updateSettings(data as any) : await storage.getSettings();
      await send();
      res.json(show(saved));
    }));
  }
}
