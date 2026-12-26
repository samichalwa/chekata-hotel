// Stock that can still be issued. An approved requisition books its stock from approval until the picking slip is posted.
import { sql } from "./storage";
import { n, r2, shopSettings } from "./shop";
import type { Available } from "@shared/available";

/** One row for each item a store has stock of, or has promised. `except`: a requisition whose own booking is left out. */
export async function availableStock(except = 0): Promise<Available[]> {
  const shop = (await shopSettings()).storeId ?? 0;
  const rows = await sql`SELECT x.store_id, x.item_id, SUM(x.stock)::float8 AS stock, SUM(x.booked)::float8 AS booked, SUM(x.shop)::float8 AS shop FROM (
      SELECT store_id, item_id, SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END) AS stock, 0 AS booked, 0 AS shop FROM stock_ledger GROUP BY 1, 2
      UNION ALL SELECT r.store_id, l.item_id, 0, SUM(l.quantity_requested - l.quantity_issued), 0 FROM internal_requisition_lines l JOIN internal_requisitions r ON r.id = l.requisition_id
        WHERE r.status = 'approved' AND r.id <> ${except} GROUP BY 1, 2
      UNION ALL SELECT ${shop}::int, l.inventory_item_id, 0, 0, SUM(l.quantity) FROM shop_order_lines l JOIN shop_orders o ON o.id = l.order_id
        WHERE ${shop}::int > 0 AND l.inventory_item_id IS NOT NULL AND o.sold_at IS NULL AND o.stage <> 'cancelled' GROUP BY 2
    ) x GROUP BY 1, 2` as any[];
  return rows.map((r) => {
    const inStock = r2(n(r.stock)), booked = r2(n(r.booked)), held = r2(n(r.shop));
    return { storeId: r.store_id, itemId: r.item_id, inStock, booked, shop: held, available: Math.max(0, r2(inStock - booked - held)) };
  });
}
