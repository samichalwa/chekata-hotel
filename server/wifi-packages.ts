// Wi-Fi packages (shared/wifi-packages.ts). A new package, a new price, or a change to what the price buys waits for approval like every other service price.
// The name, and switching a package on or off, save at once. Vouchers keep a copy of the terms they were sold with.
import type { Express, Request } from "express";
import { z } from "zod";
import { requireModule } from "./auth";
import { prepareChange } from "./changes";
import { idOf } from "./payables";
import { ShopError, kes, r2, wrap } from "./shop";
import { sql } from "./storage";
import { wifiData, wifiSpeed, wifiTime, type WifiPackage } from "@shared/wifi-packages";

type Row = Omit<WifiPackage, "id" | "active">;
const shape = (r: any): WifiPackage => ({ id: r.id, name: r.name, price: Number(r.price), hours: Number(r.hours), dataMb: r.data_mb == null ? null : Number(r.data_mb), speedMbps: r.speed_mbps == null ? null : Number(r.speed_mbps), devices: r.devices, active: !!r.active });
export const wifiPackages = async (): Promise<WifiPackage[]> => (await sql`SELECT * FROM wifi_packages ORDER BY price, hours, id` as any[]).map(shape);

const input = z.object({
  name: z.string().trim().min(2, "Enter a name").max(40, "Keep the name under 40 characters"),
  price: z.number({ error: "Enter the price" }).max(1_000_000, "The price is too large").transform((v) => r2(v)).refine((v) => v > 0, "Enter the price"),
  hours: z.number({ error: "Enter how long it lasts" }).min(0.5, "It must last at least half an hour").max(8760, "It can't last more than 365 days"),
  dataMb: z.number({ error: "Check the data limit" }).int("The data limit must come to a whole number of MB").min(1, "The data limit must be more than 0").max(10_485_760, "The data limit is too large").nullable(),
  speedMbps: z.number({ error: "Check the speed limit" }).min(0.1, "The speed limit must be at least 0.1 Mbps").max(1000, "The speed limit can't be more than 1,000 Mbps").nullable(),
  devices: z.number({ error: "Enter the number of devices" }).int("Devices must be a whole number from 1 to 10").min(1, "Devices must be a whole number from 1 to 10").max(10, "Devices must be a whole number from 1 to 10"),
});
function read(body: unknown): Row {
  const p = input.safeParse(body);
  if (!p.success) throw new ShopError(`${p.error.issues[0]?.message ?? "Check the details"}.`);
  return p.data;
}
const checkName = async (name: string, id?: number) => {
  if ((await wifiPackages()).some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw new ShopError(`There is already a package called ${name}.`, 409);
};
const cols = (p: Row) => ({ name: p.name, price: p.price, hours: p.hours, data_mb: p.dataMb, speed_mbps: p.speedMbps, devices: p.devices });
const TERMS: [keyof Row, string, (p: Row) => string][] = [["name", "Name", (p) => p.name], ["price", "Price", (p) => kes(p.price)], ["hours", "Lasts", (p) => wifiTime(p.hours)], ["dataMb", "Data", (p) => wifiData(p.dataMb)], ["speedMbps", "Speed", (p) => wifiSpeed(p.speedMbps)], ["devices", "Devices", (p) => String(p.devices)]];
/** A new package shows everything; a change shows only what is different. */
const lines = (p: Row, was: Row | null) => TERMS.filter(([k]) => (was ? was[k] !== p[k] : k !== "name")).map(([, label, text]) => ({ label, ...(was ? { from: text(was) } : {}), to: text(p) }));

/** Approved: the package is added or changed. */
export async function applyWifiPackage(c: any, p: { op: "add" | "change"; id?: number; value: Row; was?: Row }) {
  if (p.op === "change") {
    const now = (await wifiPackages()).find((x) => x.id === p.id);
    if (!now) throw new ShopError("That package no longer exists. Reject this change.", 409);
    if (JSON.stringify(cols(now)) !== JSON.stringify(cols(p.was!))) throw new ShopError("The package has changed since this was asked for. Reject it and ask again.", 409);
  }
  await checkName(p.value.name, p.id);
  if (p.op === "add") await sql`INSERT INTO wifi_packages ${sql({ ...cols(p.value), created_by: c.requested_by, created_at: Date.now() } as any)}`;
  else await sql`UPDATE wifi_packages SET ${sql(cols(p.value) as any)} WHERE id = ${p.id!}`;
}

export function registerWifiPackageRoutes(app: Express) {
  const S = requireModule("settings");
  const ask = async (req: Request, value: Row, was: WifiPackage | null) => (await (await prepareChange(req, {
    type: "price_change", amount: value.price, target: was ? `wifi_package:${was.id}` : `wifi_package:new:${value.name.toLowerCase()}`, title: `${was ? "Change" : "New"} Wi-Fi package: ${was?.name ?? value.name}`,
    lines: lines(value, was), payload: { kind: "wifi_package", op: was ? "change" : "add", id: was?.id, value, was }, page: "/settings/wifi", module: "settings",
  }))()).number;
  const load = async (req: Request) => { const x = (await wifiPackages()).find((p) => p.id === idOf(req)); if (!x) throw new ShopError("That package no longer exists.", 404); return x; };

  app.get("/api/wifi/packages", S, wrap(async (_req, res) => { res.json(await wifiPackages()); }));
  app.post("/api/wifi/packages", S, wrap(async (req, res) => { const v = read(req.body); await checkName(v.name); res.status(202).json({ number: await ask(req, v, null) }); }));
  app.patch("/api/wifi/packages/:id", S, wrap(async (req, res) => {
    const was = await load(req), v = read(req.body);
    await checkName(v.name, was.id);
    if (TERMS.some(([k]) => k !== "name" && was[k] !== v[k])) return res.status(202).json({ number: await ask(req, v, was) });
    await sql`UPDATE wifi_packages SET name = ${v.name} WHERE id = ${was.id}`;
    res.json({ number: null });
  }));
  app.post("/api/wifi/packages/:id/active", S, wrap(async (req, res) => {
    const was = await load(req);
    if (typeof req.body?.active !== "boolean") throw new ShopError("Say whether the package is on or off.");
    await sql`UPDATE wifi_packages SET active = ${req.body.active ? 1 : 0} WHERE id = ${was.id}`;
    res.json({ ok: true });
  }));
}
