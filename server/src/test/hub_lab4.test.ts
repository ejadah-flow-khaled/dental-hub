/**
 * Tests for courier and delivery tracking between a lab and its linked clinics (labcourier.ts): couriers, shipments of ready cases and their states,
 * the case stages that follow, the driver's private run link (one day, nothing else reachable, no patient names), the clinic's receipt (also from the
 * QR of the delivery note) through the usual receive path with one bill, a disagreement shown on both sides, pickups asked by the clinic, the walls,
 * the audit lines on both sides, and the delivery numbers.
 * Smile Point is the clinic, Delta Dental Lab the lab. The test owns its lab card, link, product, orders, couriers and shipments, and never depends on counts.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { trackingUrl } from '../modules/labcourier';

const CLINIC = 'it@smilepoint.test', LAB = 'it@deltalab.test', OTHER = 'it@deltadental.test', VIEWER = 'viewer@smilepoint.test';
const stamp = Date.now(), QC = { fit: true, shade: true, finish: true };
let app: any, base = '', clinicOrg = '', labOrg = '', otherOrg = '', patient: any, labAssoc: any, p1: any, driver: any, company: any;
const jar: Record<string, string> = {};
async function login(who: string) { if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; } return jar[who]; }
async function api(who: string | null, method: string, path: string, body?: any) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }; if (who) headers.cookie = await login(who);
  const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const asOrgQ = (org: string) => (fn: (q: any) => Promise<any[]>): Promise<any[]> => tx({ orgId: org } as any, fn);
const asClinic = (fn: (q: any) => Promise<any[]>) => asOrgQ(clinicOrg)(fn), asLab = (fn: (q: any) => Promise<any[]>) => asOrgQ(labOrg)(fn);
const orderRow = async (id: string) => (await asClinic((q) => q('select * from lab_orders where id = $1', [id])))[0];
const caseRow = async (id: string) => (await asLab((q) => q('select * from lab_cases where id = $1', [id])))[0];
const audit = async (org: string, entity: string, id: string) => (await asOrgQ(org)((q) => q('select summary from audit_log where entity = $1 and entity_id = $2 order by at', [entity, id]))).map((r: any) => r.summary as string);
const bills = async (orderId: string) => (await asClinic((q) => q(`select e.id, e.amount from expenses e join lab_orders o on o.expense_id = e.id where o.id = $1 and e.deleted_at is null`, [orderId])));
/** A clinic order for the test's lab card, sent to the lab on the hub and brought to the ready stage with its quality check. */
async function readyOrder(teeth: number[]) {
  const o = await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, lab_product_id: p1.id, teeth, due_on: new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10) }); assert.equal(o.status, 201, o.txt);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${o.data.id}/send-to-hub`)).status, 201);
  const c = (await asLab((q) => q('select id, number from lab_cases where source_order_id = $1 order by number desc limit 1', [o.data.id])))[0];
  const m = await api(LAB, 'PATCH', `/api/r/lab-cases/${c.id}`, { stage: 'ready', qc: QC }); assert.equal(m.status, 200, m.txt);
  return { order: o.data.id as string, caseId: c.id as string, number: c.number as number };
}
const ship = async (body: any) => api(LAB, 'POST', '/api/labprod/shipments', body);
const setState = async (id: string, body: any) => api(LAB, 'POST', `/api/labprod/shipments/${id}/state`, body);

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  clinicOrg = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id; labOrg = (await pool.query("select id from organisations where name = 'Delta Dental Lab'")).rows[0].id;
  otherOrg = (await pool.query("select id from organisations where name = 'Delta Dental Clinic'")).rows[0].id;
  patient = (await asClinic((q) => q('select p.id, pe.full_name from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null order by p.file_no limit 1')))[0];
  labAssoc = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `Courier test lab ${stamp}` })).data;
  let linked = 0; for (let i = 0; i < 6 && linked !== 201; i++) { const code = (await api(LAB, 'GET', '/api/labprod/link')).data.code; linked = (await api(CLINIC, 'POST', `/api/associates/${labAssoc.id}/hub-link`, { code })).status; }
  assert.equal(linked, 201, 'the test lab card is linked to the lab organisation');
  p1 = (await api(LAB, 'POST', '/api/r/lab-products', { name: `Courier test crown ${stamp}`, price: 900, days: 3 })).data;
  driver = { ...(await api(LAB, 'POST', '/api/labprod/couriers', { kind: 'driver', name: `Driver Sameh ${stamp}`, mobile: '+201000000555' })).data, name: `Driver Sameh ${stamp}` };
  company = { ...(await api(LAB, 'POST', '/api/labprod/couriers', { kind: 'company', name: `Fast Courier ${stamp}`, tracking_pattern: 'https://track.example.com/t/{number}' })).data, name: `Fast Courier ${stamp}` };
});
after(async () => {
  await api(CLINIC, 'DELETE', `/api/associates/${labAssoc.id}/hub-link`);
  for (const c of [driver, company]) if (c?.id) await api(LAB, 'DELETE', `/api/labprod/couriers/${c.id}`);
  await app.close(); await pool.end();
});

test('couriers: drivers and companies, a tracking link only from a safe pattern, and only the lab manages them', async () => {
  assert.equal(trackingUrl('https://track.example.com/t/{number}', 'AB 12'), 'https://track.example.com/t/AB%2012');
  assert.equal(trackingUrl('javascript:alert({number})', '1'), null); assert.equal(trackingUrl('https://x.example/no-place', '1'), null);
  assert.equal((await api(LAB, 'POST', '/api/labprod/couriers', { kind: 'company', name: 'Bad', tracking_pattern: 'ftp://x/{number}' })).status, 400);
  assert.equal((await api(LAB, 'POST', '/api/labprod/couriers', { kind: 'boat', name: 'Boat' })).status, 400);
  assert.equal((await api(CLINIC, 'POST', '/api/labprod/couriers', { kind: 'driver', name: 'Clinic driver' })).status, 403, 'a clinic has no lab production');
  const board = (await api(LAB, 'GET', '/api/labprod/shipping')).data; assert.ok(board.couriers.some((c: any) => c.id === driver.id) && board.couriers.some((c: any) => c.id === company.id));
  assert.equal((await api(LAB, 'POST', '/api/labprod/runs', { courier_id: company.id })).status, 400, 'a company has its own tracking, no run link');
});

test('shipment by a company: one clinic, ready cases only, states move the case stages, delivery receives the order with one bill', async () => {
  const a = await readyOrder([11]), b = await readyOrder([12]);
  // only ready cases, and one clinic per shipment
  const early = await api(CLINIC, 'POST', '/api/r/lab-orders', { patient_id: patient.id, lab_id: labAssoc.id, lab_product_id: p1.id, teeth: [13] }); await api(CLINIC, 'POST', `/api/lab-orders/${early.data.id}/send-to-hub`);
  const notReady = (await asLab((q) => q('select id from lab_cases where source_order_id = $1', [early.data.id])))[0];
  assert.match((await ship({ case_ids: [a.caseId, notReady.id], courier_id: company.id, tracking_no: 'X1' })).data.message, /not at the ready stage/);
  const local = (await api(LAB, 'POST', '/api/r/lab-cases', { client: `Walk in clinic ${stamp}`, stage: 'ready', qc: QC })).data;
  assert.match((await ship({ case_ids: [a.caseId, local.id], courier_id: company.id, tracking_no: 'X1' })).data.message, /one clinic/);
  assert.match((await ship({ case_ids: [a.caseId], courier_id: company.id })).data.message, /tracking number/);
  const s = await ship({ case_ids: [a.caseId, b.caseId], courier_id: company.id, tracking_no: `TRK${stamp}`, boxes: 2, expected_at: new Date(Date.now() + 3600e3).toISOString() }); assert.equal(s.status, 201, s.txt);
  assert.match((await ship({ case_ids: [a.caseId], courier_id: company.id, tracking_no: 'X2' })).data.message, /not at the ready stage|already in a shipment/);
  let o = await orderRow(a.order); assert.equal(o.ship_state, 'planned'); assert.equal(o.ship_tracking_url, `https://track.example.com/t/TRK${stamp}`); assert.match(o.ship_courier, /Fast Courier/);
  // a state that does not follow is refused; picked up ships the cases
  assert.equal((await setState(s.data.id, { state: 'returned', reason: 'x' })).status, 400);
  assert.equal((await setState(s.data.id, { state: 'picked_up' })).status, 201);
  assert.equal((await caseRow(a.caseId)).stage, 'shipped'); o = await orderRow(a.order); assert.equal(o.ship_state, 'picked_up'); assert.equal(o.hub_stage, 'shipped');
  assert.equal((await setState(s.data.id, { state: 'on_the_way' })).status, 201); assert.equal((await orderRow(b.order)).ship_state, 'on_the_way');
  assert.equal((await bills(a.order)).length, 0, 'no bill before delivery');
  // the lab marks it delivered (a company's delivery): the cases are delivered and each order is received once, with one bill
  assert.equal((await setState(s.data.id, { state: 'delivered', received_by: 'Reception' })).status, 201);
  for (const x of [a, b]) { assert.equal((await caseRow(x.caseId)).stage, 'delivered'); const r = await orderRow(x.order); assert.equal(r.status, 'received'); assert.equal(r.ship_state, 'delivered'); assert.equal((await bills(x.order)).length, 1); }
  // the clinic confirming afterwards makes no second bill
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/received`)).status, 201); assert.equal((await bills(a.order)).length, 1); assert.ok((await orderRow(a.order)).ship_clinic_at);
  // the history crosses, with no patient name; the lab's statistics count it
  assert.ok((await orderRow(a.order)).ship_log.some((e: any) => e.event === 'delivered'));
  const st = (await api(LAB, 'GET', '/api/labprod/courier-stats')).data; const mine = st.couriers.find((x: any) => x.name === company.name); assert.ok(mine); assert.equal(mine.cases, 2); assert.equal(mine.shipments, 1); assert.equal(mine.on_time, 2); assert.equal(mine.on_time_pct, 100);
  await api(LAB, 'DELETE', `/api/r/lab-cases/${local.id}`);
});

test('driver run: a private link for today only, its stops without patient names, picked up and delivered with the name of who received it', async () => {
  const a = await readyOrder([21]);
  const s = await ship({ case_ids: [a.caseId], courier_id: driver.id, boxes: 1 }); assert.equal(s.status, 201, s.txt);
  const run = await api(LAB, 'POST', '/api/labprod/runs', { courier_id: driver.id }); assert.equal(run.status, 201, run.txt); const token = run.data.token;
  const page = await api(null, 'GET', `/api/pub/run/${token}`); assert.equal(page.status, 200, page.txt); assert.equal(page.data.driver, driver.name);
  const stop = page.data.stops.find((x: any) => x.id === s.data.id); assert.ok(stop); assert.equal(stop.kind, 'delivery'); assert.equal(stop.clinic_name, 'Smile Point Clinics'); assert.equal(stop.cases, 1);
  // no patient name and no file reference reach the driver
  assert.ok(!page.txt.includes(patient.full_name)); assert.ok(!/File \d+/.test(page.txt), 'the patient reference stays in the lab');
  // the link reaches only its own stops: another shipment of another courier is not there and cannot be moved
  const b = await readyOrder([22]); const other = await ship({ case_ids: [b.caseId], courier_id: company.id, tracking_no: `O${stamp}` });
  assert.equal((await api(null, 'POST', `/api/pub/run/${token}/stops/${other.data.id}`, { action: 'picked_up' })).status, 404);
  assert.equal((await api(null, 'POST', `/api/pub/run/${token}/stops/${s.data.id}`, { action: 'delivered' })).status, 400, 'delivered needs the name of who received it');
  assert.equal((await api(null, 'POST', `/api/pub/run/${token}/stops/${s.data.id}`, { action: 'picked_up' })).status, 201);
  assert.equal((await api(null, 'POST', `/api/pub/run/${token}/stops/${s.data.id}`, { action: 'delivered', received_by: 'Nurse Mona', signature: 'data:image/png;base64,iVBORw0KGgo=' })).status, 201);
  const o = await orderRow(a.order); assert.equal(o.ship_state, 'delivered'); assert.equal(o.ship_received_by, 'Nurse Mona'); assert.ok(o.ship_driver_at); assert.equal(o.status, 'received'); assert.equal((await bills(a.order)).length, 1);
  assert.ok((await audit(labOrg, 'lab_shipment', s.data.id)).some((x) => /marked by the driver/.test(x)), 'the lab sees the driver did it');
  assert.ok((await audit(clinicOrg, 'lab_shipment', s.data.id)).some((x) => /delivered, received by Nurse Mona/.test(x)), 'the clinic has its own line');
  // the link dies after its day, and when the lab ends it
  await asLab((q) => q(`update lab_runs set run_on = run_on - 1, expires_at = now() - interval '1 minute' where courier_id = $1 and revoked_at is null`, [driver.id]));
  assert.equal((await api(null, 'GET', `/api/pub/run/${token}`)).status, 404, "yesterday's link does not open");
  const run2 = await api(LAB, 'POST', '/api/labprod/runs', { courier_id: driver.id }); assert.equal((await api(null, 'GET', `/api/pub/run/${run2.data.token}`)).status, 200);
  assert.equal((await api(LAB, 'POST', `/api/labprod/runs/${run2.data.id}/revoke`)).status, 201); assert.equal((await api(null, 'GET', `/api/pub/run/${run2.data.token}`)).status, 404);
  assert.equal((await api(null, 'GET', `/api/pub/run/not-a-real-link`)).status, 404);
  await setState(other.data.id, { state: 'failed', reason: 'test over' });
});

test('receipt by the QR of the delivery note goes through the receive path with one bill; a disagreement shows on both sides until the clinic confirms', async () => {
  const a = await readyOrder([31]), b = await readyOrder([32]);
  const s = await ship({ case_ids: [a.caseId, b.caseId], courier_id: driver.id }); assert.equal(s.status, 201, s.txt);
  assert.equal((await setState(s.data.id, { state: 'picked_up' })).status, 201);
  // the QR holds the lab's case id: the clinic finds its own order for it, and receives it
  const found = await api(CLINIC, 'GET', `/api/lab-orders/by-hub-case/${a.caseId}`); assert.equal(found.status, 200); assert.equal(found.data.id, a.order);
  assert.equal((await api(OTHER, 'GET', `/api/lab-orders/by-hub-case/${a.caseId}`)).status, 404, 'another clinic finds nothing for that QR');
  assert.equal((await api(VIEWER, 'POST', `/api/lab-orders/${a.order}/received`)).status, 403, 'receiving needs the right to manage lab orders');
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/received`)).status, 201);
  assert.equal((await caseRow(a.caseId)).stage, 'delivered'); assert.equal((await orderRow(a.order)).status, 'received'); assert.equal((await bills(a.order)).length, 1);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/received`)).data.already, true); assert.equal((await bills(a.order)).length, 1, 'pressing twice makes no second bill');
  // the shipment is still going on for the other case
  let board = (await api(LAB, 'GET', '/api/labprod/shipping')).data; assert.equal(board.shipments.find((x: any) => x.id === s.data.id).state, 'picked_up');
  // the driver says delivered; the clinic says it did not get the other one
  assert.equal((await setState(s.data.id, { state: 'delivered', received_by: 'Front desk' })).status, 201);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/not-received`, { note: 'x' })).status, 400, 'a confirmed order cannot be disputed');
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${b.order}/not-received`, {})).status, 400, 'say what happened');
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${b.order}/not-received`, { note: 'Nobody at the desk received a box' })).status, 201);
  assert.equal((await orderRow(b.order)).ship_dispute, 'Nobody at the desk received a box');
  board = (await api(LAB, 'GET', '/api/labprod/shipping')).data; const sh = board.shipments.find((x: any) => x.id === s.data.id); assert.equal(sh.disputes, 1, 'the lab sees the warning');
  assert.ok((await audit(labOrg, 'lab_shipment', s.data.id)).some((x) => /did not receive case/.test(x)));
  const st = (await api(LAB, 'GET', '/api/labprod/courier-stats')).data; assert.equal(st.couriers.find((x: any) => x.name === driver.name).disputes, 1);
  // found later: the clinic confirms and the warning is gone on both sides
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${b.order}/received`)).status, 201);
  assert.equal((await orderRow(b.order)).ship_dispute, null); board = (await api(LAB, 'GET', '/api/labprod/shipping')).data; assert.equal(board.shipments.find((x: any) => x.id === s.data.id).disputes, 0);
  assert.equal((await bills(b.order)).length, 1);
});

test('failed delivery sends the cases back to ready; a planned shipment can be removed; a pickup asked by the clinic reaches the driver and is collected', async () => {
  const a = await readyOrder([41]);
  const s = await ship({ case_ids: [a.caseId], courier_id: driver.id }); await setState(s.data.id, { state: 'picked_up' });
  assert.equal((await setState(s.data.id, { state: 'failed' })).status, 400, 'a failure needs its reason');
  assert.equal((await setState(s.data.id, { state: 'failed', reason: 'Clinic closed' })).status, 201);
  assert.equal((await caseRow(a.caseId)).stage, 'ready'); const o = await orderRow(a.order); assert.equal(o.ship_state, 'failed'); assert.notEqual(o.status, 'received'); assert.equal((await bills(a.order)).length, 0);
  const again = await ship({ case_ids: [a.caseId], courier_id: driver.id }); assert.equal(again.status, 201, 'a failed case can go out again');
  assert.equal((await api(LAB, 'DELETE', `/api/labprod/shipments/${again.data.id}`)).status, 200); assert.equal((await orderRow(a.order)).ship_state, null);
  // the clinic asks the lab to collect impressions for a remake
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/pickup`, { what: 'boat' })).status, 400);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/pickup`, { what: 'impression', note: 'Two trays at the front desk' })).status, 201);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/pickup`, { what: 'impression' })).status, 400, 'one open pickup per order');
  let board = (await api(LAB, 'GET', '/api/labprod/shipping')).data; const p = board.pickups.find((x: any) => x.source_order_id === a.order); assert.ok(p); assert.equal(p.state, 'asked'); assert.equal(p.note, 'Two trays at the front desk');
  assert.equal((await api(LAB, 'POST', `/api/labprod/pickups/${p.id}/plan`, { courier_id: company.id })).status, 400, 'a pickup goes to a driver of the lab');
  assert.equal((await api(LAB, 'POST', `/api/labprod/pickups/${p.id}/plan`, { courier_id: driver.id })).status, 201); assert.equal((await orderRow(a.order)).pickup_state, 'planned');
  const run = await api(LAB, 'POST', '/api/labprod/runs', { courier_id: driver.id }); const page = await api(null, 'GET', `/api/pub/run/${run.data.token}`);
  const stop = page.data.stops.find((x: any) => x.id === p.id); assert.ok(stop); assert.equal(stop.kind, 'pickup'); assert.ok(!page.txt.includes(patient.full_name));
  assert.equal((await api(null, 'POST', `/api/pub/run/${run.data.token}/stops/${p.id}`, { action: 'collected', from_name: 'Reception' })).status, 201);
  assert.equal((await orderRow(a.order)).pickup_state, 'collected');
  assert.ok((await audit(labOrg, 'lab_pickup', p.id)).some((x) => /Collected from Smile Point Clinics \(marked by the driver\)/.test(x)));
  assert.ok((await audit(clinicOrg, 'lab_order', a.order)).some((x) => /The lab collected it, given by Reception/.test(x)));
  // a cancelled pickup leaves the driver's list
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/pickup`, { what: 'other' })).status, 201);
  assert.equal((await api(CLINIC, 'POST', `/api/lab-orders/${a.order}/pickup/cancel`)).status, 201);
  board = (await api(LAB, 'GET', '/api/labprod/shipping')).data; assert.equal(board.pickups.filter((x: any) => x.source_order_id === a.order && ['asked', 'planned'].includes(x.state)).length, 0);
});

test('the walls: a third organisation and the clinic read nothing of the lab tables; the clinic sees only its own shipments; alerts on the way and on delivery', async () => {
  const a = await readyOrder([51]); const s = await ship({ case_ids: [a.caseId], courier_id: company.id, tracking_no: `W${stamp}` }); assert.equal(s.status, 201);
  for (const org of [otherOrg, clinicOrg]) for (const t of ['lab_couriers', 'lab_runs', 'lab_shipments', 'lab_shipment_cases', 'lab_pickups']) {
    assert.equal((await asOrgQ(org)((q) => q(`select count(*)::int as n from ${t}`)))[0].n, 0, `${t} is behind the wall`);
  }
  assert.equal((await api(OTHER, 'GET', `/api/lab-orders/${a.order}/shipping`)).status, 404, 'another clinic cannot read our order');
  assert.equal((await api(LAB, 'GET', `/api/lab-orders/${a.order}/shipping`)).status, 403, 'the lab has no clinic lab orders');
  // the clinic is told when it is on the way, and the alert goes when the order is opened
  await setState(s.data.id, { state: 'on_the_way' });
  let alerts = (await api(CLINIC, 'GET', '/api/alerts')).data; assert.ok(alerts.some((x: any) => x.kind === 'lab_shipment' && x.id === a.order && x.state === 'on_the_way'));
  const seen = await api(CLINIC, 'GET', `/api/lab-orders/${a.order}/shipping`); assert.equal(seen.data.ship_state, 'on_the_way'); assert.equal(seen.data.ship_tracking_url, `https://track.example.com/t/W${stamp}`);
  alerts = (await api(CLINIC, 'GET', '/api/alerts')).data; assert.ok(!alerts.some((x: any) => x.id === a.order), 'opening the order clears the alert');
  await setState(s.data.id, { state: 'delivered', received_by: 'Reception' });
  alerts = (await api(CLINIC, 'GET', '/api/alerts')).data; assert.ok(alerts.some((x: any) => x.kind === 'lab_shipment' && x.id === a.order && x.state === 'delivered'));
  // audit lines in both organisations, and none names the patient
  const lab = await audit(labOrg, 'lab_shipment', s.data.id), clinic = await audit(clinicOrg, 'lab_shipment', s.data.id);
  assert.ok(lab.length >= 3 && clinic.length >= 2); assert.ok(![...lab, ...clinic].some((x) => x.includes(patient.full_name)));
});
