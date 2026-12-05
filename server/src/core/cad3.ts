/**
 * Restoration design, stage 3: a crown shape from the tooth library, placed on the margin line by fixed rules.
 * This is geometry, not AI. It fits the cervical outline of a generic crown to the marked margin. It does NOT look at the neighbouring teeth,
 * the opposing teeth or the thickness of the material. Those are left to the lab or the dentist.
 */
import { BadRequestException } from '@nestjs/common';
import { CROWNS, CrownShape } from './crownlib';

export type V3 = [number, number, number];
export type CrownTransform = { centre: V3; axis: V3; long: V3; across: V3; scale: V3; turn: number };
export type CrownAdjust = { dx?: number; dy?: number; dz?: number; rot?: number; scale?: number; height?: number; flip?: boolean };
export const SCALE_RANGE: [number, number] = [0.6, 1.6];
export const WARN = {
  few: 'Fewer than 6 margin points: the size and the direction of the margin are rough. Add points around the preparation',
  noDirection: 'No insertion direction is set: the crown axis was taken from the margin plane and may point the wrong way. Set the insertion direction or turn the crown over',
  notFlat: 'The margin points are far from one plane. Check the points',
  scale: 'The crown had to be scaled outside the natural range (0.6 to 1.6). Check that the scan is in millimetres and that the points go around one tooth',
  round: 'The margin is almost round, so the turn about the axis is a guess. Turn the crown with the slider',
  tilt: 'The insertion direction is far from the direction the margin plane faces. Check the direction',
  wisdom: 'The library has no wisdom teeth: the second molar of the same side is used',
};

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]), unit = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const sig = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(7)) : 0), sig3 = (a: V3): V3 => [sig(a[0]), sig(a[1]), sig(a[2])];
type M3 = [V3, V3, V3];   // rows
const mm = (a: M3, b: M3): M3 => [0, 1, 2].map((i) => [0, 1, 2].map((j) => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j])) as M3;
const rz = (t: number): M3 => [[Math.cos(t), -Math.sin(t), 0], [Math.sin(t), Math.cos(t), 0], [0, 0, 1]];
const apply = (m: M3, p: V3): V3 => [dot(m[0], p), dot(m[1], p), dot(m[2], p)];

/** Eigenvectors of a symmetric 3 by 3 matrix (Jacobi turns), largest spread first. */
function eigen3(c: number[][]): { values: number[]; vectors: V3[] } {
  const a = c.map((r) => [...r]), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 60; sweep++) {
    let p = 0, q = 1; for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) { p = i; q = j; }
    if (Math.abs(a[p][q]) < 1e-18 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) || 1)) break;
    const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), cs = Math.cos(th), sn = Math.sin(th);
    for (let k = 0; k < 3; k++) { const kp = a[k][p], kq = a[k][q]; a[k][p] = cs * kp - sn * kq; a[k][q] = sn * kp + cs * kq; }
    for (let k = 0; k < 3; k++) { const pk = a[p][k], qk = a[q][k]; a[p][k] = cs * pk - sn * qk; a[q][k] = sn * pk + cs * qk; }
    for (let k = 0; k < 3; k++) { const kp = v[k][p], kq = v[k][q]; v[k][p] = cs * kp - sn * kq; v[k][q] = sn * kp + cs * kq; }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return { values: order.map((i) => a[i][i]), vectors: order.map((i) => unit([v[0][i], v[1][i], v[2][i]])) };
}

/** The 4 by 4 matrix (column order, as three.js stores it) that puts a library crown on the scan, with the adjustments of the user on top of the proposal. */
export function crownMatrix(t: CrownTransform, adj: CrownAdjust = {}): number[] {
  const k = adj.scale ?? 1, hk = adj.height ?? 1, frame: M3 = [[t.long[0], t.across[0], t.axis[0]], [t.long[1], t.across[1], t.axis[1]], [t.long[2], t.across[2], t.axis[2]]];
  const flip: M3 = adj.flip ? [[1, 0, 0], [0, -1, 0], [0, 0, -1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]], size: M3 = [[t.scale[0] * k, 0, 0], [0, t.scale[1] * k, 0], [0, 0, t.scale[2] * k * hk]];
  const l = mm(mm(mm(mm(frame, rz(((adj.rot ?? 0) * Math.PI) / 180)), flip), size), rz(t.turn));
  const p = add(add(add(t.centre, mul(t.long, adj.dx ?? 0)), mul(t.across, adj.dy ?? 0)), mul(t.axis, adj.dz ?? 0));
  return [l[0][0], l[1][0], l[2][0], 0, l[0][1], l[1][1], l[2][1], 0, l[0][2], l[1][2], l[2][2], 0, p[0], p[1], p[2], 1].map(sig);
}
const at = (m: number[], p: V3): V3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
function distToSegment(p: V3, a: V3, b: V3) { const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1))); return len(sub(p, add(a, mul(ab, t)))); }
/** How far every margin point is from the cervical outline of the placed crown: the largest and the mean distance, in scan units. */
export function outlineGap(margin: V3[], shape: CrownShape, matrix: number[]) {
  const ring = shape.outline.map((o) => at(matrix, [o[0], o[1], 0])), d = margin.map((p) => Math.min(...ring.map((a, i) => distToSegment(p, a, ring[(i + 1) % ring.length]))));
  return { largest: Math.max(...d), mean: d.reduce((s, x) => s + x, 0) / d.length };
}

/**
 * Places one library crown on a margin line.
 *  centre: the area centre of the margin outline;  axis: the insertion direction (or, without one, the direction the margin plane faces);
 *  size: the cervical outline of the crown is stretched to the width and the depth of the margin, measured along the long and the short direction of the margin;
 *  turn: the long direction of the crown outline is laid on the long direction of the margin. Of the two ways round, the one with the smaller gap is kept.
 */
export function proposeCrown(marginIn: any, directionIn: any, shape: CrownShape) {
  if (!Array.isArray(marginIn) || marginIn.length < 3 || marginIn.some((p) => !Array.isArray(p) || p.length < 3 || p.slice(0, 3).some((v: any) => typeof v !== 'number' || !Number.isFinite(v)))) throw new BadRequestException('Mark at least 3 margin points around the preparation first');
  if (marginIn.length > 500) throw new BadRequestException('Too many margin points');
  const pts: V3[] = marginIn.map((p: number[]) => [p[0], p[1], p[2]]), n = pts.length, mean = mul(pts.reduce((s, p) => add(s, p), [0, 0, 0] as V3), 1 / n), warnings: string[] = [];
  const cov = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const p of pts) { const d = sub(p, mean); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cov[i][j] += d[i] * d[j] / n; }
  const eig = eigen3(cov); if (!(eig.values[1] > 1e-9 * eig.values[0]) || !(eig.values[0] > 0)) throw new BadRequestException('The margin points lie on one line. Mark points all around the preparation');
  let normal = eig.vectors[2];
  const dirOk = Array.isArray(directionIn) && directionIn.length >= 3 && directionIn.slice(0, 3).every((v: any) => typeof v === 'number' && Number.isFinite(v)) && len(directionIn as V3) > 1e-9;
  // the direction the margin plane faces can be trusted only when the points are clearly flatter in one direction than in the other two
  const flatEnough = eig.values[2] < 0.6 * eig.values[1];
  let axis: V3, tilt: number | null = null;
  if (dirOk) { axis = unit([directionIn[0], directionIn[1], directionIn[2]]); if (dot(normal, axis) < 0) normal = mul(normal, -1); if (flatEnough) tilt = (Math.acos(Math.min(1, Math.abs(dot(normal, axis)))) * 180) / Math.PI; }
  else { const big = [0, 1, 2].sort((i, j) => Math.abs(normal[j]) - Math.abs(normal[i]))[0]; if (normal[big] < 0) normal = mul(normal, -1); axis = normal; warnings.push(WARN.noDirection); }

  // the margin seen along the axis
  const seed: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], e1 = unit(sub(seed, mul(axis, dot(seed, axis)))), e2 = cross(axis, e1);
  const flat = pts.map((p) => { const d = sub(p, mean); return [dot(d, e1), dot(d, e2)]; });
  let area = 0, cx = 0, cy = 0; for (let i = 0; i < n; i++) { const [x0, y0] = flat[i], [x1, y1] = flat[(i + 1) % n], w = x0 * y1 - x1 * y0; area += w; cx += (x0 + x1) * w; cy += (y0 + y1) * w; }
  const spread = Math.sqrt(eig.values[0]); if (Math.abs(area) > 1e-6 * spread * spread) { cx /= 3 * area; cy /= 3 * area; } else { cx = 0; cy = 0; }
  const centre = add(add(mean, mul(e1, cx)), mul(e2, cy));
  // long direction: the outline is walked in even steps so that points clicked close together do not pull it
  const seg = flat.map((p, i) => Math.hypot(flat[(i + 1) % n][0] - p[0], flat[(i + 1) % n][1] - p[1])), per = seg.reduce((s, v) => s + v, 0), walk: number[][] = [];
  for (let k = 0, j = 0, run = 0; k < 96; k++) { const want = (per * k) / 96; while (j < n - 1 && run + seg[j] < want) { run += seg[j]; j++; } const f = seg[j] ? (want - run) / seg[j] : 0, p = flat[j], q = flat[(j + 1) % n]; walk.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); }
  const mx = walk.reduce((s, p) => s + p[0], 0) / walk.length, my = walk.reduce((s, p) => s + p[1], 0) / walk.length; let sxx = 0, sxy = 0, syy = 0; for (const p of walk) { sxx += (p[0] - mx) ** 2; sxy += (p[0] - mx) * (p[1] - my); syy += (p[1] - my) ** 2; }
  let phi = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const extent = (a: number) => { const v = flat.map((p) => p[0] * Math.cos(a) + p[1] * Math.sin(a)); return Math.max(...v) - Math.min(...v); };
  let width = extent(phi), depth = extent(phi + Math.PI / 2); if (depth > width) { phi += Math.PI / 2; [width, depth] = [depth, width]; }
  if (!(depth > 0.1 * width)) throw new BadRequestException('Seen along the insertion direction the margin is a thin line. Set the insertion direction again, looking at the preparation from the biting side');
  const long = unit(add(mul(e1, Math.cos(phi)), mul(e2, Math.sin(phi)))), across = cross(axis, long);
  const sl = width / shape.long, ss = depth / shape.short, sh = Math.sqrt(sl * ss), scale: V3 = [sl, ss, sh];

  // the two ways round: keep the one whose outline lies closer to the margin points
  const options = [-shape.angle, Math.PI - shape.angle].map((turn) => { const t: CrownTransform = { centre, axis, long, across, scale, turn }, matrix = crownMatrix(t); return { t, matrix, gap: outlineGap(pts, shape, matrix) }; });
  const pick = options[1].gap.largest < options[0].gap.largest - 1e-9 ? options[1] : options[0];
  // the numbers sent to the screen are rounded first and the matrix is built from the rounded numbers, so the screen can rebuild exactly the same matrix
  const transform: CrownTransform = { centre: sig3(centre), axis: sig3(axis), long: sig3(long), across: sig3(across), scale: sig3(scale), turn: sig(pick.t.turn) }, matrix = crownMatrix(transform), gap = outlineGap(pts, shape, matrix);
  const outOfPlane = Math.max(...pts.map((p) => Math.abs(dot(sub(p, mean), flatEnough ? normal : axis))));
  if (n < 6) warnings.push(WARN.few);
  if (!flatEnough || outOfPlane > 0.25 * ((width + depth) / 2)) warnings.push(WARN.notFlat);
  if (tilt !== null && tilt > 40) warnings.push(WARN.tilt);
  if (scale.some((s) => s < SCALE_RANGE[0] || s > SCALE_RANGE[1])) warnings.push(WARN.scale);
  if (width / depth < 1.1) warnings.push(WARN.round);
  return {
    method: 'rules' as const,
    transform: { ...transform, matrix },
    fit: { points: n, width: sig(width), depth: sig(depth), scale: sig(sh), scale_long: sig(sl), scale_short: sig(ss), largest_gap: sig(gap.largest), mean_gap: sig(gap.mean), out_of_plane: sig(outOfPlane), tilt_deg: tilt === null ? null : Math.round(tilt * 10) / 10, crown_height: sig(shape.height * sh), units: 'scan units' },
    warnings,
    checked: { margin_outline: true, contacts: false, bite: false, thickness: false },
  };
}

/** The library crown for an FDI tooth number. Wisdom teeth are not in the library, so they use the second molar. */
export function libraryCrown(toothIn: any) {
  const tooth = String(toothIn ?? '').trim(); if (!/^[1-4][1-8]$/.test(tooth)) throw new BadRequestException('Choose a permanent tooth number from 11 to 48. The library has permanent teeth only');
  const libraryTooth = tooth[1] === '8' ? `${tooth[0]}7` : tooth, shape = CROWNS[libraryTooth]; if (!shape) throw new BadRequestException('This tooth is not in the crown library');
  return { tooth, libraryTooth, shape };
}
export function proposeForTooth(margin: any, direction: any, toothIn: any) {
  const { tooth, libraryTooth, shape } = libraryCrown(toothIn), p = proposeCrown(margin, direction, shape);
  if (libraryTooth !== tooth) p.warnings.push(WARN.wisdom);
  return { tooth, library_tooth: libraryTooth, crown_file: `/crowns/${libraryTooth}.stl`, ...p, note: 'Shape proposal from a generic tooth library, fitted to the margin line by rules. Contacts, bite and thickness are not checked. The lab or the dentist finishes the design.' };
}
