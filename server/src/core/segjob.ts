/**
 * One segmentation run from start to finish: read the slices, label the voxels (by density rules or by a trained network), build one surface per structure, pack the label map.
 * It runs on a helper thread (seg.worker.ts) and is also called directly by the tests.
 */
import { readFileSync } from 'fs';
import { ReadVolume, readVolume } from './volread';
import { COLORS, Levels, RULES_NOTE, Structure, bodies, packLabels, segmentByRules, structureSurface } from './segrules';
import { meshToStl } from './mcubes';
import { EngineConfig, configProblem, onnxRunner, segmentWithNetwork } from './seg3d';

export type JobInput = { files: string[]; method: string; levels?: Partial<Levels>; engine?: { model: string; config: string }; maxTriangles?: number; workVoxels?: number };
export type OutStructure = Structure & { triangles: number; coarse: number; file: string };
export type JobOutput = {
  structures: OutStructure[]; stls: Buffer[]; labels: Buffer;
  info: { method: string; method_name: string; kind: 'density rules' | 'trained model'; note: string; levels?: Levels; levels_auto?: boolean; messages: string[]; voxel_mm: number[]; work_voxel_mm: number[]; factor: number; grid: number[]; scan_grid: number[]; spacing_known: boolean; skipped: number; split_at_slice: number | null;
    engine?: { key: string; name: string; version?: string; licence?: string; source?: string; windows: number; label: string }; seconds: number; memory_mb: number };
};
export const TRAINED_LABEL = 'research-grade, not a medical device';
export const TRAINED_NOTE = 'Made by a trained research model (research-grade, not a medical device). Check every structure against the slices before any use. Not a diagnosis.';
const PALETTE = ['#E8DCC0', '#C4B5FD', '#F59E0B', '#38BDF8', '#F472B6', '#34D399', '#FB7185', '#A3E635'];

export async function runSegmentation(input: JobInput, tick: (percent: number, step: string) => void = () => undefined): Promise<JobOutput> {
  const t0 = Date.now(); tick(1, 'Reading the slices');
  const vol: ReadVolume = readVolume(input.files, (d) => tick(1 + Math.round(d * 24), 'Reading the slices'), input.workVoxels);
  let labels: Uint8Array, structures: Structure[], messages: string[] = [], levels: Levels | undefined, auto: boolean | undefined, split: number | null = null, engine: JobOutput['info']['engine'];
  if (input.method === 'rules') {
    const r = segmentByRules(vol, { levels: input.levels }, (d) => tick(25 + Math.round(d * 35), 'Separating by density'));
    labels = r.labels; structures = r.structures; messages = r.messages; levels = r.levels; auto = r.auto; split = r.split_at_slice;
  } else {
    if (!input.engine) throw new Error('This trained model is not installed on this server');
    let cfg: EngineConfig; try { cfg = JSON.parse(readFileSync(input.engine.config, 'utf8')); } catch { throw new Error('The settings file of this model could not be read'); }
    const bad = configProblem(cfg); if (bad) throw new Error(bad);
    const net = await onnxRunner(input.engine.model, cfg);
    try {
      const r = await segmentWithNetwork(vol, cfg, net.run, (d) => tick(25 + Math.round(d * 35), 'Running the trained model, window by window'));
      labels = r.labels; engine = { key: cfg.key, name: cfg.name, version: cfg.version, licence: cfg.licence, source: cfg.source, windows: r.windows, label: TRAINED_LABEL };
    } finally { await net.close(); }
    const voxel = vol.dx * vol.dy * vol.dz, count = new Map<number, number>(); for (let i = 0; i < labels.length; i++) if (labels[i]) count.set(labels[i], (count.get(labels[i]) ?? 0) + 1);
    structures = Object.keys(cfg.labels).map(Number).sort((a, b) => a - b).filter((id) => count.get(id)).map((id, n) => ({ id, key: `label_${id}`, name: cfg.labels[String(id)], color: cfg.colors?.[String(id)] ?? PALETTE[n % PALETTE.length], voxels: count.get(id)!, volume_mm3: Math.round(count.get(id)! * voxel * 10) / 10,
      bodies: bodies(vol.nx, vol.ny, vol.nz, (i) => labels[i] === id).sizes.length - 1 }));
    if (!structures.length) messages.push('The trained model marked nothing in this scan.');
  }
  const out: OutStructure[] = [], stls: Buffer[] = [];
  structures.forEach((s, n) => {
    tick(60 + Math.round((n / Math.max(1, structures.length)) * 35), 'Building the 3D surfaces');
    const { mesh, coarse } = structureSurface(labels, s.id, vol, input.maxTriangles ?? 400000), file = `${s.key.replace(/_/g, '-')}.stl`;
    stls.push(meshToStl(mesh, `Dental Hub segmentation: ${s.name}`)); out.push({ ...s, triangles: mesh.indices.length / 3, coarse, file });
  });
  tick(96, 'Saving');
  const head = { nx: vol.nx, ny: vol.ny, nz: vol.nz, factor: vol.factor, scan: [vol.full.nx, vol.full.ny, vol.full.nz], structures: out.map((s) => ({ id: s.id, key: s.key, name: s.name, color: s.color })) };
  return { structures: out, stls, labels: packLabels(labels, head),
    info: { method: input.method, method_name: input.method === 'rules' ? 'Density rules' : engine!.name, kind: input.method === 'rules' ? 'density rules' : 'trained model', note: input.method === 'rules' ? RULES_NOTE : TRAINED_NOTE, levels, levels_auto: auto, messages,
      voxel_mm: [vol.full.dx, vol.full.dy, vol.full.dz], work_voxel_mm: [vol.dx, vol.dy, vol.dz], factor: vol.factor, grid: [vol.nx, vol.ny, vol.nz], scan_grid: [vol.full.nx, vol.full.ny, vol.full.nz], spacing_known: vol.spacingKnown, skipped: vol.skipped, split_at_slice: split,
      engine, seconds: Math.round((Date.now() - t0) / 100) / 10, memory_mb: Math.round(process.resourceUsage().maxRSS / 1024) } };
}
export { COLORS };
