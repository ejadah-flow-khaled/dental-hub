#!/usr/bin/env node
/**
 * Measures the speech to text of "Dictate a note" on a real recording, with the same code the server runs.
 *
 *   node scripts/speech-eval.mjs <audio file> <reference.txt> [--models small,base,tiny|<model folder>] [--lang ar|en|auto]
 *        [--hints on|off|both] [--hint-file <file>] [--words <file>] [--out <file.json>]
 *
 * <audio file>   wav, mp3, m4a, ogg, opus, webm, flac, aac: anything ffmpeg reads (plain 16 bit wav works without ffmpeg).
 * <reference.txt> exactly what was said, as text.
 * --models       the installed sizes to try (default: every installed size), or a path to a model folder.
 * --hints        give the model the dental hint words before it listens: on, off, or both (default both).
 * --hint-file    use the text in this file as the hint instead of the manifest's.
 * --words        a file with the clinic's own words, one per line, "word = heard1, heard2" to say how the model mishears it.
 * Prints per size and hint setting: size on disk, seconds of sound, time, seconds per minute of sound, peak memory,
 * word and character error rates before and after the dental word correction, dental terms right, the text, and the mistakes.
 * Writes the same as JSON next to the audio (or to --out). Needs `npm run build` first. Each run is done in its own process,
 * so the memory figure belongs to that run only. The recording itself is read in memory and not copied anywhere.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), DIST = path.join(ROOT, 'server', 'dist', 'core');
const load = async (m) => import(path.join(DIST, m));
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };

/** The recording as 16 kHz mono samples. */
async function readSound(file) {
  const w = await load('whisper.js');
  const buf = fs.readFileSync(file);
  if (buf.toString('ascii', 0, 4) === 'RIFF') { try { return w.readWav(buf); } catch { /* not 16 bit: ffmpeg below */ } }
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 1 << 30 });
  if (r.error || r.status !== 0) throw new Error(`ffmpeg could not read ${file}: ${r.error?.message ?? String(r.stderr).slice(0, 300)}. Without ffmpeg only 16 bit .wav files can be read.`);
  return w.pcm16ToFloat(new Uint8Array(r.stdout));
}
const dirSize = (d) => { let n = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) n += e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size; return n; };
const peakMb = () => { try { const m = /VmHWM:\s+(\d+) kB/.exec(fs.readFileSync('/proc/self/status', 'utf8')); if (m) return Math.round(Number(m[1]) / 1024); } catch { /* not Linux */ } return Math.round(process.memoryUsage().rss / 1048576); };
const readWords = (file) => (file ? fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => { const [w, h] = l.split('='); return { word: w.trim(), heard_as: (h ?? '').split(',').map((x) => x.trim()).filter(Boolean) }; }) : []);

// ---------- one run, in its own process
if (args[0] === '--one') {
  const [, audio, refFile, dir, lang, hintMode, hintFile, wordsFile] = args;
  const w = await load('whisper.js'), sc = await load('arscore.js'), fx = await load('dentalfix.js'), sp = await load('speech.js');
  const engine = sp.speechEngines().find((e) => e.dir === dir) ?? sp.speechEngines()[0], words = readWords(wordsFile === '-' ? '' : wordsFile);
  const baseHint = hintFile !== '-' ? fs.readFileSync(hintFile, 'utf8').trim() : engine?.hints?.[lang === 'en' ? 'en' : 'ar'];
  const hints = hintMode === 'on' ? { ar: fx.dentalHint('ar', baseHint, words), en: fx.dentalHint('en', engine?.hints?.en, words) } : undefined;
  const sound = await readSound(audio), reference = fs.readFileSync(refFile, 'utf8').trim();
  const t0 = Date.now(), model = await w.loadSpeechModel(dir, hints), loadMs = Date.now() - t0;
  const heard = await w.transcribe(model, sound, lang);
  const fixed = fx.correctDental(heard.text, { clinicWords: words, lang: heard.language });
  const general = fx.correctDental(heard.text, { clinicWords: words, lang: heard.language, learnt: false });
  const raw = sc.score(reference, heard.text), cor = sc.score(reference, fixed.text), gen = sc.score(reference, general.text);
  const brief = (s) => ({ words: s.words, wer: s.wer, words_right: s.words_right, cer: s.cer, terms_right: s.terms.right, terms_total: s.terms.total, terms: s.terms.list, mistakes: sc.mistakes(s) });
  process.stdout.write(JSON.stringify({ seconds: heard.seconds, ms: heard.ms, load_ms: loadMs, per_minute_s: Math.round((heard.ms / 1000 / (heard.seconds / 60)) * 10) / 10, peak_mb: peakMb(), language: heard.language, windows: heard.windows, hint: hints ? hints[heard.language] : null, text: heard.text, corrected_text: fixed.text, corrections: fixed.corrections, raw: brief(raw), corrected: brief(cor), general_rules_only: brief(gen) }));
  process.exit(0);
}

// ---------- the whole evaluation
const [audio, refFile] = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
if (!audio || !refFile) { console.error('Use: node scripts/speech-eval.mjs <audio file> <reference.txt> [--models small,base] [--lang ar] [--hints on|off|both] [--words file]'); process.exit(2); }
for (const f of [audio, refFile]) if (!fs.existsSync(f)) { console.error(`Not found: ${f}`); process.exit(2); }
if (!fs.existsSync(path.join(DIST, 'arscore.js'))) { console.error('Build first: npm run build'); process.exit(2); }
const sp = await load('speech.js'), engines = sp.speechEngines();
const w = await load('whisper.js');
const wanted = (opt('--models', '') || engines.filter((e) => !w.folderProblem(e.dir)).map((e) => e.key.replace(/^whisper-/, '')).join(',')).split(',').map((s) => s.trim()).filter(Boolean);
const runs = [], lang = opt('--lang', 'ar'), hintModes = { on: ['on'], off: ['off'], both: ['off', 'on'] }[opt('--hints', 'both')] ?? ['off', 'on'];
for (const m of wanted) {
  const e = engines.find((x) => x.key === m || x.key === `whisper-${m}`), dir = e ? e.dir : path.resolve(m);
  if (w.folderProblem(dir)) { console.log(`${m}: not installed here (${w.folderProblem(dir)}). Install with: node scripts/fetch-models.mjs --only speech --speech ${m}`); continue; }
  for (const h of hintModes) {
    process.stdout.write(`${e?.key ?? m}, hints ${h}: listening...`);
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--one', path.resolve(audio), path.resolve(refFile), dir, lang, h, opt('--hint-file', '-'), opt('--words', '-')], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (r.status !== 0) { console.log(` failed: ${(r.stderr || r.stdout).slice(-400)}`); continue; }
    const one = JSON.parse(r.stdout); runs.push({ model: e?.key ?? m, folder: dir, size_mb: Math.round(dirSize(dir) / 1048576), hints: h, ...one });
    console.log(' done');
  }
}
const pct = (x) => `${Math.round(x * 1000) / 10}%`;
console.log(`\nRecording: ${path.basename(audio)}   Language asked: ${lang}   Reference: ${runs[0]?.raw.words ?? '?'} words\n`);
console.log('model            MB  hints  sound s  time s  s per min  peak MB | words right  WER    CER    terms | after correction: words right  WER    CER    terms | general rules only: words right  terms');
for (const r of runs) console.log(`${r.model.padEnd(15)} ${String(r.size_mb).padStart(4)}  ${r.hints.padEnd(5)} ${String(r.seconds).padStart(7)} ${String((r.ms / 1000).toFixed(1)).padStart(7)} ${String(r.per_minute_s).padStart(10)} ${String(r.peak_mb).padStart(8)} | ${pct(r.raw.words_right).padStart(11)} ${pct(r.raw.wer).padStart(6)} ${pct(r.raw.cer).padStart(6)} ${`${r.raw.terms_right}/${r.raw.terms_total}`.padStart(5)} | ${pct(r.corrected.words_right).padStart(29)} ${pct(r.corrected.wer).padStart(6)} ${pct(r.corrected.cer).padStart(6)} ${`${r.corrected.terms_right}/${r.corrected.terms_total}`.padStart(5)} | ${pct(r.general_rules_only.words_right).padStart(31)} ${`${r.general_rules_only.terms_right}/${r.general_rules_only.terms_total}`.padStart(6)}`);
for (const r of runs) {
  console.log(`\n--- ${r.model}, hints ${r.hints}\nheard:     ${r.text}\ncorrected: ${r.corrected_text}`);
  if (r.corrections.length) console.log(`corrected words: ${r.corrections.map((c) => `${c.from} -> ${c.to} (${c.why})`).join('; ')}`);
  console.log(`mistakes left: ${r.corrected.mistakes.join('; ') || 'none'}`);
}
// The owner's rule for choosing a size (5 December 2026): faster than speech on an idle computer (under 60 seconds per minute of sound)
// and clearly more accurate than small (at least 5 points more words right, judged on the general rules only, not on the rules made from one recording).
const best = (m) => runs.filter((r) => r.model === m).sort((a, b) => b.general_rules_only.words_right - a.general_rules_only.words_right)[0];
const base = best('whisper-small'), fast = runs.filter((r) => r.per_minute_s < 60);
const better = fast.filter((r) => r.model !== 'whisper-small' && (!base || r.general_rules_only.words_right - base.general_rules_only.words_right >= 0.05)).sort((a, b) => b.general_rules_only.words_right - a.general_rules_only.words_right);
if (runs.length) console.log(`\nChoice by the rule "faster than speech on an idle computer and at least 5 points more words right than small": ${better[0] ? `${better[0].model} with hints ${better[0].hints} (${pct(better[0].general_rules_only.words_right)} words right, ${better[0].per_minute_s} s per minute)` : base ? 'no size beats small by that much while staying faster than speech: keep small, or decide on the numbers above' : 'small was not measured, so there is nothing to compare with'}. Check the computer was idle while this ran.`);
const out = opt('--out', `${audio.replace(/\.[^.]+$/, '')}.eval.json`);
fs.writeFileSync(out, JSON.stringify({ recording: path.basename(audio), reference: fs.readFileSync(refFile, 'utf8').trim(), language: lang, processor: (await import('node:os')).cpus()[0]?.model, cores: (await import('node:os')).cpus().length, when: new Date().toISOString(), runs }, null, 1));
console.log(`\nWritten: ${out}`);
