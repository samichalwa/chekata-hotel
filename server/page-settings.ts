// Small settings kept by a page of its own (handover, orders from the table, online check-in).
import { sql } from "./storage";
export async function pageSettings<T extends object>(key: string, start: T): Promise<T> {
  const [r] = await sql`SELECT value FROM page_settings WHERE key = ${key}` as any[];
  return { ...start, ...(r?.value ?? {}) };
}
export const savePageSettings = (key: string, value: object) => sql`INSERT INTO page_settings (key, value) VALUES (${key}, ${JSON.stringify(value)}::text::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
export const lookup = async (key: string): Promise<string[]> => (await sql`SELECT i.label FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = ${key} AND i.active = 1 ORDER BY i.sort_order, i.id` as any[]).map((x) => x.label);
export const wholeNumber = (v: unknown, min: number, max: number): number | null => { const x = Number(v); return v !== "" && v !== null && Number.isInteger(x) && x >= min && x <= max ? x : null; };
