// Hotel Shop, staff side: till, sales, online orders, products & services, stock, reports, setup.
import { may } from "./access-store";
import { saveBase64Upload } from "./uploads";
import type { Express, Request } from "express";
import fs from "node:fs";
import path from "node:path";
import { sql, storage } from "./storage";
import { stageLabel, type ShopSettings } from "@shared/shop";
import { firstName } from "@shared/names";
import { notifyModuleUsers } from "./director";
import { codeOwner } from "./item-card";
import { canUseStore } from "./store-access";
import { periodOf, sendWorkbook } from "./area-reports";
import { shopReport, shopWorkbook } from "./shop-report";
import { afterSale, baseUrl, cartTotal, cleanPhone, confirmShopPayment, fileRoot, insertOrder, kes, loadOrder, loadOrders, n, need, postCost, products, r2, readCart, rejectShopPayment, sell, ShopError, shopSettings, stockIn, stockLock, str, text, who, withReference, wrap } from "./shop";

const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
const smsShort = (given: unknown, total: number) => {
  if (given != null && given !== "" && n(given) + 0.5 < total) throw new ShopError(`The payment message is for ${kes(n(given))}, less than the total of ${kes(total)}.`);
};

export function registerShopRoutes(app: Express) {
  // ---------- till ----------
  app.get("/api/shop/catalog", need("till"), wrap(async (req, res) => { res.json(await products({ cost: may((req as any).user, "HSH009") || may((req as any).user, "HSH015") })); }));
  app.get("/api/shop/till-setup", need("till"), wrap(async (_req, res) => {
    const s = await shopSettings();
    const h = await storage.getSettings();
    res.json({ ready: !!s.storeId, allowRoomCharge: s.allowRoomCharge, receiptWidth: s.receiptWidth, receiptFooter: s.receiptFooter, hotelName: h.hotelName, hotelPhone: h.hotelPhone, hotelAddress: h.hotelAddress });
  }));
  app.get("/api/shop/guests", need("till"), wrap(async (_req, res) => {
    const rows = await sql`SELECT b.id, b.guest_name, r.name AS room FROM accommodation_bookings b JOIN rooms r ON r.id = b.room_id WHERE b.status = 'checked_in' ORDER BY r.name` as any[];
    res.json(rows.map((b) => ({ bookingId: b.id, name: b.guest_name, room: b.room })));
  }));
  app.post("/api/shop/sales", need("till"), wrap(async (req, res) => {
    const b = req.body ?? {}, by = who(req), method = String(b.paymentMethod ?? ""), clientKey = str(b.clientKey, 60) || null;
    const earlier = async () => { const [x] = clientKey ? await sql`SELECT id FROM shop_orders WHERE client_key = ${clientKey}` as any[] : []; return x ? { ...(await loadOrder(x.id)), warning: null } : null; };
    const same = await earlier();
    if (same) return res.json(same); // the same tap sent twice
    const bookingId = Number(b.bookingId) || null;
    if (method === "room" && !bookingId) throw new ShopError("Choose the guest whose room is charged.");
    const [guest] = bookingId ? await sql`SELECT b.id, b.guest_name, r.name AS room FROM accommodation_bookings b JOIN rooms r ON r.id = b.room_id WHERE b.id = ${bookingId} AND b.status = 'checked_in'` as any[] : [];
    if (bookingId && !guest) throw new ShopError("That guest is no longer checked in.", 409);
    const phone = str(b.phone) ? cleanPhone(b.phone) : null, email = str(b.email, 120) || null;
    if (phone === "") throw new ShopError("Check the phone number, or leave it empty.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ShopError("Check the email address, or leave it empty.");
    const save = async (reference: string | null) => {
      const orderNo = await storage.getNextSequenceNumber("shop_order");
      return await sql.begin(async (tx: any) => {
        await stockLock(tx);
        const cart = await readCart(b.lines, { online: false }, tx), total = cartTotal(cart);
        // The till shows the price it charges. If a price changed meanwhile, the cashier must see it first.
        if (b.expectedTotal != null && Math.abs(n(b.expectedTotal) - total) > 0.009) throw new ShopError(`A price has changed. The total is now ${kes(total)}. Check the cart and try again.`, 409);
        const tendered = method === "cash" && b.tendered != null && b.tendered !== "" ? r2(n(b.tendered)) : null;
        if (tendered != null && tendered + 0.004 < total) throw new ShopError(`${kes(tendered)} is less than the total of ${kes(total)}.`);
        if (method === "mpesa") smsShort(b.smsAmount, total);
        const o = await insertOrder(tx, cart, { order_no: orderNo, client_key: clientKey, channel: "counter", stage: "completed", fulfilment: "counter", customer_type: guest ? "guest" : "walk_in",
          customer_name: guest?.guest_name ?? (str(b.customerName, 80) || null), phone, email, booking_id: guest?.id ?? null, room_name: guest?.room ?? null, created_by: by });
        await sell(tx, o.id, { method, reference, bookingId, tendered, by });
        return o.id as number;
      }) as number;
    };
    let id: number;
    try { id = method === "room" ? await save(null) : await withReference(method, b.paymentReference, save); }
    catch (e: any) { const x = e?.code === "23505" ? await earlier() : null; if (x) return res.json(x); throw e; }
    const r = await afterSale(id, by), o = await loadOrder(id);
    if (phone && r.document?.publicToken) void text(phone, `Thank you for shopping at The Chekata. ${kes(o.total)}, ${o.orderNo}. Receipt: ${baseUrl()}/api/public/documents/${r.document.id}/pdf?token=${r.document.publicToken}`);
    res.status(201).json({ ...o, warning: r.warning });
  }));

  // ---------- sales ----------
  app.get("/api/shop/sales", need("sales"), wrap(async (req, res) => {
    const p = periodOf(req.query as any), q = `%${str(req.query.q, 60).toUpperCase()}%`;
    res.json(await loadOrders(sql`WHERE o.sold_at >= ${p.start} AND o.sold_at < ${p.end} AND (UPPER(o.order_no) LIKE ${q} OR UPPER(COALESCE(o.customer_name, '')) LIKE ${q} OR UPPER(COALESCE(o.payment_reference, o.void_reference, '')) LIKE ${q}) ORDER BY o.sold_at DESC LIMIT 500`));
  }));
  app.get("/api/shop/sales/:id", need("sales"), wrap(async (req, res) => { res.json(await loadOrder(Number(req.params.id))); }));
  app.post("/api/shop/sales/:id/void", need("voids"), wrap(async (req, res) => {
    const reason = str(req.body?.reason, 300), by = who(req), id = Number(req.params.id);
    if (reason.length < 3) throw new ShopError("Give the reason for voiding this sale.");
    const o = await loadOrder(id);
    if (!o.soldAt) throw new ShopError("Sale not found", 404);
    if (o.voidedAt) throw new ShopError("This sale is already voided.", 409);
    const docIds = (await sql`SELECT id FROM documents WHERE category = 'shop' AND source_id = ${id}` as any[]).map((d) => d.id as number);
    const entries = await sql`SELECT id, period_id FROM journal_entries WHERE status = 'posted' AND ((source_module = 'shop' AND source_id = ${id}) ${docIds.length ? sql`OR (source_module = 'receipts' AND source_id IN ${sql(docIds)})` : sql``})` as any[];
    for (const j of entries) {
      const period = j.period_id ? await storage.getAccountingPeriod(j.period_id) : null;
      if (period?.status === "closed") throw new ShopError(`This sale is in the closed period "${period.name}". Reopen that period in Finance to void it.`, 409);
    }
    await sql.begin(async (tx: any) => {
      await stockLock(tx);
      const [cur] = await tx`SELECT * FROM shop_orders WHERE id = ${id} FOR UPDATE`;
      if (cur.voided_at) throw new ShopError("This sale is already voided.", 409);
      if (cur.pay_method === "room") {
        if (n(cur.room_paid) > 0.004) throw new ShopError("The guest has already paid for this on the room bill, so it can't be voided here.", 409);
        const [b] = await tx`SELECT * FROM accommodation_bookings WHERE id = ${cur.booking_id} FOR UPDATE`;
        if (!b || b.status !== "checked_in") throw new ShopError("The guest has checked out, so this charge can't be taken off the room bill here.", 409);
        if (n(b.total_amount) - n(b.credited_amount) - n(b.amount_paid) + 0.5 < n(cur.total)) throw new ShopError("The room bill is already paid, so this charge can't be taken off here.", 409);
        await tx`UPDATE accommodation_bookings SET total_amount = total_amount - ${cur.total}, pos_charges = GREATEST(0, pos_charges - ${cur.total}) WHERE id = ${b.id}`;
      }
      for (const l of await tx`SELECT * FROM shop_order_lines WHERE order_id = ${id} AND kind = 'goods'`) {
        const after = r2((await stockIn(tx, l.inventory_item_id, l.store_id)) + n(l.quantity));
        await tx`INSERT INTO stock_ledger (item_id, store_id, transaction_type, quantity, direction, unit_cost, reference_type, reference_id, balance_after, notes, created_by, created_at)
          VALUES (${l.inventory_item_id}, ${l.store_id}, 'shop_void', ${l.quantity}, 'in', ${l.unit_cost}, 'shop_order', ${id}, ${after}, ${`Voided ${cur.order_no}: ${reason}`}, ${by}, ${Date.now()})`;
      }
      // "Entered by mistake": the money was never received for this sale, so the code can be used on the right one.
      const free = req.body?.freeReference === true && !!cur.payment_reference;
      await tx`UPDATE shop_orders SET voided_at = ${Date.now()}, voided_by = ${by}, void_reason = ${reason}, pay_status = 'voided', stage = 'cancelled', stage_at = ${Date.now()}, stage_by = ${by}, cancel_reason = ${reason},
        void_reference = ${free ? cur.payment_reference : null}, payment_reference = ${free ? null : cur.payment_reference} WHERE id = ${id}`;
      if (free) await tx`UPDATE online_payments SET mpesa_code = ${`VOID-${id}-`} || mpesa_code WHERE kind = 'shop' AND target_ref = ${cur.order_no} AND status = 'verified'`;
      for (const d of docIds) await tx`UPDATE documents SET payload_json = (payload_json::jsonb || jsonb_build_object('reversed', true, 'reversedReason', ${reason}::text))::text WHERE id = ${d}`;
      for (const j of entries) await tx`UPDATE journal_entries SET status = 'cancelled', cancelled_at = ${Date.now()}, cancelled_by = ${by}, cancel_reason = ${`Shop sale ${cur.order_no} voided: ${reason}`} WHERE id = ${j.id} AND status = 'posted'`;
    });
    void notifyModuleUsers("shop", { category: "system", title: `Shop sale ${o.orderNo} voided`, body: `${kes(o.total)} by ${by}: ${reason}`, page: "/shop/sales", linkPath: "/shop/sales" });
    res.json(await loadOrder(id));
  }));

  // ---------- online orders ----------
  app.get("/api/shop/orders/pending-count", need("orders"), wrap(async (_req, res) => {
    res.json({ count: Number((await sql`SELECT COUNT(*)::int AS c FROM shop_orders WHERE channel = 'online' AND stage = 'new'` as any[])[0].c) });
  }));
  app.get("/api/shop/orders", need("orders"), wrap(async (req, res) => {
    res.json(await loadOrders(req.query.done === "1" ? sql`WHERE o.channel = 'online' AND o.stage IN ('completed', 'cancelled') ORDER BY COALESCE(o.stage_at, o.created_at) DESC LIMIT 100`
      : sql`WHERE o.channel = 'online' AND o.stage NOT IN ('completed', 'cancelled') ORDER BY o.id`));
  }));
  const online = async (req: Request) => { const o = await loadOrder(Number(req.params.id)); if (o.channel !== "online") throw new ShopError("Order not found", 404); return o; };
  const notChecking = (o: { payStatus: string }) => { if (o.payStatus === "checking") throw new ShopError("Confirm or reject the customer's M-Pesa payment first.", 409); };
  const giveReason = (req: Request) => { const r = str(req.body?.reason, 300); if (r.length < 3) throw new ShopError("Give a reason. It is sent to the customer."); return r; };
  const moved = "This order has already moved on. Refresh the list.";

  app.post("/api/shop/orders/:id/stage", need("orders"), wrap(async (req, res) => {
    const o = await online(req), by = who(req), to = String(req.body?.stage ?? "");
    if (({ new: "preparing", preparing: "ready", ready: "completed" } as Record<string, string>)[o.stage] !== to) throw new ShopError(moved, 409);
    notChecking(o);
    let warning: string | null = null;
    if (to === "preparing" && !o.soldAt) {
      if (o.payChoice === "mpesa") throw new ShopError("This order is not paid yet. Take the payment first.", 409);
      if (o.payChoice === "room") {
        await sql.begin((tx: any) => sell(tx, o.id, { method: "room", reference: null, bookingId: o.bookingId, by }));
        warning = (await afterSale(o.id, by)).warning;
      }
    }
    if (to === "completed" && !o.soldAt) throw new ShopError("Take the payment before handing the order over.", 409);
    const done = await sql`UPDATE shop_orders SET stage = ${to}, stage_by = ${by}, stage_at = ${Date.now()} WHERE id = ${o.id} AND stage = ${o.stage} RETURNING id` as any[];
    if (!done.length) throw new ShopError(moved, 409);
    if (to === "ready") void text(o.phone, `Hi ${firstName(o.customerName ?? "")}, your shop order ${o.orderNo} is ${o.fulfilment === "delivery" ? `ready and on its way to ${o.roomName}` : "ready to collect at the hotel shop"}.${o.soldAt ? "" : ` Please pay ${kes(o.total)} when you receive it.`} - The Chekata`);
    res.json({ ...(await loadOrder(o.id)), message: `${o.orderNo}: ${stageLabel(to as any, o.fulfilment)}`, warning });
  }));
  app.post("/api/shop/orders/:id/confirm-payment", need("orders"), wrap(async (req, res) => {
    const o = await online(req);
    if (!o.mpesa) throw new ShopError("There is no payment waiting on this order.", 409);
    await confirmShopPayment(o.mpesa.id, who(req));
    res.json(await loadOrder(o.id));
  }));
  app.post("/api/shop/orders/:id/reject-payment", need("orders"), wrap(async (req, res) => {
    const o = await online(req), reason = giveReason(req);
    if (!o.mpesa) throw new ShopError("There is no payment waiting on this order.", 409);
    await rejectShopPayment(o.mpesa.id, who(req), reason);
    res.json(await loadOrder(o.id));
  }));
  app.post("/api/shop/orders/:id/collect-payment", need("orders"), wrap(async (req, res) => {
    const o = await online(req), by = who(req), method = String(req.body?.paymentMethod ?? "");
    notChecking(o);
    if (method === "mpesa") smsShort(req.body?.smsAmount, o.total);
    const run = (reference: string | null) => sql.begin((tx: any) => sell(tx, o.id, { method, reference, bookingId: o.bookingId, by }));
    if (method === "room") await run(null); else await withReference(method, req.body?.paymentReference, run);
    const r = await afterSale(o.id, by);
    res.json({ ...(await loadOrder(o.id)), warning: r.warning });
  }));
  // The shop counts the pages of a print job and corrects the quantity before it is paid.
  app.patch("/api/shop/orders/:id/lines", need("orders"), wrap(async (req, res) => {
    const o = await online(req), qty = n(req.body?.quantity), line = o.lines.find((l) => l.id === Number(req.body?.lineId));
    if (!line || !Number.isInteger(qty) || qty < 1 || qty > 10000) throw new ShopError("Enter a whole number of 1 or more.");
    await sql.begin(async (tx: any) => {
      await stockLock(tx);
      const [cur] = await tx`SELECT sold_at, pay_status, stage FROM shop_orders WHERE id = ${o.id} FOR UPDATE`;
      if (cur.sold_at || cur.pay_status === "checking" || cur.stage === "cancelled") throw new ShopError("The quantity can't change once a payment has been sent.", 409);
      if (line.kind === "goods") {
        const p = (await products({ cost: false }, tx)).find((x) => x.id === line.productId);
        if (qty - line.quantity > (p?.available ?? 0)) throw new ShopError(`Only ${p?.available ?? 0} more ${line.name} available.`, 409);
      }
      await tx`UPDATE shop_order_lines SET quantity = ${qty}, amount = ${r2(qty * line.unitPrice)} WHERE id = ${line.id}`;
      const [sum] = await tx`SELECT SUM(amount) AS a FROM shop_order_lines WHERE order_id = ${o.id}`;
      await tx`UPDATE shop_orders SET subtotal = ${r2(n(sum.a))}, total = ${r2(n(sum.a) + o.deliveryFee)} WHERE id = ${o.id}`;
    });
    res.json(await loadOrder(o.id));
  }));
  app.post("/api/shop/orders/:id/cancel", need("orders"), wrap(async (req, res) => {
    const o = await online(req), reason = giveReason(req);
    notChecking(o);
    const done = await sql`UPDATE shop_orders SET stage = 'cancelled', cancel_reason = ${reason}, stage_by = ${who(req)}, stage_at = ${Date.now()} WHERE id = ${o.id} AND sold_at IS NULL AND pay_status = 'unpaid' AND stage <> 'cancelled' RETURNING id` as any[];
    if (!done.length) throw new ShopError(o.soldAt ? "This order is already paid. Void it in Sales instead." : moved, 409);
    void text(o.phone, `Hi ${firstName(o.customerName ?? "")}, your shop order ${o.orderNo} was cancelled: ${reason}. - The Chekata`);
    res.json(await loadOrder(o.id));
  }));
  app.get("/api/shop/files/:id", need("orders"), wrap(async (req, res) => {
    const [f] = await sql`SELECT * FROM shop_files WHERE id = ${Number(req.params.id) || 0} AND order_id IS NOT NULL` as any[];
    const p = f ? path.join(fileRoot(), path.basename(f.stored)) : "";
    if (!f || f.removed_at || !fs.existsSync(p)) throw new ShopError("This file has been removed.", 404);
    res.setHeader("Content-Type", MIME[f.ext] ?? "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `attachment; filename="${f.name.replace(/"/g, "")}"`);
    res.end(fs.readFileSync(p));
  }));

  // ---------- products & services ----------
  const readProduct = (b: any, cur?: any) => {
    const kind = cur?.kind ?? b.kind, name = str(b.name, 120), category = str(b.category, 60), price = r2(n(b.price)), imageUrl = str(b.imageUrl, 300) || null;
    if (kind !== "goods" && kind !== "service") throw new ShopError("Choose goods or a service.");
    if (name.length < 2) throw new ShopError("Enter the name.");
    if (!category) throw new ShopError("Enter the category.");
    if (!(price > 0)) throw new ShopError("Enter the selling price.");
    if (n(b.cost) < 0 || n(b.reorderLevel) < 0) throw new ShopError("Cost and reorder level can't be below zero.");
    if (imageUrl && !/^(https:\/\/|\/[\w-]*uploads\/)/.test(imageUrl)) throw new ShopError("Upload the picture again.");
    return { kind, name, category, price, unit: str(b.unit, 20) || (kind === "service" ? "page" : "piece"), barcode: str(b.barcode, 60) || null, sku: str(b.sku, 40).toUpperCase() || null, cost: r2(n(b.cost)), description: str(b.description, 400) || null,
      image_url: imageUrl, online: b.online === false ? 0 : 1, quick: b.quick ? 1 : 0, needs_file: kind === "service" && b.needsFile ? 1 : 0, active: b.active === false ? 0 : 1 };
  };
  const clash = async (p: ReturnType<typeof readProduct>, id: number, itemId: number | null) => {
    const bar = p.barcode ? await codeOwner(p.barcode, itemId, id) : null;
    if (bar) throw new ShopError(`Barcode ${p.barcode} is already on ${bar}.`, 409);
    const [sku] = p.sku ? await sql`SELECT name FROM shop_products WHERE UPPER(sku) = ${p.sku} AND id <> ${id} UNION ALL SELECT name FROM inventory_items WHERE UPPER(code) = ${p.sku} AND id <> ${itemId ?? 0} LIMIT 1` as any[] : [];
    if (sku) throw new ShopError(`SKU ${p.sku} is already used by ${sku.name}.`, 409);
  };
  /** Checked under the stock lock: an item marked for internal use can't be put on sale. */
  const forSale = async (tx: any, itemId: number) => {
    await stockLock(tx);
    const [i] = await tx`SELECT name, internal_use FROM inventory_items WHERE id = ${itemId}`;
    if (i?.internal_use) throw new ShopError(`${i.name} is for internal use, so it can't be put on sale. To sell it, tick "For sale" on its stock card in Inventory first.`, 409);
  };
  const oneProduct = async (id: number) => (await products({ cost: true })).find((x) => x.id === id);
  // Stock items already in Inventory that are not on sale in the shop yet.
  app.get("/api/shop/products/stock-items", need("products"), wrap(async (_req, res) => {
    res.json(await sql`SELECT id, code, name, category, unit_of_measure AS unit, barcode, selling_price AS price FROM inventory_items i WHERE active = 1 AND internal_use = 0 AND NOT EXISTS (SELECT 1 FROM shop_products p WHERE p.inventory_item_id = i.id) ORDER BY name`);
  }));
  app.post("/api/shop/products/image", need("products"), wrap(async (req, res) => {
    const mimeType = str(req.body?.mimeType, 40);
    if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) throw new ShopError("Choose a JPG, PNG or WebP picture.");
    res.status(201).json({ url: saveBase64Upload({ category: "shop", dataBase64: String(req.body?.dataBase64 ?? ""), mimeType }).url });
  }));
  app.post("/api/shop/products", need("products"), wrap(async (req, res) => {
    const p = readProduct(req.body ?? {}), s = await shopSettings();
    let itemId = p.kind === "goods" ? Number(req.body?.inventoryItemId) || null : null;
    if (itemId) {
      const [i] = await sql`SELECT code FROM inventory_items WHERE id = ${itemId}` as any[];
      if (!i) throw new ShopError("That stock item no longer exists.", 404);
      const [x] = await sql`SELECT name FROM shop_products WHERE inventory_item_id = ${itemId}` as any[];
      if (x) throw new ShopError(`That stock item is already on sale as ${x.name}.`, 409);
      p.sku = String(i.code).toUpperCase();
    } else if (p.kind === "goods") {
      if (!p.sku) throw new ShopError("Enter the SKU.");
      if (!s.assetAccountId) throw new ShopError("Choose the stock account in Hotel Shop → Shop setup first.", 409);
    }
    await clash(p, 0, itemId);
    const id = await sql.begin(async (tx: any) => {
      if (itemId) await forSale(tx, itemId);
      if (p.kind === "goods" && !itemId) [{ id: itemId }] = await tx`INSERT INTO inventory_items (code, name, category, unit_of_measure, reorder_level, last_unit_cost, gl_asset_account_id, active, created_at)
        VALUES (${p.sku}, ${p.name}, ${p.category}, ${p.unit}, ${n(req.body?.reorderLevel)}, ${p.cost}, ${s.assetAccountId}, 1, ${Date.now()}) RETURNING id`;
      const [x] = await tx`INSERT INTO shop_products ${tx({ ...p, inventory_item_id: itemId, created_by: who(req), created_at: Date.now() })} RETURNING id`;
      if (itemId) await tx`UPDATE inventory_items SET barcode = ${p.barcode} WHERE id = ${itemId}`;
      return x.id as number;
    }) as number;
    res.status(201).json(await oneProduct(id));
  }));
  app.patch("/api/shop/products/:id", need("products"), wrap(async (req, res) => {
    const id = Number(req.params.id) || 0, [cur] = await sql`SELECT * FROM shop_products WHERE id = ${id}` as any[];
    if (!cur) throw new ShopError("Item not found", 404);
    const p = readProduct(req.body ?? {}, cur);
    if (cur.kind === "goods") p.sku = cur.sku; // the SKU is the stock item's code
    await clash(p, id, cur.inventory_item_id);
    await sql.begin(async (tx: any) => {
      if (cur.inventory_item_id && p.active) await forSale(tx, cur.inventory_item_id);
      await tx`UPDATE shop_products SET ${tx(p)} WHERE id = ${id}`;
      if (cur.inventory_item_id) await tx`UPDATE inventory_items SET barcode = ${p.barcode} WHERE id = ${cur.inventory_item_id}`;
      // The cost of goods comes from Purchasing when stock is received, so only the reorder level changes here.
      if (cur.inventory_item_id && req.body?.reorderLevel != null) await tx`UPDATE inventory_items SET reorder_level = ${n(req.body.reorderLevel)} WHERE id = ${cur.inventory_item_id}`;
    });
    res.json(await oneProduct(id));
  }));

  // ---------- stock ----------
  const stock = async () => {
    const rows = (await products({ cost: true })).filter((p) => p.kind === "goods" && p.active);
    const due = rows.length ? await sql`SELECT l.item_id, r.pr_number FROM purchase_requisition_lines l JOIN purchase_requisitions r ON r.id = l.requisition_id WHERE l.item_id IN ${sql(rows.map((r) => r.inventoryItemId!))}
      AND r.status NOT IN ('rejected', 'cancelled') AND NOT EXISTS (SELECT 1 FROM purchase_orders o WHERE o.requisition_id = r.id AND o.status IN ('received', 'cancelled'))` as any[] : [];
    return rows.map((p) => ({ ...p, value: r2((p.onHand ?? 0) * (p.cost ?? 0)), low: (p.available ?? 0) <= p.reorderLevel, onOrder: (due.find((d) => d.item_id === p.inventoryItemId)?.pr_number ?? null) as string | null }));
  };
  app.get("/api/shop/stock", need("stock"), wrap(async (_req, res) => { res.json(await stock()); }));
  app.post("/api/shop/stock/reorder", need("stock"), wrap(async (req, res) => {
    const asked = (Array.isArray(req.body?.lines) ? req.body.lines : []).filter((l: any) => n(l?.quantity) > 0), rows = await stock();
    if (!asked.length) throw new ShopError("Enter a quantity for at least one item.");
    const lines = asked.map((l: any) => {
      const p = rows.find((x) => x.id === Number(l.productId));
      if (!p) throw new ShopError("One of the items is no longer in the shop.", 409);
      if (p.onOrder) throw new ShopError(`${p.name} is already on ${p.onOrder}.`, 409);
      return { itemId: p.inventoryItemId, description: p.name, quantity: r2(n(l.quantity)), unitOfMeasure: p.unit, estimatedUnitCost: p.cost ?? 0, notes: `${p.onHand} in the shop, reorder level ${p.reorderLevel}` };
    });
    const pr: any = await storage.createPurchaseRequisition({ requestedBy: who(req), department: "Hotel Shop", purpose: "Restock the hotel shop", type: "stock", createdAt: Date.now() } as any, lines);
    void notifyModuleUsers("purchasing", { category: "approval", title: `Shop restock request ${pr.prNumber}`, body: `${lines.length} item${lines.length === 1 ? "" : "s"} asked for by ${who(req)}. Check it and submit it for approval.`, page: "/purchasing", linkPath: "/purchasing" });
    res.status(201).json({ id: pr.id, prNumber: pr.prNumber });
  }));

  // ---------- setup ----------
  app.get("/api/shop/settings", need("setup"), wrap(async (_req, res) => { res.json(await shopSettings()); }));
  app.get("/api/shop/settings/options", need("setup"), wrap(async (req, res) => {
    const accounts = (type: string) => sql`SELECT id, code, name FROM chart_of_accounts WHERE type = ${type} AND active = 1 AND blocked = 0 AND kind = 'posting' ORDER BY code`;
    const [c] = await sql`SELECT COUNT(*)::int AS c, MAX(cost_note) AS why FROM shop_orders WHERE cost_note IS NOT NULL AND voided_at IS NULL` as any[];
    res.json({ stores: (await sql`SELECT id, name FROM stores WHERE active = 1 ORDER BY name` as any[]).filter((s) => canUseStore(req, s.id)), assets: await accounts("asset"), expenses: await accounts("expense"), costProblems: Number(c.c), costProblem: c.why });
  }));
  app.post("/api/shop/settings/repost-costs", need("setup"), wrap(async (req, res) => {
    const rows = await sql`SELECT id, order_no FROM shop_orders WHERE cost_note IS NOT NULL AND journal_entry_id IS NULL AND voided_at IS NULL ORDER BY id LIMIT 500` as any[];
    for (const r of rows) await postCost(r.id, r.order_no, who(req));
    const [c] = await sql`SELECT COUNT(*)::int AS c FROM shop_orders WHERE cost_note IS NOT NULL AND voided_at IS NULL` as any[];
    res.json({ left: Number(c.c) });
  }));
  app.put("/api/shop/settings", need("setup"), wrap(async (req, res) => {
    const b = req.body ?? {}, cur = await shopSettings(), num = (v: unknown, d: number, max = 1e7) => (v == null || v === "" ? d : Math.min(max, Math.max(0, n(v))));
    const s: ShopSettings = {
      storeId: Number(b.storeId) || null, assetAccountId: Number(b.assetAccountId) || null, cogsAccountId: Number(b.cogsAccountId) || null, onlineOpen: !!b.onlineOpen, onlineNote: str(b.onlineNote, 300), hours: str(b.hours, 120),
      allowRoomCharge: !!b.allowRoomCharge, allowPayOnCollection: !!b.allowPayOnCollection, roomChargeLimit: num(b.roomChargeLimit, 0), deliveryFee: r2(num(b.deliveryFee, 0)), keepFilesDays: Math.round(num(b.keepFilesDays, cur.keepFilesDays, 90)),
      maxOpenOrders: Math.round(num(b.maxOpenOrders, cur.maxOpenOrders, 50)), receiptWidth: Number(b.receiptWidth) === 58 ? 58 : 80, receiptFooter: str(b.receiptFooter, 200),
    };
    if (s.onlineOpen && !s.storeId) throw new ShopError("Choose the shop's store before opening online orders.");
    for (const [id, table, label] of [[s.storeId, "stores", "store"], [s.assetAccountId, "chart_of_accounts", "stock account"], [s.cogsAccountId, "chart_of_accounts", "cost account"]] as const)
      if (id && !(await sql`SELECT 1 FROM ${sql(table)} WHERE id = ${id}` as any[]).length) throw new ShopError(`That ${label} no longer exists.`);
    await sql`INSERT INTO shop_settings (id, data, updated_by, updated_at) VALUES (1, ${JSON.stringify(s)}, ${who(req)}, ${Date.now()}) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`;
    res.json(s);
  }));

  // ---------- reports ----------
  app.get("/api/shop/report", need("reports"), wrap(async (req, res) => { res.json(await shopReport(periodOf(req.query as any))); }));
  app.get("/api/shop/report/export", need("reports"), wrap(async (req, res) => { const p = periodOf(req.query as any); await sendWorkbook(res, shopWorkbook(await shopReport(p), p), "Hotel-Shop", p); }));
}
