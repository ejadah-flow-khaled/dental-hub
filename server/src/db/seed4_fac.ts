/**
 * A sample dental faculty as its own organisation, with its own logins: IT, the dean, two department heads, three supervisors,
 * the screening clinic, eight students and one intern. Everything here is invented. It adds nothing to the two clinic organisations.
 */
import { ALL_KEYS } from '../core/permissions';
import { hashPassword } from '../core/auth';
import { newCode } from '../modules/lablink';

export const FACULTY = { name: 'Nile Dental Faculty', name_ar: 'كلية طب الأسنان بالنيل', domain: 'nilefaculty.test' };
const GROUPS: Record<string, string[]> = {
  IT: ALL_KEYS,
  Dean: ['dashboard.view', 'patients.view', 'chart.view', 'imaging.view', 'timeline.view', 'analytics.view', 'faculty.view', 'faculty.manage', 'faculty.supervise', 'faculty.intake', 'faculty.research', 'attendance.clock'],
  'Department head': ['faculty.view', 'faculty.supervise', 'attendance.clock'],
  Supervisor: ['faculty.view', 'faculty.supervise', 'attendance.clock'],
  'Screening clinic': ['dashboard.view', 'calendar.view', 'appointments.create', 'patients.view', 'patients.create', 'patients.edit', 'faculty.intake', 'attendance.clock'],
  Student: ['faculty.student'],
};
// login, name, Arabic name, group, dentist, job title, role in the faculty, department, group of students
const STAFF: [string, string, string, string, boolean, string, string | null, string | null, string | null][] = [
  ['it', 'Hala Mostafa', 'هالة مصطفى', 'IT', false, 'System administrator', null, null, null],
  ['dean', 'Prof. Samir Abdelrahman', 'أ.د. سمير عبد الرحمن', 'Dean', true, 'Dean', 'dean', null, null],
  ['head.endo', 'Prof. Amal Zaki', 'أ.د. أمل زكي', 'Department head', true, 'Head of Endodontics', 'head', 'Endodontics', null],
  ['head.resto', 'Prof. Nabil Shokry', 'أ.د. نبيل شكري', 'Department head', true, 'Head of Restorative dentistry', 'head', 'Restorative', null],
  ['sup.endo.a', 'Dr. Rania Lotfy', 'د. رانيا لطفي', 'Supervisor', true, 'Supervisor, Endodontics, group A', 'supervisor', 'Endodontics', 'A'],
  ['sup.endo.b', 'Dr. Karim Wahba', 'د. كريم وهبة', 'Supervisor', true, 'Supervisor, Endodontics, group B', 'supervisor', 'Endodontics', 'B'],
  ['sup.resto', 'Dr. Heba Saleh', 'د. هبة صالح', 'Supervisor', true, 'Supervisor, Restorative dentistry', 'supervisor', 'Restorative', null],
  ['screening', 'Noha Farid', 'نهى فريد', 'Screening clinic', false, 'Screening clinic reception', 'screening', null, null],
];
const STUDENTS: [string, string, string, string, string, 'student' | 'intern'][] = [
  ['student1', 'Omar Tarek', 'عمر طارق', 'A', 'Fourth year', 'student'], ['student2', 'Salma Yasser', 'سلمى ياسر', 'A', 'Fourth year', 'student'], ['student3', 'Youssef Hany', 'يوسف هاني', 'A', 'Fourth year', 'student'], ['student4', 'Mariam Adel', 'مريم عادل', 'A', 'Fourth year', 'student'],
  ['student5', 'Ahmed Sherif', 'أحمد شريف', 'B', 'Fourth year', 'student'], ['student6', 'Nour Hesham', 'نور هشام', 'B', 'Fourth year', 'student'], ['student7', 'Mostafa Emad', 'مصطفى عماد', 'B', 'Fourth year', 'student'], ['student8', 'Farida Wael', 'فريدة وائل', 'B', 'Fourth year', 'student'],
  ['intern1', 'Dr. Laila Hassan', 'د. ليلى حسن', 'Interns', 'Intern', 'intern'],
];
const DEPARTMENTS: [string, string][] = [['Endodontics', 'علاج الجذور'], ['Restorative', 'العلاج التحفظي'], ['Oral surgery', 'جراحة الفم'], ['Prosthodontics', 'الاستعاضة السنية']];
const REQUIREMENTS: [string, string, number, string, string[]][] = [
  ['Endodontics', 'Root canal treatment, single canal', 3, 'Fourth year', ['Access opening', 'Working length', 'Master cone', 'Obturation']],
  ['Restorative', 'Class II composite filling', 5, 'Fourth year', ['Cavity preparation', 'Matrix and liner', 'Restoration and finishing']],
  ['Oral surgery', 'Simple extraction', 6, 'Fourth year', ['Anaesthesia', 'Extraction and haemostasis']],
  ['Prosthodontics', 'Complete denture', 1, 'Fourth year', ['Primary impression', 'Final impression', 'Jaw relation', 'Try in', 'Delivery']],
  ['Endodontics', 'Molar root canal treatment', 4, 'Intern', ['Access opening', 'Working length', 'Master cone', 'Obturation']],
];
const FIRST_M = ['Hassan', 'Mahmoud', 'Ibrahim', 'Tamer', 'Wael', 'Ashraf', 'Gamal', 'Ramy', 'Sayed', 'Fathy'], FIRST_F = ['Samia', 'Hanan', 'Aya', 'Dalia', 'Eman', 'Ghada', 'Sahar', 'Reem', 'Amira', 'Nagwa'], LAST = ['Abdallah', 'Mansour', 'El Sayed', 'Farouk', 'Ramadan', 'Soliman', 'Bakr', 'Younes', 'Attia', 'Morsy'];

export async function seedFaculty(c: any, password: string) {
  const one = async (sql: string, p?: any[]) => (await c.query(sql, p)).rows[0];
  const org = await one(`insert into organisations(type, name, name_ar) values ('faculty', $1, $2) returning id`, [FACULTY.name, FACULTY.name_ar]), O = org.id as string;
  await c.query("select set_config('app.org_id', $1, true)", [O]);
  const branch = (await one('insert into branches(org_id, name, name_ar, code) values ($1,$2,$3,$4) returning id', [O, 'Teaching hospital', 'المستشفى التعليمي', 'NDF'])).id;
  const groups: Record<string, string> = {}; for (const [name, perms] of Object.entries(GROUPS)) groups[name] = (await one('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [O, name, perms])).id;
  const pw = hashPassword(password), users: Record<string, string> = {};
  const login = async (u: string, name: string, name_ar: string, group: string, doctor: boolean, job: string) => {
    const usr = await one('insert into users(email, name, name_ar, password_hash) values ($1,$2,$3,$4) returning id', [`${u}@${FACULTY.domain}`, name, name_ar, pw]);
    await c.query('insert into memberships(org_id, user_id, branch_ids, group_ids, is_doctor, job_title) values ($1,$2,$3,$4,$5,$6)', [O, usr.id, [], [groups[group]], doctor, job]); users[u] = usr.id; return usr.id as string;
  };
  for (const [u, name, name_ar, group, doctor, job, role, dep, grp] of STAFF) { const id = await login(u, name, name_ar, group, doctor, job); if (role) await c.query('insert into fac_staff(org_id, user_id, role, department, grp, created_by) values ($1,$2,$3,$4,$5,$6)', [O, id, role, dep, grp, users.it]); }
  const it = users.it;
  for (const [n, na] of DEPARTMENTS) await c.query('insert into fac_departments(org_id, name, name_ar, created_by) values ($1,$2,$3,$4)', [O, n, na, it]);
  const clinics: Record<string, string> = {};
  for (const [n, na, dep, chairs] of [['Screening clinic', 'عيادة الفحص', null, 4], ['Endodontics clinic', 'عيادة علاج الجذور', 'Endodontics', 12], ['Restorative clinic', 'عيادة العلاج التحفظي', 'Restorative', 16], ['Surgery clinic', 'عيادة الجراحة', 'Oral surgery', 8]] as [string, string, string | null, number][])
    clinics[n] = (await one('insert into fac_clinics(org_id, name, name_ar, department, chairs, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [O, n, na, dep, chairs, it])).id;
  await c.query(`insert into fac_years(org_id, name, starts_on, ends_on, is_current, created_by) values ($1, '2026/2027', '2026-09-15', '2027-06-30', true, $2)`, [O, it]);
  for (const [n, level] of [['A', 'Fourth year'], ['B', 'Fourth year'], ['Interns', 'Intern']]) await c.query(`insert into fac_groups(org_id, name, level, year_name, created_by) values ($1,$2,$3,'2026/2027',$4)`, [O, n, level, it]);
  const reqs: { id: string; dep: string; steps: string[]; level: string }[] = [];
  for (const [dep, title, quota, level, steps] of REQUIREMENTS) reqs.push({ id: (await one('insert into fac_requirements(org_id, department, title, quota, level, steps, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [O, dep, title, quota, level, steps, it])).id, dep, steps, level });
  const students: { id: string; grp: string; level: string }[] = [];
  for (let i = 0; i < STUDENTS.length; i++) { const [u, name, name_ar, grp, level, kind] = STUDENTS[i], uid = await login(u, name, name_ar, 'Student', false, kind === 'intern' ? 'Intern' : 'Student');
    students.push({ id: (await one('insert into fac_students(org_id, name, name_ar, student_no, level, grp, department, user_id, kind, year_name, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id', [O, name, name_ar, `NDF${2026100 + i}`, level, grp, null, uid, kind, '2026/2027', it])).id, grp, level }); }
  // Twenty invented patients of the teaching hospital.
  const patients: string[] = [];
  for (let i = 0; i < 20; i++) { const male = i % 2 === 0, name = `${(male ? FIRST_M : FIRST_F)[(i * 3) % 10]} ${FIRST_M[(i * 7 + 2) % 10]} ${LAST[(i * 3 + 1) % 10]}`;
    const pe = await one(`insert into persons(full_name, birth_date, gender, phone) values ($1, current_date - ($2::int * 365 + $3::int), $4, $5) returning id`, [name, 18 + ((i * 11) % 52), (i * 37) % 300, male ? 'male' : 'female', `+2010055501${String(i).padStart(2, '0')}`]);
    patients.push((await one(`insert into patients(org_id, branch_id, person_id, file_no, referral, created_by) values ($1,$2,$3,$4,'Screening clinic',$5) returning id`, [O, branch, pe.id, i + 1, users.screening])).id); }
  // Intake rows and student cases in every state: finished, in treatment with a step waiting for sign off, given to a student, and still waiting for a student.
  const supFor = (dep: string, grp: string) => (dep === 'Endodontics' ? (grp === 'B' ? users['sup.endo.b'] : users['sup.endo.a']) : dep === 'Restorative' ? users['sup.resto'] : users.dean);
  const supName = (id: string) => STAFF.find((s) => users[s[0]] === id)![1];
  let number = 0;
  const intake = async (pi: number, req: number, status: string, extra: { student?: number; signed?: number; asked?: boolean; free?: string; fee?: number; days?: number } = {}) => {
    const r = reqs[req], days = extra.days ?? 3; let caseId: string | null = null;
    if (extra.student != null) { const st = students[extra.student], sup = supFor(r.dep, st.grp), signed = extra.signed ?? 0;
      const steps = r.steps.map((name, k) => (k < signed ? { name, signed_by: supName(sup), signed_at: new Date(Date.now() - (days - 1) * 86400000).toISOString(), grade: 70 + ((pi * 7 + k * 5) % 30), rubric: { Preparation: 3, Technique: 3 + ((pi + k) % 2), 'Infection control': 4, 'Patient management': 3 } }
        : k === signed && extra.asked ? { name, signed_by: null, asked_at: new Date(Date.now() - 3600000 * (1 + (pi % 5))).toISOString(), asked_note: 'Ready for checking' } : { name, signed_by: null }));
      const done = signed >= r.steps.length, grades = steps.filter((s: any) => s.grade != null).map((s: any) => s.grade as number);
      caseId = (await one(`insert into fac_cases(org_id, student_id, requirement_id, patient_id, supervisor_id, status, steps, grade, session_on, clinic_id, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8, current_date - $9::int, $10, $11, now() - make_interval(days => $9::int)) returning id`,
        [O, st.id, r.id, patients[pi], sup, done ? 'completed' : signed > 0 || extra.asked ? 'in_progress' : 'assigned', JSON.stringify(steps), done ? grades.reduce((x, y) => x + y, 0) / grades.length : null, days, clinics[r.dep === 'Endodontics' ? 'Endodontics clinic' : r.dep === 'Restorative' ? 'Restorative clinic' : 'Surgery clinic'], users.screening])).id;
      if (done) await c.query(`update fac_cases set summary = $2, summary_by = $3, summary_at = now() - interval '1 day' where id = $1`, [caseId, 'Treatment completed in the teaching clinic under supervision. The patient was told to come back in six months for a check up.', supName(sup)]); }
    const row = await one(`insert into fac_intake(org_id, number, patient_id, department, requirement_id, need, status, status_at, free_program, fee, case_id, screened_by, screened_at, created_by, created_at)
      values ($1,$2,$3,$4,$5,(select title from fac_requirements where id = $5),$6, now() - make_interval(days => $7::int), $8, $9, $10, $11, now() - make_interval(days => $7::int), $11, now() - make_interval(days => $7::int + 1)) returning id`,
      [O, ++number, patients[pi], r.dep, r.id, status, days, extra.free ?? null, extra.fee ?? 0, caseId, users.screening]);
    if (caseId) await c.query('update fac_cases set intake_id = $2 where id = $1', [caseId, row.id]);
  };
  await intake(0, 0, 'finished', { student: 0, signed: 4, days: 12, fee: 150 }); await intake(1, 0, 'in_treatment', { student: 0, signed: 2, asked: true, days: 2, fee: 150 });
  await intake(2, 0, 'in_treatment', { student: 1, signed: 1, asked: true, days: 1, free: 'Free treatment for school children' }); await intake(3, 0, 'assigned', { student: 2, days: 1, fee: 150 });
  await intake(4, 0, 'in_treatment', { student: 4, signed: 1, asked: true, days: 2, fee: 150 }); await intake(5, 0, 'finished', { student: 5, signed: 4, days: 9, free: 'Free treatment for school children' });
  await intake(6, 1, 'finished', { student: 0, signed: 3, days: 15, fee: 80 }); await intake(7, 1, 'finished', { student: 1, signed: 3, days: 8, fee: 80 }); await intake(8, 1, 'in_treatment', { student: 3, signed: 1, asked: true, days: 1, fee: 80 });
  await intake(9, 1, 'in_treatment', { student: 6, signed: 2, days: 3, fee: 80 }); await intake(10, 1, 'assigned', { student: 7, days: 1, fee: 80 }); await intake(11, 2, 'finished', { student: 2, signed: 2, days: 6, fee: 50 });
  await intake(12, 2, 'in_treatment', { student: 5, signed: 1, asked: true, days: 1, fee: 50 }); await intake(13, 4, 'in_treatment', { student: 8, signed: 1, asked: true, days: 2, fee: 200 });
  await intake(14, 0, 'screened', { days: 2, fee: 150 }); await intake(15, 1, 'screened', { days: 1, fee: 80 }); await intake(16, 2, 'screened', { days: 4, free: 'Free treatment for school children' });
  await c.query(`insert into fac_intake(org_id, number, p_name, p_sex, p_birth_year, p_phone, note, status, created_by) values ($1,$2,'Magdy Fawzy Barakat','male',1968,'+201005550190','Walked in with pain in a lower molar. Waiting for screening.','received',$3)`, [O, ++number, users.screening]);
  // Attendance of the last three sessions, materials issued, and one exam.
  for (let d = 1; d <= 3; d++) for (let i = 0; i < 8; i++) await c.query(`insert into fac_attendance(org_id, session_on, clinic_id, student_id, status, marked_by) values ($1, current_date - $2::int, $3, $4, $5, $6)`,
    [O, d * 2, clinics[i < 4 ? 'Endodontics clinic' : 'Restorative clinic'], students[i].id, (i + d) % 9 === 0 ? 'absent' : (i * d) % 7 === 3 ? 'late' : 'present', i < 4 ? users['sup.endo.a'] : users['sup.resto']]);
  for (const [si, item, qty, unit] of [[0, 'K files, size 15 to 40', 1, 'box'], [0, 'Gutta percha points', 1, 'box'], [1, 'Rubber dam sheets', 4, 'sheet'], [4, 'Composite, shade A2', 1, 'syringe'], [5, 'Matrix bands', 6, 'piece']] as [number, string, number, string][])
    await c.query(`insert into fac_materials(org_id, session_on, clinic_id, student_id, item, qty, unit, created_by) values ($1, current_date - 2, $2, $3, $4, $5, $6, $7)`, [O, clinics['Endodontics clinic'], students[si].id, item, qty, unit, users['sup.endo.a']]);
  await c.query(`insert into fac_exams(org_id, title, kind, exam_on, station, student_id, score, result, created_by) values ($1,'Endodontics clinical exam, first term','clinical', current_date - 20, 'Chair 4', $2, 82, 'Passed', $3), ($1,'OSCE station: rubber dam','osce', current_date + 12, 'Station 3', $4, null, null, $3)`, [O, students[0].id, users['head.endo'], students[1].id]);
  await c.query('insert into fac_link_codes(org_id, code, created_by) values ($1,$2,$3)', [O, newCode(), it]);
}
