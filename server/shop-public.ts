// Hotel Shop, customer side: catalogue, guest check, print-file upload, orders, tracking, pay again. No sign-in.
import type { Express } from "express";
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomInt } from "node:crypto";
import { sql, storage } from "./storage";
import { SHOP_FILE_MAX, SHOP_FILE_TYPES, stageLabel, type ShopOrder } from "@shared/shop";
import { firstName } from "@shared/names";
import { notifyModuleUsers } from "./director";
import { sendSms } from "./sms";
import { getCurrentEnvironment } from "./db-context";
import { lastNameKey } from "./wifi";
import { checkMpesa, insertPayment, onePerPhone, rateLimit } from "./public-booking";
import { cartTotal, cleanPhone, fileRoot, holdReference, insertOrder, kes, loadOrders, n, products, r2, readCart, ShopError, shopSettings, stockLock, str, text, trackUrl, wrap } from "./shop";

const roomKey = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const zip = (b: Buffer) => b.subarray(0, 4).toString("hex") === "504b0304";
const jpg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;
const SIGNATURE: Record<string, (b: Buffer) => boolean> = {
  pdf: (b) => b.subarray(0, 1024).includes("%PDF-"), jpg, jpeg: jpg, png: (b) => b.subarray(0, 4).toString("hex") === "89504e47", docx: zip, xlsx: zip, pptx: zip,
};
const WAITING_LIMIT = 500 * 1024 * 1024; // files sent but not yet on an order

/** Room number or booking number, plus the last name on the booking. The guest must be checked in. */
async function findGuest(raw: any): Promise<{ id: number; guest_name: string; room: string; guest_email: string | null; guest_phone: string | null }> {
  const key = roomKey(raw?.room), name = lastNameKey(raw?.lastName);
  if (!key || name.length < 2) throw new ShopError("Enter your room or booking number and the last name on the booking.");
  const rows = await sql`SELECT b.id, b.guest_name, b.booking_ref, b.guest_email, b.guest_phone, r.name AS room FROM accommodation_bookings b JOIN rooms r ON r.id = b.room_id WHERE b.status = 'checked_in' ORDER BY b.id DESC` as any[];
  const hit = rows.find((b) => (roomKey(b.room) === key || (/^\d+$/.test(key) && String(b.room).replace(/\D/g, "") === key) || roomKey(b.booking_ref) === key)
    && lastNameKey(String(b.guest_name).trim().split(/\s+/).pop()) === name);
  if (!hit) throw new ShopError("We couldn't match those details to a checked-in guest. Check them, or order as a visitor.", 404);
  return hit;
}

// ---------- code for charging to a room ----------
// A room number and a last name are easy to overhear, so a room charge also needs a code sent to the phone on the booking.
const CODE_LIFE = 10 * 60_000, HOUR = 60 * 60_000, CODE_TRIES = 5, CODES_AN_HOUR = 3;
type RoomCode = { code: string; until: number; tries: number };
const roomCodes = new Map<string, RoomCode>(), codesSent = new Map<string, number[]>();
const codeKey = (bookingId: number) => `${getCurrentEnvironment()}:${bookingId}`; // Live and Test number their bookings separately

async function sendRoomCode(g: { id: number; guest_name: string; room: string; guest_phone: string | null }) {
  const digits = String(g.guest_phone ?? "").replace(/\D/g, "");
  if (digits.length < 9) throw new ShopError("There is no phone number on your booking. Ask reception to add it, or pay another way.", 409);
  const now = Date.now(), sent = (codesSent.get(codeKey(g.id)) ?? []).filter((t) => now - t < HOUR);
  if (sent.length >= CODES_AN_HOUR) throw new ShopError("We have already sent several codes to your phone. Please wait an hour, or pay another way.", 429);
  codesSent.set(codeKey(g.id), [...sent, now]); // counted first, so quick repeated taps can't pass the limit
  const code = String(randomInt(100_000, 1_000_000)), settings = await storage.getSettings();
  const r = await sendSms({ source: "Hotel shop", settings, to: g.guest_phone!, message: `${code} is your code to charge a Hotel Shop order to ${g.room}. It lasts 10 minutes. If you did not ask for it, do not share it${settings.hotelPhone ? ` and call ${settings.hotelPhone}` : ""}. - The Chekata` });
  if (!r.ok) { console.error("[shop] room code not sent:", r.error); throw new ShopError("We couldn't send the code to your phone. Please pay another way.", 503); }
  roomCodes.set(codeKey(g.id), { code, until: now + CODE_LIFE, tries: 0 });
  return digits.slice(-3);
}
/** Takes the code out of use. The caller puts it back if the order is then refused for another reason. */
function takeRoomCode(bookingId: number, given: unknown): RoomCode {
  const c = roomCodes.get(codeKey(bookingId));
  if (!c || c.until < Date.now()) { roomCodes.delete(codeKey(bookingId)); throw new ShopError("Your code has expired. Ask for a new one.", 409); }
  if (String(given ?? "").replace(/\s/g, "") !== c.code) {
    if (++c.tries >= CODE_TRIES) { roomCodes.delete(codeKey(bookingId)); throw new ShopError("Too many wrong codes. Ask for a new one.", 409); }
    throw new ShopError("That code is not right. Check the SMS and try again.");
  }
  roomCodes.delete(codeKey(bookingId));
  return c;
}

const publicOrder = (o: ShopOrder) => ({
  orderNo: o.orderNo, stage: o.stage, stageLabel: stageLabel(o.stage, o.fulfilment), fulfilment: o.fulfilment, roomName: o.fulfilment === "delivery" ? o.roomName : null, customerName: firstName(o.customerName ?? ""), createdAt: o.createdAt,
  subtotal: o.subtotal, deliveryFee: o.deliveryFee, total: o.total, payStatus: o.payStatus, payChoice: o.payChoice, cancelReason: o.cancelReason,
  lines: o.lines.map((l) => ({ name: l.name, quantity: l.quantity, unit: l.unit, amount: l.amount, note: l.note })), files: o.files.map((f) => ({ name: f.name })),
  receipt: o.document?.token ? `/api/public/documents/${o.document.id}/pdf?token=${o.document.token}` : null,
});
const byToken = async (t: unknown) => {
  const [o] = /^[a-f0-9]{24}$/.test(String(t)) ? await loadOrders(sql`WHERE o.token = ${String(t)}`) : [];
  if (!o) throw new ShopError("Order not found", 404);
  return o;
};

export function registerShopPublicRoutes(app: Express) {
  const FIFTEEN = 15 * 60_000;
  app.get("/store", (_req, res) => res.redirect(302, "/#/store"));

  app.get("/api/public/shop", rateLimit(120, FIFTEEN), wrap(async (_req, res) => {
    const s = await shopSettings(), h = await storage.getSettings(), open = s.onlineOpen && !!s.storeId;
    res.json({
      open, note: s.onlineNote, hours: s.hours, allowRoomCharge: s.allowRoomCharge && !!h.smsEnabled, allowPayOnCollection: s.allowPayOnCollection, deliveryFee: s.deliveryFee, hotelName: h.hotelName, hotelPhone: h.hotelPhone,
      mpesa: { type: h.mpesaPaymentType || "till", number: h.mpesaNumber, accountNumber: h.mpesaAccountNumber, businessName: h.mpesaBusinessName || h.hotelName },
      products: open ? (await products({ cost: false, onlineOnly: true })).map((p) => ({ id: p.id, kind: p.kind, name: p.name, category: p.category, price: p.price, unit: p.unit, description: p.description, imageUrl: p.imageUrl, needsFile: p.needsFile, available: p.available == null ? null : Math.min(99, Math.floor(p.available)) })) : [],
    });
  }));
  app.post("/api/public/shop/guest", rateLimit(10, FIFTEEN), wrap(async (req, res) => {
    const g = await findGuest(req.body);
    res.json({ firstName: firstName(g.guest_name), room: g.room });
  }));
  app.post("/api/public/shop/room-code", rateLimit(6, FIFTEEN), wrap(async (req, res) => {
    const s = await shopSettings();
    if (!s.onlineOpen || !s.allowRoomCharge) throw new ShopError("Charging to a room is not available right now.", 409);
    res.json({ phoneEnd: await sendRoomCode(await findGuest(req.body)) });
  }));
  app.post("/api/public/shop/files", rateLimit(20, FIFTEEN), wrap(async (req, res) => {
    if (!(await shopSettings()).onlineOpen) throw new ShopError("Online ordering is closed right now.", 409);
    const name = path.basename(str(req.body?.filename, 200)).replace(/[^\w .()-]/g, "_").slice(-120), ext = path.extname(name).slice(1).toLowerCase();
    if (!Object.keys(SIGNATURE).includes(ext) || !SHOP_FILE_TYPES[ext as keyof typeof SHOP_FILE_TYPES]) throw new ShopError("Send a PDF, Word, Excel, PowerPoint, JPG or PNG file.");
    const raw = String(req.body?.dataBase64 ?? ""), buf = Buffer.from(raw.slice(raw.indexOf(",") + 1), "base64");
    if (!buf.length) throw new ShopError("That file is empty.");
    if (buf.length > SHOP_FILE_MAX) throw new ShopError("That file is over 10 MB.");
    if (!SIGNATURE[ext](buf)) throw new ShopError("That file doesn't match its name. Save it again and retry.");
    const [w] = await sql`SELECT COALESCE(SUM(size), 0) AS b FROM shop_files WHERE order_id IS NULL AND removed_at IS NULL` as any[];
    if (n(w.b) + buf.length > WAITING_LIMIT) throw new ShopError("We can't take more files right now. Please bring it to the shop.", 503);
    fs.mkdirSync(fileRoot(), { recursive: true });
    const token = randomBytes(16).toString("hex"), stored = `${Date.now()}-${randomBytes(8).toString("hex")}.${ext}`;
    fs.writeFileSync(path.join(fileRoot(), stored), buf, { mode: 0o600 });
    await sql`INSERT INTO shop_files (token, name, ext, size, stored, created_at) VALUES (${token}, ${name}, ${ext}, ${buf.length}, ${stored}, ${Date.now()})`;
    res.status(201).json({ token, name, size: buf.length });
  }));

  app.post("/api/public/shop/orders", rateLimit(10, FIFTEEN), onePerPhone(wrap(async (req, res) => {
    const b = req.body ?? {}, s = await shopSettings();
    if (!s.onlineOpen || !s.storeId) throw new ShopError("Online ordering is closed right now.", 409);
    const phone = cleanPhone(b.guestPhone);
    if (!phone) throw new ShopError("Enter a Kenyan phone number, e.g. 0712 345 678.");
    const guest = b.guest ? await findGuest(b.guest) : null, name = guest ? guest.guest_name : str(b.guestName, 80);
    if (name.length < 2) throw new ShopError("Enter your name.");
    const delivery = b.fulfilment === "delivery", pay = String(b.payment ?? "");
    if (delivery && !guest) throw new ShopError("Room delivery is for guests staying with us. Choose pickup.");
    if (!["mpesa", "room", "collect"].includes(pay)) throw new ShopError("Choose how you will pay.");
    if (pay === "room" && (!guest || !s.allowRoomCharge)) throw new ShopError("Only checked-in guests can charge to a room.");
    if (pay === "collect" && !s.allowPayOnCollection) throw new ShopError("Please pay by M-Pesa.");
    const [open] = await sql`SELECT COUNT(*)::int AS c FROM shop_orders WHERE channel = 'online' AND phone = ${phone} AND sold_at IS NULL AND stage <> 'cancelled'` as any[];
    if (s.maxOpenOrders > 0 && open.c >= s.maxOpenOrders) throw new ShopError(`This phone number already has ${open.c} unpaid shop order${open.c === 1 ? "" : "s"}. Please collect or pay first.`, 409);
    const tokens = Array.from(new Set<string>((Array.isArray(b.files) ? b.files : []).map((x: unknown) => str(x, 40)).filter(Boolean))).slice(0, 10);
    const fee = delivery ? r2(n(s.deliveryFee)) : 0, token = randomBytes(12).toString("hex");

    const place = async (check: any) => {
      const orderNo = await storage.getNextSequenceNumber("shop_order");
      const o = await sql.begin(async (tx: any) => {
        await stockLock(tx);
        const cart = await readCart(b.lines, { online: true }, tx); // under the lock, so two orders can't take the last one
        if (cart.some((l) => l.product.needsFile) && !tokens.length) throw new ShopError("Add the file you want printed.");
        const row = await insertOrder(tx, cart, {
          order_no: orderNo, token, channel: "online", fulfilment: delivery ? "delivery" : "pickup", customer_type: guest ? "guest" : "walk_in", customer_name: name, phone, email: guest?.guest_email ?? null,
          booking_id: guest?.id ?? null, room_name: guest?.room ?? null, pay_choice: pay, pay_status: check ? "checking" : "unpaid", note: str(b.note, 400) || null, created_by: "Online",
        }, fee);
        if (check && check.amount + 0.5 < n(row.total)) throw new ShopError(`The message shows ${kes(check.amount)} but ${kes(n(row.total))} is due.`);
        if (tokens.length) {
          const f = await tx`UPDATE shop_files SET order_id = ${row.id} WHERE token IN ${tx(tokens)} AND order_id IS NULL AND removed_at IS NULL RETURNING id`;
          if (f.length !== tokens.length) throw new ShopError("One of your files is no longer available. Please add it again.", 409);
        }
        return row;
      }) as any;
      if (check) try {
        await insertPayment({ kind: "shop", targetRef: orderNo, guestName: name, guestPhone: phone, guestEmail: null, check, amountDue: n(o.total), rawMessage: str(b.mpesaMessage, 1000), summary: `Shop order ${orderNo}` });
      } catch (e) { await sql`UPDATE shop_orders SET stage = 'cancelled', pay_status = 'unpaid', cancel_reason = 'The payment could not be recorded' WHERE id = ${o.id}`; throw e; }
      return o;
    };
    let o: any;
    if (pay === "mpesa") {
      const check: any = await checkMpesa(b.mpesaMessage, r2(cartTotal(await readCart(b.lines, { online: true })) + fee));
      if (!check.ok) throw new ShopError(check.error);
      o = await holdReference(check.code, () => place(check));
    } else if (pay === "room") {
      const code = takeRoomCode(guest!.id, b.roomCode);
      try { o = await place(null); } catch (e) { if (!roomCodes.has(codeKey(guest!.id))) roomCodes.set(codeKey(guest!.id), code); throw e; }
    } else o = await place(null);
    void notifyModuleUsers("shop", { category: "booking", title: `New shop order ${o.order_no}`, page: "/shop/orders", linkPath: "/shop/orders",
      body: `${name}${guest ? ` (${guest.room})` : ""}: ${kes(n(o.total))}, ${delivery ? "room delivery" : "pickup"}, ${pay === "mpesa" ? "check the M-Pesa payment" : pay === "room" ? "charge to room" : "pay on collection"}.` });
    void text(phone, `Hi ${firstName(name)}, we have your shop order ${o.order_no} for ${kes(n(o.total))}. Follow it here: ${trackUrl(token)} - The Chekata`);
    if (pay === "room" && cleanPhone(guest!.guest_phone) !== phone) void text(guest!.guest_phone, `Shop order ${o.order_no} for ${kes(n(o.total))} will be charged to ${guest!.room}. If you did not order it, please tell reception. - The Chekata`);
    res.status(201).json({ token, orderNo: o.order_no });
  })));

  app.get("/api/public/shop/orders/:token", rateLimit(400, FIFTEEN), wrap(async (req, res) => { res.json(publicOrder(await byToken(req.params.token))); }));
  app.post("/api/public/shop/orders/:token/pay", rateLimit(8, FIFTEEN), wrap(async (req, res) => {
    const o = await byToken(req.params.token);
    if (o.stage === "cancelled" || o.soldAt) throw new ShopError("This order doesn't need a payment.", 409);
    if (o.payStatus === "checking") throw new ShopError("We already have your payment message and are checking it.", 409);
    const check: any = await checkMpesa(req.body?.mpesaMessage, o.total);
    if (!check.ok) throw new ShopError(check.error);
    await holdReference(check.code, async () => {
      const claimed = await sql`UPDATE shop_orders SET pay_status = 'checking', pay_choice = 'mpesa' WHERE id = ${o.id} AND total = ${o.total} AND pay_status = 'unpaid' AND sold_at IS NULL AND stage <> 'cancelled' RETURNING id` as any[];
      if (!claimed.length) throw new ShopError("This order changed. Refresh the page.", 409);
      try {
        await insertPayment({ kind: "shop", targetRef: o.orderNo, guestName: o.customerName ?? "", guestPhone: o.phone ?? "", guestEmail: null, check, amountDue: o.total, rawMessage: str(req.body?.mpesaMessage, 1000), summary: `Shop order ${o.orderNo}` });
      } catch (e) { await sql`UPDATE shop_orders SET pay_status = 'unpaid', pay_choice = ${o.payChoice} WHERE id = ${o.id}`; throw e; }
    });
    void notifyModuleUsers("shop", { category: "booking", title: `Payment sent for shop order ${o.orderNo}`, body: `M-Pesa ${check.code}, ${kes(check.amount)}. Check and confirm it.`, page: "/shop/orders", linkPath: "/shop/orders" });
    res.json(publicOrder(await byToken(req.params.token)));
  }));
}
