-- The two gaps of the radiology centre link (radlink.ts, radcancel.ts):
-- 1. After the patient arrived at the centre, and until the pictures are delivered, the clinic can no longer cancel alone: it sends a cancellation
--    REQUEST that the centre accepts (charging nothing, the full price, or an amount with a note) or refuses with a reason. The same pattern as the lab's
--    cancellation request (migration 016).
-- 2. Credit notes on an issued monthly statement: a negative statement linked to the original, with lines and a reason. It lowers the clinic's bill once.

-- ---------------------------------------------------------------- 1. cancellation requests, kept in the centre
create table rad_cancel_requests (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id),   -- the centre
  referral_id uuid not null references rad_referrals(id), clinic_org_id uuid not null references organisations(id), order_id uuid not null, order_number int, clinic_name text not null,
  status_at_request text not null, price_at_request numeric(12,2), payer text not null, reason text not null, asked_at timestamptz not null default now(), asked_by text,
  state text not null default 'open' check (state in ('open', 'accepted', 'refused', 'withdrawn')), answered_at timestamptz, answered_by text, answer_reason text,
  charge_kind text check (charge_kind in ('none', 'full', 'amount')), charge numeric(12,2), charge_note text);
-- one open request per referral: the database itself refuses a second one
create unique index rad_cancel_one_open on rad_cancel_requests(referral_id) where state = 'open';
create index on rad_cancel_requests(org_id, state);
alter table rad_cancel_requests enable row level security; alter table rad_cancel_requests force row level security;
create policy org_wall on rad_cancel_requests using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

-- what the centre charges for a referral cancelled after the patient arrived, and when it was cancelled (the month of the statement that bills the charge)
alter table rad_referrals add column cancel_charge numeric(12,2), add column cancelled_at timestamptz;

-- the clinic's side of the request: where it stands, the centre's answer, the charge when the clinic pays, and the history with times
alter table rad_orders add column cancel_state text check (cancel_state in ('asked', 'accepted', 'refused', 'withdrawn')), add column cancel_answer text,
  add column cancel_charge numeric(12,2), add column cancel_at timestamptz, add column cancel_log jsonb not null default '[]';

-- ---------------------------------------------------------------- 2. credit notes on a statement
alter table rad_statements add column kind text not null default 'statement' check (kind in ('statement', 'credit')), add column credit_of uuid references rad_statements(id),
  add column reason text,
  add column carried numeric(12,2) not null default 0,         -- on a credit note: the part above what the clinic still owed, kept as credit for the next statement
  add column carry_applied numeric(12,2) not null default 0;   -- on a statement: credit from earlier credit notes taken off its bill when it was issued
create index on rad_statements(credit_of) where credit_of is not null;
-- a credit line points to the line of the original statement it corrects; a line of a statement can also say why it is there (a cancellation charge)
alter table rad_statement_lines add column credit_line_of uuid references rad_statement_lines(id), add column note text;
