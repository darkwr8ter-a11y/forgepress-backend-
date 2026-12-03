-- =============================================================================
-- ForgePress Web-to-Print Platform — Complete Supabase PostgreSQL Schema
-- Covers: RBAC, 6 Parameter-Driven Divisions, Templates + Placeholder Fitting,
-- Live Pricing & Xero-Ready Orders, Proof Versioning & Approval Gate,
-- Server-Side Production Files (Admin-Only), Saved Designs, and Email Logs.
-- =============================================================================

-- Enable UUID generation
create extension if not exists "pgcrypto";

-- =============================================================================
-- 1. ORGANIZATIONS (Scalability: corporate / multi-account B2B ready)
-- =============================================================================
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  vat_number text,
  billing_email text,
  xero_contact_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- =============================================================================
-- 2. PROFILES (1:1 with auth.users, strict role separation)
-- =============================================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  company_name text default '',
  phone text default '',
  billing_address jsonb not null default '{"line1":"","city":"","postal_code":"","country":"United Kingdom"}'::jsonb,
  role text not null default 'customer' check (role in ('customer', 'admin')),
  organization_id uuid references public.organizations(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_role on public.profiles(role);
create index if not exists idx_profiles_email on public.profiles(email);

-- Helper function to check admin role without RLS recursion
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- Trigger: auto-create profile on auth.users signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, company_name, role)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, ''), '@', 1)),
    coalesce(new.raw_user_meta_data->>'company_name', ''),
    'customer'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Generic updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- =============================================================================
-- 3. DIVISIONS (6 Print Divisions — DB-driven so new divisions need zero rework)
-- =============================================================================
create table if not exists public.divisions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  short_name text not null,
  tagline text not null,
  description text not null,
  icon_key text not null,
  accent_hex text not null default '#D9532F',
  sort_order int not null default 0,
  is_active boolean not null default true,
  hero_specs jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- =============================================================================
-- 4. PRODUCTS (Parameter-driven logic — NOT one SKU per dimension)
-- =============================================================================
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  division_id uuid not null references public.divisions(id) on delete cascade,
  slug text not null unique,
  name text not null,
  subtitle text not null default '',
  description text not null,
  xero_account_code text not null default '200',
  -- Dynamic sizing bounds (mm)
  min_width_mm numeric(7,2) not null default 20,
  max_width_mm numeric(7,2) not null default 500,
  min_height_mm numeric(7,2) not null default 20,
  max_height_mm numeric(7,2) not null default 500,
  default_width_mm numeric(7,2) not null default 100,
  default_height_mm numeric(7,2) not null default 100,
  size_presets jsonb not null default '[]'::jsonb,
  -- Materials & orientation
  materials jsonb not null default '[]'::jsonb,
  orientations text[] not null default array['landscape', 'portrait', 'square'],
  -- Pricing & volume discounts
  base_setup_fee numeric(10,2) not null default 8.00,
  base_unit_rate numeric(10,4) not null default 0.3500,
  area_rate_per_cm2 numeric(10,5) not null default 0.00450,
  min_quantity int not null default 1,
  max_quantity int not null default 50000,
  quantity_presets int[] not null default array[25, 50, 100, 250, 500, 1000],
  volume_tiers jsonb not null default '[{"minQty":100,"discountPct":10,"label":"100+ units"},{"minQty":250,"discountPct":18,"label":"250+ units"},{"minQty":500,"discountPct":26,"label":"500+ units"},{"minQty":1000,"discountPct":35,"label":"1,000+ units"}]'::jsonb,
  -- Production output specs
  bleed_mm numeric(5,2) not null default 3.00,
  safe_margin_mm numeric(5,2) not null default 5.00,
  dpi int not null default 300,
  supports_csv_merge boolean not null default false,
  lead_time_days int not null default 3,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_division on public.products(division_id);
create trigger trg_products_updated_at before update on public.products
  for each row execute procedure public.set_updated_at();

-- =============================================================================
-- 5. TEMPLATES (Constrained print zones + per-placeholder fitting rules)
-- =============================================================================
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  name text not null,
  description text not null default '',
  category_tag text not null default 'Standard',
  canvas_config jsonb not null default '{"backgroundColor":"#FFFFFF","accentColor":"#1A302A","shape":"rect","cornerRadiusMm":4}'::jsonb,
  placeholders jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_templates_product on public.templates(product_id);
create trigger trg_templates_updated_at before update on public.templates
  for each row execute procedure public.set_updated_at();

-- =============================================================================
-- 6. GALLERY ITEMS (Real-work showcase organized by product division)
-- =============================================================================
create table if not exists public.gallery_items (
  id uuid primary key default gen_random_uuid(),
  division_id uuid not null references public.divisions(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  title text not null,
  client_type text not null,
  specs_summary text not null,
  dimensions_label text not null,
  material_label text not null,
  quantity_label text not null,
  visual_config jsonb not null default '{}'::jsonb,
  featured boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_gallery_division on public.gallery_items(division_id);

-- =============================================================================
-- 7. SAVED DESIGNS (Customer reusable artwork + preflight readiness score)
-- =============================================================================
create table if not exists public.saved_designs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  template_id uuid references public.templates(id) on delete set null,
  name text not null,
  configuration jsonb not null,
  design_mode text not null default 'designer' check (design_mode in ('designer', 'upload')),
  design_json jsonb,
  uploaded_file_path text,
  uploaded_file_name text,
  uploaded_file_mime text,
  preview_svg text,
  preflight_score int not null default 100 check (preflight_score >= 0 and preflight_score <= 100),
  preflight_checks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_saved_designs_user on public.saved_designs(user_id);
create trigger trg_saved_designs_updated_at before update on public.saved_designs
  for each row execute procedure public.set_updated_at();

-- =============================================================================
-- 8. ORDERS (Transactional orders, 6-stage pipeline, Approval Gate, Xero shape)
-- =============================================================================
create sequence if not exists public.order_number_seq start 1001;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default ('FP-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.order_number_seq')::text, 4, '0')),
  invoice_number text unique,
  user_id uuid not null references public.profiles(id) on delete cascade,
  organization_id uuid references public.organizations(id) on delete set null,
  product_id uuid not null references public.products(id) on delete restrict,
  division_slug text not null,
  product_name text not null,
  saved_design_id uuid references public.saved_designs(id) on delete set null,
  reordered_from_order_id uuid references public.orders(id) on delete set null,
  -- 6-stage internal production pipeline
  status text not null default 'ORDER' check (status in ('QUOTE', 'ORDER', 'ARTWORK', 'PROOF', 'PRODUCTION', 'COMPLETED')),
  -- Snapshot of configuration at order time
  configuration jsonb not null,
  -- Pricing & VAT snapshot
  unit_price_ex_vat numeric(10,4) not null,
  discount_pct numeric(5,2) not null default 0,
  subtotal_ex_vat numeric(10,2) not null,
  vat_rate numeric(5,4) not null default 0.2000,
  vat_amount numeric(10,2) not null,
  total_inc_vat numeric(10,2) not null,
  currency text not null default 'GBP',
  -- Payment capture
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid', 'refunded')),
  payment_provider text not null default 'stripe_test',
  stripe_session_id text,
  paid_at timestamptz,
  -- Proof versioning & Approval Gate
  current_proof_version int not null default 0,
  approved_proof_id uuid,
  approved_proof_version int,
  approved_at timestamptz,
  approved_by uuid references public.profiles(id) on delete set null,
  production_files_unlocked boolean not null default false,
  -- CSV Variable-data merge metadata
  has_csv_merge boolean not null default false,
  csv_row_count int not null default 0,
  csv_file_path text,
  csv_headers text[],
  csv_rows jsonb,
  output_folder_name text,
  -- Xero-ready accounting structure
  xero_payload jsonb,
  accounting_sync_status text not null default 'ready' check (accounting_sync_status in ('ready', 'exported', 'synced')),
  -- Archive & notes
  archived_at timestamptz,
  notes text default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_orders_user on public.orders(user_id);
create index if not exists idx_orders_status on public.orders(status);
create index if not exists idx_orders_division on public.orders(division_slug);
create index if not exists idx_orders_created_at on public.orders(created_at desc);
create trigger trg_orders_updated_at before update on public.orders
  for each row execute procedure public.set_updated_at();

-- =============================================================================
-- 9. ORDER PROOFS (Immutable v1, v2, v3... revisions per order)
-- =============================================================================
create table if not exists public.order_proofs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  version_number int not null,
  status text not null default 'pending_review' check (status in ('pending_review', 'changes_requested', 'approved', 'superseded')),
  design_mode text not null default 'designer' check (design_mode in ('designer', 'upload')),
  design_json jsonb,
  uploaded_file_path text,
  uploaded_file_name text,
  uploaded_file_mime text,
  preview_svg text,
  preflight_score int not null default 100,
  preflight_checks jsonb not null default '[]'::jsonb,
  change_request_notes text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique(order_id, version_number)
);

create index if not exists idx_order_proofs_order on public.order_proofs(order_id);

-- =============================================================================
-- 10. PROOF APPROVAL LOGS (Who approved/revised which version & when)
-- =============================================================================
create table if not exists public.proof_approval_logs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  proof_id uuid not null references public.order_proofs(id) on delete cascade,
  version_number int not null,
  action text not null check (action in ('submitted', 'approved', 'changes_requested', 'revised')),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_name text not null,
  actor_email text not null,
  actor_role text not null,
  comment text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_proof_logs_order on public.proof_approval_logs(order_id);

-- =============================================================================
-- 11. PRODUCTION FILES (STRICTLY ADMIN ONLY — NEVER visible to customers!)
-- =============================================================================
create table if not exists public.production_files (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  proof_version int not null,
  folder_name text not null,
  file_name text not null,
  file_type text not null check (file_type in ('pdf', 'png', 'csv_row_pdf', 'csv_row_png', 'csv_zip')),
  storage_path text not null,
  file_size_bytes bigint not null default 0,
  dpi int not null default 300,
  bleed_mm numeric(5,2) not null default 3.00,
  csv_row_index int,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_production_files_order on public.production_files(order_id);

-- =============================================================================
-- 12. ORDER STATUS HISTORY (Pipeline audit trail)
-- =============================================================================
create table if not exists public.order_status_history (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  from_status text,
  to_status text not null,
  changed_by uuid references public.profiles(id) on delete set null,
  actor_email text,
  note text default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_order_history_order on public.order_status_history(order_id);

-- =============================================================================
-- 13. EMAIL LOGS (Notification audit trail + Resend delivery records)
-- =============================================================================
create table if not exists public.email_logs (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete set null,
  recipient_email text not null,
  event_type text not null,
  subject text not null,
  body_preview text not null default '',
  provider text not null default 'resend',
  provider_message_id text,
  status text not null default 'logged_only' check (status in ('sent', 'logged_only', 'failed')),
  created_at timestamptz not null default now()
);

create index if not exists idx_email_logs_order on public.email_logs(order_id);

-- =============================================================================
-- 14. ROW LEVEL SECURITY (RLS) POLICIES — STRICT ROLE SEPARATION
-- =============================================================================
alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.divisions enable row level security;
alter table public.products enable row level security;
alter table public.templates enable row level security;
alter table public.gallery_items enable row level security;
alter table public.saved_designs enable row level security;
alter table public.orders enable row level security;
alter table public.order_proofs enable row level security;
alter table public.proof_approval_logs enable row level security;
alter table public.production_files enable row level security;
alter table public.order_status_history enable row level security;
alter table public.email_logs enable row level security;

-- Public catalogue reads (Public Visitor + Customer + Admin)
create policy "Public read active divisions" on public.divisions
  for select using (is_active = true or public.is_admin());
create policy "Admin manage divisions" on public.divisions
  for all using (public.is_admin());

create policy "Public read active products" on public.products
  for select using (is_active = true or public.is_admin());
create policy "Admin manage products" on public.products
  for all using (public.is_admin());

create policy "Public read active templates" on public.templates
  for select using (is_active = true or public.is_admin());
create policy "Admin manage templates" on public.templates
  for all using (public.is_admin());

create policy "Public read gallery items" on public.gallery_items
  for select using (true);
create policy "Admin manage gallery items" on public.gallery_items
  for all using (public.is_admin());

-- Profiles: own profile or admin
create policy "Users view own profile" on public.profiles
  for select using (auth.uid() = id or public.is_admin());
create policy "Users update own profile" on public.profiles
  for update using (auth.uid() = id)
  with check (auth.uid() = id and role = (select p.role from public.profiles p where p.id = auth.uid()));
create policy "Admin manage profiles" on public.profiles
  for all using (public.is_admin());

-- Organizations: admin or member
create policy "Members view own org" on public.organizations
  for select using (
    public.is_admin() or id = (select organization_id from public.profiles where id = auth.uid())
  );
create policy "Admin manage orgs" on public.organizations
  for all using (public.is_admin());

-- Saved designs: strict owner isolation + admin
create policy "Customers manage own designs" on public.saved_designs
  for all using (auth.uid() = user_id or public.is_admin())
  with check (auth.uid() = user_id or public.is_admin());

-- Orders: strict owner isolation + admin
create policy "Customers view own orders" on public.orders
  for select using (auth.uid() = user_id or public.is_admin());
create policy "Customers insert own orders" on public.orders
  for insert with check (auth.uid() = user_id or public.is_admin());
create policy "Admin manage all orders" on public.orders
  for all using (public.is_admin());

-- Order proofs: visible to order owner or admin
create policy "Customers view own order proofs" on public.order_proofs
  for select using (
    public.is_admin() or exists (
      select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()
    )
  );
create policy "Admin manage order proofs" on public.order_proofs
  for all using (public.is_admin());

-- Proof approval logs: visible to order owner or admin
create policy "Customers view own proof logs" on public.proof_approval_logs
  for select using (
    public.is_admin() or exists (
      select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()
    )
  );
create policy "Admin manage proof logs" on public.proof_approval_logs
  for all using (public.is_admin());

-- Order status history: visible to order owner or admin
create policy "Customers view own status history" on public.order_status_history
  for select using (
    public.is_admin() or exists (
      select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()
    )
  );
create policy "Admin manage status history" on public.order_status_history
  for all using (public.is_admin());

-- PRODUCTION FILES: STRICTLY ADMIN ONLY (Customers can NEVER query this table)
create policy "Admin only production files" on public.production_files
  for all using (public.is_admin())
  with check (public.is_admin());

-- Email logs: admin sees all; customer can see own notifications
create policy "Users view own email logs" on public.email_logs
  for select using (
    public.is_admin() or recipient_email = (select email from public.profiles where id = auth.uid())
  );
create policy "Admin manage email logs" on public.email_logs
  for all using (public.is_admin());

-- =============================================================================
-- 15. SUPABASE STORAGE BUCKETS (Private buckets with strict role policies)
-- =============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'customer-uploads',
    'customer-uploads',
    false,
    26214400, -- 25 MB
    array['image/png', 'image/jpeg', 'image/svg+xml', 'application/pdf', 'application/postscript', 'application/illustrator', 'text/csv', 'text/plain', 'application/octet-stream']
  ),
  (
    'production-files',
    'production-files',
    false,
    52428800, -- 50 MB
    array['application/pdf', 'image/png', 'application/zip']
  )
on conflict (id) do nothing;

-- Storage RLS: customer-uploads scoped to auth.uid() prefix; production-files STRICTLY admin-only
drop policy if exists "Customer upload own folder" on storage.objects;
create policy "Customer upload own folder" on storage.objects
  for all using (
    bucket_id = 'customer-uploads'
    and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
  )
  with check (
    bucket_id = 'customer-uploads'
    and (public.is_admin() or (storage.foldername(name))[1] = auth.uid()::text)
  );

drop policy if exists "Admin only production bucket" on storage.objects;
create policy "Admin only production bucket" on storage.objects
  for all using (bucket_id = 'production-files' and public.is_admin())
  with check (bucket_id = 'production-files' and public.is_admin());

