/**
 * CBCT tools beside implant planning, as pure functions shared by the server and the browser (no node imports, no browser imports):
 * the panoramic curve and the pictures made from it, bone thickness on the cheek and tongue sides of an implant, and an automatic attempt to find the
 * nerve canal of the lower jaw. Every result here is an estimate made by written rules. None of it was measured against patient scans.
 *
 * Coordinates: millimetres in the scan's own grid, as in implant3d.ts. Voxel (i, j, k) has its centre at (i * dx, j * dy, k * dz); slice 0 is the lowest.
 *
 * Rules (they are shown on the screen and written in docs/CBCT-TOOLS.md):
 * - The curve: the dentist clicks 5 to 15 points along the arch on one axial slice. A smooth line (centripetal Catmull-Rom) passes through them and is
 *   sampled every 0.5 mm. The cheek side at a point of the curve is the side of the curve AWAY from the centre of the clicked points.
 * - The panoramic picture: one column per 0.5 mm of the curve, one row per slice, highest slice at the top. Each value is the mean of the scan along a line
 *   at right angles to the curve, over a slab of a chosen thickness (default 10 mm, an assumption), read every 0.5 mm.
 * - A cross section: the plane at right angles to the curve at a chosen distance from its start, cheek side to the right.
 * - Bone level: the same rule as the segmentation (Otsu's method with four classes on the histogram; the bone level is the second cut), unless the
 *   segmentation was run with other levels or the dentist types one.
 * - Bone thickness: at chosen depths below the crest (default 1, 3, 5 and 7 mm, measured along the implant), along the line at right angles to the implant
 *   in the plane of the implant and the cheek direction, from the implant surface to the place where the scan falls below the bone level and stays below
 *   it for 0.4 mm. Without an implant the same is done from a vertical reference line the dentist places (radius 0).
 * - Nerve canal: see findCanal.
 */
import type { P3, Slices } from './implant3d';

export const ESTIMATE = 'An estimate by rules. Not measured on a patient scan. Check it on the slices.';
export const CHEEK_RULE = 'The cheek side is the side of the arch curve away from its centre. The tongue side is the other side.';
export const SLAB_NOTE = 'Each column of the panoramic picture is the mean over a slab of the chosen thickness, at right angles to the curve. The default of 10 mm is an assumption.';
/** Limits written beside the numbers they belong to (owner, 5 December 2026). The accuracy figures come from made jaws (scripts/measure-cbct2.mjs), never from a patient. */
export const MADE_JAW_WIDTH = 'up to 0.28 mm off on made jaws; not tested on a patient';
export const MADE_JAW_CANAL = 'path 0.10 to 0.32 mm off on average (0.67 mm at worst) on made jaws; not tested on a patient';
export const CANAL_WIDE = 'reads about 0.3 mm wider than the canal';
export const WARN_NOTE = 'The warning under 1.5 mm of bone on the cheek side is a default we chose; the number is Pending source.';
export const AUTO_NOTE = 'An automatic canal is not used for distances until the dentist accepts it.';
export const CANAL_RULE = 'A dark place in a cross section counts when bone closes it in at least 6 of 8 directions within 2.5 mm. Score: closed directions times darkness against the wall times how centred it is. The path is the smoothest chain of good scores from section to section (1 mm apart). A canal is reported only when at least 8 mm in a row are found with a mean score of 0.5 or more.';
export const DEFAULTS = { step: 0.5, slab: 10, levels: [1, 3, 5, 7], cheekWarn: 1.5, exitRun: 0.4, maxWidth: 15, crossHalf: 15, crossStep: 0.2 };
export const CANAL = { every: 1, half: 8, px: 0.25, reach: 2.5, closed: 6, keep: 6, accept: 0.35, jump: 1.5, bend: 0.2, startStop: 0.3, minRun: 8, minMean: 0.5, below: 40, above: 5, foramenPad: 10 };
export const CURVE_POINTS = { min: 5, max: 15 };

type P2 = [number, number];
const r2 = (n: number) => Math.round(n * 100) / 100;
const clip = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** A fast reader of grey values in mm, blended from the eight voxels around the place (the same blending as greyAt in implant3d.ts). NaN outside the scan or on a slice not loaded. */
export function sampler(s: Slices): (x: number, y: number, z: number) => number {
  const cache: (ArrayLike<number> | null | undefined)[] = new Array(s.nz), nx = s.nx;
  const sl = (k: number) => { let v = cache[k]; if (v === undefined) { v = s.slice(k); cache[k] = v; } return v; };
  return (px, py, pz) => {
    const x = px / s.dx, y = py / s.dy, z = pz / s.dz; if (!(x >= 0 && y >= 0 && z >= 0 && x <= s.nx - 1 && y <= s.ny - 1 && z <= s.nz - 1)) return NaN;
    const i = Math.min(s.nx - 2, Math.floor(x)), j = Math.min(s.ny - 2, Math.floor(y)), k = Math.min(s.nz - 2, Math.floor(z)), fx = x - i, fy = y - j, fz = z - k, a = sl(k), b = sl(k + 1); if (!a || !b) return NaN;
    const o = j * nx + i, pa = (Number(a[o]) * (1 - fx) + Number(a[o + 1]) * fx) * (1 - fy) + (Number(a[o + nx]) * (1 - fx) + Number(a[o + nx + 1]) * fx) * fy;
    if (fz === 0) return pa; const pb = (Number(b[o]) * (1 - fx) + Number(b[o + 1]) * fx) * (1 - fy) + (Number(b[o + nx]) * (1 - fx) + Number(b[o + nx + 1]) * fx) * fy;
    return pa * (1 - fz) + pb * fz;
  };
}

// ---------- the bone level: the same rule as the segmentation (server/src/core/segrules.ts, histogram, otsuCuts and autoLevels), written again here so the browser can use it
function histogram(data: ArrayLike<number>, bins = 256) {
  const step = Math.max(1, Math.floor(data.length / 2e6)), sample = new Float32Array(Math.ceil(data.length / step)); for (let i = 0, q = 0; i < data.length; i += step) sample[q++] = data[i];
  sample.sort(); const lo = sample[Math.floor(sample.length * 0.001)], hi0 = sample[Math.min(sample.length - 1, Math.floor(sample.length * 0.9995))], hi = hi0 > lo ? hi0 : lo + 1;
  const counts = new Float64Array(bins), k = bins / (hi - lo); for (const v of sample) { const b = Math.floor((v - lo) * k); counts[b < 0 ? 0 : b >= bins ? bins - 1 : b]++; }
  return { lo, hi, counts };
}
function otsu4(counts: Float64Array): number[] {
  const n = counts.length, P = new Float64Array(n + 1), S = new Float64Array(n + 1); for (let i = 0; i < n; i++) { P[i + 1] = P[i] + counts[i]; S[i + 1] = S[i] + counts[i] * i; }
  const part = (a: number, b: number) => { const w = P[b] - P[a]; if (w <= 0) return -1; const m = S[b] - S[a]; return (m * m) / w; };
  let best = -1, cuts: number[] = [];
  for (let a = 1; a < n - 2; a++) { const x = part(0, a); if (x < 0) continue; for (let b = a + 1; b < n - 1; b++) { const y = part(a, b); if (y < 0) continue; for (let c = b + 1; c < n; c++) { const z = part(b, c), w = part(c, n); if (z < 0 || w < 0) continue; if (x + y + z + w > best) { best = x + y + z + w; cuts = [a, b, c]; } } } }
  return cuts.map((c) => { let a = c, b = c; while (a > 1 && !counts[a - 1]) a--; while (b < n - 1 && !counts[b]) b++; return a === b ? c : Math.round((a + b) / 2); });
}
/** The soft tissue, bone and dense levels of a set of grey values, by the segmentation's rule. */
export function boneLevels(data: ArrayLike<number>): { soft: number; bone: number; dense: number } {
  const h = histogram(data), c = otsu4(h.counts), val = (bin: number) => h.lo + (bin / h.counts.length) * (h.hi - h.lo);
  if (c.length === 3) return { soft: val(c[0]), bone: val(c[1]), dense: val(c[2]) };
  const span = h.hi - h.lo; return { soft: h.lo + span * 0.25, bone: h.lo + span * 0.5, dense: h.lo + span * 0.75 };
}

// ---------- the curve
export type Curve = { z: number; step: number; length: number; at: P2[]; tangent: P2[]; cheek: P2[]; s: number[]; centre: P2; points: P3[] };

/** Checks the clicked points of a curve. Throws a plain sentence on bad input. */
export function cleanCurve(raw: unknown): P3[] {
  if (!Array.isArray(raw)) throw new Error('The arch curve needs 5 to 15 points');
  const pts = raw.map((v) => { if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1e5)) throw new Error('A point of the arch curve must be three numbers in mm'); return [v[0], v[1], v[2]] as P3; });
  const kept: P3[] = []; for (const p of pts) if (!kept.length || Math.hypot(p[0] - kept[kept.length - 1][0], p[1] - kept[kept.length - 1][1]) >= 0.1) kept.push(p);
  if (kept.length < CURVE_POINTS.min || kept.length > CURVE_POINTS.max) throw new Error('The arch curve needs 5 to 15 points');
  return kept;
}

/**
 * The smooth curve through the clicked points (centripetal Catmull-Rom, so it does not overshoot or loop), resampled every `step` mm of its length.
 * The height of the curve is the mean height of the points. The cheek direction at each place is at right angles to the curve, on the side away from the centre
 * of the clicked points (one side is chosen for the whole curve: the side most places agree on).
 */
export function smoothCurve(raw: unknown, step = DEFAULTS.step): Curve {
  const points = cleanCurve(raw), p: P2[] = points.map((q) => [q[0], q[1]]), z = points.reduce((a, q) => a + q[2], 0) / points.length;
  const ext: P2[] = [[2 * p[0][0] - p[1][0], 2 * p[0][1] - p[1][1]], ...p, [2 * p[p.length - 1][0] - p[p.length - 2][0], 2 * p[p.length - 1][1] - p[p.length - 2][1]]];
  const fine: P2[] = [];
  for (let n = 1; n + 2 < ext.length; n++) {
    const P0 = ext[n - 1], P1 = ext[n], P2_ = ext[n + 1], P3_ = ext[n + 2], d = (a: P2, b: P2) => Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
    const t0 = 0, t1 = t0 + d(P0, P1), t2 = t1 + d(P1, P2_), t3 = t2 + d(P2_, P3_), lerp = (a: P2, b: P2, ta: number, tb: number, t: number): P2 => [((tb - t) * a[0] + (t - ta) * b[0]) / (tb - ta), ((tb - t) * a[1] + (t - ta) * b[1]) / (tb - ta)];
    const sub = Math.max(8, Math.ceil(Math.hypot(P2_[0] - P1[0], P2_[1] - P1[1]) / 0.05));
    for (let q = 0; q < sub; q++) { const t = t1 + ((t2 - t1) * q) / sub, A1 = lerp(P0, P1, t0, t1, t), A2 = lerp(P1, P2_, t1, t2, t), A3 = lerp(P2_, P3_, t2, t3, t), B1 = lerp(A1, A2, t0, t2, t), B2 = lerp(A2, A3, t1, t3, t); fine.push(lerp(B1, B2, t1, t2, t)); }
  }
  fine.push(p[p.length - 1]);
  const cum = [0]; for (let i = 1; i < fine.length; i++) cum.push(cum[i - 1] + Math.hypot(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  const length = cum[cum.length - 1], count = Math.max(2, Math.floor(length / step) + 1), at: P2[] = [], s: number[] = []; let j = 0;
  for (let n = 0; n < count; n++) { const want = Math.min(length, n * step); while (j < cum.length - 2 && cum[j + 1] < want) j++; const seg = cum[j + 1] - cum[j], f = seg > 0 ? (want - cum[j]) / seg : 0; at.push([fine[j][0] + (fine[j + 1][0] - fine[j][0]) * f, fine[j][1] + (fine[j + 1][1] - fine[j][1]) * f]); s.push(want); }
  const tangent: P2[] = at.map((_, n) => { const a = at[Math.max(0, n - 1)], b = at[Math.min(at.length - 1, n + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
  const centre: P2 = [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length];
  let vote = 0; at.forEach((q, n) => { const nx = -tangent[n][1], ny = tangent[n][0]; vote += Math.sign(nx * (q[0] - centre[0]) + ny * (q[1] - centre[1])); });
  const sign = vote >= 0 ? 1 : -1, cheek: P2[] = tangent.map((t) => [-t[1] * sign, t[0] * sign]);
  return { z, step, length, at, tangent, cheek, s, centre, points };
}
/** The place, the direction along the curve and the cheek direction at `mm` from the start of the curve (clipped to the curve). */
export function curveFrame(c: Curve, mm: number): { at: P3; along: P3; cheek: P3; mm: number } {
  const x = clip(mm, 0, c.length) / c.step, i = Math.min(c.at.length - 2, Math.floor(x)), f = Math.min(1, x - i), mix = (a: P2, b: P2): P2 => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const p = mix(c.at[i], c.at[i + 1]), t = mix(c.tangent[i], c.tangent[i + 1]), tl = Math.hypot(t[0], t[1]) || 1, n = mix(c.cheek[i], c.cheek[i + 1]), nl = Math.hypot(n[0], n[1]) || 1;
  return { at: [p[0], p[1], c.z], along: [t[0] / tl, t[1] / tl, 0], cheek: [n[0] / nl, n[1] / nl, 0], mm: clip(mm, 0, c.length) };
}
/** The distance along the curve of the curve place nearest to `p` (looked at from above), and how far `p` lies from the curve on the cheek side (negative: tongue side). */
export function onCurve(c: Curve, p: P3): { mm: number; cheek_mm: number } {
  let best = Infinity, at = 0; c.at.forEach((q, n) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < best) { best = d; at = n; } });
  const f = curveFrame(c, c.s[at]); return { mm: c.s[at], cheek_mm: (p[0] - f.at[0]) * f.cheek[0] + (p[1] - f.at[1]) * f.cheek[1] };
}

// ---------- the panoramic picture and the cross sections
export type Picture = { width: number; height: number; values: Float32Array; colMm: number; rowMm: number };
/** The panoramic picture: column n is the place n * step mm along the curve, row r is slice nz - 1 - r (highest at the top). NaN where nothing was read. */
export function panoramic(s: Slices, c: Curve, slab = DEFAULTS.slab, read = 0.5): Picture {
  if (!(slab >= 0 && slab <= 40)) throw new Error('The slab of the panoramic picture must be between 0 and 40 mm');
  const g = sampler(s), width = c.at.length, height = s.nz, values = new Float32Array(width * height), offs: number[] = [];
  const half = slab / 2, n = Math.max(0, Math.floor(half / read + 1e-9)); for (let q = -n; q <= n; q++) offs.push(q * read);
  for (let col = 0; col < width; col++) { const [x, y] = c.at[col], [nx, ny] = c.cheek[col];
    for (let row = 0; row < height; row++) { const z = (s.nz - 1 - row) * s.dz; let sum = 0, got = 0; for (const t of offs) { const v = g(x + nx * t, y + ny * t, z); if (v === v) { sum += v; got++; } } values[row * width + col] = got ? sum / got : NaN; } }
  return { width, height, values, colMm: c.step, rowMm: s.dz };
}
export type Section = Picture & { mm: number; at: P3; cheek: P3; along: P3; half: number; top: number };
/** The cross section at `mm` along the curve: columns from the tongue side (left) to the cheek side (right), `half` mm each way; rows from the top of the scan down, every `step` mm. */
export function crossSection(s: Slices, c: Curve, mm: number, half = DEFAULTS.crossHalf, step = DEFAULTS.crossStep): Section {
  const f = curveFrame(c, mm), g = sampler(s), top = (s.nz - 1) * s.dz, width = Math.round((2 * half) / step) + 1, height = Math.floor(top / step + 1e-9) + 1, values = new Float32Array(width * height);
  for (let row = 0; row < height; row++) { const z = top - row * step; for (let col = 0; col < width; col++) { const u = -half + col * step; values[row * width + col] = g(f.at[0] + f.cheek[0] * u, f.at[1] + f.cheek[1] * u, z); } }
  return { width, height, values, colMm: step, rowMm: step, mm: f.mm, at: f.at, cheek: f.cheek, along: f.along, half, top };
}
/** Where a place in mm falls on a cross section (column, row, and its distance from the section plane in mm), and back. */
export const toSection = (q: Section, p: P3) => { const d: P3 = [p[0] - q.at[0], p[1] - q.at[1], p[2]]; return { col: (d[0] * q.cheek[0] + d[1] * q.cheek[1] + q.half) / q.colMm, row: (q.top - p[2]) / q.rowMm, off: d[0] * q.along[0] + d[1] * q.along[1] }; };
export const fromSection = (q: Section, col: number, row: number): P3 => { const u = col * q.colMm - q.half; return [q.at[0] + q.cheek[0] * u, q.at[1] + q.cheek[1] * u, q.top - row * q.rowMm]; };

// ---------- the suggested arch
/**
 * Suggests the arch on one axial slice: the voxels at or above the bone level, the largest piece of them that hangs together, then rays from the middle of
 * that piece every 3 degrees; each ray that crosses the piece gives the middle of its first crossing. The points are put in order around the middle, starting
 * after the widest gap (the open back of the arch), and 12 of them are kept, evenly spread along the line. A suggestion to correct, not a finding.
 */
export function suggestArch(s: Slices, z: number, bone: number, keep = 12): P3[] {
  const k = clip(Math.round(z / s.dz), 0, s.nz - 1), sl = s.slice(k); if (!sl) throw new Error('This slice is not loaded');
  const { nx, ny } = s, mask = new Uint8Array(nx * ny); for (let i = 0; i < mask.length; i++) mask[i] = Number(sl[i]) >= bone ? 1 : 0;
  // the largest piece of bone voxels that touch by a side
  const lab = new Int32Array(nx * ny), stack: number[] = []; let bestId = 0, bestSize = 0, id = 0;
  for (let i = 0; i < mask.length; i++) { if (!mask[i] || lab[i]) continue; id++; let size = 0; stack.push(i); lab[i] = id;
    while (stack.length) { const c = stack.pop()!, x = c % nx, y = (c / nx) | 0; size++; for (const [a, b] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) { if (a < 0 || b < 0 || a >= nx || b >= ny) continue; const o = b * nx + a; if (mask[o] && !lab[o]) { lab[o] = id; stack.push(o); } } }
    if (size > bestSize) { bestSize = size; bestId = id; } }
  if (bestSize * s.dx * s.dy < 20) throw new Error('There is too little bone on this slice to suggest an arch. Choose a slice through the jaw bone.');
  let x0 = nx, x1 = 0, y0 = ny, y1 = 0; for (let i = 0; i < lab.length; i++) if (lab[i] === bestId) { const x = i % nx, y = (i / nx) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, inside = (x: number, y: number) => { const i = Math.round(x), j = Math.round(y); return i >= 0 && j >= 0 && i < nx && j < ny && lab[j * nx + i] === bestId; };
  const hits: { a: number; p: P2 }[] = [];
  for (let deg = 0; deg < 360; deg += 3) { const a = (deg * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a); let r = 0, enter = -1;
    while (true) { const x = cx + ux * r, y = cy + uy * r; if (x < x0 - 1 || x > x1 + 1 || y < y0 - 1 || y > y1 + 1) break; const inn = inside(x, y); if (inn && enter < 0) enter = r; if (!inn && enter >= 0) { const m = (enter + r) / 2; hits.push({ a: deg, p: [(cx + ux * m) * s.dx, (cy + uy * m) * s.dy] }); break; } r += 0.25; } }
  if (hits.length < 6) throw new Error('No arch shape was found on this slice. Click the points yourself.');
  let gapAt = 0, gap = -1; hits.forEach((h, n) => { const next = hits[(n + 1) % hits.length], g = (next.a - h.a + 360) % 360 || 360; if (g > gap) { gap = g; gapAt = (n + 1) % hits.length; } });
  const ordered = [...hits.slice(gapAt), ...hits.slice(0, gapAt)].map((h) => h.p), cum = [0]; for (let n = 1; n < ordered.length; n++) cum.push(cum[n - 1] + Math.hypot(ordered[n][0] - ordered[n - 1][0], ordered[n][1] - ordered[n - 1][1]));
  const total = cum[cum.length - 1], out: P3[] = []; let j = 0;
  for (let n = 0; n < keep; n++) { const want = (total * n) / (keep - 1); while (j < cum.length - 1 && cum[j] < want - 1e-9) j++; const q = ordered[j]; out.push([r2(q[0]), r2(q[1]), r2(k * s.dz)]); }
  return out;
}

// ---------- bone thickness
export type WidthRow = { level_mm: number; cheek_mm: number | null; tongue_mm: number | null; cheek_warn: boolean; why?: string };
const sub3 = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add3 = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul3 = (a: P3, k: number): P3 => [a[0] * k, a[1] * k, a[2] * k], dot3 = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit3 = (a: P3): P3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/**
 * Bone thickness on the cheek and tongue sides. `top` is a point on the axis at the crest (for an implant: the crest mark projected on the implant's centre line),
 * `axis` points down into the bone, `radius` is the implant radius (0 for a reference line), `cheek` is the cheek direction of the curve there.
 * At each level: from the surface outwards until the grey value falls below `bone` and stays below for 0.4 mm; the place where it fell is the edge (blended between samples).
 * The width is null when the line leaves the scan first or no edge is found within 15 mm.
 */
export function boneWidths(s: Slices, top: P3, axis0: P3, radius: number, cheek0: P3, bone: number, levels: number[] = DEFAULTS.levels, cheekWarn = DEFAULTS.cheekWarn): { rows: WidthRow[]; cheek_dir: P3 } {
  const g = sampler(s), axis = unit3(axis0); let b = sub3(cheek0, mul3(axis, dot3(cheek0, axis))); if (Math.hypot(b[0], b[1], b[2]) < 1e-6) throw new Error('The implant lies along the arch curve: the cheek side cannot be told'); b = unit3(b);
  const stepMm = 0.05, run = Math.round(DEFAULTS.exitRun / stepMm);
  const edge = (c: P3, dir: P3): { w: number | null; why?: string } => {
    const at = (r: number) => g(c[0] + dir[0] * r, c[1] + dir[1] * r, c[2] + dir[2] * r); let prev = at(radius);
    if (prev !== prev) return { w: null, why: 'outside the scan' }; if (prev < bone) return { w: 0 };
    for (let n = 1; n * stepMm <= DEFAULTS.maxWidth + DEFAULTS.exitRun; n++) { const r = radius + n * stepMm, v = at(r); if (v !== v) return { w: null, why: 'outside the scan' };
      if (v < bone) { let stays = true; for (let q = 1; q <= run; q++) { const w = at(r + q * stepMm); if (w === w && w >= bone) { stays = false; break; } } if (stays) { const f = prev === v ? 0 : (prev - bone) / (prev - v), e = r - stepMm + f * stepMm - radius; return e > DEFAULTS.maxWidth ? { w: null, why: 'more than 15 mm' } : { w: r2(e) }; } }
      prev = v; }
    return { w: null, why: 'more than 15 mm' };
  };
  const rows = levels.map((h) => { const c = add3(top, mul3(axis, h)), a = edge(c, b), t = edge(c, mul3(b, -1)); const row: WidthRow = { level_mm: h, cheek_mm: a.w, tongue_mm: t.w, cheek_warn: a.w !== null && a.w < cheekWarn }; const why = a.why ?? t.why; if (why) row.why = why; return row; });
  return { rows, cheek_dir: b.map(r2) as P3 };
}
/** The crest point projected on an implant's centre line (the entry point when no crest is marked). */
export function crestOnAxis(entry: P3, tip: P3, crest?: P3 | null): P3 { if (!crest) return entry; const u = unit3(sub3(tip, entry)); return add3(entry, mul3(u, dot3(sub3(crest, entry), u))); }
/** The slices the widths of these lines will read: [lowest, highest], or null. */
export function widthSlices(lines: { top: P3; axis: P3; radius: number }[], levels: number[], g: { nz: number; dz: number }): [number, number] | null {
  let lo = Infinity, hi = -Infinity; const far = DEFAULTS.maxWidth + DEFAULTS.exitRun + 0.5;
  for (const l of lines) { const u = unit3(l.axis), sideZ = Math.sqrt(Math.max(0, 1 - u[2] * u[2])) * (l.radius + far); for (const h of levels) { const z = l.top[2] + u[2] * h; lo = Math.min(lo, z - sideZ); hi = Math.max(hi, z + sideZ); } }
  if (!Number.isFinite(lo)) return null; const a = Math.max(0, Math.floor(lo / g.dz) - 1), b = Math.min(g.nz - 1, Math.ceil(hi / g.dz) + 1); return a > b ? null : [a, b];
}
/** Width levels from the browser: up to 8 depths between 0 and 20 mm, in order. */
export function cleanLevels(v: unknown): number[] {
  if (v === undefined || v === null || (Array.isArray(v) && !v.length)) return [...DEFAULTS.levels]; if (!Array.isArray(v) || v.length > 8) throw new Error('Choose up to 8 depths for the bone thickness');
  const out = v.map(Number); if (!out.every((n) => Number.isFinite(n) && n >= 0 && n <= 20)) throw new Error('A depth for the bone thickness must be between 0 and 20 mm'); return [...new Set(out)].sort((a, b) => a - b);
}

// ---------- the nerve canal, automatic attempt
export type CanalFound = { side: string; points: P3[]; confidence: number[]; at_mm: number[]; diameter: number; mean_confidence: number };
type Cand = { u: number; z: number; score: number; rm: number };
/** Scores the dark places of one section image (`img` of w x h, columns u from -half, rows z from zTop down, every px mm) by the canal rule. */
function candidates(img: Float32Array, w: number, h: number, half: number, zTop: number, bone: number, soft: number): Cand[] {
  const { px, reach, closed: need, keep } = CANAL, dirs: P2[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]], out: Cand[] = [], span = Math.max(1, bone - soft);
  for (let row = 1; row < h - 1; row++) for (let col = 1; col < w - 1; col++) {
    const v = img[row * w + col]; if (!(v < bone)) continue;
    const r: (number | null)[] = [], wall: number[] = [];
    for (const [a, b] of dirs) { const stepLen = Math.hypot(a, b) * px, steps = Math.round(reach / stepLen); let hit: number | null = null; for (let n = 1; n <= steps; n++) { const c = col + a * n, q = row + b * n; if (c < 0 || q < 0 || c >= w || q >= h) break; const g = img[q * w + c]; if (g !== g) break; if (g >= bone) { hit = n * stepLen; const c2 = col + a * (n + 1), q2 = row + b * (n + 1); wall.push(c2 >= 0 && q2 >= 0 && c2 < w && q2 < h && img[q2 * w + c2] === img[q2 * w + c2] ? Math.max(g, img[q2 * w + c2]) : g); break; } } r.push(hit); }
    const shut = r.filter((x) => x !== null).length; if (shut < need) continue;
    let ins = 0, nin = 0; for (let dq = -1; dq <= 1; dq++) for (let dc = -1; dc <= 1; dc++) { const g = img[(row + dq) * w + col + dc]; if (g === g) { ins += g; nin++; } }
    const inside = ins / Math.max(1, nin), wallMean = wall.reduce((a, x) => a + x, 0) / wall.length, contrast = clip((wallMean - inside) / span, 0, 1);
    let cen = 0, pairs = 0; for (let d = 0; d < 4; d++) { const a = r[d], b = r[d + 4]; if (a !== null && b !== null) { cen += 1 - Math.abs(a - b) / (a + b); pairs++; } }
    const centred = pairs ? cen / pairs : 0, rm = (r.filter((x) => x !== null) as number[]).reduce((a, x) => a + x, 0) / shut;
    out.push({ u: -half + col * px, z: zTop - row * px, score: (shut / 8) * contrast * centred, rm });
  }
  out.sort((a, b) => b.score - a.score); const kept: Cand[] = [];
  for (const c of out) { if (c.score < 0.2) break; if (kept.every((k) => Math.hypot(k.u - c.u, k.z - c.z) > 1)) kept.push(c); if (kept.length >= keep) break; }
  return kept;
}
/** The best chain through the candidates of consecutive sections (dynamic programming), with "nothing here" allowed. Returns the candidate chosen per section or -1. */
function bestChain(secs: Cand[][]): number[] {
  const { accept, jump, bend, startStop } = CANAL, S = secs.length; if (!S) return [];
  const val: number[][] = [], from: number[][] = [];   // state 0: nothing; state n + 1: candidate n
  for (let i = 0; i < S; i++) { const c = secs[i], v: number[] = new Array(c.length + 1), f: number[] = new Array(c.length + 1);
    if (i === 0) { v[0] = 0; f[0] = -1; c.forEach((q, n) => { v[n + 1] = q.score - accept - startStop; f[n + 1] = -1; }); }
    else { const pv = val[i - 1], pc = secs[i - 1];
      v[0] = pv[0]; f[0] = 0; pc.forEach((_, m) => { if (pv[m + 1] > v[0]) { v[0] = pv[m + 1]; f[0] = m + 1; } });
      c.forEach((q, n) => { let best = pv[0] - startStop, bf = 0; pc.forEach((p, m) => { const d = Math.hypot(p.u - q.u, p.z - q.z); if (d > jump) return; const s = pv[m + 1] - bend * d; if (s > best) { best = s; bf = m + 1; } }); v[n + 1] = best + q.score - accept; f[n + 1] = bf; }); }
    val.push(v); from.push(f); }
  let st = 0; val[S - 1].forEach((x, n) => { if (x > val[S - 1][st]) st = n; });
  const pick = new Array(S).fill(-1); for (let i = S - 1; i >= 0; i--) { pick[i] = st - 1; st = from[i][st]; if (st < 0) st = 0; }
  return pick;
}
/**
 * The automatic attempt to find the nerve canal of the lower jaw. Sections at right angles to the curve every 1 mm; in each, the dark places closed in by bone are scored
 * (CANAL_RULE); the smoothest chain of good scores is chosen by dynamic programming; a canal is reported only for a run of at least 8 mm with a mean score of 0.5 or more.
 * With two foramen marks the search runs between them (heights from 10 mm below the lower mark to 10 mm above the higher one) and gives one canal; without marks each half
 * of the curve is searched (side A from the start of the curve, side B from the end), from 40 mm below the curve to 5 mm above it.
 */
export function findCanal(s: Slices, c: Curve, levels: { soft: number; bone: number }, foramina?: P3[] | null): { canals: CanalFound[]; sections: number; searched: { side: string; from_mm: number; to_mm: number; z: [number, number] }[] } {
  const top = (s.nz - 1) * s.dz, { every, half, px, minRun, minMean } = CANAL, g = sampler(s), jobs: { side: string; a: number; b: number; z0: number; z1: number }[] = [];
  if (foramina && foramina.length === 2) { const m = foramina.map((p) => onCurve(c, p).mm), a = Math.min(m[0], m[1]), b = Math.max(m[0], m[1]); if (b - a < minRun) throw new Error('The two foramen marks are too close together along the curve');
    jobs.push({ side: (a + b) / 2 < c.length / 2 ? 'A' : 'B', a, b, z0: Math.max(0, Math.min(foramina[0][2], foramina[1][2]) - CANAL.foramenPad), z1: Math.min(top, Math.max(foramina[0][2], foramina[1][2]) + CANAL.foramenPad) }); }
  else if (foramina && foramina.length) throw new Error('Mark both foramina, or none');
  else { const z0 = Math.max(0, c.z - CANAL.below), z1 = Math.min(top, c.z + CANAL.above); jobs.push({ side: 'A', a: 0, b: c.length / 2, z0, z1 }, { side: 'B', a: c.length / 2, b: c.length, z0, z1 }); }
  const canals: CanalFound[] = []; let sections = 0;
  for (const job of jobs) {
    const at: number[] = []; for (let mm = job.a; mm <= job.b + 1e-9; mm += every) at.push(mm);
    const w = Math.round((2 * half) / px) + 1, h = Math.max(3, Math.floor((job.z1 - job.z0) / px) + 1), secs: Cand[][] = [], frames = at.map((mm) => curveFrame(c, mm));
    for (const f of frames) { const img = new Float32Array(w * h); for (let row = 0; row < h; row++) { const z = job.z1 - row * px; for (let col = 0; col < w; col++) { const u = -half + col * px; img[row * w + col] = g(f.at[0] + f.cheek[0] * u, f.at[1] + f.cheek[1] * u, z); } } secs.push(candidates(img, w, h, half, job.z1, levels.bone, levels.soft)); }
    sections += at.length; const pick = bestChain(secs);
    let best: [number, number] | null = null;
    for (let i = 0; i < pick.length; ) { if (pick[i] < 0) { i++; continue; } let j = i; while (j + 1 < pick.length && pick[j + 1] >= 0) j++; const len = (j - i) * every, mean = pick.slice(i, j + 1).reduce((a, p, n) => a + secs[i + n][p].score, 0) / (j - i + 1);
      if (len >= minRun && mean >= minMean && (!best || len > (best[1] - best[0]) * every)) best = [i, j]; i = j + 1; }
    if (!best) continue;
    const pts: P3[] = [], conf: number[] = [], mms: number[] = [], rms: number[] = [];
    for (let i = best[0]; i <= best[1]; i++) { const q = secs[i][pick[i]], f = frames[i]; pts.push([r2(f.at[0] + f.cheek[0] * q.u), r2(f.at[1] + f.cheek[1] * q.u), r2(q.z)]); conf.push(r2(q.score)); mms.push(r2(at[i])); rms.push(q.rm); }
    rms.sort((a, b) => a - b); const dia = clip(r2(2 * rms[rms.length >> 1]), 1, 6);
    canals.push({ side: job.side, points: pts, confidence: conf, at_mm: mms, diameter: dia, mean_confidence: r2(conf.reduce((a, x) => a + x, 0) / conf.length) });
  }
  return { canals, sections, searched: jobs.map((j) => ({ side: j.side, from_mm: r2(j.a), to_mm: r2(j.b), z: [r2(j.z0), r2(j.z1)] })) };
}
/** The slices the canal search reads: [lowest, highest]. */
export function canalSlices(c: Curve, g: { nz: number; dz: number }, foramina?: P3[] | null): [number, number] {
  const top = (g.nz - 1) * g.dz; let z0: number, z1: number;
  if (foramina && foramina.length === 2) { z0 = Math.min(foramina[0][2], foramina[1][2]) - CANAL.foramenPad; z1 = Math.max(foramina[0][2], foramina[1][2]) + CANAL.foramenPad; } else { z0 = c.z - CANAL.below; z1 = c.z + CANAL.above; }
  return [Math.max(0, Math.floor(clip(z0, 0, top) / g.dz) - 1), Math.min(g.nz - 1, Math.ceil(clip(z1, 0, top) / g.dz) + 1)];
}
