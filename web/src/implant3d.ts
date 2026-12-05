/**
 * Maths for implant planning on a CBCT scan in the browser: where a place in the scan falls on each slice view, the cut along an implant,
 * and small 3D shapes (cylinders, tubes, balls) as STL so that the 3D viewer can show them beside the segmentation surfaces.
 * Places are in mm of the scan's own grid: voxel (i, j, k) has its centre at (i * dx, j * dy, k * dz), slice 0 is the lowest. The server measures in the same numbers.
 * No browser code here except typed arrays, so it can be run with plain node.
 */
import type { Volume } from './volume';

export type P3 = [number, number, number];
export type View = 'axial' | 'coronal' | 'sagittal';
export type PlanImplant = { id: string; tooth: string; diameter: number; length: number; entry: P3; tip: P3; crest?: P3 };   // crest: the dentist's crest mark for the bone thickness levels
/** side: "A" or "B". The scan does not say which is the patient's right, so no side is claimed. auto: found by the automatic attempt; no distance uses it until accepted. */
export type PlanCanal = { side: string; diameter: number; points: P3[]; auto?: boolean; accepted?: boolean; confidence?: number[] };
export type PlanMark = { kind: 'sinus' | 'root'; points: P3[] };
export type Margins = { nerve: number; sinus: number; root: number; implant: number };
export type PlanData = { cbct: { study_id: string; voxel_mm: number[]; size: number[] }; implants: PlanImplant[]; canals: PlanCanal[]; marks: PlanMark[]; margins: Margins; result?: any;
  /** Added with the panoramic curve (all optional, so plans saved before still open): the clicked arch points and the slab, the two foramen marks for the canal search,
   * vertical reference lines (their crest points), the depths for bone thickness, the warning level on the cheek side, and the bone level used. */
  curve?: { points: P3[]; slab: number; suggested?: boolean }; foramina?: P3[]; refs?: P3[]; width_levels?: number[]; cheek_warn?: number; levels?: { bone?: number; by?: string } };
export const MARGINS: Margins = { nerve: 2, sinus: 1, root: 1.5, implant: 3 }, CANAL_DIAMETER = 3;

export const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a: P3, b: P3): P3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a: P3, s: number): P3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a: P3) => Math.hypot(a[0], a[1], a[2]), cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: P3): P3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const round2 = (p: P3): P3 => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100, Math.round(p[2] * 100) / 100];

/** The picture of one view: `px` is how many picture pixels one mm takes; a picture pixel is square. */
export type Frame = { view: View; vol: Pick<Volume, 'nx' | 'ny' | 'nz' | 'dx' | 'dy' | 'dz'>; px: number };
/** Where a place in mm falls on the picture of a view (in picture pixels), and how far it is from the slice shown, along the view direction, in mm. */
export function toPicture(f: Frame, p: P3, index: number): { x: number; y: number; off: number } {
  const { vol: v, px } = f, top = (v.nz - 1) * v.dz;
  if (f.view === 'axial') return { x: (p[0] + v.dx / 2) * px, y: (p[1] + v.dy / 2) * px, off: p[2] - index * v.dz };
  if (f.view === 'coronal') return { x: (p[0] + v.dx / 2) * px, y: (top - p[2] + v.dz / 2) * px, off: p[1] - index * v.dy };
  return { x: (p[1] + v.dy / 2) * px, y: (top - p[2] + v.dz / 2) * px, off: p[0] - index * v.dx };
}
/** The place in mm under a picture pixel of a view. The third number (along the view direction) is `depth` when given, otherwise the slice shown. */
export function fromPicture(f: Frame, x: number, y: number, index: number, depth?: number): P3 {
  const { vol: v, px } = f, top = (v.nz - 1) * v.dz, a = x / px, b = y / px;
  if (f.view === 'axial') return [a - v.dx / 2, b - v.dy / 2, depth ?? index * v.dz];
  if (f.view === 'coronal') return [a - v.dx / 2, depth ?? index * v.dy, top - (b - v.dz / 2)];
  return [depth ?? index * v.dx, a - v.dy / 2, top - (b - v.dz / 2)];
}
/** The number along the view direction of a place (z for axial, y for coronal, x for sagittal). */
export const depthOf = (view: View, p: P3) => (view === 'axial' ? p[2] : view === 'coronal' ? p[1] : p[0]);
const NORMAL: Record<View, P3> = { axial: [0, 0, 1], coronal: [0, 1, 0], sagittal: [1, 0, 0] };

/** The outline of an implant (a cylinder) as seen in a view: the two long sides, the two end ovals, and whether the slice shown cuts through it. */
export function implantOutline(f: Frame, im: { entry: P3; tip: P3; diameter: number }, index: number) {
  const a = toPicture(f, im.entry, index), b = toPicture(f, im.tip, index), R = (im.diameter / 2) * f.px, u = unit(sub(im.tip, im.entry)), lean = Math.abs(dot(u, NORMAL[f.view]));
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy), ang = l > 1e-6 ? Math.atan2(dy, dx) : 0, nx = l > 1e-6 ? -dy / l : 0, ny = l > 1e-6 ? dx / l : 1;
  const lo = Math.min(a.off, b.off) - im.diameter / 2, hi = Math.max(a.off, b.off) + im.diameter / 2;
  return { a, b, R, minor: R * lean, angle: ang, sides: [[a.x + nx * R, a.y + ny * R, b.x + nx * R, b.y + ny * R], [a.x - nx * R, a.y - ny * R, b.x - nx * R, b.y - ny * R]], cut: lo <= 0 && hi >= 0 };
}

/** Two unit directions at right angles to the implant: the first as close to "across the scan" (x) as it can be, so that the cut at 0 degrees runs from side to side. */
export function sideways(u: P3): [P3, P3] { const pick: P3 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], v = unit(sub(pick, mul(u, dot(pick, u)))), w = cross(u, v); return [v, w]; }
/** The grey value at a place in mm, blended from the eight voxels around it; `outside` when the place is not in the scan. */
export function greyAt(v: Volume, p: P3, outside: number): number {
  const x = p[0] / v.dx, y = p[1] / v.dy, z = p[2] / v.dz; if (x < 0 || y < 0 || z < 0 || x > v.nx - 1 || y > v.ny - 1 || z > v.nz - 1) return outside;
  const i = Math.min(v.nx - 2, Math.floor(x)), j = Math.min(v.ny - 2, Math.floor(y)), k = Math.min(v.nz - 2, Math.floor(z)), fx = x - i, fy = y - j, fz = z - k, n = v.nx * v.ny, o = k * n + j * v.nx + i, d = v.data;
  const lowPlane = (d[o] * (1 - fx) + d[o + 1] * fx) * (1 - fy) + (d[o + v.nx] * (1 - fx) + d[o + v.nx + 1] * fx) * fy, highPlane = (d[o + n] * (1 - fx) + d[o + n + 1] * fx) * (1 - fy) + (d[o + n + v.nx] * (1 - fx) + d[o + n + v.nx + 1] * fx) * fy;
  return lowPlane * (1 - fz) + highPlane * fz;
}
export const CUT = { half: 14, above: 6, below: 6, step: 0.2 };   // the cut along an implant: 14 mm to each side, 6 mm above the entry and beyond the tip, one value every 0.2 mm
/**
 * A flat cut through the scan that contains the implant's centre line, turned `deg` degrees around the implant.
 * The entry is near the top of the picture. Returns the values, the picture size, and where the implant sits in it.
 */
export function cutAlong(v: Volume, im: { entry: P3; tip: P3; length: number }, deg: number) {
  const u = unit(sub(im.tip, im.entry)), [s0, s1] = sideways(u), ang = (deg * Math.PI) / 180, s: P3 = add(mul(s0, Math.cos(ang)), mul(s1, Math.sin(ang)));
  const width = Math.round((2 * CUT.half) / CUT.step) + 1, height = Math.round((im.length + CUT.above + CUT.below) / CUT.step) + 1, values = new Float32Array(width * height);
  for (let r = 0; r < height; r++) { const h = r * CUT.step - CUT.above, c = add(im.entry, mul(u, h)); for (let q = 0; q < width; q++) values[r * width + q] = greyAt(v, add(c, mul(s, q * CUT.step - CUT.half)), v.min); }
  return { values, width, height, u, s, normal: cross(u, s), centre: (width - 1) / 2, entryRow: CUT.above / CUT.step, tipRow: (CUT.above + im.length) / CUT.step, perMm: 1 / CUT.step };
}
/** Where the pieces of a chain of points pass through the plane of a cut: picture places (column, row) for each crossing. */
export function crossings(points: P3[], cut: { u: P3; s: P3; normal: P3; centre: number; entryRow: number; perMm: number }, entry: P3): number[][] {
  const out: number[][] = [], side = (p: P3) => dot(sub(p, entry), cut.normal), place = (p: P3) => [cut.centre + dot(sub(p, entry), cut.s) * cut.perMm, cut.entryRow + dot(sub(p, entry), cut.u) * cut.perMm];
  if (points.length === 1 && Math.abs(side(points[0])) < 0.5) out.push(place(points[0]));
  for (let i = 0; i + 1 < points.length; i++) { const a = side(points[i]), b = side(points[i + 1]); if (a === 0 && b === 0) { out.push(place(points[i]), place(points[i + 1])); continue; } if (a * b > 0) continue; const t = a / (a - b); out.push(place(add(points[i], mul(sub(points[i + 1], points[i]), t)))); }
  return out;
}

// ---------- small shapes for the 3D viewer. The viewer turns the scan so that "up" is its y axis: (x, y, z) of the scan becomes (x, z, -y), the same turn the segmentation surfaces get.
const turned = (p: P3): P3 => [p[0], p[2], -p[1]];
/** Triangles of a closed cylinder from `a` to `b` with radius `r`, as a flat list of corner places (9 numbers per triangle), in viewer axes. */
export function cylinderTriangles(a: P3, b: P3, r: number, sides = 28): number[] {
  const u = unit(sub(b, a)), [v, w] = sideways(u), ring = (c: P3) => Array.from({ length: sides }, (_, q) => { const g = (2 * Math.PI * q) / sides; return add(c, add(mul(v, r * Math.cos(g)), mul(w, r * Math.sin(g)))); }), A = ring(a), B = ring(b), out: number[] = [], tri = (p: P3, q: P3, s: P3) => out.push(...turned(p), ...turned(q), ...turned(s));
  for (let q = 0; q < sides; q++) { const n = (q + 1) % sides; tri(A[q], A[n], B[n]); tri(A[q], B[n], B[q]); tri(a, A[n], A[q]); tri(b, B[q], B[n]); }
  return out;
}
/** Triangles of a small ball, in viewer axes. */
export function ballTriangles(c: P3, r: number, rings = 8, sides = 12): number[] {
  const at = (i: number, j: number): P3 => { const th = (Math.PI * i) / rings, ph = (2 * Math.PI * j) / sides; return [c[0] + r * Math.sin(th) * Math.cos(ph), c[1] + r * Math.sin(th) * Math.sin(ph), c[2] + r * Math.cos(th)]; }, out: number[] = [];
  for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) { const p = at(i, j), q = at(i + 1, j), s = at(i + 1, j + 1), t = at(i, j + 1); if (i > 0) out.push(...turned(p), ...turned(q), ...turned(t)); if (i < rings - 1) out.push(...turned(q), ...turned(s), ...turned(t)); }
  return out;
}
/** A tube along a chain of points: a cylinder per piece and a ball at every point, so bends are closed. A single point gives a ball. */
export function tubeTriangles(points: P3[], r: number): number[] { const out: number[] = []; for (let i = 0; i < points.length; i++) { out.push(...ballTriangles(points[i], r)); if (i + 1 < points.length && len(sub(points[i + 1], points[i])) > 1e-6) out.push(...cylinderTriangles(points[i], points[i + 1], r, 16)); } return out; }
/** Binary STL (the usual file for 3D surfaces) from a flat list of triangle corners. */
export function stlOf(tris: number[]): ArrayBuffer {
  const n = Math.floor(tris.length / 9), buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf); dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) { const o = 84 + t * 50, p = tris.slice(t * 9, t * 9 + 9), e1: P3 = [p[3] - p[0], p[4] - p[1], p[5] - p[2]], e2: P3 = [p[6] - p[0], p[7] - p[1], p[8] - p[2]], nn = unit(cross(e1, e2)); for (let i = 0; i < 3; i++) dv.setFloat32(o + i * 4, nn[i], true); for (let i = 0; i < 9; i++) dv.setFloat32(o + 12 + i * 4, p[i], true); }
  return buf;
}
