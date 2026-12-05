-- Platform spine + Phase 1 tables.
-- Rule: every table that holds an organisation's data has org_id and a row level security policy.
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

create table organisations (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('clinic','clinic_chain','dental_lab','faculty','radiology_centre')),
  name text not null, name_ar text,
  currency text not null default 'EGP', timezone text not null default 'Africa/Cairo',
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique, name text not null, name_ar text,
  password_hash text not null, locale text not null default 'en',
  created_at timestamptz not null default now(), disabled_at timestamptz
);

create table branches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  name text not null, name_ar text, code text not null,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);

create table permission_groups (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  name text not null, permissions text[] not null default '{}',
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);

-- One person, one login, many memberships.
create table memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  user_id uuid not null references users(id),
  branch_ids uuid[] not null default '{}',          -- empty = every branch
  group_ids uuid[] not null default '{}',
  is_doctor boolean not null default false, job_title text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (org_id, user_id)
);

-- Layer 1 of patient identity: the human being. Shared across organisations, reached only through a patient file.
create table persons (
  id uuid primary key default gen_random_uuid(),
  full_name text not null, full_name_en text,
  birth_date date, gender text check (gender in ('male','female')),
  phone text, phone2 text, national_id_hash text, national_id_enc bytea,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index persons_name_trgm on persons using gin (full_name gin_trgm_ops);
create index persons_name_en_trgm on persons using gin (full_name_en gin_trgm_ops);
create index persons_phone on persons (phone text_pattern_ops);
create index persons_nid on persons (national_id_hash);

-- Layer 2: the patient file inside one organisation.
create table patients (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  branch_id uuid not null references branches(id),
  person_id uuid not null references persons(id),
  file_no integer not null,
  title text, marital_status text, assigned_doctor_id uuid references users(id),
  country text default 'Egypt', nationality text default 'Egyptian', email text, address text,
  referral text, referral_subtype text, insurance_company text, insurance_policy text, policy_class text,
  price_list text default 'Standard', tags text[] not null default '{}', lead_stage text, notes text,
  medical_alert text,
  total_paid numeric(12,2) not null default 0, balance numeric(12,2) not null default 0,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (org_id, file_no)
);
create index patients_org_created on patients (org_id, created_at desc) where deleted_at is null;
create index patients_org_branch on patients (org_id, branch_id) where deleted_at is null;
create index patients_person on patients (person_id);
create index patients_org_balance on patients (org_id, balance desc) where deleted_at is null;

create table rooms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  branch_id uuid not null references branches(id),
  name text not null, name_ar text, specialty text, sort integer not null default 0
);

create table visit_types (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  name text not null, name_ar text, color text not null default 'grey', minutes integer not null default 30
);

create table appointments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  branch_id uuid not null references branches(id),
  patient_id uuid references patients(id),
  doctor_id uuid references users(id),
  room_id uuid references rooms(id),
  visit_type_id uuid references visit_types(id),
  starts_at timestamptz not null, ends_at timestamptz not null,
  status text not null default 'open' check (status in ('open','confirmed','checked_in','in_progress','completed','delayed','canceled','no_show','waiting_list','note')),
  note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index appointments_day on appointments (org_id, branch_id, starts_at) where deleted_at is null;
create index appointments_patient on appointments (patient_id, starts_at desc);

create table appointment_status_log (
  id bigserial primary key, org_id uuid not null, appointment_id uuid not null references appointments(id),
  from_status text, to_status text not null, by_user uuid, at timestamptz not null default now()
);

-- Minimal invoice table so the dashboard can show money. Phase 2 extends it (lines, payments, credit notes).
create table invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organisations(id),
  branch_id uuid not null references branches(id),
  patient_id uuid not null references patients(id),
  number integer not null, issued_at timestamptz not null default now(),
  total numeric(12,2) not null default 0, paid numeric(12,2) not null default 0,
  status text not null default 'issued',
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz
);
create index invoices_day on invoices (org_id, branch_id, issued_at desc) where deleted_at is null;
create index invoices_patient on invoices (patient_id, issued_at desc);

-- Audit trail: who viewed or changed what. The application role can insert and read, never update or delete.
create table audit_log (
  id bigserial primary key, org_id uuid, user_id uuid, at timestamptz not null default now(),
  action text not null, entity text not null, entity_id text, summary text, ip text
);
create index audit_org_at on audit_log (org_id, at desc);

-- Row level security: the database itself keeps organisations apart.
do $$
declare t text;
begin
  foreach t in array array['branches','permission_groups','memberships','patients','rooms','visit_types','appointments','appointment_status_log','invoices','audit_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
-- Login needs to find a user's memberships before an organisation is chosen.
create policy own_memberships on memberships for select using (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy audit_no_org on audit_log for insert with check (org_id is null);

create or replace function forbid_audit_change() returns trigger language plpgsql as $$
begin raise exception 'audit_log is append only'; end $$;
create trigger audit_append_only before update or delete on audit_log for each row execute function forbid_audit_change();
