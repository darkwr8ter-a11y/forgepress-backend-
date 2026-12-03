import { Router } from "express";
import multer from "multer";
import Papa from "papaparse";
import { z } from "zod";
import { requireAuth, AuthRequest } from "../middleware/auth";
import { getSupabaseAdmin } from "../lib/supabase";

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
});

const ALLOWED_ARTWORK_EXTS = new Set(["pdf", "svg", "ai", "png", "jpg", "jpeg"]);

/**
 * GET /api/v1/designs
 * Lists all saved designs belonging strictly to the authenticated customer (§09, §10).
 */
router.get("/", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("saved_designs")
      .select("*, products(id, slug, name, divisions(slug, name, accent_hex))")
      .eq("user_id", req.user!.id)
      .order("updated_at", { ascending: false });

    if (error) throw error;
    res.json({ designs: data || [] });
  } catch (err) {
    next(err);
  }
});

const saveDesignSchema = z.object({
  productId: z.string().uuid(),
  templateId: z.string().uuid().nullable().optional(),
  name: z.string().min(1).max(140),
  configuration: z.record(z.unknown()),
  designMode: z.enum(["designer", "upload"]),
  designJson: z.record(z.unknown()).nullable().optional(),
  uploadedFilePath: z.string().nullable().optional(),
  uploadedFileName: z.string().nullable().optional(),
  uploadedFileMime: z.string().nullable().optional(),
  previewSvg: z.string().nullable().optional(),
  preflightScore: z.number().int().min(0).max(100).default(100),
  preflightChecks: z.array(z.record(z.unknown())).default([]),
});

/**
 * POST /api/v1/designs
 * Saves a design configuration + proof snapshot to the customer's account.
 */
router.post("/", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const parsed = saveDesignSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid design payload", details: parsed.error.flatten() });
      return;
    }

    const d = parsed.data;
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("saved_designs")
      .insert({
        user_id: req.user!.id,
        product_id: d.productId,
        template_id: d.templateId || null,
        name: d.name,
        configuration: d.configuration,
        design_mode: d.designMode,
        design_json: d.designJson || null,
        uploaded_file_path: d.uploadedFilePath || null,
        uploaded_file_name: d.uploadedFileName || null,
        uploaded_file_mime: d.uploadedFileMime || null,
        preview_svg: d.previewSvg || null,
        preflight_score: d.preflightScore,
        preflight_checks: d.preflightChecks,
      })
      .select("*")
      .single();

    if (error) throw error;
    res.status(201).json({ design: data });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/v1/designs/:id
 */
router.delete("/:id", requireAuth, async (req: AuthRequest, res, next) => {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("saved_designs")
      .delete()
      .eq("id", req.params.id)
      .eq("user_id", req.user!.id);

    if (error) throw error;
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/designs/upload-artwork
 * Uploads finished customer artwork (PDF, SVG, AI, PNG) into private customer-uploads bucket (§06).
 */
router.post(
  "/upload-artwork",
  requireAuth,
  upload.single("file"),
  async (req: AuthRequest, res, next) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: "No artwork file provided." });
        return;
      }

      const ext = (file.originalname.split(".").pop() || "").toLowerCase();
      if (!ALLOWED_ARTWORK_EXTS.has(ext)) {
        res.status(400).json({
          error: "Unsupported file type. Allowed formats: PDF, SVG, AI, PNG (and JPG).",
        });
        return;
      }

      const safeName = file.originalname.replace(/[^A-Za-z0-9._-]/g, "_");
      const storagePath = `${req.user!.id}/artwork/${Date.now()}_${safeName}`;
      const mime =
        ext === "ai"
          ? "application/illustrator"
          : ext === "svg"
            ? "image/svg+xml"
            : ext === "pdf"
              ? "application/pdf"
              : file.mimetype || "application/octet-stream";

      const supabase = getSupabaseAdmin();
      const { error } = await supabase.storage
        .from("customer-uploads")
        .upload(storagePath, file.buffer, { contentType: mime, upsert: false });

      if (error) throw error;

      // Return a short-lived signed URL for client preview if raster/SVG
      const { data: signed } = await supabase.storage
        .from("customer-uploads")
        .createSignedUrl(storagePath, 3600);

      res.status(201).json({
        storagePath,
        fileName: file.originalname,
        fileMime: mime,
        fileSizeBytes: file.size,
        previewUrl: signed?.signedUrl || null,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/designs/upload-csv
 * Parses and validates a CSV variable-data file server-side for race numbers & bulk jobs (§07).
 */
router.post(
  "/upload-csv",
  requireAuth,
  upload.single("file"),
  async (req: AuthRequest, res, next) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: "No CSV file provided." });
        return;
      }

      const csvText = file.buffer.toString("utf-8").trim();
      const parsed = Papa.parse<Record<string, string>>(csvText, {
        header: true,
        skipEmptyLines: true,
        transformHeader: (h) => h.trim(),
      });

      if (parsed.errors.length > 0 && parsed.data.length === 0) {
        res.status(400).json({
          error: "Could not parse CSV file. Ensure the first row contains column headers.",
          details: parsed.errors.slice(0, 3),
        });
        return;
      }

      const headers = (parsed.meta.fields || []).filter(Boolean);
      const rows = parsed.data
        .filter((row) => Object.values(row).some((v) => String(v || "").trim().length > 0))
        .slice(0, 500);

      if (headers.length === 0 || rows.length === 0) {
        res.status(400).json({ error: "CSV must include headers and at least one data row." });
        return;
      }

      const safeName = file.originalname.replace(/[^A-Za-z0-9._-]/g, "_");
      const storagePath = `${req.user!.id}/csv/${Date.now()}_${safeName}`;
      const supabase = getSupabaseAdmin();

      const { error } = await supabase.storage
        .from("customer-uploads")
        .upload(storagePath, file.buffer, { contentType: "text/csv", upsert: false });

      if (error) throw error;

      res.status(201).json({
        storagePath,
        fileName: file.originalname,
        headers,
        rowCount: rows.length,
        rows,
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;

