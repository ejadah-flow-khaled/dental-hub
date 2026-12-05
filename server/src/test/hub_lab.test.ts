/** Tests for a dental lab that is its own organisation on the hub, linked to a clinic's lab orders. Smile Point is the clinic, Delta Dental Lab (an organisation of type dental_lab) is the lab. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';

const CLINIC = 'it@smilepoint.test', LAB = 'it@deltalab.test', VIEWER = 'viewer@smilepoint.test';
let app: any, base = '', clinicOrg = '', labOrg = '', patient: any, labAssoc: any, otherAssoc: any, code = '', order: any, caseRow: any;
const jar: Record<string, string> = {};
async function api(who: string, method: string, path: string, body?: any) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: jar[who] }, body: body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const item = `Hub crown ${Date.now()}`;
const myOrder = async () => (await api(CLINIC, 'GET', `/api/r/lab-orders?q=${encodeURIComponent(item)}`)).data.rows.find((r: any) => r.id === order.id);
const labCases = async () => (await api(LAB, 'GET', `/api/r/lab-cases?q=${encodeURIComponent('order ' + order.number)}&pageSize=50`)).data.rows.filter((r: any) => r.note === item);
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  clinicOrg = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id; labOrg = (await pool.query("select id from organisations where name = 'Delta Dental Lab'")).rows[0].id;
  patient = (await tx({ orgId: clinicOrg } as any, (q) => q('select p.id, p.file_no, pe.full_name, pe.phone from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null order by p.file_no limit 1')))[0];
  // the test owns two fresh lab cards, so it never depends on, or changes, the sample labs
  labAssoc = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `Hub lab ${Date.now()}` })).data; otherAssoc = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `Unlinked lab ${Date.now()}` })).data;
});
after(async () => { await app.close(); await pool.end(); });

test('link: the lab shows a code, a wrong code and a centre code are refused, a clinic has no lab code, the right code links the lab card', async () => {
  const l = await api(LAB, 'GET', '/api/labprod/link'); assert.equal(l.status, 200); code = l.data.code; assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  // a clinic has no lab code of its own (lab production is a lab's), and a code of another kind of organisation is not a lab code
  const own = await api(CLINIC, 'GET', '/api/labprod/link'); assert.equal(own.status, 403); assert.equal(own.data.code, 'wrong_organisation_type');
  const centreCode = (await api('it@nilescan.test', 'GET', '/api/radiology/link')).data.code; assert.match(centreCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await api(VIEWER, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status, 403, 'a viewer cannot link');
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code: 'AAAA-BBBB' })).status, 400, 'unknown code');
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code: centreCode })).status, 400, 'a radiology centre code is not a lab code');
  assert.equal((await api(LAB, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status, 403, 'a lab does not link labs');
  const ok = await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code: code.toLowerCase().replace('-', '') }); assert.equal(ok.status, 201); assert.match(ok.data.lab, /Delta/);
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status, 400, 'already linked');
  const card = (await api(CLINIC, 'GET', `/api/r/associates?f_kind=lab&q=${encodeURIComponent('Hub lab')}&pageSize=50`)).data.rows.find((r: any) => r.id === labAssoc.id); assert.equal(card.hub_linked, true); assert.match(card.hub_lab, /Delta/);
  const seen = (await api(LAB, 'GET', '/api/labprod/link')).data.clinics; assert.ok(seen.some((c: any) => /Smile/.test(c.clinic_name) && !c.unlinked_at));
});

test('send: the order becomes a case in the lab without the patient name; an unlinked lab, a second send, and outsiders are refused', async () => {
  order = (await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, item, teeth: [11, 21], shade: 'A2', due_on: '2026-12-20' })).data; order.number = (await myOrder()).number;
  const un = (await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: otherAssoc.id, item: 'Not linked order' })).data;
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${un.id}/send-to-hub`)).status, 400, 'the lab of this order is not linked');
  assert.equal((await api(VIEWER, 'POST', `/api/lab-orders/${order.id}/send-to-hub`)).status, 403);
  const sent = await api(CLINIC, 'POST', `/api/lab-orders/${order.id}/send-to-hub`); assert.equal(sent.status, 201); assert.ok(sent.data.number >= 1);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${order.id}/send-to-hub`)).status, 400, 'already sent');
  const o = await myOrder(); assert.equal(o.status, 'sent'); assert.equal(o.hub_stage, 'received'); assert.equal(o.hub_case_number, sent.data.number); assert.ok(o.sent_on);
  const cases = await labCases(); assert.equal(cases.length, 1); caseRow = cases[0];
  assert.match(caseRow.client, /Smile/); assert.equal(caseRow.patient_ref, `File ${patient.file_no} · order ${order.number}`); assert.equal(caseRow.from_hub, true); assert.deepEqual(caseRow.teeth, [11, 21]); assert.equal(caseRow.shade, 'A2');
  const raw = JSON.stringify(caseRow); assert.ok(!raw.includes(patient.full_name) && !(patient.phone && raw.includes(patient.phone)), 'the lab never gets the patient name or phone');
  { const peek = await api(CLINIC, 'GET', `/api/r/lab-cases?q=${encodeURIComponent('order ' + order.number)}&pageSize=50`); assert.equal(peek.status, 403, 'the clinic does not see inside the lab'); assert.equal(peek.data.code, 'wrong_organisation_type'); }
  assert.equal((await tx({ orgId: randomUUID() } as any, (q) => q('select count(*)::int as n from lab_cases where id = $1', [caseRow.id])))[0].n, 0, 'a third organisation sees nothing');
  { const r = await api(LAB, 'GET', `/api/r/lab-orders?q=${encodeURIComponent(item)}`); assert.equal(r.status, 403, 'the lab does not see the clinic order: lab orders are a clinic list'); assert.equal(r.data.code, 'wrong_organisation_type'); }
  const labLog = await tx({ orgId: labOrg } as any, (q) => q(`select summary from audit_log where entity = 'lab_case' and entity_id = $1`, [caseRow.id])); assert.ok(labLog.some((r: any) => /received from Smile/.test(r.summary)));
  const clinicLog = await tx({ orgId: clinicOrg } as any, (q) => q(`select summary from audit_log where entity = 'lab_order' and entity_id = $1`, [order.id])); assert.ok(clinicLog.some((r: any) => /Sent to the lab on the hub/.test(r.summary)), 'both sides have an audit line');
});

test('stages: what the lab does shows on the clinic order; delivery receives the order and makes one bill only', async () => {
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${caseRow.id}`, { stage: 'design' })).status, 200);
  let o = await myOrder(); assert.equal(o.hub_stage, 'design'); assert.equal(o.status, 'in_lab'); assert.equal(o.expense_id, null);
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${caseRow.id}`, { stage: 'delivered', price: 1500, qc: { fit: true, shade: true, finish: true } })).status, 200);
  o = await myOrder(); assert.equal(o.hub_stage, 'delivered'); assert.equal(o.status, 'received'); assert.ok(o.received_on); assert.equal(Number(o.cost), 1500, 'the lab price became the cost of the order'); assert.ok(o.expense_id);
  const bills = () => tx({ orgId: clinicOrg } as any, (q) => q(`select amount from expenses where title = $1 and deleted_at is null`, [`Lab order ${order.number}: ${item}`]));
  assert.equal((await bills()).length, 1); assert.equal(Number((await bills())[0].amount), 1500);
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${order.id}`, { status: 'delivered' })).status, 200); assert.equal((await bills()).length, 1, 'still one bill after the clinic marks it delivered');
});

test('remake: the clinic asks for a remake and the lab gets a new linked case with the reason; its delivery adds no second bill', async () => {
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${order.id}`, { status: 'remake', note: 'Shade too light' })).status, 200);
  const cases = await labCases(); assert.equal(cases.length, 2); const rm = cases.find((c: any) => c.is_remake); assert.ok(rm && rm.id !== caseRow.id); assert.equal(rm.remake_reason, 'Shade too light'); assert.equal(rm.stage, 'received');
  let o = await myOrder(); assert.equal(o.hub_case_number, rm.number); assert.equal(o.hub_stage, 'received'); assert.equal(o.status, 'remake');
  await api(LAB, 'PATCH', `/api/r/lab-cases/${caseRow.id}`, { note: item, stage: 'delivered' });   // the old case no longer drives the order
  await api(LAB, 'PATCH', `/api/r/lab-cases/${rm.id}`, { stage: 'milling' }); o = await myOrder(); assert.equal(o.hub_stage, 'milling'); assert.equal(o.status, 'in_lab');
  await api(LAB, 'PATCH', `/api/r/lab-cases/${rm.id}`, { stage: 'delivered', qc: { fit: true, shade: true, finish: true } }); o = await myOrder(); assert.equal(o.status, 'received');
  assert.equal((await tx({ orgId: clinicOrg } as any, (q) => q(`select count(*)::int as n from expenses where title = $1 and deleted_at is null`, [`Lab order ${order.number}: ${item}`])))[0].n, 1);
});

test('unlink: either side can end the link, and then no new order can be sent', async () => {
  assert.equal((await api(CLINIC, 'DELETE', `/api/associates/${labAssoc.id}/hub-link`)).status, 200);
  const o2 = (await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, item: 'After unlink' })).data;
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o2.id}/send-to-hub`)).status, 400);
  assert.ok((await api(LAB, 'GET', '/api/labprod/link')).data.clinics.some((c: any) => c.unlinked_at && c.unlinked_by === 'the clinic'));
  // link again, then the lab ends it
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status, 201);
  const mine = ((await tx({ orgId: clinicOrg } as any, (q) => q('select id from lab_links where associate_id = $1 and unlinked_at is null', [labAssoc.id]))) as any[])[0].id;   // this test's own link: other test files link the same two organisations at the same time
  const live = (await api(LAB, 'GET', '/api/labprod/link')).data.clinics.find((c: any) => c.id === mine);
  assert.equal((await api(CLINIC, 'POST', `/api/labprod/links/${live.id}/unlink`)).status, 403, 'a clinic cannot end the link from the lab side address');
  assert.equal((await api(LAB, 'POST', `/api/labprod/links/${live.id}/unlink`)).status, 201);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o2.id}/send-to-hub`)).status, 400, 'ended by the lab: sending is refused');
  const card = (await api(CLINIC, 'GET', `/api/r/associates?f_kind=lab&q=${encodeURIComponent('Hub lab')}&pageSize=50`)).data.rows.find((r: any) => r.id === labAssoc.id); assert.equal(card.hub_linked, false);
  // a new code replaces the old one for new links
  const fresh = (await api(LAB, 'POST', '/api/labprod/link/regenerate')).data.code; assert.notEqual(fresh, code);
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status, 400, 'the old code no longer links');
  await api(CLINIC, 'DELETE', `/api/r/associates/${labAssoc.id}`); await api(CLINIC, 'DELETE', `/api/r/associates/${otherAssoc.id}`);
});
