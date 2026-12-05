/**
 * Maths for a stack of slices (a CBCT volume). No browser code here, so it can be tested with plain node.
 * A volume is nz slices of nx by ny values. Slice 0 is the lowest one (towards the chin); the last is the highest.
 * dx, dy, dz are the size of one voxel (one 3D pixel) in mm: across, down within a slice, and between slices.
 */
export type Slice = { width: number; height: number; values: Float32Array; min: number; max: number; instance?: number; position?: number[]; thickness?: number; spacing?: number[] };
export type Volume = { nx: number; ny: number; nz: number; data: Float32Array; dx: number; dy: number; dz: number; min: number; max: number; spacingKnown: boolean };
export type Plane = { width: number; height: number; values: Float32Array; sx: number; sy: number };   // sx, sy: mm per pixel across and down
export const MAX_SLICES = 600, MAX_BYTES = 1.5e9;

/** Why a stack is too big to open here, or null when it is fine. Each value takes 4 bytes in memory. */
export function tooBig(nx: number, ny: number, nz: number): string | null {
  if (nz > MAX_SLICES) return `This scan has ${nz} slices. This viewer opens up to ${MAX_SLICES} slices`;
  if (nx * ny * nz * 4 > MAX_BYTES) return 'This scan is too large for the memory of a browser (over 1.5 GB). Open it in the imaging software of the CBCT machine';
  return null;
}
/** Orders slices from lowest to highest: by their height in space when every slice says it, otherwise by slice number, otherwise as given. */
export function sortSlices<T extends { instance?: number; position?: number[] }>(slices: T[]): T[] {
  const s = slices.slice(), z = (x: T) => x.position?.[2];
  if (s.every((x) => typeof z(x) === 'number') && new Set(s.map(z)).size === s.length) return s.sort((a, b) => z(a)! - z(b)!);
  if (s.every((x) => typeof x.instance === 'number') && new Set(s.map((x) => x.instance)).size === s.length) return s.sort((a, b) => a.instance! - b.instance!);
  return s;
}
/** Stacks sorted slices into one volume. All slices must have the same size. */
export function buildVolume(sorted: Slice[]): Volume {
  if (!sorted.length) throw new Error('No slices');
  const nx = sorted[0].width, ny = sorted[0].height, nz = sorted.length, big = tooBig(nx, ny, nz); if (big) throw new Error(big);
  if (sorted.some((s) => s.width !== nx || s.height !== ny)) throw new Error('The slices of this scan do not all have the same size');
  const data = new Float32Array(nx * ny * nz); let min = Infinity, max = -Infinity;
  sorted.forEach((s, k) => { data.set(s.values, k * nx * ny); if (s.min < min) min = s.min; if (s.max > max) max = s.max; });
  const sp = sorted[0].spacing, z0 = sorted[0].position?.[2], z1 = sorted[1]?.position?.[2], step = typeof z0 === 'number' && typeof z1 === 'number' ? Math.abs(z1 - z0) : 0;
  const dy = sp?.[0] ?? 1, dx = sp?.[1] ?? 1, dz = step > 0 ? step : sorted[0].thickness ?? dx;
  return { nx, ny, nz, data, dx, dy, dz, min, max, spacingKnown: !!sp && (step > 0 || !!sorted[0].thickness) };
}
/** Axial: one slice as it was taken, seen from below. */
export function axial(v: Volume, k: number): Plane { const n = v.nx * v.ny; return { width: v.nx, height: v.ny, values: v.data.subarray(k * n, (k + 1) * n), sx: v.dx, sy: v.dy }; }
/** Coronal: a cut from left to right at row j, seen from the front. The top of the picture is the highest slice. */
export function coronal(v: Volume, j: number): Plane {
  const out = new Float32Array(v.nx * v.nz), n = v.nx * v.ny;
  for (let k = 0; k < v.nz; k++) out.set(v.data.subarray(k * n + j * v.nx, k * n + (j + 1) * v.nx), (v.nz - 1 - k) * v.nx);
  return { width: v.nx, height: v.nz, values: out, sx: v.dx, sy: v.dz };
}
/** Sagittal: a cut from front to back at column i, seen from the side. The top of the picture is the highest slice. */
export function sagittal(v: Volume, i: number): Plane {
  const out = new Float32Array(v.ny * v.nz), n = v.nx * v.ny;
  for (let k = 0; k < v.nz; k++) { const row = (v.nz - 1 - k) * v.ny, base = k * n + i; for (let j = 0; j < v.ny; j++) out[row + j] = v.data[base + j * v.nx]; }
  return { width: v.ny, height: v.nz, values: out, sx: v.dy, sy: v.dz };
}
/** Length in mm between two points of a plane given in pixels. */
export function distanceMm(a: number[], b: number[], sx: number, sy: number): number { return Math.hypot((b[0] - a[0]) * sx, (b[1] - a[1]) * sy); }
