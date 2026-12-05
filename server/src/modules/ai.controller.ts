import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpException, NotFoundException, Param, Patch, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { boneCrest } from '../core/bonelevel';
import { guessTooth, validMap } from '../core/toothmap';
import { Request } from 'express';
import { existsSync, readFileSync, statSync } from 'fs';
import * as os from 'os';
import { join } from 'path';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit } from '../core/auth';
import { requireOpenVisit } from './clinical.controller';
import { FILES_DIR, storeFile } from './records.controller';

/** Trained model files live here, beside the server. Deleting a file here removes that engine from the app; nothing else breaks. */
export const MODELS_DIR = join(__dirname, '../../models');
const manifest = (): any => { try { return JSON.parse(readFileSync(join(MODELS_DIR, 'manifest.json'), 'utf8')); } catch { return {}; } };
/** Every engine named in the manifest, with whether its weight file is really on this server. Weights are never in the repository: scripts/fetch-models.mjs puts them here. */
const engines = (): any[] => ((manifest().engines ?? []) as any[]).filter((e) => e && typeof e.key === 'string' && /^[\w.-]+\.onnx$/.test(String(e.file))).map((e) => { const f = join(MODELS_DIR, e.file), installed = existsSync(f); return { ...e, installed, size: installed ? statSync(f).size : 0 }; });
/** Optional engines that run as a local Python service on this same server (CBCT segmentation). Off until someone installs them. */
const services = (): any[] => ((manifest().services ?? []) as any[]).filter((x) => x && typeof x.key === 'string');

// ---------- the detector runs here, inside the server, on the processor. Nothing is sent outside and no other program is opened.
let ort: any = null;
const sessions = new Map<string, Promise<any>>(); let queue: Promise<any> = Promise.resolve();
function runtime() {
  if (ort) return ort;
  try { ort = require('onnxruntime-node'); return ort; }   // eslint-disable-line @typescript-eslint/no-require-imports
  catch (e: any) { throw new ServiceUnavailableException(`The analysis engine could not start on this server (${String(e?.message ?? e).slice(0, 120)}). The rule engine and your own measurements still work.`); }
}
function session(e: any): Promise<any> {
  if (!sessions.has(e.key)) { const p = runtime().InferenceSession.create(join(MODELS_DIR, e.file), { intraOpNumThreads: Math.max(1, os.cpus().length), graphOptimizationLevel: 'all' }); p.catch(() => sessions.delete(e.key)); sessions.set(e.key, p); }
  return sessions.get(e.key)!;
}
const iou = (a: number[], b: number[]) => { const i = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])); return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i + 1e-9); };
/**
 * Turns the raw answer of a detection model into boxes (in pixels of the square input picture). Two answer shapes are understood, told apart by the shape itself:
 *  - rows of 6 numbers (left, top, right, bottom, confidence, class): the model already removed duplicate boxes;
 *  - 4 + C numbers per candidate (centre x, centre y, width, height, then one score per class): duplicates are removed here,
 *    keeping the strongest box of a class and dropping same class boxes that overlap it by more than 70%.
 * The same rules are in scripts/ai-proof.py.
 */
export function decodeDetections(d: ArrayLike<number>, dims: readonly number[], threshold: number): { p: number; c: number; b: number[] }[] {
  const [a, b] = dims.length === 3 ? [dims[1], dims[2]] : [dims[0], dims[1]], cand: { p: number; c: number; b: number[] }[] = [];
  if (b === 6 && a !== 6) { for (let i = 0; i < a; i++) { const p = d[i * 6 + 4]; if (p >= threshold) cand.push({ p, c: Math.round(d[i * 6 + 5]), b: [d[i * 6], d[i * 6 + 1], d[i * 6 + 2], d[i * 6 + 3]] }); } return cand.sort((x, y) => y.p - x.p); }
  const N = b, C = a - 4;
  for (let i = 0; i < N; i++) { let c = 0, p = 0; for (let j = 0; j < C; j++) { const v = d[(4 + j) * N + i]; if (v > p) { p = v; c = j; } } if (p < threshold) continue; const cx = d[i], cy = d[N + i], w = d[2 * N + i], h = d[3 * N + i]; cand.push({ p, c, b: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2] }); }
  cand.sort((x, y) => y.p - x.p); const keep: typeof cand = [];
  for (const k of cand) if (!keep.some((x) => x.c === k.c && iou(x.b, k.b) > 0.7)) keep.push(k);
  return keep;
}
type Q = (sql: string, params?: any[]) => Promise<any[]>;
/** Stores the suggestions of one run. Suggestions of the same engine that nobody reviewed yet are replaced; reviewed ones are kept. */
async function storeRun(q: Q, a: Auth, f: any, fileId: string, m: any, items: any[]) {
  await q(`insert into ai_models(org_id, key, name, version, kind, licence, source, runs_on, accuracy_note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (org_id, key, version) do nothing`,
    [a.orgId, m.key, m.name, m.version, m.kind ?? 'rule based', m.licence ?? 'unknown', m.source ?? null, m.runs_on ?? 'browser', m.accuracy_note ?? 'Accuracy not measured']);
  await q(`update findings set deleted_at = now() where file_id = $1 and model_key = $2 and status = 'suggested' and deleted_at is null`, [fileId, m.key]);
  for (const i of items) await q(`insert into findings(org_id, branch_id, patient_id, study_id, file_id, model_key, model_version, kind, label, x, y, w, h, confidence, created_by, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [a.orgId, f.branch_id, f.patient_id, f.study_id, fileId, m.key, m.version, String(i.kind).slice(0, 60), String(i.label).slice(0, 120), i.x, i.y, i.w, i.h, i.confidence, a.userId, i.note ? String(i.note).slice(0, 200) : null]);
  await applyToothGuide(q, fileId);
  await audit(q, a, 'create', 'ai_run', fileId, `${m.key} ${m.version}: ${items.length} suggestions`);
}
/** Writes an estimated tooth number on every unreviewed suggestion of a file that has a tooth numbering guide. The estimate is kept apart from the confirmed tooth. */
async function applyToothGuide(q: Q, fileId: string) {
  const [g] = await q(`select data from findings where file_id = $1 and kind = 'tooth_map' and deleted_at is null order by created_at desc limit 1`, [fileId]); if (!g || !validMap(g.data)) return 0;
  const rows = await q(`select id, x, y, w, h from findings where file_id = $1 and deleted_at is null and status = 'suggested' and tooth is null`, [fileId]); let n = 0;
  for (const r of rows) { const tooth = guessTooth(g.data, Number(r.x) + Number(r.w) / 2, Number(r.y) + Number(r.h) / 2); await q(`update findings set data = coalesce(data, '{}'::jsonb) || jsonb_build_object('tooth_guess', $2::int) where id = $1`, [r.id, tooth]); if (tooth) n++; }
  return n;
}
const FILE_SQL = 'select f.id, f.study_id, s.patient_id, s.branch_id, s.kind as study_kind from study_files f join studies s on s.id = f.study_id where f.id = $1 and f.deleted_at is null and s.deleted_at is null';
const num = (v: any) => Number(v), frac = (v: any) => Number.isFinite(num(v)) && num(v) >= 0 && num(v) <= 1;

/**
 * AI findings on radiographs.
 * The analysis itself runs in the browser, on the clinic's own computer. This module stores what an engine suggested and what the dentist decided.
 * Rule: a finding is only a suggestion. Nothing reaches the patient record or the tooth chart until a dentist accepts it. Every decision is logged.
 */
@Controller('api')
export class AiController {
  /** The trained engines this product knows, each marked installed or not. The rule based engine is built into the web app and needs no file. */
  @Perm('imaging.view') @Get('ai/engines')
  engines() { return engines(); }
  @Perm('imaging.view') @Get('files/:id/findings')
  list(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, (q) => q(`select f.id, f.kind, f.label, f.tooth, f.x, f.y, f.w, f.h, f.confidence, f.status, f.note, f.data, f.model_key, f.model_version, f.reviewed_at, f.tooth_condition_id, u.name as reviewed_by
      from findings f left join users u on u.id = f.reviewed_by where f.file_id = $1 and f.deleted_at is null order by f.y, f.x`, [id]));
  }
  /** Stores the suggestions of one run. Suggestions of the same engine that nobody reviewed yet are replaced; reviewed ones are kept. */
  @Perm('ai.run') @Post('files/:id/findings')
  run(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const m = b.model ?? {}, items: any[] = Array.isArray(b.items) ? b.items.slice(0, 60) : [];
    if (!m.key || !m.version || !m.name) throw new BadRequestException('The analysis engine must say its name and version');
    for (const i of items) if (!i.kind || !i.label || ![i.x, i.y, i.w, i.h, i.confidence].every(frac)) throw new BadRequestException('A finding needs a kind, a place on the picture and a confidence between 0 and 1');
    return tx(a, async (q) => {
      const [f] = await q(FILE_SQL, [id]);
      if (!f) throw new NotFoundException(); if (!allowedBranch(a, f.branch_id)) throw new ForbiddenException('No access to this branch');
      await storeRun(q, a, f, id, m, items);
      return { stored: items.length };
    });
  }
  /**
   * Runs a trained model on a picture, here on the server, and stores what it found as suggestions.
   * The viewer sends the picture it is showing as plain RGB bytes, already fitted into the square the model expects (grey padding around it).
   * Headers: x-size = side of the square; x-box = "left,top,width,height" of the real picture inside that square.
   */
  @Perm('ai.run') @Post('files/:id/analyse')
  async analyse(@CurrentAuth() a: Auth, @Param('id') id: string, @Query('engine') key: string, @Req() req: Request) {
    const e = engines().find((x) => x.key === key); if (!e) throw new NotFoundException('Unknown analysis engine');
    const f = (await tx(a, (q) => q(FILE_SQL, [id])))[0]; if (!f) throw new NotFoundException(); if (!allowedBranch(a, f.branch_id)) throw new ForbiddenException('No access to this branch');
    if (!e.installed) throw new ConflictException('This model is not installed on the server. Run: node scripts/fetch-models.mjs');
    const S = Number(req.headers['x-size']), box = String(req.headers['x-box'] ?? '').split(',').map(Number), body = req.body as Buffer;
    if (S !== Number(e.input)) throw new BadRequestException(`This engine needs a square picture of ${e.input} pixels`);
    if (!Buffer.isBuffer(body) || body.length !== S * S * 3) throw new BadRequestException('The picture did not arrive whole. Try again');
    const [ox, oy, dw, dh] = box; if (box.length !== 4 || !box.every(Number.isFinite) || dw < 8 || dh < 8 || ox < 0 || oy < 0 || ox + dw > S + 1 || oy + dh > S + 1) throw new BadRequestException('The place of the picture inside the square is missing');
    const rt = runtime(), n = S * S, t = new Float32Array(3 * n); for (let i = 0; i < n; i++) { t[i] = body[i * 3] / 255; t[n + i] = body[i * 3 + 1] / 255; t[2 * n + i] = body[i * 3 + 2] / 255; }
    // one analysis at a time: two at once would only make both slower on a clinic computer
    const job = queue.then(async () => { const s = await session(e), t0 = Date.now(), out = await s.run({ [s.inputNames[0]]: new rt.Tensor('float32', t, [1, 3, S, S]) }), o = out[s.outputNames[0]]; return { ms: Date.now() - t0, boxes: decodeDetections(o.data as Float32Array, o.dims, Number(e.threshold ?? 0.25)) }; });
    queue = job.catch(() => undefined);
    let res: { ms: number; boxes: { p: number; c: number; b: number[] }[] };
    try { res = await job; } catch (err: any) { if (err instanceof HttpException) throw err; throw new ServiceUnavailableException(`The model could not run on this server (${String(err?.message ?? err).slice(0, 160)}). The rule engine and your own measurements still work.`); }
    const outside = Array.isArray(e.modalities) && !e.modalities.includes(f.study_kind), items: any[] = [];
    for (const { p, c, b: [x1, y1, x2, y2] } of res.boxes) { const cl = e.classes?.[c]; if (!cl) continue;
      const x = Math.min(1, Math.max(0, (x1 - ox) / dw)), y = Math.min(1, Math.max(0, (y1 - oy) / dh)), w = Math.min(1 - x, (x2 - x1) / dw), h = Math.min(1 - y, (y2 - y1) / dh); if (!(w > 0 && h > 0)) continue;
      items.push({ kind: cl.kind, label: cl.label, x, y, w, h, confidence: Math.round(p * 1000) / 1000, note: outside ? 'Picture type outside what this engine was built for' : cl.reliability === 'low' ? 'This model is weak on this kind of finding' : null }); }
    items.sort((p1, p2) => p2.confidence - p1.confidence); items.splice(60);
    await tx(a, (q) => storeRun(q, a, f, id, { key: e.key, name: e.name, version: e.version, kind: e.kind ?? 'trained model', licence: e.licence, source: e.source, runs_on: e.runs_on ?? 'server', accuracy_note: e.accuracy_note }, items));
    return { engine: e.key, threshold: Number(e.threshold ?? 0.25), ms: res.ms, stored: items.length, items };
  }
  /** The optional engines (CBCT segmentation) and whether each is switched on. */
  @Perm('imaging.view') @Get('ai/services')
  listServices() { return services().map((x) => ({ key: x.key, name: x.name, enabled: !!x.enabled, needs_gpu: !!x.needs_gpu, licence: x.licence, source: x.source, reason: x.reason })); }
  /**
   * Optional: segment a CBCT study with an engine that runs as a local Python service on this same server (see scripts/segment_service.py).
   * When the service is not installed, which is the normal case, the answer says so and nothing else breaks.
   * The service gets the paths of the DICOM slices and writes its result files; they come back into the patient file as a new study.
   */
  @Perm('ai.run') @Post('studies/:id/segment')
  async segment(@CurrentAuth() a: Auth, @Param('id') id: string, @Query('engine') key: string) {
    const sv = services().find((x) => x.key === key); if (!sv) throw new NotFoundException('Unknown optional engine');
    const st = (await tx(a, (q) => q('select id, patient_id, branch_id, kind from studies where id = $1 and deleted_at is null', [id])))[0]; if (!st) throw new NotFoundException(); if (!allowedBranch(a, st.branch_id)) throw new ForbiddenException('No access to this branch');
    if (!sv.enabled || !sv.url) throw new HttpException(`This optional engine is not installed. ${sv.reason ?? ''}`.trim(), 501);
    if (st.kind !== 'cbct') throw new BadRequestException('This engine works on CBCT studies only');
    const files = await tx(a, (q) => q(`select id, name from study_files where study_id = $1 and deleted_at is null and mime = 'application/dicom' order by name`, [id])); if (files.length < 8) throw new BadRequestException('This study has too few DICOM slices to segment');
    let out: any;
    try { const r = await fetch(`${String(sv.url).replace(/\/$/, '')}/segment`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: sv.key, files: files.map((x) => join(FILES_DIR, a.orgId, x.id)) }), signal: AbortSignal.timeout(Number(sv.timeout_minutes ?? 60) * 60000) }); out = await r.json(); if (!r.ok) throw new Error(out?.error ?? `status ${r.status}`); }
    catch (err: any) { throw new ServiceUnavailableException(`The optional engine did not answer (${String(err?.message ?? err).slice(0, 160)}). Nothing was changed.`); }
    const made: any[] = Array.isArray(out?.files) ? out.files.slice(0, 20) : []; if (!made.length) throw new ServiceUnavailableException('The optional engine gave no result. Nothing was changed.');
    return tx(a, async (q) => { const [s] = await q(`insert into studies(org_id, branch_id, patient_id, kind, title, note, created_by) values ($1,$2,$3,'scan',$4,$5,$6) returning id`, [a.orgId, st.branch_id, st.patient_id, `Segmentation (${sv.name})`, 'Made by an optional research engine. Check it against the scan before any use.', a.userId]);
      for (const m of made) await storeFile(q, a, s.id, String(m.name).slice(0, 120), String(m.name).toLowerCase().endsWith('.stl') ? 'model/stl' : 'application/octet-stream', readFileSync(String(m.path)));
      await audit(q, a, 'create', 'ai_segmentation', s.id, `${sv.key}: ${made.length} files`); return { study_id: s.id, files: made.length }; });
  }
  /** The dentist's decision. Only a dentist can decide. Accepting can also write a condition on the tooth chart, which follows the visit rule. */
  @Perm('ai.review') @Patch('findings/:id')
  review(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!['accept', 'edit', 'reject'].includes(b.action)) throw new BadRequestException('Choose accept, edit or reject');
    if (!a.isDoctor) throw new ForbiddenException('Only a dentist can accept, edit or reject an AI suggestion');
    if (b.tooth != null && !/^[1-8][1-8]$/.test(String(b.tooth))) throw new BadRequestException(`Unknown tooth ${b.tooth}`);
    return tx(a, async (q) => {
      const [f] = await q('select * from findings where id = $1 and deleted_at is null for update', [id]); if (!f) throw new NotFoundException();
      if (!allowedBranch(a, f.branch_id)) throw new ForbiddenException('No access to this branch');
      // writing the tooth number on a finding that had none is not a correction; changing the label or an existing tooth number is
      const status = b.action === 'reject' ? 'rejected' : b.action === 'edit' || (b.label && b.label !== f.label) || (b.tooth != null && f.tooth != null && Number(b.tooth) !== f.tooth) ? 'edited' : 'accepted';
      let cond: string | null = f.tooth_condition_id;
      if (status !== 'rejected' && b.condition_id) {
        const tooth = b.tooth ?? f.tooth; if (!tooth) throw new BadRequestException('Write the tooth number before sending this finding to the tooth chart');
        await requireOpenVisit(q, a, f.patient_id);
        const [c] = await q('insert into tooth_conditions(org_id, patient_id, condition_id, tooth, surfaces, note, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [a.orgId, f.patient_id, b.condition_id, tooth, [], `From AI suggestion accepted by ${a.name}`, a.userId]); cond = c.id;
      }
      await q(`update findings set status = $2, label = coalesce($3, label), tooth = coalesce($4, tooth), note = coalesce($5, note), tooth_condition_id = $6, reviewed_by = $7, reviewed_at = now() where id = $1`, [id, status, b.label || null, b.tooth ?? null, b.note || null, cond, a.userId]);
      await audit(q, a, status === 'rejected' ? 'reject' : 'accept', 'ai_finding', id, `${f.model_key} ${f.model_version}: ${f.label} (${Math.round(Number(f.confidence) * 100)}%) ${status}${cond && cond !== f.tooth_condition_id ? ', sent to tooth chart' : ''}`);
      return { status, tooth_condition_id: cond };
    });
  }
  /** Bone level on a line drawn by the dentist between two teeth: the bone edge is found by brightness rules on the server. A suggestion for the dentist to check, never saved by itself. */
  @Perm('ai.run') @Post('ai/bone-level')
  boneLevel(@Body() b: any) {
    const p = Array.isArray(b.profile) ? b.profile.slice(0, 2000).map(Number) : []; if (p.length < 20) throw new BadRequestException('The line is too short to measure. Draw it from the enamel edge level to the root tip level.');
    try { return boneCrest(p); } catch (e: any) { throw new BadRequestException(e.message); }
  }
  /** The dentist marks three points on the tooth row of a panoramic picture; suggestions on that picture then carry an estimated tooth number. */
  @Perm('ai.review') @Post('files/:id/tooth-map')
  toothMap(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!a.isDoctor) throw new ForbiddenException('Only a dentist can set the tooth numbering guide');
    if (!validMap(b)) throw new BadRequestException('Mark three points on the tooth row: the right end, the midline and the left end');
    return tx(a, async (q) => {
      const [f] = await q(FILE_SQL, [id]); if (!f) throw new NotFoundException(); if (!allowedBranch(a, f.branch_id)) throw new ForbiddenException('No access to this branch');
      await q(`update findings set deleted_at = now() where file_id = $1 and kind = 'tooth_map' and deleted_at is null`, [id]);
      const xs = [b.right[0], b.mid[0], b.left[0]].map(Number), ys = [b.right[1], b.mid[1], b.left[1]].map(Number), map = { right: b.right.map(Number), mid: b.mid.map(Number), left: b.left.map(Number), last: b.last ?? {} };
      await q(`insert into findings(org_id, branch_id, patient_id, study_id, file_id, model_key, model_version, kind, label, x, y, w, h, confidence, status, data, reviewed_by, reviewed_at, created_by)
        values ($1,$2,$3,$4,$5,'dentist','1','tooth_map','Tooth numbering guide',$6,$7,$8,$9,1,'accepted',$10,$11, now(), $11)`, [a.orgId, f.branch_id, f.patient_id, f.study_id, id, Math.min(...xs), Math.min(...ys), Math.max(0.001, Math.max(...xs) - Math.min(...xs)), Math.max(0.001, Math.max(...ys) - Math.min(...ys)), JSON.stringify(map), a.userId]);
      const n = await applyToothGuide(q, id); await audit(q, a, 'create', 'tooth_numbering_guide', id, `${n} suggestions got an estimated tooth number`); return { estimated: n };
    });
  }
  /** A finding drawn or measured by the dentist: a box with a label, or a bone level measurement. It is confirmed from the start, because a dentist made it. */
  @Perm('ai.review') @Post('files/:id/findings/manual')
  manual(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!a.isDoctor) throw new ForbiddenException('Only a dentist can add a finding');
    if (!b.label || ![b.x, b.y, b.w, b.h].every(frac)) throw new BadRequestException('A finding needs a label and a place on the picture');
    if (b.tooth != null && b.tooth !== '' && !/^[1-8][1-8]$/.test(String(b.tooth))) throw new BadRequestException(`Unknown tooth ${b.tooth}`);
    return tx(a, async (q) => {
      const [f] = await q('select f.id, f.study_id, s.patient_id, s.branch_id from study_files f join studies s on s.id = f.study_id where f.id = $1 and f.deleted_at is null and s.deleted_at is null', [id]);
      if (!f) throw new NotFoundException(); if (!allowedBranch(a, f.branch_id)) throw new ForbiddenException('No access to this branch');
      let cond: string | null = null;
      if (b.condition_id) { if (!b.tooth) throw new BadRequestException('Write the tooth number before sending this finding to the tooth chart'); await requireOpenVisit(q, a, f.patient_id);
        cond = (await q('insert into tooth_conditions(org_id, patient_id, condition_id, tooth, surfaces, note, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [a.orgId, f.patient_id, b.condition_id, b.tooth, [], `Marked on a radiograph by ${a.name}`, a.userId]))[0].id; }
      const [r] = await q(`insert into findings(org_id, branch_id, patient_id, study_id, file_id, model_key, model_version, kind, label, tooth, x, y, w, h, confidence, status, note, data, tooth_condition_id, reviewed_by, reviewed_at, created_by)
        values ($1,$2,$3,$4,$5,'dentist','1',$6,$7,$8,$9,$10,$11,$12,1,'accepted',$13,$14,$15,$16, now(), $16) returning id`, [a.orgId, f.branch_id, f.patient_id, f.study_id, id, String(b.kind || 'manual').slice(0, 60), String(b.label).slice(0, 120), b.tooth || null, b.x, b.y, b.w, b.h, b.note ? String(b.note).slice(0, 200) : null, b.data ? JSON.stringify(b.data) : null, cond, a.userId]);
      await audit(q, a, 'create', 'ai_finding', r.id, `Marked by the dentist: ${b.label}${b.note ? ' · ' + b.note : ''}`); return { id: r.id, tooth_condition_id: cond };
    });
  }
  /**
   * A simple oral health score from 0 to 100. It is a plain sum of what is written in the tooth chart and of findings confirmed by a dentist.
   * It is a conversation aid for the patient, not a clinical index, and it was not validated.
   */
  @Perm('chart.view') @Get('patients/:id/oral-score')
  score(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const cond = await q(`select c.name, count(*)::int as n from tooth_conditions tc join conditions c on c.id = tc.condition_id where tc.patient_id = $1 and tc.deleted_at is null and tc.tooth not in (18,28,38,48) group by 1`, [id]);
      const found = await q(`select kind, label, count(*)::int as n from findings where patient_id = $1 and deleted_at is null and kind <> 'tooth_map' and status in ('accepted','edited') and tooth_condition_id is null group by 1, 2`, [id]);
      const rules: Record<string, [number, number]> = { Caries: [6, 36], Missing: [3, 24], Abscess: [8, 24], 'Root remnant': [5, 20], Fracture: [4, 16], Mobility: [5, 20], Erosion: [2, 8] };
      const fr: Record<string, [number, number]> = { 'Bone loss': [6, 18], 'Lesion around the root': [8, 24], Caries: [6, 36], 'Root remnant': [5, 20] };
      let score = 100; const why: { reason: string; count: number; points: number }[] = [];
      for (const c of cond) { const r = rules[c.name]; if (r) { const p = Math.min(r[1], r[0] * c.n); score -= p; why.push({ reason: c.name, count: c.n, points: -p }); } }
      for (const f of found) { const r = fr[f.label]; if (r) { const p = Math.min(r[1], r[0] * f.n); score -= p; why.push({ reason: `${f.label} (confirmed on a radiograph)`, count: f.n, points: -p }); } }
      score = Math.max(0, Math.round(score));
      return { score, band: score >= 80 ? 'Good' : score >= 60 ? 'Fair' : 'Needs care', why, note: 'A simple sum of the tooth chart and of findings a dentist confirmed. It helps explain the mouth to the patient. It is not a clinical index and was not validated.' };
    });
  }
  /** Reviewed findings as a training set (boxes with labels, no patient names). This is the clinic's own data for training its own model later. */
  @Perm('ai.review') @Get('ai/training-set')
  training(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => { const rows = await q(`select f.id, f.file_id, sf.name as file_name, s.kind as picture_type, f.label, f.kind, f.x, f.y, f.w, f.h, f.status, f.model_key, f.confidence from findings f join study_files sf on sf.id = f.file_id join studies s on s.id = f.study_id where f.deleted_at is null and f.kind <> 'tooth_map' and f.status <> 'suggested' order by f.file_id`);
      await audit(q, a, 'export', 'ai_training_set', null as any, `${rows.length} reviewed findings`);
      return { note: 'Positive examples: accepted and edited. Negative examples: rejected. Boxes are fractions of the picture (0 to 1). Fetch each picture from /api/files/<file_id>.', positives: rows.filter((r) => r.status !== 'rejected'), negatives: rows.filter((r) => r.status === 'rejected') }; });
  }
  /** How often dentists agreed with each engine. This is the honest measure of whether an engine helps. */
  @Perm('ai.review', 'analytics.view') @Get('ai/quality')
  quality(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => ({ models: await q('select key, name, version, kind, licence, source, runs_on, accuracy_note, installed_at from ai_models order by installed_at'),
      decisions: await q(`select model_key, model_version, count(*)::int as total, count(*) filter (where status = 'accepted')::int as accepted, count(*) filter (where status = 'edited')::int as edited, count(*) filter (where status = 'rejected')::int as rejected, count(*) filter (where status = 'suggested')::int as waiting from findings where deleted_at is null group by 1, 2`) }));
  }
}
