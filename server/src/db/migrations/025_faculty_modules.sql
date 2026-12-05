-- The faculty gets the patient portal, the CRM and lab orders to an outside lab (sixth and seventh rounds, 5 December 2026).
-- Lab orders made by a student for a patient of one of their own cases wait for a supervisor's approval before they can go to the lab:
-- the same idea as the step sign off. The order keeps the case it belongs to, who asked, and the supervisor's answer.
alter table lab_orders add column fac_case_id uuid references fac_cases(id), add column fac_requested_by uuid references users(id),
  add column fac_approval text check (fac_approval in ('waiting','approved','returned')), add column fac_approved_by uuid references users(id),
  add column fac_approved_at timestamptz, add column fac_return_note text;
create index lab_orders_fac_case on lab_orders(fac_case_id) where fac_case_id is not null;
