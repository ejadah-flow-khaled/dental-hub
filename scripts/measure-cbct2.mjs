#!/usr/bin/env node
/**
 * Measures the CBCT tools (server/src/core/cbct2.ts) on volumes made here and on the test phantom, and prints the numbers written in docs/CBCT-TOOLS.md.
 * Made shapes only, no patient scan. Run after building the server: cd server && npm run build && cd .. && node scripts/measure-cbct2.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url);
const C = require(path.join(ROOT, 'server/dist/core/cbct2.js')), { greyAt } = require(path.join(ROOT, 'server/dist/core/implant3d.js')), { sliceHead, sortSlices } = require(path.join(ROOT, 'server/dist/core/volread.js'));

let seed = 11; const noise = (s) => { seed = (seed * 1103515245 + 12345) % 2147483648; const u = seed / 2147483648; seed = (seed * 1103515245 + 12345) % 2147483648; const v = seed / 2147483648; return s * Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * v); };
const made = (n, nz, d, f) => { const data = new Float32Array(n * n * nz); for (let k = 0; k < nz; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) data[(k * n + j) * n + i] = f(i * d, j * d, k * d); return { nx: n, ny: n, nz, dx: d, dy: d, dz: d, data, slice(k) { return k < 0 || k >= nz ? null : data.subarray(k * n * n, (k + 1) * n * n); } }; };
const arc = (cx, cy, r, a0, a1, n, z) => Array.from({ length: n }, (_, q) => { const a = ((a0 + ((a1 - a0) * q) / (n - 1)) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a), z]; });
const stats = (e) => ({ mean: e.reduce((a, b) => a + b, 0) / e.length, max: Math.max(...e) });
const f2 = (n) => n.toFixed(2);

// 1. the canal on made jaws: voxel size, noise and canal radius changed one at a time
const truth = (y) => [20 + 0.6 * Math.sin(y / 6), 7 + (y - 5) * 0.08];
const jaw = (d, sigma, radius, withCanal, bone = 1400, inside = 120, wall = 0) => { seed = 11; const n = Math.round(40 / d), nz = Math.round(20 / d); return made(n, nz, d, (x, y, z) => { let v = x >= 17 && x <= 23 && y >= 30 && y <= 34 && z >= 13 && z <= 19 ? 2600 : x >= 14 && x <= 26 && z >= 2 && z <= 16 ? bone : x >= 6 && x <= 34 ? 300 : 0; if (withCanal && y >= 3 && y <= 37) { const [cx, cz] = truth(y), r = Math.hypot(x - cx, z - cz); if (r <= radius) v = inside; else if (wall && r <= radius + 0.5) v = wall; } return v + noise(sigma); }); };
const curve = C.smoothCurve(arc(-10, 20, 30, -30, 30, 7, 12)), foramina = [[20, 5, 7], [20, 35, 9.4]];
console.log('\n1. Nerve canal on made jaws (canal 120, bone 1400, soft tissue 300, air 0, a tooth 2600). Error: 3D distance from the found point to the true centre line, in the section plane.');
console.log('voxel mm | noise | canal width mm | found on sections | mean error mm | largest error mm | mean score | width estimate mm | same jaw without canal | seconds');
console.log('(the last rows: bone 900 like spongy bone, canal 500 inside; with or without a brighter wall of 1300, 0.5 mm thick)');
for (const [d, sigma, radius, bone, inside, wall] of [[0.25, 25, 1], [0.4, 25, 1], [0.5, 25, 1], [0.25, 60, 1], [0.25, 100, 1], [0.25, 150, 1], [0.25, 25, 0.75], [0.4, 60, 0.75], [0.25, 25, 0.5], [0.4, 60, 1, 900, 500, 1300], [0.4, 100, 1, 900, 500, 1300], [0.4, 60, 1, 900, 500, 0], [0.4, 100, 1, 900, 500, 0], [0.4, 150, 1, 900, 500, 0]]) {
  const v = jaw(d, sigma, radius, true, bone, inside, wall), lv = C.boneLevels(v.data), t0 = Date.now(), r = C.findCanal(v, curve, lv, foramina), sec = (Date.now() - t0) / 1000, none = jaw(d, sigma, radius, false, bone, inside, wall), n = C.findCanal(none, curve, C.boneLevels(none.data), foramina);
  const tag = bone ? ` (bone ${bone}, canal ${inside}, wall ${wall || 'none'}, level ${Math.round(lv.bone)})` : '';
  if (!r.canals.length) { console.log(`${d} | ${sigma} | ${2 * radius}${tag} | not found (of ${r.sections}) | | | | | ${n.canals.length ? 'FOUND (false)' : 'not found'} | ${sec.toFixed(1)}`); continue; }
  const c = r.canals[0], e = stats(c.points.map((p) => { const [cx, cz] = truth(p[1]); return Math.hypot(p[0] - cx, p[2] - cz); }));
  console.log(`${d} | ${sigma} | ${2 * radius}${tag} | ${c.points.length} of ${r.sections} | ${f2(e.mean)} | ${f2(e.max)} | ${f2(c.mean_confidence)} | ${f2(c.diameter)} | ${n.canals.length ? 'FOUND (false)' : 'not found'} | ${sec.toFixed(1)}`);
}

// 2. bone thickness on a made ridge: the cheek side narrows with depth
const A = (z) => 16 + 0.1 * (15 - z), B = (z) => 25 - 0.4 * (15 - z);
console.log('\n2. Bone thickness on a made ridge (bone 1200, soft 300, noise as given, bone level 750 typed), implant 4 mm wide at x = 20, crest at z = 15. Error against the drawn shape.');
console.log('voxel mm | noise | levels | largest error cheek mm | largest error tongue mm');
for (const [d, sigma] of [[0.25, 0], [0.4, 0], [0.25, 60], [0.4, 60], [0.5, 60]]) {
  seed = 5; const n = Math.round(40 / d), nz = Math.round(20 / d), v = made(n, nz, d, (x, y, z) => (z <= 15 && x >= A(z) && x <= B(z) ? 1200 : 300) + noise(sigma)); 
  const left = C.smoothCurve(arc(-10, 20, 30, -30, 30, 7, 12)), f = C.curveFrame(left, C.onCurve(left, [20, 20, 15]).mm), w = C.boneWidths(v, [20, 20, 15], [0, 0, -1], 2, f.cheek, 750);   // typed by hand: this ridge has only two kinds of brightness, so the four class rule does not apply
  const ec = Math.max(...w.rows.map((r) => Math.abs(r.cheek_mm - (B(15 - r.level_mm) - 22)))), et = Math.max(...w.rows.map((r) => Math.abs(r.tongue_mm - (18 - A(15 - r.level_mm)))));
  console.log(`${d} | ${sigma} | ${w.rows.map((r) => r.level_mm).join(', ')} | ${f2(ec)} | ${f2(et)}`);
}

// 3. the panoramic picture against a separate count with greyAt
const ring = made(80, 24, 0.5, (x, y, z) => (Math.abs(Math.hypot(x - 20, y - 20) - 15) <= 2 ? 1000 : 0) + 10 * z), rc = C.smoothCurve(arc(20, 20, 15, 200, 340, 9, 6));
let worst = 0; for (const slab of [0, 4, 10, 20]) { const pano = C.panoramic(ring, rc, slab); for (let col = 0; col < pano.width; col++) for (let row = 0; row < pano.height; row++) { const z = (ring.nz - 1 - row) * 0.5, [x, y] = rc.at[col], [nx, ny] = rc.cheek[col], vals = []; for (let t = -slab / 2; t <= slab / 2 + 1e-9; t += 0.5) { const g = greyAt(ring, [x + nx * t, y + ny * t, z]); if (g !== null) vals.push(g); } const want = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN, got = pano.values[row * pano.width + col]; if (want === want) worst = Math.max(worst, Math.abs(got - want)); } }
console.log(`\n3. Panoramic picture against a separate count (greyAt of the implant check), every column and row, slabs 0, 4, 10 and 20 mm: largest difference ${worst.toExponential(1)} grey values.`);

// 4. the test phantom
const dir = path.join(ROOT, 'server/sample-media/cbct-phantom');
if (fs.existsSync(dir)) {
  const heads = sortSlices(fs.readdirSync(dir).map((f) => ({ p: path.join(dir, f), head: sliceHead(fs.readFileSync(path.join(dir, f))) }))), h0 = heads[0].head, nx = h0.width, ny = h0.height;
  const sl = heads.map((h) => { const b = fs.readFileSync(h.p), o = new Float32Array(nx * ny); for (let i = 0; i < o.length; i++) o[i] = b.readUInt16LE(h.head.pixelAt + i * 2) * h.head.slope + h.head.intercept; return o; }), all = new Float32Array(nx * ny * sl.length); sl.forEach((a, k) => all.set(a, k * nx * ny));
  const s = { nx, ny, nz: sl.length, dx: 0.4, dy: 0.4, dz: 0.4, slice: (k) => sl[k] ?? null }, lv = C.boneLevels(all), arch = C.suggestArch(s, 12, lv.bone);
  const line = []; for (let y = 18; y < 60; y += 0.5) line.push([30, y]); for (let a = 0; a < Math.PI; a += 0.5 / 34) line.push([64 - 34 * Math.cos(a), 60 + 34 * Math.sin(a)]); for (let y = 60; y > 18; y -= 0.5) line.push([98, y]);
  const mid = line.map(([x, y]) => [x * 0.4, (127 - y) * 0.4]), off = arch.map((p) => Math.min(...mid.map((m) => Math.hypot(m[0] - p[0], m[1] - p[1]))));
  const c = C.smoothCurve(arch), r = C.findCanal(s, c, lv), errs = r.canals.map((k) => stats(k.points.map((p) => Math.hypot(p[0] - (p[0] < 25 ? 12 : 39.2), p[2] - 7.6))));
  const w = C.boneWidths(s, [12, 36, 17.6], [0, 0, -1], 2, [-1, 0, 0], lv.bone);
  console.log(`\n4. Test phantom (64 slices of 128 x 128, 0.4 mm): bone level by the rule ${Math.round(lv.bone)}. Suggested arch on the slice at 12 mm: ${arch.length} points, distance from the middle line of the U: mean ${f2(stats(off).mean)} mm, largest ${f2(stats(off).max)} mm.`);
  console.log(`   Canal attempt without foramen marks on the suggested curve: ${r.canals.map((k, i) => `side ${k.side} ${k.points.length} sections, y ${k.points[0][1]} to ${k.points[k.points.length - 1][1]} mm, mean error ${f2(errs[i].mean)} mm, largest ${f2(errs[i].max)} mm, width estimate ${k.diameter} mm`).join('; ')}. True canals: x = 12 and 39.2 mm, z = 7.6 mm, y about 28.6 to 43.6 mm, 1.2 mm wide and 2.8 mm high.`);
  console.log(`   Bone thickness beside a 4 mm implant at x = 12, y = 36: ${w.rows.map((x) => `${x.level_mm} mm: ${x.cheek_mm} / ${x.tongue_mm}`).join(', ')} (true 0.6 mm on each side: the leg is 13 voxels = 5.2 mm wide).`);
}
