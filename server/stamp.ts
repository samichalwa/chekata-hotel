// The hotel stamp on documents: which documents carry it, the picture used, and the signature lines printed beside it.
import type { Express } from "express";
import PDFDocument from "pdfkit";
import { sql } from "./storage";
import { ShopError, who, wrap } from "./shop";
import { STAMP_DOCS, type StampDoc, type StampSettings } from "@shared/stamp";
import { STAMP_DATE, STAMP_INK, STAMP_LOGO, STAMP_RINGS, STAMP_TEXT } from "./stamp-art";

/** What to draw. `image` is empty for the hotel's own stamp, which is drawn as lines. */
export type Stamp = { image: Buffer | null };
export type SignLine = { label: string; name?: string | null; signature?: Buffer | null };

export const createStampTable = (db: any) => db.unsafe(`CREATE TABLE IF NOT EXISTS document_stamp (
  id INTEGER PRIMARY KEY CHECK (id = 1), docs TEXT NOT NULL, image TEXT, updated_by TEXT, updated_at BIGINT)`);

const KEYS = STAMP_DOCS.map((d) => d.key) as StampDoc[];
// What there was to choose from before each choice kept its own list.
const FIRST = ["invoice", "purchase_order", "payment_voucher", "credit_note", "picking_slip", "return_note"];
async function read() {
  const [r] = await sql`SELECT * FROM document_stamp WHERE id = 1` as any[];
  let docs = KEYS;
  // A kind added after the choice was made carries the stamp until it is switched off.
  if (r) try { const on = JSON.parse(r.docs) as string[], known = r.known ? JSON.parse(r.known) as string[] : FIRST; docs = KEYS.filter((k) => on.includes(k) || !known.includes(k)); } catch { /* keep them all */ }
  return { docs, image: (r?.image ?? null) as string | null, updatedBy: (r?.updated_by ?? null) as string | null, updatedAt: r?.updated_at ? Number(r.updated_at) : null };
}
export const bytes = (url: string) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64");

/** The logo put in by an administrator, or null for the one that came with the system. */
export async function ownLogo(): Promise<Buffer | null> {
  const [r] = await sql`SELECT image FROM hotel_images WHERE key = 'logo'` as any[];
  return r ? bytes(r.image) : null;
}

/** Ties the approver's signature to the document, in the same save as the approval. Without one, the line stays blank. */
export async function signFor(tx: any, kind: "purchase_order" | "payment_voucher" | "internal_requisition", id: number, userId: number) {
  await tx`DELETE FROM document_signatures WHERE kind = ${kind} AND doc_id = ${id}`;
  await tx`INSERT INTO document_signatures (kind, doc_id, signature_id, signed_at) SELECT ${kind}::text, ${id}::int, id, ${Date.now()}::bigint FROM staff_signatures WHERE user_id = ${userId} AND ended_at IS NULL`;
}

/** The stamp for this kind of document, or null when Settings leaves it off. */
export async function stampFor(kind: StampDoc): Promise<Stamp | null> {
  const s = await read();
  return s.docs.includes(kind) ? { image: s.image ? bytes(s.image) : null } : null;
}

/** Issued invoices keep the choice made when they were issued. One that was cancelled since then loses the stamp. */
export async function stampForIssued(d: { docType: string; category: string; sourceId: number }, stamped: unknown): Promise<Stamp | null> {
  if (!stamped || (d.docType !== "invoice" && d.docType !== "credit_note")) return null;
  if (d.docType === "invoice" && await cancelled(d.category, d.sourceId)) return null;
  const s = await read();
  return { image: s.image ? bytes(s.image) : null };
}
async function cancelled(category: string, id: number): Promise<boolean> {
  const one = async (q: any) => { const [r] = await q as any[]; return !r || r.status === "cancelled"; };
  if (category === "water_bill") return one(sql`SELECT status FROM water_bills WHERE id = ${id}`);
  if (category === "tenancy") return one(sql`SELECT status FROM rent_invoices WHERE id = ${id}`);
  if (category === "accommodation") return one(sql`SELECT status FROM accommodation_bookings WHERE id = ${id}`);
  if (category === "facility") return one(sql`SELECT status FROM facility_bookings WHERE id = ${id}`);
  // A group's invoice stands while any room, hall or extra of it does.
  if (category === "group_bill") return one(sql`SELECT CASE WHEN COUNT(*) FILTER (WHERE status <> 'cancelled') = 0 THEN 'cancelled' END AS status FROM (SELECT status FROM accommodation_bookings WHERE group_id = ${id}
    UNION ALL SELECT status FROM facility_bookings WHERE group_id = ${id} UNION ALL SELECT status FROM group_extras WHERE group_id = ${id}) x`);
  // Seats bought together share one invoice, so it stands while any of them does.
  if (category === "movie") return one(sql`SELECT CASE WHEN BOOL_AND(b.status = 'cancelled') THEN 'cancelled' END AS status FROM movie_seat_bookings a JOIN movie_seat_bookings b ON b.booking_ref = a.booking_ref WHERE a.id = ${id} GROUP BY a.id`);
  return false;
}

/** Draws the stamp with its centre at x, y. The date goes on the stamp's own date line. */
export function drawStamp(doc: PDFKit.PDFDocument, s: Stamp, x: number, y: number, size: number, date: string) {
  if (s.image) { doc.image(s.image, x - size / 2, y - size / 2, { fit: [size, size], align: "center", valign: "center" }); return; }
  doc.save().translate(x, y).scale(size / 50);
  for (const [r, w] of STAMP_RINGS) doc.circle(0, 0, r).lineWidth(w).stroke(STAMP_INK);
  doc.path(STAMP_TEXT).fill(STAMP_INK);
  const { from, to, y: line } = STAMP_DATE;
  doc.moveTo(from, line).lineTo(to, line).lineWidth(0.35).stroke(STAMP_INK);
  doc.save().translate(STAMP_LOGO.x, STAMP_LOGO.y).scale(STAMP_LOGO.scale);
  for (const p of STAMP_LOGO.paths) doc.path(p).fill(STAMP_INK, "even-odd");
  doc.restore();
  doc.font("Helvetica-Bold").fontSize(2.7);
  const wide = doc.widthOfString(date);
  if (wide > to - from) doc.fontSize((2.7 * (to - from)) / wide);
  doc.fillColor(STAMP_INK).text(date, from + (to - from - doc.widthOfString(date)) / 2, line - 2.6, { lineBreak: false });
  doc.restore();
}

/** A new page that says which document it belongs to. Returns where to go on writing. */
export function nextPage(doc: PDFKit.PDFDocument, what: string): number {
  doc.addPage();
  const { start, count } = doc.bufferedPageRange(), page = start + count;
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#6b6157").text(what, 50, 50, { width: 380, lineBreak: false }).font("Helvetica").text(`Page ${page}`, 445, 50, { width: 100, align: "right", lineBreak: false });
  return 72;
}

export const SIGN_H = 104;
/** Signature lines on the left, the stamp on the right. Takes SIGN_H of height from y. */
export function drawSignBlock(doc: PDFKit.PDFDocument, y: number, lines: SignLine[], stamp: Stamp | null, date: string) {
  const dark = "#2a2118", muted = "#6b6157";
  lines.forEach((l, i) => {
    const at = y + 34 + i * 48;
    // The signature stands on the line, to the right of the name when there is one.
    if (l.signature) try { doc.image(l.signature, l.name ? 170 : 50, at - 33, { fit: [l.name ? 120 : 170, 31], align: "center", valign: "bottom" }); } catch { /* the line stays blank */ }
    if (l.name) doc.font("Helvetica").fontSize(10).fillColor(dark).text(l.name, 50, at - 13, { width: l.signature ? 116 : 240, height: 12, ellipsis: true, lineBreak: false });
    doc.moveTo(50, at).lineTo(290, at).lineWidth(0.7).strokeColor(dark).stroke();
    doc.font("Helvetica").fontSize(9).fillColor(muted).text(l.label, 50, at + 5, { width: 240, lineBreak: false });
  });
  if (stamp) drawStamp(doc, stamp, 480, y + SIGN_H / 2, 100, date);
}

/** The same in a narrow column on the right, 134 high, for a page with little room left. */
export function drawSignBeside(doc: PDFKit.PDFDocument, y: number, stamp: Stamp, date: string) {
  drawStamp(doc, stamp, 445, y + 46, 92, date);
  doc.moveTo(350, y + 119).lineTo(545, y + 119).lineWidth(0.7).strokeColor("#2a2118").stroke();
  doc.font("Helvetica").fontSize(9).fillColor("#6b6157").text("Authorised signature, name and date", 350, y + 124, { width: 195, align: "center", lineBreak: false });
}

/** Signature lines and the stamp at the end of a report. They shrink to fit what is left of the page before `fresh` starts another. */
export function drawReportEnd(doc: PDFKit.PDFDocument, y: number, stamp: Stamp | null, fresh: () => number, date = stampDate(Date.now()), bottom = 780) {
  if (!stamp) return;
  y += 10;
  if (bottom - y < 76) y = fresh() + 6;
  if (bottom - y >= SIGN_H) return drawSignBlock(doc, y, [{ label: "Authorised signature" }, { label: "Name and date" }], stamp, date);
  doc.moveTo(50, y + 44).lineTo(290, y + 44).lineWidth(0.7).strokeColor("#2a2118").stroke();
  doc.font("Helvetica").fontSize(9).fillColor("#6b6157").text("Authorised signature, name and date", 50, y + 49, { width: 240, lineBreak: false });
  drawStamp(doc, stamp, 480, y + 38, 74, date);
}

export const stampDate = (t: number | string | null | undefined) => new Date(typeof t === "string" ? `${t}T12:00:00+03:00` : t ?? Date.now()).toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" });

const svg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-25 -25 50 50"><g fill="${STAMP_INK}">${STAMP_RINGS.map(([r, w]) => `<circle r="${r}" fill="none" stroke="${STAMP_INK}" stroke-width="${w}"/>`).join("")}<path d="${STAMP_TEXT}"/>`
  + `<path d="M${STAMP_DATE.from} ${STAMP_DATE.y}H${STAMP_DATE.to}" stroke="${STAMP_INK}" stroke-width=".35"/><g fill-rule="evenodd" transform="translate(${STAMP_LOGO.x} ${STAMP_LOGO.y}) scale(${STAMP_LOGO.scale})">${STAMP_LOGO.paths.map((p) => `<path d="${p}"/>`).join("")}</g></g></svg>`;

/** Only a real PNG or JPG that a PDF can hold. */
export function readImage(v: unknown, of = "the stamp", minWidth = 100, minHeight = 100): string {
  const bad = new ShopError(`Choose a PNG or JPG picture of ${of}.`);
  if (typeof v !== "string" || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v)) throw bad;
  const b = bytes(v), png = b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (b.length > 2 * 1024 * 1024) throw new ShopError("The picture is larger than 2 MB. Choose a smaller one.");
  if (!png && !(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) throw bad;
  if (png && (b.length < 33 || b.readUInt32BE(16) > 3000 || b.readUInt32BE(20) > 3000)) throw new ShopError("The picture is too large. Use one no more than 3000 pixels wide or high.");
  try {
    const img = (new PDFDocument() as any).openImage(b);
    if (!(img.width >= minWidth && img.height >= minHeight)) throw new ShopError(`The picture is too small. Use one at least ${minWidth} pixels wide and ${minHeight} pixels high.`);
    if (img.width > 3000 || img.height > 3000) throw new ShopError("The picture is too large. Use one no more than 3000 pixels wide or high.");
  } catch (e) { throw e instanceof ShopError ? e : bad; }
  return v;
}

export function registerStampRoutes(app: Express) {
  const admin = (req: any, res: any, next: any) => (req.user?.isAdmin ? next() : void res.status(403).json({ error: "Only an administrator can open stamps and signatures." }));
  const reply = async (): Promise<StampSettings> => { const s = await read(); return { docs: s.docs, custom: !!s.image, preview: s.image ?? `data:image/svg+xml;base64,${Buffer.from(svg()).toString("base64")}`, updatedBy: s.updatedBy, updatedAt: s.updatedAt }; };
  app.get("/api/settings/document-stamp", admin, wrap(async (_req, res) => { res.json(await reply()); }));
  /** `image`: a picture replaces the stamp, null goes back to the hotel's own, left out keeps what is there. */
  app.put("/api/settings/document-stamp", admin, wrap(async (req, res) => {
    const { docs, image } = req.body ?? {};
    if (!Array.isArray(docs) || docs.some((d) => !KEYS.includes(d))) throw new ShopError("Choose the documents that carry the stamp.");
    const next = image === undefined ? (await read()).image : image === null ? null : readImage(image);
    await sql`INSERT INTO document_stamp (id, docs, known, image, updated_by, updated_at) VALUES (1, ${JSON.stringify(docs)}, ${JSON.stringify(KEYS)}, ${next}, ${who(req)}, ${Date.now()})
      ON CONFLICT (id) DO UPDATE SET docs = EXCLUDED.docs, known = EXCLUDED.known, image = EXCLUDED.image, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    res.json(await reply());
  }));
}
