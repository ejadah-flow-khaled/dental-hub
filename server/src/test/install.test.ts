/**
 * Tests for the installer logic (scripts/install.mjs), which is the same code on Windows and Linux, and for the health address it polls.
 * Nothing here needs administrator rights or a network: installs go into temporary folders, the "service" is started without a system
 * service (the same start command the real service uses), and the app is a tiny stand in server that the tests write themselves.
 * What these tests cannot show: Windows itself (the scheduled task, the firewall, the folder rights). That is tried by the GitHub workflow.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as net from 'net';
import { pathToFileURL } from 'url';
import { createApp } from '../main';
import { pool } from '../db/db';

// The installer prints its steps in English and Arabic. Inside the test runner that text shares the channel the runner uses for its own messages,
// and the Arabic bytes sometimes break it ("Unable to deserialize cloned data"), so the steps are kept in the installer's log file only.
if (!process.env.DH_INSTALL_VERBOSE) console.log = () => undefined;
const ROOT = path.join(__dirname, '..', '..', '..'), SCRIPT = path.join(ROOT, 'scripts', 'install.mjs');
let I: any, base = '', app: any;
const made: string[] = [], running: any[] = [];
const tmp = (name: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), `dh-install-${name}-`)); made.push(d); return d; };
const freePort = () => new Promise<number>((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A folder that looks like the unzipped project: the real installer script, plus things that must NOT be copied into a release. */
function fakeSource(extra: Record<string, string> = {}) {
  const src = tmp('src');
  const files: Record<string, string> = { 'package.json': '{"name":"dental-hub","version":"9.9.9"}', 'server/package.json': '{"version":"9.9.9"}', 'README.md': 'x', 'node_modules/x/index.js': 'no', '.session-secret': 'no', '.env': 'no', 'data/pg/PG_VERSION': 'no', 'server/data/files/a': 'no', 'server/dist/old.js': 'no', 'web/dist/old.js': 'no', '.git/HEAD': 'no', 'server/models/manifest.json': '{}', ...extra };
  for (const [f, body] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); fs.writeFileSync(path.join(src, f), body); }
  fs.mkdirSync(path.join(src, 'scripts'), { recursive: true }); fs.copyFileSync(SCRIPT, path.join(src, 'scripts', 'install.mjs'));
  return src;
}
/** The stand in for "npm install and npm run build": writes a small server that answers the health address. `ok` false gives a version that starts but reports itself unhealthy. */
const fakeBuild = (version: string, ok = true) => async (_plan: any, dir: string) => {
  fs.mkdirSync(path.join(dir, 'server', 'dist'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'server', 'dist', 'main.js'), `const http = require('http'), fs = require('fs'), path = require('path');
const ok = ${ok};
http.createServer((q, r) => { if (q.url === '/api/health') { r.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' }); r.end(JSON.stringify({ ok, version: '${version}', release: process.env.DH_RELEASE, pid: process.pid, database: true, migrations: { expected: 1, applied: 1, up_to_date: ok }, env: { host: process.env.HOST, files: process.env.DH_FILES_DIR, data: process.env.DH_DATA_DIR, seed: process.env.DH_SEED_ON_EMPTY || null, backupHour: process.env.DH_BACKUP_HOUR || null, databaseUrl: process.env.DATABASE_URL || null, jwt: process.env.JWT_SECRET || null } })); } else { r.writeHead(404); r.end(); } }).listen(Number(process.env.PORT), '127.0.0.1');
process.on('SIGTERM', () => { fs.appendFileSync(path.join(process.env.DH_FILES_DIR, 'ended-by-sigterm.txt'), 'x'); process.exit(0); });
`);
};
async function freshPlan(o: Record<string, unknown> = {}) { const dir = tmp('inst'); return I.makePlan({ platform: 'linux', programDir: path.join(dir, 'program'), dataDir: path.join(dir, 'data'), port: await freePort(), service: 'none', serviceUser: os.userInfo().username, lang: 'en', ...o }); }
const config = (plan: any) => JSON.parse(fs.readFileSync(plan.configFile, 'utf8'));

// The installer prints its steps (also in Arabic) with console.log. Inside a test file that output shares the channel the test runner uses
// to talk to its child processes, and Arabic text split across two chunks made the runner fail with "Unable to deserialize cloned data".
// The steps are still written to the installer's log file, which the tests read; only the console copy is kept quiet here.
const quiet = console.log; console.log = () => undefined;
before(async () => {
  console.log = () => undefined;
  I = await import(pathToFileURL(SCRIPT).href);
  app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
after(async () => {
  console.log = quiet;
  for (const p of running) { try { await I.stopService(p, 20); } catch { /* already stopped */ } }
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
  await app.close(); await pool.end();
});

test('installer plan: the same inputs give a Windows plan and a Linux plan, each with its own service, paths and system commands', () => {
  const w = I.makePlan({ platform: 'win32', port: 4300, lan: true, node: 'C:\\Program Files\\nodejs\\node.exe', stamp: '20261205120000' }), l = I.makePlan({ platform: 'linux', port: 4300, lan: true, node: '/usr/bin/node', stamp: '20261205120000' });
  // Windows: program and data in the usual places, never inside each other
  assert.equal(w.programDir, 'C:\\Program Files\\DentalHub'); assert.equal(w.dataDir, 'C:\\ProgramData\\DentalHub'); assert.equal(w.releaseDir, 'C:\\Program Files\\DentalHub\\releases\\20261205120000');
  assert.equal(w.pgDir, 'C:\\ProgramData\\DentalHub\\pg'); assert.equal(w.secretFile, 'C:\\ProgramData\\DentalHub\\.session-secret');
  // the service: a startup task run by Local Service (PostgreSQL refuses SYSTEM and administrators), restarted when it fails, with quoted paths because of the space in "Program Files"
  assert.equal(w.service.kind, 'scheduled-task'); assert.equal(w.service.user, 'S-1-5-19'); assert.equal(w.service.name, 'DentalHub'); assert.ok(w.service.restartCount >= 100); assert.equal(w.service.restartMinutes, 1);
  assert.equal(w.service.command, 'C:\\Program Files\\nodejs\\node.exe'); assert.equal(w.service.arguments, '"C:\\Program Files\\DentalHub\\current\\scripts\\install.mjs" run --config "C:\\ProgramData\\DentalHub\\config.json"');
  const wc = w.commands.map((c: any) => c.cmd.join(' '));
  assert.ok(wc.some((c: string) => c.startsWith('icacls C:\\ProgramData\\DentalHub /inheritance:r') && c.includes('*S-1-5-19:(OI)(CI)M') && c.includes('*S-1-5-32-544:(OI)(CI)F')), 'only administrators, the system and the service account read the data folder');
  assert.ok(wc.some((c: string) => c.includes('advfirewall firewall add rule name=DentalHub') && c.includes('localport=4300') && c.includes('profile=private,domain')), 'the firewall is opened for private and domain networks');
  assert.ok(!wc.join(' ').includes('profile=public') && !wc.join(' ').includes('profile=any'));
  assert.equal(w.host, '0.0.0.0'); assert.equal(w.shortcut.file, 'C:\\Users\\Public\\Desktop\\Dental Hub.url'); assert.match(w.shortcut.content, /URL=http:\/\/localhost:4300/);
  // "this computer only" (the default) adds no firewall rule and listens on the local address only
  const local = I.makePlan({ platform: 'win32', port: 4300 }); assert.equal(local.host, '127.0.0.1'); assert.ok(!local.commands.some((c: any) => c.cmd.includes('add')));
  // Linux: a systemd unit that starts at boot, restarts on failure and stops with SIGTERM and time for the database to close
  assert.equal(l.programDir, '/opt/dental-hub'); assert.equal(l.dataDir, '/var/lib/dental-hub'); assert.equal(l.service.kind, 'systemd'); assert.equal(l.service.unitFile, '/etc/systemd/system/dental-hub.service');
  for (const line of ['User=dentalhub', 'ExecStart=/usr/bin/node /opt/dental-hub/current/scripts/install.mjs run --config /var/lib/dental-hub/config.json', 'Restart=on-failure', 'KillSignal=SIGTERM', 'TimeoutStopSec=90', 'WantedBy=multi-user.target', 'ReadWritePaths=/var/lib/dental-hub']) assert.ok(l.service.unit.includes(line), line);
  assert.ok(l.commands.some((c: any) => c.cmd.join(' ').includes('useradd --system')) && l.commands.some((c: any) => c.cmd.join(' ') === 'chmod 700 /var/lib/dental-hub'));
  assert.equal(l.shortcut, null);
  // removing: the task or the unit and the firewall rule, never a command that deletes the data folder
  assert.ok(w.uninstallCommands.some((c: any) => c.cmd.join(' ') === 'schtasks /Delete /TN DentalHub /F')); assert.ok(l.uninstallCommands.some((c: any) => c.cmd.join(' ') === 'systemctl disable --now dental-hub'));
  for (const c of [...w.uninstallCommands, ...l.uninstallCommands]) assert.ok(!c.cmd.join(' ').includes(w.dataDir) && !c.cmd.join(' ').includes(l.dataDir));
  // bad input is refused in plain words
  assert.throws(() => I.makePlan({ platform: 'win32', port: 80 }), /port must be between/);
  // every sentence exists in English and in Arabic, and the Arabic has no long dash
  const en = I.words('en'), ar = I.words('ar'); assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
  for (const [k, v] of Object.entries(ar)) { assert.ok(!/[\u2013\u2014]/.test(String(v)), k); if (!['lang'].includes(k)) assert.ok(/[\u0600-\u06FF]/.test(String(v)), `${k} has no Arabic`); }
  assert.equal(I.tell('ar', 'portBusy', { port: 4300 }).includes('4300'), true);
});

test('installer checks: an old Node, a full disk and a Node inside a personal folder are reported as sentences', () => {
  const p = I.makePlan({ platform: 'win32', node: 'C:\\Users\\Khaled\\AppData\\Roaming\\nvm\\v22.1.0\\node.exe' });
  const problems = I.checkMachine(p, { nodeVersion: '18.19.0', freeGb: 0.5 });
  assert.equal(problems.length, 3); assert.match(problems[0], /Node 18\.19\.0 is too old/); assert.match(problems[1], /0\.5 GB free/); assert.match(problems[2], /personal folder/);
  assert.deepEqual(I.checkMachine(I.makePlan({ platform: 'win32', node: 'C:\\Program Files\\nodejs\\node.exe' }), { nodeVersion: '22.11.0', freeGb: 50 }), []);
  assert.match(I.checkMachine(I.makePlan({ platform: 'linux', lang: 'ar' }), { nodeVersion: '16.0.0', freeGb: 50 })[0], /[\u0600-\u06FF]/);
});

test('install twice: the second run keeps the settings, the secret and the data, and leaves packages, builds, data and secrets of the unzipped folder out of the release', async () => {
  const src = fakeSource(), plan = await freshPlan({ sample: true, stamp: '20260101000001' });
  const r1 = await I.install(plan, { source: src, build: fakeBuild('1'), asked: { port: true, lan: true, lang: true } });
  assert.equal(r1.first, true); assert.equal(r1.madeSecret, true);
  const rel = plan.releaseDir;
  for (const f of ['package.json', 'README.md', 'scripts/install.mjs', 'server/models/manifest.json', 'server/dist/main.js']) assert.ok(fs.existsSync(path.join(rel, f)), f);
  for (const f of ['node_modules', '.session-secret', '.env', 'data', 'server/data', '.git', 'server/dist/old.js', 'web/dist/old.js']) assert.ok(!fs.existsSync(path.join(rel, f)), `${f} must not be copied`);
  assert.equal(fs.realpathSync(plan.current), fs.realpathSync(rel));
  const secret = fs.readFileSync(plan.secretFile, 'utf8'); assert.equal(secret.length, 96);
  if (process.platform !== 'win32') assert.equal(fs.statSync(plan.secretFile).mode & 0o777, 0o600, 'only the owner reads the secret');
  const c1 = config(plan); assert.equal(c1.port, plan.port); assert.equal(c1.seedSample, true); assert.equal(c1.lan, false); assert.equal(c1.backupHour, 13);
  assert.deepEqual(JSON.parse(fs.readFileSync(plan.specFile, 'utf8')).kind, 'systemd');
  // a person stored something in the data folder in between
  fs.writeFileSync(path.join(plan.filesDir, 'kept.txt'), 'patient file');
  // second run, with other answers that must NOT override what was settled the first time (sample data is a first install question only)
  const again = I.makePlan({ platform: 'linux', programDir: plan.programDir, dataDir: plan.dataDir, port: 5999, service: 'none', sample: false, lang: 'ar', stamp: '20260101000002' });
  const r2 = await I.install(again, { source: src, build: fakeBuild('2'), asked: {} });
  assert.equal(r2.first, false); assert.equal(r2.madeSecret, false); assert.equal(fs.readFileSync(plan.secretFile, 'utf8'), secret, 'the secret is never replaced');
  const c2 = config(plan); assert.equal(c2.port, plan.port, 'the port stays'); assert.equal(c2.seedSample, true); assert.equal(c2.lang, 'en'); assert.equal(c2.installedAt, c1.installedAt);
  assert.equal(fs.readFileSync(path.join(plan.filesDir, 'kept.txt'), 'utf8'), 'patient file');
  assert.equal(path.basename(fs.realpathSync(plan.current)), '20260101000002'); assert.deepEqual(JSON.parse(fs.readFileSync(plan.stateFile, 'utf8')), { current: '20260101000002', previous: '20260101000001' });
  assert.ok(fs.existsSync(rel), 'the release before is kept as the way back');
  // a program folder inside the unzipped folder is refused (it would copy itself for ever)
  await assert.rejects(I.install(I.makePlan({ platform: 'linux', programDir: path.join(src, 'inside'), dataDir: path.join(plan.dataDir, 'x'), port: plan.port, service: 'none' }), { source: src, build: fakeBuild('3') }), /must not be inside/);
  // a build that produces nothing is an error, not a silent success
  await assert.rejects(I.install(I.makePlan({ platform: 'linux', programDir: plan.programDir, dataDir: plan.dataDir, port: plan.port, service: 'none', stamp: '20260101000003' }), { source: src, build: async () => undefined }), /did not produce/);
});

test('the service wrapper: starts the app with the right settings, restarts it when it dies, and stops it on a stop request without a signal', async () => {
  const src = fakeSource(), plan = await freshPlan({ sample: true });
  await I.install(plan, { source: src, build: fakeBuild('1'), asked: { port: true, lan: true, lang: true } }); running.push(plan);
  assert.equal(await I.startService(plan), true); const h = await I.waitHealth(plan, 20);
  assert.equal(h.ok, true); assert.equal(h.release, path.basename(plan.releaseDir));
  // what the app was given: local address only, the data folder for files and database, sample data on the first start, the daily backup hour, and no secret or database address leaking in from the installer's own environment
  assert.equal(h.env.host, '127.0.0.1'); assert.equal(h.env.files, plan.filesDir); assert.equal(h.env.data, plan.pgDir); assert.equal(h.env.seed, '1'); assert.equal(h.env.backupHour, '13'); assert.equal(h.env.databaseUrl, null); assert.equal(h.env.jwt, null);
  assert.equal(I.isRunning(plan), true); assert.equal(await I.startService(plan), true, 'starting twice does not start a second copy');
  // the app dies: the wrapper starts it again by itself
  process.kill(h.pid, 'SIGKILL'); await sleep(500); let again: any = null;
  for (let i = 0; i < 30 && !(again?.ok && again.pid !== h.pid); i++) { await sleep(500); again = await I.health(plan.port); }
  assert.ok(again?.ok && again.pid !== h.pid, 'a new server process answers'); assert.match(fs.readFileSync(plan.serviceLog, 'utf8'), /starting it again in 2 seconds/);
  // a pid file alone does not mean "running": one left by a power cut (written before the computer last started), or one whose number now belongs to another program, is ignored
  assert.equal(I.wrapperAlive({ pid: process.pid, boot: Date.now() - 86400000 * 400 }), false, 'written before the last start of the computer');
  assert.equal(I.wrapperAlive({ pid: h.pid }), false, 'that process ended'); assert.equal(I.wrapperAlive(null), false);
  if (process.platform === 'linux') assert.equal(I.wrapperAlive({ pid: 1 }), false, 'process 1 is not our wrapper');
  // stop by the request file (the way that also works on Windows, which has no stop signal)
  const s = await I.stopService(plan, 30); assert.equal(s.stopped, true); assert.equal(await I.health(plan.port), null);
  assert.ok(!fs.existsSync(plan.pidFile) && !fs.existsSync(plan.stopFile)); assert.equal(s.last.why, 'stop request file'); assert.equal(s.last.clean, true);
  if (process.platform !== 'win32') assert.ok(fs.existsSync(path.join(plan.filesDir, 'ended-by-sigterm.txt')), 'on Linux the app itself was asked to end, not killed');
  assert.match(fs.readFileSync(plan.serviceLog, 'utf8'), /\[service\] stopped\. database state on disk: no database yet/);
});

test('update: a build that fails changes nothing, a version that fails its health check is rolled back, a good version replaces the old one and carries the installed models', async () => {
  const src = fakeSource(), plan = await freshPlan({ stamp: '20260201000001' });
  await I.install(plan, { source: src, build: fakeBuild('1'), asked: { port: true, lan: true, lang: true } }); running.push(plan);
  fs.writeFileSync(path.join(plan.releaseDir, 'server', 'models', 'weights.onnx'), 'installed by fetch-models');   // a model the clinic installed after the first install
  await I.startService(plan); assert.equal((await I.waitHealth(plan, 20)).version, '1');
  const backups: string[] = [], backup = (p: any) => { backups.push(p.backupsDir); return path.join(p.backupsDir, 'made-before-update'); };
  // 1. the new version does not even build: the running version is not stopped
  const pidBefore = (await I.health(plan.port)).pid;
  const failed = await I.update(config(plan), { source: src, build: async () => { throw new Error('compiler error'); }, stamp: '20260201000002', healthSeconds: 5, backup });
  assert.equal(failed.ok, false); assert.equal(failed.rolledBack, false); assert.match(failed.why, /compiler error/); assert.equal((await I.health(plan.port)).pid, pidBefore, 'the old version kept running');
  assert.ok(!fs.existsSync(path.join(plan.releases, '20260201000002')), 'the half made release is removed'); assert.equal(backups.length, 1, 'a backup was made before anything else');
  // 2. the new version builds and starts but says it is not healthy: back to the old one
  const bad = await I.update(config(plan), { source: src, build: fakeBuild('2', false), stamp: '20260201000003', healthSeconds: 5, backup });
  assert.equal(bad.ok, false); assert.equal(bad.rolledBack, true); assert.equal(bad.backUp, true); assert.equal(bad.release, '20260201000001'); assert.equal(bad.backupDir, path.join(plan.backupsDir, 'made-before-update'));
  const back = await I.health(plan.port); assert.equal(back.version, '1'); assert.equal(back.release, '20260201000001'); assert.equal(path.basename(fs.realpathSync(plan.current)), '20260201000001');
  // 3. a good version: switched, the one before is kept, the model came along, the settings are untouched
  const good = await I.update(config(plan), { source: src, build: fakeBuild('3'), stamp: '20260201000004', healthSeconds: 20, backup });
  assert.equal(good.ok, true); assert.equal(good.release, '20260201000004'); assert.equal(good.previous, '20260201000001');
  const now = await I.health(plan.port); assert.equal(now.version, '3'); assert.equal(now.release, '20260201000004');
  assert.equal(fs.readFileSync(path.join(plan.releases, '20260201000004', 'server', 'models', 'weights.onnx'), 'utf8'), 'installed by fetch-models');
  assert.ok(fs.existsSync(path.join(plan.releases, '20260201000001')), 'the way back is kept'); assert.equal(config(plan).port, plan.port); assert.equal(backups.length, 3);
  await I.stopService(plan, 30);
  // nothing installed: update says so
  await assert.rejects(I.update({ platform: 'linux', programDir: path.join(tmp('none'), 'p'), dataDir: path.join(tmp('none'), 'd'), port: plan.port, serviceMode: 'none' }, { source: src, build: fakeBuild('1') }), /Nothing is installed yet/);
});

test('uninstall: the program is removed and the data folder is kept, unless the person asked for the data to be deleted', async () => {
  const src = fakeSource(), plan = await freshPlan();
  await I.install(plan, { source: src, build: fakeBuild('1'), asked: { port: true, lan: true, lang: true } }); running.push(plan);
  await I.startService(plan); assert.equal((await I.waitHealth(plan, 20)).ok, true);
  fs.writeFileSync(path.join(plan.filesDir, 'xray.dcm'), 'patient picture'); const secret = fs.readFileSync(plan.secretFile, 'utf8');
  const r = await I.uninstall(config(plan));
  assert.equal(r.dataKept, true); assert.equal(await I.health(plan.port), null, 'it was stopped first'); assert.ok(!fs.existsSync(plan.programDir));
  assert.equal(fs.readFileSync(path.join(plan.filesDir, 'xray.dcm'), 'utf8'), 'patient picture'); assert.equal(fs.readFileSync(plan.secretFile, 'utf8'), secret); assert.ok(fs.existsSync(plan.configFile));
  // installing again finds the old data and settings
  const again = I.makePlan({ platform: 'linux', programDir: plan.programDir, dataDir: plan.dataDir, port: plan.port, service: 'none' });
  const r2 = await I.install(again, { source: src, build: fakeBuild('1'), asked: {} }); assert.equal(r2.first, false); assert.equal(fs.readFileSync(plan.secretFile, 'utf8'), secret);
  const gone = await I.uninstall(config(plan), { deleteData: true }); assert.equal(gone.dataKept, false); assert.ok(!fs.existsSync(plan.dataDir));
});

test('database state on disk: the installer reads whether the built in database was closed cleanly', () => {
  const dir = tmp('pg'); assert.equal(I.dbState(dir), 'no database yet');
  fs.mkdirSync(path.join(dir, 'global'), { recursive: true });
  const control = (state: number) => { const b = Buffer.alloc(8192); b.writeBigUInt64LE(7000000000000000001n, 0); b.writeUInt32LE(1905, 8); b.writeUInt32LE(202610061, 12); b.writeInt32LE(state, 16); fs.writeFileSync(path.join(dir, 'global', 'pg_control'), b); };
  control(1); assert.equal(I.dbState(dir), 'shut down'); control(6); assert.equal(I.dbState(dir), 'in production'); control(4); assert.equal(I.dbState(dir), 'in crash recovery');
  // nothing runs there: pg_ctl is asked anyway (on Windows a database can outlive its app), finds no server, and nothing changes
  const stop = I.stopDatabase(ROOT, dir); assert.equal(stop.asked, true); assert.equal(stop.state, 'in crash recovery');
  // the tool that asks a running database to close is found in the packages of this system
  assert.ok(I.pgCtl(ROOT), 'pg_ctl of the built in database'); assert.equal(I.pgCtl(ROOT, 'win32', 'x64'), null, 'the Windows files are not on this system');
});

test('health address and the Windows files: no login, no secrets; the scripts are plain ASCII with Windows line ends; the workflow runs on Windows', async () => {
  const r = await fetch(`${base}/api/health`); assert.equal(r.status, 200); const h: any = await r.json();
  assert.equal(h.ok, true); assert.equal(h.database, true); assert.equal(h.migrations.up_to_date, true); assert.equal(h.migrations.applied, h.migrations.expected); assert.ok(h.migrations.expected >= 15); assert.match(h.migrations.last, /^\d{3}_.*\.sql$/);
  assert.deepEqual(Object.keys(h).sort(), ['database', 'migrations', 'ok', 'release', 'time', 'version']); assert.ok(!/secret|password|token|postgres:\/\//i.test(JSON.stringify(h)));
  assert.equal((await fetch(`${base}/api/health`, { method: 'POST' })).status, 404);
  // Windows PowerShell 5.1 reads a script without a byte order mark as the local code page, so anything but ASCII would break on an Arabic Windows; cmd.exe wants CRLF
  for (const f of ['install-windows.cmd', 'uninstall-windows.cmd', 'update-windows.cmd', 'scripts/install-windows.ps1']) {
    const b = fs.readFileSync(path.join(ROOT, f)); assert.ok(b.every((x) => x < 128), `${f} must be plain ASCII`);
    const text = b.toString('latin1'); assert.ok(text.includes('\r\n') && !/[^\r]\n/.test(text), `${f} must use Windows line ends`);
  }
  const ps = fs.readFileSync(path.join(ROOT, 'scripts', 'install-windows.ps1'), 'latin1');
  assert.match(ps, /Register-ScheduledTask/); assert.match(ps, /ServiceAccount/); assert.ok(!/-UserId\s+['"]?(NT AUTHORITY\\)?SYSTEM/i.test(ps), 'the task must not run as SYSTEM: PostgreSQL refuses to start there');
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'windows-install.yml'), 'utf8');
  assert.match(wf, /runs-on: windows-latest/); assert.match(wf, /workflow_dispatch/); assert.match(wf, /-Unattended/); assert.match(wf, /PSScriptAnalyzer/); assert.ok(!/secrets\./.test(wf), 'the workflow needs no secrets');
  const sh = fs.readFileSync(path.join(ROOT, 'install-linux.sh'), 'utf8'); assert.ok(sh.startsWith('#!') && !sh.includes('\r'));
});
