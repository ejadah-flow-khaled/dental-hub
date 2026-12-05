/**
 * Marching cubes: turns a block of values into a surface of triangles at a chosen level. Our own code; only the two classic lookup tables come from outside (see mctables.ts).
 * The block is treated as surrounded by zeros, so every surface comes out closed, also where a body touches the edge of the scan.
 * Corners that several triangles share are stored once, which keeps files small and lets the surface be checked.
 */
import { EDGE_TABLE, TRI_TABLE } from './mctables';

export type Mesh = { positions: Float32Array; indices: Uint32Array };

// the eight corners of a cube (x, y, z steps) and the two corners of each of its twelve edges, in the order the tables expect
const CORNER = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const EDGE = [[0, 1], [1, 2], [3, 2], [0, 3], [4, 5], [5, 6], [7, 6], [4, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
const AXIS = [0, 1, 0, 1, 0, 1, 0, 1, 2, 2, 2, 2];   // the direction each edge runs in

/**
 * Surface of `field` (nx by ny by nz values, index (k * ny + j) * nx + i) at `level`: the triangles wrap everything at or above the level.
 * `size` is the size of one cell in mm (x, y, z); positions come out in mm, with the centre of value (0,0,0) at the origin.
 */
export function marchingCubes(field: Float32Array | Uint8Array, nx: number, ny: number, nz: number, level: number, size: [number, number, number] = [1, 1, 1]): Mesh {
  // a copy with one empty cell all round, so that no test for the edge of the block is needed in the inner loop
  const px = nx + 2, py = ny + 2, pz = nz + 2, p2 = px * py, pad = new Float32Array(p2 * pz);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) pad.set(field.subarray((k * ny + j) * nx, (k * ny + j + 1) * nx), ((k + 1) * py + j + 1) * px + 1);
  const OFF = CORNER.map((c) => c[0] + c[1] * px + c[2] * p2), made = new Map<number, number>(); let pos = new Float32Array(3 * 4096), np = 0, idx = new Uint32Array(3 * 8192), ni = 0;
  const v = new Float64Array(8), ids = new Int32Array(12);
  for (let k = 0; k < pz - 1; k++) for (let j = 0; j < py - 1; j++) { const row = (k * py + j) * px;
    for (let i = 0; i < px - 1; i++) {
      const o = row + i; let code = 0;
      if (pad[o] < level) code |= 1; if (pad[o + 1] < level) code |= 2; if (pad[o + 1 + px] < level) code |= 4; if (pad[o + px] < level) code |= 8;
      if (pad[o + p2] < level) code |= 16; if (pad[o + 1 + p2] < level) code |= 32; if (pad[o + 1 + px + p2] < level) code |= 64; if (pad[o + px + p2] < level) code |= 128;
      const bits = EDGE_TABLE[code]; if (!bits) continue;
      for (let c = 0; c < 8; c++) v[c] = pad[o + OFF[c]];
      for (let e = 0; e < 12; e++) {
        if (!(bits & (1 << e))) continue;
        const a = EDGE[e][0], b = EDGE[e][1], ai = i + CORNER[a][0], aj = j + CORNER[a][1], ak = k + CORNER[a][2], key = ((ak * py + aj) * px + ai) * 3 + AXIS[e];
        let id = made.get(key);
        if (id === undefined) {
          const t = (level - v[a]) / (v[b] - v[a]), x = ai + t * (CORNER[b][0] - CORNER[a][0]), y = aj + t * (CORNER[b][1] - CORNER[a][1]), z = ak + t * (CORNER[b][2] - CORNER[a][2]);
          if (np + 3 > pos.length) { const g = new Float32Array(pos.length * 2); g.set(pos); pos = g; }
          id = np / 3; pos[np++] = (x - 1) * size[0]; pos[np++] = (y - 1) * size[1]; pos[np++] = (z - 1) * size[2]; made.set(key, id);
        }
        ids[e] = id;
      }
      for (let t = code * 16; TRI_TABLE[t] !== -1; t += 3) {
        if (ni + 3 > idx.length) { const g = new Uint32Array(idx.length * 2); g.set(idx); idx = g; }
        // with a corner's bit set for values below the level, the table's corner order makes every triangle face outwards (checked by the volume test)
        idx[ni++] = ids[TRI_TABLE[t]]; idx[ni++] = ids[TRI_TABLE[t + 1]]; idx[ni++] = ids[TRI_TABLE[t + 2]];
      }
    } }
  return { positions: pos.slice(0, np), indices: idx.slice(0, ni) };
}

/**
 * Smooths a surface without shrinking it much (Taubin's method: a step that pulls every corner towards the middle of its neighbours, then a slightly larger step back).
 * It takes the stair steps out of a surface built from yes or no voxels. Works in place.
 */
export function smoothMesh(m: Mesh, rounds = 8, pull = 0.5, back = -0.53): Mesh {
  const p = m.positions, x = m.indices, nv = p.length / 3; if (!nv) return m;
  const pairs = new Set<number>(), deg = new Uint32Array(nv + 1);
  for (let t = 0; t < x.length; t += 3) for (let e = 0; e < 3; e++) { const a = x[t + e], b = x[t + ((e + 1) % 3)], key = a < b ? a * nv + b : b * nv + a; if (!pairs.has(key)) { pairs.add(key); deg[a + 1]++; deg[b + 1]++; } }
  for (let i = 0; i < nv; i++) deg[i + 1] += deg[i];
  const nb = new Uint32Array(deg[nv]), fill = deg.slice(0, nv); for (const key of pairs) { const a = Math.floor(key / nv), b = key % nv; nb[fill[a]++] = b; nb[fill[b]++] = a; }
  const q = new Float32Array(p.length), step = (k: number) => { for (let i = 0; i < nv; i++) { const s = deg[i], e = deg[i + 1]; if (e === s) { q[i * 3] = p[i * 3]; q[i * 3 + 1] = p[i * 3 + 1]; q[i * 3 + 2] = p[i * 3 + 2]; continue; } let sx = 0, sy = 0, sz = 0; for (let j = s; j < e; j++) { const o = nb[j] * 3; sx += p[o]; sy += p[o + 1]; sz += p[o + 2]; } const c = e - s; q[i * 3] = p[i * 3] + k * (sx / c - p[i * 3]); q[i * 3 + 1] = p[i * 3 + 1] + k * (sy / c - p[i * 3 + 1]); q[i * 3 + 2] = p[i * 3 + 2] + k * (sz / c - p[i * 3 + 2]); } p.set(q); };
  for (let r = 0; r < rounds; r++) { step(pull); step(back); }
  return m;
}
/** Volume inside a closed surface, in the cube of its length unit. Positive when the triangles face outwards. */
export function meshVolume(m: Mesh): number {
  const p = m.positions, x = m.indices; let s = 0;
  for (let t = 0; t < x.length; t += 3) { const a = x[t] * 3, b = x[t + 1] * 3, c = x[t + 2] * 3; s += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]); }
  return s / 6;
}
/** How many edges are not shared by exactly two triangles. 0 means the surface is closed with no seam. */
export function openEdges(m: Mesh): number {
  const seen = new Map<string, number>(), x = m.indices;
  for (let t = 0; t < x.length; t += 3) for (let e = 0; e < 3; e++) { const a = x[t + e], b = x[t + ((e + 1) % 3)], key = a < b ? `${a}_${b}` : `${b}_${a}`; seen.set(key, (seen.get(key) ?? 0) + 1); }
  let bad = 0; for (const n of seen.values()) if (n !== 2) bad++; return bad;
}
/** Turns points about the x axis so that "up" (the slice direction) becomes the y axis and the front of the patient faces the viewer: (x, y, z) becomes (x, z, -y). A turn only, nothing is mirrored. */
export function toViewerAxes(m: Mesh): Mesh { const p = new Float32Array(m.positions.length); for (let i = 0; i < p.length; i += 3) { p[i] = m.positions[i]; p[i + 1] = m.positions[i + 2]; p[i + 2] = -m.positions[i + 1]; } return { positions: p, indices: m.indices }; }

/** Binary STL (the usual file for 3D surfaces): 80 bytes of header, the number of triangles, then 50 bytes per triangle. */
export function meshToStl(m: Mesh, title = 'Dental Hub segmentation'): Buffer {
  const n = m.indices.length / 3, out = Buffer.alloc(84 + n * 50), p = m.positions, x = m.indices; out.write(title.slice(0, 79), 0, 'ascii'); out.writeUInt32LE(n, 80);
  for (let t = 0, o = 84; t < n; t++, o += 50) {
    const a = x[t * 3] * 3, b = x[t * 3 + 1] * 3, c = x[t * 3 + 2] * 3, ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const len = Math.hypot(nx, ny, nz) || 1; nx /= len; ny /= len; nz /= len;
    out.writeFloatLE(nx, o); out.writeFloatLE(ny, o + 4); out.writeFloatLE(nz, o + 8);
    for (let q = 0; q < 3; q++) { const s = [a, b, c][q]; out.writeFloatLE(p[s], o + 12 + q * 12); out.writeFloatLE(p[s + 1], o + 16 + q * 12); out.writeFloatLE(p[s + 2], o + 20 + q * 12); }
  }
  return out;
}
