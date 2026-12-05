/**
 * Tests for the automatic messages on a timer. Nothing reaches the outside network: a mail server runs inside the test.
 * The scheduler is called with a clock the test moves (`runAutoOnce({ now })`), so "24 hours before" is tested without waiting.
 * The file has a clinic of its own (see ownclinic.ts), because it switches messaging on and other test files run at the same time.
 * Each test lives on its own dates, months apart, so one test's appointments are never due in another.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { simpleParser, ParsedMail } from 'mailparser';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { runOutboxOnce } from '../modules/messaging';
import { BAD_ADDRESS, lastAllowedBefore, nextAllowed, previewRule, runAutoOnce, wallTime } from '../modules/automsg';
import { OwnClinic, makeClinic } from './ownclinic';

let app: any, base = '', c: OwnClinic, smtp: SMTPServer, smtpPort = 0, smile = '';
const mails: { to: string; mail: ParsedMail }[] = [];
const TZ = 'Africa/Cairo', H = 3600000, MIN = 60000;
/** A moment by the clinic's clock. */
const at = (y: number, m: number, d: number, hm: string) => wallTime(TZ, y, m, d, hm);
const run = (now: Date, only?: any) => runAutoOnce({ orgId: c.orgId, now, only });
const outboxOf = (ref: string) => c.sql((q) => q(`select o.*, l.rule, l.at as decided_at from msg_outbox o join msg_auto_log l on l.outbox_id = o.id where o.ref_id = $1 order by o.created_at`, [ref]));
const linesOf = (ref: string) => c.sql((q) => q('select rule, state, reason, at, key from msg_auto_log where ref_id = $1 order by at, rule', [ref]));
const rule = async (kind: string, body: any) => { const r = await c.api(c.it, 'PUT', `/api/messaging/auto/${kind}`, body); assert.equal(r.status, 200, r.txt); return r.data; };

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  c = await makeClinic('auto', () => base);
  smile = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  smtp = new SMTPServer({ disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true, logger: false,
    onData(stream, session, cb) { const parts: Buffer[] = []; stream.on('data', (d) => parts.push(d)); stream.on('end', async () => { const mail = await simpleParser(Buffer.concat(parts)); for (const r of session.envelope.rcptTo) mails.push({ to: r.address, mail }); cb(); }); } });
  await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', () => ok())); smtpPort = (smtp.server.address() as AddressInfo).port;
});
after(async () => { await new Promise((ok) => smtp.close(() => ok(null))); await app.close(); await pool.end(); });

test('the clinic clock: sending hours move a reminder back to the evening before, and a later message forward to the morning', () => {
  assert.equal(at(2031, 5, 12, '10:00').toISOString(), '2031-05-12T07:00:00.000Z', 'summer time in Cairo'); assert.equal(at(2031, 1, 12, '10:00').toISOString(), '2031-01-12T08:00:00.000Z', 'winter time in Cairo');
  const inside = at(2031, 5, 12, '14:30'); assert.equal(+lastAllowedBefore(TZ, inside, '09:00', '21:00'), +inside); assert.equal(+nextAllowed(TZ, inside, '09:00', '21:00'), +inside);
  assert.equal(+lastAllowedBefore(TZ, at(2031, 5, 13, '07:00'), '09:00', '21:00'), +at(2031, 5, 12, '21:00'), 'early morning goes back to the evening before');
  assert.equal(+lastAllowedBefore(TZ, at(2031, 5, 13, '23:10'), '09:00', '21:00'), +at(2031, 5, 13, '21:00'), 'late evening goes back to closing time');
  assert.equal(+nextAllowed(TZ, at(2031, 5, 13, '23:10'), '09:00', '21:00'), +at(2031, 5, 14, '09:00')); assert.equal(+nextAllowed(TZ, at(2031, 5, 13, '03:00'), '09:00', '21:00'), +at(2031, 5, 13, '09:00'));
  assert.equal(+lastAllowedBefore(TZ, at(2031, 5, 13, '21:00'), '09:00', '21:00'), +at(2031, 5, 13, '21:00'), 'closing time itself is allowed');
});

test('rules: all off by default, only IT and managers change them, a rule cannot be switched on before a channel works, WhatsApp cannot be chosen while it is off', async () => {
  const first = await c.api(c.it, 'GET', '/api/messaging/auto'); assert.equal(first.status, 200, first.txt);
  assert.deepEqual(first.data.rules.map((r: any) => r.kind), ['reminder_1', 'reminder_2', 'after_visit', 'recall', 'birthday', 'balance']); assert.ok(first.data.rules.every((r: any) => r.is_on === false), 'every rule is off until someone switches it on');
  assert.deepEqual(first.data.rules.map((r: any) => r.amount), [24, 2, 2, 6, 0, 30]); assert.ok(first.data.rules.every((r: any) => r.send_from === '09:00' && r.send_to === '21:00' && r.channel === 'email'));
  assert.deepEqual(first.data.channels, { email: false, whatsapp: false });
  for (const who of [c.reception, c.viewer, 'reception@smilepoint.test', 'viewer@smilepoint.test']) { assert.equal((await c.api(who, 'GET', '/api/messaging/auto')).status, 403, `${who} must not read the rules`); assert.equal((await c.api(who, 'PUT', '/api/messaging/auto/reminder_1', { is_on: true })).status, 403); assert.equal((await c.api(who, 'POST', '/api/messaging/auto/reminder_1/preview', {})).status, 403); }
  assert.equal((await c.api('manager@smilepoint.test', 'GET', '/api/messaging/auto')).status, 200, 'a manager may see and switch the rules');
  assert.equal((await c.api(null, 'GET', '/api/messaging/auto')).status, 401);
  const early = await c.api(c.it, 'PUT', '/api/messaging/auto/reminder_1', { is_on: true }); assert.equal(early.status, 400); assert.match(early.data.message, /Email sending is not set up/);
  assert.equal((await run(new Date())).queued, 0, 'nothing is sent while every rule is off');
  // IT sets up email (the stand in mail server of this test). WhatsApp stays off.
  const set = await c.api(c.it, 'PUT', '/api/messaging/settings', { per_minute: 120, daily_limit: 20000, email: { on: true, host: '127.0.0.1', port: smtpPort, security: 'none', user: '', from_name: 'Auto Test Clinic', from_addr: `care@auto-${c.stamp}.test` } }); assert.equal(set.status, 200, set.txt); assert.equal(set.data.whatsapp.on, false);
  const wa = await c.api(c.it, 'PUT', '/api/messaging/auto/reminder_1', { channel: 'whatsapp' }); assert.equal(wa.status, 400); assert.match(wa.data.message, /WhatsApp sending from the system is switched off/);
  for (const bad of [{ send_from: '21:00', send_to: '09:00' }, { send_from: '9', send_to: '21:00' }, { amount: 0 }, { amount: 500 }, { lang: 'fr' }, { template_ar: '00000000-0000-0000-0000-000000000000' }]) assert.equal((await c.api(c.it, 'PUT', '/api/messaging/auto/reminder_1', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await c.api(c.it, 'PUT', '/api/messaging/auto/nonsense', { is_on: true })).status, 400);
  const on = await rule('reminder_1', { is_on: true }); assert.equal(on.is_on, true); assert.equal(on.amount, 24); assert.ok(on.switched_on_at);
  const again = await c.api(c.it, 'GET', '/api/messaging/auto'); assert.equal(again.data.rules.filter((r: any) => r.is_on).length, 1); assert.equal(again.data.channels.email, true); assert.equal(again.data.channels.whatsapp, false);
  const [aud] = await c.sql((q) => q(`select summary from audit_log where entity = 'automatic_message_rule' order by id desc limit 1`)); assert.match(aud.summary, /reminder_1: ON, email, 24 hours before, sending hours 09:00 to 21:00/);
  // the wall: another clinic sees nothing of this one, and its own rules are untouched
  assert.equal((await tx({ orgId: smile } as any, (q) => q('select 1 from msg_auto_rules where org_id = $1', [c.orgId]))).length, 0);
  assert.ok((await c.api('it@smilepoint.test', 'GET', '/api/messaging/auto')).data.rules.every((r: any) => !r.is_on));
});

test('a reminder is created exactly once: not before it is due, not again on later rounds, and not twice when two rounds run at the same moment', async () => {
  const p = await c.patient(), a1 = await c.appointment(p.id, at(2031, 3, 11, '14:00'));
  assert.deepEqual(await run(at(2031, 3, 10, '13:59')), { queued: 0, skipped: 0 }); assert.equal((await outboxOf(a1)).length, 0, 'one minute early: nothing');
  assert.deepEqual(await run(at(2031, 3, 10, '14:00')), { queued: 1, skipped: 0 });
  const [o] = await outboxOf(a1); assert.equal(o.channel, 'email'); assert.equal(o.purpose, 'reminder'); assert.equal(o.state, 'queued'); assert.equal(o.patient_id, p.id); assert.equal(o.to_addr, p.email); assert.equal(o.created_by, null, 'nobody pressed a button');
  assert.match(o.body, /11\/03\/2031/); assert.match(o.body, /14:00/); assert.match(o.body, /الثلاثاء/, 'the day of the week in Arabic for a patient with an Arabic name'); assert.match(o.subject, /تذكير بميعادك/);
  for (const t of [at(2031, 3, 10, '14:00'), at(2031, 3, 10, '14:01'), at(2031, 3, 10, '20:00'), at(2031, 3, 11, '10:00')]) assert.deepEqual(await run(t), { queued: 0, skipped: 0 });   // later rounds, also "after a restart": the line in the database is what counts
  assert.equal((await outboxOf(a1)).length, 1);
  const p2 = await c.patient(), a2 = await c.appointment(p2.id, at(2031, 3, 11, '16:00')), t = at(2031, 3, 10, '16:00');
  const three = await Promise.all([run(t), run(t), run(t)]); assert.equal(three.reduce((s, r) => s + r.queued, 0), 1, 'three rounds at once create one message'); assert.equal((await outboxOf(a2)).length, 1);
  const [line] = await linesOf(a2); assert.equal(line.state, 'queued'); assert.equal(line.rule, 'reminder_1'); assert.equal(+new Date(line.at), +t);
  const [log] = await c.sql((q) => q(`select kind, ref_id, channel, direction from message_log where outbox_id = $1`, [o.id])); assert.equal(log.kind, 'appointment_reminder', 'the CRM reminder list finds it'); assert.equal(log.ref_id, a1);
});

test('a moved appointment is reminded at its new time; cancelled, finished, deleted and started appointments are not reminded', async () => {
  const p = await c.patient(), moved = await c.appointment(p.id, at(2031, 4, 8, '12:00'));
  await c.sql((q) => q('update appointments set starts_at = $2, ends_at = $3 where id = $1', [moved, at(2031, 4, 9, '12:00'), at(2031, 4, 9, '12:30')]));   // moved a day later before the reminder left
  assert.equal((await run(at(2031, 4, 7, '12:00'))).queued, 0, 'the old time no longer counts'); assert.equal((await run(at(2031, 4, 8, '12:00'))).queued, 1);
  const [m] = await outboxOf(moved); assert.match(m.body, /09\/04\/2031/);
  const p2 = await c.patient(), later = await c.appointment(p2.id, at(2031, 4, 8, '13:00'));
  assert.equal((await run(at(2031, 4, 7, '13:00'))).queued, 1);
  await c.sql((q) => q('update appointments set starts_at = $2, ends_at = $3 where id = $1', [later, at(2031, 4, 8, '17:00'), at(2031, 4, 8, '17:30')]));   // moved after the reminder left: the patient hears the new time
  assert.equal((await run(at(2031, 4, 7, '17:00'))).queued, 1); const two = await outboxOf(later); assert.equal(two.length, 2); assert.match(two[1].body, /17:00/);
  const refs: string[] = [];
  for (const st of ['canceled', 'completed', 'checked_in', 'no_show', 'waiting_list']) refs.push(await c.appointment((await c.patient()).id, at(2031, 4, 8, '15:00'), st));
  const gone = await c.appointment((await c.patient()).id, at(2031, 4, 8, '15:00')); await c.sql((q) => q('update appointments set deleted_at = now() where id = $1', [gone])); refs.push(gone);
  const cancelledLater = await c.appointment((await c.patient()).id, at(2031, 4, 8, '15:30')); await c.sql((q) => q(`update appointments set status = 'canceled' where id = $1`, [cancelledLater])); refs.push(cancelledLater);
  assert.deepEqual(await run(at(2031, 4, 7, '15:30')), { queued: 0, skipped: 0 });
  for (const r of refs) { assert.equal((await outboxOf(r)).length, 0); assert.equal((await linesOf(r)).length, 0); }
});

test('night hours: a reminder that falls in the night leaves at closing time the evening before, never after the appointment', async () => {
  const p = await c.patient(), early = await c.appointment(p.id, at(2031, 5, 13, '07:00'));        // 24 hours before is 07:00, outside 09:00 to 21:00
  assert.equal((await run(at(2031, 5, 11, '20:59'))).queued, 0); assert.equal((await run(at(2031, 5, 11, '21:00'))).queued, 1, '24 hours before is 07:00 on the 12th, outside the hours: the last allowed moment before that is closing time on the 11th');
  const [o] = await outboxOf(early); assert.equal(+new Date(o.decided_at), +at(2031, 5, 11, '21:00')); assert.ok(new Date(o.decided_at) < at(2031, 5, 13, '07:00'));
  const p2 = await c.patient(), eight = await c.appointment(p2.id, at(2031, 5, 14, '08:00'));       // 24 hours before is 08:00 on the 13th: the evening of the 12th
  assert.equal((await run(at(2031, 5, 12, '20:00'))).queued, 0); assert.equal((await run(at(2031, 5, 12, '21:00'))).queued, 1); assert.equal((await outboxOf(eight)).length, 1);
  assert.equal((await run(at(2031, 5, 13, '08:00'))).queued, 0, 'nothing more at the hour it would have been without sending hours');
});

test('late start: after the server was off, appointments that already began get nothing, a reminder still useful goes once, and one whose hours never open again is skipped with the reason', async () => {
  const began = await c.appointment((await c.patient()).id, at(2031, 6, 8, '22:00'));   // began before the first round
  const useful = await c.appointment((await c.patient()).id, at(2031, 6, 9, '18:00')); // its reminder time passed while the server was off
  const tooEarly = await c.appointment((await c.patient()).id, at(2031, 6, 9, '08:30'));// before the sending hours open again
  const first = at(2031, 6, 8, '23:00');                                                // the server comes back at night
  assert.deepEqual(await run(first), { queued: 0, skipped: 1 });
  assert.equal((await linesOf(began)).length, 0, 'no line and no message for an appointment that already began');
  const [skip] = await linesOf(tooEarly); assert.equal(skip.state, 'skipped'); assert.match(skip.reason, /sending hours do not open again before the appointment/); assert.equal((await outboxOf(tooEarly)).length, 0);
  assert.equal((await linesOf(useful)).length, 0, 'at night it waits');
  assert.deepEqual(await run(at(2031, 6, 9, '09:00')), { queued: 1, skipped: 0 }); assert.equal((await outboxOf(useful)).length, 1);
  assert.deepEqual(await run(at(2031, 6, 9, '09:05')), { queued: 0, skipped: 0 });
  const close = await c.appointment((await c.patient()).id, at(2031, 6, 9, '12:10')); assert.deepEqual(await run(at(2031, 6, 9, '12:00')), { queued: 0, skipped: 1 });
  assert.match((await linesOf(close))[0].reason, /Too close to the appointment/);
});

test('who is skipped, and why: no address, opted out, an address that bounced, already sent by a person; each is written down once and nothing is sent', async () => {
  const day = at(2031, 7, 15, '12:00'), due = at(2031, 7, 14, '12:00'), mk = async (over: any, fix?: (id: string) => Promise<any>) => { const p = await c.patient(over); if (fix) await fix(p.id); return { p, ap: await c.appointment(p.id, day) }; };
  const none = await mk({ email: null }), wrong = await mk({ email: 'not-an-address' });
  const out = await mk({}, (id) => c.sql((q) => q('update patients set no_email = true where id = $1', [id])));
  const bad = await mk({}, (id) => c.sql((q) => q(`update patients set email_bad = true, email_bad_reason = '5.1.1 user unknown' where id = $1`, [id])));
  const hand = await mk({}); await c.sql((q) => q(`insert into message_log(org_id, patient_id, ref_id, kind, channel, phone, body, created_by, sent_at) values ($1,$2,$3,'appointment_reminder','whatsapp','+201100000000','sent by reception',$4,$5)`, [c.orgId, hand.p.id, hand.ap, c.receptionId, new Date(+due - H)]));
  const fine = await mk({});
  assert.deepEqual(await run(due), { queued: 1, skipped: 5 });
  const why = async (x: any) => { const [l] = await linesOf(x.ap); assert.equal(l.state, 'skipped'); assert.equal((await outboxOf(x.ap)).length, 0); return l.reason as string; };
  assert.equal(await why(none), 'This patient has no email address'); assert.equal(await why(wrong), 'The email address of this patient is not valid'); assert.equal(await why(out), 'This patient asked not to get emails');
  assert.equal(await why(bad), BAD_ADDRESS); assert.match(await why(hand), /Already sent by a person/); assert.equal((await outboxOf(fine.ap)).length, 1);
  assert.deepEqual(await run(new Date(+due + 5 * MIN)), { queued: 0, skipped: 0 }, 'a skip is decided once');
  // the same refusal for a person who presses the button: the flagged address is refused with a sentence until it is corrected
  const r = await c.api(c.reception, 'POST', '/api/messages/send', { patient_id: bad.p.id, channel: 'email', text: 'hello', purpose: 'free_text' }); assert.equal(r.status, 400); assert.equal(r.data.message, BAD_ADDRESS);
  await c.sql((q) => q(`update patients set email = $2 where id = $1`, [bad.p.id, `fixed-${c.stamp}@patients.test`]));   // staff correct the address: the flag goes by itself
  const [fixed] = await c.sql((q) => q('select email_bad, email_bad_reason from patients where id = $1', [bad.p.id])); assert.equal(fixed.email_bad, false); assert.equal(fixed.email_bad_reason, null);
  assert.equal((await c.api(c.reception, 'POST', '/api/messages/send', { patient_id: bad.p.id, channel: 'email', text: 'hello', purpose: 'free_text' })).status, 201);
});

test('two reminders: both go at their own times; when both are due together only the nearer one goes', async () => {
  await rule('reminder_2', { is_on: true, amount: 2 });
  const normal = await c.appointment((await c.patient()).id, at(2031, 8, 12, '15:00'));
  assert.deepEqual(await run(at(2031, 8, 11, '15:00')), { queued: 1, skipped: 0 }); assert.deepEqual(await run(at(2031, 8, 12, '12:59')), { queued: 0, skipped: 0 }); assert.deepEqual(await run(at(2031, 8, 12, '13:00')), { queued: 1, skipped: 0 });
  const both = await outboxOf(normal); assert.deepEqual(both.map((o: any) => o.rule), ['reminder_1', 'reminder_2']);
  const [l2] = await c.sql((q) => q('select kind from message_log where outbox_id = $1', [both[1].id])); assert.equal(l2.kind, 'appointment_confirmation', 'the second reminder marks the "today" list of the CRM');
  const booked = await c.appointment((await c.patient()).id, at(2031, 8, 13, '15:00'));   // booked late: at 13:30 both reminders are overdue
  assert.deepEqual(await run(at(2031, 8, 13, '13:30')), { queued: 1, skipped: 1 });
  const lines = await linesOf(booked); assert.equal(lines.find((l: any) => l.rule === 'reminder_2').state, 'queued'); assert.equal(lines.find((l: any) => l.rule === 'reminder_1').reason, 'The second reminder covers this appointment');
  await rule('reminder_2', { is_on: false });
});

test('the dry run lists exactly what the scheduler then sends and skips over the same 48 hours', async () => {
  const t0 = at(2031, 9, 8, '10:00'), plan: [number, string, any?][] = [[8, '10:30'], [8, '18:00'], [9, '07:15'], [9, '09:00'], [9, '10:00'], [9, '10:15', { email: null }], [9, '13:00'], [9, '21:30'], [9, '23:45'], [10, '08:00'], [10, '09:59'], [10, '10:00'], [10, '10:01'], [10, '14:00', 'opted'], [10, '20:00'], [11, '07:00'], [11, '12:00']];
  for (const [d, hm, how] of plan) { const p = await c.patient(how && how !== 'opted' ? how : {}); if (how === 'opted') await c.sql((q) => q('update patients set no_email = true where id = $1', [p.id])); await c.appointment(p.id, at(2031, 9, d, hm)); }
  const pv = await c.sql((q) => previewRule(q, c.orgId, 'reminder_1', 48, {}, t0));
  assert.ok(pv.will_send >= 8 && pv.will_skip >= 2, `the plan has both kinds: ${pv.will_send} to send, ${pv.will_skip} to skip`);
  assert.equal((await c.sql((q) => q(`select 1 from msg_auto_log where at >= $1`, [t0]))).length, 0, 'the dry run writes nothing'); assert.equal((await c.sql((q) => q(`select 1 from msg_outbox where created_at > now() - interval '5 seconds' and ref_id is not null and body like '%/09/2031%'`))).length, 0);
  for (let t = +t0; t <= +t0 + 48 * H; t += 15 * MIN) await run(new Date(t), ['reminder_1']);
  const did = await c.sql((q) => q(`select key, state, reason, at from msg_auto_log where rule = 'reminder_1' and at >= $1 and at <= $2`, [t0, new Date(+t0 + 48 * H)]));
  const keys = (xs: any[]) => xs.map((x) => x.key).sort();
  assert.deepEqual(keys(did.filter((x: any) => x.state === 'queued')), keys(pv.items.filter((i: any) => !i.skip)), 'sent equals "would send"');
  assert.deepEqual(keys(did.filter((x: any) => x.state === 'skipped')), keys(pv.items.filter((i: any) => i.skip)), 'skipped equals "would skip"');
  for (const i of pv.items) { const d = did.find((x: any) => x.key === i.key); if (i.skip) assert.equal(d.reason, i.skip); else assert.ok(Math.abs(+new Date(d.at) - +new Date(i.send_at!)) < 15 * MIN, `sent at the moment the dry run named: ${i.key}`); }
  // through the address, with numbers typed on the screen but not saved: it answers and still writes nothing
  const viaApi = await c.api(c.it, 'POST', '/api/messaging/auto/reminder_2/preview', { hours: 48, amount: 3 }); assert.equal(viaApi.status, 201, viaApi.txt); assert.equal(viaApi.data.kind, 'reminder_2'); assert.ok(Array.isArray(viaApi.data.items));
});

test('after a visit, recall, birthday and unpaid balance: each goes once, at its time, and none of them sends a burst when it is switched on', async () => {
  // thank you after a visit: two hours after the visit was marked as finished, in the sending hours, once per patient and day
  await rule('after_visit', { is_on: true, amount: 2 });
  const done = async (p: string, start: Date, finished: Date) => { const id = await c.appointment(p, start, 'completed'); await c.sql((q) => q(`insert into appointment_status_log(org_id, appointment_id, to_status, at) values ($1,$2,'completed',$3)`, [c.orgId, id, finished])); return id; };
  const pv = await c.patient(), v1 = await done(pv.id, at(2032, 1, 12, '10:00'), at(2032, 1, 12, '10:40')), v1b = await done(pv.id, at(2032, 1, 12, '11:00'), at(2032, 1, 12, '11:20'));
  const evening = await done((await c.patient()).id, at(2032, 1, 12, '20:00'), at(2032, 1, 12, '20:30')), old = await done((await c.patient()).id, at(2032, 1, 8, '10:00'), at(2032, 1, 8, '10:30'));
  assert.equal((await run(at(2032, 1, 12, '12:39'), ['after_visit'])).queued, 0); assert.equal((await run(at(2032, 1, 12, '12:40'), ['after_visit'])).queued, 1); assert.equal((await run(at(2032, 1, 12, '13:30'), ['after_visit'])).queued, 0, 'a second visit on the same day does not thank twice');
  const [ty] = await outboxOf(v1); assert.match(ty.body, /شكراً لزيارتك/); assert.match(ty.subject, /شكراً لزيارتك/); assert.equal((await outboxOf(v1b)).length, 0);
  assert.equal((await run(at(2032, 1, 12, '22:30'), ['after_visit'])).queued, 0, 'not at night'); assert.equal((await run(at(2032, 1, 13, '09:00'), ['after_visit'])).queued, 1); assert.equal((await outboxOf(evening)).length, 1); assert.equal((await linesOf(old)).length, 0, 'a visit from days ago is not thanked late');
  await rule('after_visit', { is_on: false });

  // recall: when six months have passed since the last finished visit; older cases stay on the CRM list for a person; refusal of offers is respected
  await rule('recall', { is_on: true, amount: 6 });
  const rec = await c.patient(), lastVisit = await c.appointment(rec.id, at(2031, 8, 20, '12:00'), 'completed');
  const longAgo = await c.patient(); await c.appointment(longAgo.id, at(2031, 3, 1, '12:00'), 'completed');
  const booked = await c.patient(); await c.appointment(booked.id, at(2031, 8, 20, '13:00'), 'completed'); await c.appointment(booked.id, at(2032, 3, 1, '12:00'));
  const noOffers = await c.patient(); await c.appointment(noOffers.id, at(2031, 8, 20, '14:00'), 'completed'); await c.sql((q) => q('update patients set no_marketing = true where id = $1', [noOffers.id]));
  void lastVisit; assert.deepEqual(await run(at(2032, 2, 20, '11:59'), ['recall']), { queued: 0, skipped: 0 });
  assert.deepEqual(await run(at(2032, 2, 20, '14:00'), ['recall']), { queued: 1, skipped: 1 });
  const recLine = async (p: string) => (await c.sql((q) => q(`select l.state, l.reason, o.body from msg_auto_log l left join msg_outbox o on o.id = l.outbox_id where l.rule = 'recall' and l.patient_id = $1`, [p])));
  assert.equal((await recLine(rec.id))[0].state, 'queued'); assert.match((await recLine(rec.id))[0].body, /آخر زيارة/); assert.equal((await recLine(noOffers.id))[0].reason, 'This patient asked not to get offers');
  assert.equal((await recLine(longAgo.id)).length, 0, 'no burst of old recalls when the rule is switched on'); assert.equal((await recLine(booked.id)).length, 0, 'a patient with a coming appointment is not recalled');
  assert.deepEqual(await run(at(2032, 2, 21, '10:00'), ['recall']), { queued: 0, skipped: 0 });
  await rule('recall', { is_on: false });

  // birthday: on the day, when the sending hours open; a day that passed is not greeted late
  await rule('birthday', { is_on: true });
  const born = await c.patient({ birth: '1990-04-17' }), missed = await c.patient({ birth: '1985-04-16' });
  assert.equal((await run(at(2032, 4, 16, '22:00'), ['birthday'])).queued, 0, 'the first round of that day comes after the sending hours');
  assert.equal((await run(at(2032, 4, 17, '08:00'), ['birthday'])).queued, 0); assert.equal((await run(at(2032, 4, 17, '09:00'), ['birthday'])).queued, 1); assert.equal((await run(at(2032, 4, 17, '15:00'), ['birthday'])).queued, 0);
  const bd = await c.sql((q) => q(`select l.patient_id, o.body from msg_auto_log l join msg_outbox o on o.id = l.outbox_id where l.rule = 'birthday'`)); assert.deepEqual(bd.map((x: any) => x.patient_id), [born.id]); assert.match(bd[0].body, /كل سنة وأنت طيب/); void missed;
  await rule('birthday', { is_on: false });

  // unpaid balance: once per 30 days per patient, never before the rule was switched on, nothing for a patient who owes nothing
  await rule('balance', { is_on: true, amount: 30 });
  await c.sql((q) => q(`update msg_auto_rules set switched_on_at = $1 where kind = 'balance'`, [at(2032, 6, 1, '08:00')]));
  const owes = await c.patient(), paid = await c.patient(); await c.sql((q) => q('update patients set balance = 750 where id = $1', [owes.id])); void paid;
  let sent = 0; for (let d = 0; d < 30; d++) sent += (await run(new Date(+at(2032, 6, 1, '10:00') + d * 24 * H), ['balance'])).queued;
  assert.equal(sent, 1, 'one reminder in the first 30 days');
  for (let d = 30; d < 60; d++) sent += (await run(new Date(+at(2032, 6, 1, '10:00') + d * 24 * H), ['balance'])).queued; assert.equal(sent, 2, 'and one more in the next 30');
  const bl = await c.sql((q) => q(`select l.patient_id, o.body from msg_auto_log l join msg_outbox o on o.id = l.outbox_id where l.rule = 'balance'`)); assert.ok(bl.every((x: any) => x.patient_id === owes.id)); assert.match(bl[0].body, /750/);
  await rule('balance', { is_on: false });
});

test('one summary line per clinic and day in the audit log, also when asked twice', async () => {
  await c.appointment((await c.patient()).id, at(2032, 9, 7, '12:00')); await c.appointment((await c.patient({ email: null })).id, at(2032, 9, 7, '13:00'));
  await run(at(2032, 9, 6, '12:00')); await run(at(2032, 9, 6, '13:00'));
  const lines = () => c.sql((q) => q(`select summary from audit_log where entity = 'automatic_messages' and action = 'summary' and summary like 'Automatic messages on 2032-09-06%'`));
  assert.equal((await lines()).length, 0); await run(at(2032, 9, 7, '00:05'));
  const one = await lines(); assert.equal(one.length, 1); assert.match(one[0].summary, /2032-09-06: 1 put in the outbox, 1 skipped \(1 × This patient has no email address\)/);
  await run(at(2032, 9, 8, '00:05')); await run(at(2032, 9, 7, '10:00')); assert.equal((await lines()).length, 1, 'a second server, or a round that comes back to that day, does not write it again');
});

test('today, for real: the CRM reminder list shows what the system sent, the email leaves in the right language, and a reminder sent by a person is not sent again', async () => {
  await rule('reminder_1', { amount: 47, send_from: '00:00', send_to: '23:59' });   // so that tomorrow's appointments are due now, whatever the hour of this test run
  const [tm] = (await pool.query(`select ((current_date + 1 + time '12:00') at time zone 'Africa/Cairo') as t`)).rows, tomorrow = new Date(tm.t);
  const arabic = await c.patient({ name: `هدى الرسائل ${c.stamp.slice(-5)}` }), english = await c.patient({ name: `Laura Reminder ${c.stamp.slice(-5)}` }), chose = await c.patient({ name: `نادين إنجليزي ${c.stamp.slice(-5)}` }), byHand = await c.patient();
  const aAr = await c.appointment(arabic.id, tomorrow), aEn = await c.appointment(english.id, new Date(+tomorrow + 30 * MIN)), aCh = await c.appointment(chose.id, new Date(+tomorrow + 60 * MIN)), aHand = await c.appointment(byHand.id, new Date(+tomorrow + 90 * MIN));
  assert.equal((await c.api(c.reception, 'POST', `/api/patients/${chose.id}/messaging-profile`, { lang: 'en' })).status, 201, 'the patient asked for English');
  assert.equal((await c.api(c.viewer, 'POST', `/api/patients/${chose.id}/messaging-profile`, { lang: 'ar' })).status, 403);
  const list = async () => (await c.api(c.reception, 'GET', '/api/reminders?kind=appointment_reminder')).data.rows as any[];
  assert.equal((await list()).find((r) => r.ref_id === aAr).sent, false);
  assert.equal((await c.api(c.reception, 'POST', '/api/messages/log', { patient_id: byHand.id, ref_id: aHand, kind: 'appointment_reminder', channel: 'whatsapp', phone: '+201100000001', body: 'sent by hand' })).status, 201);
  const [tpl] = await c.sql((q) => q(`insert into message_templates(org_id, name, kind, channel, lang, body) values ($1, 'Our English reminder', 'appointment_reminder', 'whatsapp', 'en', 'Dear {first_name}, see you at {clinic} on {day} at {time}.') returning id`, [c.orgId]));
  await rule('reminder_1', { template_en: tpl.id });
  const r = await run(new Date(), ['reminder_1']); assert.equal(r.queued, 3); assert.equal(r.skipped, 1);
  const after = await list(), row = (ref: string) => after.find((x) => x.ref_id === ref);
  assert.equal(row(aAr).sent, true); assert.equal(row(aAr).sent_auto, true, 'the list says the system sent it'); assert.equal(row(aHand).sent, true); assert.equal(row(aHand).sent_auto, false);
  assert.match((await linesOf(aHand))[0].reason, /Already sent by a person/);
  for (let i = 0; i < 40; i++) { const o = await runOutboxOnce({ orgId: c.orgId }); if (!o.claimed) break; }   // the worker sends everything this file queued to the stand in mail server
  const got = (addr: string | null) => mails.filter((m) => m.to === addr).map((m) => m.mail);
  const mAr = got(arabic.email).pop()!, mEn = got(english.email).pop()!, mCh = got(chose.email).pop()!;
  assert.match(mAr.text!, /بنفكرك بميعادك/); assert.match(mAr.subject!, /تذكير بميعادك/); assert.match(String(mAr.html), /dir="rtl"/);
  assert.match(mEn.text!, /Dear Laura, see you at .* on \w+day at 12:30\./, 'the chosen English template, for a name in Latin letters'); assert.match(mEn.subject!, /Appointment reminder/);
  assert.match(mCh.text!, /Dear نادين, see you at/, 'English because the patient file says so');
  assert.ok(!/unsubscribe|To stop emails/i.test(mAr.text!) && !mAr.headers.has('list-unsubscribe'), 'a reminder is a care message: no campaign footer');
  assert.equal((await outboxOf(aAr))[0].state, 'sent'); assert.equal(got(byHand.email).length, 0);
  // what the scheduler did is listed for staff, and stays inside the clinic
  const log = await c.api(c.it, 'GET', `/api/messaging/auto/log?q=${encodeURIComponent(arabic.name)}`); assert.equal(log.status, 200); assert.equal(log.data.total, 1); assert.equal(log.data.rows[0].outbox_state, 'sent');
  assert.equal((await c.api(c.viewer, 'GET', '/api/messaging/auto/log')).status, 403);
  const theirs = await c.api('it@smilepoint.test', 'GET', `/api/messaging/auto/log?q=${encodeURIComponent(arabic.name)}`); assert.equal(theirs.status, 200); assert.equal(theirs.data.total, 0, 'another clinic sees nothing');
  for (const t of ['msg_auto_log', 'msg_auto_rules', 'msg_auto_days']) assert.equal((await tx({ orgId: smile } as any, (q) => q(`select count(*)::int as n from ${t} where org_id = $1`, [c.orgId])))[0].n, 0, `the database wall on ${t}`);
});
