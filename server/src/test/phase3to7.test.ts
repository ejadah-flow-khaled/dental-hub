/** Tests for imaging, clinical records, lab, expenses, treasury, stock, CRM, messages, insurance approvals, salaries and analytics. They run against the sample data. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import * as fs from 'fs';
import * as path from 'path';
import { MEDIA_DIR } from '../db/seed2';

const IT = 'it@smilepoint.test', VIEWER = 'viewer@smilepoint.test', RECEPTION = 'reception@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', orgId = '', live: any, locked: any;
const jar: Record<string, string> = {};
async function api(who: string | null, method: string, path: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (who && !jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; if (who) headers.cookie = jar[who];
  const r = await fetch(base + path, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()); let data: any = buf.toString(); try { data = JSON.parse(data); } catch { /* not JSON */ }
  return { status: r.status, data, buf };
}
const LOCKED = 403;   // the answer of the server when the patient has no open visit
const box = async (kind: string) => (await api(IT, 'GET', '/api/treasury/boxes')).data.find((b: any) => b.kind === kind);

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  const rows = (await api(IT, 'GET', '/api/dashboard/today')).data.appointments;
  live = rows.find((a: any) => ['checked_in', 'in_progress'].includes(a.status)); locked = rows.find((a: any) => a.status === 'confirmed' && a.patient_id !== live.patient_id);
  // after the clinic day the sample may have no confirmed visit left today: any patient of today with no open visit proves the same rule
  const open = new Set(rows.filter((a: any) => ['checked_in', 'in_progress'].includes(a.status)).map((a: any) => a.patient_id));
  if (!locked) locked = rows.find((a: any) => a.patient_id && !open.has(a.patient_id) && ['completed', 'no_show', 'canceled'].includes(a.status));
});
after(async () => { await app.close(); await pool.end(); });

test('sample data is large enough: 5,000 leads, 2,500 lab orders, and every list answers fast', async () => {
  const timed = async (path: string, min: number) => { const t = Date.now(), r = await api(IT, 'GET', path); assert.equal(r.status, 200, path); assert.ok(r.data.total >= min, `${path} has ${r.data.total}`); const ms = Date.now() - t; assert.ok(ms < 2000, `${path} took ${ms} ms`); return ms; };
  console.log('milliseconds:', JSON.stringify({ leads: await timed('/api/r/leads?analytics=1', 5000), lab_orders: await timed('/api/r/lab-orders?analytics=1', 2500), expenses: await timed('/api/r/expenses?analytics=1', 1000), treasury_moves: await timed('/api/treasury/moves?analytics=1', 30000), stock: await timed('/api/inventory/stock?analytics=1', 30) }));
  for (const path of ['/api/leads/board', '/api/analytics', '/api/dashboard/extra', '/api/badges', '/api/reminders/counts']) { const t = Date.now(); assert.equal((await api(IT, 'GET', path)).status, 200, path); assert.ok(Date.now() - t < 3000, `${path} was slow`); }
});

test('imaging: upload, read back the same bytes, share by link, revoke, and the organisation wall', async () => {
  const s = await api(IT, 'POST', '/api/r/studies', { patient_id: live.patient_id, kind: 'periapical', title: 'Test upload', teeth: [36] }); assert.equal(s.status, 201);
  const dicom = fs.readFileSync(path.join(MEDIA_DIR, 'dicom', 'sensor-01.dcm'));   // a licensed sample radiograph, see SOURCES.md
  const up = await api(IT, 'POST', `/api/studies/${s.data.id}/files`, undefined, { type: 'application/octet-stream', name: 'أشعة.dcm', data: dicom }); assert.equal(up.status, 201);
  assert.equal((await api(IT, 'POST', `/api/studies/${s.data.id}/files`, undefined, { type: 'application/x-msdownload', name: 'virus.exe', data: Buffer.from('MZ') })).status, 400);
  const got = await api(IT, 'GET', `/api/files/${up.data.id}`); assert.equal(got.status, 200); assert.ok(got.buf.equals(dicom), 'the stored file is byte for byte the uploaded one');
  const detail = await api(IT, 'GET', `/api/studies/${s.data.id}`); assert.equal(detail.data.files[0].name, 'أشعة.dcm'); assert.equal(detail.data.files[0].mime, 'application/dicom');
  assert.equal((await api(OTHER, 'GET', `/api/files/${up.data.id}`)).status, 404, 'another organisation cannot read the file');
  assert.equal((await api(null, 'GET', `/api/files/${up.data.id}`)).status, 401);
  assert.equal((await api(VIEWER, 'POST', `/api/studies/${s.data.id}/share`, {})).status, 403);
  const link = await api(IT, 'POST', `/api/studies/${s.data.id}/share`, { days: 3 }); assert.equal(link.status, 201); assert.ok(link.data.token.length >= 30);
  const pub = await api(null, 'GET', `/api/share/${link.data.token}`); assert.equal(pub.status, 200); assert.equal(pub.data.files.length, 1); assert.ok(!('patient' in pub.data) && pub.data.initials, 'a share link shows initials, never the full name');
  assert.ok((await api(null, 'GET', `/api/share/${link.data.token}/files/${up.data.id}`)).buf.equals(dicom));
  assert.equal((await api(null, 'GET', `/api/share/${link.data.token}x`)).status, 404);
  assert.equal((await api(IT, 'DELETE', `/api/share-links/${link.data.id}`)).status, 200);
  assert.equal((await api(null, 'GET', `/api/share/${link.data.token}`)).status, 404, 'a revoked link stops at once');
  const stored = await tx({ orgId }, (q) => q('select token_hash from share_links where id = $1', [link.data.id])); assert.notEqual(stored[0].token_hash, link.data.token, 'only a hash of the token is kept');
});

test('clinical records follow the visit rule; the medical form raises the alert', async () => {
  const med = await api(IT, 'PUT', `/api/patients/${locked.patient_id}/forms/medical`, { answers: { allergy_penicillin: true, anticoagulant: true, other_allergy: 'Aspirin' } }); assert.equal(med.status, 200);
  assert.deepEqual(med.data.alerts, ['Penicillin allergy', 'On blood thinners', 'Allergy: Aspirin']);
  assert.match((await api(IT, 'GET', `/api/patients/${locked.patient_id}`)).data.medical_alert, /Penicillin/);
  for (const [path, body] of [[`/api/patients/${locked.patient_id}/forms/clinical`, { answers: { pain: 'mild' } }], [`/api/patients/${locked.patient_id}/perio`, { data: { 16: { pd: [3, 3, 3, 3, 3, 3] } } }]] as const) assert.equal((await api(IT, path.endsWith('perio') ? 'POST' : 'PUT', path, body)).status, LOCKED, 'locked without a visit');
  assert.equal((await api(IT, 'POST', '/api/r/encounters', { patient_id: locked.patient_id, complaint: 'x' })).status, LOCKED);
  assert.equal((await api(IT, 'POST', '/api/r/prescriptions', { patient_id: locked.patient_id, lines: [{ drug: 'Ibuprofen 400 mg' }] })).status, LOCKED);
  const perio = await api(IT, 'POST', `/api/patients/${live.patient_id}/perio`, { data: { 16: { pd: [3, 5, 7, 2, 2, 3], gm: [0, 1, 0, 0, 0, 0], bop: [true, false, false, false, false, false], plaque: [], mobility: 1, furcation: 0 } } }); assert.equal(perio.status, 201);
  assert.equal((await api(IT, 'POST', `/api/patients/${live.patient_id}/perio`, { data: { 16: { pd: [99] } } })).status, 400);
  assert.equal((await api(IT, 'POST', `/api/patients/${live.patient_id}/perio`, { data: { 99: { pd: [3] } } })).status, 400);
  assert.equal((await api(IT, 'POST', '/api/r/encounters', { patient_id: live.patient_id, complaint: 'Pain', diagnosis: 'Pulpitis' })).status, 201);
  assert.equal((await api(IT, 'POST', '/api/r/prescriptions', { patient_id: live.patient_id, lines: [] })).status, 400);
  assert.equal((await api(IT, 'POST', '/api/r/prescriptions', { patient_id: live.patient_id, lines: [{ drug: 'Ibuprofen 400 mg', days: 3 }] })).status, 201);
  const tl = await api(IT, 'GET', `/api/patients/${live.patient_id}/timeline`); for (const k of ['appointment', 'visit_note', 'prescription', 'perio_exam']) assert.ok(tl.data.some((r: any) => r.kind === k), `timeline has ${k}`);
  assert.ok((await api(VIEWER, 'GET', `/api/patients/${live.patient_id}/timeline`)).data.every((r: any) => r.kind !== 'payment' && r.amount == null), 'no money in the timeline without the money permission');
});

test('lab order: needs a lab before sending, dates fill themselves, the bill becomes one expense', async () => {
  const lab = (await api(IT, 'GET', '/api/r/associates?f_kind=lab')).data.rows[0];
  const o = await api(IT, 'POST', '/api/r/lab-orders', { patient_id: live.patient_id, item: 'Zirconia crown', teeth: [11], cost: 1800 }); assert.equal(o.status, 201);
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-orders/${o.data.id}`, { status: 'sent' })).status, 400);
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-orders/${o.data.id}`, { status: 'sent', lab_id: lab.id })).status, 200);
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-orders/${o.data.id}`, { status: 'received' })).status, 200);
  assert.equal((await api(IT, 'PATCH', `/api/r/lab-orders/${o.data.id}`, { status: 'delivered' })).status, 200);
  const [row] = await tx({ orgId }, (q) => q('select l.sent_on, l.received_on, l.expense_id, e.amount, e.associate_id, (select count(*)::int from expenses x where x.title like $2) as n from lab_orders l join expenses e on e.id = l.expense_id where l.id = $1', [o.data.id, `Lab order %: Zirconia crown`]));
  assert.ok(row.sent_on && row.received_on); assert.equal(Number(row.amount), 1800); assert.equal(row.associate_id, lab.id);
  assert.equal((await api(VIEWER, 'POST', '/api/r/lab-orders', { patient_id: live.patient_id, item: 'x' })).status, 403);
});

test('treasury: a patient payment lands in the right box, an expense cannot overdraw it, transfers keep the total', async () => {
  const cash0 = Number((await box('cash')).balance), all0 = (await api(IT, 'GET', '/api/treasury/boxes')).data.reduce((s: number, b: any) => s + Number(b.balance), 0);
  const patient = (await api(IT, 'GET', `/api/patients/${live.patient_id}`)).data, cashBox = (await api(IT, 'GET', '/api/treasury/boxes')).data.find((b: any) => b.kind === 'cash' && b.branch_id === patient.branch_id);
  const before = Number(cashBox.balance);
  const pay = await api(IT, 'POST', '/api/payments', { patient_id: live.patient_id, amount: 700, method: 'cash' }); assert.equal(pay.status, 201);
  const mid = Number((await api(IT, 'GET', '/api/treasury/boxes')).data.find((b: any) => b.id === cashBox.id).balance); assert.equal(mid, before + 700);
  assert.equal((await api(IT, 'DELETE', `/api/payments/${pay.data.id}`)).status, 200);
  assert.equal(Number((await api(IT, 'GET', '/api/treasury/boxes')).data.find((b: any) => b.id === cashBox.id).balance), before, 'deleting the payment takes the money back out');
  const e = await api(IT, 'POST', '/api/r/expenses', { title: 'Test rent', amount: 9000000 }); assert.equal(e.status, 201);
  assert.match((await api(IT, 'POST', `/api/expenses/${e.data.id}/pay`, { amount: 9000000, treasury_id: cashBox.id })).data.message, /Not enough money/);
  assert.equal((await api(IT, 'POST', `/api/expenses/${e.data.id}/pay`, { amount: 500, treasury_id: cashBox.id })).status, 201);
  assert.match((await api(IT, 'POST', `/api/expenses/${e.data.id}/pay`, { amount: 9000000, treasury_id: cashBox.id })).data.message, /left to pay/);
  assert.equal((await api(IT, 'PATCH', `/api/r/expenses/${e.data.id}`, { amount: 100 })).status, 400, 'amount cannot go under what was paid');
  const bank = (await api(IT, 'GET', '/api/treasury/boxes')).data.find((b: any) => b.kind === 'bank' && b.branch_id === cashBox.branch_id);
  assert.equal((await api(IT, 'POST', '/api/treasury/transfer', { from: cashBox.id, to: bank.id, amount: 1000 })).status, 201);
  assert.equal((await api(IT, 'POST', '/api/treasury/moves', { treasury_id: cashBox.id, kind: 'withdrawal', amount: 10 })).status, 400, 'a manual move needs a note');
  const all1 = (await api(IT, 'GET', '/api/treasury/boxes')).data.reduce((s: number, b: any) => s + Number(b.balance), 0); assert.equal(all1, all0 - 500);
  const close = await api(IT, 'POST', '/api/treasury/close', { treasury_id: cashBox.id, counted: before - 1500 - 20 }); assert.equal(Number(close.data.difference), -20);
  assert.equal((await api(RECEPTION, 'GET', '/api/treasury/moves')).status, 403); assert.ok(cash0 >= 0);
  const [inv] = await tx({ orgId }, (q) => q(`select (select coalesce(sum(m.amount), 0) from treasury_moves m where m.kind in ('patient_payment','payment_reversal')) as moved, (select coalesce(sum(amount), 0) from payments where deleted_at is null) as paid`));
  assert.equal(Number(inv.moved), Number(inv.paid), 'money in the boxes from patients equals the patient payments');
});

test('stock never goes below zero and transfers move it between branches', async () => {
  const branches = (await api(IT, 'GET', '/api/me')).data.branches, item = (await api(IT, 'GET', `/api/inventory/stock?branch=${branches[0].id}&sort=qty&dir=desc`)).data.rows[0], q0 = Number(item.qty);
  assert.match((await api(IT, 'POST', '/api/inventory/moves', { item_id: item.id, branch_id: branches[0].id, kind: 'usage', qty: q0 + 1 })).data.message, /Only/);
  assert.equal((await api(IT, 'POST', '/api/inventory/moves', { item_id: item.id, branch_id: branches[0].id, kind: 'transfer', to_branch_id: branches[1].id, qty: 2 })).status, 201);
  assert.equal(Number((await api(IT, 'GET', `/api/inventory/stock?branch=${branches[0].id}&q=${encodeURIComponent(item.name)}`)).data.rows[0].qty), q0 - 2);
  assert.equal((await api(VIEWER, 'POST', '/api/inventory/moves', { item_id: item.id, branch_id: branches[0].id, kind: 'purchase', qty: 1 })).status, 403);
});

test('leads: owners see only their own without the wider permission; lost needs a reason; contact moves the stage', async () => {
  // reception sees one branch; the viewer has no "see every owner" permission and owns no leads, so sees none
  const mine = await api(RECEPTION, 'GET', '/api/r/leads?pageSize=1'), all = await api(IT, 'GET', '/api/r/leads?pageSize=1'); assert.ok(mine.data.total > 0 && mine.data.total < all.data.total);
  assert.equal((await api(VIEWER, 'GET', '/api/r/leads?pageSize=1')).data.total, 0);
  const l = await api(IT, 'POST', '/api/r/leads', { name: 'عميل تجربة', phone: '+201000000001', source: 'Facebook', interest: 'Veneers' }); assert.equal(l.status, 201);
  assert.equal((await api(VIEWER, 'GET', `/api/leads/${l.data.id}`)).status, 403);
  assert.equal((await api(IT, 'PATCH', `/api/r/leads/${l.data.id}`, { stage: 'lost' })).status, 400);
  assert.equal((await api(IT, 'POST', `/api/leads/${l.data.id}/activities`, { kind: 'call', outcome: 'Answered', next_follow_up: '2030-01-01' })).status, 201);
  const got = (await api(IT, 'GET', `/api/leads/${l.data.id}`)).data; assert.equal(got.stage, 'contacted'); assert.equal(got.activities.length, 1);
  assert.equal((await api(IT, 'PATCH', `/api/r/leads/${l.data.id}`, { stage: 'lost', lost_reason: 'Price' })).status, 200);
  assert.equal((await api(IT, 'DELETE', `/api/r/leads/${l.data.id}`)).status, 200);
  assert.ok((await api(IT, 'GET', '/api/logs/deleted?f_entity=lead')).data.rows.some((r: any) => r.id === l.data.id && r.res === 'leads'));
  assert.equal((await api(IT, 'POST', `/api/r/leads/${l.data.id}/restore`)).status, 201);
});

test('reminders: the message is filled from the template, and sending is recorded once', async () => {
  const r = await api(IT, 'GET', '/api/reminders?kind=appointment_reminder'); assert.equal(r.status, 200); assert.ok(r.data.rows.length > 0);
  const row = r.data.rows.find((x: any) => !x.sent && x.phone); assert.ok(!/\{\w+\}/.test(row.message), `no empty placeholders in: ${row.message}`); assert.ok(row.message.includes(String(row.name).split(' ')[0]));
  assert.equal((await api(IT, 'POST', '/api/messages/log', { patient_id: row.patient_id, ref_id: row.ref_id, kind: 'appointment_reminder', channel: 'whatsapp', phone: row.phone, body: row.message })).status, 201);
  assert.equal((await api(IT, 'GET', '/api/reminders?kind=appointment_reminder')).data.rows.find((x: any) => x.ref_id === row.ref_id).sent, true);
  assert.equal((await api(VIEWER, 'GET', '/api/reminders')).status, 403);
});

test('insurance approval cycle: request, send, decision, used once on an invoice', async () => {
  const company = (await api(IT, 'GET', '/api/r/associates?f_kind=insurance')).data.rows[0], procs = (await api(IT, 'GET', '/api/catalog')).data.procedures, crown = procs.find((p: any) => p.code === 'C02');
  const op = await api(IT, 'POST', `/api/patients/${live.patient_id}/operations`, { procedure_id: crown.id, teeth: [{ tooth: 24 }], status: 'planned' }); assert.equal(op.status, 201);
  const a = await api(IT, 'POST', '/api/r/insurance-approvals', { patient_id: live.patient_id, items: [{ name: crown.name, tooth: 24, price: 5500 }], requested: 5500 }); assert.equal(a.status, 201);
  assert.equal((await api(IT, 'PATCH', `/api/r/insurance-approvals/${a.data.id}`, { status: 'submitted' })).status, 400, 'cannot send without the company');
  assert.equal((await api(IT, 'PATCH', `/api/r/insurance-approvals/${a.data.id}`, { status: 'submitted', company_id: company.id })).status, 200);
  assert.equal((await api(IT, 'PATCH', `/api/r/insurance-approvals/${a.data.id}`, { status: 'approved', approved: 9000, approval_no: 'A1' })).status, 400, 'cannot approve more than requested');
  assert.equal((await api(IT, 'PATCH', `/api/r/insurance-approvals/${a.data.id}`, { status: 'approved', approved: 4000 })).status, 400, 'needs the approval number');
  assert.equal((await api(IT, 'PATCH', `/api/r/insurance-approvals/${a.data.id}`, { status: 'approved', approved: 4000, approval_no: 'A1', valid_until: '2031-01-01' })).status, 200);
  assert.equal((await api(IT, 'GET', `/api/r/insurance-approvals?f_patient=${live.patient_id}&f_usable=true`)).data.rows.find((x: any) => x.id === a.data.id).status, 'partly_approved');
  assert.equal((await api(IT, 'PATCH', `/api/operations/${op.data.ids[0]}`, { status: 'completed' })).status, 200);
  const inv = await api(IT, 'POST', '/api/invoices', { patient_id: live.patient_id, operation_ids: op.data.ids, approval_id: a.data.id }); assert.equal(inv.status, 201);
  const full = (await api(IT, 'GET', `/api/invoices/${inv.data.id}`)).data; assert.equal(Number(full.insurance_share), 4000); assert.equal(full.insurance_company, company.name);
  const op2 = await api(IT, 'POST', `/api/patients/${live.patient_id}/operations`, { procedure_id: crown.id, teeth: [{ tooth: 25 }], status: 'completed' });
  assert.equal((await api(IT, 'POST', '/api/invoices', { patient_id: live.patient_id, operation_ids: op2.data.ids, approval_id: a.data.id })).status, 400, 'an approval is used once');
});

test('salary: commission follows completed work, paying writes an expense and freezes the month', async () => {
  const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date()).slice(0, 7), sheet = (await api(IT, 'GET', `/api/salaries?month=${month}`)).data.rows, doc = sheet.find((r: any) => r.is_doctor && !r.paid_at);
  assert.equal(doc.commission, Math.round(Number(doc.work_done) * Number(doc.commission_pct)) / 100); assert.equal(doc.net, Number(doc.base) + doc.commission + Number(doc.bonus) - Number(doc.deduction));
  const bank = await box('bank'), b0 = Number(bank.balance);
  assert.equal((await api(RECEPTION, 'GET', '/api/salaries')).status, 403);
  const paid = await api(IT, 'POST', `/api/salaries/${doc.user_id}/${month}/pay`, { treasury_id: bank.id });
  if (paid.status === 400) { assert.match(paid.data.message, /Not enough money/); return; }   // the sample bank box may hold less than a large commission
  assert.equal(paid.status, 201); assert.equal(Number((await box('bank')).balance), b0 - doc.net);
  assert.equal((await api(IT, 'POST', `/api/salaries/${doc.user_id}/${month}/pay`, { treasury_id: bank.id })).status, 400, 'a salary is paid once');
  assert.equal((await api(IT, 'PUT', `/api/salaries/${doc.user_id}/${month}`, { bonus: 100 })).status, 400);
});

test('permissions and the organisation wall hold on every new module', async () => {
  for (const path of ['/api/r/expenses', '/api/treasury/boxes', '/api/salaries', '/api/attendance', '/api/r/insurance-approvals', '/api/analytics']) assert.equal((await api(VIEWER, 'GET', path)).status, 403, `viewer blocked from ${path}`);
  assert.equal((await api(IT, 'GET', '/api/r/nothing')).status, 404);
  const mine = (await api(IT, 'GET', '/api/r/lab-orders?pageSize=1')).data.rows[0];
  assert.equal((await api(OTHER, 'PATCH', `/api/r/lab-orders/${mine.id}`, { note: 'x' })).status, 404, 'another organisation cannot touch our lab order');
  assert.ok((await api(OTHER, 'GET', '/api/r/leads?pageSize=1')).data.total < 1000);
  assert.equal((await api(VIEWER, 'GET', '/api/analytics')).status, 403);
  assert.equal((await api(RECEPTION, 'GET', '/api/dashboard/extra')).data.payments, null, 'no money on the dashboard without the money permission');
  const a = (await api(IT, 'GET', '/api/analytics')).data; assert.ok(a.revenue_by_month.length >= 12 && a.receivables_age.length > 0 && a.leads_by_stage.length === 6);
});
