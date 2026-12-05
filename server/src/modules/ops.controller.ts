import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, audit, branchClause } from '../core/auth';
import { runList } from '../core/list';
import { BALANCE, moveMoney } from '../core/treasury';

const cairoDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Commission is a percent of the doctor's completed work in the month, after discounts. */
const SHEET = `select u.id as user_id, u.name, u.name_ar, m.is_doctor, coalesce(sp.base, 0) as base, coalesce(sp.commission_pct, 0) as commission_pct,
  coalesce((select sum(o.price - o.discount) from operations o where o.doctor_id = u.id and o.deleted_at is null and o.status = 'completed' and to_char(o.completed_at at time zone 'Africa/Cairo', 'YYYY-MM') = $1), 0) as work_done,
  coalesce(pr.bonus, 0) as bonus, coalesce(pr.deduction, 0) as deduction, pr.paid_at, pr.expense_id,
  (select count(distinct (at2.clock_in at time zone 'Africa/Cairo')::date)::int from attendance at2 where at2.user_id = u.id and to_char(at2.clock_in at time zone 'Africa/Cairo', 'YYYY-MM') = $1) as days_present
  from memberships m join users u on u.id = m.user_id left join salary_profiles sp on sp.user_id = u.id left join payroll pr on pr.user_id = u.id and pr.month = $1 where m.deleted_at is null and u.disabled_at is null`;
const net = (r: any) => { const commission = Math.round(Number(r.work_done) * Number(r.commission_pct)) / 100; return { ...r, commission, net: Number(r.base) + commission + Number(r.bonus) - Number(r.deduction) }; };

@Controller('api')
export class OpsController {
  // ---------- red count badges in the menu, and the alerts list
  @Get('badges')
  badges(@CurrentAuth() a: Auth, @Query('branch') branch?: string) {
    const has = (k: string) => a.perms.has(k);
    return tx(a, async (q) => {
      const one = async (ok: boolean, sql: string, col: string | null, extra: any[] = []) => { if (!ok) return 0; const params = [...extra]; const w = col ? branchClause(a, col, params, branch) : ''; return Number((await q(sql.replace('$W', w), params))[0].n); };
      return {
        lab: await one(has('lab.view'), `select count(*) as n from lab_orders x where x.deleted_at is null and x.due_on < current_date and x.status in ('sent','in_lab')$W`, 'x.branch_id'),
        crm: await one(has('crm.view'), `select count(*) as n from leads x where x.deleted_at is null and x.stage not in ('won','lost') and x.next_follow_up <= current_date${has('crm.view_all') ? '' : ' and x.owner_id = $1'}$W`, 'x.branch_id', has('crm.view_all') ? [] : [a.userId])
          // unread messages from patients in the inbox (email replies, and WhatsApp when the clinic switched it on)
          + await one(has('messages.send'), `select count(*) as n from msg_inbound i join patients p on p.id = i.patient_id where i.read_at is null and i.kind = 'message'$W`, 'p.branch_id')
          // email addresses that came back and wait for a person to fix them (emailfix.ts)
          + await one(has('messages.send'), `select count(*) as n from email_fix f join patients p on p.id = f.patient_id where f.state = 'open'$W`, 'p.branch_id'),
        finances: await one(has('expenses.view'), `select count(*) as n from expenses x where x.deleted_at is null and x.paid < x.amount and x.due_on < current_date$W`, 'x.branch_id'),
        inventory: await one(has('inventory.view'), `select count(*) as n from items i where i.deleted_at is null and coalesce((select sum(m.qty) from stock_moves m where m.item_id = i.id$W), 0) <= i.min_qty`, 'm.branch_id'),
        tasks: await one(has('tasks.view'), `select count(*) as n from tasks x where x.deleted_at is null and x.status = 'open' and x.assignee_id = $1 and (x.due_on is null or x.due_on <= current_date)`, null, [a.userId]),
        insurance: await one(has('insurance.view'), `select count(*) as n from insurance_approvals x where x.deleted_at is null and x.status = 'submitted' and x.submitted_on < current_date - 3$W`, 'x.branch_id'),
      };
    });
  }
  @Get('alerts')
  alerts(@CurrentAuth() a: Auth, @Query('branch') branch?: string) {
    const has = (k: string) => a.perms.has(k);
    return tx(a, async (q) => {
      const out: any[] = [];
      const add = async (ok: boolean, kind: string, link: string, sql: string, col: string, extra: any[] = []) => { if (!ok) return; const params = [...extra]; const w = branchClause(a, col, params, branch); for (const r of await q(sql.replace('$W', w), params)) out.push({ kind, link, ...r }); };
      await add(has('lab.view'), 'late_lab_order', '/lab', `select x.id, 'Lab order ' || x.number || ': ' || x.item as title, pe.full_name as detail, x.due_on as day from lab_orders x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.deleted_at is null and x.due_on < current_date and x.status in ('sent','in_lab')$W order by x.due_on limit 20`, 'x.branch_id');
      await add(has('inventory.view'), 'low_stock', '/inventory', `select i.id, i.name as title, i.name_ar as title_ar, s.qty || ' ' || i.unit as detail, null::date as day from items i join lateral (select coalesce(sum(m.qty), 0) as qty from stock_moves m where m.item_id = i.id$W) s on true where i.deleted_at is null and s.qty <= i.min_qty order by s.qty limit 20`, 'm.branch_id');
      await add(has('expenses.view'), 'expense_due', '/finances', `select x.id, x.title, (x.amount - x.paid)::text as detail, x.due_on as day from expenses x where x.deleted_at is null and x.paid < x.amount and x.due_on < current_date$W order by x.due_on limit 20`, 'x.branch_id');
      await add(has('insurance.view'), 'approval_waiting', '/finances', `select x.id, 'Approval ' || x.number as title, pe.full_name as detail, x.submitted_on as day from insurance_approvals x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.deleted_at is null and x.status = 'submitted' and x.submitted_on < current_date - 3$W order by x.submitted_on limit 20`, 'x.branch_id');
      await add(has('insurance.view'), 'approval_expiring', '/finances', `select x.id, 'Approval ' || x.number as title, pe.full_name as detail, x.valid_until as day from insurance_approvals x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.deleted_at is null and x.status in ('approved','partly_approved') and x.valid_until between current_date and current_date + 7$W order by x.valid_until limit 20`, 'x.branch_id');
      // a linked lab's work on the way or delivered, until someone opens the order (labcourier.ts)
      await add(has('lab.view'), 'lab_shipment', '/lab', `select x.id, 'Lab order ' || x.number || ': ' || x.item as title, pe.full_name as detail, x.ship_state_at::date as day, x.ship_state as state from lab_orders x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.deleted_at is null and x.ship_state in ('on_the_way','delivered') and x.ship_state_at > now() - interval '3 days' and (x.ship_seen_at is null or x.ship_seen_at < x.ship_state_at)$W order by x.ship_state_at desc limit 20`, 'x.branch_id');
      // a result a radiology centre delivered on the hub that nobody opened yet (radlink.ts)
      await add(has('radiology.view'), 'rad_result', '/radiology', `select x.id, x.image_type || ' from ' || x.centre_name as title, pe.full_name as detail, x.delivered_at::date as day from rad_orders x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.deleted_at is null and x.delivered_at is not null and x.seen_at is null$W order by x.delivered_at desc limit 20`, 'x.branch_id');
      await add(has('tasks.view'), 'task_due', '/', `select x.id, x.title, x.note as detail, x.due_on as day from tasks x where x.deleted_at is null and x.status = 'open' and x.assignee_id = $1 and x.due_on <= current_date$W order by x.due_on limit 20`, 'x.branch_id', [a.userId]);
      return out;
    });
  }

  // ---------- attendance clock
  @Perm('attendance.clock') @Get('attendance/me')
  myClock(@CurrentAuth() a: Auth) { return tx(a, async (q) => (await q('select id, clock_in from attendance where user_id = $1 and clock_out is null order by clock_in desc limit 1', [a.userId]))[0] ?? null); }
  @Perm('attendance.clock') @Post('attendance/clock')
  clock(@CurrentAuth() a: Auth, @Body() b: any) {
    return tx(a, async (q) => {
      const [open] = await q('select id from attendance where user_id = $1 and clock_out is null order by clock_in desc limit 1', [a.userId]);
      if (open) { await q('update attendance set clock_out = now() where id = $1', [open.id]); await audit(q, a, 'update', 'attendance', open.id, 'clock out'); return { clocked_in: false }; }
      const [r] = await q('insert into attendance(org_id, branch_id, user_id) values ($1,$2,$3) returning id, clock_in', [a.orgId, b.branch_id || a.branchIds[0] || null, a.userId]);
      await audit(q, a, 'create', 'attendance', r.id, 'clock in'); return { clocked_in: true, ...r };
    });
  }
  @Perm('attendance.view') @Get('attendance')
  attendance(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => { const params: any[] = []; return runList(q, { from: 'attendance x join users u on u.id = x.user_id left join branches b on b.id = x.branch_id', where: 'true' + branchClause(a, 'x.branch_id', params, query.branch),
      columns: { id: 'x.id', clock_in: 'x.clock_in', clock_out: 'x.clock_out', user: 'u.name', user_ar: 'u.name_ar', branch: 'b.name', branch_ar: 'b.name_ar', hours: 'round((extract(epoch from (coalesce(x.clock_out, now()) - x.clock_in)) / 3600)::numeric, 1)' },
      search: ['u.name', 'u.name_ar'], dateColumn: 'x.clock_in', filters: { user: 'x.user_id = $v' }, totals: { hours: 'coalesce(round(sum(extract(epoch from (coalesce(x.clock_out, now()) - x.clock_in)) / 3600)::numeric, 1), 0)' }, defaultSort: 'clock_in', defaultDir: 'desc' }, query, params); });
  }

  // ---------- salaries
  @Perm('salaries.view') @Get('salaries')
  salaries(@CurrentAuth() a: Auth, @Query('month') month = cairoDay().slice(0, 7)) {
    if (!MONTH.test(month)) throw new BadRequestException('Month must look like 2026-12');
    return tx(a, async (q) => ({ month, rows: (await q(`${SHEET} order by m.is_doctor desc, u.name`, [month])).map(net) }));
  }
  @Perm('salaries.manage') @Put('salaries/:userId/profile')
  profile(@CurrentAuth() a: Auth, @Param('userId') uid: string, @Body() b: any) {
    const base = Number(b.base), pct = Number(b.commission_pct);
    if (!(base >= 0) || !(pct >= 0) || pct > 100) throw new BadRequestException('Base salary must be zero or more and commission between 0 and 100 percent');
    return tx(a, async (q) => { await q('insert into salary_profiles(org_id, user_id, base, commission_pct) values ($1,$2,$3,$4) on conflict (org_id, user_id) do update set base = excluded.base, commission_pct = excluded.commission_pct, updated_at = now()', [a.orgId, uid, base, pct]);
      await audit(q, a, 'update', 'salary_profile', uid, `base ${base} commission ${pct}%`); return { ok: true }; });
  }
  @Perm('salaries.manage') @Put('salaries/:userId/:month')
  adjust(@CurrentAuth() a: Auth, @Param('userId') uid: string, @Param('month') month: string, @Body() b: any) {
    const bonus = Number(b.bonus) || 0, deduction = Number(b.deduction) || 0;
    if (!MONTH.test(month) || bonus < 0 || deduction < 0) throw new BadRequestException('Bonus and deduction must be zero or more');
    return tx(a, async (q) => {
      const [p] = await q('select paid_at from payroll where user_id = $1 and month = $2', [uid, month]); if (p?.paid_at) throw new BadRequestException('This salary was already paid');
      await q('insert into payroll(org_id, user_id, month, bonus, deduction, created_by) values ($1,$2,$3,$4,$5,$6) on conflict (org_id, user_id, month) do update set bonus = excluded.bonus, deduction = excluded.deduction', [a.orgId, uid, month, bonus, deduction, a.userId]);
      await audit(q, a, 'update', 'payroll', uid, `${month} bonus ${bonus} deduction ${deduction}`); return { ok: true };
    });
  }
  /** Paying a salary writes an expense, pays it from the chosen box, and freezes the numbers of that month. */
  @Perm('salaries.manage') @Post('salaries/:userId/:month/pay')
  pay(@CurrentAuth() a: Auth, @Param('userId') uid: string, @Param('month') month: string, @Body() b: any) {
    if (!MONTH.test(month) || !b.treasury_id) throw new BadRequestException('Choose the month and the treasury box');
    return tx(a, async (q) => {
      const row = (await q(`${SHEET} and u.id = $2`, [month, uid])).map(net)[0]; if (!row) throw new NotFoundException();
      if (row.paid_at) throw new BadRequestException('This salary was already paid'); if (!(row.net > 0)) throw new BadRequestException('Nothing to pay');
      const [t] = await q('select branch_id from treasuries where id = $1 and deleted_at is null', [b.treasury_id]); if (!t) throw new BadRequestException('Choose a treasury box');
      let [cat] = await q(`select id from expense_categories where name = 'Salaries' and deleted_at is null limit 1`); if (!cat) [cat] = await q(`insert into expense_categories(org_id, name, name_ar) values ($1, 'Salaries', 'المرتبات') returning id`, [a.orgId]);
      const [e] = await q(`insert into expenses(org_id, branch_id, number, category_id, title, amount, paid, source, created_by) values ($1,$2,(select coalesce(max(number),0)+1 from expenses),$3,$4,$5,$5,'salary',$6) returning id`, [a.orgId, t.branch_id, cat.id, `Salary ${month}: ${row.name}`, row.net, a.userId]);
      const [p] = await q('insert into expense_payments(org_id, branch_id, expense_id, treasury_id, amount, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [a.orgId, t.branch_id, e.id, b.treasury_id, row.net, a.userId]);
      await moveMoney(q, a, { treasury_id: b.treasury_id, amount: -row.net, kind: 'salary', ref_id: p.id, note: `Salary ${month}: ${row.name}`, guard: true });
      await q(`insert into payroll(org_id, user_id, month, base, commission, bonus, deduction, paid_at, expense_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,now(),$8,$9)
        on conflict (org_id, user_id, month) do update set base = excluded.base, commission = excluded.commission, paid_at = now(), expense_id = excluded.expense_id`, [a.orgId, uid, month, row.base, row.commission, row.bonus, row.deduction, e.id, a.userId]);
      await audit(q, a, 'create', 'salary_payment', uid, `${month} net ${row.net}`); return { ok: true, net: row.net };
    });
  }

  // ---------- clinic profile
  @Get('settings/clinic')
  clinic(@CurrentAuth() a: Auth) { return tx(a, async (q) => (await q('select name, name_ar, type, currency, timezone, settings from organisations where id = $1', [a.orgId]))[0]); }
  @Perm('settings.clinic.manage') @Put('settings/clinic')
  saveClinic(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!String(b.name || '').trim()) throw new BadRequestException('Name is required');
    const s = b.settings ?? {}, keep = Object.fromEntries(['phone', 'address', 'address_ar', 'tax_number', 'commercial_register', 'invoice_footer', 'invoice_footer_ar', 'opens', 'closes', 'whatsapp'].map((k) => [k, String(s[k] ?? '').slice(0, 500)]));
    return tx(a, async (q) => { await q("update organisations set name = $2, name_ar = $3, settings = coalesce(settings, '{}'::jsonb) || $4::jsonb where id = $1", [a.orgId, b.name.trim(), b.name_ar || null, JSON.stringify(keep)]); await audit(q, a, 'update', 'clinic_profile', a.orgId); return { ok: true }; });
  }

  // ---------- dashboard tabs: payments, inventory, summary
  @Perm('dashboard.view') @Get('dashboard/extra')
  extra(@CurrentAuth() a: Auth, @Query() query: any) {
    const day = query.date || cairoDay(), money = a.perms.has('dashboard.money') || a.perms.has('payments.view');
    return tx(a, async (q) => {
      const P = (col: string) => { const params: any[] = [day]; return { params, w: branchClause(a, col, params, query.branch) }; };
      const p1 = P('pay.branch_id'), p2 = P('t.branch_id'), p3 = P('m.branch_id'), p4 = P('ap.branch_id'), p5 = P('p.branch_id'), p6 = P('i.branch_id'), p7 = P('e.branch_id');
      const DAY = (c: string) => `(${c} at time zone 'Africa/Cairo')::date = $1::date`, MON = (c: string) => `to_char(${c} at time zone 'Africa/Cairo', 'YYYY-MM') = left($1, 7)`;
      return {
        date: day, canSeeMoney: money,
        payments: !money ? null : {
          by_method: await q(`select pay.method, count(*)::int as n, sum(pay.amount) as amount from payments pay where pay.deleted_at is null and ${DAY('pay.received_at')}${p1.w} group by 1 order by 2 desc`, p1.params),
          list: await q(`select pay.id, pay.number, pay.received_at, pay.amount, pay.method, pe.full_name as patient, p.id as patient_id, u.name as by from payments pay join patients p on p.id = pay.patient_id join persons pe on pe.id = p.person_id left join users u on u.id = pay.created_by where pay.deleted_at is null and ${DAY('pay.received_at')}${p1.w} order by pay.received_at desc limit 100`, p1.params),
          boxes: await q(`select t.id, t.name, t.name_ar, t.kind, b.name as branch, b.name_ar as branch_ar, ${BALANCE} as balance from treasuries t left join branches b on b.id = t.branch_id where t.deleted_at is null and $1::text is not null${p2.w} order by b.name, t.kind`, p2.params),
          expenses_paid: (await q(`select coalesce(sum(e.amount), 0) as amount from expense_payments e where e.deleted_at is null and e.paid_on = $1::date${p7.w}`, p7.params))[0].amount,
        },
        inventory: !a.perms.has('inventory.view') ? null : {
          low: await q(`select i.id, i.name, i.name_ar, i.unit, i.min_qty, s.qty from items i join lateral (select coalesce(sum(m.qty), 0) as qty from stock_moves m where m.item_id = i.id and $1::text is not null${p3.w}) s on true where i.deleted_at is null and s.qty <= i.min_qty order by s.qty limit 30`, p3.params),
          used_today: await q(`select i.name, i.name_ar, i.unit, -sum(m.qty) as qty from stock_moves m join items i on i.id = m.item_id where m.kind = 'usage' and ${DAY('m.moved_at')}${p3.w} group by 1,2,3 order by 4 desc limit 30`, p3.params),
        },
        summary: {
          appointments: (await q(`select count(*)::int as total, count(*) filter (where ap.status = 'completed')::int as completed, count(*) filter (where ap.status = 'no_show')::int as no_show, count(*) filter (where ap.status = 'canceled')::int as canceled from appointments ap where ap.deleted_at is null and ${MON('ap.starts_at')} and ap.starts_at <= now()${p4.w}`, p4.params))[0],
          new_patients: (await q(`select count(*)::int as n from patients p where p.deleted_at is null and ${MON('p.created_at')}${p5.w}`, p5.params))[0].n,
          money: !money ? null : { invoiced: (await q(`select coalesce(sum(i.total - i.credited), 0) as v from invoices i where i.deleted_at is null and ${MON('i.issued_at')}${p6.w}`, p6.params))[0].v,
            collected: (await q(`select coalesce(sum(pay.amount), 0) as v from payments pay where pay.deleted_at is null and ${MON('pay.received_at')}${p1.w}`, p1.params))[0].v,
            expenses: (await q(`select coalesce(sum(e.amount), 0) as v from expenses e where e.deleted_at is null and to_char(e.spent_on, 'YYYY-MM') = left($1, 7)${p7.w}`, p7.params))[0].v,
            owed_by_patients: (await q(`select coalesce(sum(p.balance), 0) as v from patients p where p.deleted_at is null and $1::text is not null${p5.w}`, p5.params))[0].v },
        },
      };
    });
  }

  // ---------- analytics
  @Perm('analytics.view') @Get('analytics')
  analytics(@CurrentAuth() a: Auth, @Query() query: any) {
    const to = query.to || cairoDay(), from = query.from || `${Number(to.slice(0, 4)) - 1}-${to.slice(5, 7)}-01`, money = a.perms.has('analytics.money');
    return tx(a, async (q) => {
      const run = (col: string | null, sql: string) => { const params: any[] = [from, to]; const w = col ? branchClause(a, col, params, query.branch) : ''; return q(sql.replace('$W', w), params); };
      const R = (c: string) => `(${c} at time zone 'Africa/Cairo')::date between $1::date and $2::date`, M = (c: string) => `to_char(${c} at time zone 'Africa/Cairo', 'YYYY-MM')`;
      return {
        from, to, canSeeMoney: money,
        appointments_by_status: await run('ap.branch_id', `select ap.status as label, count(*)::int as value from appointments ap where ap.deleted_at is null and ${R('ap.starts_at')}$W group by 1 order by 2 desc`),
        appointments_by_month: await run('ap.branch_id', `select ${M('ap.starts_at')} as label, count(*)::int as value, count(*) filter (where ap.status = 'no_show')::int as no_show from appointments ap where ap.deleted_at is null and ${R('ap.starts_at')}$W group by 1 order by 1`),
        new_patients_by_month: await run('p.branch_id', `select ${M('p.created_at')} as label, count(*)::int as value from patients p where p.deleted_at is null and ${R('p.created_at')}$W group by 1 order by 1`),
        patients_by_referral: await run('p.branch_id', `select coalesce(p.referral, 'Unknown') as label, count(*)::int as value from patients p where p.deleted_at is null and ${R('p.created_at')}$W group by 1 order by 2 desc limit 10`),
        top_procedures: await run('o.branch_id', `select pr.name as label, pr.name_ar as label_ar, count(*)::int as value${money ? ', sum(o.price - o.discount) as amount' : ''} from operations o join procedures pr on pr.id = o.procedure_id where o.deleted_at is null and o.status = 'completed' and ${R('o.completed_at')}$W group by 1,2 order by 3 desc limit 10`),
        leads_by_stage: !a.perms.has('crm.view') ? null : await run('x.branch_id', `select x.stage as label, count(*)::int as value from leads x where x.deleted_at is null and ${R('x.created_at')}$W group by 1`),
        leads_by_source: !a.perms.has('crm.view') ? null : await run('x.branch_id', `select coalesce(x.source, 'Unknown') as label, count(*)::int as value, count(*) filter (where x.stage = 'won')::int as won from leads x where x.deleted_at is null and ${R('x.created_at')}$W group by 1 order by 2 desc limit 10`),
        lab_by_status: !a.perms.has('lab.view') ? null : await run('x.branch_id', `select x.status as label, count(*)::int as value from lab_orders x where x.deleted_at is null and ${R('x.created_at')}$W group by 1 order by 2 desc`),
        lab_turnaround_days: !a.perms.has('lab.view') ? null : (await run('x.branch_id', `select round(avg(x.received_on - x.sent_on), 1) as v from lab_orders x where x.deleted_at is null and x.received_on is not null and x.sent_on is not null and ${R('x.created_at')}$W`))[0].v,
        ...(money ? {
          revenue_by_month: await run('i.branch_id', `select ${M('i.issued_at')} as label, sum(i.total - i.credited) as value from invoices i where i.deleted_at is null and ${R('i.issued_at')}$W group by 1 order by 1`),
          collected_by_month: await run('pay.branch_id', `select ${M('pay.received_at')} as label, sum(pay.amount) as value from payments pay where pay.deleted_at is null and ${R('pay.received_at')}$W group by 1 order by 1`),
          expenses_by_month: await run('e.branch_id', `select to_char(e.spent_on, 'YYYY-MM') as label, sum(e.amount) as value from expenses e where e.deleted_at is null and e.spent_on between $1::date and $2::date$W group by 1 order by 1`),
          revenue_by_doctor: await run('i.branch_id', `select coalesce(d.name, 'No doctor') as label, d.name_ar as label_ar, sum(i.total - i.credited) as value from invoices i left join users d on d.id = i.doctor_id where i.deleted_at is null and ${R('i.issued_at')}$W group by 1,2 order by 3 desc limit 12`),
          revenue_by_branch: await run('i.branch_id', `select b.name as label, b.name_ar as label_ar, sum(i.total - i.credited) as value from invoices i join branches b on b.id = i.branch_id where i.deleted_at is null and ${R('i.issued_at')}$W group by 1,2 order by 3 desc`),
          revenue_by_category: await run('i.branch_id', `select pr.category as label, sum(l.total) as value from invoice_lines l join invoices i on i.id = l.invoice_id join operations o on o.id = l.operation_id join procedures pr on pr.id = o.procedure_id where i.deleted_at is null and ${R('i.issued_at')}$W group by 1 order by 2 desc`),
          payments_by_method: await run('pay.branch_id', `select pay.method as label, sum(pay.amount) as value from payments pay where pay.deleted_at is null and ${R('pay.received_at')}$W group by 1 order by 2 desc`),
          expenses_by_category: await run('e.branch_id', `select coalesce(c.name, 'Other') as label, c.name_ar as label_ar, sum(e.amount) as value from expenses e left join expense_categories c on c.id = e.category_id where e.deleted_at is null and e.spent_on between $1::date and $2::date$W group by 1,2 order by 3 desc`),
          receivables_age: await run('i.branch_id', `select case when current_date - i.issued_at::date <= 30 then '0 to 30 days' when current_date - i.issued_at::date <= 60 then '31 to 60 days' when current_date - i.issued_at::date <= 90 then '61 to 90 days' else 'Over 90 days' end as label, sum(i.total - i.credited - i.paid) as value
            from invoices i where i.deleted_at is null and i.total - i.credited - i.paid > 0 and $1::text is not null and $2::text is not null$W group by 1 order by min(current_date - i.issued_at::date)`),
        } : {}),
      };
    });
  }
}
