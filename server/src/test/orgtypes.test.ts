/**
 * Every part of the app belongs to some organisation types (server/src/core/orgtypes.ts). These tests are driven by that one list:
 * they read every route Nest knows and every generic list, so a route or a list without a decision fails here, and they call every route
 * from an organisation of every type that may NOT use it and expect the answer 403 with the code wrong_organisation_type.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
process.env.DATABASE_URL ||= 'postgres://dh_app:dh_app@localhost:5432/dental_hub';
import { createApp } from '../main';
import { pool } from '../db/db';
import { AppModule } from '../app.module';
import { RESOURCES } from '../modules/resources';
import { MENU_RULES, ORG_TYPES, OrgType, ROUTE_RULES, TAB_RULES, allowedTypes, declaredRoute, menuFor, resourceRule } from '../core/orgtypes';

/** The IT login of one sample organisation of each type. */
const IT: Record<OrgType, string> = { clinic_chain: 'it@smilepoint.test', clinic: 'it@deltadental.test', dental_lab: 'it@deltalab.test', faculty: 'it@nilefaculty.test', radiology_centre: 'it@nilescan.test' };
const ROOT = path.resolve(__dirname, '../../..'), ID = '00000000-0000-4000-8000-000000000000';
let app: any, base = '';
const jar: Record<string, string> = {};
async function call(who: string, method: string, url: string) {
  if (!jar[who]) { const r = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); assert.equal(r.status, 201, `login of ${who}`); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; }
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie: jar[who] }, body: method === 'GET' ? undefined : '{}' });
  const txt = await r.text(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
  return { status: r.status, data };
}
type Route = { method: string; path: string; isPublic: boolean };
function routes(): Route[] {
  const out: Route[] = [];
  for (const C of Reflect.getMetadata('controllers', AppModule) as any[]) for (const k of Object.getOwnPropertyNames(C.prototype)) {
    const h = C.prototype[k]; if (k === 'constructor' || typeof h !== 'function' || Reflect.getMetadata('path', h) === undefined) continue;
    const [method, p] = declaredRoute(C, h); out.push({ method, path: p, isPublic: !!(Reflect.getMetadata('public', h) || Reflect.getMetadata('public', C)) });
  }
  return out;
}
const fill = (p: string, res?: string) => p.replace(':res', res ?? 'x').replace(/:[a-zA-Z]+/g, ID);

before(async () => { app = await createApp(); await app.listen(0); base = `http://127.0.0.1:${app.getHttpServer().address().port}`; });
after(async () => { await app.close(); await pool.end(); });

test('org types: every route and every list has a decision, and every menu page of the web app is in the list', () => {
  const all = routes(); assert.ok(all.length > 300, `found ${all.length} routes`);
  const missing = all.filter((r) => !r.isPublic && !/^\/api\/r\/:res/.test(r.path) && !allowedTypes(r.method, r.path)).map((r) => `${r.method} ${r.path}`);
  assert.deepEqual(missing, [], 'add a rule to ROUTE_RULES in server/src/core/orgtypes.ts');
  const lists = Object.keys(RESOURCES).filter((k) => !resourceRule(k)); assert.deepEqual(lists, [], 'add the list to RESOURCE_RULES');
  // every rule is used by at least one route, so the list holds no dead lines
  const unused = ROUTE_RULES.filter((rule) => !all.some((r) => !r.isPublic && (!rule.m || rule.m === r.method) && rule.p.test(r.path))).map((r) => String(r.p)); assert.deepEqual(unused, []);
  // the web app's menu has exactly the pages of the list, and the pages with type dependent tabs exist
  const app = fs.readFileSync(path.join(ROOT, 'web/src/App.tsx'), 'utf8'), menu = [...app.matchAll(/\{ to: '([^']+)', label:/g)].map((m) => m[1]);
  assert.deepEqual([...menu].sort(), Object.keys(MENU_RULES).sort(), 'web/src/App.tsx MENU and MENU_RULES name the same pages');
  for (const page of Object.keys(TAB_RULES)) assert.ok(['radiology', 'associates', 'analytics', 'settings', 'outreach'].includes(page), page);
  // what each type is shown, as the web app reads it
  assert.deepEqual(menuFor('dental_lab').menu.sort(), ['/analytics', '/associates', '/inventory', '/labprod', '/logs', '/settings']);
  assert.ok(!menuFor('clinic').menu.includes('/faculty') && !menuFor('clinic').menu.includes('/labprod') && menuFor('clinic').menu.includes('/radiology'));
  assert.deepEqual(menuFor('clinic_chain').tabs.radiology, ['Reports', 'Report templates', 'Sent to a centre'], 'a clinic writes its own reports and sends referrals');
  // the faculty has its teaching screens and, since the seventh round, lab orders to a linked lab, the CRM and the portal; insurance claims stay with clinics
  assert.ok(menuFor('faculty').menu.includes('/faculty') && !menuFor('radiology_centre').menu.includes('/faculty'));
  for (const p of ['/lab', '/crm', '/outreach']) { assert.ok(menuFor('faculty').menu.includes(p), p); assert.ok(!menuFor('dental_lab').menu.includes(p) && !menuFor('radiology_centre').menu.includes(p), p); }
  assert.deepEqual(menuFor('faculty').tabs.outreach, [], 'no insurance claims in a faculty'); assert.ok(menuFor('faculty').tabs.associates.includes('Labs'));
});

test('org types: every route answers wrong_organisation_type to every type it is not open to, and lets the right type through', async () => {
  const wrong: string[] = [], blocked: string[] = [];
  for (const r of routes()) {
    if (r.isPublic || /^\/api\/r\/:res/.test(r.path)) continue;
    const open = allowedTypes(r.method, r.path)!;
    for (const t of ORG_TYPES) {
      if (open.includes(t)) continue;
      const a = await call(IT[t], r.method, fill(r.path));
      if (a.status !== 403 || a.data?.code !== 'wrong_organisation_type') wrong.push(`${r.method} ${r.path} as ${t}: ${a.status} ${JSON.stringify(a.data).slice(0, 80)}`);
    }
    // the right type is let through the type check (a read only route is called; writes are checked by the rule itself above)
    if (r.method === 'GET' && open.length && !/export\.csv|\/files\/|\/photos\//.test(r.path)) {
      const a = await call(IT[open[0]], r.method, fill(r.path)); if (a.data?.code === 'wrong_organisation_type') blocked.push(`${r.path} as ${open[0]}`);
    }
  }
  assert.deepEqual(wrong, []); assert.deepEqual(blocked, []);
});

test('org types: every generic list answers wrong_organisation_type to the wrong types and opens to the right ones', async () => {
  const wrong: string[] = [];
  for (const res of Object.keys(RESOURCES)) {
    const open = resourceRule(res)!.types;
    for (const t of ORG_TYPES) {
      const a = await call(IT[t], 'GET', `/api/r/${res}?pageSize=1`), isWrong = a.status === 403 && a.data?.code === 'wrong_organisation_type';
      if (open.includes(t) === isWrong) wrong.push(`${res} as ${t}: ${a.status} ${a.data?.code ?? ''}`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.equal((await call(IT.clinic_chain, 'GET', '/api/r/no-such-list')).status, 404, 'a list that does not exist is still a plain not found');
  // the sentence says where the part belongs, and the web app reads the list for its menu
  const r = await call(IT.clinic_chain, 'GET', '/api/labprod/stats'); assert.match(r.data.message, /for a dental lab/); assert.match(r.data.message, /clinic chain/);
  const m = await call(IT.dental_lab, 'GET', '/api/org-types'); assert.equal(m.status, 200); assert.equal(m.data.type, 'dental_lab'); assert.ok(m.data.menu.includes('/labprod') && !m.data.menu.includes('/patients'));
  assert.deepEqual(m.data.tabs.analytics, ['hub']); assert.ok(m.data.named.settings.includes('Procedures and prices'));
});
