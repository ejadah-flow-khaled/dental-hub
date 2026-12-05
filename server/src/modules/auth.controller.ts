import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Response } from 'express';
import { tx } from '../db/db';
import { Auth, COOKIE, CurrentAuth, LimitedOk, Perm, Public, audit, checkPassword, cookieOpts, hashPassword, loadAuth, secretKey, signSession } from '../core/auth';
import { base32, hashCode, matchStep, newRecoveryCodes, newSecret, open, otpauth, seal, unbase32 } from '../core/totp';
import { PERMISSIONS } from '../core/permissions';

const totpKey = () => secretKey('two-factor');
const MAX_FAILS = 5, LOCK_MINUTES = 10;
/**
 * Checks the second step of a login. Returns nothing when it passes, and throws with a clear sentence when it does not.
 * A code works once: a code from a time step that was already used is refused. Five wrong codes lock the second step for ten minutes.
 */
async function secondStep(u: any, code: string) {
  // The counters are saved first and the answer is given after, so a wrong code is counted even though the login fails.
  const out = await tx({}, async (q): Promise<{ error?: string; note?: string }> => {
    const [r] = await q('select totp_secret_enc, totp_recovery, totp_last_step, totp_fails, totp_locked_until from users where id = $1 for update', [u.id]);
    if (r.totp_locked_until && new Date(r.totp_locked_until) > new Date()) return { error: `Too many wrong codes. Try again in ${Math.max(1, Math.ceil((new Date(r.totp_locked_until).getTime() - Date.now()) / 60000))} minutes` };
    const c = String(code ?? '').trim(), digits = c.replace(/\s/g, ''), step = /^\d{6}$/.test(digits) ? matchStep(open(totpKey(), r.totp_secret_enc), digits) : null, rec = step === null ? (r.totp_recovery as string[]).indexOf(hashCode(c)) : -1;
    if (step !== null && r.totp_last_step != null && step <= Number(r.totp_last_step)) return { error: 'This code was already used. Wait for the next code' };
    if (step !== null) { await q('update users set totp_last_step = $2, totp_fails = 0, totp_locked_until = null where id = $1', [u.id, step]); return {}; }
    if (rec >= 0) { await q('update users set totp_recovery = array_remove(totp_recovery, $2), totp_fails = 0, totp_locked_until = null where id = $1', [u.id, (r.totp_recovery as string[])[rec]]); return { note: 'recovery code used' }; }
    const fails = Number(r.totp_fails) + 1, lock = fails >= MAX_FAILS;
    await q('update users set totp_fails = $2, totp_locked_until = $3 where id = $1', [u.id, lock ? 0 : fails, lock ? new Date(Date.now() + LOCK_MINUTES * 60000) : null]);
    return { error: lock ? `Too many wrong codes. Try again in ${LOCK_MINUTES} minutes` : 'Wrong code', note: lock ? `locked for ${LOCK_MINUTES} minutes after ${MAX_FAILS} wrong codes` : 'wrong code' };
  });
  if (out.note) { const [m] = await tx({ userId: u.id }, (q) => q('select org_id from memberships where user_id = $1 and deleted_at is null order by created_at limit 1', [u.id])); if (m) await tx({ orgId: m.org_id, userId: u.id }, (q) => audit(q, { orgId: m.org_id, userId: u.id }, 'login', 'two_factor', u.id, out.note)); }
  if (out.error) throw new UnauthorizedException(out.error);
}

/** True when any clinic the user belongs to has a group rule "two factor required" that covers this user. */
async function requiredAnywhere(userId: string): Promise<boolean> {
  const orgs = await tx({ userId }, (q) => q('select org_id from memberships where user_id = $1 and deleted_at is null', [userId]));
  for (const o of orgs) if ((await loadAuth(userId, o.org_id))?.twoFactor?.required) return true;
  return false;
}

@Controller('api')
export class AuthController {
  @Public() @Post('auth/login')
  async login(@Body() b: { email?: string; password?: string; orgId?: string; code?: string }, @Res({ passthrough: true }) res: Response) {
    const email = String(b.email ?? '').trim().toLowerCase();
    const found = await tx({}, (q) => q('select id, password_hash, disabled_at, totp_enabled from users where email = $1', [email]));
    const u = found[0];
    if (!u || u.disabled_at || !checkPassword(String(b.password ?? ''), u.password_hash)) throw new UnauthorizedException('Wrong email or password');
    // Two factor: a correct password alone gives no session. The screen is told to ask for the code.
    if (u.totp_enabled) { if (!b.code) return { ok: false, two_factor: true }; await secondStep(u, b.code); }
    const orgs = await tx({ userId: u.id }, (q) => q('select m.org_id from memberships m where m.user_id = $1 and m.deleted_at is null order by m.created_at', [u.id]));
    if (!orgs.length) throw new UnauthorizedException('This user belongs to no organisation');
    const org = orgs.find((o) => o.org_id === b.orgId)?.org_id ?? orgs[0].org_id;
    res.cookie(COOKIE, signSession({ uid: u.id, org }), cookieOpts);
    // A group rule may require two factor: past its deadline the session is limited to the set up steps (the guard enforces it on every request).
    const state = (await loadAuth(u.id, org))?.twoFactor, limited = !!state?.limited;
    await tx({ orgId: org, userId: u.id }, (q) => audit(q, { orgId: org, userId: u.id }, 'login', 'user', u.id, limited ? 'limited session: two factor set up required by the group rule' : undefined));
    return limited ? { ok: true, two_factor_setup: true } : { ok: true };
  }

  @LimitedOk() @Post('auth/logout')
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

  @LimitedOk() @Get('me')
  async me(@CurrentAuth() a: Auth, @Req() _req: any) {
    return tx(a, async (q) => {
      const [user] = await q('select id, email, name, name_ar, locale from users where id = $1', [a.userId]);
      const [org] = await q('select id, type, name, name_ar, currency, timezone from organisations where id = $1', [a.orgId]);
      const branches = await q(`select id, name, name_ar, code from branches where deleted_at is null ${a.branchIds.length ? 'and id = any($1)' : ''} order by name`, a.branchIds.length ? [a.branchIds] : []);
      const orgs = await tx({ userId: a.userId }, (q2) => q2('select o.id, o.name, o.name_ar, o.type from memberships m join organisations o on o.id = m.org_id where m.user_id = $1 and m.deleted_at is null', [a.userId]));
      const f = a.twoFactor, two_factor = { required: !!f?.required, enabled: !!f?.enabled, limited: !!f?.limited, deadline: f?.deadline ?? null, days_left: f?.daysLeft ?? null, ...(f?.by ? { by: f.by } : {}) };
      // A limited session learns who it is and nothing else: no permissions, so the web app shows only the set up screen.
      return { user, org, orgs, branches: f?.limited ? [] : branches, isDoctor: a.isDoctor, permissions: f?.limited ? [] : [...a.perms], catalogue: f?.limited ? [] : PERMISSIONS, two_factor };
    });
  }
  /** Every user can change their own password. The old one must be given, and the new one needs 8 characters with a letter and a digit. */
  @Post('auth/password')
  password(@CurrentAuth() a: Auth, @Body() b: any) {
    if (typeof b.next !== 'string' || b.next.length < 8 || !/[A-Za-z]/.test(b.next) || !/\d/.test(b.next)) throw new BadRequestException('The new password needs at least 8 characters, with a letter and a digit');
    return tx(a, async (q) => { const [u] = await q('select password_hash from users where id = $1', [a.userId]); if (!u || !checkPassword(String(b.current ?? ''), u.password_hash)) throw new BadRequestException('The current password is wrong');
      await q('update users set password_hash = $2 where id = $1', [a.userId, hashPassword(b.next)]); await audit(q, a, 'update', 'own_password', a.userId); return { ok: true }; });
  }

  // ---------- two factor login (authenticator app)
  @LimitedOk() @Get('auth/2fa')
  twoFactor(@CurrentAuth() a: Auth) { return tx(a, async (q) => { const [u] = await q('select totp_enabled, cardinality(totp_recovery) as recovery_left from users where id = $1', [a.userId]); return { enabled: u.totp_enabled, recovery_left: u.totp_enabled ? u.recovery_left : 0 }; }); }
  /** Step 1 of turning it on: a new secret is made and shown once, as text and as an address for the QR code. It does nothing until a code confirms it. */
  @LimitedOk() @Post('auth/2fa/setup')
  setup(@CurrentAuth() a: Auth, @Body() b: any) {
    return tx(a, async (q) => { const [u] = await q('select email, password_hash, totp_enabled from users where id = $1', [a.userId]);
      if (!checkPassword(String(b.password ?? ''), u.password_hash)) throw new BadRequestException('The current password is wrong'); if (u.totp_enabled) throw new BadRequestException('Two factor login is already on');
      const secret = newSecret(), text = base32(secret); await q('update users set totp_secret_enc = $2, totp_last_step = null where id = $1', [a.userId, seal(totpKey(), secret)]); await audit(q, a, 'update', 'two_factor', a.userId, 'set up started');
      return { secret: text, otpauth: otpauth(text, u.email) }; });
  }
  /** Step 2: one code from the app proves the phone has the secret. The recovery codes are shown now and never again. */
  @LimitedOk() @Post('auth/2fa/enable')
  enable(@CurrentAuth() a: Auth, @Body() b: any) {
    return tx(a, async (q) => { const [u] = await q('select totp_secret_enc, totp_enabled from users where id = $1 for update', [a.userId]);
      if (u.totp_enabled) throw new BadRequestException('Two factor login is already on'); if (!u.totp_secret_enc) throw new BadRequestException('Start the set up first');
      const step = matchStep(open(totpKey(), u.totp_secret_enc), String(b.code ?? '')); if (step === null) throw new BadRequestException('Wrong code');
      const codes = newRecoveryCodes(); await q('update users set totp_enabled = true, totp_recovery = $2, totp_last_step = $3, totp_fails = 0, totp_locked_until = null where id = $1', [a.userId, codes.map(hashCode), step]);
      await audit(q, a, 'update', 'two_factor', a.userId, a.twoFactor?.required ? (a.twoFactor.limited ? 'turned on: forced set up by the group rule, the session is now a normal one' : 'turned on: required by the group rule, set up before the deadline') : 'turned on'); return { enabled: true, recovery_codes: codes }; });
  }
  @Post('auth/2fa/disable')
  async disable(@CurrentAuth() a: Auth, @Body() b: any) {
    // A member of a group that requires two factor, in this clinic or in another one the user belongs to, cannot switch it off.
    if (a.twoFactor?.required || await requiredAnywhere(a.userId)) throw new ForbiddenException(a.twoFactor?.by === 'clinic' ? 'This clinic requires two factor login for everyone, so it cannot be turned off. If you lost your phone, ask IT to reset it: you will then set it up again.' : 'Your group requires two factor login, so it cannot be turned off. If you lost your phone, ask IT to reset it: you will then set it up again.');
    return tx(a, async (q) => { const [u] = await q('select password_hash, totp_secret_enc, totp_enabled, totp_recovery from users where id = $1 for update', [a.userId]);
      if (!u.totp_enabled) throw new BadRequestException('Two factor login is not on'); if (!checkPassword(String(b.password ?? ''), u.password_hash)) throw new BadRequestException('The current password is wrong');
      const c = String(b.code ?? '').trim(); if (matchStep(open(totpKey(), u.totp_secret_enc), c) === null && !(u.totp_recovery as string[]).includes(hashCode(c))) throw new BadRequestException('Wrong code');
      await q(`update users set totp_enabled = false, totp_secret_enc = null, totp_recovery = '{}', totp_last_step = null, totp_fails = 0, totp_locked_until = null where id = $1`, [a.userId]); await audit(q, a, 'update', 'two_factor', a.userId, 'turned off'); return { enabled: false }; });
  }
  /** For a user who lost the phone and the recovery codes: someone who manages users switches two factor off for them. It is written in the audit log. */
  @Perm('settings.users.manage') @Post('users/:id/2fa-reset')
  reset(@CurrentAuth() a: Auth, @Param('id') id: string) {
    if (id === a.userId) throw new ForbiddenException('Use your own account window to turn it off');
    return tx(a, async (q) => { const [m] = await q('select u.name from memberships m join users u on u.id = m.user_id where m.user_id = $1 and m.org_id = $2 and m.deleted_at is null', [id, a.orgId]); if (!m) throw new NotFoundException();
      await q(`update users set totp_enabled = false, totp_secret_enc = null, totp_recovery = '{}', totp_last_step = null, totp_fails = 0, totp_locked_until = null where id = $1`, [id]); const [g] = await q('select 1 from memberships mm join permission_groups g on g.id = any(mm.group_ids) where mm.user_id = $1 and mm.org_id = $2 and mm.deleted_at is null and g.deleted_at is null and g.require_2fa union all select 1 from organisations o where o.id = $2 and o.require_2fa limit 1', [id, a.orgId]);
      await audit(q, a, 'update', 'two_factor', id, `reset for ${m.name} by ${a.name}${g ? '; a group rule requires two factor, so the next login asks for a new set up' : ''}`); return { ok: true, must_set_up_again: !!g }; });
  }
}
