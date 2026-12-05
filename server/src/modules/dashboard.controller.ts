import { Controller, Get, Query } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, branchClause } from '../core/auth';
import { APPT_SELECT } from './appointments.controller';

@Controller('api/dashboard')
export class DashboardController {
  /** Dashboard tab 1: the day's appointments on the left, the day's invoices on the right. */
  @Perm('dashboard.view') @Get('today')
  today(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, async (q) => {
      const date = query.date || new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
      const ap: any[] = [date];
      let where = `ap.deleted_at is null and ap.starts_at >= ($1::date at time zone 'Africa/Cairo') and ap.starts_at < (($1::date + 1) at time zone 'Africa/Cairo')` + branchClause(a, 'ap.branch_id', ap, query.branch);
      if (query.doctor) { ap.push(query.doctor); where += ` and ap.doctor_id = $${ap.length}`; }
      const appointments = await q(`${APPT_SELECT} where ${where} order by ap.starts_at limit 500`, ap);
      let overdue: any[] = [];
      if (query.overdue === '1') {
        const op: any[] = [date];
        const ow = `ap.deleted_at is null and ap.status in ('open','confirmed','delayed') and ap.starts_at < ($1::date at time zone 'Africa/Cairo') and ap.starts_at > ($1::date - 30)` + branchClause(a, 'ap.branch_id', op, query.branch);
        overdue = await q(`${APPT_SELECT} where ${ow} order by ap.starts_at desc limit 100`, op);
      }
      let invoices: any[] = [], totals = { total: 0, paid: 0, remaining: 0 };
      if (a.perms.has('invoices.view')) {
        const ip: any[] = [date];
        let iw = `i.deleted_at is null and i.issued_at >= ($1::date at time zone 'Africa/Cairo') and i.issued_at < (($1::date + 1) at time zone 'Africa/Cairo')` + branchClause(a, 'i.branch_id', ip, query.branch);
        if (query.unpaid === '1') iw += ' and (i.total - i.credited - i.paid) > 0';
        invoices = await q(`select i.id, i.number, i.total, i.paid, (i.total - i.credited - i.paid) as remaining, i.issued_at, p.id as patient_id, pe.full_name as patient_name, p.file_no
          from invoices i join patients p on p.id = i.patient_id join persons pe on pe.id = p.person_id where ${iw} order by i.issued_at desc limit 200`, ip);
        const [t] = await q(`select coalesce(sum(i.total),0) as total, coalesce(sum(i.paid),0) as paid, coalesce(sum(i.total - i.credited - i.paid),0) as remaining from invoices i where ${iw}`, ip);
        totals = t;
      }
      const counts: Record<string, number> = {};
      for (const x of appointments) counts[x.status] = (counts[x.status] ?? 0) + 1;
      return { date, appointments, overdue, counts, invoices, totals, canSeeInvoices: a.perms.has('invoices.view') };
    });
  }
}
