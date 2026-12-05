-- A radiology centre that is its own organisation on the hub, linked to clinics the way a lab is (migration 007).
-- The centre shows a link code; a clinic types it on the centre's card in Associates. Only then can the clinic send referrals to that centre.
-- The wall between organisations stays. The server crosses on purpose (asOrg in lablink.ts) and every crossing writes an audit line in both organisations.

-- A clinic keeps a radiology centre as an associate card, like a lab.
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'associates'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%';
  if c is not null then execute format('alter table associates drop constraint %I', c); end if;
end $$;
alter table associates add constraint associates_kind_check check (kind in ('lab','supplier','insurance','doctor','radiology','other'));

-- These two tables are read from both sides of a link, so they are not fenced per organisation. Every query on them names the caller's organisation.
create table rad_link_codes (org_id uuid primary key references organisations(id), code text not null unique, created_by uuid, created_at timestamptz not null default now());
create table rad_links (id uuid primary key default gen_random_uuid(), centre_org_id uuid not null references organisations(id), clinic_org_id uuid not null references organisations(id), associate_id uuid not null,
  clinic_name text not null, centre_name text not null, created_at timestamptz not null default now(), unlinked_at timestamptz, unlinked_by text);
create index on rad_links(centre_org_id); create index on rad_links(clinic_org_id);

-- ---------------------------------------------------------------- centre side
-- A referral that came from a linked clinic carries what the clinic sent. 'received' is a referral that arrived and is not booked yet.
do $$ declare c text; begin
  select conname into c from pg_constraint where conrelid = 'rad_referrals'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%';
  if c is not null then execute format('alter table rad_referrals drop constraint %I', c); end if;
end $$;
alter table rad_referrals add constraint rad_referrals_status_check check (status in ('received','booked','checked_in','acquired','reported','delivered','cancelled'));
alter table rad_referrals add column source_org_id uuid references organisations(id), add column source_order_id uuid, add column source_clinic text, add column source_order_number int,
  add column region text, add column teeth int[] not null default '{}', add column question text,
  add column urgency text not null default 'routine' check (urgency in ('routine','urgent')),
  add column payer text not null default 'patient' check (payer in ('patient','clinic')),
  add column arrived_at timestamptz, add column pictures_delivered_at timestamptz, add column delivered_report_id uuid, add column report_versions int not null default 0,
  add column cancel_reason text, add column statement_id uuid;
create index on rad_referrals(source_order_id) where source_order_id is not null;

-- The centre's price per picture type. A row with clinic_org_id is the price for that one linked clinic; without it, the centre's own price.
create table rad_prices (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), image_type text not null, clinic_org_id uuid references organisations(id),
  price numeric(12,2) not null check (price >= 0), created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index rad_prices_one on rad_prices(org_id, image_type, coalesce(clinic_org_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- The centre's own patient record for a person a clinic sent. The clinic's patient id is kept only as an opaque key, so a second referral for the same person lands on the same record.
create table rad_patient_map (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), source_org_id uuid not null references organisations(id), source_patient_id uuid not null,
  patient_id uuid not null references patients(id), created_at timestamptz not null default now(), unique (org_id, source_org_id, source_patient_id));

-- A statement from the centre to one clinic for one month: the delivered referrals the clinic pays for. Locked once issued.
create table rad_statements (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), number int not null,
  clinic_org_id uuid not null references organisations(id), clinic_name text not null, month text not null,
  status text not null default 'draft' check (status in ('draft', 'issued')), issued_on date, issued_by text,
  total numeric(12,2) not null default 0, paid numeric(12,2) not null default 0, note text,
  clinic_expense_id uuid,   -- the bill this statement became in the clinic (a row of the clinic's expenses)
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (org_id, number));
create index on rad_statements(org_id, clinic_org_id);
-- One line per referral. The unique referral_id is the database's own guard: a referral can be on one statement only, so the centre can never bill it twice.
create table rad_statement_lines (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), statement_id uuid not null references rad_statements(id) on delete cascade,
  referral_id uuid unique references rad_referrals(id), referral_number int, order_id uuid, order_number int, image_type text, delivered_on date, price numeric(12,2) not null default 0,
  created_at timestamptz not null default now());
create index on rad_statement_lines(statement_id);

-- ---------------------------------------------------------------- clinic side
-- A referral the clinic sent to a linked centre. It lives in the clinic and shows the live state the centre reports back.
create table rad_orders (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), number int not null,
  patient_id uuid not null references patients(id), centre_id uuid not null references associates(id), centre_org_id uuid not null references organisations(id), centre_name text not null,
  doctor_id uuid references users(id), dentist text not null,
  image_type text not null, region text, teeth int[] not null default '{}', question text, urgency text not null default 'routine' check (urgency in ('routine','urgent')),
  payer text not null default 'patient' check (payer in ('patient','clinic')), attached_file_ids uuid[] not null default '{}', price numeric(12,2),
  hub_referral_id uuid, hub_referral_number int,
  state text not null default 'sent' check (state in ('sent','booked','arrived','taken','reported','delivered','cancelled')), state_at timestamptz not null default now(), booked_for timestamptz,
  study_id uuid references studies(id), delivered_at timestamptz, seen_at timestamptz, seen_by uuid, report_versions int not null default 0,
  cancel_reason text, cancelled_by text, expense_id uuid, statement_number int,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (org_id, number));
create index on rad_orders(org_id, patient_id); create index on rad_orders(hub_referral_id);

do $$ declare t text; begin
  foreach t in array array['rad_prices','rad_patient_map','rad_statements','rad_statement_lines','rad_orders'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- What a centre delivered is marked as coming from that centre: the pictures (a study) and each version of the signed report.
alter table studies add column source_org_id uuid references organisations(id), add column source_name text, add column rad_order_id uuid;
alter table reports add column source_org_id uuid references organisations(id), add column source_name text, add column source_report_id uuid, add column source_signed_by text,
  add column version int not null default 1, add column supersedes uuid, add column rad_order_id uuid;
-- One copy per centre report: pressing deliver twice can never make a second copy.
create unique index reports_source_once on reports(org_id, source_report_id) where source_report_id is not null;
create unique index studies_rad_order_once on studies(org_id, rad_order_id) where rad_order_id is not null;

-- A clinic bill that came from a centre's statement.
alter table expenses add column rad_statement_id uuid, add column rad_statement_number int, add column rad_org_id uuid references organisations(id);
create unique index expenses_rad_statement_once on expenses(org_id, rad_statement_id) where rad_statement_id is not null;
