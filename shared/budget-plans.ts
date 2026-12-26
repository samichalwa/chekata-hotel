import type { Adjustments, Assumptions } from "./budget-model";

/** `fileName`: the file it was uploaded from. `userId`: the sign-in name of whoever approved it, or changed it last. */
export type BudgetPlanSummary = { id: number; name: string; status: "draft" | "approved" | "superseded"; startMonth: string; note: string; basedOn: number | null; basedOnName: string | null; revision: number; updatedBy: string; updatedAt: number; approvedBy: string | null; approvedAt: number | null; fileName: string | null; userId: string };
/** `replaced`: income targets typed in by hand that this budget took the place of when it was approved. */
export type BudgetPlan = BudgetPlanSummary & { assumptions: Assumptions; adjustments: Adjustments; replaced: { month: string; stream: string; amount: number; notes: string | null }[] };
export type ActualRow = { key: string; name: string; group: "income" | "cost"; budget: number; actual: number; difference: number; flag: "over" | "behind" | null };
export type BudgetActuals = { from: string; to: string; version: { id: number; name: string; startMonth: string } | null; hasBudget: boolean; rows: ActualRow[]; unlinked: { code: string; name: string; type: "income" | "expense"; amount: number }[] };
export type AccountLinks = { accounts: { code: string; name: string; type: "income" | "expense"; line: string }[]; streams: { code: string; name: string }[]; costs: { code: string; name: string }[] };
/** What an uploaded budget file holds: problems to correct, or the first year's figures. */
export type BudgetFileCheck = { name: string; problems: string[]; preview?: { startMonth: string; openingMonth: string; income: number; ebitda: number; profit: number; cash: number; people: number; monthly: number; byHand: number } };
