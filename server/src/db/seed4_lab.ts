/**
 * A sample dental lab that is its own organisation (type dental_lab): its own logins, its own branch, its products and production sample,
 * and a link code that a clinic types to link it. It holds no patients. Sample clinics reach it only through the lab link (lablink.ts).
 * Before 5 December 2026 the sample lab was the clinic "Delta Dental Clinic"; now Delta stays a clinic and the lab is "Delta Dental Lab".
 * Everything here is invented.
 */
import { hashPassword } from '../core/auth';
import { ALL_KEYS, DEFAULT_GROUPS } from '../core/permissions';
import { newCode } from '../modules/lablink';
import { seedLabSample } from './seed3';

export const LAB_DOMAIN = 'deltalab.test';
const has = (...prefixes: string[]) => ALL_KEYS.filter((k) => prefixes.some((p) => k === p || k.startsWith(p + '.')));
/** The permission groups this kind of organisation starts with (the sample data and the first run set up use the same list). */
export function labGroups(): Record<string, string[]> {
  return {
    IT: DEFAULT_GROUPS.IT,
    // runs the lab: production, prices and invoices to clinics, stock, expenses and money boxes, staff
    'Lab Manager': has('labprod', 'inventory', 'expenses', 'treasury', 'associates', 'tasks', 'attendance', 'analytics', 'logs.audit.view'),
    // works the cases on the board; no money, no settings
    Technician: has('labprod.view', 'labprod.manage', 'inventory.view', 'inventory.move', 'tasks', 'attendance.clock'),
  };
}

export async function seedDentalLab(c: any, password: string) {
  const run = (sql: string, params: any[] = []) => c.query(sql, params).then((r: any) => r.rows);
  const [org] = await run('insert into organisations(type, name, name_ar) values ($1,$2,$3) returning id', ['dental_lab', 'Delta Dental Lab', 'معمل دلتا للأسنان']);
  await run("select set_config('app.org_id', $1, true)", [org.id]);
  await run('insert into branches(org_id, name, name_ar, code) values ($1,$2,$3,$4) returning id', [org.id, 'Tanta workshop', 'ورشة طنطا', 'TLB']);
  const defs = labGroups();
  const groups: Record<string, string> = {};
  for (const [name, perms] of Object.entries(defs)) groups[name] = (await run('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [org.id, name, perms]))[0].id;
  const pw = hashPassword(password), ids: Record<string, string> = {};
  for (const [u, name, name_ar, group, job] of [
    ['it', 'Mona Adel', 'منى عادل', 'IT', 'System administrator'],
    ['manager', 'Ashraf Nabil', 'أشرف نبيل', 'Lab Manager', 'Lab manager'],
    ['tech.amr', 'Amr Fathy', 'عمرو فتحي', 'Technician', 'CAD/CAM technician'],
    ['tech.dina', 'Dina Hassan', 'دينا حسن', 'Technician', 'Ceramist'],
  ] as const) {
    const [usr] = await run('insert into users(email, name, name_ar, password_hash) values ($1,$2,$3,$4) returning id', [`${u}@${LAB_DOMAIN}`, name, name_ar, pw]);
    await run('insert into memberships(org_id, user_id, branch_ids, group_ids, is_doctor, job_title) values ($1,$2,$3,$4,$5,$6)', [org.id, usr.id, [], [groups[group]], false, job]);
    ids[u] = usr.id;
  }
  await run('insert into lab_link_codes(org_id, code, created_by) values ($1,$2,$3)', [org.id, newCode(), ids.it]);
  await seedLabSample(c, org.id, [ids['tech.amr'], ids['tech.dina']]);
  return org.id as string;
}
