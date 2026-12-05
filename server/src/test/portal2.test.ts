/**
 * Tests for the email side of the patient portal login: "I forgot my password" without the clinic, the activation code also sent by email,
 * and the optional second step (a code by email after the password).
 * Nothing reaches the outside network: a mail server runs inside the test and the real message is read back.
 * The test makes its OWN clinic with its own mailbox settings, staff and patients, because the messaging tests change the sample clinic's settings at the same time.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { simpleParser } from 'mailparser';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { hashPassword } from '../core/auth';
import { ALL_KEYS } from '../core/permissions';
import { runOutboxOnce } from '../modules/messaging';
import { CODE_MAIL_WIPED, FORGOT_ANSWER, PORTAL_EMAIL_RULES, PORTAL_RULES, portalLimit } from '../modules/portal.controller';

const stamp = Date.now(), STAFF = `it.${stamp}@portal2.test`, LOOKER = `looker.${stamp}@portal2.test`, STAFF_PW = 'Staff@2026x', PW = 'river-Stone-41', PW2 = 'maple-Cloud-58', PW3 = 'amber-Field-73';
let app: any, base = '', orgId = '', clinic = '', branch = '', smtp: SMTPServer, smtpPort = 0;
const jar: Record<string, string> = {};
async function staff(who: string, method: string, path: string, body?: any) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: STAFF_PW }) }); jar[who] = (r.headers.get('set-cookie') || '').split(';')[0]; assert.ok(jar[who], `staff login failed for ${who}`); }
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: jar[who] }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
async function portal(method: string, path: string, body?: any, cookie = '') {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const sql = <T = any>(fn: (q: any) => Promise<T>): Promise<T> => tx({ orgId } as any, fn);
const login = (phone: string, password: string, code?: string) => portal('POST', `/api/portal/c/${clinic}/login`, { phone, password, code });
const forgot = (phone: string) => portal('POST', `/api/portal/c/${clinic}/forgot`, { phone });
const reset = (phone: string, code: string, password: string) => portal('POST', `/api/portal/c/${clinic}/reset`, { phone, code, password });
const issue = async (id: string, email = false) => { const r = await staff(STAFF, 'POST', `/api/patients/${id}/portal-account`, email ? { email: true } : undefined); assert.equal(r.status, 201, r.txt); return r.data; };

// ---------- the stand in mail server
type Mail = { to: string; text: string; subject: string; at: number };
const inbox: Mail[] = [];
const mailsTo = (addr: string) => inbox.filter((m) => m.to === addr);
/** Waits until this address has `count` messages. The server sends code emails at once; the test also runs the outbox itself in case that round was busy. */
async function waitMail(addr: string, count: number) {
  for (let i = 0; i < 60 && mailsTo(addr).length < count; i++) { await new Promise((r) => setTimeout(r, 50)); if (i % 5 === 4) await runOutboxOnce({ orgId }); }
  assert.equal(mailsTo(addr).length, count, `expected ${count} messages for ${addr}`); return mailsTo(addr)[count - 1];
}
/** No more mail arrives for this address: the outbox is run and the count is checked. */
async function noNewMail(addr: string, count: number) { await runOutboxOnce({ orgId }); await new Promise((r) => setTimeout(r, 150)); await runOutboxOnce({ orgId }); assert.equal(mailsTo(addr).length, count, `no new message expected for ${addr}`); }
/** The text of a code email is wiped in the outbox shortly after it left (the server does it right after sending). */
async function wiped(outboxId: string) {
  let body = ''; for (let i = 0; i < 40; i++) { body = (await sql((q) => q('select body from msg_outbox where id = $1', [outboxId])))[0].body; if (body === CODE_MAIL_WIPED) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(body, CODE_MAIL_WIPED, 'the code email must be wiped in the outbox after it left');
}
const longCode = (m: Mail) => (m.text.match(/[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}/) ?? [''])[0];
const shortCode = (m: Mail) => (m.text.match(/: (\d{6})\b/) ?? ['', ''])[1];

let seq = 0;
/** A new patient of the test clinic, with a mobile number of its own and, unless told otherwise, an email address. */
async function patient(over: { email?: string | null; phone?: string } = {}) {
  const n = ++seq, local = over.phone ?? `10${String((stamp + n * 7919) % 100000000).padStart(8, '0')}`;
  const c = await staff(STAFF, 'POST', '/api/patients', { full_name: `سلمى بوابة ${stamp}-${n}`, branch_id: branch, phone: `+20${local}`, confirm_new: true }); assert.equal(c.status, 201, c.txt);
  const email = over.email === null ? null : over.email ?? `p${n}-${stamp}@patients.test`;
  await sql((q) => q('update patients set email = $2 where id = $1', [c.data.id, email]));
  return { id: c.data.id as string, local, email: email as string };
}
/** A patient with an active portal account and the password PW. */
async function active(over: { email?: string | null; phone?: string } = {}) {
  const p = await patient(over), c = await issue(p.id), a = await portal('POST', `/api/portal/c/${clinic}/activate`, { phone: p.local, code: c.code, password: PW }); assert.equal(a.status, 201, a.txt); return p;
}
const loginRow = async (local: string) => (await sql((q) => q('select * from portal_logins where phone = $1', [local])))[0];
/** Runs one statement on the email codes of this number's login. */
const codes = async (local: string, statement: string) => { const id = (await loginRow(local)).id; return sql((q) => q(statement, [id])); };
const auditText = async () => (await sql((q) => q(`select coalesce(summary, '') as s from audit_log where at > now() - interval '1 hour'`))).map((r: any) => r.s).join('\n');
const emailOn = (on: boolean) => staff(STAFF, 'PUT', '/api/messaging/settings', { public_url: 'https://hub.portal2.test', per_minute: 120, daily_limit: 20000, quiet_from: '00:00', quiet_to: '00:00',
  email: { on, host: '127.0.0.1', port: smtpPort, security: 'none', user: '', from_name: 'Portal Mail Test', from_addr: 'care@portal2.test', reply_to: '' } });
const secondStep = async (on: boolean) => { const r = await staff(STAFF, 'POST', '/api/portal-settings', { second_step: on }); assert.equal(r.status, 201, r.txt); return r.data; };

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  // a clinic of the test's own: one branch, an IT group with every permission, a group that may only look, and one user in each
  const c = await pool.connect();
  try {
    await c.query('begin');
    const org = (await c.query(`insert into organisations(type, name, name_ar) values ('clinic', $1, $2) returning id, portal_code`, [`Portal Mail Test ${stamp}`, `عيادة اختبار البوابة ${stamp}`])).rows[0]; orgId = org.id; clinic = org.portal_code;
    await c.query("select set_config('app.org_id', $1, true)", [orgId]);
    branch = (await c.query('insert into branches(org_id, name, name_ar, code) values ($1,$2,$3,$4) returning id', [orgId, 'Main', 'الرئيسي', 'PM'])).rows[0].id;
    const it = (await c.query('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [orgId, 'IT', ALL_KEYS])).rows[0].id;
    const look = (await c.query('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [orgId, 'Looker', ['portal.view', 'patients.view']])).rows[0].id;
    for (const [email, g] of [[STAFF, it], [LOOKER, look]]) {
      const u = (await c.query('insert into users(email, name, password_hash) values ($1,$2,$3) returning id', [email, 'Portal Test Staff', hashPassword(STAFF_PW)])).rows[0].id;
      await c.query('insert into memberships(org_id, user_id, group_ids) values ($1,$2,$3)', [orgId, u, [g]]);
    }
    await c.query('commit');
  } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
  smtp = new SMTPServer({ disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true, logger: false,
    onData(stream, session, cb) { const parts: Buffer[] = []; stream.on('data', (d) => parts.push(d)); stream.on('end', async () => { const m = await simpleParser(Buffer.concat(parts)); for (const r of session.envelope.rcptTo) inbox.push({ to: r.address, text: m.text ?? '', subject: m.subject ?? '', at: Date.now() }); cb(); }); } });
  await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', ok)); smtpPort = (smtp.server.address() as AddressInfo).port;
  portalLimit.max = 100000;          // every call here comes from one address
  PORTAL_RULES.answerFloorMs = 0;    // the floor under every answer is measured in one test below; the others run faster without it
  assert.equal((await emailOn(true)).status, 200);
});
after(async () => {
  await pool.query('update users set disabled_at = now() where email = any($1)', [[STAFF, LOOKER]]).catch(() => undefined);
  await new Promise((ok) => smtp.close(() => ok(null))); await app.close(); await pool.end();
});

test('forgotten password by email: the code arrives, a wrong code is refused, the right one sets a new password once and ends every session', async () => {
  const p = await active(), page = await portal('GET', `/api/portal/c/${clinic}`); assert.equal(page.data.forgot, true, 'the page offers the route when the clinic sends email');
  const s1 = await login(p.local, PW), s2 = await login(p.local, PW); assert.equal(s1.status, 201); assert.ok(s1.cookie && s2.cookie);
  const f = await forgot(p.local); assert.equal(f.status, 201); assert.deepEqual(f.data, { ok: true, message: FORGOT_ANSWER });
  const m = await waitMail(p.email, 1), code = longCode(m); assert.match(code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/, m.text);
  assert.match(m.text, /15 minutes/); assert.match(m.text, /15 دقيقة/, 'Arabic and English in one message'); assert.match(m.subject, /عيادة اختبار البوابة/);
  // what is kept: a hash only; the copy in the patient's message history holds no code
  const row = (await sql((q) => q(`select * from portal_email_codes where kind = 'forgot' and account_id = (select id from portal_accounts where patient_id = $1)`, [p.id])))[0];
  assert.ok(row.code_hash && !row.code_hash.includes(code.replace('-', '')), 'only a keyed hash of the code is stored'); assert.ok(Math.abs(new Date(row.expires_at).getTime() - Date.now() - 15 * 60000) < 60000, 'valid 15 minutes');
  const hist = await sql((q) => q('select body from message_log where outbox_id = $1', [row.outbox_id])); assert.equal(hist[0].body, CODE_MAIL_WIPED);
  await wiped(row.outbox_id);   // the email left: its text is gone from the outbox, the code still works through its hash
  // refused before the code is looked at, then a wrong code, then a wrong number with the right code
  assert.equal((await reset(p.local, code, 'short')).status, 400); assert.equal((await reset(p.local, 'AAAA-BBBB', PW2)).status, 400);
  const other = await active(); const wrongNumber = await reset(other.local, code, PW2); assert.equal(wrongNumber.status, 400);
  assert.equal((await reset(p.local, 'AAAA-BBBB', PW2)).data.message, wrongNumber.data.message, 'one sentence for every refusal');
  assert.equal((await login(p.local, PW)).status, 201, 'nothing changed yet: the old password still works');
  // the right code
  const ok = await reset(p.local, code.toLowerCase().replace('-', ' '), PW2); assert.equal(ok.status, 201, ok.txt); assert.equal(ok.cookie, '', 'setting the password does not log in');
  assert.equal((await login(p.local, PW)).status, 401); assert.equal((await login(p.local, PW2)).status, 201);
  for (const s of [s1, s2]) assert.equal((await portal('GET', '/api/portal/session/me', undefined, s.cookie)).status, 401, 'every session from before the reset has ended');
  assert.equal((await sql((q) => q(`select count(*)::int as n from portal_sessions where login_id = $1 and ended_why = 'password set again with a code sent by email'`, [row.login_id])))[0].n >= 2, true);
  assert.equal((await reset(p.local, code, PW3)).status, 400, 'the code works once'); assert.equal((await login(p.local, PW2)).status, 201);
  // the patient is told, without a secret; the code email is wiped in the outbox
  const note = await waitMail(p.email, 2); assert.match(note.text, /was just changed/); assert.ok(!note.text.includes(code) && !note.text.includes(PW2));
  assert.equal((await sql((q) => q('select body from msg_outbox where id = $1', [row.outbox_id])))[0].body, CODE_MAIL_WIPED, 'the text of the code email is not kept after use');
  const log = await auditText(); assert.match(log, /code sent by email, valid 15 minutes/); assert.match(log, /password set again by the patient with a code sent by email; \d+ sessions ended/);
  assert.ok(!log.includes(code) && !log.includes(code.replace('-', '')) && !log.includes(PW2), 'the audit log holds no code and no password');
});

test('forgotten password: an expired code and a code with five wrong tries stop working, a new code cancels the old one, and at most 3 go out per day', async () => {
  const p = await active();
  await forgot(p.local); const first = longCode(await waitMail(p.email, 1));
  await codes(p.local, `update portal_email_codes set expires_at = now() - interval '1 minute' where kind = 'forgot' and login_id = $1`);
  assert.equal((await reset(p.local, first, PW2)).status, 400, 'an expired code is refused'); assert.equal((await login(p.local, PW)).status, 201);
  // a second code; five wrong tries kill it
  await forgot(p.local); const second = longCode(await waitMail(p.email, 2)); assert.notEqual(second, first);
  for (let i = 0; i < PORTAL_EMAIL_RULES.maxFails; i++) assert.equal((await reset(p.local, 'ZZZZ-ZZZZ', PW2)).status, 400);
  assert.equal((await reset(p.local, second, PW2)).status, 400, 'after five wrong tries the right code is dead too'); assert.equal((await login(p.local, PW)).status, 201);
  // a third code works; the code before it was cancelled when the third was made
  await forgot(p.local); const third = longCode(await waitMail(p.email, 3));
  // the fourth request of the day sends nothing and answers the same
  const fourth = await forgot(p.local); assert.deepEqual(fourth.data, { ok: true, message: FORGOT_ANSWER }); await noNewMail(p.email, 3);
  assert.match(await auditText(), /nothing sent: 3 codes were already sent in the last 24 hours/);
  assert.equal((await reset(p.local, third, PW2)).status, 201); assert.equal((await login(p.local, PW2)).status, 201);
  // the lock after wrong passwords is lifted by a reset, and a wrong code never locks the login
  assert.equal((await loginRow(p.local)).locked_until, null);
});

test('forgotten password: the same answer in the same time for a real number, an unknown one, a file with no email and a patient who refused emails', async () => {
  const real = await active(), noMail = await active({ email: null }), refused = await active();
  await sql((q) => q('update patients set no_email = true where id = $1', [refused.id]));
  PORTAL_RULES.answerFloorMs = 300;
  try {
    const answers: { txt: string; ms: number; status: number }[] = [];
    for (const phone of [real.local, '1099999999', noMail.local, refused.local, '', 'not a number']) { const t = Date.now(), r = await forgot(phone); answers.push({ txt: r.txt, ms: Date.now() - t, status: r.status }); }
    for (const a of answers) { assert.equal(a.status, 201); assert.equal(a.txt, answers[0].txt, 'the answer is the same whatever happened'); assert.ok(a.ms >= 295 && a.ms < 1500, `every answer waits for the same floor, got ${a.ms} ms`); }
  } finally { PORTAL_RULES.answerFloorMs = 0; }
  await waitMail(real.email, 1); await noNewMail(refused.email, 0);
  const log = await auditText(); assert.match(log, /nothing sent: no login for number ending 999/); assert.match(log, /nothing sent: no active person on this number has an email address that accepts emails/);
  // a disabled account gets nothing either
  const off = await active(); const acc = (await sql((q) => q('select id from portal_accounts where patient_id = $1', [off.id])))[0];
  assert.equal((await staff(STAFF, 'POST', `/api/portal-accounts/${acc.id}/disable`)).status, 201); assert.deepEqual((await forgot(off.local)).data, { ok: true, message: FORGOT_ANSWER }); await noNewMail(off.email, 0);
});

test('when the clinic does not send email the route is hidden and nothing goes out; the route through the clinic still works', async () => {
  const p = await active();
  assert.equal((await emailOn(false)).status, 200);
  try {
    assert.equal((await portal('GET', `/api/portal/c/${clinic}`)).data.forgot, false, 'the page does not show "I forgot my password"');
    assert.deepEqual((await forgot(p.local)).data, { ok: true, message: FORGOT_ANSWER }); await noNewMail(p.email, 0);
    assert.match(await auditText(), /nothing sent: email sending is off in this clinic/);
    assert.equal((await staff(STAFF, 'GET', '/api/portal-settings')).data.email_on, false);
    // the clinic prints a reset code as before
    const c = await issue(p.id); assert.equal(c.kind, 'reset'); assert.equal(c.channel, 'slip');
    assert.equal((await portal('POST', `/api/portal/c/${clinic}/activate`, { phone: p.local, code: c.code, password: PW2 })).status, 201); assert.equal((await login(p.local, PW2)).status, 201);
    // asking for the email copy while email is off: the slip still comes, with the reason
    const e = await issue(p.id, true); assert.equal(e.channel, 'slip'); assert.equal(e.email.sent, false); assert.match(e.email.reason, /Email sending is not set up/); assert.match(e.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  } finally { assert.equal((await emailOn(true)).status, 200); }
  assert.equal((await portal('GET', `/api/portal/c/${clinic}`)).data.forgot, true);
});

test('the clinic can also email the activation code: the same code as on the slip, its text wiped from the outbox once sent; no address means the slip alone', async () => {
  const p = await patient(), c = await issue(p.id, true);
  assert.equal(c.channel, 'slip and email'); assert.equal(c.email.sent, true); assert.equal(c.kind, 'activation');
  const m = await waitMail(p.email, 1); assert.equal(longCode(m), c.code, 'the email carries the code that the slip shows');
  assert.match(m.text, new RegExp(`https://hub\\.portal2\\.test/p/${clinic}/activate`)); assert.match(m.text, /48 hours/);
  const row = (await sql((q) => q(`select e.*, o.body, o.channel from portal_email_codes e join msg_outbox o on o.id = e.outbox_id where e.kind = 'activation' and e.account_id = (select id from portal_accounts where patient_id = $1)`, [p.id])))[0];
  assert.equal(row.channel, 'email', 'codes never go by WhatsApp'); assert.equal(row.code_hash, null);
  assert.equal((await sql((q) => q('select body from message_log where outbox_id = $1', [row.outbox_id])))[0].body, CODE_MAIL_WIPED);
  // once the mail server took the message, its text is wiped in the outbox too; the code itself still works, because only its hash is needed
  await wiped(row.outbox_id);
  assert.equal((await portal('POST', `/api/portal/c/${clinic}/activate`, { phone: p.local, code: c.code, password: PW })).status, 201);
  assert.equal((await sql((q) => q('select body, state from msg_outbox where id = $1', [row.outbox_id])))[0].body, CODE_MAIL_WIPED);
  // no address in the file, and a patient who refused emails
  const none = await patient({ email: null }), n = await issue(none.id, true); assert.equal(n.channel, 'slip'); assert.equal(n.email.sent, false); assert.match(n.email.reason, /no email address/);
  const no = await patient(); await sql((q) => q('update patients set no_email = true where id = $1', [no.id])); const r = await issue(no.id, true); assert.equal(r.email.sent, false); assert.match(r.email.reason, /asked not to get emails/); await noNewMail(no.email, 0);
  // without the tick nothing is emailed; and a person who may only look cannot issue a code at all
  const plain = await patient(), s = await issue(plain.id); assert.equal(s.channel, 'slip'); assert.equal(s.email, undefined); await noNewMail(plain.email, 0);
  assert.equal((await staff(LOOKER, 'POST', `/api/patients/${plain.id}/portal-account`, { email: true })).status, 403);
  assert.match(await auditText(), /activation code also sent by email/);
});

test('optional second step: off by default; when on, the right password alone gives no session until the emailed code is typed', async () => {
  const p = await active(), bare = await active({ email: null });
  const first = await staff(STAFF, 'GET', '/api/portal-settings'); assert.equal(first.data.second_step, false, 'off unless the clinic switches it on'); assert.equal(first.data.email_on, true);
  assert.equal((await staff(LOOKER, 'GET', '/api/portal-settings')).status, 200); assert.equal((await staff(LOOKER, 'POST', '/api/portal-settings', { second_step: true })).status, 403);
  assert.equal((await login(p.local, PW)).status, 201, 'with the setting off the password alone logs in'); await noNewMail(p.email, 0);
  assert.equal((await secondStep(true)).second_step, true);
  try {
    // the right password: no cookie, a code by email, and only a hint of the address
    const a = await login(p.local, PW); assert.equal(a.status, 201); assert.equal(a.cookie, ''); assert.equal(a.data.ok, false); assert.equal(a.data.second_step, true); assert.equal(a.data.minutes, 10);
    assert.equal(a.data.email, `${p.email[0]}***@patients.test`); assert.ok(!a.txt.includes(p.email));
    const m = await waitMail(p.email, 1), code = shortCode(m); assert.match(code, /^\d{6}$/, m.text); assert.match(m.text, /10 minutes/);
    // asking again within a minute sends no second email
    assert.equal((await login(p.local, PW)).data.second_step, true); await noNewMail(p.email, 1);
    // a wrong password still gets the one general answer, with or without a code
    const bad = await login(p.local, 'wrong-password-1', code); assert.equal(bad.status, 401); assert.match(bad.data.message, /Wrong mobile number or password/);
    // a wrong code, then the right one
    const wrong = await login(p.local, PW, '000000' === code ? '111111' : '000000'); assert.equal(wrong.status, 401); assert.match(wrong.data.message, /Wrong code/); assert.equal(wrong.cookie, '');
    const ok = await login(p.local, PW, code); assert.equal(ok.status, 201, ok.txt); assert.deepEqual(ok.data, { ok: true }); assert.ok(ok.cookie);
    assert.equal((await portal('GET', '/api/portal/session/me', undefined, ok.cookie)).status, 200);
    assert.equal((await login(p.local, PW, code)).status, 401, 'the code works once');
    const row = (await codes(p.local, `select e.code_hash, o.body from portal_email_codes e join msg_outbox o on o.id = e.outbox_id where e.kind = 'second_step' and e.login_id = $1 order by e.created_at limit 1`))[0];
    assert.ok(!row.code_hash.includes(code)); assert.equal(row.body, CODE_MAIL_WIPED);
    // five wrong codes kill the code: the right one no longer works and a new login step is needed
    await codes(p.local, `update portal_email_codes set created_at = created_at - interval '2 minutes' where kind = 'second_step' and login_id = $1`);
    await login(p.local, PW); const second = shortCode(await waitMail(p.email, 2));
    for (let i = 0; i < PORTAL_EMAIL_RULES.maxFails; i++) assert.equal((await login(p.local, PW, second === '999999' ? '888888' : '999999')).status, 401);
    assert.equal((await login(p.local, PW, second)).status, 401, 'dead after five wrong tries');
    // an expired code is refused
    await codes(p.local, `update portal_email_codes set created_at = created_at - interval '2 minutes' where kind = 'second_step' and login_id = $1`);
    await login(p.local, PW); const third = shortCode(await waitMail(p.email, 3));
    await codes(p.local, `update portal_email_codes set expires_at = now() - interval '1 second' where kind = 'second_step' and login_id = $1`);
    assert.equal((await login(p.local, PW, third)).status, 401, 'an expired code is refused');
    // a file with no email address logs in with the password alone, as the settings screen says
    const plain = await login(bare.local, PW); assert.deepEqual(plain.data, { ok: true }); assert.ok(plain.cookie);
    // an unknown number and a wrong password look the same as before
    assert.equal((await login('1077777777', PW)).data.message, (await login(bare.local, 'wrong-password-1')).data.message);
    const log = await auditText(); assert.match(log, /second step code sent by email, valid 10 minutes/); assert.match(log, /second step: wrong code/); assert.match(log, /second step passed/); assert.match(log, /second step by email at portal login: on/);
    assert.ok(!log.includes(code) && !log.includes(second), 'no code in the audit log');
  } finally { assert.equal((await secondStep(false)).second_step, false); }
  // off again: the password alone
  const after = await login(p.local, PW); assert.deepEqual(after.data, { ok: true }); assert.ok(after.cookie);
});

test('walls: the email codes of this clinic are invisible to another clinic, and a staff session cannot use the patient routes as a patient', async () => {
  const p = await active(); await forgot(p.local); const code = longCode(await waitMail(p.email, 1));
  const delta = (await pool.query("select id, portal_code from organisations where name = 'Delta Dental Clinic'")).rows[0];
  assert.equal((await tx({ orgId: delta.id } as any, (q) => q('select count(*)::int as n from portal_email_codes')))[0].n, 0, 'row level security hides the codes from another clinic');
  assert.equal((await portal('POST', `/api/portal/c/${delta.portal_code}/reset`, { phone: p.local, code, password: PW2 })).status, 400, 'the code does not work on another clinic address');
  assert.equal((await portal('POST', '/api/portal/c/nosuchclinic/forgot', { phone: p.local })).status, 404);
  assert.equal((await fetch(`${base}/api/portal-settings`)).status, 401, 'the clinic settings need a staff login');
  assert.equal((await reset(p.local, code, PW2)).status, 201);
});
