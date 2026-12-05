import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, cairoDay, fmtDateTime, money, nm, useApp, useLoad } from '../lib';
import { Col, DataList } from '../ui/DataList';
import { Crud, FieldDef, FormModal, opts, useRows } from '../ui/Crud';
import { Err, Field, Modal, PatientPicker } from '../ui/bits';
import { PayChip } from './Money';

const day = (v: any) => (v ? <span className="num">{cairoDay(v)}</span> : '');
const KINDS = ['patient_payment', 'payment_reversal', 'expense_payment', 'salary', 'transfer', 'deposit', 'withdrawal', 'other_income', 'adjustment'];

// ---------- expenses
export function ExpensesTab() {
  const { t, lang, branch, can } = useApp();
  const cats = useRows('expense-categories'), assoc = useRows('associates'), [pay, setPay] = useState<any>(null), [key, setKey] = useState(0);
  const fields: FieldDef[] = [{ n: 'title', label: t('Details'), req: true, full: true }, { n: 'amount', label: `${t('Amount')} (EGP)`, type: 'number', req: true }, { n: 'category_id', label: t('Category'), type: 'select', options: cats.map((c) => ({ value: c.id, label: nm(c, lang) })) },
    { n: 'associate_id', label: t('Paid to'), type: 'select', options: assoc.filter((a) => a.kind !== 'insurance').map((a) => ({ value: a.id, label: nm(a, lang) })) }, { n: 'spent_on', label: t('Day'), type: 'date' }, { n: 'due_on', label: t('Due date'), type: 'date' }, { n: 'note', label: t('Note'), type: 'textarea' }];
  const cols: Col[] = [{ key: 'number', label: '#', end: true }, { key: 'spent_on', label: t('Day'), render: (r) => day(r.spent_on) }, { key: 'title', label: t('Details') }, { key: 'category', label: t('Category'), render: (r) => nm(r, lang, 'category') }, { key: 'associate', label: t('Paid to'), render: (r) => nm(r, lang, 'associate') },
    { key: 'amount', label: t('Amount'), end: true, render: (r) => money(r.amount) }, { key: 'paid', label: t('Paid'), end: true, render: (r) => <span style={{ color: 'var(--ok)' }}>{money(r.paid)}</span> }, { key: 'remaining', label: t('Remaining'), end: true, render: (r) => <b style={{ color: Number(r.remaining) > 0 ? 'var(--danger)' : 'var(--muted)' }}>{money(r.remaining)}</b> },
    { key: 'status', label: t('Status'), render: (r) => <PayChip status={r.status} /> }, { key: 'due_on', label: t('Due date'), hidden: true, render: (r) => day(r.due_on) }, { key: 'branch', label: t('Branch'), render: (r) => nm(r, lang, 'branch') }, { key: 'created_by', label: t('User'), hidden: true },
    { key: 'id', label: '', sortable: false, render: (r) => can('expenses.pay') && Number(r.remaining) > 0 ? <button className="btn small" onClick={(e) => { e.stopPropagation(); setPay(r); }}>{t('Pay')}</button> : null }];
  return <>
    <Crud id="expenses" res="expenses" noun="Expense" columns={cols} fields={fields} manage={can('expenses.manage')} del={can('expenses.delete')} exp={can('expenses.export')} extra={{ branch }} defaults={{ spent_on: cairoDay(), branch_id: branch || undefined }} reloadKey={key}
      filters={[{ name: 'status', label: t('Status'), options: opts(['paid', 'part_paid', 'unpaid'], t) }, { name: 'category', label: t('Category'), options: cats.map((c) => ({ value: c.id, label: nm(c, lang) })) }, { name: 'associate', label: t('Paid to'), options: assoc.map((a) => ({ value: a.id, label: nm(a, lang) })) }]}
      totals={(x, n) => <><span>{t('Expenses')} <b className="num">{n.toLocaleString('en-US')}</b></span><span>{t('Total')} <b className="num">{money(x.amount)}</b></span><span style={{ color: 'var(--ok)' }}>{t('Paid')} <b className="num">{money(x.paid)}</b></span><span style={{ color: 'var(--danger)' }}>{t('Remaining')} <b className="num">{money(x.remaining)}</b></span><span className="muted">EGP</span></>}
      formExtra={(row) => <ExpensePayments id={row.id} />} />
    {pay && <PayExpense expense={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); setKey(key + 1); }} />}
  </>;
}
function ExpensePayments({ id }: { id: string }) {
  const { t, lang } = useApp(); const { data } = useLoad<any[]>(`/api/expenses/${id}/payments`);
  return data?.length ? <div><h3>{t('Payments')}</h3>{data.map((p) => <div key={p.id} className="row"><span className="num muted">{cairoDay(p.paid_on)}</span><span>{nm(p, lang, 'treasury')}</span><span className="muted">{p.by}</span><span className="grow" /><b className="num">{money(p.amount)}</b></div>)}</div> : null;
}
export function PayExpense({ expense, onClose, onDone }: { expense: any; onClose: () => void; onDone: () => void }) {
  const { t, lang } = useApp(); const boxes = useLoad<any[]>('/api/treasury/boxes');
  const [amount, setAmount] = useState(Number(expense.remaining)), [box, setBox] = useState(''), [err, setErr] = useState('');
  const save = async () => { try { await api(`/api/expenses/${expense.id}/pay`, { method: 'POST', body: { amount, treasury_id: box } }); onDone(); } catch (e: any) { setErr(e.message); } };
  return (
    <Modal title={`${t('Pay')} · #${expense.number} ${expense.title}`} onClose={onClose}>
      <div className="grid2"><Field label={`${t('Amount')} (EGP)`}><input className="input num" type="number" min={1} value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label={t('Pay from')}><select className="input" value={box} onChange={(e) => setBox(e.target.value)}><option value="">·</option>{boxes.data?.map((b) => <option key={b.id} value={b.id}>{nm(b, lang)} · {nm(b, lang, 'branch')} · {money(b.balance)}</option>)}</select></Field></div>
      <Err msg={err} /><div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={!box || !(amount > 0)} onClick={save}>{t('Pay')}</button></div>
    </Modal>
  );
}

// ---------- treasury
const moveCols = (t: (k: string) => string, lang: any): Col[] => [{ key: 'moved_at', label: t('When'), render: (r) => <span className="num">{fmtDateTime(r.moved_at)}</span> }, { key: 'treasury', label: t('Box'), render: (r) => nm(r, lang, 'treasury') }, { key: 'branch', label: t('Branch'), render: (r) => nm(r, lang, 'branch') },
  { key: 'kind', label: t('Type'), render: (r) => <span className="chip">{t(r.kind)}</span> }, { key: 'money_in', label: t('Money in'), end: true, render: (r) => Number(r.money_in) ? <span style={{ color: 'var(--ok)' }}>{money(r.money_in)}</span> : '' },
  { key: 'money_out', label: t('Money out'), end: true, render: (r) => Number(r.money_out) ? <span style={{ color: 'var(--danger)' }}>{money(r.money_out)}</span> : '' }, { key: 'note', label: t('Note') }, { key: 'user', label: t('User') }];
export function TreasuryTab({ incomeOnly }: { incomeOnly?: boolean }) {
  const { t, lang, branch, can } = useApp();
  const [key, setKey] = useState(0), [form, setForm] = useState<any>(null), [err, setErr] = useState('');
  const boxes = useLoad<any[]>(`/api/treasury/boxes?branch=${branch}`, [key]), closings = useLoad<any[]>(incomeOnly ? null : '/api/treasury/closings', [key]);
  const bo = (boxes.data ?? []).map((b) => ({ value: b.id, label: `${nm(b, lang)} · ${nm(b, lang, 'branch')}` }));
  const submit = async (b: any) => {
    if (form.mode === 'transfer') await api('/api/treasury/transfer', { method: 'POST', body: b });
    else if (form.mode === 'close') { const r = await api('/api/treasury/close', { method: 'POST', body: b }); if (Number(r.difference) !== 0) setErr(`${t('Difference')}: ${money(r.difference)} EGP`); else setErr(''); }
    else await api('/api/treasury/moves', { method: 'POST', body: { ...b, kind: form.mode } });
    setForm(null); setKey(key + 1);
  };
  const fields: FieldDef[] = !form ? [] : form.mode === 'transfer' ? [{ n: 'from', label: t('From box'), type: 'select', req: true, options: bo }, { n: 'to', label: t('To box'), type: 'select', req: true, options: bo }, { n: 'amount', label: `${t('Amount')} (EGP)`, type: 'number', req: true }, { n: 'note', label: t('Note') }]
    : form.mode === 'close' ? [{ n: 'treasury_id', label: t('Box'), type: 'select', req: true, options: bo }, { n: 'counted', label: `${t('Counted amount')} (EGP)`, type: 'number', req: true }, { n: 'note', label: t('Note'), full: true }]
    : [{ n: 'treasury_id', label: t('Box'), type: 'select', req: true, options: bo }, { n: 'amount', label: `${t('Amount')} (EGP)`, type: 'number', req: true }, ...(form.mode === 'adjustment' ? [{ n: 'direction', label: t('Direction'), type: 'select', options: [{ value: 'in', label: t('Money in') }, { value: 'out', label: t('Money out') }] } as FieldDef] : []), { n: 'note', label: t('Note'), req: true, full: true }];
  return (
    <div className="col">
      {!incomeOnly && <div className="cards">{boxes.data?.map((b) => <div key={b.id} className="card"><div className="muted">{nm(b, lang, 'branch')} · {t(b.kind)}</div><h3>{nm(b, lang)}</h3><div className="big num">{money(b.balance)} <small>EGP</small></div>
        <div className="row" style={{ fontSize: 12 }}><span style={{ color: 'var(--ok)' }}>{t('In today')} <b className="num">{money(b.in_today)}</b></span><span style={{ color: 'var(--danger)' }}>{t('Out today')} <b className="num">{money(b.out_today)}</b></span></div>
        <div className="muted" style={{ fontSize: 12 }}>{t('Last closed')}: <span className="num">{b.last_closed ? cairoDay(b.last_closed) : '·'}</span></div></div>)}</div>}
      <Err msg={err} />
      <DataList id={incomeOnly ? 'income' : 'treasury'} endpoint="/api/treasury/moves" columns={moveCols(t, lang)} extra={{ branch, f_direction: incomeOnly ? 'in' : undefined }} reloadKey={key} exportUrl="/api/treasury/moves/export.csv"
        filters={[{ name: 'treasury', label: t('Box'), options: bo }, { name: 'kind', label: t('Type'), options: opts(incomeOnly ? ['patient_payment', 'other_income', 'deposit', 'transfer'] : KINDS, t) }, ...(incomeOnly ? [] : [{ name: 'direction', label: t('Direction'), options: [{ value: 'in', label: t('Money in') }, { value: 'out', label: t('Money out') }] }])]}
        actions={can('treasury.move') && <>{incomeOnly ? <button className="btn primary" onClick={() => setForm({ mode: 'other_income' })}>+ {t('other_income')}</button>
          : <>{['deposit', 'withdrawal', 'adjustment'].map((m) => <button key={m} className="btn" onClick={() => setForm({ mode: m, direction: 'in' })}>{t(m)}</button>)}<button className="btn" onClick={() => setForm({ mode: 'transfer' })}>{t('transfer')}</button>{can('treasury.close') && <button className="btn primary" onClick={() => setForm({ mode: 'close' })}>{t('Close the day')}</button>}</>}</>}
        totals={(x) => <><span style={{ color: 'var(--ok)' }}>{t('Money in')} <b className="num">{money(x.money_in)}</b></span>{!incomeOnly && <><span style={{ color: 'var(--danger)' }}>{t('Money out')} <b className="num">{money(x.money_out)}</b></span><span>{t('Net')} <b className="num">{money(x.net)}</b></span></>}<span className="muted">EGP</span></>} />
      {!incomeOnly && !!closings.data?.length && <div className="panel"><div className="totals"><b>{t('Day closings')}</b></div><div className="tablewrap"><table className="data"><thead><tr><th>{t('Day')}</th><th>{t('Box')}</th><th className="end">{t('Expected')}</th><th className="end">{t('Counted amount')}</th><th className="end">{t('Difference')}</th><th>{t('User')}</th><th>{t('Note')}</th></tr></thead>
        <tbody>{closings.data.map((c) => <tr key={c.id}><td className="num">{cairoDay(c.day)}</td><td>{nm(c, lang, 'treasury')}</td><td className="end num">{money(c.expected)}</td><td className="end num">{money(c.counted)}</td><td className="end num"><b style={{ color: Number(c.difference) ? 'var(--danger)' : 'var(--ok)' }}>{money(c.difference)}</b></td><td>{c.by}</td><td>{c.note}</td></tr>)}</tbody></table></div></div>}
      {form && <FormModal title={t(form.mode === 'close' ? 'Close the day' : form.mode)} fields={fields} initial={form} onClose={() => setForm(null)} onSave={submit} />}
    </div>
  );
}

// ---------- insurance approvals: request, send, decision, use on an invoice
export const APPROVAL_COLOR: Record<string, string> = { draft: '', submitted: 'blue', approved: 'green', partly_approved: 'amber', rejected: 'red', expired: '', used: 'teal' };
export function ApprovalsTab({ patientId }: { patientId?: string }) {
  const { t, lang, branch, lookups, can } = useApp();
  const companies = useRows('associates', { f_kind: 'insurance' }), [make, setMake] = useState<any>(null), [key, setKey] = useState(0);
  const fields: FieldDef[] = [{ n: 'status', label: t('Status'), type: 'select', req: true, options: opts(['draft', 'submitted', 'approved', 'partly_approved', 'rejected'], t) }, { n: 'company_id', label: t('Insurance company'), type: 'select', options: companies.map((c) => ({ value: c.id, label: nm(c, lang) })) },
    { n: 'policy_no', label: t('Policy number') }, { n: 'requested', label: `${t('Requested')} (EGP)`, type: 'number' }, { n: 'approved', label: `${t('Approved')} (EGP)`, type: 'number', show: (v) => ['approved', 'partly_approved'].includes(v.status) }, { n: 'approval_no', label: t('Approval number'), show: (v) => ['approved', 'partly_approved'].includes(v.status) },
    { n: 'valid_until', label: t('Valid until'), type: 'date', show: (v) => ['approved', 'partly_approved'].includes(v.status) }, { n: 'note', label: t('Note'), type: 'textarea' }];
  const cols: Col[] = [{ key: 'number', label: '#', end: true }, ...(patientId ? [] : [{ key: 'patient', label: t('Patient'), render: (r: any) => <Link to={`/patients/${r.patient_id}`} onClick={(e) => e.stopPropagation()}>{r.patient}</Link> }] as Col[]), { key: 'company', label: t('Insurance company'), render: (r) => nm(r, lang, 'company') },
    { key: 'items', label: t('Procedures'), sortable: false, render: (r) => (r.items ?? []).map((i: any) => `${(lang === 'ar' && i.name_ar) || i.name}${i.tooth ? ` (${i.tooth})` : ''}`).join(', ') }, { key: 'status', label: t('Status'), render: (r) => <span className={`chip ${APPROVAL_COLOR[r.status]}`}>{t(r.status)}</span> },
    { key: 'requested', label: t('Requested'), end: true, render: (r) => money(r.requested) }, { key: 'approved', label: t('Approved'), end: true, render: (r) => Number(r.approved) ? <b style={{ color: 'var(--ok)' }}>{money(r.approved)}</b> : '' }, { key: 'approval_no', label: t('Approval number') },
    { key: 'submitted_on', label: t('Sent'), render: (r) => <>{day(r.submitted_on)}{r.waiting_days > 3 ? <span className="chip red" style={{ marginInlineStart: 6 }}>{r.waiting_days} {t('days')}</span> : null}</> }, { key: 'valid_until', label: t('Valid until'), render: (r) => day(r.valid_until) }, { key: 'doctor', label: t('Doctor'), hidden: true, render: (r) => nm(r, lang, 'doctor') }];
  return <>
    <Crud id={patientId ? 'appr-patient' : 'approvals'} res="insurance-approvals" noun="Approval" columns={cols} fields={fields} manage={false} extra={{ branch: patientId ? undefined : branch, f_patient: patientId }} reloadKey={key} dateRange={!patientId}
      onRow={can('insurance.manage') ? (r) => r.status !== 'used' && setMake({ edit: r }) : undefined} actions={can('insurance.manage') && <button className="btn primary" onClick={() => setMake({ patient_id: patientId })}>+ {t('Approval request')}</button>}
      filters={patientId ? [] : [{ name: 'status', label: t('Status'), options: opts(['draft', 'submitted', 'approved', 'partly_approved', 'rejected', 'used'], t) }, { name: 'company', label: t('Insurance company'), options: companies.map((c) => ({ value: c.id, label: nm(c, lang) })) }]}
      totals={(x, n) => <><span>{t('Approvals')} <b className="num">{n}</b></span><span>{t('Waiting for the insurer')} <b className="num">{x.waiting}</b></span><span>{t('Requested')} <b className="num">{money(x.requested)}</b></span><span style={{ color: 'var(--ok)' }}>{t('Approved')} <b className="num">{money(x.approved)}</b></span><span className="muted">EGP</span></>} />
    {make?.edit && <FormModal title={`${t('Approval')} #${make.edit.number} · ${make.edit.patient}`} fields={fields} initial={make.edit} onClose={() => setMake(null)} onSave={async (b) => { await api(`/api/r/insurance-approvals/${make.edit.id}`, { method: 'PATCH', body: b }); setMake(null); setKey(key + 1); }}
      onDelete={async () => { await api(`/api/r/insurance-approvals/${make.edit.id}`, { method: 'DELETE' }); setMake(null); setKey(key + 1); }}><div className="muted">{(make.edit.items ?? []).map((i: any) => `${i.name}${i.tooth ? ` (${i.tooth})` : ''}: ${money(i.price)}`).join(' · ')}</div></FormModal>}
    {make && !make.edit && <NewApproval patientId={make.patient_id} companies={companies} doctors={lookups.doctors} onClose={() => setMake(null)} onDone={() => { setMake(null); setKey(key + 1); }} />}
  </>;
}
/** A request is built from the patient's planned procedures, so the insurer sees exactly what will be done and at what price. */
function NewApproval({ patientId, companies, onClose, onDone }: { patientId?: string; companies: any[]; doctors: any[]; onClose: () => void; onDone: () => void }) {
  const { t, lang } = useApp();
  const [pid, setPid] = useState(patientId ?? ''), [pname, setPname] = useState(''), [picked, setPicked] = useState<string[]>([]), [company, setCompany] = useState(''), [policy, setPolicy] = useState(''), [err, setErr] = useState('');
  const chart = useLoad<any>(pid ? `/api/patients/${pid}/chart` : null);
  const ops = (chart.data?.operations ?? []).filter((o: any) => o.status !== 'completed' && !o.invoice_id && Number(o.net) > 0);
  const chosen = ops.filter((o: any) => picked.includes(o.id)), total = chosen.reduce((s: number, o: any) => s + Number(o.net), 0);
  const save = async (status: string) => { try { await api('/api/r/insurance-approvals', { method: 'POST', body: { patient_id: pid, company_id: company || null, policy_no: policy, status, requested: total, doctor_id: chosen[0]?.doctor_id ?? null,
    items: chosen.map((o: any) => ({ operation_id: o.id, name: o.procedure, name_ar: o.procedure_ar, tooth: o.tooth, price: Number(o.net) })) } }); onDone(); } catch (e: any) { setErr(e.message); } };
  return (
    <Modal wide title={t('Approval request')} onClose={onClose}>
      {!pid ? <Field label={t('Patient')}><PatientPicker autoFocus onPick={(p) => { setPid(p.id); setPname(p.name); }} /></Field> : <>
        {pname && <b>{pname}</b>}
        <div className="grid2"><Field label={t('Insurance company')}><select className="input" value={company} onChange={(e) => setCompany(e.target.value)}><option value="">·</option>{companies.map((c) => <option key={c.id} value={c.id}>{nm(c, lang)}</option>)}</select></Field><Field label={t('Policy number')}><input className="input num" value={policy} onChange={(e) => setPolicy(e.target.value)} /></Field></div>
        <div className="tablewrap"><table className="data"><tbody>{ops.map((o: any) => <tr key={o.id}><td><input type="checkbox" aria-label={o.procedure} checked={picked.includes(o.id)} onChange={() => setPicked(picked.includes(o.id) ? picked.filter((x) => x !== o.id) : [...picked, o.id])} /></td><td className="num">{o.tooth ?? '·'}</td><td>{nm(o, lang, 'procedure')}</td><td><span className="chip">{t(o.status)}</span></td><td className="end num">{money(o.net)}</td></tr>)}
          {!ops.length && <tr><td className="muted">{t('This patient has no planned procedures. Add them on the tooth chart first.')}</td></tr>}</tbody></table></div>
        <div className="row"><span>{t('Requested')} <b className="num">{money(total)} EGP</b></span><span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn" disabled={!chosen.length} onClick={() => save('draft')}>{t('Save as draft')}</button><button className="btn primary" disabled={!chosen.length || !company} onClick={() => save('submitted')}>{t('Send to the insurer')}</button></div>
      </>}
      <Err msg={err} />
    </Modal>
  );
}
