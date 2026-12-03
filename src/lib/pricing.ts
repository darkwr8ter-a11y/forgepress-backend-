import { env } from "../config/env";
import { ProductRecord, VolumeTier } from "../types/domain";

export interface PricingInput {
  widthMm: number;
  heightMm: number;
  materialId: string;
  quantity: number;
  orientation?: "landscape" | "portrait" | "square";
}

export interface PricingBreakdown {
  currency: string;
  currencySymbol: string;
  widthMm: number;
  heightMm: number;
  areaCm2: number;
  materialId: string;
  materialName: string;
  materialMultiplier: number;
  quantity: number;
  setupFee: number;
  rawUnitPriceExVat: number;
  discountPct: number;
  appliedTierLabel: string | null;
  nextTier: { minQty: number; discountPct: number; label: string; unitsNeeded: number } | null;
  unitPriceExVat: number;
  unitPriceIncVat: number;
  subtotalExVat: number;
  discountSavingsExVat: number;
  vatRate: number;
  vatAmount: number;
  totalIncVat: number;
  tierTable: Array<{
    minQty: number;
    discountPct: number;
    label: string;
    active: boolean;
    projectedUnitExVat: number;
  }>;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function round4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10000) / 10000;
}

/**
 * Deterministic parameter-driven pricing engine (§04, §05).
 * Calculates live per-unit pricing by product, dynamic mm dimensions,
 * material multiplier, quantity, automatic volume discounts, and VAT.
 */
export function calculateProductPrice(
  product: ProductRecord,
  input: PricingInput
): PricingBreakdown {
  const widthMm = Math.min(
    Math.max(Number(input.widthMm) || product.default_width_mm, Number(product.min_width_mm)),
    Number(product.max_width_mm)
  );
  const heightMm = Math.min(
    Math.max(Number(input.heightMm) || product.default_height_mm, Number(product.min_height_mm)),
    Number(product.max_height_mm)
  );
  const quantity = Math.min(
    Math.max(Math.round(Number(input.quantity) || product.min_quantity), product.min_quantity),
    product.max_quantity
  );

  const materials = Array.isArray(product.materials) ? product.materials : [];
  const selectedMaterial =
    materials.find((m) => m.id === input.materialId) ||
    materials[0] || {
      id: "standard",
      name: "Standard Stock",
      code: "STD",
      finish: "Matte",
      multiplier: 1.0,
      description: "",
    };

  const areaCm2 = round2((widthMm * heightMm) / 100);
  const baseUnitRate = Number(product.base_unit_rate);
  const areaRate = Number(product.area_rate_per_cm2);
  const setupFee = Number(product.base_setup_fee);
  const multiplier = Number(selectedMaterial.multiplier || 1);

  // Per-unit manufacturing rate before volume break
  const rawVariableUnit = (baseUnitRate + areaCm2 * areaRate) * multiplier;
  const rawUnitWithSetup = rawVariableUnit + setupFee / quantity;

  // Sort volume tiers ascending by minQty
  const sortedTiers: VolumeTier[] = [...(product.volume_tiers || [])].sort(
    (a, b) => a.minQty - b.minQty
  );

  let activeTier: VolumeTier | null = null;
  let nextTierCandidate: VolumeTier | null = null;

  for (const tier of sortedTiers) {
    if (quantity >= tier.minQty) {
      activeTier = tier;
    } else if (!nextTierCandidate) {
      nextTierCandidate = tier;
    }
  }

  const discountPct = activeTier ? Number(activeTier.discountPct) : 0;
  const discountFactor = 1 - discountPct / 100;

  const discountedVariableUnit = rawVariableUnit * discountFactor;
  const rawSubtotal = setupFee + rawVariableUnit * quantity;
  const subtotalExVat = round2(setupFee + discountedVariableUnit * quantity);
  const discountSavingsExVat = round2(Math.max(0, rawSubtotal - subtotalExVat));

  const unitPriceExVat = round4(subtotalExVat / quantity);
  const vatRate = env.vatRate;
  const vatAmount = round2(subtotalExVat * vatRate);
  const totalIncVat = round2(subtotalExVat + vatAmount);
  const unitPriceIncVat = round4(totalIncVat / quantity);

  const tierTable = sortedTiers.map((t) => {
    const tFactor = 1 - Number(t.discountPct) / 100;
    const projectedSub = setupFee + rawVariableUnit * tFactor * t.minQty;
    return {
      minQty: t.minQty,
      discountPct: t.discountPct,
      label: t.label,
      active: activeTier?.minQty === t.minQty,
      projectedUnitExVat: round4(projectedSub / t.minQty),
    };
  });

  return {
    currency: env.currencyCode,
    currencySymbol: env.currencySymbol,
    widthMm,
    heightMm,
    areaCm2,
    materialId: selectedMaterial.id,
    materialName: selectedMaterial.name,
    materialMultiplier: multiplier,
    quantity,
    setupFee: round2(setupFee),
    rawUnitPriceExVat: round4(rawUnitWithSetup),
    discountPct,
    appliedTierLabel: activeTier?.label || null,
    nextTier: nextTierCandidate
      ? {
          ...nextTierCandidate,
          unitsNeeded: nextTierCandidate.minQty - quantity,
        }
      : null,
    unitPriceExVat,
    unitPriceIncVat,
    subtotalExVat,
    discountSavingsExVat,
    vatRate,
    vatAmount,
    totalIncVat,
    tierTable,
  };
}

