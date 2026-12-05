/**
 * The dental faculty as its own organisation.
 * 1. The wall INSIDE the faculty: the database functions fac_role, fac_sees and fac_sees_student (migration 018) decide what a dean, a department head,
 *    a supervisor and a student may see. Every list and every action here goes through them, so the rule is kept on the server, not in the menu.
 * 2. Step sign off with real logins: the student asks, the supervisor signs with a rubric grade or sends the step back with a note.
 * 3. Intake at the screening clinic and distribution to the students who still need that kind of case.
 * 4. The link with clinics on the hub. The only crossing is `asOrg` (from the lab link): one small job in the other organisation inside the same
 *    transaction, with an audit line in BOTH organisations. What crosses from a clinic: the patient's name, sex, year of birth and mobile number,
 *    the reason and the referring dentist. What crosses back: the state of the referral and, at the end, a short summary signed by the supervisor.
 */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { Auth, allowedBranch, audit, secretKey } from '../core/auth';
import { Resource } from '../core/resource';
import { Q } from '../db/db';
import { asOrg, newCode } from './lablink';
import { RESOURCES, mk } from './resources';
import { findLinkCode } from '../core/linkcode';

export { newCode };
export type FacRole = 'all' | 'staff' | 'student' | 'none';
const canManage = (a: Auth) => a.perms.has('faculty.manage');
export const facRole = async (q: Q, a: Auth) => (await q('select fac_role($1, $2, $3) as r', [a.userId, a.orgId, canManage(a)]))[0].r as FacRole;
const log = (q: Q, orgId: string, userId: string | null, action: string, entity: string, id: string, summary: string) =>
  q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [orgId, userId, action, entity, id, summary]);
/** SQL for "this user may see what belongs to this student in this department", with its two parameters added to the list. */
const sees = (a: Auth, params: any[], student: string, department: string) => { params.push(a.userId, canManage(a)); return `fac_sees($${params.length - 1}::uuid, x.org_id, $${params.length}::boolean, ${student}, ${department})`; };
const seesStudent = (a: Auth, params: any[], student: string) => { params.push(a.userId, canManage(a)); return `fac_sees_student($${params.length - 1}::uuid, x.org_id, $${params.length}::boolean, ${student})`; };

export const RUBRIC = ['Preparation', 'Technique', 'Infection control', 'Patient management'];   // used when a requirement names no criteria of its own
export const INTAKE_STATES = ['received', 'screened', 'assigned', 'in_treatment', 'finished', 'declined'];

// ---------- the older lists (students, cases, exams, requirements) get the wall, and a department head may only write inside the department
async function staffDepartments(q: Q, a: Auth) { return (await q(`select department from fac_staff where user_id = $1 and deleted_at is null and role in ('head','supervisor')`, [a.userId])).map((r) => r.department as string); }
/** A head or supervisor may only save what lies in their own department. A dean or manager is not limited. */
async function guardDepartment(q: Q, a: Auth, department: string | null | undefined) {
  if ((await facRole(q, a)) !== 'staff') return;
  if (!department || !(await staffDepartments(q, a)).includes(department)) throw new ForbiddenException('This belongs to another department');
}
const wrap = (key: string, scope: Resource['scope'], check: (q: Q, a: Auth, b: any, old?: any) => Promise<void>) => {
  const r = RESOURCES[key], before = r.check; r.scope = scope;
  r.check = async (q, a, b, old) => { await check(q, a, b, old); await before?.(q, a, b, old); };
};
wrap('fac-students', (a, p) => ` and ${seesStudent(a, p, 'x.id')}`, async (q, a, b, old) => { await guardDepartment(q, a, b.department ?? old?.department); if (old) await guardDepartment(q, a, old.department); });
wrap('fac-requirements', undefined, async (q, a, b, old) => { await guardDepartment(q, a, b.department ?? old?.department); if (old) await guardDepartment(q, a, old.department); });
wrap('fac-cases', (a, p) => ` and ${sees(a, p, 'x.student_id', 'rq.department')}`, async (q, a, b, old) => {
  const [r] = await q('select department from fac_requirements where id = $1', [b.requirement_id ?? old?.requirement_id]); await guardDepartment(q, a, r?.department);
});
wrap('fac-exams', (a, p) => ` and (x.student_id is null or ${seesStudent(a, p, 'x.student_id')})`, async (q, a, b, old) => {
  const sid = b.student_id ?? old?.student_id; if (sid && (await facRole(q, a)) === 'staff' && !(await q('select fac_sees_student($1, $2, $3, $4) as ok', [a.userId, a.orgId, canManage(a), sid]))[0].ok) throw new ForbiddenException('This student is outside your department');
});
RESOURCES['fac-students'].fields.push({ n: 'user_id', t: 'uuid' }, { n: 'kind', in: ['student', 'intern'] }, { n: 'year_name' });
Object.assign(RESOURCES['fac-students'].spec.columns, { user_id: 'x.user_id', kind: 'x.kind', year_name: 'x.year_name', login: '(select u.email from users u where u.id = x.user_id)' });
RESOURCES['fac-requirements'].fields.push({ n: 'rubric', t: 'texts' });
Object.assign(RESOURCES['fac-requirements'].spec.columns, { rubric: 'x.rubric' });
{ const r = RESOURCES['fac-students'], before = r.check;   // a login can be tied to one student only, and it must be a member of this organisation
  r.check = async (q, a, b, old) => { await before?.(q, a, b, old);
    if (b.user_id) { if (!(await q('select 1 from memberships where user_id = $1 and org_id = $2 and deleted_at is null', [b.user_id, a.orgId])).length) throw new BadRequestException('This login does not belong to this organisation');
      if ((await q('select 1 from fac_students where user_id = $1 and deleted_at is null and id <> coalesce($2::uuid, gen_random_uuid())', [b.user_id, old?.id ?? null])).length) throw new BadRequestException('This login is already tied to another student'); } }; }

// ---------- structure: lists kept by the faculty's IT or dean
Object.assign(RESOURCES, {
  'fac-departments': mk({ table: 'fac_departments', entity: 'department', perm: 'faculty', fields: [{ n: 'name', req: true }, { n: 'name_ar' }, { n: 'note' }] }),
  'fac-clinics': mk({ table: 'fac_clinics', entity: 'teaching_clinic', perm: 'faculty', fields: [{ n: 'name', req: true }, { n: 'name_ar' }, { n: 'department' }, { n: 'chairs', t: 'int' }, { n: 'note' }] }),
  'fac-years': mk({ table: 'fac_years', entity: 'academic_year', perm: 'faculty', fields: [{ n: 'name', req: true }, { n: 'starts_on', t: 'date' }, { n: 'ends_on', t: 'date' }, { n: 'is_current', t: 'bool' }] }),
  'fac-groups': mk({ table: 'fac_groups', entity: 'student_group', perm: 'faculty', fields: [{ n: 'name', req: true }, { n: 'level' }, { n: 'year_name' }, { n: 'note' }] }),
  'fac-staff': mk({ table: 'fac_staff', entity: 'faculty_role', perm: 'faculty', label: 'x.role', search: ['su.name', 'x.department'], join: 'join users su on su.id = x.user_id', filters: { role: 'x.role = $v', department: 'x.department = $v' },
    fields: [{ n: 'user_id', t: 'uuid', req: true }, { n: 'role', req: true, in: ['dean', 'head', 'supervisor', 'screening'] }, { n: 'department' }, { n: 'grp' }, { n: 'note' }], cols: { user: 'su.name', user_ar: 'su.name_ar', email: 'su.email' },
    check: async (q, a, b, old) => {
      const role = b.role ?? old?.role, dep = b.department ?? old?.department;
      if ((role === 'head' || role === 'supervisor') && !dep) throw new BadRequestException('A department head or a supervisor needs a department');
      if (b.user_id && !(await q('select 1 from memberships where user_id = $1 and org_id = $2 and deleted_at is null', [b.user_id, a.orgId])).length) throw new BadRequestException('This login does not belong to this organisation');
      if ((await facRole(q, a)) !== 'all') throw new ForbiddenException('Only the dean or the administrator sets the roles');
    } }),
  // materials issued to a student in a session: a plain record, not tied to the stock module
  'fac-materials': { ...mk({ table: 'fac_materials', entity: 'material_issued', perm: 'faculty', label: 'x.item', search: ['x.item', 'st.name'], date: 'x.session_on', join: 'join fac_students st on st.id = x.student_id left join fac_clinics cl on cl.id = x.clinic_id', filters: { student: 'x.student_id = $v' },
    fields: [{ n: 'student_id', t: 'uuid', req: true }, { n: 'item', req: true }, { n: 'qty', t: 'num' }, { n: 'unit' }, { n: 'session_on', t: 'date' }, { n: 'clinic_id', t: 'uuid' }, { n: 'note' }], cols: { student: 'st.name', clinic: 'cl.name' },
    check: async (q, a, b, old) => { const sid = b.student_id ?? old?.student_id; if (!(await q('select fac_sees_student($1, $2, $3, $4) as ok', [a.userId, a.orgId, canManage(a), sid]))[0].ok) throw new ForbiddenException('This student is outside your department'); } }),
    manage: ['faculty.manage', 'faculty.supervise'], scope: (a: Auth, p: any[]) => ` and ${seesStudent(a, p, 'x.student_id')}` } as Resource,
  // the clinic's side of the link: the faculty as a partner of the clinic
  'fac-partners': { ...mk({ table: 'fac_partners', entity: 'faculty_partner', perm: 'associates', fields: [{ n: 'name', req: true }, { n: 'name_ar' }, { n: 'phone' }, { n: 'note' }],
    cols: { hub_linked: '(x.hub_org_id is not null)', hub_name: 'x.hub_name', referrals: '(select count(*)::int from fac_referrals r where r.partner_id = x.id and r.deleted_at is null)' },
    guard: async (q, _a, id, restore) => { if (!restore && (await q('select 1 from fac_partners where id = $1 and hub_org_id is not null', [id])).length) throw new BadRequestException('End the link with this faculty before deleting it'); } }),
    view: ['associates.view', 'faculty.refer'] } as Resource,
});

// ---------- who am I in this faculty
export async function facMe(q: Q, a: Auth) {
  const [org] = await q('select type from organisations where id = $1', [a.orgId]);
  const staff = await q(`select role, department, grp from fac_staff where user_id = $1 and deleted_at is null order by role`, [a.userId]);
  const [student] = await q('select id, name, name_ar, student_no, level, grp, department, kind from fac_students where user_id = $1 and deleted_at is null', [a.userId]);
  return { org_type: org?.type, role: await facRole(q, a), staff, student: student ?? null, screening: staff.some((s) => s.role === 'screening') };
}

// ---------- progress and reports, cut to what the user may see
export function facProgress(q: Q, a: Auth, student?: string) {
  return q(`select s.id as student_id, s.name as student, s.level, r.id as requirement_id, r.department, r.title, r.quota, count(c.id) filter (where c.status = 'completed')::int as done, count(c.id) filter (where c.status in ('assigned','in_progress'))::int as running
    from fac_students s join fac_requirements r on r.deleted_at is null and (r.level is null or r.level = s.level) left join fac_cases c on c.student_id = s.id and c.requirement_id = r.id and c.deleted_at is null
    where s.deleted_at is null and ($1::uuid is null or s.id = $1) and fac_sees($2, s.org_id, $3, s.id, r.department) group by s.id, r.id order by s.name, r.department, r.title`, [student || null, a.userId, canManage(a)]);
}
export async function facDean(q: Q, a: Auth) {
  const p = [a.userId, canManage(a)];
  return {
    behind: await q(`select s.name as student, s.level, sum(r.quota)::int as required, coalesce(sum(d.done), 0)::int as done, round(100.0 * coalesce(sum(d.done), 0) / nullif(sum(r.quota), 0))::int as percent, s.name_ar as student_ar from fac_students s join fac_requirements r on r.deleted_at is null and (r.level is null or r.level = s.level)
      left join lateral (select least(count(*), r.quota)::int as done from fac_cases c where c.student_id = s.id and c.requirement_id = r.id and c.status = 'completed' and c.deleted_at is null) d on true
      where s.deleted_at is null and fac_sees($1, s.org_id, $2, s.id, r.department) group by s.id order by 5 nulls first, 1 limit 50`, p),
    supervisors: await q(`select u.name as supervisor, count(*)::int as cases, count(*) filter (where c.status in ('assigned','in_progress'))::int as open from fac_cases c join users u on u.id = c.supervisor_id join fac_requirements r on r.id = c.requirement_id
      where c.deleted_at is null and fac_sees($1, c.org_id, $2, c.student_id, r.department) group by 1 order by 2 desc`, p),
    waiting: await q(`select r.department, count(*)::int as waiting from fac_cases c join fac_requirements r on r.id = c.requirement_id where c.status = 'assigned' and c.deleted_at is null and fac_sees($1, c.org_id, $2, c.student_id, r.department) group by 1 order by 2 desc`, p),
  };
}
/** Reports for the dean and the departments: students behind, supervisor load, patients waiting per department, attendance, fees and free treatment. */
export async function facReports(q: Q, a: Auth) {
  const role = await facRole(q, a), deps = role === 'staff' ? await staffDepartments(q, a) : null, p = [a.userId, canManage(a)];
  if (role !== 'all' && role !== 'staff') throw new ForbiddenException('Reports are for the dean and the departments');
  return { ...(await facDean(q, a)), role, departments: deps,
    patients_waiting: await q(`select coalesce(i.department, '') as department, count(*) filter (where i.status = 'received')::int as to_screen, count(*) filter (where i.status = 'screened')::int as to_assign, min(i.created_at) filter (where i.status in ('received','screened')) as oldest
      from fac_intake i where i.deleted_at is null and i.status in ('received','screened') and ($1::text[] is null or i.department = any($1)) group by 1 order by 3 desc, 1`, [deps]),
    attendance: await q(`select s.name as student, s.grp, count(*) filter (where t.status = 'present')::int as present, count(*) filter (where t.status = 'late')::int as late, count(*) filter (where t.status = 'absent')::int as absent, count(*) filter (where t.status = 'excused')::int as excused, s.name_ar as student_ar
      from fac_attendance t join fac_students s on s.id = t.student_id where t.deleted_at is null and fac_sees_student($1, t.org_id, $2, s.id) group by s.id order by 5 desc, 1 limit 50`, p),
    fees: role === 'all' ? (await q(`select count(*) filter (where free_program is not null and free_program <> '')::int as free_patients, count(*) filter (where fee > 0)::int as paying_patients, coalesce(sum(fee), 0)::numeric as fees from fac_intake where deleted_at is null and status <> 'declined'`))[0] : null,
    programs: role === 'all' ? await q(`select free_program as program, count(*)::int as patients from fac_intake where deleted_at is null and free_program is not null and free_program <> '' group by 1 order by 2 desc`) : [] };
}

// ---------- step sign off
type Step = { name: string; signed_by: string | null; signed_at?: string; grade?: number | null; rubric?: Record<string, number>; asked_at?: string | null; asked_note?: string | null; returned_at?: string | null; returned_by?: string | null; returned_note?: string | null };
async function caseForStaff(q: Q, a: Auth, id: string) {
  const [c] = await q(`select c.id, c.steps, c.status, c.student_id, c.intake_id, r.department, r.rubric, fac_sees($2, c.org_id, $3, c.student_id, r.department) as ok
    from fac_cases c join fac_requirements r on r.id = c.requirement_id where c.id = $1 and c.deleted_at is null for update of c`, [id, a.userId, canManage(a)]);
  if (!c || !c.ok) throw new NotFoundException();   // a case of another department looks the same as a case that does not exist
  return c;
}
/** The supervisor signs one step. Steps are signed in order; the last signature completes the case and sets its grade. */
export async function signStep(q: Q, a: Auth, id: string, b: any) {
  if (!a.isDoctor) throw new ForbiddenException('Only a supervisor who is a dentist can sign a step');
  const c = await caseForStaff(q, a, id), i = Number(b.step), steps = c.steps as Step[];
  if (!steps[i]) throw new BadRequestException('Unknown step'); if (steps[i].signed_by) throw new BadRequestException('This step is already signed');
  if (steps.slice(0, i).some((s) => !s.signed_by)) throw new BadRequestException('The earlier steps must be signed first');
  if (['completed', 'failed'].includes(c.status)) throw new BadRequestException('This case is closed');
  let grade = b.grade == null || b.grade === '' ? null : Number(b.grade), rubric: Record<string, number> | undefined;
  if (b.rubric && typeof b.rubric === 'object') {   // each criterion from 0 to 4; the step grade is their share of the best possible
    const names: string[] = c.rubric?.length ? c.rubric : RUBRIC; rubric = {};
    for (const n of names) { const v = Number(b.rubric[n]); if (!(Number.isInteger(v) && v >= 0 && v <= 4)) throw new BadRequestException('Give every rubric line a mark from 0 to 4'); rubric[n] = v; }
    grade = Math.round((100 * Object.values(rubric).reduce((x, y) => x + y, 0)) / (4 * names.length));
  }
  if (grade != null && !(grade >= 0 && grade <= 100)) throw new BadRequestException('The grade is from 0 to 100');
  steps[i] = { ...steps[i], signed_by: a.name, signed_at: new Date().toISOString(), grade, ...(rubric ? { rubric } : {}), ...(b.note ? { sign_note: String(b.note).slice(0, 500) } : {}) } as Step;
  const done = steps.every((s) => s.signed_by), grades = steps.map((s) => s.grade).filter((g) => g != null) as number[];
  await q('update fac_cases set steps = $2, status = $3, grade = $4, supervisor_id = coalesce(supervisor_id, $5), updated_at = now() where id = $1', [id, JSON.stringify(steps), done ? 'completed' : 'in_progress', done && grades.length ? grades.reduce((x, y) => x + y, 0) / grades.length : null, a.userId]);
  await audit(q, a, 'sign', 'student_case', id, `step ${i + 1}: ${steps[i].name}`);
  if (c.intake_id) await intakeState(q, a, c.intake_id, done ? 'finished' : 'in_treatment');
  return { status: done ? 'completed' : 'in_progress', steps };
}
/** The supervisor sends a step back with a note: the student sees the note and asks again when it is put right. */
export async function returnStep(q: Q, a: Auth, id: string, b: any) {
  if (!a.isDoctor) throw new ForbiddenException('Only a supervisor who is a dentist can send a step back');
  const note = String(b.note ?? '').trim(); if (!note) throw new BadRequestException('Write what the student must put right');
  const c = await caseForStaff(q, a, id), i = Number(b.step), steps = c.steps as Step[];
  if (!steps[i]) throw new BadRequestException('Unknown step'); if (steps[i].signed_by) throw new BadRequestException('This step is already signed');
  steps[i] = { ...steps[i], asked_at: null, returned_at: new Date().toISOString(), returned_by: a.name, returned_note: note.slice(0, 500) };
  await q('update fac_cases set steps = $2, updated_at = now() where id = $1', [id, JSON.stringify(steps)]);
  await audit(q, a, 'return', 'student_case', id, `step ${i + 1} sent back: ${steps[i].name}`);
  return { steps };
}
async function myStudent(q: Q, a: Auth) { const [s] = await q('select id, name, name_ar, student_no, level, grp, department, kind from fac_students where user_id = $1 and deleted_at is null', [a.userId]); if (!s) throw new ForbiddenException('This login is not tied to a student'); return s; }
/** The student asks the supervisor to sign a step. The next step cannot be asked before the supervisor has signed this one. */
export async function askStep(q: Q, a: Auth, id: string, b: any) {
  const me = await myStudent(q, a);
  const [c] = await q('select id, steps, status, student_id, intake_id from fac_cases where id = $1 and deleted_at is null for update', [id]);
  if (!c || c.student_id !== me.id) throw new NotFoundException();
  if (!['assigned', 'in_progress'].includes(c.status)) throw new BadRequestException('This case is closed');
  const i = Number(b.step), steps = c.steps as Step[]; if (!steps[i]) throw new BadRequestException('Unknown step'); if (steps[i].signed_by) throw new BadRequestException('This step is already signed');
  if (steps.slice(0, i).some((s) => !s.signed_by)) throw new BadRequestException('The supervisor must sign the step before this one first');
  steps[i] = { ...steps[i], asked_at: new Date().toISOString(), asked_note: b.note ? String(b.note).slice(0, 500) : null };
  await q(`update fac_cases set steps = $2, status = 'in_progress', updated_at = now() where id = $1`, [id, JSON.stringify(steps)]);
  await audit(q, a, 'ask', 'student_case', id, `sign off asked for step ${i + 1}: ${steps[i].name}`);
  if (c.intake_id) await intakeState(q, a, c.intake_id, 'in_treatment');
  return { steps };
}
/** The student's own logbook: requirements with progress, cases with steps and grades, exams and attendance. A patient is shown only while the case is open. */
export async function myLogbook(q: Q, a: Auth) {
  const me = await myStudent(q, a);
  return { student: me,
    requirements: await q(`select r.id as requirement_id, r.department, r.title, r.quota, r.steps, count(c.id) filter (where c.status = 'completed')::int as done, count(c.id) filter (where c.status in ('assigned','in_progress'))::int as running
      from fac_requirements r left join fac_cases c on c.requirement_id = r.id and c.student_id = $1 and c.deleted_at is null where r.deleted_at is null and (r.level is null or r.level = $2) group by r.id order by r.department, r.title`, [me.id, me.level]),
    cases: await q(`select c.id, c.status, c.steps, c.grade, c.session_on, c.note, c.created_at, r.title as requirement, r.department, case when cardinality(r.rubric) > 0 then r.rubric else $2::text[] end as rubric, su.name as supervisor, cl.name as clinic, i.need,
        case when c.status in ('assigned','in_progress') and p.id is not null then jsonb_build_object('name', pe.full_name, 'file_no', p.file_no, 'sex', pe.gender, 'age', date_part('year', age(pe.birth_date))) end as patient
      from fac_cases c join fac_requirements r on r.id = c.requirement_id left join users su on su.id = c.supervisor_id left join fac_clinics cl on cl.id = c.clinic_id left join fac_intake i on i.id = c.intake_id
        left join patients p on p.id = c.patient_id left join persons pe on pe.id = p.person_id where c.student_id = $1 and c.deleted_at is null order by (c.status in ('assigned','in_progress')) desc, c.created_at desc`, [me.id, RUBRIC]),
    exams: await q('select title, kind, exam_on, station, score, result from fac_exams where student_id = $1 and deleted_at is null order by exam_on desc nulls last', [me.id]),
    attendance: (await q(`select count(*) filter (where status = 'present')::int as present, count(*) filter (where status = 'late')::int as late, count(*) filter (where status = 'absent')::int as absent, count(*) filter (where status = 'excused')::int as excused from fac_attendance where student_id = $1 and deleted_at is null`, [me.id]))[0],
    materials: await q('select session_on, item, qty, unit from fac_materials where student_id = $1 and deleted_at is null order by session_on desc limit 30', [me.id]) };
}
/** Steps a student asked for and nobody signed yet, for the supervisor's phone. */
export function signQueue(q: Q, a: Auth) {
  return q(`select c.id as case_id, (s.ord - 1)::int as step, s.step->>'name' as step_name, s.step->>'asked_at' as asked_at, s.step->>'asked_note' as asked_note, jsonb_array_length(c.steps) as steps, st.name as student, st.name_ar as student_ar, st.grp, r.title as requirement, r.department,
      case when cardinality(r.rubric) > 0 then r.rubric else $3::text[] end as rubric, pe.full_name as patient, p.file_no
    from fac_cases c join fac_students st on st.id = c.student_id join fac_requirements r on r.id = c.requirement_id left join patients p on p.id = c.patient_id left join persons pe on pe.id = p.person_id, jsonb_array_elements(c.steps) with ordinality s(step, ord)
    where c.deleted_at is null and c.status in ('assigned','in_progress') and s.step->>'asked_at' is not null and s.step->>'signed_by' is null and fac_sees($1, c.org_id, $2, c.student_id, r.department) order by s.step->>'asked_at'`, [a.userId, canManage(a), RUBRIC]);
}

// ---------- attendance per session
export async function attendanceDay(q: Q, a: Auth, day: string) {
  return q(`select s.id as student_id, s.name, s.name_ar, s.grp, s.level, t.status, t.note, t.clinic_id from fac_students s left join fac_attendance t on t.student_id = s.id and t.session_on = $1::date and t.deleted_at is null
    where s.deleted_at is null and fac_sees_student($2, s.org_id, $3, s.id) order by s.grp nulls last, s.name`, [day, a.userId, canManage(a)]);
}
export async function markAttendance(q: Q, a: Auth, b: any) {
  const day = String(b.session_on ?? ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new BadRequestException('Choose the day of the session');
  const marks = Array.isArray(b.marks) ? b.marks : []; if (!marks.length) throw new BadRequestException('Nothing to save'); let n = 0;
  for (const m of marks) {
    if (!['present', 'late', 'absent', 'excused'].includes(m.status)) throw new BadRequestException('Unknown attendance mark');
    if (!(await q('select fac_sees_student($1, $2, $3, $4) as ok', [a.userId, a.orgId, canManage(a), m.student_id]))[0]?.ok) throw new ForbiddenException('This student is outside your department');
    await q(`insert into fac_attendance(org_id, session_on, clinic_id, student_id, status, note, marked_by) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (org_id, session_on, student_id) do update set status = excluded.status, note = excluded.note, clinic_id = excluded.clinic_id, marked_by = excluded.marked_by, updated_at = now(), deleted_at = null`, [a.orgId, day, b.clinic_id || null, m.student_id, m.status, m.note ? String(m.note).slice(0, 300) : null, a.userId]); n++;
  }
  await audit(q, a, 'update', 'faculty_attendance', undefined, `${day}: ${n} students marked`); return { saved: n };
}

// ---------- intake at the screening clinic and distribution
const INTAKE_SQL = `select i.id, i.number, i.status, i.status_at, i.department, i.requirement_id, r.title as requirement, i.need, i.note, i.free_program, i.fee, i.patient_id, coalesce(pe.full_name, i.p_name) as patient, coalesce(pe.gender, i.p_sex) as sex,
    coalesce(date_part('year', pe.birth_date)::int, i.p_birth_year) as birth_year, coalesce(pe.phone, i.p_phone) as phone, p.file_no, i.source_clinic, i.source_dentist, i.reason, (i.source_org_id is not null) as referred, i.case_id, i.research_consent, st.name as student, c.summary, c.summary_by, c.status as case_status, i.created_at
  from fac_intake i left join fac_requirements r on r.id = i.requirement_id left join patients p on p.id = i.patient_id left join persons pe on pe.id = p.person_id left join fac_cases c on c.id = i.case_id left join fac_students st on st.id = c.student_id`;
export function intakeList(q: Q, _a: Auth, status?: string) {
  return q(`${INTAKE_SQL} where i.deleted_at is null and ($1::text is null or i.status = $1) order by (i.status in ('received','screened')) desc, i.created_at desc limit 200`, [status && INTAKE_STATES.includes(status) ? status : null]);
}
async function nextIntakeNumber(q: Q, orgId: string) { await q('select pg_advisory_xact_lock(hashtext($1))', [`fac_intake:${orgId}`]); return (await q('select coalesce(max(number), 0) + 1 as n from fac_intake'))[0].n as number; }
async function requirementOf(q: Q, id: string | null | undefined) { if (!id) return null; const [r] = await q('select id, department, title, level, quota, steps from fac_requirements where id = $1 and deleted_at is null', [id]); if (!r) throw new BadRequestException('Unknown requirement'); return r; }
const cleanPerson = (b: any) => {
  const name = String(b.p_name ?? '').trim(), sex = b.p_sex === 'male' || b.p_sex === 'female' ? b.p_sex : null, year = b.p_birth_year ? Number(b.p_birth_year) : null, phone = b.p_phone ? String(b.p_phone).trim() : null;
  if (!name) throw new BadRequestException('Write the name of the patient'); if (year != null && !(year > 1900 && year <= new Date().getFullYear())) throw new BadRequestException('The year of birth is not right');
  if (phone && !/^\+\d{8,15}$/.test(phone)) throw new BadRequestException('Phone needs the country code, for example +201001234567');
  return { name, sex, year, phone };
};
/** The screening clinic registers a patient and the treatment needed. With a requirement chosen the patient is ready for distribution at once. */
export async function intakeCreate(q: Q, a: Auth, b: any) {
  const r = await requirementOf(q, b.requirement_id); let pid: string | null = b.patient_id || null, person = { name: null as string | null, sex: null as string | null, year: null as number | null, phone: null as string | null };
  if (pid) { if (!(await q('select 1 from patients where id = $1 and deleted_at is null', [pid])).length) throw new BadRequestException('Unknown patient'); } else person = cleanPerson(b);
  const fee = Number(b.fee || 0); if (!(fee >= 0)) throw new BadRequestException('The fee cannot be negative');
  const [i] = await q(`insert into fac_intake(org_id, number, patient_id, p_name, p_sex, p_birth_year, p_phone, department, requirement_id, need, note, status, free_program, fee, screened_by, screened_at, created_by, research_consent)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::text,$13,$14,$15, case when $12::text = 'screened' then now() end, $15, $16) returning id, number, status`,
    [a.orgId, await nextIntakeNumber(q, a.orgId), pid, person.name, person.sex, person.year, person.phone, r?.department ?? b.department ?? null, r?.id ?? null, b.need ?? r?.title ?? null, b.note ?? null, r ? 'screened' : 'received', b.free_program || null, fee, a.userId, b.research_consent === true]);
  if (!pid && r) await openFile(q, a, i.id);
  await audit(q, a, 'create', 'faculty_intake', i.id, `intake ${i.number}`); return i;
}
/** Opens a patient file in the faculty for a person who only exists on the intake row (a referral, or a walk in registered by name). */
async function openFile(q: Q, a: Auth, intakeId: string) {
  const [i] = await q('select id, patient_id, p_name, p_sex, p_birth_year, p_phone, source_clinic from fac_intake where id = $1 for update', [intakeId]); if (i.patient_id) return i.patient_id as string;
  const [br] = await q('select id from branches where deleted_at is null and ($1::uuid[] = \'{}\' or id = any($1)) order by name limit 1', [a.branchIds ?? []]); if (!br) throw new BadRequestException('This organisation has no branch to open the file in');
  const [pe] = await q('insert into persons(full_name, gender, phone) values ($1,$2,$3) returning id', [i.p_name, i.p_sex, i.p_phone]);
  await q('select pg_advisory_xact_lock(hashtext($1))', [a.orgId]);
  const [{ next }] = await q('select coalesce(max(file_no), 0) + 1 as next from patients');
  const [p] = await q(`insert into patients(org_id, branch_id, person_id, file_no, referral, notes, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id, file_no`,
    [a.orgId, br.id, pe.id, next, i.source_clinic ? 'Referred by a clinic' : 'Screening clinic', i.p_birth_year ? `Year of birth: ${i.p_birth_year}` : null, a.userId]);
  await q('update fac_intake set patient_id = $2, updated_at = now() where id = $1', [intakeId, p.id]);
  await audit(q, a, 'create', 'patient', p.id, `file ${p.file_no} opened at the screening clinic`); return p.id as string;
}
/** Screening: the diagnosis is made, the needed treatment is chosen, and the patient gets a file. The patient is now waiting for a student. */
export async function intakeScreen(q: Q, a: Auth, id: string, b: any) {
  const [i] = await q('select id, number, status from fac_intake where id = $1 and deleted_at is null for update', [id]); if (!i) throw new NotFoundException();
  if (!['received', 'screened'].includes(i.status)) throw new BadRequestException('This patient was already given to a student');
  const r = await requirementOf(q, b.requirement_id); if (!r) throw new BadRequestException('Choose the treatment the patient needs');
  const fee = Number(b.fee || 0); if (!(fee >= 0)) throw new BadRequestException('The fee cannot be negative');
  await q(`update fac_intake set department = $2, requirement_id = $3, need = $4, note = coalesce($5, note), free_program = $6, fee = $7, screened_by = $8, screened_at = now(), research_consent = $9, updated_at = now() where id = $1`, [id, r.department, r.id, b.need ?? r.title, b.note ?? null, b.free_program || null, fee, a.userId, b.research_consent === true]);
  await openFile(q, a, id); await audit(q, a, 'update', 'faculty_intake', id, `intake ${i.number} screened: ${r.department}, ${r.title}`);
  await intakeState(q, a, id, 'screened'); return { ok: true };
}
export async function intakeDecline(q: Q, a: Auth, id: string, b: any) {
  const reason = String(b.reason ?? '').trim(); if (!reason) throw new BadRequestException('Write the reason');
  const [i] = await q('select id, number, status from fac_intake where id = $1 and deleted_at is null for update', [id]); if (!i) throw new NotFoundException();
  if (!['received', 'screened'].includes(i.status)) throw new BadRequestException('This patient was already given to a student');
  await q('update fac_intake set note = $2, updated_at = now() where id = $1', [id, `Not accepted: ${reason}`.slice(0, 500)]);
  await audit(q, a, 'update', 'faculty_intake', id, `intake ${i.number} not accepted`); await intakeState(q, a, id, 'declined'); return { ok: true };
}
/** Students who still need this kind of case, at the right level, fewest done first. */
export async function intakePropose(q: Q, _a: Auth, id: string) {
  const [i] = await q('select requirement_id from fac_intake where id = $1 and deleted_at is null', [id]); if (!i) throw new NotFoundException(); if (!i.requirement_id) throw new BadRequestException('Screen the patient first: choose the treatment needed');
  return q(`select st.id as student_id, st.name, st.name_ar, st.level, st.grp, r.quota, count(c.id) filter (where c.status = 'completed')::int as done, count(c.id) filter (where c.status in ('assigned','in_progress'))::int as running,
      (r.quota - count(c.id) filter (where c.status in ('completed','assigned','in_progress')))::int as still_needs
    from fac_students st join fac_requirements r on r.id = $1 left join fac_cases c on c.student_id = st.id and c.requirement_id = r.id and c.deleted_at is null
    where st.deleted_at is null and (r.level is null or r.level = st.level) group by st.id, r.quota
    having count(c.id) filter (where c.status in ('completed','assigned','in_progress')) < r.quota order by count(c.id) filter (where c.status in ('completed','assigned','in_progress')), count(c.id) filter (where c.status = 'completed'), st.name limit 40`, [i.requirement_id]);
}
export async function intakeAssign(q: Q, a: Auth, id: string, b: any) {
  const [i] = await q('select id, number, status, requirement_id, patient_id, need from fac_intake where id = $1 and deleted_at is null for update', [id]); if (!i) throw new NotFoundException();
  if (i.status !== 'screened') throw new BadRequestException(i.status === 'received' ? 'Screen the patient first: choose the treatment needed' : 'This patient was already given to a student');
  const [st] = await q('select st.id, st.name from fac_students st join fac_requirements r on r.id = $2 where st.id = $1 and st.deleted_at is null and (r.level is null or r.level = st.level)', [b.student_id, i.requirement_id]);
  if (!st) throw new BadRequestException('Choose a student of the right year for this requirement');
  const [c] = await q(`insert into fac_cases(org_id, student_id, requirement_id, patient_id, supervisor_id, session_on, clinic_id, intake_id, note, steps, created_by)
    select $1, $2, r.id, $3, $4, $5, $6, $7, $8, coalesce((select jsonb_agg(jsonb_build_object('name', s, 'signed_by', null)) from unnest(r.steps) s), '[]'), $9 from fac_requirements r where r.id = $10 returning id`,
    [a.orgId, st.id, i.patient_id, b.supervisor_id || null, b.session_on || null, b.clinic_id || null, id, i.need, a.userId, i.requirement_id]);
  await q('update fac_intake set case_id = $2, updated_at = now() where id = $1', [id, c.id]);
  await audit(q, a, 'update', 'faculty_intake', id, `intake ${i.number} given to ${st.name}`); await intakeState(q, a, id, 'assigned'); return { case_id: c.id };
}
/** The supervisor signs a short treatment summary when the case is finished. For a referred patient it is the only clinical text that goes back to the clinic. */
export async function intakeSummary(q: Q, a: Auth, id: string, b: any) {
  if (!a.isDoctor) throw new ForbiddenException('Only a supervisor who is a dentist signs the summary');
  const text = String(b.text ?? '').trim(); if (text.length < 10) throw new BadRequestException('Write a short summary of the treatment');
  const [i] = await q('select id, number, status, case_id, source_org_id, source_referral_id from fac_intake where id = $1 and deleted_at is null for update', [id]); if (!i || !i.case_id) throw new NotFoundException();
  await caseForStaff(q, a, i.case_id);
  if (i.status !== 'finished') throw new BadRequestException('The summary is written when every step of the case is signed');
  await q('update fac_cases set summary = $2, summary_by = $3, summary_at = now(), updated_at = now() where id = $1', [i.case_id, text.slice(0, 2000), a.name]);
  await audit(q, a, 'sign', 'faculty_intake', id, `summary of intake ${i.number} signed`);
  if (i.source_org_id) await asOrg(q, a.orgId, i.source_org_id, async () => {
    const done = await q(`update fac_referrals r set summary = $2, summary_by = $3, summary_at = now(), updated_at = now() where r.id = $1 and r.deleted_at is null and ${STILL_LINKED.replace('$LAST', '$4')} returning r.id, r.number`, [i.source_referral_id, text.slice(0, 2000), a.name, a.orgId]);
    if (done.length) await log(q, i.source_org_id, null, 'update', 'faculty_referral', done[0].id, `Referral ${done[0].number}: the faculty sent the treatment summary, signed by ${a.name}`);
  });
  return { ok: true };
}
// ---------- the link with clinics
/** Something goes back to the clinic only while the card this referral was sent from is still linked to this faculty. ($ last parameter: the faculty's organisation.) */
const STILL_LINKED = `exists (select 1 from fac_partners pt where pt.id = r.partner_id and pt.deleted_at is null and pt.hub_org_id = $LAST)`;
/** Every change of state of an intake row; for a referred patient the clinic's referral shows the same state. */
async function intakeState(q: Q, a: Auth, id: string, state: string) {
  const [i] = await q('select id, number, status, source_org_id, source_referral_id from fac_intake where id = $1 for update', [id]); if (!i || i.status === state) return;
  if (INTAKE_STATES.indexOf(state) < INTAKE_STATES.indexOf(i.status) && state !== 'declined') return;   // a state never goes backwards
  await q('update fac_intake set status = $2, status_at = now(), updated_at = now() where id = $1', [id, state]);
  if (!i.source_org_id) return;
  const [me] = await q('select name from organisations where id = $1', [a.orgId]);
  const crossed = await asOrg(q, a.orgId, i.source_org_id, async () => {
    const done = await q(`update fac_referrals r set state = $2, state_at = now(), updated_at = now() where r.id = $1 and r.deleted_at is null and ${STILL_LINKED.replace('$LAST', '$3')} returning r.id, r.number`, [i.source_referral_id, state, a.orgId]);
    if (done.length) await log(q, i.source_org_id, null, 'update', 'faculty_referral', done[0].id, `Referral ${done[0].number}: ${me?.name ?? 'the faculty'} set the state to ${state.replace('_', ' ')}`);
    return done.length > 0;
  });
  if (crossed) await log(q, a.orgId, a.userId, 'update', 'faculty_intake', id, `intake ${i.number}: state ${state.replace('_', ' ')} shown to the referring clinic`);
}

export async function activeLink(q: Q, facultyOrg: string, clinicOrg: string) { return (await q('select id from fac_links where faculty_org_id = $1 and clinic_org_id = $2 and unlinked_at is null limit 1', [facultyOrg, clinicOrg]))[0]; }
export async function facultyLinkInfo(q: Q, a: Auth) {
  let [c] = await q('select code from fac_link_codes where org_id = $1', [a.orgId]);
  if (!c && canManage(a)) { [c] = await q('insert into fac_link_codes(org_id, code, created_by) values ($1,$2,$3) returning code', [a.orgId, newCode(), a.userId]); await audit(q, a, 'create', 'faculty_link_code', a.orgId, 'link code created'); }
  return { code: canManage(a) ? c?.code ?? null : null,
    clinics: await q(`select l.id, l.clinic_name, l.created_at, l.unlinked_at, l.unlinked_by, (select count(*)::int from fac_intake i where i.source_org_id = l.clinic_org_id and i.deleted_at is null) as referrals from fac_links l where l.faculty_org_id = $1 order by l.unlinked_at nulls first, l.created_at desc`, [a.orgId]) };
}
export async function facultyNewCode(q: Q, a: Auth) {
  const code = newCode(); await q('insert into fac_link_codes(org_id, code, created_by) values ($1,$2,$3) on conflict (org_id) do update set code = excluded.code, created_by = excluded.created_by, created_at = now()', [a.orgId, code, a.userId]);
  await audit(q, a, 'update', 'faculty_link_code', a.orgId, 'link code replaced'); return { code };
}
export async function facultyUnlink(q: Q, a: Auth, linkId: string) {
  const [l] = await q('update fac_links set unlinked_at = now(), unlinked_by = $3 where id = $1 and faculty_org_id = $2 and unlinked_at is null returning clinic_org_id, partner_id, clinic_name, faculty_name', [linkId, a.orgId, 'the faculty']); if (!l) throw new NotFoundException();
  await asOrg(q, a.orgId, l.clinic_org_id, async () => { await q('update fac_partners set hub_org_id = null, hub_name = null, updated_at = now() where id = $1', [l.partner_id]); await log(q, l.clinic_org_id, null, 'update', 'faculty_partner', l.partner_id, `The faculty ${l.faculty_name} ended the hub link`); });
  await audit(q, a, 'delete', 'faculty_link', linkId, `link with ${l.clinic_name} ended`); return { ok: true };
}
/** Clinic side: the clinic types the code the faculty gave it. Without the right code no link is made. */
export async function clinicLink(q: Q, a: Auth, partnerId: string, b: any) {
  const code = String(b.code ?? '').trim().toUpperCase().replace(/\s+/g, ''); if (code.length < 6) throw new BadRequestException('Type the link code the faculty gave you');
  const [pt] = await q('select id, name, hub_org_id from fac_partners where id = $1 and deleted_at is null', [partnerId]); if (!pt) throw new NotFoundException();
  if (pt.hub_org_id) throw new BadRequestException('This faculty is already linked. End the link first to change it.');
  const fc = await findLinkCode(q, a.orgId, 'faculty', code);   // one exact code through the database function (core/linkcode.ts)
  if (!fc) throw new BadRequestException('This link code is not known. Check it with the faculty.'); if (fc.org_id === a.orgId) throw new BadRequestException('This is the link code of your own organisation');
  const [me] = await q('select name from organisations where id = $1', [a.orgId]);
  await q('update fac_partners set hub_org_id = $2, hub_name = $3, updated_at = now() where id = $1', [partnerId, fc.org_id, fc.name]);
  const [l] = await q('insert into fac_links(faculty_org_id, clinic_org_id, partner_id, clinic_name, faculty_name) values ($1,$2,$3,$4,$5) returning id', [fc.org_id, a.orgId, partnerId, me.name, fc.name]);
  await asOrg(q, a.orgId, fc.org_id, () => log(q, fc.org_id, null, 'create', 'faculty_link', l.id, `The clinic ${me.name} linked to this faculty with the link code`));
  await audit(q, a, 'update', 'faculty_partner', partnerId, `${pt.name} linked on the hub to ${fc.name}`); return { faculty: fc.name };
}
export async function clinicUnlink(q: Q, a: Auth, partnerId: string) {
  const [pt] = await q('select id, name, hub_org_id from fac_partners where id = $1 and deleted_at is null', [partnerId]); if (!pt) throw new NotFoundException(); if (!pt.hub_org_id) throw new BadRequestException('This faculty is not linked');
  const [me] = await q('select name from organisations where id = $1', [a.orgId]);
  await q('update fac_partners set hub_org_id = null, hub_name = null, updated_at = now() where id = $1', [partnerId]);
  const ended = await q('update fac_links set unlinked_at = now(), unlinked_by = $4 where faculty_org_id = $1 and clinic_org_id = $2 and partner_id = $3 and unlinked_at is null returning id', [pt.hub_org_id, a.orgId, partnerId, 'the clinic']);
  await asOrg(q, a.orgId, pt.hub_org_id, () => log(q, pt.hub_org_id, null, 'delete', 'faculty_link', ended[0]?.id ?? partnerId, `The clinic ${me.name} ended the hub link`));
  await audit(q, a, 'update', 'faculty_partner', partnerId, `${pt.name}: hub link ended`); return { ok: true };
}
/** Exactly what would cross to the faculty for this patient. The screen shows this list and the dentist confirms it before anything is sent. */
export async function referralFacts(q: Q, a: Auth, patientId: string, partnerId: string) {
  const [p] = await q(`select p.id, p.branch_id, p.file_no, pe.full_name, pe.gender, date_part('year', pe.birth_date)::int as birth_year, pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null`, [patientId]);
  if (!p) throw new NotFoundException(); if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
  const [pt] = await q('select id, name, hub_org_id, hub_name from fac_partners where id = $1 and deleted_at is null', [partnerId]); if (!pt) throw new NotFoundException();
  if (!pt.hub_org_id) throw new BadRequestException("This faculty is not linked on the hub. Ask the faculty for its link code and type it on the faculty's card.");
  if (!(await activeLink(q, pt.hub_org_id, a.orgId))) throw new BadRequestException('The link with this faculty was ended. Link it again before referring patients to it.');
  return { patient: p, partner: pt, crosses: { name: p.full_name, sex: p.gender ?? null, birth_year: p.birth_year ?? null, mobile: p.phone ?? null, dentist: a.name },
    stays: ['File number and full date of birth', 'Address, email and national ID', 'Medical history, tooth chart, visit notes and prescriptions', 'Pictures and radiographs', 'Invoices, payments and insurance'] };
}
/** The dentist refers a patient to the linked faculty's screening clinic. One transaction, one audit line in each organisation. */
export async function referToFaculty(q: Q, a: Auth, b: any) {
  if (!a.isDoctor) throw new ForbiddenException('Only a dentist refers a patient to a faculty');
  const reason = String(b.reason ?? '').trim(); if (reason.length < 3) throw new BadRequestException('Write the reason of the referral');
  if (b.confirm !== true) throw new BadRequestException('Read the list of what will be sent and confirm it');
  const f = await referralFacts(q, a, b.patient_id, b.partner_id), sent = { ...f.crosses, reason: reason.slice(0, 1000) };
  const [me] = await q('select name from organisations where id = $1', [a.orgId]);
  await q('select pg_advisory_xact_lock(hashtext($1))', [`fac_referrals:${a.orgId}`]);
  const [r] = await q(`insert into fac_referrals(org_id, number, patient_id, partner_id, faculty_org_id, reason, dentist, sent, created_by) values ($1, (select coalesce(max(number), 0) + 1 from fac_referrals), $2, $3, $4, $5, $6, $7, $8) returning id, number`,
    [a.orgId, f.patient.id, f.partner.id, f.partner.hub_org_id, sent.reason, a.name, JSON.stringify(sent), a.userId]);
  const intake = await asOrg(q, a.orgId, f.partner.hub_org_id, async () => {
    const [i] = await q(`insert into fac_intake(org_id, number, p_name, p_sex, p_birth_year, p_phone, reason, status, source_org_id, source_referral_id, source_clinic, source_dentist) values ($1,$2,$3,$4,$5,$6,$7,'received',$8,$9,$10,$11) returning id, number`,
      [f.partner.hub_org_id, await nextIntakeNumber(q, f.partner.hub_org_id), sent.name, sent.sex, sent.birth_year, sent.mobile, sent.reason, a.orgId, r.id, me.name, sent.dentist]);
    await log(q, f.partner.hub_org_id, null, 'create', 'faculty_intake', i.id, `Referral received from ${me.name}, their referral ${r.number}, intake ${i.number}`); return i;
  });
  await q('update fac_referrals set intake_id = $2 where id = $1', [r.id, intake.id]);
  await audit(q, a, 'create', 'faculty_referral', r.id, `Referral ${r.number} sent to ${f.partner.hub_name}: name, sex, year of birth, mobile number, reason and dentist`);
  return { id: r.id, number: r.number, sent };
}
export function referralList(q: Q, a: Auth, patient?: string) {
  const params: any[] = [patient || null]; let branch = '';
  if (a.branchIds?.length) { params.push(a.branchIds); branch = ` and p.branch_id = any($${params.length})`; }
  return q(`select r.id, r.number, r.patient_id, pe.full_name as patient, p.file_no, pt.name as faculty, pt.name_ar as faculty_ar, r.reason, r.dentist, r.sent, r.state, r.state_at, r.summary, r.summary_by, r.summary_at, r.created_at
    from fac_referrals r join patients p on p.id = r.patient_id join persons pe on pe.id = p.person_id join fac_partners pt on pt.id = r.partner_id where r.deleted_at is null and ($1::uuid is null or r.patient_id = $1)${branch} order by r.created_at desc limit 200`, params);
}

// ---------- research export: no name, no phone, no file number, no date finer than the year of birth and the month of the session
const pseudonym = (kind: string, id: string) => crypto.createHmac('sha256', secretKey('faculty-research')).update(`${kind}:${id}`).digest('hex').slice(0, 12);
export const RESEARCH_COLUMNS = ['case', 'student', 'patient', 'sex', 'year_of_birth', 'department', 'requirement', 'status', 'steps', 'steps_signed', 'grade', 'session_month', 'free_program', 'pictures'];
export async function researchExport(q: Q, a: Auth, b: { approval?: string; department?: string; from?: string; to?: string }) {
  if ((await facRole(q, a)) !== 'all') throw new ForbiddenException('Only the dean approves a research export');
  const approval = String(b.approval ?? '').trim(); if (approval.length < 3) throw new BadRequestException('Write the reference of the approved research');
  const rows = await q(`select c.id, c.student_id, c.patient_id, pe.gender, date_part('year', pe.birth_date)::int as birth_year, i.p_birth_year, r.department, r.title, c.status, jsonb_array_length(c.steps) as steps,
      (select count(*)::int from jsonb_array_elements(c.steps) s where s->>'signed_by' is not null) as steps_signed, c.grade, to_char(coalesce(c.session_on, c.created_at::date), 'YYYY-MM') as session_month, i.free_program,
      case when i.research_consent then (select count(*)::int from study_files f join studies s on s.id = f.study_id where s.patient_id = p.id and f.deleted_at is null and s.deleted_at is null) end as pictures
    from fac_cases c join fac_requirements r on r.id = c.requirement_id left join patients p on p.id = c.patient_id left join persons pe on pe.id = p.person_id left join fac_intake i on i.id = c.intake_id
    where c.deleted_at is null and ($1::text is null or r.department = $1) and ($2::date is null or coalesce(c.session_on, c.created_at::date) >= $2) and ($3::date is null or coalesce(c.session_on, c.created_at::date) <= $3) order by c.created_at`,
    [b.department || null, b.from || null, b.to || null]);
  await audit(q, a, 'export', 'faculty_research', undefined, `${rows.length} anonymised cases, approval: ${approval.slice(0, 120)}`);
  return rows.map((x) => ({ case: pseudonym('case', x.id), student: pseudonym('student', x.student_id), patient: x.patient_id ? pseudonym('patient', x.patient_id) : '', sex: x.gender ?? '', year_of_birth: x.birth_year ?? x.p_birth_year ?? '', department: x.department, requirement: x.title,
    status: x.status, steps: x.steps, steps_signed: x.steps_signed, grade: x.grade == null ? '' : Math.round(Number(x.grade)), session_month: x.session_month, free_program: x.free_program ?? '', pictures: x.pictures == null ? 'no consent' : x.pictures }));
}
