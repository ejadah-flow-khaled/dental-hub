-- The dental faculty as its own organisation (organisations.type = 'faculty'), with its own logins, a wall inside it by role,
-- and a link with clinics on the hub for referring a patient to the faculty's screening clinic.
-- The older faculty screens inside a clinic organisation keep working as they did: the role wall below applies only in a faculty organisation.

-- ---------- students and staff who log in
alter table fac_students add column user_id uuid references users(id), add column kind text not null default 'student' check (kind in ('student','intern')), add column year_name text;
create unique index fac_students_login on fac_students(org_id, user_id) where user_id is not null and deleted_at is null;
alter table fac_requirements add column rubric text[] not null default '{}';
alter table fac_cases add column intake_id uuid, add column clinic_id uuid, add column summary text, add column summary_by text, add column summary_at timestamptz;

-- ---------- structure: departments, teaching clinics, academic years, groups, and the role of each member of staff
create table fac_departments (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, name_ar text, note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table fac_clinics (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, name_ar text, department text, chairs int not null default 0, note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table fac_years (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, starts_on date, ends_on date, is_current boolean not null default false,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table fac_groups (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, level text, year_name text, note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
-- role: dean sees everything; head sees one department; supervisor sees one department, and one group of it when grp is set; screening works the intake list only.
create table fac_staff (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), user_id uuid not null references users(id),
  role text not null check (role in ('dean','head','supervisor','screening')), department text, grp text, note text,
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on fac_staff(org_id, user_id);

-- ---------- intake at the screening clinic, and distribution to students
-- A person referred by a clinic has no file here yet: the few facts that crossed are kept on the intake row until the screening clinic opens a file.
create table fac_intake (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), number int not null,
  patient_id uuid references patients(id), p_name text, p_sex text, p_birth_year int, p_phone text,
  department text, requirement_id uuid references fac_requirements(id), need text, note text,
  status text not null default 'received' check (status in ('received','screened','assigned','in_treatment','finished','declined')), status_at timestamptz not null default now(),
  free_program text, fee numeric(12,2) not null default 0, research_consent boolean not null default false, case_id uuid references fac_cases(id),
  source_org_id uuid references organisations(id), source_referral_id uuid, source_clinic text, source_dentist text, reason text,
  screened_by uuid, screened_at timestamptz, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on fac_intake(org_id, status); create index on fac_intake(case_id);

-- ---------- sessions: attendance and materials issued (a plain record, not tied to the stock module)
create table fac_attendance (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), session_on date not null, clinic_id uuid references fac_clinics(id), student_id uuid not null references fac_students(id),
  status text not null check (status in ('present','late','absent','excused')), note text, marked_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (org_id, session_on, student_id));
create table fac_materials (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), session_on date not null default current_date, clinic_id uuid references fac_clinics(id), student_id uuid not null references fac_students(id),
  item text not null, qty numeric(12,2) not null default 1, unit text, note text, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on fac_materials(student_id);

-- ---------- the clinic's side of the link: the faculty as a partner of the clinic, and the referrals it sent
create table fac_partners (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), name text not null, name_ar text, phone text, note text,
  hub_org_id uuid references organisations(id), hub_name text, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create table fac_referrals (id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), number int not null, patient_id uuid not null references patients(id), partner_id uuid not null references fac_partners(id),
  faculty_org_id uuid not null references organisations(id), reason text not null, dentist text not null, sent jsonb not null, intake_id uuid,
  state text not null default 'received' check (state in ('received','screened','assigned','in_treatment','finished','declined')), state_at timestamptz not null default now(),
  summary text, summary_by text, summary_at timestamptz, created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz);
create index on fac_referrals(patient_id);

do $$ declare t text; begin
  foreach t in array array['fac_departments','fac_clinics','fac_years','fac_groups','fac_staff','fac_intake','fac_attendance','fac_materials','fac_partners','fac_referrals'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- These two tables are read from both sides of a link, so they are not fenced per organisation. Every query on them names the caller's organisation.
create table fac_link_codes (org_id uuid primary key references organisations(id), code text not null unique, created_by uuid, created_at timestamptz not null default now());
create table fac_links (id uuid primary key default gen_random_uuid(), faculty_org_id uuid not null references organisations(id), clinic_org_id uuid not null references organisations(id), partner_id uuid not null,
  clinic_name text not null, faculty_name text not null, created_at timestamptz not null default now(), unlinked_at timestamptz, unlinked_by text);
create index on fac_links(faculty_org_id); create index on fac_links(clinic_org_id);

-- ---------- the wall inside a faculty organisation
-- 'all': a dean, or a manager with no narrower role, or any organisation that is not a faculty (the older screens inside a clinic).
-- 'staff': a department head or a supervisor. 'student': a student or intern with a login. 'none': everyone else.
create function fac_role(p_user uuid, p_org uuid, p_manage boolean) returns text language sql stable as $$
  select case
    when (select type from organisations where id = p_org) <> 'faculty' then 'all'
    when exists (select 1 from fac_staff where org_id = p_org and user_id = p_user and deleted_at is null and role = 'dean') then 'all'
    when exists (select 1 from fac_staff where org_id = p_org and user_id = p_user and deleted_at is null and role in ('head','supervisor')) then 'staff'
    when exists (select 1 from fac_students where org_id = p_org and user_id = p_user and deleted_at is null) then 'student'
    when p_manage then 'all' else 'none' end
$$;
-- May this user see something that belongs to this student in this department? (A case belongs to the department of its requirement.)
create function fac_sees(p_user uuid, p_org uuid, p_manage boolean, p_student uuid, p_department text) returns boolean language sql stable as $$
  select case fac_role(p_user, p_org, p_manage)
    when 'all' then true
    when 'staff' then exists (select 1 from fac_staff s left join fac_students st on st.id = p_student
        where s.org_id = p_org and s.user_id = p_user and s.deleted_at is null and s.role in ('head','supervisor') and s.department = p_department and (s.role = 'head' or s.grp is null or s.grp = st.grp))
    when 'student' then p_student = (select id from fac_students where org_id = p_org and user_id = p_user and deleted_at is null limit 1)
    else false end
$$;
-- May this user see this student at all? A head sees every student who has work to do in the department: a requirement of the department for the
-- student's year, a case in it, or the department written on the student. A supervisor the same, and only the students of their group when one is set.
create function fac_sees_student(p_user uuid, p_org uuid, p_manage boolean, p_student uuid) returns boolean language sql stable as $$
  select case fac_role(p_user, p_org, p_manage)
    when 'all' then true
    when 'staff' then exists (select 1 from fac_staff s join fac_students st on st.id = p_student
        where s.org_id = p_org and s.user_id = p_user and s.deleted_at is null and s.role in ('head','supervisor') and (s.role = 'head' or s.grp is null or s.grp = st.grp)
          and (st.department = s.department
            or exists (select 1 from fac_requirements r where r.org_id = p_org and r.deleted_at is null and r.department = s.department and (r.level is null or r.level = st.level))
            or exists (select 1 from fac_cases c join fac_requirements r on r.id = c.requirement_id where c.student_id = st.id and c.deleted_at is null and r.department = s.department)))
    when 'student' then p_student = (select id from fac_students where org_id = p_org and user_id = p_user and deleted_at is null limit 1)
    else false end
$$;
