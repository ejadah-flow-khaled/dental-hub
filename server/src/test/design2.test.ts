/** Tests for the second round of design tools: Downs and McNamara analyses, superimposition of two tracings, design file versions from the lab, and the hub analytics numbers. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { downs, mcnamara, superimpose, P } from '../core/ceph';

const IT = 'it@smilepoint.test', DOCTOR = 'dr.hany@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', orgId = '', pid = '', pid2 = '', fileId = '';
const jar: Record<string, string> = {};
async function api(who: string, method: string, path: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }; headers.cookie = jar[who];
  const r = await fetch(base + path, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data };
}
const rad = (d: number) => (d * Math.PI) / 180, row = (rows: any[], m: string): any => rows.find((r) => r.measure === m), val = (rows: any[], m: string) => row(rows, m).value;
// A constructed face looking to the right. Frankfort is level, so every expected value can be worked out by hand.
const FACE: Record<string, P> = { Po: [0, 100], Or: [100, 100], S: [30, 50], N: [120, 40], Pog: [120, 190], A: [130, 115], Go: [20, 160], Me: [110, 160 + 90 * Math.tan(rad(25))], Gn: [30 + 160 * Math.cos(rad(60)), 50 + 160 * Math.sin(rad(60))] };
const STL = (name: string) => Buffer.from(`solid ${name}\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid ${name}\n`);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  const rows = await tx({ orgId } as any, (q) => q(`select p.id, f.id as file_id from patients p join studies s on s.patient_id = p.id and s.deleted_at is null join study_files f on f.study_id = s.id and f.mime like 'image/%' limit 1`));
  pid = rows[0].id; fileId = rows[0].file_id; pid2 = (await tx({ orgId } as any, (q) => q('select id from patients where id <> $1 and deleted_at is null limit 1', [pid])))[0].id;
});
after(async () => { await app.close(); await pool.end(); });

test('Downs analysis gives the angles worked out by hand, the same for a face looking left, and names what is missing', () => {
  const d = downs(FACE); assert.equal(val(d.rows, 'Facial angle'), 90); assert.equal(val(d.rows, 'Angle of convexity'), 15.2); assert.equal(val(d.rows, 'Mandibular plane angle'), 25); assert.equal(val(d.rows, 'Y axis'), 60);
  assert.equal(row(d.rows, 'Facial angle').reading, 'within'); assert.equal(row(d.rows, 'Angle of convexity').reading, 'above'); assert.ok(d.summary.includes('convex profile'));
  const mirror = Object.fromEntries(Object.entries(FACE).map(([k, p]) => [k, [300 - p[0], p[1]] as P])), m = downs(mirror); assert.deepEqual(m.rows.map((r: any) => r.value), d.rows.map((r: any) => r.value), 'a mirrored picture gives the same reading');
  assert.equal(val(downs({ ...FACE, A: [110, 115] }).rows, 'Angle of convexity'), -15.2, 'A point behind the facial line gives a minus angle');
  assert.throws(() => downs({ S: [0, 0], N: [1, 0] }), /Missing landmarks: Po, Or, A, Pog, Go, Me, Gn/);
});

test('McNamara analysis measures in millimetres from the calibration, reads the mandible against the midface size, and refuses without a scale', () => {
  const pts: Record<string, P> = { Po: [0, 100], Or: [100, 100], S: [30, 50], N: [120, 40], A: [124, 115], Pog: [112, 190], Co: [30, 115], Gn: [120, 115 + Math.sqrt(122 * 122 - 90 * 90)], ANS: [118, 112], Me: [118, 180], Go: [40, 150], L1T: [124 - 12 * (35 / 75) + 3, 150] };
  const m = mcnamara(pts, 1), v = (k: string) => val(m.rows, k);
  assert.equal(v('A point to nasion perpendicular'), 4); assert.equal(v('Pogonion to nasion perpendicular'), -8); assert.equal(v('Midface length (Co to A)'), 94); assert.equal(v('Mandible length (Co to Gn)'), 122);
  assert.equal(v('Jaw difference (Co to Gn minus Co to A)'), 28); assert.equal(v('Lower face height (ANS to Me)'), 68); assert.equal(v('Mandibular plane angle'), 21); assert.equal(v('Lower incisor to A to Pog line'), 3);
  const mand = row(m.rows, 'Mandible length (Co to Gn)'); assert.deepEqual([mand.norm, mand.reading], [122.5, 'within'], 'a 94 mm midface expects a mandible of 121 to 124 mm');
  assert.equal(row(m.rows, 'A point to nasion perpendicular').reading, 'above'); assert.equal(row(m.rows, 'Pogonion to nasion perpendicular').reading, 'below');
  assert.equal(val(mcnamara(pts, 0.5).rows, 'Midface length (Co to A)'), 47, 'half the pixel size gives half the length');
  const mirror = Object.fromEntries(Object.entries(pts).map(([k, p]) => [k, [300 - p[0], p[1]] as P])); assert.deepEqual(mcnamara(mirror, 1).rows.map((r: any) => r.value), m.rows.map((r: any) => r.value));
  assert.throws(() => mcnamara(pts, 0), /Calibrate the picture first/); assert.throws(() => mcnamara(pts, undefined as any), /Calibrate the picture first/);
});

test('superimposition lays an older tracing on a newer one at sella along sella to nasion, and reports how far each landmark moved', () => {
  const newer: Record<string, P> = { S: [100, 100], N: [300, 80], A: [310, 200], B: [300, 280], Gn: [290, 330] };
  const turn = (p: P, deg: number, k: number, dx: number, dy: number): P => [p[0] * k * Math.cos(rad(deg)) - p[1] * k * Math.sin(rad(deg)) + dx, p[0] * k * Math.sin(rad(deg)) + p[1] * k * Math.cos(rad(deg)) + dy];
  const older = Object.fromEntries(Object.entries(newer).map(([k, p]) => [k, turn(p, 10, 1, 40, -25)])) as Record<string, P>;
  const same = superimpose(older, newer); assert.equal(same.scale_by, 'sella_nasion_length'); assert.ok(same.moved.every((m: any) => m.moved_px <= 0.2), 'the same face turned and shifted lands exactly on itself');
  const grown = superimpose({ ...older, B: turn([300, 270], 10, 1, 40, -25) }, newer); assert.equal((grown.moved as any[]).find((m) => m.landmark === 'B').moved_px, 10, 'B moved 10 pixels'); assert.ok(grown.moved.filter((m: any) => m.landmark !== 'B').every((m: any) => m.moved_px <= 0.2));
  const coarse = Object.fromEntries(Object.entries(newer).map(([k, p]) => [k, [p[0] / 2, p[1] / 2] as P])), cal = superimpose(coarse, newer, 0.5, 0.25);
  assert.equal(cal.scale_by, 'calibration'); assert.ok(cal.moved.every((m: any) => m.moved_px <= 0.2 && m.moved_mm <= 0.1), 'a picture with pixels twice as large is brought to the same real size');
  assert.throws(() => superimpose({ A: [1, 1] }, newer), /Missing landmarks: S, N/);
});

test('analyses and superimposition through the app: three analyses on one address, two saved tracings compared, never across patients', async () => {
  assert.equal((await api(DOCTOR, 'POST', '/api/ceph/analyse', { analysis: 'downs', points: FACE })).data.rows.length, 4);
  assert.equal((await api(DOCTOR, 'POST', '/api/ceph/analyse', { analysis: 'mcnamara', points: FACE })).status, 400);
  assert.equal((await api(DOCTOR, 'POST', '/api/ceph/analyse', { analysis: 'ricketts', points: FACE })).status, 400);
  const st = (b: P): Record<string, P> => ({ S: [0, 0], N: [100, 0], A: [100 - 60 * Math.cos(rad(82)), 60 * Math.sin(rad(82))], B: b, Go: [10, 80], Gn: [90, 130], U1T: [95, 70], U1A: [90, 50], L1T: [93, 72], L1A: [85, 92] });
  const b = (deg: number): P => [100 - 90 * Math.cos(rad(deg)), 90 * Math.sin(rad(deg))];
  assert.equal(row((await api(DOCTOR, 'POST', '/api/ceph/analyse', { points: st(b(78)) })).data.rows, 'SNB').unit, '°');
  const d1 = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'ceph', title: 'Before treatment', file_id: fileId, data: { points: st(b(76)) } });
  const d2 = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'ceph', title: 'After treatment', file_id: fileId, data: { points: st(b(79)) } });
  const s = await api(DOCTOR, 'POST', '/api/ceph/superimpose', { older_id: d1.data.id, newer_id: d2.data.id }); assert.equal(s.status, 201);
  const snb = s.data.changes.find((c: any) => c.measure === 'SNB'), anb = s.data.changes.find((c: any) => c.measure === 'ANB'); assert.deepEqual([snb.older, snb.newer, snb.change], [76, 79, 3]); assert.equal(anb.change, -3);
  assert.equal(s.data.older.title, 'Before treatment'); assert.ok(s.data.points.B && s.data.moved.find((m: any) => m.landmark === 'B').moved_px > 3);
  const other = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid2, kind: 'ceph', title: 'Other patient', file_id: fileId, data: { points: st(b(78)) } });
  assert.equal((await api(DOCTOR, 'POST', '/api/ceph/superimpose', { older_id: other.data.id, newer_id: d2.data.id })).status, 400, 'two patients are never compared');
  assert.equal((await api(OTHER, 'POST', '/api/ceph/superimpose', { older_id: d1.data.id, newer_id: d2.data.id })).status, 404);
});

test('restoration stage 2: export for the lab is recorded, every design file from the lab is kept as a version, a dentist approves one, and a plain save cannot erase them', async () => {
  const d = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'cad', title: 'Crown 36', file_id: fileId, data: { margin: [[1, 2, 3], [2, 3, 4], [3, 4, 5]], direction: [0, 0, 1], notes: 'Zirconia, A2' } }); assert.equal(d.status, 201);
  const ex = await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/export`); assert.equal(ex.status, 201); assert.equal(ex.data.exports.length, 1); assert.equal(ex.data.prescription.margin_points.length, 3); assert.deepEqual(ex.data.prescription.insertion_direction, [0, 0, 1]); assert.equal(ex.data.prescription.notes, 'Zirconia, A2'); assert.ok(ex.data.prescription.patient_file_no);
  const st = await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/files-study`); assert.ok(st.data.study_id); assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/files-study`)).data.study_id, st.data.study_id, 'the files study is created once');
  const up = async (name: string, type: string, data: Buffer) => (await api(DOCTOR, 'POST', `/api/studies/${st.data.study_id}/files`, undefined, { type, name, data })).data.id;
  const f1 = await up('crown-36-v1.stl', 'model/stl', STL('v1')), f2 = await up('crown-36-v2.stl', 'model/stl', STL('v2')), png = await up('photo.png', 'image/png', PNG);
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/versions`, { file_id: f1, note: 'First proposal' })).data.versions.length, 1);
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/versions`, { file_id: f1 })).status, 400, 'the same file twice is refused');
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/versions`, { file_id: png })).status, 400, 'a picture is not a design file');
  assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/versions`, { file_id: fileId })).status, 400, 'a file from another study is refused');
  const v2 = await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/versions`, { file_id: f2, note: 'Contact tightened' }); assert.deepEqual(v2.data.versions.map((v: any) => [v.version, v.name, v.note, v.approved]), [[1, 'crown-36-v1.stl', 'First proposal', false], [2, 'crown-36-v2.stl', 'Contact tightened', false]]);
  assert.equal((await api(IT, 'POST', `/api/designs/${d.data.id}/versions/2/approve`)).status, 403, 'IT is not a dentist'); assert.equal((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/versions/9/approve`)).status, 404);
  assert.deepEqual((await api(DOCTOR, 'POST', `/api/designs/${d.data.id}/versions/2/approve`)).data.versions.map((v: any) => v.approved), [false, true]);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/designs/${d.data.id}`, { data: { margin: [], notes: 'changed' } })).status, 200);
  const one = (await api(DOCTOR, 'GET', `/api/designs/${d.data.id}`)).data; assert.equal(one.data.versions.length, 2, 'a plain save keeps the versions'); assert.equal(one.data.exports.length, 1); assert.equal(one.data.notes, 'changed'); assert.equal(one.data.versions[1].approved_by, 'Dr. Hany Fathy');
  assert.equal((await api(DOCTOR, 'GET', `/api/files/${f2}`)).status, 200, 'a version can be opened');
  assert.equal((await api(OTHER, 'GET', `/api/designs/${d.data.id}`)).status, 404, 'another clinic cannot see the design'); assert.equal((await api(OTHER, 'GET', `/api/files/${f2}`)).status, 404);
});

test('hub analytics carry the lab, radiology and faculty numbers beside plans, AI, imaging and portal', async () => {
  // each kind of organisation reads its own numbers: the clinic its plans, AI, pictures and portal; the lab, the centre and the faculty theirs
  const h = (await api(IT, 'GET', '/api/analytics/hub')).data;
  for (const k of ['plans', 'ai', 'imaging']) assert.ok(Array.isArray(h[k]), k); assert.ok(typeof h.portal.links === 'number');
  const lab = (await api('it@deltalab.test', 'GET', '/api/analytics/hub')).data.lab; assert.ok(lab.cases >= 36 && lab.delivered >= 1 && lab.on_time <= lab.delivered && lab.remakes >= 1);
  const rad = (await api('it@nilescan.test', 'GET', '/api/analytics/hub')).data.radiology; assert.ok(typeof rad.referrals === 'number' && rad.referrals >= 1 && typeof rad.waiting_report === 'number');
  const fac = (await api('it@nilefaculty.test', 'GET', '/api/analytics/hub')).data.faculty; assert.ok(fac.required >= 1 && fac.done <= fac.required);
});
