/**
 * Tests for the rule "two factor login required for a group".
 * The test makes its own groups and users in the sample clinic and never changes a seeded group or user: other test files run at the same time.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { hotp, stepOf, unbase32 } from '../core/totp';
import { DEFAULT_GROUPS } from '../core/permissions';

const IT = 'it@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test', DEMO = 'Demo@2026';
const stamp = Date.now(), PW = 'Rule@2026x', CODE = 'two_factor_setup_required';
// The users of this test get an address outside the sample clinic's domain: the older two factor test checks that no sample address has two factor on.
const mail = (n: string) => `rule.${n}.${stamp}@rule2fa.test`;
let app: any, base = '', orgId = '';
const made: string[] = [];
async function login(email: string, password: string, code?: string) {
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, code }) });
  return { status: r.status, data: await r.json().catch(() => ({})), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const jar: Record<string, string> = {};
async function api(who: string, method: string, url: string, body?: any) {
  // `who` is a session cookie, or the email of a seeded user (logged in once and remembered)
  const cookie = who.includes('=') ? who : (jar[who] ||= (await login(who, DEMO)).cookie);
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const group = async (name: string, permissions: string[]) => { const r = await api(IT, 'POST', '/api/permission-groups', { name: `${name} ${stamp}`, permissions }); assert.ok(r.status < 300, r.txt); return r.data.id as string; };
const user = async (n: string, groupIds: string[]) => { const r = await api(IT, 'POST', '/api/users', { email: mail(n), name: `Rule Test ${n}`, password: PW, group_ids: groupIds }); assert.ok(r.status < 300, r.txt); made.push(mail(n)); return (await pool.query('select id from users where email = $1', [mail(n)])).rows[0].id as string; };
const rule = (who: string, id: string, body: any) => api(who, 'POST', `/api/permission-groups/${id}/two-factor`, body);
const audits = (entity: string, id: string) => tx({ orgId } as any, (q) => q('select action, summary from audit_log where entity = $1 and entity_id = $2 order by at', [entity, id])) as Promise<{ action: string; summary: string }[]>;
/** Sets up two factor through the open steps and returns the secret key and the recovery codes. The code of the next time step is used, so a later login can use the one after. */
async function setUp(cookie: string, shift = 0) {
  const s = await api(cookie, 'POST', '/api/auth/2fa/setup', { password: PW }); assert.equal(s.status, 201, s.txt);
  const key = unbase32(s.data.secret), e = await api(cookie, 'POST', '/api/auth/2fa/enable', { code: hotp(key, stepOf() + shift) }); assert.equal(e.status, 201, e.txt);
  return { key, recovery: e.data.recovery_codes as string[] };
}

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
});
after(async () => {
  // the users made here are closed and the groups made here are removed, so a later run or a person using the sample data meets nothing odd
  await pool.query('update users set disabled_at = now() where email = any($1)', [made]).catch(() => undefined);
  await tx({ orgId } as any, async (q) => {
    await q('update memberships set deleted_at = now() where user_id in (select id from users where email = any($1))', [made]);
    await q(`update permission_groups set require_2fa = false, require_2fa_since = null, deleted_at = now() where name like $1`, [`% ${stamp}`]);
  }).catch(() => undefined);
  await app.close(); await pool.end();
});

test('the rule is off for every seeded group, and the sample logins work as before', async () => {
  const groups = (await api(IT, 'GET', '/api/permission-groups')).data as any[];
  for (const name of Object.keys(DEFAULT_GROUPS)) { const g = groups.find((x) => x.name === name); assert.ok(g, `seeded group ${name}`); assert.equal(g.require_2fa, false, `${name} must not require two factor in the sample data`); }
  const me = await api(IT, 'GET', '/api/me'); assert.equal(me.status, 200); assert.deepEqual(me.data.two_factor, { required: false, enabled: false, limited: false, deadline: null, days_left: null });
  assert.equal((await api(VIEWER, 'GET', '/api/patients')).status, 200);
});

test('switching the rule on: permissions, the count of members without two factor, grace days checked, audit; another clinic cannot touch it', async () => {
  const g = await group('Rule count', ['patients.view']); await user('count1', [g]); await user('count2', [g]);
  assert.equal((await rule(VIEWER, g, { required: true })).status, 403, 'needs the permission to manage groups');
  assert.equal((await rule(OTHER, g, { required: true })).status, 404, 'a group of another clinic is not found');
  assert.equal((await rule(IT, g, { required: true, grace_days: 31 })).status, 400); assert.equal((await rule(IT, g, { required: true, grace_days: -1 })).status, 400);
  const before = ((await api(IT, 'GET', '/api/permission-groups')).data as any[]).find((x) => x.id === g);
  assert.equal(before.require_2fa, false); assert.equal(before.users, 2); assert.equal(before.without_2fa, 2, 'the screen shows how many members have not set it up, before confirming');
  const on = await rule(IT, g, { required: true, grace_days: 3 }); assert.equal(on.status, 201, on.txt);
  assert.equal(on.data.require_2fa, true); assert.equal(on.data.require_2fa_grace_days, 3); assert.equal(on.data.without_2fa, 2); assert.ok(on.data.require_2fa_since);
  // changing only the grace days keeps the clock; switching off clears it
  const again = await rule(IT, g, { required: true, grace_days: 5 }); assert.equal(again.data.require_2fa_since, on.data.require_2fa_since, 'the grace clock starts once'); assert.equal(again.data.require_2fa_grace_days, 5);
  const off = await rule(IT, g, { required: false }); assert.equal(off.data.require_2fa, false); assert.equal(off.data.require_2fa_since, null);
  const log = await audits('two_factor_rule', g);
  assert.ok(log.some((l) => /: on, 3 grace days; 2 of 2 members have not set it up yet/.test(l.summary)), JSON.stringify(log)); assert.ok(log.some((l) => /: off$/.test(l.summary)));
  // Delta Dental has no such rule and is not affected by anything here
  const delta = await api(OTHER, 'GET', '/api/me'); assert.equal(delta.data.two_factor.required, false); assert.equal((await api(OTHER, 'GET', '/api/patients')).status, 200);
  assert.ok(((await api(OTHER, 'GET', '/api/permission-groups')).data as any[]).every((x) => x.id !== g));
});

test('after the deadline: a session that already exists is limited at its next request, a new login is limited, and only the set up steps open', async () => {
  const g = await group('Rule limited', ['patients.view', 'dashboard.view']), uid = await user('limited', [g]);
  const old = await login(mail('limited'), PW); assert.equal(old.status, 201); assert.deepEqual(old.data, { ok: true });
  assert.equal((await api(old.cookie, 'GET', '/api/patients')).status, 200, 'a normal session before the rule');
  assert.equal((await rule(IT, g, { required: true })).status, 201);
  // the session from before the rule
  const stopped = await api(old.cookie, 'GET', '/api/patients'); assert.equal(stopped.status, 403); assert.equal(stopped.data.code, CODE); assert.match(stopped.data.message, /requires two factor/);
  // a new login with the right password
  const fresh = await login(mail('limited'), PW); assert.equal(fresh.status, 201); assert.deepEqual(fresh.data, { ok: true, two_factor_setup: true });
  // what a limited session can reach
  const me = await api(fresh.cookie, 'GET', '/api/me'); assert.equal(me.status, 200);
  assert.equal(me.data.two_factor.limited, true); assert.equal(me.data.two_factor.required, true); assert.equal(me.data.two_factor.enabled, false); assert.deepEqual(me.data.permissions, [], 'a limited session is told no permissions'); assert.equal(me.data.user.email, mail('limited'));
  assert.equal((await api(fresh.cookie, 'GET', '/api/auth/2fa')).status, 200);
  // everything else answers 403 with the code the web app understands
  for (const [m, u, b] of [['GET', '/api/patients'], ['GET', '/api/lookups'], ['GET', '/api/badges'], ['GET', '/api/users'], ['GET', '/api/permission-groups'], ['POST', '/api/auth/password', { current: PW, next: 'Another@2026' }],
    ['POST', '/api/auth/switch-org', { orgId }], ['POST', '/api/auth/2fa/disable', { password: PW, code: '000000' }], ['GET', '/api/r/studies'], ['POST', '/api/patients', { full_name: 'x' }]] as [string, string, any?][]) {
    const r = await api(fresh.cookie, m, u, b); assert.equal(r.status, 403, `${m} ${u} must be closed to a limited session, got ${r.status}`); assert.equal(r.data.code, CODE, `${m} ${u}`);
  }
  assert.equal((await pool.query('select password_hash from users where id = $1', [uid])).rows.length, 1);
  // log out is open
  const out = await api(old.cookie, 'POST', '/api/auth/logout'); assert.equal(out.status, 201);
  const log = await audits('user', uid); assert.ok(log.some((l) => l.action === 'login' && /limited session: two factor set up required by the group rule/.test(l.summary ?? '')), JSON.stringify(log));
});

test('set up lifts the limit on the same session; then the login asks for the code, a recovery code works, and the user cannot switch two factor off', async () => {
  const g = await group('Rule setup', ['patients.view']), uid = await user('setup', [g]);
  assert.equal((await rule(IT, g, { required: true })).status, 201);
  const s = await login(mail('setup'), PW); assert.equal(s.data.two_factor_setup, true); assert.equal((await api(s.cookie, 'GET', '/api/patients')).status, 403);
  // a wrong password or a wrong code does not finish the set up
  assert.equal((await api(s.cookie, 'POST', '/api/auth/2fa/setup', { password: 'wrong' })).status, 400);
  const { key, recovery } = await setUp(s.cookie); assert.equal(recovery.length, 10);
  // the same cookie is now a normal session: no new login was needed
  assert.equal((await api(s.cookie, 'GET', '/api/patients')).status, 200); const me = await api(s.cookie, 'GET', '/api/me');
  assert.deepEqual({ r: me.data.two_factor.required, e: me.data.two_factor.enabled, l: me.data.two_factor.limited }, { r: true, e: true, l: false }); assert.ok(me.data.permissions.includes('patients.view'));
  assert.ok((await audits('two_factor', uid)).some((l) => /forced set up by the group rule/.test(l.summary)), 'the forced set up is in the audit log');
  // logging in again: the password alone gives nothing, the next code or a recovery code opens a normal session
  const p = await login(mail('setup'), PW); assert.deepEqual(p.data, { ok: false, two_factor: true }); assert.equal(p.cookie, '');
  const c = await login(mail('setup'), PW, hotp(key, stepOf() + 1)); assert.deepEqual(c.data, { ok: true }); assert.equal((await api(c.cookie, 'GET', '/api/patients')).status, 200);
  const r = await login(mail('setup'), PW, recovery[0]); assert.deepEqual(r.data, { ok: true }, 'a recovery code still works as the second step');
  assert.equal((await login(mail('setup'), PW, recovery[0])).status, 401, 'a recovery code works once');
  // switching it off is refused while a group requires it, even with the right password and a valid code
  const off = await api(r.cookie, 'POST', '/api/auth/2fa/disable', { password: PW, code: recovery[1] }); assert.equal(off.status, 403); assert.match(off.data.message, /cannot be turned off/);
  assert.equal((await pool.query('select totp_enabled from users where id = $1', [uid])).rows[0].totp_enabled, true);
  assert.equal((await api(r.cookie, 'GET', '/api/me')).data.two_factor.required, true);
  // once the rule is off again the user may switch it off
  assert.equal((await rule(IT, g, { required: false })).status, 201);
  assert.equal((await api(r.cookie, 'POST', '/api/auth/2fa/disable', { password: PW, code: recovery[1] })).status, 201);
});

test('an IT reset is allowed and sends the user back to the forced set up at the next login', async () => {
  const g = await group('Rule reset', ['patients.view']), uid = await user('reset', [g]);
  const first = await login(mail('reset'), PW); await setUp(first.cookie);   // set up by choice, before any rule
  assert.equal((await rule(IT, g, { required: true })).status, 201);
  assert.equal((await api(first.cookie, 'GET', '/api/patients')).status, 200, 'a member who already has two factor is not disturbed');
  const reset = await api(IT, 'POST', `/api/users/${uid}/2fa-reset`); assert.equal(reset.status, 201); assert.equal(reset.data.must_set_up_again, true);
  assert.ok((await audits('two_factor', uid)).some((l) => /reset for Rule Test reset by .*the next login asks for a new set up/.test(l.summary)));
  assert.equal((await api(first.cookie, 'GET', '/api/patients')).data.code, CODE, 'the session from before the reset is limited at once');
  const next = await login(mail('reset'), PW); assert.deepEqual(next.data, { ok: true, two_factor_setup: true });
  await setUp(next.cookie, 1); assert.equal((await api(next.cookie, 'GET', '/api/patients')).status, 200);
});

test('grace period: a reminder with the days left and full access until the deadline, limited after it', async () => {
  const g = await group('Rule grace', ['patients.view']); await user('grace', [g]);
  assert.equal((await rule(IT, g, { required: true, grace_days: 5 })).status, 201);
  const s = await login(mail('grace'), PW); assert.deepEqual(s.data, { ok: true }); assert.equal((await api(s.cookie, 'GET', '/api/patients')).status, 200);
  const me = (await api(s.cookie, 'GET', '/api/me')).data.two_factor; assert.equal(me.required, true); assert.equal(me.limited, false); assert.equal(me.days_left, 5); assert.ok(new Date(me.deadline).getTime() > Date.now());
  // six days later (the test moves the switch on time of its own group back)
  await tx({ orgId } as any, (q) => q(`update permission_groups set require_2fa_since = now() - interval '6 days' where id = $1`, [g]));
  assert.equal((await api(s.cookie, 'GET', '/api/patients')).data.code, CODE); const late = (await api(s.cookie, 'GET', '/api/me')).data.two_factor; assert.equal(late.limited, true); assert.equal(late.days_left, null);
  // a user in two groups follows the earliest deadline; a group without the rule changes nothing
  const free = await group('Rule free', ['dashboard.view']); await user('two', [g, free]);
  assert.deepEqual((await login(mail('two'), PW)).data, { ok: true, two_factor_setup: true });
});

test('the administrator guard: whoever switches the rule on for a group they are in must already have two factor on', async () => {
  const g = await group('Rule admins', ['settings.groups.view', 'settings.groups.manage', 'settings.users.view']); await user('admin', [g]);
  const a = await login(mail('admin'), PW);
  const no = await rule(a.cookie, g, { required: true }); assert.equal(no.status, 400); assert.match(no.data.message, /You are in this group\. Turn on two factor login for your own account first/);
  assert.equal(((await api(a.cookie, 'GET', '/api/permission-groups')).data as any[]).find((x) => x.id === g).require_2fa, false, 'nothing was switched on');
  // the same person can switch it on for a group they are not in, without two factor
  const other = await group('Rule others', ['patients.view']); assert.equal((await rule(a.cookie, other, { required: true })).status, 201); assert.equal((await rule(a.cookie, other, { required: false })).status, 201);
  // with two factor on, their own group is accepted and they keep working
  await setUp(a.cookie); const yes = await rule(a.cookie, g, { required: true }); assert.equal(yes.status, 201, yes.txt); assert.equal(yes.data.without_2fa, 0);
  assert.equal((await api(a.cookie, 'GET', '/api/permission-groups')).status, 200);
});
