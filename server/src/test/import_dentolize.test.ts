/**
 * Import of a Dentolize patient export (the clinics' current system). The headings are the 73 headings of a real export received on
 * 5 December 2026; every value below is invented. The real export itself is never kept in the repository.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool } from '../db/db';
import { guessMapping, knownExport, normalisePhone, REASONS } from '../modules/importer';
import { OwnClinic, makeClinic } from './ownclinic';

const DENTOLIZE_HEADERS = ['#', 'First Name', 'Last Name', 'Patient ID', 'ID', 'Phone Number', 'Phone Number Valid', 'Secondary Number', 'Email', 'Insurance Company', 'Pending', 'Gender', 'Marital Status', 'Tax', 'Member/Policy #', 'Group #', 'CRT #', 'Insured', 'Insurance Limit', 'Unlimited', 'Approval Required', 'Insurance Percentage', 'Insurance Card Expiry Date', 'Insurance Start Month', 'Disabled', 'Details', 'Emergency First Name', 'Emergency Last Name', 'Emergency Phone Number', 'Emergency Secondary Phone Number', 'Referral Details', 'Nationality', 'Emergency Address', 'Relationship', 'Country', 'Address', 'Address Valid', 'Title', 'Date of Birth', 'Total Payments', 'Remaining', 'Total Insurance', 'Balance', 'Referral', 'Birthday Valid', 'Job', 'Referral Subtype', 'National ID', 'Pending Medical Confirmation', 'Remaining Pulses / Sessions', 'First Payment Date', 'Due Date', 'Last Payment Date', 'Points', 'Doctor', 'Branch', 'Price List Group', 'Created', 'Last Updated', 'Created By', 'Last Updated By', 'From User', 'From Patient', 'Active Appointment', 'Last Appointment Date', 'Last Appointment Status', 'Last Appointment Room', 'Prev Appointment', 'Prev Appointment Date', 'Prev Appointment Status', 'Prev Appointment Room', 'Last Appointment', 'patientTags'];
let app: any, base = '', c: OwnClinic;
before(async () => { app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; c = await makeClinic('dentolize', () => base); });
after(async () => { await app.close(); await pool.end(); });
const cookies: Record<string, string> = {};
async function login(who: string) {
  if (!cookies[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); assert.equal(r.status, 201); cookies[who] = (r.headers.get('set-cookie') ?? '').split(';')[0]; }
  return cookies[who];
}
async function upload(path: string, file: Buffer, opts?: any) {
  const headers: Record<string, string> = { cookie: await login(c.it), 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent('Patients (1) - 566.csv') };
  if (opts) headers['x-import-options'] = encodeURIComponent(JSON.stringify(opts));
  const r = await fetch(base + path, { method: 'POST', headers, body: new Uint8Array(file) }); const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* */ } return { status: r.status, data };
}
const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
function exportFile(rows: Partial<Record<string, string>>[]) {
  const lines = [DENTOLIZE_HEADERS.map(q).join(','), ...rows.map((r, i) => DENTOLIZE_HEADERS.map((h) => q(h === '#' ? String(i + 1) : r[h] ?? '')).join(','))];
  return Buffer.from('﻿' + lines.join('\r\n') + '\r\n', 'utf8');
}

test('Dentolize: its headings are recognised and mapped column by column, and its phone format is read', () => {
  assert.equal(DENTOLIZE_HEADERS.length, 73); assert.equal(knownExport(DENTOLIZE_HEADERS)?.name, 'Dentolize');
  const m = guessMapping('patients', DENTOLIZE_HEADERS), col = (k: string) => DENTOLIZE_HEADERS[m[k]];
  assert.equal(col('file_no'), 'ID', 'its own patient number, not the mostly empty "Patient ID"'); assert.equal(col('first_name'), 'First Name'); assert.equal(col('last_name'), 'Last Name');
  assert.equal(m.name, undefined); assert.equal(col('phone'), 'Phone Number'); assert.equal(col('phone2'), 'Secondary Number'); assert.equal(col('birth_date'), 'Date of Birth'); assert.equal(col('branch'), 'Branch');
  assert.ok(!Object.values(m).includes(DENTOLIZE_HEADERS.indexOf('National ID')), 'the national ID is never imported');
  const ap = guessMapping('appointments', DENTOLIZE_HEADERS); assert.equal(DENTOLIZE_HEADERS[ap.date], 'Last Appointment Date'); assert.equal(DENTOLIZE_HEADERS[ap.status], 'Last Appointment Status'); assert.equal(ap.time, undefined);
  for (const [raw, want] of [['+20_1012345678', '+201012345678'], ['20_1012345678', '+201012345678'], ['+20_01012345678', '+201012345678'], ['+971_501234567', '+971501234567'], ['+20_101234', null]] as const) assert.equal(normalisePhone(raw), want, raw);
  // a file that is not from Dentolize is guessed as before
  assert.equal(knownExport(['الاسم', 'الموبايل']), null);
});

test('Dentolize: patients are imported with joined names, family numbers kept apart, impossible birth dates dropped, and the rest in the notes', async () => {
  const s = Number(c.stamp.slice(-4)), id = (n: number) => String(70000 + s * 10 + n);
  await c.sql((qq: any) => qq("update branches set name = 'Sheraton Branch' where id = (select id from branches order by name limit 1)"));
  const rows = [
    { ID: id(1), 'First Name': 'منى', 'Last Name': 'عادل حسن', 'Phone Number': '+20_1011112222', 'Phone Number Valid': 'True', Gender: 'female', 'Date of Birth': '25/03/1990 00:00:00', Branch: 'Sheraton Branch', Referral: 'instagram', Title: 'ms', Nationality: 'EG', Country: 'EG', Doctor: 'Dr Invented One', Created: '04/11/2026 16:04:00', Remaining: '1600', Details: 'تحب المواعيد الصبح', patientTags: 'vip' },
    { ID: id(2), 'First Name': 'يوسف', 'Last Name': 'عادل حسن', 'Phone Number': '+20_1011112222', Gender: 'male', 'Date of Birth': '01/01/1826 00:00:00', Branch: 'Sheraton Branch', Referral: 'patient referral', 'Referral Details': 'اخته منى', Country: 'EG', Created: '05/11/2026 10:00:00', Remaining: '0' },
    { ID: id(3), 'First Name': 'Invented', 'Last Name': 'Visitor', 'Phone Number': '+971_501234567', 'Secondary Number': '+20_01033334444', Nationality: 'PS', Country: 'AE', Branch: 'Sheraton Branch', Created: '06/11/2026 12:00:00' },
    { ID: id(4), 'First Name': 'رحاب', 'Last Name': '', 'Phone Number': '+20_101234', 'Phone Number Valid': 'False', Branch: 'Sheraton Branch' },
    { ID: id(5), 'First Name': 'منى', 'Last Name': 'عادل حسن', 'Phone Number': '+20_1011112222', Branch: 'Sheraton Branch' },
    { ID: id(6), 'First Name': 'سامي', 'Last Name': 'فوزي', 'Phone Number': '+20_1099998888', Branch: 'Zayed - Branch' },
  ];
  const file = exportFile(rows), read = await upload('/api/import/patients/read', file); assert.equal(read.status, 201, JSON.stringify(read.data));
  const opts = { mapping: read.data.mapping, on_existing: 'skip' };
  const dry = await upload('/api/import/patients/check', file, opts); assert.equal(dry.status, 201, JSON.stringify(dry.data));
  const by = (n: number) => dry.data.rows.find((r: any) => r.line === n + 1);
  assert.deepEqual([dry.data.add, dry.data.skip, dry.data.error], [4, 0, 2]);
  assert.ok(by(2).warnings?.includes(REASONS.warnSharedPhone), 'a brother on his sister\'s number is kept, with a warning');
  assert.ok(by(2).warnings.includes(REASONS.warnBirth), 'a birth year of 1826 is dropped');
  assert.deepEqual(by(4).warnings, [REASONS.warnPhone]);
  assert.equal(by(5).reason, REASONS.dupInFile, 'the same name on the same number is the same person twice');
  assert.equal(by(6).reason, REASONS.unknownBranch, 'a branch that does not exist here is shown, not guessed');
  assert.ok(dry.data.notes.some((n: string) => /^Dentolize export recognised/.test(n)));
  const run = await upload('/api/import/patients/run', file, opts); assert.equal(run.status, 201, JSON.stringify(run.data)); assert.equal(run.data.add, 4);
  const got = await c.sql((qq: any) => qq('select p.file_no, pe.full_name, pe.phone, pe.phone2, pe.birth_date::text as birth, pe.gender, p.referral, p.notes from patients p join persons pe on pe.id = p.person_id where p.file_no = any($1::int[]) order by p.file_no', [[1, 2, 3, 4].map((n) => Number(id(n)))]));
  assert.deepEqual(got.map((r: any) => [r.file_no, r.full_name, r.phone, r.birth, r.gender]), [
    [Number(id(1)), 'منى عادل حسن', '+201011112222', '1990-03-25', 'female'], [Number(id(2)), 'يوسف عادل حسن', '+201011112222', null, 'male'],
    [Number(id(3)), 'Invented Visitor', '+971501234567', null, null], [Number(id(4)), 'رحاب', null, null, null]]);
  assert.equal(got[2].phone2, '+201033334444');
  assert.match(got[0].notes, /تحب المواعيد الصبح/); assert.match(got[0].notes, /Title: ms/); assert.match(got[0].notes, /Tags in the old system: vip/); assert.match(got[0].notes, /Doctor in the old system: Dr Invented One/);
  assert.match(got[0].notes, /Registered in the old system on 2026-11-04/); assert.match(got[0].notes, /Balance left in the old system: 1600 \(not imported as an invoice\)/); assert.doesNotMatch(got[0].notes, /Nationality|Country/, 'Egypt is not written in the notes');
  assert.doesNotMatch(got[1].notes ?? '', /Balance left/, 'a zero balance is not written'); assert.match(got[1].notes, /Referral details: اخته منى/); assert.equal(got[1].referral, 'patient referral');
  assert.match(got[2].notes, /Nationality: PS/); assert.match(got[2].notes, /Country: AE/);
  assert.match(got[3].notes, /Mobile as written in the old system: \+20_101234/);
  // importing the same export again finds everyone by the Dentolize number and adds nobody twice
  const again = await upload('/api/import/patients/check', file, opts); assert.deepEqual([again.data.add, again.data.skip], [0, 4]);
});

test('Dentolize: the last appointment of each patient becomes a future appointment only when it is still open', async () => {
  const s = Number(c.stamp.slice(-4)), id = (n: number) => String(80000 + s * 10 + n), when = (days: number) => { const d = new Date(Date.now() + days * 86400000); return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()} 18:00:00`; };
  await c.sql((qq: any) => qq("update branches set name = 'Sheraton Branch' where id = (select id from branches order by name limit 1)"));
  const rows = [
    { ID: id(1), 'First Name': 'أمل', 'Last Name': 'سعيد', 'Phone Number': '+20_1022223333', Branch: 'Sheraton Branch', 'Last Appointment Date': when(3), 'Last Appointment Status': 'Open', 'Last Appointment Room': 'Diagnosis - 1' },
    { ID: id(2), 'First Name': 'نادر', 'Last Name': 'سعيد', 'Phone Number': '+20_1033334444', Branch: 'Sheraton Branch', 'Last Appointment Date': when(4), 'Last Appointment Status': 'Canceled', 'Last Appointment Room': 'Clinic #1' },
    { ID: id(3), 'First Name': 'هالة', 'Last Name': 'سعيد', 'Phone Number': '+20_1044445555', Branch: 'Sheraton Branch', 'Last Appointment Date': when(-5), 'Last Appointment Status': 'No Show' },
    { ID: id(4), 'First Name': 'كمال', 'Last Name': 'سعيد', 'Phone Number': '+20_1055556666', Branch: 'Sheraton Branch', 'Last Appointment Date': when(-2), 'Last Appointment Status': 'Open' },
    { ID: id(5), 'First Name': 'سلمى', 'Last Name': 'سعيد', 'Phone Number': '+20_1066667777', Branch: 'Sheraton Branch', 'Last Appointment Date': when(6), 'Last Appointment Status': 'Waiting List' },
    { ID: id(6), 'First Name': 'رامي', 'Last Name': 'سعيد', 'Phone Number': '+20_1077778888', Branch: 'Sheraton Branch' },
    { ID: id(7), 'First Name': 'منى', 'Last Name': 'سعيد', 'Phone Number': '+20_10777', Branch: 'Sheraton Branch', 'Last Appointment Date': when(5), 'Last Appointment Status': 'Confirmed' },
  ];
  const file = exportFile(rows);
  const pr = await upload('/api/import/patients/run', file, { mapping: guessMapping('patients', DENTOLIZE_HEADERS) }); assert.equal(pr.data.add, 7);
  const opts = { mapping: guessMapping('appointments', DENTOLIZE_HEADERS) };
  const dry = await upload('/api/import/appointments/check', file, opts); assert.equal(dry.status, 201, JSON.stringify(dry.data));
  const by = (n: number) => dry.data.rows.find((r: any) => r.line === n + 1);
  assert.equal(by(1).status, 'add'); assert.match(by(1).label, / 18:00$/, 'the time is read from the date column'); assert.deepEqual(by(1).warnings, [REASONS.warnRoom], 'a room that does not exist here is left out, the appointment kept');
  assert.equal(by(2).reason, REASONS.cancelledInFile); assert.equal(by(3).reason, REASONS.cancelledInFile); assert.equal(by(4).reason, REASONS.past);
  assert.equal(by(5).reason, REASONS.waitingList, 'the waiting list has no booked time'); assert.deepEqual([by(6).status, by(6).reason], ['skip', REASONS.noAppointment], 'a patient who never had an appointment is not an error');
  assert.equal(by(7).status, 'add', 'the Dentolize number finds the patient even when the mobile number is broken');
  const run = await upload('/api/import/appointments/run', file, opts); assert.equal(run.data.add, 2);
});
