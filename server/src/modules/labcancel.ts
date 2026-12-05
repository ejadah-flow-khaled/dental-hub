/**
 * Finishing the link between a clinic and a lab organisation: cancelling a case at any stage, and photos of the finished work before shipping.
 *
 * CANCELLING
 *   Before milling: the clinic cancels at once (cancelOnHub in labbilling.ts, unchanged).
 *   From milling on, until delivery: the clinic sends a cancellation REQUEST with a reason. The lab answers it:
 *     accept: the case is cancelled and leaves the board. The lab chooses what it charges: nothing, the full price, or an amount it types with a note.
 *             That charge becomes the price of the cancelled case, and a later lab invoice bills it through the usual invoice path (labbilling.ts),
 *             so the case is billed once, by that invoice, and the clinic's totals move by exactly the charge.
 *     refuse: with a reason; the case goes on and the clinic sees the reason.
 *   The clinic can withdraw a request the lab has not answered. One open request per case. While a request is open the case does not change stage.
 *   A delivered case cannot be cancelled: that is a remake or a credit note.
 *
 * PHOTOS
 *   At the ready or shipped stage the lab adds up to 6 pictures of the finished work. The clinic sees them on its order; they stay after delivery.
 *   The lab can remove a photo until the case is delivered. A case can require one photo before it is shipped (the lab's setting gives the default).
 *
 * What crosses between the two organisations: order numbers, case numbers, stages, reasons, charges and the pictures of the work. Never a patient name or phone.
 * Every crossing that changes something writes an audit line in BOTH organisations.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { asOrg } from './lablink';
import { BEFORE_MILLING } from './labbilling';
import { FILES_DIR } from './records.controller';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
type Who = { orgId: string; userId?: string | null; name?: string };

export const PHOTO_RULES = { max: 6, maxBytes: 8 * 1024 * 1024, stages: ['ready', 'shipped'] };
const log = (q: Q, orgId: string, userId: string | null | undefined, action: string, entity: string, id: string, summary: string) =>
  q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [orgId, userId ?? null, action, entity, id, summary]);
const orgName = async (q: Q, id: string) => (await q('select name from organisations where id = $1', [id]))[0]?.name ?? '';
const money = (n: any) => Math.round(Number(n || 0) * 100) / 100;
const isId = (x: any) => /^[0-9a-f-]{36}$/i.test(String(x ?? ''));

/** The clinic's order with the lab organisation it went to. The lab is found through the lab card, or through the last link when the link ended. */
async function orderWithLab(q: Q, orderId: string) {
  if (!isId(orderId)) throw new NotFoundException();
  const [o] = await q(`select o.id, o.number, o.status, o.branch_id, o.hub_case_id, o.hub_case_number, o.hub_stage, o.hub_cancel_state, l.name as lab_name,
      coalesce(l.hub_org_id, (select k.lab_org_id from lab_links k where k.clinic_org_id = o.org_id and k.associate_id = o.lab_id order by k.created_at desc limit 1)) as lab_org
    from lab_orders o left join associates l on l.id = o.lab_id where o.id = $1 and o.deleted_at is null`, [orderId]);
  if (!o) throw new NotFoundException();
  return o;
}
/** One line of the request history kept on the clinic's order: what happened, when, and the words that go with it. Order facts only. */
const event = (e: Record<string, any>) => JSON.stringify([{ at: new Date().toISOString(), ...e }]);

// ------------------------------------------------------------------ cancellation request, clinic side

/** The clinic asks the lab to cancel a case the lab already started. Nothing is cancelled yet: the lab answers. */
export async function askCancel(q: Q, clinic: Who, orderId: string, reason: any) {
  const why = String(reason ?? '').trim(); if (!why) throw new BadRequestException('Write the reason of the cancellation');
  const o = await orderWithLab(q, orderId);
  if (!o.hub_case_id || !o.lab_org) throw new BadRequestException('This order is not at a lab on the hub');
  if (o.status === 'canceled') throw new BadRequestException('This order is already canceled');
  if (['received', 'delivered'].includes(o.status)) throw new BadRequestException('This order was already received from the lab, so it cannot be cancelled. Ask the lab for a remake or a credit note.');
  const me = await orgName(q, clinic.orgId);
  const made = await asOrg(q, clinic.orgId, o.lab_org, async () => {
    const [c] = await q('select id, number, stage, price, cancelled_at from lab_cases where id = $1 and source_org_id = $2 and deleted_at is null for update', [o.hub_case_id, clinic.orgId]);
    if (!c) throw new BadRequestException('This order is not at a lab on the hub');
    if (c.cancelled_at) throw new BadRequestException('This order is already canceled');
    if (c.stage === 'delivered') throw new BadRequestException('The lab already delivered this case, so it cannot be cancelled. Ask the lab for a remake or a credit note.');
    if (BEFORE_MILLING.includes(c.stage)) throw new BadRequestException('The lab has not started milling this case yet, so it can be cancelled at once. Use "Cancel this order at the lab".');
    const [open] = await q(`select id from lab_cancel_requests where case_id = $1 and state = 'open'`, [c.id]);
    if (open) throw new BadRequestException('A cancellation request for this order is already waiting for the lab');
    const [r] = await q(`insert into lab_cancel_requests(org_id, case_id, clinic_org_id, order_id, order_number, clinic_name, stage_at_request, price_at_request, reason) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id, asked_at`,
      [o.lab_org, c.id, clinic.orgId, o.id, o.number, me, c.stage, money(c.price), why]);
    await log(q, o.lab_org, null, 'create', 'lab_cancel_request', r.id, `${me} asked to cancel case ${c.number} (their order ${o.number}) at stage ${c.stage}. Reason: ${why}`);
    return { id: r.id, number: c.number, stage: c.stage };
  });
  await q(`update lab_orders set hub_cancel_state = 'asked', hub_cancel_reason = $2, hub_cancel_answer = null, hub_cancel_charge = null, hub_cancel_at = now(), hub_cancel_log = hub_cancel_log || $3::jsonb, updated_at = now() where id = $1`,
    [o.id, why, event({ event: 'asked', by: clinic.name ?? null, reason: why, stage: made.stage })]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'lab_order', o.id, `Cancellation asked from the lab on the hub (${o.lab_name}), their case ${made.number}, at stage ${made.stage}. Reason: ${why}`);
  return { ok: true, state: 'asked', number: made.number };
}

/** The clinic takes back a request the lab has not answered yet. */
export async function withdrawCancel(q: Q, clinic: Who, orderId: string) {
  const o = await orderWithLab(q, orderId);
  if (!o.hub_case_id || !o.lab_org) throw new BadRequestException('This order is not at a lab on the hub');
  const me = await orgName(q, clinic.orgId);
  const done = await asOrg(q, clinic.orgId, o.lab_org, async () => {
    const [r] = await q(`update lab_cancel_requests set state = 'withdrawn', answered_at = now() where case_id = $1 and clinic_org_id = $2 and state = 'open' returning id`, [o.hub_case_id, clinic.orgId]);
    if (!r) return null;
    await log(q, o.lab_org, null, 'update', 'lab_cancel_request', r.id, `${me} withdrew the cancellation request for case ${o.hub_case_number} (their order ${o.number}). The case goes on.`);
    return r;
  });
  if (!done) throw new BadRequestException('There is no cancellation request waiting for the lab on this order. The lab may have answered it already.');
  await q(`update lab_orders set hub_cancel_state = 'withdrawn', hub_cancel_at = now(), hub_cancel_log = hub_cancel_log || $2::jsonb, updated_at = now() where id = $1`, [o.id, event({ event: 'withdrawn', by: clinic.name ?? null })]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'lab_order', o.id, `Cancellation request withdrawn (${o.lab_name}), their case ${o.hub_case_number}. The order goes on.`);
  return { ok: true, state: 'withdrawn' };
}

// ------------------------------------------------------------------ cancellation request, lab side

const REQ_SQL = `select r.id, r.case_id, c.number as case_number, c.stage, c.price, coalesce(p.name, c.note) as product, c.teeth, r.clinic_name, r.order_number, r.stage_at_request, r.price_at_request, r.reason, r.asked_at,
  r.state, r.answered_at, r.answered_by, r.answer_reason, r.charge_kind, r.charge, r.charge_note
  from lab_cancel_requests r join lab_cases c on c.id = r.case_id left join lab_products p on p.id = c.product_id`;

/** Lab side: the requests waiting for an answer, and the answered ones (the history). */
export async function cancelRequests(q: Q, caseId?: string) {
  const rows = caseId ? await q(`${REQ_SQL} where r.case_id = $1 order by r.asked_at desc`, [caseId]) : await q(`${REQ_SQL} order by (r.state = 'open') desc, r.asked_at desc limit 300`);
  return { open: rows.filter((r) => r.state === 'open').length, rows };
}

/** The lab refuses: the case goes on and the clinic sees the reason. */
export async function refuseCancel(q: Q, lab: Who, requestId: string, reason: any) {
  const why = String(reason ?? '').trim(); if (!why) throw new BadRequestException('Write the reason of the refusal, the clinic will read it');
  if (!isId(requestId)) throw new NotFoundException();
  const [r] = await q('select * from lab_cancel_requests where id = $1 for update', [requestId]); if (!r) throw new NotFoundException();
  if (r.state !== 'open') throw new BadRequestException('This cancellation request was already answered or withdrawn');
  const [c] = await q('select id, number from lab_cases where id = $1', [r.case_id]), me = await orgName(q, lab.orgId);
  await q(`update lab_cancel_requests set state = 'refused', answered_at = now(), answered_by = $2, answer_reason = $3 where id = $1`, [r.id, lab.name ?? null, why]);
  await log(q, lab.orgId, lab.userId, 'update', 'lab_cancel_request', r.id, `Cancellation of case ${c.number} refused (${r.clinic_name}, their order ${r.order_number}). Reason: ${why}`);
  await asOrg(q, lab.orgId, r.clinic_org_id, async () => {
    const [o] = await q(`update lab_orders set hub_cancel_state = 'refused', hub_cancel_answer = $3, hub_cancel_at = now(), hub_cancel_log = hub_cancel_log || $4::jsonb, updated_at = now() where id = $1 and hub_case_id = $2 returning id`,
      [r.order_id, r.case_id, why, event({ event: 'refused', by: me, reason: why })]);
    if (o) await log(q, r.clinic_org_id, null, 'update', 'lab_order', o.id, `${me} refused the cancellation of their case ${c.number}. The order goes on. Reason: ${why}`);
  });
  return { ok: true, state: 'refused' };
}

/** The lab accepts: the case is cancelled, leaves the board, and carries what the lab charges for the work already done. */
export async function acceptCancel(q: Q, lab: Who, requestId: string, b: any) {
  if (!isId(requestId)) throw new NotFoundException();
  const kind = String(b?.charge ?? ''), note = String(b?.note ?? '').trim();
  if (!['none', 'full', 'amount'].includes(kind)) throw new BadRequestException('Choose what the lab charges: nothing, the full price, or an amount');
  const [r] = await q('select * from lab_cancel_requests where id = $1 for update', [requestId]); if (!r) throw new NotFoundException();
  if (r.state !== 'open') throw new BadRequestException('This cancellation request was already answered or withdrawn');
  const [c] = await q('select id, number, stage, price, invoice_id, cancelled_at from lab_cases where id = $1 and deleted_at is null for update', [r.case_id]); if (!c) throw new NotFoundException();
  if (c.cancelled_at) throw new BadRequestException('This case is already cancelled');
  if (c.invoice_id) throw new BadRequestException('This case is on an invoice and cannot be cancelled. Use a credit note.');
  const price = money(c.price); let charge = 0;
  if (kind === 'full') { if (!(price > 0)) throw new BadRequestException('This case has no price, so there is no full price to charge. Choose nothing, or type an amount.'); charge = price; }
  if (kind === 'amount') {
    charge = money(b?.amount);
    if (!(charge > 0)) throw new BadRequestException('The amount charged must be above zero. To charge nothing, choose nothing.');
    if (price > 0 && charge > price) throw new BadRequestException(`The amount charged cannot be above the price of the case (${price})`);
    if (!note) throw new BadRequestException('Write a note that explains the amount charged, the clinic will read it');
  }
  const me = await orgName(q, lab.orgId);
  await q(`update lab_cases set cancelled_at = now(), cancel_reason = $2, cancel_charge = $3, cancel_charge_note = $4, price = $3,
      stage_log = stage_log || jsonb_build_object('stage', 'cancelled', 'at', now(), 'by', $5::text), updated_at = now() where id = $1`, [c.id, r.reason, charge, note || null, lab.name ?? me]);
  await q(`update lab_cancel_requests set state = 'accepted', answered_at = now(), answered_by = $2, charge_kind = $3, charge = $4, charge_note = $5 where id = $1`, [r.id, lab.name ?? null, kind, charge, note || null]);
  const words = charge > 0 ? `charge ${charge}${kind === 'full' ? ' (the full price)' : ''}${note ? `. Note: ${note}` : ''}` : 'no charge';
  await log(q, lab.orgId, lab.userId, 'update', 'lab_case', c.id, `Cancellation accepted for ${r.clinic_name} (their order ${r.order_number}), at stage ${c.stage}: ${words}. Clinic's reason: ${r.reason}`);
  await asOrg(q, lab.orgId, r.clinic_org_id, async () => {
    const [o] = await q(`update lab_orders set status = 'canceled', hub_stage = 'cancelled', hub_stage_at = now(), cost = $3, hub_cancel_state = 'accepted', hub_cancel_answer = $4, hub_cancel_charge = $3, hub_cancel_at = now(),
        hub_cancel_log = hub_cancel_log || $5::jsonb, updated_at = now() where id = $1 and hub_case_id = $2 returning id`,
      [r.order_id, r.case_id, charge, note || null, event({ event: 'accepted', by: me, charge, charge_kind: kind, note: note || null })]);
    if (o) await log(q, r.clinic_org_id, null, 'update', 'lab_order', o.id, `${me} accepted the cancellation of their case ${c.number}: ${words}.${charge > 0 ? ' The charge comes on a lab invoice.' : ''}`);
  });
  return { ok: true, state: 'accepted', charge };
}

// ------------------------------------------------------------------ photos, lab side

const sniff = (d: Buffer) => (d.length > 3 && d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff ? 'image/jpeg'
  : d.length > 8 && d.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
  : d.length > 12 && d.subarray(0, 4).toString('latin1') === 'RIFF' && d.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null);
export const photoOnDisk = (labOrg: string, id: string) => path.join(FILES_DIR, labOrg, id);

/** Tells the clinic's order how many photos the lab attached, and writes the audit line there. Order facts only. */
async function tellClinic(q: Q, lab: Who, c: any, summary: (me: string) => string) {
  if (!c.source_org_id || !c.source_order_id) return;
  const [{ n }] = await q('select count(*)::int as n from lab_case_photos where case_id = $1 and deleted_at is null', [c.id]), me = await orgName(q, lab.orgId);
  await asOrg(q, lab.orgId, c.source_org_id, async () => {
    const [o] = await q('update lab_orders set hub_photos = $3, updated_at = now() where id = $1 and hub_case_id = $2 returning id', [c.source_order_id, c.id, n]);
    if (o) await log(q, c.source_org_id, null, 'update', 'lab_order', o.id, summary(me));
  });
}
export async function casePhotos(q: Q, caseId: string) {
  if (!isId(caseId)) throw new NotFoundException();
  const [c] = await q('select id, stage, cancelled_at, photos_required from lab_cases where id = $1 and deleted_at is null', [caseId]); if (!c) throw new NotFoundException();
  return { stage: c.stage, required: c.photos_required, can_add: !c.cancelled_at && PHOTO_RULES.stages.includes(c.stage), can_remove: c.stage !== 'delivered', max: PHOTO_RULES.max,
    photos: await q('select id, name, mime, size, created_by_name, created_at from lab_case_photos where case_id = $1 and deleted_at is null order by created_at', [caseId]) };
}
/** The lab adds a picture of the finished work. Pictures only, a size limit, six per case, the same picture once. */
export async function addPhoto(q: Q, lab: Who, caseId: string, name: string, data: Buffer) {
  if (!isId(caseId)) throw new NotFoundException();
  if (!Buffer.isBuffer(data) || !data.length) throw new BadRequestException('The file is empty');
  if (data.length > PHOTO_RULES.maxBytes) throw new BadRequestException('The photo is larger than 8 MB');
  const mime = sniff(data); if (!mime) throw new BadRequestException('Only pictures are accepted here: JPEG, PNG or WEBP');
  const [c] = await q('select id, number, stage, cancelled_at, source_org_id, source_order_id from lab_cases where id = $1 and deleted_at is null for update', [caseId]); if (!c) throw new NotFoundException();
  if (c.cancelled_at) throw new BadRequestException('This case is cancelled, so no photo can be added');
  if (!PHOTO_RULES.stages.includes(c.stage)) throw new BadRequestException('Photos of the finished work are added when the case is ready or shipped');
  const sha = crypto.createHash('sha256').update(data).digest('hex');
  const [same] = await q('select id from lab_case_photos where case_id = $1 and sha256 = $2 and deleted_at is null', [caseId, sha]);
  if (same) return { id: same.id, duplicate: true };
  const [{ n }] = await q('select count(*)::int as n from lab_case_photos where case_id = $1 and deleted_at is null', [caseId]);
  if (n >= PHOTO_RULES.max) throw new BadRequestException(`A case holds at most ${PHOTO_RULES.max} photos. Remove one to add another.`);
  const clean = String(name || 'photo').replace(/[\\/\u0000-\u001f]/g, ' ').trim().slice(0, 120) || 'photo';
  const [f] = await q('insert into lab_case_photos(org_id, case_id, name, mime, size, sha256, created_by, created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [lab.orgId, caseId, clean, mime, data.length, sha, lab.userId ?? null, lab.name ?? null]);
  fs.mkdirSync(path.join(FILES_DIR, lab.orgId), { recursive: true }); fs.writeFileSync(photoOnDisk(lab.orgId, f.id), data);
  await log(q, lab.orgId, lab.userId, 'create', 'lab_case_photo', f.id, `Photo added to case ${c.number}: ${clean}, ${Math.round(data.length / 1024)} KB`);
  await tellClinic(q, lab, c, (me) => `${me} added a photo of the finished work to their case ${c.number}`);
  return { id: f.id as string, duplicate: false };
}
/** The lab removes a photo, until the case is delivered. After delivery the photos are part of the record of the order. */
export async function removePhoto(q: Q, lab: Who, photoId: string) {
  if (!isId(photoId)) throw new NotFoundException();
  const [f] = await q('select p.id, p.name, p.case_id from lab_case_photos p where p.id = $1 and p.deleted_at is null', [photoId]); if (!f) throw new NotFoundException();
  const [c] = await q('select id, number, stage, source_org_id, source_order_id from lab_cases where id = $1 for update', [f.case_id]);
  if (c.stage === 'delivered') throw new BadRequestException('This case was delivered, so its photos stay with the order and cannot be removed');
  await q('update lab_case_photos set deleted_at = now() where id = $1', [photoId]);
  await log(q, lab.orgId, lab.userId, 'delete', 'lab_case_photo', photoId, `Photo removed from case ${c.number}: ${f.name}`);
  await tellClinic(q, lab, c, (me) => `${me} removed a photo from their case ${c.number}`);
  return { ok: true, file: photoOnDisk(lab.orgId, photoId) };
}
export async function photoFile(q: Q, labOrg: string, photoId: string) {
  if (!isId(photoId)) throw new NotFoundException();
  const [f] = await q('select id, name, mime, size from lab_case_photos where id = $1 and deleted_at is null', [photoId]); if (!f) throw new NotFoundException();
  return { ...f, path: photoOnDisk(labOrg, f.id) };
}

/** Moving a case to shipped or delivered: a case that requires photos needs at least one. */
export async function shipGuard(q: Q, caseId: string | undefined, required: boolean, stage: string, oldStage?: string) {
  if (!required || !['shipped', 'delivered'].includes(stage) || stage === oldStage || oldStage === 'shipped' || oldStage === 'delivered') return;
  const n = caseId ? (await q('select count(*)::int as n from lab_case_photos where case_id = $1 and deleted_at is null', [caseId]))[0].n : 0;
  if (!n) throw new BadRequestException('This case needs at least one photo of the finished work before it is shipped. Add the photo while the case is at the ready stage.');
}
/** The lab's own setting: do new cases require a photo before shipping? Off unless the lab switched it on. */
export async function labPhotosRequired(q: Q, labOrg: string) { return (await q(`select coalesce((settings->>'lab_photos_required')::boolean, false) as on from organisations where id = $1`, [labOrg]))[0]?.on === true; }
export async function setLabPhotosRequired(q: Q, lab: Who, on: boolean) {
  await q(`update organisations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{lab_photos_required}', to_jsonb($2::boolean)) where id = $1`, [lab.orgId, !!on]);
  await log(q, lab.orgId, lab.userId, 'update', 'lab_setting', lab.orgId, `Photos required before shipping, for new cases: ${on ? 'on' : 'off'}`);
  return { photos_required: !!on };
}

// ------------------------------------------------------------------ clinic side: what the order shows

/** Clinic side: where the cancellation request stands with its history, and the photos the lab attached to the case of this order. */
export async function orderAtLab(q: Q, clinic: Who, orderId: string) {
  const o = await orderWithLab(q, orderId);
  const [x] = await q('select hub_cancel_state, hub_cancel_reason, hub_cancel_answer, hub_cancel_charge, hub_cancel_at, hub_cancel_log, hub_photos from lab_orders where id = $1', [orderId]);
  let photos: any[] = [], stage = o.hub_stage as string | null;
  if (o.hub_case_id && o.lab_org) {
    const got = await asOrg(q, clinic.orgId, o.lab_org, async () => {
      const [c] = await q('select id, stage, cancelled_at from lab_cases where id = $1 and source_org_id = $2 and deleted_at is null', [o.hub_case_id, clinic.orgId]); if (!c) return null;
      return { stage: c.cancelled_at ? 'cancelled' : c.stage, photos: await q('select id, name, mime, size, created_at from lab_case_photos where case_id = $1 and deleted_at is null order by created_at', [c.id]) };
    });
    if (got) { photos = got.photos; stage = got.stage; }
  }
  return { at_lab: !!o.hub_case_id, case_number: o.hub_case_number, stage, status: o.status,
    cancel: { state: x.hub_cancel_state, reason: x.hub_cancel_reason, answer: x.hub_cancel_answer, charge: x.hub_cancel_charge == null ? null : money(x.hub_cancel_charge), at: x.hub_cancel_at, log: x.hub_cancel_log ?? [] }, photos };
}
/** Clinic side: one photo of the case of this order. The photo must belong to the case this clinic's order points to. */
export async function orderPhotoFile(q: Q, clinic: Who, orderId: string, photoId: string) {
  if (!isId(photoId)) throw new NotFoundException();
  const o = await orderWithLab(q, orderId); if (!o.hub_case_id || !o.lab_org) throw new NotFoundException();
  const f = await asOrg(q, clinic.orgId, o.lab_org, async () => (await q(`select p.id, p.name, p.mime, p.size from lab_case_photos p join lab_cases c on c.id = p.case_id
    where p.id = $1 and p.case_id = $2 and c.source_org_id = $3 and p.deleted_at is null`, [photoId, o.hub_case_id, clinic.orgId]))[0]);
  if (!f) throw new NotFoundException();
  return { ...f, branch_id: o.branch_id, path: photoOnDisk(o.lab_org, f.id) };
}
