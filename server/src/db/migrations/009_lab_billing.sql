-- Money between a lab organisation and the clinics linked to it: a price list per clinic, invoices from the lab, credit notes, and cancelling a case from the clinic.
-- All three new tables belong to the LAB and are fenced by the organisation wall. A clinic never reads them directly: the server crosses on purpose (asOrg in lablink.ts)
-- and every such query names the clinic, so a clinic gets only its own prices and its own invoices.

-- The price a lab gives to one linked clinic for one product. No row means the product's own price.
create table lab_clinic_prices (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), clinic_org_id uuid not null references organisations(id),
  product_id uuid not null references lab_products(id), price numeric(12,2) not null check (price >= 0),
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (org_id, clinic_org_id, product_id));

-- An invoice from the lab to one clinic, or a credit note (kind = credit, a negative total, linked to the invoice it corrects). Locked once issued.
create table lab_invoices (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), number int not null,
  kind text not null default 'invoice' check (kind in ('invoice', 'credit')), credit_of uuid references lab_invoices(id),
  clinic_org_id uuid not null references organisations(id), clinic_name text not null,
  status text not null default 'draft' check (status in ('draft', 'issued')), issued_on date, issued_by text,
  total numeric(12,2) not null default 0, paid numeric(12,2) not null default 0, note text,
  clinic_expense_id uuid,   -- the bill this invoice became in the clinic (a row of the clinic's expenses)
  created_by uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  unique (org_id, number));
create index on lab_invoices(org_id, clinic_org_id);

-- One line per case. The unique case_id is the database's own guard: a case can be on one invoice only, so it can never be billed twice by the lab.
create table lab_invoice_lines (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references organisations(id), invoice_id uuid not null references lab_invoices(id) on delete cascade,
  case_id uuid unique references lab_cases(id), case_number int, order_id uuid, order_number int, product text, teeth int[] not null default '{}', price numeric(12,2) not null default 0,
  created_at timestamptz not null default now());
create index on lab_invoice_lines(invoice_id);

do $$ declare t text; begin
  foreach t in array array['lab_clinic_prices','lab_invoices','lab_invoice_lines'] loop
    execute format('alter table %I enable row level security', t); execute format('alter table %I force row level security', t);
    execute format('create policy org_wall on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
  end loop;
end $$;

-- A case knows the invoice it is on, and can be cancelled by the clinic before milling starts (it then leaves the board).
alter table lab_cases add column invoice_id uuid references lab_invoices(id), add column cancelled_at timestamptz, add column cancel_reason text;

-- Clinic side. An order can name the product chosen from the lab's price list. A bill can come from a lab invoice,
-- and a per order bill that a lab invoice replaced points to the bill that replaced it.
alter table lab_orders add column lab_product_id uuid, add column lab_product text;
alter table expenses add column lab_invoice_id uuid, add column lab_invoice_number int, add column lab_org_id uuid references organisations(id), add column merged_into uuid references expenses(id);
create index on expenses(lab_invoice_id) where lab_invoice_id is not null;
