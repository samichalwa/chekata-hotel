// Photos and papers kept with a record (vehicles, accidents, incidents). One table, so copying Live to Test finds every file.
import { sql } from "./storage";
import { ShopError, str } from "./shop";
import { saveBase64Upload } from "./uploads";
import type { RecordFile } from "@shared/vehicles";

export type NewFile = { label: string; data: string; mime: string };
/** Reads the photos sent with a form: [{ label, data: "data:image/jpeg;base64,…" }]. */
export function readFiles(v: unknown, max = 10): NewFile[] {
  if (!Array.isArray(v)) return [];
  if (v.length > max) throw new ShopError(`Add up to ${max} files at a time.`);
  return v.map((f: any) => {
    const m = /^data:([\w/+.-]+);base64,/.exec(String(f?.data ?? ""));
    if (!m) throw new ShopError("That file can't be read. Use a photo or a PDF.");
    return { label: str(f.label, 60) || "Photo", data: f.data as string, mime: m[1] };
  });
}
export function saveFile(category: string, data: string, mime: string): string {
  try { return saveBase64Upload({ category, dataBase64: data, mimeType: mime }).url; } catch (e: any) { throw new ShopError(e?.message ?? "That file can't be saved."); }
}
export async function addFiles(kind: string, recordId: number, files: NewFile[], by: string) {
  for (const f of files) { const url = saveFile("records", f.data, f.mime); await sql`INSERT INTO record_files (kind, record_id, label, url, added_by, added_at) VALUES (${kind}, ${recordId}, ${f.label}, ${url}, ${by}, ${Date.now()})`; }
}
export async function filesOf(kind: string): Promise<Map<number, RecordFile[]>> {
  const out = new Map<number, RecordFile[]>();
  for (const f of await sql`SELECT * FROM record_files WHERE kind = ${kind} ORDER BY id` as any[]) out.set(f.record_id, [...(out.get(f.record_id) ?? []), { id: f.id, label: f.label, url: f.url, by: f.added_by, at: Number(f.added_at) }]);
  return out;
}
