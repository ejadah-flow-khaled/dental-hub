/** Fake sample data for imaging, clinical records, labs, expenses, treasury, stock, CRM, messages, insurance approvals, tasks, attendance and salaries. */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { FILES_DIR } from '../modules/records.controller';

// ---------- sample pictures: real, licensed radiographs and a real 3D anatomy model. Every file is listed in SOURCES.md with its source and licence.
export const MEDIA_DIR = path.resolve(__dirname, '..', '..', 'sample-media');
const list = (dir: string) => (fs.existsSync(path.join(MEDIA_DIR, dir)) ? fs.readdirSync(path.join(MEDIA_DIR, dir)).filter((f) => !f.startsWith('.')).sort().map((f) => path.join(dir, f)) : []);
export const PORTRAIT = 'photos/portrait-astronaut.jpg';
const CREDIT = { pano: 'Sample radiograph, CC BY 4.0: Annotated OPG Dataset, Khurshid et al., Mendeley Data 2025', pa: 'Sample radiograph, CC BY 4.0: Intraoral Radiographic Database, Torres Mendez et al., Mendeley Data', atlas: 'Reference 3D model from the BodyParts3D atlas, CC BY 4.0. Not a scan of a patient', portrait: 'Sample portrait, public domain: NASA portrait of astronaut Eileen Collins, taken from the scikit-image package (astronaut.png). Not a patient' };

/** Expense categories and money boxes every organisation starts with (also used by the first run set up). */
export const EXPENSE_CATEGORIES: [string, string][] = [['Rent', 'الإيجار'], ['Salaries', 'المرتبات'], ['Lab fees', 'أتعاب المعامل'], ['Dental supplies', 'مستلزمات طبية'], ['Electricity and water', 'كهرباء ومياه'], ['Marketing', 'تسويق'], ['Maintenance', 'صيانة'], ['Internet and phones', 'إنترنت وتليفونات'], ['Cleaning', 'نظافة'], ['Other', 'أخرى']];
export const TREASURY_BOXES: [string, string, 'cash' | 'bank' | 'wallet'][] = [['Cash box', 'خزينة نقدية', 'cash'], ['Bank account', 'حساب البنك', 'bank'], ['Mobile wallet', 'محفظة إلكترونية', 'wallet']];
export const TEMPLATES: [string, string, string, string][] = [
  ['تذكير بالميعاد', 'appointment_reminder', 'ar', 'أهلاً {first_name}، بنفكرك بميعادك في {clinic} ({branch}) يوم {day} {date} الساعة {time} مع {doctor}. لو محتاج تغير الميعاد رد علينا هنا.'],
  ['Appointment reminder', 'appointment_reminder', 'en', 'Hello {first_name}, this is a reminder of your visit at {clinic} on {date} at {time} with {doctor}. Reply here if you need to change it.'],
  ['تأكيد ميعاد النهارده', 'appointment_confirmation', 'ar', 'أهلاً {first_name}، ميعادك النهارده في {clinic} الساعة {time} مع {doctor}. من فضلك أكد حضورك.'],
  ['تهنئة عيد ميلاد', 'birthday', 'ar', 'كل سنة وأنت طيب يا {first_name}. أسرة {clinic} بتتمنالك سنة كلها ابتسامة.'],
  ['كشف دوري', 'recall', 'ar', 'أهلاً {first_name}، عدى أكتر من 6 شهور على آخر زيارة ليك في {clinic}. نحجزلك ميعاد كشف وتنظيف؟'],
  ['رصيد مستحق', 'balance', 'ar', 'أهلاً {first_name}، عندك رصيد مستحق {balance} جنيه في {clinic}. تقدر تسدد في أي فرع أو تكلمنا لو محتاج تفاصيل.'],
  ['متابعة عميل', 'lead_follow_up', 'ar', 'أهلاً {first_name}، معاك {clinic}. حبينا نطمن لو لسه مهتم بـ {interest} ونحجزلك ميعاد استشارة.'],
];
const ITEMS: [string, string, string, string, number, number][] = [
  ['Latex gloves M', 'قفازات لاتكس وسط', 'Disposables', 'box', 12, 220], ['Nitrile gloves L', 'قفازات نيتريل كبير', 'Disposables', 'box', 8, 290], ['Face masks', 'كمامات', 'Disposables', 'box', 10, 95], ['Saliva ejectors', 'شفاطات لعاب', 'Disposables', 'pack', 10, 80],
  ['Patient bibs', 'مرايل مرضى', 'Disposables', 'pack', 8, 110], ['Cotton rolls', 'قطن رول', 'Disposables', 'pack', 12, 60], ['Anesthetic carpules 2%', 'أمبولات بنج 2%', 'Anesthesia', 'box', 6, 850], ['Short needles 30G', 'سنون بنج قصيرة', 'Anesthesia', 'box', 5, 240],
  ['Composite A2', 'كومبوزيت A2', 'Restorative', 'syringe', 6, 620], ['Composite A3', 'كومبوزيت A3', 'Restorative', 'syringe', 6, 620], ['Bonding agent', 'بوند', 'Restorative', 'bottle', 3, 980], ['Etching gel', 'حمض إتش', 'Restorative', 'syringe', 5, 150],
  ['Glass ionomer', 'جلاس أيونومر', 'Restorative', 'kit', 3, 1150], ['Matrix bands', 'ماتركس', 'Restorative', 'pack', 4, 180], ['K files 25mm', 'مبارد K', 'Endodontics', 'pack', 8, 160], ['Rotary files', 'مبارد روتاري', 'Endodontics', 'pack', 5, 1400],
  ['Gutta percha points', 'أقماع جوتا بركا', 'Endodontics', 'box', 5, 190], ['Sodium hypochlorite', 'هيبوكلوريت الصوديوم', 'Endodontics', 'bottle', 4, 70], ['Root canal sealer', 'سيلر', 'Endodontics', 'kit', 2, 900], ['Paper points', 'أقماع ورق', 'Endodontics', 'box', 5, 120],
  ['Alginate', 'ألجينات', 'Impression', 'bag', 5, 210], ['Silicone putty', 'سيليكون بوتي', 'Impression', 'kit', 3, 1350], ['Impression trays', 'طوابع', 'Impression', 'pack', 4, 260], ['Temporary crown material', 'مادة تيجان مؤقتة', 'Prosthetic', 'kit', 2, 1500],
  ['Temporary cement', 'أسمنت مؤقت', 'Prosthetic', 'kit', 3, 420], ['Resin cement', 'أسمنت راتنجي', 'Prosthetic', 'kit', 2, 1750], ['Implant fixture 4.0x10', 'زرعة 4.0×10', 'Implant', 'piece', 4, 4200], ['Implant fixture 3.5x11.5', 'زرعة 3.5×11.5', 'Implant', 'piece', 4, 4200],
  ['Healing abutments', 'هيلينج أباتمنت', 'Implant', 'piece', 6, 650], ['Bone graft 0.5g', 'عظم صناعي 0.5 جم', 'Implant', 'vial', 3, 2600], ['Sutures 4-0', 'خيوط جراحية 4-0', 'Surgery', 'box', 3, 540], ['Scalpel blades 15', 'شفرات مشرط 15', 'Surgery', 'box', 3, 150],
  ['Sterilization pouches', 'أكياس تعقيم', 'Sterilization', 'box', 8, 190], ['Surface disinfectant', 'مطهر أسطح', 'Sterilization', 'bottle', 6, 130], ['Prophy paste', 'معجون تلميع', 'Hygiene', 'jar', 4, 170], ['Fluoride varnish', 'ورنيش فلورايد', 'Hygiene', 'pack', 3, 760],
  ['Orthodontic brackets set', 'طقم براكتس تقويم', 'Orthodontics', 'set', 5, 1250], ['Arch wires NiTi', 'أسلاك تقويم NiTi', 'Orthodontics', 'pack', 6, 310], ['Elastic ligatures', 'أستك تقويم', 'Orthodontics', 'pack', 6, 85], ['Whitening gel', 'جل تبييض', 'Cosmetic', 'kit', 3, 1900],
];
const DRUGS = [['Amoxicillin 500 mg', '1 capsule', 'every 8 hours', 5], ['Ibuprofen 400 mg', '1 tablet', 'every 8 hours after food', 3], ['Metronidazole 500 mg', '1 tablet', 'every 8 hours', 5], ['Paracetamol 500 mg', '1 tablet', 'when needed', 3], ['Chlorhexidine mouthwash', '10 ml', 'twice a day', 7]];

export async function seedRest(c: any, orgId: string, branchIds: string[], doctorIds: string[], big: boolean) {
  const run = (sql: string, params: any[] = []) => c.query(sql, params).then((r: any) => r.rows);
  const [{ id: itId }] = await run(`select u.id from users u join memberships m on m.user_id = u.id where m.org_id = $1 and u.email like 'it@%' limit 1`, [orgId]);
  const users: any[] = await run('select u.id, m.is_doctor from users u join memberships m on m.user_id = u.id where m.org_id = $1', [orgId]);
  const LEADS = big ? 5200 : 60, LABS = big ? 2600 : 40, EXPENSES = big ? 1400 : 40;

  // associates
  const assoc: [string, string, string][] = [['lab', 'Nile Dental Lab', 'معمل النيل للأسنان'], ['lab', 'Precision Ceramics Lab', 'معمل بريسيجن سيراميكس'], ['lab', 'Cairo Digital Lab', 'معمل القاهرة الرقمي'], ['lab', 'Smile Art Lab', 'معمل سمايل آرت'],
    ['supplier', 'Delta Dental Supplies', 'دلتا للمستلزمات الطبية'], ['supplier', 'Pharaoh Medical Trade', 'فرعون للتجارة الطبية'], ['supplier', 'Implant House Egypt', 'إمبلانت هاوس مصر'], ['supplier', 'Ortho Line', 'أورثو لاين'], ['supplier', 'Clean Steri Co', 'كلين ستيري'],
    ['insurance', 'Nile Care', 'نايل كير'], ['insurance', 'Delta Health', 'دلتا هيلث'], ['insurance', 'Pyramid Assurance', 'بيراميد للتأمين'], ['doctor', 'Dr. Karim Lotfy (referring)', 'د. كريم لطفي (محوِّل)'], ['doctor', 'Dr. Heba Aziz (referring)', 'د. هبة عزيز (محوِّلة)'], ['other', 'Building owner', 'مالك العقار']];
  for (const [kind, name, name_ar] of assoc) await run(`insert into associates(org_id, kind, name, name_ar, phone, contact, created_by) values ($1,$2,$3,$4,$5,$6,$7)`, [orgId, kind, name, name_ar, '+2010' + String(10000000 + Math.floor(Math.random() * 89999999)), 'Sample contact', itId]);
  const cats = EXPENSE_CATEGORIES;
  for (const [n, ar] of cats) await run('insert into expense_categories(org_id, name, name_ar, created_by) values ($1,$2,$3,$4)', [orgId, n, ar, itId]);

  // treasury boxes, then every past patient payment lands in its box
  const openings: Record<string, number> = { cash: 5000, bank: 50000, wallet: 0 };   // sample opening amounts only
  for (const b of branchIds) for (const [name, ar, kind, opening] of TREASURY_BOXES.map(([n, x, k]) => [n, x, k, openings[k]] as const))
    await run('insert into treasuries(org_id, branch_id, name, name_ar, kind, opening, created_by) values ($1,$2,$3,$4,$5,$6,$7)', [orgId, b, name, ar, kind, opening, itId]);
  await run(`insert into treasury_moves(org_id, branch_id, treasury_id, amount, kind, ref_id, note, moved_at, created_by)
    select $1::uuid, pay.branch_id, t.id, pay.amount, 'patient_payment', pay.id, 'Payment ' || pay.number, pay.received_at, pay.created_by from payments pay
    join treasuries t on t.branch_id = pay.branch_id and t.kind = case pay.method when 'cash' then 'cash' when 'wallet' then 'wallet' else 'bank' end where pay.deleted_at is null`, [orgId]);

  // expenses over the last year, most of them paid
  await run(`insert into expenses(org_id, branch_id, number, category_id, associate_id, title, amount, paid, spent_on, due_on, created_by)
    select $1::uuid, ($2::uuid[])[1 + (g % $3)], g, cat.id, case when cat.name = 'Dental supplies' then (select id from associates where kind = 'supplier' order by md5(g::text) limit 1) when cat.name = 'Rent' then (select id from associates where kind = 'other' limit 1) end,
      cat.name || ' ' || to_char(current_date - (g % 360), 'Mon YYYY'), amt, case when g % 9 = 0 and g % 360 < 45 then 0 when g % 7 = 0 and g % 360 < 60 then round(amt / 2) else amt end, current_date - (g % 360), current_date - (g % 360) + 14, $4
    from generate_series(1, $5::int) g cross join lateral (select id, name from expense_categories where name not in ('Salaries','Lab fees') order by md5(g::text || name) limit 1) cat
    cross join lateral (select (case cat.name when 'Rent' then 45000 when 'Dental supplies' then 6000 + (g % 14) * 900 when 'Marketing' then 8000 + (g % 5) * 2500 else 800 + (g % 12) * 350 end)::numeric as amt) a`, [orgId, branchIds, branchIds.length, itId, EXPENSES]);
  await run(`insert into expense_payments(org_id, branch_id, expense_id, treasury_id, amount, paid_on, created_by) select $1::uuid, e.branch_id, e.id, t.id, e.paid, e.spent_on, $2 from expenses e join treasuries t on t.branch_id = e.branch_id and t.kind = case when e.amount > 5000 then 'bank' else 'cash' end where e.paid > 0`, [orgId, itId]);
  await run(`insert into treasury_moves(org_id, branch_id, treasury_id, amount, kind, ref_id, note, moved_at, created_by) select $1::uuid, p.branch_id, p.treasury_id, -p.amount, 'expense_payment', p.id, 'Expense ' || e.number || ': ' || e.title, p.paid_on::timestamptz + interval '15 hours', $2 from expense_payments p join expenses e on e.id = p.expense_id`, [orgId, itId]);
  // cash that piled up is moved to the bank, so the cash boxes hold a believable amount
  await run(`insert into treasury_moves(org_id, branch_id, treasury_id, amount, kind, note, moved_at, created_by)
    select $1::uuid, t.branch_id, x.id, x.amt, 'transfer', 'Cash deposited to the bank', now() - interval '1 day', $2 from treasuries t
    join lateral (select t.opening + coalesce(sum(m.amount), 0) - 18500 as extra from treasury_moves m where m.treasury_id = t.id) s on true
    join treasuries bank on bank.branch_id = t.branch_id and bank.kind = 'bank' cross join lateral (values (t.id, -s.extra), (bank.id, s.extra)) as x(id, amt) where t.kind = 'cash' and s.extra > 0`, [orgId, itId]);

  await run(`insert into treasury_moves(org_id, branch_id, treasury_id, amount, kind, note, moved_at, created_by) select $1::uuid, t.branch_id, t.id, -(s.bal - 420000), 'withdrawal', 'Transferred to the owners account', now() - interval '2 days', $2::uuid from treasuries t
    join lateral (select t.opening + coalesce(sum(m.amount), 0) as bal from treasury_moves m where m.treasury_id = t.id) s on true where t.kind = 'bank' and s.bal > 420000`, [orgId, itId]);

  // lab orders
  const labItems = ['Zirconia crown', 'E-max crown', 'PFM crown', 'Zirconia bridge 3 units', 'Porcelain veneer', 'Complete denture', 'Partial denture', 'Night guard', 'Implant crown', 'Orthodontic retainer', 'Surgical guide', 'Temporary crown'];
  await run(`insert into lab_orders(org_id, branch_id, number, patient_id, lab_id, doctor_id, item, teeth, shade, status, sent_on, due_on, received_on, cost, created_by, created_at)
    select $1::uuid, p.branch_id, g, p.id, lab.id, ($2::uuid[])[1 + (g % $3)], ($4::text[])[1 + (g % $5)], array[(array[11,12,13,14,15,16,21,22,23,24,25,26,36,46,35,45])[1 + (g % 16)]], (array['A1','A2','A3','B1','B2','BL2'])[1 + (g % 6)], st.s,
      sent, sent + 7, case when st.s in ('received','try_in','delivered') then sent + 5 + (g % 5) end, 700 + (g % 9) * 350, $6, sent - 1
    from generate_series(1, $7::int) g
    cross join lateral (select current_date - ((($7::int - g) * 400 / $7::int))::int as sent) d
    cross join lateral (select case when $7::int - g < 12 then 'draft' when $7::int - g < 70 then (array['sent','in_lab','in_lab','sent','remake'])[1 + (g % 5)] when $7::int - g < 110 then (array['received','try_in'])[1 + (g % 2)] when g % 41 = 0 then 'canceled' else 'delivered' end as s) st
    cross join lateral (select id, branch_id from patients order by file_no offset (g * 6) % $8::int limit 1) p
    cross join lateral (select id from associates where kind = 'lab' order by md5(g::text || name) limit 1) lab`, [orgId, doctorIds, doctorIds.length, labItems, labItems.length, itId, LABS, big ? 15000 : 50]);
  await run(`update lab_orders set sent_on = null, due_on = current_date + 7 where status = 'draft'`);

  // stock
  for (const [i, [name, ar, category, unit, min, cost]] of ITEMS.entries()) await run('insert into items(org_id, sku, name, name_ar, category, unit, min_qty, cost, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [orgId, `IT${String(i + 1).padStart(3, '0')}`, name, ar, category, unit, min, cost, itId]);
  await run(`insert into stock_moves(org_id, branch_id, item_id, qty, kind, unit_cost, note, moved_at, created_by)
    select $1::uuid, b.id, i.id, i.min_qty * 3 + 4, 'opening', i.cost, 'Opening count', now() - interval '120 days', $2::uuid from items i cross join branches b
    union all select $1::uuid, b.id, i.id, i.min_qty * 2, 'purchase', i.cost, 'Monthly order', now() - (g || ' days')::interval, $2::uuid from items i cross join branches b cross join generate_series(20, 100, 40) g where right(i.sku, 1) not in ('3', '7')
    union all select $1::uuid, b.id, i.id, -least(i.min_qty * 3 + 3, 1 + (g + ascii(right(i.sku, 1))) % 3), 'usage', i.cost, 'Daily use', now() - (g || ' days')::interval, $2::uuid from items i cross join branches b cross join generate_series(1, 90, 6) g`, [orgId, itId]);
  await run(`insert into stock_moves(org_id, branch_id, item_id, qty, kind, note, created_by) select $1::uuid, branch_id, item_id, 1 - sum(qty), 'adjustment', 'Count correction', $2::uuid from stock_moves group by branch_id, item_id having sum(qty) < 0`, [orgId, itId]);

  // leads and their activities
  const interests = ['Dental implant', 'Hollywood smile', 'Orthodontics', 'Teeth whitening', 'Root canal', 'Veneers', 'Checkup and cleaning', 'Child visit', 'Dentures', 'Wisdom tooth removal'], sources = ['Facebook', 'Instagram', 'Google Ads', 'WhatsApp inquiry', 'Patient referral', 'Walk in', 'TikTok', 'Website'];
  const crm: string[] = (await run(`select u.id from users u join memberships m on m.user_id = u.id where m.org_id = $1 and (u.email like 'it@%' or u.email like 'manager@%' or u.email like 'reception@%') order by u.email`, [orgId])).map((r: any) => r.id);
  await run(`insert into leads(org_id, branch_id, number, name, phone, source, interest, stage, owner_id, next_follow_up, last_contact_at, lost_reason, created_by, created_at)
    select $1::uuid, ($2::uuid[])[1 + (g % $3)], g, pe.full_name, '+2011' || lpad(((g * 7919) % 100000000)::text, 8, '0'), ($4::text[])[1 + (((g % 23) * (g % 7) + g % 3) % $5)], ($6::text[])[1 + (((g % 19) * (g % 5)) % $7)], st.s, ($8::uuid[])[1 + (g % $9)],
      case when st.s in ('won','lost') then null when age.d >= 25 then current_date + 1 + (g % 20) else current_date + ((g % 9) - 2) end, case when st.s = 'new' then null else now() - ((age.d / 2) || ' days')::interval end, case when st.s = 'lost' then (array['Price','Chose another clinic','No answer','Too far'])[1 + (g % 4)] end, $10, now() - (age.d || ' days')::interval
    from generate_series(1, $11::int) g cross join lateral (select (($11::int - g) * 300 / $11::int)::int as d) age
    cross join lateral (select case when age.d < 4 then 'new' when age.d < 25 then (array['contacted','interested','booked','contacted','new'])[1 + (g % 5)] else (array['won','lost','lost','won','lost','interested','won'])[1 + (g % 7)] end as s) st
    cross join lateral (select full_name from persons offset (g * 13) % $12::int limit 1) pe`, [orgId, branchIds, branchIds.length, sources, sources.length, interests, interests.length, crm, crm.length, itId, LEADS, big ? 15000 : 50]);
  await run(`insert into lead_activities(org_id, lead_id, kind, outcome, note, at, created_by) select $1::uuid, l.id, (array['call','whatsapp','call'])[1 + (k % 3)], (array['Answered','No answer','Asked for prices','Will call back'])[1 + ((l.number + k) % 4)], null, l.created_at + (k || ' days')::interval, l.owner_id
    from leads l cross join generate_series(1, 2) k where l.stage <> 'new' and (l.number + k) % 3 <> 0`, [orgId]);
  for (const [name, kind, lang, body] of TEMPLATES) await run('insert into message_templates(org_id, name, kind, channel, lang, body, created_by) values ($1,$2,$3,$4,$5,$6,$7)', [orgId, name, kind, 'whatsapp', lang, body, itId]);

  // insurance approvals in every stage of the cycle
  await run(`insert into insurance_approvals(org_id, branch_id, number, patient_id, company_id, policy_no, doctor_id, items, requested, approved, status, approval_no, submitted_on, decided_on, valid_until, created_by, created_at)
    select $1::uuid, p.branch_id, g, p.id, co.id, 'POL-' || (100000 + g * 37), ($2::uuid[])[1 + (g % $3)], jsonb_build_array(jsonb_build_object('name', pr.name, 'name_ar', pr.name_ar, 'tooth', 16 + (g % 3) * 10, 'price', pr.price)), pr.price,
      case st.s when 'approved' then pr.price when 'used' then pr.price when 'partly_approved' then round(pr.price * 0.7) else 0 end, st.s, case when st.s in ('approved','partly_approved','used') then 'APR-' || (50000 + g) end,
      case when st.s <> 'draft' then current_date - d.age end, case when st.s in ('approved','partly_approved','rejected','used') then current_date - d.age + 3 end, case when st.s in ('approved','partly_approved','used') then current_date - d.age + 33 end, $4, now() - (d.age || ' days')::interval
    from generate_series(1, $5::int) g cross join lateral (select (($5::int - g) * 2)::int as age) d
    cross join lateral (select case when d.age < 4 then 'draft' when d.age < 16 then (array['submitted','submitted','approved'])[1 + (g % 3)] when d.age < 60 then (array['approved','partly_approved','rejected','approved','used'])[1 + (g % 5)] else (array['used','rejected','used','approved'])[1 + (g % 4)] end as s) st
    cross join lateral (select id, branch_id from patients where insurance_company is not null order by file_no offset (g * 3) % 200 limit 1) p
    cross join lateral (select id from associates where kind = 'insurance' order by md5(g::text || name) limit 1) co
    cross join lateral (select name, name_ar, price from procedures where price > 0 order by md5(g::text || code) limit 1) pr`, [orgId, doctorIds, doctorIds.length, itId, big ? 240 : 12]);

  // tasks, attendance, salary profiles
  const tasks = ['Call the lab about late orders', 'Count the cash box', 'Order composite A2', 'Confirm tomorrow appointments', 'Follow up unpaid invoices', 'Send approvals to Nile Care', 'Check sterilizer service date', 'Reply to Facebook messages'];
  for (const [i, t] of tasks.entries()) await run(`insert into tasks(org_id, branch_id, title, assignee_id, due_on, status, priority, created_by) values ($1,$2,$3,$4,current_date + $5::int,$6,$7,$8)`, [orgId, branchIds[i % branchIds.length], t, i % 2 ? users[i % users.length].id : itId, i - 3, i === 7 ? 'done' : 'open', ['normal', 'high', 'low'][i % 3], itId]);
  await run(`insert into attendance(org_id, branch_id, user_id, clock_in, clock_out) select $1::uuid, ($2::uuid[])[1], u.id, (current_date - g + time '09:00' + ((ascii(right(u.id::text, 1)) % 25) || ' minutes')::interval) at time zone 'Africa/Cairo', (current_date - g + time '17:30') at time zone 'Africa/Cairo'
    from users u join memberships m on m.user_id = u.id cross join generate_series(1, 30) g where m.org_id = $1 and extract(dow from current_date - g) <> 5 and (ascii(right(u.id::text, 2)) + g) % 11 <> 0`, [orgId, branchIds]);
  for (const u of users) await run('insert into salary_profiles(org_id, user_id, base, commission_pct) values ($1,$2,$3,$4)', [orgId, u.id, u.is_doctor ? 8000 : 9000 + Math.floor(Math.random() * 6) * 1000, u.is_doctor ? 30 : 0]);

  // clinical records for the patients who are at the clinic today, so every tab has something to show
  const today: any[] = await run(`select * from (select distinct on (ap.patient_id) ap.patient_id as id, ap.branch_id, ap.doctor_id, ap.status from appointments ap where ap.starts_at::date = current_date and ap.patient_id is not null and ap.deleted_at is null
    order by ap.patient_id, (ap.status in ('checked_in','in_progress')) desc) t order by (t.status in ('checked_in','in_progress')) desc, t.id limit ${big ? 60 : 12}`);   // patients who are in the clinic now come first, so the demo can be tried at once
  const dir = path.join(FILES_DIR, orgId); fs.mkdirSync(dir, { recursive: true });
  const put = async (studyId: string, name: string, mime: string, data: Buffer) => { const [f] = await run('insert into study_files(org_id, study_id, name, mime, size, sha256, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [orgId, studyId, name, mime, data.length, crypto.createHash('sha256').update(data).digest('hex'), itId]); fs.writeFileSync(path.join(dir, f.id), data); };
  const panos = list('panoramic'), pas = list('periapical'), dcms = list('dicom'), phantom = list('cbct-phantom'), MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.png': 'image/png', '.dcm': 'application/dicom', '.stl': 'model/stl', '.glb': 'model/gltf-binary' };
  const attach = (studyId: string, rel: string, name?: string) => put(studyId, name ?? path.basename(rel), MIME[path.extname(rel)], fs.readFileSync(path.join(MEDIA_DIR, rel)));
  for (const [n, p] of today.entries()) {
    const study = async (kind: string, title: string, days: number, note: string, teeth: number[] = []) => (await run(`insert into studies(org_id, branch_id, patient_id, doctor_id, kind, title, taken_on, teeth, note, created_by) values ($1,$2,$3,$4,$5,$6,current_date - $7::int,$8,$9,$10) returning id`, [orgId, p.branch_id, p.id, p.doctor_id, kind, title, days, teeth, note, itId]))[0].id;
    if (panos.length) await attach(await study('panoramic', 'Panoramic radiograph', 200 + n, CREDIT.pano), panos[n % panos.length]);
    if (pas.length) { const s2 = await study('periapical', 'Periapical series', 30 + n, CREDIT.pa, [36]); await attach(s2, pas[(2 * n) % pas.length]); await attach(s2, pas[(2 * n + 1) % pas.length]); }
    if (n < 8 && dcms.length) await attach(await study('periapical', 'Sensor image (DICOM)', 3, CREDIT.pa, [46]), dcms[n % dcms.length]);
    // one CBCT stack to try the slice viewer: a phantom of geometric shapes made by scripts/make-phantom-cbct.py, not a patient
    if (n === 0 && phantom.length) { const s4 = await study('cbct', 'CBCT test phantom (geometric shapes, not a patient)', 1, 'Test phantom made by this project (scripts/make-phantom-cbct.py). Geometric shapes, not a patient.'); for (const f of phantom) await attach(s4, f); }
    // one face photo in the Gallery to try the smile design tool and its face landmark button: a public domain NASA portrait, not a patient
    if (n === 0 && fs.existsSync(path.join(MEDIA_DIR, PORTRAIT))) await attach(await study('photo', 'Sample portrait for the smile design tool (NASA, public domain, not a patient)', 2, CREDIT.portrait), PORTRAIT);
    if (n < 6 && fs.existsSync(path.join(MEDIA_DIR, '3d', 'teeth-atlas.stl'))) { const s3 = await study('scan', '3D model viewer sample', 12, CREDIT.atlas); await attach(s3, '3d/teeth-atlas.stl'); await attach(s3, '3d/teeth-atlas.glb'); }
    await run(`insert into encounters(org_id, branch_id, patient_id, doctor_id, visit_on, complaint, findings, diagnosis, treatment, next_plan, created_by) values ($1,$2,$3,$4,current_date - 30,$5,$6,$7,$8,$9,$10)`,
      [orgId, p.branch_id, p.id, p.doctor_id, 'Pain on biting, lower left', 'Deep caries on 36, tender to percussion', 'Irreversible pulpitis 36', 'Access opening and dressing', 'Complete root canal, then crown', itId]);
    await run('insert into prescriptions(org_id, patient_id, doctor_id, number, issued_on, lines, created_by) values ($1,$2,$3,$4,current_date - 30,$5::jsonb,$6)', [orgId, p.id, p.doctor_id, n + 1, JSON.stringify(DRUGS.slice(n % 3, (n % 3) + 2).map(([drug, dose, frequency, days]) => ({ drug, dose, frequency, days }))), itId]);
    const perio: Record<string, any> = {};
    for (const t of [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38]) { if (t === 36 || (t % 10 === 8 && (n + t) % 2)) { perio[t] = { pd: [null, null, null, null, null, null], gm: [null, null, null, null, null, null], bop: [], plaque: [], mobility: 0, furcation: 0, missing: true }; continue; }
      const molar = t % 10 >= 6, six = (k: number) => [0, 1, 2, 3, 4, 5].map((i) => k + ((t * 7 + i * 3 + n) % (molar ? 4 : 2)) + (molar && (t + i + n) % 11 === 0 ? 2 : 0));
      perio[t] = { pd: six(2), gm: [0, 1, 2, 3, 4, 5].map((i) => ((t + i + n) % 7 === 0 ? 1 : 0)), bop: [0, 1, 2, 3, 4, 5].map((i) => (t + i * 2 + n) % 5 === 0), plaque: [0, 1, 2, 3, 4, 5].map((i) => (t + i + n) % 4 === 0), mobility: molar && (t + n) % 9 === 0 ? 1 : 0, furcation: molar && (t + n) % 7 === 0 ? 1 : 0 }; }
    await run('insert into perio_exams(org_id, patient_id, doctor_id, exam_on, data, note, created_by) values ($1,$2,$3,current_date - 90,$4::jsonb,$5,$6)', [orgId, p.id, p.doctor_id, JSON.stringify(perio), 'First gum chart', itId]);
    if (n % 3 === 0) await run(`insert into cases(org_id, branch_id, patient_id, doctor_id, title, kind, status, summary, created_by) values ($1,$2,$3,$4,'Implant for 36','implant','planning','Missing 36. Panoramic and sensor image attached. CBCT requested.',$5)`, [orgId, p.branch_id, p.id, p.doctor_id, itId]);
  }
  // medical history for a share of all patients, which also feeds the red medical alert
  await run(`insert into patient_forms(org_id, patient_id, kind, answers, alerts, updated_by) select $1::uuid, p.id, 'medical', jsonb_build_object(k.key, true, 'smoker', p.file_no % 4 = 0), array[k.label], $2 from patients p
    cross join lateral (select * from (values ('diabetes','Diabetes'), ('hypertension','High blood pressure'), ('allergy_penicillin','Penicillin allergy'), ('anticoagulant','On blood thinners'), ('asthma','Asthma'), ('pregnancy','Pregnant')) v(key, label) offset p.file_no % 6 limit 1) k where p.file_no % 9 = 0`, [orgId, itId]);
  await run(`update patients p set medical_alert = f.alerts[1] from patient_forms f where f.patient_id = p.id and f.kind = 'medical'`);
}
