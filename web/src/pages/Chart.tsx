import { useEffect, useMemo, useState } from 'react';
import { MsgState } from './Messaging';
import { useNavigate } from 'react-router-dom';
import { api, money, nm, useApp, useLoad } from '../lib';
import { Err, Modal } from '../ui/bits';
import { Mark, STATUS_COLOR, ToothChart } from './ToothChart';
import { InvoiceModal } from './Money';
import { ApprovalsTab } from './Money2';
import { EncountersTab, FormsTab, PrescriptionsPanel, Quotation } from './Clinical';
import { LabOrders } from './Ops';
import { DataList } from '../ui/DataList';
import { fmtDateTime } from '../lib';

const SUBTABS: [string, string][] = [['Treatment list', 'chart.view'], ['Prescriptions', 'prescriptions.view'], ['Notes', 'encounters.view'], ['Lab Orders', 'lab.view'], ['Insurance approvals', 'insurance.view'], ['Inventory usage', 'inventory.view'], ['Reminders', 'messages.send'], ['Quotations', 'chart.view'], ['Forms', 'medical.view']];
const short = (c: string) => ({ Restoration: 'R', Endo: 'E', Crown: 'C', Prosthesis: 'P', Implantation: 'I', Perio: 'Pe', Cosmetics: 'Co', Surgery: 'S', Orthodontics: 'O', Diagnosis: 'D', Pedo: 'K', 'Old work': 'W' } as Record<string, string>)[c] ?? '?';

export function ChartTab({ patientId, onMoneyChange }: { patientId: string; onMoneyChange: () => void }) {
  const { t, lang, lookups, can } = useApp();
  const nav = useNavigate();
  const chart = useLoad<any>(`/api/patients/${patientId}/chart`), cat = useLoad<any>('/api/catalog');
  const [mode, setMode] = useState<'Procedures' | 'Conditions'>('Procedures'), [category, setCategory] = useState('Restoration'), [procId, setProcId] = useState(''), [condId, setCondId] = useState('');
  const [status, setStatus] = useState('planned'), [doctor, setDoctor] = useState(''), [priceList, setPriceList] = useState(''), [dentition, setDentition] = useState<'adult' | 'child'>('adult');
  const [selected, setSelected] = useState<number | null>(null), [picked, setPicked] = useState<Record<number, string[]>>({}), [err, setErr] = useState(''), [find, setFind] = useState(''), [invoicing, setInvoicing] = useState(false), [sub, setSub] = useState('Treatment list');
  const c = chart.data, k = cat.data;
  useEffect(() => { if (c) { setDentition(c.age != null && c.age < 12 ? 'child' : 'adult'); if (c.visit_doctor_id) setDoctor(c.visit_doctor_id); } }, [c?.age, c?.visit_doctor_id]);
  useEffect(() => { if (k && !priceList) setPriceList((k.priceLists.find((p: any) => p.name === c?.price_list) ?? k.priceLists[0])?.id ?? ''); }, [k, c?.price_list]);
  const proc = k?.procedures.find((p: any) => p.id === procId), cond = k?.conditions.find((x: any) => x.id === condId);
  const canEdit = can('chart.edit') && !!c?.clinical_entry_allowed;
  const armed = canEdit && (mode === 'Procedures' ? !!proc : !!cond);
  const needsSurfaces = mode === 'Procedures' ? proc?.scope === 'surface' : cond?.glyph === 'fill';
  const marks: Mark[] = useMemo(() => !c ? [] : [
    ...c.operations.map((o: any) => ({ id: o.id, tooth: o.tooth, surfaces: o.surfaces, glyph: o.glyph, color: o.category === 'Old work' ? STATUS_COLOR.old : STATUS_COLOR[o.status], dashed: o.status === 'planned', label: short(o.category), title: `${o.procedure} · ${o.status}` })),
    ...c.conditions.map((x: any) => ({ id: x.id, tooth: x.tooth, surfaces: x.surfaces, glyph: x.glyph, color: STATUS_COLOR.condition, dashed: false, label: x.name[0], title: x.name })),
  ], [c]);
  const price = (p: any) => Number(p.prices?.[priceList] ?? p.price);
  const run = async (fn: () => Promise<any>) => { try { await fn(); setErr(''); setPicked({}); chart.reload(); } catch (e: any) { setErr(e.message); } };
  const add = (teeth: { tooth: number; surfaces?: string[] }[]) => run(() => mode === 'Procedures'
    ? api(`/api/patients/${patientId}/operations`, { method: 'POST', body: { procedure_id: procId, teeth, status, doctor_id: doctor || null, price_list_id: priceList || null } })
    : Promise.all(teeth.map((x) => api(`/api/patients/${patientId}/conditions`, { method: 'POST', body: { condition_id: condId, tooth: x.tooth, surfaces: x.surfaces ?? [] } }))));
  const onTooth = (tooth: number) => { if (armed && !needsSurfaces) add([{ tooth }]); else setSelected(selected === tooth ? null : tooth); };
  const onSurface = (tooth: number, s: string) => { if (!armed || !needsSurfaces) { setSelected(tooth); return; } const cur = picked[tooth] ?? [], next = cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]; const all = { ...picked, [tooth]: next }; if (!next.length) delete all[tooth]; setPicked(all); };
  const pickedList = Object.entries(picked).map(([tooth, surfaces]) => ({ tooth: Number(tooth), surfaces }));
  if (chart.error) return <Err msg={chart.error} />;
  if (!c || !k) return <div className="muted">{t('Loading')}</div>;
  const ops = c.operations.filter((o: any) => selected == null || o.tooth === selected);
  const ready = c.operations.filter((o: any) => o.status === 'completed' && !o.invoice_id && Number(o.net) > 0);
  const sum = (xs: any[]) => xs.reduce((s, o) => s + Number(o.net), 0);
  const list = k.procedures.filter((p: any) => (find ? `${p.code} ${p.name} ${p.name_ar}`.toLowerCase().includes(find.toLowerCase()) : p.category === category));
  return (
    <div className="col">
      {!c.clinical_entry_allowed && <div className="banner warn" role="status">{t('Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.')}</div>}
      <Err msg={err} />
      <div className="chartgrid">
        <div className="panel pad col" style={{ gap: 10 }}>
          <div className="row">
            <div className="filterchips">{(['Procedures', 'Conditions'] as const).map((m) => <button key={m} aria-pressed={mode === m} onClick={() => { setMode(m); setPicked({}); }}>{t(m)}</button>)}</div>
            <span className="grow" />
            <div className="filterchips">{(['adult', 'child'] as const).map((d) => <button key={d} aria-pressed={dentition === d} onClick={() => setDentition(d)}>{t(d === 'adult' ? 'Adult teeth' : 'Child teeth')}</button>)}</div>
          </div>
          {mode === 'Procedures' ? <>
            <div className="grid2">
              <label className="field">{t('Doctor')}<select className="input" value={doctor} onChange={(e) => setDoctor(e.target.value)} disabled={!canEdit}><option value="">·</option>{lookups.doctors.map((d: any) => <option key={d.id} value={d.id}>{nm(d, lang)}</option>)}</select></label>
              <label className="field">{t('Price list')}<select className="input" value={priceList} onChange={(e) => setPriceList(e.target.value)} disabled={!canEdit}>{k.priceLists.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            </div>
            <div className="filterchips" role="group" aria-label={t('Status')}>{['planned', 'in_progress', 'completed'].map((s) => <button key={s} aria-pressed={status === s} onClick={() => setStatus(s)} style={{ borderColor: status === s ? STATUS_COLOR[s] : undefined, color: status === s ? STATUS_COLOR[s] : undefined, background: status === s ? '#fff' : undefined }}>● {t(s)}</button>)}</div>
            <input className="input" placeholder={t('Search')} aria-label={t('Search')} value={find} onChange={(e) => setFind(e.target.value)} />
            {!find && <div className="filterchips">{k.categories.map((x: string) => <button key={x} aria-pressed={category === x} onClick={() => setCategory(x)}>{t(x)}</button>)}</div>}
            <div className="proclist">{list.map((p: any) => <button key={p.id} aria-pressed={procId === p.id} disabled={!canEdit} onClick={() => { setProcId(procId === p.id ? '' : p.id); setPicked({}); }}><span className="num muted">{p.code}</span><span className="grow">{nm(p, lang)}</span><span className="num">{money(price(p))}</span></button>)}</div>
          </> : <div className="proclist">{k.conditions.map((x: any) => <button key={x.id} aria-pressed={condId === x.id} disabled={!canEdit} onClick={() => { setCondId(condId === x.id ? '' : x.id); setPicked({}); }}><span className="grow">{nm(x, lang)}</span></button>)}</div>}
        </div>
        <div className="panel pad col" style={{ gap: 8 }}>
          <div className="row" style={{ minHeight: 36 }}>
            {armed ? <><span className="chip teal">{mode === 'Procedures' ? nm(proc, lang) : nm(cond, lang)}</span><span className="muted">{t(needsSurfaces ? 'Click the surfaces, then press Add' : mode === 'Procedures' && proc.scope === 'mouth' ? 'This procedure covers the whole mouth' : 'Click a tooth to add it')}</span></>
              : <span className="muted">{canEdit ? t('Pick a procedure, then click a tooth') : t('Click a tooth to see its history')}</span>}
            <span className="grow" />
            {armed && mode === 'Procedures' && proc.scope === 'mouth' && <button className="btn primary" onClick={() => add([])}>{t('Add')}</button>}
            {armed && needsSurfaces && <button className="btn primary" disabled={!pickedList.length} onClick={() => add(pickedList)}>{t('Add')} <span className="num">{pickedList.length || ''}</span></button>}
            {selected != null && <button className="btn small" onClick={() => setSelected(null)}>{t('Tooth')} {selected} ×</button>}
          </div>
          <ToothChart dentition={dentition} marks={marks} selected={selected} picked={picked} armed={armed} onTooth={onTooth} onSurface={onSurface} />
          <div className="row legend">{[['planned', 'planned'], ['in_progress', 'in_progress'], ['completed', 'completed'], ['old', 'Old work'], ['condition', 'Condition']].map(([key, label]) => <span key={key}><i style={{ background: STATUS_COLOR[key] }} />{t(label)}</span>)}<span className="grow" /><span className="muted">{t('Screen left is the patient\'s right')}</span></div>
          {c.conditions.filter((x: any) => selected == null || x.tooth === selected).length > 0 && <div className="row">{c.conditions.filter((x: any) => selected == null || x.tooth === selected).map((x: any) => <span key={x.id} className="chip red"><span className="num">{x.tooth}</span>&nbsp;{nm(x, lang)}{x.surfaces.length ? ` ${x.surfaces.join('')}` : ''}{canEdit && <button className="btn ghost small" style={{ height: 18, padding: '0 4px' }} aria-label={t('Delete')} onClick={() => run(() => api(`/api/tooth-conditions/${x.id}`, { method: 'DELETE' }))}>×</button>}</span>)}</div>}
        </div>
      </div>
      <div className="tabs" role="tablist">{SUBTABS.filter(([, perm]) => can(perm)).map(([name]) => <button key={name} role="tab" aria-selected={sub === name} onClick={() => setSub(name)}>{t(name)}</button>)}</div>
      {sub === 'Prescriptions' && <PrescriptionsPanel patientId={patientId} allowed={!!c.clinical_entry_allowed} />}
      {sub === 'Notes' && <EncountersTab patientId={patientId} allowed={!!c.clinical_entry_allowed} />}
      {sub === 'Lab Orders' && <LabOrders patientId={patientId} />}
      {sub === 'Insurance approvals' && <ApprovalsTab patientId={patientId} />}
      {sub === 'Inventory usage' && <DataList id="usage-patient" endpoint="/api/inventory/moves" dateRange={false} extra={{ f_patient: patientId }} columns={[{ key: 'moved_at', label: t('When'), render: (r) => <span className="num">{fmtDateTime(r.moved_at)}</span> }, { key: 'item', label: t('Item'), render: (r) => nm(r, lang, 'item') }, { key: 'qty', label: t('Quantity'), end: true, render: (r) => Math.abs(Number(r.qty)) }, { key: 'unit', label: t('Unit') }, { key: 'user', label: t('User') }, { key: 'note', label: t('Note') }]} />}
      {sub === 'Reminders' && <DataList id="msg-patient" endpoint="/api/messages/log" dateRange={false} extra={{ f_patient: patientId }} columns={[{ key: 'sent_at', label: t('When'), render: (r) => <span className="num">{fmtDateTime(r.sent_at)}</span> }, { key: 'channel', label: t('Channel'), render: (r) => <span className="chip">{t(r.channel)}</span> }, { key: 'body', label: t('Message'), render: (r) => <span dir="auto" style={{ whiteSpace: 'normal' }}>{r.body}</span> }, { key: 'state', label: t('Status'), sortable: false, render: (r) => <MsgState row={r} /> }, { key: 'user', label: t('User') }]} />}
      {sub === 'Quotations' && <Quotation operations={c.operations} patientName={c.patient_name ?? ''} fileNo={c.file_no ?? ''} />}
      {sub === 'Forms' && <FormsTab patientId={patientId} kind="medical" allowed={!!c.clinical_entry_allowed} />}
      {sub === 'Treatment list' && <div className="panel">
        <div className="totals"><span>{t('planned')} <b className="num">{money(sum(c.operations.filter((o: any) => o.status === 'planned')))}</b></span><span>{t('in_progress')} <b className="num">{money(sum(c.operations.filter((o: any) => o.status === 'in_progress')))}</b></span>
          <span style={{ color: 'var(--ok)' }}>{t('Completed, not invoiced')} <b className="num">{money(sum(ready))}</b></span><span className="muted">EGP</span><span className="grow" />
          {can('invoices.create') && <button className="btn primary" disabled={!ready.length} onClick={() => setInvoicing(true)}>{t('Create invoice')} <span className="num">({ready.length})</span></button>}</div>
        <div className="tablewrap"><table className="data"><thead><tr><th>{t('Tooth')}</th><th>{t('Procedure')}</th><th>{t('Category')}</th><th>{t('Doctor')}</th><th>{t('Status')}</th><th className="end">{t('Price')}</th><th className="end">{t('Discount')}</th><th className="end">{t('Net')}</th><th>{t('Invoice')}</th><th></th></tr></thead>
          <tbody>{ops.map((o: any) => { const locked = !canEdit || !!o.invoice_id; return (
            <tr key={o.id}><td className="num"><b>{o.tooth ?? '·'}</b> {o.surfaces.join('')}</td><td><span className="num muted">{o.code}</span> {nm(o, lang, 'procedure')}</td><td>{t(o.category)}</td><td>{nm(o, lang, 'doctor')}</td>
              <td>{locked ? <span className="chip" style={{ color: STATUS_COLOR[o.status] }}>{t(o.status)}</span> : <select className="input" style={{ height: 28, color: STATUS_COLOR[o.status], fontWeight: 600 }} aria-label={t('Status')} value={o.status} onChange={(e) => run(() => api(`/api/operations/${o.id}`, { method: 'PATCH', body: { status: e.target.value } }))}>{['planned', 'in_progress', 'completed'].map((s) => <option key={s} value={s}>{t(s)}</option>)}</select>}</td>
              <td className="end num">{money(o.price)}</td>
              <td className="end num">{!locked && can('chart.price') ? <input className="input num" style={{ height: 28, width: 76, textAlign: 'end' }} aria-label={t('Discount')} defaultValue={Number(o.discount)} onBlur={(e) => Number(e.target.value) !== Number(o.discount) && run(() => api(`/api/operations/${o.id}`, { method: 'PATCH', body: { discount: Number(e.target.value) || 0 } }))} /> : money(o.discount)}</td>
              <td className="end num"><b>{money(o.net)}</b></td><td>{o.invoice_id ? <button className="btn ghost small num" onClick={() => nav(`/invoices/${o.invoice_id}`)}>#{o.invoice_number}</button> : ''}</td>
              <td>{!locked && <button className="btn ghost small danger" aria-label={t('Delete')} onClick={() => run(() => api(`/api/operations/${o.id}`, { method: 'DELETE' }))}>×</button>}</td></tr>); })}
            {!ops.length && <tr><td colSpan={10} className="muted">{t('No rows')}</td></tr>}</tbody></table></div>
      </div>}
      {invoicing && <InvoiceModal patientId={patientId} ops={ready} onClose={() => setInvoicing(false)} onDone={(id) => { setInvoicing(false); onMoneyChange(); nav(`/invoices/${id}`); }} />}
    </div>
  );
}
