import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { pool, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, Public, audit } from '../core/auth';
import { FILES_DIR, storeFile } from './records.controller';
import { planTotals } from './resources';
import { downs, mcnamara, superimpose } from '../core/ceph';
import { proposeForTooth } from '../core/cad3';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
/** A link for someone outside the clinic. Only its hash is stored, so a copy of the database cannot open it. */
async function makeLink(q: Q, a: Auth, kind: 'plan' | 'portal' | 'case', refId: string, patientId: string | null, days: number, label?: string) {
  const token = crypto.randomBytes(24).toString('base64url');
  await q('insert into hub_links(org_id, kind, ref_id, patient_id, label, token_hash, expires_at, created_by) values ($1,$2,$3,$4,$5,$6, now() + make_interval(days => $7), $8)', [a.orgId, kind, refId, patientId, label ?? null, hash(token), Math.min(Math.max(days || 14, 1), 90), a.userId]);
  return token;
}
async function openLink(token: string, kind: string) {
  const { rows: [l] } = await pool.query('select * from hub_links where token_hash = $1 and kind = $2 and revoked_at is null and expires_at > now()', [hash(String(token)), kind]);
  if (!l) throw new NotFoundException('This link is not valid any more'); return l;
}
const guest = (l: any) => ({ orgId: l.org_id } as any);
const withTotals = (options: any[]) => (options ?? []).map((o) => ({ ...o, ...planTotals(o) }));

/** Accepting an option: the plan is locked, and its procedures become planned work in the tooth chart. */
async function acceptPlan(q: Q, who: { orgId: string; userId?: string }, planId: string, b: any) {
  const [p] = await q('select * from treatment_plans where id = $1 and deleted_at is null for update', [planId]); if (!p) throw new NotFoundException();
  if (p.status === 'accepted') throw new BadRequestException('This plan was already accepted');
  const i = Number(b.option), o = p.options[i]; if (!o) throw new BadRequestException('Choose one of the options');
  if (!b.name || String(b.name).trim().length < 3) throw new BadRequestException('Write the full name of the person who accepts');
  if (!b.signature || !String(b.signature).startsWith('data:image/png;base64,') || String(b.signature).length < 300) throw new BadRequestException('A signature is needed');
  const [pt] = await q('select branch_id from patients where id = $1', [p.patient_id]); let made = 0;
  for (const l of o.lines) if (l.procedure_id) { await q(`insert into operations(org_id, branch_id, patient_id, procedure_id, tooth, doctor_id, price, status, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,'planned',$8,$9)`, [p.org_id, p.branch_id ?? pt.branch_id, p.patient_id, l.procedure_id, l.tooth || null, p.doctor_id, Number(l.price) || 0, `Plan: ${p.title} (${o.name})`, who.userId ?? null]); made++; }
  await q(`update treatment_plans set status = 'accepted', accepted_option = $2, accepted_name = $3, accepted_at = now(), signature = $4 where id = $1`, [planId, i, String(b.name).trim().slice(0, 120), String(b.signature).slice(0, 400000)]);
  await audit(q, who as any, 'accept', 'treatment_plan', planId, `Option "${o.name}" accepted by ${b.name}; ${made} planned procedures created`);
  return { status: 'accepted', option: o.name, planned: made };
}

// ---------- geometry used by the cephalometric analysis and the implant safety check (plain maths, tested)
type P = [number, number];
const ang = (a: P, v: P, b: P) => { const x1 = a[0] - v[0], y1 = a[1] - v[1], x2 = b[0] - v[0], y2 = b[1] - v[1]; return (Math.acos(Math.max(-1, Math.min(1, (x1 * x2 + y1 * y2) / (Math.hypot(x1, y1) * Math.hypot(x2, y2) || 1)))) * 180) / Math.PI; };
const lineAng = (a1: P, a2: P, b1: P, b2: P) => { const d = ang([a2[0] - a1[0], a2[1] - a1[1]], [0, 0], [b2[0] - b1[0], b2[1] - b1[1]]); return d > 90 ? 180 - d : d; };
const segDist = (p: P, a: P, b: P) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
const r1 = (n: number) => Math.round(n * 10) / 10;
/** Steiner analysis from clicked landmarks. Norms are the classic adult values; they are a guide, not a diagnosis. */
export function steiner(pt: Record<string, P>) {
  const need = ['S', 'N', 'A', 'B', 'Go', 'Gn', 'U1T', 'U1A', 'L1T', 'L1A'], miss = need.filter((k) => !Array.isArray(pt[k])); if (miss.length) throw new BadRequestException(`Missing landmarks: ${miss.join(', ')}`);
  const SNA = ang(pt.S, pt.N, pt.A), SNB = ang(pt.S, pt.N, pt.B), side = Math.sign((pt.A[0] - pt.N[0]) * (pt.B[1] - pt.N[1]) - (pt.A[1] - pt.N[1]) * (pt.B[0] - pt.N[0])) || 1;
  const v = { SNA: r1(SNA), SNB: r1(SNB), ANB: r1(SNA - SNB), 'SN-GoGn': r1(lineAng(pt.S, pt.N, pt.Go, pt.Gn)), 'U1-NA': r1(lineAng(pt.U1A, pt.U1T, pt.N, pt.A)), 'L1-NB': r1(lineAng(pt.L1A, pt.L1T, pt.N, pt.B)), 'U1-L1': r1(180 - lineAng(pt.U1A, pt.U1T, pt.L1A, pt.L1T)) } as Record<string, number>; void side;
  const norm: Record<string, [number, number]> = { SNA: [82, 2], SNB: [80, 2], ANB: [2, 2], 'SN-GoGn': [32, 5], 'U1-NA': [22, 5], 'L1-NB': [25, 5], 'U1-L1': [131, 6] };
  const rows = Object.keys(v).map((k) => ({ measure: k, value: v[k], norm: norm[k][0], range: norm[k][1], reading: v[k] > norm[k][0] + norm[k][1] ? 'above' : v[k] < norm[k][0] - norm[k][1] ? 'below' : 'within' }));
  const cls = v.ANB > 4 ? 'Skeletal Class II pattern' : v.ANB < 0 ? 'Skeletal Class III pattern' : 'Skeletal Class I pattern';
  return { rows, summary: `${cls} (ANB ${v.ANB}°). ${v['SN-GoGn'] > 37 ? 'High angle (vertical grower).' : v['SN-GoGn'] < 27 ? 'Low angle (horizontal grower).' : 'Average vertical pattern.'}` };
}
/** Distances from a planned implant to marked structures, in mm. The implant is a rectangle: top centre, direction, diameter and length. */
export function implantCheck(b: any) {
  const mm = Number(b.mmPerPx); if (!(mm > 0)) throw new BadRequestException('Calibrate the picture first: the size of one pixel in mm is needed');
  const im = b.implant ?? {}, d = Number(im.diameter), len = Number(im.length), a = (Number(im.angle || 0) * Math.PI) / 180; if (!(d > 0 && len > 0) || !Array.isArray(im.top)) throw new BadRequestException('Place the implant first');
  const ux = Math.sin(a), uy = Math.cos(a), top: P = im.top, apex: P = [top[0] + (ux * len) / mm, top[1] + (uy * len) / mm], hx = (uy * d) / 2 / mm, hy = (-ux * d) / 2 / mm;
  const box: P[] = [[top[0] - hx, top[1] - hy], [top[0] + hx, top[1] + hy], [apex[0] + hx, apex[1] + hy], [apex[0] - hx, apex[1] - hy]], edges: [P, P][] = box.map((p, i) => [p, box[(i + 1) % 4]]);
  const cross = (o: P, p: P, r: P) => (p[0] - o[0]) * (r[1] - o[1]) - (p[1] - o[1]) * (r[0] - o[0]), hit = (p1: P, p2: P, p3: P, p4: P) => cross(p1, p2, p3) * cross(p1, p2, p4) < 0 && cross(p3, p4, p1) * cross(p3, p4, p2) < 0;
  const inside = (p: P) => box.every((q0, i) => cross(q0, box[(i + 1) % 4], p) >= 0) || box.every((q0, i) => cross(q0, box[(i + 1) % 4], p) <= 0);
  const margins: Record<string, number> = { nerve: 2, sinus: 1, root: 1.5, implant: 3, ...(b.margins ?? {}) }, out: any[] = [];
  for (const s of (b.structures ?? []) as { kind: string; points: P[] }[]) { if (!Array.isArray(s.points) || s.points.length < 1) continue; let best = Infinity;
    for (let j = 0; j < Math.max(1, s.points.length - 1); j++) { const p1 = s.points[j], p2 = s.points[Math.min(j + 1, s.points.length - 1)]; if (inside(p1) || inside(p2)) best = 0;
      for (const [e1, e2] of edges) best = hit(p1, p2, e1, e2) ? 0 : Math.min(best, segDist(p1, e1, e2), segDist(p2, e1, e2), segDist(e1, p1, p2), segDist(e2, p1, p2)); }
    const dist = r1(best * mm), margin = Number(margins[s.kind] ?? 1.5); out.push({ kind: s.kind, distance_mm: dist, margin_mm: margin, ok: dist >= margin }); }
  return { checks: out, safe: out.every((x) => x.ok), apex, note: 'Measured on a flat picture. A panoramic or periapical picture is magnified and distorted, so these distances are approximate. Confirm on CBCT before surgery.' };
}
/** Splits a dictated note into the fields of a visit note by the spoken headings, in English or Egyptian Arabic. */
export function structureNote(text: string, procedures: { id: string; name: string; name_ar?: string }[] = []) {
  const keys: [string, RegExp][] = [['complaint', /(chief complaint|complaint|الشكوى|بيشتكي من|شكوى المريض)/i], ['symptoms', /(symptoms|الأعراض|الاعراض)/i], ['findings', /(findings|examination|on examination|الفحص|بالفحص|الملاحظات)/i], ['diagnosis', /(diagnosis|التشخيص)/i],
    ['treatment', /(treatment done|treatment|procedure done|العلاج|اللي اتعمل|تم عمل)/i], ['next_plan', /(next visit|plan|follow up|الزيارة الجاية|الزيارة القادمة|الخطة|المتابعة)/i]];
  const hits: { k: string; at: number; end: number }[] = [];
  for (const [k, re] of keys) { const m = re.exec(text); if (m) hits.push({ k, at: m.index, end: m.index + m[0].length }); }
  hits.sort((a, b) => a.at - b.at); const out: Record<string, string> = {}, clean = (s: string) => s.replace(/^[\s:،,.\-]+|[\s،,.\-]+$/g, '').trim();
  if (!hits.length) out.findings = clean(text); else { if (hits[0].at > 0 && clean(text.slice(0, hits[0].at))) out.complaint = clean(text.slice(0, hits[0].at)); hits.forEach((h, i) => { const v = clean(text.slice(h.end, hits[i + 1]?.at ?? text.length)); if (v) out[h.k] = out[h.k] ? `${out[h.k]}. ${v}` : v; }); }
  const low = text.toLowerCase(); return { fields: out, procedures: procedures.filter((p) => low.includes(p.name.toLowerCase()) || (p.name_ar && text.includes(p.name_ar))).slice(0, 10) };
}

import { clinicStatement } from './labbilling';
/** Who is looking at the portal: a private link (it has an id and an expiry day) or a logged in portal session. Both see one patient of one clinic. */
export type PortalViewer = { org_id: string; patient_id: string; id?: string; expires_at?: any };
/** What the patient sees in the portal. The same for the private link and for the portal login. */
export function portalSummary(l: PortalViewer) {
  const pid = l.patient_id;
  return tx(guest(l), async (q) => { if (l.id) await q('update hub_links set views = views + 1 where id = $1', [l.id]);
    const [me] = await q(`select split_part(pe.full_name, ' ', 1) as first_name, p.file_no, p.no_marketing, o.name as clinic, o.name_ar as clinic_ar from patients p join persons pe on pe.id = p.person_id join organisations o on o.id = p.org_id where p.id = $1`, [pid]);
    return { ...me, expires_at: l.expires_at ?? null,
      appointments: await q(`select a.starts_at, a.status, u.name as doctor, b.name as branch from appointments a left join users u on u.id = a.doctor_id left join branches b on b.id = a.branch_id where a.patient_id = $1 and a.starts_at > now() - interval '1 hour' and a.deleted_at is null and a.status not in ('cancelled','no_show') order by a.starts_at limit 5`, [pid]),
      plans: (await q(`select id, title, note, options, status, accepted_option from treatment_plans where patient_id = $1 and deleted_at is null and status in ('presented','accepted') order by created_at desc limit 5`, [pid])).map((p) => ({ ...p, options: withTotals(p.options) })),
      invoices: await q(`select number, issued_at, total, paid, total - paid as balance from invoices where patient_id = $1 and deleted_at is null order by issued_at desc limit 10`, [pid]),
      reports: await q(`select title, impression, recommendations, signed_at from reports where patient_id = $1 and status = 'signed' and deleted_at is null order by signed_at desc limit 5`, [pid]),
      checkin: (await q(`select next_checkin, checkin_days from ortho_records where patient_id = $1 and deleted_at is null and checkin_days is not null order by created_at desc limit 1`, [pid]))[0] ?? null }; });
}
export function portalAddRequest(l: PortalViewer, b: any) {
  if (!['booking', 'reschedule', 'questionnaire', 'message'].includes(b?.kind)) throw new BadRequestException('Unknown request'); const body = JSON.stringify(b.body ?? {}); if (body.length > 8000) throw new BadRequestException('Too long');
  return tx(guest(l), async (q) => { const [n] = await q(`select count(*)::int as n from portal_requests where patient_id = $1 and created_at > now() - interval '1 day'`, [l.patient_id]); if (n.n >= 20) throw new BadRequestException('Too many requests today. Please call the clinic.');
    const [r] = await q('insert into portal_requests(org_id, patient_id, kind, body) values ($1,$2,$3,$4) returning id', [l.org_id, l.patient_id, b.kind, body]); await audit(q, guest(l), 'create', 'portal_request', r.id, b.kind); return r; });
}
export function portalAcceptPlan(l: PortalViewer, id: string, b: any) {
  return tx(guest(l), async (q) => { const [p] = await q('select id from treatment_plans where id = $1 and patient_id = $2', [id, l.patient_id]); if (!p) throw new NotFoundException(); return acceptPlan(q, guest(l), id, b); });
}
export function portalAddPhoto(l: PortalViewer, data: Buffer, mime: string) {
  if (!Buffer.isBuffer(data) || !data.length) throw new BadRequestException('No photo was sent'); if (!/^image\/(png|jpeg|webp)$/.test(mime)) throw new BadRequestException('Send a photo (JPEG, PNG or WebP)');
  return tx(guest(l), async (q) => { const [pt] = await q('select branch_id from patients where id = $1', [l.patient_id]);
    const [s] = await q(`insert into studies(org_id, branch_id, patient_id, kind, title, note) values ($1,$2,$3,'photo','Photo check in from the patient','Sent through the patient portal') returning id`, [l.org_id, pt.branch_id, l.patient_id]);
    await storeFile(q, { orgId: l.org_id }, s.id, `checkin-${new Date().toISOString().slice(0, 10)}.${mime.split('/')[1]}`, mime, data);
    await q(`update ortho_records set next_checkin = current_date + checkin_days where patient_id = $1 and checkin_days is not null and deleted_at is null`, [l.patient_id]);
    const [r] = await q(`insert into portal_requests(org_id, patient_id, kind, body) values ($1,$2,'photo_checkin',$3) returning id`, [l.org_id, l.patient_id, JSON.stringify({ study_id: s.id })]); return { id: r.id, study_id: s.id }; });
}

@Controller('api')
export class HubController {
  // ---------- 15. treatment plans
  @Perm('plans.view') @Get('plans/:id')
  plan(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [p] = await q(`select x.*, pe.full_name as patient, p.file_no, pe.phone, d.name as doctor from treatment_plans x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id left join users d on d.id = x.doctor_id where x.id = $1 and x.deleted_at is null`, [id]);
      if (!p) throw new NotFoundException(); return { ...p, options: withTotals(p.options), versions: await q('select v.version, v.saved_at, u.name as saved_by, jsonb_array_length(v.options) as options from plan_versions v left join users u on u.id = v.saved_by where v.plan_id = $1 order by v.version desc', [id]),
        links: await q(`select id, expires_at, views, revoked_at from hub_links where kind = 'plan' and ref_id = $1 order by created_at desc`, [id]) }; });
  }
  @Perm('plans.manage') @Post('plans/:id/share')
  planShare(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => { const [p] = await q('select patient_id, status, options from treatment_plans where id = $1 and deleted_at is null', [id]); if (!p) throw new NotFoundException(); if (!p.options.length) throw new BadRequestException('Add at least one option first');
      const token = await makeLink(q, a, 'plan', id, p.patient_id, Number(b.days) || 14); if (p.status === 'draft') await q(`update treatment_plans set status = 'presented' where id = $1`, [id]); await audit(q, a, 'create', 'plan_link', id); return { token }; });
  }
  @Perm('plans.manage') @Post('plans/:id/accept')
  planAccept(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => acceptPlan(q, a, id, b)); }
  @Perm('plans.manage') @Post('plans/:id/decline')
  planDecline(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await q(`update treatment_plans set status = 'declined' where id = $1 and status <> 'accepted'`, [id]); await audit(q, a, 'update', 'treatment_plan', id, 'declined'); return { ok: true }; }); }
  @Public() @Get('pub/plan/:token')
  async pubPlan(@Param('token') token: string) {
    const l = await openLink(token, 'plan');
    return tx(guest(l), async (q) => { const [p] = await q(`select x.title, x.note, x.options, x.status, x.accepted_option, x.accepted_at, o.name as clinic, o.name_ar as clinic_ar, split_part(pe.full_name, ' ', 1) as first_name, d.name as doctor from treatment_plans x join organisations o on o.id = x.org_id join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id left join users d on d.id = x.doctor_id where x.id = $1 and x.deleted_at is null`, [l.ref_id]);
      if (!p) throw new NotFoundException('This link is not valid any more'); await q('update hub_links set views = views + 1 where id = $1', [l.id]); return { ...p, options: withTotals(p.options) }; });
  }
  @Public() @Post('pub/plan/:token/accept')
  async pubPlanAccept(@Param('token') token: string, @Body() b: any) { const l = await openLink(token, 'plan'); return tx(guest(l), (q) => acceptPlan(q, guest(l), l.ref_id, b)); }

  // ---------- 14 and 23. reports
  @Perm('reports.manage') @Post('reports/:id/sign')
  sign(@CurrentAuth() a: Auth, @Param('id') id: string) {
    if (!a.isDoctor) throw new ForbiddenException('Only a dentist or radiologist can sign a report');
    return tx(a, async (q) => { const [r] = await q('select status, findings, impression from reports where id = $1 and deleted_at is null', [id]); if (!r) throw new NotFoundException(); if (r.status === 'signed') throw new BadRequestException('Already signed');
      if (!r.findings || !r.impression) throw new BadRequestException('Write the findings and the impression before signing'); await q(`update reports set status = 'signed', signed_by = $2, signed_at = now() where id = $1`, [id, a.userId]); await audit(q, a, 'sign', 'report', id); return { status: 'signed' }; });
  }

  // ---------- 16 to 19. designs: review by a consultant, cephalometric analysis, implant safety check
  @Perm('designs.manage') @Post('designs/:id/review-request')
  reviewRequest(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => { const [u] = await q('select u.id, u.name from users u where u.id = $1', [b.reviewer_id]); if (!u) throw new BadRequestException('Choose the consultant who will review');
      const [d] = await q(`update designs set status = 'review_requested', reviewer_id = $2, review_note = null where id = $1 and deleted_at is null returning title, patient_id`, [id, u.id]); if (!d) throw new NotFoundException();
      await q(`insert into tasks(org_id, title, assignee_id, due_on, status, priority, patient_id, created_by) values ($1,$2,$3, current_date + 2, 'open', 'high', $4, $5)`, [a.orgId, `Review plan: ${d.title}`, u.id, d.patient_id, a.userId]); await audit(q, a, 'update', 'design', id, `review requested from ${u.name}`); return { ok: true }; });
  }
  @Perm('designs.manage') @Post('designs/:id/review')
  review(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => { const [d] = await q('select reviewer_id, status from designs where id = $1 and deleted_at is null', [id]); if (!d) throw new NotFoundException(); if (d.status !== 'review_requested') throw new BadRequestException('No review was requested for this plan');
      if (d.reviewer_id !== a.userId) throw new ForbiddenException('Only the consultant who was asked can review this plan'); if (!b.approve && !b.note) throw new BadRequestException('Write what should change');
      await q(`update designs set status = $2, review_note = $3, reviewed_at = now() where id = $1`, [id, b.approve ? 'approved' : 'changes_requested', b.note || null]); await audit(q, a, 'review', 'design', id, b.approve ? 'approved' : 'changes requested'); return { status: b.approve ? 'approved' : 'changes_requested' }; });
  }
  @Perm('designs.view') @Post('ceph/steiner') ceph(@Body() b: any) { return steiner(b.points ?? {}); }
  /** One address for the three analyses. Steiner and Downs need only the landmarks; McNamara also needs the size of a pixel. */
  @Perm('designs.view') @Post('ceph/analyse')
  cephAnalyse(@Body() b: any) {
    const pts = b.points ?? {}; if (b.analysis === 'downs') return downs(pts); if (b.analysis === 'mcnamara') return mcnamara(pts, Number(b.mmPerPx));
    if (b.analysis && b.analysis !== 'steiner') throw new BadRequestException('Unknown analysis'); const r = steiner(pts); return { ...r, rows: r.rows.map((x: any) => ({ ...x, unit: '°' })) };
  }
  /** Two saved tracings of the same patient laid on each other, with the change of every measure between the two dates. */
  @Perm('designs.view') @Post('ceph/superimpose')
  cephSuper(@CurrentAuth() a: Auth, @Body() b: any) {
    return tx(a, async (q) => {
      const rows = await q(`select id, patient_id, title, data, created_at from designs where id = any($1::uuid[]) and kind = 'ceph' and deleted_at is null`, [[b.older_id, b.newer_id].filter(Boolean)]);
      const older = rows.find((r) => r.id === b.older_id), newer = rows.find((r) => r.id === b.newer_id); if (!older || !newer) throw new NotFoundException('Choose two saved tracings');
      if (older.patient_id !== newer.patient_id) throw new BadRequestException('The two tracings belong to different patients');
      const po = older.data?.points ?? {}, pn = b.points ?? newer.data?.points ?? {}, sup = superimpose(po, pn, older.data?.cal?.mmPerPx, b.mmPerPx ?? newer.data?.cal?.mmPerPx);
      const changes: any[] = [], add = (name: string, f: (p: any) => any) => { try { const x = f(po).rows, y = f(pn).rows; for (const r of y) { const o = x.find((k: any) => k.measure === r.measure); if (o) changes.push({ analysis: name, measure: r.measure, unit: r.unit ?? '°', older: o.value, newer: r.value, change: Math.round((r.value - o.value) * 10) / 10 }); } } catch { /* landmarks for this analysis are not all placed on both tracings */ } };
      add('Steiner', (p) => steiner(p)); add('Downs', (p) => downs(p));
      return { older: { id: older.id, title: older.title, date: older.created_at }, newer: { id: newer.id, title: newer.title, date: newer.created_at }, ...sup, changes };
    });
  }

  // ---------- 19, stage 2. Files exchanged with the lab's own design software, kept as versions of the design
  @Perm('designs.view') @Get('designs/:id')
  designOne(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [d] = await q(`select x.*, pe.full_name as patient, p.file_no, sf.name as file_name, sf.mime as file_mime from designs x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id left join study_files sf on sf.id = x.file_id where x.id = $1 and x.deleted_at is null`, [id]); if (!d) throw new NotFoundException(); return d; });
  }
  /** Records that the scan and the prescription were handed to the lab, and returns the prescription to download beside the scan file. */
  @Perm('designs.manage') @Post('designs/:id/export')
  designExport(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [d] = await q(`select x.*, p.file_no, sf.name as file_name from designs x join patients p on p.id = x.patient_id left join study_files sf on sf.id = x.file_id where x.id = $1 and x.kind = 'cad' and x.deleted_at is null for update of x`, [id]); if (!d) throw new NotFoundException();
      const line = { at: new Date().toISOString(), by: a.name }, data = { ...(d.data ?? {}), exports: [...(d.data?.exports ?? []), line] };
      await q('update designs set data = $2 where id = $1', [id, JSON.stringify(data)]); await audit(q, a, 'export', 'design', id, 'scan and prescription exported for the lab');
      return { exports: data.exports, prescription: { format: 'dental-hub-prescription-1', design: d.title, patient_file_no: d.file_no, scan_file: d.file_name, scan_file_id: d.file_id, margin_points: d.data?.margin ?? [], insertion_direction: d.data?.direction ?? null, notes: d.data?.notes ?? '', exported_at: line.at, exported_by: line.by } }; });
  }
  /** The place where the lab's design files of this design are kept: one scan study, created on first use. Files are uploaded to it with the normal upload address. */
  @Perm('designs.manage') @Post('designs/:id/files-study')
  designStudy(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [d] = await q(`select x.id, x.title, x.patient_id, x.data, p.branch_id from designs x join patients p on p.id = x.patient_id where x.id = $1 and x.kind = 'cad' and x.deleted_at is null for update of x`, [id]); if (!d) throw new NotFoundException();
      if (d.data?.files_study_id) return { study_id: d.data.files_study_id };
      const [s] = await q(`insert into studies(org_id, branch_id, patient_id, kind, title, note, created_by) values ($1,$2,$3,'scan',$4,'Design files received from the lab',$5) returning id`, [a.orgId, d.branch_id, d.patient_id, `Design files: ${d.title}`.slice(0, 200), a.userId]);
      await q('update designs set data = $2 where id = $1', [id, JSON.stringify({ ...(d.data ?? {}), files_study_id: s.id })]); return { study_id: s.id }; });
  }
  /** A design file received from the lab becomes the next version. Every version is kept. */
  @Perm('designs.manage') @Post('designs/:id/versions')
  designVersion(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => { const [d] = await q(`select data from designs where id = $1 and kind = 'cad' and deleted_at is null for update`, [id]); if (!d) throw new NotFoundException();
      const [f] = await q(`select id, name, mime, size from study_files where id = $1 and study_id = $2 and deleted_at is null`, [b.file_id, d.data?.files_study_id ?? null]); if (!f) throw new BadRequestException('Upload the design file first');
      if (!f.mime.startsWith('model/')) throw new BadRequestException('A design file must be an STL, PLY, OBJ or GLB file');
      const versions = [...(d.data?.versions ?? [])]; if (versions.some((v: any) => v.file_id === f.id)) throw new BadRequestException('This file is already a version');
      versions.push({ version: versions.length + 1, file_id: f.id, name: f.name, mime: f.mime, size: Number(f.size), note: b.note ? String(b.note).slice(0, 300) : null, by: a.name, at: new Date().toISOString(), approved: false });
      await q('update designs set data = $2, version = version + 1 where id = $1', [id, JSON.stringify({ ...(d.data ?? {}), versions })]); await audit(q, a, 'create', 'design_version', id, `version ${versions.length}: ${f.name}`); return { versions }; });
  }
  @Perm('designs.manage') @Post('designs/:id/versions/:n/approve')
  designApprove(@CurrentAuth() a: Auth, @Param('id') id: string, @Param('n') n: string) {
    if (!a.isDoctor) throw new ForbiddenException('Only a dentist can approve a design from the lab');
    return tx(a, async (q) => { const [d] = await q(`select data from designs where id = $1 and kind = 'cad' and deleted_at is null for update`, [id]); if (!d) throw new NotFoundException();
      const versions = (d.data?.versions ?? []) as any[]; if (!versions.some((v) => v.version === Number(n))) throw new NotFoundException('Unknown version');
      const next = versions.map((v) => ({ ...v, approved: v.version === Number(n), approved_by: v.version === Number(n) ? a.name : undefined, approved_at: v.version === Number(n) ? new Date().toISOString() : undefined }));
      await q('update designs set data = $2 where id = $1', [id, JSON.stringify({ ...(d.data ?? {}), versions: next })]); await audit(q, a, 'approve', 'design_version', id, `version ${n} approved`); return { versions: next }; });
  }
  /**
   * 19, stage 3. A crown shape from the tooth library, placed on the margin line by fixed rules (server/src/core/cad3.ts). Not AI.
   * It reads the saved margin points and insertion direction of a design, or takes them from the request. Contacts, bite and thickness are not checked.
   */
  @Perm('designs.view') @Post('cad/propose')
  cadPropose(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b?.design_id) return proposeForTooth(b?.margin, b?.direction, b?.tooth);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(b.design_id))) throw new NotFoundException();
    return tx(a, async (q) => { const [d] = await q(`select data from designs where id = $1 and kind = 'cad' and deleted_at is null`, [b.design_id]); if (!d) throw new NotFoundException(); return proposeForTooth(d.data?.margin, d.data?.direction, b.tooth); });
  }
  @Perm('designs.view') @Post('implant/check') implant(@Body() b: any) { return implantCheck(b); }

  /** Pictures of a patient that a design can be drawn on, and 3D scans for the restoration tool. */
  @Perm('imaging.view') @Get('patients/:id/pictures')
  pictures(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => q(`select f.id, f.name, f.mime, s.id as study_id, s.kind, s.taken_on, s.title from study_files f join studies s on s.id = f.study_id where s.patient_id = $1 and s.deleted_at is null and f.deleted_at is null and (f.mime like 'image/%' or f.mime like 'model/%') order by s.taken_on desc, f.created_at`, [id])); }

  // ---------- 20. case collaboration
  @Perm('cases.view') @Get('cases/:id')
  caseOne(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [c] = await q(`select x.*, pe.full_name as patient, p.file_no from cases x join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.id = $1 and x.deleted_at is null`, [id]); if (!c) throw new NotFoundException();
      return { ...c, comments: await q('select id, body, author, file_id, x, y, created_at from case_comments where case_id = $1 and deleted_at is null order by created_at', [id]),
        studies: await q(`select s.id, s.kind, s.title, s.taken_on, s.id = any($2::uuid[]) as attached, (select json_agg(json_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size)) from study_files f where f.study_id = s.id and f.deleted_at is null) as files from studies s where s.patient_id = $1 and s.deleted_at is null order by s.taken_on desc`, [c.patient_id, c.study_ids]),
        plans: await q('select id, title, status, version from treatment_plans where patient_id = $1 and deleted_at is null order by created_at desc', [c.patient_id]), designs: await q('select id, kind, title, status, version from designs where patient_id = $1 and deleted_at is null order by created_at desc', [c.patient_id]),
        guests: await q(`select id, label, expires_at, views, revoked_at from hub_links where kind = 'case' and ref_id = $1 order by created_at desc`, [id]) }; });
  }
  @Perm('cases.manage') @Post('cases/:id/studies')
  caseStudies(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, async (q) => { await q('update cases set study_ids = (select coalesce(array_agg(s.id), \'{}\') from studies s where s.id = any($2::uuid[]) and s.patient_id = cases.patient_id) where id = $1', [id, b.study_ids ?? []]); await audit(q, a, 'update', 'case', id, 'pictures attached'); return { ok: true }; }); }
  @Perm('cases.view') @Post('cases/:id/comments')
  comment(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!b.body || !String(b.body).trim()) throw new BadRequestException('Write the comment');
    return tx(a, async (q) => { const [c] = await q('select id from cases where id = $1 and deleted_at is null', [id]); if (!c) throw new NotFoundException(); const [r] = await q('insert into case_comments(org_id, case_id, body, author, user_id, file_id, x, y, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$5) returning id', [a.orgId, id, String(b.body).slice(0, 2000), a.name, a.userId, b.file_id || null, b.x ?? null, b.y ?? null]); return r; });
  }
  @Perm('cases.manage') @Post('cases/:id/invite')
  invite(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!b.label || String(b.label).trim().length < 2) throw new BadRequestException('Write the name of the person you invite');
    return tx(a, async (q) => { const [c] = await q('select patient_id from cases where id = $1 and deleted_at is null', [id]); if (!c) throw new NotFoundException(); const token = await makeLink(q, a, 'case', id, c.patient_id, Number(b.days) || 7, String(b.label).trim().slice(0, 80)); await audit(q, a, 'create', 'case_guest_link', id, b.label); return { token }; });
  }
  @Perm('cases.manage', 'plans.manage', 'portal.manage') @Post('links/:id/revoke')
  revoke(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await q('update hub_links set revoked_at = now() where id = $1 and org_id = $2', [id, a.orgId]); await audit(q, a, 'delete', 'hub_link', id); return { ok: true }; }); }
  /** What a guest sees: the case without the patient's name, the attached pictures and the comments. */
  @Public() @Get('pub/case/:token')
  async pubCase(@Param('token') token: string) {
    const l = await openLink(token, 'case');
    return tx(guest(l), async (q) => { const [c] = await q(`select x.title, x.kind, x.status, x.summary, x.study_ids, o.name as clinic, date_part('year', age(pe.birth_date))::int as age, pe.gender from cases x join organisations o on o.id = x.org_id join patients p on p.id = x.patient_id join persons pe on pe.id = p.person_id where x.id = $1 and x.deleted_at is null`, [l.ref_id]);
      if (!c) throw new NotFoundException('This link is not valid any more'); await q('update hub_links set views = views + 1 where id = $1', [l.id]);
      return { ...c, guest: l.label, expires_at: l.expires_at, comments: await q('select body, author, file_id, x, y, created_at from case_comments where case_id = $1 and deleted_at is null order by created_at', [l.ref_id]),
        files: await q('select f.id, f.name, f.mime, f.size from study_files f where f.study_id = any($1::uuid[]) and f.deleted_at is null order by f.created_at', [c.study_ids]) }; });
  }
  @Public() @Get('pub/case/:token/files/:id')
  async pubCaseFile(@Param('token') token: string, @Param('id') id: string, @Res() res: Response) {
    const l = await openLink(token, 'case');
    const f = await tx(guest(l), async (q) => (await q('select f.id, f.mime, f.name from study_files f join cases c on f.study_id = any(c.study_ids) where c.id = $1 and f.id = $2 and f.deleted_at is null', [l.ref_id, id]))[0]);
    const file = path.join(FILES_DIR, l.org_id, id); if (!f || !fs.existsSync(file)) throw new NotFoundException(); res.setHeader('Content-Type', f.mime); res.setHeader('Cache-Control', 'private, no-store'); fs.createReadStream(file).pipe(res);
  }
  @Public() @Post('pub/case/:token/comments')
  async pubComment(@Param('token') token: string, @Body() b: any) {
    const l = await openLink(token, 'case'); if (!b.body || !String(b.body).trim()) throw new BadRequestException('Write the comment');
    return tx(guest(l), async (q) => { const [r] = await q('insert into case_comments(org_id, case_id, body, author, file_id, x, y) values ($1,$2,$3,$4,$5,$6,$7) returning id', [l.org_id, l.ref_id, String(b.body).slice(0, 2000), `${l.label} (guest)`, b.file_id || null, b.x ?? null, b.y ?? null]); await audit(q, guest(l), 'create', 'case_comment', r.id, `guest ${l.label}`); return r; });
  }

  // ---------- 21. lab production
  @Perm('lab.manage') @Post('lab-orders/:id/produce')
  produce(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [o] = await q(`select o.*, p.file_no, org.name as clinic from lab_orders o join patients p on p.id = o.patient_id join organisations org on org.id = o.org_id where o.id = $1 and o.deleted_at is null`, [id]); if (!o) throw new NotFoundException(); if (o.lab_case_id) throw new BadRequestException('This order is already in production');
      await q('select pg_advisory_xact_lock(hashtext($1))', [`lab_cases:${a.orgId}`]);
      const [c] = await q(`insert into lab_cases(org_id, number, client, patient_ref, teeth, shade, due_on, price, note, lab_order_id, stage_log, created_by) values ($1, (select coalesce(max(number), 0) + 1 from lab_cases), $2, $3, $4, $5, $6, $7, $8, $9, jsonb_build_array(jsonb_build_object('stage', 'received', 'at', now(), 'by', $10::text)), $11) returning id, number`,
        [a.orgId, o.clinic, `File ${o.file_no} · order ${o.number}`, o.teeth, o.shade, o.due_on, o.cost, o.item, id, a.name, a.userId]);
      await q('update lab_orders set lab_case_id = $2 where id = $1', [id, c.id]); await audit(q, a, 'create', 'lab_case', c.id, `from lab order ${o.number}`); return c; });
  }
  @Perm('labprod.view') @Get('labprod/stats')
  labStats(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => ({
      clients: await q(`select client, count(*)::int as cases, sum(price) as billed, sum(paid) as paid, sum(price - paid) as balance from lab_cases where deleted_at is null and (cancelled_at is null or coalesce(cancel_charge, 0) > 0) group by 1 order by 3 desc`),
      clinics: await clinicStatement(q, a),   // linked clinics: invoiced, credited, paid, still owed, and delivered work not invoiced yet
      technicians: await q(`select coalesce(u.name, 'Unassigned') as technician, count(*)::int as cases, count(*) filter (where c.stage <> 'delivered')::int as open from lab_cases c left join users u on u.id = c.technician_id where c.deleted_at is null and c.cancelled_at is null group by 1 order by 2 desc`),
      totals: (await q(`select count(*)::int as cases, count(*) filter (where is_remake)::int as remakes, count(*) filter (where stage = 'delivered')::int as delivered, count(*) filter (where stage = 'delivered' and delivered_at::date <= due_on)::int as on_time, count(*) filter (where due_on < current_date and stage <> 'delivered')::int as late from lab_cases where deleted_at is null and cancelled_at is null`))[0] }));
  }

  // ---------- 22. faculty: supervisor sign off, progress, dean report
  @Perm('faculty.supervise') @Post('faculty/cases/:id/sign')
  facSign(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!a.isDoctor) throw new ForbiddenException('Only a supervisor who is a dentist can sign a step');
    const grade = b.grade == null || b.grade === '' ? null : Number(b.grade); if (grade != null && !(grade >= 0 && grade <= 100)) throw new BadRequestException('The grade is from 0 to 100');
    return tx(a, async (q) => { const [c] = await q('select steps, status from fac_cases where id = $1 and deleted_at is null for update', [id]); if (!c) throw new NotFoundException();
      const i = Number(b.step), steps = c.steps as any[]; if (!steps[i]) throw new BadRequestException('Unknown step'); if (steps[i].signed_by) throw new BadRequestException('This step is already signed');
      if (steps.slice(0, i).some((s) => !s.signed_by)) throw new BadRequestException('The earlier steps must be signed first');
      steps[i] = { ...steps[i], signed_by: a.name, signed_at: new Date().toISOString(), grade }; const done = steps.every((s) => s.signed_by), grades = steps.map((s) => s.grade).filter((g) => g != null);
      await q('update fac_cases set steps = $2, status = $3, grade = $4, supervisor_id = coalesce(supervisor_id, $5) where id = $1', [id, JSON.stringify(steps), done ? 'completed' : 'in_progress', done && grades.length ? grades.reduce((x, y) => x + y, 0) / grades.length : null, a.userId]);
      await audit(q, a, 'sign', 'student_case', id, `step ${i + 1}: ${steps[i].name}`); return { status: done ? 'completed' : 'in_progress', steps }; });
  }
  @Perm('faculty.view') @Get('faculty/progress')
  facProgress(@CurrentAuth() a: Auth, @Query('student') student?: string) {
    return tx(a, (q) => q(`select s.id as student_id, s.name as student, s.level, r.id as requirement_id, r.department, r.title, r.quota, count(c.id) filter (where c.status = 'completed')::int as done, count(c.id) filter (where c.status in ('assigned','in_progress'))::int as running
      from fac_students s join fac_requirements r on r.deleted_at is null and (r.level is null or r.level = s.level) left join fac_cases c on c.student_id = s.id and c.requirement_id = r.id and c.deleted_at is null
      where s.deleted_at is null and ($1::uuid is null or s.id = $1) group by s.id, r.id order by s.name, r.department, r.title`, [student || null]));
  }
  @Perm('faculty.view') @Get('faculty/dean')
  dean(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => ({
      behind: await q(`select s.name as student, s.level, sum(r.quota)::int as required, coalesce(sum(d.done), 0)::int as done, round(100.0 * coalesce(sum(d.done), 0) / nullif(sum(r.quota), 0))::int as percent from fac_students s join fac_requirements r on r.deleted_at is null and (r.level is null or r.level = s.level)
        left join lateral (select least(count(*), r.quota)::int as done from fac_cases c where c.student_id = s.id and c.requirement_id = r.id and c.status = 'completed' and c.deleted_at is null) d on true where s.deleted_at is null group by s.id order by 5 nulls first, 1 limit 50`),
      supervisors: await q(`select u.name as supervisor, count(*)::int as cases, count(*) filter (where c.status in ('assigned','in_progress'))::int as open from fac_cases c join users u on u.id = c.supervisor_id where c.deleted_at is null group by 1 order by 2 desc`),
      waiting: await q(`select r.department, count(*)::int as waiting from fac_cases c join fac_requirements r on r.id = c.requirement_id where c.status = 'assigned' and c.deleted_at is null group by 1 order by 2 desc`) }));
  }

  // ---------- 23. radiology centre numbers
  @Perm('radiology.view') @Get('radiology/stats')
  radStats(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => ({ dentists: await q(`select dentist, count(*)::int as referrals, sum(price) as revenue, count(*) filter (where status = 'delivered')::int as delivered from rad_referrals where deleted_at is null and status <> 'cancelled' group by 1 order by 2 desc limit 50`),
      totals: (await q(`select count(*)::int as referrals, round(avg(extract(epoch from (reported_at - created_at)) / 3600) filter (where reported_at is not null)::numeric, 1) as avg_hours_to_report, count(*) filter (where status in ('booked','checked_in','acquired'))::int as waiting_report from rad_referrals where deleted_at is null and status <> 'cancelled'`))[0] }));
  }

  // ---------- 24. patient portal
  @Perm('portal.manage') @Post('patients/:id/portal-link')
  portalLink(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { const [p] = await q('select id from patients where id = $1', [id]); if (!p) throw new NotFoundException(); const token = await makeLink(q, a, 'portal', id, id, 30); await audit(q, a, 'create', 'portal_link', id); return { token }; }); }
  @Perm('patients.edit') @Post('patients/:id/marketing')
  marketing(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, async (q) => { await q('update patients set no_marketing = $2 where id = $1', [id, !b.allow]); await audit(q, a, 'update', 'patient', id, b.allow ? 'marketing messages allowed' : 'opted out of marketing messages'); return { no_marketing: !b.allow }; }); }
  @Public() @Get('pub/portal/:token')
  async portal(@Param('token') token: string) { return portalSummary(await openLink(token, 'portal')); }
  @Public() @Post('pub/portal/:token/requests')
  async portalRequest(@Param('token') token: string, @Body() b: any) { return portalAddRequest(await openLink(token, 'portal'), b); }
  @Public() @Post('pub/portal/:token/plans/:id/accept')
  async portalAccept(@Param('token') token: string, @Param('id') id: string, @Body() b: any) { return portalAcceptPlan(await openLink(token, 'portal'), id, b); }
  /** A photo sent by the patient (orthodontic or after surgery check in). It lands in the Gallery and moves the next check in date forward. */
  @Public() @Post('pub/portal/:token/photo')
  async portalPhoto(@Param('token') token: string, @Req() req: Request) { return portalAddPhoto(await openLink(token, 'portal'), req.body as Buffer, String(req.headers['content-type'] || '')); }

  // ---------- 25. tax e-invoice document. It is prepared here; sending it needs the clinic's own tax registration and signing device.
  @Perm('einvoice.view') @Get('invoices/:id/eta')
  eta(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [i] = await q(`select i.number, i.issued_at, i.total, pe.full_name, o.name, o.settings from invoices i join patients p on p.id = i.patient_id join persons pe on pe.id = p.person_id join organisations o on o.id = i.org_id where i.id = $1 and i.deleted_at is null`, [id]); if (!i) throw new NotFoundException();
      const lines = await q('select description, qty, unit_price, discount, total from invoice_lines where invoice_id = $1', [id]), st = i.settings ?? {}, missing: string[] = [];
      if (!st.tax_id) missing.push('Tax registration number of the clinic (Settings, Clinic profile)'); if (!st.activity_code) missing.push('Tax activity code of the clinic'); missing.push('Item codes (EGS or GS1) for each procedure', 'The signing certificate (USB token) of the clinic, used to sign and send', 'Whether this taxpayer must issue an e-invoice or an e-receipt: Pending source');
      const n = (v: any) => Math.round(Number(v) * 100000) / 100000;
      return { submitted: false, missing, document: { issuer: { type: 'B', id: st.tax_id ?? '', name: i.name, address: { country: 'EG', governate: st.governate ?? '', regionCity: st.city ?? '', street: st.address ?? '', buildingNumber: st.building ?? '' } },
        receiver: { type: 'P', id: '', name: i.full_name, address: { country: 'EG' } }, documentType: 'I', documentTypeVersion: '1.0', dateTimeIssued: new Date(i.issued_at).toISOString().slice(0, 19) + 'Z', taxpayerActivityCode: st.activity_code ?? '', internalID: String(i.number),
        invoiceLines: lines.map((l, k) => ({ description: l.description, itemType: 'EGS', itemCode: '', unitType: 'EA', quantity: n(l.qty), internalCode: String(k + 1), salesTotal: n(l.qty * l.unit_price), total: n(l.total), valueDifference: 0, totalTaxableFees: 0, netTotal: n(l.total), itemsDiscount: 0, unitValue: { currencySold: 'EGP', amountEGP: n(l.unit_price) }, discount: { rate: 0, amount: n(l.discount) }, taxableItems: [] })),
        totalSalesAmount: n(lines.reduce((s, l) => s + l.qty * l.unit_price, 0)), totalDiscountAmount: n(lines.reduce((s, l) => s + Number(l.discount), 0)), netAmount: n(i.total), taxTotals: [], totalAmount: n(i.total), extraDiscountAmount: 0, totalItemsDiscountAmount: 0 } }; });
  }

  // ---------- 26. campaigns: prepared here, sent by a person through WhatsApp or SMS
  @Perm('campaigns.manage') @Post('campaigns/:id/build')
  build(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [c] = await q('select * from campaigns where id = $1 and deleted_at is null', [id]); if (!c) throw new NotFoundException(); const s = c.segment ?? {}, months = Number(s.no_visit_months) || 0;
      await q(`delete from campaign_messages where campaign_id = $1 and status = 'pending'`, [id]);
      const rows = await q(`insert into campaign_messages(org_id, campaign_id, patient_id, phone, body) select p.org_id, $1, p.id, pe.phone, replace(replace($2, '{name}', split_part(pe.full_name, ' ', 1)), '{clinic}', o.name) from patients p join persons pe on pe.id = p.person_id join organisations o on o.id = p.org_id
        where p.deleted_at is null and not p.no_marketing and pe.phone is not null and ($3::uuid is null or p.branch_id = $3) and ($4::text is null or pe.gender = $4)
          and ($5 = 0 or not exists (select 1 from appointments ap where ap.patient_id = p.id and ap.starts_at > now() - make_interval(months => $5)))
          and not exists (select 1 from campaign_messages m where m.campaign_id = $1 and m.patient_id = p.id) order by p.file_no limit 500 returning id`, [id, c.body, s.branch_id || null, s.gender || null, months]);
      await q(`update campaigns set status = 'built' where id = $1`, [id]); await audit(q, a, 'update', 'campaign', id, `${rows.length} messages prepared`); return { prepared: rows.length }; });
  }
  @Perm('campaigns.view') @Get('campaigns/:id/messages')
  messages(@CurrentAuth() a: Auth, @Param('id') id: string, @Query('status') status?: string) {
    return tx(a, (q) => q(`select m.id, m.phone, m.body, m.status, m.sent_at, pe.full_name as patient, m.patient_id from campaign_messages m join patients p on p.id = m.patient_id join persons pe on pe.id = p.person_id where m.campaign_id = $1 and ($2::text is null or m.status = $2) order by m.status, pe.full_name limit 100`, [id, status || null]));
  }
  @Perm('campaigns.manage') @Post('campaign-messages/:id')
  mark(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!['sent', 'skipped', 'pending'].includes(b.status)) throw new BadRequestException('Unknown status');
    return tx(a, async (q) => { const [m] = await q(`update campaign_messages set status = $2, sent_at = case when $2 = 'sent' then now() end, sent_by = $3 where id = $1 returning campaign_id`, [id, b.status, a.userId]); if (!m) throw new NotFoundException();
      await q(`update campaigns set status = case when not exists (select 1 from campaign_messages where campaign_id = $1 and status = 'pending') then 'finished' else 'built' end where id = $1`, [m.campaign_id]); return { ok: true }; });
  }

  // ---------- 27. dictated notes
  @Perm('encounters.manage', 'encounters.view') @Post('notes/structure')
  structure(@CurrentAuth() a: Auth, @Body() b: any) { const text = String(b.text ?? '').slice(0, 6000); if (text.trim().length < 3) throw new BadRequestException('Nothing was dictated'); return tx(a, async (q) => structureNote(text, await q('select id, name, name_ar from procedures where deleted_at is null'))); }

  // ---------- numbers for the Analytics page
  @Perm('analytics.view') @Get('analytics/hub')
  hub(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => ({
      plans: await q(`select coalesce(d.name, 'No doctor') as doctor, count(*) filter (where x.status in ('presented','accepted','declined'))::int as presented, count(*) filter (where x.status = 'accepted')::int as accepted from treatment_plans x left join users d on d.id = x.doctor_id where x.deleted_at is null group by 1 order by 2 desc`),
      ai: await q(`select f.model_key as engine, coalesce(u.name, 'Not reviewed') as doctor, count(*)::int as total, count(*) filter (where f.status in ('accepted','edited'))::int as accepted, count(*) filter (where f.status = 'rejected')::int as rejected from findings f left join users u on u.id = f.reviewed_by where f.deleted_at is null group by 1, 2 order by 1, 3 desc`),
      imaging: await q(`select kind, count(*)::int as studies from studies where deleted_at is null and created_at > now() - interval '30 days' group by 1 order by 2 desc`),
      portal: (await q(`select (select count(*)::int from hub_links where kind = 'portal') as links, (select coalesce(sum(views), 0)::int from hub_links where kind = 'portal') as opens, (select count(*)::int from portal_requests where deleted_at is null) as requests`))[0],
      lab: (await q(`select count(*)::int as cases, count(*) filter (where stage = 'delivered')::int as delivered, count(*) filter (where stage = 'delivered' and delivered_at::date <= due_on)::int as on_time, count(*) filter (where is_remake)::int as remakes from lab_cases where deleted_at is null`))[0],
      radiology: (await q(`select count(*)::int as referrals, round(avg(extract(epoch from (reported_at - created_at)) / 3600) filter (where reported_at is not null)::numeric, 1) as avg_hours_to_report, count(*) filter (where status in ('booked','checked_in','acquired'))::int as waiting_report from rad_referrals where deleted_at is null and status <> 'cancelled'`))[0],
      faculty: (await q(`select coalesce(sum(r.quota), 0)::int as required, coalesce(sum(d.done), 0)::int as done from fac_students s join fac_requirements r on r.deleted_at is null and (r.level is null or r.level = s.level)
        left join lateral (select least(count(*), r.quota)::int as done from fac_cases c where c.student_id = s.id and c.requirement_id = r.id and c.status = 'completed' and c.deleted_at is null) d on true where s.deleted_at is null`))[0] }));
  }
}
