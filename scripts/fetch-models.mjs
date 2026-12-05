#!/usr/bin/env node
/**
 * Downloads the AI models named in server/models/manifest.json and turns them into the ONNX files the server runs.
 * The weight files are never stored in the repository. This script puts them in server/models/ on the machine that runs the clinic server.
 *
 * Plain Node 22, no extra packages.   Usage:   node scripts/fetch-models.mjs [flags]
 *   --only eurico|subglitch   one model only
 *   --skip-convert            download and check only, do not make the ONNX file
 *   --install-tools           allow this script to run "python -m pip install ultralytics onnx" when they are missing
 *   --from <file>             use a best.pt you already have, instead of downloading (needs --only)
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
if (only && !MODELS[only]) { console.error(`Unknown model "${only}". Use eurico or subglitch.`); process.exit(2); }
if (from && !only) { console.error('--from needs --only, so the script knows which model the file is.'); process.exit(2); }
if (!existsSync(MANIFEST)) { console.error(`The manifest is missing: ${MANIFEST}. Run this script from a full copy of the project.`); process.exit(2); }

const sha256 = (file) => new Promise((ok, bad) => { const h = createHash('sha256'); createReadStream(file).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', bad); });
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

/** Downloads with Node itself; if that fails (for example behind a company proxy) tries the curl program, which follows the proxy settings of the computer. */
async function download(url, file) {
  const tmp = `${file}.part`;
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60000) });
    if (!r.ok || !r.body) throw new Error(`the server answered ${r.status}`);
    const total = Number(r.headers.get('content-length')) || 0; let got = 0, shown = -1;
    const body = Readable.fromWeb(r.body); body.on('data', (d) => { got += d.length; const p = total > 2e6 ? Math.min(10, Math.floor((got * 10) / total)) : -1; if (p !== shown && p >= 0) { shown = p; process.stdout.write(`\r   ${p * 10}% of ${mb(total)}`); } });
    await pipeline(body, createWriteStream(tmp)); if (shown >= 0) process.stdout.write('\n');
    renameSync(tmp, file); return null;
  } catch (e) {
    rmSync(tmp, { force: true });
    const curl = spawnSync('curl', ['-L', '--fail', '--silent', '--show-error', '--max-time', '900', '-o', tmp, url], { encoding: 'utf8' });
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

mkdirSync(DIR, { recursive: true });
console.log('Dental Hub: AI models for internal use only. Licences and limits: docs/AI-LICENSING.md');
console.log('Safety: a .pt file can run code when opened. This script takes it only from the named source and checks its size and checksum first.');
const results = []; for (const id of only ? [only] : Object.keys(MODELS)) results.push(await install(id));
console.log('\nSummary');
for (const r of results) console.log(` ${r.ok ? 'INSTALLED    ' : 'NOT INSTALLED'}  ${r.id}: ${r.why}`);
console.log(results.some((r) => r.ok) ? '\nRestart the server. The X-ray screen will offer the installed model. Until then the rule engine and the dentist\'s own measurements keep working.' : '\nNothing was installed. The app keeps working with the rule engine and the dentist\'s own measurements.');
process.exit(results.every((r) => r.ok) ? 0 : 1);
