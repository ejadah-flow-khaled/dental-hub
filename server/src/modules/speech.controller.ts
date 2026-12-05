import { BadRequestException, Body, Controller, Get, HttpCode, HttpException, PayloadTooLargeException, Post, Put, Req, ServiceUnavailableException } from '@nestjs/common';
import { Request } from 'express';
import { join } from 'path';
import { Worker } from 'worker_threads';
import { Auth, CurrentAuth, Perm, audit } from '../core/auth';
import { tx } from '../db/db';
import { SPEECH_INSTALL, SPEECH_MISSING, SPEECH_NOTE, SpeechEngine, installedSpeechEngine, speechEngines } from '../core/speech';
import { Heard, Lang, MAX_SECONDS, RATE, pcm16ToFloat, resample } from '../core/whisper';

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
/** The clinic's choice: may the old browser speech recognition be offered when the server has no model (default yes). */
async function fallbackAllowed(a: Auth): Promise<boolean> { const [o] = await tx(a, (q) => q('select settings from organisations where id = $1', [a.orgId])); return o?.settings?.speech?.browser_fallback !== false; }

@Controller('api')
export class SpeechController {
  /** Which speech model this server has, and what the dictation screen should offer. */
  @Perm('encounters.edit', 'encounters.view') @Get('ai/transcribe')
  async info(@CurrentAuth() a: Auth) {
    const e = installedSpeechEngine();
    return { installed: !!e, engine: e ? card(e) : null, known: speechEngines().map((x) => ({ key: x.key, name: x.name, size_mb: x.size_mb })), rate: RATE, max_seconds: MAX_SECONDS, languages: e?.languages ?? [], install: SPEECH_INSTALL, missing: e ? null : SPEECH_MISSING, browser_fallback: await fallbackAllowed(a), note: SPEECH_NOTE };
  }

  /** IT decides whether the browser's own speech recognition may be offered when the server has no model. The browser's maker receives the sound in that case. */
  @Perm('settings.clinic.manage') @Put('ai/transcribe/settings')
  saveSettings(@CurrentAuth() a: Auth, @Body() b: any) {
    if (typeof b?.browser_fallback !== 'boolean') throw new BadRequestException('Say yes or no');
    return tx(a, async (q) => {
      await q(`update organisations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{speech}', $2::jsonb) where id = $1`, [a.orgId, JSON.stringify({ browser_fallback: b.browser_fallback })]);
      await audit(q, a, 'update', 'speech_settings', a.orgId, `browser speech recognition as a fallback: ${b.browser_fallback ? 'allowed' : 'not allowed'}`); return { ok: true, browser_fallback: b.browser_fallback };
    });
  }

  /**
   * Turns a recording into text on this server. The browser sends the sound as plain 16 bit samples, one channel
   * (little endian), with the header x-rate (samples per second, 16000 is best) and x-language (en, ar or auto).
   * The sound is held in memory for the length of the request and is not stored anywhere.
   */
  @Perm('encounters.edit') @Post('ai/transcribe') @HttpCode(200)
  async transcribe(@Req() req: Request) {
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
    try {
      answer = await new Promise<Heard>((ok, fail) => { const id = nextId++; waiting.set(id, { ok, fail }); const w = helper(); w.ref(); w.postMessage({ id, dir: e.dir, hints: e.hints, sound, language: asked }, [sound.buffer as ArrayBuffer]); });
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      if (String(err?.message).includes('SPEECH_MODEL_MISSING')) throw new ServiceUnavailableException(SPEECH_MISSING);
      throw new ServiceUnavailableException(`The speech model could not run on this server (${String(err?.message ?? err).slice(0, 160)}). Type or paste the note instead.`);
    }
    return { text: answer.text, language: answer.language, seconds: answer.seconds, windows: answer.windows, silent_windows: answer.skipped_silent, ms: Date.now() - t0, model: card(e), note: SPEECH_NOTE };
  }
}
