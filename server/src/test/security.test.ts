/** Tests for two factor login (authenticator app), the idle timeout, and backups with a restore check. They run against the sample data. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
process.env.DH_BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-backup-test-'));
import { createApp } from '../main';
import { pool } from '../db/db';
import { base32, hashCode, hotp, stepOf, unbase32 } from '../core/totp';
import { BACKUP_DIR, backup, check, newest } from '../db/backup';

const IT = 'it@smilepoint.test', VIEWER = 'viewer@smilepoint.test', PW = 'Demo@2026';
const EMAIL = `twofactor.${Date.now()}@smilepoint.test`, MYPW = 'Second@2026';
let app: any, base = '', userId = '';
const jar: Record<string, string> = {};
/** A login attempt: status, body, and the session cookie if one was given. */
async function login(email: string, password: string, code?: string) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, code }) });
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function api(who: string, method: string, url: string, body?: any, cookie?: string) {
  if (!cookie && !jar[who]) jar[who] = (await login(who, who === EMAIL ? MYPW : PW)).cookie;
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie: cookie ?? jar[who] }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt, setCookie: r.headers.get('set-cookie') };
}
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const groups = (await api(IT, 'GET', '/api/permission-groups')).data, viewer = (groups.rows ?? groups).find((g: any) => g.name === 'Viewer');
  const u = await api(IT, 'POST', '/api/users', { email: EMAIL, name: 'Two Factor Test', password: MYPW, group_ids: [viewer.id] }); assert.ok(u.status < 300, `could not create the test user: ${u.txt}`);
  userId = (await pool.query('select id from users where email = $1', [EMAIL])).rows[0].id;
});
after(async () => { await pool.query('update users set disabled_at = now() where email = $1', [EMAIL]).catch(() => undefined); fs.rmSync(BACKUP_DIR, { recursive: true, force: true }); await app.close(); await pool.end(); });

test('one time codes follow the standards (RFC 4226 and RFC 6238 test values)', () => {
  const key = Buffer.from('12345678901234567890');
  assert.deepEqual([0, 1, 2, 9].map((c) => hotp(key, c)), ['755224', '287082', '359152', '520489']);
  for (const [t, want] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']] as const) assert.equal(hotp(key, Math.floor(t / 30), 8), want, `time ${t}`);
  assert.equal(base32(Buffer.from('foobar')), 'MZXW6YTBOI'); assert.equal(unbase32('MZXW6YTBOI').toString(), 'foobar'); assert.equal(unbase32(base32(key)).toString('hex'), key.toString('hex'));
});

test('two factor login: set up with a code, then the password alone gives no session; wrong, used and locked codes are refused; a recovery code works once; only user managers can reset', async () => {
  assert.deepEqual((await api(EMAIL, 'GET', '/api/auth/2fa')).data, { enabled: false, recovery_left: 0 });
  assert.equal((await api(EMAIL, 'POST', '/api/auth/2fa/setup', { password: 'wrong' })).status, 400);
  const s = (await api(EMAIL, 'POST', '/api/auth/2fa/setup', { password: MYPW })).data; assert.match(s.secret, /^[A-Z2-7]{32}$/); assert.ok(s.otpauth.startsWith('otpauth://totp/') && s.otpauth.includes(s.secret));
  const key = unbase32(s.secret), code = (d = 0) => hotp(key, stepOf() + d), wrong = () => { let w = '000000'; while ([code(-1), code(0), code(1)].includes(w)) w = String(Number(w) + 1).padStart(6, '0'); return w; };
  assert.equal((await login(EMAIL, MYPW)).cookie.startsWith('dh_session='), true, 'until it is confirmed, login works as before');
  assert.equal((await api(EMAIL, 'POST', '/api/auth/2fa/enable', { code: wrong() })).status, 400);
  const on = (await api(EMAIL, 'POST', '/api/auth/2fa/enable', { code: code(0) })).data; assert.equal(on.enabled, true); assert.equal(on.recovery_codes.length, 10); assert.match(on.recovery_codes[0], /^[0-9a-f]{5}-[0-9a-f]{5}$/);
  // the secret and the codes are not readable afterwards, by the user or from the database
  const state = await api(EMAIL, 'GET', '/api/auth/2fa'); assert.deepEqual(state.data, { enabled: true, recovery_left: 10 }); assert.ok(!(await api(EMAIL, 'GET', '/api/me')).txt.includes(s.secret));
  assert.equal((await api(EMAIL, 'POST', '/api/auth/2fa/setup', { password: MYPW })).status, 400, 'no second set up while it is on');
  const row = (await pool.query('select totp_secret_enc, totp_recovery from users where id = $1', [userId])).rows[0];
  assert.ok(!row.totp_secret_enc.includes(s.secret) && !Buffer.from(row.totp_secret_enc, 'base64').includes(key), 'the secret is stored encrypted'); assert.ok(!row.totp_recovery.includes(on.recovery_codes[0]) && row.totp_recovery.includes(hashCode(on.recovery_codes[0])), 'recovery codes are stored as hashes');
  // login now has two steps
  const first = await login(EMAIL, MYPW); assert.equal(first.data.two_factor, true); assert.equal(first.cookie, '', 'the password alone gives no session');
  assert.equal((await login(EMAIL, 'bad password', code(1))).status, 401);
  const bad = await login(EMAIL, MYPW, wrong()); assert.equal(bad.status, 401); assert.equal(bad.data.message, 'Wrong code'); assert.equal(bad.cookie, '');
  const used = await login(EMAIL, MYPW, code(0)); assert.equal(used.status, 401); assert.match(used.data.message, /already used/, 'the code that confirmed the set up cannot log in again');
  const next = code(1), ok = await login(EMAIL, MYPW, next); assert.ok(ok.cookie.startsWith('dh_session='), 'a fresh code logs in'); assert.equal((await api(EMAIL, 'GET', '/api/me', undefined, ok.cookie)).status, 200);
  assert.match((await login(EMAIL, MYPW, next)).data.message, /already used/, 'the same code does not work twice');
  // recovery code: once
  assert.ok((await login(EMAIL, MYPW, on.recovery_codes[0])).cookie.startsWith('dh_session=')); assert.equal((await login(EMAIL, MYPW, on.recovery_codes[0])).status, 401);
  assert.equal((await api(EMAIL, 'GET', '/api/auth/2fa', undefined, ok.cookie)).data.recovery_left, 9);
  // five wrong codes lock the second step, even for a good code
  let last: any; for (let i = 0; i < 4; i++) last = await login(EMAIL, MYPW, wrong()); assert.match(last.data.message, /Too many wrong codes/);
  const locked = await login(EMAIL, MYPW, on.recovery_codes[1]); assert.equal(locked.status, 401); assert.match(locked.data.message, /Too many wrong codes/); assert.equal(locked.cookie, '');
  // reset: not by the user's own colleague without the permission, yes by IT, and it is in the audit log
  assert.equal((await api(VIEWER, 'POST', `/api/users/${userId}/2fa-reset`)).status, 403);
  assert.equal((await api(EMAIL, 'POST', '/api/auth/2fa/disable', { password: 'wrong', code: on.recovery_codes[2] }, ok.cookie)).status, 400);
  assert.equal((await api(IT, 'POST', `/api/users/${userId}/2fa-reset`)).status, 201);
  assert.ok((await login(EMAIL, MYPW)).cookie.startsWith('dh_session='), 'after the reset the password is enough again');
  const log = (await api(IT, 'GET', '/api/logs/audit?pageSize=60')).data.rows.filter((r: any) => r.entity === 'two_factor' && r.entity_id === userId).map((r: any) => r.summary);
  for (const want of ['turned on', 'wrong code', 'recovery code used', 'locked for 10 minutes after 5 wrong codes']) assert.ok(log.includes(want), `audit log has "${want}"`); assert.ok(log.some((x: string) => x.startsWith('reset for Two Factor Test')));
});

test('a user can turn two factor off with the password and a code; the seeded users have it off', async () => {
  const s = (await api(EMAIL, 'POST', '/api/auth/2fa/setup', { password: MYPW })).data, key = unbase32(s.secret);
  const on = (await api(EMAIL, 'POST', '/api/auth/2fa/enable', { code: hotp(key, stepOf()) })).data;
  assert.equal((await api(EMAIL, 'POST', '/api/auth/2fa/disable', { password: MYPW, code: '12' })).status, 400);
  assert.equal((await api(EMAIL, 'POST', '/api/auth/2fa/disable', { password: MYPW, code: on.recovery_codes[3] })).data.enabled, false);
  assert.equal((await pool.query(`select count(*)::int as n from users where totp_enabled and email like '%@smilepoint.test' and email not like 'twofactor.%'`)).rows[0].n, 0);
});

test('idle timeout (off unless DH_IDLE_MINUTES is set): the session is renewed while the user works and ends after the idle time', async () => {
  process.env.DH_IDLE_MINUTES = '0.1';   // 6 seconds, the session clock counts whole seconds
  try {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), l = await login(IT, PW); await wait(3600);
    const mid = await api(IT, 'GET', '/api/me', undefined, l.cookie); assert.equal(mid.status, 200); assert.ok(mid.setCookie?.startsWith('dh_session='), 'a request in the second half of the idle time renews the session');
    const renewed = mid.setCookie!.split(';')[0]; await wait(3600);
    assert.equal((await api(IT, 'GET', '/api/me', undefined, l.cookie)).status, 401, 'the first session has ended'); assert.equal((await fetch(`${base}/api/permissions`, { headers: { cookie: renewed } })).status, 200, 'the renewed one still works');
    await wait(7200); assert.equal((await api(IT, 'GET', '/api/me', undefined, renewed)).status, 401, 'no request for longer than the idle time: logged out');
  } finally { delete process.env.DH_IDLE_MINUTES; }
  const l = await login(IT, PW); assert.equal((await api(IT, 'GET', '/api/me', undefined, l.cookie)).setCookie, null, 'without the setting nothing is renewed and the 12 hour limit applies');
});

test('backup: the whole database is written, read back into a scratch area and compared table by table; old backups beyond 14 are removed', async () => {
  for (let d = 1; d <= 15; d++) fs.mkdirSync(path.join(BACKUP_DIR, `2020-01-${String(d).padStart(2, '0')}T00-00-00`), { recursive: true });
  const b = await backup({ quiet: true, files: false }); assert.ok(b.tables >= 70 && b.rows > 20000, `${b.tables} tables, ${b.rows} rows`); assert.equal(newest(), b.dir);
  const kept = fs.readdirSync(BACKUP_DIR).sort(); assert.equal(kept.length, 14); assert.ok(!kept.includes('2020-01-01T00-00-00') && !kept.includes('2020-01-02T00-00-00') && kept.includes('2020-01-03T00-00-00'));
  const m = JSON.parse(fs.readFileSync(path.join(b.dir, 'manifest.json'), 'utf8')); assert.ok(m.tables.patients.rows > 1000 && m.tables.users.rows >= 8); assert.ok(m.tables.patients.rows > m.tables.organisations.rows, 'both organisations are in the backup, through the wall, one at a time');
  const c = await check({ quiet: true }); assert.deepEqual(c.problems, []); assert.equal(c.pass, true); assert.equal(c.rows, b.rows); assert.equal(c.tables, b.tables);
  assert.equal((await pool.query(`select count(*)::int as n from pg_namespace where nspname = 'dh_backup_check'`)).rows[0].n, 0, 'the scratch area is removed after the check');
  // a damaged backup must fail the check
  const man = path.join(b.dir, 'manifest.json'); m.tables.patients.rows += 1; fs.writeFileSync(man, JSON.stringify(m)); const broken = await check({ quiet: true }); assert.equal(broken.pass, false); assert.match(broken.problems.join(' '), /patients/);
});
