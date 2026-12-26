// Finance accounts behind the options in Lists: where an income stream's money posts, the expense accounts of a cost centre,
// and the accounts new orders and bills of a supplier category start with.
import { parseReceiptPosting } from "@shared/receipt-posting";
import { glLabel, GL_KINDS, postable } from "@shared/gl-account";
import { sql, storage } from "./storage";
import { ShopError } from "./shop";
import { billable, supplierPayable } from "@shared/bills";
import { billSettings } from "./bills";
import { RECEIPT_STREAM } from "./budget-plans";

export const ACCOUNT_LISTS = ["income_stream", "cost_centre", "supplier_category"];
const receiptKeys = (stream: string) => Object.keys(RECEIPT_STREAM).filter((k) => RECEIPT_STREAM[k] === stream);
const posting = async () => parseReceiptPosting((await storage.getSettings() as any).receiptPosting);
const note = (tx: any, id: number, by: string, what: string) => tx`INSERT INTO gl_account_changes (account_id, at, by_name, what) VALUES (${id}, ${Date.now()}, ${by}, ${what})`;
type Acc = { id: number; code: string; name: string; type: string; active: number; blocked: number; kind: string; parent_id: number | null; cost_centre: string | null; stream: string | null };
const accounts = async () => await sql`SELECT a.*, COALESCE(NULLIF(k.line_code, ''), a.income_stream_code) AS stream FROM chart_of_accounts a LEFT JOIN budget_account_links k ON k.account_code = a.code ORDER BY a.code` as any as Acc[];

/** What the page needs: the accounts to choose from, and what each option uses now. */
type ListAccounts = { options: any[]; payable: any[]; mapped: Record<string, number[]>; names: Record<string, string>; receipts?: string[]; fallback?: number | null };
export async function listAccounts(listKey: string): Promise<ListAccounts> {
  const all = await accounts(), byId = new Map(all.map((a) => [a.id, a]));
  const slim = (a: Acc) => { const p = a.parent_id ? byId.get(a.parent_id) : null; return { id: a.id, code: a.code, name: a.name, under: p ? `${p.code} ${p.name}` : null, used: listKey === "cost_centre" ? a.cost_centre : null }; };
  if (listKey === "income_stream") {
    const cfg = await posting(), mapped: Record<string, number[]> = {}, receipts: string[] = [];
    for (const [k, s] of Object.entries(RECEIPT_STREAM)) { receipts.push(s); const id = Number(cfg.income[k]) || 0; if (id && byId.has(id)) mapped[s] = [id]; }
    for (const a of all) if (a.type === "income" && a.stream && !receipts.includes(a.stream)) (mapped[a.stream] ??= []).push(a.id);
    return { options: all.filter((a) => a.type === "income" && postable(a)).map(slim), payable: [], mapped, receipts, fallback: byId.get(Number(cfg.income.default) || 0)?.id ?? null, names: names(all) };
  }
  if (listKey === "cost_centre") {
    const mapped: Record<string, number[]> = {};
    for (const a of all) if (a.type === "expense" && a.cost_centre) (mapped[a.cost_centre] ??= []).push(a.id);
    return { options: all.filter((a) => a.type === "expense" && postable(a)).map(slim), payable: [], mapped, names: names(all) };
  }
  const s = await billSettings();
  return { options: all.filter((a) => billable(a as any, s.accounts)).map(slim), payable: all.filter((a) => supplierPayable(a as any)).map(slim), mapped: {}, names: names(all) };
}
const names = (all: Acc[]) => Object.fromEntries(all.map((a) => [a.id, `${a.code} ${a.name}`]));

/** Checks what was chosen before the option itself is saved, and returns the step that saves it. */
export async function prepareListAccounts(listKey: string, code: string | null, body: any, by: string): Promise<(code: string) => Promise<void>> {
  if (listKey === "supplier_category") {
    const all = await accounts(), s = await billSettings(), [cur] = code ? await sql`SELECT i.expense_account_id, i.payable_account_id FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = ${listKey} AND i.code = ${code}` as any[] : [];
    for (const [k, c, what, ok] of [["expenseAccountId", "expense_account_id", "expense account", (a: any) => billable(a, s.accounts)], ["payableAccountId", "payable_account_id", "accounts payable account", supplierPayable]] as const) {
      const id = Number(body?.[k]) || 0, a = all.find((x) => x.id === id);
      if (id && id !== cur?.[c] && (!a || !ok(a as any))) throw new ShopError(`Choose the ${what} from the list.`);
    }
    return async () => {};
  }
  if (!ACCOUNT_LISTS.includes(listKey) || !Array.isArray(body?.accountIds)) return async () => {};
  const ids = Array.from(new Set((body.accountIds as unknown[]).map(Number).filter(Boolean))), all = await accounts(), want = listKey === "income_stream" ? "income" : "expense";
  const now = code ? (await listAccounts(listKey)).mapped[code] ?? [] : [];
  for (const id of ids) { const a = all.find((x) => x.id === id); if (!a || a.type !== want || (!postable(a) && !now.includes(id))) throw new ShopError(a && a.type === want ? `${a.code} ${a.name} is ${(a.kind ?? "posting") !== "posting" ? `a ${glLabel(GL_KINDS, a.kind)} account` : "blocked or inactive"}, so nothing can be posted to it.` : `Choose ${want} accounts only.`); }
  if (listKey === "cost_centre") return async (c) => {
    await sql.begin(async (tx: any) => {
      for (const a of all) if (a.type === "expense" && a.cost_centre === c && !ids.includes(a.id)) { await tx`UPDATE chart_of_accounts SET cost_centre = NULL WHERE id = ${a.id}`; await note(tx, a.id, by, `Usual cost centre: ${c} → none`); }
      for (const a of all) if (ids.includes(a.id) && a.cost_centre !== c) { await tx`UPDATE chart_of_accounts SET cost_centre = ${c} WHERE id = ${a.id}`; await note(tx, a.id, by, `Usual cost centre: ${a.cost_centre ?? "none"} → ${c}`); }
    });
  };
  // Income stream
  if (ids.length > 1) throw new ShopError("Choose one income account.");
  const keys = code ? receiptKeys(code) : [], picked = all.find((a) => a.id === ids[0]);
  if (keys.length && !picked) { if (now.length) throw new ShopError("Choose the income account. Receipts of this stream post to it."); return async () => {}; }
  if (!keys.length && picked?.stream && picked.stream !== code) throw new ShopError(`${picked.code} ${picked.name} already belongs to another income stream. Choose another account, or add a sub-account for this one.`, 409);
  if (now[0] === picked?.id) return async () => {};
  return async (c) => {
    if (keys.length) { const cfg = await posting(); for (const k of keys) cfg.income[k] = picked!.id; await storage.updateSettings({ receiptPosting: JSON.stringify(cfg) } as any); }
    await sql.begin(async (tx: any) => {
      const tag = async (a: Acc, s: string | null) => {
        await tx`UPDATE chart_of_accounts SET income_stream_code = ${s} WHERE id = ${a.id}`;
        if (s) await tx`INSERT INTO budget_account_links (account_code, line_code, updated_by, updated_at) VALUES (${a.code}, ${s}, ${by}, ${Date.now()}) ON CONFLICT (account_code) DO UPDATE SET line_code = EXCLUDED.line_code, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
        else await tx`DELETE FROM budget_account_links WHERE account_code = ${a.code}`;
        await note(tx, a.id, by, `Income stream: ${a.stream ?? "none"} → ${s ?? "none"}`);
      };
      const old = all.find((a) => a.id === now[0]);
      if (old && !keys.length) await tag(old, null);
      if (picked && !picked.stream) await tag(picked, c);
      else if (picked && keys.length) await note(tx, picked.id, by, `Receipts of the income stream ${c} now post here`);
    });
  };
}

/** The accounts a supplier uses when none are set on its own card: those of its category. */
export async function categoryAccounts(): Promise<Map<string, { expense: number | null; payable: number | null }>> {
  const rows = await sql`SELECT i.code, i.expense_account_id, i.payable_account_id FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = 'supplier_category'` as any[];
  return new Map(rows.map((r) => [r.code, { expense: r.expense_account_id, payable: r.payable_account_id }]));
}
