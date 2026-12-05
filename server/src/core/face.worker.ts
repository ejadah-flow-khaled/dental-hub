/** Runs the face model on its own thread, so the rest of the server keeps answering while a picture is being read. */
import { parentPort } from 'worker_threads';
import { findFace } from './facemodel';

parentPort?.on('message', async (m: { id: number; w: number; h: number; rgb: Uint8Array }) => {
  try { parentPort!.postMessage({ id: m.id, answer: await findFace(m.rgb, m.w, m.h) }); }
  catch (e: any) { parentPort!.postMessage({ id: m.id, error: String(e?.message ?? e).slice(0, 200) }); }
});
