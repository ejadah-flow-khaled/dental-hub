/**
 * Tests for CBCT segmentation: the surface builder, the density rules on scans made here with known shapes, the DICOM reading on the server,
 * the background job through the app (states, permissions, another clinic, the stored result), and the engine for trained 3D networks,
 * which is checked with a tiny stand in network whose answer is worked out independently. No real trained weights are used here.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { marchingCubes, meshToStl, meshVolume, openEdges } from '../core/mcubes';
import { RULES_NOTE, autoLevels, bodies, occlusalGap, otsuCuts, packLabels, segmentByRules, structureSurface, unpackLabels } from '../core/segrules';
import { readVolume, sliceHead, workFactor } from '../core/volread';
import { EngineConfig, bellWeights, blendedScores, configProblem, normalise, onnxRunner, resizeLinear, resizeNearest, segmentWithNetwork, windowStarts } from '../core/seg3d';
import { runSegmentation } from '../core/segjob';
import { standInNetwork } from './tinyonnx';

const DOCTOR = 'dr.hany@smilepoint.test', IT = 'it@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', orgId = '', pid = '', tmp = '';
const jar: Record<string, string> = {};
async function api(who: string, method: string, url: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; headers.cookie = jar[who];
  const r = await fetch(base + url, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()); let data: any = buf.toString(); try { data = JSON.parse(data); } catch { /* not JSON */ }
  return { status: r.status, data, buf };
}
const near = (got: number, want: number, share: number, what: string) => assert.ok(Math.abs(got - want) <= Math.abs(want) * share, `${what}: got ${got}, expected about ${want}`);

// ---------- a small scan made here, with known shapes. Values: air 0, soft tissue 300, bone 1400, teeth 2600.
const AIR = 0, SOFT = 300, BONE = 1400, TOOTH = 2600;
type Made = { nx: number; ny: number; nz: number; mm: number; data: Float32Array; count: { bone: number; lower: number; upper: number } };
/** Two jaws facing each other with four teeth each and a gap between the crowns. With `upper` false, only the lower jaw. Seeded noise, so the same scan every time. */
function madeScan(upper = true, nx = 48, ny = 48, nz = 40, mm = 0.5): Made {
  const data = new Float32Array(nx * ny * nz), at = (i: number, j: number, k: number) => (k * ny + j) * nx + i, count = { bone: 0, lower: 0, upper: 0 };
  let seed = 12345; const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed / 0x7fffffff - 0.5) * 30; };
  const teeth = [10, 19, 28, 37];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let v = AIR; const inHead = i >= 3 && i < nx - 3 && j >= 3 && j < ny - 3 && k >= 2 && k < nz - 2; if (inHead) v = SOFT;
    const inRow = j >= 18 && j < 30 && i >= 6 && i < 42;
    if (inRow && k >= 4 && k < 12) v = BONE;                       // lower jaw: slices 4 to 11
    if (upper && inRow && k >= 28 && k < 36) v = BONE;             // upper jaw: slices 28 to 35
    for (const cx of teeth) { const r2 = (i - cx) ** 2 + (j - 24) ** 2;
      if (r2 <= 9 && k >= 8 && k < 18) v = TOOTH;                  // lower teeth: root in the bone (8 to 11), crown above (12 to 17)
      if (upper && r2 <= 9 && k >= 22 && k < 32) v = TOOTH; }       // upper teeth: crown below (22 to 27), root in the bone (28 to 31); gap between crowns: slices 18 to 21
    if (v === BONE) count.bone++; if (v === TOOTH) { if (k < 20) count.lower++; else count.upper++; }
    data[at(i, j, k)] = v + (inHead ? noise() : 0);
  }
  return { nx, ny, nz, mm, data, count };
}
// ---------- the same scan as DICOM slice files, written by hand (uncompressed, 16 bit), so the server side reader is tested on real files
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
const slicesOf = (m: Made, root = '2.25.777') => Array.from({ length: m.nz }, (_, k) => dicomSlice(m.data.subarray(k * m.nx * m.ny, (k + 1) * m.nx * m.ny), m.nx, m.ny, k, m.mm, root));
/** Writes the slices to a folder under names that do NOT follow the slice order, so the reader has to order them by their place in space. */
function writeSlices(m: Made, name: string): string[] { const dir = path.join(tmp, name); fs.mkdirSync(dir, { recursive: true }); return slicesOf(m).map((b, k) => { const p = path.join(dir, `s-${String((k * 7) % m.nz).padStart(3, '0')}-${k}.dcm`); fs.writeFileSync(p, b); return p; }).sort(); }
const volOf = (m: Made) => ({ nx: m.nx, ny: m.ny, nz: m.nz, dx: m.mm, dy: m.mm, dz: m.mm, data: m.data });

before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-seg-'));
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  pid = (await tx({ orgId } as any, (q) => q('select id from patients where deleted_at is null order by created_at limit 1')))[0].id;
});
after(async () => { await app.close(); await pool.end(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('surface builder: a ball and a box come out closed, facing outwards, with the right volume, and the STL file holds every triangle', () => {
  const n = 40, R = 14, f = new Float32Array(n * n * n); for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) f[(k * n + j) * n + i] = Math.max(0, Math.min(1, R - Math.hypot(i - 19.5, j - 19.5, k - 19.5) + 0.5));
  const ball = marchingCubes(f, n, n, n, 0.5, [0.5, 0.5, 0.5]), tris = ball.indices.length / 3;
  assert.equal(openEdges(ball), 0, 'every edge of the ball is shared by exactly two triangles'); near(meshVolume(ball), (4 / 3) * Math.PI * (R * 0.5) ** 3, 0.02, 'volume of the ball in cubic mm'); assert.ok(meshVolume(ball) > 0, 'triangles face outwards');
  assert.ok(tris > 3000 && tris < 12000, `a sensible number of triangles for a ball of 28 voxels across (${tris})`);
  // a box of 10 x 8 x 6 voxels that touches the corner of the block: still closed, because the block is treated as surrounded by empty space
  const b = new Uint8Array(12 * 12 * 12); let cnt = 0; for (let k = 0; k < 6; k++) for (let j = 0; j < 8; j++) for (let i = 0; i < 10; i++) { b[(k * 12 + j) * 12 + i] = 1; cnt++; }
  const box = marchingCubes(b, 12, 12, 12, 0.5); assert.equal(openEdges(box), 0, 'a body at the edge of the scan is closed too'); near(meshVolume(box), cnt, 0.08, 'volume of the box against its voxel count');
  const stl = meshToStl(ball); assert.equal(stl.length, 84 + tris * 50); assert.equal(stl.readUInt32LE(80), tris);
  const empty = marchingCubes(new Uint8Array(27), 3, 3, 3, 0.5); assert.equal(empty.indices.length, 0, 'nothing above the level gives no triangles');
});

test('density rules on a scan with known shapes: levels from the histogram, bone, upper and lower dense material, specks dropped, surfaces closed', async () => {
  const m = madeScan(true), vol = volOf(m), voxel = m.mm ** 3;
  // three specks of very bright material (one voxel each), far from the teeth: they must not count as bodies
  for (const [i, j, k] of [[8, 8, 20], [40, 40, 6], [30, 10, 30]]) m.data[(k * m.ny + j) * m.nx + i] = 3000;
  const cuts = otsuCuts([50, 0, 0, 0, 30, 0, 0, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0, 0, 9, 0], 4); assert.deepEqual(cuts, [3, 8, 15], 'cut points fall in the middle of the empty stretches between four groups');
  const lv = autoLevels(vol); assert.ok(lv.soft > AIR + 60 && lv.soft < SOFT - 60 && lv.bone > SOFT + 60 && lv.bone < BONE - 60 && lv.dense > BONE + 60 && lv.dense < TOOTH - 60, `levels sit between the four materials (${JSON.stringify(lv)})`);
  const r = segmentByRules(vol), by = Object.fromEntries(r.structures.map((s) => [s.key, s]));
  assert.deepEqual(r.structures.map((s) => s.key), ['bone', 'dense_lower', 'dense_upper']); assert.equal(r.auto, true); assert.ok(r.split_at_slice! >= 18 && r.split_at_slice! <= 21, `the gap is found between the crowns (slice ${r.split_at_slice})`);
  assert.equal(by.bone.bodies, 2, 'two jaws'); assert.equal(by.dense_lower.bodies, 4, 'four lower teeth'); assert.equal(by.dense_upper.bodies, 4, 'four upper teeth');
  assert.equal(by.bone.voxels, m.count.bone, 'bone voxels'); assert.equal(by.dense_lower.voxels, m.count.lower); assert.equal(by.dense_upper.voxels, m.count.upper);
  near(by.bone.volume_mm3, m.count.bone * voxel, 0.001, 'bone volume in cubic mm'); near(by.dense_upper.volume_mm3, m.count.upper * voxel, 0.001, 'upper dense volume');
  for (const s of r.structures) { const { mesh } = structureSurface(r.labels, s.id, vol); assert.equal(openEdges(mesh), 0, `${s.key}: closed surface`); near(Math.abs(meshVolume(mesh)), s.volume_mm3, 0.12, `${s.key}: surface volume against voxel volume`); assert.ok(meshVolume(mesh) > 0, `${s.key}: faces outwards after the turn to the viewer axes`); }
  // a coarser surface when the triangle limit is low
  const fine = structureSurface(r.labels, 1, vol), coarse = structureSurface(r.labels, 1, vol, 1500); assert.ok(coarse.coarse > 1 && coarse.mesh.indices.length < fine.mesh.indices.length, 'a low triangle limit gives a coarser surface'); near(Math.abs(meshVolume(coarse.mesh)), by.bone.volume_mm3, 0.25, 'the coarse surface keeps the volume roughly');
  // the dentist's own levels are used as given; a dense level above everything leaves bone only (the teeth then fall into the bone range)
  const own = segmentByRules(vol, { levels: { bone: 900, dense: 3500 } }); assert.equal(own.auto, false); assert.equal(own.levels.bone, 900); assert.deepEqual(own.structures.map((s) => s.key), ['bone']); assert.equal(own.structures[0].voxels, m.count.bone + m.count.lower + m.count.upper);
  assert.throws(() => segmentByRules(vol, { levels: { bone: 2000, dense: 1500 } }), /above the level for bone/);
  // one jaw only: nothing to split, and the result says so
  const one = segmentByRules(volOf(madeScan(false))); assert.deepEqual(one.structures.map((s) => s.key), ['bone', 'dense']); assert.equal(one.structures[1].bodies, 4); assert.equal(one.split_at_slice, null); assert.ok(one.messages.some((x) => x.includes('not split into upper and lower')));
  assert.equal(occlusalGap([0, 6, 6, 6, 0, 0, 0, 6, 6, 0], 2), 5, 'the middle of a clear gap'); assert.equal(occlusalGap([0, 6, 6, 5, 4, 5, 6, 6, 0], 2), null, 'teeth in contact: no gap'); assert.equal(occlusalGap([0, 0, 0], 1), null);
  // connected bodies and the packed label map
  const two = bodies(4, 1, 1, (i) => i !== 1); assert.deepEqual(two.sizes.slice(1), [1, 2]);
  const packed = packLabels(r.labels, { nx: m.nx, ny: m.ny, nz: m.nz, factor: 1 }), back = unpackLabels(packed); assert.deepEqual(Buffer.from(back.labels), Buffer.from(r.labels)); assert.ok(packed.length < r.labels.length / 10, 'the label map packs to under a tenth');
  // the phantom CBCT of the sample media, when it is installed (it comes in the separate media zip): one jaw, ten teeth, nothing to split
  const dir = path.resolve(__dirname, '..', '..', 'sample-media', 'cbct-phantom'), phantom = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.dcm')).sort().map((f) => path.join(dir, f)) : [];
  if (phantom.length >= 8) {
    const out = await runSegmentation({ files: phantom, method: 'rules' });
    assert.deepEqual(out.structures.map((s) => [s.key, s.bodies]), [['bone', 1], ['dense', 10]]); assert.deepEqual(out.info.scan_grid, [128, 128, 64]); assert.deepEqual(out.info.voxel_mm, [0.4, 0.4, 0.4]);
    assert.ok(out.info.levels!.bone > 400 && out.info.levels!.bone < 1300 && out.info.levels!.dense > 1500 && out.info.levels!.dense < 2500); near(out.structures[1].volume_mm3, 446, 0.1, 'volume of the ten phantom teeth');
  }
});

test('DICOM slices are read on the server in the order of their place in space, a big scan is averaged down, bad files are refused in plain words', () => {
  const m = madeScan(true), files = writeSlices(m, 'read');
  const v = readVolume(files); assert.deepEqual([v.nx, v.ny, v.nz, v.factor], [m.nx, m.ny, m.nz, 1]); assert.deepEqual([v.dx, v.dy, v.dz], [0.5, 0.5, 0.5]); assert.equal(v.spacingKnown, true); assert.equal(v.skipped, 0);
  let worst = 0; for (let i = 0; i < v.data.length; i++) worst = Math.max(worst, Math.abs(v.data[i] - Math.max(0, Math.round(m.data[i])))); assert.ok(worst < 0.5, 'every value comes back, slice by slice, although the file names are out of order');
  const half = readVolume(files, undefined, 30000); assert.equal(half.factor, 2); assert.deepEqual([half.nx, half.ny, half.nz], [24, 24, 20]); assert.deepEqual([half.dx, half.full.dx, half.full.nz], [1, 0.5, 40]);
  let mean = 0; for (const [i, j, k] of [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]]) mean += Math.max(0, Math.round(m.data[((8 + k) * m.ny + 24 + j) * m.nx + 10 + i])) / 8;
  near(half.data[(4 * 24 + 12) * 24 + 5], mean, 0.001, 'one averaged cell is the mean of its eight voxels');
  assert.equal(workFactor(400, 400, 300), 1); assert.equal(workFactor(128, 128, 64), 1); assert.equal(workFactor(640, 640, 480), 2); assert.equal(workFactor(800, 800, 600), 2); assert.equal(workFactor(1200, 1200, 900), 3);
  assert.throws(() => sliceHead(Buffer.from('not a dicom file at all, just some text that is long enough to be read as a header by mistake............................................................')), /not a DICOM image/);
  const junk = path.join(tmp, 'junk.dcm'); fs.writeFileSync(junk, Buffer.alloc(300)); assert.throws(() => readVolume(Array(9).fill(junk)), /could not be read as DICOM slices/);
  const mixed = readVolume([...files, junk]); assert.equal(mixed.skipped, 1); assert.equal(mixed.nz, m.nz);
});

async function waitJob(who: string, id: string, seen: string[] = []) { for (let n = 0; n < 600; n++) { const j = (await api(who, 'GET', `/api/seg-jobs/${id}`)).data; if (seen[seen.length - 1] !== j.state) seen.push(j.state); if (j.state === 'done' || j.state === 'failed') return j; await new Promise((ok) => setTimeout(ok, 50)); } throw new Error('The job did not finish'); }
async function cbctStudy(m: Made, title: string) {
  const s = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'cbct', title }); assert.equal(s.status, 201, JSON.stringify(s.data));
  const all = slicesOf(m, `2.25.${Date.now()}`); for (let k = 0; k < all.length; k++) assert.equal((await api(DOCTOR, 'POST', `/api/studies/${s.data.id}/files`, undefined, { type: 'application/dicom', name: `slice-${String(k + 1).padStart(3, '0')}.dcm`, data: all[k] })).status, 201);
  return s.data.id as string;
}

test('a segmentation job through the app: runs in the background, shows its state, stores surfaces and the label map as a new study, respects permissions and the clinic wall', async () => {
  const m = madeScan(true), study = await cbctStudy(m, 'Segmentation test scan (made shapes, not a patient)'), url = `/api/studies/${study}/segmentation`;
  const first = (await api(DOCTOR, 'GET', url)).data; assert.equal(first.job, null); assert.equal(first.result, null); assert.equal(first.is_cbct, true);
  assert.deepEqual(first.methods[0], { key: 'rules', name: 'Density rules', kind: 'density rules', installed: true, note: RULES_NOTE });
  const trained = first.methods.find((x: any) => x.key === 'dentalsegmentator'); assert.ok(trained && trained.kind === 'trained model' && trained.label === 'research-grade, not a medical device' && /fetch-models\.mjs --only dentalsegmentator/.test(trained.install));
  // who may start: a viewer may look but not run; another clinic sees nothing at all
  assert.equal((await api(VIEWER, 'POST', url, { method: 'rules' })).status, 403); assert.equal((await api(VIEWER, 'GET', url)).status, 200);
  assert.equal((await api(OTHER, 'GET', url)).status, 404); assert.equal((await api(OTHER, 'POST', url, { method: 'rules' })).status, 404);
  assert.equal((await api(DOCTOR, 'POST', url, { method: 'nothing' })).status, 404); assert.equal((await api(DOCTOR, 'POST', url, { method: 'rules', levels: { bone: 'high' } })).status, 400); assert.equal((await api(DOCTOR, 'POST', url, { method: 'rules', levels: { bone: 2000, dense: 1000 } })).status, 400);
  if (!trained.installed) { const no = await api(DOCTOR, 'POST', url, { method: 'dentalsegmentator' }); assert.equal(no.status, 501); assert.ok(String(no.data.message).startsWith('This trained model is not installed on this server.') && String(no.data.message).includes('The density rules work without it'), 'a trained model that is not installed says so politely and nothing breaks'); }
  // two requests at the same moment for the same scan: one starts, the other is told to wait
  const [a, b] = await Promise.all([api(DOCTOR, 'POST', url, { method: 'rules' }), api(DOCTOR, 'POST', url, { method: 'rules' })]), codes = [a.status, b.status].sort(); assert.deepEqual(codes, [201, 409], `one job per scan at a time (${JSON.stringify([a.data, b.data]).slice(0, 300)})`);
  const started = a.status === 201 ? a.data : b.data; assert.equal(started.state, 'queued'); assert.equal(started.percent, 0);
  // a second scan is queued behind the first: only one scan is worked on at a time on this server
  const study2 = await cbctStudy(madeScan(false), 'Segmentation test scan 2 (made shapes, not a patient)'), second = await api(DOCTOR, 'POST', `/api/studies/${study2}/segmentation`, { method: 'rules', levels: { bone: 900, dense: 2100 } }); assert.equal(second.status, 201);
  const seen: string[] = [], done = await waitJob(DOCTOR, started.id, seen); assert.equal(done.state, 'done', done.error); assert.equal(done.percent, 100); assert.ok(seen.every((s) => ['queued', 'running', 'done'].includes(s)));
  const done2 = await waitJob(DOCTOR, second.data.id); assert.equal(done2.state, 'done', done2.error); assert.ok(new Date(done2.started_at) >= new Date(done.finished_at), 'the second scan started only after the first one finished');
  assert.equal(done2.result.levels_auto, false); assert.equal(done2.result.levels.bone, 900); assert.deepEqual(done2.result.structures.map((s: any) => s.key), ['bone', 'dense']);
  // the result: what was found, with the method, levels, voxel size, volumes and time
  const r = done.result; assert.equal(r.method, 'rules'); assert.equal(r.kind, 'density rules'); assert.equal(r.note, RULES_NOTE); assert.equal(r.levels_auto, true); assert.deepEqual(r.voxel_mm, [0.5, 0.5, 0.5]); assert.deepEqual(r.scan_grid, [m.nx, m.ny, m.nz]); assert.ok(r.seconds >= 0);
  assert.deepEqual(r.structures.map((s: any) => s.key), ['bone', 'dense_lower', 'dense_upper']); near(r.structures[0].volume_mm3, m.count.bone * 0.125, 0.001, 'bone volume through the app'); assert.equal(r.structures[1].bodies, 4); assert.equal(r.structures[2].bodies, 4);
  // it is stored as a new study in the same patient's file, with one STL per structure and the label map; the state survives a reload of the page
  const again = (await api(VIEWER, 'GET', url)).data; assert.equal(again.job.state, 'done'); assert.equal(again.result.study_id, done.result_study_id); assert.equal(again.result.structures.length, 3);
  const st = (await api(DOCTOR, 'GET', `/api/studies/${done.result_study_id}`)).data; assert.equal(st.patient_id, pid); assert.equal(st.kind, 'scan'); assert.equal(st.title, 'Segmentation (density rules)'); assert.equal(st.note, RULES_NOTE);
  assert.deepEqual(st.files.map((f: any) => f.name).sort(), ['bone.stl', 'dense-lower.stl', 'dense-upper.stl', 'labels.dhseg']);
  for (const s of r.structures) { const f = await api(DOCTOR, 'GET', `/api/files/${s.file_id}`); assert.equal(f.status, 200); assert.equal(f.buf.readUInt32LE(80), s.triangles, `${s.file}: triangle count in the file`); assert.equal(f.buf.length, 84 + s.triangles * 50); assert.ok(s.triangles > 100); }
  const lab = unpackLabels((await api(DOCTOR, 'GET', `/api/files/${r.labels_file_id}`)).buf); assert.deepEqual([lab.head.nx, lab.head.ny, lab.head.nz, lab.head.factor], [m.nx, m.ny, m.nz, 1]); assert.deepEqual(lab.head.structures.map((s: any) => s.id), [1, 2, 3]);
  let bone = 0; for (const v of lab.labels) if (v === 1) bone++; assert.equal(bone, m.count.bone, 'the label map marks exactly the bone voxels');
  assert.equal((await api(OTHER, 'GET', `/api/seg-jobs/${started.id}`)).status, 404); assert.equal((await api(OTHER, 'GET', `/api/files/${r.labels_file_id}`)).status, 404); assert.equal((await api(OTHER, 'GET', `/api/studies/${done.result_study_id}`)).status, 404);
  const log = await tx({ orgId } as any, (q) => q(`select action, entity from audit_log where entity_id = $1`, [done.result_study_id])); assert.ok(log.some((l: any) => l.entity === 'segmentation'), 'the run is written in the audit log');
  // other kinds of study and scans with too few slices are refused in plain words
  const pano = (await api(IT, 'GET', `/api/r/studies?f_patient=${pid}&pageSize=50`)).data.rows.find((x: any) => x.kind !== 'cbct'); if (pano) { const no = await api(DOCTOR, 'POST', `/api/studies/${pano.id}/segmentation`, { method: 'rules' }); assert.equal(no.status, 400); assert.match(no.data.message, /CBCT studies only/); }
  const few = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'cbct', title: 'Too few slices' }); assert.equal((await api(DOCTOR, 'POST', `/api/studies/${few.data.id}/segmentation`, { method: 'rules' })).status, 400);
  // a job left behind by a restart of the server is closed with a plain message, not left "running" for ever
  const [ghost] = await tx({ orgId } as any, (q) => q(`insert into seg_jobs(org_id, study_id, patient_id, method, state, percent) values ($1,$2,$3,'rules','running',40) returning id`, [orgId, few.data.id, pid]));
  const g = (await api(DOCTOR, 'GET', `/api/seg-jobs/${ghost.id}`)).data; assert.equal(g.state, 'failed'); assert.match(g.error, /server was restarted/);
  // files that are not slices: the job fails with the reason, and the server keeps working
  const badStudy = await api(DOCTOR, 'POST', '/api/r/studies', { patient_id: pid, kind: 'cbct', title: 'Unreadable slices' }); const junk = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.alloc(64)]);
  for (let k = 0; k < 9; k++) await api(DOCTOR, 'POST', `/api/studies/${badStudy.data.id}/files`, undefined, { type: 'application/dicom', name: `bad-${k}.dcm`, data: junk });
  const bad = await api(DOCTOR, 'POST', `/api/studies/${badStudy.data.id}/segmentation`, { method: 'rules' }); assert.equal(bad.status, 201); const failed = await waitJob(DOCTOR, bad.data.id); assert.equal(failed.state, 'failed'); assert.match(failed.error, /could not be read as DICOM slices/);
  assert.equal((await api(DOCTOR, 'GET', `/api/studies/${badStudy.data.id}/segmentation`)).data.result, null);
});

test('engine for trained 3D networks: window places, blending and resizing match results worked out independently, with a stand in network (no real weights)', async () => {
  // window places: the published rule of nnU-Net. 200 voxels, windows of 128, half steps: 0, 36, 72
  assert.deepEqual(windowStarts(200, 128), [0, 36, 72]); assert.deepEqual(windowStarts(128, 128), [0]); assert.deepEqual(windowStarts(100, 128), [0]); assert.deepEqual(windowStarts(160, 64), [0, 32, 64, 96]); assert.deepEqual(windowStarts(20, 8, 0.5), [0, 4, 8, 12]);
  const bell = bellWeights([8, 8, 8]); let top = 0, low = Infinity; for (const v of bell) { top = Math.max(top, v); low = Math.min(low, v); } assert.ok(low > 0 && top <= 1 && bell[0] === bell[bell.length - 1] && bell[(3 * 8 + 3) * 8 + 3] === top, 'weights are highest in the middle, the same at opposite corners, never zero');
  // resizing: a straight ramp stays a straight ramp away from the edges; labels are never blended
  const ramp = new Float32Array(4 * 6 * 10); for (let z = 0; z < 4; z++) for (let y = 0; y < 6; y++) for (let x = 0; x < 10; x++) ramp[(z * 6 + y) * 10 + x] = 2 * x + 3 * y + 5 * z;
  const up = resizeLinear(ramp, [4, 6, 10], [8, 12, 20]); for (const [z, y, x] of [[3, 5, 9], [4, 6, 10], [2, 7, 13]]) near(up[(z * 12 + y) * 20 + x], 2 * ((x + 0.5) / 2 - 0.5) + 3 * ((y + 0.5) / 2 - 0.5) + 5 * ((z + 0.5) / 2 - 0.5), 1e-5, 'a ramp resized to twice the grid');
  assert.equal(resizeLinear(ramp, [4, 6, 10], [4, 6, 10]), ramp); assert.deepEqual(Array.from(resizeNearest(Uint8Array.from([1, 2, 3, 4]), [1, 1, 4], [1, 1, 8])), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual(Array.from(normalise(Float32Array.from([-500, 100, 5000]), { type: 'ct', clip: [0, 3000], mean: 1000, std: 500 })), [-2, -1.7999999523162842, 4]);
  // the stand in network: for every voxel, scores are [0, v - 10, 2v - 30], so the label is 0 below 10, 1 from 10 to 20, 2 above 20
  const model = path.join(tmp, 'stand-in.onnx'); fs.writeFileSync(model, standInNetwork([0, 1, 2], [0, -10, -30])); const net = await onnxRunner(model, {});
  try {
    // 1. blending: a scan of 11 x 13 x 20 voxels read in windows of 8 x 8 x 8. After blending, every voxel must carry exactly the scores of the formula
    const dims: [number, number, number] = [11, 13, 20], n = dims[0] * dims[1] * dims[2], vals = new Float32Array(n); for (let i = 0; i < n; i++) vals[i] = ((i * 37) % 300) / 10;
    const got = await blendedScores(vals, dims, [8, 8, 8], 3, net.run); let worst = 0; for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(got[i]), Math.abs(got[n + i] - (vals[i] - 10)), Math.abs(got[2 * n + i] - (2 * vals[i] - 30)));
    assert.ok(worst < 1e-3, `blended scores equal the formula at every voxel (largest difference ${worst})`);
    // 2. the whole run, with a change of voxel size and a scan thinner than one window: the labels must equal the formula applied to the resized scan
    const nz = 6, ny = 20, nx = 24, data = new Float32Array(nz * ny * nx); for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) data[(z * ny + y) * nx + x] = 1.2345 * x + 0.4321 * y + 0.9173 * z;   // values from 0 to about 41
    const vol = { nx, ny, nz, dx: 0.5, dy: 0.5, dz: 1, data }, cfg: EngineConfig = { key: 'stand-in', name: 'Stand in', file: 'stand-in.onnx', patch: [16, 8, 8], spacing: [0.5, 1, 1], normalisation: { type: 'none' }, labels: { '1': 'Middle', '2': 'High' } };   // 16 slices per window: more than the 12 the scan has at the model's voxel size, so the scan is padded
    const ticks: number[] = [], run = await segmentWithNetwork(vol, cfg, net.run, (d) => ticks.push(d)); assert.deepEqual(run.grid, [12, 10, 12]); assert.equal(run.classes, 3); assert.equal(run.windows, 1 * 2 * 2); assert.equal(ticks[ticks.length - 1], 1);
    const resized = resizeLinear(data, [nz, ny, nx], run.grid), want = resizeNearest(Uint8Array.from(resized, (v) => (v > 20 ? 2 : v > 10 ? 1 : 0)), run.grid, [nz, ny, nx]), edge = resizeNearest(Uint8Array.from(resized, (v) => (Math.abs(v - 10) < 1e-3 || Math.abs(v - 20) < 1e-3 ? 1 : 0)), run.grid, [nz, ny, nx]);
    let wrong = 0, checked = 0; for (let i = 0; i < want.length; i++) if (!edge[i]) { checked++; if (run.labels[i] !== want[i]) wrong++; }   // voxels lying exactly on a border between two labels are left out: rounding may put them either side
    assert.equal(wrong, 0, 'labels equal the formula on the resized scan, brought back to the grid of the scan'); assert.ok(checked > want.length * 0.99);
    assert.ok(new Set(run.labels).size === 3, 'all three labels appear');
    await assert.rejects(segmentWithNetwork(vol, cfg, net.run, undefined, 1000), /too large for the trained model on this server/);
    await assert.rejects(segmentWithNetwork(vol, { ...cfg, labels: { '1': 'A', '2': 'B', '3': 'C' } }, net.run), /settings file lists 4/);
    // 3. the same engine inside a whole job, from DICOM files to surfaces, the way an installed trained model would run
    const m = madeScan(true), files = writeSlices(m, 'engine'), conf = path.join(tmp, 'stand-in.json');
    fs.writeFileSync(conf, JSON.stringify({ key: 'stand-in', name: 'Stand in network', file: 'stand-in.onnx', version: 'test', patch: [16, 16, 16], normalisation: { type: 'ct', clip: [0, 4000], mean: 0, std: 100 }, labels: { '1': 'Bone range', '2': 'Tooth range' } }));
    // after scaling by 100: bone is 14, teeth 26, soft tissue 3: so label 1 is exactly the bone and label 2 exactly the teeth
    const out = await runSegmentation({ files, method: 'stand-in', engine: { model, config: conf } }); assert.equal(out.info.kind, 'trained model'); assert.match(out.info.note, /research-grade, not a medical device/); assert.equal(out.info.engine!.label, 'research-grade, not a medical device');
    assert.deepEqual(out.structures.map((s) => [s.name, s.voxels, s.bodies]), [['Bone range', m.count.bone, 2], ['Tooth range', m.count.lower + m.count.upper, 8]]); assert.equal(out.stls.length, 2); assert.ok(out.structures.every((s) => s.triangles > 100));
  } finally { await net.close(); }
  assert.equal(configProblem({ patch: [8, 8, 8], normalisation: { type: 'none' }, labels: { '1': 'A' } }), null); assert.match(configProblem({ patch: [8, 8], normalisation: { type: 'none' }, labels: { '1': 'A' } })!, /window size/); assert.match(configProblem({ patch: [8, 8, 8], normalisation: { type: 'ct' }, labels: { '1': 'A' } })!, /scaling values/);
  assert.match(configProblem({ patch: [8, 8, 8], normalisation: { type: 'none' }, labels: {} })!, /lists no labels/); assert.match(configProblem({ patch: [8, 8, 8], normalisation: { type: 'none' }, labels: { '1': 'A' }, transpose: [2, 1, 0] })!, /directions swapped/);
  await assert.rejects(runSegmentation({ files: writeSlices(madeScan(false), 'noengine'), method: 'dentalsegmentator' }), /not installed on this server/);
});
