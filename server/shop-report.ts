// Hotel Shop reports. A sale counts on the day it was paid or charged to a room; voided sales are left out.
import ExcelJS from "exceljs";
import { sql } from "./storage";
import { SHOP_METHOD_LABEL } from "@shared/shop";
import { hotelToday } from "./director";
import { addTitleBlock, styleHeaderRow, styleTotalsRow } from "./reports-excel";
import type { Period } from "./area-reports";
import { n, products, r2 } from "./shop";

type Row = { label: string; sales: number; amount: number };
export async function shopReport(p: Period) {
  const w = sql`o.sold_at >= ${p.start} AND o.sold_at < ${p.end} AND o.voided_at IS NULL`;
  const group = async (by: any, order = sql`3 DESC`): Promise<Row[]> =>
    (await sql`SELECT ${by} AS label, COUNT(*)::int AS sales, SUM(o.total) AS amount FROM shop_orders o WHERE ${w} GROUP BY 1 ORDER BY ${order}` as any[]).map((r) => ({ label: r.label ?? "", sales: n(r.sales), amount: r2(n(r.amount)) }));
  const named = (rows: Row[], m: Record<string, string>) => rows.map((r) => ({ ...r, label: m[r.label] ?? r.label }));
  const [t] = await sql`SELECT COUNT(*)::int AS sales, COALESCE(SUM(total), 0) AS amount, COALESCE(SUM(delivery_fee), 0) AS delivery FROM shop_orders o WHERE ${w}` as any[];
  const [v] = await sql`SELECT COUNT(*)::int AS sales, COALESCE(SUM(total), 0) AS amount FROM shop_orders o WHERE o.voided_at >= ${p.start} AND o.voided_at < ${p.end}` as any[];
  const category = await sql`SELECT l.category AS label, COUNT(DISTINCT o.id)::int AS sales, SUM(l.amount) AS amount, SUM(l.quantity * l.unit_cost) AS cost FROM shop_order_lines l JOIN shop_orders o ON o.id = l.order_id WHERE ${w} GROUP BY 1 ORDER BY 3 DESC` as any[];
  const items = await sql`SELECT l.product_id AS id, MAX(l.name) AS label, MAX(l.kind) AS kind, MAX(l.unit) AS unit, SUM(l.quantity) AS quantity, SUM(l.amount) AS amount, SUM(l.quantity * l.unit_cost) AS cost
    FROM shop_order_lines l JOIN shop_orders o ON o.id = l.order_id WHERE ${w} GROUP BY 1 ORDER BY 6 DESC` as any[];
  const withCost = (x: any) => ({ label: x.label as string, amount: r2(n(x.amount)), cost: r2(n(x.cost)), profit: r2(n(x.amount) - n(x.cost)) });
  const itemRows = items.map((i) => ({ ...withCost(i), id: i.id as number, kind: i.kind as string, unit: i.unit as string, quantity: r2(n(i.quantity)) }));
  const revenue = r2(n(t.amount)), cost = r2(items.reduce((a, i) => a + n(i.cost), 0));
  const stock = (await products({ cost: true })).filter((x) => x.kind === "goods" && x.active);
  return {
    sales: n(t.sales), revenue, delivery: r2(n(t.delivery)), cost, profit: r2(revenue - cost), margin: revenue ? Math.round(((revenue - cost) / revenue) * 1000) / 10 : 0, voided: { sales: n(v.sales), amount: r2(n(v.amount)) },
    byMethod: named(await group(sql`o.pay_method`), SHOP_METHOD_LABEL as Record<string, string>), byCustomer: named(await group(sql`o.customer_type`), { guest: "Hotel guests", walk_in: "Walk-ins and visitors" }),
    byChannel: named(await group(sql`o.channel`), { counter: "Shop counter", online: "Online orders" }), byCashier: await group(sql`o.sold_by`),
    byCategory: category.map((c) => ({ ...withCost(c), sales: n(c.sales) })), items: itemRows,
    daily: await group(sql`to_char(to_timestamp(o.sold_at / 1000.0) AT TIME ZONE 'Africa/Nairobi', 'YYYY-MM-DD')`, sql`1`),
    stock: stock.map((x) => ({ id: x.id, sku: x.sku, name: x.name, category: x.category, onHand: x.onHand ?? 0, unit: x.unit, cost: x.cost ?? 0, price: x.price, costValue: r2((x.onHand ?? 0) * (x.cost ?? 0)), saleValue: r2((x.onHand ?? 0) * x.price) })),
  };
}
export type ShopReport = Awaited<ReturnType<typeof shopReport>>;

export function shopWorkbook(r: ShopReport, p: Period): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  type Cell = string | number | null;
  const sheet = (name: string, title: string, head: string[], rows: Cell[][], money: number[], total?: Cell[], dated = true) => {
    const ws = wb.addWorksheet(name, { pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    addTitleBlock(ws, "The Chekata", title, dated ? p.from : undefined, dated ? p.to : undefined, ws.getColumn(Math.max(head.length, 4)).letter);
    const h = ws.addRow(head), top = h.number;
    styleHeaderRow(h);
    ws.views = [{ state: "frozen", ySplit: top }];
    rows.forEach((x) => ws.addRow(x));
    if (!rows.length) ws.addRow(["Nothing in this period."]); else if (total) styleTotalsRow(ws.addRow(total));
    head.forEach((label, i) => {
      const vals = rows.map((x) => x[i]), numeric = vals.some((v) => typeof v === "number");
      ws.getColumn(i + 1).width = Math.min(44, Math.max(14, label.length + 4, ...vals.map((v) => String(v ?? "").length + 5)));
      for (let k = top; k <= ws.rowCount; k++) { const c = ws.getCell(k, i + 1); if (numeric) c.alignment = { horizontal: "right" }; if (k > top && money.includes(i + 1)) c.numFmt = "#,##0.00"; }
    });
  };
  const sum = <X,>(x: X[], f: (v: X) => number) => r2(x.reduce((a, v) => a + f(v), 0));
  const split = (group: string, x: Row[]): Cell[][] => x.map((v) => [group, v.label, v.sales, v.amount]);
  sheet("Summary", "Hotel Shop: sales summary", ["Group", "Line", "Sales", "Amount (KES)"], [["Total", "All sales", r.sales, r.revenue], ["Total", "Cost of goods and services", null, r.cost], ["Total", "Gross profit", null, r.profit], ["Total", "Voided (not counted above)", r.voided.sales, r.voided.amount],
    ...split("Payment", r.byMethod), ...split("Customer", r.byCustomer), ...split("Where sold", r.byChannel), ...split("Sold by", r.byCashier)], [4]);
  sheet("Daily", "Hotel Shop: sales by day", ["Date", "Sales", "Amount (KES)"], r.daily.map((d) => [d.label, d.sales, d.amount]), [3], ["Total", r.sales, r.revenue]);
  const cats: Cell[][] = r.byCategory.map((c) => [c.label, c.amount, c.cost, c.profit]);
  if (r.delivery) cats.push(["Room delivery", r.delivery, 0, r.delivery]);
  sheet("Categories", "Hotel Shop: sales by category", ["Category", "Revenue", "Cost", "Gross profit"], cats, [2, 3, 4], ["Total", r.revenue, r.cost, r.profit]);
  sheet("Items", "Hotel Shop: items sold", ["Item", "Type", "Quantity", "Unit", "Revenue", "Cost", "Gross profit"], r.items.map((i) => [i.label, i.kind === "goods" ? "Goods" : "Service", i.quantity, i.unit, i.amount, i.cost, i.profit]), [5, 6, 7],
    ["Total", "", null, "", sum(r.items, (i) => i.amount), r.cost, sum(r.items, (i) => i.profit)]);
  sheet("Stock value", `Hotel Shop: stock on ${hotelToday()}`, ["SKU", "Item", "Category", "In stock", "Unit", "Cost each", "Price each", "Value at cost", "Value at selling price"], r.stock.map((s) => [s.sku, s.name, s.category, s.onHand, s.unit, s.cost, s.price, s.costValue, s.saleValue]), [6, 7, 8, 9],
    ["Total", "", "", null, "", null, null, sum(r.stock, (s) => s.costValue), sum(r.stock, (s) => s.saleValue)], false);
  return wb;
}
