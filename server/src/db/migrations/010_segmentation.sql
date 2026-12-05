-- CBCT segmentation jobs. A job runs in the background on the server; its state is kept here so that the screen can show it after a reload.
-- The result is a new study in the patient's file (surfaces as STL files plus a packed label map); this row links that study to the CBCT study it came from.
create table seg_jobs (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  study_id uuid not null references studies(id), patient_id uuid not null references patients(id),
  method text not null, params jsonb not null default '{}',
  state text not null default 'queued' check (state in ('queued','running','done','failed')), percent int not null default 0, step text,
  error text, result jsonb, result_study_id uuid references studies(id),
  created_by uuid, created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz);
create index on seg_jobs(study_id, created_at desc);
-- at most one waiting or running job per scan, also when two requests arrive at the same moment
create unique index seg_jobs_one_active on seg_jobs(study_id) where state in ('queued','running');
alter table seg_jobs enable row level security; alter table seg_jobs force row level security;
create policy org_wall on seg_jobs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
