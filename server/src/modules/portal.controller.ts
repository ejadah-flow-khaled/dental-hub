/**
 * Patient portal login.
 *
 * A patient signs in on the clinic's own portal address (/p/<clinic code>) with the mobile number and a password.
 * The account starts with an activation code that the clinic prints for the patient. Rules, all enforced here on the server:
 *  - one login per clinic and mobile number; each patient file joins it with its own activation code (a parent and children share one login);
 *  - the same answer and the same slow step whether the number exists or not;
 *  - 5 wrong passwords lock the login for 15 minutes; 5 wrong activation codes cancel the code;
 *  - a portal session is not a staff session: its own cookie, a random token stored only as a hash, 30 minutes idle, 12 hours at most.
 * Online payment is not built. There is no second step (no code by SMS or email) in this version.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpException, NotFoundException, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Request, Response } from 'express';
import * as crypto from 'crypto';
import { pool, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, Public, audit, checkPassword, hashPassword, secretKey } from '../core/auth';
import { PortalViewer, portalAcceptPlan, portalAddPhoto, portalAddRequest, portalSummary } from './hub.controller';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
export const PORTAL_COOKIE = 'dh_portal';
export const PORTAL_RULES = { idleMinutes: 30, maxHours: 12, maxFails: 5, lockMinutes: 15, codeHours: 48, codeLength: 8, passwordMin: 10, answerFloorMs: 300 };
/** Login and activation never answer faster than this floor, right or wrong, so the time taken tells nothing about a number, a code or a password. */
async function floored<T>(fn: () => Promise<T>): Promise<T> { const start = Date.now(), wait = () => new Promise((r) => setTimeout(r, Math.max(0, PORTAL_RULES.answerFloorMs - (Date.now() - start)))); try { const out = await fn(); await wait(); return out; } catch (e) { await wait(); throw e; } }
/** Tries per connection address (login and activation together). Kept in memory: one server process serves one clinic group. */
export const portalLimit = { max: Math.max(1, Number(process.env.DH_PORTAL_TRIES) || 30), minutes: 10 };   // DH_PORTAL_TRIES changes the number, for a clinic where many patients share one connection
const tries = new Map<string, number[]>();
export const resetPortalLimiter = () => tries.clear();
function countTry(req: Request) {
  const key = String(req.ip || 'unknown'), now = Date.now(), list = (tries.get(key) ?? []).filter((t) => now - t < portalLimit.minutes * 60000);
  if (list.length >= portalLimit.max) { tries.set(key, list); throw new HttpException('Too many tries from this connection. Wait a few minutes and try again.', 429); }
  list.push(now); tries.set(key, list); if (tries.size > 5000) for (const [k, v] of tries) if (!v.some((t) => now - t < portalLimit.minutes * 60000)) tries.delete(k);
}

const sha = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
/** Letters and digits that are hard to mix up when read aloud: no I, L, O, 0 or 1. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: PORTAL_RULES.codeLength }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const cleanCode = (c: any) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The code is stored as a keyed hash, so a copy of the database alone cannot be searched for it. */
const codeHash = (orgId: string, code: string) => crypto.createHmac('sha256', secretKey('portal-code')).update(`${orgId}:${cleanCode(code)}`).digest('hex');
const sameText = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** A mobile number in one shape, however it was typed: digits only, without 00, without Egypt's 20 and without the leading zero. */
export const normPhone = (p: any) => { const d = String(p ?? '').replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/\D/g, '').replace(/^00/, '').replace(/^20(?=1\d{9}$)/, '').replace(/^0+/, ''); return d.length >= 8 && d.length <= 15 ? d : ''; };
const maskPhone = (p: string) => (p ? `number ending ${p.slice(-3)}` : 'no number');
let dummyHash = '';
const dummy = () => (dummyHash ||= hashPassword(crypto.randomBytes(12).toString('hex')));

const COMMON = new Set(['1234567890', '0123456789', '0987654321', '9876543210', '1234567891', '12345678910', '123456789a', '1q2w3e4r5t', 'qwertyuiop', 'qwerty12345', 'qwerty123456', 'password12', 'password123', 'password1234', 'passw0rd123', 'iloveyou123', 'abcdefghij', 'abc1234567', 'a123456789', 'q1w2e3r4t5', '1qaz2wsx3edc', 'zaq12wsx34', 'asdfghjkl1', 'asdfghjkl;', 'welcome123', 'welcome1234', 'admin12345', 'letmein123', 'changeme123', 'football123', 'superman123', 'princess123', 'sunshine123', 'dentalhub1', 'dentalhub123', '1234512345', '1122334455', '1212121212', '0101010101', '1231231231', 'aaaaaaaaaa', '1111111111', '0000000000', 'mohamed123', 'mohamed1234', 'ahmed12345', 'ahmed123456', 'mahmoud123', 'habibi1234', 'egypt12345']);
/** Why a new password is refused, or nothing when it is fine. */
export function passwordProblem(pw: any, phone = ''): string | null {
  if (typeof pw !== 'string' || pw.length < PORTAL_RULES.passwordMin) return `The password needs at least ${PORTAL_RULES.passwordMin} characters`;
  if (pw.length > 128) return 'The password is too long (128 characters at most)';
  const low = pw.toLowerCase(), digits = normPhone(pw);
  if (COMMON.has(low) || /^(.)\1+$/.test(pw) || (phone && digits === phone)) return 'This password is too easy to guess. Choose another one';
  return null;
}

const GENERIC_LOGIN = `Wrong mobile number or password. After ${PORTAL_RULES.maxFails} wrong tries the login is locked for ${PORTAL_RULES.lockMinutes} minutes.`;
const GENERIC_CODE = `The mobile number or the code is not right, or the code has expired. After ${PORTAL_RULES.maxFails} wrong tries the code stops working; the clinic can give you a new one.`;
const EXISTING_PASSWORD = 'This mobile number already has a portal password. Type that password to add this person. If it is forgotten, ask the clinic for a new code.';

/**
 * Hands an activation code to the patient. Today the only channel is the printed slip: the code goes back to the staff screen, once.
 * This is the one place to connect a message channel later (email, WhatsApp): send the code there and return that channel.
 */
export async function deliverPortalCode(_q: Q, _staff: Auth, d: { accountId: string; patientId: string; phone: string; code: string; kind: 'activation' | 'reset'; expiresAt: Date; clinicCode: string }): Promise<{ channel: 'slip'; code: string }> {
  return { channel: 'slip', code: `${d.code.slice(0, 4)}-${d.code.slice(4)}` };
}

async function orgByCode(code: string) {
  const { rows: [o] } = await pool.query('select id, name, name_ar, portal_code from organisations where portal_code = $1', [String(code ?? '').toLowerCase().slice(0, 40)]);
  if (!o) throw new NotFoundException('This clinic address is not right. Ask the clinic for its portal address.'); return o;
}
/** A page of another website must not be able to act with the patient's cookie. */
function sameOrigin(req: Request) {
  const o = String(req.headers.origin || ''); if (!o) return;
  try { if (new URL(o).host !== req.headers.host) throw new Error(); } catch { throw new ForbiddenException('This request did not come from the portal page'); }
}
const cookieOpts = (req: Request) => ({ httpOnly: true, sameSite: 'lax' as const, secure: req.secure || req.headers['x-forwarded-proto'] === 'https', path: '/api/portal' });
const endSessions = (q: Q, loginId: string, why: string, except?: string) => q(`update portal_sessions set ended_at = now(), ended_why = $2 where login_id = $1 and ended_at is null and ($3::uuid is null or id <> $3)`, [loginId, why, except ?? null]);

type Person = { account_id: string; patient_id: string; first_name: string; file_no: any };
type Session = { orgId: string; sessionId: string; loginId: string; phone: string; persons: Person[]; current: Person | null };
/** Reads the portal cookie and returns the session, or refuses. Idle and total time are checked here, on the server. */
async function openSession(req: Request): Promise<Session> {
  const raw = String((req as any).cookies?.[PORTAL_COOKIE] ?? ''), dot = raw.indexOf('.'), orgId = raw.slice(0, dot), token = raw.slice(dot + 1);
  if (dot < 0 || !/^[0-9a-f-]{36}$/.test(orgId) || token.length < 20) throw new UnauthorizedException('Please log in');
  const s = await tx({ orgId }, async (q) => {
    const [r] = await q(`select s.id, s.login_id, s.account_id, l.phone, s.created_at > now() - make_interval(hours => $2) as young, s.last_seen_at > now() - make_interval(mins => $3) as awake, s.last_seen_at < now() - interval '1 minute' as stale
                           from portal_sessions s join portal_logins l on l.id = s.login_id where s.token_hash = $1 and s.ended_at is null`, [sha(token), PORTAL_RULES.maxHours, PORTAL_RULES.idleMinutes]);
    if (!r) return null;
    if (!r.young || !r.awake) { await q(`update portal_sessions set ended_at = now(), ended_why = $2 where id = $1`, [r.id, r.young ? 'idle for 30 minutes' : '12 hours since login']); return null; }
    if (r.stale) await q('update portal_sessions set last_seen_at = now() where id = $1', [r.id]);
    const persons: Person[] = await q(`select a.id as account_id, a.patient_id, split_part(pe.full_name, ' ', 1) as first_name, p.file_no from portal_accounts a join patients p on p.id = a.patient_id join persons pe on pe.id = p.person_id
                                        where a.login_id = $1 and a.status = 'active' and p.deleted_at is null order by a.activated_at`, [r.login_id]);
    if (!persons.length) { await q(`update portal_sessions set ended_at = now(), ended_why = 'no active person' where id = $1`, [r.id]); return null; }
    const current = persons.find((p) => p.account_id === r.account_id) ?? (persons.length === 1 ? persons[0] : null);
    return { orgId, sessionId: r.id, loginId: r.login_id, phone: r.phone, persons, current };
  });
  if (!s) throw new UnauthorizedException('Please log in again');
  return s;
}
function viewer(s: Session): PortalViewer { if (!s.current) throw new BadRequestException('Choose the person first'); return { org_id: s.orgId, patient_id: s.current.patient_id }; }

@Controller('api')
export class PortalController {
  // ---------- the patient's side. These addresses are open to the internet, so each one checks the portal session itself.
  @Public() @Get('portal/c/:code')
  async clinic(@Param('code') code: string) { const o = await orgByCode(code); return { clinic: o.name, clinic_ar: o.name_ar, rules: { password_min: PORTAL_RULES.passwordMin, idle_minutes: PORTAL_RULES.idleMinutes } }; }

  /** The code from the clinic, the mobile number and a new password. On success the patient goes to the login page: activation does not log in by itself. */
  @Public() @Post('portal/c/:code/activate')
  activate(@Param('code') clinicCode: string, @Body() b: any, @Req() req: Request) { sameOrigin(req); countTry(req); return floored(() => this.doActivate(clinicCode, b)); }
  private async doActivate(clinicCode: string, b: any) {
    const org = await orgByCode(clinicCode), phone = normPhone(b?.phone), pw = b?.password, bad = passwordProblem(pw, phone); if (bad) throw new BadRequestException(bad);
    const who = { orgId: org.id };
    const out = await tx(who, async (q): Promise<{ error?: string }> => {
      const cands = phone ? await q(`select * from portal_accounts where phone = $1 and status <> 'disabled' and code_hash is not null and code_expires_at > now() order by id for update`, [phone]) : [];
      const h = codeHash(org.id, b?.code), acc = cands.find((c) => sameText(c.code_hash, h));
      const [l] = phone ? await q('select * from portal_logins where phone = $1 for update', [phone]) : [];
      const others = acc && l ? await q(`select id from portal_accounts where login_id = $1 and status = 'active' and id <> $2`, [l.id, acc.id]) : [];
      // Adding a person to a number that is already in use needs the password of that number. A reset code replaces the password instead.
      const needOld = !!acc && !!l && acc.code_kind === 'activation' && others.length > 0;
      // One slow step on every path, so the time taken says nothing about the number or the code.
      const oldOk = needOld ? checkPassword(pw, l.password_hash) : true, newHash = needOld ? '' : hashPassword(pw);
      const strike = async (c: any, why: string) => { const fails = Number(c.code_fails) + 1, dead = fails >= PORTAL_RULES.maxFails;
        await q('update portal_accounts set code_fails = $2, code_hash = case when $3 then null else code_hash end, updated_at = now() where id = $1', [c.id, fails, dead]);
        await audit(q, who, 'activation_failed', 'portal_account', c.id, dead ? `${why}; the code was cancelled after ${PORTAL_RULES.maxFails} wrong tries` : `${why} (${fails} of ${PORTAL_RULES.maxFails})`); };
      if (!acc) { for (const c of cands) await strike(c, 'wrong activation code'); if (!cands.length) await audit(q, who, 'activation_failed', 'portal_account', undefined, `no waiting code for ${maskPhone(phone)}`); return { error: GENERIC_CODE }; }
      if (needOld && !oldOk) { await strike(acc, 'right code, wrong password of the shared number'); return { error: EXISTING_PASSWORD }; }
      let loginId = l?.id;
      if (!l) loginId = (await q('insert into portal_logins(org_id, phone, password_hash) values ($1,$2,$3) returning id', [org.id, phone, newHash]))[0].id;
      else if (!needOld) {
        await q('update portal_logins set password_hash = $2, password_changed_at = now(), fails = 0, locked_until = null, updated_at = now() where id = $1', [l.id, newHash]); await endSessions(q, l.id, 'password set again with a code from the clinic');
        // Other people on the same number are paused: each needs a code of their own again, so one person's code never opens another person's file.
        for (const o of others) { await q(`update portal_accounts set status = 'pending', login_id = null, code_hash = null, updated_at = now() where id = $1`, [o.id]); await audit(q, who, 'update', 'portal_account', o.id, 'paused: the password of this number was set again through another file; this person needs a new code'); }
      }
      await q(`update portal_accounts set login_id = $2, status = 'active', code_hash = null, code_fails = 0, activated_at = now(), updated_at = now() where id = $1`, [acc.id, loginId]);
      await audit(q, who, 'activate', 'portal_account', acc.id, acc.code_kind === 'reset' ? 'password set again with a code from the clinic' : needOld ? 'person added to a number that already has a login' : 'account activated, password set');
      return {};
    });
    if (out.error) throw new BadRequestException(out.error);
    return { ok: true };
  }

  @Public() @Post('portal/c/:code/login')
  login(@Param('code') clinicCode: string, @Body() b: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) { sameOrigin(req); countTry(req); return floored(() => this.doLogin(clinicCode, b, req, res)); }
  private async doLogin(clinicCode: string, b: any, req: Request, res: Response) {
    const org = await orgByCode(clinicCode), phone = normPhone(b?.phone), pw = String(b?.password ?? '').slice(0, 200), who = { orgId: org.id };
    const token = await tx(who, async (q): Promise<string | null> => {
      const [l] = phone ? await q('select * from portal_logins where phone = $1 for update', [phone]) : [];
      const good = checkPassword(pw, l?.password_hash ?? dummy());   // the slow check runs even when the number is unknown
      if (!l) { await audit(q, who, 'login_failed', 'portal_login', undefined, `unknown ${maskPhone(phone)}`); return null; }
      if (l.locked_until && new Date(l.locked_until) > new Date()) { await audit(q, who, 'login_failed', 'portal_login', l.id, 'refused while locked'); return null; }
      if (!good) { const fails = Number(l.fails) + 1, lock = fails >= PORTAL_RULES.maxFails;
        await q('update portal_logins set fails = $2, locked_until = $3, updated_at = now() where id = $1', [l.id, lock ? 0 : fails, lock ? new Date(Date.now() + PORTAL_RULES.lockMinutes * 60000) : null]);
        await audit(q, who, 'login_failed', 'portal_login', l.id, lock ? `locked for ${PORTAL_RULES.lockMinutes} minutes after ${PORTAL_RULES.maxFails} wrong passwords` : `wrong password (${fails} of ${PORTAL_RULES.maxFails})`); return null; }
      const accounts = await q(`select id from portal_accounts where login_id = $1 and status = 'active'`, [l.id]);
      if (!accounts.length) { await audit(q, who, 'login_failed', 'portal_login', l.id, 'no active person on this number'); return null; }
      const t = crypto.randomBytes(32).toString('base64url'), only = accounts.length === 1 ? accounts[0].id : null;
      await q('update portal_logins set fails = 0, locked_until = null, last_login_at = now(), updated_at = now() where id = $1', [l.id]);
      await q('insert into portal_sessions(org_id, login_id, account_id, token_hash) values ($1,$2,$3,$4)', [org.id, l.id, only, sha(t)]);
      if (only) await q('update portal_accounts set last_login_at = now() where id = $1', [only]);
      await audit(q, who, 'login', 'portal_login', l.id, `portal login, ${accounts.length} ${accounts.length === 1 ? 'person' : 'people'}`);
      return t;
    });
    if (!token) throw new UnauthorizedException(GENERIC_LOGIN);
    res.cookie(PORTAL_COOKIE, `${org.id}.${token}`, cookieOpts(req));
    return { ok: true };
  }

  /** Who is logged in, and which people this number can open. */
  @Public() @Get('portal/session/me')
  async me(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('cache-control', 'no-store'); const s = await openSession(req), { rows: [o] } = await pool.query('select name, name_ar, portal_code from organisations where id = $1', [s.orgId]);
    return { clinic: o.name, clinic_ar: o.name_ar, clinic_code: o.portal_code, phone_end: s.phone.slice(-3), persons: s.persons.map((p) => ({ account_id: p.account_id, first_name: p.first_name, file_no: p.file_no })), current: s.current?.account_id ?? null, rules: { password_min: PORTAL_RULES.passwordMin, idle_minutes: PORTAL_RULES.idleMinutes } };
  }
  @Public() @Post('portal/session/person')
  async person(@Body() b: any, @Req() req: Request) {
    sameOrigin(req); const s = await openSession(req), p = s.persons.find((x) => x.account_id === b?.account_id); if (!p) throw new NotFoundException('This person is not on your login');
    return tx({ orgId: s.orgId }, async (q) => { await q('update portal_sessions set account_id = $2 where id = $1', [s.sessionId, p.account_id]); await q('update portal_accounts set last_login_at = now() where id = $1', [p.account_id]); await audit(q, { orgId: s.orgId }, 'open', 'portal_account', p.account_id, 'person chosen after portal login'); return { current: p.account_id }; });
  }
  // The same content as the private link, read through the session.
  @Public() @Get('portal/session')
  async summary(@Req() req: Request, @Res({ passthrough: true }) res: Response) { res.setHeader('cache-control', 'no-store'); return portalSummary(viewer(await openSession(req))); }
  @Public() @Post('portal/session/requests')
  async request(@Body() b: any, @Req() req: Request) { sameOrigin(req); return portalAddRequest(viewer(await openSession(req)), b); }
  @Public() @Post('portal/session/plans/:id/accept')
  async accept(@Param('id') id: string, @Body() b: any, @Req() req: Request) { sameOrigin(req); return portalAcceptPlan(viewer(await openSession(req)), id, b); }
  @Public() @Post('portal/session/photo')
  async photo(@Req() req: Request) { sameOrigin(req); return portalAddPhoto(viewer(await openSession(req)), req.body as Buffer, String(req.headers['content-type'] || '')); }

  @Public() @Post('portal/session/logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    sameOrigin(req); res.clearCookie(PORTAL_COOKIE, { path: '/api/portal' });
    const s = await openSession(req).catch(() => null); if (!s) return { ok: true };
    await tx({ orgId: s.orgId }, async (q) => { await q(`update portal_sessions set ended_at = now(), ended_why = 'logged out' where id = $1`, [s.sessionId]); await audit(q, { orgId: s.orgId }, 'logout', 'portal_login', s.loginId, 'portal logout'); });
    return { ok: true };
  }
  @Public() @Post('portal/session/logout-all')
  async logoutAll(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    sameOrigin(req); const s = await openSession(req); res.clearCookie(PORTAL_COOKIE, { path: '/api/portal' });
    return tx({ orgId: s.orgId }, async (q) => { const ended = await q(`update portal_sessions set ended_at = now(), ended_why = 'logged out everywhere' where login_id = $1 and ended_at is null returning id`, [s.loginId]); await audit(q, { orgId: s.orgId }, 'logout', 'portal_login', s.loginId, `logged out everywhere (${ended.length} sessions)`); return { ok: true, ended: ended.length }; });
  }
  /** Change the password: the old one is asked again, every other session ends, and this session gets a new token. */
  @Public() @Post('portal/session/password')
  async password(@Body() b: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    sameOrigin(req); const s = await openSession(req), who = { orgId: s.orgId }, bad = passwordProblem(b?.next, s.phone); if (bad) throw new BadRequestException(bad);
    if (b.next === b.current) throw new BadRequestException('The new password must be different from the current one');
    const out = await tx(who, async (q): Promise<{ error?: string; token?: string }> => {
      const [l] = await q('select * from portal_logins where id = $1 for update', [s.loginId]);
      if (!checkPassword(String(b?.current ?? '').slice(0, 200), l.password_hash)) { const fails = Number(l.fails) + 1, lock = fails >= PORTAL_RULES.maxFails;
        await q('update portal_logins set fails = $2, locked_until = $3, updated_at = now() where id = $1', [l.id, lock ? 0 : fails, lock ? new Date(Date.now() + PORTAL_RULES.lockMinutes * 60000) : null]); if (lock) await endSessions(q, l.id, 'locked after wrong passwords');
        await audit(q, who, 'update', 'portal_login', l.id, lock ? `password change refused; locked for ${PORTAL_RULES.lockMinutes} minutes after ${PORTAL_RULES.maxFails} wrong passwords` : `password change refused: wrong current password (${fails} of ${PORTAL_RULES.maxFails})`);
        return { error: lock ? 'Too many wrong passwords. Log in again after 15 minutes.' : 'The current password is wrong' }; }
      const token = crypto.randomBytes(32).toString('base64url');
      await q('update portal_logins set password_hash = $2, password_changed_at = now(), fails = 0, locked_until = null, updated_at = now() where id = $1', [l.id, hashPassword(b.next)]);
      const ended = await q(`update portal_sessions set ended_at = now(), ended_why = 'password changed' where login_id = $1 and ended_at is null and id <> $2 returning id`, [l.id, s.sessionId]);
      await q('update portal_sessions set token_hash = $2, last_seen_at = now() where id = $1', [s.sessionId, sha(token)]);
      await audit(q, who, 'update', 'portal_login', l.id, `password changed by the patient; ${ended.length} other sessions ended`); return { token };
    });
    if (out.error) throw new BadRequestException(out.error);
    res.cookie(PORTAL_COOKIE, `${s.orgId}.${out.token}`, cookieOpts(req));
    return { ok: true };
  }

  // ---------- the clinic's side
  @Perm('portal.manage', 'portal.view') @Get('portal-accounts')
  list(@CurrentAuth() a: Auth, @Query('q') search = '') {
    return tx(a, async (q) => { const [o] = await q('select portal_code from organisations where id = $1', [a.orgId]);
      const rows = await q(`select a.id, a.patient_id, a.status, a.phone, a.activated_at, a.last_login_at, a.disabled_at, (a.code_hash is not null and a.code_expires_at > now()) as code_waiting, a.code_expires_at, a.code_kind,
                                   (l.locked_until is not null and l.locked_until > now()) as locked, p.file_no, pe.full_name as patient, (select count(*)::int from portal_accounts x where x.phone = a.phone and x.id <> a.id) as shares
                              from portal_accounts a join patients p on p.id = a.patient_id join persons pe on pe.id = p.person_id left join portal_logins l on l.id = a.login_id
                             where p.deleted_at is null and ($1 = '' or pe.full_name ilike '%' || $1 || '%' or a.phone like '%' || $2 || '%' or p.file_no::text = $1) order by a.updated_at desc limit 200`, [String(search).trim().slice(0, 60), normPhone(search) || String(search).replace(/\D/g, '') || '~']);
      return { clinic_code: o.portal_code, rules: PORTAL_RULES, rows }; });
  }
  @Perm('portal.manage', 'portal.view') @Get('patients/:id/portal-account')
  one(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [o] = await q('select portal_code from organisations where id = $1', [a.orgId]);
      const [r] = await q(`select a.id, a.status, a.phone, a.activated_at, a.last_login_at, (a.code_hash is not null and a.code_expires_at > now()) as code_waiting, a.code_expires_at, (l.locked_until is not null and l.locked_until > now()) as locked from portal_accounts a left join portal_logins l on l.id = a.login_id where a.patient_id = $1`, [id]);
      return { clinic_code: o.portal_code, account: r ?? null }; });
  }
  /** A new activation code for this patient. For an active account it is a reset code: it sets the password again. The code is shown once, here. */
  @Perm('portal.manage') @Post('patients/:id/portal-account')
  issue(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [p] = await q('select p.id, pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null', [id]); if (!p) throw new NotFoundException();
      const phone = normPhone(p.phone); if (!phone) throw new BadRequestException("Add the patient's mobile number to the file first");
      const [o] = await q('select portal_code from organisations where id = $1', [a.orgId]);
      let [acc] = await q('select * from portal_accounts where patient_id = $1 for update', [id]);
      if (acc?.status === 'disabled') throw new BadRequestException('This portal account is disabled. Enable it first.');
      if (!acc) [acc] = await q('insert into portal_accounts(org_id, patient_id, phone, created_by) values ($1,$2,$3,$4) returning *', [a.orgId, id, phone, a.userId]);
      // The number in the file changed: the account leaves the old login and starts again on the new number.
      if (acc.phone !== phone) { if (acc.login_id) await q(`update portal_sessions set ended_at = now(), ended_why = 'mobile number changed' where account_id = $1 and ended_at is null`, [acc.id]); acc.status = 'pending'; acc.login_id = null; }
      const kind: 'activation' | 'reset' = acc.status === 'active' && acc.login_id ? 'reset' : 'activation', code = newCode(), expiresAt = new Date(Date.now() + PORTAL_RULES.codeHours * 3600000);
      await q('update portal_accounts set phone = $2, status = $3, login_id = $4, code_hash = $5, code_kind = $6, code_expires_at = $7, code_fails = 0, code_issued_by = $8, code_issued_at = now(), updated_at = now() where id = $1', [acc.id, phone, acc.status, acc.login_id, codeHash(a.orgId, code), kind, expiresAt, a.userId]);
      const [sh] = await q(`select count(*)::int as n from portal_accounts where phone = $1 and id <> $2 and status = 'active'`, [phone, acc.id]);
      await audit(q, a, 'create', 'portal_code', acc.id, `${kind} code issued, valid ${PORTAL_RULES.codeHours} hours`);
      const sent = await deliverPortalCode(q, a, { accountId: acc.id, patientId: id, phone, code, kind, expiresAt, clinicCode: o.portal_code });
      return { ...sent, kind, expires_at: expiresAt, clinic_code: o.portal_code, phone_end: phone.slice(-3), shared_active: sh.n };
    });
  }
  @Perm('portal.manage') @Post('portal-accounts/:id/disable')
  disable(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [acc] = await q('select * from portal_accounts where id = $1 for update', [id]); if (!acc) throw new NotFoundException();
      await q(`update portal_accounts set status = 'disabled', disabled_at = now(), code_hash = null, updated_at = now() where id = $1`, [id]); if (acc.login_id) await endSessions(q, acc.login_id, 'a portal account on this number was disabled');
      await audit(q, a, 'update', 'portal_account', id, 'disabled by the clinic'); return { status: 'disabled' }; });
  }
  @Perm('portal.manage') @Post('portal-accounts/:id/enable')
  enable(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [acc] = await q('select * from portal_accounts where id = $1 for update', [id]); if (!acc) throw new NotFoundException(); if (acc.status !== 'disabled') throw new BadRequestException('This account is not disabled');
      const status = acc.login_id ? 'active' : 'pending'; await q('update portal_accounts set status = $2, disabled_at = null, updated_at = now() where id = $1', [id, status]);
      await audit(q, a, 'update', 'portal_account', id, `enabled again by the clinic (${status === 'active' ? 'the old password works' : 'needs a new code'})`); return { status }; });
  }
}
