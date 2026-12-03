import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { getFontBytes } from "./fitting";

export interface InvoicePdfInput {
  invoiceNumber: string;
  orderNumber: string;
  createdAt: string;
  paidAt?: string | null;
  paymentStatus: string;
  customerName: string;
  customerEmail: string;
  companyName?: string;
  productName: string;
  divisionSlug: string;
  configSummary: string;
  quantity: number;
  unitPriceExVat: number;
  discountPct: number;
  subtotalExVat: number;
  vatRate: number;
  vatAmount: number;
  totalIncVat: number;
  currencySymbol: string;
  currencyCode: string;
}

/**
 * Generates a crisp, downloadable customer VAT Invoice / Receipt PDF (§10).
 */
export async function generateInvoicePdf(input: InvoicePdfInput): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const page = pdfDoc.addPage([595.28, 841.89]); // A4 portrait
  const displayFont = await pdfDoc.embedFont(getFontBytes("display"));
  const monoBold = await pdfDoc.embedFont(getFontBytes("monoBold"));
  const monoRegular = await pdfDoc.embedFont(getFontBytes("monoRegular"));

  const ink = rgb(0.09, 0.11, 0.13);
  const muted = rgb(0.39, 0.42, 0.47);
  const forest = rgb(0.1, 0.19, 0.16);
  const accent = rgb(0.85, 0.33, 0.18);
  const border = rgb(0.86, 0.84, 0.79);
  const paper = rgb(0.96, 0.95, 0.93);

  // Header band
  page.drawRectangle({ x: 0, y: 740, width: 595.28, height: 101.89, color: forest });
  page.drawText("FORGEPRESS PRINTWORKS", {
    x: 48,
    y: 800,
    size: 18,
    font: displayFont,
    color: rgb(0.99, 0.99, 0.97),
  });
  page.drawText("MULTI-DIVISION WEB-TO-PRINT PLATFORM · TAX INVOICE", {
    x: 48,
    y: 778,
    size: 8.5,
    font: monoRegular,
    color: rgb(0.8, 0.86, 0.83),
  });

  page.drawText(input.paymentStatus === "paid" ? "PAID RECEIPT" : "TAX INVOICE", {
    x: 425,
    y: 800,
    size: 13,
    font: displayFont,
    color: accent,
  });
  page.drawText(input.invoiceNumber, {
    x: 425,
    y: 780,
    size: 10,
    font: monoBold,
    color: rgb(0.99, 0.99, 0.97),
  });

  // Bill To & Order Info
  page.drawText("BILLED TO", { x: 48, y: 704, size: 8, font: monoBold, color: muted });
  page.drawText(input.companyName || input.customerName || "Valued Customer", {
    x: 48,
    y: 686,
    size: 12,
    font: displayFont,
    color: ink,
  });
  if (input.companyName && input.customerName) {
    page.drawText(input.customerName, { x: 48, y: 670, size: 9.5, font: monoRegular, color: muted });
  }
  page.drawText(input.customerEmail, { x: 48, y: 654, size: 9.5, font: monoRegular, color: muted });

  page.drawText("ORDER DETAILS", { x: 350, y: 704, size: 8, font: monoBold, color: muted });
  page.drawText(`Order Ref:   ${input.orderNumber}`, { x: 350, y: 686, size: 9.5, font: monoRegular, color: ink });
  page.drawText(`Issue Date:  ${input.createdAt.slice(0, 10)}`, { x: 350, y: 670, size: 9.5, font: monoRegular, color: ink });
  page.drawText(`Status:      ${input.paymentStatus.toUpperCase()}`, { x: 350, y: 654, size: 9.5, font: monoBold, color: forest });
  page.drawText(`Currency:    ${input.currencyCode}`, { x: 350, y: 638, size: 9.5, font: monoRegular, color: muted });

  // Line items table header
  page.drawRectangle({ x: 48, y: 586, width: 499, height: 28, color: paper });
  page.drawText("ITEM & SPECIFICATIONS", { x: 58, y: 596, size: 8.5, font: monoBold, color: ink });
  page.drawText("QTY", { x: 345, y: 596, size: 8.5, font: monoBold, color: ink });
  page.drawText("UNIT (EX VAT)", { x: 392, y: 596, size: 8.5, font: monoBold, color: ink });
  page.drawText("LINE TOTAL", { x: 480, y: 596, size: 8.5, font: monoBold, color: ink });

  // Item row
  page.drawText(input.productName, { x: 58, y: 560, size: 11, font: displayFont, color: ink });
  page.drawText(`Division: ${input.divisionSlug}`, { x: 58, y: 544, size: 8.5, font: monoRegular, color: muted });
  page.drawText(input.configSummary.slice(0, 56), { x: 58, y: 530, size: 8.5, font: monoRegular, color: muted });

  const sym = input.currencySymbol;
  page.drawText(String(input.quantity), { x: 345, y: 558, size: 10, font: monoBold, color: ink });
  page.drawText(`${sym}${input.unitPriceExVat.toFixed(2)}`, { x: 392, y: 558, size: 10, font: monoRegular, color: ink });
  page.drawText(`${sym}${input.subtotalExVat.toFixed(2)}`, { x: 480, y: 558, size: 10, font: monoBold, color: ink });

  if (input.discountPct > 0) {
    page.drawText(`Automatic Volume Discount Applied: -${input.discountPct}%`, {
      x: 58,
      y: 512,
      size: 8.5,
      font: monoBold,
      color: accent,
    });
  }

  page.drawLine({ start: { x: 48, y: 494 }, end: { x: 547, y: 494 }, thickness: 1, color: border });

  // Totals box
  const summaryX = 340;
  page.drawText("Subtotal (ex VAT)", { x: summaryX, y: 466, size: 9.5, font: monoRegular, color: muted });
  page.drawText(`${sym}${input.subtotalExVat.toFixed(2)}`, { x: 478, y: 466, size: 10, font: monoBold, color: ink });

  page.drawText(`VAT (${Math.round(input.vatRate * 100)}%)`, { x: summaryX, y: 446, size: 9.5, font: monoRegular, color: muted });
  page.drawText(`${sym}${input.vatAmount.toFixed(2)}`, { x: 478, y: 446, size: 10, font: monoBold, color: ink });

  page.drawRectangle({ x: summaryX - 10, y: 406, width: 217, height: 30, color: forest });
  page.drawText("TOTAL (INC VAT)", { x: summaryX, y: 417, size: 10, font: displayFont, color: rgb(1, 1, 1) });
  page.drawText(`${sym}${input.totalIncVat.toFixed(2)}`, { x: 474, y: 417, size: 11, font: monoBold, color: rgb(1, 1, 1) });

  // Footer
  page.drawLine({ start: { x: 48, y: 92 }, end: { x: 547, y: 92 }, thickness: 0.75, color: border });
  page.drawText("ForgePress Printworks Ltd · Accounting-Ready (Xero ACCREC Compatible)", {
    x: 48,
    y: 74,
    size: 8,
    font: monoRegular,
    color: muted,
  });
  page.drawText("Thank you for printing with ForgePress. Reorder anytime in one click from your dashboard.", {
    x: 48,
    y: 58,
    size: 8,
    font: monoRegular,
    color: muted,
  });

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

