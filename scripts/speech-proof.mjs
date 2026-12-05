#!/usr/bin/env node
/**
 * Proof that the speech to text model installed on this machine really runs, outside the web app.
 * It reads a .wav file (16 bit), turns it into text with the model the server would use, and prints the text and the time taken.
 *
 *   npm run build                              (once, so server/dist exists)
 *   node scripts/speech-proof.mjs              the public domain test recording in server/sample-media/audio
 *   node scripts/speech-proof.mjs my.wav ar    another recording, language en, ar or auto (default auto)
 *
 * The recording is read from disk by this script only. The web app never stores sound.
 */
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), require = createRequire(import.meta.url);
process.chdir(ROOT);
if (!existsSync(join(ROOT, 'server/dist/core/whisper.js'))) { console.error('Run "npm run build" first.'); process.exit(2); }
const w = require(join(ROOT, 'server/dist/core/whisper.js')), sp = require(join(ROOT, 'server/dist/core/speech.js'));
const file = process.argv[2] ?? join(ROOT, 'server/sample-media/audio/kennedy-ask-not.wav'), lang = process.argv[3] ?? 'auto';
const e = sp.installedSpeechEngine();
if (!e) { console.error(sp.SPEECH_MISSING); process.exit(1); }
if (!existsSync(file)) { console.error(`No such file: ${file}`); process.exit(2); }
const sound = w.readWav(readFileSync(file));
let t = Date.now(); const model = await w.loadSpeechModel(e.dir, e.hints); const load = Date.now() - t;
const r = await w.transcribe(model, sound, lang);
console.log(JSON.stringify({ engine: e.key, name: e.name, licence: e.licence, file, seconds_of_sound: r.seconds, language: r.language, windows: r.windows, load_ms: load, ms: r.ms, seconds_per_minute_of_sound: Math.round((r.ms / 1000 / r.seconds) * 600) / 10, memory_mb: Math.round(process.memoryUsage().rss / 1048576), processor: `${os.cpus()[0]?.model ?? 'unknown'}, ${os.cpus().length} cores`, text: r.text }, null, 1));
