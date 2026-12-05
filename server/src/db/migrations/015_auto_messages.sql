-- Automatic messages on a timer, and the inbox for replies and delivery failures that come back by email.
-- Everything here is OFF until a clinic switches it on: no rule sends by itself after this migration, and no mailbox is read.

-- The patient's language for texts the system writes by itself (empty: Arabic when the name is written in Arabic letters, English otherwise),
-- and a flag on an email address that a mail server reported as not existing. The flag refuses the next send until staff correct the address.
alter table patients add column lang text check (lang in ('ar', 'en')), add column email_bad boolean not null default false, add column email_bad_reason text;
create function patients_email_changed() returns trigger language plpgsql as $$
begin
  if new.email is distinct from old.email then new.email_bad := false; new.email_bad_reason := null; end if;
  return new;
end $$;
create trigger patients_email_changed before update of email on patients for each row execute function patients_email_changed();

-- One more kind of message template: the thank you after a visit.
alter table message_templates drop constraint message_templates_kind_check;
alter table message_templates add constraint message_templates_kind_check check (kind in ('appointment_reminder', 'appointment_confirmation', 'birthday', 'recall', 'balance', 'lead_follow_up', 'custom', 'after_visit'));

-- The automatic rules of one clinic. A rule that has no row here is off and has its default values.
create table msg_auto_rules (
  org_id uuid not null references organisations(id),
  kind text not null check (kind in ('reminder_1', 'reminder_2', 'after_visit', 'recall', 'birthday', 'balance')),
  is_on boolean not null default false,
  channel text not null default 'email' check (channel in ('email', 'whatsapp')),
  amount int not null,                                        -- hours before or after, months without a visit, or days between balance reminders
  send_from text not null default '09:00', send_to text not null default '21:00',   -- sending hours, clinic time
  lang text not null default 'auto' check (lang in ('auto', 'ar', 'en')),
  template_ar uuid, template_en uuid,                          -- a chosen message template per language; empty means the newest template of that kind, or the built in text
  switched_on_at timestamptz, updated_by uuid, updated_at timestamptz not null default now(),
  primary key (org_id, kind));

-- What the scheduler decided, once per rule and subject (the key). The unique key is what makes "exactly once" hold
-- across restarts and across two servers: whoever inserts the row first sends, everyone else finds it there.
create table msg_auto_log (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  rule text not null, list_kind text not null,                 -- list_kind is the name of the matching reminder list in the CRM
  key text not null, patient_id uuid references patients(id), ref_id uuid,
  state text not null check (state in ('queued', 'skipped')), reason text, outbox_id uuid,
  due_at timestamptz, at timestamptz not null default now(),
  unique (org_id, rule, key));
create index on msg_auto_log(org_id, at desc);
create index on msg_auto_log(ref_id, list_kind);

-- One line per clinic and day, so the daily summary is written to the audit log once.
create table msg_auto_days (org_id uuid not null references organisations(id), day date not null, primary key (org_id, day));

-- Reading the clinic's mailbox (IMAP): settings, the encrypted password, and how far the reader got.
create table msg_inbox_settings (
  org_id uuid primary key references organisations(id), config jsonb not null default '{}', secret text,
  uidvalidity bigint, last_uid bigint, checked_at timestamptz, last_ok_at timestamptz, last_error text,
  updated_by uuid, updated_at timestamptz not null default now());

-- What comes in. The table already held WhatsApp messages; email replies, automatic replies and delivery failures join it.
alter table msg_inbound
  add column kind text not null default 'message' check (kind in ('message', 'auto', 'bounce')),
  add column subject text, add column from_name text, add column to_addr text,
  add column attachments jsonb not null default '[]',         -- names and sizes only; the files stay in the mailbox
  add column outbox_id uuid,                                    -- the message of ours that this one answers, or that came back
  add column read_at timestamptz, add column read_by uuid, add column assigned_to uuid, add column linked_by uuid;
create index on msg_inbound(org_id, patient_id, received_at desc);
create index on msg_inbound(org_id) where read_at is null;

do $$ declare t text; begin
  foreach t in array array['msg_auto_rules', 'msg_auto_log', 'msg_auto_days', 'msg_inbox_settings'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- Who may switch the automatic rules: IT, and the groups that already manage the clinic profile (managers). Mailbox passwords stay with IT.
do $$ declare o uuid; begin
  for o in select id from organisations loop
    perform set_config('app.org_id', o::text, true);
    update permission_groups set permissions = array_append(permissions, 'messages.auto.manage')
     where ('settings.messaging.manage' = any(permissions) or 'settings.clinic.manage' = any(permissions)) and not ('messages.auto.manage' = any(permissions));
  end loop;
  perform set_config('app.org_id', '', true);
end $$;
