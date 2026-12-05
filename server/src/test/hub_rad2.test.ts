/**
 * The two gaps of the radiology centre link (radcancel.ts): the clinic's cancellation REQUEST after the patient arrived, answered by the centre,
 * and credit notes on an issued monthly statement.
 * The clinic is a clinic of this test's own (ownclinic.ts), linked to the sample centre Nile Scan, so it never shares a link with hub_rad.test.ts,
 * which runs at the same time on the same database. The test ends its own link.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { hashPassword } from '../core/auth';
import { makeClinic, OwnClinic } from './ownclinic';

const CENTRE = 'it@nilescan.test', RECEPTION = 'reception@nilescan.test', RADIOGRAPHER = 'radiographer@nilescan.test', OTHER = 'it@deltadental.test';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const month = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).slice(0, 7);
let app: any, base = '', c: OwnClinic, centreOrg = '', DOCTOR = '', card: any, linkId = '', box: any, statementId = '', pat: { id: string; name: string };
const jar: Record<string, string> = {};
async function api(who: string, method: string, path: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); assert.equal(r.status, 201, `login ${who}`); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; headers.cookie = jar[who];
  const r = await fetch(base + path, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const asOrgQ = <T>(orgId: string, fn: (q: (sql: string, p?: any[]) => Promise<any[]>) => Promise<T>) => tx({ orgId } as any, fn);
const myOrder = async (id: string) => (await api(DOCTOR, 'GET', `/api/rad-orders/${id}`)).data;
const centreRef = async (id: string) => (await asOrgQ(centreOrg, (q) => q('select * from rad_referrals where id = $1', [id])))[0];
async function send(over: any = {}) {
  const r = await api(DOCTOR, 'POST', '/api/rad-orders', { patient_id: pat.id, centre_id: card.id, image_type: 'Panoramic', question: `Lower right pain ${c.stamp}`, payer: 'clinic', confirm: true, ...over });
  assert.equal(r.status, 201, r.txt); const o = await myOrder(r.data.id);
  return { o, r: (await asOrgQ(centreOrg, (q) => q('select * from rad_referrals where source_order_id = $1', [o.id])))[0] };
}
const arrive = async (refId: string) => assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${refId}`, { status: 'checked_in' })).status, 200);
async function deliver(refId: string, patientId: string) {
  const s = await api(RADIOGRAPHER, 'POST', '/api/r/studies', { patient_id: patientId, kind: 'panoramic', title: `Panoramic ${c.stamp}` }); assert.equal(s.status, 201, s.txt);
  assert.equal((await api(RADIOGRAPHER, 'POST', `/api/studies/${s.data.id}/files`, undefined, { type: 'image/png', name: 'pano.png', data: PNG })).status, 201);
  assert.equal((await api(RADIOGRAPHER, 'PATCH', `/api/r/rad-referrals/${refId}`, { study_id: s.data.id, status: 'acquired' })).status, 200);
  const d = await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${refId}/deliver-pictures`); assert.equal(d.status, 201, d.txt);
}
const ask = (orderId: string, reason = 'The patient decided to have the picture at a hospital') => api(DOCTOR, 'POST', `/api/rad-orders/${orderId}/cancel-request`, { reason });
const requestOf = async (refId: string) => (await api(CENTRE, 'GET', `/api/radiology/cancel-requests?referral=${refId}`)).data.rows[0];
const bills = () => c.sql((q) => q(`select id, amount, paid, title from expenses where associate_id = $1 and deleted_at is null order by number`, [card.id]));
const clinicAudit = (entity: string, id: string) => c.sql((q) => q(`select summary from audit_log where entity = $1 and entity_id = $2`, [entity, id]));
const centreAudit = (entity: string, id: string) => asOrgQ(centreOrg, (q) => q(`select summary from audit_log where entity = $1 and entity_id = $2`, [entity, id]));

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  centreOrg = (await pool.query(`select id from organisations where name like 'Nile Scan%'`)).rows[0].id;
  c = await makeClinic('radcredit', () => base);
  // a dentist of this clinic: referrals are sent by a dentist
  DOCTOR = `dentist@radcredit-${c.stamp}.test`;
  await c.sql(async (q: any) => {
    const [g] = await q(`select id from permission_groups where org_id = $1 and name = 'IT'`, [c.orgId]);
    const [u] = await q('insert into users(email, name, password_hash) values ($1,$2,$3) returning id', [DOCTOR, `Dr. Test ${c.stamp.slice(-5)}`, hashPassword('Demo@2026')]);
    await q('insert into memberships(org_id, user_id, group_ids, is_doctor) values ($1,$2,$3,true)', [c.orgId, u.id, [g.id]]);
  });
  pat = await c.patient({ name: `مريض أشعة ${c.stamp.slice(-6)}` });
  card = (await api(c.it, 'POST', '/api/r/associates', { kind: 'radiology', name: `Scan centre ${c.stamp}` })).data;
  box = (await api(c.it, 'POST', '/api/r/treasuries', { name: `Box ${c.stamp}`, kind: 'cash', opening: 5000 })).data;
  const code = (await api(CENTRE, 'GET', '/api/radiology/link')).data.code;
  const l = await api(c.it, 'POST', `/api/associates/${card.id}/rad-link`, { code }); assert.equal(l.status, 201, l.txt);
  linkId = (await api(CENTRE, 'GET', '/api/radiology/link')).data.clinics.find((x: any) => x.clinic_name.includes(c.stamp) && !x.unlinked_at).id;
  // this clinic's own price, so the numbers below do not depend on the centre's own price, which another test changes
  assert.equal((await api(CENTRE, 'PUT', '/api/radiology/prices', { image_type: 'Panoramic', price: 300, link_id: linkId })).status, 200);
});
after(async () => { await api(c.it, 'DELETE', `/api/associates/${card.id}/rad-link`); await app.close(); await pool.end(); });

test('before arrival the clinic still cancels at once; after arrival it asks, one request at a time; the referral does not move while it waits; withdraw and refuse', async () => {
  const early = await send(); assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${early.o.id}/cancel`, { reason: 'Patient travelled' })).status, 201);
  assert.equal((await myOrder(early.o.id)).state, 'cancelled'); assert.equal((await centreRef(early.r.id)).status, 'cancelled');
  assert.equal((await ask(early.o.id)).status, 400, 'nothing to ask about a cancelled referral');
  const b = await send(); assert.equal((await ask(b.o.id)).status, 400, 'before arrival there is nothing to ask: the clinic cancels at once');
  await arrive(b.r.id);
  const no = await api(DOCTOR, 'POST', `/api/rad-orders/${b.o.id}/cancel`, { reason: 'Changed the plan' }); assert.equal(no.status, 400); assert.match(no.data.message, /already arrived.*Ask the centre to cancel/);
  assert.equal((await ask(b.o.id, ' ')).status, 400, 'a reason is needed'); assert.equal((await api(c.viewer, 'POST', `/api/rad-orders/${b.o.id}/cancel-request`, { reason: 'not allowed' })).status, 403);
  const a1 = await ask(b.o.id); assert.equal(a1.status, 201, a1.txt);
  let o = await myOrder(b.o.id); assert.equal(o.cancel_state, 'asked'); assert.equal(o.state, 'arrived', 'nothing is cancelled yet');
  assert.equal((await ask(b.o.id)).status, 400, 'one open request per referral');
  await assert.rejects(asOrgQ(centreOrg, (q) => q(`insert into rad_cancel_requests(org_id, referral_id, clinic_org_id, order_id, clinic_name, status_at_request, payer, reason) values ($1,$2,$3,$4,'x','checked_in','clinic','again')`, [centreOrg, b.r.id, c.orgId, b.o.id])), /duplicate key/, 'the database itself refuses a second open request');
  // the centre sees it, with the count and the mark on the referral
  const list = (await api(CENTRE, 'GET', '/api/radiology/cancel-requests')).data; assert.ok(list.open >= 1); const mine = list.rows.find((x: any) => x.referral_id === b.r.id);
  assert.equal(mine.state, 'open'); assert.match(mine.reason, /hospital/); assert.equal(mine.order_number, b.o.number); assert.equal(mine.status_at_request, 'checked_in');
  const row = (await api(CENTRE, 'GET', `/api/r/rad-referrals?f_hub=yes&pageSize=200`)).data.rows.find((x: any) => x.id === b.r.id); assert.equal(row.cancel_asked, true);
  // while it waits, the referral does not move
  assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${b.r.id}`, { status: 'acquired' })).status, 400, 'no new status');
  assert.equal((await api(RECEPTION, 'POST', `/api/rad-referrals/${b.r.id}/cancel`, { reason: 'the centre cancels instead' })).status, 400, 'the centre answers the request instead of cancelling alone');
  assert.equal((await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${b.r.id}/deliver-pictures`)).status, 400, 'no delivery while it waits');
  // the clinic takes it back
  assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${b.o.id}/cancel-request/withdraw`)).status, 201); assert.equal((await myOrder(b.o.id)).cancel_state, 'withdrawn');
  assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${b.o.id}/cancel-request/withdraw`)).status, 400, 'nothing left to withdraw'); assert.equal((await requestOf(b.r.id)).state, 'withdrawn');
  // asked again, and the centre refuses with a reason the clinic reads
  assert.equal((await ask(b.o.id, 'Please cancel, the patient is abroad')).status, 201);
  const req = await requestOf(b.r.id); assert.equal(req.state, 'open');
  assert.equal((await api(c.it, 'POST', `/api/radiology/cancel-requests/${req.id}/refuse`, { reason: 'x y z' })).status, 403, 'a clinic cannot answer for the centre');
  assert.equal((await api(RECEPTION, 'POST', `/api/radiology/cancel-requests/${req.id}/refuse`, { reason: ' ' })).status, 400);
  assert.equal((await api(RECEPTION, 'POST', `/api/radiology/cancel-requests/${req.id}/refuse`, { reason: 'The pictures were already taken this morning' })).status, 201);
  assert.equal((await api(RECEPTION, 'POST', `/api/radiology/cancel-requests/${req.id}/accept`, { charge: 'none' })).status, 400, 'answered once');
  o = await myOrder(b.o.id); assert.equal(o.cancel_state, 'refused'); assert.match(o.cancel_answer, /already taken/); assert.equal(o.state, 'arrived');
  assert.deepEqual(o.cancel_log.map((e: any) => e.event), ['asked', 'withdrawn', 'asked', 'refused']); assert.ok(o.cancel_log.every((e: any) => e.at));
  assert.equal((await centreRef(b.r.id)).status, 'checked_in', 'the work goes on'); assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${b.r.id}`, { status: 'acquired' })).status, 400, 'still needs pictures, but no longer blocked by the request');
  // written down on both sides
  assert.ok((await clinicAudit('rad_order', b.o.id)).some((x: any) => /Cancellation of referral .* asked/.test(x.summary)) && (await clinicAudit('rad_order', b.o.id)).some((x: any) => /refused the cancellation/.test(x.summary)));
  assert.ok((await centreAudit('rad_cancel_request', req.id)).some((x: any) => /asked to cancel referral/.test(x.summary)) && (await centreAudit('rad_cancel_request', req.id)).some((x: any) => /refused/.test(x.summary)));
  // the walls: another clinic cannot ask or withdraw on this referral; the centre cannot ask; a third organisation sees no request
  assert.equal((await api(OTHER, 'POST', `/api/rad-orders/${b.o.id}/cancel-request`, { reason: 'not mine at all' })).status, 404);
  { const r = await api(CENTRE, 'POST', `/api/rad-orders/${b.o.id}/cancel-request`, { reason: 'the centre is not a clinic' }); assert.equal(r.status, 403); assert.equal(r.data.code, 'wrong_organisation_type'); }
  assert.equal((await asOrgQ(randomUUID(), (q) => q('select count(*)::int as n from rad_cancel_requests where referral_id = $1', [b.r.id])))[0].n, 0);
  assert.equal((await asOrgQ(c.orgId, (q) => q('select count(*)::int as n from rad_cancel_requests where referral_id = $1', [b.r.id])))[0].n, 0, 'the request rows belong to the centre');
});

test('accept with each charge: nothing, the full price, an amount with a note; the patient who pays carries no money fact; delivered pictures cannot be cancelled; the statement bills only the charges', async () => {
  const answer = async (orderId: string, refId: string, body: any) => { await arrive(refId); assert.equal((await ask(orderId)).status, 201); const req = await requestOf(refId); return api(CENTRE, 'POST', `/api/radiology/cancel-requests/${req.id}/accept`, body); };
  const none = await send(); assert.equal((await answer(none.o.id, none.r.id, { charge: 'none' })).status, 201);
  let o = await myOrder(none.o.id); assert.equal(o.state, 'cancelled'); assert.equal(o.cancel_state, 'accepted'); assert.equal(Number(o.cancel_charge), 0); assert.equal(o.cancelled_by, 'the clinic');
  let r = await centreRef(none.r.id); assert.equal(r.status, 'cancelled'); assert.equal(Number(r.cancel_charge), 0); assert.ok(r.cancelled_at);
  const full = await send(); assert.equal((await answer(full.o.id, full.r.id, { charge: 'full' })).status, 201);
  o = await myOrder(full.o.id); assert.equal(Number(o.cancel_charge), 300); assert.equal(Number(o.price), 300);
  const part = await send(); await arrive(part.r.id); assert.equal((await ask(part.o.id)).status, 201); const preq = await requestOf(part.r.id);
  for (const [body, why] of [[{ charge: 'amount', amount: 120 }, 'a note is needed'], [{ charge: 'amount', amount: 400, note: 'too much' }, 'not above the price'], [{ charge: 'amount', amount: 0, note: 'zero' }, 'above zero'], [{ charge: 'half' }, 'a known choice']] as const)
    assert.equal((await api(CENTRE, 'POST', `/api/radiology/cancel-requests/${preq.id}/accept`, body)).status, 400, why);
  assert.equal((await api(CENTRE, 'POST', `/api/radiology/cancel-requests/${preq.id}/accept`, { charge: 'amount', amount: 120, note: 'The patient was positioned and one picture was taken' })).status, 201);
  o = await myOrder(part.o.id); assert.equal(Number(o.cancel_charge), 120); assert.match(o.cancel_answer, /positioned/); assert.ok((await clinicAudit('rad_order', part.o.id)).some((x: any) => /accepted the cancellation.*charge 120/.test(x.summary)));
  assert.ok((await centreAudit('referral', part.r.id)).some((x: any) => /Cancellation accepted .* charge 120/.test(x.summary)));
  assert.equal((await api(CENTRE, 'PATCH', `/api/r/rad-referrals/${part.r.id}`, { price: 999 })).status, 400, 'the charge of a cancelled referral cannot change');
  // the patient pays at the centre: the charge stays there, the clinic reads only that the request was accepted
  const cash = await send({ payer: 'patient' }); assert.equal((await answer(cash.o.id, cash.r.id, { charge: 'full' })).status, 201);
  o = await myOrder(cash.o.id); assert.equal(o.cancel_state, 'accepted'); assert.equal(o.cancel_charge, null); assert.equal(o.price, null); assert.equal(o.cancel_log.at(-1).charge, null);
  assert.ok((await clinicAudit('rad_order', cash.o.id)).every((x: any) => !/\b300\b/.test(x.summary)), 'no amount crosses for a patient who pays'); r = await centreRef(cash.r.id); assert.equal(Number(r.cancel_charge), 300);
  // delivered pictures: no request, and the clinic is pointed to a corrected report or a credit note
  const done = await send(); await arrive(done.r.id); await deliver(done.r.id, done.r.patient_id);
  const late = await ask(done.o.id); assert.equal(late.status, 400); assert.match(late.data.message, /already delivered.*credit note/);
  const late2 = await api(DOCTOR, 'POST', `/api/rad-orders/${done.o.id}/cancel`, { reason: 'too late' }); assert.equal(late2.status, 400); assert.match(late2.data.message, /already delivered.*credit note/);
  // what the statement of this month bills for this clinic: the two charges and the delivered referral, nothing for "no charge" or for the patient who pays
  const can = (await api(CENTRE, 'GET', `/api/radiology/statements/billable?link=${linkId}&month=${month}`)).data;
  const byId = Object.fromEntries(can.rows.map((x: any) => [x.id, x]));
  assert.deepEqual(Object.keys(byId).sort(), [full.r.id, part.r.id, done.r.id].sort()); assert.equal(Number(byId[full.r.id].price), 300); assert.equal(byId[full.r.id].note, 'Cancellation charge'); assert.equal(Number(byId[part.r.id].price), 120); assert.equal(byId[done.r.id].note, null);
  assert.equal(Number(can.total), 720);
  const made = await api(CENTRE, 'POST', '/api/radiology/statements', { link_id: linkId, month }); assert.equal(made.status, 201, made.txt); statementId = made.data.id;
  assert.equal((await api(CENTRE, 'POST', `/api/radiology/statements/${statementId}/issue`)).status, 201);
  const b = await bills(); assert.equal(b.length, 1); assert.equal(Number(b[0].amount), 720); assert.equal(Number(b[0].paid), 0);
  assert.equal((await myOrder(full.o.id)).statement_number, made.data.number, 'the cancelled referral with a charge is on the statement');
});

test('credit notes: lower the bill once, line by line; a credit larger than what is owed needs a clear choice, keeps payments, and waits for the next statement', async () => {
  const pay = await api(c.it, 'POST', `/api/expenses/${(await bills())[0].id}/pay`, { amount: 200, treasury_id: box.id }); assert.equal(pay.status, 201, pay.txt);
  let st = (await api(CENTRE, 'GET', `/api/radiology/statements/${statementId}`)).data; assert.equal(st.pay_status, 'part_paid'); assert.equal(Number(st.balance), 520);
  const line = (n: number) => st.lines.find((l: any) => Number(l.price) === n);
  const delivered = st.lines.find((l: any) => l.note === null), full = st.lines.find((l: any) => Number(l.price) === 300 && l.note === 'Cancellation charge'), part = line(120);
  const credit = (body: any) => api(CENTRE, 'POST', `/api/radiology/statements/${statementId}/credit`, body);
  assert.equal((await credit({ lines: [{ line_id: delivered.id, amount: 100 }] })).status, 400, 'a reason is needed');
  assert.equal((await credit({ lines: [{ line_id: randomUUID(), amount: 10 }], reason: 'not a line of this statement' })).status, 400);
  assert.equal((await credit({ lines: [{ line_id: delivered.id, amount: 301 }], reason: 'more than the line' })).status, 400);
  assert.equal((await credit({ lines: [], reason: 'nothing chosen' })).status, 400);
  assert.equal((await api(c.it, 'POST', `/api/radiology/statements/${statementId}/credit`, { lines: [{ line_id: delivered.id, amount: 10 }], reason: 'a clinic cannot' })).status, 403);
  // one credit note of 100: the bill goes down by exactly 100, once
  const c1 = await credit({ lines: [{ line_id: delivered.id, amount: 100 }], reason: 'The second picture was not needed' }); assert.equal(c1.status, 201, c1.txt); assert.equal(c1.data.lowered, 100); assert.equal(c1.data.carried, 0);
  let b = await bills(); assert.equal(b.length, 1, 'no new bill: the same bill goes down'); assert.equal(Number(b[0].amount), 620); assert.equal(Number(b[0].paid), 200, 'the payment stays');
  st = (await api(CENTRE, 'GET', `/api/radiology/statements/${statementId}`)).data; assert.equal(Number(st.credited), 100); assert.equal(Number(st.net), 620); assert.equal(Number(st.balance), 420); assert.equal(st.credits.length, 1); assert.equal(Number(st.credits[0].total), -100);
  assert.equal(Number(st.lines.find((l: any) => l.id === delivered.id).left), 200);
  // reading again changes nothing
  await api(CENTRE, 'GET', `/api/radiology/statements/${statementId}`); await api(c.it, 'GET', `/api/associates/${card.id}/rad-statements`); assert.equal(Number((await bills())[0].amount), 620);
  // both sides show it
  let cs = (await api(c.it, 'GET', `/api/associates/${card.id}/rad-statements`)).data; const cn = cs.find((x: any) => x.kind === 'credit'), orig = cs.find((x: any) => x.kind === 'statement');
  assert.equal(Number(cn.total), -100); assert.equal(cn.credit_of_number, st.number); assert.match(cn.reason, /not needed/); assert.equal(Number(orig.bill), 620); assert.equal(orig.pay_status, 'part_paid');
  assert.ok((await clinicAudit('expense', b[0].id)).some((x: any) => /Credit note \d+ from Nile Scan .* went down by 100/.test(x.summary))); assert.ok((await centreAudit('rad_statement', c1.data.id)).some((x: any) => /Credit note .* 100/.test(x.summary)));
  // a credit note of 620 when 420 is owed: refused until the rest is kept for the next statement, with the numbers in the sentence
  const big = { lines: [{ line_id: full.id, amount: 300 }, { line_id: part.id, amount: 120 }, { line_id: delivered.id, amount: 200 }], reason: 'The whole month is credited after a complaint' };
  const no = await credit(big); assert.equal(no.status, 400); assert.match(no.data.message, /\(620\).*\(420\).*\(200\)/);
  assert.equal(Number((await bills())[0].amount), 620, 'a refused credit note changes nothing');
  const c2 = await credit({ ...big, rest: 'carry' }); assert.equal(c2.status, 201, c2.txt); assert.equal(c2.data.lowered, 420); assert.equal(c2.data.carried, 200);
  b = await bills(); assert.equal(Number(b[0].amount), 200, 'the bill went down to what was paid'); assert.equal(Number(b[0].paid), 200, 'payments already made stay');
  st = (await api(CENTRE, 'GET', `/api/radiology/statements/${statementId}`)).data; assert.equal(st.pay_status, 'paid'); assert.equal(Number(st.balance), 0); assert.equal(Number(st.credit_waiting), 200);
  assert.ok(st.lines.every((l: any) => Number(l.left) === 0)); assert.equal((await credit({ lines: [{ line_id: part.id, amount: 1 }], reason: 'nothing left' })).status, 400);
  assert.equal((await api(CENTRE, 'POST', `/api/radiology/statements/${c2.data.id}/credit`, { lines: [{ line_id: part.id, amount: 1 }], reason: 'a credit on a credit' })).status, 400);
  let bal = (await api(CENTRE, 'GET', '/api/radiology/balances')).data.find((x: any) => x.link_id === linkId); assert.deepEqual([bal.billed, bal.credited, bal.paid, bal.owed, bal.credit_waiting].map(Number), [720, 720, 200, 0, 200]);
  // the next statement: the 200 waiting comes off its bill, once
  const next = await send(); await arrive(next.r.id); await deliver(next.r.id, next.r.patient_id);
  const s2 = await api(CENTRE, 'POST', '/api/radiology/statements', { link_id: linkId, month }); assert.equal(s2.status, 201, s2.txt); assert.equal(Number(s2.data.total), 300);
  const i2 = await api(CENTRE, 'POST', `/api/radiology/statements/${s2.data.id}/issue`); assert.equal(i2.status, 201); assert.equal(Number(i2.data.credit_applied), 200); assert.equal(Number(i2.data.bill), 100);
  b = await bills(); assert.equal(b.length, 2); assert.equal(Number(b[1].amount), 100); assert.match(b[1].title, /less 200 credit/);
  bal = (await api(CENTRE, 'GET', '/api/radiology/balances')).data.find((x: any) => x.link_id === linkId); assert.equal(Number(bal.credit_waiting), 0); assert.equal(Number(bal.owed), 100);
  const third = await send(); await arrive(third.r.id); await deliver(third.r.id, third.r.patient_id);
  const s3 = await api(CENTRE, 'POST', '/api/radiology/statements', { link_id: linkId, month }); await api(CENTRE, 'POST', `/api/radiology/statements/${s3.data.id}/issue`);
  b = await bills(); assert.equal(Number(b[2].amount), 300, 'the credit was used once and is not taken twice');
  // clinic totals, start to end: billed 720 + 300 + 300, credited 720 (500 off the first bill, 200 off the second bill), paid 200
  assert.deepEqual([b.reduce((t: number, x: any) => t + Number(x.amount), 0), b.reduce((t: number, x: any) => t + Number(x.paid), 0)], [600, 200]);
  cs = (await api(c.it, 'GET', `/api/associates/${card.id}/rad-statements`)).data; assert.equal(cs.filter((x: any) => x.kind === 'credit').length, 2); assert.equal(Number(cs.find((x: any) => x.number === s2.data.number).carry_applied), 200);
  // the walls
  { const r = await api(OTHER, 'GET', `/api/radiology/statements/${statementId}`); assert.equal(r.status, 403); }
  assert.equal((await api(OTHER, 'GET', `/api/associates/${card.id}/rad-statements`)).status, 404);
  assert.equal((await asOrgQ(randomUUID(), (q) => q('select count(*)::int as n from rad_statements where credit_of = $1', [statementId])))[0].n, 0);
  assert.equal((await asOrgQ(c.orgId, (q) => q('select count(*)::int as n from rad_statements where credit_of = $1', [statementId])))[0].n, 0, 'the credit notes belong to the centre');
});
