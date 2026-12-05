/**
 * The six tables of the hub links are behind the organisation wall (migration 021_link_walls.sql): a link row is seen only by the two
 * organisations it joins, a link code only by its own organisation, and the other side finds the organisation behind a code it was given
 * only through the database function hub_find_link_code, one exact code at a time.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { pool, tx } from '../db/db';
import { findLinkCode } from '../core/linkcode';

const TABLES: [string, string[]][] = [['lab_link_codes', ['org_id']], ['fac_link_codes', ['org_id']], ['rad_link_codes', ['org_id']], ['lab_links', ['lab_org_id', 'clinic_org_id']], ['fac_links', ['faculty_org_id', 'clinic_org_id']], ['rad_links', ['centre_org_id', 'clinic_org_id']]];
let stranger = '', smile = '', lab = '', centre = '', faculty = '', labCode = '';
const as = <T = any>(orgId: string, fn: (q: any) => Promise<T>) => tx({ orgId } as any, fn);

before(async () => {
  const orgs = (await pool.query('select id, name, type from organisations')).rows;
  smile = orgs.find((o: any) => o.name.startsWith('Smile')).id; lab = orgs.find((o: any) => o.name === 'Delta Dental Lab').id;
  centre = orgs.find((o: any) => o.type === 'radiology_centre').id; faculty = orgs.find((o: any) => o.type === 'faculty').id;
  // an organisation of this test's own, party to no link
  stranger = (await pool.query(`insert into organisations(type, name) values ('clinic', $1) returning id`, [`Link wall stranger ${Date.now()}`])).rows[0].id;
  labCode = (await as(lab, (q) => q('select code from lab_link_codes where org_id = $1', [lab])))[0].code;
});
after(async () => { await pool.query('delete from organisations where id = $1', [stranger]).catch(() => undefined); await pool.end(); });

test('link wall: the six tables have row level security switched on and forced', async () => {
  const rows = (await pool.query(`select relname, relrowsecurity, relforcerowsecurity from pg_class where relname = any($1)`, [TABLES.map(([t]) => t)])).rows;
  assert.equal(rows.length, 6); for (const r of rows) assert.ok(r.relrowsecurity && r.relforcerowsecurity, r.relname);
});

test('link wall: an organisation that is party to no link sees nothing in the six tables, and with no organisation set nothing is seen at all', async () => {
  for (const [t] of TABLES) {
    assert.equal((await as(stranger, (q) => q(`select 1 from ${t}`))).length, 0, `${t} as a stranger`);
    assert.equal((await pool.query(`select 1 from ${t}`)).rows.length, 0, `${t} with no organisation set`);
  }
});

test('link wall: each party sees only the links it is party to, and only its own code', async () => {
  for (const [org, name] of [[smile, 'clinic'], [lab, 'lab'], [centre, 'centre'], [faculty, 'faculty']] as const) {
    for (const [t, cols] of TABLES) {
      const rows = await as(org, (q) => q(`select ${cols.join(', ')} from ${t}`));
      for (const r of rows) assert.ok(cols.some((c) => r[c] === org), `${name} sees only its own rows in ${t}`);
    }
  }
  assert.equal((await as(lab, (q) => q('select code from lab_link_codes'))).length, 1, 'the lab sees its own code');
  assert.equal((await as(smile, (q) => q('select code from lab_link_codes'))).length, 0, 'a clinic sees no lab code');
  assert.equal((await as(centre, (q) => q('select code from lab_link_codes'))).length, 0, 'a centre sees no lab code');
  // a stranger cannot write a link between two others, nor a code for another organisation
  await assert.rejects(as(stranger, (q) => q('insert into lab_links(lab_org_id, clinic_org_id, associate_id, clinic_name, lab_name) values ($1,$2,$3,$4,$5)', [lab, smile, stranger, 'x', 'y'])), /row-level security/);
  await assert.rejects(as(stranger, (q) => q('insert into lab_link_codes(org_id, code) values ($1, $2)', [lab, 'ZZZZ-ZZZZ'])), /row-level security/);
});

test('link wall: the lookup function finds one exact code and returns only the id, the name and the type; near misses and patterns find nothing', async () => {
  const exact = await as(stranger, (q) => q('select * from hub_find_link_code($1, $2)', ['lab', labCode]));
  assert.equal(exact.length, 1); assert.deepEqual(Object.keys(exact[0]).sort(), ['name', 'org_id', 'type']); assert.equal(exact[0].org_id, lab); assert.equal(exact[0].name, 'Delta Dental Lab'); assert.equal(exact[0].type, 'dental_lab');
  // the same code typed in small letters or without the dash is the same code
  assert.equal((await as(stranger, (q) => q('select * from hub_find_link_code($1, $2)', ['lab', labCode.toLowerCase().replace('-', '')]))).length, 1);
  const flip = (c: string) => c.slice(0, -1) + (c.endsWith('A') ? 'B' : 'A');
  for (const tried of [flip(labCode), labCode.slice(0, 7), labCode + 'A', '%', '%%%%-%%%%', '', '________', `${labCode.slice(0, 4)}%`])
    assert.equal((await as(stranger, (q) => q('select * from hub_find_link_code($1, $2)', ['lab', tried]))).length, 0, `nothing for ${JSON.stringify(tried)}`);
  assert.equal((await as(stranger, (q) => q('select * from hub_find_link_code($1, $2)', ['radiology', labCode]))).length, 0, 'a lab code is not a centre code');
  assert.equal((await as(stranger, (q) => q('select * from hub_find_link_code($1, $2)', ['anything', labCode]))).length, 0, 'only the three kinds');
  // after the function the table is closed again in the same transaction, so it cannot be used to read the codes table
  const after = await as(stranger, async (q) => { await q('select * from hub_find_link_code($1, $2)', ['lab', labCode]); return { left: (await q(`select current_setting('app.code_lookup', true) as v`))[0].v, rows: (await q('select code from lab_link_codes')).length }; });
  assert.equal(after.left, ''); assert.equal(after.rows, 0);
  // and a pattern put in the setting by hand lists nothing: only a whole, exact code shows its one row
  assert.equal((await as(stranger, async (q) => { await q(`select set_config('app.code_lookup', '%', true)`); return q('select code from lab_link_codes'); })).length, 0);
  // the function is not open to every role of the database, only to the application's own
  const grants = (await pool.query(`select grantee from information_schema.routine_privileges where routine_name = 'hub_find_link_code'`)).rows.map((r: any) => r.grantee);
  assert.ok(!grants.includes('PUBLIC'), 'not granted to PUBLIC');
});

test('link wall: wrong codes are counted per organisation and refused after ten in ten minutes', async () => {
  const misses = await as(stranger, async (q) => { let n = 0; for (let i = 0; i < 10; i++) { if (!(await findLinkCode(q, stranger, 'lab', `QQQQ-QQ${String(i).padStart(2, 'Q')}`))) n++; } return n; });
  assert.equal(misses, 10);
  await assert.rejects(as(stranger, (q) => findLinkCode(q, stranger, 'lab', labCode)), /Too many wrong link codes/);
  assert.ok(await as(smile, (q) => findLinkCode(q, smile, 'lab', labCode)), 'another organisation is not held back');
});
