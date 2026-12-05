import { BadRequestException } from '@nestjs/common';
import { Field, Resource } from '../core/resource';
import { requireOpenVisit } from './clinical.controller';
import { labCaseStageChanged, labOrderStatusChanged, remakeOnHub } from './lablink';
import { cancelOnHub, fillOrderFromLabProduct } from './labbilling';
import { checkHubReferral, radReferralChanged } from './radlink';
import { labPhotosRequired, shipGuard } from './labcancel';

const PAT = 'join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id', DOC = 'left join users d on d.id = x.doctor_id', BR = 'left join branches b on b.id = x.branch_id', CU = 'left join users cu on cu.id = x.created_by';
const patCols = { patient_id: 'p.id', patient: 'pe.full_name', file_no: 'p.file_no', phone: 'pe.phone' }, docCols = { doctor_id: 'x.doctor_id', doctor: 'd.name', doctor_ar: 'd.name_ar' }, brCols = { branch_id: 'x.branch_id', branch: 'b.name', branch_ar: 'b.name_ar' };
const base = { id: 'x.id', created_at: 'x.created_at', created_by: 'cu.name' };
const EXP_LEFT = '(x.amount - x.paid)', EXP_STATUS = `case when x.paid >= x.amount then 'paid' when x.paid > 0 then 'part_paid' else 'unpaid' end`;
export const STUDY_KINDS = ['periapical', 'bitewing', 'panoramic', 'cephalometric', 'cbct', 'photo', 'scan', 'document'];
export const LAB_STATUSES = ['draft', 'sent', 'in_lab', 'received', 'try_in', 'delivered', 'remake', 'canceled'];
export const LEAD_STAGES = ['new', 'contacted', 'interested', 'booked', 'won', 'lost'];
export const APPROVAL_STATUSES = ['draft', 'submitted', 'approved', 'partly_approved', 'rejected', 'expired', 'used'];
const LATE = `(x.due_on < current_date and x.status in ('sent','in_lab'))`;
const LEAD_DUE = `(x.next_follow_up <= current_date and x.stage not in ('won','lost'))`;
const QTY = '(coalesce((select sum(m.qty) from stock_moves m where m.item_id = x.id), 0))';

export const RESOURCES: Record<string, Resource> = {
  studies: {
    table: 'studies', entity: 'study', view: ['imaging.view'], manage: ['imaging.upload'], del: ['imaging.delete'], branch: true, label: `x.kind || ' ' || x.taken_on`,
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'kind', req: true, in: STUDY_KINDS }, { n: 'title' }, { n: 'taken_on', t: 'date' }, { n: 'teeth', t: 'ints' }, { n: 'note' }, { n: 'doctor_id', t: 'uuid' }],
    spec: { from: `studies x ${PAT} ${DOC} ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'taken_on', defaultDir: 'desc', dateColumn: 'x.taken_on', search: ['pe.full_name', 'x.title'], searchExact: ['p.file_no::text'],
      columns: { ...base, taken_on: 'x.taken_on', kind: 'x.kind', title: 'x.title', teeth: 'x.teeth', note: 'x.note', ...patCols, ...docCols, ...brCols,
        files: '(select count(*)::int from study_files f where f.study_id = x.id and f.deleted_at is null)', cover: `(select f.id from study_files f where f.study_id = x.id and f.deleted_at is null order by f.created_at limit 1)`, cover_mime: `(select f.mime from study_files f where f.study_id = x.id and f.deleted_at is null order by f.created_at limit 1)` },
      filters: { kind: 'x.kind = $v', patient: 'x.patient_id = $v', doctor: 'x.doctor_id = $v', group: `(case when x.kind in ('photo','scan','document') then 'gallery' else 'xray' end) = $v` } },
    csv: ['taken_on', 'kind', 'title', 'patient', 'file_no', 'doctor', 'branch', 'files'],
  },
  cases: {
    table: 'cases', entity: 'case', view: ['cases.view'], manage: ['cases.manage'], branch: true, label: 'x.title',
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'title', req: true }, { n: 'kind', in: ['implant', 'orthodontic', 'prosthetic', 'surgical', 'endodontic', 'other'] }, { n: 'status', in: ['open', 'planning', 'in_treatment', 'done'] }, { n: 'summary' }, { n: 'doctor_id', t: 'uuid' }],
    spec: { from: `cases x ${PAT} ${DOC} ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'created_at', defaultDir: 'desc', dateColumn: 'x.created_at', search: ['pe.full_name', 'x.title'], searchExact: ['p.file_no::text'],
      columns: { ...base, title: 'x.title', kind: 'x.kind', status: 'x.status', summary: 'x.summary', ...patCols, ...docCols, ...brCols, studies: `(select count(*)::int from studies s where s.patient_id = x.patient_id and s.deleted_at is null)` },
      filters: { kind: 'x.kind = $v', status: 'x.status = $v', patient: 'x.patient_id = $v', doctor: 'x.doctor_id = $v' } },
    csv: ['title', 'kind', 'status', 'patient', 'file_no', 'doctor', 'branch', 'created_at'],
  },
  encounters: {
    table: 'encounters', entity: 'encounter', view: ['encounters.view'], manage: ['encounters.edit'], branch: true, label: `'visit note ' || x.visit_on`,
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'appointment_id', t: 'uuid' }, { n: 'doctor_id', t: 'uuid' }, { n: 'visit_on', t: 'date' }, { n: 'complaint' }, { n: 'findings' }, { n: 'diagnosis' }, { n: 'treatment' }, { n: 'next_plan' }, { n: 'symptoms' }, { n: 'tests_ordered' }, { n: 'test_results' }, { n: 'measurements' }, { n: 'dictation_original' }, { n: 'dictation_meta', t: 'json' }],
    check: async (q, a, b, old) => {
      // what the speech model wrote is kept as it was written: set once with the new note, never changed afterwards
      if (old) { delete b.dictation_original; delete b.dictation_meta; } else if (b.dictation_original != null) b.dictation_original = String(b.dictation_original).slice(0, 12000);
      const v = await requireOpenVisit(q, a, old?.patient_id ?? b.patient_id); if (!old) { b.appointment_id = v.appointmentId; b.branch_id = v.branchId; b.doctor_id = b.doctor_id || (a.isDoctor ? a.userId : null); } },
    spec: { from: `encounters x ${PAT} ${DOC} ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'visit_on', defaultDir: 'desc', dateColumn: 'x.visit_on', search: ['pe.full_name', 'x.complaint', 'x.diagnosis'],
      columns: { ...base, visit_on: 'x.visit_on', complaint: 'x.complaint', findings: 'x.findings', diagnosis: 'x.diagnosis', treatment: 'x.treatment', next_plan: 'x.next_plan', symptoms: 'x.symptoms', tests_ordered: 'x.tests_ordered', test_results: 'x.test_results', measurements: 'x.measurements', dictation_original: 'x.dictation_original', dictation_meta: 'x.dictation_meta', ...patCols, ...docCols, ...brCols }, filters: { patient: 'x.patient_id = $v', doctor: 'x.doctor_id = $v' } },
    csv: ['visit_on', 'patient', 'file_no', 'doctor', 'complaint', 'diagnosis', 'treatment'],
  },
  prescriptions: {
    table: 'prescriptions', entity: 'prescription', view: ['prescriptions.view'], manage: ['prescriptions.create'], number: true, label: `'prescription ' || x.number`,
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'doctor_id', t: 'uuid' }, { n: 'issued_on', t: 'date' }, { n: 'lines', t: 'json', req: true }, { n: 'note' }],
    check: async (q, a, b, old) => { await requireOpenVisit(q, a, old?.patient_id ?? b.patient_id); if (!old) b.doctor_id = b.doctor_id || (a.isDoctor ? a.userId : null); if (b.lines !== undefined && (!Array.isArray(b.lines) || !b.lines.length || b.lines.some((l: any) => !l.drug))) throw new BadRequestException('Add at least one medicine'); },
    spec: { from: `prescriptions x ${PAT} ${DOC} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'issued_on', defaultDir: 'desc', dateColumn: 'x.issued_on', search: ['pe.full_name'],
      columns: { ...base, number: 'x.number', issued_on: 'x.issued_on', lines: 'x.lines', note: 'x.note', ...patCols, ...docCols }, filters: { patient: 'x.patient_id = $v', doctor: 'x.doctor_id = $v' } },
    csv: ['number', 'issued_on', 'patient', 'file_no', 'doctor'],
  },
  associates: {
    table: 'associates', entity: 'associate', view: ['associates.view', 'lab.view', 'expenses.view', 'insurance.view'], manage: ['associates.manage'], label: `x.kind || ' ' || x.name`,
    fields: [{ n: 'kind', req: true, in: ['lab', 'supplier', 'insurance', 'doctor', 'radiology', 'other'] }, { n: 'name', req: true }, { n: 'name_ar' }, { n: 'phone' }, { n: 'contact' }, { n: 'address' }, { n: 'note' }],
    spec: { from: `associates x ${CU}`, where: 'x.deleted_at is null', defaultSort: 'name', search: ['x.name', 'x.name_ar', 'x.phone', 'x.contact'],
      columns: { ...base, kind: 'x.kind', name: 'x.name', name_ar: 'x.name_ar', phone: 'x.phone', contact: 'x.contact', address: 'x.address', note: 'x.note', hub_linked: '(x.hub_org_id is not null)', hub_lab: '(select o.name from organisations o where o.id = x.hub_org_id)',
        owed: `(select coalesce(sum(e.amount - e.paid), 0) from expenses e where e.associate_id = x.id and e.deleted_at is null)`, spent: `(select coalesce(sum(e.amount), 0) from expenses e where e.associate_id = x.id and e.deleted_at is null)`,
        open_orders: `(select count(*)::int from lab_orders l where l.lab_id = x.id and l.deleted_at is null and l.status in ('sent','in_lab','remake'))`, approvals: `(select count(*)::int from insurance_approvals ia where ia.company_id = x.id and ia.deleted_at is null)` },
      filters: { kind: 'x.kind = $v' }, totals: { owed: `coalesce(sum((select coalesce(sum(e.amount - e.paid), 0) from expenses e where e.associate_id = x.id and e.deleted_at is null)), 0)` } },
    csv: ['kind', 'name', 'phone', 'contact', 'address', 'spent', 'owed'],
  },
  'expense-categories': {
    table: 'expense_categories', entity: 'expense_category', view: ['expenses.view', 'settings.lists.manage'], manage: ['settings.lists.manage'], label: 'x.name', fields: [{ n: 'name', req: true }, { n: 'name_ar' }],
    spec: { from: `expense_categories x ${CU}`, where: 'x.deleted_at is null', defaultSort: 'name', search: ['x.name', 'x.name_ar'], columns: { ...base, name: 'x.name', name_ar: 'x.name_ar', used: '(select count(*)::int from expenses e where e.category_id = x.id and e.deleted_at is null)' } }, csv: ['name', 'name_ar', 'used'],
  },
  expenses: {
    table: 'expenses', entity: 'expense', view: ['expenses.view'], manage: ['expenses.manage'], del: ['expenses.delete'], exp: ['expenses.export'], branch: true, number: true, label: `'expense ' || x.number || ' ' || x.title`,
    fields: [{ n: 'category_id', t: 'uuid' }, { n: 'associate_id', t: 'uuid' }, { n: 'title', req: true }, { n: 'amount', t: 'num', req: true }, { n: 'spent_on', t: 'date' }, { n: 'due_on', t: 'date' }, { n: 'note' }],
    check: (_q, _a, b, old) => { if (b.amount !== undefined && !(Number(b.amount) >= 0)) throw new BadRequestException('Amount must be zero or more'); if (old && b.amount !== undefined && Number(b.amount) < Number(old.paid)) throw new BadRequestException('Amount cannot go below what was already paid');
      // a bill that came from a lab invoice is the lab's document: only the lab changes its amount, with a credit note
      if (old?.lab_invoice_id && ((b.amount !== undefined && Number(b.amount) !== Number(old.amount)) || (b.associate_id !== undefined && b.associate_id !== old.associate_id))) throw new BadRequestException('This bill came from a lab invoice. Its amount is changed only by a credit note from the lab.');
      if (old?.rad_statement_id && ((b.amount !== undefined && Number(b.amount) !== Number(old.amount)) || (b.associate_id !== undefined && b.associate_id !== old.associate_id))) throw new BadRequestException('This bill came from a statement of a radiology centre. Its amount cannot be changed here.'); },
    guard: async (q, _a, id, restore) => { const [e] = await q('select lab_invoice_id, merged_into, rad_statement_id from expenses where id = $1', [id]);
      if (!restore && e?.rad_statement_id) throw new BadRequestException('This bill came from a statement of a radiology centre and cannot be deleted.');
      if (!restore && e?.lab_invoice_id) throw new BadRequestException('This bill came from a lab invoice and cannot be deleted. Ask the lab for a credit note.');
      if (restore && e?.merged_into) throw new BadRequestException('This bill was replaced by a lab invoice and cannot be restored: the order would be billed twice.'); },
    spec: { from: `expenses x left join expense_categories c on c.id = x.category_id left join associates s on s.id = x.associate_id ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'spent_on', defaultDir: 'desc', dateColumn: 'x.spent_on', search: ['x.title', 's.name', 'x.note'], searchExact: ['x.number::text'],
      columns: { ...base, number: 'x.number', spent_on: 'x.spent_on', due_on: 'x.due_on', title: 'x.title', category_id: 'x.category_id', category: 'c.name', category_ar: 'c.name_ar', associate_id: 'x.associate_id', associate: 's.name', associate_ar: 's.name_ar',
        amount: 'x.amount', paid: 'x.paid', remaining: EXP_LEFT, status: EXP_STATUS, note: 'x.note', source: 'x.source', lab_invoice_id: 'x.lab_invoice_id', lab_invoice_number: 'x.lab_invoice_number', rad_statement_number: 'x.rad_statement_number', ...brCols },
      filters: { status: `${EXP_STATUS} = $v`, category: 'x.category_id = $v', associate: 'x.associate_id = $v' }, totals: { amount: 'coalesce(sum(x.amount), 0)', paid: 'coalesce(sum(x.paid), 0)', remaining: `coalesce(sum(${EXP_LEFT}), 0)` } },
    csv: ['number', 'spent_on', 'title', 'category', 'associate', 'amount', 'paid', 'remaining', 'status', 'branch', 'note'],
  },
  'lab-orders': {
    table: 'lab_orders', entity: 'lab_order', view: ['lab.view'], manage: ['lab.manage'], del: ['lab.delete'], exp: ['lab.export'], branch: true, number: true, label: `'lab order ' || x.number || ' ' || x.item`,
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'lab_id', t: 'uuid' }, { n: 'doctor_id', t: 'uuid' }, { n: 'item', req: true }, { n: 'teeth', t: 'ints' }, { n: 'shade' }, { n: 'status', in: LAB_STATUSES }, { n: 'sent_on', t: 'date' }, { n: 'due_on', t: 'date' }, { n: 'received_on', t: 'date' }, { n: 'cost', t: 'num' }, { n: 'note' }, { n: 'lab_product_id', t: 'uuid' }, { n: 'lab_product' }],
    check: async (q, a, b, old) => { await fillOrderFromLabProduct(q, a, b, old); if (!old) { b.status = b.status || 'draft'; b.cost = b.cost ?? 0; b.teeth = b.teeth ?? []; } if (b.status && b.status !== 'draft' && !(b.lab_id ?? old?.lab_id)) throw new BadRequestException('Choose the lab before sending the order'); },
    after: async (q, a, id, b, old) => {
      if (!b.status || b.status === old?.status) return;
      // an order that is at a lab on the hub is cancelled there first; from milling on the lab refuses and the whole change is undone
      if (b.status === 'canceled' && old?.hub_case_id) await cancelOnHub(q, a, id, b.cancel_reason);
      await labOrderStatusChanged(q, a, id, b.status);
      // an order that went to a lab on the hub: asking for a remake opens a linked remake case there
      if (b.status === 'remake' && old) await remakeOnHub(q, a, id, b.note ?? old.note);
    },
    spec: { from: `lab_orders x ${PAT} left join associates l on l.id = x.lab_id ${DOC} ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'number', defaultDir: 'desc', dateColumn: 'x.created_at', search: ['pe.full_name', 'x.item', 'l.name'], searchExact: ['x.number::text', 'p.file_no::text'],
      columns: { ...base, number: 'x.number', item: 'x.item', teeth: 'x.teeth', shade: 'x.shade', status: 'x.status', sent_on: 'x.sent_on', due_on: 'x.due_on', received_on: 'x.received_on', cost: 'x.cost', note: 'x.note', lab_id: 'x.lab_id', lab: 'l.name', lab_ar: 'l.name_ar', late: LATE, expense_id: 'x.expense_id', lab_on_hub: '(l.hub_org_id is not null)', hub_case_id: 'x.hub_case_id', hub_case_number: 'x.hub_case_number', hub_stage: 'x.hub_stage', hub_stage_at: 'x.hub_stage_at', hub_cancel_state: 'x.hub_cancel_state', hub_cancel_reason: 'x.hub_cancel_reason', hub_cancel_answer: 'x.hub_cancel_answer', hub_cancel_charge: 'x.hub_cancel_charge', hub_cancel_at: 'x.hub_cancel_at', hub_photos: 'x.hub_photos', ship_state: 'x.ship_state', ship_dispute: 'x.ship_dispute', ship_clinic_at: 'x.ship_clinic_at', pickup_state: 'x.pickup_state', lab_case_id: 'x.lab_case_id', lab_product_id: 'x.lab_product_id', lab_product: 'x.lab_product', ...patCols, ...docCols, ...brCols },
      filters: { status: 'x.status = $v', lab: 'x.lab_id = $v', doctor: 'x.doctor_id = $v', patient: 'x.patient_id = $v', late: `${LATE}::text = $v` },
      totals: { cost: 'coalesce(sum(x.cost), 0)', late: `count(*) filter (where ${LATE})`, at_lab: `count(*) filter (where x.status in ('sent','in_lab','remake'))` } },
    csv: ['number', 'patient', 'file_no', 'lab', 'item', 'teeth', 'shade', 'status', 'sent_on', 'due_on', 'received_on', 'cost', 'doctor', 'branch'],
  },
  treasuries: {
    table: 'treasuries', entity: 'treasury', view: ['treasury.view', 'expenses.pay'], manage: ['settings.lists.manage'], branch: true, label: 'x.name',
    fields: [{ n: 'name', req: true }, { n: 'name_ar' }, { n: 'kind', in: ['cash', 'bank', 'wallet'] }, { n: 'opening', t: 'num' }],
    check: (_q, _a, b, old) => { if (!old) { b.kind = b.kind || 'cash'; b.opening = b.opening ?? 0; } },
    spec: { from: `treasuries x ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'name', search: ['x.name'],
      columns: { ...base, name: 'x.name', name_ar: 'x.name_ar', kind: 'x.kind', opening: 'x.opening', balance: '(x.opening + coalesce((select sum(m.amount) from treasury_moves m where m.treasury_id = x.id), 0))', ...brCols }, filters: { kind: 'x.kind = $v' } },
    csv: ['name', 'kind', 'branch', 'opening', 'balance'],
  },
  items: {
    table: 'items', entity: 'item', view: ['inventory.view'], manage: ['inventory.manage'], exp: ['inventory.export'], label: 'x.name',
    fields: [{ n: 'sku' }, { n: 'name', req: true }, { n: 'name_ar' }, { n: 'category' }, { n: 'unit' }, { n: 'min_qty', t: 'num' }, { n: 'cost', t: 'num' }],
    check: (_q, _a, b, old) => { if (!old) { b.unit = b.unit || 'piece'; b.min_qty = b.min_qty ?? 0; b.cost = b.cost ?? 0; } },
    spec: { from: `items x ${CU}`, where: 'x.deleted_at is null', defaultSort: 'name', search: ['x.name', 'x.name_ar', 'x.sku'],
      columns: { ...base, sku: 'x.sku', name: 'x.name', name_ar: 'x.name_ar', category: 'x.category', unit: 'x.unit', min_qty: 'x.min_qty', cost: 'x.cost', qty: QTY, value: `(${QTY} * x.cost)`, low: `(${QTY} <= x.min_qty)` },
      filters: { category: 'x.category = $v', low: `(${QTY} <= x.min_qty)::text = $v` }, totals: { value: `coalesce(sum(${QTY} * x.cost), 0)`, low: `count(*) filter (where ${QTY} <= x.min_qty)` } },
    csv: ['sku', 'name', 'category', 'unit', 'qty', 'min_qty', 'cost', 'value'],
  },
  leads: {
    table: 'leads', entity: 'lead', view: ['crm.view'], manage: ['crm.manage'], del: ['crm.delete'], exp: ['crm.export'], branch: true, number: true, label: `'lead ' || x.name`,
    fields: [{ n: 'name', req: true }, { n: 'phone' }, { n: 'source' }, { n: 'interest' }, { n: 'stage', in: LEAD_STAGES }, { n: 'owner_id', t: 'uuid' }, { n: 'next_follow_up', t: 'date' }, { n: 'note' }, { n: 'lost_reason' }, { n: 'patient_id', t: 'uuid' }, { n: 'deal_size', t: 'num' }, { n: 'score', t: 'int' }, { n: 'tags', t: 'texts' }],
    scope: (a, params) => { if (a.perms.has('crm.view_all')) return ''; params.push(a.userId); return ` and x.owner_id = $${params.length}`; },
    check: (_q, a, b, old) => { if (!old) { b.stage = b.stage || 'new'; b.owner_id = b.owner_id || a.userId; } if (b.stage === 'lost' && !(b.lost_reason ?? old?.lost_reason)) throw new BadRequestException('Write why the lead was lost'); if (b.score != null && b.score !== '' && !(Number(b.score) >= 1 && Number(b.score) <= 5)) throw new BadRequestException('Score is from 1 to 5 stars'); if (b.phone && !/^\+\d{8,15}$/.test(b.phone)) throw new BadRequestException('Phone needs the country code, for example +201001234567'); },
    // every stage change is written into the lead's history
    after: async (q, a, id, b, old) => { if (old && b.stage && b.stage !== old.stage) await q(`insert into lead_activities(org_id, lead_id, kind, outcome, created_by) values ($1,$2,'note',$3,$4)`, [a.orgId, id, `Stage: ${old.stage} to ${b.stage}`, a.userId]); },
    spec: { from: `leads x left join users o on o.id = x.owner_id ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'created_at', defaultDir: 'desc', dateColumn: 'x.created_at', search: ['x.name', 'x.phone', 'x.interest', 'x.note'], searchExact: ['x.number::text'],
      columns: { ...base, number: 'x.number', name: 'x.name', phone: 'x.phone', source: 'x.source', interest: 'x.interest', stage: 'x.stage', owner_id: 'x.owner_id', owner: 'o.name', next_follow_up: 'x.next_follow_up', last_contact_at: 'x.last_contact_at', note: 'x.note', lost_reason: 'x.lost_reason', patient_id: 'x.patient_id', deal_size: 'x.deal_size', score: 'x.score', tags: 'x.tags', due: LEAD_DUE, ...brCols },
      filters: { stage: 'x.stage = $v', source: 'x.source = $v', owner: 'x.owner_id = $v', due: `${LEAD_DUE}::text = $v` },
      totals: Object.fromEntries([...LEAD_STAGES.map((s) => [s, `count(*) filter (where x.stage = '${s}')`]), ['due', `count(*) filter (where ${LEAD_DUE})`]]) },
    csv: ['number', 'name', 'phone', 'source', 'interest', 'stage', 'owner', 'next_follow_up', 'last_contact_at', 'branch', 'created_at', 'note'],
  },
  'message-templates': {
    table: 'message_templates', entity: 'message_template', view: ['messages.send', 'messages.templates.manage'], manage: ['messages.templates.manage'], label: 'x.name',
    fields: [{ n: 'name', req: true }, { n: 'kind', req: true, in: ['appointment_reminder', 'appointment_confirmation', 'birthday', 'recall', 'balance', 'lead_follow_up', 'custom', 'after_visit'] }, { n: 'channel', in: ['whatsapp', 'sms'] }, { n: 'lang', in: ['ar', 'en'] }, { n: 'body', req: true }],
    check: (_q, _a, b, old) => { if (!old) { b.channel = b.channel || 'whatsapp'; b.lang = b.lang || 'ar'; } },
    spec: { from: `message_templates x ${CU}`, where: 'x.deleted_at is null', defaultSort: 'kind', search: ['x.name', 'x.body'], columns: { ...base, name: 'x.name', kind: 'x.kind', channel: 'x.channel', lang: 'x.lang', body: 'x.body' }, filters: { kind: 'x.kind = $v', lang: 'x.lang = $v' } },
    csv: ['name', 'kind', 'channel', 'lang', 'body'],
  },
  'insurance-approvals': {
    table: 'insurance_approvals', entity: 'insurance_approval', view: ['insurance.view'], manage: ['insurance.manage'], branch: true, number: true, label: `'approval ' || x.number`,
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'company_id', t: 'uuid' }, { n: 'policy_no' }, { n: 'doctor_id', t: 'uuid' }, { n: 'items', t: 'json' }, { n: 'requested', t: 'num' }, { n: 'approved', t: 'num' }, { n: 'status', in: APPROVAL_STATUSES },
      { n: 'approval_no' }, { n: 'submitted_on', t: 'date' }, { n: 'decided_on', t: 'date' }, { n: 'valid_until', t: 'date' }, { n: 'note' }, { n: 'invoice_id', t: 'uuid' }],
    check: (_q, _a, b, old) => {
      if (!old) { b.status = b.status || 'draft'; b.items = b.items ?? []; b.requested = b.requested ?? (b.items as any[]).reduce((s, i) => s + Number(i.price || 0), 0); b.approved = b.approved ?? 0; }
      const st = b.status ?? old?.status, req = Number(b.requested ?? old?.requested ?? 0), app = Number(b.approved ?? old?.approved ?? 0);
      if (old && ['used'].includes(old.status) && b.status && b.status !== 'used') throw new BadRequestException('This approval was already used on an invoice');
      if (st !== 'draft' && !(b.company_id ?? old?.company_id)) throw new BadRequestException('Choose the insurance company');
      if (['approved', 'partly_approved', 'used'].includes(st)) { if (!(app > 0) || app > req) throw new BadRequestException('Approved amount must be above zero and not above the requested amount'); if (!(b.approval_no ?? old?.approval_no)) throw new BadRequestException('Write the approval number from the insurance company'); }
      if (st === 'approved' && app < req) b.status = 'partly_approved';
      if (st === 'rejected') b.approved = 0;
      if (st === 'submitted' && !old?.submitted_on && !b.submitted_on) b.submitted_on = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
      if (['approved', 'partly_approved', 'rejected'].includes(st) && !old?.decided_on && !b.decided_on) b.decided_on = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    },
    spec: { from: `insurance_approvals x ${PAT} left join associates c on c.id = x.company_id ${DOC} ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'number', defaultDir: 'desc', dateColumn: 'x.created_at', search: ['pe.full_name', 'x.approval_no', 'c.name', 'x.policy_no'], searchExact: ['x.number::text', 'p.file_no::text'],
      columns: { ...base, number: 'x.number', status: `case when x.status in ('approved','partly_approved') and x.valid_until < current_date then 'expired' else x.status end`, company_id: 'x.company_id', company: 'c.name', company_ar: 'c.name_ar', policy_no: 'x.policy_no', items: 'x.items',
        requested: 'x.requested', approved: 'x.approved', approval_no: 'x.approval_no', submitted_on: 'x.submitted_on', decided_on: 'x.decided_on', valid_until: 'x.valid_until', note: 'x.note', invoice_id: 'x.invoice_id',
        waiting_days: `case when x.status = 'submitted' then current_date - x.submitted_on end`, ...patCols, ...docCols, ...brCols },
      filters: { status: 'x.status = $v', company: 'x.company_id = $v', patient: 'x.patient_id = $v', usable: `(x.status in ('approved','partly_approved') and (x.valid_until is null or x.valid_until >= current_date))::text = $v` },
      totals: { requested: 'coalesce(sum(x.requested), 0)', approved: `coalesce(sum(x.approved) filter (where x.status in ('approved','partly_approved','used')), 0)`, waiting: `count(*) filter (where x.status = 'submitted')` } },
    csv: ['number', 'patient', 'file_no', 'company', 'policy_no', 'status', 'requested', 'approved', 'approval_no', 'submitted_on', 'decided_on', 'valid_until'],
  },
  tasks: {
    table: 'tasks', entity: 'task', view: ['tasks.view'], manage: ['tasks.manage'], branch: true, label: 'x.title',
    fields: [{ n: 'title', req: true }, { n: 'note' }, { n: 'assignee_id', t: 'uuid' }, { n: 'due_on', t: 'date' }, { n: 'status', in: ['open', 'done'] }, { n: 'priority', in: ['low', 'normal', 'high'] }, { n: 'patient_id', t: 'uuid' }],
    check: (_q, a, b, old) => { if (!old) { b.status = b.status || 'open'; b.priority = b.priority || 'normal'; b.assignee_id = b.assignee_id || a.userId; } },
    after: async (q, _a, id, b) => { if (b.status) await q(`update tasks set done_at = case when status = 'done' then coalesce(done_at, now()) end where id = $1`, [id]); },
    spec: { from: `tasks x left join users u on u.id = x.assignee_id left join patients p on p.id = x.patient_id left join persons pe on pe.id = p.person_id ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'due_on', dateColumn: 'x.due_on', search: ['x.title', 'x.note', 'pe.full_name'],
      columns: { ...base, title: 'x.title', note: 'x.note', assignee_id: 'x.assignee_id', assignee: 'u.name', due_on: 'x.due_on', status: 'x.status', priority: 'x.priority', patient_id: 'x.patient_id', patient: 'pe.full_name', done_at: 'x.done_at', overdue: `(x.status = 'open' and x.due_on < current_date)`, ...brCols },
      filters: { status: 'x.status = $v', assignee: 'x.assignee_id = $v', priority: 'x.priority = $v' }, totals: { open: `count(*) filter (where x.status = 'open')`, overdue: `count(*) filter (where x.status = 'open' and x.due_on < current_date)` } },
    csv: ['title', 'assignee', 'due_on', 'status', 'priority', 'patient', 'note'],
  },
  rooms: {
    table: 'rooms', entity: 'room', view: ['calendar.view'], manage: ['settings.rooms.manage', 'settings.branches.manage'], label: 'x.name',
    fields: [{ n: 'branch_id', t: 'uuid', req: true }, { n: 'name', req: true }, { n: 'name_ar' }, { n: 'specialty' }, { n: 'sort', t: 'int' }],
    check: (_q, _a, b, old) => { if (!old) b.sort = b.sort ?? 0; },
    spec: { from: `rooms x ${BR}`, where: 'x.deleted_at is null', defaultSort: 'branch', search: ['x.name', 'x.name_ar'], columns: { id: 'x.id', name: 'x.name', name_ar: 'x.name_ar', specialty: 'x.specialty', sort: 'x.sort', ...brCols }, filters: { branch: 'x.branch_id = $v' } }, csv: ['name', 'branch', 'specialty'],
  },
  'visit-types': {
    table: 'visit_types', entity: 'visit_type', view: ['calendar.view'], manage: ['settings.rooms.manage'], label: 'x.name',
    fields: [{ n: 'name', req: true }, { n: 'name_ar' }, { n: 'color', in: ['grey', 'teal', 'blue', 'green', 'amber', 'red', 'purple'] }, { n: 'minutes', t: 'int' }],
    check: (_q, _a, b, old) => { if (!old) { b.color = b.color || 'grey'; b.minutes = b.minutes ?? 30; } },
    spec: { from: 'visit_types x', where: 'x.deleted_at is null', defaultSort: 'name', search: ['x.name', 'x.name_ar'], columns: { id: 'x.id', name: 'x.name', name_ar: 'x.name_ar', color: 'x.color', minutes: 'x.minutes' } }, csv: ['name', 'color', 'minutes'],
  },
};

// ---------- Modules 14 to 27: lists built from one short description each
type Mini = { table: string; entity: string; perm: string; label?: string; branch?: boolean; patient?: boolean; number?: boolean; fields: Field[]; search?: string[]; filters?: Record<string, string>; date?: string; cols?: Record<string, string>; join?: string; check?: Resource['check']; after?: Resource['after']; guard?: Resource['guard'] };
export const mk = (m: Mini): Resource => ({
  table: m.table, entity: m.entity, view: [`${m.perm}.view`], manage: [`${m.perm}.manage`], branch: m.branch, number: m.number, label: m.label ?? `x.${m.fields[0].n}`, fields: m.fields, check: m.check, after: m.after, guard: m.guard,
  spec: { from: `${m.table} x ${m.patient ? PAT : ''} ${m.branch ? BR : ''} ${CU} ${m.join ?? ''}`, where: 'x.deleted_at is null', defaultSort: 'created_at', defaultDir: 'desc', dateColumn: m.date ?? 'x.created_at', search: [...(m.search ?? [`x.${m.fields[0].n}`]), ...(m.patient ? ['pe.full_name'] : [])],
    columns: { ...base, ...Object.fromEntries(m.fields.map((f) => [f.n, `x.${f.n}`])), ...(m.number ? { number: 'x.number' } : {}), ...(m.patient ? patCols : {}), ...(m.branch ? brCols : {}), ...(m.cols ?? {}) }, filters: { ...(m.patient ? { patient: 'x.patient_id = $v' } : {}), ...(m.filters ?? {}) } },
  csv: m.fields.filter((f) => f.t !== 'json').map((f) => f.n),
});
export const LAB_STAGES = ['received', 'design', 'design_approved', 'milling', 'sintering', 'finishing', 'quality_check', 'ready', 'shipped', 'delivered'];
const planTotals = (o: any) => { const total = (o.lines ?? []).reduce((n: number, l: any) => n + Number(l.price || 0), 0), cover = Math.round(total * Math.min(100, Math.max(0, Number(o.coverage || 0)))) / 100; return { total, insurer: cover, patient: total - cover }; };
export { planTotals };
Object.assign(RESOURCES, {
  'report-templates': mk({ table: 'report_templates', entity: 'report_template', perm: 'reports', fields: [{ n: 'name', req: true }, { n: 'lang', in: ['en', 'ar'] }, { n: 'body', req: true }] }),
  reports: mk({ table: 'reports', entity: 'report', perm: 'reports', branch: true, patient: true, label: 'x.title', search: ['x.title', 'x.impression'], filters: { status: 'x.status = $v', study: 'x.study_id = $v' },
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'title', req: true }, { n: 'study_id', t: 'uuid' }, { n: 'lang', in: ['en', 'ar'] }, { n: 'findings' }, { n: 'impression' }, { n: 'recommendations' }],
    cols: { status: 'x.status', signed_at: 'x.signed_at', signed_by: '(select name from users where id = x.signed_by)', version: 'x.version', source_name: 'x.source_name' },
    check: (_q, _a, _b, old) => { if (old?.status === 'signed') throw new BadRequestException('A signed report cannot be changed. Write a new report instead.'); } }),
  plans: mk({ table: 'treatment_plans', entity: 'treatment_plan', perm: 'plans', branch: true, patient: true, label: 'x.title', search: ['x.title'], filters: { status: 'x.status = $v', doctor: 'x.doctor_id = $v' }, join: DOC,
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'title', req: true }, { n: 'note' }, { n: 'doctor_id', t: 'uuid' }, { n: 'options', t: 'json' }],
    cols: { status: 'x.status', version: 'x.version', accepted_option: 'x.accepted_option', accepted_at: 'x.accepted_at', accepted_name: 'x.accepted_name', ...docCols, best_total: `(select max((select coalesce(sum((l->>'price')::numeric), 0) from jsonb_array_elements(o->'lines') l)) from jsonb_array_elements(x.options) o)` },
    check: (_q, a, b, old) => {
      if (old?.status === 'accepted') throw new BadRequestException('This plan was accepted by the patient and cannot be changed. Make a new plan.');
      if (b.options !== undefined) { const o = b.options; if (!Array.isArray(o) || o.length < 1 || o.length > 3) throw new BadRequestException('A plan has one to three options');
        for (const x of o) { if (!x.name || !Array.isArray(x.lines) || !x.lines.length) throw new BadRequestException('Each option needs a name and at least one procedure'); for (const l of x.lines) if (!l.name || !(Number(l.price) >= 0)) throw new BadRequestException('Each procedure needs a name and a price'); } }
      if (!old) b.doctor_id = b.doctor_id || (a.isDoctor ? a.userId : null); },
    // every change of the options is kept as a version
    after: async (q, a, id, b, old) => { if (b.options !== undefined) { if (old) await q('update treatment_plans set version = version + 1 where id = $1', [id]); await q('insert into plan_versions(org_id, plan_id, version, options, saved_by) select org_id, id, version, options, $2 from treatment_plans where id = $1', [id, a.userId]); } } }),
  designs: mk({ table: 'designs', entity: 'design', perm: 'designs', patient: true, label: 'x.title', search: ['x.title', 'x.summary'], filters: { kind: 'x.kind = $v', status: 'x.status = $v' },
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'kind', req: true, in: ['smile', 'ceph', 'implant', 'cad'] }, { n: 'title', req: true }, { n: 'file_id', t: 'uuid' }, { n: 'data', t: 'json' }, { n: 'summary' }],
    cols: { status: 'x.status', version: 'x.version', reviewer: '(select name from users where id = x.reviewer_id)', review_note: 'x.review_note', file_name: '(select name from study_files where id = x.file_id)', file_mime: '(select mime from study_files where id = x.file_id)' },
    // the versions, the export lines and the files study of a restoration design are written only by their own addresses, never by a plain save of the drawing
    check: (_q, _a, b, old) => { if (old && b.data !== undefined && old.kind === 'cad') b.data = { ...(b.data ?? {}), versions: old.data?.versions, exports: old.data?.exports, files_study_id: old.data?.files_study_id }; },
    after: async (q, _a, id, b, old) => { if (old && b.data !== undefined) await q(`update designs set version = version + 1, status = case when status = 'approved' then 'draft' else status end where id = $1`, [id]); } }),
  implants: mk({ table: 'implants', entity: 'implant', perm: 'designs', label: `x.brand || ' ' || x.diameter || 'x' || x.length`, search: ['x.brand', 'x.line'], fields: [{ n: 'brand', req: true }, { n: 'line' }, { n: 'diameter', t: 'num', req: true }, { n: 'length', t: 'num', req: true }, { n: 'platform' }],
    check: (_q, _a, b) => { if (b.diameter != null && !(b.diameter >= 2 && b.diameter <= 8)) throw new BadRequestException('Implant diameter is between 2 and 8 mm'); if (b.length != null && !(b.length >= 4 && b.length <= 20)) throw new BadRequestException('Implant length is between 4 and 20 mm'); } }),
  'ortho-records': mk({ table: 'ortho_records', entity: 'ortho_record', perm: 'designs', patient: true, label: `'Orthodontic record'`, search: ['x.problems', 'x.goals'],
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'problems' }, { n: 'goals' }, { n: 'appliance' }, { n: 'complexity', in: ['simple', 'moderate', 'complex'] }, { n: 'stages', t: 'int' }, { n: 'checkin_days', t: 'int' }, { n: 'next_checkin', t: 'date' }],
    cols: { checkin_late: '(x.next_checkin < current_date)' }, filters: { late: '(x.next_checkin < current_date) = $v::boolean' } }),
  'lab-products': mk({ table: 'lab_products', entity: 'lab_product', perm: 'labprod', fields: [{ n: 'name', req: true }, { n: 'name_ar' }, { n: 'price', t: 'num' }, { n: 'days', t: 'int' }] }),
  'lab-cases': mk({ table: 'lab_cases', entity: 'lab_case', perm: 'labprod', number: true, label: `'Lab case ' || x.number`, search: ['x.client', 'x.patient_ref', 'x.number::text'], date: 'x.created_at',
    join: 'left join lab_products lp on lp.id = x.product_id left join users tu on tu.id = x.technician_id', filters: { stage: 'x.stage = $v', client: 'x.client = $v', technician: 'x.technician_id = $v', open: `(x.stage <> 'delivered') = $v::boolean`, cancelled: '(x.cancelled_at is not null) = $v::boolean', invoiced: '(x.invoice_id is not null) = $v::boolean' },
    fields: [{ n: 'client', req: true }, { n: 'patient_ref' }, { n: 'product_id', t: 'uuid' }, { n: 'teeth', t: 'ints' }, { n: 'shade' }, { n: 'stage', in: LAB_STAGES }, { n: 'technician_id', t: 'uuid' }, { n: 'machine' }, { n: 'materials' }, { n: 'due_on', t: 'date' }, { n: 'price', t: 'num' }, { n: 'paid', t: 'num' },
      { n: 'is_remake', t: 'bool' }, { n: 'remake_reason' }, { n: 'qc', t: 'json' }, { n: 'courier' }, { n: 'tracking' }, { n: 'note' }, { n: 'lab_order_id', t: 'uuid' }, { n: 'photos_required', t: 'bool' }],
    cols: { product: 'lp.name', product_ar: 'lp.name_ar', technician: 'tu.name', stage_log: 'x.stage_log', from_hub: '(x.source_org_id is not null)', delivered_at: 'x.delivered_at', late: `(x.due_on < current_date and x.stage <> 'delivered' and x.cancelled_at is null)`, balance: '(x.price - x.paid)',
      cancelled: '(x.cancelled_at is not null)', cancelled_at: 'x.cancelled_at', cancel_reason: 'x.cancel_reason', cancel_charge: 'x.cancel_charge', cancel_charge_note: 'x.cancel_charge_note', photos_required: 'x.photos_required',
      cancel_asked: `exists (select 1 from lab_cancel_requests r where r.case_id = x.id and r.state = 'open')`, photos: '(select count(*)::int from lab_case_photos ph where ph.case_id = x.id and ph.deleted_at is null)', invoice_id: 'x.invoice_id', invoice_number: '(select i.number from lab_invoices i where i.id = x.invoice_id)' },
    check: async (q, _a, b, old) => {
      if ((b.is_remake ?? old?.is_remake) && !(b.remake_reason ?? old?.remake_reason)) throw new BadRequestException('Write the reason of the remake');
      if (old?.cancelled_at && b.stage && b.stage !== old.stage) throw new BadRequestException('The clinic cancelled this case. It cannot move to another stage.');
      // a clinic asked to cancel this case: the lab answers the request before the work moves on
      if (old && b.stage && b.stage !== old.stage && (await q(`select 1 from lab_cancel_requests where case_id = $1 and state = 'open'`, [old.id])).length) throw new BadRequestException('The clinic asked to cancel this case. Answer the cancellation request before moving the case to another stage.');
      if (!old && b.photos_required === undefined) b.photos_required = await labPhotosRequired(q, _a.orgId);   // a new case takes the lab's own rule
      // a case on an invoice keeps the price and paid amount the invoice carries
      if (old?.invoice_id && ((b.price !== undefined && b.price !== null && Number(b.price) !== Number(old.price)) || (b.paid !== undefined && b.paid !== null && Number(b.paid) !== Number(old.paid)))) throw new BadRequestException('This case is on an invoice, so its price and paid amount are locked. Delete the draft invoice, or use a credit note if it was issued.');
      const stage = b.stage ?? old?.stage ?? 'received', qc = b.qc ?? old?.qc ?? {};
      if (['ready', 'shipped', 'delivered'].includes(stage) && !(qc.fit && qc.shade && qc.finish)) throw new BadRequestException('Quality check is not complete: fit, shade and finish must all be ticked before the case is ready');
      await shipGuard(q, old?.id, !!(b.photos_required ?? old?.photos_required), stage, old?.stage);
      if (!old && b.product_id) { const [p] = await q('select price, days from lab_products where id = $1', [b.product_id]); if (p) { b.price = b.price ?? p.price; b.due_on = b.due_on ?? new Date(Date.now() + p.days * 86400000).toISOString().slice(0, 10); } } },
    // every stage change is stamped, so time per stage and on time delivery can be measured
    after: async (q, a, id, b, old) => { if (!old || (b.stage && b.stage !== old.stage)) { await q(`update lab_cases set stage_log = stage_log || jsonb_build_object('stage', stage, 'at', now(), 'by', $2::text), delivered_at = case when stage = 'delivered' then now() else null end where id = $1`, [id, a.name]); if (old) await labCaseStageChanged(q, a, id); } },
    guard: async (q, _a, id, restore) => { if (restore) return; const [c] = await q('select invoice_id from lab_cases where id = $1', [id]); if (c?.invoice_id) throw new BadRequestException('This case is on an invoice and cannot be deleted'); } }),
  'fac-students': mk({ table: 'fac_students', entity: 'student', perm: 'faculty', search: ['x.name', 'x.student_no'], filters: { department: 'x.department = $v', level: 'x.level = $v' }, fields: [{ n: 'name', req: true }, { n: 'name_ar' }, { n: 'student_no' }, { n: 'level' }, { n: 'grp' }, { n: 'department' }] }),
  'fac-requirements': mk({ table: 'fac_requirements', entity: 'requirement', perm: 'faculty', label: 'x.title', search: ['x.title', 'x.department'], fields: [{ n: 'department', req: true }, { n: 'title', req: true }, { n: 'quota', t: 'int', req: true }, { n: 'level' }, { n: 'steps', t: 'texts' }] }),
  'fac-cases': mk({ table: 'fac_cases', entity: 'student_case', perm: 'faculty', label: `'Student case'`, search: ['st.name', 'rq.title'], date: 'x.created_at',
    join: 'join fac_students st on st.id = x.student_id join fac_requirements rq on rq.id = x.requirement_id left join users su on su.id = x.supervisor_id left join patients p on p.id = x.patient_id left join persons pe on pe.id = p.person_id',
    filters: { student: 'x.student_id = $v', status: 'x.status = $v', supervisor: 'x.supervisor_id = $v' },
    fields: [{ n: 'student_id', t: 'uuid', req: true }, { n: 'requirement_id', t: 'uuid', req: true }, { n: 'patient_id', t: 'uuid' }, { n: 'supervisor_id', t: 'uuid' }, { n: 'session_on', t: 'date' }, { n: 'note' }],
    cols: { status: 'x.status', steps: 'x.steps', grade: 'x.grade', student: 'st.name', requirement: 'rq.title', department: 'rq.department', supervisor: 'su.name', patient: 'pe.full_name' },
    after: async (q, _a, id, _b, old) => { if (!old) await q(`update fac_cases c set steps = coalesce((select jsonb_agg(jsonb_build_object('name', s, 'signed_by', null)) from unnest(r.steps) s), '[]') from fac_requirements r where r.id = c.requirement_id and c.id = $1`, [id]); } }),
  'fac-exams': mk({ table: 'fac_exams', entity: 'exam', perm: 'faculty', label: 'x.title', search: ['x.title', 'x.station'], date: 'x.exam_on', join: 'left join fac_students st on st.id = x.student_id', cols: { student: 'st.name' },
    fields: [{ n: 'title', req: true }, { n: 'kind', in: ['clinical', 'osce'] }, { n: 'exam_on', t: 'date' }, { n: 'station' }, { n: 'student_id', t: 'uuid' }, { n: 'score', t: 'num' }, { n: 'result' }] }),
  'rad-referrals': mk({ table: 'rad_referrals', entity: 'referral', perm: 'radiology', branch: true, patient: true, number: true, label: `'Referral ' || x.number`, search: ['x.dentist', 'x.image_type'], filters: { status: 'x.status = $v', dentist: 'x.dentist = $v', clinic: 'x.source_clinic = $v', hub: `(x.source_org_id is not null) = ($v = 'yes')` },
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'dentist', req: true }, { n: 'dentist_phone' }, { n: 'image_type', req: true }, { n: 'price', t: 'num' }, { n: 'paid', t: 'bool' }, { n: 'status', in: ['received', 'booked', 'checked_in', 'acquired', 'reported', 'delivered', 'cancelled'] }, { n: 'booked_for', t: 'ts' }, { n: 'study_id', t: 'uuid' }, { n: 'report_id', t: 'uuid' }, { n: 'note' }],
    cols: { acquired_at: 'x.acquired_at', reported_at: 'x.reported_at', delivered_at: 'x.delivered_at', hours: 'round(extract(epoch from (x.reported_at - x.created_at)) / 3600, 1)',
      // a referral that came from a linked clinic (radlink.ts) carries what the clinic sent
      from_hub: '(x.source_org_id is not null)', source_clinic: 'x.source_clinic', source_order_number: 'x.source_order_number', region: 'x.region', teeth: 'x.teeth', question: 'x.question', urgency: 'x.urgency', payer: 'x.payer',
      pictures_delivered_at: 'x.pictures_delivered_at', report_versions: 'x.report_versions', cancel_reason: 'x.cancel_reason', on_statement: '(x.statement_id is not null)', cancel_asked: `exists (select 1 from rad_cancel_requests c where c.referral_id = x.id and c.state = 'open')` },
    check: async (q, _a, b, old) => { await checkHubReferral(q, b, old); const st = b.status ?? old?.status, study = b.study_id ?? old?.study_id, rep = b.report_id ?? old?.report_id;
      if (['acquired', 'reported', 'delivered'].includes(st) && !study) throw new BadRequestException('Attach the pictures (a study) before marking the referral as acquired');
      if (['reported', 'delivered'].includes(st)) { const [r] = rep ? await q('select status from reports where id = $1 and deleted_at is null', [rep]) : []; if (!r || r.status !== 'signed') throw new BadRequestException('A signed report is needed before the referral is reported or delivered'); } },
    after: async (q, _a, id) => { await q(`update rad_referrals set acquired_at = case when status in ('acquired','reported','delivered') then coalesce(acquired_at, now()) end, reported_at = case when status in ('reported','delivered') then coalesce(reported_at, now()) end, delivered_at = case when status = 'delivered' then coalesce(delivered_at, now()) end where id = $1`, [id]); await radReferralChanged(q, _a, id); } }),
  'portal-requests': mk({ table: 'portal_requests', entity: 'portal_request', perm: 'portal', patient: true, label: 'x.kind', search: ['x.kind'], filters: { status: 'x.status = $v', kind: 'x.kind = $v' }, fields: [{ n: 'status', in: ['new', 'done'] }], cols: { kind: 'x.kind', body: 'x.body' } }),
  claims: mk({ table: 'insurance_claims', entity: 'insurance_claim', perm: 'claims', branch: true, patient: true, number: true, label: `'Claim ' || x.number`, search: ['co.name', 'x.number::text'], join: 'left join associates co on co.id = x.company_id left join invoices iv on iv.id = x.invoice_id',
    filters: { status: 'x.status = $v', company: 'x.company_id = $v' }, cols: { company: 'co.name', company_ar: 'co.name_ar', invoice_no: 'iv.number', outstanding: `(case when x.status in ('submitted','part_paid') then x.amount - x.paid_amount else 0 end)` },
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'company_id', t: 'uuid', req: true }, { n: 'invoice_id', t: 'uuid' }, { n: 'amount', t: 'num', req: true }, { n: 'status', in: ['draft', 'submitted', 'paid', 'part_paid', 'rejected'] }, { n: 'paid_amount', t: 'num' }, { n: 'reject_reason' }, { n: 'submitted_on', t: 'date' }, { n: 'note' }],
    check: (_q, _a, b, old) => { const st = b.status ?? old?.status, amount = Number(b.amount ?? old?.amount), paid = Number(b.paid_amount ?? old?.paid_amount ?? 0);
      if (!(amount > 0)) throw new BadRequestException('The claim amount must be above zero'); if (st === 'rejected' && !(b.reject_reason ?? old?.reject_reason)) throw new BadRequestException('Write why the insurer rejected the claim');
      if (paid > amount) throw new BadRequestException('The paid amount cannot be more than the claim'); if (st === 'paid') b.paid_amount = amount; if (st === 'submitted' && !(b.submitted_on ?? old?.submitted_on)) b.submitted_on = new Date().toISOString().slice(0, 10); } }),
  campaigns: mk({ table: 'campaigns', entity: 'campaign', perm: 'campaigns', search: ['x.name'], fields: [{ n: 'name', req: true }, { n: 'channel', in: ['whatsapp', 'sms'] }, { n: 'body', req: true }, { n: 'segment', t: 'json' }],
    cols: { status: 'x.status', messages: '(select count(*)::int from campaign_messages m where m.campaign_id = x.id)', sent: `(select count(*)::int from campaign_messages m where m.campaign_id = x.id and m.status = 'sent')` } }),
});

// A new study is linked to the patient's visit of today, when there is one (Module 12: every image links to the appointment).
{ const st = RESOURCES.studies, prev = st.after; st.after = async (q, a, id, b, old) => { if (prev) await prev(q, a, id, b, old);
  if (!old) await q(`update studies s set appointment_id = (select ap.id from appointments ap where ap.patient_id = s.patient_id and (ap.starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date and ap.deleted_at is null order by ap.starts_at limit 1) where s.id = $1`, [id]); }; }
