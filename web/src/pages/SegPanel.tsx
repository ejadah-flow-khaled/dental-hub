import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { api } from '../lib';
import { ar_seg } from '../ar_seg';

const Viewer3D = lazy(() => import('./Viewer3D'));
type TFn = (k: string) => string;
export type SegStructure = { id: number; key: string; name: string; color: string; voxels?: number; volume_mm3?: number; bodies?: number; triangles?: number; file_id?: string; file?: string };
/** The label map of a finished segmentation: one small number per cell. One cell covers `factor` scan voxels in each direction. */
export type SegLabels = { nx: number; ny: number; nz: number; factor: number; data: Uint8Array; structures: SegStructure[] };
export type SegOverlay = { lab: SegLabels; show: Record<number, boolean>; alpha: number };

/** Unpacks a label file made by the server: "DHSEG1", a JSON header, then runs of (label, length). */
export function unpackLabels(buf: ArrayBuffer): SegLabels {
  const b = new Uint8Array(buf), dv = new DataView(buf); if (String.fromCharCode(...b.subarray(0, 6)) !== 'DHSEG1') throw new Error('The label file could not be read');
  const n = dv.getUint32(6, true), head = JSON.parse(new TextDecoder().decode(b.subarray(10, 10 + n))), data = new Uint8Array(head.nx * head.ny * head.nz);
  let o = 10 + n, at = 0; while (o < b.length) { const v = b[o++]; let l = 0, mul = 1, x: number; do { x = b[o++]; l += (x & 0x7f) * mul; mul *= 128; } while (x & 0x80); data.fill(v, at, at + l); at += l; }
  return { nx: head.nx, ny: head.ny, nz: head.nz, factor: head.factor, data, structures: head.structures };
}
/** Words of this panel in Arabic come from their own file, so they are found whether or not the main dictionary has them. */
export const segT = (t: TFn): TFn => (k) => (document.documentElement.lang === 'ar' && ar_seg[k]) || t(k);
const volText = (mm3: number) => (mm3 >= 1000 ? `${(mm3 / 1000).toFixed(2)} cm³` : `${Math.round(mm3)} mm³`);

/**
 * The segmentation panel of the CBCT viewer. The work is done on the server, in the background; this panel starts it, shows how far it is,
 * and then shows the result: structures to switch on and off over the slices, their volumes, and the 3D surfaces.
 */
export default function SegPanel({ studyId, canRun, t, onOverlay }: { studyId: string; canRun: boolean; t: TFn; onOverlay: (o: SegOverlay | null) => void }) {
  const tr = segT(t);
  const [st, setSt] = useState<any>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [lab, setLab] = useState<SegLabels | null>(null), [show, setShow] = useState<Record<number, boolean>>({}), [alpha, setAlpha] = useState(0.45);
  const [lv, setLv] = useState<{ bone: string; dense: string }>({ bone: '', dense: '' }), [method, setMethod] = useState('rules'), [surf, setSurf] = useState(false), loaded = useRef('');
  const load = async () => { try { const s = await api(`/api/studies/${studyId}/segmentation`); setSt(s); return s; } catch (e: any) { setErr(e.message); return null; } };
  useEffect(() => { void load(); }, [studyId]);
  const state = st?.job?.state, active = state === 'queued' || state === 'running';
  useEffect(() => { if (!active) return; const iv = setInterval(() => void load(), 700); return () => clearInterval(iv); }, [active, studyId]);
  // when a new result is there: fetch its label map once and show every structure
  useEffect(() => {
    const r = st?.result; if (!r?.labels_file_id || loaded.current === r.labels_file_id) return; loaded.current = r.labels_file_id; let live = true;
    (async () => { try { const b = await fetch(`/api/files/${r.labels_file_id}`, { credentials: 'same-origin' }); if (!b.ok) throw new Error('The label file could not be read'); const l = unpackLabels(await b.arrayBuffer()); if (!live) return; setLab(l); setShow(Object.fromEntries(l.structures.map((s) => [s.id, true]))); if (r.levels) setLv({ bone: String(Math.round(r.levels.bone)), dense: String(Math.round(r.levels.dense)) }); } catch (e: any) { if (live) setErr(e.message); } })();
    return () => { live = false; };
  }, [st?.result?.labels_file_id]);
  useEffect(() => { onOverlay(lab ? { lab, show, alpha } : null); }, [lab, show, alpha]);
  useEffect(() => () => onOverlay(null), []);
  const run = async (levels?: { bone: string; dense: string }) => { setBusy(true); setErr(''); try { await api(`/api/studies/${studyId}/segmentation`, { method: 'POST', body: { method, levels: method === 'rules' && levels ? { bone: levels.bone, dense: levels.dense } : undefined } }); await load(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const r = st?.result, trained = (st?.methods ?? []).filter((m: any) => m.kind === 'trained model'), ready = trained.filter((m: any) => m.installed), structures: SegStructure[] = r?.structures ?? [];
  const small = { color: '#8A949E', fontSize: 12, lineHeight: 1.5 } as const, box = { border: '1px solid #2B333B', borderRadius: 8, padding: 8 } as const;
  return (
    <aside data-seg="panel" dir={document.documentElement.lang === 'ar' ? 'rtl' : 'ltr'} style={{ width: 320, flex: 'none', overflowY: 'auto', background: '#0F1418', borderInlineStart: '1px solid #20262C', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <b>{tr('Bone and teeth separation')}</b>
      <div style={small}>{tr('The server separates bone and the densest material (teeth, fillings, metal) in this scan. It runs in the background; you can keep looking at the slices.')}</div>
      {!st && !err && <div style={small}>{t('Loading')}</div>}
      {st && !st.is_cbct && <div style={small}>{tr('Segmentation works on CBCT studies only')}</div>}
      {st && st.is_cbct && <>
        {ready.length > 0 && <label style={small}>{tr('Method')}<select className="input" style={{ display: 'block', width: '100%', marginTop: 4 }} value={method} onChange={(e) => setMethod(e.target.value)}><option value="rules">{tr('Density rules')}</option>{ready.map((m: any) => <option key={m.key} value={m.key}>{m.name}</option>)}</select></label>}
        {method !== 'rules' && <div style={{ ...small, color: '#FBBF24' }}>{tr('Trained research model: research-grade, not a medical device. Check every structure against the slices.')}</div>}
        {active ? <div style={box} data-seg="progress"><div style={{ fontSize: 13 }}>{state === 'queued' ? tr('Waiting to start') : `${tr('Working')}: ${st.job.percent}%`}</div><div style={{ height: 6, background: '#20262C', borderRadius: 3, margin: '6px 0' }}><div style={{ width: `${st.job.percent}%`, height: 6, background: '#3FB5A8', borderRadius: 3 }} /></div><div style={small}>{tr(st.job.step ?? '')}</div></div>
          : canRun ? <button className="vbtn wide run" data-seg="run" disabled={busy} onClick={() => run()}>{r ? tr('Run again with automatic levels') : tr('Separate bone and teeth')}</button> : !r && <div style={small}>{tr('Your account cannot start a segmentation. Ask a dentist to run it.')}</div>}
        {state === 'failed' && <div style={{ ...small, color: '#FF9A8F' }} data-seg="failed">{tr('The last run did not finish')}: {tr(st.job.error ?? '')}</div>}
        {err && <div style={{ ...small, color: '#FF9A8F' }}>{tr(err)}</div>}
        {r && <>
          <div style={box} data-seg="result">
            {structures.map((s) => <label key={s.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '3px 0', fontSize: 13, cursor: 'pointer' }}><input type="checkbox" checked={show[s.id] ?? true} onChange={(e) => setShow({ ...show, [s.id]: e.target.checked })} /><span style={{ width: 12, height: 12, borderRadius: 3, background: s.color, flex: 'none' }} /><span style={{ flex: 1 }}>{tr(s.name)}</span><span style={{ ...small, fontVariantNumeric: 'tabular-nums' }}>{volText(s.volume_mm3 ?? 0)}</span></label>)}
            {!structures.length && <div style={small}>{tr('Nothing was found above the chosen levels. Lower the levels and run again.')}</div>}
            <label className="vslider" style={{ marginTop: 6 }}>{tr('See through')}<input type="range" min={0.1} max={0.9} step={0.05} value={alpha} onChange={(e) => setAlpha(Number(e.target.value))} /></label>
          </div>
          {structures.some((s) => s.file_id) && <button className="vbtn wide" data-seg="open3d" onClick={() => setSurf(true)}>{tr('Open the 3D surfaces')}</button>}
          {r.kind === 'density rules' && canRun && !active && <div style={box}>
            <div style={{ fontSize: 13, marginBottom: 6 }}>{tr('Levels used')} ({r.levels_auto ? tr('chosen automatically') : tr('set by hand')})</div>
            <div style={{ display: 'flex', gap: 6 }}><label style={{ ...small, flex: 1 }}>{tr('Bone from')}<input className="input num" style={{ width: '100%' }} data-seg="bone" value={lv.bone} onChange={(e) => setLv({ ...lv, bone: e.target.value })} /></label><label style={{ ...small, flex: 1 }}>{tr('Dense material from')}<input className="input num" style={{ width: '100%' }} data-seg="dense" value={lv.dense} onChange={(e) => setLv({ ...lv, dense: e.target.value })} /></label></div>
            <button className="vbtn wide" style={{ marginTop: 6, width: '100%' }} data-seg="rerun" disabled={busy || method !== 'rules'} onClick={() => run(lv)}>{tr('Run again with these levels')}</button>
            <div style={{ ...small, marginTop: 6 }}>{tr('The levels are brightness values of this scan. Lower a level to include more, raise it to include less. The automatic choice was tested on a geometric phantom only, so check it on the slices.')}</div>
          </div>}
          <div style={small} data-seg="facts">
            {tr('Method')}: {r.kind === 'density rules' ? tr('Density rules') : r.engine?.name}{r.engine ? ` · ${r.engine.version ?? ''} · ${r.engine.licence ?? ''} · ${tr('research-grade, not a medical device')}` : ''}<br />
            {tr('Voxel of the scan')}: {r.voxel_mm.map((v: number) => v.toFixed(2)).join(' × ')} mm{r.factor > 1 ? ` · ${tr('worked on at')} ${r.work_voxel_mm.map((v: number) => v.toFixed(2)).join(' × ')} mm` : ''}{r.spacing_known ? '' : ` · ${tr('the files do not give the voxel size, so volumes are not reliable')}`}<br />
            {tr('Time taken')}: {r.seconds} s · {new Date(r.finished_at).toLocaleString(document.documentElement.lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB')}<br />
            {tr('Stored in the patient file as a study named')}: {r.kind === 'density rules' ? 'Segmentation (density rules)' : `Segmentation (${r.method_name})`}
            {(r.messages ?? []).map((m: string) => <div key={m} style={{ marginTop: 4 }}>{tr(m)}</div>)}
          </div>
          <div style={{ ...small, color: '#FBBF24', ...box, borderColor: '#5B4A1E' }} data-seg="note">{tr(r.note)}</div>
        </>}
        {!r && !active && <div style={{ ...small, color: '#FBBF24', ...box, borderColor: '#5B4A1E' }}>{tr('Separated by density rules, not by a trained model. Teeth are not separated one by one, and the nerve canal is not found. Metal causes streaks that are picked up as dense material. Not a diagnosis.')}</div>}
        {trained.filter((m: any) => !m.installed).map((m: any) => <div key={m.key} style={small} data-seg="trained-missing">{tr('A trained model can be added on this server')}: {m.name}. {tr(m.install ?? '')} {tr(m.status ?? '')} ({tr('research-grade, not a medical device')})</div>)}
      </>}
      {surf && r && <div className="viewer" role="dialog" aria-label={tr('3D surfaces')} style={{ zIndex: 90 }}>
        <div className="vbar"><b>{tr('3D surfaces')}</b><span className="vsub">{tr(r.note)}</span><span className="grow" /><button className="vbtn wide" onClick={() => setSurf(false)}>{t('Close')} ✕</button></div>
        <div style={{ flex: 1, minHeight: 0, display: 'flex' }}><Suspense fallback={<div className="vpane"><div className="vmsg">{t('Loading')}</div></div>}>
          {(() => { const f = structures.filter((s) => s.file_id); return <Viewer3D key={r.study_id} url={`/api/files/${f[0].file_id}`} mime="model/stl" name={tr(f[0].name)} t={t} color={f[0].color} layers={f.slice(1).map((s) => ({ url: `/api/files/${s.file_id}`, name: tr(s.name), color: s.color }))} />; })()}
        </Suspense></div>
      </div>}
    </aside>
  );
}
