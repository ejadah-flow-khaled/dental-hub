/** Screens for modules 14 to 27. Lists use the shared Crud component; the parts with their own logic are below. */
import { useEffect, useRef, useState } from 'react';
import { SendFromSystem } from './Messaging';
import QRCode from 'qrcode';
import { api, cairoDay, makeT, nm, srv, useApp, useLoad, Lang } from '../lib';
import { Err, Field, Modal, PatientPicker } from '../ui/bits';
import { Col } from '../ui/DataList';
import { Crud, FieldDef, opts, useRows } from '../ui/Crud';
import { Tabs } from './Ops';

type TFn = (k: string) => string;
export const egp = (n: any) => Number(n || 0).toLocaleString('en', { maximumFractionDigits: 2 });
const wa = (phone: string | undefined, text: string) => `https://wa.me/${String(phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
const origin = () => window.location.origin;

/** A box to sign in with a finger, a pen or the mouse. Gives a PNG picture of the signature. */
export function SignaturePad({ onChange, t }: { onChange: (png: string) => void; t: TFn }) {
  const ref = useRef<HTMLCanvasElement>(null), on = useRef(false);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [((e.clientX - r.left) * ref.current!.width) / r.width, ((e.clientY - r.top) * ref.current!.height) / r.height]; };
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); onChange(''); };
  return <div className="sigpad"><canvas ref={ref} width={560} height={160} aria-label={t('Signature')}
    onPointerDown={(e) => { on.current = true; (e.target as Element).setPointerCapture(e.pointerId); const x = ref.current!.getContext('2d')!, [a, b] = pos(e); x.lineWidth = 2.4; x.lineCap = 'round'; x.strokeStyle = '#10212B'; x.beginPath(); x.moveTo(a, b); }}
    onPointerMove={(e) => { if (!on.current) return; const x = ref.current!.getContext('2d')!, [a, b] = pos(e); x.lineTo(a, b); x.stroke(); }}
    onPointerUp={() => { on.current = false; onChange(ref.current!.toDataURL('image/png')); }} /><button type="button" className="btn" onClick={clear}>{t('Clear')}</button></div>;
}

/** The options of a plan as cards, with the patient's share after insurance. Used in the clinic, on the patient's link and in the portal. */
export function PlanCards({ options, pick, picked, accepted, t }: { options: any[]; pick?: (i: number) => void; picked?: number | null; accepted?: number | null; t: TFn }) {
  return <div className="plancards">{options.map((o, i) => <div key={i} className={`plancard${picked === i ? ' on' : ''}${accepted === i ? ' accepted' : ''}`} onClick={() => pick?.(i)} role={pick ? 'button' : undefined}>
    <h3>{o.name}{accepted === i && <span className="chip green">{t('Accepted')}</span>}</h3>
    <table><tbody>{o.lines.map((l: any, k: number) => <tr key={k}><td>{l.name}{l.tooth ? ` · ${t('Tooth')} ${l.tooth}` : ''}<small>{t('Phase')} {l.phase || 1} · {t('Visit')} {l.visit || 1}</small></td><td className="num">{egp(l.price)}</td></tr>)}</tbody></table>
    <div className="plantot"><span>{t('Total')}</span><b className="num">{egp(o.total)}</b></div>
    {o.insurer > 0 && <div className="plantot"><span>{t('Insurance pays')} ({o.coverage}%)</span><span className="num">{egp(o.insurer)}</span></div>}
    <div className="plantot big"><span>{t('You pay')}</span><b className="num">{egp(o.patient)} {t('EGP')}</b></div></div>)}</div>;
}
function AcceptBox({ options, onAccept, t }: { options: any[]; onAccept: (b: any) => Promise<any>; t: TFn }) {
  const [opt, setOpt] = useState<number | null>(options.length === 1 ? 0 : null), [name, setName] = useState(''), [sig, setSig] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  return <div className="acceptbox"><PlanCards options={options} pick={setOpt} picked={opt} t={t} />
    <Field label={t('Full name of the person who accepts')}><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
    <div className="field">{t('Signature')}<SignaturePad onChange={setSig} t={t} /></div>{err && <div className="banner err">{t(err)}</div>}
    <button className="btn primary" disabled={busy || opt === null || name.trim().length < 3 || !sig} onClick={async () => { setBusy(true); setErr(''); try { await onAccept({ option: opt, name, signature: sig }); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }}>{t('I accept this option')}</button></div>;
}

// ---------- 15. Treatment plans
function PlanEditor({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { t, lang, can } = useApp(), cat = useLoad<any>('/api/catalog'), saved = useLoad<any>(id ? `/api/plans/${id}` : null), [planId, setPlanId] = useState(id);
  const [v, setV] = useState<any>({ title: '', note: '', options: [{ name: 'Basic', coverage: 0, lines: [] }] }), [patient, setPatient] = useState<any>(null), [err, setErr] = useState(''), [link, setLink] = useState(''), [mode, setMode] = useState<'edit' | 'present' | 'accept'>('edit');
  useEffect(() => { if (saved.data) { setV({ title: saved.data.title, note: saved.data.note ?? '', options: saved.data.options }); setPatient({ id: saved.data.patient_id, full_name: saved.data.patient, phone: saved.data.phone }); } }, [saved.data]);
  const locked = saved.data?.status === 'accepted', procs: any[] = cat.data?.procedures ?? [];
  const tot = (o: any) => { const total = o.lines.reduce((n: number, l: any) => n + Number(l.price || 0), 0), insurer = Math.round(total * Number(o.coverage || 0)) / 100; return { ...o, total, insurer, patient: total - insurer }; };
  const setOpt = (i: number, patch: any) => setV({ ...v, options: v.options.map((o: any, k: number) => (k === i ? { ...o, ...patch } : o)) });
  const setLine = (i: number, k: number, patch: any) => setOpt(i, { lines: v.options[i].lines.map((l: any, j: number) => (j === k ? { ...l, ...patch } : l)) });
  const save = async () => { setErr(''); try { const body = { patient_id: patient?.id, title: v.title, note: v.note, options: v.options.map((o: any) => ({ name: o.name, coverage: Number(o.coverage || 0), lines: o.lines.map((l: any) => ({ procedure_id: l.procedure_id, name: l.name, tooth: l.tooth ? Number(l.tooth) : undefined, phase: Number(l.phase || 1), visit: Number(l.visit || 1), price: Number(l.price || 0) })) })) };
    if (planId) await api(`/api/r/plans/${planId}`, { method: 'PATCH', body }); else setPlanId((await api('/api/r/plans', { method: 'POST', body })).id); saved.reload(); return true; } catch (e: any) { setErr(e.message); return false; } };
  const share = async () => { if (!planId || !(locked || (await save()))) return; try { const r = await api(`/api/plans/${planId}/share`, { method: 'POST', body: {} }); setLink(`${origin()}/plan/${r.token}`); } catch (e: any) { setErr(e.message); } };
  if (mode === 'present') return <div className="present" role="dialog"><div className="presenthead"><b>{v.title}</b><span className="grow" /><button className="btn" onClick={() => setMode('edit')}>{t('Close')} ✕</button></div>{v.note && <p className="presentnote">{v.note}</p>}<PlanCards options={v.options.map(tot)} accepted={saved.data?.accepted_option} t={t} /></div>;
  return <Modal title={`${t('Treatment plan')}${patient ? ' · ' + patient.full_name : ''}`} onClose={onClose} wide>
    {!patient ? <Field label={t('Patient')}><PatientPicker onPick={setPatient} autoFocus /></Field> : mode === 'accept' ? <AcceptBox options={v.options.map(tot)} t={t} onAccept={async (b) => { await api(`/api/plans/${planId}/accept`, { method: 'POST', body: b }); setMode('edit'); saved.reload(); }} /> : <>
      {locked && <div className="banner ok">{t('Accepted by')} {saved.data.accepted_name} · {cairoDay(saved.data.accepted_at)}. {t('The procedures were added to the tooth chart as planned work.')}{saved.data.signature && <img className="sigimg" src={saved.data.signature} alt={t('Signature')} />}</div>}
      <div className="grid2"><Field label={t('Plan title')}><input className="input" value={v.title} disabled={locked} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field><Field label={t('Explanation for the patient')}><input className="input" value={v.note} disabled={locked} onChange={(e) => setV({ ...v, note: e.target.value })} /></Field></div>
      <div className="planedit">{v.options.map((o: any, i: number) => { const x = tot(o); return <div key={i} className={`plancard${saved.data?.accepted_option === i ? ' accepted' : ''}`}>
        <div className="row"><input className="input grow" aria-label={t('Option name')} value={o.name} disabled={locked} onChange={(e) => setOpt(i, { name: e.target.value })} />{!locked && v.options.length > 1 && <button className="btn" onClick={() => setV({ ...v, options: v.options.filter((_: any, k: number) => k !== i) })}>✕</button>}</div>
        {o.lines.map((l: any, k: number) => <div key={k} className="planline"><span className="grow">{l.name}</span><input className="input" aria-label={t('Tooth')} placeholder={t('Tooth')} value={l.tooth ?? ''} disabled={locked} onChange={(e) => setLine(i, k, { tooth: e.target.value.replace(/\D/g, '').slice(0, 2) })} /><input className="input" aria-label={t('Phase')} title={t('Phase')} type="number" min={1} value={l.phase ?? 1} disabled={locked} onChange={(e) => setLine(i, k, { phase: e.target.value })} /><input className="input" aria-label={t('Visit')} title={t('Visit')} type="number" min={1} value={l.visit ?? 1} disabled={locked} onChange={(e) => setLine(i, k, { visit: e.target.value })} /><input className="input num" aria-label={t('Price')} type="number" min={0} value={l.price} disabled={locked} onChange={(e) => setLine(i, k, { price: e.target.value })} />{!locked && <button className="btn" onClick={() => setOpt(i, { lines: o.lines.filter((_: any, j: number) => j !== k) })}>✕</button>}</div>)}
        {!locked && <select className="input" aria-label={t('Add a procedure')} value="" onChange={(e) => { const p = procs.find((q) => q.id === e.target.value); if (p) setOpt(i, { lines: [...o.lines, { procedure_id: p.id, name: nm(p, lang), price: p.price ?? 0, phase: 1, visit: 1 }] }); }}><option value="">+ {t('Add a procedure')}</option>{procs.map((p) => <option key={p.id} value={p.id}>{nm(p, lang)} · {egp(p.price)}</option>)}</select>}
        <div className="planline"><span className="grow">{t('Insurance covers')} %</span><input className="input num" type="number" min={0} max={100} aria-label={t('Insurance covers')} value={o.coverage ?? 0} disabled={locked} onChange={(e) => setOpt(i, { coverage: e.target.value })} /></div>
        <div className="plantot"><span>{t('Total')}</span><b className="num">{egp(x.total)}</b></div><div className="plantot big"><span>{t('Patient share')}</span><b className="num">{egp(x.patient)}</b></div></div>; })}
        {!locked && v.options.length < 3 && <button className="btn planadd" onClick={() => setV({ ...v, options: [...v.options, { name: ['Basic', 'Standard', 'Premium'][v.options.length], coverage: 0, lines: [...v.options[v.options.length - 1].lines] }] })}>+ {t('Option')}</button>}</div>
      <Err msg={err} />
      {link && <div className="banner ok"><input className="input" readOnly value={link} onFocus={(e) => e.target.select()} aria-label={t('Link for the patient')} /><small>{t('The link works for 14 days. The patient reads the options at home and can accept with a signature.')}</small>{patient.phone && <a className="btn" target="_blank" rel="noreferrer" href={wa(patient.phone, `${t('Your treatment plan from the clinic')}: ${link}`)}>{t('Send by WhatsApp')}</a>}<SendFromSystem patientId={patient.id} text={`${t('Your treatment plan from the clinic')}: ${link}`} purpose="plan_link" refId={planId ?? undefined} /></div>}
      {saved.data?.versions?.length > 1 && <small className="muted">{t('Versions')}: {saved.data.versions.map((x: any) => `${x.version} (${cairoDay(x.saved_at)}, ${x.saved_by ?? ''})`).join(' · ')}</small>}
      <div className="row"><span className="grow" /><button className="btn" data-act="present" onClick={() => setMode('present')}>{t('Present to the patient')}</button>{can('plans.manage') && planId && !locked && <button className="btn" onClick={async () => (await save()) && setMode('accept')}>{t('Accept here with signature')}</button>}{can('plans.manage') && planId && <button className="btn" onClick={share}>{t('Link for the patient')}</button>}{can('plans.manage') && !locked && <button className="btn primary" disabled={!v.title || !v.options.every((o: any) => o.lines.length)} onClick={save}>{t('Save')}</button>}</div></>}
  </Modal>;
}
export function PlansPage() {
  const { t, lang, can } = useApp(), [open, setOpen] = useState<string | null | undefined>(undefined), [key, setKey] = useState(0);
  const cols: Col[] = [{ key: 'patient', label: t('Patient') }, { key: 'title', label: t('Plan title') }, { key: 'status', label: t('Status'), render: (r) => <span className={`chip ${r.status === 'accepted' ? 'green' : r.status === 'declined' ? 'red' : ''}`}>{t(r.status)}</span> }, { key: 'best_total', label: t('Highest option'), end: true, render: (r) => <span className="num">{egp(r.best_total)}</span> }, { key: 'doctor', label: t('Doctor'), render: (r) => nm(r, lang, 'doctor') }, { key: 'version', label: t('Version'), end: true }, { key: 'accepted_at', label: t('Accepted'), render: (r) => (r.accepted_at ? cairoDay(r.accepted_at) : '') }, { key: 'created_at', label: t('Created'), render: (r) => cairoDay(r.created_at) }];
  return <div className="page"><h1>{t('Treatment plans')}</h1>
    <Crud id="plans" res="plans" noun="Treatment plan" columns={cols} fields={[]} manage={false} onRow={(r) => setOpen(r.id)} reloadKey={key} actions={can('plans.manage') && <button className="btn primary" onClick={() => setOpen(null)}>+ {t('Treatment plan')}</button>} />
    {open !== undefined && <PlanEditor id={open} onClose={() => { setOpen(undefined); setKey(key + 1); }} />}</div>;
}

// ---------- pages for people outside the clinic (no login): plan link, patient portal, case guest
export function PubShell({ title, sub, lang, setLang, children }: { title: string; sub?: string; lang: Lang; setLang: (l: Lang) => void; children: any }) {
  return <div className="pub" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}><header><div><b>{title}</b>{sub && <small>{sub}</small>}</div><button className="btn" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button></header><main>{children}</main></div>;
}
function usePub<T>(path: string) { const [data, setData] = useState<T | null>(null), [err, setErr] = useState(''), [n, setN] = useState(0); useEffect(() => { fetch(path).then(async (r) => (r.ok ? setData(await r.json()) : setErr(srv((await r.json()).message || 'This link is not valid any more')))).catch(() => setErr('No connection')); }, [path, n]); return { data, err, reload: () => setN(n + 1) }; }
const post = async (path: string, body: any) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(srv(d.message || 'Failed')); return d; };

export function PublicPlan({ token }: { token: string }) {
  const [lang, setLang] = useState<Lang>('ar'), t = makeT(lang), p = usePub<any>(`/api/pub/plan/${token}`), d = p.data;
  if (p.err) return <PubShell title="Dental Hub" lang={lang} setLang={setLang}><div className="banner err">{t(p.err)}</div></PubShell>;
  if (!d) return <PubShell title="Dental Hub" lang={lang} setLang={setLang}><p>{t('Loading')}</p></PubShell>;
  return <PubShell title={lang === 'ar' && d.clinic_ar ? d.clinic_ar : d.clinic} sub={d.doctor ?? ''} lang={lang} setLang={setLang}>
    <h1>{t('Hello')} {d.first_name}</h1><h2>{d.title}</h2>{d.note && <p>{d.note}</p>}
    {d.status === 'accepted' ? <><div className="banner ok">{t('You accepted this plan on')} {cairoDay(d.accepted_at)}. {t('The clinic will call you to book the visits.')}</div><PlanCards options={d.options} accepted={d.accepted_option} t={t} /></>
      : <><p>{t('Choose the option that suits you, write your name and sign. You can also just read and decide at the clinic.')}</p><AcceptBox options={d.options} t={t} onAccept={async (b) => { await post(`/api/pub/plan/${token}/accept`, b); p.reload(); }} /></>}
  </PubShell>;
}
/** The patient's page. Opened by a private link (token), or by the portal login: then `base` is the session address, `top` is the account bar and `gone` is shown when the session has ended. */
export function PublicPortal({ token, base, top, gone }: { token?: string; base?: string; top?: (lang: Lang) => any; gone?: (lang: Lang, setLang: (l: Lang) => void) => any }) {
  const at = base ?? `/api/pub/portal/${token}`, [lang, setLang] = useState<Lang>((localStorage.getItem('portal_lang') as Lang) || 'ar'), t = makeT(lang), p = usePub<any>(at), d = p.data, [msg, setMsg] = useState(''), [req, setReq] = useState<any>({ day: '', time: 'morning', note: '' }), [q, setQ] = useState<any>({}), [plan, setPlan] = useState<string | null>(null);
  if (p.err) return gone ? gone(lang, setLang) : <PubShell title="Dental Hub" lang={lang} setLang={setLang}><div className="banner err">{t(p.err)}</div></PubShell>;
  if (!d) return <PubShell title="Dental Hub" lang={lang} setLang={setLang}><p>{t('Loading')}</p></PubShell>;
  const send = async (kind: string, body: any, done: string) => { try { await post(`${at}/requests`, { kind, body }); setMsg(done); } catch (e: any) { setMsg(e.message); } };
  const photo = async (f: File) => { const r = await fetch(`${at}/photo`, { method: 'POST', headers: { 'content-type': f.type }, body: f }); setMsg(r.ok ? 'Photo received. Thank you.' : srv((await r.json()).message)); p.reload(); };
  return <PubShell title={lang === 'ar' && d.clinic_ar ? d.clinic_ar : d.clinic} sub={`${t('File')} ${d.file_no}`} lang={lang} setLang={setLang}>
    {top?.(lang)}<h1>{t('Hello')} {d.first_name}</h1>{msg && <div className="banner ok" role="status">{t(msg)}</div>}
    <section><h2>{t('Your next visits')}</h2>{d.appointments.length ? d.appointments.map((a: any, i: number) => <div key={i} className="pubrow"><b>{new Date(a.starts_at).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</b><span>{a.doctor} · {a.branch}</span></div>) : <p className="muted">{t('No visit is booked.')}</p>}
    {d.care_team?.length > 0 && <section data-part="care-team"><h2>{t('Your treating team')}</h2>{d.care_team.map((c: any, j: number) => <div key={j} className="pubrow"><b>{t(c.treatment)}</b><span>{t('Student')}: {lang === 'ar' && c.student_ar ? c.student_ar : c.student}{c.supervisor ? ` · ${t('Supervisor')}: ${lang === 'ar' && c.supervisor_ar ? c.supervisor_ar : c.supervisor}` : ''}{c.clinic ? ` · ${lang === 'ar' && c.clinic_ar ? c.clinic_ar : t(c.clinic)}` : ''}</span><small className="muted">{t(c.status === 'completed' ? 'Finished' : c.status === 'assigned' ? 'Waiting for the first session' : 'In treatment')}</small></div>)}<small className="muted">{t('A dental student treats you under the supervision of a faculty dentist.')}</small></section>}
      <div className="pubform"><Field label={t('Ask for a visit: preferred day')}><input className="input" type="date" value={req.day} onChange={(e) => setReq({ ...req, day: e.target.value })} /></Field><Field label={t('Time')}><select className="input" value={req.time} onChange={(e) => setReq({ ...req, time: e.target.value })}>{['morning', 'afternoon', 'evening'].map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field><Field label={t('What do you need?')}><input className="input" value={req.note} onChange={(e) => setReq({ ...req, note: e.target.value })} /></Field>
        <button className="btn primary" disabled={!req.day} onClick={() => send('booking', req, 'Your request was sent. The clinic will confirm the time with you.')}>{t('Send the request')}</button></div></section>
    {d.plans.length > 0 && <section><h2>{t('Your treatment plans')}</h2>{d.plans.map((pl: any) => <div key={pl.id} className="pubcard"><h3>{pl.title}</h3>{pl.note && <p>{pl.note}</p>}{pl.status === 'accepted' ? <PlanCards options={pl.options} accepted={pl.accepted_option} t={t} /> : plan === pl.id ? <AcceptBox options={pl.options} t={t} onAccept={async (b) => { await post(`${at}/plans/${pl.id}/accept`, b); setPlan(null); p.reload(); }} /> : <><PlanCards options={pl.options} t={t} /><button className="btn primary" onClick={() => setPlan(pl.id)}>{t('Choose and sign')}</button></>}</div>)}</section>}
    <section><h2>{t('Before your visit: health questions')}</h2><div className="pubform">{['Do you take any medicine every day?', 'Are you allergic to any medicine?', 'Do you have diabetes, heart disease or high blood pressure?', 'Are you pregnant?'].map((k) => <Field key={k} label={t(k)}><input className="input" value={q[k] ?? ''} onChange={(e) => setQ({ ...q, [k]: e.target.value })} /></Field>)}
      <button className="btn primary" disabled={!Object.values(q).some(Boolean)} onClick={() => send('questionnaire', q, 'Your answers were sent. The dentist will review them with you.')}>{t('Send my answers')}</button></div></section>
    {d.checkin && <section><h2>{t('Photo check in')}</h2><p>{t('Next photo is due on')} {cairoDay(d.checkin.next_checkin)}. {t('Take a clear photo of your teeth and send it here.')}</p><label className="btn primary">{t('Send a photo')}<input type="file" accept="image/*" capture="environment" hidden onChange={(e) => e.target.files?.[0] && photo(e.target.files[0])} /></label></section>}
    <section><h2>{t('Invoices')}</h2>{d.invoices.length ? <table className="pubtable"><thead><tr><th>#</th><th>{t('Day')}</th><th>{t('Total')}</th><th>{t('Paid')}</th><th>{t('Left to pay')}</th></tr></thead><tbody>{d.invoices.map((i: any) => <tr key={i.number}><td>{i.number}</td><td>{cairoDay(i.issued_at)}</td><td className="num">{egp(i.total)}</td><td className="num">{egp(i.paid)}</td><td className="num">{egp(i.balance)}</td></tr>)}</tbody></table> : <p className="muted">{t('No invoices.')}</p>}<small className="muted">{t('Payment is made at the clinic. Online payment is not available.')}</small></section>
    {d.reports.length > 0 && <section><h2>{t('Reports from your dentist')}</h2>{d.reports.map((r: any, i: number) => <div key={i} className="pubcard"><h3>{r.title}</h3><small>{cairoDay(r.signed_at)}</small><p>{r.impression}</p>{r.recommendations && <p>{r.recommendations}</p>}</div>)}</section>}
  </PubShell>;
}
export function PublicCase({ token }: { token: string }) {
  const [lang, setLang] = useState<Lang>('en'), t = makeT(lang), p = usePub<any>(`/api/pub/case/${token}`), d = p.data, [open, setOpen] = useState<string | null>(null), [pin, setPin] = useState<{ x: number; y: number } | null>(null), [body, setBody] = useState(''), [err, setErr] = useState('');
  if (p.err) return <PubShell title="Dental Hub" lang={lang} setLang={setLang}><div className="banner err">{t(p.err)}</div></PubShell>;
  if (!d) return <PubShell title="Dental Hub" lang={lang} setLang={setLang}><p>{t('Loading')}</p></PubShell>;
  const pics = d.files.filter((f: any) => f.mime.startsWith('image/')), cur = open ?? pics[0]?.id;
  const send = async () => { try { await post(`/api/pub/case/${token}/comments`, { body, file_id: pin ? cur : undefined, ...(pin ?? {}) }); setBody(''); setPin(null); p.reload(); } catch (e: any) { setErr(e.message); } };
  return <PubShell title={d.clinic} sub={`${t('Guest')}: ${d.guest} · ${t('Link until')} ${cairoDay(d.expires_at)}`} lang={lang} setLang={setLang}>
    <h1>{d.title}</h1><p className="muted">{t(d.kind)} · {t('Patient')}: {d.age ?? ''} {t('years')}{d.gender ? ` · ${t(d.gender)}` : ''}. {t('The patient name is hidden on purpose.')}</p>{d.summary && <p>{d.summary}</p>}
    <CaseBoard pics={pics} cur={cur} setCur={setOpen} url={(id) => `/api/pub/case/${token}/files/${id}`} comments={d.comments} pin={pin} setPin={setPin} t={t} />
    <div className="pubform"><Field label={pin ? t('Comment on the marked point') : t('Comment (click the picture first to pin it to a point)')}><textarea className="input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></Field>{err && <div className="banner err">{t(err)}</div>}<button className="btn primary" disabled={!body.trim()} onClick={send}>{t('Send comment')}</button></div>
  </PubShell>;
}
/** Pictures of a case with numbered pins, and the list of comments. Shared by the clinic view and the guest view. */
export function CaseBoard({ pics, cur, setCur, url, comments, pin, setPin, t }: { pics: any[]; cur?: string; setCur: (id: string) => void; url: (id: string) => string; comments: any[]; pin: { x: number; y: number } | null; setPin: (p: { x: number; y: number } | null) => void; t: TFn }) {
  const pins = comments.map((c, i) => ({ ...c, n: i + 1 })).filter((c) => c.file_id === cur && c.x != null);
  return <div className="caseboard"><div className="casepics">{pics.length > 1 && <div className="casethumbs">{pics.map((f) => <button key={f.id} aria-pressed={f.id === cur} onClick={() => { setCur(f.id); setPin(null); }}><img src={url(f.id)} alt={f.name} /></button>)}</div>}
      {cur ? <div className="casepic" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setPin({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }); }}><img src={url(cur)} alt="" />{pins.map((c) => <span key={c.n} className="casepin" style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }} title={c.body}>{c.n}</span>)}{pin && <span className="casepin new" style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}>+</span>}</div> : <p className="muted">{t('No pictures are attached to this case.')}</p>}</div>
    <ol className="casecomments">{comments.map((c, i) => <li key={i}><b>{c.author}</b> <small>{cairoDay(c.created_at)}{c.x != null ? ` · ${t('pinned')}` : ''}</small><p>{c.body}</p></li>)}{!comments.length && <li className="muted">{t('No comments yet')}</li>}</ol></div>;
}
export { QRCode, wa, origin, opts, useRows, Tabs };
export type { FieldDef };
