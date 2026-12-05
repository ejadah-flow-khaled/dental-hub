/**
 * Follow up of email addresses that came back, until a person fixes them: the list "Email addresses to fix", its actions (correct and send again
 * what still makes sense, confirm, no email, give to a person), delays that only count after three in three days, refusals at the moment of
 * sending, the menu badge, permissions and the wall. A stand in mail server and the stand in IMAP server; nothing reaches the outside network.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
process.env.DH_IMAP_EVERY_SEC = '3600';
import { createApp } from '../main';
import { pool } from '../db/db';
import { runOutboxOnce } from '../modules/messaging';
import { runInboxOnce } from '../modules/inbox';
import { scanRefusals } from '../modules/emailfix';
import { FakeImap } from './fakeimap';
import { OwnClinic, makeClinic } from './ownclinic';

let app: any, base = '', c: OwnClinic, smtp: SMTPServer, imap: FakeImap;
const IMAP_PASS = 'bounce-S3cret-' + Date.now(), CARE = () => `care@bounce-${c.stamp}.test`, REFUSE = new Set<string>();
const visit = () => runInboxOnce({ orgId: c.orgId, force: true });
const drain = async () => { for (let i = 0; i < 30; i++) if (!(await runOutboxOnce({ orgId: c.orgId })).claimed) break; };
let n = 0; const mid = () => `<b2-${++n}-${Date.now()}@mail.example>`;
const dsn = (o: { to: string; original: string; action?: string; status?: string; diag?: string }) => `From: MAILER-DAEMON@mx.example (Mail Delivery System)\nTo: ${CARE()}\nSubject: Undelivered Mail Returned to Sender\nMessage-ID: ${mid()}\nAuto-Submitted: auto-replied\nMIME-Version: 1.0\nContent-Type: multipart/report; report-type=delivery-status; boundary="B1"\n\n--B1\nContent-Type: text/plain\n\nYour message could not be delivered.\n\n--B1\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; mx.example\n\nFinal-Recipient: rfc822; ${o.to}\nAction: ${o.action ?? 'failed'}\nStatus: ${o.status ?? '5.1.1'}\nDiagnostic-Code: smtp; ${o.diag ?? '550 5.1.1 The email account that you tried to reach does not exist'}\n\n--B1\nContent-Type: text/rfc822-headers\n\nFrom: Clinic <${CARE()}>\nTo: ${o.to}\nSubject: reminder\nMessage-ID: ${o.original}\n\n--B1--\n`;
async function send(patientId: string, purpose = 'reminder', extra: any = {}) {
  const r = await c.api(c.it, 'POST', '/api/messages/send', { patient_id: patientId, channel: 'email', text: 'بنفكرك بميعادك.', purpose, ...extra }); assert.equal(r.status, 201, r.txt); await drain();
  return (await c.sql((q) => q('select * from msg_outbox where id = $1', [r.data.id])))[0];
}
const fixOf = async (patientId: string) => (await c.sql((q) => q(`select * from email_fix where patient_id = $1 order by created_at desc`, [patientId])));
const patient = async (id: string) => (await c.sql((q) => q('select email, email_bad, no_email from patients where id = $1', [id])))[0];
const badge = async () => (await c.api(c.it, 'GET', '/api/badges')).data.crm as number;

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  c = await makeClinic('bounce2', () => base);
  smtp = new SMTPServer({ disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true, logger: false,
    onRcptTo(addr, _s, cb) { if (REFUSE.has(addr.address.toLowerCase())) { const e: any = new Error('5.1.1 <' + addr.address + '>: Recipient address rejected: User unknown'); e.responseCode = 550; return cb(e); } cb(); },
    onData(stream, _s, cb) { stream.on('data', () => undefined); stream.on('end', () => cb()); } });
  await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', () => ok()));
  imap = new FakeImap('clinic-mailbox', IMAP_PASS); await imap.listen();
  const set = await c.api(c.it, 'PUT', '/api/messaging/settings', { per_minute: 120, daily_limit: 20000, email: { on: true, host: '127.0.0.1', port: (smtp.server.address() as AddressInfo).port, security: 'none', user: '', from_name: 'Bounce Test', from_addr: CARE() } }); assert.equal(set.status, 200, set.txt);
  const on = await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { on: true, host: '127.0.0.1', port: imap.port, security: 'none', user: 'clinic-mailbox', password: IMAP_PASS }); assert.equal(on.status, 200, on.txt); await visit();
});
after(async () => { await imap.close(); await new Promise((ok) => smtp.close(() => ok(null))); await app.close(); await pool.end(); });

test('a refused address opens one item on the list, with the badge and the patient file; correcting it sends again only what still makes sense', async () => {
  const p = await c.patient({ name: `هالة العنوان ${c.stamp.slice(-5)}` }), badge0 = await badge();
  const o = await send(p.id); imap.add(dsn({ to: p.email!, original: o.provider_id })); assert.equal((await visit()).bounces, 1);
  const [f] = await fixOf(p.id); assert.equal(f.state, 'open'); assert.equal(f.kind, 'refused'); assert.equal(f.address, p.email); assert.match(f.reason, /5\.1\.1/);
  assert.equal((await patient(p.id)).email_bad, true, 'flagged: nothing more is sent to it');
  assert.equal(await badge(), badge0 + 1, 'the menu badge counts the open item');
  const list = await c.api(c.reception, 'GET', '/api/messaging/email-fix'); assert.equal(list.status, 200, list.txt); const item = list.data.find((x: any) => x.patient_id === p.id);
  assert.equal(item.name, p.name); assert.equal(item.address, p.email); assert.equal(item.failed_messages, 1); assert.equal((await c.api(c.reception, 'GET', `/api/patients/${p.id}/email-fix`)).data.id, f.id, 'the patient file shows the item');
  // a second report for the same address counts on the same item
  const [o2] = await c.sql((q) => q(`insert into msg_outbox(org_id, patient_id, channel, to_addr, subject, body, purpose, state, provider_id, sent_at) values ($1,$2,'email',$3,'x','y','free_text','sent',$4, now()) returning id, provider_id`, [c.orgId, p.id, p.email, mid()]));
  imap.add(dsn({ to: p.email!, original: o2.provider_id })); await visit(); assert.equal((await fixOf(p.id)).length, 1); assert.equal((await fixOf(p.id))[0].failures, 2);
  // what failed, and what may be sent again
  const future = await c.appointment(p.id, new Date(Date.now() + 3 * 86400000)), past = await c.appointment(p.id, new Date(Date.now() - 86400000));
  const failed = async (purpose: string, ref: string | null, ageDays = 0) => (await c.sql((q) => q(`insert into msg_outbox(org_id, patient_id, channel, to_addr, subject, body, purpose, ref_id, state, reason, created_at) values ($1,$2,'email',$3,'s','text for ${purpose}',$4,$5,'failed','came back', now() - make_interval(days => $6)) returning id`, [c.orgId, p.id, p.email, purpose, ref, ageDays])))[0].id;
  const fut = await failed('reminder', future), old = await failed('reminder', past), code = await failed('portal', null), inv = await failed('invoice', null), camp = await failed('campaign', null, 10);
  const rs = await c.api(c.reception, 'GET', `/api/messaging/email-fix/${f.id}/resendable`); assert.equal(rs.status, 200, rs.txt); const why = (id: string) => rs.data.find((x: any) => x.id === id);
  assert.equal(why(fut).can_resend, true); assert.equal(why(old).why_not, 'The appointment is already over'); assert.match(why(code).why_not, /portal code is never sent again/); assert.equal(why(inv).can_resend, true); assert.match(why(camp).why_not, /older than 7 days/);
  // correct: the same address is refused; a valid new one clears the flag, closes the item and sends again only what was allowed and ticked
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${f.id}/correct`, { email: p.email })).status, 400);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${f.id}/correct`, { email: 'not an address' })).status, 400);
  const newAddr = `fixed-${c.stamp}@patients.test`, cor = await c.api(c.reception, 'POST', `/api/messaging/email-fix/${f.id}/correct`, { email: newAddr, resend: [fut, old, code, inv] }); assert.equal(cor.status, 201, cor.txt);
  assert.equal(cor.data.resent, 2); assert.deepEqual(cor.data.skipped.map((x: any) => x.id).sort(), [old, code].sort());
  const pp = await patient(p.id); assert.equal(pp.email, newAddr); assert.equal(pp.email_bad, false);
  const [closed] = await fixOf(p.id); assert.equal(closed.state, 'corrected'); assert.equal(closed.new_address, newAddr); assert.ok(closed.closed_at);
  const again = await c.sql((q) => q(`select to_addr, body, state from msg_outbox where patient_id = $1 and to_addr = $2 order by created_at`, [p.id, newAddr])); assert.deepEqual(again.map((x: any) => x.body).sort(), ['text for invoice', 'text for reminder']);
  assert.equal((await c.api(c.reception, 'GET', `/api/messaging/email-fix/${f.id}/resendable`)).data.find((x: any) => x.id === fut).why_not, 'Already sent again', 'never sent twice');
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${f.id}/correct`, { email: `x${newAddr}` })).status, 400, 'a closed item cannot be closed again');
  assert.equal(await badge(), badge0);
  const aud = await c.sql((q) => q(`select summary from audit_log where entity = 'email_fix' and entity_id = $1 order by id`, [f.id])); assert.ok(aud.some((x: any) => /corrected from .* to fixed-.*2 failed message\(s\) put in the outbox again, 2 not sent again/.test(x.summary)), JSON.stringify(aud));
});

test('confirm the address, switch to no email, give to a person; the item also closes when the address is edited in the patient file', async () => {
  const mk = async () => { const p = await c.patient(); const o = await send(p.id); imap.add(dsn({ to: p.email!, original: o.provider_id })); return p; };
  const a = await mk(), b = await mk(), d = await mk(); await visit();
  const [fa] = await fixOf(a.id), [fb] = await fixOf(b.id), [fd] = await fixOf(d.id); assert.ok(fa && fb && fd);
  // give to a person
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${fa.id}/assign`, { user_id: c.receptionId })).status, 201);
  assert.equal((await c.api(c.reception, 'GET', '/api/messaging/email-fix')).data.find((x: any) => x.id === fa.id).assigned_name, 'Test Reception');
  const smileUser = (await pool.query(`select id from users where email = 'it@smilepoint.test'`)).rows[0].id; assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${fa.id}/assign`, { user_id: smileUser })).status, 400, 'only a user of this clinic');
  // confirm needs an explicit tick
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${fa.id}/confirm`, {})).status, 400);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${fa.id}/confirm`, { confirm: true })).status, 201);
  assert.equal((await fixOf(a.id))[0].state, 'confirmed'); const pa = await patient(a.id); assert.equal(pa.email_bad, false); assert.equal(pa.email, a.email, 'the address stays as it was');
  assert.equal((await c.api(c.it, 'POST', '/api/messages/send', { patient_id: a.id, channel: 'email', text: 'again', purpose: 'free_text' })).status, 201, 'sending is allowed again');
  // no email
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/email-fix/${fb.id}/no-email`)).status, 201); assert.equal((await fixOf(b.id))[0].state, 'no_email'); assert.equal((await patient(b.id)).no_email, true);
  // edited elsewhere: the item closes by itself
  await c.sql((q) => q('update patients set email = $2 where id = $1', [d.id, `typed-${c.stamp}@patients.test`])); const [fd2] = await fixOf(d.id); assert.equal(fd2.state, 'corrected'); assert.equal(fd2.new_address, `typed-${c.stamp}@patients.test`);
  // permissions and the wall
  assert.equal((await c.api(c.viewer, 'GET', '/api/messaging/email-fix')).status, 403);
  const e = await mk(); await visit(); const [fe] = await fixOf(e.id);
  assert.equal((await c.api(c.viewer, 'POST', `/api/messaging/email-fix/${fe.id}/confirm`, { confirm: true })).status, 403);
  assert.equal((await c.api('it@smilepoint.test', 'POST', `/api/messaging/email-fix/${fe.id}/confirm`, { confirm: true })).status, 404, 'another clinic finds nothing');
  assert.ok(!(await c.api('it@smilepoint.test', 'GET', '/api/messaging/email-fix')).data.some((x: any) => x.id === fe.id));
});

test('delays never flag; three delay reports in three days put the address on the list; a refusal at the moment of sending counts like a returned mail', async () => {
  const p = await c.patient(), o = await send(p.id);
  for (let i = 1; i <= 2; i++) { imap.add(dsn({ to: p.email!, original: o.provider_id, action: 'delayed', status: '4.4.1', diag: '421 4.4.1 connection timed out, will keep trying' })); await visit(); }
  assert.equal((await fixOf(p.id)).length, 0, 'two delays: nothing yet'); assert.equal((await patient(p.id)).email_bad, false);
  const [kind] = await c.sql((q) => q(`select bounce_kind from msg_inbound where kind = 'bounce' and lower(to_addr) = $1 limit 1`, [p.email])); assert.equal(kind.bounce_kind, 'temporary');
  imap.add(dsn({ to: p.email!, original: o.provider_id, action: 'delayed', status: '4.4.1', diag: '421 4.4.1 connection timed out, will keep trying' })); await visit();
  const [f] = await fixOf(p.id); assert.equal(f.kind, 'delays'); assert.equal(f.state, 'open'); assert.equal((await patient(p.id)).email_bad, false, 'still not flagged: the mail servers keep trying');
  assert.equal((await c.api(c.it, 'POST', '/api/messages/send', { patient_id: p.id, channel: 'email', text: 'still allowed', purpose: 'free_text' })).status, 201, 'sending is still allowed');
  // a temporary refusal at the moment of sending is retried by the outbox and flags nothing
  const t = await c.patient(), [row] = await c.sql((q) => q(`insert into msg_outbox(org_id, patient_id, channel, to_addr, body, purpose, state, reason) values ($1,$2,'email',$3,'x','free_text','failed','The mail server asked to try again later: 451 4.7.1 try later') returning id`, [c.orgId, t.id, t.email])); void row;
  await scanRefusals(c.orgId); assert.equal((await fixOf(t.id)).length, 0); assert.equal((await patient(t.id)).email_bad, false);
  // a refusal at the moment of sending ("user unknown")
  const r = await c.patient(); REFUSE.add(r.email!.toLowerCase());
  const s = await c.api(c.it, 'POST', '/api/messages/send', { patient_id: r.id, channel: 'email', text: 'hello', purpose: 'free_text' }); assert.equal(s.status, 201); await drain();
  const [o2] = await c.sql((q) => q('select state, reason from msg_outbox where id = $1', [s.data.id])); assert.equal(o2.state, 'failed'); assert.match(o2.reason, /refused/);
  assert.equal(await scanRefusals(c.orgId), 1); const [fr] = await fixOf(r.id); assert.equal(fr.kind, 'refused'); assert.equal((await patient(r.id)).email_bad, true);
  assert.equal(await scanRefusals(c.orgId), 0, 'each failed send is looked at once');
  const blocked = await c.api(c.it, 'POST', '/api/messages/send', { patient_id: r.id, channel: 'email', text: 'hello again', purpose: 'free_text' }); assert.equal(blocked.status, 400); assert.match(blocked.data.message, /came back as not deliverable/);
});
