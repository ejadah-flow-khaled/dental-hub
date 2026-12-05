/**
 * Which speech to text model this server has, read from server/models/manifest.json ("speech_engines").
 * The network files are never in the repository: `node scripts/fetch-models.mjs --only speech` puts them in server/models/speech/<key>/.
 * The first engine in the list whose folder is complete is the one used. DH_SPEECH_MODEL=<key> picks another installed one,
 * DH_SPEECH_MODEL=off switches speech to text off, and DH_SPEECH_DIR=<folder> points at a model folder directly (used by the tests).
 */
import * as fs from 'fs';
import * as path from 'path';
import { Lang, folderProblem } from './whisper';

export type SpeechEngine = {
  key: string; name: string; version: string; folder: string; languages: Lang[]; size_mb: number; licence: string; source: string;
  research_only: boolean; note: string; hints?: Partial<Record<Lang, string>>; dir: string;
};
export const SPEECH_INSTALL = 'node scripts/fetch-models.mjs --only speech';
export const SPEECH_MISSING = `The speech model is not installed on this server. IT can install it with one command in the Dental Hub folder: ${SPEECH_INSTALL}. Until then, type or paste the note.`;
export const SPEECH_NOTE = 'Written by a speech model on this server. The sound is not stored and does not leave the server. Read and correct the text: it is a draft, and medical words and numbers are often heard wrong.';

const modelsDir = () => { for (const d of [path.join(process.cwd(), 'server', 'models'), path.join(process.cwd(), 'models'), path.join(__dirname, '../../models')]) if (fs.existsSync(path.join(d, 'manifest.json'))) return d; return path.join(__dirname, '../../models'); };

/** Every speech engine the manifest names, with the folder each would live in. */
export function speechEngines(): SpeechEngine[] {
  const dir = modelsDir(); let list: any[] = [];
  try { list = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).speech_engines ?? []; } catch { list = []; }
  return list.filter((e) => e && typeof e.key === 'string' && typeof e.folder === 'string').map((e) => ({
    key: e.key, name: String(e.name ?? e.key), version: String(e.version ?? ''), folder: e.folder, languages: (Array.isArray(e.languages) ? e.languages : ['en']).filter((l: string) => l === 'en' || l === 'ar'),
    size_mb: Number(e.size_mb) || 0, licence: String(e.licence ?? ''), source: String(e.source ?? ''), research_only: e.research_only !== false, note: String(e.note ?? ''), hints: e.hints, dir: path.join(dir, e.folder),
  }));
}

/** The engine this server will use, or null when none is installed (or speech is switched off). */
export function installedSpeechEngine(): SpeechEngine | null {
  const want = process.env.DH_SPEECH_MODEL; if (want === 'off') return null;
  const all = speechEngines(), direct = process.env.DH_SPEECH_DIR;
  if (direct) {   // a model folder given directly: described by its own engine.json when it has one
    if (folderProblem(direct)) return null;
    let own: any = {}; try { own = JSON.parse(fs.readFileSync(path.join(direct, 'engine.json'), 'utf8')); } catch { own = {}; }
    return { key: String(own.key ?? 'custom'), name: String(own.name ?? 'Speech model in a custom folder'), version: String(own.version ?? ''), folder: direct, languages: own.languages ?? ['en', 'ar'], size_mb: 0, licence: String(own.licence ?? 'not stated'), source: String(own.source ?? direct), research_only: true, note: String(own.note ?? ''), hints: own.hints, dir: direct };
  }
  const ready = all.filter((e) => !folderProblem(e.dir));
  return (want ? ready.find((e) => e.key === want) : undefined) ?? ready[0] ?? null;
}
