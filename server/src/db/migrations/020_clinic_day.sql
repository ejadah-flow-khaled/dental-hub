-- What blocks a real clinic day on the patient side: attachments of incoming mail, follow up of addresses whose mail came back,
-- and one switch that requires two factor login for everyone in an organisation. Nothing here switches anything on by itself.

-- 1. Attachments of incoming mail. The message keeps where it sits in the mailbox (its UID and the mailbox's UIDVALIDITY), so one attachment
-- can be fetched later on demand, by that UID and the part number. Nothing is fetched on the timer.
alter table msg_inbound add column imap_uid bigint, add column imap_validity bigint,
  add column bounce_kind text check (bounce_kind in ('permanent', 'temporary'));   -- for delivery failure reports: refused for good, or delayed

-- One row per attachment that someone opened: what it really is (read from its first bytes, not from its name), where it is kept, or why it was refused.
-- The file itself is kept once per clinic and content (its sha256), outside the database.
create table msg_attachments (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  inbound_id uuid not null references msg_inbound(id), part text not null,
  name text not null, declared_type text, size bigint, sha256 text, real_type text, kind text,
  state text not null check (state in ('fetched', 'refused', 'gone')), reason text,
  fetched_at timestamptz, fetched_by uuid, saved_study_id uuid references studies(id), saved_at timestamptz, saved_by uuid,
  created_at timestamptz not null default now(),
  unique (inbound_id, part));

-- 2. Email addresses to fix. One open item per patient: an address that a mail server refused (the patient is flagged and nothing more is sent to it),
-- or an address with three delay reports in three days (not flagged: the mail servers are still trying). The item is closed when the address is
-- corrected, confirmed as right, or the patient is switched to "no email"; whichever screen does it, a trigger closes the item.
create table email_fix (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid not null references patients(id),
  address text not null, kind text not null check (kind in ('refused', 'delays')), reason text, failures int not null default 1,
  first_at timestamptz not null default now(), last_at timestamptz not null default now(),
  state text not null default 'open' check (state in ('open', 'corrected', 'confirmed', 'no_email')), assigned_to uuid references users(id),
  closed_at timestamptz, closed_by uuid, new_address text, created_at timestamptz not null default now());
create unique index email_fix_one_open on email_fix(org_id, patient_id) where state = 'open';
create index on email_fix(org_id, state);

-- Which failed sends were already looked at (a refusal at the moment of sending), and which were sent again after a correction.
create table email_fix_events (org_id uuid not null references organisations(id), outbox_id uuid primary key references msg_outbox(id),
  seen_at timestamptz, resent_at timestamptz, new_outbox_id uuid, fix_id uuid references email_fix(id));

create function email_fix_follow() returns trigger language plpgsql as $$
begin
  if new.email is distinct from old.email then
    update email_fix set state = 'corrected', closed_at = now(), new_address = new.email where patient_id = new.id and state = 'open';
  elsif new.no_email and not coalesce(old.no_email, false) then
    update email_fix set state = 'no_email', closed_at = now() where patient_id = new.id and state = 'open';
  elsif old.email_bad and not new.email_bad then
    update email_fix set state = 'confirmed', closed_at = now() where patient_id = new.id and state = 'open' and kind = 'refused';
  end if;
  return new;
end $$;
create trigger email_fix_follow after update of email, no_email, email_bad on patients for each row execute function email_fix_follow();

do $$ declare t text; begin
  foreach t in array array['msg_attachments', 'email_fix', 'email_fix_events'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- 3. Two factor login required for everyone in an organisation (a clinic, a lab, a faculty, a radiology centre), on top of the group rules.
-- The deadline is the moment it was switched on plus the grace days; with group rules too, the earliest deadline counts.
alter table organisations
  add column require_2fa boolean not null default false,
  add column require_2fa_since timestamptz,
  add column require_2fa_grace_days int not null default 0 check (require_2fa_grace_days between 0 and 30);
