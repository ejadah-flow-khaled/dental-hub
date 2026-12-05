-- The shared record engine stamps every change with updated_at.
do $$ declare t text; begin
  foreach t in array array['report_templates','reports','treatment_plans','designs','implants','ortho_records','case_comments','lab_products','lab_cases','fac_students','fac_requirements','fac_cases','fac_exams','rad_referrals','portal_requests','insurance_claims','campaigns'] loop
    execute format('alter table %I add column updated_at timestamptz not null default now()', t);
  end loop;
end $$;
