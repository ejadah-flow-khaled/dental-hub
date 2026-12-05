import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, branchClause } from '../core/auth';
import { boxFor, moveMoney } from '../core/treasury';
import { ListSpec, runList, toCsv } from '../core/list';
import { REMAINING, nextNumber, settlePatient } from '../core/money';

const STATUS = `case when ${REMAINING} <= 0 then 'paid' when i.paid > 0 then 'part_paid' else 'unpaid' end`;
const invoiceSpec: ListSpec = {
  from: 'invoices i join patients p on p.id = i.patient_id join persons pe on pe.id = p.person_id left join users d on d.id = i.doctor_id left join branches b on b.id = i.branch_id',
  where: 'i.deleted_at is null',
  columns: { id: 'i.id', number: 'i.number', issued_at: 'i.issued_at', patient_id: 'p.id', patient: 'pe.full_name', file_no: 'p.file_no', total: 'i.total', credited: 'i.credited', paid: 'i.paid', remaining: REMAINING,
    status: STATUS, doctor: 'd.name', doctor_ar: 'd.name_ar', branch: 'b.name', branch_ar: 'b.name_ar', insurance_company: 'i.insurance_company', insurance_share: 'i.insurance_share' },
  search: ['pe.full_name', 'pe.phone'], searchExact: ['i.number::text', 'p.file_no::text'], dateColumn: 'i.issued_at',
  filters: { status: `${STATUS} = $v`, doctor: 'i.doctor_id = $v', insurance_company: 'i.insurance_company = $v', patient: 'i.patient_id = $v' },
  totals: { total: 'coalesce(sum(i.total),0)', credited: 'coalesce(sum(i.credited),0)', paid: 'coalesce(sum(i.paid),0)', remaining: `coalesce(sum(${REMAINING}),0)` },
  defaultSort: 'issued_at', defaultDir: 'desc',
};
const paymentSpec: ListSpec = {
  from: 'payments pay join patients p on p.id = pay.patient_id join persons pe on pe.id = p.person_id left join users u on u.id = pay.created_by left join branches b on b.id = pay.branch_id',
  where: 'pay.deleted_at is null',
  columns: { id: 'pay.id', number: 'pay.number', received_at: 'pay.received_at', patient_id: 'p.id', patient: 'pe.full_name', file_no: 'p.file_no', amount: 'pay.amount', method: 'pay.method', note: 'pay.note', received_by: 'u.name', branch: 'b.name', branch_ar: 'b.name_ar',
    unused: '(pay.amount - coalesce((select sum(a.amount) from payment_allocations a where a.payment_id = pay.id), 0))' },
  search: ['pe.full_name', 'pe.phone'], searchExact: ['pay.number::text', 'p.file_no::text'], dateColumn: 'pay.received_at',
  filters: { method: 'pay.method = $v', received_by: 'pay.created_by = $v', patient: 'pay.patient_id = $v' },
  totals: { amount: 'coalesce(sum(pay.amount),0)', cash: "coalesce(sum(pay.amount) filter (where pay.method = 'cash'),0)", card: "coalesce(sum(pay.amount) filter (where pay.method = 'card'),0)" },
  defaultSort: 'received_at', defaultDir: 'desc',
};
const withBranch = (a: Auth, spec: ListSpec, col: string, params: any[], branch?: string): ListSpec => ({ ...spec, where: spec.where + branchClause(a, col, params, branch) });

@Controller('api')
export class FinanceController {
  // ---------- invoices
  @Perm('invoices.view') @Get('invoices')
  invoices(@CurrentAuth() a: Auth, @Query() query: any) { return tx(a, (q) => { const params: any[] = []; return runList(q, withBranch(a, invoiceSpec, 'i.branch_id', params, query.branch), query, params); }); }

  @Perm('invoices.export') @Get('invoices/export.csv')
  async invoicesCsv(@CurrentAuth() a: Auth, @Query() query: any, @Res() res: Response) {
    const out = await tx(a, async (q) => { const params: any[] = []; const r = await runList(q, withBranch(a, invoiceSpec, 'i.branch_id', params, query.branch), query, params, { exportAll: true }); await audit(q, a, 'export', 'invoice_list', undefined, `${r.rows.length} rows`); return r; });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="invoices.csv"');
    res.send(toCsv(out.rows, ['number', 'issued_at', 'patient', 'file_no', 'total', 'credited', 'paid', 'remaining', 'status', 'doctor', 'branch', 'insurance_company']));
  }

  @Perm('invoices.view') @Get('invoices/:id')
  invoice(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [i] = await q(`select i.*, ${REMAINING} as remaining, ${STATUS} as status, pe.full_name as patient, pe.phone, p.file_no, d.name as doctor, d.name_ar as doctor_ar, b.name as branch, b.name_ar as branch_ar, cu.name as created_by_name, o.name as org_name, o.name_ar as org_name_ar, o.settings as org_settings
        from invoices i join patients p on p.id = i.patient_id join persons pe on pe.id = p.person_id left join users d on d.id = i.doctor_id left join branches b on b.id = i.branch_id left join users cu on cu.id = i.created_by join organisations o on o.id = i.org_id where i.id = $1`, [id]);
      if (!i) throw new NotFoundException('Invoice not found');
      if (!allowedBranch(a, i.branch_id)) throw new ForbiddenException('No access to this branch');
      return { ...i,
        lines: await q('select id, description, description_ar, tooth, qty, unit_price, discount, total from invoice_lines where invoice_id = $1 order by tooth nulls last, description', [id]),
        payments: await q('select pay.id, pay.number, pay.received_at, pay.method, a.amount from payment_allocations a join payments pay on pay.id = a.payment_id where a.invoice_id = $1 and pay.deleted_at is null order by pay.received_at', [id]),
        credit_notes: await q('select c.id, c.amount, c.reason, c.created_at, u.name as by from credit_notes c left join users u on u.id = c.created_by where c.invoice_id = $1 order by c.created_at', [id]),
      };
    });
  }

  /** An invoice is built from completed procedures that are not on an invoice yet. Once issued it is locked. */
  @Perm('invoices.create') @Post('invoices')
  createInvoice(@CurrentAuth() a: Auth, @Body() b: any) {
    const ids: string[] = b.operation_ids ?? [];
    if (!b.patient_id || !ids.length) throw new BadRequestException('Choose a patient and at least one completed procedure');
    return tx(a, async (q) => {
      const [p] = await q('select branch_id, insurance_company, insurance_policy from patients where id = $1 and deleted_at is null', [b.patient_id]);
      if (!p) throw new NotFoundException('Patient not found');
      if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
      const ops = await q(`select o.id, o.tooth, o.price, o.discount, o.doctor_id, pr.name, pr.name_ar from operations o join procedures pr on pr.id = o.procedure_id
        where o.id = any($1) and o.patient_id = $2 and o.deleted_at is null and o.status = 'completed' and o.invoice_id is null for update of o`, [ids, b.patient_id]);
      if (ops.length !== ids.length) throw new BadRequestException('Every line must be a completed procedure of this patient that is not invoiced yet');
      const discount = Number(b.discount) || 0; let insuranceShare = Number(b.insurance_share) || 0;
      const sum = ops.reduce((s, o) => s + Number(o.price) - Number(o.discount), 0), total = sum - discount;
      // An insurance approval, when chosen, decides the insurance share. It can be used once.
      let approval: any;
      if (b.approval_id) {
        [approval] = await q(`select x.id, x.approved, x.number, c.name as company from insurance_approvals x left join associates c on c.id = x.company_id
          where x.id = $1 and x.patient_id = $2 and x.deleted_at is null and x.status in ('approved','partly_approved') and (x.valid_until is null or x.valid_until >= current_date) for update of x`, [b.approval_id, b.patient_id]);
        if (!approval) throw new BadRequestException('This approval cannot be used: it is not approved, it expired, or it was used before');
        insuranceShare = Math.min(Number(approval.approved), Math.max(total, 0)); b.insurance_company = approval.company;
      }
      if (discount < 0 || total < 0) throw new BadRequestException('The discount cannot exceed the invoice total');
      if (insuranceShare < 0 || insuranceShare > total) throw new BadRequestException('The insurance share must be between zero and the invoice total');
      const number = await nextNumber(q, 'invoices', a.orgId);
      const [inv] = await q(`insert into invoices(org_id, branch_id, patient_id, number, total, paid, discount, doctor_id, insurance_company, insurance_policy, insurance_share, note, created_by)
        values ($1,$2,$3,$4,$5,0,$6,$7,$8,$9,$10,$11,$12) returning id, number`, [a.orgId, p.branch_id, b.patient_id, number, total, discount, b.doctor_id || ops[0].doctor_id, insuranceShare > 0 ? b.insurance_company || p.insurance_company : null, insuranceShare > 0 ? p.insurance_policy : null, insuranceShare, b.note ?? null, a.userId]);
      for (const o of ops) {
        await q('insert into invoice_lines(org_id, invoice_id, operation_id, description, description_ar, tooth, qty, unit_price, discount, total) values ($1,$2,$3,$4,$5,$6,1,$7,$8,$9)', [a.orgId, inv.id, o.id, o.name, o.name_ar, o.tooth, o.price, o.discount, Number(o.price) - Number(o.discount)]);
        await q('update operations set invoice_id = $2, updated_at = now() where id = $1', [o.id, inv.id]);
      }
      if (approval) await q(`update insurance_approvals set status = 'used', invoice_id = $2, updated_at = now() where id = $1`, [approval.id, inv.id]);
      await settlePatient(q, a.orgId, b.patient_id, inv.id);     // money paid in advance is applied at once
      await audit(q, a, 'create', 'invoice', inv.id, `number ${inv.number} total ${total}`);
      return inv;
    });
  }

  @Perm('invoices.credit') @Post('invoices/:id/credit-notes')
  credit(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const amount = Number(b.amount);
    if (!(amount > 0) || !String(b.reason ?? '').trim()) throw new BadRequestException('Amount and reason are required');
    return tx(a, async (q) => {
      const [i] = await q(`select i.patient_id, i.branch_id, ${REMAINING} as remaining from invoices i where i.id = $1 and i.deleted_at is null for update`, [id]);
      if (!i) throw new NotFoundException();
      if (!allowedBranch(a, i.branch_id)) throw new ForbiddenException('No access to this branch');
      if (amount > Number(i.remaining)) throw new BadRequestException(`A credit note cannot exceed what is still owed (${i.remaining})`);
      await q('insert into credit_notes(org_id, invoice_id, amount, reason, created_by) values ($1,$2,$3,$4,$5)', [a.orgId, id, amount, b.reason, a.userId]);
      await q('update invoices set credited = credited + $2, updated_at = now() where id = $1', [id, amount]);
      await settlePatient(q, a.orgId, i.patient_id);
      await audit(q, a, 'credit_note', 'invoice', id, `amount ${amount}: ${b.reason}`);
      return { ok: true };
    });
  }

  // ---------- payments
  @Perm('payments.view') @Get('payments')
  payments(@CurrentAuth() a: Auth, @Query() query: any) { return tx(a, (q) => { const params: any[] = []; return runList(q, withBranch(a, paymentSpec, 'pay.branch_id', params, query.branch), query, params); }); }

  @Perm('invoices.export') @Get('payments/export.csv')
  async paymentsCsv(@CurrentAuth() a: Auth, @Query() query: any, @Res() res: Response) {
    const out = await tx(a, async (q) => { const params: any[] = []; const r = await runList(q, withBranch(a, paymentSpec, 'pay.branch_id', params, query.branch), query, params, { exportAll: true }); await audit(q, a, 'export', 'payment_list', undefined, `${r.rows.length} rows`); return r; });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="payments.csv"');
    res.send(toCsv(out.rows, ['number', 'received_at', 'patient', 'file_no', 'amount', 'method', 'received_by', 'branch', 'note']));
  }

  /** A payment may be smaller than the invoice (part payment) or larger than what is owed (the rest waits as credit for the next invoice). */
  @Perm('payments.create') @Post('payments')
  pay(@CurrentAuth() a: Auth, @Body() b: any) {
    const amount = Number(b.amount);
    if (!b.patient_id || !(amount > 0)) throw new BadRequestException('Patient and an amount above zero are required');
    if (b.method && !['cash', 'card', 'bank_transfer', 'wallet', 'insurance'].includes(b.method)) throw new BadRequestException('Unknown payment method');
    return tx(a, async (q) => {
      const [p] = await q('select branch_id from patients where id = $1 and deleted_at is null', [b.patient_id]);
      if (!p) throw new NotFoundException('Patient not found');
      if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
      const number = await nextNumber(q, 'payments', a.orgId);
      const [pay] = await q('insert into payments(org_id, branch_id, patient_id, number, amount, method, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, number', [a.orgId, p.branch_id, b.patient_id, number, amount, b.method ?? 'cash', b.note ?? null, a.userId]);
      const box = b.treasury_id || await boxFor(q, p.branch_id, b.method ?? 'cash');   // the money lands in the branch box that matches the method
      if (box) await moveMoney(q, a, { treasury_id: box, amount, kind: 'patient_payment', ref_id: pay.id, note: `Payment ${pay.number}` });
      await settlePatient(q, a.orgId, b.patient_id, b.invoice_id);
      await audit(q, a, 'create', 'payment', pay.id, `number ${pay.number} amount ${amount}`);
      return pay;
    });
  }

  @Perm('payments.delete') @Delete('payments/:id')
  deletePayment(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [pay] = await q('select patient_id, number, amount from payments where id = $1 and deleted_at is null', [id]);
      if (!pay) throw new NotFoundException();
      await q('delete from payment_allocations where payment_id = $1', [id]);
      await q('update payments set deleted_at = now() where id = $1', [id]);
      await settlePatient(q, a.orgId, pay.patient_id);
      for (const m of await q(`select treasury_id from treasury_moves where ref_id = $1 and kind = 'patient_payment'`, [id])) await moveMoney(q, a, { treasury_id: m.treasury_id, amount: -Number(pay.amount), kind: 'payment_reversal', ref_id: id, note: `Payment ${pay.number} deleted` });
      await audit(q, a, 'delete', 'payment', id, `number ${pay.number} amount ${pay.amount}`);
      return { ok: true };
    });
  }

  /** Everything about one patient's money, for the patient file. */
  @Perm('invoices.view', 'payments.view', 'chart.view') @Get('patients/:id/money')
  patientMoney(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [p] = await q('select branch_id, total_paid, balance from patients where id = $1 and deleted_at is null', [id]);
      if (!p) throw new NotFoundException('Patient not found');
      if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
      const money = a.perms.has('invoices.view');
      return {
        total_paid: money ? p.total_paid : null, balance: money ? p.balance : null,
        invoices: money ? await q(`select i.id, i.number, i.issued_at, i.total, i.credited, i.paid, ${REMAINING} as remaining, ${STATUS} as status from invoices i where i.patient_id = $1 and i.deleted_at is null order by i.issued_at desc`, [id]) : [],
        payments: a.perms.has('payments.view') ? await q(`select pay.id, pay.number, pay.received_at, pay.amount, pay.method, pay.note, u.name as received_by, (pay.amount - coalesce((select sum(al.amount) from payment_allocations al where al.payment_id = pay.id), 0)) as unused
          from payments pay left join users u on u.id = pay.created_by where pay.patient_id = $1 and pay.deleted_at is null order by pay.received_at desc`, [id]) : [],
        credit: money ? (await q(`select coalesce(sum(pay.amount - coalesce((select sum(al.amount) from payment_allocations al where al.payment_id = pay.id), 0)), 0) as credit from payments pay where pay.patient_id = $1 and pay.deleted_at is null`, [id]))[0].credit : null,
      };
    });
  }
}
