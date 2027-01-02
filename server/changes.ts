// Changes that wait for approval before they take effect: stock adjustments, service prices, supplier payment details, salary advances and booking exceptions.
// The Approval Matrix decides who reviews and approves. Until then the old price, stock or bank details stay in use.
import type { Express, Request, Response } from "express";
import { APPROVAL_DOCUMENT_TYPE_LABELS, APPROVAL_NO_AMOUNT_TYPES, type ApprovalMatrixRule } from "@shared/schema";
import { sql, storage } from "./storage";
import { ShopError, baseUrl, kes, n, r2, str, who, wrap } from "./shop";
import { actor, idOf, may, mustDecide, nextNumber } from "./payables";
import { notifyUserByFullName, notifyUserIds, officeAlert } from "./director";
import { sendTransactionalEmail } from "./email";
import { mayRead } from "./item-card";
import { decidersOf } from "./approvals";
import { applyWaste } from "./waste";
import { tripDecided } from "./vehicles";
import { applyRoomPrice } from "./room-prices";
import { applyWifiPackage } from "./wifi-packages";
import { EXCEPTION_TARGET, applyException, closeSettledExceptions, type ExceptionType } from "./booking-exceptions";

export type ChangeType = "stock_adjustment" | "price_change" | "supplier_payment_details" | "salary_advance" | "vehicle_trip" | ExceptionType;
type MatrixType = ChangeType | "payroll";
export type ChangeLine = { label: string; from?: string; to: string };
const MODULE: Record<ChangeType, Parameters<typeof officeAlert>[0]> = { stock_adjustment: "inventory", price_change: "settings", supplier_payment_details: "finance-daily", salary_advance: "payroll", vehicle_trip: "maintenance", room_without_payment: "accommodation", event_without_payment: "facilities", checkin_without_id: "accommodation", checkout_with_balance: "accommodation" };
const isException = (type: string): type is ExceptionType => type in EXCEPTION_TARGET;
/** These carry no amount, so any active rule for them applies. */
const NO_AMOUNT = new Set<string>(APPROVAL_NO_AMOUNT_TYPES);
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

const hasReviewer = (r: ApprovalMatrixRule) => r.reviewerUserId != null || !!r.reviewerPosition?.trim();
/** The rule for this change. Without one the change is refused, and the message says what to add. */
export async function mustHaveRule(type: MatrixType, amount: number): Promise<ApprovalMatrixRule> {
  const rule = NO_AMOUNT.has(type) ? (await storage.listApprovalMatrixRules()).find((r) => r.documentType === type && r.active) : await storage.resolveApprovalRuleByAmount(type, amount);
  if (!rule) throw new ShopError(`No approval rule covers ${APPROVAL_DOCUMENT_TYPE_LABELS[type]}${NO_AMOUNT.has(type) ? "" : ` of ${kes(amount)}`}. Add one under System Administration, Approval matrix, then try again.`, 409);
  return rule;
}
/** Tells the people named by the rule for this step, by bell, push and email. */
export async function tellDeciders(rule: ApprovalMatrixRule | undefined, stage: "review" | "approve", title: string, body: string, requestedBy?: string | null, staffId?: number | null) {
  try {
    const people = await decidersOf(storage, rule, stage, requestedBy, staffId);
    await notifyUserIds(people.map((u) => u.id), { category: "approval", title, body, linkPath: "/approvals" });
    const settings = await storage.getSettings();
    for (const u of people) if (/@/.test(u.username)) await sendTransactionalEmail({ settings, to: u.username, toName: u.fullName, subject: title, html: `<p>${esc(body)}</p><p><a href="${baseUrl()}/#/approvals">Open Approvals</a></p>` }).catch(() => null);
  } catch (e) { console.error("[changes] notify:", e); }
}

export type NewChange = { type: ChangeType; amount: number; target?: string | null; title: string; lines: ChangeLine[]; payload: any; page: string; note?: string; staffId?: number | null; module?: Parameters<typeof officeAlert>[0] };
/** Checks everything that could refuse a change, so nothing else is saved first. Call the result to send it for approval. */
export async function prepareChange(req: Request, c: NewChange) {
  const rule = await mustHaveRule(c.type, c.amount);
  if (isException(c.type)) await closeSettledExceptions();
  if (c.target) {
    const [w] = await sql`SELECT number FROM held_changes WHERE target = ${c.target} AND status IN ('pending_review', 'pending_approval') LIMIT 1` as any[];
    if (w) throw new ShopError(`${w.number} is already waiting for approval on this record. Approve, reject or cancel it first.`, 409);
  }
  return async () => {
    const status = hasReviewer(rule) ? "pending_review" : "pending_approval";
    const row = await sql.begin(async (tx: any) => {
      const number = await nextNumber(tx, "held_change");
      const [x] = await tx`INSERT INTO held_changes (number, type, module, status, rule_id, target, title, lines_json, amount, payload_json, page, staff_id, requested_by, requested_by_id, created_at)
        VALUES (${number}, ${c.type}, ${c.module ?? MODULE[c.type]}, ${status}, ${rule.id}, ${c.target ?? null}, ${c.title}, ${JSON.stringify(c.lines)}, ${r2(c.amount)}, ${JSON.stringify(c.payload)}, ${c.page}, ${c.staffId ?? null}, ${who(req)}, ${(req as any).user?.id ?? null}, ${Date.now()}) RETURNING *`;
      return x;
    }).catch((e: any) => { throw e?.code === "23505" ? new ShopError("Another change to this record has just been sent for approval.", 409) : e; }) as any;
    void tellDeciders(rule, status === "pending_review" ? "review" : "approve", `Approval needed: ${row.number}`, `${APPROVAL_DOCUMENT_TYPE_LABELS[c.type]} from ${who(req)}: ${c.title}.${c.note ? ` ${c.note}` : ""}`, who(req), c.staffId);
    return row as { id: number; number: string; status: string };
  };
}

// ---------- service prices ----------
type Col = [key: string, column: string, label: string, kind?: "text" | "bands"];
type Price = { table: string; name: string | null; what: string; page: string; module: Parameters<typeof officeAlert>[0]; cols: Col[]; key?: string };
const PRICES: Record<string, Price> = {
  room: { table: "rooms", name: "name", what: "Room", page: "/settings/rates", module: "accommodation", cols: [["rate", "rate", "Rate per night"]] },
  facility: { table: "facilities", name: "name", what: "Hall", page: "/settings/rates", module: "facilities", cols: [["rate", "rate", "Rate"], ["rateType", "rate_type", "Charged", "text"]] },
  movie: { table: "movie_shows", name: "name", what: "Show", page: "/settings/rates", module: "movie-room", cols: [["ticketPrice", "ticket_price", "Ticket price"]] },
  movie_ticket: { table: "settings", name: null, what: "Standard movie ticket", page: "/settings/rates", module: "movie-room", key: "movie_ticket", cols: [["movieTicketPrice", "movie_ticket_price", "Ticket price"]] },
  extra: { table: "rate_extras", name: "name", what: "Extra", page: "/settings/rates", module: "accommodation", cols: [["price", "price", "Price"]] },
  bucket: { table: "water_bucket_prices", name: "label", what: "Bucket", page: "/water-sales/pricing", module: "water-sales", cols: [["price", "price", "Price"]] },
  tariff: { table: "water_tariffs", name: "name", what: "Water tariff", page: "/water-sales/metered", module: "water-sales", cols: [["bands", "bands_json", "Rate per unit", "bands"], ["serviceCharge", "service_charge", "Service charge"], ["minimumCharge", "minimum_charge", "Minimum charge"]] },
  water: { table: "settings", name: null, what: "Bulk water", page: "/water-sales/pricing", module: "water-sales", key: "water", cols: [["waterRatePerLitre", "water_rate_per_litre", "Rate per litre"]] },
  electricity: { table: "settings", name: null, what: "Electricity", page: "/meter-readings", module: "tenants", key: "electricity", cols: [["electricityRate", "electricity_rate", "Rate per kWh"]] },
  wifi: { table: "settings", name: null, what: "Wi-Fi", page: "/settings/wifi", module: "settings", key: "wifi", cols: [["wifiPricePerMb", "wifi_price_per_mb", "Price per MB"]] },
  lease: { table: "tenancy_leases", name: null, what: "Lease electricity", page: "/tenants/leases", module: "tenants", cols: [["electricityRatePerUnit", "electricity_rate_per_unit", "Rate per kWh"]] },
};
const bandsOf = (v: unknown): any[] => { try { return typeof v === "string" ? JSON.parse(v) : Array.isArray(v) ? v : []; } catch { return []; } };
const bandText = (v: unknown) => bandsOf(v).map((b) => `${b.upTo == null ? "above" : `up to ${b.upTo}`}: ${n(b.rate)}`).join(", ").replace(/^above: /, "") || "none";
const same = (a: unknown, b: unknown, kind?: string) => kind === "bands" ? bandText(a) === bandText(b) : kind === "text" ? String(a ?? "") === String(b ?? "") : Math.abs(n(a) - n(b)) < 1e-6;
const show = (v: unknown, kind?: string) => kind === "bands" ? bandText(v) : kind === "text" ? String(v ?? "none").replace(/_/g, " ") : `KES ${n(v).toLocaleString("en-KE", { maximumFractionDigits: 4 })}`;

/**
 * Takes changed prices out of `data` and returns the function that sends them for approval. The rest of the record saves as usual.
 * The reply carries the change number, and the screen then says the price is waiting.
 */
export async function holdPrices(req: Request, res: Response, kind: keyof typeof PRICES, id: number, data: Record<string, any>): Promise<() => Promise<void>> {
  const p = PRICES[kind], [cur] = await sql`SELECT * FROM ${sql(p.table)} WHERE id = ${id}` as any[];
  const none = async () => {};
  if (!cur) return none;
  const changed = p.cols.filter(([k, c, , t]) => data[k] !== undefined && !same(data[k], cur[c], t));
  if (!changed.length) return none;
  const to = Object.fromEntries(changed.map(([k]) => [k, data[k]])), from = Object.fromEntries(changed.map(([k, c]) => [k, cur[c]]));
  const values = changed.flatMap(([k, , , t]) => (t === "bands" ? bandsOf(to[k]).map((b) => n(b.rate)) : t === "text" ? [n(data.rate ?? cur.rate)] : [n(to[k])]));
  if (values.some((v) => v < 0)) throw new ShopError("A price can't be negative.");
  const name = p.name ? cur[p.name] ?? `#${id}` : "", send = await prepareChange(req, {
    type: "price_change", amount: Math.max(0, ...values), target: `${kind}:${id}`, title: `${p.what}${name ? ` ${name}` : kind === "lease" ? ` #${id}` : ""} price`,
    lines: changed.map(([k, , label, t]) => ({ label, from: show(from[k], t), to: show(to[k], t) })), payload: { kind, id, from, to }, page: p.page, module: p.module,
  });
  for (const [k] of changed) delete data[k];
  return async () => { const c = await send(); res.setHeader("X-Held-Change", c.number); };
}
/** Settings hold three service prices. Each waits on its own. */
export async function holdSettingPrices(req: Request, res: Response, data: Record<string, any>) {
  const sends: (() => Promise<void>)[] = []; for (const k of ["water", "electricity", "wifi", "movie_ticket"]) sends.push(await holdPrices(req, res, k, 1, data));
  return async () => { for (const s of sends) await s(); };
}

// ---------- supplier payment details ----------
export const SUPPLIER_BANK: [key: string, column: string, label: string][] = [["bankName", "bank_name", "Bank"], ["bankBranch", "bank_branch", "Branch"], ["bankAccountName", "bank_account_name", "Account name"], ["bankAccountNumber", "bank_account_number", "Account number"]];

// ---------- taking effect ----------
const APPLY: Record<ChangeType, (c: any, p: any, by: string) => Promise<void>> = {
  stock_adjustment: async (c, p) => {
    if (p.wasteId) return applyWaste(c, p);
    await storage.createStockAdjustment({ ...p, createdBy: c.requested_by, notes: [p.notes, c.number].filter(Boolean).join(", ") });
  },
  price_change: async (c, p) => {
    if (p.kind === "room_price") return applyRoomPrice(c, p);
    if (p.kind === "wifi_package") return applyWifiPackage(c, p);
    const d = PRICES[p.kind], cols = d.cols.filter(([k]) => k in p.to);
    await sql.begin(async (tx: any) => {
      const [cur] = await tx`SELECT * FROM ${tx(d.table)} WHERE id = ${p.id} FOR UPDATE`;
      if (!cur) throw new ShopError("That record no longer exists. Reject this change.", 409);
      if (p.kind === "lease" && cur.status !== "active") throw new ShopError("This lease has ended. Reject this change.", 409);
      if (cols.some(([k, c, , t]) => !same(cur[c], p.from[k], t))) throw new ShopError("The price has changed since this was asked for. Reject it and ask again.", 409);
      await tx`UPDATE ${tx(d.table)} SET ${tx(Object.fromEntries(cols.map(([k, c, , t]) => [c, t === "bands" ? JSON.stringify(bandsOf(p.to[k])) : p.to[k]])))} WHERE id = ${p.id}`;
    });
  },
  supplier_payment_details: async (_c, p) => {
    const cols = SUPPLIER_BANK.filter(([k]) => k in p.to);
    await sql.begin(async (tx: any) => {
      const [cur] = await tx`SELECT * FROM suppliers WHERE id = ${p.supplierId} FOR UPDATE`;
      if (!cur) throw new ShopError("That supplier no longer exists. Reject this change.", 409);
      if (cols.some(([k, c]) => (cur[c] ?? null) !== (p.from[k] ?? null))) throw new ShopError("The bank details have changed since this was asked for. Reject it and ask again.", 409);
      await tx`UPDATE suppliers SET ${tx(Object.fromEntries(cols.map(([k, c]) => [c, p.to[k]])))} WHERE id = ${p.supplierId}`;
    });
  },
  salary_advance: async (c, p, by) => {
    await sql`INSERT INTO salary_advances (number, staff_id, amount, months, first_month, reason, status, change_id, created_by, created_at, approved_by, approved_at)
      VALUES (${c.number}, ${p.staffId}, ${p.amount}, ${p.months}, ${p.firstMonth}, ${p.reason}, 'approved', ${c.id}, ${c.requested_by}, ${Number(c.created_at)}, ${by}, ${Date.now()})`;
  },
  vehicle_trip: (c) => tripDecided(c.id, "ready"),
  room_without_payment: applyException, event_without_payment: applyException, checkin_without_id: applyException, checkout_with_balance: applyException,
};
const WAITING = ["pending_review", "pending_approval"];
const DONE: Record<ChangeType, string> = { stock_adjustment: "Stock and Finance are updated.", price_change: "The new price is now in use.", supplier_payment_details: "The new bank details are now in use.", salary_advance: "It can now be paid.", vehicle_trip: "The trip can start.",
  room_without_payment: "The booking is confirmed.", event_without_payment: "The booking is confirmed.", checkin_without_id: "The guest is checked in.", checkout_with_balance: "The guest is checked out. The balance stays on the list of money owed." };
const seesBank = (req: Request) => mayRead(req, "finance-daily", "/api/finance/supplier-bills");

async function view(req: Request, c: any) {
  const u = actor(req), waiting = WAITING.includes(c.status), mine = Number(c.requested_by_id) === u.id, decide = waiting && await mayDecide(c, u);
  const hide = c.type === "supplier_payment_details" && !decide && !seesBank(req);
  return { id: c.id, number: c.number, type: c.type, typeLabel: APPROVAL_DOCUMENT_TYPE_LABELS[c.type as ChangeType], status: c.status, title: c.title, target: c.target, amount: NO_AMOUNT.has(c.type) ? null : n(c.amount), page: c.page,
    lines: hide ? [] : JSON.parse(c.lines_json), requestedBy: c.requested_by, createdAt: Number(c.created_at), reviewedBy: c.reviewed_by, decidedBy: c.decided_by, decidedAt: c.decided_at ? Number(c.decided_at) : null, reason: c.reason, canDecide: decide, canCancel: waiting && (mine || !!u.isAdmin) };
}
async function mayDecide(c: any, u: { id: number; isAdmin: number }) {
  if (!(await may(c.rule_id, c.status, u))) return false;
  if (u.isAdmin) return true;
  if (Number(c.requested_by_id) === u.id) return false;
  return storage.assertNotOwnRequest(u, c.requested_by, c.staff_id).then(() => true, () => false);
}
const load = async (req: Request) => { await closeSettledExceptions(); const [c] = await sql`SELECT * FROM held_changes WHERE id = ${idOf(req)}` as any[]; if (!c) throw new ShopError("Change not found", 404); return c; };
/** The changes this person can decide now. Shown with the other approvals. */
export async function changesToDecide(user: any) {
  await closeSettledExceptions();
  const rows = await sql`SELECT * FROM held_changes WHERE status IN ('pending_review', 'pending_approval') ORDER BY id` as any[], u = { id: user.id, isAdmin: user.isAdmin };
  const mine = []; for (const c of rows) if (await mayDecide(c, u)) mine.push(c);
  return mine.map((c) => ({ id: c.id as number, at: Number(c.created_at) as number | null }));
}

export function registerChangeRoutes(app: Express) {
  // `scope=decide`: what this person can decide. Otherwise the changes of one type or record, for the screen they belong to.
  app.get("/api/changes", wrap(async (req, res) => {
    const u = actor(req), type = str(req.query.type, 40), target = str(req.query.target, 60);
    await closeSettledExceptions();
    if (req.query.scope === "decide") {
      const rows = await sql`SELECT * FROM held_changes WHERE status IN ('pending_review', 'pending_approval') ORDER BY id DESC` as any[], out = [];
      for (const c of rows) if (await mayDecide(c, u)) out.push(await view(req, c));
      return res.json(out);
    }
    const kinds = target.split(",").filter(Boolean);
    const rows = (await sql`SELECT * FROM held_changes WHERE type = ${type} AND (status IN ('pending_review', 'pending_approval') OR created_at > ${Date.now() - 30 * 86400e3}) ORDER BY id DESC LIMIT 200` as any[])
      .filter((c) => !kinds.length || kinds.some((k) => (k.includes(":") ? c.target === k : String(c.target).startsWith(`${k}:`)))).slice(0, 30);
    const own = (c: any) => Number(c.requested_by_id) === u.id;
    const open = type === "salary_advance" ? mayRead(req, "payroll", "/api/payroll/advances") : type === "vehicle_trip" ? mayRead(req, "inventory", "/api/vehicles/trips") : type === "stock_adjustment" ? mayRead(req, "inventory", "/api/inventory/stock-ledger") : type === "supplier_payment_details" ? mayRead(req, "purchasing", "/api/purchasing/suppliers")
      : type === "event_without_payment" ? mayRead(req, "facilities", "/api/facility-bookings") : isException(type) ? mayRead(req, "accommodation", "/api/accommodation-bookings") : true;
    res.json(await Promise.all(rows.filter((c) => open || own(c)).map((c) => view(req, c))));
  }));

  app.post("/api/changes/:id/review", wrap(async (req, res) => {
    const c = await load(req), u = actor(req);
    if (c.status !== "pending_review") throw new ShopError(`${c.number} is not waiting for review.`, 409);
    await mustDecide(c.rule_id, c.status, u, "review this", c.requested_by);
    const [r] = await sql`UPDATE held_changes SET status = 'pending_approval', reviewed_by = ${who(req)}, reviewed_at = ${Date.now()} WHERE id = ${c.id} AND status = 'pending_review' RETURNING *` as any[];
    if (!r) throw new ShopError(`${c.number} has just been decided by someone else.`, 409);
    void tellDeciders(c.rule_id ? await storage.getApprovalMatrixRule(c.rule_id) : undefined, "approve", `Approval needed: ${c.number}`, `${c.title}, reviewed by ${who(req)}.`, c.requested_by, c.staff_id);
    res.json(await view(req, r));
  }));
  app.post("/api/changes/:id/approve", wrap(async (req, res) => {
    const c = await load(req), u = actor(req), by = who(req);
    if (c.status === "pending_review") throw new ShopError(`${c.number} must be reviewed first.`, 409);
    if (c.status !== "pending_approval") throw new ShopError(`${c.number} is already ${c.status}.${c.reason ? ` ${c.reason}` : ""}`, 409);
    if (!u.isAdmin && c.staff_id) await storage.assertNotOwnRequest(u, c.requested_by, c.staff_id);
    await mustDecide(c.rule_id, c.status, u, "approve this", c.requested_by);
    // Claimed first, so two people approving together can't apply it twice.
    const [r] = await sql`UPDATE held_changes SET status = 'approved', decided_by = ${by}, decided_at = ${Date.now()} WHERE id = ${c.id} AND status = 'pending_approval' RETURNING *` as any[];
    if (!r) throw new ShopError(`${c.number} has just been decided by someone else.`, 409);
    try { await APPLY[c.type as ChangeType](c, JSON.parse(c.payload_json), by); }
    catch (e: any) {
      await sql`UPDATE held_changes SET status = 'pending_approval', decided_by = NULL, decided_at = NULL WHERE id = ${c.id}`;
      throw e instanceof ShopError ? e : new ShopError(e?.message ?? "It could not be applied.", 409);
    }
    const text = `${c.title}, approved by ${by}. ${DONE[c.type as ChangeType]}`;
    void notifyUserByFullName(c.requested_by, { category: "decision", title: `Approved: ${c.number}`, body: text, linkPath: c.page });
    // Only two decisions leave someone else with work: paying an advance, and checking new bank details. For prices and stock the office mailbox gets a copy.
    if (!isException(c.type) && c.type !== "vehicle_trip") void officeAlert(c.module, { category: "decision", title: c.type === "salary_advance" ? `Salary advance to pay: ${kes(n(c.amount))}` : `Changed: ${c.title}`, body: c.type === "supplier_payment_details" ? `${text} Confirm with the supplier by phone before the next payment.` : text, linkPath: c.page, page: c.page }, { base: baseUrl(), ...(c.type === "salary_advance" || c.type === "supplier_payment_details" ? {} : { only: { ids: [], emails: [] } }) });
    res.json(await view(req, r));
  }));
  app.post("/api/changes/:id/reject", wrap(async (req, res) => {
    const c = await load(req), reason = str(req.body?.reason, 300);
    if (!WAITING.includes(c.status)) throw new ShopError(`${c.number} is already ${c.status}.`, 409);
    if (reason.length < 3) throw new ShopError("Give the reason.");
    await mustDecide(c.rule_id, c.status, actor(req), "reject this", c.requested_by);
    const [r] = await sql`UPDATE held_changes SET status = 'rejected', decided_by = ${who(req)}, decided_at = ${Date.now()}, reason = ${reason} WHERE id = ${c.id} AND status = ${c.status} RETURNING *` as any[];
    if (!r) throw new ShopError(`${c.number} has just been decided by someone else.`, 409);
    if (c.type === "vehicle_trip") await tripDecided(c.id, "rejected");
    void notifyUserByFullName(c.requested_by, { category: "decision", title: `Rejected: ${c.number}`, body: `${c.title}, by ${who(req)}: ${reason}`, linkPath: c.page });
    res.json(await view(req, r));
  }));
  app.post("/api/changes/:id/cancel", wrap(async (req, res) => {
    const c = await load(req), u = actor(req);
    if (Number(c.requested_by_id) !== u.id && !u.isAdmin) throw new ShopError(`Only ${c.requested_by} or an administrator can cancel this.`, 403);
    const [r] = await sql`UPDATE held_changes SET status = 'cancelled', decided_by = ${who(req)}, decided_at = ${Date.now()} WHERE id = ${c.id} AND status IN ('pending_review', 'pending_approval') RETURNING *` as any[];
    if (!r) throw new ShopError(`${c.number} is already ${c.status}.`, 409);
    if (c.type === "vehicle_trip") await tripDecided(c.id, "cancelled");
    res.json(await view(req, r));
  }));
}
