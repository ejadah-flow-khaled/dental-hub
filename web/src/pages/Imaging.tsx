import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { api, cairoDay, nm, srv, useApp, useLoad } from '../lib';
import { Dicom, paintDicom, parseDicom } from '../dicom';
import { Err, Field, Modal } from '../ui/bits';
import { teethText } from '../ui/Crud';
import { LOW } from '../ai';
import { Finding, FindingsPanel } from './Findings';
import { takeFocus } from '../tour';

/** Viewer tools. angle: three clicks. mark: drag a box around a finding. bone: three clicks (enamel edge, bone crest, root tip) to measure bone level. */
export type Tool = 'pan' | 'ruler' | 'window' | 'angle' | 'mark' | 'bone' | 'boneauto' | 'number';
export type Draft = { kind: string; label: string; x: number; y: number; w: number; h: number; note?: string; data?: any };
export const KINDS = ['periapical', 'bitewing', 'panoramic', 'cephalometric', 'cbct', 'photo', 'scan', 'document'];
const Viewer3D = lazy(() => import('./Viewer3D'));
const VolumeViewer = lazy(() => import('./VolumeViewer'));
const isPicture = (m: string) => /^image\/(png|jpeg|webp|svg\+xml)$/.test(m), is3d = (m: string) => m.startsWith('model/'), canShow = (m: string) => isPicture(m) || m === 'application/dicom';
type FileRow = { id: string; name: string; mime: string; size: number };
type TFn = (k: string) => string;
const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** One picture with its own zoom, pan, rotation, grey window and ruler. */
function Pane({ file, url, tool, t, onCal, marks, sel, onPick, onSource, onMark }: { file: FileRow; url: string; tool: Tool; t: TFn; onCal?: (mm: number | undefined) => void; marks?: Finding[]; sel?: string | null; onPick?: (id: string) => void; onSource?: (c: HTMLCanvasElement | null) => void; onMark?: (d: Draft) => void }) {
  const [pts, setPts] = useState<number[][]>([]), [rect, setRect] = useState<number[] | null>(null);
  const [hint, setHint] = useState('');
  useEffect(() => { setPts([]); setRect(null); setHint(''); }, [tool]);
  const box = useRef<HTMLDivElement>(null), view = useRef<HTMLCanvasElement>(null), src = useRef<HTMLCanvasElement>(document.createElement('canvas')), dicom = useRef<Dicom | null>(null), drag = useRef<any>(null);
  const three = is3d(file.mime);
  const [s, setS] = useState({ zoom: 1, x: 0, y: 0, rot: 0, flip: false, invert: false, bright: 100, contrast: 100, wc: 0, ww: 1 }), [ready, setReady] = useState(0), [err, setErr] = useState(''), [line, setLine] = useState<number[] | null>(null), [mm, setMm] = useState<number | undefined>();
  useEffect(() => {
    let live = true; setErr(''); setReady(0); setLine(null); dicom.current = null; if (three) return;
    (async () => {
      try {
        const r = await fetch(url, { credentials: 'same-origin' }); if (!r.ok) throw new Error('The file could not be loaded');
        if (file.mime === 'application/dicom') { const d = parseDicom(await r.arrayBuffer()); if (!live) return; dicom.current = d; paintDicom(d, src.current); setMm(d.mmPerPixel); setS((o) => ({ ...o, wc: d.center, ww: d.width_, zoom: 1, x: 0, y: 0, rot: 0 })); }
        else { const blob = await r.blob(), img = new Image(), u = URL.createObjectURL(blob); await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('This picture could not be opened')); img.src = u; }); if (!live) return;
          src.current.width = img.naturalWidth || 1200; src.current.height = img.naturalHeight || 800; src.current.getContext('2d')!.drawImage(img, 0, 0, src.current.width, src.current.height); URL.revokeObjectURL(u); setMm(undefined); setS((o) => ({ ...o, zoom: 1, x: 0, y: 0, rot: 0 })); }
        setReady((k) => k + 1);
      } catch (e: any) { if (live) setErr(e.message); }
    })();
    return () => { live = false; };
  }, [url]);
  useEffect(() => { onCal?.(mm); }, [mm]);
  useEffect(() => { onSource?.(ready ? src.current : null); }, [ready]);
  const fit = () => { const b = box.current; if (!b) return 1; const w = src.current.width, h = src.current.height || 1, turned = s.rot % 180 !== 0; return Math.min(b.clientWidth / (turned ? h : w), b.clientHeight / (turned ? w : h)) * 0.96; };
  useEffect(() => {
    const c = view.current, b = box.current; if (!c || !b || !ready) return;
    const dpr = window.devicePixelRatio || 1; c.width = b.clientWidth * dpr; c.height = b.clientHeight * dpr;
    const ctx = c.getContext('2d')!, k = fit() * s.zoom; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, b.clientWidth, b.clientHeight);
    ctx.save(); ctx.translate(b.clientWidth / 2 + s.x, b.clientHeight / 2 + s.y); ctx.rotate((s.rot * Math.PI) / 180); ctx.scale(s.flip ? -k : k, k); ctx.imageSmoothingQuality = 'high';
    ctx.filter = `brightness(${s.bright}%) contrast(${s.contrast}%)${s.invert ? ' invert(1)' : ''}`; ctx.drawImage(src.current, -src.current.width / 2, -src.current.height / 2); ctx.filter = 'none';
    if (line) { ctx.lineWidth = 2 / k; ctx.strokeStyle = '#FFD166'; ctx.fillStyle = '#FFD166'; const [x1, y1, x2, y2] = line.map((v, i) => v - (i % 2 ? src.current.height : src.current.width) / 2); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); for (const [x, y] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(x, y, 4 / k, 0, 7); ctx.fill(); } }
    if (pts.length) { ctx.lineWidth = 2 / k; ctx.strokeStyle = '#7FD6CC'; ctx.fillStyle = '#7FD6CC'; ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x - src.current.width / 2, y - src.current.height / 2) : ctx.moveTo(x - src.current.width / 2, y - src.current.height / 2))); ctx.stroke(); for (const [x, y] of pts) { ctx.beginPath(); ctx.arc(x - src.current.width / 2, y - src.current.height / 2, 4 / k, 0, 7); ctx.fill(); } }
    if (rect) { ctx.lineWidth = 2 / k; ctx.strokeStyle = '#7FD6CC'; ctx.setLineDash([6 / k, 4 / k]); ctx.strokeRect(Math.min(rect[0], rect[2]) - src.current.width / 2, Math.min(rect[1], rect[3]) - src.current.height / 2, Math.abs(rect[2] - rect[0]), Math.abs(rect[3] - rect[1])); ctx.setLineDash([]); }
    // AI findings: amber = suggestion, dashed red = low confidence suggestion, green = confirmed by a dentist. Rejected ones are hidden unless selected.
    const W = src.current.width, H = src.current.height;
    (marks ?? []).forEach((m, i) => { if (m.status === 'rejected' && m.id !== sel) return; const weak = m.status === 'suggested' && Number(m.confidence) < LOW, col = m.status === 'accepted' || m.status === 'edited' ? '#34D399' : m.status === 'rejected' ? '#8A949E' : weak ? '#FF8A7A' : '#FFD166';
      const x = m.x * W - W / 2, y = m.y * H - H / 2, w = m.w * W, h = m.h * H; ctx.lineWidth = (m.id === sel ? 3.5 : 2) / k; ctx.strokeStyle = col; ctx.setLineDash(weak ? [7 / k, 5 / k] : []); ctx.strokeRect(x, y, w, h); ctx.setLineDash([]);
      if (m.id === sel) { ctx.globalAlpha = 0.16; ctx.fillStyle = col; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1; }
      ctx.save(); ctx.translate(x, y); ctx.scale(s.flip ? -1 : 1, 1); ctx.rotate((-s.rot * Math.PI) / 180); const r = 9 / k; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill(); ctx.fillStyle = '#0B0E11'; ctx.font = `700 ${11 / k}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(i + 1), 0, 0.5 / k); ctx.restore(); });
    ctx.restore();
  }, [s, ready, line, marks, sel, pts, rect]);
  // the picture is drawn again whenever its area changes size: window resize, or the second pane opening for a comparison
  useEffect(() => { const ro = new ResizeObserver(() => setReady((k) => k + (k ? 1 : 0))); if (box.current) ro.observe(box.current); return () => ro.disconnect(); }, []);
  const toImage = (cx: number, cy: number) => { const b = box.current!.getBoundingClientRect(), k = fit() * s.zoom, a = (-s.rot * Math.PI) / 180; let x = cx - b.left - b.width / 2 - s.x, y = cy - b.top - b.height / 2 - s.y; [x, y] = [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; return [(s.flip ? -x : x) / k + src.current.width / 2, y / k + src.current.height / 2]; };
  const frac = (p: number[]) => [Math.min(1, Math.max(0, p[0] / src.current.width)), Math.min(1, Math.max(0, p[1] / src.current.height))];
  const down = (e: React.PointerEvent) => { (e.target as Element).setPointerCapture(e.pointerId);
    if (tool === 'mark') { const q = toImage(e.clientX, e.clientY); setRect([q[0], q[1], q[0], q[1]]); drag.current = { mark: true }; return; }
    if (tool === 'boneauto') { const q = toImage(e.clientX, e.clientY); if (pts.length !== 1) { setPts([q]); setHint(''); return; }
      // grey values along the line, each averaged over 7 pixels across it, are sent to the server, which finds where bone starts
      const [a0, b0] = [pts[0], q], len = Math.hypot(b0[0] - a0[0], b0[1] - a0[1]), n = Math.max(40, Math.min(400, Math.round(len))), ux = (b0[0] - a0[0]) / (len || 1), uy = (b0[1] - a0[1]) / (len || 1), c2 = src.current.getContext('2d')!, W = src.current.width, H = src.current.height, img = c2.getImageData(0, 0, W, H).data, profile: number[] = [];
      for (let i = 0; i < n; i++) { let sum = 0, cnt = 0; for (let k = -3; k <= 3; k++) { const x = Math.round(a0[0] + (ux * len * i) / (n - 1) - uy * k), y = Math.round(a0[1] + (uy * len * i) / (n - 1) + ux * k); if (x >= 0 && y >= 0 && x < W && y < H) { const o = (y * W + x) * 4; sum += (img[o] * 3 + img[o + 1] * 6 + img[o + 2]) / 10; cnt++; } } profile.push(cnt ? sum / cnt : 0); }
      setPts([a0, b0]);
      api('/api/ai/bone-level', { method: 'POST', body: { profile } }).then((r: any) => {
        if (r.crest == null) { setHint(srv(r.reason)); return; }
        const t2 = r.crest / (n - 1), crest = [a0[0] + (b0[0] - a0[0]) * t2, a0[1] + (b0[1] - a0[1]) * t2], f = [a0, crest, b0].map(frac), xs = f.map((v) => v[0]), ys = f.map((v) => v[1]); setPts([a0, crest, b0]);
        onMark?.({ kind: 'bone_loss', label: 'Bone loss', x: Math.min(...xs), y: Math.min(...ys), w: Math.max(0.01, Math.max(...xs) - Math.min(...xs)), h: Math.max(0.01, Math.max(...ys) - Math.min(...ys)), note: `${r.percent}% ${t('of the root length')}. ${t(r.stage)}. ${t('Bone edge found by brightness rules')}, ${t('confidence')} ${Math.round(r.confidence * 100)}%`, data: { points: f, percent: r.percent, auto: true, confidence: r.confidence } });
      }).catch((er: any) => setHint(er.message)); return; }
    if (tool === 'angle' || tool === 'bone' || tool === 'number') { const q = toImage(e.clientX, e.clientY), next = pts.length >= 3 ? [q] : [...pts, q]; setPts(next);
      if (tool === 'number' && next.length === 3) { const f = next.map(frac); onMark?.({ kind: 'tooth_map', label: 'Tooth numbering guide', x: 0, y: 0, w: 1, h: 1, data: { right: f[0], mid: f[1], left: f[2] } }); }
      if (tool === 'bone' && next.length === 3) { const [cej, crest, apex] = next, pct = Math.round((Math.hypot(crest[0] - cej[0], crest[1] - cej[1]) / (Math.hypot(apex[0] - cej[0], apex[1] - cej[1]) || 1)) * 100), f = next.map(frac), xs = f.map((v) => v[0]), ys = f.map((v) => v[1]);
        onMark?.({ kind: 'bone_loss', label: 'Bone loss', x: Math.min(...xs), y: Math.min(...ys), w: Math.max(0.01, Math.max(...xs) - Math.min(...xs)), h: Math.max(0.01, Math.max(...ys) - Math.min(...ys)), note: `${pct}% ${t('of the root length')}. ${t(pct < 15 ? 'Stage I range (under 15%)' : pct <= 33 ? 'Stage II range (15 to 33%)' : 'Stage III or IV range (over 33%)')}`, data: { points: f, percent: pct } }); }
      return; } if (marks?.length && onPick && tool !== 'ruler') { const [ix, iy] = toImage(e.clientX, e.clientY), fx = ix / src.current.width, fy = iy / src.current.height, hit = marks.filter((m) => m.status !== 'rejected' && fx >= m.x && fx <= m.x + m.w && fy >= m.y && fy <= m.y + m.h).sort((a, b) => a.w * a.h - b.w * b.h)[0]; if (hit) onPick(hit.id); } if (tool === 'ruler') { const [x, y] = toImage(e.clientX, e.clientY); setLine([x, y, x, y]); drag.current = { ruler: true }; } else drag.current = { x: e.clientX, y: e.clientY, s }; };
  const move = (e: React.PointerEvent) => { const d = drag.current; if (!d) return; if (d.mark) { const q = toImage(e.clientX, e.clientY); setRect((r) => r && [r[0], r[1], q[0], q[1]]); return; }
    if (d.ruler) { const [x, y] = toImage(e.clientX, e.clientY); setLine((l) => (l ? [l[0], l[1], x, y] : l)); }
    else if (tool === 'window' && dicom.current) { const span = dicom.current.max - dicom.current.min, wc = d.s.wc + ((e.clientY - d.y) * span) / 600, ww = Math.max(1, d.s.ww + ((e.clientX - d.x) * span) / 600); paintDicom(dicom.current, src.current, wc, ww); setS({ ...s, wc, ww }); }
    else if (tool === 'window') setS({ ...s, bright: Math.max(20, Math.min(300, d.s.bright - (e.clientY - d.y) / 2)), contrast: Math.max(20, Math.min(300, d.s.contrast + (e.clientX - d.x) / 2)) });
    else setS({ ...s, x: d.s.x + e.clientX - d.x, y: d.s.y + e.clientY - d.y }); };
  const wheel = (e: React.WheelEvent) => setS((o) => ({ ...o, zoom: Math.max(0.2, Math.min(12, o.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) }));
  const reset = () => { if (dicom.current) paintDicom(dicom.current, src.current); setLine(null); setS({ zoom: 1, x: 0, y: 0, rot: 0, flip: false, invert: false, bright: 100, contrast: 100, wc: dicom.current?.center ?? 0, ww: dicom.current?.width_ ?? 1 }); };
  const px = line ? Math.hypot(line[2] - line[0], line[3] - line[1]) : 0;
  const B = ({ k, label, on, active }: { k: string; label: string; on: () => void; active?: boolean }) => <button className="vbtn" title={label} aria-label={label} aria-pressed={active} onClick={on}>{k}</button>;
  if (three) return <Suspense fallback={<div className="vpane"><div className="vmsg">{t('Loading')}</div></div>}><Viewer3D url={url} mime={file.mime} name={file.name} t={t} /></Suspense>;
  if (!canShow(file.mime)) return <div className="vpane"><div className="vmsg">{file.name}<br /><a className="vbtn" href={`${url}${url.includes('?') ? '&' : '?'}download=1`}>{t('Download')} · {kb(file.size)}</a><br /><span>{t('This file type opens in its own software after download.')}</span></div></div>;
  return (
    <div className="vpane">
      <div className="vtools">
        <B k="+" label={t('Zoom in')} on={() => setS({ ...s, zoom: Math.min(12, s.zoom * 1.25) })} /><B k="−" label={t('Zoom out')} on={() => setS({ ...s, zoom: Math.max(0.2, s.zoom / 1.25) })} /><B k="⟳" label={t('Rotate')} on={() => setS({ ...s, rot: (s.rot + 90) % 360 })} /><B k="⇋" label={t('Mirror')} on={() => setS({ ...s, flip: !s.flip })} active={s.flip} /><B k="◐" label={t('Invert')} on={() => setS({ ...s, invert: !s.invert })} active={s.invert} />
        <label className="vslider">{t('Brightness')}<input type="range" min={30} max={250} value={s.bright} onChange={(e) => setS({ ...s, bright: Number(e.target.value) })} /></label><label className="vslider">{t('Contrast')}<input type="range" min={30} max={250} value={s.contrast} onChange={(e) => setS({ ...s, contrast: Number(e.target.value) })} /></label>
        <B k="↺" label={t('Reset')} on={reset} />
        {tool === 'angle' && <span className="vmeasure">{pts.length === 3 ? `${(() => { const [a, v, b] = pts, d = (Math.acos(((a[0] - v[0]) * (b[0] - v[0]) + (a[1] - v[1]) * (b[1] - v[1])) / ((Math.hypot(a[0] - v[0], a[1] - v[1]) * Math.hypot(b[0] - v[0], b[1] - v[1])) || 1)) * 180) / Math.PI; return d.toFixed(1); })()}°` : t('Click three points. The angle is measured at the second one.')}</span>}
        {tool === 'bone' && pts.length < 3 && <span className="vmeasure">{t(['Click the enamel edge of the tooth (CEJ)', 'Now click the top of the bone', 'Now click the tip of the root'][pts.length])}</span>}
        {tool === 'number' && pts.length < 3 && <span className="vmeasure">{t(["Click the end of the tooth row on the patient's right (left of the picture)", 'Now click between the two central incisors', "Now click the end of the tooth row on the patient's left"][pts.length])}</span>}
        {tool === 'boneauto' && <span className="vmeasure">{hint ? t(hint) : t(pts.length === 1 ? 'Now click at the level of the root tip, staying in the gap between the two teeth' : pts.length >= 2 ? 'The middle point is where bone starts on your line. Check it, then save or redo.' : 'Click in the gap between two teeth at the level of the enamel edge (CEJ)')}</span>}
        {tool === 'mark' && !rect && <span className="vmeasure">{t('Drag a box around the finding')}</span>}
        {line && px > 2 && <span className="vmeasure">{mm ? `${(px * mm).toFixed(1)} mm` : `${Math.round(px)} px`} {!dicom.current?.mmPerPixel && <input className="vinput" type="number" min={0} step="0.1" placeholder={t('Real mm')} title={t('Type the real length of this line in mm to calibrate the ruler')} aria-label={t('Real mm')} onKeyDown={(e) => { const v = Number((e.target as HTMLInputElement).value); if (e.key === 'Enter' && v > 0) setMm(v / px); }} />}</span>}
      </div>
      <div className="vstage" ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={() => { if (drag.current?.mark && rect) { const a = frac([Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3])]), b = frac([Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])]); if (b[0] - a[0] > 0.01 && b[1] - a[1] > 0.01) onMark?.({ kind: 'manual', label: 'Caries', x: a[0], y: a[1], w: b[0] - a[0], h: b[1] - a[1] }); else setRect(null); } drag.current = null; }} onWheel={wheel} style={{ cursor: tool === 'ruler' || tool === 'angle' || tool === 'mark' || tool === 'bone' || tool === 'boneauto' || tool === 'number' ? 'crosshair' : tool === 'window' ? 'ns-resize' : 'grab' }}>
        {err ? <div className="vmsg">{t(err)}</div> : !ready ? <div className="vmsg">{t('Loading')}</div> : <canvas ref={view} style={{ width: '100%', height: '100%' }} />}
      </div>
      <div className="vcaption"><span>{file.name}</span><span>{file.mime === 'application/dicom' ? `DICOM · ${src.current.width}×${src.current.height}${mm ? ` · ${mm.toFixed(3)} mm/px` : ''}` : `${src.current.width}×${src.current.height}`} · {Math.round(fit() * s.zoom * 100) || 100}%</span></div>
    </div>
  );
}

/** The dark viewer. It is used inside the app and on the public share page, so it takes its texts and addresses from outside. */
export function Viewer({ title, sub, files, start = 0, urlFor, t, onClose, side, ai }: { title: string; sub?: string; files: FileRow[]; start?: number; urlFor: (f: FileRow) => string; t: TFn; onClose?: () => void; side?: React.ReactNode; ai?: { patientId: string; kind: string } }) {
  const [showAi, setShowAi] = useState(!!ai), [draft, setDraft] = useState<Draft | null>(null), [sel, setSel] = useState<string | null>(null), srcA = useRef<HTMLCanvasElement | null>(null);
  const [a, setA] = useState(start), [b, setB] = useState<number | null>(null), [tool, setTool] = useState<Tool>('pan'), [target, setTarget] = useState<'a' | 'b'>('a');
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose?.(); if (e.key === 'ArrowDown' || e.key === 'ArrowRight') setA((i) => Math.min(files.length - 1, i + 1)); if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') setA((i) => Math.max(0, i - 1)); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [files.length]);
  const pick = (i: number) => (b !== null && target === 'b' ? setB(i) : setA(i));
  const aiFile = ai && files[a] && canShow(files[a].mime) ? files[a] : null, found = useLoad<Finding[]>(aiFile ? `/api/files/${aiFile.id}/findings` : null), marks = aiFile && showAi ? (found.data ?? []).filter((f) => f.kind !== 'tooth_map').map((f) => ({ ...f, x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h), confidence: Number(f.confidence) })) : undefined;
  return (
    <div className="viewer" role="dialog" aria-label={title}>
      <div className="vbar"><b>{title}</b><span className="vsub">{sub}</span><span className="grow" />
        {(['pan', 'window', 'ruler', 'angle', ...(ai ? ['mark', 'bone', 'boneauto', ...(ai.kind === 'panoramic' ? ['number'] : [])] as const : [])] as Tool[]).map((k) => <button key={k} className="vbtn wide" aria-pressed={tool === k} onClick={() => { setTool(k); setDraft(null); }}>{t({ pan: 'Move', window: 'Grey levels', ruler: 'Ruler', angle: 'Angle', mark: 'Mark a finding', bone: 'Bone level', boneauto: 'Bone level (auto)', number: 'Number the teeth' }[k])}</button>)}
        <button className="vbtn wide" aria-pressed={b !== null} disabled={files.length < 2} onClick={() => { setB(b === null ? Math.min(files.length - 1, a + 1) : null); setTarget('b'); }}>{t('Compare')}</button>
        {ai && <button className="vbtn wide" aria-pressed={showAi} onClick={() => setShowAi(!showAi)}>{t('AI analysis')}</button>}
        {onClose && <button className="vbtn wide" onClick={onClose}>{t('Close')} ✕</button>}</div>
      <div className="vbody">
        <div className="vlist">{files.map((f, i) => <button key={f.id} aria-pressed={i === a || i === b} onClick={() => pick(i)}>{isPicture(f.mime) ? <img src={urlFor(f)} alt="" loading="lazy" /> : <span className="vtile">{f.mime === 'application/dicom' ? 'DICOM' : is3d(f.mime) ? '3D' : (f.name.split('.').pop() || 'FILE').toUpperCase()}</span>}<small>{f.name}</small></button>)}
          {!files.length && <div className="vmsg">{t('No files yet')}</div>}{side}</div>
        {files[a] && <div className="vpanes" onPointerDownCapture={() => setTarget('a')}><Pane key={files[a].id} file={files[a]} url={urlFor(files[a])} tool={tool} t={t} marks={marks} sel={sel} onPick={setSel} onSource={(c) => (srcA.current = c)} onMark={(d) => { setDraft(d); setShowAi(true); }} /></div>}
        {b !== null && files[b] && <div className="vpanes" onPointerDownCapture={() => setTarget('b')}><Pane key={`b${files[b].id}`} file={files[b]} url={urlFor(files[b])} tool={tool} t={t} /></div>}
        {ai && showAi && aiFile && <FindingsPanel fileId={aiFile.id} patientId={ai.patientId} studyKind={ai.kind} source={() => srcA.current} items={marks ?? []} guide={(found.data ?? []).find((f) => f.kind === 'tooth_map')} reload={found.reload} sel={sel} setSel={setSel} draft={draft} setDraft={(d) => { setDraft(d); if (!d) setTool('pan'); }} />}
        {ai && showAi && !aiFile && files[a] && <aside className="vfind"><div className="vwarn">{t('AI analysis works on X-ray pictures only (PNG, JPEG, DICOM).')}</div></aside>}
      </div>
    </div>
  );
}

/** Patient file tabs "Xrays" and "Gallery": study cards, add, upload, view, share. */
export function ImagingTab({ patientId, group }: { patientId: string; group: 'xray' | 'gallery' }) {
  const { t, lang, lookups, can } = useApp();
  const list = useLoad<any>(`/api/r/studies?f_patient=${patientId}&f_group=${group}&pageSize=100`), [open, setOpen] = useState<string | null>(null), [add, setAdd] = useState<any>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const study = useLoad<any>(open ? `/api/studies/${open}` : null), [link, setLink] = useState(''), [mpr, setMpr] = useState(false);
  useEffect(() => { const f = takeFocus('openStudy'); if (f) setOpen(f); }, []);   // the demo tour opens one study (tour.ts)
  const kinds = group === 'xray' ? KINDS.slice(0, 5) : KINDS.slice(5);
  const upload = async (studyId: string, files: FileList | File[]) => { for (const f of Array.from(files)) { const r = await fetch(`/api/studies/${studyId}/files`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': f.type || (/\.dcm$/i.test(f.name) ? 'application/dicom' : /\.stl$/i.test(f.name) ? 'model/stl' : /\.glb$/i.test(f.name) ? 'model/gltf-binary' : /\.obj$/i.test(f.name) ? 'model/obj' : /\.ply$/i.test(f.name) ? 'model/ply' : 'application/octet-stream'), 'x-file-name': encodeURIComponent(f.name) }, body: f }); if (!r.ok) throw new Error(srv((await r.json().catch(() => ({}))).message || 'Upload failed')); } };
  const run = async (fn: () => Promise<any>) => { setBusy(true); try { await fn(); setErr(''); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const create = () => run(async () => { const { id } = await api('/api/r/studies', { method: 'POST', body: { patient_id: patientId, kind: add.kind, title: add.title || null, taken_on: add.taken_on, note: add.note || null, doctor_id: add.doctor_id || null, teeth: String(add.teeth || '').split(/[^0-9]+/).filter(Boolean).map(Number) } }); if (add.files?.length) await upload(id, add.files); setAdd(null); list.reload(); });
  const share = () => run(async () => { const r = await api(`/api/studies/${open}/share`, { method: 'POST', body: { days: 7 } }); setLink(`${location.origin}/share/${r.token}`); study.reload(); });
  return (
    <div className="col">
      <Err msg={err} />
      <div className="row"><span className="muted">{list.data ? `${list.data.total} ${t(group === 'xray' ? 'X-ray studies' : 'photo and scan sets')}` : t('Loading')}</span><span className="grow" />{can('imaging.upload') && <button className="btn primary" onClick={() => setAdd({ kind: kinds[0], taken_on: cairoDay(), files: [] })}>+ {t(group === 'xray' ? 'X-ray' : 'Photos or scan')}</button>}</div>
      <div className="studies">{list.data?.rows.map((s: any) => <button key={s.id} className="study" onClick={() => { setOpen(s.id); setLink(''); }}>
        <div className="thumb">{s.cover && isPicture(s.cover_mime) ? <img src={`/api/files/${s.cover}`} alt="" loading="lazy" /> : <span>{s.cover_mime === 'application/dicom' ? 'DICOM' : is3d(s.cover_mime ?? '') ? t('3D model') : s.files ? t('File') : t('No files yet')}</span>}</div>
        <div className="row" style={{ gap: 6 }}><span className="chip teal">{t(s.kind)}</span><span className="num muted">{cairoDay(s.taken_on)}</span><span className="grow" /><span className="num muted">{s.files} ▣</span></div>
        <b>{s.title || t(s.kind)}</b><span className="muted" style={{ fontSize: 12 }}>{s.teeth?.length ? `${t('Teeth')} ${teethText(s.teeth)} · ` : ''}{nm(s, lang, 'doctor')}</span></button>)}</div>
      {list.data && !list.data.rows.length && <div className="panel pad muted">{t('Nothing here yet.')}</div>}
      {add && <Modal title={t(group === 'xray' ? 'X-ray' : 'Photos or scan')} onClose={() => setAdd(null)}>
        <div className="grid2"><Field label={t('Type')}><select className="input" value={add.kind} onChange={(e) => setAdd({ ...add, kind: e.target.value })}>{kinds.map((k) => <option key={k} value={k}>{t(k)}</option>)}</select></Field><Field label={t('Day')}><input className="input num" type="date" value={add.taken_on} onChange={(e) => setAdd({ ...add, taken_on: e.target.value })} /></Field>
          <Field label={t('Title')}><input className="input" value={add.title ?? ''} onChange={(e) => setAdd({ ...add, title: e.target.value })} /></Field><Field label={t('Teeth')}><input className="input num" placeholder="36, 37" value={add.teeth ?? ''} onChange={(e) => setAdd({ ...add, teeth: e.target.value })} /></Field>
          <Field label={t('Doctor')}><select className="input" value={add.doctor_id ?? ''} onChange={(e) => setAdd({ ...add, doctor_id: e.target.value })}><option value="">·</option>{lookups.doctors.map((d: any) => <option key={d.id} value={d.id}>{nm(d, lang)}</option>)}</select></Field><Field label={t('Note')}><input className="input" value={add.note ?? ''} onChange={(e) => setAdd({ ...add, note: e.target.value })} /></Field></div>
        <Field label={t('Files (PNG, JPEG, DICOM, PDF, 3D scans as STL, PLY, OBJ or GLB, ZIP, up to 300 MB each)')}><input type="file" multiple accept=".png,.jpg,.jpeg,.webp,.dcm,.pdf,.stl,.ply,.obj,.glb,.zip,image/*,application/dicom" onChange={(e) => setAdd({ ...add, files: e.target.files })} /></Field>
        <div className="row"><span className="grow" /><button className="btn" onClick={() => setAdd(null)}>{t('Cancel')}</button><button className="btn primary" disabled={busy} onClick={create}>{busy ? t('Loading') : t('Save')}</button></div>
      </Modal>}
      {open && study.data && <Viewer title={`${study.data.patient} · ${t(study.data.kind)}`} sub={`${cairoDay(study.data.taken_on)}${study.data.title ? ' · ' + study.data.title : ''}${study.data.teeth?.length ? ' · ' + teethText(study.data.teeth) : ''}${study.data.note ? ' · ' + study.data.note : ''}`} files={study.data.files} urlFor={(f) => `/api/files/${f.id}`} t={t} onClose={() => { setOpen(null); list.reload(); }} ai={group === 'xray' && ['periapical', 'bitewing', 'panoramic', 'cephalometric'].includes(study.data.kind) ? { patientId, kind: study.data.kind } : undefined}
        side={<div className="vside">
          {study.data.kind === 'cbct' && study.data.files.filter((f: any) => f.mime === 'application/dicom').length >= 8 && <button className="vbtn wide" onClick={() => setMpr(true)}>{t('Open as slices (MPR)')}</button>}
          {can('imaging.upload') && <label className="vbtn wide">{busy ? t('Loading') : `+ ${t('Add files')}`}<input type="file" multiple hidden onChange={(e) => e.target.files && run(async () => { await upload(open, e.target.files!); study.reload(); })} /></label>}
          {can('imaging.share') && <button className="vbtn wide" onClick={share}>{t('Create share link (7 days)')}</button>}
          {link && <div className="vlink"><input readOnly value={link} onFocus={(e) => e.target.select()} aria-label={t('Share link')} /><small>{t('Copy it now. It is shown only once. Anyone with the link can view this study until it expires.')}</small></div>}
          {study.data.shares?.filter((x: any) => !x.revoked_at && new Date(x.expires_at) > new Date()).map((x: any) => <div key={x.id} className="vshare"><small>{t('Link until')} {cairoDay(x.expires_at)} · {x.views} {t('views')}</small><button className="vbtn" onClick={() => run(async () => { await api(`/api/share-links/${x.id}`, { method: 'DELETE' }); study.reload(); })}>{t('Revoke')}</button></div>)}
          {can('imaging.delete') && <button className="vbtn wide danger" onClick={() => run(async () => { await api(`/api/r/studies/${open}`, { method: 'DELETE' }); setOpen(null); list.reload(); })}>{t('Delete study')}</button>}
          {err && <small style={{ color: '#ff9a8f' }}>{t(err)}</small>}
        </div>} />}
      {mpr && open && study.data && <Suspense fallback={null}><VolumeViewer title={`${study.data.patient} · ${study.data.title || t('cbct')}`} files={study.data.files} urlFor={(f) => `/api/files/${f.id}`} t={t} onClose={() => setMpr(false)} studyId={open} canRun={can('ai.run')} patientId={study.data.patient_id} canPlan={can('designs.manage')} canSeePlans={can('designs.view')} /></Suspense>}
    </div>
  );
}

/** Public page behind a share link. No login, read only. */
export function SharePage({ token, t }: { token: string; t: TFn }) {
  const [data, setData] = useState<any>(null), [err, setErr] = useState('');
  useEffect(() => { fetch(`/api/share/${token}`).then(async (r) => (r.ok ? setData(await r.json()) : setErr(srv((await r.json().catch(() => ({}))).message || 'This link is not valid any more')))).catch(() => setErr('This link is not valid any more')); }, [token]);
  if (err) return <div className="viewer"><div className="vmsg" style={{ margin: 'auto' }}>{t(err)}</div></div>;
  if (!data) return <div className="viewer"><div className="vmsg" style={{ margin: 'auto' }}>{t('Loading')}</div></div>;
  return <Viewer title={`${data.clinic} · ${t(data.kind)}`} sub={`${t('Patient')} ${data.initials}. · ${data.age ?? ''} ${t('years')} · ${cairoDay(data.taken_on)}${data.teeth?.length ? ' · ' + teethText(data.teeth) : ''}${data.title ? ' · ' + data.title : ''}`} files={data.files} urlFor={(f) => `/api/share/${token}/files/${f.id}`} t={t}
    side={<div className="vside"><small>{t('Shared for viewing only. The link stops working when it expires.')}</small>{data.note && <small>{data.note}</small>}{(data.reports ?? []).map((r: any, i: number) => <div key={i} className="vreport"><b>{r.title}</b><small>{t('Signed by')} {r.signed_by} · {cairoDay(r.signed_at)}</small>{r.findings && <p>{r.findings}</p>}<p><b>{t('Impression')}:</b> {r.impression}</p>{r.recommendations && <p>{r.recommendations}</p>}</div>)}</div>} />;
}
