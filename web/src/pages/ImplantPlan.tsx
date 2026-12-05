import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import CbctTools, { curveOf } from './CbctPano';
import { ESTIMATE, CHEEK_RULE, WARN_NOTE, MADE_JAW_CANAL, MADE_JAW_WIDTH } from '../../../server/src/core/cbct2';
import { createPortal } from 'react-dom';
import { api, useApp } from '../lib';
import { ar_impl } from '../ar_impl';
import type { Volume } from '../volume';
import { CANAL_DIAMETER, CUT, Frame, MARGINS, P3, PlanCanal, PlanData, PlanImplant, View, add, crossings, cutAlong, cylinderTriangles, depthOf, implantOutline, len, mul, round2, stlOf, sub, toPicture, tubeTriangles, unit } from '../implant3d';

const Viewer3D = lazy(() => import('./Viewer3D'));
type TFn = (k: string) => string;
export type Tool = 'move' | 'place' | 'canal-A' | 'canal-B' | 'sinus' | 'root' | 'curve' | 'foramen';
/** Words of this panel in Arabic come from their own file, so they are found whether or not the main dictionary has them. */
export const implT = (t: TFn): TFn => (k) => (document.documentElement.lang === 'ar' && ar_impl[k]) || t(k);
const COLOR = { curve: '#38BDF8', auto: '#FACC15', foramen: '#E879F9', canal: '#FB923C', sinus: '#A78BFA', root: '#F472B6', implant: '#2DD4BF', other: '#9CA3AF', entry: '#34D399', tip: '#F87171' };
const KIND: Record<string, string> = { nerve: 'Nerve canal', sinus: 'Sinus floor', root: 'Neighbouring root', implant: 'Another implant' };
const HONEST = 'Planning aid. Distances depend on the dentist\'s marks and on the scan\'s accuracy. Not a surgical guide. Not a diagnosis.';
const blank = (studyId: string, v: Volume): PlanData => ({ cbct: { study_id: studyId, voxel_mm: [v.dx, v.dy, v.dz], size: [v.nx, v.ny, v.nz] }, implants: [], canals: [], marks: [], margins: { ...MARGINS } });
const tidy = (d: any, studyId: string, v: Volume): PlanData => ({ ...blank(studyId, v), ...d, cbct: { ...blank(studyId, v).cbct, ...(d?.cbct ?? {}) }, implants: d?.implants ?? [], canals: d?.canals ?? [], marks: d?.marks ?? [], margins: { ...MARGINS, ...(d?.margins ?? {}) } });

/** The state of one implant plan on a CBCT scan, shared by the three slice views and the panel. */
export function useImplantPlan(vol: Volume | null, studyId?: string, readOnly = false) {
  const [open, setOpen] = useState(false), [data, setData] = useState<PlanData | null>(null), [tool, setTool] = useState<Tool>('move'), [sel, setSel] = useState(0), [pending, setPending] = useState<P3 | null>(null);
  const [size, setSize] = useState({ diameter: 4.1, length: 10 }), [result, setResult] = useState<any>(null), [dirty, setDirty] = useState(false), seen = useRef({ axial: 0 });   // seen: the axial slice last drawn, for the suggested arch
  useEffect(() => { if (vol && studyId && !data) setData(blank(studyId, vol)); }, [vol, studyId]);
  const change = (fn: (d: PlanData) => PlanData) => { setData((d) => (d ? fn(d) : d)); setResult(null); setDirty(true); };
  /** A click on a slice view while a planning tool is chosen. `p` is the place in mm. */
  const click = (p0: P3) => {
    if (readOnly) return; const p = round2(p0);
    if (tool === 'place') { if (!pending) { setPending(p); return; } if (len(sub(p, pending)) < 0.3) return; const u = unit(sub(p, pending)), im: PlanImplant = { id: `i${Date.now().toString(36)}`, tooth: '', diameter: size.diameter, length: size.length, entry: pending, tip: round2(add(pending, mul(u, size.length))) }; const at = data?.implants.length ?? 0; change((d) => ({ ...d, implants: [...d.implants, im] })); setSel(at); setPending(null); setTool('move'); return; }
    if (tool === 'canal-A' || tool === 'canal-B') { const side = tool === 'canal-A' ? 'A' : 'B'; change((d) => (d.canals.some((c) => c.side === side && !c.auto) ? { ...d, canals: d.canals.map((c) => (c.side === side && !c.auto ? { ...c, points: [...c.points, p] } : c)) } : { ...d, canals: [...d.canals, { side, diameter: CANAL_DIAMETER, points: [p] }] })); return; }
    if (tool === 'curve') { change((d) => ((d.curve?.points.length ?? 0) >= 15 ? d : { ...d, curve: { points: [...(d.curve?.points ?? []), p], slab: d.curve?.slab ?? 10 } })); return; }
    if (tool === 'foramen') { change((d) => ({ ...d, foramina: [...(d.foramina ?? []), p].slice(-2) })); return; }
    if (tool === 'sinus') { change((d) => (d.marks.some((m) => m.kind === 'sinus') ? { ...d, marks: d.marks.map((m) => (m.kind === 'sinus' ? { ...m, points: [...m.points, p] } : m)) } : { ...d, marks: [...d.marks, { kind: 'sinus', points: [p] }] })); return; }
    if (tool === 'root') change((d) => { let last = -1; d.marks.forEach((m, i) => { if (m.kind === 'root') last = i; }); return last < 0 ? { ...d, marks: [...d.marks, { kind: 'root', points: [p] }] } : { ...d, marks: d.marks.map((m, i) => (i === last ? { ...m, points: [...m.points, p] } : m)) }; });
  };
  /** Dragging an end of an implant. The entry moves the whole implant; the tip turns it around the entry and keeps its length. */
  const drag = (i: number, end: 'entry' | 'tip', p: P3) => !readOnly && change((d) => ({ ...d, implants: d.implants.map((im, n) => { if (n !== i) return im; if (end === 'entry') { const by = sub(p, im.entry); return { ...im, entry: round2(p), tip: round2(add(im.tip, by)) }; } if (len(sub(p, im.entry)) < 0.3) return im; return { ...im, tip: round2(add(im.entry, mul(unit(sub(p, im.entry)), im.length))) }; }) }));
  const load = (row: any | null) => { if (!vol || !studyId) return; setData(row ? tidy(row.data, studyId, vol) : blank(studyId, vol)); setResult(row?.data?.result ?? null); setDirty(false); setSel(0); setPending(null); setTool('move'); };
  return { seen, open, setOpen, data, change, tool, setTool: (t: Tool) => { setPending(null); setTool(t); }, sel, setSel, pending, size, setSize, result, setResult, dirty, setDirty, click, drag, load };
}
export type Planner = ReturnType<typeof useImplantPlan>;

/** Draws the plan on one slice view: marks, implants (solid where the slice shown cuts them, dashed elsewhere) and the two ends to drag. */
export function drawPlan(x: CanvasRenderingContext2D, f: Frame, index: number, p: Planner, u: number) {
  const d = p.data; if (!d) return; const thick = f.view === 'axial' ? f.vol.dz : f.view === 'coronal' ? f.vol.dy : f.vol.dx;
  const chain = (pts: P3[], color: string, widthMm: number) => { if (!pts.length) return; const q = pts.map((pt) => toPicture(f, pt, index)); x.save(); x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = color; x.fillStyle = color; x.setLineDash([]);
    const path = () => { x.beginPath(); q.forEach((pt, i) => (i ? x.lineTo(pt.x, pt.y) : x.moveTo(pt.x, pt.y))); };
    if (widthMm > 0 && q.length > 1) { x.globalAlpha = 0.28; x.lineWidth = widthMm * f.px; path(); x.stroke(); }
    if (q.length > 1) { x.globalAlpha = 0.9; x.lineWidth = Math.max(0.5, 1.4 * u); path(); x.stroke(); }
    for (const pt of q) { x.globalAlpha = Math.abs(pt.off) <= thick ? 1 : 0.45; x.beginPath(); x.arc(pt.x, pt.y, (Math.abs(pt.off) <= thick ? 4 : 2.8) * u, 0, 7); x.fill(); } x.restore(); };
  const dots = (pts: P3[], color: string) => { x.save(); x.fillStyle = color; x.strokeStyle = '#0B0E11'; x.lineWidth = u; for (const pt0 of pts) { const pt = toPicture(f, pt0, index), near = Math.abs(pt.off) <= thick; x.globalAlpha = near ? 1 : 0.45; x.beginPath(); x.arc(pt.x, pt.y, (near ? 4.5 : 3) * u, 0, 7); x.fill(); x.stroke(); } x.restore(); };
  if (f.view === 'axial') p.seen.current.axial = index;
  for (const c of d.canals) { if (c.auto && !c.accepted) { x.save(); x.setLineDash([5 * u, 4 * u]); chain(c.points, COLOR.auto, 0); x.restore(); } else chain(c.points, COLOR.canal, c.diameter); }
  if (d.curve?.points.length) { const cv = curveOf(d); if (cv && f.view === 'axial') { x.save(); x.strokeStyle = COLOR.curve; x.lineWidth = Math.max(0.6, 1.6 * u); x.beginPath(); cv.at.forEach((q, n) => { const pt = toPicture(f, [q[0], q[1], cv.z], index); if (n) x.lineTo(pt.x, pt.y); else x.moveTo(pt.x, pt.y); }); x.stroke(); x.restore(); }
    if (cv) dots(d.curve.points, COLOR.curve); else chain(d.curve.points, COLOR.curve, 0); }
  if (d.foramina?.length) dots(d.foramina, COLOR.foramen);
  for (const m of d.marks) chain(m.points, m.kind === 'sinus' ? COLOR.sinus : COLOR.root, 0);
  d.implants.forEach((im, i) => { const o = implantOutline(f, im, index), color = i === p.sel ? COLOR.implant : COLOR.other; x.save(); x.strokeStyle = color; x.lineWidth = Math.max(0.6, 1.8 * u); x.setLineDash(o.cut ? [] : [6 * u, 4 * u]);
    x.beginPath(); for (const s of o.sides) { x.moveTo(s[0], s[1]); x.lineTo(s[2], s[3]); } x.stroke();
    for (const e of [o.a, o.b]) { x.beginPath(); x.ellipse(e.x, e.y, Math.max(0.5, o.R), Math.max(0.5, o.minor), o.angle + Math.PI / 2, 0, 7); if (o.cut) { x.globalAlpha = 0.18; x.fillStyle = color; x.fill(); x.globalAlpha = 1; } x.stroke(); }
    x.setLineDash([]); x.fillStyle = COLOR.entry; x.beginPath(); x.arc(o.a.x, o.a.y, 5 * u, 0, 7); x.fill(); x.fillStyle = COLOR.tip; x.beginPath(); x.arc(o.b.x, o.b.y, 5 * u, 0, 7); x.fill();
    if (im.tooth) { x.fillStyle = '#E6EAEE'; x.font = `600 ${13 * u}px sans-serif`; x.fillText(String(im.tooth), o.a.x + 8 * u, o.a.y - 7 * u); } x.restore(); });
  if (p.pending) { const q = toPicture(f, p.pending, index); x.save(); x.fillStyle = COLOR.entry; x.strokeStyle = '#fff'; x.lineWidth = u; x.beginPath(); x.arc(q.x, q.y, 5.5 * u, 0, 7); x.fill(); x.stroke(); x.restore(); }
}
/** Which end of which implant is under a picture place, if any. */
export function hitHandle(f: Frame, index: number, d: PlanData | null, pt: number[], tol: number): { i: number; end: 'entry' | 'tip'; depth: number } | null {
  if (!d) return null; let best: { i: number; end: 'entry' | 'tip'; depth: number } | null = null, bd = tol;
  d.implants.forEach((im, i) => { for (const end of ['tip', 'entry'] as const) { const q = toPicture(f, im[end], index), dist = Math.hypot(q.x - pt[0], q.y - pt[1]); if (dist <= bd) { bd = dist; best = { i, end, depth: depthOf(f.view, im[end]) }; } } });
  return best;
}

/** Paints the cut along an implant on a canvas, with the implant's outline and the places where marked chains pass through the cut. */
function paintCut(c: HTMLCanvasElement, vol: Volume, win: { c: number; w: number }, im: PlanImplant, deg: number, d: PlanData, zoom = 2) {
  const cut = cutAlong(vol, im, deg), raw = document.createElement('canvas'); raw.width = cut.width; raw.height = cut.height; const rx = raw.getContext('2d')!, img = rx.createImageData(cut.width, cut.height), lo = win.c - win.w / 2, k = 255 / Math.max(1e-6, win.w);
  for (let i = 0, j = 0; i < cut.values.length; i++, j += 4) { let g = (cut.values[i] - lo) * k; g = g < 0 ? 0 : g > 255 ? 255 : g; img.data[j] = img.data[j + 1] = img.data[j + 2] = g; img.data[j + 3] = 255; }
  rx.putImageData(img, 0, 0); c.width = cut.width * zoom; c.height = cut.height * zoom; const x = c.getContext('2d')!; x.imageSmoothingQuality = 'high'; x.drawImage(raw, 0, 0, c.width, c.height);
  const R = (im.diameter / 2) * cut.perMm * zoom, cx = cut.centre * zoom; x.strokeStyle = COLOR.implant; x.lineWidth = 1.5; x.strokeRect(cx - R, cut.entryRow * zoom, 2 * R, (cut.tipRow - cut.entryRow) * zoom);
  x.fillStyle = COLOR.entry; x.beginPath(); x.arc(cx, cut.entryRow * zoom, 3, 0, 7); x.fill(); x.fillStyle = COLOR.tip; x.beginPath(); x.arc(cx, cut.tipRow * zoom, 3, 0, 7); x.fill();
  const ring = (pts: number[][], color: string, rMm: number) => { x.strokeStyle = color; x.fillStyle = color; for (const p of pts) { x.beginPath(); x.arc(p[0] * zoom, p[1] * zoom, Math.max(2.5, rMm * cut.perMm * zoom), 0, 7); x.globalAlpha = 0.3; x.fill(); x.globalAlpha = 1; x.stroke(); } };
  for (const cn of d.canals) ring(crossings(cn.points, cut, im.entry), COLOR.canal, cn.diameter / 2); for (const m of d.marks) ring(crossings(m.points, cut, im.entry), m.kind === 'sinus' ? COLOR.sinus : COLOR.root, 0);
  // a 5 mm bar, so sizes can be read
  x.strokeStyle = '#FFD166'; x.lineWidth = 2; x.beginPath(); x.moveTo(8, c.height - 8); x.lineTo(8 + 5 * cut.perMm * zoom, c.height - 8); x.stroke(); x.fillStyle = '#FFD166'; x.font = '11px sans-serif'; x.fillText('5 mm', 8, c.height - 13);
}
function CutView({ vol, win, im, deg, d }: { vol: Volume; win: { c: number; w: number }; im: PlanImplant; deg: number; d: PlanData }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) paintCut(ref.current, vol, win, im, deg, d); }, [vol, win, im, deg, d]);
  return <canvas ref={ref} data-impl="cut" style={{ width: '100%', maxWidth: 2 * (2 * CUT.half / CUT.step + 1), borderRadius: 6, background: '#000', display: 'block', margin: '0 auto' }} />;
}
/** The grey values around one implant from the entry to the tip, as a small line chart. Steps with nothing to read leave a gap. */
function DensityChart({ rows, lo, hi, tr, light }: { rows: { at_mm: number; mean: number | null }[]; lo: number; hi: number; tr: TFn; light?: boolean }) {
  const W = 280, H = 78, L = 34, B = 16, max = rows[rows.length - 1]?.at_mm || 1, span = Math.max(1, hi - lo), X = (mm: number) => L + ((W - L - 6) * mm) / max, Y = (v: number) => 6 + (H - B - 6) * (1 - Math.max(0, Math.min(1, (v - lo) / span)));
  const parts: string[] = []; let run = ''; for (const r of rows) { if (r.mean === null) { if (run) parts.push(run); run = ''; continue; } run += `${run ? 'L' : 'M'}${X(r.at_mm).toFixed(1)} ${Y(r.mean).toFixed(1)} `; } if (run) parts.push(run);
  const ink = light ? '#111' : '#8A949E', line = light ? '#0F766E' : '#2DD4BF';
  return <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ maxWidth: W, display: 'block' }} role="img" aria-label={tr('Grey values around the implant, from the entry to the tip')} data-impl="density">
    <line x1={L} y1={6} x2={L} y2={H - B} stroke={ink} strokeWidth={0.6} /><line x1={L} y1={H - B} x2={W - 6} y2={H - B} stroke={ink} strokeWidth={0.6} />
    <text x={L - 3} y={11} fontSize={9} fill={ink} textAnchor="end">{Math.round(hi)}</text><text x={L - 3} y={H - B} fontSize={9} fill={ink} textAnchor="end">{Math.round(lo)}</text>
    <text x={L} y={H - 4} fontSize={9} fill={ink}>{tr('entry')}</text><text x={W - 6} y={H - 4} fontSize={9} fill={ink} textAnchor="end">{tr('tip')} · {max} mm</text>
    {parts.map((p, i) => <path key={i} d={p} fill="none" stroke={line} strokeWidth={1.6} />)}{rows.filter((r) => r.mean !== null).map((r) => <circle key={r.at_mm} cx={X(r.at_mm)} cy={Y(r.mean!)} r={1.8} fill={line} />)}
  </svg>;
}
const whoWith = (c: any, tr: TFn) => (c.kind === 'nerve' ? `${tr('Nerve canal')} ${c.with}${c.source === 'automatic, accepted' ? ` (${tr('automatic, accepted by the dentist')}; ${tr(MADE_JAW_CANAL)})` : c.source === 'dentist' ? ` (${tr('traced by the dentist')})` : ''}` : c.kind === 'implant' ? `${tr('Another implant')} (${c.with})` : `${tr(KIND[c.kind])} ${c.with}`);
/** Bone thickness at each depth, cheek and tongue side, with the warning in red. */
function WidthTable({ rows, tr, note, light }: { rows: any[]; tr: TFn; note?: string; light?: boolean }) {
  const cell = light ? { border: '1px solid #ccc', padding: '2px 6px' } : { padding: '2px 4px' };
  return <table data-impl="widths" style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse', marginTop: 4 }}><thead><tr><th style={{ ...cell, textAlign: 'start' }}>{tr('Depth (mm)')}</th><th style={cell}>{tr('Cheek side (mm)')}</th><th style={cell}>{tr('Tongue side (mm)')}</th><th style={cell}>{tr('How far off')}</th></tr></thead>
    <tbody>{rows.map((r) => <tr key={r.level_mm} style={{ color: r.cheek_warn ? (light ? '#b91c1c' : '#FF9A8F') : undefined }}><td style={cell}>{r.level_mm}</td><td style={{ ...cell, textAlign: 'center' }}>{r.cheek_mm ?? tr(r.why ?? '')}{r.cheek_warn ? ` · ${tr('thin')}` : ''}</td><td style={{ ...cell, textAlign: 'center' }}>{r.tongue_mm ?? tr(r.why ?? '')}</td><td style={{ ...cell, textAlign: 'center', fontSize: 11 }} data-impl="width-made">{tr(MADE_JAW_WIDTH)}</td></tr>)}</tbody>
    {note && <caption style={{ captionSide: 'bottom', textAlign: 'start', color: '#8A949E', fontSize: 11 }}>{note}</caption>}</table>;
}
/** One line that sums up a measured plan, kept with the design and shown in the designs list. */
function summaryOf(d: PlanData, r: any): string {
  if (!d.implants.length) return 'No implant placed';
  return d.implants.map((im, i) => { const res = r?.implants?.[i], worst = res?.checks?.length ? [...res.checks].sort((a: any, b: any) => a.distance_mm - a.margin_mm - (b.distance_mm - b.margin_mm))[0] : null;
    return `${im.tooth || i + 1}: ${im.diameter} x ${im.length} mm${res ? (worst ? `, ${worst.kind} ${worst.distance_mm} mm ${worst.ok ? 'ok' : 'under the margin'}` : ', nothing marked nearby') : ', not measured'}`; }).join('. ');
}

/**
 * The implant planning panel of the CBCT viewer. The dentist places implants and marks the nerve canal and other structures on the slices;
 * the server measures the distances and reads the grey values around each implant. Nothing here finds a structure or gives a diagnosis.
 */
export default function ImplantPanel({ p, vol, win, studyId, patientId, fileId, title, t, canManage, openPlanId }: { p: Planner; vol: Volume; win: { c: number; w: number }; studyId: string; patientId?: string; fileId?: string; title: string; t: TFn; canManage: boolean; openPlanId?: string }) {
  const tr = implT(t), { me, lookups, lang } = useApp(), d = p.data;
  const [plans, setPlans] = useState<any[]>([]), [planId, setPlanId] = useState(''), [name, setName] = useState(''), [meta, setMeta] = useState<any>(null), [lib, setLib] = useState<any[]>([]), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [saved, setSaved] = useState('');
  const [deg, setDeg] = useState(0), [three, setThree] = useState<null | { url: string; name: string; color: string; layers: { url: string; name: string; color: string }[]; made: string[] }>(null), [report, setReport] = useState<null | { shots: { view: string; src: string }[]; cuts: string[][]; at: Date }>(null), [reviewer, setReviewer] = useState(''), [note, setNote] = useState('');
  const refresh = async () => { try { const rows = await api<any[]>(`/api/studies/${studyId}/implant-plans`); setPlans(rows); return rows; } catch (e: any) { setErr(e.message); return []; } };
  useEffect(() => { (async () => { const rows = await refresh(); const first = openPlanId ? rows.find((r) => r.id === openPlanId) : null; if (first) pick(first); try { setLib((await api<any>('/api/r/implants?pageSize=100')).rows ?? []); } catch { /* the list of sizes is a help, typing the sizes still works */ } })(); }, [studyId]);
  const pick = (row: any | null) => { p.load(row); setPlanId(row?.id ?? ''); setName(row?.title ?? ''); setMeta(row); setSaved(''); setErr(''); };
  const body = () => ({ study_id: studyId, implants: d!.implants, canals: d!.canals, marks: d!.marks, margins: d!.margins, curve: d!.curve && d!.curve.points.length >= 5 ? d!.curve : undefined, refs: d!.refs, width_levels: d!.width_levels, cheek_warn: d!.cheek_warn, levels: d!.levels?.bone !== undefined ? { bone: d!.levels.bone } : undefined });
  const measure = async () => { if (!d) return null; setBusy(true); setErr(''); try { const r = await api('/api/cad/implant3d', { method: 'POST', body: body() }); p.setResult(r); return r; } catch (e: any) { setErr(e.message); return null; } finally { setBusy(false); } };
  const save = async () => { if (!d || !patientId) return false; setBusy(true); setErr(''); try { const data = { ...d, result: p.result ?? undefined }, payload = { title: name.trim() || 'Implant plan on CBCT', data, summary: summaryOf(d, p.result) };
    const row = planId ? await api(`/api/r/designs/${planId}`, { method: 'PATCH', body: payload }) : await api('/api/r/designs', { method: 'POST', body: { ...payload, patient_id: patientId, kind: 'implant', file_id: fileId } });
    const id = planId || row.id, rows = await refresh(), now = rows.find((r) => r.id === id); setPlanId(id); setMeta(now ?? null); if (!name.trim()) setName(payload.title); p.setDirty(false); setSaved(`${tr('Saved')} · ${tr('Version')} ${now?.version ?? 1}`); return true; } catch (e: any) { setErr(e.message); return false; } finally { setBusy(false); } };
  const im = d?.implants[p.sel] ?? null, res = p.result, small = { color: '#8A949E', fontSize: 12, lineHeight: 1.5 } as const, box = { border: '1px solid #2B333B', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 } as const, warnBox = { ...small, color: '#FBBF24', border: '1px solid #5B4A1E', borderRadius: 8, padding: 8 } as const;
  const num = (v: any, on: (n: number) => void, w = 58, step = 0.1, act?: string) => <input className="input num" data-impl={act} type="number" step={step} style={{ width: w, color: '#111', background: '#fff' }} value={v} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) on(n); }} />;
  const setIm = (i: number, patch: Partial<PlanImplant>) => p.change((dd) => ({ ...dd, implants: dd.implants.map((x, n) => { if (n !== i) return x; const y = { ...x, ...patch }; if (patch.length !== undefined && patch.length >= 4) y.tip = round2(add(y.entry, mul(unit(sub(x.tip, x.entry)), patch.length))); return y; }) }));
  const toolBtn = (k: Tool, label: string) => <button className="vbtn wide" data-impl={`tool-${k}`} aria-pressed={p.tool === k} disabled={!canManage} onClick={() => p.setTool(p.tool === k ? 'move' : k)}>{tr(label)}</button>;
  const canal = (side: string): PlanCanal | undefined => d?.canals.find((c) => c.side === side && !c.auto);
  const dropLast = (match: (i: number) => boolean, list: 'canals' | 'marks') => p.change((dd) => ({ ...dd, [list]: (dd[list] as any[]).map((c, i) => (match(i) ? { ...c, points: c.points.slice(0, -1) } : c)) }) as PlanData);
  const lastRoot = d ? d.marks.map((m, i) => (m.kind === 'root' ? i : -1)).filter((i) => i >= 0).pop() ?? -1 : -1, sinusAt = d ? d.marks.findIndex((m) => m.kind === 'sinus') : -1;
  const open3d = async () => { if (!d) return; setErr(''); const made: string[] = [], blob = (tris: number[]) => { const u = URL.createObjectURL(new Blob([stlOf(tris)], { type: 'model/stl' })); made.push(u); return u; }, layers: { url: string; name: string; color: string }[] = [];
    try { const seg = await api<any>(`/api/studies/${studyId}/segmentation`); for (const s of seg?.result?.structures ?? []) if (s.file_id) layers.push({ url: `/api/files/${s.file_id}`, name: tr(s.name), color: s.color }); } catch { /* no segmentation: the implants are shown alone */ }
    d.implants.forEach((x, i) => layers.push({ url: blob(cylinderTriangles(x.entry, x.tip, x.diameter / 2)), name: `${tr('Implant')} ${x.tooth || i + 1}`, color: COLOR.implant }));
    for (const c of d.canals) if (c.points.length) layers.push({ url: blob(tubeTriangles(c.points, c.diameter / 2)), name: `${tr('Nerve canal')} ${c.side}`, color: COLOR.canal });
    for (const m of d.marks) if (m.points.length) layers.push({ url: blob(tubeTriangles(m.points, 0.5)), name: tr(m.kind === 'sinus' ? 'Sinus floor' : 'Neighbouring root'), color: m.kind === 'sinus' ? COLOR.sinus : COLOR.root });
    if (!layers.length) { setErr('Place an implant first'); return; } setThree({ ...layers[0], layers: layers.slice(1), made }); };
  const close3d = () => { three?.made.forEach((u) => URL.revokeObjectURL(u)); setThree(null); };
  const openReport = async () => { if (!d || !d.implants.length) { setErr('Place an implant first'); return; } const r = res ?? (await measure()); if (!r) return;
    const shots = (['axial', 'coronal', 'sagittal'] as View[]).map((v) => { const c = document.querySelector<HTMLCanvasElement>(`canvas[data-view="${v}"]`); return { view: v, src: c ? c.toDataURL('image/jpeg', 0.85) : '' }; });
    const cuts = d.implants.map((x) => [0, 90].map((a) => { const c = document.createElement('canvas'); paintCut(c, vol, win, x, a, d); return c.toDataURL('image/jpeg', 0.85); })); setReport({ shots, cuts, at: new Date() }); };
  const status = meta?.status as string | undefined;
  if (!d) return null;
  return (
    <aside data-impl="panel" dir={document.documentElement.lang === 'ar' ? 'rtl' : 'ltr'} style={{ width: 350, flex: 'none', overflowY: 'auto', background: '#0F1418', borderInlineStart: '1px solid #20262C', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <style>{'[data-impl=panel] .input{color:#111;background:#fff}[data-impl=panel] .vbtn{height:auto;min-height:34px;white-space:normal;text-align:center}'}</style>
      <b>{tr('Implant planning on this scan')}</b>
      <div style={warnBox} data-impl="honest">{tr(HONEST)}</div>
      <div style={box}>
        <label style={small}>{tr('Plan')}<select className="input" data-impl="plans" style={{ display: 'block', width: '100%', marginTop: 4 }} value={planId} onChange={(e) => pick(plans.find((x) => x.id === e.target.value) ?? null)}><option value="">{tr('New plan')}</option>{plans.map((x) => <option key={x.id} value={x.id}>{x.title} · {tr('Version')} {x.version}</option>)}</select></label>
        <input className="input" data-impl="title" placeholder={tr('Name of the plan')} aria-label={tr('Name of the plan')} value={name} onChange={(e) => setName(e.target.value)} disabled={!canManage} />
        {status && <div style={small}>{tr('Status')}: <b data-impl="status">{t(status)}</b>{meta?.reviewer ? ` · ${tr('Consultant')}: ${meta.reviewer}` : ''}{meta?.review_note ? ` · ${meta.review_note}` : ''}</div>}
        {canManage ? <button className="vbtn wide run" data-impl="save" disabled={busy || !patientId} onClick={() => void save()}>{tr(planId ? 'Save as a new version' : 'Save the plan')}</button> : <div style={small}>{tr('Your account can look at implant plans but cannot change them.')}</div>}
        {saved && !p.dirty && <div style={{ ...small, color: '#A7F3D0' }} data-impl="saved">{saved}</div>}{p.dirty && planId && <div style={small}>{tr('Changes are not saved yet')}</div>}
      </div>
      <div style={box}>
        <b style={{ fontSize: 13 }}>1. {tr('Implants')}</b>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'end' }}>
          <label style={{ ...small, flex: '1 1 100%' }}>{tr('Size from the implant list')}<select className="input" data-impl="lib" style={{ display: 'block', width: '100%', marginTop: 4 }} value="" onChange={(e) => { const x = lib.find((l) => l.id === e.target.value); if (x) p.setSize({ diameter: Number(x.diameter), length: Number(x.length) }); }}><option value="">{tr('Choose a size')}</option>{lib.map((l) => <option key={l.id} value={l.id}>{l.brand} {l.line ?? ''} · {Number(l.diameter)} × {Number(l.length)} mm</option>)}</select></label>
          <label style={small}>{tr('Diameter (mm)')}<br />{num(p.size.diameter, (n) => p.setSize({ ...p.size, diameter: n }), 64, 0.1, 'new-diameter')}</label><label style={small}>{tr('Length (mm)')}<br />{num(p.size.length, (n) => p.setSize({ ...p.size, length: n }), 64, 0.5, 'new-length')}</label>
          {toolBtn('place', 'Place an implant')}
        </div>
        {p.tool === 'place' && <div style={{ ...small, color: '#A7F3D0' }} data-impl="place-hint">{tr(p.pending ? 'Now click where the tip should point. The length stays as chosen.' : 'Click the entry point on any of the three views.')}</div>}
        {d.implants.map((x, i) => <div key={x.id} data-impl="implant-row" style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', padding: 4, borderRadius: 6, background: i === p.sel ? '#14323A' : 'transparent' }}>
          <input type="radio" name="impl-sel" aria-label={`${tr('Implant')} ${i + 1}`} checked={i === p.sel} onChange={() => p.setSel(i)} />
          <label style={small}>{tr('Tooth')} <input className="input num" data-impl="tooth" style={{ width: 46, color: '#111', background: '#fff' }} value={x.tooth} disabled={!canManage} onChange={(e) => setIm(i, { tooth: e.target.value.slice(0, 4) })} /></label>
          {num(x.diameter, (n) => setIm(i, { diameter: n }), 54)}<span style={small}>×</span>{num(x.length, (n) => setIm(i, { length: n }), 54, 0.5)}<span style={small}>mm</span>
          {canManage && <button className="vbtn danger" aria-label={tr('Remove this implant')} title={tr('Remove this implant')} onClick={() => { p.change((dd) => ({ ...dd, implants: dd.implants.filter((_, n) => n !== i) })); p.setSel(0); }}>✕</button>}
        </div>)}
        {d.implants.length > 0 && <div style={small}>{tr('Drag the green end to move an implant, the red end to turn it. Solid outline: this slice cuts the implant. Dashed: the implant is in front of or behind this slice.')}</div>}
      </div>
      <div style={box}>
        <b style={{ fontSize: 13 }}>2. {tr('Marks made by the dentist')}</b>
        <div style={small} data-impl="marks-note">{tr('Click along the canal through the slices; the distances are only as good as these marks. An automatic attempt to find the canal is in section 5.')}</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{toolBtn('canal-A', 'Trace the canal, one side (A)')}{toolBtn('canal-B', 'Trace the canal, other side (B)')}{toolBtn('sinus', 'Mark the sinus floor')}{toolBtn('root', 'Mark a neighbouring root')}</div>
        {p.tool !== 'move' && p.tool !== 'place' && <div style={{ ...small, color: '#A7F3D0' }}>{tr('Each click adds a point on the slice shown. Scroll to the next slice and click again. Press the button again to stop.')}</div>}
        {(['A', 'B'] as const).map((side) => { const c = canal(side); return c ? <div key={side} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }} data-impl={`canal-${side}`}><span style={{ width: 10, height: 10, borderRadius: 5, background: COLOR.canal }} /><span style={{ fontSize: 13 }}>{tr('Canal')} {side}: {c.points.length} {tr('points')}</span>
          <label style={small}>{tr('width (mm)')} {num(c.diameter, (n) => p.change((dd) => ({ ...dd, canals: dd.canals.map((q) => (q.side === side && !q.auto ? { ...q, diameter: n } : q)) })), 52, 0.5)}</label>
          {canManage && <><button className="vbtn" onClick={() => dropLast((i) => d.canals[i].side === side && !d.canals[i].auto, 'canals')}>{tr('Undo last point')}</button><button className="vbtn danger" onClick={() => p.change((dd) => ({ ...dd, canals: dd.canals.filter((q) => !(q.side === side && !q.auto)) }))}>{tr('Clear')}</button></>}</div> : null; })}
        {d.canals.length > 0 && <div style={small}>{tr('The canal is taken as a tube 3 mm wide unless you change the width. This default is an assumption.')}</div>}
        {d.marks.map((m, i) => <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><span style={{ width: 10, height: 10, borderRadius: 5, background: m.kind === 'sinus' ? COLOR.sinus : COLOR.root }} /><span style={{ fontSize: 13 }}>{tr(m.kind === 'sinus' ? 'Sinus floor' : 'Neighbouring root')} {i + 1}: {m.points.length} {tr('points')}</span>
          {canManage && <><button className="vbtn" onClick={() => dropLast((n) => n === i, 'marks')}>{tr('Undo last point')}</button><button className="vbtn danger" onClick={() => p.change((dd) => ({ ...dd, marks: dd.marks.filter((_, n) => n !== i) }))}>{tr('Clear')}</button></>}</div>)}
        {canManage && lastRoot >= 0 && d.marks[lastRoot].points.length > 0 && <button className="vbtn wide" onClick={() => { p.change((dd) => ({ ...dd, marks: [...dd.marks, { kind: 'root', points: [] }] })); p.setTool('root'); }}>{tr('Start another root mark')}</button>}
        {sinusAt < 0 && lastRoot < 0 && !d.canals.length && <div style={small}>{tr('No structure is marked yet. Without marks only the distances between implants are measured.')}</div>}
      </div>
      <div style={box}>
        <b style={{ fontSize: 13 }}>3. {tr('Safety margins (mm)')}</b>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>{(['nerve', 'sinus', 'root', 'implant'] as const).map((k) => <label key={k} style={small}>{tr(KIND[k])}<br />{num(d.margins[k], (n) => p.change((dd) => ({ ...dd, margins: { ...dd.margins, [k]: n } })), 64, 0.5, `margin-${k}`)}</label>)}</div>
        <button className="vbtn wide run" data-impl="measure" disabled={busy || !d.implants.length} onClick={() => void measure()}>{tr(res ? 'Measure again' : 'Measure the distances')}</button>
        {err && <div style={{ ...small, color: '#FF9A8F' }} data-impl="error">{tr(err)}</div>}
        {res && <div data-impl="result" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {res.nothing_marked && <div style={warnBox}>{tr(res.nothing_marked)}</div>}
          {res.implants.map((ri: any, i: number) => <div key={i} style={{ borderTop: '1px solid #20262C', paddingTop: 6 }}>
            <div style={{ fontSize: 13 }}><b>{tr('Implant')} {ri.tooth || i + 1}</b> · {ri.diameter} × {ri.length} mm {ri.checks.length > 0 && <span data-impl="verdict" style={{ color: ri.safe ? '#A7F3D0' : '#FF9A8F' }}>· {tr(ri.safe ? 'all distances are at least the margins' : 'a distance is under its margin')}</span>}</div>
            {ri.checks.length > 0 && <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse', marginTop: 4 }}><tbody>{ri.checks.map((c: any, n: number) => <tr key={n} data-impl="check" style={{ color: c.ok ? '#E6EAEE' : '#FF9A8F' }}><td style={{ padding: '2px 0' }}>{whoWith(c, tr)}</td><td style={{ textAlign: 'end', fontVariantNumeric: 'tabular-nums' }}>{c.distance_mm.toFixed(2)} mm</td><td style={{ textAlign: 'end', color: '#8A949E' }}>{tr('margin')} {c.margin_mm}</td><td style={{ textAlign: 'end' }}>{tr(c.ok ? 'ok' : 'check')}</td></tr>)}</tbody></table>}
            {ri.outside_mm > 0 && <div style={{ ...small, color: '#FBBF24' }}>{ri.outside_mm} mm {tr('of this implant lie outside the scan')}</div>}
            {ri.density && <><div style={{ ...small, marginTop: 4 }}>{tr('Grey values around the implant, from the entry to the tip')}</div><DensityChart rows={ri.density} lo={vol.min} hi={vol.max} tr={tr} /></>}
            {ri.widths && <WidthTable rows={ri.widths.rows} tr={tr} note={tr(ri.widths.crest_marked ? 'From the crest mark' : 'From the entry point (no crest marked)')} />}
          </div>)}
          {res.grey_note && <div style={small} data-impl="grey-note">{tr(res.grey_note)}</div>}<div style={small}>{tr(res.shape_note)}</div>
          {res.scan && !res.scan.spacing_known && <div style={{ ...small, color: '#FBBF24' }}>{tr('The files do not give the voxel size, so these distances are not reliable.')}</div>}
          {res.refs?.map((rf: any, i: number) => <div key={i}><div style={{ fontSize: 13 }}><b>{tr('Reference line')} {i + 1}</b></div><WidthTable rows={rf.rows} tr={tr} /></div>)}
          {res.widths?.estimate ? <div style={warnBox} data-impl="widths-note">{tr(res.widths.estimate)} {tr(res.widths.cheek_rule)} {tr(res.widths.warn_note)} {tr('Bone level')}: {res.widths.bone_level}.</div> : res.widths?.missing ? <div style={small} data-impl="widths-note">{tr(res.widths.missing)}</div> : null}
          {res.waiting_note && <div style={warnBox} data-impl="waiting">{tr(res.waiting_note)}</div>}
        </div>}
      </div>
      {im && <div style={box}>
        <b style={{ fontSize: 13 }}>4. {tr('Cut along the implant')} {im.tooth || p.sel + 1}</b>
        <CutView vol={vol} win={win} im={im} deg={deg} d={d} />
        <label className="vslider">{tr('Turn the cut around the implant')} {deg}°<input type="range" data-impl="turn" min={0} max={175} step={5} value={deg} onChange={(e) => setDeg(Number(e.target.value))} /></label>
        <div style={small}>{tr('A flat cut through the scan that contains the implant. Circles: where a marked chain passes through this cut. The panoramic view and the cross sections along the arch curve are in section 5.')}</div>
      </div>}
      <CbctTools p={p} vol={vol} win={win} studyId={studyId} tr={tr} canManage={canManage} />
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><button className="vbtn wide" data-impl="open3d" disabled={!d.implants.length} onClick={() => void open3d()}>{tr('Open the 3D view')}</button><button className="vbtn wide" data-impl="report" disabled={busy || !d.implants.length} onClick={() => void openReport()}>{tr('Printable report')}</button></div>
      {planId && canManage && <div style={box} data-impl="review"><b style={{ fontSize: 13 }}>{tr('Review by a consultant')}</b>
        {status === 'review_requested' && meta?.reviewer_id === me.user.id ? <><input className="input" placeholder={tr('Note')} aria-label={tr('Note')} value={note} onChange={(e) => setNote(e.target.value)} /><div style={{ display: 'flex', gap: 6 }}>{[true, false].map((ok) => <button key={String(ok)} className="vbtn wide" onClick={async () => { try { await api(`/api/designs/${planId}/review`, { method: 'POST', body: { approve: ok, note } }); setMeta((await refresh()).find((r) => r.id === planId) ?? null); } catch (e: any) { setErr(e.message); } }}>{tr(ok ? 'Approve' : 'Ask for changes')}</button>)}</div></>
          : <div style={{ display: 'flex', gap: 6 }}><select className="input" style={{ flex: 1, minWidth: 0 }} aria-label={tr('Consultant')} value={reviewer} onChange={(e) => setReviewer(e.target.value)}><option value="">{tr('Choose a consultant')}</option>{(lookups.doctors ?? []).filter((x: any) => x.id !== me.user.id).map((x: any) => <option key={x.id} value={x.id}>{lang === 'ar' && x.name_ar ? x.name_ar : x.name}</option>)}</select>
            <button className="vbtn wide" disabled={!reviewer || busy} onClick={async () => { if (p.dirty && !(await save())) return; try { await api(`/api/designs/${planId}/review-request`, { method: 'POST', body: { reviewer_id: reviewer } }); setMeta((await refresh()).find((r) => r.id === planId) ?? null); } catch (e: any) { setErr(e.message); } }}>{tr('Ask for review')}</button></div>}</div>}
      <div style={small}>{tr('No surgical guide is designed here and no guide file is made.')}</div>
      {three && <div className="viewer" role="dialog" aria-label={tr('Implants in 3D')} style={{ zIndex: 90 }} data-impl="three">
        <div className="vbar"><b>{tr('Implants in 3D')}</b><span className="vsub">{tr(HONEST)}</span><span className="grow" /><button className="vbtn wide" onClick={close3d}>{t('Close')} ✕</button></div>
        <div style={{ flex: 1, minHeight: 0, display: 'flex' }}><Suspense fallback={<div className="vpane"><div className="vmsg">{t('Loading')}</div></div>}><Viewer3D key={three.url} url={three.url} mime="model/stl" name={three.name} t={t} color={three.color} layers={three.layers} /></Suspense></div>
      </div>}
      {report && res && createPortal(<PlanReport d={d} res={res} shots={report.shots} cuts={report.cuts} at={report.at} title={title} planName={name.trim() || tr('Implant plan on CBCT')} version={meta?.version} dentist={lang === 'ar' && me.user.name_ar ? me.user.name_ar : me.user.name} clinic={lang === 'ar' && me.org?.name_ar ? me.org.name_ar : me.org?.name} lo={vol.min} hi={vol.max} tr={tr} t={t} onClose={() => setReport(null)} />, document.body)}
    </aside>
  );
}

/** The report to print: implants, the distance table with the margins used, the grey value charts, pictures of the views, and the limits in plain words. */
function PlanReport({ d, res, shots, cuts, at, title, planName, version, dentist, clinic, lo, hi, tr, t, onClose }: { d: PlanData; res: any; shots: { view: string; src: string }[]; cuts: string[][]; at: Date; title: string; planName: string; version?: number; dentist: string; clinic?: string; lo: number; hi: number; tr: TFn; t: TFn; onClose: () => void }) {
  const ar = document.documentElement.lang === 'ar', day = at.toLocaleString(ar ? 'ar-EG-u-nu-latn' : 'en-GB'), cell = { border: '1px solid #ccc', padding: '4px 6px', textAlign: 'start' } as const, VIEW: Record<string, string> = { axial: 'Axial (from below)', coronal: 'Coronal (from the front)', sagittal: 'Sagittal (from the side)' };
  return <div className="overlay" style={{ zIndex: 200, overflowY: 'auto' }} data-impl="report-view"><div className="modal printable" dir={ar ? 'rtl' : 'ltr'} style={{ maxWidth: 900, width: '100%', color: '#111', background: '#fff' }}>
    <div className="row"><h2 style={{ margin: 0 }}>{tr('Implant planning report')}</h2><span className="grow" /><button className="btn" onClick={() => window.print()}>{t('Print')}</button><button className="btn" onClick={onClose}>{t('Close')}</button></div>
    <p style={{ margin: '6px 0' }}><b>{clinic}</b> · {title}<br />{tr('Plan')}: {planName}{version ? ` · ${tr('Version')} ${version}` : ''} · {day}<br />{tr('Dentist')}: {dentist}</p>
    <p style={{ border: '1px solid #b45309', padding: 8, borderRadius: 6 }}><b>{tr(HONEST)}</b> {tr('No surgical guide is designed here and no guide file is made.')}</p>
    <h3>{tr('Implants')}</h3>
    <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}><thead><tr>{['Tooth', 'Diameter (mm)', 'Length (mm)', 'Entry point (mm in the scan)', 'Tip (mm in the scan)', 'Outside the scan (mm)'].map((h) => <th key={h} style={cell}>{tr(h)}</th>)}</tr></thead>
      <tbody>{res.implants.map((ri: any, i: number) => <tr key={i}><td style={cell}>{ri.tooth || i + 1}</td><td style={cell}>{ri.diameter}</td><td style={cell}>{ri.length}</td><td style={cell} dir="ltr">{ri.entry.join(', ')}</td><td style={cell} dir="ltr">{ri.tip.join(', ')}</td><td style={cell}>{ri.outside_mm ?? ''}</td></tr>)}</tbody></table>
    <h3>{tr('Distances and the margins used')}</h3>
    {res.nothing_marked ? <p>{tr(res.nothing_marked)}</p> : null}
    <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}><thead><tr>{['Implant', 'Measured to', 'Distance (mm)', 'Margin (mm)', 'Result'].map((h) => <th key={h} style={cell}>{tr(h)}</th>)}</tr></thead>
      <tbody>{res.implants.flatMap((ri: any, i: number) => ri.checks.map((c: any, n: number) => <tr key={`${i}-${n}`}><td style={cell}>{ri.tooth || i + 1}</td><td style={cell}>{whoWith(c, tr)}</td><td style={cell}>{c.distance_mm.toFixed(2)}</td><td style={cell}>{c.margin_mm}</td><td style={{ ...cell, fontWeight: 600, color: c.ok ? '#065f46' : '#b91c1c' }}>{tr(c.ok ? 'at least the margin' : 'under the margin')}</td></tr>))}</tbody></table>
    <p style={{ fontSize: 13 }}>{tr(res.shape_note)} {d.canals.length ? `${tr('Canal widths used')}: ${d.canals.map((c) => `${c.side} ${c.diameter} mm`).join(', ')}. ${tr('The canal is taken as a tube 3 mm wide unless you change the width. This default is an assumption.')}` : ''} {tr(d.canals.some((c) => c.auto && c.accepted) ? 'A canal found by the automatic attempt was used after the dentist accepted it. The table says whose canal each distance used.' : 'The nerve canal and the other structures were marked by the dentist on the slices; nothing was found automatically.')} {res.waiting_note ? tr(res.waiting_note) : ''}</p>
    <h3>{tr('Grey values around each implant')}</h3>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>{res.implants.map((ri: any, i: number) => ri.density ? <div key={i}><b>{tr('Implant')} {ri.tooth || i + 1}</b><DensityChart rows={ri.density} lo={lo} hi={hi} tr={tr} light /></div> : null)}</div>
    <p style={{ fontSize: 13 }}>{res.grey_note ? tr(res.grey_note) : ''} {tr('Mean value in a shell from 0.5 to 1.5 mm outside the implant surface, at every mm from the entry to the tip.')}</p>
    {(res.implants.some((ri: any) => ri.widths) || res.refs?.length > 0) && <><h3>{tr('Bone thickness on the cheek and tongue sides')}</h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>{res.implants.map((ri: any, i: number) => ri.widths ? <div key={i}><b>{tr('Implant')} {ri.tooth || i + 1}</b><WidthTable rows={ri.widths.rows} tr={tr} light /></div> : null)}{(res.refs ?? []).map((rf: any, i: number) => <div key={`r${i}`}><b>{tr('Reference line')} {i + 1}</b><WidthTable rows={rf.rows} tr={tr} light /></div>)}</div>
      <p style={{ fontSize: 13 }}><b>{tr(ESTIMATE)}</b> {tr(CHEEK_RULE)} {tr(WARN_NOTE)}</p></>}
    <h3>{tr('Views')}</h3>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>{shots.filter((s) => s.src).map((s) => <figure key={s.view} style={{ margin: 0 }}><img src={s.src} alt="" style={{ width: '100%', background: '#000' }} /><figcaption style={{ fontSize: 12 }}>{t(VIEW[s.view])}</figcaption></figure>)}</div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginTop: 8 }}>{cuts.flatMap((pair, i) => pair.map((src, n) => <figure key={`${i}-${n}`} style={{ margin: 0 }}><img src={src} alt="" style={{ width: '100%', background: '#000' }} /><figcaption style={{ fontSize: 12 }}>{tr('Cut along the implant')} {res.implants[i]?.tooth || i + 1} · {n ? 90 : 0}°</figcaption></figure>))}</div>
    <p style={{ fontSize: 12, marginTop: 10 }}>{tr('The left and right sides follow the file, check the side markers of your machine.')}</p>
  </div></div>;
}
