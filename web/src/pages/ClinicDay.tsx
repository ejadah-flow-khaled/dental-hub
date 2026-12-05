/**
 * What blocks a real clinic day on the patient side, on screen:
 *  - MailAttachments: the attachments of one incoming email: open (fetched from the mailbox on demand), download, show (pictures and PDFs), save to the patient file.
 *  - AttachmentRules: IT's limits for attachments (in Settings, Messaging).
 *  - EmailFixList: the CRM tab "Addresses to fix"; EmailFixBar: the same item in the patient file. Correct, confirm, no email, give to a person.
 *  - ClinicTwoFactor: in Settings, Permission groups: two factor login required for everyone in this clinic.
 * The Arabic of these screens is in ar_day.ts.
 */
import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, cairoDay, useApp, useLoad } from '../lib';
import { ar_day } from '../ar_day';
import { Field } from '../ui/bits';

export function useTd() { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' ? ar_day[k] ?? t(k) : t(k)); }
/** Sentences of the server with a variable part: the fixed part is translated, names and numbers stay as they are. */
const PATTERNS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^Refused: this is a (.+)\. Programs and scripts that come by email are never opened or downloaded here$/, (m) => `${ar_day['Refused: this is a']} ${ar_day[m[1]] ?? m[1]}. ${ar_day['Programs and scripts that come by email are never opened or downloaded here']}`],
  [/^Refused: (.+)\. Archives can hide programs\. IT can allow archives in the mailbox settings$/, (m) => `${ar_day['Refused:']} ${ar_day[m[1]] ?? m[1]}. ${ar_day['Archives can hide programs. IT can allow archives in the mailbox settings']}`],
  [/^Refused: (.+)\. IT can allow such files in the mailbox settings$/, (m) => `${ar_day['Refused:']} ${ar_day[m[1]] ?? m[1]}. ${ar_day['IT can allow such files in the mailbox settings']}`],
  [/^Refused: the attachment is larger than the limit of (\d+) MB set by IT$/, (m) => ar_day['Refused: the attachment is larger than the limit of {n} MB set by IT'].replace('{n}', m[1])],
  [/^Refused: the attachments of this message are larger than the limit of (\d+) MB per message set by IT$/, (m) => ar_day['Refused: the attachments of this message are larger than the limit of {n} MB per message set by IT'].replace('{n}', m[1])],
  [/^The mailbox could not be read to fetch the attachment: (.*)$/, (m) => `${ar_day['The mailbox could not be read to fetch the attachment:']} ${m[1]}`],
];
export function useSayDay() {
  const { lang } = useApp(), td = useTd();
  return (s: string) => { if (lang !== 'ar' || !s) return s; if (ar_day[s]) return ar_day[s]; for (const [re, f] of PATTERNS) { const m = s.match(re); if (m) return f(m); } return td(s); };
}
const kb = (n: number | null | undefined) => (n === null || n === undefined ? '' : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ---------- attachments of one incoming email

export function MailAttachments({ msgId, hasPatient }: { msgId: string; hasPatient: boolean }) {
  const td = useTd(), say = useSayDay(), { can } = useApp(), { data, reload } = useLoad<any>(`/api/messaging/inbox/${msgId}/attachments`, [msgId]);
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [saved, setSaved] = useState<Record<string, string>>({});
  if (!data) return null;
  const url = (part: string, mode: string) => `/api/messaging/inbox/${msgId}/attachments/${encodeURIComponent(part)}/file${mode === 'preview' ? '?mode=preview' : ''}`;
  const run = async (part: string, f: () => Promise<any>) => { setErr(''); setBusy(part); try { await f(); reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(''); } };
  return <div className="col mailatt" data-box="mail-attachments" style={{ gap: 4 }}>
    <small className="muted">{td('Attachments')} · {td('opened only when you ask, at most')} <span className="num">{data.limit_mb}</span> MB</small>
    {data.attachments.map((x: any) => <div key={x.part ?? x.name} className="row" data-att={x.part} style={{ gap: 6, flexWrap: 'wrap' }}>
      <span dir="auto" className="grow" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{x.inline ? `${td('Picture inside the message')}: ` : ''}<bdi dir="auto">{x.name}</bdi> <small className="muted num">{kb(x.size)}</small></span>
      {x.state === 'listed' && (x.part ? <button type="button" className="btn small" data-act="att-open" disabled={busy === x.part} onClick={() => run(x.part, () => api(`/api/messaging/inbox/${msgId}/attachments/${encodeURIComponent(x.part)}/fetch`, { method: 'POST' }))}>{busy === x.part ? td('Fetching from the mailbox') : td('Open')}</button> : <small className="muted">{td('Read before attachments could be fetched')}</small>)}
      {x.state === 'fetched' && <>
        {x.preview && <a className="btn small" data-act="att-show" href={url(x.part, 'preview')} target="_blank" rel="noopener noreferrer">{td('Show')}</a>}
        <a className="btn small" data-act="att-download" href={url(x.part, 'download')}>{td('Download')}</a>
        {x.save && hasPatient && can('imaging.upload') && (x.saved_study_id || saved[x.part] ? <span className="chip teal">{td('In the patient file')}</span>
          : <button type="button" className="btn small" data-act="att-save" disabled={busy === x.part} onClick={() => run(x.part, async () => { const r = await api(`/api/messaging/inbox/${msgId}/attachments/${encodeURIComponent(x.part)}/save`, { method: 'POST' }); setSaved({ ...saved, [x.part]: r.study_id }); })}>{td('Save to the patient file')}</button>)}
        {x.save && !hasPatient && <small className="muted">{td('Link the message to a patient to save it in the file')}</small>}
      </>}
      {(x.state === 'refused' || x.state === 'gone') && <small className="bad" dir="auto" role="status">{say(x.reason)}</small>}
    </div>)}
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
  </div>;
}

/** IT's limits for attachments, beside the mailbox settings. */
export function AttachmentRules() {
  const td = useTd(), say = useSayDay(), { data } = useLoad<any>('/api/messaging/attachment-rules'), [v, setV] = useState<any>(null), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  useEffect(() => { if (data) setV({ ...data }); }, [data]);
  if (!v) return null;
  const save = async () => { setErr(''); setMsg(''); try { setV(await api('/api/messaging/attachment-rules', { method: 'PUT', body: v })); setMsg(td('Saved')); } catch (e: any) { setErr(e.message); } };
  return <section className="panel col" data-box="attachment-rules" style={{ gap: 8 }}>
    <h3>{td('Attachments of incoming mail')}</h3>
    <small className="muted">{td('An attachment is fetched from the mailbox only when a person opens it. Programs and scripts are always refused. What a file is comes from its content, not its name. The server never opens a file: pictures and PDFs are shown in the browser, everything else is only downloaded.')}</small>
    <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
      <Field label={td('Largest attachment (MB)')}><input className="input num" type="number" min={1} max={50} style={{ maxWidth: 120 }} value={v.attach_max_mb} onChange={(e) => setV({ ...v, attach_max_mb: Number(e.target.value) })} /></Field>
      <Field label={td('Largest message, all attachments together (MB)')}><input className="input num" type="number" min={1} max={100} style={{ maxWidth: 120 }} value={v.message_max_mb} onChange={(e) => setV({ ...v, message_max_mb: Number(e.target.value) })} /></Field>
    </div>
    <label className="row"><input type="checkbox" checked={!!v.allow_archives} onChange={(e) => setV({ ...v, allow_archives: e.target.checked })} />{td('Allow archives (ZIP, RAR and the like) and Office files that can carry macros to be downloaded')}</label>
    <div className="row"><span className="grow" />{msg && <span className="chip teal">{msg}</span>}<button type="button" className="btn primary" data-act="att-rules-save" onClick={save}>{td('Save')}</button></div>
    {err && <div className="banner err" role="alert">{say(err)}</div>}
  </section>;
}

// ---------- email addresses to fix

const KIND: Record<string, string> = { refused: 'The mail server refused the address', delays: 'Three delays in three days' };
const STATE: Record<string, string> = { open: 'Still open', corrected: 'Corrected', confirmed: 'Confirmed as right', no_email: 'No email' };

/** The three ways to close an item, used by the list and by the patient file. */
function useResultText() { const td = useTd(); return (res: any) => res.state === 'corrected' ? `${td('Address corrected.')} ${td('Messages put in the outbox again')}: ${res.resent}` : res.state === 'confirmed' ? td('Address confirmed. Sending to it is allowed again.') : td('The patient will get no email from now on.'); }
function FixActions({ item, onDone }: { item: any; onDone: (res: any) => void }) {
  const td = useTd(), say = useSayDay(), { can } = useApp(), [mode, setMode] = useState<'' | 'correct' | 'confirm'>(''), [email, setEmail] = useState(''), [tick, setTick] = useState(false), [list, setList] = useState<any[] | null>(null), [pick, setPick] = useState<Record<string, boolean>>({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [res, setRes] = useState<any>(null);
  if (!can('patients.edit')) return null;
  const go = async (f: () => Promise<any>) => { setErr(''); setBusy(true); try { const r = await f(); setRes(r); onDone(r); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const openCorrect = async () => { setMode('correct'); setEmail(''); try { const l = await api<any[]>(`/api/messaging/email-fix/${item.id}/resendable`); setList(l); setPick(Object.fromEntries(l.filter((x) => x.can_resend).map((x) => [x.id, true]))); } catch (e: any) { setErr(e.message); } };
  if (res) return null;   // the list or the patient file shows the result
  return <div className="col" style={{ gap: 6 }}>
    {!mode && <div className="row noprint" style={{ gap: 6, flexWrap: 'wrap' }}>
      <button type="button" className="btn small primary" data-act="fix-correct" onClick={openCorrect}>{td('Correct the address')}</button>
      <button type="button" className="btn small" data-act="fix-confirm" onClick={() => { setMode('confirm'); setTick(false); }}>{td('The address is right')}</button>
      <button type="button" className="btn small" data-act="fix-noemail" disabled={busy} onClick={() => go(() => api(`/api/messaging/email-fix/${item.id}/no-email`, { method: 'POST' }))}>{td('No email for this patient')}</button></div>}
    {mode === 'correct' && <div className="col" style={{ gap: 6 }}>
      <Field label={td('The corrected address')}><input className="input" type="email" dir="ltr" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      {list && list.length > 0 && <div className="col" data-box="resend" style={{ gap: 4 }}><b>{td('Send again to the new address')}</b>
        {list.map((x) => <label key={x.id} className="row" style={{ gap: 6, alignItems: 'flex-start' }}><input type="checkbox" disabled={!x.can_resend} checked={!!pick[x.id]} onChange={(e) => setPick({ ...pick, [x.id]: e.target.checked })} />
          <span className="grow" dir="auto"><small className="muted num">{cairoDay(x.created_at)}</small> · {td(({ reminder: 'Appointment reminder', campaign: 'Campaign', plan_link: 'Treatment plan link', portal: 'Portal code', invoice: 'Invoice', free_text: 'Message', test: 'Test' } as any)[x.purpose] ?? x.purpose)}: {x.subject || x.body.slice(0, 60)}{!x.can_resend && <small className="muted"> · {say(x.why_not)}</small>}</span></label>)}</div>}
      <div className="row" style={{ gap: 6 }}><span className="grow" /><button type="button" className="btn small" onClick={() => setMode('')}>{td('Cancel')}</button>
        <button type="button" className="btn small primary" data-act="fix-correct-save" disabled={busy || !email.trim()} onClick={() => go(() => api(`/api/messaging/email-fix/${item.id}/correct`, { method: 'POST', body: { email, resend: Object.keys(pick).filter((k) => pick[k]) } }))}>{td('Save the address')}</button></div></div>}
    {mode === 'confirm' && <div className="col" style={{ gap: 6 }}>
      <label className="row"><input type="checkbox" checked={tick} onChange={(e) => setTick(e.target.checked)} />{td('I checked this address with the patient and it is written right')}</label>
      <div className="row" style={{ gap: 6 }}><span className="grow" /><button type="button" className="btn small" onClick={() => setMode('')}>{td('Cancel')}</button>
        <button type="button" className="btn small primary" data-act="fix-confirm-save" disabled={busy || !tick} onClick={() => go(() => api(`/api/messaging/email-fix/${item.id}/confirm`, { method: 'POST', body: { confirm: true } }))}>{td('Confirm')}</button></div></div>}
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
  </div>;
}

export function EmailFixList() {
  const td = useTd(), { can } = useApp(), [state, setState] = useState('open'), { data, reload } = useLoad<any[]>(`/api/messaging/email-fix?state=${state}`, [state]), users = useLoad<any[]>(can('messages.send') ? '/api/messaging/inbox/users' : null).data ?? [];
  const [open, setOpen] = useState<string | null>(null), [notice, setNotice] = useState(''), result = useResultText();
  const assign = (id: string, user_id: string) => api(`/api/messaging/email-fix/${id}/assign`, { method: 'POST', body: { user_id: user_id || null } }).then(reload);
  return <div className="col" data-box="email-fix" style={{ gap: 10 }}>
    <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}><p className="muted grow" style={{ margin: 0 }}>{td('Email addresses that came back. Nothing more is sent to a refused address until a person corrects it, confirms it with the patient, or switches the patient to no email.')}</p>
      <select className="input" aria-label={td('Show')} style={{ maxWidth: 200 }} value={state} onChange={(e) => setState(e.target.value)}><option value="open">{td('To fix')}</option><option value="closed">{td('Fixed')}</option></select></div>
    {notice && <div className="banner ok" role="status" dir="auto">{notice}</div>}
    {!data ? <div className="muted">{td('Loading')}</div> : !data.length ? <div className="muted" role="status">{state === 'open' ? td('No address to fix.') : td('Nothing fixed yet.')}</div> :
      <table className="table"><thead><tr><th>{td('Patient')}</th><th>{td('Address')}</th><th>{td('What happened')}</th><th>{td('Last time')}</th><th>{state === 'open' ? td('Given to') : td('Result')}</th></tr></thead>
        <tbody>{data.map((f) => <Fragment key={f.id}><tr className="click" data-fix={f.id} onClick={() => setOpen(open === f.id ? null : f.id)}>
          <td dir="auto"><Link to={`/patients/${f.patient_id}`} onClick={(e) => e.stopPropagation()}>{f.name}</Link></td>
          <td dir="ltr" className="num" style={{ textAlign: 'start' }}>{f.address}</td>
          <td><span className={`chip ${f.kind === 'refused' ? 'red' : 'amber'}`}>{td(KIND[f.kind])}</span> <small className="muted num" dir="ltr">{f.reason}</small>{f.failed_messages > 0 && <small className="muted"> · {td('Failed messages')}: <span className="num">{f.failed_messages}</span></small>}</td>
          <td className="num">{cairoDay(f.last_at)}{f.failures > 1 && <small className="muted"> ×{f.failures}</small>}</td>
          <td onClick={(e) => e.stopPropagation()}>{state === 'open' ? (can('messages.send') ? <select className="input" aria-label={td('Given to')} value={f.assigned_to ?? ''} onChange={(e) => assign(f.id, e.target.value)}><option value="">{td('Nobody')}</option>{users.map((u: any) => <option key={u.id} value={u.id}>{u.name}</option>)}</select> : f.assigned_name ?? '')
            : <>{td(STATE[f.state])}{f.new_address && <span className="num" dir="ltr"> {f.new_address}</span>}{f.closed_by_name && <small className="muted"> · {f.closed_by_name}</small>}</>}</td></tr>
          {open === f.id && f.state === 'open' && <tr><td colSpan={5}><FixActions item={f} onDone={(r) => { setNotice(`${f.name}: ${result(r)}`); setOpen(null); reload(); }} /></td></tr>}</Fragment>)}</tbody></table>}
  </div>;
}

/** In the patient file: the open item, if any, with the same actions. */
export function EmailFixBar({ patientId, onChange }: { patientId: string; onChange?: () => void }) {
  // the server answers only users who may send or read messages; others (a dentist, for example) are not asked, so no 403 in their browser
  const { can } = useApp(), td = useTd(), [key, setKey] = useState(0), { data } = useLoad<any>(can('messages.send') || can('logs.messages.view') ? `/api/patients/${patientId}/email-fix` : null, [patientId, key]), [notice, setNotice] = useState(''), result = useResultText();
  if (!data) return notice ? <div className="banner ok" role="status" data-box="patient-email-fix">{notice}</div> : null;
  return <div className="banner warn col" role="alert" data-box="patient-email-fix" style={{ gap: 6 }}>
    <span>{td(data.kind === 'refused' ? 'The last email to this address came back: the mail server refused it. Nothing more is sent to it until the address is fixed.' : 'Mail to this address was delayed three times in three days. Check the address with the patient.')} <span className="num muted" dir="ltr">{data.address} · {data.reason}</span>{data.assigned_name && <small className="muted"> · {td('Given to')} {data.assigned_name}</small>}</span>
    <FixActions item={data} onDone={(r) => { setNotice(result(r)); setKey((k) => k + 1); onChange?.(); }} />
  </div>;
}

// ---------- two factor login required for everyone in this clinic

export function ClinicTwoFactor() {
  const td = useTd(), say = useSayDay(), { can } = useApp(), manage = can('settings.groups.manage'), { data, reload } = useLoad<any>(manage ? '/api/security/two-factor-clinic' : null);
  const [on, setOn] = useState(false), [days, setDays] = useState(0), [ask, setAsk] = useState(false), [err, setErr] = useState(''), [ok, setOk] = useState(false);
  useEffect(() => { if (data) { setOn(!!data.on); setDays(data.grace_days ?? 0); } }, [data]);
  if (!manage || !data) return null;
  const save = async (confirm = false) => { setErr(''); setOk(false); try { await api('/api/security/two-factor-clinic', { method: 'POST', body: { required: on, grace_days: on ? days : 0, confirm } }); setAsk(false); setOk(true); reload(); } catch (e: any) { setErr(e.message); setAsk(false); } };
  const changed = on !== !!data.on || (on && days !== data.grace_days), needAsk = on && !data.on && data.without_2fa > 0;
  return <fieldset className="panel col" data-box="clinic-2fa" style={{ gap: 8, marginBottom: 12 }}>
    <legend style={{ fontWeight: 600, padding: '0 6px' }}>{td('Two factor login for everyone in this clinic')}</legend>
    <div className="muted">{data.on ? `${td('On since')} ${cairoDay(data.since)}` : td('Off.')} · <b className="num">{data.without_2fa}</b> {td('of')} <b className="num">{data.users}</b> {td('people have not set it up yet')}</div>
    <label className="row"><input type="checkbox" data-act="clinic-2fa-on" checked={on} onChange={(e) => { setOn(e.target.checked); setOk(false); }} />{td('Everyone in this clinic must use two factor login, whatever their group')}</label>
    {on && <Field label={td('Grace days (0 to 30)')}><input className="input num" type="number" min={0} max={30} style={{ maxWidth: 120 }} value={days} onChange={(e) => { setDays(Math.max(0, Math.min(30, Math.round(Number(e.target.value) || 0)))); setOk(false); }} /></Field>}
    <small className="muted">{td('It works like the rule of a group, for every member: a reminder during the grace days, then only the set up steps open until it is done. When a group rule has an earlier deadline, the earlier one counts. IT can reset two factor for a lost phone.')}</small>
    {!data.me_enabled && <small className="bad">{td('Turn on two factor login for your own account first (My account), then switch the rule on.')}</small>}
    {ask && <div className="banner warn" role="alertdialog"><b className="num">{data.without_2fa}</b> {td('of')} <b className="num">{data.users}</b> {td('people will have to set up two factor login')} {days === 0 ? td('at once: they can do nothing else until it is done.') : <>{td('within these days')}: <b className="num">{days}</b>.</>}
      <div className="row" style={{ marginTop: 8 }}><span className="grow" /><button type="button" className="btn" onClick={() => setAsk(false)}>{td('Cancel')}</button><button type="button" className="btn primary" data-act="clinic-2fa-confirm" onClick={() => save(true)}>{td('Confirm')}</button></div></div>}
    {err && <div className="banner err" role="alert">{say(err)}</div>}{ok && <div className="banner ok" role="status">{td('Rule saved')}</div>}
    {!ask && <div className="row"><span className="grow" /><button type="button" className="btn primary" data-act="clinic-2fa-save" disabled={!changed} onClick={() => (needAsk ? setAsk(true) : save())}>{td('Save the rule')}</button></div>}
  </fieldset>;
}
