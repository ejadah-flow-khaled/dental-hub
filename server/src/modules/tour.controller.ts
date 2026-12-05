import { Controller, ForbiddenException, Get, NotFoundException, Post } from '@nestjs/common';
import { Q, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, checkPassword } from '../core/auth';
import { DEMO_PASSWORD } from '../db/seed';
import { bookTourVisit } from '../db/seed5_tour';

/**
 * The demo tour (docs/DEMO-TOUR.md): the seven steps of the Tour button, all on one sample patient. This answers where each step's record is.
 * Only an organisation that holds the sample data has a tour (table demo_tour, written by the seed); any other answers 404 and shows no button.
 * Every record is looked up again on each call, so a record deleted since the seed is reported as missing instead of breaking a step.
 */
async function tourRow(q: Q, a: Auth) {
  const [t] = await q('select * from demo_tour where org_id = $1', [a.orgId]); if (!t) throw new NotFoundException('This organisation has no demo tour');
  const [p] = await q(`select p.id, p.file_no, p.branch_id, pe.full_name, pe.phone, b.name as branch_name, b.name_ar as branch_name_ar from patients p join persons pe on pe.id = p.person_id join branches b on b.id = p.branch_id where p.id = $1 and p.deleted_at is null`, [t.patient_id]);
  if (!p) throw new NotFoundException('The patient of the demo tour was deleted');
  if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
  return { t, p };
}

@Controller('api/tour')
export class TourController {
  @Perm('patients.view') @Get()
  get(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => {
      const { t, p } = await tourRow(q, a);
      // the visit: the tour's own appointment when it is today, else any open visit of this patient today
      const [visit] = await q(`select ap.id, ap.starts_at, ap.ends_at, ap.status, ap.branch_id, (ap.starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date as today
          from appointments ap where ap.patient_id = $1 and ap.deleted_at is null and ap.status not in ('canceled','no_show','note','waiting_list')
          order by ((ap.starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date) desc, (ap.id = $2) desc, ap.starts_at desc limit 1`, [p.id, t.appointment_id]);
      const study = async (where: string) => (await q(`select s.id from studies s where s.patient_id = $1 and s.deleted_at is null and ${where} order by s.created_at limit 1`, [p.id]))[0]?.id ?? null;
      const design = async (id: string | null) => (id ? (await q(`select id, title, kind from designs where id = $1 and deleted_at is null`, [id]))[0] ?? null : null);
      const [lab] = t.lab_order_id ? await q(`select id, number, status from lab_orders where id = $1 and deleted_at is null`, [t.lab_order_id]) : [];
      const [org] = await q('select portal_code from organisations where id = $1', [a.orgId]);
      const [acc] = await q(`select a.status, a.phone, l.password_hash from portal_accounts a left join portal_logins l on l.id = a.login_id where a.patient_id = $1`, [p.id]);
      const out = {
        patient: { id: p.id, name: p.full_name, file_no: p.file_no, phone: p.phone, branch_id: p.branch_id, branch_name: p.branch_name, branch_name_ar: p.branch_name_ar },
        visit: visit ? { id: visit.id, starts_at: visit.starts_at, ends_at: visit.ends_at, status: visit.status, today: visit.today } : null,
        studies: { panoramic: await study(`s.kind = 'panoramic'`), periapical: await study(`s.kind = 'periapical'`), cbct: await study(`s.kind = 'cbct'`), photo: await study(`s.kind = 'photo'`), scan: await study(`s.kind = 'scan' and s.title not like 'Design files:%'`) },
        designs: { implant: await design(t.implant_design_id), smile: await design(t.smile_design_id), cad: await design(t.cad_design_id) },
        lab_order: lab ? { id: lab.id, number: lab.number, status: lab.status } : null,
        // the sample password is shown only while it still opens this login: once someone changes it, the screen says so instead
        portal: acc ? { code: org.portal_code, phone: p.phone, active: acc.status === 'active', sample_password: acc.password_hash && checkPassword(DEMO_PASSWORD, acc.password_hash) ? DEMO_PASSWORD : null } : null,
      };
      return { ...out, missing: [!out.visit?.today && 'visit', !out.studies.panoramic && !out.studies.periapical && 'xrays', !out.designs.implant && 'implant', !out.designs.smile && 'smile', !out.designs.cad && 'cad', !out.lab_order && 'lab', !out.portal?.active && 'portal'].filter(Boolean) };
    });
  }

  /** Books the tour patient's visit for today (first free half hour from now), for a tour shown on a later day. Does nothing when there is one already. */
  @Perm('appointments.create') @Post('visit')
  visit(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => {
      const { p } = await tourRow(q, a);
      const [today] = await q(`select id from appointments where patient_id = $1 and deleted_at is null and status not in ('canceled','no_show','note','waiting_list') and (starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date order by starts_at limit 1`, [p.id]);
      if (today) return { id: today.id, booked: false };
      const id = await bookTourVisit(q, a.orgId, p.id, a.userId); if (!id) throw new NotFoundException('No room of this branch is free today');
      await q('update demo_tour set appointment_id = $2, updated_at = now() where org_id = $1', [a.orgId, id]);
      await audit(q, a, 'create', 'appointment', id, 'demo tour visit of today'); return { id, booked: true };
    });
  }
}
