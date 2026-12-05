/**
 * Writes a tiny stand in speech model folder for the tests of the speech to text path. It is NOT a trained model, it hears nothing,
 * and it is never offered to users. Its answers can be worked out by hand:
 *   encoder: one number, the average of the log mel picture (so louder sound gives a larger number);
 *   decoder: the scores of the next token depend only on the last token (a fixed table), except that the score of the Arabic
 *   language tag grows with the encoder's number. So a loud recording is "Arabic", a soft one "English", and the text is always
 *   the same chain of tokens: " upper", " left", " ضرس", " caries", then the end marker.
 * The files are written in the layout of the real exports (config.json, generation_config.json, vocab.json, onnx/...), so the
 * same loading code runs. The ONNX format (protobuf) is written by the few lines below: no Python and no extra package.
 */
import * as fs from 'fs';
import * as path from 'path';
import { byteLevel } from '../core/whisper';

const varint = (n: number): number[] => { const out: number[] = []; let v = n; while (v >= 0x80) { out.push((v % 128) | 0x80); v = Math.floor(v / 128); } out.push(v); return out; };
const bytes = (field: number, data: number[] | Buffer): number[] => [...varint((field << 3) | 2), ...varint(data.length), ...data];
const text = (field: number, s: string) => bytes(field, Buffer.from(s, 'utf8'));
const int = (field: number, n: number) => [...varint(field << 3), ...varint(n)];
const floats = (name: string, dims: number[], values: number[]) => { const raw = Buffer.alloc(values.length * 4); values.forEach((v, i) => raw.writeFloatLE(v, i * 4)); return [...dims.flatMap((d) => int(1, d)), ...int(2, 1), ...text(8, name), ...bytes(9, raw)]; };
const info = (name: string, type: number, dims: (number | string)[]) => text(1, name).concat(bytes(2, bytes(1, [...int(1, type), ...bytes(2, dims.flatMap((d) => bytes(1, typeof d === 'number' ? int(1, d) : text(2, d))))])));
const node = (op: string, inputs: string[], output: string, attrs: number[][] = []) => [...inputs.flatMap((i) => text(1, i)), ...text(2, output), ...text(3, `${op}_${output}`), ...text(4, op), ...attrs.flatMap((a) => bytes(5, a))];
const model = (graph: number[]) => Buffer.from([...int(1, 8), ...text(2, 'dental-hub-tests'), ...bytes(7, graph), ...bytes(8, [...text(1, ''), ...int(2, 13)])]);

export const STAND_IN = { text: 'upper left ضرس caries', eos: 8, sot: 9, en: 10, ar: 11, transcribe: 12, noTimestamps: 13, prev: 14, vocab: 17 };
const WORDS = [' upper', ' left', ' ضرس', ' caries', ' crown', ' implant', ' scaling', ' filling'];

/**
 * Writes the folder. `threshold` is the encoder number above which the stand in says "Arabic".
 * With `loop` the last word leads back to the first, so the text would never end: the decoding loop must stop it.
 */
export function writeStandInSpeech(dir: string, threshold: number, loop = false): void {
  const V = STAND_IN.vocab, table = new Array(V * V).fill(0), next = (from: number, to: number) => { table[from * V + to] = 10; };
  next(STAND_IN.noTimestamps, 0); next(0, 1); next(1, 2); next(2, 3); next(3, loop ? 0 : STAND_IN.eos);
  table[STAND_IN.sot * V + STAND_IN.en] = 5; table[STAND_IN.sot * V + STAND_IN.ar] = 5 - 10 * threshold;   // Arabic wins when 10 * (encoder number - threshold) > 0
  const boost = new Array(V).fill(0); boost[STAND_IN.ar] = 10;
  const enc = model([...bytes(1, node('ReduceMean', ['input_features'], 'last_hidden_state', [[...text(1, 'axes'), ...int(8, 1), ...int(8, 2), ...int(20, 7)], [...text(1, 'keepdims'), ...int(3, 1), ...int(20, 2)]])), ...text(2, 'stand_in_encoder'),
    ...bytes(11, info('input_features', 1, [1, 'mels', 'frames'])), ...bytes(12, info('last_hidden_state', 1, [1, 1, 1]))]);
  const dec = model([...bytes(1, node('Gather', ['table', 'input_ids'], 'picked')), ...bytes(1, node('Mul', ['encoder_hidden_states', 'boost'], 'lift')), ...bytes(1, node('Add', ['picked', 'lift'], 'logits')), ...text(2, 'stand_in_decoder'),
    ...bytes(5, floats('table', [V, V], table)), ...bytes(5, floats('boost', [V], boost)),
    ...bytes(11, info('input_ids', 7, [1, 'n'])), ...bytes(11, info('encoder_hidden_states', 1, [1, 1, 1])), ...bytes(12, info('logits', 1, [1, 'n', V]))]);
  fs.mkdirSync(path.join(dir, 'onnx'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'onnx', 'encoder_model.onnx'), enc); fs.writeFileSync(path.join(dir, 'onnx', 'decoder_model.onnx'), dec);
  const vocab: Record<string, number> = {}; WORDS.forEach((w, i) => { vocab[byteLevel(w)] = i; });
  Object.assign(vocab, { '<|endoftext|>': 8, '<|startoftranscript|>': 9, '<|en|>': 10, '<|ar|>': 11, '<|transcribe|>': 12, '<|notimestamps|>': 13, '<|startofprev|>': 14, [byteLevel(' ')]: 15, x: 16 });
  fs.writeFileSync(path.join(dir, 'vocab.json'), JSON.stringify(vocab));
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ num_mel_bins: 80, decoder_layers: 1, decoder_attention_heads: 1, d_model: 1, max_target_positions: 64, eos_token_id: 8, decoder_start_token_id: 9 }));
  fs.writeFileSync(path.join(dir, 'generation_config.json'), JSON.stringify({ lang_to_id: { '<|en|>': 10, '<|ar|>': 11 }, task_to_id: { transcribe: 12 }, no_timestamps_token_id: 13, suppress_tokens: [], begin_suppress_tokens: [] }));
  fs.writeFileSync(path.join(dir, 'engine.json'), JSON.stringify({ key: 'stand-in', name: 'Stand in speech network for the tests (not a model)', version: 'test', licence: 'own test code', source: 'server/src/test/tinyspeech.ts', languages: ['en', 'ar'], hints: { en: 'x', ar: 'x' } }));
}
