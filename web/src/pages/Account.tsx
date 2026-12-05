/** "My account": change the password, and turn two factor login (a code from an authenticator app) on or off. */
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, useApp, useLoad } from '../lib';
import { Field, Modal } from '../ui/bits';
import { secT } from '../ar_sec';
import { sec2T } from '../ar_sec2';

export function AccountModal({ onClose }: { onClose: () => void }) {
  const { t: t0, lang } = useApp(), t = secT(lang, t0), two = useLoad<{ enabled: boolean; recovery_left: number }>('/api/auth/2fa'), required = !!(useApp().me as any).two_factor?.required;
  const [pw, setPw] = useState({ current: '', next: '' }), [pwMsg, setPwMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [step, setStep] = useState<'idle' | 'password' | 'scan' | 'codes' | 'off'>('idle'), [v, setV] = useState({ password: '', code: '' }), [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null), [qr, setQr] = useState(''), [codes, setCodes] = useState<string[]>([]), [err, setErr] = useState('');
  useEffect(() => { if (setup) QRCode.toDataURL(setup.otpauth, { margin: 1, width: 220 }).then(setQr).catch(() => setQr('')); }, [setup]);
  const run = async (f: () => Promise<void>) => { setErr(''); try { await f(); } catch (e: any) { setErr(e.message); } };
  const savePw = async () => { try { await api('/api/auth/password', { method: 'POST', body: pw }); setPw({ current: '', next: '' }); setPwMsg({ text: 'Password changed', ok: true }); } catch (e: any) { setPwMsg({ text: e.message, ok: false }); } };
  return <Modal title={t('My account')} onClose={onClose}>
    <h3 className="acct">{t('Password')}</h3>
    <Field label={t('Current password')}><input className="input" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
    <Field label={t('New password (8 characters or more, with a letter and a digit)')}><input className="input" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
    {pwMsg && <div className={`banner ${pwMsg.ok ? 'ok' : 'err'}`}>{t(pwMsg.text)}</div>}
    <div className="row"><span className="grow" /><button className="btn primary" disabled={!pw.current || pw.next.length < 8} onClick={savePw}>{t('Change password')}</button></div>

    <h3 className="acct">{t('Two factor login')}</h3>
    <p className="muted">{t('After your password, the login asks for a 6 digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Aegis and others, all free). A stolen password alone then opens nothing.')}</p>
    {two.data?.enabled && step === 'idle' && <><div className="banner ok">{t('Two factor login is on.')} {t('Recovery codes left')}: {two.data.recovery_left}</div>{required ? <small className="muted" data-note="2fa-required">{sec2T(lang, t)('Your group requires two factor login, so it cannot be turned off here. If you lose your phone, ask IT to reset it.')}</small> : <div className="row"><span className="grow" /><button className="btn" data-act="2fa-off" onClick={() => { setStep('off'); setV({ password: '', code: '' }); }}>{t('Turn off')}</button></div>}</>}
    {two.data && !two.data.enabled && step === 'idle' && <div className="row"><span className="grow" /><button className="btn primary" data-act="2fa-on" onClick={() => { setStep('password'); setV({ password: '', code: '' }); }}>{t('Turn on two factor login')}</button></div>}
    {step === 'password' && <><Field label={t('Your password, to start')}><input className="input" type="password" autoComplete="current-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
      <div className="row"><span className="grow" /><button className="btn" onClick={() => setStep('idle')}>{t('Cancel')}</button><button className="btn primary" disabled={!v.password} onClick={() => run(async () => { setSetup(await api('/api/auth/2fa/setup', { method: 'POST', body: { password: v.password } })); setStep('scan'); })}>{t('Next')}</button></div></>}
    {step === 'scan' && setup && <><p>{t('1. Open the authenticator app on your phone and scan this square. If you cannot scan, type the key below into the app.')}</p>
      <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>{qr && <img src={qr} alt={t('QR code for the authenticator app')} width={180} height={180} />}<div><small className="muted">{t('Key')}</small><div className="num" dir="ltr" style={{ wordBreak: 'break-all', fontWeight: 600 }}>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</div><small className="muted">{t('This key is shown only now.')}</small></div></div>
      <Field label={t('2. Type the 6 digit code the app shows')}><input className="input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} dir="ltr" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value.replace(/\D/g, '') })} /></Field>
      <div className="row"><span className="grow" /><button className="btn" onClick={() => setStep('idle')}>{t('Cancel')}</button><button className="btn primary" disabled={v.code.length !== 6} onClick={() => run(async () => { const r = await api('/api/auth/2fa/enable', { method: 'POST', body: { code: v.code } }); setCodes(r.recovery_codes); setSetup(null); setStep('codes'); two.reload(); })}>{t('Confirm and turn on')}</button></div></>}
    {step === 'codes' && <><div className="banner ok">{t('Two factor login is on.')}</div><p><b>{t('Recovery codes. Write them down now: they are shown only once.')}</b> {t('Each code works one time, in place of the app code, if you lose your phone.')}</p>
      <pre className="codes" dir="ltr">{codes.join('\n')}</pre><div className="row"><span className="grow" /><button className="btn" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>{t('Copy')}</button><button className="btn primary" onClick={() => { setCodes([]); setStep('idle'); }}>{t('I wrote them down')}</button></div></>}
    {step === 'off' && <><Field label={t('Your password')}><input className="input" type="password" autoComplete="current-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>
      <Field label={t('A code from the app, or a recovery code')}><input className="input" dir="ltr" autoComplete="one-time-code" value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} /></Field>
      <div className="row"><span className="grow" /><button className="btn" onClick={() => setStep('idle')}>{t('Cancel')}</button><button className="btn primary" disabled={!v.password || !v.code} onClick={() => run(async () => { await api('/api/auth/2fa/disable', { method: 'POST', body: v }); setStep('idle'); two.reload(); })}>{t('Turn off two factor login')}</button></div></>}
    {err && <div className="banner err" role="alert">{sec2T(lang, t)(err)}</div>}
  </Modal>;
}
