/**
 * The CBCT tools beside implant planning: the arch curve (clicked or suggested), the panoramic picture and cross sections made from it, bone thickness on the
 * cheek and tongue sides, and the automatic attempt to find the nerve canal. The maths is the same file the server uses (server/src/core/cbct2.ts), so what the
 * screen draws and what the server measures come from one set of rules. Every result here is an estimate by rules and says so on the screen.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib';
import type { Volume } from '../volume';
import type { P3, PlanData } from '../implant3d';
import type { Planner } from './ImplantPlan';
import type { Slices } from '../../../server/src/core/implant3d';
import { CANAL_RULE, CANAL_WIDE, CHEEK_RULE, MADE_JAW_CANAL, MADE_JAW_WIDTH, CURVE_POINTS, Curve, DEFAULTS, ESTIMATE, SLAB_NOTE, Section, WARN_NOTE, boneLevels, boneWidths, crestOnAxis, crossSection, curveFrame, fromSection, onCurve, panoramic, smoothCurve, suggestArch, toSection } from '../../../server/src/core/cbct2';

type TFn = (k: string) => string;
const COL = { curve: '#38BDF8', canal: '#FB923C', auto: '#FACC15', implant: '#2DD4BF', warn: '#FF6B6B', ok: '#A7F3D0', ref: '#E879F9', section: '#FFD166' };
const small = { color: '#8A949E', fontSize: 12, lineHeight: 1.5 } as const, box = { border: '1px solid #2B333B', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 } as const;
const warnBox = { ...small, color: '#FBBF24', border: '1px solid #5B4A1E', borderRadius: 8, padding: 8 } as const;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** The scan in the browser as the shared maths reads it. */
export const slicesOf = (v: Volume): Slices => ({ nx: v.nx, ny: v.ny, nz: v.nz, dx: v.dx, dy: v.dy, dz: v.dz, slice: (k) => (k < 0 || k >= v.nz ? null : v.data.subarray(k * v.nx * v.ny, (k + 1) * v.nx * v.ny)) });
/** The smooth curve of a plan, or null while fewer than 5 points are clicked. */
export const curveOf = (d: PlanData | null): Curve | null => { if (!d?.curve || d.curve.points.length < CURVE_POINTS.min) return null; try { return smoothCurve(d.curve.points); } catch { return null; } };

/** Paints grey values on a canvas, `perMm` canvas pixels for each mm; NaN (outside the scan) is black. */
function paint(c: HTMLCanvasElement, values: Float32Array, w: number, h: number, colMm: number, rowMm: number, perMm: number, win: { c: number; w: number }) {
  const raw = document.createElement('canvas'); raw.width = w; raw.height = h; const rx = raw.getContext('2d')!, img = rx.createImageData(w, h), lo = win.c - win.w / 2, k = 255 / Math.max(1e-6, win.w);
  for (let i = 0, j = 0; i < values.length; i++, j += 4) { const v = values[i]; let g = v === v ? (v - lo) * k : 0; g = g < 0 ? 0 : g > 255 ? 255 : g; img.data[j] = img.data[j + 1] = img.data[j + 2] = g; img.data[j + 3] = 255; }
  rx.putImageData(img, 0, 0); c.width = Math.max(1, Math.round(w * colMm * perMm)); c.height = Math.max(1, Math.round(h * rowMm * perMm)); const x = c.getContext('2d')!; x.imageSmoothingQuality = 'high'; x.drawImage(raw, 0, 0, c.width, c.height); return x;
}
const bar = (x: CanvasRenderingContext2D, perMm: number, h: number) => { x.strokeStyle = COL.section; x.lineWidth = 2; x.beginPath(); x.moveTo(8, h - 8); x.lineTo(8 + 5 * perMm, h - 8); x.stroke(); x.fillStyle = COL.section; x.font = '11px sans-serif'; x.fillText('5 mm', 8, h - 13); };

/** The bone thickness of every implant and reference line near a cross section, computed in the browser with the same rule as the server. */
function widthsNear(d: PlanData, c: Curve, s: Slices, bone: number, q: Section | null) {
  const levels = d.width_levels?.length ? d.width_levels : DEFAULTS.levels, warn = d.cheek_warn ?? DEFAULTS.cheekWarn, out: { kind: 'implant' | 'ref'; i: number; top: P3; axis: P3; radius: number; rows: ReturnType<typeof boneWidths>['rows']; b: P3 }[] = [];
  d.implants.forEach((im, i) => { const top = crestOnAxis(im.entry, im.tip, im.crest), axis: P3 = [im.tip[0] - im.entry[0], im.tip[1] - im.entry[1], im.tip[2] - im.entry[2]]; if (q && Math.abs(toSection(q, top).off) > 3) return;
    try { const f = curveFrame(c, onCurve(c, top).mm), w = boneWidths(s, top, axis, im.diameter / 2, f.cheek, bone, levels, warn); out.push({ kind: 'implant', i, top, axis, radius: im.diameter / 2, rows: w.rows, b: w.cheek_dir }); } catch { /* an implant along the curve has no cheek side */ } });
  (d.refs ?? []).forEach((p, i) => { if (q && Math.abs(toSection(q, p).off) > 1) return; const f = curveFrame(c, onCurve(c, p).mm), w = boneWidths(s, p, [0, 0, -1], 0, f.cheek, bone, levels, warn); out.push({ kind: 'ref', i, top: p, axis: [0, 0, -1], radius: 0, rows: w.rows, b: w.cheek_dir }); });
  return out;
}

/** Draws one cross section with the implants, canals, reference lines and bone thickness that lie in it. */
function paintSection(cv: HTMLCanvasElement, q: Section, d: PlanData, c: Curve, s: Slices, bone: number, win: { c: number; w: number }, perMm: number, sel: number, tr: TFn) {
  const x = paint(cv, q.values, q.width, q.height, q.colMm, q.rowMm, perMm, win), at = (p: P3) => { const t = toSection(q, p); return { x: (t.col + 0.5) * q.colMm * perMm, y: (t.row + 0.5) * q.rowMm * perMm, off: t.off }; };
  x.font = '12px sans-serif'; x.fillStyle = '#E6EAEE'; x.textAlign = 'left'; x.fillText(tr('Tongue side'), 6, 14); x.textAlign = 'right'; x.fillText(tr('Cheek side'), cv.width - 6, 14); x.textAlign = 'left';
  x.strokeStyle = 'rgba(56,189,248,0.6)'; x.setLineDash([4, 4]); x.beginPath(); x.moveTo(cv.width / 2, 0); x.lineTo(cv.width / 2, cv.height); x.stroke(); x.setLineDash([]);
  d.implants.forEach((im, i) => { const a = at(im.entry), b = at(im.tip); if (Math.abs(a.off) > im.diameter / 2 + 1 && Math.abs(b.off) > im.diameter / 2 + 1) return; x.strokeStyle = i === sel ? COL.implant : '#9CA3AF'; x.lineWidth = Math.max(1, im.diameter * perMm); x.globalAlpha = 0.35; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); x.globalAlpha = 1; x.lineWidth = 1.5; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); });
  for (const cn of d.canals) { for (let n = 0; n + 1 < cn.points.length; n++) { const a = at(cn.points[n]), b = at(cn.points[n + 1]); if (a.off === b.off || Math.sign(a.off) === Math.sign(b.off)) continue; const f = a.off / (a.off - b.off); x.strokeStyle = cn.auto && !cn.accepted ? COL.auto : COL.canal; x.setLineDash(cn.auto && !cn.accepted ? [3, 3] : []); x.lineWidth = 1.5; x.beginPath(); x.arc(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, Math.max(3, (cn.diameter / 2) * perMm), 0, 7); x.stroke(); x.setLineDash([]); } }
  for (const w of widthsNear(d, c, s, bone, q)) {
    if (w.kind === 'ref') { const t = at(w.top), e = at([w.top[0], w.top[1], w.top[2] - 10]); x.strokeStyle = COL.ref; x.lineWidth = 1.5; x.beginPath(); x.moveTo(t.x, t.y); x.lineTo(e.x, e.y); x.stroke(); }
    else { const t = at(w.top); x.fillStyle = COL.ref; x.beginPath(); x.arc(t.x, t.y, 3, 0, 7); x.fill(); }
    const u = Math.hypot(w.axis[0], w.axis[1], w.axis[2]) || 1, ax: P3 = [w.axis[0] / u, w.axis[1] / u, w.axis[2] / u];
    for (const r of w.rows) { const c0: P3 = [w.top[0] + ax[0] * r.level_mm, w.top[1] + ax[1] * r.level_mm, w.top[2] + ax[2] * r.level_mm];
      for (const [mm, sign] of [[r.cheek_mm, 1], [r.tongue_mm, -1]] as [number | null, number][]) { if (mm === null) continue; const from: P3 = [c0[0] + w.b[0] * sign * w.radius, c0[1] + w.b[1] * sign * w.radius, c0[2] + w.b[2] * sign * w.radius], to: P3 = [from[0] + w.b[0] * sign * mm, from[1] + w.b[1] * sign * mm, from[2] + w.b[2] * sign * mm], p0 = at(from), p1 = at(to);
        x.strokeStyle = sign > 0 && r.cheek_warn ? COL.warn : COL.ok; x.lineWidth = 2; x.beginPath(); x.moveTo(p0.x, p0.y); x.lineTo(p1.x, p1.y); x.stroke(); x.fillStyle = x.strokeStyle; x.font = '11px sans-serif'; x.textAlign = sign > 0 ? 'left' : 'right'; x.fillText(mm.toFixed(1), p1.x + sign * 4, p1.y + 4); x.textAlign = 'left'; } } }
  bar(x, perMm, cv.height); x.fillStyle = COL.section; x.font = '12px sans-serif'; x.textAlign = 'right'; x.fillText(`${r1(q.mm)} mm`, cv.width - 6, cv.height - 8); x.textAlign = 'left';
}

/** One cross section on a canvas. A click marks the crest when `onPick` is given. */
function SectionView({ vol, s, c, d, mm, win, bone, perMm, sel, tr, onPick, label }: { vol: Volume; s: Slices; c: Curve; d: PlanData; mm: number; win: { c: number; w: number }; bone: number; perMm: number; sel: number; tr: TFn; onPick?: (p: P3, off: number) => void; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null), q = useMemo(() => crossSection(s, c, mm), [s, c, mm, vol]);
  useEffect(() => { if (ref.current) paintSection(ref.current, q, d, c, s, bone, win, perMm, sel, tr); }, [q, d, win, bone, perMm, sel]);
  return <canvas ref={ref} data-cbct={label} aria-label={tr('Cross section')} style={{ display: 'block', background: '#000', borderRadius: 6, cursor: onPick ? 'crosshair' : 'default', maxWidth: '100%' }}
    onClick={(e) => { if (!onPick || !ref.current) return; const r = ref.current.getBoundingClientRect(), k = ref.current.width / r.width, px = (e.clientX - r.left) * k, py = (e.clientY - r.top) * k; onPick(fromSection(q, px / (q.colMm * perMm) - 0.5, py / (q.rowMm * perMm) - 0.5), 0); }} />;
}

/** The panoramic picture with the section places, canals and implants drawn on it. */
function PanoView({ s, c, d, slab, win, marks, tr, onPick }: { s: Slices; c: Curve; d: PlanData; slab: number; win: { c: number; w: number }; marks: number[]; tr: TFn; onPick: (mm: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), pic = useMemo(() => panoramic(s, c, slab), [s, c, slab]), perMm = Math.min(6, 860 / Math.max(1, c.length));
  useEffect(() => { const cv = ref.current; if (!cv) return; const x = paint(cv, pic.values, pic.width, pic.height, pic.colMm, pic.rowMm, perMm, win), top = (s.nz - 1) * s.dz, P = (p: P3) => ({ x: onCurve(c, p).mm * perMm, y: (top - p[2] + s.dz / 2) * perMm });
    for (const cn of d.canals) { if (cn.points.length < 2) continue; x.strokeStyle = cn.auto && !cn.accepted ? COL.auto : COL.canal; x.setLineDash(cn.auto && !cn.accepted ? [5, 4] : []); x.lineWidth = 2; x.beginPath(); cn.points.forEach((p, n) => { const q = P(p); if (n) x.lineTo(q.x, q.y); else x.moveTo(q.x, q.y); }); x.stroke(); x.setLineDash([]); }
    d.implants.forEach((im) => { const a = P(im.entry), b = P(im.tip); x.strokeStyle = COL.implant; x.lineWidth = Math.max(2, im.diameter * perMm * 0.8); x.globalAlpha = 0.5; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); x.globalAlpha = 1; });
    for (const mm of marks) { x.strokeStyle = COL.section; x.lineWidth = 1.5; x.beginPath(); x.moveTo(mm * perMm, 0); x.lineTo(mm * perMm, cv.height); x.stroke(); x.fillStyle = COL.section; x.font = '11px sans-serif'; x.fillText(`${r1(mm)} mm`, mm * perMm + 3, 12); }
    bar(x, perMm, cv.height); }, [pic, d, win, marks, perMm]);
  return <canvas ref={ref} data-cbct="pano" aria-label={tr('Panoramic picture from the curve')} style={{ display: 'block', background: '#000', borderRadius: 6, maxWidth: '100%', cursor: 'pointer' }}
    onClick={(e) => { const cv = ref.current; if (!cv) return; const r = cv.getBoundingClientRect(); onPick(Math.max(0, Math.min(c.length, ((e.clientX - r.left) * (cv.width / r.width)) / perMm))); }} />;
}

/** Section 5 of the implant panel: the curve, the bone thickness settings, the canal search, and the button that opens the panoramic view. */
export default function CbctTools({ p, vol, win, studyId, tr, canManage }: { p: Planner; vol: Volume; win: { c: number; w: number }; studyId: string; tr: TFn; canManage: boolean }) {
  const d = p.data!, s = useMemo(() => slicesOf(vol), [vol]), c = useMemo(() => curveOf(d), [d.curve]);
  const [rule, setRule] = useState<{ soft: number; bone: number } | null>(null), [segBone, setSegBone] = useState<number | null>(null), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [found, setFound] = useState<any>(null);
  const [levelsText, setLevelsText] = useState((d.width_levels ?? DEFAULTS.levels).join(', '));
  useEffect(() => { (async () => { try { const seg = await api<any>(`/api/studies/${studyId}/segmentation`); if (seg?.result?.levels?.bone !== undefined) setSegBone(Number(seg.result.levels.bone)); } catch { /* no segmentation: the rule is used */ } })(); }, [studyId]);
  useEffect(() => { const id = setTimeout(() => setRule(boneLevels(vol.data)), 30); return () => clearTimeout(id); }, [vol]);
  useEffect(() => { setLevelsText((d.width_levels ?? DEFAULTS.levels).join(', ')); }, [d.width_levels]);
  const bone = d.levels?.bone ?? segBone ?? rule?.bone ?? null, boneBy = d.levels?.bone !== undefined ? 'typed by the dentist' : segBone !== null ? 'from the segmentation' : 'by the segmentation rule';
  const pts = d.curve?.points ?? [], setCurve = (points: P3[], suggested = false) => p.change((dd) => ({ ...dd, curve: { points, slab: dd.curve?.slab ?? DEFAULTS.slab, ...(suggested ? { suggested: true } : {}) } as PlanData['curve'] }));
  const suggest = () => { setErr(''); if (bone === null) return; try { setCurve(suggestArch(s, p.seen.current.axial * vol.dz, bone), true); p.setTool('move'); } catch (e: any) { setErr(e.message); } };
  const search = async () => { if (!c) return; setBusy(true); setErr(''); setFound(null);
    try { const r = await api<any>('/api/cad/canal', { method: 'POST', body: { study_id: studyId, curve: { points: d.curve!.points }, foramina: d.foramina?.length ? d.foramina : undefined, levels: bone !== null && rule ? { bone, soft: Math.min(rule.soft, bone - 1) } : undefined } }); setFound(r);
      p.change((dd) => ({ ...dd, canals: [...dd.canals.filter((x) => !(x.auto && !x.accepted)), ...r.canals.map((k: any) => ({ side: k.side, diameter: k.diameter, points: k.points, auto: true, accepted: false, confidence: k.confidence }))] }));
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const autos = d.canals.map((x, i) => ({ x, i })).filter((a) => a.x.auto), num = (v: any, on: (n: number) => void, w = 58, step = 0.5, act?: string) => <input className="input num" data-cbct={act} type="number" step={step} style={{ width: w }} value={v} disabled={!canManage} onChange={(e) => { const n = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(n)) on(n); }} />;
  const toolBtn = (k: 'curve' | 'foramen', label: string) => <button className="vbtn wide" data-cbct={`tool-${k}`} aria-pressed={p.tool === k} disabled={!canManage} onClick={() => p.setTool(p.tool === k ? 'move' : k)}>{tr(label)}</button>;
  return <div style={box} data-cbct="tools">
    <b style={{ fontSize: 13 }}>5. {tr('Panoramic curve, bone thickness and canal search')}</b>
    <div style={warnBox} data-cbct="estimate">{tr(ESTIMATE)}</div>
    <div style={small}>{tr('Arch curve')}: <b data-cbct="curve-count">{pts.length}</b> {tr('points')}{d.curve?.suggested ? ` · ${tr('suggested by the rule, correct it if it misses the arch')}` : ''}</div>
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{toolBtn('curve', 'Click the arch curve')}<button className="vbtn wide" data-cbct="suggest" disabled={!canManage || bone === null} onClick={suggest}>{tr('Suggest the arch')}</button>
      {canManage && pts.length > 0 && <><button className="vbtn" onClick={() => setCurve(pts.slice(0, -1))}>{tr('Undo last point')}</button><button className="vbtn danger" data-cbct="curve-clear" onClick={() => p.change((dd) => ({ ...dd, curve: undefined }))}>{tr('Clear')}</button></>}</div>
    {p.tool === 'curve' && <div style={{ ...small, color: '#A7F3D0' }} data-cbct="curve-hint">{tr('Click 5 to 15 points along the middle of the arch on the axial view, from one end to the other.')}</div>}
    <div style={small}>{tr('Suggest the arch: the largest piece of bone on the axial slice shown, with points in the middle of it. A suggestion by a rule, not a finding.')}</div>
    <label style={small}>{tr('Slab thickness (mm)')} {num(d.curve?.slab ?? DEFAULTS.slab, (n) => p.change((dd) => ({ ...dd, curve: { points: dd.curve?.points ?? [], slab: Math.max(0, Math.min(40, n)) } })), 58, 1, 'slab')}</label>
    <div style={small}>{tr(SLAB_NOTE)}</div>
    <button className="vbtn wide run" data-cbct="open-pano" disabled={!c} onClick={() => setOpen(true)}>{tr('Open the panoramic view')}</button>
    {!c && <div style={small}>{tr('Click at least 5 points of the arch curve first.')}</div>}
    <b style={{ fontSize: 13, marginTop: 4 }}>{tr('Bone thickness on the cheek and tongue sides')}</b>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
      <label style={small}>{tr('Depths below the crest (mm)')}<br /><input className="input" data-cbct="levels" style={{ width: 110 }} value={levelsText} disabled={!canManage} onChange={(e) => setLevelsText(e.target.value)} onBlur={() => { const v = levelsText.split(/[,\s،]+/).filter(Boolean).map(Number); if (v.length && v.length <= 8 && v.every((n) => Number.isFinite(n) && n >= 0 && n <= 20)) p.change((dd) => ({ ...dd, width_levels: [...new Set(v)].sort((a, b) => a - b) })); else setLevelsText((d.width_levels ?? DEFAULTS.levels).join(', ')); }} /></label>
      <label style={small}>{tr('Warn under (mm, cheek side)')}<br />{num(d.cheek_warn ?? DEFAULTS.cheekWarn, (n) => p.change((dd) => ({ ...dd, cheek_warn: n })), 58, 0.1, 'warn')}</label>
      <label style={small}>{tr('Bone level')}<br />{num(bone === null ? '' : Math.round(bone), (n) => p.change((dd) => ({ ...dd, levels: { bone: n, by: 'hand' } })), 70, 10, 'bone')}</label>
      {d.levels?.bone !== undefined && canManage && <button className="vbtn" onClick={() => p.change((dd) => ({ ...dd, levels: undefined }))}>{tr('Back to the automatic level')}</button>}</div>
    <div style={small} data-cbct="bone-by">{tr('Bone level')}: {bone === null ? tr('working it out') : Math.round(bone)} ({tr(boneBy)}). {tr('The scan counts as bone at or above this grey value. The rule expects air, soft tissue, bone and teeth in the scan; on a scan without one of them, type the level.')}</div>
    <div style={small}>{tr(CHEEK_RULE)} {tr(WARN_NOTE)} {tr('The levels start at the crest mark of each implant (mark it on a cross section), or at its entry point when no crest is marked.')}</div>
    <b style={{ fontSize: 13, marginTop: 4 }}>{tr('Nerve canal: automatic attempt')}</b>
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{toolBtn('foramen', 'Mark the two foramina (optional)')}{(d.foramina?.length ?? 0) > 0 && canManage && <button className="vbtn danger" onClick={() => p.change((dd) => ({ ...dd, foramina: [] }))}>{tr('Clear')}</button>}
      <button className="vbtn wide run" data-cbct="find-canal" disabled={!c || busy || !canManage} onClick={() => void search()}>{tr(busy ? 'Searching' : 'Find the canal automatically')}</button></div>
    <div style={small}>{tr('Foramen marks')}: {d.foramina?.length ?? 0} / 2. {tr('Mark one near the mental foramen and one near the mandibular foramen, or none: then each half of the curve is searched.')}</div>
    {p.tool === 'foramen' && <div style={{ ...small, color: '#A7F3D0' }}>{tr('Click near the foramen on any view. Two marks at most.')}</div>}
    {found && !found.found && <div style={warnBox} data-cbct="not-found">{tr(found.message)}</div>}
    {autos.map(({ x, i }) => { const mean = x.confidence?.length ? x.confidence.reduce((a, b) => a + b, 0) / x.confidence.length : 0;
      return <div key={i} data-cbct="auto-canal" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 13 }}>
        <span style={{ width: 10, height: 10, borderRadius: 5, background: x.accepted ? COL.canal : COL.auto }} />
        <span>{tr('Canal')} {x.side}: {x.points.length} {tr('points')} · {tr('mean score')} {mean.toFixed(2)}{x.diameter ? <> · {tr('width')} {x.diameter} mm <span style={small} data-cbct="canal-wide">({tr(CANAL_WIDE)})</span></> : null} <span style={small} data-cbct="canal-made">({tr(MADE_JAW_CANAL)})</span> · <b style={{ color: x.accepted ? COL.ok : COL.auto }} data-cbct="auto-state">{tr(x.accepted ? 'automatic, accepted by the dentist' : 'automatic, check it')}</b></span>
        {canManage && !x.accepted && <button className="vbtn" data-cbct="accept" onClick={() => p.change((dd) => ({ ...dd, canals: dd.canals.map((q, n) => (n === i ? { ...q, accepted: true } : q)) }))}>{tr('Accept')}</button>}
        {canManage && <button className="vbtn" data-cbct="edit-canal" title={tr('It becomes your own canal: add or remove points with the trace tool of its side.')} onClick={() => p.change((dd) => ({ ...dd, canals: dd.canals.map((q, n) => (n === i ? { side: q.side, diameter: q.diameter, points: q.points } : q)) }))}>{tr('Edit by hand')}</button>}
        {canManage && <button className="vbtn danger" onClick={() => p.change((dd) => ({ ...dd, canals: dd.canals.filter((_, n) => n !== i) }))}>{tr('Remove this canal')}</button>}</div>; })}
    {autos.some((a) => !a.x.accepted) && <div style={warnBox} data-cbct="auto-note">{tr('An automatic canal is not used for distances until the dentist accepts it.')} {tr('Look at it on the panoramic view and the cross sections first.')}</div>}
    <div style={small}>{tr(CANAL_RULE)}</div>
    {err && <div style={{ ...small, color: '#FF9A8F' }} data-cbct="error">{tr(err)}</div>}
    {open && c && <PanoDialog p={p} vol={vol} s={s} c={c} win={win} bone={bone ?? rule?.bone ?? 0} tr={tr} canManage={canManage} onClose={() => setOpen(false)} />}
  </div>;
}

/** The panoramic view: the picture from the curve, the cross section chosen on it (click to mark the crest), the sections kept for comparison, and the bone thickness table. */
function PanoDialog({ p, vol, s, c, win, bone, tr, canManage, onClose }: { p: Planner; vol: Volume; s: Slices; c: Curve; win: { c: number; w: number }; bone: number; tr: TFn; canManage: boolean; onClose: () => void }) {
  const d = p.data!, first = d.implants[p.sel] ? onCurve(c, d.implants[p.sel].entry).mm : c.length / 2;
  const [mm, setMm] = useState(Math.round(first * 2) / 2), [kept, setKept] = useState<number[]>([]), [crest, setCrest] = useState(false), slab = d.curve?.slab ?? DEFAULTS.slab;
  const top = (vol.nz - 1) * vol.dz, perMm = Math.min(10, 520 / Math.max(top, 2 * DEFAULTS.crossHalf)), rows = widthsNear(d, c, s, bone, null);
  const pick = (pt: P3) => { if (!crest || !canManage) return; const im = d.implants[p.sel], q = crossSection(s, c, mm);
    if (im && Math.abs(toSection(q, crestOnAxis(im.entry, im.tip, null)).off) <= 3) p.change((dd) => ({ ...dd, implants: dd.implants.map((x, n) => (n === p.sel ? { ...x, crest: pt.map((v) => Math.round(v * 100) / 100) as P3 } : x)) }));
    else if ((d.refs?.length ?? 0) < 8) p.change((dd) => ({ ...dd, refs: [...(dd.refs ?? []), pt.map((v) => Math.round(v * 100) / 100) as P3] })); };
  return <div className="viewer" role="dialog" aria-label={tr('Panoramic view')} style={{ zIndex: 90 }} data-cbct="dialog" dir={document.documentElement.lang === 'ar' ? 'rtl' : 'ltr'}>
    <div className="vbar"><b>{tr('Panoramic view')}</b><span className="vsub" data-cbct="dialog-estimate">{tr(ESTIMATE)}</span><span className="grow" /><button className="vbtn wide" data-cbct="close" onClick={onClose}>{tr('Close')} ✕</button></div>
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 12, display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: '1 1 600px', minWidth: 0 }}>
        <PanoView s={s} c={c} d={d} slab={slab} win={win} marks={[mm, ...kept]} tr={tr} onPick={(v) => setMm(Math.round(v * 2) / 2)} />
        <div style={small}>{tr('Panoramic picture from the curve')}: {`${r1(c.length)} mm`} · {tr('slab')} {`${slab} mm`}. {tr(SLAB_NOTE)} {tr('Click the picture to choose a cross section.')}</div>
        <label className="vslider" style={{ fontSize: 13 }}>{tr('Cross section at')} <b data-cbct="at">{r1(mm)}</b> {tr('mm from the start of the curve')}<input type="range" dir="ltr" data-cbct="slider" min={0} max={Math.floor(c.length * 2) / 2} step={0.5} value={mm} onChange={(e) => setMm(Number(e.target.value))} /></label>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><button className="vbtn wide" data-cbct="keep" disabled={kept.length >= 4 || kept.includes(mm)} onClick={() => setKept([...kept, mm].sort((a, b) => a - b))}>{tr('Keep this cross section')}</button>
          {kept.length > 0 && <button className="vbtn" onClick={() => setKept([])}>{tr('Clear the kept sections')}</button>}</div>
        {kept.length > 0 && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{kept.map((k) => <figure key={k} style={{ margin: 0 }}><SectionView vol={vol} s={s} c={c} d={d} mm={k} win={win} bone={bone} perMm={perMm / 2} sel={p.sel} tr={tr} label="kept" /><figcaption style={small}>{r1(k)} mm <button className="vbtn" aria-label={tr('Remove this cross section')} title={tr('Remove this cross section')} onClick={() => setKept(kept.filter((x) => x !== k))}>✕</button></figcaption></figure>)}</div>}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: '0 1 auto', maxWidth: 560 }}>
        <SectionView vol={vol} s={s} c={c} d={d} mm={mm} win={win} bone={bone} perMm={perMm} sel={p.sel} tr={tr} label="section" onPick={(pt) => pick(pt)} />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><button className="vbtn wide" data-cbct="tool-crest" aria-pressed={crest} disabled={!canManage} onClick={() => setCrest(!crest)}>{tr('Mark the crest')}</button>
          {(d.refs?.length ?? 0) > 0 && canManage && <button className="vbtn danger" onClick={() => p.change((dd) => ({ ...dd, refs: [] }))}>{tr('Remove the reference lines')}</button>}</div>
        {crest && <div style={{ ...small, color: '#A7F3D0' }}>{tr('Click the top of the bone on the cross section. Near the chosen implant it sets that implant\'s crest; elsewhere it places a vertical reference line.')}</div>}
        <div style={small}>{tr(CHEEK_RULE)} {tr('Green lines: bone on each side at each depth. Red: under the warning level on the cheek side.')}</div>
        <table data-cbct="widths" style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}><thead><tr><th style={{ textAlign: 'start' }}>{tr('Where')}</th><th>{tr('Depth (mm)')}</th><th>{tr('Cheek side (mm)')}</th><th>{tr('Tongue side (mm)')}</th><th>{tr('How far off')}</th></tr></thead>
          <tbody>{rows.flatMap((w) => w.rows.map((r) => <tr key={`${w.kind}${w.i}-${r.level_mm}`} style={{ color: r.cheek_warn ? COL.warn : '#E6EAEE' }}><td>{w.kind === 'implant' ? `${tr('Implant')} ${d.implants[w.i].tooth || w.i + 1}` : `${tr('Reference line')} ${w.i + 1}`}</td><td style={{ textAlign: 'center' }}>{r.level_mm}</td><td style={{ textAlign: 'center' }}>{r.cheek_mm ?? tr(r.why ?? '')}</td><td style={{ textAlign: 'center' }}>{r.tongue_mm ?? tr(r.why ?? '')}</td><td style={{ ...small, textAlign: 'center' }} data-cbct="width-made">{tr(MADE_JAW_WIDTH)}</td></tr>))}</tbody></table>
        {!rows.length && <div style={small}>{tr('Place an implant or a reference line to see the bone thickness.')}</div>}
        <div style={small}>{tr('Bone level')}: {Math.round(bone)}. {tr(WARN_NOTE)}</div>
      </div>
    </div>
  </div>;
}
