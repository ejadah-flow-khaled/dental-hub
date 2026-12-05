import { CanActivate, ExecutionContext, ForbiddenException, Injectable, ServiceUnavailableException, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as jwt from 'jsonwebtoken';
import { tx, Q } from '../db/db';
import { STUDENT_CLOSED_CODE, WRONG_ORG_TYPE, allowedTypes, declaredRoute, orgTypeOf, studentRefusal, wrongTypeSentence } from './orgtypes';
import { SETUP_REQUIRED, SETUP_SENTENCE, hasOrganisation, openBeforeSetup } from './setupstate';

/** Where the user stands with the rule "two factor required" of their groups. `limited` means: past the deadline and not set up, so only the set up steps are open. */
export type TwoFactorState = { required: boolean; enabled: boolean; limited: boolean; deadline: string | null; daysLeft: number | null; by?: 'group' | 'clinic' };
export type Auth = { userId: string; orgId: string; membershipId: string; branchIds: string[]; perms: Set<string>; isDoctor: boolean; name: string; twoFactor?: TwoFactorState };
/** The code the web app understands in a 403 answer: show the two factor set up screen and nothing else. */
export const TWO_FACTOR_SETUP_REQUIRED = 'two_factor_setup_required';

function secret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  // The desktop app keeps its secret next to its data, because the program folder itself is read only.
  const f = process.env.DH_DATA_DIR ? path.join(path.dirname(path.resolve(process.env.DH_DATA_DIR)), '.session-secret') : path.join(process.cwd(), '.session-secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8');
}
const SECRET = secret();
export const COOKIE = 'dh_session';
export const SESSION_HOURS = 12;

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
export function checkPassword(pw: string, stored: string): boolean {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}
/** A key for one purpose, derived from the session secret, so secrets kept in the database cannot be read from a copy of the database alone. */
export const secretKey = (purpose: string) => crypto.createHmac('sha256', SECRET).update(purpose).digest();
/**
 * Idle timeout, off unless DH_IDLE_MINUTES is set: a session then ends after that many minutes without any request,
 * and is renewed while the user works. The hard limit of 12 hours since login always applies.
 */
export const idleMinutes = () => Math.max(0, Number(process.env.DH_IDLE_MINUTES || 0)) || 0;
export const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, maxAge: SESSION_HOURS * 3600 * 1000, path: '/' };
export function signSession(p: { uid: string; org: string }, start = Date.now()): string {
  const hard = start + SESSION_HOURS * 3600 * 1000, idle = idleMinutes(), end = idle ? Math.min(hard, Date.now() + idle * 60000) : hard;
  return jwt.sign({ ...p, start }, SECRET, { expiresIn: Math.max(1, Math.round((end - Date.now()) / 1000)) });
}

export const Public = () => SetMetadata('public', true);
/** The user needs at least one of these permissions. */
export const Perm = (...keys: string[]) => SetMetadata('perms', keys);
/** Marks the few addresses a limited session may reach: who am I, the two factor set up steps, log out. */
export const LimitedOk = () => SetMetadata('limited_ok', true);
export const CurrentAuth = createParamDecorator((_d, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().auth as Auth);

export async function loadAuth(uid: string, org: string): Promise<Auth | null> {
  return tx({ orgId: org, userId: uid }, async (q) => {
    const [m] = await q(
      `select m.id, m.branch_ids, m.is_doctor, u.name, u.totp_enabled,
              (select min(g.require_2fa_since + make_interval(days => g.require_2fa_grace_days)) from permission_groups g where g.id = any(m.group_ids) and g.deleted_at is null and g.require_2fa) as tf_deadline,
              (select o.require_2fa_since + make_interval(days => o.require_2fa_grace_days) from organisations o where o.id = m.org_id and o.require_2fa) as tf_org_deadline,
              coalesce((select array_agg(distinct p) from permission_groups g, unnest(g.permissions) p where g.id = any(m.group_ids) and g.deleted_at is null), '{}') as perms
         from memberships m join users u on u.id = m.user_id
        where m.user_id = $1 and m.org_id = $2 and m.deleted_at is null and u.disabled_at is null`, [uid, org]);
    if (!m) return null;
    // The rule of the user's groups, and the rule for everyone in the organisation: the earliest deadline counts.
    // Before it a reminder, after it a limited session until two factor is set up.
    const byGroup: Date | null = m.tf_deadline ? new Date(m.tf_deadline) : null, byClinic: Date | null = m.tf_org_deadline ? new Date(m.tf_org_deadline) : null;
    const deadline: Date | null = byGroup && byClinic ? (byClinic < byGroup ? byClinic : byGroup) : byGroup ?? byClinic, required = !!deadline, enabled = !!m.totp_enabled, open = required && !enabled;
    const twoFactor: TwoFactorState = { required, enabled, limited: open && deadline! <= new Date(), deadline: deadline ? deadline.toISOString() : null,
      daysLeft: open && deadline! > new Date() ? Math.ceil((deadline!.getTime() - Date.now()) / 86400000) : null, by: deadline ? (deadline === byClinic ? 'clinic' : 'group') : undefined };
    return { userId: uid, orgId: org, membershipId: m.id, branchIds: m.branch_ids, perms: new Set<string>(m.perms), isDoctor: m.is_doctor, name: m.name, twoFactor };
  });
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    // a server with no organisation yet answers only its set up and health addresses (modules/setup.ts)
    if (!openBeforeSetup(req.path ?? req.url ?? '') && !(await hasOrganisation())) throw new ServiceUnavailableException({ statusCode: 503, code: SETUP_REQUIRED, message: SETUP_SENTENCE });
    if (this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const token = req.cookies?.[COOKIE] || (req.headers.authorization || '').replace(/^Bearer /, '');
    if (!token) throw new UnauthorizedException('Not logged in');
    let p: any;
    try { p = jwt.verify(token, SECRET); } catch { throw new UnauthorizedException('Session expired'); }
    const auth = await loadAuth(p.uid, p.org);
    if (!auth) throw new UnauthorizedException('No access to this organisation');
    // With an idle timeout the session is renewed while the user works, once more than half of the idle time has passed.
    const idle = idleMinutes();
    if (idle && req.cookies?.[COOKIE] && p.exp * 1000 - Date.now() < idle * 30000 && Date.now() < (p.start ?? p.iat * 1000) + SESSION_HOURS * 3600 * 1000) ctx.switchToHttp().getResponse().cookie(COOKIE, signSession({ uid: p.uid, org: p.org }, p.start ?? p.iat * 1000), cookieOpts);
    req.auth = auth;
    // A member of a group that requires two factor, past the deadline and without it: nothing opens except the set up steps.
    if (auth.twoFactor?.limited && !this.reflector.getAllAndOverride<boolean>('limited_ok', [ctx.getHandler(), ctx.getClass()]))
      throw new ForbiddenException({ statusCode: 403, code: TWO_FACTOR_SETUP_REQUIRED, message: auth.twoFactor.by === 'clinic' ? 'This clinic requires two factor login for everyone. Set it up to continue.' : 'Your group requires two factor login. Set it up to continue.' });
    // Each part of the app belongs to some organisation types (core/orgtypes.ts): a lab gets no patient screens, a clinic no lab production, and so on.
    const [method, route] = declaredRoute(ctx.getClass(), ctx.getHandler()), allowed = allowedTypes(method, route, req.params ?? {}), type = await orgTypeOf(auth.orgId);
    if (!allowed || !type || !allowed.includes(type)) throw new ForbiddenException({ statusCode: 403, code: WRONG_ORG_TYPE, message: wrongTypeSentence(type, allowed ?? []) });
    const student = await studentRefusal(type, auth.orgId, auth.userId, method, route, req.params ?? {});   // a faculty student never reaches the CRM, campaigns, the portal's staff side or lab orders
    if (student) throw new ForbiddenException({ statusCode: 403, code: STUDENT_CLOSED_CODE, message: student });
    const need = this.reflector.getAllAndOverride<string[]>('perms', [ctx.getHandler(), ctx.getClass()]);
    if (need?.length && !need.some((k) => auth.perms.has(k))) throw new ForbiddenException(`Missing permission: ${need.join(' or ')}`);
    return true;
  }
}

/** Branch scope: a membership with no branch list sees every branch. */
export function allowedBranch(auth: Auth, branchId?: string): boolean {
  return !branchId || auth.branchIds.length === 0 || auth.branchIds.includes(branchId);
}
export function branchClause(auth: Auth, col: string, params: any[], requested?: string): string {
  if (requested) {
    if (!allowedBranch(auth, requested)) throw new ForbiddenException('No access to this branch');
    params.push(requested); return ` and ${col} = $${params.length}`;
  }
  if (auth.branchIds.length) { params.push(auth.branchIds); return ` and ${col} = any($${params.length})`; }
  return '';
}

export async function audit(q: Q, auth: { userId?: string; orgId?: string }, action: string, entity: string, entityId?: string, summary?: string) {
  await q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1,$2,$3,$4,$5,$6)', [auth.orgId ?? null, auth.userId ?? null, action, entity, entityId ?? null, summary ?? null]);
}
