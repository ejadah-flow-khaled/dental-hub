/**
 * Tests for a radiology centre that is its own organisation on the hub, linked to clinics by a code (radlink.ts).
 * Smile Point is the clinic, Nile Scan is the centre, Delta Dental is a second clinic and the outsider. The test owns its link, its cards and its referrals.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';

const CLINIC = 'it@smilepoint.test', DOCTOR = 'dr.hany@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test';
const CENTRE = 'it@nilescan.test', RADIOLOGIST = 'dr.radiology@nilescan.test', RADIOGRAPHER = 'radiographer@nilescan.test', RECEPTION = 'reception@nilescan.test';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const stamp = Date.now(), question = `Lower left pain, rule out a lesion ${stamp}`, month = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).slice(0, 7);
let app: any, base = '', clinicOrg = '', centreOrg = '', otherOrg = '', pat: any, pat2: any, otherPat: any, card: any, labCard: any, looseCard: any, otherCard: any, code = '', linkId = '', otherLinkId = '';
let order: any, ref: any, centrePatient = '', earlierFile = '', foreignFile = '', box: any;
const jar: Record<string, string> = {};
async function api(who: string, method: string, path: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; headers.cookie = jar[who];
  const r = await fetch(base + path, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()), txt = buf.toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, txt, buf };
}
const asOrgQ = <T>(orgId: string, fn: (q: (sql: string, p?: any[]) => Promise<any[]>) => Promise<T>) => tx({ orgId } as any, fn);
const myOrder = async (id = order.id) => (await api(DOCTOR, 'GET', `/api/rad-orders/${id}`)).data;
const centreRef = async (id = ref.id) => (await asOrgQ(centreOrg, (q) => q('select * from rad_referrals where id = $1', [id])))[0];
/** Sends a referral as the dentist and returns the clinic's referral with the centre's row. */
async function send(over: any = {}, patient = pat) {
  const r = await api(DOCTOR, 'POST', '/api/rad-orders', { patient_id: patient.id, centre_id: card.id, image_type: 'Panoramic', question, urgency: 'routine', payer: 'clinic', confirm: true, ...over });
  assert.equal(r.status, 201, r.txt); const o = await myOrder(r.data.id);
  return { o, r: (await asOrgQ(centreOrg, (q) => q('select * from rad_referrals where source_order_id = $1', [o.id])))[0] };
}
async function pictures(patientId: string, n = 2) {
  const s = await api(RADIOGRAPHER, 'POST', '/api/r/studies', { patient_id: patientId, kind: 'panoramic', title: `Panoramic ${stamp}` }); assert.equal(s.status, 201, s.txt);
  for (let i = 0; i < n; i++) assert.equal((await api(RADIOGRAPHER, 'POST', `/api/studies/${s.data.id}/files`, undefined, { type: 'image/png', name: `pano-${i + 1}.png`, data: PNG })).status, 201);
  return s.data.id as string;
}

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const org = async (like: string) => (await pool.query('select id from organisations where name like $1', [like])).rows[0].id;
  clinicOrg = await org('Smile%'); centreOrg = await org('Nile Scan%'); otherOrg = await org('Delta Dental Clinic');
  // two seeded patients of the clinic far down the list, with a mobile number and a full birth date; the test adds no patient to the clinics
  const pick = (o: string, off: number) => asOrgQ(o, (q) => q(`select p.id, p.file_no, pe.full_name, pe.gender, pe.phone, pe.birth_date::text as birth_date, extract(year from pe.birth_date)::int as birth_year, p.medical_alert, p.insurance_company
    from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null and pe.phone is not null and pe.birth_date is not null and to_char(pe.birth_date, 'MM-DD') <> '01-01' order by p.file_no offset $1 limit 2`, [off]));
  [pat, pat2] = await pick(clinicOrg, 9000 + (stamp % 400)); [otherPat] = await pick(otherOrg, 20 + (stamp % 20));
  card = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'radiology', name: `Hub scan centre ${stamp}` })).data; looseCard = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'radiology', name: `Unlinked scan centre ${stamp}` })).data;
  labCard = (await api(CLINIC, 'POST', '/api/r/associates', { kind: 'lab', name: `Not a centre ${stamp}` })).data; otherCard = (await api(OTHER, 'POST', '/api/r/associates', { kind: 'radiology', name: `Delta scan centre ${stamp}` })).data;
  box = (await api(CLINIC, 'POST', '/api/r/treasuries', { name: `Radiology bills box ${stamp}`, kind: 'cash', opening: 5000 })).data;
  // one earlier picture of the patient (to tick), and a picture of ANOTHER patient (must be refused)
  const s1 = (await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pat.id, kind: 'periapical', title: `Earlier picture ${stamp}`, teeth: [36] })).data; earlierFile = (await api(DOCTOR, 'POST', `/api/studies/${s1.id}/files`, undefined, { type: 'image/png', name: 'earlier.png', data: PNG })).data.id;
  const s2 = (await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pat2.id, kind: 'periapical', title: `Other patient picture ${stamp}` })).data; foreignFile = (await api(DOCTOR, 'POST', `/api/studies/${s2.id}/files`, undefined, { type: 'image/png', name: 'other.png', data: PNG })).data.id;
  assert.ok(card.id && otherCard.id && earlierFile && foreignFile && box.id);
});
after(async () => {
  // leave no live link behind, so the next run can link again
  await api(CLINIC, 'DELETE', `/api/associates/${card.id}/rad-link`); if (otherLinkId) await api(CENTRE, 'POST', `/api/radiology/links/${otherLinkId}/unlink`);
  await api(CLINIC, 'DELETE', `/api/r/associates/${looseCard.id}`); await api(CLINIC, 'DELETE', `/api/r/associates/${labCard.id}`); await api(CLINIC, 'DELETE', `/api/r/treasuries/${box.id}`);
  await app.close(); await pool.end();
});

test('link: the centre shows a code; a wrong code, a lab code and a lab card are refused, a clinic has no centre code; the right code links the centre card', async () => {
  const l = await api(CENTRE, 'GET', '/api/radiology/link'); assert.equal(l.status, 200); code = l.data.code; assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await api(RADIOGRAPHER, 'GET', '/api/radiology/link')).data.code, code, 'the radiographer manages referrals, so sees the code'); assert.equal((await api(VIEWER, 'GET', '/api/radiology/link')).status, 403);
  // a clinic has no centre code of its own (the centre's work is a centre's), and a lab code is not a centre code
  const own = await api(CLINIC, 'GET', '/api/radiology/link'); assert.equal(own.status, 403); assert.equal(own.data.code, 'wrong_organisation_type');
  const labCode = (await api('it@deltalab.test', 'GET', '/api/labprod/link')).data.code; assert.match(labCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal((await api(VIEWER, 'POST', `/api/associates/${card.id}/rad-link`, { code })).status, 403, 'a viewer cannot link');
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${card.id}/rad-link`, { code: 'AAAA-BBBB' })).status, 400, 'unknown code');
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${card.id}/rad-link`, { code: labCode })).status, 400, 'a lab code is not a centre code');
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${labCard.id}/rad-link`, { code })).status, 400, 'a lab card is not a radiology centre');
  const ok = await api(CLINIC, 'POST', `/api/associates/${card.id}/rad-link`, { code: code.toLowerCase().replace('-', '') }); assert.equal(ok.status, 201, ok.txt); assert.match(ok.data.centre, /Nile Scan/);
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${card.id}/rad-link`, { code })).status, 400, 'already linked');
  assert.equal((await api(CLINIC, 'POST', `/api/associates/${looseCard.id}/rad-link`, { code })).status, 400, 'one live link per clinic and centre');
  const row = (await api(CLINIC, 'GET', `/api/r/associates?f_kind=radiology&q=${encodeURIComponent('Hub scan centre ' + stamp)}`)).data.rows.find((r: any) => r.id === card.id); assert.equal(row.hub_linked, true); assert.match(row.hub_lab, /Nile Scan/);
  const mine = (await api(CENTRE, 'GET', '/api/radiology/link')).data.clinics.filter((c: any) => /Smile/.test(c.clinic_name) && !c.unlinked_at); assert.equal(mine.length, 1); linkId = mine[0].id;
  // the second clinic links too: the centre now has two clinics
  assert.equal((await api(OTHER, 'POST', `/api/associates/${otherCard.id}/rad-link`, { code })).status, 201);
  otherLinkId = (await api(CENTRE, 'GET', '/api/radiology/link')).data.clinics.find((c: any) => /Delta/.test(c.clinic_name) && !c.unlinked_at).id;
  const log = await asOrgQ(centreOrg, (q) => q(`select summary from audit_log where entity = 'rad_link' and entity_id = $1`, [linkId])); assert.ok(log.some((r: any) => /Smile Point.*linked/.test(r.summary)), 'the centre has an audit line');
});

test('prices: the centre gives one clinic its own price; each clinic reads only the price it pays', async () => {
  assert.equal((await api(RECEPTION, 'PUT', '/api/radiology/prices', { image_type: 'Panoramic', price: 250 })).status, 200); assert.equal((await api(VIEWER, 'PUT', '/api/radiology/prices', { image_type: 'Panoramic', price: 1 })).status, 403);
  assert.equal((await api(CENTRE, 'PUT', '/api/radiology/prices', { image_type: 'Panoramic', price: 200, link_id: linkId })).status, 200);
  assert.equal((await api(CENTRE, 'PUT', '/api/radiology/prices', { image_type: 'Hologram', price: 5 })).status, 400); assert.equal((await api(CENTRE, 'PUT', '/api/radiology/prices', { image_type: 'CBCT', price: -1 })).status, 400);
  assert.equal((await api(CENTRE, 'PUT', '/api/radiology/prices', { image_type: 'Panoramic', price: 5, link_id: randomUUID() })).status, 404, 'a link of another centre cannot be named');
  const seen = (await api(CENTRE, 'GET', `/api/radiology/prices?link=${linkId}`)).data.types.find((t: any) => t.image_type === 'Panoramic'); assert.equal(Number(seen.price), 250); assert.equal(Number(seen.clinic_price), 200);
  const a = (await api(DOCTOR, 'GET', `/api/associates/${card.id}/rad-prices`)).data; assert.equal(a.linked, true); assert.equal(Number(a.types.find((t: any) => t.image_type === 'Panoramic').price), 200);
  const b = await api(OTHER, 'GET', `/api/associates/${otherCard.id}/rad-prices`); assert.equal(Number(b.data.types.find((t: any) => t.image_type === 'Panoramic').price), 250, 'the other clinic pays the centre price');
  assert.ok(b.data.types.every((t: any) => Number(t.price) !== 200) && !/clinic_price/.test(b.txt), 'and never reads the price given to the first clinic'); assert.equal((await api(OTHER, 'GET', `/api/associates/${card.id}/rad-prices`)).status, 404, 'a card of another clinic does not exist for it');
  assert.equal((await api(DOCTOR, 'GET', `/api/associates/${looseCard.id}/rad-prices`)).data.linked, false);
  assert.equal((await asOrgQ(clinicOrg, (q) => q('select count(*)::int as n from rad_prices')))[0].n, 0, 'the price table belongs to the centre: a clinic reads no row of it directly');
});

test('send: only the listed facts cross to the centre, asserted field by field; everything else stays in the clinic', async () => {
  const pv = await api(DOCTOR, 'GET', `/api/patients/${pat.id}/rad-referral-preview`); assert.equal(pv.status, 200);
  assert.deepEqual(pv.data.patient, { name: pat.full_name, gender: pat.gender, birth_year: pat.birth_year, phone: pat.phone }); assert.ok(pv.data.crosses.length >= 5 && /history/.test(pv.data.never));
  assert.ok(pv.data.centres.some((c: any) => c.id === card.id) && !pv.data.centres.some((c: any) => c.id === looseCard.id), 'only linked centres are offered'); assert.ok(pv.data.files.some((f: any) => f.id === earlierFile) && !pv.data.files.some((f: any) => f.id === foreignFile));
  const body = { patient_id: pat.id, centre_id: card.id, image_type: 'Panoramic', region: 'Lower left', teeth: [36, 37], question, urgency: 'urgent', payer: 'clinic', attach_file_ids: [earlierFile] };
  assert.equal((await api(DOCTOR, 'POST', '/api/rad-orders', body)).status, 400, 'the dentist must confirm what will be sent');
  assert.equal((await api(VIEWER, 'POST', '/api/rad-orders', { ...body, confirm: true })).status, 403);
  assert.equal((await api(CLINIC, 'POST', '/api/rad-orders', { ...body, confirm: true })).status, 400, 'someone who is not a dentist must name the referring dentist');
  assert.equal((await api(DOCTOR, 'POST', '/api/rad-orders', { ...body, confirm: true, centre_id: looseCard.id })).status, 400, 'a centre that is not linked');
  assert.equal((await api(DOCTOR, 'POST', '/api/rad-orders', { ...body, confirm: true, centre_id: labCard.id })).status, 404, 'a lab card is not a centre');
  assert.equal((await api(DOCTOR, 'POST', '/api/rad-orders', { ...body, confirm: true, attach_file_ids: [foreignFile] })).status, 400, 'a picture of another patient cannot be attached');
  assert.equal((await api(DOCTOR, 'POST', '/api/rad-orders', { ...body, confirm: true, question: ' ' })).status, 400); assert.equal((await api(DOCTOR, 'POST', '/api/rad-orders', { ...body, confirm: true, image_type: 'Hologram' })).status, 400);
  const sent = await api(DOCTOR, 'POST', '/api/rad-orders', { ...body, confirm: true }); assert.equal(sent.status, 201, sent.txt);
  order = await myOrder(sent.data.id); assert.equal(order.state, 'sent'); assert.equal(order.dentist, 'Dr. Hany Fathy'); assert.equal(Number(order.price), 200, 'the clinic pays, so it sees the price it will be charged'); assert.equal(order.attached, 1);
  ref = await centreRef((await asOrgQ(centreOrg, (q) => q('select id from rad_referrals where source_order_id = $1', [order.id])))[0].id);
  // ---- the centre's referral, field by field
  assert.equal(ref.status, 'received'); assert.equal(ref.dentist, 'Dr. Hany Fathy'); assert.equal(ref.dentist_phone, null); assert.equal(ref.image_type, 'Panoramic'); assert.equal(ref.region, 'Lower left'); assert.deepEqual(ref.teeth, [36, 37]);
  assert.equal(ref.question, question); assert.equal(ref.urgency, 'urgent'); assert.equal(ref.payer, 'clinic'); assert.equal(Number(ref.price), 200); assert.match(ref.source_clinic, /Smile Point/); assert.equal(ref.source_order_number, order.number); assert.equal(ref.note, null);
  // ---- the centre's own patient record: name, sex, YEAR of birth, mobile, and nothing else
  centrePatient = ref.patient_id; assert.notEqual(centrePatient, pat.id);
  const [cp] = await asOrgQ(centreOrg, (q) => q(`select p.*, pe.id as pe_id, pe.full_name, pe.full_name_en, pe.gender, pe.phone, pe.phone2, pe.birth_date::text as birth_date, pe.national_id_hash, pe.national_id_enc from patients p join persons pe on pe.id = p.person_id where p.id = $1`, [centrePatient]));
  assert.equal(cp.full_name, pat.full_name); assert.equal(cp.gender, pat.gender); assert.equal(cp.phone, pat.phone); assert.equal(cp.birth_date, `${pat.birth_year}-01-01`); assert.notEqual(cp.birth_date, pat.birth_date, 'the day and month of birth did not cross');
  for (const k of ['full_name_en', 'phone2', 'national_id_hash', 'national_id_enc', 'email', 'address', 'medical_alert', 'insurance_company', 'insurance_policy', 'assigned_doctor_id', 'title', 'marital_status', 'lead_stage']) assert.equal(cp[k], null, `${k} did not cross`);
  assert.deepEqual(cp.tags, []); assert.equal(Number(cp.balance), 0); assert.equal(Number(cp.total_paid), 0); assert.equal(cp.referral, 'Clinic referral');
  const samePerson = (await asOrgQ(clinicOrg, (q) => q('select person_id from patients where id = $1', [pat.id])))[0].person_id; assert.notEqual(cp.pe_id, samePerson, 'the centre got a record of its own, not the clinic\'s person record');
  // ---- pictures: only the ticked one
  const cs = await asOrgQ(centreOrg, (q) => q(`select s.id, s.kind, s.title, s.source_name, (select count(*)::int from study_files f where f.study_id = s.id) as files from studies s where s.patient_id = $1`, [centrePatient]));
  assert.equal(cs.length, 1); assert.equal(cs[0].files, 1); assert.equal(cs[0].kind, 'periapical'); assert.match(cs[0].title, /Earlier pictures sent by Smile Point/);
  const cf = (await asOrgQ(centreOrg, (q) => q('select id from study_files where study_id = $1', [cs[0].id])))[0].id; const got = await api(RADIOGRAPHER, 'GET', `/api/files/${cf}`); assert.equal(got.status, 200); assert.ok(got.buf.equals(PNG), 'the ticked picture really is in the centre\'s archive');
  // ---- nothing else of the clinic is in the centre
  for (const t of ['invoices', 'operations', 'appointments', 'tooth_conditions', 'rad_orders']) assert.equal((await asOrgQ(centreOrg, (q) => q(`select count(*)::int as n from ${t} where patient_id in ($1, $2)`, [pat.id, centrePatient])))[0].n, 0, `no ${t} in the centre`);
  // ---- the walls
  assert.equal((await api(CENTRE, 'GET', `/api/rad-orders/${order.id}`)).status, 403, 'the centre does not read the clinic\'s referral'); assert.equal((await api(OTHER, 'GET', `/api/rad-orders/${order.id}`)).status, 404);
  { const r = await api(DOCTOR, 'GET', '/api/r/rad-referrals?pageSize=100'); assert.equal(r.status, 403, 'the clinic does not see inside the centre'); assert.equal(r.data.code, 'wrong_organisation_type'); }
  for (const t of ['rad_orders', 'rad_referrals']) assert.equal((await asOrgQ(randomUUID(), (q) => q(`select count(*)::int as n from ${t} where id in ($1, $2)`, [order.id, ref.id])))[0].n, 0, 'a third organisation sees nothing');
  // ---- both sides wrote it down
  assert.ok((await asOrgQ(centreOrg, (q) => q(`select summary from audit_log where entity = 'referral' and entity_id = $1`, [ref.id]))).some((r: any) => /received from Smile Point.*1 earlier picture/.test(r.summary)));
  assert.ok((await asOrgQ(clinicOrg, (q) => q(`select summary from audit_log where entity = 'rad_order' and entity_id = $1`, [order.id]))).some((r: any) => /sent to .* on the hub.*name, sex, year of birth, mobile/.test(r.summary)));
  // a second referral for the same person lands on the same record in the centre
  const again = await send({ payer: 'patient', image_type: 'CBCT' }); assert.equal(again.r.patient_id, centrePatient); assert.equal(again.o.price, null, 'the patient pays at the centre: no price crosses to the clinic'); assert.equal(Number(again.r.price), 1200);
  assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${again.o.id}/cancel`, { reason: 'Sent twice by mistake' })).status, 201);
});

test('live state and cancel: the clinic sees booked and arrived; it cancels alone only before the patient arrives; the centre cancels with a reason', async () => {
  const when = new Date(Date.now() + 86400000).toISOString();
  assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${ref.id}`, { status: 'booked', booked_for: when })).status, 200);
  let o = await myOrder(); assert.equal(o.state, 'booked'); assert.equal(new Date(o.booked_for).toISOString(), when);
  for (const b of [{ patient_id: randomUUID() }, { dentist: 'Someone else' }, { image_type: 'CBCT' }, { status: 'received' }]) assert.equal((await api(CENTRE, 'PATCH', `/api/r/rad-referrals/${ref.id}`, b)).status, 400, `the centre cannot change ${Object.keys(b)[0]}`);
  // a referral of its own, still only booked: the clinic cancels it and the centre reads why
  const early = await send(); assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${early.o.id}/cancel`, { reason: ' ' })).status, 400, 'a reason is needed'); assert.equal((await api(VIEWER, 'POST', `/api/rad-orders/${early.o.id}/cancel`, { reason: 'x y z' })).status, 403);
  assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${early.o.id}/cancel`, { reason: 'Patient travelled' })).status, 201);
  assert.equal((await myOrder(early.o.id)).state, 'cancelled'); const er = await centreRef(early.r.id); assert.equal(er.status, 'cancelled'); assert.match(er.cancel_reason, /Cancelled by the clinic: Patient travelled/);
  assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${early.o.id}/cancel`, { reason: 'again' })).status, 400); assert.equal((await api(CENTRE, 'PATCH', `/api/r/rad-referrals/${early.r.id}`, { status: 'booked' })).status, 400, 'a cancelled referral stays cancelled');
  // the patient arrives: now the clinic asks the centre to cancel
  assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${ref.id}`, { status: 'checked_in' })).status, 200); o = await myOrder(); assert.equal(o.state, 'arrived');
  const no = await api(DOCTOR, 'POST', `/api/rad-orders/${order.id}/cancel`, { reason: 'Changed my mind' }); assert.equal(no.status, 400); assert.match(no.data.message, /already arrived.*Ask the centre to cancel/); assert.equal((await myOrder()).state, 'arrived');
  // the centre cancels another one, with a reason the clinic reads
  const third = await send({ payer: 'patient' }); assert.equal((await api(RECEPTION, 'POST', `/api/rad-referrals/${third.r.id}/cancel`, { reason: '' })).status, 400);
  assert.equal((await api(RECEPTION, 'POST', `/api/rad-referrals/${third.r.id}/cancel`, { reason: 'The machine is out of service this week' })).status, 201);
  const t3 = await myOrder(third.o.id); assert.equal(t3.state, 'cancelled'); assert.equal(t3.cancelled_by, 'the centre'); assert.match(t3.cancel_reason, /out of service/);
});

test('delivery: pictures are copied once, the signed report once, and a corrected report arrives as a new version beside the old one', async () => {
  const clinicStudies = () => asOrgQ(clinicOrg, (q) => q(`select s.id, s.kind, s.title, s.source_name, s.patient_id, (select count(*)::int from study_files f where f.study_id = s.id and f.deleted_at is null) as files from studies s where s.rad_order_id = $1 and s.deleted_at is null`, [order.id]));
  const clinicReports = () => asOrgQ(clinicOrg, (q) => q(`select id, title, status, version, supersedes, findings, impression, source_name, source_signed_by, study_id, patient_id from reports where rad_order_id = $1 and deleted_at is null order by version`, [order.id]));
  assert.equal((await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${ref.id}/deliver-pictures`)).status, 400, 'no pictures yet');
  const study = await pictures(centrePatient);
  assert.equal((await api(RADIOGRAPHER, 'PATCH', `/api/r/rad-referrals/${ref.id}`, { study_id: study, status: 'acquired' })).status, 200); assert.equal((await myOrder()).state, 'taken');
  assert.equal((await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${ref.id}/deliver`)).status, 400, 'no signed report yet'); assert.equal((await clinicStudies()).length, 0);
  assert.equal((await api(VIEWER, 'POST', `/api/rad-referrals/${ref.id}/deliver-pictures`)).status, 403); assert.equal((await api(CLINIC, 'POST', `/api/rad-referrals/${ref.id}/deliver-pictures`)).status, 403, 'the clinic cannot press the centre\'s button');
  // ---- "Deliver pictures now"
  const d1 = await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${ref.id}/deliver-pictures`); assert.equal(d1.status, 201, d1.txt); assert.equal(d1.data.pictures, true);
  let o = await myOrder(); assert.equal(o.state, 'delivered'); assert.ok(o.delivered_at && o.study_id); assert.equal(o.report_versions, 0); assert.equal(o.files.length, 2); assert.equal(o.seen_at, null);
  let st = await clinicStudies(); assert.equal(st.length, 1); assert.equal(st[0].files, 2); assert.equal(st[0].kind, 'panoramic'); assert.equal(st[0].patient_id, pat.id); assert.match(st[0].source_name, /Nile Scan/); assert.match(st[0].title, /Panoramic from Nile Scan/);
  const bytes = await api(DOCTOR, 'GET', `/api/files/${o.files[0].id}`); assert.equal(bytes.status, 200); assert.ok(bytes.buf.equals(PNG), 'the picture file really is in the clinic\'s archive');
  const d2 = await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${ref.id}/deliver-pictures`); assert.equal(d2.status, 201); assert.equal(d2.data.delivered, false); assert.equal((await clinicStudies()).length, 1, 'pressing twice copies nothing twice');
  assert.equal((await api(RECEPTION, 'POST', `/api/rad-referrals/${ref.id}/cancel`, { reason: 'too late now' })).status, 400, 'delivered pictures cannot be cancelled'); assert.equal((await api(RECEPTION, 'PATCH', `/api/r/rad-referrals/${ref.id}`, { status: 'cancelled' })).status, 400);
  // ---- the alert in the clinic, until someone opens the result
  const alerts = async () => (await api(DOCTOR, 'GET', '/api/alerts')).data.filter((a: any) => a.kind === 'rad_result' && a.id === order.id);
  assert.equal((await alerts()).length, 1); assert.equal((await api(DOCTOR, 'POST', `/api/rad-orders/${order.id}/seen`)).status, 201); assert.equal((await alerts()).length, 0);
  // ---- the radiologist writes and signs: the report follows by itself
  const rep = await api(RADIOLOGIST, 'POST', '/api/r/reports', { patient_id: centrePatient, study_id: study, title: `Panoramic report ${stamp}`, findings: 'Periapical radiolucency at 36.', impression: 'Chronic apical periodontitis 36.', recommendations: 'Endodontic assessment.' }); assert.equal(rep.status, 201, rep.txt);
  assert.equal((await api(RADIOGRAPHER, 'POST', `/api/reports/${rep.data.id}/sign`)).status, 403, 'only the dentist of the centre signs');
  assert.equal((await api(RADIOLOGIST, 'POST', `/api/reports/${rep.data.id}/sign`)).status, 201);
  let rs = await clinicReports(); assert.equal(rs.length, 1); assert.equal(rs[0].status, 'signed'); assert.equal(rs[0].version, 1); assert.equal(rs[0].supersedes, null); assert.equal(rs[0].findings, 'Periapical radiolucency at 36.'); assert.equal(rs[0].source_signed_by, 'Dr. Amal Sabry');
  assert.match(rs[0].source_name, /Nile Scan/); assert.equal(rs[0].study_id, o.study_id); assert.equal(rs[0].patient_id, pat.id);
  o = await myOrder(); assert.equal(o.report_versions, 1); assert.equal(o.reports.length, 1); assert.equal((await alerts()).length, 1, 'a new alert for the report');
  let r = await centreRef(); assert.equal(r.status, 'delivered'); assert.equal(r.report_id, rep.data.id); assert.ok(r.reported_at && r.delivered_at && r.pictures_delivered_at);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/reports/${rs[0].id}`, { impression: 'changed in the clinic' })).status, 400, 'the delivered report is signed and locked in the clinic');
  assert.equal((await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${ref.id}/deliver`)).data.delivered, false); assert.equal((await clinicReports()).length, 1); assert.equal((await clinicStudies()).length, 1);
  assert.equal((await api(RADIOGRAPHER, 'PATCH', `/api/r/rad-referrals/${ref.id}`, { note: 'delivered by hand as well' })).status, 200); assert.equal((await myOrder()).state, 'delivered', 'a later edit in the centre does not move the clinic\'s state back');
  // ---- a corrected report: a NEW signed report at the centre, version 2 in the clinic, version 1 untouched
  const fix = await api(RADIOLOGIST, 'POST', '/api/r/reports', { patient_id: centrePatient, study_id: study, title: `Panoramic report ${stamp}`, findings: 'Periapical radiolucency at 37, not 36.', impression: 'Chronic apical periodontitis 37.' });
  assert.equal((await api(RADIOLOGIST, 'POST', `/api/reports/${fix.data.id}/sign`)).status, 201);
  rs = await clinicReports(); assert.equal(rs.length, 2); assert.equal(rs[1].version, 2); assert.equal(rs[1].supersedes, rs[0].id); assert.match(rs[1].title, /corrected, version 2/); assert.match(rs[1].findings, /37, not 36/);
  assert.equal(rs[0].findings, 'Periapical radiolucency at 36.', 'the first version is still there, unchanged'); assert.equal((await myOrder()).report_versions, 2); assert.equal((await clinicStudies()).length, 1);
  // ---- written down on both sides
  assert.ok((await asOrgQ(clinicOrg, (q) => q(`select summary from audit_log where entity = 'rad_order' and entity_id = $1`, [order.id]))).some((x: any) => /delivered referral .*corrected report \(version 2\)/.test(x.summary)));
  assert.ok((await asOrgQ(centreOrg, (q) => q(`select summary from audit_log where entity = 'referral' and entity_id = $1`, [ref.id]))).some((x: any) => /Delivered to the clinic.*pictures/.test(x.summary)));
  // a report signed for a referral that has no pictures yet delivers nothing and still signs
  const bare = await send({ payer: 'patient' }); const lone = await api(RADIOLOGIST, 'POST', '/api/r/reports', { patient_id: centrePatient, title: `Opinion without pictures ${stamp}`, findings: 'f', impression: 'i' });
  await api(RADIOLOGIST, 'PATCH', `/api/r/rad-referrals/${bare.r.id}`, { report_id: lone.data.id }); assert.equal((await api(RADIOLOGIST, 'POST', `/api/reports/${lone.data.id}/sign`)).status, 201); assert.equal((await myOrder(bare.o.id)).state, 'sent');
  r = await centreRef(bare.r.id); assert.equal(r.pictures_delivered_at, null);
});

test('money: the clinic pays by one statement that becomes one bill; nothing is billed twice; the patient who pays at the centre crosses nothing', async () => {
  const bills = () => asOrgQ(clinicOrg, (q) => q(`select id, title, amount, paid, source, rad_statement_number from expenses where associate_id = $1 and deleted_at is null`, [card.id]));
  const totals = async () => { const b = await bills(); return { n: b.length, amount: b.reduce((t: number, x: any) => t + Number(x.amount), 0), paid: b.reduce((t: number, x: any) => t + Number(x.paid), 0) }; };
  assert.deepEqual(await totals(), { n: 0, amount: 0, paid: 0 }, 'delivery alone bills nothing in the clinic');
  // a second delivered referral that the clinic pays, and one the patient pays at the centre
  const second = await send({ image_type: 'CBCT' }); const st2 = await pictures(centrePatient, 1);
  assert.equal((await api(RADIOGRAPHER, 'PATCH', `/api/r/rad-referrals/${second.r.id}`, { study_id: st2, status: 'acquired' })).status, 200); assert.equal((await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${second.r.id}/deliver-pictures`)).status, 201);
  const cash = await send({ payer: 'patient' }); const st3 = await pictures(centrePatient, 1);
  await api(RADIOGRAPHER, 'PATCH', `/api/r/rad-referrals/${cash.r.id}`, { study_id: st3, status: 'acquired', paid: true }); assert.equal((await api(RADIOGRAPHER, 'POST', `/api/rad-referrals/${cash.r.id}/deliver-pictures`)).status, 201);
  const co = await myOrder(cash.o.id); assert.equal(co.state, 'delivered'); assert.equal(co.price, null); assert.equal(co.statement_number, null);
  // ---- what the centre can bill this clinic for this month
  const can = await api(CENTRE, 'GET', `/api/radiology/statements/billable?link=${linkId}&month=${month}`); assert.equal(can.status, 200, can.txt);
  const mine = can.data.rows.filter((x: any) => [ref.id, second.r.id, cash.r.id].includes(x.id)); assert.deepEqual(mine.map((x: any) => x.id).sort(), [ref.id, second.r.id].sort(), 'the referral the patient paid is not billable to the clinic');
  assert.equal((await api(CENTRE, 'GET', `/api/radiology/statements/billable?link=${otherLinkId}&month=${month}`)).data.rows.some((x: any) => x.id === ref.id), false, 'not under another clinic');
  assert.equal((await api(VIEWER, 'POST', '/api/radiology/statements', { link_id: linkId, month })).status, 403); assert.equal((await api(CENTRE, 'POST', '/api/radiology/statements', { link_id: linkId, month: '2026-13' })).status, 400);
  const made = await api(CENTRE, 'POST', '/api/radiology/statements', { link_id: linkId, month }); assert.equal(made.status, 201, made.txt); const expected = can.data.total; assert.equal(Number(made.data.total), Number(expected)); assert.ok(made.data.lines >= 2);
  assert.equal((await api(CENTRE, 'POST', '/api/radiology/statements', { link_id: linkId, month })).status, 400, 'nothing left to bill: every referral is on one statement only');
  await assert.rejects(asOrgQ(centreOrg, (q) => q('insert into rad_statement_lines(org_id, statement_id, referral_id, price) values ($1,$2,$3,1)', [centreOrg, made.data.id, ref.id])), /duplicate key/, 'the database itself refuses a second line for the same referral');
  assert.deepEqual(await totals(), { n: 0, amount: 0, paid: 0 }, 'a draft statement bills nothing');
  assert.equal((await api(CENTRE, 'PATCH', `/api/r/rad-referrals/${ref.id}`, { price: 999 })).status, 400, 'a price on a statement cannot change');
  // ---- issue: ONE bill in the clinic
  assert.equal((await api(CENTRE, 'POST', `/api/radiology/statements/${made.data.id}/issue`)).status, 201); assert.equal((await api(CENTRE, 'POST', `/api/radiology/statements/${made.data.id}/issue`)).status, 400, 'issued once');
  assert.equal((await api(CENTRE, 'DELETE', `/api/radiology/statements/${made.data.id}`)).status, 400, 'an issued statement is locked');
  let b = await bills(); assert.equal(b.length, 1); assert.equal(Number(b[0].amount), Number(expected)); assert.equal(b[0].source, 'rad_statement'); assert.match(b[0].title, /Radiology statement \d+ from Nile Scan/);
  assert.equal((await myOrder()).statement_number, b[0].rad_statement_number); assert.equal((await myOrder(second.o.id)).statement_number, b[0].rad_statement_number);
  assert.equal((await api(CLINIC, 'PATCH', `/api/r/expenses/${b[0].id}`, { amount: 1 })).status, 400, 'the clinic cannot change the centre\'s bill'); assert.equal((await api(CLINIC, 'DELETE', `/api/r/expenses/${b[0].id}`)).status, 400);
  await assert.rejects(asOrgQ(clinicOrg, (q) => q(`insert into expenses(org_id, title, amount, rad_statement_id) values ($1, 'again', 1, $2)`, [clinicOrg, made.data.id])), /duplicate key/, 'the database refuses a second bill for the same statement');
  // ---- the clinic pays: the centre sees it
  const pay = await api(CLINIC, 'POST', `/api/expenses/${b[0].id}/pay`, { amount: 120, treasury_id: box.id }); assert.equal(pay.status, 201, pay.txt);
  let s = (await api(CENTRE, 'GET', `/api/radiology/statements/${made.data.id}`)).data; assert.equal(Number(s.paid), 120); assert.equal(s.pay_status, 'part_paid'); assert.equal(s.status, 'issued'); assert.ok(s.lines.length >= 2);
  const cs = (await api(CLINIC, 'GET', `/api/associates/${card.id}/rad-statements`)).data; assert.equal(cs.length, 1); assert.equal(cs[0].pay_status, 'part_paid'); assert.equal(cs[0].expense_id, b[0].id); assert.ok(cs[0].lines.some((l: any) => l.order_number === order.number));
  assert.equal((await api(CLINIC, 'DELETE', `/api/expense-payments/${pay.data.id}`)).status, 200); s = (await api(CENTRE, 'GET', `/api/radiology/statements/${made.data.id}`)).data; assert.equal(Number(s.paid), 0); assert.equal(s.pay_status, 'unpaid');
  assert.deepEqual(await totals(), { n: 1, amount: Number(expected), paid: 0 }, 'after everything: one bill, the statement total, nothing twice');
  assert.deepEqual((await api(OTHER, 'GET', `/api/associates/${otherCard.id}/rad-statements`)).data, [], 'the other clinic sees no statement of the first');
  assert.equal((await api(OTHER, 'GET', `/api/radiology/statements/${made.data.id}`)).status, 403, 'and cannot open it as if it were a centre');
  assert.ok((await asOrgQ(centreOrg, (q) => q(`select summary from audit_log where entity = 'rad_statement' and entity_id = $1`, [made.data.id]))).some((x: any) => /issued to Smile Point/.test(x.summary)));
  assert.ok((await asOrgQ(clinicOrg, (q) => q(`select summary from audit_log where entity = 'expense' and entity_id = $1`, [b[0].id]))).some((x: any) => /Bill from Nile Scan/.test(x.summary)));
});

test('walls and unlink: each clinic sees only its own referrals, the centre counts both, and ending the link stops new referrals but keeps what was delivered', async () => {
  // the second clinic sends its own referral; a person who is not a dentist names the dentist
  const dr = (await asOrgQ(otherOrg, (q) => q(`select u.id, u.name from memberships m join users u on u.id = m.user_id where m.org_id = $1 and m.is_doctor order by u.name limit 1`, [otherOrg])))[0];
  const theirs = await api(OTHER, 'POST', '/api/rad-orders', { patient_id: otherPat.id, centre_id: otherCard.id, doctor_id: dr.id, image_type: 'Panoramic', question: `Wisdom teeth before surgery ${stamp}`, payer: 'patient', confirm: true }); assert.equal(theirs.status, 201, theirs.txt);
  assert.equal((await api(OTHER, 'POST', '/api/rad-orders', { patient_id: otherPat.id, centre_id: otherCard.id, doctor_id: (await asOrgQ(clinicOrg, (q) => q(`select user_id from memberships where org_id = $1 and is_doctor limit 1`, [clinicOrg])))[0].user_id, image_type: 'Panoramic', question: 'a dentist of another clinic', confirm: true })).status, 400);
  const a = (await api(DOCTOR, 'GET', '/api/rad-orders')).data, b = (await api(OTHER, 'GET', '/api/rad-orders')).data;
  assert.ok(a.some((x: any) => x.id === order.id) && !a.some((x: any) => x.id === theirs.data.id)); assert.ok(b.some((x: any) => x.id === theirs.data.id) && !b.some((x: any) => x.id === order.id));
  assert.equal((await api(OTHER, 'GET', `/api/rad-orders/${order.id}`)).status, 404); assert.equal((await api(OTHER, 'POST', `/api/rad-orders/${order.id}/cancel`, { reason: 'not mine' })).status, 404);
  assert.equal((await api(OTHER, 'GET', `/api/patients/${pat.id}/rad-referral-preview`)).status, 404, 'another clinic cannot preview this patient');
  assert.equal((await api(DOCTOR, 'GET', `/api/rad-orders?patient=${pat.id}`)).data.every((x: any) => x.patient_id === pat.id), true);
  // the centre sees both clinics in its list and its numbers, each under its own name
  const rows = (await api(CENTRE, 'GET', `/api/r/rad-referrals?f_hub=yes&pageSize=100`)).data.rows; assert.ok(rows.some((x: any) => x.id === ref.id && /Smile/.test(x.source_clinic)) && rows.some((x: any) => /Delta/.test(x.source_clinic)));
  const stats = (await api(CENTRE, 'GET', '/api/radiology/clinic-stats')).data; assert.ok(stats.some((x: any) => /Smile/.test(x.clinic) && x.delivered >= 3) && stats.some((x: any) => /Delta/.test(x.clinic)));
  { const r = await api(DOCTOR, 'GET', '/api/radiology/clinic-stats'); assert.equal(r.status, 403, 'a clinic asking the same address gets nothing of the centre'); assert.equal(r.data.code, 'wrong_organisation_type'); }
  // the centre never reads the clinic: not its referral rows, not the delivered copies, not the patient
  for (const [t, col, v] of [['rad_orders', 'id', order.id], ['studies', 'rad_order_id', order.id], ['reports', 'rad_order_id', order.id], ['patients', 'id', pat.id]] as const) assert.equal((await asOrgQ(centreOrg, (q) => q(`select count(*)::int as n from ${t} where ${col} = $1`, [v])))[0].n, 0, `the centre reads no ${t} of the clinic`);
  assert.equal((await api(CENTRE, 'GET', `/api/patients/${pat.id}`)).status, 404);
  // ---- unlink from the clinic side
  const delivered = (await myOrder()).study_id;
  assert.equal((await api(VIEWER, 'DELETE', `/api/associates/${card.id}/rad-link`)).status, 403); assert.equal((await api(CLINIC, 'DELETE', `/api/associates/${card.id}/rad-link`)).status, 200);
  const blocked = await api(DOCTOR, 'POST', '/api/rad-orders', { patient_id: pat.id, centre_id: card.id, image_type: 'Panoramic', question: 'after the link ended', confirm: true }); assert.equal(blocked.status, 400); assert.match(blocked.data.message, /not linked/);
  const o = await myOrder(); assert.equal(o.study_id, delivered); assert.equal(o.reports.length, 2); assert.equal((await api(DOCTOR, 'GET', `/api/files/${o.files[0].id}`)).status, 200, 'what was delivered stays in the clinic');
  assert.equal((await api(CLINIC, 'GET', `/api/associates/${card.id}/rad-statements`)).data.length, 1, 'the bill and its statement are still shown after the link ended');
  const ended = (await api(CENTRE, 'GET', '/api/radiology/link')).data.clinics.find((c: any) => c.id === linkId); assert.ok(ended.unlinked_at); assert.equal(ended.unlinked_by, 'the clinic');
  assert.ok((await asOrgQ(centreOrg, (q) => q(`select summary from audit_log where entity = 'rad_link' and action = 'delete'`))).some((x: any) => /Smile Point.*ended the hub link/.test(x.summary)));
  // ---- unlink from the centre side
  assert.equal((await api(RADIOGRAPHER, 'POST', `/api/radiology/links/${otherLinkId}/unlink`)).status, 201); assert.equal((await api(CENTRE, 'POST', `/api/radiology/links/${otherLinkId}/unlink`)).status, 404, 'already ended');
  const gone = (await api(OTHER, 'GET', `/api/r/associates?f_kind=radiology&q=${encodeURIComponent('Delta scan centre ' + stamp)}`)).data.rows.find((x: any) => x.id === otherCard.id); assert.equal(gone.hub_linked, false);
  assert.equal((await api(OTHER, 'POST', '/api/rad-orders', { patient_id: otherPat.id, centre_id: otherCard.id, doctor_id: dr.id, image_type: 'Panoramic', question: 'after the centre ended the link', confirm: true })).status, 400);
  assert.ok((await asOrgQ(otherOrg, (q) => q(`select summary from audit_log where entity = 'associate' and entity_id = $1`, [otherCard.id]))).some((x: any) => /radiology centre .* ended the hub link/.test(x.summary)));
});
