import { PatientHubBar } from './Hub2';
import { PatientMessaging } from './Messaging';
import { PatientAutoBits } from './AutoMsg';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { takeFocus } from '../tour';
import { api, cairoDay, fmtDateTime, hm, money, nm, useApp, useLoad } from '../lib';
import { Col, DataList } from '../ui/DataList';
import { ChartTab } from './Chart';
import { EncountersTab, FormsTab, PerioTab, TimelineTab } from './Clinical';
import { ImagingTab } from './Imaging';
import { PatientMoney, Qr } from './Money';
import { Err, Field, Modal, StatusChip } from '../ui/bits';

const REFERRALS = ['WhatsApp inquiry', 'Google Ads', 'Facebook', 'Patient referral', 'Doctor referral', 'Walk in', 'Insurance', 'Corporate'];

export function PatientsList() {
  const { t, lang, branch, lookups, can } = useApp();
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  const cols: Col[] = [
    { key: 'name', label: t('Name'), render: (r) => <b>{r.name}{r.medical_alert && <span className="alert med" style={{ marginInlineStart: 6, height: 18, minWidth: 18 }} role="img" aria-label={t('Medical alert')} title={r.medical_alert}>!</span>}</b> },
    { key: 'file_no', label: t('File no.'), end: true }, { key: 'phone', label: t('Phone'), render: (r) => <span className="num">{r.phone}</span> }, { key: 'age', label: t('Age'), end: true },
    ...(can('patients.view_balance') ? [{ key: 'total_paid', label: t('Total payments'), end: true, render: (r: any) => money(r.total_paid) }, { key: 'balance', label: t('Balance'), end: true, render: (r: any) => <span style={{ color: Number(r.balance) > 0 ? 'var(--danger)' : undefined, fontWeight: Number(r.balance) > 0 ? 600 : 400 }}>{money(r.balance)}</span> }] : []),
    { key: 'branch', label: t('Branch'), render: (r) => nm(r, lang, 'branch') }, { key: 'doctor', label: t('Doctor'), render: (r) => nm(r, lang, 'doctor') }, { key: 'referral', label: t('Referral'), render: (r) => (r.referral ? t(r.referral) : '') }, { key: 'insurance_company', label: t('Insurance') },
    { key: 'tags', label: t('Tags'), sortable: false, render: (r) => r.tags?.map((x: string) => <span key={x} className="chip teal" style={{ marginInlineEnd: 4 }}>{x}</span>) },
    { key: 'created_at', label: t('Created'), render: (r) => <span className="num">{cairoDay(r.created_at)}</span> }, { key: 'updated_at', label: t('Updated'), hidden: true, render: (r) => <span className="num">{cairoDay(r.updated_at)}</span> },
  ];
  return (
    <div className="page">
      <div className="row"><h1 className="grow">{t('Patients')}</h1>{can('patients.create') && <button className="btn primary" onClick={() => setCreating(true)}>+ {t('New patient')}</button>}</div>
      <DataList id="patients" endpoint="/api/patients" columns={cols} extra={{ branch }} exportUrl={can('patients.export') ? '/api/patients/export.csv' : undefined} onRow={(r) => nav(`/patients/${r.id}`)}
        filters={[
          { name: 'doctor', label: t('Doctor'), options: lookups.doctors.map((d: any) => ({ value: d.id, label: nm(d, lang) })) },
          { name: 'referral', label: t('Referral'), options: REFERRALS.map((x) => ({ value: x, label: t(x) })) },
          { name: 'insurance_company', label: t('Insurance'), options: ['Nile Care', 'Delta Health', 'Pyramid Assurance'].map((x) => ({ value: x, label: x })) },
          { name: 'tag', label: t('Tags'), options: ['VIP', 'Recall'].map((x) => ({ value: x, label: x })) },
          { name: 'created_by', label: t('User'), options: lookups.staff.map((s: any) => ({ value: s.id, label: s.name })) },
          ...(can('patients.view_balance') ? [{ name: 'has_balance', label: t('Has balance'), options: [{ value: '1', label: t('Yes') }] }] : []),
        ]}
        totals={can('patients.view_balance') ? (x, total) => <><span>{t('Patients')} <b className="num">{total.toLocaleString('en-US')}</b></span><span style={{ color: 'var(--ok)' }}>{t('Total payments')} <b className="num">{money(x.total_paid)}</b></span><span style={{ color: 'var(--danger)' }}>{t('Balance')} <b className="num">{money(x.balance)}</b></span><span className="muted">EGP</span></> : (_x, total) => <span>{t('Patients')} <b className="num">{total.toLocaleString('en-US')}</b></span>} />
      {creating && <PatientForm onClose={() => setCreating(false)} onSaved={(id) => nav(`/patients/${id}`)} />}
    </div>
  );
}

export function PatientForm({ patient, onClose, onSaved }: { patient?: any; onClose: () => void; onSaved: (id: string) => void }) {
  const { t, lang, me, branch, lookups } = useApp();
  const [f, setF] = useState<any>(patient ? { ...patient, birth_date: patient.birth_date ? cairoDay(patient.birth_date) : '', tags: (patient.tags ?? []).join(', ') } : { branch_id: branch || me.branches[0]?.id, full_name: '', phone: '+20', gender: '', tags: '' });
  const [err, setErr] = useState(''), [matches, setMatches] = useState<any[] | null>(null), [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const inp = (k: string, label: string, props: any = {}) => <Field label={label}><input className="input" value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} {...props} /></Field>;
  const save = async (extra: any = {}) => {
    setBusy(true); setErr('');
    try {
      const body = { ...f, phone: f.phone === '+20' ? '' : f.phone, tags: String(f.tags ?? '').split(',').map((x: string) => x.trim()).filter(Boolean), ...extra };
      if (patient) { await api(`/api/patients/${patient.id}`, { method: 'PATCH', body }); onSaved(patient.id); return; }
      const r = await api('/api/patients', { method: 'POST', body });
      if (r.needs_confirmation) setMatches(r.matches); else onSaved(r.id);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal wide title={patient ? `${t('Edit')}: ${patient.full_name}` : t('New patient')} onClose={onClose}>
      <div className="grid3">
        {inp('full_name', t('Full name (Arabic)'), { dir: 'rtl', autoFocus: true, required: true })}{inp('full_name_en', t('Full name (English)'), { dir: 'ltr' })}{inp('phone', t('Phone'), { dir: 'ltr', inputMode: 'tel', placeholder: '+201001234567' })}
        {inp('phone2', t('Second phone'), { dir: 'ltr', inputMode: 'tel' })}{inp('birth_date', t('Birth date'), { type: 'date' })}
        <Field label={t('Gender')}><select className="input" value={f.gender ?? ''} onChange={(e) => set('gender', e.target.value)}><option value=""></option><option value="male">{t('male')}</option><option value="female">{t('female')}</option></select></Field>
        {!patient && inp('national_id', t('National ID'), { dir: 'ltr', inputMode: 'numeric' })}
        {!patient && <Field label={t('Branch')}><select className="input" value={f.branch_id} onChange={(e) => set('branch_id', e.target.value)}>{me.branches.map((b) => <option key={b.id} value={b.id}>{nm(b, lang)}</option>)}</select></Field>}
        <Field label={t('Assigned doctor')}><select className="input" value={f.assigned_doctor_id ?? ''} onChange={(e) => set('assigned_doctor_id', e.target.value)}><option value=""></option>{lookups.doctors.map((d: any) => <option key={d.id} value={d.id}>{nm(d, lang)}</option>)}</select></Field>
        {inp('title', t('Title'))}{inp('marital_status', t('Marital status'))}{inp('email', t('Email'), { dir: 'ltr', type: 'email' })}
        <Field label={t('Referral')}><select className="input" value={f.referral ?? ''} onChange={(e) => set('referral', e.target.value)}><option value=""></option>{REFERRALS.map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field>
        {inp('insurance_company', t('Insurance'))}{inp('tags', t('Tags'), { placeholder: t('VIP, Recall') })}{inp('medical_alert', t('Medical alert'))}
      </div>
      {inp('address', t('Address'))}
      <Field label={t('Notes')}><textarea className="input" rows={2} value={f.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      {matches && <div className="banner warn"><b>{t('Possible duplicates')}</b>
        {matches.map((m) => <div key={m.person_id} className="row" style={{ marginTop: 6 }}><span className="grow">{m.full_name} · <span className="num">{m.phone}</span>{m.file_no ? <> · #{m.file_no}</> : null} · {m.reason}</span>{m.patient_id && <button className="btn small" onClick={() => onSaved(m.patient_id)}>{t('Open file')}</button>}</div>)}
        <button className="btn" style={{ marginTop: 8 }} onClick={() => save({ confirm_new: true })}>{t('Create anyway')}</button></div>}
      <Err msg={err} />
      <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={busy || !f.full_name?.trim()} onClick={() => save()}>{t('Save')}</button></div>
    </Modal>
  );
}

const TABS: [string, number][] = [['Profile', 1], ['Medical', 3], ['Clinical', 3], ['Chart', 2], ['Perio', 3], ['Xrays', 3], ['Gallery', 3], ['Operations', 2], ['Invoices', 2], ['Payments', 2], ['Encounters', 3], ['Timeline', 3]];

export function PatientFile() {
  const { id } = useParams();
  const { t, can, lang } = useApp();
  const nav = useNavigate();
  const { data: p, error, reload } = useLoad<any>(`/api/patients/${id}`);
  const [tab, setTab] = useState('Profile'), [editing, setEditing] = useState(false), [err, setErr] = useState(''), [qr, setQr] = useState(false), [mk, setMk] = useState(0);
  // the demo tour opens a tab of the file (tour.ts); a normal visit has nothing to take and starts on the profile
  const loc = useLocation(); useEffect(() => { const f = takeFocus('patientTab'); if (f) setTab(f); }, [id, loc.search]);
  const moneyChanged = () => { setMk((x) => x + 1); reload(); };
  if (error) return <div className="page"><Err msg={error} /></div>;
  if (!p) return <div className="page muted">{t('Loading')}</div>;
  const wa = p.phone ? `https://wa.me/${p.phone.replace('+', '')}` : '';
  const del = async () => { try { await api(`/api/patients/${id}`, { method: 'DELETE' }); nav('/patients'); } catch (e: any) { setErr(e.message); } };
  const KV = ({ k, v, ltr }: { k: string; v: any; ltr?: boolean }) => <div><span>{t(k)}</span><b className={ltr ? 'num' : ''}>{v || <span className="muted">·</span>}</b></div>;
  return (
    <div className="page">
      <div className="row">
        <div className="grow"><h1>{p.full_name} {p.medical_alert && <span className="chip red">{t('Medical alert')}: {p.medical_alert}</span>}</h1>
          <div className="muted"><span className="num">#{p.file_no}</span> · {nm(p, lang, 'branch_name')} · {p.age != null ? <span className="num">{p.age} {t('years')}</span> : null} · {p.gender ? t(p.gender) : ''}</div></div>
        {p.phone && <a className="btn" href={`sms:${p.phone}`}>{t('Send SMS')}</a>}{p.phone && <a className="btn" href={wa} target="_blank" rel="noreferrer">{t('WhatsApp')}</a>}
        <button className="btn" onClick={() => setQr(true)}>{t('QR')}</button>
        {can('patients.edit') && <button className="btn primary" onClick={() => setEditing(true)}>{t('Edit')}</button>}
        {can('patients.delete') && <button className="btn danger" onClick={del}>{t('Delete')}</button>}
      </div>
      <div className={`banner ${p.clinical_entry_allowed ? 'ok' : 'warn'}`} role="status">{t(p.clinical_entry_allowed ? 'Clinical entry is open: the patient is checked in.' : 'Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.')}</div>
      <Err msg={err} />
      {p && <PatientHubBar patient={{ id: p.id, phone: p.phone, no_marketing: p.no_marketing }} reload={reload} />}
      {p && <PatientMessaging patientId={p.id} />}{p && <PatientAutoBits patientId={p.id} />}
       <div className="tabs" role="tablist">{TABS.map(([name, phase]) => <button key={name} role="tab" aria-selected={tab === name} disabled={phase > 9} title={phase > 9 ? `${t('Phase')} ${phase}` : undefined} onClick={() => setTab(name)}>{t(name)}{phase > 9 ? <span className="muted" style={{ fontSize: 11 }}> · {phase}</span> : null}</button>)}</div>
      {tab === 'Profile' && <>
      <div className="panel pad col">
        <div className="kv">
          <KV k="Name" v={p.full_name} /><KV k="Full name (English)" v={p.full_name_en} /><KV k="File no." v={p.file_no} ltr /><KV k="Phone" v={p.phone} ltr /><KV k="Second phone" v={p.phone2} ltr /><KV k="Age" v={p.age} ltr />
          <KV k="Birth date" v={p.birth_date ? cairoDay(p.birth_date) : ''} ltr /><KV k="Title" v={p.title} /><KV k="Gender" v={p.gender ? t(p.gender) : ''} /><KV k="Marital status" v={p.marital_status} /><KV k="Assigned doctor" v={nm(p, lang, 'doctor_name')} />
          <KV k="Country" v={p.country} /><KV k="Nationality" v={p.nationality} /><KV k="National ID" v={p.has_national_id ? '••••••••••••••' : ''} ltr /><KV k="Email" v={p.email} ltr /><KV k="Address" v={p.address} />
          <KV k="Price list" v={p.price_list} /><KV k="Referral" v={[p.referral && t(p.referral), p.referral_subtype].filter(Boolean).join(' · ')} /><KV k="Insurance" v={p.insurance_company} /><KV k="Lead stage" v={p.lead_stage} />
          <KV k="Tags" v={p.tags?.length ? p.tags.map((x: string) => <span key={x} className="chip teal" style={{ marginInlineEnd: 4 }}>{x}</span>) : ''} />
          {'balance' in p && <><KV k="Total payments" v={money(p.total_paid)} ltr /><KV k="Balance" v={<span style={{ color: Number(p.balance) > 0 ? 'var(--danger)' : undefined }}>{money(p.balance)}</span>} ltr /></>}
          <KV k="Created" v={`${fmtDateTime(p.created_at)}${p.created_by_name ? ' · ' + p.created_by_name : ''}`} ltr /><KV k="Updated" v={fmtDateTime(p.updated_at)} ltr />
        </div>
        {p.notes && <div><span className="muted" style={{ fontSize: 12 }}>{t('Notes')}</span><div>{p.notes}</div></div>}
        <h3>{t('Recent appointments')}</h3>
        <div className="tablewrap"><table className="data"><tbody>{p.appointments.map((a: any) => <tr key={a.id}><td className="num">{cairoDay(a.starts_at)}</td><td className="num">{hm(a.starts_at)}</td><td>{a.doctor}</td><td>{a.visit_type}</td><td><StatusChip status={a.status} /></td></tr>)}
          {!p.appointments.length && <tr><td className="muted">{t('No appointments')}</td></tr>}</tbody></table></div>
      </div>
      </>}
      {tab === 'Chart' && (can('chart.view') ? <ChartTab patientId={id!} onMoneyChange={moneyChanged} /> : <div className="banner warn">{t('Missing permission')}</div>)}
      {tab === 'Medical' && (can('medical.view') ? <FormsTab patientId={id!} kind="medical" allowed={p.clinical_entry_allowed} onSaved={reload} /> : <div className="banner warn">{t('Missing permission')}</div>)}
      {tab === 'Clinical' && (can('medical.view') ? <FormsTab patientId={id!} kind="clinical" allowed={p.clinical_entry_allowed} /> : <div className="banner warn">{t('Missing permission')}</div>)}
      {tab === 'Perio' && (can('perio.view') ? <PerioTab patientId={id!} allowed={p.clinical_entry_allowed} /> : <div className="banner warn">{t('Missing permission')}</div>)}
      {(tab === 'Xrays' || tab === 'Gallery') && (can('imaging.view') ? <ImagingTab key={tab} patientId={id!} group={tab === 'Xrays' ? 'xray' : 'gallery'} /> : <div className="banner warn">{t('Missing permission')}</div>)}
      {tab === 'Encounters' && (can('encounters.view') ? <EncountersTab patientId={id!} allowed={p.clinical_entry_allowed} /> : <div className="banner warn">{t('Missing permission')}</div>)}
      {tab === 'Timeline' && (can('timeline.view') ? <TimelineTab patientId={id!} /> : <div className="banner warn">{t('Missing permission')}</div>)}
      {(tab === 'Operations' || tab === 'Invoices' || tab === 'Payments') && <PatientMoney patientId={id!} tab={tab} reloadKey={mk} onChange={moneyChanged} />}
      {qr && <Modal title={`${p.full_name} · ${p.file_no}`} onClose={() => setQr(false)}><div className="col" style={{ alignItems: 'center' }}><Qr text={`${location.origin}/patients/${id}`} size={220} /><span className="muted">{t('Scan to open this patient file. Login is still required.')}</span></div></Modal>}
      {editing && <PatientForm patient={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
    </div>
  );
}
