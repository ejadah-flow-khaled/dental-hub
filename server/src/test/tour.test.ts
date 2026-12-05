/**
 * The demo tour (docs/DEMO-TOUR.md): the seed makes exactly one tour patient in the sample clinic, every record of the seven steps belongs to
 * that patient and that organisation, and the tour's addresses answer only the clinic that has it.
 * The delivered code zip may come without the CBCT and 3D samples: then the implant and crown steps are reported as missing, and the test accepts that.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool } from '../db/db';

const IT = 'it@smilepoint.test', DR = 'dr.hany@smilepoint.test', OTHER_CLINIC = 'it@deltadental.test', LAB = 'it@deltalab.test';
let app: any, base = '';
const jar: Record<string, string> = {};
async function login(who: string) { if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); assert.equal(r.status, 201, `login of ${who}`); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; } return jar[who]; }
async function api(who: string, method: string, path: string, body?: any) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: await login(who) }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data };
}
/** Reads as the sample clinic: the tables keep each organisation behind its wall, so the test sets the organisation as the server does. */
let ORG = '';
async function q(sql: string, params: any[] = []) { const c = await pool.connect(); try { await c.query('begin'); await c.query("select set_config('app.org_id', $1, true)", [ORG]); const r = await c.query(sql, params); await c.query('commit'); return r.rows; } finally { c.release(); } }
before(async () => { app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; ORG = (await pool.query("select id from organisations where name = 'Smile Point Clinics'")).rows[0].id; });
after(async () => { await app.close(); await pool.end(); });

test('demo tour: one tour patient in the sample clinic, and every record of the seven steps is that patient in that organisation', async () => {
  const rows = await q('select t.*, p.org_id as patient_org from demo_tour t join patients p on p.id = t.patient_id');
  assert.equal(rows.length, 1, 'one tour in the sample clinic'); const t = rows[0];
  assert.equal(t.org_id, ORG); assert.equal(t.patient_org, t.org_id);
  const same = async (table: string, id: string | null) => { if (!id) return false; const [r] = await q(`select org_id, patient_id from ${table} where id = $1`, [id]); assert.ok(r, `${table} ${id}`); assert.equal(r.org_id, t.org_id, table); assert.equal(r.patient_id, t.patient_id, table); return true; };
  assert.ok(await same('appointments', t.appointment_id), 'the visit'); assert.ok(await same('lab_orders', t.lab_order_id), 'the lab order'); assert.ok(await same('designs', t.smile_design_id), 'the smile design');
  for (const [table, id] of [['designs', t.implant_design_id], ['designs', t.cad_design_id]]) await same(table, id);   // present when the CBCT and 3D samples are installed

  const r = await api(IT, 'GET', '/api/tour'); assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = r.data; assert.equal(d.patient.id, t.patient_id);
  assert.ok(d.studies.panoramic || d.studies.periapical, 'X-rays'); assert.ok(d.designs.smile, 'smile design'); assert.ok(d.lab_order?.number > 0, 'lab order');
  assert.equal(d.visit?.today, true, 'the seed books the visit for today'); assert.ok(!d.missing.includes('visit') && !d.missing.includes('portal') && !d.missing.includes('lab'), d.missing.join(','));
  // the studies the steps open are this patient's
  for (const id of Object.values(d.studies).filter(Boolean) as string[]) { const [s] = await q('select patient_id, org_id from studies where id = $1', [id]); assert.equal(s.patient_id, t.patient_id); assert.equal(s.org_id, t.org_id); }
  // the crown's check was worked out by the server code, not typed: it carries the measured contacts and the method
  if (d.designs.cad) { const [c] = await q('select data from designs where id = $1', [d.designs.cad.id]); assert.ok(Array.isArray(c.data.crown?.check?.contacts) && c.data.crown.check.contacts.length === 2, 'two measured contacts'); assert.ok(c.data.crown.check.method); }
  // the implant plan keeps the server's measurement of the distances
  if (d.designs.implant) { const [c] = await q('select data from designs where id = $1', [d.designs.implant.id]); assert.ok(Array.isArray(c.data.result?.implants), 'measured result'); }

  // the portal login of the tour patient works with the shown password
  assert.ok(d.portal?.active && d.portal.sample_password, 'portal login');
  const p = await fetch(`${base}/api/portal/c/${encodeURIComponent(d.portal.code)}/login`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ phone: d.portal.phone, password: d.portal.sample_password }) });
  assert.equal(p.status, 201, await p.text());
});

test('demo tour: a dentist of the clinic sees it; another clinic has none; a lab is refused by its organisation type', async () => {
  assert.equal((await api(DR, 'GET', '/api/tour')).status, 200);
  assert.equal((await api(OTHER_CLINIC, 'GET', '/api/tour')).status, 404, 'Delta Dental Clinic holds no tour');
  const lab = await api(LAB, 'GET', '/api/tour'); assert.equal(lab.status, 403); assert.equal(lab.data.code, 'wrong_organisation_type');
  assert.equal((await api(LAB, 'POST', '/api/tour/visit')).status, 403);
});

test("demo tour: booking today's visit again keeps the one visit of today", async () => {
  const a = await api(IT, 'POST', '/api/tour/visit'); assert.equal(a.status, 201, JSON.stringify(a.data)); assert.equal(a.data.booked, false, 'the seed already booked today');
  const [t] = await q('select patient_id from demo_tour');
  const n = (await q(`select count(*)::int as n from appointments where patient_id = $1 and deleted_at is null and status not in ('canceled','no_show','note','waiting_list') and (starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date`, [t.patient_id]))[0].n;
  assert.equal(n, 1);
});
