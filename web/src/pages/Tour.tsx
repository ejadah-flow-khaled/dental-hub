import { ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, cairoDay, hm, useApp } from '../lib';
import { setFocus } from '../tour';

/**
 * The demo tour (docs/DEMO-TOUR.md): a bar under the top bar that walks through seven real screens on one sample patient.
 * It only opens screens and records; every number on them is worked out by the app as on any other day. The bar itself shows
 * no result, only where to look. The step is kept in the tab's session storage, so a reload stays on the same step.
 */
type Tour = { patient: { id: string; name: string; file_no: number; phone: string; branch_id: string }; visit: { id: string; starts_at: string; status: string; today: boolean } | null;
  studies: Record<'panoramic' | 'periapical' | 'cbct' | 'photo' | 'scan', string | null>; designs: Record<'implant' | 'smile' | 'cad', { id: string; title: string } | null>;
  lab_order: { id: string; number: number; status: string } | null; portal: { code: string; phone: string; active: boolean; sample_password: string | null } | null; missing: string[] };

const STEP_KEY = 'dh-tour-step';
export const TOUR_STEPS = ['Reception and the appointment', 'Patient file and X-rays', 'Implant plan on the CBCT', 'Smile design', 'Crown check', 'Lab order', 'Patient portal'];

/** The Tour button of the top bar: shown only when this organisation has the sample tour (GET /api/tour answers). */
export function TourButton({ on, onClick }: { on: boolean; onClick: () => void }) {
  const { t, can } = useApp(), [has, setHas] = useState(false);
  useEffect(() => { if (can('patients.view')) api('/api/tour').then(() => setHas(true)).catch(() => setHas(false)); }, []);
  if (!has) return null;
  return <button className={`btn${on ? ' primary' : ''}`} data-tour="button" aria-pressed={on} onClick={onClick}>{t('Tour')}</button>;
}

export function TourBar({ onEnd }: { onEnd: () => void }) {
  const { t, setBranch } = useApp(), nav = useNavigate();
  const [step, setStep] = useState(() => Math.min(6, Math.max(0, Number(sessionStorage.getItem(STEP_KEY) ?? 0) || 0)));
  const [d, setD] = useState<Tour | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const load = () => api<Tour>('/api/tour').then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  const go = (n: number, data = d) => {
    if (!data) return; sessionStorage.setItem(STEP_KEY, String(n)); setStep(n); setErr('');
    const p = data.patient, stamp = `?tour=${Date.now()}`, design = (k: 'implant' | 'smile' | 'cad') => { const x = data.designs[k]; if (!x) return; setFocus({ design: x.id, designPatient: p.id, designKind: k, ...(k === 'cad' ? { cadZoom: '1' } : {}) }); nav(`/design${stamp}`); };
    if (n === 0) { setBranch(p.branch_id); nav(`/calendar${stamp}`); }
    if (n === 1) { setFocus({ patientTab: 'Xrays', ...(data.studies.panoramic ? { openStudy: data.studies.panoramic } : {}) }); nav(`/patients/${p.id}${stamp}`); }
    if (n === 2) design('implant');
    if (n === 3) design('smile');
    if (n === 4) design('cad');
    if (n === 5) nav(`/lab${stamp}`);
    if (n === 6 && data.portal) window.open(`/p/${encodeURIComponent(data.portal.code)}`, '_blank', 'noopener');
  };
  useEffect(() => { if (d) go(step, d); }, [d]);
  const book = async () => { setBusy(true); try { await api('/api/tour/visit', { method: 'POST' }); const fresh = await api<Tour>('/api/tour'); setD(fresh); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  if (!d) return <div className="tourbar" data-tour="bar" role="region" aria-label={t('Tour')}>{err ? <span className="muted">{err}</span> : <span className="muted">{t('Loading')}</span>}</div>;
  const p = d.patient, v = d.visit;
  const line: Record<number, ReactNode> = {
    0: v?.today ? <>{t('Today')} <b className="num">{hm(v.starts_at)}</b> · {t(v.status)} · {t('Open the appointment on the calendar.')}</>
      : <>{t('This patient has no visit today.')} <button className="btn small primary" data-tour="book" disabled={busy} onClick={book}>{t("Book today's visit")}</button></>,
    1: d.studies.panoramic || d.studies.periapical ? t('The X-rays of the patient open in the viewer: zoom, measure, and run the analysis.') : t('This patient has no X-rays.'),
    2: d.designs.implant ? t('The saved plan on the CBCT: the distances, the bone thickness and the canal are measured by the server when it opens.') : t('The CBCT sample is not installed on this computer, so this step is empty.'),
    3: d.designs.smile ? t('The face points come from the face model; the dentist checks and moves them.') : t('No smile design yet for this patient.'),
    4: d.designs.cad ? t('The crown for tooth 36 with its saved check: contacts, bite, room for the material and undercut, measured on the scan.') : t('The 3D scan sample is not installed on this computer, so this step is empty.'),
    5: d.lab_order ? <>{t('Lab order')} <b className="num">#{d.lab_order.number}</b> · {t(d.lab_order.status)} · {t('Search the list for the patient to open it.')}</> : t('No lab order yet for this patient.'),
    6: d.portal?.active ? <>{t('The portal opened in a new tab. Log in with the mobile number')} <b className="num" dir="ltr">{d.portal.phone}</b>{d.portal.sample_password ? <> {t('and the password')} <b className="num" dir="ltr">{d.portal.sample_password}</b></> : <> · {t('the sample password was changed')}</>} <button className="btn small" onClick={() => go(6)}>{t('Open the portal again')}</button></> : t('The patient has no portal login.'),
  };
  return <div className="tourbar" data-tour="bar" role="region" aria-label={t('Tour')}>
    <span className="chip teal num" data-tour="step">{step + 1} / {TOUR_STEPS.length}</span>
    <b data-tour="title">{t(TOUR_STEPS[step])}</b>
    <span className="muted">· {p.name} · <span className="num">#{p.file_no}</span>{v?.today ? <> · {cairoDay(v.starts_at)}</> : null}</span>
    <span className="grow" data-tour="line">{line[step]}</span>
    {err && <span className="chip red">{err}</span>}
    <button className="btn small" data-tour="back" disabled={step === 0} onClick={() => go(step - 1)}>{t('Back')}</button>
    {step < TOUR_STEPS.length - 1 ? <button className="btn small primary" data-tour="next" onClick={() => go(step + 1)}>{t('Next')}</button> : null}
    <button className="btn small" data-tour="end" onClick={() => { sessionStorage.removeItem(STEP_KEY); onEnd(); }}>{t('End the tour')}</button>
  </div>;
}
