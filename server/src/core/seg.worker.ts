/** Runs one segmentation on its own thread, so the rest of the server keeps answering while a scan is being worked on. */
import { parentPort } from 'worker_threads';
import { JobInput, runSegmentation } from './segjob';

parentPort?.on('message', async (m: { id: string; input: JobInput }) => {
  try {
    let last = -1;
    const out = await runSegmentation(m.input, (percent, step) => { if (percent !== last) { last = percent; parentPort!.postMessage({ id: m.id, percent, step }); } });
    parentPort!.postMessage({ id: m.id, out });
  } catch (e: any) { parentPort!.postMessage({ id: m.id, error: String(e?.message ?? e).slice(0, 300) }); }
});
