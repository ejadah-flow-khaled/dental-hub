import { DictateNote } from './Hub2';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, cairoDay, fmtDateTime, money, nm, useApp, useLoad } from '../lib';
import { Col } from '../ui/DataList';
import { Crud, FieldDef } from '../ui/Crud';
import { Err, Field, Modal } from '../ui/bits';
import { SPRITE, TOOTH_META, spriteOf } from './ToothChart';

// ---------- medical history and clinical examination
const ALERTS: [string, string][] = [['allergy_penicillin', 'Penicillin allergy'], ['allergy_latex', 'Latex allergy'], ['allergy_anesthetic', 'Local anesthetic allergy'], ['anticoagulant', 'On blood thinners'], ['diabetes', 'Diabetes'], ['hypertension', 'High blood pressure'], ['heart_disease', 'Heart disease'],
  ['pregnancy', 'Pregnant'], ['hepatitis', 'Hepatitis'], ['bleeding_disorder', 'Bleeding disorder'], ['bisphosphonates', 'On bisphosphonates'], ['asthma', 'Asthma'], ['epilepsy', 'Epilepsy'], ['kidney_disease', 'Kidney disease'], ['pacemaker', 'Pacemaker']];
const OTHER: [string, string][] = [['smoker', 'Smoker'], ['breastfeeding', 'Breastfeeding'], ['thyroid', 'Thyroid disease'], ['stomach_ulcer', 'Stomach ulcer'], ['radiotherapy', 'Had radiotherapy'], ['recent_surgery', 'Surgery in the last year']];
const MED_TEXT: [string, string][] = [['other_allergy', 'Other allergy'], ['medications', 'Current medicines'], ['surgeries', 'Past operations and hospital stays'], ['notes', 'Anything else the doctor should know']];
const CLIN_SELECT: [string, string, string[]][] = [['pain', 'Pain', ['none', 'mild', 'moderate', 'severe']], ['oral_hygiene', 'Oral hygiene', ['good', 'fair', 'poor']], ['gingiva', 'Gums', ['healthy', 'gingivitis', 'periodontitis']], ['occlusion', 'Bite class', ['Class I', 'Class II', 'Class III']],
  ['tmj', 'Jaw joint', ['normal', 'clicking', 'painful', 'limited opening']], ['caries_risk', 'Caries risk', ['low', 'medium', 'high']]];
const CLIN_CHECK: [string, string][] = [['bruxism', 'Grinding'], ['clenching', 'Clenching'], ['mouth_breathing', 'Mouth breathing'], ['nail_biting', 'Nail biting'], ['dry_mouth', 'Dry mouth'], ['bad_breath', 'Bad breath']];
const CLIN_TEXT: [string, string][] = [['chief_complaint', 'Chief complaint'], ['extraoral', 'Outside the mouth'], ['soft_tissue', 'Soft tissue'], ['notes', 'Examination notes']];

export function FormsTab({ patientId, kind, allowed, onSaved }: { patientId: string; kind: 'medical' | 'clinical'; allowed: boolean; onSaved?: () => void }) {
  const { t, can } = useApp();
  const { data, reload } = useLoad<any>(`/api/patients/${patientId}/forms`), [v, setV] = useState<any>({}), [err, setErr] = useState(''), [saved, setSaved] = useState(false);
  useEffect(() => { if (data) setV(data[kind]?.answers ?? {}); }, [data, kind]);
  const edit = can('medical.edit') && (kind === 'medical' || allowed), set = (k: string, x: any) => { setV((o: any) => ({ ...o, [k]: x })); setSaved(false); };
  const save = async () => { try { await api(`/api/patients/${patientId}/forms/${kind}`, { method: 'PUT', body: { answers: v } }); setErr(''); setSaved(true); reload(); onSaved?.(); } catch (e: any) { setErr(e.message); } };
  // these are plain functions, not components, so typing never loses the cursor when the form redraws
  const Toggle = (k: string, label: string, danger?: boolean) => <button key={k} type="button" className={`toggle ${v[k] ? (danger ? 'on danger' : 'on') : ''}`} aria-pressed={!!v[k]} disabled={!edit} onClick={() => set(k, !v[k])}>{t(label)}<b>{t(v[k] ? 'Yes' : 'No')}</b></button>;
  const Text = (k: string, label: string) => <Field key={k} label={t(label)}><textarea className="input" style={{ height: 58, padding: 8 }} disabled={!edit} value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)} /></Field>;
  if (!data) return <div className="muted">{t('Loading')}</div>;
  const info = data[kind];
  return (
    <div className="panel pad col">
      {kind === 'clinical' && !allowed && <div className="banner warn">{t('Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.')}</div>}
      {kind === 'medical' ? <>
        {info?.alerts?.length > 0 && <div className="banner err" role="status"><b>{t('Medical alert')}:</b> {info.alerts.map((a: string) => t(a)).join(' · ')}</div>}
        <h3>{t('Conditions that change the treatment')}</h3><div className="toggles">{ALERTS.map(([k, l]) => Toggle(k, l, true))}</div>
        <h3>{t('General health')}</h3><div className="toggles">{OTHER.map(([k, l]) => Toggle(k, l))}</div>
        <div className="grid2">{MED_TEXT.map(([k, l]) => Text(k, l))}</div>
      </> : <>
        <div className="grid2">{CLIN_TEXT.slice(0, 1).map(([k, l]) => Text(k, l))}<div className="grid2">{CLIN_SELECT.slice(0, 2).map(([k, l, o]) => <Field key={k} label={t(l)}><select className="input" disabled={!edit} value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)}><option value="">·</option>{o.map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field>)}</div></div>
        <div className="grid4">{CLIN_SELECT.slice(2).map(([k, l, o]) => <Field key={k} label={t(l)}><select className="input" disabled={!edit} value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)}><option value="">·</option>{o.map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field>)}</div>
        <h3>{t('Habits and complaints')}</h3><div className="toggles">{CLIN_CHECK.map(([k, l]) => Toggle(k, l))}</div>
        <div className="grid2">{CLIN_TEXT.slice(1).map(([k, l]) => Text(k, l))}</div>
      </>}
      <Err msg={err} />
      <div className="row"><span className="muted" style={{ fontSize: 12 }}>{info ? `${t('Updated')} ${fmtDateTime(info.updated_at)}${info.updated_by ? ' · ' + info.updated_by : ''}` : t('Not filled yet')}</span><span className="grow" />{saved && <span className="chip green">{t('Saved')}</span>}{edit && <button className="btn primary" onClick={save}>{t('Save')}</button>}</div>
    </div>
  );
}

// ---------- visit notes and prescriptions
export function EncountersTab({ patientId, allowed }: { patientId: string; allowed: boolean }) {
  const { t, lang, can } = useApp(), [dk, setDk] = useState(0);
  const fields: FieldDef[] = [['complaint', 'Chief complaint'], ['findings', 'Findings'], ['diagnosis', 'Diagnosis'], ['treatment', 'Treatment done'], ['next_plan', 'Next visit plan'], ['symptoms', 'Symptoms'], ['tests_ordered', 'Tests ordered'], ['test_results', 'Test results'], ['measurements', 'Body measurements (weight, blood pressure, sugar)']].map(([n, l]) => ({ n, label: t(l), type: 'textarea' as const }));
  const cols: Col[] = [{ key: 'visit_on', label: t('Day'), render: (r) => <span className="num">{cairoDay(r.visit_on)}</span> }, { key: 'doctor', label: t('Doctor'), render: (r) => nm(r, lang, 'doctor') }, { key: 'complaint', label: t('Chief complaint') }, { key: 'diagnosis', label: t('Diagnosis') }, { key: 'treatment', label: t('Treatment done') }, { key: 'next_plan', label: t('Next visit plan') }, { key: 'findings', label: t('Findings'), hidden: true }];
  return <>{!allowed && <div className="banner warn">{t('Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.')}</div>}
    <Crud id="encounters" res="encounters" noun="Visit note" columns={cols} fields={fields} reloadKey={dk} actions={can('encounters.edit') && allowed ? <DictateNote patientId={patientId} onSaved={() => setDk(dk + 1)} /> : undefined} manage={can('encounters.edit') && allowed} extra={{ f_patient: patientId }} defaults={{ patient_id: patientId }} dateRange={false} wide
      formExtra={(row) => row.dictation_original ? <details className="dictorig"><summary>{t('What the speech model wrote, before any correction')}</summary><p dir="auto" style={{ whiteSpace: 'pre-wrap' }}>{row.dictation_original}</p>{Array.isArray(row.dictation_meta?.corrections) && row.dictation_meta.corrections.length > 0 && <small className="muted">{t('Corrected words')}: {row.dictation_meta.corrections.map((c: any) => `${c.from} ← ${c.to}`).join('، ')}</small>}</details> : null} /></>;
}
const DRUGS = ['Amoxicillin 500 mg', 'Amoxicillin + clavulanic acid 1 g', 'Metronidazole 500 mg', 'Azithromycin 500 mg', 'Ibuprofen 400 mg', 'Ibuprofen 600 mg', 'Paracetamol 500 mg', 'Diclofenac potassium 50 mg', 'Chlorhexidine mouthwash 0.12%', 'Prednisolone 5 mg', 'Omeprazole 20 mg'];
export function PrescriptionsPanel({ patientId, allowed, patientName }: { patientId: string; allowed: boolean; patientName?: string }) {
  const { t, lang, can, me } = useApp();
  const list = useLoad<any>(`/api/r/prescriptions?f_patient=${patientId}&pageSize=50`), [edit, setEdit] = useState<any>(null), [print, setPrint] = useState<any>(null), [err, setErr] = useState('');
  const save = async () => { try { await api('/api/r/prescriptions', { method: 'POST', body: { patient_id: patientId, lines: edit.lines.filter((l: any) => l.drug), note: edit.note || null } }); setEdit(null); setErr(''); list.reload(); } catch (e: any) { setErr(e.message); } };
  const setLine = (i: number, k: string, x: any) => setEdit((o: any) => ({ ...o, lines: o.lines.map((l: any, j: number) => (j === i ? { ...l, [k]: x } : l)) }));
  return (
    <div className="panel">
      <div className="totals"><b>{t('Prescriptions')}</b><span className="grow" />{can('prescriptions.create') && <button className="btn primary" disabled={!allowed} title={allowed ? undefined : t('Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.')} onClick={() => setEdit({ lines: [{ drug: '', dose: '', frequency: '', days: 5 }], note: '' })}>+ {t('Prescription')}</button>}</div>
      <div className="tablewrap"><table className="data"><thead><tr><th>#</th><th>{t('Day')}</th><th>{t('Doctor')}</th><th>{t('Medicines')}</th><th></th></tr></thead><tbody>
        {list.data?.rows.map((r: any) => <tr key={r.id}><td className="num">{r.number}</td><td className="num">{cairoDay(r.issued_on)}</td><td>{nm(r, lang, 'doctor')}</td><td>{r.lines.map((l: any) => `${l.drug}${l.dose ? ' · ' + l.dose : ''}${l.frequency ? ' · ' + l.frequency : ''}${l.days ? ` · ${l.days} ${t('days')}` : ''}`).join(' | ')}</td><td><button className="btn small" onClick={() => setPrint(r)}>{t('Print')}</button></td></tr>)}
        {list.data && !list.data.rows.length && <tr><td colSpan={5} className="muted">{t('No rows')}</td></tr>}</tbody></table></div>
      {edit && <Modal wide title={t('Prescription')} onClose={() => setEdit(null)}>
        <datalist id="drugs">{DRUGS.map((d) => <option key={d} value={d} />)}</datalist>
        {edit.lines.map((l: any, i: number) => <div key={i} className="rxline"><input className="input" list="drugs" placeholder={t('Medicine')} aria-label={t('Medicine')} value={l.drug} onChange={(e) => setLine(i, 'drug', e.target.value)} /><input className="input" placeholder={t('Dose')} aria-label={t('Dose')} value={l.dose} onChange={(e) => setLine(i, 'dose', e.target.value)} />
          <input className="input" placeholder={t('How often')} aria-label={t('How often')} value={l.frequency} onChange={(e) => setLine(i, 'frequency', e.target.value)} /><input className="input num" type="number" min={1} aria-label={t('days')} value={l.days} onChange={(e) => setLine(i, 'days', Number(e.target.value))} /><button className="btn ghost small danger" aria-label={t('Delete')} onClick={() => setEdit({ ...edit, lines: edit.lines.filter((_: any, j: number) => j !== i) })}>×</button></div>)}
        <button className="btn" onClick={() => setEdit({ ...edit, lines: [...edit.lines, { drug: '', dose: '', frequency: '', days: 5 }] })}>+ {t('Medicine')}</button>
        <Field label={t('Note')}><input className="input" value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
        <Err msg={err} /><div className="row"><span className="grow" /><button className="btn" onClick={() => setEdit(null)}>{t('Cancel')}</button><button className="btn primary" onClick={save}>{t('Save')}</button></div>
      </Modal>}
      {print && <Modal title={`${t('Prescription')} #${print.number}`} onClose={() => setPrint(null)}>
        <div className="printable"><h2>{nm({ name: me.org.name, name_ar: me.org.name_ar }, lang)}</h2><div className="row"><b>{patientName ?? print.patient}</b><span className="grow" /><span className="num">{cairoDay(print.issued_on)}</span></div><div className="muted">{nm(print, lang, 'doctor')}</div>
          <ol className="rx">{print.lines.map((l: any, i: number) => <li key={i}><b>{l.drug}</b><div>{[l.dose, l.frequency, l.days ? `${l.days} ${t('days')}` : ''].filter(Boolean).join(' · ')}</div></li>)}</ol>{print.note && <div>{print.note}</div>}</div>
        <div className="row noprint"><span className="grow" /><button className="btn primary" onClick={() => window.print()}>{t('Print')}</button></div>
      </Modal>}
    </div>
  );
}

// ---------- gum chart (perio)
const UP = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28], LOW = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
type Tooth = { pd: (number | null)[]; gm: (number | null)[]; bop: boolean[]; plaque: boolean[]; mobility: number; furcation: number; missing?: boolean };
const blank = (): Tooth => ({ pd: Array(6).fill(null), gm: Array(6).fill(null), bop: Array(6).fill(false), plaque: Array(6).fill(false), mobility: 0, furcation: 0 });
/** Stored order is distal, middle, mesial for the cheek side (0 to 2) and for the tongue side (3 to 5). On screen the distal site is the outer one, so the right half of the chart is mirrored. */
const sites = (t: number, lingual: boolean) => { const left = Math.floor(t / 10) === 1 || Math.floor(t / 10) === 4, base = lingual ? 3 : 0; return left ? [base, base + 1, base + 2] : [base + 2, base + 1, base]; };
const CW = 51, MM = 3.2;
const pdColor = (v: number | null) => (v == null ? undefined : v >= 6 ? '#B42318' : v >= 4 ? '#B26A00' : undefined);
export const perioStats = (data: Record<string, Tooth>) => { let n = 0, bop = 0, pl = 0, sum = 0, m = 0, ge4 = 0, ge6 = 0, teeth = 0; for (const t of Object.values(data)) { if (t.missing) continue; teeth++; for (let i = 0; i < 6; i++) { const v = t.pd?.[i]; if (v == null) continue; n++; sum += v; if (v >= 4) ge4++; if (v >= 6) ge6++; if (t.bop?.[i]) bop++; if (t.plaque?.[i]) pl++; } if (t.mobility) m++; }
  return { teeth, sites: n, bop: n ? Math.round((bop * 100) / n) : 0, plaque: n ? Math.round((pl * 100) / n) : 0, mean: n ? (sum / n).toFixed(1) : '0', ge4, ge6, mobile: m }; };

function Strip({ teeth, data, lingual, upper }: { teeth: number[]; data: Record<string, Tooth>; lingual: boolean; upper: boolean }) {
  // The gum line (teal) and the pocket floor (red) are drawn over pictures of the real teeth, at true scale: 3.2 screen pixels are one millimetre.
  const H = 106, cej = upper ? 66 : 40, dir = upper ? -1 : 1, pts: { gm: string[]; pk: string[]; band: string[] } = { gm: [], pk: [], band: [] }; let seg: [number, number, number][] = [];
  const flush = () => { if (seg.length > 1) { pts.gm.push(seg.map(([x, g]) => `${x},${g}`).join(' ')); pts.pk.push(seg.map(([x, , p]) => `${x},${p}`).join(' ')); pts.band.push([...seg.map(([x, g]) => `${x},${g}`), ...[...seg].reverse().map(([x, , p]) => `${x},${p}`)].join(' ')); } seg = []; };
  teeth.forEach((t, i) => { const d = data[t]; if (!d || d.missing) { flush(); return; } sites(t, lingual).forEach((s, k) => { const pd = d.pd?.[s], gm = d.gm?.[s] ?? 0; if (pd == null) { flush(); return; } const x = i * CW + 9 + k * 16.5, g = cej + dir * gm * MM; seg.push([x, g, g + dir * pd * MM]); }); });
  flush();
  return (
    <svg viewBox={`0 0 ${teeth.length * CW} ${H}`} className="periostrip" aria-hidden>
      {[2, 4, 6, 8].map((mm) => <line key={mm} x1="0" x2={teeth.length * CW} y1={cej + dir * mm * MM} y2={cej + dir * mm * MM} stroke={mm === 4 ? '#F0C9A0' : '#EEF1F4'} strokeWidth="1" />)}
      {teeth.map((t, i) => { const d = data[t], { n, k } = spriteOf(t), s = (MM / SPRITE.pxPerMm) * k, w = SPRITE.w * s, h = SPRITE.h * s, crown = TOOTH_META[n].crown * s, y = upper ? cej + crown + SPRITE.pad * s - h : cej - crown - SPRITE.pad * s, cx = i * CW + CW / 2;
        return <g key={t} opacity={d?.missing ? 0.14 : 1}><image href={`/teeth/${lingual ? 'l' : 'b'}${n}.png`} x={cx - w / 2} y={y} width={w} height={h} />{d?.furcation ? <circle cx={cx} cy={cej + dir * 9} r="3.4" fill="#fff" stroke="#B42318" strokeWidth="1.6" /> : null}</g>; })}
      <line x1="0" x2={teeth.length * CW} y1={cej} y2={cej} stroke="#C9D1D9" strokeDasharray="3 3" />
      <line x1={8 * CW} x2={8 * CW} y1="0" y2={H} stroke="#C9D1D9" />
      {pts.band.map((p, i) => <polygon key={i} points={p} fill="#B42318" opacity="0.2" />)}{pts.pk.map((p, i) => <polyline key={i} points={p} fill="none" stroke="#B42318" strokeWidth="1.6" />)}{pts.gm.map((p, i) => <polyline key={i} points={p} fill="none" stroke="#0F766E" strokeWidth="1.8" />)}
    </svg>
  );
}

export function PerioTab({ patientId, allowed }: { patientId: string; allowed: boolean }) {
  const { t, lang, can } = useApp();
  const list = useLoad<any[]>(`/api/patients/${patientId}/perio`), [examId, setExamId] = useState<string | null>(null), [data, setData] = useState<Record<string, Tooth>>({}), [note, setNote] = useState(''), [dirty, setDirty] = useState(false), [err, setErr] = useState('');
  const grid = useRef<HTMLDivElement>(null), edit = can('perio.edit') && allowed;
  const exam = list.data?.find((e) => e.id === examId), prev = list.data && exam ? list.data[list.data.indexOf(exam) + 1] : examId === 'new' ? list.data?.[0] : undefined;
  useEffect(() => { if (list.data && examId === null) setExamId(list.data[0]?.id ?? 'new'); }, [list.data]);
  useEffect(() => { if (examId === 'new') { setData(Object.fromEntries(Object.entries<Tooth>(list.data?.[0]?.data ?? {}).filter(([, v]) => v.missing).map(([k]) => [k, { ...blank(), missing: true }]))); setNote(''); } else if (exam) { setData(exam.data ?? {}); setNote(exam.note ?? ''); } setDirty(false); }, [examId, exam?.updated_at]);
  const stats = useMemo(() => perioStats(data), [data]), was = prev ? perioStats(prev.data ?? {}) : null;
  const upd = (tooth: number, fn: (d: Tooth) => Tooth) => { setData((o) => ({ ...o, [tooth]: fn({ ...blank(), ...(o[tooth] ?? {}) }) })); setDirty(true); };
  const setNum = (tooth: number, key: 'pd' | 'gm', s: number, raw: string, el: HTMLInputElement) => {
    const v = raw.trim() === '' || raw === '-' ? null : parseInt(raw, 10); if (v !== null && (!Number.isInteger(v) || v < -9 || v > 15)) return;
    upd(tooth, (d) => ({ ...d, [key]: d[key].map((x, i) => (i === s ? v : x)) }));
    // one digit is a full value for almost every site, so the cursor moves on by itself. Type 1 then a digit quickly for 10 to 15.
    if (v !== null && raw.length >= 1 && !(v === 1 && raw.length === 1 && key === 'pd')) { const all = Array.from(grid.current?.querySelectorAll<HTMLInputElement>(`input[data-row="${el.dataset.row}"]:not(:disabled)`) ?? []), next = all[all.indexOf(el) + 1]; next?.focus(); next?.select(); }
  };
  const save = async () => { try { const r = await api(`/api/patients/${patientId}/perio`, { method: 'POST', body: { id: examId === 'new' ? undefined : examId, data, note } }); setErr(''); setDirty(false); await list.reload(); if (examId === 'new') setExamId(r.id); } catch (e: any) { setErr(e.message); } };
  // plain functions, not components: the inputs must stay the same elements while the doctor types
  const Row = (teeth: number[], lingual: boolean, k: 'pd' | 'gm', label: string, row: string) => <div className="prow" key={row}><span className="plabel">{t(label)}</span>{teeth.map((tooth) => <span key={tooth} className="pcell">{sites(tooth, lingual).map((s) => { const d = data[tooth], v = d?.[k]?.[s];
    return <input key={s} data-row={row} className="pin num" inputMode="numeric" maxLength={2} disabled={!edit || d?.missing} aria-label={`${tooth} ${label} ${s}`} value={v ?? ''} style={k === 'pd' ? { color: pdColor(v ?? null), fontWeight: (v ?? 0) >= 4 ? 700 : 400 } : undefined} onFocus={(e) => e.target.select()} onChange={(e) => setNum(tooth, k, s, e.target.value, e.target)} />; })}</span>)}</div>;
  const Dots = (teeth: number[], lingual: boolean, k: 'bop' | 'plaque', label: string, color: string) => <div className="prow thin" key={k}><span className="plabel">{t(label)}</span>{teeth.map((tooth) => <span key={tooth} className="pcell">{sites(tooth, lingual).map((s) => { const d = data[tooth], on = !!d?.[k]?.[s];
    return <button key={s} type="button" className="pdot" disabled={!edit || d?.missing} aria-pressed={on} aria-label={`${tooth} ${label} ${s}`} style={{ background: on ? color : undefined, borderColor: on ? color : undefined }} onClick={() => upd(tooth, (x) => ({ ...x, [k]: x[k].map((y, i) => (i === s ? !y : y)) }))} />; })}</span>)}</div>;
  const One = (teeth: number[], k: 'mobility' | 'furcation', label: string, max: number) => <div className="prow thin" key={k}><span className="plabel">{t(label)}</span>{teeth.map((tooth) => { const d = data[tooth], v = d?.[k] ?? 0;
    return <span key={tooth} className="pcell"><button type="button" className={`pone ${v ? 'on' : ''}`} disabled={!edit || d?.missing} aria-label={`${tooth} ${label}`} onClick={() => upd(tooth, (x) => ({ ...x, [k]: ((x[k] ?? 0) + 1) % (max + 1) }))}>{v || '·'}</button></span>; })}</div>;
  const Nums = (teeth: number[]) => <div className="prow nums" key="nums"><span className="plabel">{t('Tooth')}</span>{teeth.map((tooth) => <span key={tooth} className="pcell"><button type="button" className={`pnum ${data[tooth]?.missing ? 'off' : ''}`} disabled={!edit} title={t('Click to mark the tooth missing')} onClick={() => upd(tooth, (x) => ({ ...x, missing: !x.missing }))}>{tooth}</button></span>)}</div>;
  const Arch = (teeth: number[], upper: boolean) => { const a = upper ? 'u' : 'l', outer = [One(teeth, 'mobility', 'Mobility', 3), One(teeth, 'furcation', 'Furcation', 3)];
    const face = (lingual: boolean) => { const tag = `${a}${lingual ? 'l' : 'b'}`, rows = [Dots(teeth, lingual, 'plaque', 'Plaque', '#1D4ED8'), Dots(teeth, lingual, 'bop', 'Bleeding', '#B42318'), Row(teeth, lingual, 'gm', 'Gum margin', `${tag}g`), Row(teeth, lingual, 'pd', 'Pocket depth', `${tag}d`)];
      const strip = <div key="s" className="prow strip"><span className="plabel">{t(lingual ? (upper ? 'Palatal' : 'Lingual') : 'Buccal')}</span><Strip teeth={teeth} data={data} lingual={lingual} upper={upper} /></div>;
      return <div key={tag} className="pface">{(upper ? !lingual : lingual) ? [...rows, strip] : [strip, ...rows.reverse()]}</div>; };
    return <div className="parch" key={a}>{upper ? [outer, Nums(teeth), face(false), face(true)] : [face(true), face(false), Nums(teeth), outer]}</div>; };
  const Stat = ({ label, v, old, bad }: { label: string; v: any; old?: any; bad?: boolean }) => { const diff = old !== undefined ? Number(v) - Number(old) : 0; return <span>{t(label)} <b className="num" style={{ color: bad ? 'var(--danger)' : undefined }}>{v}</b>{old !== undefined && diff !== 0 && <small className="num" style={{ color: diff < 0 ? 'var(--ok)' : 'var(--danger)' }}> {diff > 0 ? '+' : ''}{Number.isInteger(diff) ? diff : diff.toFixed(1)}</small>}</span>; };
  if (!list.data) return <div className="muted">{t('Loading')}</div>;
  return (
    <div className="col">
      {!allowed && <div className="banner warn">{t('Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.')}</div>}
      <div className="panel">
        <div className="totals"><select className="input" style={{ width: 230 }} aria-label={t('Exam')} value={examId ?? ''} onChange={(e) => setExamId(e.target.value)}>{list.data.map((e) => <option key={e.id} value={e.id}>{cairoDay(e.exam_on)} · {nm(e, lang, 'doctor')}</option>)}{(edit || !list.data.length) && <option value="new">+ {t('New gum chart')}</option>}</select>
          <Stat label="Bleeding" v={`${stats.bop}%`.replace('%', '')} old={was?.bop} bad={stats.bop > 20} /><span className="muted">%</span><Stat label="Plaque" v={stats.plaque} old={was?.plaque} /><span className="muted">%</span><Stat label="Average depth" v={stats.mean} old={was?.mean} /><Stat label="Sites 4 mm or more" v={stats.ge4} old={was?.ge4} bad={stats.ge4 > 0} /><Stat label="Sites 6 mm or more" v={stats.ge6} old={was?.ge6} bad={stats.ge6 > 0} /><Stat label="Loose teeth" v={stats.mobile} />
          <span className="grow" />{dirty && <span className="chip amber">{t('Not saved')}</span>}{edit && <button className="btn primary" disabled={!dirty} onClick={save}>{t('Save')}</button>}</div>
        <Err msg={err} />
        <div className="perio" ref={grid} dir="ltr">{Arch(UP, true)}<div className="pgap"><span>{t("Screen left is the patient's right")}</span><span className="legend"><i style={{ background: '#0F766E' }} />{t('Gum line')}<i style={{ background: '#B42318' }} />{t('Pocket floor')}<i style={{ background: '#F0C9A0' }} />4 mm</span><span>{was ? `${t('Compared with')} ${cairoDay(prev!.exam_on)}` : ''}</span></div>{Arch(LOW, false)}</div>
        <div className="row" style={{ padding: 10 }}><input className="input grow" placeholder={t('Note')} aria-label={t('Note')} disabled={!edit} value={note} onChange={(e) => { setNote(e.target.value); setDirty(true); }} /></div>
      </div>
    </div>
  );
}

// ---------- timeline
const TL: Record<string, [string, string]> = { appointment: ['Appointment', 'blue'], procedure: ['Procedure', 'teal'], invoice: ['Invoice', 'amber'], payment: ['Payment', 'green'], visit_note: ['Visit note', 'purple'], study: ['Imaging', ''], prescription: ['Prescription', 'purple'], perio_exam: ['Gum chart', 'red'], lab_order: ['Lab order', 'amber'], message: ['Message', ''] };
export function TimelineTab({ patientId }: { patientId: string }) {
  const { t, lang } = useApp(), nav = useNavigate();
  const { data } = useLoad<any[]>(`/api/patients/${patientId}/timeline`), [kind, setKind] = useState('');
  if (!data) return <div className="muted">{t('Loading')}</div>;
  const rows = data.filter((r) => !kind || r.kind === kind), days = [...new Set(rows.map((r) => cairoDay(r.at)))];
  return (
    <div className="panel pad col">
      <div className="filterchips"><button aria-pressed={!kind} onClick={() => setKind('')}>{t('All')} <span className="num">{data.length}</span></button>{Object.entries(TL).filter(([k]) => data.some((r) => r.kind === k)).map(([k, [l]]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{t(l)} <span className="num">{data.filter((r) => r.kind === k).length}</span></button>)}</div>
      <div className="timeline">{days.map((d) => <div key={d} className="tday"><div className="tdate num">{d}</div><div className="col" style={{ gap: 6 }}>{rows.filter((r) => cairoDay(r.at) === d).map((r) => <div key={r.kind + r.id} className={`titem ${r.kind === 'invoice' ? 'click' : ''}`} onClick={r.kind === 'invoice' ? () => nav(`/invoices/${r.id}`) : undefined}>
        <span className={`chip ${TL[r.kind]?.[1] ?? ''}`}>{t(TL[r.kind]?.[0] ?? r.kind)}</span><b>{(lang === 'ar' && r.title_ar) || (/\d/.test(r.title) ? r.title.replace(/^(Invoice|Payment|Prescription|Lab order)/, (w: string) => t(w)) : t(r.title))}</b><span className="muted grow">{r.detail}</span>{r.amount != null && <span className="num">{money(r.amount)}</span>}</div>)}</div></div>)}
        {!rows.length && <div className="muted">{t('No rows')}</div>}</div>
    </div>
  );
}

/** A price offer printed from the planned procedures. */
export function Quotation({ operations, patientName, fileNo }: { operations: any[]; patientName: string; fileNo: any }) {
  const { t, lang, me } = useApp(); const planned = operations.filter((o) => o.status !== 'completed' && !o.invoice_id && Number(o.net) > 0), total = planned.reduce((s, o) => s + Number(o.net), 0);
  return (
    <div className="panel pad col printable">
      <div className="row"><div className="grow"><h2>{nm({ name: me.org.name, name_ar: me.org.name_ar }, lang)}</h2><div>{t('Treatment price offer')}</div></div><div style={{ textAlign: 'end' }}><b>{patientName}</b><div className="num muted">#{fileNo} · {cairoDay()}</div></div></div>
      <div className="tablewrap"><table className="data"><thead><tr><th>{t('Tooth')}</th><th>{t('Procedure')}</th><th className="end">{t('Price')}</th><th className="end">{t('Discount')}</th><th className="end">{t('Net')}</th></tr></thead><tbody>{planned.map((o) => <tr key={o.id}><td className="num">{o.tooth ?? '·'}</td><td>{nm(o, lang, 'procedure')}</td><td className="end num">{money(o.price)}</td><td className="end num">{money(o.discount)}</td><td className="end num">{money(o.net)}</td></tr>)}
        {!planned.length && <tr><td colSpan={5} className="muted">{t('This patient has no planned procedures. Add them on the tooth chart first.')}</td></tr>}</tbody></table></div>
      <div className="row"><span className="muted">{t('This offer is valid for 30 days.')}</span><span className="grow" /><b style={{ fontSize: 18 }}>{t('Total')} <span className="num">{money(total)} EGP</span></b><button className="btn primary noprint" disabled={!planned.length} onClick={() => window.print()}>{t('Print')}</button></div>
    </div>
  );
}
