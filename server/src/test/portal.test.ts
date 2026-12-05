/**
 * Tests for the patient portal login: activation code from the clinic, login with mobile number and password, lockout, session limits,
 * the wall between portal sessions and staff sessions, the wall between clinics and between patients, a shared mobile number, disabling,
 * the audit trail, and the old private link. The test creates its own patients with its own mobile numbers and never depends on counts.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { PORTAL_COOKIE, PORTAL_RULES, deliverPortalCode, normPhone, passwordProblem, portalLimit, resetPortalLimiter } from '../modules/portal.controller';

const IT = 'it@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test';
const stamp = String(Date.now()).slice(-6), PW = `Blue-river-${stamp}`, PW2 = `Green-hill-${stamp}`, PW3 = `Red-stone-${stamp}`;
let app: any, base = '', orgA = '', orgB = '', codeA = '', codeB = '', branches: string[] = [], n = 0;
const jar: Record<string, string> = {}, secrets: string[] = [PW, PW2, PW3];
async function staff(who: string, method: string, path: string, body?: any) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: jar[who] }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
/** A call as a patient's browser would make it: only the portal cookie, never a staff cookie. */
async function portal(cookie: string, method: string, path: string, body?: any, extra: Record<string, string> = {}) {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(base + path, { method, headers: { ...(raw ? {} : { 'content-type': 'application/json' }), ...(cookie ? { cookie } : {}), ...extra }, body: raw ? new Uint8Array(body) : body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt, setCookie: r.headers.get('set-cookie') ?? '' };
}
const asA = (fn: (q: any) => Promise<any>): Promise<any> => tx({ orgId: orgA } as any, fn), asB = (fn: (q: any) => Promise<any>): Promise<any> => tx({ orgId: orgB } as any, fn);
/** A new patient of the test, with a mobile number nobody else has (or a given one, to share it). The patients are spread over the branches, so lists that other tests read keep a mix of branches. */
async function newPatient(phone?: string) {
  const who = IT, branch = branches[n % branches.length];
  const ph = phone ?? `+2011${stamp}${String(n++).padStart(2, '0')}`;
  const r = await staff(who, 'POST', '/api/patients', { full_name: `بوابة اختبار ${stamp} ${n}`, branch_id: branch, phone: ph, confirm_new: true }); assert.equal(r.status, 201, r.txt);
  return { id: r.data.id as string, file_no: r.data.file_no as number, phone: ph, local: '0' + ph.slice(3) };
}
async function issue(patientId: string, who = IT) { const r = await staff(who, 'POST', `/api/patients/${patientId}/portal-account`); assert.equal(r.status, 201, r.txt); secrets.push(r.data.code, r.data.code.replace('-', '')); return r.data; }
const activate = (clinic: string, phone: string, code: string, password: string) => portal('', 'POST', `/api/portal/c/${clinic}/activate`, { phone, code, password });
async function login(clinic: string, phone: string, password: string) { const r = await portal('', 'POST', `/api/portal/c/${clinic}/login`, { phone, password }); return { ...r, cookie: r.setCookie.split(';')[0] }; }
/** A patient with an active portal account and the password PW. */
async function activePatient() { const p = await newPatient(), c = await issue(p.id); const a = await activate(codeA, p.local, c.code, PW); assert.equal(a.status, 201, a.txt); return p; }
const account = async (patientId: string) => (await asA((q) => q('select * from portal_accounts where patient_id = $1', [patientId])))[0];

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const orgs = (await pool.query("select id, name, portal_code from organisations where name like 'Smile%' or name = 'Delta Dental Clinic'")).rows;
  orgA = orgs.find((o) => o.name.startsWith('Smile')).id; codeA = orgs.find((o) => o.name.startsWith('Smile')).portal_code; orgB = orgs.find((o) => o.name === 'Delta Dental Clinic').id; codeB = orgs.find((o) => o.name.startsWith('Delta')).portal_code;
  branches = (await staff(IT, 'GET', '/api/me')).data.branches.map((b: any) => b.id);
  portalLimit.max = 100000;   // every call here comes from one address; the limit has its own test below
  PORTAL_RULES.answerFloorMs = 0;   // the floor under every answer has its own test below; without it the other tests run faster
});
after(async () => { await app.close(); await pool.end(); });

test('rules: mobile numbers are compared in one shape, and weak passwords are refused', () => {
  assert.equal(normPhone('+201001234567'), '1001234567'); assert.equal(normPhone('01001234567'), '1001234567'); assert.equal(normPhone('0020 100 123 4567'), '1001234567'); assert.equal(normPhone('٠١٠٠١٢٣٤٥٦٧'), '1001234567');
  assert.equal(normPhone('123'), '', 'too short is no number'); assert.equal(normPhone(undefined), '');
  assert.match(passwordProblem('short')!, /at least 10/); assert.match(passwordProblem('1234567890')!, /easy to guess/); assert.match(passwordProblem('aaaaaaaaaaaa')!, /easy to guess/); assert.match(passwordProblem('Password123')!, /easy to guess/);
  assert.match(passwordProblem('01001234567', '1001234567')!, /easy to guess/, 'the mobile number itself is not a password'); assert.match(passwordProblem('x'.repeat(129))!, /too long/); assert.equal(passwordProblem(PW), null);
});

test('activation: the clinic prints a code once, the patient sets a password with it; wrong, expired and used codes are refused', async () => {
  const p = await newPatient();
  assert.equal((await staff(VIEWER, 'POST', `/api/patients/${p.id}/portal-account`)).status, 403, 'issuing a code needs the manage permission');
  assert.equal((await staff(OTHER, 'POST', `/api/patients/${p.id}/portal-account`)).status, 404, 'another clinic cannot issue a code for this patient');
  const c = await issue(p.id);
  assert.match(c.code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/, 'eight characters that are easy to read aloud'); assert.equal(c.kind, 'activation'); assert.equal(c.channel, 'slip'); assert.equal(c.clinic_code, codeA);
  assert.ok(Math.abs(new Date(c.expires_at).getTime() - Date.now() - 48 * 3600000) < 60000, 'valid 48 hours');
  const row = await account(p.id); assert.equal(row.status, 'pending'); assert.ok(row.code_hash && !row.code_hash.includes(c.code.replace('-', '')), 'only a hash of the code is stored'); assert.equal(row.login_id, null);
  const state = await staff(IT, 'GET', `/api/patients/${p.id}/portal-account`); assert.equal(state.data.account.code_waiting, true); assert.ok(!state.txt.includes(c.code), 'the code is shown once, never again');
  // the page itself
  assert.equal((await portal('', 'GET', `/api/portal/c/${codeA}`)).data.clinic, 'Smile Point Clinics'); assert.equal((await portal('', 'GET', '/api/portal/c/nosuchclinic')).status, 404);
  // refused before the code is even looked at
  assert.equal((await activate(codeA, p.local, c.code, 'short')).status, 400); assert.equal((await activate(codeA, p.local, c.code, '1234567890')).status, 400);
  assert.equal((await activate('nosuchclinic', p.local, c.code, PW)).status, 404); assert.equal((await activate(codeB, p.local, c.code, PW)).status, 400, 'the code does not work on another clinic');
  // a wrong code and an unknown number get the very same answer
  const wrong = await activate(codeA, p.local, 'ZZZZ-ZZZZ', PW), unknown = await activate(codeA, '01000000001', c.code, PW);
  assert.equal(wrong.status, 400); assert.equal(unknown.status, 400); assert.equal(wrong.txt, unknown.txt); assert.equal((await account(p.id)).code_fails, 1);
  // the right code, typed in small letters and without the dash, with the number in its international shape
  const ok = await activate(codeA, p.phone, c.code.replace('-', '').toLowerCase(), PW); assert.equal(ok.status, 201, ok.txt); assert.equal(ok.setCookie, '', 'activation does not log in by itself');
  const act = await account(p.id); assert.equal(act.status, 'active'); assert.equal(act.code_hash, null); assert.ok(act.login_id);
  const [l] = await asA((q) => q('select * from portal_logins where id = $1', [act.login_id])); assert.match(l.password_hash, /^scrypt\$/, 'the same slow hash as staff passwords'); assert.ok(!l.password_hash.includes(PW));
  assert.equal((await activate(codeA, p.local, c.code, PW2)).status, 400, 'a code works once'); assert.equal((await login(codeA, p.local, PW2)).status, 401); assert.equal((await login(codeA, p.local, PW)).status, 201);

  // five wrong tries cancel the code, even the right code is refused after that
  const q2 = await newPatient(), c2 = await issue(q2.id);
  for (let i = 0; i < 5; i++) assert.equal((await activate(codeA, q2.local, 'AAAA-AAA' + 'BCDEF'[i], PW)).status, 400);
  assert.equal((await account(q2.id)).code_hash, null, 'the code is gone after five wrong tries'); assert.equal((await activate(codeA, q2.local, c2.code, PW)).status, 400); assert.equal((await account(q2.id)).status, 'pending');
  // an expired code
  const c3 = await issue(q2.id); await asA((q) => q(`update portal_accounts set code_expires_at = now() - interval '1 minute' where patient_id = $1`, [q2.id]));
  assert.equal((await activate(codeA, q2.local, c3.code, PW)).status, 400, 'expired'); assert.equal((await staff(IT, 'GET', `/api/patients/${q2.id}/portal-account`)).data.account.code_waiting, false);
  // a patient with no mobile number cannot get a code
  await asA((q) => q('update persons set phone = null where id = (select person_id from patients where id = $1)', [q2.id]));
  const none = await staff(IT, 'POST', `/api/patients/${q2.id}/portal-account`); assert.equal(none.status, 400); assert.match(none.data.message, /mobile number/);
});

test('login: mobile number and password; the same answer for a wrong password and an unknown number; the portal content through the session', async () => {
  const p = await activePatient();
  const bad = await login(codeA, p.local, PW + 'x'), unknown = await login(codeA, '01000000002', PW), noPw = await login(codeA, p.local, '');
  assert.equal(bad.status, 401); assert.equal(unknown.status, 401); assert.equal(bad.txt, unknown.txt, 'nothing tells whether the number exists'); assert.equal(noPw.txt, bad.txt); assert.equal(bad.setCookie, '');
  assert.equal((await login(codeB, p.local, PW)).status, 401, 'the login belongs to one clinic'); assert.equal((await login('nosuchclinic', p.local, PW)).status, 404);
  const s = await login(codeA, p.phone, PW); assert.equal(s.status, 201, s.txt);
  assert.match(s.setCookie, new RegExp(`^${PORTAL_COOKIE}=`)); assert.match(s.setCookie, /HttpOnly/i); assert.match(s.setCookie, /SameSite=Lax/i); assert.match(s.setCookie, /Path=\/api\/portal/i); assert.ok(!/Max-Age|Expires/i.test(s.setCookie), 'the cookie ends with the browser');
  const viaProxy = await portal('', 'POST', `/api/portal/c/${codeA}/login`, { phone: p.local, password: PW }, { 'x-forwarded-proto': 'https' }); assert.match(viaProxy.setCookie, /Secure/i, 'Secure when the page is served over https');
  const token = decodeURIComponent(s.cookie.split('=')[1]).split('.')[1], [sess] = await asA((q) => q('select token_hash from portal_sessions order by created_at desc limit 50')); assert.ok(sess && !(await asA((q) => q('select 1 from portal_sessions where token_hash = $1', [token]))).length, 'the token is stored only as a hash');
  const me = await portal(s.cookie, 'GET', '/api/portal/session/me'); assert.equal(me.status, 200); assert.equal(me.data.persons.length, 1); assert.equal(me.data.persons[0].file_no, p.file_no); assert.equal(me.data.current, me.data.persons[0].account_id); assert.equal(me.data.clinic, 'Smile Point Clinics');
  const sum = await portal(s.cookie, 'GET', '/api/portal/session'); assert.equal(sum.status, 200); assert.equal(sum.data.file_no, p.file_no); for (const k of ['appointments', 'plans', 'invoices', 'reports']) assert.ok(Array.isArray(sum.data[k]), k);
  // requests and a photo, as with the private link
  const rq = await portal(s.cookie, 'POST', '/api/portal/session/requests', { kind: 'booking', body: { day: '2027-01-10', time: 'morning', note: 'check up' } }); assert.equal(rq.status, 201, rq.txt);
  assert.equal((await asA((q) => q('select patient_id from portal_requests where id = $1', [rq.data.id])))[0].patient_id, p.id); assert.equal((await portal(s.cookie, 'POST', '/api/portal/session/requests', { kind: 'nonsense' })).status, 400);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const ph = await portal(s.cookie, 'POST', '/api/portal/session/photo', png, { 'content-type': 'image/png' }); assert.equal(ph.status, 201, ph.txt); assert.equal((await asA((q) => q('select patient_id from studies where id = $1', [ph.data.study_id])))[0].patient_id, p.id);
  // a page of another website cannot act with the cookie, and nobody is in without the cookie
  assert.equal((await portal(s.cookie, 'POST', '/api/portal/session/requests', { kind: 'message', body: { note: 'x' } }, { origin: 'https://evil.example' })).status, 403);
  for (const path of ['/api/portal/session', '/api/portal/session/me']) assert.equal((await portal('', 'GET', path)).status, 401);
  assert.equal((await portal('', 'POST', '/api/portal/session/requests', { kind: 'message', body: {} })).status, 401);
  const acc = await account(p.id); assert.ok(acc.last_login_at, 'the clinic sees the last login');
});

test('lockout: five wrong passwords lock the login for 15 minutes, even for the right password, and it opens again after that', async () => {
  const p = await activePatient(), bodies = new Set<string>();
  for (let i = 0; i < 5; i++) { const r = await login(codeA, p.local, `wrong-password-${i}`); assert.equal(r.status, 401); bodies.add(r.txt); }
  const acc = await account(p.id), [l] = await asA((q) => q('select * from portal_logins where id = $1', [acc.login_id]));
  assert.ok(l.locked_until, 'locked'); const mins = (new Date(l.locked_until).getTime() - Date.now()) / 60000; assert.ok(mins > 14 && mins <= 15, `locked for 15 minutes, got ${mins}`);
  const right = await login(codeA, p.local, PW); assert.equal(right.status, 401, 'the right password does not open a locked login'); bodies.add(right.txt); assert.equal(bodies.size, 1, 'the answer never changes, locked or not');
  assert.equal((await staff(IT, 'GET', `/api/patients/${p.id}/portal-account`)).data.account.locked, true, 'the clinic sees the lock');
  await asA((q) => q(`update portal_logins set locked_until = now() - interval '1 second' where id = $1`, [l.id]));
  assert.equal((await login(codeA, p.local, PW)).status, 201, 'open again when the 15 minutes are over'); assert.equal((await asA((q) => q('select fails from portal_logins where id = $1', [l.id])))[0].fails, 0);
  // four wrong tries and then a right one start the count again
  for (let i = 0; i < 4; i++) await login(codeA, p.local, 'still-wrong-pw'); assert.equal((await login(codeA, p.local, PW)).status, 201); for (let i = 0; i < 4; i++) await login(codeA, p.local, 'still-wrong-pw'); assert.equal((await login(codeA, p.local, PW)).status, 201);
});

test('timing: login and activation never answer faster than the floor, for a real number, an unknown number, a right and a wrong password', async () => {
  const p = await activePatient(), c = await issue((await newPatient()).id), took = async (fn: () => Promise<any>) => { const t = Date.now(); await fn(); return Date.now() - t; };
  PORTAL_RULES.answerFloorMs = 300;
  try { const times = [await took(() => login(codeA, p.local, 'a-wrong-password')), await took(() => login(codeA, '01000000005', 'a-wrong-password')), await took(() => login(codeA, p.local, PW)), await took(() => login('nosuchclinic', p.local, PW)),
      await took(() => activate(codeA, '01000000005', c.code, PW)), await took(() => activate(codeA, p.local, 'ZZZZ-ZZZZ', PW))];
    for (const ms of times) assert.ok(ms >= 295 && ms < 1500, `every answer takes the floor of 300 ms, got ${times.join(', ')}`);
  } finally { PORTAL_RULES.answerFloorMs = 0; }
});

test('limit per address: too many tries from one connection are refused for a while', async () => {
  const before = portalLimit.max; resetPortalLimiter(); portalLimit.max = 3;
  try { for (let i = 0; i < 3; i++) assert.equal((await login(codeA, '01000000003', 'whatever-pw')).status, 401);
    const r = await login(codeA, '01000000003', 'whatever-pw'); assert.equal(r.status, 429); assert.match(r.data.message, /Too many tries/); assert.equal((await activate(codeA, '01000000003', 'AAAA-AAAA', PW)).status, 429, 'activation shares the limit');
  } finally { portalLimit.max = before; resetPortalLimiter(); }
});

test('sessions: 30 minutes idle, 12 hours at most, log out, log out everywhere', async () => {
  const p = await activePatient(), acc = await account(p.id), last = async () => (await asA((q) => q('select * from portal_sessions where login_id = $1 order by created_at desc limit 1', [acc.login_id])))[0];
  const a = await login(codeA, p.local, PW); assert.equal((await portal(a.cookie, 'GET', '/api/portal/session/me')).status, 200);
  await asA((q) => q(`update portal_sessions set last_seen_at = now() - interval '29 minutes' where login_id = $1`, [acc.login_id])); assert.equal((await portal(a.cookie, 'GET', '/api/portal/session/me')).status, 200, '29 minutes idle is fine');
  assert.ok(Date.now() - new Date((await last()).last_seen_at).getTime() < 5000, 'working keeps the session awake');
  await asA((q) => q(`update portal_sessions set last_seen_at = now() - interval '31 minutes' where login_id = $1`, [acc.login_id]));
  assert.equal((await portal(a.cookie, 'GET', '/api/portal/session/me')).status, 401, 'idle for more than 30 minutes'); assert.match((await last()).ended_why, /idle/); assert.equal((await portal(a.cookie, 'GET', '/api/portal/session')).status, 401, 'an ended session stays ended');
  const b = await login(codeA, p.local, PW), bId = (await last()).id; await asA((q) => q(`update portal_sessions set created_at = now() - interval '12 hours 1 minute' where id = $1`, [bId]));
  assert.equal((await portal(b.cookie, 'GET', '/api/portal/session/me')).status, 401, '12 hours since login, even while working'); assert.match((await asA((q) => q('select ended_why from portal_sessions where id = $1', [bId])))[0].ended_why, /12 hours/);
  // log out ends one session; log out everywhere ends all of them
  const c = await login(codeA, p.local, PW), d = await login(codeA, p.local, PW), e = await login(codeA, p.local, PW);
  const out = await portal(c.cookie, 'POST', '/api/portal/session/logout'); assert.equal(out.status, 201); assert.match(out.setCookie, new RegExp(`^${PORTAL_COOKIE}=;`)); assert.equal((await portal(c.cookie, 'GET', '/api/portal/session/me')).status, 401); assert.equal((await portal(d.cookie, 'GET', '/api/portal/session/me')).status, 200);
  const all = await portal(d.cookie, 'POST', '/api/portal/session/logout-all'); assert.equal(all.status, 201); assert.equal(all.data.ended, 2); assert.equal((await portal(d.cookie, 'GET', '/api/portal/session/me')).status, 401); assert.equal((await portal(e.cookie, 'GET', '/api/portal/session/me')).status, 401);
  // a made up cookie
  for (const fake of [`${PORTAL_COOKIE}=${orgA}.${'a'.repeat(43)}`, `${PORTAL_COOKIE}=nonsense`, `${PORTAL_COOKIE}=${orgB}.${decodeURIComponent(a.cookie.split('=')[1]).split('.')[1]}`]) assert.equal((await portal(fake, 'GET', '/api/portal/session/me')).status, 401);
});

test('change password: the old one is asked, other sessions end, this session gets a new token, the old password stops working', async () => {
  const p = await activePatient(), a = await login(codeA, p.local, PW), other = await login(codeA, p.local, PW);
  assert.equal((await portal(a.cookie, 'POST', '/api/portal/session/password', { current: 'not-the-password', next: PW2 })).status, 400); assert.equal((await portal(a.cookie, 'POST', '/api/portal/session/password', { current: PW, next: 'short' })).status, 400);
  assert.equal((await portal(a.cookie, 'POST', '/api/portal/session/password', { current: PW, next: PW })).status, 400, 'the new one must differ'); assert.equal((await portal('', 'POST', '/api/portal/session/password', { current: PW, next: PW2 })).status, 401);
  const ch = await portal(a.cookie, 'POST', '/api/portal/session/password', { current: PW, next: PW2 }); assert.equal(ch.status, 201, ch.txt); const fresh = ch.setCookie.split(';')[0]; assert.notEqual(fresh, a.cookie);
  assert.equal((await portal(fresh, 'GET', '/api/portal/session/me')).status, 200, 'this session goes on with its new token'); assert.equal((await portal(a.cookie, 'GET', '/api/portal/session/me')).status, 401, 'the old token is dead'); assert.equal((await portal(other.cookie, 'GET', '/api/portal/session/me')).status, 401, 'other sessions ended');
  assert.equal((await login(codeA, p.local, PW)).status, 401); assert.equal((await login(codeA, p.local, PW2)).status, 201);
});

test('walls: a portal session is not a staff session, a staff session is not a portal session, and nothing crosses clinics or patients', async () => {
  const p = await activePatient(), stranger = await activePatient(), s = await login(codeA, p.local, PW), token = decodeURIComponent(s.cookie.split('=')[1]);
  // staff addresses refuse the portal cookie, also when it is sent under the staff cookie's name or as a bearer token
  for (const path of ['/api/me', '/api/patients', `/api/patients/${p.id}`, '/api/portal-accounts', '/api/r/portal-requests']) {
    assert.equal((await portal(s.cookie, 'GET', path)).status, 401, path); assert.equal((await portal(`dh_session=${encodeURIComponent(token)}`, 'GET', path)).status, 401, path); assert.equal((await portal('', 'GET', path, undefined, { authorization: `Bearer ${token.split('.')[1]}` })).status, 401, path); }
  assert.equal((await portal(s.cookie, 'POST', `/api/patients/${p.id}/portal-account`)).status, 401);
  // a staff cookie is no portal session
  await staff(IT, 'GET', '/api/me'); assert.equal((await portal(jar[IT], 'GET', '/api/portal/session/me')).status, 401); assert.equal((await portal(`${PORTAL_COOKIE}=${jar[IT].split('=')[1]}`, 'GET', '/api/portal/session')).status, 401);
  // another patient of the same clinic: not on this login
  const sa = await account(stranger.id); assert.equal((await portal(s.cookie, 'POST', '/api/portal/session/person', { account_id: sa.id })).status, 404); assert.equal((await portal(s.cookie, 'GET', '/api/portal/session')).data.file_no, p.file_no);
  const plan = (await asA((q) => q('select id from treatment_plans where patient_id <> $1 limit 1', [p.id])))[0]; if (plan) assert.equal((await portal(s.cookie, 'POST', `/api/portal/session/plans/${plan.id}/accept`, { option: 0, name: 'Someone Else', signature: 'data:image/png;base64,' + 'A'.repeat(400) })).status, 404, "another patient's plan cannot be accepted");
  // another clinic: its own patient, its own login, the same mobile number. An existing patient of clinic B borrows the number for this test
  // (no patient is added there, because other tests count that clinic's patients), and gets the old number back at the end.
  const [pb] = await asB((q) => q('select p.id, p.file_no, p.person_id, pe.phone from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null order by p.file_no desc limit 1'));
  await pool.query('update persons set phone = $2 where id = $1', [pb.person_id, p.phone]);
  try {
    const cb = await staff(OTHER, 'POST', `/api/patients/${pb.id}/portal-account`); assert.equal(cb.status, 201, cb.txt); secrets.push(cb.data.code);
    assert.equal((await activate(codeA, p.local, cb.data.code, PW2)).status, 400, "clinic B's code does nothing at clinic A"); assert.equal((await activate(codeB, p.local, cb.data.code, PW2)).status, 201);
    const sb = await login(codeB, p.local, PW2); assert.equal(sb.status, 201); assert.equal((await login(codeB, p.local, PW)).status, 401, "clinic A's password is not clinic B's"); assert.equal((await login(codeA, p.local, PW2)).status, 401);
    const meB = await portal(sb.cookie, 'GET', '/api/portal/session/me'); assert.equal(meB.data.clinic, 'Delta Dental Clinic'); assert.equal(meB.data.persons.length, 1); assert.equal((await portal(sb.cookie, 'GET', '/api/portal/session')).data.file_no, pb.file_no);
    assert.equal((await portal(sb.cookie, 'POST', '/api/portal/session/person', { account_id: (await account(p.id)).id })).status, 404, 'clinic B cannot open a person of clinic A');
    assert.equal((await asB((q) => q('select count(*)::int as n from portal_accounts where patient_id = $1', [p.id])))[0].n, 0, "the database wall hides clinic A's accounts from clinic B");
    assert.equal((await portal(s.cookie, 'GET', '/api/portal/session')).data.file_no, p.file_no, "clinic A's session still shows clinic A's file");
  } finally { await pool.query('update persons set phone = $2 where id = $1', [pb.person_id, pb.phone]); }
  // staff of clinic B see nothing of clinic A's accounts
  assert.ok(!(await staff(OTHER, 'GET', '/api/portal-accounts')).data.rows.some((r: any) => r.patient_id === p.id)); assert.equal((await staff(OTHER, 'POST', `/api/portal-accounts/${(await account(p.id)).id}/disable`)).status, 404);
  assert.equal((await staff(OTHER, 'GET', `/api/patients/${p.id}/portal-account`)).data.account, null);
});

test('shared mobile number: one login, each person joins with their own code, then the patient chooses the person', async () => {
  const parent = await activePatient(), child = await newPatient(parent.phone), c = await issue(child.id); assert.equal(c.kind, 'activation'); assert.equal(c.shared_active, 1, 'the clinic is told the number is shared');
  const wrongPw = await activate(codeA, child.local, c.code, PW2); assert.equal(wrongPw.status, 400); assert.match(wrongPw.data.message, /already has a portal password/, 'adding a person needs the password of that number');
  assert.equal((await login(codeA, parent.local, PW2)).status, 401, 'the password was not replaced'); assert.equal((await activate(codeA, child.local, c.code, PW)).status, 201);
  const pa = await account(parent.id), ca = await account(child.id); assert.equal(ca.login_id, pa.login_id, 'both are on one login');
  const s = await login(codeA, parent.local, PW), me = await portal(s.cookie, 'GET', '/api/portal/session/me'); assert.equal(me.data.persons.length, 2); assert.equal(me.data.current, null);
  const none = await portal(s.cookie, 'GET', '/api/portal/session'); assert.equal(none.status, 400); assert.match(none.data.message, /Choose the person/);
  assert.equal((await portal(s.cookie, 'POST', '/api/portal/session/person', { account_id: ca.id })).status, 201); assert.equal((await portal(s.cookie, 'GET', '/api/portal/session')).data.file_no, child.file_no);
  assert.equal((await portal(s.cookie, 'POST', '/api/portal/session/person', { account_id: pa.id })).status, 201); assert.equal((await portal(s.cookie, 'GET', '/api/portal/session')).data.file_no, parent.file_no);
  // forgotten password: the clinic issues a new code for one person. It sets the password again and pauses the other person until they get a code too.
  const r = await issue(parent.id); assert.equal(r.kind, 'reset'); assert.equal((await activate(codeA, parent.local, r.code, PW3)).status, 201);
  assert.equal((await portal(s.cookie, 'GET', '/api/portal/session/me')).status, 401, 'sessions end when the password is set again'); assert.equal((await login(codeA, parent.local, PW)).status, 401);
  const s2 = await login(codeA, parent.local, PW3); assert.equal(s2.status, 201); assert.equal((await portal(s2.cookie, 'GET', '/api/portal/session/me')).data.persons.length, 1); assert.equal((await account(child.id)).status, 'pending', 'the other person needs a code of their own');
  const c2 = await issue(child.id); assert.equal(c2.kind, 'activation'); assert.equal((await activate(codeA, child.local, c2.code, PW3)).status, 201); assert.equal((await portal(s2.cookie, 'GET', '/api/portal/session/me')).data.persons.length, 2);
  // the clinic changes the mobile number in the file: the account leaves the shared login and starts again on the new number
  const fresh = `+2012${stamp}99`; assert.equal((await staff(IT, 'PATCH', `/api/patients/${child.id}`, { phone: fresh })).status, 200);
  const c3 = await issue(child.id); assert.equal(c3.kind, 'activation'); assert.equal((await account(child.id)).login_id, null); assert.equal((await portal(s2.cookie, 'GET', '/api/portal/session/me')).data.persons.length, 1);
  assert.equal((await activate(codeA, '0' + fresh.slice(3), c3.code, PW)).status, 201); assert.equal((await login(codeA, '0' + fresh.slice(3), PW)).status, 201);
});

test('the clinic: list with state and last login, disable and enable', async () => {
  const p = await activePatient(), s = await login(codeA, p.local, PW), acc = await account(p.id);
  const list = await staff(IT, 'GET', `/api/portal-accounts?q=${encodeURIComponent(p.local)}`); assert.equal(list.status, 200); assert.equal(list.data.clinic_code, codeA);
  const row = list.data.rows.find((r: any) => r.patient_id === p.id); assert.ok(row); assert.equal(row.status, 'active'); assert.ok(row.last_login_at); assert.equal(row.file_no, p.file_no); assert.ok(!list.txt.includes('password_hash') && !list.txt.includes('code_hash'));
  const sees = (await staff(VIEWER, 'GET', '/api/me')).data.permissions.includes('portal.view'); assert.equal((await staff(VIEWER, 'GET', '/api/portal-accounts')).status, sees ? 200 : 403, 'reading the list needs the portal permission'); assert.equal((await staff(VIEWER, 'POST', `/api/portal-accounts/${acc.id}/disable`)).status, 403);
  assert.equal((await staff(IT, 'POST', `/api/portal-accounts/${acc.id}/disable`)).status, 201);
  assert.equal((await portal(s.cookie, 'GET', '/api/portal/session/me')).status, 401, 'disabling ends the sessions'); const refused = await login(codeA, p.local, PW); assert.equal(refused.status, 401); assert.equal(refused.txt, (await login(codeA, '01000000004', PW)).txt, 'a disabled account answers like an unknown number');
  assert.equal((await staff(IT, 'POST', `/api/patients/${p.id}/portal-account`)).status, 400, 'no code for a disabled account');
  assert.equal((await staff(IT, 'POST', `/api/portal-accounts/${acc.id}/enable`)).data.status, 'active'); assert.equal((await login(codeA, p.local, PW)).status, 201, 'after enabling, the old password works');
  assert.equal((await staff(IT, 'POST', `/api/portal-accounts/${acc.id}/enable`)).status, 400);
});

test('audit: every step is written, and no code, password or token is ever in the log', async () => {
  const p = await activePatient(); await login(codeA, p.local, 'a-wrong-password'); const s = await login(codeA, p.local, PW); await portal(s.cookie, 'POST', '/api/portal/session/password', { current: PW, next: PW2 }).then((r) => portal(r.setCookie.split(';')[0], 'POST', '/api/portal/session/logout'));
  const acc = await account(p.id); await staff(IT, 'POST', `/api/portal-accounts/${acc.id}/disable`); await staff(IT, 'POST', `/api/portal-accounts/${acc.id}/enable`);
  const lines = await asA((q) => q(`select action, entity, summary, user_id from audit_log where entity_id in ($1, $2) order by id`, [acc.id, acc.login_id])), has = (action: string, entity: string, re: RegExp) => assert.ok(lines.some((l: any) => l.action === action && l.entity === entity && re.test(l.summary ?? '')), `${action} ${entity} ${re}`);
  has('create', 'portal_code', /activation code issued, valid 48 hours/); has('activate', 'portal_account', /activated/); has('login_failed', 'portal_login', /wrong password \(1 of 5\)/); has('login', 'portal_login', /portal login/);
  has('update', 'portal_login', /password changed by the patient/); has('logout', 'portal_login', /logout/); has('update', 'portal_account', /disabled by the clinic/); has('update', 'portal_account', /enabled again/);
  assert.ok(lines.find((l: any) => l.entity === 'portal_code').user_id, 'the staff member who issued the code is named'); assert.equal(lines.find((l: any) => l.action === 'login').user_id, null, 'a patient is not a staff user');
  const all = JSON.stringify(await asA((q) => q(`select summary from audit_log where entity like 'portal%' and at > now() - interval '1 hour'`)));
  for (const secret of [...secrets, decodeURIComponent(s.cookie.split('=')[1]).split('.')[1]]) assert.ok(!all.includes(secret), 'a secret was written to the audit log');
  assert.equal((await deliverPortalCode(async () => [], {} as any, { accountId: 'a', patientId: 'p', phone: '1001234567', code: 'ABCDEFGH', kind: 'activation', expiresAt: new Date(), clinicCode: codeA })).channel, 'slip', 'today the code is only handed over on the printed slip');
});

test('the old private link still works beside the login', async () => {
  const p = await newPatient(), l = await staff(IT, 'POST', `/api/patients/${p.id}/portal-link`); assert.equal(l.status, 201);
  const page = await portal('', 'GET', `/api/pub/portal/${l.data.token}`); assert.equal(page.status, 200); assert.equal(page.data.file_no, p.file_no); assert.ok(page.data.expires_at); for (const k of ['appointments', 'plans', 'invoices', 'reports']) assert.ok(Array.isArray(page.data[k]), k);
  assert.equal((await portal('', 'POST', `/api/pub/portal/${l.data.token}/requests`, { kind: 'message', body: { note: 'hello' } })).status, 201); assert.equal((await portal('', 'GET', '/api/pub/portal/not-a-real-token')).status, 404);
  assert.equal((await portal('', 'POST', `/api/pub/portal/${l.data.token}/photo`, Buffer.from('x'), { 'content-type': 'text/plain' })).status, 400);
});
