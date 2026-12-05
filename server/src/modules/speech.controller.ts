import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, PayloadTooLargeException, Post, Put, Req, ServiceUnavailableException } from '@nestjs/common';
import { Request } from 'express';
import { join } from 'path';
import { Worker } from 'worker_threads';
import { Auth, CurrentAuth, Perm, audit } from '../core/auth';
import { tx } from '../db/db';
import { SPEECH_INSTALL, SPEECH_MISSING, SPEECH_NOTE, SpeechEngine, installedSpeechEngine, speechEngines } from '../core/speech';
import { Heard, Lang, MAX_SECONDS, RATE, pcm16ToFloat, resample } from '../core/whisper';
import { ClinicWord, correctDental, dentalHint } from '../core/dentalfix';

const MIN_RATE = 8000, MAX_RATE = 48000, MAX_WAITING = 6;

let worker: Worker | null = null, nextId = 1;
const waiting = new Map<number, { ok: (a: Heard) => void; fail: (e: Error) => void }>();
/** One helper thread holds the model. Recordings are turned into text one after the other, in the order they arrive. */
function helper(): Worker {
  if (worker) return worker;
  const w = new Worker(join(__dirname, '../core/stt.worker.js'));
  const idle = () => { if (!waiting.size) w.unref(); else w.ref(); }; idle(); w.once('online', idle);
  w.on('message', (m: { id: number; answer?: Heard; error?: string }) => { const p = waiting.get(m.id); if (p) { waiting.delete(m.id); if (m.answer) p.ok(m.answer); else p.fail(new Error(m.error ?? 'unknown')); } idle(); });
  const gone = (e?: any) => { if (worker === w) worker = null; for (const [id, p] of waiting) { waiting.delete(id); p.fail(new Error(String(e?.message ?? 'The helper stopped'))); } };
  w.on('error', gone); w.on('exit', () => gone());
  return (worker = w);
}
const card = (e: SpeechEngine) => ({ key: e.key, name: e.name, version: e.version, languages: e.languages, licence: e.licence, source: e.source, research_only: e.research_only, runs_on: 'this server, processor only', note: e.note });
/** The clinic's dictation settings: the browser fallback (default yes), the word correction (default on), and the clinic's own words. */
type SpeechSettings = { browser_fallback: boolean; correct: boolean; hints: boolean; words: ClinicWord[] };
async function clinicSpeech(a: Auth): Promise<SpeechSettings> {
  const [o] = await tx(a, (q) => q('select settings from organisations where id = $1', [a.orgId])); const s = o?.settings?.speech ?? {};
  return { browser_fallback: s.browser_fallback !== false, correct: s.correct !== false, hints: s.hints !== false, words: Array.isArray(s.words) ? s.words : [] };
}
/** The clinic's procedure names, given to the model as hint words (a few only: the hint has room for about 220 tokens). */
async function procedureNames(a: Auth, lang: Lang): Promise<string[]> {
  try { return (await tx(a, (q) => q(`select coalesce(${lang === 'ar' ? 'name_ar, name' : 'name'}) as n from procedures where deleted_at is null order by name limit 12`))).map((r: any) => String(r.n)); } catch { return []; }
}
/** Checks the clinic's own word list: at most 200 words, each with at most 10 ways the model tends to mishear it. */
function cleanWords(v: unknown): ClinicWord[] {
  if (!Array.isArray(v) || v.length > 200) throw new BadRequestException('The word list must be a list of at most 200 words');
  return v.map((x: any) => {
    const word = String(x?.word ?? '').trim(), heard = Array.isArray(x?.heard_as) ? x.heard_as.map((h: any) => String(h).trim()).filter(Boolean) : [];
    if (!word || word.length > 40 || /\s{2,}/.test(word)) throw new BadRequestException('Each word must have 1 to 40 letters');
    if (heard.length > 10 || heard.some((h: string) => h.length > 40)) throw new BadRequestException('At most 10 ways of mishearing a word, each up to 40 letters');
    return { word, heard_as: heard };
  });
}

@Controller('api')
export class SpeechController {
  /** Which speech model this server has, and what the dictation screen should offer. */
  @Perm('encounters.edit', 'encounters.view') @Get('ai/transcribe')
  async info(@CurrentAuth() a: Auth) {
    const e = installedSpeechEngine();
    return { installed: !!e, engine: e ? card(e) : null, known: speechEngines().map((x) => ({ key: x.key, name: x.name, size_mb: x.size_mb })), rate: RATE, max_seconds: MAX_SECONDS, languages: e?.languages ?? [], install: SPEECH_INSTALL, missing: e ? null : SPEECH_MISSING, ...(await clinicSpeech(a)), note: SPEECH_NOTE };
  }

  /** IT decides whether the browser's own speech recognition may be offered when the server has no model. The browser's maker receives the sound in that case. */
  @Perm('settings.clinic.manage') @Put('ai/transcribe/settings')
  saveSettings(@CurrentAuth() a: Auth, @Body() b: any) {
    const change: Partial<SpeechSettings> = {}, said: string[] = [];
    for (const k of ['browser_fallback', 'correct', 'hints'] as const) if (b?.[k] !== undefined) { if (typeof b[k] !== 'boolean') throw new BadRequestException('Say yes or no'); change[k] = b[k]; }
    if (b?.words !== undefined) change.words = cleanWords(b.words);
    if (!Object.keys(change).length) throw new BadRequestException('Say yes or no');
    if (change.browser_fallback !== undefined) said.push(`browser speech recognition as a fallback: ${change.browser_fallback ? 'allowed' : 'not allowed'}`);
    if (change.correct !== undefined) said.push(`dental word correction: ${change.correct ? 'on' : 'off'}`);
    if (change.hints !== undefined) said.push(`dental hint words: ${change.hints ? 'on' : 'off'}`);
    if (change.words) said.push(`clinic dental words: ${change.words.length}`);
    return tx(a, async (q) => {
      // only the keys sent change; the rest of the dictation settings stay as they were
      await q(`update organisations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{speech}', coalesce(settings->'speech', '{}'::jsonb) || $2::jsonb) where id = $1`, [a.orgId, JSON.stringify(change)]);
      await audit(q, a, 'update', 'speech_settings', a.orgId, said.join('; '));
      return { ok: true, ...(await clinicSpeech(a)) };
    });
  }

  /**
   * Turns a recording into text on this server. The browser sends the sound as plain 16 bit samples, one channel
   * (little endian), with the header x-rate (samples per second, 16000 is best) and x-language (en, ar or auto).
   * The sound is held in memory for the length of the request and is not stored anywhere.
   */
  @Perm('encounters.edit') @Post('ai/transcribe') @HttpCode(200)
  async transcribe(@CurrentAuth() a: Auth, @Req() req: Request) {
    const e = installedSpeechEngine(); if (!e) throw new ServiceUnavailableException(SPEECH_MISSING);
    const rate = Number(req.headers['x-rate'] ?? RATE), asked = String(req.headers['x-language'] ?? 'auto').toLowerCase(), body = req.body as Buffer;
    if (!Number.isInteger(rate) || rate < MIN_RATE || rate > MAX_RATE) throw new BadRequestException(`Send the sample rate in the header x-rate, between ${MIN_RATE} and ${MAX_RATE}`);
    if (!['en', 'ar', 'auto'].includes(asked)) throw new BadRequestException('The language is en, ar or auto');
    if (!Buffer.isBuffer(body) || body.length < 2 || body.length % 2 !== 0) throw new BadRequestException('The recording did not arrive whole. Record again');
    const seconds = body.length / 2 / rate;
    if (seconds < 0.3) throw new BadRequestException('The recording is too short. Speak for a moment longer');
    if (seconds > MAX_SECONDS) throw new PayloadTooLargeException(`A recording can be at most ${MAX_SECONDS / 60} minutes. Stop and start again to continue`);
    if (asked !== 'auto' && !e.languages.includes(asked as Lang)) throw new BadRequestException('The installed speech model does not know this language');
    if (waiting.size >= MAX_WAITING) throw new ServiceUnavailableException('The speech model is busy with other recordings. Try again in a moment');
    const sound = resample(pcm16ToFloat(body), rate, RATE), t0 = Date.now(); let answer: Heard;
    // dental hint words and word correction: the clinic's settings, and the headers x-hints / x-correct (on or off) for one recording
    const cfg = await clinicSpeech(a), want = (h: string, d: boolean) => { const v = String(req.headers[h] ?? '').toLowerCase(); return v === 'off' ? false : v === 'on' ? true : d; };
    const useHints = want('x-hints', cfg.hints), useCorrect = want('x-correct', cfg.correct);
    const hints = useHints ? { ar: dentalHint('ar', e.hints?.ar, cfg.words, await procedureNames(a, 'ar')), en: dentalHint('en', e.hints?.en, cfg.words, await procedureNames(a, 'en')) } : {};
    try {
      answer = await new Promise<Heard>((ok, fail) => { const id = nextId++; waiting.set(id, { ok, fail }); const w = helper(); w.ref(); w.postMessage({ id, dir: e.dir, hints, sound, language: asked }, [sound.buffer as ArrayBuffer]); });
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      if (String(err?.message).includes('SPEECH_MODEL_MISSING')) throw new ServiceUnavailableException(SPEECH_MISSING);
      throw new ServiceUnavailableException(`The speech model could not run on this server (${String(err?.message ?? err).slice(0, 160)}). Type or paste the note instead.`);
    }
    const fixed = useCorrect ? correctDental(answer.text, { clinicWords: cfg.words, lang: answer.language }) : { text: answer.text, corrections: [] };
    return { text: fixed.text, raw_text: answer.text, corrections: fixed.corrections, hints: useHints, corrected: useCorrect, language: answer.language, seconds: answer.seconds, windows: answer.windows, silent_windows: answer.skipped_silent, ms: Date.now() - t0, model: card(e), note: SPEECH_NOTE };
  }
}
