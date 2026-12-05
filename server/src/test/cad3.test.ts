/** Tests for restoration design, stage 3: the rule based crown proposal from the tooth library, its address with permissions, and saving the adjusted crown as a new version of the design. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { CrownTransform, V3, WARN, crownMatrix, libraryCrown, outlineGap, proposeCrown, proposeForTooth } from '../core/cad3';
import { CROWNS, CrownShape } from '../core/crownlib';

const DOCTOR = 'dr.hany@smilepoint.test', RECEPTION = 'reception@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', orgId = '', pid = '', fileId = '';
const jar: Record<string, string> = {};
async function api(who: string | null, method: string, url: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (who && !jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; if (who) headers.cookie = jar[who];
  const r = await fetch(base + url, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data };
}
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  const rows = await tx({ orgId } as any, (q) => q(`select p.id, f.id as file_id from patients p join studies s on s.patient_id = p.id and s.deleted_at is null join study_files f on f.study_id = s.id and f.deleted_at is null order by (f.mime like 'model/%') desc limit 1`));   // a 3D scan when the sample scans are installed, any picture otherwise: the rules need only the saved points
  pid = rows[0].id; fileId = rows[0].file_id;
});
after(async () => { await app.close(); await pool.end(); });

// ---------- constructed margins: an ellipse of known size, in a plane tilted in space, around a known centre
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; }, cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const N: V3 = unit([1, 2, 2]), U: V3 = unit(cross(N, [0, 0, 1])), W: V3 = cross(N, U), C: V3 = [10, -4, 25];   // the plane faces N; U and W lie in it
/** Points on an ellipse with half axes a (along a direction turned by `turn` degrees from U) and b, at the given angles in degrees. */
const ellipse = (a: number, b: number, turn: number, angles: number[]): V3[] => { const t = (turn * Math.PI) / 180, L: V3 = [0, 1, 2].map((i) => U[i] * Math.cos(t) + W[i] * Math.sin(t)) as V3, S = cross(N, L); return angles.map((d) => { const r = (d * Math.PI) / 180; return [0, 1, 2].map((i) => C[i] + a * Math.cos(r) * L[i] + b * Math.sin(r) * S[i]) as V3; }); };
const every = (step: number) => Array.from({ length: 360 / step }, (_, i) => i * step);
/** A library crown whose cervical outline is an exact ellipse, so that every expected number can be worked out by hand. */
const shapeOf = (long: number, short: number, angle: number): CrownShape => ({ height: 8, long, short, angle, mesial: 1, outline: every(7.5).map((d) => { const r = (d * Math.PI) / 180, x = (long / 2) * Math.cos(r), y = (short / 2) * Math.sin(r); return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]; }) });
const near = (got: number, want: number, tol: number, what: string) => assert.ok(Math.abs(got - want) <= tol, `${what}: got ${got}, expected ${want}`);
const moved = (m: number[], p: V3): V3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];

test('crown proposal on an ellipse in a tilted plane: centre, axis, size, turn and gap come out as worked out by hand', () => {
  const margin = ellipse(6, 4, 35, every(30)), shape = shapeOf(10, 8, 0.3), p = proposeCrown(margin, N, shape), t = p.transform;
  for (let i = 0; i < 3; i++) { near(t.centre[i], C[i], 1e-5, 'centre'); near(t.axis[i], N[i], 1e-6, 'axis along the insertion direction'); }
  near(p.fit.width, 12, 1e-5, 'margin width'); near(p.fit.depth, 8, 1e-5, 'margin depth');
  near(p.fit.scale_long, 1.2, 1e-5, 'scale along the long direction'); near(p.fit.scale_short, 1, 1e-5, 'scale along the short direction'); near(p.fit.scale, Math.sqrt(1.2), 1e-5, 'scale used for the height'); near(p.fit.crown_height, 8 * Math.sqrt(1.2), 1e-4, 'crown height');
  const want = (35 * Math.PI) / 180, L: V3 = [0, 1, 2].map((i) => U[i] * Math.cos(want) + W[i] * Math.sin(want)) as V3; near(Math.abs(dot(t.long as V3, L)), 1, 1e-6, 'long direction of the margin');
  // the long direction of the crown outline (0.3 rad in the crown file) must land on the long direction of the margin, stretched to half the margin width
  const o = moved(t.matrix, [0, 0, 0]), tip = moved(t.matrix, [5 * Math.cos(0.3), 5 * Math.sin(0.3), 0]), d: V3 = [tip[0] - o[0], tip[1] - o[1], tip[2] - o[2]];
  near(Math.hypot(...d), 6, 1e-4, 'the crown outline reaches the margin'); near(Math.abs(dot(unit(d), L)), 1, 1e-6, 'turn about the axis');
  const top = moved(t.matrix, [0, 0, 8]); near(dot([top[0] - o[0], top[1] - o[1], top[2] - o[2]], N), 8 * Math.sqrt(1.2), 1e-4, 'the biting side points along the insertion direction');
  assert.ok(p.fit.largest_gap < 0.03, `an outline of the same shape leaves no gap, got ${p.fit.largest_gap}`); near(p.fit.out_of_plane, 0, 1e-6, 'flat margin'); near(p.fit.tilt_deg as number, 0, 0.1, 'direction square to the margin');
  assert.deepEqual(p.warnings, []); assert.equal(p.method, 'rules'); assert.deepEqual(p.checked, { margin_outline: true, contacts: false, bite: false, thickness: false });
  // points clicked unevenly do not pull the centre or the long direction away
  const uneven = proposeCrown(ellipse(6, 4, 35, [0, 5, 10, 15, 20, 40, 90, 150, 180, 200, 270, 300, 330, 345]), N, shape);
  for (let i = 0; i < 3; i++) near(uneven.transform.centre[i], C[i], 0.25, 'centre with uneven points'); assert.ok(Math.abs(dot(uneven.transform.long as V3, L)) > 0.995, 'long direction with uneven points');
  // one margin point pulled 1.5 units out along the axis: the largest gap reports it
  const lifted = margin.map((q, i) => (i === 3 ? ([0, 1, 2].map((k) => q[k] + 1.5 * N[k]) as V3) : q)), g = outlineGap(lifted, shape, t.matrix); near(g.largest, 1.5, 0.03, 'largest gap'); assert.ok(g.mean < 0.2);
});

test('crown proposal on a circle: equal width and depth, the same answer when the plane is turned in space, and the adjustments move the crown as asked', () => {
  // a circle has no long direction, so the width is measured along whatever direction comes out: with a point every 2 degrees it is the diameter to within 0.002
  const circle = ellipse(5, 5, 0, every(2)), shape = shapeOf(10, 8, 0), p = proposeCrown(circle, N, shape);
  near(p.fit.width, 10, 2e-3, 'width'); near(p.fit.depth, 10, 2e-3, 'depth'); near(p.fit.scale_long, 1, 1e-3, 'long'); near(p.fit.scale_short, 1.25, 1e-3, 'short'); for (let i = 0; i < 3; i++) near(p.transform.centre[i], C[i], 1e-5, 'centre');
  assert.deepEqual(p.warnings, [WARN.round], 'a round margin cannot tell which way the crown is turned');
  // a direction pointing the other way turns the crown over with it
  const back = proposeCrown(circle, [-N[0], -N[1], -N[2]], shape); for (let i = 0; i < 3; i++) near(back.transform.axis[i], -N[i], 1e-6, 'axis follows the direction'); near(back.fit.tilt_deg as number, 0, 0.1, 'tilt');
  // adjustments on top of the proposal
  const t = p.transform as CrownTransform, m0 = crownMatrix(t); assert.deepEqual(m0, p.transform.matrix, 'no adjustment gives the proposal itself');
  const m1 = crownMatrix(t, { dx: 2, dy: -1, dz: 0.5 }), o0 = moved(m0, [0, 0, 0]), o1 = moved(m1, [0, 0, 0]), shift: V3 = [o1[0] - o0[0], o1[1] - o0[1], o1[2] - o0[2]];
  near(dot(shift, t.long), 2, 1e-5, 'move along the long direction'); near(dot(shift, t.across), -1, 1e-5, 'move across'); near(dot(shift, t.axis), 0.5, 1e-5, 'move along the axis');
  const tall = moved(crownMatrix(t, { height: 1.5 }), [0, 0, 8]), size = moved(crownMatrix(t, { scale: 2 }), [1, 0, 0]), o = moved(m0, [0, 0, 0]);
  near(Math.hypot(tall[0] - o[0], tall[1] - o[1], tall[2] - o[2]), 8 * p.fit.scale * 1.5, 1e-4, 'height only'); near(Math.hypot(size[0] - o[0], size[1] - o[1], size[2] - o[2]), 2 * p.fit.scale_long, 1e-4, 'overall size');
  const quarter = moved(crownMatrix(t, { rot: 90 }), [1, 0, 0]), q: V3 = [quarter[0] - o[0], quarter[1] - o[1], quarter[2] - o[2]]; near(dot(q, t.across), p.fit.scale_long, 1e-5, 'a quarter turn about the axis'); near(dot(q, t.long), 0, 1e-5, 'a quarter turn about the axis');
  const over = moved(crownMatrix(t, { flip: true }), [0, 0, 8]); near(dot([over[0] - o[0], over[1] - o[1], over[2] - o[2]], t.axis), -8 * p.fit.scale, 1e-4, 'turned over');
});

test('crown proposal warnings fire when they should, and bad input is refused with a plain message', () => {
  const shape = shapeOf(10, 8, 0), ok = ellipse(6, 4, 0, every(30));
  assert.deepEqual(proposeCrown(ellipse(6, 4, 0, every(72)), N, shape).warnings, [WARN.few], 'five points');
  assert.ok(!proposeCrown(ellipse(6, 4, 0, every(60)), N, shape).warnings.includes(WARN.few), 'six points are enough');
  const none = proposeCrown(ok, undefined, shape); assert.deepEqual(none.warnings, [WARN.noDirection]); near(Math.abs(dot(none.transform.axis as V3, N)), 1, 1e-6, 'without a direction the axis is the way the margin plane faces');
  assert.deepEqual(proposeCrown(ok, [0, 0, 0], shape).warnings, [WARN.noDirection], 'a zero direction counts as none');
  const bent = ok.map((q, i) => (i % 2 ? ([0, 1, 2].map((k) => q[k] + 6 * N[k]) as V3) : q)), zig = proposeCrown(bent, N, shape); assert.ok(zig.warnings.includes(WARN.notFlat), 'a zigzag margin'); assert.equal(zig.fit.tilt_deg, null, 'no plane to compare the direction with');
  const spike = ok.map((q, i) => (i === 2 ? ([0, 1, 2].map((k) => q[k] + 6 * N[k]) as V3) : q)); assert.ok(proposeCrown(spike, N, shape).warnings.includes(WARN.notFlat), 'one point far above the others');
  const wavy = ok.map((q, i) => ([0, 1, 2].map((k) => q[k] + 0.6 * Math.cos((i * Math.PI) / 3) * N[k]) as V3)); assert.ok(!proposeCrown(wavy, N, shape).warnings.includes(WARN.notFlat), 'a gently curved margin is normal');
  assert.deepEqual(proposeCrown(ellipse(12, 8, 0, every(30)), N, shape).warnings, [WARN.scale], 'a margin twice the natural size'); assert.equal(proposeCrown(ellipse(12, 8, 0, every(30)), N, shape).fit.scale_long, 2.4);
  assert.deepEqual(proposeCrown(ellipse(0.06, 0.04, 0, every(30)), N, shape).warnings, [WARN.scale], 'a scan that is not in millimetres');
  assert.deepEqual(proposeCrown(ellipse(7.9, 6.3, 0, every(30)), N, shape).warnings, [], 'scale 1.58 is still inside the range');
  const leaning: V3 = unit([N[0] + 1.2 * U[0], N[1] + 1.2 * U[1], N[2] + 1.2 * U[2]]), lean = proposeCrown(ok, leaning, shape); assert.ok(lean.warnings.includes(WARN.tilt)); near(lean.fit.tilt_deg as number, 50.2, 0.1, 'tilt in degrees');
  assert.throws(() => proposeCrown(ok, U, shape), /the margin is a thin line/);
  assert.throws(() => proposeCrown([[0, 0, 0], [1, 1, 1]], N, shape), /at least 3 margin points/); assert.throws(() => proposeCrown(undefined, N, shape), /at least 3 margin points/); assert.throws(() => proposeCrown([[0, 0, 0], [1, 0, 0], [2, 0, 'x']], N, shape), /at least 3 margin points/);
  assert.throws(() => proposeCrown([[0, 0, 0], [1, 1, 1], [2, 2, 2], [3, 3, 3]], N, shape), /lie on one line/);
});

test('crown library: 28 permanent teeth with sizes of real teeth, wisdom teeth use the second molar, and the files on disk match the list', () => {
  assert.equal(Object.keys(CROWNS).length, 28); const dir = path.resolve(__dirname, '..', '..', '..', 'web', 'public', 'crowns'), index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')); let bytes = 0;
  for (const [n, s] of Object.entries(CROWNS)) {
    assert.match(n, /^[1-4][1-7]$/); assert.ok(s.long >= s.short && s.short > 3.5 && s.long < 13, `tooth ${n}: cervical outline ${s.long} by ${s.short} mm`); assert.ok(s.height > 6 && s.height < 14, `tooth ${n}: crown height ${s.height} mm`); assert.equal(s.outline.length, 48);
    const f = fs.readFileSync(path.join(dir, `${n}.stl`)), tris = f.readUInt32LE(80); assert.equal(f.length, 84 + tris * 50, `tooth ${n}: a whole binary STL`); assert.equal(tris, index.teeth[n].triangles); assert.ok(tris > 400 && tris < 2000); bytes += f.length;
    let zMin = Infinity, zMax = -Infinity; for (let t = 0; t < tris; t++) for (let v = 0; v < 3; v++) { const z = f.readFloatLE(84 + t * 50 + 12 + v * 12 + 8); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); }
    near(zMin, 0, 1e-3, `tooth ${n}: the cut is the floor of the crown`); near(zMax, s.height, 2e-3, `tooth ${n}: height`);
  }
  assert.ok(bytes < 1.5 * 1024 * 1024, `the library is ${Math.round(bytes / 1024)} KB`);
  assert.ok(CROWNS['16'].long > CROWNS['11'].long && CROWNS['36'].long > CROWNS['31'].long, 'molars are wider than incisors');
  assert.equal(libraryCrown(48).libraryTooth, '47'); assert.equal(libraryCrown('18').libraryTooth, '17'); assert.equal(libraryCrown('26').libraryTooth, '26');
  for (const bad of ['55', '19', '9', '', undefined, '1a']) assert.throws(() => libraryCrown(bad), /permanent tooth number from 11 to 48/);
  // a real library crown on a margin made from its own outline, at natural size: scale 1 and almost no gap
  const s = CROWNS['36'], margin = s.outline.filter((_, i) => i % 3 === 0).map((o) => [o[0], o[1], 0]), p = proposeForTooth(margin, [0, 0, 1], '36');
  near(p.fit.scale_long, 1, 0.03, 'scale along'); near(p.fit.scale_short, 1, 0.03, 'scale across'); assert.ok(p.fit.largest_gap < 0.3, `gap ${p.fit.largest_gap}`); assert.equal(p.crown_file, '/crowns/36.stl'); assert.ok(!p.warnings.includes(WARN.scale));
  assert.ok(proposeForTooth(margin, [0, 0, 1], '38').warnings.includes(WARN.wisdom)); assert.equal(proposeForTooth(margin, [0, 0, 1], '38').crown_file, '/crowns/37.stl');
});

test('crown proposal through the app: from the saved design or from points in the request, with permissions, and never across clinics', async () => {
  const margin = ellipse(5.5, 4.5, 20, every(30));
  const d = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'cad', title: 'Crown 46 proposal', file_id: fileId, data: { margin, direction: N, notes: 'Zirconia' } }); assert.equal(d.status, 201);
  const p = await api(DOCTOR, 'POST', '/api/cad/propose', { design_id: d.data.id, tooth: 46 }); assert.equal(p.status, 201); assert.equal(p.data.tooth, '46'); assert.equal(p.data.crown_file, '/crowns/46.stl'); assert.equal(p.data.method, 'rules');
  near(p.data.fit.width, 11, 1e-4, 'width from the saved margin'); near(p.data.fit.depth, 9, 1e-4, 'depth'); assert.equal(p.data.transform.matrix.length, 16); for (let i = 0; i < 3; i++) near(p.data.transform.centre[i], C[i], 1e-4, 'centre');
  assert.deepEqual(p.data.checked, { margin_outline: true, contacts: false, bite: false, thickness: false }); assert.match(p.data.note, /Contacts, bite and thickness are not checked/); assert.deepEqual(p.data.warnings, []);
  const direct = await api(DOCTOR, 'POST', '/api/cad/propose', { margin, direction: N, tooth: '46' }); assert.deepEqual(direct.data.transform, p.data.transform, 'the same points give the same answer');
  assert.ok((await api(DOCTOR, 'POST', '/api/cad/propose', { margin: margin.slice(0, 4), tooth: '48' })).data.warnings.length >= 3, 'few points, no direction, wisdom tooth');
  assert.equal((await api(DOCTOR, 'POST', '/api/cad/propose', { design_id: d.data.id, tooth: 55 })).status, 400); assert.equal((await api(DOCTOR, 'POST', '/api/cad/propose', { design_id: d.data.id })).status, 400); assert.equal((await api(DOCTOR, 'POST', '/api/cad/propose', { tooth: 16, margin: [[0, 0, 0]] })).status, 400);
  assert.equal((await api(null, 'POST', '/api/cad/propose', { margin, direction: N, tooth: 46 })).status, 401, 'not signed in');
  assert.equal((await api(RECEPTION, 'POST', '/api/cad/propose', { margin, direction: N, tooth: 46 })).status, 403, 'reception has no design permission');
  assert.equal((await api(OTHER, 'POST', '/api/cad/propose', { design_id: d.data.id, tooth: 46 })).status, 404, 'another clinic cannot read the design'); assert.equal((await api(DOCTOR, 'POST', '/api/cad/propose', { design_id: 'not-an-id', tooth: 46 })).status, 404);
  const ceph = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'ceph', title: 'Not a restoration', file_id: fileId, data: { points: {} } }); assert.equal((await api(DOCTOR, 'POST', '/api/cad/propose', { design_id: ceph.data.id, tooth: 46 })).status, 404, 'only restoration designs');
  const view = await api(VIEWER, 'POST', '/api/cad/propose', { margin, direction: N, tooth: 46 }); assert.ok([201, 403].includes(view.status)); if (view.status === 201) assert.equal((await api(VIEWER, 'PATCH', `/api/r/designs/${d.data.id}`, { data: { margin } })).status, 403, 'a viewer can look and cannot save');
});

test('the adjusted crown is saved with the design as a new version, the lab files stay, and the crown STL goes down the lab file path', async () => {
  const margin = ellipse(5.5, 4.5, 20, every(30));
  const d = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'cad', title: 'Crown 16 with proposal', file_id: fileId, data: { margin, direction: N } }), id = d.data.id;
  const v0 = (await api(DOCTOR, 'GET', `/api/designs/${id}`)).data.version, p = (await api(DOCTOR, 'POST', '/api/cad/propose', { design_id: id, tooth: 16 })).data;
  assert.equal((await api(DOCTOR, 'GET', `/api/designs/${id}`)).data.version, v0, 'asking for a proposal changes nothing');
  const adjust = { dx: 0.4, dy: 0, dz: -0.3, rot: 12, scale: 1.05, height: 0.9, flip: false }, crown = { tooth: '16', library_tooth: p.library_tooth, file: p.crown_file, base: p.transform, adjust, matrix: crownMatrix(p.transform, adjust), fit: p.fit, method: 'rules', checked: p.checked };
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/designs/${id}`, { data: { margin, direction: N, crown }, summary: 'Crown proposal for tooth 16' })).status, 200);
  const one = (await api(DOCTOR, 'GET', `/api/designs/${id}`)).data; assert.equal(one.version, v0 + 1, 'saving the crown is a new version'); assert.deepEqual(one.data.crown.adjust, adjust); assert.deepEqual(one.data.crown.matrix, crown.matrix); assert.equal(one.data.crown.checked.contacts, false); assert.equal(one.data.margin.length, 12);
  // the crown STL made in the browser is uploaded like a design file from the lab and becomes a numbered file version
  const st = await api(DOCTOR, 'POST', `/api/designs/${id}/files-study`), stl = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'web', 'public', 'crowns', '16.stl'));
  const up = await api(DOCTOR, 'POST', `/api/studies/${st.data.study_id}/files`, undefined, { type: 'model/stl', name: 'crown-16-proposal.stl', data: stl }); assert.ok(up.data.id);
  const ver = await api(DOCTOR, 'POST', `/api/designs/${id}/versions`, { file_id: up.data.id, note: 'Crown proposal from the tooth library, tooth 16. Contacts, bite and thickness are not checked.' }); assert.equal(ver.data.versions.length, 1); assert.equal(ver.data.versions[0].name, 'crown-16-proposal.stl');
  // a later change of the crown keeps the file version and raises the version again
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/designs/${id}`, { data: { margin, direction: N, crown: { ...crown, adjust: { ...adjust, rot: 20 } } } })).status, 200);
  const two = (await api(DOCTOR, 'GET', `/api/designs/${id}`)).data; assert.equal(two.version, v0 + 3, 'the file version and the second save each count'); assert.equal(two.data.versions.length, 1); assert.equal(two.data.crown.adjust.rot, 20);
  assert.equal((await api(RECEPTION, 'PATCH', `/api/r/designs/${id}`, { data: { margin } })).status, 403); assert.equal((await api(OTHER, 'PATCH', `/api/r/designs/${id}`, { data: { margin } })).status, 404);
});
