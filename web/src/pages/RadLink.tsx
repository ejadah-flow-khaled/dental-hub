/**
 * Screens for the link between a clinic and a radiology centre that is its own organisation on the hub. The rules live on the server (radlink.ts).
 * Clinic side: the centre's card in Associates (link code, the prices this clinic pays, the centre's statements), "Refer to a radiology centre" on the
 *   patient file with the exact list of what will be sent, and the list of sent referrals with their live state, the delivered pictures and reports.
 * Centre side (Radiology centre): what a clinic sent on the referral, the delivery buttons, the link code and linked clinics, prices per clinic,
 *   monthly statements for clinics that pay by statement, and numbers per clinic.
 */
import { useState } from 'react';
import { api, cairoDay, useApp, useLoad } from '../lib';
import { Field, Modal } from '../ui/bits';
import { ar_rad } from '../ar_rad';
import { RadBalances, RadCancelAtClinic, RadCredits, RadReferralRequests } from './RadCancel';
import '../radlink.css';

const egp = (n: any) => Number(n || 0).toLocaleString('en', { maximumFractionDigits: 2 });
/** The texts of these screens are kept in their own Arabic file; anything else falls back to the app's dictionary. */
export function useRadT() { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' && ar_rad[k]) || t(k); }
const when = (at: any, lang: string) => (at ? new Date(at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
function Bad({ msg }: { msg?: string }) { const t = useRadT(); return msg ? <div className="banner err" role="alert">{t(msg)}</div> : null; }
const STATES = ['sent', 'booked', 'arrived', 'taken', 'reported', 'delivered'];
const STATE_LABEL: Record<string, string> = { sent: 'Sent', booked: 'Booked', arrived: 'Patient arrived', taken: 'Pictures taken', reported: 'Report signed', delivered: 'Delivered', cancelled: 'Cancelled' };
const TYPES = ['Panoramic', 'Periapical', 'Bitewing', 'Cephalometric', 'CBCT'];
const thisMonth = () => cairoDay().slice(0, 7);
const toothList = (s: string) => [...new Set(s.split(/[^0-9]+/).map(Number).filter((n) => n >= 11 && n <= 85))];

// ============================================================ clinic side

/** Inside a radiology centre's card (clinic side): type the code the centre gave, or end the link; the prices this clinic pays; the centre's statements. */
export function RadCentreCardExtra({ row, reload }: { row: any; reload: () => void }) {
  const { can } = useApp(), t = useRadT(), [code, setCode] = useState(''), [err, setErr] = useState('');
  const prices = useLoad<any>(row.id && row.hub_linked ? `/api/associates/${row.id}/rad-prices` : null), st = useLoad<any[]>(row.id && can('expenses.view') ? `/api/associates/${row.id}/rad-statements` : null), [open, setOpen] = useState<number | null>(null);
  if (!row.id || row.kind !== 'radiology') return null;
  const run = async (f: () => Promise<any>) => { setErr(''); try { await f(); reload(); } catch (e: any) { setErr(e.message); } };
  return <div className="lablink radbox"><b>{t('Radiology centre on the hub')}</b>
    {row.hub_linked ? <div className="banner ok">{t('Linked on the hub to')} <b>{row.hub_lab}</b>. {t('Dentists can send referrals to this centre from the patient file, and the pictures and signed report come back into the patient file.')}{can('associates.manage') && <> <button type="button" className="btn" data-act="rad-unlink" onClick={() => run(() => api(`/api/associates/${row.id}/rad-link`, { method: 'DELETE' }))}>{t('End the link')}</button></>}</div>
      : can('associates.manage') ? <><small className="muted">{t('If this centre uses Dental Hub, ask it for its link code (Radiology centre, Linked clinics) and type it here.')}</small><div className="row"><input className="input" dir="ltr" placeholder="ABCD-EFGH" aria-label={t('Link code of the centre')} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /><button type="button" className="btn primary" data-act="rad-link" disabled={code.trim().length < 6} onClick={() => run(() => api(`/api/associates/${row.id}/rad-link`, { method: 'POST', body: { code } }))}>{t('Link this centre')}</button></div></>
      : <small className="muted">{t('Not linked on the hub')}</small>}<Bad msg={err} />
    {row.hub_linked && prices.data?.linked && <><b>{t('Prices this clinic pays at the centre')}</b><table className="mini"><tbody>{prices.data.types.map((p: any) => <tr key={p.image_type}><td>{t(p.image_type)}</td><td className="num">{p.price == null ? <span className="muted">{t('Not set')}</span> : `${egp(p.price)} EGP`}</td></tr>)}</tbody></table><small className="muted">{t('The centre sets these prices. They apply when the clinic pays by statement.')}</small></>}
    {!!st.data?.length && <><b>{t('Statements from this centre')}</b><table className="mini"><thead><tr><th>#</th><th>{t('Month')}</th><th>{t('Issued on')}</th><th className="num">{t('Total')}</th><th>{t('Status')}</th></tr></thead><tbody>
      {st.data.map((s: any) => <><tr key={s.number} className="rowlink" tabIndex={0} onClick={() => setOpen(open === s.number ? null : s.number)}><td>{s.number}</td><td dir="ltr">{s.month}</td><td>{cairoDay(s.issued_on)}</td><td className="num">{egp(s.total)}{s.kind === 'statement' && Number(s.bill) !== Number(s.total) ? <small className="muted"> · {t('bill')} {egp(s.bill)}</small> : null}</td><td><PayChip s={s.pay_status} />{s.kind === 'credit' ? <small className="muted"> {t('for statement')} #{s.credit_of_number}</small> : null}</td></tr>
        {open === s.number && <tr key={`${s.number}-l`} className="invlines"><td colSpan={5}><table className="mini"><tbody>{s.lines.map((l: any, i: number) => <tr key={i}><td>{t('Referral')} #{l.order_number}{l.note ? <small className="muted"> · {l.note === 'Cancellation charge' ? t(l.note) : l.note}</small> : null}</td><td>{t(l.image_type)}</td><td>{cairoDay(l.delivered_on)}</td><td className="num">{egp(l.price)}</td></tr>)}</tbody></table><small className="muted">{s.kind === 'credit' ? <>{s.reason} · {t('This credit note lowered the bill of the statement in Finances, Expenses.')}{Number(s.carried) > 0 ? ` ${t('The rest comes off the next statement')}: ${egp(s.carried)} EGP` : ''}</> : <>{t('This statement is one bill in Finances, Expenses. Pay it there; the centre sees the payment.')}{Number(s.carry_applied) > 0 ? ` ${t('Credit taken off this bill')}: ${egp(s.carry_applied)} EGP` : ''}</>}</small></td></tr>}</>)}</tbody></table></>}
  </div>;
}

/** On the patient file: send a referral to a linked centre. Step 1 is the form, step 2 shows exactly what will cross and asks the dentist to confirm. */
export function SendReferralButton({ patient }: { patient: any }) {
  const { can, me } = useApp() as any, t = useRadT(), [open, setOpen] = useState(false);
  if (!can('radiology.manage')) return null;
  return <><button className="btn" data-act="rad-refer" onClick={() => setOpen(true)}>{t('Refer to a radiology centre')}</button>{open && <SendReferral patient={patient} isDoctor={!!me?.isDoctor} onClose={() => setOpen(false)} />}</>;
}
function SendReferral({ patient, isDoctor, onClose }: { patient: any; isDoctor: boolean; onClose: () => void }) {
  const { lang } = useApp(), t = useRadT(), pv = useLoad<any>(`/api/patients/${patient.id}/rad-referral-preview`);
  const [v, setV] = useState<any>({ centre_id: '', image_type: 'Panoramic', region: '', teeth: '', question: '', urgency: 'routine', payer: 'patient', doctor_id: '', files: [] as string[] }), [step, setStep] = useState(1), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<any>(null);
  const centre = v.centre_id || pv.data?.centres?.[0]?.id || '', prices = useLoad<any>(centre ? `/api/associates/${centre}/rad-prices` : null);
  if (!pv.data) return <Modal title={t('Refer to a radiology centre')} onClose={onClose}><p className="muted">{t('Loading')}</p><Bad msg={pv.error} /></Modal>;
  const d = pv.data, set = (k: string, x: any) => setV((o: any) => ({ ...o, [k]: x })), price = prices.data?.types?.find((p: any) => p.image_type === v.image_type)?.price;
  const centreName = (d.centres.find((c: any) => c.id === centre) ?? {}), dentist = isDoctor && !v.doctor_id ? null : d.doctors.find((x: any) => x.id === v.doctor_id);
  const ready = centre && v.question.trim().length >= 3 && (isDoctor || v.doctor_id);
  const send = async () => { setErr(''); setBusy(true); try { setDone(await api('/api/rad-orders', { method: 'POST', body: { patient_id: patient.id, centre_id: centre, image_type: v.image_type, region: v.region, teeth: toothList(v.teeth), question: v.question, urgency: v.urgency, payer: v.payer, doctor_id: v.doctor_id || undefined, attach_file_ids: v.files, confirm: true } })); } catch (e: any) { setErr(e.message); } setBusy(false); };
  if (done) return <Modal title={t('Refer to a radiology centre')} onClose={onClose}><div className="banner ok" data-act="rad-sent">{t('Referral sent')} #{done.number} · {done.centre}. {t('The centre will book the patient. You will see the state here and get an alert when the result arrives.')}</div><div className="row"><span className="grow" /><button className="btn primary" onClick={onClose}>{t('Close')}</button></div></Modal>;
  if (!d.centres.length) return <Modal title={t('Refer to a radiology centre')} onClose={onClose}><div className="banner warn">{t('No radiology centre is linked on the hub yet. In Associates, Radiology centres, add the centre and type the link code it gives you.')}</div></Modal>;
  return <Modal wide title={`${t('Refer to a radiology centre')} · ${patient.name ?? d.patient.name}`} onClose={onClose}>
    {step === 1 ? <div className="radform">
      <div className="grid2"><Field label={t('Radiology centre')}><select className="input" value={centre} onChange={(e) => set('centre_id', e.target.value)}>{d.centres.map((c: any) => <option key={c.id} value={c.id}>{(lang === 'ar' && c.name_ar) || c.name}</option>)}</select></Field>
        <Field label={t('Picture type')}><select className="input" value={v.image_type} onChange={(e) => set('image_type', e.target.value)}>{TYPES.map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field>
        <Field label={t('Region')}><input className="input" value={v.region} placeholder={t('For example: lower left')} onChange={(e) => set('region', e.target.value)} /></Field>
        <Field label={t('Teeth (numbers)')}><input className="input" dir="ltr" value={v.teeth} placeholder="36, 37" onChange={(e) => set('teeth', e.target.value)} /></Field>
        <Field label={t('Urgency')}><select className="input" value={v.urgency} onChange={(e) => set('urgency', e.target.value)}><option value="routine">{t('Routine')}</option><option value="urgent">{t('Urgent')}</option></select></Field>
        <Field label={t('Who pays the centre')}><select className="input" data-act="rad-payer" value={v.payer} onChange={(e) => set('payer', e.target.value)}><option value="patient">{t('The patient pays at the centre')}</option><option value="clinic">{t('The clinic pays by monthly statement')}</option></select></Field>
        {!isDoctor && <Field label={t('Referring dentist')}><select className="input" value={v.doctor_id} onChange={(e) => set('doctor_id', e.target.value)}><option value="">·</option>{d.doctors.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}</div>
      <Field label={t('Clinical question for the centre')}><textarea className="input" rows={3} data-act="rad-question" value={v.question} onChange={(e) => set('question', e.target.value)} /></Field>
      {v.payer === 'clinic' && <small className="muted">{t('Price for this clinic')}: {price == null ? t('Not set') : `${egp(price)} EGP`}</small>}
      {!!d.files.length && <div className="radfiles"><b>{t('Earlier pictures to attach (optional)')}</b><small className="muted">{t('Only the pictures you tick are sent. Leave all empty to send none.')}</small>
        {d.files.map((f: any) => <label key={f.id} className="row"><input type="checkbox" checked={v.files.includes(f.id)} onChange={(e) => set('files', e.target.checked ? [...v.files, f.id] : v.files.filter((x: string) => x !== f.id))} /> <span>{t(f.kind)} · {cairoDay(f.taken_on)} · <span dir="ltr">{f.name}</span></span></label>)}</div>}
      <Bad msg={err} /><div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{t('Not now')}</button><button className="btn primary" data-act="rad-next" disabled={!ready} onClick={() => setStep(2)}>{t('Next: check what will be sent')}</button></div></div>
    : <div className="radform">
      <div className="banner warn"><b>{t('This is what will be sent to the centre')}</b> {(lang === 'ar' && centreName.name_ar) || centreName.name}</div>
      <dl className="radfacts" data-act="rad-crosses">
        <dt>{t('Patient name')}</dt><dd>{d.patient.name}</dd><dt>{t('Sex')}</dt><dd>{d.patient.gender ? t(d.patient.gender) : '·'}</dd>
        <dt>{t('Year of birth (not the full date)')}</dt><dd><bdi dir="ltr">{d.patient.birth_year ?? '·'}</bdi></dd><dt>{t('Mobile number')}</dt><dd><bdi dir="ltr">{d.patient.phone ?? '·'}</bdi></dd>
        <dt>{t('Name of the referring dentist')}</dt><dd>{dentist?.name ?? t('You')}</dd>
        <dt>{t('Picture type')}</dt><dd>{t(v.image_type)}{v.region ? ` · ${v.region}` : ''}{toothList(v.teeth).length ? ` · ${toothList(v.teeth).join(', ')}` : ''}</dd>
        <dt>{t('Clinical question for the centre')}</dt><dd>{v.question}</dd><dt>{t('Urgency')}</dt><dd>{t(v.urgency === 'urgent' ? 'Urgent' : 'Routine')}</dd>
        <dt>{t('Who pays the centre')}</dt><dd>{t(v.payer === 'clinic' ? 'The clinic pays by monthly statement' : 'The patient pays at the centre')}</dd>
        <dt>{t('Earlier pictures')}</dt><dd>{v.files.length ? `${v.files.length}` : t('None')}</dd></dl>
      <small className="muted">{t(d.never)}</small>
      <Bad msg={err} /><div className="row"><button className="btn" onClick={() => setStep(1)}>{t('Back')}</button><span className="grow" /><button className="btn primary" data-act="rad-confirm" disabled={busy} onClick={send}>{t('Confirm and send to the centre')}</button></div></div>}
  </Modal>;
}

/** Clinic side: the referrals this clinic sent to centres on the hub, with the live state each centre reports back. */
export function SentReferralsTab({ patientId }: { patientId?: string }) {
  const { lang, branch } = useApp() as any, t = useRadT(), [state, setState] = useState(''), [q, setQ] = useState(''), [open, setOpen] = useState<string | null>(null);
  const d = useLoad<any[]>(`/api/rad-orders?branch=${branch ?? ''}&state=${state}&q=${encodeURIComponent(q)}${patientId ? `&patient=${patientId}` : ''}`, [open]);
  return <div className="panel radsent"><div className="row"><input className="input" placeholder={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search')} /><select className="input" value={state} onChange={(e) => setState(e.target.value)} aria-label={t('State')}><option value="">{t('All states')}</option>{[...STATES, 'cancelled'].map((s) => <option key={s} value={s}>{t(STATE_LABEL[s])}</option>)}</select></div>
    <table className="mini" data-act="rad-orders"><thead><tr><th>#</th><th>{t('Patient')}</th><th>{t('Radiology centre')}</th><th>{t('Picture type')}</th><th>{t('State')}</th><th>{t('Booked for')}</th><th>{t('Result')}</th><th>{t('Sent on')}</th></tr></thead><tbody>
      {(d.data ?? []).map((o: any) => <tr key={o.id} className="rowlink" tabIndex={0} onClick={() => setOpen(o.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(o.id)}><td>{o.number}</td><td>{o.patient}</td><td>{o.centre_name}</td><td>{t(o.image_type)}{o.urgency === 'urgent' && <> <span className="chip red">{t('Urgent')}</span></>}</td>
        <td><span className={`chip ${o.state === 'delivered' ? 'green' : o.state === 'cancelled' ? 'red' : o.state === 'sent' ? '' : 'amber'}`}>{t(STATE_LABEL[o.state])}</span></td><td>{when(o.booked_for, lang)}</td>
        <td>{o.delivered_at ? <>{o.report_versions ? t('Pictures and report') : t('Pictures, report to follow')}{!o.seen_at && <> <span className="chip red">{t('New')}</span></>}</> : ''}</td><td>{cairoDay(o.created_at)}</td></tr>)}
      {d.data && !d.data.length && <tr><td colSpan={8} className="muted">{t('No referral was sent to a centre on the hub yet. Use "Refer to a radiology centre" on a patient file.')}</td></tr>}</tbody></table><Bad msg={d.error} />
    {open && <SentReferral id={open} onClose={() => setOpen(null)} />}</div>;
}
function SentReferral({ id, onClose }: { id: string; onClose: () => void }) {
  const { lang, can } = useApp(), t = useRadT(), d = useLoad<any>(`/api/rad-orders/${id}`), [ask, setAsk] = useState(false), [reason, setReason] = useState(''), [err, setErr] = useState(''), [seen, setSeen] = useState(false), [rep, setRep] = useState<string | null>(null);
  const o = d.data;
  if (o && o.delivered_at && !o.seen_at && !seen) { setSeen(true); api(`/api/rad-orders/${id}/seen`, { method: 'POST' }).catch(() => null); }
  if (!o) return <Modal title={t('Referral')} onClose={onClose}><p className="muted">{t('Loading')}</p><Bad msg={d.error} /></Modal>;
  const at = STATES.indexOf(o.state), cancel = async () => { setErr(''); try { await api(`/api/rad-orders/${id}/cancel`, { method: 'POST', body: { reason } }); setAsk(false); d.reload(); } catch (e: any) { setErr(e.message); } };
  return <Modal wide title={`${t('Referral')} #${o.number} · ${o.patient}`} onClose={onClose}>
    {o.state === 'cancelled' ? <div className="banner warn" data-act="rad-cancelled">{t('Cancelled')}{o.cancelled_by ? ` · ${t(o.cancelled_by === 'the centre' ? 'by the centre' : 'by the clinic')}` : ''}{o.cancel_reason ? `: ${o.cancel_reason}` : ''}</div>
      : <ol className="radsteps" data-act="rad-steps">{STATES.map((s, i) => <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''}>{t(STATE_LABEL[s])}</li>)}</ol>}
    <dl className="radfacts"><dt>{t('Radiology centre')}</dt><dd>{o.centre_name} · {t('their referral')} #{o.hub_referral_number}</dd><dt>{t('Picture type')}</dt><dd>{t(o.image_type)}{o.region ? ` · ${o.region}` : ''}{o.teeth?.length ? ` · ${o.teeth.join(', ')}` : ''}</dd>
      <dt>{t('Clinical question for the centre')}</dt><dd>{o.question}</dd><dt>{t('Referring dentist')}</dt><dd>{o.dentist}</dd>
      <dt>{t('Who pays the centre')}</dt><dd>{t(o.payer === 'clinic' ? 'The clinic pays by monthly statement' : 'The patient pays at the centre')}{o.payer === 'clinic' && o.price != null ? ` · ${egp(o.price)} EGP` : ''}{o.statement_number ? ` · ${t('on statement')} #${o.statement_number}` : ''}</dd>
      {o.booked_for && <><dt>{t('Booked for')}</dt><dd>{when(o.booked_for, lang)}</dd></>}{!!o.attached && <><dt>{t('Earlier pictures')}</dt><dd>{o.attached}</dd></>}</dl>
    {o.delivered_at && <div className="radresult" data-act="rad-result"><b>{t('Result from the centre')}</b> <small className="muted">{when(o.delivered_at, lang)} · {t('Saved in the patient file under Imaging, marked as coming from this centre.')}</small>
      <div className="photogrid">{o.files.map((f: any) => f.mime?.startsWith('image/') ? <a key={f.id} className="photothumb" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" title={f.name}><img src={`/api/files/${f.id}`} alt={f.name} /></a> : <a key={f.id} className="btn" href={`/api/files/${f.id}`} target="_blank" rel="noreferrer" dir="ltr">{f.name}</a>)}</div>
      {!o.reports.length ? <div className="banner">{t('The pictures arrived first. The signed report follows when the centre signs it.')}</div> : <table className="mini" data-act="rad-reports"><thead><tr><th>{t('Report')}</th><th>{t('Version')}</th><th>{t('Signed by')}</th><th>{t('Signed on')}</th><th /></tr></thead><tbody>
        {o.reports.map((r: any, i: number) => <><tr key={r.id}><td>{r.title}</td><td>{r.version}{i === 0 && o.reports.length > 1 && <> <span className="chip green">{t('Latest')}</span></>}{i > 0 && <> <span className="chip">{t('Replaced by a corrected report')}</span></>}</td><td>{r.source_signed_by} · {r.source_name}</td><td>{when(r.signed_at, lang)}</td><td><button type="button" className="btn small" onClick={() => setRep(rep === r.id ? null : r.id)}>{t(rep === r.id ? 'Hide' : 'Read')}</button></td></tr>
          {rep === r.id && <tr key={`${r.id}-t`} className="invlines"><td colSpan={5}><b>{t('Impression')}</b><p className="radtext">{r.impression}</p><small className="muted">{t('The full report is under Radiology centre, Reports, and on the study in the patient file.')}</small></td></tr>}</>)}</tbody></table>}</div>}
    <Bad msg={err} />
    {can('radiology.manage') && ['sent', 'booked'].includes(o.state) && (!ask ? <div className="row"><button type="button" className="btn danger" data-act="rad-cancel" onClick={() => setAsk(true)}>{t('Cancel this referral')}</button> <small className="muted">{t('You can cancel until the patient arrives at the centre.')}</small></div>
      : <div className="banner warn"><Field label={t('Reason (the centre will read it)')}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field><div className="row"><button type="button" className="btn" onClick={() => setAsk(false)}>{t('Keep the referral')}</button><button type="button" className="btn danger" data-act="rad-cancel-go" disabled={reason.trim().length < 3} onClick={cancel}>{t('Cancel this referral')}</button></div></div>)}
    <RadCancelAtClinic o={o} reload={d.reload} />
  </Modal>;
}

// ============================================================ centre side

/** Inside a referral (centre side) that came from a clinic on the hub: what the clinic sent, and the delivery and cancel buttons. */
export function HubReferralBox({ row, reload }: { row: any; reload: () => void }) {
  const { can, lang } = useApp(), t = useRadT(), [msg, setMsg] = useState(''), [err, setErr] = useState(''), [ask, setAsk] = useState(false), [reason, setReason] = useState(''), [busy, setBusy] = useState(false);
  const [slot, setSlot] = useState(''), [booked, setBooked] = useState<any>(row.booked_for), [status, setStatus] = useState<string>(row.status);
  if (!row.id || !row.from_hub) return null;
  /** Booking and arrival are saved at once; the clinic sees the new state on its referral. */
  const move = async (body: any, done: string) => { setErr(''); setMsg(''); setBusy(true); try { await api(`/api/r/rad-referrals/${row.id}`, { method: 'PATCH', body }); if (body.booked_for) setBooked(body.booked_for); setStatus(body.status); setMsg(done); } catch (e: any) { setErr(e.message); } setBusy(false); };
  const run = async (path: string, body?: any) => { setErr(''); setMsg(''); setBusy(true); try { const r = await api(path, { method: 'POST', body }); setMsg(r.delivered === false ? 'Nothing new to deliver: the clinic already has it.' : r.report_version ? (r.report_version > 1 ? 'Corrected report delivered to the clinic as a new version.' : r.pictures ? 'Pictures and signed report delivered to the clinic.' : 'Signed report delivered to the clinic.') : r.pictures ? 'Pictures delivered to the clinic. The report follows by itself when it is signed.' : 'Done'); setAsk(false); } catch (e: any) { setErr(e.message); } setBusy(false); };
  return <div className="lablink radbox" data-act="rad-hubbox"><div className="banner ok"><b>{t('From a clinic on the hub')}</b>: {row.source_clinic} · {t('their referral')} #{row.source_order_number}{row.urgency === 'urgent' && <> <span className="chip red">{t('Urgent')}</span></>}</div>
    <RadReferralRequests row={row} reload={reload} />
    <dl className="radfacts"><dt>{t('Referring dentist')}</dt><dd>{row.dentist}</dd><dt>{t('Picture type')}</dt><dd>{t(row.image_type)}{row.region ? ` · ${row.region}` : ''}{row.teeth?.length ? ` · ${row.teeth.join(', ')}` : ''}</dd>
      <dt>{t('Clinical question')}</dt><dd>{row.question}</dd><dt>{t('Who pays')}</dt><dd>{t(row.payer === 'clinic' ? 'The clinic pays by monthly statement' : 'The patient pays at the centre')}{row.on_statement ? ` · ${t('on a statement')}` : ''}</dd>
      {row.pictures_delivered_at && <><dt>{t('Delivered to the clinic')}</dt><dd>{when(row.pictures_delivered_at, lang)} · {row.report_versions ? `${t('report versions sent')}: ${row.report_versions}` : t('pictures only so far')}</dd></>}
      {row.status === 'cancelled' && row.cancel_reason && <><dt>{t('Cancelled')}</dt><dd>{row.cancel_reason}</dd></>}</dl>
    <small className="muted">{t('The clinic sent the name, sex, year of birth and mobile number of the patient, nothing else. The patient, the dentist and the picture type cannot be changed here.')}</small>
    {can('radiology.manage') && ['received', 'booked'].includes(status) && <div className="row radacts" data-act="rad-book">
      <Field label={t('Booked for')}><input className="input" type="datetime-local" dir="ltr" value={slot} onChange={(e) => setSlot(e.target.value)} /></Field>
      <button type="button" className="btn" data-act="rad-book-go" disabled={busy || !slot} onClick={() => move({ status: 'booked', booked_for: new Date(slot).toISOString() }, 'Booked. The clinic sees the time.')}>{t(status === 'booked' ? 'Change the booking' : 'Book the patient')}</button>
      <button type="button" className="btn" data-act="rad-arrived" disabled={busy} onClick={() => move({ status: 'checked_in' }, 'Marked as arrived. The clinic sees it.')}>{t('The patient arrived')}</button>
      {booked && <small className="muted">{t('Booked for')}: {when(booked, lang)}</small>}</div>}
    {can('radiology.manage') && row.status !== 'cancelled' && <div className="row radacts">
      <button type="button" className="btn" data-act="rad-deliver-pictures" disabled={busy} onClick={() => run(`/api/rad-referrals/${row.id}/deliver-pictures`)}>{t('Deliver pictures now')}</button>
      <button type="button" className="btn primary" data-act="rad-deliver" disabled={busy} onClick={() => run(`/api/rad-referrals/${row.id}/deliver`)}>{t('Deliver pictures and signed report')}</button>
      {!row.pictures_delivered_at && <button type="button" className="btn danger" data-act="rad-centre-cancel" onClick={() => setAsk(true)}>{t('Cancel this referral')}</button>}</div>}
    {row.status !== 'cancelled' && <small className="muted">{t('Upload the pictures in the file of this patient (Imaging), then choose them below as the study. When the report is signed it is delivered to the clinic by itself.')} <a href={`/patients/${row.patient_id}`}>{t('Open the patient file')}</a></small>}
    {ask && <div className="banner warn"><Field label={t('Reason (the clinic will read it)')}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field><div className="row"><button type="button" className="btn" onClick={() => setAsk(false)}>{t('Keep the referral')}</button><button type="button" className="btn danger" data-act="rad-centre-cancel-go" disabled={reason.trim().length < 3 || busy} onClick={() => run(`/api/rad-referrals/${row.id}/cancel`, { reason })}>{t('Cancel this referral')}</button></div></div>}
    {msg && <div className="banner ok" data-act="rad-msg">{t(msg)} <button type="button" className="btn" onClick={reload}>{t('Close')}</button></div>}<Bad msg={err} /></div>;
}

/** Radiology centre, tab Linked clinics: the link code to give to clinics, and the clinics linked so far. */
export function RadLinkedClinicsTab() {
  const { can } = useApp(), t = useRadT(), d = useLoad<any>('/api/radiology/link'), [err, setErr] = useState('');
  const run = async (f: () => Promise<any>) => { setErr(''); try { await f(); d.reload(); } catch (e: any) { setErr(e.message); } };
  if (!d.data) return <p className="muted">{t('Loading')}</p>;
  return <div className="grid2"><div className="card"><h3>{t('Link code of this centre')}</h3>
      {d.data.code ? <><div className="linkcode" dir="ltr" data-act="rad-code">{d.data.code}</div><p className="muted">{t('Give this code to a clinic that uses Dental Hub. The clinic types it on your card in Associates, Radiology centres, and its dentists can then send you referrals. You receive the patient name, sex, year of birth and mobile number, and the clinical question.')}</p>
        {can('radiology.manage') && <button className="btn" onClick={() => run(() => api('/api/radiology/link/regenerate', { method: 'POST' }))}>{t('Make a new code')}</button>}<small className="muted"> {t('A new code does not cut clinics that are already linked.')}</small></> : <p className="muted">{t('Only someone who manages the centre can see the link code.')}</p>}<Bad msg={err} /></div>
    <div className="card"><h3>{t('Linked clinics')}</h3><table className="mini" data-act="rad-clinics"><thead><tr><th>{t('Clinic')}</th><th>{t('Since')}</th><th className="num">{t('Referrals')}</th><th /></tr></thead><tbody>
      {d.data.clinics.map((c: any) => <tr key={c.id}><td>{c.clinic_name}</td><td>{cairoDay(c.created_at)}</td><td className="num">{c.referrals}</td><td>{c.unlinked_at ? <small className="muted">{t('Ended on')} {cairoDay(c.unlinked_at)} · {t(c.unlinked_by === 'the centre' ? 'by the centre' : 'by the clinic')}</small> : can('radiology.manage') ? <button className="btn" onClick={() => run(() => api(`/api/radiology/links/${c.id}/unlink`, { method: 'POST' }))}>{t('End the link')}</button> : null}</td></tr>)}
      {!d.data.clinics.length && <tr><td colSpan={4} className="muted">{t('No clinic is linked yet')}</td></tr>}</tbody></table></div></div>;
}

/** Radiology centre, tab Prices: the centre's price per picture type, and the price given to one linked clinic. */
export function RadPricesTab() {
  const { can } = useApp(), t = useRadT(), links = useLoad<any>('/api/radiology/link'), [link, setLink] = useState(''), d = useLoad<any>(`/api/radiology/prices${link ? `?link=${link}` : ''}`), [edit, setEdit] = useState<Record<string, string>>({}), [err, setErr] = useState('');
  const live = (links.data?.clinics ?? []).filter((c: any) => !c.unlinked_at), manage = can('radiology.manage');
  const save = async (image_type: string, key: string, price: string, forClinic: boolean) => { setErr(''); try { await api('/api/radiology/prices', { method: 'PUT', body: { image_type, price: price === '' ? null : Number(price), link_id: forClinic ? link : undefined } }); setEdit((e) => { const n = { ...e }; delete n[key]; return n; }); d.reload(); } catch (e: any) { setErr(e.message); } };
  const cell = (p: any, forClinic: boolean) => { const key = `${p.image_type}:${forClinic ? 'c' : 'b'}`, cur = forClinic ? p.clinic_price : p.price, val = edit[key] ?? (cur == null ? '' : String(Number(cur)));
    return <span className="row radprice"><input className="input" type="number" min="0" dir="ltr" disabled={!manage} aria-label={`${p.image_type} ${forClinic ? 'clinic' : 'base'}`} placeholder={forClinic ? t('Centre price') : ''} value={val} onChange={(e) => setEdit({ ...edit, [key]: e.target.value })} />{edit[key] !== undefined && manage && <button type="button" className="btn small primary" data-act={`rad-price-save-${p.image_type}-${forClinic ? 'c' : 'b'}`} onClick={() => save(p.image_type, key, edit[key], forClinic)}>{t('Save')}</button>}</span>; };
  return <div className="panel radsent"><div className="row"><Field label={t('Price for one linked clinic')}><select className="input" data-act="rad-price-clinic" value={link} onChange={(e) => { setLink(e.target.value); setEdit({}); }}><option value="">{t('Only the centre prices')}</option>{live.map((c: any) => <option key={c.id} value={c.id}>{c.clinic_name}</option>)}</select></Field></div>
    <table className="mini" data-act="rad-prices"><thead><tr><th>{t('Picture type')}</th><th>{t('Centre price')} (EGP)</th>{link && <th>{t('Price for this clinic')} (EGP)</th>}</tr></thead><tbody>{(d.data?.types ?? []).map((p: any) => <tr key={p.image_type}><td>{t(p.image_type)}</td><td>{cell(p, false)}</td>{link && <td>{cell(p, true)}</td>}</tr>)}</tbody></table>
    <small className="muted">{t('A referral from a clinic takes the price of that clinic when one is set, otherwise the centre price. A clinic reads only the price it pays, never the price of another clinic. Leave the clinic price empty to go back to the centre price.')}</small><Bad msg={err || d.error} /></div>;
}

/** Radiology centre, tab Statements: one statement per clinic and month for the referrals the clinic pays; issuing it makes one bill in the clinic. */
export function RadStatementsTab() {
  const { can } = useApp(), t = useRadT(), links = useLoad<any>('/api/radiology/link'), list = useLoad<any[]>('/api/radiology/statements'), [link, setLink] = useState(''), [month, setMonth] = useState(thisMonth()), [open, setOpen] = useState<string | null>(null), [err, setErr] = useState('');
  const can1 = useLoad<any>(link && /^\d{4}-\d{2}$/.test(month) ? `/api/radiology/statements/billable?link=${link}&month=${month}` : null, [list.data?.length]), manage = can('radiology.manage');
  const make = async () => { setErr(''); try { const s = await api('/api/radiology/statements', { method: 'POST', body: { link_id: link, month } }); list.reload(); setOpen(s.id); } catch (e: any) { setErr(e.message); } };
  return <div className="col"><div className="panel radsent"><b>{t('New statement')}</b><small className="muted">{t('For a clinic that pays by statement: the delivered referrals of one month. A referral can be on one statement only.')}</small>
      <div className="row"><Field label={t('Clinic')}><select className="input" data-act="rad-st-clinic" value={link} onChange={(e) => setLink(e.target.value)}><option value="">·</option>{(links.data?.clinics ?? []).map((c: any) => <option key={c.id} value={c.id}>{c.clinic_name}{c.unlinked_at ? ` (${t('link ended')})` : ''}</option>)}</select></Field>
        <Field label={t('Month')}><input className="input" type="month" dir="ltr" value={month} onChange={(e) => setMonth(e.target.value)} /></Field></div>
      {can1.data && <><table className="mini" data-act="rad-billable"><thead><tr><th>{t('Referral')}</th><th>{t('Clinic referral')}</th><th>{t('Picture type')}</th><th>{t('Delivered on')}</th><th className="num">{t('Price')}</th></tr></thead><tbody>{can1.data.rows.map((r: any) => <tr key={r.id}><td>#{r.number}</td><td>#{r.order_number}</td><td>{t(r.image_type)}</td><td>{cairoDay(r.delivered_on)}</td><td className="num">{egp(r.price)}</td></tr>)}
        {!can1.data.rows.length && <tr><td colSpan={5} className="muted">{t('Nothing to bill for this clinic in this month.')}</td></tr>}</tbody>{!!can1.data.rows.length && <tfoot><tr><td colSpan={4}>{t('Total')}</td><td className="num"><b>{egp(can1.data.total)}</b></td></tr></tfoot>}</table>
        {manage && !!can1.data.rows.length && <div className="row"><span className="grow" /><button className="btn primary" data-act="rad-st-make" onClick={make}>{t('Make the statement (draft)')}</button></div>}</>}<Bad msg={err || can1.error} /></div>
    <div className="panel radsent"><b>{t('Statements')}</b><table className="mini" data-act="rad-statements"><thead><tr><th>#</th><th>{t('Clinic')}</th><th>{t('Month')}</th><th className="num">{t('Referrals')}</th><th className="num">{t('Total')}</th><th className="num">{t('Paid')}</th><th>{t('Status')}</th></tr></thead><tbody>
      {(list.data ?? []).map((s: any) => <tr key={s.id} className="rowlink" tabIndex={0} onClick={() => setOpen(s.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(s.id)}><td>{s.number}</td><td>{s.clinic_name}</td><td dir="ltr">{s.month}</td><td className="num">{s.lines}</td><td className="num">{egp(s.total)}</td><td className="num">{egp(s.paid)}</td><td><PayChip s={s.pay_status} /></td></tr>)}
      {list.data && !list.data.length && <tr><td colSpan={7} className="muted">{t('No statement yet')}</td></tr>}</tbody></table></div>
    <RadBalances key={list.data?.length} />
    {open && <RadStatement id={open} onClose={() => { setOpen(null); list.reload(); }} />}</div>;
}
function PayChip({ s }: { s: string }) { const t = useRadT(); return <span className={`chip ${s === 'paid' ? 'green' : s === 'part_paid' ? 'amber' : s === 'draft' ? '' : s === 'credit_note' ? 'teal' : 'red'}`}>{t(s === 'paid' ? 'Paid' : s === 'part_paid' ? 'Part paid' : s === 'draft' ? 'Draft' : s === 'credit_note' ? 'Credit note' : 'Unpaid')}</span>; }
function RadStatement({ id, onClose }: { id: string; onClose: () => void }) {
  const { can } = useApp(), t = useRadT(), d = useLoad<any>(`/api/radiology/statements/${id}`), [ask, setAsk] = useState(false), [err, setErr] = useState(''), s = d.data;
  const run = async (f: () => Promise<any>, close = false) => { setErr(''); try { await f(); setAsk(false); if (close) onClose(); else d.reload(); } catch (e: any) { setErr(e.message); } };
  if (!s) return <Modal title={t('Statement')} onClose={onClose}><p className="muted">{t('Loading')}</p><Bad msg={d.error} /></Modal>;
  return <Modal wide title={`${t('Statement')} #${s.number}`} onClose={onClose}>
    <div className="invsheet printable" data-act="rad-statement"><div className="row"><div className="grow"><h3>{s.centre}</h3><div>{t('Radiology statement')} <b>#{s.number}</b> · <span dir="ltr">{s.month}</span> <PayChip s={s.pay_status} /></div><div className="muted">{t('To')}: {s.clinic_name}{s.issued_on ? ` · ${t('Issued on')} ${cairoDay(s.issued_on)}` : ''}{s.issued_by ? ` · ${s.issued_by}` : ''}</div></div></div>
      <table className="mini"><thead><tr><th>{t('Referral')}</th><th>{t('Clinic referral')}</th><th>{t('Picture type')}</th><th>{t('Delivered on')}</th><th className="num">{t('Price')}</th></tr></thead><tbody>{s.lines.map((l: any, i: number) => <tr key={i}><td>#{l.referral_number}{l.note ? <small className="muted"> · {l.note === 'Cancellation charge' ? t(l.note) : l.note}</small> : null}</td><td>#{l.order_number}</td><td>{t(l.image_type)}</td><td>{cairoDay(l.delivered_on)}</td><td className="num">{egp(l.price)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={4}>{t('Total')}</td><td className="num"><b>{egp(s.total)}</b></td></tr>{s.kind !== 'credit' && <>{Number(s.carry_applied) > 0 && <tr><td colSpan={4}>{t('Credit from earlier credit notes, taken off the bill')}</td><td className="num">-{egp(s.carry_applied)}</td></tr>}{Number(s.credited) > 0 && <tr><td colSpan={4}>{t('Credit notes on this statement')}</td><td className="num">-{egp(s.credited)}</td></tr>}<tr><td colSpan={4}>{t('The clinic paid')}</td><td className="num">{egp(s.paid)}</td></tr><tr><td colSpan={4}>{t('Remaining')}</td><td className="num"><b>{egp(s.balance ?? Number(s.total) - Number(s.paid))} EGP</b></td></tr></>}</tfoot></table></div>
    <RadCredits s={s} reload={d.reload} />
    <Bad msg={err} />
    {ask && <div className="banner warn noprint">{t('Issue this statement? It will be locked and will show in the clinic as one bill.')} <div className="row"><button className="btn" onClick={() => setAsk(false)}>{t('Not now')}</button><button className="btn primary" data-act="rad-st-issue-go" onClick={() => run(() => api(`/api/radiology/statements/${id}/issue`, { method: 'POST' }))}>{t('Issue the statement')}</button></div></div>}
    <div className="row noprint"><small className="muted grow">{s.status === 'issued' ? t('Issued statements are locked. The clinic pays the bill in its own Finances and the paid amount shows here.') : t('A draft can still be deleted. Nothing shows in the clinic until it is issued.')}</small>
      {s.status === 'draft' && can('radiology.manage') && <><button className="btn danger" onClick={() => run(() => api(`/api/radiology/statements/${id}`, { method: 'DELETE' }), true)}>{t('Delete the draft')}</button><button className="btn primary" data-act="rad-st-issue" onClick={() => setAsk(true)}>{t('Issue the statement')}</button></>}
      <button className="btn" onClick={() => window.print()}>{t('Print')}</button></div>
  </Modal>;
}

/** Radiology centre, tab Numbers: referrals per linked clinic. */
export function RadClinicNumbers() {
  const t = useRadT(), d = useLoad<any[]>('/api/radiology/clinic-stats');
  if (!d.data?.length) return null;
  return <div className="card"><h3>{t('Referrals per linked clinic')}</h3><table className="mini" data-act="rad-clinic-stats"><thead><tr><th>{t('Clinic')}</th><th className="num">{t('Referrals')}</th><th className="num">{t('Delivered')}</th><th className="num">{t('Cancelled')}</th><th className="num">{t('Dentists')}</th><th className="num">{t('Hours to report')}</th><th className="num">{t('Revenue')}</th></tr></thead><tbody>
    {d.data.map((x: any) => <tr key={x.clinic}><td>{x.clinic}</td><td className="num">{x.referrals}</td><td className="num">{x.delivered}</td><td className="num">{x.cancelled}</td><td className="num">{x.dentists}</td><td className="num">{x.avg_hours_to_report ?? '·'}</td><td className="num">{egp(x.revenue)}</td></tr>)}</tbody></table></div>;
}
