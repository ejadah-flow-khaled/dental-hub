import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException, createParamDecorator } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as jwt from 'jsonwebtoken';
import { tx, Q } from '../db/db';

export type Auth = { userId: string; orgId: string; membershipId: string; branchIds: string[]; perms: Set<string>; isDoctor: boolean; name: string };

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
export const CurrentAuth = createParamDecorator((_d, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().auth as Auth);

export async function loadAuth(uid: string, org: string): Promise<Auth | null> {
  return tx({ orgId: org, userId: uid }, async (q) => {
    const [m] = await q(
      `select m.id, m.branch_ids, m.is_doctor, u.name,
              coalesce((select array_agg(distinct p) from permission_groups g, unnest(g.permissions) p where g.id = any(m.group_ids) and g.deleted_at is null), '{}') as perms
         from memberships m join users u on u.id = m.user_id
        where m.user_id = $1 and m.org_id = $2 and m.deleted_at is null and u.disabled_at is null`, [uid, org]);
    if (!m) return null;
    return { userId: uid, orgId: org, membershipId: m.id, branchIds: m.branch_ids, perms: new Set<string>(m.perms), isDoctor: m.is_doctor, name: m.name };
  });
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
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
