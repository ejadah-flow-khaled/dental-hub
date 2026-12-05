/** Loads fake sample data only: 16,000 patients with Arabic names, 32,000 invoices, about 8,000 appointments. No real person appears here. */
import { ensureDatabase } from './embedded';
import { seedFaculty } from './seed4_fac';
import { pool } from './db';
import { migrate } from './migrate';
import { hashPassword } from '../core/auth';
import { DEFAULT_GROUPS } from '../core/permissions';
import { seedRest } from './seed2';
import { seedHub } from './seed3';
import { seedRadiologyCentre } from './seed4_rad';
import { seedDentalLab } from './seed4_lab';
import { seedTour } from './seed5_tour';
import { FILES_DIR } from '../modules/records.controller';
import * as fs from 'fs';

export const DEMO_PASSWORD = 'Demo@2026';
const PATIENTS = Number(process.env.SEED_PATIENTS || 16000);
const INVOICES = Number(process.env.SEED_INVOICES || 32000);

const MALE = ['أحمد', 'محمد', 'محمود', 'مصطفى', 'يوسف', 'عمر', 'كريم', 'خالد', 'طارق', 'حسن', 'إبراهيم', 'عبد الرحمن', 'هشام', 'شريف', 'وليد', 'ياسر', 'سامح', 'مروان', 'زياد', 'علي'];
const FEMALE = ['منى', 'سارة', 'هدى', 'ليلى', 'نور', 'مريم', 'فاطمة', 'ياسمين', 'دينا', 'رنا', 'سلمى', 'هبة', 'نهى', 'أميرة', 'إيمان', 'شيماء', 'ندى', 'ريم', 'جنى', 'ملك'];
const FATHER = ['السيد', 'محمود', 'إبراهيم', 'عبد الله', 'حسن', 'فاروق', 'مصطفى', 'طارق', 'سعيد', 'عادل', 'نبيل', 'جمال', 'رضا', 'صلاح', 'فتحي', 'كمال'];
const FAMILY = ['عبد الحميد', 'منصور', 'الشناوي', 'البدري', 'خليل', 'سليمان', 'النجار', 'عوض', 'الجمال', 'حجازي', 'الشريف', 'عثمان', 'رمضان', 'غنيم', 'الطحان', 'بدوي', 'زهران', 'الدسوقي', 'شاهين', 'عمارة', 'الصاوي', 'حمدي', 'فهمي', 'قنديل'];
const REFERRALS = ['WhatsApp inquiry', 'Google Ads', 'Facebook', 'Patient referral', 'Doctor referral', 'Walk in', 'Insurance', 'Corporate'];
const INSURERS = ['Nile Care', 'Delta Health', 'Pyramid Assurance'];
const arr = (a: string[]) => `array[${a.map((x) => `'${x.replace(/'/g, "''")}'`).join(',')}]`;
const pickSql = (a: string[]) => `(${arr(a)})[1 + floor(random() * ${a.length})::int]`;


export const PROCS: [string, string, string, string, string, string, number][] = [
  ['R01', 'Composite filling', 'حشو كومبوزيت', 'Restoration', 'surface', 'fill', 900], ['R02', 'Amalgam filling', 'حشو أملغم', 'Restoration', 'surface', 'fill', 700], ['R03', 'Glass ionomer filling', 'حشو جلاس أيونومر', 'Restoration', 'surface', 'fill', 600],
  ['R04', 'Inlay or onlay', 'إنلاي أو أونلاي', 'Restoration', 'surface', 'fill', 3500], ['R05', 'Core build up', 'بناء دعامة', 'Restoration', 'tooth', 'badge', 1200],
  ['E01', 'Root canal, single canal', 'علاج جذور قناة واحدة', 'Endo', 'tooth', 'endo', 1800], ['E02', 'Root canal, multi canal', 'علاج جذور متعدد القنوات', 'Endo', 'tooth', 'endo', 2800], ['E03', 'Root canal retreatment', 'إعادة علاج جذور', 'Endo', 'tooth', 'endo', 3500],
  ['E04', 'Pulpotomy', 'بتر لب', 'Endo', 'tooth', 'endo', 900], ['E05', 'Post and core', 'وتد ودعامة', 'Endo', 'tooth', 'endo', 1500],
  ['C01', 'Porcelain fused to metal crown', 'تاج بورسلين على معدن', 'Crown', 'tooth', 'crown', 3500], ['C02', 'Zirconia crown', 'تاج زيركون', 'Crown', 'tooth', 'crown', 5500], ['C03', 'E-max crown', 'تاج إي ماكس', 'Crown', 'tooth', 'crown', 6500], ['C04', 'Temporary crown', 'تاج مؤقت', 'Crown', 'tooth', 'crown', 500],
  ['P01', 'Bridge unit', 'وحدة جسر', 'Prosthesis', 'tooth', 'bridge', 3500], ['P02', 'Complete denture, one arch', 'طقم كامل لفك واحد', 'Prosthesis', 'mouth', 'badge', 6000], ['P03', 'Partial denture, acrylic', 'طقم جزئي أكريل', 'Prosthesis', 'mouth', 'badge', 3500], ['P04', 'Partial denture, chrome cobalt', 'طقم جزئي معدني', 'Prosthesis', 'mouth', 'badge', 7000],
  ['I01', 'Implant fixture', 'زراعة سن', 'Implantation', 'tooth', 'implant', 14000], ['I02', 'Implant abutment and crown', 'دعامة وتاج على زرعة', 'Implantation', 'tooth', 'crown', 8000], ['I03', 'Bone graft', 'ترقيع عظم', 'Implantation', 'tooth', 'badge', 6000], ['I04', 'Sinus lift', 'رفع جيب أنفي', 'Implantation', 'tooth', 'badge', 9000],
  ['PE01', 'Scaling and polishing', 'تنظيف جير وتلميع', 'Perio', 'mouth', 'badge', 800], ['PE02', 'Deep cleaning, one quadrant', 'تنظيف عميق لربع واحد', 'Perio', 'mouth', 'badge', 1200], ['PE03', 'Gingivectomy', 'قص لثة', 'Perio', 'tooth', 'badge', 900], ['PE04', 'Crown lengthening', 'تطويل تاج', 'Perio', 'tooth', 'badge', 2500],
  ['CO01', 'Porcelain veneer', 'فينير بورسلين', 'Cosmetics', 'tooth', 'veneer', 6000], ['CO02', 'Composite veneer', 'فينير كومبوزيت', 'Cosmetics', 'tooth', 'veneer', 2500], ['CO03', 'Whitening in clinic', 'تبييض بالعيادة', 'Cosmetics', 'mouth', 'badge', 3500],
  ['S01', 'Simple extraction', 'خلع عادي', 'Surgery', 'tooth', 'extract', 600], ['S02', 'Surgical extraction', 'خلع جراحي', 'Surgery', 'tooth', 'extract', 1500], ['S03', 'Impacted wisdom tooth removal', 'خلع ضرس عقل مدفون', 'Surgery', 'tooth', 'extract', 3000], ['S04', 'Apicectomy', 'قطع ذروة الجذر', 'Surgery', 'tooth', 'badge', 3500],
  ['O01', 'Metal braces, both arches', 'تقويم معدني للفكين', 'Orthodontics', 'mouth', 'badge', 25000], ['O02', 'Clear aligners, full case', 'تقويم شفاف حالة كاملة', 'Orthodontics', 'mouth', 'badge', 45000], ['O03', 'Retainer', 'مثبت تقويم', 'Orthodontics', 'mouth', 'badge', 2000], ['O04', 'Ortho follow up visit', 'زيارة متابعة تقويم', 'Orthodontics', 'mouth', 'badge', 500],
  ['D01', 'Examination', 'كشف', 'Diagnosis', 'mouth', 'badge', 300], ['D02', 'Periapical X-ray', 'أشعة صغيرة', 'Diagnosis', 'tooth', 'badge', 150], ['D03', 'Panoramic X-ray', 'أشعة بانوراما', 'Diagnosis', 'mouth', 'badge', 400], ['D04', 'CBCT scan', 'أشعة مقطعية', 'Diagnosis', 'mouth', 'badge', 1500],
  ['K01', 'Stainless steel crown', 'تاج ستانلس للأطفال', 'Pedo', 'tooth', 'crown', 1200], ['K02', 'Fissure sealant', 'سد شقوق', 'Pedo', 'surface', 'fill', 400], ['K03', 'Space maintainer', 'حافظ مسافة', 'Pedo', 'tooth', 'badge', 1500], ['K04', 'Fluoride application', 'تطبيق فلورايد', 'Pedo', 'mouth', 'badge', 400],
  ['W01', 'Existing filling', 'حشو قديم', 'Old work', 'surface', 'fill', 0], ['W02', 'Existing crown', 'تاج قديم', 'Old work', 'tooth', 'crown', 0], ['W03', 'Existing root canal', 'علاج جذور قديم', 'Old work', 'tooth', 'endo', 0], ['W04', 'Existing implant', 'زرعة قديمة', 'Old work', 'tooth', 'implant', 0], ['W05', 'Tooth extracted earlier', 'سن مخلوع سابقاً', 'Old work', 'tooth', 'extract', 0],
];
/** Visit types every organisation that books patients starts with (also used by the first run set up). */
export const VISIT_TYPES: [string, string, string, number][] = [['Check up', 'كشف', 'grey', 30], ['Root canal', 'علاج جذور', 'blue', 60], ['Filling', 'حشو', 'grey', 30], ['Implant', 'زراعة', 'green', 60], ['Ortho follow up', 'متابعة تقويم', 'purple', 30], ['Crown fitting', 'تركيب تاج', 'amber', 30], ['Extraction', 'خلع', 'red', 30], ['Scaling', 'تنظيف جير', 'teal', 30]];
export const CONDITIONS: [string, string, string][] = [['Caries', 'تسوس', 'fill'], ['Missing', 'مفقود', 'missing'], ['Fracture', 'كسر', 'fracture'], ['Impacted', 'مدفون', 'badge'], ['Mobility', 'حركة', 'badge'], ['Abscess', 'خراج', 'badge'], ['Root remnant', 'بقايا جذر', 'badge'], ['Erosion', 'تآكل', 'badge'], ['Discoloration', 'تغير لون', 'badge'], ['Sensitivity', 'حساسية', 'badge']];
const TEETH = '{18,17,16,15,14,13,12,11,21,22,23,24,25,26,27,28,48,47,46,45,44,43,42,41,31,32,33,34,35,36,37,38}';

async function seedPhase2(c: any, orgId: string, doctorIds: string[]) {
  for (const [code, name, name_ar, category, scope, glyph, price] of PROCS)
    await c.query('insert into procedures(org_id, code, name, name_ar, category, scope, glyph, price, insurance_covered) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [orgId, code, name, name_ar, category, scope, glyph, price, ['Restoration', 'Endo', 'Surgery', 'Diagnosis', 'Perio'].includes(category)]);
  for (const [name, name_ar, glyph] of CONDITIONS) await c.query('insert into conditions(org_id, name, name_ar, glyph) values ($1,$2,$3,$4)', [orgId, name, name_ar, glyph]);
  for (const [name, pct, def] of [['Standard', 100, true], ['Insurance', 80, false], ['VIP', 120, false]] as const) {
    const { rows: [pl] } = await c.query('insert into price_lists(org_id, name, is_default) values ($1,$2,$3) returning id', [orgId, name, def]);
    await c.query('insert into price_list_items(org_id, price_list_id, procedure_id, price) select $1, $2, id, round(price * $3 / 100) from procedures', [orgId, pl.id, pct]);
  }
  // One completed procedure behind every past invoice, one invoice line, and one payment for the paid part.
  await c.query('drop table if exists seed_ops; drop table if exists seed_pay');
  await c.query(`create temp table seed_ops on commit drop as
    with pr as (select p.*, row_number() over (order by p.code) as rn, count(*) over () as cnt from procedures p where p.price > 0),
         inv as materialized (select i.*, random() as r, random() as r2, random() as r3, random() as r4 from invoices i)
    select inv.id as invoice_id, gen_random_uuid() as op_id, inv.branch_id, inv.patient_id, inv.issued_at, inv.total, inv.paid, pr.id as procedure_id, pr.name, pr.name_ar, pr.scope,
           case when pr.scope = 'mouth' then null else ('${TEETH}'::smallint[])[1 + floor(inv.r2 * 32)::int] end as tooth,
           case when pr.scope = 'surface' then (array['{O}', '{M,O}', '{D,O}', '{M,O,D}', '{B}'])[1 + floor(inv.r3 * 5)::int]::text[] else '{}'::text[] end as surfaces,
           ($1::uuid[])[1 + floor(inv.r4 * $2)::int] as doctor_id, inv.r
      from inv join pr on pr.rn = 1 + floor(inv.r * pr.cnt)::int`, [doctorIds, doctorIds.length]);
  await c.query('create index on seed_ops (invoice_id); analyze seed_ops');
  await c.query(`insert into operations(id, org_id, branch_id, patient_id, procedure_id, tooth, surfaces, doctor_id, price, status, invoice_id, completed_at, created_at, updated_at)
    select op_id, $1, branch_id, patient_id, procedure_id, tooth, surfaces, doctor_id, total, 'completed', invoice_id, issued_at, issued_at, issued_at from seed_ops`, [orgId]);
  await c.query(`insert into invoice_lines(org_id, invoice_id, operation_id, description, description_ar, tooth, qty, unit_price, total) select $1, invoice_id, op_id, name, name_ar, tooth, 1, total, total from seed_ops`, [orgId]);
  await c.query(`update invoices i set doctor_id = s.doctor_id from seed_ops s where s.invoice_id = i.id`);
  await c.query(`create temp table seed_pay on commit drop as select gen_random_uuid() as pay_id, row_number() over (order by issued_at) as number, * from seed_ops where paid > 0`);
  await c.query(`insert into payments(id, org_id, branch_id, patient_id, number, received_at, amount, method, created_at)
    select pay_id, $1, branch_id, patient_id, number, issued_at + interval '5 minutes', paid, case when r < 0.7 then 'cash' when r < 0.9 then 'card' else 'bank_transfer' end, issued_at from seed_pay`, [orgId]);
  await c.query(`insert into payment_allocations(org_id, payment_id, invoice_id, amount) select $1, pay_id, invoice_id, paid from seed_pay`, [orgId]);
  // Patients in the chair today get a small treatment plan and a few conditions, so the chart has something to show.
  await c.query(`insert into operations(org_id, branch_id, patient_id, procedure_id, tooth, surfaces, doctor_id, price, status, appointment_id)
    select $1, ap.branch_id, ap.patient_id, pr.id, t.tooth, case when pr.scope = 'surface' then array['O','D'] else '{}'::text[] end, ap.doctor_id, pr.price, t.status, ap.id
      from (select distinct on (patient_id) * from appointments where starts_at::date = current_date and patient_id is not null and status in ('checked_in','in_progress','confirmed','completed') order by patient_id) ap
      cross join (values (16, 'E02', 'in_progress'), (16, 'C02', 'planned'), (26, 'R01', 'planned'), (36, 'I01', 'planned'), (11, 'CO01', 'planned'), (47, 'W01', 'completed'), (48, 'S03', 'planned')) as t(tooth, code, status)
      join procedures pr on pr.code = t.code`, [orgId]);
  await c.query(`insert into tooth_conditions(org_id, patient_id, tooth, surfaces, condition_id)
    select $1, ap.patient_id, t.tooth, t.surfaces::text[], c.id
      from (select distinct patient_id from appointments where starts_at::date = current_date and patient_id is not null and status in ('checked_in','in_progress','confirmed','completed')) ap
      cross join (values (26, '{O,D}', 'Caries'), (36, '{}', 'Missing'), (48, '{}', 'Impacted'), (21, '{}', 'Fracture')) as t(tooth, surfaces, name)
      join conditions c on c.name = t.name`, [orgId]);
}

async function seedOrg(c: any, o: { type: string; name: string; name_ar: string; domain: string; patients: number; invoices: number; branches: [string, string, string][] }) {
  const { rows: [org] } = await c.query('insert into organisations(type, name, name_ar) values ($1,$2,$3) returning id', [o.type, o.name, o.name_ar]);
  await c.query("select set_config('app.org_id', $1, true)", [org.id]);
  const branchIds: string[] = [];
  for (const [name, name_ar, code] of o.branches) branchIds.push((await c.query('insert into branches(org_id, name, name_ar, code) values ($1,$2,$3,$4) returning id', [org.id, name, name_ar, code])).rows[0].id);
  const groups: Record<string, string> = {};
  for (const [name, perms] of Object.entries(DEFAULT_GROUPS)) groups[name] = (await c.query('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [org.id, name, perms])).rows[0].id;
  const pw = hashPassword(DEMO_PASSWORD);
  const people: [string, string, string, string, string[], boolean, string][] = [
    ['it', 'Laila Samir', 'ليلى سمير', 'IT', [], false, 'System administrator'],
    ['manager', 'Tarek Mansour', 'طارق منصور', 'Branch Manager', [branchIds[0]], false, 'Branch manager'],
    ['reception', 'Mona Adel', 'منى عادل', 'CRM Specialist', [branchIds[0]], false, 'Reception'],
    ['accounts', 'Sherif Nabil', 'شريف نبيل', 'Accountant', [], false, 'Accountant'],
    ['viewer', 'Dina Fouad', 'دينا فؤاد', 'Viewer', [], false, 'Observer'],
    ['dr.hany', 'Dr. Hany Fathy', 'د. هاني فتحي', 'Doctor', [], true, 'Endodontist and implantologist'],
    ['dr.nour', 'Dr. Nour Adel', 'د. نور عادل', 'Doctor', [], true, 'Orthodontist'],
    ['dr.salma', 'Dr. Salma Hegazy', 'د. سلمى حجازي', 'Doctor', [], true, 'General dentist'],
  ];
  const doctorIds: string[] = [];
  for (const [u, name, name_ar, group, br, isDoc, job] of people) {
    const { rows: [usr] } = await c.query('insert into users(email, name, name_ar, password_hash) values ($1,$2,$3,$4) returning id', [`${u}@${o.domain}`, name, name_ar, pw]);
    await c.query('insert into memberships(org_id, user_id, branch_ids, group_ids, is_doctor, job_title) values ($1,$2,$3,$4,$5,$6)', [org.id, usr.id, br, [groups[group]], isDoc, job]);
    if (isDoc) doctorIds.push(usr.id);
  }
  const rooms = [['Endo 1', 'علاج جذور 1', 'Endodontics'], ['Ortho 2', 'تقويم 2', 'Orthodontics'], ['Implant 1', 'زراعة 1', 'Implantology'], ['General 3', 'عام 3', 'General'], ['Pedo 1', 'أطفال 1', 'Pedodontics'], ['Surgery 1', 'جراحة 1', 'Surgery']];
  for (const b of branchIds) for (let i = 0; i < rooms.length; i++) await c.query('insert into rooms(org_id, branch_id, name, name_ar, specialty, sort) values ($1,$2,$3,$4,$5,$6)', [org.id, b, rooms[i][0], rooms[i][1], rooms[i][2], i]);
  const vts = VISIT_TYPES;
  for (const [n, na, col, min] of vts) await c.query('insert into visit_types(org_id, name, name_ar, color, minutes) values ($1,$2,$3,$4,$5)', [org.id, n, na, col, min]);

  // Persons and patient files, generated inside the database for speed.
  await c.query('drop table if exists seed_p');
  await c.query(`create temp table seed_p on commit drop as
    select g as n, gen_random_uuid() as person_id, gen_random_uuid() as patient_id, (random() < 0.48) as male, random() as r1, random() as r2, random() as r3
      from generate_series(1, $1) g`, [o.patients]);
  await c.query(`insert into persons(id, full_name, birth_date, gender, phone, created_at)
    select person_id,
           (case when male then ${pickSql(MALE)} else ${pickSql(FEMALE)} end) || ' ' || ${pickSql(FATHER)} || ' ' || ${pickSql(FAMILY)},
           (current_date - (365 * 4 + floor(r1 * 365 * 70))::int), case when male then 'male' else 'female' end,
           '+201' || (array['0','1','2','5'])[1 + floor(r2 * 4)::int] || lpad(floor(random() * 100000000)::bigint::text, 8, '0'),
           now() - (r3 * interval '1095 days')
      from seed_p`);
  await c.query(`insert into patients(id, org_id, branch_id, person_id, file_no, assigned_doctor_id, referral, insurance_company, tags, medical_alert, created_at, updated_at)
    select patient_id, $1, ($2::uuid[])[1 + (n % $3)], person_id, n, ($4::uuid[])[1 + floor(r1 * $5)::int],
           ${pickSql(REFERRALS)}, case when r2 < 0.18 then ${pickSql(INSURERS)} end,
           case when (n % 25) = 3 then array['VIP'] when (n % 9) = 4 then array['Recall'] else '{}'::text[] end,
           case when r1 < 0.03 then 'Penicillin allergy' when r1 < 0.05 then 'Diabetic' when r1 < 0.06 then 'On blood thinners' end,
           now() - (r3 * interval '1095 days'), now() - (r3 * interval '1095 days')
      from seed_p`, [org.id, branchIds, branchIds.length, doctorIds, doctorIds.length]);
  // Invoices: about two per patient. 85% paid in full, 10% part paid, 5% unpaid.
  await c.query(`insert into invoices(org_id, branch_id, patient_id, number, issued_at, total, paid)
    select $1, p.branch_id, p.id, g, greatest(p.created_at, now() - (random() * interval '700 days')), t.total,
           case when t.r < 0.85 then t.total when t.r < 0.95 then round(t.total * (0.2 + random() * 0.6) / 50) * 50 else 0 end
      from generate_series(1, $2) g
      join seed_p s on s.n = 1 + (g * 7919) % $3
      join patients p on p.id = s.patient_id
      cross join lateral (select (300 + floor(random() * 94) * 100)::numeric as total, random() as r where g > 0) t`, [org.id, o.invoices, o.patients]);
  // Appointments: 90 days back, 14 days ahead, one in three half hour slots per room, 09:00 to 20:00. Distinct slots, so no room clashes.
  await c.query(`insert into appointments(org_id, branch_id, patient_id, doctor_id, room_id, visit_type_id, starts_at, ends_at, status)
    select $1, r.branch_id, pt.id, ($2::uuid[])[1 + floor(random() * $3)::int], r.id, vt.id, ts, ts + interval '30 minutes',
           case when d < 0 then (case when st < 0.8 then 'completed' when st < 0.88 then 'canceled' when st < 0.95 then 'no_show' else 'open' end)
                when d > 0 then (case when st < 0.5 then 'confirmed' else 'open' end)
                when ts < ref - interval '45 minutes' then (case when st < 0.85 then 'completed' when st < 0.93 then 'no_show' else 'canceled' end)
                when ts < ref - interval '10 minutes' then (case when st < 0.6 then 'in_progress' else 'delayed' end)
                when ts < ref + interval '40 minutes' then (case when st < 0.6 then 'checked_in' else 'confirmed' end)
                else (case when st < 0.55 then 'confirmed' when st < 0.92 then 'open' else 'waiting_list' end) end
      from generate_series(-90, 14) d
      cross join rooms r
      cross join generate_series(0, 21) slot
      cross join lateral (select random() as x, random() as st, random() as pick, (case when extract(hour from now()) between 9 and 19 then now() else current_date + interval '13 hours' end) as ref, (((current_date + d)::timestamp + interval '9 hours' + slot * interval '30 minutes') at time zone 'Africa/Cairo') as ts where d is not null and slot is not null and r.id is not null) z
      cross join lateral (select p.id from patients p where p.branch_id = r.branch_id offset floor(z.pick * ($4::int / $5::int - 1))::int limit 1) pt
      cross join lateral (select v.id from visit_types v order by md5(v.id::text || z.x::text) limit 1) vt
     where z.x * 3 < 1 and extract(dow from current_date + d) <> 5`, [org.id, doctorIds, doctorIds.length, o.patients, branchIds.length]);
  // Running totals on each patient file, so the patient list never has to add up invoices.
  await c.query(`update patients p set total_paid = s.paid, balance = s.remaining from (select patient_id, sum(paid) as paid, sum(total - paid) as remaining from invoices group by patient_id) s where s.patient_id = p.id`);
  // Today's money for the dashboard panel.
  await c.query(`insert into invoices(org_id, branch_id, patient_id, number, issued_at, total, paid)
    select $1, ap.branch_id, ap.patient_id, $2 + row_number() over (), ap.ends_at, (500 + floor(random() * 40) * 100), 0
      from appointments ap where ap.status = 'completed' and ap.starts_at::date = current_date and ap.patient_id is not null`, [org.id, o.invoices]);
  await c.query(`update invoices set paid = case when random() < 0.5 then total when random() < 0.6 then round(total * 0.6 / 50) * 50 else 0 end where number > $1`, [o.invoices]);
  await c.query(`update patients p set total_paid = s.paid, balance = s.remaining from (select patient_id, sum(paid) as paid, sum(total - paid) as remaining from invoices where patient_id in (select patient_id from invoices where number > $1) group by patient_id) s where s.patient_id = p.id`, [o.invoices]);
  await seedPhase2(c, org.id, doctorIds);
  await seedRest(c, org.id, branchIds, doctorIds, o.patients > 1000);
  await seedHub(c, org.id, doctorIds);
  return org.id;
}

export async function seed() {
  await migrate();
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('app.org_id', '', true)");
    const existing = await c.query("select 1 from organisations limit 1");
    if (existing.rows.length && process.env.SEED_FORCE !== '1') { console.log('Data already exists. Run with SEED_FORCE=1 to wipe and reload.'); await c.query('rollback'); return; }
    await c.query('truncate organisations, users, persons, audit_log cascade');
    fs.rmSync(FILES_DIR, { recursive: true, force: true });   // sample pictures are drawn again below
    await c.query('select setseed(0.42)');
    const smilePoint = await seedOrg(c, { type: 'clinic_chain', name: 'Smile Point Clinics', name_ar: 'عيادات سمايل بوينت', domain: 'smilepoint.test', patients: PATIENTS, invoices: INVOICES, branches: [['Maadi branch', 'فرع المعادي', 'MAA'], ['Nasr City branch', 'فرع مدينة نصر', 'NSR']] });
    // A second, small organisation proves that one organisation can never read another's data.
    await seedOrg(c, { type: 'clinic', name: 'Delta Dental Clinic', name_ar: 'عيادة دلتا للأسنان', domain: 'deltadental.test', patients: 60, invoices: 90, branches: [['Tanta branch', 'فرع طنطا', 'TNT']] });
    await seedDentalLab(c, DEMO_PASSWORD);   // a dental lab as its own organisation, with its own logins (seed4_lab.ts); Delta stays a clinic
    await seedRadiologyCentre(c, DEMO_PASSWORD);   // a radiology centre as its own organisation, with its own logins (seed4_rad.ts)
    await seedFaculty(c, DEMO_PASSWORD);   // a dental faculty as its own organisation (seed4_fac.ts)
    // the demo tour: one patient of the sample clinic with every record the seven steps of the Tour button open (seed5_tour.ts, docs/DEMO-TOUR.md)
    const tour = await seedTour(c, smilePoint, DEMO_PASSWORD);
    if (tour) { const left = Object.entries(tour.parts).filter(([, ok]) => !ok).map(([k]) => k); console.log(`Demo tour ready${left.length ? `, without: ${left.join(', ')} (their sample files are not installed)` : ''}.`); }
    await c.query('commit');
    console.log(`Seeded. Log in as it@smilepoint.test with password ${DEMO_PASSWORD}`);
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
  await pool.query('analyze');
}
if (require.main === module) ensureDatabase().then(async (stop) => { await seed(); await pool.end(); if (stop) await stop(); }).catch((e) => { console.error(e); process.exit(1); });
