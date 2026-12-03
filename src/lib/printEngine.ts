import { PDFDocument, rgb, degrees, PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import sharp from "sharp";
import JSZip from "jszip";
import { DesignDocument, DesignElement, OrderConfiguration } from "../types/domain";
import {
  buildTextSvgPath,
  fitTextToPlaceholder,
  FontKey,
  getFontBytes,
  getOpenTypeFont,
  mmToPt,
} from "./fitting";

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = (hex || "#141619").replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) / 255;
    const g = parseInt(clean[1] + clean[1], 16) / 255;
    const b = parseInt(clean[2] + clean[2], 16) / 255;
    return [r, g, b];
  }
  const full = clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return [isNaN(r) ? 0.1 : r, isNaN(g) ? 0.1 : g, isNaN(b) ? 0.1 : b];
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(Math.max(val, min), max);
}

/**
 * Resolves a design document for a specific CSV row by substituting
 * csvColumn bindings or {{ColumnName}} template tokens.
 */
export function applyCsvRowToDesign(
  design: DesignDocument,
  row: Record<string, string>
): DesignDocument {
  const normalizedRow: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    normalizedRow[k.trim().toLowerCase()] = String(v ?? "").trim();
  }

  const elements: DesignElement[] = (design.elements || []).map((el) => {
    if (el.type !== "text") return { ...el };
    let text = el.text || "";

    if (el.csvColumn) {
      const boundVal = normalizedRow[el.csvColumn.trim().toLowerCase()];
      if (boundVal !== undefined && boundVal !== "") {
        text = boundVal;
      }
    }

    // Also support inline {{ColumnName}} syntax inside any text block
    text = text.replace(/\{\{([^}]+)\}\}/g, (_match, colName: string) => {
      const found = normalizedRow[colName.trim().toLowerCase()];
      return found !== undefined ? found : _match;
    });

    return { ...el, text };
  });

  return {
    ...design,
    elements,
  };
}

/**
 * Predictable PRD naming convention (§07):
 * OrderID_ProductType_Date_Output
 */
export function buildOutputFolderName(
  orderNumber: string,
  productSlug: string,
  dateIso?: string
): string {
  const safeOrder = orderNumber.replace(/[^A-Za-z0-9-]/g, "");
  const safeProduct = productSlug.replace(/[^A-Za-z0-9-]/g, "_");
  const datePart = (dateIso || new Date().toISOString()).slice(0, 10);
  return `${safeOrder}_${safeProduct}_${datePart}_Output`;
}

function drawCropMarks(
  page: PDFPage,
  trimX: number,
  trimY: number,
  trimW: number,
  trimH: number,
  bleedPt: number
) {
  const markLen = Math.max(8, Math.min(14, bleedPt + 4));
  const gap = 2;
  const color = rgb(0.15, 0.15, 0.15);
  const thickness = 0.5;

  const corners = [
    { x: trimX, y: trimY, dx: -1, dy: -1 },
    { x: trimX + trimW, y: trimY, dx: 1, dy: -1 },
    { x: trimX, y: trimY + trimH, dx: -1, dy: 1 },
    { x: trimX + trimW, y: trimY + trimH, dx: 1, dy: 1 },
  ];

  for (const c of corners) {
    // Horizontal mark
    page.drawLine({
      start: { x: c.x + c.dx * gap, y: c.y },
      end: { x: c.x + c.dx * (gap + markLen), y: c.y },
      thickness,
      color,
    });
    // Vertical mark
    page.drawLine({
      start: { x: c.x, y: c.y + c.dy * gap },
      end: { x: c.x, y: c.y + c.dy * (gap + markLen) },
      thickness,
      color,
    });
  }
}

export interface RenderProductionInput {
  orderNumber: string;
  productName: string;
  productSlug: string;
  proofVersion: number;
  config: OrderConfiguration;
  designMode: "designer" | "upload";
  design?: DesignDocument | null;
  uploadedFileBuffer?: Buffer | null;
  uploadedFileMime?: string | null;
  uploadedFileName?: string | null;
  csvRowIndex?: number;
  csvRowLabel?: string;
}

/**
 * Generates a print-ready high-resolution vector PDF with physical mm dimensions,
 * full bleed, official PDF TrimBox/BleedBox, crop marks, production slug, and
 * per-placeholder fitted typography (§07).
 */
export async function generatePrintReadyPdf(input: RenderProductionInput): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);

  const widthMm = Number(input.config.widthMm || 100);
  const heightMm = Number(input.config.heightMm || 100);
  const bleedMm = Number(input.config.bleedMm ?? 3);
  const safeMm = Number(input.config.safeMarginMm ?? 5);
  const dpi = Number(input.config.dpi ?? 300);

  // Add extra slug margin around the bleed area so crop marks & production slug sit cleanly outside
  const slugMm = 10;
  const pageWidthPt = mmToPt(widthMm + (bleedMm + slugMm) * 2);
  const pageHeightPt = mmToPt(heightMm + (bleedMm + slugMm) * 2);

  const bleedX = mmToPt(slugMm);
  const bleedY = mmToPt(slugMm);
  const bleedW = mmToPt(widthMm + bleedMm * 2);
  const bleedH = mmToPt(heightMm + bleedMm * 2);

  const trimX = mmToPt(slugMm + bleedMm);
  const trimY = mmToPt(slugMm + bleedMm);
  const trimW = mmToPt(widthMm);
  const trimH = mmToPt(heightMm);

  const safeX = trimX + mmToPt(safeMm);
  const safeY = trimY + mmToPt(safeMm);
  const safeW = Math.max(20, trimW - mmToPt(safeMm * 2));
  const safeH = Math.max(20, trimH - mmToPt(safeMm * 2));

  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
  page.setBleedBox(bleedX, bleedY, bleedW, bleedH);
  page.setTrimBox(trimX, trimY, trimW, trimH);

  // Embed our bundled TTF fonts
  const embeddedFonts = {
    display: await pdfDoc.embedFont(getFontBytes("display")),
    monoBold: await pdfDoc.embedFont(getFontBytes("monoBold")),
    monoRegular: await pdfDoc.embedFont(getFontBytes("monoRegular")),
  };

  // White paper sheet behind slug area
  page.drawRectangle({
    x: 0,
    y: 0,
    width: pageWidthPt,
    height: pageHeightPt,
    color: rgb(1, 1, 1),
  });

  if (input.designMode === "designer" && input.design) {
    const [bgR, bgG, bgB] = hexToRgbTuple(input.design.backgroundColor || "#FFFFFF");
    const [acR, acG, acB] = hexToRgbTuple(input.design.accentColor || "#1A302A");

    // Full-bleed background fill
    page.drawRectangle({
      x: bleedX,
      y: bleedY,
      width: bleedW,
      height: bleedH,
      color: rgb(bgR, bgG, bgB),
    });

    // Subtle accent border inside trim edge
    page.drawRectangle({
      x: trimX + mmToPt(1.5),
      y: trimY + mmToPt(1.5),
      width: Math.max(10, trimW - mmToPt(3)),
      height: Math.max(10, trimH - mmToPt(3)),
      borderColor: rgb(acR, acG, acB),
      borderWidth: 1.2,
      opacity: 0.45,
    });

    // Render every constrained element inside safe print zone
    for (const el of input.design.elements || []) {
      // Strictly clamp percentages inside [0, 100] of the safe print zone
      const xPct = clamp(Number(el.xPct ?? 5), 0, 95);
      const yPct = clamp(Number(el.yPct ?? 5), 0, 95);
      const wPct = clamp(Number(el.wPct ?? 80), 5, 100 - xPct);
      const hPct = clamp(Number(el.hPct ?? 15), 5, 100 - yPct);

      const boxX = safeX + (xPct / 100) * safeW;
      const boxW = (wPct / 100) * safeW;
      const boxH = (hPct / 100) * safeH;
      // PDF y-axis is bottom-up, canvas yPct is top-down
      const boxTopY = safeY + safeH - (yPct / 100) * safeH;
      const boxBottomY = boxTopY - boxH;

      if (el.type === "text" && el.text) {
        const fitted = fitTextToPlaceholder({
          text: el.text,
          boxWidthPt: boxW,
          boxHeightPt: boxH,
          fontFamily: el.fontFamily,
          bold: el.bold,
          uppercase: el.uppercase,
          fontSizePt: el.fontSizePt || 16,
          minFontSizePt: el.minFontSizePt,
          maxFontSizePt: el.maxFontSizePt,
          trackingEm: el.trackingEm,
          minTrackingEm: el.minTrackingEm,
          shrinkToFit: el.shrinkToFit,
        });

        const pdfFont = embeddedFonts[fitted.fontKey];
        const [r, g, b] = hexToRgbTuple(el.color || "#141619");
        const align = el.align || "center";

        let startX = boxX;
        if (align === "center") {
          startX = boxX + Math.max(0, (boxW - fitted.measuredWidthPt) / 2);
        } else if (align === "right") {
          startX = boxX + Math.max(0, boxW - fitted.measuredWidthPt);
        }

        const baselineY = boxBottomY + (boxH - fitted.fontSizePt * 0.72) / 2;

        if (Math.abs(fitted.trackingEm) > 0.002 && !el.rotationDeg) {
          // Draw character-by-character to enforce exact horizontal tracking
          const otFont = getOpenTypeFont(fitted.fontKey);
          const scale = fitted.fontSizePt / otFont.unitsPerEm;
          let cursorX = startX;
          for (const ch of fitted.renderedText) {
            page.drawText(ch, {
              x: cursorX,
              y: baselineY,
              size: fitted.fontSizePt,
              font: pdfFont,
              color: rgb(r, g, b),
            });
            const glyph = otFont.charToGlyph(ch);
            cursorX += (glyph.advanceWidth || 0) * scale + fitted.trackingEm * fitted.fontSizePt;
          }
        } else {
          page.drawText(fitted.renderedText, {
            x: startX,
            y: baselineY,
            size: fitted.fontSizePt,
            font: pdfFont,
            color: rgb(r, g, b),
            rotate: el.rotationDeg ? degrees(-el.rotationDeg) : undefined,
          });
        }
      } else if (el.type === "image" && el.imageDataUrl) {
        try {
          const base64Part = el.imageDataUrl.split(",")[1];
          if (base64Part) {
            const rawBuf = Buffer.from(base64Part, "base64");
            const pngBuf = await sharp(rawBuf).png().toBuffer();
            const img = await pdfDoc.embedPng(pngBuf);
            const scaled = img.scaleToFit(boxW, boxH);
            page.drawImage(img, {
              x: boxX + (boxW - scaled.width) / 2,
              y: boxBottomY + (boxH - scaled.height) / 2,
              width: scaled.width,
              height: scaled.height,
            });
          }
        } catch {
          // Ignore malformed uploaded logo silently in production draw
        }
      }
    }
  } else {
    // Upload Mode: place finished customer artwork inside bleed/trim box
    page.drawRectangle({
      x: bleedX,
      y: bleedY,
      width: bleedW,
      height: bleedH,
      color: rgb(0.98, 0.97, 0.95),
    });

    let embeddedArtwork = false;
    if (input.uploadedFileBuffer) {
      const mime = (input.uploadedFileMime || "").toLowerCase();
      try {
        if (mime.includes("pdf")) {
          const uploadedPdf = await PDFDocument.load(input.uploadedFileBuffer, {
            ignoreEncryption: true,
          });
          const [firstPage] = await pdfDoc.embedPdf(uploadedPdf, [0]);
          const scaleFactor = Math.min(bleedW / firstPage.width, bleedH / firstPage.height);
          const dims = {
            width: firstPage.width * scaleFactor,
            height: firstPage.height * scaleFactor,
          };
          page.drawPage(firstPage, {
            x: bleedX + (bleedW - dims.width) / 2,
            y: bleedY + (bleedH - dims.height) / 2,
            width: dims.width,
            height: dims.height,
          });
          embeddedArtwork = true;
        } else if (mime.includes("png") || mime.includes("jpeg") || mime.includes("jpg") || mime.includes("svg")) {
          const rasterPng = await sharp(input.uploadedFileBuffer).png().toBuffer();
          const img = await pdfDoc.embedPng(rasterPng);
          const dims = img.scaleToFit(bleedW, bleedH);
          page.drawImage(img, {
            x: bleedX + (bleedW - dims.width) / 2,
            y: bleedY + (bleedH - dims.height) / 2,
            width: dims.width,
            height: dims.height,
          });
          embeddedArtwork = true;
        }
      } catch {
        embeddedArtwork = false;
      }
    }

    if (!embeddedArtwork) {
      page.drawText("CUSTOMER VECTOR ARTWORK PACKAGE", {
        x: safeX,
        y: safeY + safeH / 2 + 12,
        size: 14,
        font: embeddedFonts.display,
        color: rgb(0.1, 0.19, 0.16),
      });
      page.drawText(
        `Source File: ${input.uploadedFileName || "Uploaded Artwork"} (${input.uploadedFileMime || "vector"})`,
        {
          x: safeX,
          y: safeY + safeH / 2 - 8,
          size: 9,
          font: embeddedFonts.monoRegular,
          color: rgb(0.25, 0.27, 0.31),
        }
      );
    }
  }

  // Draw crisp production crop marks around trim line
  drawCropMarks(page, trimX, trimY, trimW, trimH, mmToPt(bleedMm));

  // Production slug footer outside the bleed area
  const slugLabel = [
    `FORGEPRESS PRODUCTION`,
    `ORDER ${input.orderNumber}`,
    `PROOF v${input.proofVersion}`,
    `${widthMm}x${heightMm}mm (+${bleedMm}mm BLEED)`,
    `${dpi} DPI`,
    input.config.materialCode || input.config.materialName,
    input.csvRowIndex !== undefined ? `ROW #${String(input.csvRowIndex + 1).padStart(3, "0")} ${input.csvRowLabel || ""}` : "",
  ]
    .filter(Boolean)
    .join("  |  ");

  page.drawText(slugLabel, {
    x: bleedX,
    y: mmToPt(3.2),
    size: 6.5,
    font: embeddedFonts.monoRegular,
    color: rgb(0.35, 0.37, 0.41),
  });

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
}

/**
 * Generates a high-resolution (300 DPI) print-ready PNG buffer with full bleed
 * using opentype.js SVG vector glyph paths + Sharp rasterization (100% OS-independent).
 */
export async function generatePrintReadyPng(input: RenderProductionInput): Promise<Buffer> {
  const widthMm = Number(input.config.widthMm || 100);
  const heightMm = Number(input.config.heightMm || 100);
  const bleedMm = Number(input.config.bleedMm ?? 3);
  const safeMm = Number(input.config.safeMarginMm ?? 5);
  const targetDpi = Math.min(Number(input.config.dpi ?? 300), 300);

  const totalWidthMm = widthMm + bleedMm * 2;
  const totalHeightMm = heightMm + bleedMm * 2;

  // Compute true 300 DPI pixel size, capped at 2600px longest side for serverless memory safety
  let pxPerMm = targetDpi / 25.4;
  const maxPx = 2600;
  if (Math.max(totalWidthMm, totalHeightMm) * pxPerMm > maxPx) {
    pxPerMm = maxPx / Math.max(totalWidthMm, totalHeightMm);
  }

  const canvasW = Math.max(300, Math.round(totalWidthMm * pxPerMm));
  const canvasH = Math.max(300, Math.round(totalHeightMm * pxPerMm));
  const bleedPx = bleedMm * pxPerMm;
  const safeInsetPx = (bleedMm + safeMm) * pxPerMm;
  const safeW = Math.max(60, canvasW - safeInsetPx * 2);
  const safeH = Math.max(60, canvasH - safeInsetPx * 2);

  if (input.designMode === "upload" && input.uploadedFileBuffer) {
    const mime = (input.uploadedFileMime || "").toLowerCase();
    if (mime.includes("png") || mime.includes("jpeg") || mime.includes("jpg") || mime.includes("svg")) {
      try {
        return await sharp(input.uploadedFileBuffer)
          .resize(canvasW, canvasH, { fit: "contain", background: "#FDFCF9" })
          .withMetadata({ density: targetDpi })
          .png()
          .toBuffer();
      } catch {
        // Fallback to metadata card PNG below
      }
    }
  }

  const design = input.design;
  const bg = design?.backgroundColor || "#FFFFFF";
  const accent = design?.accentColor || "#1A302A";

  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasW}" height="${canvasH}" viewBox="0 0 ${canvasW} ${canvasH}">`,
    `<rect x="0" y="0" width="${canvasW}" height="${canvasH}" fill="${bg}" />`,
    `<rect x="${bleedPx + pxPerMm * 1.5}" y="${bleedPx + pxPerMm * 1.5}" width="${Math.max(
      20,
      canvasW - (bleedPx + pxPerMm * 1.5) * 2
    )}" height="${Math.max(
      20,
      canvasH - (bleedPx + pxPerMm * 1.5) * 2
    )}" fill="none" stroke="${accent}" stroke-width="${Math.max(2, pxPerMm * 0.45)}" opacity="0.45" />`,
  ];

  // Pt-to-Px factor for consistent visual scale with the PDF engine
  const ptToPx = pxPerMm / (72 / 25.4);

  if (design && design.elements?.length) {
    for (const el of design.elements) {
      const xPct = clamp(Number(el.xPct ?? 5), 0, 95);
      const yPct = clamp(Number(el.yPct ?? 5), 0, 95);
      const wPct = clamp(Number(el.wPct ?? 80), 5, 100 - xPct);
      const hPct = clamp(Number(el.hPct ?? 15), 5, 100 - yPct);

      const boxX = safeInsetPx + (xPct / 100) * safeW;
      const boxY = safeInsetPx + (yPct / 100) * safeH;
      const boxW = (wPct / 100) * safeW;
      const boxH = (hPct / 100) * safeH;

      if (el.type === "text" && el.text) {
        const fitted = fitTextToPlaceholder({
          text: el.text,
          boxWidthPt: boxW / ptToPx,
          boxHeightPt: boxH / ptToPx,
          fontFamily: el.fontFamily,
          bold: el.bold,
          uppercase: el.uppercase,
          fontSizePt: el.fontSizePt || 16,
          minFontSizePt: el.minFontSizePt,
          maxFontSizePt: el.maxFontSizePt,
          trackingEm: el.trackingEm,
          minTrackingEm: el.minTrackingEm,
          shrinkToFit: el.shrinkToFit,
        });

        const fontSizePx = fitted.fontSizePt * ptToPx;
        const measuredWidthPx = fitted.measuredWidthPt * ptToPx;
        const align = el.align || "center";

        let startX = boxX;
        if (align === "center") {
          startX = boxX + Math.max(0, (boxW - measuredWidthPx) / 2);
        } else if (align === "right") {
          startX = boxX + Math.max(0, boxW - measuredWidthPx);
        }

        const baselineY = boxY + (boxH + fontSizePx * 0.72) / 2;
        const pathD = buildTextSvgPath(
          fitted.fontKey as FontKey,
          fitted.renderedText,
          startX,
          baselineY,
          fontSizePx,
          fitted.trackingEm
        );

        if (pathD) {
          const rot = el.rotationDeg
            ? ` transform="rotate(${el.rotationDeg} ${boxX + boxW / 2} ${boxY + boxH / 2})"`
            : "";
          svgParts.push(`<path d="${pathD}" fill="${el.color || "#141619"}"${rot} />`);
        }
      } else if (el.type === "image" && el.imageDataUrl) {
        svgParts.push(
          `<image href="${el.imageDataUrl}" x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" preserveAspectRatio="xMidYMid meet" />`
        );
      }
    }
  } else {
    // Fallback vector label for non-rasterizable uploaded artwork (e.g. .AI)
    const fallbackPath = buildTextSvgPath(
      "display",
      `${input.orderNumber} · ${input.uploadedFileName || "ARTWORK"}`,
      safeInsetPx,
      canvasH / 2,
      Math.max(24, canvasW * 0.04),
      0.04
    );
    svgParts.push(`<path d="${fallbackPath}" fill="#1A302A" />`);
  }

  svgParts.push("</svg>");

  return await sharp(Buffer.from(svgParts.join("\n")))
    .withMetadata({ density: targetDpi })
    .png({ compressionLevel: 6 })
    .toBuffer();
}

export interface GeneratedOutputFile {
  fileName: string;
  fileType: "pdf" | "png" | "csv_row_pdf" | "csv_row_png" | "csv_zip";
  buffer: Buffer;
  contentType: string;
  csvRowIndex?: number;
  metadata?: Record<string, unknown>;
}

/**
 * Generates the complete server-side production file suite for an approved order:
 * - Master high-resolution PDF (with bleed + crop marks)
 * - Master high-resolution PNG (300 DPI)
 * - If CSV variable-data rows exist: one print-ready PDF + PNG per row + ZIP bundle
 */
export async function generateFullProductionSuite(
  input: RenderProductionInput & {
    csvRows?: Array<Record<string, string>> | null;
  }
): Promise<{ folderName: string; files: GeneratedOutputFile[] }> {
  const folderName = buildOutputFolderName(input.orderNumber, input.productSlug);
  const files: GeneratedOutputFile[] = [];

  // 1. Master print-ready PDF & PNG
  const masterPdf = await generatePrintReadyPdf(input);
  const masterPng = await generatePrintReadyPng(input);

  files.push({
    fileName: `${folderName}_MASTER.pdf`,
    fileType: "pdf",
    buffer: masterPdf,
    contentType: "application/pdf",
    metadata: {
      dimensionsMm: `${input.config.widthMm}x${input.config.heightMm}`,
      bleedMm: input.config.bleedMm,
      dpi: input.config.dpi,
      proofVersion: input.proofVersion,
    },
  });

  files.push({
    fileName: `${folderName}_MASTER_${input.config.dpi}DPI.png`,
    fileType: "png",
    buffer: masterPng,
    contentType: "image/png",
    metadata: {
      dimensionsMm: `${input.config.widthMm}x${input.config.heightMm}`,
      bleedMm: input.config.bleedMm,
      dpi: input.config.dpi,
      proofVersion: input.proofVersion,
    },
  });

  // 2. Server-side CSV Variable-Data Merge: 1 artwork file per row (§07)
  if (input.csvRows && input.csvRows.length > 0 && input.design) {
    const zip = new JSZip();
    const rowFolder = zip.folder(folderName);
    // Cap batch generation to 50 rows per serverless invocation for speed & reliability
    const rowsToProcess = input.csvRows.slice(0, 50);

    for (let i = 0; i < rowsToProcess.length; i++) {
      const row = rowsToProcess[i];
      const mergedDesign = applyCsvRowToDesign(input.design, row);
      const firstVal = Object.values(row).find((v) => String(v || "").trim().length > 0) || `Item${i + 1}`;
      const safeSlug = String(firstVal)
        .replace(/[^A-Za-z0-9_-]/g, "")
        .slice(0, 24) || `Row${i + 1}`;
      const rowPrefix = `Row${String(i + 1).padStart(3, "0")}_${safeSlug}`;

      const rowPdf = await generatePrintReadyPdf({
        ...input,
        design: mergedDesign,
        csvRowIndex: i,
        csvRowLabel: safeSlug,
      });

      const rowPng = await generatePrintReadyPng({
        ...input,
        design: mergedDesign,
        csvRowIndex: i,
        csvRowLabel: safeSlug,
      });

      rowFolder?.file(`${rowPrefix}.pdf`, rowPdf);
      rowFolder?.file(`${rowPrefix}.png`, rowPng);

      // Persist individual per-row PDF records (and up to 15 PNGs directly; all in ZIP)
      files.push({
        fileName: `${rowPrefix}.pdf`,
        fileType: "csv_row_pdf",
        buffer: rowPdf,
        contentType: "application/pdf",
        csvRowIndex: i,
        metadata: { rowData: row },
      });

      if (i < 15) {
        files.push({
          fileName: `${rowPrefix}.png`,
          fileType: "csv_row_png",
          buffer: rowPng,
          contentType: "image/png",
          csvRowIndex: i,
          metadata: { rowData: row },
        });
      }
    }

    const zipBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    files.push({
      fileName: `${folderName}_CSV_BATCH_${rowsToProcess.length}ROWS.zip`,
      fileType: "csv_zip",
      buffer: zipBuf,
      contentType: "application/zip",
      metadata: {
        totalRowsMerged: rowsToProcess.length,
        originalCsvRows: input.csvRows.length,
      },
    });
  }

  return { folderName, files };
}
