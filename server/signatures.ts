// Pictures kept in Settings → Stamps & signatures: each person's signature, and the logo on printed documents.
// A signature is tied to a document at the moment its owner approves it, so a later change never alters what was signed.
import type { Express, NextFunction, Request, Response } from "express";
import { sql } from "./storage";
import { idOf } from "./payables";
import { ShopError, who, wrap } from "./shop";
import { bytes, readImage } from "./stamp";
import { SIGNATURE_MIN, type SignatureSettings } from "@shared/stamp";

export const createSignatureTables = (db: any) => db.unsafe(`
CREATE TABLE IF NOT EXISTS staff_signatures (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, image TEXT NOT NULL, uploaded_by TEXT NOT NULL, uploaded_at BIGINT NOT NULL, ended_by TEXT, ended_at BIGINT);
CREATE UNIQUE INDEX IF NOT EXISTS staff_signatures_one ON staff_signatures (user_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS document_signatures (kind TEXT NOT NULL, doc_id INTEGER NOT NULL, signature_id INTEGER NOT NULL REFERENCES staff_signatures(id), signed_at BIGINT NOT NULL, PRIMARY KEY (kind, doc_id));
CREATE TABLE IF NOT EXISTS hotel_images (key TEXT PRIMARY KEY, image TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at BIGINT NOT NULL)`);

export type SignedKind = "purchase_order" | "payment_voucher" | "internal_requisition";
export type Signed = { image: Buffer; at: number };

/** The signature that was put on this document when it was approved, if its approver had one. */
export async function signatureOn(kind: SignedKind, id: number): Promise<Signed | null> {
  const [r] = await sql`SELECT s.image, d.signed_at FROM document_signatures d JOIN staff_signatures s ON s.id = d.signature_id WHERE d.kind = ${kind} AND d.doc_id = ${id}` as any[];
  return r ? { image: bytes(r.image), at: Number(r.signed_at) } : null;
}

const adminOnly = (req: Request, res: Response, next: NextFunction) => ((req as any).user?.isAdmin ? next() : void res.status(403).json({ error: "Only an administrator can open stamps and signatures." }));

export function registerSignatureRoutes(app: Express) {
  const P = "/api/settings/signatures";
  const reply = async (): Promise<SignatureSettings> => {
    const people = await sql`SELECT u.id, u.full_name, u.username, s.image, s.uploaded_by, s.uploaded_at FROM users u LEFT JOIN staff_signatures s ON s.user_id = u.id AND s.ended_at IS NULL WHERE u.active = 1 OR s.id IS NOT NULL ORDER BY LOWER(u.full_name), u.id` as any[];
    const [logo] = await sql`SELECT * FROM hotel_images WHERE key = 'logo'` as any[];
    return {
      people: people.map((p) => ({ id: p.id, name: p.full_name, username: p.username, image: p.image ?? null, by: p.uploaded_by ?? null, at: p.uploaded_at ? Number(p.uploaded_at) : null })),
      logo: logo ? { image: logo.image, by: logo.updated_by, at: Number(logo.updated_at) } : null,
    };
  };
  app.get(P, adminOnly, wrap(async (_req, res) => { res.json(await reply()); }));
  /** A picture replaces the signature, null removes it. Documents already signed keep the old one. */
  app.put(`${P}/:id`, adminOnly, wrap(async (req, res) => {
    const id = idOf(req), image = req.body?.image === null ? null : readImage(req.body?.image, "the signature", SIGNATURE_MIN.width, SIGNATURE_MIN.height);
    await sql.begin(async (tx: any) => {
      const [u] = await tx`SELECT active FROM users WHERE id = ${id} FOR UPDATE`;
      if (!u) throw new ShopError("That person no longer has a login.", 404);
      if (image && !u.active) throw new ShopError("That person's login is switched off, so a signature can't be added.", 409);
      await tx`UPDATE staff_signatures SET ended_by = ${who(req)}, ended_at = ${Date.now()} WHERE user_id = ${id} AND ended_at IS NULL`;
      if (image) await tx`INSERT INTO staff_signatures (user_id, image, uploaded_by, uploaded_at) VALUES (${id}, ${image}, ${who(req)}, ${Date.now()})`;
    });
    res.json(await reply());
  }));
  app.put("/api/settings/document-logo", adminOnly, wrap(async (req, res) => {
    if (req.body?.image === null) await sql`DELETE FROM hotel_images WHERE key = 'logo'`;
    else {
      const image = readImage(req.body?.image, "the logo");
      await sql`INSERT INTO hotel_images (key, image, updated_by, updated_at) VALUES ('logo', ${image}, ${who(req)}, ${Date.now()}) ON CONFLICT (key) DO UPDATE SET image = EXCLUDED.image, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    }
    res.json(await reply());
  }));
}
