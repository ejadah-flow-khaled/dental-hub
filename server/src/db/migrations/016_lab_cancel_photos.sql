-- Finishing the link between a clinic and a lab organisation: cancelling a case at any stage, and photos of the finished work before shipping.
-- Both new tables belong to the LAB and sit behind the organisation wall. A clinic never reads them directly: the server crosses on purpose (asOrg in lablink.ts)
-- and every such query names the clinic and its own order, so a clinic sees only the requests and photos of its own cases.

-- A cancellation request from the clinic for a case the lab already started milling. The lab answers it: accept (with what it charges) or refuse (with a reason).
-- The clinic can withdraw it while it is open. One open request per case at a time.
create table lab_cancel_requests (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), case_id uuid not null references lab_cases(id),
  clinic_org_id uuid not null references organisations(id), order_id uuid not null, order_number int, clinic_name text not null,
  stage_at_request text not null, price_at_request numeric(12,2) not null default 0,
  reason text not null, asked_at timestamptz not null default now(),
  state text not null default 'open' check (state in ('open', 'accepted', 'refused', 'withdrawn')),
  answered_at timestamptz, answered_by text, answer_reason text,
  charge_kind text check (charge_kind in ('none', 'full', 'amount')), charge numeric(12,2), charge_note text,
  created_at timestamptz not null default now());
create index on lab_cancel_requests(case_id);
create unique index lab_cancel_requests_one_open on lab_cancel_requests(case_id) where state = 'open';

-- A photo of the finished work, added by the lab at the ready or shipped stage. The picture itself is kept in the file store of the lab (files/<lab organisation>/<photo id>).
-- The same picture is stored once per case.
create table lab_case_photos (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), case_id uuid not null references lab_cases(id),
  name text not null, mime text not null, size bigint not null, sha256 text not null,
  created_by uuid, created_by_name text, created_at timestamptz not null default now(), deleted_at timestamptz);
create index on lab_case_photos(case_id);
create unique index lab_case_photos_once on lab_case_photos(case_id, sha256) where deleted_at is null;

do $$ declare t text; begin
  foreach t in array array['lab_cancel_requests','lab_case_photos'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- What the lab charges for a case it agreed to cancel after work started. A cancelled case with a charge above zero can be put on a lab invoice like a delivered case.
alter table lab_cases add column cancel_charge numeric(12,2), add column cancel_charge_note text;
-- A case can require at least one photo before it is shipped. New cases take the lab's own setting (organisations.settings, key lab_photos_required, off by default).
alter table lab_cases add column photos_required boolean not null default false;

-- Clinic side: where the cancellation request of an order stands, the lab's answer, and the history with times (order facts only).
alter table lab_orders add column hub_cancel_state text check (hub_cancel_state in ('asked', 'accepted', 'refused', 'withdrawn')),
  add column hub_cancel_reason text, add column hub_cancel_answer text, add column hub_cancel_charge numeric(12,2), add column hub_cancel_at timestamptz,
  add column hub_cancel_log jsonb not null default '[]', add column hub_photos int not null default 0;
