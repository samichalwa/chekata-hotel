// Shared by supplier bills (bills.ts) and payment vouchers (vouchers.ts): posting, numbering, who may approve, and telling people.
import { postingProblem } from "@shared/gl-account";
import type { Request } from "express";
import { storage } from "./storage";
import { buildOriginFromRequest, notifyApproversOfSubmission, notifyRequesterOfDecision } from "./approvals";
import { currentPerson } from "./db-context";
import { ShopError, r2, who } from "./shop";

export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
export const idOf = (req: Request) => Number(req.params.id) || 0;
export const plain = (s: string) => s.replace(/_/g, " ");

export async function nextNumber(tx: any, key: string): Promise<string> {
  const [s] = await tx`UPDATE document_sequences SET next_number = next_number + 1 WHERE sequence_key = ${key} RETURNING prefix, next_number - 1 AS used, pad_length`;
  if (!s) throw new Error(`Unknown document sequence "${key}"`);
  return `${s.prefix}-${String(s.used).padStart(s.pad_length, "0")}`;
}

// ---------- posting ----------
export type JLine = { accountId: number; debit: number; credit: number; description: string };
export const signed = (accountId: number, debit: number, description: string): JLine => ({ accountId, debit: Math.max(0, debit), credit: Math.max(0, -debit), description });
/** Writes a journal entry inside the caller's transaction, so the document and its posting are saved together or not at all. */
export async function postJournal(tx: any, e: { date: string; description: string; source: string; sourceId: number; by: string }, all: JLine[]): Promise<number | null> {
  const lines = all.map((l) => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) })).filter((l) => l.debit || l.credit);
  if (!lines.length) return null;
  if (Math.abs(lines.reduce((s, l) => s + l.debit - l.credit, 0)) > 0.005) throw new Error("Journal entry is not balanced");
  const [p] = await tx`SELECT id, name, status FROM accounting_periods WHERE ${e.date} BETWEEN start_date AND end_date ORDER BY id DESC LIMIT 1`;
  if (p?.status === "closed") throw new ShopError(`Accounting period "${p.name}" covering ${e.date} is closed. Reopen it, or use a date in an open period.`, 409);
  const accounts = await tx`SELECT id, code, name, type, active, blocked, kind, cost_centre FROM chart_of_accounts WHERE id IN ${tx(lines.map((l) => l.accountId))}` as any[], own = (id: number) => accounts.find((a) => a.id === id);
  for (const l of lines) { const a = own(l.accountId), why = a && postingProblem(a, false); if (why) throw new ShopError(why, 409); }
  const [j] = await tx`INSERT INTO journal_entries (entry_number, entry_date, period_id, description, source_module, source_id, status, created_by, created_at, taken_by_id)
    VALUES (${await nextNumber(tx, "journal_entry")}, ${e.date}, ${p?.id ?? null}, ${e.description}, ${e.source}, ${e.sourceId}, 'posted', ${e.by}, ${Date.now()}, ${currentPerson()?.id ?? null}) RETURNING id`;
  for (const l of lines) await tx`INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit, credit, description, cost_centre) VALUES (${j.id}, ${l.accountId}, ${l.debit}, ${l.credit}, ${l.description}, ${own(l.accountId)?.cost_centre ?? null})`;
  return j.id;
}
export async function accountByCode(tx: any, code: string, name: string): Promise<number> {
  const [a] = await tx`SELECT id FROM chart_of_accounts WHERE code = ${code} AND active = 1`;
  if (!a) throw new ShopError(`Account ${code} ${name} is missing or inactive. Add it under Chart of accounts.`, 409);
  return a.id;
}

// ---------- approval ----------
export type Actor = { id: number; isAdmin: number };
export const actor = (req: Request): Actor => ({ id: (req as any).user.id, isAdmin: (req as any).user.isAdmin });
/** The Approval Matrix rule for this amount, and the step it starts at. Without a rule, an administrator approves. */
export async function routeTo(type: "supplier_bill" | "payment_voucher", amount: number) {
  const rule = await storage.resolveApprovalRuleByAmount(type, amount);
  return { ruleId: rule?.id ?? null, status: rule && (rule.reviewerUserId != null || rule.reviewerPosition?.trim()) ? "pending_review" : "pending_approval" };
}
/** Who may act at this step. A refusal says who can. */
export async function mustDecide(ruleId: number | null, status: string, a: Actor, what: string, requestedBy?: string | null) {
  if (a.isAdmin) return;
  if (requestedBy) await storage.assertNotOwnRequest(a, requestedBy);
  if (status !== "pending_review") return storage.assertFinalApprover(ruleId, a, what);
  const rule = ruleId ? await storage.getApprovalMatrixRule(ruleId) : undefined, position = rule?.reviewerPosition?.trim();
  if (rule) try { return await storage.assertApprovalActor(rule, "review", a); } catch { /* refused below, by name */ }
  const u = rule?.reviewerUserId != null && !position ? (await storage.listUsers()).find((x) => x.id === rule.reviewerUserId) : undefined;
  const name = position ? `someone in the "${position}" position` : u ? `the reviewer, ${u.fullName},` : "";
  throw new ShopError(`Only ${name ? `${name} or ` : ""}an administrator can ${what}.`, 403);
}
export const may = (ruleId: number | null, status: string, a: Actor) => mustDecide(ruleId, status, a, "").then(() => true, () => false);

// ---------- telling people ----------
const DOC = { bill: { type: "Supplier Bill", page: "/finance-daily/bills" }, voucher: { type: "Payment Voucher", page: "/finance-daily/vouchers" } };
export async function askApprovers(origin: string, kind: keyof typeof DOC, number: string, by: string, purpose: string, doc: { approvalRuleId: number | null; status: string }) {
  try { await notifyApproversOfSubmission({ storage, settings: await storage.getSettings() as any, origin }, { doc, docType: DOC[kind].type, docNumber: number, requestedBy: by, purpose, linkPath: DOC[kind].page }); }
  catch (e) { console.error("[payables] notify:", e); }
}
export async function tellRequester(req: Request, kind: keyof typeof DOC, number: string, to: string, decision: "approved" | "rejected", reason?: string) {
  try { await notifyRequesterOfDecision({ storage, settings: await storage.getSettings() as any, origin: buildOriginFromRequest(req) }, { docType: DOC[kind].type, docNumber: number, requestedBy: to, decision, decidedBy: who(req), reason, linkPath: DOC[kind].page }); }
  catch (e) { console.error("[payables] notify:", e); }
}
