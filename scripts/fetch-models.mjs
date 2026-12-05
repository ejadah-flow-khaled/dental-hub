#!/usr/bin/env node
/**
 * Downloads the AI models named in server/models/manifest.json and turns them into the ONNX files the server runs.
 * The weight files are never stored in the repository. This script puts them in server/models/ on the machine that runs the clinic server.
 *
 * Plain Node 22, no extra packages.   Usage:   node scripts/fetch-models.mjs [flags]
 *   --only eurico|subglitch   one model only
 *   --only dentalsegmentator  the CBCT segmentation model (DentalSegmentator). Never installed unless asked for by name: it is a large download
 *                             and needs Python with PyTorch and nnU-Net once, to turn the weights into the ONNX file the server runs
 *   --only speech             the speech to text model for "Dictate a note" (Whisper, runs on the processor). Never installed unless asked for by name.
 *                             --speech small|base|tiny|medium|large-v3-turbo chooses the size (default small, about 250 MB). No Python is needed: the files are ready ONNX files.
 *                             medium and large-v3-turbo come from Hugging Face only and were not run on the build workspace: measure them with scripts/speech-eval.mjs.
 *                             --speech-source npm takes the same files from a copy on the npm registry when Hugging Face cannot be reached
 *   --skip-convert            download and check only, do not make the ONNX file
 *   --install-tools           allow this script to run "python -m pip install ultralytics onnx" when they are missing
 *   --from <file>             use a best.pt (or, for dentalsegmentator, the zip from Zenodo) you already have, instead of downloading (needs --only)
 *
 * SAFETY: a .pt file is a Python "pickle". Opening one runs code that is inside it. Take these files only from the two sources named below,
 * check the size and the checksum printed here, and never open a .pt that someone sent you by other means.
 * LICENCE: both models are research models for use inside the owner's own clinics only. Read docs/AI-LICENSING.md before installing.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), DIR = join(ROOT, 'server', 'models'), MANIFEST = join(DIR, 'manifest.json');
const MODELS = {
  eurico: {
    engine: 'oralxrays9-yolo26m', title: 'Panoramic disease detector, 9 classes (EuricoGVP/YOLO26_Dental_Detection, AGPL 3.0 or later)',
    url: 'https://huggingface.co/EuricoGVP/YOLO26_Dental_Detection/resolve/main/best.pt', minBytes: 40e6, maxBytes: 50e6, sha256: null, imgsz: 1280,
    texts: [['https://huggingface.co/EuricoGVP/YOLO26_Dental_Detection/resolve/main/LICENSE', 'LICENSE-oralxrays9-yolo26m.txt'], ['https://huggingface.co/EuricoGVP/YOLO26_Dental_Detection/resolve/main/NOTICE.md', 'NOTICE-oralxrays9-yolo26m.md']],
  },
  subglitch: {
    engine: 'pano-findings', title: 'Panoramic restorations detector, 6 classes (SubGlitch1/DentalXrayAI, repository Apache 2.0, trained with Ultralytics AGPL 3.0)',
    url: 'https://raw.githubusercontent.com/SubGlitch1/DentalXrayAI/5b8b126ace36374056925c3c46835a660fad2741/best.pt', minBytes: 44041881, maxBytes: 44041881,
    sha256: '64dd90b669c7eff78fe4fed0289a4df58d35b9e7d91e910098ca6b649dfe59ab', imgsz: 640,
    texts: [['https://raw.githubusercontent.com/SubGlitch1/DentalXrayAI/5b8b126ace36374056925c3c46835a660fad2741/LICENSE', 'LICENSE-pano-findings.txt']],
  },
};

const args = process.argv.slice(2), flag = (n) => args.includes(n), value = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (flag('--help') || flag('-h')) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0].replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, '')); process.exit(0); }
const only = value('--only'), from = value('--from');
if (only && !MODELS[only] && only !== 'dentalsegmentator' && only !== 'speech') { console.error(`Unknown model "${only}". Use eurico, subglitch, dentalsegmentator or speech.`); process.exit(2); }
if (from && !only) { console.error('--from needs --only, so the script knows which model the file is.'); process.exit(2); }
if (!existsSync(MANIFEST)) { console.error(`The manifest is missing: ${MANIFEST}. Run this script from a full copy of the project.`); process.exit(2); }

const sha256 = (file) => new Promise((ok, bad) => { const h = createHash('sha256'); createReadStream(file).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', bad); });
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

/** Downloads with Node itself; if that fails (for example behind a company proxy) tries the curl program, which follows the proxy settings of the computer. */
async function download(url, file, minutes = 15) {
  const tmp = `${file}.part`;
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(minutes * 60000) });
    if (!r.ok || !r.body) throw new Error(`the server answered ${r.status}`);
    const total = Number(r.headers.get('content-length')) || 0; let got = 0, shown = -1;
    const body = Readable.fromWeb(r.body); body.on('data', (d) => { got += d.length; const p = total > 2e6 ? Math.min(10, Math.floor((got * 10) / total)) : -1; if (p !== shown && p >= 0) { shown = p; process.stdout.write(`\r   ${p * 10}% of ${mb(total)}`); } });
    await pipeline(body, createWriteStream(tmp)); if (shown >= 0) process.stdout.write('\n');
    renameSync(tmp, file); return null;
  } catch (e) {
    rmSync(tmp, { force: true });
    const curl = spawnSync('curl', ['-L', '--fail', '--silent', '--show-error', '--max-time', String(minutes * 60), '-o', tmp, url], { encoding: 'utf8' });
    if (curl.status === 0 && existsSync(tmp)) { renameSync(tmp, file); return null; }
    rmSync(tmp, { force: true });
    return `${String(e?.cause?.code ?? e?.message ?? e).slice(0, 120)}${curl.error ? '' : `; curl: ${String(curl.stderr || '').trim().slice(0, 120)}`}`;
  }
}
/** Finds a Python that can run, and says whether ultralytics and onnx are there. */
function python() {
  for (const cmd of [['python3'], ['python'], ['py', '-3']]) {
    const v = spawnSync(cmd[0], [...cmd.slice(1), '--version'], { encoding: 'utf8' }); if (v.status !== 0) continue;
    const has = spawnSync(cmd[0], [...cmd.slice(1), '-c', 'import ultralytics, onnx'], { encoding: 'utf8' }).status === 0;
    return { cmd, has, version: (v.stdout || v.stderr).trim() };
  }
  return null;
}
const EXPORT = `
import json, sys, warnings
warnings.filterwarnings('ignore')
from ultralytics import YOLO
pt, imgsz, names_out = sys.argv[1], int(sys.argv[2]), sys.argv[3]
m = YOLO(pt)
json.dump([m.names[i] for i in sorted(m.names)], open(names_out, 'w'))
print('EXPORTED', m.export(format='onnx', imgsz=imgsz, opset=17, simplify=False, dynamic=False, verbose=False))
`;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

async function install(id) {
  const m = MODELS[id], manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')), e = manifest.engines.find((x) => x.key === m.engine);
  if (!e) return { id, ok: false, why: `the manifest has no engine "${m.engine}"` };
  console.log(`\n== ${m.title}`);
  const pt = join(DIR, e.weights ?? `${e.key}.pt`), onnx = join(DIR, e.file);
  // 1. the weights
  if (from) { if (!existsSync(from)) return { id, ok: false, why: `the file ${from} does not exist` }; writeFileSync(pt, readFileSync(from)); console.log(`   weights copied from ${from}`); }
  else if (existsSync(pt) && statSync(pt).size >= m.minBytes && statSync(pt).size <= m.maxBytes) console.log('   weights already downloaded');
  else { console.log(`   downloading ${m.url}`); const err = await download(m.url, pt); if (err) return { id, ok: false, why: `the download failed (${err}). Check the internet connection of this computer, or download the file by hand from the address above and run again with --only ${id} --from <file>` }; }
  // 2. checks
  const size = statSync(pt).size, sum = await sha256(pt);
  if (size < m.minBytes || size > m.maxBytes) { rmSync(pt, { force: true }); return { id, ok: false, why: `the file is ${mb(size)}, expected ${m.minBytes === m.maxBytes ? mb(m.minBytes) : `${mb(m.minBytes)} to ${mb(m.maxBytes)}`}. It was deleted. This is not the published file` }; }
  if (m.sha256 && sum !== m.sha256) { rmSync(pt, { force: true }); return { id, ok: false, why: `the checksum does not match the published file (got ${sum}). It was deleted` }; }
  console.log(`   size ${mb(size)}, sha256 ${sum}${m.sha256 ? ' (matches the recorded checksum)' : ' (no checksum is recorded for this file: write this one down and compare it next time)'}`);
  // 3. licence texts, kept beside the weights
  for (const [url, name] of m.texts) { if (existsSync(join(DIR, name))) continue; const err = await download(url, join(DIR, name)); console.log(err ? `   licence text not downloaded (${name}): read it at ${url}` : `   licence text saved: server/models/${name}`); }
  if (flag('--skip-convert')) return { id, ok: false, why: 'downloaded and checked; conversion skipped as asked (--skip-convert)' };
  // 4. conversion to ONNX, the format the server runs
  let py = python();
  if (!py) return { id, ok: false, why: 'the weights are downloaded, but Python was not found on this computer, and Python is needed once to convert them. Install Python 3.10 or newer from https://www.python.org, then run this script again with --install-tools' };
  if (!py.has) {
    if (!flag('--install-tools')) return { id, ok: false, why: `the weights are downloaded, but the conversion tools are missing. Run this script again with --install-tools, or run this yourself and then run the script again:\n      ${py.cmd.join(' ')} -m pip install ultralytics onnx` };
    console.log('   installing the conversion tools (ultralytics, onnx). This downloads about 1 GB the first time.');
    const pip = spawnSync(py.cmd[0], [...py.cmd.slice(1), '-m', 'pip', 'install', 'ultralytics', 'onnx'], { stdio: 'inherit' }); py = python();
    if (pip.status !== 0 || !py?.has) return { id, ok: false, why: 'the conversion tools could not be installed. See the messages above' };
  }
  console.log(`   converting to ONNX at ${m.imgsz} pixels with ${py.version} (one or two minutes)`);
  const namesFile = `${pt}.names.json`, script = join(DIR, '.export.py'); writeFileSync(script, EXPORT);
  const run = spawnSync(py.cmd[0], [...py.cmd.slice(1), script, pt, String(m.imgsz), namesFile], { encoding: 'utf8', env: { ...process.env, YOLO_OFFLINE: '1' } }); rmSync(script, { force: true });
  const made = pt.replace(/\.pt$/, '.onnx');
  if (run.status !== 0 || !existsSync(made)) return { id, ok: false, why: `the conversion failed: ${String(run.stderr || run.stdout).trim().split('\n').slice(-2).join(' ').slice(0, 300)}` };
  if (made !== onnx) renameSync(made, onnx);
  // 5. the class order is read from the weights themselves, never assumed
  const names = JSON.parse(readFileSync(namesFile, 'utf8')); rmSync(namesFile, { force: true });
  const before = e.class_names ?? [], same = names.length === before.length && names.every((n, i) => n === before[i]);
  if (!same) {
    const byName = new Map(before.map((n, i) => [n.toLowerCase(), e.classes[i]]));
    e.classes = names.map((n) => byName.get(String(n).toLowerCase()) ?? { kind: slug(n), label: n, reliability: 'medium' }); e.class_names = names;
    console.log(`   NOTE: the class order inside the weights differs from the manifest. The manifest was corrected to: ${names.join(', ')}`);
  } else console.log(`   class order confirmed from the weights: ${names.join(', ')}`);
  // The manifest is part of the repository, so it is rewritten only when the class order had to be corrected. What was installed here is recorded beside the weights.
  if (!same) writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 1)}\n`);
  const record = join(DIR, 'installed.json'), all = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : {};
  all[e.key] = { installed_at: new Date().toISOString(), source: m.url, weights_sha256: sum, onnx_sha256: await sha256(onnx), input: m.imgsz, classes: names, converted_with: py.version };
  writeFileSync(record, `${JSON.stringify(all, null, 1)}\n`);
  return { id, ok: true, why: `installed: server/models/${e.file} (${mb(statSync(onnx).size)})` };
}

// ---------- CBCT segmentation: DentalSegmentator (nnU-Net). Code Apache 2.0, weights CC BY 4.0 as stated on its Zenodo record. Research-grade, not a medical device.
// STATUS, said plainly: this export step was written from the published nnU-Net interfaces and has NOT been run by the authors of this script,
// because the weights could not be downloaded where the script was written. The server engine that runs the exported file is tested with a stand in network.
// Check the first results against the slices before relying on them.
const DSEG = { key: 'dentalsegmentator', record: 'https://zenodo.org/api/records/10829675', page: 'https://zenodo.org/records/10829675' };
const EXPORT_3D = `
import glob, json, os, sys, zipfile, warnings
warnings.filterwarnings('ignore')
import torch
from nnunetv2.inference.predict_from_raw_data import nnUNetPredictor
zip_path, work, onnx_out, cfg_out, meta_in = sys.argv[1:6]
meta = json.load(open(meta_in))
with zipfile.ZipFile(zip_path) as z: z.extractall(work)
plans = sorted(glob.glob(os.path.join(work, '**', 'plans.json'), recursive=True), key=len)
if not plans: sys.exit('No plans.json inside the downloaded zip: this is not an nnU-Net model folder')
folder = os.path.dirname(plans[0])
folds = sorted(d for d in glob.glob(os.path.join(folder, 'fold_*')) if os.path.isdir(d))
if not folds: sys.exit('No fold folder inside the model folder')
fold = os.path.basename(folds[0]).split('_', 1)[1]; fold = int(fold) if fold.isdigit() else fold
ckpt = 'checkpoint_final.pth' if os.path.exists(os.path.join(folds[0], 'checkpoint_final.pth')) else 'checkpoint_best.pth'
p = nnUNetPredictor(tile_step_size=0.5, use_gaussian=True, use_mirroring=False, perform_everything_on_device=False, device=torch.device('cpu'), verbose=False, verbose_preprocessing=False, allow_tqdm=False)
p.initialize_from_trained_model_folder(folder, use_folds=(fold,), checkpoint_name=ckpt)
net = p.network; net.load_state_dict(p.list_of_parameters[0]); net.eval()
if hasattr(net, 'decoder') and hasattr(net.decoder, 'deep_supervision'): net.decoder.deep_supervision = False
cm = p.configuration_manager; patch = [int(v) for v in cm.patch_size]
plans_json = json.load(open(plans[0])); ds = json.load(open(os.path.join(folder, 'dataset.json')))
channels = len(ds.get('channel_names', ds.get('modality', {'0': 'CT'})))
if channels != 1: sys.exit('This model expects %d input channels; the Dental Hub engine feeds one' % channels)
if len(patch) != 3: sys.exit('This is not a 3D model')
with torch.no_grad(): torch.onnx.export(net, torch.zeros(1, 1, *patch), onnx_out, opset_version=17, input_names=['scan'], output_names=['scores'], do_constant_folding=True)
labels = {str(int(v)): str(k) for k, v in ds['labels'].items() if isinstance(v, int) and v > 0}
if len(labels) != len([v for v in ds['labels'].values() if v != 0]): sys.exit('This model uses region labels, which the Dental Hub engine does not read')
scheme = list(cm.normalization_schemes)[0]; props = plans_json['foreground_intensity_properties_per_channel']['0']
norm = {'type': 'ct', 'clip': [float(props['percentile_00_5']), float(props['percentile_99_5'])], 'mean': float(props['mean']), 'std': float(props['std'])} if scheme == 'CTNormalization' else {'type': 'zscore'}
cfg = dict(meta, patch=patch, spacing=[float(v) for v in cm.spacing], step=0.5, normalisation=norm, labels=labels, transpose=[int(v) for v in plans_json.get('transpose_forward', [0, 1, 2])], input_name='scan', output_name='scores',
           nnunet={'configuration': p.configuration_manager.configuration_name if hasattr(p.configuration_manager, 'configuration_name') else '3d_fullres', 'fold': str(fold), 'checkpoint': ckpt, 'normalization_scheme': scheme,
                   'differences': 'Resizing is linear here (nnU-Net uses a cubic spline). Mirroring at test time is off. One fold is used.'})
json.dump(cfg, open(cfg_out, 'w'), indent=1)
print('EXPORTED', onnx_out, patch, cfg['spacing'], labels)
`;
async function installDentalSegmentator() {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')), e = (manifest.volume_engines ?? []).find((x) => x.key === DSEG.key);
  if (!e) return { id: DSEG.key, ok: false, why: 'the manifest has no volume engine "dentalsegmentator"' };
  console.log(`\n== ${e.name}\n   ${e.licence}. Research-grade, not a medical device.`);
  console.log('   NOTE: this export step has not been run by the authors of this script. Check the first results against the slices.');
  const zip = join(DIR, 'dentalsegmentator-weights.zip'), onnx = join(DIR, e.file), cfg = join(DIR, e.config); let sum = null, source = DSEG.page;
  // 1. the weights: the list of files and their checksums is read from the Zenodo record itself, nothing is assumed
  if (from) { if (!existsSync(from)) return { id: DSEG.key, ok: false, why: `the file ${from} does not exist` }; writeFileSync(zip, readFileSync(from)); console.log(`   weights copied from ${from}`); }
  else {
    let rec; try { const r = await fetch(DSEG.record, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`the server answered ${r.status}`); rec = await r.json(); } catch (err) { return { id: DSEG.key, ok: false, why: `the Zenodo record could not be read (${String(err?.cause?.code ?? err?.message ?? err).slice(0, 120)}). Download the zip by hand from ${DSEG.page} and run again with --only dentalsegmentator --from <file>` }; }
    const files = Array.isArray(rec.files) ? rec.files : [], f = files.find((x) => /\.zip$/i.test(String(x.key ?? x.filename ?? '')));
    if (!f) return { id: DSEG.key, ok: false, why: `the Zenodo record lists no zip file. Download the model by hand from ${DSEG.page} and run again with --only dentalsegmentator --from <file>` };
    const url = f.links?.self ?? f.links?.download ?? `${DSEG.page}/files/${f.key}?download=1`, size = Number(f.size ?? f.filesize) || 0, md5 = String(f.checksum ?? '').replace(/^md5:/, ''); source = url;
    if (existsSync(zip) && size && statSync(zip).size === size) console.log('   weights already downloaded');
    else { console.log(`   downloading ${url}${size ? ` (${mb(size)})` : ''}`); const err = await download(url, zip, 120); if (err) return { id: DSEG.key, ok: false, why: `the download failed (${err}). Download the zip by hand from ${DSEG.page} and run again with --only dentalsegmentator --from <file>` }; }
    if (size && statSync(zip).size !== size) { rmSync(zip, { force: true }); return { id: DSEG.key, ok: false, why: 'the downloaded file does not have the size the Zenodo record gives. It was deleted' }; }
    if (/^[0-9a-f]{32}$/.test(md5)) { const got = await new Promise((ok, bad) => { const h = createHash('md5'); createReadStream(zip).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', bad); }); if (got !== md5) { rmSync(zip, { force: true }); return { id: DSEG.key, ok: false, why: `the checksum does not match the Zenodo record (got ${got}). The file was deleted` }; } console.log('   checksum matches the Zenodo record'); }
  }
  sum = await sha256(zip); console.log(`   size ${mb(statSync(zip).size)}, sha256 ${sum}`);
  if (flag('--skip-convert')) return { id: DSEG.key, ok: false, why: 'downloaded and checked; conversion skipped as asked (--skip-convert)' };
  // 2. Python with PyTorch, nnU-Net and onnx, needed once for the conversion. The server itself never starts Python.
  let py = null; for (const cmd of [['python3'], ['python'], ['py', '-3']]) { const v = spawnSync(cmd[0], [...cmd.slice(1), '--version'], { encoding: 'utf8' }); if (v.status === 0) { py = { cmd, version: (v.stdout || v.stderr).trim() }; break; } }
  if (!py) return { id: DSEG.key, ok: false, why: 'the weights are downloaded, but Python was not found on this computer, and Python is needed once to convert them. Install Python 3.10 or newer from https://www.python.org, then run this script again with --only dentalsegmentator --install-tools' };
  const has = () => spawnSync(py.cmd[0], [...py.cmd.slice(1), '-c', 'import torch, nnunetv2, onnx'], { encoding: 'utf8' }).status === 0;
  if (!has()) {
    if (!flag('--install-tools')) return { id: DSEG.key, ok: false, why: `the weights are downloaded, but the conversion tools are missing. Run this script again with --install-tools, or run this yourself and then run the script again:\n      ${py.cmd.join(' ')} -m pip install nnunetv2 onnx` };
    console.log('   installing the conversion tools (nnunetv2 with PyTorch, onnx). This downloads about 2 GB the first time.');
    const pip = spawnSync(py.cmd[0], [...py.cmd.slice(1), '-m', 'pip', 'install', 'nnunetv2', 'onnx'], { stdio: 'inherit' });
    if (pip.status !== 0 || !has()) return { id: DSEG.key, ok: false, why: 'the conversion tools could not be installed. See the messages above' };
  }
  // 3. conversion: unpack, load the network on the processor, write the ONNX file and the small settings file the server reads
  console.log(`   converting to ONNX with ${py.version} (several minutes, needs about 8 GB of free memory)`);
  const work = join(DIR, '.dentalsegmentator'), script = join(DIR, '.export3d.py'), meta = join(DIR, '.export3d.json'); rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true }); writeFileSync(script, EXPORT_3D);
  writeFileSync(meta, JSON.stringify({ key: e.key, name: e.name, file: e.file, version: 'Zenodo record 10829675', licence: e.licence, source: e.source }));
  const run = spawnSync(py.cmd[0], [...py.cmd.slice(1), script, zip, work, onnx, cfg, meta], { encoding: 'utf8', maxBuffer: 64 * 1048576, env: { ...process.env, nnUNet_raw: work, nnUNet_preprocessed: work, nnUNet_results: work } });
  rmSync(script, { force: true }); rmSync(meta, { force: true }); rmSync(work, { recursive: true, force: true });
  if (run.status !== 0 || !existsSync(onnx) || !existsSync(cfg)) { rmSync(onnx, { force: true }); rmSync(cfg, { force: true }); return { id: DSEG.key, ok: false, why: `the conversion failed: ${String(run.stderr || run.stdout).trim().split('\n').slice(-3).join(' ').slice(0, 400)}` }; }
  const made = JSON.parse(readFileSync(cfg, 'utf8')), record = join(DIR, 'installed.json'), all = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : {};
  all[e.key] = { installed_at: new Date().toISOString(), source, weights_sha256: sum, onnx_sha256: await sha256(onnx), patch: made.patch, spacing: made.spacing, labels: made.labels, converted_with: py.version };
  writeFileSync(record, `${JSON.stringify(all, null, 1)}\n`);
  console.log(`   window ${made.patch.join(' x ')} voxels at ${made.spacing.join(' x ')} mm, labels: ${Object.values(made.labels).join(', ')}`);
  return { id: DSEG.key, ok: true, why: `installed: server/models/${e.file} (${mb(statSync(onnx).size)}) and server/models/${e.config}. Restart the server; the CBCT viewer then offers it under Segmentation. On a processor one scan can take many minutes` };
}

/**
 * The speech to text model (Whisper, already in ONNX form, 8 bit). Files go to server/models/speech/<key>/. No conversion and no Python.
 * Whisper is a general speech model by OpenAI (MIT licence). It is not trained on dental speech and is not a medical device.
 */
async function installSpeech() {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8')), size = value('--speech') ?? 'small', e = (manifest.speech_engines ?? []).find((x) => x.key === `whisper-${size}`);
  if (!e) return { id: 'speech', ok: false, why: `unknown size "${size}". Use small, base, tiny, medium or large-v3-turbo` };
  const source = value('--speech-source') ?? 'huggingface', dir = join(DIR, e.folder), notes = [];
  console.log(`\n== ${e.name}${e.size_mb ? `, about ${e.size_mb} MB` : ', size not known in advance'}\n   ${e.licence_note ?? e.licence}`);
  mkdirSync(join(dir, 'onnx'), { recursive: true });
  if (source === 'npm' && !e.npm_mirror) return { id: 'speech', ok: false, why: `there is no npm copy of ${e.key}: run without --speech-source to use Hugging Face` };
  if (source === 'npm') {
    // the same files as published on the npm registry by a third party (package named in the manifest). Checked below against the recorded checksums.
    const work = join(DIR, '.speech-npm'); rmSync(work, { recursive: true, force: true }); mkdirSync(work, { recursive: true });
    console.log(`   taking the files from the npm package ${e.npm_mirror} (a copy published by a third party)`);
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm', pack = spawnSync(npm, ['pack', e.npm_mirror, '--silent'], { cwd: work, encoding: 'utf8', shell: process.platform === 'win32' });
    const tgz = String(pack.stdout || '').trim().split('\n').pop();
    if (pack.status !== 0 || !tgz || !existsSync(join(work, tgz))) { rmSync(work, { recursive: true, force: true }); return { id: 'speech', ok: false, why: `npm could not fetch ${e.npm_mirror}: ${String(pack.stderr || '').trim().slice(0, 200)}` }; }
    const un = spawnSync('tar', ['-xzf', tgz], { cwd: work, encoding: 'utf8' });
    const inside = join(work, 'package', 'models', 'Xenova', e.key);
    if (un.status !== 0 || !existsSync(inside)) { rmSync(work, { recursive: true, force: true }); return { id: 'speech', ok: false, why: 'the npm package could not be unpacked, or does not have the expected folders' }; }
    for (const f of e.files) { const src = join(inside, f.name); if (!existsSync(src)) { rmSync(work, { recursive: true, force: true }); return { id: 'speech', ok: false, why: `the npm package has no file ${f.name}` }; } writeFileSync(join(dir, f.name), readFileSync(src)); }
    rmSync(work, { recursive: true, force: true });
  } else if (source === 'huggingface') {
    for (const f of e.files) {
      const file = join(dir, f.name);
      if (existsSync(file) && f.bytes && statSync(file).size === f.bytes) { console.log(`   ${f.name}: already here`); continue; }
      console.log(`   downloading ${e.base_url}${f.name}`);
      const err = await download(`${e.base_url}${f.name}`, file, e.timeout_minutes ?? 60);
      if (err) return { id: 'speech', ok: false, why: `the download of ${f.name} failed (${err}). ${e.npm_mirror ? 'If Hugging Face cannot be reached from this computer, run again with --speech-source npm' : 'This size comes from Hugging Face only: run it on a computer that can open huggingface.co'}` };
    }
  } else return { id: 'speech', ok: false, why: `unknown --speech-source "${source}". Use huggingface or npm` };
  // checks: every file is there, the small ones are readable settings, the two network files are compared with the copies that were run when this was built
  const sums = {};
  for (const f of e.files) {
    const file = join(dir, f.name); if (!existsSync(file) || statSync(file).size === 0) return { id: 'speech', ok: false, why: `the file ${f.name} is missing or empty after the download` };
    if (f.name.endsWith('.json')) { try { JSON.parse(readFileSync(file, 'utf8')); } catch { rmSync(file, { force: true }); return { id: 'speech', ok: false, why: `the file ${f.name} is not what was expected (a web page instead of the file?). It was deleted` }; } }
    if (f.name.endsWith('.onnx')) {
      sums[f.name] = await sha256(file); const size = statSync(file).size;
      if (size < 1e6) { rmSync(file, { force: true }); return { id: 'speech', ok: false, why: `the file ${f.name} is far too small to be the network. It was deleted` }; }
      if (f.sha256 && sums[f.name] !== f.sha256) notes.push(`${f.name} is not byte for byte the copy that was run when this was built (${mb(size)}, sha256 ${sums[f.name].slice(0, 12)}...). It may be a newer export of the same model; check the first dictations with care`);
      else if (f.sha256) console.log(`   ${f.name}: ${mb(size)}, the same file that was run when this was built`);
      else console.log(`   ${f.name}: ${mb(size)}, sha256 ${sums[f.name]} (no checksum was recorded for this size: it was not run when this was built)`);
    }
  }
  const lic = await download('https://raw.githubusercontent.com/openai/whisper/main/LICENSE', join(dir, 'LICENSE-whisper.txt'), 2); if (lic) notes.push('the Whisper licence text could not be downloaded: read it at https://github.com/openai/whisper');
  const record = join(DIR, 'installed.json'), all = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : {};
  all[e.key] = { installed_at: new Date().toISOString(), source: source === 'npm' ? `npm package ${e.npm_mirror}` : e.base_url, sha256: sums };
  writeFileSync(record, `${JSON.stringify(all, null, 1)}\n`);
  for (const n of notes) console.log(`   NOTE: ${n}`);
  return { id: 'speech', ok: true, why: `installed: server/models/${e.folder}. Restart the server; "Dictate a note" then writes the text on this server. Try it with: node scripts/speech-proof.mjs` };
}

mkdirSync(DIR, { recursive: true });
console.log('Dental Hub: AI models for internal use only. Licences and limits: docs/AI-LICENSING.md');
console.log('Safety: a .pt file can run code when opened. This script takes it only from the named source and checks its size and checksum first.');
const results = []; for (const id of only ? [only] : Object.keys(MODELS)) results.push(id === 'dentalsegmentator' ? await installDentalSegmentator() : id === 'speech' ? await installSpeech() : await install(id));
console.log('\nSummary');
for (const r of results) console.log(` ${r.ok ? 'INSTALLED    ' : 'NOT INSTALLED'}  ${r.id}: ${r.why}`);
console.log(results.some((r) => r.ok) ? '\nRestart the server. The X-ray screen will offer the installed model. Until then the rule engine and the dentist\'s own measurements keep working.' : '\nNothing was installed. The app keeps working with the rule engine and the dentist\'s own measurements.');
process.exit(results.every((r) => r.ok) ? 0 : 1);
