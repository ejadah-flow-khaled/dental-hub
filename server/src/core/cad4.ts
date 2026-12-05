/**
 * Restoration design: checks of a placed crown, measured on meshes by distances. Not a design and not AI.
 *
 *  contacts:  the signed distance between the crown's outer surface and each neighbouring tooth the dentist clicked on the scan
 *             (positive: a gap; negative: the crown goes into the neighbour by that much);
 *  bite:      with a scan of the opposing jaw already in its bite position (as intraoral scanners export it; we do not align bites),
 *             the clearance from the crown's biting surface to the opposing teeth along the insertion direction;
 *  thickness: the space between the crown's outer surface and the prepared tooth on the scan, along the crown's surface normals.
 *             The library crown is an outer surface only, so this is the room left for material between the outside of the crown
 *             and the prepared tooth, not the thickness of a finished crown with a cement space;
 *  undercut:  parts of the prepared tooth that cannot be seen from the insertion direction (a ray from each part along the
 *             insertion direction meets the prepared tooth again).
 *
 * Every number is measured in the units of the scan and turned into millimetres with mm_per_unit (1 for intraoral scans, which are in mm).
 * Nothing is segmented automatically: the prepared tooth is the part of the scan inside the margin line, and a neighbour is the part of the
 * scan around the point the dentist clicked.
 */
import { BadRequestException } from '@nestjs/common';

export type V3 = [number, number, number];
/** A triangle soup: 9 numbers per triangle (three corners). */
export type Tris = Float32Array;

// ---------- the limits, all editable on the screen. None of the defaults below is a clinical rule: see docs/CAD-STAGE3.md
export type Material = 'zirconia' | 'lithium_disilicate' | 'metal_ceramic' | 'other';
/** Minimum room for material in mm, per material. Sources: docs/CAD-STAGE3.md section "Thickness defaults". */
export const MATERIAL_MIN: Record<Material, { mm: number; source: string }> = {
  zirconia: { mm: 0.8, source: '3M Chairside Zirconia quick start guide: minimum wall thickness 0.8 mm (other zirconias differ)' },
  lithium_disilicate: { mm: 1.0, source: 'Ivoclar IPS e.max CAD monolithic solutions: minimally invasive crowns 1 mm or more' },
  metal_ceramic: { mm: 1.5, source: 'Pending source' },
  other: { mm: 1.0, source: 'Pending source' },
};
export type Limits = { contact_tight: number; contact_open: number; bite_high: number; bite_contact: number; min_thickness: number };
/** Contact and bite defaults in mm. Pending source: chosen so that a small overlap or a small gap still counts as touching. */
export const DEFAULT_LIMITS: Omit<Limits, 'min_thickness'> = { contact_tight: 0.05, contact_open: 0.1, bite_high: 0.05, bite_contact: 0.1 };
export const CHECK_NOTE = 'Checked by distances on the scan. Not a design. The lab or the dentist corrects the crown.';
export const NO_BITE = 'No scan of the opposing jaw was added, so the bite cannot be checked. Add the scan of the opposing jaw, already in its bite position.';
export const WARN4 = {
  units: 'The margin is {} mm wide at this scale. Check that the scan is in millimetres, or set how many millimetres one unit of the scan is',
  noNeighbour: 'No neighbouring tooth was marked on this side, so this contact is not checked',
  neighbourFar: 'The marked neighbour is far from the crown: no part of it was found near the crown',
  noPrep: 'No part of the scan was found inside the margin line, so the thickness and the undercut cannot be checked. Check the margin points and the insertion direction',
  thicknessMissed: 'Most of the crown found no prepared tooth beneath it. The thickness is shown only where the prepared tooth was found',
};

// ---------- reading STL
/** Reads a binary or text STL file into a triangle soup. */
export function parseStl(buf: Buffer, maxTriangles = 3_000_000): Tris {
  if (buf.length >= 84) {
    const n = buf.readUInt32LE(80);
    if (84 + n * 50 === buf.length) {
      if (n > maxTriangles) throw new BadRequestException('This scan has too many triangles to check here');
      const out = new Float32Array(n * 9);
      for (let i = 0; i < n; i++) { const o = 84 + i * 50 + 12; for (let k = 0; k < 9; k++) out[i * 9 + k] = buf.readFloatLE(o + k * 4); }
      return out;
    }
  }
  const text = buf.toString('latin1'); if (!/^\s*solid/i.test(text) || !/vertex/i.test(text)) throw new BadRequestException('This file is not an STL scan');
  const nums: number[] = []; const rx = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g; let m: RegExpExecArray | null;
  while ((m = rx.exec(text))) { nums.push(Number(m[1]), Number(m[2]), Number(m[3])); if (nums.length > maxTriangles * 9) throw new BadRequestException('This scan has too many triangles to check here'); }
  if (!nums.length || nums.length % 9) throw new BadRequestException('This file is not an STL scan');
  return Float32Array.from(nums);
}
/** Writes a triangle soup as a binary STL (used by the tests and the browser check to build scans). */
export function writeStl(t: Tris): Buffer {
  const n = t.length / 9, b = Buffer.alloc(84 + n * 50); b.write('Dental Hub test mesh', 0); b.writeUInt32LE(n, 80);
  for (let i = 0; i < n; i++) { const o = 84 + i * 50 + 12; for (let k = 0; k < 9; k++) b.writeFloatLE(t[i * 9 + k], o + k * 4); }
  return b;
}
/** Moves a triangle soup by a 4 by 4 matrix in column order (three.js order). */
export function moveTris(t: Tris, m: number[]): Tris {
  const out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) { const x = t[i], y = t[i + 1], z = t[i + 2]; out[i] = m[0] * x + m[4] * y + m[8] * z + m[12]; out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]; out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]; }
  return out;
}

// ---------- small vector help
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]), unit = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
const corner = (t: Tris, i: number, k: number): V3 => [t[i * 9 + k * 3], t[i * 9 + k * 3 + 1], t[i * 9 + k * 3 + 2]];
const centroid = (t: Tris, i: number): V3 => mul(add(add(corner(t, i, 0), corner(t, i, 1)), corner(t, i, 2)), 1 / 3);
const faceNormal = (t: Tris, i: number): V3 => { const a = corner(t, i, 0); return cross(sub(corner(t, i, 1), a), sub(corner(t, i, 2), a)); };
const r3 = (v: number) => Math.round(v * 1000) / 1000, p3 = (p: V3): V3 => [r3(p[0]), r3(p[1]), r3(p[2])];

/** The closest point of triangle abc to p (Ericson, Real-Time Collision Detection, 5.1.5). */
export function closestOnTri(p: V3, a: V3, b: V3, c: V3): V3 {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, mul(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, mul(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, mul(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc); return add(a, add(mul(ab, vb * den), mul(ac, vc * den)));
}
/** Where the line o + s·d meets triangle abc, strictly inside it (an edge or a corner does not count). Both signs of s. */
export function lineTri(o: V3, d: V3, a: V3, b: V3, c: V3): number | null {
  const e1 = sub(b, a), e2 = sub(c, a), h = cross(d, e2), det = dot(e1, h); if (Math.abs(det) < 1e-12 * (len(e1) * len(e2) || 1)) return null;
  const f = 1 / det, s = sub(o, a), u = f * dot(s, h); if (u <= 1e-7 || u >= 1 - 1e-7) return null;
  const q = cross(s, e1), v = f * dot(d, q); if (v <= 1e-7 || u + v >= 1 - 1e-7) return null;
  return f * dot(e2, q);
}

// ---------- a grid of triangles for fast searches
export class TriGrid {
  private cells = new Map<string, number[]>(); readonly cell: number;
  constructor(readonly t: Tris, readonly ids: number[], cell?: number) {
    let ext = 0; for (const i of ids) for (let k = 0; k < 3; k++) { const a = corner(t, i, k), b = corner(t, i, (k + 1) % 3); ext += len(sub(a, b)); }
    this.cell = cell ?? Math.max(1e-9, (ext / Math.max(1, ids.length * 3)) * 2);
    for (const i of ids) { const [lo, hi] = this.box(i); for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) { const k = `${x},${y},${z}`; const l = this.cells.get(k); if (l) l.push(i); else this.cells.set(k, [i]); } }
  }
  private key = (p: V3) => [Math.floor(p[0] / this.cell), Math.floor(p[1] / this.cell), Math.floor(p[2] / this.cell)];
  private box(i: number): [number[], number[]] { const a = corner(this.t, i, 0), b = corner(this.t, i, 1), c = corner(this.t, i, 2); return [this.key([Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])]), this.key([Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])])]; }
  /** The closest triangle point to p within maxR, searched ring by ring. */
  closest(p: V3, maxR: number): { q: V3; tri: number; d: number } | null {
    const c = this.key(p), R = Math.ceil(maxR / this.cell) + 1; let best: { q: V3; tri: number; d: number } | null = null; const seen = new Set<number>();
    for (let r = 0; r <= R; r++) {
      if (best && best.d < (r - 1) * this.cell) break;
      for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== r) continue;
        const l = this.cells.get(`${c[0] + x},${c[1] + y},${c[2] + z}`); if (!l) continue;
        for (const i of l) { if (seen.has(i)) continue; seen.add(i); const q = closestOnTri(p, corner(this.t, i, 0), corner(this.t, i, 1), corner(this.t, i, 2)), d = len(sub(p, q)); if (d <= maxR && (!best || d < best.d)) best = { q, tri: i, d }; }
      }
    }
    return best;
  }
  /** Every place where the line o + s·d (d of length 1) meets a triangle, for s between -reach and +reach. */
  line(o: V3, d: V3, reach: number): { s: number; tri: number }[] {
    const out: { s: number; tri: number }[] = [], seen = new Set<number>(), step = this.cell / 2;
    for (let s = -reach; s <= reach + step; s += step) {
      const c = this.key(add(o, mul(d, s)));
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
        const l = this.cells.get(`${c[0] + x},${c[1] + y},${c[2] + z}`); if (!l) continue;
        for (const i of l) { if (seen.has(i)) continue; seen.add(i); const h = lineTri(o, d, corner(this.t, i, 0), corner(this.t, i, 1), corner(this.t, i, 2)); if (h !== null && Math.abs(h) <= reach) out.push({ s: h, tri: i }); }
      }
    }
    return out;
  }
}

// ---------- parts of the scan
/** The triangles of the scan around a clicked point: those connected to the triangle under the click, with their centre within radius. */
export function regionAround(t: Tris, at: V3, radius: number): number[] {
  const n = t.length / 9; if (!n) return [];
  const q = (v: V3) => `${Math.round(v[0] * 1e5)},${Math.round(v[1] * 1e5)},${Math.round(v[2] * 1e5)}`;
  let seed = -1, bestD = Infinity; const near: number[] = [];
  for (let i = 0; i < n; i++) { const c = centroid(t, i), d = len(sub(c, at)); if (d <= radius) near.push(i); const cd = len(sub(closestOnTri(at, corner(t, i, 0), corner(t, i, 1), corner(t, i, 2)), at)); if (cd < bestD) { bestD = cd; seed = i; } }
  if (seed < 0 || bestD > radius) return [];
  const byVertex = new Map<string, number[]>(); for (const i of near) for (let k = 0; k < 3; k++) { const key = q(corner(t, i, k)); const l = byVertex.get(key); if (l) l.push(i); else byVertex.set(key, [i]); }
  const inNear = new Set(near), out = new Set<number>([seed]), stack = [seed]; if (!inNear.has(seed)) return [seed];
  while (stack.length) { const i = stack.pop()!; for (let k = 0; k < 3; k++) for (const j of byVertex.get(q(corner(t, i, k))) ?? []) if (!out.has(j)) { out.add(j); stack.push(j); } }
  return [...out];
}
/** A frame across the insertion direction, and the margin seen along it. */
function frameOf(axis: V3) { const seed: V3 = Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], e1 = unit(sub(seed, mul(axis, dot(seed, axis)))), e2 = cross(axis, e1); return { e1, e2 }; }
function inside(poly: number[][], x: number, y: number) { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; }
/** The prepared tooth: the triangles of the scan whose centre lies inside the margin line seen along the insertion direction, from a little below the margin up,
 *  in connected pieces of the scan that reach down to within 0.3 margin widths of the margin (so that opposing teeth in the same file are left out). */
export function preparedRegion(t: Tris, margin: V3[], axis: V3): number[] {
  const { e1, e2 } = frameOf(axis), poly = margin.map((p) => [dot(p, e1), dot(p, e2)]), hs = margin.map((p) => dot(p, axis));
  const width = Math.max(...poly.map((a) => Math.max(...poly.map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))))), lo = Math.min(...hs) - 0.15 * width, hi = Math.max(...hs) + 2.5 * width, out: number[] = [];
  for (let i = 0; i < t.length / 9; i++) { const c = centroid(t, i), h = dot(c, axis); if (h < lo || h > hi) continue; if (inside(poly, dot(c, e1), dot(c, e2))) out.push(i); }
  // a file that holds both jaws (as the anatomy atlas does) would bring the opposing teeth into the outline: keep only the connected pieces that reach down to the margin
  const q = (v: V3) => `${Math.round(v[0] * 1e5)},${Math.round(v[1] * 1e5)},${Math.round(v[2] * 1e5)}`, up = out.map((_, k) => k), find = (a: number): number => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; }, byKey = new Map<string, number>();
  out.forEach((i, k) => { for (let c = 0; c < 3; c++) { const key = q(corner(t, i, c)), o = byKey.get(key); if (o === undefined) byKey.set(key, k); else up[find(k)] = find(o); } });
  const low = new Map<number, number>(); out.forEach((i, k) => { const r = find(k), h = Math.min(...[0, 1, 2].map((c) => dot(corner(t, i, c), axis))); low.set(r, Math.min(low.get(r) ?? Infinity, h)); });
  const reach = Math.max(...hs) + 0.3 * width; return out.filter((_, k) => (low.get(find(k)) ?? Infinity) <= reach);
}

// ---------- the crown's outer surface as points with outward directions
export type Sample = { p: V3; n: V3 };
export function crownSamples(t: Tris): { samples: Sample[]; centre: V3; size: number } {
  const n = t.length / 9, verts = new Map<string, { p: V3; n: V3 }>(), q = (v: V3) => `${Math.round(v[0] * 1e5)},${Math.round(v[1] * 1e5)},${Math.round(v[2] * 1e5)}`;
  let centre: V3 = [0, 0, 0]; for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) centre = add(centre, corner(t, i, k)); centre = mul(centre, 1 / Math.max(1, n * 3));
  const faces: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const c = centroid(t, i); let fn = faceNormal(t, i); if (len(fn) === 0) continue; if (dot(fn, sub(c, centre)) < 0) fn = mul(fn, -1);
    faces.push({ p: c, n: unit(fn) });
    for (let k = 0; k < 3; k++) { const p = corner(t, i, k), key = q(p), v = verts.get(key); if (v) v.n = add(v.n, fn); else verts.set(key, { p, n: fn }); }
  }
  const samples = [...[...verts.values()].map((v) => ({ p: v.p, n: unit(v.n) })), ...faces];
  let size = 0; for (const s of samples) size = Math.max(size, len(sub(s.p, centre)));
  return { samples, centre, size: size * 2 };
}

// ---------- the checks
export type ContactResult = { checked: boolean; side: number; signed_mm?: number; gap_mm?: number; overlap_mm?: number; at?: V3; verdict?: 'open' | 'touching' | 'too_tight'; triangles?: number; warning?: string };
/** Contact with one neighbour region. */
export function checkContact(crown: { samples: Sample[]; centre: V3; size: number }, scan: Tris, region: number[], mmPerUnit: number, lim: Pick<Limits, 'contact_tight' | 'contact_open'>, side: number): ContactResult {
  if (!region.length) return { checked: false, side, warning: WARN4.neighbourFar };
  const grid = new TriGrid(scan, region); let best: { s: number; p: V3 } | null = null;
  for (const s of crown.samples) {
    const c = grid.closest(s.p, crown.size); if (!c) continue;
    let fn = unit(faceNormal(scan, c.tri)); if (dot(fn, sub(crown.centre, c.q)) < 0) fn = mul(fn, -1);   // the neighbour's surface faces the crown
    const signed = dot(sub(s.p, c.q), fn) >= 0 ? c.d : -c.d; if (!best || signed < best.s) best = { s: signed, p: s.p };
  }
  if (!best) return { checked: false, side, warning: WARN4.neighbourFar, triangles: region.length };
  const mmv = best.s * mmPerUnit, verdict = mmv < -lim.contact_tight ? 'too_tight' : mmv > lim.contact_open ? 'open' : 'touching';
  return { checked: true, side, signed_mm: r3(mmv), gap_mm: mmv > 0 ? r3(mmv) : 0, overlap_mm: mmv < 0 ? r3(-mmv) : 0, at: p3(best.p), verdict, triangles: region.length };
}

export type BiteResult = { checked: boolean; sentence?: string; min_clearance_mm?: number; at?: V3; verdict?: 'high' | 'in_contact' | 'no_contact'; points_measured?: number; points_in_contact?: number; points_high?: number; spots?: { p: V3; mm: number }[] };
/** The bite: clearance from the crown's biting surface to the opposing jaw along the insertion direction (the opposing jaw lies on the side the insertion direction points to). */
export function checkBite(crown: { samples: Sample[]; size: number }, opposing: Tris | null, axis: V3, mmPerUnit: number, lim: Pick<Limits, 'bite_high' | 'bite_contact'>): BiteResult {
  if (!opposing || !opposing.length) return { checked: false, sentence: NO_BITE };
  const biting = crown.samples.filter((s) => dot(s.n, axis) > 0.3); if (!biting.length) return { checked: false, sentence: NO_BITE };
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]; for (const s of biting) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], s.p[k]); hi[k] = Math.max(hi[k], s.p[k]); }
  const pad = crown.size, near: number[] = [];
  for (let i = 0; i < opposing.length / 9; i++) { const c = centroid(opposing, i); if (c.every((v, k) => v >= lo[k] - pad && v <= hi[k] + pad)) near.push(i); }
  if (!near.length) return { checked: true, points_measured: 0, verdict: 'no_contact', sentence: 'The opposing jaw is far from the crown: no opposing tooth was found above it' };
  const grid = new TriGrid(opposing, near), d = unit(axis); let min = Infinity, at: V3 | null = null, measured = 0, inContact = 0, high = 0; const spots: { p: V3; mm: number }[] = [];
  for (const s of biting) {
    const hits = grid.line(s.p, d, crown.size); if (!hits.length) continue; measured++;
    const h = hits.reduce((b, x) => (Math.abs(x.s) < Math.abs(b.s) ? x : b)), mmv = h.s * mmPerUnit;
    if (mmv < -lim.bite_high) { high++; spots.push({ p: p3(s.p), mm: r3(mmv) }); } else if (mmv <= lim.bite_contact) { inContact++; spots.push({ p: p3(s.p), mm: r3(mmv) }); }
    if (mmv < min) { min = mmv; at = s.p; }
  }
  if (!measured || !at) return { checked: true, points_measured: 0, verdict: 'no_contact', sentence: 'The opposing jaw is not above the biting surface of the crown along the insertion direction' };
  const verdict = min < -lim.bite_high ? 'high' : min <= lim.bite_contact ? 'in_contact' : 'no_contact';
  return { checked: true, min_clearance_mm: r3(min), at: p3(at), verdict, points_measured: measured, points_in_contact: inContact, points_high: high, spots: spots.slice(0, 300) };
}

export type ThicknessResult = { checked: boolean; min_mm?: number; at?: V3; points_measured?: number; points_below?: number; share_below?: number; through?: boolean; map?: number[][]; warning?: string };
/** Room for material between the crown's outer surface and the prepared tooth, along the inward surface normal of the crown. */
export function checkThickness(crown: { samples: Sample[]; size: number }, scan: Tris, prep: number[], mmPerUnit: number, minMm: number): ThicknessResult {
  if (!prep.length) return { checked: false, warning: WARN4.noPrep };
  const grid = new TriGrid(scan, prep), map: number[][] = []; let min = Infinity, at: V3 | null = null, below = 0;
  for (const s of crown.samples) {
    const hits = grid.line(s.p, mul(s.n, -1), crown.size * 0.6).filter((h) => h.s > -crown.size * 0.15); if (!hits.length) continue;
    const h = hits.reduce((b, x) => (Math.abs(x.s) < Math.abs(b.s) ? x : b)), mmv = h.s * mmPerUnit;
    map.push([r3(s.p[0]), r3(s.p[1]), r3(s.p[2]), r3(mmv)]); if (mmv < minMm - 1e-4) below++; if (mmv < min) { min = mmv; at = s.p; }
  }
  if (!map.length || !at) return { checked: false, warning: WARN4.noPrep };
  const out: ThicknessResult = { checked: true, min_mm: r3(min), at: p3(at), points_measured: map.length, points_below: below, share_below: r3(below / map.length), through: min < 0, map: thin(map, 1500) };
  if (map.length < crown.samples.length * 0.25) out.warning = WARN4.thicknessMissed;
  return out;
}
const thin = <T,>(a: T[], max: number) => (a.length <= max ? a : a.filter((_, i) => i % Math.ceil(a.length / max) === 0));

export type UndercutResult = { checked: boolean; share?: number; triangles?: number; spots?: V3[]; warning?: string };
/** Parts of the prepared tooth hidden from the insertion direction. */
export function checkUndercut(scan: Tris, prep: number[], axis: V3): UndercutResult {
  if (!prep.length) return { checked: false, warning: WARN4.noPrep };
  const grid = new TriGrid(scan, prep), d = unit(axis); let all = 0, hidden = 0, reach = 0; const spots: V3[] = [];
  for (const i of prep) for (let k = 0; k < 3; k++) reach = Math.max(reach, Math.abs(dot(corner(scan, i, k), d)));
  let span = 0; { const hs = prep.map((i) => dot(centroid(scan, i), d)); span = Math.max(...hs) - Math.min(...hs); }
  for (const i of prep) {
    const area = len(faceNormal(scan, i)) / 2, c = centroid(scan, i); all += area;
    // the ray starts at an uneven point of the triangle, not its centre: centres of regular meshes line up with edges of other triangles, and a ray through an edge is not counted
    const a = corner(scan, i, 0), b = corner(scan, i, 1), e = corner(scan, i, 2), o: V3 = [0, 1, 2].map((k) => 0.29 * a[k] + 0.335 * b[k] + 0.375 * e[k]) as V3;
    const hits = grid.line(o, d, span + grid.cell).filter((h) => h.tri !== i && h.s > grid.cell * 1e-3);
    if (hits.length) { hidden += area; if (spots.length < 300) spots.push(p3(c)); }
  }
  return { checked: true, share: r3(all ? hidden / all : 0), triangles: prep.length, spots };
}

// ---------- everything together
export type CheckInput = { crown: Tris; scan: Tris; opposing?: Tris | null; margin: V3[]; axis: V3; neighbours: (V3 | null)[]; mmPerUnit?: number; material?: Material; limits?: Partial<Limits> };
const num = (v: any) => typeof v === 'number' && Number.isFinite(v);
export function checkCrown(inp: CheckInput) {
  const mmPerUnit = inp.mmPerUnit ?? 1; if (!(mmPerUnit > 0 && mmPerUnit < 1e4)) throw new BadRequestException('Set how many millimetres one unit of the scan is (1 for an intraoral scan)');
  if (!Array.isArray(inp.margin) || inp.margin.length < 3) throw new BadRequestException('Mark at least 3 margin points around the preparation first');
  if (!Array.isArray(inp.axis) || inp.axis.length < 3 || !inp.axis.slice(0, 3).every(num) || len(inp.axis) < 1e-9) throw new BadRequestException('Set the insertion direction first');
  const axis = unit([inp.axis[0], inp.axis[1], inp.axis[2]]);
  const material: Material = inp.material && MATERIAL_MIN[inp.material] ? inp.material : 'other';
  const limits: Limits = { ...DEFAULT_LIMITS, min_thickness: MATERIAL_MIN[material].mm }; for (const [k, v] of Object.entries(inp.limits ?? {})) if (k in limits && num(v) && (v as number) >= 0 && (v as number) < 10) (limits as any)[k] = v;
  const crown = crownSamples(inp.crown); if (!crown.samples.length) throw new BadRequestException('The crown has no surface');
  const warnings: string[] = [];
  const { e1, e2 } = frameOf(axis), poly = inp.margin.map((p) => [dot(p, e1), dot(p, e2)]); let width = 0; for (const a of poly) for (const b of poly) width = Math.max(width, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const widthMm = width * mmPerUnit; if (widthMm < 3 || widthMm > 16) warnings.push(WARN4.units.replace('{}', String(Math.round(widthMm * 10) / 10)));
  const radius = 0.6 * width, contacts = [0, 1].map((side) => { const at = inp.neighbours?.[side]; if (!at || !at.every(num)) return { checked: false, side, warning: WARN4.noNeighbour } as ContactResult; return checkContact(crown, inp.scan, regionAround(inp.scan, at, radius), mmPerUnit, limits, side); });
  const prep = preparedRegion(inp.scan, inp.margin, axis);
  const bite = checkBite(crown, inp.opposing ?? null, axis, mmPerUnit, limits), thickness = checkThickness(crown, inp.scan, prep, mmPerUnit, limits.min_thickness), undercut = checkUndercut(inp.scan, prep, axis);
  for (const w of [...contacts.map((c) => c.warning), thickness.warning, undercut.warning]) if (w && !warnings.includes(w)) warnings.push(w);
  return {
    method: 'distances' as const, note: CHECK_NOTE, units: { mm_per_unit: mmPerUnit, margin_width_mm: r3(widthMm) }, material, material_source: MATERIAL_MIN[material].source, limits,
    contacts, bite, thickness, undercut, warnings,
    checked: { margin_outline: true, contacts: contacts.some((c) => c.checked), bite: bite.checked, thickness: thickness.checked, undercut: undercut.checked },
    not_done: ['The crown is not reshaped to fix a contact, the bite or a thin spot: the lab or the dentist does that', 'Teeth are not separated on the scan: the neighbours are the parts of the scan around the points you clicked', 'The bite of the two scans is taken as it is: it is not aligned here'],
  };
}
