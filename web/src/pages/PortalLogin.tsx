/**
 * Patient portal login.
 * Patient side: the clinic's portal address /p/<clinic code> (log in, with an optional code by email as a second step), /p/<clinic code>/activate (first time,
 * or a new code from the clinic after a forgotten password), /p/<clinic code>/forgot (a new password with a code sent by email, when the clinic sends email),
 * then the same portal screen the private link shows, with an account bar on top.
 * Clinic side: the "Portal account" button in the patient file (state, new code on a printable slip, disable) and the list of portal accounts.
 */
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, cairoDay, makeT, nm, srv, useApp, useLoad, Lang } from '../lib';
import { Err, Field, Modal } from '../ui/bits';
import { PubShell, PublicPortal } from './Hub';
import { ar_portal } from '../ar_portal';
import { ar_sec2 } from '../ar_sec2';

type TFn = (k: string) => string;
/** Texts of these screens: Arabic comes from this module's own list first, then from the app's list. */
const tr = (lang: Lang): TFn => { const t = makeT(lang); return (k) => (lang === 'ar' && (ar_portal[k] || ar_sec2[k])) || t(k); };
const CSS = `.portalbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;background:#fff;border:1px solid var(--line);border-radius:12px;padding:10px 14px}.portalbar .row{gap:8px;flex-wrap:wrap}
.portalbox{max-width:460px;width:100%;margin:0 auto}.portalbox .pubform{margin-top:0}.portalbox p{margin:0}.portalbox a{color:var(--accent);text-decoration:underline;cursor:pointer}.pwrow{display:flex;gap:6px}.pwrow .input{flex:1;min-width:0}
.persons{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}.persons .btn{justify-content:space-between;min-height:52px;font-size:16px}
.slip{border:1px dashed var(--line);border-radius:12px;padding:16px;display:grid;grid-template-columns:1fr auto;gap:14px;align-items:center}.slip h3{margin:0 0 6px}.slip .code{font:700 30px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:3px;direction:ltr;unicode-bidi:isolate}.slip ol{margin:8px 0 0;padding-inline-start:20px}.slip img{width:150px;height:150px}.slip .addr{direction:ltr;unicode-bidi:isolate;word-break:break-all;font-weight:600}
@media print{.slip{border:1px solid #000}}`;
const Style = () => <style>{CSS}</style>;
const useLang = (): [Lang, (l: Lang) => void] => { const [lang, set] = useState<Lang>((localStorage.getItem('portal_lang') as Lang) || 'ar'); return [lang, (l) => { localStorage.setItem('portal_lang', l); set(l); }]; };
async function call(path: string, body?: any, method = 'POST') {
  const r = await fetch(path, { method, credentials: 'same-origin', headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }), d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(srv(d.message || 'Failed')), { status: r.status }); return d;
}
const go = (path: string) => { window.history.pushState({}, '', path); window.dispatchEvent(new PopStateEvent('popstate')); };

/** A password field with a button to show what was typed (helps on a phone, where typing a long password blind is hard). */
function Password({ label, value, onChange, name, t }: { label: string; value: string; onChange: (v: string) => void; name: string; t: TFn }) {
  const [show, setShow] = useState(false);
  return <Field label={label}><span className="pwrow"><input className="input" dir="ltr" type={show ? 'text' : 'password'} autoComplete={name} maxLength={128} value={value} onChange={(e) => onChange(e.target.value)} /><button type="button" className="btn" onClick={() => setShow(!show)} aria-pressed={show}>{t(show ? 'Hide' : 'Show')}</button></span></Field>;
}

/** The patient's side of the portal for one clinic: log in, activate, choose the person, then the portal itself. */
export function PortalApp({ code }: { code: string }) {
  const [lang, setLang] = useLang(), t = tr(lang), [path, setPath] = useState(window.location.pathname), seg = path.split('/')[3], page = seg === 'activate' ? 'activate' : seg === 'forgot' ? 'forgot' : 'login';
  const [clinic, setClinic] = useState<any>(null), [bad, setBad] = useState(''), [me, setMe] = useState<any>(undefined), [n, setN] = useState(0), [note, setNote] = useState('');
  useEffect(() => { const h = () => setPath(window.location.pathname); window.addEventListener('popstate', h); return () => window.removeEventListener('popstate', h); }, []);
  useEffect(() => { fetch(`/api/portal/c/${code}`).then(async (r) => (r.ok ? setClinic(await r.json()) : setBad(srv((await r.json()).message)))).catch(() => setBad('No connection')); }, [code]);
  // Is there a session? Asked again when the patient comes back to the page, so an ended session shows the login form and not a stale screen.
  useEffect(() => { let on = true; const ask = () => fetch('/api/portal/session/me', { credentials: 'same-origin' }).then(async (r) => on && setMe(r.ok ? await r.json() : null)).catch(() => on && setMe(null));
    ask(); const vis = () => document.visibilityState === 'visible' && ask(); document.addEventListener('visibilitychange', vis); return () => { on = false; document.removeEventListener('visibilitychange', vis); }; }, [n]);
  const title = clinic ? (lang === 'ar' && clinic.clinic_ar ? clinic.clinic_ar : clinic.clinic) : 'Dental Hub', shell = (children: any) => <PubShell title={title} sub={t('Patient portal')} lang={lang} setLang={setLang}><Style />{children}</PubShell>;
  if (bad) return shell(<div className="banner err" role="alert">{t(bad)}</div>);
  if (!clinic || me === undefined) return shell(<p>{t('Loading')}</p>);
  const ended = (msg: string) => { setNote(msg); setMe(null); go(`/p/${code}`); };
  if (me && me.clinic_code !== code) return shell(<section className="portalbox"><p>{t('You are logged in to the portal of another clinic on this device.')}</p><div className="pubform"><button className="btn primary" onClick={async () => { await call('/api/portal/session/logout').catch(() => 0); setN(n + 1); }}>{t('Log out')}</button></div></section>);
  if (me && page !== 'activate') {
    if (!me.current) return shell(<section className="portalbox"><h2>{t('Who do you want to open?')}</h2><div className="persons">{me.persons.map((p: any) => <button key={p.account_id} className="btn" onClick={async () => { try { await call('/api/portal/session/person', { account_id: p.account_id }); setN(n + 1); } catch { setN(n + 1); } }}><b>{p.first_name}</b><span>{t('File')} {p.file_no}</span></button>)}</div>
      <div className="pubform"><button className="btn" onClick={async () => { await call('/api/portal/session/logout').catch(() => 0); ended('You are logged out.'); }}>{t('Log out')}</button></div></section>);
    return <PublicPortal key={me.current} base="/api/portal/session" top={(l) => <><Style /><AccountBar me={me} lang={l} reload={() => setN(n + 1)} ended={ended} /></>} gone={() => { setTimeout(() => ended('You were logged out because the page was not used for a while. Please log in again.'), 0); return null; }} />;
  }
  if (page === 'activate') return shell(<Activate code={code} t={t} min={clinic.rules.password_min} done={() => { setNote('Your account is ready. Log in with your mobile number and password.'); go(`/p/${code}`); setN(n + 1); }} toLogin={() => go(`/p/${code}`)} />);
  if (page === 'forgot') return shell(<Forgot code={code} t={t} min={clinic.rules.password_min} done={() => { setNote('Your password was changed. Log in with the new password.'); go(`/p/${code}`); }} toLogin={() => go(`/p/${code}`)} />);
  return shell(<LoginForm code={code} t={t} note={note} forgot={!!clinic.forgot} done={() => { setNote(''); setN(n + 1); }} toActivate={() => { setNote(''); go(`/p/${code}/activate`); }} toForgot={() => { setNote(''); go(`/p/${code}/forgot`); }} />);
}

function LoginForm({ code, t, note, forgot, done, toActivate, toForgot }: { code: string; t: TFn; note: string; forgot: boolean; done: () => void; toActivate: () => void; toForgot: () => void }) {
  const [phone, setPhone] = useState(''), [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  // The optional second step: after the right password the clinic may ask for a code it sent by email.
  const [second, setSecond] = useState<{ email: string } | null>(null), [otp, setOtp] = useState('');
  const submit = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr('');
    try { const r = await call(`/api/portal/c/${code}/login`, { phone, password: pw, code: second ? otp : undefined }); if (r.second_step) { setSecond({ email: r.email }); setOtp(''); } else done(); }
    catch (x: any) { setErr(x.message); if (second) setOtp(''); else setPw(''); } finally { setBusy(false); } };
  return <section className="portalbox"><h1>{t('Log in')}</h1>{note && <div className="banner ok" role="status" style={{ marginTop: 10 }}>{t(note)}</div>}
    <form className="pubform" onSubmit={submit} style={{ marginTop: 12 }}>
      <Field label={t('Mobile number')}><input className="input" dir="ltr" type="tel" inputMode="tel" autoComplete="username" placeholder="01001234567" readOnly={!!second} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      {!second && <Password label={t('Password')} name="current-password" value={pw} onChange={setPw} t={t} />}
      {second && <><div className="banner ok" role="status">{t('We sent a 6 digit code to')} <b dir="ltr" style={{ unicodeBidi: 'isolate', display: 'inline-block' }}>{second.email}</b><br />{t('It is valid for 10 minutes.')}</div>
        <Field label={t('Code from the email')}><input className="input" name="otp" dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))} /></Field></>}
      {err && <div className="banner err" role="alert">{t(err)}</div>}
      <button className="btn primary" disabled={busy || !phone || !pw || (!!second && otp.length !== 6)}>{t(busy ? 'Please wait' : second ? 'Confirm the code' : 'Log in')}</button>
      {second && <p><a role="link" tabIndex={0} onClick={() => { setSecond(null); setPw(''); setErr(''); }} onKeyDown={(e) => e.key === 'Enter' && setSecond(null)}>{t('Start again')}</a></p>}
      {forgot && !second && <p><a role="link" data-act="forgot" tabIndex={0} onClick={toForgot} onKeyDown={(e) => e.key === 'Enter' && toForgot()}>{t('I forgot my password')}</a></p>}
      <p><a role="link" tabIndex={0} onClick={toActivate} onKeyDown={(e) => e.key === 'Enter' && toActivate()}>{t('First time here, or forgot the password? Use the code from the clinic.')}</a></p>
      <p className="muted"><small>{t('No code? Ask the clinic reception for a portal code. It is printed for you in a minute.')}</small></p>
    </form></section>;
}

/** A new password without the clinic: the mobile number, then the code that went to the email address in the file. The first answer is the same for every number. */
function Forgot({ code, t, min, done, toLogin }: { code: string; t: TFn; min: number; done: () => void; toLogin: () => void }) {
  const [phone, setPhone] = useState(''), [sent, setSent] = useState(''), [ac, setAc] = useState(''), [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const short = pw.length > 0 && pw.length < min, differ = pw2.length > 0 && pw !== pw2;
  const ask = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { setSent((await call(`/api/portal/c/${code}/forgot`, { phone })).message); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } };
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await call(`/api/portal/c/${code}/reset`, { phone, code: ac, password: pw }); done(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } };
  const back = <p><a role="link" tabIndex={0} onClick={toLogin} onKeyDown={(e) => e.key === 'Enter' && toLogin()}>{t('Back to log in')}</a></p>;
  return <section className="portalbox"><h1>{t('I forgot my password')}</h1>
    {!sent ? <form className="pubform" onSubmit={ask} style={{ marginTop: 12 }}>
      <p>{t('Type your mobile number. If your file at the clinic has an email address, a code is sent to it.')}</p>
      <Field label={t('Mobile number')}><input className="input" dir="ltr" type="tel" inputMode="tel" autoComplete="username" placeholder="01001234567" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      {err && <div className="banner err" role="alert">{t(err)}</div>}
      <button className="btn primary" disabled={busy || !phone}>{t(busy ? 'Please wait' : 'Send me a code by email')}</button>
      <p className="muted"><small>{t('No email address at the clinic? Ask the reception for a portal code instead.')}</small></p>{back}</form>
    : <form className="pubform" onSubmit={save} style={{ marginTop: 12 }}>
      <div className="banner ok" role="status">{t(sent)}</div>
      <Field label={t('Code from the email')}><input className="input" name="mailcode" dir="ltr" autoComplete="one-time-code" autoCapitalize="characters" placeholder="ABCD-EFGH" maxLength={12} value={ac} onChange={(e) => setAc(e.target.value.toUpperCase())} /></Field>
      <Password label={t('New password')} name="new-password" value={pw} onChange={(v) => { setPw(v); setErr(''); }} t={t} />
      <small className="muted">{t('At least 10 characters. A few words you can remember work well.')}</small>
      <Password label={t('Type the password again')} name="new-password" value={pw2} onChange={(v) => { setPw2(v); setErr(''); }} t={t} />
      {differ && <small className="banner warn">{t('The two passwords are not the same')}</small>}
      {err && <div className="banner err" role="alert">{t(err)}</div>}
      <button className="btn primary" disabled={busy || ac.replace(/[^A-Za-z0-9]/g, '').length < 8 || short || !pw || pw !== pw2}>{t(busy ? 'Please wait' : 'Set the new password')}</button>
      <p><a role="link" tabIndex={0} onClick={() => { setSent(''); setAc(''); setErr(''); }} onKeyDown={(e) => e.key === 'Enter' && setSent('')}>{t('Send another code')}</a></p>{back}</form>}
  </section>;
}

function Activate({ code, t, min, done, toLogin }: { code: string; t: TFn; min: number; done: () => void; toLogin: () => void }) {
  const q = new URLSearchParams(window.location.search), [phone, setPhone] = useState(''), [ac, setAc] = useState(q.get('code') ?? ''), [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const short = pw.length > 0 && pw.length < min, differ = pw2.length > 0 && pw !== pw2;
  const submit = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { await call(`/api/portal/c/${code}/activate`, { phone, code: ac, password: pw }); done(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } };
  return <section className="portalbox"><h1>{t('Activate your portal account')}</h1>
    <p style={{ marginTop: 8 }}>{t('Type your mobile number and the code the clinic gave you, then choose a password. The code works once and for 48 hours.')}</p>
    <form className="pubform" onSubmit={submit} style={{ marginTop: 12 }}>
      <Field label={t('Mobile number')}><input className="input" dir="ltr" type="tel" inputMode="tel" autoComplete="username" placeholder="01001234567" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      <Field label={t('Code from the clinic')}><input className="input" dir="ltr" autoComplete="one-time-code" autoCapitalize="characters" placeholder="ABCD-EFGH" maxLength={12} value={ac} onChange={(e) => setAc(e.target.value.toUpperCase())} /></Field>
      <Password label={t('New password')} name="new-password" value={pw} onChange={(v) => { setPw(v); setErr(''); }} t={t} />
      <small className="muted">{t('At least 10 characters. A few words you can remember work well.')}</small>
      <Password label={t('Type the password again')} name="new-password" value={pw2} onChange={(v) => { setPw2(v); setErr(''); }} t={t} />
      {differ && <small className="banner warn">{t('The two passwords are not the same')}</small>}
      {err && <div className="banner err" role="alert">{t(err)}</div>}
      <button className="btn primary" disabled={busy || !phone || ac.replace(/[^A-Za-z0-9]/g, '').length < 8 || short || !pw || pw !== pw2}>{t(busy ? 'Please wait' : 'Activate')}</button>
      <p><a role="link" tabIndex={0} onClick={toLogin} onKeyDown={(e) => e.key === 'Enter' && toLogin()}>{t('I already have a password: log in')}</a></p>
    </form></section>;
}

/** On top of the portal after login: who is logged in, change person, my account, log out. */
function AccountBar({ me, lang, reload, ended }: { me: any; lang: Lang; reload: () => void; ended: (msg: string) => void }) {
  const t = tr(lang), [open, setOpen] = useState(false), cur = me.persons.find((p: any) => p.account_id === me.current);
  const [f, setF] = useState({ current: '', next: '', again: '' }), [err, setErr] = useState(''), [ok, setOk] = useState(''), [busy, setBusy] = useState(false);
  const out = async (everywhere: boolean) => { await call(everywhere ? '/api/portal/session/logout-all' : '/api/portal/session/logout').catch(() => 0); ended(everywhere ? 'You are logged out on every device.' : 'You are logged out.'); };
  const change = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); setOk(''); try { await call('/api/portal/session/password', { current: f.current, next: f.next }); setOk('Password changed. Other devices were logged out.'); setF({ current: '', next: '', again: '' }); } catch (x: any) { if (x.status === 401) return ended('Please log in again'); setErr(x.message); } finally { setBusy(false); } };
  return <><div className="portalbar"><span>{t('Logged in')}: <b>{cur?.first_name}</b> · {t('File')} {cur?.file_no} · <span className="muted">{t('mobile ending')} <span dir="ltr">{me.phone_end}</span></span></span>
    <span className="row">{me.persons.length > 1 && <select className="input" aria-label={t('Change person')} value={me.current} onChange={async (e) => { await call('/api/portal/session/person', { account_id: e.target.value }).catch(() => 0); reload(); }}>{me.persons.map((p: any) => <option key={p.account_id} value={p.account_id}>{p.first_name} · {p.file_no}</option>)}</select>}
      <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open}>{t('My account')}</button><button className="btn" onClick={() => out(false)}>{t('Log out')}</button></span></div>
    {open && <section><h2>{t('My account')}</h2><p className="muted">{t('You are logged out by the page itself after 30 minutes without use, and after 12 hours in any case.')}</p>
      <form className="pubform" onSubmit={change}><b>{t('Change password')}</b>
        <Password label={t('Current password')} name="current-password" value={f.current} onChange={(v) => setF({ ...f, current: v })} t={t} />
        <Password label={t('New password')} name="new-password" value={f.next} onChange={(v) => setF({ ...f, next: v })} t={t} />
        <small className="muted">{t('At least 10 characters. A few words you can remember work well.')}</small>
        <Password label={t('Type the password again')} name="new-password" value={f.again} onChange={(v) => setF({ ...f, again: v })} t={t} />
        {f.again && f.next !== f.again && <small className="banner warn">{t('The two passwords are not the same')}</small>}
        {err && <div className="banner err" role="alert">{t(err)}</div>}{ok && <div className="banner ok" role="status">{t(ok)}</div>}
        <button className="btn primary" disabled={busy || !f.current || f.next.length < me.rules.password_min || f.next !== f.again}>{t('Save the new password')}</button></form>
      <div className="pubform"><b>{t('Other devices')}</b><p className="muted">{t('Lost a phone, or used a shared computer? This ends the login on every device, this one too.')}</p><button className="btn" onClick={() => out(true)}>{t('Log out everywhere')}</button></div></section>}</>;
}

// ---------- the clinic's side
const stateChip = (r: any, t: TFn) => <span className={`chip ${r.status === 'active' ? 'green' : r.status === 'disabled' ? 'red' : ''}`}>{t(r.status === 'active' ? 'Portal active' : r.status === 'disabled' ? 'Portal disabled' : 'Waiting for activation')}</span>;
/** The stored number has no leading zero or country code; an Egyptian mobile is shown the way people write it. */
const shown = (p: string) => (/^1\d{9}$/.test(p) ? `0${p}` : `+${p}`);
const when = (d: any, lang: Lang) => (d ? new Date(d).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** The printable slip with the code. The code exists on this screen only: it is not stored readable and cannot be shown again. */
function Slip({ slip, clinic, t, lang }: { slip: any; clinic: string; t: TFn; lang: Lang }) {
  const addr = `${window.location.origin}/p/${slip.clinic_code}`, [qr, setQr] = useState('');
  useEffect(() => { QRCode.toDataURL(`${addr}/activate`, { margin: 1, width: 300 }).then(setQr); }, [addr]);
  return <><div className="slip printable"><div><h3>{clinic} · {t('Patient portal')}</h3>
    <div>{t('Portal address')}: <span className="addr">{addr}</span></div><div>{t('Mobile number ending')}: <b dir="ltr">{slip.phone_end}</b></div>
    <div style={{ marginTop: 8 }}>{t(slip.kind === 'reset' ? 'Code to set a new password' : 'Activation code')}</div><div className="code">{slip.code}</div>
    <div className="muted">{t('Valid until')} {when(slip.expires_at, lang)} · {t('works once')}</div>
    <ol><li>{t('Scan the square with the phone camera, or open the portal address.')}</li><li>{t('Type your mobile number and this code, then choose a password of at least 10 characters.')}</li><li>{t('From then on, log in with the mobile number and the password.')}</li></ol></div>
    {qr && <img src={qr} alt={t('QR of the activation page')} />}</div>
    <p className="muted noprint">{t('The code is shown only now. If the slip is lost, make a new code: the old one stops working.')}{slip.kind === 'reset' ? ` ${t('This code sets the password again and logs the patient out everywhere.')}` : ''}{slip.shared_active > 0 ? ` ${t('This mobile number is shared with other active portal accounts.')} ${t(slip.kind === 'reset' ? 'They are paused until each one gets a new code.' : 'The patient must type the password that number already has.')}` : ''}</p></>;
}

/** In the patient file: the portal account of this patient. */
export function PortalAccountButton({ patient }: { patient: { id: string } }) {
  const { t: t0, lang, can, me } = useApp(), t: TFn = (k) => (lang === 'ar' && (ar_portal[k] || ar_sec2[k])) || t0(k), [open, setOpen] = useState(false);
  if (!can('portal.manage')) return null;
  return <><button className="btn" onClick={() => setOpen(true)}>{t('Portal account')}</button>{open && <Modal title={t('Portal account')} onClose={() => setOpen(false)} wide><Style /><AccountPanel patientId={patient.id} t={t} lang={lang} clinic={nm({ name: me.org.name, name_ar: me.org.name_ar }, lang)} /></Modal>}</>;
}
function AccountPanel({ patientId, t, lang, clinic, changed }: { patientId: string; t: TFn; lang: Lang; clinic: string; changed?: () => void }) {
  const [n, setN] = useState(0), st = useLoad<any>(`/api/patients/${patientId}/portal-account`, [n]), [slip, setSlip] = useState<any>(null), [err, setErr] = useState(''), a = st.data?.account;
  const [mail, setMail] = useState(false), em = st.data?.email, canMail = !!em?.on && !!em?.has && !em?.refused;
  const run = async (f: () => Promise<any>) => { setErr(''); try { await f(); setN(n + 1); changed?.(); } catch (e: any) { setErr(e.message); } };
  if (!st.data) return <p className="muted">{t('Loading')}</p>;
  return <div className="col" style={{ gap: 10 }}>
    {!a ? <p className="noprint">{t('This patient has no portal account yet. Make an activation code, print the slip and hand it to the patient.')}</p>
      : <div className="row noprint" style={{ gap: 8, flexWrap: 'wrap' }}>{stateChip(a, t)}{a.locked && <span className="chip red">{t('Locked for 15 minutes after wrong passwords')}</span>}{a.code_waiting && <span className="chip">{t('A code is waiting until')} {when(a.code_expires_at, lang)}</span>}
        <span className="muted">{a.last_login_at ? `${t('Last login')}: ${when(a.last_login_at, lang)}` : t('Never logged in')}</span></div>}
    {slip && <Slip slip={slip} clinic={clinic} t={t} lang={lang} />}
    {slip?.email && <div className={`banner noprint ${slip.email.sent ? 'ok' : 'warn'}`} role="status" data-note="code-email">{slip.email.sent ? t('The code was also sent by email.') : <>{t('The email was not sent')}: {t(slip.email.reason)}. {t('The slip still works.')}</>}</div>}
    {em?.on && a?.status !== 'disabled' && <label className="row noprint"><input type="checkbox" data-act="code-email" disabled={!canMail} checked={mail && canMail} onChange={(e) => setMail(e.target.checked)} />{t('Also send the code by email')}{!canMail && <span className="muted">({t(em.refused ? 'the patient asked not to get emails' : 'no email address in the file')})</span>}</label>}
    <Err msg={err} />
    <div className="row noprint" style={{ gap: 8, flexWrap: 'wrap' }}>
      {a?.status !== 'disabled' && <button className="btn primary" onClick={() => run(async () => setSlip(await api(`/api/patients/${patientId}/portal-account`, { method: 'POST', body: { email: mail && canMail } })))}>{t(a?.status === 'active' ? 'New code to set the password again' : slip || a?.code_waiting ? 'Make another code' : 'Make an activation code')}</button>}
      {slip && <button className="btn" onClick={() => window.print()}>{t('Print the slip')}</button>}
      {a && a.status !== 'disabled' && <button className="btn" onClick={() => run(async () => { setSlip(null); await api(`/api/portal-accounts/${a.id}/disable`, { method: 'POST' }); })}>{t('Disable the portal account')}</button>}
      {a?.status === 'disabled' && <button className="btn primary" onClick={() => run(() => api(`/api/portal-accounts/${a.id}/enable`, { method: 'POST' }))}>{t('Enable the portal account')}</button>}</div>
    <small className="muted noprint">{t('The patient logs in with the mobile number in the file and a password of their own. A forgotten password is solved here with a new code. Online payment is not available in the portal.')}</small></div>;
}

/** The clinic's choices for the portal login: the optional second step by email, and what email is used for. */
function LoginOptions({ t, canManage }: { t: TFn; canManage: boolean }) {
  const [n, setN] = useState(0), s = useLoad<any>('/api/portal-settings', [n]), [err, setErr] = useState(''), [ok, setOk] = useState(false), d = s.data;
  if (!d) return null;
  const flip = async (on: boolean) => { setErr(''); setOk(false); try { await api('/api/portal-settings', { method: 'POST', body: { second_step: on } }); setOk(true); setN(n + 1); } catch (e: any) { setErr(e.message); } };
  return <fieldset className="col" data-box="portal-options" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, gap: 6 }} disabled={!canManage}>
    <legend style={{ fontWeight: 600, padding: '0 6px' }}>{t('Portal login options')}</legend>
    <label className="row"><input type="checkbox" data-act="second-step" checked={!!d.second_step} onChange={(e) => flip(e.target.checked)} />{t('Ask for a code by email after the password (second step)')}{ok && <span className="chip green">{t('Saved')}</span>}</label>
    <small className="muted">{t('A patient whose file has no email address logs in with the password alone.')}</small>
    {!d.email_on && <small className="banner warn">{t('Email sending is off (Settings, Messaging). Until it is on, no code can be emailed: the second step is skipped and "I forgot my password" is not shown.')}</small>}
    <small className="muted">{t('With email on, the login page shows "I forgot my password": a code goes to the email address in the file, valid 15 minutes, at most 3 a day. WhatsApp is never used for codes.')}</small>
    <Err msg={err} /></fieldset>;
}

/** Under "Portal and campaigns": every portal account with its state and last login. */
export function PortalAccounts() {
  const { t: t0, lang, can, me } = useApp(), t: TFn = (k) => (lang === 'ar' && (ar_portal[k] || ar_sec2[k])) || t0(k), [q, setQ] = useState(''), [n, setN] = useState(0), list = useLoad<any>(`/api/portal-accounts?q=${encodeURIComponent(q)}`, [q, n]), [open, setOpen] = useState<any>(null), d = list.data;
  return <div className="panel pad col" style={{ gap: 10 }}><Style />
    <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><input className="input" style={{ maxWidth: 320 }} placeholder={t('Search by name, mobile number or file number')} aria-label={t('Search by name, mobile number or file number')} value={q} onChange={(e) => setQ(e.target.value)} />
      <span className="grow" />{d && <span className="muted">{t('Portal address of the clinic')}: <b dir="ltr">{`${window.location.origin}/p/${d.clinic_code}`}</b></span>}</div>
    <small className="muted">{t('A portal account starts from the patient file: the button "Portal account" makes a code and a slip. Patients log in with mobile number and password; five wrong passwords lock the login for 15 minutes.')}</small>
    <LoginOptions t={t} canManage={can('portal.manage')} />
    <div className="tablewrap"><table className="data"><thead><tr><th>{t('File')}</th><th>{t('Patient')}</th><th>{t('Mobile number')}</th><th>{t('State')}</th><th>{t('Activated')}</th><th>{t('Last login')}</th><th /></tr></thead>
      <tbody>{(d?.rows ?? []).map((r: any) => <tr key={r.id}><td className="num">{r.file_no}</td><td>{r.patient}</td><td dir="ltr" style={{ textAlign: 'start' }}>{shown(r.phone)}{r.shares > 0 && <span className="chip" title={t('This mobile number is shared with other portal accounts.')}> +{r.shares}</span>}</td>
        <td><span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>{stateChip(r, t)}{r.locked && <span className="chip red">{t('Locked')}</span>}{r.code_waiting && <span className="chip">{t('Code waiting')}</span>}</span></td>
        <td>{r.activated_at ? cairoDay(r.activated_at) : ''}</td><td>{r.last_login_at ? when(r.last_login_at, lang) : <span className="muted">{t('Never logged in')}</span>}</td>
        <td>{can('portal.manage') && <button className="btn" onClick={() => setOpen(r)}>{t('Manage')}</button>}</td></tr>)}
        {d && !d.rows.length && <tr><td colSpan={7} className="muted">{t('No portal accounts yet.')}</td></tr>}</tbody></table></div>
    {open && <Modal title={`${t('Portal account')}: ${open.patient}`} onClose={() => { setOpen(null); setN(n + 1); }} wide><AccountPanel patientId={open.patient_id} t={t} lang={lang} clinic={nm({ name: me.org.name, name_ar: me.org.name_ar }, lang)} changed={() => setN(n + 1)} /></Modal>}</div>;
}
