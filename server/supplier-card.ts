// Suppliers: code, status, tax and bank details, default accounts, linked items, and a card with orders, bills and what is owed.
import { categoryAccounts } from "./list-accounts";
import { prepareChange } from "./changes";
import { listCredits } from "./credits";
import type { Express, Request, Response } from "express";
import { MODULE_LABELS } from "@shared/schema";
import { billable, billStatus, supplierPayable } from "@shared/bills";
import { CARD_ROWS } from "@shared/item-card";
import { PAYMENT_TERMS, SUPPLIER_STATUSES, SUPPLIER_TYPES, supplierStatus, type SupplierCard } from "@shared/supplier-card";
import { requireModule } from "./auth";
import { billSettings, supplierBills } from "./bills";
import { officeAlert } from "./director";
import { mayRead, needs } from "./item-card";
import { baseUrl, n, r2, ShopError, str, who, wrap } from "./shop";
import { sql, storage } from "./storage";
import { orderDone } from "./orders";

const LINK = "/purchasing/suppliers";
const TEXT: [key: string, column: string, max: number][] = [["code", "code", 30], ["name", "name", 160], ["category", "category", 60], ["registrationNumber", "registration_number", 60], ["contactPerson", "contact_person", 120], ["phone", "phone", 40], ["email", "email", 160],
  ["address", "address", 300], ["kraPin", "kra_pin", 20], ["paymentTerms", "payment_terms", 60], ["notes", "notes", 1000]];
const BANK: [key: string, column: string, label: string][] = [["bankName", "bank_name", "bank"], ["bankBranch", "bank_branch", "branch"], ["bankAccountName", "bank_account_name", "account name"], ["bankAccountNumber", "bank_account_number", "account number"]];
const mayMoney = (req: Request) => mayRead(req, "finance-daily", "/api/finance/supplier-bills");
const moneyRight = () => needs("FIN013");

/** Bank details never leave the card, so no list or save reply carries them. */
const open = <T extends Record<string, any>>(s: T | undefined) => { if (!s) return s; const o: any = { ...s }; for (const [k] of BANK) delete o[k]; return o as T; };

/** Creates (id 0) or changes a supplier. Only what is sent changes. */
async function saveSupplier(req: Request, res: Response, id: number) {
  const b = (req.body ?? {}) as Record<string, any>, row: Record<string, any> = {};
  const [cur] = id ? await sql`SELECT * FROM suppliers WHERE id = ${id}` as any[] : [];
  if (id && !cur) throw new ShopError("Supplier not found", 404);
  for (const [k, c, max] of TEXT) if (b[k] !== undefined) row[c] = str(b[k], max) || null;
  if (id ? row.name === null : !row.name) throw new ShopError("Enter the legal business name.");
  if (id && row.code === null) throw new ShopError("Enter the supplier code.");
  if (row.email && row.email !== cur?.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) throw new ShopError("Check the email address.");
  if (row.phone && row.phone !== cur?.phone && !/^\+?[\d\s()/-]{7,40}$/.test(row.phone)) throw new ShopError("Check the mobile number.");
  if (row.kra_pin) {
    row.kra_pin = row.kra_pin.toUpperCase().replace(/\s/g, "");
    if (!/^[AP]\d{9}[A-Z]$/.test(row.kra_pin)) throw new ShopError("A KRA PIN is a letter A or P, nine digits, then a letter.");
  }
  for (const [c, what] of [["code", "Supplier code"], ["kra_pin", "KRA PIN"]]) if (row[c]) {
    const [x] = await sql`SELECT name FROM suppliers WHERE UPPER(${sql(c)}) = UPPER(${row[c]}) AND id <> ${id}` as any[];
    if (x) throw new ShopError(`${what} ${row[c]} is already used by ${x.name}.`, 409);
  }

  // `active` stays in step with the status, because other screens list only active suppliers.
  const status = b.status ?? (b.active !== undefined && (!cur || !!b.active !== !!cur.active) ? (b.active ? "active" : "inactive") : undefined);
  if (status !== undefined) {
    if (!SUPPLIER_STATUSES.some(([k]) => k === status)) throw new ShopError("Choose the status.");
    row.status = status; row.active = status === "active" ? 1 : 0;
  }
  if (b.type !== undefined) { if (!SUPPLIER_TYPES.some(([k]) => k === b.type)) throw new ShopError("Choose the supplier type."); row.supplier_type = b.type; }
  if (b.leadDays !== undefined) {
    const d = b.leadDays === null || b.leadDays === "" ? null : Number(b.leadDays);
    if (d !== null && !(Number.isInteger(d) && d >= 0 && d <= 365)) throw new ShopError("The delivery lead time must be 0 to 365 whole days.");
    row.lead_days = d;
  }

  const accounts = await storage.listChartOfAccounts(), chosen = (await billSettings()).accounts;
  for (const [k, c, what, ok] of [["expenseAccountId", "expense_account_id", "Expense / purchase account", (a: any) => billable(a, chosen)], ["payableAccountId", "payable_account_id", "Accounts payable account", supplierPayable]] as const) if (b[k] !== undefined) {
    const v = Number(b[k]) || null, a = accounts.find((x) => x.id === v);
    if (v && v !== cur?.[c] && (!a || !ok(a as any))) throw new ShopError(`${what}: that account isn't offered. Choose another.`);
    row[c] = v;
  }

  const sent = BANK.filter(([k]) => b[k] !== undefined), changed = sent.filter(([k, c]) => (str(b[k], 120) || null) !== (cur?.[c] ?? null));
  if (changed.length && !mayMoney(req)) throw new ShopError(moneyRight().needs, 403);
  // On an existing supplier the new details wait for approval, and payments keep using the old ones.
  const to = Object.fromEntries(changed.map(([k]) => [k, str(b[k], 120) || null])), from = Object.fromEntries(changed.map(([k, c]) => [k, cur?.[c] ?? null]));
  const send = id && changed.length ? await prepareChange(req, { type: "supplier_payment_details", amount: 0, target: `supplier:${id}`, title: `Payment details of ${row.name ?? cur.name}`, page: "/purchasing/suppliers", payload: { supplierId: id, from, to },
    lines: changed.map(([k, , l]) => ({ label: l[0].toUpperCase() + l.slice(1), from: from[k] ?? "none", to: to[k] ?? "none" })) }) : null;
  if (!id) for (const [k, c] of changed) row[c] = to[k];

  let items: { itemId: number; sku: string | null }[] | null = null;
  if (Array.isArray(b.items)) {
    items = b.items.slice(0, 200).map((x: any) => ({ itemId: Number(x?.itemId) || 0, sku: str(x?.sku, 60) || null }));
    const ids = items!.map((x) => x.itemId);
    if (new Set(ids).size < ids.length) throw new ShopError("The same item is linked twice.");
    if (ids.length && (await sql`SELECT id FROM inventory_items WHERE id IN ${sql(ids)}`).length < ids.length) throw new ShopError("Choose the stock item on each line.");
  }

  const saved = await sql.begin(async (tx: any) => {
    let sid = id;
    if (!id) [{ id: sid }] = await tx`INSERT INTO suppliers ${tx({ status: "active", active: 1, supplier_type: "both", ...row })} RETURNING id`;
    else if (Object.keys(row).length) await tx`UPDATE suppliers SET ${tx(row)} WHERE id = ${id}`;
    // No code typed: number it from the record, stepping past any code already typed by hand.
    if (!id && !row.code) for (let k = sid; ; k++) {
      const code = `SUP-${String(k).padStart(3, "0")}`;
      if (!(await tx`SELECT 1 FROM suppliers WHERE UPPER(code) = ${code}`).length) { await tx`UPDATE suppliers SET code = ${code} WHERE id = ${sid}`; break; }
    }
    if (items) {
      await tx`DELETE FROM supplier_items WHERE supplier_id = ${sid}`;
      for (const x of items) await tx`INSERT INTO supplier_items (supplier_id, item_id, sku) VALUES (${sid}, ${x.itemId}, ${x.sku})`;
    }
    return sid;
  }) as number;
  const s = await storage.getSupplier(saved);
  if (send) res.setHeader("X-Held-Change", (await send()).number);
  return open(s);
}

async function supplierCard(req: Request, id: number): Promise<SupplierCard> {
  const [s] = await sql`SELECT * FROM suppliers WHERE id = ${id}` as any[];
  if (!s) throw new ShopError("Supplier not found", 404);
  const money = mayMoney(req), year = new Date(Date.now() + 3 * 3600e3).getUTCFullYear();
  const [accounts, linked, bought, orders, bills, [spend], credits] = await Promise.all([
    storage.listChartOfAccounts(),
    sql`SELECT l.item_id, l.sku, i.code, i.name, i.unit_of_measure FROM supplier_items l JOIN inventory_items i ON i.id = l.item_id WHERE l.supplier_id = ${id} ORDER BY i.name`,
    sql`SELECT DISTINCT ON (l.item_id) l.item_id, l.unit_cost, o.created_at, i.code, i.name, i.unit_of_measure FROM purchase_order_lines l JOIN purchase_orders o ON o.id = l.po_id JOIN inventory_items i ON i.id = l.item_id
      WHERE o.supplier_id = ${id} AND o.status IN ('approved', 'partially_received', 'received') ORDER BY l.item_id, o.created_at DESC, l.id DESC`,
    sql`SELECT o.po_number, o.created_at, o.type, o.status, EXISTS (SELECT 1 FROM goods_receipts g WHERE g.po_id = o.id) AS came, ${orderDone("o")} AS done, o.total_amount, COALESCE((SELECT SUM(x.quantity_received * x.unit_cost) FROM goods_receipt_lines x JOIN goods_receipts g ON g.id = x.grn_id WHERE g.po_id = o.id AND g.status NOT IN ('cancelled', 'reversed')), 0) - COALESCE((SELECT SUM(x.quantity * x.unit_cost) FROM supplier_return_lines x JOIN supplier_returns r ON r.id = x.return_id WHERE r.po_id = o.id AND r.status = 'posted'), 0) AS got
      FROM purchase_orders o WHERE o.supplier_id = ${id} ORDER BY o.created_at DESC, o.id DESC LIMIT ${CARD_ROWS}`,
    money ? supplierBills(id) : null,
    money ? sql`SELECT COALESCE(SUM(total), 0) AS total, COALESCE(SUM(total) FILTER (WHERE invoice_date >= ${`${year}-01-01`}), 0) AS year, COALESCE(SUM(total) FILTER (WHERE invoice_date > ${`${year}-12-31`}), 0) AS later FROM supplier_bills WHERE supplier_id = ${id} AND status = 'approved'` : [null],
    money ? listCredits(sql`c.supplier_id = ${id} AND c.status IN ('awaiting', 'open')`, 5000) : [],
  ]) as any[];
  const account = (a: number | null) => { const x = accounts.find((y: any) => y.id === a); return x ? `${x.code} · ${x.name}` : null; };
  const last = new Map<number, any>(bought.map((x: any) => [x.item_id, x]));
  const item = (x: any, isLinked: boolean) => { const p = last.get(x.item_id); return { itemId: x.item_id, code: x.code, name: x.name, unit: x.unit_of_measure, sku: x.sku ?? null, linked: isLinked, lastPrice: p ? n(p.unit_cost) : null, lastAt: p ? Number(p.created_at) : null }; };
  const own = new Set(linked.map((x: any) => x.item_id));
  return {
    id, code: s.code, name: s.name, type: s.supplier_type, category: s.category, status: s.status, registrationNumber: s.registration_number, kraPin: s.kra_pin, notes: s.notes,
    contact: s.contact_person, phone: s.phone, email: s.email, address: s.address, paymentTerms: s.payment_terms, leadDays: s.lead_days,
    expenseAccountId: s.expense_account_id, payableAccountId: s.payable_account_id, expenseAccount: account(s.expense_account_id), payableAccount: account(s.payable_account_id),
    bank: money ? { details: { name: s.bank_name, branch: s.bank_branch, accountName: s.bank_account_name, accountNumber: s.bank_account_number } } : moneyRight(),
    money: money ? { balance: r2(bills.open.reduce((t: number, x: any) => t + x.balance, 0)), overdue: r2(bills.open.filter((x: any) => x.daysLate > 0).reduce((t: number, x: any) => t + x.balance, 0)), year: r2(n(spend.year) - n(spend.later) - credits.filter((c: any) => new Date(c.at + 3 * 3600e3).getUTCFullYear() === year).reduce((t: number, c: any) => t + c.amount, 0)), total: r2(n(spend.total) - credits.reduce((t: number, c: any) => t + c.amount, 0)), credit: r2(credits.reduce((t: number, c: any) => t + (c.status === "awaiting" ? c.expected : c.left), 0)) } : moneyRight(),
    orders: !mayRead(req, "purchasing", "/api/purchasing/orders") ? needs("PUR005")
      : { rows: orders.map((o: any) => ({ number: o.po_number, at: Number(o.created_at), type: o.type, status: o.done ? "completed" : o.status, amount: r2(n(o.total_amount)), received: r2(o.type === "direct" && o.status === "received" && !o.came ? n(o.total_amount) : n(o.got)) })) },
    bills: money ? { rows: bills.all.map((x: any) => ({ number: x.number, invoice: x.invoiceNumber, date: x.invoiceDate, due: x.dueDate, status: billStatus(x), total: x.total, balance: x.balance })) } : moneyRight(),
    items: [...linked.map((x: any) => item(x, true)), ...bought.filter((x: any) => !own.has(x.item_id)).map((x: any) => item(x, false)).sort((a: any, b: any) => a.name.localeCompare(b.name))],
  };
}

export function registerSupplierRoutes(app: Express) {
  const S = "/api/purchasing/suppliers", can = requireModule("purchasing"), idOf = (req: Request) => Number(req.params.id) || -1;
  // Orders start with the supplier's own accounts, or its category's.
  app.get(S, can, wrap(async (_req, res) => { const by = await categoryAccounts(); res.json((await storage.listSuppliers()).map(open).map((s: any) => ({ ...s, expenseAccountId: s.expenseAccountId ?? by.get(s.category)?.expense ?? null, payableAccountId: s.payableAccountId ?? by.get(s.category)?.payable ?? null }))); }));
  app.get(`${S}/options`, can, wrap(async (_req, res) => {
    const [accounts, s, categories, items] = await Promise.all([storage.listChartOfAccounts(), billSettings(),
      sql`SELECT i.code, i.label, i.active, i.expense_account_id AS "expenseId", i.payable_account_id AS "payableId" FROM definition_list_items i JOIN definition_lists l ON l.id = i.list_id WHERE l.list_key = 'supplier_category' ORDER BY i.sort_order, i.label`,
      sql`SELECT id, code, name FROM inventory_items WHERE active = 1 ORDER BY name`]);
    const slim = (a: any) => ({ id: a.id, code: a.code, name: a.name }), byCode = (a: any, b: any) => a.code.localeCompare(b.code);
    res.json({ categories, expense: accounts.filter((a) => billable(a, s.accounts)).sort(byCode).map(slim), payable: accounts.filter(supplierPayable).sort(byCode).map(slim), items });
  }));
  app.get(`${S}/:id/card`, can, wrap(async (req, res) => { res.json(await supplierCard(req, idOf(req))); }));
  app.post(S, can, wrap(async (req, res) => { res.status(201).json(await saveSupplier(req, res, 0)); }));
  app.patch(`${S}/:id`, can, wrap(async (req, res) => { res.json(await saveSupplier(req, res, idOf(req))); }));
  app.delete(`${S}/:id`, can, wrap(async (req, res) => {
    const id = idOf(req), s = await storage.getSupplier(id);
    if (!s) throw new ShopError("Supplier not found", 404);
    await sql.begin(async (tx: any) => {
      const [u] = await tx`SELECT (SELECT COUNT(*) FROM purchase_orders WHERE supplier_id = ${id})::int AS orders, (SELECT COUNT(*) FROM supplier_bills WHERE supplier_id = ${id})::int AS bills, (SELECT COUNT(*) FROM supplier_quotes WHERE supplier_id = ${id})::int AS prices`;
      if (u.orders || u.bills || u.prices) throw new ShopError(`${s.name} has ${u.orders ? "purchase orders" : u.bills ? "supplier bills" : "prices on a requisition"}, so it can't be deleted. Set its status to Inactive instead.`, 409);
      await tx`DELETE FROM supplier_items WHERE supplier_id = ${id}`;
      await tx`DELETE FROM suppliers WHERE id = ${id}`;
    });
    res.status(204).end();
  }));
}
