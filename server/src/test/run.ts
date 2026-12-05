/**
 * Runs the automated tests. When no DATABASE_URL is given it starts the built in database first (the same one `npm run seed` filled),
 * so the whole check is: npm install, npm run build, npm run seed, npm test. Nothing else to set.
 */
import { spawnSync } from 'child_process';
import { ensureDatabase } from '../db/embedded';

(async () => {
  const stop = await ensureDatabase();
  const r = spawnSync(process.execPath, ['--test', 'dist/test/*.test.js'], { stdio: 'inherit', env: process.env });
  if (stop) await stop();
  process.exit(r.status ?? 1);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
