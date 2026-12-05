import { BadRequestException, Body, Controller, ForbiddenException, NotFoundException, Post } from '@nestjs/common';
import { join } from 'path';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch } from '../core/auth';
import { FILES_DIR } from './records.controller';
import { openScan, loadSlice } from './implant3d.controller';
import type { P3, Slices } from '../core/implant3d';
import { AUTO_NOTE, CANAL_RULE, ESTIMATE, boneLevels, canalSlices, findCanal, smoothCurve } from '../core/cbct2';

/** The most voxels one canal search may load (about 240 MB of values). Larger scans need the two foramen marks, which narrow the heights searched. */
const MAX_VOXELS = 60e6;

/**
 * The automatic attempt to find the nerve canal of the lower jaw on a CBCT study, by the written rule in core/cbct2.ts.
 * The answer goes back to the browser only: it becomes part of a plan as a canal marked "automatic" that no distance uses until the dentist accepts it.
 * Same permission as measuring an implant plan; the organisation types are decided in core/orgtypes.ts (cad/...: organisations that treat).
 */
@Controller('api')
export class Cbct2Controller {
  /** Body: study_id, curve (the clicked points of the arch curve, 5 to 15, in mm), optionally foramina (two points: near the mental and near the mandibular foramen) and levels { bone, soft }. */
  @Perm('designs.view') @Post('cad/canal')
  async canal(@CurrentAuth() a: Auth, @Body() b: any) {
    let curve; try { curve = smoothCurve(b?.curve?.points ?? b?.curve); } catch (e: any) { throw new BadRequestException(e.message); }
    let foramina: P3[] | null = null;
    if (b?.foramina !== undefined && b?.foramina !== null) { if (!Array.isArray(b.foramina) || !b.foramina.every((p: any) => Array.isArray(p) && p.length === 3 && p.every((n: any) => typeof n === 'number' && Number.isFinite(n)))) throw new BadRequestException('A foramen mark must be three numbers in mm'); foramina = b.foramina.length ? b.foramina : null; }
    const lv: Record<string, number> = {}; for (const k of ['soft', 'bone']) { const v = b?.levels?.[k]; if (v === undefined || v === null || v === '') continue; const n = Number(v); if (!Number.isFinite(n) || Math.abs(n) > 1e6) throw new BadRequestException('A level must be a number'); lv[k] = n; }
    if (lv.soft !== undefined && lv.bone !== undefined && !(lv.bone > lv.soft)) throw new BadRequestException('The bone level must be above the soft tissue level');
    if (typeof b?.study_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.study_id)) throw new BadRequestException('Unknown study');
    const files = await tx(a, async (q) => {
      const [st] = await q('select id, branch_id, kind from studies where id = $1 and deleted_at is null', [b.study_id]); if (!st) throw new NotFoundException(); if (!allowedBranch(a, st.branch_id)) throw new ForbiddenException('No access to this branch');
      if (st.kind !== 'cbct') throw new BadRequestException('The canal search works on CBCT studies only');
      return q(`select id from study_files where study_id = $1 and deleted_at is null and mime = 'application/dicom' order by name`, [b.study_id]);
    });
    if (files.length < 2) throw new BadRequestException('This study has too few DICOM slices');
    const scan = await openScan(`${a.orgId}:${b.study_id}:${files.length}`, files.map((f: any) => join(FILES_DIR, a.orgId, f.id)));
    if (foramina && foramina.length !== 2) throw new BadRequestException('Mark both foramina, or none');
    const [k0, k1] = canalSlices(curve, scan, foramina);
    if ((k1 - k0 + 1) * scan.nx * scan.ny > MAX_VOXELS) throw new BadRequestException('This scan is too large to search at once. Mark the two foramina to narrow the search.');
    const loaded = new Map<number, Float32Array>(); for (let k = k0; k <= k1; k++) loaded.set(k, await loadSlice(scan.heads[k]));
    const slices: Slices = { nx: scan.nx, ny: scan.ny, nz: scan.nz, dx: scan.dx, dy: scan.dy, dz: scan.dz, slice: (k) => loaded.get(k) ?? null };
    let levels = { soft: lv.soft, bone: lv.bone };
    if (levels.soft === undefined || levels.bone === undefined) { const all: number[] = []; for (const v of loaded.values()) for (let i = 0; i < v.length; i += 3) all.push(v[i]); const auto = boneLevels(all); levels = { soft: levels.soft ?? auto.soft, bone: levels.bone ?? auto.bone }; }
    let r; try { r = findCanal(slices, curve, levels as { soft: number; bone: number }, foramina); } catch (e: any) { throw new BadRequestException(e.message); }
    return { ...r, found: r.canals.length > 0, levels: { soft: Math.round(levels.soft), bone: Math.round(levels.bone) }, levels_by: lv.bone !== undefined ? 'given' : 'rule', estimate: ESTIMATE, rule: CANAL_RULE, auto_note: AUTO_NOTE,
      message: r.canals.length ? null : 'No canal was found by the rule. Trace it by hand on the slices.', spacing_known: scan.spacingKnown };
  }
}
