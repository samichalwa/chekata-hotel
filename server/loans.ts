// Stock out on loan: when it is due back, changing that date, and the daily reminder.
import type { Express } from "express";
import { sql, storage } from "./storage";
import { parsePermissions, requireModule } from "./auth";
import { notifyUserByFullName, notifyUserIds, officeAlert } from "./director";
import { ShopError, r2, str, who, wrap } from "./shop";
import { holdsPage } from "@shared/functions";
import { storeAllowed } from "@shared/store-access";
import { daysTo, lateText, loanDate, returnByProblem } from "@shared/loans";
import type { AutomationSettings } from "@shared/automations";

const PAGE = "/internal-requisitions";
export type OpenLoan = { id: number; number: string; storeId: number; store: string; requestedBy: string; department: string | null; returnBy: string; daysLeft: number; issuedAt: number; items: string };

/** Loans with a return-by date that still have something out, the most overdue first. */
export async function openLoans(today: string): Promise<OpenLoan[]> {
  const rows = await sql`SELECT r.id, r.ir_number, r.store_id, s.name AS store, r.requested_by, r.department, r.return_by, i.name, i.unit_of_measure AS unit, l.quantity_issued - l.quantity_returned AS q,
      (SELECT MAX(k.created_at) FROM stock_ledger k WHERE k.reference_type = 'internal_requisition' AND k.reference_id = r.id AND k.transaction_type = 'loan_issue') AS issued_at
    FROM internal_requisitions r JOIN internal_requisition_lines l ON l.requisition_id = r.id JOIN inventory_items i ON i.id = l.item_id LEFT JOIN stores s ON s.id = r.store_id
    WHERE r.type = 'loan' AND r.status = 'issued' AND r.return_by IS NOT NULL AND l.quantity_issued - l.quantity_returned > 0.0001 ORDER BY r.return_by, r.id, l.id` as any[];
  const out = new Map<number, OpenLoan>();
  for (const r of rows) {
    const item = `${r2(Number(r.q))} ${r.unit} ${r.name}`, l = out.get(r.id);
    if (l) l.items += `, ${item}`;
    else out.set(r.id, { id: r.id, number: r.ir_number, storeId: r.store_id, store: r.store ?? "store", requestedBy: r.requested_by, department: r.department, returnBy: r.return_by, daysLeft: daysTo(r.return_by, today), issuedAt: Number(r.issued_at ?? 0), items: item });
  }
  return Array.from(out.values());
}

const line = (l: OpenLoan) => `${l.number}: ${l.items}. ${lateText(l.daysLeft)} (${loanDate(l.returnBy)}). ${l.requestedBy}${l.department ? `, ${l.department}` : ""}, from ${l.store}`;

/** Reminds the person who asked for the stock, everyone who handles requisitions for that store, and the office. */
export async function remindLoans(a: AutomationSettings, today: string, claim: (rule: string, ref: string, status: string, detail: string) => Promise<boolean>, base: string): Promise<number> {
  const startOfToday = Date.parse(`${today}T00:00:00+03:00`), due: OpenLoan[] = [];
  for (const l of await openLoans(today)) {
    // Each mark goes out once per date, so changing the date starts again and a missed day is caught up on the next run.
    const late = -l.daysLeft;
    const mark = late > 0 ? `late${1 + Math.floor((late - 1) / a.loanRepeatDays) * a.loanRepeatDays}` : l.daysLeft === 0 ? "today" : l.daysLeft <= a.loanDaysBefore ? "before" : null;
    // Handed out today: whoever took it has only just been told the date.
    if (!mark || (late <= 0 && l.issuedAt >= startOfToday)) continue;
    if (await claim("loan", `${l.id}:${l.returnBy}:${mark}`, "reminded", line(l))) due.push(l);
  }
  if (!due.length) return 0;
  const alert = (list: OpenLoan[]) => {
    const late = list.filter((l) => l.daysLeft < 0).length, one = list[0];
    return {
      category: "loan", linkPath: PAGE, lines: list.map(line),
      title: list.length === 1 ? `Loan ${one.number}: ${lateText(one.daysLeft).toLowerCase()}` : late === list.length ? `${late} loans are overdue` : late ? `${list.length} loans to return, ${late} overdue` : `${list.length} loans are due back soon`,
      body: list.length === 1 ? `${one.items}. ${one.requestedBy}, from ${one.store}` : list.slice(0, 3).map((l) => `${l.number} (${lateText(l.daysLeft).toLowerCase()})`).join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : ""),
    };
  };
  const settings = await storage.getSettings() as any;
  const office = new Set(String(settings.officeAlertEmails ?? "").split(/[,;\n]/).map((x: string) => x.trim().toLowerCase()).filter(Boolean));
  for (const u of (await storage.listUsers()).filter((x: any) => x.active) as any[]) {
    const handles = !!u.isAdmin || holdsPage(parsePermissions(u.permissions), "internal-requisitions", PAGE);
    const own = due.filter((l) => l.requestedBy === (u.fullName ?? u.username));
    const list = due.filter((l) => own.includes(l) || (handles && storeAllowed(u, l.storeId)));
    if (list.length) await notifyUserIds([u.id], alert(list));
    // The person who has the stock also gets an email, when their username is an email address.
    if (own.length && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.username) && !office.has(u.username.toLowerCase())) await officeAlert("internal-requisitions", alert(own), { base, office: false, only: { ids: [], emails: [u.username] } });
  }
  if (office.size) await officeAlert("internal-requisitions", alert(due), { base, only: { ids: [], emails: [] } });
  return due.length;
}

export function registerLoanRoutes(app: Express) {
  app.get("/api/internal-requisitions/:id/return-by", requireModule("internal-requisitions"), wrap(async (req, res) => {
    res.json(await sql`SELECT id, old_date AS "oldDate", new_date AS "newDate", reason, changed_by AS "changedBy", changed_at::float8 AS "changedAt" FROM loan_date_changes WHERE requisition_id = ${Number(req.params.id) || 0} ORDER BY id DESC LIMIT 20`);
  }));
  // A draft's date is open to whoever prepares it. Once submitted the date is part of what gets approved, so only the final approver or an administrator moves it.
  app.post("/api/internal-requisitions/:id/return-by", requireModule("internal-requisitions"), wrap(async (req, res) => {
    const id = Number(req.params.id) || 0, user = (req as any).user, date = req.body?.returnBy, reason = str(req.body?.reason, 300);
    const saved = await sql.begin(async (tx: any) => {
      const [r] = await tx`SELECT * FROM internal_requisitions WHERE id = ${id} FOR UPDATE`;
      if (!r) throw new ShopError("Internal requisition not found.", 404);
      if (r.type !== "loan") throw new ShopError("Only loans have a return-by date.");
      if (r.status === "rejected" || r.status === "cancelled") throw new ShopError(`This loan is ${r.status}, so its date can't be changed.`, 409);
      if (r.status === "issued" && !(await tx`SELECT 1 FROM internal_requisition_lines WHERE requisition_id = ${id} AND quantity_issued - quantity_returned > 0.0001 LIMIT 1`).length) throw new ShopError("Everything on this loan is back, so its date can't be changed.", 409);
      if (r.status !== "draft") {
        await storage.assertFinalApprover(r.approval_rule_id, { id: user.id, isAdmin: user.isAdmin }, "change the return-by date of this loan");
        if (!reason) throw new ShopError("Enter why the date is changing.");
      }
      const problem = returnByProblem(date);
      if (problem) throw new ShopError(problem);
      if (date === r.return_by) throw new ShopError("That is already the return-by date.");
      await tx`UPDATE internal_requisitions SET return_by = ${date} WHERE id = ${id}`;
      await tx`INSERT INTO loan_date_changes (requisition_id, old_date, new_date, reason, changed_by, changed_at) VALUES (${id}, ${r.return_by}, ${date}, ${reason || null}, ${who(req)}, ${Date.now()})`;
      return r;
    });
    res.json(await storage.getInternalRequisition(id));
    if (saved.status !== "draft" && saved.requested_by !== who(req)) void notifyUserByFullName(saved.requested_by, { category: "loan", title: `Loan ${saved.ir_number}: return by ${loanDate(date)}`, body: `Changed by ${who(req)}: ${reason}`, linkPath: PAGE });
  }));
}
