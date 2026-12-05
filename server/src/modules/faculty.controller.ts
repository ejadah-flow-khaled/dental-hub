import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm } from '../core/auth';
import * as F from './faculty';
import * as F2 from './faculty2';

/**
 * The faculty as its own organisation: who am I, the student's logbook, the supervisor's sign off queue, attendance, the screening clinic,
 * reports, the research export, and the link with clinics (the faculty's side and the clinic's side). The rules live in faculty.ts.
 */
@Controller('api')
export class FacultyController {
  // ---------- everyone in the faculty
  @Perm('faculty.view', 'faculty.manage', 'faculty.student', 'faculty.intake', 'faculty.supervise') @Get('faculty/me')
  me(@CurrentAuth() a: Auth) { return tx(a, (q) => F.facMe(q, a)); }

  // ---------- the student
  @Perm('faculty.student') @Get('faculty/my/logbook')
  logbook(@CurrentAuth() a: Auth) { return tx(a, (q) => F.myLogbook(q, a)); }
  @Perm('faculty.student') @Post('faculty/my/cases/:id/ask')
  ask(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F.askStep(q, a, id, b ?? {})); }

  /** A student asks for a lab order for a patient of one of their own open cases; it waits for the supervisor (faculty2.ts). */
  @Perm('faculty.student') @Get('faculty/my/lab-options')
  labOptions(@CurrentAuth() a: Auth) { return tx(a, (q) => F2.labRequestOptions(q, a)); }
  @Perm('faculty.student') @Post('faculty/my/lab-requests')
  labAsk(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => F2.createLabRequest(q, a, b ?? {})); }
  @Perm('faculty.student') @Post('faculty/my/lab-requests/:id/again')
  labAgain(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F2.resubmitLabRequest(q, a, id, b ?? {})); }
  /** The lab orders of the cases this user may see: a student their own, a head or supervisor their department's, the dean all. */
  @Perm('faculty.student', 'faculty.supervise', 'faculty.manage', 'faculty.view') @Get('faculty/lab-requests')
  labList(@CurrentAuth() a: Auth, @Query('only') only?: string) { return tx(a, (q) => F2.labRequests(q, a, only)); }
  @Perm('faculty.supervise', 'faculty.manage') @Post('faculty/lab-requests/:id/approve')
  labApprove(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => F2.approveLabRequest(q, a, id)); }
  @Perm('faculty.supervise', 'faculty.manage') @Post('faculty/lab-requests/:id/return')
  labReturn(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F2.returnLabRequest(q, a, id, b ?? {})); }

  // ---------- the supervisor
  @Perm('faculty.supervise') @Get('faculty/queue')
  queue(@CurrentAuth() a: Auth) { return tx(a, (q) => F.signQueue(q, a)); }
  @Perm('faculty.supervise') @Post('faculty/cases/:id/return')
  back(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F.returnStep(q, a, id, b ?? {})); }
  @Perm('faculty.supervise', 'faculty.manage') @Get('faculty/attendance')
  attendance(@CurrentAuth() a: Auth, @Query('day') day: string) { return tx(a, (q) => F.attendanceDay(q, a, /^\d{4}-\d{2}-\d{2}$/.test(day ?? '') ? day : new Date().toISOString().slice(0, 10))); }
  @Perm('faculty.supervise', 'faculty.manage') @Post('faculty/attendance')
  mark(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => F.markAttendance(q, a, b ?? {})); }
  @Perm('faculty.view') @Get('faculty/reports')
  reports(@CurrentAuth() a: Auth) { return tx(a, (q) => F.facReports(q, a)); }
  @Perm('faculty.research') @Post('faculty/research')
  research(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, async (q) => ({ columns: F.RESEARCH_COLUMNS, rows: await F.researchExport(q, a, b ?? {}) })); }
  /** The logins of this organisation, for tying a role or a student to a login. */
  @Perm('faculty.manage') @Get('faculty/people')
  people(@CurrentAuth() a: Auth) { return tx(a, (q) => q(`select u.id, u.name, u.name_ar, u.email, m.is_doctor, m.job_title from memberships m join users u on u.id = m.user_id where m.org_id = $1 and m.deleted_at is null and u.disabled_at is null order by u.name`, [a.orgId])); }

  // ---------- the screening clinic
  /** The requirements, for choosing the treatment a patient needs. The screening clinic may read this list, not the students' work. */
  @Perm('faculty.intake', 'faculty.manage', 'faculty.view') @Get('faculty/requirements')
  requirements(@CurrentAuth() a: Auth) { return tx(a, (q) => q('select id, department, title, level, quota from fac_requirements where deleted_at is null order by department, title')); }
  @Perm('faculty.intake', 'faculty.manage') @Get('faculty/intake')
  intake(@CurrentAuth() a: Auth, @Query('status') status?: string) { return tx(a, (q) => F.intakeList(q, a, status)); }
  @Perm('faculty.intake', 'faculty.manage') @Post('faculty/intake')
  intakeNew(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => F.intakeCreate(q, a, b ?? {})); }
  @Perm('faculty.intake', 'faculty.manage') @Post('faculty/intake/:id/screen')
  screen(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F.intakeScreen(q, a, id, b ?? {})); }
  @Perm('faculty.intake', 'faculty.manage') @Post('faculty/intake/:id/decline')
  decline(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F.intakeDecline(q, a, id, b ?? {})); }
  @Perm('faculty.intake', 'faculty.manage') @Get('faculty/intake/:id/propose')
  propose(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => F.intakePropose(q, a, id)); }
  @Perm('faculty.intake', 'faculty.manage') @Post('faculty/intake/:id/assign')
  assign(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F.intakeAssign(q, a, id, b ?? {})); }
  /** Finished cases that came through the screening clinic and still wait for the supervisor's summary, cut to what the supervisor may see. */
  @Perm('faculty.supervise') @Get('faculty/summaries')
  summaries(@CurrentAuth() a: Auth) {
    return tx(a, (q) => q(`select i.id, i.number, coalesce(pe.full_name, i.p_name) as patient, r.title as requirement, r.department, st.name as student, i.source_clinic, c.summary, c.summary_by, c.summary_at
      from fac_intake i join fac_cases c on c.id = i.case_id join fac_requirements r on r.id = c.requirement_id join fac_students st on st.id = c.student_id left join patients p on p.id = i.patient_id left join persons pe on pe.id = p.person_id
      where i.deleted_at is null and i.status = 'finished' and fac_sees($1, c.org_id, $2, c.student_id, r.department) order by (c.summary is null) desc, i.status_at desc limit 100`, [a.userId, a.perms.has('faculty.manage')]));
  }
  @Perm('faculty.supervise') @Post('faculty/intake/:id/summary')
  summary(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F.intakeSummary(q, a, id, b ?? {})); }

  // ---------- the link: the faculty's side
  @Perm('faculty.manage', 'faculty.intake') @Get('faculty/link')
  link(@CurrentAuth() a: Auth) { return tx(a, (q) => F.facultyLinkInfo(q, a)); }
  @Perm('faculty.manage') @Post('faculty/link/regenerate')
  regenerate(@CurrentAuth() a: Auth) { return tx(a, (q) => F.facultyNewCode(q, a)); }
  @Perm('faculty.manage') @Post('faculty/links/:id/unlink')
  unlink(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => F.facultyUnlink(q, a, id)); }

  // ---------- the link: the clinic's side
  @Perm('associates.manage') @Post('fac-partners/:id/hub-link')
  clinicLink(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => F.clinicLink(q, a, id, b ?? {})); }
  @Perm('associates.manage') @Delete('fac-partners/:id/hub-link')
  clinicUnlink(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => F.clinicUnlink(q, a, id)); }
  @Perm('faculty.refer') @Get('faculty-referrals')
  referrals(@CurrentAuth() a: Auth, @Query('patient') patient?: string) { return tx(a, (q) => F.referralList(q, a, patient)); }
  /** What would be sent for this patient: the screen shows it before the dentist confirms. Nothing is sent by this call. */
  @Perm('faculty.refer') @Get('faculty-referrals/facts')
  facts(@CurrentAuth() a: Auth, @Query('patient_id') patient: string, @Query('partner_id') partner: string) { return tx(a, async (q) => { const f = await F.referralFacts(q, a, patient, partner); return { faculty: f.partner.hub_name, crosses: f.crosses, stays: f.stays }; }); }
  @Perm('faculty.refer') @Post('faculty-referrals')
  refer(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => F.referToFaculty(q, a, b ?? {})); }
}
