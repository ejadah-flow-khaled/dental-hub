/**
 * Tests for speech to text on the server ("Dictate a note"). They pass with NO speech model installed: the sound path is checked
 * with made tones, and the whole path through the web address and the helper thread is checked with a tiny stand in network
 * that this test writes itself (see tinyspeech.ts; it is not a model and hears nothing). Only when a real model has been
 * installed with `node scripts/fetch-models.mjs --only speech` does the last test turn the public domain recording into text.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
delete process.env.DH_SPEECH_DIR; delete process.env.DH_SPEECH_MODEL;
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createApp } from '../main';
import { pool, tx } from '../db/db';
import { FRAMES, MAX_SECONDS, N_FFT, RATE, Tokenizer, byteLevel, cutWindows, dropLoop, folderProblem, isSilent, loadSpeechModel, logMel, loudness, melFilters, pcm16ToFloat, readWav, resample, transcribe } from '../core/whisper';
import { SPEECH_INSTALL, installedSpeechEngine, speechEngines } from '../core/speech';
import { STAND_IN, writeStandInSpeech } from './tinyspeech';

const DOCTOR = 'dr.hany@smilepoint.test', IT = 'it@smilepoint.test', VIEWER = 'viewer@smilepoint.test', OTHER = 'it@deltadental.test', URL = '/api/ai/transcribe';
const RECORDING = path.resolve(__dirname, '..', '..', 'sample-media', 'audio', 'kennedy-ask-not.wav');
const SAID = 'And so my fellow Americans ask not what your country can do for you ask what you can do for your country';
let app: any, base = '', dir = '', loopDir = '', threshold = 0;
const jar: Record<string, string> = {};
async function cookie(who: string) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  return jar[who];
}
async function api(who: string | null, method: string, url: string, body?: unknown) {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(who ? { cookie: await cookie(who) } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ } return { status: r.status, data };
}
/** Sends sound the way the dictation screen does: plain 16 bit samples with the rate and the language in headers. */
async function send(who: string | null, sound: Float32Array | Uint8Array, rate = RATE, language = 'auto') {
  const raw = sound instanceof Uint8Array ? sound : toPcm16(sound);
  const r = await fetch(base + URL, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-rate': String(rate), 'x-language': language, ...(who ? { cookie: await cookie(who) } : {}) }, body: new Uint8Array(raw) });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ } return { status: r.status, data };
}
const toPcm16 = (x: Float32Array) => { const b = Buffer.alloc(x.length * 2); for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), i * 2); return new Uint8Array(b); };
const tone = (amp: number, seconds: number, hz = 300, rate = RATE) => { const x = new Float32Array(Math.round(seconds * rate)); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate); return x; };
const melMean = (x: Float32Array) => { const m = logMel(x, 80); let s = 0; for (const v of m) s += v; return s / m.length; };
const LOUD = tone(0.5, 3), SOFT = tone(0.02, 3);

before(async () => {
  threshold = (melMean(LOUD) + melMean(SOFT)) / 2;   // the stand in says "Arabic" above this, "English" below: worked out here, outside the network
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-speech-')); writeStandInSpeech(dir, threshold);
  loopDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-speech-loop-')); writeStandInSpeech(loopDir, threshold, true);
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
after(async () => {
  delete process.env.DH_SPEECH_DIR; delete process.env.DH_SPEECH_MODEL;
  await pool.query(`update organisations set settings = settings - 'speech' where settings ? 'speech' and name like 'Smile%'`);   // only the clinic this file changed: other test files use clinics of their own
  await app.close(); await pool.end(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(loopDir, { recursive: true, force: true });
});

test('sound path: samples, change of rate, cutting at pauses, silence, and the picture of the sound', () => {
  // 16 bit samples to numbers
  const two = pcm16ToFloat(new Uint8Array([0x00, 0x40, 0x00, 0xc0, 0xff, 0x7f])); assert.equal(two.length, 3); assert.ok(Math.abs(two[0] - 0.5) < 1e-6); assert.ok(Math.abs(two[1] + 0.5) < 1e-6); assert.ok(two[2] > 0.9999);
  // change of rate: a 440 Hz tone recorded at 48000 comes out as the same tone at 16000, and a tone above half the new rate is removed
  const down = resample(tone(0.5, 1, 440, 48000), 48000), want = tone(0.5, 1, 440); assert.equal(down.length, 16000);
  let worst = 0; for (let i = 400; i < 15600; i++) worst = Math.max(worst, Math.abs(down[i] - want[i])); assert.ok(worst < 0.01, `resampled tone differs by ${worst}`);
  assert.ok(loudness(resample(tone(0.5, 1, 11000, 48000), 48000), 400, 15600) < 0.01, 'a tone above 8000 Hz must not come through as a false lower tone');
  const up = resample(tone(0.5, 1, 440, 8000), 8000), wantUp = tone(0.5, 1, 440); let worstUp = 0; for (let i = 400; i < 15600; i++) worstUp = Math.max(worstUp, Math.abs(up[i] - wantUp[i])); assert.ok(worstUp < 0.01);
  assert.equal(resample(want, RATE), want, 'same rate: the same samples');
  // cutting: 70 seconds with a quiet second at 27.5 to 28.5 and at 55 to 56 gives three windows cut inside the quiet parts, none longer than 30 seconds
  const long = tone(0.3, 70); long.fill(0, 27.5 * RATE, 28.5 * RATE); long.fill(0, 55 * RATE, 56 * RATE);
  const cuts = cutWindows(long); assert.equal(cuts.length, 3); assert.equal(cuts[0].start, 0); assert.equal(cuts[2].end, long.length);
  for (const c of cuts) assert.ok(c.end - c.start <= 30 * RATE);
  assert.ok(cuts[0].end >= 27.5 * RATE && cuts[0].end <= 28.5 * RATE, `first cut at ${cuts[0].end / RATE}`); assert.ok(cuts[1].end >= 55 * RATE && cuts[1].end <= 56 * RATE, `second cut at ${cuts[1].end / RATE}`);
  assert.equal(cuts[1].start, cuts[0].end); assert.deepEqual(cutWindows(tone(0.3, 12)), [{ start: 0, end: 12 * RATE }]);
  const noPause = cutWindows(tone(0.3, 61)); assert.equal(noPause.length, 3); for (const c of noPause) assert.ok(c.end - c.start <= 30 * RATE && c.end - c.start >= 1);
  // silence
  assert.equal(isSilent(new Float32Array(RATE * 2)), true); assert.equal(isSilent(tone(0.001, 2)), true); assert.equal(isSilent(SOFT), false); assert.equal(isSilent(LOUD), false);
  // the mel filters: 80 bands over 201 frequency steps, each with unit area in Hz, the first band lowest
  const f = melFilters(80), bins = N_FFT / 2 + 1; assert.equal(f.length, 80 * bins);
  const peak = (row: number) => { let b = 0; for (let k = 0; k < bins; k++) if (f[row * bins + k] > f[row * bins + b]) b = k; return b; };
  assert.ok(peak(0) < peak(40) && peak(40) < peak(79)); for (const row of [0, 20, 79]) { let area = 0; for (let k = 0; k < bins; k++) area += f[row * bins + k] * (RATE / N_FFT); assert.ok(Math.abs(area - 1) < 0.2, `band ${row} area ${area}`); }
  // the picture: 80 rows by 3000 columns; a 1000 Hz tone is strongest in the band that holds 1000 Hz, silence is flat, and the part after the sound is at the floor
  const pic = logMel(tone(0.5, 2, 1000), 80); assert.equal(pic.length, 80 * FRAMES);
  let band = 0; for (let m = 0; m < 80; m++) if (pic[m * FRAMES + 100] > pic[band * FRAMES + 100]) band = m;
  const k1000 = Math.round((1000 * N_FFT) / RATE); let holds = 0; for (let m = 0; m < 80; m++) if (f[m * bins + k1000] > f[holds * bins + k1000]) holds = m;
  assert.equal(band, holds); assert.ok(pic[band * FRAMES + 100] - pic[band * FRAMES + 2500] > 1.9, 'eight orders of ten between the tone and the floor, divided by four');
  const quiet = logMel(new Float32Array(RATE), 80); assert.ok(quiet.every((v) => v === quiet[0]));
});

test('tokens: text and Arabic letters come back whole, a hint is turned into tokens, and a tail that goes round in circles is cut', () => {
  const vocab: Record<string, number> = {}; [' tooth', ' ضرس', ' 36', 'ache'].forEach((w, i) => { vocab[byteLevel(w)] = i; }); vocab[byteLevel(' ')] = 4; vocab.t = 5; vocab.o = 6; vocab.to = 7; vocab[byteLevel(' to')] = 8;
  const tk = new Tokenizer(vocab, { '<|end|>': 9 }, ['#version', 't o', `${byteLevel(' ')} to`]);
  assert.equal(tk.decode([0, 1, 2, 3, 9], 9), ' tooth ضرس 36ache'); assert.equal(tk.decode([1]), ' ضرس');
  assert.deepEqual(tk.encode(' to'), [8], 'the merges are applied in their order'); assert.deepEqual(tk.encode('to'), [7]);
  assert.deepEqual(dropLoop([1, 2, 3, 4, 5]), { ids: [1, 2, 3, 4, 5], looped: false });
  assert.deepEqual(dropLoop([9, 1, 2, 1, 2, 1, 2, 1, 2]), { ids: [9, 1, 2], looped: true }); assert.deepEqual(dropLoop([7, 7, 7, 7, 7]).ids, [7]);
  assert.deepEqual(dropLoop([1, 2, 1, 2, 1, 2]).looped, false, 'three times is still allowed: people repeat themselves');
});

test('decoding loop on the stand in network: the text, the language chosen from the sound, windows joined, silence skipped, a runaway text stopped', async () => {
  assert.equal(folderProblem(dir), null); assert.match(String(folderProblem(path.join(dir, 'nothing'))), /not there/);
  const m = await loadSpeechModel(dir, { en: 'x', ar: 'x' });
  const loud = await transcribe(m, LOUD, 'auto'), soft = await transcribe(m, SOFT, 'auto');
  assert.equal(loud.text, STAND_IN.text); assert.equal(soft.text, STAND_IN.text);
  assert.equal(loud.language, 'ar', 'above the threshold worked out in this test'); assert.equal(soft.language, 'en', 'below it');
  assert.equal((await transcribe(m, LOUD, 'en')).language, 'en', 'a language chosen by the dentist is not overruled'); assert.equal((await transcribe(m, SOFT, 'ar')).language, 'ar');
  // 70 seconds with two quiet seconds: three windows, the text three times, in order
  const long = tone(0.3, 70); long.fill(0, 27.5 * RATE, 28.5 * RATE); long.fill(0, 55 * RATE, 56 * RATE);
  const seen: number[] = [], r = await transcribe(m, long, 'en', (done) => seen.push(done));
  assert.equal(r.windows, 3); assert.equal(r.text, [STAND_IN.text, STAND_IN.text, STAND_IN.text].join(' ')); assert.deepEqual(seen, [1, 2, 3]); assert.equal(r.seconds, 70);
  // a silent recording gives no text at all, and a silent window in the middle is skipped
  const none = await transcribe(m, new Float32Array(RATE * 5), 'auto'); assert.equal(none.text, ''); assert.equal(none.skipped_silent, 1);
  const gap = new Float32Array(RATE * 75); gap.set(tone(0.3, 20), 0); gap.set(tone(0.3, 10), 65 * RATE);
  const g = await transcribe(m, gap, 'en'); assert.equal(g.windows, 3); assert.equal(g.skipped_silent, 1); assert.equal(g.text, `${STAND_IN.text} ${STAND_IN.text}`);
  // the variant whose last word leads back to the first would write for ever: it is stopped and the circle is kept once
  const round = await transcribe(await loadSpeechModel(loopDir), LOUD, 'en'); assert.equal(round.text, STAND_IN.text);
});

test('through the web address with the stand in network: text, model card, any rate, limits, bad input, permissions', async () => {
  process.env.DH_SPEECH_DIR = dir;
  const info = await api(DOCTOR, 'GET', URL); assert.equal(info.status, 200); assert.equal(info.data.installed, true); assert.equal(info.data.engine.key, 'stand-in'); assert.equal(info.data.rate, 16000); assert.equal(info.data.max_seconds, 300);
  assert.equal(info.data.browser_fallback, true, 'allowed until IT says no'); assert.match(info.data.note, /not stored/);
  const a = await send(DOCTOR, LOUD); assert.equal(a.status, 200, JSON.stringify(a.data)); assert.equal(a.data.text, STAND_IN.text); assert.equal(a.data.language, 'ar'); assert.equal(a.data.seconds, 3);
  assert.equal(a.data.model.name, 'Stand in speech network for the tests (not a model)'); assert.equal(a.data.model.licence, 'own test code'); assert.equal(a.data.model.runs_on, 'this server, processor only'); assert.ok(a.data.ms >= 0); assert.match(a.data.note, /draft/);
  assert.equal((await send(DOCTOR, SOFT)).data.language, 'en'); assert.equal((await send(DOCTOR, SOFT, RATE, 'ar')).data.language, 'ar');
  // the same sound recorded at 48000 and at 8000 samples a second gives the same answer
  const at48 = await send(DOCTOR, tone(0.5, 3, 300, 48000), 48000); assert.equal(at48.status, 200); assert.equal(at48.data.text, STAND_IN.text); assert.equal(at48.data.language, 'ar'); assert.equal(at48.data.seconds, 3);
  assert.equal((await send(DOCTOR, tone(0.5, 3, 300, 8000), 8000)).data.text, STAND_IN.text);
  // several recordings at once are answered one after the other, each with its own answer
  const many = await Promise.all([send(DOCTOR, LOUD), send(DOCTOR, SOFT), send(DOCTOR, LOUD), send(DOCTOR, SOFT)]); assert.deepEqual(many.map((x) => x.data.language), ['ar', 'en', 'ar', 'en']);
  // silence gives an empty text, not invented words
  const hush = await send(DOCTOR, new Float32Array(RATE * 2)); assert.equal(hush.status, 200); assert.equal(hush.data.text, ''); assert.equal(hush.data.silent_windows, 1);
  // bad input is refused with a plain sentence
  assert.equal((await send(DOCTOR, new Uint8Array(4001), RATE)).status, 400, 'an odd number of bytes'); assert.equal((await send(DOCTOR, new Float32Array(1000))).status, 400, 'a sixteenth of a second');
  assert.equal((await send(DOCTOR, LOUD, 4000)).status, 400); assert.equal((await send(DOCTOR, LOUD, 96000)).status, 400); assert.equal((await send(DOCTOR, LOUD, RATE, 'fr')).status, 400);
  const tooLong = await send(DOCTOR, new Uint8Array((MAX_SECONDS + 1) * 8000 * 2), 8000); assert.equal(tooLong.status, 413); assert.match(tooLong.data.message, /5 minutes/);
  assert.equal((await send(DOCTOR, new Uint8Array(MAX_SECONDS * 8000 * 2), 8000)).status, 200, 'exactly five minutes is accepted');
  // permissions: writing visit notes is needed to dictate; reading them is enough to see what is installed
  assert.equal((await send(null, LOUD)).status, 401); assert.equal((await send(VIEWER, LOUD)).status, 403); assert.equal((await api(VIEWER, 'GET', URL)).status, 200); assert.equal((await api(null, 'GET', URL)).status, 401);
});

test('the browser fallback is a clinic choice made by IT, kept when the clinic profile is saved, and not shared between clinics', async () => {
  process.env.DH_SPEECH_DIR = dir;
  assert.equal((await api(DOCTOR, 'PUT', `${URL}/settings`, { browser_fallback: false })).status, 403); assert.equal((await api(IT, 'PUT', `${URL}/settings`, { browser_fallback: 'no' })).status, 400);
  const off = await api(IT, 'PUT', `${URL}/settings`, { browser_fallback: false }); assert.equal(off.status, 200); assert.equal((await api(DOCTOR, 'GET', URL)).data.browser_fallback, false);
  assert.equal((await api(OTHER, 'GET', URL)).data.browser_fallback, true, 'the other clinic keeps its own choice');
  const profile = (await api(IT, 'GET', '/api/settings/clinic')).data; assert.equal((await api(IT, 'PUT', '/api/settings/clinic', { name: profile.name, name_ar: profile.name_ar, settings: profile.settings })).status, 200);
  assert.equal((await api(DOCTOR, 'GET', URL)).data.browser_fallback, false, 'saving the clinic profile does not wipe the choice');
  const orgId = (await pool.query("select id from organisations where name like 'Smile%'")).rows[0].id, log = await tx({ orgId } as any, (q) => q(`select summary from audit_log where entity = 'speech_settings' order by at desc limit 1`)); assert.match(log[0].summary, /not allowed/);
  assert.equal((await api(IT, 'PUT', `${URL}/settings`, { browser_fallback: true })).status, 200); assert.equal((await api(DOCTOR, 'GET', URL)).data.browser_fallback, true);
});

test('with no model on the server the answer is one clear sentence with the install command, and nothing breaks', async () => {
  delete process.env.DH_SPEECH_DIR; process.env.DH_SPEECH_MODEL = 'off';
  assert.equal(installedSpeechEngine(), null);
  const info = await api(DOCTOR, 'GET', URL); assert.equal(info.status, 200); assert.equal(info.data.installed, false); assert.equal(info.data.engine, null); assert.equal(info.data.install, SPEECH_INSTALL); assert.match(info.data.missing, /not installed on this server/);
  const r = await send(DOCTOR, LOUD); assert.equal(r.status, 503); assert.match(r.data.message, /node scripts\/fetch-models\.mjs --only speech/); assert.match(r.data.message, /type or paste/);
  // a folder that is only half there counts as not installed
  const half = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-speech-half-')); fs.cpSync(dir, half, { recursive: true }); fs.rmSync(path.join(half, 'onnx', 'decoder_model.onnx')); delete process.env.DH_SPEECH_MODEL; process.env.DH_SPEECH_DIR = half;
  assert.equal((await api(DOCTOR, 'GET', URL)).data.installed, false); assert.equal((await send(DOCTOR, LOUD)).status, 503); fs.rmSync(half, { recursive: true, force: true }); delete process.env.DH_SPEECH_DIR;
  // the manifest names the engines the install command knows, with their licences and the note that they are not medical devices
  const known = speechEngines(); assert.deepEqual(known.map((e) => e.key), ['whisper-small', 'whisper-base', 'whisper-tiny', 'whisper-medium', 'whisper-large-v3-turbo']);
  for (const e of known) { assert.match(e.licence, /MIT/); assert.match(e.note, /[Nn]ot a medical device/); assert.deepEqual(e.languages, ['en', 'ar']); assert.ok(e.research_only); }
});

// This test exists only where a real speech model is installed (and the test recording is present), so a copy without a model shows no skipped test:
// the count is one higher on a machine with the model. Install: see SPEECH_INSTALL.
const REAL_MODEL_HERE = !process.env.DH_SPEECH_DIR && process.env.DH_SPEECH_MODEL !== 'off' && !!installedSpeechEngine() && fs.existsSync(RECORDING);
if (REAL_MODEL_HERE) test('a real speech model, when one is installed on this machine, turns the public domain recording into the words that were said', async (t) => {
  delete process.env.DH_SPEECH_DIR; delete process.env.DH_SPEECH_MODEL;
  const e = installedSpeechEngine();
  if (!e) throw new Error(`no speech model is installed here (${SPEECH_INSTALL})`);
  const words = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean), want = words(SAID);
  const r = await transcribe(await loadSpeechModel(e.dir, e.hints), readWav(fs.readFileSync(RECORDING)), 'auto'), got = words(r.text);
  // word errors by edit distance
  const d: number[][] = Array.from({ length: want.length + 1 }, (_, i) => [i, ...new Array(got.length).fill(0)]); for (let j = 0; j <= got.length; j++) d[0][j] = j;
  for (let i = 1; i <= want.length; i++) for (let j = 1; j <= got.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (want[i - 1] === got[j - 1] ? 0 : 1));
  const errors = d[want.length][got.length], allowed = e.key.includes('tiny') ? 4 : 2;
  t.diagnostic(`${e.key}: "${r.text}" in ${r.ms} ms, ${errors} word errors of ${want.length}`);
  assert.equal(r.language, 'en'); assert.ok(errors <= allowed, `${errors} word errors: "${r.text}"`);
});
