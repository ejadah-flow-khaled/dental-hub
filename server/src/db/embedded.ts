/**
 * Single computer mode: when no DATABASE_URL is given, the server starts its own PostgreSQL from the
 * embedded-postgres package and keeps the data in ./data. Nothing else has to be installed on the computer.
 */
import * as fs from 'fs';
import * as path from 'path';

/**
 * Windows: the embedded database package calls chmod on its own postgres.exe before every start, to mark it executable.
 * When the program sits in Program Files, the account that runs the service (Local Service) may read and run that file
 * but may not change its permissions, so the call fails with EPERM and the server dies before the database is up. That
 * is exactly what stopped the one click install on Windows. Windows has no execute bit to set, so the call means
 * nothing there: let a refused chmod pass instead of stopping the app.
 */
function letChmodFailQuietlyOnWindows(): void {
  if (process.platform !== 'win32') return;
  const p = require('fs/promises') as { chmod: (f: string, m: number) => Promise<void>; __dhQuietChmod?: boolean };
  if (p.__dhQuietChmod) return;
  const original = p.chmod.bind(p);
  p.chmod = async (file: string, mode: number) => {
    try { await original(file, mode); } catch (e: any) { if (!e || (e.code !== 'EPERM' && e.code !== 'EACCES')) throw e; }
  };
  p.__dhQuietChmod = true;
}

export async function ensureDatabase(): Promise<(() => Promise<void>) | null> {
  if (process.env.DATABASE_URL) return null;
  letChmodFailQuietlyOnWindows();
  const dir = path.resolve(process.env.DH_DATA_DIR || path.join(process.cwd(), 'data', 'pg'));
  const port = Number(process.env.DH_PG_PORT || 54329);
  const EmbeddedPostgres = (await import('embedded-postgres')).default;
  // Text must be stored as UTF8, otherwise Arabic names are cut by bytes instead of letters. The locale names differ between systems, so several are tried in order.
  const LOCALES: string[][] = [['--encoding=UTF8', '--locale=C.utf8'], ['--encoding=UTF8', '--locale=C.UTF-8'], ['--encoding=UTF8', '--locale-provider=icu', '--icu-locale=und', '--locale=C'], ['--encoding=UTF8', '--no-locale']];
  // PostgreSQL writes the reason it refuses to start to stderr, and the library hides it unless we listen.
  // Keeping the last lines means a failed start reports something a person can act on instead of "undefined".
  const said: string[] = [];
  const note = (m: unknown) => { const line = String(m ?? '').trim(); if (line) { said.push(line); if (said.length > 40) said.shift(); } };
  const make = (flags: string[]) => new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'dh_local_admin', port, persistent: true, initdbFlags: flags, onLog: (m: string) => { note(m); if (process.env.DH_PG_DEBUG === '1') console.error(`[postgres] ${String(m).trim()}`); }, onError: (e: unknown) => { note(e); console.error('[postgres] error', e); } });
  const fresh = !fs.existsSync(path.join(dir, 'PG_VERSION'));
  let pg = make(LOCALES[0]);
  if (fresh) {
    let made = false, last: any;
    for (const flags of LOCALES) {
      try { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); pg = make(flags); await pg.initialise(); console.log(`Built in database created with: ${flags.join(' ')}`); made = true; break; } catch (e) { last = e; }
    }
    if (!made) throw new Error(`The built in database could not be created with UTF8 text: ${last?.message ?? last}`);
  }
  try {
    await pg.start();
  } catch (e: any) {
    throw new Error(`The built in database did not start. PostgreSQL said: ${said.slice(-12).join(' | ') || (e && e.message) || '(it printed nothing)'}`);
  }
  const c = pg.getPgClient(); await c.connect();
  if (fresh) {
    // The application logs in as a normal user, never as the database owner, so the organisation wall always applies.
    await c.query("create role dh_app login password 'dh_app'");
    await c.query("create database dental_hub owner dh_app encoding 'UTF8' template template0");
  }
  const enc = (await c.query("select pg_encoding_to_char(encoding) as e from pg_database where datname = 'dental_hub'")).rows[0]?.e; await c.end();
  if (enc !== 'UTF8') { await pg.stop(); throw new Error(`The data folder ${dir} was created by an older version with the text encoding ${enc}, which breaks Arabic text. It holds sample data only: delete that folder and run "npm run seed" again.`); }
  process.env.DATABASE_URL = `postgres://dh_app:dh_app@127.0.0.1:${port}/dental_hub`;
  return () => pg.stop();
}
