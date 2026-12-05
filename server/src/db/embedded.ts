/**
 * Single computer mode: when no DATABASE_URL is given, the server starts its own PostgreSQL from the
 * embedded-postgres package and keeps the data in ./data. Nothing else has to be installed on the computer.
 */
import * as fs from 'fs';
import * as path from 'path';

export async function ensureDatabase(): Promise<(() => Promise<void>) | null> {
  if (process.env.DATABASE_URL) return null;
  const dir = path.resolve(process.env.DH_DATA_DIR || path.join(process.cwd(), 'data', 'pg'));
  const port = Number(process.env.DH_PG_PORT || 54329);
  const EmbeddedPostgres = (await import('embedded-postgres')).default;
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'dh_local_admin', port, persistent: true, onLog: () => undefined, onError: () => undefined });
  const fresh = !fs.existsSync(path.join(dir, 'PG_VERSION'));
  if (fresh) { fs.mkdirSync(dir, { recursive: true }); await pg.initialise(); }
  await pg.start();
  if (fresh) {
    const c = pg.getPgClient(); await c.connect();
    // The application logs in as a normal user, never as the database owner, so the organisation wall always applies.
    await c.query("create role dh_app login password 'dh_app'");
    await c.query('create database dental_hub owner dh_app');
    await c.end();
  }
  process.env.DATABASE_URL = `postgres://dh_app:dh_app@127.0.0.1:${port}/dental_hub`;
  return () => pg.stop();
}
