/**
 * Hand tools for the face points of the smile design tool:
 *  - FaceMark: mark reference points by hand on a photo and export them as a JSON file, to measure how accurate the face model is
 *    on your own photos with scripts/face-eval.mjs (see docs/SMILE-LANDMARKS.md);
 *  - Loupe: an enlarged view of the photo round the point being placed or dragged;
 *  - FaceWarnings: plain warnings when the photo is of a kind where the model was measured as weak.
 */
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib';

/**
 * When to warn, from the measurements in docs/SMILE-LANDMARKS.md (scripts/face-eval.mjs on 25 public domain portraits and synthetic copies).
 * tilt_deg: the line between the pupils more than this far from level (10 degrees measured as good as level, 20 gave large failures).
 * min_confidence: the model's own confidence below this (every large failure measured was at 0.56 or under; 2 of 24 good real photos were under it too).
 * open_ratio: the gap between the lip lines in the middle, as a share of the mouth width, above this (at most 0.31 on the 24 real smiles;
 * a cheek retractor opens the mouth far more). An Assumption until real retractor photos are measured.
 */
export const FACE_WARN = { tilt_deg: 15, min_confidence: 0.6, open_ratio: 0.35 };

type Pt = number[];
/** The warnings for one result of the face model on a photo, in pixels of the photo. */
export function faceWarnings(face: { confidence?: number; upper?: Pt[]; lower?: Pt[]; straightened?: { angle_deg: number; reason: string } } | undefined, points: Record<string, Pt | undefined>) {
  const out: { key: string; value?: string }[] = [];
  if (!face) return out;
  const { p1, p2, c1, c2 } = points;
  if (p1 && p2) { let a = Math.abs((Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180) / Math.PI); if (a > 90) a = 180 - a; if (a > FACE_WARN.tilt_deg && !face.straightened) out.push({ key: 'tilt', value: String(Math.round(a)) }); }   // after a straightened retry the tilt was already dealt with
  if (face.confidence != null && face.confidence < FACE_WARN.min_confidence) out.push({ key: 'confidence', value: `${Math.round(face.confidence * 100)}%` });
  const mid = (l?: Pt[]) => (l?.length ? l[Math.floor(l.length / 2)] : undefined), u = mid(face.upper), l = mid(face.lower);
  if (u && l && c1 && c2) { const w = Math.hypot(c2[0] - c1[0], c2[1] - c1[1]); if (w > 0 && Math.hypot(l[0] - u[0], l[1] - u[1]) / w > FACE_WARN.open_ratio) out.push({ key: 'open' }); }
  return out;
}

export function FaceWarnings({ face, points }: { face: any; points: Record<string, Pt | undefined> }) {
  const { t } = useApp(), list = faceWarnings(face, points), st = face?.straightened;
  const retry = st ? <p className="chip" data-straightened={st.reason} style={{ whiteSpace: 'normal', height: 'auto', padding: '6px 8px', display: 'block' }}>
    {st.reason === 'tilted' ? t('The head was tilted, so the photo was turned and the face model run again on the straight copy.') : t('No face was found at first, so turned copies of the photo were tried and the face was found on one of them.')}
    {' '}{t('Turned by')}: {Math.round(Math.abs(st.angle_deg))} {t('degrees')}. {t('The points are shown on the photo as it is. Check them.')}</p> : null;
  if (!list.length) return retry;
  return <>{retry}<div role="alert" className="chip red" style={{ whiteSpace: 'normal', height: 'auto', padding: '6px 8px', display: 'block' }}>
    {list.map((w) => <p key={w.key} style={{ margin: '2px 0' }}>
      {w.key === 'tilt' && <>{t('Head tilt')}: {w.value} {t('degrees')}. {t('The face points are less accurate on a tilted head. Check every point closely, or straighten the photo first.')}</>}
      {w.key === 'confidence' && <>{t('Confidence')}: <span dir="ltr">{w.value}</span>. {t('The face model is not sure about this face. Check every point, or place them by hand.')}</>}
      {w.key === 'open' && t('The mouth is wide open or held open (for example with a cheek retractor). The face model was not made for such photos: place the mouth corners and lip lines by hand.')}
    </p>)}
  </div></>;
}

/** An enlarged view of the photo round one point, with a cross at the point. Shown while a point is placed or dragged. */
export function Loupe({ img, at, zoom = 4, size = 168 }: { img: HTMLImageElement | null; at: Pt | null; zoom?: number; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null), { t } = useApp();
  useEffect(() => { const c = ref.current; if (!c || !img || !at) return; const x = c.getContext('2d')!, half = size / zoom / 2; x.imageSmoothingEnabled = false; x.fillStyle = '#000'; x.fillRect(0, 0, size, size);
    x.drawImage(img, at[0] - half, at[1] - half, half * 2, half * 2, 0, 0, size, size);
    x.strokeStyle = 'rgba(255,255,255,.95)'; x.lineWidth = 1; x.beginPath(); x.moveTo(size / 2, 0); x.lineTo(size / 2, size / 2 - 6); x.moveTo(size / 2, size / 2 + 6); x.lineTo(size / 2, size); x.moveTo(0, size / 2); x.lineTo(size / 2 - 6, size / 2); x.moveTo(size / 2 + 6, size / 2); x.lineTo(size, size / 2); x.stroke();
    x.strokeStyle = '#F43F5E'; x.strokeRect(size / 2 - 2.5, size / 2 - 2.5, 5, 5); }, [img, at, zoom, size]);
  if (!at) return null;
  return <canvas ref={ref} width={size} height={size} aria-label={t('Magnified view')} data-loupe="1" style={{ position: 'fixed', top: 64, insetInlineStart: 16, zIndex: 70, border: '2px solid #fff', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,.5)', pointerEvents: 'none' }} />;
}

/** The points marked by hand, in this order. Left and right are the sides of the picture. The lip lines are the inner edges of the lips. */
export const MARK_STEPS: [string, string][] = [
  ['pupil_left', 'Pupil on the left of the picture'], ['pupil_right', 'Pupil on the right of the picture'],
  ['between_eyes', 'Between the eyes, at eye height'], ['nose_tip', 'Tip of the nose'], ['upper_lip', 'Top of the upper lip, in the middle'], ['chin', 'Lowest point of the chin'],
  ['mouth_left', 'Mouth corner on the left of the picture'], ['mouth_right', 'Mouth corner on the right of the picture'],
  ['ul_l', 'Upper lip line, left end (inner edge of the lips)'], ['ul_m', 'Upper lip line, middle (lower edge of the upper lip)'], ['ul_r', 'Upper lip line, right end (inner edge of the lips)'],
  ['ll_m', 'Lower lip line, middle (upper edge of the lower lip)'],
];
export const MARK_CONDITIONS = ['plain', 'plain smile', 'retractor', 'glasses', 'tilt', 'far (small face)', 'missing teeth', 'other'];
const r1 = (v: number) => Math.round(v * 2) / 2;

/** The reference file for scripts/face-eval.mjs from the marked points. */
export function referenceFile(marks: Record<string, Pt>, meta: { condition: string; real: boolean; source: string; licence: string; marked_by: string; name: string; w: number; h: number }) {
  const points: Record<string, number[]> = {};
  for (const [k] of MARK_STEPS.slice(0, 8)) if (marks[k]) points[k] = [r1(marks[k][0]), r1(marks[k][1])];
  const p = (k: string) => (marks[k] ? [r1(marks[k][0]), r1(marks[k][1])] : null), ul = [p('ul_l'), p('ul_m'), p('ul_r')].filter(Boolean), ll = [p('ul_l'), p('ll_m'), p('ul_r')].filter(Boolean);
  return { condition: meta.condition, real: meta.real, source: meta.source, licence: meta.licence, marked_by: meta.marked_by, picture: { name: meta.name, width: meta.w, height: meta.h }, points, ...(ul.length >= 2 ? { upper_lip_line: ul } : {}), ...(ll.length >= 2 && marks.ll_m ? { lower_lip_line: ll } : {}) };
}

/** Mark reference points for accuracy: a full screen page over the smile design tool. */
export function FaceMark({ img, name, onClose }: { img: HTMLImageElement; name: string; onClose: () => void }) {
  const { t } = useApp(), canvas = useRef<HTMLCanvasElement>(null), drag = useRef<string | null>(null);
  const [marks, setMarks] = useState<Record<string, Pt>>({}), [step, setStep] = useState(0), [sel, setSel] = useState<string | null>(null), [hover, setHover] = useState<Pt | null>(null);
  const [condition, setCondition] = useState('plain smile'), [real, setReal] = useState(true), [source, setSource] = useState(''), [licence, setLicence] = useState(''), [by, setBy] = useState(''), [msg, setMsg] = useState('');
  const base = (name || 'photo').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'photo';
  useEffect(() => { const c = canvas.current; if (!c) return; c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d')!, u = Math.max(1, img.naturalWidth / 900); x.drawImage(img, 0, 0);
    const P = (k: string) => marks[k], line = (pts: (Pt | undefined)[], col: string) => { const q = pts.filter(Boolean) as Pt[]; if (q.length < 2) return; x.strokeStyle = col; x.lineWidth = 1.5 * u; x.beginPath(); x.moveTo(q[0][0], q[0][1]); q.slice(1).forEach((p) => x.lineTo(p[0], p[1])); x.stroke(); };
    line([P('ul_l'), P('ul_m'), P('ul_r')], '#34D399'); line([P('ul_l'), P('ll_m'), P('ul_r')], '#FB923C'); line([P('pupil_left'), P('pupil_right')], '#38BDF8');
    for (const [k] of MARK_STEPS) { const p = marks[k]; if (!p) continue; x.strokeStyle = k === sel ? '#F43F5E' : '#FBBF24'; x.lineWidth = 1.5 * u; const r = 6 * u; x.beginPath(); x.moveTo(p[0] - r, p[1]); x.lineTo(p[0] + r, p[1]); x.moveTo(p[0], p[1] - r); x.lineTo(p[0], p[1] + r); x.stroke(); }
  }, [img, marks, sel]);
  const spot = (e: { clientX: number; clientY: number }): Pt => { const c = canvas.current!, r = c.getBoundingClientRect(); return [((e.clientX - r.left) * c.width) / r.width, ((e.clientY - r.top) * c.height) / r.height]; };
  // a press that does not move places the next point; a press on a marked point that moves drags it (lip line ends sit close to the mouth corners)
  const press = useRef<{ hit?: string; at: Pt; cx: number; cy: number; moved: boolean } | null>(null);
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => { const p = spot(e), u = Math.max(1, canvas.current!.width / 900);
    const hit = Object.entries(marks).map(([k, q]) => [k, Math.hypot(q[0] - p[0], q[1] - p[1])] as [string, number]).filter(([, d]) => d <= 12 * u).sort((a, b) => a[1] - b[1])[0]?.[0];
    press.current = { hit, at: p, cx: e.clientX, cy: e.clientY, moved: false }; e.currentTarget.setPointerCapture(e.pointerId); };
  const moved = (e: React.PointerEvent<HTMLCanvasElement>) => { const p = spot(e), q = press.current; setHover(p); if (!q?.hit) return;
    if (!q.moved && Math.hypot(e.clientX - q.cx, e.clientY - q.cy) > 3) { q.moved = true; drag.current = q.hit; setSel(q.hit); }
    const k = drag.current; if (k) setMarks((m) => ({ ...m, [k]: p })); };
  const up = () => { const q = press.current; press.current = null; drag.current = null; if (!q || q.moved) return;
    if (step < MARK_STEPS.length) { const k = MARK_STEPS[step][0]; setMarks((m) => ({ ...m, [k]: q.at })); setSel(k); setStep((s) => { let n = s + 1; while (n < MARK_STEPS.length && marks[MARK_STEPS[n][0]]) n++; return n; }); }
    else if (q.hit) setSel(q.hit); };
  const nudge = (e: React.KeyboardEvent) => { if (!sel || !marks[sel]) return; const s = e.shiftKey ? 10 : 1, dv = ({ ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] } as Record<string, number[]>)[e.key]; if (!dv) return; e.preventDefault(); setMarks((m) => ({ ...m, [sel]: [m[sel][0] + dv[0], m[sel][1] + dv[1]] })); setHover([marks[sel][0] + dv[0], marks[sel][1] + dv[1]]); };
  const ready = !!(marks.pupil_left && marks.pupil_right && condition);
  const file = () => referenceFile(marks, { condition, real, source, licence, marked_by: by, name: base, w: img.naturalWidth, h: img.naturalHeight });
  const save = (blob: Blob, fname: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const exportJson = () => { if (!ready) { setMsg(t('Mark at least both pupils and choose a condition.')); return; } save(new Blob([JSON.stringify(file(), null, 1)], { type: 'application/json' }), `${base}.json`); setMsg(t('Saved. Keep the file beside the photo, with the same name, then run the accuracy check.')); };
  const exportPhoto = async () => { try { const b = await (await fetch(img.src)).blob(); save(b, `${base}.${/png/.test(b.type) ? 'png' : 'jpg'}`); } catch { setMsg(t('The photo could not be downloaded.')); } };
  const cur = MARK_STEPS[step];
  return <div className="studio" role="dialog" aria-label={t('Mark reference points for accuracy')} style={{ zIndex: 60 }}>
    <div className="studiobar"><b>{t('Mark reference points for accuracy')}</b><span className="grow" /><button className="btn" onClick={exportPhoto}>{t('Download the photo')}</button><button className="btn primary" disabled={!ready} onClick={exportJson}>{t('Export the reference file (JSON)')}</button><button className="btn" onClick={onClose}>{t('Close')} ✕</button></div>
    <div className="studiobody"><div className="studiocanvas"><canvas ref={canvas} tabIndex={0} aria-label={t('Photo for marking')} onPointerDown={down} onPointerMove={moved} onPointerUp={up} onPointerCancel={() => { press.current = null; drag.current = null; }} onPointerLeave={() => setHover(null)} onKeyDown={nudge} style={{ touchAction: 'none' }} /></div>
      <Loupe img={img} at={hover} />
      <aside className="studioside">
        <small className="muted">{t('Mark each point yourself, as exactly as you can. The face model is not shown here, so your marks do not copy it. The file you export is used to measure the model on your own photos.')}</small>
        <p role="status" className="chip" style={{ whiteSpace: 'normal', height: 'auto', padding: '6px 8px' }}>{cur ? <>{t('Next point')}: <b>{t(cur[1])}</b></> : t('All points are marked. Drag any point to correct it.')}</p>
        <ol className="lmk">{MARK_STEPS.map(([k, label], i) => <li key={k}><button aria-pressed={i === step} className={marks[k] ? 'done' : ''} onClick={() => { setStep(i); if (marks[k]) setSel(k); }}>{t(label)}</button></li>)}</ol>
        <div className="row"><button className="btn" disabled={!sel} onClick={() => { if (!sel) return; const i = MARK_STEPS.findIndex(([k]) => k === sel); setMarks((m) => { const n = { ...m }; delete n[sel]; return n; }); setSel(null); if (i >= 0) setStep(i); }}>{t('Remove the selected point')}</button><button className="btn" onClick={() => { setMarks({}); setStep(0); setSel(null); }}>{t('Start again')}</button></div>
        <small className="muted">{t('Click to place the next point. Drag a point to move it. Arrow keys move the selected point by one pixel, with Shift by ten.')}</small>
        <label className="field">{t('Condition of this photo')}<select className="input" value={condition} onChange={(e) => setCondition(e.target.value)}>{MARK_CONDITIONS.map((c) => <option key={c} value={c}>{t(c)}</option>)}</select></label>
        <label className="row"><input type="checkbox" checked={real} onChange={(e) => setReal(e.target.checked)} /> {t('A real photograph (not edited or drawn on)')}</label>
        <label className="field">{t('Where the photo comes from')}<input className="input" value={source} onChange={(e) => setSource(e.target.value)} /></label>
        <label className="field">{t('Licence or permission')}<input className="input" value={licence} onChange={(e) => setLicence(e.target.value)} /></label>
        <label className="field">{t('Marked by')}<input className="input" value={by} onChange={(e) => setBy(e.target.value)} /></label>
        <small className="muted">{t('Use only photos you may use for this: your own, with the patient consent your clinic requires, or freely licensed ones.')}</small>
        {msg && <small role="status">{msg}</small>}
      </aside></div></div>;
}
