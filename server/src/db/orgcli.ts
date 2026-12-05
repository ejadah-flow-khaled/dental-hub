/**
 * Adding an organisation on a server that already has one (a group that runs several clinics, a lab or a centre on one server),
 * and listing them. Run from the Dental Hub folder:
 *   npm run org:list
 *   npm run org:create                     asks the questions in the terminal
 *   npm run org:create -- new-org.json     reads the answers from a file (the same fields as the set up screen, see docs/GO-LIVE.md)
 * The first organisation of an empty server is made in the browser (the set up screen); this command works in both cases.
 */
import * as fs from 'fs';
import * as readline from 'readline';
import { ensureDatabase } from './embedded';
import { migrate } from './migrate';
import { pool } from './db';
import { SetupError, checkNewOrganisation, createOrganisation, listOrganisations } from '../modules/setup';

async function ask(): Promise<any> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const q = (s: string, d = '') => new Promise<string>((ok) => rl.question(d ? `${s} [${d}]: ` : `${s}: `, (a) => ok(a.trim() || d)));
  const b: any = { branch: {}, admin: {} };
  b.type = await q('Kind: clinic, clinic_chain, dental_lab, faculty or radiology_centre', 'clinic');
  b.name = await q('Name in English'); b.name_ar = await q('Name in Arabic (may be empty)');
  b.currency = await q('Currency', 'EGP'); b.timezone = await q('Time zone', 'Africa/Cairo');
  b.branch.name = await q('First branch name'); b.branch.name_ar = await q('First branch name in Arabic (may be empty)');
  b.branch.code = await q('Branch short code, 3 letters (may be empty)'); b.branch.address = await q('Branch address (may be empty)'); b.branch.phone = await q('Branch phone (may be empty)');
  b.admin.name = await q('First IT user: name'); b.admin.email = await q('First IT user: email'); b.admin.password = await q('First IT user: password (8 or more, a letter and a digit)');
  b.procedures = (await q('Start with the standard procedure list, prices to fill in? yes or no', 'yes')).toLowerCase().startsWith('y');
  rl.close(); return b;
}

async function main() {
  const [cmd, file] = process.argv.slice(2);
  const stop = await ensureDatabase(); await migrate();
  try {
    if (cmd === 'list') {
      const rows = await listOrganisations();
      if (!rows.length) console.log('No organisation yet. Open the server in a browser to set it up, or run: npm run org:create');
      for (const r of rows) console.log(`${r.name}${r.name_ar ? ` (${r.name_ar})` : ''}  ·  ${r.type}  ·  ${r.users} users  ·  since ${new Date(r.created_at).toISOString().slice(0, 10)}  ·  ${r.id}`);
    } else if (cmd === 'create') {
      const answers = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : await ask();
      const made = await createOrganisation(checkNewOrganisation(answers), { onlyIfEmpty: false });
      console.log(`Made: ${answers.name}. Its first IT user logs in with ${String(answers.admin?.email).toLowerCase()}. Organisation id ${made.org_id}.`);
    } else { console.log('Use: npm run org:list, or npm run org:create [-- answers.json]'); process.exitCode = 2; }
  } catch (e: any) { console.error(e instanceof SetupError ? `Not made: ${e.message}` : e); process.exitCode = 1; }
  finally { await pool.end(); if (stop) await stop(); }
}
main();
