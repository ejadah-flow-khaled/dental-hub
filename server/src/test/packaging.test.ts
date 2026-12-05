/**
 * Guards for two faults the owner found when the Windows build was run on GitHub Actions (5 December 2026).
 * 1. Packages the server loads while running were listed as development packages (mailparser, smtp-server, jpeg-js)
 *    or not listed at all (express). A production install (npm install --omit=dev) then lacked them and the server died at start.
 *    Rule kept here: every package the compiled server loads outside the tests is a Node built in or a runtime dependency.
 * 2. launcher.js required server/dist/main.js, which only started when run directly, so the process ended silently with code 0.
 *    Rule kept here: main.js exports start(), and every entry that loads main.js calls start().
 * Also kept: the built in database reports what PostgreSQL said when it refuses to start, instead of "undefined".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { builtinModules } from 'node:module';

const ROOT = path.resolve(__dirname, '../../..'), DIST = path.join(ROOT, 'server', 'dist');
const serverPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8'));
const runtime = new Set(Object.keys(serverPkg.dependencies ?? {})), dev = new Set(Object.keys(serverPkg.devDependencies ?? {}));
const builtins = new Set(builtinModules.flatMap((m) => [m, m.replace(/^node:/, '')]));

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'test') walk(p, out); } else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
const top = (spec: string) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]).replace(/^node:/, '');

test('packaging: every package the server loads while running is a runtime dependency, never a development one', () => {
  assert.ok(fs.existsSync(path.join(DIST, 'main.js')), 'build first: npm run build');
  const found = new Map<string, string>();
  const pattern = /(?:require|import|require\.resolve)\(\s*['"]([^'"./][^'"]*)['"]/g;
  for (const file of walk(DIST)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(pattern)) { const name = top(m[1]); if (!builtins.has(name) && !found.has(name)) found.set(name, path.relative(ROOT, file)); }
  }
  assert.ok(found.size >= 10, `expected to find the server's packages, found ${[...found.keys()].join(', ')}`);
  const missing = [...found].filter(([name]) => !runtime.has(name)).map(([name, file]) => `${name} (loaded by ${file}${dev.has(name) ? ', listed only as a development package' : ', not listed at all'})`);
  assert.deepEqual(missing, [], `add these to "dependencies" in server/package.json: ${missing.join('; ')}`);
  // the four that broke the Windows build stay runtime dependencies
  for (const name of ['express', 'mailparser', 'smtp-server', 'jpeg-js']) { assert.ok(runtime.has(name), `${name} must be in dependencies`); assert.ok(!dev.has(name), `${name} must not be in devDependencies`); }
  // and the lock file agrees, so npm install --omit=dev really brings them
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  for (const name of ['express', 'mailparser', 'smtp-server', 'jpeg-js']) {
    const entry = lock.packages?.[`node_modules/${name}`] ?? lock.packages?.[`server/node_modules/${name}`];
    assert.ok(entry, `${name} is in package-lock.json`); assert.notEqual(entry.dev, true, `${name} is marked as a development package in package-lock.json`);
  }
});

test('packaging: main.js exports start(), loading it starts nothing, and every entry that loads it calls start()', async () => {
  const main = require(path.join(DIST, 'main.js'));
  assert.equal(typeof main.start, 'function', 'server/dist/main.js exports start()');
  // loading it inside this test did not start a server: only a direct run or a call to start() does
  const src = fs.readFileSync(path.join(ROOT, 'server', 'src', 'main.ts'), 'utf8');
  assert.match(src, /if \(require\.main === module\) \{\s*start\(\)/, 'a direct run goes through start()');
  const launcher = fs.readFileSync(path.join(ROOT, 'launcher.js'), 'utf8');
  assert.match(launcher, /require\('\.\/server\/dist\/main\.js'\)/); assert.match(launcher, /main\.start\(\)/, 'launcher.js calls start()');
  assert.doesNotMatch(launcher, /require\.main/, 'launcher.js does not rely on require.main');
  // any other file of ours that loads main.js must call start() too
  const ours = ['launcher.js', ...fs.readdirSync(path.join(ROOT, 'scripts')).map((f) => path.join('scripts', f))].filter((f) => /\.(c?js|mjs)$/.test(f));
  for (const f of ours) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const loads = /(require|import)\([^)]*dist[\\/]+main(\.js)?['"`]\)/.test(text) || /from ['"][^'"]*dist\/main(\.js)?['"]/.test(text);
    if (loads) assert.match(text, /\.start\(\)|\{\s*start\s*\}/, `${f} loads main.js and must call start()`);
  }
});

test('packaging: when the built in database refuses to start, the error carries what PostgreSQL said', () => {
  const src = fs.readFileSync(path.join(ROOT, 'server', 'src', 'db', 'embedded.ts'), 'utf8');
  assert.match(src, /PostgreSQL said:/, 'the error names what PostgreSQL said');
  assert.match(src, /DH_PG_DEBUG/, 'DH_PG_DEBUG=1 prints PostgreSQL\'s own lines');
  assert.match(src, /onLog: \(m: string\) =>/, 'the library\'s log lines are kept, not thrown away');
});

test('packaging: the two Windows faults found on a real machine stay fixed', () => {
  // Both were found by the Windows install check on 5 December 2026, and a later code zip brought back the old text without a word,
  // with the matching test assertions reverted too, so the suite stayed green. These lines fail loudly if that happens again.
  const installer = fs.readFileSync(path.join(ROOT, 'scripts', 'install.mjs'), 'utf8');
  assert.match(installer, /database asked to close first/, 'on Windows the database is asked to close before the app is ended');
  assert.match(installer, /not in the pid file/, 'pg_ctl is asked even when the pid file looks empty');
  assert.match(installer, /databaseStopExit/, 'the stop record says what the database tool answered');
  const embedded = fs.readFileSync(path.join(ROOT, 'server', 'src', 'db', 'embedded.ts'), 'utf8');
  assert.match(embedded, /letChmodFailQuietlyOnWindows/, 'a refused chmod on Windows does not stop the database from starting');
  assert.match(embedded, /EPERM/, 'EPERM is what Program Files produces for Local Service');
});
