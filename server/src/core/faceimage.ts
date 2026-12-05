/**
 * Small picture operations for measuring the face model: read a JPEG or PNG, scale, turn, mirror, darken, blur,
 * and draw simple shapes over the face (a glasses frame, a dark bar, a cheek retractor) to make synthetic test pictures.
 * Pictures are plain RGB bytes, 3 per pixel, row after row. Own code on Node's built in zlib; no extra package.
 * A drawn retractor or glasses frame is a synthetic picture, never a real photograph: reports must say so.
 */
import { inflateSync } from 'zlib';
import type { XY, FacePoints } from './facescore';

export type Rgb = { w: number; h: number; rgb: Uint8Array };

/** Reads a JPEG (through jpeg-js, already a runtime package of the server) or a PNG (8 bit, not interlaced). */
export function decodePicture(buf: Buffer): Rgb {
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const jpeg = require('jpeg-js'); const p = jpeg.decode(buf, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 512 });
    return { w: p.width, h: p.height, rgb: new Uint8Array(p.data) };
  }
  if (buf.readUInt32BE(0) === 0x89504e47) return decodePng(buf);
  throw new Error('Only JPEG and PNG pictures can be read');
}

function decodePng(buf: Buffer): Rgb {
  let pos = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0; const idat: Buffer[] = []; let palette: Buffer | null = null;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), kind = buf.toString('ascii', pos + 4, pos + 8), data = buf.subarray(pos + 8, pos + 8 + len); pos += 12 + len;
    if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'PLTE') palette = Buffer.from(data);
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
  }
  if (depth !== 8 || interlace !== 0 || ![0, 2, 3, 4, 6].includes(type)) throw new Error('This PNG kind cannot be read here: save it as JPEG or as an 8 bit PNG');
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type as 0 | 2 | 3 | 4 | 6]!, stride = w * ch, raw = inflateSync(Buffer.concat(idat)), px = new Uint8Array(h * stride);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)), cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0, x = line[i];
      let v = x;
      if (f === 1) v = x + a; else if (f === 2) v = x + b; else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      cur[i] = v & 255;
    }
    px.set(cur, y * stride); prev = cur;
  }
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    if (type === 2 || type === 6) { rgb[i * 3] = px[i * ch]; rgb[i * 3 + 1] = px[i * ch + 1]; rgb[i * 3 + 2] = px[i * ch + 2]; }
    else if (type === 3 && palette) { const k = px[i] * 3; rgb[i * 3] = palette[k]; rgb[i * 3 + 1] = palette[k + 1]; rgb[i * 3 + 2] = palette[k + 2]; }
    else { const g = px[i * ch]; rgb[i * 3] = g; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = g; }
  }
  return { w, h, rgb };
}

const sample = (p: Rgb, x: number, y: number, c: number, fill: number) => {
  if (x < 0 || y < 0 || x > p.w - 1 || y > p.h - 1) return fill;
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(p.w - 1, x0 + 1), y1 = Math.min(p.h - 1, y0 + 1), fx = x - x0, fy = y - y0, at = (xx: number, yy: number) => p.rgb[(yy * p.w + xx) * 3 + c];
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
};
/** The same picture at w2 by h2 pixels (smooth scaling; when shrinking a lot, it averages blocks first so fine lines do not flicker). */
export function resize(p: Rgb, w2: number, h2: number): Rgb {
  let src = p;
  while (src.w >= w2 * 2 && src.h >= h2 * 2) { const w = src.w >> 1, h = src.h >> 1, o = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { const s = (yy: number, xx: number) => src.rgb[((2 * y + yy) * src.w + 2 * x + xx) * 3 + c]; o[(y * w + x) * 3 + c] = (s(0, 0) + s(0, 1) + s(1, 0) + s(1, 1) + 2) >> 2; } src = { w, h, rgb: o }; }
  const out = new Uint8Array(w2 * h2 * 3), kx = src.w / w2, ky = src.h / h2;
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) for (let c = 0; c < 3; c++) out[(y * w2 + x) * 3 + c] = Math.round(sample(src, (x + 0.5) * kx - 0.5, (y + 0.5) * ky - 0.5, c, 0));
  return { w: w2, h: h2, rgb: out };
}
/** As the smile design tool does before sending a photo: the long side at most maxSide pixels. Returns the factor used too. */
export function fitTo(p: Rgb, maxSide = 640): { pic: Rgb; k: number } {
  const k = Math.min(1, maxSide / Math.max(p.w, p.h)); if (k === 1) return { pic: p, k };
  const w = Math.max(32, Math.round(p.w * k)), h = Math.max(32, Math.round(p.h * k)); return { pic: resize(p, w, h), k };
}
/** Turns the picture about its centre by deg degrees, same size; the corners that come in are filled with the mean colour of the edge. */
export function rotate(p: Rgb, deg: number): Rgb {
  const a = (-deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), cx = (p.w - 1) / 2, cy = (p.h - 1) / 2, out = new Uint8Array(p.rgb.length);
  const fill = [0, 1, 2].map((c) => { let s = 0, n = 0; for (let x = 0; x < p.w; x++) { s += p.rgb[x * 3 + c] + p.rgb[((p.h - 1) * p.w + x) * 3 + c]; n += 2; } return s / n; });
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
    // where this pixel of the turned picture comes from in the original
    const dx = x - cx, dy = y - cy, sx = cx + dx * cos - dy * sin, sy = cy + dx * sin + dy * cos;
    for (let c = 0; c < 3; c++) out[(y * p.w + x) * 3 + c] = Math.round(sample(p, sx, sy, c, fill[c]));
  }
  return { w: p.w, h: p.h, rgb: out };
}
export function flip(p: Rgb): Rgb { const out = new Uint8Array(p.rgb.length); for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) for (let c = 0; c < 3; c++) out[(y * p.w + x) * 3 + c] = p.rgb[(y * p.w + (p.w - 1 - x)) * 3 + c]; return { ...p, rgb: out }; }
/** Darker (k below 1) or brighter (k above 1). */
export function brightness(p: Rgb, k: number): Rgb { const out = new Uint8Array(p.rgb.length); for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(p.rgb[i] * k))); return { ...p, rgb: out }; }
/** A soft picture: each pixel is the mean of a square of (2r+1) by (2r+1) pixels, done in two passes. */
export function blur(p: Rgb, r: number): Rgb {
  const pass = (src: Uint8Array, horiz: boolean) => { const out = new Uint8Array(src.length); for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) for (let c = 0; c < 3; c++) { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const xx = horiz ? x + k : x, yy = horiz ? y : y + k; if (xx < 0 || yy < 0 || xx >= p.w || yy >= p.h) continue; s += src[(yy * p.w + xx) * 3 + c]; n++; } out[(y * p.w + x) * 3 + c] = Math.round(s / n); } return out; };
  return { ...p, rgb: pass(pass(p.rgb, true), false) };
}

// ---------- drawing simple shapes (synthetic occlusions)
type Colour = [number, number, number];
function put(p: Rgb, x: number, y: number, col: Colour, alpha = 1) { const xi = Math.round(x), yi = Math.round(y); if (xi < 0 || yi < 0 || xi >= p.w || yi >= p.h) return; const i = (yi * p.w + xi) * 3; for (let c = 0; c < 3; c++) p.rgb[i + c] = Math.round(p.rgb[i + c] * (1 - alpha) + col[c] * alpha); }
function disc(p: Rgb, cx: number, cy: number, r: number, col: Colour, alpha = 1) { for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) put(p, x, y, col, alpha); }
function thickLine(p: Rgb, a: XY, b: XY, width: number, col: Colour, alpha = 1) { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])) + 1; for (let i = 0; i <= n; i++) { const t = i / n; disc(p, a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), width / 2, col, alpha); } }
function ring(p: Rgb, c: XY, rx: number, ry: number, angle: number, width: number, col: Colour) { const n = Math.ceil(2 * Math.PI * Math.max(rx, ry)) * 2, ca = Math.cos(angle), sa = Math.sin(angle); for (let i = 0; i < n; i++) { const t = (2 * Math.PI * i) / n, x = rx * Math.cos(t), y = ry * Math.sin(t); disc(p, c[0] + x * ca - y * sa, c[1] + x * sa + y * ca, width / 2, col); } }
function fillPoly(p: Rgb, poly: XY[], col: Colour, alpha = 1) {
  const ys = poly.map((q) => q[1]), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(p.h - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++) { const xs: number[] = []; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); } xs.sort((u, v) => u - v); for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) put(p, x, y, col, alpha); }
}
const copy = (p: Rgb): Rgb => ({ w: p.w, h: p.h, rgb: new Uint8Array(p.rgb) });

/** A dark glasses frame drawn round both eyes, from the reference pupils: two rings, a bridge and the arms. Synthetic. */
export function drawGlasses(p0: Rgb, ref: FacePoints): Rgb {
  const p = copy(p0), L = ref.points.pupil_left!, R = ref.points.pupil_right!, d = Math.hypot(R[0] - L[0], R[1] - L[1]), a = Math.atan2(R[1] - L[1], R[0] - L[0]);
  const rx = d * 0.36, ry = d * 0.27, w = Math.max(2, d * 0.06), col: Colour = [25, 22, 20];
  ring(p, L, rx, ry, a, w, col); ring(p, R, rx, ry, a, w, col);
  const ca = Math.cos(a), sa = Math.sin(a), off = (c: XY, k: number): XY => [c[0] + k * ca, c[1] + k * sa];
  thickLine(p, off(L, rx), off(R, -rx), w, col); thickLine(p, off(L, -rx), off(L, -rx - d * 0.45), w, col); thickLine(p, off(R, rx), off(R, rx + d * 0.45), w, col);
  return p;
}
/** A dark bar over both eyes, as when the eyes are hidden in a picture (dark sunglasses). Synthetic. */
export function drawEyeBar(p0: Rgb, ref: FacePoints): Rgb {
  const p = copy(p0), L = ref.points.pupil_left!, R = ref.points.pupil_right!, d = Math.hypot(R[0] - L[0], R[1] - L[1]);
  thickLine(p, [L[0] - d * 0.35, L[1]], [R[0] + d * 0.35, R[1]], d * 0.42, [18, 18, 20]); return p;
}
/**
 * A cheek retractor drawn as simple shapes: the mouth area between the reference lip lines filled with a white tooth band with
 * grey gaps and a dark gum line, and a clear plastic arc hooking each mouth corner outwards. The lips are NOT really pulled apart:
 * a real retractor changes the face, this only hides and changes the mouth area. Synthetic, never to be reported as a real photograph.
 */
export function drawRetractor(p0: Rgb, ref: FacePoints): Rgb {
  const p = copy(p0), P = ref.points, L = P.mouth_left!, R = P.mouth_right!, mw = Math.hypot(R[0] - L[0], R[1] - L[1]), cy = (L[1] + R[1]) / 2, h = mw * 0.42;
  // the open mouth: dark inside, then a band of teeth, then gums at the top
  fillPoly(p, [[L[0] - mw * 0.05, cy], [L[0] + mw * 0.2, cy - h * 0.6], [R[0] - mw * 0.2, cy - h * 0.6], [R[0] + mw * 0.05, cy], [R[0] - mw * 0.2, cy + h * 0.55], [L[0] + mw * 0.2, cy + h * 0.55]], [40, 20, 22]);
  fillPoly(p, [[L[0] + mw * 0.08, cy - h * 0.1], [L[0] + mw * 0.22, cy - h * 0.45], [R[0] - mw * 0.22, cy - h * 0.45], [R[0] - mw * 0.08, cy - h * 0.1], [R[0] - mw * 0.18, cy + h * 0.12], [L[0] + mw * 0.18, cy + h * 0.12]], [236, 232, 220]);
  thickLine(p, [L[0] + mw * 0.22, cy - h * 0.47], [R[0] - mw * 0.22, cy - h * 0.47], Math.max(2, h * 0.08), [190, 90, 100]);
  for (let k = 1; k < 8; k++) { const x = L[0] + mw * 0.15 + (k * (mw * 0.7)) / 8; thickLine(p, [x, cy - h * 0.42], [x, cy + h * 0.08], 1, [150, 145, 140]); }
  // the plastic retractor arcs at both corners, pulling outwards
  for (const [c, s] of [[L, -1], [R, 1]] as [XY, number][]) { const n = 40; for (let i = 0; i <= n; i++) { const t = -Math.PI / 2 + (Math.PI * i) / n, x = c[0] + s * mw * 0.12 * Math.cos(t), y = c[1] + h * 0.9 * Math.sin(t); disc(p, x, y, Math.max(2, mw * 0.035), [210, 225, 235], 0.75); } }
  return p;
}
