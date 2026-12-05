-- Data brought in from the clinic's earlier system (Settings, Import). Each file is one batch; each row it added or changed is listed
-- with what the record held before, so IT can undo a batch within 7 days if nothing was added to those records since.
-- Only counts go to the audit log; the rows themselves stay here, inside the organisation's wall.
create table import_batches (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),
  kind text not null check (kind in ('patients','procedures','staff','appointments')),
  file_name text, rows_total int not null default 0, added int not null default 0, updated int not null default 0, skipped int not null default 0, errors int not null default 0,
  on_existing text not null default 'skip' check (on_existing in ('skip','update')),
  created_by uuid references users(id), created_at timestamptz not null default now(),
  undone_at timestamptz, undone_by uuid references users(id)
);
create table import_rows (
  id bigint generated always as identity primary key, org_id uuid not null references organisations(id),
  batch_id uuid not null references import_batches(id) on delete cascade,
  entity text not null, row_id uuid not null, action text not null check (action in ('add','update')), before jsonb
);
create index on import_rows(batch_id);
create index on import_batches(org_id, created_at);
do $$ declare t text; begin
  foreach t in array array['import_batches','import_rows'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- Who may import: IT and the groups that already manage users (managers). Undo and the go live list stay with IT (settings.groups.manage).
do $$ declare o uuid; begin
  for o in select id from organisations loop
    perform set_config('app.org_id', o::text, true);
    update permission_groups set permissions = array_append(permissions, 'settings.import')
     where 'settings.users.manage' = any(permissions) and not ('settings.import' = any(permissions));
  end loop;
  perform set_config('app.org_id', '', true);
end $$;
