/**
 * Screens for the last part of the link between a clinic and a lab organisation.
 * Clinic side (inside a lab order): ask the lab to cancel an order it already started, withdraw the request, read the lab's answer and the history,
 * and see the lab's photos of the finished work.
 * Lab side (Lab production): the cancellation requests waiting for an answer with a count, the answer (accept with a charge, or refuse with a reason),
 * the photos of a case, and the rule "photos required before shipping".
 * The rules live on the server (labcancel.ts). Only order facts and pictures of the work are shown, never a patient name from the other organisation.
 */
import { useRef, useState } from 'react';
import { api, srv, useApp, useLoad } from '../lib';
import { Field, Modal } from '../ui/bits';
import { ar_lab3 } from '../ar_lab3';
import '../lab3.css';

export const BEFORE_MILLING = ['received', 'design', 'design_approved'];
const egp = (n: any) => Number(n || 0).toLocaleString('en', { maximumFractionDigits: 2 });
/** The texts of these screens are kept in their own Arabic file; anything else falls back to the app's dictionary. */
export function useLab3T() { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' && ar_lab3[k]) || t(k); }
const when = (at: any, lang: string) => (at ? new Date(at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
function Bad({ msg }: { msg?: string }) { const t = useLab3T(); return msg ? <div className="banner err" role="alert">{t(msg)}</div> : null; }
const EVENT: Record<string, string> = { asked: 'The clinic asked to cancel', withdrawn: 'The clinic withdrew the request', refused: 'The lab refused', accepted: 'The lab accepted' };

// ------------------------------------------------------------------ clinic side

/** Inside a lab order that is at the lab on the hub: the cancellation request and its history, and the lab's photos of the finished work. */
export function OrderAtLab({ row, reload }: { row: any; reload?: () => void }) {
  const { can, lang } = useApp(), t = useLab3T(), d = useLoad<any>(row.id && row.hub_case_id ? `/api/lab-orders/${row.id}/at-lab` : null);
  const [ask, setAsk] = useState(false), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [big, setBig] = useState<any>(null), [changed, setChanged] = useState(false);
  if (!row.id || !row.hub_case_id || !d.data) return null;
  const x = d.data, c = x.cancel, stage = x.stage as string, manage = can('lab.manage');
  const canAsk = manage && !BEFORE_MILLING.includes(stage) && !['delivered', 'cancelled'].includes(stage) && !['canceled', 'received', 'delivered'].includes(x.status) && c.state !== 'asked';
  const run = async (f: () => Promise<any>) => { setBusy(true); setErr(''); try { await f(); setAsk(false); setReason(''); setChanged(true); d.reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const src = (p: any) => `/api/lab-orders/${row.id}/photos/${p.id}`;
  return <div className="lab3box">
    {c.state === 'asked' && <div className="banner warn" data-cancel="asked"><b>{t('Cancellation asked, waiting for the lab')}</b><br />{t('Your reason')}: {c.reason}<br /><small>{t('The order goes on until the lab answers. The lab may accept, with or without a charge, or refuse with a reason.')}</small>
      {manage && <div className="row"><span className="grow" /><button type="button" className="btn" disabled={busy} onClick={() => run(() => api(`/api/lab-orders/${row.id}/cancel-request/withdraw`, { method: 'POST' }))}>{t('Withdraw the request')}</button></div>}</div>}
    {c.state === 'refused' && <div className="banner err" data-cancel="refused"><b>{t('The lab refused the cancellation')}</b><br />{t("The lab's reason")}: {c.answer}<br /><small>{t('The order goes on.')}</small></div>}
    {c.state === 'accepted' && <div className="banner ok" data-cancel="accepted"><b>{t('The lab accepted the cancellation')}</b><br />
      {Number(c.charge) > 0 ? <>{t('The lab charges')} <b>{egp(c.charge)} EGP</b>. {t('The charge comes on a lab invoice, which becomes one bill in Expenses.')}{c.answer && <><br />{t("The lab's note")}: {c.answer}</>}</> : t('The lab charges nothing for this order.')}</div>}
    {c.state === 'withdrawn' && <small className="muted">{t('You withdrew the cancellation request. The order goes on.')}</small>}
    {canAsk && (!ask ? <div><button type="button" className="btn danger" data-act="ask-cancel" onClick={() => setAsk(true)}>{t('Ask the lab to cancel this order')}</button> <small className="muted">{t('The lab already started this case, so it decides. It may charge for the work done.')}</small></div>
      : <div className="banner warn">{t('The lab already started milling this case. It will see your reason and answer: accept, with or without a charge for the work done, or refuse.')}
        <div className="row"><input className="input grow" aria-label={t('Reason of the cancellation')} placeholder={t('Reason of the cancellation')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" className="btn" onClick={() => setAsk(false)}>{t('Keep the order')}</button><button type="button" className="btn danger" disabled={busy || !reason.trim()} onClick={() => run(() => api(`/api/lab-orders/${row.id}/cancel-request`, { method: 'POST', body: { reason } }))}>{t('Send the request')}</button></div></div>)}
    <Bad msg={err} />
    {changed && reload && <div className="row"><span className="grow" /><button type="button" className="btn" data-act="close-order" onClick={reload}>{t('Close')}</button></div>}
    {c.log.length > 0 && <><b>{t('History of the cancellation request')}</b><ol className="stagelog">{c.log.map((e: any, i: number) => <li key={i}><b>{t(EVENT[e.event] ?? e.event)}</b> <small>{when(e.at, lang)}{e.by ? ` · ${e.by}` : ''}{e.reason ? ` · ${e.reason}` : ''}{e.event === 'accepted' ? ` · ${Number(e.charge) > 0 ? `${t('charge')} ${egp(e.charge)}` : t('no charge')}${e.note ? ` · ${e.note}` : ''}` : ''}</small></li>)}</ol></>}
    {x.photos.length > 0 && <><b>{t('Photos from the lab')} <small className="muted">· {x.photos.length}</small></b><small className="muted">{t('Pictures of the finished work, added by the lab before shipping. They stay with the order.')}</small>
      <div className="photogrid">{x.photos.map((p: any) => <button type="button" key={p.id} className="photothumb" onClick={() => setBig(p)} aria-label={`${t('Open the photo')} ${p.name}`}><img src={src(p)} alt={p.name} loading="lazy" /></button>)}</div></>}
    {big && <Modal title={big.name} onClose={() => setBig(null)} wide><img className="photobig" src={src(big)} alt={big.name} /><small className="muted">{when(big.created_at, lang)}</small></Modal>}
  </div>;
}

/** In the clinic's list of lab orders: a request is waiting for the lab, or was refused, and how many photos the lab attached. */
export function OrderMarks({ r }: { r: any }) {
  const t = useLab3T();
  return <>{r.hub_cancel_state === 'asked' && <span className="chip amber" data-mark="cancel-asked">{t('Cancellation asked, waiting for the lab')}</span>}{r.hub_cancel_state === 'refused' && <span className="chip red">{t('Cancellation refused')}</span>}{r.hub_photos > 0 && <span className="chip teal">{r.hub_photos} {t('photos')}</span>}</>;
}

// ------------------------------------------------------------------ lab side

/** The answer to one request: accept (and what to charge) or refuse (and why). */
function AnswerRequest({ r, onClose, onDone }: { r: any; onClose: () => void; onDone: () => void }) {
  const { lang } = useApp(), t = useLab3T(), price = Number(r.price || 0);
  const [mode, setMode] = useState<'accept' | 'refuse'>('accept'), [charge, setCharge] = useState(price > 0 ? '' : 'none'), [amount, setAmount] = useState(''), [note, setNote] = useState(''), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const okAccept = charge === 'none' || charge === 'full' || (charge === 'amount' && Number(amount) > 0 && (!(price > 0) || Number(amount) <= price) && !!note.trim());
  const go = async () => { setBusy(true); setErr(''); try {
    if (mode === 'refuse') await api(`/api/labprod/cancel-requests/${r.id}/refuse`, { method: 'POST', body: { reason } });
    else await api(`/api/labprod/cancel-requests/${r.id}/accept`, { method: 'POST', body: { charge, amount: charge === 'amount' ? Number(amount) : undefined, note } });
    onDone(); } catch (e: any) { setErr(e.message); setBusy(false); } };
  return <Modal title={`${t('Cancellation request')} · ${t('Case')} #${r.case_number}`} onClose={onClose}>
    <dl className="lab3facts"><dt>{t('Clinic (client)')}</dt><dd>{r.clinic_name} · {t('their order')} #{r.order_number}</dd><dt>{t('Work')}</dt><dd>{r.product ?? ''} {(r.teeth ?? []).join(', ')}</dd>
      <dt>{t('Stage now')}</dt><dd>{t(r.stage)}</dd><dt>{t('Price of the case')}</dt><dd><span dir="ltr">{egp(price)} EGP</span></dd><dt>{t('Asked on')}</dt><dd>{when(r.asked_at, lang)}</dd><dt>{t("The clinic's reason")}</dt><dd><b>{r.reason}</b></dd></dl>
    <div className="row lab3mode" role="radiogroup" aria-label={t('Your answer')}><label className="row"><input type="radio" name="mode" checked={mode === 'accept'} onChange={() => setMode('accept')} /> {t('Accept the cancellation')}</label><label className="row"><input type="radio" name="mode" checked={mode === 'refuse'} onChange={() => setMode('refuse')} /> {t('Refuse, the work goes on')}</label></div>
    {mode === 'accept' ? <div className="lablink"><b>{t('What does the lab charge for the work already done?')}</b>
        <label className="row"><input type="radio" name="charge" checked={charge === 'none'} onChange={() => setCharge('none')} /> {t('Nothing')}</label>
        {price > 0 && <label className="row"><input type="radio" name="charge" checked={charge === 'full'} onChange={() => setCharge('full')} /> {t('The full price')} ({egp(price)} EGP)</label>}
        <label className="row"><input type="radio" name="charge" checked={charge === 'amount'} onChange={() => setCharge('amount')} /> {t('An amount')}</label>
        {charge === 'amount' && <div className="grid2"><Field label={`${t('Amount')} (EGP)`}><input className="input num" type="number" min={1} max={price > 0 ? price : undefined} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field><Field label={t('Note for the clinic')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>}
        {charge !== 'amount' && charge !== '' && <Field label={t('Note for the clinic (optional)')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
        <small className="muted">{t('The case is cancelled and leaves the board. A charge above zero is billed by your next invoice to this clinic, like a delivered case.')}</small></div>
      : <Field label={t('Reason of the refusal, the clinic will read it')}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
    <Bad msg={err} />
    <div className="row"><span className="grow" /><button type="button" className="btn" onClick={onClose}>{t('Not now')}</button>
      {mode === 'accept' ? <button type="button" className="btn danger" disabled={busy || !okAccept} onClick={go}>{t('Accept and cancel the case')}</button> : <button type="button" className="btn primary" disabled={busy || !reason.trim()} onClick={go}>{t('Refuse the request')}</button>}</div>
  </Modal>;
}
const STATE_CHIP: Record<string, string> = { open: 'amber', accepted: 'red', refused: 'green', withdrawn: 'line' };
const STATE_LABEL: Record<string, string> = { open: 'Waiting for your answer', accepted: 'Accepted, case cancelled', refused: 'Refused, work goes on', withdrawn: 'Withdrawn by the clinic' };
function RequestRows({ rows, manage, onAnswer, history }: { rows: any[]; manage: boolean; onAnswer: (r: any) => void; history?: boolean }) {
  const { lang } = useApp(), t = useLab3T();
  return <table className="mini lab3reqs"><thead><tr><th className="num">{t('Case')}</th><th>{t('Clinic (client)')}</th><th>{t('Stage when asked')}</th><th>{t("The clinic's reason")}</th><th className="num">{t('Asked on')}</th><th>{history ? t('Answer') : ''}</th></tr></thead><tbody>
    {rows.map((r) => <tr key={r.id} data-request={r.state}><td className="num">#{r.case_number}</td><td>{r.clinic_name} · #{r.order_number}</td><td>{t(r.stage_at_request)}</td><td>{r.reason}</td><td className="num">{when(r.asked_at, lang)}</td>
      <td>{r.state === 'open' ? (manage ? <button type="button" className="btn primary small" onClick={() => onAnswer(r)}>{t('Answer')}</button> : <span className="chip amber">{t(STATE_LABEL.open)}</span>)
        : <><span className={`chip ${STATE_CHIP[r.state]}`}>{t(STATE_LABEL[r.state])}</span> <small className="muted">{when(r.answered_at, lang)}{r.state === 'accepted' ? ` · ${Number(r.charge) > 0 ? `${t('charge')} ${egp(r.charge)}` : t('no charge')}${r.charge_note ? ` · ${r.charge_note}` : ''}` : ''}{r.state === 'refused' ? ` · ${r.answer_reason}` : ''}</small></>}</td></tr>)}</tbody></table>;
}
/** On top of the lab board: the cancellation requests from clinics that wait for an answer, with their count, and the answered ones on demand. */
export function CancelRequestsBar({ onChange }: { onChange?: () => void }) {
  const { can } = useApp(), t = useLab3T(), d = useLoad<any>('/api/labprod/cancel-requests'), [open, setOpen] = useState<any>(null), [hist, setHist] = useState(false), manage = can('labprod.manage');
  if (!d.data) return null;
  const waiting = d.data.rows.filter((r: any) => r.state === 'open'), done = d.data.rows.filter((r: any) => r.state !== 'open');
  if (!waiting.length && !done.length) return null;
  return <div className={`lab3bar${waiting.length ? ' has' : ''}`} data-waiting={waiting.length}>
    {waiting.length > 0 ? <><b><span className="chip red">{waiting.length}</span> {t('Cancellation requests from clinics are waiting for your answer')}</b><small className="muted">{t('A case with a request does not change stage until you answer.')}</small>
        <RequestRows rows={waiting} manage={manage} onAnswer={setOpen} /></> : <small className="muted">{t('No cancellation request is waiting.')}</small>}
    {done.length > 0 && <div><button type="button" className="btn small" aria-expanded={hist} onClick={() => setHist(!hist)}>{hist ? t('Hide the answered requests') : `${t('Answered requests')} (${done.length})`}</button></div>}
    {hist && <RequestRows rows={done} manage={manage} onAnswer={setOpen} history />}
    {open && <AnswerRequest r={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); d.reload(); onChange?.(); }} />}</div>;
}
/** Small marks on a board card or a list row: a request is waiting, and how many photos the case has. */
export function CaseMarks({ c }: { c: any }) {
  const t = useLab3T();
  return <>{c.cancel_asked && <span className="chip red" data-mark="cancel-asked">{t('Cancellation asked')}</span>}{c.photos_required && !c.photos && ['quality_check', 'ready'].includes(c.stage) && <span className="chip amber">{t('Photo needed')}</span>}{c.photos > 0 && <span className="chip teal">{c.photos} {t('photos')}</span>}</>;
}

/** Inside a lab case: the cancellation requests of this case, and the photos of the finished work. */
export function LabCaseAtClinic({ row }: { row: any }) {
  const { can, lang } = useApp(), t = useLab3T(), manage = can('labprod.manage');
  const reqs = useLoad<any>(row.id && row.from_hub ? `/api/labprod/cancel-requests?case=${row.id}` : null), ph = useLoad<any>(row.id ? `/api/labprod/cases/${row.id}/photos` : null);
  const [open, setOpen] = useState<any>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [big, setBig] = useState<any>(null), [note, setNote] = useState(''), file = useRef<HTMLInputElement>(null);
  if (!row.id) return null;
  const add = async (files: FileList | null) => { if (!files?.length) return; setBusy(true); setErr(''); setNote('');
    try { for (const f of Array.from(files)) { const r = await fetch(`/api/labprod/cases/${row.id}/photos`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': f.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(f.name) }, body: f });
      const d = await r.json().catch(() => null); if (!r.ok) throw new Error(srv(d?.message ?? `Error ${r.status}`)); if (d?.duplicate) setNote('This picture is already on the case, so it was not added again.'); } }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); if (file.current) file.current.value = ''; ph.reload(); } };
  const remove = async (p: any) => { setErr(''); try { await api(`/api/labprod/photos/${p.id}`, { method: 'DELETE' }); ph.reload(); } catch (e: any) { setErr(e.message); } };
  const p = ph.data, rows = reqs.data?.rows ?? [];
  return <div className="lab3box">
    {row.cancelled && row.cancel_charge != null && <small className="muted">{Number(row.cancel_charge) > 0 ? <>{t('Cancelled with a charge of')} <b>{egp(row.cancel_charge)} EGP</b>{row.cancel_charge_note ? ` · ${row.cancel_charge_note}` : ''}. {t('It is billed by an invoice to the clinic, like a delivered case.')}</> : t('Cancelled without a charge.')}</small>}
    {rows.length > 0 && <><b>{t('Cancellation requests of this case')}</b><RequestRows rows={rows} manage={manage} onAnswer={setOpen} history /></>}
    {open && <AnswerRequest r={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reqs.reload(); }} />}
    {p && <><b>{t('Photos of the finished work')} <small className="muted">· {p.photos.length} / {p.max}</small></b>
      <small className="muted">{row.from_hub ? t('The clinic sees these photos on its order. Add them when the case is ready or shipped.') : t('Add them when the case is ready or shipped.')}{p.required ? ` ${t('This case needs at least one photo before it is shipped.')}` : ''}</small>
      <div className="photogrid">{p.photos.map((x: any) => <div key={x.id} className="photocell"><button type="button" className="photothumb" onClick={() => setBig(x)} aria-label={`${t('Open the photo')} ${x.name}`}><img src={`/api/labprod/photos/${x.id}`} alt={x.name} loading="lazy" /></button>
          {manage && p.can_remove && <button type="button" className="btn small" onClick={() => remove(x)}>{t('Remove')}</button>}</div>)}
        {!p.photos.length && <small className="muted">{t('No photo yet')}</small>}</div>
      {manage && p.can_add && p.photos.length < p.max && <div><input ref={file} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => add(e.target.files)} /><button type="button" className="btn" data-act="add-photo" disabled={busy} onClick={() => file.current?.click()}>{busy ? t('Adding...') : `+ ${t('Add photos')}`}</button> <small className="muted">{t('JPEG, PNG or WEBP, up to 8 MB each, six per case.')}</small></div>}
      {manage && !p.can_add && p.stage !== 'delivered' && !row.cancelled && <small className="muted">{t('Photos can be added once the case reaches the ready stage.')}</small>}
      {!p.can_remove && p.photos.length > 0 && <small className="muted">{t('The case was delivered: its photos stay with the order.')}</small>}</>}
    {note && <small className="muted">{t(note)}</small>}<Bad msg={err} />
    {big && <Modal title={big.name} onClose={() => setBig(null)} wide><img className="photobig" src={`/api/labprod/photos/${big.id}`} alt={big.name} /><small className="muted">{big.created_by_name ?? ''} · {when(big.created_at, lang)}</small></Modal>}
  </div>;
}

/** Lab production, tab Linked clinics: the lab's rule for new cases, a photo before shipping. */
export function ShippingRuleCard() {
  const { can } = useApp(), t = useLab3T(), d = useLoad<any>('/api/labprod/settings'), [err, setErr] = useState(''), [mine, setMine] = useState<boolean | null>(null), manage = can('labprod.manage');
  if (!d.data) return null;
  // the tick moves at once; if the server refuses, it goes back and the reason is shown
  const set = async (on: boolean) => { setErr(''); setMine(on); try { await api('/api/labprod/settings', { method: 'POST', body: { photos_required: on } }); } catch (e: any) { setMine(null); setErr(e.message); } };
  return <div className="card" style={{ gridColumn: '1 / -1' }}><h3>{t('Photos before shipping')}</h3>
    <label className="row"><input type="checkbox" data-act="photos-required" checked={mine ?? !!d.data.photos_required} disabled={!manage} onChange={(e) => set(e.target.checked)} /> {t('New cases need at least one photo of the finished work before they are shipped')}</label>
    <p className="muted">{t('Off by default. When it is on, a new case cannot move to "shipped" or "delivered" without a photo. Cases that exist already keep their own setting, which you can change on the case.')}</p><Bad msg={err} /></div>;
}
