/**
 * Tests for the dental faculty as its own organisation: the wall by role inside it (student, supervisor, department head, dean),
 * step sign off with real logins, the screening clinic and distribution, attendance, materials, reports, the research export,
 * and the link with a clinic for referring a patient (what crosses, the live state, the summary back, the end of the link).
 * The sample faculty (seed4_fac.ts) gives the staff logins. The test makes its own students, requirements, cases, partner card, link and referrals,
 * and never depends on counts, because other test files use the two clinic organisations at the same time.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { hashPassword } from '../core/auth';
import { RESEARCH_COLUMNS, RUBRIC } from '../modules/faculty';

const F = (u: string) => `${u}@nilefaculty.test`;
const IT = F('it'), DEAN = F('dean'), HEAD_ENDO = F('head.endo'), SUP_A = F('sup.endo.a'), SUP_B = F('sup.endo.b'), SUP_RESTO = F('sup.resto'), SCREENING = F('screening'), SEEDED_STUDENT = F('student1');
const CLINIC_IT = 'it@smilepoint.test', DOCTOR = 'dr.hany@smilepoint.test', RECEPTION = 'reception@smilepoint.test', OTHER = 'it@deltadental.test';
const stamp = Date.now(), LEVEL = `Year ${stamp}`;
let app: any, base = '', facOrg = '', clinicOrg = '', otherOrg = '';
const jar: Record<string, string> = {};
async function login(who: string) { if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); assert.equal(r.status, 201, `login of ${who}`); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; } return jar[who]; }
async function api(who: string, method: string, path: string, body?: any) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: await login(who) }, body: body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const asFac = <T = any>(fn: (q: any) => Promise<T>): Promise<T> => tx({ orgId: facOrg } as any, fn), asClinic = <T = any>(fn: (q: any) => Promise<T>): Promise<T> => tx({ orgId: clinicOrg } as any, fn), asOther = <T = any>(fn: (q: any) => Promise<T>): Promise<T> => tx({ orgId: otherOrg } as any, fn);
const rows = (r: any) => (r.data.rows ?? r.data) as any[];

/** A student of the test's own, with a login in the faculty's Student group. */
let n = 0;
async function student(name: string, grp: string, level = LEVEL) {
  const email = `t${stamp}.${++n}@nilefaculty.test`, full = `${name} ${stamp}`;
  const st = await api(IT, 'POST', '/api/r/fac-students', { name: full, student_no: `T${stamp}${n}`, level, grp }); assert.equal(st.status, 201, st.txt);
  const uid = await asFac(async (q) => { const [g] = await q(`select id from permission_groups where name = 'Student' and deleted_at is null`);
    const [u] = await q('insert into users(email, name, password_hash) values ($1,$2,$3) returning id', [email, full, hashPassword('Demo@2026')]); await q('insert into memberships(org_id, user_id, group_ids, is_doctor, job_title) values ($1,$2,$3,false,$4)', [facOrg, u.id, [g.id], 'Student']); return u.id as string; });
  assert.equal((await api(IT, 'PATCH', `/api/r/fac-students/${st.data.id}`, { user_id: uid })).status, 200);
  return { id: st.data.id as string, email, name: full, uid };
}
async function requirement(department: string, title: string, quota: number, steps: string[], level = LEVEL) { const r = await api(IT, 'POST', '/api/r/fac-requirements', { department, title: `${title} ${stamp}`, quota, level, steps }); assert.equal(r.status, 201, r.txt); return { id: r.data.id as string, title: `${title} ${stamp}` }; }
async function facPatient(i = 0) { return asFac(async (q) => (await q('select p.id, pe.full_name, pe.phone, p.file_no from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null order by p.file_no offset $1 limit 1', [i]))[0]); }
const caseSteps = async (id: string) => (await asFac((q) => q('select steps, status, grade from fac_cases where id = $1', [id])))[0];
const MARKS3 = Object.fromEntries(RUBRIC.map((k) => [k, 3]));

let SA: any, SB: any, endo: any, resto: any, caseEndoA = '', caseEndoB = '', caseRestoA = '';
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const orgs = (await pool.query(`select id, name, type from organisations`)).rows;
  facOrg = orgs.find((o: any) => o.type === 'faculty').id; clinicOrg = orgs.find((o: any) => o.name.startsWith('Smile')).id; otherOrg = orgs.find((o: any) => o.name === 'Delta Dental Clinic').id;
  SA = await student('Student A', 'A'); SB = await student('Student B', 'B');
  endo = await requirement('Endodontics', 'Test root canal', 2, ['Access opening', 'Working length', 'Obturation']); resto = await requirement('Restorative', 'Test filling', 2, ['Cavity preparation', 'Restoration']);
  const pt = await facPatient(0);
  const mk = async (st: any, rq: any) => { const c = await api(IT, 'POST', '/api/r/fac-cases', { student_id: st.id, requirement_id: rq.id, patient_id: pt.id }); assert.equal(c.status, 201, c.txt); return c.data.id as string; };
  caseEndoA = await mk(SA, endo); caseEndoB = await mk(SB, endo); caseRestoA = await mk(SA, resto);
});
after(async () => { await app.close(); await pool.end(); });

test('the faculty is its own organisation with its own logins, and each role sees only its part', async () => {
  const me = await api(SEEDED_STUDENT, 'GET', '/api/me'); assert.equal(me.status, 200); assert.equal(me.data.org.type, 'faculty'); assert.equal(me.data.org.name, 'Nile Dental Faculty');
  // a student: the own logbook and nothing else
  assert.equal((await api(SA.email, 'GET', '/api/faculty/me')).data.role, 'student');
  for (const path of ['/api/r/fac-students', '/api/r/fac-cases', '/api/r/fac-exams', '/api/faculty/progress', '/api/faculty/dean', '/api/faculty/reports', '/api/faculty/queue', '/api/faculty/intake', '/api/patients', '/api/faculty/people', '/api/faculty/attendance'])
    assert.equal((await api(SA.email, 'GET', path)).status, 403, `a student is refused ${path}`);
  const log = (await api(SA.email, 'GET', '/api/faculty/my/logbook')).data; assert.equal(log.student.id, SA.id); assert.deepEqual(log.cases.map((c: any) => c.id).sort(), [caseEndoA, caseRestoA].sort(), 'a student sees the own cases only');
  assert.ok(log.requirements.some((r: any) => r.requirement_id === endo.id && r.quota === 2 && r.running === 1));
  assert.equal((await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoB}/ask`, { step: 0 })).status, 404, 'a student cannot touch the case of another student');
  assert.equal((await api(SA.email, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 0 })).status, 403, 'a student cannot sign');
  // supervisors: their department, and their group when one is set
  const mine = async (who: string) => rows(await api(who, 'GET', `/api/r/fac-cases?pageSize=100&q=${stamp}`)).map((c: any) => c.id).filter((id: string) => [caseEndoA, caseEndoB, caseRestoA].includes(id)).sort();
  assert.deepEqual(await mine(SUP_A), [caseEndoA], 'supervisor of Endodontics, group A');
  assert.deepEqual(await mine(SUP_B), [caseEndoB], 'supervisor of Endodontics, group B');
  assert.deepEqual(await mine(SUP_RESTO), [caseRestoA], 'supervisor of Restorative');
  assert.deepEqual(await mine(HEAD_ENDO), [caseEndoA, caseEndoB].sort(), 'the head sees the whole department and no other');
  assert.deepEqual(await mine(DEAN), [caseEndoA, caseEndoB, caseRestoA].sort(), 'the dean sees everything');
  assert.deepEqual(await mine(IT), [caseEndoA, caseEndoB, caseRestoA].sort());
  const names = async (who: string) => rows(await api(who, 'GET', `/api/r/fac-students?pageSize=100&q=${stamp}`)).map((s: any) => s.id);
  assert.ok((await names(SUP_A)).includes(SA.id)); assert.ok(!(await names(SUP_A)).includes(SB.id), 'a supervisor with a group does not see the other group');
  assert.ok((await names(HEAD_ENDO)).includes(SB.id));
  // progress is cut the same way: the Restorative supervisor sees no Endodontics line of the student
  const prog = (await api(SUP_RESTO, 'GET', `/api/faculty/progress?student=${SA.id}`)).data; assert.deepEqual([...new Set(prog.map((r: any) => r.department))], ['Restorative']);
  assert.equal((await api(SUP_B, 'GET', `/api/faculty/progress?student=${SA.id}`)).data.length, 0, 'another group');
  // a supervisor outside the department or the group cannot sign, and cannot even tell that the case exists
  assert.equal((await api(SUP_RESTO, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 0, grade: 80 })).status, 404);
  assert.equal((await api(SUP_B, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 0, grade: 80 })).status, 404);
  assert.equal((await api(SUP_RESTO, 'POST', `/api/faculty/cases/${caseEndoA}/return`, { step: 0, note: 'x' })).status, 404);
  // only the dean or the administrator sets roles and logins
  assert.equal((await api(HEAD_ENDO, 'GET', '/api/faculty/people')).status, 403); assert.equal((await api(SUP_A, 'POST', '/api/r/fac-staff', { user_id: SA.uid, role: 'dean' })).status, 403);
  // the screening clinic works the intake list and sees no student work
  assert.equal((await api(SCREENING, 'GET', '/api/faculty/intake')).status, 200); assert.equal((await api(SCREENING, 'GET', '/api/r/fac-cases')).status, 403); assert.equal((await api(SCREENING, 'GET', '/api/faculty/reports')).status, 403);
});

test('step sign off with real logins: the student asks, the supervisor signs with a rubric or sends back, and the next step waits for the signature', async () => {
  const before0 = (await api(SA.email, 'GET', '/api/faculty/my/logbook')).data.cases.find((c: any) => c.id === caseEndoA);
  assert.ok(before0.patient?.name, 'the patient is shown to the student while the case is open'); assert.equal(before0.patient.phone, undefined, 'the phone is not given to the student');
  assert.equal((await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoA}/ask`, { step: 1 })).status, 400, 'step 2 cannot be asked before step 1 is signed');
  assert.equal((await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoA}/ask`, { step: 0, note: 'Access is ready' })).status, 201);
  const inQueue = async (who: string) => (await api(who, 'GET', '/api/faculty/queue')).data.filter((x: any) => x.case_id === caseEndoA);
  const q1 = await inQueue(SUP_A); assert.equal(q1.length, 1); assert.equal(q1[0].step, 0); assert.equal(q1[0].asked_note, 'Access is ready'); assert.deepEqual(q1[0].rubric, RUBRIC);
  assert.equal((await inQueue(SUP_RESTO)).length, 0); assert.equal((await inQueue(SUP_B)).length, 0); assert.equal((await inQueue(HEAD_ENDO)).length, 1);
  // sent back with a note
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/cases/${caseEndoA}/return`, { step: 0, note: '' })).status, 400, 'a note is needed');
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/cases/${caseEndoA}/return`, { step: 0, note: 'Widen the access' })).status, 201);
  let c = await caseSteps(caseEndoA); assert.equal(c.steps[0].returned_note, 'Widen the access'); assert.equal(c.steps[0].asked_at, null); assert.equal(c.steps[0].signed_by, null); assert.equal((await inQueue(SUP_A)).length, 0);
  assert.equal((await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoA}/ask`, { step: 1 })).status, 400, 'still refused: step 1 is not signed');
  await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoA}/ask`, { step: 0 });
  // signed with a rubric: every line from 0 to 4, the step grade is their share of the best possible
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 0, rubric: { ...MARKS3, Technique: 9 } })).status, 400);
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 0, rubric: { Preparation: 3 } })).status, 400, 'every line needs a mark');
  assert.equal((await api(IT, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 0, rubric: MARKS3 })).status, 403, 'the administrator is not a dentist');
  const s0 = await api(SUP_A, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 0, rubric: MARKS3 }); assert.equal(s0.status, 201, s0.txt); assert.equal(s0.data.status, 'in_progress'); assert.equal(s0.data.steps[0].grade, 75); assert.equal(s0.data.steps[0].signed_by, 'Dr. Rania Lotfy');
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 2, rubric: MARKS3 })).status, 400, 'steps are signed in order');
  // now the next step opens for the student
  assert.equal((await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoA}/ask`, { step: 1 })).status, 201);
  await api(SUP_A, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 1, rubric: { ...MARKS3, Technique: 4, Preparation: 4, 'Infection control': 4, 'Patient management': 4 } });
  await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoA}/ask`, { step: 2 });
  const last = await api(HEAD_ENDO, 'POST', `/api/faculty/cases/${caseEndoA}/sign`, { step: 2, grade: 80 }); assert.equal(last.data.status, 'completed', 'the head of the department may sign too');
  c = await caseSteps(caseEndoA); assert.equal(c.status, 'completed'); assert.equal(Math.round(Number(c.grade)), 85, 'the case grade is the mean of 75, 100 and 80');
  assert.equal((await api(SA.email, 'POST', `/api/faculty/my/cases/${caseEndoA}/ask`, { step: 2 })).status, 400, 'a closed case takes no more requests');
  const after0 = (await api(SA.email, 'GET', '/api/faculty/my/logbook')).data; assert.equal(after0.cases.find((x: any) => x.id === caseEndoA).patient, null, 'the patient of a closed case is no longer shown to the student');
  assert.equal(after0.requirements.find((r: any) => r.requirement_id === endo.id).done, 1);
  const audit = await asFac((q) => q(`select action, summary from audit_log where entity = 'student_case' and entity_id = $1 order by id`, [caseEndoA]));
  assert.ok(audit.some((a: any) => a.action === 'ask')); assert.ok(audit.some((a: any) => a.action === 'return')); assert.equal(audit.filter((a: any) => a.action === 'sign').length, 3);
});

test('screening clinic: a patient is registered, students who still need the case are proposed with the fewest first, and one is given the patient', async () => {
  const lv = `Dist ${stamp}`, rq = await requirement('Oral surgery', 'Test extraction', 2, ['Anaesthesia', 'Extraction'], lv);
  const X = await student('Needs two', 'A', lv), Y = await student('Needs one', 'A', lv), Z = await student('Needs none', 'B', lv), pt = await facPatient(1);
  const done = async (st: any) => asFac((q) => q(`insert into fac_cases(org_id, student_id, requirement_id, status, steps) values ($1,$2,$3,'completed','[]')`, [facOrg, st.id, rq.id]));
  await done(Y); await done(Z); await done(Z);
  // registered by name, not screened yet
  assert.equal((await api(SCREENING, 'POST', '/api/faculty/intake', { p_name: '' })).status, 400); assert.equal((await api(SA.email, 'POST', '/api/faculty/intake', { p_name: 'x' })).status, 403);
  const walk = await api(SCREENING, 'POST', '/api/faculty/intake', { p_name: `Walk In ${stamp}`, p_sex: 'male', p_birth_year: 1980, p_phone: '+201005559901' }); assert.equal(walk.status, 201, walk.txt); assert.equal(walk.data.status, 'received');
  assert.equal((await api(SCREENING, 'GET', `/api/faculty/intake/${walk.data.id}/propose`)).status, 400, 'not screened yet'); assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${walk.data.id}/assign`, { student_id: X.id })).status, 400);
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${walk.data.id}/screen`, {})).status, 400, 'the needed treatment must be chosen');
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${walk.data.id}/screen`, { requirement_id: rq.id, fee: 50, research_consent: true })).status, 201);
  const row = (await asFac((q) => q('select i.status, i.department, i.fee, i.research_consent, i.patient_id, p.file_no, pe.full_name from fac_intake i left join patients p on p.id = i.patient_id left join persons pe on pe.id = p.person_id where i.id = $1', [walk.data.id])))[0];
  assert.equal(row.status, 'screened'); assert.equal(row.department, 'Oral surgery'); assert.equal(Number(row.fee), 50); assert.equal(row.research_consent, true); assert.ok(row.file_no > 0, 'a patient file was opened'); assert.equal(row.full_name, `Walk In ${stamp}`);
  // proposal: only students of the right year who still need the case, fewest first; the one who reached the quota is not proposed
  const prop = (await api(SCREENING, 'GET', `/api/faculty/intake/${walk.data.id}/propose`)).data; assert.deepEqual(prop.map((s: any) => s.student_id), [X.id, Y.id]); assert.deepEqual(prop.map((s: any) => s.still_needs), [2, 1]);
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${walk.data.id}/assign`, { student_id: SA.id })).status, 400, 'a student of another year is refused');
  const give = await api(SCREENING, 'POST', `/api/faculty/intake/${walk.data.id}/assign`, { student_id: X.id }); assert.equal(give.status, 201, give.txt);
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${walk.data.id}/assign`, { student_id: Y.id })).status, 400, 'a patient is given once');
  const cs = await caseSteps(give.data.case_id); assert.deepEqual(cs.steps.map((s: any) => s.name), ['Anaesthesia', 'Extraction']); assert.equal(cs.status, 'assigned');
  const mine = (await api(X.email, 'GET', '/api/faculty/my/logbook')).data.cases; assert.equal(mine.length, 1); assert.equal(mine[0].patient.name, `Walk In ${stamp}`);
  assert.deepEqual((await api(SCREENING, 'GET', `/api/faculty/intake/${walk.data.id}/propose`)).data.map((s: any) => [s.student_id, s.still_needs]), [[X.id, 1], [Y.id, 1]], 'the running case counts');
  // an existing patient with the treatment chosen at once is ready for distribution; a declined one leaves the list of waiting patients
  const ready = await api(SCREENING, 'POST', '/api/faculty/intake', { patient_id: pt.id, requirement_id: rq.id }); assert.equal(ready.data.status, 'screened');
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${ready.data.id}/decline`, { reason: '' })).status, 400); assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${ready.data.id}/decline`, { reason: 'Needs a hospital' })).status, 201);
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${ready.data.id}/assign`, { student_id: Y.id })).status, 400);
});

test('attendance, materials, reports and the research export follow the same wall, and the export carries no identifying field', async () => {
  const day = new Date().toISOString().slice(0, 10);
  assert.equal((await api(SUP_A, 'POST', '/api/faculty/attendance', { session_on: day, marks: [{ student_id: SB.id, status: 'present' }] })).status, 403, 'a student of another group');
  assert.equal((await api(SUP_A, 'POST', '/api/faculty/attendance', { session_on: day, marks: [{ student_id: SA.id, status: 'sleeping' }] })).status, 400);
  assert.equal((await api(SUP_A, 'POST', '/api/faculty/attendance', { session_on: day, marks: [{ student_id: SA.id, status: 'late' }] })).data.saved, 1);
  assert.equal((await api(SUP_A, 'POST', '/api/faculty/attendance', { session_on: day, marks: [{ student_id: SA.id, status: 'present' }] })).data.saved, 1, 'marking again replaces the mark');
  const list = (await api(SUP_A, 'GET', `/api/faculty/attendance?day=${day}`)).data; assert.equal(list.find((r: any) => r.student_id === SA.id).status, 'present'); assert.ok(!list.some((r: any) => r.student_id === SB.id));
  assert.equal((await api(SA.email, 'GET', '/api/faculty/my/logbook')).data.attendance.present, 1);
  // materials issued: a plain record, kept inside the wall
  assert.equal((await api(SUP_A, 'POST', '/api/r/fac-materials', { student_id: SA.id, item: `Files ${stamp}`, qty: 2, unit: 'box' })).status, 201);
  assert.equal((await api(SUP_A, 'POST', '/api/r/fac-materials', { student_id: SB.id, item: 'x' })).status, 403);
  assert.ok(rows(await api(SUP_A, 'GET', `/api/r/fac-materials?q=${stamp}`)).some((m: any) => m.item === `Files ${stamp}`)); assert.equal(rows(await api(SUP_RESTO, 'GET', `/api/r/fac-materials?q=${stamp}`)).filter((m: any) => m.item === `Files ${stamp}`).length, 1, 'the student also has work in Restorative');
  assert.equal(rows(await api(SUP_B, 'GET', `/api/r/fac-materials?q=${stamp}`)).length, 0);
  assert.ok((await api(SA.email, 'GET', '/api/faculty/my/logbook')).data.materials.some((m: any) => m.item === `Files ${stamp}`));
  // reports: the head gets the own department only, the dean gets all and the fees
  const head = (await api(HEAD_ENDO, 'GET', '/api/faculty/reports')).data; assert.equal(head.role, 'staff'); assert.deepEqual(head.departments, ['Endodontics']); assert.equal(head.fees, null);
  assert.ok(head.patients_waiting.every((r: any) => r.department === 'Endodontics')); assert.ok(head.attendance.some((r: any) => r.student === SA.name));
  const dean = (await api(DEAN, 'GET', '/api/faculty/reports')).data; assert.equal(dean.role, 'all'); assert.ok(dean.fees.fees >= 0); assert.ok(dean.behind.length > 0); assert.ok(dean.supervisors.some((s: any) => s.supervisor === 'Dr. Rania Lotfy'));
  // research export: the dean only, a reference is required, and nothing in the file identifies a person
  assert.equal((await api(HEAD_ENDO, 'POST', '/api/faculty/research', { approval: 'REC 12' })).status, 403); assert.equal((await api(DEAN, 'POST', '/api/faculty/research', {})).status, 400);
  const out = await api(DEAN, 'POST', '/api/faculty/research', { approval: `REC ${stamp}` }); assert.equal(out.status, 201, out.txt); assert.deepEqual(out.data.columns, RESEARCH_COLUMNS); assert.ok(out.data.rows.length >= 3);
  for (const r of out.data.rows) assert.deepEqual(Object.keys(r), RESEARCH_COLUMNS);
  const people = await asFac((q) => q(`select pe.full_name, pe.phone, p.file_no::text as file_no, p.id::text as id from patients p join persons pe on pe.id = p.person_id`)), students = await asFac((q) => q('select name, id::text as id, student_no from fac_students'));
  const text = JSON.stringify(out.data.rows);
  for (const p of people) { assert.ok(!text.includes(p.full_name), 'no patient name'); if (p.phone) assert.ok(!text.includes(p.phone), 'no phone'); assert.ok(!text.includes(p.id), 'no patient id'); }
  for (const s of students) { assert.ok(!text.includes(s.name), 'no student name'); assert.ok(!text.includes(s.id), 'no student id'); if (s.student_no) assert.ok(!text.includes(s.student_no)); }
  assert.ok(out.data.rows.every((r: any) => /^\d{4}-\d{2}$/.test(r.session_month) && (r.year_of_birth === '' || /^\d{4}$/.test(String(r.year_of_birth)))), 'no date finer than a month, no date of birth beyond the year');
  assert.ok(out.data.rows.some((r: any) => r.pictures === 'no consent'), 'pictures are counted only with consent');
  assert.ok((await asFac((q) => q(`select 1 from audit_log where entity = 'faculty_research' and summary like $1`, [`%REC ${stamp}%`]))).length === 1, 'the export is written in the log with its reference');
});

test('link with a clinic: only the listed facts cross, the clinic sees the live state and the signed summary, others see nothing, and the link can be ended', async () => {
  const lv = `Ref ${stamp}`, rq = await requirement('Endodontics', 'Referred root canal', 1, ['Access opening', 'Obturation'], lv), ST = await student('Takes referral', 'A', lv);
  // the faculty's code, the clinic's card, a wrong code and the right one
  const code = (await api(IT, 'GET', '/api/faculty/link')).data.code; assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/); assert.equal((await api(HEAD_ENDO, 'GET', '/api/faculty/link')).status, 403);
  const card = await api(CLINIC_IT, 'POST', '/api/r/fac-partners', { name: `Faculty card ${stamp}` }); assert.equal(card.status, 201, card.txt);
  assert.equal((await api(CLINIC_IT, 'POST', `/api/fac-partners/${card.data.id}/hub-link`, { code: 'AAAA-BBBB' })).status, 400);
  const pts = rows(await api(DOCTOR, 'GET', '/api/patients?pageSize=3')), p1 = pts[0], p2 = pts[1];
  assert.equal((await api(DOCTOR, 'GET', `/api/faculty-referrals/facts?patient_id=${p1.id}&partner_id=${card.data.id}`)).status, 400, 'not linked yet');
  const linked = await api(CLINIC_IT, 'POST', `/api/fac-partners/${card.data.id}/hub-link`, { code: code.toLowerCase() }); assert.equal(linked.status, 201, linked.txt); assert.equal(linked.data.faculty, 'Nile Dental Faculty');
  const link = (await api(IT, 'GET', '/api/faculty/link')).data.clinics.find((c: any) => c.clinic_name === 'Smile Point Clinics' && !c.unlinked_at); assert.ok(link);
  // what would cross is shown first, and nothing is sent without the dentist's confirmation
  const facts = await api(DOCTOR, 'GET', `/api/faculty-referrals/facts?patient_id=${p1.id}&partner_id=${card.data.id}`); assert.equal(facts.status, 200, facts.txt); assert.deepEqual(Object.keys(facts.data.crosses).sort(), ['birth_year', 'dentist', 'mobile', 'name', 'sex']);
  assert.equal(facts.data.crosses.dentist, 'Dr. Hany Fathy'); assert.ok(facts.data.stays.length >= 4);
  const body = { patient_id: p1.id, partner_id: card.data.id, reason: `Calcified canal ${stamp}` };
  assert.equal((await api(DOCTOR, 'POST', '/api/faculty-referrals', body)).status, 400, 'not confirmed'); assert.equal((await api(RECEPTION, 'POST', '/api/faculty-referrals', { ...body, confirm: true })).status, 403, 'only a dentist refers');
  const ref = await api(DOCTOR, 'POST', '/api/faculty-referrals', { ...body, confirm: true }); assert.equal(ref.status, 201, ref.txt); assert.deepEqual(Object.keys(ref.data.sent).sort(), ['birth_year', 'dentist', 'mobile', 'name', 'reason', 'sex']);
  // on the faculty's side: exactly those facts, and no patient file yet
  const who = (await asClinic((q) => q(`select pe.full_name, pe.phone, pe.gender, date_part('year', pe.birth_date)::int as y, pe.birth_date::text as dob, p.file_no, p.address, p.email from patients p join persons pe on pe.id = p.person_id where p.id = $1`, [p1.id])))[0];
  const intake = (await asFac((q) => q('select * from fac_intake where source_referral_id = $1', [ref.data.id])))[0]; assert.ok(intake);
  assert.deepEqual([intake.p_name, intake.p_sex, intake.p_birth_year, intake.p_phone, intake.reason, intake.source_clinic, intake.source_dentist, intake.status, intake.patient_id], [who.full_name, who.gender, who.y, who.phone, body.reason, 'Smile Point Clinics', 'Dr. Hany Fathy', 'received', null]);
  // the newest patient in the list may have been made by another test with no birth date, or today: look for the date only in the facts that crossed, not in time stamps
  const crossed = JSON.stringify(intake), facts_only = JSON.stringify(Object.fromEntries(Object.entries(intake).filter(([k]) => !/_at$/.test(k)))); assert.ok(!who.dob || !facts_only.includes(who.dob), 'the full date of birth did not cross'); assert.ok(!crossed.includes(p1.id), 'the clinic patient id did not cross');
  const seen = (await api(SCREENING, 'GET', '/api/faculty/intake')).data.find((r: any) => r.id === intake.id); assert.equal(seen.referred, true); assert.equal(seen.patient, who.full_name); assert.equal(seen.file_no, null);
  const state = async () => (await api(DOCTOR, 'GET', `/api/faculty-referrals?patient=${p1.id}`)).data.find((r: any) => r.id === ref.data.id);
  assert.equal((await state()).state, 'received');
  // the live state follows the patient through the faculty
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${intake.id}/screen`, { requirement_id: rq.id })).status, 201); assert.equal((await state()).state, 'screened');
  const opened = (await asFac((q) => q('select p.file_no, pe.birth_date, p.notes from fac_intake i join patients p on p.id = i.patient_id join persons pe on pe.id = p.person_id where i.id = $1', [intake.id])))[0];
  assert.ok(opened.file_no > 0); assert.equal(opened.birth_date, null, 'no date of birth is invented from the year');
  const given = await api(SCREENING, 'POST', `/api/faculty/intake/${intake.id}/assign`, { student_id: ST.id }); assert.equal(given.status, 201, given.txt); assert.equal((await state()).state, 'assigned');
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/intake/${intake.id}/summary`, { text: 'Too early for a summary of this case.' })).status, 400, 'the summary waits for the last signature');
  await api(ST.email, 'POST', `/api/faculty/my/cases/${given.data.case_id}/ask`, { step: 0 }); assert.equal((await state()).state, 'in_treatment');
  await api(SUP_A, 'POST', `/api/faculty/cases/${given.data.case_id}/sign`, { step: 0, rubric: MARKS3 }); await api(SUP_A, 'POST', `/api/faculty/cases/${given.data.case_id}/sign`, { step: 1, rubric: MARKS3 });
  let st = await state(); assert.equal(st.state, 'finished'); assert.equal(st.summary, null);
  assert.equal((await api(SUP_RESTO, 'POST', `/api/faculty/intake/${intake.id}/summary`, { text: 'A supervisor of another department cannot sign this.' })).status, 404);
  assert.equal((await api(IT, 'POST', `/api/faculty/intake/${intake.id}/summary`, { text: 'The administrator is not a dentist and cannot sign.' })).status, 403);
  const sum = `Root canal treatment completed on the referred tooth ${stamp}. Final restoration advised.`;
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/intake/${intake.id}/summary`, { text: sum })).status, 201); st = await state(); assert.equal(st.summary, sum); assert.equal(st.summary_by, 'Dr. Rania Lotfy');
  // nothing else came back: the clinic's row holds the state and the summary, not the student, the steps or the grades
  const back = (await asClinic((q) => q('select * from fac_referrals where id = $1', [ref.data.id])))[0]; assert.ok(!JSON.stringify(back).includes(ST.name)); assert.deepEqual(Object.keys(back.sent).sort(), ['birth_year', 'dentist', 'mobile', 'name', 'reason', 'sex']);
  // audit in both organisations, with no user of the other side
  const clinicLog = await asClinic((q) => q(`select action, user_id, summary from audit_log where entity = 'faculty_referral' and entity_id = $1 order by id`, [ref.data.id]));
  assert.equal(clinicLog[0].action, 'create'); assert.ok(clinicLog[0].user_id); assert.ok(clinicLog.filter((l: any) => l.action === 'update' && l.user_id === null).length >= 5, 'screened, assigned, in treatment, finished and the summary');
  const facLog = await asFac((q) => q(`select action, user_id, summary from audit_log where entity = 'faculty_intake' and entity_id = $1 order by id`, [intake.id]));
  assert.ok(facLog.some((l: any) => l.action === 'create' && l.user_id === null && /Referral received from Smile Point Clinics/.test(l.summary))); assert.ok(facLog.some((l: any) => /shown to the referring clinic/.test(l.summary)));
  assert.ok(!facLog.some((l: any) => l.summary.includes(who.full_name)), 'the log line of the crossing names no patient');
  // the walls: a third organisation, and each side against the other's tables
  assert.ok(!(await api(OTHER, 'GET', '/api/faculty-referrals')).data.some((r: any) => r.id === ref.data.id)); { const r = await api(OTHER, 'GET', '/api/faculty/intake'); assert.equal(r.status, 403); assert.equal(r.data.code, 'wrong_organisation_type', 'a clinic has no faculty screens at all'); }
  assert.equal((await asOther((q) => q('select 1 from fac_intake where id = $1', [intake.id]))).length, 0); assert.equal((await asOther((q) => q('select 1 from fac_referrals where id = $1', [ref.data.id]))).length, 0); assert.equal((await asOther((q) => q('select 1 from fac_students where id = $1', [ST.id]))).length, 0);
  assert.equal((await asFac((q) => q('select 1 from fac_referrals where id = $1', [ref.data.id]))).length, 0, 'the faculty does not read the clinic table'); assert.equal((await asFac((q) => q('select 1 from patients where id = $1', [p1.id]))).length, 0, 'the faculty does not read the clinic patient');
  assert.equal((await asClinic((q) => q('select 1 from fac_intake where id = $1', [intake.id]))).length, 0, 'the clinic does not read the intake row'); assert.equal((await asClinic((q) => q('select 1 from fac_cases where id = $1', [given.data.case_id]))).length, 0);
  assert.equal((await api(IT, 'GET', `/api/patients/${p1.id}`)).status, 404); { const r = await api(DOCTOR, 'GET', `/api/r/fac-students?q=${stamp}`); assert.equal(r.status, 403, 'a clinic dentist sees no student of the faculty'); assert.equal(r.data.code, 'wrong_organisation_type'); }
  assert.equal((await api(OTHER, 'POST', `/api/fac-partners/${card.data.id}/hub-link`, { code })).status, 404, 'another clinic cannot touch this card'); assert.equal((await api(OTHER, 'POST', `/api/faculty/links/${link.id}/unlink`)).status, 403);
  // ending the link: nothing more is sent, and a later change of state stays in the faculty
  const second = await api(DOCTOR, 'POST', '/api/faculty-referrals', { patient_id: p2.id, partner_id: card.data.id, reason: 'Second opinion', confirm: true }); assert.equal(second.status, 201, second.txt);
  assert.equal((await api(CLINIC_IT, 'DELETE', `/api/fac-partners/${card.data.id}/hub-link`)).status, 200);
  const ended = (await api(IT, 'GET', '/api/faculty/link')).data.clinics.find((c: any) => c.id === link.id); assert.ok(ended.unlinked_at); assert.equal(ended.unlinked_by, 'the clinic');
  assert.equal((await api(DOCTOR, 'POST', '/api/faculty-referrals', { patient_id: p2.id, partner_id: card.data.id, reason: 'After the end', confirm: true })).status, 400);
  const i2 = (await asFac((q) => q('select id from fac_intake where source_referral_id = $1', [second.data.id])))[0];
  assert.equal((await api(SCREENING, 'POST', `/api/faculty/intake/${i2.id}/decline`, { reason: 'No place this term' })).status, 201);
  assert.equal((await api(DOCTOR, 'GET', `/api/faculty-referrals?patient=${p2.id}`)).data.find((r: any) => r.id === second.data.id).state, 'received', 'after the link ended the state no longer crosses');
  assert.ok((await asFac((q) => q(`select 1 from audit_log where entity = 'faculty_link' and entity_id = $1 and action = 'delete'`, [link.id]))).length === 1, 'the end of the link is written in the faculty too');
});
