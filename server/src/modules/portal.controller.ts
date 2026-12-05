/**
 * Patient portal login.
 *
 * A patient signs in on the clinic's own portal address (/p/<clinic code>) with the mobile number and a password.
 * The account starts with an activation code that the clinic prints for the patient. Rules, all enforced here on the server:
 *  - one login per clinic and mobile number; each patient file joins it with its own activation code (a parent and children share one login);
 *  - the same answer and the same slow step whether the number exists or not;
 *  - 5 wrong passwords lock the login for 15 minutes; 5 wrong activation codes cancel the code;
 *  - a portal session is not a staff session: its own cookie, a random token stored only as a hash, 30 minutes idle, 12 hours at most.
 * Online payment is not built.
 *
 * Email (only when the clinic's email channel is on; WhatsApp is never used here):
 *  - "I forgot my password": a single use code goes to the email address in the patient's file, the answer on screen is the same whatever happened;
 *  - the clinic can also email the activation code it prints on the slip;
 *  - an optional second step, off unless the clinic switches it on: a 6 digit code by email after the right password.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpException, NotFoundException, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { Request, Response } from 'express';
import * as crypto from 'crypto';
import { pool, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, Public, audit, checkPassword, hashPassword, secretKey } from '../core/auth';
import { PortalViewer, portalAcceptPlan, portalAddPhoto, portalAddRequest, portalSummary } from './hub.controller';
import { emailReady, enqueueMessage, loadSettings, runOutboxOnce } from './messaging';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
export const PORTAL_COOKIE = 'dh_portal';
export const PORTAL_RULES = { idleMinutes: 30, maxHours: 12, maxFails: 5, lockMinutes: 15, codeHours: 48, codeLength: 8, passwordMin: 10, answerFloorMs: 300 };
/** Codes that travel by email. Forgotten password: 15 minutes, 3 a day per login. Second step: 6 digits, 10 minutes, a new one at most every minute and 5 an hour. Both die after 5 wrong tries. */
export const PORTAL_EMAIL_RULES = { forgotMinutes: 15, forgotPerDay: 3, stepMinutes: 10, stepDigits: 6, stepPerHour: 5, stepGapSeconds: 60, maxFails: 5 };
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

const GENERIC_RESET = `The mobile number or the code is not right, or the code has expired. After ${PORTAL_EMAIL_RULES.maxFails} wrong tries the code stops working; ask for a new one.`;
export const FORGOT_ANSWER = 'If this number has an account with an email address, a code was sent. It is valid for 15 minutes.';
const WRONG_STEP_CODE = `Wrong code. After ${PORTAL_EMAIL_RULES.maxFails} wrong tries the code stops working; log in again to get a new one.`;
/** What replaces the text of a code email once its code is used, cancelled or expired, and at once in the patient's message history. */
export const CODE_MAIL_WIPED = 'A portal code was sent in this message. The code is not kept.';
const pretty = (code: string) => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);
const maskEmail = (e: string) => { const [n, d] = String(e).split('@'); return d ? `${n.slice(0, 1)}***@${d}` : '***'; };

/**
 * Wipes the text of code emails: the outbox keeps the fact that a message went out, not the code. A code email is wiped as soon as the mail server
 * took it (or refused it for good), and also when its code was used, cancelled or has expired; one that never left by then is cancelled.
 * A message that is being sent right now, or that waits for another try while its code still works, is left for the next round.
 */
async function wipeCodeMails(q: Q) {
  for (const r of await q(`select e.id, e.outbox_id from portal_email_codes e where e.wiped_at is null and e.outbox_id is not null
      and (e.used_at is not null or e.dead_at is not null or e.expires_at < now() or exists (select 1 from msg_outbox o where o.id = e.outbox_id and o.state in ('sent','delivered','read','failed','cancelled'))) limit 200`)) {
    const done = await q(`update msg_outbox set body = $2, reason = case when state = 'queued' then 'The code stopped working before this message left, so it was not sent' else reason end,
                                 state = case when state = 'queued' then 'cancelled' else state end, updated_at = now() where id = $1 and state <> 'sending' returning id`, [r.outbox_id, CODE_MAIL_WIPED]);
    if (done.length) await q('update portal_email_codes set wiped_at = now() where id = $1', [r.id]);
  }
}
/** The person on this login whose file has an email address and who did not refuse emails: the one who joined first. */
async function personWithEmail(q: Q, loginId: string): Promise<{ account_id: string; patient_id: string; email: string } | null> {
  const [r] = await q(`select a.id as account_id, a.patient_id, p.email from portal_accounts a join patients p on p.id = a.patient_id
                        where a.login_id = $1 and a.status = 'active' and p.deleted_at is null and coalesce(trim(p.email), '') <> '' and not p.no_email order by a.activated_at, a.id limit 1`, [loginId]);
  return r ?? null;
}
/**
 * Puts one code email in the outbox (email only, through the messaging rules) and remembers it so its text can be wiped later.
 * The copy in the patient's message history is wiped at once. Returns why nothing was sent when the rules refuse.
 */
async function mailCode(q: Q, who: { orgId: string; userId?: string }, d: { loginId: string | null; accountId: string; patientId: string; kind: 'forgot' | 'second_step' | 'activation'; code: string; storeHash: boolean; expiresAt: Date; text: string }): Promise<{ sent: boolean; reason?: string }> {
  let row: { id: string };
  try { row = await enqueueMessage(q, who, { patient_id: d.patientId, channel: 'email', purpose: 'portal', text: d.text, kind: 'portal code' }); }
  catch (e: any) { if (e instanceof HttpException) return { sent: false, reason: String(e.message) }; throw e; }
  await q('update message_log set body = $2 where outbox_id = $1', [row.id, CODE_MAIL_WIPED]);
  await q('insert into portal_email_codes(org_id, login_id, account_id, kind, code_hash, expires_at, outbox_id) values ($1,$2,$3,$4,$5,$6,$7)', [who.orgId, d.loginId, d.accountId, d.kind, d.storeHash ? codeHash(who.orgId, d.code) : null, d.expiresAt, row.id]);
  return { sent: true };
}
const clinicNames = async (q: Q, orgId: string) => { const [o] = await q('select name, name_ar from organisations where id = $1', [orgId]); return { en: o?.name ?? 'the clinic', ar: o?.name_ar || o?.name || 'العيادة' }; };
/** Sends waiting code emails now instead of at the worker's next round, then wipes the text of those that left. The answer to the patient does not wait for it. */
const sendSoon = (orgId: string) => { void runOutboxOnce({ orgId }).then(() => tx({ orgId }, (q) => wipeCodeMails(q))).catch(() => 0); };

/**
 * Hands an activation code to the patient. The code always goes back to the staff screen for the printed slip, once.
 * With `alsoEmail` it is also sent to the email address in the patient's file, through the outbox (email only: WhatsApp is not used for codes).
 * When the email cannot go (channel off, no address, the patient refused emails) the slip still works and the reason comes back for the screen.
 */
export async function deliverPortalCode(q: Q, staff: Auth, d: { accountId: string; patientId: string; phone: string; code: string; kind: 'activation' | 'reset'; expiresAt: Date; clinicCode: string; alsoEmail?: boolean }): Promise<{ channel: 'slip' | 'slip and email'; code: string; email?: { sent: boolean; reason?: string } }> {
  const shown = pretty(d.code);
  if (!d.alsoEmail) return { channel: 'slip', code: shown };
  const cl = await clinicNames(q, staff.orgId), base = (await loadSettings(q, staff.orgId)).config.public_url, page = base ? `${base}/p/${d.clinicCode}/activate` : '';
  const text = [`كود بوابة المريض في ${cl.ar}: ${shown}`, `الكود صالح ${PORTAL_RULES.codeHours} ساعة ويشتغل مرة واحدة.${page ? ` افتح الصفحة دي واكتب رقم موبايلك والكود: ${page}` : ' افتح عنوان البوابة المكتوب في ورقة العيادة واكتب رقم موبايلك والكود.'}`, '',
    `Your patient portal code at ${cl.en}: ${shown}`, `It is valid for ${PORTAL_RULES.codeHours} hours and works once.${page ? ` Open this page and type your mobile number and the code: ${page}` : ' Open the portal address printed on the clinic slip and type your mobile number and the code.'}`].join('\n');
  const email = await mailCode(q, { orgId: staff.orgId, userId: staff.userId }, { loginId: null, accountId: d.accountId, patientId: d.patientId, kind: 'activation', code: d.code, storeHash: false, expiresAt: d.expiresAt, text });
  if (email.sent) await audit(q, staff, 'create', 'portal_code', d.accountId, `${d.kind} code also sent by email`);
  return { channel: email.sent ? 'slip and email' : 'slip', code: shown, email };
}

async function orgByCode(code: string) {
  const { rows: [o] } = await pool.query('select id, name, name_ar, portal_code, portal_second_step from organisations where portal_code = $1', [String(code ?? '').toLowerCase().slice(0, 40)]);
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
  async clinic(@Param('code') code: string) {
    const o = await orgByCode(code), email = await tx({ orgId: o.id }, async (q) => emailReady(await loadSettings(q, o.id)));
    // `forgot` only says whether this clinic sends email at all, so the page knows whether to show "I forgot my password".
    return { clinic: o.name, clinic_ar: o.name_ar, forgot: email, rules: { password_min: PORTAL_RULES.passwordMin, idle_minutes: PORTAL_RULES.idleMinutes } };
  }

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
        if (dead) await q(`update portal_email_codes set dead_at = now() where account_id = $1 and kind = 'activation' and dead_at is null`, [c.id]);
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
      await q(`update portal_email_codes set used_at = now() where account_id = $1 and kind = 'activation' and used_at is null and dead_at is null`, [acc.id]); await wipeCodeMails(q);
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
    let mailed = false;
    const out = await tx(who, async (q): Promise<{ token?: string; second?: { email: string }; codeError?: boolean } | null> => {
      const [l] = phone ? await q('select * from portal_logins where phone = $1 for update', [phone]) : [];
      const good = checkPassword(pw, l?.password_hash ?? dummy());   // the slow check runs even when the number is unknown
      if (!l) { await audit(q, who, 'login_failed', 'portal_login', undefined, `unknown ${maskPhone(phone)}`); return null; }
      if (l.locked_until && new Date(l.locked_until) > new Date()) { await audit(q, who, 'login_failed', 'portal_login', l.id, 'refused while locked'); return null; }
      if (!good) { const fails = Number(l.fails) + 1, lock = fails >= PORTAL_RULES.maxFails;
        await q('update portal_logins set fails = $2, locked_until = $3, updated_at = now() where id = $1', [l.id, lock ? 0 : fails, lock ? new Date(Date.now() + PORTAL_RULES.lockMinutes * 60000) : null]);
        await audit(q, who, 'login_failed', 'portal_login', l.id, lock ? `locked for ${PORTAL_RULES.lockMinutes} minutes after ${PORTAL_RULES.maxFails} wrong passwords` : `wrong password (${fails} of ${PORTAL_RULES.maxFails})`); return null; }
      const accounts = await q(`select id from portal_accounts where login_id = $1 and status = 'active'`, [l.id]);
      if (!accounts.length) { await audit(q, who, 'login_failed', 'portal_login', l.id, 'no active person on this number'); return null; }
      // Optional second step, when the clinic switched it on and its email channel works: a 6 digit code by email, typed after the right password.
      // A number with no email address in any of its files logs in with the password alone.
      const person = org.portal_second_step && emailReady(await loadSettings(q, org.id)) ? await personWithEmail(q, l.id) : null;
      if (person) {
        await wipeCodeMails(q);
        const typed = String(b?.code ?? '').replace(/\D/g, ''), R = PORTAL_EMAIL_RULES;
        const live = await q(`select * from portal_email_codes where login_id = $1 and kind = 'second_step' and used_at is null and dead_at is null and expires_at > now() order by created_at desc for update`, [l.id]);
        if (!typed) {
          const [n] = await q(`select count(*)::int as hour, coalesce(max(created_at) > now() - make_interval(secs => $2), false) as fresh from portal_email_codes where login_id = $1 and kind = 'second_step' and created_at > now() - interval '1 hour'`, [l.id, R.stepGapSeconds]);
          if (n.fresh && live.length) return { second: { email: maskEmail(person.email) } };   // a code left less than a minute ago: no second email
          if (n.hour >= R.stepPerHour) { await audit(q, who, 'login_failed', 'portal_login', l.id, `second step: no new code, ${R.stepPerHour} were already sent in the last hour`); return { second: { email: maskEmail(person.email) } }; }
          await q(`update portal_email_codes set dead_at = now() where login_id = $1 and kind = 'second_step' and used_at is null and dead_at is null`, [l.id]);
          const code = String(crypto.randomInt(10 ** R.stepDigits)).padStart(R.stepDigits, '0'), cl = await clinicNames(q, org.id);
          const sent = await mailCode(q, who, { loginId: l.id, accountId: person.account_id, patientId: person.patient_id, kind: 'second_step', code, storeHash: true, expiresAt: new Date(Date.now() + R.stepMinutes * 60000),
            text: [`كود الدخول لبوابة المريض في ${cl.ar}: ${code}`, `الكود صالح ${R.stepMinutes} دقايق ويشتغل مرة واحدة. لو مش انت اللي بتحاول تدخل، غيّر كلمة السر.`, '', `Your login code for the patient portal at ${cl.en}: ${code}`, `It is valid for ${R.stepMinutes} minutes and works once. If you are not the one logging in, change your password.`].join('\n') });
          // The email could not go (the patient refused emails a moment ago, or the address is not valid): the password alone opens the portal, as for a file with no address.
          if (sent.sent) { mailed = true; await audit(q, who, 'create', 'portal_code', person.account_id, `second step code sent by email, valid ${R.stepMinutes} minutes`); return { second: { email: maskEmail(person.email) } }; }
          await audit(q, who, 'login', 'portal_login', l.id, `second step skipped, the code email could not be sent: ${sent.reason}`);
        } else {
          const h = codeHash(org.id, typed), hit = live.find((c) => sameText(c.code_hash, h));
          if (!hit) {
            for (const c of live) { const fails = Number(c.fails) + 1, dead = fails >= R.maxFails; await q('update portal_email_codes set fails = $2, dead_at = case when $3 then now() else dead_at end where id = $1', [c.id, fails, dead]); }
            await audit(q, who, 'login_failed', 'portal_login', l.id, live.length ? 'second step: wrong code' : 'second step: no code is waiting'); await wipeCodeMails(q); return { codeError: true };
          }
          await q('update portal_email_codes set used_at = now() where id = $1', [hit.id]); await wipeCodeMails(q);
        }
      }
      const t = crypto.randomBytes(32).toString('base64url'), only = accounts.length === 1 ? accounts[0].id : null;
      await q('update portal_logins set fails = 0, locked_until = null, last_login_at = now(), updated_at = now() where id = $1', [l.id]);
      await q('insert into portal_sessions(org_id, login_id, account_id, token_hash) values ($1,$2,$3,$4)', [org.id, l.id, only, sha(t)]);
      if (only) await q('update portal_accounts set last_login_at = now() where id = $1', [only]);
      await audit(q, who, 'login', 'portal_login', l.id, `portal login, ${accounts.length} ${accounts.length === 1 ? 'person' : 'people'}${person ? ', second step passed' : ''}`);
      return { token: t };
    });
    if (mailed) sendSoon(org.id);
    if (!out) throw new UnauthorizedException(GENERIC_LOGIN);
    if (out.codeError) throw new UnauthorizedException(WRONG_STEP_CODE);
    if (out.second) return { ok: false, second_step: true, email: out.second.email, minutes: PORTAL_EMAIL_RULES.stepMinutes };
    res.cookie(PORTAL_COOKIE, `${org.id}.${out.token}`, cookieOpts(req));
    return { ok: true };
  }

  /**
   * "I forgot my password", without the clinic, by email only. The answer on the page is always the same sentence and takes the same time,
   * whether the number exists or not and whether an email went out or not. At most 3 codes a day per login; a new code cancels the one before it.
   */
  @Public() @Post('portal/c/:code/forgot')
  forgot(@Param('code') clinicCode: string, @Body() b: any, @Req() req: Request) { sameOrigin(req); countTry(req); return floored(() => this.doForgot(clinicCode, b)); }
  private async doForgot(clinicCode: string, b: any) {
    const org = await orgByCode(clinicCode), phone = normPhone(b?.phone), who = { orgId: org.id }, R = PORTAL_EMAIL_RULES;
    const mailed = await tx(who, async (q): Promise<boolean> => {
      await wipeCodeMails(q);
      const nothing = async (loginId: string | undefined, why: string) => { await audit(q, who, 'forgot_password', 'portal_login', loginId, `nothing sent: ${why}`); return false; };
      const [l] = phone ? await q('select id from portal_logins where phone = $1 for update', [phone]) : [];
      if (!l) return nothing(undefined, `no login for ${maskPhone(phone)}`);
      if (!emailReady(await loadSettings(q, org.id))) return nothing(l.id, 'email sending is off in this clinic');
      const [n] = await q(`select count(*)::int as n from portal_email_codes where login_id = $1 and kind = 'forgot' and created_at > now() - interval '24 hours'`, [l.id]);
      if (n.n >= R.forgotPerDay) return nothing(l.id, `${R.forgotPerDay} codes were already sent in the last 24 hours`);
      const person = await personWithEmail(q, l.id);
      if (!person) return nothing(l.id, 'no active person on this number has an email address that accepts emails');
      await q(`update portal_email_codes set dead_at = now() where login_id = $1 and kind = 'forgot' and used_at is null and dead_at is null`, [l.id]); await wipeCodeMails(q);
      const code = newCode(), cl = await clinicNames(q, org.id);
      const sent = await mailCode(q, who, { loginId: l.id, accountId: person.account_id, patientId: person.patient_id, kind: 'forgot', code, storeHash: true, expiresAt: new Date(Date.now() + R.forgotMinutes * 60000),
        text: [`كود تغيير كلمة السر لبوابة المريض في ${cl.ar}: ${pretty(code)}`, `الكود صالح ${R.forgotMinutes} دقيقة ويشتغل مرة واحدة. لو مش انت اللي طلبته، تجاهل الرسالة: كلمة السر هتفضل زي ما هي.`, '',
          `Your code to set a new password for the patient portal at ${cl.en}: ${pretty(code)}`, `It is valid for ${R.forgotMinutes} minutes and works once. If you did not ask for it, ignore this message: your password stays as it is.`].join('\n') });
      if (!sent.sent) return nothing(l.id, String(sent.reason));
      await audit(q, who, 'forgot_password', 'portal_login', l.id, `code sent by email, valid ${R.forgotMinutes} minutes`); return true;
    });
    if (mailed) sendSoon(org.id);
    return { ok: true, message: FORGOT_ANSWER };
  }
  /** The code from the email, the mobile number and a new password. Every session of the number ends; the patient then logs in the normal way. */
  @Public() @Post('portal/c/:code/reset')
  reset(@Param('code') clinicCode: string, @Body() b: any, @Req() req: Request) { sameOrigin(req); countTry(req); return floored(() => this.doReset(clinicCode, b)); }
  private async doReset(clinicCode: string, b: any) {
    const org = await orgByCode(clinicCode), phone = normPhone(b?.phone), pw = b?.password, bad = passwordProblem(pw, phone), who = { orgId: org.id }, R = PORTAL_EMAIL_RULES; if (bad) throw new BadRequestException(bad);
    const newHash = hashPassword(pw);   // the slow step runs on every path, right code or wrong
    let mailed = false;
    const ok = await tx(who, async (q): Promise<boolean> => {
      const [l] = phone ? await q('select id from portal_logins where phone = $1 for update', [phone]) : [];
      const live = l ? await q(`select * from portal_email_codes where login_id = $1 and kind = 'forgot' and used_at is null and dead_at is null and expires_at > now() order by created_at desc for update`, [l.id]) : [];
      const h = codeHash(org.id, b?.code), hit = live.find((c) => sameText(c.code_hash, h));
      if (!hit) {
        for (const c of live) { const fails = Number(c.fails) + 1, dead = fails >= R.maxFails; await q('update portal_email_codes set fails = $2, dead_at = case when $3 then now() else dead_at end where id = $1', [c.id, fails, dead]);
          await audit(q, who, 'reset_failed', 'portal_login', l.id, dead ? `wrong code; the code was cancelled after ${R.maxFails} wrong tries` : `wrong code (${fails} of ${R.maxFails})`); }
        if (!live.length) await audit(q, who, 'reset_failed', 'portal_login', l?.id, l ? 'no code is waiting for this number' : `no login for ${maskPhone(phone)}`);
        await wipeCodeMails(q); return false;
      }
      await q('update portal_logins set password_hash = $2, password_changed_at = now(), fails = 0, locked_until = null, updated_at = now() where id = $1', [l.id, newHash]);
      const ended = await q(`update portal_sessions set ended_at = now(), ended_why = 'password set again with a code sent by email' where login_id = $1 and ended_at is null returning id`, [l.id]);
      await q('update portal_email_codes set used_at = now() where id = $1', [hit.id]);
      await q(`update portal_email_codes set dead_at = now() where login_id = $1 and kind in ('forgot','second_step') and used_at is null and dead_at is null`, [l.id]); await wipeCodeMails(q);
      await audit(q, who, 'update', 'portal_login', l.id, `password set again by the patient with a code sent by email; ${ended.length} sessions ended`);
      // The patient is told that the password changed. The message holds no code and no password.
      const cl = await clinicNames(q, org.id);
      try { await enqueueMessage(q, who, { patient_id: hit.account_id ? (await q('select patient_id from portal_accounts where id = $1', [hit.account_id]))[0].patient_id : '', channel: 'email', purpose: 'portal', kind: 'portal notice',
        text: [`كلمة السر لبوابة المريض في ${cl.ar} اتغيرت دلوقتي. لو مش انت اللي غيرتها، كلم العيادة.`, '', `The password of your patient portal account at ${cl.en} was just changed. If this was not you, call the clinic.`].join('\n') }); mailed = true; }
      catch (e: any) { if (!(e instanceof HttpException)) throw e; }
      return true;
    });
    if (mailed) sendSoon(org.id);
    if (!ok) throw new BadRequestException(GENERIC_RESET);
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
      // Whether the code can also go by email: the clinic's email channel is on, the file has an address, and the patient did not refuse emails.
      const [p] = await q(`select coalesce(trim(email), '') <> '' as has, no_email as refused from patients where id = $1`, [id]);
      return { clinic_code: o.portal_code, account: r ?? null, email: { on: emailReady(await loadSettings(q, a.orgId)), has: !!p?.has, refused: !!p?.refused } }; });
  }
  /** A new activation code for this patient. For an active account it is a reset code: it sets the password again. The code is shown once, here. */
  @Perm('portal.manage') @Post('patients/:id/portal-account')
  async issue(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const out = await tx(a, async (q) => {
      const [p] = await q('select p.id, pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null', [id]); if (!p) throw new NotFoundException();
      const phone = normPhone(p.phone); if (!phone) throw new BadRequestException("Add the patient's mobile number to the file first");
      const [o] = await q('select portal_code from organisations where id = $1', [a.orgId]);
      let [acc] = await q('select * from portal_accounts where patient_id = $1 for update', [id]);
      if (acc?.status === 'disabled') throw new BadRequestException('This portal account is disabled. Enable it first.');
      if (!acc) [acc] = await q('insert into portal_accounts(org_id, patient_id, phone, created_by) values ($1,$2,$3,$4) returning *', [a.orgId, id, phone, a.userId]);
      // The number in the file changed: the account leaves the old login and starts again on the new number.
      if (acc.phone !== phone) { if (acc.login_id) await q(`update portal_sessions set ended_at = now(), ended_why = 'mobile number changed' where account_id = $1 and ended_at is null`, [acc.id]); acc.status = 'pending'; acc.login_id = null; }
      const kind: 'activation' | 'reset' = acc.status === 'active' && acc.login_id ? 'reset' : 'activation', code = newCode(), expiresAt = new Date(Date.now() + PORTAL_RULES.codeHours * 3600000);
      // A code that was emailed before stops working now, so its email is wiped.
      await q(`update portal_email_codes set dead_at = now() where account_id = $1 and kind = 'activation' and used_at is null and dead_at is null`, [acc.id]); await wipeCodeMails(q);
      await q('update portal_accounts set phone = $2, status = $3, login_id = $4, code_hash = $5, code_kind = $6, code_expires_at = $7, code_fails = 0, code_issued_by = $8, code_issued_at = now(), updated_at = now() where id = $1', [acc.id, phone, acc.status, acc.login_id, codeHash(a.orgId, code), kind, expiresAt, a.userId]);
      const [sh] = await q(`select count(*)::int as n from portal_accounts where phone = $1 and id <> $2 and status = 'active'`, [phone, acc.id]);
      await audit(q, a, 'create', 'portal_code', acc.id, `${kind} code issued, valid ${PORTAL_RULES.codeHours} hours`);
      const sent = await deliverPortalCode(q, a, { accountId: acc.id, patientId: id, phone, code, kind, expiresAt, clinicCode: o.portal_code, alsoEmail: !!b?.email });
      return { ...sent, kind, expires_at: expiresAt, clinic_code: o.portal_code, phone_end: phone.slice(-3), shared_active: sh.n };
    });
    if (out.email?.sent) sendSoon(a.orgId);
    return out;
  }
  /** The clinic's choices for the portal login, and whether email can be used for codes at all. */
  @Perm('portal.manage', 'portal.view') @Get('portal-settings')
  settings(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => { const [o] = await q('select portal_second_step from organisations where id = $1', [a.orgId]);
      return { second_step: !!o.portal_second_step, email_on: emailReady(await loadSettings(q, a.orgId)), rules: PORTAL_EMAIL_RULES }; });
  }
  @Perm('portal.manage') @Post('portal-settings')
  saveSettings(@CurrentAuth() a: Auth, @Body() b: any) {
    return tx(a, async (q) => { const on = !!b?.second_step, [o] = await q('select portal_second_step from organisations where id = $1', [a.orgId]);
      if (on !== !!o.portal_second_step) { await q('update organisations set portal_second_step = $2 where id = $1', [a.orgId, on]); await audit(q, a, 'update', 'portal_settings', a.orgId, `second step by email at portal login: ${on ? 'on' : 'off'}`); }
      return { second_step: on, email_on: emailReady(await loadSettings(q, a.orgId)), rules: PORTAL_EMAIL_RULES }; });
  }
  @Perm('portal.manage') @Post('portal-accounts/:id/disable')
  disable(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [acc] = await q('select * from portal_accounts where id = $1 for update', [id]); if (!acc) throw new NotFoundException();
      await q(`update portal_accounts set status = 'disabled', disabled_at = now(), code_hash = null, updated_at = now() where id = $1`, [id]);
      await q(`update portal_email_codes set dead_at = now() where account_id = $1 and used_at is null and dead_at is null`, [id]); await wipeCodeMails(q); if (acc.login_id) await endSessions(q, acc.login_id, 'a portal account on this number was disabled');
      await audit(q, a, 'update', 'portal_account', id, 'disabled by the clinic'); return { status: 'disabled' }; });
  }
  @Perm('portal.manage') @Post('portal-accounts/:id/enable')
  enable(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [acc] = await q('select * from portal_accounts where id = $1 for update', [id]); if (!acc) throw new NotFoundException(); if (acc.status !== 'disabled') throw new BadRequestException('This account is not disabled');
      const status = acc.login_id ? 'active' : 'pending'; await q('update portal_accounts set status = $2, disabled_at = null, updated_at = now() where id = $1', [id, status]);
      await audit(q, a, 'update', 'portal_account', id, `enabled again by the clinic (${status === 'active' ? 'the old password works' : 'needs a new code'})`); return { status }; });
  }
}
