import { Pool, PoolClient } from 'pg';

// Every connection works in Cairo time, so "today" means the clinic's day, not the server's.
// The pool is created on first use, after single computer mode has had the chance to start its own database.
/** DH_DB_SCHEMA puts the tables in a schema of their own (used by the set up test to start from an empty database next to the shared one). */
const schemaOption = () => { const s = process.env.DH_DB_SCHEMA ?? ''; return /^[a-z_][a-z0-9_]{0,40}$/.test(s) ? ` -c search_path=${s},public` : ''; };
let _pool: Pool | undefined, stopping = false;
/** Called when the server is stopping, so the connections that the database then closes are not reported. */
export function poolStopping() { stopping = true; }
export const pool = new Proxy({} as Pool, {
  get(_t, prop) {
    if (!_pool) {
      _pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 12, options: `-c TimeZone=Africa/Cairo${schemaOption()}` });
      // An idle connection that the database closes (a restart, or our own stop) must not bring the server down: say it once in the log and carry on.
      _pool.on('error', (e) => { if (!stopping) console.warn('A database connection was closed by the database:', e.message); });
    }
    const v = (_pool as any)[prop];
    return typeof v === 'function' ? v.bind(_pool) : v;
  },
});

export type Ctx = { orgId?: string; userId?: string };
export type Q = <T = any>(sql: string, params?: any[]) => Promise<T[]>;

/** Runs fn inside one transaction with the organisation wall switched on for that organisation only. */
export async function tx<T>(ctx: Ctx, fn: (q: Q, c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('app.org_id', $1, true), set_config('app.user_id', $2, true)", [ctx.orgId ?? '', ctx.userId ?? '']);
    const q: Q = async (sql, params) => (await c.query(sql, params)).rows;
    const out = await fn(q, c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}
