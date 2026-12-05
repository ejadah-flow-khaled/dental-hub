import { Q } from '../db/db';

/** What is still owed on an invoice: total, minus credit notes, minus payments applied to it. */
export const REMAINING = '(i.total - i.credited - i.paid)';

/**
 * Applies every payment that still has unused money to the patient's unpaid invoices (the chosen invoice first, then oldest first),
 * then recomputes the stored totals on the invoices and on the patient file. Safe to call any number of times.
 */
export async function settlePatient(q: Q, orgId: string, patientId: string, preferInvoiceId?: string) {
  const pays = await q(`select p.id, p.amount - coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = p.id), 0) as free
    from payments p where p.patient_id = $1 and p.deleted_at is null order by p.received_at, p.number`, [patientId]);
  const invs = await q(`select i.id, i.total - i.credited - coalesce((select sum(a.amount) from payment_allocations a join payments p on p.id = a.payment_id and p.deleted_at is null where a.invoice_id = i.id), 0) as due
    from invoices i where i.patient_id = $1 and i.deleted_at is null order by (i.id = $2) desc, i.issued_at, i.number`, [patientId, preferInvoiceId ?? null]);
  for (const inv of invs) {
    let due = Number(inv.due);
    for (const pay of pays) {
      const free = Number(pay.free);
      if (due <= 0) break;
      if (free <= 0) continue;
      const amt = Math.min(due, free);
      await q('insert into payment_allocations(org_id, payment_id, invoice_id, amount) values ($1,$2,$3,$4)', [orgId, pay.id, inv.id, amt]);
      pay.free = free - amt; due -= amt;
    }
  }
  await q(`update invoices i set paid = coalesce((select sum(a.amount) from payment_allocations a join payments p on p.id = a.payment_id and p.deleted_at is null where a.invoice_id = i.id), 0), updated_at = now() where i.patient_id = $1`, [patientId]);
  await q(`update patients pt set
      total_paid = coalesce((select sum(p.amount) from payments p where p.patient_id = pt.id and p.deleted_at is null), 0),
      balance = coalesce((select sum(i.total - i.credited - i.paid) from invoices i where i.patient_id = pt.id and i.deleted_at is null), 0)
    where pt.id = $1`, [patientId]);
}

export async function nextNumber(q: Q, table: 'invoices' | 'payments', orgId: string): Promise<number> {
  await q('select pg_advisory_xact_lock(hashtext($1))', [`${table}:${orgId}`]);
  const [{ n }] = await q(`select coalesce(max(number), 0) + 1 as n from ${table}`);
  return n;
}
