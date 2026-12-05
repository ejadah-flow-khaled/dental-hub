/**
 * A clinic of its own for a test file. Tests of the automatic messages and of the inbox switch messaging settings on and move the clock,
 * so they must not share a clinic with the other test files, which run at the same time on the same database.
 * Everything is invented: the clinic, its three users (IT, reception, viewer) and its patients.
 */
import assert from 'node:assert/strict';
import { pool, tx } from '../db/db';
import { hashPassword } from '../core/auth';
import { ALL_KEYS } from '../core/permissions';

export type OwnClinic = { orgId: string; branch: string; it: string; reception: string; viewer: string; itId: string; receptionId: string; stamp: string;
  api: (who: string | null, method: string, path: string, body?: any) => Promise<{ status: number; data: any; txt: string }>;
  sql: <T = any>(fn: (q: any) => Promise<T>) => Promise<T>;
  patient: (over?: { name?: string; email?: string | null; phone?: string | null; birth?: string }) => Promise<{ id: string; email: string | null; name: string }>;
  appointment: (patientId: string, startsAt: Date, status?: string, minutes?: number) => Promise<string> };

export async function makeClinic(label: string, base: () => string): Promise<OwnClinic> {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`, domain = `${label}-${stamp}.test`;
  const { rows: [org] } = await pool.query(`insert into organisations(type, name, name_ar) values ('clinic', $1, $2) returning id`, [`${label} test clinic ${stamp}`, `عيادة اختبار ${stamp}`]);
  const orgId: string = org.id, sql = <T = any>(fn: (q: any) => Promise<T>) => tx({ orgId } as any, fn), pw = hashPassword('Demo@2026');
  const made = await sql(async (q) => {
    const [b] = await q(`insert into branches(org_id, name, name_ar, code) values ($1, 'Main', 'الرئيسي', 'M') returning id`, [orgId]);
    const group = async (name: string, perms: string[]) => (await q('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [orgId, name, perms]))[0].id as string;
    const gIt = await group('IT', ALL_KEYS), gRec = await group('Reception', ['patients.view', 'patients.create', 'patients.edit', 'messages.send', 'calendar.view', 'crm.view']), gView = await group('Viewer', ['patients.view', 'calendar.view']);
    const user = async (u: string, name: string, g: string) => { const [x] = await q('insert into users(email, name, password_hash) values ($1,$2,$3) returning id', [`${u}@${domain}`, name, pw]); await q('insert into memberships(org_id, user_id, group_ids) values ($1,$2,$3)', [orgId, x.id, [g]]); return x.id as string; };
    return { branch: b.id as string, itId: await user('it', 'Test IT', gIt), receptionId: await user('reception', 'Test Reception', gRec), viewerId: await user('viewer', 'Test Viewer', gView) };
  });
  const jar: Record<string, string> = {};
  const api: OwnClinic['api'] = async (who, method, path, body) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (who) { if (!jar[who]) { const r = await fetch(`${base()}/api/auth/login`, { method: 'POST', headers, body: JSON.stringify({ email: who, password: 'Demo@2026' }) }); assert.equal(r.status, 201, `login of ${who}`); jar[who] = r.headers.get('set-cookie')!.split(';')[0]; } headers.cookie = jar[who]; }
    const r = await fetch(base() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const txt = Buffer.from(await r.arrayBuffer()).toString(); let data: any = txt; try { data = JSON.parse(txt); } catch { /* not JSON */ }
    return { status: r.status, data, txt };
  };
  let seq = 0;
  const patient: OwnClinic['patient'] = async (over = {}) => {
    const n = ++seq, name = over.name ?? `سلمى اختبار ${stamp.slice(-6)}-${n}`, email = over.email === null ? null : over.email ?? `p${n}-${stamp}@patients.test`, phone = over.phone === null ? null : over.phone ?? `+2011${String(Number(stamp.slice(-8)) + n * 7919).slice(-8)}`;
    const id = await sql(async (q) => {
      const [pe] = await q('insert into persons(full_name, phone, birth_date) values ($1,$2,$3) returning id', [name, phone, over.birth ?? null]);
      const [fno] = await q('select coalesce(max(file_no), 0) + 1 as n from patients'); const [p] = await q('insert into patients(org_id, branch_id, person_id, file_no, email) values ($1,$2,$3,$4,$5) returning id', [orgId, made.branch, pe.id, fno.n, email]); return p.id as string;
    });
    return { id, email, name };
  };
  const appointment: OwnClinic['appointment'] = (patientId, startsAt, status = 'open', minutes = 30) =>
    sql(async (q) => (await q('insert into appointments(org_id, branch_id, patient_id, starts_at, ends_at, status) values ($1,$2,$3,$4,$5,$6) returning id', [orgId, made.branch, patientId, startsAt, new Date(startsAt.getTime() + minutes * 60000), status]))[0].id as string);
  return { orgId, branch: made.branch, it: `it@${domain}`, reception: `reception@${domain}`, viewer: `viewer@${domain}`, itId: made.itId, receptionId: made.receptionId, stamp, api, sql, patient, appointment };
}
