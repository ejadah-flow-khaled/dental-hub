import { srv } from './lib';
/**
 * Dictation: the microphone is recorded in the browser and the sound goes to our own server only, as plain 16 bit samples.
 * The server turns it into text with the speech model installed there. Nothing is stored and nothing goes to an outside service.
 * While the dentist speaks, the recording is cut at pauses (or after 28 seconds) and each piece is sent on its own,
 * so the text appears piece by piece and no request is long.
 */
export type SpeechModelCard = { key: string; name: string; version: string; languages: string[]; licence: string; source: string; research_only: boolean; runs_on: string; note: string };
export type ClinicWord = { word: string; heard_as?: string[] };
export type SpeechInfo = { installed: boolean; engine: SpeechModelCard | null; rate: number; max_seconds: number; languages: string[]; install: string; missing: string | null; browser_fallback: boolean; correct: boolean; hints: boolean; words: ClinicWord[]; note: string };
export type Correction = { from: string; to: string; at: number; why: string };
export type Heard = { text: string; raw_text?: string; corrections?: Correction[]; language: 'en' | 'ar'; seconds: number; ms: number; model: SpeechModelCard };
export type Piece = { samples: Int16Array; rate: number; seconds: number };

const read = async (r: Response) => { const text = await r.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* plain text */ } if (!r.ok) throw new Error(srv(data?.message ? String(data.message) : `Error ${r.status}`)); return data; };
export const speechInfo = async (): Promise<SpeechInfo> => read(await fetch('/api/ai/transcribe', { credentials: 'same-origin' }));
export const sendSpeech = async (p: Piece, language: string): Promise<Heard> =>
  read(await fetch('/api/ai/transcribe', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-rate': String(p.rate), 'x-language': language }, body: new Blob([new Uint8Array(p.samples.buffer as ArrayBuffer, p.samples.byteOffset, p.samples.byteLength)]) }));

const TAP = `class DhTap extends AudioWorkletProcessor { process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; } } registerProcessor('dh-tap', DhTap);`;
// a piece is sent at a pause after at least 12 seconds (measured on a real Arabic dictation: pieces of 6 seconds lost words at the cuts), or at 28 seconds
const MIN_PIECE = 12, MAX_PIECE = 28, PAUSE = 0.6, FLOOR = 0.008;

/** Records the microphone and hands over pieces of speech. `onLevel` gets the loudness about ten times a second, for the meter. */
export class Recorder {
  rate = 16000;
  private ctx: AudioContext | null = null; private stream: MediaStream | null = null; private nodes: AudioNode[] = [];
  private blocks: Float32Array[] = []; private length = 0; private quiet = 0; private peak = 0; private sinceLevel = 0; private levelSum = 0; private levelN = 0; private running = false;
  constructor(private onPiece: (p: Piece) => void, private onLevel: (level: number) => void) {}

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const AC: typeof AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    let ctx: AudioContext, src: MediaStreamAudioSourceNode;
    // 16000 samples a second is what the speech model reads. Some browsers cannot record at a rate of their own choosing: then the device rate is used and the server changes the rate.
    try { ctx = new AC({ sampleRate: 16000 }); src = ctx.createMediaStreamSource(this.stream); } catch { ctx = new AC(); src = ctx.createMediaStreamSource(this.stream); }
    this.ctx = ctx; this.rate = Math.round(ctx.sampleRate); this.running = true;
    const mute = ctx.createGain(); mute.gain.value = 0; mute.connect(ctx.destination);
    let tap: AudioNode;
    try {
      const url = URL.createObjectURL(new Blob([TAP], { type: 'application/javascript' })); await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      const w = new AudioWorkletNode(ctx, 'dh-tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 }); w.port.onmessage = (e) => this.feed(e.data as Float32Array); tap = w;
    } catch {   // older browsers
      const sp = ctx.createScriptProcessor(4096, 1, 1); sp.onaudioprocess = (e) => this.feed(new Float32Array(e.inputBuffer.getChannelData(0))); tap = sp;
    }
    src.connect(tap); tap.connect(mute); this.nodes = [src, tap, mute];
    if (ctx.state === 'suspended') await ctx.resume();
  }

  private feed(block: Float32Array) {
    if (!this.running) return;
    let s = 0; for (let i = 0; i < block.length; i++) s += block[i] * block[i];
    const rms = Math.sqrt(s / Math.max(1, block.length)), dur = block.length / this.rate;
    this.blocks.push(block); this.length += block.length; if (rms > this.peak) this.peak = rms;
    this.quiet = rms < Math.max(FLOOR, this.peak * 0.12) ? this.quiet + dur : 0;
    this.levelSum += rms; this.levelN++; this.sinceLevel += dur; if (this.sinceLevel >= 0.1) { this.onLevel(this.levelSum / this.levelN); this.sinceLevel = 0; this.levelSum = 0; this.levelN = 0; }
    const secs = this.length / this.rate;
    if (secs >= MIN_PIECE && this.quiet >= PAUSE) this.cut(0.3); else if (secs >= MAX_PIECE) this.cut();
  }

  /** Hands over what was recorded so far as one piece. A piece with no sound above the floor is dropped: there is nothing to write. */
  private cut(keepSeconds = 0) {
    const n = this.length, heard = this.peak >= FLOOR, blocks = this.blocks;
    this.blocks = []; this.length = 0; this.quiet = 0; this.peak = 0;
    // after a cut at a pause, the last moment of quiet also opens the next piece, so its first word is not clipped
    if (keepSeconds > 0) { let need = Math.round(keepSeconds * this.rate); for (let i = blocks.length - 1; i >= 0 && need > 0; i--) { this.blocks.unshift(blocks[i]); this.length += blocks[i].length; need -= blocks[i].length; } }
    if (!heard || n < this.rate * 0.3) return;
    const out = new Int16Array(n); let o = 0;
    for (const b of blocks) for (let i = 0; i < b.length; i++) out[o++] = Math.max(-32768, Math.min(32767, Math.round(b[i] * 32767)));
    this.onPiece({ samples: out, rate: this.rate, seconds: n / this.rate });
  }

  /** Stops the microphone and hands over the last piece. */
  async stop(): Promise<void> {
    if (!this.running) return;
    this.running = false; this.cut();
    for (const n of this.nodes) { try { n.disconnect(); } catch { /* already gone */ } } this.nodes = [];
    this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null;
    try { await this.ctx?.close(); } catch { /* already closed */ } this.ctx = null; this.onLevel(0);
  }
}
