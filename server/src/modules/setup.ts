/**
 * First run set up and adding an organisation.
 * On a server whose database holds no organisation (and that was not asked to load the sample data), the web app shows the set up
 * screen and the API answers only the set up addresses (the guard in core/auth.ts answers 503 to everything else).
 * Set up makes the organisation, its first branch, the default permission groups and lists of its type, and the first IT user.
 * The same function backs `npm run org:create` for a server that already has organisations.
 */
import * as crypto from 'crypto';
import { pool } from '../db/db';
import { DEFAULT_GROUPS } from '../core/permissions';
import { audit, hashPassword } from '../core/auth';
import { CONDITIONS, PROCS, VISIT_TYPES } from '../db/seed';
import { EXPENSE_CATEGORIES, TEMPLATES, TREASURY_BOXES } from '../db/seed2';
import { labGroups } from '../db/seed4_lab';
import { radiologyGroups } from '../db/seed4_rad';
import { FACULTY_GROUPS } from '../db/seed4_fac';
import type { OrgType } from '../core/orgtypes';
import { hasOrganisation, markOrganisation } from '../core/setupstate';
export { hasOrganisation } from '../core/setupstate';

// ---------- the one time set up code: printed in the server's log at start, or set by the person who runs the server
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let code = '';
export function setupCode(): string {
  if (process.env.DH_SETUP_CODE) return process.env.DH_SETUP_CODE.trim().toUpperCase();
  if (!code) { const b = crypto.randomBytes(8); code = [...b].map((x) => ALPHABET[x % ALPHABET.length]).join('').replace(/^(.{4})/, '$1-'); }
  return code;
}
/** A request from the server computer itself needs no code; one from another computer must type the code printed in the log. */
export function fromThisComputer(ip: string | undefined): boolean {
  const a = String(ip ?? '').replace(/^::ffff:/, '');
  return a === '127.0.0.1' || a === '::1' || a === 'localhost';
}
export function codeMatches(typed: unknown): boolean {
  const want = setupCode().replace(/[^A-Z0-9]/g, ''), got = String(typed ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

// ---------- what each organisation type starts with
export function groupsForType(type: OrgType): Record<string, string[]> {
  if (type === 'dental_lab') return labGroups();
  if (type === 'radiology_centre') return radiologyGroups();
  if (type === 'faculty') return FACULTY_GROUPS;
  return DEFAULT_GROUPS;
}
const keepsPatients = (t: OrgType) => t !== 'dental_lab';
const treats = (t: OrgType) => t === 'clinic' || t === 'clinic_chain' || t === 'faculty';

export type NewOrganisation = {
  type: OrgType; name: string; name_ar?: string; currency?: string; timezone?: string;
  branch: { name: string; name_ar?: string; address?: string; phone?: string; code?: string };
  admin: { name: string; name_ar?: string; email: string; password: string };
  procedures?: boolean;   // start with the standard procedure list, prices left at 0 to fill in
};

export class SetupError extends Error {}
const TYPES: OrgType[] = ['clinic', 'clinic_chain', 'dental_lab', 'faculty', 'radiology_centre'];

/** The same rule as changing a password in My account: at least 8 characters with a letter and a digit. */
export function passwordProblem(pw: string): string | null {
  return typeof pw === 'string' && pw.length >= 8 && /[A-Za-z]/.test(pw) && /\d/.test(pw) ? null : 'The password needs at least 8 characters, with a letter and a digit';
}

export function checkNewOrganisation(b: any): NewOrganisation {
  const s = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
  const o: NewOrganisation = {
    type: s(b?.type) as OrgType, name: s(b?.name), name_ar: s(b?.name_ar) || undefined, currency: (s(b?.currency, 10) || 'EGP').toUpperCase(), timezone: s(b?.timezone, 60) || 'Africa/Cairo',
    branch: { name: s(b?.branch?.name), name_ar: s(b?.branch?.name_ar) || undefined, address: s(b?.branch?.address, 300) || undefined, phone: s(b?.branch?.phone, 30) || undefined, code: (s(b?.branch?.code, 6) || '').toUpperCase() || undefined },
    admin: { name: s(b?.admin?.name), name_ar: s(b?.admin?.name_ar) || undefined, email: s(b?.admin?.email).toLowerCase(), password: String(b?.admin?.password ?? '') },
    procedures: b?.procedures !== false,
  };
  if (!TYPES.includes(o.type)) throw new SetupError('Choose the kind of organisation');
  if (!o.name) throw new SetupError('The organisation needs a name');
  if (!/^[A-Z]{3}$/.test(o.currency!)) throw new SetupError('The currency is a three letter code, for example EGP');
  try { new Intl.DateTimeFormat('en', { timeZone: o.timezone }); } catch { throw new SetupError('Unknown time zone'); }
  if (!o.branch.name) throw new SetupError('The first branch needs a name');
  if (o.branch.phone && !/^\+?[\d\s-]{6,20}$/.test(o.branch.phone)) throw new SetupError('The branch phone has letters in it');
  if (!o.admin.name) throw new SetupError('The first IT user needs a name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.admin.email)) throw new SetupError('The first IT user needs a valid email address');
  const pw = passwordProblem(o.admin.password); if (pw) throw new SetupError(pw);
  return o;
}

/**
 * Makes one organisation with everything it needs to start, in one transaction. When `onlyIfEmpty` is set (the set up screen),
 * it refuses if any organisation exists, under a lock, so two people pressing at once cannot both make one.
 */
export async function createOrganisation(o: NewOrganisation, opts: { onlyIfEmpty: boolean }): Promise<{ org_id: string; user_id: string; branch_id: string }> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select pg_advisory_xact_lock(hashtext('dental-hub-setup'))");
    if (opts.onlyIfEmpty && (await c.query('select 1 from organisations limit 1')).rows.length) throw new SetupError('This server is already set up');
    if ((await c.query('select 1 from users where lower(email) = $1', [o.admin.email])).rows.length) throw new SetupError('A user with this email already exists on this server. Use another email, or add that person in Settings, Users of the organisation');
    const [org] = (await c.query('insert into organisations(type, name, name_ar, currency, timezone) values ($1,$2,$3,$4,$5) returning id', [o.type, o.name, o.name_ar ?? null, o.currency, o.timezone])).rows;
    await c.query("select set_config('app.org_id', $1, true)", [org.id]);
    if (o.branch.phone || o.branch.address) await c.query("update organisations set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1", [org.id, JSON.stringify({ phone: o.branch.phone ?? '', address: o.branch.address ?? '' })]);
    const code = o.branch.code || (o.branch.name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase().padEnd(3, 'X'));
    const [br] = (await c.query('insert into branches(org_id, name, name_ar, code) values ($1,$2,$3,$4) returning id', [org.id, o.branch.name, o.branch.name_ar ?? null, code])).rows;
    const groups: Record<string, string> = {};
    for (const [name, perms] of Object.entries(groupsForType(o.type))) groups[name] = (await c.query('insert into permission_groups(org_id, name, permissions) values ($1,$2,$3) returning id', [org.id, name, perms])).rows[0].id;
    const [user] = (await c.query('insert into users(email, name, name_ar, password_hash) values ($1,$2,$3,$4) returning id', [o.admin.email, o.admin.name, o.admin.name_ar ?? null, hashPassword(o.admin.password)])).rows;
    await c.query('insert into memberships(org_id, user_id, branch_ids, group_ids, is_doctor, job_title) values ($1,$2,$3,$4,false,$5)', [org.id, user.id, [], [groups.IT], 'System administrator']);
    // lists every organisation needs, taken from the same lists the sample data uses
    for (const [n, ar] of EXPENSE_CATEGORIES) await c.query('insert into expense_categories(org_id, name, name_ar, created_by) values ($1,$2,$3,$4)', [org.id, n, ar, user.id]);
    for (const [n, ar, kind] of TREASURY_BOXES) await c.query('insert into treasuries(org_id, branch_id, name, name_ar, kind, opening, created_by) values ($1,$2,$3,$4,$5,0,$6)', [org.id, br.id, n, ar, kind, user.id]);
    if (keepsPatients(o.type)) {
      for (const [n, na, col, min] of VISIT_TYPES) await c.query('insert into visit_types(org_id, name, name_ar, color, minutes) values ($1,$2,$3,$4,$5)', [org.id, n, na, col, min]);
      for (const [name, kind, lang, body] of TEMPLATES) await c.query('insert into message_templates(org_id, name, kind, channel, lang, body, created_by) values ($1,$2,$3,$4,$5,$6,$7)', [org.id, name, kind, 'whatsapp', lang, body, user.id]);
    }
    if (treats(o.type)) {
      for (const [name, name_ar, glyph] of CONDITIONS) await c.query('insert into conditions(org_id, name, name_ar, glyph) values ($1,$2,$3,$4)', [org.id, name, name_ar, glyph]);
      const [pl] = (await c.query('insert into price_lists(org_id, name, is_default) values ($1,$2,true) returning id', [org.id, 'Standard'])).rows;
      if (o.procedures) {
        for (const [code2, name, name_ar, category, scope, glyph] of PROCS) await c.query('insert into procedures(org_id, code, name, name_ar, category, scope, glyph, price, insurance_covered) values ($1,$2,$3,$4,$5,$6,$7,0,false)', [org.id, code2, name, name_ar, category, scope, glyph]);
        await c.query('insert into price_list_items(org_id, price_list_id, procedure_id, price) select $1, $2, id, 0 from procedures', [org.id, pl.id]);
      }
    }
    await audit((sql, p) => c.query(sql, p).then((r) => r.rows) as any, { orgId: org.id, userId: user.id }, 'create', 'organisation', org.id, `set up: ${o.type}, first branch and first IT user`);
    await c.query('commit');
    markOrganisation();
    return { org_id: org.id, user_id: user.id, branch_id: br.id };
  } catch (e) { await c.query('rollback').catch(() => undefined); throw e; } finally { c.release(); }
}

export async function listOrganisations(): Promise<{ id: string; type: string; name: string; name_ar: string | null; created_at: string; users: number }[]> {
  return (await pool.query(`select o.id, o.type, o.name, o.name_ar, o.created_at, (select count(*)::int from memberships m where m.org_id = o.id and m.deleted_at is null) as users from organisations o order by o.created_at`)).rows;
}
