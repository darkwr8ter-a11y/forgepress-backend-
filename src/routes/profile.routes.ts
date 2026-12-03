import { Router } from "express";
import { z } from "zod";
import { requireAuth, AuthRequest } from "../middleware/auth";
import { getSupabaseAdmin } from "../lib/supabase";

const router = Router();

/**
 * GET /api/v1/profile
 * Returns the authenticated customer's profile & account summary (§10).
 */
router.get("/", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const userId = req.user!.id;

    const [{ data: profile, error }, { count: orderCount }, { count: designCount }] =
      await Promise.all([
        supabase.from("profiles").select("*").eq("id", userId).single(),
        supabase.from("orders").select("id", { count: "exact", head: true }).eq("user_id", userId),
        supabase
          .from("saved_designs")
          .select("id", { count: "exact", head: true })
          .eq("user_id", userId),
      ]);

    if (error) throw error;

    res.json({
      profile,
      stats: {
        totalOrders: orderCount || 0,
        savedDesigns: designCount || 0,
      },
    });
  } catch (err) {
    next(err);
  }
});

const updateProfileSchema = z.object({
  full_name: z.string().min(1).max(120).optional(),
  company_name: z.string().max(150).optional(),
  phone: z.string().max(40).optional(),
  billing_address: z
    .object({
      line1: z.string().max(200).optional(),
      city: z.string().max(100).optional(),
      postal_code: z.string().max(30).optional(),
      country: z.string().max(100).optional(),
    })
    .optional(),
});

/**
 * PATCH /api/v1/profile
 * Updates customer profile settings. Role changes are strictly disallowed here.
 */
router.patch("/", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid profile data", details: parsed.error.flatten() });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("profiles")
      .update(parsed.data)
      .eq("id", req.user!.id)
      .select("*")
      .single();

    if (error) throw error;
    res.json({ profile: data });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/profile/notifications
 * Returns email notifications sent to this customer.
 */
router.get("/notifications", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("email_logs")
      .select("id, order_id, event_type, subject, body_preview, status, created_at")
      .eq("recipient_email", req.user!.email)
      .order("created_at", { ascending: false })
      .limit(30);

    if (error) throw error;
    res.json({ notifications: data || [] });
  } catch (err) {
    next(err);
  }
});

export default router;

