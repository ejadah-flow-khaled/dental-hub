-- Two factor login: the secret of the authenticator app is stored encrypted, recovery codes only as hashes.
alter table users
  add column totp_secret_enc text,
  add column totp_enabled boolean not null default false,
  add column totp_recovery text[] not null default '{}',
  add column totp_last_step bigint,
  add column totp_fails int not null default 0,
  add column totp_locked_until timestamptz;
