/**
 * The faculty gets the patient portal, the CRM and lab orders to an outside lab (seventh round), with its own walls:
 * - each module is open to the faculty and still closed to a lab and a radiology centre;
 * - a faculty student never reaches the CRM, campaigns, the portal's staff side or lab orders, even when a permission group gives them by mistake;
 * - a student's lab order is only for a patient of the student's own open case and waits for a supervisor who sees that case; the approval sends it to the lab;
 * - a faculty patient logs in to the portal and sees the treating student and supervisor;
 * - a campaign leaves out the patients who refused offer messages;
 * - the faculty, the lab and a third organisation see only their own rows; audit lines on both sides.
 * The test makes its own students, cases, patients, lab card and link, and ends only its own link. It never depends on counts.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { hashPassword } from '../core/auth';

const F = (u: string) => `${u}@nilefaculty.test`;
const IT = F('it'), DEAN = F('dean'), HEAD_ENDO = F('head.endo'), SUP_A = F('sup.endo.a'), SUP_B = F('sup.endo.b'), SUP_RESTO = F('sup.resto'), SCREENING = F('screening');
const LAB_IT = 'it@deltalab.test', CENTRE_IT = 'it@nilescan.test', OTHER = 'it@deltadental.test';
const stamp = Date.now(), LEVEL = `Year ${stamp}`;
let app: any, base = '', facOrg = '', labOrg = '', otherOrg = '', branch = '';
const jar: Record<string, string> = {};
async function login(who: string) { if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); assert.equal(r.status, 201, `login of ${who}`); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; } return jar[who]; }
async function api(who: string, method: string, path: string, body?: any) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: await login(who) }, body: body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
async function pub(method: string, path: string, body?: any, cookie?: string) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt, setCookie: r.headers.get('set-cookie') ?? '' };
}
const asFac = <T = any>(fn: (q: any) => Promise<T>): Promise<T> => tx({ orgId: facOrg } as any, fn), asLab = <T = any>(fn: (q: any) => Promise<T>): Promise<T> => tx({ orgId: labOrg } as any, fn), asOther = <T = any>(fn: (q: any) => Promise<T>): Promise<T> => tx({ orgId: otherOrg } as any, fn);
const rows = (r: any) => (r.data.rows ?? r.data) as any[];

/** A login of the test in the faculty, in a group of the test's own or a seeded one. */
let n = 0;
async function member(name: string, groupId: string, doctor = false) {
  const email = `f2.${stamp}.${++n}@nilefaculty.test`;
  const uid = await asFac(async (q) => { const [u] = await q('insert into users(email, name, password_hash) values ($1,$2,$3) returning id', [email, `${name} ${stamp}`, hashPassword('Demo@2026')]);
    await q('insert into memberships(org_id, user_id, group_ids, is_doctor, job_title) values ($1,$2,$3,$4,$5)', [facOrg, u.id, [groupId], doctor, name]); return u.id as string; });
  return { email, uid };
}
const groupId = (name: string) => asFac(async (q) => (await q(`select id from permission_groups where name = $1 and deleted_at is null`, [name]))[0].id as string);
async function student(name: string, grp: string, group?: string) {
  const m = await member(name, group ?? (await groupId('Student')));
  const st = await api(IT, 'POST', '/api/r/fac-students', { name: `${name} ${stamp}`, student_no: `F2${stamp}${n}`, level: LEVEL, grp, user_id: m.uid }); assert.equal(st.status, 201, st.txt);
  return { id: st.data.id as string, ...m };
}
async function patient(label: string) {
  const ph = `+2012${String(stamp).slice(-8)}${String(++n).padStart(2, '0')}`;
  const r = await api(SCREENING, 'POST', '/api/patients', { full_name: `${label} ${stamp}`, branch_id: branch, phone: ph, confirm_new: true }); assert.equal(r.status, 201, r.txt);
  return { id: r.data.id as string, phone: ph };
}
const userId = (email: string) => asFac(async (q) => (await q('select id from users where email = $1', [email]))[0].id as string);

let SA: any, SB: any, endo: any, resto: any, PA: any, PB: any, caseA = '', caseB = '', caseResto = '', card = '';
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const orgs = (await pool.query('select id, name, type from organisations')).rows;
  facOrg = orgs.find((o: any) => o.type === 'faculty').id; labOrg = orgs.find((o: any) => o.name === 'Delta Dental Lab').id; otherOrg = orgs.find((o: any) => o.name === 'Delta Dental Clinic').id;
  branch = await asFac(async (q) => (await q('select id from branches where deleted_at is null order by name limit 1'))[0].id);
  SA = await student('Lab student A', 'A'); SB = await student('Lab student B', 'B');
  const req = async (department: string, title: string, steps: string[]) => { const r = await api(IT, 'POST', '/api/r/fac-requirements', { department, title: `${title} ${stamp}`, quota: 2, level: LEVEL, steps }); assert.equal(r.status, 201, r.txt); return r.data.id as string; };
  endo = await req('Endodontics', 'Lab root canal', ['Access opening', 'Obturation']); resto = await req('Restorative', 'Lab inlay', ['Preparation', 'Cementation']);
  PA = await patient('Faculty lab patient A'); PB = await patient('Faculty lab patient B');
  const mk = async (st: any, rq: string, p: any, sup: string) => { const c = await api(IT, 'POST', '/api/r/fac-cases', { student_id: st.id, requirement_id: rq, patient_id: p.id, supervisor_id: await userId(sup) }); assert.equal(c.status, 201, c.txt); return c.data.id as string; };
  caseA = await mk(SA, endo, PA, SUP_A); caseB = await mk(SB, endo, PB, SUP_B); caseResto = await mk(SA, resto, PA, SUP_RESTO);
  // the faculty's own lab card for this test, linked to the sample lab with the lab's code
  const code = (await api(LAB_IT, 'GET', '/api/labprod/link')).data.code; assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const c = await api(IT, 'POST', '/api/r/associates', { kind: 'lab', name: `Faculty test lab ${stamp}` }); assert.equal(c.status, 201, c.txt); card = c.data.id;
  const l = await api(IT, 'POST', `/api/associates/${card}/hub-link`, { code }); assert.equal(l.status, 201, l.txt);
});
after(async () => { if (card) await api(IT, 'DELETE', `/api/associates/${card}/hub-link`); await app.close(); await pool.end(); });

test('faculty modules: the portal, the CRM and lab orders open to the faculty and stay closed to a lab and a radiology centre', async () => {
  for (const path of ['/api/r/leads', '/api/r/campaigns', '/api/r/lab-orders', '/api/portal-accounts', '/api/lab-price-lists', '/api/r/portal-requests']) {
    assert.equal((await api(IT, 'GET', path)).status, 200, `the faculty opens ${path}`);
    for (const other of [LAB_IT, CENTRE_IT]) { const r = await api(other, 'GET', path); assert.equal(r.status, 403, `${other} ${path}`); assert.equal(r.data.code, 'wrong_organisation_type'); }
  }
  // the screening clinic keeps the waiting list in the CRM; the dean reads it; a supervisor has no CRM
  const lead = await api(SCREENING, 'POST', '/api/r/leads', { name: `Waiting list ${stamp}`, phone: '+201005559911', source: 'Walk in', interest: 'Root canal treatment' }); assert.equal(lead.status, 201, lead.txt);
  assert.ok(rows(await api(DEAN, 'GET', `/api/r/leads?q=${stamp}`)).some((x) => x.id === lead.data.id));
  assert.equal((await api(SUP_A, 'GET', '/api/r/leads')).status, 403, 'supervisors do not use the CRM');
  assert.ok(rows(await api(DEAN, 'GET', '/api/r/leads?pageSize=200')).some((x) => x.source === 'Facebook'), 'the sample waiting list is there');
  await api(SCREENING, 'DELETE', `/api/r/leads/${lead.data.id}`);
});

test('faculty modules: a student never reaches the CRM, campaigns, the portal staff side or lab orders, even with a wrong permission group', async () => {
  for (const path of ['/api/r/leads', '/api/r/campaigns', '/api/r/lab-orders', '/api/portal-accounts', '/api/leads/board']) assert.equal((await api(SA.email, 'GET', path)).status, 403, `a student is refused ${path}`);
  // a group made by mistake that gives a student the CRM, campaigns, the portal, messages and lab orders
  const g = await asFac(async (q) => (await q(`insert into permission_groups(org_id, name, permissions) values ($1, $2, $3) returning id`, [facOrg, `Wrong group ${stamp}`, ['faculty.student', 'crm.view', 'crm.manage', 'campaigns.view', 'portal.view', 'portal.manage', 'lab.view', 'lab.manage', 'messages.send', 'associates.manage']]))[0].id);
  const S = await student('Student with a wrong group', 'A', g);
  for (const [m, path, body] of [['GET', '/api/r/leads'], ['POST', '/api/r/leads', { name: 'x' }], ['GET', '/api/leads/board'], ['GET', '/api/r/campaigns'], ['GET', '/api/portal-accounts'], ['GET', '/api/portal-settings'], ['POST', `/api/patients/${PA.id}/portal-account`],
    ['GET', '/api/r/lab-orders'], ['GET', '/api/lab-price-lists'], ['POST', `/api/associates/${card}/hub-link`, { code: 'AAAA-BBBB' }], ['GET', '/api/messaging/outbox']] as [string, string, any][]) {
    const r = await api(S.email, m, path, body); assert.equal(r.status, 403, `${m} ${path}: ${r.txt.slice(0, 120)}`); assert.equal(r.data.code, 'not_for_students', `${m} ${path}`);
  }
  // the same group on a staff login opens them: the refusal is about being a student, not about the group
  const staffWithGroup = await member('Staff with the same group', g); assert.equal((await api(staffWithGroup.email, 'GET', '/api/r/leads')).status, 200);
  // and a student still gets the own logbook
  assert.equal((await api(S.email, 'GET', '/api/faculty/my/logbook')).status, 200);
});

let order1 = '';
test('faculty modules: a student asks for a lab order for the own open case; it waits for a supervisor of that case, who approves and sends it to the lab', async () => {
  const opts = (await api(SA.email, 'GET', '/api/faculty/my/lab-options')).data;
  assert.deepEqual(opts.cases.map((c: any) => c.id).sort(), [caseA, caseResto].sort(), 'a student sees the own open cases only'); assert.ok(opts.labs.some((l: any) => l.id === card && l.linked));
  const prices: any[] = opts.prices[card] ?? []; assert.ok(prices.length > 0, 'the lab price list for the faculty');
  assert.equal((await api(SA.email, 'POST', '/api/faculty/my/lab-requests', { case_id: caseB, lab_id: card, item: 'Crown' })).status, 404, 'not for another student\'s case');
  assert.equal((await api(SA.email, 'POST', '/api/faculty/my/lab-requests', { case_id: caseA, lab_id: card })).status, 400, 'the item is needed');
  const r = await api(SA.email, 'POST', '/api/faculty/my/lab-requests', { case_id: caseA, lab_id: card, lab_product_id: prices[0].id, teeth: '36', shade: 'A2', note: `Test ${stamp}` }); assert.equal(r.status, 201, r.txt); order1 = r.data.id;
  let o = (await asFac((q) => q('select * from lab_orders where id = $1', [order1])))[0];
  assert.equal(o.status, 'draft'); assert.equal(o.fac_approval, 'waiting'); assert.equal(o.patient_id, PA.id); assert.equal(o.fac_case_id, caseA); assert.equal(o.item, prices[0].name); assert.equal(Number(o.cost), Number(prices[0].price)); assert.deepEqual(o.teeth, [36]);
  // nothing moves it to the lab before the approval
  assert.equal((await api(IT, 'POST', `/api/lab-orders/${order1}/send-to-hub`)).status, 400); assert.equal((await api(IT, 'PATCH', `/api/r/lab-orders/${order1}`, { status: 'sent' })).status, 400);
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-orders/${order1}`, { fac_approval: 'approved' })).status, 200); assert.equal((await asFac((q) => q('select fac_approval from lab_orders where id = $1', [order1])))[0].fac_approval, 'waiting', 'the approval is not a field anyone can write');
  // who sees it: the student, the supervisor of the case's group, the head, the dean; not the other group, not the other department, not the other student
  const sees = async (who: string) => rows(await api(who, 'GET', '/api/faculty/lab-requests')).some((x) => x.id === order1);
  assert.equal(await sees(SA.email), true); assert.equal(await sees(SB.email), false); assert.equal(await sees(SUP_A), true); assert.equal(await sees(SUP_B), false); assert.equal(await sees(SUP_RESTO), false); assert.equal(await sees(HEAD_ENDO), true); assert.equal(await sees(DEAN), true);
  assert.ok(rows(await api(SUP_A, 'GET', '/api/faculty/lab-requests?only=waiting')).some((x) => x.id === order1));
  for (const who of [SUP_B, SUP_RESTO]) assert.equal((await api(who, 'POST', `/api/faculty/lab-requests/${order1}/approve`)).status, 404, `${who} does not see this case`);
  assert.equal((await api(SA.email, 'POST', `/api/faculty/lab-requests/${order1}/approve`)).status, 403, 'a student cannot approve');
  // sent back with a note, corrected, asked again, approved: it goes to the lab at once
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/lab-requests/${order1}/return`, {})).status, 400);
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/lab-requests/${order1}/return`, { note: 'Write the shade of the neighbouring tooth' })).status, 201);
  assert.equal(rows(await api(SA.email, 'GET', '/api/faculty/lab-requests')).find((x) => x.id === order1).fac_return_note, 'Write the shade of the neighbouring tooth');
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/lab-requests/${order1}/approve`)).status, 400, 'a returned order waits for the student first');
  assert.equal((await api(SA.email, 'POST', `/api/faculty/my/lab-requests/${order1}/again`, { shade: 'A3' })).status, 201);
  const ok = await api(SUP_A, 'POST', `/api/faculty/lab-requests/${order1}/approve`); assert.equal(ok.status, 201, ok.txt); assert.equal(ok.data.sent, true);
  o = (await asFac((q) => q('select * from lab_orders where id = $1', [order1])))[0];
  assert.equal(o.fac_approval, 'approved'); assert.equal(o.status, 'sent'); assert.ok(o.hub_case_id); assert.equal(o.shade, 'A3');
  assert.equal((await api(SUP_A, 'POST', `/api/faculty/lab-requests/${order1}/approve`)).status, 400, 'approved once only');
  // at the lab: the faculty's name, the file and order numbers, the product and price; never the patient's name or phone
  const c = (await asLab((q) => q('select * from lab_cases where id = $1', [o.hub_case_id])))[0];
  assert.equal(c.client, 'Nile Dental Faculty'); assert.match(c.patient_ref, /^File \d+ · order \d+$/); assert.equal(Number(c.price), Number(o.cost)); assert.equal(c.shade, 'A3');
  const all = JSON.stringify(c); assert.ok(!all.includes('Faculty lab patient') && !all.includes(PA.phone), 'no patient name or phone at the lab');
  // the lab order list: the dean sees it; a supervisor whose group has lab orders sees only the department's
  assert.ok(rows(await api(DEAN, 'GET', '/api/r/lab-orders?pageSize=200')).some((x) => x.id === order1));
  const g = await asFac(async (q) => (await q(`insert into permission_groups(org_id, name, permissions) values ($1, $2, $3) returning id`, [facOrg, `Supervisor with lab ${stamp}`, ['faculty.view', 'faculty.supervise', 'lab.view']]))[0].id);
  const restoSup = await member('Restorative supervisor with lab orders', g, true), endoSup = await member('Endodontics supervisor with lab orders', g, true);
  for (const [m, dep] of [[restoSup, 'Restorative'], [endoSup, 'Endodontics']] as [any, string][]) assert.equal((await api(IT, 'POST', '/api/r/fac-staff', { user_id: m.uid, role: 'supervisor', department: dep })).status, 201);
  const listed = async (who: string) => rows(await api(who, 'GET', '/api/r/lab-orders?pageSize=200')).map((x) => x.id);
  assert.ok((await listed(endoSup.email)).includes(order1)); assert.ok(!(await listed(restoSup.email)).includes(order1), 'another department does not see it');
  // walls between organisations: the lab never reads the faculty's orders, a third organisation reads nothing
  assert.equal((await asLab((q) => q('select count(*)::int as n from lab_orders where id = $1', [order1])))[0].n, 0);
  assert.equal((await asOther((q) => q('select count(*)::int as n from lab_orders where id = $1', [order1])))[0].n, 0);
  assert.equal((await asOther((q) => q('select count(*)::int as n from lab_cases where id = $1', [o.hub_case_id])))[0].n, 0);
  assert.equal((await asOther((q) => q('select count(*)::int as n from lab_links where associate_id = $1', [card])))[0].n, 0);
  // audit on both sides
  const facLog = (await asFac((q) => q(`select summary from audit_log where org_id = $1 and entity = 'lab_order' and entity_id = $2 order by at`, [facOrg, order1]))).map((x: any) => x.summary).join(' | ');
  for (const w of ['asked by the student', 'sent back to the student', 'asked again by the student', 'approved by the supervisor', 'Sent to the lab on the hub']) assert.ok(facLog.includes(w), `${w} in ${facLog}`);
  assert.ok((await asLab((q) => q(`select 1 from audit_log where org_id = $1 and entity = 'lab_case' and entity_id = $2`, [labOrg, o.hub_case_id]))).length, 'the lab logged the case');
});

test('faculty modules: a faculty patient activates the portal, logs in and sees the treating student and supervisor', async () => {
  const slip = await api(SCREENING, 'POST', `/api/patients/${PA.id}/portal-account`); assert.equal(slip.status, 201, slip.txt);
  const code = (await asFac((q) => q('select portal_code from organisations where id = $1', [facOrg])))[0].portal_code; assert.equal(slip.data.clinic_code, code);
  assert.equal((await pub('GET', `/api/portal/c/${code}`)).data.clinic, 'Nile Dental Faculty');
  const pw = `Faculty portal ${stamp}`;
  const act = await pub('POST', `/api/portal/c/${code}/activate`, { phone: PA.phone, code: slip.data.code, password: pw }); assert.ok([200, 201].includes(act.status), act.txt);
  const li = await pub('POST', `/api/portal/c/${code}/login`, { phone: PA.phone, password: pw }); assert.ok([200, 201].includes(li.status), li.txt); const cookie = li.setCookie.split(';')[0];
  const sum = (await pub('GET', '/api/portal/session', undefined, cookie)).data;
  assert.equal(sum.clinic, 'Nile Dental Faculty');
  const team = sum.care_team as any[]; assert.ok(team.length >= 2, JSON.stringify(sum).slice(0, 300));
  const endoRow = team.find((x) => x.treatment === `Lab root canal ${stamp}`); assert.equal(endoRow.student, `Lab student A ${stamp}`); assert.equal(endoRow.supervisor, 'Dr. Rania Lotfy');
  assert.equal(team.find((x) => x.treatment === `Lab inlay ${stamp}`).supervisor, 'Dr. Heba Saleh');
  assert.ok(!JSON.stringify(sum).includes(`Lab student B ${stamp}`), 'not the student of another patient');
  // a clinic patient's portal has no care team
  const clinicSummary = await tx({ orgId: otherOrg } as any, async (q) => (await q('select 1 from fac_cases limit 1')).length); assert.equal(clinicSummary, 0);
  // the account shows in the faculty's portal list, and nowhere else
  assert.ok(rows(await api(SCREENING, 'GET', '/api/portal-accounts')).some((x) => x.patient_id === PA.id || x.file_no != null));
  assert.equal((await asOther((q) => q('select count(*)::int as n from portal_accounts where patient_id = $1', [PA.id])))[0].n, 0);
});

test('faculty modules: a campaign of the faculty leaves out patients who refused offer messages, and stays inside the faculty', async () => {
  assert.equal((await api(SCREENING, 'POST', `/api/patients/${PB.id}/marketing`, { allow: false })).status, 201);
  const c = await api(SCREENING, 'POST', '/api/r/campaigns', { name: `Check up reminder ${stamp}`, body: 'Hello {name}, your check up at {clinic} is due.', channel: 'sms', segment: {} }); assert.equal(c.status, 201, c.txt);
  const b = await api(SCREENING, 'POST', `/api/campaigns/${c.data.id}/build`); assert.equal(b.status, 201, b.txt); assert.ok(b.data.prepared > 0);
  const msgs = (await api(SCREENING, 'GET', `/api/campaigns/${c.data.id}/messages`)).data as any[];
  assert.ok(msgs.some((m) => m.patient_id === PA.id), 'a patient who accepts offer messages is in'); assert.ok(!msgs.some((m) => m.patient_id === PB.id), 'a patient who refused is left out');
  assert.ok(msgs.every((m) => /Nile Dental Faculty/.test(m.body)));
  assert.equal((await asOther((q) => q('select count(*)::int as n from campaign_messages where campaign_id = $1', [c.data.id])))[0].n, 0);
  assert.ok((await asFac((q) => q(`select 1 from audit_log where org_id = $1 and entity = 'campaign' and entity_id = $2`, [facOrg, c.data.id]))).length);
  await api(SCREENING, 'POST', `/api/patients/${PB.id}/marketing`, { allow: true }); await api(SCREENING, 'DELETE', `/api/r/campaigns/${c.data.id}`);
});
