/**
 * Courier and delivery tracking between a dental lab and its linked clinics (Module 21 item 6).
 * No courier company is called: the lab keeps its own record. For an outside company the lab types the tracking number and we only build the
 * link to the company's public tracking page from the pattern the lab typed. A driver has no account: a private link for one day's run.
 * Lab side: couriers, shipments of ready cases (one clinic and one branch each), their states, pickups the clinics asked for, the day's runs, numbers.
 * Clinic side: what is shipped is mirrored on the clinic's own lab order (ship_* columns); the clinic confirms receipt (also from the QR of the
 * delivery note) through the usual receive path, so the bill is made once; or says it did not receive it, which shows as a warning on both sides.
 * Crossing between organisations is done on purpose with asOrg (lablink.ts), and every crossing writes an audit line in both. No patient name crosses.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { asOrg, labCaseStageChanged } from './lablink';
import { shipGuard } from './labcancel';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
type Who = { orgId: string; userId?: string | null; name?: string };

export const SHIP_STATES = ['planned', 'picked_up', 'on_the_way', 'delivered', 'failed', 'returned'] as const;
const OPEN = ['planned', 'picked_up', 'on_the_way'];
const NEXT: Record<string, string[]> = { planned: ['picked_up', 'on_the_way', 'delivered', 'failed'], picked_up: ['on_the_way', 'delivered', 'failed'], on_the_way: ['delivered', 'failed', 'returned'], delivered: [], failed: [], returned: [] };
export const PICKUP_WHAT = ['impression', 'remake', 'other'];
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const log = (q: Q, orgId: string, userId: string | null | undefined, action: string, entity: string, id: string, summary: string) =>
  q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [orgId, userId ?? null, action, entity, id, summary]);
const text = (v: any, max: number) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };

/** The link to a company's own tracking page: the lab's pattern with the number put in. Only http and https patterns are used. */
export function trackingUrl(pattern?: string | null, number?: string | null): string | null {
  if (!pattern || !number || !/^https?:\/\/[^\s]+$/i.test(pattern) || !pattern.includes('{number}')) return null;
  return pattern.replace('{number}', encodeURIComponent(number));
}
const courierText = (c: any) => (c ? `${c.name}${c.kind === 'driver' && c.mobile ? ` · ${c.mobile}` : ''}` : null);

// ------------------------------------------------------------------ couriers
export async function listCouriers(q: Q) { return q('select id, kind, name, mobile, tracking_pattern, active from lab_couriers where deleted_at is null order by active desc, kind, name'); }
export async function saveCourier(q: Q, lab: Who, b: any, id?: string) {
  const kind = id ? undefined : String(b.kind ?? ''); if (!id && !['driver', 'company'].includes(kind!)) throw new BadRequestException('Choose a driver of the lab or a courier company');
  const name = text(b.name, 120); if (!name) throw new BadRequestException('Write the name of the driver or the company');
  const mobile = text(b.mobile, 30), pattern = text(b.tracking_pattern, 300);
  if (pattern && (!/^https?:\/\/\S+$/i.test(pattern) || !pattern.includes('{number}'))) throw new BadRequestException('The tracking link must start with https:// and hold {number} where the tracking number goes');
  if (id) {
    const [c] = await q('update lab_couriers set name = $2, mobile = $3, tracking_pattern = $4, active = coalesce($5, active), updated_at = now() where id = $1 and deleted_at is null returning id', [id, name, mobile, pattern, typeof b.active === 'boolean' ? b.active : null]);
    if (!c) throw new NotFoundException(); await log(q, lab.orgId, lab.userId, 'update', 'lab_courier', id, name); return c;
  }
  const [c] = await q('insert into lab_couriers(org_id, kind, name, mobile, tracking_pattern, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [lab.orgId, kind, name, mobile, kind === 'company' ? pattern : null, lab.userId ?? null]);
  await log(q, lab.orgId, lab.userId, 'create', 'lab_courier', c.id, `${kind === 'driver' ? 'Driver' : 'Courier company'} ${name}`); return c;
}
export async function removeCourier(q: Q, lab: Who, id: string) {
  const [c] = await q('update lab_couriers set deleted_at = now(), active = false where id = $1 and deleted_at is null returning name', [id]); if (!c) throw new NotFoundException();
  await q('update lab_runs set revoked_at = now() where courier_id = $1 and revoked_at is null', [id]);
  await log(q, lab.orgId, lab.userId, 'delete', 'lab_courier', id, c.name); return { ok: true };
}

// ------------------------------------------------------------------ case stages
/** Moves one case to a stage with the same rules as the lab board, and mirrors it on the clinic's order (labCaseStageChanged). */
async function moveCase(q: Q, lab: Who, caseId: string, stage: string, extra?: { courier?: string | null; tracking?: string | null }) {
  const [c] = await q('select id, number, stage, qc, photos_required, cancelled_at from lab_cases where id = $1 and deleted_at is null', [caseId]); if (!c) throw new NotFoundException();
  if (c.cancelled_at) throw new BadRequestException(`The clinic cancelled case ${c.number}. Take it out of the shipment.`);
  if (extra) await q('update lab_cases set courier = coalesce($2, courier), tracking = coalesce($3, tracking) where id = $1', [caseId, extra.courier ?? null, extra.tracking ?? null]);
  if (c.stage === stage) return;
  if ((await q(`select 1 from lab_cancel_requests where case_id = $1 and state = 'open'`, [caseId])).length) throw new BadRequestException(`The clinic asked to cancel case ${c.number}. Answer the cancellation request before shipping it.`);
  const qc = c.qc ?? {}; if (['ready', 'shipped', 'delivered'].includes(stage) && !(qc.fit && qc.shade && qc.finish)) throw new BadRequestException(`Quality check of case ${c.number} is not complete: fit, shade and finish must all be ticked`);
  await shipGuard(q, caseId, !!c.photos_required, stage, c.stage);
  await q(`update lab_cases set stage = $2, stage_log = stage_log || jsonb_build_object('stage', $2::text, 'at', now(), 'by', $3::text), delivered_at = case when $2 = 'delivered' then now() else null end, updated_at = now() where id = $1`, [caseId, stage, lab.name ?? 'the lab']);
  await labCaseStageChanged(q, lab, caseId);
}

// ------------------------------------------------------------------ mirror on the clinic's order
async function shipmentRow(q: Q, id: string) {
  const [s] = await q(`select s.*, c.name as courier_name, c.kind as courier_kind, c.mobile as courier_mobile, c.tracking_pattern from lab_shipments s left join lab_couriers c on c.id = s.courier_id where s.id = $1`, [id]);
  if (!s) throw new NotFoundException(); return s;
}
/** Writes what the clinic needs onto each of its orders in the shipment. Runs inside the lab's transaction and crosses on purpose. */
async function mirror(q: Q, lab: Who, shipmentId: string) {
  const s = await shipmentRow(q, shipmentId);
  const rows = await q(`select sc.clinic_confirmed_at, sc.clinic_confirmed_by, sc.dispute_note, sc.dispute_at, lc.id as case_id, lc.source_org_id, lc.source_order_id from lab_shipment_cases sc join lab_cases lc on lc.id = sc.case_id where sc.shipment_id = $1 and lc.source_org_id is not null`, [shipmentId]);
  if (!rows.length || !s.clinic_org_id) return;
  const courier = courierText({ name: s.courier_name, kind: s.courier_kind, mobile: s.courier_mobile }), url = trackingUrl(s.tracking_pattern, s.tracking_no);
  const history = (s.log ?? []).map((e: any) => ({ event: e.event, at: e.at, by: e.by_kind ?? null, note: e.note ?? null }));
  await asOrg(q, lab.orgId, s.clinic_org_id, async () => {
    for (const r of rows) await q(`update lab_orders set ship_state = $3, ship_state_at = now(), ship_courier = $4, ship_tracking = $5, ship_tracking_url = $6, ship_expected_at = $7, ship_log = $8::jsonb,
      ship_driver_at = $9, ship_received_by = $10, ship_clinic_at = $11, ship_clinic_by = $12, ship_dispute = $13, ship_dispute_at = $14 where id = $1 and hub_case_id = $2 and deleted_at is null`,
      [r.source_order_id, r.case_id, s.state, courier, s.tracking_no, url, s.expected_at, JSON.stringify(history), s.delivered_by && s.delivered_by !== 'clinic' ? s.delivered_at : null, s.received_by_name, r.clinic_confirmed_at, r.clinic_confirmed_by, r.dispute_note, r.dispute_at]);
  });
}
const event = (q: Q, id: string, e: Record<string, any>) => q(`update lab_shipments set log = log || jsonb_build_array($2::jsonb), updated_at = now() where id = $1`, [id, JSON.stringify({ ...e, at: new Date().toISOString() })]);

// ------------------------------------------------------------------ shipments
/** Where a clinic's work goes: the branch of the order, and the clinic's address and phone from its profile. Crosses to read them. */
async function destination(q: Q, lab: Who, clinicOrg: string, orderIds: string[]) {
  return asOrg(q, lab.orgId, clinicOrg, async () => {
    const br = await q('select distinct b.name from lab_orders o join branches b on b.id = o.branch_id where o.id = any($1::uuid[])', [orderIds]);
    if (br.length > 1) throw new BadRequestException('These cases go to different branches of the clinic. Make one shipment per branch.');
    const [org] = await q(`select coalesce(settings->>'address', '') as address, coalesce(settings->>'phone', '') as phone from organisations where id = $1`, [clinicOrg]);
    return { branch: br[0]?.name ?? null, address: org?.address || null, phone: org?.phone || null };
  });
}
export async function createShipment(q: Q, lab: Who, b: any) {
  const ids: string[] = Array.isArray(b.case_ids) ? [...new Set(b.case_ids.map(String))] as string[] : [];
  if (!ids.length) throw new BadRequestException('Choose the cases that go in this shipment'); if (ids.length > 40) throw new BadRequestException('A shipment holds at most 40 cases');
  const cases = await q('select id, number, stage, client, source_org_id, source_order_id, cancelled_at from lab_cases where id = any($1::uuid[]) and deleted_at is null', [ids]);
  if (cases.length !== ids.length) throw new NotFoundException();
  for (const c of cases) {
    if (c.cancelled_at) throw new BadRequestException(`The clinic cancelled case ${c.number}. It cannot be shipped.`);
    if (c.stage !== 'ready') throw new BadRequestException(`Case ${c.number} is not at the ready stage. Only ready cases are shipped.`);
  }
  if (new Set(cases.map((c: any) => `${c.source_org_id ?? ''}|${c.source_org_id ? '' : c.client}`)).size > 1) throw new BadRequestException('A shipment goes to one clinic. Make one shipment per clinic.');
  if ((await q('select 1 from lab_shipment_cases where case_id = any($1::uuid[]) and open', [ids])).length) throw new BadRequestException('One of these cases is already in a shipment that is going on');
  let courier: any = null;
  if (b.courier_id) { [courier] = await q('select id, kind, name, mobile, tracking_pattern from lab_couriers where id = $1 and deleted_at is null and active', [b.courier_id]); if (!courier) throw new BadRequestException('Choose an active driver or courier company'); }
  const tracking = text(b.tracking_no, 80); if (courier?.kind === 'company' && !tracking) throw new BadRequestException('Type the tracking number the courier company gave you');
  const expected = b.expected_at ? new Date(b.expected_at) : null; if (expected && Number.isNaN(expected.getTime())) throw new BadRequestException('The expected time is not a valid date and time');
  const boxes = Math.min(Math.max(Math.round(Number(b.boxes) || 1), 1), 50);
  const first = cases[0], clinicOrg = first.source_org_id ?? null;
  const dest = clinicOrg ? await destination(q, lab, clinicOrg, cases.map((c: any) => c.source_order_id).filter(Boolean)) : { branch: null, address: null, phone: null };
  await q('select pg_advisory_xact_lock(hashtext($1))', [`lab_shipments:${lab.orgId}`]);
  const [s] = await q(`insert into lab_shipments(org_id, number, clinic_org_id, clinic_name, branch_name, address, phone, courier_id, tracking_no, expected_at, boxes, note, created_by, log)
    values ($1, (select coalesce(max(number), 0) + 1 from lab_shipments), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, jsonb_build_array(jsonb_build_object('event', 'planned', 'at', now(), 'by', $13::text, 'by_kind', 'lab'))) returning id, number`,
    [lab.orgId, clinicOrg, first.client, dest.branch, text(b.address, 300) ?? dest.address, text(b.phone, 40) ?? dest.phone, courier?.id ?? null, tracking, expected, boxes, text(b.note, 500), lab.userId ?? null, lab.name ?? 'the lab']);
  for (const c of cases) { await q('insert into lab_shipment_cases(org_id, shipment_id, case_id) values ($1,$2,$3)', [lab.orgId, s.id, c.id]); await q('update lab_cases set courier = $2, tracking = $3 where id = $1', [c.id, courierText(courier), tracking]); }
  await log(q, lab.orgId, lab.userId, 'create', 'lab_shipment', s.id, `Shipment ${s.number} to ${first.client}: ${cases.length} cases${courier ? `, ${courier.name}` : ''}`);
  if (clinicOrg) await asOrg(q, lab.orgId, clinicOrg, () => log(q, clinicOrg, null, 'update', 'lab_order', cases[0].source_order_id, `The lab planned shipment ${s.number} with ${cases.length} of your orders`));
  await mirror(q, lab, s.id);
  return s;
}
/** A shipment that has not left yet can be taken back: its cases are free to go in another one. */
export async function removePlannedShipment(q: Q, lab: Who, id: string) {
  const s = await shipmentRow(q, id); if (s.state !== 'planned') throw new BadRequestException('Only a shipment that has not been picked up yet can be removed');
  const cases = await q('select case_id from lab_shipment_cases where shipment_id = $1', [id]);
  for (const c of cases) await q('update lab_cases set courier = null, tracking = null where id = $1', [c.case_id]);
  if (s.clinic_org_id) await asOrg(q, lab.orgId, s.clinic_org_id, async () => {
    const orders = await q(`select id from lab_orders where hub_case_id = any($1::uuid[])`, [cases.map((c: any) => c.case_id)]);
    for (const o of orders) await q(`update lab_orders set ship_state = null, ship_state_at = null, ship_courier = null, ship_tracking = null, ship_tracking_url = null, ship_expected_at = null, ship_log = '[]'::jsonb where id = $1`, [o.id]);
  });
  await q('delete from lab_shipment_cases where shipment_id = $1', [id]); await q('delete from lab_shipments where id = $1', [id]);
  await log(q, lab.orgId, lab.userId, 'delete', 'lab_shipment', id, `Planned shipment ${s.number} removed`); return { ok: true };
}

/**
 * A shipment moves on. By the lab (any courier) or by the driver from the run link. Picked up and on the way ship the cases;
 * delivered needs the name of the person who received it and delivers the cases (the clinic's order is received once, with its bill);
 * failed and returned need a reason and send the cases back to ready.
 */
export async function setShipmentState(q: Q, lab: Who, id: string, b: any, by: 'lab' | 'driver', runId?: string) {
  const s = await shipmentRow(q, id), to = String(b.state ?? '');
  if (!SHIP_STATES.includes(to as any)) throw new BadRequestException('Unknown shipment state');
  if (!NEXT[s.state].includes(to)) throw new BadRequestException(`This shipment is ${s.state.replace(/_/g, ' ')}. It cannot become ${to.replace(/_/g, ' ')}.`);
  const reason = text(b.reason, 300), receivedBy = text(b.received_by, 120), sig = b.signature ? String(b.signature) : null;
  if (['failed', 'returned'].includes(to) && !reason) throw new BadRequestException('Write the reason');
  if (to === 'delivered' && by === 'driver' && !receivedBy) throw new BadRequestException('Write the name of the person who received it');
  if (sig && (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig) || sig.length > 300_000)) throw new BadRequestException('The signature could not be read. Sign again.');
  const cases = (await q('select case_id from lab_shipment_cases where shipment_id = $1', [id])).map((r: any) => r.case_id);
  const courier = courierText({ name: s.courier_name, kind: s.courier_kind, mobile: s.courier_mobile });
  if (to === 'picked_up' || (to === 'on_the_way' && s.state === 'planned')) for (const c of cases) await moveCase(q, lab, c, 'shipped', { courier, tracking: s.tracking_no });
  if (to === 'delivered') { for (const c of cases) { const [x] = await q('select stage, cancelled_at from lab_cases where id = $1', [c]); if (!x.cancelled_at && x.stage !== 'delivered') { if (x.stage === 'ready') await moveCase(q, lab, c, 'shipped', { courier, tracking: s.tracking_no }); await moveCase(q, lab, c, 'delivered'); } } }
  if (['failed', 'returned'].includes(to)) {
    if ((await q('select 1 from lab_shipment_cases where shipment_id = $1 and clinic_confirmed_at is not null', [id])).length) throw new BadRequestException('The clinic already confirmed it received this work');
    for (const c of cases) { const [x] = await q('select stage, cancelled_at from lab_cases where id = $1', [c]); if (!x.cancelled_at && x.stage === 'shipped') await moveCase(q, lab, c, 'ready'); }
  }
  await q(`update lab_shipments set state = $2, reason = coalesce($3, reason),
      picked_at = case when $2 in ('picked_up','on_the_way','delivered') then coalesce(picked_at, now()) else picked_at end,
      on_way_at = case when $2 = 'on_the_way' then coalesce(on_way_at, now()) else on_way_at end,
      delivered_at = case when $2 = 'delivered' then now() else delivered_at end, delivered_by = case when $2 = 'delivered' then $4 else delivered_by end,
      received_by_name = case when $2 = 'delivered' then $5 else received_by_name end, signature = case when $2 = 'delivered' then $6 else signature end,
      closed_at = case when $2 in ('delivered','failed','returned') then now() else closed_at end, run_id = coalesce($7, run_id), updated_at = now() where id = $1`,
    [id, to, reason, by, receivedBy, sig, runId ?? null]);
  if (['delivered', 'failed', 'returned'].includes(to)) await q('update lab_shipment_cases set open = false where shipment_id = $1', [id]);
  await event(q, id, { event: to, by: lab.name ?? (by === 'driver' ? 'the driver' : 'the lab'), by_kind: by, note: to === 'delivered' ? receivedBy : reason });
  const what = to === 'delivered' ? `delivered${receivedBy ? `, received by ${receivedBy}` : ''}` : `${to.replace(/_/g, ' ')}${reason ? `: ${reason}` : ''}`;
  await log(q, lab.orgId, lab.userId, 'update', 'lab_shipment', id, `Shipment ${s.number} ${what} (${by === 'driver' ? 'marked by the driver' : 'marked by the lab'})`);
  if (s.clinic_org_id) await asOrg(q, lab.orgId, s.clinic_org_id, () => log(q, s.clinic_org_id, null, 'update', 'lab_shipment', id, `The lab's shipment ${s.number}: ${what}`));
  await mirror(q, lab, id);
  return { ok: true, state: to };
}

// ------------------------------------------------------------------ lists for the lab
export async function shippingBoard(q: Q) {
  const ready = await q(`select c.id, c.number, c.client, c.source_org_id, c.due_on, c.teeth, p.name as product, p.name_ar as product_ar, c.photos_required,
      (select count(*)::int from lab_case_photos ph where ph.case_id = c.id and ph.deleted_at is null) as photos
    from lab_cases c left join lab_products p on p.id = c.product_id
    where c.deleted_at is null and c.cancelled_at is null and c.stage = 'ready' and not exists (select 1 from lab_shipment_cases sc where sc.case_id = c.id and sc.open) order by c.client, c.due_on nulls last, c.number`);
  const shipments = await q(`select s.id, s.number, s.clinic_name, s.branch_name, s.address, s.phone, s.state, s.reason, s.tracking_no, s.expected_at, s.boxes, s.note, s.picked_at, s.delivered_at, s.delivered_by, s.received_by_name, s.created_at, s.log,
      c.id as courier_id, c.name as courier_name, c.kind as courier_kind, c.mobile as courier_mobile, c.tracking_pattern,
      (select json_agg(json_build_object('case_id', lc.id, 'number', lc.number, 'stage', lc.stage, 'clinic_confirmed_at', sc.clinic_confirmed_at, 'clinic_confirmed_by', sc.clinic_confirmed_by, 'dispute', sc.dispute_note, 'dispute_at', sc.dispute_at) order by lc.number) from lab_shipment_cases sc join lab_cases lc on lc.id = sc.case_id where sc.shipment_id = s.id) as cases
    from lab_shipments s left join lab_couriers c on c.id = s.courier_id where s.state in ('planned','picked_up','on_the_way') or s.closed_at > now() - interval '14 days' or exists (select 1 from lab_shipment_cases sc where sc.shipment_id = s.id and sc.dispute_at is not null and sc.clinic_confirmed_at is null)
    order by (s.state in ('planned','picked_up','on_the_way')) desc, s.number desc limit 200`);
  for (const s of shipments) { s.tracking_url = trackingUrl(s.tracking_pattern, s.tracking_no); s.disputes = (s.cases ?? []).filter((c: any) => c.dispute && !c.clinic_confirmed_at).length; }
  const pickups = await q(`select p.*, c.name as courier_name from lab_pickups p left join lab_couriers c on c.id = p.courier_id where p.state in ('asked','planned') or p.updated_at > now() - interval '7 days' order by (p.state in ('asked','planned')) desc, p.created_at desc limit 200`);
  const runs = await q(`select r.id, r.courier_id, r.run_on, r.expires_at, r.revoked_at, r.views, c.name as courier_name from lab_runs r join lab_couriers c on c.id = r.courier_id where r.run_on >= (now() at time zone 'Africa/Cairo')::date - 1 order by r.created_at desc`);
  return { ready, shipments, pickups, runs, couriers: await listCouriers(q) };
}
/** On time: a case delivered (by the driver's mark or the clinic's confirmation, whichever came first) on or before its due day. */
export async function courierStats(q: Q) {
  const base = `from lab_shipment_cases sc join lab_shipments s on s.id = sc.shipment_id join lab_cases lc on lc.id = sc.case_id left join lab_couriers c on c.id = s.courier_id`;
  const done = `least(s.delivered_at, sc.clinic_confirmed_at)`;
  const per = (key: string) => q(`select ${key} as name, count(distinct s.id) filter (where s.state = 'delivered')::int as shipments, count(*) filter (where s.state = 'delivered')::int as cases,
      count(*) filter (where s.state = 'delivered' and lc.due_on is not null and (${done} at time zone 'Africa/Cairo')::date <= lc.due_on)::int as on_time,
      count(*) filter (where s.state = 'delivered' and lc.due_on is not null)::int as with_due,
      count(distinct s.id) filter (where s.state in ('failed','returned'))::int as failed,
      count(*) filter (where sc.dispute_at is not null and sc.clinic_confirmed_at is null)::int as disputes ${base} group by 1 order by 1`);
  const rows = (r: any[]) => r.map((x) => ({ ...x, on_time_pct: x.with_due ? Math.round((100 * x.on_time) / x.with_due) : null }));
  return { clinics: rows(await per('s.clinic_name')), couriers: rows(await per(`coalesce(c.name, 'No courier')`)) };
}

// ------------------------------------------------------------------ runs of a driver (the private link)
export async function makeRun(q: Q, lab: Who, courierId: string) {
  const [c] = await q(`select id, name, kind from lab_couriers where id = $1 and deleted_at is null and active`, [courierId]); if (!c) throw new NotFoundException();
  if (c.kind !== 'driver') throw new BadRequestException('A run link is for a driver of the lab. A courier company has its own tracking.');
  const token = crypto.randomBytes(24).toString('base64url');
  // a new link for the same driver and day replaces the old one
  await q(`update lab_runs set revoked_at = now() where courier_id = $1 and run_on = (now() at time zone 'Africa/Cairo')::date and revoked_at is null`, [courierId]);
  const [r] = await q(`insert into lab_runs(org_id, courier_id, run_on, token_hash, expires_at, created_by) values ($1, $2, (now() at time zone 'Africa/Cairo')::date, $3, (((now() at time zone 'Africa/Cairo')::date + 1)::timestamp at time zone 'Africa/Cairo'), $4) returning id, run_on, expires_at`,
    [lab.orgId, courierId, hash(token), lab.userId ?? null]);
  await log(q, lab.orgId, lab.userId, 'create', 'lab_run', r.id, `Run link of today for ${c.name}`);
  return { ...r, token };
}
export async function revokeRun(q: Q, lab: Who, id: string) {
  const [r] = await q('update lab_runs set revoked_at = now() where id = $1 and revoked_at is null returning id', [id]); if (!r) throw new NotFoundException();
  await log(q, lab.orgId, lab.userId, 'delete', 'lab_run', id, 'Run link ended'); return { ok: true };
}
/**
 * Opens a run link, inside a transaction that starts with no organisation: the run row is visible only by the hash of its link (the wall rule of
 * lab_runs), then the transaction works as the run's lab. Only today's link of an active driver works.
 */
export async function openRun(q: Q, token: string) {
  await q("select set_config('app.run_token', $1, true)", [hash(String(token))]);
  const [r] = await q(`select * from lab_runs where token_hash = $1 and revoked_at is null and expires_at > now() and run_on = (now() at time zone 'Africa/Cairo')::date`, [hash(String(token))]);
  await q("select set_config('app.run_token', '', true)");
  if (!r) throw new NotFoundException('This run link is not valid any more. Ask the lab for today\'s link.');
  await q("select set_config('app.org_id', $1, true)", [r.org_id]);
  const [c] = await q('select name, kind, deleted_at, active from lab_couriers where id = $1', [r.courier_id]);
  if (!c || c.deleted_at || !c.active) throw new NotFoundException('This run link is not valid any more. Ask the lab for today\'s link.');
  await q('update lab_runs set views = views + 1 where id = $1', [r.id]);
  return { ...r, driver: c.name };
}
/** The driver's stops: shipments and pickups given to this driver that are still going on, or that were closed today. No patient name. */
export async function runStops(q: Q, run: any) {
  const today = `(now() at time zone 'Africa/Cairo')::date`;
  const ships = await q(`select s.id, s.number, s.clinic_name, s.branch_name, s.address, s.phone, s.boxes, s.state, s.note, s.expected_at, s.received_by_name, s.reason,
      (select count(*)::int from lab_shipment_cases sc where sc.shipment_id = s.id) as cases,
      (select string_agg(lc.number::text, ', ' order by lc.number) from lab_shipment_cases sc join lab_cases lc on lc.id = sc.case_id where sc.shipment_id = s.id) as case_numbers
    from lab_shipments s where s.courier_id = $1 and (s.state in ('planned','picked_up','on_the_way') or (s.closed_at at time zone 'Africa/Cairo')::date = ${today}) order by s.number`, [run.courier_id]);
  const picks = await q(`select p.id, p.clinic_name, p.branch_name, p.address, p.phone, p.what, p.note, p.state, p.ready_from, p.case_number
    from lab_pickups p where p.courier_id = $1 and (p.state = 'planned' or (p.state = 'collected' and (p.collected_at at time zone 'Africa/Cairo')::date = ${today})) order by p.created_at`, [run.courier_id]);
  return [...ships.map((s: any) => ({ kind: 'delivery', ...s })), ...picks.map((p: any) => ({ kind: 'pickup', ...p }))];
}
export async function driverAct(q: Q, run: any, stopId: string, b: any) {
  const who: Who = { orgId: run.org_id, userId: null, name: `Driver ${run.driver}` };
  const stops = await runStops(q, run), stop = stops.find((s: any) => s.id === stopId); if (!stop) throw new NotFoundException('This stop is not on your run today');
  if (stop.kind === 'delivery') {
    const action = String(b.action ?? '');
    if (!['picked_up', 'on_the_way', 'delivered', 'failed'].includes(action)) throw new BadRequestException('Unknown action');
    return setShipmentState(q, who, stopId, { state: action, reason: b.reason, received_by: b.received_by, signature: b.signature }, 'driver', run.id);
  }
  if (b.action !== 'collected') throw new BadRequestException('Unknown action');
  return collectPickup(q, who, stopId, b.from_name, 'driver');
}

// ------------------------------------------------------------------ pickups
/** The clinic asks the lab to collect impressions, or a case going back for a remake. Kept in the lab, mirrored on the clinic's order. */
export async function askPickup(q: Q, clinic: Who, orderId: string, b: any) {
  const what = String(b.what ?? ''); if (!PICKUP_WHAT.includes(what)) throw new BadRequestException('Choose what the lab should collect');
  const [o] = await q(`select o.id, o.number, o.hub_case_id, o.hub_case_number, o.status, o.pickup_state, l.hub_org_id, b.name as branch from lab_orders o left join associates l on l.id = o.lab_id join branches b on b.id = o.branch_id where o.id = $1 and o.deleted_at is null`, [orderId]);
  if (!o) throw new NotFoundException(); if (!o.hub_case_id || !o.hub_org_id) throw new BadRequestException('This order is not with a lab on the hub. Send it to the linked lab first.');
  if (['asked', 'planned'].includes(o.pickup_state)) throw new BadRequestException('A pickup for this order is already asked. Cancel it first to change it.');
  if (!(await q('select 1 from lab_links where lab_org_id = $1 and clinic_org_id = $2 and unlinked_at is null', [o.hub_org_id, clinic.orgId])).length) throw new BadRequestException('The link with this lab was ended. Link the lab again first.');
  const ready = b.ready_from ? new Date(b.ready_from) : null; if (ready && Number.isNaN(ready.getTime())) throw new BadRequestException('The time it is ready is not a valid date and time');
  const [org] = await q(`select name, coalesce(settings->>'address', '') as address, coalesce(settings->>'phone', '') as phone from organisations where id = $1`, [clinic.orgId]);
  const note = text(b.note, 300);
  const p = await asOrg(q, clinic.orgId, o.hub_org_id, async () => {
    const [p] = await q(`insert into lab_pickups(org_id, clinic_org_id, clinic_name, branch_name, address, phone, source_order_id, order_number, case_number, what, note, ready_from) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [o.hub_org_id, clinic.orgId, org.name, o.branch, org.address || null, org.phone || null, o.id, o.number, o.hub_case_number, what, note, ready]);
    await log(q, o.hub_org_id, null, 'create', 'lab_pickup', p.id, `${org.name} asked for a pickup (${what}) for their order ${o.number}, your case ${o.hub_case_number}`);
    return p;
  });
  await q(`update lab_orders set pickup_state = 'asked', pickup_what = $2, pickup_note = $3, pickup_at = now() where id = $1`, [o.id, what, note]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'lab_order', o.id, `Pickup asked from the lab (${what})`);
  return { id: p.id, state: 'asked' };
}
async function pickupOfOrder(q: Q, clinic: Who, orderId: string) {
  const [o] = await q(`select o.id, o.pickup_state, l.hub_org_id from lab_orders o left join associates l on l.id = o.lab_id where o.id = $1 and o.deleted_at is null`, [orderId]); if (!o) throw new NotFoundException();
  return o;
}
export async function cancelPickup(q: Q, clinic: Who, orderId: string) {
  const o = await pickupOfOrder(q, clinic, orderId); if (!['asked', 'planned'].includes(o.pickup_state) || !o.hub_org_id) throw new BadRequestException('There is no pickup waiting for this order');
  await asOrg(q, clinic.orgId, o.hub_org_id, async () => {
    const [p] = await q(`update lab_pickups set state = 'cancelled', cancelled_at = now(), updated_at = now() where source_order_id = $1 and clinic_org_id = $2 and state in ('asked','planned') returning id`, [orderId, clinic.orgId]);
    if (p) await log(q, o.hub_org_id, null, 'update', 'lab_pickup', p.id, 'The clinic cancelled its pickup request');
  });
  await q(`update lab_orders set pickup_state = 'cancelled', pickup_at = now() where id = $1`, [orderId]);
  await log(q, clinic.orgId, clinic.userId, 'update', 'lab_order', orderId, 'Pickup request cancelled'); return { ok: true };
}
async function mirrorPickup(q: Q, lab: Who, p: any) {
  await asOrg(q, lab.orgId, p.clinic_org_id, async () => {
    await q(`update lab_orders set pickup_state = $2, pickup_at = now() where id = $1 and deleted_at is null`, [p.source_order_id, p.state]);
    await log(q, p.clinic_org_id, null, 'update', 'lab_order', p.source_order_id, p.state === 'planned' ? 'The lab planned the pickup' : `The lab collected it${p.collected_from_name ? `, given by ${p.collected_from_name}` : ''}`);
  });
}
export async function planPickup(q: Q, lab: Who, id: string, courierId: string) {
  const [c] = await q(`select id, name from lab_couriers where id = $1 and kind = 'driver' and deleted_at is null and active`, [courierId]); if (!c) throw new BadRequestException('Choose a driver of the lab');
  const [p] = await q(`update lab_pickups set state = 'planned', courier_id = $2, updated_at = now() where id = $1 and state in ('asked','planned') returning *`, [id, courierId]); if (!p) throw new NotFoundException();
  await log(q, lab.orgId, lab.userId, 'update', 'lab_pickup', id, `Pickup from ${p.clinic_name} given to ${c.name}`);
  await mirrorPickup(q, lab, p); return { ok: true };
}
export async function collectPickup(q: Q, lab: Who, id: string, fromName: any, by: 'lab' | 'driver') {
  const [p] = await q(`update lab_pickups set state = 'collected', collected_at = now(), collected_from_name = $2, updated_at = now() where id = $1 and state in ('asked','planned') returning *`, [id, text(fromName, 120)]);
  if (!p) throw new BadRequestException('This pickup is not waiting any more');
  await log(q, lab.orgId, lab.userId, 'update', 'lab_pickup', id, `Collected from ${p.clinic_name} (${by === 'driver' ? 'marked by the driver' : 'marked by the lab'})`);
  await mirrorPickup(q, lab, p); return { ok: true, state: 'collected' };
}

// ------------------------------------------------------------------ clinic side: receipt and disagreement
async function hubOrder(q: Q, orderId: string) {
  const [o] = await q(`select o.id, o.number, o.status, o.hub_case_id, o.hub_case_number, o.hub_stage, o.ship_state, o.ship_driver_at, o.ship_clinic_at, l.hub_org_id from lab_orders o left join associates l on l.id = o.lab_id where o.id = $1 and o.deleted_at is null`, [orderId]);
  if (!o) throw new NotFoundException(); if (!o.hub_case_id) throw new BadRequestException('This order is not with a lab on the hub');
  if (!o.hub_org_id) throw new BadRequestException('The link with this lab was ended. Mark the order as received in its status instead.');
  return o;
}
/**
 * The clinic received the work (from the order, or from the QR of the delivery note). The case is delivered at the lab through the usual path,
 * so the clinic's order is received and its bill made once; the clinic's confirmation is kept beside the driver's, and a disagreement is cleared.
 */
export async function clinicReceived(q: Q, clinic: Who, orderId: string) {
  const o = await hubOrder(q, orderId); if (o.status === 'canceled' || o.hub_stage === 'cancelled') throw new BadRequestException('This order was cancelled');
  if (o.ship_clinic_at) return { ok: true, already: true };
  const [me] = await q('select name from organisations where id = $1', [clinic.orgId]);
  await asOrg(q, clinic.orgId, o.hub_org_id, async () => {
    const lab: Who = { orgId: o.hub_org_id, userId: null, name: `${me.name} (clinic)` };
    const [c] = await q('select id, stage, cancelled_at from lab_cases where id = $1', [o.hub_case_id]); if (!c || c.cancelled_at) throw new BadRequestException('This case was cancelled at the lab');
    if (!['ready', 'shipped', 'delivered'].includes(c.stage)) throw new BadRequestException('The lab has not finished this case yet, so it cannot have been delivered');
    const [sc] = await q('select id, shipment_id from lab_shipment_cases where case_id = $1 order by open desc, id desc limit 1', [c.id]);
    if (sc) await q(`update lab_shipment_cases set clinic_confirmed_at = now(), clinic_confirmed_by = $2, dispute_note = null, dispute_at = null where id = $1`, [sc.id, clinic.name ?? 'the clinic']);
    if (c.stage !== 'delivered') { if (c.stage === 'ready') await moveCase(q, lab, c.id, 'shipped'); await moveCase(q, lab, c.id, 'delivered'); }
    if (sc) {
      // when every case of the shipment is in the clinic's hands, the shipment is delivered too
      const [left] = await q(`select count(*)::int as n from lab_shipment_cases sc join lab_cases lc on lc.id = sc.case_id where sc.shipment_id = $1 and lc.stage <> 'delivered' and lc.cancelled_at is null`, [sc.shipment_id]);
      const [s] = await q('select state, number from lab_shipments where id = $1', [sc.shipment_id]);
      if (!left.n && OPEN.includes(s.state)) {
        await q(`update lab_shipments set state = 'delivered', delivered_at = coalesce(delivered_at, now()), delivered_by = coalesce(delivered_by, 'clinic'), picked_at = coalesce(picked_at, now()), closed_at = now(), updated_at = now() where id = $1`, [sc.shipment_id]);
        await q('update lab_shipment_cases set open = false where shipment_id = $1', [sc.shipment_id]);
      }
      await event(q, sc.shipment_id, { event: 'clinic_received', by: me.name, by_kind: 'clinic', note: `case ${o.hub_case_number}` });
      await mirror(q, lab, sc.shipment_id);
    }
    await log(q, o.hub_org_id, null, 'update', 'lab_case', c.id, `${me.name} confirmed it received case ${o.hub_case_number}`);
  });
  await q(`update lab_orders set ship_clinic_at = coalesce(ship_clinic_at, now()), ship_clinic_by = coalesce(ship_clinic_by, $2), ship_dispute = null, ship_dispute_at = null, ship_seen_at = now() where id = $1`, [orderId, clinic.name ?? 'the clinic']);
  await log(q, clinic.orgId, clinic.userId, 'update', 'lab_order', orderId, `Received from the lab: case ${o.hub_case_number}`);
  return { ok: true };
}
/** The lab or its driver marked it delivered, but the clinic did not get it: a warning on both sides until the clinic confirms receipt. */
export async function clinicNotReceived(q: Q, clinic: Who, orderId: string, note: any) {
  const o = await hubOrder(q, orderId); const why = text(note, 300); if (!why) throw new BadRequestException('Write what happened, for the lab');
  if (!o.ship_driver_at) throw new BadRequestException('The lab has not marked this order as delivered');
  if (o.ship_clinic_at) throw new BadRequestException('You already confirmed you received this order');
  const [me] = await q('select name from organisations where id = $1', [clinic.orgId]);
  await asOrg(q, clinic.orgId, o.hub_org_id, async () => {
    const [sc] = await q('select id, shipment_id from lab_shipment_cases where case_id = $1 order by id desc limit 1', [o.hub_case_id]); if (!sc) throw new BadRequestException('This order was not in a shipment');
    await q('update lab_shipment_cases set dispute_note = $2, dispute_at = now() where id = $1', [sc.id, why]);
    await event(q, sc.shipment_id, { event: 'clinic_not_received', by: me.name, by_kind: 'clinic', note: why });
    await log(q, o.hub_org_id, null, 'update', 'lab_shipment', sc.shipment_id, `${me.name} says it did not receive case ${o.hub_case_number}: ${why}`);
    await mirror(q, { orgId: o.hub_org_id, userId: null, name: me.name }, sc.shipment_id);
  });
  await log(q, clinic.orgId, clinic.userId, 'update', 'lab_order', orderId, `Told the lab the order was not received: ${why}`);
  return { ok: true };
}
/** What the clinic sees about the delivery of its own order. Opening it clears the alert. */
export async function orderShipping(q: Q, clinic: Who, orderId: string, markSeen: boolean) {
  const [o] = await q(`select id, hub_case_id, ship_state, ship_state_at, ship_courier, ship_tracking, ship_tracking_url, ship_expected_at, ship_log, ship_driver_at, ship_received_by, ship_clinic_at, ship_clinic_by, ship_dispute, ship_dispute_at,
    pickup_state, pickup_what, pickup_note, pickup_at, status from lab_orders where id = $1 and deleted_at is null`, [orderId]); if (!o) throw new NotFoundException();
  if (markSeen && o.ship_state) await q('update lab_orders set ship_seen_at = now() where id = $1', [orderId]);
  return o;
}
/** The QR of a delivery note holds the lab's case id: the clinic finds its own order for it (its own rows only, behind the wall). */
export async function orderForCase(q: Q, caseId: string) {
  const [o] = await q(`select x.id, x.number, x.item, x.status, x.hub_case_id, x.hub_case_number, x.hub_stage, pe.full_name as patient from lab_orders x
    left join patients p on p.id = x.patient_id left join persons pe on pe.id = p.person_id where x.hub_case_id = $1 and x.deleted_at is null`, [caseId]);
  if (!o) throw new NotFoundException('This delivery note is not for an order of your clinic'); return o;
}
