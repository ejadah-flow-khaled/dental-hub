import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Q, pool, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, Public, allowedBranch, audit } from '../core/auth';
import { requireOpenVisit } from './clinical.controller';

// Anchored to the server folder, not to where the command was typed, so seeding and running always use the same place.
export const FILES_DIR = path.resolve(process.env.DH_FILES_DIR || path.join(__dirname, '..', '..', 'data', 'files'));
const MAX_BYTES = 300 * 1024 * 1024;
const ALLOWED = /^(image\/(png|jpeg|webp|svg\+xml)|application\/(dicom|pdf|zip|octet-stream)|model\/(stl|gltf-binary|obj|ply)|text\/plain)$/;
const fileOnDisk = (orgId: string, id: string) => path.join(FILES_DIR, orgId, id);
const sha = (s: string | Buffer) => crypto.createHash('sha256').update(s).digest('hex');

export async function storeFile(q: Q, a: { orgId: string; userId?: string }, studyId: string, name: string, mime: string, data: Buffer) {
  const [f] = await q('insert into study_files(org_id, study_id, name, mime, size, sha256, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [a.orgId, studyId, name.slice(0, 200), mime, data.length, sha(data), a.userId ?? null]);
  fs.mkdirSync(path.join(FILES_DIR, a.orgId), { recursive: true }); fs.writeFileSync(fileOnDisk(a.orgId, f.id), data);
  return f.id as string;
}
function send(res: Response, orgId: string, f: any, download: boolean) {
  const p = fileOnDisk(orgId, f.id);
  if (!fs.existsSync(p)) throw new NotFoundException('The file is missing from storage');
  res.setHeader('Content-Type', f.mime); res.setHeader('Content-Length', String(f.size)); res.setHeader('Cache-Control', 'private, max-age=3600'); res.setHeader('X-Content-Type-Options', 'nosniff');
  // An SVG can carry script. It is only ever shown inside an <img>, and this header keeps it harmless if someone opens the address directly.
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  if (download) res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  fs.createReadStream(p).pipe(res);
}
async function patientGate(q: Q, a: Auth, patientId: string) {
  const [p] = await q('select branch_id from patients where id = $1 and deleted_at is null', [patientId]);
  if (!p) throw new NotFoundException('Patient not found');
  if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
  return p;
}
const MEDICAL_ALERT_KEYS: Record<string, string> = { allergy_penicillin: 'Penicillin allergy', allergy_latex: 'Latex allergy', allergy_anesthetic: 'Local anesthetic allergy', anticoagulant: 'On blood thinners', diabetes: 'Diabetes', hypertension: 'High blood pressure',
  heart_disease: 'Heart disease', pregnancy: 'Pregnant', hepatitis: 'Hepatitis', bleeding_disorder: 'Bleeding disorder', bisphosphonates: 'On bisphosphonates', asthma: 'Asthma', epilepsy: 'Epilepsy', kidney_disease: 'Kidney disease', pacemaker: 'Pacemaker' };

@Controller('api')
export class RecordsController {
  // ---------- imaging: studies, files, share links
  @Perm('imaging.view') @Get('studies/:id')
  study(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [s] = await q(`select s.*, pe.full_name as patient, p.file_no, d.name as doctor, d.name_ar as doctor_ar from studies s join patients p on p.id = s.patient_id join persons pe on pe.id = p.person_id left join users d on d.id = s.doctor_id where s.id = $1 and s.deleted_at is null`, [id]);
      if (!s) throw new NotFoundException(); if (!allowedBranch(a, s.branch_id)) throw new ForbiddenException('No access to this branch');
      await audit(q, a, 'view', 'study', id);
      return { ...s, files: await q('select id, name, mime, size, created_at from study_files where study_id = $1 and deleted_at is null order by created_at', [id]),
        shares: a.perms.has('imaging.share') ? await q('select l.id, l.expires_at, l.revoked_at, l.views, l.created_at, u.name as by from share_links l left join users u on u.id = l.created_by where l.study_id = $1 and l.org_id = $2 order by l.created_at desc', [id, a.orgId]) : [] };
    });
  }
  /** The browser sends the file as the raw request body. Its name travels in the x-file-name header (URL encoded, so Arabic names survive). */
  @Perm('imaging.upload') @Post('studies/:id/files')
  upload(@CurrentAuth() a: Auth, @Param('id') id: string, @Req() req: Request) {
    const data = req.body as Buffer, mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase(), name = decodeURIComponent(String(req.headers['x-file-name'] || 'file'));
    if (!Buffer.isBuffer(data) || !data.length) throw new BadRequestException('The file is empty');
    if (data.length > MAX_BYTES) throw new BadRequestException('The file is larger than 300 MB');
    if (!ALLOWED.test(mime)) throw new BadRequestException('This file type is not accepted. Use PNG, JPEG, WEBP, DICOM, PDF, STL, PLY, OBJ, GLB or ZIP');
    const real = /\.dcm$/i.test(name) || data.subarray(128, 132).toString() === 'DICM' ? 'application/dicom' : /\.stl$/i.test(name) ? 'model/stl' : /\.glb$/i.test(name) ? 'model/gltf-binary' : /\.obj$/i.test(name) ? 'model/obj' : /\.ply$/i.test(name) ? 'model/ply' : mime;
    if (real === 'text/plain' || (real === 'application/octet-stream' && !/\.(zip|dcm)$/i.test(name))) throw new BadRequestException('This file type is not accepted. Use PNG, JPEG, WEBP, DICOM, PDF, STL, PLY, OBJ, GLB or ZIP');
    return tx(a, async (q) => {
      const [s] = await q('select branch_id from studies where id = $1 and deleted_at is null', [id]);
      if (!s) throw new NotFoundException(); if (!allowedBranch(a, s.branch_id)) throw new ForbiddenException('No access to this branch');
      const fid = await storeFile(q, a, id, name, real, data);
      await audit(q, a, 'create', 'study_file', fid, `${name} ${Math.round(data.length / 1024)} KB`); return { id: fid };
    });
  }
  @Perm('imaging.view') @Get('files/:id')
  async file(@CurrentAuth() a: Auth, @Param('id') id: string, @Query('download') dl: string, @Res() res: Response) {
    const f = await tx(a, async (q) => {
      const [x] = await q('select f.id, f.name, f.mime, f.size, s.branch_id from study_files f join studies s on s.id = f.study_id where f.id = $1 and f.deleted_at is null and s.deleted_at is null', [id]);
      if (!x) throw new NotFoundException(); if (!allowedBranch(a, x.branch_id)) throw new ForbiddenException('No access to this branch');
      if (dl) await audit(q, a, 'export', 'study_file', id, x.name); return x;
    });
    send(res, a.orgId, f, !!dl);
  }
  @Perm('imaging.delete') @Delete('files/:id')
  removeFile(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const r = await q('update study_files set deleted_at = now() where id = $1 and deleted_at is null returning name', [id]); if (!r.length) throw new NotFoundException(); await audit(q, a, 'delete', 'study_file', id, r[0].name); return { ok: true }; });
  }
  @Perm('imaging.share') @Post('studies/:id/share')
  share(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const days = Math.min(Math.max(Number(b.days) || 7, 1), 30), token = crypto.randomBytes(24).toString('base64url');
    return tx(a, async (q) => {
      const [s] = await q('select branch_id from studies where id = $1 and deleted_at is null', [id]);
      if (!s) throw new NotFoundException(); if (!allowedBranch(a, s.branch_id)) throw new ForbiddenException('No access to this branch');
      const [l] = await q(`insert into share_links(org_id, study_id, token_hash, expires_at, created_by) values ($1,$2,$3, now() + ($4 || ' days')::interval, $5) returning id, expires_at`, [a.orgId, id, sha(token), String(days), a.userId]);
      await audit(q, a, 'create', 'share_link', l.id, `study ${id} for ${days} days`);
      return { ...l, token };   // the token is shown once. Only its hash is stored.
    });
  }
  @Perm('imaging.share') @Delete('share-links/:id')
  revoke(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const r = await q('update share_links set revoked_at = now() where id = $1 and org_id = $2 and revoked_at is null returning id', [id, a.orgId]); if (!r.length) throw new NotFoundException(); await audit(q, a, 'delete', 'share_link', id); return { ok: true }; });
  }

  // ---------- public side of a share link: no login, read only, expires, every opening is logged
  private async link(token: string) {
    const { rows: [l] } = await pool.query('select id, org_id, study_id from share_links where token_hash = $1 and revoked_at is null and expires_at > now()', [sha(String(token))]);
    if (!l) throw new NotFoundException('This link is not valid any more'); return l;
  }
  @Public() @Get('share/:token')
  async shared(@Param('token') token: string) {
    const l = await this.link(token);
    return tx({ orgId: l.org_id }, async (q) => {
      const [s] = await q(`select s.kind, s.title, s.taken_on, s.teeth, s.note, o.name as clinic, o.name_ar as clinic_ar, date_part('year', age(pe.birth_date))::int as age, pe.gender,
        (select string_agg(left(w, 1), '. ') from unnest(string_to_array(pe.full_name, ' ')) w) as initials from studies s join organisations o on o.id = s.org_id join patients p on p.id = s.patient_id join persons pe on pe.id = p.person_id where s.id = $1 and s.deleted_at is null`, [l.study_id]);
      if (!s) throw new NotFoundException('This link is not valid any more');
      await q('update share_links set views = views + 1 where id = $1', [l.id]); await audit(q, { orgId: l.org_id }, 'view', 'share_link', l.id, 'opened by link');
      return { ...s, files: await q('select id, name, mime, size from study_files where study_id = $1 and deleted_at is null order by created_at', [l.study_id]), reports: await q(`select r.title, r.lang, r.findings, r.impression, r.recommendations, r.signed_at, u.name as signed_by from reports r left join users u on u.id = r.signed_by where r.study_id = $1 and r.status = 'signed' and r.deleted_at is null order by r.signed_at`, [l.study_id]) };
    });
  }
  @Public() @Get('share/:token/files/:id')
  async sharedFile(@Param('token') token: string, @Param('id') id: string, @Res() res: Response) {
    const l = await this.link(token);
    const [f] = await tx({ orgId: l.org_id }, (q) => q('select id, name, mime, size from study_files where id = $1 and study_id = $2 and deleted_at is null', [id, l.study_id]));
    if (!f) throw new NotFoundException(); send(res, l.org_id, f, false);
  }

  // ---------- medical and clinical forms
  @Perm('medical.view') @Get('patients/:id/forms')
  forms(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { await patientGate(q, a, id); await audit(q, a, 'view', 'patient_forms', id);
      return Object.fromEntries((await q('select f.kind, f.answers, f.alerts, f.updated_at, u.name as updated_by from patient_forms f left join users u on u.id = f.updated_by where f.patient_id = $1', [id])).map((f) => [f.kind, f])); });
  }
  @Perm('medical.edit') @Put('patients/:id/forms/:kind')
  saveForm(@CurrentAuth() a: Auth, @Param('id') id: string, @Param('kind') kind: string, @Body() b: any) {
    if (!['medical', 'clinical'].includes(kind) || typeof b.answers !== 'object' || !b.answers) throw new BadRequestException('Unknown form');
    return tx(a, async (q) => {
      await patientGate(q, a, id);
      if (kind === 'clinical') await requireOpenVisit(q, a, id);   // the medical history can be taken at reception, the clinical examination only during the visit
      const alerts = kind === 'medical' ? [...Object.keys(MEDICAL_ALERT_KEYS).filter((k) => b.answers[k] === true).map((k) => MEDICAL_ALERT_KEYS[k]), ...(String(b.answers.other_allergy || '').trim() ? [`Allergy: ${String(b.answers.other_allergy).trim()}`] : [])] : [];
      await q(`insert into patient_forms(org_id, patient_id, kind, answers, alerts, updated_by) values ($1,$2,$3,$4::jsonb,$5,$6)
        on conflict (patient_id, kind) do update set answers = excluded.answers, alerts = excluded.alerts, updated_by = excluded.updated_by, updated_at = now()`, [a.orgId, id, kind, JSON.stringify(b.answers), alerts, a.userId]);
      if (kind === 'medical') await q('update patients set medical_alert = $2, updated_at = now() where id = $1', [id, alerts.length ? alerts.join(', ') : null]);
      await audit(q, a, 'update', `${kind}_form`, id, alerts.join(', ').slice(0, 200)); return { ok: true, alerts };
    });
  }

  // ---------- gum chart (perio)
  @Perm('perio.view') @Get('patients/:id/perio')
  perioList(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { await patientGate(q, a, id); return q('select e.id, e.exam_on, e.data, e.note, e.doctor_id, d.name as doctor, d.name_ar as doctor_ar, e.updated_at from perio_exams e left join users d on d.id = e.doctor_id where e.patient_id = $1 and e.deleted_at is null order by e.exam_on desc, e.created_at desc', [id]); });
  }
  @Perm('perio.edit') @Post('patients/:id/perio')
  perioSave(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (typeof b.data !== 'object' || !b.data) throw new BadRequestException('Nothing to save');
    for (const [tooth, t] of Object.entries<any>(b.data)) {
      if (!/^[1-4][1-8]$/.test(tooth)) throw new BadRequestException(`Unknown tooth ${tooth}`);
      for (const k of ['pd', 'gm']) for (const v of t[k] ?? []) if (v !== null && (!Number.isInteger(v) || v < -9 || v > 15)) throw new BadRequestException(`Tooth ${tooth}: depth must be a whole number of millimetres`);
    }
    return tx(a, async (q) => {
      await requireOpenVisit(q, a, id);
      if (b.id) { const r = await q('update perio_exams set data = $2::jsonb, note = $3, updated_at = now() where id = $1 and patient_id = $4 and deleted_at is null returning id', [b.id, JSON.stringify(b.data), b.note ?? null, id]); if (!r.length) throw new NotFoundException(); await audit(q, a, 'update', 'perio_exam', b.id); return r[0]; }
      const [r] = await q('insert into perio_exams(org_id, patient_id, doctor_id, data, note, created_by) values ($1,$2,$3,$4::jsonb,$5,$6) returning id', [a.orgId, id, b.doctor_id || (a.isDoctor ? a.userId : null), JSON.stringify(b.data), b.note ?? null, a.userId]);
      await audit(q, a, 'create', 'perio_exam', r.id); return r;
    });
  }
  @Perm('perio.edit') @Delete('perio/:id')
  perioDelete(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const r = await q('update perio_exams set deleted_at = now() where id = $1 and deleted_at is null returning exam_on', [id]); if (!r.length) throw new NotFoundException(); await audit(q, a, 'delete', 'perio_exam', id); return { ok: true }; });
  }

  // ---------- one line of time for the whole patient file
  @Perm('timeline.view') @Get('patients/:id/timeline')
  timeline(@CurrentAuth() a: Auth, @Param('id') id: string) {
    const money = a.perms.has('patients.view_balance') || a.perms.has('invoices.view');
    return tx(a, async (q) => {
      await patientGate(q, a, id);
      return q(`select * from (
        select ap.starts_at as at, 'appointment' as kind, ap.id, ap.status as title, null::text as title_ar, coalesce(u.name, '') as detail, null::numeric as amount from appointments ap left join users u on u.id = ap.doctor_id where ap.patient_id = $1 and ap.deleted_at is null
        union all select coalesce(o.completed_at, o.created_at), 'procedure', o.id, pr.name, pr.name_ar, o.status || coalesce(' · tooth ' || o.tooth, ''), ${money ? 'o.price - o.discount' : 'null'} from operations o join procedures pr on pr.id = o.procedure_id where o.patient_id = $1 and o.deleted_at is null
        union all select i.issued_at, 'invoice', i.id, 'Invoice ' || i.number, null, null, ${money ? 'i.total' : 'null'} from invoices i where i.patient_id = $1 and i.deleted_at is null and $2
        union all select pay.received_at, 'payment', pay.id, 'Payment ' || pay.number, null, pay.method, pay.amount from payments pay where pay.patient_id = $1 and pay.deleted_at is null and $2
        union all select e.visit_on::timestamptz, 'visit_note', e.id, coalesce(e.diagnosis, e.complaint, 'Visit note'), null, e.treatment, null from encounters e where e.patient_id = $1 and e.deleted_at is null
        union all select s.taken_on::timestamptz, 'study', s.id, s.kind, null, s.title, null from studies s where s.patient_id = $1 and s.deleted_at is null
        union all select r.issued_on::timestamptz, 'prescription', r.id, 'Prescription ' || r.number, null, (select string_agg(l->>'drug', ', ') from jsonb_array_elements(r.lines) l), null from prescriptions r where r.patient_id = $1 and r.deleted_at is null
        union all select pe.exam_on::timestamptz, 'perio_exam', pe.id, 'Gum chart', null, pe.note, null from perio_exams pe where pe.patient_id = $1 and pe.deleted_at is null
        union all select l.created_at, 'lab_order', l.id, 'Lab order ' || l.number, null, l.item || ' · ' || l.status, null from lab_orders l where l.patient_id = $1 and l.deleted_at is null
        union all select fd.reviewed_at, 'ai_finding', fd.id, fd.label, null, 'Confirmed by ' || coalesce(ru.name, '') || coalesce(' · tooth ' || fd.tooth, ''), null from findings fd left join users ru on ru.id = fd.reviewed_by where fd.patient_id = $1 and fd.deleted_at is null and fd.kind <> 'tooth_map' and fd.status in ('accepted','edited')
        union all select m.sent_at, 'message', m.id, m.kind, null, m.channel, null from message_log m where m.patient_id = $1
      ) t order by at desc limit 300`, [id, money]);
    });
  }
}
