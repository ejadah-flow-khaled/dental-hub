/**
 * Tests for implant planning on CBCT: the 3D distances against cases worked out by hand (and against a brute force count for a tilted pair),
 * the safety margins, the part of an implant outside the scan, the grey value profile on scans made here with a known dense layer,
 * and the path through the app (a small scan uploaded as DICOM slices, permissions, another clinic, the plan saved as a design with versions).
 * No sample media is needed: every scan is built in this file.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { DEFAULT_CANAL_DIAMETER, DEFAULT_MARGINS, GREY_NOTE, NOTE, P3, SHAPE_NOTE, Slices, checkPlan, cleanPlan, cylinder, densityProfile, gap, greyAt, outsideMm, segment, slicesNeeded } from '../core/implant3d';

const DOCTOR = 'dr.hany@smilepoint.test', DOCTOR2 = 'dr.nour@smilepoint.test', ACCOUNTS = 'accounts@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', orgId = '', pid = '';
const jar: Record<string, string> = {};
async function api(who: string | null, method: string, url: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (who && !jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; if (who) headers.cookie = jar[who];
  const r = await fetch(base + url, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data };
}
const near = (got: number, want: number, tol: number, what: string) => assert.ok(Math.abs(got - want) <= tol, `${what}: got ${got}, expected ${want}`);
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  pid = (await tx({ orgId } as any, (q) => q('select id from patients where deleted_at is null order by created_at limit 1')))[0].id;
});
after(async () => { await app.close(); await pool.end(); });

// A vertical implant used in most cases: 4 mm wide, 10 mm long, entry at the top (z = 20), tip at z = 10, centre line at x = 10, y = 10.
const UP = { diameter: 4, length: 10, entry: [10, 10, 20] as P3, tip: [10, 10, 10] as P3 };
const one = (plan: any) => checkPlan(plan).implants[0];

test('3D distances from an implant, against cases worked out by hand', () => {
  // 1. a straight canal parallel to the implant, centre lines 6 mm apart, canal 3 mm wide: 6 - 2 (implant radius) - 1.5 (canal radius) = 2.5 mm
  let r = one({ implants: [UP], canals: [{ side: 'right', diameter: 3, points: [[16, 10, 25], [16, 10, 5]] }] });
  assert.equal(r.checks.length, 1); assert.equal(r.checks[0].kind, 'nerve'); assert.equal(r.checks[0].with, 'right'); assert.equal(r.checks[0].distance_mm, 2.5); assert.equal(r.checks[0].margin_mm, 2); assert.equal(r.checks[0].ok, true); assert.equal(r.safe, true);
  // 2. the tip points at a canal that runs across under it at z = 6, canal 2 mm wide: 10 - 6 - 1 = 3 mm; at z = 8.5 it is 0.5 mm and warns
  assert.equal(one({ implants: [UP], canals: [{ diameter: 2, points: [[0, 10, 6], [20, 10, 6]] }] }).checks[0].distance_mm, 3);
  r = one({ implants: [UP], canals: [{ diameter: 2, points: [[0, 10, 8.5], [20, 10, 8.5]] }] }); assert.equal(r.checks[0].distance_mm, 0.5); assert.equal(r.checks[0].ok, false); assert.equal(r.safe, false);
  // 3. the canal diameter left out: the default of 3 mm is used (an assumption shown to the dentist)
  assert.equal(DEFAULT_CANAL_DIAMETER, 3); assert.equal(one({ implants: [UP], canals: [{ points: [[0, 10, 6], [20, 10, 6]] }] }).checks[0].distance_mm, 2.5);
  // 4. the ends are flat: a single marked point below and beside the tip is measured to the rim, hypot(1, 2) = 2.24 mm (a rounded tip would give more)
  near(one({ implants: [UP], marks: [{ kind: 'root', points: [[13, 10, 8]] }] }).checks[0].distance_mm, Math.hypot(1, 2), 0.006, 'to the rim of the flat tip');
  // 5. a mark straight under the middle of the tip face: 10 - 7 = 3 mm; a sinus chain beside the implant body: 5 - 2 = 3 mm
  assert.equal(one({ implants: [UP], marks: [{ kind: 'sinus', points: [[10.5, 9.5, 7]] }] }).checks[0].distance_mm, 3);
  assert.equal(one({ implants: [UP], marks: [{ kind: 'sinus', points: [[15, 0, 15], [15, 20, 15]] }] }).checks[0].distance_mm, 3);
  // 6. a canal that runs through the implant: 0 mm
  r = one({ implants: [UP], canals: [{ diameter: 2, points: [[0, 10, 15], [20, 10, 15]] }] }); assert.equal(r.checks[0].distance_mm, 0); assert.equal(r.checks[0].ok, false);
  // 7. a chain with a bend: the nearest piece counts. The second piece passes 4 mm from the centre line: 4 - 2 - 1 = 1 mm
  assert.equal(one({ implants: [UP], canals: [{ diameter: 2, points: [[30, 10, 0], [14, 30, 15], [14, -10, 15]] }] }).checks[0].distance_mm, 1);
  // 8. two parallel implants, centre lines 7 mm apart, 4 mm and 3.5 mm wide: 7 - 2 - 1.75 = 3.25 mm (passes the 3 mm rule); 6.5 mm apart: 2.75 mm (warns)
  const second = (x: number) => ({ diameter: 3.5, length: 8, entry: [x, 10, 19] as P3, tip: [x, 10, 11] as P3, tooth: 46 });
  let two = checkPlan({ implants: [{ ...UP, tooth: 45 }, second(17)] }); assert.equal(two.implants[0].checks[0].kind, 'implant'); assert.equal(two.implants[0].checks[0].with, '46'); assert.equal(two.implants[0].checks[0].distance_mm, 3.25); assert.equal(two.implants[1].checks[0].with, '45'); assert.equal(two.implants[1].checks[0].distance_mm, 3.25); assert.equal(two.safe, true);
  two = checkPlan({ implants: [UP, second(16.5)] }); assert.equal(two.implants[0].checks[0].distance_mm, 2.75); assert.equal(two.implants[0].checks[0].ok, false); assert.equal(two.safe, false);
  // 9. one implant above the other on the same line, 5 mm between the flat faces
  assert.equal(checkPlan({ implants: [UP, { diameter: 5, length: 6, entry: [10, 10, 31], tip: [10, 10, 25] }] }).implants[0].checks[0].distance_mm, 5);
  // 10. nothing marked: said plainly, and only the implants are compared
  const bare = checkPlan({ implants: [UP] }); assert.equal(bare.implants[0].checks.length, 0); assert.equal(bare.marked, false); assert.match(bare.nothing_marked!, /No nerve canal/); assert.equal(bare.note, NOTE); assert.equal(bare.shape_note, SHAPE_NOTE);
});

test('a tilted pair of implants and a tilted canal agree with a brute force count of points', () => {
  // an independent way to get the answer: fill both shapes with many points and take the smallest distance between any two
  const fill = (a: P3, b: P3, R: number): P3[] => { const d: P3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...d), u: P3 = [d[0] / L, d[1] / L, d[2] / L], pick: P3 = Math.abs(u[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const v0: P3 = [u[1] * pick[2] - u[2] * pick[1], u[2] * pick[0] - u[0] * pick[2], u[0] * pick[1] - u[1] * pick[0]], vl = Math.hypot(...v0), v: P3 = [v0[0] / vl, v0[1] / vl, v0[2] / vl], w: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], out: P3[] = [];
    for (let h = 0; h <= 60; h++) for (let q = 0; q < 90; q++) for (const rr of h === 0 || h === 60 ? [0, R / 3, (2 * R) / 3, R] : [R]) { const ang = (2 * Math.PI * q) / 90, x = (L * h) / 60; out.push([a[0] + u[0] * x + (v[0] * Math.cos(ang) + w[0] * Math.sin(ang)) * rr, a[1] + u[1] * x + (v[1] * Math.cos(ang) + w[1] * Math.sin(ang)) * rr, a[2] + u[2] * x + (v[2] * Math.cos(ang) + w[2] * Math.sin(ang)) * rr]); }
    return out; };
  const brute = (A: P3[], B: P3[]) => { let best = Infinity; for (const p of A) for (const q of B) { const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < best) best = d; } return Math.sqrt(best); };
  const A = { diameter: 4, length: 10, entry: [10, 10, 20] as P3, tip: [10, 10, 10] as P3 }, tipB: P3 = [22, 13, 12], B = { diameter: 3.5, length: Math.hypot(4, 3, 9), entry: [18, 10, 21] as P3, tip: tipB };
  const got = checkPlan({ implants: [A, B] }).implants[0].checks[0].distance_mm, want = brute(fill(A.entry, A.tip, 2), fill(B.entry, B.tip, 1.75));
  near(got, want, 0.08, 'two tilted implants'); assert.ok(got <= want + 0.005, 'the exact distance is never more than the smallest sampled one');
  // tips that lean toward each other: the nearest places are on the two rims
  const C = { diameter: 4, length: 10, entry: [20, 10, 20] as P3, tip: [14.5, 10, 11.65] as P3 }, got2 = checkPlan({ implants: [A, C] }).implants[0].checks[0].distance_mm, want2 = brute(fill(A.entry, A.tip, 2), fill(C.entry, [20 + (14.5 - 20) * (10 / Math.hypot(5.5, 8.35)), 10, 20 + (11.65 - 20) * (10 / Math.hypot(5.5, 8.35))], 2));
  near(got2, want2, 0.08, 'leaning implants'); assert.ok(got2 > 0 && got2 < 3);
  // a tilted canal piece against the implant, checked the same way (a thin tube of points along the piece, then minus the canal radius)
  const p1: P3 = [15, 4, 8], p2: P3 = [13, 16, 13], line: P3[] = Array.from({ length: 2001 }, (_, i) => [p1[0] + ((p2[0] - p1[0]) * i) / 2000, p1[1] + ((p2[1] - p1[1]) * i) / 2000, p1[2] + ((p2[2] - p1[2]) * i) / 2000] as P3);
  near(checkPlan({ implants: [A], canals: [{ diameter: 2, points: [p1, p2] }] }).implants[0].checks[0].distance_mm, brute(fill(A.entry, A.tip, 2), line) - 1, 0.08, 'tilted canal');
  // the two building blocks on their own: a point, and shapes that touch
  near(gap(cylinder([0, 0, 0], [0, 0, 1], 10, 2), segment([5, 0, 5], [5, 0, 5])).distance, 3, 1e-6, 'point beside the cylinder'); near(gap(cylinder([0, 0, 0], [0, 0, 1], 10, 2), segment([0, 0, 12], [0, 0, 30])).distance, 2, 1e-6, 'line above the cylinder');
  assert.ok(gap(cylinder([0, 0, 0], [0, 0, 1], 10, 2), segment([-5, 0, 5], [5, 0, 5])).distance < 1e-4, 'a line through the cylinder gives zero');
});

test('safety margins: the defaults of the 2D tool, changed per plan, and bad input refused in plain words', () => {
  assert.deepEqual(DEFAULT_MARGINS, { nerve: 2, sinus: 1, root: 1.5, implant: 3 });
  const plan = { implants: [UP], canals: [{ diameter: 3, points: [[16, 10, 25], [16, 10, 5]] }], marks: [{ kind: 'sinus', points: [[10, 10, 9.2]] }, { kind: 'root', points: [[13.4, 10, 15]] }] };
  let r = checkPlan(plan); assert.deepEqual(r.implants[0].checks.map((c) => [c.kind, c.distance_mm, c.margin_mm, c.ok]), [['nerve', 2.5, 2, true], ['sinus', 0.8, 1, false], ['root', 1.4, 1.5, false]]); assert.equal(r.safe, false); assert.deepEqual(r.margins, DEFAULT_MARGINS);
  r = checkPlan({ ...plan, margins: { nerve: 3, sinus: 0.5, root: 1 } }); assert.deepEqual(r.implants[0].checks.map((c) => c.ok), [false, true, true]); assert.deepEqual(r.margins, { nerve: 3, sinus: 0.5, root: 1, implant: 3 });
  // the tip is put exactly `length` mm from the entry along the line that was drawn, whatever the second click was
  const c = cleanPlan({ implants: [{ diameter: 4, length: 10, entry: [0, 0, 0], tip: [0, 3, 4] }] }); near(c.implants[0].tip[1], 6, 1e-9, 'tip y'); near(c.implants[0].tip[2], 8, 1e-9, 'tip z');
  for (const [bad, re] of [[{ implants: [{ ...UP, diameter: 0.5 }] }, /diameter/], [{ implants: [{ ...UP, length: 100 }] }, /length/], [{ implants: [{ ...UP, tip: UP.entry }] }, /same point/], [{ implants: [{ ...UP, entry: [1, 2] }] }, /three numbers/], [{ implants: [{ ...UP, entry: [1, 2, 'x'] }] }, /three numbers/],
    [{ implants: [UP], canals: [{ diameter: 20, points: [[0, 0, 0]] }] }, /canal/], [{ implants: [UP], marks: [{ kind: 'artery', points: [[0, 0, 0]] }] }, /sinus floor or a neighbouring root/], [{ implants: [UP], margins: { nerve: -1 } }, /margin/], [{ implants: Array.from({ length: 13 }, () => UP) }, /up to 12/], [{ implants: [] }, /Place an implant first/], [{}, /Place an implant first/]] as [any, RegExp][])
    assert.throws(() => checkPlan(bad), re);
});

// ---------- a scan made here: 40 x 40 x 40 voxels of 0.5 mm, value 100 everywhere, and a dense layer of 1000 in slices 20 to 29 (z from 10 to 14.5 mm)
const N = 40, MM = 0.5, SOFT = 100, DENSE = 1000;
function madeScan(): Float32Array { const d = new Float32Array(N * N * N).fill(SOFT); for (let k = 20; k < 30; k++) d.fill(DENSE, k * N * N, (k + 1) * N * N); return d; }
const slicesOf = (d: Float32Array, only?: [number, number]): Slices => ({ nx: N, ny: N, nz: N, dx: MM, dy: MM, dz: MM, slice: (k) => (only && (k < only[0] || k > only[1]) ? null : d.subarray(k * N * N, (k + 1) * N * N)) });

test('part of an implant outside the scan, and the grey value profile across a known dense layer', () => {
  const grid = { nx: N, ny: N, nz: N, dx: MM, dy: MM, dz: MM }, im = (entry: P3, tip: P3) => cleanPlan({ implants: [{ diameter: 4, length: 10, entry, tip }] }).implants[0];   // the scan reaches from 0 to 19.5 mm on every side
  assert.equal(outsideMm(im([10, 10, 18], [10, 10, 8]), grid), 0); assert.equal(outsideMm(im([10, 10, 23], [10, 10, 13]), grid), 3.5); assert.equal(outsideMm(im([10, 10, 5], [10, 10, -5]), grid), 5); assert.equal(outsideMm(im([30, 10, 18], [30, 10, 8]), grid), 10);
  near(outsideMm(im([16, 10, 10], [26, 10, 10]), grid), 6.5, 1e-9, 'leaving through the side');
  // grey values are blended between voxels: exactly on a voxel, half way between two, and nothing outside the scan
  const d = madeScan(), all = slicesOf(d); assert.equal(greyAt(all, [10, 10, 12]), DENSE); assert.equal(greyAt(all, [10, 10, 16]), SOFT); assert.equal(greyAt(all, [10, 10, 9.75]), (SOFT + DENSE) / 2); assert.equal(greyAt(all, [10.2, 3.3, 14.75]), (SOFT + DENSE) / 2); assert.equal(greyAt(all, [10, 10, 19.6]), null); assert.equal(greyAt(all, [-0.1, 10, 10]), null);
  // the implant goes straight down through the layer: entry at z = 18, tip at z = 8. Steps every 1 mm: z = 18, 17, 16, 15 are soft; 14 to 10 are dense; 9 and 8 are soft again
  const down = im([10, 10, 18], [10, 10, 8]), prof = densityProfile(down, all);
  assert.deepEqual(prof.map((p) => p.at_mm), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); assert.deepEqual(prof.map((p) => p.mean), [100, 100, 100, 100, 1000, 1000, 1000, 1000, 1000, 100, 100]); assert.ok(prof.every((p) => p.read === 48), 'three rings of sixteen places are read at every step');
  // only the slices the profile needs have to be loaded, and the answer is the same
  const need = slicesNeeded({ implants: [down] }, grid)!; assert.ok(need[0] <= 16 && need[0] >= 6 && need[1] >= 36 && need[1] <= N - 1, `slices needed: ${need}`); assert.deepEqual(densityProfile(down, slicesOf(d, need)), prof);
  // a tilted implant crosses the layer more slowly: the dense part is longer along the implant than the 4.5 mm thickness of the layer
  const tilt = im([4, 10, 18], [10, 10, 10]), tp = densityProfile(tilt, all), denseSteps = tp.filter((p) => p.mean! > 900).length, mixed = tp.filter((p) => p.mean! > 110 && p.mean! <= 900).length; assert.ok(denseSteps >= 2 && denseSteps + mixed >= 6 && tp[0].mean === 100, `dense steps ${denseSteps}, mixed ${mixed}`);   // the rings around a tilted implant cut the layer's faces at a slant, so some steps are a mix
  // near the edge of the scan fewer places can be read, and the profile says how many; fully outside there is no number at all
  const edge = densityProfile(im([1, 10, 18], [1, 10, 8]), all); assert.ok(edge[0].read > 0 && edge[0].read < 48); assert.equal(edge[0].mean, 100);
  const out = densityProfile(im([40, 10, 18], [40, 10, 8]), all); assert.ok(out.every((p) => p.read === 0 && p.mean === null));
  // the whole check carries the note that these are not Hounsfield units
  const whole = checkPlan({ implants: [{ diameter: 4, length: 10, entry: [10, 10, 18], tip: [10, 10, 8] }] }, grid, all); assert.equal(whole.grey_note, GREY_NOTE); assert.equal(whole.implants[0].outside_mm, 0); assert.deepEqual(whole.implants[0].density, prof); assert.deepEqual(whole.shell_mm, [0.5, 1.5]);
  assert.equal(checkPlan({ implants: [UP] }).grey_note, null); assert.equal(checkPlan({ implants: [UP] }).implants[0].density, null);
});

// ---------- the same scan as DICOM slice files written by hand (uncompressed, 16 bit), uploaded through the app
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
let studyId = '', firstFile = '';
async function uploadScan() {
  if (studyId) return; const d = madeScan(), s = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'cbct', title: 'Implant planning test scan (made shapes, not a patient)' }); assert.equal(s.status, 201);
  // the file names do NOT follow the slice order, so the server has to order the slices by their place in space
  for (let k = 0; k < N; k++) { const up = await api(DOCTOR, 'POST', `/api/studies/${s.data.id}/files`, undefined, { type: 'application/dicom', name: `s-${String((k * 7) % N).padStart(3, '0')}.dcm`, data: dicomSlice(d.subarray(k * N * N, (k + 1) * N * N), N, N, k, MM, `2.25.${Date.now()}`) }); assert.equal(up.status, 201); if (k === 0) firstFile = up.data.id; }
  studyId = s.data.id;
}

test('through the app: distances, the part outside the scan and the grey values read from the uploaded slices; permissions; another clinic', async () => {
  await uploadScan();
  const plan = { implants: [{ id: 'a', tooth: 36, diameter: 4, length: 10, entry: [10, 10, 18], tip: [10, 10, 8] }, { id: 'b', tooth: 37, diameter: 4, length: 10, entry: [17, 10, 23], tip: [17, 10, 13] }], canals: [{ side: 'left', diameter: 3, points: [[2, 10, 4.5], [18, 10, 4.5]] }] };
  // without the scan: distances only
  const plain = await api(DOCTOR, 'POST', '/api/cad/implant3d', plan); assert.equal(plain.status, 201); assert.equal(plain.data.scan, null); assert.equal(plain.data.implants[0].density, null); assert.equal(plain.data.implants[0].outside_mm, null);
  assert.deepEqual(plain.data.implants[0].checks.map((c: any) => [c.kind, c.with, c.distance_mm, c.ok]), [['nerve', 'left', 2, true], ['implant', '37', 3, true]]); assert.equal(plain.data.safe, true); assert.equal(plain.data.note, NOTE);
  // with the scan: the same distances, plus what needs the slices on the server
  const r = await api(DOCTOR, 'POST', '/api/cad/implant3d', { ...plan, study_id: studyId }); assert.equal(r.status, 201);
  assert.deepEqual(r.data.scan, { voxel_mm: [MM, MM, MM], size: [N, N, N], spacing_known: true, slices_left_out: 0 }); assert.deepEqual(r.data.implants[0].checks, plain.data.implants[0].checks);
  assert.deepEqual(r.data.implants.map((i: any) => i.outside_mm), [0, 3.5]); assert.equal(r.data.grey_note, GREY_NOTE);
  assert.deepEqual(r.data.implants[0].density, densityProfile(cleanPlan(plan).implants[0], slicesOf(madeScan())), 'the profile read from the files equals the profile of the scan in memory');
  assert.deepEqual(r.data.implants[0].density.map((p: any) => p.mean), [100, 100, 100, 100, 1000, 1000, 1000, 1000, 1000, 100, 100]);
  // the second implant starts above the scan: its first steps have nothing to read, then soft tissue, then the dense layer
  const d2 = r.data.implants[1].density; assert.equal(d2[0].mean, null); assert.equal(d2[0].read, 0); assert.equal(d2[10].mean, 1000); assert.equal(d2[5].mean, 100);
  // a second call is served from the remembered slice order and gives the same answer
  assert.deepEqual((await api(DOCTOR2, 'POST', '/api/cad/implant3d', { ...plan, study_id: studyId })).data.implants, r.data.implants);
  // bad input and wrong studies are refused in plain words
  for (const [body, re] of [[{ implants: [] }, /Place an implant first/], [{ implants: [{ diameter: 4, length: 10, entry: [1, 1, 1], tip: [1, 1, 1] }] }, /same point/], [{ ...plan, study_id: 'nonsense' }, /Unknown study/], [{ ...plan, margins: { implant: 99 } }, /margin/]] as [any, RegExp][]) { const bad = await api(DOCTOR, 'POST', '/api/cad/implant3d', body); assert.equal(bad.status, 400); assert.match(bad.data.message, re); }
  assert.equal((await api(DOCTOR, 'POST', '/api/cad/implant3d', { ...plan, study_id: '00000000-0000-4000-8000-000000000000' })).status, 404);
  const pano = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'panoramic', title: 'Not a CBCT' }); const no = await api(DOCTOR, 'POST', '/api/cad/implant3d', { ...plan, study_id: pano.data.id }); assert.equal(no.status, 400); assert.match(no.data.message, /CBCT studies only/);
  const empty = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'cbct', title: 'No slices' }); assert.equal((await api(DOCTOR, 'POST', '/api/cad/implant3d', { ...plan, study_id: empty.data.id })).status, 400);
  // permissions: nobody without a login, nobody without the designs permission; another clinic cannot reach this study or its plans
  assert.equal((await api(null, 'POST', '/api/cad/implant3d', plan)).status, 401); assert.equal((await api(ACCOUNTS, 'POST', '/api/cad/implant3d', plan)).status, 403); assert.equal((await api(ACCOUNTS, 'GET', `/api/studies/${studyId}/implant-plans`)).status, 403);
  assert.equal((await api(OTHER, 'POST', '/api/cad/implant3d', { ...plan, study_id: studyId })).status, 404); assert.equal((await api(OTHER, 'GET', `/api/studies/${studyId}/implant-plans`)).status, 404);
  assert.equal((await api(OTHER, 'POST', '/api/cad/implant3d', plan)).status, 201, 'another clinic may measure its own drawing, which needs no scan');
});

test('the plan is saved as a design of kind implant tied to the CBCT study, with versions and review, and is listed for that study only', async () => {
  await uploadScan();
  const data = { cbct: { study_id: studyId, voxel_mm: [MM, MM, MM], size: [N, N, N] }, implants: [{ id: 'a', tooth: 36, diameter: 4, length: 10, entry: [10, 10, 18], tip: [10, 10, 8] }], canals: [{ side: 'left', diameter: 3, points: [[2, 10, 4.5], [18, 10, 4.5]] }], marks: [], margins: DEFAULT_MARGINS };
  const made = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'implant', title: 'Implant 36 on CBCT', file_id: firstFile, data, summary: '36: 4 x 10 mm. nerve 2 mm, ok' }); assert.equal(made.status, 201);
  let list = await api(DOCTOR, 'GET', `/api/studies/${studyId}/implant-plans`); assert.equal(list.status, 200); const mine = list.data.find((x: any) => x.id === made.data.id); assert.ok(mine, 'the plan is listed under its study'); assert.equal(mine.version, 1); assert.equal(mine.status, 'draft'); assert.deepEqual(mine.data.implants, data.implants); assert.equal(mine.data.cbct.study_id, studyId);
  // a change is a new version; an approved plan that is changed goes back to draft
  const again = await api(DOCTOR, 'PATCH', `/api/r/designs/${made.data.id}`, { data: { ...data, implants: [{ ...data.implants[0], length: 11.5 }] }, summary: '36: 4 x 11.5 mm' }); assert.equal(again.status, 200);
  list = await api(DOCTOR, 'GET', `/api/studies/${studyId}/implant-plans`); const v2 = list.data.find((x: any) => x.id === made.data.id); assert.equal(v2.version, 2); assert.equal(v2.data.implants[0].length, 11.5);
  // review by a consultant, as for every design
  const reviewer = (await tx({ orgId } as any, (q) => q(`select id from users where email = $1`, [DOCTOR2])))[0].id;
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${made.data.id}/review-request`, { reviewer_id: reviewer })).status, 201); assert.equal((await api(DOCTOR2, 'POST', `/api/designs/${made.data.id}/review`, { approve: true })).data.status, 'approved');
  assert.equal((await api(DOCTOR, 'GET', `/api/studies/${studyId}/implant-plans`)).data.find((x: any) => x.id === made.data.id).status, 'approved');
  await api(DOCTOR, 'PATCH', `/api/r/designs/${made.data.id}`, { data }); const v3 = (await api(DOCTOR, 'GET', `/api/studies/${studyId}/implant-plans`)).data.find((x: any) => x.id === made.data.id); assert.equal(v3.version, 3); assert.equal(v3.status, 'draft');
  // a plan of another study, and a 2D implant plan of the same patient, are not listed here; another clinic sees nothing
  const other = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'cbct', title: 'Another scan' }); assert.deepEqual((await api(DOCTOR, 'GET', `/api/studies/${other.data.id}/implant-plans`)).data, []);
  const flat = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'implant', title: 'Implant on a flat picture', file_id: firstFile, data: { implant: { diameter: 4, length: 10 } } }); assert.equal(flat.status, 201);
  assert.ok(!(await api(DOCTOR, 'GET', `/api/studies/${studyId}/implant-plans`)).data.some((x: any) => x.id === flat.data.id));
  assert.equal((await api(OTHER, 'GET', `/api/designs/${made.data.id}`)).status, 404); assert.equal((await api(OTHER, 'PATCH', `/api/r/designs/${made.data.id}`, { data: {} })).status, 404);
  // deleted plans leave the list
  assert.equal((await api(DOCTOR, 'DELETE', `/api/r/designs/${flat.data.id}`)).status, 200); assert.equal((await api(DOCTOR, 'DELETE', `/api/r/designs/${made.data.id}`)).status, 200); assert.ok(!(await api(DOCTOR, 'GET', `/api/studies/${studyId}/implant-plans`)).data.some((x: any) => x.id === made.data.id));
});
