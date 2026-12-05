/**
 * Tests for the CBCT tools beside implant planning: the arch curve, the panoramic picture (against a separate count), cross sections, bone thickness on the
 * cheek and tongue sides at each level, which side is the cheek, the automatic attempt to find the nerve canal (against the true path of a canal made here, and a
 * plain "not found" when there is none), bad input, permissions, the wall between clinics, and that an automatic canal is not used for distances until accepted.
 * No sample media is needed: every scan is built in this file (made shapes, not a patient).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { P3, Slices, checkPlan, greyAt } from '../core/implant3d';
import { autoLevels } from '../core/segrules';
import { AUTO_NOTE, CANAL, ESTIMATE, boneLevels, boneWidths, cleanCurve, crossSection, curveFrame, findCanal, fromSection, onCurve, panoramic, smoothCurve, suggestArch, toSection } from '../core/cbct2';

const DOCTOR = 'dr.hany@smilepoint.test', ACCOUNTS = 'accounts@smilepoint.test', OTHER = 'it@deltadental.test', CENTRE = 'it@nilescan.test';
let app: any, base = '', orgId = '', pid = '';
const jar: Record<string, string> = {};
async function api(who: string | null, method: string, url: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (who && !jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; if (who) headers.cookie = jar[who];
  const r = await fetch(base + url, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data };
}
const near = (got: number, want: number, tol: number, what: string) => assert.ok(Math.abs(got - want) <= tol, `${what}: got ${got}, expected ${want} within ${tol}`);
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  pid = (await tx({ orgId } as any, (q) => q('select id from patients where deleted_at is null order by created_at limit 1')))[0].id;
});
after(async () => { await app.close(); await pool.end(); });

// ---------- scans made here
type Made = { nx: number; ny: number; nz: number; d: number; data: Float32Array };
function made(nx: number, ny: number, nz: number, d: number, value: (x: number, y: number, z: number) => number): Made {
  const data = new Float32Array(nx * ny * nz); for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) data[(k * ny + j) * nx + i] = value(i * d, j * d, k * d); return { nx, ny, nz, d, data };
}
const slicesOf = (m: Made): Slices => ({ nx: m.nx, ny: m.ny, nz: m.nz, dx: m.d, dy: m.d, dz: m.d, slice: (k) => (k < 0 || k >= m.nz ? null : m.data.subarray(k * m.nx * m.ny, (k + 1) * m.nx * m.ny)) });
let seed = 11; const noise = (sigma: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; const u = seed / 2147483648; seed = (seed * 1103515245 + 12345) % 2147483648; const v = seed / 2147483648; return sigma * Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * v); };
/** Points clicked along an arc of a circle centred at (cx, cy), at the height z. */
const arc = (cx: number, cy: number, r: number, fromDeg: number, toDeg: number, n: number, z: number): P3[] => Array.from({ length: n }, (_, q) => { const a = ((fromDeg + ((toDeg - fromDeg) * q) / (n - 1)) * Math.PI) / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a), z] as P3; });

test('the arch curve: passes through the clicked points, is sampled evenly, has the right length, and the cheek side is away from the centre', () => {
  const pts = arc(20, 20, 15, 200, 340, 9, 12), c = smoothCurve(pts);
  for (const p of pts) { let best = Infinity; for (const q of c.at) best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1])); assert.ok(best <= 0.26, `the curve passes within half a step of each clicked point: ${best}`); }
  near(c.length, (15 * 140 * Math.PI) / 180, 0.4, 'length of the arc (36.65 mm)');
  for (let n = 1; n < c.at.length - 1; n++) near(Math.hypot(c.at[n][0] - c.at[n - 1][0], c.at[n][1] - c.at[n - 1][1]), 0.5, 0.02, 'even steps');
  c.at.forEach((q, n) => assert.ok(c.cheek[n][0] * (q[0] - 20) + c.cheek[n][1] * (q[1] - 20) > 0.99 * 15 * 0.99, 'the cheek direction points away from the centre of the arch'));
  // the order of the clicks does not change the cheek side
  const back = smoothCurve([...pts].reverse()); back.at.forEach((q, n) => assert.ok(back.cheek[n][0] * (q[0] - 20) + back.cheek[n][1] * (q[1] - 20) > 0));
  assert.equal(c.z, 12); const f = curveFrame(c, c.length / 2); near(f.at[1], 5, 0.05, 'the middle of the arc is its lowest point (y = 20 - 15)'); near(f.cheek[1], -1, 1e-3, 'there the cheek side is straight down in y');
  assert.equal(Math.round(onCurve(c, [20, 3, 12]).cheek_mm * 100) / 100, 2, 'a point 2 mm outside the arc is 2 mm to the cheek side');
  // bad input is refused in plain words
  for (const bad of [pts.slice(0, 4), [...pts, ...arc(20, 20, 15, 0, 60, 7, 12)], 'x', [[1, 2]], [...pts.slice(0, 4), [1, 2, NaN]]] as unknown[]) assert.throws(() => smoothCurve(bad), /5 to 15 points|three numbers/);
  assert.throws(() => cleanCurve([pts[0], pts[0], pts[0], pts[0], pts[0], pts[0]]), /5 to 15/, 'repeated clicks on one place count once');
});

// a ring of bone 4 mm thick around (20, 20): the arch of the panoramic and the cross section tests. Values: 1000 in the ring, 0 elsewhere, plus a slope in z so rows differ.
const ring = made(80, 80, 24, 0.5, (x, y, z) => (Math.abs(Math.hypot(x - 20, y - 20) - 15) <= 2 ? 1000 : 0) + 10 * z);

test('the panoramic picture equals a separate count of the same means, and the slab thickness changes it as expected', () => {
  const s = slicesOf(ring), c = smoothCurve(arc(20, 20, 15, 200, 340, 9, 6));
  for (const slab of [0, 4, 10]) {
    const pano = panoramic(s, c, slab); assert.equal(pano.width, c.at.length); assert.equal(pano.height, ring.nz); assert.equal(pano.rowMm, 0.5); assert.equal(pano.colMm, 0.5);
    for (const col of [0, 7, Math.floor(pano.width / 2), pano.width - 1]) for (const row of [0, 5, ring.nz - 1]) {
      // the separate count: greyAt from the implant check, places at every 0.5 mm across the slab
      const z = (ring.nz - 1 - row) * 0.5, [x, y] = c.at[col], [nx, ny] = c.cheek[col], vals: number[] = [];
      for (let t = -slab / 2; t <= slab / 2 + 1e-9; t += 0.5) { const g = greyAt(s, [x + nx * t, y + ny * t, z]); if (g !== null) vals.push(g); }
      near(pano.values[row * pano.width + col], vals.reduce((a, v) => a + v, 0) / vals.length, 1e-3, `slab ${slab}, column ${col}, row ${row}`);
    }
    // the top row is the highest slice: 10 * z higher there; the ring is fully inside a 4 mm slab and about 4/10 of a 10 mm slab
    const mid = Math.floor(pano.width / 2), bottom = pano.values[(ring.nz - 1) * pano.width + mid], topRow = pano.values[mid];
    near(topRow - bottom, 10 * (ring.nz - 1) * 0.5, 1e-3, 'rows run from the top of the scan down');
    if (slab === 0) near(bottom, 1000, 0.5, 'a slab of 0 reads the curve itself, inside the ring'); else if (slab === 4) assert.ok(bottom > 7000 / 9 && bottom <= 1000, `4 mm: 7 of 9 places inside the ring, two on its edges: ${bottom}`); else assert.ok(bottom > 7000 / 21 && bottom < 9000 / 21, `10 mm: 7 of 21 places inside the ring, two on its edges: ${bottom}`);
  }
  assert.throws(() => panoramic(s, c, 50), /between 0 and 40 mm/);
});

test('a cross section: cheek side to the right, places in mm go back and forth exactly', () => {
  const s = slicesOf(ring), c = smoothCurve(arc(20, 20, 15, 200, 340, 9, 6)), q = crossSection(s, c, c.length / 2);
  assert.equal(q.width, 151); near(q.at[1], 5, 0.05, 'the section is at the middle of the arc');
  const row = Math.round((q.top - 3) / q.rowMm), val = (u: number) => q.values[row * q.width + Math.round((u + q.half) / q.colMm)];
  assert.ok(val(0) > 900 && val(1.5) > 900 && val(-1.5) > 900, 'the ring is under the curve'); assert.ok(val(3) < 100 && val(-3) < 100, 'outside the ring on both sides');
  // the cheek side (right) is away from the centre of the arch: a point outside the ring falls on the right half of the picture
  const out = toSection(q, [20, 2, 3]); assert.ok(out.col > (q.width - 1) / 2, 'outside the ring is on the right'); near(out.col * q.colMm - q.half, 3, 0.05, '3 mm to the cheek side'); near(out.off, 0, 1e-3, 'on the plane');
  const back = fromSection(q, out.col, out.row); near(back[0], 20, 1e-3, 'x'); near(back[1], 2, 1e-3, 'y'); near(back[2], 3, 1e-9, 'z');
});

// a ridge of bone for the thickness tests: bone (1200) between x = a(z) and x = b(z) up to the crest at z = 15, soft tissue (300) elsewhere. Voxels of 0.25 mm.
const A = (z: number) => 16 + 0.1 * (15 - z), B = (z: number) => 25 - 0.4 * (15 - z);   // the cheek side narrows with depth here, the tongue side a little
const ridge = made(160, 160, 80, 0.25, (x, y, z) => (z <= 15 && x >= A(z) && x <= B(z) ? 1200 : 300));

test('bone thickness at each level, against the made ridge, with the warning on the cheek side, and the side follows the curve', () => {
  const s = slicesOf(ridge), lv = boneLevels(ridge.data), seg = autoLevels({ data: ridge.data } as any);
  near(lv.bone, seg.bone, 1e-9, 'the bone level comes from the same rule as the segmentation'); assert.ok(lv.bone > 300 && lv.bone < 1200, `bone level ${lv.bone}`);
  // the arch here is centred to the left of the ridge, so the cheek side is +x; the implant: 4 mm wide, straight down at x = 20, entry on the crest
  const left = smoothCurve(arc(-10, 20, 30, -30, 30, 7, 12)), f = curveFrame(left, onCurve(left, [20, 20, 15]).mm); near(f.cheek[0], 1, 1e-3, 'cheek is +x');
  const w = boneWidths(s, [20, 20, 15], [0, 0, -1], 2, f.cheek, lv.bone);
  assert.deepEqual(w.rows.map((r) => r.level_mm), [1, 3, 5, 7]);
  // the true edge after cutting into voxels: half a voxel past the last voxel centre inside the bone
  const edgeHi = (z: number) => (Math.floor(B(z) / 0.25 + 1e-9) + 0.5) * 0.25, edgeLo = (z: number) => (Math.ceil(A(z) / 0.25 - 1e-9) - 0.5) * 0.25;
  for (const r of w.rows) { const z = 15 - r.level_mm; near(r.cheek_mm!, edgeHi(z) - 22, 0.13, `cheek side at ${r.level_mm} mm`); near(r.tongue_mm!, 18 - edgeLo(z), 0.13, `tongue side at ${r.level_mm} mm`); near(r.cheek_mm!, B(z) - 22, 0.26, `cheek side against the drawn shape at ${r.level_mm} mm`); assert.equal(r.cheek_warn, r.cheek_mm! < 1.5); }
  assert.deepEqual(w.rows.map((r) => r.cheek_warn), [false, false, true, true], 'the cheek side falls under 1.5 mm from 5 mm down');
  // the same implant with the arch centred on the other side: the names swap
  const right = smoothCurve(arc(50, 20, 30, 150, 210, 7, 12)), g = curveFrame(right, onCurve(right, [20, 20, 15]).mm); near(g.cheek[0], -1, 1e-3, 'cheek is -x');
  const sw = boneWidths(s, [20, 20, 15], [0, 0, -1], 2, g.cheek, lv.bone); assert.deepEqual(sw.rows.map((r) => [r.cheek_mm, r.tongue_mm]), w.rows.map((r) => [r.tongue_mm, r.cheek_mm]));
  // a vertical reference line (no implant): from the line itself
  const ref = boneWidths(s, [20, 20, 15], [0, 0, -1], 0, f.cheek, lv.bone, [2]); near(ref.rows[0].cheek_mm!, edgeHi(13) - 20, 0.13, 'from the reference line');
  // an implant that starts outside the bone on the cheek side has no bone there; a line that leaves the scan says so
  assert.equal(boneWidths(s, [24.5, 20, 15], [0, 0, -1], 2, f.cheek, lv.bone, [7]).rows[0].cheek_mm, 0);
  const edge = boneWidths(s, [30, 20, 15], [0, 0, -1], 2, f.cheek, 100, [3]).rows[0]; assert.equal(edge.cheek_mm, null); assert.equal(edge.why, 'outside the scan');
  assert.throws(() => boneWidths(s, [20, 20, 15], [1, 0, 0], 2, [1, 0, 0], lv.bone), /along the arch curve/);
});

test('the plan check: bone thickness rows with the curve, the note without it, and an automatic canal is not used until accepted', () => {
  const s = slicesOf(ridge), grid = { nx: ridge.nx, ny: ridge.ny, nz: ridge.nz, dx: 0.25, dy: 0.25, dz: 0.25 }, curve = arc(-10, 20, 30, -30, 30, 7, 12);
  const im = { id: 'a', tooth: 36, diameter: 4, length: 10, entry: [20, 20, 16] as P3, tip: [20, 20, 6] as P3, crest: [21, 20, 15] as P3 };
  const auto = { side: 'A', diameter: 2, points: [[10, 20, 3], [30, 20, 3]] as P3[], auto: true, accepted: false, confidence: [0.9, 0.8] };
  let r = checkPlan({ implants: [im], canals: [auto], curve: { points: curve }, levels: { bone: 750 } }, grid, s);
  assert.equal(r.implants[0].checks.length, 0, 'the automatic canal is left out'); assert.equal(r.canals_waiting, 1); assert.equal(r.waiting_note, AUTO_NOTE); assert.ok(r.nothing_marked, 'with only an unaccepted canal, nothing counts as marked');
  // the crest mark is projected on the implant's centre line: z = 15, so the levels are the same as in the test above
  const rows = r.implants[0].widths!.rows; assert.equal(r.implants[0].widths!.crest_marked, true); assert.deepEqual(rows, boneWidths(s, [20, 20, 15], [0, 0, -1], 2, [1, 0, 0], 750).rows);
  assert.equal((r.widths as any).estimate, ESTIMATE); assert.equal((r.widths as any).bone_level, 750); assert.equal((r.widths as any).bone_level_by, 'given');
  r = checkPlan({ implants: [im], canals: [{ ...auto, accepted: true }, { side: 'B', diameter: 2, points: [[20, 10, 3], [20, 30, 3]] }], curve: { points: curve } }, grid, s);
  assert.deepEqual(r.implants[0].checks.map((c) => [c.with, c.source]), [['A', 'automatic, accepted'], ['B', 'dentist']]); assert.equal(r.canals_waiting, 0);
  assert.equal(r.implants[0].checks[0].distance_mm, 2, 'tip at z = 6, canal centre at 3, radius 1'); assert.equal((r.widths as any).bone_level_by, 'rule');
  // reference lines and chosen levels
  r = checkPlan({ implants: [im], curve: { points: curve }, refs: [[20, 25, 15]], width_levels: [2, 4], cheek_warn: 3, levels: { bone: 750 } }, grid, s);
  assert.deepEqual(r.refs[0].rows.map((x: any) => x.level_mm), [2, 4]); assert.ok(r.refs[0].rows.every((x: any) => x.cheek_warn === x.cheek_mm < 3));
  // without the curve or without the scan the thickness is not measured, and the reason is given
  assert.match((checkPlan({ implants: [im] }, grid, s).widths as any).missing, /Draw the arch curve/); assert.match((checkPlan({ implants: [im], curve: { points: curve } }).widths as any).missing, /needs the scan/);
  assert.equal(checkPlan({ implants: [im], curve: { points: curve.slice(0, 3) } }).implants[0].widths, null, 'a curve still being drawn is not used');
  for (const [bad, re] of [[{ curve: { points: [...curve, ...curve, ...curve] } }, /5 to 15/], [{ width_levels: [1, 2, 3, 4, 5, 6, 7, 8, 9] }, /up to 8/], [{ width_levels: [30] }, /between 0 and 20/], [{ cheek_warn: -1 }, /cheek side/], [{ curve: { points: curve, slab: 99 } }, /slab/], [{ refs: Array(9).fill([1, 1, 1]) }, /8 reference/]] as [any, RegExp][]) assert.throws(() => checkPlan({ implants: [im], ...bad }), re);
});

// ---------- the nerve canal
// a jaw leg made here: bone (1400) for x from 14 to 26 and z from 2 to 16, soft tissue (300) for 8 mm around it, air (0) beyond, a tooth (2600) standing in the bone at y = 30 to 34, a canal (120) of radius 1 mm along a known path, noise of 25.
// The air and the tooth matter: the bone level rule (four kinds of brightness) needs them, as a real scan has them.
const truth = (y: number): [number, number] => [20 + 0.6 * Math.sin(y / 6), 7 + (y - 5) * 0.08];
const jaw = (withCanal: boolean, d = 0.25, nx = 160, ny = 160, nz = 80) => { seed = 11; return made(nx, ny, nz, d, (x, y, z) => { let v = x >= 17 && x <= 23 && y >= 30 && y <= 34 && z >= 13 && z <= 19 ? 2600 : x >= 14 && x <= 26 && z >= 2 && z <= 16 ? 1400 : x >= 6 && x <= 34 ? 300 : 0; if (withCanal && y >= 3 && y <= 37) { const [cx, cz] = truth(y); if (Math.hypot(x - cx, z - cz) <= 1) v = 120; } return v + noise(25); }); };
const errors = (pts: P3[]) => pts.map((p) => { const [cx, cz] = truth(p[1]); return Math.hypot(p[0] - cx, p[2] - cz); });

test('the canal attempt follows a made canal within tolerance between two foramen marks, finds it on both halves without marks, and says plainly when there is none', () => {
  const withC = jaw(true), s = slicesOf(withC), lv = boneLevels(withC.data), curve = smoothCurve(arc(-10, 20, 30, -30, 30, 7, 12));
  const a = findCanal(s, curve, lv, [[20, 5, 7], [20, 35, 9.4]]); assert.equal(a.canals.length, 1);
  const c = a.canals[0], e = errors(c.points), mean = e.reduce((x, y) => x + y, 0) / e.length;
  assert.ok(mean <= 0.35 && Math.max(...e) <= 0.8, `mean error ${mean.toFixed(2)} mm, largest ${Math.max(...e).toFixed(2)} mm`);
  assert.ok(c.points.length >= 0.8 * a.sections, `found on ${c.points.length} of ${a.sections} sections`); assert.ok(c.confidence.every((x) => x >= 0 && x <= 1) && c.mean_confidence >= 0.5);
  near(c.diameter, 2, 0.6, 'the width estimate of a 2 mm canal'); assert.equal(c.confidence.length, c.points.length); assert.equal(c.at_mm.length, c.points.length);
  // without marks: each half of the curve is searched and each half finds its part
  const b = findCanal(s, curve, lv); assert.deepEqual(b.canals.map((x) => x.side), ['A', 'B']);
  for (const x of b.canals) { const ee = errors(x.points); assert.ok(ee.reduce((p, q) => p + q, 0) / ee.length <= 0.35 && Math.max(...ee) <= 0.8, `side ${x.side}`); }
  // the same jaw without a canal: nothing is reported
  const none = jaw(false), n = findCanal(slicesOf(none), curve, boneLevels(none.data)); assert.equal(n.canals.length, 0); assert.ok(n.sections > 20);
  assert.equal(findCanal(slicesOf(none), curve, boneLevels(none.data), [[20, 5, 7], [20, 35, 9.4]]).canals.length, 0);
  assert.throws(() => findCanal(s, curve, lv, [[20, 5, 7]]), /both foramina/); assert.throws(() => findCanal(s, curve, lv, [[20, 19, 7], [20, 21, 7]]), /too close/);
  assert.equal(CANAL.minRun, 8);
});

test('the suggested arch follows a U shaped bone on one slice', () => {
  // a U of bone 4 mm wide: a half circle of radius 12 around (20, 16) at the front (small y) and two legs going back to y = 34
  const u = made(80, 80, 6, 0.5, (x, y) => { const dist = y <= 16 ? Math.abs(Math.hypot(x - 20, y - 16) - 12) : Math.min(Math.abs(x - 8), Math.abs(x - 32)) + (y > 34 ? 99 : 0); return dist <= 2 ? 1400 : 200; });
  const pts = suggestArch(slicesOf(u), 1, 800); assert.equal(pts.length, 12);
  const off = pts.map((p) => p[1] <= 16 ? Math.abs(Math.hypot(p[0] - 20, p[1] - 16) - 12) : Math.min(Math.abs(p[0] - 8), Math.abs(p[0] - 32))); assert.ok(pts.every((p) => p[2] === 1));
  assert.ok(off.every((d) => d <= 2), `every suggested point lies in the bone: ${off.map((d) => d.toFixed(2))}`); assert.ok([...off].sort((a, b) => a - b)[6] <= 0.5, `most lie near the middle of the bone: ${off.map((d) => d.toFixed(2))}`);
  const c = smoothCurve(pts); assert.ok(c.length > 50, `the curve covers the U: ${c.length.toFixed(1)} mm`);
  assert.throws(() => suggestArch(slicesOf(u), 1, 5000), /too little bone/);
});

// ---------- through the app: the canal search on uploaded slices, permissions, another clinic, and the plan saved with its curve and automatic canal
function dicomSlice(values: Float32Array, nx: number, ny: number, k: number, mm: number, uidRoot: string): Buffer {
  const el = (g: number, e: number, vr: string, value: Buffer | string) => { let v = typeof value === 'string' ? Buffer.from(value, 'ascii') : value; if (v.length % 2) v = Buffer.concat([v, Buffer.from(vr === 'UI' ? '\0' : ' ')]);
    const long = ['OB', 'OW', 'UN', 'SQ'].includes(vr), head = Buffer.alloc(long ? 12 : 8); head.writeUInt16LE(g, 0); head.writeUInt16LE(e, 2); head.write(vr, 4, 'ascii'); if (long) head.writeUInt32LE(v.length, 8); else head.writeUInt16LE(v.length, 6); return Buffer.concat([head, v]); };
  const us = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }, px = Buffer.alloc(nx * ny * 2); for (let i = 0; i < nx * ny; i++) px.writeUInt16LE(Math.max(0, Math.min(4095, Math.round(values[i]))), i * 2);
  const sop = '1.2.840.10008.5.1.4.1.1.2', uid = `${uidRoot}.${k + 1}`, meta = Buffer.concat([el(2, 1, 'OB', Buffer.from([0, 1])), el(2, 2, 'UI', sop), el(2, 3, 'UI', uid), el(2, 0x10, 'UI', '1.2.840.10008.1.2.1')]), len = Buffer.alloc(4); len.writeUInt32LE(meta.length);
  const body = Buffer.concat([el(8, 0x16, 'UI', sop), el(8, 0x18, 'UI', uid), el(8, 0x60, 'CS', 'CT'), el(0x10, 0x10, 'PN', 'TEST SHAPES'), el(0x18, 0x50, 'DS', `${mm}`), el(0x20, 0x13, 'IS', String(k + 1)), el(0x20, 0x32, 'DS', `0\\0\\${(k * mm).toFixed(2)}`),
    el(0x28, 2, 'US', us(1)), el(0x28, 4, 'CS', 'MONOCHROME2'), el(0x28, 0x10, 'US', us(ny)), el(0x28, 0x11, 'US', us(nx)), el(0x28, 0x30, 'DS', `${mm}\\${mm}`), el(0x28, 0x100, 'US', us(16)), el(0x28, 0x101, 'US', us(12)), el(0x28, 0x102, 'US', us(11)), el(0x28, 0x103, 'US', us(0)),
    el(0x28, 0x1052, 'DS', '0'), el(0x28, 0x1053, 'DS', '1'), el(0x7fe0, 0x10, 'OW', px)]);
  return Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), el(2, 0, 'UL', len), meta, body]);
}
async function upload(m: Made, title: string): Promise<string> {
  const s = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'cbct', title }); assert.equal(s.status, 201); const root = `2.25.${Date.now()}${Math.floor(Math.random() * 1000)}`;
  for (let k = 0; k < m.nz; k++) { const up = await api(DOCTOR, 'POST', `/api/studies/${s.data.id}/files`, undefined, { type: 'application/dicom', name: `s-${String((k * 7) % m.nz).padStart(3, '0')}-${k}.dcm`, data: dicomSlice(m.data.subarray(k * m.nx * m.ny, (k + 1) * m.nx * m.ny), m.nx, m.ny, k, m.d, root) }); assert.equal(up.status, 201); }
  return s.data.id;
}
/** The made jaw at 0.5 mm voxels, the size of a small upload; values rounded as the DICOM files store them. */
const small = (withCanal: boolean) => { const m = jaw(withCanal, 0.5, 80, 80, 40); for (let i = 0; i < m.data.length; i++) m.data[i] = Math.max(0, Math.min(4095, Math.round(m.data[i]))); return m; };

test('through the app: the canal search on uploaded slices, not used until accepted, saved with the plan; bad input, permissions and another clinic', async () => {
  const withC = small(true), id = await upload(withC, 'Canal test scan (made shapes, not a patient)'), empty = await upload(small(false), 'Canal test scan without a canal (made shapes)');
  const curve = arc(-10, 20, 30, -30, 30, 7, 12), foramina = [[20, 5, 7], [20, 35, 9.4]];
  const r = await api(DOCTOR, 'POST', '/api/cad/canal', { study_id: id, curve: { points: curve }, foramina }); assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.found, true); assert.equal(r.data.canals.length, 1); assert.equal(r.data.estimate, ESTIMATE); assert.equal(r.data.levels_by, 'rule'); assert.equal(r.data.spacing_known, true);
  const e = errors(r.data.canals[0].points), mean = e.reduce((x, y) => x + y, 0) / e.length; assert.ok(mean <= 0.5 && Math.max(...e) <= 1, `through the app: mean error ${mean.toFixed(2)}, largest ${Math.max(...e).toFixed(2)}`);
  // the answer equals the search run in memory on the same values
  const mem = findCanal(slicesOf(withC), smoothCurve(curve), r.data.levels, foramina as P3[]); assert.deepEqual(r.data.canals[0].points, mem.canals[0].points);
  const both = await api(DOCTOR, 'POST', '/api/cad/canal', { study_id: id, curve: { points: curve }, levels: { bone: 850, soft: 150 } }); assert.equal(both.status, 201); assert.deepEqual(both.data.canals.map((c: any) => c.side), ['A', 'B']); assert.equal(both.data.levels_by, 'given');
  const no = await api(DOCTOR, 'POST', '/api/cad/canal', { study_id: empty, curve: { points: curve } }); assert.equal(no.status, 201); assert.equal(no.data.found, false); assert.deepEqual(no.data.canals, []); assert.match(no.data.message, /No canal was found/);
  // bad input in plain words
  for (const [body, re] of [[{ study_id: id, curve: { points: curve.slice(0, 4) } }, /5 to 15 points/], [{ study_id: id, curve: { points: curve }, foramina: [foramina[0]] }, /both foramina/], [{ study_id: id, curve: { points: curve }, foramina: [[1, 2], [3, 4]] }, /three numbers/],
    [{ study_id: id, curve: { points: curve }, levels: { bone: 100, soft: 200 } }, /above the soft/], [{ study_id: 'x', curve: { points: curve } }, /Unknown study/]] as [any, RegExp][]) { const bad = await api(DOCTOR, 'POST', '/api/cad/canal', body); assert.equal(bad.status, 400, JSON.stringify(bad.data)); assert.match(bad.data.message, re); }
  const pano = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'panoramic', title: 'Not a CBCT' }); const np = await api(DOCTOR, 'POST', '/api/cad/canal', { study_id: pano.data.id, curve: { points: curve } }); assert.equal(np.status, 400); assert.match(np.data.message, /CBCT studies only/);
  // permissions: nobody without a login, nobody without the designs permission, not a radiology centre (it does not plan treatment), and another clinic cannot reach the study
  assert.equal((await api(null, 'POST', '/api/cad/canal', { study_id: id, curve: { points: curve } })).status, 401);
  assert.equal((await api(ACCOUNTS, 'POST', '/api/cad/canal', { study_id: id, curve: { points: curve } })).status, 403);
  assert.equal((await api(CENTRE, 'POST', '/api/cad/canal', { study_id: id, curve: { points: curve } })).status, 403);
  assert.equal((await api(OTHER, 'POST', '/api/cad/canal', { study_id: id, curve: { points: curve } })).status, 404);
  // the plan: the automatic canal is listed but not measured until accepted; the bone thickness is read from the uploaded slices
  const found = r.data.canals[0], im = { id: 'a', tooth: 36, diameter: 4, length: 9, entry: [20, 20, 16.5], tip: [20, 20, 7.5] };
  const plan = { study_id: id, implants: [im], canals: [{ side: found.side, diameter: found.diameter, points: found.points, auto: true, accepted: false, confidence: found.confidence }], curve: { points: curve, slab: 10 }, levels: { bone: r.data.levels.bone } };
  let m = await api(DOCTOR, 'POST', '/api/cad/implant3d', plan); assert.equal(m.status, 201, JSON.stringify(m.data)); assert.equal(m.data.implants[0].checks.length, 0); assert.equal(m.data.canals_waiting, 1);
  const c0 = smoothCurve(curve), cheek = curveFrame(c0, onCurve(c0, [20, 20, 16.5]).mm).cheek, rows = m.data.implants[0].widths.rows;
  assert.deepEqual(rows, boneWidths(slicesOf(withC), [20, 20, 16.5], [0, 0, -1], 2, cheek, r.data.levels.bone).rows, 'the same rows as the same rule run in memory (no crest mark: the levels start at the entry point)'); assert.equal(m.data.implants[0].widths.crest_marked, false);
  for (const row of rows as any[]) { near(row.cheek_mm, 26.25 - 22, 0.15, `cheek side at ${row.level_mm} mm`); near(row.tongue_mm, 18 - 13.75, 0.15, `tongue side at ${row.level_mm} mm`); }
  m = await api(DOCTOR, 'POST', '/api/cad/implant3d', { ...plan, canals: [{ ...plan.canals[0], accepted: true }] }); assert.equal(m.data.implants[0].checks.length, 1); assert.equal(m.data.implants[0].checks[0].source, 'automatic, accepted');
  const tipToCanal = Math.min(...found.points.map((p: number[]) => Math.hypot(p[0] - 20, p[1] - 20, p[2] - 7.5))); assert.ok(m.data.implants[0].checks[0].distance_mm <= tipToCanal, 'the distance uses the accepted path');
  // saved as a design: the curve and the automatic canal come back as they were; another clinic sees nothing
  const data = { cbct: { study_id: id, voxel_mm: [0.5, 0.5, 0.5], size: [80, 80, 40] }, implants: [im], canals: plan.canals, marks: [], margins: { nerve: 2, sinus: 1, root: 1.5, implant: 3 }, curve: plan.curve, foramina, width_levels: [1, 3, 5, 7] };
  const files = await tx({ orgId } as any, (q) => q('select id from study_files where study_id = $1 limit 1', [id]));
  const saved = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'implant', title: 'Plan with an automatic canal', file_id: files[0].id, data }); assert.equal(saved.status, 201);
  const back = (await api(DOCTOR, 'GET', `/api/studies/${id}/implant-plans`)).data.find((x: any) => x.id === saved.data.id); assert.deepEqual(back.data.curve, plan.curve); assert.equal(back.data.canals[0].auto, true); assert.equal(back.data.canals[0].accepted, false);
  assert.equal((await api(OTHER, 'GET', `/api/designs/${saved.data.id}`)).status, 404);
  assert.equal((await api(DOCTOR, 'DELETE', `/api/r/designs/${saved.data.id}`)).status, 200);
});
