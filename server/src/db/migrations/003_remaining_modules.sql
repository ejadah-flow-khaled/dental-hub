-- Phases 3 to 7: imaging, clinical records, labs, expenses, treasury, inventory, CRM, messages, insurance approvals, tasks, attendance, salaries.
alter table organisations add column settings jsonb not null default '{}';

create table studies (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  patient_id uuid not null references patients(id), doctor_id uuid references users(id),
  kind text not null check (kind in ('periapical','bitewing','panoramic','cephalometric','cbct','photo','scan','document')),
  title text, taken_on date not null default current_date, teeth int[] not null default '{}', note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on studies(patient_id);
create table study_files (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), study_id uuid not null references studies(id),
  name text not null, mime text not null, size bigint not null, sha256 text not null,
  created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create index on study_files(study_id);
-- share_links has no organisation wall on purpose: a visitor has no organisation. Rows are found only by the hash of an unguessable token.
create table share_links (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), study_id uuid not null references studies(id),
  token_hash text not null unique, expires_at timestamptz not null, revoked_at timestamptz, views int not null default 0,
  created_by uuid, created_at timestamptz not null default now());
create table cases (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  patient_id uuid not null references patients(id), doctor_id uuid references users(id), title text not null,
  kind text not null default 'other' check (kind in ('implant','orthodontic','prosthetic','surgical','endodontic','other')),
  status text not null default 'open' check (status in ('open','planning','in_treatment','done')), summary text, study_ids uuid[] not null default '{}',
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on cases(patient_id);

create table patient_forms (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id),
  kind text not null check (kind in ('medical','clinical')), answers jsonb not null default '{}', alerts text[] not null default '{}',
  updated_by uuid, updated_at timestamptz not null default now(), unique (patient_id, kind));
create table encounters (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  patient_id uuid not null references patients(id), appointment_id uuid references appointments(id), doctor_id uuid references users(id),
  visit_on date not null default current_date, complaint text, findings text, diagnosis text, treatment text, next_plan text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on encounters(patient_id);
create table perio_exams (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id),
  doctor_id uuid references users(id), exam_on date not null default current_date, data jsonb not null default '{}', note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on perio_exams(patient_id);
create table prescriptions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id),
  doctor_id uuid references users(id), number int, issued_on date not null default current_date, lines jsonb not null default '[]', note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on prescriptions(patient_id);

create table associates (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  kind text not null check (kind in ('lab','supplier','insurance','doctor','other')), name text not null, name_ar text, phone text, contact text, address text, note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table expense_categories (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, name_ar text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table expenses (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), number int,
  category_id uuid references expense_categories(id), associate_id uuid references associates(id), title text not null,
  amount numeric(12,2) not null check (amount >= 0), paid numeric(12,2) not null default 0, spent_on date not null default current_date, due_on date, note text, source text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on expenses(org_id, spent_on);
create table lab_orders (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), number int,
  patient_id uuid not null references patients(id), lab_id uuid references associates(id), doctor_id uuid references users(id),
  item text not null, teeth int[] not null default '{}', shade text,
  status text not null default 'draft' check (status in ('draft','sent','in_lab','received','try_in','delivered','remake','canceled')),
  sent_on date, due_on date, received_on date, cost numeric(12,2) not null default 0, note text, expense_id uuid references expenses(id),
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on lab_orders(org_id, status); create index on lab_orders(patient_id);
create table treasuries (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  name text not null, name_ar text, kind text not null default 'cash' check (kind in ('cash','bank','wallet')), opening numeric(14,2) not null default 0,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
-- amount is signed: money in is positive, money out is negative. The balance of a box is its opening plus the sum of its moves.
create table treasury_moves (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  treasury_id uuid not null references treasuries(id), amount numeric(14,2) not null,
  kind text not null check (kind in ('patient_payment','payment_reversal','expense_payment','transfer','deposit','withdrawal','other_income','salary','adjustment')),
  ref_id uuid, note text, moved_at timestamptz not null default now(), created_by uuid, created_at timestamptz not null default now());
create index on treasury_moves(treasury_id, moved_at); create index on treasury_moves(ref_id);
create table expense_payments (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  expense_id uuid not null references expenses(id), treasury_id uuid references treasuries(id), amount numeric(12,2) not null check (amount > 0),
  paid_on date not null default current_date, note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table treasury_closings (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), treasury_id uuid not null references treasuries(id),
  day date not null, expected numeric(14,2) not null, counted numeric(14,2) not null, note text, created_by uuid, created_at timestamptz not null default now(), unique (treasury_id, day));

create table items (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), sku text, name text not null, name_ar text,
  category text, unit text not null default 'piece', min_qty numeric(12,2) not null default 0, cost numeric(12,2) not null default 0,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table stock_moves (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid not null references branches(id),
  item_id uuid not null references items(id), qty numeric(12,2) not null, kind text not null check (kind in ('opening','purchase','usage','transfer','adjustment')),
  unit_cost numeric(12,2), associate_id uuid references associates(id), patient_id uuid references patients(id), note text,
  moved_at timestamptz not null default now(), created_by uuid, created_at timestamptz not null default now());
create index on stock_moves(item_id, branch_id);

create table leads (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), number int,
  name text not null, phone text, source text, interest text,
  stage text not null default 'new' check (stage in ('new','contacted','interested','booked','won','lost')),
  owner_id uuid references users(id), next_follow_up date, note text, lost_reason text, patient_id uuid references patients(id), last_contact_at timestamptz,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on leads(org_id, stage);
create table lead_activities (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), lead_id uuid not null references leads(id),
  kind text not null check (kind in ('call','whatsapp','sms','visit','note')), outcome text, note text, at timestamptz not null default now(), created_by uuid);
create index on lead_activities(lead_id);
create table message_templates (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null,
  kind text not null check (kind in ('appointment_reminder','appointment_confirmation','birthday','recall','balance','lead_follow_up','custom')),
  channel text not null default 'whatsapp' check (channel in ('whatsapp','sms')), lang text not null default 'ar' check (lang in ('ar','en')), body text not null,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table message_log (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid references patients(id), lead_id uuid references leads(id),
  ref_id uuid, kind text not null, channel text not null, phone text, body text not null, sent_at timestamptz not null default now(), created_by uuid);
create index on message_log(ref_id); create index on message_log(patient_id);

create table insurance_approvals (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id), number int,
  patient_id uuid not null references patients(id), company_id uuid references associates(id), policy_no text, doctor_id uuid references users(id),
  items jsonb not null default '[]', requested numeric(12,2) not null default 0, approved numeric(12,2) not null default 0,
  status text not null default 'draft' check (status in ('draft','submitted','approved','partly_approved','rejected','expired','used')),
  approval_no text, submitted_on date, decided_on date, valid_until date, note text, invoice_id uuid references invoices(id),
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on insurance_approvals(patient_id);

create table tasks (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  title text not null, note text, assignee_id uuid references users(id), due_on date, status text not null default 'open' check (status in ('open','done')),
  priority text not null default 'normal' check (priority in ('low','normal','high')), patient_id uuid references patients(id), done_at timestamptz,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table attendance (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  user_id uuid not null references users(id), clock_in timestamptz not null default now(), clock_out timestamptz, note text);
create index on attendance(user_id, clock_in);
create table salary_profiles (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), user_id uuid not null references users(id),
  base numeric(12,2) not null default 0, commission_pct numeric(5,2) not null default 0, updated_at timestamptz not null default now(), unique (org_id, user_id));
create table payroll (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), user_id uuid not null references users(id), month text not null,
  base numeric(12,2) not null default 0, commission numeric(12,2) not null default 0, bonus numeric(12,2) not null default 0, deduction numeric(12,2) not null default 0,
  paid_at timestamptz, expense_id uuid references expenses(id), created_by uuid, created_at timestamptz not null default now(), unique (org_id, user_id, month));

do $$ declare t text; begin
  foreach t in array array['studies','study_files','cases','patient_forms','encounters','perio_exams','prescriptions','associates','expense_categories','expenses','lab_orders','treasuries',
    'treasury_moves','expense_payments','treasury_closings','items','stock_moves','leads','lead_activities','message_templates','message_log','insurance_approvals','tasks','attendance','salary_profiles','payroll'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
alter table rooms add column created_by uuid, add column created_at timestamptz not null default now(), add column updated_at timestamptz not null default now(), add column deleted_at timestamptz;
alter table visit_types add column created_by uuid, add column created_at timestamptz not null default now(), add column updated_at timestamptz not null default now(), add column deleted_at timestamptz;
