-- Patient portal login: a patient signs in with the mobile number and a password on the clinic's own portal address.
-- Nothing secret is stored readable: passwords with the same slow hash as staff passwords, activation codes and session tokens only as hashes.

-- The short public code of a clinic in the portal address (/p/<code>). It is not a secret; it only says which clinic the page belongs to.
alter table organisations add column portal_code text;
update organisations set portal_code = substr(md5(id::text || random()::text), 1, 8) where portal_code is null;
alter table organisations alter column portal_code set default substr(md5(gen_random_uuid()::text), 1, 8);
alter table organisations alter column portal_code set not null;
create unique index organisations_portal_code on organisations (portal_code);

-- One login per clinic and mobile number. A parent and children who share a number share this login and its password.
create table portal_logins (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  phone text not null, password_hash text not null,
  fails int not null default 0, locked_until timestamptz, last_login_at timestamptz, password_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, phone));

-- One portal account per patient file. It joins a login only after its own activation code was typed.
create table portal_accounts (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  patient_id uuid not null unique references patients(id), login_id uuid references portal_logins(id),
  phone text not null, status text not null default 'pending' check (status in ('pending','active','disabled')),
  code_hash text, code_kind text check (code_kind in ('activation','reset')), code_expires_at timestamptz, code_fails int not null default 0, code_issued_by uuid, code_issued_at timestamptz,
  activated_at timestamptz, disabled_at timestamptz, last_login_at timestamptz,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index portal_accounts_phone on portal_accounts (org_id, phone);
create index portal_accounts_login on portal_accounts (login_id);

-- Portal sessions are separate from staff sessions: their own table, their own cookie, a random token kept only as a hash.
create table portal_sessions (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  login_id uuid not null references portal_logins(id), account_id uuid references portal_accounts(id),
  token_hash text not null unique, created_at timestamptz not null default now(), last_seen_at timestamptz not null default now(), ended_at timestamptz, ended_why text);
create index portal_sessions_login on portal_sessions (login_id) where ended_at is null;

do $$ declare t text; begin
  foreach t in array array['portal_logins','portal_accounts','portal_sessions'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;
