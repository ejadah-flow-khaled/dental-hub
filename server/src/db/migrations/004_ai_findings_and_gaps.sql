-- AI findings with dentist review, the list of installed analysis engines, and fields the spec asked for that were missing.
create table ai_models (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), key text not null, name text not null, version text not null,
  kind text not null, licence text not null, source text, runs_on text not null, accuracy_note text not null, installed_at timestamptz not null default now(), unique (org_id, key, version));
-- A finding is a suggestion until a dentist accepts, edits or rejects it. x, y, w, h are fractions of the picture (0 to 1).
create table findings (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  patient_id uuid not null references patients(id), study_id uuid not null references studies(id), file_id uuid not null references study_files(id),
  model_key text not null, model_version text not null, kind text not null, label text not null, tooth int,
  x numeric(7,5) not null, y numeric(7,5) not null, w numeric(7,5) not null, h numeric(7,5) not null, confidence numeric(4,3) not null check (confidence between 0 and 1),
  status text not null default 'suggested' check (status in ('suggested','accepted','edited','rejected')), note text, tooth_condition_id uuid references tooth_conditions(id),
  reviewed_by uuid references users(id), reviewed_at timestamptz, created_by uuid, created_at timestamptz not null default now(), deleted_at timestamptz);
create index on findings(file_id); create index on findings(patient_id);
alter table encounters add column symptoms text, add column tests_ordered text, add column test_results text, add column measurements text;
alter table leads add column deal_size numeric(12,2), add column score int check (score between 1 and 5), add column tags text[] not null default '{}';
do $$ declare t text; begin
  foreach t in array array['ai_models','findings'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
