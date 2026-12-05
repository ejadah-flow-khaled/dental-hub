#!/usr/bin/env node
/**
 * Dental Hub installer logic, the same code on Windows and Linux. The Windows file (scripts/install-windows.ps1) and the Linux file
 * (install-linux.sh) are thin wrappers around this script, so that everything here can be run and tested on either system.
 *
 *   node scripts/install.mjs plan      [options]         print what an install would do, change nothing (add --json for the full plan)
 *   node scripts/install.mjs install   --source <dir>    copy, install packages, build, write the settings, prepare the service
 *   node scripts/install.mjs finish                      start the service, wait until the app answers, print the summary
 *   node scripts/install.mjs run       --config <file>   what the service runs: starts the server, restarts it if it dies, stops it cleanly
 *   node scripts/install.mjs start | stop | restart | status | health [--wait seconds] | backup | dbstate
 *   node scripts/install.mjs update    --source <dir>    back up, stop, build the new version, start, and go back if the health check fails
 *   node scripts/install.mjs uninstall [--delete-data DELETE]
 *
 * Options: --program-dir, --data-dir, --port, --lan (other computers may connect) or --local, --sample or --empty (first install only),
 * --lang en|ar, --unattended (no questions), --service auto|none (none: no system service, for trying it in a temporary folder).
 * Layout: <program>/releases/<stamp> holds each installed version, <program>/current points to the one in use. The data folder holds
 * the database (pg), uploaded files, backups, logs, the session secret and config.json, and is never touched by an update or an uninstall.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import http from 'node:http';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULTS = {
  win32: { programDir: 'C:\\Program Files\\DentalHub', dataDir: 'C:\\ProgramData\\DentalHub', serviceName: 'DentalHub', serviceUser: 'S-1-5-19' },   // S-1-5-19 is the built in low rights account "Local Service"
  linux: { programDir: '/opt/dental-hub', dataDir: '/var/lib/dental-hub', serviceName: 'dental-hub', serviceUser: 'dentalhub' },
};
export const MIN_NODE = 22, MIN_FREE_GB = 3, FIREWALL_RULE = 'DentalHub', KEEP_RELEASES = 3;
/** Never copied from the folder the person unzipped into a release: packages and builds are made fresh, data and secrets stay out. */
export const SKIP_TOP = ['node_modules', '.git', 'data', 'backups', '.session-secret', '.env'];
export const SKIP_ANYWHERE = [['server', 'data'], ['server', 'dist'], ['web', 'dist'], ['server', '.session-secret'], ['desktop', 'bundle'], ['desktop', 'src-tauri', 'target']];

// ---------- words shown to the person, in English and Arabic
const WORDS = {
  en: {
    lang: 'Language / اللغة: 1 = English, 2 = عربي', first: 'First install on this computer.', again: 'Dental Hub is already installed here: the settings and the data are kept.',
    askData: 'Start with: 1 = an empty system, 2 = the invented sample data (16,000 fake patients, for trying it out)', askLan: 'Who may open Dental Hub: 1 = this computer only, 2 = other computers in the clinic too',
    step: 'Step {n} of {of}: {what}', checks: 'checking this computer', copy: 'copying the program', packages: 'installing the packages (several minutes, needs the internet)', build: 'building the app (a few minutes)',
    settings: 'writing the settings', system: 'folder rights, firewall and desktop shortcut', service: 'registering the service that starts with the computer', starting: 'starting Dental Hub',
    waiting: 'Waiting for Dental Hub to answer. The first start creates the database{sample}.', sampleNote: ' and loads the sample data, which takes several minutes', stillWaiting: 'still starting, {s} seconds so far',
    up: 'Dental Hub answers: version {version}, database changes up to date.', notUp: 'Dental Hub did not answer within {s} seconds. Read the log: {log}',
    oldNode: 'Node {have} is too old. Dental Hub needs Node {need} or newer.', noSpace: 'Not enough free disk space: {have} GB free, {need} GB needed.', nodeInProfile: 'Node is installed inside a personal folder ({node}). The service account cannot read it. Install Node for all users (the normal installer from nodejs.org) and run this again.',
    needAdmin: 'This step needs administrator rights (root on Linux).', portBusy: 'Port {port} is already used by another program. Choose another one with --port.',
    summary: 'Installed.', sAddress: 'Address: {url}', sLan: 'From other computers in the clinic: http://<this computer name or address>:{port}', sData: 'All data (database, files, backups, logs): {data}', sProgram: 'Program files: {program}',
    sBackup: 'Backups: one is made every day at {hour}:00 in {backups} (the last 14 are kept). Copy that folder to another disk regularly. A backup now: {cmd}', sService: 'Service: {name} (starts with the computer, restarts if it stops).',
    sUninstall: 'To remove: {cmd} (the data folder is kept).', sLog: 'Install log: {log}', sLogin: 'Sample logins use the password Demo@2026, for example it@smilepoint.test.',
    stopped: 'Dental Hub is stopped. Database state: {state}.', notRunning: 'Dental Hub is not running.', started: 'Dental Hub was started.',
    upBackup: 'backing up before the update', upStop: 'stopping the running version', upBuild: 'building the new version', upSwitch: 'switching to the new version', upCheck: 'checking that the new version answers',
    upDone: 'Updated to release {release}. The release before it is kept: {previous}.', upBack: 'The new version did not pass the health check ({why}). Going back to release {previous}.', upBackDone: 'The program files are back on release {previous} and it answers. The backup made before the update is in {backup}.', upBackFail: 'Going back did not bring the app up either. Read the log: {log}',
    upSchema: 'Note: the new version had already changed the database. If the old version misbehaves, restore the backup made before the update: {backup}',
    unDone: 'Dental Hub was removed. The data folder was kept: {data}', unData: 'The data folder was DELETED: {data}', unWord: 'To delete the data too, type the word DELETE (anything else keeps it): ',
    noInstall: 'No Dental Hub installation was found ({config} is missing).', ask12: 'Type 1 or 2 and press Enter: ',
  },
  ar: {
    lang: 'Language / اللغة: 1 = English, 2 = عربي', first: 'أول تثبيت على الجهاز ده.', again: 'دنتال هب متثبت هنا قبل كده: الإعدادات والبيانات هتفضل زي ما هي.',
    askData: 'نبدأ بـ: 1 = سيستم فاضي، 2 = بيانات تجريبية مصنوعة (16000 مريض وهمي للتجربة)', askLan: 'مين يقدر يفتح دنتال هب: 1 = الجهاز ده بس، 2 = باقي أجهزة العيادة كمان',
    step: 'خطوة {n} من {of}: {what}', checks: 'فحص الجهاز', copy: 'نسخ البرنامج', packages: 'تثبيت المكتبات (كذا دقيقة، ومحتاج إنترنت)', build: 'بناء التطبيق (دقايق)',
    settings: 'كتابة الإعدادات', system: 'صلاحيات الفولدر والفايروول واختصار سطح المكتب', service: 'تسجيل الخدمة اللي بتشتغل مع الجهاز', starting: 'تشغيل دنتال هب',
    waiting: 'مستنيين دنتال هب يرد. أول تشغيل بيعمل قاعدة البيانات{sample}.', sampleNote: ' وبيحمّل البيانات التجريبية، وده بياخد كذا دقيقة', stillWaiting: 'لسه بيشتغل، {s} ثانية لحد دلوقتي',
    up: 'دنتال هب بيرد: إصدار {version}، وتغييرات قاعدة البيانات كلها متطبقة.', notUp: 'دنتال هب مردش خلال {s} ثانية. اقرا اللوج: {log}',
    oldNode: 'نسخة Node {have} قديمة. دنتال هب محتاج Node {need} أو أحدث.', noSpace: 'المساحة الفاضية مش كفاية: {have} جيجا فاضية والمطلوب {need} جيجا.', nodeInProfile: 'Node متثبت جوه فولدر شخصي ({node}) وحساب الخدمة مش هيقدر يقراه. ثبّت Node لكل المستخدمين (المثبّت العادي من nodejs.org) وشغّل ده تاني.',
    needAdmin: 'الخطوة دي محتاجة صلاحيات مدير الجهاز (root على لينكس).', portBusy: 'البورت {port} مستخدم من برنامج تاني. اختار بورت تاني بـ --port.',
    summary: 'تم التثبيت.', sAddress: 'العنوان: {url}', sLan: 'من باقي أجهزة العيادة: http://<اسم أو عنوان الجهاز ده>:{port}', sData: 'كل البيانات (قاعدة البيانات، الملفات، النسخ الاحتياطية، اللوج): {data}', sProgram: 'ملفات البرنامج: {program}',
    sBackup: 'النسخ الاحتياطي: نسخة كل يوم الساعة {hour}:00 في {backups} (آخر 14 نسخة بيفضلوا). انسخ الفولدر ده على ديسك تاني بانتظام. نسخة دلوقتي: {cmd}', sService: 'الخدمة: {name} (بتشتغل مع الجهاز وبترجع تشتغل لو وقفت).',
    sUninstall: 'للإزالة: {cmd} (فولدر البيانات بيفضل).', sLog: 'لوج التثبيت: {log}', sLogin: 'الحسابات التجريبية باسوردها Demo@2026، مثلاً it@smilepoint.test.',
    stopped: 'دنتال هب واقف. حالة قاعدة البيانات: {state}.', notRunning: 'دنتال هب مش شغال.', started: 'دنتال هب اشتغل.',
    upBackup: 'نسخة احتياطية قبل التحديث', upStop: 'إيقاف النسخة الشغالة', upBuild: 'بناء النسخة الجديدة', upSwitch: 'التحويل للنسخة الجديدة', upCheck: 'التأكد إن النسخة الجديدة بترد',
    upDone: 'اتحدّث لإصدار {release}. الإصدار اللي قبله محفوظ: {previous}.', upBack: 'النسخة الجديدة معدّتش فحص السلامة ({why}). راجعين لإصدار {previous}.', upBackDone: 'ملفات البرنامج رجعت لإصدار {previous} وهو بيرد. النسخة الاحتياطية اللي اتعملت قبل التحديث في {backup}.', upBackFail: 'الرجوع كمان مشغّلش التطبيق. اقرا اللوج: {log}',
    upSchema: 'ملحوظة: النسخة الجديدة كانت غيّرت قاعدة البيانات. لو النسخة القديمة اتصرفت غلط، رجّع النسخة الاحتياطية اللي اتعملت قبل التحديث: {backup}',
    unDone: 'دنتال هب اتشال. فولدر البيانات محفوظ: {data}', unData: 'فولدر البيانات اتمسح: {data}', unWord: 'عشان تمسح البيانات كمان اكتب كلمة DELETE (أي حاجة تانية بتحتفظ بيها): ',
    noInstall: 'مفيش تثبيت لدنتال هب هنا (الملف {config} مش موجود).', ask12: 'اكتب 1 أو 2 ودوس Enter: ',
  },
};
export const words = (lang) => WORDS[lang === 'ar' ? 'ar' : 'en'];
export const tell = (lang, key, vars = {}) => String(words(lang)[key] ?? WORDS.en[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));

// ---------- the plan: every path, the service definition and the system commands, worked out without touching anything
/** @param {object} o platform, programDir, dataDir, port, lan, sample, lang, node, stamp, backupHour, service */
export function makePlan(o = {}) {
  const platform = o.platform === 'win32' ? 'win32' : 'linux', P = platform === 'win32' ? path.win32 : path.posix, d = DEFAULTS[platform];
  const programDir = o.programDir || d.programDir, dataDir = o.dataDir || d.dataDir, port = Number(o.port) || 4300, lan = !!o.lan, node = o.node || process.execPath;
  if (!(port >= 1024 && port <= 65535)) throw new Error(`The port must be between 1024 and 65535, got ${o.port}`);
  const stamp = o.stamp || new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const current = P.join(programDir, 'current'), configFile = P.join(dataDir, 'config.json'), runScript = P.join(current, 'scripts', 'install.mjs');
  const plan = {
    platform, programDir, dataDir, port, lan, sample: !!o.sample, lang: o.lang === 'ar' ? 'ar' : 'en', node, stamp, backupHour: o.backupHour ?? 13, pgPort: Number(o.pgPort) || 54329,
    host: lan ? '0.0.0.0' : '127.0.0.1', url: `http://localhost:${port}`,
    releases: P.join(programDir, 'releases'), releaseDir: P.join(programDir, 'releases', stamp), current, stateFile: P.join(programDir, 'state.json'),
    pgDir: P.join(dataDir, 'pg'), filesDir: P.join(dataDir, 'files'), backupsDir: P.join(dataDir, 'backups'), logsDir: P.join(dataDir, 'logs'), runDir: P.join(dataDir, 'run'),
    configFile, secretFile: P.join(dataDir, '.session-secret'), stopFile: P.join(dataDir, 'run', 'stop.request'), pidFile: P.join(dataDir, 'run', 'wrapper.pid'), lastStopFile: P.join(dataDir, 'run', 'last-stop.json'),
    serviceLog: P.join(dataDir, 'logs', 'service.log'), installLog: P.join(dataDir, 'logs', 'install.log'), specFile: P.join(dataDir, 'run', 'service-spec.json'),
    serviceMode: o.service === 'none' ? 'none' : 'auto', serviceName: o.serviceName || d.serviceName, serviceUser: o.serviceUser || d.serviceUser,
  };
  const q = (s) => `"${s}"`;
  plan.service = platform === 'win32'
    // Windows: a Task Scheduler task "at startup", run by the low rights account Local Service. PostgreSQL refuses to start under an administrator or SYSTEM, so this account is also what lets the built in database run.
    ? { kind: 'scheduled-task', name: plan.serviceName, user: plan.serviceUser, command: node, arguments: `${q(runScript)} run --config ${q(configFile)}`, workdir: programDir, restartMinutes: 1, restartCount: 999, startDelaySeconds: 20 }
    : { kind: 'systemd', name: plan.serviceName, user: plan.serviceUser, command: node, arguments: `${runScript} run --config ${configFile}`, workdir: programDir, unitFile: `/etc/systemd/system/${plan.serviceName}.service`, unit: systemdUnit({ node, runScript, configFile, programDir, dataDir, user: plan.serviceUser }) };
  plan.shortcut = platform === 'win32' ? { file: P.join(o.publicDesktop || 'C:\\Users\\Public\\Desktop', 'Dental Hub.url'), content: `[InternetShortcut]\r\nURL=${plan.url}\r\n` } : null;
  // Commands that change the system. Each one is listed here so the plan can be read (and tested) before anything runs.
  plan.commands = [];
  if (platform === 'win32') {
    // Only administrators, the system and the service account may read the data folder (patient data and the session secret live there).
    plan.commands.push({ why: 'rights on the data folder', cmd: ['icacls', dataDir, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', `*${plan.serviceUser}:(OI)(CI)M`], okCodes: [0] });
    plan.commands.push({ why: 'remove an older firewall rule', cmd: ['netsh', 'advfirewall', 'firewall', 'delete', 'rule', `name=${FIREWALL_RULE}`], okCodes: [0, 1] });
    if (lan) plan.commands.push({ why: 'let other computers in the clinic connect (private and domain networks only, never public ones)', cmd: ['netsh', 'advfirewall', 'firewall', 'add', 'rule', `name=${FIREWALL_RULE}`, 'dir=in', 'action=allow', 'protocol=TCP', `localport=${port}`, 'profile=private,domain'], okCodes: [0] });
  } else if (plan.serviceMode !== 'none') {
    plan.commands.push({ why: 'the account the service runs as', cmd: ['sh', '-c', `id -u ${plan.serviceUser} >/dev/null 2>&1 || useradd --system --home-dir ${dataDir} --shell /usr/sbin/nologin ${plan.serviceUser}`], okCodes: [0] });
    plan.commands.push({ why: 'only the service account may read the data folder', cmd: ['chown', '-R', `${plan.serviceUser}:`, dataDir], okCodes: [0] });
    plan.commands.push({ why: 'only the service account may read the data folder', cmd: ['chmod', '700', dataDir], okCodes: [0] });
  }
  plan.uninstallCommands = platform === 'win32'
    ? [{ why: 'remove the startup task', cmd: ['schtasks', '/Delete', '/TN', plan.serviceName, '/F'], okCodes: [0, 1] }, { why: 'remove the firewall rule', cmd: ['netsh', 'advfirewall', 'firewall', 'delete', 'rule', `name=${FIREWALL_RULE}`], okCodes: [0, 1] }]
    : plan.serviceMode === 'none' ? [] : [{ why: 'stop and disable the service', cmd: ['systemctl', 'disable', '--now', plan.serviceName], okCodes: [0, 1, 5] }, { why: 'remove the unit file', cmd: ['rm', '-f', `/etc/systemd/system/${plan.serviceName}.service`], okCodes: [0] }, { why: 'reload systemd', cmd: ['systemctl', 'daemon-reload'], okCodes: [0, 1] }];
  return plan;
}

/** The systemd unit: start at boot, restart on failure, and a clean stop (SIGTERM, then up to 90 seconds for the database to close). */
export function systemdUnit({ node, runScript, configFile, programDir, dataDir, user }) {
  return `[Unit]
Description=Dental Hub (clinic web app with its built in database)
After=network.target

[Service]
Type=simple
User=${user}
WorkingDirectory=${programDir}
ExecStart=${node} ${runScript} run --config ${configFile}
Restart=on-failure
RestartSec=5
KillMode=mixed
KillSignal=SIGTERM
TimeoutStopSec=90
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=${dataDir}

[Install]
WantedBy=multi-user.target
`;
}

// ---------- small tools
const args = (argv) => { const o = { _: [] }; for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2), v = argv[i + 1]; if (v === undefined || v.startsWith('--')) o[k] = true; else { o[k] = v; i++; } } else o._.push(a); } return o; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
export function alive(pid) {
  try { process.kill(pid, 0); } catch (e) { if (e.code !== 'EPERM') return false; }
  if (process.platform === 'linux') { try { const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); if (/^[ZX]/.test(st.slice(st.lastIndexOf(')') + 2))) return false; } catch { return false; } }   // a process that ended but was not collected yet is not alive
  return true;
}
const bootTime = () => Date.now() - os.uptime() * 1000;
/**
 * Is the service wrapper named in the pid file really still running? A number alone is not enough: after a power cut the file is still
 * there, and after the restart another program can have the same number. So the start of the computer and the kind of program are checked too.
 */
export function wrapperAlive(info) {
  if (!info?.pid || !alive(info.pid)) return false;
  if (info.boot && Math.abs(bootTime() - info.boot) > 120000) return false;   // written before the last start of the computer
  if (process.platform === 'linux') { try { return fs.readFileSync(`/proc/${info.pid}/cmdline`, 'utf8').includes('install.mjs'); } catch { return false; } }
  if (process.platform === 'win32') { const r = spawnSync('tasklist', ['/FI', `PID eq ${info.pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }); if (r.status === 0 && r.stdout.trim()) return /^"node/i.test(r.stdout.trim()); }
  return true;
}
function logLine(plan, line) { try { fs.mkdirSync(plan.logsDir, { recursive: true }); fs.appendFileSync(plan.installLog, `${new Date().toISOString()} ${line}\n`); } catch { /* the log is a help, never a reason to stop */ } }
function out(plan, line) { console.log(line); logLine(plan, line); }

/** Free space, Node version, and (Windows) a Node that the service account can reach. Returns the problems as sentences. */
export function checkMachine(plan, facts = {}) {
  const problems = [], major = Number((facts.nodeVersion || process.versions.node).split('.')[0]);
  if (major < MIN_NODE) problems.push(tell(plan.lang, 'oldNode', { have: facts.nodeVersion || process.versions.node, need: MIN_NODE }));
  let free = facts.freeGb;
  if (free === undefined) { try { let dir = plan.programDir; while (!fs.existsSync(dir)) dir = path.dirname(dir); const s = fs.statfsSync(dir); free = (s.bavail * s.bsize) / 1e9; } catch { free = undefined; } }
  if (free !== undefined && free < MIN_FREE_GB) problems.push(tell(plan.lang, 'noSpace', { have: free.toFixed(1), need: MIN_FREE_GB }));
  if (plan.platform === 'win32' && /^[a-z]:\\users\\/i.test(plan.node) && plan.serviceMode !== 'none') problems.push(tell(plan.lang, 'nodeInProfile', { node: plan.node }));
  return problems;
}

/** Copies the unzipped project into a release folder, leaving out packages, builds, data and secrets. */
export function copySource(source, releaseDir) {
  const skip = (rel) => { const parts = rel.split(path.sep); return SKIP_TOP.includes(parts[0]) || SKIP_ANYWHERE.some((s) => s.every((x, i) => parts[i] === x) && parts.length >= s.length) || rel.endsWith('.log'); };
  const inside = path.relative(path.resolve(source), path.resolve(releaseDir)); if (!inside.startsWith('..') && !path.isAbsolute(inside)) throw new Error('The program folder must not be inside the folder you unzipped. Choose another --program-dir.');
  fs.mkdirSync(releaseDir, { recursive: true });
  fs.cpSync(source, releaseDir, { recursive: true, filter: (src) => { const rel = path.relative(source, src); return rel === '' || !skip(rel); } });
}

function findNpm() {
  const dir = path.dirname(process.execPath);
  for (const c of [path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')]) if (fs.existsSync(c)) return { cmd: process.execPath, pre: [c], shell: false };
  return { cmd: 'npm', pre: [], shell: true };   // a Node packaged without npm beside it: let the system find npm
}
function runNpm(plan, cwd, npmArgs) {
  const n = findNpm(), r = spawnSync(n.cmd, [...n.pre, ...npmArgs], { cwd, shell: n.shell, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, npm_config_fund: 'false', npm_config_audit: 'false', npm_config_update_notifier: 'false' } });
  logLine(plan, `npm ${npmArgs.join(' ')} in ${cwd}: exit ${r.status}\n${(r.stdout || '').slice(-4000)}\n${(r.stderr || '').slice(-4000)}`);
  if (r.status !== 0) throw new Error(`npm ${npmArgs.join(' ')} failed (exit ${r.status}). ${(r.stderr || r.stdout || '').trim().split('\n').slice(-6).join(' | ')}`);
}
/** The real build of a release: packages from npm, then the web app and the server. Tests pass their own build instead. */
export async function npmBuild(plan, releaseDir, { previousRelease, onBuild } = {}) {
  if (previousRelease && fs.existsSync(path.join(previousRelease, 'node_modules')) && !fs.existsSync(path.join(releaseDir, 'node_modules'))) fs.cpSync(path.join(previousRelease, 'node_modules'), path.join(releaseDir, 'node_modules'), { recursive: true, verbatimSymlinks: true });   // an update starts from the packages already here, npm then only fetches what changed
  runNpm(plan, releaseDir, ['install']);
  onBuild?.(); runNpm(plan, releaseDir, ['run', 'build']);
}

/** Removes the link "current" itself (a junction on Windows, a symbolic link elsewhere), never what it points to. */
function removeLink(link) { for (const f of [() => fs.unlinkSync(link), () => fs.rmdirSync(link), () => fs.rmSync(link, { recursive: false, force: true })]) { try { f(); return; } catch { /* try the next way */ } } }
/** On Linux the installer runs as root and the service as its own account: whatever root wrote in the data folder is handed to that account. */
function fixOwner(plan) { if (plan.platform === 'linux' && process.getuid?.() === 0 && userIds(plan.serviceUser)) spawnSync('chown', ['-R', `${plan.serviceUser}:`, plan.dataDir]); }
/** The numbers of a Linux account, or null when it does not exist. */
function userIds(user) { if (!user || process.platform === 'win32') return null; const u = spawnSync('id', ['-u', user], { encoding: 'utf8' }), g = spawnSync('id', ['-g', user], { encoding: 'utf8' }); return u.status === 0 && g.status === 0 ? { uid: Number(u.stdout), gid: Number(g.stdout) } : null; }
/** For tests and trials only (--prebuilt <dir>): takes the packages and the built files from a folder that was already built, instead of fetching and building. */
export const prebuiltBuild = (dir) => async (_plan, releaseDir) => {
  fs.symlinkSync(path.join(dir, 'node_modules'), path.join(releaseDir, 'node_modules'));
  for (const d of [['server', 'dist'], ['web', 'dist']]) fs.cpSync(path.join(dir, ...d), path.join(releaseDir, ...d), { recursive: true });
};
function pointCurrent(plan, releaseDir) {
  const tmp = plan.current + '.new';
  removeLink(tmp);
  if (plan.platform === 'win32') { removeLink(plan.current); fs.symlinkSync(releaseDir, plan.current, 'junction'); }
  else { fs.symlinkSync(path.relative(path.dirname(plan.current), releaseDir), tmp); fs.renameSync(tmp, plan.current); }
}
export const currentRelease = (plan) => { try { return fs.realpathSync(plan.current); } catch { return null; } };
function pruneReleases(plan, keep) {
  const cur = currentRelease(plan), prev = readJson(plan.stateFile, {})?.previous;
  const all = fs.existsSync(plan.releases) ? fs.readdirSync(plan.releases).sort() : [];
  for (const name of all.slice(0, Math.max(0, all.length - keep))) { const dir = path.join(plan.releases, name); if (fs.realpathSync(dir) !== cur && name !== prev) fs.rmSync(dir, { recursive: true, force: true }); }
}
/** Model files (AI weights installed with scripts/fetch-models.mjs) live inside the program folder, so an update carries them to the new release. */
function carryModels(from, to) {
  const a = path.join(from, 'server', 'models'), b = path.join(to, 'server', 'models'); if (!fs.existsSync(a)) return [];
  const carried = []; fs.mkdirSync(b, { recursive: true });
  for (const name of fs.readdirSync(a)) if (!fs.existsSync(path.join(b, name))) { fs.cpSync(path.join(a, name), path.join(b, name), { recursive: true }); carried.push(name); }
  return carried;
}

/** Settings of this installation. Written once and kept: a second run of the installer changes only what was asked for. */
export function writeConfig(plan, asked = {}) {
  const old = readJson(plan.configFile), first = !old;
  const cfg = {
    ...(old || {}), platform: plan.platform, programDir: plan.programDir, dataDir: plan.dataDir, node: plan.node, serviceName: plan.serviceName, serviceUser: plan.serviceUser, serviceMode: plan.serviceMode,
    port: asked.port ? plan.port : old?.port ?? plan.port, lan: asked.lan ? plan.lan : old?.lan ?? plan.lan, lang: asked.lang ? plan.lang : old?.lang ?? plan.lang,
    pgPort: old?.pgPort ?? plan.pgPort, backupHour: old?.backupHour ?? plan.backupHour, seedSample: first ? plan.sample : old.seedSample, installedAt: old?.installedAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  writeJson(plan.configFile, cfg);
  return { cfg, first };
}
/** The session secret is made once and never replaced: replacing it would log everyone out and break two factor set up and stored mail passwords. */
export function ensureSecret(plan) {
  if (fs.existsSync(plan.secretFile)) return false;
  fs.mkdirSync(plan.dataDir, { recursive: true }); fs.writeFileSync(plan.secretFile, crypto.randomBytes(48).toString('hex'), { mode: 0o600 }); return true;
}
export const planFromConfig = (cfg, extra = {}) => makePlan({ platform: cfg.platform, programDir: cfg.programDir, dataDir: cfg.dataDir, port: cfg.port, lan: cfg.lan, lang: cfg.lang, node: cfg.node, service: cfg.serviceMode, serviceName: cfg.serviceName, serviceUser: cfg.serviceUser, pgPort: cfg.pgPort, backupHour: cfg.backupHour, sample: cfg.seedSample, ...extra });

function runCommands(plan, list, { dryRun = false } = {}) {
  for (const c of list) {
    if (dryRun) { out(plan, `would run: ${c.cmd.join(' ')}`); continue; }
    const r = spawnSync(c.cmd[0], c.cmd.slice(1), { encoding: 'utf8' }); logLine(plan, `${c.cmd.join(' ')} -> ${r.status} ${(r.stdout || '').trim().slice(-300)} ${(r.stderr || '').trim().slice(-300)}`);
    if (!c.okCodes.includes(r.status ?? -1)) throw new Error(`${c.why}: "${c.cmd.join(' ')}" failed (${r.status ?? r.error?.message}). ${(r.stderr || r.stdout || '').trim().slice(-300)}`);
  }
}

// ---------- install
export async function install(plan, { source, build = npmBuild, asked = {}, dryRun = false } = {}) {
  const L = plan.lang, of = 7, step = (n, what) => out(plan, tell(L, 'step', { n, of, what: tell(L, what) }));
  for (const d of [plan.releases, plan.dataDir, plan.filesDir, plan.backupsDir, plan.logsDir, plan.runDir]) fs.mkdirSync(d, { recursive: true });
  const firstInstall = !fs.existsSync(plan.configFile); out(plan, tell(L, firstInstall ? 'first' : 'again'));
  step(1, 'checks'); const problems = checkMachine(plan);
  if (!isRunning(plan) && !(await portFree(plan.port))) problems.push(tell(L, 'portBusy', { port: plan.port }));
  if (problems.length) throw new Error(problems.join('\n'));
  step(2, 'copy'); copySource(source, plan.releaseDir);
  step(3, 'packages'); await build(plan, plan.releaseDir, { previousRelease: currentRelease(plan), onBuild: () => step(4, 'build') });
  if (!fs.existsSync(path.join(plan.releaseDir, 'server', 'dist', 'main.js'))) throw new Error('The build did not produce server/dist/main.js');
  step(5, 'settings'); const { cfg, first } = writeConfig(plan, asked); const madeSecret = ensureSecret(plan);
  const previous = currentRelease(plan); pointCurrent(plan, plan.releaseDir); writeJson(plan.stateFile, { current: path.basename(plan.releaseDir), previous: previous ? path.basename(previous) : null });
  const live = planFromConfig(cfg, { stamp: plan.stamp });
  step(6, 'system'); runCommands(live, live.commands, { dryRun });
  if (live.shortcut && !dryRun) { try { fs.mkdirSync(path.dirname(live.shortcut.file), { recursive: true }); fs.writeFileSync(live.shortcut.file, live.shortcut.content); } catch (e) { logLine(live, `shortcut not written: ${e.message}`); } }
  step(7, 'service'); writeJson(live.specFile, live.service);
  if (live.platform === 'linux' && live.serviceMode !== 'none' && !dryRun) { fs.writeFileSync(live.service.unitFile, live.service.unit); runCommands(live, [{ why: 'reload systemd', cmd: ['systemctl', 'daemon-reload'], okCodes: [0] }, { why: 'start with the computer', cmd: ['systemctl', 'enable', live.serviceName], okCodes: [0] }]); }
  pruneReleases(live, KEEP_RELEASES); fixOwner(live);
  return { first, madeSecret, plan: live, release: path.basename(plan.releaseDir) };
}

/** True when nothing listens on the port yet (checked before the first start, so a clash is reported in plain words). */
export function portFree(port) { return new Promise((resolve) => { const srv = http.createServer(); srv.once('error', () => resolve(false)); srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true))); }); }

// ---------- health
export function health(port, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => { let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => { try { resolve({ status: res.statusCode, ...JSON.parse(b) }); } catch { resolve({ status: res.statusCode, ok: false }); } }); });
    req.on('timeout', () => { req.destroy(); resolve(null); }); req.on('error', () => resolve(null));
  });
}
/** When the app does not answer, print what the machine itself says: the end of the service log and the state of the startup task. */
export function printWhy(plan) {
  try {
    const lines = fs.existsSync(plan.serviceLog) ? fs.readFileSync(plan.serviceLog, 'utf8').trim().split('\n').slice(-40) : ['(no service log was written at all, so the service never reached its own first line)'];
    console.log(`--- the end of ${plan.serviceLog}`);
    for (const l of lines) console.log(l);
  } catch (e) { console.log(`could not read the service log: ${e.message}`); }
  if (plan.platform === 'win32') {
    const r = spawnSync('schtasks', ['/Query', '/TN', plan.serviceName, '/V', '/FO', 'LIST'], { encoding: 'utf8' });
    const keep = (r.stdout || r.stderr || '').split('\n').filter((l) => /TaskName|Status|Last Run Time|Last Result|Run As User|Task To Run|Scheduled Task State/i.test(l));
    console.log('--- the startup task');
    for (const l of keep) console.log(l.trim());
  }
}

export async function waitHealth(plan, seconds, onTick = () => undefined) {
  const t0 = Date.now(); let last = null;
  while ((Date.now() - t0) / 1000 < seconds) { last = await health(plan.port); if (last?.ok) return last; await sleep(1000); const s = Math.round((Date.now() - t0) / 1000); if (s % 15 === 0) onTick(s); }
  return last ?? { ok: false, status: 0 };
}

// ---------- the database: state on disk and a clean stop that does not depend on signals (Windows has none)
const DB_STATES = ['starting up', 'shut down', 'shut down in recovery', 'shutting down', 'in crash recovery', 'in archive recovery', 'in production'];
/** Reads the state PostgreSQL wrote in its control file. "shut down" means it closed cleanly; "in production" on a stopped database means it was killed. */
export function dbState(pgDir) { try { const fd = fs.openSync(path.join(pgDir, 'global', 'pg_control'), 'r'), b = Buffer.alloc(20); fs.readSync(fd, b, 0, 20, 0); fs.closeSync(fd); return DB_STATES[b.readInt32LE(16)] ?? `unknown (${b.readInt32LE(16)})`; } catch { return 'no database yet'; } }
export function pgCtl(releaseRoot, platform = process.platform, arch = process.arch) {
  const f = path.join(releaseRoot, 'node_modules', '@embedded-postgres', `${platform === 'win32' ? 'windows' : platform}-${arch}`, 'native', 'bin', platform === 'win32' ? 'pg_ctl.exe' : 'pg_ctl');
  return fs.existsSync(f) ? f : null;
}
const postmasterPid = (pgDir) => { try { return Number(fs.readFileSync(path.join(pgDir, 'postmaster.pid'), 'utf8').split('\n')[0]) || null; } catch { return null; } };
/** Asks a running database to close ("fast": open work is rolled back, files are flushed). Safe to call when nothing runs. */
export function stopDatabase(releaseRoot, pgDir, log = () => undefined) {
  const ctl = pgCtl(releaseRoot); if (!ctl) { log('pg_ctl was not found, the database cannot be asked to close'); return { asked: false, state: dbState(pgDir) }; }
  // pg_ctl is asked even when the pid file says nothing is running: on Windows the app can end in a way that takes its
  // database with it, and pg_ctl is the one tool that knows whether a server is really there. Asking a stopped or empty
  // folder is harmless and comes back at once.
  const pid = postmasterPid(pgDir);
  const r = spawnSync(ctl, ['stop', '-D', pgDir, '-m', 'fast', '-w', '-t', '60'], { encoding: 'utf8' });
  log(`pg_ctl stop (postmaster ${pid ?? 'not in the pid file'}): exit ${r.status} ${(r.stdout || '').trim()} ${(r.stderr || '').trim()}`);
  return { asked: true, exit: r.status, state: dbState(pgDir) };
}

// ---------- what the service runs
/** Starts the server as a child, writes its output to the log, restarts it if it dies, and on a stop request closes the server and then the database. */
export async function runService(cfg, { releaseRoot = path.resolve(HERE, '..'), serverMain, exit = (c) => process.exit(c), tickMs = 1000, backoff = [2, 5, 15, 30, 60] } = {}) {
  const plan = planFromConfig(cfg); for (const d of [plan.logsDir, plan.runDir, plan.filesDir, plan.backupsDir]) fs.mkdirSync(d, { recursive: true });
  const main = serverMain || path.join(releaseRoot, 'server', 'dist', 'main.js'), release = path.basename(releaseRoot);
  const log = (line) => { try { if (fs.existsSync(plan.serviceLog) && fs.statSync(plan.serviceLog).size > 5 * 1024 * 1024) { for (let i = 2; i >= 1; i--) if (fs.existsSync(`${plan.serviceLog}.${i}`)) fs.renameSync(`${plan.serviceLog}.${i}`, `${plan.serviceLog}.${i + 1}`); fs.renameSync(plan.serviceLog, `${plan.serviceLog}.1`); } fs.appendFileSync(plan.serviceLog, line.endsWith('\n') ? line : line + '\n'); } catch { /* never stop for the log */ } };
  const note = (s) => log(`${new Date().toISOString()} [service] ${s}`);
  const other = readJson(plan.pidFile); if (other?.pid && other.pid !== process.pid && wrapperAlive(other)) { note(`another copy is already running (process ${other.pid}), this one ends`); return exit(0); }
  writeJson(plan.pidFile, { pid: process.pid, release, boot: Math.round(bootTime()), startedAt: new Date().toISOString() }); fs.rmSync(plan.stopFile, { force: true });
  note(`service starting, release ${release}, port ${cfg.port}, data ${plan.dataDir}, database state on disk: ${dbState(plan.pgDir)}`);
  const orphan = stopDatabase(releaseRoot, plan.pgDir, note); if (orphan.asked) note('a database left running by an earlier unclean stop was closed first');
  let child = null, stopping = false, fails = 0, startedAt = 0;
  const env = { ...process.env, PORT: String(cfg.port), HOST: cfg.lan ? '0.0.0.0' : '127.0.0.1', DH_DATA_DIR: plan.pgDir, DH_PG_PORT: String(cfg.pgPort), DH_FILES_DIR: plan.filesDir, DH_BACKUP_DIR: plan.backupsDir, DH_RELEASE: release, NODE_ENV: 'production' };
  if (cfg.backupHour !== null && cfg.backupHour !== undefined && cfg.backupHour !== '') env.DH_BACKUP_HOUR = String(cfg.backupHour);
  if (cfg.seedSample) env.DH_SEED_ON_EMPTY = '1';
  if (cfg.databaseUrl) env.DATABASE_URL = cfg.databaseUrl; else delete env.DATABASE_URL;
  delete env.JWT_SECRET;   // the secret is the file in the data folder
  const start = () => {
    startedAt = Date.now(); child = spawn(process.execPath, [main], { cwd: path.dirname(path.dirname(main)), env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    note(`server started, process ${child.pid}`);
    child.stdout.on('data', (c) => log(c.toString())); child.stderr.on('data', (c) => log(c.toString()));
    child.on('exit', (code, signal) => {
      note(`server ended (code ${code}, signal ${signal})`); child = null; if (stopping) return;
      fails = Date.now() - startedAt > 5 * 60 * 1000 ? 0 : fails + 1; const wait = backoff[Math.min(fails - 1 < 0 ? 0 : fails - 1, backoff.length - 1)];
      note(`starting it again in ${wait} seconds`); setTimeout(() => { if (!stopping) { stopDatabase(releaseRoot, plan.pgDir, note); start(); } }, wait * 1000);
    });
  };
  const stop = async (why) => {
    if (stopping) return; stopping = true; note(`stop asked (${why})`);
    // Linux and Mac: SIGTERM lets the server close its connections and its database.
    // Windows has no such signal: the server is ended at once, and ending it takes the database with it, so the database
    // is asked to close first, while the app is still there and the database is still running.
    // DH_STOP_LIKE_WINDOWS=1 makes Linux take the Windows road, so that road can be tried without a Windows machine.
    const hard = process.platform === 'win32' || process.env.DH_STOP_LIKE_WINDOWS === '1';
    let db = hard ? stopDatabase(releaseRoot, plan.pgDir, note) : null;
    if (db) note(`database asked to close first: ${db.asked ? 'yes' : 'no'}, state on disk: ${db.state}`);
    if (child) {
      const c = child, gone = new Promise((r) => c.once('exit', r));
      c.kill(hard ? 'SIGKILL' : 'SIGTERM');
      await Promise.race([gone, sleep(45000)]); if (child) { note('the server did not end in 45 seconds, ending it hard'); try { c.kill('SIGKILL'); } catch { /* already gone */ } await Promise.race([gone, sleep(5000)]); }
    }
    if (!db) db = stopDatabase(releaseRoot, plan.pgDir, note);
    else if (db.state !== 'shut down' && db.state !== 'no database yet') { const again = stopDatabase(releaseRoot, plan.pgDir, note); db = { asked: db.asked || again.asked, exit: again.exit, state: again.state }; }
    const state = dbState(plan.pgDir), clean = state === 'shut down' || state === 'no database yet' || !!cfg.databaseUrl;
    writeJson(plan.lastStopFile, { at: new Date().toISOString(), why, databaseState: state, clean, askedDatabase: db.asked, databaseStopExit: db.exit ?? null });
    note(`stopped. database state on disk: ${state}${clean ? '' : ' (NOT a clean stop)'}`);
    fs.rmSync(plan.pidFile, { force: true }); fs.rmSync(plan.stopFile, { force: true }); exit(0);
  };
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => stop(sig)); } catch { /* this system has no such signal */ } }
  const timer = setInterval(() => { if (fs.existsSync(plan.stopFile)) { clearInterval(timer); stop('stop request file'); } }, tickMs);
  start();
  return { stop, plan };
}

// ---------- start, stop
export function isRunning(plan) { return wrapperAlive(readJson(plan.pidFile)); }
export async function startService(plan) {
  if (isRunning(plan)) return true;
  fs.rmSync(plan.stopFile, { force: true });
  if (plan.serviceMode === 'none') {
    // No system service: the same command the service would run, started in the background. When root starts it, it runs as the service account, never as root (the database refuses root).
    const ids = process.getuid?.() === 0 ? userIds(plan.serviceUser) : null;
    spawn(plan.node, [path.join(plan.current, 'scripts', 'install.mjs'), 'run', '--config', plan.configFile], { detached: true, stdio: 'ignore', cwd: plan.programDir, windowsHide: true, ...(ids ? { uid: ids.uid, gid: ids.gid, env: { ...process.env, HOME: plan.dataDir, USER: plan.serviceUser, LOGNAME: plan.serviceUser } } : {}) }).unref();
  }
  else if (plan.platform === 'win32') runCommands(plan, [{ why: 'start the task', cmd: ['schtasks', '/Run', '/TN', plan.serviceName], okCodes: [0] }]);
  else runCommands(plan, [{ why: 'start the service', cmd: ['systemctl', 'start', plan.serviceName], okCodes: [0] }]);
  for (let i = 0; i < 40 && !isRunning(plan); i++) await sleep(250);
  return isRunning(plan);
}
export async function stopService(plan, seconds = 120) {
  if (isRunning(plan)) {
    if (plan.platform === 'linux' && plan.serviceMode !== 'none') runCommands(plan, [{ why: 'stop the service', cmd: ['systemctl', 'stop', plan.serviceName], okCodes: [0, 5] }]);
    else { fs.mkdirSync(plan.runDir, { recursive: true }); fs.writeFileSync(plan.stopFile, new Date().toISOString()); }   // the service sees this file within a second and stops cleanly
    for (let i = 0; i < seconds * 4 && isRunning(plan); i++) await sleep(250);
  }
  if (plan.platform === 'win32' && plan.serviceMode !== 'none') spawnSync('schtasks', ['/End', '/TN', plan.serviceName], { encoding: 'utf8' });   // makes sure the task itself is marked as ended
  fs.rmSync(plan.stopFile, { force: true });
  return { stopped: !isRunning(plan), databaseState: dbState(plan.pgDir), last: readJson(plan.lastStopFile) };
}

// ---------- backup of the running system, update with a way back, uninstall
export function backupNow(plan) {
  const release = currentRelease(plan), before = fs.existsSync(plan.backupsDir) ? new Set(fs.readdirSync(plan.backupsDir)) : new Set();
  const r = spawnSync(plan.node, [path.join(release, 'server', 'dist', 'db', 'backup.js')], { cwd: path.join(release, 'server'), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, DATABASE_URL: readJson(plan.configFile)?.databaseUrl || `postgres://dh_app:dh_app@127.0.0.1:${plan.pgPort}/dental_hub`, DH_BACKUP_DIR: plan.backupsDir, DH_FILES_DIR: plan.filesDir } });
  logLine(plan, `backup: exit ${r.status} ${(r.stdout || '').trim().slice(-600)} ${(r.stderr || '').trim().slice(-600)}`);
  if (r.status !== 0) throw new Error(`The backup failed (exit ${r.status}). ${(r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' | ')}`);
  fixOwner(plan);
  const made = fs.readdirSync(plan.backupsDir).filter((n) => !before.has(n)).sort().pop();
  return made ? path.join(plan.backupsDir, made) : plan.backupsDir;
}

export async function update(cfg, { source, build = npmBuild, healthSeconds = 600, stamp, backup = backupNow } = {}) {
  const plan = planFromConfig(cfg, { stamp }), L = plan.lang, previous = currentRelease(plan);
  if (!previous) throw new Error('Nothing is installed yet: run the installer first.');
  let backupDir = null;
  if (isRunning(plan) && (await health(plan.port))) { out(plan, tell(L, 'upBackup')); backupDir = backup(plan); }
  out(plan, tell(L, 'upBuild')); copySource(source, plan.releaseDir);
  try { await build(plan, plan.releaseDir, { previousRelease: previous }); if (!fs.existsSync(path.join(plan.releaseDir, 'server', 'dist', 'main.js'))) throw new Error('The build did not produce server/dist/main.js'); }
  catch (e) { fs.rmSync(plan.releaseDir, { recursive: true, force: true }); out(plan, `The new version could not be built, nothing was changed and the running version was not stopped: ${e.message}`); return { ok: false, rolledBack: false, release: path.basename(previous), backupDir, why: e.message }; }
  carryModels(previous, plan.releaseDir);
  const expectedBefore = (await health(plan.port))?.migrations?.expected ?? null;
  out(plan, tell(L, 'upStop')); await stopService(plan);
  out(plan, tell(L, 'upSwitch')); pointCurrent(plan, plan.releaseDir); writeJson(plan.stateFile, { current: path.basename(plan.releaseDir), previous: path.basename(previous) });
  writeJson(plan.configFile, { ...cfg, updatedAt: new Date().toISOString() }); fixOwner(plan);
  out(plan, tell(L, 'upCheck')); await startService(plan); const h = await waitHealth(plan, healthSeconds, (s) => out(plan, tell(L, 'stillWaiting', { s })));
  if (h?.ok && h.release === path.basename(plan.releaseDir)) { pruneReleases(plan, KEEP_RELEASES); out(plan, tell(L, 'upDone', { release: path.basename(plan.releaseDir), previous: path.basename(previous) })); return { ok: true, rolledBack: false, release: path.basename(plan.releaseDir), previous: path.basename(previous), backupDir, health: h }; }
  const why = !h || !h.status ? 'no answer' : h.ok ? `the answer came from release ${h.release}` : `health says not ok (database ${h.database}, changes up to date ${h.migrations?.up_to_date})`;
  out(plan, tell(L, 'upBack', { why, previous: path.basename(previous) }));
  await stopService(plan); pointCurrent(plan, previous); writeJson(plan.stateFile, { current: path.basename(previous), previous: null, failed: path.basename(plan.releaseDir) });
  await startService(plan); const back = await waitHealth(plan, healthSeconds);
  // The old version answers "not ok" when the new one already added database changes it does not know. It still runs; the person is told to restore the backup if anything misbehaves.
  const backUp = !!back && !!back.status && back.release === path.basename(previous), schemaAhead = backUp && !back.ok && expectedBefore !== null;
  out(plan, backUp ? tell(L, 'upBackDone', { previous: path.basename(previous), backup: backupDir || plan.backupsDir }) : tell(L, 'upBackFail', { log: plan.serviceLog }));
  if (schemaAhead) out(plan, tell(L, 'upSchema', { backup: backupDir || plan.backupsDir }));
  return { ok: false, rolledBack: true, backUp, schemaAhead, release: path.basename(previous), failed: path.basename(plan.releaseDir), backupDir, why };
}

export async function uninstall(cfg, { deleteData = false, dryRun = false } = {}) {
  const plan = planFromConfig(cfg);
  await stopService(plan);
  runCommands(plan, plan.uninstallCommands, { dryRun });
  if (plan.shortcut) fs.rmSync(plan.shortcut.file, { force: true });
  removeLink(plan.current); fs.rmSync(plan.programDir, { recursive: true, force: true });
  if (deleteData) fs.rmSync(plan.dataDir, { recursive: true, force: true }); else fs.rmSync(plan.runDir, { recursive: true, force: true });
  return { plan, dataKept: !deleteData };
}

export function summary(plan, h) {
  const L = plan.lang, win = plan.platform === 'win32', lines = [tell(L, 'summary'), tell(L, 'sAddress', { url: plan.url })];
  if (plan.lan) lines.push(tell(L, 'sLan', { port: plan.port }));
  lines.push(tell(L, 'sData', { data: plan.dataDir }), tell(L, 'sProgram', { program: plan.programDir }), tell(L, 'sService', { name: plan.serviceName }));
  lines.push(tell(L, 'sBackup', { hour: plan.backupHour, backups: plan.backupsDir, cmd: `node "${win ? path.win32.join(plan.current, 'scripts', 'install.mjs') : path.posix.join(plan.current, 'scripts', 'install.mjs')}" backup --data-dir "${plan.dataDir}"` }));
  lines.push(tell(L, 'sUninstall', { cmd: win ? 'uninstall-windows.cmd' : `sudo node ${path.posix.join(plan.current, 'scripts', 'install.mjs')} uninstall` }), tell(L, 'sLog', { log: plan.installLog }));
  if (plan.sample) lines.push(tell(L, 'sLogin'));
  if (h) lines.push(tell(L, 'up', { version: h.version }));
  return lines;
}

// ---------- questions (skipped with --unattended)
async function ask(question, lang) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { for (;;) { console.log(question); const a = (await new Promise((r) => rl.question(tell(lang, 'ask12'), r))).trim(); if (a === '1' || a === '2') return a; } } finally { rl.close(); }
}

// ---------- command line
async function mainCli(argv) {
  const a = args(argv), cmd = a._[0] || 'plan';
  const platform = a.platform || (process.platform === 'win32' ? 'win32' : 'linux'), dataDir = a['data-dir'] || DEFAULTS[platform].dataDir;
  const cfgFile = a.config || (platform === 'win32' ? path.win32 : path.posix).join(dataDir, 'config.json'), saved = readJson(cfgFile);
  const needSaved = () => { if (!saved) { console.error(tell(a.lang, 'noInstall', { config: cfgFile })); process.exit(2); } return saved; };
  const fresh = () => makePlan({ platform, programDir: a['program-dir'] || saved?.programDir, dataDir: a['data-dir'] || saved?.dataDir, port: a.port || saved?.port, lan: a.lan ? true : a.local ? false : saved?.lan, sample: !!a.sample, lang: a.lang || saved?.lang, service: a.service || saved?.serviceMode, serviceUser: a['service-user'] || saved?.serviceUser, node: a.node || process.execPath, stamp: a.stamp, pgPort: a['pg-port'] || saved?.pgPort });

  if (cmd === 'plan') { const p = fresh(); if (a.json) return console.log(JSON.stringify(p, null, 2)); console.log(`Program: ${p.programDir}\nData: ${p.dataDir}\nAddress: ${p.url} (${p.lan ? 'other computers may connect' : 'this computer only'})\nService: ${p.service.kind} "${p.service.name}" run by ${p.service.user}\n  ${p.service.command} ${p.service.arguments}`); for (const c of p.commands) console.log(`Would run (${c.why}): ${c.cmd.join(' ')}`); if (p.service.unit) console.log(`Unit file ${p.service.unitFile}:\n${p.service.unit}`); return; }
  if (cmd === 'run') { const cfg = needSaved(); await runService(cfg); return; }
  if (cmd === 'health') { const cfg = needSaved(), p = planFromConfig(cfg), h = a.wait ? await waitHealth(p, Number(a.wait)) : await health(p.port); console.log(JSON.stringify(h)); process.exit(h?.ok ? 0 : 1); }
  if (cmd === 'dbstate') { console.log(dbState((platform === 'win32' ? path.win32 : path.posix).join(dataDir, 'pg'))); return; }
  if (cmd === 'status') { const cfg = needSaved(), p = planFromConfig(cfg), h = await health(p.port); console.log(JSON.stringify({ running: isRunning(p), release: currentRelease(p) ? path.basename(currentRelease(p)) : null, health: h, databaseState: dbState(p.pgDir), lastStop: readJson(p.lastStopFile) }, null, 2)); return; }
  if (cmd === 'start' || cmd === 'restart') { const cfg = needSaved(), p = planFromConfig(cfg); if (cmd === 'restart') await stopService(p); const ok = await startService(p); console.log(tell(p.lang, ok ? 'started' : 'notRunning')); process.exit(ok ? 0 : 1); }
  if (cmd === 'stop') { const cfg = needSaved(), p = planFromConfig(cfg), r = await stopService(p); console.log(tell(p.lang, 'stopped', { state: r.databaseState })); process.exit(r.stopped ? 0 : 1); }
  if (cmd === 'backup') { const cfg = needSaved(), p = planFromConfig(cfg); console.log(backupNow(p)); return; }

  if (cmd === 'install') {
    if (!a.source) throw new Error('--source <the unzipped Dental Hub folder> is needed');
    let lang = a.lang || saved?.lang, first = !saved, sample = !!a.sample, lan = a.lan ? true : a.local ? false : saved?.lan ?? false;
    if (!a.unattended) {
      if (!lang) lang = (await ask(WORDS.en.lang, 'en')) === '2' ? 'ar' : 'en';
      if (first && !a.sample && !a.empty) sample = (await ask(tell(lang, 'askData'), lang)) === '2';
      if (first && !a.lan && !a.local) lan = (await ask(tell(lang, 'askLan'), lang)) === '2';
    }
    const p = makePlan({ platform, programDir: a['program-dir'] || saved?.programDir, dataDir: a['data-dir'] || saved?.dataDir, port: a.port || saved?.port, lan, sample, lang, service: a.service || saved?.serviceMode, serviceUser: a['service-user'] || saved?.serviceUser, node: a.node || process.execPath, stamp: a.stamp, pgPort: a['pg-port'] || saved?.pgPort });
    const r = await install(p, { source: path.resolve(a.source), build: a.prebuilt ? prebuiltBuild(path.resolve(a.prebuilt)) : npmBuild, asked: { port: !!a.port, lan: !!(a.lan || a.local) || first, lang: !!a.lang || !saved }, dryRun: !!a['dry-run'] });
    console.log(JSON.stringify({ ok: true, first: r.first, release: r.release, specFile: r.plan.specFile, configFile: r.plan.configFile })); return;
  }
  if (cmd === 'finish') {
    const cfg = needSaved(), p = planFromConfig(cfg); out(p, tell(p.lang, 'starting')); await startService(p);
    out(p, tell(p.lang, 'waiting', { sample: cfg.seedSample && dbState(p.pgDir) === 'no database yet' ? tell(p.lang, 'sampleNote') : '' }));
    const seconds = Number(a.wait) || 1500, h = await waitHealth(p, seconds, (s) => out(p, tell(p.lang, 'stillWaiting', { s })));
    if (!h?.ok) { out(p, tell(p.lang, 'notUp', { s: seconds, log: p.serviceLog })); printWhy(p); process.exit(1); }
    for (const line of summary(p, h)) out(p, line); return;
  }
  if (cmd === 'update') { if (!a.source) throw new Error('--source <the unzipped new version> is needed'); const r = await update(needSaved(), { source: path.resolve(a.source), build: a.prebuilt ? prebuiltBuild(path.resolve(a.prebuilt)) : npmBuild, stamp: a.stamp, healthSeconds: Number(a.wait) || 600 }); console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 1); }
  if (cmd === 'uninstall') {
    const cfg = needSaved(); let del = a['delete-data'] === 'DELETE';
    if (!a.unattended && !a['delete-data']) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); del = (await new Promise((r) => rl.question(tell(cfg.lang, 'unWord'), r))).trim() === 'DELETE'; rl.close(); }
    const r = await uninstall(cfg, { deleteData: del }); console.log(tell(cfg.lang, del ? 'unData' : 'unDone', { data: r.plan.dataDir })); return;
  }
  throw new Error(`Unknown command "${cmd}". See the top of scripts/install.mjs.`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) mainCli(process.argv.slice(2)).catch((e) => { console.error(e.message || e); process.exit(1); });
