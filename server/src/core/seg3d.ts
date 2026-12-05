/**
 * Runs a trained 3D segmentation network (exported to ONNX) over a CBCT volume, inside this server, on the processor.
 * The network sees the scan in overlapping windows; the answers are blended with more weight in the middle of each window (the way nnU-Net does it),
 * then the most likely label is taken for every voxel and the label map is brought back to the grid of the scan.
 * Everything the network needs to know about itself is read from a small JSON file that sits beside the weights (written by scripts/fetch-models.mjs).
 * No trained weights are part of this project's files; this engine is tested with a tiny stand in network whose answer is known in advance.
 */
import { Vol } from './volread';

export type EngineConfig = {
  key: string; name: string; file: string; version?: string; licence?: string; source?: string;
  /** Window size the network was exported with, in voxels: slices, rows, columns. */
  patch: [number, number, number];
  /** Voxel size the network expects, in mm: between slices, down, across. Leave out to use the scan as it is. */
  spacing?: [number, number, number];
  /** Share of a window that the next window steps over. 0.5 means windows overlap by half, as nnU-Net does. */
  step?: number;
  normalisation: { type: 'ct'; clip: [number, number]; mean: number; std: number } | { type: 'zscore' } | { type: 'none' };
  /** Label number to name. Label 0 is background and is not listed. */
  labels: Record<string, string>;
  colors?: Record<string, string>;
  input_name?: string; output_name?: string;
};
/** One window goes in (values for patch[0] x patch[1] x patch[2] voxels), scores come out (classes x the same voxels, class after class). */
export type RunWindow = (values: Float32Array, patch: [number, number, number]) => Promise<Float32Array>;

/** Where the windows start along one direction. The same rule as nnU-Net: steps of at most `step` of a window, spread evenly so the last window ends at the edge. */
export function windowStarts(image: number, patch: number, step = 0.5): number[] {
  if (image <= patch) return [0];
  const target = patch * step, count = Math.ceil((image - patch) / target) + 1, actual = (image - patch) / (count - 1);
  return Array.from({ length: count }, (_, i) => Math.round(actual * i));
}
/** The blending weight of every voxel of a window: a bell shape, widest in the middle (sigma is an eighth of the window, as in nnU-Net), never zero. */
export function bellWeights(patch: [number, number, number], sigmaScale = 0.125): Float32Array {
  const [pz, py, px] = patch, w = new Float32Array(pz * py * px), g = (n: number) => { const c = (n - 1) / 2, s = n * sigmaScale; return Array.from({ length: n }, (_, i) => Math.exp(-((i - c) ** 2) / (2 * s * s))); };
  const gz = g(pz), gy = g(py), gx = g(px); let low = Infinity;
  for (let z = 0, o = 0; z < pz; z++) for (let y = 0; y < py; y++) for (let x = 0; x < px; x++, o++) { const v = gz[z] * gy[y] * gx[x]; w[o] = v; if (v > 0 && v < low) low = v; }
  for (let o = 0; o < w.length; o++) if (!(w[o] > 0)) w[o] = low;
  return w;
}
/** Resizes a block of values to a new grid with straight line blending between neighbours. Cell centres are lined up, edges are held. */
export function resizeLinear(src: Float32Array, from: [number, number, number], to: [number, number, number]): Float32Array {
  const [sz, sy, sx] = from, [tz, ty, tx] = to; if (sz === tz && sy === ty && sx === tx) return src;
  const out = new Float32Array(tz * ty * tx), axis = (s: number, t: number) => { const a = new Int32Array(t), b = new Int32Array(t), f = new Float32Array(t); for (let i = 0; i < t; i++) { let c = (i + 0.5) * (s / t) - 0.5; c = c < 0 ? 0 : c > s - 1 ? s - 1 : c; a[i] = Math.floor(c); b[i] = Math.min(s - 1, a[i] + 1); f[i] = c - a[i]; } return { a, b, f }; };
  const Z = axis(sz, tz), Y = axis(sy, ty), X = axis(sx, tx), s2 = sy * sx;
  for (let z = 0, o = 0; z < tz; z++) { const z0 = Z.a[z] * s2, z1 = Z.b[z] * s2, fz = Z.f[z];
    for (let y = 0; y < ty; y++) { const y0 = Y.a[y] * sx, y1 = Y.b[y] * sx, fy = Y.f[y];
      for (let x = 0; x < tx; x++, o++) { const x0 = X.a[x], x1 = X.b[x], fx = X.f[x];
        const c00 = src[z0 + y0 + x0] * (1 - fx) + src[z0 + y0 + x1] * fx, c01 = src[z0 + y1 + x0] * (1 - fx) + src[z0 + y1 + x1] * fx, c10 = src[z1 + y0 + x0] * (1 - fx) + src[z1 + y0 + x1] * fx, c11 = src[z1 + y1 + x0] * (1 - fx) + src[z1 + y1 + x1] * fx;
        out[o] = (c00 * (1 - fy) + c01 * fy) * (1 - fz) + (c10 * (1 - fy) + c11 * fy) * fz; } } }
  return out;
}
/** Resizes a label map by taking the nearest cell, so labels are never blended. */
export function resizeNearest(src: Uint8Array, from: [number, number, number], to: [number, number, number]): Uint8Array {
  const [sz, sy, sx] = from, [tz, ty, tx] = to; if (sz === tz && sy === ty && sx === tx) return src;
  const out = new Uint8Array(tz * ty * tx), pick = (s: number, t: number) => Int32Array.from({ length: t }, (_, i) => Math.min(s - 1, Math.floor((i + 0.5) * (s / t))));
  const Z = pick(sz, tz), Y = pick(sy, ty), X = pick(sx, tx);
  for (let z = 0, o = 0; z < tz; z++) for (let y = 0; y < ty; y++) { const row = (Z[z] * sy + Y[y]) * sx; for (let x = 0; x < tx; x++, o++) out[o] = src[row + X[x]]; }
  return out;
}
/** Brings the values to the scale the network was trained on. */
export function normalise(values: Float32Array, rule: EngineConfig['normalisation']): Float32Array {
  if (rule.type === 'none') return values; const out = new Float32Array(values.length);
  if (rule.type === 'ct') { const [lo, hi] = rule.clip, k = 1 / Math.max(rule.std, 1e-8); for (let i = 0; i < out.length; i++) { const v = values[i]; out[i] = ((v < lo ? lo : v > hi ? hi : v) - rule.mean) * k; } return out; }
  let s = 0, q = 0; for (let i = 0; i < out.length; i++) { s += values[i]; q += values[i] * values[i]; } const mean = s / out.length, std = Math.sqrt(Math.max(q / out.length - mean * mean, 0)) || 1; for (let i = 0; i < out.length; i++) out[i] = (values[i] - mean) / std; return out;
}
/** Says in plain words what is wrong with a config file, or returns null when it can be used. */
export function configProblem(c: any): string | null {
  if (!c || typeof c !== 'object') return 'The settings file of this model could not be read';
  if (!Array.isArray(c.patch) || c.patch.length !== 3 || c.patch.some((v: any) => !Number.isInteger(v) || v < 4 || v > 512)) return 'The settings file of this model has no usable window size';
  if (c.spacing && (!Array.isArray(c.spacing) || c.spacing.length !== 3 || c.spacing.some((v: any) => !(v > 0)))) return 'The settings file of this model has no usable voxel size';
  if (!c.normalisation || !['ct', 'zscore', 'none'].includes(c.normalisation.type)) return 'The settings file of this model does not say how to scale the values';
  if (c.normalisation.type === 'ct' && !(Array.isArray(c.normalisation.clip) && c.normalisation.clip.length === 2 && Number.isFinite(c.normalisation.mean) && c.normalisation.std > 0)) return 'The settings file of this model has incomplete scaling values';
  if (!c.labels || typeof c.labels !== 'object' || !Object.keys(c.labels).length || Object.keys(c.labels).some((k) => !/^[1-9]\d?$/.test(k))) return 'The settings file of this model lists no labels';
  if (c.transpose && String(c.transpose) !== '0,1,2') return 'This model expects the scan with its directions swapped, which this engine does not do yet';
  return null;
}
/** Memory the blending needs, in bytes, for a scan of `dims` voxels (slices, rows, columns) at the model's voxel size. */
export function memoryNeeded(dims: [number, number, number], classes: number): number { return dims[0] * dims[1] * dims[2] * (classes * 4 + 4 + 4 + 1); }

/**
 * The whole run on one volume. Returns one label per voxel of the volume that was given (0 is background).
 * `tick` is told how far it is, from 0 to 1. `maxBytes` stops a run that would need more memory than allowed, with a plain message.
 */
export async function segmentWithNetwork(vol: Vol, cfg: EngineConfig, run: RunWindow, tick?: (done: number) => void, maxBytes = 6e9): Promise<{ labels: Uint8Array; classes: number; windows: number; grid: [number, number, number] }> {
  const bad = configProblem(cfg); if (bad) throw new Error(bad);
  const from: [number, number, number] = [vol.nz, vol.ny, vol.nx], sp = cfg.spacing, grid: [number, number, number] = sp ? [Math.max(1, Math.round((vol.nz * vol.dz) / sp[0])), Math.max(1, Math.round((vol.ny * vol.dy) / sp[1])), Math.max(1, Math.round((vol.nx * vol.dx) / sp[2]))] : from;
  const patch = cfg.patch, pad: [number, number, number] = [Math.max(grid[0], patch[0]), Math.max(grid[1], patch[1]), Math.max(grid[2], patch[2])], classes = Math.max(...Object.keys(cfg.labels).map(Number)) + 1;
  const need = memoryNeeded(pad, classes); if (need > maxBytes) throw new Error(`This scan is too large for the trained model on this server: it would need about ${(need / 1e9).toFixed(1)} GB of memory. Use the density rules, or a scan with a smaller field of view`);
  let values = normalise(resizeLinear(vol.data, from, grid), cfg.normalisation);
  // a scan smaller than one window is padded with zeros on both sides, as nnU-Net does, and cut back afterwards
  const off: [number, number, number] = [(pad[0] - grid[0]) >> 1, (pad[1] - grid[1]) >> 1, (pad[2] - grid[2]) >> 1];
  if (pad[0] !== grid[0] || pad[1] !== grid[1] || pad[2] !== grid[2]) { const p = new Float32Array(pad[0] * pad[1] * pad[2]); for (let z = 0; z < grid[0]; z++) for (let y = 0; y < grid[1]; y++) p.set(values.subarray((z * grid[1] + y) * grid[2], (z * grid[1] + y + 1) * grid[2]), ((z + off[0]) * pad[1] + y + off[1]) * pad[2] + off[2]); values = p; }
  const n = pad[0] * pad[1] * pad[2], score = new Float32Array(n * classes), weight = new Float32Array(n), bell = bellWeights(patch), pn = patch[0] * patch[1] * patch[2], win = new Float32Array(pn);
  const zs = windowStarts(pad[0], patch[0], cfg.step ?? 0.5), ys = windowStarts(pad[1], patch[1], cfg.step ?? 0.5), xs = windowStarts(pad[2], patch[2], cfg.step ?? 0.5), total = zs.length * ys.length * xs.length; let done = 0;
  for (const z0 of zs) for (const y0 of ys) for (const x0 of xs) {
    for (let z = 0; z < patch[0]; z++) for (let y = 0; y < patch[1]; y++) { const s = ((z0 + z) * pad[1] + y0 + y) * pad[2] + x0; win.set(values.subarray(s, s + patch[2]), (z * patch[1] + y) * patch[2]); }
    const out = await run(win, patch); if (out.length !== pn * classes) throw new Error(`The model answered with ${out.length / pn} classes per voxel, but its settings file lists ${classes}`);
    for (let c = 0; c < classes; c++) { const co = c * pn, so = c * n; for (let z = 0; z < patch[0]; z++) for (let y = 0; y < patch[1]; y++) { const s = ((z0 + z) * pad[1] + y0 + y) * pad[2] + x0, p = (z * patch[1] + y) * patch[2]; for (let x = 0; x < patch[2]; x++) score[so + s + x] += out[co + p + x] * bell[p + x]; } }
    for (let z = 0; z < patch[0]; z++) for (let y = 0; y < patch[1]; y++) { const s = ((z0 + z) * pad[1] + y0 + y) * pad[2] + x0, p = (z * patch[1] + y) * patch[2]; for (let x = 0; x < patch[2]; x++) weight[s + x] += bell[p + x]; }
    tick?.(++done / total);
  }
  // the most likely label of every voxel (the weights are the same for every class, so dividing by them would not change the winner), cut back to the unpadded grid
  const lab = new Uint8Array(grid[0] * grid[1] * grid[2]);
  for (let z = 0, o = 0; z < grid[0]; z++) for (let y = 0; y < grid[1]; y++) for (let x = 0; x < grid[2]; x++, o++) { const s = ((z + off[0]) * pad[1] + y + off[1]) * pad[2] + x + off[2]; let best = 0, top = score[s]; for (let c = 1; c < classes; c++) { const v = score[c * n + s]; if (v > top) { top = v; best = c; } } lab[o] = best; }
  return { labels: resizeNearest(lab, grid, from), classes, windows: total, grid };
}
/** The blended scores of one class, divided by the weights: used by the tests to compare the stitching with a result worked out another way. */
export async function blendedScores(values: Float32Array, dims: [number, number, number], patch: [number, number, number], classes: number, run: RunWindow, step = 0.5): Promise<Float32Array> {
  const n = dims[0] * dims[1] * dims[2], score = new Float32Array(n * classes), weight = new Float32Array(n), bell = bellWeights(patch), pn = patch[0] * patch[1] * patch[2], win = new Float32Array(pn);
  for (const z0 of windowStarts(dims[0], patch[0], step)) for (const y0 of windowStarts(dims[1], patch[1], step)) for (const x0 of windowStarts(dims[2], patch[2], step)) {
    for (let z = 0; z < patch[0]; z++) for (let y = 0; y < patch[1]; y++) { const s = ((z0 + z) * dims[1] + y0 + y) * dims[2] + x0; win.set(values.subarray(s, s + patch[2]), (z * patch[1] + y) * patch[2]); }
    const out = await run(win, patch);
    for (let z = 0; z < patch[0]; z++) for (let y = 0; y < patch[1]; y++) { const s = ((z0 + z) * dims[1] + y0 + y) * dims[2] + x0, p = (z * patch[1] + y) * patch[2]; for (let x = 0; x < patch[2]; x++) { weight[s + x] += bell[p + x]; for (let c = 0; c < classes; c++) score[c * n + s + x] += out[c * pn + p + x] * bell[p + x]; } }
  }
  for (let c = 0; c < classes; c++) for (let i = 0; i < n; i++) score[c * n + i] /= weight[i];
  return score;
}

/** A window runner backed by an ONNX file, on the processor. The network is loaded once per call of this function. */
export async function onnxRunner(modelPath: string, cfg: Pick<EngineConfig, 'input_name' | 'output_name'>, threads = 0): Promise<{ run: RunWindow; close: () => Promise<void> }> {
  const ort = require('onnxruntime-node');   // eslint-disable-line @typescript-eslint/no-require-imports
  const session = await ort.InferenceSession.create(modelPath, { intraOpNumThreads: threads || Math.max(1, require('os').cpus().length), graphOptimizationLevel: 'all' });   // eslint-disable-line @typescript-eslint/no-require-imports
  const input = cfg.input_name ?? session.inputNames[0], output = cfg.output_name ?? session.outputNames[0];
  return { run: async (values, patch) => { const res = await session.run({ [input]: new ort.Tensor('float32', values, [1, 1, patch[0], patch[1], patch[2]]) }); return res[output].data as Float32Array; }, close: async () => { await session.release?.(); } };
}
