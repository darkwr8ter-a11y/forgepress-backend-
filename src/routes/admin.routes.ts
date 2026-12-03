import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env";
import { requireAdmin, AuthRequest } from "../middleware/auth";
import { getSupabaseAdmin } from "../lib/supabase";
import { runProductionFileGenerationForOrder } from "../lib/productionOrchestrator";
import { sendOrderNotification } from "../lib/emailService";
import { ordersToXeroCsv } from "../lib/xero";
import { OrderStatus, PIPELINE_STAGES } from "../types/domain";

const router = Router();

// Enforce strict Administrator role on EVERY route in this router (§03, §10, §11)
router.use(requireAdmin);

/**
 * GET /api/v1/admin/orders
 * Searchable, filterable job database (§11):
 * Filters: status, division, search (order_number / email / customer name), dateFrom, dateTo, archived
 */
router.get("/orders", async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const division = typeof req.query.division === "string" ? req.query.division : undefined;
    const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
    const dateFrom = typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined;
    const dateTo = typeof req.query.dateTo === "string" ? req.query.dateTo : undefined;
    const archived = req.query.archived === "true";

    let query = supabase
      .from("orders")
      .select(
        `
        *,
        profiles!orders_user_id_fkey(id, email, full_name, company_name),
        order_proofs(id, version_number, status, preflight_score, created_at),
        production_files(id, file_name, file_type, folder_name, file_size_bytes, dpi, bleed_mm, csv_row_index, created_at)
      `
      )
      .order("created_at", { ascending: false });

    if (status && status !== "ALL") {
      query = query.eq("status", status);
    }
    if (division && division !== "all") {
      query = query.eq("division_slug", division);
    }
    if (dateFrom) {
      query = query.gte("created_at", dateFrom);
    }
    if (dateTo) {
      query = query.lte("created_at", `${dateTo}T23:59:59.999Z`);
    }
    if (archived) {
      query = query.not("archived_at", "is", null);
    }

    const { data, error } = await query;
    if (error) throw error;

    let orders = data || [];
    if (search) {
      orders = orders.filter((o) => {
        const prof = o.profiles as { email?: string; full_name?: string; company_name?: string } | null;
        return (
          String(o.order_number || "").toLowerCase().includes(search) ||
          String(o.product_name || "").toLowerCase().includes(search) ||
          String(prof?.email || "").toLowerCase().includes(search) ||
          String(prof?.full_name || "").toLowerCase().includes(search) ||
          String(prof?.company_name || "").toLowerCase().includes(search)
        );
      });
    }

    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/admin/orders/:id
 * Full production console view of a job, including proofs, logs, production files & Xero payload.
 */
router.get("/orders/:id", async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data: order, error } = await supabase
      .from("orders")
      .select(
        `
        *,
        profiles!orders_user_id_fkey(id, email, full_name, company_name, phone, billing_address),
        order_proofs(*),
        proof_approval_logs(*),
        production_files(*),
        order_status_history(*)
      `
      )
      .eq("id", req.params.id)
      .single();

    if (error || !order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }

    res.json({ order });
  } catch (err) {
    next(err);
  }
});

const updateStatusSchema = z.object({
  status: z.enum(["QUOTE", "ORDER", "ARTWORK", "PROOF", "PRODUCTION", "COMPLETED"]),
  note: z.string().max(600).optional(),
  archive: z.boolean().optional(),
});

/**
 * PATCH /api/v1/admin/orders/:id/status
 * Advances or updates the 6-stage pipeline (§11).
 * Strictly enforces Approval Gate: cannot enter PRODUCTION or COMPLETED without approved proof.
 */
router.patch("/orders/:id/status", async (req: AuthRequest, res, next) => {
  try {
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid status payload", details: parsed.error.flatten() });
      return;
    }

    const { status, note, archive } = parsed.data;
    const supabase = getSupabaseAdmin();

    const { data: order, error } = await supabase
      .from("orders")
      .select("*, profiles!orders_user_id_fkey(email, full_name)")
      .eq("id", req.params.id)
      .single();

    if (error || !order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }

    // Hard Approval Gate check (§08)
    if (
      (status === "PRODUCTION" || status === "COMPLETED") &&
      !order.production_files_unlocked
    ) {
      res.status(409).json({
        error:
          "Approval Gate locked: customer must approve a proof version before moving this job to PRODUCTION or COMPLETED.",
      });
      return;
    }

    const updateFields: Record<string, unknown> = { status };
    if (status === "COMPLETED" && archive !== false) {
      updateFields.archived_at = new Date().toISOString();
    } else if (archive === true) {
      updateFields.archived_at = new Date().toISOString();
    } else if (archive === false) {
      updateFields.archived_at = null;
    }

    const { data: updated, error: updErr } = await supabase
      .from("orders")
      .update(updateFields)
      .eq("id", order.id)
      .select("*")
      .single();

    if (updErr) throw updErr;

    await supabase.from("order_status_history").insert({
      order_id: order.id,
      from_status: order.status,
      to_status: status,
      changed_by: req.user!.id,
      actor_email: req.user!.email,
      note: note || `Stage advanced from ${order.status} to ${status} by production team.`,
    });

    const customerEmail = (order.profiles as { email?: string } | null)?.email;
    if (customerEmail) {
      await sendOrderNotification({
        orderId: order.id,
        recipientEmail: customerEmail,
        eventType: status === "COMPLETED" ? "ORDER_COMPLETED" : "PIPELINE_UPDATED",
        subject:
          status === "COMPLETED"
            ? `Order ${order.order_number} Completed & Ready for Dispatch`
            : `Order ${order.order_number} Moved to ${status}`,
        headline:
          status === "COMPLETED"
            ? `Order ${order.order_number} Completed`
            : `Production Update: ${status}`,
        bodyLines: [
          `Your order ${order.order_number} (${order.product_name}) is now at stage: ${status}.`,
          note ? `Production note: ${note}` : "Track live progress anytime from your customer dashboard.",
        ],
        ctaLabel: "View Order",
        ctaUrl: `${env.frontendUrl}/dashboard`,
      });
    }

    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/admin/orders/:id/generate-files
 * Server-side generation / regeneration of high-res PDF, PNG & CSV merge outputs (§07).
 */
router.post("/orders/:id/generate-files", async (req, res, next) => {
  try {
    const result = await runProductionFileGenerationForOrder(req.params.id);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to generate print files.";
    if (msg.includes("Approval Gate")) {
      res.status(409).json({ error: msg });
      return;
    }
    next(err);
  }
});

/**
 * GET /api/v1/admin/production-files/:fileId/download
 * Streams a print-ready PDF, PNG, CSV row artwork, or ZIP bundle to an authenticated Admin (§11).
 */
router.get("/production-files/:fileId/download", async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data: fileRec, error } = await supabase
      .from("production_files")
      .select("*, orders!inner(production_files_unlocked)")
      .eq("id", req.params.fileId)
      .single();

    if (error || !fileRec) {
      res.status(404).json({ error: "Production file not found." });
      return;
    }

    const orderMeta = fileRec.orders as { production_files_unlocked?: boolean } | null;
    if (!orderMeta?.production_files_unlocked) {
      res.status(403).json({ error: "Approval Gate locked: proof is not approved." });
      return;
    }

    const { data: blob, error: dlErr } = await supabase.storage
      .from("production-files")
      .download(fileRec.storage_path);

    if (dlErr || !blob) {
      res.status(404).json({ error: "File missing in production storage. Try regenerating files." });
      return;
    }

    const buffer = Buffer.from(await blob.arrayBuffer());
    const contentType =
      fileRec.file_type === "csv_zip"
        ? "application/zip"
        : fileRec.file_type.includes("png")
          ? "image/png"
          : "application/pdf";

    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${fileRec.file_name}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/admin/analytics
 * Production reports & analytics: totals for orders, revenue, pipeline & division throughput (§11).
 */
router.get("/analytics", async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const [{ data: orders }, { count: userCount }, { count: fileCount }] = await Promise.all([
      supabase
        .from("orders")
        .select(
          "id, status, division_slug, subtotal_ex_vat, vat_amount, total_inc_vat, payment_status, production_files_unlocked, has_csv_merge, csv_row_count, configuration, created_at"
        ),
      supabase.from("profiles").select("id", { count: "exact", head: true }),
      supabase.from("production_files").select("id", { count: "exact", head: true }),
    ]);

    const list = orders || [];
    const paidOrders = list.filter((o) => o.payment_status === "paid");

    const revenueExVat = paidOrders.reduce((sum, o) => sum + Number(o.subtotal_ex_vat || 0), 0);
    const revenueIncVat = paidOrders.reduce((sum, o) => sum + Number(o.total_inc_vat || 0), 0);
    const totalVat = paidOrders.reduce((sum, o) => sum + Number(o.vat_amount || 0), 0);
    const totalUnits = paidOrders.reduce(
      (sum, o) => sum + Number((o.configuration as { quantity?: number })?.quantity || 0),
      0
    );

    const byStage: Record<OrderStatus, number> = {
      QUOTE: 0,
      ORDER: 0,
      ARTWORK: 0,
      PROOF: 0,
      PRODUCTION: 0,
      COMPLETED: 0,
    };
    const byDivisionMap = new Map<
      string,
      { division: string; orders: number; units: number; revenueIncVat: number }
    >();

    for (const o of list) {
      if (PIPELINE_STAGES.includes(o.status as OrderStatus)) {
        byStage[o.status as OrderStatus] += 1;
      }
      const div = o.division_slug || "other";
      const prev = byDivisionMap.get(div) || {
        division: div,
        orders: 0,
        units: 0,
        revenueIncVat: 0,
      };
      prev.orders += 1;
      prev.units += Number((o.configuration as { quantity?: number })?.quantity || 0);
      if (o.payment_status === "paid") {
        prev.revenueIncVat += Number(o.total_inc_vat || 0);
      }
      byDivisionMap.set(div, prev);
    }

    res.json({
      currency: env.currencyCode,
      currencySymbol: env.currencySymbol,
      summary: {
        totalOrders: list.length,
        paidOrders: paidOrders.length,
        unlockedOrders: list.filter((o) => o.production_files_unlocked).length,
        lockedOrders: list.filter((o) => !o.production_files_unlocked && o.status !== "QUOTE").length,
        csvMergeOrders: list.filter((o) => o.has_csv_merge).length,
        revenueExVat: Number(revenueExVat.toFixed(2)),
        totalVat: Number(totalVat.toFixed(2)),
        revenueIncVat: Number(revenueIncVat.toFixed(2)),
        totalUnits,
        registeredUsers: userCount || 0,
        generatedProductionFiles: fileCount || 0,
      },
      byStage,
      byDivision: Array.from(byDivisionMap.values()).sort(
        (a, b) => b.revenueIncVat - a.revenueIncVat
      ),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/admin/xero-export
 * Exports paid orders in Xero ACCREC CSV or JSON accounting format (§05, §14).
 */
router.get("/xero-export", async (req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const format = req.query.format === "json" ? "json" : "csv";

    const { data: orders, error } = await supabase
      .from("orders")
      .select(
        "id, order_number, invoice_number, product_name, division_slug, subtotal_ex_vat, vat_amount, total_inc_vat, unit_price_ex_vat, currency, created_at, configuration, xero_payload, profiles!orders_user_id_fkey(full_name, email, company_name)"
      )
      .eq("payment_status", "paid")
      .order("created_at", { ascending: false });

    if (error) throw error;
    const rows = orders || [];

    if (rows.length > 0) {
      await supabase
        .from("orders")
        .update({ accounting_sync_status: "exported" })
        .in(
          "id",
          rows.map((r) => r.id)
        );
    }

    if (format === "json") {
      res.json({
        exportedAt: new Date().toISOString(),
        format: "Xero ACCREC Invoice API",
        count: rows.length,
        Invoices: rows.map((r) => r.xero_payload),
      });
      return;
    }

    // Normalize joined profile object for CSV builder
    const normalized = rows.map((r) => ({
      ...r,
      profiles: Array.isArray(r.profiles) ? r.profiles[0] : r.profiles,
    }));
    const csv = ordersToXeroCsv(normalized);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="ForgePress_Xero_Invoices_${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/admin/users
 * User directory with role & order counts (§03, §15).
 */
router.get("/users", async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const [{ data: profiles, error }, { data: orders }] = await Promise.all([
      supabase.from("profiles").select("*").order("created_at", { ascending: false }),
      supabase.from("orders").select("user_id, total_inc_vat, payment_status"),
    ]);

    if (error) throw error;

    const statsByUser = new Map<string, { orderCount: number; totalSpend: number }>();
    for (const o of orders || []) {
      const cur = statsByUser.get(o.user_id) || { orderCount: 0, totalSpend: 0 };
      cur.orderCount += 1;
      if (o.payment_status === "paid") cur.totalSpend += Number(o.total_inc_vat || 0);
      statsByUser.set(o.user_id, cur);
    }

    const users = (profiles || []).map((p) => ({
      ...p,
      order_count: statsByUser.get(p.id)?.orderCount || 0,
      total_spend: Number((statsByUser.get(p.id)?.totalSpend || 0).toFixed(2)),
    }));

    res.json({ users });
  } catch (err) {
    next(err);
  }
});

/**
 * PATCH /api/v1/admin/users/:id/role
 */
router.patch("/users/:id/role", async (req, res, next) => {
  try {
    const role = req.body?.role;
    if (role !== "customer" && role !== "admin") {
      res.status(400).json({ error: "Role must be 'customer' or 'admin'." });
      return;
    }
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("profiles")
      .update({ role })
      .eq("id", req.params.id)
      .select("*")
      .single();

    if (error) throw error;
    res.json({ user: data });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/admin/products
 * Manage parameter-driven products & templates (§03, §04).
 */
router.get("/products", async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("products")
      .select("*, divisions(id, slug, name, sort_order), templates(*)")
      .order("created_at", { ascending: true });

    if (error) throw error;
    res.json({ products: data || [] });
  } catch (err) {
    next(err);
  }
});

const patchProductSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  base_setup_fee: z.coerce.number().min(0).optional(),
  base_unit_rate: z.coerce.number().min(0).optional(),
  area_rate_per_cm2: z.coerce.number().min(0).optional(),
  bleed_mm: z.coerce.number().min(0).max(20).optional(),
  safe_margin_mm: z.coerce.number().min(0).max(30).optional(),
  dpi: z.coerce.number().int().min(150).max(1200).optional(),
  min_width_mm: z.coerce.number().positive().optional(),
  max_width_mm: z.coerce.number().positive().optional(),
  min_height_mm: z.coerce.number().positive().optional(),
  max_height_mm: z.coerce.number().positive().optional(),
  supports_csv_merge: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

/**
 * PATCH /api/v1/admin/products/:id
 */
router.patch("/products/:id", async (req, res, next) => {
  try {
    const parsed = patchProductSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid product fields", details: parsed.error.flatten() });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("products")
      .update(parsed.data)
      .eq("id", req.params.id)
      .select("*")
      .single();

    if (error) throw error;
    res.json({ product: data });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/admin/email-logs
 * Inspect all dispatched transactional email notifications (§13).
 */
router.get("/email-logs", async (_req, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("email_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) throw error;
    res.json({ logs: data || [] });
  } catch (err) {
    next(err);
  }
});

export default router;

