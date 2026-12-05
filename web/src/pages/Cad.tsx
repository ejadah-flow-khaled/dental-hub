/**
 * Restoration design. Stages 1 and 2: margin line and insertion direction on a 3D scan, then file exchange with the lab's own design software, kept as versions.
 * Stage 3: a crown shape from a generic tooth library, placed on the margin line by rules on the server (not AI), adjusted here with sliders and exported as STL.
 * Contacts, bite and thickness are not checked anywhere, and the screen says so.
 */
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { api, cairoDay, srv, useApp } from '../lib';
import { Err, Field } from '../ui/bits';
import type { Marks } from './Viewer3D';
const Viewer3D = lazy(() => import('./Viewer3D'));
const MIME: Record<string, string> = { stl: 'model/stl', ply: 'model/ply', obj: 'model/obj', glb: 'model/gltf-binary' };
const TEETH = [1, 2, 3, 4].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${q}${n}`));
export const CROWN_NOTE = 'Shape proposal from a generic tooth library, fitted to your margin line by rules. Contacts, bite and thickness are not checked. The lab or the dentist finishes the design.';

type CrownBase = { centre: number[]; axis: number[]; long: number[]; across: number[]; scale: number[]; turn: number };
type CrownAdjust = { dx: number; dy: number; dz: number; rot: number; scale: number; height: number; flip: boolean };
const NO_ADJUST: CrownAdjust = { dx: 0, dy: 0, dz: 0, rot: 0, scale: 1, height: 1, flip: false };
type M3 = number[][];
const mul3 = (a: M3, b: M3): M3 => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
const turnZ = (r: number): M3 => [[Math.cos(r), -Math.sin(r), 0], [Math.sin(r), Math.cos(r), 0], [0, 0, 1]];
/** The same matrix as crownMatrix in server/src/core/cad3.ts: frame of the margin, turn by the user, turn over, size, turn of the library crown. Column order, as three.js stores it. */
export function crownMatrix(t: CrownBase, a: CrownAdjust = NO_ADJUST): number[] {
  const frame: M3 = [[t.long[0], t.across[0], t.axis[0]], [t.long[1], t.across[1], t.axis[1]], [t.long[2], t.across[2], t.axis[2]]], flip: M3 = a.flip ? [[1, 0, 0], [0, -1, 0], [0, 0, -1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const size: M3 = [[t.scale[0] * a.scale, 0, 0], [0, t.scale[1] * a.scale, 0], [0, 0, t.scale[2] * a.scale * a.height]], l = mul3(mul3(mul3(mul3(frame, turnZ((a.rot * Math.PI) / 180)), flip), size), turnZ(t.turn));
  const p = [0, 1, 2].map((i) => t.centre[i] + t.long[i] * a.dx + t.across[i] * a.dy + t.axis[i] * a.dz);
  return [l[0][0], l[1][0], l[2][0], 0, l[0][1], l[1][1], l[2][1], 0, l[0][2], l[1][2], l[2][2], 0, p[0], p[1], p[2], 1].map((v) => (Number.isFinite(v) ? Number(v.toPrecision(7)) : 0));
}
const n3 = (v: any) => (v === null || v === undefined ? '' : Number(Number(v).toPrecision(3)).toString());

export function CadStudio({ design, onClose }: { design: any; onClose: (saved: boolean) => void }) {
  const { t, can, me } = useApp() as any, [m, setM] = useState<Marks>({ margin: design.data?.margin ?? [], direction: design.data?.direction }), [title, setTitle] = useState(design.title ?? ''), [notes, setNotes] = useState(design.data?.notes ?? ''), [id, setId] = useState<string | null>(design.id ?? null);
  const [versions, setVersions] = useState<any[]>(design.data?.versions ?? []), [exportsLog, setExportsLog] = useState<any[]>(design.data?.exports ?? []), [view, setView] = useState<any>(null), [vnote, setVnote] = useState(''), [err, setErr] = useState(''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
  // stage 3: the crown proposal, the adjustments of the user on top of it, and the margin it was made for
  const saved = design.data?.crown, markKey = (x: Marks) => JSON.stringify([x.margin, x.direction ?? null]);
  const [tooth, setTooth] = useState<string>(saved?.tooth ?? ''), [prop, setProp] = useState<any>(saved?.base ? { tooth: saved.tooth, library_tooth: saved.library_tooth, crown_file: saved.file, transform: saved.base, fit: saved.fit, warnings: saved.warnings ?? [] } : null), [adj, setAdj] = useState<CrownAdjust>({ ...NO_ADJUST, ...(saved?.adjust ?? {}) }), [forKey, setForKey] = useState(saved?.base ? markKey({ margin: design.data?.margin ?? [], direction: design.data?.direction }) : '');
  const stlOut = useRef<(() => ArrayBuffer | null) | null>(null), crownData = prop ? { tooth: prop.tooth, library_tooth: prop.library_tooth, file: prop.crown_file, base: prop.transform, adjust: adj, matrix: crownMatrix(prop.transform, adj), fit: prop.fit, warnings: prop.warnings, method: 'rules', checked: { margin_outline: true, contacts: false, bite: false, thickness: false } } : null;
  useEffect(() => { if (id) api(`/api/designs/${id}`).then((d: any) => { setVersions(d.data?.versions ?? []); setExportsLog(d.data?.exports ?? []); }).catch(() => undefined); }, [id]);
  const save = async () => { setErr(''); try { const body = { patient_id: design.patient_id, kind: 'cad', title: title || t('Restoration design'), file_id: design.file_id, data: { margin: m.margin, direction: m.direction, notes, ...(crownData ? { crown: crownData } : {}) }, summary: `${m.margin.length} margin points${m.direction ? ', insertion direction set' : ''}${crownData ? `, crown shape proposal for tooth ${crownData.tooth}` : ''}` }; if (id) { await api(`/api/r/designs/${id}`, { method: 'PATCH', body }); return id; } const r = await api('/api/r/designs', { method: 'POST', body }); setId(r.id); return r.id as string; } catch (e: any) { setErr(e.message); return null; } };
  const down = (href: string, name: string) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove(); };
  const exportIt = async () => { const did = await save(); if (!did) return; try { const r = await api(`/api/designs/${did}/export`, { method: 'POST' }); setExportsLog(r.exports); down(URL.createObjectURL(new Blob([JSON.stringify(r.prescription, null, 2)], { type: 'application/json' })), `prescription-${r.prescription.patient_file_no}.json`); down(`/api/files/${design.file_id}`, design.file_name ?? 'scan.stl'); setMsg('The scan and the prescription were downloaded. Send both files to the lab.'); } catch (e: any) { setErr(e.message); } };
  const toLab = async () => { const did = await save(); if (!did) return; try { await api('/api/r/lab-orders', { method: 'POST', body: { patient_id: design.patient_id, item: title || 'Restoration from scan', note: `Digital prescription. Margin points: ${m.margin.length}. ${notes}`.slice(0, 500) } }); setMsg('A lab order was created. Open Lab Orders to choose the lab and the due date.'); } catch (e: any) { setErr(e.message); } };
  const upload = async (f: File) => { const ext = (f.name.split('.').pop() || '').toLowerCase(); if (!MIME[ext]) { setErr('A design file must be an STL, PLY, OBJ or GLB file'); return; } const did = await save(); if (!did) return; setBusy(true); setErr('');
    try { const { study_id } = await api(`/api/designs/${did}/files-study`, { method: 'POST' }); const r = await fetch(`/api/studies/${study_id}/files`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': MIME[ext], 'x-file-name': encodeURIComponent(f.name) }, body: f }); const up = await r.json(); if (!r.ok) throw new Error(srv(up.message || 'Upload failed'));
      setVersions((await api(`/api/designs/${did}/versions`, { method: 'POST', body: { file_id: up.id, note: vnote } })).versions); setVnote(''); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const propose = async () => { setErr(''); setMsg(''); if (!tooth) { setErr('Choose the tooth number first'); return; } if (m.margin.length < 3) { setErr('Mark at least 3 margin points around the preparation first'); return; }
    try { const r = await api('/api/cad/propose', { method: 'POST', body: { margin: m.margin, direction: m.direction, tooth } }); setProp(r); setAdj(NO_ADJUST); setForKey(markKey(m)); } catch (e: any) { setErr(e.message); } };
  const saveCrown = async () => { setMsg(''); const did = await save(); if (!did) return; try { const d = await api(`/api/designs/${did}`); setMsg(`${t('The crown was saved with the design. Design version')}: ${d.version}`); } catch (e: any) { setErr(e.message); } };
  const crownStl = () => { const b = stlOut.current?.(); if (!b || b.byteLength < 134) { setErr('The crown is not on the screen yet. Wait for it to appear, then try again'); return null; } return b; };
  const crownName = () => `crown-${prop?.tooth}-shape-proposal.stl`;
  const downloadCrown = () => { setErr(''); const b = crownStl(); if (b) down(URL.createObjectURL(new Blob([b], { type: 'model/stl' })), crownName()); };
  const crownToLab = async () => { setErr(''); setMsg(''); const b = crownStl(); if (!b) return; const did = await save(); if (!did) return; setBusy(true);
    try { const { study_id } = await api(`/api/designs/${did}/files-study`, { method: 'POST' }); const r = await fetch(`/api/studies/${study_id}/files`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'model/stl', 'x-file-name': encodeURIComponent(crownName()) }, body: b }); const up = await r.json(); if (!r.ok) throw new Error(srv(up.message || 'Upload failed'));
      const vs = (await api(`/api/designs/${did}/versions`, { method: 'POST', body: { file_id: up.id, note: `Crown shape proposal, tooth ${prop.tooth}, from the generic tooth library. Contacts, bite and thickness are not checked.` } })).versions; setVersions(vs);
      await api('/api/r/lab-orders', { method: 'POST', body: { patient_id: design.patient_id, item: (title || `Crown ${prop.tooth}`).slice(0, 120), teeth: [Number(prop.tooth)], note: `Digital prescription with a crown shape proposal: design file version ${vs.length} (${crownName()}). Rule based shape from a generic tooth library. Contacts, bite and thickness are not checked. Margin points: ${m.margin.length}. ${notes}`.slice(0, 500) } });
      setMsg('The crown file was added as a design file version and a lab order was created. Open Lab Orders to choose the lab and the due date.'); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const slide = (k: keyof CrownAdjust, label: string, min: number, max: number, step: number, show: (v: number) => string) => <label className="field" style={{ gap: 2 }}><span>{t(label)}: <b dir="ltr">{show(adj[k] as number)}</b></span><input type="range" data-act={`crown-${k}`} min={min} max={max} step={step} value={adj[k] as number} onChange={(e) => setAdj({ ...adj, [k]: Number(e.target.value) })} /></label>;
  const reach = prop ? Number(prop.fit.width) || 1 : 1, stale = !!prop && forKey !== markKey(m);
  const approve = async (n: number) => { try { setVersions((await api(`/api/designs/${id}/versions/${n}/approve`, { method: 'POST' })).versions); } catch (e: any) { setErr(e.message); } };
  const shown = view ?? { file_id: design.file_id, mime: design.file_mime ?? 'model/stl', name: design.file_name ?? 'scan.stl' };
  return <div className="studio" role="dialog" aria-label={t('Restoration design')}>
    <div className="studiobar"><input className="input" aria-label={t('Title')} placeholder={t('Title')} value={title} onChange={(e) => setTitle(e.target.value)} /><span className="grow" />{can('designs.manage') && <><button className="btn" onClick={toLab}>{t('Send prescription to the lab')}</button><button className="btn primary" onClick={save}>{t('Save')}</button></>}<button className="btn" onClick={() => onClose(!!id)}>{t('Close')} ✕</button></div>
    <div className="studiobody"><div className="studiocanvas dark"><Suspense fallback={<div className="vmsg">{t('Loading')}</div>}><Viewer3D key={shown.file_id} url={`/api/files/${shown.file_id}`} mime={shown.mime} name={shown.name} t={t} marks={view ? undefined : m} onMarks={view ? undefined : setM} crown={!view && crownData ? { url: crownData.file, matrix: crownData.matrix } : null} stlOut={stlOut} /></Suspense></div>
      <aside className="studioside">
        {view ? <div className="banner ok">{t('Showing the design file from the lab')}: {t('Version')} {view.version} <button className="btn" data-act="cad-back" onClick={() => setView(null)}>{t('Back to the scan')}</button></div>
          : <><b>{t('Margin line')}</b><p>{t('Double click the scan to drop points around the edge of the preparation. Turn the model to the path of insertion, then press the button above the model.')}</p><small>{m.margin.length} {t('points')}{m.direction ? ` · ${t('insertion direction set')}` : ''}</small></>}
        {!view && can('designs.manage') && <section className="crownstep" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <b>{t('Propose a crown')}</b>
          <div className="banner warn" data-act="crown-note">{t(CROWN_NOTE)}</div>
          <div className="row"><select className="input" style={{ width: 'auto' }} aria-label={t('Tooth number')} data-act="crown-tooth" value={tooth} onChange={(e) => setTooth(e.target.value)}><option value="">{t('Tooth number')}</option>{TEETH.map((n) => <option key={n} value={n}>{n}</option>)}</select><button className="btn primary" data-act="crown-propose" onClick={propose}>{t(prop ? 'Propose again' : 'Propose a crown')}</button></div>
          {prop && <>
            <small data-act="crown-fit">{t('Tooth')} {prop.tooth}{prop.library_tooth !== prop.tooth ? ` (${t('library tooth')} ${prop.library_tooth})` : ''} · {t('Margin size')}: <b dir="ltr">{n3(prop.fit.width)} × {n3(prop.fit.depth)}</b> {t('scan units')} · {t('Scale against a natural tooth')}: <b dir="ltr">{n3(prop.fit.scale)}</b> · {t('Largest gap between the crown edge and the margin points')}: <b dir="ltr">{n3(prop.fit.largest_gap)}</b> {t('scan units')}</small>
            {(prop.warnings ?? []).map((w: string) => <div key={w} className="banner warn" data-act="crown-warning">{t(w)}</div>)}
            {stale && <div className="banner warn">{t('The margin line or the insertion direction changed after this proposal. Press Propose again.')}</div>}
            {slide('dx', 'Move along the long side of the margin', -reach, reach, reach / 200, n3)}
            {slide('dy', 'Move across the margin', -reach, reach, reach / 200, n3)}
            {slide('dz', 'Move along the insertion direction', -reach, reach, reach / 200, n3)}
            {slide('rot', 'Turn about the insertion direction (degrees)', -180, 180, 1, (v) => `${v}°`)}
            {slide('scale', 'Size', 0.5, 1.5, 0.01, (v) => `${Math.round(v * 100)}%`)}
            {slide('height', 'Height', 0.5, 1.5, 0.01, (v) => `${Math.round(v * 100)}%`)}
            <div className="row"><button className="btn" data-act="crown-flip" aria-pressed={adj.flip} onClick={() => setAdj({ ...adj, flip: !adj.flip })}>{t('Turn the crown over')}</button><button className="btn" data-act="crown-reset" onClick={() => setAdj(NO_ADJUST)}>{t('Back to the proposal')}</button><button className="btn" data-act="crown-remove" onClick={() => { setProp(null); setAdj(NO_ADJUST); }}>{t('Remove the crown')}</button></div>
            <button className="btn primary" data-act="crown-save" onClick={saveCrown}>{t('Save the crown with the design')}</button>
            <button className="btn" data-act="crown-stl" onClick={downloadCrown}>{t('Download the crown as STL')}</button>
            <button className="btn" data-act="crown-lab" disabled={busy} onClick={crownToLab}>{t('Send the crown file to the lab')}</button>
            <small className="muted">{t('The STL holds the outer shape only, in the coordinates of the scan. It is open at the margin and has no fitting surface.')}</small></>}
        </section>}
        <Field label={t('Notes for the lab')}><textarea className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {can('designs.manage') && <><b>{t('Exchange with the lab design software')}</b>
          <button className="btn" data-act="cad-export" onClick={exportIt}>{t('Export for the lab (scan and prescription)')}</button>
          {exportsLog.length > 0 && <small className="muted">{t('Exported')}: {exportsLog.map((x) => `${cairoDay(x.at)} ${x.by}`).join(' · ')}</small>}
          <input className="input" placeholder={t('Note for this version')} aria-label={t('Note for this version')} value={vnote} onChange={(e) => setVnote(e.target.value)} />
          <label className="btn">{busy ? t('Loading') : t('Add a design file from the lab')}<input type="file" hidden data-act="cad-upload" accept=".stl,.ply,.obj,.glb" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} /></label></>}
        <ol className="cadversions" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>{[...versions].reverse().map((v) => <li key={v.version} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 8 }}><b>{t('Version')} {v.version}</b> {v.approved && <span className="chip green">{t('Approved')}</span>}<div><small dir="ltr">{v.name}</small></div><small className="muted">{v.by} · {cairoDay(v.at)}{v.note ? ` · ${v.note}` : ''}{v.approved_by ? ` · ${t('Approved by')} ${v.approved_by}` : ''}</small>
          <div className="row"><button className="btn" onClick={() => setView({ file_id: v.file_id, mime: v.mime, name: v.name, version: v.version })}>{t('Open in 3D')}</button>{can('designs.manage') && me.isDoctor && !v.approved && <button className="btn" onClick={() => approve(v.version)}>{t('Approve this version')}</button>}</div></li>)}</ol>
        {!versions.length && <small className="muted">{t('No design file from the lab yet. Every file you add is kept as a new version.')}</small>}
        {msg && <div className="banner ok">{t(msg)}</div>}<Err msg={err} />
        <small className="muted">{t('Stages 1 to 3: marking, prescription, file exchange and a rule based crown shape proposal. The finished crown is still designed in the lab software or by the dentist.')}</small></aside></div></div>;
}
