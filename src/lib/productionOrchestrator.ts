import { getSupabaseAdmin } from "./supabase";
import { generateFullProductionSuite } from "./printEngine";
import { DesignDocument, OrderConfiguration } from "../types/domain";

/**
 * Generates high-resolution PDF, PNG, and per-row CSV variable-data merge outputs
 * for an order whose proof has been officially APPROVED (§07, §08).
 *
 * Enforces the Approval Gate at the database/service layer:
 * refuses to generate production files unless approved_proof_id is set.
 */
export async function runProductionFileGenerationForOrder(orderId: string) {
  const supabase = getSupabaseAdmin();

  const { data: order, error: orderErr } = await supabase
    .from("orders")
    .select("*, products(slug, name, bleed_mm, safe_margin_mm, dpi)")
    .eq("id", orderId)
    .single();

  if (orderErr || !order) {
    throw new Error("Order not found.");
  }

  if (!order.approved_proof_id || !order.production_files_unlocked) {
    throw new Error(
      "Approval Gate locked: production print files can only be generated after proof approval."
    );
  }

  const { data: proof, error: proofErr } = await supabase
    .from("order_proofs")
    .select("*")
    .eq("id", order.approved_proof_id)
    .single();

  if (proofErr || !proof) {
    throw new Error("Approved proof record not found.");
  }

  let uploadedFileBuffer: Buffer | null = null;
  if (proof.design_mode === "upload" && proof.uploaded_file_path) {
    const { data: downloaded } = await supabase.storage
      .from("customer-uploads")
      .download(proof.uploaded_file_path);
    if (downloaded) {
      const arrayBuf = await downloaded.arrayBuffer();
      uploadedFileBuffer = Buffer.from(arrayBuf);
    }
  }

  const productMeta = order.products as {
    slug?: string;
    name?: string;
    bleed_mm?: number;
    safe_margin_mm?: number;
    dpi?: number;
  } | null;

  const config: OrderConfiguration = {
    ...(order.configuration as OrderConfiguration),
    bleedMm: Number(order.configuration?.bleedMm ?? productMeta?.bleed_mm ?? 3),
    safeMarginMm: Number(order.configuration?.safeMarginMm ?? productMeta?.safe_margin_mm ?? 5),
    dpi: Number(order.configuration?.dpi ?? productMeta?.dpi ?? 300),
  };

  const productSlug = productMeta?.slug || order.division_slug || "print-job";
  const csvRows = Array.isArray(order.csv_rows)
    ? (order.csv_rows as Array<Record<string, string>>)
    : null;

  const { folderName, files } = await generateFullProductionSuite({
    orderNumber: order.order_number,
    productName: order.product_name,
    productSlug,
    proofVersion: proof.version_number,
    config,
    designMode: proof.design_mode === "upload" ? "upload" : "designer",
    design: (proof.design_json as DesignDocument | null) || null,
    uploadedFileBuffer,
    uploadedFileMime: proof.uploaded_file_mime || null,
    uploadedFileName: proof.uploaded_file_name || null,
    csvRows,
  });

  // Remove stale file rows for this order & proof version before inserting fresh outputs
  await supabase
    .from("production_files")
    .delete()
    .eq("order_id", order.id)
    .eq("proof_version", proof.version_number);

  const insertedRecords = [];

  for (const file of files) {
    const storagePath = `${folderName}/${file.fileName}`;
    const { error: uploadErr } = await supabase.storage
      .from("production-files")
      .upload(storagePath, file.buffer, {
        contentType: file.contentType,
        upsert: true,
      });

    if (uploadErr) {
      console.error(`Failed uploading production file ${storagePath}:`, uploadErr);
      continue;
    }

    const { data: rec } = await supabase
      .from("production_files")
      .insert({
        order_id: order.id,
        proof_version: proof.version_number,
        folder_name: folderName,
        file_name: file.fileName,
        file_type: file.fileType,
        storage_path: storagePath,
        file_size_bytes: file.buffer.length,
        dpi: config.dpi,
        bleed_mm: config.bleedMm,
        csv_row_index: file.csvRowIndex ?? null,
        metadata: file.metadata || {},
      })
      .select("*")
      .single();

    if (rec) insertedRecords.push(rec);
  }

  await supabase
    .from("orders")
    .update({ output_folder_name: folderName })
    .eq("id", order.id);

  return { folderName, count: insertedRecords.length, files: insertedRecords };
}

