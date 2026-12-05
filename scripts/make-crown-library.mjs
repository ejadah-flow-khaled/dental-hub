/**
 * Builds the crown library for restoration design, stage 3, from the BodyParts3D teeth already in this repository (CC BY 4.0, see SOURCES.md).
 * Usage, from the root of the repository: node scripts/make-crown-library.mjs
 * Input:  server/sample-media/3d/teeth-atlas.glb (the names of the 28 permanent teeth, no wisdom teeth) and teeth-atlas.stl beside it (the finer surface of the same teeth).
 *         Add --coarse to cut the glTF surface itself.
 *         Add --outlines <file> to also write the cut outline and the long axis of every tooth in the coordinates of the atlas file. scripts/check-cad3.py uses them
 *         as a margin line on the sample scan: the proposed crown must then land on the real crown of that tooth.
 * Output: web/public/crowns/<FDI number>.stl (28 files), web/public/crowns/index.json, server/src/core/crownlib.ts
 *
 * What it does to each tooth:
 *  1. Finds the long axis of the tooth (the direction in which the tooth is longest) and points it at the biting edge.
 *  2. Cuts the tooth with ONE FLAT PLANE at a fixed share of its length measured from the biting edge (the same shares as the tooth chart pictures:
 *     molars 0.36, premolars 0.37, canines 0.39, incisors 0.42) and keeps the crown side. A real cervical line is curved; this cut is flat. It is a simplification.
 *  3. Moves the crown to its own frame: the origin is the centre of the cut outline, z points at the biting edge, x runs along the arch (mesial to distal line), y points to the cheek or lip.
 *  4. Scales it to millimetres on the assumption that one unit of the atlas file is 100 mm (the arch in the file is 0.656 units wide). The exact factor of the mirror is Pending source.
 * The crown is the OUTER SURFACE ONLY. It is open at the cut and has no fitting (inner) surface.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), UNIT_MM = 100, OUTLINE_POINTS = 48;
const QUADRANT = { 'right-upper': 1, 'left-upper': 2, 'left-lower': 3, 'right-lower': 4 };
const KIND = [['central-secondary-incisor', 1], ['lateral-secondary-incisor', 2], ['secondary-canine', 3], ['first-secondary-premolar', 4], ['second-secondary-premolar', 5], ['first-secondary-molar', 6], ['second-secondary-molar', 7]];
const fdiOf = (name) => { const p = name.split('-'), q = QUADRANT[`${p[0]}-${p[1]}`], k = KIND.find(([s]) => name.includes(s)); return q && k ? `${q}${k[1]}` : null; };
const crownShare = (fdi) => { const d = Number(fdi[1]); return d >= 6 ? 0.36 : d >= 4 ? 0.37 : d === 3 ? 0.39 : 0.42; };
const r = (v, n = 4) => Math.round(v * 10 ** n) / 10 ** n;

const buf = fs.readFileSync(path.join(root, 'server', 'sample-media', '3d', 'teeth-atlas.glb'));
const gltf = await new Promise((ok, bad) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', ok, bad));
gltf.scene.updateMatrixWorld(true);

// 1. every tooth as points in the atlas frame, with its long axis
// The names of the teeth come from the glTF file. The finer surface comes from teeth-atlas.stl beside it (the same teeth, about 1,400 triangles each, without names):
// the STL is split into connected pieces and every piece is given to the named tooth whose box it sits in.
const named = [];
gltf.scene.traverse((o) => {
  if (!o.isMesh) return; const fdi = fdiOf(o.name) ?? fdiOf(o.parent?.name ?? ''); if (!fdi) return;
  // the file stores compressed, quantised positions: read them as plain numbers in the atlas frame first
  const src = o.geometry.getAttribute('position'), P = [], box = new THREE.Box3(); for (let i = 0; i < src.count; i++) { const p = new THREE.Vector3().fromBufferAttribute(src, i).applyMatrix4(o.matrixWorld); P.push(p); box.expandByPoint(p); }
  const idx = o.geometry.index ? Array.from(o.geometry.index.array) : P.map((_, i) => i), flip = o.matrixWorld.determinant() < 0, tris = [];
  for (let i = 0; i < idx.length; i += 3) tris.push(flip ? [idx[i], idx[i + 2], idx[i + 1]] : [idx[i], idx[i + 1], idx[i + 2]]);
  named.push({ fdi, P, tris, box });
});
const stlPath = path.join(root, 'server', 'sample-media', '3d', 'teeth-atlas.stl');
if (fs.existsSync(stlPath) && !process.argv.includes('--coarse')) {
  const b = fs.readFileSync(stlPath), n = b.readUInt32LE(80), flat = new Float32Array(n * 9); for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) flat[t * 9 + k] = b.readFloatLE(84 + t * 50 + 12 + k * 4);
  let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(flat, 3)); g = mergeVertices(g, 1e-5);
  const pos = g.getAttribute('position'), ix = g.index.array, parent = Array.from({ length: pos.count }, (_, i) => i), find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let i = 0; i < ix.length; i += 3) { parent[find(ix[i])] = find(ix[i + 1]); parent[find(ix[i + 1])] = find(ix[i + 2]); }
  const pieces = new Map(); for (let i = 0; i < ix.length; i += 3) { const k = find(ix[i]); (pieces.get(k) ?? pieces.set(k, []).get(k)).push([ix[i], ix[i + 1], ix[i + 2]]); }
  const fine = new Map(named.map((t) => [t.fdi, { P: [], tris: [] }]));
  for (const tris of pieces.values()) {
    const used = [...new Set(tris.flat())], pts = used.map((v) => new THREE.Vector3().fromBufferAttribute(pos, v)), c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);
    const home = named.filter((t) => t.box.clone().expandByScalar(0.002).containsPoint(c)).sort((a, b2) => a.box.getCenter(new THREE.Vector3()).distanceTo(c) - b2.box.getCenter(new THREE.Vector3()).distanceTo(c))[0];
    if (!home) throw new Error('A piece of teeth-atlas.stl does not belong to any named tooth. Run with --coarse to use the glTF surface');
    const f = fine.get(home.fdi), at = new Map(used.map((v, i) => [v, f.P.length + i])); f.P.push(...pts); f.tris.push(...tris.map((t) => t.map((v) => at.get(v))));
  }
  for (const t of named) { const f = fine.get(t.fdi); if (f.tris.length < t.tris.length) throw new Error(`Tooth ${t.fdi}: the STL piece is smaller than the glTF tooth`); t.P = f.P; t.tris = f.tris; }
  console.log('surface: teeth-atlas.stl,', pieces.size, 'connected pieces');
} else console.log('surface: teeth-atlas.glb (coarse)');
const teeth = named.map(({ fdi, P, tris }) => {
  const c = P.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(P.length);
  // long axis: the direction of largest spread (power iteration on the covariance)
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const p of P) { const d = [p.x - c.x, p.y - c.y, p.z - c.z]; for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) C[a][b] += d[a] * d[b]; }
  let v = [0.3, 1, 0.2]; for (let it = 0; it < 200; it++) { const w = [0, 1, 2].map((a) => C[a][0] * v[0] + C[a][1] * v[1] + C[a][2] * v[2]), n = Math.hypot(...w); v = w.map((x) => x / n); }
  const ax = new THREE.Vector3(...v), upper = fdi[0] === '1' || fdi[0] === '2'; if ((ax.y > 0) === upper) ax.negate();   // upper teeth bite downwards, lower teeth bite upwards
  return { fdi, P, tris, c, ax, upper };
});
if (teeth.length !== 28) throw new Error(`Expected 28 teeth in the atlas, found ${teeth.length}`);

// order along each arch, from the right second molar to the left second molar, to get the arch direction at each tooth
const archOrder = (upper) => (upper ? ['17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27'] : ['47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37']).map((n) => teeth.find((t) => t.fdi === n));

const outDir = path.join(root, 'web', 'public', 'crowns'); fs.mkdirSync(outDir, { recursive: true });
const index = {}, lib = {}, atlasOutlines = {}; let total = 0;
for (const upper of [true, false]) {
  const arch = archOrder(upper), archCentre = arch.reduce((a, t) => a.add(t.c), new THREE.Vector3()).divideScalar(arch.length);
  arch.forEach((t, i) => {
    const { P, tris, ax } = t, h = P.map((p) => p.dot(ax)), hi = Math.max(...h), lo = Math.min(...h), len = hi - lo, share = crownShare(t.fdi), cut = hi - share * len;
    // 2. plane cut: triangles that cross the plane are split so that the cervical edge is flat
    const out = [], edge = []; const cross = (a, b) => { const k = (cut - h[a]) / (h[b] - h[a]); return P[a].clone().lerp(P[b], k); };
    for (const tri of tris) {
      const inside = tri.map((v) => h[v] >= cut), n = inside.filter(Boolean).length; if (n === 0) continue;
      if (n === 3) { out.push(tri.map((v) => P[v])); continue; }
      const poly = [], onPlane = [];
      for (let k = 0; k < 3; k++) { const a = tri[k], b = tri[(k + 1) % 3]; if (inside[k]) poly.push(P[a]); if (inside[k] !== inside[(k + 1) % 3]) { const x = cross(a, b); poly.push(x); onPlane.push(x); } }
      out.push([poly[0], poly[1], poly[2]]); if (poly.length === 4) out.push([poly[0], poly[2], poly[3]]); edge.push(onPlane);
    }
    // the cut outline: chain the cut segments into closed loops, keep the longest
    const key = (p) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)},${Math.round(p.z * 1e6)}`, next = new Map(), at = new Map();
    for (const [a, b] of edge) { const ka = key(a), kb = key(b); if (ka === kb) continue; at.set(ka, a); at.set(kb, b); (next.get(ka) ?? next.set(ka, []).get(ka)).push(kb); (next.get(kb) ?? next.set(kb, []).get(kb)).push(ka); }
    const seen = new Set(), loops = [];
    for (const start of next.keys()) { if (seen.has(start)) continue; const loop = [start]; seen.add(start); let cur = start; for (;;) { const nx = next.get(cur).find((k) => !seen.has(k)); if (!nx) break; seen.add(nx); loop.push(nx); cur = nx; } loops.push(loop.map((k) => at.get(k))); }
    const perimeter = (l) => l.reduce((s, p, k) => s + p.distanceTo(l[(k + 1) % l.length]), 0); loops.sort((a, b) => perimeter(b) - perimeter(a));
    const loop = loops[0]; if (!loop || loop.length < 8) throw new Error(`Tooth ${t.fdi}: the cut did not give a closed outline`);

    // 3. the frame of the crown
    const z = ax.clone().normalize(), a = arch[Math.max(0, i - 1)].c, b = arch[Math.min(arch.length - 1, i + 1)].c;
    let x = b.clone().sub(a); x.addScaledVector(z, -x.dot(z)).normalize(); let y = new THREE.Vector3().crossVectors(z, x).normalize();
    if (y.dot(t.c.clone().sub(archCentre)) < 0) { x.negate(); y.negate(); }                                     // y points away from the middle of the arch: cheek or lip side
    const towardMidline = (i < 7 ? b : a).clone().sub(t.c), mesial = x.dot(towardMidline) >= 0 ? 1 : -1;        // which way along x is mesial
    // origin: the area centre of the cut outline
    const flat = loop.map((p) => [p.dot(x), p.dot(y)]); let A = 0, cx = 0, cy = 0; for (let k = 0; k < flat.length; k++) { const [x0, y0] = flat[k], [x1, y1] = flat[(k + 1) % flat.length], w = x0 * y1 - x1 * y0; A += w; cx += (x0 + x1) * w; cy += (y0 + y1) * w; }
    cx /= 3 * A; cy /= 3 * A; const o = x.clone().multiplyScalar(cx).addScaledVector(y, cy).addScaledVector(z, cut);
    const local = (p) => { const d = p.clone().sub(o); return [d.dot(x) * UNIT_MM, d.dot(y) * UNIT_MM, d.dot(z) * UNIT_MM]; };

    // outline as evenly spaced points, anticlockwise seen from the biting side, and its long and short directions
    let ring = loop.map((p) => local(p).slice(0, 2)); if (A < 0) ring.reverse();
    const seg = ring.map((p, k) => Math.hypot(ring[(k + 1) % ring.length][0] - p[0], ring[(k + 1) % ring.length][1] - p[1])), per = seg.reduce((s, v) => s + v, 0), outline = [];
    for (let k = 0, j = 0, run = 0; k < OUTLINE_POINTS; k++) { const want = (per * k) / OUTLINE_POINTS; while (run + seg[j] < want) { run += seg[j]; j++; } const f = (want - run) / seg[j], p = ring[j], q = ring[(j + 1) % ring.length]; outline.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); }
    const mx = outline.reduce((s, p) => s + p[0], 0) / outline.length, my = outline.reduce((s, p) => s + p[1], 0) / outline.length; let sxx = 0, sxy = 0, syy = 0;
    for (const p of outline) { sxx += (p[0] - mx) ** 2; sxy += (p[0] - mx) * (p[1] - my); syy += (p[1] - my) ** 2; }
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy), ca = Math.cos(angle), sa = Math.sin(angle), along = outline.map((p) => p[0] * ca + p[1] * sa), acrossV = outline.map((p) => -p[0] * sa + p[1] * ca);
    const long = Math.max(...along) - Math.min(...along), short = Math.max(...acrossV) - Math.min(...acrossV);

    // 4. binary STL in millimetres, in the crown frame
    const stl = Buffer.alloc(84 + out.length * 50); stl.write(`Dental Hub crown library, tooth ${t.fdi}. Derived from BodyParts3D, CC BY 4.0`.slice(0, 79), 0, 'ascii'); stl.writeUInt32LE(out.length, 80);
    let zMax = 0, xs = [Infinity, -Infinity], ys = [Infinity, -Infinity];
    out.forEach((tri, k) => { const v = tri.map(local), e1 = [0, 1, 2].map((c) => v[1][c] - v[0][c]), e2 = [0, 1, 2].map((c) => v[2][c] - v[0][c]), n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]], nl = Math.hypot(...n) || 1;
      let at2 = 84 + k * 50; for (const c of n) { stl.writeFloatLE(c / nl, at2); at2 += 4; } for (const p of v) { for (const c of p) { stl.writeFloatLE(c, at2); at2 += 4; } zMax = Math.max(zMax, p[2]); xs = [Math.min(xs[0], p[0]), Math.max(xs[1], p[0])]; ys = [Math.min(ys[0], p[1]), Math.max(ys[1], p[1])]; } });
    fs.writeFileSync(path.join(outDir, `${t.fdi}.stl`), stl); total += stl.length;
    index[t.fdi] = { file: `${t.fdi}.stl`, triangles: out.length, bytes: stl.length, height_mm: r(zMax, 2), mesiodistal_mm: r(xs[1] - xs[0], 2), buccolingual_mm: r(ys[1] - ys[0], 2), cervical_long_mm: r(long, 2), cervical_short_mm: r(short, 2), tooth_length_mm: r(len * UNIT_MM, 2), crown_share: share, mesial_is: mesial > 0 ? '+x' : '-x', outline_loops: loops.length };
    atlasOutlines[t.fdi] = { margin: loop.filter((_, k) => k % Math.max(1, Math.floor(loop.length / 16)) === 0).map((p) => [r(p.x, 5), r(p.y, 5), r(p.z, 5)]), direction: [r(z.x, 5), r(z.y, 5), r(z.z, 5)] };
    lib[t.fdi] = { height: r(zMax, 3), long: r(long, 3), short: r(short, 3), angle: r(angle, 5), mesial, outline: outline.map((p) => [r(p[0], 3), r(p[1], 3)]) };
  });
}
const order = Object.keys(index).sort();
fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ about: 'Generic crown shapes for restoration design, stage 3. Outer surface only, open at a flat cut. Not patient data.', source: 'BodyParts3D, (c) The Database Center for Life Science, CC BY 4.0. Cut, re-framed and scaled by scripts/make-crown-library.mjs', units: 'millimetres, assuming one atlas unit is 100 mm (Pending source)', frame: 'origin at the centre of the cut outline, z to the biting edge, x along the arch, y to the cheek or lip', wisdom_teeth: 'not in the atlas: 18, 28, 38, 48 use the second molar of the same quadrant', teeth: Object.fromEntries(order.map((k) => [k, index[k]])) }, null, 1));
fs.writeFileSync(path.join(root, 'server', 'src', 'core', 'crownlib.ts'), `/** GENERATED by scripts/make-crown-library.mjs. Do not edit by hand. Cervical outline of every library crown, in millimetres, in the frame of the crown file (web/public/crowns). Derived from BodyParts3D, CC BY 4.0. */
export type CrownShape = { height: number; long: number; short: number; angle: number; mesial: number; outline: number[][] };
export const CROWNS: Record<string, CrownShape> = ${JSON.stringify(Object.fromEntries(order.map((k) => [k, lib[k]])))};
`);
const oi = process.argv.indexOf('--outlines'); if (oi > 0 && process.argv[oi + 1]) fs.writeFileSync(process.argv[oi + 1], JSON.stringify(atlasOutlines));
console.log(`${order.length} crowns, ${Math.round(total / 1024)} KB of STL in web/public/crowns`);
for (const k of order) console.log(k, JSON.stringify(index[k]));
