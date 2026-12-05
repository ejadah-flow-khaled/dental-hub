/**
 * Tests for the last part of the link between a clinic and a lab organisation: cancelling a case at any stage (at once before milling, by a request the lab
 * answers from milling on), what an accepted cancellation costs and how the next lab invoice bills it, and the lab's photos of the finished work.
 * Smile Point is the clinic, Delta Dental Lab (an organisation of type dental_lab) is the lab. The test owns its lab card, link, products, orders and cases, and never depends on counts,
 * because other test files use the same two organisations at the same time.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'fs';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { labPhotosRequired, photoOnDisk, setLabPhotosRequired, shipGuard } from '../modules/labcancel';

const CLINIC = 'it@smilepoint.test', LAB = 'it@deltalab.test', VIEWER = 'viewer@smilepoint.test';
const stamp = Date.now(), QC = { fit: true, shade: true, finish: true };
let app: any, base = '', clinicOrg = '', labOrg = '', patient: any, labAssoc: any, linkId = '', p1: any;
const jar: Record<string, string> = {};
async function login(who: string) { if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; } return jar[who]; }
async function api(who: string, method: string, path: string, body?: any) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: await login(who) }, body: body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
/** A picture sent the way the browser sends it: the raw bytes as the body, the name in a header. */
async function upload(who: string, caseId: string, data: Buffer, name = 'work.png', type = 'image/png') {
  const r = await fetch(`${base}/api/labprod/cases/${caseId}/photos`, { method: 'POST', headers: { 'content-type': type, 'x-file-name': encodeURIComponent(name), cookie: await login(who) }, body: new Uint8Array(data) });
  const txt = await r.text(); let data2: any = txt; try { data2 = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data: data2, txt };
}
async function download(who: string, path: string) { const r = await fetch(base + path, { headers: { cookie: await login(who) } }); return { status: r.status, type: r.headers.get('content-type'), bytes: Buffer.from(await r.arrayBuffer()) }; }
// a real one pixel PNG; a byte added after its end makes each picture different without breaking it
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const pic = (i: number) => Buffer.concat([PNG, Buffer.from([i, stamp % 251])]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0'), Buffer.alloc(40, 7), Buffer.from([0xff, 0xd9])]);

const asClinic = (fn: (q: any) => Promise<any[]>): Promise<any[]> => tx({ orgId: clinicOrg } as any, fn), asLab = (fn: (q: any) => Promise<any[]>): Promise<any[]> => tx({ orgId: labOrg } as any, fn);
const orderRow = async (id: string) => (await asClinic((q) => q('select * from lab_orders where id = $1', [id])))[0];
const caseOf = async (orderId: string) => (await asLab((q) => q('select c.* from lab_cases c where c.source_order_id = $1 order by c.number desc limit 1', [orderId])))[0];
const atLab = async (orderId: string, who = CLINIC) => api(who, 'GET', `/api/lab-orders/${orderId}/at-lab`);
const stage = async (caseId: string, s: string, extra: any = {}) => api(LAB, 'PATCH', `/api/r/lab-cases/${caseId}`, { stage: s, ...extra });
const requestOf = async (caseId: string) => (await api(LAB, 'GET', `/api/labprod/cancel-requests?case=${caseId}`)).data.rows[0];
const audit = async (as: typeof asLab, entity: string, id: string) => (await as((q) => q('select summary from audit_log where entity = $1 and entity_id = $2', [entity, id]))).map((r: any) => r.summary as string);
/** A new clinic order for the test's lab card, sent to the lab on the hub, then moved to a stage by the lab. Returns the order and the lab's case. */
async function orderAt(s: string | null, body: any = {}) {
  const o = await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, lab_product_id: p1.id, ...body }); assert.equal(o.status, 201, o.txt);
  const sent = await api(CLINIC, 'POST', `/api/lab-orders/${o.data.id}/send-to-hub`); assert.equal(sent.status, 201, sent.txt);
  const c = await caseOf(o.data.id);
  if (s) { const m = await stage(c.id, s, ['ready', 'shipped', 'delivered'].includes(s) ? { qc: QC } : {}); assert.equal(m.status, 200, m.txt); }
  return { o: await orderRow(o.data.id), c: await caseOf(o.data.id) };
}
async function clinicTotals() {
  const r = await api(CLINIC, 'GET', `/api/r/expenses?f_associate=${labAssoc.id}&pageSize=100&analytics=1`); assert.equal(r.status, 200);
  return { bills: r.data.total as number, amount: Number(r.data.totals.amount), paid: Number(r.data.totals.paid), remaining: Number(r.data.totals.remaining) };
}

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  clinicOrg = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id; labOrg = (await pool.query("select id from organisations where name = 'Delta Dental Lab'")).rows[0].id;
  patient = (await asClinic((q) => q('select p.id, p.file_no, pe.full_name, pe.phone from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null order by p.file_no limit 1')))[0];
  labAssoc = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `Cancel and photo lab ${stamp}` })).data;
  // another test file may replace the lab's link code while this one starts, so linking reads the code again when it is refused
  let linked = 0; for (let i = 0; i < 6 && linked !== 201; i++) { const code = (await api(LAB, 'GET', '/api/labprod/link')).data.code; linked = (await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status; }
  assert.equal(linked, 201, 'the test lab card is linked to the lab organisation');
  linkId = ((await tx({ orgId: clinicOrg } as any, (q) => q('select id from lab_links where associate_id = $1 and unlinked_at is null', [labAssoc.id]))) as any[])[0].id;   // link rows are behind the wall: read as a party
  p1 = (await api(LAB, 'POST', '/api/r/lab-products', { name: `Cancel test crown ${stamp}`, price: 1000, days: 3 })).data;
});
after(async () => {
  await api(CLINIC, 'DELETE', `/api/associates/${labAssoc.id}/hub-link`);   // ends only this test's own link (a second call is harmless)
  await api(LAB, 'DELETE', `/api/r/lab-products/${p1.id}`);
  await app.close(); await pool.end();
});

test('before milling the clinic still cancels at once, and a request is not the road there', async () => {
  const { o, c } = await orderAt('design', { teeth: [14] });
  const ask = await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'Too early for a request' }); assert.equal(ask.status, 400); assert.match(ask.data.message, /not started milling.*at once/);
  assert.equal((await requestOf(c.id)), undefined, 'no request was written');
  const done = await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-at-lab`, { reason: 'Patient changed the plan' }); assert.equal(done.status, 201, done.txt);
  const row = await orderRow(o.id); assert.equal(row.status, 'canceled'); assert.equal(row.hub_stage, 'cancelled'); assert.equal(row.hub_cancel_state, null, 'an immediate cancel is not a request');
  const cc = await caseOf(o.id); assert.ok(cc.cancelled_at); assert.equal(cc.cancel_charge, null); assert.equal(Number(cc.price), 1000, 'the price is untouched, and a case cancelled without a charge is never invoiced');
  assert.ok(!(await api(LAB, 'GET', `/api/labprod/invoiceable?link=${linkId}`)).data.some((x: any) => x.id === c.id));
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'again' })).status, 400, 'a canceled order takes no request');
});

test('from milling on the clinic sends a request: the order waits, the lab sees it with a count, the case stands still, a second request is refused, and it can be withdrawn', async () => {
  const { o, c } = await orderAt('milling', { teeth: [15] });
  // the old road still says no, and now points to the request
  const direct = await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-at-lab`, { reason: 'Too late?' }); assert.equal(direct.status, 400); assert.match(direct.data.message, /already started milling.*cancellation request/);
  assert.equal((await api(VIEWER, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'x' })).status, 403, 'a viewer cannot ask');
  assert.equal((await api(LAB, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'x' })).status, 403, 'another organisation cannot ask for the clinic');
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, {})).status, 400, 'a reason is needed');
  const ask = await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'The patient will not come back' }); assert.equal(ask.status, 201, ask.txt); assert.equal(ask.data.state, 'asked');
  let row = await orderRow(o.id); assert.equal(row.status, 'in_lab', 'nothing is cancelled yet'); assert.equal(row.hub_cancel_state, 'asked'); assert.equal(row.hub_cancel_reason, 'The patient will not come back');
  assert.equal((await caseOf(o.id)).cancelled_at, null);
  // what the clinic's order shows
  let seen = (await atLab(o.id)).data; assert.equal(seen.cancel.state, 'asked'); assert.equal(seen.cancel.log.length, 1); assert.equal(seen.cancel.log[0].event, 'asked'); assert.equal(seen.cancel.log[0].stage, 'milling'); assert.ok(Date.parse(seen.cancel.log[0].at) > 0, 'the history carries the time');
  const list = await api(CLINIC, 'GET', `/api/r/lab-orders?q=${o.number}&pageSize=50`); assert.equal(list.data.rows.find((r: any) => r.id === o.id).hub_cancel_state, 'asked', 'the order list shows it is waiting for the lab');
  // what the lab sees: the request with a count, on the case and on the board
  const reqs = (await api(LAB, 'GET', '/api/labprod/cancel-requests')).data; assert.ok(reqs.open >= 1); const mine = reqs.rows.find((r: any) => r.case_id === c.id);
  assert.ok(mine && mine.state === 'open' && mine.reason === 'The patient will not come back' && mine.stage_at_request === 'milling' && mine.order_number === o.number && Number(mine.price_at_request) === 1000);
  assert.ok(!JSON.stringify(reqs).includes(patient.full_name) && !(patient.phone && JSON.stringify(reqs).includes(patient.phone)), 'the request carries no patient name or phone');
  const card = (await api(LAB, 'GET', `/api/r/lab-cases?f_cancelled=false&q=${encodeURIComponent('order ' + o.number)}&pageSize=100`)).data.rows.find((r: any) => r.id === c.id); assert.equal(card.cancel_asked, true, 'the board card is marked');
  // the case stands still until the lab answers, and one request at a time
  const move = await stage(c.id, 'sintering'); assert.equal(move.status, 400); assert.match(move.data.message, /Answer the cancellation request/);
  const twice = await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'again' }); assert.equal(twice.status, 400); assert.match(twice.data.message, /already waiting/);
  // audit on both sides
  assert.ok((await audit(asLab, 'lab_cancel_request', mine.id)).some((s) => /Smile.*asked to cancel case.*The patient will not come back/.test(s)));
  assert.ok((await audit(asClinic, 'lab_order', o.id)).some((s) => /Cancellation asked from the lab on the hub/.test(s)));
  // withdraw: only the clinic, only while open
  assert.equal((await api(VIEWER, 'POST', `/api/lab-orders/${o.id}/cancel-request/withdraw`)).status, 403);
  assert.equal((await api(LAB, 'POST', `/api/lab-orders/${o.id}/cancel-request/withdraw`)).status, 403);
  const back = await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request/withdraw`); assert.equal(back.status, 201, back.txt);
  row = await orderRow(o.id); assert.equal(row.hub_cancel_state, 'withdrawn'); assert.equal(row.status, 'in_lab');
  assert.equal((await requestOf(c.id)).state, 'withdrawn'); assert.equal((await stage(c.id, 'sintering')).status, 200, 'the case goes on');
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request/withdraw`)).status, 400, 'nothing left to withdraw');
  assert.equal((await api(LAB, 'POST', `/api/labprod/cancel-requests/${mine.id}/accept`, { charge: 'none' })).status, 400, 'a withdrawn request cannot be answered');
  seen = (await atLab(o.id)).data; assert.deepEqual(seen.cancel.log.map((e: any) => e.event), ['asked', 'withdrawn'], 'both sides keep the history');
  assert.ok((await audit(asLab, 'lab_cancel_request', mine.id)).some((s) => /withdrew the cancellation request/.test(s))); assert.ok((await audit(asClinic, 'lab_order', o.id)).some((s) => /Cancellation request withdrawn/.test(s)));
  // after a withdrawal the clinic may ask again
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'Second thoughts' })).status, 201);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request/withdraw`)).status, 201);
});

test('the lab refuses with a reason: the case goes on and the clinic reads the reason', async () => {
  const { o, c } = await orderAt('finishing', { teeth: [16] });
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'Wrong shade ordered' })).status, 201);
  const r = await requestOf(c.id);
  assert.equal((await api(CLINIC, 'POST', `/api/labprod/cancel-requests/${r.id}/refuse`, { reason: 'x' })).status, 403, "the clinic cannot answer the lab's request, it does not even find it");
  assert.equal((await api(LAB, 'POST', `/api/labprod/cancel-requests/${r.id}/refuse`, {})).status, 400, 'a reason is needed');
  const no = await api(LAB, 'POST', `/api/labprod/cancel-requests/${r.id}/refuse`, { reason: 'The crown is finished, we can still change the shade' }); assert.equal(no.status, 201, no.txt);
  const row = await orderRow(o.id); assert.equal(row.hub_cancel_state, 'refused'); assert.equal(row.hub_cancel_answer, 'The crown is finished, we can still change the shade'); assert.equal(row.status, 'in_lab'); assert.equal(row.hub_stage, 'finishing');
  assert.equal((await caseOf(o.id)).cancelled_at, null); assert.equal((await stage(c.id, 'quality_check')).status, 200, 'the case goes on');
  const seen = (await atLab(o.id)).data; assert.equal(seen.cancel.state, 'refused'); assert.equal(seen.cancel.answer, 'The crown is finished, we can still change the shade'); assert.deepEqual(seen.cancel.log.map((e: any) => e.event), ['asked', 'refused']);
  assert.match(seen.cancel.log[1].by, /Delta/, 'the clinic sees the lab by its name, not by the name of a person at the lab');
  assert.equal((await api(LAB, 'POST', `/api/labprod/cancel-requests/${r.id}/refuse`, { reason: 'again' })).status, 400, 'answered once');
  assert.ok((await audit(asLab, 'lab_cancel_request', r.id)).some((s) => /refused.*The crown is finished/.test(s))); assert.ok((await audit(asClinic, 'lab_order', o.id)).some((s) => /Delta.*refused the cancellation.*The crown is finished/.test(s)));
  // refused is not the end: the clinic can ask again later
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request`, { reason: 'Still no' })).status, 201); assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.id}/cancel-request/withdraw`)).status, 201);
});

test('the lab accepts with one of three charges, and the next lab invoice bills exactly that: nothing twice, and the clinic totals move by the charges only', async () => {
  const none = await orderAt('milling', { teeth: [21] }), full = await orderAt('sintering', { teeth: [22] }), part = await orderAt('quality_check', { teeth: [23] }), kept = await orderAt('delivered', { teeth: [24] });
  for (const x of [none, full, part]) assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${x.o.id}/cancel-request`, { reason: `Stop ${x.o.number}` })).status, 201);
  const rNone = await requestOf(none.c.id), rFull = await requestOf(full.c.id), rPart = await requestOf(part.c.id);
  const before = await clinicTotals();   // holds the per order bill of the delivered order (1,000) and nothing for the three open ones

  // the choices are checked
  const acc = (id: string, body: any, who = LAB) => api(who, 'POST', `/api/labprod/cancel-requests/${id}/accept`, body);
  assert.equal((await acc(rPart.id, {})).status, 400, 'a charge must be chosen'); assert.equal((await acc(rPart.id, { charge: 'half' })).status, 400);
  assert.equal((await acc(rPart.id, { charge: 'amount', amount: 0, note: 'x' })).status, 400, 'zero is "nothing", not an amount');
  assert.equal((await acc(rPart.id, { charge: 'amount', amount: 1500, note: 'x' })).status, 400, 'not above the price of the case');
  assert.equal((await acc(rPart.id, { charge: 'amount', amount: 350 })).status, 400, 'an amount needs a note');
  assert.equal((await acc(rPart.id, { charge: 'none' }, CLINIC)).status, 403, 'the clinic cannot accept its own request');
  assert.equal((await caseOf(part.o.id)).cancelled_at, null, 'nothing changed by the refused tries');

  // nothing
  const a0 = await acc(rNone.id, { charge: 'none' }); assert.equal(a0.status, 201, a0.txt); assert.equal(a0.data.charge, 0);
  let c = await caseOf(none.o.id), o = await orderRow(none.o.id);
  assert.ok(c.cancelled_at); assert.equal(c.cancel_reason, `Stop ${none.o.number}`); assert.equal(Number(c.cancel_charge), 0); assert.equal(Number(c.price), 0); assert.equal(c.stage_log.at(-1).stage, 'cancelled');
  assert.equal(o.status, 'canceled'); assert.equal(o.hub_stage, 'cancelled'); assert.equal(o.hub_cancel_state, 'accepted'); assert.equal(Number(o.hub_cancel_charge), 0); assert.equal(Number(o.cost), 0); assert.equal(o.expense_id, null);
  assert.ok(!(await api(LAB, 'GET', `/api/r/lab-cases?f_cancelled=false&q=${encodeURIComponent('order ' + none.o.number)}&pageSize=100`)).data.rows.some((r: any) => r.id === c.id), 'the case left the board');
  assert.equal((await stage(c.id, 'finishing')).status, 400, 'a cancelled case does not move on');
  // the full price
  const a1 = await acc(rFull.id, { charge: 'full' }); assert.equal(a1.status, 201, a1.txt); assert.equal(a1.data.charge, 1000);
  c = await caseOf(full.o.id); o = await orderRow(full.o.id); assert.equal(Number(c.cancel_charge), 1000); assert.equal(Number(c.price), 1000); assert.equal(Number(o.hub_cancel_charge), 1000); assert.equal(Number(o.cost), 1000); assert.equal(o.status, 'canceled');
  // an amount with a note
  const a2 = await acc(rPart.id, { charge: 'amount', amount: 350, note: 'Milling and sintering were done' }); assert.equal(a2.status, 201, a2.txt); assert.equal(a2.data.charge, 350);
  c = await caseOf(part.o.id); o = await orderRow(part.o.id); assert.equal(Number(c.cancel_charge), 350); assert.equal(Number(c.price), 350); assert.equal(c.cancel_charge_note, 'Milling and sintering were done'); assert.equal(Number(o.cost), 350); assert.equal(o.hub_cancel_answer, 'Milling and sintering were done');
  assert.equal((await acc(rPart.id, { charge: 'none' })).status, 400, 'answered once');
  const seen = (await atLab(part.o.id)).data; assert.equal(seen.cancel.state, 'accepted'); assert.equal(seen.cancel.charge, 350); assert.equal(seen.stage, 'cancelled'); assert.deepEqual(seen.cancel.log.map((e: any) => e.event), ['asked', 'accepted']); assert.equal(seen.cancel.log[1].charge, 350);
  const hist = (await api(LAB, 'GET', `/api/labprod/cancel-requests?case=${part.c.id}`)).data.rows[0]; assert.equal(hist.state, 'accepted'); assert.equal(hist.charge_kind, 'amount'); assert.equal(Number(hist.charge), 350); assert.ok(hist.answered_at && hist.asked_at, 'the lab keeps the history with times');
  assert.ok((await audit(asLab, 'lab_case', part.c.id)).some((s) => /Cancellation accepted for Smile.*charge 350.*Milling and sintering were done/.test(s))); assert.ok((await audit(asClinic, 'lab_order', part.o.id)).some((s) => /Delta.*accepted the cancellation.*charge 350.*lab invoice/.test(s)));
  assert.ok((await audit(asClinic, 'lab_order', none.o.id)).some((s) => /accepted the cancellation.*no charge/.test(s)));

  // accepting wrote no bill in the clinic: the charge comes by the lab invoice only
  assert.deepEqual(await clinicTotals(), before, 'the clinic totals did not move when the lab accepted');
  // what the lab can invoice now: the delivered case and the two charged cancellations, never the free one
  const inv = (await api(LAB, 'GET', `/api/labprod/invoiceable?link=${linkId}`)).data, ids = inv.map((x: any) => x.id);
  assert.ok(ids.includes(kept.c.id) && ids.includes(full.c.id) && ids.includes(part.c.id) && !ids.includes(none.c.id));
  const line = inv.find((x: any) => x.id === part.c.id); assert.equal(Number(line.price), 350); assert.equal(line.cancelled, true); assert.match(line.product, /^Cancellation charge: Cancel test crown/);
  assert.equal((await api(LAB, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [none.c.id] })).status, 400, 'a cancellation without a charge cannot be invoiced');
  const made = await api(LAB, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [kept.c.id, full.c.id, part.c.id] }); assert.equal(made.status, 201, made.txt); assert.equal(made.data.total, 2350);
  assert.equal((await api(LAB, 'POST', '/api/labprod/invoices', { link_id: linkId, case_ids: [part.c.id] })).status, 400, 'a case is on one invoice only');
  assert.deepEqual(await clinicTotals(), before, 'a draft changes nothing in the clinic');
  const issued = await api(LAB, 'POST', `/api/labprod/invoices/${made.data.id}/issue`); assert.equal(issued.status, 201, issued.txt); assert.equal(issued.data.replaced, 1, 'only the delivered order had a per order bill to replace');
  const after2 = await clinicTotals();
  assert.equal(after2.amount, before.amount + 1350, 'the clinic owes exactly the two charges more: 1,000 + 350; the delivered order is still billed once');
  assert.equal(after2.paid, before.paid); assert.equal(after2.bills, before.bills, 'one invoice bill took the place of one per order bill');
  const bills = await Promise.all([kept, full, part].map(async (x) => (await orderRow(x.o.id)).expense_id)); assert.ok(bills[0] && bills[0] === bills[1] && bills[1] === bills[2], 'all three orders point to the one invoice bill');
  assert.equal((await orderRow(none.o.id)).expense_id, null, 'the free cancellation has no bill');
  const sheet = (await api(LAB, 'GET', `/api/labprod/invoices/${made.data.id}`)).data; assert.equal(sheet.lines.length, 3); assert.ok(sheet.lines.some((l: any) => /^Cancellation charge/.test(l.product) && Number(l.price) === 350 && l.order_number === part.o.number));
  assert.ok(!(await api(LAB, 'GET', `/api/labprod/invoiceable?link=${linkId}`)).data.some((x: any) => [kept.c.id, full.c.id, part.c.id].includes(x.id)), 'nothing is left to bill a second time');
});

test('a delivered case, and an order already received in the clinic, cannot be cancelled; the status field keeps its rule', async () => {
  const done = await orderAt('delivered', { teeth: [31] });
  const no = await api(CLINIC, 'POST', `/api/lab-orders/${done.o.id}/cancel-request`, { reason: 'We changed our mind' }); assert.equal(no.status, 400); assert.match(no.data.message, /already received|already delivered/); assert.match(no.data.message, /remake or a credit note/);
  assert.equal(await requestOf(done.c.id), undefined);
  // the clinic marked the order received by hand while the lab is still working: no cancellation either
  const hand = await orderAt('milling', { teeth: [32] });
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${hand.o.id}`, { status: 'received' })).status, 200);
  const no2 = await api(CLINIC, 'POST', `/api/lab-orders/${hand.o.id}/cancel-request`, { reason: 'x' }); assert.equal(no2.status, 400); assert.match(no2.data.message, /already received/);
  // the usual status field from milling on is still refused, and writes nothing on either side
  const late = await orderAt('milling', { teeth: [33] });
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/lab-orders/${late.o.id}`, { status: 'canceled' })).status, 400);
  const row = await orderRow(late.o.id); assert.equal(row.status, 'in_lab'); assert.equal(row.hub_cancel_state, null); assert.equal((await caseOf(late.o.id)).cancelled_at, null);
  // a case of the lab's own (not from a clinic) has no request road at all
  assert.equal((await api(LAB, 'POST', `/api/labprod/cancel-requests/${randomUUID()}/accept`, { charge: 'none' })).status, 404);
});

test('photos of the finished work: added at ready or shipped, six at most, pictures only, stored once, seen by the clinic, removable until delivery, kept after it', async () => {
  const { o, c } = await orderAt('milling', { teeth: [41] });
  assert.equal((await upload(LAB, c.id, pic(1))).status, 400, 'not before the work is ready');
  assert.equal((await stage(c.id, 'ready', { qc: QC })).status, 200);
  assert.equal((await upload(CLINIC, c.id, pic(1))).status, 403, 'the clinic cannot add to the lab case');
  assert.notEqual((await upload(VIEWER, c.id, pic(1))).status, 201);
  const first = await upload(LAB, c.id, pic(1), 'صورة التاج.png'); assert.equal(first.status, 201, first.txt); assert.equal(first.data.duplicate, false);
  const again = await upload(LAB, c.id, pic(1), 'same again.png'); assert.equal(again.status, 201); assert.equal(again.data.duplicate, true); assert.equal(again.data.id, first.data.id, 'the same picture is stored once');
  // wrong files
  const pdf = await upload(LAB, c.id, Buffer.from('%PDF-1.4 not a picture'), 'x.png'); assert.equal(pdf.status, 400); assert.match(pdf.data.message, /Only pictures/);
  assert.equal((await upload(LAB, c.id, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), 'x.svg', 'image/svg+xml')).status, 400, 'no SVG');
  assert.equal((await upload(LAB, c.id, Buffer.alloc(0))).status, 400, 'no empty file');
  const big = await upload(LAB, c.id, Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024)])); assert.equal(big.status, 400); assert.match(big.data.message, /larger than 8 MB/);
  const jpg = await upload(LAB, c.id, JPEG, 'side.jpg', 'image/jpeg'); assert.equal(jpg.status, 201, jpg.txt);
  // six at most
  for (let i = 2; i <= 5; i++) assert.equal((await upload(LAB, c.id, pic(i), `p${i}.png`)).status, 201);
  const seventh = await upload(LAB, c.id, pic(9), 'p7.png'); assert.equal(seventh.status, 400); assert.match(seventh.data.message, /at most 6/);
  let lab = (await api(LAB, 'GET', `/api/labprod/cases/${c.id}/photos`)).data; assert.equal(lab.photos.length, 6); assert.equal(lab.can_add, true); assert.equal(lab.can_remove, true); assert.equal(lab.photos[0].name, 'صورة التاج.png'); assert.equal(lab.photos[1].mime, 'image/jpeg');
  assert.ok(fs.existsSync(photoOnDisk(labOrg, first.data.id)), 'the picture is in the file store of the lab');
  // the clinic sees them on its order, and only through its own order
  let seen = (await atLab(o.id)).data; assert.equal(seen.photos.length, 6); assert.equal(seen.stage, 'ready'); assert.equal((await orderRow(o.id)).hub_photos, 6);
  assert.equal((await api(CLINIC, 'GET', `/api/r/lab-orders?q=${o.number}&pageSize=50`)).data.rows.find((r: any) => r.id === o.id).hub_photos, 6, 'the order list knows there are photos');
  const got = await download(CLINIC, `/api/lab-orders/${o.id}/photos/${first.data.id}`); assert.equal(got.status, 200); assert.equal(got.type, 'image/png'); assert.ok(got.bytes.equals(pic(1)), 'the clinic gets the very picture the lab added');
  assert.equal((await download(LAB, `/api/labprod/photos/${first.data.id}`)).status, 200); assert.equal((await download(CLINIC, `/api/labprod/photos/${first.data.id}`)).status, 403, "the lab's own address is closed to the clinic");
  assert.equal((await download(LAB, `/api/lab-orders/${o.id}/photos/${first.data.id}`)).status, 403, 'another organisation cannot use the clinic order');
  assert.equal((await download(VIEWER, `/api/lab-orders/${o.id}/photos/${first.data.id}`)).status, 200, 'whoever may see lab orders in the clinic may see the photos');
  const other = await orderAt('ready', { teeth: [42] }); const foreign = await upload(LAB, other.c.id, pic(7), 'other.png'); assert.equal(foreign.status, 201);
  assert.equal((await download(CLINIC, `/api/lab-orders/${o.id}/photos/${foreign.data.id}`)).status, 404, 'a photo of another case is not reachable through this order');
  for (const t of ['lab_case_photos', 'lab_cancel_requests']) assert.equal((await tx({ orgId: randomUUID() } as any, (q) => q(`select count(*)::int as n from ${t}`)) as any[])[0].n, 0, `a third organisation sees no ${t}`);
  assert.equal((await asClinic((q) => q('select count(*)::int as n from lab_case_photos'))) [0].n, 0, 'the clinic reads no lab photo row directly'); assert.equal((await asClinic((q) => q('select count(*)::int as n from lab_cancel_requests')))[0].n, 0);
  assert.ok(!JSON.stringify(seen).includes(patient.full_name));
  // audit on both sides
  assert.ok((await audit(asLab, 'lab_case_photo', first.data.id)).some((s) => /Photo added to case/.test(s))); assert.ok((await audit(asClinic, 'lab_order', o.id)).some((s) => /Delta.*added a photo of the finished work/.test(s)));
  // remove, while not delivered
  assert.equal((await api(CLINIC, 'DELETE', `/api/labprod/photos/${jpg.data.id}`)).status, 403);
  assert.equal((await api(LAB, 'DELETE', `/api/labprod/photos/${jpg.data.id}`)).status, 200);
  assert.ok(!fs.existsSync(photoOnDisk(labOrg, jpg.data.id)), 'the removed picture left the file store');
  seen = (await atLab(o.id)).data; assert.equal(seen.photos.length, 5); assert.equal((await orderRow(o.id)).hub_photos, 5); assert.equal((await download(CLINIC, `/api/lab-orders/${o.id}/photos/${jpg.data.id}`)).status, 404);
  assert.ok((await audit(asClinic, 'lab_order', o.id)).some((s) => /removed a photo/.test(s)));
  assert.equal((await upload(LAB, c.id, pic(9), 'at shipped.png')).status, 201, 'there is room again');   // and it is still the ready stage
  assert.equal((await stage(c.id, 'shipped')).status, 200); assert.equal((await upload(LAB, c.id, pic(10), 'late.png')).status, 400, 'six again');
  // delivered: the photos stay with the order, nothing is added or removed
  assert.equal((await stage(c.id, 'delivered')).status, 200);
  lab = (await api(LAB, 'GET', `/api/labprod/cases/${c.id}/photos`)).data; assert.equal(lab.can_add, false); assert.equal(lab.can_remove, false); assert.equal(lab.photos.length, 6);
  const keep = await api(LAB, 'DELETE', `/api/labprod/photos/${first.data.id}`); assert.equal(keep.status, 400); assert.match(keep.data.message, /delivered/);
  assert.equal((await upload(LAB, c.id, pic(11))).status, 400);
  seen = (await atLab(o.id)).data; assert.equal(seen.photos.length, 6); assert.equal(seen.stage, 'delivered'); assert.equal((await download(CLINIC, `/api/lab-orders/${o.id}/photos/${first.data.id}`)).status, 200);
  // a cancelled case takes no photo
  const gone = await orderAt('design', { teeth: [43] }); assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${gone.o.id}/cancel-at-lab`, { reason: 'No longer needed' })).status, 201);
  assert.equal((await upload(LAB, gone.c.id, pic(12))).status, 400);
});

test('photos required before shipping: the flag on a case stops "shipped" and "delivered" until a photo is there, and new cases take the setting of their lab', async () => {
  // the flag on one case of this test (the lab wide setting of the shared sample lab is left alone, other tests ship cases at this very moment)
  const { c } = await orderAt('quality_check', { teeth: [44] });
  assert.equal(c.photos_required, false, 'off by default');
  assert.equal((await api(LAB, 'PATCH', `/api/r/lab-cases/${c.id}`, { photos_required: true })).status, 200);
  assert.equal((await stage(c.id, 'ready', { qc: QC })).status, 200, 'ready needs no photo: that is where photos are added');
  const stop = await stage(c.id, 'shipped'); assert.equal(stop.status, 400); assert.match(stop.data.message, /at least one photo.*before it is shipped/);
  assert.equal((await stage(c.id, 'delivered')).status, 400, 'jumping over "shipped" does not get around it');
  assert.equal((await upload(LAB, c.id, pic(20), 'ready.png')).status, 201);
  assert.equal((await stage(c.id, 'shipped')).status, 200); assert.equal((await stage(c.id, 'delivered')).status, 200);
  // the rule itself
  const never = async () => []; await shipGuard(never as any, undefined, false, 'shipped', 'ready'); await shipGuard(never as any, 'x', true, 'ready', 'quality_check'); await shipGuard(never as any, 'x', true, 'delivered', 'shipped');
  await assert.rejects(shipGuard((async () => [{ n: 0 }]) as any, 'x', true, 'shipped', 'ready'), /at least one photo/); await shipGuard((async () => [{ n: 1 }]) as any, 'x', true, 'shipped', 'ready');
  // the setting, read and written through the lab's own screen address, on the sample lab: read only here
  const s = await api(LAB, 'GET', '/api/labprod/settings'); assert.equal(s.status, 200); assert.equal(typeof s.data.photos_required, 'boolean');
  assert.equal((await api(VIEWER, 'POST', '/api/labprod/settings', { photos_required: true })).status, 403); assert.equal((await api(LAB, 'POST', '/api/labprod/settings', { photos_required: 'yes' })).status, 400);
  // a lab of this test's own (an organisation no other test uses) switches the setting on: a clinic order sent to it becomes a case that requires photos
  const third = (await pool.query(`insert into organisations(type, name) values ('dental_lab', $1) returning id`, [`Photo rule lab ${stamp}`])).rows[0].id as string, who = { orgId: third, userId: null, name: 'Test' };
  let card: any = null;
  try {
    assert.equal(await tx(who as any, (q) => labPhotosRequired(q, third)), false, 'off by default');
    await tx(who as any, (q) => setLabPhotosRequired(q, who, true)); assert.equal(await tx(who as any, (q) => labPhotosRequired(q, third)), true);
    assert.equal(await tx({ orgId: labOrg } as any, (q) => labPhotosRequired(q, labOrg)), s.data.photos_required, "another lab's setting did not move");
    const code = `PH${String(stamp).slice(-6)}`; await tx(who as any, (q) => q('insert into lab_link_codes(org_id, code) values ($1, $2)', [third, code]));
    card = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `Photo rule card ${stamp}` })).data;
    assert.equal((await api(CLINIC, 'POST', `/api/associates/${card.id}/hub-link`, { code })).status, 201);
    const o = await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: card.id, item: `Photo rule crown ${stamp}`, teeth: [45] }); assert.equal(o.status, 201, o.txt);
    assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.data.id}/send-to-hub`)).status, 201);
    const made = (await tx(who as any, (q) => q('select photos_required from lab_cases where source_order_id = $1', [o.data.id])) as any[])[0]; assert.equal(made.photos_required, true, 'the new case took the setting of its lab');
    assert.ok(((await tx(who as any, (q) => q(`select summary from audit_log where entity = 'lab_setting'`))) as any[]).some((r) => /Photos required before shipping.*on/.test(r.summary)));
    await tx(who as any, (q) => setLabPhotosRequired(q, who, false)); assert.equal(await tx(who as any, (q) => labPhotosRequired(q, third)), false);
  } finally {
    if (card) { await api(CLINIC, 'DELETE', `/api/associates/${card.id}/hub-link`); await api(CLINIC, 'DELETE', `/api/r/associates/${card.id}`); }
    await tx(who as any, (q) => q('delete from lab_link_codes where org_id = $1', [third])).catch(() => undefined);
    // the throwaway lab is removed again: its one case, its link and the organisation itself (its audit lines stay, the audit log is append only)
    try { await tx(who as any, (q) => q('delete from lab_cases where org_id = $1', [third])); await tx(who as any, (q) => q('delete from lab_links where lab_org_id = $1', [third])); await pool.query('delete from organisations where id = $1', [third]); } catch { /* kept */ }
  }
});

test('the photos stay with the order after the link between the clinic and the lab ends', async () => {
  const { o, c } = await orderAt('ready', { teeth: [46] });
  const up = await upload(LAB, c.id, pic(30), 'kept.png'); assert.equal(up.status, 201); assert.equal((await stage(c.id, 'delivered')).status, 200);
  assert.equal((await api(CLINIC, 'DELETE', `/api/associates/${labAssoc.id}/hub-link`)).status, 200, 'the link of this test ends');
  const seen = (await atLab(o.id)).data; assert.equal(seen.photos.length, 1); assert.equal((await download(CLINIC, `/api/lab-orders/${o.id}/photos/${up.data.id}`)).status, 200, 'the clinic still opens the photo of its delivered order');
});
