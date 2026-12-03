import path from "path";
import fs from "fs";
import opentype, { Font } from "opentype.js";

const MM_TO_PT = 72 / 25.4;

export function mmToPt(mm: number): number {
  return mm * MM_TO_PT;
}

export type FontKey = "display" | "monoBold" | "monoRegular";

const FONT_FILE_MAP: Record<FontKey, string> = {
  display: "SpaceGrotesk-Bold.ttf",
  monoBold: "JetBrainsMono-Bold.ttf",
  monoRegular: "JetBrainsMono-Regular.ttf",
};

const loadedFonts = new Map<FontKey, Font>();
const loadedFontBytes = new Map<FontKey, Buffer>();

function resolveFontsDir(): string {
  const candidates = [
    path.join(process.cwd(), "assets", "fonts"),
    path.join(__dirname, "..", "..", "assets", "fonts"),
    path.join(__dirname, "..", "assets", "fonts"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return candidates[0];
}

export function selectFontKey(fontFamily?: string, bold?: boolean): FontKey {
  const fam = (fontFamily || "").toLowerCase();
  if (fam.includes("mono") || fam.includes("jetbrains") || fam.includes("courier")) {
    return bold ? "monoBold" : "monoRegular";
  }
  return "display";
}

export function getFontBytes(key: FontKey): Buffer {
  const cached = loadedFontBytes.get(key);
  if (cached) return cached;
  const fontPath = path.join(resolveFontsDir(), FONT_FILE_MAP[key]);
  const buf = fs.readFileSync(fontPath);
  loadedFontBytes.set(key, buf);
  return buf;
}

export function getOpenTypeFont(key: FontKey): Font {
  const cached = loadedFonts.get(key);
  if (cached) return cached;
  const buf = getFontBytes(key);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const font = opentype.parse(ab);
  loadedFonts.set(key, font);
  return font;
}

export function measureTrackedWidthPt(
  font: Font,
  text: string,
  fontSizePt: number,
  trackingEm: number
): number {
  if (!text) return 0;
  const scale = fontSizePt / font.unitsPerEm;
  const glyphs = font.stringToGlyphs(text);
  let width = 0;
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    width += (g.advanceWidth || 0) * scale;
    if (i < glyphs.length - 1) {
      width += trackingEm * fontSizePt;
    }
  }
  return width;
}

export interface FitTextRequest {
  text: string;
  boxWidthPt: number;
  boxHeightPt: number;
  fontFamily?: string;
  bold?: boolean;
  uppercase?: boolean;
  fontSizePt: number;
  minFontSizePt?: number;
  maxFontSizePt?: number;
  trackingEm?: number;
  minTrackingEm?: number;
  shrinkToFit?: boolean;
}

export interface FitTextResult {
  fontKey: FontKey;
  renderedText: string;
  fontSizePt: number;
  trackingEm: number;
  measuredWidthPt: number;
  fits: boolean;
}

/**
 * Per-placeholder fitting engine (§04, §07):
 * Applies horizontal tracking compression and shrink-to-fit within min/max font
 * size bounds so variable content (e.g., long CSV runner names) ALWAYS fits inside
 * its printable zone.
 */
export function fitTextToPlaceholder(req: FitTextRequest): FitTextResult {
  const fontKey = selectFontKey(req.fontFamily, req.bold);
  const font = getOpenTypeFont(fontKey);

  let renderedText = (req.text || "").trim();
  if (req.uppercase) renderedText = renderedText.toUpperCase();

  const minSize = Math.max(5, Number(req.minFontSizePt ?? 6));
  const maxSize = Math.max(minSize, Number(req.maxFontSizePt ?? Math.max(req.fontSizePt, 72)));
  const maxAllowedByHeight = Math.max(minSize, req.boxHeightPt * 0.86);

  let fontSizePt = Math.min(Math.max(Number(req.fontSizePt || 14), minSize), maxSize, maxAllowedByHeight);
  let trackingEm = Number(req.trackingEm ?? 0.02);
  const minTrackingEm = Number(req.minTrackingEm ?? -0.04);
  const shrinkToFit = req.shrinkToFit !== false;

  const targetWidth = Math.max(10, req.boxWidthPt * 0.96);
  let width = measureTrackedWidthPt(font, renderedText, fontSizePt, trackingEm);

  if (shrinkToFit && width > targetWidth) {
    // Pass 1: tighten horizontal tracking down to minTrackingEm
    while (width > targetWidth && trackingEm > minTrackingEm) {
      trackingEm = Math.max(minTrackingEm, Number((trackingEm - 0.015).toFixed(4)));
      width = measureTrackedWidthPt(font, renderedText, fontSizePt, trackingEm);
    }

    // Pass 2: shrink font size proportionally down to minSize
    while (width > targetWidth && fontSizePt > minSize) {
      const ratio = targetWidth / width;
      const nextSize = Math.max(minSize, Math.floor(fontSizePt * Math.min(0.95, Math.max(0.75, ratio)) * 2) / 2);
      if (nextSize >= fontSizePt) {
        fontSizePt = Math.max(minSize, fontSizePt - 0.5);
      } else {
        fontSizePt = nextSize;
      }
      width = measureTrackedWidthPt(font, renderedText, fontSizePt, trackingEm);
    }

    // Pass 3: last-resort clean ellipsis truncation if string is impossibly long at minSize
    if (width > targetWidth && renderedText.length > 4) {
      while (width > targetWidth && renderedText.length > 4) {
        renderedText = renderedText.slice(0, -2) + "…";
        width = measureTrackedWidthPt(font, renderedText, fontSizePt, trackingEm);
      }
    }
  }

  return {
    fontKey,
    renderedText,
    fontSizePt: Number(fontSizePt.toFixed(2)),
    trackingEm: Number(trackingEm.toFixed(4)),
    measuredWidthPt: Number(width.toFixed(2)),
    fits: width <= targetWidth + 1,
  };
}

/**
 * Generates an exact SVG <path d="..."> outline string for the fitted text
 * so server-side PNG rendering via Sharp is 100% OS-independent (no system fonts needed).
 */
export function buildTextSvgPath(
  fontKey: FontKey,
  text: string,
  x: number,
  baselineY: number,
  fontSize: number,
  trackingEm: number
): string {
  if (!text) return "";
  const font = getOpenTypeFont(fontKey);
  const scale = fontSize / font.unitsPerEm;
  const glyphs = font.stringToGlyphs(text);

  let cursorX = x;
  const pathParts: string[] = [];

  for (let i = 0; i < glyphs.length; i++) {
    const glyph = glyphs[i];
    const glyphPath = glyph.getPath(cursorX, baselineY, fontSize);
    const d = glyphPath.toPathData(2);
    if (d) pathParts.push(d);
    cursorX += (glyph.advanceWidth || 0) * scale;
    if (i < glyphs.length - 1) {
      cursorX += trackingEm * fontSize;
    }
  }

  return pathParts.join(" ");
}

