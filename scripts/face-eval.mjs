#!/usr/bin/env node
/**
 * How well the face model of the smile design tool finds the points on your own pictures.
 *
 *   npm run build                                  (once, so server/dist exists)
 *   node scripts/face-eval.mjs <folder>            every picture in the folder that has its reference file beside it
 *   node scripts/face-eval.mjs <folder> --synthetic   also turned, mirrored, darkened, blurred and drawn over copies (labelled synthetic)
 *   node scripts/face-eval.mjs <folder> --json     the full result as JSON (also written to <folder>/face-eval.json)
 *   node scripts/face-eval.mjs <folder> --once     one run of the model per photo, without the straightened retry the app does (to compare)
 *
 * A reference file is the picture's name with .json instead of .jpg or .png. It holds the points a person marked by hand,
 * in pixels of the picture: make it with "Mark reference points for accuracy" in the smile design tool, or by hand:
 *   { "condition": "retractor", "real": true, "source": "...", "licence": "...", "marked_by": "...",
 *     "points": { "pupil_left": [203, 102], "pupil_right": [245, 103], "mouth_left": [...], "mouth_right": [...],
 *                 "between_eyes": [...], "nose_tip": [...], "upper_lip": [...], "chin": [...] },
 *     "upper_lip_line": [[x, y], ...], "lower_lip_line": [[x, y], ...] }
 * Only the two pupils are required. Left and right are the sides of the picture. Errors are given in pixels and as a share
 * of the distance between the two reference pupils (normalised mean error). The model runs here, on this computer; nothing is sent anywhere.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url);
const need = (f) => { const p = path.join(ROOT, 'server/dist/core', f); if (!fs.existsSync(p)) { console.error('Run "npm run build" first.'); process.exit(2); } return require(p); };
const score = need('facescore.js'), img = need('faceimage.js'), model = need('facemodel.js');
const args = process.argv.slice(2), folder = args.find((a) => !a.startsWith('--')), has = (f) => args.includes(f);
if (!folder || !fs.existsSync(folder)) { console.error('Use: node scripts/face-eval.mjs <folder with pictures and their .json reference files> [--synthetic] [--json]'); process.exit(2); }
if (!model.facePackageDir()) { console.error('The face model package is not installed here (run npm install).'); process.exit(1); }

async function run(pic) {
  const { pic: small } = img.fitTo(pic, 640), t = Date.now(), a = await (has('--once') ? model.findFaceOnce : model.findFace)(small.rgb, small.w, small.h), ms = Date.now() - t;
  return { pred: a.found ? score.answerToPixels(a, pic.w, pic.h) : null, ms, confidence: a.confidence, straightened: a.straightened };
}
const pics = fs.readdirSync(folder).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort(), scores = [], problems = [];
for (const f of pics) {
  const jf = path.join(folder, f.replace(/\.(jpe?g|png)$/i, '.json'));
  if (!fs.existsSync(jf)) { problems.push(`${f}: no reference file ${path.basename(jf)}, left out`); continue; }
  let ref; try { ref = JSON.parse(fs.readFileSync(jf, 'utf8')); } catch { problems.push(`${f}: the reference file is not valid JSON, left out`); continue; }
  const bad = score.checkReference(ref); if (bad.length) { problems.push(`${f}: ${bad.join('; ')}, left out`); continue; }
  const pic = img.decodePicture(fs.readFileSync(path.join(folder, f))), r = await run(pic);
  scores.push({ ...score.scorePicture(f, ref, r.pred, r.ms, r.confidence), predicted: r.pred, straightened: r.straightened });
  process.stderr.write('.');
  if (has('--synthetic')) {
    const d = Math.hypot(ref.points.pupil_right[0] - ref.points.pupil_left[0], ref.points.pupil_right[1] - ref.points.pupil_left[1]);
    const variants = [
      ['synthetic: head tilted 10 degrees (photo turned)', () => [img.rotate(pic, 10), score.rotateRef(ref, 10, pic.w, pic.h)]],
      ['synthetic: head tilted 20 degrees (photo turned)', () => [img.rotate(pic, -20), score.rotateRef(ref, -20, pic.w, pic.h)]],
      ['synthetic: head tilted 30 degrees (photo turned)', () => [img.rotate(pic, 30), score.rotateRef(ref, 30, pic.w, pic.h)]],
      ['synthetic: half size', () => { const s = img.resize(pic, Math.round(pic.w / 2), Math.round(pic.h / 2)); return [s, score.scaleRef(ref, s.w / pic.w)]; }],
      ['synthetic: dark (40% light)', () => [img.brightness(pic, 0.4), ref]],
      ['synthetic: soft focus', () => [img.blur(pic, Math.max(1, Math.round(d * 0.04))), ref]],
      ['synthetic: mirror image', () => [img.flip(pic), score.flipRef(ref, pic.w)]],
      ['synthetic: glasses frame drawn', () => [img.drawGlasses(pic, ref), ref]],
      ['synthetic: eyes hidden by a dark bar', () => [img.drawEyeBar(pic, ref), ref]],
      ['synthetic: cheek retractor drawn', () => [img.drawRetractor(pic, ref), ref]],
    ];
    for (const [cond, make] of variants) { const [p2, r2] = make(), r = await run(p2); scores.push({ ...score.scorePicture(`${f} (${cond})`, { ...r2, condition: cond, real: false }, r.pred, r.ms, r.confidence), predicted: r.pred, straightened: r.straightened }); process.stderr.write('.'); }
  }
}
process.stderr.write('\n');
const summary = score.summarise(scores).map((s) => ({ ...s, straightened: scores.filter((x) => x.condition === s.condition && x.straightened).length }));
const out = { model: { ...model.FACE_MODEL, version: model.faceModelVersion() }, mode: has('--once') ? 'one run per photo' : 'as the app: straightened retry when tilted over 15 degrees or no face found', limits: score.LIMITS, when: new Date().toISOString(), pictures: scores, summary, problems };
fs.writeFileSync(path.join(folder, 'face-eval.json'), JSON.stringify(out, null, 1));
if (has('--json')) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
const pc = (v) => (v === undefined ? '-' : `${(v * 100).toFixed(1)}%`), dg = (v) => (v === undefined ? '-' : `${v.toFixed(1)}`);
console.log(`Face model: ${out.model.name} ${out.model.version} (${out.mode}). Errors as a share of the distance between the pupils (mean / worst).\n`);
console.log('condition                                   n  real  found  | eyes          mouth corners  midline        lip lines      | pupil line deg  midline deg | ms   | verdict');
for (const s of summary) {
  const g = (k) => (s.groups[k] ? `${pc(s.groups[k].mean)} / ${pc(s.groups[k].worst)}`.padEnd(14) : '-'.padEnd(14));
  console.log(`${s.condition.slice(0, 42).padEnd(42)} ${String(s.pictures).padStart(3)} ${String(s.real).padStart(4)} ${pc(s.found_share).padStart(6)}  | ${g('eyes')} ${g('mouth_corners')} ${g('midline')} ${g('lip_lines')} | ${dg(s.angle_pupils_deg?.mean)} / ${dg(s.angle_pupils_deg?.worst)}`.padEnd(150) + ` ${dg(s.angle_midline_deg?.mean)} / ${dg(s.angle_midline_deg?.worst)} | ${String(s.ms_mean).padStart(4)} | ${s.verdict}${s.straightened ? ` | straightened retry on ${s.straightened}` : ''}`);
}
for (const p of problems) console.log(`NOTE: ${p}`);
console.log(`\nWritten: ${path.join(folder, 'face-eval.json')}`);
