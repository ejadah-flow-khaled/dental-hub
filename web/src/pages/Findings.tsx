import { useEffect, useState } from 'react';
import { api, cairoDay, nm, useApp, useLoad } from '../lib';
import { Engine, Found, HIGH, LOW, RULES, band, runModel, runRules } from '../ai';

export type Finding = Found & { id: string; status: 'suggested' | 'accepted' | 'edited' | 'rejected'; tooth: number | null; model_key: string; model_version: string; reviewed_by?: string; reviewed_at?: string; tooth_condition_id?: string };
/** Labels a dentist can choose when correcting a suggestion. They include findings no installed engine can detect. */
const LABELS = ['Caries', 'Filling', 'Crown or bridge', 'Root canal filling', 'Impacted tooth', 'Root remnant', 'Implant', 'Lesion around the root', 'Bone loss', 'Missing tooth', 'Wisdom tooth', 'Porcelain crown', 'Ceramic bridge', 'Dense material (filling, crown, implant or root filling)', 'Other finding'];
const CHART: Record<string, string> = { caries: 'Caries', impaction: 'Impacted', root_stump: 'Root remnant', missing_tooth: 'Missing' };

/**
 * The AI panel beside a radiograph. What it promises on screen:
 * every box is a suggestion, low confidence is said in words, and nothing enters the patient file until a dentist accepts it.
 */
export function FindingsPanel({ fileId, patientId, studyKind, source, items, reload, sel, setSel, draft, setDraft, guide }: { draft?: any; setDraft?: (d: any) => void; guide?: any; fileId: string; patientId: string; studyKind: string; source: () => HTMLCanvasElement | null; items: Finding[]; reload: () => void; sel: string | null; setSel: (id: string | null) => void }) {
  const { t, lang, can, me } = useApp() as any, eng = useLoad<Engine[]>('/api/ai/engines'), cat = useLoad<any>(can('ai.review') ? '/api/catalog' : null);
  // every engine the server knows; one whose file is not on the server is shown but cannot be chosen
  const known = eng.data ?? [], all = [...known.filter((e) => e.installed !== false), RULES], missing = known.filter((e) => e.installed === false), [key, setKey] = useState(''), [busy, setBusy] = useState(''), [took, setTook] = useState<number | null>(null), [err, setErr] = useState(''), [ran, setRan] = useState<number | null>(null), [form, setForm] = useState<Record<string, any>>({}), [edit, setEdit] = useState<string | null>(null);
  const engine = all.find((e) => e.key === key) ?? all.find((e) => e.modalities.includes(studyKind)) ?? RULES, inScope = engine.modalities.includes(studyKind), isDoctor = !!me?.isDoctor;
  useEffect(() => { setRan(null); setErr(''); setEdit(null); setTook(null); }, [fileId]);
  const analyse = async () => {
    const c = source(); if (!c) return; setErr(''); setBusy('Analysing the picture');
    try {
      // a trained model runs on the server, which also stores its suggestions; the rule engine runs here and its suggestions are sent for storing
      let found: Found[];
      if (engine.file) { const r = await runModel(engine, c, fileId, setBusy); found = r.items; setTook(r.ms); }
      else { found = runRules(c); setTook(null);
        await api(`/api/files/${fileId}/findings`, { method: 'POST', body: { model: { key: engine.key, name: engine.name, version: engine.version, kind: engine.kind, licence: engine.licence, source: engine.source, runs_on: engine.runs_on, accuracy_note: engine.accuracy_note }, items: found.map((f) => ({ ...f, note: inScope ? f.note : 'Picture type outside what this engine was built for' })) } }); }
      setRan(found.length); reload();
    } catch (e: any) { setErr(e.message || 'The analysis failed'); } finally { setBusy(''); }
  };
  const decide = async (f: Finding, action: 'accept' | 'edit' | 'reject') => {
    const v = form[f.id] ?? {}; setErr('');
    try { await api(`/api/findings/${f.id}`, { method: 'PATCH', body: { action, label: action === 'edit' ? v.label || f.label : undefined, tooth: v.tooth || undefined, note: v.note || undefined, condition_id: action !== 'reject' && v.cond ? v.cond : undefined } }); setEdit(null); reload(); }
    catch (e: any) { setErr(e.message); }
  };
  const saveGuide = async () => { setErr(''); try { await api(`/api/files/${fileId}/tooth-map`, { method: 'POST', body: { ...draft.data, last: draft.last ?? {} } }); setDraft?.(null); reload(); } catch (e: any) { setErr(e.message); } };
  const saveDraft = async () => { setErr(''); try { await api(`/api/files/${fileId}/findings/manual`, { method: 'POST', body: { ...draft, tooth: draft.tooth || undefined, condition_id: draft.cond || undefined } }); setDraft?.(null); reload(); } catch (e: any) { setErr(e.message); } };
  const set = (id: string, k: string, v: any) => setForm({ ...form, [id]: { ...(form[id] ?? {}), [k]: v } });
  const conds: any[] = cat.data?.conditions ?? [], low = items.filter((f) => f.status === 'suggested' && f.confidence < LOW).length, waiting = items.filter((f) => f.status === 'suggested').length;
  return (
    <aside className="vfind" aria-label={t('AI analysis')}>
      <div className="vwarn"><b>{t('Assistive detection. Not a diagnosis.')}</b> {t('A dentist must review every finding. Nothing is saved to the patient file until a dentist accepts it.')}</div>
      {draft?.kind === 'tooth_map' && <div className="vdraft"><b>{t('Tooth numbering guide')}</b><small>{t('From your three marks, each suggestion on this picture gets an estimated tooth number. It is an estimate from average tooth widths: confirm each number.')}</small>
        <div className="vact">{[['q1', 'Last upper right tooth', 1], ['q2', 'Last upper left tooth', 2], ['q4', 'Last lower right tooth', 4], ['q3', 'Last lower left tooth', 3]].map(([k, l, q]) => <label key={k as string} className="vfield" style={{ gridColumn: '1 / -1' }}>{t(l as string)}<select value={draft.last?.[k as string] ?? 8} onChange={(e) => setDraft?.({ ...draft, last: { ...(draft.last ?? {}), [k as string]: Number(e.target.value) } })}>{[8, 7, 6, 5].map((n) => <option key={n} value={n}>{Number(q) * 10 + n}</option>)}</select></label>)}
          <div className="vbtns">{isDoctor && can('ai.review') ? <button className="vbtn ok" onClick={saveGuide}>{t('Save the numbering guide')}</button> : <small>{t('Only a dentist can set the tooth numbering guide')}</small>}<button className="vbtn" onClick={() => setDraft?.(null)}>{t('Cancel')}</button></div></div></div>}
      {guide && <small className="vnote">{t('Tooth numbering guide set by')} {guide.reviewed_by}. {t('Tooth numbers marked "estimated" come from it. Confirm each one.')}</small>}
      {draft && draft.kind !== 'tooth_map' && <div className="vdraft"><b>{t(draft.kind === 'bone_loss' ? (draft.data?.auto ? 'Bone level found on your line by brightness rules' : 'Bone level measured by you') : 'Finding marked by you')}</b>{draft.note && <small dir="auto">{t('Result')}: {draft.note}</small>}
        {draft.kind === 'bone_loss' && <small>{t('Measured on a flat picture, so it is approximate. The stage also depends on the clinical examination.')}</small>}
        <div className="vact">{draft.kind !== 'bone_loss' && <select aria-label={t('Finding')} value={draft.label} onChange={(e) => setDraft?.({ ...draft, label: e.target.value })}>{LABELS.map((l) => <option key={l} value={l}>{t(l)}</option>)}</select>}
          <input aria-label={t('Tooth')} placeholder={t('Tooth')} inputMode="numeric" maxLength={2} value={draft.tooth ?? ''} onChange={(e) => setDraft?.({ ...draft, tooth: e.target.value.replace(/\D/g, '') })} />
          <select aria-label={t('Send to tooth chart')} value={draft.cond ?? ''} onChange={(e) => setDraft?.({ ...draft, cond: e.target.value })}><option value="">{t('Do not add to tooth chart')}</option>{conds.map((c) => <option key={c.id} value={c.id}>{t('Tooth chart')}: {nm(c, lang)}</option>)}</select>
          <div className="vbtns">{isDoctor && can('ai.review') ? <button className="vbtn ok" onClick={saveDraft}>{t('Save to the patient file')}</button> : <small>{t('Only a dentist can add a finding')}</small>}<button className="vbtn" onClick={() => setDraft?.(null)}>{t('Cancel')}</button></div></div></div>}
      <label className="vfield">{t('Analysis engine')}<select value={engine.key} onChange={(e) => setKey(e.target.value)}>{all.map((e) => <option key={e.key} value={e.key}>{t(e.name)}</option>)}{missing.map((e) => <option key={e.key} value={e.key} disabled>{t(e.name)} ({t('not installed')})</option>)}</select></label>
      <dl className="vfacts"><dt>{t('Model')}</dt><dd>{t(engine.name)}</dd><dt>{t('Version')}</dt><dd dir="ltr">{engine.version}</dd><dt>{t('Licence')}</dt><dd>{t(engine.licence)}</dd>{engine.source && <><dt>{t('Source')}</dt><dd dir="ltr" style={{ wordBreak: 'break-all' }}>{engine.source}</dd></>}<dt>{t('Looks for')}</dt><dd>{t(engine.covers)}</dd><dt>{t('Cannot find')}</dt><dd>{t(engine.not_covered)}</dd><dt>{t('Known accuracy')}</dt><dd>{t(engine.accuracy_note)}</dd><dt>{t('Runs')}</dt><dd>{t(engine.file ? 'On the clinic server, on its processor. The picture does not leave the clinic.' : 'On this computer, inside the browser. The picture is not sent anywhere.')}</dd></dl>
      {missing.some((e) => e.modalities.includes(studyKind)) && !all.some((e) => e.file && e.modalities.includes(studyKind)) && <div className="vwarn">{t('The trained model is not installed on this server. Until it is, only the rule engine and your own measurements work.')} {t('To install')}: <code dir="ltr">node scripts/fetch-models.mjs</code></div>}
      {engine.research_only && <div className="vwarn red">{t('Research model, not a medical device. Its author says it must not decide anything about a patient. You decide from the picture.')}</div>}
      {!inScope && <div className="vwarn red">{t('This engine was not built for this type of picture. Its results here are not reliable.')}</div>}
      {can('ai.run') && <button className="vbtn wide run" disabled={!!busy} onClick={analyse}>{busy ? t(busy) : items.length ? t('Analyse again') : t('Analyse this picture')}</button>}
      {took != null && !busy && <small className="vnote">{t('The model ran on this server in')} {(took / 1000).toFixed(1)} {t('seconds')}</small>}
      {err && <div className="vwarn red">{t(err)}</div>}
      {ran === 0 && <div className="vwarn">{t('No suggestions. This does not mean the picture is normal.')}</div>}
      {items.length > 0 && <div className="vcount">{items.length} {t('findings')} · {waiting} {t('waiting for review')}{low ? ` · ${low} ${t('low confidence')}` : ''}</div>}
      {!isDoctor && can('ai.review') && <small className="vnote">{t('Only a dentist can accept, edit or reject a suggestion.')}</small>}
      <ol className="vitems">{items.map((f, i) => { const b = band(Number(f.confidence)), v = form[f.id] ?? {}, done = f.status !== 'suggested'; return (
        <li key={f.id} className={`${f.id === sel ? 'on ' : ''}${f.status}`} onClick={() => setSel(f.id)}>
          <div className="vrow"><span className="vnum">{i + 1}</span><b>{t(f.label)}</b><span className={`vconf ${b}`}>{Math.round(f.confidence * 100)}% · {t(b === 'low' ? 'Low confidence' : b === 'medium' ? 'Medium confidence' : 'High confidence')}</span></div>
          {!done && !f.tooth && (f as any).data?.tooth_guess && v.tooth === undefined && <small className="vsugg">{t('Tooth')} {(f as any).data.tooth_guess}: {t('estimated from your numbering guide, confirm it')}</small>}
          {b === 'low' && !done && <small className="vlow">{t('Low confidence: this suggestion is more likely wrong than right. Check the picture yourself.')}</small>}
          {f.note && <small>{f.model_key === 'dentist' ? f.note : t(f.note)}</small>}
          {done ? <small className="vdone">{t(f.status === 'rejected' ? 'Rejected by' : f.status === 'edited' ? 'Corrected and confirmed by' : 'Confirmed by')} {f.reviewed_by} · {cairoDay(f.reviewed_at!)}{f.tooth ? ` · ${t('Tooth')} ${f.tooth}` : ''}{f.tooth_condition_id ? ` · ${t('On the tooth chart')}` : ''}</small>
            : <small className="vsugg">{t('Suggestion, not confirmed')}</small>}
          {can('ai.review') && isDoctor && (!done || edit === f.id) && <div className="vact" onClick={(e) => e.stopPropagation()}>
            {edit === f.id && <select aria-label={t('Finding')} value={v.label ?? f.label} onChange={(e) => set(f.id, 'label', e.target.value)}>{[...new Set([f.label, ...LABELS])].map((l) => <option key={l} value={l}>{t(l)}</option>)}</select>}
            <input aria-label={t('Tooth')} placeholder={t('Tooth')} inputMode="numeric" maxLength={2} value={v.tooth ?? f.tooth ?? (f as any).data?.tooth_guess ?? ''} onChange={(e) => set(f.id, 'tooth', e.target.value.replace(/\D/g, ''))} />
            <select aria-label={t('Send to tooth chart')} value={v.cond ?? ''} onChange={(e) => set(f.id, 'cond', e.target.value)}><option value="">{t('Do not add to tooth chart')}</option>{conds.map((c) => <option key={c.id} value={c.id}>{t('Tooth chart')}: {nm(c, lang)}{CHART[f.kind] === c.name ? ' ★' : ''}</option>)}</select>
            {edit === f.id && <input aria-label={t('Note')} placeholder={t('Note')} value={v.note ?? ''} onChange={(e) => set(f.id, 'note', e.target.value)} />}
            <div className="vbtns">{edit === f.id ? <><button className="vbtn ok" onClick={() => decide(f, 'edit')}>{t('Save correction')}</button><button className="vbtn" onClick={() => setEdit(null)}>{t('Cancel')}</button></>
              : <><button className="vbtn ok" onClick={() => decide(f, 'accept')}>{t('Accept')}</button><button className="vbtn" onClick={() => setEdit(f.id)}>{t('Edit')}</button><button className="vbtn danger" onClick={() => decide(f, 'reject')}>{t('Reject')}</button></>}</div>
          </div>}
          {can('ai.review') && isDoctor && done && edit !== f.id && <button className="vlinkbtn" onClick={(e) => { e.stopPropagation(); setEdit(f.id); }}>{t('Change decision')}</button>}
        </li>); })}</ol>
      <small className="vnote">{t('Confidence bands')}: {t('Low confidence')} &lt; {LOW * 100}% · {t('Medium confidence')} {LOW * 100} {t('to')} {HIGH * 100}% · {t('High confidence')} ≥ {HIGH * 100}%. {t('A high number is still not a diagnosis.')}</small>
    </aside>
  );
}
