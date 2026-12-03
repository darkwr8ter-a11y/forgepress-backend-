-- =============================================================================
-- ForgePress Web-to-Print Platform — Seed Data
-- 6 Print Divisions, Parameter-Driven Products, Templates (with Fitting Rules),
-- and 12 Real-Work Gallery Showcases (2 per division).
-- Idempotent: safe to re-run via ON CONFLICT DO UPDATE.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. SIX PRINT DIVISIONS
-- -----------------------------------------------------------------------------
insert into public.divisions (slug, name, short_name, tagline, description, icon_key, accent_hex, sort_order, hero_specs)
values
  (
    'labels-stickers',
    'Labels & Stickers',
    'Labels',
    'Die-cut vinyl, waterproof rolls & industrial packaging marks.',
    'Weatherproof monomeric and cast vinyl labels engineered for craft food, cosmetics, chemical drums, and retail packaging. Dynamic mm sizing with 3mm bleed and 300 DPI CMYK-ready output.',
    'Tag',
    '#D9532F',
    1,
    '["300 DPI Vector/Raster","3mm Bleed · Kiss-Cut","UV & Waterproof Vinyl"]'::jsonb
  ),
  (
    'race-event-numbers',
    'Race & Event Numbers',
    'Race Bibs',
    'Tear-proof Tyvek bibs with automated CSV variable-data merge.',
    'High-contrast marathon, trail, and triathlon race bibs printed on waterproof Tyvek. Upload a participant CSV and our server generates one print-ready file per runner with automatic shrink-to-fit naming.',
    'Hash',
    '#1A302A',
    2,
    '["Server-Side CSV Merge","Waterproof 105gsm Tyvek","Per-Row Shrink-to-Fit"]'::jsonb
  ),
  (
    'mtb-boards',
    'MTB Boards',
    'MTB Boards',
    'Rigid weatherproof handlebar number plates for enduro & XC.',
    'Impact-resistant 0.7mm polypropylene and PVC handlebar plates pre-punched for zip-tie mounting. Built for mud, rain, and high-speed timing readability with CSV rider merge support.',
    'Bike',
    '#2F584D',
    3,
    '["0.7mm Rigid Polyprop","4mm Bleed · Pre-Punched","CSV Rider Batch Output"]'::jsonb
  ),
  (
    'stamps',
    'Stamps',
    'Stamps',
    'Precision laser-engraved rubber & self-inking studio stamps.',
    'Crisp 600 DPI monochrome laser-engraved rubber dies mounted on self-inking Trodat housings or solid beechwood blocks. Ideal for packaging kraft bags, loyalty cards, and workshop marks.',
    'Stamp',
    '#8A4B2A',
    4,
    '["600 DPI Monochrome","Laser-Engraved Rubber","Self-Inking & Wood Mount"]'::jsonb
  ),
  (
    'trophies',
    'Trophies',
    'Trophies',
    'Custom engraved acrylic, anodized aluminium & timber awards.',
    'Precision UV-printed and rotary/laser-engraved awards for motorsport, corporate milestones, and endurance podiums. Supports CSV batch engraving for category winners and finishers.',
    'Trophy',
    '#B57614',
    5,
    '["UV Print & Laser Etch","10mm Cast Acrylic & Slate","Batch CSV Award Names"]'::jsonb
  ),
  (
    'laser-cut-work',
    'Laser-Cut Work',
    'Laser-Cut',
    'Architectural signage, stencils, jigs & custom fabricated parts.',
    'Tight-tolerance CO2 laser cutting and engraving on birch ply, matte acrylic, and brushed metallic laminates. Vector cut-line validation with instant area-based pricing.',
    'Scissors',
    '#3C434F',
    6,
    '["±0.15mm Cut Tolerance","Birch Ply · Acrylic · Brass","Vector Path Verified"]'::jsonb
  )
on conflict (slug) do update set
  name = excluded.name,
  short_name = excluded.short_name,
  tagline = excluded.tagline,
  description = excluded.description,
  icon_key = excluded.icon_key,
  accent_hex = excluded.accent_hex,
  sort_order = excluded.sort_order,
  hero_specs = excluded.hero_specs;

-- -----------------------------------------------------------------------------
-- 2. PARAMETER-DRIVEN PRODUCTS (1 core configurable product per division = zero SKU bloat)
-- -----------------------------------------------------------------------------
insert into public.products (
  division_id, slug, name, subtitle, description, xero_account_code,
  min_width_mm, max_width_mm, min_height_mm, max_height_mm, default_width_mm, default_height_mm,
  size_presets, materials, orientations,
  base_setup_fee, base_unit_rate, area_rate_per_cm2, min_quantity, max_quantity, quantity_presets, volume_tiers,
  bleed_mm, safe_margin_mm, dpi, supports_csv_merge, lead_time_days
)
values
  -- 1. Labels & Stickers
  (
    (select id from public.divisions where slug = 'labels-stickers'),
    'custom-vinyl-labels',
    'Custom Die-Cut Vinyl Labels',
    'Dynamic mm sizing · Waterproof matte, gloss & clear film',
    'One parameter-driven product covering every label dimension from micro-vial seals to large drum signage. Automatic area-based calculation and volume breaks from 100 units.',
    '201',
    20, 300, 20, 300, 90, 60,
    '[{"label":"Small Jar (50×50mm)","widthMm":50,"heightMm":50},{"label":"Product Standard (90×60mm)","widthMm":90,"heightMm":60},{"label":"Bottle Wrap (140×70mm)","widthMm":140,"heightMm":70},{"label":"Shipping Seal (120×120mm)","widthMm":120,"heightMm":120}]'::jsonb,
    '[{"id":"matte-vinyl","name":"Matte Waterproof Vinyl","code":"MV-100","finish":"Anti-glare UV","multiplier":1.0,"description":"Outdoor-grade 100μm polymeric matte vinyl"},{"id":"gloss-vinyl","name":"High-Gloss Vinyl","code":"GV-100","finish":"Vibrant gloss","multiplier":1.05,"description":"High-tack gloss vinyl for retail packaging"},{"id":"clear-poly","name":"Crystal Clear BOPP","code":"CB-80","finish":"Transparent","multiplier":1.18,"description":"No-label-look clear polypropylene"},{"id":"metallic-foil","name":"Brushed Silver Foil","code":"BF-95","finish":"Metallic satin","multiplier":1.35,"description":"Industrial metallic polyester film"}]'::jsonb,
    array['landscape', 'portrait', 'square'],
    9.00, 0.1400, 0.00420, 25, 25000, array[25, 50, 100, 250, 500, 1000, 2500],
    '[{"minQty":100,"discountPct":12,"label":"100+ units (-12%)"},{"minQty":250,"discountPct":20,"label":"250+ units (-20%)"},{"minQty":500,"discountPct":28,"label":"500+ units (-28%)"},{"minQty":1000,"discountPct":36,"label":"1,000+ units (-36%)"}]'::jsonb,
    3.00, 4.00, 300, true, 2
  ),
  -- 2. Race & Event Numbers
  (
    (select id from public.divisions where slug = 'race-event-numbers'),
    'tyvek-race-bibs',
    'Tyvek Race & Event Bibs',
    'Tear-proof waterproof bibs · Automated CSV variable-data merge',
    'Built for marathons, trail runs, and club events. Upload your entrant CSV (BibNumber, RunnerName, Category, Club) to auto-generate individual print-ready 300 DPI files per participant.',
    '202',
    120, 260, 100, 220, 210, 150,
    '[{"label":"Standard A5 Bib (210×150mm)","widthMm":210,"heightMm":150},{"label":"Compact Trail (180×130mm)","widthMm":180,"heightMm":130},{"label":"Ultra Wide (240×160mm)","widthMm":240,"heightMm":160}]'::jsonb,
    '[{"id":"tyvek-105","name":"DuPont Tyvek 105gsm","code":"TY-105","finish":"Tear & sweat proof","multiplier":1.0,"description":"Industry-standard breathable waterproof race stock"},{"id":"tyvek-heavy","name":"Heavy Tyvek 140gsm","code":"TY-140","finish":"Ultra-endurance","multiplier":1.18,"description":"Extra stiffness for multi-day alpine & ultra races"},{"id":"pretex-eco","name":"Pretex Eco Synthetic","code":"PX-120","finish":"Matte wet-strength","multiplier":1.12,"description":"Recyclable wet-strength synthetic paper"}]'::jsonb,
    array['landscape', 'portrait'],
    14.00, 0.4200, 0.00180, 25, 20000, array[50, 100, 250, 500, 1000, 2500],
    '[{"minQty":100,"discountPct":10,"label":"100+ bibs (-10%)"},{"minQty":250,"discountPct":18,"label":"250+ bibs (-18%)"},{"minQty":500,"discountPct":26,"label":"500+ bibs (-26%)"},{"minQty":1000,"discountPct":35,"label":"1,000+ bibs (-35%)"}]'::jsonb,
    3.00, 8.00, 300, true, 3
  ),
  -- 3. MTB Boards
  (
    (select id from public.divisions where slug = 'mtb-boards'),
    'mtb-handlebar-plate',
    'MTB Handlebar Number Board',
    'Rigid 0.7mm weatherproof plates · Zip-tie punch zones · CSV merge',
    'Enduro, XC, and downhill race boards engineered to stay legible through heavy mud and spray. Safe-zone margins automatically clear the upper zip-tie mounting slots.',
    '203',
    140, 240, 130, 230, 190, 175,
    '[{"label":"Enduro Standard (190×175mm)","widthMm":190,"heightMm":175},{"label":"XC Aero Compact (170×150mm)","widthMm":170,"heightMm":150},{"label":"Downhill Pro (210×195mm)","widthMm":210,"heightMm":195}]'::jsonb,
    '[{"id":"polyprop-700","name":"0.7mm Matte Polypropylene","code":"PP-700","finish":"Anti-glare flex","multiplier":1.0,"description":"Shatterproof rigid race board stock"},{"id":"pvc-rigid-800","name":"0.8mm Rigid PVC","code":"PVC-800","finish":"Heavy-duty satin","multiplier":1.15,"description":"Extra rigidity for high-speed DH runs"},{"id":"recycled-pp","name":"Recycled Trail Polyprop","code":"RPP-700","finish":"Eco matte","multiplier":1.08,"description":"80% post-industrial recycled polypropylene"}]'::jsonb,
    array['landscape', 'portrait', 'square'],
    16.00, 0.8500, 0.00240, 20, 10000, array[25, 50, 100, 250, 500, 1000],
    '[{"minQty":100,"discountPct":12,"label":"100+ boards (-12%)"},{"minQty":250,"discountPct":20,"label":"250+ boards (-20%)"},{"minQty":500,"discountPct":28,"label":"500+ boards (-28%)"},{"minQty":1000,"discountPct":34,"label":"1,000+ boards (-34%)"}]'::jsonb,
    4.00, 10.00, 300, true, 3
  ),
  -- 4. Stamps
  (
    (select id from public.divisions where slug = 'stamps'),
    'custom-rubber-stamp',
    'Custom Laser-Engraved Stamp',
    '600 DPI crisp rubber die · Self-inking or solid beechwood mount',
    'Precision-engraved natural grey rubber dies designed for crisp impressions on paper, kraft mailers, and packaging. Configurable impression dimensions with zero SKU clutter.',
    '204',
    15, 160, 15, 120, 60, 40,
    '[{"label":"Loyalty / Pocket (38×14mm)","widthMm":38,"heightMm":14},{"label":"Studio Address (60×40mm)","widthMm":60,"heightMm":40},{"label":"Packaging Mark (90×60mm)","widthMm":90,"heightMm":60},{"label":"Square Seal (50×50mm)","widthMm":50,"heightMm":50}]'::jsonb,
    '[{"id":"self-inking","name":"Self-Inking Housing (Black Ink)","code":"SI-BLK","finish":"10,000 impressions","multiplier":1.0,"description":"Built-in replaceable ink pad mechanism"},{"id":"beech-wood","name":"Solid Beechwood Rocker","code":"BW-01","finish":"Hand-finished timber","multiplier":0.88,"description":"Traditional workshop mount for separate ink pads"},{"id":"heavy-metal","name":"Heavy-Duty Steel Frame","code":"HM-PRO","finish":"Industrial daily use","multiplier":1.42,"description":"Reinforced steel core for warehouse volume"}]'::jsonb,
    array['landscape', 'portrait', 'square'],
    6.00, 12.5000, 0.14000, 1, 500, array[1, 2, 5, 10, 25, 100],
    '[{"minQty":10,"discountPct":10,"label":"10+ stamps (-10%)"},{"minQty":50,"discountPct":18,"label":"50+ stamps (-18%)"},{"minQty":100,"discountPct":25,"label":"100+ stamps (-25%)"}]'::jsonb,
    1.50, 3.00, 600, false, 2
  ),
  -- 5. Trophies
  (
    (select id from public.divisions where slug = 'trophies'),
    'custom-engraved-trophy',
    'Custom Architectural Award Trophy',
    '10mm cast acrylic, slate & timber · UV print & laser engraving',
    'Minimalist industrial trophies machined to your exact dimensions. Upload an award-winner CSV to automatically engrave each podium position and recipient name.',
    '205',
    70, 240, 90, 320, 130, 180,
    '[{"label":"Podium Compact (100×140mm)","widthMm":100,"heightMm":140},{"label":"Architectural Standard (130×180mm)","widthMm":130,"heightMm":180},{"label":"Grand Championship (170×240mm)","widthMm":170,"heightMm":240}]'::jsonb,
    '[{"id":"cast-acrylic-10","name":"10mm Optical Cast Acrylic","code":"AC-10","finish":"Diamond-polished edge","multiplier":1.0,"description":"Crystal clear block with full-colour UV reverse print"},{"id":"anodised-alu","name":"Anodised Charcoal Aluminium","code":"AL-06","finish":"Bead-blasted matte","multiplier":1.32,"description":"6mm CNC-milled aluminium on solid oak plinth"},{"id":"walnut-brass","name":"Solid Walnut & Brushed Brass","code":"WB-18","finish":"Oiled hardwood","multiplier":1.45,"description":"FSC walnut monolith with laser-etched brass plate"}]'::jsonb,
    array['portrait', 'landscape', 'square'],
    18.00, 19.0000, 0.04500, 1, 1000, array[1, 3, 10, 25, 100, 250],
    '[{"minQty":10,"discountPct":10,"label":"10+ awards (-10%)"},{"minQty":50,"discountPct":18,"label":"50+ awards (-18%)"},{"minQty":100,"discountPct":26,"label":"100+ awards (-26%)"}]'::jsonb,
    2.00, 8.00, 300, true, 5
  ),
  -- 6. Laser-Cut Work
  (
    (select id from public.divisions where slug = 'laser-cut-work'),
    'custom-laser-cut-panel',
    'Precision Laser-Cut Sign & Panel',
    'CO2 laser cut & engraved · Birch ply, matte acrylic & brass laminate',
    'Fabricated signage, stencils, retail displays, and workshop plates cut to ±0.15mm tolerance. Live area-based pricing with vector-safe print and etch zones.',
    '206',
    40, 600, 40, 450, 250, 150,
    '[{"label":"Door Plaque (180×70mm)","widthMm":180,"heightMm":70},{"label":"Studio Sign (250×150mm)","widthMm":250,"heightMm":150},{"label":"Workshop Stencil (300×200mm)","widthMm":300,"heightMm":200},{"label":"Display Header (450×180mm)","widthMm":450,"heightMm":180}]'::jsonb,
    '[{"id":"birch-ply-6","name":"6mm Baltic Birch Plywood","code":"BP-06","finish":"Natural satin grain","multiplier":1.0,"description":"Architectural-grade laser birch with clean dark kerf"},{"id":"matte-acrylic-5","name":"5mm Matte Black Acrylic","code":"MA-05","finish":"Non-reflective matte","multiplier":1.24,"description":"Cast Perspex matte sheet for crisp signage"},{"id":"brushed-brass-lam","name":"3mm Brushed Brass Laminate","code":"BL-03","finish":"Engravable metallic","multiplier":1.40,"description":"UV-stable metallic face over black engraving core"}]'::jsonb,
    array['landscape', 'portrait', 'square'],
    12.00, 6.5000, 0.01800, 1, 2000, array[1, 5, 10, 25, 100, 250],
    '[{"minQty":25,"discountPct":10,"label":"25+ pieces (-10%)"},{"minQty":100,"discountPct":20,"label":"100+ pieces (-20%)"},{"minQty":250,"discountPct":30,"label":"250+ pieces (-30%)"}]'::jsonb,
    2.00, 6.00, 300, false, 4
  )
on conflict (slug) do update set
  name = excluded.name,
  subtitle = excluded.subtitle,
  description = excluded.description,
  size_presets = excluded.size_presets,
  materials = excluded.materials,
  volume_tiers = excluded.volume_tiers,
  supports_csv_merge = excluded.supports_csv_merge;

-- -----------------------------------------------------------------------------
-- 3. TEMPLATES WITH PER-PLACEHOLDER FITTING RULES (Shrink-to-fit, tracking, min/max font)
-- -----------------------------------------------------------------------------
-- Clear existing seeded templates for these products only if none referenced by saved_designs
insert into public.templates (id, product_id, name, description, category_tag, canvas_config, placeholders)
values
  -- Labels & Stickers Template
  (
    '11111111-1111-4111-8111-111111111101',
    (select id from public.products where slug = 'custom-vinyl-labels'),
    'Industrial Batch Label',
    'High-legibility craft & studio product label with locked safe-zone framing.',
    'Packaging',
    '{"backgroundColor":"#F6F4EF","accentColor":"#1A302A","shape":"rounded","cornerRadiusMm":4}'::jsonb,
    '[
      {"id":"brand","key":"brand","label":"Brand / Studio","type":"text","xPct":8,"yPct":12,"wPct":84,"hPct":16,"defaultText":"FORGE ROASTERY","fontFamily":"Space Grotesk","fontSizePt":14,"minFontSizePt":8,"maxFontSizePt":22,"trackingEm":0.14,"minTrackingEm":0.02,"shrinkToFit":true,"align":"left","color":"#D9532F","bold":true,"uppercase":true,"csvColumn":"Brand"},
      {"id":"title","key":"title","label":"Product Title","type":"text","xPct":8,"yPct":32,"wPct":84,"hPct":28,"defaultText":"SINGLE ORIGIN ESPRESSO","fontFamily":"Space Grotesk","fontSizePt":22,"minFontSizePt":10,"maxFontSizePt":32,"trackingEm":0.02,"minTrackingEm":-0.04,"shrinkToFit":true,"align":"left","color":"#141619","bold":true,"uppercase":true,"csvColumn":"ProductName"},
      {"id":"meta","key":"meta","label":"Batch & Weight Specs","type":"text","xPct":8,"yPct":68,"wPct":84,"hPct":18,"defaultText":"BATCH #204 · NET 250G · ROASTED IN STUDIO","fontFamily":"JetBrains Mono","fontSizePt":9,"minFontSizePt":6,"maxFontSizePt":14,"trackingEm":0.06,"minTrackingEm":-0.02,"shrinkToFit":true,"align":"left","color":"#3C434F","bold":false,"uppercase":true,"csvColumn":"BatchSpec"}
    ]'::jsonb
  ),
  -- Race & Event Numbers Template (CSV Merge Showcase!)
  (
    '11111111-1111-4111-8111-111111111102',
    (select id from public.products where slug = 'tyvek-race-bibs'),
    'Marathon Pro CSV Bib',
    'High-contrast race number with CSV-mapped BibNumber, RunnerName & Category placeholders.',
    'CSV Variable-Data',
    '{"backgroundColor":"#FFFFFF","accentColor":"#1A302A","shape":"rect","cornerRadiusMm":2}'::jsonb,
    '[
      {"id":"event_banner","key":"event_banner","label":"Event Header","type":"text","xPct":6,"yPct":8,"wPct":88,"hPct":14,"defaultText":"APEX TRAIL HALF MARATHON 2026","fontFamily":"Space Grotesk","fontSizePt":14,"minFontSizePt":9,"maxFontSizePt":20,"trackingEm":0.12,"minTrackingEm":0.0,"shrinkToFit":true,"align":"center","color":"#1A302A","bold":true,"uppercase":true,"csvColumn":"EventName"},
      {"id":"bib_number","key":"bib_number","label":"Bib Number (CSV)","type":"text","xPct":8,"yPct":25,"wPct":84,"hPct":42,"defaultText":"1048","fontFamily":"Space Grotesk","fontSizePt":68,"minFontSizePt":28,"maxFontSizePt":88,"trackingEm":0.02,"minTrackingEm":-0.05,"shrinkToFit":true,"align":"center","color":"#111317","bold":true,"uppercase":true,"csvColumn":"BibNumber"},
      {"id":"runner_name","key":"runner_name","label":"Runner Name (CSV)","type":"text","xPct":8,"yPct":70,"wPct":84,"hPct":14,"defaultText":"ALEXANDER VANDERBILT","fontFamily":"Space Grotesk","fontSizePt":18,"minFontSizePt":9,"maxFontSizePt":26,"trackingEm":0.06,"minTrackingEm":-0.03,"shrinkToFit":true,"align":"center","color":"#D9532F","bold":true,"uppercase":true,"csvColumn":"RunnerName"},
      {"id":"category","key":"category","label":"Wave / Category (CSV)","type":"text","xPct":8,"yPct":86,"wPct":84,"hPct":9,"defaultText":"WAVE A · ELITE OPEN · 21.1KM","fontFamily":"JetBrains Mono","fontSizePt":10,"minFontSizePt":7,"maxFontSizePt":14,"trackingEm":0.08,"minTrackingEm":0.0,"shrinkToFit":true,"align":"center","color":"#3C434F","bold":true,"uppercase":true,"csvColumn":"Category"}
    ]'::jsonb
  ),
  -- MTB Boards Template (CSV Merge Showcase!)
  (
    '11111111-1111-4111-8111-111111111103',
    (select id from public.products where slug = 'mtb-handlebar-plate'),
    'Enduro Shield Plate',
    'Bold handlebar race plate clearing upper zip-tie zones, ready for CSV rider merge.',
    'Enduro / XC',
    '{"backgroundColor":"#181B20","accentColor":"#D9532F","shape":"shield","cornerRadiusMm":10}'::jsonb,
    '[
      {"id":"series","key":"series","label":"Race Series","type":"text","xPct":12,"yPct":14,"wPct":76,"hPct":12,"defaultText":"NORTH RIDGE ENDURO","fontFamily":"Space Grotesk","fontSizePt":13,"minFontSizePt":8,"maxFontSizePt":18,"trackingEm":0.14,"minTrackingEm":0.0,"shrinkToFit":true,"align":"center","color":"#D9532F","bold":true,"uppercase":true,"csvColumn":"Series"},
      {"id":"plate_num","key":"plate_num","label":"Rider Number (CSV)","type":"text","xPct":10,"yPct":29,"wPct":80,"hPct":42,"defaultText":"407","fontFamily":"Space Grotesk","fontSizePt":72,"minFontSizePt":32,"maxFontSizePt":92,"trackingEm":0.01,"minTrackingEm":-0.05,"shrinkToFit":true,"align":"center","color":"#FDFCF9","bold":true,"uppercase":true,"csvColumn":"BibNumber"},
      {"id":"rider_name","key":"rider_name","label":"Rider Name (CSV)","type":"text","xPct":12,"yPct":75,"wPct":76,"hPct":14,"defaultText":"MAYA CHEN · PRO WOMEN","fontFamily":"JetBrains Mono","fontSizePt":12,"minFontSizePt":7,"maxFontSizePt":18,"trackingEm":0.05,"minTrackingEm":-0.03,"shrinkToFit":true,"align":"center","color":"#DDD7C9","bold":true,"uppercase":true,"csvColumn":"RunnerName"}
    ]'::jsonb
  ),
  -- Stamps Template
  (
    '11111111-1111-4111-8111-111111111104',
    (select id from public.products where slug = 'custom-rubber-stamp'),
    'Workshop Monochrome Seal',
    'Crisp high-contrast 600 DPI stamp frame optimised for rubber laser engraving.',
    '600 DPI Mono',
    '{"backgroundColor":"#FFFFFF","accentColor":"#111317","shape":"rect","cornerRadiusMm":2}'::jsonb,
    '[
      {"id":"stamp_top","key":"stamp_top","label":"Workshop Title","type":"text","xPct":8,"yPct":16,"wPct":84,"hPct":26,"defaultText":"HANDCRAFTED BY","fontFamily":"JetBrains Mono","fontSizePt":10,"minFontSizePt":6,"maxFontSizePt":16,"trackingEm":0.18,"minTrackingEm":0.02,"shrinkToFit":true,"align":"center","color":"#111317","bold":true,"uppercase":true},
      {"id":"stamp_main","key":"stamp_main","label":"Primary Name","type":"text","xPct":8,"yPct":42,"wPct":84,"hPct":30,"defaultText":"NORTHWOOD CERAMICS","fontFamily":"Space Grotesk","fontSizePt":18,"minFontSizePt":8,"maxFontSizePt":26,"trackingEm":0.05,"minTrackingEm":-0.03,"shrinkToFit":true,"align":"center","color":"#111317","bold":true,"uppercase":true},
      {"id":"stamp_sub","key":"stamp_sub","label":"Location / URL","type":"text","xPct":8,"yPct":74,"wPct":84,"hPct":16,"defaultText":"BRISTOL · EST. 2026","fontFamily":"JetBrains Mono","fontSizePt":8,"minFontSizePt":6,"maxFontSizePt":12,"trackingEm":0.10,"minTrackingEm":0.0,"shrinkToFit":true,"align":"center","color":"#111317","bold":false,"uppercase":true}
    ]'::jsonb
  ),
  -- Trophies Template
  (
    '11111111-1111-4111-8111-111111111105',
    (select id from public.products where slug = 'custom-engraved-trophy'),
    'Architectural Podium Monolith',
    'Clean vertical award layout supporting CSV batch winner names.',
    'Awards & Podium',
    '{"backgroundColor":"#12211D","accentColor":"#D9532F","shape":"rect","cornerRadiusMm":3}'::jsonb,
    '[
      {"id":"award_cat","key":"award_cat","label":"Award Category","type":"text","xPct":10,"yPct":14,"wPct":80,"hPct":12,"defaultText":"1ST PLACE OVERALL","fontFamily":"JetBrains Mono","fontSizePt":12,"minFontSizePt":8,"maxFontSizePt":18,"trackingEm":0.16,"minTrackingEm":0.02,"shrinkToFit":true,"align":"center","color":"#D9532F","bold":true,"uppercase":true,"csvColumn":"Category"},
      {"id":"award_event","key":"award_event","label":"Championship Title","type":"text","xPct":10,"yPct":32,"wPct":80,"hPct":22,"defaultText":"GRANITE GRAVEL CLASSIC","fontFamily":"Space Grotesk","fontSizePt":20,"minFontSizePt":10,"maxFontSizePt":28,"trackingEm":0.04,"minTrackingEm":-0.02,"shrinkToFit":true,"align":"center","color":"#FDFCF9","bold":true,"uppercase":true,"csvColumn":"EventName"},
      {"id":"winner_name","key":"winner_name","label":"Recipient Name (CSV)","type":"text","xPct":10,"yPct":60,"wPct":80,"hPct":16,"defaultText":"JORDAN PATEL","fontFamily":"Space Grotesk","fontSizePt":18,"minFontSizePt":9,"maxFontSizePt":24,"trackingEm":0.06,"minTrackingEm":-0.03,"shrinkToFit":true,"align":"center","color":"#ECE8DF","bold":true,"uppercase":true,"csvColumn":"RunnerName"},
      {"id":"award_year","key":"award_year","label":"Date / Edition","type":"text","xPct":10,"yPct":82,"wPct":80,"hPct":10,"defaultText":"EDITION 2026 · TIME 03:42:18","fontFamily":"JetBrains Mono","fontSizePt":9,"minFontSizePt":6,"maxFontSizePt":13,"trackingEm":0.10,"minTrackingEm":0.0,"shrinkToFit":true,"align":"center","color":"#8A92A0","bold":false,"uppercase":true,"csvColumn":"Time"}
    ]'::jsonb
  ),
  -- Laser-Cut Work Template
  (
    '11111111-1111-4111-8111-111111111106',
    (select id from public.products where slug = 'custom-laser-cut-panel'),
    'Studio Wayfinding Plaque',
    'Precision-cut architectural plaque with etched spec markings and safe mounting insets.',
    'Signage & CNC',
    '{"backgroundColor":"#262B33","accentColor":"#D9532F","shape":"rounded","cornerRadiusMm":6}'::jsonb,
    '[
      {"id":"zone_code","key":"zone_code","label":"Bay / Zone Code","type":"text","xPct":8,"yPct":14,"wPct":84,"hPct":18,"defaultText":"BAY 04 · FABRICATION","fontFamily":"JetBrains Mono","fontSizePt":12,"minFontSizePt":8,"maxFontSizePt":18,"trackingEm":0.16,"minTrackingEm":0.02,"shrinkToFit":true,"align":"left","color":"#D9532F","bold":true,"uppercase":true},
      {"id":"sign_title","key":"sign_title","label":"Primary Signage Title","type":"text","xPct":8,"yPct":38,"wPct":84,"hPct":30,"defaultText":"ASSEMBLY STUDIO","fontFamily":"Space Grotesk","fontSizePt":28,"minFontSizePt":12,"maxFontSizePt":40,"trackingEm":0.03,"minTrackingEm":-0.03,"shrinkToFit":true,"align":"left","color":"#FDFCF9","bold":true,"uppercase":true},
      {"id":"sign_note","key":"sign_note","label":"Safety / Subtext","type":"text","xPct":8,"yPct":74,"wPct":84,"hPct":14,"defaultText":"EYE PROTECTION REQUIRED · AUTHORISED PERSONNEL","fontFamily":"JetBrains Mono","fontSizePt":9,"minFontSizePt":6,"maxFontSizePt":14,"trackingEm":0.08,"minTrackingEm":0.0,"shrinkToFit":true,"align":"left","color":"#C5BCAE","bold":false,"uppercase":true}
    ]'::jsonb
  )
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  canvas_config = excluded.canvas_config,
  placeholders = excluded.placeholders;

-- -----------------------------------------------------------------------------
-- 4. GALLERY OF REAL WORK (12 showcases — 2 per division)
-- -----------------------------------------------------------------------------
delete from public.gallery_items;
insert into public.gallery_items (
  division_id, product_id, title, client_type, specs_summary,
  dimensions_label, material_label, quantity_label, visual_config, featured, sort_order
)
values
  (
    (select id from public.divisions where slug = 'labels-stickers'),
    (select id from public.products where slug = 'custom-vinyl-labels'),
    'Small-Batch Cold Brew Seals',
    'Independent Coffee Roaster',
    'Waterproof matte vinyl with 3mm bleed & kiss-cut sheet delivery.',
    '90 × 60 mm', 'Matte Waterproof Vinyl', '1,500 units',
    '{"bg":"#F6F4EF","fg":"#181B20","accent":"#D9532F","headline":"COLD BREW NO.09","sub":"250ML · BATCH 42"}'::jsonb,
    true, 1
  ),
  (
    (select id from public.divisions where slug = 'labels-stickers'),
    (select id from public.products where slug = 'custom-vinyl-labels'),
    'Apothecary Brushed Foil Labels',
    'Botanical Skincare Lab',
    'Metallic brushed polyester engineered for oil-resistant glass bottles.',
    '65 × 65 mm', 'Brushed Silver Foil', '500 units',
    '{"bg":"#DDD7C9","fg":"#141619","accent":"#1A302A","headline":"CEDAR & VETIVER","sub":"50ML ESSENTIAL OIL"}'::jsonb,
    false, 2
  ),
  (
    (select id from public.divisions where slug = 'race-event-numbers'),
    (select id from public.products where slug = 'tyvek-race-bibs'),
    'Highland Ultra 50K Runner Bibs',
    'Trail Running Organiser',
    '850 individual print-ready bibs merged directly from entrant CSV.',
    '210 × 150 mm', 'DuPont Tyvek 105gsm', '850 bibs (CSV)',
    '{"bg":"#FFFFFF","fg":"#111317","accent":"#D9532F","headline":"0412","sub":"HIGHLAND ULTRA · WAVE A"}'::jsonb,
    true, 3
  ),
  (
    (select id from public.divisions where slug = 'race-event-numbers'),
    (select id from public.products where slug = 'tyvek-race-bibs'),
    'City Twilight 10K Series',
    'Municipal Athletics Club',
    'Auto shrink-to-fit runner names with wave colour coding.',
    '180 × 130 mm', 'Pretex Eco Synthetic', '2,000 bibs (CSV)',
    '{"bg":"#FDFCF9","fg":"#1A302A","accent":"#2F584D","headline":"1894","sub":"TWILIGHT 10K · SUB-45"}'::jsonb,
    false, 4
  ),
  (
    (select id from public.divisions where slug = 'mtb-boards'),
    (select id from public.products where slug = 'mtb-handlebar-plate'),
    'Enduro Alpine Series Plates',
    'Mountain Bike League',
    '0.7mm shatterproof polypropylene with cleared upper zip-tie ports.',
    '190 × 175 mm', '0.7mm Matte Polyprop', '400 boards (CSV)',
    '{"bg":"#181B20","fg":"#FDFCF9","accent":"#D9532F","headline":"219","sub":"ALPINE ENDURO · PRO"}'::jsonb,
    true, 5
  ),
  (
    (select id from public.divisions where slug = 'mtb-boards'),
    (select id from public.products where slug = 'mtb-handlebar-plate'),
    'Forest XC Marathon Boards',
    'Regional Cycling Federation',
    'High-contrast anti-glare plates legible in mud and overcast canopies.',
    '170 × 150 mm', 'Recycled Trail Polyprop', '300 boards',
    '{"bg":"#1A302A","fg":"#F6F4EF","accent":"#D9532F","headline":"088","sub":"FOREST XC · 65KM"}'::jsonb,
    false, 6
  ),
  (
    (select id from public.divisions where slug = 'stamps'),
    (select id from public.products where slug = 'custom-rubber-stamp'),
    'Bakery Kraft Bag Studio Stamp',
    'Artisan Sourdough Bakery',
    '600 DPI laser-engraved rubber die on heavy beechwood rocker.',
    '90 × 60 mm', 'Solid Beechwood Rocker', '5 stamps',
    '{"bg":"#ECE8DF","fg":"#111317","accent":"#8A4B2A","headline":"MILLHOUSE BAKE","sub":"STONEGROUND · DAILY"}'::jsonb,
    true, 7
  ),
  (
    (select id from public.divisions where slug = 'stamps'),
    (select id from public.products where slug = 'custom-rubber-stamp'),
    'Quality Inspection QC Stamp',
    'Precision Machine Shop',
    'Self-inking heavy-duty steel frame for 10,000+ crisp shop impressions.',
    '50 × 50 mm', 'Heavy-Duty Steel Frame', '15 stamps',
    '{"bg":"#FFFFFF","fg":"#111317","accent":"#1A302A","headline":"QC PASSED","sub":"INSPECTOR #04 · ISO"}'::jsonb,
    false, 8
  ),
  (
    (select id from public.divisions where slug = 'trophies'),
    (select id from public.products where slug = 'custom-engraved-trophy'),
    'Gravel Classic Podium Monoliths',
    'Endurance Race Director',
    '10mm optical cast acrylic blocks with UV reverse print & CSV winner names.',
    '130 × 180 mm', '10mm Optical Cast Acrylic', '24 trophies (CSV)',
    '{"bg":"#12211D","fg":"#FDFCF9","accent":"#D9532F","headline":"1ST OVERALL","sub":"GRANITE GRAVEL 2026"}'::jsonb,
    true, 9
  ),
  (
    (select id from public.divisions where slug = 'trophies'),
    (select id from public.products where slug = 'custom-engraved-trophy'),
    'Founder Innovation Awards',
    'Industrial Design Studio',
    'Solid FSC walnut monoliths inlaid with laser-etched brushed brass.',
    '170 × 240 mm', 'Solid Walnut & Brass', '12 trophies',
    '{"bg":"#262B33","fg":"#ECE8DF","accent":"#C8923B","headline":"DESIGN PRIZE","sub":"ANNUAL CRAFT HONOUR"}'::jsonb,
    false, 10
  ),
  (
    (select id from public.divisions where slug = 'laser-cut-work'),
    (select id from public.products where slug = 'custom-laser-cut-panel'),
    'Workshop Bay Wayfinding Suite',
    'Robotics Maker Space',
    '5mm matte black Perspex plaques with recessed mounting insets.',
    '250 × 150 mm', '5mm Matte Black Acrylic', '30 plaques',
    '{"bg":"#262B33","fg":"#FDFCF9","accent":"#D9532F","headline":"BAY 04 · CNC","sub":"FABRICATION ZONE"}'::jsonb,
    true, 11
  ),
  (
    (select id from public.divisions where slug = 'laser-cut-work'),
    (select id from public.products where slug = 'custom-laser-cut-panel'),
    'Crate & Packaging Stencil Kit',
    'Logistics & Export House',
    '6mm Baltic birch ply cut to ±0.15mm tolerance with clean sealed kerf.',
    '300 × 200 mm', '6mm Baltic Birch Ply', '20 stencils',
    '{"bg":"#DDD7C9","fg":"#181B20","accent":"#8A4B2A","headline":"FRAGILE · UP","sub":"EXPORT LOT 2026"}'::jsonb,
    false, 12
  );

