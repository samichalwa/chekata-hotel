import { SIGN_H, drawReportEnd, drawSignBeside, drawSignBlock, nextPage, ownLogo, stampFor, type Stamp } from "./stamp";
import PDFDocument from "pdfkit";
import qrcode from "qrcode-generator";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import type { Settings, MaintenanceIssue } from "@shared/schema";
import { getCurrentEnvironment } from "./db-context";
import { UPLOADS_ROOT, TEST_UPLOADS_ROOT } from "./uploads";

// Every PDF generated while a request is running in the Test environment
// gets "TEST COMPANY — " prefixed onto the company/hotel name wherever it
// appears, so a Test-generated invoice/receipt/payslip/report can never be
// mistaken for a real one, even out of context (e.g. forwarded by email).
export function companyDisplayName(settings: Settings): string {
  const name = settings.hotelName || "The Chekata";
  return getCurrentEnvironment() === "test" ? `TEST COMPANY — ${name}` : name;
}

// The "TEST COMPANY — " prefix can make the header name noticeably longer
// than the hotel name alone, which would otherwise run into the document
// title box drawn to its right. Shrink the font just enough to fit the
// available width instead of letting the two overlap.
export function drawCompanyHeaderName(doc: PDFKit.PDFDocument, text: string, x: number, y: number, maxWidth: number, color: string): void {
  const maxSize = 22;
  const minSize = 9;
  doc.font("Helvetica-Bold");
  let size = maxSize;
  while (size > minSize && doc.fontSize(size).widthOfString(text) > maxWidth) {
    size -= 1;
  }
  // Force a single line (lineBreak: false) so the name never wraps and pushes
  // into the fixed-position address/phone lines drawn below it — if it still
  // doesn't fit at the floor size, truncate with an ellipsis instead of wrapping.
  doc.fillColor(color).fontSize(size).text(text, x, y + (maxSize - size) * 0.6, { width: maxWidth, ellipsis: true, lineBreak: false });
}

// Resolves next to this file in both dev (server/, run via tsx as ESM,
// where __dirname is undefined) and the production bundle (dist/index.cjs,
// a real CJS module where __dirname is always defined natively) — as long
// as the build step copies assets/ alongside dist/index.cjs (see
// script/build.ts).
const moduleDir = typeof __dirname !== "undefined" ? __dirname : path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.join(moduleDir, "assets", "chekata-logo.jpg");
const LOGO_EXISTS = fs.existsSync(LOGO_PATH);
/** The logo to print: the one in Settings → Stamps and signatures, or the one that came with the system. */
export const hotelLogo = async (): Promise<Buffer | string | null> => (await ownLogo()) ?? (LOGO_EXISTS ? LOGO_PATH : null);
/** Drawn whole inside a square, whatever its shape. */
export const drawLogo = (doc: PDFKit.PDFDocument, logo: Buffer | string | null, x: number, y: number, size = 46) => { if (logo) try { doc.image(logo, x, y, { fit: [size, size], align: "center", valign: "center" }); } catch { /* the name stands alone */ } };

export interface DocLineItem {
  label: string;
  detail?: string;
  amount: number;
}

export interface DocPayload {
  docType: "invoice" | "receipt" | "credit_note" | "quotation";
  docNumber: number;
  category: "accommodation" | "facility" | "bar" | "restaurant" | "movie" | "tenancy" | "water" | "water_bill" | "water_deposit" | "pos_bill" | "wifi" | "shop" | "guest_deposit" | "group_extra" | "group_bill" | "company_bill";
  customDocNumber?: string; // overrides the auto "INV-00001"/"RCT-00001" label (e.g. a module's own sequence number like RENT-000012)
  recipientName: string;
  recipientEmail?: string | null;
  issueDate: string; // formatted date string
  lineItems: DocLineItem[];
  totalAmount: number;
  amountPaid: number;
  balance: number;
  meterPhotoUrl?: string | null; // metered water bills: photo of the meter reading (/uploads/... or /test-uploads/...)
  meterPhotoCaption?: string;
  serviceLabel?: string;
  broughtForward?: number; // metered water bills: arrears (+) or credit (−) carried onto this bill; balance then = total due
  paymentAmount?: number; // for receipts: the specific payment this receipt covers
  paymentMethod?: string | null;
  paymentReference?: string | null;
  reviewUrl?: string | null; // one-time guest review link, drawn as a QR code
  notes?: string;
  taxBreakdown?: { preTaxBase: number; totalTax: number; lines: { name: string; ratePercent: number; amount: number }[] };
  // Credit notes only
  stamp?: Stamp | null; // hotel stamp and signature lines (invoices and credit notes)
  validUntil?: string; // quotations only
  relatedDocNumber?: string; // the invoice/receipt number this credit note is issued against
  reason?: string;
}

function fmtKES(n: number): string {
  return `KES ${Math.round(n).toLocaleString("en-KE")}`;
}

const CATEGORY_LABEL: Record<string, string> = {
  accommodation: "Accommodation",
  facility: "Conference & Movie Room",
  bar: "Bar",
  restaurant: "Restaurant",
  movie: "Movie Room (Seat Booking)",
  tenancy: "Tenancy (Shop Rent)",
  water: "Water Sales",
  water_bill: "Metered Water Bill",
  wifi: "Wi-Fi Hotspot",
  shop: "Hotel Shop",
  water_deposit: "Water Meter Deposit",
  guest_deposit: "Guest Deposit",
  pos_bill: "Bar & Restaurant",
  group_extra: "Group booking",
  group_bill: "Group booking",
  company_bill: "Company account",
};

// Company identifiers printed under the hotel contact lines on invoices, receipts and
// credit notes (Settings > Company info). Extra fields are opt-in per field.
export function companyIdLines(settings: Settings): string[] {
  if (settings.invoiceShowCompanyIds === 0) return [];
  const out: string[] = [];
  const add = (label: string, v?: string | null) => { if (v && v.trim()) out.push(`${label}: ${v.trim()}`); };
  const legal = settings.companyLegalName?.trim();
  if (legal && legal.toLowerCase() !== (settings.hotelName || "").trim().toLowerCase()) out.push(legal);
  add("KRA PIN", settings.companyKraPin);
  add("VAT No", settings.companyVatNumber);
  add("Reg No", settings.companyRegistrationNumber);
  add("Business permit", settings.companyBusinessPermitNumber);
  try {
    const extra = JSON.parse(settings.companyExtraFields || "[]") as { label?: string; value?: string; showOnInvoice?: boolean }[];
    for (const e of Array.isArray(extra) ? extra : []) if (e?.showOnInvoice && e.label?.trim()) add(e.label.trim(), e.value);
  } catch { /* ignore malformed JSON */ }
  return out;
}

type PayLine = { heading: true; text: string; label?: undefined } | { heading?: false; label: string; text: string };

// Payment instructions printed on invoices, from Settings > Company info (bank) + Settings > Online booking (M-Pesa).
export function invoicePaymentLines(settings: Settings, docLabel: string): PayLine[] {
  const out: PayLine[] = [];
  const bankNo = settings.invoiceBankAccountNumber?.trim();
  if (settings.invoiceShowBank !== 0 && bankNo) {
    out.push({ heading: true, text: "Bank transfer" });
    if (settings.invoiceBankName?.trim()) out.push({ label: "Bank", text: settings.invoiceBankName.trim() });
    out.push({ label: "Account name", text: settings.invoiceBankAccountName?.trim() || companyDisplayName(settings) });
    out.push({ label: "Account number", text: bankNo });
    if (settings.invoiceBankBranch?.trim()) out.push({ label: "Branch", text: settings.invoiceBankBranch.trim() });
    if (settings.invoiceBankSwift?.trim()) out.push({ label: "SWIFT / Bank code", text: settings.invoiceBankSwift.trim() });
    out.push({ label: "Reference", text: docLabel });
  }
  const mp = settings.mpesaNumber?.trim();
  if (settings.invoiceShowMpesa !== 0 && mp) {
    const type = settings.mpesaPaymentType || "till";
    out.push({ heading: true, text: "M-Pesa" });
    if (type === "paybill") {
      out.push({ label: "Paybill number", text: mp });
      out.push({ label: "Account number", text: settings.mpesaAccountNumber?.trim() || docLabel });
    } else if (type === "phone") {
      out.push({ label: "Send money to", text: mp });
    } else {
      out.push({ label: "Buy Goods till", text: mp });
    }
    out.push({ label: "Name", text: settings.mpesaBusinessName?.trim() || companyDisplayName(settings) });
  }
  return out;
}

export async function buildDocumentPdf(settings: Settings, payload: DocPayload): Promise<Buffer> {
  const logo = await hotelLogo();
  // Shop prices can carry cents, so its receipts show them.
  const money = (n: number) => (payload.category === "shop" && Math.abs(n - Math.round(n)) >= 0.005
    ? `KES ${n.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : fmtKES(n));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const accent = "#b5502f"; // terracotta
    const dark = "#2a2118";
    const muted = "#6b6157";

    // ---- Header: hotel identity ----
    const logoSize = 46;
    const textX = logo ? 50 + logoSize + 12 : 50;
    drawLogo(doc, logo, 50, 48, logoSize);
    drawCompanyHeaderName(doc, companyDisplayName(settings), textX, 50, 350 - textX - 10, accent);
    doc.fillColor(muted).fontSize(9).font("Helvetica");
    let y = 78;
    if (settings.hotelAddress) { doc.text(settings.hotelAddress, textX, y); y += 13; }
    if (settings.hotelPhone) { doc.text(`Tel: ${settings.hotelPhone}`, textX, y); y += 13; }
    if (settings.hotelEmail) { doc.text(settings.hotelEmail, textX, y); y += 13; }
    const ids = companyIdLines(settings);
    if (ids.length) {
      // Pair two per line when they fit, otherwise one per line (never wraps).
      const maxW = 320 - textX - 10;
      const sep = "  \u00b7  ";
      for (let i = 0; i < ids.length; ) {
        const pair = i + 1 < ids.length ? ids[i] + sep + ids[i + 1] : null;
        const line = pair && doc.widthOfString(pair) <= maxW ? pair : ids[i];
        doc.text(line, textX, y, { width: maxW, lineBreak: false, ellipsis: true });
        i += line === pair ? 2 : 1;
        y += 13;
      }
    }

    // ---- Doc title box (right) ----
    const title = payload.docType === "invoice" ? "INVOICE" : payload.docType === "receipt" ? "RECEIPT" : payload.docType === "quotation" ? "QUOTATION" : "CREDIT NOTE";
    const docPrefix = payload.docType === "invoice" ? "INV" : payload.docType === "receipt" ? "RCT" : "CN";
    doc.fillColor(payload.docType === "credit_note" ? accent : dark).fontSize(18).font("Helvetica-Bold").text(title, 320, 50, { width: 225, align: "right" });
    doc.fillColor(muted).fontSize(9).font("Helvetica");
    doc.text(`No: ${payload.customDocNumber ?? `${docPrefix}-${String(payload.docNumber).padStart(5, "0")}`}`, 320, 74, { width: 225, align: "right" });
    doc.text(`Date: ${payload.issueDate}`, 320, 88, { width: 225, align: "right" });
    doc.text(payload.docType === "quotation" ? `Valid until: ${payload.validUntil}` : `Service: ${payload.serviceLabel || CATEGORY_LABEL[payload.category] || payload.category}`, 320, 102, { width: 225, align: "right" });
    if (payload.docType === "credit_note" && payload.relatedDocNumber) {
      doc.text(`Against: ${payload.relatedDocNumber}`, 320, 116, { width: 225, align: "right" });
    }

    y = Math.max(y, payload.docType === "credit_note" && payload.relatedDocNumber ? 130 : 116) + 20;

    // ---- Divider ----
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#d9d0c4").lineWidth(1).stroke();
    y += 18;

    // ---- Billed to ----
    doc.fillColor(dark).fontSize(10).font("Helvetica-Bold").text(payload.docType === "quotation" ? "Prepared for" : "Billed to", 50, y);
    y += 14;
    doc.fillColor(dark).fontSize(11).font("Helvetica").text(payload.recipientName || "Guest", 50, y);
    y += 14;
    if (payload.recipientEmail) {
      doc.fillColor(muted).fontSize(9).text(payload.recipientEmail, 50, y);
      y += 14;
    }

    y += 14;

    // ---- Line items table ----
    // Long invoices continue on a new page (table header repeated) instead of
    // spilling past the bottom margin, which made PDFKit emit a page per line.
    const PAGE_BOTTOM = 740;
    const drawItemsHeader = () => {
      doc.fillColor("#ffffff").rect(50, y, 495, 20).fill(accent);
      doc.fillColor("#ffffff").fontSize(9).font("Helvetica-Bold");
      doc.text("Description", 58, y + 6, { lineBreak: false });
      doc.text("Amount (KES)", 400, y + 6, { width: 137, align: "right", lineBreak: false });
      y += 20;
      doc.font("Helvetica").fontSize(10);
    };
    const pageLabel = `${title} ${payload.customDocNumber ?? `${docPrefix}-${String(payload.docNumber).padStart(5, "0")}`}, KES ${payload.totalAmount.toLocaleString("en-KE")}`;
    const ensureSpace = (h: number, repeatHeader = false) => {
      if (y + h <= PAGE_BOTTOM) return;
      if (payload.stamp) y = nextPage(doc, pageLabel);
      else { doc.addPage(); y = 50; }
      if (repeatHeader) drawItemsHeader();
    };
    drawItemsHeader();

    for (const item of payload.lineItems) {
      // Long details wrap; the row grows to fit them.
      const detailH = item.detail ? (doc.fontSize(8), doc.heightOfString(item.detail, { width: 330 })) : 0;
      doc.fontSize(10);
      const labelH = Math.max(12, doc.heightOfString(item.label, { width: 330 }));
      const rowH = item.detail ? Math.max(30, 6 + labelH + detailH + 4) : Math.max(20, labelH + 8);
      ensureSpace(rowH, true);
      doc.fillColor(dark).text(item.label, 58, y + 5, { width: 330 });
      if (item.detail) {
        doc.fillColor(muted).fontSize(8).text(item.detail, 58, y + 6 + labelH, { width: 330 });
        doc.fontSize(10);
      }
      doc.fillColor(dark).text(money(item.amount), 400, y + 5, { width: 137, align: "right" });
      doc.moveTo(50, y + rowH).lineTo(545, y + rowH).strokeColor("#eee5d8").lineWidth(0.5).stroke();
      y += rowH;
    }

    y += 12;

    // ---- Tax breakdown (prices are tax-inclusive; shown for transparency) ----
    if (payload.taxBreakdown && payload.taxBreakdown.lines.length > 0) {
      const tb = payload.taxBreakdown;
      ensureSpace(40 + tb.lines.length * 12);
      doc.font("Helvetica").fontSize(8).fillColor(muted).text("Tax breakdown (included in total)", 50, y);
      y += 12;
      doc.font("Helvetica").fontSize(8).fillColor(muted).text(`Pre-tax amount`, 58, y, { width: 250 });
      doc.text(money(tb.preTaxBase), 400, y, { width: 137, align: "right" });
      y += 12;
      for (const line of tb.lines) {
        doc.text(`${line.name} (${line.ratePercent}%)`, 58, y, { width: 250 });
        doc.text(money(line.amount), 400, y, { width: 137, align: "right" });
        y += 12;
      }
      doc.font("Helvetica-Bold").text(`Total tax included`, 58, y, { width: 250 });
      doc.text(money(tb.totalTax), 400, y, { width: 137, align: "right" });
      y += 16;
    }

    // ---- Totals ----
    const totalsX = 350;
    ensureSpace(110);
    if (payload.docType === "credit_note") {
      doc.font("Helvetica").fontSize(10).fillColor(muted);
      doc.text("Credit amount", totalsX, y, { width: 90 });
      doc.fillColor(accent).font("Helvetica-Bold").text(money(payload.totalAmount), totalsX + 90, y, { width: 105, align: "right" });
      y += 16;
      if (payload.reason) {
        doc.font("Helvetica").fontSize(9).fillColor(muted).text(`Reason: ${payload.reason}`, 50, y, { width: 495 });
        y += 16;
      }
      doc.moveTo(totalsX, y).lineTo(545, y).strokeColor("#d9d0c4").lineWidth(1).stroke();
      y += 8;
      doc.font("Helvetica-Bold").fontSize(9).fillColor(payload.balance > 0 ? "#a3402a" : "#2f7a4f");
      doc.text("New balance", totalsX, y, { width: 90 });
      doc.fontSize(11).text(money(Math.max(0, payload.balance)), totalsX + 90, y - 1, { width: 105, align: "right" });
      y += 30;
    } else if (payload.docType === "quotation") {
      doc.font("Helvetica-Bold").fontSize(12).fillColor(dark).text("Total", totalsX, y, { width: 90 });
      doc.text(money(payload.totalAmount), totalsX + 90, y, { width: 105, align: "right" });
      y += 30;
    } else {
      doc.font("Helvetica").fontSize(10).fillColor(muted);
      doc.text("Total", totalsX, y, { width: 90 });
      doc.fillColor(dark).font("Helvetica-Bold").text(money(payload.totalAmount), totalsX + 90, y, { width: 105, align: "right" });
      y += 16;

      doc.font("Helvetica").fillColor(muted).text("Amount paid", totalsX, y, { width: 90 });
      doc.fillColor(dark).font("Helvetica-Bold").text(money(payload.amountPaid), totalsX + 90, y, { width: 105, align: "right" });
      y += 16;

      if (payload.broughtForward !== undefined && Math.abs(payload.broughtForward) > 0.5) {
        const bf = payload.broughtForward;
        doc.font("Helvetica").fillColor(muted).text(bf > 0 ? "Arrears b/f" : "Credit b/f", totalsX, y, { width: 90 });
        doc.fillColor(dark).font("Helvetica-Bold").text(bf > 0 ? money(bf) : `- ${money(-bf)}`, totalsX + 90, y, { width: 105, align: "right" });
        y += 16;
      }

      if (payload.docType === "receipt" && payload.paymentAmount) {
        doc.font("Helvetica").fillColor(muted).text("This payment", totalsX, y, { width: 90 });
        doc.fillColor(accent).font("Helvetica-Bold").text(money(payload.paymentAmount), totalsX + 90, y, { width: 105, align: "right" });
        y += 16;
      }
      if (payload.paymentMethod) {
        doc.font("Helvetica").fillColor(muted).fontSize(9).text(`Method: ${payload.paymentMethod}`, totalsX, y, { width: 195, align: "right" });
        y += 14;
      }
      if (payload.paymentReference) {
        doc.font("Helvetica").fillColor(muted).fontSize(9).text(`Reference: ${payload.paymentReference}`, totalsX, y, { width: 195, align: "right" });
        y += 14;
      }

      doc.moveTo(totalsX, y).lineTo(545, y).strokeColor("#d9d0c4").lineWidth(1).stroke();
      y += 8;
      doc.font("Helvetica-Bold").fontSize(11).fillColor(payload.balance > 0 ? "#a3402a" : "#2f7a4f");
      doc.text(payload.broughtForward !== undefined ? "Total due" : payload.balance > 0 ? "Balance due" : "Balance", totalsX, y, { width: 90 });
      doc.text(money(Math.max(0, payload.balance)), totalsX + 90, y, { width: 105, align: "right" });
      y += 30;
    }

    if (payload.notes) {
      doc.font("Helvetica").fontSize(9);
      ensureSpace(doc.heightOfString(payload.notes, { width: 495 }) + 12);
      doc.fillColor(muted).text(payload.notes, 50, y, { width: 495 });
      y += doc.heightOfString(payload.notes, { width: 495 }) + 12;
    }

    // ---- One-time review code (paid bar and restaurant bills) ----
    if (payload.reviewUrl) {
      const q = qrcode(0, "M"); q.addData(payload.reviewUrl); q.make();
      ensureSpace(92);
      const n = q.getModuleCount(), cell = 80 / n;
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) doc.rect(50 + c * cell, y + r * cell, cell + 0.05, cell + 0.05);
      doc.fill("#000000");
      doc.font("Helvetica-Bold").fontSize(10).fillColor(dark).text("How was your visit?", 146, y + 22, { width: 380 });
      doc.font("Helvetica").fontSize(9).fillColor(muted).text("Scan with your phone camera to leave a review. The code works once.", 146, y + 38, { width: 380 });
      y += 92;
    }

    // ---- Meter photo (metered water bills) ----
    if (payload.meterPhotoUrl) {
      const m = payload.meterPhotoUrl.match(new RegExp("^/(uploads|test-uploads)/([a-z0-9_-]+)/([A-Za-z0-9._-]+[.](?:jpg|jpeg|png))$", "i"));
      const file = m ? path.join(m[1].toLowerCase() === "uploads" ? UPLOADS_ROOT : TEST_UPLOADS_ROOT, m[2], m[3]) : null;
      if (file && fs.existsSync(file)) {
        try {
          ensureSpace(132);
          doc.image(file, 50, y, { fit: [160, 110] });
          doc.font("Helvetica-Bold").fontSize(9).fillColor(dark).text("Meter photo", 222, y + 4, { width: 320 });
          doc.font("Helvetica").fontSize(8.5).fillColor(muted).text(payload.meterPhotoCaption || "", 222, y + 18, { width: 320 });
          y += 122;
        } catch (e) { console.warn("[pdf] meter photo skipped:", (e as any)?.message); }
      }
    }

    let signed = !payload.stamp;
    // ---- How to pay (invoices only; configured in Settings > Invoice payments) ----
    if (payload.docType === "invoice") {
      const docLabel = payload.customDocNumber ?? `${docPrefix}-${String(payload.docNumber).padStart(5, "0")}`;
      const lines = invoicePaymentLines(settings, docLabel);
      if (lines.length) {
        let boxW = 495, labelW = 110;
        const pad = 10, lh = 13;
        const noteHeight = () => settings.invoicePaymentNote ? doc.font("Helvetica").fontSize(8.5).heightOfString(settings.invoicePaymentNote, { width: boxW - pad * 2 }) + 6 : 0;
        const linesH = pad * 2 + 14 + lines.reduce((h, l) => h + (l.heading ? lh + 2 : lh), 0);
        let boxH = linesH + noteHeight();
        // No room for the signature under the box: it goes beside it, so the bill stays on one page.
        const beside = !!payload.stamp && y + Math.max(boxH + 14, 134) <= PAGE_BOTTOM && y + boxH + 12 + SIGN_H > 752 && lines.every((l) => doc.font("Helvetica-Bold").fontSize(9).widthOfString(l.text) <= 170);
        if (beside) { boxW = 285; labelW = 90; boxH = Math.max(linesH + noteHeight(), 134); }
        ensureSpace(boxH);
        if (beside) { drawSignBeside(doc, y, payload.stamp!, payload.issueDate); signed = true; }
        doc.roundedRect(50, y, boxW, boxH, 4).fillAndStroke("#faf6f0", "#d9d0c4");
        let by = y + pad;
        doc.fillColor(accent).font("Helvetica-Bold").fontSize(10).text("How to pay", 50 + pad, by);
        by += 14;
        for (const l of lines) {
          if (l.heading) {
            by += 2;
            doc.fillColor(dark).font("Helvetica-Bold").fontSize(9).text(l.text, 50 + pad, by, { width: boxW - pad * 2 });
          } else {
            doc.fillColor(muted).font("Helvetica").fontSize(9).text(l.label, 50 + pad, by, { width: labelW });
            doc.fillColor(dark).font("Helvetica-Bold").fontSize(9).text(l.text, 50 + pad + labelW, by, { width: boxW - pad * 2 - labelW });
          }
          by += lh;
        }
        if (settings.invoicePaymentNote) {
          by += 4;
          doc.fillColor(muted).font("Helvetica").fontSize(8.5).text(settings.invoicePaymentNote, 50 + pad, by, { width: boxW - pad * 2 });
        }
        y += boxH + 12;
      }
    }

    // ---- Signature and stamp ----
    if (payload.stamp && !signed) {
      if (y + SIGN_H > 752) y = nextPage(doc, pageLabel);
      y = Math.max(y, 640);
      drawSignBlock(doc, y, [{ label: "Authorised signature" }, { label: "Name and date" }], payload.stamp, payload.issueDate);
    }

    // ---- Footer ----
    doc.font("Helvetica").fontSize(8).fillColor(muted)
      .text(`Thank you for choosing ${companyDisplayName(settings)}.`, 50, 760, { width: 495, align: "center", lineBreak: false });

    doc.end();
  });
}

export interface PayslipPdfPayload {
  runNumber: string;
  periodLabel: string; // e.g. "September 2026"
  staffName: string;
  staffRole: string;
  staffDepartment: string;
  employmentType: string; // "permanent" | "temporary"
  daysOrHours: number;
  nationalId?: string | null;
  bankName?: string | null;
  bankAccountNumber?: string | null;
  grossPay: number;
  payeAmount: number;
  nssfEmployeeAmount: number;
  shifAmount: number;
  housingLevyEmployeeAmount: number;
  advanceRecovered?: number;
  totalDeductions: number;
  netPay: number;
  nssfEmployerAmount: number;
  housingLevyEmployerAmount: number;
}

// Payslips are deliberately NOT built on DocPayload/issueDocument — payroll data is
// sensitive and bypasses the generic documents/public-token system entirely. This PDF is
// generated on demand and emailed as a direct attachment (see server/payroll-pdf-email.ts).
export async function buildPayslipPdf(settings: Settings, p: PayslipPdfPayload): Promise<Buffer> {
  const logo = await hotelLogo();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const accent = "#b5502f";
    const dark = "#2a2118";
    const muted = "#6b6157";

    const logoSize = 46;
    const textX = logo ? 50 + logoSize + 12 : 50;
    drawLogo(doc, logo, 50, 48, logoSize);
    drawCompanyHeaderName(doc, companyDisplayName(settings), textX, 50, 320 - textX - 10, accent);
    doc.fillColor(muted).fontSize(9).font("Helvetica");
    let y = 78;
    if (settings.hotelAddress) { doc.text(settings.hotelAddress, textX, y); y += 13; }
    if (settings.hotelPhone) { doc.text(`Tel: ${settings.hotelPhone}`, textX, y); y += 13; }

    doc.fillColor(dark).fontSize(18).font("Helvetica-Bold").text("PAYSLIP", 320, 50, { width: 225, align: "right" });
    doc.fillColor(muted).fontSize(9).font("Helvetica");
    doc.text(`Run: ${p.runNumber}`, 320, 74, { width: 225, align: "right" });
    doc.text(`Period: ${p.periodLabel}`, 320, 88, { width: 225, align: "right" });

    y = Math.max(y, 116) + 20;
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#d9d0c4").lineWidth(1).stroke();
    y += 18;

    // ---- Employee details ----
    doc.fillColor(dark).fontSize(10).font("Helvetica-Bold").text("Employee", 50, y);
    y += 14;
    doc.fillColor(dark).fontSize(12).font("Helvetica-Bold").text(p.staffName, 50, y);
    y += 16;
    doc.fillColor(muted).fontSize(9).font("Helvetica");
    doc.text(`${p.staffRole}${p.staffDepartment ? ` \u2014 ${p.staffDepartment}` : ""}`, 50, y);
    y += 13;
    doc.text(`Employment type: ${p.employmentType === "temporary" ? "Temporary" : "Permanent"}`, 50, y);
    y += 13;
    if (p.employmentType === "temporary") {
      doc.text(`Days/hours worked: ${p.daysOrHours}`, 50, y);
      y += 13;
    }
    if (p.nationalId) { doc.text(`National ID: ${p.nationalId}`, 50, y); y += 13; }
    if (p.bankName || p.bankAccountNumber) {
      doc.text(`Bank: ${p.bankName ?? "\u2014"}  Acc: ${p.bankAccountNumber ?? "\u2014"}`, 50, y);
      y += 13;
    }

    y += 12;

    // ---- Earnings & deductions table ----
    const tableTop = y;
    doc.fillColor("#ffffff").rect(50, tableTop, 495, 20).fill(accent);
    doc.fillColor("#ffffff").fontSize(9).font("Helvetica-Bold");
    doc.text("Description", 58, tableTop + 6);
    doc.text("Amount (KES)", 400, tableTop + 6, { width: 137, align: "right" });
    y = tableTop + 20;

    const row = (label: string, amount: number, bold = false) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).fillColor(dark).text(label, 58, y + 5, { width: 330 });
      doc.text(fmtKES(amount), 400, y + 5, { width: 137, align: "right" });
      doc.moveTo(50, y + 20).lineTo(545, y + 20).strokeColor("#eee5d8").lineWidth(0.5).stroke();
      y += 20;
    };

    doc.font("Helvetica-Bold").fontSize(9).fillColor(muted).text("Earnings", 58, y + 4);
    y += 18;
    row("Gross pay", p.grossPay, true);

    y += 8;
    doc.font("Helvetica-Bold").fontSize(9).fillColor(muted).text("Deductions", 58, y + 4);
    y += 18;
    row("PAYE", p.payeAmount);
    row("NSSF (employee)", p.nssfEmployeeAmount);
    row("SHIF", p.shifAmount);
    row("Affordable Housing Levy (employee)", p.housingLevyEmployeeAmount);
    if (p.advanceRecovered) row("Salary advance recovered", p.advanceRecovered);
    row("Total deductions", p.totalDeductions, true);

    y += 16;
    doc.moveTo(350, y).lineTo(545, y).strokeColor("#d9d0c4").lineWidth(1).stroke();
    y += 8;
    doc.font("Helvetica-Bold").fontSize(12).fillColor("#2f7a4f");
    doc.text("NET PAY", 350, y, { width: 90 });
    doc.text(fmtKES(p.netPay), 440, y, { width: 97, align: "right" });
    y += 30;

    // ---- Employer contributions (informational, not deducted from employee) ----
    doc.font("Helvetica-Bold").fontSize(9).fillColor(muted).text("Employer contributions (for your information \u2014 not deducted from net pay)", 50, y, { width: 495 });
    y += 14;
    doc.font("Helvetica").fontSize(9).fillColor(muted);
    doc.text(`NSSF (employer): ${fmtKES(p.nssfEmployerAmount)}`, 50, y, { width: 240 });
    doc.text(`AHL (employer): ${fmtKES(p.housingLevyEmployerAmount)}`, 300, y, { width: 245 });
    y += 30;

    doc.font("Helvetica").fontSize(8).fillColor(muted)
      .text(`This payslip is confidential and intended solely for ${p.staffName}. Issued by ${companyDisplayName(settings)}.`, 50, 760, { width: 495, align: "center" });

    doc.end();
  });
}

const MAINT_PRIORITY_LABEL: Record<string, string> = {
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
};

const MAINT_STATUS_LABEL: Record<string, string> = {
  open: "Open",
  in_progress: "In Progress",
  resolved: "Resolved",
  closed: "Closed",
};

// Lightweight, non-billing report for a maintenance issue (deliberately kept separate from
// buildDocumentPdf/DocPayload, which is billing-specific — an issue has no amount/tax concept).
export async function buildMaintenanceReportPdf(settings: Settings, issue: MaintenanceIssue): Promise<Buffer> {
  const stamp = await stampFor("maintenance_report"), logo = await hotelLogo();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const accent = "#b5502f";
    const dark = "#2a2118";
    const muted = "#6b6157";

    const logoSize = 46;
    const textX = logo ? 50 + logoSize + 12 : 50;
    drawLogo(doc, logo, 50, 48, logoSize);
    drawCompanyHeaderName(doc, companyDisplayName(settings), textX, 50, 320 - textX - 10, accent);
    doc.fillColor(muted).fontSize(9).font("Helvetica");
    let y = 78;
    if (settings.hotelAddress) { doc.text(settings.hotelAddress, textX, y); y += 13; }
    if (settings.hotelPhone) { doc.text(`Tel: ${settings.hotelPhone}`, textX, y); y += 13; }
    if (settings.hotelEmail) { doc.text(settings.hotelEmail, textX, y); y += 13; }

    doc.fillColor(dark).fontSize(18).font("Helvetica-Bold").text("MAINTENANCE REPORT", 320, 50, { width: 225, align: "right" });
    doc.fillColor(muted).fontSize(9).font("Helvetica");
    doc.text(`Ref: MNT-${String(issue.id).padStart(5, "0")}`, 320, 74, { width: 225, align: "right" });
    doc.text(`Reported: ${new Date(issue.createdAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}`, 320, 88, { width: 225, align: "right" });
    doc.text(`Category: ${issue.category}`, 320, 102, { width: 225, align: "right" });

    y = Math.max(y, 116) + 20;
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#d9d0c4").lineWidth(1).stroke();
    y += 18;

    doc.fillColor(dark).fontSize(14).font("Helvetica-Bold").text(issue.title, 50, y, { width: 495 });
    y += 24;

    const row = (label: string, value: string | null | undefined) => {
      if (!value) return;
      doc.fillColor(muted).fontSize(9).font("Helvetica-Bold").text(label, 50, y, { width: 110 });
      doc.fillColor(dark).fontSize(10).font("Helvetica").text(value, 165, y, { width: 380 });
      y += 18;
    };

    row("Location", issue.location);
    row("Priority", MAINT_PRIORITY_LABEL[issue.priority] ?? issue.priority);
    row("Status", MAINT_STATUS_LABEL[issue.status] ?? issue.status);
    row("Reported by", issue.reportedBy);
    row("Contact phone", issue.reportedPhone);
    row("Assigned to", issue.assignedTo);
    if (issue.resolvedAt) row("Resolved", new Date(issue.resolvedAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }));
    if (issue.closedAt) row("Closed", new Date(issue.closedAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" }));
    row("Closed by", issue.closedBy);

    y += 8;
    doc.moveTo(50, y).lineTo(545, y).strokeColor("#d9d0c4").lineWidth(1).stroke();
    y += 16;

    if (issue.description) {
      doc.fillColor(dark).fontSize(10).font("Helvetica-Bold").text("Description", 50, y);
      y += 14;
      doc.fillColor(dark).fontSize(10).font("Helvetica").text(issue.description, 50, y, { width: 495 });
      y = doc.y + 16; // it may have run on to another page
    }

    const more = () => nextPage(doc, `Maintenance report MNT-${String(issue.id).padStart(5, "0")}`);
    if (issue.notes) {
      if (y > 700) y = more();
      doc.fillColor(dark).fontSize(10).font("Helvetica-Bold").text("Notes", 50, y);
      y += 14;
      doc.fillColor(dark).fontSize(10).font("Helvetica").text(issue.notes, 50, y, { width: 495 });
      y = doc.y + 16;
    }
    drawReportEnd(doc, y, stamp, more, undefined, 750);

    doc.font("Helvetica").fontSize(8).fillColor(muted)
      .text(`${companyDisplayName(settings)} — Maintenance & Facilities`, 50, 760, { width: 495, align: "center" });

    doc.end();
  });
}
