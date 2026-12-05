-- Phase 2: procedures, price lists, tooth chart, treatment plan, invoices with lines, payments, credit notes.
create table procedures (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  code text not null, name text not null, name_ar text,
  category text not null check (category in ('Restoration','Endo','Crown','Prosthesis','Implantation','Perio','Cosmetics','Surgery','Orthodontics','Diagnosis','Pedo','Old work')),
  scope text not null default 'tooth' check (scope in ('tooth','surface','mouth')),
  glyph text not null default 'badge' check (glyph in ('fill','endo','crown','bridge','implant','extract','badge','veneer')),
  price numeric(12,2) not null default 0, insurance_covered boolean not null default false,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (org_id, code)
);
create table price_lists (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  name text not null, is_default boolean not null default false, created_at timestamptz not null default now(), deleted_at timestamptz
);
create table price_list_items (
  org_id uuid not null references organisations(id), price_list_id uuid not null references price_lists(id), procedure_id uuid not null references procedures(id),
  price numeric(12,2) not null, primary key (price_list_id, procedure_id)
);
create table conditions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  name text not null, name_ar text, glyph text not null default 'badge' check (glyph in ('fill','missing','badge','fracture')), deleted_at timestamptz
);
create table tooth_conditions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id),
  tooth smallint not null, surfaces text[] not null default '{}', condition_id uuid not null references conditions(id), note text,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz
);
create index tooth_conditions_patient on tooth_conditions (patient_id) where deleted_at is null;

-- One row per procedure charted on a patient. Planned rows are the treatment plan. Completed rows can be invoiced.
create table operations (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid not null references branches(id),
  patient_id uuid not null references patients(id), procedure_id uuid not null references procedures(id),
  tooth smallint, surfaces text[] not null default '{}',
  doctor_id uuid references users(id), price_list_id uuid references price_lists(id),
  price numeric(12,2) not null default 0, discount numeric(12,2) not null default 0,
  status text not null default 'planned' check (status in ('planned','in_progress','completed')),
  diagnosis_code text, note text, appointment_id uuid references appointments(id), invoice_id uuid references invoices(id),
  completed_at timestamptz, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index operations_patient on operations (patient_id, created_at desc) where deleted_at is null;
create index operations_org_done on operations (org_id, completed_at desc) where deleted_at is null and status = 'completed';
create index operations_invoice on operations (invoice_id);

alter table invoices add column doctor_id uuid references users(id), add column insurance_company text, add column insurance_policy text,
  add column insurance_share numeric(12,2) not null default 0, add column discount numeric(12,2) not null default 0,
  add column credited numeric(12,2) not null default 0, add column note text;
create unique index invoices_number on invoices (org_id, number);
create table invoice_lines (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), invoice_id uuid not null references invoices(id),
  operation_id uuid references operations(id), description text not null, description_ar text, tooth smallint, qty integer not null default 1,
  unit_price numeric(12,2) not null, discount numeric(12,2) not null default 0, total numeric(12,2) not null
);
create index invoice_lines_invoice on invoice_lines (invoice_id);
-- An issued invoice is never edited. A correction is a credit note that lowers what is owed.
create table credit_notes (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), invoice_id uuid not null references invoices(id),
  amount numeric(12,2) not null check (amount > 0), reason text not null, created_by uuid, created_at timestamptz not null default now()
);
create table payments (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid not null references branches(id),
  patient_id uuid not null references patients(id), number integer not null, received_at timestamptz not null default now(),
  amount numeric(12,2) not null check (amount > 0), method text not null default 'cash' check (method in ('cash','card','bank_transfer','wallet','insurance')),
  note text, created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz
);
create index payments_day on payments (org_id, branch_id, received_at desc) where deleted_at is null;
create index payments_patient on payments (patient_id, received_at desc);
create table payment_allocations (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  payment_id uuid not null references payments(id), invoice_id uuid not null references invoices(id), amount numeric(12,2) not null check (amount > 0)
);
create index payment_allocations_invoice on payment_allocations (invoice_id);
create index payment_allocations_payment on payment_allocations (payment_id);

do $$
declare t text;
begin
  foreach t in array array['procedures','price_lists','price_list_items','conditions','tooth_conditions','operations','invoice_lines','credit_notes','payments','payment_allocations'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
