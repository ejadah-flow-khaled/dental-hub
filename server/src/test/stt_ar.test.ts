/**
 * Arabic dictation: the scoring used to measure it, the dental word correction, tooth numbers, the hint words, and the clinic's
 * own words through the app. None of these tests needs a speech model or the network: the network is replaced by a stand in
 * that hears nothing (tinyspeech.ts) or by a recorder of what the decoder is fed.
 * One more test exists only on a machine with a real speech model AND a real Arabic recording with what was said
 * (DH_AR_RECORDING=<audio> and DH_AR_REFERENCE=<text file>): it is defined only then, so it is never "skipped".
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { createApp } from '../main';
import { pool } from '../db/db';
import { align, normWords, numbersToDigits, score, mistakes } from '../core/arscore';
import { LEXICON, correctDental, dentalHint, skeleton, toothNumbers } from '../core/dentalfix';
import { RATE, SpeechModel, Tokenizer, byteLevel, echoOfHint, loadSpeechModel, logMel, pcm16ToFloat, transcribe } from '../core/whisper';
import { installedSpeechEngine } from '../core/speech';
import { STAND_IN, writeStandInSpeech } from './tinyspeech';
import { OwnClinic, makeClinic } from './ownclinic';

let app: any, base = '', dir = '', clinic: OwnClinic;
const tone = (amp: number, seconds: number, hz = 300) => { const x = new Float32Array(Math.round(seconds * RATE)); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / RATE); return x; };
const melMean = (x: Float32Array) => { const m = logMel(x, 80); let s = 0; for (const v of m) s += v; return s / m.length; };
const LOUD = tone(0.5, 3), SOFT = tone(0.02, 3);

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dh-speech-ar-')); writeStandInSpeech(dir, (melMean(LOUD) + melMean(SOFT)) / 2);
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
  clinic = await makeClinic('stt-ar', () => base);
});
after(async () => { delete process.env.DH_SPEECH_DIR; await app.close(); await pool.end(); fs.rmSync(dir, { recursive: true, force: true }); });

test('scoring: Arabic spelling differences that do not change a word are not counted as mistakes', () => {
  // alef forms, ta marbuta, ya and alef maqsura, short vowel marks, tatweel, Arabic digits
  assert.deepEqual(normWords('أشعةُ بانوراما إلى الـمريض ٣٦'), normWords('اشعه بانوراما الي المريض 36'));
  // number words and digits mean the same number; a prefix stuck to a number is split off
  assert.deepEqual(normWords('الضرس ستة وتلاتين'), ['الضرس', '36']);
  assert.deepEqual(normWords('حشو كومبوزيت لسبعة وعشرين'), normWords('حشو كومبوزيت ل27'));
  assert.deepEqual(numbersToDigits(['سبعه', 'وعشرين']), ['27']); assert.deepEqual(numbersToDigits(['وتلاته']), ['و', '3']);
  // the same text scores 0 mistakes
  const same = score('الضرس ستة وتلاتين فيه تسوس', 'الضرس 36 فيه تسوس'); assert.equal(same.wer, 0); assert.equal(same.cer, 0); assert.equal(same.words_right, 1);
});

test('scoring: word and character error rates, the alignment, and the dental terms said and heard', () => {
  const s = score('وضرس العقل مدفون وحشو قديم', 'ودرس العقل مدفون وحشو');
  assert.equal(s.words, 5); assert.equal(s.sub, 1); assert.equal(s.del, 1); assert.equal(s.ins, 0); assert.equal(s.wer, 2 / 5); assert.equal(s.words_right, 3 / 5);
  assert.ok(s.cer > 0 && s.cer < 0.4);
  assert.deepEqual(mistakes(s), ['وضرس -> ودرس', 'قديم -> (missing)']);
  // terms: "ضرس العقل" was said once and heard wrong; "حشو" was said once and heard right
  assert.deepEqual(s.terms.list.map((t) => [t.term, t.right]), [['ضرس العقل', false], ['حشو', true]]);
  const a = align(['a', 'b', 'c'], ['a', 'x', 'c', 'd']); assert.deepEqual(a.steps.map((x) => x.op), ['ok', 'sub', 'ok', 'ins']);
});

test('tooth numbers: number words after ضرس or سنة become the FDI number, only for real teeth', () => {
  assert.equal(toothNumbers('تسوس في الضرس ستة وتلاتين').text, 'تسوس في الضرس 36');
  assert.equal(toothNumbers('سنة واحد وعشرين مكسورة').text, 'سنة 21 مكسورة');
  // the same tooth named again later without the word ضرس
  assert.equal(toothNumbers('الضرس ستة وتلاتين فيه تسوس. التهاب عصب في ستة وتلاتين').text, 'الضرس 36 فيه تسوس. التهاب عصب في 36');
  // not a tooth: an age, a number that is not a tooth (96), a number with no tooth word near it
  assert.equal(toothNumbers('عنده ستة وتلاتين سنة').text, 'عنده ستة وتلاتين سنة');
  assert.equal(toothNumbers('الضرس ستة وتسعين').text, 'الضرس ستة وتسعين');
  assert.equal(toothNumbers('دفع خمسة وعشرين جنيه').text, 'دفع خمسة وعشرين جنيه');
  // digits are left as they are
  assert.equal(toothNumbers('الضرس 36').corrections.length, 0);
});

test('word correction: clear dental cases are corrected and shown; ordinary words are left alone', () => {
  const fix = (t: string) => correctDental(t);
  // ض heard as د: corrected only next to a tooth number or a dental word
  assert.equal(fix('تسوس في الدرس 36').text, 'تسوس في الضرس 36');
  assert.equal(fix('ألم في الدرس اللي تحت على الشمال').text, 'ألم في الضرس اللي تحت على الشمال');
  assert.equal(fix('ودرس العائل اللي تحت مدفون').text, 'وضرس العقل اللي تحت مدفون');
  assert.equal(fix('هو حضر الدرس امبارح وكان العاقل فيهم').text, 'هو حضر الدرس امبارح وكان العاقل فيهم', 'درس and العاقل are ordinary words here');
  // two words heard as one, a letter that slid onto the next word, words that are not ordinary words
  assert.equal(fix('وبعدين تاكزركن وحشو كمبزت ل27').text, 'وبعدين تاج زيركون وحشو كومبوزيت ل27');
  assert.equal(fix('وحش وقديم مكسور في الضرس 27').text, 'وحشو قديم مكسور في الضرس 27');
  assert.equal(fix('شاف وحش وقف قدامه').text, 'شاف وحش وقف قدامه', 'وحش far from any dental word stays');
  assert.equal(fix('عملنا أشاهد بنورامة').text, 'عملنا أشعة بانوراما');
  assert.equal(fix('عملنا تقييم للحالة').text, 'عملنا تقييم للحالة', 'تقييم is an ordinary word');
  assert.equal(fix('واستشار التقيم للأسنان').text, 'واستشار التقويم للأسنان');
  assert.equal(fix('وخلع ضرس العقل عند القرار').text, 'وخلع ضرس العقل عند الجراح');
  assert.equal(fix('القرار عند المدير والقرار نهائي').text, 'القرار عند المدير والقرار نهائي');
  assert.equal(fix('صاحب عصب في 36').text, 'سحب عصب في 36'); assert.equal(fix('صاحب العيادة').text, 'صاحب العيادة');
  assert.equal(fix('وباين ان تتسوس وصل').text, 'وباين ان التسوس وصل');
  // a word already right is never touched, and every change is listed with its reason
  const r = fix('الضرس 36 فيه تسوس وعصب ملتهب'); assert.equal(r.corrections.length, 0);
  const listed = fix('تسوس في الدرس 36').corrections; assert.deepEqual(listed.map((c) => [c.from, c.to, c.why]), [['الدرس', 'الضرس', 'context']]);
  // English dental words with a small slip
  assert.equal(fix('zirconea crown').text, 'zirconia crown'); assert.equal(fix('the cat').text, 'the cat');
  // without the mishearings collected from real recordings, only the general rules work
  assert.equal(correctDental('الضرس اللي تحت متفون', { learnt: false }).text, 'الضرس اللي تحت متفون'); assert.equal(fix('الضرس اللي تحت متفون').text, 'الضرس اللي تحت مدفون');
  assert.equal(correctDental('بعد إزباع', { learnt: false }).text, 'بعد أسبوع', 'س and ز may swap in أسبوع: a general rule');
  // the skeleton makes letters that sound alike one
  assert.equal(skeleton('الدرس'), skeleton('الضرس')); assert.notEqual(skeleton('تاج'), skeleton('تين'));
  assert.ok(LEXICON.every((e) => e.word.trim() === e.word && !/[—–]/.test(e.word)));
});

test('word correction: the clinic\'s own words, with the ways the model mishears them', () => {
  const words = [{ word: 'نوبل', heard_as: ['نوبيل', 'نو بل'] }, { word: 'د. سلمى' }];
  assert.equal(correctDental('زرعة نوبيل', { clinicWords: words }).text, 'زرعة نوبل');
  assert.equal(correctDental('زرعة نوبيل', { clinicWords: words }).corrections[0].why, 'clinic word');
  assert.equal(correctDental('زرعة نوبيل').text, 'زرعة نوبيل', 'without the clinic word nothing changes');
  // the hint words: the dental list first, then the clinic's words and procedure names, without repeats
  const h = dentalHint('ar', 'ملاحظة زيارة أسنان.', words, ['حشو كومبوزيت', 'نوبل']);
  assert.equal(h, 'ملاحظة زيارة أسنان.. نوبل، د. سلمى، حشو كومبوزيت');
});

test('hint words reach the network before it listens, and are left out when switched off', async () => {
  // a recorder in place of the network: it keeps what the decoder is fed first, and ends every text at once
  const fed: number[][] = [];
  // each byte of the hint is a token of its own (ids from 100), so the hint goes in byte by byte and can be read back
  const vocab: Record<string, number> = {}; [...byteLevel(' ضرس')].forEach((ch, i) => { vocab[ch] ??= 100 + i; });
  const tk = new Tokenizer(vocab, { '<|endoftext|>': STAND_IN.eos, '<|startoftranscript|>': STAND_IN.sot, '<|en|>': STAND_IN.en, '<|ar|>': STAND_IN.ar, '<|transcribe|>': STAND_IN.transcribe, '<|notimestamps|>': STAND_IN.noTimestamps, '<|startofprev|>': STAND_IN.prev }, []);
  const model = (hints?: SpeechModel['hints']): SpeechModel => ({
    tokenizer: tk, hints,
    config: { mels: 80, layers: 1, heads: 1, width: 1, maxTokens: 448, eos: STAND_IN.eos, sot: STAND_IN.sot, transcribe: STAND_IN.transcribe, noTimestamps: STAND_IN.noTimestamps, prev: STAND_IN.prev, langs: { en: STAND_IN.en, ar: STAND_IN.ar }, suppress: [], beginSuppress: [] },
    runner: { encode: async () => ({ data: new Float32Array(1), dims: [1, 1, 1] }), decoder: () => { let first = true; return { step: async (t: number[]) => { if (first) fed.push(t); first = false; const s = new Float32Array(STAND_IN.vocab); s[STAND_IN.eos] = 1; return s; } }; } },
  });
  await transcribe(model({ ar: ' ضرس' }), LOUD, 'ar');
  assert.equal(fed[0][0], STAND_IN.prev, 'the hint words come first, after the "previous text" marker');
  assert.equal(tk.decode(fed[0].slice(1, -4)), ' ضرس', 'the hint itself');
  assert.deepEqual(fed[0].slice(-4), [STAND_IN.sot, STAND_IN.ar, STAND_IN.transcribe, STAND_IN.noTimestamps]);
  await transcribe(model(undefined), LOUD, 'ar');
  assert.deepEqual(fed[1], [STAND_IN.sot, STAND_IN.ar, STAND_IN.transcribe, STAND_IN.noTimestamps], 'no hint: the decoder starts at the start marker');
  // a short text that is only a piece of the hint words is the model echoing the hint on a near silent stretch: dropped
  assert.equal(echoOfHint('Dental.', 'Dental visit note. Complaint, findings.'), true); assert.equal(echoOfHint('Dental caries on 36', 'Dental visit note.'), false); assert.equal(echoOfHint('تسوس', undefined), false);
  // the real loader keeps the hints given to it
  const m = await loadSpeechModel(dir, { ar: 'ضرس' }); assert.deepEqual(m.hints, { ar: 'ضرس' });
});

test('through the app: the clinic\'s words and the correction switches, the raw text kept beside the corrected one', async () => {
  process.env.DH_SPEECH_DIR = dir;
  const send = async (headers: Record<string, string> = {}) => {
    const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: clinic.it, password: 'Demo@2026' }) });
    const pcm = Buffer.alloc(LOUD.length * 2); LOUD.forEach((v, i) => pcm.writeInt16LE(Math.round(v * 32767), i * 2));
    const r = await fetch(`${base}/api/ai/transcribe`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-rate': String(RATE), 'x-language': 'ar', cookie: login.headers.get('set-cookie')!.split(';')[0], ...headers }, body: new Uint8Array(pcm) });
    return { status: r.status, data: await r.json() };
  };
  // the stand in always writes "upper left ضرس caries": the clinic teaches that "caries" is how the model writes تسوس
  const saved = await clinic.api(clinic.it, 'PUT', '/api/ai/transcribe/settings', { words: [{ word: 'تسوس', heard_as: ['caries'] }] }); assert.equal(saved.status, 200, saved.txt);
  assert.equal(saved.data.browser_fallback, true, 'saving the words keeps the other settings'); assert.equal(saved.data.correct, true); assert.equal(saved.data.hints, true);
  const on = await send(); assert.equal(on.status, 200, JSON.stringify(on.data));
  assert.equal(on.data.raw_text, STAND_IN.text); assert.equal(on.data.text, 'upper left ضرس تسوس'); assert.deepEqual(on.data.corrections.map((c: any) => [c.from, c.to, c.why]), [['caries', 'تسوس', 'clinic word']]);
  assert.equal(on.data.hints, true); assert.equal(on.data.corrected, true);
  // one recording without correction or hints (headers), then the clinic switches the correction off
  const off = await send({ 'x-correct': 'off', 'x-hints': 'off' }); assert.equal(off.data.text, STAND_IN.text); assert.deepEqual(off.data.corrections, []); assert.equal(off.data.hints, false);
  assert.equal((await clinic.api(clinic.it, 'PUT', '/api/ai/transcribe/settings', { correct: false })).status, 200);
  assert.equal((await send()).data.text, STAND_IN.text);
  const info = await clinic.api(clinic.it, 'GET', '/api/ai/transcribe'); assert.equal(info.data.correct, false); assert.deepEqual(info.data.words, [{ word: 'تسوس', heard_as: ['caries'] }]);
  // bad word lists are refused with a sentence; only IT changes them
  assert.equal((await clinic.api(clinic.it, 'PUT', '/api/ai/transcribe/settings', { words: 'تسوس' })).status, 400);
  assert.equal((await clinic.api(clinic.it, 'PUT', '/api/ai/transcribe/settings', { words: [{ word: '' }] })).status, 400);
  assert.equal((await clinic.api(clinic.reception, 'PUT', '/api/ai/transcribe/settings', { correct: true })).status, 403);
  const log = await clinic.sql((q: any) => q(`select summary from audit_log where entity = 'speech_settings' order by at`)); assert.ok(log.some((l: any) => /clinic dental words: 1/.test(l.summary)) && log.some((l: any) => /correction: off/.test(l.summary)));
  delete process.env.DH_SPEECH_DIR;
});

// ---------- only where a real model and a real Arabic recording are present
const REC = process.env.DH_AR_RECORDING, REF = process.env.DH_AR_REFERENCE;
const REAL_AR = !!REC && !!REF && fs.existsSync(REC) && fs.existsSync(REF) && !process.env.DH_SPEECH_DIR && process.env.DH_SPEECH_MODEL !== 'off' && !!installedSpeechEngine();
if (REAL_AR) test('a real speech model on a real Arabic recording: the dental word correction makes the text closer to what was said', async (t) => {
  const e = installedSpeechEngine()!, pcm = spawnSync('ffmpeg', ['-v', 'error', '-i', REC!, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 1 << 30 });
  assert.equal(pcm.status, 0, 'ffmpeg reads the recording');
  const heard = await transcribe(await loadSpeechModel(e.dir, { ar: dentalHint('ar', e.hints?.ar) }), pcm16ToFloat(new Uint8Array(pcm.stdout)), 'ar');
  const said = fs.readFileSync(REF!, 'utf8'), raw = score(said, heard.text), fixed = score(said, correctDental(heard.text).text);
  t.diagnostic(`${e.key}: ${heard.ms} ms for ${heard.seconds} s; words right ${(raw.words_right * 100).toFixed(1)}% -> ${(fixed.words_right * 100).toFixed(1)}% after correction; dental terms ${raw.terms.right}/${raw.terms.total} -> ${fixed.terms.right}/${fixed.terms.total}`);
  assert.equal(heard.language, 'ar'); assert.ok(fixed.words_right >= raw.words_right, 'the correction never makes the text worse'); assert.ok(fixed.terms.right >= raw.terms.right);
});
