/**
 * Whether this server has any organisation yet. Until it has one, the guard (core/auth.ts) answers every address except the set up
 * and the health check with 503 and the code below, and the web app shows the set up screen. Once there is an organisation the answer
 * never goes back, so it is remembered and the database is not asked again.
 */
import { pool } from '../db/db';

export const SETUP_REQUIRED = 'setup_required';
export const SETUP_SENTENCE = 'This server is not set up yet. Open it in a browser on the server computer to set it up.';
const OPEN_BEFORE_SETUP = /^\/api\/(setup(\/.*)?|health)$/;

let known = false;
export async function hasOrganisation(): Promise<boolean> {
  if (known) return true;
  if ((await pool.query('select 1 from organisations limit 1')).rows.length) known = true;
  return known;
}
export function markOrganisation() { known = true; }
/** For the tests only: forget what was remembered. */
export function forgetOrganisationState() { known = false; }
/** The addresses that answer before set up: the set up itself and the health check. */
export const openBeforeSetup = (path: string) => OPEN_BEFORE_SETUP.test(path.split('?')[0]);
