import { BadRequestException, Controller, Get, HttpCode, HttpException, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { Request } from 'express';
import { join } from 'path';
import { Worker } from 'worker_threads';
import { Perm } from '../core/auth';
import { FACE_MODEL, FaceAnswer, faceModelVersion } from '../core/facemodel';

const MISSING = 'The face model is not installed on this server. Run "npm install" in the Dental Hub folder. The smile design tool still works by hand.';
const MAX_SIDE = 640;

let worker: Worker | null = null, nextId = 1;
const waiting = new Map<number, { ok: (a: FaceAnswer) => void; fail: (e: Error) => void }>();
/** The model lives on one helper thread that is started on first use and then stays, with the model in memory. */
function helper(): Worker {
  if (worker) return worker;
  const w = new Worker(join(__dirname, '../core/face.worker.js'));
  // an idle helper must not keep the server or the tests from closing; this is said again once the thread is up and after every answer
  const idle = () => { if (!waiting.size) w.unref(); }; idle(); w.once('online', idle);
  w.on('message', (m: { id: number; answer?: FaceAnswer; error?: string }) => { const p = waiting.get(m.id); if (p) { waiting.delete(m.id); if (m.answer) p.ok(m.answer); else p.fail(new Error(m.error ?? 'unknown')); } idle(); });
  const gone = (e?: any) => { if (worker === w) worker = null; for (const [id, p] of waiting) { waiting.delete(id); p.fail(new Error(String(e?.message ?? 'The helper stopped'))); } };
  w.on('error', gone); w.on('exit', () => gone());
  return (worker = w);
}
const model = () => ({ key: FACE_MODEL.key, name: FACE_MODEL.name, version: faceModelVersion(), licence: FACE_MODEL.licence, source: FACE_MODEL.source, runs_on: FACE_MODEL.runs_on });

@Controller('api')
export class FaceController {
  /** Which face model the smile design tool uses and whether it is installed. */
  @Perm('designs.view') @Get('ai/face-landmarks')
  info() { const m = model(); return { installed: !!m.version, max_side: MAX_SIDE, model: m }; }

  /**
   * Finds the face and smile landmarks on a photo. The browser sends the picture as plain RGB bytes,
   * scaled so the long side is at most 640 pixels. Headers: x-width and x-height of that picture.
   * The answer gives the points as fractions of the picture. The picture is read in memory and is not stored.
   */
  @Perm('designs.view') @Post('ai/face-landmarks') @HttpCode(200)
  async landmarks(@Req() req: Request) {
    const m = model(); if (!m.version) throw new ServiceUnavailableException(MISSING);
    const w = Number(req.headers['x-width']), h = Number(req.headers['x-height']), body = req.body as Buffer;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 32 || h < 32 || w > MAX_SIDE || h > MAX_SIDE) throw new BadRequestException(`Send the picture scaled to between 32 and ${MAX_SIDE} pixels on each side, with its width and height`);
    if (!Buffer.isBuffer(body) || body.length !== w * h * 3) throw new BadRequestException('The picture did not arrive whole. Try again');
    const rgb = new Uint8Array(body.length); rgb.set(body);
    const t0 = Date.now(); let answer: FaceAnswer;
    try {
      answer = await new Promise<FaceAnswer>((ok, fail) => { const id = nextId++; waiting.set(id, { ok, fail }); helper().postMessage({ id, w, h, rgb }, [rgb.buffer]); });
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      if (String(err?.message).includes('FACE_MODEL_MISSING')) throw new ServiceUnavailableException(MISSING);
      throw new ServiceUnavailableException(`The face model could not run on this server (${String(err?.message ?? err).slice(0, 160)}). The smile design tool still works by hand.`);
    }
    return { ...answer, ms: Date.now() - t0, model: m, note: 'Landmarks placed by a face model. Check and drag them if needed. This is a suggestion, not a diagnosis.' };
  }
}
