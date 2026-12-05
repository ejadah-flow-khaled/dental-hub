/**
 * Sending email and WhatsApp from inside the system: the settings tab for IT, the outbox, and the small "Send from the system" pieces
 * that sit next to the old "open WhatsApp" buttons. The old buttons stay: they are the free way, with a person pressing send.
 */
import { useEffect, useState } from 'react';
import { api, fmtDateTime, known, srv, useApp, useLoad } from '../lib';
import { ar_msg } from '../ar_msg';
import { Field, Modal } from '../ui/bits';
import { DataList } from '../ui/DataList';
import '../messaging.css';

/** Texts of these screens. Arabic comes from ar_msg; anything else falls back to the app's own dictionary. */
export function useTm() { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' ? ar_msg[k] ?? t(k) : t(k)); }
/** A sentence from the server (a refusal, a mail server's answer). Known sentences are shown in Arabic; a mail server's own words stay as they came. */
const SAY_START = ['Could not reach the mail server', 'The mail server refused the message', 'The mail server asked to try again later', 'WhatsApp refused the message', 'WhatsApp could not deliver the message', 'Could not reach WhatsApp'];
function useSay() {
  const { lang } = useApp();
  return (m: string) => { if (lang !== 'ar' || !m) return m; if (ar_msg[m]) return ar_msg[m]; const p = SAY_START.find((x) => m.startsWith(x)); return p && ar_msg[p] ? ar_msg[p] + m.slice(p.length) : srv(m); };
}
const STATE_COLOR: Record<string, string> = { queued: 'amber', sending: 'blue', sent: 'teal', delivered: 'green', read: 'green', failed: 'red', cancelled: '' };
const PURPOSES = ['reminder', 'campaign', 'plan_link', 'portal', 'invoice', 'free_text'], STATES = ['queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled'];
const P_LABEL: Record<string, string> = { reminder: 'Reminder', campaign: 'Campaign', plan_link: 'Treatment plan link', portal: 'Patient page link', invoice: 'Invoice', free_text: 'Free message', test: 'Test', reply: 'Reply from the patient' };
const S_LABEL: Record<string, string> = { queued: 'Waiting', sending: 'Being sent', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', cancelled: 'Cancelled' };
const C_LABEL: Record<string, string> = { email: 'Email', whatsapp: 'WhatsApp' };

type Channels = { email: boolean; whatsapp: boolean; templates: { name: string; purpose: string; lang: string }[]; sent_today: number; queued: number; failed: number; daily_limit: number; per_minute: number; quiet_from: string; quiet_to: string; quiet_now: boolean };
let cache: Promise<Channels> | null = null;
/** Which channels the clinic switched on. Asked once per page load and shared by every button; `fresh` asks again. */
export function useChannels(fresh = 0) {
  const [c, setC] = useState<Channels | null>(null);
  useEffect(() => { let live = true; if (fresh || !cache) cache = api<Channels>('/api/messaging/channels'); cache.then((x) => live && setC(x)).catch(() => { cache = null; }); return () => { live = false; }; }, [fresh]);
  return c;
}
/** The state of a message the system sent, as a coloured chip, with the reason when it failed. Used in every message list. */
export function MsgState({ row }: { row: { state?: string | null; reason?: string | null; direction?: string } }) {
  const tm = useTm(), say = useSay();
  if (row.direction === 'in') return <span className="chip blue">{tm('Reply from the patient')}</span>;
  if (!row.state) return <span className="muted">{tm('Sent by a person')}</span>;
  return <span className="msgstate"><span className={`chip ${STATE_COLOR[row.state] ?? ''}`}>{tm(S_LABEL[row.state] ?? row.state)}</span>{row.reason && row.state !== 'sent' && <small className="muted" dir="auto">{say(row.reason)}</small>}</span>;
}

/**
 * "Send from the system", next to an "open WhatsApp" button. Shows nothing until IT has switched a channel on.
 * The message goes to the outbox; the worker on the server sends it. A refusal by the rules is shown as a sentence.
 */
export function SendFromSystem({ patientId, text, purpose, refId, kind, small, onSent }: { patientId: string; text: string; purpose: string; refId?: string; kind?: string; small?: boolean; onSent?: () => void }) {
  const tm = useTm(), say = useSay(), ch = useChannels(), [busy, setBusy] = useState(''), [done, setDone] = useState(''), [err, setErr] = useState('');
  if (!ch || (!ch.email && !ch.whatsapp) || !patientId) return null;
  const go = async (channel: string) => { setBusy(channel); setErr(''); try { await api('/api/messages/send', { method: 'POST', body: { patient_id: patientId, channel, text, purpose, ref: refId, kind } }); setDone(channel); onSent?.(); } catch (e: any) { setErr(e.message); } finally { setBusy(''); } };
  return <span className="sysend" data-sysend={purpose}>
    {done ? <span className="chip teal">{tm('In the outbox')} · {tm(C_LABEL[done])}</span> : <>
      {ch.email && <button type="button" className={`btn${small ? ' small' : ''}`} disabled={!!busy} data-ch="email" title={tm('Send from the system')} onClick={() => go('email')}>{tm('Email from the system')}</button>}
      {ch.whatsapp && <button type="button" className={`btn${small ? ' small' : ''}`} disabled={!!busy} data-ch="whatsapp" title={tm('Send from the system')} onClick={() => go('whatsapp')}>{tm('WhatsApp from the system')}</button>}</>}
    {err && <small className="sysenderr" role="alert" dir="auto">{say(err)}</small>}
  </span>;
}

/** On a campaign: every waiting message goes to the outbox in one step, after a count and a confirmation. */
export function CampaignSendAll({ campaignId, waiting, onDone }: { campaignId: string; waiting: number; onDone: () => void }) {
  const tm = useTm(), say = useSay(), ch = useChannels(), [channel, setChannel] = useState(''), [ask, setAsk] = useState(false), [res, setRes] = useState<any>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  if (!ch || (!ch.email && !ch.whatsapp)) return null;
  const use = channel || (ch.email ? 'email' : 'whatsapp'), count = waiting >= 100 ? `${waiting}+` : String(waiting);   // the list shows the first 100; up to 500 are sent in one step
  const go = async () => { setBusy(true); setErr(''); try { setRes(await api(`/api/campaigns/${campaignId}/send-all`, { method: 'POST', body: { channel: use } })); setAsk(false); onDone(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return <div className="campsend">
    <div className="row"><b>{tm('Send from the system')}</b>
      <select className="input" aria-label={tm('Channel')} value={use} onChange={(e) => setChannel(e.target.value)}>{ch.email && <option value="email">{tm('Email')}</option>}{ch.whatsapp && <option value="whatsapp">{tm('WhatsApp')}</option>}</select>
      <button type="button" className="btn primary" data-act="send-all" disabled={!waiting} onClick={() => setAsk(true)}>{tm('Send all through the outbox')} ({count})</button></div>
    <small className="muted">{tm('The rules are checked for each patient: no offers for a patient who refused them, nothing on a channel the patient stopped, and nobody without an address. Campaign messages wait during quiet hours.')}</small>
    {res && <div className="banner ok" role="status">{res.queued} {tm('messages were put in the outbox')}{res.quiet_now && res.queued ? `. ${tm('Quiet hours now: they will leave after')} ${res.quiet_to}` : ''}
      {res.refused.map((x: any) => <div key={x.reason} dir="auto">{x.count} × {say(x.reason)}</div>)}</div>}
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
    {ask && <Modal title={tm('Send all through the outbox')} onClose={() => setAsk(false)}><p>{count} {tm('messages will go to the outbox by')} <b>{tm(C_LABEL[use])}</b>. {tm('The server sends them one after another. This cannot be undone once a message has left.')}</p>
      {use === 'whatsapp' && <p className="banner warn">{tm('Meta charges for every WhatsApp message it delivers.')}</p>}
      <div className="row"><span className="grow" /><button type="button" className="btn" onClick={() => setAsk(false)}>{tm('Cancel')}</button><button type="button" className="btn primary" data-act="confirm-send-all" disabled={busy} onClick={go}>{tm('Send')} ({count})</button></div></Modal>}
  </div>;
}

/** In the patient file: the patient's own choice per channel, and a free message through the system. */
export function PatientMessaging({ patientId }: { patientId: string }) {
  const tm = useTm(), say = useSay(), { can } = useApp(), ch = useChannels(), p = useLoad<any>(`/api/patients/${patientId}/channels`), [open, setOpen] = useState(false), [text, setText] = useState(''), [channel, setChannel] = useState(''), [err, setErr] = useState(''), [ok, setOk] = useState('');
  if (!ch || (!ch.email && !ch.whatsapp) || !p.data) return null;
  const use = channel || (ch.email ? 'email' : 'whatsapp');
  const set = async (b: any) => { await api(`/api/patients/${patientId}/channels`, { method: 'POST', body: b }); p.reload(); };
  const go = async () => { setErr(''); try { await api('/api/messages/send', { method: 'POST', body: { patient_id: patientId, channel: use, text, purpose: 'free_text' } }); setOpen(false); setText(''); setOk(use); } catch (e: any) { setErr(e.message); } };
  return <div className="hubbar patmsg">
    {ch.email && <label className="row"><input type="checkbox" disabled={!can('patients.edit')} checked={!p.data.no_email} onChange={(e) => set({ no_email: !e.target.checked })} /> {tm('Accepts email from the clinic')}</label>}
    {ch.whatsapp && <label className="row"><input type="checkbox" disabled={!can('patients.edit')} checked={!p.data.no_whatsapp} onChange={(e) => set({ no_whatsapp: !e.target.checked })} /> {tm('Accepts WhatsApp from the system')}</label>}
    {can('messages.send') && <button type="button" className="btn" data-act="patient-message" onClick={() => { setOpen(true); setOk(''); }}>{tm('Send a message from the system')}</button>}
    {ok && <span className="chip teal">{tm('In the outbox')} · {tm(C_LABEL[ok])}</span>}
    {open && <Modal title={tm('Send a message from the system')} onClose={() => setOpen(false)}>
      <Field label={tm('Channel')}><select className="input" value={use} onChange={(e) => setChannel(e.target.value)}>{ch.email && <option value="email">{tm('Email')} {p.data.email ? `· ${p.data.email}` : ''}</option>}{ch.whatsapp && <option value="whatsapp">{tm('WhatsApp')} {p.data.phone ? `· ${p.data.phone}` : ''}</option>}</select></Field>
      <Field label={tm('Message')}><textarea className="input" rows={5} dir="auto" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <small className="muted">{tm('Do not write a diagnosis or test results in a message. Ask the patient to call or to open their page instead.')}</small>
      {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
      <div className="row"><span className="grow" /><button type="button" className="btn primary" disabled={!text.trim()} onClick={go}>{tm('Put in the outbox')}</button></div></Modal>}
  </div>;
}

/** The outbox: everything the system was asked to send, with its state. A failed message can be sent again, a waiting one can be cancelled. */
export function OutboxPanel() {
  const tm = useTm(), { can } = useApp(), [key, setKey] = useState(0), ch = useChannels(key + 1), [err, setErr] = useState(''), say = useSay();
  const act = async (id: string, what: string) => { setErr(''); try { await api(`/api/messaging/outbox/${id}/${what}`, { method: 'POST' }); setKey((k) => k + 1); } catch (e: any) { setErr(e.message); } };
  const opt = (xs: string[], l: Record<string, string>) => xs.map((x) => ({ value: x, label: tm(l[x] ?? x) }));
  return <div className="col">
    {ch && !ch.email && !ch.whatsapp && <div className="banner warn">{tm('Sending from the system is not switched on yet. IT sets it up in Settings, Messaging. Until then messages are sent by a person with the WhatsApp button.')}</div>}
    {ch && (ch.email || ch.whatsapp) && <div className="outboxbar" role="status"><span>{tm('Sent today')} <b className="num">{ch.sent_today}</b> / <span className="num">{ch.daily_limit}</span></span><span>{tm('Waiting')} <b className="num">{ch.queued}</b></span><span>{tm('Failed in the last 7 days')} <b className="num">{ch.failed}</b></span>
      <span>{tm('Quiet hours for campaigns')} <span className="num" dir="ltr">{ch.quiet_from} {'→'} {ch.quiet_to}</span>{ch.quiet_now && <span className="chip amber">{tm('now')}</span>}</span><span className="grow" /><button type="button" className="btn small" onClick={() => setKey((k) => k + 1)}>{tm('Refresh')}</button></div>}
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
    <DataList id="outbox" endpoint="/api/messaging/outbox" reloadKey={key} filters={[{ name: 'state', label: tm('State'), options: opt(STATES, S_LABEL) }, { name: 'channel', label: tm('Channel'), options: opt(['email', 'whatsapp'], C_LABEL) }, { name: 'purpose', label: tm('Used for'), options: opt(PURPOSES, P_LABEL) }]}
      columns={[{ key: 'created_at', label: tm('When'), render: (r) => <span className="num">{fmtDateTime(r.created_at)}</span> }, { key: 'to_name', label: tm('Patient') }, { key: 'to_addr', label: tm('To'), render: (r) => <span className="num" dir="ltr">{r.to_addr}</span> },
        { key: 'channel', label: tm('Channel'), render: (r) => <span className="chip">{tm(C_LABEL[r.channel] ?? r.channel)}</span> }, { key: 'purpose', label: tm('Used for'), render: (r) => tm(P_LABEL[r.purpose] ?? r.purpose) },
        { key: 'state', label: tm('State'), render: (r) => <MsgState row={r} /> }, { key: 'tries', label: tm('Tries'), end: true },
        { key: 'body', label: tm('Message'), render: (r) => <span dir="auto" style={{ whiteSpace: 'normal' }}>{r.template ? <small className="muted" dir="ltr">[{r.template}] </small> : null}{known(r.body)}</span> }, { key: 'user', label: tm('Asked by') },
        { key: 'sent_at', label: tm('Sent at'), hidden: true, render: (r) => (r.sent_at ? <span className="num">{fmtDateTime(r.sent_at)}</span> : '') },
        { key: 'id', label: '', sortable: false, render: (r) => (can('messages.send') && r.state === 'failed' ? <button type="button" className="btn small" data-act="retry" onClick={() => act(r.id, 'retry')}>{tm('Send again')}</button> : can('messages.send') && r.state === 'queued' ? <button type="button" className="btn small" data-act="cancel" onClick={() => act(r.id, 'cancel')}>{tm('Cancel')}</button> : null) }]} />
  </div>;
}

// ---------- Settings, tab "Messaging" (IT only)
const EMPTY_SECRETS = { smtp_pass: '', wa_token: '', wa_app_secret: '', wa_verify: '' };
export function MessagingSettings() {
  const tm = useTm(), say = useSay(), { me } = useApp(), { data, reload } = useLoad<any>('/api/messaging/settings'), [v, setV] = useState<any>(null), [sec, setSec] = useState<any>(EMPTY_SECRETS);
  const [msg, setMsg] = useState(''), [err, setErr] = useState(''), [test, setTest] = useState<{ channel: string; ok: boolean; text: string } | null>(null), [waTo, setWaTo] = useState(''), [waTpl, setWaTpl] = useState(''), [busy, setBusy] = useState('');
  useEffect(() => { if (data) setV(JSON.parse(JSON.stringify(data))); }, [data]);
  if (!v) return <div className="muted">{tm('Loading')}</div>;
  const set = (k: string, x: any) => { setV({ ...v, [k]: x }); setMsg(''); }, setE = (k: string, x: any) => set('email', { ...v.email, [k]: x }), setW = (k: string, x: any) => set('whatsapp', { ...v.whatsapp, [k]: x });
  const save = async () => { setErr(''); setBusy('save'); try { const secrets = Object.fromEntries(Object.entries(sec).filter(([, x]) => String(x).trim())); await api('/api/messaging/settings', { method: 'PUT', body: { ...v, secrets } }); setSec(EMPTY_SECRETS); setMsg('Saved'); reload(); return true; } catch (e: any) { setErr(e.message); return false; } finally { setBusy(''); } };
  const runTest = async (channel: string) => { setTest(null); if (!(await save())) return; setBusy(channel); try { const r = await api('/api/messaging/test', { method: 'POST', body: { channel, to: channel === 'whatsapp' ? waTo : undefined, template: channel === 'whatsapp' ? waTpl || undefined : undefined } }); setTest({ channel, ok: r.ok, text: r.ok ? `${tm('The test was sent to')} ${r.to}` : r.error }); } catch (e: any) { setTest({ channel, ok: false, text: e.message }); } finally { setBusy(''); } };
  const T = (k: string, label: string, o: any = {}) => <Field label={tm(label)}><input className="input" dir="ltr" value={(o.on ?? v)[k] ?? ''} type={o.type ?? 'text'} placeholder={o.ph} onChange={(e) => (o.put ?? set)(k, o.type === 'number' ? e.target.value : e.target.value)} /></Field>;
  const Secret = (k: string, label: string) => <Field label={tm(label)}><input className="input" dir="ltr" type="password" autoComplete="new-password" value={sec[k]} placeholder={v.secrets_set?.[k] ? tm('Stored. Type a new one to replace it') : tm('Not stored yet')} onChange={(e) => { setSec({ ...sec, [k]: e.target.value }); setMsg(''); }} /></Field>;
  const tpls: any[] = v.whatsapp.templates ?? [], setTpl = (i: number, k: string, x: string) => setW('templates', tpls.map((t, j) => (j === i ? { ...t, [k]: x } : t)));
  const Result = ({ channel }: { channel: string }) => (test && test.channel === channel ? <div className={`banner ${test.ok ? 'ok' : 'err'}`} role="status" dir="auto">{test.ok ? test.text : say(test.text)}</div> : null);
  return <div className="col msgset" style={{ maxWidth: 920 }}>
    <div className="banner ok">{tm('Messages leave from this server through the outbox. Email goes through the clinic\'s own mailbox and costs nothing extra. WhatsApp from the system goes through Meta\'s official service, which charges per message, so it stays off until you switch it on. The button that opens WhatsApp for a person to press send stays as it is.')}</div>
    <div className="panel pad col"><h3>{tm('General')}</h3>
      <div className="grid2">{T('public_url', 'Public address of the system', { ph: 'https://hub.example.com' })}{T('country_code', 'Country code for local mobile numbers', { ph: '20' })}{T('per_minute', 'Most messages per minute', { type: 'number' })}{T('daily_limit', 'Most messages per day', { type: 'number' })}{T('quiet_from', 'Quiet hours for campaigns: from', { type: 'time' })}{T('quiet_to', 'Quiet hours for campaigns: to', { type: 'time' })}</div>
      <small className="muted">{tm('The public address is used for the unsubscribe link in campaign emails and for the logo. Campaign messages are not sent during quiet hours; reminders and other care messages are.')}</small></div>
    <div className="panel pad col" data-box="email"><div className="row"><h3 className="grow">{tm('Email')}</h3><span className={`chip ${data?.email?.on && data.email.host ? 'green' : ''}`}>{tm(data?.email?.on && data.email.host ? 'Switched on' : 'Switched off')}</span></div>
      <label className="row"><input type="checkbox" checked={!!v.email.on} onChange={(e) => setE('on', e.target.checked)} /> {tm('Send email from the system')}</label>
      <div className="grid2">{T('host', 'Mail server (SMTP)', { on: v.email, put: setE, ph: 'smtp.example.com' })}{T('port', 'Port', { on: v.email, put: setE, type: 'number' })}
        <Field label={tm('Protection of the connection')}><select className="input" value={v.email.security} onChange={(e) => setE('security', e.target.value)}><option value="starttls">{tm('STARTTLS (port 587, usual)')}</option><option value="tls">{tm('TLS from the start (port 465)')}</option><option value="none">{tm('None (only for a test server on this machine)')}</option></select></Field>
        {T('user', 'User name of the mailbox', { on: v.email, put: setE })}{Secret('smtp_pass', 'Password of the mailbox')}{T('from_name', 'Sender name', { on: v.email, put: setE })}{T('from_addr', 'Sender address', { on: v.email, put: setE, ph: 'care@clinic.example' })}{T('reply_to', 'Replies go to', { on: v.email, put: setE })}</div>
      <small className="muted">{tm('Use a mailbox the clinic owns. Most mail providers want an "app password" made for this purpose, not the normal password. The password is stored encrypted and is never shown again.')}</small>
      <div className="row"><span className="grow" /><button type="button" className="btn" data-act="test-email" disabled={!!busy} onClick={() => runTest('email')}>{tm('Save and send a test email to me')} ({me.user.email})</button></div><Result channel="email" /></div>
    <div className="panel pad col" data-box="whatsapp"><div className="row"><h3 className="grow">{tm('WhatsApp from the system')}</h3><span className={`chip ${data?.whatsapp?.on && data.secrets_set?.wa_token ? 'green' : ''}`}>{tm(data?.whatsapp?.on && data.secrets_set?.wa_token ? 'Switched on' : 'Switched off')}</span></div>
      <div className="banner warn">{tm('This uses Meta\'s official WhatsApp Business Platform with the clinic\'s own Meta account. Meta charges for every delivered message, by country and kind of message. Nothing was bought or switched on for you: it works only after you enter your own details here. Outside the 24 hours after a patient wrote, WhatsApp accepts only templates that Meta approved for your account.')}</div>
      <label className="row"><input type="checkbox" checked={!!v.whatsapp.on} onChange={(e) => setW('on', e.target.checked)} /> {tm('Send WhatsApp from the system')}</label>
      <div className="grid2">{T('phone_id', 'Phone number ID (from Meta)', { on: v.whatsapp, put: setW })}{T('version', 'API version', { on: v.whatsapp, put: setW, ph: 'v26.0' })}{Secret('wa_token', 'Access token')}{Secret('wa_app_secret', 'App secret (checks what Meta sends back)')}{Secret('wa_verify', 'Check word for the webhook (you choose it)')}
        <Field label={tm('Webhook address to give Meta')}><input className="input" dir="ltr" readOnly value={v.webhook_path ? `${v.public_url || window.location.origin}${v.webhook_path}` : tm('Shown after the first save')} onFocus={(e) => e.target.select()} /></Field></div>
      <b>{tm('Approved templates')}</b><small className="muted">{tm('Write the names exactly as Meta approved them. "Values" are the words the template takes, in order, from: first_name, name, clinic, date, time, doctor, link, text.')}</small>
      {tpls.map((t, i) => <div key={i} className="row tplrow"><input className="input grow" dir="ltr" aria-label={tm('Template name')} placeholder={tm('Template name')} value={t.name} onChange={(e) => setTpl(i, 'name', e.target.value)} /><input className="input" dir="ltr" style={{ width: 70 }} aria-label={tm('Language')} value={t.lang} onChange={(e) => setTpl(i, 'lang', e.target.value)} />
        <select className="input" aria-label={tm('Used for')} value={t.purpose} onChange={(e) => setTpl(i, 'purpose', e.target.value)}>{PURPOSES.map((p) => <option key={p} value={p}>{tm(P_LABEL[p])}</option>)}</select>
        <input className="input grow" dir="ltr" aria-label={tm('Values')} placeholder="first_name, date, time" value={Array.isArray(t.params) ? t.params.join(', ') : t.params ?? ''} onChange={(e) => setTpl(i, 'params', e.target.value)} /><button type="button" className="btn" aria-label={tm('Remove')} onClick={() => setW('templates', tpls.filter((_, j) => j !== i))}>✕</button></div>)}
      <div><button type="button" className="btn" onClick={() => setW('templates', [...tpls, { name: '', lang: 'ar', purpose: 'reminder', params: '' }])}>+ {tm('Template')}</button></div>
      <div className="row"><input className="input" dir="ltr" style={{ width: 200 }} aria-label={tm('Mobile number for the test')} placeholder={tm('Mobile number for the test')} value={waTo} onChange={(e) => setWaTo(e.target.value)} />
        <select className="input" aria-label={tm('Template')} value={waTpl} onChange={(e) => setWaTpl(e.target.value)}><option value="">{tm('Free text (only inside the 24 hours)')}</option>{tpls.filter((t) => t.name).map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}</select>
        <span className="grow" /><button type="button" className="btn" data-act="test-whatsapp" disabled={!!busy} onClick={() => runTest('whatsapp')}>{tm('Save and send a test')}</button></div><Result channel="whatsapp" /></div>
    {err && <div className="banner err" role="alert" dir="auto">{say(err)}</div>}
    <div className="row"><span className="muted">{tm('Every change here is written in the log of user actions, without the passwords.')}</span><span className="grow" />{msg && <span className="chip green">{tm(msg)}</span>}<button type="button" className="btn primary" data-act="save-messaging" disabled={!!busy} onClick={save}>{tm('Save')}</button></div>
  </div>;
}
