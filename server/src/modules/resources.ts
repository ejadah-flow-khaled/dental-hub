import { BadRequestException } from '@nestjs/common';
import { Resource } from '../core/resource';
import { requireOpenVisit } from './clinical.controller';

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
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'appointment_id', t: 'uuid' }, { n: 'doctor_id', t: 'uuid' }, { n: 'visit_on', t: 'date' }, { n: 'complaint' }, { n: 'findings' }, { n: 'diagnosis' }, { n: 'treatment' }, { n: 'next_plan' }, { n: 'symptoms' }, { n: 'tests_ordered' }, { n: 'test_results' }, { n: 'measurements' }],
    check: async (q, a, b, old) => { const v = await requireOpenVisit(q, a, old?.patient_id ?? b.patient_id); if (!old) { b.appointment_id = v.appointmentId; b.branch_id = v.branchId; b.doctor_id = b.doctor_id || (a.isDoctor ? a.userId : null); } },
    spec: { from: `encounters x ${PAT} ${DOC} ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'visit_on', defaultDir: 'desc', dateColumn: 'x.visit_on', search: ['pe.full_name', 'x.complaint', 'x.diagnosis'],
      columns: { ...base, visit_on: 'x.visit_on', complaint: 'x.complaint', findings: 'x.findings', diagnosis: 'x.diagnosis', treatment: 'x.treatment', next_plan: 'x.next_plan', symptoms: 'x.symptoms', tests_ordered: 'x.tests_ordered', test_results: 'x.test_results', measurements: 'x.measurements', ...patCols, ...docCols, ...brCols }, filters: { patient: 'x.patient_id = $v', doctor: 'x.doctor_id = $v' } },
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
    fields: [{ n: 'kind', req: true, in: ['lab', 'supplier', 'insurance', 'doctor', 'other'] }, { n: 'name', req: true }, { n: 'name_ar' }, { n: 'phone' }, { n: 'contact' }, { n: 'address' }, { n: 'note' }],
    spec: { from: `associates x ${CU}`, where: 'x.deleted_at is null', defaultSort: 'name', search: ['x.name', 'x.name_ar', 'x.phone', 'x.contact'],
      columns: { ...base, kind: 'x.kind', name: 'x.name', name_ar: 'x.name_ar', phone: 'x.phone', contact: 'x.contact', address: 'x.address', note: 'x.note',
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
    check: (_q, _a, b, old) => { if (b.amount !== undefined && !(Number(b.amount) >= 0)) throw new BadRequestException('Amount must be zero or more'); if (old && b.amount !== undefined && Number(b.amount) < Number(old.paid)) throw new BadRequestException('Amount cannot go below what was already paid'); },
    spec: { from: `expenses x left join expense_categories c on c.id = x.category_id left join associates s on s.id = x.associate_id ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'spent_on', defaultDir: 'desc', dateColumn: 'x.spent_on', search: ['x.title', 's.name', 'x.note'], searchExact: ['x.number::text'],
      columns: { ...base, number: 'x.number', spent_on: 'x.spent_on', due_on: 'x.due_on', title: 'x.title', category_id: 'x.category_id', category: 'c.name', category_ar: 'c.name_ar', associate_id: 'x.associate_id', associate: 's.name', associate_ar: 's.name_ar',
        amount: 'x.amount', paid: 'x.paid', remaining: EXP_LEFT, status: EXP_STATUS, note: 'x.note', source: 'x.source', ...brCols },
      filters: { status: `${EXP_STATUS} = $v`, category: 'x.category_id = $v', associate: 'x.associate_id = $v' }, totals: { amount: 'coalesce(sum(x.amount), 0)', paid: 'coalesce(sum(x.paid), 0)', remaining: `coalesce(sum(${EXP_LEFT}), 0)` } },
    csv: ['number', 'spent_on', 'title', 'category', 'associate', 'amount', 'paid', 'remaining', 'status', 'branch', 'note'],
  },
  'lab-orders': {
    table: 'lab_orders', entity: 'lab_order', view: ['lab.view'], manage: ['lab.manage'], del: ['lab.delete'], exp: ['lab.export'], branch: true, number: true, label: `'lab order ' || x.number || ' ' || x.item`,
    fields: [{ n: 'patient_id', t: 'uuid', req: true }, { n: 'lab_id', t: 'uuid' }, { n: 'doctor_id', t: 'uuid' }, { n: 'item', req: true }, { n: 'teeth', t: 'ints' }, { n: 'shade' }, { n: 'status', in: LAB_STATUSES }, { n: 'sent_on', t: 'date' }, { n: 'due_on', t: 'date' }, { n: 'received_on', t: 'date' }, { n: 'cost', t: 'num' }, { n: 'note' }],
    check: (_q, _a, b, old) => { if (!old) { b.status = b.status || 'draft'; b.cost = b.cost ?? 0; b.teeth = b.teeth ?? []; } if (b.status && b.status !== 'draft' && !(b.lab_id ?? old?.lab_id)) throw new BadRequestException('Choose the lab before sending the order'); },
    after: async (q, a, id, b, old) => {
      if (!b.status || b.status === old?.status) return;
      await q(`update lab_orders set sent_on = case when $2 = 'sent' then coalesce(sent_on, current_date) else sent_on end, received_on = case when $2 in ('received','delivered') then coalesce(received_on, current_date) else received_on end where id = $1`, [id, b.status]);
      const [o] = await q('select * from lab_orders where id = $1', [id]);
      // The lab bill becomes an unpaid expense the first time the work comes back.
      if (['received', 'delivered'].includes(b.status) && !o.expense_id && Number(o.cost) > 0) {
        const [cat] = await q(`select id from expense_categories where name = 'Lab fees' and deleted_at is null limit 1`);
        const [e] = await q(`insert into expenses(org_id, branch_id, number, category_id, associate_id, title, amount, spent_on, source, created_by) values ($1,$2,(select coalesce(max(number),0)+1 from expenses),$3,$4,$5,$6,current_date,'lab_order',$7) returning id`,
          [a.orgId, o.branch_id, cat?.id ?? null, o.lab_id, `Lab order ${o.number}: ${o.item}`, o.cost, a.userId]);
        await q('update lab_orders set expense_id = $2 where id = $1', [id, e.id]);
      }
    },
    spec: { from: `lab_orders x ${PAT} left join associates l on l.id = x.lab_id ${DOC} ${BR} ${CU}`, where: 'x.deleted_at is null', defaultSort: 'number', defaultDir: 'desc', dateColumn: 'x.created_at', search: ['pe.full_name', 'x.item', 'l.name'], searchExact: ['x.number::text', 'p.file_no::text'],
      columns: { ...base, number: 'x.number', item: 'x.item', teeth: 'x.teeth', shade: 'x.shade', status: 'x.status', sent_on: 'x.sent_on', due_on: 'x.due_on', received_on: 'x.received_on', cost: 'x.cost', note: 'x.note', lab_id: 'x.lab_id', lab: 'l.name', lab_ar: 'l.name_ar', late: LATE, expense_id: 'x.expense_id', ...patCols, ...docCols, ...brCols },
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
    fields: [{ n: 'name', req: true }, { n: 'kind', req: true, in: ['appointment_reminder', 'appointment_confirmation', 'birthday', 'recall', 'balance', 'lead_follow_up', 'custom'] }, { n: 'channel', in: ['whatsapp', 'sms'] }, { n: 'lang', in: ['ar', 'en'] }, { n: 'body', req: true }],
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
