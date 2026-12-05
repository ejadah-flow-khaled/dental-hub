-- The demo tour (docs/DEMO-TOUR.md): one sample patient whose records the "Tour" button walks through, in seven steps.
-- Only the sample data writes a row here (npm run seed, or the first start of a new install with DH_SEED_ON_EMPTY=1).
-- An organisation set up for real use has no row, so it shows no Tour button.
create table demo_tour (
  org_id uuid primary key references organisations(id),
  patient_id uuid not null references patients(id),
  appointment_id uuid references appointments(id),
  implant_design_id uuid references designs(id),
  smile_design_id uuid references designs(id),
  cad_design_id uuid references designs(id),
  lab_order_id uuid references lab_orders(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table demo_tour enable row level security;
alter table demo_tour force row level security;
create policy org_wall on demo_tour using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
