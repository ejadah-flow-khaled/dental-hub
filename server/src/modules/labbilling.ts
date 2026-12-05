/**
 * Money between a lab organisation and the clinics linked to it: the lab's price list per clinic, invoices from the lab to the clinic, credit notes,
 * and the clinic cancelling a case that is still early at the lab.
 *
 * THE BILLING RULE (one rule, proven in hub_lab2.test.ts):
 *   An issued lab invoice becomes ONE bill in the clinic (a row of the clinic's expenses on the lab's card) and REPLACES the per order bills of the orders on it.
 *   Each per order bill is closed and points to the invoice bill (merged_into), its payments move to the invoice bill, and the order points to the invoice bill.
 *   So an order is billed exactly once at any moment: by its own bill before the invoice, by the invoice bill after it.
 *   The clinic's totals (amount, paid, remaining) are the same before and after when the invoice carries the price the order bill had.
 *   When the lab invoiced another price, the total moves by exactly that difference, because the lab's invoice is the bill of record.
 *   On the lab side a case can be on one invoice only (unique case_id on the lines), so the lab cannot bill a case twice either.
 *
 * What crosses between the two organisations: order numbers, case numbers, products, teeth, prices, totals and paid amounts. Never a patient name or phone.
 * Every crossing writes an audit line in BOTH organisations.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { asOrg } from './lablink';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
type Who = { orgId: string; userId?: string | null; name?: string };

/** Stages where the clinic can still cancel: nothing was milled yet. */
export const BEFORE_MILLING = ['received', 'design', 'design_approved'];
const log = (q: Q, orgId: string, userId: string | null | undefined, action: string, entity: string, id: string, summary: string) =>
  q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [orgId, userId ?? null, action, entity, id, summary]);
const orgName = async (q: Q, id: string) => (await q('select name from organisations where id = $1', [id]))[0]?.name ?? '';
const money = (n: any) => Math.round(Number(n || 0) * 100) / 100;
/** What a lab invoice can bill: delivered work, or a case the lab agreed to cancel after work started and charges for (labcancel.ts). */
const BILLABLE = `((c.stage = 'delivered' and c.cancelled_at is null) or (c.cancelled_at is not null and coalesce(c.cancel_charge, 0) > 0))`;
const LINE_PRODUCT = `case when c.cancelled_at is not null then 'Cancellation charge: ' || coalesce(p.name, c.note, 'case') else coalesce(p.name, c.note) end`;
/** paid, part paid or unpaid, against the invoice total after its credit notes. */
const payStatus = (net: number, paid: number) => (paid >= net ? 'paid' : paid > 0 ? 'part_paid' : 'unpaid');

/** A link of this lab, live or ended. The lab side always names the clinic through one of its own links, never through a raw organisation id. */
async function labLink(q: Q, labOrg: string, linkId: string, live = false) {
  if (!/^[0-9a-f-]{36}$/i.test(String(linkId ?? ''))) throw new BadRequestException('Choose the clinic');
  const [l] = await q(`select id, clinic_org_id, clinic_name, associate_id, unlinked_at from lab_links where id = $1 and lab_org_id = $2`, [linkId, labOrg]);
  if (!l) throw new NotFoundException();
  if (live && l.unlinked_at) throw new BadRequestException('The link with this clinic ended. Link again before sending it prices or invoices.');
  return l;
}
/** The last link between a lab and a clinic, used for facts that outlive the link (an issued invoice is still owed after the link ends). */
const lastLink = async (q: Q, labOrg: string, clinicOrg: string) => (await q('select id, associate_id, unlinked_at from lab_links where lab_org_id = $1 and clinic_org_id = $2 order by unlinked_at nulls first, created_at desc limit 1', [labOrg, clinicOrg]))[0];

// ------------------------------------------------------------------ price list

/** Lab side: every product with its own price and the price given to this clinic (empty when the clinic pays the product's own price). */
export async function labPrices(q: Q, lab: Who, linkId: string) {
  const l = await labLink(q, lab.orgId, linkId);
  return { clinic: l.clinic_name, ended: !!l.unlinked_at,
    products: await q(`select p.id, p.name, p.name_ar, p.days, p.price, cp.price as clinic_price from lab_products p left join lab_clinic_prices cp on cp.product_id = p.id and cp.clinic_org_id = $1 where p.deleted_at is null order by p.name`, [l.clinic_org_id]) };
}
/** Lab side: sets, or clears, the price of one product for one linked clinic. */
export async function setLabPrice(q: Q, lab: Who, linkId: string, productId: string, price: any) {
  const l = await labLink(q, lab.orgId, linkId, true);
  const [p] = await q('select id, name, price from lab_products where id = $1 and deleted_at is null', [productId]); if (!p) throw new NotFoundException();
  if (price === null || price === undefined || price === '') {
    await q('delete from lab_clinic_prices where clinic_org_id = $1 and product_id = $2', [l.clinic_org_id, productId]);
    await log(q, lab.orgId, lab.userId, 'delete', 'lab_clinic_price', productId, `${p.name} for ${l.clinic_name}: back to the product price ${money(p.price)}`);
    return { price: null };
  }
  const n = Number(price); if (!(n >= 0)) throw new BadRequestException('The price must be zero or more');
  await q(`insert into lab_clinic_prices(org_id, clinic_org_id, product_id, price, created_by) values ($1,$2,$3,$4,$5) on conflict (org_id, clinic_org_id, product_id) do update set price = excluded.price, updated_at = now()`, [lab.orgId, l.clinic_org_id, productId, n, lab.userId ?? null]);
  await log(q, lab.orgId, lab.userId, 'update', 'lab_clinic_price', productId, `${p.name} for ${l.clinic_name}: ${money(n)}`);
  return { price: n };
}
/** The lab's products with THIS clinic's prices. Runs inside the lab on purpose; the clinic id is the caller's own, so no other clinic's price can come back. */
async function priceListOf(q: Q, clinicOrg: string, labOrg: string) {
  return asOrg(q, clinicOrg, labOrg, () => q(`select p.id, p.name, p.name_ar, p.days, coalesce(cp.price, p.price) as price from lab_products p
    left join lab_clinic_prices cp on cp.product_id = p.id and cp.clinic_org_id = $1 where p.deleted_at is null order by p.name`, [clinicOrg]));
}
/** Clinic side: the price list of every lab linked on the hub, keyed by the lab's card. Read only. */
export async function clinicPriceLists(q: Q, clinic: Who) {
  const labs = await q(`select s.id, s.hub_org_id from associates s where s.kind = 'lab' and s.hub_org_id is not null and s.deleted_at is null
    and exists (select 1 from lab_links l where l.lab_org_id = s.hub_org_id and l.clinic_org_id = $1 and l.associate_id = s.id and l.unlinked_at is null)`, [clinic.orgId]);
  const out: Record<string, any[]> = {};
  for (const l of labs) out[l.id] = await priceListOf(q, clinic.orgId, l.hub_org_id);
  return out;
}
/** Clinic side, on saving a lab order: a product chosen from the lab's price list fills the item and the expected cost from the lab's price for this clinic. */
export async function fillOrderFromLabProduct(q: Q, clinic: Who, b: any, old?: any) {
  delete b.lab_product;                                     // the name always comes from the lab's list, never from the request
  if (b.lab_product_id === undefined) { if (old?.lab_product_id && b.lab_id !== undefined && b.lab_id !== old.lab_id) { b.lab_product_id = null; b.lab_product = null; } return; }   // another lab: the old lab's product no longer applies
  if (!b.lab_product_id) { b.lab_product_id = null; b.lab_product = null; return; }
  const labId = b.lab_id ?? old?.lab_id; if (!labId) throw new BadRequestException('Choose the lab before choosing a product from its price list');
  const [s] = await q('select hub_org_id from associates where id = $1 and deleted_at is null', [labId]);
  const link = s?.hub_org_id ? await lastLink(q, s.hub_org_id, clinic.orgId) : null;
  if (!link || link.unlinked_at) throw new BadRequestException('This lab is not linked on the hub, so it has no price list here');
  const p = (await priceListOf(q, clinic.orgId, s.hub_org_id)).find((x: any) => x.id === b.lab_product_id);
  if (!p) throw new BadRequestException('This product is not on the price list of this lab');
  b.lab_product = p.name;
  if (!(b.item ?? old?.item)) b.item = p.name;
  const changed = !old || old.lab_product_id !== b.lab_product_id;
  if (changed && (b.cost == null || Number(b.cost) === 0 || (old && Number(b.cost) === Number(old.cost)))) b.cost = Number(p.price);
}
/** Inside the lab, when a clinic order becomes a case: the product the clinic chose (checked to be this lab's) and its price for that clinic. */
export async function hubCaseProduct(q: Q, clinicOrg: string, productId?: string | null) {
  if (!productId) return null;
  const [p] = await q(`select p.id, coalesce(cp.price, p.price) as price from lab_products p left join lab_clinic_prices cp on cp.product_id = p.id and cp.clinic_org_id = $2 where p.id = $1 and p.deleted_at is null`, [productId, clinicOrg]);
  return p ?? null;
}

// ------------------------------------------------------------------ invoices, lab side

const INV_SQL = `select i.id, i.number, i.kind, i.credit_of, o.number as credit_of_number, i.clinic_org_id, i.clinic_name, i.status, i.issued_on, i.issued_by, i.total, i.paid, i.note, i.created_at,
  (select count(*)::int from lab_invoice_lines l where l.invoice_id = i.id) as cases,
  coalesce((select sum(c.total) from lab_invoices c where c.credit_of = i.id and c.deleted_at is null), 0) as credited
  from lab_invoices i left join lab_invoices o on o.id = i.credit_of where i.deleted_at is null`;
const shape = (i: any) => { const net = money(Number(i.total) + Number(i.credited)); return { ...i, total: money(i.total), paid: money(i.paid), credited: money(i.credited), net, balance: i.kind === 'invoice' && i.status === 'issued' ? money(net - Number(i.paid)) : 0, pay_status: i.status === 'draft' ? 'draft' : i.kind === 'credit' ? 'credit_note' : payStatus(net, Number(i.paid)) }; };

export async function labInvoices(q: Q) { return (await q(`${INV_SQL} order by i.number desc limit 500`)).map(shape); }
export async function labInvoice(q: Q, lab: Who, id: string) {
  const [i] = await q(`${INV_SQL} and i.id = $1`, [id]); if (!i) throw new NotFoundException();
  return { ...shape(i), lab: await orgName(q, lab.orgId),
    lines: await q('select id, case_id, case_number, order_number, product, teeth, price from lab_invoice_lines where invoice_id = $1 order by case_number', [id]),
    credits: (await q(`${INV_SQL} and i.credit_of = $1 order by i.number`, [id])).map(shape) };
}
/** Cases of one clinic that are on no invoice yet: delivered ones, and cancelled ones the lab charges for. A case cancelled without a charge is never offered. */
export async function invoiceable(q: Q, lab: Who, linkId: string) {
  const l = await labLink(q, lab.orgId, linkId);
  return q(`select c.id, c.number, c.patient_ref, ${LINE_PRODUCT} as product, c.teeth, c.price, c.delivered_at, c.is_remake, (c.cancelled_at is not null) as cancelled, c.cancelled_at, c.cancel_charge_note from lab_cases c left join lab_products p on p.id = c.product_id
    where c.source_org_id = $1 and ${BILLABLE} and c.invoice_id is null and c.deleted_at is null order by c.number`, [l.clinic_org_id]);
}
const nextNumber = async (q: Q, labOrg: string) => { await q('select pg_advisory_xact_lock(hashtext($1))', [`lab_invoices:${labOrg}`]); return (await q('select coalesce(max(number), 0) + 1 as n from lab_invoices'))[0].n as number; };

/** A draft invoice for one linked clinic from its delivered cases. The lines freeze the case facts; the cases are held by this invoice from now on. */
export async function createInvoice(q: Q, lab: Who, linkId: string, caseIds: string[], note?: string) {
  const l = await labLink(q, lab.orgId, linkId, true);
  const ids = [...new Set((Array.isArray(caseIds) ? caseIds : []).filter((x) => /^[0-9a-f-]{36}$/i.test(String(x))))]; if (!ids.length) throw new BadRequestException('Choose at least one delivered case');
  const cases = await q(`select c.id, c.number, c.teeth, c.price, c.source_order_id, ${LINE_PRODUCT} as product from lab_cases c left join lab_products p on p.id = c.product_id
    where c.id = any($1::uuid[]) and c.source_org_id = $2 and ${BILLABLE} and c.invoice_id is null and c.deleted_at is null order by c.number for update of c`, [ids, l.clinic_org_id]);
  if (cases.length !== ids.length) throw new BadRequestException('Some of these cases cannot be invoiced: a case must be delivered or cancelled with a charge, belong to this clinic, and not be on another invoice');
  // the clinic's own order numbers, so the clinic can match each line; order facts only
  const orderIds = cases.map((c) => c.source_order_id).filter(Boolean);
  const orders: any[] = orderIds.length ? await asOrg(q, lab.orgId, l.clinic_org_id, () => q('select id, number from lab_orders where id = any($1::uuid[])', [orderIds])) : [];
  const total = money(cases.reduce((n, c) => n + Number(c.price || 0), 0));
  const [inv] = await q(`insert into lab_invoices(org_id, number, clinic_org_id, clinic_name, total, note, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id, number`,
    [lab.orgId, await nextNumber(q, lab.orgId), l.clinic_org_id, l.clinic_name, total, (note && String(note).trim()) || null, lab.userId ?? null]);
  for (const c of cases) await q('insert into lab_invoice_lines(org_id, invoice_id, case_id, case_number, order_id, order_number, product, teeth, price) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [lab.orgId, inv.id, c.id, c.number, c.source_order_id, orders.find((o) => o.id === c.source_order_id)?.number ?? null, c.product, c.teeth ?? [], money(c.price)]);
  await q('update lab_cases set invoice_id = $1 where id = any($2::uuid[])', [inv.id, ids]);
  await log(q, lab.orgId, lab.userId, 'create', 'lab_invoice', inv.id, `Draft invoice ${inv.number} for ${l.clinic_name}: ${cases.length} cases, total ${total}`);
  return { id: inv.id, number: inv.number, total };
}
/** Only a draft can be removed. Its cases become free to invoice again. */
export async function deleteDraftInvoice(q: Q, lab: Who, id: string) {
  const [i] = await q('select id, number, status, clinic_name from lab_invoices where id = $1 and deleted_at is null for update', [id]); if (!i) throw new NotFoundException();
  if (i.status !== 'draft') throw new BadRequestException('An issued invoice is locked and cannot be deleted. Correct it with a credit note.');
  await q('update lab_cases set invoice_id = null where invoice_id = $1', [id]); await q('delete from lab_invoice_lines where invoice_id = $1', [id]);
  await q('update lab_invoices set deleted_at = now(), updated_at = now() where id = $1', [id]);
  await log(q, lab.orgId, lab.userId, 'delete', 'lab_invoice', id, `Draft invoice ${i.number} for ${i.clinic_name} deleted`);
  return { ok: true };
}
/** What the clinic paid on an invoice is spread over its cases in order, so each case card and the per client numbers stay right. */
async function spreadPaid(q: Q, invoiceId: string, paid: number) {
  let left = Math.max(0, Number(paid) || 0);
  for (const l of await q('select case_id, price from lab_invoice_lines where invoice_id = $1 order by case_number', [invoiceId])) {
    const p = Math.min(Number(l.price), left); left = money(left - p);
    if (l.case_id) await q('update lab_cases set paid = $2 where id = $1', [l.case_id, money(p)]);
  }
}

/** Issue: the invoice is locked and becomes one bill in the clinic. The per order bills of its orders are replaced by it (see the billing rule at the top). */
export async function issueInvoice(q: Q, lab: Who, id: string) {
  const [inv] = await q('select * from lab_invoices where id = $1 and deleted_at is null for update', [id]); if (!inv) throw new NotFoundException();
  if (inv.kind !== 'invoice' || inv.status !== 'draft') throw new BadRequestException('This invoice was already issued and is locked. Correct it with a credit note.');
  const link = await lastLink(q, lab.orgId, inv.clinic_org_id);
  if (!link || link.unlinked_at) throw new BadRequestException('The link with this clinic ended. Link again before sending it prices or invoices.');
  const lines = await q('select * from lab_invoice_lines where invoice_id = $1 order by case_number', [id]); if (!lines.length) throw new BadRequestException('This invoice has no cases');
  const total = money(lines.reduce((n, l) => n + Number(l.price), 0)), me = await orgName(q, lab.orgId);
  const perOrder = new Map<string, number>(); for (const l of lines) if (l.order_id) perOrder.set(l.order_id, money((perOrder.get(l.order_id) ?? 0) + Number(l.price)));

  const bill = await asOrg(q, lab.orgId, inv.clinic_org_id, async () => {
    const orders = perOrder.size ? await q('select id, number, branch_id, expense_id, lab_id from lab_orders where id = any($1::uuid[]) order by number for update', [[...perOrder.keys()]]) : [];
    const oldIds = orders.map((o) => o.expense_id).filter(Boolean);
    // the per order bills this invoice replaces: only real per order bills, never a bill that already came from an invoice
    const old = oldIds.length ? await q(`select id, amount, paid from expenses where id = any($1::uuid[]) and source = 'lab_order' and lab_invoice_id is null and deleted_at is null for update`, [oldIds]) : [];
    const movedPaid = money(old.reduce((n, e) => n + Number(e.paid), 0)), oldAmount = money(old.reduce((n, e) => n + Number(e.amount), 0));
    const [cat] = await q(`select id from expense_categories where name = 'Lab fees' and deleted_at is null limit 1`);
    // the bill sits on the lab card the orders were written for
    const [e] = await q(`insert into expenses(org_id, branch_id, number, category_id, associate_id, title, amount, paid, spent_on, source, lab_invoice_id, lab_invoice_number, lab_org_id, note)
      values ($1,$2,(select coalesce(max(number),0)+1 from expenses),$3,$4,$5,$6,$7,current_date,'lab_invoice',$8,$9,$10,$11) returning id, number`,
      [inv.clinic_org_id, orders[0]?.branch_id ?? null, cat?.id ?? null, orders[0]?.lab_id ?? link.associate_id, `Lab invoice ${inv.number} from ${me}`, total, movedPaid, id, inv.number, lab.orgId,
        `Orders: ${orders.map((o) => o.number).sort((a, b) => a - b).join(', ')}`]);
    if (old.length) {
      const gone = old.map((x) => x.id);
      await q('update expense_payments set expense_id = $1, updated_at = now() where expense_id = any($2::uuid[])', [e.id, gone]);
      await q('update expenses set deleted_at = now(), merged_into = $1, updated_at = now() where id = any($2::uuid[])', [e.id, gone]);
    }
    for (const o of orders) await q('update lab_orders set expense_id = $2, cost = $3, updated_at = now() where id = $1', [o.id, e.id, perOrder.get(o.id)]);
    await log(q, inv.clinic_org_id, null, 'create', 'expense', e.id, `Lab invoice ${inv.number} from ${me}: total ${total} for ${lines.length} cases. It replaces ${old.length} per order bills worth ${oldAmount}; payments of ${movedPaid} moved to it.`);
    return { id: e.id, number: e.number, paid: movedPaid, replaced: old.length };
  });

  await q(`update lab_invoices set status = 'issued', issued_on = current_date, issued_by = $2, total = $3, paid = $4, clinic_expense_id = $5, updated_at = now() where id = $1`, [id, lab.name ?? null, total, bill.paid, bill.id]);
  await spreadPaid(q, id, bill.paid);
  await log(q, lab.orgId, lab.userId, 'update', 'lab_invoice', id, `Invoice ${inv.number} issued to ${inv.clinic_name}: total ${total}, ${lines.length} cases. It is bill ${bill.number} in the clinic and is locked.`);
  return { id, number: inv.number, total, paid: bill.paid, replaced: bill.replaced };
}

/** A correction after issue: a credit note is a negative invoice linked to the original. The clinic's bill goes down by the same amount. */
export async function creditNote(q: Q, lab: Who, id: string, amount: any, reason: any) {
  const n = money(amount), why = String(reason ?? '').trim();
  if (!(n > 0)) throw new BadRequestException('The credit amount must be above zero'); if (!why) throw new BadRequestException('Write the reason of the credit note');
  const [inv] = await q('select * from lab_invoices where id = $1 and deleted_at is null for update', [id]); if (!inv) throw new NotFoundException();
  if (inv.kind !== 'invoice' || inv.status !== 'issued') throw new BadRequestException('A credit note is made on an issued invoice');
  const [{ credited }] = await q('select coalesce(-sum(total), 0) as credited from lab_invoices where credit_of = $1 and deleted_at is null', [id]);
  const left = money(Number(inv.total) - Number(credited)); if (n > left) throw new BadRequestException(`Only ${left} of this invoice is left to credit`);
  const me = await orgName(q, lab.orgId);
  const [cn] = await q(`insert into lab_invoices(org_id, number, kind, credit_of, clinic_org_id, clinic_name, status, issued_on, issued_by, total, note, created_by)
    values ($1,$2,'credit',$3,$4,$5,'issued',current_date,$6,$7,$8,$9) returning id, number`, [lab.orgId, await nextNumber(q, lab.orgId), id, inv.clinic_org_id, inv.clinic_name, lab.name ?? null, -n, why, lab.userId ?? null]);
  await asOrg(q, lab.orgId, inv.clinic_org_id, async () => {
    const [e] = await q('update expenses set amount = amount - $2, updated_at = now() where id = $1 and lab_invoice_id = $3 returning id', [inv.clinic_expense_id, n, id]);
    await log(q, inv.clinic_org_id, null, 'update', 'expense', e?.id ?? inv.clinic_expense_id, `Credit note ${cn.number} from ${me} on lab invoice ${inv.number}: the bill went down by ${n}. Reason: ${why}`);
  });
  await log(q, lab.orgId, lab.userId, 'create', 'lab_invoice', cn.id, `Credit note ${cn.number} on invoice ${inv.number} for ${inv.clinic_name}: ${n}. Reason: ${why}`);
  return { id: cn.id, number: cn.number, total: -n };
}

/** Lab side statement per linked clinic: what was invoiced, credited and paid, what is still owed, and delivered work not invoiced yet. */
export async function clinicStatement(q: Q, lab: Who) {
  return q(`select l.clinic_org_id, max(l.clinic_name) as clinic,
      coalesce((select sum(i.total) from lab_invoices i where i.clinic_org_id = l.clinic_org_id and i.kind = 'invoice' and i.status = 'issued' and i.deleted_at is null), 0) as invoiced,
      coalesce((select -sum(i.total) from lab_invoices i where i.clinic_org_id = l.clinic_org_id and i.kind = 'credit' and i.deleted_at is null), 0) as credited,
      coalesce((select sum(i.paid) from lab_invoices i where i.clinic_org_id = l.clinic_org_id and i.kind = 'invoice' and i.status = 'issued' and i.deleted_at is null), 0) as paid,
      coalesce((select sum(i.total) - sum(i.paid) from lab_invoices i where i.clinic_org_id = l.clinic_org_id and i.status = 'issued' and i.deleted_at is null), 0) as balance,
      coalesce((select sum(c.price) from lab_cases c where c.source_org_id = l.clinic_org_id and ${BILLABLE} and c.invoice_id is null and c.deleted_at is null), 0) as not_invoiced
    from lab_links l where l.lab_org_id = $1 group by l.clinic_org_id order by 2`, [lab.orgId]);
}

// ------------------------------------------------------------------ invoices, clinic side

/** The clinic recorded, or removed, a payment on a bill that came from a lab invoice: the lab's invoice shows the new paid amount. */
export async function labBillPaymentChanged(q: Q, clinic: Who, expenseId: string) {
  const [e] = await q('select id, amount, paid, lab_invoice_id, lab_invoice_number, lab_org_id from expenses where id = $1', [expenseId]); if (!e?.lab_invoice_id || !e.lab_org_id) return;
  const me = await orgName(q, clinic.orgId), paid = money(e.paid), amount = money(e.amount);
  await asOrg(q, clinic.orgId, e.lab_org_id, async () => {
    const [inv] = await q('update lab_invoices set paid = $2, updated_at = now() where id = $1 and clinic_org_id = $3 and status = $4 returning id, number', [e.lab_invoice_id, paid, clinic.orgId, 'issued']); if (!inv) return;
    await spreadPaid(q, inv.id, paid);
    await log(q, e.lab_org_id, null, 'update', 'lab_invoice', inv.id, `${me} recorded a payment: invoice ${inv.number} is now paid ${paid} of ${amount}`);
  });
  await log(q, clinic.orgId, clinic.userId, 'update', 'expense', e.id, `The lab was told: lab invoice ${e.lab_invoice_number} is now paid ${paid} of ${amount}`);
}
/** Clinic side: the invoices and credit notes its linked labs issued to it, each with the status of the clinic's own bill. */
export async function clinicInvoices(q: Q, clinic: Who, associateId?: string) {
  const labs = await q(`select distinct l.lab_org_id from lab_links l where l.clinic_org_id = $1 ${associateId ? 'and l.associate_id = $2' : ''}`, associateId ? [clinic.orgId, associateId] : [clinic.orgId]);
  const out: any[] = [];
  for (const { lab_org_id } of labs) {
    const rows: any[] = await asOrg(q, clinic.orgId, lab_org_id, () => q(`select i.id, i.number, i.kind, i.credit_of, o.number as credit_of_number, i.issued_on, i.total, i.note,
        coalesce((select sum(c.total) from lab_invoices c where c.credit_of = i.id and c.deleted_at is null), 0) as credited,
        (select name from organisations where id = i.org_id) as lab,
        coalesce((select json_agg(json_build_object('case_number', l.case_number, 'order_number', l.order_number, 'product', l.product, 'teeth', l.teeth, 'price', l.price) order by l.case_number) from lab_invoice_lines l where l.invoice_id = i.id), '[]'::json) as lines
      from lab_invoices i left join lab_invoices o on o.id = i.credit_of where i.clinic_org_id = $1 and i.status = 'issued' and i.deleted_at is null order by i.number desc limit 500`, [clinic.orgId]));
    const bills = rows.length ? await q(`select e.id, e.number, e.lab_invoice_id, e.amount, e.paid, e.associate_id, s.name as associate, s.name_ar as associate_ar from expenses e left join associates s on s.id = e.associate_id where e.lab_invoice_id = any($1::uuid[]) and e.deleted_at is null`, [rows.map((r) => r.id)]) : [];
    const card = (r: any) => bills.find((x) => x.lab_invoice_id === (r.kind === 'credit' ? r.credit_of : r.id));   // a credit note sits on the lab card of its invoice
    for (const r of rows) {
      if (associateId && card(r)?.associate_id !== associateId) continue;   // on a lab card: only the invoices billed on that card
      const b = bills.find((x) => x.lab_invoice_id === r.id), net = money(Number(r.total) + Number(r.credited)), paid = money(b?.paid);
      out.push({ ...r, total: money(r.total), credited: money(r.credited), net, expense_id: b?.id ?? null, expense_number: b?.number ?? null, associate_id: card(r)?.associate_id ?? null, associate: card(r)?.associate ?? null, associate_ar: card(r)?.associate_ar ?? null,
        paid, remaining: r.kind === 'invoice' ? money(net - paid) : 0, pay_status: r.kind === 'credit' ? 'credit_note' : payStatus(net, paid) });
    }
  }
  return out.sort((a, b) => String(b.issued_on).localeCompare(String(a.issued_on)) || b.number - a.number);
}

// ------------------------------------------------------------------ cancel

/**
 * The clinic cancels an order that is at the lab. Allowed while the lab has not started milling: the lab's case is marked cancelled with the reason and leaves the board.
 * From milling on the clinic gets a clear refusal and has to call the lab. Returns null when the order never went to a lab on the hub.
 */
export async function cancelOnHub(q: Q, clinic: Who, orderId: string, reason?: string) {
  const [o] = await q(`select o.id, o.number, o.status, o.hub_case_id, o.hub_case_number, l.name as lab_name,
      coalesce(l.hub_org_id, (select k.lab_org_id from lab_links k where k.clinic_org_id = o.org_id and k.associate_id = o.lab_id order by k.created_at desc limit 1)) as lab_org
    from lab_orders o left join associates l on l.id = o.lab_id where o.id = $1 and o.deleted_at is null`, [orderId]);
  if (!o) throw new NotFoundException(); if (!o.hub_case_id || !o.lab_org) return null;
  const why = String(reason ?? '').trim() || 'Cancelled by the clinic', me = await orgName(q, clinic.orgId);
  const done = await asOrg(q, clinic.orgId, o.lab_org, async () => {
    const [c] = await q('select id, number, stage, cancelled_at from lab_cases where id = $1 and source_org_id = $2 and deleted_at is null for update', [o.hub_case_id, clinic.orgId]); if (!c) return null;
    if (c.cancelled_at) return c;
    if (!BEFORE_MILLING.includes(c.stage)) throw new BadRequestException('The lab already started milling this case, so it cannot be cancelled at once from here. Send a cancellation request and the lab will answer it. Call the lab if it is urgent.');
    await q(`update lab_cases set cancelled_at = now(), cancel_reason = $2, stage_log = stage_log || jsonb_build_object('stage', 'cancelled', 'at', now(), 'by', $3::text), updated_at = now() where id = $1`, [c.id, why, me]);
    await log(q, o.lab_org, null, 'update', 'lab_case', c.id, `Cancelled by ${me}, their order ${o.number}. Reason: ${why}`);
    return c;
  });
  if (!done) return null;
  await q(`update lab_orders set status = 'canceled', hub_stage = 'cancelled', hub_stage_at = now(), updated_at = now() where id = $1`, [orderId]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'lab_order', orderId, `Cancelled at the lab on the hub (${o.lab_name}), their case ${done.number}. Reason: ${why}`);
  return { ok: true, number: done.number };
}
