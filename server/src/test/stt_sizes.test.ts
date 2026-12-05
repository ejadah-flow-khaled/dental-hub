/**
 * The larger Whisper sizes (medium, large-v3-turbo) can be installed on the clinic computer with
 * `node scripts/fetch-models.mjs --only speech --speech medium|large-v3-turbo`. Their files could not be reached on the
 * build workspace, so these tests check what can be checked without them: the newer single tokenizer.json is read the same way
 * as the older three files, a folder with only tokenizer.json counts as complete, and the manifest describes both sizes honestly.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Tokenizer, folderProblem, tokenizerFiles } from '../core/whisper';

const ROOT = path.resolve(__dirname, '../../..');
const vocab = { a: 0, b: 1, ab: 2, 'Ġc': 3, abĠc: 4 }, added = { '<|endoftext|>': 5, '<|ar|>': 6, '<|transcribe|>': 7 }, merges = ['#version: 0.2', 'a b'];

test('speech sizes: tokenizer.json gives the same tokenizer as vocab.json, added_tokens.json and merges.txt', () => {
  const older = fs.mkdtempSync(path.join(os.tmpdir(), 'tok-old-')), newer = fs.mkdtempSync(path.join(os.tmpdir(), 'tok-new-'));
  fs.writeFileSync(path.join(older, 'vocab.json'), JSON.stringify(vocab)); fs.writeFileSync(path.join(older, 'added_tokens.json'), JSON.stringify(added)); fs.writeFileSync(path.join(older, 'merges.txt'), merges.join('\n'));
  // newer files write each merge as a pair; older ones as "a b": both must work
  for (const pairs of [true, false]) {
    fs.writeFileSync(path.join(newer, 'tokenizer.json'), JSON.stringify({ model: { vocab, merges: pairs ? [['a', 'b']] : ['a b'] }, added_tokens: Object.entries(added).map(([content, id]) => ({ id, content, special: true })) }));
    const a = tokenizerFiles(older), b = tokenizerFiles(newer);
    assert.deepEqual(b.vocab, a.vocab); assert.deepEqual(b.added, a.added); assert.deepEqual(b.merges.filter((m) => m && !m.startsWith('#')), a.merges.filter((m) => m && !m.startsWith('#')));
    const t1 = new Tokenizer(a.vocab, a.added, a.merges), t2 = new Tokenizer(b.vocab, b.added, b.merges);
    assert.equal(t2.id('<|ar|>'), 6); assert.equal(t2.id('<|ar|>'), t1.id('<|ar|>')); assert.equal(t2.decode([2]), t1.decode([2]));
  }
  for (const d of [older, newer]) fs.rmSync(d, { recursive: true, force: true });
});

test('speech sizes: a model folder with tokenizer.json instead of vocab.json is complete; one with neither is not', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'size-'));
  fs.mkdirSync(path.join(d, 'onnx')); for (const f of ['onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx', 'config.json', 'generation_config.json']) fs.writeFileSync(path.join(d, f), '{}');
  assert.match(folderProblem(d) ?? '', /tokenizer/);
  fs.writeFileSync(path.join(d, 'tokenizer.json'), '{}'); assert.equal(folderProblem(d), null);
  fs.rmSync(d, { recursive: true, force: true });
});

test('speech sizes: the manifest offers medium and large-v3-turbo from Hugging Face, says they were not run here, and records no made up checksum', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'models', 'manifest.json'), 'utf8'));
  for (const key of ['whisper-medium', 'whisper-large-v3-turbo']) {
    const e = m.speech_engines.find((x: any) => x.key === key); assert.ok(e, key);
    assert.match(e.base_url, /^https:\/\/huggingface\.co\//); assert.equal(e.npm_mirror, undefined, 'no npm copy is claimed');
    assert.ok(e.files.every((f: any) => !f.sha256 && !f.bytes), 'no checksum or size is claimed for files that were never downloaded here');
    assert.match(e.checksums_from, /Pending source/); assert.match(e.note, /Not run on the build workspace/); assert.match(e.licence, /MIT/);
  }
  const turbo = m.speech_engines.find((x: any) => x.key === 'whisper-large-v3-turbo'); assert.ok(turbo.files.some((f: any) => f.name === 'tokenizer.json'));
  // the install command knows both names
  const fetch = fs.readFileSync(path.join(ROOT, 'scripts', 'fetch-models.mjs'), 'utf8'); assert.match(fetch, /small, base, tiny, medium or large-v3-turbo/);
});
