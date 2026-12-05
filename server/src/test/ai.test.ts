/** Tests for AI findings: suggestions stay suggestions, only a dentist decides, every decision is logged, and other clinics see nothing. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { guessTooth, validMap } from '../core/toothmap';
import { boneCrest } from '../core/bonelevel';
import { pool, tx } from '../db/db';
import * as fs from 'fs';
import * as path from 'path';
import { MODELS_DIR } from '../modules/ai.controller';

const IT = 'it@smilepoint.test', DOCTOR = 'dr.hany@smilepoint.test', RECEPTION = 'reception@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test';
let app: any, base = '', orgId = '', live: any, locked: any, fileLive = '', fileLocked = '', caries = '';
const jar: Record<string, string> = {};
async function api(who: string, method: string, path: string, body?: any) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie: jar[who] }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()); let data: any = buf.toString(); try { data = JSON.parse(data); } catch { /* not JSON */ }
  return { status: r.status, data, size: buf.length };
}
/** Sends a picture as plain bytes, the way the viewer does for a trained model. */
async function raw(who: string, url: string, headers: Record<string, string>, body: Buffer) {
  await api(who, 'GET', '/api/me'); const r = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/octet-stream', cookie: jar[who], ...headers }, body: new Uint8Array(body) });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ } return { status: r.status, data };
}
const MODEL = { key: 'test-engine', name: 'Test engine', version: '1', kind: 'rule based', licence: 'Own code', runs_on: 'browser', accuracy_note: 'Test only' };
const item = (confidence: number, label = 'Caries') => ({ kind: 'caries', label, x: 0.2, y: 0.3, w: 0.1, h: 0.1, confidence });
/** A picture file for a patient: an existing sample study, or a new empty study with one small file. */
async function fileOf(patientId: string) {
  for (const s of (await api(IT, 'GET', `/api/r/studies?f_patient=${patientId}&f_group=xray&pageSize=50`)).data.rows) { const f = (await api(IT, 'GET', `/api/studies/${s.id}`)).data.files.find((x: any) => /^image\//.test(x.mime)); if (f) return f.id as string; }
  throw new Error('no picture file for this patient');
}
before(async () => {
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id;
  // patients of today with a radiograph: one with an open visit, one without
  const q = (open: boolean) => tx({ orgId } as any, (run) => run(`select p.id as patient_id from patients p where p.org_id = $1 and exists (select 1 from studies s join study_files f on f.study_id = s.id where s.patient_id = p.id and s.deleted_at is null and f.mime like 'image/%')
    and ${open ? '' : 'not'} exists (select 1 from appointments a where a.patient_id = p.id and a.status in ('checked_in','in_progress') and (a.starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date and a.deleted_at is null) limit 1`, [orgId]));
  live = (await q(true))[0]; locked = (await q(false))[0]; assert.ok(live && locked, 'sample data has a patient with a radiograph and an open visit, and one without');
  fileLive = await fileOf(live.patient_id); fileLocked = await fileOf(locked.patient_id);
  caries = (await api(IT, 'GET', '/api/catalog')).data.conditions.find((c: any) => c.name === 'Caries').id;
});
// the test leaves no trace: its findings, its engine entry and the chart condition it created are removed
after(async () => { await tx({ orgId } as any, async (run) => { await run("update tooth_conditions set deleted_at = now() where id in (select tooth_condition_id from findings where model_key = 'test-engine')"); await run("delete from findings where model_key = 'test-engine'"); await run("delete from ai_models where key = 'test-engine'"); }); await app.close(); await pool.end(); });

test('trained models: every known engine says if its file is installed, weights are never handed out, and analysis runs on the server or says plainly that the model is missing', async () => {
  const list: any[] = (await api(DOCTOR, 'GET', '/api/ai/engines')).data; assert.deepEqual(list.map((e) => e.key).sort(), ['oralxrays9-yolo26m', 'pano-findings']);
  for (const e of list) { assert.equal(e.installed, fs.existsSync(path.join(MODELS_DIR, e.file)), `${e.key}: installed flag matches the file`); assert.ok(e.research_only && e.accuracy_note && e.licence && e.not_covered, `${e.key} carries its limits and its licence`); }
  assert.equal(list.find((e) => e.key === 'oralxrays9-yolo26m').threshold, 0.35);
  for (const who of [DOCTOR, VIEWER]) for (const f of ['pano-findings-yolo26m.onnx', 'oralxrays9-yolo26m.onnx', '..%2Fmanifest.json', 'manifest.json']) assert.equal((await api(who, 'GET', `/api/ai/models/${f}`)).status, 404, 'no route hands out model files');
  for (const e of list) {
    const S = e.input, grey = Buffer.alloc(S * S * 3, 114), head = { 'x-size': String(S), 'x-box': `0,${Math.round(S / 4)},${S},${Math.round(S / 2)}` }, url = `/api/files/${fileLive}/analyse?engine=${e.key}`;
    assert.equal((await raw(RECEPTION, url, head, grey)).status, 403, 'reception cannot run analysis');
    const r = await raw(DOCTOR, url, head, grey);
    if (!e.installed) { assert.equal(r.status, 409); assert.ok(String(r.data.message).includes('node scripts/fetch-models.mjs'), 'the answer says how to install the model'); continue; }
    assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 200)); assert.ok(Array.isArray(r.data.items) && typeof r.data.ms === 'number' && r.data.threshold === e.threshold, 'a list of suggestions, the time taken and the threshold used');
    assert.ok(r.data.items.every((i: any) => i.confidence >= e.threshold && i.x >= 0 && i.x + i.w <= 1.0001 && i.y >= 0 && i.y + i.h <= 1.0001), 'boxes are inside the picture and above the threshold');
    assert.equal((await raw(DOCTOR, url, head, grey.subarray(0, 100))).status, 400, 'a cut picture is refused');
    assert.equal((await raw(DOCTOR, url, { ...head, 'x-size': '64' }, Buffer.alloc(64 * 64 * 3))).status, 400, 'a wrong size is refused');
  }
  assert.equal((await raw(DOCTOR, `/api/files/${fileLive}/analyse?engine=nothing`, { 'x-size': '640', 'x-box': '0,0,640,640' }, Buffer.alloc(8))).status, 404);
  const sv: any[] = (await api(DOCTOR, 'GET', '/api/ai/services')).data; assert.ok(sv.some((x) => x.key === 'dentalsegmentator' && x.enabled === false && x.needs_gpu));
  const study = (await api(IT, 'GET', `/api/r/studies?f_patient=${live.patient_id}&f_group=xray&pageSize=1`)).data.rows[0].id, seg = await api(DOCTOR, 'POST', `/api/studies/${study}/segment?engine=dentalsegmentator`);
  assert.equal(seg.status, 501); assert.ok(String(seg.data.message).startsWith('This optional engine is not installed'), 'an optional engine that is not installed says so and breaks nothing');
});

test('a run stores suggestions only: nothing reaches the patient file or the tooth chart', async () => {
  const before = (await api(IT, 'GET', `/api/patients/${live.patient_id}/timeline`)).data.filter((x: any) => x.kind === 'ai_finding').length;
  assert.equal((await api(RECEPTION, 'POST', `/api/files/${fileLive}/findings`, { model: MODEL, items: [item(0.9)] })).status, 403, 'reception cannot run analysis');
  assert.equal((await api(DOCTOR, 'POST', `/api/files/${fileLive}/findings`, { model: MODEL, items: [item(1.4)] })).status, 400, 'confidence above 100% is refused');
  assert.equal((await api(DOCTOR, 'POST', `/api/files/${fileLive}/findings`, { model: { key: 'x' }, items: [] })).status, 400, 'an engine must say its name and version');
  const r = await api(DOCTOR, 'POST', `/api/files/${fileLive}/findings`, { model: MODEL, items: [item(0.91), item(0.31), item(0.6, 'Filling')] }); assert.equal(r.data.stored, 3);
  const list = (await api(DOCTOR, 'GET', `/api/files/${fileLive}/findings`)).data.filter((f: any) => f.model_key === 'test-engine'); assert.equal(list.length, 3); assert.ok(list.every((f: any) => f.status === 'suggested' && !f.reviewed_by));
  assert.equal((await api(IT, 'GET', `/api/patients/${live.patient_id}/timeline`)).data.filter((x: any) => x.kind === 'ai_finding').length, before);
});

test('only a dentist decides; accept, edit and reject are recorded with who and when, and logged', async () => {
  const list = (await api(DOCTOR, 'GET', `/api/files/${fileLive}/findings`)).data.filter((f: any) => f.model_key === 'test-engine'), [a, b, c] = list;
  assert.equal((await api(IT, 'PATCH', `/api/findings/${a.id}`, { action: 'accept' })).status, 403, 'IT staff are not dentists');
  assert.equal((await api(RECEPTION, 'PATCH', `/api/findings/${a.id}`, { action: 'accept' })).status, 403);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/findings/${a.id}`, { action: 'approve' })).status, 400);
  assert.equal((await api(DOCTOR, 'PATCH', `/api/findings/${a.id}`, { action: 'accept', tooth: 99 })).status, 400, 'tooth 99 does not exist');
  const chartBefore = (await api(DOCTOR, 'GET', `/api/patients/${live.patient_id}/chart`)).data.conditions.length;
  const acc = await api(DOCTOR, 'PATCH', `/api/findings/${a.id}`, { action: 'accept', tooth: 36, condition_id: caries }); assert.equal(acc.data.status, 'accepted'); assert.ok(acc.data.tooth_condition_id);
  const chart = (await api(DOCTOR, 'GET', `/api/patients/${live.patient_id}/chart`)).data.conditions; assert.equal(chart.length, chartBefore + 1); assert.ok(chart.some((x: any) => x.id === acc.data.tooth_condition_id && x.tooth === 36 && x.name === 'Caries'));
  assert.equal((await api(DOCTOR, 'PATCH', `/api/findings/${b.id}`, { action: 'edit', label: 'Filling', tooth: 37, note: 'Old amalgam' })).data.status, 'edited');
  assert.equal((await api(DOCTOR, 'PATCH', `/api/findings/${c.id}`, { action: 'reject' })).data.status, 'rejected');
  const after = (await api(DOCTOR, 'GET', `/api/files/${fileLive}/findings`)).data.filter((f: any) => f.model_key === 'test-engine');
  assert.deepEqual(after.map((f: any) => f.status).sort(), ['accepted', 'edited', 'rejected']); assert.ok(after.every((f: any) => f.reviewed_by && f.reviewed_at)); assert.equal(after.find((f: any) => f.id === b.id).label, 'Filling');
  const tl = (await api(IT, 'GET', `/api/patients/${live.patient_id}/timeline`)).data.filter((x: any) => x.kind === 'ai_finding'); assert.ok(tl.some((x: any) => x.id === a.id) && tl.some((x: any) => x.id === b.id) && !tl.some((x: any) => x.id === c.id), 'the patient file shows confirmed findings only');
  const log = (await api(IT, 'GET', '/api/logs/audit?pageSize=40')).data.rows.filter((r: any) => [a.id, b.id, c.id].includes(r.entity_id)); assert.equal(log.length, 3, 'three decisions in the audit log');
});

test('running again replaces only the suggestions nobody reviewed', async () => {
  await api(DOCTOR, 'POST', `/api/files/${fileLive}/findings`, { model: MODEL, items: [item(0.4), item(0.45)] }); await api(DOCTOR, 'POST', `/api/files/${fileLive}/findings`, { model: MODEL, items: [item(0.5)] });
  const s = (await api(DOCTOR, 'GET', `/api/files/${fileLive}/findings`)).data.filter((f: any) => f.model_key === 'test-engine').map((f: any) => f.status).sort(); assert.deepEqual(s, ['accepted', 'edited', 'rejected', 'suggested']);
});

test('sending a finding to the tooth chart follows the visit rule, and a failed accept changes nothing', async () => {
  await api(DOCTOR, 'POST', `/api/files/${fileLocked}/findings`, { model: MODEL, items: [item(0.8)] });
  const [f] = (await api(DOCTOR, 'GET', `/api/files/${fileLocked}/findings`)).data.filter((x: any) => x.model_key === 'test-engine');
  assert.equal((await api(DOCTOR, 'PATCH', `/api/findings/${f.id}`, { action: 'accept', tooth: 11, condition_id: caries })).status, 403, 'no open visit today');
  assert.equal((await api(DOCTOR, 'PATCH', `/api/findings/${f.id}`, { action: 'accept', condition_id: caries })).status, 400, 'a tooth number is needed for the chart');
  assert.equal((await api(DOCTOR, 'GET', `/api/files/${fileLocked}/findings`)).data.find((x: any) => x.id === f.id).status, 'suggested');
  assert.equal((await api(DOCTOR, 'PATCH', `/api/findings/${f.id}`, { action: 'accept', tooth: 11 })).data.status, 'accepted', 'confirming without touching the chart is allowed');
});

test('another clinic sees no findings, and the quality page counts decisions per engine', async () => {
  const other = await api(OTHER, 'GET', `/api/files/${fileLive}/findings`); assert.ok(other.status === 200 && other.data.length === 0);
  const [f] = (await api(DOCTOR, 'GET', `/api/files/${fileLive}/findings`)).data; assert.equal((await api(OTHER, 'PATCH', `/api/findings/${f.id}`, { action: 'reject' })).status, 403);
  const q = (await api(DOCTOR, 'GET', '/api/ai/quality')).data, d = q.decisions.find((x: any) => x.model_key === 'test-engine'); assert.ok(d.accepted >= 2 && d.edited === 1 && d.rejected === 1 && d.waiting === 1); assert.ok(q.models.some((m: any) => m.key === 'test-engine'));
});

test('a user can change their own password, with the old one and a strong new one', async () => {
  const who = 'dr.salma@smilepoint.test';
  assert.equal((await api(who, 'POST', '/api/auth/password', { current: 'wrong', next: 'Better@2027' })).status, 400);
  assert.equal((await api(who, 'POST', '/api/auth/password', { current: 'Demo@2026', next: 'short' })).status, 400);
  assert.equal((await api(who, 'POST', '/api/auth/password', { current: 'Demo@2026', next: 'Better@2027' })).status, 201);
  const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Better@2027' }) }); assert.equal(r.status, 201);
  assert.equal((await api(who, 'POST', '/api/auth/password', { current: 'Better@2027', next: 'Demo@2026' })).status, 201);
});

test('fields added from the spec are saved: lead deal size, score, tags and stage history; visit note symptoms, tests and measurements', async () => {
  const l = await api(IT, 'POST', '/api/r/leads', { name: 'عميل اختبار الحقول', phone: '+201000000777', source: 'Facebook', interest: 'Veneers', deal_size: 45000, score: 4, tags: ['vip', 'veneers'] }); assert.equal(l.status, 201);
  assert.equal((await api(IT, 'PATCH', `/api/r/leads/${l.data.id}`, { score: 9 })).status, 400, 'score is 1 to 5');
  assert.equal((await api(IT, 'PATCH', `/api/r/leads/${l.data.id}`, { phone: '01000000777' })).status, 400, 'phone needs the country code');
  assert.equal((await api(IT, 'PATCH', `/api/r/leads/${l.data.id}`, { stage: 'contacted' })).status, 200);
  const d = (await api(IT, 'GET', `/api/leads/${l.data.id}`)).data; assert.equal(Number(d.deal_size), 45000); assert.equal(d.score, 4); assert.deepEqual(d.tags, ['vip', 'veneers']);
  const acts = (await api(IT, 'GET', `/api/leads/${l.data.id}`)).data.activities ?? (await api(IT, 'GET', `/api/leads/${l.data.id}/activities`)).data; assert.ok(JSON.stringify(acts).includes('Stage: new to contacted'), 'the stage change is in the lead history');
  await api(IT, 'DELETE', `/api/r/leads/${l.data.id}`);
  const e = await api(DOCTOR, 'POST', '/api/r/encounters', { patient_id: live.patient_id, complaint: 'Pain lower left', symptoms: 'Pain on biting', tests_ordered: 'Panoramic', test_results: 'See X-rays', measurements: 'BP 120/80' }); assert.equal(e.status, 201);
  const row = (await api(DOCTOR, 'GET', `/api/r/encounters?f_patient=${live.patient_id}&pageSize=50`)).data.rows.find((r: any) => r.id === e.data.id); assert.equal(row.symptoms, 'Pain on biting'); assert.equal(row.measurements, 'BP 120/80');
  await api(DOCTOR, 'DELETE', `/api/r/encounters/${e.data.id}`);
  // a dictated note keeps what the speech model wrote, exactly as written, and nobody can change it afterwards
  const heard = 'الشكوى المريض بيشتكي من ألم في الدرس 36', meta = { model: 'Whisper small', language: 'ar', corrections: [{ from: 'الدرس', to: 'الضرس', why: 'context' }] };
  const dn = await api(DOCTOR, 'POST', '/api/r/encounters', { patient_id: live.patient_id, complaint: 'المريض بيشتكي من ألم في الضرس 36', dictation_original: heard, dictation_meta: meta }); assert.equal(dn.status, 201, JSON.stringify(dn.data));
  const read = async () => (await api(DOCTOR, 'GET', `/api/r/encounters?f_patient=${live.patient_id}&pageSize=50`)).data.rows.find((r: any) => r.id === dn.data.id);
  let saved = await read(); assert.equal(saved.dictation_original, heard); assert.deepEqual(saved.dictation_meta, meta); assert.equal(saved.complaint, 'المريض بيشتكي من ألم في الضرس 36');
  assert.equal((await api(DOCTOR, 'PATCH', `/api/r/encounters/${dn.data.id}`, { complaint: 'edited by the dentist', dictation_original: 'rewritten', dictation_meta: {} })).status, 200);
  saved = await read(); assert.equal(saved.complaint, 'edited by the dentist', 'the note itself can be edited'); assert.equal(saved.dictation_original, heard, 'the model\'s own text stays as it was'); assert.deepEqual(saved.dictation_meta, meta);
  await api(DOCTOR, 'DELETE', `/api/r/encounters/${dn.data.id}`);
});

test('tooth numbering guide: three marks give an estimated tooth number by geometry, only a dentist sets it, and suggestions carry the estimate without it becoming the confirmed tooth', async () => {
  const map = { right: [0.2, 0.5], mid: [0.5, 0.5], left: [0.8, 0.5] } as any;
  assert.deepEqual([guessTooth(map, 0.49, 0.4), guessTooth(map, 0.51, 0.4), guessTooth(map, 0.51, 0.6), guessTooth(map, 0.49, 0.6)], [11, 21, 31, 41], 'the four central incisors sit around the midline');
  assert.equal(guessTooth(map, 0.21, 0.4), 18); assert.equal(guessTooth({ ...map, last: { q1: 7 } }, 0.21, 0.4), 17, 'when the last tooth is a second molar the row ends at 17');
  assert.equal(guessTooth(map, 0.79, 0.6), 38); assert.equal(guessTooth(map, 0.05, 0.4), null, 'a point outside the tooth row gets no number');
  const order = [0.48, 0.44, 0.40, 0.36, 0.32, 0.27, 0.23].map((x) => guessTooth(map, x, 0.4)); assert.deepEqual(order, [...order].sort((a, b) => a! - b!), 'numbers rise from the midline to the back');
  assert.equal(validMap({ right: [0.2, 0.5], mid: [0.5, 0.5], left: [0.4, 0.5] }), false, 'both ends on the same side of the midline is refused');
  await api(DOCTOR, 'POST', `/api/files/${fileLocked}/findings`, { model: MODEL, items: [{ kind: 'caries', label: 'Caries', x: 0.46, y: 0.3, w: 0.04, h: 0.1, confidence: 0.7 }] });
  assert.equal((await api(IT, 'POST', `/api/files/${fileLocked}/tooth-map`, map)).status, 403, 'IT is not a dentist');
  assert.equal((await api(DOCTOR, 'POST', `/api/files/${fileLocked}/tooth-map`, { right: [0.2, 0.5] })).status, 400);
  const saved = await api(DOCTOR, 'POST', `/api/files/${fileLocked}/tooth-map`, map); assert.equal(saved.status, 201); assert.ok(saved.data.estimated >= 1);
  const rows = (await api(DOCTOR, 'GET', `/api/files/${fileLocked}/findings`)).data, f = rows.find((x: any) => x.model_key === 'test-engine' && x.status === 'suggested');
  assert.equal(f.data.tooth_guess, 11); assert.equal(f.tooth, null, 'the estimate is not written as the confirmed tooth'); assert.equal(rows.filter((x: any) => x.kind === 'tooth_map').length, 1);
  assert.ok(!(await api(DOCTOR, 'GET', `/api/patients/${locked.patient_id}/timeline`)).data.some((x: any) => x.title === 'Tooth numbering guide'), 'the guide is not shown as a clinical finding');
  await tx({ orgId } as any, (run) => run(`delete from findings where file_id = $1 and kind = 'tooth_map'`, [fileLocked]));
});

test('bone level on a line: the bone edge is found where the profile climbs from dark to bright, with a capped confidence, and a flat line is refused honestly', async () => {
  const line = (darkShare: number, noise = 0) => Array.from({ length: 200 }, (_, i) => (i < 200 * darkShare ? 40 : 150) + (noise ? ((i * 37) % 11) - 5 : 0));
  const healthy = boneCrest(line(0.08)); assert.ok(healthy.percent! >= 6 && healthy.percent! <= 10, `healthy gave ${healthy.percent}`); assert.ok(healthy.stage!.startsWith('Stage I range'));
  const moderate = boneCrest(line(0.25, 1)); assert.ok(Math.abs(moderate.percent! - 25) <= 3); assert.ok(moderate.stage!.startsWith('Stage II'));
  const severe = boneCrest(line(0.5, 1)); assert.ok(Math.abs(severe.percent! - 50) <= 3); assert.ok(severe.stage!.startsWith('Stage III')); assert.ok(severe.confidence <= 0.75 && severe.confidence >= 0.25, 'a rule never claims more than 75%');
  const flat = boneCrest(Array.from({ length: 200 }, () => 120)); assert.equal(flat.crest, null); assert.ok(flat.reason!.includes('by hand'));
  // a short bright speck inside the dark part (calculus, a root edge) must not be taken for the bone edge
  const speck = line(0.4); for (let i = 20; i < 26; i++) speck[i] = 200; assert.ok(Math.abs(boneCrest(speck).percent! - 40) <= 3);
  assert.throws(() => boneCrest([1, 2, 3]), /too short/);
  const r = await api(DOCTOR, 'POST', '/api/ai/bone-level', { profile: line(0.3) }); assert.equal(r.status, 201); assert.ok(Math.abs(r.data.percent - 30) <= 3);
  assert.equal((await api(RECEPTION, 'POST', '/api/ai/bone-level', { profile: line(0.3) })).status, 403); assert.equal((await api(DOCTOR, 'POST', '/api/ai/bone-level', { profile: [1, 2] })).status, 400);
});
