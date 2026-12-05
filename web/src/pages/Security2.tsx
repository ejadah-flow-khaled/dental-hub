/**
 * The rule "two factor login required for a group".
 *  - ForcedTwoFactor: the only screen a limited session sees (after the deadline, without two factor): the set up steps, the language button, log out.
 *  - TwoFactorBanner: the reminder during the grace days.
 *  - GroupTwoFactor: in Settings, Permission groups: switch the rule on or off for one group, with grace days and the count of members without it.
 *  - useTwoFactorWatch: when any answer of the server says "set up required", the app asks "who am I" again and shows the forced screen.
 */
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, cairoDay, makeT, Lang } from '../lib';
import { Field } from '../ui/bits';
import { secT } from '../ar_sec';
import { sec2T } from '../ar_sec2';
import { dayT } from '../ar_day';

export const SETUP_REQUIRED = 'two_factor_setup_required';
export function useTwoFactorWatch(reload: () => void) {
  useEffect(() => {
    const real = window.fetch;
    window.fetch = async (...a: Parameters<typeof fetch>) => { const r = await real(...a); if (r.status === 403) r.clone().json().then((d) => { if (d?.code === SETUP_REQUIRED) reload(); }).catch(() => 0); return r; };
    return () => { window.fetch = real; };
  }, []);
}

export function ForcedTwoFactor({ user, lang, setLang, onDone }: { user: { name: string; email: string }; lang: Lang; setLang: (l: Lang) => void; onDone: () => void }) {
  const t = dayT(lang, sec2T(lang, secT(lang, makeT(lang))));
  // Which rule asks for it: the group's, or the one for everyone in the clinic (a limited session may ask "who am I").
  const [by, setBy] = useState('');
  useEffect(() => { api('/api/me').then((m: any) => setBy(m?.two_factor?.by ?? '')).catch(() => 0); }, []);
  const [step, setStep] = useState<'intro' | 'scan' | 'codes'>('intro'), [password, setPassword] = useState(''), [code, setCode] = useState(''), [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null), [qr, setQr] = useState(''), [codes, setCodes] = useState<string[]>([]), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { if (setup) QRCode.toDataURL(setup.otpauth, { margin: 1, width: 220 }).then(setQr).catch(() => setQr('')); }, [setup]);
  const run = async (f: () => Promise<void>) => { setErr(''); setBusy(true); try { await f(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const logout = async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => 0); location.href = '/'; };
  return <div className="login" data-screen="forced-2fa"><div className="panel" style={{ maxWidth: 560 }}>
    <div className="row"><h1 className="grow" style={{ fontSize: 22 }}>{t('Two factor login is required')}</h1>
      <button type="button" className="btn small" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button><button type="button" className="btn small" onClick={logout}>{t('Log out')}</button></div>
    <div className="muted" dir="ltr" style={{ textAlign: 'start' }}>{user.name} · {user.email}</div>
    {step === 'intro' && <><p>{by === 'clinic' ? t('This clinic requires two factor login for everyone. Set it up now to continue: until then nothing else opens.') : t('Your group requires two factor login. Set it up now to continue: until then nothing else opens.')}</p>
      <p className="muted">{t('It takes about two minutes and needs an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Aegis and others, all free).')}</p>
      <form onSubmit={(e) => { e.preventDefault(); run(async () => { setSetup(await api('/api/auth/2fa/setup', { method: 'POST', body: { password } })); setPassword(''); setStep('scan'); }); }} className="col" style={{ gap: 10 }}>
        <Field label={t('Your password, to start')}><input className="input" type="password" dir="ltr" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <button className="btn primary" style={{ justifyContent: 'center' }} disabled={!password || busy}>{t('Start the set up')}</button></form></>}
    {step === 'scan' && setup && <form className="col" style={{ gap: 10 }} onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await api('/api/auth/2fa/enable', { method: 'POST', body: { code } }); setCodes(r.recovery_codes); setSetup(null); setStep('codes'); }); }}>
      <p>{t('1. Open the authenticator app on your phone and scan this square. If you cannot scan, type the key below into the app.')}</p>
      <div className="row" style={{ alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>{qr && <img src={qr} alt={t('QR code for the authenticator app')} width={180} height={180} />}<div style={{ minWidth: 0, flex: 1 }}><small className="muted">{t('Key')}</small><div className="num" dir="ltr" data-key style={{ wordBreak: 'break-all', fontWeight: 600 }}>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</div><small className="muted">{t('This key is shown only now.')}</small></div></div>
      <Field label={t('2. Type the 6 digit code the app shows')}><input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} dir="ltr" autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
      <button className="btn primary" style={{ justifyContent: 'center' }} disabled={code.length !== 6 || busy}>{t('Confirm and turn on')}</button></form>}
    {step === 'codes' && <><div className="banner ok" role="status">{t('Two factor login is on. You can work now.')}</div>
      <p><b>{t('Recovery codes. Write them down now: they are shown only once.')}</b> {t('Each code works one time, in place of the app code, if you lose your phone.')}</p>
      <pre className="codes" dir="ltr">{codes.join('\n')}</pre>
      <div className="row"><span className="grow" /><button className="btn" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>{t('Copy')}</button><button className="btn primary" data-act="continue" onClick={() => { setCodes([]); onDone(); }}>{t('Continue to the system')}</button></div></>}
    {err && <div className="banner err" role="alert">{t(err)}</div>}
  </div></div>;
}

/** During the grace days: a line on every screen with the days left. */
export function TwoFactorBanner({ state, lang, onOpen }: { state: any; lang: Lang; onOpen: () => void }) {
  if (!state?.required || state.enabled || state.limited) return null;
  const t = dayT(lang, sec2T(lang, makeT(lang)));
  return <div className="banner warn row" role="status" data-banner="2fa" style={{ margin: '10px 16px 0', gap: 10, flexWrap: 'wrap' }}>
    <span className="grow">{state.by === 'clinic' ? t('This clinic requires two factor login for everyone.') : t('Your group requires two factor login.')} {t('Days left to set it up')}: <b className="num">{state.days_left}</b>. {t('After that, nothing opens until it is set up.')}</span>
    <button className="btn" onClick={onOpen}>{t('Set it up now')}</button></div>;
}

/** In the window of one permission group: the rule, its grace days, and how many members still have to set it up. */
export function GroupTwoFactor({ group, lang, canManage, onChanged }: { group: any; lang: Lang; canManage: boolean; onChanged: (g: any) => void }) {
  const t = sec2T(lang, makeT(lang));
  const [on, setOn] = useState(!!group.require_2fa), [days, setDays] = useState<number>(group.require_2fa_grace_days ?? 0), [ask, setAsk] = useState(false), [err, setErr] = useState(''), [ok, setOk] = useState(false), [g, setG] = useState(group);
  const save = async () => { setErr(''); setOk(false); try { const r = await api(`/api/permission-groups/${group.id}/two-factor`, { method: 'POST', body: { required: on, grace_days: on ? days : 0 } }); setG({ ...g, ...r }); setAsk(false); setOk(true); onChanged(r); } catch (e: any) { setErr(e.message); setAsk(false); } };
  const changed = on !== !!g.require_2fa || (on && days !== g.require_2fa_grace_days), needAsk = on && !g.require_2fa && g.without_2fa > 0;
  return <fieldset className="col" data-box="group-2fa" style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, gap: 8 }} disabled={!canManage}>
    <legend style={{ fontWeight: 600, padding: '0 6px' }}>{t('Two factor login for this group')}</legend>
    <div className="muted">{g.require_2fa ? `${t('The rule is on since')} ${cairoDay(g.require_2fa_since)}` : t('The rule is off.')} · <b className="num">{g.without_2fa}</b> {t('of')} <b className="num">{g.users}</b> {t('members have not set it up yet')}</div>
    <label className="row"><input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); setOk(false); }} />{t('Members of this group must use two factor login')}</label>
    {on && <Field label={t('Grace days (0 to 30)')}><input className="input" type="number" min={0} max={30} style={{ maxWidth: 120 }} value={days} onChange={(e) => { setDays(Math.max(0, Math.min(30, Math.round(Number(e.target.value) || 0)))); setOk(false); }} /></Field>}
    <small className="muted">{t('During the grace days a member without it sees a reminder on every screen. After them, logging in opens only the set up steps until it is done. With 0 days this starts at once, also for people who are logged in now.')} {t('A member cannot switch it off while the rule is on. IT can reset it for a lost phone; the member then sets it up again.')}</small>
    {ask && <div className="banner warn" role="alertdialog"><b className="num">{g.without_2fa}</b> {t('of')} <b className="num">{g.users}</b> {t('will have to set up two factor login')} {days === 0 ? t('at once: they can do nothing else until it is done.') : <>{t('within these days')}: <b className="num">{days}</b>.</>}
      <div className="row" style={{ marginTop: 8 }}><span className="grow" /><button type="button" className="btn" onClick={() => setAsk(false)}>{makeT(lang)('Cancel')}</button><button type="button" className="btn primary" data-act="rule-confirm" onClick={save}>{t('Confirm')}</button></div></div>}
    {err && <div className="banner err" role="alert">{t(err)}</div>}{ok && <div className="banner ok" role="status">{t('Rule saved')}</div>}
    {canManage && !ask && <div className="row"><span className="grow" /><button type="button" className="btn primary" data-act="rule-save" disabled={!changed} onClick={() => (needAsk ? setAsk(true) : save())}>{t('Save the rule')}</button></div>}
  </fieldset>;
}
