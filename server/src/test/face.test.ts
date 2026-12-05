/** Tests for the face landmark step of the smile design tool: the model runs on this server, finds the points on a sample portrait, says so plainly when there is no face, and respects permissions. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool } from '../db/db';
import * as fs from 'fs';
import * as path from 'path';
import * as jpeg from 'jpeg-js';

const DOCTOR = 'dr.hany@smilepoint.test', IT = 'it@smilepoint.test', VIEWER = 'viewer@smilepoint.test', ACCOUNTS = 'accounts@smilepoint.test';
const PHOTO = path.resolve(__dirname, '..', '..', 'sample-media', 'photos', 'portrait-astronaut.jpg'), URL = '/api/ai/face-landmarks';
let app: any, base = '';
const jar: Record<string, string> = {};
async function cookie(who: string) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  return jar[who];
}
async function get(who: string, url: string) { const r = await fetch(base + url, { headers: { cookie: await cookie(who) } }); return { status: r.status, data: await r.json().catch(() => null) as any }; }
/** Sends a picture as plain RGB bytes, the way the smile design tool does. */
async function send(who: string | null, w: number, h: number, rgb: Uint8Array) {
  const r = await fetch(base + URL, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-width': String(w), 'x-height': String(h), ...(who ? { cookie: await cookie(who) } : {}) }, body: new Uint8Array(rgb) });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ } return { status: r.status, data };
}
/** The sample portrait as RGB bytes. */
function portrait() { const p = jpeg.decode(fs.readFileSync(PHOTO), { useTArray: true, formatAsRGBA: false }); return { w: p.width, h: p.height, rgb: new Uint8Array(p.data) }; }
/** Every second pixel of a picture: the same picture at half the size. */
function half(p: { w: number; h: number; rgb: Uint8Array }) { const w = p.w >> 1, h = p.h >> 1, o = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) o[(y * w + x) * 3 + c] = p.rgb[(y * 2 * p.w + x * 2) * 3 + c]; return { w, h, rgb: o }; }

/**
 * Where the points are on the sample portrait, read by eye on an enlarged copy of the picture with a pixel grid on it
 * (512 by 512 pixels): pupil on the left of the picture at about (203, 102), pupil on the right at about (245, 103),
 * mouth corner on the left at about (203, 140), mouth corner on the right at about (247, 141). Given here as fractions of the picture.
 */
const SEEN = { pupil_left: [0.396, 0.199], pupil_right: [0.479, 0.201], mouth_left: [0.396, 0.273], mouth_right: [0.482, 0.275] } as const, CLOSE = 0.025;
function checkFace(d: any, label: string) {
  assert.equal(d.found, true, `${label}: a face is found`);
  const P = d.points, mid = (P.pupil_left.x + P.pupil_right.x) / 2;
  for (const [k, [x, y]] of Object.entries(SEEN)) { assert.ok(Math.abs(P[k].x - x) <= CLOSE && Math.abs(P[k].y - y) <= CLOSE, `${label}: ${k} is at (${P[k].x}, ${P[k].y}), expected about (${x}, ${y})`); }
  assert.ok(P.pupil_left.x < mid && P.pupil_right.x > mid, 'one pupil on each side of the midline');
  assert.ok(Math.abs(P.pupil_left.y - P.pupil_right.y) < 0.03, 'the pupils are at about the same height');
  assert.ok(P.mouth_left.y > P.pupil_left.y + 0.04 && P.mouth_right.y > P.pupil_right.y + 0.04, 'the mouth corners are below the eyes');
  assert.ok(P.mouth_left.x < mid && P.mouth_right.x > mid, 'one mouth corner on each side of the midline');
  // the midline points run down the face in order and stay near the middle between the pupils
  const down = [P.between_eyes, P.nose_tip, P.upper_lip, P.chin]; for (let i = 1; i < down.length; i++) assert.ok(down[i].y > down[i - 1].y, 'midline points go from the eyes down to the chin');
  for (const q of down) assert.ok(Math.abs(q.x - mid) < 0.04, 'midline points are near the middle of the face');
  assert.ok(P.between_eyes.y < P.nose_tip.y && Math.abs(P.between_eyes.y - P.pupil_left.y) < 0.03, 'the point between the eyes is at eye height');
  // lip lines: a few points each, left to right, between the mouth corners, the upper one above the lower one
  for (const l of [d.upper_lip_line, d.lower_lip_line]) { assert.ok(l.length >= 3 && l.length <= 9); for (let i = 1; i < l.length; i++) assert.ok(l[i].x > l[i - 1].x, 'lip line points go from left to right'); assert.ok(l[0].x >= P.mouth_left.x - 0.02 && l[l.length - 1].x <= P.mouth_right.x + 0.02); }
  const midOf = (l: any[]) => l[Math.floor(l.length / 2)].y; assert.ok(midOf(d.upper_lip_line) <= midOf(d.lower_lip_line), 'the upper lip line is not below the lower lip line'); assert.ok(midOf(d.lower_lip_line) - midOf(d.upper_lip_line) > 0.005, 'the mouth is open in a smile on this picture, so the two lip lines are apart');
  assert.ok(d.confidence > 0.5 && d.confidence <= 1, 'a confidence between 0 and 1');
  for (const q of [...Object.values(P) as any[], ...d.upper_lip_line, ...d.lower_lip_line]) assert.ok(q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1, 'every point is a fraction of the picture');
}

before(async () => { app = await createApp(); await app.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; });
after(async () => { await app.close(); await pool.end(); });

test('face landmarks: the model on this server finds the pupils, mouth corners, midline points and lip lines on the sample portrait', async () => {
  const info = await get(DOCTOR, URL); assert.equal(info.status, 200); assert.equal(info.data.installed, true); assert.equal(info.data.max_side, 640);
  assert.match(info.data.model.version, /^\d+\.\d+\.\d+$/); assert.match(info.data.model.licence, /MIT/); assert.match(info.data.model.name, /68 point/); assert.match(info.data.model.runs_on, /server/);
  const p = portrait(); assert.equal(p.w, 512); assert.equal(p.h, 512);
  const r = await send(DOCTOR, p.w, p.h, p.rgb); assert.equal(r.status, 200); checkFace(r.data, 'full size');
  assert.deepEqual(r.data.model, info.data.model, 'the answer names the model, its version and its licence'); assert.ok(r.data.ms > 0 && r.data.ms < 60000, 'the time taken is given'); assert.match(r.data.note, /Check and drag/);
  // the same picture at half the size gives the same places, because the points are fractions of the picture
  const s = half(p), r2 = await send(DOCTOR, s.w, s.h, s.rgb); assert.equal(r2.status, 200); checkFace(r2.data, 'half size');
});

test('face landmarks: a picture with no face gives a plain answer, bad input is refused, and permissions hold', async () => {
  const grey = new Uint8Array(320 * 240 * 3).fill(128), r = await send(DOCTOR, 320, 240, grey);
  assert.equal(r.status, 200, 'no face is an answer, not an error'); assert.equal(r.data.found, false); assert.match(r.data.message, /No face was found/); assert.equal(r.data.points, undefined); assert.match(r.data.model.licence, /MIT/);
  assert.equal((await send(null, 320, 240, grey)).status, 401, 'not signed in');
  for (const who of [ACCOUNTS, VIEWER]) { assert.equal((await send(who, 320, 240, grey)).status, 403, 'a user without the designs permission cannot use it'); assert.equal((await get(who, URL)).status, 403); }
  assert.equal((await get(IT, URL)).status, 200, 'the designs permission is what opens it');
  assert.equal((await send(DOCTOR, 320, 200, grey)).status, 400, 'the bytes must match the stated size');
  assert.equal((await send(DOCTOR, 800, 100, new Uint8Array(800 * 100 * 3))).status, 400, 'at most 640 pixels a side');
  assert.equal((await send(DOCTOR, 16, 16, new Uint8Array(16 * 16 * 3))).status, 400, 'too small to hold a face');
});

test('face landmarks: without the model package the answer is one clear sentence and the smile tool keeps working by hand', async () => {
  process.env.DH_FACE_MODEL = 'off';
  try {
    const info = await get(DOCTOR, URL); assert.equal(info.status, 200); assert.equal(info.data.installed, false);
    const r = await send(DOCTOR, 320, 240, new Uint8Array(320 * 240 * 3).fill(128)); assert.equal(r.status, 503); assert.match(r.data.message, /not installed/); assert.match(r.data.message, /by hand/);
  } finally { delete process.env.DH_FACE_MODEL; }
  assert.equal((await get(DOCTOR, URL)).data.installed, true);
});

test('face landmarks: the sample portrait is in the Gallery of one sample patient, marked as not a patient', async () => {
  const c = await pool.connect();
  try {
    const org = (await c.query("select id from organisations where name like 'Smile%'")).rows[0].id;
    await c.query('begin'); await c.query(`select set_config('app.org_id', $1, true)`, [org]);
    const rows = (await c.query(`select s.kind, s.note, f.mime, f.size from studies s join study_files f on f.study_id = s.id where s.title = $1`, ['Sample portrait for the smile design tool (NASA, public domain, not a patient)'])).rows; await c.query('rollback');
    assert.equal(rows.length, 1, 'one study, for one patient'); assert.equal(rows[0].kind, 'photo'); assert.equal(rows[0].mime, 'image/jpeg'); assert.equal(Number(rows[0].size), fs.statSync(PHOTO).size); assert.match(rows[0].note, /NASA/); assert.match(rows[0].note, /public domain/i);
  } finally { c.release(); }
});
