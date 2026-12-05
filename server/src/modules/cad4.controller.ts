import { BadRequestException, Body, Controller, NotFoundException, Post } from '@nestjs/common';
import { existsSync, promises as fs } from 'fs';
import { join } from 'path';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch } from '../core/auth';
import { FILES_DIR } from './records.controller';
import { Material, Tris, V3, checkCrown, moveTris, parseStl } from '../core/cad4';
import { CROWNS } from '../core/crownlib';

/**
 * Checks a placed crown against the scans of the patient: contacts with the two neighbours the dentist clicked, the bite against a scan of the
 * opposing jaw already in its bite position, the room for material over the prepared tooth, and undercuts. Distances only (server/src/core/cad4.ts).
 * The margin points and the insertion direction on the screen may be sent with the request (not saved yet); otherwise those saved with the design are used.
 * Nothing is saved here: the screen saves the result with the design, which makes a new version.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SCAN = 120 * 1024 * 1024;
const crownDirs = [join(__dirname, '../../../web/dist/crowns'), join(__dirname, '../../../web/public/crowns'), join(__dirname, '../../web/dist/crowns'), join(__dirname, '../../web/public/crowns')];
const point = (v: any): V3 | null => (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((x: any) => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : null);

@Controller('api')
export class Cad4Controller {
  @Perm('designs.view') @Post('cad/check')
  async check(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b || !UUID.test(String(b.design_id ?? ''))) throw new NotFoundException();
    const useFile = !!b.crown_file_id, tooth = String(b.library_tooth ?? b.tooth ?? '');
    let matrix: number[] | null = null;
    if (!useFile) {
      if (!CROWNS[tooth]) throw new BadRequestException('Choose a crown from the tooth library or a crown file first');
      if (!Array.isArray(b.matrix) || b.matrix.length !== 16 || !b.matrix.every((x: any) => typeof x === 'number' && Number.isFinite(x))) throw new BadRequestException('The crown has no position yet. Place the crown first');
      matrix = b.matrix;
    }
    for (const k of ['crown_file_id', 'opposing_file_id']) if (b[k] && !UUID.test(String(b[k]))) throw new NotFoundException();
    const found = await tx(a, async (q) => {
      const [d] = await q(`select patient_id, file_id, data from designs where id = $1 and kind = 'cad' and deleted_at is null`, [b.design_id]); if (!d) throw new NotFoundException();
      if (!d.file_id) throw new BadRequestException('Choose the scan of the prepared tooth for this design first');
      const file = async (id: string) => {
        const [f] = await q(`select f.id, f.name, f.mime, f.size, s.branch_id from study_files f join studies s on s.id = f.study_id where f.id = $1 and s.patient_id = $2 and f.deleted_at is null and s.deleted_at is null`, [id, d.patient_id]);
        if (!f || !allowedBranch(a, f.branch_id)) throw new NotFoundException();
        if (f.mime !== 'model/stl' && !/\.stl$/i.test(f.name)) throw new BadRequestException('The check reads STL scans. Export the scan as STL and add it to the patient file');
        if (Number(f.size) > MAX_SCAN) throw new BadRequestException('This scan is too large to check here');
        return f.id as string;
      };
      return { data: d.data ?? {}, scan: await file(d.file_id), opposing: b.opposing_file_id ? await file(b.opposing_file_id) : null, crown: useFile ? await file(b.crown_file_id) : null };
    });
    const read = async (id: string): Promise<Tris> => { const p = join(FILES_DIR, a.orgId, id); if (!existsSync(p)) throw new NotFoundException('The scan file is missing on this server'); return parseStl(await fs.readFile(p)); };
    let crown: Tris;
    if (found.crown) crown = await read(found.crown);
    else {
      const dir = crownDirs.find((x) => existsSync(join(x, `${tooth}.stl`))); if (!dir) throw new NotFoundException('The crown library is missing on this server');
      crown = moveTris(parseStl(await fs.readFile(join(dir, `${tooth}.stl`))), matrix!);
    }
    const neighbours = (Array.isArray(b.neighbours) ? b.neighbours : []).slice(0, 2).map(point);
    const result = checkCrown({
      crown, scan: await read(found.scan), opposing: found.opposing ? await read(found.opposing) : null,
      margin: (Array.isArray(b.margin) ? b.margin : Array.isArray(found.data.margin) ? found.data.margin : []).map(point).filter(Boolean) as V3[], axis: b.direction ?? found.data.direction,
      neighbours, mmPerUnit: b.mm_per_unit === undefined || b.mm_per_unit === null || b.mm_per_unit === '' ? undefined : Number(b.mm_per_unit), material: b.material as Material, limits: b.limits && typeof b.limits === 'object' ? b.limits : undefined,
    });
    return { ...result, crown: found.crown ? 'file' : 'library', tooth: found.crown ? null : tooth, scan_file_id: found.scan, opposing_file_id: found.opposing, neighbours };
  }
}
