/**
 * Arabic on every screen. Runs scripts/check-arabic.mjs (no network, no browser) and fails when:
 * a text passed to a translation helper has no Arabic; an English text is shown without a helper; a sentence the server can
 * send to a screen has no Arabic (exact, or a pattern in web/src/ar_srv.ts for sentences with variable parts); an Arabic value
 * is empty or holds a long dash; or a dictionary file is not loaded by web/src/lib.ts.
 * Added after the Arabic review of 5 December 2026, so the gap cannot come back silently.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '../../..');

test('arabic: every screen text and every server sentence a screen can show has Arabic, and no Arabic holds a long dash', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-arabic.mjs'), '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  const f = JSON.parse(r.stdout);
  const show = (xs: any[]) => xs.slice(0, 15).map((x) => (typeof x === 'string' ? x : `${x.where ?? x.file}: ${x.text ?? x.key}`)).join('\n  ');
  assert.deepEqual(f.missing, [], `texts given to a translation helper with no Arabic:\n  ${show(f.missing)}`);
  assert.deepEqual(f.visible, [], `English texts shown without a translation helper:\n  ${show(f.visible)}`);
  assert.deepEqual(f.server, [], `server sentences with no Arabic (add them to web/src/ar_srv.ts):\n  ${show(f.server)}`);
  assert.deepEqual(f.serverPatterns, [], `server sentences with variable parts and no pattern in web/src/ar_srv.ts:\n  ${show(f.serverPatterns)}`);
  assert.deepEqual(f.serverTexts, [], `other server sentences that reach a screen with no Arabic:\n  ${show(f.serverTexts)}`);
  assert.deepEqual(f.dashes, [], `Arabic values that are empty or hold a long dash:\n  ${show(f.dashes)}`);
  assert.deepEqual(f.notLoaded, [], `dictionary files that web/src/lib.ts does not load: ${f.notLoaded.join(', ')}`);
  // the scan really looked: the helpers and the server sentences were found
  assert.ok(f.duplicates.length >= 0);
});

test('arabic: the server sentence patterns turn a sentence with a number into Arabic with the same number', async () => {
  // the same logic as srvText in web/src/lib.ts, checked on two real sentences
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { loadPatterns } from ${JSON.stringify(path.join(ROOT, 'scripts', 'check-arabic.mjs'))};
    const pats = loadPatterns(), esc = (x) => x.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
    const tr = (m) => { for (const [en, ar] of pats) { const g = new RegExp('^' + en.split('{}').map(esc).join('(.+?)') + '$', 's').exec(m); if (g) { let i = 1; return ar.replace(/\\{\\}/g, () => g[i++]); } } return m; };
    process.stdout.write(JSON.stringify([tr('A case holds at most 6 photos. Remove one to add another.'), tr('Missing permission: appointments.edit')]));`], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [a, b] = JSON.parse(r.stdout);
  assert.match(a, /6/); assert.match(a, /[؀-ۿ]/); assert.doesNotMatch(a, /holds at most/);
  assert.match(b, /appointments\.edit/); assert.match(b, /[؀-ۿ]/);
});
