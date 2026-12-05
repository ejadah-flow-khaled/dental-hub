/** Helper thread for speech to text: the network is loaded once here and stays in memory, so the server keeps answering while a recording is turned into text. */
import { parentPort } from 'worker_threads';
import { Lang, SpeechModel, loadSpeechModel, transcribe } from './whisper';

let loaded: { dir: string; model: Promise<SpeechModel> } | null = null;
parentPort!.on('message', async (m: { id: number; dir: string; hints?: Partial<Record<Lang, string>>; sound: Float32Array; language: Lang | 'auto' }) => {
  try {
    if (!loaded || loaded.dir !== m.dir) { loaded = { dir: m.dir, model: loadSpeechModel(m.dir, m.hints) }; loaded.model.catch(() => { loaded = null; }); }
    const model = await loaded.model;
    model.hints = m.hints;   // the hint words can differ from one recording to the next (the clinic's own words); the network stays loaded
    parentPort!.postMessage({ id: m.id, answer: await transcribe(model, m.sound, m.language) });
  } catch (e: any) { parentPort!.postMessage({ id: m.id, error: String(e?.message ?? e) }); }
});
