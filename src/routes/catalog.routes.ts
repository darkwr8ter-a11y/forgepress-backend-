import { Router } from "express";
import { z } from "zod";
import { getSupabaseAdmin } from "../lib/supabase";
import { calculateProductPrice } from "../lib/pricing";
import { ProductRecord } from "../types/domain";

const router = Router();

/**
 * GET /api/v1/divisions
 * Returns all active print divisions with their parameter-driven products.
 */
router.get("/divisions", async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("divisions")
      .select("*, products(*)")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    if (error) throw error;
    res.json({ divisions: data || [] });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/products
 * Optional query: ?division=<slug>
 */
router.get("/products", async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const divisionSlug = typeof req.query.division === "string" ? req.query.division : undefined;

    let query = supabase
      .from("products")
      .select("*, divisions!inner(id, slug, name, short_name, accent_hex, tagline)")
      .eq("is_active", true);

    if (divisionSlug) {
      query = query.eq("divisions.slug", divisionSlug);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({ products: data || [] });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/products/:slug
 * Returns full product configuration parameters + associated templates.
 */
router.get("/products/:slug", async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { slug } = req.params;

    const { data: product, error } = await supabase
      .from("products")
      .select("*, divisions(id, slug, name, short_name, accent_hex, tagline, hero_specs), templates(*)")
      .eq("slug", slug)
      .single();

    if (error || !product) {
      res.status(404).json({ error: "Product not found." });
      return;
    }

    res.json({ product });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/gallery
 * Real-work gallery organised by product family (§12).
 */
router.get("/gallery", async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const divisionSlug = typeof req.query.division === "string" ? req.query.division : undefined;

    let query = supabase
      .from("gallery_items")
      .select("*, divisions!inner(id, slug, name, short_name, accent_hex), products(id, slug, name)")
      .order("sort_order", { ascending: true });

    if (divisionSlug && divisionSlug !== "all") {
      query = query.eq("divisions.slug", divisionSlug);
    }

    const { data, error } = await query;
    if (error) throw error;
    res.json({ items: data || [] });
  } catch (err) {
    next(err);
  }
});

const pricingSchema = z.object({
  productId: z.string().uuid().optional(),
  productSlug: z.string().min(1).optional(),
  widthMm: z.coerce.number().positive(),
  heightMm: z.coerce.number().positive(),
  materialId: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
  orientation: z.enum(["landscape", "portrait", "square"]).optional(),
});

/**
 * POST /api/v1/pricing/calculate
 * Instant server-authoritative pricing calculation with automatic volume discounts & VAT.
 */
router.post("/pricing/calculate", async (req, res, next) => {
  try {
    const parsed = pricingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid pricing parameters", details: parsed.error.flatten() });
      return;
    }

    const { productId, productSlug, ...input } = parsed.data;
    if (!productId && !productSlug) {
      res.status(400).json({ error: "Provide either productId or productSlug." });
      return;
    }

    const supabase = getSupabaseAdmin();
    let query = supabase.from("products").select("*");
    query = productId ? query.eq("id", productId) : query.eq("slug", productSlug!);

    const { data: product, error } = await query.single();
    if (error || !product) {
      res.status(404).json({ error: "Product not found." });
      return;
    }

    const pricing = calculateProductPrice(product as ProductRecord, input);
    res.json({ pricing });
  } catch (err) {
    next(err);
  }
});

export default router;

