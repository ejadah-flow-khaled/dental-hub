/**
 * Speech to text on this server, on the processor: the sound path and the decoding loop for Whisper style networks
 * exported to ONNX (one encoder file and one decoder file, with the tokenizer and settings files beside them).
 * Everything here is own code on top of onnxruntime-node: the sound is turned into the picture the network reads
 * (a log mel spectrogram), the encoder reads it once, and the decoder writes the text one token at a time.
 * The sound is handled in memory only. Nothing is written to disk and nothing leaves the server.
 * The text that comes back is a draft for the dentist to read and correct.
 */
import * as fs from 'fs';
import * as path from 'path';

export const RATE = 16000, WINDOW_SECONDS = 30, N_FFT = 400, HOP = 160, FRAMES = 3000;
export const MAX_SECONDS = 300;
export type Lang = 'en' | 'ar';

// ---------- sound

/** 16 bit little endian samples (what the browser sends) as numbers from -1 to 1. */
export function pcm16ToFloat(buf: Uint8Array): Float32Array {
  const n = Math.floor(buf.length / 2), out = new Float32Array(n), v = new DataView(buf.buffer, buf.byteOffset, n * 2);
  for (let i = 0; i < n; i++) out[i] = v.getInt16(i * 2, true) / 32768;
  return out;
}

/**
 * Changes the sample rate with a windowed sinc filter (16 crossings each side). Going down, the filter is widened so
 * that sound above half the new rate is removed first, as it must be. Same rate: the same samples come back.
 */
export function resample(x: Float32Array, from: number, to = RATE): Float32Array {
  if (from === to) return x;
  const ratio = to / from, n = Math.max(0, Math.round(x.length * ratio)), out = new Float32Array(n);
  const cut = Math.min(1, ratio), half = 16 / cut;
  for (let i = 0; i < n; i++) {
    const c = i / ratio, lo = Math.max(0, Math.ceil(c - half)), hi = Math.min(x.length - 1, Math.floor(c + half));
    let s = 0, wsum = 0;
    for (let j = lo; j <= hi; j++) {
      const d = (j - c) * cut, a = Math.PI * d, sinc = d === 0 ? 1 : Math.sin(a) / a, win = 0.5 + 0.5 * Math.cos((Math.PI * (j - c)) / half), w = sinc * win;
      s += x[j] * w; wsum += w;
    }
    out[i] = wsum ? s / wsum : 0;
  }
  return out;
}

/** Loudness (root mean square) of a stretch of sound. */
export function loudness(x: Float32Array, from = 0, to = x.length): number {
  let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i];
  return to > from ? Math.sqrt(s / (to - from)) : 0;
}

/**
 * Cuts long sound into windows of at most 30 seconds. A cut is placed at the quietest fifth of a second inside the
 * last 5 seconds of the window, so that a word is not split when the speaker paused anywhere near the end.
 */
export function cutWindows(x: Float32Array, rate = RATE, maxSeconds = WINDOW_SECONDS, searchSeconds = 5): { start: number; end: number }[] {
  const max = Math.round(maxSeconds * rate), out: { start: number; end: number }[] = [], step = Math.round(rate / 20), span = Math.round(rate / 5);
  let start = 0;
  while (x.length - start > max) {
    const from = start + max - Math.round(searchSeconds * rate); let best = start + max, quiet = Infinity;
    for (let p = from; p + span <= start + max; p += step) { const l = loudness(x, p, p + span); if (l < quiet) { quiet = l; best = p + Math.round(span / 2); } }
    out.push({ start, end: best }); start = best;
  }
  if (x.length > start) out.push({ start, end: x.length });
  return out;
}

/** True when a stretch holds no sound worth sending to the network (so silence is never turned into invented words). */
export function isSilent(x: Float32Array, rate = RATE, floor = 0.004): boolean {
  const span = Math.round(rate * 0.05); let loud = 0;
  for (let p = 0; p + span <= x.length; p += span) if (loudness(x, p, p + span) > floor) loud++;
  return loud < 3;   // fewer than three loud twentieths of a second
}

// ---------- the picture of the sound (log mel spectrogram, the way Whisper was trained)

const hzToMel = (f: number) => (f < 1000 ? f / (200 / 3) : 15 + Math.log(f / 1000) / (Math.log(6.4) / 27));
const melToHz = (m: number) => (m < 15 ? m * (200 / 3) : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27)));
const filterCache = new Map<number, Float32Array>();
/** Triangular mel filters over the 201 frequency steps (Slaney scale, each filter with unit area). Rows: mel bands. */
export function melFilters(nMels: number): Float32Array {
  const hit = filterCache.get(nMels); if (hit) return hit;
  const bins = N_FFT / 2 + 1, out = new Float32Array(nMels * bins), top = hzToMel(RATE / 2), hz: number[] = [];
  for (let i = 0; i < nMels + 2; i++) hz.push(melToHz((top * i) / (nMels + 1)));
  for (let m = 0; m < nMels; m++) {
    const norm = 2 / (hz[m + 2] - hz[m]);
    for (let k = 0; k < bins; k++) { const f = (k * RATE) / N_FFT, up = (f - hz[m]) / (hz[m + 1] - hz[m]), down = (hz[m + 2] - f) / (hz[m + 2] - hz[m + 1]); out[m * bins + k] = Math.max(0, Math.min(up, down)) * norm; }
  }
  filterCache.set(nMels, out); return out;
}
let trig: { cos: Float32Array; sin: Float32Array; win: Float32Array } | null = null;
function tables() {
  if (trig) return trig;
  const cos = new Float32Array(N_FFT), sin = new Float32Array(N_FFT), win = new Float32Array(N_FFT);
  for (let i = 0; i < N_FFT; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N_FFT); sin[i] = Math.sin((2 * Math.PI * i) / N_FFT); win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N_FFT); }
  return (trig = { cos, sin, win });
}
/**
 * The log mel spectrogram of one window: nMels rows by 3000 columns (one column per hundredth of a second), row after row.
 * Sound shorter than 30 seconds is followed by silence, as in training. Longer sound must be cut first.
 */
export function logMel(x: Float32Array, nMels = 80): Float32Array {
  const { cos, sin, win } = tables(), filters = melFilters(nMels), bins = N_FFT / 2 + 1, half = N_FFT / 2, total = FRAMES * HOP;
  const n = Math.min(x.length, total), out = new Float32Array(nMels * FRAMES), frame = new Float32Array(N_FFT), power = new Float32Array(bins);
  // the sound is mirrored at both ends (as the training code does) and followed by zeros up to 30 seconds
  const at = (i: number): number => { if (i < 0) i = -i; if (i >= total) i = 2 * total - 2 - i; return i < n ? x[i] : 0; };
  const used = Math.min(FRAMES, Math.ceil((n + half) / HOP) + 1);   // later columns hold silence only
  let top = -Infinity;
  for (let t = 0; t < used; t++) {
    const c = t * HOP; let any = false;
    for (let i = 0; i < N_FFT; i++) { const v = at(c - half + i) * win[i]; frame[i] = v; if (v !== 0) any = true; }
    if (!any) { power.fill(0); } else {
      for (let k = 0; k < bins; k++) { let re = 0, im = 0, idx = 0; for (let i = 0; i < N_FFT; i++) { re += frame[i] * cos[idx]; im -= frame[i] * sin[idx]; idx += k; if (idx >= N_FFT) idx -= N_FFT; } power[k] = re * re + im * im; }
    }
    for (let m = 0; m < nMels; m++) { let s = 0; const row = m * bins; for (let k = 0; k < bins; k++) s += filters[row + k] * power[k]; const v = Math.log10(Math.max(s, 1e-10)); out[m * FRAMES + t] = v; if (v > top) top = v; }
  }
  if (used < FRAMES) { for (let m = 0; m < nMels; m++) out.fill(-10, m * FRAMES + used, (m + 1) * FRAMES); if (top < -10) top = -10; }
  const floor = top - 8;
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i], floor) + 4) / 4;
  return out;
}

// ---------- tokens (byte level BPE, the GPT-2 kind that Whisper uses)

const byteToChar: string[] = [], charToByte = new Map<string, number>();
(() => {
  const keep: number[] = []; for (let b = 33; b <= 126; b++) keep.push(b); for (let b = 161; b <= 172; b++) keep.push(b); for (let b = 174; b <= 255; b++) keep.push(b);
  let extra = 0;
  for (let b = 0; b < 256; b++) { const ch = String.fromCharCode(keep.includes(b) ? b : 256 + extra++); byteToChar[b] = ch; charToByte.set(ch, b); }
})();
/** A piece of text the way the token list stores it: one letter per byte (a space becomes the letter that looks like a G with a dot). */
export const byteLevel = (text: string): string => [...Buffer.from(text, 'utf8')].map((x) => byteToChar[x]).join('');
export class Tokenizer {
  readonly idToToken: string[] = []; readonly tokenToId = new Map<string, number>(); private ranks = new Map<string, number>();
  constructor(vocab: Record<string, number>, added: Record<string, number> = {}, merges: string[] = []) {
    for (const [t, i] of [...Object.entries(vocab), ...Object.entries(added)]) { this.idToToken[i] = t; this.tokenToId.set(t, i); }
    merges.forEach((m, i) => { if (m && !m.startsWith('#')) this.ranks.set(m, i); });
  }
  id(token: string): number | undefined { return this.tokenToId.get(token); }
  /** Token numbers back to text. Tokens above `specialFrom` (markers such as the language tag) are left out. */
  decode(ids: number[], specialFrom = Infinity): string {
    const bytes: number[] = [];
    for (const i of ids) { if (i >= specialFrom) continue; const t = this.idToToken[i]; if (t == null) continue; for (const ch of t) { const b = charToByte.get(ch); if (b != null) bytes.push(b); else bytes.push(...Buffer.from(ch, 'utf8')); } }
    return Buffer.from(bytes).toString('utf8');
  }
  /** Text to token numbers, for the short list of words given to the network as a hint. Needs the merges list. */
  encode(text: string): number[] {
    const out: number[] = [];
    for (const piece of text.match(/'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu) ?? []) {
      let parts = [...Buffer.from(piece, 'utf8')].map((b) => byteToChar[b]);
      while (parts.length > 1) {
        let best = -1, rank = Infinity;
        for (let i = 0; i < parts.length - 1; i++) { const r = this.ranks.get(`${parts[i]} ${parts[i + 1]}`); if (r != null && r < rank) { rank = r; best = i; } }
        if (best < 0) break;
        const a = parts[best], b = parts[best + 1], next: string[] = [];
        for (let i = 0; i < parts.length; i++) { if (i < parts.length - 1 && parts[i] === a && parts[i + 1] === b) { next.push(a + b); i++; } else next.push(parts[i]); }
        parts = next;
      }
      for (const p of parts) { const i = this.tokenToId.get(p); if (i != null) out.push(i); }
    }
    return out;
  }
}

// ---------- the network

export type SpeechConfig = {
  mels: number; layers: number; heads: number; width: number; maxTokens: number;
  eos: number; sot: number; transcribe: number; noTimestamps: number; prev?: number; noSpeech?: number;
  langs: Partial<Record<Lang, number>>; suppress: number[]; beginSuppress: number[];
};
export type Runner = {
  /** The encoder: a log mel picture in, the "heard" states out (shape [1, 1500, width] for a 30 second window). */
  encode(mel: Float32Array, mels: number): Promise<{ data: Float32Array; dims: number[] }>;
  /** A fresh decoder for one window. `step` takes the tokens written since the last call and gives the scores of the next token. */
  decoder(states: { data: Float32Array; dims: number[] }): { step(tokens: number[]): Promise<Float32Array> };
};
export type SpeechModel = { config: SpeechConfig; tokenizer: Tokenizer; runner: Runner; hints?: Partial<Record<Lang, string>> };
export type Heard = { text: string; language: Lang; seconds: number; windows: number; skipped_silent: number; ms: number };

const argmax = (a: Float32Array, allow?: (i: number) => boolean): number => { let b = -1, v = -Infinity; for (let i = 0; i < a.length; i++) if (a[i] > v && (!allow || allow(i))) { v = a[i]; b = i; } return b; };

/**
 * True when a short text is only a piece of the hint words: on a near silent stretch a model given hint words can "hear" them
 * (measured: a one second tail gave the word "Dental" from the English hint). Such a text is dropped.
 */
export function echoOfHint(text: string, hint?: string): boolean {
  if (!hint) return false;
  const norm = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const t = norm(text); return !!t && t.split(' ').length <= 3 && ` ${norm(hint)} `.includes(` ${t} `);
}

/** Drops a tail in which the same few tokens go round and round (a known way these networks fail on noise). */
export function dropLoop(ids: number[]): { ids: number[]; looped: boolean } {
  for (let len = 1; len <= 12; len++) {
    if (ids.length < len * 4) continue;
    const tail = ids.slice(-len); let reps = 1;
    while (ids.length >= len * (reps + 1) && tail.every((t, i) => ids[ids.length - len * (reps + 1) + i] === t)) reps++;
    if (reps >= 4) return { ids: ids.slice(0, ids.length - len * (reps - 1)), looped: true };
  }
  return { ids, looped: false };
}

/**
 * Turns sound (16 kHz, one channel, numbers from -1 to 1) into text. Long sound is cut into windows at pauses,
 * silent windows are skipped, and the text of the windows is joined. `language` is English, Arabic, or 'auto',
 * which lets the network choose between those two on the first window that holds speech.
 */
export async function transcribe(model: SpeechModel, sound: Float32Array, language: Lang | 'auto' = 'auto', onProgress?: (done: number, of: number) => void): Promise<Heard> {
  const t0 = Date.now(), c = model.config, tk = model.tokenizer, windows = cutWindows(sound), texts: string[] = [];
  const known = (Object.keys(c.langs) as Lang[]).filter((l) => c.langs[l] != null);
  if (!known.length) throw new Error('This speech model has no English or Arabic');
  let lang: Lang | null = language !== 'auto' && c.langs[language] != null ? language : known.length === 1 ? known[0] : null, silent = 0, done = 0;
  const suppress = new Set(c.suppress), begin = new Set(c.beginSuppress);
  for (const w of windows) {
    const piece = sound.subarray(w.start, w.end);
    if (isSilent(piece)) { silent++; onProgress?.(++done, windows.length); continue; }
    const states = await model.runner.encode(logMel(piece, c.mels), c.mels);
    if (!lang) {   // the network scores the language tags after the start marker; only English and Arabic are compared
      const scores = await model.runner.decoder(states).step([c.sot]);
      lang = known.reduce((a, b) => (scores[c.langs[b]!] > scores[c.langs[a]!] ? b : a));
    }
    const hint = model.hints?.[lang], hintIds = hint && c.prev != null ? tk.encode(' ' + hint.trim()).slice(-Math.floor(c.maxTokens / 2) + 1) : [];
    const start = [...(hintIds.length ? [c.prev!, ...hintIds] : []), c.sot, c.langs[lang]!, c.transcribe, c.noTimestamps];
    const room = Math.min(Math.floor(c.maxTokens / 2), c.maxTokens - start.length - 1), dec = model.runner.decoder(states), ids: number[] = [];
    let feed = start;
    for (let n = 0; n < room; n++) {
      const scores = await dec.step(feed);
      const next = argmax(scores, (i) => i <= c.eos && !suppress.has(i) && !(n === 0 && begin.has(i)));
      if (next === c.eos || next < 0) break;
      ids.push(next); feed = [next];
      if (n % 16 === 15 && dropLoop(ids).looped) break;
    }
    const text = tk.decode(dropLoop(ids).ids, c.eos).replace(/\s+/g, ' ').trim();
    if (text && !echoOfHint(text, hint)) texts.push(text);
    onProgress?.(++done, windows.length);
  }
  return { text: texts.join(' '), language: lang ?? known[0], seconds: Math.round((sound.length / RATE) * 10) / 10, windows: windows.length, skipped_silent: silent, ms: Date.now() - t0 };
}

// ---------- loading a model folder from disk (the layout used by the public ONNX exports of Whisper)

const firstFile = (dir: string, names: string[]) => names.map((n) => path.join(dir, n)).find((p) => fs.existsSync(p)) ?? null;
export const ENCODER_FILES = ['onnx/encoder_model_quantized.onnx', 'onnx/encoder_model.onnx', 'encoder_model_quantized.onnx', 'encoder_model.onnx'];
export const DECODER_FILES = ['onnx/decoder_model_merged_quantized.onnx', 'onnx/decoder_model_merged.onnx', 'onnx/decoder_model_quantized.onnx', 'onnx/decoder_model.onnx', 'decoder_model_merged_quantized.onnx', 'decoder_model_merged.onnx', 'decoder_model.onnx'];
/** What is missing in a model folder, in plain words, or null when the folder can be loaded. */
export function folderProblem(dir: string): string | null {
  if (!fs.existsSync(dir)) return 'the model folder is not there';
  if (!firstFile(dir, ENCODER_FILES)) return 'the encoder file is missing';
  if (!firstFile(dir, DECODER_FILES)) return 'the decoder file is missing';
  for (const f of ['config.json', 'generation_config.json']) if (!fs.existsSync(path.join(dir, f))) return `the file ${f} is missing`;
  if (!fs.existsSync(path.join(dir, 'vocab.json')) && !fs.existsSync(path.join(dir, 'tokenizer.json'))) return 'the tokenizer (vocab.json or tokenizer.json) is missing';
  return null;
}
const json = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** Reads the settings and the token list of a model folder. */
/**
 * The tokenizer comes either as vocab.json, added_tokens.json and merges.txt (the older exports, such as Whisper small),
 * or as one tokenizer.json (newer exports, such as Whisper large-v3-turbo). Both give the same three lists.
 */
export function tokenizerFiles(dir: string): { vocab: Record<string, number>; added: Record<string, number>; merges: string[] } {
  if (fs.existsSync(path.join(dir, 'vocab.json'))) {
    const added = fs.existsSync(path.join(dir, 'added_tokens.json')) ? json(path.join(dir, 'added_tokens.json')) : {};
    const merges = fs.existsSync(path.join(dir, 'merges.txt')) ? fs.readFileSync(path.join(dir, 'merges.txt'), 'utf8').split('\n') : [];
    return { vocab: json(path.join(dir, 'vocab.json')), added, merges };
  }
  const t = json(path.join(dir, 'tokenizer.json')), added: Record<string, number> = {};
  for (const a of t.added_tokens ?? []) if (typeof a?.content === 'string' && typeof a?.id === 'number') added[a.content] = a.id;
  // merges are written either as "a b" or, in newer files, as ["a", "b"]
  const merges = (t.model?.merges ?? []).map((m: string | string[]) => (Array.isArray(m) ? m.join(' ') : m));
  return { vocab: t.model?.vocab ?? {}, added, merges };
}
export function readConfig(dir: string): { config: SpeechConfig; tokenizer: Tokenizer } {
  const cfg = json(path.join(dir, 'config.json')), gen = json(path.join(dir, 'generation_config.json')), { vocab, added, merges } = tokenizerFiles(dir);
  const tokenizer = new Tokenizer(vocab, added, merges), need = (name: string, v: unknown): number => { if (typeof v !== 'number') throw new Error(`The speech model settings have no "${name}"`); return v; };
  const langs: Partial<Record<Lang, number>> = {};
  for (const l of ['en', 'ar'] as Lang[]) { const i = gen.lang_to_id?.[`<|${l}|>`] ?? tokenizer.id(`<|${l}|>`); if (typeof i === 'number') langs[l] = i; }
  const eos = need('eos_token_id', gen.eos_token_id ?? cfg.eos_token_id);
  return {
    tokenizer,
    config: {
      mels: need('num_mel_bins', cfg.num_mel_bins), layers: need('decoder_layers', cfg.decoder_layers), heads: need('decoder_attention_heads', cfg.decoder_attention_heads), width: need('d_model', cfg.d_model),
      maxTokens: need('max_target_positions', cfg.max_target_positions ?? gen.max_length), eos, sot: need('decoder_start_token_id', gen.decoder_start_token_id ?? cfg.decoder_start_token_id),
      transcribe: need('task_to_id.transcribe', gen.task_to_id?.transcribe ?? tokenizer.id('<|transcribe|>')), noTimestamps: need('no_timestamps_token_id', gen.no_timestamps_token_id ?? tokenizer.id('<|notimestamps|>')),
      prev: tokenizer.id('<|startofprev|>'), noSpeech: tokenizer.id('<|nospeech|>') ?? tokenizer.id('<|nocaptions|>'), langs,
      suppress: Array.isArray(gen.suppress_tokens) ? gen.suppress_tokens : [], beginSuppress: Array.isArray(gen.begin_suppress_tokens) ? gen.begin_suppress_tokens : [],
    },
  };
}

/**
 * Loads the two network files with onnxruntime-node. Two decoder kinds are understood: the "merged" export, which keeps
 * what it worked out for earlier tokens (fast), and the plain export, which reads all tokens again at every step.
 */
export async function onnxSpeechRunner(dir: string, config: SpeechConfig, threads?: number): Promise<Runner> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const ort = require('onnxruntime-node');
  const opt = { intraOpNumThreads: threads ?? 0, interOpNumThreads: 1, graphOptimizationLevel: 'all' as const, logSeverityLevel: 3 as const };
  // the encoder needs well over a gigabyte for a moment; without the runtime's memory pool that memory goes back to the computer after every window (measured: 1.8 GB kept against 0.3 GB, for half a second more per window)
  const enc = await ort.InferenceSession.create(firstFile(dir, ENCODER_FILES)!, { ...opt, enableCpuMemArena: false }), dec = await ort.InferenceSession.create(firstFile(dir, DECODER_FILES)!, opt);
  const encIn = enc.inputNames[0], encOut = enc.outputNames.includes('last_hidden_state') ? 'last_hidden_state' : enc.outputNames[0];
  const merged = dec.inputNames.includes('use_cache_branch'), cached = dec.inputNames.some((n: string) => n.startsWith('past_key_values.'));
  const pastNames: string[] = dec.inputNames.filter((n: string) => n.startsWith('past_key_values.')), presentNames: string[] = dec.outputNames.filter((n: string) => n.startsWith('present.'));
  const headWidth = config.width / config.heads;
  return {
    async encode(mel, mels) { const r = await enc.run({ [encIn]: new ort.Tensor('float32', mel, [1, mels, FRAMES]) }, [encOut]); return { data: r[encOut].data as Float32Array, dims: r[encOut].dims as number[] }; },
    decoder(states) {
      const heard = new ort.Tensor('float32', states.data, states.dims), all: number[] = [];
      let past: Record<string, any> | null = null;
      return {
        async step(tokens: number[]) {
          all.push(...tokens);
          const useCache = cached && past != null, ids = useCache ? tokens : all, feeds: Record<string, any> = { input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map((t) => BigInt(t))), [1, ids.length]), encoder_hidden_states: heard };
          if (cached) {
            if (merged) feeds.use_cache_branch = new ort.Tensor('bool', [useCache], [1]);
            for (const n of pastNames) feeds[n] = past?.[n] ?? new ort.Tensor('float32', new Float32Array(0), [1, config.heads, 0, headWidth]);
          }
          // what the decoder worked out about the sound is asked for once, on the first step, and kept; what it worked out about its own tokens grows every step
          const wanted = useCache ? presentNames.filter((n) => !n.includes('.encoder.')) : presentNames, r = await dec.run(feeds, ['logits', ...wanted]);
          if (cached) {
            const next: Record<string, any> = {};
            for (const n of presentNames) { const key = n.replace('present.', 'past_key_values.'); next[key] = r[n] ?? past![key]; }
            past = next;
          }
          const logits = r.logits, d = logits.dims as number[], v = d[d.length - 1], data = logits.data as Float32Array;
          return data.subarray(data.length - v);
        },
      };
    },
  };
}

/** Loads a whole model folder: settings, tokens and the two network files. */
export async function loadSpeechModel(dir: string, hints?: Partial<Record<Lang, string>>, threads?: number): Promise<SpeechModel> {
  const bad = folderProblem(dir); if (bad) throw new Error(`SPEECH_MODEL_MISSING: ${bad}`);
  const { config, tokenizer } = readConfig(dir);
  return { config, tokenizer, hints, runner: await onnxSpeechRunner(dir, config, threads) };
}

/** Reads a plain .wav file (16 bit, any rate, one or more channels) into 16 kHz mono. Used by the proof script and the tests, never by the web app. */
export function readWav(buf: Buffer): Float32Array {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let p = 12, rate = 0, channels = 1, bits = 16, data: Buffer | null = null;
  while (p + 8 <= buf.length) { const id = buf.toString('ascii', p, p + 4), size = buf.readUInt32LE(p + 4); if (id === 'fmt ') { channels = buf.readUInt16LE(p + 10); rate = buf.readUInt32LE(p + 12); bits = buf.readUInt16LE(p + 22); } else if (id === 'data') { data = buf.subarray(p + 8, Math.min(buf.length, p + 8 + size)); } p += 8 + size + (size % 2); }
  if (!data || bits !== 16 || !rate) throw new Error('Only 16 bit WAV files are read');
  const all = pcm16ToFloat(data), n = Math.floor(all.length / channels), mono = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let ch = 0; ch < channels; ch++) s += all[i * channels + ch]; mono[i] = s / channels; }
  return resample(mono, rate, RATE);
}
