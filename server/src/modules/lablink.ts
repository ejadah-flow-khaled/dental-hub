/**
 * Link between a clinic and a dental lab that is its own organisation on the hub.
 * The wall between organisations stays in place. The only crossing is `asOrg` below: inside the caller's transaction the server switches to the other
 * organisation on purpose, does one small job, and switches back. Every crossing writes an audit line in BOTH organisations.
 * What crosses from the clinic to the lab: the clinic's name, the file number and the order number, the item, teeth, shade and due day. Never the patient's name or phone.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { hubCaseProduct } from './labbilling';
import { labPhotosRequired } from './labcancel';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
type Who = { orgId: string; userId?: string | null; name?: string };

export async function asOrg<T>(q: Q, home: string, other: string, fn: () => Promise<T>): Promise<T> {
  await q("select set_config('app.org_id', $1, true)", [other]);
  const out = await fn();   // if this throws, the whole transaction is rolled back, so there is nothing to switch back
  await q("select set_config('app.org_id', $1, true)", [home]);
  return out;
}
const log = (q: Q, orgId: string, userId: string | null | undefined, action: string, entity: string, id: string, summary: string) =>
  q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [orgId, userId ?? null, action, entity, id, summary]);

/** What happens when a lab order changes status, whoever changes it: dates are stamped, and the lab bill becomes an unpaid expense the first time the work comes back. */
export async function labOrderStatusChanged(q: Q, who: Who, id: string, status: string) {
  await q(`update lab_orders set sent_on = case when $2 = 'sent' then coalesce(sent_on, current_date) else sent_on end, received_on = case when $2 in ('received','delivered') then coalesce(received_on, current_date) else received_on end where id = $1`, [id, status]);
  const [o] = await q('select * from lab_orders where id = $1', [id]);
  if (['received', 'delivered'].includes(status) && !o.expense_id && Number(o.cost) > 0) {
    const [cat] = await q(`select id from expense_categories where name = 'Lab fees' and deleted_at is null limit 1`);
    const [e] = await q(`insert into expenses(org_id, branch_id, number, category_id, associate_id, title, amount, spent_on, source, created_by) values ($1,$2,(select coalesce(max(number),0)+1 from expenses),$3,$4,$5,$6,current_date,'lab_order',$7) returning id`,
      [who.orgId, o.branch_id, cat?.id ?? null, o.lab_id, `Lab order ${o.number}: ${o.item}`, o.cost, who.userId ?? null]);
    await q('update lab_orders set expense_id = $2 where id = $1', [id, e.id]);
  }
  return o;
}

export const newCode = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.randomBytes(8); let s = ''; for (let i = 0; i < 8; i++) s += a[b[i] % a.length]; return `${s.slice(0, 4)}-${s.slice(4)}`; };

async function activeLink(q: Q, labOrg: string, clinicOrg: string) { return (await q('select id from lab_links where lab_org_id = $1 and clinic_org_id = $2 and unlinked_at is null limit 1', [labOrg, clinicOrg]))[0]; }

/** Creates the case in the lab's organisation for a clinic order (a first send, or a remake). */
async function createHubCase(q: Q, who: Who, o: any, remakeReason?: string) {
  if (!o.hub_org_id) throw new BadRequestException("This lab is not linked on the hub. Ask the lab for its link code and type it on the lab's card in Associates.");
  if (!(await activeLink(q, o.hub_org_id, who.orgId))) throw new BadRequestException('The link with this lab was ended. Link the lab again before sending orders to it.');
  const c = await asOrg(q, who.orgId, o.hub_org_id, async () => {
    await q('select pg_advisory_xact_lock(hashtext($1))', [`lab_cases:${o.hub_org_id}`]);
    // a product the clinic chose from this lab's price list travels with the order; a remake is not charged again
    const prod = await hubCaseProduct(q, who.orgId, o.lab_product_id);
    const [c] = await q(`insert into lab_cases(org_id, number, client, patient_ref, teeth, shade, due_on, note, is_remake, remake_reason, source_org_id, source_order_id, product_id, price, photos_required, stage_log)
      values ($1, (select coalesce(max(number), 0) + 1 from lab_cases), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, jsonb_build_array(jsonb_build_object('stage', 'received', 'at', now(), 'by', $2::text))) returning id, number`,
      [o.hub_org_id, o.clinic, `File ${o.file_no} · order ${o.number}`, o.teeth, o.shade, o.due_on, o.item, !!remakeReason, remakeReason ?? null, who.orgId, o.id, prod?.id ?? null, prod && !remakeReason ? Number(prod.price) : 0, await labPhotosRequired(q, o.hub_org_id)]);
    await log(q, o.hub_org_id, null, 'create', 'lab_case', c.id, `${remakeReason ? 'Remake' : 'Order'} received from ${o.clinic}, their order ${o.number}`);
    return c;
  });
  await q(`update lab_orders set hub_case_id = $2, hub_case_number = $3, hub_stage = 'received', hub_stage_at = now(), hub_photos = 0, hub_cancel_state = null, status = case when status = 'draft' then 'sent' else status end, sent_on = coalesce(sent_on, current_date) where id = $1`, [o.id, c.id, c.number]);
  await log(q, who.orgId, who.userId, 'update', 'lab_order', o.id, `${remakeReason ? 'Remake sent' : 'Sent'} to the lab on the hub (${o.lab_name}), their case ${c.number}`);
  return c;
}
const ORDER_SQL = `select o.*, p.file_no, l.hub_org_id, l.name as lab_name, org.name as clinic from lab_orders o join patients p on p.id = o.patient_id left join associates l on l.id = o.lab_id join organisations org on org.id = o.org_id where o.id = $1 and o.deleted_at is null`;

export async function sendOrderToHub(q: Q, who: Who, orderId: string) {
  const [o] = await q(ORDER_SQL, [orderId]); if (!o) throw new NotFoundException();
  if (o.hub_case_id) throw new BadRequestException('This order was already sent to the lab on the hub');
  if (!o.lab_id) throw new BadRequestException('Choose the lab before sending the order');
  if (o.status === 'canceled') throw new BadRequestException('A canceled order cannot be sent');
  if (o.fac_approval && o.fac_approval !== 'approved') throw new BadRequestException('A student\'s lab order waits for the supervisor\'s approval before it can go to the lab');   // faculty (faculty2.ts)
  return createHubCase(q, who, o);
}
/** The clinic asked for a remake of an order that went through the hub: the lab gets a new linked case marked as a remake. */
export async function remakeOnHub(q: Q, who: Who, orderId: string, reason?: string) {
  const [o] = await q(ORDER_SQL, [orderId]); if (!o || !o.hub_case_id) return null;
  return createHubCase(q, who, o, (reason && String(reason).trim()) || 'Remake requested by the clinic');
}
/** The lab moved a case to another stage: the clinic's order shows it. On delivery the clinic's order is received through the usual path, so the bill is created once. */
export async function labCaseStageChanged(q: Q, lab: Who, caseId: string) {
  const [c] = await q('select id, number, stage, price, source_org_id, source_order_id, cancelled_at from lab_cases where id = $1', [caseId]); if (!c?.source_org_id || c.cancelled_at) return;
  const [me] = await q('select name from organisations where id = $1', [lab.orgId]);
  await asOrg(q, lab.orgId, c.source_org_id, async () => {
    const [o] = await q('select id, status, cost, number from lab_orders where id = $1 and hub_case_id = $2 and deleted_at is null', [c.source_order_id, c.id]); if (!o) return;   // an older case replaced by a remake no longer drives the order
    await q(`update lab_orders set hub_stage = $2, hub_stage_at = now(), status = case when status in ('draft','sent','remake') and $2 <> 'received' and $2 <> 'delivered' then 'in_lab' else status end where id = $1`, [o.id, c.stage]);
    if (c.stage === 'delivered' && !['received', 'delivered', 'canceled'].includes(o.status)) {
      await q(`update lab_orders set status = 'received', cost = case when cost = 0 then $2 else cost end where id = $1`, [o.id, Number(c.price) || 0]);
      await labOrderStatusChanged(q, { orgId: c.source_org_id, userId: null }, o.id, 'received');
      await log(q, c.source_org_id, null, 'update', 'lab_order', o.id, `Received: ${me?.name ?? 'the lab'} delivered their case ${c.number}`);
    }
  });
}
