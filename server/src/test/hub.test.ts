/** Tests for modules 14 to 27: plans and patient acceptance, reports, designs, collaboration, lab production, faculty, radiology, portal, e-invoice document, claims, campaigns, dictated notes, dentist findings. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { implantCheck, steiner, structureNote } from '../modules/hub.controller';

const IT = 'it@smilepoint.test', DOCTOR = 'dr.hany@smilepoint.test', DOCTOR2 = 'dr.nour@smilepoint.test', RECEPTION = 'reception@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', orgId = '', pid = '', pid2 = '', fullName = '', procs: any[] = [], fileId = '', studyId = '';
const jar: Record<string, string> = {};
async function api(who: string | null, method: string, path: string, body?: any, raw?: { type: string; data: Buffer }) {
  if (who && !jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = { 'content-type': raw ? raw.type : 'application/json' }; if (who) headers.cookie = jar[who];
  const r = await fetch(base + path, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const SIG = 'data:image/png;base64,' + 'A'.repeat(400);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  const rows = await tx({ orgId } as any, (q) => q(`select p.id, pe.full_name, f.id as file_id, s.id as study_id from patients p join persons pe on pe.id = p.person_id join studies s on s.patient_id = p.id and s.deleted_at is null join study_files f on f.study_id = s.id and f.mime like 'image/%'
    where exists (select 1 from appointments a where a.patient_id = p.id and a.status in ('checked_in','in_progress') and (a.starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date and a.deleted_at is null) limit 1`));
  pid = rows[0].id; fullName = rows[0].full_name; fileId = rows[0].file_id; studyId = rows[0].study_id;
  pid2 = (await tx({ orgId } as any, (q) => q('select id from patients where id <> $1 and deleted_at is null limit 1', [pid])))[0].id;
  procs = (await api(IT, 'GET', '/api/catalog')).data.procedures.slice(0, 3);
});
after(async () => { await app.close(); await pool.end(); });

test('treatment plan: up to three options with insurance share, patient accepts by link with a signature, and the work lands in the tooth chart', async () => {
  const line = (p: any, price: number, tooth?: number) => ({ procedure_id: p.id, name: p.name, price, tooth, phase: 1, visit: 1 });
  const opts = [{ name: 'Basic', coverage: 0, lines: [line(procs[0], 1000, 36)] }, { name: 'Premium', coverage: 20, lines: [line(procs[0], 1000, 36), line(procs[1], 4000, 46)] }];
  assert.equal((await api(DOCTOR, 'POST', '/api/r/plans', { patient_id: pid, title: 'Lower molars', options: [...opts, ...opts] })).status, 400, 'four options are refused');
  const p = await api(DOCTOR, 'POST', '/api/r/plans', { patient_id: pid, title: 'Lower molars', options: opts }); assert.equal(p.status, 201);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/plans/${p.data.id}`, { options: [opts[0], { ...opts[1], coverage: 25 }] })).status, 200);
  const d = (await api(DOCTOR, 'GET', `/api/plans/${p.data.id}`)).data; assert.equal(d.version, 2); assert.equal(d.versions.length, 2); assert.deepEqual([d.options[1].total, d.options[1].insurer, d.options[1].patient], [5000, 1250, 3750]);
  assert.equal((await api(VIEWER, 'POST', `/api/plans/${p.data.id}/share`, {})).status, 403);
  const token = (await api(DOCTOR, 'POST', `/api/plans/${p.data.id}/share`, {})).data.token; assert.ok(token.length > 20);
  const pub = await api(null, 'GET', `/api/pub/plan/${token}`); assert.equal(pub.status, 200); assert.equal(pub.data.options.length, 2); assert.ok(!pub.txt.includes(fullName), 'the public page does not carry the full name');
  assert.equal((await api(null, 'GET', `/api/pub/plan/${token}x`)).status, 404);
  assert.equal((await api(null, 'POST', `/api/pub/plan/${token}/accept`, { option: 1, name: 'Patient Name' })).status, 400, 'no signature');
  const before = (await api(DOCTOR, 'GET', `/api/patients/${pid}/chart`)).data.operations.filter((o: any) => o.status === 'planned').length;
  const acc = await api(null, 'POST', `/api/pub/plan/${token}/accept`, { option: 1, name: 'Patient Name', signature: SIG }); assert.equal(acc.status, 201); assert.equal(acc.data.planned, 2);
  assert.equal((await api(DOCTOR, 'GET', `/api/patients/${pid}/chart`)).data.operations.filter((o: any) => o.status === 'planned').length, before + 2);
  assert.equal((await api(null, 'POST', `/api/pub/plan/${token}/accept`, { option: 0, name: 'Patient Name', signature: SIG })).status, 400, 'cannot accept twice');
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/plans/${p.data.id}`, { title: 'Changed' })).status, 400, 'an accepted plan is locked');
  assert.equal((await api(OTHER, 'GET', `/api/plans/${p.data.id}`)).status, 404, 'another clinic cannot open it');
  const hub = (await api(IT, 'GET', '/api/analytics/hub')).data; assert.ok(hub.plans.some((x: any) => x.accepted >= 1));
});

test('radiology report: only a dentist signs, a signed report is locked and travels with the shared study; referral cannot be delivered without it', async () => {
  const r = await api(DOCTOR, 'POST', '/api/r/reports', { patient_id: pid, study_id: studyId, title: 'Panoramic report', findings: 'Restorations on 36 and 46.' }); assert.equal(r.status, 201);
  assert.equal((await api(IT, 'POST', `/api/reports/${r.data.id}/sign`)).status, 403, 'IT is not a dentist');
  assert.equal((await api(DOCTOR, 'POST', `/api/reports/${r.data.id}/sign`)).status, 400, 'no impression yet');
  const ref = await api(RECEPTION, 'POST', '/api/r/rad-referrals', { patient_id: pid, dentist: 'Dr Sameh Fouad', dentist_phone: '+201001112223', image_type: 'Panoramic', price: 350 }); assert.equal(ref.status, 201);
  assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${ref.data.id}`, { status: 'acquired' })).status, 400, 'no pictures attached');
  assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${ref.data.id}`, { status: 'reported', study_id: studyId, report_id: r.data.id })).status, 400, 'report not signed');
  await api(DOCTOR, 'PATCH', `/api/r/reports/${r.data.id}`, { impression: 'No active disease seen.' });
  assert.equal((await api(DOCTOR, 'POST', `/api/reports/${r.data.id}/sign`)).data.status, 'signed');
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/reports/${r.data.id}`, { impression: 'changed' })).status, 400, 'signed report is locked');
  assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${ref.data.id}`, { status: 'delivered', study_id: studyId, report_id: r.data.id })).status, 200);
  const row = (await api(RECEPTION, 'GET', `/api/r/rad-referrals?f_patient=${pid}`)).data.rows.find((x: any) => x.id === ref.data.id); assert.ok(row.reported_at && row.delivered_at && row.number >= 1);
  const token = (await api(DOCTOR, 'POST', `/api/studies/${studyId}/share`, {})).data.token, shared = (await api(null, 'GET', `/api/share/${token}`)).data; assert.ok(shared.reports.some((x: any) => x.impression === 'No active disease seen.' && x.signed_by));
  const st = (await api(RECEPTION, 'GET', '/api/radiology/stats')).data; assert.ok(st.dentists.some((x: any) => x.dentist === 'Dr Sameh Fouad')); assert.ok(st.totals.referrals >= 1);
});

test('cephalometric analysis and implant safety check give the right numbers', () => {
  const rad = (d: number) => (d * Math.PI) / 180, N: [number, number] = [100, 0];
  const s = steiner({ S: [0, 0], N, A: [100 - 60 * Math.cos(rad(82)), 60 * Math.sin(rad(82))], B: [100 - 90 * Math.cos(rad(77)), 90 * Math.sin(rad(77))], Go: [10, 80], Gn: [90, 80 + 80 * Math.tan(rad(32))], U1T: [95, 70], U1A: [90, 50], L1T: [93, 72], L1A: [85, 92] });
  const v = Object.fromEntries(s.rows.map((r: any) => [r.measure, r])); assert.ok(Math.abs(v.SNA.value - 82) < 0.2); assert.ok(Math.abs(v.SNB.value - 77) < 0.2); assert.ok(Math.abs(v.ANB.value - 5) < 0.3); assert.ok(Math.abs(v['SN-GoGn'].value - 32) < 0.2);
  assert.equal(v.SNB.reading, 'below'); assert.ok(s.summary.includes('Class II'));
  assert.throws(() => steiner({ S: [0, 0] }), /Missing landmarks/);
  const im = { top: [100, 100], angle: 0, diameter: 4, length: 10 };   // 0.1 mm per pixel: the implant is 40 px wide and 100 px long, pointing down
  const ok = implantCheck({ mmPerPx: 0.1, implant: im, structures: [{ kind: 'nerve', points: [[0, 230], [300, 230]] }] }); assert.equal(ok.checks[0].distance_mm, 3); assert.equal(ok.safe, true);
  const bad = implantCheck({ mmPerPx: 0.1, implant: im, structures: [{ kind: 'nerve', points: [[0, 215], [300, 215]] }, { kind: 'root', points: [[130, 80], [130, 220]] }, { kind: 'sinus', points: [[90, 150], [110, 150]] }] });
  assert.deepEqual(bad.checks.map((c: any) => [c.kind, c.distance_mm, c.ok]), [['nerve', 1.5, false], ['root', 1, false], ['sinus', 0, false]]); assert.equal(bad.safe, false);
  assert.throws(() => implantCheck({ implant: im }), /Calibrate/);
});

test('designs: saved with versions, reviewed only by the consultant who was asked; implant library checks sizes', async () => {
  const d = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'implant', title: 'Implant 36', file_id: fileId, data: { implant: { diameter: 4.1, length: 10 } }, summary: 'Nerve 3.2 mm' }); assert.equal(d.status, 201);
  await api(DOCTOR, 'PATCH', `/api/r/designs/${d.data.id}`, { data: { implant: { diameter: 4.1, length: 11.5 } } });
  const me2 = (await api(DOCTOR2, 'GET', '/api/me')).data.user.id;
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/review`, { approve: true })).status, 400, 'no review requested yet');
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/review-request`, { reviewer_id: me2 })).status, 201);
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/review`, { approve: true })).status, 403, 'the author cannot approve his own plan');
  assert.equal((await api(DOCTOR2, 'POST', `/api/designs/${d.data.id}/review`, { approve: false })).status, 400, 'a refusal needs a note');
  assert.equal((await api(DOCTOR2, 'POST', `/api/designs/${d.data.id}/review`, { approve: true })).data.status, 'approved');
  const row = (await api(DOCTOR, 'GET', `/api/r/designs?f_patient=${pid}&f_kind=implant`)).data.rows.find((x: any) => x.id === d.data.id); assert.equal(row.version, 2); assert.equal(row.status, 'approved');
  assert.ok((await api(DOCTOR, 'GET', '/api/r/implants?pageSize=50')).data.total >= 20); assert.equal((await api(DOCTOR, 'POST', '/api/r/implants', { brand: 'X', diameter: 12, length: 10 })).status, 400);
});

test('case collaboration: pinned comments, a guest link without the patient name, guest sees only attached pictures, revoke works', async () => {
  const c = await api(DOCTOR, 'POST', '/api/r/cases', { patient_id: pid, title: 'Implant 36 with sinus question', kind: 'implant' }); assert.equal(c.status, 201);
  assert.equal((await api(DOCTOR, 'POST', `/api/cases/${c.data.id}/comments`, { body: 'Check the canal here', file_id: fileId, x: 0.4, y: 0.6 })).status, 201);
  const token = (await api(DOCTOR, 'POST', `/api/cases/${c.data.id}/invite`, { label: 'Dr Consultant', days: 3 })).data.token;
  let g = await api(null, 'GET', `/api/pub/case/${token}`); assert.equal(g.status, 200); assert.ok(!g.txt.includes(fullName)); assert.equal(g.data.files.length, 0, 'nothing attached yet, so the guest sees no pictures');
  assert.equal((await api(null, 'GET', `/api/pub/case/${token}/files/${fileId}`)).status, 404);
  await api(DOCTOR, 'POST', `/api/cases/${c.data.id}/studies`, { study_ids: [studyId] });
  g = await api(null, 'GET', `/api/pub/case/${token}`); assert.ok(g.data.files.some((f: any) => f.id === fileId)); assert.equal((await api(null, 'GET', `/api/pub/case/${token}/files/${fileId}`)).status, 200);
  assert.equal((await api(null, 'POST', `/api/pub/case/${token}/comments`, { body: 'Looks safe, 3 mm above the canal' })).status, 201);
  const one = (await api(DOCTOR, 'GET', `/api/cases/${c.data.id}`)).data; assert.equal(one.comments.length, 2); assert.equal(one.comments[1].author, 'Dr Consultant (guest)'); assert.equal(Number(one.comments[0].x), 0.4);
  await api(DOCTOR, 'POST', `/api/links/${one.guests[0].id}/revoke`); assert.equal((await api(null, 'GET', `/api/pub/case/${token}`)).status, 404);
});

test('lab production: numbered cases, quality check before ready, stage history, remake reason, link from a clinic lab order, statistics', async () => {
  const prod = (await api(IT, 'GET', '/api/r/lab-products')).data.rows[0];
  const c = await api(IT, 'POST', '/api/r/lab-cases', { client: 'Test Clinic', patient_ref: 'Case T1', product_id: prod.id, teeth: [11, 21], shade: 'A2' }); assert.equal(c.status, 201);
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-cases/${c.data.id}`, { stage: 'design' })).status, 200);
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-cases/${c.data.id}`, { stage: 'ready' })).status, 400, 'quality check missing');
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-cases/${c.data.id}`, { is_remake: true })).status, 400, 'remake needs a reason');
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-cases/${c.data.id}`, { stage: 'delivered', qc: { fit: true, shade: true, finish: true } })).status, 200);
  const row = (await api(IT, 'GET', '/api/r/lab-cases?q=Case%20T1')).data.rows.find((x: any) => x.id === c.data.id);
  assert.deepEqual(row.stage_log.map((s: any) => s.stage), ['received', 'design', 'delivered']); assert.ok(row.number > 36 && row.delivered_at && row.due_on && Number(row.price) === Number(prod.price));
  const order = (await api(IT, 'GET', '/api/r/lab-orders?pageSize=1')).data.rows[0], made = await api(IT, 'POST', `/api/lab-orders/${order.id}/produce`); assert.equal(made.status, 201); assert.equal((await api(IT, 'POST', `/api/lab-orders/${order.id}/produce`)).status, 400);
  const st = (await api(IT, 'GET', '/api/labprod/stats')).data; assert.ok(st.totals.cases >= 38 && st.totals.remakes >= 1 && st.totals.on_time >= 1); assert.ok(st.clients.some((x: any) => x.client === 'Test Clinic'));
  assert.equal((await api(RECEPTION, 'GET', '/api/r/lab-cases')).status, 403); assert.equal((await api(OTHER, 'GET', '/api/r/lab-cases?q=Case%20T1')).data.total, 0, 'another lab sees only its own cases');
});

test('faculty: steps are signed in order by a supervisor who is a dentist, the case completes with a grade, progress and dean report count it', async () => {
  const level = `Test level ${Date.now()}`, st = await api(IT, 'POST', '/api/r/fac-students', { name: 'Test Student', level }); const rq = await api(IT, 'POST', '/api/r/fac-requirements', { department: 'Endodontics', title: 'Test requirement', quota: 2, level, steps: ['Access', 'Length', 'Obturation'] });
  const c = await api(IT, 'POST', '/api/r/fac-cases', { student_id: st.data.id, requirement_id: rq.data.id, patient_id: pid }); assert.equal(c.status, 201);
  assert.equal((await api(DOCTOR, 'POST', `/api/faculty/cases/${c.data.id}/sign`, { step: 1 })).status, 400, 'step 1 must be signed first');
  assert.equal((await api(IT, 'POST', `/api/faculty/cases/${c.data.id}/sign`, { step: 0 })).status, 403, 'IT is not a dentist');
  assert.equal((await api(RECEPTION, 'POST', `/api/faculty/cases/${c.data.id}/sign`, { step: 0 })).status, 403);
  assert.equal((await api(DOCTOR, 'POST', `/api/faculty/cases/${c.data.id}/sign`, { step: 0, grade: 80 })).data.status, 'in_progress');
  assert.equal((await api(DOCTOR, 'POST', `/api/faculty/cases/${c.data.id}/sign`, { step: 0, grade: 80 })).status, 400, 'already signed');
  await api(DOCTOR, 'POST', `/api/faculty/cases/${c.data.id}/sign`, { step: 1, grade: 90 }); assert.equal((await api(DOCTOR, 'POST', `/api/faculty/cases/${c.data.id}/sign`, { step: 2, grade: 100 })).data.status, 'completed');
  const row = (await api(IT, 'GET', `/api/r/fac-cases?f_student=${st.data.id}`)).data.rows[0]; assert.equal(Number(row.grade), 90); assert.equal(row.status, 'completed');
  const pr = (await api(IT, 'GET', `/api/faculty/progress?student=${st.data.id}`)).data.find((x: any) => x.requirement_id === rq.data.id); assert.deepEqual([pr.done, pr.quota], [1, 2]);
  const dean = (await api(IT, 'GET', '/api/faculty/dean')).data; assert.ok(dean.behind.some((x: any) => x.student === 'Test Student' && x.level === level && x.percent === 50)); assert.ok(dean.supervisors.length >= 1);
});

test('patient portal: a private link shows the first name only, takes requests and a photo check in, lets the patient accept a plan, and is closed to other tokens', async () => {
  assert.equal((await api(VIEWER, 'POST', `/api/patients/${pid}/portal-link`)).status, 403);
  const token = (await api(RECEPTION, 'POST', `/api/patients/${pid}/portal-link`)).data.token, home = await api(null, 'GET', `/api/pub/portal/${token}`);
  assert.equal(home.status, 200); assert.ok(!home.txt.includes(fullName)); assert.ok(Array.isArray(home.data.invoices) && Array.isArray(home.data.appointments)); assert.ok(home.data.reports.length >= 1, 'the signed report is visible to the patient');
  assert.equal((await api(null, 'GET', '/api/pub/portal/not-a-token')).status, 404);
  assert.equal((await api(null, 'POST', `/api/pub/portal/${token}/requests`, { kind: 'booking', body: { day: '2026-12-10', time: 'evening', note: 'Cleaning' } })).status, 201);
  assert.equal((await api(null, 'POST', `/api/pub/portal/${token}/requests`, { kind: 'delete everything' })).status, 400);
  const ph = await api(null, 'POST', `/api/pub/portal/${token}/photo`, undefined, { type: 'image/png', data: PNG }); assert.equal(ph.status, 201); assert.ok(ph.data.study_id);
  assert.equal((await api(null, 'POST', `/api/pub/portal/${token}/photo`, undefined, { type: 'application/pdf', data: PNG })).status, 400);
  const reqs = (await api(RECEPTION, 'GET', `/api/r/portal-requests?f_patient=${pid}`)).data.rows; assert.ok(reqs.some((r: any) => r.kind === 'booking' && r.body.note === 'Cleaning') && reqs.some((r: any) => r.kind === 'photo_checkin'));
  const other = await api(DOCTOR, 'POST', '/api/r/plans', { patient_id: pid2, title: 'Other patient plan', options: [{ name: 'A', lines: [{ name: 'Exam', price: 100 }] }] });
  assert.equal((await api(null, 'POST', `/api/pub/portal/${token}/plans/${other.data.id}/accept`, { option: 0, name: 'Someone Else', signature: SIG })).status, 404, 'a patient cannot accept another patient plan');
});

test('tax e-invoice document adds up and says what is missing; claims follow their rules; campaigns skip patients who opted out', async () => {
  const inv = (await api(IT, 'GET', '/api/invoices?pageSize=1')).data.rows[0], eta = await api(IT, 'GET', `/api/invoices/${inv.id}/eta`); assert.equal(eta.status, 200); assert.equal(eta.data.submitted, false);
  assert.ok(Math.abs(eta.data.document.totalAmount - Number(inv.total)) < 0.01); assert.ok(Math.abs(eta.data.document.invoiceLines.reduce((s: number, l: any) => s + l.total, 0) - Number(inv.total)) < 0.01); assert.ok(eta.data.missing.some((m: string) => m.includes('Tax registration')));
  assert.equal((await api(VIEWER, 'GET', `/api/invoices/${inv.id}/eta`)).status, 403);
  const co = (await api(IT, 'GET', '/api/r/associates?f_kind=insurance&pageSize=1')).data.rows[0];
  const cl = await api(IT, 'POST', '/api/r/claims', { patient_id: pid, company_id: co.id, amount: 2000, status: 'submitted' }); assert.equal(cl.status, 201);
  assert.equal((await api(IT, 'PATCH', `/api/r/claims/${cl.data.id}`, { status: 'rejected' })).status, 400); assert.equal((await api(IT, 'PATCH', `/api/r/claims/${cl.data.id}`, { paid_amount: 5000 })).status, 400);
  await api(IT, 'PATCH', `/api/r/claims/${cl.data.id}`, { status: 'paid' }); const row = (await api(IT, 'GET', `/api/r/claims?f_patient=${pid}`)).data.rows.find((x: any) => x.id === cl.data.id); assert.equal(Number(row.paid_amount), 2000); assert.ok(row.submitted_on && row.number >= 1);
  await api(RECEPTION, 'POST', `/api/patients/${pid}/marketing`, { allow: false });
  const cp = await api(RECEPTION, 'POST', '/api/r/campaigns', { name: 'Recall test', body: 'Hello {name}, {clinic} misses you.', segment: {} }); const built = await api(RECEPTION, 'POST', `/api/campaigns/${cp.data.id}/build`); assert.ok(built.data.prepared > 50);
  const msgs = (await api(RECEPTION, 'GET', `/api/campaigns/${cp.data.id}/messages`)).data; assert.ok(msgs.length > 0 && !msgs[0].body.includes('{name}') && msgs[0].body.includes('Smile'));
  const optedOut = await tx({ orgId } as any, (q) => q('select count(*)::int as n from campaign_messages where campaign_id = $1 and patient_id = $2', [cp.data.id, pid])); assert.equal(optedOut[0].n, 0, 'the patient who opted out got no message');
  await api(RECEPTION, 'POST', `/api/campaign-messages/${msgs[0].id}`, { status: 'sent' }); assert.equal((await api(RECEPTION, 'GET', '/api/r/campaigns')).data.rows.find((x: any) => x.id === cp.data.id).sent, 1);
  await api(RECEPTION, 'POST', `/api/patients/${pid}/marketing`, { allow: true });
});

test('dictated note is split into the visit note fields, in English and in Egyptian Arabic', async () => {
  const en = structureNote('Patient came with broken filling. Complaint: pain lower left for 3 days. Findings: deep caries on 36. Diagnosis: irreversible pulpitis. Treatment: Root Canal Treatment started. Next visit: obturation in one week.', [{ id: '1', name: 'Root Canal Treatment' }, { id: '2', name: 'Scaling' }]);
  assert.equal(en.fields.diagnosis, 'irreversible pulpitis'); assert.equal(en.fields.next_plan, 'obturation in one week'); assert.ok(en.fields.complaint.includes('pain lower left')); assert.deepEqual(en.procedures.map((p) => p.id), ['1']);
  const ar = structureNote('الشكوى: ألم في الضرس اللي تحت شمال. التشخيص: التهاب عصب. العلاج: بدأنا حشو عصب. الزيارة الجاية: بعد أسبوع.', [{ id: '9', name: 'RCT', name_ar: 'حشو عصب' }]);
  assert.equal(ar.fields.diagnosis, 'التهاب عصب'); assert.ok(ar.fields.treatment.includes('حشو عصب')); assert.equal(ar.fields.next_plan, 'بعد أسبوع'); assert.equal(ar.procedures.length, 1);
  assert.equal(structureNote('just free text with no headings').fields.findings, 'just free text with no headings');
  const viaApi = await api(DOCTOR, 'POST', '/api/notes/structure', { text: 'Diagnosis: caries. Treatment: filling.' }); assert.equal(viaApi.data.fields.diagnosis, 'caries');
});

test('dentist findings: drawn or measured by a dentist only, confirmed from the start, shown in the patient file; oral score explains itself; the engine list matches the installed files', async () => {
  assert.ok((await api(DOCTOR, 'GET', '/api/ai/engines')).data.every((e: any) => typeof e.installed === 'boolean'), 'each known engine says whether its file is installed'); assert.equal((await api(DOCTOR, 'GET', '/api/ai/models/pano-findings-yolo26m.onnx')).status, 404, 'model files are never handed out');
  assert.equal((await api(IT, 'POST', `/api/files/${fileId}/findings/manual`, { label: 'Bone loss', x: 0.1, y: 0.1, w: 0.2, h: 0.2 })).status, 403);
  const before = (await api(DOCTOR, 'GET', `/api/patients/${pid}/oral-score`)).data;
  const m = await api(DOCTOR, 'POST', `/api/files/${fileId}/findings/manual`, { kind: 'bone_loss', label: 'Bone loss', tooth: 36, x: 0.1, y: 0.1, w: 0.2, h: 0.2, note: '38% of root length, stage III or IV', data: { points: [[1, 1], [2, 2], [3, 3]] } }); assert.equal(m.status, 201);
  const f = (await api(DOCTOR, 'GET', `/api/files/${fileId}/findings`)).data.find((x: any) => x.id === m.data.id); assert.equal(f.status, 'accepted'); assert.equal(f.model_key, 'dentist'); assert.ok(f.reviewed_by);
  assert.ok((await api(DOCTOR, 'GET', `/api/patients/${pid}/timeline`)).data.some((x: any) => x.kind === 'ai_finding' && x.id === m.data.id));
  const after = (await api(DOCTOR, 'GET', `/api/patients/${pid}/oral-score`)).data; const bl = (x: any) => x.why.find((w: any) => w.reason.startsWith('Bone loss'))?.count ?? 0; assert.equal(bl(after), bl(before) + 1); assert.ok(after.score <= before.score && after.score >= 0, 'each confirmed bone loss costs 6 points, up to 18'); assert.ok(after.why.some((w: any) => w.reason.startsWith('Bone loss'))); assert.ok(after.note.includes('not a clinical index'));
  const set = (await api(DOCTOR, 'GET', '/api/ai/training-set')).data; assert.ok(set.positives.some((x: any) => x.id === m.data.id)); assert.ok(!JSON.stringify(set).includes(fullName));
});
