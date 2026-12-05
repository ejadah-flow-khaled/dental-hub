#!/usr/bin/env node
/**
 * Puts the pictures used in docs/SMILE-LANDMARKS.md into a folder, each with its reference file beside it,
 * so the accuracy check can be repeated:
 *
 *   node scripts/face-eval-fetch.mjs /tmp/face-eval
 *   node scripts/face-eval.mjs /tmp/face-eval --synthetic
 *
 * The pictures are not kept in this repository. 24 are official portraits of members of the US Congress from the
 * unitedstates/images project on GitHub (public domain, US government work); one is the sample portrait already in
 * server/sample-media/photos (NASA, public domain). The reference points come from scripts/face-eval-refs.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2];
if (!out) { console.error('Use: node scripts/face-eval-fetch.mjs <empty folder>'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const refs = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'face-eval-refs.json'), 'utf8')).pictures;
let ok = 0, bad = 0;
for (const [name, ref] of Object.entries(refs)) {
  const target = path.join(out, name);
  try {
    if (name === 'astronaut.jpg') fs.copyFileSync(path.join(ROOT, 'server', 'sample-media', 'photos', 'portrait-astronaut.jpg'), target);
    else if (!fs.existsSync(target)) {
      const r = await fetch(ref.source); if (!r.ok) throw new Error(`HTTP ${r.status}`);
      fs.writeFileSync(target, Buffer.from(await r.arrayBuffer()));
    }
    fs.writeFileSync(target.replace(/\.jpg$/, '.json'), JSON.stringify(ref, null, 1)); ok++;
  } catch (e) { console.error(`${name}: could not get ${ref.source} (${e.message})`); bad++; }
}
console.log(`${ok} pictures with reference files in ${out}${bad ? `, ${bad} missing` : ''}.`);
process.exit(bad ? 1 : 0);
