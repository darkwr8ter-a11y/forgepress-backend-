# ForgePress Backend API (Node.js + Express + TypeScript + Supabase)

Standalone REST API & Server-Side Production Print Engine for the **ForgePress Web-to-Print Platform** (Digital Heroes Level 2 PRD).

## Capabilities
- **Versioned REST API (`/api/v1/*`)**: Decoupled from the frontend to support web and future mobile apps (§14).
- **Parameter-Driven Pricing & VAT Engine**: Instant server-authoritative pricing by mm area, material multiplier, automatic volume discounts, and VAT (§04, §05).
- **Strict RBAC & Approval Gate**: JWT authentication via Supabase Auth + strict `customer` vs `admin` isolation + hard Approval Gate locking print files until proof approval (§03, §08, §10).
- **Server-Side Print-File & CSV Variable-Data Engine**: Generates 300 DPI PDFs (with bleed, `TrimBox`/`BleedBox`, crop marks, production slug), 300 DPI PNGs (`opentype.js` + `sharp`), and per-row CSV merge ZIP archives stored under `OrderID_ProductType_Date_Output/` (§07).
- **Accounting & Notifications**: Downloadable VAT PDF invoices, Xero ACCREC CSV/JSON export, Stripe Checkout (Test Mode + integrated fallback), and Resend email + DB `email_logs` (§05, §13).

## Database Setup (`supabase/`)
1. Run `supabase/schema.sql` in your new Supabase SQL Editor.
2. Run `supabase/seed.sql` to seed all 6 divisions, parameter-driven products, templates, and real-work gallery items.
3. See `docs/SCHEMA.md` for the full schema & RLS security matrix.

## Local Development
```bash
cp .env.example .env
# Fill SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
npm install
npm run dev
# Runs at http://localhost:4000 (Health: http://localhost:4000/health)
```

## Vercel Deployment (Standalone Repo)
1. Import this repository into your **new Vercel account** (Root Directory: `.`).
2. Add Environment Variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `FRONTEND_URL`, `CURRENCY_CODE=GBP`, `CURRENCY_SYMBOL=£`, `VAT_RATE=0.20` (plus optional `STRIPE_SECRET_KEY`, `RESEND_API_KEY`).
3. Deploy — `vercel.json` automatically routes requests to `api/index.ts`.
