/**
 * Tests for the switch "two factor login required for everyone in this clinic". It reuses the enforcement of the group rule (security2.test.ts):
 * the same limited session, set up screen, grace days and IT reset. The test has a clinic of its own (ownclinic.ts), because the switch
 * affects every member of an organisation and other test files use the sample clinics at the same time.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool } from '../db/db';
import { hotp, stepOf, unbase32 } from '../core/totp';
import { OwnClinic, makeClinic } from './ownclinic';

const DEMO = 'Demo@2026', CODE = 'two_factor_setup_required';
let app: any, base = '', c: OwnClinic, itCookie = '';
async function login(email: string, code?: string) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: DEMO, code }) });
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function as(cookie: string, method: string, url: string, body?: any) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
async function setUp(cookie: string, shift = 0) {
  const s = await as(cookie, 'POST', '/api/auth/2fa/setup', { password: DEMO }); assert.equal(s.status, 201, s.txt);
  const key = unbase32(s.data.secret), e = await as(cookie, 'POST', '/api/auth/2fa/enable', { code: hotp(key, stepOf() + shift) }); assert.equal(e.status, 201, e.txt);
  return key;
}
const rule = (cookie: string, body: any) => as(cookie, 'POST', '/api/security/two-factor-clinic', body);
const since = (daysAgo: number) => c.sql((q) => q(`update organisations set require_2fa_since = now() - make_interval(days => $2) where id = $1`, [c.orgId, daysAgo]));

before(async () => { app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; c = await makeClinic('sec3', () => base); });
after(async () => { await app.close(); await pool.end(); });

test('off for every organisation in the sample data; IT only; the person switching it on must have two factor; people without it are counted and confirmed first', async () => {
  const on = (await pool.query(`select name from organisations where require_2fa and name not like '%test clinic%'`)).rows; assert.deepEqual(on, [], 'no sample organisation requires two factor');
  const it = (await login(c.it)).cookie, rec = (await login(c.reception)).cookie; itCookie = it;
  const first = await as(it, 'GET', '/api/security/two-factor-clinic'); assert.equal(first.status, 200, first.txt); assert.equal(first.data.on, false); assert.equal(first.data.users, 3); assert.equal(first.data.without_2fa, 3);
  assert.equal((await as(rec, 'GET', '/api/security/two-factor-clinic')).status, 403); assert.equal((await rule(rec, { required: true })).status, 403, 'IT only');
  const guard = await rule(it, { required: true, grace_days: 2, confirm: true }); assert.equal(guard.status, 400); assert.match(guard.data.message, /Turn on two factor login for your own account first/);
  await setUp(it);
  assert.equal((await rule(it, { required: true, grace_days: 31, confirm: true })).status, 400, 'grace days between 0 and 30');
  const ask = await rule(it, { required: true, grace_days: 2 }); assert.equal(ask.status, 400); assert.match(ask.data.message, /confirm to switch the rule on/);
  const done = await rule(it, { required: true, grace_days: 2, confirm: true }); assert.equal(done.status, 201, done.txt); assert.equal(done.data.on, true); assert.equal(done.data.grace_days, 2); assert.equal(done.data.without_2fa, 2);
  const aud = await c.sql((q) => q(`select summary from audit_log where entity = 'two_factor_rule' and entity_id = $1 order by id`, [c.orgId])); assert.match(aud[aud.length - 1].summary, /everyone in this organisation: on, 2 grace days; 2 of 3 people have not set it up yet/);
  // during the grace days: a reminder, and everything still opens
  const me = await as(rec, 'GET', '/api/me'); assert.deepEqual(me.data.two_factor, { required: true, enabled: false, limited: false, deadline: me.data.two_factor.deadline, days_left: 2, by: 'clinic' });
  assert.equal((await as(rec, 'GET', '/api/patients')).status, 200);
});

test('after the deadline: a limited session for someone in no group with a rule, set up lifts it, it cannot be switched off, IT reset, another organisation unaffected', async () => {
  await since(3);   // the grace days are over
  const rec = (await login(c.reception)), recCookie = rec.cookie; assert.deepEqual(rec.data, { ok: true, two_factor_setup: true }, 'the login says the session is limited');
  const blocked = await as(recCookie, 'GET', '/api/patients'); assert.equal(blocked.status, 403); assert.equal(blocked.data.code, CODE); assert.equal(blocked.data.message, 'This clinic requires two factor login for everyone. Set it up to continue.');
  const me = await as(recCookie, 'GET', '/api/me'); assert.equal(me.data.two_factor.limited, true); assert.equal(me.data.two_factor.by, 'clinic'); assert.deepEqual(me.data.permissions, []);
  await setUp(recCookie); assert.equal((await as(recCookie, 'GET', '/api/patients')).status, 200, 'the same session is a normal one again');
  const off = await as(recCookie, 'POST', '/api/auth/2fa/disable', { password: DEMO, code: '000000' }); assert.equal(off.status, 403); assert.match(off.data.message, /This clinic requires two factor login for everyone, so it cannot be turned off/);
  // IT reset: the clinic rule asks for a new set up at the next login
  const reset = await as(itCookie, 'POST', `/api/users/${c.receptionId}/2fa-reset`); assert.equal(reset.status, 201, reset.txt); assert.equal(reset.data.must_set_up_again, true);
  const again = await login(c.reception); assert.deepEqual(again.data, { ok: true, two_factor_setup: true });
});

test('the stricter deadline wins between the clinic rule and a group rule; switching off frees everyone; audit', async () => {
  // the viewer is limited now (deadline passed, no two factor)
  await since(3); const v = await login(c.viewer); assert.equal(v.data.two_factor_setup, true);
  // a group rule with a later deadline does not soften the clinic rule
  const [g] = await c.sql((q) => q(`update permission_groups set require_2fa = true, require_2fa_since = now(), require_2fa_grace_days = 10 where name = 'Viewer' returning id`)); assert.ok(g);
  let me = await as(v.cookie, 'GET', '/api/me'); assert.equal(me.data.two_factor.limited, true); assert.equal(me.data.two_factor.by, 'clinic');
  // a clinic rule with a later deadline than the group: the group's earlier deadline counts
  await c.sql((q) => q(`update organisations set require_2fa_since = now(), require_2fa_grace_days = 20 where id = $1`, [c.orgId]));
  me = await as(v.cookie, 'GET', '/api/me'); assert.equal(me.data.two_factor.limited, false); assert.equal(me.data.two_factor.by, 'group'); assert.equal(me.data.two_factor.days_left, 10);
  await c.sql((q) => q(`update permission_groups set require_2fa = false, require_2fa_since = null where name = 'Viewer'`));
  me = await as(v.cookie, 'GET', '/api/me'); assert.equal(me.data.two_factor.by, 'clinic'); assert.equal(me.data.two_factor.days_left, 20);
  // switch off: nobody is limited any more
  await since(30); const before = await as(v.cookie, 'GET', '/api/patients'); assert.equal(before.status, 403, 'limited while the rule is on');
  const off = await rule(itCookie, { required: false }); assert.equal(off.status, 201, off.txt); assert.equal(off.data.on, false);
  assert.equal((await as(v.cookie, 'GET', '/api/patients')).status, 200, 'switched off: the same session opens again'); assert.equal((await as(v.cookie, 'GET', '/api/me')).data.two_factor.required, false);
  const aud = await c.sql((q) => q(`select summary from audit_log where entity = 'two_factor_rule' and entity_id = $1 order by id`, [c.orgId])); assert.equal(aud[aud.length - 1].summary, 'two factor required for everyone in this organisation: off');
});

test('another organisation is not touched by this switch', async () => {
  await c.sql((q) => q(`update organisations set require_2fa = true, require_2fa_since = now() - interval '5 days', require_2fa_grace_days = 0 where id = $1`, [c.orgId]));
  const smile = await login('reception@smilepoint.test'); assert.deepEqual(smile.data, { ok: true }); const me = await as(smile.cookie, 'GET', '/api/me'); assert.equal(me.data.two_factor.required, false); assert.equal(me.data.two_factor.by, undefined);
  assert.equal((await as(smile.cookie, 'GET', '/api/patients')).status, 200);
  await c.sql((q) => q(`update organisations set require_2fa = false, require_2fa_since = null where id = $1`, [c.orgId]));
});
