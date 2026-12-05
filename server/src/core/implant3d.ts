/**
 * Implant planning on a CBCT scan: the measuring part, as pure functions.
 *
 * Coordinates: millimetres in the scan's own grid. A voxel with indexes (i, j, k) has its centre at (i * dx, j * dy, k * dz); slice 0 is the lowest one.
 * These are the same numbers the segmentation surfaces use before they are turned for the 3D viewer.
 *
 * Definitions used here (they are shown to the dentist in the report):
 * - An implant is a straight cylinder with FLAT ends, from the entry point to the tip, with the chosen diameter and length. A real implant of that size
 *   (tapered, with a rounded tip) fits inside this cylinder, so a real implant is never closer to a structure than the distance reported here.
 * - The nerve canal is a tube around the chain of points the dentist marked, with the chosen diameter. A canal found by the automatic attempt (cbct2.ts) is
 *   left out of every distance until the dentist accepts it, and each distance says whose canal it used.
 * - Other marks (sinus floor, a neighbouring root) are points or chains of points with no thickness.
 * - A distance is the shortest straight distance in 3D between the two shapes, zero when they touch or cross.
 * - The density profile is the mean grey value of the scan in a shell from 0.5 mm to 1.5 mm outside the implant surface, at steps along the implant.
 *   CBCT grey values are not calibrated Hounsfield units and differ between machines: the numbers compare places inside one scan only.
 */
import { AUTO_NOTE, CHEEK_RULE, CURVE_POINTS, DEFAULTS, ESTIMATE, WARN_NOTE, boneLevels, boneWidths, cleanCurve, cleanLevels, crestOnAxis, curveFrame, onCurve, smoothCurve } from './cbct2';
export type P3 = [number, number, number];
export type Implant = { id?: string; tooth?: number | string | null; diameter: number; length: number; entry: P3; tip: P3; crest?: P3 | null };
export type Canal = { side?: string; diameter?: number; points: P3[]; auto?: boolean; accepted?: boolean; confidence?: number[] };
export type Mark = { kind: string; points: P3[] };
export type Margins = { nerve: number; sinus: number; root: number; implant: number };
export type Plan = { implants: Implant[]; canals?: Canal[]; marks?: Mark[]; margins?: Partial<Margins> };
/** The arch curve and the bone thickness settings that may come with a plan (all optional, so plans saved before them still load). */
export type Extra = { curve: P3[] | null; slab: number; refs: P3[]; width_levels: number[]; cheek_warn: number; bone_level: number | null };
/** The scan as far as the density profile needs it: its grid and a way to get one slice (nx * ny values) or null when that slice was not loaded. */
export type Grid = { nx: number; ny: number; nz: number; dx: number; dy: number; dz: number };
export type Slices = Grid & { slice: (k: number) => ArrayLike<number> | null };

export const DEFAULT_MARGINS: Margins = { nerve: 2, sinus: 1, root: 1.5, implant: 3 };
export const DEFAULT_CANAL_DIAMETER = 3;   // mm. An assumption: the dentist can change it per canal.
export const SHELL = { inner: 0.5, outer: 1.5, step: 1, around: 16 };   // the density shell, in mm, and how many places around the implant are read
export const NOTE = 'Planning aid. Distances depend on the dentist\'s marks and on the scan\'s accuracy. Not a surgical guide. Not a diagnosis.';
export const GREY_NOTE = 'Grey values of this scan, not calibrated Hounsfield units. They differ between machines and are not a bone quality class.';
export const SHAPE_NOTE = 'The implant is measured as a straight cylinder with flat ends, the largest shape an implant of that size can have.';
export const LIMITS = { implants: 12, points: 400, marks: 40 };

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a: P3, s: number): P3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a: P3) => Math.hypot(a[0], a[1], a[2]), cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const r2 = (n: number) => Math.round(n * 100) / 100;

/** A convex shape that can say which of its points is nearest to a given point. */
type Shape = { nearest: (p: P3) => P3; start: P3 };
/** The solid cylinder of an implant: axis from `a` along the unit direction `u` for `L` mm, radius `R`. */
export function cylinder(a: P3, u: P3, L: number, R: number): Shape {
  return { start: add(a, mul(u, L / 2)), nearest: (p) => { const d = sub(p, a), h = dot(d, u), radial = sub(d, mul(u, h)), rho = len(radial), hc = Math.max(0, Math.min(L, h)), k = rho > R ? R / rho : 1; return add(add(a, mul(u, hc)), mul(radial, k)); } };
}
/** A straight piece between two points (a single point when both are the same). */
export function segment(a: P3, b: P3): Shape {
  const d = sub(b, a), dd = dot(d, d);
  return { start: a, nearest: (p) => { if (dd < 1e-18) return a; const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / dd)); return add(a, mul(d, t)); } };
}
/**
 * Shortest distance between two convex shapes, by stepping from one to the other and back until the two points stop moving.
 * For convex shapes this always ends at a nearest pair. Returns 0 when they touch or cross.
 */
export function gap(A: Shape, B: Shape): { distance: number; onA: P3; onB: P3 } {
  let b = B.nearest(A.start), a = A.nearest(b), last = Infinity;
  for (let n = 0; n < 4000; n++) { b = B.nearest(a); a = A.nearest(b); const d = len(sub(a, b)); if (d < 1e-9 || last - d < 1e-10) { last = d; break; } last = d; }
  return { distance: last === Infinity ? len(sub(a, b)) : last, onA: a, onB: b };
}

function point(v: unknown, what: string): P3 {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e5)) throw new Error(`${what} must be a point of three numbers in mm`);
  return [v[0], v[1], v[2]];
}
/** Checks a plan as it arrives from the browser and returns a clean copy. Throws a plain sentence on bad input. */
export function cleanPlan(raw: any): Required<Omit<Plan, 'margins'>> & { margins: Margins; extra: Extra } {
  const src = raw ?? {}, list = (v: unknown) => (Array.isArray(v) ? v : []);
  if (list(src.implants).length > LIMITS.implants) throw new Error(`A plan can hold up to ${LIMITS.implants} implants`);
  const implants: Implant[] = list(src.implants).map((im: any, n: number) => {
    const d = Number(im?.diameter), L = Number(im?.length); if (!(d >= 1.5 && d <= 10)) throw new Error('The diameter of an implant must be between 1.5 and 10 mm'); if (!(L >= 4 && L <= 60)) throw new Error('The length of an implant must be between 4 and 60 mm');
    const entry = point(im?.entry, 'The entry point'), tip0 = point(im?.tip, 'The tip'), dir = sub(tip0, entry), dl = len(dir); if (dl < 0.01) throw new Error('The entry point and the tip of an implant are the same point');
    // the tip is put exactly `length` mm from the entry, along the line the dentist drew
    const out: Implant = { id: typeof im?.id === 'string' ? im.id.slice(0, 40) : String(n + 1), tooth: im?.tooth === undefined || im?.tooth === null || im?.tooth === '' ? null : String(im.tooth).slice(0, 4), diameter: d, length: L, entry, tip: add(entry, mul(dir, L / dl)) };
    if (im?.crest !== undefined && im?.crest !== null) out.crest = point(im.crest, 'The crest mark'); return out;
  });
  const chain = (v: unknown, what: string): P3[] => { const pts = list(v); if (pts.length > LIMITS.points) throw new Error(`A chain of marks can hold up to ${LIMITS.points} points`); return pts.map((p) => point(p, what)); };
  const canals: Canal[] = list(src.canals).slice(0, 4).map((c: any) => { const dia = c?.diameter === undefined || c?.diameter === null || c?.diameter === '' ? DEFAULT_CANAL_DIAMETER : Number(c.diameter); if (!(dia >= 0.5 && dia <= 8)) throw new Error('The diameter of the nerve canal must be between 0.5 and 8 mm'); const out: Canal = { side: String(c?.side ?? '').slice(0, 10), diameter: dia, points: chain(c?.points, 'A point of the nerve canal') };
    if (c?.auto === true) { out.auto = true; out.accepted = c?.accepted === true; out.confidence = list(c?.confidence).slice(0, LIMITS.points).map((x: unknown) => { const v = Number(x); return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0; }); } return out; });
  if (list(src.marks).length > LIMITS.marks) throw new Error(`A plan can hold up to ${LIMITS.marks} marked structures`);
  const marks: Mark[] = list(src.marks).map((m: any) => { const kind = String(m?.kind ?? ''); if (kind !== 'sinus' && kind !== 'root') throw new Error('A mark must be a sinus floor or a neighbouring root'); return { kind, points: chain(m?.points, 'A point of a mark') }; });
  const margins = { ...DEFAULT_MARGINS }; for (const k of Object.keys(DEFAULT_MARGINS) as (keyof Margins)[]) { const v = src.margins?.[k]; if (v === undefined || v === null || v === '') continue; const n = Number(v); if (!(n >= 0 && n <= 20)) throw new Error('A safety margin must be between 0 and 20 mm'); margins[k] = n; }
  const cv = src.curve, curvePts = Array.isArray(cv?.points) ? cv.points : Array.isArray(cv) ? cv : null;
  let curve: P3[] | null = null; if (curvePts && curvePts.length >= CURVE_POINTS.min) curve = cleanCurve(curvePts); else if (curvePts && curvePts.length > CURVE_POINTS.max) throw new Error('The arch curve needs 5 to 15 points');
  const slab = cv?.slab === undefined || cv?.slab === null || cv?.slab === '' ? DEFAULTS.slab : Number(cv.slab); if (!(slab >= 0 && slab <= 40)) throw new Error('The slab of the panoramic picture must be between 0 and 40 mm');
  const refsRaw = list(src.refs); if (refsRaw.length > 8) throw new Error('A plan can hold up to 8 reference lines'); const refs = refsRaw.map((r: any) => point(r?.crest ?? r, 'A reference line'));
  const cw = src.cheek_warn === undefined || src.cheek_warn === null || src.cheek_warn === '' ? DEFAULTS.cheekWarn : Number(src.cheek_warn); if (!(cw >= 0 && cw <= 10)) throw new Error('The warning level for bone on the cheek side must be between 0 and 10 mm');
  const bl = src.levels?.bone; if (bl !== undefined && bl !== null && bl !== '' && !(Number.isFinite(Number(bl)) && Math.abs(Number(bl)) < 1e6)) throw new Error('A level must be a number');
  return { implants, canals, marks, margins, extra: { curve, slab, refs, width_levels: cleanLevels(src.width_levels), cheek_warn: cw, bone_level: bl === undefined || bl === null || bl === '' ? null : Number(bl) } };
}

type Check = { kind: 'nerve' | 'sinus' | 'root' | 'implant'; with: string; distance_mm: number; margin_mm: number; ok: boolean; source?: 'dentist' | 'automatic, accepted' };
/** The shortest distance from an implant to a chain of points, each piece of the chain taken as a straight line. */
function toChain(body: Shape, pts: P3[]): number { if (!pts.length) return Infinity; if (pts.length === 1) return gap(body, segment(pts[0], pts[0])).distance; let best = Infinity; for (let i = 0; i + 1 < pts.length; i++) best = Math.min(best, gap(body, segment(pts[i], pts[i + 1])).distance); return best; }

/** How many mm of the implant's centre line lie outside the scan. */
export function outsideMm(im: Implant, g: Grid): number {
  const lo: P3 = [0, 0, 0], hi: P3 = [(g.nx - 1) * g.dx, (g.ny - 1) * g.dy, (g.nz - 1) * g.dz], d = sub(im.tip, im.entry); let t0 = 0, t1 = 1;
  for (let a = 0; a < 3; a++) { if (Math.abs(d[a]) < 1e-12) { if (im.entry[a] < lo[a] || im.entry[a] > hi[a]) return r2(im.length); continue; } let x = (lo[a] - im.entry[a]) / d[a], y = (hi[a] - im.entry[a]) / d[a]; if (x > y) [x, y] = [y, x]; t0 = Math.max(t0, x); t1 = Math.min(t1, y); if (t0 > t1) return r2(im.length); }
  return r2(im.length * (1 - (t1 - t0)));
}

/** The grey value at a place in mm, blended from the eight voxels around it. Null outside the scan or on a slice that was not loaded. */
export function greyAt(s: Slices, p: P3): number | null {
  const x = p[0] / s.dx, y = p[1] / s.dy, z = p[2] / s.dz; if (x < 0 || y < 0 || z < 0 || x > s.nx - 1 || y > s.ny - 1 || z > s.nz - 1) return null;
  const i = Math.min(s.nx - 2, Math.floor(x)), j = Math.min(s.ny - 2, Math.floor(y)), k = Math.min(s.nz - 2, Math.floor(z)), fx = x - i, fy = y - j, fz = z - k, a = s.slice(k), b = s.slice(k + 1); if (!a || !b) return null;
  const at = (sl: ArrayLike<number>, ii: number, jj: number) => Number(sl[jj * s.nx + ii]), plane = (sl: ArrayLike<number>) => (at(sl, i, j) * (1 - fx) + at(sl, i + 1, j) * fx) * (1 - fy) + (at(sl, i, j + 1) * (1 - fx) + at(sl, i + 1, j + 1) * fx) * fy;
  return plane(a) * (1 - fz) + plane(b) * fz;
}
/** Two unit directions at right angles to `u` and to each other. */
export function sideways(u: P3): [P3, P3] { const pick: P3 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], v = cross(u, pick), vl = len(v), v1 = mul(v, 1 / vl), w = cross(u, v1); return [v1, w]; }

/** Mean grey value in the shell around the implant, at steps from the entry to the tip. `read` counts the places that fell inside the scan. */
export function densityProfile(im: Implant, s: Slices): { at_mm: number; mean: number | null; read: number }[] {
  const u = mul(sub(im.tip, im.entry), 1 / im.length), [v, w] = sideways(u), R = im.diameter / 2, radii = [R + SHELL.inner, R + (SHELL.inner + SHELL.outer) / 2, R + SHELL.outer], out: { at_mm: number; mean: number | null; read: number }[] = [];
  const steps = Math.max(1, Math.round(im.length / SHELL.step));
  for (let n = 0; n <= steps; n++) { const h = (im.length * n) / steps, c = add(im.entry, mul(u, h)); let sum = 0, got = 0;
    for (const r of radii) for (let q = 0; q < SHELL.around; q++) { const ang = (2 * Math.PI * q) / SHELL.around, g = greyAt(s, add(c, add(mul(v, r * Math.cos(ang)), mul(w, r * Math.sin(ang))))); if (g !== null) { sum += g; got++; } }
    out.push({ at_mm: r2(h), mean: got ? Math.round((sum / got) * 10) / 10 : null, read: got }); }
  return out;
}
/** The lowest and highest slice the density profile of a plan will read, so that only those are loaded. */
export function slicesNeeded(plan: { implants: Implant[] }, g: Grid): [number, number] | null {
  let lo = Infinity, hi = -Infinity; for (const im of plan.implants) { const pad = im.diameter / 2 + SHELL.outer + g.dz; for (const p of [im.entry, im.tip]) { lo = Math.min(lo, (p[2] - pad) / g.dz); hi = Math.max(hi, (p[2] + pad) / g.dz); } }
  if (!Number.isFinite(lo)) return null; const a = Math.max(0, Math.floor(lo)), b = Math.min(g.nz - 1, Math.ceil(hi) + 1); return a > b ? null : [a, b];
}

/**
 * The whole check of a plan. `grid` adds how much of each implant lies outside the scan; `slices` adds the density profile.
 * Distances are rounded to 0.01 mm; a distance passes when it is at least the margin.
 */
export function checkPlan(raw: any, grid?: Grid | null, slices?: Slices | null) {
  const plan = cleanPlan(raw); if (!plan.implants.length) throw new Error('Place an implant first');
  const curve = plan.extra.curve ? smoothCurve(plan.extra.curve) : null;
  let bone: number | null = plan.extra.bone_level; if (bone === null && curve && slices) { const vals: number[] = []; for (let k = 0; k < slices.nz; k++) { const sl = slices.slice(k); if (sl) for (let i = 0; i < sl.length; i += 3) vals.push(Number(sl[i])); } bone = vals.length ? boneLevels(vals).bone : null; }
  const bodies = plan.implants.map((im) => cylinder(im.entry, mul(sub(im.tip, im.entry), 1 / im.length), im.length, im.diameter / 2));
  const implants = plan.implants.map((im, n) => {
    const checks: Check[] = [], push = (kind: Check['kind'], withWhat: string, d: number, source?: Check['source']) => { if (d === Infinity) return; const distance = r2(Math.max(0, d)), margin = plan.margins[kind]; const c: Check = { kind, with: withWhat, distance_mm: distance, margin_mm: margin, ok: distance >= margin }; if (source) c.source = source; checks.push(c); };
    plan.canals.forEach((c, i) => { if (c.auto && !c.accepted) return; push('nerve', c.side || String(i + 1), toChain(bodies[n], c.points) - (c.diameter ?? DEFAULT_CANAL_DIAMETER) / 2, c.auto ? 'automatic, accepted' : 'dentist'); });
    plan.marks.forEach((m, i) => push(m.kind as 'sinus' | 'root', String(i + 1), toChain(bodies[n], m.points)));
    plan.implants.forEach((other, j) => { if (j !== n) push('implant', other.tooth ? String(other.tooth) : String(j + 1), gap(bodies[n], bodies[j]).distance); });
    let widths: ReturnType<typeof boneWidths> & { crest_marked: boolean } | null = null;
    if (curve && slices && bone !== null) { const top = crestOnAxis(im.entry, im.tip, im.crest), f = curveFrame(curve, onCurve(curve, top).mm); try { widths = { ...boneWidths(slices, top, sub(im.tip, im.entry), im.diameter / 2, f.cheek, bone, plan.extra.width_levels, plan.extra.cheek_warn), crest_marked: !!im.crest }; } catch { widths = null; } }
    return { id: im.id, tooth: im.tooth, diameter: im.diameter, length: im.length, entry: im.entry.map(r2), tip: im.tip.map(r2), checks, safe: checks.every((c) => c.ok), outside_mm: grid ? outsideMm(im, grid) : null, density: slices ? densityProfile(im, slices) : null, widths };
  });
  const used = plan.canals.filter((c) => !c.auto || c.accepted), waiting = plan.canals.filter((c) => c.auto && !c.accepted).length;
  const marked = used.some((c) => c.points.length > 0) || plan.marks.some((m) => m.points.length > 0);
  const refs = curve && slices && bone !== null ? plan.extra.refs.map((p) => { const f = curveFrame(curve, onCurve(curve, p).mm); return { crest: p.map(r2), ...boneWidths(slices, p, [0, 0, -1], 0, f.cheek, bone, plan.extra.width_levels, plan.extra.cheek_warn) }; }) : [];
  const anyWidths = implants.some((i) => i.widths) || refs.length > 0;
  return { implants, margins: plan.margins, safe: implants.every((i) => i.safe), marked, shell_mm: [SHELL.inner, SHELL.outer], note: NOTE, shape_note: SHAPE_NOTE, grey_note: slices ? GREY_NOTE : null,
    nothing_marked: marked ? null : 'No nerve canal and no other structure is marked, so only the distances between implants are measured.',
    canals_waiting: waiting, waiting_note: waiting ? AUTO_NOTE : null, refs,
    widths: anyWidths ? { levels_mm: plan.extra.width_levels, bone_level: bone === null ? null : Math.round(bone), bone_level_by: plan.extra.bone_level !== null ? 'given' : 'rule', cheek_warn_mm: plan.extra.cheek_warn, estimate: ESTIMATE, cheek_rule: CHEEK_RULE, warn_note: WARN_NOTE }
      : { levels_mm: plan.extra.width_levels, missing: !curve ? 'Draw the arch curve to measure bone thickness on the cheek and tongue sides.' : !slices ? 'Bone thickness needs the scan: measure with the study.' : null } };
}
