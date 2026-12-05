/**
 * Automatic messages on a timer (the rules and their dry run), reading the clinic's mailbox (settings for IT), and the inbox:
 * what patients answered by email, with assign, mark as read, reply through the outbox, and linking mail from an unknown address.
 * Everything here is off until the clinic switches it on.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDateTime, useApp, useLoad } from '../lib';
import { ar_auto } from '../ar_auto';
import { ar_msg } from '../ar_msg';
import { Field, Modal, PatientPicker } from '../ui/bits';
import '../automsg.css';

/** Texts of these screens: Arabic from ar_auto, then from the messaging dictionary, then the app's own. */
export function useTa() { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' ? ar_auto[k] ?? ar_msg[k] ?? t(k) : t(k)); }
/** A sentence from the server (a refusal, a reason for a skip, a mail server's answer). Known sentences are shown in Arabic; a mail server's own words stay as they came. */
const SAY_START = ['Could not reach the mail server', 'Reading the mailbox failed', 'The mail server does not accept this kind of protected connection', 'The mail came back: the address', 'The mail server reports a delay and is still trying', 'The number must be between'];
function useSay() {
  const { lang } = useApp();
  return (m: string) => { if (lang !== 'ar' || !m) return m; const d = ar_auto[m] ?? ar_msg[m]; if (d) return d; const p = SAY_START.find((x) => m.startsWith(x)); return p && ar_auto[p] ? ar_auto[p] + m.slice(p.length) : m; };
}

// ---------- automatic rules

const RULE_NAME: Record<string, string> = { reminder_1: 'First appointment reminder', reminder_2: 'Second appointment reminder', after_visit: 'Thank you after a visit', recall: 'Recall after a long time without a visit', birthday: 'Birthday greeting', balance: 'Reminder of an unpaid balance' };
const RULE_HELP: Record<string, string> = {
  reminder_1: 'Sent before the appointment to everyone whose appointment is open or confirmed. A cancelled or finished appointment gets nothing, a moved one is reminded at its new time.',
  reminder_2: 'A second, shorter reminder close to the appointment. If both reminders become due together, only this one is sent.',
  after_visit: 'Sent after the visit is marked as finished, once per patient and day. The built in text has no treatment details.',
  recall: 'Sent when this many months have passed since the last finished visit and no new appointment is booked. A patient who refused offers does not get it. Older cases stay on the reminder list for a person.',
  birthday: 'Sent on the birthday when the sending hours open. A patient who refused offers does not get it.',
  balance: 'Sent once per period to patients with an unpaid balance. The reminders are spread over the days, they do not all leave on one day.' };
const UNIT: Record<string, string> = { hours_before: 'hours before the appointment', hours_after: 'hours after the visit', months: 'months without a visit', days: 'days between two reminders' };

export function AutoRules() {
  const ta = useTa(), say = useSay(), { data, reload } = useLoad<any>('/api/messaging/auto'), [v, setV] = useState<Record<string, any>>({}), [err, setErr] = useState<Record<string, string>>({}), [ok, setOk] = useState(''), [pv, setPv] = useState<any>(null), [busy, setBusy] = useState('');
  useEffect(() => { if (data) setV(Object.fromEntries(data.rules.map((r: any) => [r.kind, { ...r }]))); }, [data]);
  if (!data || !Object.keys(v).length) return <div className="muted">{ta('Loading')}</div>;
  const set = (kind: string, k: string, x: any) => { setV({ ...v, [kind]: { ...v[kind], [k]: x } }); setOk(''); };
  const body = (r: any) => ({ is_on: !!r.is_on, channel: r.channel, amount: r.amount, send_from: r.send_from, send_to: r.send_to, lang: r.lang, template_ar: r.template_ar || null, template_en: r.template_en || null });
  const save = async (kind: string, over: any = {}) => { setErr({ ...err, [kind]: '' }); setBusy(kind); try { await api(`/api/messaging/auto/${kind}`, { method: 'PUT', body: { ...body(v[kind]), ...over } }); setOk(kind); reload(); } catch (e: any) { setErr({ ...err, [kind]: e.message }); if (over.is_on !== undefined) set(kind, 'is_on', !over.is_on); } finally { setBusy(''); } };
  const preview = async (kind: string) => { setErr({ ...err, [kind]: '' }); setBusy(`pv-${kind}`); try { const b = body(v[kind]); setPv(await api(`/api/messaging/auto/${kind}/preview`, { method: 'POST', body: { hours: 48, ...b, template_ar: b.template_ar ?? undefined, template_en: b.template_en ?? undefined } })); } catch (e: any) { setErr({ ...err, [kind]: e.message }); } finally { setBusy(''); } };
  const tpls = (list: string, lang: string) => (data.templates as any[]).filter((t) => t.kind === list && t.lang === lang);
  const shown = (r: any, lang: 'ar' | 'en') => { const pinned = lang === 'ar' ? r.template_ar : r.template_en, list = tpls(r.list, lang); return (pinned && list.find((t) => t.id === pinned)?.body) || list[0]?.body || (lang === 'ar' ? r.default_ar : r.default_en); };
  return <div className="col autoset" style={{ maxWidth: 920 }} data-box="auto-rules">
    <h2>{ta('Automatic messages')}</h2>
    <div className="banner ok">{ta('The system can send these messages by itself, through the outbox. Every rule is off until you switch it on. A message is created at the moment it is due, once, and only inside the sending hours. Before you switch a rule on, look at what it would send in the next 48 hours.')}</div>
    {!data.channels.email && <div className="banner warn">{ta('Email sending is not set up yet, so no rule can be switched on. IT sets it up above.')}</div>}
    {(data.rules as any[]).map((saved) => { const r = v[saved.kind], changed = JSON.stringify(body(r)) !== JSON.stringify(body(saved)); return <div key={r.kind} className="panel pad col" data-rule={r.kind}>
      <div className="row"><h3 className="grow">{ta(RULE_NAME[r.kind])}</h3>{saved.last7.queued + saved.last7.skipped > 0 && <small className="muted">{ta('Last 7 days')}: <b className="num">{saved.last7.queued}</b> {ta('sent')}, <b className="num">{saved.last7.skipped}</b> {ta('skipped')}</small>}
        <span className={`chip ${saved.is_on ? 'green' : ''}`}>{ta(saved.is_on ? 'Switched on' : 'Switched off')}</span></div>
      <small className="muted">{ta(RULE_HELP[r.kind])}</small>
      <div className="autogrid">
        {r.unit !== 'none' && <Field label={ta(UNIT[r.unit])}><input className="input num" type="number" min={r.min} max={r.max} value={r.amount} onChange={(e) => set(r.kind, 'amount', e.target.value)} /></Field>}
        <Field label={ta('Channel')}><select className="input" value={r.channel} onChange={(e) => set(r.kind, 'channel', e.target.value)}><option value="email">{ta('Email')}</option>{(data.channels.whatsapp || r.channel === 'whatsapp') && <option value="whatsapp">{ta('WhatsApp')}</option>}</select></Field>
        <Field label={ta('Send from')}><input className="input" type="time" value={r.send_from} onChange={(e) => set(r.kind, 'send_from', e.target.value)} /></Field>
        <Field label={ta('Send until')}><input className="input" type="time" value={r.send_to} onChange={(e) => set(r.kind, 'send_to', e.target.value)} /></Field>
        <Field label={ta('Language of the text')}><select className="input" value={r.lang} onChange={(e) => set(r.kind, 'lang', e.target.value)}><option value="auto">{ta('By the patient (Arabic for an Arabic name)')}</option><option value="ar">{ta('Always Arabic')}</option><option value="en">{ta('Always English')}</option></select></Field>
        {(['ar', 'en'] as const).map((l) => <Field key={l} label={ta(l === 'ar' ? 'Arabic text' : 'English text')}><select className="input" value={(l === 'ar' ? r.template_ar : r.template_en) ?? ''} onChange={(e) => set(r.kind, l === 'ar' ? 'template_ar' : 'template_en', e.target.value || null)}>
          <option value="">{ta(tpls(r.list, l).length ? 'The first message template of this kind' : 'The built in text')}</option>{tpls(r.list, l).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>)}
      </div>
      {!data.channels.whatsapp && <small className="muted">{ta('WhatsApp from the system is switched off, so automatic messages go by email only.')}</small>}
      <div className="autotext"><div dir="rtl" lang="ar">{shown(r, 'ar')}</div><div dir="ltr" lang="en">{shown(r, 'en')}</div></div>
      {r.unit.startsWith('hours_b') && <small className="muted">{ta('A reminder that would fall outside the sending hours leaves at the closing time before it, never after the appointment.')}</small>}
      {err[r.kind] && <div className="banner err" role="alert" dir="auto">{say(err[r.kind])}</div>}
      <div className="row"><button type="button" className="btn" data-act="preview" disabled={!!busy} onClick={() => preview(r.kind)}>{ta('What would be sent in the next 48 hours')}</button><span className="grow" />
        {ok === r.kind && !changed && <span className="chip green">{ta('Saved')}</span>}
        {changed && <button type="button" className="btn" data-act="save-rule" disabled={!!busy} onClick={() => save(r.kind)}>{ta('Save the changes')}</button>}
        {saved.is_on ? <button type="button" className="btn" data-act="rule-off" disabled={!!busy} onClick={() => save(r.kind, { is_on: false })}>{ta('Switch off')}</button>
          : <button type="button" className="btn primary" data-act="rule-on" disabled={!!busy || !data.channels.email} onClick={() => save(r.kind, { is_on: true })}>{ta('Switch on')}</button>}</div>
    </div>; })}
    {pv && <Modal wide title={`${ta(RULE_NAME[pv.kind])}: ${ta('the next 48 hours')}`} onClose={() => setPv(null)}>
      <p className="row" role="status"><span className="chip green">{pv.will_send} {ta('would be sent')}</span><span className="chip amber">{pv.will_skip} {ta('would be skipped')}</span><span className="muted">{ta('This is a dry run. Nothing was sent and nothing was written.')}</span></p>
      <div className="tablewrap"><table className="data"><thead><tr><th>{ta('Patient')}</th><th>{ta('When')}</th><th>{ta('Message')}</th></tr></thead><tbody>
        {pv.items.map((i: any) => <tr key={i.key} style={i.skip ? { opacity: 0.7 } : undefined}><td>{i.name}<div className="num muted" dir="ltr">{i.to}</div></td><td className="num">{i.skip ? <span className="chip amber">{ta('Skipped')}</span> : fmtDateTime(i.send_at)}</td><td dir="auto" style={{ whiteSpace: 'normal', minWidth: 300 }}>{i.skip ? <i>{say(i.skip)}</i> : i.text}</td></tr>)}
        {!pv.items.length && <tr><td colSpan={3} className="muted">{ta('Nobody is due in the next 48 hours.')}</td></tr>}</tbody></table></div>
    </Modal>}
  </div>;
}

// ---------- reading the mailbox (IT)

export function MailboxBox() {
  const ta = useTa(), say = useSay(), { data, reload } = useLoad<any>('/api/messaging/inbox/settings'), [v, setV] = useState<any>(null), [pass, setPass] = useState(''), [res, setRes] = useState<{ ok: boolean; text: string } | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(''), [msg, setMsg] = useState('');
  useEffect(() => { if (data) setV({ ...data }); }, [data]);
  if (!v) return null;
  const set = (k: string, x: any) => { setV({ ...v, [k]: x }); setMsg(''); };
  const save = async () => { setErr(''); setBusy('save'); try { await api('/api/messaging/inbox/settings', { method: 'PUT', body: { on: v.on, host: v.host, port: v.port, security: v.security, user: v.user, mailbox: v.mailbox, mark_seen: v.mark_seen, per_round: v.per_round, password: pass || undefined } }); setPass(''); setMsg('Saved'); reload(); return true; } catch (e: any) { setErr(e.message); return false; } finally { setBusy(''); } };
  const test = async () => { setRes(null); if (!(await save())) return; setBusy('test'); try { const r = await api('/api/messaging/inbox/test', { method: 'POST' }); setRes({ ok: r.ok, text: r.ok ? `${ta('The mailbox opened. Messages in it')}: ${r.messages}` : r.error }); } catch (e: any) { setRes({ ok: false, text: e.message }); } finally { setBusy(''); } };
  const fetchNow = async () => { setRes(null); setBusy('fetch'); try { const r = await api('/api/messaging/inbox/fetch', { method: 'POST' }); setRes(r.last_error ? { ok: false, text: r.last_error } : { ok: true, text: `${ta('New messages brought in')}: ${r.messages + r.automatic}. ${ta('Delivery failures')}: ${r.bounces}` }); reload(); } catch (e: any) { setRes({ ok: false, text: e.message }); } finally { setBusy(''); } };
  return <div className="panel pad col" style={{ maxWidth: 920 }} data-box="mailbox">
    <div className="row"><h3 className="grow">{ta('Inbox: read the replies in the mailbox')}</h3><span className={`chip ${data?.on ? 'green' : ''}`}>{ta(data?.on ? 'Switched on' : 'Switched off')}</span></div>
    <small className="muted">{ta('When this is on, the system reads the clinic\'s mailbox over IMAP every two minutes: replies from patients go to the inbox under CRM, and a message that came back because the address does not exist marks that address in the patient file. Only mail that arrives after you switch it on is read. Nothing is deleted from the mailbox, and attachments stay there.')}</small>
    <label className="row"><input type="checkbox" checked={!!v.on} onChange={(e) => set('on', e.target.checked)} /> {ta('Read the mailbox')}</label>
    <div className="grid2">
      <Field label={ta('Mail server for reading (IMAP)')}><input className="input" dir="ltr" value={v.host ?? ''} placeholder="imap.example.com" onChange={(e) => set('host', e.target.value)} /></Field>
      <Field label={ta('Port')}><input className="input" dir="ltr" type="number" value={v.port ?? ''} onChange={(e) => set('port', e.target.value)} /></Field>
      <Field label={ta('Protection of the connection')}><select className="input" value={v.security} onChange={(e) => set('security', e.target.value)}><option value="tls">{ta('TLS from the start (port 993, usual)')}</option><option value="starttls">{ta('STARTTLS (port 143)')}</option><option value="none">{ta('None (only for a test server on this machine)')}</option></select></Field>
      <Field label={ta('User name of the mailbox')}><input className="input" dir="ltr" value={v.user ?? ''} onChange={(e) => set('user', e.target.value)} /></Field>
      <Field label={ta('Password of the mailbox')}><input className="input" dir="ltr" type="password" autoComplete="new-password" value={pass} placeholder={v.password_set ? ta('Stored. Type a new one to replace it') : ta('Not stored yet')} onChange={(e) => { setPass(e.target.value); setMsg(''); }} /></Field>
      <Field label={ta('Mail folder')}><input className="input" dir="ltr" value={v.mailbox ?? ''} onChange={(e) => set('mailbox', e.target.value)} /></Field>
      <Field label={ta('Most messages per visit')}><input className="input" dir="ltr" type="number" min={1} max={100} value={v.per_round ?? ''} onChange={(e) => set('per_round', e.target.value)} /></Field>
    </div>
    <label className="row"><input type="checkbox" checked={!!v.mark_seen} onChange={(e) => set('mark_seen', e.target.checked)} /> {ta('Mark what was read here as read in the mailbox too (off: the mailbox is not touched at all)')}</label>
    {data?.last_error && <div className="banner err" role="alert" dir="auto">{ta('The last visit to the mailbox failed')}: {say(data.last_error)}</div>}
    {data?.on && !data.last_error && data.last_ok_at && <small className="muted">{ta('Last successful visit')}: <span className="num">{fmtDateTime(data.last_ok_at)}</span></small>}
    {res && <div className={`banner ${res.ok ? 'ok' : 'err'}`} role="status" dir="auto">{res.ok ? res.text : say(res.text)}</div>}
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
    <div className="row"><button type="button" className="btn" data-act="test-mailbox" disabled={!!busy} onClick={test}>{ta('Save and test the connection')}</button>{data?.on && <button type="button" className="btn" data-act="fetch-mailbox" disabled={!!busy} onClick={fetchNow}>{ta('Read the mailbox now')}</button>}<span className="grow" />{msg && <span className="chip green">{ta(msg)}</span>}<button type="button" className="btn primary" data-act="save-mailbox" disabled={!!busy} onClick={save}>{ta('Save')}</button></div>
  </div>;
}

// ---------- the inbox

const CH: Record<string, string> = { email: 'Email', whatsapp: 'WhatsApp' };
export function InboxPanel() {
  const ta = useTa(), say = useSay(), { can, branch } = useApp(), [filter, setFilter] = useState('all'), [term, setTerm] = useState(''), [key, setKey] = useState(0), [open, setOpen] = useState<string | null>(null);
  const list = useLoad<any>(filter === 'unmatched' ? null : `/api/messaging/inbox/threads?filter=${filter}&branch=${branch}&q=${encodeURIComponent(term)}`, [key]), un = useLoad<any[]>('/api/messaging/inbox/unmatched', [key]), box = useLoad<any>(can('settings.messaging.manage') ? '/api/messaging/inbox/settings' : null);
  const [linking, setLinking] = useState<any>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const bump = () => setKey((k) => k + 1), unread = (un.data ?? []).filter((m) => !m.read_at).length;
  const fetchNow = async () => { setErr(''); setBusy(true); try { const r = await api('/api/messaging/inbox/fetch', { method: 'POST' }); if (r.last_error) setErr(r.last_error); bump(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const link = async (m: any, p: any) => { setErr(''); try { await api(`/api/messaging/inbox/${m.id}/link`, { method: 'POST', body: { patient_id: p.id } }); setLinking(null); bump(); setFilter('all'); setOpen(p.id); } catch (e: any) { setErr(e.message); } };
  const F: [string, string][] = [['all', 'All'], ['unread', 'Unread'], ['mine', 'Given to me'], ['unmatched', 'Not linked to a patient']];
  return <div className="col" data-box="inbox">
    {box.data && !box.data.on && <div className="banner warn">{ta('Reading the mailbox is switched off, so email replies do not arrive here yet. IT switches it on in Settings, Messaging.')}</div>}
    <div className="row"><div className="filterchips grow">{F.map(([k, l]) => <button key={k} type="button" aria-pressed={filter === k} data-filter={k} onClick={() => { setFilter(k); setOpen(null); }}>{ta(l)}{k === 'unmatched' && unread > 0 && <span className="num"> {unread}</span>}</button>)}</div>
      {filter !== 'unmatched' && <input className="input" style={{ width: 220 }} placeholder={ta('Search name or text')} aria-label={ta('Search name or text')} value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && bump()} />}
      {can('messages.send') && <button type="button" className="btn" data-act="fetch-inbox" disabled={busy} onClick={fetchNow}>{ta('Check for new mail')}</button>}</div>
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
    {filter === 'unmatched' ? <div className="col">
      <small className="muted">{ta('Mail from an address that is in no patient file. Link it to the right patient and it joins that patient\'s conversation and history.')}</small>
      {(un.data ?? []).map((m) => <div key={m.id} className="panel pad col" data-unmatched={m.id} style={m.read_at ? { opacity: 0.7 } : undefined}>
        <div className="row"><b dir="auto">{m.from_name || m.from_addr}</b><span className="num muted" dir="ltr">{m.from_addr}</span><span className="chip">{ta(CH[m.channel] ?? m.channel)}</span>{m.kind === 'auto' && <span className="chip">{ta('Automatic reply')}</span>}<span className="grow" /><span className="num muted">{fmtDateTime(m.received_at)}</span></div>
        {m.subject && <b dir="auto">{m.subject}</b>}<div dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
        {m.attachments?.length > 0 && <small className="muted">{ta('Attachments (they stay in the mailbox)')}: {m.attachments.map((a: any) => `${a.name} (${Math.max(1, Math.round(a.size / 1024))} KB)`).join(', ')}</small>}
        {can('messages.send') && <div className="row">{linking?.id === m.id ? <><span style={{ minWidth: 280 }}><PatientPicker autoFocus onPick={(p) => link(m, p)} placeholder={ta('Search for the patient')} /></span><button type="button" className="btn" onClick={() => setLinking(null)}>{ta('Cancel')}</button></>
          : <><button type="button" className="btn primary" data-act="link" onClick={() => setLinking(m)}>{ta('Link to a patient')}</button>{!m.read_at && <button type="button" className="btn" onClick={() => api(`/api/messaging/inbox/${m.id}/read`, { method: 'POST' }).then(bump)}>{ta('Mark as read')}</button>}</>}</div>}
      </div>)}
      {un.data && !un.data.length && <div className="muted">{ta('No mail is waiting to be linked.')}</div>}
    </div> : <div className="inboxgrid">
      <div className="panel inboxlist" role="list">
        {(list.data?.rows ?? []).map((r: any) => <button key={r.patient_id} type="button" role="listitem" className={`inboxrow${open === r.patient_id ? ' on' : ''}`} data-thread={r.patient_id} onClick={() => setOpen(r.patient_id)}>
          <span className="row"><b className="grow" dir="auto">{r.name}</b>{r.unread > 0 && <b className="badge num">{r.unread}</b>}<small className="num muted">{fmtDateTime(r.last_at)}</small></span>
          <span className="inboxsnip" dir="auto">{r.last_kind === 'auto' ? `(${ta('Automatic reply')}) ` : ''}{r.last_subject ? `${r.last_subject}: ` : ''}{r.last_body}</span>
          <span className="row"><span className="chip">{ta(CH[r.channel] ?? r.channel)}</span>{r.assigned_name && <small className="muted">{ta('Given to')} {r.assigned_name}</small>}</span></button>)}
        {list.data && !list.data.rows.length && <div className="muted" style={{ padding: 14 }}>{ta('No conversations here.')}</div>}
      </div>
      <div className="panel pad inboxthread">{open ? <Thread patientId={open} onChange={bump} /> : <div className="muted">{ta('Choose a conversation on the side.')}</div>}</div>
    </div>}
  </div>;
}

function Thread({ patientId, onChange }: { patientId: string; onChange: () => void }) {
  const ta = useTa(), say = useSay(), { can, me } = useApp(), [key, setKey] = useState(0), { data } = useLoad<any>(`/api/messaging/inbox/thread/${patientId}`, [patientId, key]), users = useLoad<any[]>(can('messages.send') ? '/api/messaging/inbox/users' : null), ch = useLoad<any>('/api/messaging/channels');
  const [text, setText] = useState(''), [err, setErr] = useState(''), [sent, setSent] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { setText(''); setErr(''); setSent(false); }, [patientId]);
  if (!data) return <div className="muted">{ta('Loading')}</div>;
  const p = data.patient, again = () => { setKey((k) => k + 1); onChange(); }, unread = data.messages.some((m: any) => m.direction === 'in' && !m.read_at);
  const post = (path: string, body?: any) => api(`/api/messaging/inbox/thread/${patientId}/${path}`, { method: 'POST', body }).then(again).catch((e: any) => setErr(e.message));
  const reply = async () => { setErr(''); setBusy(true); try { const subj = data.last_subject ? (/^re:/i.test(data.last_subject) ? data.last_subject : `Re: ${data.last_subject}`) : undefined;
    await api('/api/messages/send', { method: 'POST', body: { patient_id: patientId, channel: 'email', text, purpose: 'free_text', subject: subj } }); setText(''); setSent(true); if (unread) await api(`/api/messaging/inbox/thread/${patientId}/read`, { method: 'POST' }); again(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const why = !ch.data?.email ? 'Email sending is not set up, so a reply cannot be sent from here.' : !p.email ? 'This patient has no email address in the file.' : p.no_email ? 'This patient asked not to get emails.' : p.email_bad ? 'The last email to this address came back. Correct the address in the patient file first.' : '';
  return <div className="col" data-open-thread={patientId}>
    <div className="row"><h3 className="grow" dir="auto"><Link to={`/patients/${p.id}`}>{p.name}</Link></h3><span className="num muted" dir="ltr">{p.email ?? p.phone}</span></div>
    {can('messages.send') && <div className="row noprint"><label className="row">{ta('Given to')} <select className="input" aria-label={ta('Given to')} value={data.assigned_to ?? ''} onChange={(e) => post('assign', { user_id: e.target.value || null })}><option value="">{ta('Nobody')}</option>{(users.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}{u.id === me.user.id ? ` (${ta('me')})` : ''}</option>)}</select></label><span className="grow" />
      {unread ? <button type="button" className="btn" data-act="mark-read" onClick={() => post('read')}>{ta('Mark as read')}</button> : <button type="button" className="btn" data-act="mark-unread" onClick={() => post('read', { unread: true })}>{ta('Mark as unread')}</button>}</div>}
    <div className="bubbles">{data.messages.map((m: any) => <div key={`${m.direction}-${m.id}`} className={`bubble ${m.direction}${m.direction === 'in' && !m.read_at ? ' new' : ''}`}>
      <div className="row"><small className="muted">{m.direction === 'in' ? (m.kind === 'bounce' ? ta('Delivery failure report') : m.kind === 'auto' ? ta('Automatic reply') : ta('From the patient')) : `${ta('From the clinic')}${m.by ? ` · ${m.by}` : ` · ${ta('the system')}`}`} · {ta(CH[m.channel] ?? m.channel)}</small><span className="grow" /><small className="num muted">{fmtDateTime(m.at)}</small></div>
      {m.subject && <b dir="auto">{m.subject}</b>}<div dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
      {m.attachments?.length > 0 && <small className="muted">{ta('Attachments (they stay in the mailbox)')}: {m.attachments.map((a: any) => `${a.name} (${Math.max(1, Math.round(a.size / 1024))} KB)`).join(', ')}</small>}
      {m.direction === 'out' && m.state && m.state !== 'sent' && <small className={m.state === 'failed' ? 'bad' : 'muted'} dir="auto">{ta(({ queued: 'Waiting', sending: 'Being sent', failed: 'Failed', cancelled: 'Cancelled', delivered: 'Delivered', read: 'Read' } as any)[m.state] ?? m.state)}{m.reason ? `: ${say(m.reason)}` : ''}</small>}
    </div>)}</div>
    {can('messages.send') && (why ? <small className="muted">{ta(why)}</small> : <div className="col noprint">
      <textarea className="input" rows={3} dir="auto" aria-label={ta('Reply')} placeholder={ta('Write the reply. It goes by email through the outbox.')} value={text} onChange={(e) => { setText(e.target.value); setSent(false); }} />
      <div className="row"><small className="muted grow">{ta('Do not write a diagnosis or test results in a message. Ask the patient to call or to open their page instead.')}</small>{sent && <span className="chip teal">{ta('In the outbox')}</span>}<button type="button" className="btn primary" data-act="reply" disabled={busy || !text.trim()} onClick={reply}>{ta('Reply by email')}</button></div></div>)}
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
  </div>;
}

// ---------- in the patient file: the language of automatic texts, and an address that came back

export function PatientAutoBits({ patientId }: { patientId: string }) {
  const ta = useTa(), { can } = useApp(), ch = useLoad<any>('/api/messaging/channels'), [key, setKey] = useState(0), p = useLoad<any>(`/api/patients/${patientId}/channels`, [patientId, key]);
  if (!ch.data?.email || !p.data) return null;
  const set = (b: any) => api(`/api/patients/${patientId}/messaging-profile`, { method: 'POST', body: b }).then(() => setKey((k) => k + 1));
  return <div className="hubbar patmsg" data-box="patient-auto">
    <label className="row">{ta('Language of automatic messages')} <select className="input" disabled={!can('patients.edit')} value={p.data.lang ?? ''} onChange={(e) => set({ lang: e.target.value || null })}><option value="">{ta('By the name')}</option><option value="ar">{ta('Arabic')}</option><option value="en">{ta('English')}</option></select></label>
    {p.data.email_bad && <span className="banner warn" role="alert" style={{ padding: '6px 10px' }}>{ta('The last email to this address came back: the mail server says the address does not exist. Nothing more is sent to it. Correct the address, or confirm that it is right.')} <span className="num muted" dir="ltr">{p.data.email_bad_reason}</span>
      {can('patients.edit') && <> <button type="button" className="btn small" data-act="email-ok" onClick={() => set({ email_ok: true })}>{ta('The address is right, send again')}</button></>}</span>}
  </div>;
}
