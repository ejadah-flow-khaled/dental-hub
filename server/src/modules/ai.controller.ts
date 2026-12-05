import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Res } from '@nestjs/common';
import { Response } from 'express';
import { createReadStream, existsSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit } from '../core/auth';
import { requireOpenVisit } from './clinical.controller';

/** Trained model files live here, beside the server. Deleting a file here removes that engine from the app; nothing else breaks. */
export const MODELS_DIR = join(__dirname, '../../models');
const engines = (): any[] => { try { return (JSON.parse(readFileSync(join(MODELS_DIR, 'manifest.json'), 'utf8')).engines as any[]).filter((e) => existsSync(join(MODELS_DIR, e.file))); } catch { return []; } };
const num = (v: any) => Number(v), frac = (v: any) => Number.isFinite(num(v)) && num(v) >= 0 && num(v) <= 1;

/**
 * AI findings on radiographs.
 * The analysis itself runs in the browser, on the clinic's own computer. This module stores what an engine suggested and what the dentist decided.
 * Rule: a finding is only a suggestion. Nothing reaches the patient record or the tooth chart until a dentist accepts it. Every decision is logged.
 */
@Controller('api')
export class AiController {
  /** The trained engines installed on this server. The rule based engine is built into the web app and needs no file. */
  @Perm('imaging.view') @Get('ai/engines')
  engines() { return engines().map((e) => ({ ...e, size: statSync(join(MODELS_DIR, e.file)).size })); }
  @Perm('ai.run') @Get('ai/models/:file')
  model(@Param('file') file: string, @Res() res: Response) {
    const e = engines().find((x) => x.file === file); if (!e || !/^[\w.-]+\.onnx$/.test(file)) throw new NotFoundException();
    res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Length', statSync(join(MODELS_DIR, file)).size); res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    createReadStream(join(MODELS_DIR, file)).pipe(res);
  }
  @Perm('imaging.view') @Get('files/:id/findings')
  list(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, (q) => q(`select f.id, f.kind, f.label, f.tooth, f.x, f.y, f.w, f.h, f.confidence, f.status, f.note, f.model_key, f.model_version, f.reviewed_at, f.tooth_condition_id, u.name as reviewed_by
      from findings f left join users u on u.id = f.reviewed_by where f.file_id = $1 and f.deleted_at is null order by f.y, f.x`, [id]));
  }
  /** Stores the suggestions of one run. Suggestions of the same engine that nobody reviewed yet are replaced; reviewed ones are kept. */
  @Perm('ai.run') @Post('files/:id/findings')
  run(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const m = b.model ?? {}, items: any[] = Array.isArray(b.items) ? b.items.slice(0, 60) : [];
    if (!m.key || !m.version || !m.name) throw new BadRequestException('The analysis engine must say its name and version');
    for (const i of items) if (!i.kind || !i.label || ![i.x, i.y, i.w, i.h, i.confidence].every(frac)) throw new BadRequestException('A finding needs a kind, a place on the picture and a confidence between 0 and 1');
    return tx(a, async (q) => {
      const [f] = await q('select f.id, f.study_id, s.patient_id, s.branch_id from study_files f join studies s on s.id = f.study_id where f.id = $1 and f.deleted_at is null and s.deleted_at is null', [id]);
      if (!f) throw new NotFoundException(); if (!allowedBranch(a, f.branch_id)) throw new ForbiddenException('No access to this branch');
      await q(`insert into ai_models(org_id, key, name, version, kind, licence, source, runs_on, accuracy_note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (org_id, key, version) do nothing`,
        [a.orgId, m.key, m.name, m.version, m.kind ?? 'rule based', m.licence ?? 'unknown', m.source ?? null, m.runs_on ?? 'browser', m.accuracy_note ?? 'Accuracy not measured']);
      await q(`update findings set deleted_at = now() where file_id = $1 and model_key = $2 and status = 'suggested' and deleted_at is null`, [id, m.key]);
      for (const i of items) await q(`insert into findings(org_id, branch_id, patient_id, study_id, file_id, model_key, model_version, kind, label, x, y, w, h, confidence, created_by, note) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [a.orgId, f.branch_id, f.patient_id, f.study_id, id, m.key, m.version, String(i.kind).slice(0, 60), String(i.label).slice(0, 120), i.x, i.y, i.w, i.h, i.confidence, a.userId, i.note ? String(i.note).slice(0, 200) : null]);
      await audit(q, a, 'create', 'ai_run', id, `${m.key} ${m.version}: ${items.length} suggestions`);
      return { stored: items.length };
    });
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
      const found = await q(`select kind, label, count(*)::int as n from findings where patient_id = $1 and deleted_at is null and status in ('accepted','edited') and tooth_condition_id is null group by 1, 2`, [id]);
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
    return tx(a, async (q) => { const rows = await q(`select f.id, f.file_id, sf.name as file_name, s.kind as picture_type, f.label, f.kind, f.x, f.y, f.w, f.h, f.status, f.model_key, f.confidence from findings f join study_files sf on sf.id = f.file_id join studies s on s.id = f.study_id where f.deleted_at is null and f.status <> 'suggested' order by f.file_id`);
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
