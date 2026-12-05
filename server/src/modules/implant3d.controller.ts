import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { promises as fs } from 'fs';
import { join } from 'path';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch } from '../core/auth';
import { FILES_DIR } from './records.controller';
import { SliceHead, sliceHead, sortSlices } from '../core/volread';
import { Grid, Slices, checkPlan, cleanPlan, slicesNeeded } from '../core/implant3d';
import { crestOnAxis, widthSlices } from '../core/cbct2';

/**
 * Implant planning on a CBCT study. The plan itself is a design of kind "implant" (saved through the usual designs address, with versions and review);
 * this controller measures a plan against the dentist's own marks and reads the grey values around each implant from the scan on this server.
 * The automatic attempt to find the nerve canal is in cbct2.controller.ts; this controller never uses such a canal before the dentist accepts it.
 */
export type Head = { path: string; head: SliceHead };
export type Scan = Grid & { heads: Head[]; spacingKnown: boolean; skipped: number };
const scans = new Map<string, { at: number; scan: Scan }>();   // the slice order of the last few studies, kept for ten minutes so that repeated checks are quick

/** Reads the facts of every slice of a study (not the pictures) and puts the slices in order, lowest first. */
export async function openScan(key: string, paths: string[]): Promise<Scan> {
  const hit = scans.get(key); if (hit && Date.now() - hit.at < 600000) return hit.scan;
  const heads: Head[] = []; let skipped = 0;
  for (let i = 0; i < paths.length; i += 8) await Promise.all(paths.slice(i, i + 8).map(async (p) => { try { heads.push({ path: p, head: sliceHead(await fs.readFile(p)) }); } catch { skipped++; } }));
  if (heads.length < 2) throw new BadRequestException('The slices of this study could not be read. Compressed DICOM is not supported');
  const sorted = sortSlices(heads), h0 = sorted[0].head; if (sorted.some((s) => s.head.width !== h0.width || s.head.height !== h0.height)) throw new BadRequestException('The slices of this scan do not all have the same size');
  const z0 = h0.position?.[2], z1 = sorted[1].head.position?.[2], step = typeof z0 === 'number' && typeof z1 === 'number' ? Math.abs(z1 - z0) : 0;
  const dy = h0.spacing?.[0] ?? 1, dx = h0.spacing?.[1] ?? 1, dz = step > 0 ? step : h0.thickness ?? dx;
  const scan: Scan = { nx: h0.width, ny: h0.height, nz: sorted.length, dx, dy, dz, heads: sorted, spacingKnown: !!h0.spacing && (step > 0 || !!h0.thickness), skipped };
  scans.set(key, { at: Date.now(), scan }); if (scans.size > 4) scans.delete(scans.keys().next().value as string);
  return scan;
}
/** The values of one slice, with the file's own scale applied. */
export async function loadSlice(h: Head): Promise<Float32Array> {
  const buf = await fs.readFile(h.path), { width, height, bits, signed, slope, intercept, pixelAt } = h.head, out = new Float32Array(width * height);
  for (let n = 0; n < out.length; n++) { const raw = bits === 8 ? buf[pixelAt + n] : signed ? buf.readInt16LE(pixelAt + n * 2) : buf.readUInt16LE(pixelAt + n * 2); out[n] = raw * slope + intercept; }
  return out;
}

@Controller('api')
export class Implant3dController {
  /** The implant plans made on this CBCT study, newest first, with their drawings. */
  @Perm('designs.view') @Get('studies/:id/implant-plans')
  plans(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [st] = await q('select id, branch_id from studies where id = $1 and deleted_at is null', [id]); if (!st) throw new NotFoundException(); if (!allowedBranch(a, st.branch_id)) throw new ForbiddenException('No access to this branch');
      return q(`select x.id, x.title, x.status, x.version, x.summary, x.data, x.review_note, x.reviewer_id, (select name from users where id = x.reviewer_id) as reviewer, x.created_at, (select name from users where id = x.created_by) as created_by_name
        from designs x where x.kind = 'implant' and x.deleted_at is null and x.data->'cbct'->>'study_id' = $1 order by x.created_at desc`, [id]);
    });
  }

  /**
   * Measures a plan. Body: implants, canals, marks, margins (all in mm of the scan's grid) and, to add the part that needs the scan itself, study_id.
   * Without study_id only the distances are returned. With it: how much of each implant lies outside the scan, and the grey value profile around each implant.
   */
  @Perm('designs.view') @Post('cad/implant3d')
  async check(@CurrentAuth() a: Auth, @Body() b: any) {
    let plan; try { plan = cleanPlan(b); } catch (e: any) { throw new BadRequestException(e.message); }
    if (!plan.implants.length) throw new BadRequestException('Place an implant first');
    if (!b?.study_id) { try { return { ...checkPlan(b), scan: null }; } catch (e: any) { throw new BadRequestException(e.message); } }
    if (typeof b.study_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.study_id)) throw new BadRequestException('Unknown study');
    const files = await tx(a, async (q) => {
      const [st] = await q('select id, branch_id, kind from studies where id = $1 and deleted_at is null', [b.study_id]); if (!st) throw new NotFoundException(); if (!allowedBranch(a, st.branch_id)) throw new ForbiddenException('No access to this branch');
      if (st.kind !== 'cbct') throw new BadRequestException('Implant planning in 3D works on CBCT studies only');
      return q(`select id from study_files where study_id = $1 and deleted_at is null and mime = 'application/dicom' order by name`, [b.study_id]);
    });
    if (files.length < 2) throw new BadRequestException('This study has too few DICOM slices');
    const scan = await openScan(`${a.orgId}:${b.study_id}:${files.length}`, files.map((f: any) => join(FILES_DIR, a.orgId, f.id)));
    const grid: Grid = { nx: scan.nx, ny: scan.ny, nz: scan.nz, dx: scan.dx, dy: scan.dy, dz: scan.dz }, loaded = new Map<number, Float32Array>();
    let need = slicesNeeded(plan, grid);
    if (plan.extra.curve) { const lines = [...plan.implants.map((im) => ({ top: crestOnAxis(im.entry, im.tip, im.crest), axis: [im.tip[0] - im.entry[0], im.tip[1] - im.entry[1], im.tip[2] - im.entry[2]] as [number, number, number], radius: im.diameter / 2 })), ...plan.extra.refs.map((p) => ({ top: p, axis: [0, 0, -1] as [number, number, number], radius: 0 }))];
      const w = widthSlices(lines, plan.extra.width_levels, grid); if (w) need = need ? [Math.min(need[0], w[0]), Math.max(need[1], w[1])] : w; }   // the bone thickness reads around the crest of each implant and each reference line
    if (need) { if (need[1] - need[0] > 400) throw new BadRequestException('These implants span too many slices to read at once'); for (let k = need[0]; k <= need[1]; k++) loaded.set(k, await loadSlice(scan.heads[k])); }
    const slices: Slices = { ...grid, slice: (k) => loaded.get(k) ?? null };
    try { return { ...checkPlan(b, grid, slices), scan: { voxel_mm: [scan.dx, scan.dy, scan.dz], size: [scan.nx, scan.ny, scan.nz], spacing_known: scan.spacingKnown, slices_left_out: scan.skipped } }; } catch (e: any) { throw new BadRequestException(e.message); }
  }
}
