-- Staff: the rule "two factor login required" on a permission group.
-- The deadline of a group is the moment the rule was switched on plus its grace days. After it, a member without two factor gets a limited session.
alter table permission_groups
  add column require_2fa boolean not null default false,
  add column require_2fa_since timestamptz,
  add column require_2fa_grace_days int not null default 0 check (require_2fa_grace_days between 0 and 30);

-- Patient portal: an optional second step (a code by email after the password). Off unless the clinic switches it on.
alter table organisations add column portal_second_step boolean not null default false;

-- Patient portal: codes sent by email. "forgot" sets the password again without the clinic; "second_step" is typed after the password.
-- Only a keyed hash of the code is kept here. The email itself waits in the outbox until it is sent; its text is wiped once the code is used or dead.
create table portal_email_codes (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  login_id uuid references portal_logins(id),   -- empty for an activation code sent by email: that account has no login yet
  account_id uuid references portal_accounts(id),
  kind text not null check (kind in ('forgot','second_step','activation')),
  code_hash text, expires_at timestamptz not null, fails int not null default 0, used_at timestamptz, dead_at timestamptz,
  outbox_id uuid, wiped_at timestamptz, created_at timestamptz not null default now());
create index portal_email_codes_login on portal_email_codes (login_id, kind, created_at desc);
create index portal_email_codes_unwiped on portal_email_codes (org_id) where wiped_at is null and outbox_id is not null;

alter table portal_email_codes enable row level security;
alter table portal_email_codes force row level security;
create policy org_wall on portal_email_codes using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
