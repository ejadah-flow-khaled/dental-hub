/**
 * Reads a stack of DICOM slices (a CBCT scan) on the server and builds one volume from it.
 * The reader is this project's own small one, the same rules as the one in the browser: uncompressed grey slices only.
 * A big scan is averaged down while it is read (2 or 3 voxels become one in each direction), so the server never holds more than about 50 million values (a scan of 400 x 400 x 300 voxels is worked on as it is).
 */
import { readFileSync } from 'fs';

export type SliceHead = { width: number; height: number; instance?: number; position?: number[]; thickness?: number; spacing?: number[]; bits: number; signed: boolean; slope: number; intercept: number; pixelAt: number };
/** A volume of nz slices of nx by ny values. Index of a value: (k * ny + j) * nx + i. Slice 0 is the lowest one. dx, dy, dz: size of one voxel in mm. */
export type Vol = { nx: number; ny: number; nz: number; dx: number; dy: number; dz: number; data: Float32Array };
export type ReadVolume = Vol & { factor: number; full: { nx: number; ny: number; nz: number; dx: number; dy: number; dz: number }; spacingKnown: boolean; skipped: number };

const EXPLICIT = '1.2.840.10008.1.2.1', IMPLICIT = '1.2.840.10008.1.2';
const LONG_VR = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN', 'OD', 'OL', 'UC', 'UR']);
export const MAX_SLICES = 900, WORK_VOXELS = 50e6;

/** The facts of one slice, without copying its picture. Throws a plain message when the file is not an uncompressed grey DICOM slice. */
export function sliceHead(buf: Buffer): SliceHead {
  const text = (o: number, n: number) => buf.toString('latin1', o, o + n).replace(/[\0 ]+$/, '');
  if (buf.length < 140 || text(128, 4) !== 'DICM') throw new Error('This file is not a DICOM image');
  let o = 132, syntax = EXPLICIT; const tags: Record<string, { o: number; n: number }> = {};
  while (o + 8 <= buf.length && buf.readUInt16LE(o) === 2) { const el = buf.readUInt16LE(o + 2), vr = text(o + 4, 2), long = LONG_VR.has(vr), n = long ? buf.readUInt32LE(o + 8) : buf.readUInt16LE(o + 6), at = o + (long ? 12 : 8); if (el === 0x10) syntax = text(at, n); o = at + n; }
  if (syntax !== EXPLICIT && syntax !== IMPLICIT) throw new Error('This DICOM file is compressed');
  const explicit = syntax === EXPLICIT;
  const walk = (end: number, depth: number): void => {
    while (o + 8 <= end) {
      const g = buf.readUInt16LE(o), e = buf.readUInt16LE(o + 2); let n: number, at: number;
      if (g === 0xfffe) { n = buf.readUInt32LE(o + 4); o += 8; if (e === 0xe0dd || e === 0xe00d) return; if (n === 0xffffffff) walk(end, depth + 1); else o += n; continue; }
      if (explicit) { const vr = text(o + 4, 2); if (LONG_VR.has(vr)) { n = buf.readUInt32LE(o + 8); at = o + 12; } else { n = buf.readUInt16LE(o + 6); at = o + 8; } } else { n = buf.readUInt32LE(o + 4); at = o + 8; }
      o = at;
      if (n === 0xffffffff) { walk(end, depth + 1); continue; }
      if (depth === 0) tags[`${g.toString(16).padStart(4, '0')}${e.toString(16).padStart(4, '0')}`] = { o: at, n };
      o = at + n;
    }
  };
  walk(buf.length, 0);
  const us = (k: string, d = 0) => (tags[k] ? buf.readUInt16LE(tags[k].o) : d), str = (k: string) => (tags[k] ? text(tags[k].o, tags[k].n) : ''), num = (k: string, d: number) => { const v = parseFloat(str(k).split('\\')[0]); return Number.isFinite(v) ? v : d; };
  const list = (k: string) => str(k).split('\\').map(parseFloat).filter(Number.isFinite);
  const height = us('00280010'), width = us('00280011'), bits = us('00280100', 16), px = tags['7fe00010'];
  if (!width || !height || !px) throw new Error('This DICOM file has no picture inside');
  if (us('00280002', 1) !== 1) throw new Error('Colour DICOM pictures are not slices of a scan');
  if (bits !== 8 && bits !== 16) throw new Error('This DICOM file stores its values in a way this reader does not know');
  if (px.n < width * height * (bits / 8) || px.o + width * height * (bits / 8) > buf.length) throw new Error('This DICOM file is compressed or cut short');
  const pos = list('00200032'), sp = list('00280030'), inst = parseInt(str('00200013'), 10), thick = parseFloat(str('00180050'));
  return { width, height, bits, signed: us('00280103') === 1, slope: num('00281053', 1), intercept: num('00281052', 0), pixelAt: px.o,
    instance: Number.isFinite(inst) ? inst : undefined, position: pos.length === 3 ? pos : undefined, thickness: Number.isFinite(thick) && thick > 0 ? thick : undefined, spacing: sp.length === 2 && sp[0] > 0 && sp[1] > 0 ? sp : undefined };
}

/** Orders slices from lowest to highest: by their height in space when every slice says it, otherwise by slice number, otherwise as given. */
export function sortSlices<T extends { head: { instance?: number; position?: number[] } }>(slices: T[]): T[] {
  const s = slices.slice(), z = (x: T) => x.head.position?.[2];
  if (s.every((x) => typeof z(x) === 'number') && new Set(s.map(z)).size === s.length) return s.sort((a, b) => z(a)! - z(b)!);
  if (s.every((x) => typeof x.head.instance === 'number') && new Set(s.map((x) => x.head.instance)).size === s.length) return s.sort((a, b) => a.head.instance! - b.head.instance!);
  return s;
}

/** How many voxels become one in each direction, so that the working volume stays under about 50 million values. */
export function workFactor(nx: number, ny: number, nz: number, limit = WORK_VOXELS): number { let f = 1; while ((Math.ceil(nx / f) * Math.ceil(ny / f) * Math.ceil(nz / f)) > limit && f < 8) f++; return f; }

/**
 * Builds the working volume from slice files on disk. Files that cannot be read are left out and counted.
 * `tick` is told how far the reading is, from 0 to 1.
 */
export function readVolume(paths: string[], tick?: (done: number) => void, limit = WORK_VOXELS): ReadVolume {
  if (paths.length > MAX_SLICES) throw new Error(`This scan has ${paths.length} slices. Segmentation works on up to ${MAX_SLICES} slices`);
  let skipped = 0; const heads: { path: string; head: SliceHead }[] = [];
  paths.forEach((p, n) => { try { heads.push({ path: p, head: sliceHead(readFileSync(p)) }); } catch { skipped++; } if (tick && n % 16 === 0) tick(0.3 * (n / paths.length)); });
  if (heads.length < 8) throw new Error(skipped ? 'These files could not be read as DICOM slices. Compressed DICOM is not supported: export the scan uncompressed from the imaging software' : 'This study has too few DICOM slices to segment');
  const sorted = sortSlices(heads), h0 = sorted[0].head, nxF = h0.width, nyF = h0.height, nzF = sorted.length;
  if (sorted.some((s) => s.head.width !== nxF || s.head.height !== nyF)) throw new Error('The slices of this scan do not all have the same size');
  const z0 = h0.position?.[2], z1 = sorted[1].head.position?.[2], step = typeof z0 === 'number' && typeof z1 === 'number' ? Math.abs(z1 - z0) : 0;
  const dyF = h0.spacing?.[0] ?? 1, dxF = h0.spacing?.[1] ?? 1, dzF = step > 0 ? step : h0.thickness ?? dxF, spacingKnown = !!h0.spacing && (step > 0 || !!h0.thickness);
  const f = workFactor(nxF, nyF, nzF, limit), nx = Math.ceil(nxF / f), ny = Math.ceil(nyF / f), nz = Math.ceil(nzF / f), n2 = nx * ny;
  const data = new Float32Array(n2 * nz), count = new Uint16Array(n2), sum = new Float64Array(n2);
  for (let K = 0; K < nz; K++) {
    sum.fill(0); count.fill(0);
    for (let k = K * f; k < Math.min(nzF, (K + 1) * f); k++) {
      const buf = readFileSync(sorted[k].path), h = sorted[k].head, at = h.pixelAt;
      for (let j = 0; j < nyF; j++) { const J = ((j / f) | 0) * nx, row = at + j * nxF * (h.bits >> 3);
        for (let i = 0; i < nxF; i++) { const raw = h.bits === 8 ? buf[row + i] : h.signed ? buf.readInt16LE(row + i * 2) : buf.readUInt16LE(row + i * 2), c = J + ((i / f) | 0); sum[c] += raw * h.slope + h.intercept; count[c]++; } }
    }
    const base = K * n2; for (let c = 0; c < n2; c++) data[base + c] = count[c] ? sum[c] / count[c] : 0;
    if (tick) tick(0.3 + 0.7 * ((K + 1) / nz));
  }
  return { nx, ny, nz, dx: dxF * f, dy: dyF * f, dz: dzF * f, data, factor: f, full: { nx: nxF, ny: nyF, nz: nzF, dx: dxF, dy: dyF, dz: dzF }, spacingKnown, skipped };
}
