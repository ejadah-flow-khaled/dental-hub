-- Sending email and WhatsApp from inside the system.
-- Every message the system sends is one row of msg_outbox. A worker inside the server sends the queued rows; nothing is sent by the browser.
-- Email goes through the clinic's own mailbox (free). WhatsApp goes through Meta's official Cloud API and stays OFF until the owner enters his own
-- Meta credentials, because Meta charges per delivered message.

-- The patient's own choice, per channel. no_marketing (migration 005) stays the choice about offers on any channel.
alter table patients add column no_email boolean not null default false, add column no_whatsapp boolean not null default false;

-- The log the screens already read (reminders marked as sent, the patient's history) now also carries what the system sent and what the patient wrote back.
alter table message_log add column outbox_id uuid, add column direction text not null default 'out' check (direction in ('out', 'in'));
alter table campaign_messages add column outbox_id uuid;

-- Settings of one clinic. "config" holds what may be shown to IT again (server name, sender, limits, template names).
-- "secrets" holds the mailbox password, the WhatsApp token, the app secret and the webhook check word, each one encrypted
-- (AES 256 GCM, key derived from the secret file kept on the machine), so a copy of the database alone cannot read them. No endpoint returns them.
create table msg_settings (
  org_id uuid primary key references organisations(id), config jsonb not null default '{}', secrets jsonb not null default '{}',
  updated_by uuid, updated_at timestamptz not null default now());

-- Where the worker and Meta's webhook find a clinic without being logged in: a random address part per clinic. It holds no patient data.
create table msg_hooks (hook text primary key, org_id uuid not null unique references organisations(id), created_at timestamptz not null default now());

create table msg_outbox (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), branch_id uuid references branches(id),
  patient_id uuid references patients(id), channel text not null check (channel in ('email', 'whatsapp')),
  to_addr text not null, subject text, body text not null,
  template text, vars jsonb not null default '{}',          -- WhatsApp only: the approved template and its values, used outside the 24 hour window
  purpose text not null check (purpose in ('reminder', 'campaign', 'plan_link', 'portal', 'invoice', 'free_text', 'test')),
  ref_id uuid,                                               -- the appointment, plan, invoice or campaign message this is about
  state text not null default 'queued' check (state in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled')),
  reason text, tries int not null default 0, next_try_at timestamptz not null default now(), claimed_at timestamptz,
  provider_id text,                                          -- the mail server's message id, or WhatsApp's message id (the webhook finds the row by it)
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  sent_at timestamptz, delivered_at timestamptz, read_at timestamptz);
create index on msg_outbox(org_id, state, next_try_at);
create index on msg_outbox(patient_id);
create index on msg_outbox(provider_id) where provider_id is not null;

-- What patients write back on WhatsApp (only when the clinic connected the webhook). It opens the 24 hour window and carries the word STOP.
create table msg_inbound (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), patient_id uuid references patients(id),
  channel text not null default 'whatsapp', from_addr text not null, body text, provider_id text, received_at timestamptz not null default now(),
  unique (org_id, provider_id));
create index on msg_inbound(org_id, from_addr, received_at desc);

do $$ declare t text; begin
  foreach t in array array['msg_settings', 'msg_outbox', 'msg_inbound'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- The new permission goes to the groups that already manage permission groups (IT), so an installed clinic does not have to be seeded again.
-- The groups sit behind the organisation wall, so the migration steps into each organisation in turn.
do $$ declare o uuid; begin
  for o in select id from organisations loop
    perform set_config('app.org_id', o::text, true);
    update permission_groups set permissions = array_append(permissions, 'settings.messaging.manage')
     where 'settings.groups.manage' = any(permissions) and not ('settings.messaging.manage' = any(permissions));
  end loop;
  perform set_config('app.org_id', '', true);
end $$;
