/**
 * CBCT segmentation by density rules. Our own code, no trained model.
 * What it does: reads the brightness histogram, picks three levels (air to soft tissue, soft tissue to bone, bone to the densest material),
 * marks bone and the densest material, drops specks, keeps the large bodies, and where a clear gap exists splits the dense material into upper and lower.
 * What it does not do: it does not separate teeth one by one, it does not find the nerve canal, and metal streaks are picked up as dense material.
 */
import { Vol } from './volread';
import { Mesh, marchingCubes, smoothMesh, toViewerAxes } from './mcubes';

export const RULES_NOTE = 'Separated by density rules, not by a trained model. Teeth are not separated one by one, and the nerve canal is not found. Metal causes streaks that are picked up as dense material. Not a diagnosis.';
export type Levels = { soft: number; bone: number; dense: number };
export type Structure = { id: number; key: string; name: string; color: string; voxels: number; volume_mm3: number; bodies: number };
export type Segmented = { labels: Uint8Array; structures: Structure[]; levels: Levels; auto: boolean; messages: string[]; split_at_slice: number | null };
export const COLORS: Record<string, string> = { bone: '#E9C46A', dense: '#38BDF8', dense_lower: '#38BDF8', dense_upper: '#F472B6' };

/** Histogram of the values in 256 steps between the 0.1% and 99.95% marks, so that a few extreme values (padding, metal) do not flatten everything else. */
export function histogram(data: Float32Array, bins = 256): { lo: number; hi: number; counts: Float64Array } {
  const step = Math.max(1, Math.floor(data.length / 2e6)), sample = new Float32Array(Math.ceil(data.length / step)); for (let i = 0, q = 0; i < data.length; i += step) sample[q++] = data[i];
  sample.sort(); const lo = sample[Math.floor(sample.length * 0.001)], hi0 = sample[Math.min(sample.length - 1, Math.floor(sample.length * 0.9995))], hi = hi0 > lo ? hi0 : lo + 1;
  const counts = new Float64Array(bins), k = bins / (hi - lo); for (const v of sample) { const b = Math.floor((v - lo) * k); counts[b < 0 ? 0 : b >= bins ? bins - 1 : b]++; }
  return { lo, hi, counts };
}
/**
 * Otsu's method for several classes: the cut points that make the groups of values as different from each other as possible.
 * Returns classes - 1 cut points as bin numbers (a value belongs to the upper group when its bin is at or above the cut). Every combination is tried.
 */
export function otsuCuts(counts: ArrayLike<number>, classes: 2 | 3 | 4): number[] {
  const n = counts.length, P = new Float64Array(n + 1), S = new Float64Array(n + 1); for (let i = 0; i < n; i++) { P[i + 1] = P[i] + counts[i]; S[i + 1] = S[i] + counts[i] * i; }
  const part = (a: number, b: number) => { const w = P[b] - P[a]; if (w <= 0) return -1; const m = S[b] - S[a]; return (m * m) / w; };
  let best = -1, cuts: number[] = [];
  if (classes === 2) { for (let a = 1; a < n; a++) { const x = part(0, a), y = part(a, n); if (x < 0 || y < 0) continue; if (x + y > best) { best = x + y; cuts = [a]; } } }
  else if (classes === 3) { for (let a = 1; a < n - 1; a++) { const x = part(0, a); if (x < 0) continue; for (let b = a + 1; b < n; b++) { const y = part(a, b), z = part(b, n); if (y < 0 || z < 0) continue; if (x + y + z > best) { best = x + y + z; cuts = [a, b]; } } } }
  else { for (let a = 1; a < n - 2; a++) { const x = part(0, a); if (x < 0) continue; for (let b = a + 1; b < n - 1; b++) { const y = part(a, b); if (y < 0) continue; for (let c = b + 1; c < n; c++) { const z = part(b, c), w = part(c, n); if (z < 0 || w < 0) continue; if (x + y + z + w > best) { best = x + y + z + w; cuts = [a, b, c]; } } } } }
  // when a cut falls in an empty stretch of the histogram, every place in that stretch is equally good: take its middle
  return cuts.map((c) => { let a = c, b = c; while (a > 1 && !counts[a - 1]) a--; while (b < n - 1 && !counts[b]) b++; return a === b ? c : Math.round((a + b) / 2); });
}
/** The three levels chosen from the histogram alone. When the scan has fewer than four kinds of brightness, the missing levels are spread evenly. */
export function autoLevels(vol: Vol): Levels {
  const h = histogram(vol.data), c = otsuCuts(h.counts, 4), val = (bin: number) => h.lo + (bin / h.counts.length) * (h.hi - h.lo);
  if (c.length === 3) return { soft: val(c[0]), bone: val(c[1]), dense: val(c[2]) };
  const span = h.hi - h.lo; return { soft: h.lo + span * 0.25, bone: h.lo + span * 0.5, dense: h.lo + span * 0.75 };
}

/** Finds the connected bodies of the voxels where pick(i) is true (voxels touching by a face). Returns a body number per voxel (0: none) and the size of each body. */
export function bodies(nx: number, ny: number, nz: number, pick: (i: number) => boolean): { of: Int32Array; sizes: number[] } {
  const n = nx * ny * nz, n2 = nx * ny, of = new Int32Array(n), sizes: number[] = [0]; let stack = new Int32Array(1 << 16);
  for (let s = 0; s < n; s++) {
    if (of[s] || !pick(s)) continue;
    const id = sizes.length; let top = 0, size = 0; stack[top++] = s; of[s] = id;
    while (top) {
      const c = stack[--top]; size++; const i = c % nx, j = ((c / nx) | 0) % ny, k = (c / n2) | 0;
      if (top + 6 > stack.length) { const g = new Int32Array(stack.length * 2); g.set(stack); stack = g; }
      if (i > 0 && !of[c - 1] && pick(c - 1)) { of[c - 1] = id; stack[top++] = c - 1; }
      if (i < nx - 1 && !of[c + 1] && pick(c + 1)) { of[c + 1] = id; stack[top++] = c + 1; }
      if (j > 0 && !of[c - nx] && pick(c - nx)) { of[c - nx] = id; stack[top++] = c - nx; }
      if (j < ny - 1 && !of[c + nx] && pick(c + nx)) { of[c + nx] = id; stack[top++] = c + nx; }
      if (k > 0 && !of[c - n2] && pick(c - n2)) { of[c - n2] = id; stack[top++] = c - n2; }
      if (k < nz - 1 && !of[c + n2] && pick(c + n2)) { of[c + n2] = id; stack[top++] = c + n2; }
    }
    sizes.push(size);
  }
  return { of, sizes };
}

/**
 * Looks for the gap between the upper and the lower dense material: counts dense voxels in every slice, smooths the counts,
 * and accepts a slice as the gap only when the count there is at most a quarter of the smaller of the two humps beside it.
 * Returns the slice number of the gap, or null when there is no clear gap (teeth in contact, one jaw only).
 */
export function occlusalGap(perSlice: ArrayLike<number>, dz: number): number | null {
  const n = perSlice.length, r = Math.max(1, Math.round(0.8 / Math.max(dz, 1e-6))), sm = new Float64Array(n);
  for (let k = 0; k < n; k++) { let s = 0, c = 0; for (let q = Math.max(0, k - r); q <= Math.min(n - 1, k + r); q++) { s += perSlice[q]; c++; } sm[k] = s / c; }
  const left = new Float64Array(n), right = new Float64Array(n); let m = 0, top = 0; for (let k = 0; k < n; k++) { m = Math.max(m, sm[k]); left[k] = m; top = m; } m = 0; for (let k = n - 1; k >= 0; k--) { m = Math.max(m, sm[k]); right[k] = m; }
  if (top <= 0) return null; let best: number | null = null, bestScore = 0;
  for (let k = 1; k < n - 1; k++) { const hump = Math.min(left[k], right[k]); if (hump < 0.2 * top || sm[k] > 0.25 * hump) continue; const score = hump - sm[k]; if (score > bestScore) { bestScore = score; best = k; } }
  if (best === null) return null;
  // the middle of the flat bottom of the gap, so that the cut does not sit at the edge of a tooth
  let a = best, b = best; while (a > 0 && sm[a - 1] <= sm[best] + 1e-9 + 0.02 * bestScore) a--; while (b < n - 1 && sm[b + 1] <= sm[best] + 1e-9 + 0.02 * bestScore) b++;
  return Math.round((a + b) / 2);
}

export type RuleOptions = { levels?: Partial<Levels>; minDenseMm3?: number; minBoneMm3?: number };
/** The whole rule method on one working volume. `tick` is told how far it is, from 0 to 1. */
export function segmentByRules(vol: Vol, opt: RuleOptions = {}, tick?: (done: number) => void): Segmented {
  const { nx, ny, nz, data } = vol, n = nx * ny * nz, n2 = nx * ny, voxel = vol.dx * vol.dy * vol.dz, messages: string[] = [];
  const auto = autoLevels(vol), given = opt.levels ?? {}, ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const levels: Levels = { soft: ok(given.soft) ? given.soft : auto.soft, bone: ok(given.bone) ? given.bone : auto.bone, dense: ok(given.dense) ? given.dense : auto.dense };
  if (!(levels.dense > levels.bone)) throw new Error('The level for dense material must be above the level for bone');
  tick?.(0.1);
  // 1. the densest material: bodies above the dense level, without specks
  const minDense = Math.max(2, Math.round((opt.minDenseMm3 ?? 4) / voxel)), d = bodies(nx, ny, nz, (i) => data[i] >= levels.dense), labels = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (d.of[i] && d.sizes[d.of[i]] >= minDense) labels[i] = 2;
  tick?.(0.4);
  // 2. bone: at or above the bone level, but not the thin shell around dense bodies (the edge of a tooth always passes through the bone range)
  const near = (i: number) => { const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / n2) | 0; return (x > 0 && labels[i - 1] === 2) || (x < nx - 1 && labels[i + 1] === 2) || (y > 0 && labels[i - nx] === 2) || (y < ny - 1 && labels[i + nx] === 2) || (z > 0 && labels[i - n2] === 2) || (z < nz - 1 && labels[i + n2] === 2); };
  const shell = new Uint8Array(n); for (let i = 0; i < n; i++) if (labels[i] !== 2 && data[i] >= levels.bone && near(i)) shell[i] = 1;
  const b = bodies(nx, ny, nz, (i) => labels[i] !== 2 && !shell[i] && data[i] >= levels.bone), biggest = b.sizes.reduce((m, s) => Math.max(m, s), 0), minBone = Math.max(Math.round((opt.minBoneMm3 ?? 100) / voxel), Math.round(biggest * 0.01), 2);
  const boneBodies = new Set<number>(); for (let i = 0; i < n; i++) { const id = b.of[i]; if (id && b.sizes[id] >= minBone) { labels[i] = 1; boneBodies.add(id); } }
  // the shell goes back to bone where it lies against kept bone (roots inside the jaw), so no hole is left around a root
  for (let i = 0; i < n; i++) if (shell[i]) { const x = i % nx, y = ((i / nx) | 0) % ny, z = (i / n2) | 0; if ((x > 0 && labels[i - 1] === 1) || (x < nx - 1 && labels[i + 1] === 1) || (y > 0 && labels[i - nx] === 1) || (y < ny - 1 && labels[i + nx] === 1) || (z > 0 && labels[i - n2] === 1) || (z < nz - 1 && labels[i + n2] === 1)) shell[i] = 2; }
  for (let i = 0; i < n; i++) if (shell[i] === 2) labels[i] = 1;
  tick?.(0.8);
  // 3. upper and lower dense material, only when a clear gap exists
  const perSlice = new Float64Array(nz); for (let i = 0; i < n; i++) if (labels[i] === 2) perSlice[(i / n2) | 0]++;
  const gap = occlusalGap(perSlice, vol.dz); let upperBodies = 0, lowerBodies = 0; const denseBodies = new Set<number>();
  if (gap !== null) {
    const zsum = new Float64Array(d.sizes.length); for (let i = 0; i < n; i++) if (labels[i] === 2) zsum[d.of[i]] += (i / n2) | 0;
    const upper = new Uint8Array(d.sizes.length); for (let id = 1; id < d.sizes.length; id++) if (d.sizes[id] >= minDense) { if (zsum[id] / d.sizes[id] > gap) { upper[id] = 1; upperBodies++; } else lowerBodies++; }
    if (upperBodies && lowerBodies) { for (let i = 0; i < n; i++) if (labels[i] === 2 && upper[d.of[i]]) labels[i] = 3; }
  }
  const split = gap !== null && upperBodies > 0 && lowerBodies > 0;
  if (!split) messages.push('The dense material was not split into upper and lower: no clear gap between them was found in this scan.');
  for (let id = 1; id < d.sizes.length; id++) if (d.sizes[id] >= minDense) denseBodies.add(id);
  const count = [0, 0, 0, 0]; for (let i = 0; i < n; i++) count[labels[i]]++;
  const mk = (id: number, key: string, name: string, bodyCount: number): Structure => ({ id, key, name, color: COLORS[key], voxels: count[id], volume_mm3: Math.round(count[id] * voxel * 10) / 10, bodies: bodyCount });
  const structures: Structure[] = [mk(1, 'bone', 'Bone', boneBodies.size)];
  if (split) structures.push(mk(2, 'dense_lower', 'Dense material, lower (teeth, fillings, metal)', lowerBodies), mk(3, 'dense_upper', 'Dense material, upper (teeth, fillings, metal)', upperBodies));
  else structures.push(mk(2, 'dense', 'Dense material (teeth, fillings, metal)', denseBodies.size));
  if (!count[1] && !count[2] && !count[3]) messages.push('Nothing was found above the chosen levels. Lower the levels and run again.');
  tick?.(1);
  return { labels, structures: structures.filter((s) => s.voxels > 0), levels, auto: !ok(given.soft) && !ok(given.bone) && !ok(given.dense), messages, split_at_slice: split ? gap : null };
}

/**
 * The surface of one structure, in mm, turned to the axes of the 3D viewer. The stair steps of the voxels are smoothed out of the surface without shrinking it.
 * When the surface would have more triangles than `maxTriangles`, it is rebuilt from a coarser map (2, 3, ... voxels become one).
 */
export function structureSurface(labels: Uint8Array, id: number, vol: { nx: number; ny: number; nz: number; dx: number; dy: number; dz: number }, maxTriangles = 400000): { mesh: Mesh; coarse: number } {
  for (let g = 1; ; g++) {
    const nx = Math.ceil(vol.nx / g), ny = Math.ceil(vol.ny / g), nz = Math.ceil(vol.nz / g), f = new Float32Array(nx * ny * nz), cnt = g > 1 ? new Uint16Array(nx * ny * nz) : null;
    for (let k = 0; k < vol.nz; k++) for (let j = 0; j < vol.ny; j++) { const row = (k * vol.ny + j) * vol.nx, out = (((k / g) | 0) * ny + ((j / g) | 0)) * nx; for (let i = 0; i < vol.nx; i++) { const o = out + ((i / g) | 0); if (labels[row + i] === id) f[o]++; if (cnt) cnt[o]++; } }
    if (cnt) for (let i = 0; i < f.length; i++) f[i] = cnt[i] ? f[i] / cnt[i] : 0;
    // a cell of the coarse map covers g voxels; its centre sits (g - 1) / 2 voxels into the block
    const mesh = smoothMesh(marchingCubes(f, nx, ny, nz, 0.5, [vol.dx * g, vol.dy * g, vol.dz * g])), shift = [(g - 1) / 2 * vol.dx, (g - 1) / 2 * vol.dy, (g - 1) / 2 * vol.dz];
    if (g > 1) for (let i = 0; i < mesh.positions.length; i += 3) { mesh.positions[i] += shift[0]; mesh.positions[i + 1] += shift[1]; mesh.positions[i + 2] += shift[2]; }
    if (mesh.indices.length / 3 <= maxTriangles || g >= 6) return { mesh: toViewerAxes(mesh), coarse: g };
  }
}
/**
 * The label map packed for the browser: "DHSEG1", a JSON header, then runs of (label, length).
 * The header carries the grid of the labels, how many scan voxels one label cell covers, and the list of structures.
 */
export function packLabels(labels: Uint8Array, head: Record<string, unknown>): Buffer {
  const runs: number[] = []; let cur = labels[0] ?? 0, len = 0;
  const push = (v: number, l: number) => { runs.push(v); while (l >= 0x80) { runs.push((l & 0x7f) | 0x80); l = Math.floor(l / 128); } runs.push(l); };
  for (let i = 0; i < labels.length; i++) { if (labels[i] === cur) len++; else { push(cur, len); cur = labels[i]; len = 1; } } if (len) push(cur, len);
  const json = Buffer.from(JSON.stringify(head), 'utf8'), out = Buffer.alloc(10 + json.length + runs.length); out.write('DHSEG1', 0, 'ascii'); out.writeUInt32LE(json.length, 6); json.copy(out, 10); out.set(runs, 10 + json.length); return out;
}
export function unpackLabels(buf: Buffer): { head: any; labels: Uint8Array } {
  if (buf.toString('ascii', 0, 6) !== 'DHSEG1') throw new Error('Not a label file'); const n = buf.readUInt32LE(6), head = JSON.parse(buf.toString('utf8', 10, 10 + n)), labels = new Uint8Array(head.nx * head.ny * head.nz);
  let o = 10 + n, at = 0; while (o < buf.length) { const v = buf[o++]; let l = 0, mul = 1, b: number; do { b = buf[o++]; l += (b & 0x7f) * mul; mul *= 128; } while (b & 0x80); labels.fill(v, at, at + l); at += l; }
  return { head, labels };
}
