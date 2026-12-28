// What this person can decide now. The Approvals page, its number in the menu and the bell all use it, so nobody is shown a request that is for someone else.
import type { Express } from "express";
import { may as holdsCode } from "./access-store";
import { sql, storage } from "./storage";
import { n, wrap } from "./shop";
import { may } from "./payables";
import { changesToDecide } from "./changes";
import { parseStoreAccess } from "@shared/store-access";
import { DECIDE_CODE } from "./approvals";

export type Waiting = { key: string; label: string; link: string; rows: { id: number; at: number | null }[] };
type Row = { id: number; created_at: any; status: string; rule: number | null; by: string | null; staff_id?: number | null };
const OPEN = ["pending_review", "pending_approval"];

export async function myApprovals(user: any): Promise<Waiting[]> {
  const u = { id: user.id, isAdmin: user.isAdmin } as any, stores = parseStoreAccess(user);
  const mine = async (r: Row) => u.isAdmin || (await may(r.rule, r.status, u) && await storage.assertNotOwnRequest(u, r.by, r.staff_id).then(() => true, () => false));
  const list = async (key: string, label: string, link: string, find: () => Promise<any>): Promise<Waiting> => {
    const rows: Waiting["rows"] = [];
    if (holdsCode(user, DECIDE_CODE[key === "payroll_run" ? "payroll" : key])) for (const r of (await find()) as Row[]) if (await mine(r)) rows.push({ id: r.id, at: r.created_at ? n(r.created_at) : null });
    return { key, label, link, rows };
  };
  const all = await Promise.all([
    changesToDecide(user).then((rows): Waiting => ({ key: "held_change", label: "Changes", link: "/approvals", rows })),
    list("purchase_requisition", "Purchase requisitions", "/purchasing", async () => sql`SELECT id, created_at, status, approval_rule_id AS rule, requested_by AS by FROM purchase_requisitions WHERE status IN ${sql(OPEN)}`),
    list("purchase_order", "Purchase orders", "/purchasing", async () => sql`SELECT id, created_at, status, approval_rule_id AS rule, NULL AS by FROM purchase_orders WHERE status IN ${sql(OPEN)} AND requisition_id IS NULL`),
    list("internal_requisition", "Internal requisitions", "/internal-requisitions", async () => sql`SELECT id, created_at, status, approval_rule_id AS rule, requested_by AS by FROM internal_requisitions WHERE status IN ${sql(OPEN)} AND ${stores === null ? sql`TRUE` : stores.length ? sql`store_id IN ${sql(stores)}` : sql`FALSE`}`),
    list("temporary_labor_requisition", "Temporary labour", "/temporary-labor-requisitions", async () => sql`SELECT id, created_at, status, approval_rule_id AS rule, requested_by AS by FROM temporary_labor_requisitions WHERE status IN ${sql(OPEN)}`),
    list("leave_request", "Leave requests", "/leave", async () => sql`SELECT id, created_at, status, approval_rule_id AS rule, NULL AS by, staff_id FROM leave_requests WHERE status IN ${sql(OPEN)}`),
    list("payroll_run", "Payroll runs", "/payroll", async () => Promise.all((await sql`SELECT id, created_at, reviewed_by, total_gross, created_by AS by FROM payroll_runs WHERE status = 'draft'` as any[]).map(async (r) => {
      const rule = await storage.resolveApprovalRuleByAmount("payroll", n(r.total_gross));
      return { ...r, rule: rule?.id ?? null, status: rule && !r.reviewed_by && (rule.reviewerUserId != null || rule.reviewerPosition?.trim()) ? "pending_review" : "pending_approval" };
    }))),
    list("supplier_bill", "Supplier bills", "/finance-daily/bills", async () => sql`SELECT id, created_at, status, approval_rule_id AS rule, requested_by AS by FROM supplier_bills WHERE status IN ${sql(OPEN)}`),
    list("payment_voucher", "Payment vouchers", "/finance-daily", async () => sql`SELECT id, created_at, status, approval_rule_id AS rule, requested_by AS by FROM payment_vouchers WHERE status IN ${sql(OPEN)}`),
  ]);
  // An approved voucher waits for whoever may post the payment.
  if (holdsCode(user, "FIN021")) all[all.length - 1].rows.push(...(await sql`SELECT id, created_at FROM payment_vouchers WHERE status = 'approved'` as any[]).map((r) => ({ id: r.id, at: r.created_at ? n(r.created_at) : null })));
  return all;
}

export function registerMyApprovalRoutes(app: Express) {
  app.get("/api/approvals/mine", wrap(async (req, res) => {
    res.json(Object.fromEntries((await myApprovals((req as any).user)).map((w) => [w.key, w.rows.map((r) => r.id)])));
  }));
}
