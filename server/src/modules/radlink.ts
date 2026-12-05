/**
 * Link between a clinic and a radiology centre that is its own organisation on the hub (the same idea as the lab link in lablink.ts).
 * The wall between organisations stays in place. The only crossing is `asOrg`: inside the caller's transaction the server switches to the other
 * organisation on purpose, does one small job, and switches back. Every crossing writes an audit line in BOTH organisations.
 *
 * WHAT CROSSES FROM THE CLINIC TO THE CENTRE (one list, shown to the dentist before sending, asserted field by field in hub_rad.test.ts):
 *   the patient's name, sex, YEAR of birth and mobile number (the centre has to book and identify the person), the referring dentist's name,
 *   the clinic's name and referral number, the picture type, region or teeth, the clinical question, urgency and who pays.
 *   Earlier pictures cross only when the dentist ticked them one by one. Nothing else: no medical history, no chart, no invoices, no file number.
 * WHAT COMES BACK: the live state of the referral, the booked time, the price when the clinic pays, and on delivery the pictures and each signed report.
 *
 * DELIVERY RULE: the pictures are copied ONCE into the clinic's patient file (one study per referral, guarded by a unique index); every signed report of the
 *   centre is copied once (unique on the centre's report id). A corrected report is a new signed report at the centre: it arrives as the next version and the
 *   earlier version stays in the clinic's file.
 * MONEY RULE: when the patient pays at the centre, no money fact crosses. When the clinic pays, nothing is billed at delivery; the centre's statement for a month
 *   lists the delivered referrals and, when issued, becomes ONE bill in the clinic. A referral can be on one statement only (unique referral_id on the lines),
 *   and a statement becomes one bill only (unique on the clinic's expenses), so nothing is billed twice.
 * CANCEL RULE: the clinic cancels by itself until the patient has arrived (states sent and booked). From arrival until the pictures are delivered it sends a
 *   cancellation request that the centre accepts (with a charge or none) or refuses (radcancel.ts). After delivery: a corrected report or a credit note.
 *   The centre can cancel a referral with a reason until pictures were delivered; the clinic sees the reason. While a request of the clinic is open,
 *   the referral does not move: no new status, no delivery, no cancel by the centre.
 * CREDIT NOTES: an issued statement is corrected by a credit note (radcancel.ts). Credit above what the clinic still owes waits for the next statement,
 *   which takes it off its bill when it is issued (carry_applied).
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { asOrg, newCode } from './lablink';
import { FILES_DIR } from './records.controller';
import { WAITING, creditWaiting, openRequest } from './radcancel';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
type Who = { orgId: string; userId?: string | null; name?: string };

export { newCode };
export const IMAGE_TYPES = ['Panoramic', 'Periapical', 'Bitewing', 'Cephalometric', 'CBCT'];
const STUDY_KIND: Record<string, string> = { Panoramic: 'panoramic', Periapical: 'periapical', Bitewing: 'bitewing', Cephalometric: 'cephalometric', CBCT: 'cbct' };
/** The centre's status of a referral, as the clinic reads it. */
const STATE: Record<string, string> = { received: 'sent', booked: 'booked', checked_in: 'arrived', acquired: 'taken', reported: 'reported', delivered: 'delivered', cancelled: 'cancelled' };
/** The sentences shown to the dentist before sending: exactly what will cross. */
export const CROSSES = ['Patient name', 'Sex', 'Year of birth (not the full date)', 'Mobile number', 'Name of the referring dentist', 'Picture type, region or teeth, clinical question, urgency and who pays'];
export const NEVER_CROSSES = 'Medical history, the tooth chart, invoices, the file number and other pictures are not sent.';

const log = (q: Q, orgId: string, userId: string | null | undefined, action: string, entity: string, id: string, summary: string) =>
  q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [orgId, userId ?? null, action, entity, id, summary]);
const orgName = async (q: Q, id: string) => (await q('select name from organisations where id = $1', [id]))[0]?.name ?? '';
const money = (n: any) => Math.round(Number(n || 0) * 100) / 100;
const isId = (s: any) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s ?? ''));
const clean = (s: any, max: number) => String(s ?? '').trim().slice(0, max);
const payStatus = (total: number, paid: number, zeroIsPaid = false) => (paid >= total && (total > 0 || zeroIsPaid) ? 'paid' : paid > 0 ? 'part_paid' : 'unpaid');

export async function activeRadLink(q: Q, centreOrg: string, clinicOrg: string) { return (await q('select id, associate_id from rad_links where centre_org_id = $1 and clinic_org_id = $2 and unlinked_at is null limit 1', [centreOrg, clinicOrg]))[0]; }
/** A link of this centre, live or ended. The centre always names a clinic through one of its own links, never through a raw organisation id. */
async function centreLink(q: Q, centreOrg: string, linkId: string, live = false) {
  if (!isId(linkId)) throw new BadRequestException('Choose the clinic');
  const [l] = await q('select id, clinic_org_id, clinic_name, associate_id, unlinked_at from rad_links where id = $1 and centre_org_id = $2', [linkId, centreOrg]);
  if (!l) throw new NotFoundException();
  if (live && l.unlinked_at) throw new BadRequestException('The link with this clinic ended. Link again before sending it prices or statements.');
  return l;
}
const lastLink = async (q: Q, centreOrg: string, clinicOrg: string) => (await q('select id, associate_id, unlinked_at from rad_links where centre_org_id = $1 and clinic_org_id = $2 order by unlinked_at nulls first, created_at desc limit 1', [centreOrg, clinicOrg]))[0];

// ------------------------------------------------------------------ prices

/** The price this clinic pays for one picture type at this centre: the clinic's own price when the centre gave it one, otherwise the centre's price. Run in the centre. */
async function priceFor(q: Q, clinicOrg: string, imageType: string): Promise<number> {
  const [p] = await q('select price from rad_prices where image_type = $1 and (clinic_org_id = $2 or clinic_org_id is null) order by clinic_org_id nulls last limit 1', [imageType, clinicOrg]);
  return p ? money(p.price) : 0;
}
/** Centre side: its price list, and beside it the price given to one linked clinic. */
export async function centrePrices(q: Q, centre: Who, linkId?: string) {
  const l = linkId ? await centreLink(q, centre.orgId, linkId) : null;
  const rows = await q(`select t.image_type, b.price, c.price as clinic_price from unnest($1::text[]) with ordinality t(image_type, n)
    left join rad_prices b on b.image_type = t.image_type and b.clinic_org_id is null left join rad_prices c on c.image_type = t.image_type and c.clinic_org_id = $2 order by t.n`, [IMAGE_TYPES, l?.clinic_org_id ?? null]);
  return { clinic: l?.clinic_name ?? null, ended: !!l?.unlinked_at, types: rows };
}
export async function setCentrePrice(q: Q, centre: Who, b: any) {
  const type = String(b.image_type ?? ''); if (!IMAGE_TYPES.includes(type)) throw new BadRequestException('Choose the picture type');
  const l = b.link_id ? await centreLink(q, centre.orgId, b.link_id, true) : null;
  if (b.price === null || b.price === undefined || b.price === '') {
    if (!l) throw new BadRequestException('Type the price');
    await q('delete from rad_prices where image_type = $1 and clinic_org_id = $2', [type, l.clinic_org_id]);
    await log(q, centre.orgId, centre.userId, 'delete', 'rad_price', l.id, `${type} for ${l.clinic_name}: back to the centre's own price`); return { price: null };
  }
  const price = Number(b.price); if (!(price >= 0) || price > 1e7) throw new BadRequestException('The price must be zero or more');
  await q(`insert into rad_prices(org_id, image_type, clinic_org_id, price, created_by) values ($1,$2,$3,$4,$5)
    on conflict (org_id, image_type, coalesce(clinic_org_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update set price = excluded.price, updated_at = now()`, [centre.orgId, type, l?.clinic_org_id ?? null, money(price), centre.userId ?? null]);
  await log(q, centre.orgId, centre.userId, 'update', 'rad_price', l?.id ?? centre.orgId, `${type}${l ? ` for ${l.clinic_name}` : ''}: ${money(price)}`); return { price: money(price) };
}
/** Clinic side: the centre's picture types with the price THIS clinic pays. The prices of other clinics never leave the centre. */
export async function clinicPrices(q: Q, clinic: Who, associateId: string) {
  const [as] = await q(`select id, name, hub_org_id from associates where id = $1 and kind = 'radiology' and deleted_at is null`, [associateId]); if (!as) throw new NotFoundException();
  if (!as.hub_org_id || !(await activeRadLink(q, as.hub_org_id, clinic.orgId))) return { linked: false, types: [] };
  const types = await asOrg(q, clinic.orgId, as.hub_org_id, () => q(`select t.image_type, coalesce(c.price, b.price) as price from unnest($1::text[]) with ordinality t(image_type, n)
    left join rad_prices b on b.image_type = t.image_type and b.clinic_org_id is null left join rad_prices c on c.image_type = t.image_type and c.clinic_org_id = $2 order by t.n`, [IMAGE_TYPES, clinic.orgId]));
  return { linked: true, types };
}

// ------------------------------------------------------------------ sending a referral

/** What would cross for this patient, for the confirmation step. Read in the clinic only. */
export async function referralPreview(q: Q, clinic: Who & { isDoctor?: boolean }, patientId: string) {
  const [p] = await q(`select p.id, p.branch_id, pe.full_name, pe.gender, extract(year from pe.birth_date)::int as birth_year, pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null`, [patientId]);
  if (!p) throw new NotFoundException();
  const centres = await q(`select a.id, a.name, a.name_ar from associates a where a.kind = 'radiology' and a.deleted_at is null and a.hub_org_id is not null and exists (select 1 from rad_links l where l.centre_org_id = a.hub_org_id and l.clinic_org_id = $1 and l.associate_id = a.id and l.unlinked_at is null) order by a.name`, [clinic.orgId]);
  const doctors = await q(`select u.id, u.name from memberships m join users u on u.id = m.user_id where m.org_id = $1 and m.is_doctor and m.deleted_at is null order by u.name`, [clinic.orgId]);
  const files = await q(`select f.id, f.name, f.mime, s.kind, s.taken_on, s.title from study_files f join studies s on s.id = f.study_id where s.patient_id = $1 and s.deleted_at is null and f.deleted_at is null and s.rad_order_id is null and (f.mime like 'image/%' or f.mime = 'application/dicom') order by s.taken_on desc, f.created_at limit 60`, [patientId]);
  return { patient: { name: p.full_name, gender: p.gender, birth_year: p.birth_year, phone: p.phone }, centres, doctors, files, crosses: CROSSES, never: NEVER_CROSSES, types: IMAGE_TYPES };
}

/** The clinic sends a referral to a linked centre. One transaction, written in both organisations. */
export async function sendReferral(q: Q, clinic: Who & { isDoctor?: boolean; branchOk?: (b: string) => boolean }, b: any) {
  if (b.confirm !== true) throw new BadRequestException('Confirm what will be sent to the centre before sending');
  if (!isId(b.patient_id)) throw new BadRequestException('Choose the patient'); if (!isId(b.centre_id)) throw new BadRequestException('Choose the radiology centre');
  const type = String(b.image_type ?? ''); if (!IMAGE_TYPES.includes(type)) throw new BadRequestException('Choose the picture type');
  const question = clean(b.question, 1000); if (question.length < 3) throw new BadRequestException('Write the clinical question for the centre');
  const urgency = b.urgency === 'urgent' ? 'urgent' : 'routine', payer = b.payer === 'clinic' ? 'clinic' : 'patient', region = clean(b.region, 200) || null;
  const teeth: number[] = Array.isArray(b.teeth) ? [...new Set<number>(b.teeth.map((x: any) => Number(x)).filter((x: number) => Number.isInteger(x) && x >= 11 && x <= 85))].slice(0, 32) : [];
  const [p] = await q(`select p.id, p.branch_id, pe.full_name, pe.gender, extract(year from pe.birth_date)::int as birth_year, pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null`, [b.patient_id]);
  if (!p) throw new NotFoundException(); if (clinic.branchOk && !clinic.branchOk(p.branch_id)) throw new BadRequestException('No access to the branch of this patient');
  if (!p.phone) throw new BadRequestException('The centre needs a mobile number to book the patient. Add it to the patient file first.');
  const [as] = await q(`select id, name, hub_org_id from associates where id = $1 and kind = 'radiology' and deleted_at is null`, [b.centre_id]); if (!as) throw new NotFoundException();
  if (!as.hub_org_id) throw new BadRequestException("This centre is not linked on the hub. Ask the centre for its link code and type it on the centre's card in Associates.");
  if (!(await activeRadLink(q, as.hub_org_id, clinic.orgId))) throw new BadRequestException('The link with this centre was ended. Link the centre again before sending referrals to it.');
  // the referring dentist: the sender when a dentist sends, otherwise a dentist of the clinic chosen on the form
  let doctorId = clinic.isDoctor ? clinic.userId : null, dentist = clinic.isDoctor ? clinic.name : '';
  if (isId(b.doctor_id)) { const [d] = await q('select u.id, u.name from memberships m join users u on u.id = m.user_id where m.org_id = $1 and m.user_id = $2 and m.is_doctor and m.deleted_at is null', [clinic.orgId, b.doctor_id]); if (!d) throw new BadRequestException('Choose a dentist of this clinic'); doctorId = d.id; dentist = d.name; }
  if (!doctorId || !dentist) throw new BadRequestException('Choose the referring dentist');
  // earlier pictures cross only when ticked, and only pictures of this patient
  const ticked: string[] = Array.isArray(b.attach_file_ids) ? [...new Set<string>(b.attach_file_ids.filter(isId))].slice(0, 20) : [];
  const files = ticked.length ? await q(`select f.id, f.name, f.mime, f.size, f.sha256, s.id as study_id, s.kind, s.taken_on, s.teeth from study_files f join studies s on s.id = f.study_id where f.id = any($1::uuid[]) and s.patient_id = $2 and s.deleted_at is null and f.deleted_at is null`, [ticked, p.id]) : [];
  if (files.length !== ticked.length) throw new BadRequestException('One of the ticked pictures does not belong to this patient');
  const me = await orgName(q, clinic.orgId);
  await q('select pg_advisory_xact_lock(hashtext($1))', [`rad_orders:${clinic.orgId}`]);
  const [o] = await q(`insert into rad_orders(org_id, branch_id, number, patient_id, centre_id, centre_org_id, centre_name, doctor_id, dentist, image_type, region, teeth, question, urgency, payer, attached_file_ids, created_by)
    values ($1,$2,(select coalesce(max(number), 0) + 1 from rad_orders),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id, number`,
    [clinic.orgId, p.branch_id, p.id, as.id, as.hub_org_id, as.name, doctorId, dentist, type, region, teeth, question, urgency, payer, files.map((f) => f.id), clinic.userId ?? null]);
  const copies: [string, string][] = [];
  const r = await asOrg(q, clinic.orgId, as.hub_org_id, async () => {
    await q('select pg_advisory_xact_lock(hashtext($1))', [`rad_referrals:${as.hub_org_id}`]);
    const [branch] = await q('select id from branches where deleted_at is null order by created_at limit 1');
    if (!branch) throw new BadRequestException('The centre has no branch yet and cannot receive referrals');
    // the centre's own record of this person: made the first time, found again for a later referral from the same clinic
    let [map] = await q('select patient_id from rad_patient_map where source_org_id = $1 and source_patient_id = $2', [clinic.orgId, p.id]);
    if (!map) {
      const [pe] = await q('insert into persons(full_name, birth_date, gender, phone) values ($1, $2, $3, $4) returning id', [p.full_name, p.birth_year ? `${p.birth_year}-01-01` : null, p.gender, p.phone]);
      const [np] = await q(`insert into patients(org_id, branch_id, person_id, file_no, referral, notes) values ($1,$2,$3,(select coalesce(max(file_no), 0) + 1 from patients),$4,$5) returning id`,
        [as.hub_org_id, branch.id, pe.id, 'Clinic referral', `Sent by ${me}. Only the year of birth was sent, so the birth date shows 1 January.`]);
      await q('insert into rad_patient_map(org_id, source_org_id, source_patient_id, patient_id) values ($1,$2,$3,$4)', [as.hub_org_id, clinic.orgId, p.id, np.id]);
      await log(q, as.hub_org_id, null, 'create', 'patient', np.id, `Patient record made for a referral from ${me}`);
      map = { patient_id: np.id };
    }
    const price = await priceFor(q, clinic.orgId, type);
    const [r] = await q(`insert into rad_referrals(org_id, branch_id, number, patient_id, dentist, image_type, price, status, source_org_id, source_order_id, source_clinic, source_order_number, region, teeth, question, urgency, payer)
      values ($1,$2,(select coalesce(max(number), 0) + 1 from rad_referrals),$3,$4,$5,$6,'received',$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id, number`,
      [as.hub_org_id, branch.id, map.patient_id, dentist, type, price, clinic.orgId, o.id, me, o.number, region, teeth, question, urgency, payer]);
    // ticked earlier pictures: one study in the centre per study they came from
    const made: Record<string, string> = {};
    for (const f of files) {
      if (!made[f.study_id]) made[f.study_id] = (await q(`insert into studies(org_id, branch_id, patient_id, kind, title, taken_on, teeth, note, source_org_id, source_name) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`,
        [as.hub_org_id, branch.id, map.patient_id, f.kind, `Earlier pictures sent by ${me}`, f.taken_on, f.teeth, `With referral ${r.number}`, clinic.orgId, me]))[0].id;
      const [nf] = await q('insert into study_files(org_id, study_id, name, mime, size, sha256) values ($1,$2,$3,$4,$5,$6) returning id', [as.hub_org_id, made[f.study_id], f.name, f.mime, f.size, f.sha256]);
      copies.push([path.join(FILES_DIR, clinic.orgId, f.id), path.join(FILES_DIR, as.hub_org_id, nf.id)]);
    }
    await log(q, as.hub_org_id, null, 'create', 'referral', r.id, `Referral received from ${me} (their referral ${o.number}): ${type}${files.length ? `, with ${files.length} earlier picture${files.length > 1 ? 's' : ''}` : ''}`);
    return { ...r, price };
  });
  await q('update rad_orders set hub_referral_id = $2, hub_referral_number = $3, price = $4 where id = $1', [o.id, r.id, r.number, payer === 'clinic' ? r.price : null]);
  await log(q, clinic.orgId, clinic.userId, 'create', 'rad_order', o.id, `Referral ${o.number} sent to ${as.name} on the hub (their referral ${r.number}): ${type}. Sent: name, sex, year of birth, mobile, dentist, clinical question${files.length ? `, ${files.length} earlier picture${files.length > 1 ? 's' : ''}` : ''}`);
  copyFiles(copies);
  return { id: o.id, number: o.number, referral_number: r.number, centre: as.name };
}
function copyFiles(copies: [string, string][]) {
  for (const [from, to] of copies) { if (!fs.existsSync(from)) throw new BadRequestException('A picture file is missing on the server, so nothing was sent'); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); }
}

// ------------------------------------------------------------------ the centre works on the referral, the clinic sees it

/** Rules for a referral that came from a clinic, checked before the centre saves a change. */
export async function checkHubReferral(q: Q, b: any, old: any) {
  if (!old?.source_org_id) { if (b.status === 'received') throw new BadRequestException('Only a referral that arrives from a linked clinic starts as received'); return; }
  for (const k of ['patient_id', 'dentist', 'image_type'] as const) if (b[k] !== undefined && b[k] !== old[k]) throw new BadRequestException('This referral came from a clinic on the hub. The patient, the referring dentist and the picture type are what the clinic sent and cannot be changed here.');
  if (b.status !== undefined && b.status !== old.status) {
    if (old.status === 'cancelled') throw new BadRequestException('This referral was cancelled');
    if (await openRequest(q, old.id)) throw new BadRequestException(WAITING);
    if (b.status === 'cancelled' && old.pictures_delivered_at) throw new BadRequestException('The pictures were already delivered to the clinic, so this referral cannot be cancelled');
    if (b.status === 'received') throw new BadRequestException('A referral cannot go back to received');
  }
  if (b.price !== undefined && Number(b.price) !== Number(old.price) && old.statement_id) throw new BadRequestException('This referral is on a statement. Its price cannot change.');
  if (b.price !== undefined && Number(b.price) !== Number(old.price) && old.status === 'cancelled') throw new BadRequestException('This referral was cancelled. Its price, the charge of the cancellation, cannot change.');
}

/** The centre changed a referral that came from a clinic: the clinic's referral shows the new state. Reaching reported or delivered delivers the result. */
export async function radReferralChanged(q: Q, centre: Who, id: string) {
  const [r] = await q('select id, number, status, booked_for, price, payer, source_org_id, source_order_id, cancel_reason, note, study_id, report_id, pictures_delivered_at from rad_referrals where id = $1', [id]);
  if (!r?.source_org_id) return;
  await q(`update rad_referrals set arrived_at = case when status in ('checked_in','acquired','reported','delivered') then coalesce(arrived_at, now()) else arrived_at end where id = $1`, [id]);
  if (['reported', 'delivered'].includes(r.status)) { await deliverToClinic(q, centre, id, true); return; }
  const me = await orgName(q, centre.orgId), state = STATE[r.status] ?? 'sent';
  await asOrg(q, centre.orgId, r.source_org_id, async () => {
    const [o] = await q('select id, state, number from rad_orders where id = $1 and hub_referral_id = $2 and deleted_at is null', [r.source_order_id, r.id]); if (!o) return;
    if (o.state === 'cancelled' || (o.state === 'delivered' && state !== 'cancelled')) { await q('update rad_orders set booked_for = $2, price = case when payer = $4 then $3 else price end, updated_at = now() where id = $1', [o.id, r.booked_for, money(r.price), 'clinic']); return; }
    await q(`update rad_orders set state = $2, state_at = case when state <> $2 then now() else state_at end, booked_for = $3, price = case when payer = 'clinic' then $4 else price end,
      cancel_reason = case when $2 = 'cancelled' then $5 else cancel_reason end, cancelled_by = case when $2 = 'cancelled' then 'the centre' else cancelled_by end, updated_at = now() where id = $1`,
      [o.id, state, r.booked_for, money(r.price), state === 'cancelled' ? clean(r.cancel_reason || r.note || 'No reason given', 500) : null]);
    if (o.state !== state) await log(q, r.source_org_id, null, 'update', 'rad_order', o.id, `Referral ${o.number} at ${me}: ${state}`);
  });
}

/** The centre cancels a referral that came from a clinic, with a reason the clinic reads. */
export async function centreCancel(q: Q, centre: Who, id: string, reason: any) {
  const why = clean(reason, 500); if (why.length < 3) throw new BadRequestException('Write the reason. The clinic will read it.');
  const [r] = await q('select id, number, status, source_org_id, pictures_delivered_at from rad_referrals where id = $1 and deleted_at is null', [id]); if (!r) throw new NotFoundException();
  if (!r.source_org_id) throw new BadRequestException('This referral did not come from a clinic on the hub');
  if (r.status === 'cancelled') throw new BadRequestException('This referral was already cancelled');
  if (r.pictures_delivered_at) throw new BadRequestException('The pictures were already delivered to the clinic, so this referral cannot be cancelled');
  if (await openRequest(q, id)) throw new BadRequestException(WAITING);
  await q(`update rad_referrals set status = 'cancelled', cancel_reason = $2, cancelled_at = now(), updated_at = now() where id = $1`, [id, why]);
  await log(q, centre.orgId, centre.userId, 'update', 'referral', id, `Referral ${r.number} cancelled by the centre: ${why}`);
  await radReferralChanged(q, centre, id); return { ok: true };
}

/** The clinic cancels its referral. Allowed until the patient has arrived at the centre. */
export async function clinicCancel(q: Q, clinic: Who & { branchOk?: (b: string) => boolean }, orderId: string, reason: any) {
  const why = clean(reason, 500); if (why.length < 3) throw new BadRequestException('Write the reason. The centre will read it.');
  const [o] = await q('select id, number, branch_id, state, centre_org_id, centre_name, hub_referral_id from rad_orders where id = $1 and deleted_at is null', [orderId]); if (!o) throw new NotFoundException();
  if (clinic.branchOk && !clinic.branchOk(o.branch_id)) throw new BadRequestException('No access to this branch');
  if (o.state === 'cancelled') throw new BadRequestException('This referral was already cancelled');
  const me = await orgName(q, clinic.orgId);
  const refused = await asOrg(q, clinic.orgId, o.centre_org_id, async () => {
    const [r] = await q('select id, number, status, pictures_delivered_at from rad_referrals where id = $1 and source_order_id = $2 for update', [o.hub_referral_id, o.id]); if (!r) return 'gone';
    if (r.status !== 'cancelled' && r.pictures_delivered_at) return 'delivered';
    if (!['received', 'booked'].includes(r.status)) return r.status;
    await q(`update rad_referrals set status = 'cancelled', cancel_reason = $2, cancelled_at = now(), updated_at = now() where id = $1`, [r.id, `Cancelled by the clinic: ${why}`]);
    await log(q, o.centre_org_id, null, 'update', 'referral', r.id, `Referral ${r.number} cancelled by ${me}: ${why}`); return '';
  });
  if (refused === 'cancelled') { await q(`update rad_orders set state = 'cancelled', state_at = now(), updated_at = now() where id = $1`, [o.id]); return { ok: true }; }
  if (refused) throw new BadRequestException(refused === 'delivered' ? 'The pictures were already delivered to the clinic, so this referral cannot be cancelled. Ask the centre for a corrected report or a credit note.' : refused === 'gone' ? 'The centre no longer has this referral' : 'The patient already arrived at the centre, so the referral cannot be cancelled at once. Ask the centre to cancel it: the centre answers the request.');
  await q(`update rad_orders set state = 'cancelled', state_at = now(), cancel_reason = $2, cancelled_by = 'the clinic', updated_at = now() where id = $1`, [o.id, why]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'rad_order', o.id, `Referral ${o.number} at ${o.centre_name} cancelled: ${why}`); return { ok: true };
}

// ------------------------------------------------------------------ delivery back to the clinic

/**
 * Copies the result into the clinic's patient file. Pictures once per referral, each signed report once. Safe to call again and again.
 * withReport = false is "Deliver pictures now": the pictures go, the report follows when it is signed.
 */
export async function deliverToClinic(q: Q, centre: Who, id: string, withReport: boolean) {
  const [r] = await q(`select r.id, r.number, r.status, r.image_type, r.price, r.payer, r.teeth, r.study_id, r.report_id, r.acquired_at, r.source_org_id, r.source_order_id, r.pictures_delivered_at from rad_referrals r where r.id = $1 and r.deleted_at is null for update`, [id]);
  if (!r) throw new NotFoundException(); if (!r.source_org_id) throw new BadRequestException('This referral did not come from a clinic on the hub');
  if (r.status === 'cancelled') throw new BadRequestException('This referral was cancelled');
  if (await openRequest(q, id)) throw new BadRequestException(WAITING);
  if (!r.study_id) throw new BadRequestException('Attach the pictures (a study) before delivering');
  const files = await q('select id, name, mime, size, sha256 from study_files where study_id = $1 and deleted_at is null order by created_at', [r.study_id]);
  if (!files.length) throw new BadRequestException('The study has no picture files yet');
  const [st] = await q('select kind, taken_on, teeth from studies where id = $1', [r.study_id]);
  let rep: any = null;
  if (withReport && r.report_id) { [rep] = await q(`select x.id, x.title, x.lang, x.findings, x.impression, x.recommendations, x.status, x.signed_by, x.signed_at, u.name as signer from reports x left join users u on u.id = x.signed_by where x.id = $1 and x.deleted_at is null`, [r.report_id]); if (rep && rep.status !== 'signed') rep = null; }
  if (withReport && !rep) throw new BadRequestException('A signed report is needed. To send the pictures before the report, use "Deliver pictures now".');
  const me = await orgName(q, centre.orgId), copies: [string, string][] = [];
  const out = await asOrg(q, centre.orgId, r.source_org_id, async () => {
    const [o] = await q('select id, number, branch_id, patient_id, doctor_id, study_id, report_versions, state from rad_orders where id = $1 and hub_referral_id = $2 and deleted_at is null for update', [r.source_order_id, r.id]);
    if (!o) return null;
    let studyId = o.study_id, newPictures = false, version = 0;
    if (!studyId) {
      studyId = (await q(`insert into studies(org_id, branch_id, patient_id, doctor_id, kind, title, taken_on, teeth, note, source_org_id, source_name, rad_order_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
        [r.source_org_id, o.branch_id, o.patient_id, o.doctor_id, STUDY_KIND[r.image_type] ?? st?.kind ?? 'document', `${r.image_type} from ${me} (referral ${o.number})`, st?.taken_on ?? new Date(), st?.teeth ?? r.teeth ?? [], `Delivered by ${me} on the hub`, centre.orgId, me, o.id]))[0].id;
      for (const f of files) { const [nf] = await q('insert into study_files(org_id, study_id, name, mime, size, sha256) values ($1,$2,$3,$4,$5,$6) returning id', [r.source_org_id, studyId, f.name, f.mime, f.size, f.sha256]); copies.push([path.join(FILES_DIR, centre.orgId, f.id), path.join(FILES_DIR, r.source_org_id, nf.id)]); }
      newPictures = true;
    }
    if (rep && !(await q('select 1 from reports where source_report_id = $1', [rep.id])).length) {
      const [prev] = await q('select id, version from reports where rad_order_id = $1 and deleted_at is null order by version desc limit 1', [o.id]);
      version = (prev?.version ?? 0) + 1;
      await q(`insert into reports(org_id, branch_id, patient_id, study_id, title, lang, findings, impression, recommendations, status, signed_by, signed_at, source_org_id, source_name, source_report_id, source_signed_by, version, supersedes, rad_order_id)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'signed',$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [r.source_org_id, o.branch_id, o.patient_id, studyId, version > 1 ? `${rep.title} ${rep.lang === 'ar' ? `(نسخة مصححة، رقم ${version})` : `(corrected, version ${version})`}` : rep.title, rep.lang, rep.findings, rep.impression, rep.recommendations, rep.signed_by, rep.signed_at, centre.orgId, me, rep.id, rep.signer ?? null, version, prev?.id ?? null, o.id]);
    }
    if (newPictures || version) {
      await q(`update rad_orders set study_id = $2, state = $3, state_at = case when state <> $3 then now() else state_at end, delivered_at = coalesce(delivered_at, now()), report_versions = report_versions + $4, seen_at = null, seen_by = null,
        price = case when payer = 'clinic' then $5 else price end, updated_at = now() where id = $1`, [o.id, studyId, 'delivered', version ? 1 : 0, money(r.price)]);
      await log(q, r.source_org_id, null, 'create', 'rad_order', o.id, `${me} delivered referral ${o.number}: ${newPictures ? `${files.length} picture file${files.length > 1 ? 's' : ''}` : ''}${newPictures && version ? ' and ' : ''}${version ? (version > 1 ? `a corrected report (version ${version})` : 'the signed report') : ''}`);
    }
    return { studyId, newPictures, version, order: o.number };
  });
  if (!out) throw new BadRequestException('The clinic no longer has this referral');
  await q(`update rad_referrals set pictures_delivered_at = coalesce(pictures_delivered_at, now()), acquired_at = coalesce(acquired_at, now()), delivered_report_id = coalesce($2, delivered_report_id), report_versions = report_versions + $3,
    status = case when $2::uuid is not null or delivered_report_id is not null then 'delivered' else status end, reported_at = case when $2::uuid is not null then coalesce(reported_at, now()) else reported_at end,
    delivered_at = case when $2::uuid is not null or delivered_report_id is not null then coalesce(delivered_at, now()) else delivered_at end, updated_at = now() where id = $1`, [id, rep?.id ?? null, out.version ? 1 : 0]);
  if (out.newPictures || out.version) await log(q, centre.orgId, centre.userId, 'update', 'referral', id, `Delivered to the clinic (their referral ${out.order}): ${out.newPictures ? 'pictures' : ''}${out.newPictures && out.version ? ' and ' : ''}${out.version ? (out.version > 1 ? `corrected report, version ${out.version}` : 'signed report') : ''}`);
  copyFiles(copies);
  return { delivered: out.newPictures || !!out.version, pictures: out.newPictures, report_version: out.version || null };
}

/** A report was signed in the centre. If it belongs to a referral from a clinic, it is delivered: the first report with the pictures, a later one as a corrected version. */
export async function radReportSigned(q: Q, centre: Who, reportId: string) {
  const [rep] = await q('select id, study_id, patient_id from reports where id = $1', [reportId]); if (!rep) return;
  const refs = await q(`select id, report_id, status, study_id from rad_referrals where deleted_at is null and source_org_id is not null and status <> 'cancelled' and (report_id = $1 or (study_id is not null and study_id = $2)) order by created_at`, [reportId, rep.study_id]);
  for (const r of refs) {
    // a referral with no picture files yet is left alone: signing a report must never fail because a delivery is not possible yet
    if (!r.study_id || !(await q('select 1 from study_files where study_id = $1 and deleted_at is null limit 1', [r.study_id])).length) continue;
    // a referral the clinic asked to cancel is not delivered until the centre answers; the report stays signed and is delivered after a refusal
    if (await openRequest(q, r.id)) { await q(`update rad_referrals set report_id = $2, updated_at = now() where id = $1`, [r.id, reportId]); continue; }
    await q(`update rad_referrals set report_id = $2, updated_at = now() where id = $1`, [r.id, reportId]);
    await deliverToClinic(q, centre, r.id, true);
  }
}

// ------------------------------------------------------------------ clinic side reading

const ORDER_COLS = `o.id, o.number, o.branch_id, o.patient_id, pe.full_name as patient, o.centre_id, o.centre_name, o.dentist, o.image_type, o.region, o.teeth, o.question, o.urgency, o.payer, o.price, o.hub_referral_number,
  o.state, o.state_at, o.booked_for, o.study_id, o.delivered_at, o.seen_at, o.report_versions, o.cancel_reason, o.cancelled_by, o.statement_number, o.created_at, cardinality(o.attached_file_ids) as attached,
  o.cancel_state, o.cancel_answer, o.cancel_charge, o.cancel_at, o.cancel_log`;
export async function clinicOrders(q: Q, clinic: Who, f: { patient?: string; state?: string; centre?: string; q?: string; branchClause?: string; params?: any[] }) {
  const params: any[] = [...(f.params ?? [])], w: string[] = ['o.deleted_at is null'];
  if (isId(f.patient)) { params.push(f.patient); w.push(`o.patient_id = $${params.length}`); }
  if (isId(f.centre)) { params.push(f.centre); w.push(`o.centre_id = $${params.length}`); }
  if (f.state && Object.values(STATE).includes(f.state)) { params.push(f.state); w.push(`o.state = $${params.length}`); }
  if (f.q && f.q.trim()) { params.push(`%${f.q.trim()}%`); w.push(`(pe.full_name ilike $${params.length} or o.image_type ilike $${params.length} or o.centre_name ilike $${params.length} or o.number::text = trim(both '%' from $${params.length}))`); }
  return q(`select ${ORDER_COLS} from rad_orders o join patients p on p.id = o.patient_id join persons pe on pe.id = p.person_id where ${w.join(' and ')}${f.branchClause ?? ''} order by o.created_at desc limit 200`, params);
}
export async function clinicOrder(q: Q, clinic: Who, id: string) {
  const [o] = await q(`select ${ORDER_COLS} from rad_orders o join patients p on p.id = o.patient_id join persons pe on pe.id = p.person_id where o.id = $1 and o.deleted_at is null`, [id]); if (!o) throw new NotFoundException();
  const reports = await q(`select id, title, version, impression, signed_at, source_signed_by, source_name from reports where rad_order_id = $1 and deleted_at is null order by version desc`, [id]);
  const files = o.study_id ? await q('select id, name, mime from study_files where study_id = $1 and deleted_at is null order by created_at', [o.study_id]) : [];
  return { ...o, reports, files };
}
export async function markSeen(q: Q, clinic: Who, id: string) {
  const [o] = await q('update rad_orders set seen_at = now(), seen_by = $2 where id = $1 and deleted_at is null and delivered_at is not null and seen_at is null returning id, number', [id, clinic.userId ?? null]);
  if (o) await log(q, clinic.orgId, clinic.userId, 'update', 'rad_order', id, `Result of referral ${o.number} opened`); return { ok: true };
}

// ------------------------------------------------------------------ statements (the clinic pays)

/** What a statement can bill: delivered referrals the clinic pays for, and referrals the centre cancelled at the clinic's request with a charge (radcancel.ts). */
const BILLABLE = `r.deleted_at is null and r.payer = 'clinic' and r.statement_id is null and r.price > 0 and ((r.pictures_delivered_at is not null and r.status <> 'cancelled') or (r.status = 'cancelled' and coalesce(r.cancel_charge, 0) > 0))`;
const BILL_DAY = `coalesce(r.pictures_delivered_at, r.cancelled_at)`;
export async function billable(q: Q, centre: Who, linkId: string, month: string) {
  const l = await centreLink(q, centre.orgId, linkId); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('Choose the month');
  const rows = await q(`select r.id, r.number, r.source_order_number as order_number, r.image_type, (${BILL_DAY} at time zone 'Africa/Cairo')::date as delivered_on, r.price,
    case when r.status = 'cancelled' then 'Cancellation charge' end as note from rad_referrals r where ${BILLABLE} and r.source_org_id = $1 and to_char(${BILL_DAY} at time zone 'Africa/Cairo', 'YYYY-MM') = $2 order by ${BILL_DAY}`, [l.clinic_org_id, month]);
  return { clinic: l.clinic_name, month, rows, total: money(rows.reduce((s, x) => s + Number(x.price), 0)) };
}
export async function createStatement(q: Q, centre: Who, b: any) {
  const d = await billable(q, centre, b.link_id, String(b.month ?? '')); const l = await centreLink(q, centre.orgId, b.link_id);
  if (!d.rows.length) throw new BadRequestException('Nothing to bill: this clinic has no delivered referral that it pays for in that month, or they are already on a statement');
  await q('select pg_advisory_xact_lock(hashtext($1))', [`rad_statements:${centre.orgId}`]);
  const [s] = await q(`insert into rad_statements(org_id, number, clinic_org_id, clinic_name, month, total, note, created_by) values ($1,(select coalesce(max(number), 0) + 1 from rad_statements),$2,$3,$4,$5,$6,$7) returning id, number`,
    [centre.orgId, l.clinic_org_id, l.clinic_name, d.month, d.total, clean(b.note, 500) || null, centre.userId ?? null]);
  for (const r of d.rows) { await q('insert into rad_statement_lines(org_id, statement_id, referral_id, referral_number, order_number, image_type, delivered_on, price, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [centre.orgId, s.id, r.id, r.number, r.order_number, r.image_type, r.delivered_on, r.price, r.note]); await q('update rad_referrals set statement_id = $2 where id = $1', [r.id, s.id]); }
  await log(q, centre.orgId, centre.userId, 'create', 'rad_statement', s.id, `Statement ${s.number} drafted for ${l.clinic_name}, ${d.month}: ${d.rows.length} referrals, total ${d.total}`);
  return { id: s.id, number: s.number, total: d.total, lines: d.rows.length };
}
export async function deleteDraftStatement(q: Q, centre: Who, id: string) {
  const [s] = await q('select id, number, status from rad_statements where id = $1 and deleted_at is null', [id]); if (!s) throw new NotFoundException();
  if (s.status !== 'draft') throw new BadRequestException('An issued statement is locked and cannot be deleted. Correct it with a credit note.');
  await q('update rad_referrals set statement_id = null where statement_id = $1', [id]); await q('delete from rad_statement_lines where statement_id = $1', [id]); await q('update rad_statements set deleted_at = now() where id = $1', [id]);
  await log(q, centre.orgId, centre.userId, 'delete', 'rad_statement', id, `Draft statement ${s.number} deleted`); return { ok: true };
}
/** Issuing turns the statement into ONE bill in the clinic, on the centre's card. Issued statements are locked. */
export async function issueStatement(q: Q, centre: Who, id: string) {
  const [s] = await q('select * from rad_statements where id = $1 and deleted_at is null for update', [id]); if (!s) throw new NotFoundException();
  if (s.status === 'issued') throw new BadRequestException('This statement was already issued');
  const lines = await q('select order_id, order_number, referral_number, price from rad_statement_lines l where statement_id = $1', [id]);
  const orderIds = (await q('select source_order_id from rad_referrals where statement_id = $1', [id])).map((x) => x.source_order_id);
  const total = money(lines.reduce((t, x) => t + Number(x.price), 0)); if (!(total > 0)) throw new BadRequestException('The statement has no lines');
  const l = await lastLink(q, centre.orgId, s.clinic_org_id); if (!l) throw new BadRequestException('This clinic was never linked');
  const me = await orgName(q, centre.orgId);
  // credit of this clinic kept by earlier credit notes (the part above what was owed then) comes off this bill
  await q('select pg_advisory_xact_lock(hashtext($1))', [`rad_credit:${centre.orgId}:${s.clinic_org_id}`]);
  const applied = Math.min(await creditWaiting(q, s.clinic_org_id), total), billAmount = money(total - applied);
  const expenseId = await asOrg(q, centre.orgId, s.clinic_org_id, async () => {
    await q('select pg_advisory_xact_lock(hashtext($1))', [`expenses:${s.clinic_org_id}`]);
    const [as] = await q('select id from associates where id = $1', [l.associate_id]);
    const [branch] = await q(`select branch_id from rad_orders where id = any($1::uuid[]) and branch_id is not null group by branch_id order by count(*) desc limit 1`, [orderIds]);
    const [e] = await q(`insert into expenses(org_id, branch_id, number, associate_id, title, amount, spent_on, source, rad_statement_id, rad_statement_number, rad_org_id)
      values ($1,$2,(select coalesce(max(number), 0) + 1 from expenses),$3,$4,$5,current_date,'rad_statement',$6,$7,$8) returning id`,
      [s.clinic_org_id, branch?.branch_id ?? null, as?.id ?? null, `Radiology statement ${s.number} from ${me}: ${s.month}, ${lines.length} referral${lines.length > 1 ? 's' : ''}${applied > 0 ? `, less ${applied} credit from an earlier credit note` : ''}`, billAmount, s.id, s.number, centre.orgId]);
    await q('update rad_orders set expense_id = $2, statement_number = $3, updated_at = now() where id = any($1::uuid[])', [orderIds, e.id, s.number]);
    await log(q, s.clinic_org_id, null, 'create', 'expense', e.id, `Bill from ${me}: radiology statement ${s.number} for ${s.month}, ${lines.length} referrals, total ${total}${applied > 0 ? `, less ${applied} credit from an earlier credit note: the bill is ${billAmount}` : ''}`);
    return e.id;
  });
  await q(`update rad_statements set status = 'issued', issued_on = current_date, issued_by = $2, total = $3, clinic_expense_id = $4, carry_applied = $5, updated_at = now() where id = $1`, [id, centre.name ?? null, total, expenseId, applied]);
  await log(q, centre.orgId, centre.userId, 'update', 'rad_statement', id, `Statement ${s.number} issued to ${s.clinic_name}: total ${total}${applied > 0 ? `, less ${applied} credit from an earlier credit note (bill ${billAmount})` : ''}. It is now one bill in the clinic.`);
  return { ok: true, total, credit_applied: applied, bill: billAmount };
}
/** What is left on a statement's bill: its total, less credit taken from earlier credit notes, less what its own credit notes took off the bill. */
const netOf = (s: any) => money(Number(s.total) - Number(s.carry_applied ?? 0) - (Number(s.credited ?? 0) - Number(s.credit_carried ?? 0)));
const ST_SQL = `select s.id, s.number, s.kind, s.credit_of, o.number as credit_of_number, s.clinic_name, s.clinic_org_id, s.month, s.status, s.issued_on, s.issued_by, s.total, s.paid, s.note, s.reason, s.carried, s.carry_applied, s.created_at,
  coalesce((select -sum(c.total) from rad_statements c where c.credit_of = s.id and c.deleted_at is null), 0) as credited,
  coalesce((select sum(c.carried) from rad_statements c where c.credit_of = s.id and c.deleted_at is null), 0) as credit_carried,
  (select count(*)::int from rad_statement_lines l where l.statement_id = s.id) as lines
  from rad_statements s left join rad_statements o on o.id = s.credit_of where s.deleted_at is null`;
const stShape = (s: any) => {
  if (s.kind === 'credit') return { ...s, total: money(s.total), paid: 0, carried: money(s.carried), pay_status: 'credit_note' };
  const net = netOf(s), paid = money(s.paid);
  return { ...s, total: money(s.total), paid, credited: money(s.credited), carry_applied: money(s.carry_applied), net, balance: s.status === 'issued' ? money(net - paid) : null, pay_status: s.status === 'issued' ? payStatus(net, paid, true) : 'draft' };
};
export async function centreStatements(q: Q, centre: Who, id?: string) {
  if (id) {
    if (!isId(id)) throw new NotFoundException();
    const [s] = await q(`${ST_SQL} and s.id = $1`, [id]); if (!s) throw new NotFoundException();
    const lines = await q(`select l.id, l.referral_number, l.order_number, l.image_type, l.delivered_on, l.price, l.note, l.credit_line_of,
      coalesce((select -sum(c.price) from rad_statement_lines c join rad_statements cs on cs.id = c.statement_id and cs.deleted_at is null where c.credit_line_of = l.id), 0) as credited
      from rad_statement_lines l where l.statement_id = $1 order by l.delivered_on, l.referral_number`, [id]);
    const credits = s.kind === 'statement' ? (await q(`${ST_SQL} and s.credit_of = $1 order by s.number`, [id])).map(stShape) : [];
    return { ...stShape(s), centre: await orgName(q, centre.orgId), credit_waiting: await creditWaiting(q, s.clinic_org_id), lines: lines.map((l) => ({ ...l, price: money(l.price), credited: money(l.credited), left: money(Number(l.price) - Number(l.credited)) })), credits };
  }
  return (await q(`${ST_SQL} order by s.number desc limit 200`)).map(stShape);
}
/** The clinic recorded, or removed, a payment on a bill that came from a centre's statement: the centre's statement shows the new paid amount. */
export async function radBillPaymentChanged(q: Q, clinic: Who, expenseId: string) {
  const [e] = await q('select id, amount, paid, rad_statement_id, rad_statement_number, rad_org_id from expenses where id = $1', [expenseId]); if (!e?.rad_statement_id || !e.rad_org_id) return;
  const me = await orgName(q, clinic.orgId), paid = money(e.paid), amount = money(e.amount);
  await asOrg(q, clinic.orgId, e.rad_org_id, async () => {
    const [s] = await q(`update rad_statements set paid = $2, updated_at = now() where id = $1 and clinic_org_id = $3 and status = 'issued' returning id, number`, [e.rad_statement_id, paid, clinic.orgId]); if (!s) return;
    await log(q, e.rad_org_id, null, 'update', 'rad_statement', s.id, `${me} recorded a payment: statement ${s.number} is now paid ${paid} of ${amount}`);
  });
  await log(q, clinic.orgId, clinic.userId, 'update', 'expense', e.id, `The centre was told: radiology statement ${e.rad_statement_number} is now paid ${paid} of ${amount}`);
}
/** Clinic side: the statements a linked centre issued to it, with their lines and the state of the clinic's own bill. */
export async function clinicStatements(q: Q, clinic: Who, associateId: string) {
  const [as] = await q(`select id from associates where id = $1 and kind = 'radiology' and deleted_at is null`, [associateId]); if (!as) throw new NotFoundException();
  const centres = await q('select distinct centre_org_id from rad_links where clinic_org_id = $1 and associate_id = $2', [clinic.orgId, associateId]);
  const out: any[] = [];
  for (const { centre_org_id } of centres) {
    const rows = await asOrg(q, clinic.orgId, centre_org_id, () => q(`select s.id, s.number, s.kind, o.number as credit_of_number, s.month, s.issued_on, s.total, s.reason, s.carried, s.carry_applied, s.clinic_expense_id,
      (select coalesce(json_agg(json_build_object('order_number', l.order_number, 'image_type', l.image_type, 'delivered_on', l.delivered_on, 'price', l.price, 'note', l.note) order by l.delivered_on), '[]') from rad_statement_lines l where l.statement_id = s.id) as lines
      from rad_statements s left join rad_statements o on o.id = s.credit_of where s.clinic_org_id = $1 and s.status = 'issued' and s.deleted_at is null order by s.number desc limit 100`, [clinic.orgId]));
    for (const s of rows) { const [e] = await q('select id, amount, paid from expenses where id = $1 and associate_id = $2 and deleted_at is null', [s.clinic_expense_id, associateId]); if (!e) continue;   // a statement billed on another card of this clinic belongs to that card
      if (s.kind === 'credit') { out.push({ number: s.number, kind: 'credit', credit_of_number: s.credit_of_number, month: s.month, issued_on: s.issued_on, total: money(s.total), reason: s.reason, carried: money(s.carried), lines: s.lines, expense_id: e.id, pay_status: 'credit_note' }); continue; }
      out.push({ number: s.number, kind: 'statement', month: s.month, issued_on: s.issued_on, total: s.total, carry_applied: money(s.carry_applied), lines: s.lines, expense_id: e?.id ?? null, bill: money(e.amount), paid: e?.paid ?? 0, pay_status: payStatus(money(e.amount), money(e?.paid), true) }); }
  }
  return out;
}

// ------------------------------------------------------------------ numbers for the centre

export async function clinicStats(q: Q) {
  return q(`select r.source_clinic as clinic, count(*)::int as referrals, count(*) filter (where r.pictures_delivered_at is not null)::int as delivered, count(*) filter (where r.status = 'cancelled')::int as cancelled,
    coalesce(sum(r.price) filter (where r.status <> 'cancelled'), 0) as revenue, round(avg(extract(epoch from (r.reported_at - r.created_at)) / 3600) filter (where r.reported_at is not null)::numeric, 1) as avg_hours_to_report,
    count(distinct r.dentist)::int as dentists from rad_referrals r where r.deleted_at is null and r.source_org_id is not null group by 1 order by 2 desc limit 50`);
}
