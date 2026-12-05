/**
 * Settings, Import: bringing patients, the price list, staff and future appointments in from a CSV or Excel file.
 * The file has a clinic of its own (ownclinic.ts), so the counts it checks are its own. Every file is built here: nothing real is used.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { writeCsv, writeXlsx, readTable } from '../core/sheet';
import { guessMapping, normalisePhone, parseDate, parseTime, REASONS } from '../modules/importer';
import { OwnClinic, makeClinic } from './ownclinic';

let app: any, base = '', c: OwnClinic, other: OwnClinic;
before(async () => { app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; c = await makeClinic('import', () => base); other = await makeClinic('importwall', () => base); });
after(async () => { await app.close(); await pool.end(); });

const cookies: Record<string, string> = {};
async function login(who: string, password = 'Demo@2026') {
  if (!cookies[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password }) }); assert.equal(r.status, 201, `login ${who}`); cookies[who] = (r.headers.get('set-cookie') ?? '').split(';')[0]; }
  return cookies[who];
}
async function upload(who: string, path: string, file: Buffer, opts?: any, name = 'file.csv') {
  const headers: Record<string, string> = { cookie: await login(who), 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) };
  if (opts) headers['x-import-options'] = encodeURIComponent(JSON.stringify(opts));
  const r = await fetch(base + path, { method: 'POST', headers, body: new Uint8Array(file) }); const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* */ }
  return { status: r.status, data };
}
const csvText = (s: string, bom = true) => Buffer.from((bom ? '﻿' : '') + s, 'utf8');
const sql = <T = any>(fn: (q: any) => Promise<T>) => c.sql(fn);
const reasons = (rows: any[]) => rows.filter((r) => r.status === 'error' || r.status === 'skip').map((r) => `${r.line}:${r.reason}`);

test('import: reading values: Egyptian mobiles, dates in three forms, times in Arabic and English, Arabic digits', () => {
  assert.equal(normalisePhone('0100 123 4567'), '+201001234567'); assert.equal(normalisePhone('٠١١٢٣٤٥٦٧٨٩'), '+201123456789'); assert.equal(normalisePhone('00201001234567'), '+201001234567');
  assert.equal(normalisePhone('+44 20 7946 0958'), '+442079460958'); assert.equal(normalisePhone('1001234567'), '+201001234567'); assert.equal(normalisePhone('12345'), null); assert.equal(normalisePhone('abc'), null);
  assert.equal(parseDate('17/05/1990'), '1990-05-17'); assert.equal(parseDate('1990-5-17'), '1990-05-17'); assert.equal(parseDate('32874'), '1990-01-01'); assert.equal(parseDate('٢٠/١٠/٢٠٢٦'), '2026-10-20');
  assert.equal(parseDate('31/02/2020'), null); assert.equal(parseDate('yesterday'), null);
  assert.equal(parseTime('6:00 م'), '18:00'); assert.equal(parseTime('9:30 am'), '09:30'); assert.equal(parseTime('12:15 ص'), '00:15'); assert.equal(parseTime('21:05'), '21:05'); assert.equal(parseTime('0.5'), '12:00'); assert.equal(parseTime('25:00'), null);
});

test('import: the mapping is guessed from English and Arabic headings, and a CSV with a byte order mark and semicolons is read', async () => {
  assert.deepEqual(guessMapping('patients', ['رقم الملف', 'الاسم', 'الموبايل', 'تاريخ الميلاد', 'النوع']), { file_no: 0, name: 1, phone: 2, birth_date: 3, gender: 4 });
  assert.deepEqual(guessMapping('patients', ['Patient Name', 'Mobile Number', 'DOB', 'Sex', 'File No']), { name: 0, phone: 1, birth_date: 2, gender: 3, file_no: 4 });
  assert.deepEqual(guessMapping('procedures', ['Code', 'Service', 'السعر']), { code: 0, name: 1, price: 2 });
  const r = await upload(c.it, '/api/import/patients/read', csvText('الاسم;الموبايل;رقم الملف\n"منى; عادل";01001234567;7\n'));
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.deepEqual(r.data.headers, ['الاسم', 'الموبايل', 'رقم الملف']); assert.deepEqual(r.data.sample[0], ['منى; عادل', '01001234567', '7']);
  assert.deepEqual(r.data.mapping, { name: 0, phone: 1, file_no: 2 }); assert.equal(r.data.rows_total, 1);
  assert.equal((await upload(c.it, '/api/import/patients/read', Buffer.from(''))).status, 400);
});

test('import: patients: every kind of error is reported with its row, the dry run equals the import, phones are stored with +20', async () => {
  const existing = await c.patient({ name: 'مريض موجود', phone: '+201009998887' });
  const s = c.stamp.slice(-5);
  const file = csvText([
    'رقم الملف;الاسم;الموبايل;تاريخ الميلاد;النوع;الإيميل;الفرع',
    `${s}1;سارة محمود;01012345678;17/05/1990;أنثى;sara@example.test;`,          // line 2: add
    `;Omar Adel;0112 345 6789;1985-12-01;male;;Main`,                           // line 3: add, file number given by the system
    `${s}3;;01022223333;;;;`,                                                    // line 4: no name
    `${s}4;رنا;0102;;;;`,                                                        // line 5: bad phone: kept without it, with a warning
    `${s}5;هدى;01033334444;31/02/2001;;;`,                                       // line 6: bad date: kept without it, with a warning
    `${s}6;نهى;01044445555;01/01/2090;;;`,                                       // line 7: birth in the future: kept without it, with a warning
    `${s}7;كريم;01055556666;;maybe;;`,                                            // line 8: bad gender: kept without it, with a warning
    `${s}8;ياسر;01066667777;;;not-an-email;`,                                    // line 9: bad email: kept without it, with a warning
    `${s}9;دينا;01077778888;;;;Nowhere`,                                         // line 10: unknown branch
    `${s}1;سارة تانية;01088889999;;;;`,                                          // line 11: same file number as line 2
    `${s}12;مريض موجود;01009998887;;;;`,                                         // line 12: already a patient (same mobile and same name): skip, or update
    `12.5x;فلان;;;;;`,                                                           // line 13: file number not a whole number
  ].join('\n'));
  const opts = { mapping: { file_no: 0, name: 1, phone: 2, birth_date: 3, gender: 4, email: 5, branch: 6 }, on_existing: 'skip' };
  const dry = await upload(c.it, '/api/import/patients/check', file, opts); assert.equal(dry.status, 201, JSON.stringify(dry.data));
  // a value that cannot be used no longer loses the whole patient: the row is kept without it and says so (5 such rows)
  assert.deepEqual([dry.data.add, dry.data.update, dry.data.skip, dry.data.error], [7, 0, 1, 4]);
  const warned = (n: number) => dry.data.rows.find((r: any) => r.line === n).warnings;
  assert.deepEqual([warned(5), warned(6), warned(7), warned(8), warned(9)], [[REASONS.warnPhone], [REASONS.warnBirth], [REASONS.warnBirth], [REASONS.warnGender], [REASONS.warnEmail]]);
  assert.deepEqual(reasons(dry.data.rows), [`4:${REASONS.noName}`, `10:${REASONS.unknownBranch}`, `11:${REASONS.dupInFile}`, `12:${REASONS.existsSkip}`, `13:${REASONS.badFileNo}`]);
  assert.equal(dry.data.rows.find((r: any) => r.line === 5).value, '0102', 'the wrong value is shown with the warning');
  assert.equal((await sql((q) => q('select count(*)::int as n from patients')))[0].n, 1, 'the dry run wrote nothing');
  const run = await upload(c.it, '/api/import/patients/run', file, opts, 'old-system.csv'); assert.equal(run.status, 201, JSON.stringify(run.data));
  assert.deepEqual([run.data.add, run.data.update, run.data.skip, run.data.error], [dry.data.add, dry.data.update, dry.data.skip, dry.data.error], 'the import does what the dry run said');
  const rows = await sql((q) => q("select p.file_no, pe.full_name, pe.phone, pe.birth_date::text, pe.gender, p.email from patients p join persons pe on pe.id = p.person_id where pe.full_name in ('سارة محمود','Omar Adel') order by pe.full_name"));
  assert.deepEqual(rows.map((r: any) => [r.full_name, r.phone, r.birth_date, r.gender]), [['Omar Adel', '+201123456789', '1985-12-01', 'male'], ['سارة محمود', '+201012345678', '1990-05-17', 'female']]);
  assert.equal(rows.find((r: any) => r.full_name === 'سارة محمود').file_no, Number(`${s}1`)); assert.ok(rows.find((r: any) => r.full_name === 'Omar Adel').file_no > 0);
  const kept = (await sql((q) => q('select pe.full_name from patients p join persons pe on pe.id = p.person_id where p.id = $1', [existing.id])))[0]; assert.equal(kept.full_name, 'مريض موجود', 'skip left the existing patient as it was');
  // the audit line carries counts, never names or phones
  const log = (await sql((q) => q("select summary from audit_log where entity = 'import_patients' and entity_id = $1", [run.data.batch_id])))[0];
  assert.match(log.summary, /12 rows: 7 added, 0 updated, 1 skipped, 4 with errors/);
  // the number that could not be read is kept in the patient's notes as it was written
  const rana = (await sql((q) => q("select pe.phone, p.notes from patients p join persons pe on pe.id = p.person_id where pe.full_name = 'رنا' and p.file_no = $1", [Number(`${s}4`)])))[0];
  assert.equal(rana.phone, null); assert.match(rana.notes, /Mobile as written in the old system: 0102/); assert.doesNotMatch(log.summary, /سارة|0101|\+20/);
  // update instead of skip: the existing patient takes the file's values
  const upd = await upload(c.it, '/api/import/patients/run', csvText(`الاسم;الموبايل;الإيميل\nمريض موجود;01009998887;new@example.test\n`), { mapping: { name: 0, phone: 1, email: 2 }, on_existing: 'update' });
  assert.deepEqual([upd.data.add, upd.data.update], [0, 1]);
  const after1 = (await sql((q) => q('select pe.full_name, p.email from patients p join persons pe on pe.id = p.person_id where p.id = $1', [existing.id])))[0]; assert.deepEqual([after1.full_name, after1.email], ['مريض موجود', 'new@example.test']);
  // undo the update: the patient is as before
  assert.equal((await upload(c.reception, '/api/import/patients/run', file, opts)).status, 403, 'reception may not import');
  const u = await fetch(`${base}/api/import/batches/${upd.data.batch_id}/undo`, { method: 'POST', headers: { cookie: await login(c.it) } }); assert.equal(u.status, 201, await u.text());
  const back = (await sql((q) => q('select pe.full_name, p.email from patients p join persons pe on pe.id = p.person_id where p.id = $1', [existing.id])))[0]; assert.deepEqual([back.full_name, back.email], ['مريض موجود', existing.email]);
  // a family number: a different name on the same mobile is a new patient, never an update of the first one
  const fam = await upload(c.it, '/api/import/patients/check', csvText(`الاسم;الموبايل\nابن المريض الموجود;01009998887\n`), { mapping: { name: 0, phone: 1 }, on_existing: 'update' });
  assert.deepEqual([fam.data.add, fam.data.update], [1, 0]);
  const again = await fetch(`${base}/api/import/batches/${upd.data.batch_id}/undo`, { method: 'POST', headers: { cookie: await login(c.it) } }); assert.equal(again.status, 400); assert.match((await again.json()).message, /already undone/);
});

test('import: undo removes what an import added, but not once something was added to those records, and not after 7 days', async () => {
  const s = c.stamp.slice(-4), file = csvText(`Name,Mobile\nUndo One ${s},01110000001\nUndo Two ${s},01110000002\n`, false);
  const a1 = await upload(c.it, '/api/import/patients/run', file, { mapping: { name: 0, phone: 1 } }); assert.equal(a1.data.add, 2);
  const list = await (await fetch(`${base}/api/import/batches`, { headers: { cookie: await login(c.it) } })).json(); assert.ok(list.find((b: any) => b.id === a1.data.batch_id && b.can_undo));
  const ok = await fetch(`${base}/api/import/batches/${a1.data.batch_id}/undo`, { method: 'POST', headers: { cookie: await login(c.it) } }); assert.equal(ok.status, 201);
  assert.equal((await sql((q) => q('select count(*)::int as n from persons pe join patients p on p.person_id = pe.id where pe.full_name like $1', [`Undo % ${s}`])))[0].n, 0);
  // a second batch, then an appointment for one of its patients: the undo is refused
  const a2 = await upload(c.it, '/api/import/patients/run', file, { mapping: { name: 0, phone: 1 } }); assert.equal(a2.data.add, 2);
  const pid = (await sql((q) => q('select p.id from patients p join persons pe on pe.id = p.person_id where pe.full_name = $1', [`Undo One ${s}`])))[0].id;
  await c.appointment(pid, new Date(Date.now() + 86400000));
  const no = await fetch(`${base}/api/import/batches/${a2.data.batch_id}/undo`, { method: 'POST', headers: { cookie: await login(c.it) } }); assert.equal(no.status, 400); assert.match((await no.json()).message, /used or changed since/);
  // an older batch cannot be undone at all
  const a3 = await upload(c.it, '/api/import/patients/run', csvText(`Name\nOld Batch ${s}\n`), { mapping: { name: 0 } });
  await sql((q) => q("update import_batches set created_at = now() - interval '8 days' where id = $1", [a3.data.batch_id]));
  const late = await fetch(`${base}/api/import/batches/${a3.data.batch_id}/undo`, { method: 'POST', headers: { cookie: await login(c.it) } }); assert.equal(late.status, 400); assert.match((await late.json()).message, /within 7 days/);
});

test('import: an Excel price list built here: added with prices, existing ones updated, the default price list follows, and undone', async () => {
  const s = c.stamp.slice(-4);
  const xlsx = writeXlsx([['Code', 'Service', 'الاسم بالعربي', 'Category', 'Price'], [`X${s}1`, `Zirconia crown ${s}`, 'تاج زيركون', 'Crown', 5500], [`X${s}2`, `Scaling ${s}`, 'تنظيف جير', 'Perio', '800'], [`X${s}3`, `Odd ${s}`, '', 'Astrology', 100], [`X${s}4`, `No price ${s}`, '', '', '']]);
  assert.deepEqual(readTable(xlsx).rows[0], [`X${s}1`, `Zirconia crown ${s}`, 'تاج زيركون', 'Crown', '5500']);
  const read = await upload(c.it, '/api/import/procedures/read', xlsx, undefined, 'prices.xlsx'); assert.equal(read.status, 201); assert.deepEqual(read.data.mapping, { code: 0, name: 1, name_ar: 2, category: 3, price: 4 });
  const run = await upload(c.it, '/api/import/procedures/run', xlsx, { mapping: read.data.mapping }, 'prices.xlsx'); assert.equal(run.status, 201, JSON.stringify(run.data));
  assert.deepEqual([run.data.add, run.data.error], [2, 2]); assert.deepEqual(reasons(run.data.rows), [`4:${REASONS.badCategory}`, `5:${REASONS.noPrice}`]);
  const p = (await sql((q) => q("select p.price::int, i.price::int as list from procedures p join price_list_items i on i.procedure_id = p.id join price_lists l on l.id = i.price_list_id and l.is_default where p.code = $1", [`X${s}1`])))[0];
  assert.deepEqual([p.price, p.list], [5500, 5500]);
  const upd = await upload(c.it, '/api/import/procedures/run', writeXlsx([['Code', 'Service', 'Price'], [`X${s}1`, `Zirconia crown ${s}`, 6000]]), { mapping: { code: 0, name: 1, price: 2 }, on_existing: 'update' });
  assert.equal(upd.data.update, 1);
  assert.equal((await sql((q) => q('select price::int from procedures where code = $1', [`X${s}1`])))[0].price, 6000);
  await fetch(`${base}/api/import/batches/${upd.data.batch_id}/undo`, { method: 'POST', headers: { cookie: await login(c.it) } });
  assert.equal((await sql((q) => q('select price::int from procedures where code = $1', [`X${s}1`])))[0].price, 5500, 'undo put the old price back');
});

test('import: staff get a temporary password shown once, appointments only in the future and only for known patients, doctors and rooms', async () => {
  const s = c.stamp.slice(-4), email = `newdoc.${s}@import.test`;
  const staff = await upload(c.it, '/api/import/staff/run', csvText(`Name,Email,Group,Doctor\nDr. New ${s},${email},Reception,yes\nBad Group,x.${s}@import.test,Astronauts,no\nNo Mail,,Reception,no\n`), { mapping: { name: 0, email: 1, group: 2, doctor: 3 } });
  assert.equal(staff.status, 201, JSON.stringify(staff.data)); assert.deepEqual([staff.data.add, staff.data.error], [1, 2]);
  assert.equal(staff.data.passwords.length, 1); assert.equal(staff.data.passwords[0].email, email);
  assert.equal((await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: staff.data.passwords[0].password }) })).status, 201, 'the temporary password works');
  const log = (await sql((q) => q("select summary from audit_log where entity_id = $1", [staff.data.batch_id])))[0]; assert.doesNotMatch(log.summary, new RegExp(staff.data.passwords[0].password));
  // appointments
  const pat = await c.patient({ name: `مريض مواعيد ${s}`, phone: '+201077700000' });
  const [{ file_no }] = await sql((q) => q('select file_no from patients where id = $1', [pat.id]));
  const day = new Date(Date.now() + 10 * 86400000), d = `${String(day.getUTCDate()).padStart(2, '0')}/${String(day.getUTCMonth() + 1).padStart(2, '0')}/${day.getUTCFullYear()}`;
  const appts = csvText([`رقم ملف المريض,موبايل المريض,التاريخ,الساعة,الدكتور`, `${file_no},,${d},10:30,`, `,01077700000,${d},6:00 م,`, `999999,,${d},10:00,`, `${file_no},,01/01/2020,10:00,`, `${file_no},,${d},25:00,`, `${file_no},,${d},11:00,Dr. Nobody`].join('\n'));
  const run = await upload(c.it, '/api/import/appointments/run', appts, { mapping: { patient_file_no: 0, patient_phone: 1, date: 2, time: 3, doctor: 4 } });
  assert.equal(run.status, 201, JSON.stringify(run.data)); assert.deepEqual([run.data.add, run.data.error], [2, 4]);
  assert.deepEqual(reasons(run.data.rows), [`4:${REASONS.unknownPatient}`, `5:${REASONS.past}`, `6:${REASONS.badTime}`, `7:${REASONS.unknownDoctor}`]);
  const times = (await sql((q) => q("select to_char(starts_at at time zone 'Africa/Cairo', 'HH24:MI') as t, extract(epoch from ends_at - starts_at)::int / 60 as m from appointments where patient_id = $1 order by starts_at", [pat.id]))).map((r: any) => `${r.t}/${r.m}`);
  assert.deepEqual(times, ['10:30/30', '18:00/30'], 'Cairo time, 30 minutes by default');
  const twice = await upload(c.it, '/api/import/appointments/check', appts, { mapping: { patient_file_no: 0, patient_phone: 1, date: 2, time: 3, doctor: 4 } }); assert.equal(twice.data.skip, 2, 'the same appointments are not booked twice');
});

test('import: limits, permissions and the wall between organisations', async () => {
  const big = csvText('Name\n' + Array.from({ length: 50001 }, (_, i) => `P${i}`).join('\n'));
  const r = await upload(c.it, '/api/import/patients/check', big, { mapping: { name: 0 } }); assert.equal(r.status, 400); assert.match(r.data.message, /more than 50,000 rows/);
  assert.equal((await upload(c.it, '/api/import/patients/check', csvText('Mobile\n0100\n'), { mapping: { phone: 0 } })).data.message, REASONS.noNameColumn, 'a column for the name must be chosen');
  assert.equal((await upload(c.viewer, '/api/import/patients/read', csvText('Name\nX\n'))).status, 403);
  // what one clinic imports never reaches another
  const before = (await other.sql((q) => q('select count(*)::int as n from patients')))[0].n;
  await upload(c.it, '/api/import/patients/run', csvText(`Name\nWall ${c.stamp}\n`), { mapping: { name: 0 } });
  assert.equal((await other.sql((q) => q('select count(*)::int as n from patients')))[0].n, before);
  assert.equal((await other.sql((q) => q('select count(*)::int as n from import_batches')))[0].n, 0);
  const theirs = await (await fetch(`${base}/api/import/batches`, { headers: { cookie: await login(other.it) } })).json(); assert.deepEqual(theirs, []);
  const mine = (await sql((q) => q('select id from import_batches limit 1')))[0];
  assert.equal((await fetch(`${base}/api/import/batches/${mine.id}/undo`, { method: 'POST', headers: { cookie: await login(other.it) } })).status, 400, 'another clinic cannot undo it');
  // a lab keeps no patients: the patient import is closed to it, the staff import is open
  const lab = (await tx({}, (q) => q("select id from organisations where type = 'dental_lab' limit 1")))[0];
  if (lab) {
    const labIt = 'it@deltalab.test';
    const pr = await upload(labIt, '/api/import/patients/read', csvText('Name\nX\n')); assert.equal(pr.status, 403);
    assert.equal((await upload(labIt, '/api/import/staff/read', csvText('Name,Email\nX,x@y.test\n'))).status, 201);
  }
  // the templates download in both languages and both formats, and read back with the same headings
  for (const [fmt, lang] of [['csv', 'en'], ['xlsx', 'ar']]) {
    const t = await fetch(`${base}/api/import/patients/template?format=${fmt}&lang=${lang}`, { headers: { cookie: await login(c.it) } }); assert.equal(t.status, 200);
    const back = readTable(Buffer.from(await t.arrayBuffer())); assert.deepEqual(guessMapping('patients', back.headers).name, 1); assert.equal(back.rows.length, 2);
  }
  assert.equal((await writeCsv([['a']])).toString('utf8').charCodeAt(0), 0xfeff, 'CSV templates carry the byte order mark so Excel reads Arabic');
  // the go live list is for IT; on a server that holds the sample organisations it says so
  assert.equal((await fetch(`${base}/api/go-live`, { headers: { cookie: await login(c.viewer) } })).status, 403);
  const gl = await (await fetch(`${base}/api/go-live`, { headers: { cookie: await login(c.it) } })).json();
  const sample = gl.items.find((i: any) => i.key === 'no_sample'); assert.equal(sample.done, false); assert.match(sample.info, /Smile Point Clinics/); assert.equal(gl.ready, false);
});
