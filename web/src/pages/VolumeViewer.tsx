import { useEffect, useMemo, useRef, useState } from 'react';
import { parseDicom } from '../dicom';
import { Plane, Slice, Volume, axial, buildVolume, coronal, distanceMm, sagittal, sortSlices, tooBig } from '../volume';
import SegPanel, { SegOverlay, segT } from './SegPanel';
import ImplantPanel, { Planner, drawPlan, hitHandle, implT, useImplantPlan } from './ImplantPlan';
import { Frame, fromPicture } from '../implant3d';

type TFn = (k: string) => string;
type FileRow = { id: string; name: string; mime: string };
type View = 'axial' | 'coronal' | 'sagittal';
const NAMES: Record<View, string> = { axial: 'Axial (from below)', coronal: 'Coronal (from the front)', sagittal: 'Sagittal (from the side)' };
const LINE: Record<View, string> = { axial: '#38BDF8', coronal: '#34D399', sagittal: '#FBBF24' };

/**
 * Slice viewer for a CBCT scan: three linked views (axial, coronal, sagittal) built from the DICOM slices of one study.
 * It reads uncompressed grey slices only, with this project's own reader. The viewer itself finds nothing.
 * With a study id it also offers the segmentation panel: the server separates bone and dense material in the background, and the result is drawn over the slices.
 * With a patient id as well it offers implant planning: the dentist places implants and marks structures on the slices, and the server measures (see ImplantPlan.tsx).
 */
export default function VolumeViewer({ title, files, urlFor, t, onClose, studyId, canRun, patientId, canPlan, canSeePlans, openPlanId }: { title: string; files: FileRow[]; urlFor: (f: FileRow) => string; t: TFn; onClose: () => void; studyId?: string; canRun?: boolean; patientId?: string; canPlan?: boolean; canSeePlans?: boolean; openPlanId?: string }) {
  const [vol, setVol] = useState<Volume | null>(null), [loaded, setLoaded] = useState(0), [skipped, setSkipped] = useState(0), [err, setErr] = useState('');
  const [pos, setPos] = useState({ x: 0, y: 0, z: 0 }), [win, setWin] = useState({ c: 0, w: 1 }), [tool, setTool] = useState<'cross' | 'ruler'>('cross'), [active, setActive] = useState<View>('axial'), [rule, setRule] = useState<{ view: View; a: number[]; b: number[] } | null>(null), [segOpen, setSegOpen] = useState(false), [overlay, setOverlay] = useState<SegOverlay | null>(null), tr = segT(t), ti = implT(t);
  const dcm = useMemo(() => files.filter((f) => f.mime === 'application/dicom'), [files]);
  const planner = useImplantPlan(vol, studyId, !(canPlan && patientId)), planning = !!(studyId && vol && planner.open && planner.data);
  useEffect(() => { if (openPlanId && vol) planner.setOpen(true); }, [openPlanId, vol]);
  useEffect(() => {
    let live = true;
    (async () => {
      if (dcm.length > 600) { setErr(tooBig(1, 1, dcm.length)!); return; }
      const slices: Slice[] = []; let bad = 0;
      // six files at a time: fast on a local server, and gentle on memory
      for (let i = 0; i < dcm.length; i += 6) {
        const got = await Promise.all(dcm.slice(i, i + 6).map(async (f) => { try { const r = await fetch(urlFor(f), { credentials: 'same-origin' }); if (!r.ok) throw new Error('The file could not be loaded'); return parseDicom(await r.arrayBuffer()); } catch { return null; } }));
        if (!live) return;
        for (const d of got) { if (!d) { bad++; continue; } if (!slices.length) { const big = tooBig(d.width, d.height, dcm.length); if (big) { setErr(big); return; } } slices.push(d); }
        setLoaded(slices.length); setSkipped(bad);
      }
      if (slices.length < 2) { setErr(bad ? 'These files could not be read as DICOM slices. Compressed DICOM is not supported: export the scan uncompressed from the imaging software' : slices.length ? 'A slice view needs at least two slices. This study has one' : 'This study has no DICOM slices'); return; }
      try { const v = buildVolume(sortSlices(slices)); if (!live) return; setVol(v); setPos({ x: v.nx >> 1, y: v.ny >> 1, z: v.nz >> 1 }); const lo = v.min, hi = v.max; setWin({ c: (lo + hi) / 2, w: Math.max(1, hi - lo) }); } catch (e: any) { if (live) setErr(e.message); }
    })();
    return () => { live = false; };
  }, [dcm]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  const lim = vol ? { x: vol.nx - 1, y: vol.ny - 1, z: vol.nz - 1 } : { x: 0, y: 0, z: 0 }, clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, Math.round(v)));
  const mm = rule && vol ? ((): number => { const s = Math.min(...(rule.view === 'axial' ? [vol.dx, vol.dy] : rule.view === 'coronal' ? [vol.dx, vol.dz] : [vol.dy, vol.dz])); return distanceMm(rule.a, rule.b, s, s); })() : 0;
  return (
    <div className="viewer" role="dialog" aria-label={title} style={{ zIndex: 80 }}>
      <div className="vbar"><b>{title}</b><span className="vsub">{t('CBCT slices')}{vol ? ` · ${vol.nz} ${t('slices')} · ${vol.nx} × ${vol.ny} · ${t('voxel')} ${vol.dx.toFixed(2)} × ${vol.dy.toFixed(2)} × ${vol.dz.toFixed(2)} mm` : ''}</span><span className="grow" />
        <button className="vbtn wide" aria-pressed={tool === 'cross'} onClick={() => setTool('cross')}>{t('Crosshair')}</button><button className="vbtn wide" aria-pressed={tool === 'ruler'} onClick={() => setTool('ruler')}>{t('Ruler')}</button>
        {studyId && vol && <button className="vbtn wide" data-seg="toggle" aria-pressed={segOpen} onClick={() => { setSegOpen(!segOpen); planner.setOpen(false); }}>{tr('Segmentation')}</button>}
        {studyId && vol && (canPlan || canSeePlans) && <button className="vbtn wide" data-impl="toggle" aria-pressed={planner.open} onClick={() => { planner.setOpen(!planner.open); setSegOpen(false); }}>{ti('Implant planning')}</button>}
        <button className="vbtn wide" onClick={onClose}>{t('Close')} ✕</button></div>
      {vol && <div className="vtools">
        <label className="vslider">{t('Grey level')}<input type="range" min={vol.min} max={vol.max} step={(vol.max - vol.min) / 400 || 1} value={win.c} onChange={(e) => setWin({ ...win, c: Number(e.target.value) })} /></label>
        <label className="vslider">{t('Grey width')}<input type="range" min={1} max={Math.max(2, vol.max - vol.min)} step={(vol.max - vol.min) / 400 || 1} value={win.w} onChange={(e) => setWin({ ...win, w: Number(e.target.value) })} /></label>
        <button className="vbtn wide" onClick={() => { setWin({ c: (vol.min + vol.max) / 2, w: Math.max(1, vol.max - vol.min) }); setPos({ x: vol.nx >> 1, y: vol.ny >> 1, z: vol.nz >> 1 }); setRule(null); }}>{t('Reset')}</button>
        {rule && mm > 0 && <span className="vmeasure">{mm.toFixed(1)} mm{vol.spacingKnown ? '' : ` (${t('the files do not give the voxel size, so this length is not reliable')})`}</span>}
        {tool === 'ruler' && !rule && <span className="vmeasure">{t('Drag on a view to measure')}</span>}
        {skipped > 0 && <span className="vmeasure" style={{ color: '#FFB4A8' }}>{skipped} {t('slices could not be read and were left out. Compressed DICOM is not supported')}</span>}
      </div>}
      {err ? <div className="vmsg" style={{ flex: 1 }}>{t(err)}</div> : !vol ? <div className="vmsg" style={{ flex: 1 }}>{t('Loading slices')} {loaded} / {dcm.length}</div> :
        <div style={{ flex: 1, minHeight: 0, display: 'flex' }}><div style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1, background: '#20262C' }}>
          {(['axial', 'coronal', 'sagittal'] as View[]).map((view) => <Pane key={view} view={view} vol={vol} pos={pos} win={win} tool={tool} active={active === view} rule={rule?.view === view ? rule : null} t={t} overlay={overlay} planner={planning ? planner : null}
            onActive={() => setActive(view)} onRule={(a, b) => setRule({ view, a, b })}
            onPos={(p) => setPos((o) => ({ x: clamp(p.x ?? o.x, lim.x), y: clamp(p.y ?? o.y, lim.y), z: clamp(p.z ?? o.z, lim.z) }))} />)}
        </div>{studyId && segOpen && <SegPanel studyId={studyId} canRun={!!canRun} t={t} onOverlay={setOverlay} />}
          {planning && <ImplantPanel p={planner} vol={vol} win={win} studyId={studyId!} patientId={patientId} fileId={dcm[0]?.id} title={title} t={t} canManage={!!canPlan && !!patientId} openPlanId={openPlanId} />}</div>}
      <div className="vcaption"><span>{planning ? ti('Implants and marks are drawn by the dentist. Only the canal attempt and the suggested arch are automatic, and both are estimates to check. The left and right sides follow the file, check the side markers of your machine.') : overlay ? tr('Coloured areas were separated by the server. Check them against the grey slices. The left and right sides follow the file, check the side markers of your machine.') : t('Slices are shown as they are. Nothing is detected automatically. The left and right sides follow the file, check the side markers of your machine.')}</span><span>{vol ? `x ${pos.x} · y ${pos.y} · z ${pos.z}` : ''}</span></div>
    </div>
  );
}

/** One view. The picture is drawn with square pixels of the smallest voxel side, so shapes and lengths are true even when slices are thicker than pixels. */
function Pane({ view, vol, pos, win, tool, active, rule, t, overlay, planner, onActive, onRule, onPos }: { view: View; vol: Volume; pos: { x: number; y: number; z: number }; win: { c: number; w: number }; tool: 'cross' | 'ruler'; active: boolean; rule: { a: number[]; b: number[] } | null; t: TFn; overlay?: SegOverlay | null; planner?: Planner | null;
  onActive: () => void; onRule: (a: number[], b: number[]) => void; onPos: (p: { x?: number; y?: number; z?: number }) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), raw = useRef<HTMLCanvasElement | null>(null), over = useRef<HTMLCanvasElement | null>(null), drag = useRef<number[] | null>(null), grab = useRef<{ i: number; end: 'entry' | 'tip'; depth: number } | null>(null);
  const index = view === 'axial' ? pos.z : view === 'coronal' ? pos.y : pos.x, max = view === 'axial' ? vol.nz - 1 : view === 'coronal' ? vol.ny - 1 : vol.nx - 1;
  const plane: Plane = useMemo(() => (view === 'axial' ? axial(vol, index) : view === 'coronal' ? coronal(vol, index) : sagittal(vol, index)), [vol, view, index]);
  const unit = Math.min(plane.sx, plane.sy), W = Math.max(1, Math.round((plane.width * plane.sx) / unit)), H = Math.max(1, Math.round((plane.height * plane.sy) / unit));
  // where the crosshair of the other two views falls on this picture, in picture pixels
  const frame: Frame = { view, vol, px: 1 / unit };   // for the implant plan: places in mm to picture pixels and back
  const cx = ((view === 'sagittal' ? pos.y : pos.x) + 0.5) * (plane.sx / unit), cy = (view === 'axial' ? pos.y + 0.5 : vol.nz - 1 - pos.z + 0.5) * (plane.sy / unit);
  useEffect(() => {
    const c = canvas.current; if (!c) return; const r = (raw.current ??= document.createElement('canvas')); r.width = plane.width; r.height = plane.height;
    const rx = r.getContext('2d')!, img = rx.createImageData(plane.width, plane.height), lo = win.c - win.w / 2, k = 255 / Math.max(1e-6, win.w), v = plane.values;
    for (let i = 0, j = 0; i < v.length; i++, j += 4) { let g = (v[i] - lo) * k; g = g < 0 ? 0 : g > 255 ? 255 : g; img.data[j] = img.data[j + 1] = img.data[j + 2] = g; img.data[j + 3] = 255; }
    rx.putImageData(img, 0, 0); c.width = W; c.height = H; const x = c.getContext('2d')!; x.imageSmoothingQuality = 'high'; x.drawImage(r, 0, 0, W, H);
    if (overlay) {   // the separated structures, painted over this cut. One label cell covers `factor` scan voxels in each direction.
      const { lab, show, alpha } = overlay, f = lab.factor, o = (over.current ??= document.createElement('canvas')); o.width = plane.width; o.height = plane.height; const ox = o.getContext('2d')!, pic = ox.createImageData(plane.width, plane.height);
      const rgb: Record<number, number[]> = {}; for (const s of lab.structures) if (show[s.id] ?? true) rgb[s.id] = [parseInt(s.color.slice(1, 3), 16), parseInt(s.color.slice(3, 5), 16), parseInt(s.color.slice(5, 7), 16)];
      const cell = (i: number, j: number, k: number) => lab.data[(Math.min(lab.nz - 1, (k / f) | 0) * lab.ny + Math.min(lab.ny - 1, (j / f) | 0)) * lab.nx + Math.min(lab.nx - 1, (i / f) | 0)];
      for (let q = 0, n = 0; q < plane.height; q++) for (let p = 0; p < plane.width; p++, n += 4) { const id = view === 'axial' ? cell(p, q, index) : view === 'coronal' ? cell(p, index, vol.nz - 1 - q) : cell(index, p, vol.nz - 1 - q), col = id ? rgb[id] : undefined; if (col) { pic.data[n] = col[0]; pic.data[n + 1] = col[1]; pic.data[n + 2] = col[2]; pic.data[n + 3] = 255; } }
      ox.putImageData(pic, 0, 0); x.save(); x.globalAlpha = alpha; x.imageSmoothingEnabled = false; x.drawImage(o, 0, 0, W, H); x.restore();
    }
    const u = Math.max(1, W / 420); x.lineWidth = u; x.setLineDash([6 * u, 4 * u]);
    x.strokeStyle = LINE[view === 'sagittal' ? 'coronal' : 'sagittal']; x.beginPath(); x.moveTo(cx, 0); x.lineTo(cx, H); x.stroke();
    x.strokeStyle = LINE[view === 'axial' ? 'coronal' : 'axial']; x.beginPath(); x.moveTo(0, cy); x.lineTo(W, cy); x.stroke(); x.setLineDash([]);
    if (planner) { const box = c.getBoundingClientRect(), shown = Math.min(box.width / W, box.height / H) || 1; drawPlan(x, frame, index, planner, Math.max(0.3, 1 / shown)); }   // sizes in screen pixels, so ends and labels look the same on small and large scans
    if (rule) { x.strokeStyle = '#FFD166'; x.fillStyle = '#FFD166'; x.lineWidth = 1.6 * u; x.beginPath(); x.moveTo(rule.a[0], rule.a[1]); x.lineTo(rule.b[0], rule.b[1]); x.stroke(); for (const p of [rule.a, rule.b]) { x.beginPath(); x.arc(p[0], p[1], 3 * u, 0, 7); x.fill(); } }
  }, [plane, win, cx, cy, rule, W, H, overlay, planner?.data, planner?.sel, planner?.pending]);
  // the canvas is fitted inside its box, so a mouse position is first turned into a picture pixel
  const at = (e: { clientX: number; clientY: number }) => { const b = canvas.current!.getBoundingClientRect(), k = Math.min(b.width / W, b.height / H), ox = (b.width - W * k) / 2, oy = (b.height - H * k) / 2; return [(e.clientX - b.left - ox) / k, (e.clientY - b.top - oy) / k]; };
  const fit = () => { const b = canvas.current!.getBoundingClientRect(); return Math.min(b.width / W, b.height / H) || 1; };   // screen pixels per picture pixel
  const go = (p: number[]) => { const u = p[0] / (plane.sx / unit) - 0.5, v = p[1] / (plane.sy / unit) - 0.5; if (view === 'axial') onPos({ x: u, y: v }); else if (view === 'coronal') onPos({ x: u, z: vol.nz - 1 - v }); else onPos({ y: u, z: vol.nz - 1 - v }); };
  const step = (n: number) => onPos(view === 'axial' ? { z: index + n } : view === 'coronal' ? { y: index + n } : { x: index + n });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, background: '#0B0E11', outline: active ? `2px solid ${LINE[view]}` : 'none', outlineOffset: -2 }} onPointerDownCapture={onActive}>
      <div className="vtools" style={{ borderBottom: 0 }}><b style={{ color: LINE[view], fontSize: 13 }}>{t(NAMES[view])}</b><span className="grow" />
        <label className="vslider">{t('Slice')} {index + 1} / {max + 1}<input type="range" min={0} max={max} value={index} aria-label={`${t(NAMES[view])}: ${t('Slice')}`} onChange={(e) => step(Number(e.target.value) - index)} /></label></div>
      <div className="vstage" style={{ cursor: 'crosshair' }} onWheel={(e) => step(e.deltaY > 0 ? -1 : 1)}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); const p = at(e);
          if (planner) {   // implant planning: an end of an implant is dragged, or a click places an implant or adds a mark
            if (planner.tool !== 'move') { planner.click(fromPicture(frame, p[0], p[1], index)); return; }   // while a tool is chosen every click places or marks, even next to an implant
            const hit = hitHandle(frame, index, planner.data, p, 11 / fit()); if (hit) { grab.current = hit; planner.setSel(hit.i); return; } }   // an end is caught within 11 screen pixels
          drag.current = p; if (tool === 'cross') go(p); else onRule(p, p); }}
        onPointerMove={(e) => { const p = at(e); if (grab.current && planner) { planner.drag(grab.current.i, grab.current.end, fromPicture(frame, p[0], p[1], index, grab.current.depth)); return; } if (!drag.current) return; if (tool === 'cross') go(p); else onRule(drag.current, p); }} onPointerUp={() => { drag.current = null; grab.current = null; }}>
        <canvas ref={canvas} data-view={view} style={{ width: '100%', height: '100%', objectFit: 'contain' }} /></div>
    </div>
  );
}
