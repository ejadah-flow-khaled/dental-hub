/**
 * Tests for the checks of a placed crown (server/src/core/cad4.ts): contacts with the neighbours, the bite, the room for material
 * (thickness) and undercuts, measured by distances on meshes that the tests build themselves, with numbers worked out by hand.
 * The delivered code zip has no 3D samples, so nothing here needs them.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { CHECK_NOTE, MATERIAL_MIN, NO_BITE, Tris, V3, WARN4, checkBite, checkContact, checkCrown, checkThickness, checkUndercut, crownSamples, parseStl, preparedRegion, regionAround, writeStl } from '../core/cad4';

// ---------- meshes built here
/** A flat rectangle split into triangles: corner o, two edge vectors u and v, nu by nv pieces. */
function rect(o: V3, u: V3, v: V3, nu: number, nv: number): number[] {
  const out: number[] = [], at = (i: number, j: number): V3 => [o[0] + (u[0] * i) / nu + (v[0] * j) / nv, o[1] + (u[1] * i) / nu + (v[1] * j) / nv, o[2] + (u[2] * i) / nu + (v[2] * j) / nv];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1); out.push(...a, ...b, ...c, ...a, ...c, ...d); }
  return out;
}
/** An open box (no bottom): x from x0 to x1, y from y0 to y1, z from z0 to z1, every face split in about `step` pieces. */
function cap(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, step: number): number[] {
  const n = (l: number) => Math.max(1, Math.round(l / step)), w = x1 - x0, d = y1 - y0, h = z1 - z0;
  return [...rect([x0, y0, z1], [w, 0, 0], [0, d, 0], n(w), n(d)), ...rect([x0, y0, z0], [w, 0, 0], [0, 0, h], n(w), n(h)), ...rect([x0, y1, z0], [w, 0, 0], [0, 0, h], n(w), n(h)),
    ...rect([x0, y0, z0], [0, d, 0], [0, 0, h], n(d), n(h)), ...rect([x1, y0, z0], [0, d, 0], [0, 0, h], n(d), n(h))];
}
/** A prepared tooth 4 by 3 at the margin (z = 0) widening to 6 by 4 at z = 4.5, with a flat top: nx pieces along x, ny along y, nz up the walls, joined at every corner. */
function frustum(nx: number, ny: number, nz: number): number[] {
  const at = (sx: number, sy: number, f: number): V3 => [sx * (2 + f), sy * (1.5 + 0.5 * f), 4.5 * f], out: number[] = [];
  const side = (a: [number, number], b: [number, number], n: number) => { for (let i = 0; i < n; i++) for (let j = 0; j < nz; j++) {
    const p = (u: number, f: number): V3 => { const lo = at(a[0], a[1], f), hi = at(b[0], b[1], f); return [lo[0] + (hi[0] - lo[0]) * u, lo[1] + (hi[1] - lo[1]) * u, lo[2]]; };
    const A = p(i / n, j / nz), B = p((i + 1) / n, j / nz), C = p((i + 1) / n, (j + 1) / nz), D = p(i / n, (j + 1) / nz); out.push(...A, ...B, ...C, ...A, ...C, ...D); } };
  side([-1, -1], [1, -1], nx); side([1, -1], [1, 1], ny); side([1, 1], [-1, 1], nx); side([-1, 1], [-1, -1], ny);
  return [...out, ...rect([-3, -2, 4.5], [6, 0, 0], [0, 4, 0], nx, ny)];
}
const T = (a: number[]): Tris => Float32Array.from(a);
const near = (got: number | undefined, want: number, tol: number, what: string) => assert.ok(got !== undefined && Math.abs(got - want) <= tol, `${what}: got ${got}, expected ${want}`);
// the crown: 8 wide (x), 6 deep (y), 6 high (z), its biting surface at z = 6; the insertion direction is +z
const CROWN = T(cap(-4, 4, -3, 3, 0, 6, 0.5)), AXIS: V3 = [0, 0, 1];
// the prepared tooth inside it: 6 by 4 by 4.5, so 1.0 of room on every side and 1.5 above (pieces of 0.45, so its corners do not line up with the crown's)
const STUMP = cap(-3, 3, -2, 2, 0, 4.5, 0.45);
// the margin line around the prepared tooth, at z = 0
const MARGIN: V3[] = [[-3.5, -2.5, 0], [0, -2.6, 0], [3.5, -2.5, 0], [3.6, 0, 0], [3.5, 2.5, 0], [0, 2.6, 0], [-3.5, 2.5, 0], [-3.6, 0, 0]];
/** A neighbour: a wall facing the crown at x = at, covering the crown's side. */
const wall = (at: number) => rect([at, -3.5, -0.5], [0, 7, 0], [0, 0, 7], 9, 9);
const scanWith = (...parts: number[][]) => T(parts.flat());

test('crown checks: contacts with the neighbours give the gap or the overlap worked out by hand, and the right verdict', () => {
  const crown = crownSamples(CROWN), lim = { contact_tight: 0.05, contact_open: 0.1 };
  // a gap of 0.2 on one side, an overlap of 0.1 on the other, and 0.05 (touching) in a third scan
  const scan = scanWith(STUMP, wall(4.2), wall(-3.9));
  const right = checkContact(crown, scan, regionAround(scan, [4.2, 0, 3], 5), 1, lim, 0), left = checkContact(crown, scan, regionAround(scan, [-3.9, 0, 3], 5), 1, lim, 1);
  near(right.signed_mm, 0.2, 1e-4, 'gap'); assert.equal(right.verdict, 'open'); near(right.gap_mm, 0.2, 1e-4, 'gap in mm'); assert.equal(right.overlap_mm, 0); near(right.at![0], 4, 1e-6, 'the gap is on the side of the crown that faces the neighbour');
  near(left.signed_mm, -0.1, 1e-4, 'overlap'); assert.equal(left.verdict, 'too_tight'); near(left.overlap_mm, 0.1, 1e-4, 'overlap in mm'); near(left.at![0], -4, 1e-6, 'the overlap is on the other side');
  const touch = scanWith(STUMP, wall(4.05)), t = checkContact(crown, touch, regionAround(touch, [4.05, 0, 3], 5), 1, lim, 0);
  near(t.signed_mm, 0.05, 1e-4, 'touching gap'); assert.equal(t.verdict, 'touching');
  // the same scan in units of 0.1 mm: every number is turned into millimetres
  const deci = checkContact(crown, scan, regionAround(scan, [4.2, 0, 3], 5), 0.1, lim, 0); near(deci.signed_mm, 0.02, 1e-5, 'gap at 0.1 mm per unit'); assert.equal(deci.verdict, 'touching');
  // the region of a click: only what is connected to the clicked part and near it, never the prepared tooth
  const region = regionAround(scan, [4.2, 0, 3], 5); assert.ok(region.length > 0); for (const i of region) assert.ok(Math.abs(scan[i * 9] - 4.2) < 1e-5, 'only the clicked wall');
  assert.deepEqual(regionAround(scan, [40, 0, 3], 5), [], 'a click far from the scan finds nothing');
});

test('crown checks: the bite gives the clearance or the overlap along the insertion direction, and without an opposing scan it says it cannot be checked', () => {
  const crown = crownSamples(CROWN), lim = { bite_high: 0.05, bite_contact: 0.1 };
  // the opposing teeth as a flat surface (pieces that do not line up with the crown's)
  const opposing = (z: number) => T(rect([-5.13, -4.07, z], [10.3, 0, 0], [0, 8.2, 0], 13, 11));
  const free = checkBite(crown, opposing(6.3), AXIS, 1, lim); assert.equal(free.checked, true); near(free.min_clearance_mm, 0.3, 1e-4, 'clearance'); assert.equal(free.verdict, 'no_contact'); assert.ok(free.points_measured! > 20);
  const high = checkBite(crown, opposing(5.8), AXIS, 1, lim); near(high.min_clearance_mm, -0.2, 1e-4, 'the crown hits 0.2 before the other teeth'); assert.equal(high.verdict, 'high'); assert.ok(high.points_high! > 0); assert.ok(high.spots!.length > 0);
  const contact = checkBite(crown, opposing(6.04), AXIS, 1, lim); near(contact.min_clearance_mm, 0.04, 1e-4, 'light contact'); assert.equal(contact.verdict, 'in_contact');
  const none = checkBite(crown, null, AXIS, 1, lim); assert.equal(none.checked, false); assert.equal(none.sentence, NO_BITE);
  const away = checkBite(crown, opposing(60), AXIS, 1, lim); assert.equal(away.checked, true); assert.equal(away.points_measured, 0, 'an opposing jaw far away is not measured as a bite');
});

test('crown checks: the room for material and the undercut on a prepared tooth of known shape', () => {
  const crown = crownSamples(CROWN), scan = scanWith(STUMP, wall(4.2)), prep = preparedRegion(scan, MARGIN, AXIS);
  for (const i of prep) assert.ok(Math.abs(scan[i * 9]) <= 3.0001, 'the prepared region holds the prepared tooth only, not the neighbour');
  assert.equal(prep.length, STUMP.length / 9, 'every triangle of the prepared tooth is inside the margin');
  const th = checkThickness(crown, scan, prep, 1, MATERIAL_MIN.lithium_disilicate.mm); assert.equal(th.checked, true);
  near(th.min_mm, 1.0, 1e-4, 'room on the sides'); assert.equal(th.points_below, 0, '1.0 is enough for 1.0'); assert.equal(th.through, false);
  const top = th.map!.filter((m) => Math.abs(m[2] - 6) < 1e-6 && Math.abs(m[0]) < 2.5 && Math.abs(m[1]) < 1.5); assert.ok(top.length > 0); for (const m of top) near(m[3], 1.5, 1e-4, 'room above the prepared tooth');
  const metal = checkThickness(crown, scan, prep, 1, MATERIAL_MIN.metal_ceramic.mm); assert.ok(metal.points_below! > 0, 'metal ceramic needs more than 1.0 here'); assert.ok(metal.share_below! > 0 && metal.share_below! < 1);
  // a prepared tooth taller than the crown comes through it
  const tall = scanWith(cap(-3, 3, -2, 2, 0, 6.3, 0.45)), thTall = checkThickness(crown, tall, preparedRegion(tall, MARGIN, AXIS), 1, 0.8); near(thTall.min_mm, -0.3, 1e-4, 'the prepared tooth comes 0.3 through the top'); assert.equal(thTall.through, true);
  // a straight prepared tooth has no undercut
  const un = checkUndercut(scan, prep, AXIS); assert.equal(un.checked, true); assert.equal(un.share, 0);
  // a prepared tooth wider at the top than at the margin (walls leaning outwards): every wall is hidden from the insertion direction under the top
  // front and back walls: trapezoids with sides 4 and 6 and a slant height of √(4.5² + 0.5²); left and right: sides 3 and 4, slant √(4.5² + 1²); top 6 × 4
  const walls = 2 * (5 * Math.hypot(4.5, 0.5) + 3.5 * Math.hypot(4.5, 1)), flare = scanWith(frustum(7, 5, 6)), flarePrep = preparedRegion(flare, MARGIN, AXIS), mu = checkUndercut(flare, flarePrep, AXIS);
  assert.equal(flarePrep.length, flare.length / 9); near(mu.share, walls / (walls + 24), 0.001, 'share of the prepared tooth hidden from the insertion direction'); assert.ok(mu.spots!.length > 0);
  // the same file with opposing teeth above it: they are inside the outline seen from above, and are left out because they do not reach down to the margin
  const both = scanWith(STUMP, cap(-3, 3, -2, 2, 7, 9, 0.5)), bothPrep = preparedRegion(both, MARGIN, AXIS); assert.equal(bothPrep.length, STUMP.length / 9, 'opposing teeth in the same file are not part of the prepared tooth');
  assert.equal(checkThickness(crown, scan, [], 1, 1).checked, false); assert.equal(checkUndercut(scan, [], AXIS).warning, WARN4.noPrep);
});

test('crown checks: everything together, the material limits, the unit warning, bad input refused, and STL in and out', () => {
  const scan = scanWith(STUMP, wall(4.2), wall(-3.9)), opposing = T(rect([-5.13, -4.07, 6.3], [10.3, 0, 0], [0, 8.2, 0], 13, 11));
  const r = checkCrown({ crown: CROWN, scan, opposing, margin: MARGIN, axis: AXIS, neighbours: [[4.2, 0, 3], [-3.9, 0, 3]], material: 'zirconia' });
  assert.equal(r.note, CHECK_NOTE); assert.equal(r.method, 'distances'); assert.equal(r.limits.min_thickness, 0.8); assert.match(r.material_source, /3M/);
  assert.deepEqual(r.contacts.map((c) => c.verdict), ['open', 'too_tight']); assert.equal(r.bite.verdict, 'no_contact'); near(r.thickness.min_mm, 1, 1e-4, 'thickness'); assert.equal(r.undercut.share, 0);
  assert.deepEqual(r.checked, { margin_outline: true, contacts: true, bite: true, thickness: true, undercut: true }); assert.deepEqual(r.warnings, []);
  // limits typed on the screen win over the defaults
  const strict = checkCrown({ crown: CROWN, scan, opposing, margin: MARGIN, axis: AXIS, neighbours: [[4.2, 0, 3], null], limits: { contact_open: 0.25, min_thickness: 1.2 } });
  assert.equal(strict.contacts[0].verdict, 'touching'); assert.equal(strict.contacts[1].checked, false); assert.equal(strict.contacts[1].warning, WARN4.noNeighbour); assert.ok(strict.thickness.points_below! > 0);
  // the same scan read as 0.01 mm per unit: the margin is 0.09 mm wide, which cannot be a tooth
  assert.match(checkCrown({ crown: CROWN, scan, margin: MARGIN, axis: AXIS, neighbours: [], mmPerUnit: 0.01 }).warnings.join(' '), /mm wide at this scale/);
  assert.equal(checkCrown({ crown: CROWN, scan, margin: MARGIN, axis: AXIS, neighbours: [] }).bite.sentence, NO_BITE);
  assert.throws(() => checkCrown({ crown: CROWN, scan, margin: MARGIN.slice(0, 2), axis: AXIS, neighbours: [] }), /margin points/);
  assert.throws(() => checkCrown({ crown: CROWN, scan, margin: MARGIN, axis: [0, 0, 0], neighbours: [] }), /insertion direction/);
  assert.throws(() => checkCrown({ crown: CROWN, scan, margin: MARGIN, axis: AXIS, neighbours: [], mmPerUnit: -1 }), /millimetres/);
  // STL: binary in and out give the same triangles; text STL is read too; anything else is refused
  const back = parseStl(writeStl(CROWN)); assert.equal(back.length, CROWN.length); assert.deepEqual([...back.slice(0, 9)], [...CROWN.slice(0, 9)]);
  const ascii = Buffer.from('solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n'); assert.deepEqual([...parseStl(ascii)], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.throws(() => parseStl(Buffer.from('PLY format, not STL')), /not an STL/);
});

// ---------- through the app
const DOCTOR = 'dr.hany@smilepoint.test', RECEPTION = 'reception@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', pid = '';
const jar: Record<string, string> = {};
async function api(who: string, method: string, url: string, body?: any, raw?: { type: string; name: string; data: Buffer }) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')?.split(';')[0] ?? ''; }
  const headers: any = raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name), cookie: jar[who] } : { 'content-type': 'application/json', cookie: jar[who] };
  const r = await fetch(base + url, { method, headers, body: raw ? new Uint8Array(raw.data) : body ? JSON.stringify(body) : undefined });
  const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data };
}
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  const orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  pid = (await tx({ orgId } as any, (q) => q('select id from patients where deleted_at is null order by created_at limit 1')))[0].id;
});
after(async () => { await app.close(); await pool.end(); });

test('crown checks through the app: scans from the patient file, a crown file or a library crown, permissions, the wall, and saving with the design version', async () => {
  const d = await api(DOCTOR, 'POST', '/api/r/designs', { patient_id: pid, kind: 'cad', title: 'Crown check test', data: { margin: MARGIN, direction: AXIS } }); assert.equal(d.status, 201, JSON.stringify(d.data)); const id = d.data.id;
  const st = (await api(DOCTOR, 'POST', `/api/designs/${id}/files-study`)).data.study_id;
  const up = async (name: string, t: Tris) => { const r = await api(DOCTOR, 'POST', `/api/studies/${st}/files`, undefined, { type: 'model/stl', name, data: writeStl(t) }); assert.ok(r.data.id, JSON.stringify(r.data)); return r.data.id as string; };
  const scanId = await up('prepared-jaw.stl', scanWith(STUMP, wall(4.2), wall(-3.9))), oppId = await up('opposing-jaw.stl', T(rect([-5.13, -4.07, 5.8], [10.3, 0, 0], [0, 8.2, 0], 13, 11))), crownId = await up('crown-from-lab.stl', CROWN);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/designs/${id}`, { file_id: scanId })).status, 200);
  const body = { design_id: id, crown_file_id: crownId, neighbours: [[4.2, 0, 3], [-3.9, 0, 3]], opposing_file_id: oppId, material: 'lithium_disilicate', mm_per_unit: 1 };
  const r = await api(DOCTOR, 'POST', '/api/cad/check', body); assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.note, CHECK_NOTE); assert.deepEqual(r.data.contacts.map((c: any) => c.verdict), ['open', 'too_tight']); near(r.data.contacts[0].gap_mm, 0.2, 1e-4, 'gap through the app');
  assert.equal(r.data.bite.verdict, 'high'); near(r.data.bite.min_clearance_mm, -0.2, 1e-4, 'high bite through the app'); near(r.data.thickness.min_mm, 1, 1e-4, 'thickness through the app'); assert.equal(r.data.crown, 'file');
  // a library crown placed by a matrix is read from the crown library on the server
  const lib = await api(DOCTOR, 'POST', '/api/cad/check', { design_id: id, library_tooth: '46', matrix: [8, 0, 0, 0, 0, 6, 0, 0, 0, 0, 6, 0, 0, 0, 0, 1].map((v, i) => (i === 0 || i === 5 || i === 10 ? v / 10 : v)), neighbours: [] }); assert.equal(lib.status, 201, JSON.stringify(lib.data)); assert.equal(lib.data.crown, 'library'); assert.equal(lib.data.bite.sentence, NO_BITE);
  // bad input
  assert.equal((await api(DOCTOR, 'POST', '/api/cad/check', { ...body, crown_file_id: undefined, library_tooth: '46', matrix: [1, 2, 3] })).status, 400);
  assert.equal((await api(DOCTOR, 'POST', '/api/cad/check', { ...body, crown_file_id: undefined, library_tooth: '99', matrix: Array(16).fill(1) })).status, 400);
  assert.equal((await api(DOCTOR, 'POST', '/api/cad/check', { ...body, opposing_file_id: '00000000-0000-4000-8000-000000000000' })).status, 404);
  const png = (await api(DOCTOR, 'POST', `/api/studies/${st}/files`, undefined, { type: 'image/png', name: 'not-a-scan.png', data: Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex') })).data.id;
  if (png) assert.equal((await api(DOCTOR, 'POST', '/api/cad/check', { ...body, opposing_file_id: png })).status, 400, 'only STL scans are read');
  // permissions and the wall
  assert.equal((await api(OTHER, 'POST', '/api/cad/check', body)).status, 404, 'another clinic cannot check our design');
  assert.equal((await api(RECEPTION, 'POST', '/api/cad/check', body)).status, 403, 'reception has no design permission');
  // the result is saved with the design: a new version
  const v0 = (await api(DOCTOR, 'GET', `/api/designs/${id}`)).data.version;
  assert.equal((await api(DOCTOR, 'GET', `/api/designs/${id}`)).data.version, v0, 'checking changes nothing by itself');
  const crown = { tooth: '46', method: 'rules', check: { at: new Date().toISOString(), material: r.data.material, contacts: r.data.contacts, bite: { ...r.data.bite, spots: undefined }, thickness: { ...r.data.thickness, map: undefined }, undercut: { ...r.data.undercut, spots: undefined }, checked: r.data.checked } };
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/designs/${id}`, { data: { margin: MARGIN, direction: AXIS, crown } })).status, 200);
  const one = (await api(DOCTOR, 'GET', `/api/designs/${id}`)).data; assert.equal(one.version, v0 + 1); assert.equal(one.data.crown.check.bite.verdict, 'high'); assert.equal(one.data.crown.check.checked.thickness, true);
  await api(DOCTOR, 'DELETE', `/api/r/designs/${id}`);
});
