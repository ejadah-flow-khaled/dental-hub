/**
 * Screens for the two last parts of the link between a clinic and a radiology centre (rules on the server in radcancel.ts).
 * Clinic side (inside a sent referral): after the patient arrived, ask the centre to cancel, withdraw the request, read the answer and the history.
 * Centre side (Radiology centre): the requests waiting for an answer with their count, the answer (accept with a charge, or refuse with a reason),
 *   credit notes on an issued statement, and what each clinic owes or has as credit.
 */
import { useState } from 'react';
import { api, cairoDay, useApp, useLoad } from '../lib';
import { Field, Modal } from '../ui/bits';
import { ar_rad } from '../ar_rad';
import { ar_rad2 } from '../ar_rad2';
import '../lab3.css';

const egp = (n: any) => Number(n || 0).toLocaleString('en', { maximumFractionDigits: 2 });
export function useRad2T() { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' && (ar_rad2[k] || ar_rad[k])) || t(k); }
const when = (at: any, lang: string) => (at ? new Date(at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
function Bad({ msg }: { msg?: string }) { const t = useRad2T(); return msg ? <div className="banner err" role="alert">{t(msg)}</div> : null; }
const AFTER_ARRIVAL = ['arrived', 'taken', 'reported'];
const EVENT: Record<string, string> = { asked: 'The clinic asked to cancel', withdrawn: 'The clinic withdrew the request', refused: 'The centre refused', accepted: 'The centre accepted' };
const STATUS: Record<string, string> = { received: 'Received', booked: 'Booked', checked_in: 'Patient arrived', acquired: 'Pictures taken', reported: 'Report signed', delivered: 'Delivered', cancelled: 'Cancelled' };

// ------------------------------------------------------------------ clinic side

/** Inside a referral the clinic sent: after the patient arrived, the request to cancel, its answer and its history. */
export function RadCancelAtClinic({ o, reload }: { o: any; reload: () => void }) {
  const { can, lang } = useApp(), t = useRad2T(), [ask, setAsk] = useState(false), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const manage = can('radiology.manage'), st = o.cancel_state as string | null, log: any[] = o.cancel_log ?? [];
  const canAsk = manage && AFTER_ARRIVAL.includes(o.state) && !o.delivered_at && st !== 'asked';
  const run = async (path: string, body?: any) => { setBusy(true); setErr(''); try { await api(path, { method: 'POST', body }); setAsk(false); setReason(''); reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  if (!st && !canAsk && !(manage && AFTER_ARRIVAL.includes(o.state))) return null;
  const clinicPays = o.payer === 'clinic';
  return <div className="lab3box" data-act="rad-cancel-box">
    {st === 'asked' && <div className="banner warn" data-cancel="asked"><b>{t('Cancellation asked, waiting for the centre')}</b><br />{t('Your reason')}: {log.filter((e) => e.event === 'asked').at(-1)?.reason}<br /><small>{t('The referral stays where it is until the centre answers. The centre may accept, with or without a charge, or refuse with a reason.')}</small>
      {manage && <div className="row"><span className="grow" /><button type="button" className="btn" data-act="rad-withdraw" disabled={busy} onClick={() => run(`/api/rad-orders/${o.id}/cancel-request/withdraw`)}>{t('Withdraw the request')}</button></div>}</div>}
    {st === 'refused' && <div className="banner err" data-cancel="refused"><b>{t('The centre refused the cancellation')}</b><br />{t("The centre's reason")}: {o.cancel_answer}<br /><small>{t('The referral goes on.')}</small></div>}
    {st === 'accepted' && <div className="banner ok" data-cancel="accepted"><b>{t('The centre accepted the cancellation')}</b><br />
      {!clinicPays ? t('The patient pays at the centre, so any charge is settled between the patient and the centre.') : Number(o.cancel_charge) > 0 ? <>{t('The centre charges')} <b dir="ltr">{egp(o.cancel_charge)} EGP</b>. {t('The charge comes on the next monthly statement, which is one bill in Expenses.')}{o.cancel_answer && <><br />{t("The centre's note")}: {o.cancel_answer}</>}</> : t('The centre charges nothing for this referral.')}</div>}
    {st === 'withdrawn' && <small className="muted">{t('You withdrew the cancellation request. The referral goes on.')}</small>}
    {canAsk && (!ask ? <div className="row"><button type="button" className="btn danger" data-act="rad-ask-cancel" onClick={() => setAsk(true)}>{t('Ask the centre to cancel')}</button> <small className="muted">{t('The patient already arrived at the centre, so the centre decides. It may charge for what was done.')}</small></div>
      : <div className="banner warn">{t('The centre will read your reason and answer: accept, with or without a charge, or refuse.')}
        <div className="row"><input className="input grow" aria-label={t('Reason of the cancellation')} placeholder={t('Reason of the cancellation')} value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" className="btn" onClick={() => setAsk(false)}>{t('Keep the referral')}</button><button type="button" className="btn danger" data-act="rad-ask-cancel-go" disabled={busy || reason.trim().length < 3} onClick={() => run(`/api/rad-orders/${o.id}/cancel-request`, { reason })}>{t('Send the request')}</button></div></div>)}
    {manage && o.delivered_at && o.state !== 'cancelled' && <small className="muted">{t('The pictures were delivered, so this referral cannot be cancelled. Ask the centre for a corrected report or a credit note.')}</small>}
    <Bad msg={err} />
    {log.length > 0 && <><b>{t('History of the cancellation request')}</b><ol className="stagelog" data-act="rad-cancel-log">{log.map((e: any, i: number) => <li key={i}><b>{t(EVENT[e.event] ?? e.event)}</b> <small>{when(e.at, lang)}{e.by ? ` · ${e.by}` : ''}{e.reason ? ` · ${e.reason}` : ''}{e.event === 'accepted' && clinicPays ? ` · ${Number(e.charge) > 0 ? `${t('charge')} ${egp(e.charge)}` : t('no charge')}${e.note ? ` · ${e.note}` : ''}` : ''}</small></li>)}</ol></>}
  </div>;
}

// ------------------------------------------------------------------ centre side

const REQ_CHIP: Record<string, string> = { open: 'amber', accepted: 'red', refused: 'green', withdrawn: 'line' };
const REQ_LABEL: Record<string, string> = { open: 'Waiting for your answer', accepted: 'Accepted, referral cancelled', refused: 'Refused, work goes on', withdrawn: 'Withdrawn by the clinic' };
function Rows({ rows, manage, onAnswer, history, inside }: { rows: any[]; manage: boolean; onAnswer: (r: any) => void; history?: boolean; inside?: boolean }) {
  const { lang } = useApp(), t = useRad2T();
  return <table className="mini lab3reqs" data-act="rad-requests"><thead><tr>{!inside && <><th className="num">{t('Referral')}</th><th>{t('Patient')}</th><th>{t('Clinic')}</th></>}<th>{t('Status when asked')}</th><th>{t("The clinic's reason")}</th><th className="num">{t('Asked on')}</th><th>{history ? t('Answer') : ''}</th></tr></thead><tbody>
    {rows.map((r) => <tr key={r.id} data-request={r.state}>{!inside && <><td className="num">#{r.referral_number}</td><td>{r.patient}</td><td>{r.clinic_name} · #{r.order_number}</td></>}<td>{t(STATUS[r.status_at_request] ?? r.status_at_request)}</td><td>{r.reason}</td><td className="num">{when(r.asked_at, lang)}</td>
      <td>{r.state === 'open' ? (manage ? <button type="button" className="btn primary small" data-act="rad-answer" onClick={() => onAnswer(r)}>{t('Answer')}</button> : <span className="chip amber">{t(REQ_LABEL.open)}</span>)
        : <><span className={`chip ${REQ_CHIP[r.state]}`}>{t(REQ_LABEL[r.state])}</span> <small className="muted">{when(r.answered_at, lang)}{r.state === 'accepted' ? ` · ${Number(r.charge) > 0 ? `${t('charge')} ${egp(r.charge)}` : t('no charge')}${r.charge_note ? ` · ${r.charge_note}` : ''}` : ''}{r.state === 'refused' ? ` · ${r.answer_reason}` : ''}</small></>}</td></tr>)}</tbody></table>;
}
/** The answer to one request: accept (and what to charge) or refuse (and why). */
function Answer({ r, onClose, onDone }: { r: any; onClose: () => void; onDone: () => void }) {
  const { lang } = useApp(), t = useRad2T(), price = Number(r.price_at_request || 0), clinicPays = r.payer === 'clinic';
  const [mode, setMode] = useState<'accept' | 'refuse'>('accept'), [charge, setCharge] = useState('none'), [amount, setAmount] = useState(''), [note, setNote] = useState(''), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const okAccept = charge === 'none' || charge === 'full' || (charge === 'amount' && Number(amount) > 0 && (!(price > 0) || Number(amount) <= price) && !!note.trim());
  const go = async () => { setBusy(true); setErr(''); try {
    if (mode === 'refuse') await api(`/api/radiology/cancel-requests/${r.id}/refuse`, { method: 'POST', body: { reason } });
    else await api(`/api/radiology/cancel-requests/${r.id}/accept`, { method: 'POST', body: { charge, amount: charge === 'amount' ? Number(amount) : undefined, note } });
    onDone(); } catch (e: any) { setErr(e.message); setBusy(false); } };
  return <Modal title={`${t('Cancellation request')} · ${t('Referral')} #${r.referral_number}`} onClose={onClose}>
    <dl className="lab3facts" data-act="rad-answer-facts"><dt>{t('Patient')}</dt><dd>{r.patient}</dd><dt>{t('Clinic')}</dt><dd>{r.clinic_name} · {t('their referral')} #{r.order_number}</dd><dt>{t('Picture type')}</dt><dd>{t(r.image_type)}</dd>
      <dt>{t('Status now')}</dt><dd>{t(STATUS[r.status] ?? r.status)}</dd><dt>{t('Who pays')}</dt><dd>{t(clinicPays ? 'The clinic pays by monthly statement' : 'The patient pays at the centre')}</dd>
      <dt>{t('Price')}</dt><dd><span dir="ltr">{egp(price)} EGP</span></dd><dt>{t('Asked on')}</dt><dd>{when(r.asked_at, lang)}</dd><dt>{t("The clinic's reason")}</dt><dd><b>{r.reason}</b></dd></dl>
    <div className="row lab3mode" role="radiogroup" aria-label={t('Your answer')}><label className="row"><input type="radio" name="mode" checked={mode === 'accept'} onChange={() => setMode('accept')} /> {t('Accept the cancellation')}</label><label className="row"><input type="radio" name="mode" checked={mode === 'refuse'} onChange={() => setMode('refuse')} /> {t('Refuse, the work goes on')}</label></div>
    {mode === 'accept' ? <div className="lablink"><b>{t('What does the centre charge for what was already done?')}</b>
        <label className="row"><input type="radio" name="charge" checked={charge === 'none'} onChange={() => setCharge('none')} /> {t('Nothing')}</label>
        {price > 0 && <label className="row"><input type="radio" name="charge" checked={charge === 'full'} onChange={() => setCharge('full')} /> {t('The full price')} ({egp(price)} EGP)</label>}
        <label className="row"><input type="radio" name="charge" checked={charge === 'amount'} onChange={() => setCharge('amount')} /> {t('An amount')}</label>
        {charge === 'amount' && <div className="grid2"><Field label={`${t('Amount')} (EGP)`}><input className="input num" type="number" min={1} max={price > 0 ? price : undefined} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field><Field label={t('Note for the clinic')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>}
        {charge !== 'amount' && <Field label={t('Note for the clinic (optional)')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
        <small className="muted">{t(clinicPays ? 'The referral is cancelled. A charge above zero goes on your next statement to this clinic.' : 'The referral is cancelled. The patient pays any charge here at the centre; the clinic is not told the amount.')}</small></div>
      : <Field label={t('Reason of the refusal, the clinic will read it')}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
    <Bad msg={err} />
    <div className="row"><span className="grow" /><button type="button" className="btn" onClick={onClose}>{t('Not now')}</button>
      {mode === 'accept' ? <button type="button" className="btn danger" data-act="rad-accept-go" disabled={busy || !okAccept} onClick={go}>{t('Accept and cancel the referral')}</button> : <button type="button" className="btn primary" data-act="rad-refuse-go" disabled={busy || reason.trim().length < 3} onClick={go}>{t('Refuse the request')}</button>}</div>
  </Modal>;
}
/** On top of the centre's referrals: the cancellation requests from clinics that wait for an answer, with their count, and the answered ones on demand. */
export function RadCancelBar({ onChange }: { onChange?: () => void }) {
  const { can } = useApp(), t = useRad2T(), d = useLoad<any>('/api/radiology/cancel-requests'), [open, setOpen] = useState<any>(null), [hist, setHist] = useState(false), manage = can('radiology.manage');
  if (!d.data) return null;
  const waiting = d.data.rows.filter((r: any) => r.state === 'open'), done = d.data.rows.filter((r: any) => r.state !== 'open');
  if (!waiting.length && !done.length) return null;
  return <div className={`lab3bar${waiting.length ? ' has' : ''}`} data-act="rad-cancel-bar" data-waiting={waiting.length}>
    {waiting.length > 0 ? <><b><span className="chip red">{waiting.length}</span> {t('Cancellation requests from clinics are waiting for your answer')}</b><small className="muted">{t('A referral with a request does not move and cannot be delivered until you answer.')}</small>
        <Rows rows={waiting} manage={manage} onAnswer={setOpen} /></> : <small className="muted">{t('No cancellation request is waiting.')}</small>}
    {done.length > 0 && <div><button type="button" className="btn small" aria-expanded={hist} onClick={() => setHist(!hist)}>{hist ? t('Hide the answered requests') : `${t('Answered requests')} (${done.length})`}</button></div>}
    {hist && <Rows rows={done} manage={manage} onAnswer={setOpen} history />}
    {open && <Answer r={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); d.reload(); onChange?.(); }} />}</div>;
}
/** Inside one referral (centre side): its cancellation requests and the answer button. */
export function RadReferralRequests({ row, reload }: { row: any; reload: () => void }) {
  const { can } = useApp(), t = useRad2T(), d = useLoad<any>(row.id && row.from_hub ? `/api/radiology/cancel-requests?referral=${row.id}` : null), [open, setOpen] = useState<any>(null);
  const rows = d.data?.rows ?? [];
  if (!rows.length) return null;
  return <div className="lab3box">{rows.some((r: any) => r.state === 'open') && <div className="banner warn"><b>{t('The clinic asked to cancel this referral')}</b> <small>{t('Answer the request first: until then the referral does not move and nothing is delivered.')}</small></div>}
    <b>{t('Cancellation requests of this referral')}</b><Rows rows={rows} manage={can('radiology.manage')} onAnswer={setOpen} history inside />
    {open && <Answer r={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); d.reload(); reload(); }} />}</div>;
}
/** A small mark on a referral row: a request is waiting. */
export function RadCancelMark({ r }: { r: any }) { const t = useRad2T(); return r.cancel_asked ? <> <span className="chip red" data-mark="rad-cancel-asked">{t('Cancellation asked')}</span></> : null; }

// ------------------------------------------------------------------ credit notes and balances (centre side)

/** Inside an issued statement: its credit notes, what is left to pay, and the form for a new credit note. */
export function RadCredits({ s, reload }: { s: any; reload: () => void }) {
  const { can } = useApp(), t = useRad2T(), [form, setForm] = useState(false);
  if (s.kind === 'credit') return <div className="banner" data-act="rad-credit-of">{t('Credit note for statement')} <b>#{s.credit_of_number}</b>{s.reason ? <> · {s.reason}</> : null}{Number(s.carried) > 0 ? <><br /><small>{t('Kept as credit for the next statement to this clinic')}: <b dir="ltr">{egp(s.carried)} EGP</b></small></> : null}</div>;
  if (s.status !== 'issued') return null;
  return <div className="lab3box" data-act="rad-credits">
    {s.credits.length > 0 && <><b>{t('Credit notes on this statement')}</b><table className="mini"><thead><tr><th>#</th><th>{t('Issued on')}</th><th>{t('Reason')}</th><th className="num">{t('Amount')}</th><th className="num">{t('Kept as credit')}</th></tr></thead><tbody>
      {s.credits.map((c: any) => <tr key={c.id}><td>{c.number}</td><td>{cairoDay(c.issued_on)}</td><td>{c.reason}</td><td className="num">{egp(c.total)}</td><td className="num">{Number(c.carried) > 0 ? egp(c.carried) : ''}</td></tr>)}</tbody></table></>}
    {Number(s.credit_waiting) > 0 && <small className="muted">{t('Credit waiting for the next statement to this clinic')}: <b dir="ltr">{egp(s.credit_waiting)} EGP</b></small>}
    {can('radiology.manage') && s.lines.some((l: any) => Number(l.left) > 0) && (!form ? <div className="row"><button type="button" className="btn" data-act="rad-credit" onClick={() => setForm(true)}>{t('Make a credit note')}</button> <small className="muted">{t('An issued statement stays locked. A credit note lowers the bill of the clinic once, and both sides see it.')}</small></div>
      : <CreditForm s={s} onClose={() => setForm(false)} onDone={() => { setForm(false); reload(); }} />)}
  </div>;
}
function CreditForm({ s, onClose, onDone }: { s: any; onClose: () => void; onDone: () => void }) {
  const t = useRad2T(), [amt, setAmt] = useState<Record<string, string>>({}), [reason, setReason] = useState(''), [carry, setCarry] = useState(false), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const lines = s.lines.filter((l: any) => Number(l.left) > 0), chosen = lines.filter((l: any) => Number(amt[l.id]) > 0), total = chosen.reduce((n: number, l: any) => n + Number(amt[l.id]), 0);
  const owed = Math.max(0, Number(s.balance)), over = Math.round((total - owed) * 100) / 100, bad = chosen.some((l: any) => Number(amt[l.id]) > Number(l.left));
  const go = async () => { setBusy(true); setErr(''); try { await api(`/api/radiology/statements/${s.id}/credit`, { method: 'POST', body: { lines: chosen.map((l: any) => ({ line_id: l.id, amount: Number(amt[l.id]) })), reason, rest: over > 0 && carry ? 'carry' : undefined } }); onDone(); } catch (e: any) { setErr(e.message); setBusy(false); } };
  return <div className="banner warn" data-act="rad-credit-form"><b>{t('New credit note')}</b>
    <table className="mini"><thead><tr><th>{t('Referral')}</th><th>{t('Picture type')}</th><th className="num">{t('Price')}</th><th className="num">{t('Left to credit')}</th><th className="num">{t('Credit')} (EGP)</th></tr></thead><tbody>
      {lines.map((l: any) => <tr key={l.id}><td>#{l.referral_number}{l.note ? <> <small className="muted">{l.note === 'Cancellation charge' ? t(l.note) : l.note}</small></> : null}</td><td>{t(l.image_type)}</td><td className="num">{egp(l.price)}</td><td className="num">{egp(l.left)}</td>
        <td className="num"><span className="row radprice"><input className="input num" type="number" min={0} max={Number(l.left)} dir="ltr" aria-label={`${t('Credit')} #${l.referral_number}`} value={amt[l.id] ?? ''} onChange={(e) => setAmt({ ...amt, [l.id]: e.target.value })} /><button type="button" className="btn small" onClick={() => setAmt({ ...amt, [l.id]: String(Number(l.left)) })}>{t('All')}</button></span></td></tr>)}</tbody>
      <tfoot><tr><td colSpan={4}>{t('Total of the credit note')}</td><td className="num"><b>{egp(total)}</b></td></tr><tr><td colSpan={4}>{t('The clinic still owes on this statement')}</td><td className="num">{egp(owed)}</td></tr></tfoot></table>
    <Field label={t('Reason, the clinic will read it')}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    {over > 0 && <label className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }} data-act="rad-credit-carry"><input type="checkbox" checked={carry} onChange={(e) => setCarry(e.target.checked)} /> <span>{t('This credit is larger than what the clinic still owes. Payments already made stay. Keep the rest as credit for the next statement to this clinic')}: <b dir="ltr">{egp(over)} EGP</b></span></label>}
    <Bad msg={err || (bad ? 'An amount is above what is left to credit on its line' : '')} />
    <div className="row"><span className="grow" /><button type="button" className="btn" onClick={onClose}>{t('Not now')}</button><button type="button" className="btn primary" data-act="rad-credit-go" disabled={busy || !chosen.length || bad || reason.trim().length < 3 || (over > 0 && !carry)} onClick={go}>{t('Issue the credit note')}</button></div></div>;
}
/** Statements tab: per clinic, what was billed, credited and paid, what is still owed, and the credit waiting for the next statement. */
export function RadBalances() {
  const t = useRad2T(), d = useLoad<any[]>('/api/radiology/balances');
  if (!d.data?.length) return null;
  return <div className="panel radsent"><b>{t('Balance per clinic')}</b><table className="mini" data-act="rad-balances"><thead><tr><th>{t('Clinic')}</th><th className="num">{t('Billed')}</th><th className="num">{t('Credit notes')}</th><th className="num">{t('Paid')}</th><th className="num">{t('Still owed')}</th><th className="num">{t('Credit waiting')}</th></tr></thead><tbody>
    {d.data.map((x: any) => <tr key={x.link_id}><td>{x.clinic_name}{x.ended ? <small className="muted"> ({t('link ended')})</small> : null}</td><td className="num">{egp(x.billed)}</td><td className="num">{egp(x.credited)}</td><td className="num">{egp(x.paid)}</td><td className="num"><b>{egp(x.owed)}</b></td><td className="num">{Number(x.credit_waiting) > 0 ? egp(x.credit_waiting) : ''}</td></tr>)}</tbody></table>
    <small className="muted">{t('Still owed is what is billed, less credit notes and payments. Credit waiting comes off the next statement to that clinic by itself.')}</small></div>;
}
