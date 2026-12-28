// Matching a bank or M-Pesa statement with the payments in the app.
export const STATEMENT_COLUMNS = { date: "Date", reference: "Reference or M-Pesa code", details: "Details", in: "Money in", out: "Money out", amount: "Amount (in and out in one column)", balance: "Balance", status: "Status" } as const;
export type StatementColumn = keyof typeof STATEMENT_COLUMNS;
/** Which column of the file holds what, by its heading. Kept for each account, so it is chosen once. */
export type StatementMap = Partial<Record<StatementColumn, string>>;
export type StatementPreview = { headers: string[]; map: StatementMap; lines: { date: string; reference: string | null; details: string; amount: number; balance: number | null }[]; total: number; added: number; from: string | null; to: string | null; problem: string | null };
export type AppEntry = { id: number; number: string; date: string; text: string; amount: number };
export type BankLine = { id: number; date: string; reference: string | null; details: string; amount: number; how: "code" | "person" | "recorded" | null; by: string | null; entries: AppEntry[]; suggestion: AppEntry | null; sameCode: AppEntry | null };
export type Matching = {
  account: { id: number; name: string }; months: { month: string; complete: boolean }[]; month: string | null; complete: { by: string; at: number } | null; lines: BankLine[]; missingInBank: AppEntry[];
  figures: { statement: number | null; app: number; notAtBank: number; notInApp: number; difference: number | null; startStatement: number | null; startApp: number };
  uploads: { id: string; name: string; by: string; at: number; lines: number }[]; accounts: { id: number; code: string; name: string }[]; note: string | null;
};
