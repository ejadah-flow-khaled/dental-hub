/**
 * The demo tour (docs/DEMO-TOUR.md): one sample patient of the sample clinic, with every record the seven steps of the "Tour" button open:
 * a visit today, the X-rays, an implant plan on the CBCT, a smile design, a crown design with its check, a lab order and a portal login.
 *
 * Nothing here is a made up result. The patient's records are sample inputs (the dentist's clicks, a lab order as the clinic would type it);
 * every number the screens show from them is worked out here by the same server code the screens call:
 *  - the arch of the CBCT is suggested by the rule of the CBCT tools, the canal is found by the canal search, the distances and the bone
 *    thickness are measured by the implant check (server/src/core/cbct2.ts, implant3d.ts);
 *  - the face points come from the face model, run on its helper thread (core/facemodel.ts);
 *  - the crown is placed by the rules of the tooth library (core/cad3.ts) and checked by distances (core/cad4.ts);
 *  - the cost of the lab order is the last cost the clinic paid that lab for the same item.
 * Sample files that are not this patient keep the credit line they already carry: the CBCT is the geometric phantom, the face photo a NASA
 * portrait, the 3D scan the BodyParts3D anatomy atlas, the X-rays come from published datasets (SOURCES.md).
 * A part whose sample file is not installed (the CBCT and the 3D scan come in the separate media zip) is left out, and the tour says so.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Worker } from 'worker_threads';
import { hashPassword } from '../core/auth';
import { normPhone } from '../modules/portal.controller';
import { FILES_DIR } from '../modules/records.controller';
import { loadSlice, openScan } from '../modules/implant3d.controller';
import { DEFAULT_MARGINS as MARGINS, Slices, checkPlan } from '../core/implant3d';
import { boneLevels, findCanal, smoothCurve, suggestArch } from '../core/cbct2';
import { crownMatrix, proposeForTooth } from '../core/cad3';
import { Tris, checkCrown, moveTris, parseStl, writeStl } from '../core/cad4';
import { FACE_MODEL, FaceAnswer, faceModelVersion } from '../core/facemodel';
import { DIRECTION_36, MARGIN_36, NEIGHBOURS_36, OUTLINE_CENTRES, TOUR_TOOTH, V3 } from './tour_marks';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
export const TOUR_TITLES = { implant: 'Implant 36 on CBCT', smile: 'Smile design', cad: 'Crown 36' };
/** The implant the sample dentist placed on the phantom: in its left leg, 4 x 8 mm, the same place as scripts/check-cbct2.py. Inputs, in mm of the scan. */
const IMPLANT = { tooth: TOUR_TOOTH, diameter: 4, length: 8, entry: [12, 36, 17.6] as V3, tip: [12, 36, 9.6] as V3 };
/** The axial slice the arch is suggested on, in mm from the lowest slice: the height of the phantom's jaw. */
const ARCH_Z_MM = 12;
const CROWN_DIRS = [path.join(__dirname, '../../../web/public/crowns'), path.join(__dirname, '../../../web/dist/crowns'), path.join(__dirname, '../../web/public/crowns'), path.join(__dirname, '../../web/dist/crowns')];

/**
 * Books the tour patient's visit for today, in the first free half hour from now in a room of the patient's branch (the implant room first),
 * between 09:00 and 20:00 Cairo time. When the day is over it takes the last free half hour of the day. Used by the seed and by the tour's
 * "Book today's visit" button, so a tour shown on another day still starts at reception.
 */
export async function bookTourVisit(q: Q, orgId: string, patientId: string, byUser: string | null): Promise<string | null> {
  const [p] = await q('select branch_id, assigned_doctor_id from patients where id = $1', [patientId]); if (!p) return null;
  const rooms: any[] = await q(`select id from rooms where branch_id = $1 order by (specialty = 'Implantology') desc, sort`, [p.branch_id]);
  const [vt] = await q(`select id from visit_types where name = 'Implant' limit 1`);
  const [doc] = await q(`select u.id from users u join memberships m on m.user_id = u.id where m.org_id = $1 and m.is_doctor and m.deleted_at is null order by (u.email like 'dr.hany@%') desc, u.email limit 1`, [orgId]);
  const minutes = 30;
  // the half hours of today in Cairo, from 09:00 to 20:00, those still ahead first, then the past ones from the latest back
  const slots: any[] = await q(`select s, s >= now() as ahead from generate_series(((now() at time zone 'Africa/Cairo')::date + time '09:00') at time zone 'Africa/Cairo', ((now() at time zone 'Africa/Cairo')::date + time '20:00') at time zone 'Africa/Cairo', interval '30 minutes') s order by (s >= now()) desc, case when s >= now() then extract(epoch from s) else -extract(epoch from s) end`);
  for (const { s } of slots) for (const r of rooms) {
    const ends = new Date(+new Date(s) + minutes * 60000).toISOString();
    const busy = await q(`select 1 from appointments where room_id = $1 and deleted_at is null and status not in ('canceled','no_show','note','waiting_list') and starts_at < $3 and ends_at > $2 limit 1`, [r.id, new Date(s).toISOString(), ends]);
    if (busy.length) continue;
    const [a] = await q(`insert into appointments(org_id, branch_id, patient_id, doctor_id, room_id, visit_type_id, starts_at, ends_at, status, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,'confirmed',$9,$10) returning id`,
      [orgId, p.branch_id, patientId, doc?.id ?? p.assigned_doctor_id ?? null, r.id, vt?.id ?? null, new Date(s).toISOString(), ends, 'Implant 36: plan review, smile design and crown', byUser]);
    await q('insert into appointment_status_log(org_id, appointment_id, to_status, by_user) values ($1,$2,$3,$4)', [orgId, a.id, 'confirmed', byUser]);
    return a.id;
  }
  return null;
}

/** The face model on its own helper thread, as the server runs it, so the seed does not load it into the main thread. Null when it is not installed or fails. */
async function facePoints(file: string): Promise<{ answer: FaceAnswer; w: number; h: number } | null> {
  if (!faceModelVersion()) return null;
  let jpeg: any; try { jpeg = require('jpeg-js'); } catch { return null; }
  const pic = jpeg.decode(fs.readFileSync(file), { useTArray: true, formatAsRGBA: false }), w = pic.width, h = pic.height;
  if (Math.max(w, h) > 640) return null;   // the server's limit; the sample portrait is 512 x 512
  const worker = new Worker(path.join(__dirname, '../core/face.worker.js'));
  try {
    const answer = await new Promise<FaceAnswer>((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('The face model took too long')), 120000);
      worker.once('message', (m: any) => { clearTimeout(timer); if (m.answer) ok(m.answer); else fail(new Error(m.error ?? 'unknown')); });
      worker.once('error', (e) => { clearTimeout(timer); fail(e); });
      const rgb = new Uint8Array(pic.data.length); rgb.set(pic.data); worker.postMessage({ id: 1, w, h, rgb }, [rgb.buffer]);
    });
    return answer.found ? { answer, w, h } : null;
  } catch { return null; } finally { await worker.terminate(); }
}

/** The upper teeth of the anatomy atlas as their own scan: the file is split into connected pieces and each piece goes to the tooth whose outline centre is nearest (as scripts/check-cad4.py does). */
function upperTeeth(atlas: Tris): Tris {
  const n = atlas.length / 9, up = new Int32Array(n), idx = new Map<string, number>(); for (let i = 0; i < n; i++) up[i] = i;
  const find = (a: number): number => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const o = i * 9 + k * 3, key = `${Math.round(atlas[o] * 1e5)},${Math.round(atlas[o + 1] * 1e5)},${Math.round(atlas[o + 2] * 1e5)}`, j = idx.get(key); if (j === undefined) idx.set(key, i); else up[find(i)] = find(j); }
  const pieces = new Map<number, number[]>(); for (let i = 0; i < n; i++) { const r = find(i); const l = pieces.get(r); if (l) l.push(i); else pieces.set(r, [i]); }
  const centres = Object.entries(OUTLINE_CENTRES), keep: number[] = [];
  for (const ids of pieces.values()) {
    const c = [0, 1, 2].map((k) => ids.reduce((s, i) => s + atlas[i * 9 + k] + atlas[i * 9 + 3 + k] + atlas[i * 9 + 6 + k], 0) / (3 * ids.length));
    let best = '', d = Infinity; for (const [tooth, p] of centres) { const e = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (e < d) { d = e; best = tooth; } }
    if (best[0] === '1' || best[0] === '2') keep.push(...ids);
  }
  const out = new Float32Array(keep.length * 9); keep.forEach((t, j) => out.set(atlas.subarray(t * 9, t * 9 + 9), j * 9)); return out;
}

export async function seedTour(c: any, orgId: string, password: string): Promise<{ patient_id: string; parts: Record<string, boolean> } | null> {
  const q: Q = (sql, params = []) => c.query(sql, params).then((r: any) => r.rows);
  await q("select set_config('app.org_id', $1, true)", [orgId]);
  const [it] = await q(`select u.id from users u join memberships m on m.user_id = u.id where m.org_id = $1 and u.email like 'it@%' limit 1`, [orgId]);
  const [dr] = await q(`select u.id from users u join memberships m on m.user_id = u.id where m.org_id = $1 and m.is_doctor order by (u.email like 'dr.hany@%') desc, u.email limit 1`, [orgId]);
  const by = dr?.id ?? it?.id ?? null;
  // the patient: the one the sample files were given to (seed2.ts gives the face photo and the CBCT to one patient of today), else a patient of today
  const [pat] = await q(`select patient_id from (
      (select s.patient_id, 1 as o from studies s where s.title like 'Sample portrait for the smile design tool%' and s.deleted_at is null order by s.created_at limit 1)
      union all (select s.patient_id, 2 from studies s where s.kind = 'cbct' and s.title like 'CBCT test phantom%' and s.deleted_at is null order by s.created_at limit 1)
      union all (select ap.patient_id, 3 from appointments ap where ap.patient_id is not null and ap.deleted_at is null and ap.starts_at::date = current_date order by ap.starts_at limit 1)) x order by o limit 1`);
  if (!pat) return null;
  const patientId: string = pat.patient_id, parts: Record<string, boolean> = {};
  const fileOf = (id: string) => path.join(FILES_DIR, orgId, id);
  /** One part of the tour in its own savepoint: when it fails (a sample file is missing or unreadable) only that part is left out. */
  const part = async <T>(name: string, fn: () => Promise<T | null>): Promise<T | null> => {
    await q(`savepoint tour_${name}`);
    try { const v = await fn(); await q(`release savepoint tour_${name}`); return v; }
    catch (e: any) { await q(`rollback to savepoint tour_${name}`); console.log(`Tour: the ${name} step was left out (${String(e?.message ?? e).slice(0, 160)})`); return null; }
  };
  const studyOf = async (where: string) => (await q(`select s.id, s.branch_id from studies s where s.patient_id = $1 and s.deleted_at is null and ${where} order by s.created_at limit 1`, [patientId]))[0];

  // 1. the visit of today
  // a visit the sample data already gave this patient today is the tour's visit; otherwise one is booked
  const [already] = await q(`select id from appointments where patient_id = $1 and deleted_at is null and status not in ('canceled','no_show','note','waiting_list') and (starts_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date order by starts_at limit 1`, [patientId]);
  const appointmentId = already?.id ?? await part('visit', () => bookTourVisit(q, orgId, patientId, by)); parts.visit = !!appointmentId;

  // 3. the implant plan on the CBCT: arch suggested by the rule, canal found by the search and accepted, one implant, measured
  let implantId: string | null = null;
  const cbct = await studyOf(`s.kind = 'cbct'`);
  if (cbct) {
    const files: any[] = await q(`select id from study_files where study_id = $1 and deleted_at is null and mime = 'application/dicom' order by name`, [cbct.id]);
    if (files.length >= 2 && files.every((f) => fs.existsSync(fileOf(f.id)))) {
      implantId = await part('implant', async () => {
        const scan = await openScan(`${orgId}:${cbct.id}:${files.length}:tour`, files.map((f) => fileOf(f.id))), loaded = new Map<number, Float32Array>();
        for (let k = 0; k < scan.nz; k++) loaded.set(k, await loadSlice(scan.heads[k]));
        const grid = { nx: scan.nx, ny: scan.ny, nz: scan.nz, dx: scan.dx, dy: scan.dy, dz: scan.dz }, slices: Slices = { ...grid, slice: (k) => loaded.get(k) ?? null };
        const all: number[] = []; for (const v of loaded.values()) for (let i = 0; i < v.length; i += 3) all.push(v[i]); const levels = boneLevels(all);
        const curvePts = suggestArch(slices, ARCH_Z_MM, levels.bone), found = findCanal(slices, smoothCurve(curvePts), levels);
        const canals = found.canals.map((k, i) => ({ side: k.side, diameter: k.diameter, points: k.points, auto: true, accepted: i === 0, confidence: k.confidence }));
        const plan: any = { cbct: { study_id: cbct.id, voxel_mm: [scan.dx, scan.dy, scan.dz], size: [scan.nx, scan.ny, scan.nz] }, implants: [{ id: 'i-tour-36', ...IMPLANT }], canals, marks: [], margins: { ...MARGINS }, curve: { points: curvePts, slab: 10, suggested: true } };
        const result = { ...checkPlan({ study_id: cbct.id, implants: plan.implants, canals, marks: [], margins: plan.margins, curve: plan.curve }, grid, slices), scan: { voxel_mm: [scan.dx, scan.dy, scan.dz], size: [scan.nx, scan.ny, scan.nz], spacing_known: scan.spacingKnown, slices_left_out: scan.skipped } };
        const res = (result as any).implants?.[0], worst = res?.checks?.length ? [...res.checks].sort((a: any, b: any) => a.distance_mm - a.margin_mm - (b.distance_mm - b.margin_mm))[0] : null;
        const summary = `${IMPLANT.tooth}: ${IMPLANT.diameter} x ${IMPLANT.length} mm${worst ? `, ${worst.kind} ${worst.distance_mm} mm ${worst.ok ? 'ok' : 'under the margin'}` : ', nothing marked nearby'}`;
        const [{ id }] = await q(`insert into designs(org_id, patient_id, kind, title, file_id, data, summary, created_by) values ($1,$2,'implant',$3,$4,$5,$6,$7) returning id`, [orgId, patientId, TOUR_TITLES.implant, files[0].id, JSON.stringify({ ...plan, result }), summary, by]);
        return id as string;
      });
    }
  }
  parts.implant = !!implantId;

  // 4. the smile design on the face photo: the points come from the face model
  let smileId: string | null = null;
  const photo = await studyOf(`s.kind = 'photo' and s.title like 'Sample portrait%'`);
  if (photo) {
    const [f] = await q(`select id, name from study_files where study_id = $1 and deleted_at is null and mime like 'image/%' order by name limit 1`, [photo.id]);
    if (f && fs.existsSync(fileOf(f.id))) {
      const got = await facePoints(fileOf(f.id)), data: any = { points: {}, structures: [], cal: null, implant: null, smile: { width: 8.5, y: 0, shade: 0, opacity: 0.55, show: true } };
      if (got) {
        const { answer: a, w, h } = got, at = (p: { x: number; y: number }) => [Math.round(p.x * w), Math.round(p.y * h)], P = a.points!;
        const px = { p1: at(P.pupil_left), p2: at(P.pupil_right), c1: at(P.mouth_left), c2: at(P.mouth_right), mid: [P.between_eyes, P.nose_tip, P.upper_lip, P.chin].map(at), upper: (a.upper_lip_line ?? []).map(at), lower: (a.lower_lip_line ?? []).map(at) };
        data.points = { p1: px.p1, p2: px.p2, c1: px.c1, c2: px.c2 };
        data.face = { mid: px.mid, upper: px.upper, lower: px.lower, confidence: a.confidence, ms: a.ms, model: { key: FACE_MODEL.key, name: FACE_MODEL.name, version: faceModelVersion(), licence: FACE_MODEL.licence, source: FACE_MODEL.source, runs_on: FACE_MODEL.runs_on }, straightened: a.straightened, orig: px };
      } else console.log('Tour: the face model did not run, so the smile design has no points yet (the tour asks to press "Find the face points").');
      [{ id: smileId }] = await q(`insert into designs(org_id, patient_id, kind, title, file_id, data, summary, created_by) values ($1,$2,'smile',$3,$4,$5,$6,$7) returning id`,
        [orgId, patientId, TOUR_TITLES.smile, f.id, JSON.stringify({ ...data, result: null }), `Smile guide: central width ${data.smile.width}%, shade ${data.smile.shade}`, by]);
    }
  }
  parts.smile = !!smileId;

  // 5. the crown on tooth 36 of the 3D scan: placed by the library rules and checked against the neighbours and the upper teeth
  let cadId: string | null = null;
  const scanStudy = await studyOf(`s.kind = 'scan'`);
  const [atlasFile] = scanStudy ? await q(`select id from study_files where study_id = $1 and deleted_at is null and name = 'teeth-atlas.stl'`, [scanStudy.id]) : [];
  const crownDir = CROWN_DIRS.find((d) => fs.existsSync(path.join(d, `${TOUR_TOOTH}.stl`)));
  if (scanStudy && atlasFile && fs.existsSync(fileOf(atlasFile.id)) && crownDir) {
    cadId = await part('crown', async () => {
      const prop = proposeForTooth(MARGIN_36, DIRECTION_36, TOUR_TOOTH), adjust = { dx: 0, dy: 0, dz: 0, rot: 0, scale: 1, height: 1, flip: false }, matrix = crownMatrix(prop.transform, adjust);
      const crown: any = { tooth: prop.tooth, library_tooth: prop.library_tooth, file: prop.crown_file, base: prop.transform, adjust, matrix, fit: prop.fit, warnings: prop.warnings, method: 'rules', checked: { margin_outline: true, contacts: false, bite: false, thickness: false } };
      const [{ id: cadId }] = await q(`insert into designs(org_id, patient_id, kind, title, file_id, data, summary, created_by) values ($1,$2,'cad',$3,$4,$5,$6,$7) returning id`,
        [orgId, patientId, TOUR_TITLES.cad, atlasFile.id, JSON.stringify({ margin: MARGIN_36, direction: DIRECTION_36, notes: '' }), `${MARGIN_36.length} margin points, insertion direction set, crown shape proposal for tooth ${TOUR_TOOTH}`, by]);
      // the scan of the opposing jaw goes to the design's own files study, as the screen does when a file is added there
      const atlas = parseStl(fs.readFileSync(fileOf(atlasFile.id))), upper = upperTeeth(atlas), stl = writeStl(upper);
      const [s] = await q(`insert into studies(org_id, branch_id, patient_id, kind, title, note, created_by) values ($1,$2,$3,'scan',$4,'Design files received from the lab',$5) returning id`, [orgId, scanStudy.branch_id, patientId, `Design files: ${TOUR_TITLES.cad}`, by]);
      const [opp] = await q('insert into study_files(org_id, study_id, name, mime, size, sha256, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [orgId, s.id, 'upper-teeth-of-the-atlas.stl', 'model/stl', stl.length, crypto.createHash('sha256').update(stl).digest('hex'), by]);
      fs.mkdirSync(path.join(FILES_DIR, orgId), { recursive: true }); fs.writeFileSync(fileOf(opp.id), stl);
      const material = 'lithium_disilicate', mmu = 100;
      const r: any = checkCrown({ crown: moveTris(parseStl(fs.readFileSync(path.join(crownDir, `${prop.library_tooth}.stl`))), matrix), scan: atlas, opposing: upper, margin: MARGIN_36, axis: DIRECTION_36, neighbours: NEIGHBOURS_36, mmPerUnit: mmu, material });
      // saved the way the screen saves a check, with the same key, so the screen shows it as the check of this crown
      const key = JSON.stringify([matrix, MARGIN_36, DIRECTION_36, NEIGHBOURS_36, opp.id, material, String(mmu), {}]);
      crown.checked = { margin_outline: true, ...r.checked };
      crown.check = { key, at: new Date().toISOString(), method: r.method, note: r.note, material: r.material, material_source: r.material_source, mm_per_unit: r.units?.mm_per_unit ?? mmu, typed: {}, limits: r.limits, neighbours: NEIGHBOURS_36, opposing_file_id: opp.id,
        contacts: r.contacts, bite: { ...r.bite, spots: undefined }, thickness: { ...r.thickness, map: undefined }, undercut: { ...r.undercut, spots: undefined }, warnings: r.warnings, checked: r.checked };
      await q('update designs set data = $2 where id = $1', [cadId, JSON.stringify({ margin: MARGIN_36, direction: DIRECTION_36, notes: '', crown, files_study_id: s.id })]);
      return cadId as string;
    });
  }
  parts.cad = !!cadId;

  // 6. the lab order for that crown, to the digital lab, at the cost the clinic paid that lab last time for the same item
  const [lab] = await q(`select id from associates where kind = 'lab' and deleted_at is null order by (name = 'Cairo Digital Lab') desc, name limit 1`);
  let labOrderId: string | null = null;
  if (lab) {
    const item = 'E-max crown', [last] = await q(`select cost from lab_orders where lab_id = $1 and item = $2 and deleted_at is null and cost > 0 order by created_at desc limit 1`, [lab.id, item]);
    const [{ n }] = await q('select coalesce(max(number), 0) + 1 as n from lab_orders');
    const [{ branch_id }] = await q('select branch_id from patients where id = $1', [patientId]);
    [{ id: labOrderId }] = await q(`insert into lab_orders(org_id, branch_id, number, patient_id, lab_id, doctor_id, item, teeth, shade, status, sent_on, due_on, cost, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'sent',current_date,current_date + 5,$10,$11,$12) returning id`,
      [orgId, branch_id, n, patientId, lab.id, by, item, [Number(TOUR_TOOTH)], 'A2', last?.cost ?? 0, `Digital prescription from the design "${TOUR_TITLES.cad}". Margin points: ${MARGIN_36.length}. Lithium disilicate.`, by]);
  }
  parts.lab = !!labOrderId;

  // 7. the patient portal: an active login on the patient's mobile number, with the sample password
  const [per] = await q('select pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1', [patientId]);
  if (per?.phone) {
    const phone = normPhone(per.phone);   // the portal keeps numbers as the login screen reads them (portal.controller.ts)
    const [login] = await q(`insert into portal_logins(org_id, phone, password_hash) values ($1,$2,$3) on conflict (org_id, phone) do update set password_hash = excluded.password_hash returning id`, [orgId, phone, hashPassword(password)]);
    await q(`insert into portal_accounts(org_id, patient_id, login_id, phone, status, activated_at, created_by) values ($1,$2,$3,$4,'active',now(),$5)
      on conflict (patient_id) do update set login_id = excluded.login_id, phone = excluded.phone, status = 'active', activated_at = now(), disabled_at = null`, [orgId, patientId, login.id, phone, it?.id ?? null]);
    parts.portal = true;
  } else parts.portal = false;

  await q(`insert into demo_tour(org_id, patient_id, appointment_id, implant_design_id, smile_design_id, cad_design_id, lab_order_id) values ($1,$2,$3,$4,$5,$6,$7)
    on conflict (org_id) do update set patient_id = excluded.patient_id, appointment_id = excluded.appointment_id, implant_design_id = excluded.implant_design_id, smile_design_id = excluded.smile_design_id, cad_design_id = excluded.cad_design_id, lab_order_id = excluded.lab_order_id, updated_at = now()`,
    [orgId, patientId, appointmentId, implantId, smileId, cadId, labOrderId]);
  return { patient_id: patientId, parts };
}
