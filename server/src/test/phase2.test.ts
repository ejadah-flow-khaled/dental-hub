/** Phase 2 automated checks: clinical entry rule, charting, price lists, invoices built from completed procedures, part payments, credit, credit notes, and that the money always adds up. */
import 'reflect-metadata';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../main';
import { pool, tx } from '../db/db';

process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
let base = '', app: any, orgId = '';
const jar: Record<string, string> = {};
async function api(who: string, method: string, path: string, body?: any) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const r = await fetch(base + path, { method, headers: { cookie: jar[who], 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data: any = text; try { data = JSON.parse(text); } catch { /* text */ }
  return { status: r.status, data };
}
const IT = 'it@smilepoint.test', DOCTOR = 'dr.hany@smilepoint.test', VIEWER = 'viewer@smilepoint.test', ACCOUNTS = 'accounts@smilepoint.test';
let patient: any, cat: any, appt: any;
const proc = (code: string) => cat.procedures.find((p: any) => p.code === code);
const moneyOk = async (id: string) => {
  const m = (await api(IT, 'GET', `/api/patients/${id}/money`)).data;
  const owed = m.invoices.reduce((s: number, i: any) => s + Number(i.remaining), 0), paid = m.payments.reduce((s: number, p: any) => s + Number(p.amount), 0);
  assert.equal(Number(m.balance), owed, 'patient balance equals what its invoices still owe');
  assert.equal(Number(m.total_paid), paid, 'patient total paid equals its payments');
  for (const i of m.invoices) assert.ok(Number(i.remaining) >= 0, 'no invoice is over paid');
  return m;
};

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  cat = (await api(IT, 'GET', '/api/catalog')).data;
  // A fresh patient with a future appointment today that the test can check in.
  const me = (await api(IT, 'GET', '/api/me')).data, branch_id = me.branches[0].id;
  const c = await api(IT, 'POST', '/api/patients', { full_name: 'اختبار المرحلة الثانية', branch_id, phone: '+2011' + String(Date.now()).slice(-8), confirm_new: true });
  patient = c.data;
  const now = new Date(), start = new Date(now.getTime() + 60000), end = new Date(now.getTime() + 31 * 60000);
  appt = (await api(IT, 'POST', '/api/appointments', { branch_id, patient_id: patient.id, starts_at: start.toISOString(), ends_at: end.toISOString() })).data;
});
after(async () => { await api(IT, 'DELETE', `/api/appointments/${appt.id}`); await app.close(); await pool.end(); });

test('catalogue: 50 procedures in 12 categories, 3 price lists, 10 conditions', () => {
  assert.equal(cat.procedures.length, 50); assert.equal(cat.categories.length, 12); assert.equal(cat.priceLists.length, 3); assert.equal(cat.conditions.length, 10);
  assert.equal(new Set(cat.procedures.map((p: any) => p.category)).size, 12);
});

test('clinical entry is refused until the patient is Checked In', async () => {
  const body = { procedure_id: proc('C02').id, teeth: [{ tooth: 16 }] };
  const locked = await api(DOCTOR, 'POST', `/api/patients/${patient.id}/operations`, body);
  assert.equal(locked.status, 403); assert.match(locked.data.message, /Clinical entry is locked/);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/appointments/${appt.id}`, { status: 'checked_in' })).status, 200);
  assert.equal((await api(DOCTOR, 'POST', `/api/patients/${patient.id}/operations`, body)).status, 201);
  assert.equal((await api(VIEWER, 'POST', `/api/patients/${patient.id}/operations`, body)).status, 403);
  assert.equal((await api(ACCOUNTS, 'POST', `/api/patients/${patient.id}/operations`, body)).status, 403);
});

test('charting rules: surface procedures need a surface, unknown teeth are refused, price follows the price list', async () => {
  const vip = cat.priceLists.find((p: any) => p.name === 'VIP');
  assert.equal((await api(DOCTOR, 'POST', `/api/patients/${patient.id}/operations`, { procedure_id: proc('R01').id, teeth: [{ tooth: 26, surfaces: [] }] })).status, 400);
  assert.equal((await api(DOCTOR, 'POST', `/api/patients/${patient.id}/operations`, { procedure_id: proc('C02').id, teeth: [{ tooth: 99 }] })).status, 400);
  const r = await api(DOCTOR, 'POST', `/api/patients/${patient.id}/operations`, { procedure_id: proc('R01').id, price_list_id: vip.id, teeth: [{ tooth: 26, surfaces: ['O', 'D'] }, { tooth: 27, surfaces: ['M'] }] });
  assert.equal(r.data.ids.length, 2);
  const chart = (await api(DOCTOR, 'GET', `/api/patients/${patient.id}/chart`)).data;
  const filling = chart.operations.find((o: any) => o.tooth === 26);
  assert.equal(Number(filling.price), 1080); assert.deepEqual(filling.surfaces, ['O', 'D']); assert.equal(filling.status, 'planned');
  assert.equal((await api(DOCTOR, 'POST', `/api/patients/${patient.id}/conditions`, { condition_id: cat.conditions[0].id, tooth: 36, surfaces: ['O'] })).status, 201);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/operations/${filling.id}`, { price: 500 })).status, 403);     // doctors cannot change prices
  assert.equal((await api(IT, 'PATCH', `/api/operations/${filling.id}`, { discount: 80 })).status, 200);
});

test('invoice: only completed, uninvoiced procedures; then it is locked', async () => {
  const chart = (await api(IT, 'GET', `/api/patients/${patient.id}/chart`)).data;
  const crown = chart.operations.find((o: any) => o.code === 'C02'), f26 = chart.operations.find((o: any) => o.tooth === 26), f27 = chart.operations.find((o: any) => o.tooth === 27);
  assert.equal((await api(ACCOUNTS, 'POST', '/api/invoices', { patient_id: patient.id, operation_ids: [crown.id] })).status, 400);   // still planned
  for (const o of [crown, f26]) assert.equal((await api(DOCTOR, 'PATCH', `/api/operations/${o.id}`, { status: 'completed' })).status, 200);
  const inv = await api(ACCOUNTS, 'POST', '/api/invoices', { patient_id: patient.id, operation_ids: [crown.id, f26.id], discount: 100 });
  assert.equal(inv.status, 201);
  const full = (await api(ACCOUNTS, 'GET', `/api/invoices/${inv.data.id}`)).data;
  assert.equal(Number(full.total), 5500 + (1080 - 80) - 100); assert.equal(full.lines.length, 2); assert.equal(full.status, 'unpaid');
  assert.equal((await api(ACCOUNTS, 'POST', '/api/invoices', { patient_id: patient.id, operation_ids: [crown.id] })).status, 400);   // already invoiced
  assert.equal((await api(IT, 'PATCH', `/api/operations/${crown.id}`, { price: 1 })).status, 400);                                     // locked
  assert.equal((await api(IT, 'DELETE', `/api/operations/${crown.id}`)).status, 400);
  assert.equal((await api(IT, 'DELETE', `/api/operations/${f27.id}`)).status, 200);
  await moneyOk(patient.id);
});

test('payments: part payment, over payment kept as credit, credit applied to the next invoice, credit note, delete', async () => {
  let m = await moneyOk(patient.id); const inv = m.invoices[0]; assert.equal(Number(inv.remaining), 6400);
  assert.equal((await api(VIEWER, 'POST', '/api/payments', { patient_id: patient.id, amount: 10 })).status, 403);
  assert.equal((await api(ACCOUNTS, 'POST', '/api/payments', { patient_id: patient.id, amount: 0 })).status, 400);
  assert.equal((await api(ACCOUNTS, 'POST', '/api/payments', { patient_id: patient.id, amount: 2000, method: 'cash', invoice_id: inv.id })).status, 201);
  m = await moneyOk(patient.id); assert.equal(Number(m.invoices[0].remaining), 4400); assert.equal(m.invoices[0].status, 'part_paid');
  assert.equal((await api(ACCOUNTS, 'POST', `/api/invoices/${inv.id}/credit-notes`, { amount: 5000, reason: 'too much' })).status, 400);
  assert.equal((await api(ACCOUNTS, 'POST', `/api/invoices/${inv.id}/credit-notes`, { amount: 400, reason: 'Goodwill discount after a delay' })).status, 201);
  const big = await api(ACCOUNTS, 'POST', '/api/payments', { patient_id: patient.id, amount: 5000, method: 'card' });
  m = await moneyOk(patient.id); assert.equal(Number(m.invoices[0].remaining), 0); assert.equal(m.invoices[0].status, 'paid'); assert.equal(Number(m.credit), 1000); assert.equal(Number(m.balance), 0);
  // a new completed procedure, invoiced: the 1,000 credit is used at once
  const op = await api(DOCTOR, 'POST', `/api/patients/${patient.id}/operations`, { procedure_id: proc('S01').id, teeth: [{ tooth: 48 }], status: 'completed' });
  const inv2 = await api(ACCOUNTS, 'POST', '/api/invoices', { patient_id: patient.id, operation_ids: op.data.ids });
  m = await moneyOk(patient.id);
  const second = m.invoices.find((i: any) => i.id === inv2.data.id); assert.equal(Number(second.total), 600); assert.equal(Number(second.remaining), 0); assert.equal(Number(m.credit), 400);
  // deleting the big payment puts the debt back
  assert.equal((await api(ACCOUNTS, 'DELETE', `/api/payments/${big.data.id}`)).status, 200);
  m = await moneyOk(patient.id); assert.equal(Number(m.balance), 4000 + 600); assert.equal(Number(m.total_paid), 2000); assert.equal(Number(m.credit), 0);
});

test('whole organisation: stored totals equal the sums of the underlying rows', async () => {
  const r = await tx({ orgId }, (q) => q(`select (select sum(paid) from invoices) as inv_paid, (select sum(a.amount) from payment_allocations a join payments p on p.id = a.payment_id where p.deleted_at is null) as alloc,
    (select sum(balance) from patients) as bal, (select sum(total - credited - paid) from invoices where deleted_at is null) as owed, (select count(*) from invoices where total - credited - paid < 0) as overpaid`));
  assert.equal(r[0].inv_paid, r[0].alloc); assert.equal(r[0].bal, r[0].owed); assert.equal(Number(r[0].overpaid), 0);
});

test('invoice list: the row count and the money total stay separate', async () => {
  const r = await api(IT, 'GET', '/api/invoices?analytics=1');
  assert.ok(Number.isInteger(r.data.total) && r.data.total >= 1000 && r.data.total < 1000000, `row count was ${r.data.total}`);
  assert.ok(Number(r.data.totals.total) > r.data.total, 'money total is present');
  assert.equal(Math.round(Number(r.data.totals.total) - Number(r.data.totals.credited) - Number(r.data.totals.paid)), Math.round(Number(r.data.totals.remaining)));
});

test('speed: chart, invoice list with totals and payment list answer in under 2 seconds', async () => {
  const timed = async (label: string, path: string) => { const t = Date.now(); const r = await api(IT, 'GET', path); const ms = Date.now() - t; assert.equal(r.status, 200, label); assert.ok(ms < 2000, `${label} took ${ms} ms`); return ms; };
  console.log('milliseconds:', JSON.stringify({ chart: await timed('chart', `/api/patients/${patient.id}/chart`), invoices_with_totals: await timed('invoices', '/api/invoices?analytics=1'), unpaid_invoices: await timed('unpaid', '/api/invoices?f_status=unpaid&analytics=1'), payments_with_totals: await timed('payments', '/api/payments?analytics=1'), catalogue: await timed('catalog', '/api/catalog') }));
});
