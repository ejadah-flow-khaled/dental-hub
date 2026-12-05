/**
 * Backups without any outside program, so they work the same on Windows, Mac and Linux, with the built in database or your own PostgreSQL.
 *   npm run backup          one dated folder in ./backups: the whole database (db.jsonl.gz), a list of what it holds (manifest.json), and the uploaded files. Keeps the last 14.
 *   npm run backup:check    reads the newest backup back into a scratch area of the database, compares every table (row count and a checksum) with the backup's own list
 *                           and with the live tables, prints PASS or FAIL, and removes the scratch area.
 *   npm run restore -- <folder>   loads a backup into an EMPTY database (after its tables were created). For recovery after a loss.
 * The database user of the app reads each clinic through the wall between organisations, one organisation at a time.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import * as readline from 'readline';
import { Client } from 'pg';
import { ensureDatabase } from './embedded';

export const BACKUP_DIR = path.resolve(process.env.DH_BACKUP_DIR || path.join(__dirname, '..', '..', '..', 'backups'));
const FILES_DIR = path.resolve(process.env.DH_FILES_DIR || path.join(__dirname, '..', '..', 'data', 'files'));
const KEEP = 14, SCRATCH = 'dh_backup_check', CHUNK = 2000;
const id = (s: string) => `"${s.replace(/"/g, '""')}"`;
type Table = { name: string; rls: boolean; cols: string[] };
type Count = { rows: number; sum: string };
const SUM = `coalesce(sum(('x' || substr(md5(row_to_json(t)::text), 1, 15))::bit(60)::bigint), 0)::text`;   // a checksum that does not depend on the order of rows

async function connect(): Promise<Client> { const c = new Client({ connectionString: process.env.DATABASE_URL, options: '-c TimeZone=Africa/Cairo' }); await c.connect(); return c; }
async function tables(c: Client, only?: string[]): Promise<Table[]> {
  const t = (await c.query(`select c.relname as name, c.relrowsecurity as rls, (select array_agg(a.attname::text order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = '') as cols
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' order by c.relname`)).rows as Table[];
  return only?.length ? t.filter((x) => only.includes(x.name)) : t;
}
const orgs = async (c: Client) => (await c.query('select id from organisations order by created_at, id')).rows.map((r) => r.id as string);
/** Rows of the live tables as the app user sees them: every organisation in turn for fenced tables. */
async function liveCounts(c: Client, ts: Table[]): Promise<Record<string, Count>> {
  const out: Record<string, Count> = {}, os = await orgs(c);
  for (const t of ts) { let rows = 0, sum = 0n;
    for (const o of t.rls ? os : [null]) { await c.query("select set_config('app.org_id', $1, false)", [o ?? '']); const [r] = (await c.query(`select count(*)::int as n, ${SUM} as s from public.${id(t.name)} t`)).rows; rows += r.n; sum += BigInt(r.s); }
    out[t.name] = { rows, sum: sum.toString() }; }
  await c.query("select set_config('app.org_id', '', false)"); return out;
}

export async function backup(opts: { tables?: string[]; files?: boolean; quiet?: boolean } = {}): Promise<{ dir: string; rows: number; tables: number; seconds: number; bytes: number }> {
  const started = Date.now(), c = await connect(), stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19), dir = path.join(BACKUP_DIR, stamp), tmp = `${dir}.partial`;
  fs.mkdirSync(tmp, { recursive: true });
  try {
    await c.query('begin isolation level repeatable read read only');   // one moment in time for the whole backup
    const ts = await tables(c, opts.tables), os = await orgs(c), gz = zlib.createGzip({ level: 6 }), file = fs.createWriteStream(path.join(tmp, 'db.jsonl.gz')), done = new Promise<void>((ok, bad) => { file.on('finish', () => ok()); file.on('error', bad); gz.on('error', bad); });
    gz.pipe(file); const manifest: Record<string, Count> = {}; let total = 0;
    const write = (s: string) => new Promise<void>((ok) => (gz.write(s) ? ok() : gz.once('drain', () => ok())));
    for (const t of ts) { let rows = 0, sum = 0n;
      for (const o of t.rls ? os : [null]) {
        await c.query("select set_config('app.org_id', $1, true)", [o ?? '']);
        sum += BigInt((await c.query(`select ${SUM} as s from public.${id(t.name)} t`)).rows[0].s);
        await c.query(`declare dh_cur no scroll cursor for select row_to_json(t)::text as j from public.${id(t.name)} t`);
        for (;;) { const r = (await c.query(`fetch ${CHUNK} from dh_cur`)).rows; if (!r.length) break; rows += r.length; await write(`{"t":${JSON.stringify(t.name)},"o":${JSON.stringify(o)},"rows":[${r.map((x) => x.j).join(',')}]}\n`); }
        await c.query('close dh_cur');
      }
      manifest[t.name] = { rows, sum: sum.toString() }; total += rows; }
    await c.query('commit'); gz.end(); await done;
    let fileCount = 0; if (opts.files !== false && fs.existsSync(FILES_DIR)) { fs.cpSync(FILES_DIR, path.join(tmp, 'files'), { recursive: true }); fileCount = fs.readdirSync(path.join(tmp, 'files'), { recursive: true }).length; }
    fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify({ made_at: new Date().toISOString(), tables: manifest, rows: total, uploaded_files: fileCount, partial: !!opts.tables?.length }, null, 1));
    fs.renameSync(tmp, dir);
    // keep the newest 14, remove older ones
    const all = fs.readdirSync(BACKUP_DIR).filter((d) => /^\d{4}-\d{2}-\d{2}T/.test(d) && !d.endsWith('.partial')).sort(); for (const old of all.slice(0, Math.max(0, all.length - KEEP))) fs.rmSync(path.join(BACKUP_DIR, old), { recursive: true, force: true });
    const bytes = fs.statSync(path.join(dir, 'db.jsonl.gz')).size, seconds = Math.round((Date.now() - started) / 100) / 10;
    if (!opts.quiet) console.log(`Backup written: ${dir}\n${ts.length} tables, ${total.toLocaleString('en')} rows, ${fileCount} uploaded files, ${(bytes / 1048576).toFixed(1)} MB, ${seconds} seconds`);
    return { dir, rows: total, tables: ts.length, seconds, bytes };
  } catch (e) { await c.query('rollback').catch(() => undefined); fs.rmSync(tmp, { recursive: true, force: true }); throw e; } finally { await c.end(); }
}
export const newest = () => { const all = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR).filter((d) => /^\d{4}-\d{2}-\d{2}T/.test(d) && !d.endsWith('.partial')).sort() : []; return all.length ? path.join(BACKUP_DIR, all[all.length - 1]) : null; };

/** Reads the backup file line by line and puts the rows into the tables of one schema. */
async function load(c: Client, dir: string, schema: string, fenced: boolean, colsOf: Record<string, string[]>) {
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, 'db.jsonl.gz')).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) { if (!line) continue; const cut = line.indexOf(',"rows":['), head = JSON.parse(line.slice(0, cut) + '}') as { t: string; o: string | null }, rows = line.slice(cut + 8, -1), cols = colsOf[head.t]; if (!cols) continue;
    if (fenced) await c.query("select set_config('app.org_id', $1, false)", [head.o ?? '']);
    const list = cols.map(id).join(', '); await c.query(`insert into ${id(schema)}.${id(head.t)} (${list}) overriding system value select ${list} from json_populate_recordset(null::${id(schema)}.${id(head.t)}, $1::json)`, [rows]); }
}
/** Restores the newest backup into a scratch area, compares it with the backup's own list and with the live tables, then removes the scratch area. */
export async function check(opts: { quiet?: boolean; dir?: string } = {}): Promise<{ pass: boolean; restored_matches_backup: boolean; live_matches_backup: boolean; tables: number; rows: number; problems: string[]; dir: string }> {
  const dir = opts.dir ?? newest(); if (!dir) throw new Error('There is no backup yet. Run: npm run backup');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')), c = await connect(), problems: string[] = [];
  try {
    const ts = (await tables(c)).filter((t) => manifest.tables[t.name]);
    await c.query(`drop schema if exists ${SCRATCH} cascade`); await c.query(`create schema ${SCRATCH}`);
    for (const t of ts) await c.query(`create table ${SCRATCH}.${id(t.name)} (like public.${id(t.name)} including defaults including generated including identity)`);
    await load(c, dir, SCRATCH, false, Object.fromEntries(ts.map((t) => [t.name, t.cols])));
    let rows = 0;
    for (const t of ts) { const [r] = (await c.query(`select count(*)::int as n, ${SUM} as s from ${SCRATCH}.${id(t.name)} t`)).rows, want = manifest.tables[t.name] as Count; rows += r.n;
      if (r.n !== want.rows) problems.push(`${t.name}: the backup lists ${want.rows} rows, ${r.n} came back`); else if (r.s !== want.sum) problems.push(`${t.name}: the rows came back with different content`); }
    const missing = Object.keys(manifest.tables).filter((n) => !ts.some((t) => t.name === n)); for (const n of missing) problems.push(`${n}: this table is in the backup but not in the database`);
    const live = await liveCounts(c, ts), changed = ts.filter((t) => live[t.name].rows !== manifest.tables[t.name].rows || live[t.name].sum !== manifest.tables[t.name].sum).map((t) => t.name);
    const out = { pass: !problems.length, restored_matches_backup: !problems.length, live_matches_backup: !changed.length, tables: ts.length, rows, problems, dir };
    // the result stays next to the backup it checked, so the go live list can show that a recent backup was really read back
    try { fs.writeFileSync(path.join(dir, 'check.json'), JSON.stringify({ checked_at: new Date().toISOString(), pass: out.pass, tables: out.tables, rows, problems }, null, 1)); } catch { /* a read only backup folder: the check still answers */ }
    if (!opts.quiet) { console.log(`Backup checked: ${dir}`); console.log(out.pass ? `PASS: all ${ts.length} tables came back complete (${rows.toLocaleString('en')} rows, row counts and checksums match the backup)` : `FAIL:\n  ${problems.join('\n  ')}`);
      console.log(changed.length ? `Note: ${changed.length} live tables changed since this backup was made (${changed.slice(0, 8).join(', ')}${changed.length > 8 ? ', ...' : ''}). That is normal on a database in use.` : 'The live tables are identical to this backup.'); }
    return out;
  } finally { await c.query(`drop schema if exists ${SCRATCH} cascade`).catch(() => undefined); await c.end(); }
}
/** Recovery: loads a backup into an empty database whose tables already exist (run "npm run migrate" on it first). Links between tables are taken off while loading and put back after, which also proves they all still hold. */
export async function restore(dir: string, opts: { quiet?: boolean } = {}): Promise<{ rows: number; tables: number }> {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')), c = await connect();
  try {
    const ts = (await tables(c)).filter((t) => manifest.tables[t.name] && t.name !== 'schema_migrations');
    for (const t of ts) { const os = t.rls ? await orgs(c).catch(() => []) : [null]; void os; const n = (await c.query(`select count(*)::int as n from public.${id(t.name)}`)).rows[0].n; if (n) throw new Error(`The table ${t.name} is not empty. A backup is restored only into an empty database.`); }
    const fks = (await c.query(`select conrelid::regclass::text as tbl, conname, pg_get_constraintdef(oid) as def from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`)).rows;
    await c.query('begin');
    for (const f of fks) await c.query(`alter table ${f.tbl} drop constraint ${id(f.conname)}`);
    await load(c, dir, 'public', true, Object.fromEntries(ts.map((t) => [t.name, t.cols])));
    await c.query("select set_config('app.org_id', '', false)");
    for (const f of fks) await c.query(`alter table ${f.tbl} add constraint ${id(f.conname)} ${f.def}`);
    // counters (for example the audit log number) continue after the highest restored value; fenced tables are read one organisation at a time
    const os = await orgs(c), fencedSet = new Set(ts.filter((t) => t.rls).map((t) => t.name));
    for (const q of (await c.query(`select k.relname as name, a.attrelid::regclass::text as tbl, a.attname as col, pg_get_serial_sequence(a.attrelid::regclass::text, a.attname) as seq from pg_attribute a join pg_class k on k.oid = a.attrelid join pg_namespace n on n.oid = k.relnamespace where n.nspname = 'public' and k.relkind = 'r' and a.attnum > 0 and not a.attisdropped and pg_get_serial_sequence(a.attrelid::regclass::text, a.attname) is not null`)).rows) {
      let max = 0; for (const o of fencedSet.has(q.name) ? os : [null]) { await c.query("select set_config('app.org_id', $1, false)", [o ?? '']); max = Math.max(max, Number((await c.query(`select coalesce(max(${id(q.col)}), 0) as m from ${q.tbl}`)).rows[0].m)); }
      await c.query('select setval($1, $2)', [q.seq, Math.max(1, max)]); }
    await c.query("select set_config('app.org_id', '', false)");
    await c.query('commit');
    if (fs.existsSync(path.join(dir, 'files'))) fs.cpSync(path.join(dir, 'files'), FILES_DIR, { recursive: true });
    if (!opts.quiet) console.log(`Restored ${manifest.rows.toLocaleString('en')} rows into ${ts.length} tables from ${dir}`);
    return { rows: manifest.rows, tables: ts.length };
  } catch (e) { await c.query('rollback').catch(() => undefined); throw e; } finally { await c.end(); }
}
/** The server can make the daily backup itself: set DH_BACKUP_HOUR (0 to 23, clinic time) and it runs once a day in that hour. */
export function scheduleDaily(log: (s: string) => void = console.log) {
  const hour = Number(process.env.DH_BACKUP_HOUR); if (process.env.DH_BACKUP_HOUR === undefined || !(hour >= 0 && hour <= 23)) return null;
  let lastDay = '';
  const tick = async () => { const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' })), day = now.toDateString(); if (now.getHours() !== hour || day === lastDay) return; lastDay = day;
    try { const b = await backup({ quiet: true }); log(`Daily backup written: ${b.dir} (${b.rows} rows, ${b.seconds} seconds)`); } catch (e: any) { log(`Daily backup FAILED: ${e.message}`); } };
  const timer = setInterval(tick, 10 * 60 * 1000); timer.unref(); void tick(); return timer;
}

if (require.main === module) {
  const [cmd, arg] = process.argv.slice(2);
  ensureDatabase().then(async (stop) => {
    let code = 0;
    try { if (cmd === 'check') code = (await check()).pass ? 0 : 1; else if (cmd === 'restore') { if (!arg) throw new Error('Give the backup folder: npm run restore -- backups/<folder>'); await restore(path.resolve(arg)); } else await backup(); }
    catch (e: any) { console.error(e.message || e); code = 1; }
    if (stop) await stop(); process.exit(code);
  });
}
