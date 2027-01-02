// Wi-Fi packages: a voucher sold at a set price, for a set time, with optional data and speed limits.
export type WifiPackage = { id: number; name: string; price: number; hours: number; dataMb: number | null; speedMbps: number | null; devices: number; active: boolean };
export type WifiTerms = Pick<WifiPackage, "hours" | "dataMb" | "speedMbps" | "devices">;

export const wifiTime = (h: number) => { const days = h >= 24 && h % 24 === 0, x = days ? h / 24 : +h.toFixed(2); return `${x} ${days ? "day" : "hour"}${x === 1 ? "" : "s"}`; };
export const wifiData = (mb: number | null) => mb == null ? "Unlimited" : mb >= 1024 && mb % 1024 === 0 ? `${(mb / 1024).toLocaleString("en-KE")} GB` : `${mb.toLocaleString("en-KE")} MB`;
export const wifiSpeed = (mbps: number | null) => mbps == null ? "No limit" : `${mbps} Mbps`;
/** "1 day, unlimited data, 5 Mbps, 2 devices" */
export const wifiTerms = (p: WifiTerms) => [wifiTime(p.hours), p.dataMb == null ? "unlimited data" : wifiData(p.dataMb), p.speedMbps == null ? "" : wifiSpeed(p.speedMbps), `${p.devices} device${p.devices === 1 ? "" : "s"}`].filter(Boolean).join(", ");
