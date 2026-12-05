/**
 * First run set up, on a database with nothing in it. The test makes an empty schema of its own next to the shared test database
 * (the application's database role may not create whole databases), runs every migration into it, and drops it at the end.
 * Other test files run at the same time on the shared tables and never see these.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from 'pg';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
const SCHEMA = `dental_hub_live_setup_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
process.env.DH_DB_SCHEMA = SCHEMA;
delete process.env.DH_SEED_ON_EMPTY;

let app: any, base = '', admin: Client;
// loaded after the schema is chosen, so the pool of this process connects into the empty schema
let M: any, S: any, DB: any, P: any, SEED: any, SEED2: any, LAB: any;

before(async () => {
  admin = new Client({ connectionString: process.env.DATABASE_URL }); await admin.connect();
  await admin.query(`create schema ${SCHEMA}`);
  DB = require('../db/db'); M = require('../main'); S = require('../modules/setup'); P = require('../core/permissions'); SEED = require('../db/seed'); SEED2 = require('../db/seed2'); LAB = require('../db/seed4_lab');
  await require('../db/migrate').migrate();
  app = await M.createApp(); await app.listen(0, '0.0.0.0'); base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});
after(async () => { await app?.close(); await DB.pool.end(); await admin.query(`drop schema if exists ${SCHEMA} cascade`); await admin.end(); });

const call = async (method: string, p: string, body?: any, cookie = '', host = base) => {
  const r = await fetch(host + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] };
};
const answers = (over: any = {}) => ({ type: 'clinic', name: 'Live Test Clinic', name_ar: 'عيادة التجربة', currency: 'EGP', timezone: 'Africa/Cairo',
  branch: { name: 'Heliopolis', name_ar: 'مصر الجديدة', code: 'HEL', phone: '+20 2 2222 3333', address: '1 Test street' },
  admin: { name: 'First IT', email: `first.it.${SCHEMA}@live.test`, password: 'Start2027x' }, procedures: true, ...over });

test('set up: an empty server answers only the set up and health addresses, everything else says it is not set up', async () => {
  const st = await call('GET', '/api/setup/state'); assert.equal(st.status, 200); assert.equal(st.data.needed, true); assert.equal(st.data.code_needed, false, 'from the server computer itself no code is asked');
  assert.equal((await call('GET', '/api/health')).status, 200);
  for (const p of ['/api/me', '/api/patients', '/api/pub/portal/abc', '/api/org-types']) { const r = await call('GET', p); assert.equal(r.status, 503, p); assert.equal(r.data.code, 'setup_required'); }
  assert.equal((await call('POST', '/api/auth/login', { email: 'x@y.test', password: 'whatever1' })).status, 503, 'nobody can log in before set up');
});

test('set up: the one time code is needed from another computer, and only the right code opens it', async () => {
  assert.equal(S.fromThisComputer('127.0.0.1'), true); assert.equal(S.fromThisComputer('::ffff:127.0.0.1'), true); assert.equal(S.fromThisComputer('::1'), true);
  assert.equal(S.fromThisComputer('192.168.1.20'), false); assert.equal(S.fromThisComputer(undefined), false);
  const code = S.setupCode(); assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(S.codeMatches(code), true); assert.equal(S.codeMatches(code.toLowerCase().replace('-', ' ')), true, 'case and spacing do not matter');
  assert.equal(S.codeMatches('AAAA-BBBB'), false); assert.equal(S.codeMatches(''), false);
  // a real request from another address of this machine, when it has one: refused without the code
  const ip = Object.values(os.networkInterfaces()).flat().find((n: any) => n && n.family === 'IPv4' && !n.internal)?.address;
  if (ip) {
    const other = `http://${ip}:${app.getHttpServer().address().port}`;
    const st = await call('GET', '/api/setup/state', undefined, '', other); assert.equal(st.data.code_needed, true);
    const r = await call('POST', '/api/setup', answers({ setup_code: 'WRON-GCOD' }), '', other); assert.equal(r.status, 403); assert.match(r.data.message, /set up code is wrong/);
  }
  // the person who runs the server can choose the code
  process.env.DH_SETUP_CODE = 'my-own-code'; assert.equal(S.codeMatches('MY-OWN-CODE'), true); delete process.env.DH_SETUP_CODE;
});

test('set up: answers are checked, then one organisation is made with the default groups and lists, and the first IT user is logged in', async () => {
  for (const [bad, why] of [[answers({ type: 'hospital' }), /kind of organisation/], [answers({ name: '' }), /needs a name/], [answers({ branch: { name: '' } }), /first branch/],
    [answers({ admin: { name: 'X', email: 'not-an-email', password: 'Start2027x' } }), /valid email/], [answers({ admin: { name: 'X', email: 'a@b.test', password: 'short1' } }), /8 characters/],
    [answers({ admin: { name: 'X', email: 'a@b.test', password: 'onlyletters' } }), /letter and a digit/], [answers({ currency: 'POUND' }), /three letter/], [answers({ timezone: 'Mars/Base' }), /time zone/]] as const) {
    const r = await call('POST', '/api/setup', bad); assert.equal(r.status, 400, JSON.stringify(bad)); assert.match(r.data.message, why);
  }
  const r = await call('POST', '/api/setup', { ...answers(), two_factor: true }); assert.equal(r.status, 201, JSON.stringify(r.data)); assert.ok(r.cookie.startsWith('dh_session='));
  assert.equal(r.data.two_factor_next, true);
  const me = await call('GET', '/api/me', undefined, r.cookie); assert.equal(me.status, 200, JSON.stringify(me.data)); assert.equal(me.data.org?.name ?? me.data.organisation?.name ?? me.data.orgs?.[0]?.name, 'Live Test Clinic');
  const orgId = r.data.org_id, q = (sql: string, p: any[] = []) => DB.tx({ orgId }, (x: any) => x(sql, p));
  assert.deepEqual((await q('select name from permission_groups order by name')).map((g: any) => g.name).sort(), Object.keys(P.DEFAULT_GROUPS).sort(), 'the same groups the sample clinics start with');
  const it = (await q("select g.permissions from memberships m join permission_groups g on g.id = any(m.group_ids)"))[0]; assert.deepEqual([...it.permissions].sort(), [...P.DEFAULT_GROUPS.IT].sort());
  assert.equal((await q('select count(*)::int as n from visit_types'))[0].n, SEED.VISIT_TYPES.length);
  assert.equal((await q('select count(*)::int as n from conditions'))[0].n, SEED.CONDITIONS.length);
  assert.equal((await q('select count(*)::int as n from expense_categories'))[0].n, SEED2.EXPENSE_CATEGORIES.length);
  assert.equal((await q('select count(*)::int as n from message_templates'))[0].n, SEED2.TEMPLATES.length);
  assert.deepEqual((await q('select kind, opening::int from treasuries order by kind')).map((t: any) => `${t.kind}:${t.opening}`), ['bank:0', 'cash:0', 'wallet:0'], 'money boxes start at zero');
  const pr = (await q('select count(*)::int as n, count(*) filter (where price = 0)::int as zero from procedures'))[0]; assert.equal(pr.n, SEED.PROCS.length); assert.equal(pr.zero, pr.n, 'prices are left for the clinic to fill in');
  assert.equal((await q('select count(*)::int as n from price_lists where is_default'))[0].n, 1);
  assert.equal((await q('select count(*)::int as n from patients'))[0].n, 0, 'no sample patient');
  const br = (await q('select name, code from branches'))[0]; assert.deepEqual([br.name, br.code], ['Heliopolis', 'HEL']);
  const log = (await q("select action, entity, summary from audit_log where entity = 'organisation'"))[0]; assert.equal(log.action, 'create'); assert.doesNotMatch(log.summary, /Start2027x/);
  // and now the screen is gone for good
  assert.equal((await call('GET', '/api/setup/state')).data.needed, false);
  const again = await call('POST', '/api/setup', answers({ name: 'Second try', admin: { name: 'Y', email: 'y@live.test', password: 'Start2027x' } })); assert.equal(again.status, 403); assert.match(again.data.message, /already set up/);
  assert.equal((await call('GET', '/api/org-types', undefined, r.cookie)).status, 200, 'the rest of the app answers after set up');
  // the first IT user can log in with the password chosen
  assert.equal((await call('POST', '/api/auth/login', { email: answers().admin.email, password: 'Start2027x' })).status, 201);
});

test('go live: the list of a fresh organisation shows what is left, and each line follows the data', async () => {
  delete process.env.DH_BACKUP_HOUR;
  const login = await call('POST', '/api/auth/login', { email: answers().admin.email, password: 'Start2027x' }), cookie = login.cookie;
  const list = async () => { const r = await call('GET', '/api/go-live', undefined, cookie); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
  const by = (d: any) => Object.fromEntries(d.items.map((i: any) => [i.key, i.done]));
  let d = await list(), s = by(d);
  assert.equal(d.ready, false);
  assert.deepEqual({ profile: s.profile, branches: s.branches, visit_types: s.visit_types, templates: s.templates, treasury: s.treasury, no_sample: s.no_sample, logo: s.logo },
    { profile: true, branches: true, visit_types: true, templates: true, treasury: true, no_sample: true, logo: null }, 'what set up already made');
  assert.deepEqual({ users: s.users, it_2fa: s.it_2fa, prices: s.prices, doctor: s.doctor, rooms: s.rooms, backups: s.backups, email: s.email },
    { users: false, it_2fa: false, prices: false, doctor: false, rooms: false, backups: false, email: false }, 'what is left for the clinic');
  assert.ok(d.items.every((i: any) => i.link === '' || /^\/(settings\?tab=|account$|crm$)/.test(i.link)), 'every link opens a page of the app');
  const orgId = login.data.org_id ?? (await call('GET', '/api/me', undefined, cookie)).data.org.id, q = (sql: string, p: any[] = []) => DB.tx({ orgId }, (x: any) => x(sql, p));
  await q('update procedures set price = 250');
  const branch = (await q('select id from branches'))[0].id; await q("insert into rooms(org_id, branch_id, name) values ($1, $2, 'Room 1')", [orgId, branch]);
  await q("insert into audit_log(org_id, action, entity, entity_id, summary) values ($1, 'test', 'messaging_settings', $2, 'email test sent')", [orgId, orgId]);
  process.env.DH_BACKUP_HOUR = '2';
  s = by(await list()); assert.deepEqual([s.prices, s.rooms, s.email, s.backups], [true, true, true, true]);
  delete process.env.DH_BACKUP_HOUR;
});

test('set up: org:create adds another organisation of any type to a server that has one, with that type\'s own groups', async () => {
  await assert.rejects(S.createOrganisation(S.checkNewOrganisation(answers({ name: 'Blocked', admin: { name: 'Z', email: 'z@live.test', password: 'Start2027x' } })), { onlyIfEmpty: true }), /already set up/);
  const lab = await S.createOrganisation(S.checkNewOrganisation(answers({ type: 'dental_lab', name: 'Live Test Lab', admin: { name: 'Lab IT', email: `lab.it.${SCHEMA}@live.test`, password: 'Start2027x' } })), { onlyIfEmpty: false });
  const q = (sql: string) => DB.tx({ orgId: lab.org_id }, (x: any) => x(sql));
  assert.deepEqual((await q('select name from permission_groups')).map((g: any) => g.name).sort(), Object.keys(LAB.labGroups()).sort());
  assert.equal((await q('select count(*)::int as n from visit_types'))[0].n, 0, 'a lab books no patients'); assert.equal((await q('select count(*)::int as n from procedures'))[0].n, 0);
  assert.equal((await q('select count(*)::int as n from treasuries'))[0].n, 3);
  // the same email cannot be used twice
  await assert.rejects(S.createOrganisation(S.checkNewOrganisation(answers({ name: 'Dup', admin: { name: 'Lab IT', email: `lab.it.${SCHEMA}@live.test`, password: 'Start2027x' } })), { onlyIfEmpty: false }), /already exists/);
  // the command itself, reading the answers from a file
  const file = path.join(os.tmpdir(), `org-${SCHEMA}.json`); fs.writeFileSync(file, JSON.stringify(answers({ type: 'radiology_centre', name: 'Live Test Centre', admin: { name: 'Centre IT', email: `centre.${SCHEMA}@live.test`, password: 'Start2027x' } })));
  const cli = path.join(__dirname, '..', 'db', 'orgcli.js'), env = { ...process.env, DH_DB_SCHEMA: SCHEMA };
  const made = spawnSync(process.execPath, [cli, 'create', file], { env, encoding: 'utf8' }); fs.rmSync(file, { force: true });
  assert.equal(made.status, 0, made.stderr + made.stdout); assert.match(made.stdout, /Made: Live Test Centre/);
  const list = spawnSync(process.execPath, [cli, 'list'], { env, encoding: 'utf8' }); assert.equal(list.status, 0, list.stderr);
  for (const n of ['Live Test Clinic', 'Live Test Lab', 'Live Test Centre']) assert.match(list.stdout, new RegExp(n));
  const bad = spawnSync(process.execPath, [cli, 'create', '/no/such/file.json'], { env, encoding: 'utf8' }); assert.notEqual(bad.status, 0);
});
