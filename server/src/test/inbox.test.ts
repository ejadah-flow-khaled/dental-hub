/**
 * Tests for the inbox: reading the clinic's mailbox, replies, automatic replies and delivery failures ("bounces").
 * Nothing reaches the outside network. The mailbox is a small stand in IMAP server written for these tests (fakeimap.ts): the real IMAP
 * client of the product (imapflow) logs in to it, opens the mailbox and fetches by UID, so the path from the wire to the inbox is exercised.
 * Outgoing mail goes to a mail server inside the test. The file has a clinic of its own (ownclinic.ts).
 * The delivery reports below are written in the shapes real mail servers use (Postfix, Exchange, Exim, qmail); they are not copies of real mail.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { simpleParser, ParsedMail } from 'mailparser';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
process.env.DH_IMAP_EVERY_SEC = '3600';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { runOutboxOnce } from '../modules/messaging';
import { BAD_ADDRESS, ownWords, readBounce, runInboxOnce } from '../modules/inbox';
import { FakeImap } from './fakeimap';
import { OwnClinic, makeClinic } from './ownclinic';

let app: any, base = '', c: OwnClinic, smtp: SMTPServer, smtpPort = 0, imap: FakeImap, smile = '';
const sentMail: { to: string; mail: ParsedMail }[] = [], CARE = () => `care@inbox-${c.stamp}.test`, IMAP_PASS = 'imap-S3cret-' + Date.now();
const visit = () => runInboxOnce({ orgId: c.orgId, force: true });
const inbound = (where = 'true', params: any[] = []) => c.sql((q) => q(`select * from msg_inbound where ${where} order by received_at, id`, params));
const drain = async () => { for (let i = 0; i < 30; i++) if (!(await runOutboxOnce({ orgId: c.orgId })).claimed) break; };
/** Sends one email to the patient through the outbox and returns the outbox row with the mail server's message id. */
async function sendTo(patientId: string, text = 'بنفكرك بميعادك بكرة الساعة 12.') {
  const r = await c.api(c.reception, 'POST', '/api/messages/send', { patient_id: patientId, channel: 'email', text, purpose: 'reminder' }); assert.equal(r.status, 201, r.txt); await drain();
  const [o] = await c.sql((q) => q('select * from msg_outbox where id = $1', [r.data.id])); assert.equal(o.state, 'sent'); assert.match(o.provider_id, /^<.+@.+>$/); return o;
}
let n = 0; const mid = () => `<in-${++n}-${Date.now()}@mail.example>`;
const plain = (o: { from: string; subject?: string; body: string; id?: string; extra?: string }) => `From: ${o.from}\nTo: ${CARE()}\nSubject: ${o.subject ?? 'Re: your appointment'}\nMessage-ID: ${o.id ?? mid()}\nDate: Sat, 05 Dec 2026 10:00:00 +0200\nMIME-Version: 1.0\n${o.extra ?? ''}Content-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: 8bit\n\n${o.body}\n`;
/** A delivery failure in the standard shape (RFC 3464), as Postfix writes it: a note for people, the machine part, and the returned message. */
const dsn = (o: { to: string; original: string; action?: string; status?: string; diag?: string; third?: 'message' | 'headers' }) => `From: MAILER-DAEMON@mx.example (Mail Delivery System)\nTo: ${CARE()}\nSubject: Undelivered Mail Returned to Sender\nMessage-ID: ${mid()}\nDate: Sat, 05 Dec 2026 10:05:00 +0200\nAuto-Submitted: auto-replied\nMIME-Version: 1.0\nContent-Type: multipart/report; report-type=delivery-status; boundary="BOUND.1"\n\nThis is a MIME-encapsulated message.\n\n--BOUND.1\nContent-Description: Notification\nContent-Type: text/plain; charset=us-ascii\n\nThis is the mail system at host mx.example.\n\nI'm sorry to have to inform you that your message could not\nbe delivered to one or more recipients.\n\n<${o.to}>: host mail.patients.test said: ${o.diag ?? '550 5.1.1 The email account that you tried to reach does not exist'}\n\n--BOUND.1\nContent-Description: Delivery report\nContent-Type: message/delivery-status\n\nReporting-MTA: dns; mx.example\nArrival-Date: Sat, 05 Dec 2026 10:04:58 +0200\n\nFinal-Recipient: rfc822; ${o.to}\nOriginal-Recipient: rfc822;${o.to}\nAction: ${o.action ?? 'failed'}\nStatus: ${o.status ?? '5.1.1'}\nRemote-MTA: dns; mail.patients.test\nDiagnostic-Code: smtp; ${o.diag ?? '550 5.1.1 The email account that you tried to reach does not exist'}\n\n--BOUND.1\n${o.third === 'headers' ? 'Content-Description: Undelivered Message Headers\nContent-Type: text/rfc822-headers' : 'Content-Description: Undelivered Message\nContent-Type: message/rfc822'}\n\nReturn-Path: <${CARE()}>\nFrom: Clinic <${CARE()}>\nTo: ${o.to}\nSubject: reminder\nMessage-ID: ${o.original}\nContent-Type: text/plain; charset=utf-8\n\n${o.third === 'headers' ? '' : 'the original text\n'}\n--BOUND.1--\n`;

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  c = await makeClinic('inbox', () => base); smile = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  smtp = new SMTPServer({ disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true, logger: false,
    onData(stream, session, cb) { const parts: Buffer[] = []; stream.on('data', (d) => parts.push(d)); stream.on('end', async () => { const mail = await simpleParser(Buffer.concat(parts)); for (const r of session.envelope.rcptTo) sentMail.push({ to: r.address, mail }); cb(); }); } });
  await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', () => ok())); smtpPort = (smtp.server.address() as AddressInfo).port;
  imap = new FakeImap('clinic-mailbox', IMAP_PASS); await imap.listen();
  const set = await c.api(c.it, 'PUT', '/api/messaging/settings', { per_minute: 120, daily_limit: 20000, email: { on: true, host: '127.0.0.1', port: smtpPort, security: 'none', user: '', from_name: 'Inbox Test Clinic', from_addr: CARE() } }); assert.equal(set.status, 200, set.txt);
});
after(async () => { await imap.close(); await new Promise((ok) => smtp.close(() => ok(null))); await app.close(); await pool.end(); });

test('mailbox settings: IT only, off at the start, the password is stored encrypted and never returned, the connection test answers in plain words', async () => {
  const first = await c.api(c.it, 'GET', '/api/messaging/inbox/settings'); assert.equal(first.status, 200, first.txt); assert.equal(first.data.on, false); assert.equal(first.data.password_set, false); assert.equal(first.data.mark_seen, false); assert.equal(first.data.started, false);
  for (const who of [c.reception, c.viewer, 'manager@smilepoint.test']) { assert.equal((await c.api(who, 'GET', '/api/messaging/inbox/settings')).status, 403, `${who} must not read the mailbox settings`); assert.equal((await c.api(who, 'PUT', '/api/messaging/inbox/settings', { on: true })).status, 403); assert.equal((await c.api(who, 'POST', '/api/messaging/inbox/test')).status, 403); }
  assert.deepEqual(await runInboxOnce({ orgId: c.orgId, force: true }), { visited: 0, messages: 0, automatic: 0, bounces: 0, errors: 0 }, 'nothing is read while it is off');
  const noPass = await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { on: true, host: '127.0.0.1', port: imap.port, security: 'none', user: 'clinic-mailbox' }); assert.equal(noPass.status, 400); assert.match(noPass.data.message, /before switching the inbox on/);
  const saved = await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { on: false, host: '127.0.0.1', port: imap.port, security: 'none', user: 'clinic-mailbox', password: 'wrong-' + IMAP_PASS, per_round: 3 }); assert.equal(saved.status, 200, saved.txt);
  assert.equal(saved.data.password_set, true); assert.ok(!JSON.stringify(saved.data).includes(IMAP_PASS), 'the password is never sent back');
  const bad = await c.api(c.it, 'POST', '/api/messaging/inbox/test'); assert.equal(bad.status, 201); assert.equal(bad.data.ok, false); assert.equal(bad.data.error, 'The mail server refused the user name or the password of the mailbox');
  await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { password: IMAP_PASS, port: 1 }); const dead = await c.api(c.it, 'POST', '/api/messaging/inbox/test'); assert.equal(dead.data.ok, false); assert.match(dead.data.error, /Could not reach the mail server 127\.0\.0\.1:1 to read the mailbox/);
  imap.add(plain({ from: 'old1@patients.test', body: 'mail from before the inbox was switched on' })); imap.add(plain({ from: 'old2@patients.test', body: 'also old' }));
  const on = await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { on: true, port: imap.port }); assert.equal(on.status, 200, on.txt); assert.equal(on.data.on, true);
  const good = await c.api(c.it, 'POST', '/api/messaging/inbox/test'); assert.deepEqual(good.data, { ok: true, messages: 2 });
  const [row] = await c.sql((q) => q('select secret, config from msg_inbox_settings')); assert.ok(row.secret && !row.secret.includes(IMAP_PASS) && !JSON.stringify(row.config).includes(IMAP_PASS), 'encrypted in the database');
  const aud = await c.sql((q) => q(`select summary from audit_log where entity = 'inbox_settings' order by id`)); assert.ok(aud.length >= 4); assert.ok(aud.every((a: any) => !a.summary.includes(IMAP_PASS)), 'the audit log has no password'); assert.ok(aud.some((a: any) => /password replaced/.test(a.summary)) && aud.some((a: any) => /connection test failed/.test(a.summary)) && aud.some((a: any) => /connection test passed/.test(a.summary)));
  assert.equal((await tx({ orgId: smile } as any, (q) => q('select 1 from msg_inbox_settings where org_id = $1', [c.orgId]))).length, 0, 'another clinic cannot see the settings');
});

test('the first visit takes nothing old; after that each new message is fetched once, without its attachments, and the mailbox is left as it was', async () => {
  assert.deepEqual(await visit(), { visited: 1, messages: 0, automatic: 0, bounces: 0, errors: 0 }); assert.equal((await inbound()).length, 0, 'mail from before the switch stays in the mailbox only');
  assert.equal((await c.api(c.it, 'GET', '/api/messaging/inbox/settings')).data.started, true);
  assert.equal((await runInboxOnce({ orgId: c.orgId })).visited, 0, 'not again before the interval has passed');
  const a = await c.patient({ name: `ريم الرد ${c.stamp.slice(-5)}` }), b = await c.patient(), shared1 = await c.patient({ email: `family-${c.stamp}@patients.test` }), shared2 = await c.patient({ email: `family-${c.stamp}@patients.test` });
  const outA = await sendTo(a.id), outS = await sendTo(shared2.id);
  const before = imap.commands.length, dup = mid();
  imap.add(`From: "Reem (work)" <reem.work@office.example>\nTo: ${CARE()}\nSubject: =?UTF-8?B?${Buffer.from('رد: ميعادك').toString('base64')}?=\nMessage-ID: ${mid()}\nIn-Reply-To: ${outA.provider_id}\nReferences: ${outA.provider_id}\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="mix"\n\n--mix\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: base64\n\n${Buffer.from('تمام، هاجي في الميعاد.\n\nOn Sat, 5 Dec 2026, Clinic wrote:\n> بنفكرك بميعادك بكرة الساعة 12.\n').toString('base64')}\n--mix\nContent-Type: application/pdf; name="old-xray.pdf"\nContent-Disposition: attachment; filename="old-xray.pdf"\nContent-Transfer-Encoding: base64\n\n${'QUJD'.repeat(502)}\n--mix--\n`);
  imap.add(plain({ from: b.email!, body: 'Can I come an hour later?', subject: 'Appointment' }));
  imap.add(`From: ${shared1.email}\nTo: ${CARE()}\nSubject: =?windows-1256?Q?=E3=E6=DA=CF?=\nMessage-ID: ${mid()}\nMIME-Version: 1.0\nContent-Type: text/plain; charset=windows-1256\nContent-Transfer-Encoding: quoted-printable\n\n=E3=D1=CD=C8=C7=A1 =E3=E3=DF=E4 =C3=CC=ED =C8=DF=D1=C9=BF\n`);
  imap.add(plain({ from: `stranger-${c.stamp}@nowhere.example`, body: 'Do you take new patients?', subject: 'Question' }));
  imap.add(plain({ from: b.email!, subject: 'Automatic reply: Appointment', body: 'I am out of the office until Monday.', extra: 'Auto-Submitted: auto-replied\n' }));
  imap.add(`From: ${b.email}\nTo: ${CARE()}\nSubject: html only\nMessage-ID: ${mid()}\nMIME-Version: 1.0\nContent-Type: text/html; charset=utf-8\n\n<html><body><p>See you <b>tomorrow</b></p><p>Thanks &amp; regards</p></body></html>\n`);
  imap.add(plain({ from: b.email!, body: 'the same message delivered twice', id: dup })); imap.add(plain({ from: b.email!, body: 'the same message delivered twice', id: dup }));
  imap.add(plain({ from: CARE(), body: 'a copy of our own mail in the same mailbox' }));
  const flagsBefore = imap.messages.map((m) => [...m.flags].join());
  const r1 = await visit(); assert.equal(r1.messages + r1.automatic, 3, 'at most three per round, as set'); let total = r1.messages + r1.automatic;
  for (let i = 0; i < 4; i++) { const r = await visit(); total += r.messages + r.automatic; }
  assert.equal(total, 7, 'seven messages kept: six from people, one automatic; the duplicate and our own copy are not');
  const all = await inbound(`channel = 'email'`), by = (f: (x: any) => boolean) => all.filter(f); assert.equal(all.length, 7);
  const reply = by((x) => x.from_addr === 'reem.work@office.example')[0]; assert.equal(reply.patient_id, a.id, 'matched by the message it answers, not by the address'); assert.equal(reply.outbox_id, outA.id); assert.equal(reply.subject, 'رد: ميعادك'); assert.equal(reply.from_name, 'Reem (work)');
  assert.equal(reply.body, 'تمام، هاجي في الميعاد.', 'only the patient\'s own words, without the quoted copy of our message'); assert.deepEqual(reply.attachments.map((x: any) => ({ name: x.name, size: x.size })), [{ name: 'old-xray.pdf', size: 2008 }]); assert.equal(reply.attachments[0].part, '2', 'the part number is kept, so the file can be fetched later on demand'); assert.equal(reply.read_at, null);
  const later = by((x) => x.body === 'Can I come an hour later?')[0]; assert.equal(later.patient_id, b.id, 'matched by the sender\'s address'); assert.equal(later.kind, 'message');
  const fam = by((x) => x.from_addr === shared1.email)[0]; assert.equal(fam.patient_id, shared2.id, 'two files share the address: the one we wrote to last'); assert.equal(fam.body, 'مرحبا، ممكن أجي بكرة؟', 'Arabic in an older encoding is read'); assert.equal(fam.subject, 'موعد'); void outS;
  const stranger = by((x) => x.from_addr.startsWith('stranger-'))[0]; assert.equal(stranger.patient_id, null, 'an unknown sender waits for a person to link it');
  const auto = by((x) => x.kind === 'auto')[0]; assert.equal(auto.patient_id, b.id); assert.ok(auto.read_at, 'an automatic reply does not count as unread');
  assert.equal(by((x) => x.subject === 'html only')[0].body, 'See you tomorrow\nThanks & regards'); assert.equal(by((x) => x.body === 'the same message delivered twice').length, 1); assert.equal(by((x) => x.from_addr === CARE()).length, 0);
  const hist = await c.sql((q) => q(`select direction, kind, channel, body from message_log where patient_id = $1 and direction = 'in'`, [a.id])); assert.equal(hist.length, 1, 'the reply is in the patient\'s communication history'); assert.match(hist[0].body, /هاجي في الميعاد/);
  // what the client asked the mail server for
  const asked = imap.commands.slice(before); assert.ok(asked.some((x) => x.startsWith('EXAMINE')), 'opened read only'); assert.ok(!asked.some((x) => x.startsWith('SELECT') || /STORE|EXPUNGE|DELETE|COPY|MOVE/.test(x)), 'nothing is changed or deleted in the mailbox');
  assert.ok(!asked.some((x) => /BODY(\.PEEK)?\[(2|TEXT|)\]/.test(x)), 'the attachment and the whole message are never fetched'); assert.ok(asked.every((x) => !/FETCH/.test(x) || /^UID FETCH/.test(x)));
  assert.deepEqual(imap.messages.slice(0, flagsBefore.length).map((m) => [...m.flags].join()), flagsBefore, 'no message was marked as read');
  assert.equal((await visit()).messages, 0, 'nothing is taken twice');
  // IT may choose that fetched mail is marked as read in the mailbox; only then is it
  await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { mark_seen: true }); const uid = imap.add(plain({ from: b.email!, body: 'one more' })); const mark = imap.commands.length;
  assert.equal((await visit()).messages, 1); assert.ok(imap.messages.find((m) => m.uid === uid)!.flags.has('\\Seen')); assert.ok(imap.commands.slice(mark).some((x) => /^UID STORE/.test(x))); assert.equal(imap.messages.filter((m) => m.flags.has('\\Seen')).length, 1);
  await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { mark_seen: false });
  // the mail server rebuilt the mailbox (new validity number): start again from new mail, import nothing old
  imap.uidValidity += 1; const count = (await inbound()).length; assert.equal((await visit()).messages, 0); imap.add(plain({ from: b.email!, body: 'after the rebuild' })); assert.equal((await visit()).messages, 1); assert.equal((await inbound()).length, count + 1);
  // a wrong password later is kept as a plain sentence for IT, and reading goes on when it is corrected
  imap.pass = 'changed-' + IMAP_PASS; const fail = await visit(); assert.equal(fail.errors, 1); assert.equal((await c.api(c.it, 'GET', '/api/messaging/inbox/settings')).data.last_error, 'The mail server refused the user name or the password of the mailbox'); imap.pass = IMAP_PASS;
  assert.equal((await visit()).errors, 0); assert.equal((await c.api(c.it, 'GET', '/api/messaging/inbox/settings')).data.last_error, null);
});

test('delivery failures: the standard report and the older free text kinds mark our message as failed with the reason and flag the address; a delay does neither', async () => {
  const mk = async () => { const p = await c.patient(); return { p, o: await sendTo(p.id) }; };
  const postfix = await mk(), exchange = await mk(), exim = await mk(), qmail = await mk(), slow = await mk(), fine = await mk();
  imap.add(dsn({ to: postfix.p.email!, original: postfix.o.provider_id }));
  imap.add(dsn({ to: exchange.p.email!, original: exchange.o.provider_id, status: '5.1.10', diag: '550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found by SMTP address lookup', third: 'headers' }));
  imap.add(`From: Mail Delivery System <Mailer-Daemon@mx.example>\nTo: ${CARE()}\nSubject: Mail delivery failed: returning message to sender\nMessage-ID: ${mid()}\nX-Failed-Recipients: ${exim.p.email}\nAuto-Submitted: auto-replied\nContent-Type: text/plain; charset=us-ascii\n\nThis message was created automatically by mail delivery software.\n\nA message that you sent could not be delivered to one or more of its\nrecipients. This is a permanent error. The following address(es) failed:\n\n  ${exim.p.email}\n    host mx.patients.test [192.0.2.10]\n    SMTP error from remote mail server after RCPT TO:<${exim.p.email}>:\n    550 5.1.1 <${exim.p.email}>: Recipient address rejected: User unknown\n`);
  imap.add(`From: MAILER-DAEMON@mail.example\nTo: ${CARE()}\nSubject: failure notice\nMessage-ID: ${mid()}\nContent-Type: text/plain; charset=us-ascii\n\nHi. This is the qmail-send program at mail.example.\nI'm afraid I wasn't able to deliver your message to the following addresses.\nThis is a permanent error; I've given up. Sorry it didn't work out.\n\n<${qmail.p.email}>:\nSorry, no mailbox here by that name. (#5.1.1)\n\n--- Below this line is a copy of the message.\n\nReturn-Path: <${CARE()}>\nMessage-ID: ${qmail.o.provider_id}\nSubject: reminder\n`);
  imap.add(dsn({ to: slow.p.email!, original: slow.o.provider_id, action: 'delayed', status: '4.4.1', diag: '421 4.4.1 connection timed out, will keep trying' }));
  imap.add(dsn({ to: fine.p.email!, original: fine.o.provider_id, action: 'delivered', status: '2.0.0', diag: '250 2.0.0 OK delivered' }));
  imap.add(dsn({ to: `nobody-${c.stamp}@patients.test`, original: '<not-ours@elsewhere.example>' }));
  let bounces = 0; for (let i = 0; i < 5; i++) bounces += (await visit()).bounces; assert.equal(bounces, 6, 'six failure reports (the "delivered" report is not one)');
  const state = async (x: any) => ({ o: (await c.sql((q) => q('select state, reason from msg_outbox where id = $1', [x.o.id])))[0], p: (await c.sql((q) => q('select email_bad, email_bad_reason from patients where id = $1', [x.p.id])))[0] });
  for (const [x, code] of [[postfix, '5.1.1'], [exchange, '5.1.10'], [exim, '5.1.1'], [qmail, '5.1.1']] as const) {
    const s = await state(x); assert.equal(s.o.state, 'failed'); assert.match(s.o.reason, /The mail came back: the address .* was refused/); assert.ok(s.o.reason.includes(code), `${code} in "${s.o.reason}"`); assert.equal(s.p.email_bad, true); assert.ok(s.p.email_bad_reason.includes(code));
  }
  const d = await state(slow); assert.equal(d.o.state, 'sent', 'a delay is not a failure'); assert.match(d.o.reason, /reports a delay and is still trying \(4\.4\.1/); assert.equal(d.p.email_bad, false);
  const ok = await state(fine); assert.equal(ok.o.state, 'sent'); assert.equal(ok.o.reason, null); assert.equal(ok.p.email_bad, false);
  const kept = await inbound(`kind = 'bounce'`); assert.equal(kept.length, 6); assert.ok(kept.every((x: any) => x.read_at), 'failure reports are not unread mail'); assert.equal(kept.filter((x: any) => x.outbox_id).length, 5); assert.equal(kept.find((x: any) => x.to_addr?.startsWith('nobody-')).patient_id, null);
  assert.equal((await inbound(`kind = 'auto' and from_addr like 'mailer-daemon%'`)).length, 1, 'the "delivered" report is kept as an automatic message, nothing more');
  // the flag refuses the next send in a sentence, for a person and for the reminder list, until the address is corrected or confirmed
  const again = await c.api(c.reception, 'POST', '/api/messages/send', { patient_id: postfix.p.id, channel: 'email', text: 'hello again', purpose: 'free_text' }); assert.equal(again.status, 400); assert.equal(again.data.message, BAD_ADDRESS);
  const view = await c.api(c.reception, 'GET', `/api/patients/${postfix.p.id}/channels`); assert.equal(view.data.email_bad, true); assert.match(view.data.email_bad_reason, /5\.1\.1/);
  assert.equal((await c.api(c.viewer, 'POST', `/api/patients/${postfix.p.id}/messaging-profile`, { email_ok: true })).status, 403);
  const cleared = await c.api(c.reception, 'POST', `/api/patients/${postfix.p.id}/messaging-profile`, { email_ok: true }); assert.equal(cleared.status, 201); assert.equal(cleared.data.email_bad, false);
  assert.equal((await c.api(c.reception, 'POST', '/api/messages/send', { patient_id: postfix.p.id, channel: 'email', text: 'hello again', purpose: 'free_text' })).status, 201);
  const aud = await c.sql((q) => q(`select action, summary from audit_log where entity_id = $1 or entity_id = $2 order by id`, [postfix.p.id, postfix.o.id])); assert.ok(aud.some((x: any) => x.action === 'send_failed' && /came back/.test(x.summary)) && aud.some((x: any) => /flagged as not deliverable/.test(x.summary)) && aud.some((x: any) => /marked as correct again/.test(x.summary)));
  // reading the report itself, without a mail server: what counts as a failure and what does not
  const h = { from: 'mailer-daemon@mx.example', subject: 'Undelivered Mail Returned to Sender', contentType: 'multipart/report; report-type="delivery-status"', failedRecipients: '', autoSubmitted: 'auto-replied' };
  const two = readBounce(h, 'Reporting-MTA: dns; mx.example\n\nFinal-Recipient: rfc822; a@x.test\nAction: failed\nStatus: 5.2.2\nDiagnostic-Code: smtp; 552 5.2.2 Mailbox\n full\n\nFinal-Recipient: rfc822; b@x.test\nAction: delayed\nStatus: 4.2.0\n', 'Message-ID: <orig@clinic.test>\n', '')!;
  assert.equal(two.permanent, true); assert.deepEqual(two.recipients.map((r) => r.address), ['a@x.test']); assert.equal(two.original_id, '<orig@clinic.test>'); assert.equal(two.reason, '5.2.2 552 5.2.2 Mailbox full');
  assert.equal(readBounce({ ...h, contentType: 'text/plain', from: 'friend@patients.test', subject: 'Undelivered parcel, can you help?' }, '', '', 'My parcel at 550 Main Street was not delivered.'), null, 'a person writing about something undelivered is not a failure report');
  assert.equal(ownWords('Thanks!\n\n-----Original Message-----\nFrom: clinic\nold text'), 'Thanks!'); assert.equal(ownWords('شكراً\n\nفي السبت كتب العيادة:\n> النص القديم'), 'شكراً');
});

test('the inbox screen: conversations per patient, unread count, mark as read, assign, reply through the outbox, link unknown mail; permissions and the clinic wall hold', async () => {
  const p = await c.patient({ name: `منار المحادثة ${c.stamp.slice(-5)}` }), out = await sendTo(p.id, 'ميعادك بكرة الساعة 3.');
  await new Promise((ok) => setTimeout(ok, 1100));   // the stand in mailbox keeps arrival times in whole seconds: let the reply arrive in a later second than our message
  imap.add(`From: ${p.email}\nTo: ${CARE()}\nSubject: Re: ميعادك\nMessage-ID: ${mid()}\nIn-Reply-To: ${out.provider_id}\nContent-Type: text/plain; charset=utf-8\n\nممكن نخليها الساعة 5؟\n`.replace('Subject: Re: ميعادك', `Subject: =?UTF-8?B?${Buffer.from('Re: ميعادك').toString('base64')}?=`));
  const unknownFrom = `new-address-${c.stamp}@patients.test`; imap.add(plain({ from: unknownFrom, subject: 'From my other mail', body: 'This is Manar, writing from my other address.' }));
  for (let i = 0; i < 3; i++) await visit();
  // WhatsApp replies that the webhook stores (only when the owner switched that channel on) show in the same inbox; nothing here needs WhatsApp to be on
  await c.sql((q) => q(`insert into msg_inbound(org_id, patient_id, channel, from_addr, body, provider_id) values ($1,$2,'whatsapp','201100000009','تمام شكراً','wamid.inbox-test')`, [c.orgId, p.id]));
  const cnt = await c.api(c.reception, 'GET', '/api/messaging/inbox/count'); assert.equal(cnt.status, 200, cnt.txt); assert.ok(cnt.data.unread >= 2); assert.ok(cnt.data.unmatched >= 1);
  const badgeBefore = (await c.api(c.reception, 'GET', '/api/badges')).data.crm; assert.ok(badgeBefore >= 2, 'the unread count shows on the CRM menu item');
  const th = await c.api(c.reception, 'GET', `/api/messaging/inbox/threads?q=${encodeURIComponent(p.name)}`); assert.equal(th.status, 200, th.txt); assert.equal(th.data.rows.length, 1);
  const t = th.data.rows[0]; assert.equal(t.patient_id, p.id); assert.equal(t.unread, 2); assert.equal(t.total, 2); assert.equal(t.last_body, 'تمام شكراً'); assert.equal(t.channel, 'whatsapp'); assert.equal(t.assigned_to, null);
  assert.equal((await c.api(c.reception, 'GET', '/api/messaging/inbox/threads?filter=unread')).data.rows.some((x: any) => x.patient_id === p.id), true);
  const one = await c.api(c.reception, 'GET', `/api/messaging/inbox/thread/${p.id}`); assert.equal(one.status, 200, one.txt);
  assert.deepEqual(one.data.messages.map((m: any) => [m.direction, m.channel]), [['out', 'email'], ['in', 'email'], ['in', 'whatsapp']], 'what we sent and what came back, oldest first'); assert.equal(one.data.messages[1].body, 'ممكن نخليها الساعة 5؟'); assert.equal(one.data.last_subject, 'Re: ميعادك');
  // reply from the system: it goes through the outbox like every other message
  const re = await c.api(c.reception, 'POST', '/api/messages/send', { patient_id: p.id, channel: 'email', text: 'تمام، الساعة 5 مناسبة.', purpose: 'free_text', subject: 'Re: ميعادك' }); assert.equal(re.status, 201, re.txt); await drain();
  const got = sentMail.filter((m) => m.to === p.email).pop()!; assert.equal(got.mail.subject, 'Re: ميعادك'); assert.match(got.mail.text!, /الساعة 5 مناسبة/);
  // mark as read, then as unread again
  assert.equal((await c.api(c.viewer, 'POST', `/api/messaging/inbox/thread/${p.id}/read`)).status, 403);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/thread/${p.id}/read`)).data.changed, 2); assert.equal((await c.api(c.reception, 'GET', '/api/badges')).data.crm, badgeBefore - 2);
  assert.equal((await c.api(c.reception, 'GET', '/api/messaging/inbox/threads?filter=unread')).data.rows.some((x: any) => x.patient_id === p.id), false);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/thread/${p.id}/read`, { unread: true })).data.changed, 1); assert.equal((await c.api(c.reception, 'GET', `/api/messaging/inbox/threads?q=${encodeURIComponent(p.name)}`)).data.rows[0].unread, 1);
  // assign
  const users = await c.api(c.reception, 'GET', '/api/messaging/inbox/users'); assert.deepEqual(users.data.map((u: any) => u.name).sort(), ['Test IT', 'Test Reception'], 'people who may send messages; the viewer is not one');
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/thread/${p.id}/assign`, { user_id: '00000000-0000-0000-0000-000000000000' })).status, 400);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/thread/${p.id}/assign`, { user_id: c.itId })).status, 201);
  assert.equal((await c.api(c.it, 'GET', '/api/messaging/inbox/threads?filter=mine')).data.rows.some((x: any) => x.patient_id === p.id && x.assigned_name === 'Test IT'), true); assert.equal((await c.api(c.reception, 'GET', '/api/messaging/inbox/threads?filter=mine')).data.rows.some((x: any) => x.patient_id === p.id), false);
  // unknown mail: a person links it to the patient; from then on it is part of the conversation and of the patient's history
  const un = await c.api(c.reception, 'GET', '/api/messaging/inbox/unmatched'); const lost = un.data.find((x: any) => x.from_addr === unknownFrom); assert.ok(lost, 'the unknown sender is listed'); assert.equal(lost.subject, 'From my other mail');
  assert.equal((await c.api(c.viewer, 'POST', `/api/messaging/inbox/${lost.id}/link`, { patient_id: p.id })).status, 403); assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${lost.id}/link`, { patient_id: '00000000-0000-0000-0000-000000000000' })).status, 404);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${lost.id}/link`, { patient_id: p.id })).status, 201); assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${lost.id}/link`, { patient_id: p.id })).status, 400, 'only once');
  assert.equal((await c.api(c.reception, 'GET', `/api/messaging/inbox/thread/${p.id}`)).data.messages.filter((m: any) => m.direction === 'in').length, 3); assert.equal((await c.sql((q) => q(`select 1 from message_log where patient_id = $1 and direction = 'in' and channel = 'email'`, [p.id]))).length, 2);
  assert.equal((await c.api(c.reception, 'GET', '/api/messaging/inbox/unmatched')).data.some((x: any) => x.id === lost.id), false);
  // who may see it
  for (const path of ['/api/messaging/inbox/count', '/api/messaging/inbox/threads', `/api/messaging/inbox/thread/${p.id}`, '/api/messaging/inbox/unmatched', '/api/messaging/inbox/users']) assert.equal((await c.api(c.viewer, 'GET', path)).status, 403, `viewer on ${path}`);
  assert.equal((await c.api(null, 'GET', '/api/messaging/inbox/threads')).status, 401);
  // another clinic: none of this exists for it
  const other = 'it@smilepoint.test'; assert.equal((await c.api(other, 'GET', `/api/messaging/inbox/thread/${p.id}`)).status, 404); assert.equal((await c.api(other, 'GET', `/api/messaging/inbox/threads?q=${encodeURIComponent(p.name)}`)).data.rows.length, 0);
  assert.equal((await c.api(other, 'GET', '/api/messaging/inbox/unmatched')).data.some((x: any) => String(x.from_addr).includes(c.stamp)), false); assert.equal((await c.api(other, 'POST', `/api/messaging/inbox/thread/${p.id}/read`)).status, 404);
  assert.equal((await tx({ orgId: smile } as any, (q) => q('select count(*)::int as n from msg_inbound where org_id = $1', [c.orgId])))[0].n, 0, 'the database wall on msg_inbound');
});
