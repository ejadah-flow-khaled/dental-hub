import { useState } from 'react';
import { FacultyPartnersTab } from './Faculty';
import { Link } from 'react-router-dom';
import { api, cairoDay, fmtDateTime, money, nm, useApp, useLoad } from '../lib';
import { Col, DataList } from '../ui/DataList';
import { Crud, FieldDef, FormModal, opts, teethText, useRows } from '../ui/Crud';
import { Err, Field, Modal } from '../ui/bits';
import { LabLinkExtra, LabOrderExtra } from './LabLink';
import { RadCentreCardExtra } from './RadLink';
import { OrderMarks } from './LabCancel';
import { QrReceive, ShipMarks } from './LabCourier';
import { tabsFor, useOrgRules } from '../orgtypes';

export const LAB_STATUSES = ['draft', 'sent', 'in_lab', 'received', 'try_in', 'delivered', 'remake', 'canceled'];
const LAB_COLOR: Record<string, string> = { draft: '', sent: 'blue', in_lab: 'purple', received: 'teal', try_in: 'amber', delivered: 'green', remake: 'red', canceled: '' };
const day = (v: any) => (v ? <span className="num">{cairoDay(v)}</span> : '');
const ptLink = (r: any) => (r.patient_id ? <Link to={`/patients/${r.patient_id}`} onClick={(e) => e.stopPropagation()}>{r.patient}</Link> : r.patient);
const useTabs = (all: [string, boolean][]) => { const tabs = all.filter(([, ok]) => ok).map(([x]) => x); const [tab0, setTab] = useState(tabs[0] ?? ''); const tab = tabs.includes(tab0) ? tab0 : tabs[0] ?? ''; return { tabs, tab, setTab }; };
export const Tabs = ({ tabs, tab, setTab }: { tabs: string[]; tab: string; setTab: (x: string) => void }) => { const { t } = useApp(); return <div className="tabs" role="tablist">{tabs.map((x) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{t(x)}</button>)}</div>; };

// ---------- lab orders
export function LabOrders({ patientId }: { patientId?: string }) {
  const { t, lang, branch, lookups, can } = useApp();
  const labs = useRows('associates', { f_kind: 'lab' }), [key, setKey] = useState(0), [err, setErr] = useState('');
  // price lists of the labs linked on the hub, with this clinic's own prices: choosing a product fills the item, the expected cost and the due day
  const lists = useLoad<Record<string, any[]>>(can('lab.view') ? '/api/lab-price-lists' : null).data ?? {};
  const setStatus = async (r: any, status: string) => { try { await api(`/api/r/lab-orders/${r.id}`, { method: 'PATCH', body: { status } }); setKey(key + 1); setErr(''); } catch (e: any) { setErr(e.message); } };
  const fields: FieldDef[] = [...(patientId ? [] : [{ n: 'patient_id', label: t('Patient'), type: 'patient', req: true } as FieldDef]), { n: 'item', label: t('Lab item'), req: true, hint: t('Zirconia crown') }, { n: 'lab_id', label: t('Lab'), type: 'select', options: labs.map((l) => ({ value: l.id, label: nm(l, lang) })), onPick: () => ({ lab_product_id: '' }) },
    { n: 'lab_product_id', label: t('Product from the lab price list'), type: 'select', show: (v) => !!lists[v.lab_id]?.length, options: (v) => (lists[v.lab_id] ?? []).map((p) => ({ value: p.id, label: `${nm(p, lang)} · ${money(p.price)} EGP` })),
      onPick: (x, v) => { const p = (lists[v.lab_id] ?? []).find((y) => y.id === x); return p ? { item: p.name, cost: Number(p.price), ...(p.days && !v.due_on ? { due_on: cairoDay(new Date(Date.now() + p.days * 86400000)) } : {}) } : {}; } },
    { n: 'doctor_id', label: t('Doctor'), type: 'select', options: lookups.doctors.map((d: any) => ({ value: d.id, label: nm(d, lang) })) }, { n: 'teeth', label: t('Teeth'), type: 'teeth', hint: '11, 21' }, { n: 'shade', label: t('Shade'), hint: 'A2' },
    { n: 'status', label: t('Status'), type: 'select', req: true, options: opts(LAB_STATUSES, t) }, { n: 'due_on', label: t('Due back'), type: 'date' }, { n: 'cost', label: `${t('Lab cost')} (EGP)`, type: 'number' }, { n: 'note', label: t('Note'), type: 'textarea' }];
  const cols: Col[] = [{ key: 'number', label: '#', end: true }, ...(patientId ? [] : [{ key: 'patient', label: t('Patient'), render: ptLink }, { key: 'file_no', label: t('File no.'), end: true, hidden: true }] as Col[]), { key: 'item', label: t('Lab item') }, { key: 'hub_stage', label: t('At the lab on the hub'), sortable: false, render: (r) => (r.hub_case_id ? <span className={`chip ${r.hub_stage === 'cancelled' ? 'red' : 'teal'}`}>#{r.hub_case_number} · {t(r.hub_stage === 'cancelled' ? 'Cancelled' : r.hub_stage)}</span> : '') }, { key: 'hub_cancel_state', label: '', sortable: false, render: (r) => <><OrderMarks r={r} /><ShipMarks r={r} /></> }, { key: 'teeth', label: t('Teeth'), sortable: false, render: (r) => <span className="num">{teethText(r.teeth)}</span> },
    { key: 'shade', label: t('Shade'), hidden: !!patientId }, { key: 'lab', label: t('Lab'), render: (r) => nm(r, lang, 'lab') },
    { key: 'status', label: t('Status'), render: (r) => can('lab.manage') ? <select className={`input chipselect ${LAB_COLOR[r.status]}`} aria-label={t('Status')} value={r.status} onClick={(e) => e.stopPropagation()} onChange={(e) => setStatus(r, e.target.value)}>{LAB_STATUSES.map((s) => <option key={s} value={s}>{t(s)}</option>)}</select> : <span className={`chip ${LAB_COLOR[r.status]}`}>{t(r.status)}</span> },
    { key: 'sent_on', label: t('Sent'), render: (r) => day(r.sent_on) }, { key: 'due_on', label: t('Due back'), render: (r) => <span style={r.late ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>{day(r.due_on)}{r.late ? ` · ${t('late')}` : ''}</span> },
    { key: 'received_on', label: t('Received'), hidden: true, render: (r) => day(r.received_on) }, { key: 'cost', label: t('Lab cost'), end: true, render: (r) => money(r.cost) }, { key: 'doctor', label: t('Doctor'), hidden: !!patientId, render: (r) => nm(r, lang, 'doctor') }, { key: 'branch', label: t('Branch'), hidden: true, render: (r) => nm(r, lang, 'branch') }];
  return <><Err msg={err} /><Crud id={patientId ? 'lab-patient' : 'lab'} res="lab-orders" noun="Lab order" columns={cols} fields={fields} formExtra={(row, reload) => <LabOrderExtra row={row} reload={reload} />} manage={can('lab.manage')} del={can('lab.delete')} exp={can('lab.export') && !patientId} reloadKey={key} dateRange={!patientId}
    defaults={{ status: 'draft', cost: 0, ...(patientId ? { patient_id: patientId } : {}) }} extra={{ branch: patientId ? undefined : branch, f_patient: patientId }}
    filters={patientId ? [] : [{ name: 'status', label: t('Status'), options: opts(LAB_STATUSES, t) }, { name: 'lab', label: t('Lab'), options: labs.map((l) => ({ value: l.id, label: nm(l, lang) })) }, { name: 'late', label: t('Late only'), options: [{ value: 'true', label: t('Late only') }] }]}
    totals={(x, n) => <><span>{t('Lab orders')} <b className="num">{n.toLocaleString('en-US')}</b></span><span>{t('At the lab now')} <b className="num">{x.at_lab}</b></span><span style={{ color: 'var(--danger)' }}>{t('Late')} <b className="num">{x.late}</b></span><span>{t('Lab cost')} <b className="num">{money(x.cost)}</b></span><span className="muted">EGP</span></>} /></>;
}
export function LabPage() { const { t } = useApp(); return <div className="page"><h1>{t('Lab Orders')}</h1><QrReceive /><LabOrders /></div>; }

// ---------- inventory
export function InventoryPage() {
  const { t, lang, branch, me, can } = useApp();
  const { tabs, tab, setTab } = useTabs([['Stock', true], ['Stock moves', true]]);
  const [move, setMove] = useState<any>(null), [edit, setEdit] = useState<any>(null), [key, setKey] = useState(0);
  const suppliers = useRows('associates', { f_kind: 'supplier' }), items = useRows(move ? 'items' : null, {}, [move?.kind]);
  const cats = ['Disposables', 'Anesthesia', 'Restorative', 'Endodontics', 'Impression', 'Prosthetic', 'Implant', 'Surgery', 'Sterilization', 'Hygiene', 'Orthodontics', 'Cosmetic'];
  const itemFields: FieldDef[] = [{ n: 'name', label: t('Name'), req: true }, { n: 'name_ar', label: t('Full name (Arabic)'), rtl: true }, { n: 'sku', label: t('Code') }, { n: 'category', label: t('Category'), type: 'select', options: opts(cats, t) }, { n: 'unit', label: t('Unit'), hint: 'box' },
    { n: 'min_qty', label: t('Reorder at'), type: 'number' }, { n: 'cost', label: `${t('Unit cost')} (EGP)`, type: 'number' }];
  const brOpts = me.branches.map((b: any) => ({ value: b.id, label: nm(b, lang) }));
  const moveFields: FieldDef[] = [{ n: 'item_id', label: t('Item'), type: 'select', req: true, options: items.map((i) => ({ value: i.id, label: `${nm(i, lang)} (${Number(i.qty)} ${i.unit})` })) }, { n: 'branch_id', label: t('Branch'), type: 'select', req: true, options: brOpts },
    { n: 'qty', label: t('Quantity'), type: 'number', req: true }, { n: 'unit_cost', label: `${t('Unit cost')} (EGP)`, type: 'number', show: () => move.kind === 'purchase' }, { n: 'associate_id', label: t('Supplier'), type: 'select', options: suppliers.map((s) => ({ value: s.id, label: nm(s, lang) })), show: () => move.kind === 'purchase' },
    { n: 'to_branch_id', label: t('To branch'), type: 'select', options: brOpts, show: () => move.kind === 'transfer' }, { n: 'direction', label: t('Direction'), type: 'select', options: [{ value: 'in', label: t('Add') }, { value: 'out', label: t('Remove') }], show: () => move.kind === 'adjustment' }, { n: 'note', label: t('Note'), full: true }];
  const stockCols: Col[] = [{ key: 'sku', label: t('Code') }, { key: 'name', label: t('Item'), render: (r) => nm(r, lang) }, { key: 'category', label: t('Category'), render: (r) => t(r.category ?? '') },
    { key: 'qty', label: t('In stock'), end: true, render: (r) => <b style={{ color: r.low ? 'var(--danger)' : undefined }}>{Number(r.qty)}</b> }, { key: 'unit', label: t('Unit') }, { key: 'min_qty', label: t('Reorder at'), end: true, render: (r) => Number(r.min_qty) },
    { key: 'low', label: t('Status'), render: (r) => r.low ? <span className="chip red">{t('Reorder now')}</span> : <span className="chip green">{t('OK')}</span> }, { key: 'cost', label: t('Unit cost'), end: true, render: (r) => money(r.cost) }, { key: 'value', label: t('Stock value'), end: true, render: (r) => money(r.value) }];
  const moveCols: Col[] = [{ key: 'moved_at', label: t('When'), render: (r) => <span className="num">{fmtDateTime(r.moved_at)}</span> }, { key: 'item', label: t('Item'), render: (r) => nm(r, lang, 'item') }, { key: 'kind', label: t('Type'), render: (r) => <span className={`chip ${r.kind === 'purchase' ? 'green' : r.kind === 'usage' ? 'amber' : ''}`}>{t(r.kind)}</span> },
    { key: 'qty', label: t('Quantity'), end: true, render: (r) => <b style={{ color: Number(r.qty) < 0 ? 'var(--danger)' : 'var(--ok)' }}>{Number(r.qty) > 0 ? '+' : ''}{Number(r.qty)}</b> }, { key: 'unit', label: t('Unit') }, { key: 'value', label: t('Value'), end: true, render: (r) => money(Math.abs(r.value)) },
    { key: 'supplier', label: t('Supplier') }, { key: 'patient', label: t('Patient') }, { key: 'branch', label: t('Branch'), render: (r) => nm(r, lang, 'branch') }, { key: 'user', label: t('User') }, { key: 'note', label: t('Note') }];
  const buttons = can('inventory.move') && <>{(['purchase', 'usage', 'transfer', 'adjustment'] as const).map((k) => <button key={k} className="btn" onClick={() => setMove({ kind: k, branch_id: branch || me.branches[0]?.id, direction: 'in' })}>{t(k)}</button>)}</>;
  return (
    <div className="page">
      <h1>{t('Inventory')}</h1><Tabs tabs={tabs} tab={tab} setTab={setTab} />
      {tab === 'Stock' && <DataList id="stock" endpoint="/api/inventory/stock" columns={stockCols} dateRange={false} extra={{ branch }} reloadKey={key} onRow={can('inventory.manage') ? setEdit : undefined} exportUrl={can('inventory.export') ? '/api/r/items/export.csv' : undefined}
        filters={[{ name: 'category', label: t('Category'), options: opts(cats, t) }, { name: 'low', label: t('Reorder now'), options: [{ value: 'true', label: t('Reorder now') }] }]}
        actions={<>{buttons}{can('inventory.manage') && <button className="btn primary" onClick={() => setEdit({ unit: 'piece', min_qty: 0, cost: 0 })}>+ {t('Item')}</button>}</>}
        totals={(x, n) => <><span>{t('Items')} <b className="num">{n}</b></span><span style={{ color: 'var(--danger)' }}>{t('Reorder now')} <b className="num">{x.low}</b></span><span>{t('Stock value')} <b className="num">{money(x.value)}</b></span><span className="muted">EGP</span></>} />}
      {tab === 'Stock moves' && <DataList id="stockmoves" endpoint="/api/inventory/moves" columns={moveCols} extra={{ branch }} reloadKey={key} actions={buttons} filters={[{ name: 'kind', label: t('Type'), options: opts(['opening', 'purchase', 'usage', 'transfer', 'adjustment'], t) }]}
        totals={(x) => <><span>{t('Purchases')} <b className="num">{money(x.purchases)}</b></span><span>{t('Used')} <b className="num">{money(x.usage)}</b></span><span className="muted">EGP</span></>} />}
      {edit && <FormModal title={`${t('Item')} · ${edit.id ? t('Edit') : t('New')}`} fields={itemFields} initial={edit} onClose={() => setEdit(null)} onSave={async (b) => { await api(edit.id ? `/api/r/items/${edit.id}` : '/api/r/items', { method: edit.id ? 'PATCH' : 'POST', body: b }); setEdit(null); setKey(key + 1); }}
        onDelete={edit.id ? async () => { await api(`/api/r/items/${edit.id}`, { method: 'DELETE' }); setEdit(null); setKey(key + 1); } : undefined} />}
      {move && <FormModal title={t(move.kind)} fields={moveFields} initial={move} onClose={() => setMove(null)} onSave={async (b) => { await api('/api/inventory/moves', { method: 'POST', body: { ...b, kind: move.kind } }); setMove(null); setKey(key + 1); }} />}
    </div>
  );
}

// ---------- associates: labs, suppliers, insurers, referring doctors, then staff attendance and salaries
function AssociateList({ kind }: { kind: string }) {
  const { t, lang, can } = useApp();
  const [open, setOpen] = useState<any>(null);
  const st = useLoad<any>(open ? `/api/associates/${open.id}/statement` : null);
  const fields: FieldDef[] = [{ n: 'name', label: t('Name'), req: true }, { n: 'name_ar', label: t('Full name (Arabic)'), rtl: true }, { n: 'phone', label: t('Phone') }, { n: 'contact', label: t('Contact person') }, { n: 'address', label: t('Address'), full: true }, { n: 'note', label: t('Note'), type: 'textarea' }];
  const cols: Col[] = [{ key: 'name', label: t('Name'), render: (r) => <b>{nm(r, lang)}</b> }, { key: 'phone', label: t('Phone'), render: (r) => <span className="num">{r.phone}</span> }, { key: 'contact', label: t('Contact person') },
    ...(kind === 'lab' ? [{ key: 'open_orders', label: t('At the lab now'), end: true }] as Col[] : []), ...(kind === 'insurance' ? [{ key: 'approvals', label: t('Approvals'), end: true }] as Col[] : []),
    ...(kind !== 'insurance' && kind !== 'doctor' ? [{ key: 'spent', label: t('Total billed'), end: true, render: (r: any) => money(r.spent) }, { key: 'owed', label: t('We owe'), end: true, render: (r: any) => <b style={{ color: Number(r.owed) > 0 ? 'var(--danger)' : undefined }}>{money(r.owed)}</b> }] as Col[] : []),
    { key: 'id', label: '', sortable: false, render: (r) => <button className="btn small" onClick={(e) => { e.stopPropagation(); setOpen(r); }}>{t('Statement')}</button> }];
  return <>
    <Crud id={`assoc-${kind}`} res="associates" formExtra={kind === 'lab' ? (row, reload) => <LabLinkExtra row={row} reload={reload} /> : kind === 'radiology' ? (row, reload) => <RadCentreCardExtra row={row} reload={reload} /> : undefined} noun={kind === 'lab' ? 'Lab' : kind === 'radiology' ? 'Radiology centre' : kind === 'supplier' ? 'Supplier' : kind === 'insurance' ? 'Insurance company' : 'Referring doctor'} columns={cols} fields={fields} manage={can('associates.manage')} extra={{ f_kind: kind }} defaults={{ kind }} dateRange={false}
      totals={kind === 'lab' || kind === 'supplier' ? (x) => <><span style={{ color: 'var(--danger)' }}>{t('We owe')} <b className="num">{money(x.owed)}</b></span><span className="muted">EGP</span></> : undefined} />
    {open && <Modal wide title={`${nm(open, lang)} · ${t('Statement')}`} onClose={() => setOpen(null)}>
      {!st.data ? <div className="muted">{t('Loading')}</div> : <div className="col">
        {st.data.expenses.length > 0 && <div className="tablewrap"><table className="data"><thead><tr><th>#</th><th>{t('Day')}</th><th>{t('Details')}</th><th className="end">{t('Amount')}</th><th className="end">{t('Paid')}</th><th className="end">{t('Remaining')}</th></tr></thead><tbody>{st.data.expenses.map((e: any) => <tr key={e.id}><td className="num">{e.number}</td><td className="num">{cairoDay(e.spent_on)}</td><td>{e.title}</td><td className="end num">{money(e.amount)}</td><td className="end num">{money(e.paid)}</td><td className="end num"><b>{money(e.remaining)}</b></td></tr>)}</tbody></table></div>}
        {st.data.lab_orders.length > 0 && <div className="tablewrap"><table className="data"><thead><tr><th>#</th><th>{t('Patient')}</th><th>{t('Lab item')}</th><th>{t('Status')}</th><th>{t('Due back')}</th><th className="end">{t('Lab cost')}</th></tr></thead><tbody>{st.data.lab_orders.slice(0, 40).map((l: any) => <tr key={l.id}><td className="num">{l.number}</td><td>{l.patient}</td><td>{l.item}</td><td><span className={`chip ${LAB_COLOR[l.status]}`}>{t(l.status)}</span></td><td className="num">{l.due_on ? cairoDay(l.due_on) : ''}</td><td className="end num">{money(l.cost)}</td></tr>)}</tbody></table></div>}
        {st.data.approvals.length > 0 && <div className="tablewrap"><table className="data"><thead><tr><th>#</th><th>{t('Patient')}</th><th>{t('Status')}</th><th className="end">{t('Requested')}</th><th className="end">{t('Approved')}</th></tr></thead><tbody>{st.data.approvals.slice(0, 40).map((x: any) => <tr key={x.id}><td className="num">{x.number}</td><td>{x.patient}</td><td><span className="chip">{t(x.status)}</span></td><td className="end num">{money(x.requested)}</td><td className="end num">{money(x.approved)}</td></tr>)}</tbody></table></div>}
        {!st.data.expenses.length && !st.data.lab_orders.length && !st.data.approvals.length && <div className="muted">{t('No rows')}</div>}
      </div>}
    </Modal>}
  </>;
}
function Salaries() {
  const { t, lang, can } = useApp();
  const [month, setMonth] = useState(cairoDay().slice(0, 7)), [edit, setEdit] = useState<any>(null), [pay, setPay] = useState<any>(null), [box, setBox] = useState(''), [err, setErr] = useState('');
  const { data, reload } = useLoad<any>(`/api/salaries?month=${month}`), boxes = useLoad<any[]>(pay ? '/api/treasury/boxes' : null);
  const run = async (fn: () => Promise<any>) => { try { await fn(); setErr(''); setEdit(null); setPay(null); reload(); } catch (e: any) { setErr(e.message); } };
  const total = (k: string) => (data?.rows ?? []).reduce((s: number, r: any) => s + Number(r[k]), 0);
  return (
    <div className="panel">
      <div className="totals"><label className="row muted">{t('Month')}<input className="input num" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></label><span>{t('Net salaries')} <b className="num">{money(total('net'))}</b></span><span>{t('Commission')} <b className="num">{money(total('commission'))}</b></span><span className="muted">EGP</span></div>
      <Err msg={err} />
      <div className="tablewrap"><table className="data"><thead><tr><th>{t('Name')}</th><th className="end">{t('Days present')}</th><th className="end">{t('Base salary')}</th><th className="end">{t('Work done')}</th><th className="end">%</th><th className="end">{t('Commission')}</th><th className="end">{t('Bonus')}</th><th className="end">{t('Deduction')}</th><th className="end">{t('Net')}</th><th></th></tr></thead>
        <tbody>{data?.rows.map((r: any) => <tr key={r.user_id}><td><b>{nm(r, lang)}</b></td><td className="end num">{r.days_present}</td><td className="end num">{money(r.base)}</td><td className="end num">{r.is_doctor ? money(r.work_done) : ''}</td><td className="end num">{Number(r.commission_pct) || ''}</td><td className="end num">{money(r.commission)}</td><td className="end num">{money(r.bonus)}</td><td className="end num">{money(r.deduction)}</td><td className="end num"><b>{money(r.net)}</b></td>
          <td>{r.paid_at ? <span className="chip green">{t('paid')}</span> : can('salaries.manage') && <span className="row" style={{ gap: 4 }}><button className="btn small" onClick={() => setEdit({ ...r })}>{t('Edit')}</button><button className="btn small primary" disabled={!(r.net > 0)} onClick={() => setPay(r)}>{t('Pay')}</button></span>}</td></tr>)}</tbody></table></div>
      {edit && <Modal title={`${nm(edit, lang)} · ${month}`} onClose={() => setEdit(null)}>
        <div className="grid2">{[['base', 'Base salary'], ['commission_pct', 'Commission percent'], ['bonus', 'Bonus'], ['deduction', 'Deduction']].map(([k, l]) => <Field key={k} label={t(l)}><input className="input num" type="number" min={0} value={edit[k]} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} /></Field>)}</div>
        <div className="row"><span className="grow" /><button className="btn" onClick={() => setEdit(null)}>{t('Cancel')}</button><button className="btn primary" onClick={() => run(async () => { await api(`/api/salaries/${edit.user_id}/profile`, { method: 'PUT', body: { base: Number(edit.base), commission_pct: Number(edit.commission_pct) } }); await api(`/api/salaries/${edit.user_id}/${month}`, { method: 'PUT', body: { bonus: Number(edit.bonus), deduction: Number(edit.deduction) } }); })}>{t('Save')}</button></div>
      </Modal>}
      {pay && <Modal title={`${t('Pay')} · ${nm(pay, lang)} · ${money(pay.net)} EGP`} onClose={() => setPay(null)}>
        <Field label={t('Pay from')}><select className="input" value={box} onChange={(e) => setBox(e.target.value)}><option value="">·</option>{boxes.data?.map((b) => <option key={b.id} value={b.id}>{nm(b, lang)} · {nm(b, lang, 'branch')} · {money(b.balance)}</option>)}</select></Field>
        <div className="banner warn">{t('Paying writes an expense and takes the money out of the box. The numbers of this month are then frozen.')}</div>
        <div className="row"><span className="grow" /><button className="btn" onClick={() => setPay(null)}>{t('Cancel')}</button><button className="btn primary" disabled={!box} onClick={() => run(() => api(`/api/salaries/${pay.user_id}/${month}/pay`, { method: 'POST', body: { treasury_id: box } }))}>{t('Pay')}</button></div>
      </Modal>}
    </div>
  );
}
export function AssociatesPage() {
  const { t, lang, branch, lookups, can, me } = useApp();
  // the tabs that hold a link to a lab, a centre or a faculty are a clinic's; the list on the server (core/orgtypes.ts) says which type gets which tab
  const rules = useOrgRules(me.org?.id), typeOk = (tab: string) => tabsFor(rules, 'associates', [tab]).length > 0;
  const { tabs, tab, setTab } = useTabs(([['Labs', can('associates.view')], ['Suppliers', can('associates.view')], ['Insurance companies', can('associates.view')], ['Referring doctors', can('associates.view')], ['Attendance', can('attendance.view')], ['Salaries', can('salaries.view')], ['Radiology centres', can('associates.view')], ['Teaching faculties', can('associates.view') || can('faculty.refer')]] as [string, boolean][]).map(([x, ok]) => [x, ok && typeOk(x)] as [string, boolean]));   // new tabs go last so the others keep their place
  return (
    <div className="page">
      <h1>{t('Associates')}</h1><Tabs tabs={tabs} tab={tab} setTab={setTab} />
      {tab === 'Labs' && <AssociateList key="lab" kind="lab" />}{tab === 'Suppliers' && <AssociateList key="supplier" kind="supplier" />}{tab === 'Insurance companies' && <AssociateList key="insurance" kind="insurance" />}{tab === 'Referring doctors' && <AssociateList key="doctor" kind="doctor" />}{tab === 'Radiology centres' && <AssociateList key="radiology" kind="radiology" />}{tab === 'Teaching faculties' && <FacultyPartnersTab />}
      {tab === 'Attendance' && <DataList id="attendance" endpoint="/api/attendance" extra={{ branch }} filters={[{ name: 'user', label: t('User'), options: lookups.staff.map((s: any) => ({ value: s.id, label: s.name })) }]}
        columns={[{ key: 'user', label: t('Name'), render: (r) => nm(r, lang, 'user') }, { key: 'clock_in', label: t('Clock in'), render: (r) => <span className="num">{fmtDateTime(r.clock_in)}</span> }, { key: 'clock_out', label: t('Clock out'), render: (r) => r.clock_out ? <span className="num">{fmtDateTime(r.clock_out)}</span> : <span className="chip green">{t('At work')}</span> }, { key: 'hours', label: t('Hours'), end: true }, { key: 'branch', label: t('Branch'), render: (r) => nm(r, lang, 'branch') }]}
        totals={(x, n) => <><span>{t('Days')} <b className="num">{n}</b></span><span>{t('Hours')} <b className="num">{Number(x.hours).toLocaleString('en-US')}</b></span></>} />}
      {tab === 'Salaries' && <Salaries />}
      {!tabs.length && <div className="banner warn">{t('Missing permission')}</div>}
    </div>
  );
}
