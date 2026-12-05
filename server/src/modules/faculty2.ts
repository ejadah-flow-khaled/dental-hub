/**
 * The faculty gets the patient portal, the CRM and lab orders to an outside lab (the parts a clinic has), with the faculty's own walls.
 * - The portal, the CRM and the clinic side of the lab link are opened to the faculty type in core/orgtypes.ts. A faculty STUDENT never reaches
 *   them, whatever a permission group says (core/orgtypes.ts studentRefusal, checked by the guard).
 * - Lab orders asked by a student: only for a patient of one of the student's own open cases, and only after a supervisor who sees that case approves
 *   (the same idea as the step sign off). The supervisor's approval sends the order to the linked lab at once. Until then the order cannot be sent,
 *   and its status cannot move past draft, by any screen.
 * - A department head or a supervisor sees the lab orders of the cases of their department (and group); the dean and the faculty's administrator see all.
 * - The portal shows a faculty patient the treating student and the supervisor of their cases (portalSummary in hub.controller.ts).
 */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Auth, audit } from '../core/auth';
import { Q } from '../db/db';
import { RESOURCES } from './resources';
import { clinicPriceLists, fillOrderFromLabProduct } from './labbilling';
import { sendOrderToHub } from './lablink';
import { facRole } from './faculty';

const canManage = (a: Auth) => a.perms.has('faculty.manage');

// ---------- lab orders inside a faculty: what a head or supervisor may list, and no status change before the supervisor's approval
{ const r = RESOURCES['lab-orders'], scope = r.scope, before = r.check;
  // fac_role is 'all' outside a faculty, so clinics are not touched. Inside a faculty: the dean and the administrator see every order; a head or a
  // supervisor sees the orders of the cases they may see; nobody else sees any.
  r.scope = (a, p) => { const base = scope?.(a, p) ?? ''; p.push(a.userId, canManage(a)); const u = `$${p.length - 1}::uuid`, m = `$${p.length}::boolean`;
    return `${base} and (fac_role(${u}, x.org_id, ${m}) = 'all' or (fac_role(${u}, x.org_id, ${m}) = 'staff' and x.fac_case_id is not null and exists (select 1 from fac_cases fc join fac_requirements fr on fr.id = fc.requirement_id where fc.id = x.fac_case_id and fac_sees(${u}, x.org_id, ${m}, fc.student_id, fr.department))))`; };
  r.check = async (q, a, b, old) => {
    if (old?.fac_approval && old.fac_approval !== 'approved' && b.status && !['draft', 'canceled'].includes(b.status)) throw new BadRequestException('A student\'s lab order waits for the supervisor\'s approval before it can go to the lab');
    for (const k of ['fac_case_id', 'fac_requested_by', 'fac_approval', 'fac_approved_by', 'fac_approved_at', 'fac_return_note']) delete b[k];   // set only by the faculty's own steps below
    await before?.(q, a, b, old);
  };
  Object.assign(r.spec.columns, { fac_case_id: 'x.fac_case_id', fac_approval: 'x.fac_approval', fac_return_note: 'x.fac_return_note' });
}

async function myStudent(q: Q, a: Auth) {
  const [s] = await q('select id, name from fac_students where user_id = $1 and deleted_at is null', [a.userId]);
  if (!s) throw new ForbiddenException('This login is not tied to a student');
  return s as { id: string; name: string };
}
const REQ_SQL = `select o.id, o.number, o.item, o.teeth, o.shade, o.due_on, o.note, o.status, o.hub_stage, o.hub_case_number, o.cost, o.lab_product, o.fac_case_id, o.fac_approval, o.fac_approved_at, o.fac_return_note, o.created_at,
    l.name as lab, l.name_ar as lab_ar, (l.hub_org_id is not null) as lab_linked, ru.name as asked_by, au.name as approved_by, st.name as student, st.name_ar as student_ar, st.grp, r.title as requirement, r.department,
    case when c.status in ('assigned','in_progress') then pe.full_name end as patient, p.file_no
  from lab_orders o join fac_cases c on c.id = o.fac_case_id join fac_students st on st.id = c.student_id join fac_requirements r on r.id = c.requirement_id
    left join associates l on l.id = o.lab_id left join users ru on ru.id = o.fac_requested_by left join users au on au.id = o.fac_approved_by
    left join patients p on p.id = o.patient_id left join persons pe on pe.id = p.person_id
  where o.deleted_at is null and o.fac_case_id is not null`;

/** What a student needs to ask for a lab order: their open cases (with the patient) and the labs the faculty works with, with this faculty's prices. */
export async function labRequestOptions(q: Q, a: Auth) {
  const me = await myStudent(q, a);
  const cases = await q(`select c.id, r.title as requirement, r.department, pe.full_name as patient, p.file_no from fac_cases c join fac_requirements r on r.id = c.requirement_id
      join patients p on p.id = c.patient_id join persons pe on pe.id = p.person_id where c.student_id = $1 and c.deleted_at is null and c.status in ('assigned','in_progress') order by c.created_at desc`, [me.id]);
  const labs = await q(`select id, name, name_ar, (hub_org_id is not null) as linked from associates where kind = 'lab' and deleted_at is null order by (hub_org_id is null), name`);
  return { cases, labs, prices: await clinicPriceLists(q, { orgId: a.orgId, userId: a.userId }) };
}
/** A student asks for a lab order for a patient of one of their own open cases. It is saved as a draft that waits for the supervisor. */
export async function createLabRequest(q: Q, a: Auth, b: any) {
  const me = await myStudent(q, a);
  const [c] = await q(`select c.id, c.patient_id, c.status, p.branch_id from fac_cases c join patients p on p.id = c.patient_id where c.id = $1 and c.deleted_at is null`, [b.case_id]);
  if (!c || (await q('select 1 from fac_cases where id = $1 and student_id = $2', [b.case_id, me.id])).length === 0) throw new NotFoundException();   // another student's case looks like no case
  if (!['assigned', 'in_progress'].includes(c.status)) throw new BadRequestException('This case is closed');
  const [lab] = await q(`select id from associates where id = $1 and kind = 'lab' and deleted_at is null`, [b.lab_id]); if (!lab) throw new BadRequestException('Choose the lab');
  const o: any = { lab_id: lab.id, lab_product_id: b.lab_product_id || undefined, item: String(b.item ?? '').trim().slice(0, 200) || undefined, cost: 0 };
  await fillOrderFromLabProduct(q, { orgId: a.orgId, userId: a.userId }, o);
  if (!o.item) throw new BadRequestException('Write what the lab should make, or choose it from the lab\'s price list');
  const teeth = (Array.isArray(b.teeth) ? b.teeth : String(b.teeth ?? '').split(/[\s,،]+/)).map((x: any) => Number(x)).filter((x: number) => Number.isInteger(x) && x >= 11 && x <= 85);
  await q('select pg_advisory_xact_lock(hashtext($1))', [`lab_orders:${a.orgId}`]);
  const [row] = await q(`insert into lab_orders(org_id, branch_id, number, patient_id, lab_id, item, teeth, shade, status, due_on, note, cost, lab_product_id, lab_product, fac_case_id, fac_requested_by, fac_approval, created_by)
      values ($1, $2, (select coalesce(max(number), 0) + 1 from lab_orders), $3, $4, $5, $6, $7, 'draft', $8, $9, $10, $11, $12, $13, $14, 'waiting', $14) returning id, number`,
    [a.orgId, c.branch_id, c.patient_id, lab.id, o.item, teeth, b.shade ? String(b.shade).slice(0, 20) : null, /^\d{4}-\d{2}-\d{2}$/.test(b.due_on ?? '') ? b.due_on : null, b.note ? String(b.note).slice(0, 1000) : null, Number(o.cost) || 0, o.lab_product_id ?? null, o.lab_product ?? null, c.id, a.userId]);
  await audit(q, a, 'create', 'lab_order', row.id, `lab order ${row.number} asked by the student ${me.name}, waiting for the supervisor`);
  return row;
}
/** The lab orders of the faculty's cases that this user may see: a student their own, a head or supervisor their department's, the dean all. */
export async function labRequests(q: Q, a: Auth, only?: string) {
  const role = await facRole(q, a), params: any[] = [];
  let where = '';
  if (role === 'student') { const me = await myStudent(q, a); params.push(me.id); where = ` and c.student_id = $${params.length}`; }
  else if (role === 'staff') { params.push(a.userId, canManage(a)); where = ` and fac_sees($1, o.org_id, $2, c.student_id, r.department)`; }
  else if (role !== 'all') throw new ForbiddenException('Lab orders of the cases are for students, supervisors and the dean');
  if (only === 'waiting') where += ` and o.fac_approval = 'waiting'`;
  return q(`${REQ_SQL}${where} order by (o.fac_approval = 'waiting') desc, o.created_at desc limit 200`, params);
}
async function requestForStaff(q: Q, a: Auth, id: string) {
  if (!a.isDoctor) throw new ForbiddenException('Only a supervisor who is a dentist can approve a student\'s lab order');
  const role = await facRole(q, a); if (role !== 'staff' && role !== 'all') throw new ForbiddenException('Only a supervisor, a department head or the dean approves a student\'s lab order');
  const [o] = await q(`select o.id, o.number, o.fac_approval, o.status, o.lab_id, fac_sees($2, o.org_id, $3, c.student_id, r.department) as ok
    from lab_orders o join fac_cases c on c.id = o.fac_case_id join fac_requirements r on r.id = c.requirement_id where o.id = $1 and o.deleted_at is null for update of o`, [id, a.userId, canManage(a)]);
  if (!o || !o.ok) throw new NotFoundException();   // an order of another department looks the same as no order
  if (o.fac_approval !== 'waiting') throw new BadRequestException('This lab order is not waiting for approval');
  return o;
}
/** The supervisor approves: the order goes to the linked lab at once. A lab not linked on the hub keeps the approved order for the faculty to send by hand. */
export async function approveLabRequest(q: Q, a: Auth, id: string) {
  const o = await requestForStaff(q, a, id);
  await q(`update lab_orders set fac_approval = 'approved', fac_approved_by = $2, fac_approved_at = now(), fac_return_note = null, updated_at = now() where id = $1`, [id, a.userId]);
  await audit(q, a, 'update', 'lab_order', id, `lab order ${o.number} approved by the supervisor`);
  const [lab] = await q('select hub_org_id from associates where id = $1', [o.lab_id]);
  if (lab?.hub_org_id) { const c = await sendOrderToHub(q, { orgId: a.orgId, userId: a.userId, name: a.name }, id); return { approved: true, sent: true, lab_case: c.number }; }
  return { approved: true, sent: false };
}
/** The supervisor sends the order back with a note; the student can change it and ask again. */
export async function returnLabRequest(q: Q, a: Auth, id: string, b: any) {
  const note = String(b?.note ?? '').trim(); if (!note) throw new BadRequestException('Write what the student must put right');
  const o = await requestForStaff(q, a, id);
  await q(`update lab_orders set fac_approval = 'returned', fac_return_note = $2, updated_at = now() where id = $1`, [id, note.slice(0, 500)]);
  await audit(q, a, 'update', 'lab_order', id, `lab order ${o.number} sent back to the student`);
  return { returned: true };
}
/** The student puts a returned order right and asks again. */
export async function resubmitLabRequest(q: Q, a: Auth, id: string, b: any) {
  const me = await myStudent(q, a);
  const [o] = await q(`select o.id, o.number, o.fac_approval, o.lab_id from lab_orders o join fac_cases c on c.id = o.fac_case_id where o.id = $1 and c.student_id = $2 and o.deleted_at is null for update of o`, [id, me.id]);
  if (!o) throw new NotFoundException(); if (o.fac_approval !== 'returned') throw new BadRequestException('Only an order sent back by the supervisor can be asked again');
  const set: any = {}; if (b.item) set.item = String(b.item).slice(0, 200); if (b.shade !== undefined) set.shade = b.shade ? String(b.shade).slice(0, 20) : null; if (b.note !== undefined) set.note = b.note ? String(b.note).slice(0, 1000) : null;
  if (b.teeth !== undefined) set.teeth = (Array.isArray(b.teeth) ? b.teeth : String(b.teeth).split(/[\s,،]+/)).map(Number).filter((x: number) => Number.isInteger(x) && x >= 11 && x <= 85);
  const keys = Object.keys(set);
  await q(`update lab_orders set ${[...keys.map((k, i) => `${k} = $${i + 2}`), `fac_approval = 'waiting'`, 'updated_at = now()'].join(', ')} where id = $1`, [id, ...keys.map((k) => set[k])]);
  await audit(q, a, 'update', 'lab_order', id, `lab order ${o.number} asked again by the student`);
  return { waiting: true };
}
