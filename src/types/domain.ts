export type UserRole = "customer" | "admin";

export type OrderStatus =
  | "QUOTE"
  | "ORDER"
  | "ARTWORK"
  | "PROOF"
  | "PRODUCTION"
  | "COMPLETED";

export const PIPELINE_STAGES: OrderStatus[] = [
  "QUOTE",
  "ORDER",
  "ARTWORK",
  "PROOF",
  "PRODUCTION",
  "COMPLETED",
];

export interface MaterialOption {
  id: string;
  name: string;
  code: string;
  finish: string;
  multiplier: number;
  description: string;
}

export interface SizePreset {
  label: string;
  widthMm: number;
  heightMm: number;
}

export interface VolumeTier {
  minQty: number;
  discountPct: number;
  label: string;
}

export interface ProductRecord {
  id: string;
  division_id: string;
  slug: string;
  name: string;
  subtitle: string;
  description: string;
  xero_account_code: string;
  min_width_mm: number;
  max_width_mm: number;
  min_height_mm: number;
  max_height_mm: number;
  default_width_mm: number;
  default_height_mm: number;
  size_presets: SizePreset[];
  materials: MaterialOption[];
  orientations: string[];
  base_setup_fee: number;
  base_unit_rate: number;
  area_rate_per_cm2: number;
  min_quantity: number;
  max_quantity: number;
  quantity_presets: number[];
  volume_tiers: VolumeTier[];
  bleed_mm: number;
  safe_margin_mm: number;
  dpi: number;
  supports_csv_merge: boolean;
  lead_time_days: number;
  is_active: boolean;
  divisions?: {
    id: string;
    slug: string;
    name: string;
    short_name: string;
    accent_hex: string;
  };
}

export interface PlaceholderFittingRules {
  id: string;
  key: string;
  label: string;
  type: "text" | "image";
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  defaultText?: string;
  fontFamily: string;
  fontSizePt: number;
  minFontSizePt: number;
  maxFontSizePt: number;
  trackingEm: number;
  minTrackingEm: number;
  shrinkToFit: boolean;
  align: "left" | "center" | "right";
  color: string;
  bold?: boolean;
  uppercase?: boolean;
  csvColumn?: string;
}

export interface DesignElement {
  id: string;
  type: "text" | "image";
  key?: string;
  label?: string;
  text?: string;
  imageDataUrl?: string;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  rotationDeg?: number;
  fontFamily?: string;
  fontSizePt?: number;
  minFontSizePt?: number;
  maxFontSizePt?: number;
  trackingEm?: number;
  minTrackingEm?: number;
  shrinkToFit?: boolean;
  align?: "left" | "center" | "right";
  color?: string;
  bold?: boolean;
  uppercase?: boolean;
  csvColumn?: string;
}

export interface DesignDocument {
  templateId?: string | null;
  backgroundColor: string;
  accentColor: string;
  shape: "rect" | "rounded" | "shield" | "circle";
  cornerRadiusMm?: number;
  widthMm: number;
  heightMm: number;
  bleedMm: number;
  safeMarginMm: number;
  elements: DesignElement[];
}

export interface OrderConfiguration {
  widthMm: number;
  heightMm: number;
  materialId: string;
  materialName: string;
  materialCode: string;
  orientation: "landscape" | "portrait" | "square";
  quantity: number;
  bleedMm: number;
  safeMarginMm: number;
  dpi: number;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  companyName: string;
  organizationId: string | null;
}

