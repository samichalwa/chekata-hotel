// Expenses. Each one is money already paid, so it posts to Finance as it is saved: Dr the expense account / Cr the bank or cash account it was paid from.
import type { Express } from "express";
import { z } from "zod";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { ShopError, r2, who, wrap } from "./shop";
import { hotelToday } from "./director";
import { oneAtATime } from "./guards";

const input = z.object({
  category: z.string().trim().min(1, "Choose the category"),
  description: z.string().trim().min(1, "Description is required"),
  amount: z.coerce.number().positive("Amount must be greater than 0").max(100_000_000, "That amount is too large"),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date is required"),
  paidTo: z.string().trim().max(200).nullish(),
  notes: z.string().trim().max(2000).nullish(),
  bankAccountId: z.coerce.number({ message: "Choose the account it was paid from" }).int().positive("Choose the account it was paid from"),
  accountId: z.coerce.number({ message: "Choose the expense account" }).int().positive("Choose the expense account"),
});
type Input = z.infer<typeof input>;
const read = (body: unknown): Input => { const r = input.safeParse(body); if (!r.success) throw new ShopError(r.error.issues[0]?.message ?? "Check the form."); return { ...r.data, amount: r2(r.data.amount) }; };

const accountsList = () => sql`SELECT id, code, name FROM chart_of_accounts WHERE type = 'expense' AND active = 1 AND COALESCE(blocked, 0) = 0 AND COALESCE(kind, 'posting') = 'posting' ORDER BY code`;
/** The entry's month must be open before anything changes. */
async function openEntry(journalId: number | null | undefined) {
  const [j] = journalId ? await sql`SELECT j.id, j.status, p.name, p.status AS period_status FROM journal_entries j LEFT JOIN accounting_periods p ON p.id = j.period_id WHERE j.id = ${journalId}` as any[] : [];
  if (j?.status !== "posted") return null;
  if (j.period_status === "closed") throw new ShopError(`This expense is in the closed period "${j.name}". Reopen that period in Finance to change it.`, 409);
  return j.id as number;
}
async function post(id: number, d: Input, by: string) {
  if (d.date > hotelToday()) throw new ShopError("The date can't be in the future.");
  const bank = await storage.getBankAccount(d.bankAccountId), acct = await storage.getChartOfAccount(d.accountId);
  if (!bank) throw new ShopError("Choose the account it was paid from.");
  if (!acct || acct.type !== "expense") throw new ShopError("Choose an expense account.");
  const label = `Expense: ${d.description}${d.paidTo ? ` (${d.paidTo})` : ""}`;
  try {
    return await storage.postJournalEntry({ entryDate: d.date, description: label, sourceModule: "expenses", sourceId: id, createdBy: by, createdAt: Date.now() } as any,
      [{ accountId: acct.id, debit: d.amount, credit: 0, description: label }, { accountId: bank.glAccountId, debit: 0, credit: d.amount, description: `Paid from ${bank.name}` }]);
  } catch (e: any) { throw new ShopError(e?.message ?? "Finance refused this expense.", 409); }
}

export function registerExpenseRoutes(app: Express) {
  const M = requireModule("expenses");
  app.get("/api/expenses", M, wrap(async (_req, res) => { res.json(await storage.listExpenses()); }));
  // What the form offers, and the accounts last used for each category.
  app.get("/api/expenses/choices", M, wrap(async (_req, res) => {
    const [banks, accounts, last] = await Promise.all([
      sql`SELECT id, name FROM bank_accounts WHERE active = 1 ORDER BY id`, accountsList(),
      sql`SELECT DISTINCT ON (category) category, bank_account_id AS "bankAccountId", account_id AS "accountId" FROM expenses WHERE bank_account_id IS NOT NULL AND account_id IS NOT NULL ORDER BY category, id DESC`,
    ]);
    res.json({ banks, accounts, last });
  }));
  app.post("/api/expenses", M, wrap(async (req, res) => {
    const d = read(req.body);
    const row = await storage.createExpense({ ...d, createdAt: Date.now() });
    try {
      const j = await post(row.id, d, who(req));
      res.status(201).json(await storage.updateExpense(row.id, { journalEntryId: j.id }));
    } catch (e) { await storage.deleteExpense(row.id); throw e; }
  }));
  app.patch("/api/expenses/:id", M, wrap(async (req, res) => {
    const id = Number(req.params.id), d = read(req.body), by = who(req);
    res.json(await oneAtATime(async () => {
      const [cur] = await sql`SELECT * FROM expenses WHERE id = ${id}` as any[];
      if (!cur) throw new ShopError("Expense not found", 404);
      const old = await openEntry(cur.journal_entry_id);
      const j = await post(id, d, by);
      if (old) await storage.cancelJournalEntry(old, by, `Expense ${id} changed`);
      return storage.updateExpense(id, { ...d, paidTo: d.paidTo || null, notes: d.notes || null, journalEntryId: j.id });
    }));
  }));
  app.delete("/api/expenses/:id", M, wrap(async (req, res) => {
    const id = Number(req.params.id);
    await oneAtATime(async () => {
      const [cur] = await sql`SELECT * FROM expenses WHERE id = ${id}` as any[];
      if (!cur) throw new ShopError("Expense not found", 404);
      const old = await openEntry(cur.journal_entry_id);
      if (old) await storage.cancelJournalEntry(old, who(req), `Expense deleted: ${cur.description}`);
      await storage.deleteExpense(id);
    });
    res.status(204).end();
  }));
}
