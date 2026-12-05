/**
 * Attachments of incoming mail, fetched on demand. The mailbox is the stand in IMAP server of the tests (fakeimap.ts), holding messages with a
 * real MIME structure: a nested multipart, base64 and quoted printable parts, an inline picture, file names in Arabic encoded per RFC 2231
 * (also split in pieces), a program disguised as a picture, an archive. The product's real IMAP client fetches single parts by UID.
 * The file has a clinic of its own (ownclinic.ts). Nothing reaches the outside network.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
process.env.DH_IMAP_EVERY_SEC = '3600';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { runInboxOnce } from '../modules/inbox';
import { keptFile, safeName, sniff } from '../modules/attachments';
import { FILES_DIR } from '../modules/records.controller';
import { FakeImap } from './fakeimap';
import { OwnClinic, makeClinic } from './ownclinic';

let app: any, base = '', c: OwnClinic, imap: FakeImap, smile = '';
const IMAP_PASS = 'attach-S3cret-' + Date.now(), CARE = () => `care@attach-${c.stamp}.test`;
const visit = () => runInboxOnce({ orgId: c.orgId, force: true });
let n = 0; const mid = () => `<att-${++n}-${Date.now()}@mail.example>`;

// Small files whose first bytes are what they claim (or not).
const JPEG = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'), Buffer.alloc(600, 7), Buffer.from('ffd9', 'hex')]);
const JPEG2 = Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000', 'hex'), Buffer.alloc(300, 9), Buffer.from('ffd9', 'hex')]);
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(200, 1)]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300, 0), Buffer.from('This program cannot be run in DOS mode')]);
const ZIP = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.alloc(40, 0), Buffer.from('payload.exe'), Buffer.alloc(80, 3)]);
const TEXT_QP = 'Allergic to penicillin=0Aسيصل بعد الظهر';   // written as quoted printable below
const b64 = (b: Buffer) => b.toString('base64').replace(/(.{76})/g, '$1\n');
const ar = (s: string) => `utf-8''${encodeURIComponent(s)}`;
const AR_NAME = 'تقرير الأشعة.pdf', AR_LONG = 'صورة الضرس اللي ورا على الشمال من فوق.jpg';

/** A message from the patient with a nested structure and several kinds of attachments. */
function bigMessage(from: string, subject = 'الأشعة والتقرير') {
  const longEnc = encodeURIComponent(AR_LONG), cut = Math.floor(longEnc.length / 2 / 3) * 3;
  return `From: ${from}\nTo: ${CARE()}\nSubject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=\nMessage-ID: ${mid()}\nDate: Sat, 05 Dec 2026 11:00:00 +0200\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="outer"\n\n--outer\nContent-Type: multipart/alternative; boundary="alt"\n\n--alt\nContent-Type: text/plain; charset=utf-8\nContent-Transfer-Encoding: quoted-printable\n\nHere are my x-ray and the report.\n--alt\nContent-Type: text/html; charset=utf-8\n\n<p>Here are my x-ray and the report.</p>\n--alt--\n--outer\nContent-Type: image/jpeg; name="xray.jpg"\nContent-Disposition: attachment; filename="xray.jpg"\nContent-Transfer-Encoding: base64\n\n${b64(JPEG)}\n--outer\nContent-Type: application/pdf\nContent-Disposition: attachment; filename*=${ar(AR_NAME)}\nContent-Transfer-Encoding: base64\n\n${b64(PDF)}\n--outer\nContent-Type: image/jpeg\nContent-Disposition: attachment; filename*0*=utf-8''${longEnc.slice(0, cut)}; filename*1*=${longEnc.slice(cut)}\nContent-Transfer-Encoding: base64\n\n${b64(JPEG2)}\n--outer\nContent-Type: image/jpeg; name="photo.jpg"\nContent-Disposition: attachment; filename="photo.jpg"\nContent-Transfer-Encoding: base64\n\n${b64(EXE)}\n--outer\nContent-Type: application/pdf; name="invoice.pdf.exe"\nContent-Disposition: attachment; filename="invoice.pdf.exe"\nContent-Transfer-Encoding: base64\n\n${b64(PDF)}\n--outer\nContent-Type: application/zip; name="files.zip"\nContent-Disposition: attachment; filename="files.zip"\nContent-Transfer-Encoding: base64\n\n${b64(ZIP)}\n--outer\nContent-Type: text/plain; charset=utf-8; name="notes.txt"\nContent-Disposition: attachment; filename="notes.txt"\nContent-Transfer-Encoding: quoted-printable\n\n${Buffer.from(TEXT_QP.replace('=0A', '\n'), 'utf8').toString('latin1').replace(/[^\x20-\x7e\n]/g, (ch) => `=${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}\n--outer--\n`;
}
/** An HTML message with a picture shown inside it (multipart/related, inline, with a Content-ID). */
const inlineMessage = (from: string) => `From: ${from}\nTo: ${CARE()}\nSubject: smile photo\nMessage-ID: ${mid()}\nMIME-Version: 1.0\nContent-Type: multipart/related; boundary="rel"\n\n--rel\nContent-Type: text/html; charset=utf-8\n\n<p>My smile: <img src="cid:smile1"></p>\n--rel\nContent-Type: image/png\nContent-ID: <smile1>\nContent-Disposition: inline\nContent-Transfer-Encoding: base64\n\n${b64(PNG)}\n--rel--\n`;
const oneFile = (from: string, name: string, data: Buffer, type = 'application/pdf') => `From: ${from}\nTo: ${CARE()}\nSubject: ${name}\nMessage-ID: ${mid()}\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary="one"\n\n--one\nContent-Type: text/plain\n\nsee attached\n--one\nContent-Type: ${type}; name="${name}"\nContent-Disposition: attachment; filename="${name}"\nContent-Transfer-Encoding: base64\n\n${b64(data)}\n--one--\n`;

const jar: Record<string, string> = {};
async function raw(who: string, p: string) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const r = await fetch(base + p, { headers: { cookie: jar[who] } }); return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
}
const msgOf = async (subject: string) => (await c.sql((q) => q(`select * from msg_inbound where subject = $1 order by received_at desc limit 1`, [subject])))[0];

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  c = await makeClinic('attach', () => base); smile = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  imap = new FakeImap('clinic-mailbox', IMAP_PASS); await imap.listen();
  const on = await c.api(c.it, 'PUT', '/api/messaging/inbox/settings', { on: true, host: '127.0.0.1', port: imap.port, security: 'none', user: 'clinic-mailbox', password: IMAP_PASS, per_round: 20 }); assert.equal(on.status, 200, on.txt);
  assert.equal((await visit()).visited, 1, 'the first visit starts reading');
});
after(async () => { await imap.close(); await app.close(); await pool.end(); });

test('what a file is comes from its first bytes, never from its name; names are made safe', () => {
  assert.equal(sniff(JPEG, 'x.pdf').kind, 'image'); assert.equal(sniff(PDF).kind, 'pdf'); assert.equal(sniff(EXE, 'photo.jpg').kind, 'executable'); assert.equal(sniff(ZIP).kind, 'archive');
  assert.equal(sniff(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')).kind, 'executable', 'an SVG can carry script');
  assert.equal(sniff(Buffer.from('<!DOCTYPE html><html>')).kind, 'executable'); assert.equal(sniff(Buffer.from('#!/bin/sh\nrm -rf /')).kind, 'executable');
  assert.equal(sniff(Buffer.from('plain words, سطر عربي')).kind, 'text');
  const docx = Buffer.concat([Buffer.from('504b0304', 'hex'), Buffer.from('[Content_Types].xml word/document.xml')]); assert.equal(sniff(docx).kind, 'office');
  assert.equal(sniff(Buffer.concat([docx, Buffer.from('word/vbaProject.bin')])).kind, 'macro_office', 'a document with macros is refused like an archive');
  assert.ok(!safeName('../../etc/passwd', sniff(Buffer.from('x'))).includes('/'), 'no folders in a name');
  assert.equal(safeName('scan.exe', sniff(PDF)), 'scan.exe.pdf', 'the extension of what the file really is'); assert.equal(safeName('CON', sniff(PDF)), 'attachment.pdf'); assert.equal(safeName('‮gpj.exe', sniff(JPEG)), 'gpj.exe.jpg', 'no right to left override trick');
});

test('attachments: listed with their Arabic names, fetched one part at a time from a mailbox opened read only, kept once, downloaded and shown safely', async () => {
  const p = await c.patient({ name: `منى المرفقات ${c.stamp.slice(-5)}` });
  imap.add(bigMessage(p.email!, 'الأشعة والتقرير 1')); imap.add(inlineMessage(p.email!));
  const r = await visit(); assert.equal(r.messages, 2, JSON.stringify(r));
  const m = await msgOf('الأشعة والتقرير 1'); assert.equal(m.patient_id, p.id); assert.ok(m.imap_uid, 'where it sits in the mailbox is kept');
  const before = imap.commands.length;
  const list = await c.api(c.reception, 'GET', `/api/messaging/inbox/${m.id}/attachments`); assert.equal(list.status, 200, list.txt);
  assert.deepEqual(list.data.attachments.map((x: any) => x.name), ['xray.jpg', AR_NAME, AR_LONG, 'photo.jpg', 'invoice.pdf.exe', 'files.zip', 'notes.txt'], 'Arabic names in RFC 2231, also split in pieces, are read');
  assert.ok(list.data.attachments.every((x: any) => x.state === 'listed' && x.part), 'nothing is fetched by listing');
  assert.equal(imap.commands.length, before, 'listing does not touch the mailbox');
  const part = (name: string) => list.data.attachments.find((x: any) => x.name === name).part;
  // a picture: fetched (only that part), kept once, previewable, downloadable
  const x = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/fetch`); assert.equal(x.status, 201, x.txt);
  assert.equal(x.data.state, 'fetched'); assert.equal(x.data.kind, 'image'); assert.equal(x.data.preview, true); assert.equal(x.data.save, 'photo'); assert.equal(x.data.size, JPEG.length);
  const asked = imap.commands.slice(before); assert.ok(asked.some((s) => s.startsWith('EXAMINE')), 'read only'); assert.ok(!asked.some((s) => /^SELECT|STORE|EXPUNGE|COPY|MOVE/.test(s)), 'nothing changed in the mailbox');
  const fetched = asked.filter((s) => /BODY/.test(s)); assert.equal(fetched.length, 1); assert.match(fetched[0], new RegExp(`BODY(\\.PEEK)?\\[${part('xray.jpg').replace('.', '\\.')}\\]`)); assert.ok(!/BODY(\.PEEK)?\[\]/.test(fetched[0]), 'never the whole message');
  const [row] = await c.sql((q) => q('select * from msg_attachments where inbound_id = $1 and part = $2', [m.id, part('xray.jpg')])); assert.ok(fs.existsSync(keptFile(c.orgId, row.sha256)));
  const dl = await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/file`); assert.equal(dl.status, 200);
  assert.ok(dl.buf.equals(JPEG), 'the bytes are the same as sent'); assert.equal(dl.headers.get('content-type'), 'application/octet-stream'); assert.match(dl.headers.get('content-disposition')!, /^attachment; filename="xray\.jpg"; filename\*=UTF-8''xray\.jpg$/); assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
  const pv = await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/file?mode=preview`); assert.equal(pv.status, 200); assert.equal(pv.headers.get('content-type'), 'image/jpeg'); assert.match(pv.headers.get('content-disposition')!, /^inline/); assert.match(pv.headers.get('content-security-policy')!, /sandbox/);
  const again = imap.commands.length; await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/file`); assert.equal(imap.commands.length, again, 'later downloads come from our own copy');
  // an Arabic name in the download
  const pdf = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part(AR_NAME)}/fetch`); assert.equal(pdf.data.kind, 'pdf');
  const pdl = await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part(AR_NAME)}/file`); assert.ok(pdl.buf.equals(PDF)); assert.ok(pdl.headers.get('content-disposition')!.includes(`filename*=UTF-8''${encodeURIComponent(AR_NAME)}`));
  // quoted printable is decoded; a text file is not shown in the browser
  const t = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('notes.txt')}/fetch`); assert.equal(t.data.kind, 'text'); assert.equal(t.data.preview, false);
  assert.equal((await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part('notes.txt')}/file`)).buf.toString('utf8').replace(/\r\n/g, '\n'), TEXT_QP.replace('=0A', '\n'), 'line ends are the mail\'s own (CRLF)');
  assert.equal((await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part('notes.txt')}/file?mode=preview`)).status, 400, 'only pictures and PDFs are shown');
  // the inline picture of the other message is listed and can be fetched
  const im = await msgOf('smile photo'), il = await c.api(c.reception, 'GET', `/api/messaging/inbox/${im.id}/attachments`); assert.equal(il.data.attachments.length, 1); assert.equal(il.data.attachments[0].inline, true);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${im.id}/attachments/${il.data.attachments[0].part}/fetch`)).data.kind, 'image');
  // the same picture in another message is kept once on disk
  imap.add(oneFile(p.email!, 'xray-again.jpg', JPEG, 'image/jpeg')); await visit(); const m2 = await msgOf('xray-again.jpg');
  const p2 = (await c.api(c.reception, 'GET', `/api/messaging/inbox/${m2.id}/attachments`)).data.attachments[0].part; await c.api(c.reception, 'POST', `/api/messaging/inbox/${m2.id}/attachments/${p2}/fetch`);
  const shas = await c.sql((q) => q(`select distinct sha256 from msg_attachments where state = 'fetched' and kind = 'image' and size = $1`, [JPEG.length])); assert.equal(shas.length, 1);
  assert.equal(fs.readdirSync(path.join(FILES_DIR, c.orgId)).filter((f) => f === `mail-${shas[0].sha256}`).length, 1);
});

test('refused: programs and scripts whatever their name, runnable names whatever their content, archives unless IT allows them; size limits', async () => {
  const p = await c.patient(); imap.add(bigMessage(p.email!, 'الأشعة والتقرير 2')); await visit(); const m = await msgOf('الأشعة والتقرير 2');
  const list = (await c.api(c.reception, 'GET', `/api/messaging/inbox/${m.id}/attachments`)).data.attachments, part = (name: string) => list.find((x: any) => x.name === name).part;
  const exe = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('photo.jpg')}/fetch`); assert.equal(exe.data.state, 'refused'); assert.match(exe.data.reason, /Windows program\. Programs and scripts that come by email are never opened or downloaded here/);
  assert.equal((await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part('photo.jpg')}/file`)).status, 400, 'a refused file is never sent');
  const name = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('invoice.pdf.exe')}/fetch`); assert.equal(name.data.state, 'refused'); assert.match(name.data.reason, /ends like a program or a script/);
  const zip = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('files.zip')}/fetch`); assert.equal(zip.data.state, 'refused'); assert.match(zip.data.reason, /ZIP archive\. Archives can hide programs/);
  const refusedFiles = await c.sql((q) => q(`select sha256 from msg_attachments where inbound_id = $1 and state = 'refused'`, [m.id])); assert.ok(refusedFiles.every((r: any) => !r.sha256), 'a refused file is not kept');
  // IT allows archives: the archive can now be downloaded, never shown or saved; programs stay refused
  for (const who of [c.reception, c.viewer]) assert.equal((await c.api(who, 'PUT', '/api/messaging/attachment-rules', { allow_archives: true })).status, 403, 'only IT sets the rules');
  const rules = await c.api(c.it, 'PUT', '/api/messaging/attachment-rules', { allow_archives: true }); assert.deepEqual(rules.data, { attach_max_mb: 15, message_max_mb: 40, allow_archives: true });
  const zip2 = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('files.zip')}/fetch`); assert.equal(zip2.data.state, 'fetched'); assert.equal(zip2.data.preview, false); assert.equal(zip2.data.save, null);
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('photo.jpg')}/fetch`)).data.state, 'refused', 'a program stays refused');
  await c.api(c.it, 'PUT', '/api/messaging/attachment-rules', { allow_archives: false });
  // size limits: a file over the limit is refused without being fetched
  await c.api(c.it, 'PUT', '/api/messaging/attachment-rules', { attach_max_mb: 1 }); const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1_400_000, 65)]);
  imap.add(oneFile(p.email!, 'big-scan.pdf', big)); await visit(); const bm = await msgOf('big-scan.pdf'), bp = (await c.api(c.reception, 'GET', `/api/messaging/inbox/${bm.id}/attachments`)).data.attachments[0].part, mark = imap.commands.length;
  const over = await c.api(c.reception, 'POST', `/api/messaging/inbox/${bm.id}/attachments/${bp}/fetch`); assert.equal(over.data.state, 'refused'); assert.match(over.data.reason, /larger than the limit of 1 MB set by IT/);
  assert.ok(!imap.commands.slice(mark).some((s) => /BODY/.test(s)), 'not fetched at all');
  await c.api(c.it, 'PUT', '/api/messaging/attachment-rules', { attach_max_mb: 15, message_max_mb: 1 });
  const msgOver = await c.api(c.reception, 'POST', `/api/messaging/inbox/${bm.id}/attachments/${bp}/fetch`); assert.equal(msgOver.data.state, 'refused'); assert.match(msgOver.data.reason, /per message set by IT/);
  await c.api(c.it, 'PUT', '/api/messaging/attachment-rules', { attach_max_mb: 15, message_max_mb: 40 });
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${bm.id}/attachments/${bp}/fetch`)).data.state, 'fetched', 'a refusal for size is lifted when IT raises the limit');
});

test('a message deleted in the mailbox, or read before attachments could be fetched, says so plainly', async () => {
  const p = await c.patient(); const uid = imap.add(oneFile(p.email!, 'deleted-later.pdf', PDF)); await visit(); const m = await msgOf('deleted-later.pdf');
  const part = (await c.api(c.reception, 'GET', `/api/messaging/inbox/${m.id}/attachments`)).data.attachments[0].part; imap.remove(uid);
  const g = await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part}/fetch`); assert.equal(g.data.state, 'gone'); assert.equal(g.data.reason, 'This message is no longer in the mailbox: it was deleted or moved there. The attachment cannot be fetched');
  assert.equal((await raw(c.reception, `/api/messaging/inbox/${m.id}/attachments/${part}/file`)).status, 410);
  imap.add(oneFile(p.email!, 'old-row.pdf', PDF)); await visit(); const o = await msgOf('old-row.pdf'); await c.sql((q) => q('update msg_inbound set imap_uid = null where id = $1', [o.id]));
  const op = (await c.api(c.reception, 'GET', `/api/messaging/inbox/${o.id}/attachments`)).data.attachments[0].part;
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${o.id}/attachments/${op}/fetch`)).data.reason, 'This message was read before attachments could be fetched. Open it in the mailbox itself');
});

test('saving to the patient file, the audit log, permissions and the wall between clinics', async () => {
  const p = await c.patient(); imap.add(bigMessage(p.email!, 'الأشعة والتقرير 3')); await visit(); const m = await msgOf('الأشعة والتقرير 3');
  const list = (await c.api(c.it, 'GET', `/api/messaging/inbox/${m.id}/attachments`)).data.attachments, part = (name: string) => list.find((x: any) => x.name === name).part;
  // the reception has no right to add studies; IT has
  assert.equal((await c.api(c.reception, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/save`)).status, 403);
  const s1 = await c.api(c.it, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/save`); assert.equal(s1.status, 201, s1.txt); assert.equal(s1.data.kind, 'photo'); assert.equal(s1.data.already, false);
  const s2 = await c.api(c.it, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part(AR_NAME)}/save`); assert.equal(s2.data.kind, 'document');
  assert.equal((await c.api(c.it, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/save`)).data.already, true, 'saved once');
  const [st] = await c.sql((q) => q('select s.patient_id, s.kind, s.title, s.note, f.name, f.mime, f.size, f.sha256, f.id as file_id from studies s join study_files f on f.study_id = s.id where s.id = $1', [s2.data.study_id]));
  assert.equal(st.patient_id, p.id); assert.equal(st.kind, 'document'); assert.equal(st.name, AR_NAME); assert.equal(st.mime, 'application/pdf'); assert.match(st.note, new RegExp(`Sent by email from ${p.email!.replace(/[.]/g, '\\.')}`));
  assert.ok(fs.readFileSync(path.join(FILES_DIR, c.orgId, st.file_id)).equals(PDF), 'the study file has the same bytes');
  assert.equal((await c.api(c.it, 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('notes.txt')}/save`)).status, 400, 'only pictures and PDFs go to the patient file');
  // a message with no patient must be linked first
  imap.add(oneFile(`stranger-${c.stamp}@nowhere.example`, 'stranger.pdf', PDF)); await visit(); const sm = await msgOf('stranger.pdf'), sp = (await c.api(c.it, 'GET', `/api/messaging/inbox/${sm.id}/attachments`)).data.attachments[0].part;
  const ns = await c.api(c.it, 'POST', `/api/messaging/inbox/${sm.id}/attachments/${sp}/save`); assert.equal(ns.status, 400); assert.match(ns.data.message, /Link this message to a patient first/);
  // audit: fetched, downloaded, saved; never the content
  await raw(c.it, `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/file`);
  const aud = await c.sql((q) => q(`select action, entity, summary from audit_log where entity in ('mail_attachment', 'study') order by id`));
  for (const act of ['fetch', 'download', 'refuse']) assert.ok(aud.some((x: any) => x.entity === 'mail_attachment' && x.action === act), `audit line for ${act}`);
  assert.ok(aud.some((x: any) => x.entity === 'study' && /saved to the patient file from the email/.test(x.summary)));
  // who may see: the viewer has no messaging rights; another clinic finds nothing
  assert.equal((await c.api(c.viewer, 'GET', `/api/messaging/inbox/${m.id}/attachments`)).status, 403);
  assert.equal((await c.api('it@smilepoint.test', 'GET', `/api/messaging/inbox/${m.id}/attachments`)).status, 404);
  assert.equal((await c.api('it@smilepoint.test', 'POST', `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/fetch`)).status, 404);
  assert.equal((await raw('it@smilepoint.test', `/api/messaging/inbox/${m.id}/attachments/${part('xray.jpg')}/file`)).status, 404);
  assert.equal((await tx({ orgId: smile } as any, (q) => q('select 1 from msg_attachments where inbound_id = $1', [m.id]))).length, 0);
});
