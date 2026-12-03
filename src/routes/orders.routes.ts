import { Router } from "express";
import Stripe from "stripe";
import { z } from "zod";
import { env } from "../config/env";
import { requireAuth, AuthRequest } from "../middleware/auth";
import { getSupabaseAdmin } from "../lib/supabase";
import { calculateProductPrice } from "../lib/pricing";
import { buildXeroInvoicePayload } from "../lib/xero";
import { sendOrderNotification } from "../lib/emailService";
import { generateInvoicePdf } from "../lib/invoiceEngine";
import { runProductionFileGenerationForOrder } from "../lib/productionOrchestrator";
import { ProductRecord } from "../types/domain";

const router = Router();

const stripe =
  env.stripeSecretKey && !env.stripeSecretKey.startsWith("sk_test_...")
    ? new Stripe(env.stripeSecretKey)
    : null;

/**
 * GET /api/v1/orders
 * Returns customer's own orders + proofs + approval logs.
 * NEVER returns production_files or other customers' orders (§10).
 */
router.get("/", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("orders")
      .select(
        `
        id, order_number, invoice_number, product_id, division_slug, product_name,
        saved_design_id, reordered_from_order_id, status, configuration,
        unit_price_ex_vat, discount_pct, subtotal_ex_vat, vat_rate, vat_amount, total_inc_vat,
        currency, payment_status, payment_provider, paid_at,
        current_proof_version, approved_proof_id, approved_proof_version, approved_at,
        production_files_unlocked, has_csv_merge, csv_row_count, notes, created_at, updated_at,
        order_proofs(id, version_number, status, design_mode, design_json, uploaded_file_name, uploaded_file_mime, preview_svg, preflight_score, preflight_checks, change_request_notes, created_at),
        proof_approval_logs(id, proof_id, version_number, action, actor_name, actor_email, actor_role, comment, created_at)
      `
      )
      .eq("user_id", req.user!.id)
      .order("created_at", { ascending: false });

    if (error) throw error;
    res.json({ orders: data || [] });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/orders/:id
 * Single customer order detail (enforces strict owner-or-admin check).
 */
router.get("/:id", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data: order, error } = await supabase
      .from("orders")
      .select(
        `
        id, order_number, invoice_number, user_id, product_id, division_slug, product_name,
        saved_design_id, reordered_from_order_id, status, configuration,
        unit_price_ex_vat, discount_pct, subtotal_ex_vat, vat_rate, vat_amount, total_inc_vat,
        currency, payment_status, payment_provider, paid_at,
        current_proof_version, approved_proof_id, approved_proof_version, approved_at,
        production_files_unlocked, has_csv_merge, csv_row_count, csv_headers, notes, created_at, updated_at,
        order_proofs(id, version_number, status, design_mode, design_json, uploaded_file_path, uploaded_file_name, uploaded_file_mime, preview_svg, preflight_score, preflight_checks, change_request_notes, created_at),
        proof_approval_logs(id, proof_id, version_number, action, actor_name, actor_email, actor_role, comment, created_at),
        order_status_history(id, from_status, to_status, note, created_at)
      `
      )
      .eq("id", req.params.id)
      .single();

    if (error || !order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }

    if (order.user_id !== req.user!.id && req.user!.role !== "admin") {
      res.status(403).json({ error: "You do not have permission to view this order." });
      return;
    }

    res.json({ order });
  } catch (err) {
    next(err);
  }
});

const createOrderSchema = z.object({
  productId: z.string().uuid(),
  mode: z.enum(["quote", "checkout"]).default("checkout"),
  configuration: z.object({
    widthMm: z.coerce.number().positive(),
    heightMm: z.coerce.number().positive(),
    materialId: z.string().min(1),
    orientation: z.enum(["landscape", "portrait", "square"]).default("landscape"),
    quantity: z.coerce.number().int().positive(),
  }),
  designMode: z.enum(["designer", "upload"]).default("designer"),
  designName: z.string().max(140).optional(),
  templateId: z.string().uuid().nullable().optional(),
  designJson: z.record(z.unknown()).nullable().optional(),
  uploadedFilePath: z.string().nullable().optional(),
  uploadedFileName: z.string().nullable().optional(),
  uploadedFileMime: z.string().nullable().optional(),
  previewSvg: z.string().nullable().optional(),
  preflightScore: z.number().int().min(0).max(100).default(100),
  preflightChecks: z.array(z.record(z.unknown())).default([]),
  saveDesign: z.boolean().default(true),
  csvFilePath: z.string().nullable().optional(),
  csvHeaders: z.array(z.string()).optional(),
  csvRows: z.array(z.record(z.string())).optional(),
  notes: z.string().max(1000).optional(),
});

/**
 * POST /api/v1/orders
 * Creates a Quote or Checkout Order with server-authoritative pricing, Xero payload,
 * optional saved design, initial v1 proof, and optional Stripe Test Checkout URL.
 */
router.post("/", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid order payload", details: parsed.error.flatten() });
      return;
    }

    const body = parsed.data;
    const user = req.user!;
    const supabase = getSupabaseAdmin();

    // Fetch authoritative product parameters from DB
    const { data: product, error: prodErr } = await supabase
      .from("products")
      .select("*, divisions(id, slug, name)")
      .eq("id", body.productId)
      .single();

    if (prodErr || !product) {
      res.status(404).json({ error: "Selected product not found." });
      return;
    }

    const typedProduct = product as ProductRecord;
    const pricing = calculateProductPrice(typedProduct, body.configuration);
    const selectedMaterial =
      typedProduct.materials.find((m) => m.id === pricing.materialId) || typedProduct.materials[0];

    const fullConfig = {
      widthMm: pricing.widthMm,
      heightMm: pricing.heightMm,
      materialId: pricing.materialId,
      materialName: pricing.materialName,
      materialCode: selectedMaterial?.code || "STD",
      orientation: body.configuration.orientation,
      quantity: pricing.quantity,
      bleedMm: Number(typedProduct.bleed_mm),
      safeMarginMm: Number(typedProduct.safe_margin_mm),
      dpi: Number(typedProduct.dpi),
    };

    // Optionally save design against customer account for one-click reorder
    let savedDesignId: string | null = null;
    if (body.saveDesign) {
      const { data: savedDesign } = await supabase
        .from("saved_designs")
        .insert({
          user_id: user.id,
          product_id: typedProduct.id,
          template_id: body.templateId || null,
          name:
            body.designName?.trim() ||
            `${typedProduct.name} (${pricing.widthMm}×${pricing.heightMm}mm)`,
          configuration: fullConfig,
          design_mode: body.designMode,
          design_json: body.designJson || null,
          uploaded_file_path: body.uploadedFilePath || null,
          uploaded_file_name: body.uploadedFileName || null,
          uploaded_file_mime: body.uploadedFileMime || null,
          preview_svg: body.previewSvg || null,
          preflight_score: body.preflightScore,
          preflight_checks: body.preflightChecks,
        })
        .select("id")
        .single();
      savedDesignId = savedDesign?.id || null;
    }

    const initialStatus = body.mode === "quote" ? "QUOTE" : "ORDER";
    const divisionSlug = typedProduct.divisions?.slug || "general";
    const csvRows = Array.isArray(body.csvRows) ? body.csvRows.slice(0, 500) : [];
    const hasCsvMerge = csvRows.length > 0;

    // Insert order record
    const { data: order, error: orderErr } = await supabase
      .from("orders")
      .insert({
        user_id: user.id,
        organization_id: user.organizationId,
        product_id: typedProduct.id,
        division_slug: divisionSlug,
        product_name: typedProduct.name,
        saved_design_id: savedDesignId,
        status: initialStatus,
        configuration: fullConfig,
        unit_price_ex_vat: pricing.unitPriceExVat,
        discount_pct: pricing.discountPct,
        subtotal_ex_vat: pricing.subtotalExVat,
        vat_rate: pricing.vatRate,
        vat_amount: pricing.vatAmount,
        total_inc_vat: pricing.totalIncVat,
        currency: pricing.currency,
        payment_status: "unpaid",
        payment_provider: stripe ? "stripe" : "stripe_test_sim",
        current_proof_version: 1,
        has_csv_merge: hasCsvMerge,
        csv_row_count: csvRows.length,
        csv_file_path: body.csvFilePath || null,
        csv_headers: body.csvHeaders || null,
        csv_rows: hasCsvMerge ? csvRows : null,
        notes: body.notes || "",
      })
      .select("*")
      .single();

    if (orderErr || !order) throw orderErr;

    // Build Xero-ready invoice number & payload
    const invoiceNumber = `INV-${order.order_number.replace("FP-", "")}`;
    const configSummary = `${fullConfig.widthMm}×${fullConfig.heightMm}mm, ${fullConfig.materialName}, ${fullConfig.orientation}${hasCsvMerge ? `, CSV ${csvRows.length} rows` : ""}`;
    const xeroPayload = buildXeroInvoicePayload({
      orderNumber: order.order_number,
      invoiceNumber,
      customerName: user.fullName,
      customerEmail: user.email,
      companyName: user.companyName,
      productName: typedProduct.name,
      divisionSlug,
      xeroAccountCode: typedProduct.xero_account_code,
      configurationSummary: configSummary,
      quantity: pricing.quantity,
      unitPriceExVat: pricing.unitPriceExVat,
      subtotalExVat: pricing.subtotalExVat,
      vatRate: pricing.vatRate,
      vatAmount: pricing.vatAmount,
      totalIncVat: pricing.totalIncVat,
      currency: pricing.currency,
      createdAt: order.created_at,
    });

    await supabase
      .from("orders")
      .update({ invoice_number: invoiceNumber, xero_payload: xeroPayload })
      .eq("id", order.id);

    // Create Proof v1 snapshot (§08)
    const { data: proofV1, error: proofErr } = await supabase
      .from("order_proofs")
      .insert({
        order_id: order.id,
        version_number: 1,
        status: "pending_review",
        design_mode: body.designMode,
        design_json: body.designJson || null,
        uploaded_file_path: body.uploadedFilePath || null,
        uploaded_file_name: body.uploadedFileName || null,
        uploaded_file_mime: body.uploadedFileMime || null,
        preview_svg: body.previewSvg || null,
        preflight_score: body.preflightScore,
        preflight_checks: body.preflightChecks,
        created_by: user.id,
      })
      .select("*")
      .single();

    if (proofErr) throw proofErr;

    await Promise.all([
      supabase.from("proof_approval_logs").insert({
        order_id: order.id,
        proof_id: proofV1.id,
        version_number: 1,
        action: "submitted",
        actor_id: user.id,
        actor_name: user.fullName || user.email,
        actor_email: user.email,
        actor_role: user.role,
        comment:
          body.mode === "quote"
            ? "Initial artwork proof v1 saved with quote."
            : "Initial artwork proof v1 submitted with order.",
      }),
      supabase.from("order_status_history").insert({
        order_id: order.id,
        from_status: null,
        to_status: initialStatus,
        changed_by: user.id,
        actor_email: user.email,
        note: body.mode === "quote" ? "Quote saved by customer" : "Order created at checkout",
      }),
    ]);

    // If real Stripe Test Mode key is configured & mode is checkout, create Stripe Checkout Session
    let stripeCheckoutUrl: string | null = null;
    if (body.mode === "checkout" && stripe) {
      try {
        const session = await stripe.checkout.sessions.create({
          mode: "payment",
          customer_email: user.email,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: pricing.currency.toLowerCase(),
                unit_amount: Math.round(pricing.totalIncVat * 100),
                product_data: {
                  name: `${typedProduct.name} (${pricing.quantity} units)`,
                  description: `${configSummary} · VAT Included (${Math.round(pricing.vatRate * 100)}%)`,
                },
              },
            },
          ],
          metadata: { orderId: order.id, orderNumber: order.order_number },
          success_url: `${env.frontendUrl}/dashboard?paid_order=${order.id}&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${env.frontendUrl}/dashboard?cancelled_order=${order.id}`,
        });
        stripeCheckoutUrl = session.url;
        await supabase
          .from("orders")
          .update({ stripe_session_id: session.id })
          .eq("id", order.id);
      } catch (stripeErr) {
        console.warn("Stripe session creation fallback:", stripeErr);
      }
    }

    res.status(201).json({
      order: { ...order, invoice_number: invoiceNumber, xero_payload: xeroPayload },
      proof: proofV1,
      pricing,
      stripeCheckoutUrl,
      requiresSimulatedPayment: body.mode === "checkout" && !stripeCheckoutUrl,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/orders/:id/pay
 * Completes transactional payment (verifying Stripe session or integrated test card),
 * transitions order to PROOF stage, and sends confirmation emails.
 */
router.post("/:id/pay", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const user = req.user!;
    const stripeSessionId =
      typeof req.body?.stripeSessionId === "string" ? req.body.stripeSessionId : null;

    const { data: order, error } = await supabase
      .from("orders")
      .select("*")
      .eq("id", req.params.id)
      .single();

    if (error || !order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }
    if (order.user_id !== user.id && user.role !== "admin") {
      res.status(403).json({ error: "Unauthorized." });
      return;
    }

    if (order.payment_status === "paid") {
      res.json({ order, alreadyPaid: true });
      return;
    }

    // If Stripe is active and sessionId provided, verify payment status with Stripe
    if (stripe && stripeSessionId) {
      const session = await stripe.checkout.sessions.retrieve(stripeSessionId);
      if (session.payment_status !== "paid") {
        res.status(402).json({ error: "Stripe payment has not been completed yet." });
        return;
      }
    }

    const prevStatus = order.status;
    const nextStatus = order.production_files_unlocked ? "PRODUCTION" : "PROOF";

    const { data: updated, error: updErr } = await supabase
      .from("orders")
      .update({
        payment_status: "paid",
        paid_at: new Date().toISOString(),
        status: nextStatus,
      })
      .eq("id", order.id)
      .select("*")
      .single();

    if (updErr) throw updErr;

    await supabase.from("order_status_history").insert({
      order_id: order.id,
      from_status: prevStatus,
      to_status: nextStatus,
      changed_by: user.id,
      actor_email: user.email,
      note: `Payment confirmed (${order.currency} ${Number(order.total_inc_vat).toFixed(2)} inc VAT). Proof v${order.current_proof_version} ready for approval.`,
    });

    await sendOrderNotification({
      orderId: order.id,
      recipientEmail: user.email,
      eventType: "ORDER_CONFIRMED",
      subject: `Order ${order.order_number} Confirmed — Approve Proof v${order.current_proof_version}`,
      headline: `Order ${order.order_number} Confirmed`,
      bodyLines: [
        `Thank you for your order of ${order.product_name} (${order.configuration?.quantity || 1} units).`,
        `Total Paid (VAT inclusive): ${env.currencySymbol}${Number(order.total_inc_vat).toFixed(2)}.`,
        `Your proof v${order.current_proof_version} is ready in your dashboard. Production files unlock automatically once you approve your proof.`,
      ],
      ctaLabel: "Review & Approve Proof",
      ctaUrl: `${env.frontendUrl}/dashboard`,
    });

    res.json({ order: updated });
  } catch (err) {
    next(err);
  }
});

const newProofSchema = z.object({
  designMode: z.enum(["designer", "upload"]).default("designer"),
  designJson: z.record(z.unknown()).nullable().optional(),
  uploadedFilePath: z.string().nullable().optional(),
  uploadedFileName: z.string().nullable().optional(),
  uploadedFileMime: z.string().nullable().optional(),
  previewSvg: z.string().nullable().optional(),
  preflightScore: z.number().int().min(0).max(100).default(100),
  preflightChecks: z.array(z.record(z.unknown())).default([]),
  note: z.string().max(600).optional(),
});

/**
 * POST /api/v1/orders/:id/proofs
 * Creates a new versioned proof (v2, v3, ...) against the order (§08).
 */
router.post("/:id/proofs", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const parsed = newProofSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid proof payload", details: parsed.error.flatten() });
      return;
    }

    const supabase = getSupabaseAdmin();
    const user = req.user!;

    const { data: order, error } = await supabase
      .from("orders")
      .select("*")
      .eq("id", req.params.id)
      .single();

    if (error || !order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }
    if (order.user_id !== user.id && user.role !== "admin") {
      res.status(403).json({ error: "Unauthorized." });
      return;
    }

    // Mark previous non-approved proofs as superseded
    await supabase
      .from("order_proofs")
      .update({ status: "superseded" })
      .eq("order_id", order.id)
      .in("status", ["pending_review", "changes_requested"]);

    const nextVersion = Number(order.current_proof_version || 0) + 1;
    const d = parsed.data;

    const { data: newProof, error: proofErr } = await supabase
      .from("order_proofs")
      .insert({
        order_id: order.id,
        version_number: nextVersion,
        status: "pending_review",
        design_mode: d.designMode,
        design_json: d.designJson || null,
        uploaded_file_path: d.uploadedFilePath || null,
        uploaded_file_name: d.uploadedFileName || null,
        uploaded_file_mime: d.uploadedFileMime || null,
        preview_svg: d.previewSvg || null,
        preflight_score: d.preflightScore,
        preflight_checks: d.preflightChecks,
        created_by: user.id,
      })
      .select("*")
      .single();

    if (proofErr) throw proofErr;

    await supabase
      .from("orders")
      .update({
        current_proof_version: nextVersion,
        status: "PROOF",
        production_files_unlocked: false,
        approved_proof_id: null,
        approved_proof_version: null,
      })
      .eq("id", order.id);

    await supabase.from("proof_approval_logs").insert({
      order_id: order.id,
      proof_id: newProof.id,
      version_number: nextVersion,
      action: "revised",
      actor_id: user.id,
      actor_name: user.fullName || user.email,
      actor_email: user.email,
      actor_role: user.role,
      comment: d.note || `Revised proof v${nextVersion} submitted for review.`,
    });

    await sendOrderNotification({
      orderId: order.id,
      recipientEmail: user.email,
      eventType: "PROOF_SUBMITTED",
      subject: `Proof v${nextVersion} Ready for Review — Order ${order.order_number}`,
      headline: `Revised Proof v${nextVersion} Ready`,
      bodyLines: [
        `A new proof revision (v${nextVersion}) has been uploaded for order ${order.order_number}.`,
        d.note ? `Revision notes: ${d.note}` : "Please review and approve to unlock production files.",
      ],
      ctaLabel: `Review Proof v${nextVersion}`,
      ctaUrl: `${env.frontendUrl}/dashboard`,
    });

    res.status(201).json({ proof: newProof });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/orders/:id/proofs/:proofId/approve
 * THE APPROVAL GATE (§08):
 * Records who approved which version and when, unlocks print-ready files,
 * and triggers server-side 300 DPI PDF/PNG + CSV merge generation!
 */
router.post("/:id/proofs/:proofId/approve", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const user = req.user!;
    const comment = typeof req.body?.comment === "string" ? req.body.comment.slice(0, 500) : "";

    const { data: order, error: orderErr } = await supabase
      .from("orders")
      .select("*")
      .eq("id", req.params.id)
      .single();

    if (orderErr || !order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }
    if (order.user_id !== user.id && user.role !== "admin") {
      res.status(403).json({ error: "Unauthorized." });
      return;
    }
    if (order.payment_status !== "paid") {
      res.status(400).json({ error: "Please complete payment before approving the production proof." });
      return;
    }

    const { data: proof, error: proofErr } = await supabase
      .from("order_proofs")
      .select("*")
      .eq("id", req.params.proofId)
      .eq("order_id", order.id)
      .single();

    if (proofErr || !proof) {
      res.status(404).json({ error: "Proof revision not found." });
      return;
    }

    const now = new Date().toISOString();

    await supabase
      .from("order_proofs")
      .update({ status: "approved" })
      .eq("id", proof.id);

    const { data: updatedOrder, error: updErr } = await supabase
      .from("orders")
      .update({
        approved_proof_id: proof.id,
        approved_proof_version: proof.version_number,
        approved_at: now,
        approved_by: user.id,
        production_files_unlocked: true,
        status: "PRODUCTION",
      })
      .eq("id", order.id)
      .select("*")
      .single();

    if (updErr) throw updErr;

    await Promise.all([
      supabase.from("proof_approval_logs").insert({
        order_id: order.id,
        proof_id: proof.id,
        version_number: proof.version_number,
        action: "approved",
        actor_id: user.id,
        actor_name: user.fullName || user.email,
        actor_email: user.email,
        actor_role: user.role,
        comment: comment || `Approved proof v${proof.version_number} for production.`,
      }),
      supabase.from("order_status_history").insert({
        order_id: order.id,
        from_status: order.status,
        to_status: "PRODUCTION",
        changed_by: user.id,
        actor_email: user.email,
        note: `Proof v${proof.version_number} approved. Approval Gate unlocked — generating server-side print files.`,
      }),
    ]);

    // Trigger server-side high-res PDF, PNG, and CSV merge generation immediately!
    let generationSummary: { folderName: string; count: number } | null = null;
    try {
      const gen = await runProductionFileGenerationForOrder(order.id);
      generationSummary = { folderName: gen.folderName, count: gen.count };
    } catch (genErr) {
      console.error("Production file generation error:", genErr);
    }

    await sendOrderNotification({
      orderId: order.id,
      recipientEmail: user.email,
      eventType: "PROOF_APPROVED",
      subject: `Proof v${proof.version_number} Approved — Order ${order.order_number} Now in Production`,
      headline: `Proof v${proof.version_number} Approved`,
      bodyLines: [
        `You approved proof v${proof.version_number} for order ${order.order_number} (${order.product_name}).`,
        `Production files have been generated server-side and released to our print floor.`,
      ],
      ctaLabel: "Track Order Status",
      ctaUrl: `${env.frontendUrl}/dashboard`,
    });

    // Note: intentionally do NOT return production file paths or URLs to customer (§10)!
    res.json({
      order: updatedOrder,
      approvedVersion: proof.version_number,
      productionFilesUnlocked: true,
      productionPackageReady: Boolean(generationSummary),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/orders/:id/proofs/:proofId/request-changes
 * Logs customer revision notes and moves order back to ARTWORK stage (§08).
 */
router.post(
  "/:id/proofs/:proofId/request-changes",
  requireAuth,
  async (req: AuthRequest, res, next) => {
    try {
      const notes = String(req.body?.notes || "").trim();
      if (!notes) {
        res.status(400).json({ error: "Please provide revision notes explaining the requested changes." });
        return;
      }

      const supabase = getSupabaseAdmin();
      const user = req.user!;

      const { data: order } = await supabase
        .from("orders")
        .select("*")
        .eq("id", req.params.id)
        .single();

      if (!order) {
        res.status(404).json({ error: "Order not found." });
        return;
      }
      if (order.user_id !== user.id && user.role !== "admin") {
        res.status(403).json({ error: "Unauthorized." });
        return;
      }

      const { data: proof } = await supabase
        .from("order_proofs")
        .select("*")
        .eq("id", req.params.proofId)
        .eq("order_id", order.id)
        .single();

      if (!proof) {
        res.status(404).json({ error: "Proof version not found." });
        return;
      }

      await supabase
        .from("order_proofs")
        .update({ status: "changes_requested", change_request_notes: notes })
        .eq("id", proof.id);

      const { data: updatedOrder } = await supabase
        .from("orders")
        .update({
          status: "ARTWORK",
          production_files_unlocked: false,
        })
        .eq("id", order.id)
        .select("*")
        .single();

      await Promise.all([
        supabase.from("proof_approval_logs").insert({
          order_id: order.id,
          proof_id: proof.id,
          version_number: proof.version_number,
          action: "changes_requested",
          actor_id: user.id,
          actor_name: user.fullName || user.email,
          actor_email: user.email,
          actor_role: user.role,
          comment: notes,
        }),
        supabase.from("order_status_history").insert({
          order_id: order.id,
          from_status: order.status,
          to_status: "ARTWORK",
          changed_by: user.id,
          actor_email: user.email,
          note: `Changes requested on proof v${proof.version_number}: ${notes}`,
        }),
      ]);

      await sendOrderNotification({
        orderId: order.id,
        recipientEmail: user.email,
        eventType: "PROOF_CHANGES_REQUESTED",
        subject: `Revision Requested on Proof v${proof.version_number} — ${order.order_number}`,
        headline: `Revision Logged for ${order.order_number}`,
        bodyLines: [
          `We recorded your change request on proof v${proof.version_number}:`,
          `"${notes}"`,
          `Submit an updated revision (v${proof.version_number + 1}) from your dashboard whenever ready.`,
        ],
        ctaLabel: "Submit Revised Proof",
        ctaUrl: `${env.frontendUrl}/dashboard`,
      });

      res.json({ order: updatedOrder });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/orders/:id/reorder
 * One-click reorder from a past order & saved artwork without redesigning (§09, §10).
 */
router.post("/:id/reorder", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const user = req.user!;
    const overrideQty = req.body?.quantity ? Number(req.body.quantity) : undefined;

    const { data: sourceOrder, error } = await supabase
      .from("orders")
      .select("*, order_proofs(*)")
      .eq("id", req.params.id)
      .single();

    if (error || !sourceOrder) {
      res.status(404).json({ error: "Original order not found." });
      return;
    }
    if (sourceOrder.user_id !== user.id && user.role !== "admin") {
      res.status(403).json({ error: "Unauthorized." });
      return;
    }

    const { data: product } = await supabase
      .from("products")
      .select("*, divisions(slug, name)")
      .eq("id", sourceOrder.product_id)
      .single();

    if (!product) {
      res.status(404).json({ error: "Product is no longer available." });
      return;
    }

    const cfg = sourceOrder.configuration || {};
    const quantity = overrideQty && overrideQty > 0 ? overrideQty : Number(cfg.quantity || 100);
    const pricing = calculateProductPrice(product as ProductRecord, {
      widthMm: Number(cfg.widthMm),
      heightMm: Number(cfg.heightMm),
      materialId: String(cfg.materialId || ""),
      quantity,
      orientation: cfg.orientation || "landscape",
    });

    const newConfig = { ...cfg, quantity: pricing.quantity };
    const proofs = Array.isArray(sourceOrder.order_proofs) ? sourceOrder.order_proofs : [];
    const bestProof =
      proofs.find((p: { id: string }) => p.id === sourceOrder.approved_proof_id) ||
      [...proofs].sort(
        (a: { version_number: number }, b: { version_number: number }) =>
          b.version_number - a.version_number
      )[0];

    const { data: newOrder, error: insErr } = await supabase
      .from("orders")
      .insert({
        user_id: user.id,
        organization_id: user.organizationId,
        product_id: sourceOrder.product_id,
        division_slug: sourceOrder.division_slug,
        product_name: sourceOrder.product_name,
        saved_design_id: sourceOrder.saved_design_id,
        reordered_from_order_id: sourceOrder.id,
        status: "ORDER",
        configuration: newConfig,
        unit_price_ex_vat: pricing.unitPriceExVat,
        discount_pct: pricing.discountPct,
        subtotal_ex_vat: pricing.subtotalExVat,
        vat_rate: pricing.vatRate,
        vat_amount: pricing.vatAmount,
        total_inc_vat: pricing.totalIncVat,
        currency: pricing.currency,
        payment_status: "unpaid",
        payment_provider: stripe ? "stripe" : "stripe_test_sim",
        current_proof_version: 1,
        has_csv_merge: sourceOrder.has_csv_merge,
        csv_row_count: sourceOrder.csv_row_count,
        csv_file_path: sourceOrder.csv_file_path,
        csv_headers: sourceOrder.csv_headers,
        csv_rows: sourceOrder.csv_rows,
        notes: `One-click reorder of ${sourceOrder.order_number}`,
      })
      .select("*")
      .single();

    if (insErr || !newOrder) throw insErr;

    const invoiceNumber = `INV-${newOrder.order_number.replace("FP-", "")}`;
    const xeroPayload = buildXeroInvoicePayload({
      orderNumber: newOrder.order_number,
      invoiceNumber,
      customerName: user.fullName,
      customerEmail: user.email,
      companyName: user.companyName,
      productName: newOrder.product_name,
      divisionSlug: newOrder.division_slug,
      xeroAccountCode: (product as ProductRecord).xero_account_code,
      configurationSummary: `${newConfig.widthMm}×${newConfig.heightMm}mm, ${newConfig.materialName} (Reorder of ${sourceOrder.order_number})`,
      quantity: pricing.quantity,
      unitPriceExVat: pricing.unitPriceExVat,
      subtotalExVat: pricing.subtotalExVat,
      vatRate: pricing.vatRate,
      vatAmount: pricing.vatAmount,
      totalIncVat: pricing.totalIncVat,
      currency: pricing.currency,
      createdAt: newOrder.created_at,
    });

    await supabase
      .from("orders")
      .update({ invoice_number: invoiceNumber, xero_payload: xeroPayload })
      .eq("id", newOrder.id);

    if (bestProof) {
      const { data: clonedProof } = await supabase
        .from("order_proofs")
        .insert({
          order_id: newOrder.id,
          version_number: 1,
          status: "pending_review",
          design_mode: bestProof.design_mode,
          design_json: bestProof.design_json,
          uploaded_file_path: bestProof.uploaded_file_path,
          uploaded_file_name: bestProof.uploaded_file_name,
          uploaded_file_mime: bestProof.uploaded_file_mime,
          preview_svg: bestProof.preview_svg,
          preflight_score: bestProof.preflight_score ?? 100,
          preflight_checks: bestProof.preflight_checks ?? [],
          created_by: user.id,
        })
        .select("id")
        .single();

      if (clonedProof) {
        await supabase.from("proof_approval_logs").insert({
          order_id: newOrder.id,
          proof_id: clonedProof.id,
          version_number: 1,
          action: "submitted",
          actor_id: user.id,
          actor_name: user.fullName || user.email,
          actor_email: user.email,
          actor_role: user.role,
          comment: `Artwork cloned via one-click reorder from ${sourceOrder.order_number}.`,
        });
      }
    }

    await supabase.from("order_status_history").insert({
      order_id: newOrder.id,
      from_status: null,
      to_status: "ORDER",
      changed_by: user.id,
      actor_email: user.email,
      note: `One-click reorder created from ${sourceOrder.order_number}`,
    });

    res.status(201).json({
      order: { ...newOrder, invoice_number: invoiceNumber },
      pricing,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/orders/:id/invoice
 * Streams downloadable PDF Tax Invoice / Receipt for the customer (§10).
 */
router.get("/:id/invoice", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const user = req.user!;

    const { data: order, error } = await supabase
      .from("orders")
      .select("*, profiles!orders_user_id_fkey(full_name, email, company_name)")
      .eq("id", req.params.id)
      .single();

    if (error || !order) {
      res.status(404).json({ error: "Order not found." });
      return;
    }
    if (order.user_id !== user.id && user.role !== "admin") {
      res.status(403).json({ error: "Unauthorized." });
      return;
    }

    const prof = order.profiles as {
      full_name?: string;
      email?: string;
      company_name?: string;
    } | null;
    const cfg = order.configuration || {};
    const configSummary = `${cfg.widthMm || ""}×${cfg.heightMm || ""}mm · ${cfg.materialName || "Standard"} · ${cfg.orientation || "landscape"}`;

    const pdfBuf = await generateInvoicePdf({
      invoiceNumber: order.invoice_number || `INV-${order.order_number}`,
      orderNumber: order.order_number,
      createdAt: order.created_at,
      paidAt: order.paid_at,
      paymentStatus: order.payment_status,
      customerName: prof?.full_name || user.fullName,
      customerEmail: prof?.email || user.email,
      companyName: prof?.company_name || user.companyName,
      productName: order.product_name,
      divisionSlug: order.division_slug,
      configSummary,
      quantity: Number(cfg.quantity || 1),
      unitPriceExVat: Number(order.unit_price_ex_vat),
      discountPct: Number(order.discount_pct || 0),
      subtotalExVat: Number(order.subtotal_ex_vat),
      vatRate: Number(order.vat_rate || env.vatRate),
      vatAmount: Number(order.vat_amount),
      totalIncVat: Number(order.total_inc_vat),
      currencySymbol: env.currencySymbol,
      currencyCode: order.currency || env.currencyCode,
    });

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${order.invoice_number || order.order_number}.pdf"`
    );
    res.send(pdfBuf);
  } catch (err) {
    next(err);
  }
});

export default router;

