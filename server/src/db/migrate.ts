import { ensureDatabase } from './embedded';
import * as fs from 'fs';
import * as path from 'path';
import { pool } from './db';

export async function migrate() {
  await pool.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const dir = path.join(__dirname, 'migrations');
  const done = new Set((await pool.query('select name from schema_migrations')).rows.map((r) => r.name));
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await c.query('insert into schema_migrations(name) values ($1)', [f]);
      await c.query('commit');
      console.log('applied', f);
    } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
  }
}
if (require.main === module) ensureDatabase().then(async (stop) => { await migrate(); await pool.end(); if (stop) await stop(); }).catch((e) => { console.error(e); process.exit(1); });
