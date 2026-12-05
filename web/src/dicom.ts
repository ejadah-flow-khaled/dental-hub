/**
 * A small reader for DICOM, the standard file format of dental and medical images. Written for this project, no outside library.
 * It reads uncompressed grey images (8 or 16 bit), which is what most intraoral sensors and panoramic machines export.
 * Compressed files are refused with a clear message instead of showing a wrong picture.
 */
export type Dicom = { width: number; height: number; values: Float32Array; center: number; width_: number; inverted: boolean; mmPerPixel?: number; min: number; max: number;
  /** For a stack of slices (CBCT): the slice number, its place in space in mm (x, y, z), its thickness in mm, and the pixel size in mm (down, across). */
  instance?: number; position?: number[]; thickness?: number; spacing?: number[] };
const EXPLICIT = '1.2.840.10008.1.2.1', IMPLICIT = '1.2.840.10008.1.2';
const LONG_VR = new Set(['OB', 'OW', 'OF', 'SQ', 'UT', 'UN', 'OD', 'OL', 'UC', 'UR']);

export function parseDicom(buf: ArrayBuffer): Dicom {
  const dv = new DataView(buf), bytes = new Uint8Array(buf), text = (o: number, n: number) => String.fromCharCode(...bytes.subarray(o, o + n)).replace(/[\0 ]+$/, '');
  if (buf.byteLength < 140 || text(128, 4) !== 'DICM') throw new Error('This file is not a DICOM image');
  let o = 132, syntax = EXPLICIT; const tags: Record<string, { o: number; n: number }> = {};
  // The first group always uses the explicit layout and names the layout of the rest.
  while (o < buf.byteLength && dv.getUint16(o, true) === 2) { const el = dv.getUint16(o + 2, true), vr = text(o + 4, 2), long = LONG_VR.has(vr), n = long ? dv.getUint32(o + 8, true) : dv.getUint16(o + 6, true), at = o + (long ? 12 : 8); if (el === 0x10) syntax = text(at, n); o = at + n; }
  if (syntax !== EXPLICIT && syntax !== IMPLICIT) throw new Error('This DICOM file is compressed. Export it uncompressed from the imaging software, or as PNG');
  const explicit = syntax === EXPLICIT;
  const walk = (end: number, depth: number): void => {
    while (o + 8 <= end) {
      const g = dv.getUint16(o, true), e = dv.getUint16(o + 2, true); let n: number, at: number, vr = '';
      if (g === 0xfffe) { n = dv.getUint32(o + 4, true); o += 8; if (e === 0xe0dd || e === 0xe00d) return; if (n === 0xffffffff) walk(end, depth + 1); else o += n; continue; }
      if (explicit) { vr = text(o + 4, 2); if (LONG_VR.has(vr)) { n = dv.getUint32(o + 8, true); at = o + 12; } else { n = dv.getUint16(o + 6, true); at = o + 8; } } else { n = dv.getUint32(o + 4, true); at = o + 8; }
      o = at;
      if (n === 0xffffffff) { walk(end, depth + 1); continue; }
      if (depth === 0) tags[`${g.toString(16).padStart(4, '0')}${e.toString(16).padStart(4, '0')}`] = { o: at, n };
      o = at + n;
    }
  };
  walk(buf.byteLength, 0);
  const us = (k: string, d = 0) => (tags[k] ? dv.getUint16(tags[k].o, true) : d), str = (k: string) => (tags[k] ? text(tags[k].o, tags[k].n) : ''), num = (k: string, d: number) => { const v = parseFloat(str(k).split('\\')[0]); return Number.isFinite(v) ? v : d; };
  const height = us('00280010'), width = us('00280011'), bits = us('00280100', 16), signed = us('00280103') === 1, px = tags['7fe00010'];
  if (!width || !height || !px) throw new Error('This DICOM file has no picture inside');
  if (us('00280002', 1) !== 1) throw new Error('Colour DICOM pictures are not supported yet. Export as PNG');
  if (px.n < width * height * (bits / 8)) throw new Error('This DICOM file is compressed or cut short');
  const slope = num('00281053', 1), intercept = num('00281052', 0), values = new Float32Array(width * height); let min = Infinity, max = -Infinity;
  for (let i = 0; i < values.length; i++) { const raw = bits === 8 ? bytes[px.o + i] : signed ? dv.getInt16(px.o + i * 2, true) : dv.getUint16(px.o + i * 2, true); const v = raw * slope + intercept; values[i] = v; if (v < min) min = v; if (v > max) max = v; }
  const spacing = parseFloat((str('00280030') || str('00181164')).split('\\')[0]);
  const list = (k: string) => str(k).split('\\').map(parseFloat).filter(Number.isFinite), pos = list('00200032'), sp = list('00280030'), inst = parseInt(str('00200013'), 10), thick = parseFloat(str('00180050'));
  return { instance: Number.isFinite(inst) ? inst : undefined, position: pos.length === 3 ? pos : undefined, thickness: Number.isFinite(thick) && thick > 0 ? thick : undefined, spacing: sp.length === 2 && sp[0] > 0 && sp[1] > 0 ? sp : undefined,
    width, height, values, center: num('00281050', (min + max) / 2), width_: num('00281051', Math.max(1, max - min)), inverted: str('00280004') === 'MONOCHROME1', mmPerPixel: Number.isFinite(spacing) && spacing > 0 ? spacing : undefined, min, max };
}

/** Paints the picture for a chosen window: centre is the brightness, width is the contrast. */
export function paintDicom(d: Dicom, canvas: HTMLCanvasElement, center = d.center, width = d.width_) {
  canvas.width = d.width; canvas.height = d.height;
  const ctx = canvas.getContext('2d')!, img = ctx.createImageData(d.width, d.height), lo = center - width / 2, k = 255 / Math.max(1, width);
  for (let i = 0, j = 0; i < d.values.length; i++, j += 4) { let v = (d.values[i] - lo) * k; v = v < 0 ? 0 : v > 255 ? 255 : v; if (d.inverted) v = 255 - v; img.data[j] = img.data[j + 1] = img.data[j + 2] = v; img.data[j + 3] = 255; }
  ctx.putImageData(img, 0, 0);
}
