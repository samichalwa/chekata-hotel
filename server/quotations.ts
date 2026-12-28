// Quotations: a priced offer for rooms, halls and extras. It holds no date and posts nothing until the customer accepts; accepting makes the booking at the quoted prices.
import type { Express, Request } from "express";
import { randomBytes } from "node:crypto";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { bookHall, bookRoom, day, invoiceHall, invoiceRoom, priceLines, readContact, takenLines, type For } from "./booking-lines";
import { runWithEnvironment } from "./db-context";
import { hotelToday, notifyModuleUsers } from "./director";
import { ruleNote } from "./cancel-rule";
import { sendTransactionalEmail } from "./email";
import { createGroup } from "./groups";
import { oneAtATime } from "./guards";
import { idOf, isDate, nextNumber } from "./payables";
import { buildDocumentPdf } from "./pdf";
import { ShopError, kes, n, str, who, wrap } from "./shop";
import { stampFor } from "./stamp";
import { linesTotal, type BookingLine, type HallLine, type Quote, type QuoteSetup, type RoomLine } from "@shared/booking-lines";
import { firstName } from "@shared/names";

const P = "/api/quotations";
const setup = async (): Promise<QuoteSetup> => { const [s] = await sql`SELECT days, terms FROM quotation_setup WHERE id = 1` as any[]; return s ?? { days: 14, terms: "" }; };
const starts = (l: BookingLine) => (l.kind === "room" ? l.checkIn : l.date);
async function shape(r: any, check = false): Promise<Quote> {
  const lines = JSON.parse(r.lines_json) as BookingLine[], open = r.status === "draft" || r.status === "sent", late = open && r.expires_on < hotelToday();
  return { id: r.id, number: r.number, title: r.title, name: r.name, phone: r.phone, email: r.email, issuedOn: r.issued_on, expiresOn: r.expires_on, terms: r.terms, notes: r.notes, payer: r.payer, lines, total: n(r.total), status: late ? "expired" : r.status, token: r.token, createdBy: r.created_by,
    sentAt: r.sent_at ? Number(r.sent_at) : null, decidedAt: r.decided_at ? Number(r.decided_at) : null, decidedBy: r.decided_by, reason: r.reason, booked: r.booked_json ? JSON.parse(r.booked_json) : null, taken: check && open ? await takenLines(lines) : [] };
}
const row = async (id: number) => { const [r] = await sql`SELECT * FROM quotations WHERE id = ${id}` as any[]; if (!r) throw new ShopError("Quotation not found", 404); return r; };
async function read(b: any) {
  const name = str(b?.name, 120), title = str(b?.title, 120), expires = b?.expiresOn, lines = await priceLines(b?.lines);
  if (name.length < 2) throw new ShopError("Enter the customer's name.");
  if (title.length < 2) throw new ShopError("Say what the quotation is for.");
  if (!isDate(expires)) throw new ShopError("Enter the date the quotation is valid until.");
  if (expires < hotelToday()) throw new ShopError("The quotation can't be valid until a day that has passed.");
  if (!lines.length) throw new ShopError("Add at least one room, hall or extra.");
  if (lines.some((l) => starts(l) < hotelToday())) throw new ShopError("One of the dates has already passed.");
  const c = readContact(b, "customer");
  return { name, title, phone: c.phone, email: c.email, notes: c.notes, payer: c.payer, expires_on: expires as string, terms: str(b?.terms, 4000), lines_json: JSON.stringify(lines), total: linesTotal(lines) };
}
async function pdf(q: Quote) {
  const rule = await ruleNote([...(q.lines.some((l) => l.kind === "room") ? ["rooms" as const] : []), ...(q.lines.some((l) => l.kind === "hall") ? ["halls" as const] : [])]);
  return buildDocumentPdf(await storage.getSettings(), { docType: "quotation", docNumber: q.id, customDocNumber: q.number, category: "group_bill", recipientName: q.name, recipientEmail: q.email, issueDate: day(q.issuedOn), validUntil: day(q.expiresOn), lineItems: q.lines.map((l) => ({ label: l.label, detail: l.detail, amount: l.amount })),
    totalAmount: q.total, amountPaid: 0, balance: 0, notes: [`For: ${q.title}`, q.notes, q.terms && `Terms\n${q.terms}`, rule].filter(Boolean).join("\n\n"), stamp: await stampFor("quotation") });
}
const file = (res: any, q: Quote, b: Buffer) => { res.setHeader("Content-Type", "application/pdf"); res.setHeader("Content-Disposition", `inline; filename="quotation-${q.number}.pdf"`); res.send(b); };

/** One room or one hall becomes an ordinary booking. Anything more becomes a group booking. */
async function book(req: Request, q: Quote): Promise<NonNullable<Quote["booked"]>> {
  const f: For = { name: q.name, phone: q.phone, email: q.email, notes: `From quotation ${q.number}` }, [l] = q.lines, user = (req as any).user?.id;
  if (q.lines.length > 1 || l.kind === "extra") {
    const g = await createGroup(req, { name: q.name, contact: q.name, phone: q.phone, email: q.email, notes: `From quotation ${q.number}: ${q.title}`, payer: q.payer }, q.lines);
    return { kind: "group", id: g.id, label: `Group booking ${g.number}` };
  }
  const made = await oneAtATime(async () => { const t = await takenLines(q.lines); if (t.length) throw new ShopError(t.join(" "), 409); return l.kind === "room" ? { r: await bookRoom(l as RoomLine, f) } : { h: await bookHall(l as HallLine, f) }; });
  if (made.r) { await invoiceRoom(made.r, f); void notifyModuleUsers("accommodation", { category: "booking", title: `New booking: ${q.name}`, body: `${l.label}, ${l.detail}. ${kes(l.amount)}`, linkPath: "/accommodation" }, user); return { kind: "room", id: made.r.id, label: "Room booking" }; }
  await invoiceHall(made.h!, l as HallLine, f); void notifyModuleUsers("facilities", { category: "booking", title: `New event booking: ${q.name}`, body: `${l.label}, ${l.detail}. ${kes(l.amount)}`, linkPath: "/facilities" }, user);
  return { kind: "hall", id: made.h!.id, label: "Event booking" };
}

/** The link in the WhatsApp message. It opens without signing in, so it is added before the sign-in check. */
export function registerQuotationLink(app: Express) {
  app.get("/api/public/quotations/:id/pdf", (req, _res, next) => (req.query.env === "test" ? runWithEnvironment("test", next) : next()), wrap(async (req, res) => {
    const [r] = await sql`SELECT * FROM quotations WHERE id = ${idOf(req)} AND token = ${String(req.query.token ?? "")}` as any[];
    if (!r) throw new ShopError("Not found", 404);
    const q = await shape(r); file(res, q, await pdf(q));
  }));
}
export function registerQuotationRoutes(app: Express) {
  const A = requireModule("accommodation");
  app.get(P, A, wrap(async (_req, res) => { const rows = await sql`SELECT * FROM quotations ORDER BY id DESC` as any[], out: Quote[] = []; for (const r of rows) out.push(await shape(r, true)); res.json({ quotes: out, setup: await setup() }); }));
  app.get(`${P}/setup`, A, wrap(async (_req, res) => { res.json(await setup()); }));
  app.put(`${P}/setup`, A, wrap(async (req, res) => {
    const days = Number(req.body?.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new ShopError("Enter the number of days, from 1 to 365.");
    await sql`INSERT INTO quotation_setup (id, days, terms, updated_by, updated_at) VALUES (1, ${days}, ${str(req.body?.terms, 4000)}, ${who(req)}, ${Date.now()}) ON CONFLICT (id) DO UPDATE SET days = EXCLUDED.days, terms = EXCLUDED.terms, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    res.json(await setup());
  }));
  app.post(P, A, wrap(async (req, res) => {
    const v = await read(req.body), number = await nextNumber(sql, "quotation");
    const [r] = await sql`INSERT INTO quotations ${sql({ ...v, number, issued_on: hotelToday(), token: randomBytes(16).toString("hex"), created_by: who(req), created_at: Date.now() } as any)} RETURNING *` as any[];
    res.status(201).json(await shape(r, true));
  }));
  // A changed quotation starts again as a draft, with today's date.
  app.put(`${P}/:id`, A, wrap(async (req, res) => {
    const v = await read(req.body), [r] = await sql`UPDATE quotations SET ${sql({ ...v, issued_on: hotelToday(), status: "draft", sent_at: null, decided_at: null, decided_by: null, reason: null } as any)} WHERE id = ${idOf(req)} AND status <> 'accepted' RETURNING *` as any[];
    if (!r) { await row(idOf(req)); throw new ShopError("This quotation is accepted, so it can't be changed. Change the booking instead.", 409); }
    res.json(await shape(r, true));
  }));
  app.delete(`${P}/:id`, A, wrap(async (req, res) => { const d = await sql`DELETE FROM quotations WHERE id = ${idOf(req)} AND status = 'draft' RETURNING id`; if (!d.length) throw new ShopError("Only a draft can be deleted. Mark it as declined instead.", 409); res.status(204).end(); }));
  app.get(`${P}/:id/pdf`, A, wrap(async (req, res) => { const q = await shape(await row(idOf(req))); file(res, q, await pdf(q)); }));
  /** By email the PDF is attached. By WhatsApp the message with the PDF link is opened on the phone, and this only records it. */
  app.post(`${P}/:id/send`, A, wrap(async (req, res) => {
    const q = await shape(await row(idOf(req))), settings = await storage.getSettings();
    if (q.status !== "draft" && q.status !== "sent") throw new ShopError(q.status === "expired" ? "This quotation has expired. Change the date it is valid until first." : `This quotation is ${q.status}.`, 409);
    if (req.body?.by === "email") {
      if (!q.email) throw new ShopError("This customer has no email address. Add it first.");
      const hotel = settings.hotelName || "The Chekata", esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const r = await sendTransactionalEmail({ settings, to: q.email, toName: q.name, subject: `Quotation ${q.number} from ${hotel}`, attachment: { filename: `Quotation-${q.number}.pdf`, content: await pdf(q) },
        html: `<div style="font-family:Arial,sans-serif;color:#2a2118;line-height:1.5;"><p>Dear ${esc(firstName(q.name))},</p><p>Please find attached our quotation for ${esc(q.title)}.</p><p><strong>Total:</strong> ${kes(q.total)}<br/><strong>Valid until:</strong> ${day(q.expiresOn)}</p><p>Reply to this email or call ${esc(settings.hotelPhone || "us")} to confirm.</p><p>${esc(hotel)}</p></div>` });
      if (!r.ok) throw new ShopError(`The quotation was not sent. ${r.error ?? ""}`.trim(), 409);
    } else if (req.body?.by !== "whatsapp") throw new ShopError("Choose email or WhatsApp.");
    await sql`UPDATE quotations SET status = 'sent', sent_at = ${Date.now()} WHERE id = ${q.id} AND status IN ('draft', 'sent')`;
    res.json({ ok: true });
  }));
  app.post(`${P}/:id/decline`, A, wrap(async (req, res) => {
    const r = await sql`UPDATE quotations SET status = 'declined', decided_at = ${Date.now()}, decided_by = ${who(req)}, reason = ${str(req.body?.reason, 300) || null} WHERE id = ${idOf(req)} AND status IN ('draft', 'sent') RETURNING id`;
    if (!r.length) throw new ShopError("This quotation is already decided.", 409); res.json({ ok: true });
  }));
  app.post(`${P}/:id/accept`, A, wrap(async (req, res) => {
    const q = await shape(await row(idOf(req)), true);
    if (q.status === "expired") throw new ShopError("This quotation has expired. Change the date it is valid until first.", 409);
    if (q.status !== "draft" && q.status !== "sent") throw new ShopError(`This quotation is ${q.status}.`, 409);
    if (q.lines.some((l) => starts(l) < hotelToday())) throw new ShopError("One of the dates has already passed. Change the quotation first.", 409);
    if (q.taken.length) throw new ShopError(q.taken.join(" "), 409);
    // Claimed first, so pressing twice never books twice.
    const claim = await sql`UPDATE quotations SET status = 'accepted', decided_at = ${Date.now()}, decided_by = ${who(req)} WHERE id = ${q.id} AND status IN ('draft', 'sent') RETURNING id`;
    if (!claim.length) throw new ShopError("This quotation is already decided.", 409);
    try {
      const booked = await book(req, q);
      await sql`UPDATE quotations SET booked_json = ${JSON.stringify(booked)} WHERE id = ${q.id}`;
      res.json(booked);
    } catch (e) { await sql`UPDATE quotations SET status = ${q.sentAt ? "sent" : "draft"}, decided_at = NULL, decided_by = NULL WHERE id = ${q.id} AND booked_json IS NULL`; throw e; }
  }));
}
