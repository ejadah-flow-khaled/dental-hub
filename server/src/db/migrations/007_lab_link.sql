-- A dental lab that is its own organisation on the hub, linked to the lab orders of clinics.
-- The lab shows a link code; a clinic types it on the lab's card. Only then can the clinic send orders to that lab.
alter table associates add column hub_org_id uuid references organisations(id);
alter table lab_cases add column source_org_id uuid references organisations(id), add column source_order_id uuid;
alter table lab_orders add column hub_case_id uuid, add column hub_case_number int, add column hub_stage text, add column hub_stage_at timestamptz;
-- These two tables are read from both sides of a link, so they are not fenced per organisation. Every query on them names the caller's organisation.
create table lab_link_codes (org_id uuid primary key references organisations(id), code text not null unique, created_by uuid, created_at timestamptz not null default now());
create table lab_links (id uuid primary key default gen_random_uuid(), lab_org_id uuid not null references organisations(id), clinic_org_id uuid not null references organisations(id), associate_id uuid not null,
  clinic_name text not null, lab_name text not null, created_at timestamptz not null default now(), unlinked_at timestamptz, unlinked_by text);
create index on lab_links(lab_org_id); create index on lab_links(clinic_org_id); create index on lab_cases(source_order_id);
