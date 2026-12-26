import type { ShopOrder } from "@shared/shop";
import { SHOP_METHOD_LABEL } from "@shared/shop";
import { errText } from "@/lib/api-error";
import { apiRequest, queryClient } from "@/lib/queryClient";
export { errText };

/** KES, with cents only when there are any. */
export const kes = (x: number) => {
  const v = Math.round((x || 0) * 100) / 100, cents = Number.isInteger(v) ? 0 : 2;
  return new Intl.NumberFormat("en-KE", { style: "currency", currency: "KES", currencyDisplay: "code", minimumFractionDigits: cents, maximumFractionDigits: cents }).format(v);
};
export const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
export const send = async (method: string, url: string, body?: unknown) => (await apiRequest(method, url, body)).json();
/** Everything the shop shows is refreshed together: a sale changes stock, sales, orders and reports. */
export const refreshShop = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/shop/") || q.queryKey[0] === "/api/accommodation-bookings" });
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export type TillSetup = { ready: boolean; allowRoomCharge: boolean; receiptWidth: 58 | 80; receiptFooter: string; hotelName: string; hotelPhone: string | null; hotelAddress: string | null };

export const readFile = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error("That file couldn't be read.")); r.readAsDataURL(f); });

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function receiptHtml(o: ShopOrder, s: TillSetup, test: boolean) {
  const row = (a: string, b: string, cls = "") => `<div class="r ${cls}"><span>${esc(a)}</span><span>${esc(b)}</span></div>`;
  const room = o.payMethod === "room";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(o.orderNo)}</title><style>
    @page{size:${s.receiptWidth}mm auto;margin:0}*{box-sizing:border-box}body{width:${s.receiptWidth}mm;margin:0;padding:3mm;font:${s.receiptWidth === 58 ? 11 : 12}px/1.35 Arial,sans-serif;color:#000}
    .c{text-align:center}.b{font-weight:700}.big{font-size:1.25em}.r{display:flex;justify-content:space-between;gap:6px}.r span:last-child{white-space:nowrap}hr{border:0;border-top:1px dashed #000;margin:5px 0}.i{margin-bottom:3px;overflow-wrap:anywhere}</style></head><body>
    ${test ? '<div class="c b">TEST COMPANY</div>' : ""}<div class="c b big">${esc(s.hotelName)}</div><div class="c">Hotel Shop</div>${s.hotelAddress ? `<div class="c">${esc(s.hotelAddress)}</div>` : ""}${s.hotelPhone ? `<div class="c">${esc(s.hotelPhone)}</div>` : ""}<hr>
    ${o.voidedAt ? '<div class="c b big">VOIDED</div>' : ""}${row(room ? "Room charge" : "Receipt", o.orderNo, "b")}${row("Date", new Date(o.soldAt ?? o.createdAt).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }))}
    ${o.soldBy ? row("Served by", o.soldBy) : ""}${o.customerName ? row("Customer", o.customerName) : ""}${o.roomName ? row("Room", o.roomName) : ""}<hr>
    ${o.lines.map((l) => `<div class="i">${esc(l.name)}${row(`${l.quantity} ${l.unit} × ${kes(l.unitPrice)}`, kes(l.amount))}</div>`).join("")}${o.deliveryFee ? row("Room delivery", kes(o.deliveryFee)) : ""}<hr>
    ${row("TOTAL", kes(o.total), "b big")}${row(room ? "Charged to room" : `Paid by ${SHOP_METHOD_LABEL[o.payMethod ?? ""] ?? ""}`, room ? o.roomName ?? "" : kes(o.tendered ?? o.total))}${o.tendered != null && o.tendered > o.total ? row("Change", kes(o.tendered - o.total)) : ""}${o.paymentReference ? row("Reference", o.paymentReference) : ""}
    ${room ? '<br><div>Pay with the room bill.</div><br><div>Guest signature ______________</div>' : ""}${s.receiptFooter ? `<hr><div class="c">${esc(s.receiptFooter)}</div>` : ""}</body></html>`;
}
/** Prints on the receipt printer through a hidden frame, so no pop-up can be blocked. */
export function printReceipt(o: ShopOrder, s: TillSetup, test: boolean) {
  document.getElementById("shop-receipt-frame")?.remove();
  const f = document.createElement("iframe");
  f.id = "shop-receipt-frame"; f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  f.onload = () => { f.contentWindow?.focus(); f.contentWindow?.print(); };
  f.srcdoc = receiptHtml(o, s, test);
  document.body.appendChild(f);
}
