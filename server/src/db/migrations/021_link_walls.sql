-- The six tables of the hub links (lab, faculty, radiology centre) go behind the organisation wall like every other table.
-- A link row is visible only to the two organisations it joins; a link code only to the organisation it belongs to.
-- The other side finds the organisation behind a code it was given through one database function, hub_find_link_code,
-- which shows one row for one exact code and can never list codes.

do $$ declare t text; begin
  foreach t in array array['lab_link_codes','fac_link_codes','rad_link_codes'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    -- read only, and only the one row whose whole code the lookup function was given (the function sets app.code_lookup for its own statement)
    execute format('create policy code_lookup on %I for select using (coalesce(current_setting(''app.code_lookup'', true), '''') <> '''' and upper(replace(code, ''-'', '''')) = current_setting(''app.code_lookup'', true))', t);
  end loop;
end $$;

alter table lab_links enable row level security; alter table lab_links force row level security;
create policy party_wall on lab_links using (nullif(current_setting('app.org_id', true), '')::uuid in (lab_org_id, clinic_org_id)) with check (nullif(current_setting('app.org_id', true), '')::uuid in (lab_org_id, clinic_org_id));
alter table fac_links enable row level security; alter table fac_links force row level security;
create policy party_wall on fac_links using (nullif(current_setting('app.org_id', true), '')::uuid in (faculty_org_id, clinic_org_id)) with check (nullif(current_setting('app.org_id', true), '')::uuid in (faculty_org_id, clinic_org_id));
alter table rad_links enable row level security; alter table rad_links force row level security;
create policy party_wall on rad_links using (nullif(current_setting('app.org_id', true), '')::uuid in (centre_org_id, clinic_org_id)) with check (nullif(current_setting('app.org_id', true), '')::uuid in (centre_org_id, clinic_org_id));

-- Finds the organisation behind one link code. Exact match only: the code is reduced to its 8 letters and digits, anything shorter or longer finds
-- nothing, and only the organisation id, its name and its type come back. It is the only place that sets app.code_lookup, and it clears it again.
create or replace function hub_find_link_code(p_kind text, p_code text) returns table(org_id uuid, name text, type text)
  language plpgsql security definer set search_path = public, pg_temp as $$
declare c text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if length(c) <> 8 or p_kind not in ('lab', 'faculty', 'radiology') then return; end if;
  perform set_config('app.code_lookup', c, true);
  if p_kind = 'lab' then return query select o.id, o.name, o.type from lab_link_codes k join organisations o on o.id = k.org_id where upper(replace(k.code, '-', '')) = c;
  elsif p_kind = 'faculty' then return query select o.id, o.name, o.type from fac_link_codes k join organisations o on o.id = k.org_id where upper(replace(k.code, '-', '')) = c;
  else return query select o.id, o.name, o.type from rad_link_codes k join organisations o on o.id = k.org_id where upper(replace(k.code, '-', '')) = c;
  end if;
  perform set_config('app.code_lookup', '', true);
end $$;
revoke all on function hub_find_link_code(text, text) from public;
do $$ begin execute format('grant execute on function hub_find_link_code(text, text) to %I', current_user); end $$;
