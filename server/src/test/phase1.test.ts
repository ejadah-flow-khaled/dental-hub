/** Phase 1 automated checks: login, the organisation wall, permissions, branch scope, patients, appointments, audit trail and speed. Runs against the fake seed data. */
import 'reflect-metadata';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../main';
import { pool, tx } from '../db/db';

process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
let base = '', app: any;
const jar: Record<string, string> = {};
async function login(who: string) {
  if (jar[who]) return jar[who];
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) });
  assert.equal(r.status, 201, `login ${who}`);
  return (jar[who] = r.headers.get('set-cookie')!.split(';')[0]);
}
async function api(who: string, method: string, path: string, body?: any) {
  const r = await fetch(base + path, { method, headers: { cookie: await login(who), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, data: text && text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
}
const IT = 'it@smilepoint.test', RECEPTION = 'reception@smilepoint.test', VIEWER = 'viewer@smilepoint.test', ACCOUNTS = 'accounts@smilepoint.test', OTHER = 'it@deltadental.test';

before(async () => { app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; });
after(async () => { await app.close(); await pool.end(); });

test('the database stores text as UTF8, so Arabic names are handled by letters and not by bytes', async () => {
  const { rows: [r] } = await pool.query("select pg_encoding_to_char(encoding) as encoding, left('كريم', 1) as first, length('كريم') as letters from pg_database where datname = current_database()");
  assert.equal(r.encoding, 'UTF8', 'the database must be created with UTF8 encoding'); assert.equal(r.first, 'ك'); assert.equal(r.letters, 4);
});

test('wrong password is refused, missing session is refused', async () => {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: IT, password: 'nope' }) });
  assert.equal(r.status, 401);
  assert.equal((await fetch(`${base}/api/patients`)).status, 401);
});

const orgOf = async (): Promise<string> => (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;

test('organisation wall: another organisation cannot read or list our patients', async () => {
  const mine = await api(IT, 'GET', '/api/patients?pageSize=1');
  const [n] = await tx({ orgId: await orgOf() }, (q) => q('select count(*)::int as n from patients where deleted_at is null'));
  assert.ok(n.n >= 16000); assert.equal(mine.data.total, n.n);
  const theirs = await api(OTHER, 'GET', '/api/patients');
  assert.equal(theirs.data.total, 60);
  assert.equal((await api(OTHER, 'GET', `/api/patients/${mine.data.rows[0].id}`)).status, 404);
  assert.equal((await api(OTHER, 'PATCH', `/api/patients/${mine.data.rows[0].id}`, { notes: 'x' })).status, 404);
});

test('database refuses rows when no organisation is set, and refuses audit edits', async () => {
  assert.equal((await pool.query('select count(*)::int as n from patients')).rows[0].n, 0);
  const org = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  await assert.rejects(tx({ orgId: org }, (q) => q("update audit_log set summary = 'x'")), /append only/);
  await assert.rejects(tx({ orgId: org }, (q) => q('delete from audit_log')), /append only/);
});

test('permissions: viewer cannot create, cannot see money; accountant sees money', async () => {
  assert.equal((await api(VIEWER, 'POST', '/api/patients', { full_name: 'x', branch_id: 'x' })).status, 403);
  const v = await api(VIEWER, 'GET', '/api/patients?pageSize=1');
  assert.equal('balance' in v.data.rows[0], false);
  const a = await api(ACCOUNTS, 'GET', '/api/patients?pageSize=1&analytics=1');
  assert.equal('balance' in a.data.rows[0], true);
  assert.ok(Number(a.data.totals.total_paid) > 0);
  assert.equal((await api(VIEWER, 'GET', '/api/users')).status, 403);
});

test('branch scope: reception of one branch sees only that branch', async () => {
  const me = await api(RECEPTION, 'GET', '/api/me');
  assert.equal(me.data.branches.length, 1);
  const list = await api(RECEPTION, 'GET', '/api/patients?pageSize=1');
  const [n] = await tx({ orgId: await orgOf() }, (q) => q('select count(*)::int as n from patients where deleted_at is null and branch_id = $1', [me.data.branches[0].id]));
  assert.ok(n.n >= 8000); assert.equal(list.data.total, n.n);
  const all = await api(IT, 'GET', '/api/patients?pageSize=50');
  const foreign = all.data.rows.find((r: any) => r.branch !== me.data.branches[0].name);
  assert.equal((await api(RECEPTION, 'GET', `/api/patients/${foreign.id}`)).status, 403);
});

test('patient: phone rule, duplicate warning, create, edit, delete to log, restore', async () => {
  const me = await api(IT, 'GET', '/api/me'); const branch_id = me.data.branches[0].id;
  assert.equal((await api(IT, 'POST', '/api/patients', { full_name: 'اختبار آلي', branch_id, phone: '01001234567' })).status, 400);
  const phone = '+2010' + String(Date.now()).slice(-8);
  const c = await api(IT, 'POST', '/api/patients', { full_name: 'اختبار آلي جديد', branch_id, phone, birth_date: '1990-05-01', gender: 'male' });
  assert.equal(c.status, 201); assert.ok(c.data.file_no > 16000);
  const dup = await api(IT, 'POST', '/api/patients', { full_name: 'شخص آخر', branch_id, phone });
  assert.equal(dup.data.needs_confirmation, true);
  assert.equal(dup.data.matches[0].reason, 'phone');
  assert.equal((await api(IT, 'PATCH', `/api/patients/${c.data.id}`, { notes: 'edited by test', full_name: 'اختبار آلي معدل' })).status, 200);
  const got = await api(IT, 'GET', `/api/patients/${c.data.id}`);
  assert.equal(got.data.full_name, 'اختبار آلي معدل'); assert.equal(got.data.age, new Date().getFullYear() - 1990 - (new Date() < new Date(new Date().getFullYear(), 4, 1) ? 1 : 0));
  assert.equal((await api(IT, 'DELETE', `/api/patients/${c.data.id}`)).status, 200);
  assert.equal((await api(IT, 'GET', '/api/logs/deleted?f_entity=patient')).data.rows.some((r: any) => r.id === c.data.id), true);
  assert.equal((await api(IT, 'POST', `/api/patients/${c.data.id}/restore`)).status, 201);
  const log = await api(IT, 'GET', `/api/logs/audit?q=${c.data.id}&pageSize=50`);
  for (const act of ['create', 'update', 'view', 'delete', 'restore']) assert.ok(log.data.rows.some((r: any) => r.action === act), `audit has ${act}`);
  await api(IT, 'DELETE', `/api/patients/${c.data.id}`);
});

test('appointment: room clash refused, move, status history, delete needs permission', async () => {
  const me = await api(IT, 'GET', '/api/me'); const branch_id = me.data.branches[0].id;
  const look = await api(IT, 'GET', '/api/lookups'); const room = look.data.rooms.find((r: any) => r.branch_id === branch_id);
  const pt = (await api(IT, 'GET', `/api/patients?pageSize=1&branch=${branch_id}`)).data.rows[0];
  const day = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
  const mk = (h: string, extra = {}) => ({ branch_id, patient_id: pt.id, room_id: room.id, starts_at: `${day}T${h}:00+02:00`, ends_at: `${day}T${h.replace(':00', ':30')}:00+02:00`, ...extra });
  const a1 = await api(RECEPTION, 'POST', '/api/appointments', mk('10:00'));
  assert.equal(a1.status, 201);
  assert.equal((await api(RECEPTION, 'POST', '/api/appointments', mk('10:00'))).status, 409);
  assert.equal((await api(RECEPTION, 'POST', '/api/appointments', { ...mk('11:00'), ends_at: `${day}T10:00:00+02:00` })).status, 400);
  assert.equal((await api(RECEPTION, 'PATCH', `/api/appointments/${a1.data.id}`, { starts_at: `${day}T12:00:00+02:00`, ends_at: `${day}T12:30:00+02:00` })).status, 200);
  assert.equal((await api(RECEPTION, 'PATCH', `/api/appointments/${a1.data.id}`, { status: 'checked_in' })).status, 200);
  assert.equal((await api(VIEWER, 'PATCH', `/api/appointments/${a1.data.id}`, { status: 'completed' })).status, 403);
  const h = await api(IT, 'GET', `/api/appointments/${a1.data.id}/history`);
  assert.deepEqual(h.data.map((x: any) => x.to_status), ['open', 'checked_in']);
  const dayList = await api(IT, 'GET', `/api/appointments?date=${day}&branch=${branch_id}`);
  assert.equal(dayList.data.filter((x: any) => x.id === a1.data.id).length, 1);
  assert.equal((await api(RECEPTION, 'DELETE', `/api/appointments/${a1.data.id}`)).status, 403);
  assert.equal((await api(IT, 'DELETE', `/api/appointments/${a1.data.id}`)).status, 200);
});

test('clinical entry rule: allowed only with a Checked In or In Progress appointment today', async () => {
  const today = await api(IT, 'GET', '/api/dashboard/today');
  const inChair = today.data.appointments.find((x: any) => ['checked_in', 'in_progress'].includes(x.status));
  const done = today.data.appointments.find((x: any) => x.status === 'completed');
  if (inChair) assert.equal((await api(IT, 'GET', `/api/patients/${inChair.patient_id}`)).data.clinical_entry_allowed, true);
  if (done) {
    const others = today.data.appointments.filter((x: any) => x.patient_id === done.patient_id && ['checked_in', 'in_progress'].includes(x.status));
    if (!others.length) assert.equal((await api(IT, 'GET', `/api/patients/${done.patient_id}`)).data.clinical_entry_allowed, false);
  }
});

test('speed with 16,000 patients and 32,000 invoices: every screen answers in under 2 seconds', async () => {
  const id = (await api(IT, 'GET', '/api/patients?pageSize=1')).data.rows[0].id;
  const timed = async (label: string, path: string) => { const t = Date.now(); const r = await api(IT, 'GET', path); const ms = Date.now() - t; assert.equal(r.status, 200, label); assert.ok(ms < 2000, `${label} took ${ms} ms`); return ms; };
  const out = {
    patient_file: await timed('patient file', `/api/patients/${id}`),
    patient_list_with_totals: await timed('patient list', '/api/patients?analytics=1'),
    search_arabic_name: await timed('search', `/api/patients?q=${encodeURIComponent('محمود')}`),
    sort_by_balance: await timed('sort', '/api/patients?sort=balance&dir=desc'),
    last_page: await timed('last page', '/api/patients?page=1066'),
    dashboard: await timed('dashboard', '/api/dashboard/today?overdue=1'),
    calendar_week: await timed('calendar', `/api/appointments?from=${new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}`),
  };
  console.log('milliseconds:', JSON.stringify(out));
});
