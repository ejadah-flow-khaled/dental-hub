-- Courier and delivery tracking between a dental lab and the clinics linked to it (Module 21 item 6).
-- Nothing here calls a courier company: there is no paid service. The lab keeps its own record: its drivers, the outside companies it uses
-- (with a link pattern to the company's own public tracking page, which we only build and never call), the shipments, the pickups the clinics
-- ask for, and the day's runs of each driver. A driver has no account: a private link for one run on one day.
-- Every lab table sits behind the organisation wall. A clinic never reads them: the server crosses on purpose (asOrg in lablink.ts) and mirrors
-- what the clinic needs onto its own lab order (the ship_* and pickup_* columns below). No patient name is ever stored here.

-- The lab's own drivers and the courier companies it uses.
create table lab_couriers (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  kind text not null check (kind in ('driver', 'company')), name text not null, mobile text,
  tracking_pattern text,   -- a company's public tracking page with {number} where the tracking number goes; we build the link, we never open it
  active boolean not null default true, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on lab_couriers(org_id);

-- One day's run of one driver. Only the hash of the private link is kept, and the link works on that day only (Cairo time).
create table lab_runs (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), courier_id uuid not null references lab_couriers(id),
  run_on date not null, token_hash text not null unique, expires_at timestamptz not null, revoked_at timestamptz, views int not null default 0,
  created_by uuid, created_at timestamptz not null default now());
create index on lab_runs(org_id, run_on);

-- A shipment: ready cases of one clinic (one branch) going out together, with a driver or a company and its tracking number.
create table lab_shipments (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), number int not null,
  clinic_org_id uuid references organisations(id), clinic_name text not null, branch_name text, address text, phone text,
  courier_id uuid references lab_couriers(id), tracking_no text, expected_at timestamptz, boxes int not null default 1, note text,
  state text not null default 'planned' check (state in ('planned', 'picked_up', 'on_the_way', 'delivered', 'failed', 'returned')),
  reason text, run_id uuid references lab_runs(id),
  picked_at timestamptz, on_way_at timestamptz, delivered_at timestamptz, delivered_by text,   -- delivered_by: 'driver' or 'lab'
  received_by_name text, signature text, closed_at timestamptz,
  log jsonb not null default '[]'::jsonb,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index lab_shipments_number on lab_shipments(org_id, number);
create index on lab_shipments(org_id, state);

-- The cases in a shipment. A case is in at most one shipment that is still going on. The clinic's own confirmation is kept per case,
-- beside the driver's, so a disagreement shows on both sides.
create table lab_shipment_cases (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), shipment_id uuid not null references lab_shipments(id),
  case_id uuid not null references lab_cases(id), open boolean not null default true,
  clinic_confirmed_at timestamptz, clinic_confirmed_by text, dispute_note text, dispute_at timestamptz);
create unique index lab_shipment_cases_one_open on lab_shipment_cases(case_id) where open;
create index on lab_shipment_cases(shipment_id);

-- A pickup a clinic asked for: impressions to collect, or a case going back for a remake. Kept in the lab, mirrored on the clinic's order.
create table lab_pickups (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  clinic_org_id uuid not null references organisations(id), clinic_name text not null, branch_name text, address text, phone text,
  source_order_id uuid not null, order_number int, case_number int,
  what text not null check (what in ('impression', 'remake', 'other')), note text, ready_from timestamptz,
  state text not null default 'asked' check (state in ('asked', 'planned', 'collected', 'cancelled')),
  courier_id uuid references lab_couriers(id), run_id uuid references lab_runs(id),
  collected_at timestamptz, collected_from_name text, cancelled_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index on lab_pickups(org_id, state);
create unique index lab_pickups_one_open on lab_pickups(source_order_id) where state in ('asked', 'planned');

do $$ declare t text; begin
  foreach t in array array['lab_couriers','lab_shipments','lab_shipment_cases','lab_pickups'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
-- A run is found from its private link without an organisation: the row is visible to its own lab, or to a request that carries the hash
-- of its link (the server sets app.run_token to that hash for that one transaction). Knowing the hash is knowing the link.
alter table lab_runs enable row level security; alter table lab_runs force row level security;
create policy org_wall on lab_runs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid or token_hash = nullif(current_setting('app.run_token', true), ''))
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- What the clinic sees on its own lab order. Written only by the server when the lab changes something.
alter table lab_orders
  add column ship_state text, add column ship_state_at timestamptz, add column ship_courier text, add column ship_tracking text, add column ship_tracking_url text,
  add column ship_expected_at timestamptz, add column ship_log jsonb not null default '[]'::jsonb,
  add column ship_driver_at timestamptz, add column ship_received_by text, add column ship_clinic_at timestamptz, add column ship_clinic_by text,
  add column ship_dispute text, add column ship_dispute_at timestamptz, add column ship_seen_at timestamptz,
  add column pickup_state text, add column pickup_what text, add column pickup_note text, add column pickup_at timestamptz;
