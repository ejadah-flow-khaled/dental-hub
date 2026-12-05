/**
 * A sample radiology centre that is its own organisation on the hub: its own logins, its own branch, a price list per picture type, report templates,
 * and a few invented patients of its own with phone referrals. It holds NO patient of the sample clinics: a clinic's patient reaches it only when a
 * dentist of a linked clinic sends a referral (radlink.ts). Everything here is invented.
 */
import { hashPassword } from '../core/auth';
import { ALL_KEYS, DEFAULT_GROUPS } from '../core/permissions';
import { newCode } from '../modules/lablink';

export const RAD_DOMAIN = 'nilescan.test';
const has = (...prefixes: string[]) => ALL_KEYS.filter((k) => prefixes.some((p) => k === p || k.startsWith(p + '.')));
/** The permission groups this kind of organisation starts with (the sample data and the first run set up use the same list). */
export function radiologyGroups(): Record<string, string[]> {
  return { IT: DEFAULT_GROUPS.IT, 'Branch Manager': DEFAULT_GROUPS['Branch Manager'], 'CRM Specialist': DEFAULT_GROUPS['CRM Specialist'], Doctor: DEFAULT_GROUPS.Doctor,
    // the radiographer takes and uploads the pictures and moves the referral on; no money, no settings
    Radiographer: has('dashboard.view', 'calendar.view', 'patients.view', 'imaging.view', 'imaging.upload', 'radiology', 'reports.view', 'tasks', 'attendance.clock') };
}

export async function seedRadiologyCentre(c: any, password: string) {
  const run = (sql: string, params: any[] = []) => c.query(sql, params).then((r: any) => r.rows);
  const [org] = await run('insert into organisations(type, name, name_ar) values ($1,$2,$3) returning id', ['radiology_centre', 'Nile Scan Radiology Centre', 'مركز نايل سكان للأشعة']);
  await run("select set_config('app.org_id', $1, true)", [org.id]);
  const [branch] = await run('insert into branches(org_id, name, name_ar, code) values ($1,$2,$3,$4) returning id', [org.id, 'Dokki branch', 'فرع الدقي', 'DOK']);
  const groups: Record<string, string> = {};
  const defs = radiologyGroups();
  for (const [name, perms] of Object.entries(defs)) groups[name] = (await run('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [org.id, name, perms]))[0].id;
  const pw = hashPassword(password);
  const people: [string, string, string, string, boolean, string][] = [
    ['it', 'Nadia Farouk', 'نادية فاروق', 'IT', false, 'System administrator'],
    ['reception', 'Hossam Zaki', 'حسام زكي', 'CRM Specialist', false, 'Reception and booking'],
    ['radiographer', 'Karim Lotfy', 'كريم لطفي', 'Radiographer', false, 'Radiographer'],
    ['dr.radiology', 'Dr. Amal Sabry', 'د. أمل صبري', 'Doctor', true, 'Oral and maxillofacial radiologist'],
  ];
  const ids: Record<string, string> = {};
  for (const [u, name, name_ar, group, isDoc, job] of people) {
    const [usr] = await run('insert into users(email, name, name_ar, password_hash) values ($1,$2,$3,$4) returning id', [`${u}@${RAD_DOMAIN}`, name, name_ar, pw]);
    await run('insert into memberships(org_id, user_id, branch_ids, group_ids, is_doctor, job_title) values ($1,$2,$3,$4,$5,$6)', [org.id, usr.id, [], [groups[group]], isDoc, job]);
    ids[u] = usr.id;
  }
  const rooms = [['Panoramic and cephalometric room', 'غرفة البانوراما والسيفالومتريك', 'Radiology'], ['CBCT room', 'غرفة الأشعة المقطعية', 'Radiology']];
  for (let i = 0; i < rooms.length; i++) await run('insert into rooms(org_id, branch_id, name, name_ar, specialty, sort) values ($1,$2,$3,$4,$5,$6)', [org.id, branch.id, rooms[i][0], rooms[i][1], rooms[i][2], i]);
  for (const [n, na, col, min] of [['Panoramic', 'بانوراما', 'blue', 15], ['CBCT', 'أشعة مقطعية', 'green', 30], ['Cephalometric', 'سيفالومتريك', 'purple', 15], ['Periapical', 'أشعة صغيرة', 'grey', 15]] as const)
    await run('insert into visit_types(org_id, name, name_ar, color, minutes) values ($1,$2,$3,$4,$5)', [org.id, n, na, col, min]);
  // price per picture type (the centre's own prices; a price for one linked clinic is set on screen)
  for (const [type, price] of [['Panoramic', 250], ['Periapical', 80], ['Bitewing', 80], ['Cephalometric', 300], ['CBCT', 1200]] as const)
    await run('insert into rad_prices(org_id, image_type, price, created_by) values ($1,$2,$3,$4)', [org.id, type, price, ids.it]);
  for (const [name, lang, body] of [['Panoramic report', 'en', 'Technique: panoramic radiograph.\nTeeth present:\nRestorations:\nCaries:\nPeriapical areas:\nBone level:\nJoints and sinuses:\nOther findings:'], ['تقرير بانوراما', 'ar', 'نوع الأشعة: بانوراما.\nالأسنان الموجودة:\nالحشوات والتركيبات:\nالتسوس:\nحول الجذور:\nمستوى العظم:\nالمفصل والجيوب:\nملاحظات أخرى:'], ['CBCT implant site report', 'en', 'Region:\nBone height (mm):\nBone width (mm):\nDistance to nerve canal or sinus (mm):\nBone quality (approximate):\nOther findings:'], ['Cephalometric report', 'en', 'Technique: lateral cephalometric radiograph.\nSkeletal pattern:\nDental relations:\nSoft tissue profile:\nAirway:\nOther findings:']] as const)
    await run('insert into report_templates(org_id, name, lang, body, created_by) values ($1,$2,$3,$4,$5)', [org.id, name, lang, body, ids.it]);
  await run('insert into rad_link_codes(org_id, code, created_by) values ($1,$2,$3)', [org.id, newCode(), ids.it]);
  // a few invented patients of the centre itself, referred by phone by dentists who are not on the hub
  const own: [string, string, number, string, string, string, string, number][] = [
    ['سلوى عبد العظيم', 'female', 1984, '+201055501001', 'Dr. Magdy Soliman', 'Panoramic', 'booked', 250],
    ['مينا عادل', 'male', 1992, '+201155501002', 'Dr. Magdy Soliman', 'CBCT', 'booked', 1200],
    ['هالة رشدي', 'female', 1976, '+201255501003', 'Dr. Rania Helmy', 'Cephalometric', 'checked_in', 300],
    ['عماد الدسوقي', 'male', 1969, '+201055501004', 'Dr. Rania Helmy', 'Panoramic', 'booked', 250],
    ['جيهان مراد', 'female', 2001, '+201155501005', 'Dr. Sameh Aziz', 'Periapical', 'cancelled', 80],
    ['باسم فوزي', 'male', 1988, '+201255501006', 'Dr. Sameh Aziz', 'CBCT', 'checked_in', 1200],
  ];
  let n = 0;
  for (const [name, gender, year, phone, dentist, type, status, price] of own) {
    n++;
    const [pe] = await run('insert into persons(full_name, birth_date, gender, phone) values ($1,$2,$3,$4) returning id', [name, `${year}-0${1 + (n % 9)}-1${n}`, gender, phone]);
    const [p] = await run('insert into patients(org_id, branch_id, person_id, file_no, referral, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [org.id, branch.id, pe.id, n, 'Doctor referral', ids.reception]);
    await run(`insert into rad_referrals(org_id, branch_id, number, patient_id, dentist, dentist_phone, image_type, price, paid, status, booked_for, created_by, created_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, date_trunc('hour', now()) + ($11 || ' hours')::interval, $12, now() - ($13 || ' hours')::interval)`,
      [org.id, branch.id, n, p.id, dentist, '+2010555020' + String(10 + n), type, price, status === 'checked_in', status, String(n * 3), ids.reception, String(n * 5)]);
  }
  for (const [name, name_ar] of [['Rent', 'إيجار'], ['Equipment service', 'صيانة الأجهزة'], ['Supplies', 'مستلزمات']]) await run('insert into expense_categories(org_id, name, name_ar, created_by) values ($1,$2,$3,$4)', [org.id, name, name_ar, ids.it]);
  await run('insert into treasuries(org_id, branch_id, name, name_ar, kind, opening, created_by) values ($1,$2,$3,$4,$5,$6,$7)', [org.id, branch.id, 'Cash box', 'الخزنة النقدية', 'cash', 2000, ids.it]);
  return org.id as string;
}
