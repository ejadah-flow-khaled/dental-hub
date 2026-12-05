import { BadRequestException, Body, Controller, Get, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Response } from 'express';
import { tx } from '../db/db';
import { Auth, COOKIE, CurrentAuth, Public, SESSION_HOURS, audit, checkPassword, hashPassword, signSession } from '../core/auth';
import { PERMISSIONS } from '../core/permissions';

const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, maxAge: SESSION_HOURS * 3600 * 1000, path: '/' };

@Controller('api')
export class AuthController {
  @Public() @Post('auth/login')
  async login(@Body() b: { email?: string; password?: string; orgId?: string }, @Res({ passthrough: true }) res: Response) {
    const email = String(b.email ?? '').trim().toLowerCase();
    const found = await tx({}, (q) => q('select id, password_hash, disabled_at from users where email = $1', [email]));
    const u = found[0];
    if (!u || u.disabled_at || !checkPassword(String(b.password ?? ''), u.password_hash)) throw new UnauthorizedException('Wrong email or password');
    const orgs = await tx({ userId: u.id }, (q) => q('select m.org_id from memberships m where m.user_id = $1 and m.deleted_at is null order by m.created_at', [u.id]));
    if (!orgs.length) throw new UnauthorizedException('This user belongs to no organisation');
    const org = orgs.find((o) => o.org_id === b.orgId)?.org_id ?? orgs[0].org_id;
    res.cookie(COOKIE, signSession({ uid: u.id, org }), cookieOpts);
    await tx({ orgId: org, userId: u.id }, (q) => audit(q, { orgId: org, userId: u.id }, 'login', 'user', u.id));
    return { ok: true };
  }

  @Post('auth/logout')
  async logout(@CurrentAuth() a: Auth, @Res({ passthrough: true }) res: Response) {
    res.clearCookie(COOKIE, { path: '/' });
    await tx(a, (q) => audit(q, a, 'logout', 'user', a.userId));
    return { ok: true };
  }

  @Post('auth/switch-org')
  async switchOrg(@CurrentAuth() a: Auth, @Body() b: { orgId: string }, @Res({ passthrough: true }) res: Response) {
    const ok = await tx({ userId: a.userId }, (q) => q('select 1 from memberships where user_id = $1 and org_id = $2 and deleted_at is null', [a.userId, b.orgId]));
    if (!ok.length) throw new UnauthorizedException('No membership in that organisation');
    res.cookie(COOKIE, signSession({ uid: a.userId, org: b.orgId }), cookieOpts);
    return { ok: true };
  }

  @Get('me')
  async me(@CurrentAuth() a: Auth, @Req() _req: any) {
    return tx(a, async (q) => {
      const [user] = await q('select id, email, name, name_ar, locale from users where id = $1', [a.userId]);
      const [org] = await q('select id, type, name, name_ar, currency, timezone from organisations where id = $1', [a.orgId]);
      const branches = await q(`select id, name, name_ar, code from branches where deleted_at is null ${a.branchIds.length ? 'and id = any($1)' : ''} order by name`, a.branchIds.length ? [a.branchIds] : []);
      const orgs = await tx({ userId: a.userId }, (q2) => q2('select o.id, o.name, o.name_ar, o.type from memberships m join organisations o on o.id = m.org_id where m.user_id = $1 and m.deleted_at is null', [a.userId]));
      return { user, org, orgs, branches, isDoctor: a.isDoctor, permissions: [...a.perms], catalogue: PERMISSIONS };
    });
  }
  /** Every user can change their own password. The old one must be given, and the new one needs 8 characters with a letter and a digit. */
  @Post('auth/password')
  password(@CurrentAuth() a: Auth, @Body() b: any) {
    if (typeof b.next !== 'string' || b.next.length < 8 || !/[A-Za-z]/.test(b.next) || !/\d/.test(b.next)) throw new BadRequestException('The new password needs at least 8 characters, with a letter and a digit');
    return tx(a, async (q) => { const [u] = await q('select password_hash from users where id = $1', [a.userId]); if (!u || !checkPassword(String(b.current ?? ''), u.password_hash)) throw new BadRequestException('The current password is wrong');
      await q('update users set password_hash = $2 where id = $1', [a.userId, hashPassword(b.next)]); await audit(q, a, 'update', 'own_password', a.userId); return { ok: true }; });
  }
}
