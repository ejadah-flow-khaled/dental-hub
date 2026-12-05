/**
 * Tests for sending email and WhatsApp from inside the system. Nothing here reaches the outside network:
 * a mail server runs inside the test (so the real message is read back with its headers), and a small HTTP server stands in for Meta's Cloud API.
 * The test owns its patients. Smile Point is the clinic, Delta Dental is "another clinic".
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as http from 'node:http';
import * as crypto from 'node:crypto';
import { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { simpleParser, ParsedMail } from 'mailparser';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
process.env.DH_MSG_BACKOFF_SEC = '60,300';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { inQuietHours, intlPhone, loadSettings, readUnsubscribeToken, runOutboxOnce, secretOf, unsubscribeToken } from '../modules/messaging';

const IT = 'it@smilepoint.test', MANAGER = 'manager@smilepoint.test', RECEPTION = 'reception@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test';
const stamp = Date.now(), PASS = 'S3cret-كلمة-' + stamp, TOKEN = 'EAAG-token-' + stamp, APP_SECRET = 'app-secret-' + stamp, VERIFY = 'verify-' + stamp, PHONE_ID = '1065' + String(stamp).slice(-9);
let app: any, base = '', orgId = '', otherOrg = '', branch = '', hook = '';
const jar: Record<string, string> = {};
async function api(who: string | null, method: string, path: string, body?: any, raw?: { data: Buffer | string; headers?: Record<string, string> }) {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(raw?.headers ?? {}) };
  if (who) { if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; } headers.cookie = jar[who]; }
  const r = await fetch(base + path, { method, headers, body: raw ? (raw.data as any) : body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt };
}
const sql = <T = any>(fn: (q: any) => Promise<T>, org = orgId): Promise<T> => tx({ orgId: org } as any, fn);
const outbox = async (id: string) => (await sql((q) => q('select * from msg_outbox where id = $1', [id])))[0];
/** Runs the worker for this clinic until nothing more is claimed. */
async function drain() { const sum = { claimed: 0, sent: 0, retry: 0, failed: 0 }; for (let i = 0; i < 30; i++) { const r = await runOutboxOnce({ orgId }); for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += r[k]; if (!r.claimed) break; } return sum; }
let seq = 0;
async function patient(over: { email?: string | null; phone?: string | null; name?: string } = {}) {
  const n = ++seq, phone = over.phone === null ? undefined : over.phone ?? `+2010${String(stamp + n * 7919).slice(-8)}`;
  const c = await api(IT, 'POST', '/api/patients', { full_name: over.name ?? `منى اختبار الرسائل ${stamp}-${n}`, branch_id: branch, phone, confirm_new: true }); assert.equal(c.status, 201, c.txt);
  const email = over.email === null ? null : over.email ?? `p${n}-${stamp}@patients.test`;
  await sql((q) => q('update patients set email = $2 where id = $1', [c.data.id, email]));
  return { id: c.data.id as string, email, phone };
}
const send = (who: string, body: any) => api(who, 'POST', '/api/messages/send', body);
const putSettings = async (b: any) => { const r = await api(IT, 'PUT', '/api/messaging/settings', b); assert.equal(r.status, 200, r.txt); return r.data; };

// ---------- the stand in mail servers: one open, one that asks for the user name and password
type Mail = { to: string; raw: string; mail: ParsedMail };
const inbox: Mail[] = [], attempts: Record<string, number> = {};
let smtp: SMTPServer, smtpPort = 0, smtpAuth: SMTPServer, smtpAuthPort = 0;
function mailServer(auth: boolean) {
  return new SMTPServer({
    disabledCommands: auth ? ['STARTTLS'] : ['STARTTLS', 'AUTH'], authOptional: !auth, allowInsecureAuth: true, logger: false,
    onAuth(a, _s, cb) { return a.username === 'clinic-mailbox' && a.password === PASS ? cb(null, { user: 'clinic' }) : cb(Object.assign(new Error('Invalid login'), { responseCode: 535 })); },
    onRcptTo(addr, _s, cb) {
      const to = addr.address; attempts[to] = (attempts[to] ?? 0) + 1;
      if (to.startsWith('reject')) return cb(Object.assign(new Error('No such user here'), { responseCode: 550 }));
      if (to.startsWith('always-later')) return cb(Object.assign(new Error('Mailbox busy, try later'), { responseCode: 451 }));
      if (to.startsWith('later') && attempts[to] <= 2) return cb(Object.assign(new Error('Greylisted, try later'), { responseCode: 451 }));
      cb();
    },
    onData(stream, session, cb) { const parts: Buffer[] = []; stream.on('data', (d) => parts.push(d)); stream.on('end', async () => { const raw = Buffer.concat(parts); const mail = await simpleParser(raw); for (const r of session.envelope.rcptTo) inbox.push({ to: r.address, raw: raw.toString('utf8'), mail }); cb(); }); },
  });
}
const mailsTo = (addr: string) => inbox.filter((m) => m.to === addr);

// ---------- the stand in for Meta's Cloud API
const waCalls: { path: string; auth: string; body: any }[] = [];
let wa: http.Server, waN = 0;
function waServer() {
  return http.createServer((req, res) => { const parts: Buffer[] = []; req.on('data', (d) => parts.push(d)); req.on('end', () => {
    const body = JSON.parse(Buffer.concat(parts).toString() || '{}'); waCalls.push({ path: req.url ?? '', auth: String(req.headers.authorization ?? ''), body });
    const to = String(body.to ?? ''), json = (code: number, o: any) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (to.endsWith('0000001')) return json(400, { error: { message: '(#131030) Recipient phone number not in allowed list', type: 'OAuthException', code: 131030, error_data: { messaging_product: 'whatsapp', details: 'Recipient phone number not in allowed list' } } });
    if (to.endsWith('0000002') && waCalls.filter((c) => c.body.to === to).length === 1) return json(500, { error: { message: 'Service temporarily unavailable', code: 131016 } });
    json(200, { messaging_product: 'whatsapp', contacts: [{ input: to, wa_id: to.replace('+', '') }], messages: [{ id: `wamid.TEST${stamp}${++waN}` }] });
  }); });
}
const signed = (payload: any, secret = APP_SECRET) => { const data = JSON.stringify(payload); return { data, headers: { 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', secret).update(data).digest('hex')}` } }; };
const event = (value: any) => ({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, ...value } }] }] });

const EMAIL_ON = () => ({ public_url: 'https://hub.smilepoint.test', per_minute: 120, daily_limit: 20000, quiet_from: '00:00', quiet_to: '00:00',
  email: { on: true, host: '127.0.0.1', port: smtpPort, security: 'none', user: '', from_name: 'Smile Point Clinics', from_addr: 'care@smilepoint.test', reply_to: 'reception@smilepoint.test' } });

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id; otherOrg = (await pool.query("select id from organisations where name = 'Delta Dental Clinic'")).rows[0].id;
  branch = (await sql((q) => q(`select m.branch_ids from memberships m join users u on u.id = m.user_id where u.email = $1 and m.deleted_at is null`, [RECEPTION])))[0].branch_ids[0];   // the reception works in one branch
  smtp = mailServer(false); await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', ok)); smtpPort = (smtp.server.address() as AddressInfo).port;
  smtpAuth = mailServer(true); await new Promise<void>((ok) => smtpAuth.listen(0, '127.0.0.1', ok)); smtpAuthPort = (smtpAuth.server.address() as AddressInfo).port;
  wa = waServer(); await new Promise<void>((ok) => wa.listen(0, '127.0.0.1', ok)); process.env.DH_WA_BASE = `http://127.0.0.1:${(wa.address() as AddressInfo).port}`;
  // a clean start for this clinic, whatever an earlier run left: nothing waiting, and no settings
  await sql((q) => q(`update msg_outbox set state = 'cancelled', reason = 'left by an earlier test run' where state in ('queued','sending')`));
  await sql((q) => q('delete from msg_settings'));
});
after(async () => { await sql((q) => q('delete from msg_settings')); await new Promise((ok) => smtp.close(() => ok(null))); await new Promise((ok) => smtpAuth.close(() => ok(null))); await new Promise((ok) => wa.close(() => ok(null))); await app.close(); await pool.end(); });

test('settings: IT only, both channels off at the start, secrets stored encrypted and never returned, the audit line has no secret', async () => {
  for (const who of [VIEWER, RECEPTION, MANAGER]) { assert.equal((await api(who, 'GET', '/api/messaging/settings')).status, 403, `${who} must not read the settings`); assert.equal((await api(who, 'PUT', '/api/messaging/settings', {})).status, 403); assert.equal((await api(who, 'POST', '/api/messaging/test', { channel: 'email' })).status, 403); }
  const first = await api(IT, 'GET', '/api/messaging/settings'); assert.equal(first.status, 200);
  assert.equal(first.data.email.on, false); assert.equal(first.data.whatsapp.on, false, 'WhatsApp is off until the owner switches it on'); assert.equal(first.data.quiet_from, '21:00'); assert.equal(first.data.quiet_to, '09:00');
  const ch0 = (await api(RECEPTION, 'GET', '/api/messaging/channels')).data; assert.equal(ch0.email, false); assert.equal(ch0.whatsapp, false);
  const p = await patient(), off = await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'x', purpose: 'free_text' }); assert.equal(off.status, 400); assert.match(off.data.message, /not set up/);
  const saved = await api(IT, 'PUT', '/api/messaging/settings', { ...EMAIL_ON(), email: { ...EMAIL_ON().email, user: 'clinic-mailbox', port: smtpAuthPort }, secrets: { smtp_pass: PASS, wa_token: TOKEN } });
  assert.equal(saved.status, 200, saved.txt); assert.deepEqual(saved.data.secrets_set, { smtp_pass: true, wa_token: true, wa_app_secret: false, wa_verify: false });
  for (const r of [saved, await api(IT, 'GET', '/api/messaging/settings')]) { assert.ok(!r.txt.includes(PASS) && !r.txt.includes(TOKEN), 'no endpoint returns a secret'); assert.ok(!('secrets' in r.data)); }
  const [row] = await sql((q) => q('select config, secrets from msg_settings'));
  assert.ok(!JSON.stringify(row).includes(PASS) && !JSON.stringify(row).includes(TOKEN) && !JSON.stringify(row).includes(Buffer.from(PASS).toString('base64')), 'the database holds no readable secret');
  const s = await sql((q) => loadSettings(q, orgId)); assert.equal(secretOf(s, 'smtp_pass'), PASS, 'the server itself can read it back'); assert.equal(secretOf(s, 'wa_token'), TOKEN);
  const logs = await sql((q) => q(`select summary from audit_log where entity = 'messaging_settings' and at > now() - interval '5 minutes'`));
  assert.ok(logs.some((l: any) => /smtp_pass replaced/.test(l.summary)), 'the change is audited'); assert.ok(!logs.some((l: any) => l.summary.includes(PASS) || l.summary.includes(TOKEN)), 'without the secret itself');
  // saving again without typing the password keeps it; asking to remove it removes it
  assert.equal((await putSettings({ per_minute: 100 })).secrets_set.smtp_pass, true); assert.equal((await putSettings({ clear: { wa_token: true } })).secrets_set.wa_token, false);
  // the mailbox password really is the one used: the test mail passes with it, and a wrong one gets a clear sentence
  const ok = await api(IT, 'POST', '/api/messaging/test', { channel: 'email' }); assert.equal(ok.data.ok, true, ok.txt); assert.equal(ok.data.to, IT); assert.equal(mailsTo(IT).length, 1);
  await putSettings({ secrets: { smtp_pass: 'wrong-password' } }); const bad = await api(IT, 'POST', '/api/messaging/test', { channel: 'email' }); assert.equal(bad.data.ok, false); assert.match(bad.data.error, /refused the user name or the password/);
  await putSettings({ email: { ...EMAIL_ON().email, port: 1 } }); const down = await api(IT, 'POST', '/api/messaging/test', { channel: 'email' }); assert.equal(down.data.ok, false); assert.match(down.data.error, /Could not reach the mail server/);
  assert.equal((await api(IT, 'PUT', '/api/messaging/settings', { email: { from_addr: 'not an address' } })).status, 400);
  // another clinic has its own, empty settings and reads nothing of ours
  const theirs = await api(OTHER, 'GET', '/api/messaging/settings'); assert.equal(theirs.status, 200); assert.equal(theirs.data.email.host, ''); assert.equal(theirs.data.secrets_set.smtp_pass, false);
  assert.equal((await sql((q) => q('select 1 from msg_settings'), otherOrg)).length, 0);
  await putSettings({ ...EMAIL_ON(), clear: { smtp_pass: true } });
  hook = (await api(IT, 'GET', '/api/messaging/settings')).data.webhook_path; assert.match(hook, /^\/api\/pub\/wa\/[\w-]{20,}$/);
});

test('email: a care message arrives with the Arabic subject and text intact, right to left, branded, with no unsubscribe line; outbox, log and audit agree', async () => {
  const p = await patient(), text = `أهلاً منى، بنفكرك بميعادك في سمايل بوينت يوم الأحد 06/12/2026 الساعة 10:30.\nلو محتاجة تغيري الميعاد كلمينا.`;
  assert.equal((await send(VIEWER, { patient_id: p.id, channel: 'email', text, purpose: 'reminder' })).status, 403, 'a viewer cannot send');
  const r = await send(RECEPTION, { patient_id: p.id, channel: 'email', text, purpose: 'reminder', kind: 'appointment_reminder' }); assert.equal(r.status, 201, r.txt); assert.equal(r.data.state, 'queued'); assert.equal(r.data.to, p.email);
  assert.equal(mailsTo(p.email!).length, 0, 'nothing leaves before the worker runs');
  const d = await drain(); assert.equal(d.sent, 1);
  const [m] = mailsTo(p.email!); assert.ok(m, 'the mail server received it');
  assert.match(m.mail.subject!, /تذكير بميعادك/); assert.match(m.raw, /^Subject: =\?UTF-8\?[BQ]\?/m, 'the Arabic subject is encoded for mail headers');
  assert.ok(m.mail.text!.includes('بنفكرك بميعادك في سمايل بوينت') && m.mail.text!.includes('لو محتاجة تغيري الميعاد'), 'the plain text body is whole');
  assert.match(String(m.mail.html), /dir="rtl"/); assert.match(String(m.mail.html), /لو محتاجة تغيري الميعاد/); assert.match(String(m.mail.html), /hub\.smilepoint\.test\/brand\/mark-512\.png/);
  assert.equal(m.mail.from!.value[0].address, 'care@smilepoint.test'); assert.equal(m.mail.from!.value[0].name, 'Smile Point Clinics'); assert.equal(m.mail.replyTo!.value[0].address, 'reception@smilepoint.test');
  assert.ok(!/^List-Unsubscribe/im.test(m.raw), 'a care message has no unsubscribe header'); assert.ok(!m.raw.includes('/api/pub/unsubscribe/') && !String(m.mail.html).includes('unsubscribe'), 'and no unsubscribe link');
  const row = await outbox(r.data.id); assert.equal(row.state, 'sent'); assert.equal(row.tries, 1); assert.ok(row.provider_id && row.sent_at);
  const log = await api(RECEPTION, 'GET', `/api/messages/log?f_patient=${p.id}`); assert.equal(log.data.rows.length, 1); assert.equal(log.data.rows[0].state, 'sent'); assert.equal(log.data.rows[0].channel, 'email'); assert.equal(log.data.rows[0].kind, 'appointment_reminder');
  const acts = (await sql((q) => q(`select action from audit_log where entity = 'message' and entity_id = $1`, [r.data.id]))).map((x: any) => x.action).sort(); assert.deepEqual(acts, ['create', 'send']);
  // English text goes left to right with the English subject
  const en = await patient({ name: `Mona Test ${stamp}` }), r2 = await send(RECEPTION, { patient_id: en.id, channel: 'email', text: 'Hello Mona, your plan is ready: https://hub.smilepoint.test/plan/abc', purpose: 'plan_link' }); assert.equal(r2.status, 201, r2.txt);
  await drain(); const [m2] = mailsTo(en.email!); assert.equal(m2.mail.subject, 'Smile Point Clinics: Your treatment plan'); assert.match(String(m2.mail.html), /dir="ltr"/); assert.match(String(m2.mail.html), /<a href="https:\/\/hub\.smilepoint\.test\/plan\/abc"/);
});

test('rules: no address, opt out per channel, offers refused, wrong kind, wrong clinic; each refusal is a plain sentence and writes nothing', async () => {
  const none = await patient({ email: null }), r1 = await send(RECEPTION, { patient_id: none.id, channel: 'email', text: 'Hello', purpose: 'reminder' }); assert.equal(r1.status, 400); assert.equal(r1.data.message, 'This patient has no email address');
  const badAddr = await patient({ email: 'not-an-address' }); assert.equal((await send(RECEPTION, { patient_id: badAddr.id, channel: 'email', text: 'Hello', purpose: 'reminder' })).data.message, 'The email address of this patient is not valid');
  const p = await patient();
  assert.equal((await send(RECEPTION, { patient_id: p.id, channel: 'email', text: '   ', purpose: 'reminder' })).status, 400); assert.equal((await send(RECEPTION, { patient_id: p.id, channel: 'sms', text: 'x', purpose: 'reminder' })).status, 400);
  assert.equal((await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'x', purpose: 'campaign' })).status, 400, 'a campaign goes out only from the campaign screen');
  assert.equal((await send(OTHER, { patient_id: p.id, channel: 'email', text: 'x', purpose: 'reminder' })).status, 404, 'another clinic cannot message our patient');
  // the patient's own choice per channel, set by the reception
  assert.equal((await api(VIEWER, 'POST', `/api/patients/${p.id}/channels`, { no_email: true })).status, 403);
  assert.equal((await api(RECEPTION, 'POST', `/api/patients/${p.id}/channels`, { no_email: true })).data.no_email, true);
  const r2 = await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'Hello', purpose: 'reminder' }); assert.equal(r2.status, 400); assert.equal(r2.data.message, 'This patient asked not to get emails');
  assert.equal((await api(RECEPTION, 'POST', `/api/patients/${p.id}/channels`, { no_email: false })).data.no_email, false);
  // a patient who refused offers still gets care messages, never a campaign
  await api(RECEPTION, 'POST', `/api/patients/${p.id}/marketing`, { allow: false });
  const care = await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'Your invoice is ready', purpose: 'invoice' }); assert.equal(care.status, 201, care.txt);
  const ok = await patient(), camp = await api(IT, 'POST', '/api/r/campaigns', { name: `Offer ${stamp}`, channel: 'whatsapp', body: 'Hello {name}' }); assert.equal(camp.status, 201, camp.txt);
  await sql((q) => q(`insert into campaign_messages(org_id, campaign_id, patient_id, phone, body) values ($1,$2,$3,'x','عرض تبييض الأسنان لمدة أسبوع'), ($1,$2,$4,'x','عرض تبييض الأسنان لمدة أسبوع'), ($1,$2,$5,'x','عرض تبييض الأسنان لمدة أسبوع')`, [orgId, camp.data.id, p.id, ok.id, none.id]));
  assert.equal((await api(VIEWER, 'POST', `/api/campaigns/${camp.data.id}/send-all`, { channel: 'email' })).status, 403, 'the campaign permission is needed');
  const all = await api(IT, 'POST', `/api/campaigns/${camp.data.id}/send-all`, { channel: 'email' }); assert.equal(all.status, 201, all.txt); assert.equal(all.data.queued, 1);
  assert.deepEqual(all.data.refused.map((x: any) => x.reason).sort(), ['This patient asked not to get offers', 'This patient has no email address']);
  const left = await sql((q) => q(`select patient_id, status, outbox_id from campaign_messages where campaign_id = $1`, [camp.data.id]));
  assert.equal(left.find((x: any) => x.patient_id === ok.id).status, 'sent'); assert.ok(left.find((x: any) => x.patient_id === ok.id).outbox_id); assert.equal(left.find((x: any) => x.patient_id === p.id).status, 'pending', 'a refused patient stays for a person to handle');
  assert.equal((await sql((q) => q(`select count(*)::int as n from msg_outbox where patient_id = any($1) and purpose = 'campaign'`, [[p.id, none.id]])))[0].n, 0, 'a refusal writes nothing');
  await drain();
  // the campaign email carries the unsubscribe line, link and both headers
  const [m] = mailsTo(ok.email!); assert.ok(m); const link = `https://hub.smilepoint.test/api/pub/unsubscribe/${unsubscribeToken(orgId, ok.id, 'email')}`;
  assert.match(m.raw, /^List-Unsubscribe-Post: List-Unsubscribe=One-Click\r?$/m); assert.match(m.raw.replace(/\r?\n\s+/g, ' '), new RegExp(`List-Unsubscribe:\\s*<${link.replace(/[.?/]/g, '\\$&')}>`));
  assert.ok(m.mail.text!.includes(link)); assert.ok(String(m.mail.html).includes(`href="${link}"`));
  // without the public address there is no working link, so a campaign email is refused
  await putSettings({ public_url: '' }); await sql((q) => q(`insert into campaign_messages(org_id, campaign_id, patient_id, phone, body) values ($1,$2,$3,'x','عرض جديد')`, [orgId, camp.data.id, ok.id]));
  const noUrl = await api(IT, 'POST', `/api/campaigns/${camp.data.id}/send-all`, { channel: 'email' }); assert.equal(noUrl.data.queued, 0); assert.ok(noUrl.data.refused.some((x: any) => /unsubscribe link/.test(x.reason)));
  await putSettings({ public_url: 'https://hub.smilepoint.test' }); await sql((q) => q(`delete from campaign_messages where campaign_id = $1 and status = 'pending'`, [camp.data.id]));
});

test('unsubscribe link: works without login, cannot be guessed or changed, stops that channel and what was still waiting', async () => {
  const p = await patient(), token = unsubscribeToken(orgId, p.id, 'email');
  assert.deepEqual(readUnsubscribeToken(token), { orgId, patientId: p.id, channel: 'email' });
  const other = await patient(), forged = `${Buffer.from(`${orgId}:${other.id}:email`).toString('base64url')}.${token.split('.')[1]}`;
  assert.equal(readUnsubscribeToken(forged), null, 'the signature of one patient does not open another'); assert.equal(readUnsubscribeToken(token.slice(0, -2) + 'AA'), null); assert.equal(readUnsubscribeToken('x'), null);
  const pageGet = await api(null, 'GET', `/api/pub/unsubscribe/${token}`); assert.equal(pageGet.status, 200); assert.match(pageGet.txt, /<form method="post"/); assert.match(pageGet.txt, /وقف الإيميلات/);
  assert.equal((await sql((q) => q('select no_email from patients where id = $1', [p.id])))[0].no_email, false, 'opening the page changes nothing, so a link scanner cannot unsubscribe anybody');
  assert.equal((await api(null, 'GET', `/api/pub/unsubscribe/${forged}`)).status, 404); assert.equal((await api(null, 'POST', `/api/pub/unsubscribe/${forged}`)).status, 404);
  const waiting = await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'Reminder', purpose: 'reminder' }); assert.equal(waiting.status, 201);
  const oneClick = await api(null, 'POST', `/api/pub/unsubscribe/${token}`, undefined, { data: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } }); assert.equal(oneClick.status, 200); assert.match(oneClick.txt, /no more emails/);
  assert.equal((await sql((q) => q('select no_email from patients where id = $1', [p.id])))[0].no_email, true);
  assert.equal((await outbox(waiting.data.id)).state, 'cancelled', 'what was still waiting for this patient is not sent'); await drain(); assert.equal(mailsTo(p.email!).length, 0);
  assert.equal((await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'Reminder', purpose: 'reminder' })).data.message, 'This patient asked not to get emails');
  assert.ok((await sql((q) => q(`select 1 from audit_log where entity = 'patient' and entity_id = $1 and summary like '%unsubscribe link%'`, [p.id]))).length, 'audited');
  assert.equal((await sql((q) => q('select no_email from patients where id = $1', [other.id])))[0].no_email, false);
});

test('worker: retry with a growing wait, three tries at most, a refused address fails at once, a row is never sent twice, retry and cancel by hand', async () => {
  // a temporary refusal twice, then accepted: waits 60 seconds, then 300, and arrives exactly once
  const later = await patient({ email: `later-${stamp}@patients.test` }), r = await send(RECEPTION, { patient_id: later.id, channel: 'email', text: 'Hello', purpose: 'reminder' }); assert.equal(r.status, 201, r.txt);
  const wait = async () => { const x = await outbox(r.data.id); return (new Date(x.next_try_at).getTime() - Date.now()) / 1000; };
  await drain(); let row = await outbox(r.data.id); assert.equal(row.state, 'queued'); assert.equal(row.tries, 1); assert.match(row.reason, /try again later/); assert.ok((await wait()) > 50 && (await wait()) <= 60, 'first wait is one minute');
  assert.equal((await drain()).claimed, 0, 'it is not touched before its time');
  await sql((q) => q('update msg_outbox set next_try_at = now() where id = $1', [r.data.id])); await drain(); row = await outbox(r.data.id); assert.equal(row.state, 'queued'); assert.equal(row.tries, 2); assert.ok((await wait()) > 290 && (await wait()) <= 300, 'second wait is five minutes');
  await sql((q) => q('update msg_outbox set next_try_at = now() where id = $1', [r.data.id])); await drain(); row = await outbox(r.data.id); assert.equal(row.state, 'sent'); assert.equal(row.tries, 3); assert.equal(row.reason, null); assert.equal(mailsTo(later.email!).length, 1);
  // always temporary: stops after three tries
  const never = await patient({ email: `always-later-${stamp}@patients.test` }), r2 = await send(RECEPTION, { patient_id: never.id, channel: 'email', text: 'Hello', purpose: 'reminder' });
  for (let i = 0; i < 3; i++) { await sql((q) => q('update msg_outbox set next_try_at = now() where id = $1', [r2.data.id])); await drain(); }
  row = await outbox(r2.data.id); assert.equal(row.state, 'failed'); assert.equal(row.tries, 3); assert.equal(attempts[never.email!], 3); assert.equal((await drain()).claimed, 0);
  // a refused address fails at the first try, with the mail server's own words
  const gone = await patient({ email: `reject-${stamp}@patients.test` }), r3 = await send(RECEPTION, { patient_id: gone.id, channel: 'email', text: 'Hello', purpose: 'reminder', ref: crypto.randomUUID(), kind: 'recall' }); await drain();
  row = await outbox(r3.data.id); assert.equal(row.state, 'failed'); assert.equal(row.tries, 1); assert.match(row.reason, /refused the message.*No such user here/);
  const failedLog = (await api(RECEPTION, 'GET', `/api/messages/log?f_patient=${gone.id}`)).data.rows[0]; assert.equal(failedLog.state, 'failed'); assert.match(failedLog.reason, /No such user/);
  assert.ok((await sql((q) => q(`select 1 from audit_log where entity = 'message' and entity_id = $1 and action = 'send_failed'`, [r3.data.id]))).length);
  // by hand: only a failed one can be sent again, only a waiting one can be cancelled
  assert.equal((await api(VIEWER, 'POST', `/api/messaging/outbox/${r3.data.id}/retry`)).status, 403); assert.equal((await api(RECEPTION, 'POST', `/api/messaging/outbox/${r.data.id}/retry`)).status, 400);
  assert.equal((await api(RECEPTION, 'POST', `/api/messaging/outbox/${r3.data.id}/retry`)).status, 201); row = await outbox(r3.data.id); assert.equal(row.state, 'queued'); assert.equal(row.tries, 0);
  assert.equal((await api(RECEPTION, 'POST', `/api/messaging/outbox/${r3.data.id}/cancel`)).status, 201); assert.equal((await outbox(r3.data.id)).state, 'cancelled'); assert.equal((await api(RECEPTION, 'POST', `/api/messaging/outbox/${r3.data.id}/cancel`)).status, 400);
  assert.equal((await drain()).claimed, 0, 'a cancelled message is not sent');
  // never twice: three rounds of the worker at the same moment over the same eight rows
  const many = await Promise.all(Array.from({ length: 8 }, () => patient())); for (const p of many) assert.equal((await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'Hello once', purpose: 'reminder' })).status, 201);
  const rounds = await Promise.all([runOutboxOnce({ orgId }), runOutboxOnce({ orgId }), runOutboxOnce({ orgId })]); assert.equal(rounds.reduce((n, x) => n + x.sent, 0), 8);
  for (const p of many) assert.equal(mailsTo(p.email!).length, 1, 'each message arrived exactly once');
  // a row left in "sending" by a server that stopped is closed as failed, never sent again by itself
  const st = await patient(), r4 = await send(RECEPTION, { patient_id: st.id, channel: 'email', text: 'Hello', purpose: 'reminder' });
  await sql((q) => q(`update msg_outbox set state = 'sending', tries = 1, claimed_at = now() - interval '11 minutes' where id = $1`, [r4.data.id])); await drain();
  row = await outbox(r4.data.id); assert.equal(row.state, 'failed'); assert.match(row.reason, /not known whether it left/); assert.equal(mailsTo(st.email!).length, 0);
});

test('limits: the daily limit and the limit per minute hold messages back, quiet hours hold campaign messages only', async () => {
  const used = async () => (await api(RECEPTION, 'GET', '/api/messaging/channels')).data;
  // daily limit: room for two more today
  const today = (await used()).sent_today; await putSettings({ daily_limit: today + 2 });
  const ps = await Promise.all([patient(), patient(), patient()]); const ids: string[] = []; for (const p of ps) ids.push((await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'Hello', purpose: 'reminder' })).data.id);
  await drain(); let states = (await Promise.all(ids.map(outbox))).map((x) => x.state); assert.equal(states.filter((s) => s === 'sent').length, 2); assert.equal(states.filter((s) => s === 'queued').length, 1, 'the third waits for tomorrow');
  assert.equal((await used()).sent_today, today + 2); await putSettings({ daily_limit: 20000 }); await drain(); assert.equal((await outbox(ids[2])).state, 'sent');
  // limit per minute: with a limit of one per minute and messages already sent in this minute, the next ones wait
  await putSettings({ per_minute: 1 }); const a = await patient(), b = await patient();
  const ia = (await send(RECEPTION, { patient_id: a.id, channel: 'email', text: 'Hello', purpose: 'reminder' })).data.id, ib = (await send(RECEPTION, { patient_id: b.id, channel: 'email', text: 'Hello', purpose: 'reminder' })).data.id;
  assert.equal((await drain()).claimed, 0); assert.equal((await outbox(ia)).state, 'queued'); assert.equal((await outbox(ib)).state, 'queued', 'both wait for the next minute');
  await putSettings({ per_minute: 120 }); await drain(); assert.equal((await outbox(ia)).state, 'sent'); assert.equal((await outbox(ib)).state, 'sent');
  // quiet hours, worked out on fixed times first (Cairo is two hours ahead of UTC in December)
  const q = { quiet_from: '21:00', quiet_to: '09:00' }, at = (h: number) => new Date(Date.UTC(2026, 11, 5, h - 2, 30));
  assert.equal(inQuietHours(q, 'Africa/Cairo', at(22)), true); assert.equal(inQuietHours(q, 'Africa/Cairo', at(3)), true); assert.equal(inQuietHours(q, 'Africa/Cairo', at(9)), false); assert.equal(inQuietHours(q, 'Africa/Cairo', at(15)), false);
  assert.equal(inQuietHours({ quiet_from: '13:00', quiet_to: '14:00' }, 'Africa/Cairo', at(13)), true); assert.equal(inQuietHours({ quiet_from: '00:00', quiet_to: '00:00' }, 'Africa/Cairo', at(3)), false);
  // now for real: quiet hours that cover this very moment
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hour12: false }).format(new Date())) % 24, hh = (h: number) => `${String((h + 24) % 24).padStart(2, '0')}:00`;
  await putSettings({ quiet_from: hh(hour), quiet_to: hh(hour + 2) }); assert.equal((await used()).quiet_now, true);
  const c = await patient(), d = await patient(), camp = await api(IT, 'POST', '/api/r/campaigns', { name: `Quiet ${stamp}`, channel: 'whatsapp', body: 'x' });
  await sql((x) => x(`insert into campaign_messages(org_id, campaign_id, patient_id, phone, body) values ($1,$2,$3,'x','عرض الأسبوع')`, [orgId, camp.data.id, c.id]));
  const all = await api(IT, 'POST', `/api/campaigns/${camp.data.id}/send-all`, { channel: 'email' }); assert.equal(all.data.queued, 1); assert.equal(all.data.quiet_now, true);
  const care = (await send(RECEPTION, { patient_id: d.id, channel: 'email', text: 'Your appointment is tomorrow', purpose: 'reminder' })).data.id;
  await drain(); assert.equal((await outbox(care)).state, 'sent', 'a care message is not held'); assert.equal(mailsTo(c.email!).length, 0, 'the campaign message waits');
  await putSettings({ quiet_from: '00:00', quiet_to: '00:00' }); await drain(); assert.equal(mailsTo(c.email!).length, 1);
});

test('WhatsApp: off until switched on, template outside the 24 hour window, free text inside it, refusals, signed webhook, delivery states, STOP', async () => {
  assert.equal(intlPhone('01001234567'), '+201001234567'); assert.equal(intlPhone('+20 100 123 4567'), '+201001234567'); assert.equal(intlPhone('00201001234567'), '+201001234567'); assert.equal(intlPhone('123'), null);
  const p = await patient(), text = 'أهلاً منى، بنفكرك بميعادك بكرة الساعة 10:30';
  const off = await send(RECEPTION, { patient_id: p.id, channel: 'whatsapp', text, purpose: 'reminder' }); assert.equal(off.status, 400); assert.match(off.data.message, /switched off/); assert.equal(waCalls.length, 0);
  await putSettings({ whatsapp: { on: true, phone_id: PHONE_ID, version: 'v26.0', templates: [{ name: 'appointment_reminder_ar', lang: 'ar', purpose: 'reminder', params: 'first_name, date, time' }] }, secrets: { wa_token: TOKEN, wa_app_secret: APP_SECRET, wa_verify: VERIFY } });
  assert.equal((await api(RECEPTION, 'GET', '/api/messaging/channels')).data.whatsapp, true);
  // the webhook handshake Meta does once
  const hs = await api(null, 'GET', `${hook}?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=${VERIFY}`); assert.equal(hs.status, 200); assert.equal(hs.txt, '1158201444');
  assert.equal((await api(null, 'GET', `${hook}?hub.mode=subscribe&hub.challenge=1&hub.verify_token=wrong`)).status, 403); assert.equal((await api(null, 'GET', '/api/pub/wa/not-a-real-hook?hub.mode=subscribe&hub.verify_token=' + VERIFY)).status, 404);
  // outside the window: free text for a kind with no template is refused in plain words; a reminder goes as the approved template with its values
  const none = await send(RECEPTION, { patient_id: p.id, channel: 'whatsapp', text: 'Hello', purpose: 'free_text' }); assert.equal(none.status, 400); assert.match(none.data.message, /approved template/);
  const missing = await send(RECEPTION, { patient_id: p.id, channel: 'whatsapp', text, purpose: 'reminder' }); assert.equal(missing.status, 400); assert.match(missing.data.message, /needs a value for: date, time/);
  const t1 = await send(RECEPTION, { patient_id: p.id, channel: 'whatsapp', text, purpose: 'reminder', vars: { date: '06/12/2026', time: '10:30' } }); assert.equal(t1.status, 201, t1.txt); assert.equal(t1.data.template, 'appointment_reminder_ar'); assert.equal(t1.data.to, p.phone);
  await drain(); let call = waCalls.at(-1)!; assert.equal(call.path, `/v26.0/${PHONE_ID}/messages`); assert.equal(call.auth, `Bearer ${TOKEN}`);
  assert.deepEqual(call.body, { messaging_product: 'whatsapp', recipient_type: 'individual', to: p.phone, type: 'template', template: { name: 'appointment_reminder_ar', language: { code: 'ar' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'منى' }, { type: 'text', text: '06/12/2026' }, { type: 'text', text: '10:30' }] }] } });
  let row = await outbox(t1.data.id); assert.equal(row.state, 'sent'); assert.match(row.provider_id, /^wamid\.TEST/);
  // delivery states come back signed; a wrong signature is refused and changes nothing; an older state never overwrites a newer one
  const status = (s: string, extra: any = {}) => event({ statuses: [{ id: row.provider_id, status: s, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: p.phone!.slice(1), ...extra }] });
  assert.equal((await api(null, 'POST', hook, undefined, signed(status('delivered'), 'another-secret'))).status, 403); assert.equal((await api(null, 'POST', hook, undefined, { data: JSON.stringify(status('delivered')) })).status, 403); assert.equal((await outbox(t1.data.id)).state, 'sent');
  assert.equal((await api(null, 'POST', hook, undefined, signed(status('delivered')))).status, 200); row = await outbox(t1.data.id); assert.equal(row.state, 'delivered'); assert.ok(row.delivered_at);
  await api(null, 'POST', hook, undefined, signed(status('read'))); await api(null, 'POST', hook, undefined, signed(status('sent'))); row = await outbox(t1.data.id); assert.equal(row.state, 'read'); assert.ok(row.read_at);
  // the patient writes: the 24 hour window opens, the reply is in the patient's history, and free text is allowed
  const inbound = (body: string, id = `wamid.IN${stamp}${++waN}`) => event({ contacts: [{ wa_id: p.phone!.slice(1) }], messages: [{ from: p.phone!.slice(1), id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }] });
  const first = inbound('تمام، شكراً'); assert.deepEqual((await api(null, 'POST', hook, undefined, signed(first))).data, { states: 0, inbound: 1, stopped: 0 }); assert.equal((await api(null, 'POST', hook, undefined, signed(first))).data.inbound, 0, 'the same event twice is stored once');
  const hist = (await api(RECEPTION, 'GET', `/api/messages/log?f_patient=${p.id}`)).data.rows; assert.ok(hist.some((x: any) => x.direction === 'in' && x.body === 'تمام، شكراً'));
  const free = await send(RECEPTION, { patient_id: p.id, channel: 'whatsapp', text: 'العفو، مستنيينك بكرة', purpose: 'free_text' }); assert.equal(free.status, 201, free.txt); assert.equal(free.data.template, null);
  await drain(); call = waCalls.at(-1)!; assert.deepEqual(call.body, { messaging_product: 'whatsapp', recipient_type: 'individual', to: p.phone, type: 'text', text: { preview_url: false, body: 'العفو، مستنيينك بكرة' } });
  // WhatsApp refuses a number: failed at once with its code and words; a temporary fault is tried again; a failure reported later by the webhook is recorded
  const refusedP = await patient({ phone: `+2011${String(stamp).slice(-1)}0000001` }), tempP = await patient({ phone: `+2011${String(stamp).slice(-1)}0000002` });
  const v = { date: '06/12/2026', time: '10:30' }, rf = await send(RECEPTION, { patient_id: refusedP.id, channel: 'whatsapp', text, purpose: 'reminder', vars: v }), tp = await send(RECEPTION, { patient_id: tempP.id, channel: 'whatsapp', text, purpose: 'reminder', vars: v });
  await drain(); row = await outbox(rf.data.id); assert.equal(row.state, 'failed'); assert.equal(row.tries, 1); assert.match(row.reason, /WhatsApp refused the message \(code 131030\).*not in allowed list/);
  row = await outbox(tp.data.id); assert.equal(row.state, 'queued'); assert.equal(row.tries, 1); await sql((q) => q('update msg_outbox set next_try_at = now() where id = $1', [tp.data.id])); await drain(); row = await outbox(tp.data.id); assert.equal(row.state, 'sent'); assert.equal(row.tries, 2);
  const failEvent = event({ statuses: [{ id: row.provider_id, status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: tempP.phone!.slice(1), errors: [{ code: 131026, title: 'Message undeliverable', error_data: { details: 'The recipient is not on WhatsApp' } }] }] });
  await api(null, 'POST', hook, undefined, signed(failEvent)); row = await outbox(tp.data.id); assert.equal(row.state, 'failed'); assert.match(row.reason, /code 131026.*Message undeliverable.*not on WhatsApp/);
  // STOP: the patient is opted out of WhatsApp from the system, and it is audited
  assert.deepEqual((await api(null, 'POST', hook, undefined, signed(inbound('STOP')))).data, { states: 0, inbound: 1, stopped: 1 });
  assert.equal((await api(RECEPTION, 'GET', `/api/patients/${p.id}/channels`)).data.no_whatsapp, true);
  assert.equal((await send(RECEPTION, { patient_id: p.id, channel: 'whatsapp', text: 'Hello', purpose: 'free_text' })).data.message, 'This patient asked not to get WhatsApp messages');
  assert.ok((await sql((q) => q(`select 1 from audit_log where entity = 'patient' and entity_id = $1 and summary like '%STOP%'`, [p.id]))).length);
  // the token is used only towards WhatsApp and never shown again
  assert.ok(!(await api(IT, 'GET', '/api/messaging/settings')).txt.includes(TOKEN));
  await putSettings({ whatsapp: { on: false } }); assert.equal((await api(RECEPTION, 'GET', '/api/messaging/channels')).data.whatsapp, false);
});

test('outbox screen and the wall: filters, who may read it, and another clinic sees nothing of ours', async () => {
  const p = await patient(), r = await send(RECEPTION, { patient_id: p.id, channel: 'email', text: 'Outbox check', purpose: 'free_text' }); assert.equal(r.status, 201);
  const list = await api(RECEPTION, 'GET', `/api/messaging/outbox?f_patient=${p.id}`); assert.equal(list.status, 200); assert.equal(list.data.total, 1); assert.equal(list.data.rows[0].state, 'queued'); assert.equal(list.data.rows[0].to_addr, p.email); assert.ok(list.data.rows[0].user, 'who asked for it is shown');
  assert.equal((await api(RECEPTION, 'GET', `/api/messaging/outbox?f_patient=${p.id}&f_state=failed`)).data.total, 0); assert.equal((await api(RECEPTION, 'GET', `/api/messaging/outbox?f_patient=${p.id}&f_channel=email&f_purpose=free_text&analytics=1`)).data.totals.queued, 1);
  assert.equal((await api(VIEWER, 'GET', '/api/messaging/outbox')).status, 403); assert.equal((await api(RECEPTION, 'POST', '/api/messaging/outbox/run')).status, 403, 'only IT starts a round by hand');
  const theirs = await api(OTHER, 'GET', `/api/messaging/outbox?f_patient=${p.id}`); assert.equal(theirs.status, 200); assert.equal(theirs.data.total, 0);
  assert.equal((await api(OTHER, 'POST', `/api/messaging/outbox/${r.data.id}/cancel`)).status, 400, 'another clinic cannot touch our message'); assert.equal((await api(OTHER, 'GET', `/api/patients/${p.id}/channels`)).status, 404);
  for (const t of ['msg_outbox', 'msg_inbound', 'msg_settings']) assert.equal((await sql((q) => q(`select count(*)::int as n from ${t} where org_id = $1`, [orgId]), otherOrg))[0].n, 0, `the database itself hides ${t} from another clinic`);
  assert.equal((await pool.query('select count(*)::int as n from msg_outbox')).rows[0].n, 0, 'and from a connection that belongs to no clinic');
  const run = await api(IT, 'POST', '/api/messaging/outbox/run'); assert.equal(run.status, 201); assert.ok(run.data.sent >= 1); assert.equal(mailsTo(p.email!).length, 1);
});
