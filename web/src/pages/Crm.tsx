import { useState } from 'react';
import { MsgState, OutboxPanel, SendFromSystem } from './Messaging';
import { InboxPanel } from './AutoMsg';
import { EmailFixList } from './ClinicDay';
import { Link, useNavigate } from 'react-router-dom';
import { api, cairoDay, fmtDateTime, nm, useApp, useLoad } from '../lib';
import { Col, DataList } from '../ui/DataList';
import { Crud, FieldDef, FormModal, opts } from '../ui/Crud';
import { Err, Field, Modal } from '../ui/bits';
import { Tabs } from './Ops';

export const STAGES = ['new', 'contacted', 'interested', 'booked', 'won', 'lost'];
const STAGE_COLOR: Record<string, string> = { new: 'blue', contacted: 'purple', interested: 'amber', booked: 'teal', won: 'green', lost: 'red' };
const SOURCES = ['Facebook', 'Instagram', 'Google Ads', 'WhatsApp inquiry', 'Patient referral', 'Walk in', 'TikTok', 'Website'];
const INTERESTS = ['Dental implant', 'Hollywood smile', 'Orthodontics', 'Teeth whitening', 'Root canal', 'Veneers', 'Checkup and cleaning', 'Child visit', 'Dentures', 'Wisdom tooth removal'];
const REMINDERS: [string, string][] = [['appointment_reminder', "Tomorrow's appointments"], ['appointment_confirmation', "Today's unconfirmed"], ['birthday', 'Birthdays today'], ['balance', 'Unpaid balances'], ['recall', 'Recall after 6 months'], ['lead_follow_up', 'Lead follow up']];
/** Free sending: these links open WhatsApp or the phone's SMS app with the text already typed. Staff press send there. */
export const waLink = (phone: string, text: string) => `https://wa.me/${String(phone).replace(/[^0-9]/g, '')}?text=${encodeURIComponent(text)}`;
export const smsLink = (phone: string, text: string) => `sms:${phone}?&body=${encodeURIComponent(text)}`;

function LeadModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, lang, lookups, can } = useApp(), nav = useNavigate();
  const { data: l, reload } = useLoad<any>(`/api/leads/${id}`), [act, setAct] = useState<any>({ kind: 'call', outcome: '', note: '', next_follow_up: '' }), [err, setErr] = useState(''), [lost, setLost] = useState<string | null>(null);
  const run = async (fn: () => Promise<any>) => { try { await fn(); setErr(''); reload(); } catch (e: any) { setErr(e.message); } };
  const patch = (b: any) => run(() => api(`/api/r/leads/${id}`, { method: 'PATCH', body: b }));
  // A lead that books becomes a patient file with the same name, phone and source, and stays linked to it.
  const convert = () => run(async () => { let r = await api('/api/patients', { method: 'POST', body: { full_name: l.name, phone: l.phone, referral: l.source, branch_id: l.branch_id, notes: l.interest } }); if (r.needs_confirmation) { const same = r.matches.find((m: any) => m.reason === 'phone' && m.patient_id); r = same ? { id: same.patient_id } : await api('/api/patients', { method: 'POST', body: { full_name: l.name, phone: l.phone, referral: l.source, branch_id: l.branch_id, notes: l.interest, confirm_new: true } }); }
    await api(`/api/r/leads/${id}`, { method: 'PATCH', body: { patient_id: r.id, stage: l.stage === 'won' ? 'won' : 'booked' } }); nav(`/patients/${r.id}`); });
  if (!l) return <Modal title={t('Lead')} onClose={onClose}><div className="muted">{t('Loading')}</div></Modal>;
  const msg = `أهلاً ${String(l.name).split(' ')[0]}، معاك ${t('the clinic')}.`;
  return (
    <Modal wide title={`${l.name} · #${l.number}`} onClose={onClose}>
      <div className="row"><span className={`chip ${STAGE_COLOR[l.stage]}`}>{t(l.stage)}</span><span className="num">{l.phone}</span><span className="muted">{t(l.source ?? '')} · {t(l.interest ?? '')}</span><span className="grow" />
        {l.phone && <a className="btn" href={waLink(l.phone, msg)} target="_blank" rel="noreferrer" onClick={() => api('/api/messages/log', { method: 'POST', body: { lead_id: id, ref_id: id, kind: 'lead_follow_up', channel: 'whatsapp', phone: l.phone, body: msg } }).then(reload)}>{t('WhatsApp')}</a>}{l.phone && <a className="btn" href={`tel:${l.phone}`}>{t('Call')}</a>}
        {l.patient_id ? <Link className="btn primary" to={`/patients/${l.patient_id}`}>{t('Open file')}</Link> : can('patients.create') && can('crm.manage') && <button className="btn primary" onClick={convert}>{t('Create patient file')}</button>}</div>
      {can('crm.manage') && <div className="filterchips" role="group" aria-label={t('Stage')}>{STAGES.map((s) => <button key={s} aria-pressed={l.stage === s} onClick={() => (s === 'lost' ? setLost(l.lost_reason ?? '') : patch({ stage: s }))}>{t(s)}</button>)}</div>}
      {lost !== null && <div className="row"><input className="input grow" autoFocus placeholder={t('Why was the lead lost?')} value={lost} onChange={(e) => setLost(e.target.value)} /><button className="btn primary" disabled={!lost.trim()} onClick={() => { patch({ stage: 'lost', lost_reason: lost }); setLost(null); }}>{t('Save')}</button></div>}
      <div className="grid2"><Field label={t('Owner')}><select className="input" disabled={!can('crm.manage')} value={l.owner_id ?? ''} onChange={(e) => patch({ owner_id: e.target.value })}>{lookups.staff.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label={t('Next follow up')}><input className="input num" type="date" disabled={!can('crm.manage')} value={l.next_follow_up ? cairoDay(l.next_follow_up) : ''} onChange={(e) => patch({ next_follow_up: e.target.value || null })} /></Field></div>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><span>{l.score ? '★'.repeat(l.score) : ''}</span>{l.deal_size && <span className="num">{t('Deal size (EGP)')}: {Number(l.deal_size).toLocaleString('en')}</span>}{can('crm.manage') && <input className="input grow" aria-label={t('Tags')} placeholder={t('Tags, separated by commas')} defaultValue={(l.tags ?? []).join(', ')} onBlur={(e) => { const tags = e.target.value.split(/[,،]/).map((x) => x.trim()).filter(Boolean); if (tags.join() !== (l.tags ?? []).join()) patch({ tags }); }} />}</div>
      {l.note && <div className="muted">{l.note}</div>}{l.lost_reason && <div className="banner err">{t('Lost')}: {l.lost_reason}</div>}
      {can('crm.manage') && <div className="panel pad col" style={{ gap: 8 }}><b>{t('Log a contact')}</b><div className="grid4">
        <select className="input" aria-label={t('Type')} value={act.kind} onChange={(e) => setAct({ ...act, kind: e.target.value })}>{['call', 'whatsapp', 'sms', 'visit', 'note'].map((k) => <option key={k} value={k}>{t(k)}</option>)}</select>
        <select className="input" aria-label={t('Outcome')} value={act.outcome} onChange={(e) => setAct({ ...act, outcome: e.target.value })}><option value="">{t('Outcome')}</option>{['Answered', 'No answer', 'Asked for prices', 'Will call back', 'Booked', 'Not interested'].map((k) => <option key={k} value={k}>{t(k)}</option>)}</select>
        <input className="input" placeholder={t('Note')} aria-label={t('Note')} value={act.note} onChange={(e) => setAct({ ...act, note: e.target.value })} /><input className="input num" type="date" aria-label={t('Next follow up')} value={act.next_follow_up} onChange={(e) => setAct({ ...act, next_follow_up: e.target.value })} /></div>
        <div className="row"><span className="grow" /><button className="btn primary" onClick={() => run(async () => { await api(`/api/leads/${id}/activities`, { method: 'POST', body: act }); setAct({ kind: 'call', outcome: '', note: '', next_follow_up: '' }); })}>{t('Add')}</button></div></div>}
      <Err msg={err} />
      <div className="col" style={{ gap: 4 }}>{l.activities.map((a: any) => <div key={a.id} className="row"><span className="num muted">{fmtDateTime(a.at)}</span><span className="chip">{t(a.kind)}</span><b>{t(a.outcome ?? '')}</b><span className="grow">{a.note}</span><span className="muted">{a.by}</span></div>)}{!l.activities.length && <span className="muted">{t('No contact logged yet')}</span>}</div>
    </Modal>
  );
}

function Board({ onOpen, reloadKey }: { onOpen: (id: string) => void; reloadKey: number }) {
  const { t, branch, can } = useApp();
  const { data, reload } = useLoad<any[]>(`/api/leads/board?branch=${branch}`, [reloadKey]), [drag, setDrag] = useState<string | null>(null), [err, setErr] = useState('');
  const drop = async (stage: string) => { if (!drag || stage === 'lost') { setDrag(null); if (stage === 'lost' && drag) onOpen(drag); return; } try { await api(`/api/r/leads/${drag}`, { method: 'PATCH', body: { stage } }); setErr(''); reload(); } catch (e: any) { setErr(e.message); } setDrag(null); };
  if (!data) return <div className="muted">{t('Loading')}</div>;
  return <><Err msg={err} /><div className="board">{data.map((c) => <div key={c.stage} className="bcol" onDragOver={(e) => e.preventDefault()} onDrop={() => drop(c.stage)}>
    <div className="bhead"><span className={`chip ${STAGE_COLOR[c.stage]}`}>{t(c.stage)}</span><b className="num">{c.total.toLocaleString('en-US')}</b></div>
    {c.leads.map((l: any) => <button key={l.id} className={`bcard ${l.due ? 'due' : ''}`} draggable={can('crm.manage')} onDragStart={() => setDrag(l.id)} onClick={() => onOpen(l.id)}><b>{l.name}</b><span className="muted">{t(l.interest ?? '')}</span><span className="row" style={{ gap: 6, fontSize: 12 }}><span className="muted">{t(l.source ?? '')}</span><span className="grow" />{l.next_follow_up && <span className="num" style={{ color: l.due ? 'var(--danger)' : 'var(--muted)' }}>{cairoDay(l.next_follow_up).slice(5)}</span>}</span></button>)}
    {c.total > c.leads.length && <div className="muted" style={{ fontSize: 12, textAlign: 'center' }}>+ {(c.total - c.leads.length).toLocaleString('en-US')} {t('more in the list')}</div>}</div>)}</div></>;
}

function Reminders() {
  const { t, branch } = useApp();
  const [kind, setKind] = useState('appointment_reminder'), [key, setKey] = useState(0), counts = useLoad<any>(`/api/reminders/counts?branch=${branch}`, [key]), { data } = useLoad<any>(`/api/reminders?kind=${kind}&branch=${branch}`, [key]);
  const sent = (r: any, channel: string) => api('/api/messages/log', { method: 'POST', body: { patient_id: r.patient_id, lead_id: r.lead_id, ref_id: r.ref_id, kind, channel, phone: r.phone, body: r.message } }).then(() => setKey((k) => k + 1));
  return (
    <div className="col">
      <div className="filterchips">{REMINDERS.filter(([k]) => !counts.data || counts.data[k]).map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{t(l)} {counts.data?.[k] && <span className="num">{counts.data[k].waiting}/{counts.data[k].total}</span>}</button>)}</div>
      <div className="banner ok">{t('Sending is free. The button opens WhatsApp or the SMS app with the message ready, you press send there, and the system records it.')}</div>
      <div className="panel"><div className="tablewrap"><table className="data"><thead><tr><th>{t('Name')}</th><th>{t('Phone')}</th><th>{t('Message')}</th><th></th></tr></thead><tbody>
        {data?.rows.map((r: any) => <tr key={r.ref_id} style={r.sent ? { opacity: 0.55 } : undefined}><td>{r.patient_id ? <Link to={`/patients/${r.patient_id}`}>{r.name}</Link> : <b>{r.name}</b>}{r.starts_at && <div className="num muted">{fmtDateTime(r.starts_at)}</div>}</td><td className="num">{r.phone}</td><td dir="auto" style={{ whiteSpace: 'normal', minWidth: 320 }}>{r.message}</td>
          <td>{r.sent ? <span className="chip green" data-auto={r.sent_auto ? '1' : undefined}>{t(r.sent_auto ? 'Sent by the system' : 'Sent')}</span> : r.phone ? <span className="row" style={{ gap: 4 }}><a className="btn small primary" href={waLink(r.phone, r.message)} target="_blank" rel="noreferrer" onClick={() => sent(r, 'whatsapp')}>{t('WhatsApp')}</a><a className="btn small" href={smsLink(r.phone, r.message)} onClick={() => sent(r, 'sms')}>SMS</a>{r.patient_id && <SendFromSystem small patientId={r.patient_id} text={r.message} purpose="reminder" refId={r.ref_id} kind={kind} onSent={() => setKey((k) => k + 1)} />}</span> : <span className="muted">{t('No phone')}</span>}</td></tr>)}
        {data && !data.rows.length && <tr><td colSpan={4} className="muted">{t('Nobody on this list today')}</td></tr>}</tbody></table></div></div>
    </div>
  );
}

export function CrmPage() {
  const { t, lang, branch, lookups, can } = useApp();
  const all: [string, boolean][] = [['Board', can('crm.view')], ['Leads', can('crm.view')], ['Reminders', can('messages.send')], ['Message templates', can('messages.send')], ['Sent messages', can('messages.send') || can('logs.messages.view')], ['Outbox', can('messages.send') || can('logs.messages.view')], ['Inbox', can('messages.send') || can('logs.messages.view')], ['Addresses to fix', can('messages.send') || can('logs.messages.view')]], tabs = all.filter(([, ok]) => ok).map(([x]) => x);
  const [tab, setTab] = useState(tabs[0] ?? ''), [open, setOpen] = useState<string | null>(null), [add, setAdd] = useState(false), [key, setKey] = useState(0);
  const leadFields: FieldDef[] = [{ n: 'name', label: t('Name'), req: true, rtl: true }, { n: 'phone', label: t('Phone'), hint: '+20100…' }, { n: 'deal_size', label: t('Deal size (EGP)'), type: 'number' }, { n: 'score', label: t('Score (1 to 5 stars)'), type: 'select', options: ['1', '2', '3', '4', '5'].map((v) => ({ value: v, label: '★'.repeat(Number(v)) })) }, { n: 'source', label: t('Source'), type: 'select', options: opts(SOURCES, t) }, { n: 'interest', label: t('Interested in'), type: 'select', options: opts(INTERESTS, t) },
    { n: 'owner_id', label: t('Owner'), type: 'select', options: lookups.staff.map((s: any) => ({ value: s.id, label: s.name })) }, { n: 'next_follow_up', label: t('Next follow up'), type: 'date' }, { n: 'note', label: t('Note'), type: 'textarea' }];
  const cols: Col[] = [{ key: 'number', label: '#', end: true }, { key: 'name', label: t('Name'), render: (r) => <b>{r.name}</b> }, { key: 'phone', label: t('Phone'), render: (r) => <span className="num">{r.phone}</span> }, { key: 'stage', label: t('Stage'), render: (r) => <span className={`chip ${STAGE_COLOR[r.stage]}`}>{t(r.stage)}</span> },
    { key: 'source', label: t('Source'), render: (r) => t(r.source ?? '') }, { key: 'interest', label: t('Interested in'), render: (r) => t(r.interest ?? '') }, { key: 'owner', label: t('Owner') }, { key: 'next_follow_up', label: t('Next follow up'), render: (r) => r.next_follow_up ? <span className="num" style={r.due ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>{cairoDay(r.next_follow_up)}</span> : '' },
    { key: 'last_contact_at', label: t('Last contact'), render: (r) => r.last_contact_at ? <span className="num">{cairoDay(r.last_contact_at)}</span> : '' }, { key: 'created_at', label: t('Created'), render: (r) => <span className="num">{cairoDay(r.created_at)}</span> }, { key: 'branch', label: t('Branch'), hidden: true, render: (r) => nm(r, lang, 'branch') }, { key: 'lost_reason', label: t('Lost'), hidden: true }, { key: 'score', label: t('Score'), render: (r) => (r.score ? '★'.repeat(r.score) : '') }, { key: 'deal_size', label: t('Deal size (EGP)'), hidden: true, render: (r) => (r.deal_size ? <span className="num">{Number(r.deal_size).toLocaleString('en')}</span> : '') }, { key: 'tags', label: t('Tags'), hidden: true, render: (r) => (r.tags ?? []).join(', ') }];
  const tplFields: FieldDef[] = [{ n: 'name', label: t('Name'), req: true }, { n: 'kind', label: t('Used for'), type: 'select', req: true, options: [...REMINDERS.map(([k, l]) => ({ value: k, label: t(l) })), { value: 'after_visit', label: t('Thank you after a visit') }, { value: 'custom', label: t('custom') }] }, { n: 'channel', label: t('Channel'), type: 'select', options: opts(['whatsapp', 'sms'], t) }, { n: 'lang', label: t('Language'), type: 'select', options: [{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }] },
    { n: 'body', label: t('Message'), type: 'textarea', req: true, rtl: true, hint: '' }];
  return (
    <div className="page">
      <div className="row"><h1 className="grow">{t('CRM')}</h1>{can('crm.manage') && (tab === 'Board' || tab === 'Leads') && <button className="btn primary" onClick={() => setAdd(true)}>+ {t('Lead')}</button>}</div>
      <Tabs tabs={tabs} tab={tab} setTab={setTab} />
      {tab === 'Board' && <Board onOpen={setOpen} reloadKey={key} />}
      {tab === 'Leads' && <Crud id="leads" res="leads" noun="Lead" columns={cols} fields={leadFields} manage={false} exp={can('crm.export')} extra={{ branch }} onRow={(r) => setOpen(r.id)} reloadKey={key}
        filters={[{ name: 'stage', label: t('Stage'), options: opts(STAGES, t) }, { name: 'source', label: t('Source'), options: opts(SOURCES, t) }, { name: 'owner', label: t('Owner'), options: lookups.staff.map((s: any) => ({ value: s.id, label: s.name })) }, { name: 'due', label: t('Follow up due'), options: [{ value: 'true', label: t('Follow up due') }] }]}
        totals={(x, n) => <><span>{t('Leads')} <b className="num">{n.toLocaleString('en-US')}</b></span>{STAGES.map((s) => <span key={s}>{t(s)} <b className="num">{Number(x[s]).toLocaleString('en-US')}</b></span>)}<span style={{ color: 'var(--danger)' }}>{t('Follow up due')} <b className="num">{x.due}</b></span><span>{t('Won rate')} <b className="num">{Number(x.won) + Number(x.lost) ? Math.round((Number(x.won) * 100) / (Number(x.won) + Number(x.lost))) : 0}%</b></span></>} />}
      {tab === 'Reminders' && <Reminders />}
      {tab === 'Message templates' && <><div className="banner ok">{t('Words in curly brackets are filled in for each person:')} <span className="num" dir="ltr">{'{first_name} {name} {clinic} {branch} {doctor} {day} {date} {time} {balance} {interest}'}</span></div>
        <Crud id="templates" res="message-templates" noun="Template" dateRange={false} fields={tplFields} manage={can('messages.templates.manage')} del={can('messages.templates.manage')} defaults={{ channel: 'whatsapp', lang: 'ar', kind: 'custom' }}
          columns={[{ key: 'name', label: t('Name') }, { key: 'kind', label: t('Used for'), render: (r) => t(REMINDERS.find(([k]) => k === r.kind)?.[1] ?? r.kind) }, { key: 'channel', label: t('Channel'), render: (r) => t(r.channel) }, { key: 'lang', label: t('Language') }, { key: 'body', label: t('Message'), render: (r) => <span dir="auto" style={{ whiteSpace: 'normal' }}>{r.body}</span> }]} /></>}
      {tab === 'Sent messages' && <DataList id="msglog" endpoint="/api/messages/log" filters={[{ name: 'kind', label: t('Used for'), options: [...REMINDERS.map(([k, l]) => ({ value: k, label: t(l) })), { value: 'after_visit', label: t('Thank you after a visit') }, { value: 'custom', label: t('custom') }] }, { name: 'channel', label: t('Channel'), options: opts(['whatsapp', 'sms', 'email'], t) }]}
        columns={[{ key: 'sent_at', label: t('When'), render: (r) => <span className="num">{fmtDateTime(r.sent_at)}</span> }, { key: 'to_name', label: t('Name') }, { key: 'phone', label: t('Phone'), render: (r) => <span className="num">{r.phone}</span> }, { key: 'channel', label: t('Channel'), render: (r) => <span className="chip">{t(r.channel)}</span> }, { key: 'kind', label: t('Used for'), render: (r) => t(REMINDERS.find(([k]) => k === r.kind)?.[1] ?? r.kind) }, { key: 'body', label: t('Message'), render: (r) => <span dir="auto" style={{ whiteSpace: 'normal' }}>{r.body}</span> }, { key: 'state', label: t('Status'), sortable: false, render: (r) => <MsgState row={r} /> }, { key: 'user', label: t('User') }]} />}
      {tab === 'Outbox' && <OutboxPanel />}
      {tab === 'Inbox' && <InboxPanel />}
      {tab === 'Addresses to fix' && <EmailFixList />}
      {open && <LeadModal id={open} onClose={() => { setOpen(null); setKey(key + 1); }} />}
      {add && <FormModal title={`${t('Lead')} · ${t('New')}`} fields={leadFields} initial={{ branch_id: branch || undefined }} onClose={() => setAdd(false)} onSave={async (b) => { await api('/api/r/leads', { method: 'POST', body: { ...b, branch_id: branch || undefined } }); setAdd(false); setKey(key + 1); }} />}
      {!tabs.length && <div className="banner warn">{t('Missing permission')}</div>}
    </div>
  );
}
