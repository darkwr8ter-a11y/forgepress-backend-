# ForgePress Database Schema & Security Architecture

Database Engine: **Supabase PostgreSQL 15+** with **Row-Level Security (RLS)** enabled on all 13 tables and both private Storage buckets.

## Entity Overview

1. **`organizations`** — Multi-account / corporate B2B extension point (`vat_number`, `xero_contact_id`).
2. **`profiles`** — 1:1 with `auth.users` via `on_auth_user_created` trigger. Stores `role` (`customer` | `admin`), company, phone, and JSONB `billing_address`.
3. **`divisions`** — The 6 print divisions (`labels-stickers`, `race-event-numbers`, `mtb-boards`, `stamps`, `trophies`, `laser-cut-work`). DB-driven for zero-rework expansion.
4. **`products`** — Parameter-driven product logic (`min/max_width_mm`, `min/max_height_mm`, `size_presets`, `materials`, `orientations`, `base_setup_fee`, `base_unit_rate`, `area_rate_per_cm2`, `volume_tiers`, `bleed_mm`, `safe_margin_mm`, `dpi`, `supports_csv_merge`, `xero_account_code`).
5. **`templates`** — Canvas configuration (`backgroundColor`, `accentColor`, `shape`) + `placeholders` array storing per-placeholder fitting rules (`shrinkToFit`, `minFontSizePt`, `maxFontSizePt`, `trackingEm`, `minTrackingEm`, `csvColumn`).
6. **`gallery_items`** — Real-work specimen showcase linked to `divisions` and `products`.
7. **`saved_designs`** — Customer reusable artwork (`configuration`, `design_json` or uploaded file path, `preview_svg`, `preflight_score`, `preflight_checks`).
8. **`orders`** — Transactional per-order record (`order_number`, `invoice_number`, 6-stage `status`, pricing + VAT snapshot, payment capture, `approved_proof_id`, `production_files_unlocked`, CSV rows & `output_folder_name`, `xero_payload`, `archived_at`).
9. **`order_proofs`** — Immutable versioned proofs (`v1`, `v2`, ...) with `unique(order_id, version_number)`.
10. **`proof_approval_logs`** — Audit trail logging `actor_id`, `actor_name`, `actor_email`, `actor_role`, `version_number`, `action`, `comment`, and `created_at`.
11. **`production_files`** — Strictly Admin-only catalog of server-generated 300 DPI PDF, 300 DPI PNG, per-row CSV PDFs/PNGs, and ZIP batches in `OrderID_ProductType_Date_Output/`.
12. **`order_status_history`** — Stage transition audit trail across `QUOTE → ORDER → ARTWORK → PROOF → PRODUCTION → COMPLETED`.
13. **`email_logs`** — Delivery log of transactional email notifications (Resend + internal fallback).

## Strict RBAC & RLS Access Matrix

| Resource | Public Visitor | Registered Customer | Administrator |
| :--- | :---: | :---: | :---: |
| `divisions`, `products`, `templates`, `gallery_items` | Read active | Read active | Full CRUD |
| `profiles` | None | Read/Update own (role immutable) | Full CRUD |
| `saved_designs` | None | CRUD own rows only | Full CRUD |
| `orders`, `order_proofs`, `proof_approval_logs` | None | Read/Act on own rows only | Full CRUD |
| **`production_files` table** | **DENIED** | **DENIED (RLS blocked)** | **Full Access** |
| **`production-files` storage bucket** | **DENIED** | **DENIED (RLS blocked)** | **Full Access** |
| `customer-uploads` storage bucket | None | Own `user_id/*` folder only | Full Access |

