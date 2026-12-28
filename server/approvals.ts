import type { IStorage } from "./storage";
import { sendTransactionalEmail } from "./email";
import { notifyUserByFullName, notifyUserIds } from "./director";
import type { ApprovalMatrixRule, Settings } from "@shared/schema";
import { firstName } from "@shared/names";
import { storeAllowed } from "@shared/store-access";
import { may } from "./access-store";

// Same pattern used for username-as-email validation elsewhere (see the password
// reset flow in routes.ts) — an account only receives workflow emails if its
// username is itself a real email address (the initial setup admin may not be).
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isEmailAddress(value: string | undefined | null): value is string {
  return !!value && EMAIL_REGEX.test(value);
}

/** The permission each decision needs. Types not listed need only the rule. */
export const DECIDE_CODE: Record<string, string> = {
  purchase_requisition: "PUR003", purchase_order: "PUR007", internal_requisition: "REQ003", temporary_labor_requisition: "HRM013",
  leave_request: "HRM008", payroll: "HRM016", supplier_bill: "FIN015", payment_voucher: "FIN020",
};
/**
 * Who the Approval Matrix names for this step. When it names nobody who can act (nobody signs in with that position, they lack the permission or the store, or the
 * only one raised the request and may not decide it), the administrators are told, so a request never waits unseen.
 */
export async function decidersOf(storage: IStorage, rule: ApprovalMatrixRule | undefined, stage: "review" | "approve", requestedBy?: string | null, staffId?: number | null, storeId?: number | null) {
  const code = rule && DECIDE_CODE[rule.documentType], can = (u: any) => (!code || may(u, code)) && (storeId == null || storeAllowed(u, storeId));
  const position = (stage === "review" ? rule?.reviewerPosition : rule?.approverPosition)?.trim().toLowerCase(), userId = stage === "review" ? rule?.reviewerUserId : rule?.approverUserId;
  const [users, staff] = await Promise.all([storage.listUsers(), storage.listStaff()]), active = users.filter((u) => u.active);
  const by = (requestedBy ?? "").trim().toLowerCase(), own = (u: any) => !u.isAdmin && ((!!by && [u.fullName, u.username].some((x) => (x ?? "").trim().toLowerCase() === by)) || (staffId != null && u.staffId === staffId));
  const named = active.filter((u) => !own(u) && can(u) && (position ? staff.some((s) => s.id === u.staffId && s.role?.trim().toLowerCase() === position) : userId != null && u.id === userId));
  return named.length ? named : active.filter((u) => u.isAdmin);
}
const stageOf = (status: string) => status === "pending_review" ? "review" as const : "approve" as const;
async function ruleDeciders(storage: IStorage, doc: ApprovalNotifyInput["doc"], requestedBy: string) {
  return decidersOf(storage, doc.approvalRuleId ? await storage.getApprovalMatrixRule(doc.approvalRuleId) : undefined, stageOf(doc.status), requestedBy, null, doc.storeId);
}

async function getUserEmailByFullName(storage: IStorage, fullName: string): Promise<string | null> {
  const users = await storage.listUsers();
  const match = users.find((u) => u.active && u.fullName === fullName && isEmailAddress(u.username));
  return match ? match.username : null;
}

export interface NotifyContext {
  storage: IStorage;
  settings: Settings;
  origin: string; // e.g. https://hms.thechekata.com — built from the request in routes.ts
}

export interface ApprovalNotifyInput {
  doc: { approvalRuleId: number | null; status: string; storeId?: number | null }; // the rule it follows, the step it is at and its store
  docType: string; // "Purchase Requisition" | "Purchase Order" | "Internal Requisition"
  docNumber: string;
  requestedBy: string;
  purpose?: string | null;
  linkPath: string; // e.g. "/purchasing" or "/internal-requisitions"
}

// Fired when a request reaches a step. Tells only the people the Approval Matrix names for that step: bell, phone alert and email.
export async function notifyApproversOfSubmission(ctx: NotifyContext, input: ApprovalNotifyInput): Promise<void> {
  const people = await ruleDeciders(ctx.storage, input.doc, input.requestedBy);
  await notifyUserIds(people.map((u) => u.id), {
    category: "approval",
    title: `Approval needed: ${input.docNumber}`,
    body: `${input.docType} from ${input.requestedBy}${input.purpose ? `: ${input.purpose}` : ""}`,
    linkPath: "/approvals",
  });
  const approvers = people.filter((u) => isEmailAddress(u.username)).map((u) => ({ email: u.username, fullName: u.fullName }));
  if (approvers.length === 0) return;
  const hotelName = ctx.settings.hotelName || "The Chekata";
  const link = `${ctx.origin}/#/approvals`;
  const html = `
    <p><strong>${input.docNumber}</strong> (${input.docType}) has been submitted by <strong>${input.requestedBy}</strong> and is waiting for your approval.</p>
    ${input.purpose ? `<p>Purpose: ${input.purpose}</p>` : ""}
    <p><a href="${link}" style="display:inline-block;background:#0f172a;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;">Review in ${hotelName}</a></p>
    <p>Or copy and paste this link into your browser:<br/>${link}</p>
  `;
  await Promise.all(
    approvers.map((a) =>
      sendTransactionalEmail({
        settings: ctx.settings,
        to: a.email,
        toName: a.fullName,
        subject: `Approval needed: ${input.docNumber}`,
        html,
      }).catch(() => ({ ok: false })),
    ),
  );
}

export interface DecisionNotifyInput {
  docType: string;
  docNumber: string;
  requestedBy: string;
  decision: "approved" | "rejected";
  decidedBy: string;
  reason?: string | null;
  linkPath: string;
}

// Fired when an approver approves or declines a request. Emails the original requester
// (matched by full name to an active user account whose username is an email address).
export async function notifyRequesterOfDecision(ctx: NotifyContext, input: DecisionNotifyInput): Promise<void> {
  await notifyUserByFullName(input.requestedBy, {
    category: "decision",
    title: `${input.docType} ${input.decision === "approved" ? "approved" : "declined"}: ${input.docNumber}`,
    body: `By ${input.decidedBy}${input.reason ? ` — ${input.reason}` : ""}`,
    linkPath: input.linkPath,
  });
  const email = await getUserEmailByFullName(ctx.storage, input.requestedBy);
  if (!email) return;
  const hotelName = ctx.settings.hotelName || "The Chekata";
  const link = `${ctx.origin}/#${input.linkPath}`;
  const verb = input.decision === "approved" ? "approved" : "declined";
  const html = `
    <p>Hello ${firstName(input.requestedBy)},</p>
    <p>Your ${input.docType} <strong>${input.docNumber}</strong> has been <strong>${verb}</strong> by ${input.decidedBy}.</p>
    ${input.reason ? `<p>Reason: ${input.reason}</p>` : ""}
    <p><a href="${link}" style="display:inline-block;background:#0f172a;color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;">View in ${hotelName}</a></p>
    <p>Or copy and paste this link into your browser:<br/>${link}</p>
  `;
  await sendTransactionalEmail({
    settings: ctx.settings,
    to: email,
    toName: input.requestedBy,
    subject: `${input.docType} ${verb}: ${input.docNumber}`,
    html,
  }).catch(() => ({ ok: false }));
}

// Builds the "https://host" origin from a request the same way the password-reset
// flow does, so links in these emails point at whichever host actually served the request.
export function buildOriginFromRequest(req: { headers: Record<string, unknown>; protocol: string; get: (name: string) => string | undefined }): string {
  const proto = (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() || req.protocol;
  return `${proto}://${req.get("host")}`;
}
