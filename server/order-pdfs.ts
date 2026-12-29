// Purchase orders and payment vouchers as PDFs. Both can be printed only once approved, so an unapproved one never leaves the office.
import type { Express } from "express";
import PDFDocument from "pdfkit";
import { sql, storage } from "./storage";
import { requireModule } from "./auth";
import { ShopError, n, wrap } from "./shop";
import { idOf } from "./payables";
import { companyDisplayName, companyIdLines, drawCompanyHeaderName, drawLogo, hotelLogo } from "./pdf";
import { SIGN_H, drawSignBlock, nextPage, stampDate, stampFor, type SignLine, type Stamp } from "./stamp";
import { signatureOn } from "./signatures";
import { PO_PRINTABLE, VOUCHER_PRINTABLE } from "@shared/stamp";

const accent = "#b5502f", dark = "#2a2118", muted = "#6b6157", rule = "#d9d0c4";
const money = (v: number) => `KES ${v.toLocaleString("en-KE", { minimumFractionDigits: Math.abs(v - Math.round(v)) >= 0.005 ? 2 : 0, maximumFractionDigits: 2 })}`;
const METHOD: Record<string, string> = { cash: "Cash", mpesa: "M-Pesa", card: "Card", bank_transfer: "Bank transfer", cheque: "Cheque" };
type Col = { title: string; x: number; w: number; align: "left" | "right" };
type Sheet = {
  title: string; number: string; date: string; facts: [string, string][]; cols: Col[]; rows: string[][]; total: [string, number]; notes: string[];
  sign: SignLine[]; stamp: Stamp | null; stampDate: string;
};

export async function sheetPdf(s: Sheet): Promise<Buffer> {
  const settings = await storage.getSettings(), logo = await hotelLogo();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: `${s.title} ${s.number}` } }), chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    const x = logo ? 108 : 50;
    drawLogo(doc, logo, 50, 48);
    drawCompanyHeaderName(doc, companyDisplayName(settings), x, 50, 330 - x, accent);
    let y = 78;
    doc.font("Helvetica").fontSize(9).fillColor(muted);
    for (const t of [settings.hotelAddress, settings.hotelPhone && `Tel: ${settings.hotelPhone}`, settings.hotelEmail, ...companyIdLines(settings)]) if (t) { doc.text(t, x, y, { width: 345 - x, height: 12, lineBreak: false, ellipsis: true }); y += 13; }
    doc.fillColor(dark).font("Helvetica-Bold").fontSize(17).text(s.title, 330, 51, { width: 215, align: "right" });
    doc.font("Helvetica").fontSize(9.5).fillColor(muted).text(`No: ${s.number}`, 330, 75, { width: 215, align: "right" }).text(`Date: ${s.date}`, 330, 89, { width: 215, align: "right" });
    y = Math.max(y, 116) + 12;
    doc.moveTo(50, y).lineTo(545, y).lineWidth(1).strokeColor(rule).stroke();
    y += 14;
    const room = (h: number) => { if (y + h <= 780) return false; y = nextPage(doc, `${s.title} ${s.number}`); return true; };
    // Two facts to a row; a long one makes the row taller.
    for (let i = 0; i < s.facts.length; i += 2) {
      const pair = s.facts.slice(i, i + 2);
      doc.font("Helvetica-Bold").fontSize(10.5);
      const h = Math.max(...pair.map(([, v]) => doc.heightOfString(v || "-", { width: 235 })));
      room(h + 26);
      pair.forEach(([l, v], k) => { const at = k ? 310 : 50; doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(l, at, y); doc.font("Helvetica-Bold").fontSize(10.5).fillColor(dark).text(v || "-", at, y + 11, { width: 235 }); });
      y += h + 21;
    }
    y += 4;
    const head = () => {
      doc.rect(50, y, 495, 20).fill(accent); doc.font("Helvetica-Bold").fontSize(9).fillColor("#ffffff");
      for (const c of s.cols) doc.text(c.title, c.x, y + 6, { width: c.w, align: c.align, lineBreak: false });
      y += 26;
    };
    room(60); head();
    doc.font("Helvetica").fontSize(9);
    // The last item, the total and the signatures stay on one page, so the stamp is never on a sheet of its own.
    const end = 34 + s.notes.reduce((h, t) => h + doc.heightOfString(t, { width: 495 }) + 6, 0) + SIGN_H + 12;
    s.rows.forEach((r, at) => {
      doc.font("Helvetica").fontSize(10);
      const h = Math.max(...r.map((t, i) => doc.heightOfString(t || " ", { width: s.cols[i].w })));
      if (room(h + 12 + (at === s.rows.length - 1 ? Math.min(end, 500) : 0))) { head(); doc.font("Helvetica").fontSize(10); }
      r.forEach((t, i) => doc.fillColor(dark).text(t, s.cols[i].x, y, { width: s.cols[i].w, align: s.cols[i].align }));
      y += h + 6; doc.moveTo(50, y).lineTo(545, y).lineWidth(0.5).strokeColor(rule).stroke(); y += 6;
    });
    room(34); y += 6;
    doc.font("Helvetica-Bold").fontSize(11.5).fillColor(dark).text(s.total[0], 300, y, { width: 110 }).text(money(s.total[1]), 400, y, { width: 137, align: "right" });
    y += 26;
    for (const t of s.notes) { doc.font("Helvetica").fontSize(9); const h = doc.heightOfString(t, { width: 495 }); room(h + 6); doc.font("Helvetica").fontSize(9).fillColor(muted).text(t, 50, y, { width: 495 }); y += h + 6; }
    room(SIGN_H + 12);
    y = Math.max(y + 12, Math.min(620, 780 - SIGN_H));
    drawSignBlock(doc, y, s.sign, s.stamp, s.stampDate);
    doc.end();
  });
}

async function orderPdf(id: number) {
  const [p] = await sql`SELECT p.*, r.pr_number, r.approved_by AS pr_by, r.approved_at AS pr_at, s.name, s.contact_person, s.phone, s.email, s.address, s.kra_pin, s.payment_terms
    FROM purchase_orders p LEFT JOIN purchase_requisitions r ON r.id = p.requisition_id LEFT JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ${id}` as any[];
  if (!p) throw new ShopError("Purchase order not found.", 404);
  if (!PO_PRINTABLE.includes(p.status)) throw new ShopError(["cancelled", "rejected"].includes(p.status) ? `${p.po_number} was ${p.status}, so it can't be printed.` : `${p.po_number} can be printed once it is approved.`, 409);
  const lines = await sql`SELECT * FROM purchase_order_lines WHERE po_id = ${id} ORDER BY id` as any[];
  const by = p.approved_by ?? p.pr_by, at = Number(p.approved_at ?? p.pr_at ?? p.created_at), signed = await signatureOn("purchase_order", id);
  const pdf = await sheetPdf({
    title: "PURCHASE ORDER", number: p.po_number, date: stampDate(at),
    facts: [["Supplier", p.name], ["Contact", [p.contact_person, p.phone, p.email].filter(Boolean).join("\n")], ["Supplier address", p.address], ["Supplier KRA PIN", p.kra_pin], ["Deliver by", p.expected_date ? stampDate(p.expected_date) : "Not set"], ["Payment terms", p.payment_terms], ["Requisition", p.pr_number], ["Approved by", by ? `${by}, ${stampDate(at)}` : ""]].filter(([l, v]) => v || l === "Supplier") as [string, string][],
    cols: [{ title: "Item", x: 58, w: 230, align: "left" }, { title: "Quantity", x: 292, w: 75, align: "right" }, { title: "Unit price", x: 372, w: 75, align: "right" }, { title: "Amount", x: 452, w: 85, align: "right" }],
    rows: lines.map((l) => [l.description, `${+n(l.quantity).toFixed(3)} ${l.unit_of_measure ?? ""}`.trim(), money(n(l.unit_cost)).slice(4), money(n(l.line_total) || n(l.quantity) * n(l.unit_cost)).slice(4)]),
    total: ["Total", n(p.total_amount)],
    notes: [...(p.cancelled_at ? [`The part not yet delivered was cancelled on ${stampDate(Number(p.cancelled_at))}.`] : []), `Quote ${p.po_number} on your delivery note and invoice. Goods that are not on this order will not be accepted.`],
    sign: [{ label: "Approved by", name: by }, { label: signed ? `Signature, ${stampDate(signed.at)}` : "Signature", signature: signed?.image }], stamp: await stampFor("purchase_order"), stampDate: stampDate(at),
  });
  return { pdf, name: p.po_number };
}

async function voucherPdf(id: number) {
  const [v] = await sql`SELECT v.*, b.name AS bank, b.bank_name, a.code, a.name AS account, j.status AS journal FROM payment_vouchers v LEFT JOIN bank_accounts b ON b.id = v.bank_account_id
    LEFT JOIN chart_of_accounts a ON a.id = v.expense_account_id LEFT JOIN journal_entries j ON j.id = v.journal_entry_id WHERE v.id = ${id}` as any[];
  if (!v) throw new ShopError("Payment voucher not found.", 404);
  if (v.journal === "cancelled") throw new ShopError(`The payment on ${v.voucher_number} was cancelled, so it can't be printed.`, 409);
  if (!VOUCHER_PRINTABLE.includes(v.status)) throw new ShopError(["cancelled", "rejected"].includes(v.status) ? `${v.voucher_number} was ${v.status}, so it can't be printed.` : `${v.voucher_number} can be printed once it is approved.`, 409);
  const bills = await sql`SELECT b.bill_number, b.invoice_number, a.amount FROM supplier_bill_payments a JOIN supplier_bills b ON b.id = a.bill_id WHERE a.voucher_id = ${id} ORDER BY a.id` as any[];
  const at = Number(v.approved_at ?? v.created_at), signed = await signatureOn("payment_voucher", id);
  const pdf = await sheetPdf({
    title: "PAYMENT VOUCHER", number: v.voucher_number, date: stampDate(v.voucher_date),
    facts: [["Pay to", v.payee_name], ["Status", v.status === "posted" ? "Paid" : "Approved, not yet paid"], ["Paid from", v.bank ?? ""], ["Method", `${METHOD[v.payment_method] ?? v.payment_method}${v.payment_reference ? `, ${v.payment_reference}` : ""}`], ["Requested by", v.requested_by], ["Approved by", v.approved_by ? `${v.approved_by}, ${stampDate(at)}` : ""], ...(v.reviewed_by ? [["Reviewed by", v.reviewed_by] as [string, string]] : [])],
    cols: [{ title: "Details", x: 58, w: 235, align: "left" }, { title: "Account", x: 300, w: 145, align: "left" }, { title: "Amount", x: 452, w: 85, align: "right" }],
    rows: bills.length ? bills.map((b) => [`${b.bill_number}${b.invoice_number ? `, supplier invoice ${b.invoice_number}` : ""}`, `${v.code} ${v.account}`, money(n(b.amount)).slice(4)]) : [[v.description, `${v.code} ${v.account}`, money(n(v.amount)).slice(4)]],
    total: ["Total", n(v.amount)], notes: bills.length && v.description ? [v.description] : [],
    sign: [{ label: signed ? `Approved by: signature, ${stampDate(signed.at)}` : "Approved by: signature", name: v.approved_by, signature: signed?.image }, { label: "Received by: name, signature, date" }], stamp: await stampFor("payment_voucher"), stampDate: stampDate(at),
  });
  return { pdf, name: v.voucher_number };
}

export function registerOrderPdfRoutes(app: Express) {
  const send = (make: (id: number) => Promise<{ pdf: Buffer; name: string }>) => wrap(async (req, res) => { const { pdf, name } = await make(idOf(req)); res.setHeader("Content-Type", "application/pdf").setHeader("Content-Disposition", `inline; filename="${name}.pdf"`).send(pdf); });
  app.get("/api/purchasing/orders/:id/pdf", requireModule("purchasing"), send(orderPdf));
  app.get("/api/finance/payment-vouchers/:id/pdf", requireModule("finance-daily"), send(voucherPdf));
}
