-- Modules 12 to 27, first working versions. Every table is fenced per clinic like the rest (row level security).
alter table findings add column data jsonb;
alter table studies add column appointment_id uuid references appointments(id);
alter table patients add column no_marketing boolean not null default false;
alter table lab_orders add column study_id uuid references studies(id), add column lab_case_id uuid;

-- 14 and 23: written radiology reports, with templates and a signature
create table report_templates (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, lang text not null default 'en', body text not null,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table reports (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), patient_id uuid not null references patients(id), study_id uuid references studies(id),
  title text not null, lang text not null default 'en', findings text, impression text, recommendations text, status text not null default 'draft' check (status in ('draft','signed')), signed_by uuid references users(id), signed_at timestamptz,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 15: treatment plans with up to three options. options = [{name, coverage, lines:[{procedure_id, name, tooth, phase, visit, price}]}]
create table treatment_plans (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), patient_id uuid not null references patients(id), doctor_id uuid references users(id),
  title text not null, note text, options jsonb not null default '[]', status text not null default 'draft' check (status in ('draft','presented','accepted','declined')), accepted_option int, accepted_name text, accepted_at timestamptz, signature text, version int not null default 1,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table plan_versions (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), plan_id uuid not null references treatment_plans(id), version int not null, options jsonb not null, saved_by uuid, saved_at timestamptz not null default now());
-- Links for people outside the clinic: a patient reading a plan, a patient's portal, a guest in a case. Only a hash of the link is stored.
create table hub_links (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), kind text not null check (kind in ('plan','portal','case')), ref_id uuid not null, patient_id uuid, label text,
  token_hash text not null unique, expires_at timestamptz not null, revoked_at timestamptz, views int not null default 0, created_by uuid, created_at timestamptz not null default now());
-- 16 to 19: a design drawn on a picture or a 3D scan (smile design, cephalometric tracing, implant plan, restoration margin)
create table designs (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id), kind text not null check (kind in ('smile','ceph','implant','cad')),
  title text not null, file_id uuid references study_files(id), data jsonb not null default '{}', summary text, status text not null default 'draft' check (status in ('draft','review_requested','approved','changes_requested')),
  reviewer_id uuid references users(id), review_note text, reviewed_at timestamptz, version int not null default 1, created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table implants (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), brand text not null, line text, diameter numeric(4,2) not null, length numeric(4,1) not null, platform text,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table ortho_records (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id), problems text, goals text, appliance text,
  complexity text check (complexity in ('simple','moderate','complex')), stages int, checkin_days int, next_checkin date, created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 20: comments inside a case, optionally pinned to a point on a picture
create table case_comments (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), case_id uuid not null references cases(id), body text not null, author text not null, user_id uuid,
  file_id uuid references study_files(id), x numeric(7,5), y numeric(7,5), created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 21: dental lab production
create table lab_products (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, name_ar text, price numeric(12,2) not null default 0, days int not null default 5,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table lab_cases (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), number int, client text not null, patient_ref text, product_id uuid references lab_products(id), teeth int[] not null default '{}', shade text,
  stage text not null default 'received' check (stage in ('received','design','design_approved','milling','sintering','finishing','quality_check','ready','shipped','delivered')),
  technician_id uuid references users(id), machine text, materials text, due_on date, price numeric(12,2) not null default 0, paid numeric(12,2) not null default 0, is_remake boolean not null default false, remake_reason text,
  qc jsonb not null default '{}', courier text, tracking text, delivered_at timestamptz, stage_log jsonb not null default '[]', lab_order_id uuid references lab_orders(id), note text,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 22: dental faculty
create table fac_students (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, name_ar text, student_no text, level text, grp text, department text,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table fac_requirements (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), department text not null, title text not null, quota int not null, level text, steps text[] not null default '{}',
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table fac_cases (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), student_id uuid not null references fac_students(id), requirement_id uuid not null references fac_requirements(id), patient_id uuid references patients(id),
  supervisor_id uuid references users(id), status text not null default 'assigned' check (status in ('assigned','in_progress','completed','failed')), steps jsonb not null default '[]', grade numeric(5,2), session_on date, note text,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table fac_exams (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), title text not null, kind text not null default 'clinical' check (kind in ('clinical','osce')), exam_on date, station text,
  student_id uuid references fac_students(id), score numeric(5,2), result text, created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 23: radiology centre referrals
create table rad_referrals (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), number int, patient_id uuid not null references patients(id), dentist text not null, dentist_phone text,
  image_type text not null, price numeric(12,2) not null default 0, paid boolean not null default false, status text not null default 'booked' check (status in ('booked','checked_in','acquired','reported','delivered','cancelled')),
  booked_for timestamptz, study_id uuid references studies(id), report_id uuid references reports(id), acquired_at timestamptz, reported_at timestamptz, delivered_at timestamptz, note text,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 24: what patients send from their portal
create table portal_requests (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id), kind text not null check (kind in ('booking','reschedule','questionnaire','photo_checkin','message')),
  body jsonb not null default '{}', status text not null default 'new' check (status in ('new','done')), handled_by uuid, created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 25: insurance claims
create table insurance_claims (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), number int, company_id uuid references associates(id), patient_id uuid not null references patients(id),
  invoice_id uuid references invoices(id), amount numeric(12,2) not null, status text not null default 'draft' check (status in ('draft','submitted','paid','part_paid','rejected')), paid_amount numeric(12,2) not null default 0, reject_reason text, submitted_on date, note text,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
-- 26: message campaigns. Messages are prepared here and sent by a person through WhatsApp or SMS, because no paid sending service is used.
create table campaigns (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, channel text not null default 'whatsapp' check (channel in ('whatsapp','sms')), body text not null,
  segment jsonb not null default '{}', status text not null default 'draft' check (status in ('draft','built','finished')), created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create table campaign_messages (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), campaign_id uuid not null references campaigns(id), patient_id uuid not null references patients(id), phone text, body text not null,
  status text not null default 'pending' check (status in ('pending','sent','skipped')), sent_at timestamptz, sent_by uuid);
create index on designs(patient_id); create index on treatment_plans(patient_id); create index on reports(patient_id); create index on case_comments(case_id); create index on lab_cases(stage); create index on fac_cases(student_id); create index on campaign_messages(campaign_id); create index on portal_requests(patient_id);
do $$ declare t text; begin
  foreach t in array array['report_templates','reports','treatment_plans','plan_versions','designs','implants','ortho_records','case_comments','lab_products','lab_cases','fac_students','fac_requirements','fac_cases','fac_exams','rad_referrals','portal_requests','insurance_claims','campaigns','campaign_messages'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
