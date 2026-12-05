import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, branchClause } from '../core/auth';
import { ListSpec, runList, toCsv } from '../core/list';
import { BALANCE, moveMoney } from '../core/treasury';

const MOVES: ListSpec = {
  from: 'treasury_moves m join treasuries t on t.id = m.treasury_id left join branches b on b.id = m.branch_id left join users u on u.id = m.created_by', where: 'true', defaultSort: 'moved_at', defaultDir: 'desc', dateColumn: 'm.moved_at', search: ['m.note', 't.name'],
  columns: { id: 'm.id', moved_at: 'm.moved_at', treasury: 't.name', treasury_ar: 't.name_ar', kind: 'm.kind', amount: 'm.amount', money_in: 'greatest(m.amount, 0)', money_out: 'greatest(-m.amount, 0)', note: 'm.note', user: 'u.name', branch: 'b.name', branch_ar: 'b.name_ar' },
  filters: { treasury: 'm.treasury_id = $v', kind: 'm.kind = $v', direction: `(case when m.amount >= 0 then 'in' else 'out' end) = $v` },
  totals: { money_in: 'coalesce(sum(greatest(m.amount, 0)), 0)', money_out: 'coalesce(sum(greatest(-m.amount, 0)), 0)', net: 'coalesce(sum(m.amount), 0)' },
};
const STOCK: ListSpec = {
  from: 'stock_moves m join items i on i.id = m.item_id left join branches b on b.id = m.branch_id left join users u on u.id = m.created_by left join associates s on s.id = m.associate_id left join patients p on p.id = m.patient_id left join persons pe on pe.id = p.person_id',
  where: 'true', defaultSort: 'moved_at', defaultDir: 'desc', dateColumn: 'm.moved_at', search: ['i.name', 'i.name_ar', 'i.sku', 'm.note'],
  columns: { id: 'm.id', moved_at: 'm.moved_at', item: 'i.name', item_ar: 'i.name_ar', unit: 'i.unit', kind: 'm.kind', qty: 'm.qty', unit_cost: 'm.unit_cost', value: '(m.qty * coalesce(m.unit_cost, i.cost))', supplier: 's.name', patient: 'pe.full_name', note: 'm.note', user: 'u.name', branch: 'b.name', branch_ar: 'b.name_ar' },
  filters: { item: 'm.item_id = $v', kind: 'm.kind = $v', patient: 'm.patient_id = $v' }, totals: { purchases: `coalesce(sum(m.qty * coalesce(m.unit_cost, i.cost)) filter (where m.kind = 'purchase'), 0)`, usage: `coalesce(sum(-m.qty * coalesce(m.unit_cost, i.cost)) filter (where m.kind = 'usage'), 0)` },
};

import { labBillPaymentChanged } from './labbilling';
import { radBillPaymentChanged } from './radlink';
@Controller('api')
export class Money2Controller {
  // ---------- treasury: one or more boxes per branch
  @Perm('treasury.view', 'expenses.pay', 'dashboard.money') @Get('treasury/boxes')
  boxes(@CurrentAuth() a: Auth, @Query('branch') branch?: string) {
    return tx(a, (q) => { const params: any[] = []; const w = branchClause(a, 't.branch_id', params, branch);
      return q(`select t.id, t.name, t.name_ar, t.kind, t.branch_id, b.name as branch, b.name_ar as branch_ar, t.opening, ${BALANCE} as balance,
        coalesce((select sum(m.amount) from treasury_moves m where m.treasury_id = t.id and m.amount > 0 and m.moved_at::date = current_date), 0) as in_today,
        coalesce((select -sum(m.amount) from treasury_moves m where m.treasury_id = t.id and m.amount < 0 and m.moved_at::date = current_date), 0) as out_today,
        (select max(c.day) from treasury_closings c where c.treasury_id = t.id) as last_closed
        from treasuries t left join branches b on b.id = t.branch_id where t.deleted_at is null${w} order by b.name, t.kind, t.name`, params); });
  }
  @Perm('treasury.view') @Get('treasury/moves')
  moves(@CurrentAuth() a: Auth, @Query() query: any) { return tx(a, (q) => { const params: any[] = []; return runList(q, { ...MOVES, where: 'true' + branchClause(a, 'm.branch_id', params, query.branch) }, query, params); }); }
  @Perm('treasury.view') @Get('treasury/moves/export.csv')
  async movesCsv(@CurrentAuth() a: Auth, @Query() query: any, @Res() res: Response) {
    const out = await tx(a, async (q) => { const params: any[] = []; const r = await runList(q, { ...MOVES, where: 'true' + branchClause(a, 'm.branch_id', params, query.branch) }, query, params, { exportAll: true }); await audit(q, a, 'export', 'treasury_moves', undefined, `${r.rows.length} rows`); return r; });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="treasury.csv"'); res.send(toCsv(out.rows, ['moved_at', 'treasury', 'branch', 'kind', 'money_in', 'money_out', 'note', 'user']));
  }
  @Perm('treasury.move') @Post('treasury/moves')
  move(@CurrentAuth() a: Auth, @Body() b: any) {
    const amount = Number(b.amount);
    if (!(amount > 0)) throw new BadRequestException('Amount must be above zero');
    if (!['deposit', 'withdrawal', 'other_income', 'adjustment'].includes(b.kind)) throw new BadRequestException('Unknown move');
    if (!String(b.note || '').trim()) throw new BadRequestException('Write a note that explains this move');
    const signed = b.kind === 'withdrawal' || (b.kind === 'adjustment' && b.direction === 'out') ? -amount : amount;
    return tx(a, async (q) => { const [t] = await q('select branch_id from treasuries where id = $1 and deleted_at is null', [b.treasury_id]); if (!t) throw new BadRequestException('Choose a treasury box'); if (!allowedBranch(a, t.branch_id)) throw new ForbiddenException('No access to this branch');
      const id = await moveMoney(q, a, { treasury_id: b.treasury_id, amount: signed, kind: b.kind, note: b.note, guard: true }); await audit(q, a, 'create', 'treasury_move', id, `${b.kind} ${signed}`); return { id }; });
  }
  @Perm('treasury.move') @Post('treasury/transfer')
  transfer(@CurrentAuth() a: Auth, @Body() b: any) {
    const amount = Number(b.amount);
    if (!(amount > 0) || !b.from || !b.to || b.from === b.to) throw new BadRequestException('Choose two different boxes and an amount above zero');
    return tx(a, async (q) => {
      const out = await moveMoney(q, a, { treasury_id: b.from, amount: -amount, kind: 'transfer', note: b.note ?? 'Transfer out', guard: true });
      await moveMoney(q, a, { treasury_id: b.to, amount, kind: 'transfer', ref_id: out, note: b.note ?? 'Transfer in' });
      await audit(q, a, 'create', 'treasury_transfer', out, `amount ${amount}`); return { ok: true };
    });
  }
  /** Closing the day: staff count the money, the system says what it expected, the difference is kept on record. */
  @Perm('treasury.close') @Post('treasury/close')
  close(@CurrentAuth() a: Auth, @Body() b: any) {
    const counted = Number(b.counted); if (!(counted >= 0) || !b.treasury_id) throw new BadRequestException('Choose a box and write the counted amount');
    return tx(a, async (q) => {
      const [t] = await q(`select ${BALANCE} as balance from treasuries t where t.id = $1 and t.deleted_at is null`, [b.treasury_id]); if (!t) throw new NotFoundException();
      const [c] = await q(`insert into treasury_closings(org_id, treasury_id, day, expected, counted, note, created_by) values ($1,$2,current_date,$3,$4,$5,$6)
        on conflict (treasury_id, day) do update set expected = excluded.expected, counted = excluded.counted, note = excluded.note, created_by = excluded.created_by, created_at = now() returning id, expected, counted`, [a.orgId, b.treasury_id, t.balance, counted, b.note ?? null, a.userId]);
      await audit(q, a, 'create', 'treasury_closing', c.id, `expected ${c.expected} counted ${c.counted}`); return { ...c, difference: Number(c.counted) - Number(c.expected) };
    });
  }
  @Perm('treasury.view') @Get('treasury/closings')
  closings(@CurrentAuth() a: Auth) { return tx(a, (q) => q(`select c.id, c.day, c.expected, c.counted, (c.counted - c.expected) as difference, c.note, t.name as treasury, t.name_ar as treasury_ar, u.name as by from treasury_closings c join treasuries t on t.id = c.treasury_id left join users u on u.id = c.created_by order by c.day desc, c.created_at desc limit 60`)); }

  // ---------- paying an expense takes money out of a box
  @Perm('expenses.pay') @Post('expenses/:id/pay')
  payExpense(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const amount = Number(b.amount); if (!(amount > 0)) throw new BadRequestException('Amount must be above zero');
    return tx(a, async (q) => {
      const [e] = await q('select * from expenses where id = $1 and deleted_at is null for update', [id]); if (!e) throw new NotFoundException();
      if (!allowedBranch(a, e.branch_id)) throw new ForbiddenException('No access to this branch');
      if (amount > Number(e.amount) - Number(e.paid)) throw new BadRequestException(`Only ${Number(e.amount) - Number(e.paid)} is left to pay on this expense`);
      const [p] = await q('insert into expense_payments(org_id, branch_id, expense_id, treasury_id, amount, paid_on, note, created_by) values ($1,$2,$3,$4,$5,coalesce($6::date, current_date),$7,$8) returning id', [a.orgId, e.branch_id, id, b.treasury_id, amount, b.paid_on || null, b.note ?? null, a.userId]);
      await moveMoney(q, a, { treasury_id: b.treasury_id, amount: -amount, kind: e.source === 'salary' ? 'salary' : 'expense_payment', ref_id: p.id, note: `Expense ${e.number}: ${e.title}`, guard: true });
      await q('update expenses set paid = paid + $2, updated_at = now() where id = $1', [id, amount]);
      await audit(q, a, 'create', 'expense_payment', p.id, `expense ${e.number} amount ${amount}`);
      await labBillPaymentChanged(q, a, id);   // a bill from a lab invoice: the lab's invoice shows the payment
      await radBillPaymentChanged(q, a, id);   // a bill from a radiology centre's statement: the centre's statement shows the payment
      return p;
    });
  }
  @Perm('expenses.view') @Get('expenses/:id/payments')
  expensePayments(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => q('select p.id, p.amount, p.paid_on, p.note, t.name as treasury, t.name_ar as treasury_ar, u.name as by from expense_payments p left join treasuries t on t.id = p.treasury_id left join users u on u.id = p.created_by where p.expense_id = $1 and p.deleted_at is null order by p.paid_on desc', [id])); }
  @Perm('expenses.delete') @Delete('expense-payments/:id')
  unpay(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [p] = await q('update expense_payments set deleted_at = now() where id = $1 and deleted_at is null returning expense_id, treasury_id, amount', [id]); if (!p) throw new NotFoundException();
      await q('update expenses set paid = paid - $2, updated_at = now() where id = $1', [p.expense_id, p.amount]);
      if (p.treasury_id) await moveMoney(q, a, { treasury_id: p.treasury_id, amount: Number(p.amount), kind: 'adjustment', ref_id: id, note: 'Expense payment deleted' });
      await audit(q, a, 'delete', 'expense_payment', id, `amount ${p.amount}`); await labBillPaymentChanged(q, a, p.expense_id); await radBillPaymentChanged(q, a, p.expense_id); return { ok: true };
    });
  }
  @Perm('associates.view') @Get('associates/:id/statement')
  statement(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => ({
      expenses: await q(`select e.id, e.number, e.spent_on, e.title, e.amount, e.paid, (e.amount - e.paid) as remaining from expenses e where e.associate_id = $1 and e.deleted_at is null order by e.spent_on desc limit 200`, [id]),
      lab_orders: await q(`select l.id, l.number, l.item, l.status, l.due_on, l.cost, pe.full_name as patient from lab_orders l join patients p on p.id = l.patient_id join persons pe on pe.id = p.person_id where l.lab_id = $1 and l.deleted_at is null order by l.created_at desc limit 200`, [id]),
      approvals: await q(`select x.id, x.number, x.status, x.requested, x.approved, pe.full_name as patient from insurance_approvals x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.company_id = $1 and x.deleted_at is null order by x.created_at desc limit 200`, [id]),
    }));
  }

  // ---------- stock: quantity per branch is the sum of its moves
  @Perm('inventory.view') @Get('inventory/stock')
  stock(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => {
      // The branch is written into the SQL as a checked UUID, not as a parameter, because the counting query does not always mention it.
      if (query.branch && (!/^[0-9a-f-]{36}$/i.test(query.branch) || !allowedBranch(a, query.branch))) throw new ForbiddenException('No access to this branch');
      const ids: string[] = query.branch ? [query.branch] : a.branchIds, params: any[] = [];
      const bw = ids.length ? ` and m.branch_id in (${ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).map((x) => `'${x}'::uuid`).join(', ')})` : '';
      const QTY = `(coalesce((select sum(m.qty) from stock_moves m where m.item_id = x.id${bw}), 0))`;
      return runList(q, { from: 'items x', where: 'x.deleted_at is null', defaultSort: 'name', search: ['x.name', 'x.name_ar', 'x.sku'],
        columns: { id: 'x.id', sku: 'x.sku', name: 'x.name', name_ar: 'x.name_ar', category: 'x.category', unit: 'x.unit', min_qty: 'x.min_qty', cost: 'x.cost', qty: QTY, value: `(${QTY} * x.cost)`, low: `(${QTY} <= x.min_qty)` },
        filters: { category: 'x.category = $v', low: `(${QTY} <= x.min_qty)::text = $v` }, totals: { value: `coalesce(sum(${QTY} * x.cost), 0)`, low: `count(*) filter (where ${QTY} <= x.min_qty)` } }, query, params);
    });
  }
  @Perm('inventory.view') @Get('inventory/moves')
  stockMoves(@CurrentAuth() a: Auth, @Query() query: any) { return tx(a, (q) => { const params: any[] = []; return runList(q, { ...STOCK, where: 'true' + branchClause(a, 'm.branch_id', params, query.branch) }, query, params); }); }
  @Perm('inventory.move') @Post('inventory/moves')
  stockMove(@CurrentAuth() a: Auth, @Body() b: any) {
    const qty = Number(b.qty);
    if (!b.item_id || !b.branch_id || !(qty > 0)) throw new BadRequestException('Item, branch and a quantity above zero are required');
    if (!['purchase', 'usage', 'transfer', 'adjustment', 'opening'].includes(b.kind)) throw new BadRequestException('Unknown move');
    if (b.kind === 'transfer' && (!b.to_branch_id || b.to_branch_id === b.branch_id)) throw new BadRequestException('Choose the branch that receives the items');
    if (!allowedBranch(a, b.branch_id)) throw new ForbiddenException('No access to this branch');
    const out = b.kind === 'usage' || b.kind === 'transfer' || (b.kind === 'adjustment' && b.direction === 'out');
    return tx(a, async (q) => {
      const [it] = await q('select id, name, cost from items where id = $1 and deleted_at is null for update', [b.item_id]); if (!it) throw new BadRequestException('Choose an item');
      if (out) { const [s] = await q('select coalesce(sum(qty), 0) as qty from stock_moves where item_id = $1 and branch_id = $2', [b.item_id, b.branch_id]); if (Number(s.qty) < qty) throw new BadRequestException(`Only ${Number(s.qty)} of ${it.name} is in this branch`); }
      const ins = (branch: string, signed: number, note: string | null) => q('insert into stock_moves(org_id, branch_id, item_id, qty, kind, unit_cost, associate_id, patient_id, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id',
        [a.orgId, branch, b.item_id, signed, b.kind, b.unit_cost ?? null, b.associate_id || null, b.patient_id || null, note, a.userId]);
      const [m] = await ins(b.branch_id, out ? -qty : qty, b.note ?? null);
      if (b.kind === 'transfer') await ins(b.to_branch_id, qty, b.note ?? null);
      if (b.kind === 'purchase' && Number(b.unit_cost) > 0) await q('update items set cost = $2, updated_at = now() where id = $1', [b.item_id, Number(b.unit_cost)]);
      await audit(q, a, 'create', 'stock_move', m.id, `${b.kind} ${qty} ${it.name}`); return m;
    });
  }
}
