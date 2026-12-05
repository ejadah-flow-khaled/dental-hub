import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpException, NotFoundException, Param, Post } from '@nestjs/common';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { Worker } from 'worker_threads';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit } from '../core/auth';
import { FILES_DIR, storeFile } from './records.controller';
import { MODELS_DIR } from './ai.controller';
import { JobInput, JobOutput, TRAINED_LABEL, TRAINED_NOTE } from '../core/segjob';
import { RULES_NOTE } from '../core/segrules';

/**
 * CBCT segmentation inside the server. Two kinds of method:
 * "rules": our own density rules, always there. Trained models: listed under volume_engines in server/models/manifest.json and offered only when their two files
 * (the ONNX network and its settings JSON) are really on this server; scripts/fetch-models.mjs puts them there.
 * One scan is worked on at a time, on a helper thread. The state of every job is in the table seg_jobs.
 */
const RULES = { key: 'rules', name: 'Density rules', kind: 'density rules', installed: true, note: RULES_NOTE };
const engines = (): any[] => { let m: any = {}; try { m = JSON.parse(readFileSync(join(MODELS_DIR, 'manifest.json'), 'utf8')); } catch { /* no manifest: no trained models */ }
  return ((m.volume_engines ?? []) as any[]).filter((e) => e && typeof e.key === 'string' && e.key !== 'rules' && /^[\w.-]+\.onnx$/.test(String(e.file)) && /^[\w.-]+\.json$/.test(String(e.config)))
    .map((e) => ({ ...e, installed: existsSync(join(MODELS_DIR, e.file)) && existsSync(join(MODELS_DIR, e.config)) })); };
const methods = () => [RULES, ...engines().map((e) => ({ key: e.key, name: e.name, kind: 'trained model', installed: e.installed, licence: e.licence, source: e.source, label: TRAINED_LABEL, note: TRAINED_NOTE, install: e.install, status: e.status }))];

type Waiting = { id: string; a: Auth; input: JobInput; study: { id: string; branch_id: string | null; patient_id: string }; method_name: string };
const queue: Waiting[] = [], mine = new Set<string>(); let busy = false;
const ctx = (a: Auth) => ({ orgId: a.orgId, userId: a.userId });
const setJob = (a: Auth, id: string, sql: string, params: unknown[] = []) => tx(ctx(a), (q) => q(`update seg_jobs set ${sql} where id = $1`, [id, ...params])).catch(() => undefined);

/** Takes the next waiting job, if no job is running. */
function next() {
  if (busy) return; const job = queue.shift(); if (!job) return; busy = true;
  const finish = () => { busy = false; mine.delete(job.id); next(); };
  (async () => {
    await setJob(job.a, job.id, `state = 'running', started_at = now(), percent = 1, step = 'Reading the slices'`);
    const w = new Worker(join(__dirname, '../core/seg.worker.js')); let lastWrite = 0, settled = false;
    const fail = async (msg: string) => { if (settled) return; settled = true; await setJob(job.a, job.id, `state = 'failed', error = $2, step = null, finished_at = now()`, [msg.slice(0, 300)]); void w.terminate(); finish(); };
    w.on('message', async (m: { percent?: number; step?: string; out?: JobOutput; error?: string }) => {
      if (m.error) return fail(m.error);
      if (m.out) { if (settled) return; settled = true; try { await store(job, m.out); } catch (e: any) { await setJob(job.a, job.id, `state = 'failed', error = $2, step = null, finished_at = now()`, [`The result could not be saved (${String(e?.message ?? e).slice(0, 200)})`]); } void w.terminate(); finish(); return; }
      if (typeof m.percent === 'number' && Date.now() - lastWrite > 400) { lastWrite = Date.now(); void setJob(job.a, job.id, `percent = $2, step = $3`, [Math.min(99, m.percent), m.step ?? null]); }
    });
    w.on('error', (e) => void fail(`The helper stopped (${String((e as any)?.message ?? e).slice(0, 200)})`));
    w.on('exit', (code) => { if (!settled) void fail(code === 0 ? 'The helper stopped before it finished' : 'The helper ran out of memory or stopped. Try the scan with a smaller field of view'); });
    w.postMessage({ id: job.id, input: job.input });
  })().catch(() => finish());
}
/** Saves the surfaces and the label map as a new study in the patient's file and marks the job done. */
async function store(job: Waiting, out: JobOutput) {
  await tx(ctx(job.a), async (q) => {
    const title = `Segmentation (${out.info.kind === 'density rules' ? 'density rules' : out.info.method_name})`;
    const [s] = await q(`insert into studies(org_id, branch_id, patient_id, kind, title, note, created_by) values ($1,$2,$3,'scan',$4,$5,$6) returning id`, [job.a.orgId, job.study.branch_id, job.study.patient_id, title, out.info.note, job.a.userId]);
    const structures = []; for (let i = 0; i < out.structures.length; i++) structures.push({ ...out.structures[i], file_id: await storeFile(q, job.a, s.id, out.structures[i].file, 'model/stl', Buffer.from(out.stls[i])) });
    const labels_file_id = await storeFile(q, job.a, s.id, 'labels.dhseg', 'application/octet-stream', Buffer.from(out.labels));
    await q(`update seg_jobs set state = 'done', percent = 100, step = null, error = null, result = $2, result_study_id = $3, finished_at = now() where id = $1`, [job.id, JSON.stringify({ ...out.info, structures, labels_file_id }), s.id]);
    await audit(q, job.a, 'create', 'segmentation', s.id, `${out.info.method}: ${structures.length} structures, ${out.info.seconds} s`);
  });
}
const show = (j: any) => (!j ? null : { id: j.id, study_id: j.study_id, method: j.method, state: j.state, percent: j.percent, step: j.step, error: j.error, created_at: j.created_at, started_at: j.started_at, finished_at: j.finished_at, result_study_id: j.result_study_id, result: j.state === 'done' ? j.result : null, params: j.params });
/** A job that this running server does not know about was left behind by a restart: it is closed with a plain message. */
async function settle(q: (sql: string, p?: unknown[]) => Promise<any[]>, j: any) {
  if (j && (j.state === 'queued' || j.state === 'running') && !mine.has(j.id)) { const [u] = await q(`update seg_jobs set state = 'failed', step = null, finished_at = now(), error = 'The server was restarted while this scan was waiting or being worked on. Start it again.' where id = $1 returning *`, [j.id]); return u ?? j; }
  return j;
}

@Controller('api')
export class SegController {
  /** What can be run on this server, the newest job of this CBCT study, and its newest finished result. */
  @Perm('imaging.view') @Get('studies/:id/segmentation')
  state(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [st] = await q('select id, branch_id, kind from studies where id = $1 and deleted_at is null', [id]); if (!st) throw new NotFoundException(); if (!allowedBranch(a, st.branch_id)) throw new ForbiddenException('No access to this branch');
      const job = await settle(q, (await q('select * from seg_jobs where study_id = $1 order by created_at desc limit 1', [id]))[0]);
      const [done] = await q(`select j.* from seg_jobs j join studies s on s.id = j.result_study_id and s.deleted_at is null where j.study_id = $1 and j.state = 'done' order by j.finished_at desc limit 1`, [id]);
      return { study_id: id, is_cbct: st.kind === 'cbct', methods: methods(), job: show(job), result: done ? { job_id: done.id, study_id: done.result_study_id, finished_at: done.finished_at, ...done.result } : null };
    });
  }
  /** Starts a segmentation in the background. Body: method ("rules" or the key of an installed trained model) and, for the rules, optional levels { bone, dense }. */
  @Perm('ai.run') @Post('studies/:id/segmentation')
  async start(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const method = String(b?.method ?? 'rules'), m = methods().find((x) => x.key === method); if (!m) throw new NotFoundException('Unknown segmentation method');
    if (!m.installed) throw new HttpException(`This trained model is not installed on this server. ${(m as any).install ?? ''} The density rules work without it.`.replace(/\s+/g, ' ').trim(), 501);
    const levels: Record<string, number> = {};
    for (const k of ['bone', 'dense']) { const v = b?.levels?.[k]; if (v === undefined || v === null || v === '') continue; const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > 1e6) throw new BadRequestException('A level must be a number'); levels[k] = n; }
    if (levels.bone !== undefined && levels.dense !== undefined && !(levels.dense > levels.bone)) throw new BadRequestException('The level for dense material must be above the level for bone');
    const job = await tx(a, async (q) => {
      const [st] = await q('select id, patient_id, branch_id, kind from studies where id = $1 and deleted_at is null', [id]); if (!st) throw new NotFoundException(); if (!allowedBranch(a, st.branch_id)) throw new ForbiddenException('No access to this branch');
      if (st.kind !== 'cbct') throw new BadRequestException('Segmentation works on CBCT studies only');
      const files = await q(`select id from study_files where study_id = $1 and deleted_at is null and mime = 'application/dicom' order by name`, [id]); if (files.length < 8) throw new BadRequestException('This study has too few DICOM slices to segment');
      const active = await settle(q, (await q(`select * from seg_jobs where study_id = $1 and state in ('queued','running') order by created_at desc limit 1`, [id]))[0]); if (active && (active.state === 'queued' || active.state === 'running')) throw new ConflictException('This scan is already being segmented. Wait for it to finish');
      const [j] = await q(`insert into seg_jobs(org_id, branch_id, study_id, patient_id, method, params, step, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`, [a.orgId, st.branch_id, id, st.patient_id, method, JSON.stringify({ levels }), busy || queue.length ? 'Waiting for another scan to finish' : null, a.userId]);
      await audit(q, a, 'create', 'segmentation_job', j.id, `${method} on a CBCT study of ${files.length} slices`);
      const e = method === 'rules' ? undefined : engines().find((x) => x.key === method);
      queue.push({ id: j.id, a, study: st, method_name: m.name, input: { files: files.map((f: any) => join(FILES_DIR, a.orgId, f.id)), method, levels: method === 'rules' ? levels : undefined, engine: e ? { model: join(MODELS_DIR, e.file), config: join(MODELS_DIR, e.config) } : undefined } });
      mine.add(j.id); return j;
    }).catch((e: any) => { if (e?.code === '23505') throw new ConflictException('This scan is already being segmented. Wait for it to finish'); throw e; });
    next(); return show(job);
  }
  /** The state of one job: queued, running with a percent and the current step, done with the result, or failed with the reason. */
  @Perm('imaging.view') @Get('seg-jobs/:id')
  job(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [j0] = await q('select * from seg_jobs where id = $1', [id]); if (!j0) throw new NotFoundException(); if (!allowedBranch(a, j0.branch_id)) throw new ForbiddenException('No access to this branch'); return show(await settle(q, j0)); });
  }
}
