/**
 * Sending email and WhatsApp from inside the system.
 *
 * One outbox: every message the system sends is a row of msg_outbox, written by `enqueueMessage` after the rules below pass.
 * A worker inside the server (`runOutboxOnce`, started on a timer by main.ts) claims queued rows inside a transaction, so a row is never sent twice,
 * hands each one to its transport, retries a temporary failure twice with a growing wait, and writes the result and an audit line.
 *
 * Email goes through the clinic's own mailbox (SMTP, with nodemailer): free. WhatsApp goes through Meta's official Cloud API and is OFF until the
 * owner enters his own Meta credentials, because Meta charges per delivered message. No unofficial WhatsApp library is used.
 *
 * Rules checked before a row is written:
 *   1. the channel is set up and switched on;
 *   2. a patient who opted out of a channel gets nothing on it; a patient who refused offers (no_marketing) never gets a campaign message;
 *   3. no address or number means a clear refusal, never a silent skip;
 *   4. WhatsApp free text only inside the 24 hours after the patient wrote; outside it an approved template is used, or the message is refused;
 *   5. a campaign email always carries an unsubscribe link that works without login.
 * Rules applied by the worker: campaign messages wait during quiet hours, the limit per minute, and the daily limit of the clinic.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as nodemailer from 'nodemailer';
import { pool, tx } from '../db/db';
import { audit, secretKey } from '../core/auth';
import { open, seal } from '../core/totp';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
export type Channel = 'email' | 'whatsapp';
export type Purpose = 'reminder' | 'campaign' | 'plan_link' | 'portal' | 'invoice' | 'free_text' | 'test';
export const PURPOSES: Purpose[] = ['reminder', 'campaign', 'plan_link', 'portal', 'invoice', 'free_text', 'test'];
export const STATES = ['queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'cancelled'] as const;
export type MessageInput = {
  patient_id: string; channel: Channel; to?: string; subject?: string; text: string; purpose: Purpose;
  template?: string; vars?: Record<string, string | number>; ref?: string;
  kind?: string;   // optional label for the message log (the reminder list it came from); defaults to the purpose
};
export type OutboxRow = {
  id: string; org_id: string; branch_id: string | null; patient_id: string | null; channel: Channel; to_addr: string; subject: string | null; body: string;
  template: string | null; vars: any; purpose: Purpose; ref_id: string | null; state: (typeof STATES)[number]; reason: string | null; tries: number;
  next_try_at: Date; provider_id: string | null; created_by: string | null; created_at: Date; sent_at: Date | null;
};
export type WaTemplate = { name: string; lang: string; purpose: string; params: string[] };
export type Config = {
  public_url: string; per_minute: number; daily_limit: number; quiet_from: string; quiet_to: string; country_code: string;
  email: { on: boolean; host: string; port: number; security: 'starttls' | 'tls' | 'none'; user: string; from_name: string; from_addr: string; reply_to: string };
  whatsapp: { on: boolean; phone_id: string; version: string; templates: WaTemplate[] };
};
export const SECRET_NAMES = ['smtp_pass', 'wa_token', 'wa_app_secret', 'wa_verify'] as const;
type SecretName = (typeof SECRET_NAMES)[number];
export const MAX_TRIES = 3;

const DEFAULTS: Config = {
  public_url: '', per_minute: 20, daily_limit: 500, quiet_from: '21:00', quiet_to: '09:00', country_code: '20',
  email: { on: false, host: '', port: 587, security: 'starttls', user: '', from_name: '', from_addr: '', reply_to: '' },
  whatsapp: { on: false, phone_id: '', version: 'v26.0', templates: [] },
};
const key = () => secretKey('messaging');
const who = (a: { orgId: string; userId?: string | null }) => ({ orgId: a.orgId, userId: a.userId ?? undefined });
const str = (v: any, max = 300) => String(v ?? '').trim().slice(0, max);
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/, HM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isArabic = (s: string) => /[؀-ۿ]/.test(s);

// ---------- settings

/** What IT typed, cleaned. Unknown keys are dropped; numbers are kept inside sane bounds. */
export function cleanConfig(b: any, old: Config = DEFAULTS): Config {
  const e = b?.email ?? {}, w = b?.whatsapp ?? {}, num = (v: any, d: number, lo: number, hi: number) => (Number.isFinite(Number(v)) && v !== '' && v !== null && v !== undefined ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
  const hm = (v: any, d: string) => (HM.test(String(v ?? '')) ? String(v) : d);
  const c: Config = {
    public_url: str(b?.public_url ?? old.public_url, 200).replace(/\/+$/, ''), per_minute: num(b?.per_minute, old.per_minute, 1, 120), daily_limit: num(b?.daily_limit, old.daily_limit, 1, 20000),
    quiet_from: hm(b?.quiet_from, old.quiet_from), quiet_to: hm(b?.quiet_to, old.quiet_to), country_code: str(b?.country_code ?? old.country_code, 4).replace(/\D/g, '') || '20',
    email: { on: !!(e.on ?? old.email.on), host: str(e.host ?? old.email.host, 200), port: num(e.port, old.email.port, 1, 65535), security: ['starttls', 'tls', 'none'].includes(e.security) ? e.security : old.email.security,
      user: str(e.user ?? old.email.user, 200), from_name: str(e.from_name ?? old.email.from_name, 120), from_addr: str(e.from_addr ?? old.email.from_addr, 200).toLowerCase(), reply_to: str(e.reply_to ?? old.email.reply_to, 200).toLowerCase() },
    whatsapp: { on: !!(w.on ?? old.whatsapp.on), phone_id: str(w.phone_id ?? old.whatsapp.phone_id, 40).replace(/\D/g, ''), version: /^v\d{1,3}\.\d$/.test(str(w.version)) ? str(w.version) : old.whatsapp.version,
      templates: (Array.isArray(w.templates) ? w.templates : old.whatsapp.templates).slice(0, 40).map((x: any) => ({ name: str(x?.name, 100).toLowerCase(), lang: str(x?.lang, 10) || 'ar', purpose: PURPOSES.includes(x?.purpose) ? x.purpose : 'free_text',
        params: (Array.isArray(x?.params) ? x.params : String(x?.params ?? '').split(',')).map((p: any) => str(p, 30).toLowerCase()).filter(Boolean).slice(0, 10) })).filter((x: WaTemplate) => /^[a-z0-9_]+$/.test(x.name)) },
  };
  if (c.public_url && !/^https?:\/\/[^\s/]+/.test(c.public_url)) throw new BadRequestException('The public address of the system must start with http:// or https://');
  if (c.email.from_addr && !EMAIL.test(c.email.from_addr)) throw new BadRequestException('The sender address is not an email address');
  if (c.email.reply_to && !EMAIL.test(c.email.reply_to)) throw new BadRequestException('The reply address is not an email address');
  return c;
}
export type Settings = { config: Config; sealed: Partial<Record<SecretName, string>>; set: Record<SecretName, boolean>; hook: string | null };
export async function loadSettings(q: Q, orgId: string): Promise<Settings> {
  const [s] = await q('select config, secrets from msg_settings where org_id = $1', [orgId]);
  const [h] = await q('select hook from msg_hooks where org_id = $1', [orgId]);
  const sealed = (s?.secrets ?? {}) as Settings['sealed'];
  return { config: cleanConfig(s?.config ?? {}, DEFAULTS), sealed, set: Object.fromEntries(SECRET_NAMES.map((n) => [n, !!sealed[n]])) as any, hook: h?.hook ?? null };
}
/** Reads one secret back for sending. Only the transports and the webhook call this; no endpoint returns the value. */
export const secretOf = (s: Settings, name: SecretName): string => { try { return s.sealed[name] ? open(key(), s.sealed[name]!).toString('utf8') : ''; } catch { return ''; } };
/** Saves the settings. A secret is replaced only when a new value is typed, and removed only when asked. Secret values never reach the audit log. */
export async function saveSettings(q: Q, a: { orgId: string; userId?: string | null }, b: any) {
  const old = await loadSettings(q, a.orgId), config = cleanConfig(b, old.config), sealed = { ...old.sealed }, changed: string[] = [];
  for (const n of SECRET_NAMES) {
    if (b?.clear?.[n]) { if (sealed[n]) changed.push(`${n} removed`); delete sealed[n]; }
    else if (typeof b?.secrets?.[n] === 'string' && b.secrets[n].trim()) { sealed[n] = seal(key(), Buffer.from(b.secrets[n].trim().slice(0, 2000), 'utf8')); changed.push(`${n} replaced`); }
  }
  await q(`insert into msg_settings(org_id, config, secrets, updated_by) values ($1, $2::jsonb, $3::jsonb, $4) on conflict (org_id) do update set config = excluded.config, secrets = excluded.secrets, updated_by = excluded.updated_by, updated_at = now()`, [a.orgId, JSON.stringify(config), JSON.stringify(sealed), a.userId ?? null]);
  await pool.query('insert into msg_hooks(hook, org_id) values ($1, $2) on conflict (org_id) do nothing', [crypto.randomBytes(18).toString('base64url'), a.orgId]);
  const diff = (['public_url', 'per_minute', 'daily_limit', 'quiet_from', 'quiet_to', 'country_code'] as const).filter((k) => config[k] !== old.config[k]).map((k) => `${k} = ${config[k]}`);
  if (JSON.stringify(config.email) !== JSON.stringify(old.config.email)) diff.push(`email ${config.email.on ? 'on' : 'off'}, server ${config.email.host}:${config.email.port}, sender ${config.email.from_addr}`);
  if (JSON.stringify(config.whatsapp) !== JSON.stringify(old.config.whatsapp)) diff.push(`whatsapp ${config.whatsapp.on ? 'on' : 'off'}, number id ${config.whatsapp.phone_id}, ${config.whatsapp.templates.length} templates`);
  await audit(q, who(a), 'update', 'messaging_settings', a.orgId, [...diff, ...changed].join('; ').slice(0, 900) || 'saved without changes');
  return loadSettings(q, a.orgId);
}
export const emailReady = (s: Settings) => s.config.email.on && !!s.config.email.host && !!s.config.email.from_addr && (!s.config.email.user || s.set.smtp_pass);
export const whatsappReady = (s: Settings) => s.config.whatsapp.on && !!s.config.whatsapp.phone_id && s.set.wa_token;
export const channelReady = (s: Settings, ch: Channel) => (ch === 'email' ? emailReady(s) : whatsappReady(s));

// ---------- small helpers: phone numbers, clinic time, the unsubscribe token

/** A mobile number in the international form WhatsApp needs. A local number (010...) gets the clinic's country code. */
export function intlPhone(raw: string, countryCode = '20'): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  const plus = String(raw ?? '').trim().startsWith('+');
  if (d.startsWith('00')) d = d.slice(2); else if (!plus && d.startsWith('0')) d = countryCode + d.slice(1); else if (!plus && d.length <= 10) d = countryCode + d;
  return d.length >= 10 && d.length <= 15 ? `+${d}` : null;
}
const clock = (tz: string, at = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(at).replace(/^24/, '00');
/** Quiet hours hold campaign messages only. "21:00 to 09:00" runs over midnight; equal times mean no quiet hours. */
export function inQuietHours(c: Pick<Config, 'quiet_from' | 'quiet_to'>, tz: string, at = new Date()): boolean {
  const t = clock(tz, at), f = c.quiet_from, to = c.quiet_to;
  return f === to ? false : f < to ? t >= f && t < to : t >= f || t < to;
}
const b64 = (b: Buffer) => b.toString('base64url');
/** A link that stops one channel for one patient without login. It is signed with a key that never leaves the machine, so it cannot be guessed or changed. */
export function unsubscribeToken(orgId: string, patientId: string, channel: Channel): string {
  const p = b64(Buffer.from(`${orgId}:${patientId}:${channel}`));
  return `${p}.${b64(crypto.createHmac('sha256', secretKey('unsubscribe')).update(p).digest().subarray(0, 18))}`;
}
export function readUnsubscribeToken(token: string): { orgId: string; patientId: string; channel: Channel } | null {
  const [p, sig] = String(token ?? '').split('.'); if (!p || !sig) return null;
  const want = b64(crypto.createHmac('sha256', secretKey('unsubscribe')).update(p).digest().subarray(0, 18));
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  const [orgId, patientId, channel] = Buffer.from(p, 'base64url').toString().split(':');
  return /^[0-9a-f-]{36}$/.test(orgId ?? '') && /^[0-9a-f-]{36}$/.test(patientId ?? '') && (channel === 'email' || channel === 'whatsapp') ? { orgId, patientId, channel } : null;
}
const SUBJECTS: Record<string, [string, string]> = {
  reminder: ['Appointment reminder', 'تذكير بميعادك'], campaign: ['News from the clinic', 'جديد العيادة'], plan_link: ['Your treatment plan', 'خطة العلاج بتاعتك'],
  portal: ['Your page at the clinic', 'صفحتك في العيادة'], invoice: ['Your invoice', 'فاتورتك'], free_text: ['A message from the clinic', 'رسالة من العيادة'], test: ['Test message', 'رسالة تجربة'],
};

// ---------- the one way in for every module

/** True when this number wrote to the clinic on WhatsApp in the last 24 hours, which is when WhatsApp allows free text. */
async function windowOpen(q: Q, to: string) {
  return !!(await q(`select 1 from msg_inbound where channel = 'whatsapp' and right(from_addr, 10) = right($1, 10) and received_at > now() - interval '24 hours' limit 1`, [to.replace(/\D/g, '')])).length;
}
/**
 * Puts one message in the outbox after checking the rules, and returns the new row. Call it inside the caller's transaction (`tx(a, (q) => ...)`).
 * A refusal is a BadRequestException with a sentence a receptionist can read; nothing is written then.
 */
export async function enqueueMessage(q: Q, a: { orgId: string; userId?: string | null }, m: MessageInput): Promise<OutboxRow> {
  if (m.channel !== 'email' && m.channel !== 'whatsapp') throw new BadRequestException('Choose email or WhatsApp');
  if (!PURPOSES.includes(m.purpose)) throw new BadRequestException('Unknown kind of message');
  const text = String(m.text ?? '').trim(); if (!text) throw new BadRequestException('The message is empty');
  if (text.length > 4000) throw new BadRequestException('The message is longer than 4,000 characters');
  const s = await loadSettings(q, a.orgId), cfg = s.config;
  if (!channelReady(s, m.channel)) throw new BadRequestException(m.channel === 'email' ? 'Email sending is not set up. IT sets it up in Settings, Messaging' : 'WhatsApp sending from the system is switched off. IT sets it up in Settings, Messaging');
  const [p] = await q(`select p.id, p.branch_id, p.email, p.email_bad, p.no_marketing, p.no_email, p.no_whatsapp, pe.full_name, pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null`, [m.patient_id]);
  if (!p) throw new NotFoundException('Patient not found');
  if (m.channel === 'email' ? p.no_email : p.no_whatsapp) throw new BadRequestException(m.channel === 'email' ? 'This patient asked not to get emails' : 'This patient asked not to get WhatsApp messages');
  if (m.purpose === 'campaign' && p.no_marketing) throw new BadRequestException('This patient asked not to get offers');
  let to: string;
  if (m.channel === 'email') { to = String(m.to ?? p.email ?? '').trim().toLowerCase(); if (!to) throw new BadRequestException('This patient has no email address'); if (!EMAIL.test(to)) throw new BadRequestException('The email address of this patient is not valid');
    // a mail server reported this address as not existing (see inbox.ts): nothing more goes to it until staff correct it in the patient file
    if (p.email_bad && to === String(p.email ?? '').trim().toLowerCase()) throw new BadRequestException('The last email to this address came back as not deliverable. Correct the address in the patient file first'); }
  else { const raw = String(m.to ?? p.phone ?? '').trim(); if (!raw) throw new BadRequestException('This patient has no mobile number'); const n = intlPhone(raw, cfg.country_code); if (!n) throw new BadRequestException('The mobile number of this patient is not valid'); to = n; }
  const ar = isArabic(text), [org] = await q('select name, name_ar from organisations where id = $1', [a.orgId]);
  let template: string | null = null, vars: any = {};
  if (m.channel === 'whatsapp' && !(await windowOpen(q, to))) {
    const list = cfg.whatsapp.templates, tp = m.template ? list.find((x) => x.name === m.template) : list.find((x) => x.purpose === m.purpose && x.lang.startsWith(ar ? 'ar' : 'en')) ?? list.find((x) => x.purpose === m.purpose);
    if (!tp) throw new BadRequestException(m.template ? 'This WhatsApp template is not in the list of approved templates' : 'WhatsApp allows free text only in the 24 hours after the patient wrote. Outside that it needs an approved template, and none is listed for this kind of message');
    const known: Record<string, any> = { name: p.full_name, first_name: String(p.full_name).split(' ')[0], clinic: (ar && org?.name_ar) || org?.name, text, link: (text.match(/https?:\/\/\S+/) ?? [''])[0] };
    if (m.ref && tp.params.some((k) => ['date', 'time', 'doctor'].includes(k))) {
      const [ap] = await q(`select to_char(ap.starts_at at time zone 'Africa/Cairo', 'DD/MM/YYYY') as date, to_char(ap.starts_at at time zone 'Africa/Cairo', 'HH24:MI') as time, d.name as doctor, d.name_ar as doctor_ar from appointments ap left join users d on d.id = ap.doctor_id where ap.id = $1`, [m.ref]);
      if (ap) Object.assign(known, { date: ap.date, time: ap.time, doctor: (ar && ap.doctor_ar) || ap.doctor || '' });
    }
    const all = { ...known, ...(m.vars ?? {}) }, missing = tp.params.filter((k) => all[k] === undefined || all[k] === null || String(all[k]) === '');
    if (missing.length) throw new BadRequestException(`The WhatsApp template "${tp.name}" needs a value for: ${missing.join(', ')}`);
    template = tp.name; vars = { lang: tp.lang, values: tp.params.map((k) => String(all[k]).slice(0, 1000)) };
  }
  if (m.channel === 'email' && m.purpose === 'campaign' && !cfg.public_url) throw new BadRequestException('A campaign email needs an unsubscribe link. IT must first write the public address of the system in Settings, Messaging');
  const subject = m.channel === 'email' ? str(m.subject, 200) || `${(ar && org?.name_ar) || org?.name}: ${SUBJECTS[m.purpose][ar ? 1 : 0]}` : null;
  const [row] = await q(`insert into msg_outbox(org_id, branch_id, patient_id, channel, to_addr, subject, body, template, vars, purpose, ref_id, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12) returning *`,
    [a.orgId, p.branch_id, p.id, m.channel, to, subject, text, template, JSON.stringify(vars), m.purpose, m.ref || null, a.userId ?? null]);
  await q(`insert into message_log(org_id, patient_id, ref_id, kind, channel, phone, body, created_by, outbox_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [a.orgId, p.id, m.ref || null, str(m.kind, 40) || m.purpose, m.channel, to, text.slice(0, 2000), a.userId ?? null, row.id]);
  await audit(q, who(a), 'create', 'message', row.id, `${m.channel} ${m.purpose} queued for the outbox`);
  return row as OutboxRow;
}

// ---------- transports

/** A failure with a sentence for the outbox screen. `again` says whether trying later can help. */
export class SendError extends Error { constructor(message: string, public again: boolean) { super(message); } }
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
type OrgInfo = { id: string; name: string; name_ar: string | null; timezone: string; settings: any };

/** The email as it leaves: plain text, a simple branded page, and for a campaign the unsubscribe line, link and headers. */
export function buildEmail(org: OrgInfo, cfg: Config, row: Pick<OutboxRow, 'to_addr' | 'subject' | 'body' | 'purpose' | 'patient_id' | 'org_id'>) {
  const ar = isArabic(row.body), clinic = (ar && org.name_ar) || org.name, st = org.settings ?? {}, address = (ar && st.address_ar) || st.address || '', phone = st.phone || '';
  const unsub = row.purpose === 'campaign' && row.patient_id && cfg.public_url ? `${cfg.public_url}/api/pub/unsubscribe/${unsubscribeToken(row.org_id, row.patient_id, 'email')}` : '';
  const foot = [clinic, address, phone].filter(Boolean).join(' · ');
  const why = row.purpose === 'campaign' ? (ar ? 'لو مش عايز توصلك إيميلات من العيادة تاني، دوس هنا' : 'To stop emails from the clinic, use this link') : ar ? `الرسالة دي وصلتك لأنك مريض في ${clinic}.` : `You get this message because you are a patient of ${clinic}.`;
  const text = `${row.body}\n\n${foot}\n${why}${unsub ? `: ${unsub}` : ''}\n`;
  const body = esc(row.body).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#0F766E">$1</a>').replace(/\n/g, '<br>');
  const logo = cfg.public_url ? `<img src="${esc(cfg.public_url)}/brand/mark-512.png" width="36" height="36" alt="" style="vertical-align:middle;border:0">&nbsp;&nbsp;` : '';
  const html = `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#F3F6F7;font-family:'IBM Plex Sans Arabic','IBM Plex Sans',Tahoma,Arial,sans-serif;color:#16202A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F6F7"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#FFFFFF;border:1px solid #DDE3E8;border-radius:10px" dir="${ar ? 'rtl' : 'ltr'}">
<tr><td style="padding:18px 24px;border-bottom:3px solid #0F766E;font-size:18px;font-weight:600;color:#0B5750">${logo}${esc(clinic)}</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.7">${body}</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #E8ECF0;font-size:12px;line-height:1.6;color:#55616E">${esc(foot)}<br>${unsub ? `<a href="${esc(unsub)}" style="color:#55616E">${esc(why)}</a>` : esc(why)}</td></tr>
</table></td></tr></table></body></html>`;
  const headers: Record<string, string> = unsub ? { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : {};
  return { subject: row.subject || clinic, text, html, headers, unsubscribe: unsub };
}
function mailError(e: any, cfg: Config): SendError {
  const code = String(e?.code ?? ''), rc = Number(e?.responseCode ?? 0), said = String(e?.response ?? e?.message ?? '').replace(/\s+/g, ' ').slice(0, 300);
  if (code === 'EAUTH' || rc === 535 || rc === 534) return new SendError('The mail server refused the user name or the password', false);
  if (code === 'ETLS') return new SendError('The mail server does not offer a protected connection (TLS). Check the port and the security choice', false);
  if (rc >= 500) return new SendError(`The mail server refused the message: ${said}`, false);
  if (rc >= 400) return new SendError(`The mail server asked to try again later: ${said}`, true);
  return new SendError(`Could not reach the mail server ${cfg.email.host}:${cfg.email.port}: ${said}`, true);
}
export async function sendEmail(s: Settings, org: OrgInfo, row: Pick<OutboxRow, 'to_addr' | 'subject' | 'body' | 'purpose' | 'patient_id' | 'org_id'>): Promise<string> {
  const e = s.config.email, m = buildEmail(org, s.config, row);
  const t = nodemailer.createTransport({ host: e.host, port: e.port, secure: e.security === 'tls', requireTLS: e.security === 'starttls', ignoreTLS: e.security === 'none',
    auth: e.user ? { user: e.user, pass: secretOf(s, 'smtp_pass') } : undefined, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 } as any);
  try {
    const info: any = await t.sendMail({ from: { name: e.from_name || org.name, address: e.from_addr }, to: row.to_addr, replyTo: e.reply_to || undefined, subject: m.subject, text: m.text, html: m.html, headers: m.headers });
    if (info.rejected?.length) throw Object.assign(new Error(`address refused: ${info.rejected.join(', ')}`), { responseCode: 550, response: `address refused: ${info.rejected.join(', ')}` });
    return String(info.messageId ?? '');
  } catch (err) { throw err instanceof SendError ? err : mailError(err, s.config); } finally { t.close(); }
}
/** Meta's Cloud API. The address can be pointed elsewhere for tests with DH_WA_BASE. */
export const waBase = () => (process.env.DH_WA_BASE || 'https://graph.facebook.com').replace(/\/+$/, '');
const WA_AGAIN = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 133004]);
export async function sendWhatsApp(s: Settings, row: Pick<OutboxRow, 'to_addr' | 'body' | 'template' | 'vars'>): Promise<string> {
  const w = s.config.whatsapp, values: string[] = row.vars?.values ?? [];
  const body = row.template
    ? { messaging_product: 'whatsapp', recipient_type: 'individual', to: row.to_addr, type: 'template', template: { name: row.template, language: { code: row.vars?.lang || 'ar' }, components: values.length ? [{ type: 'body', parameters: values.map((v) => ({ type: 'text', text: v })) }] : [] } }
    : { messaging_product: 'whatsapp', recipient_type: 'individual', to: row.to_addr, type: 'text', text: { preview_url: false, body: row.body } };
  let r: Response;
  try { r = await fetch(`${waBase()}/${w.version}/${w.phone_id}/messages`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secretOf(s, 'wa_token')}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }); }
  catch (e: any) { throw new SendError(`Could not reach WhatsApp: ${String(e?.cause?.code ?? e?.message ?? e).slice(0, 200)}`, true); }
  const txt = await r.text(); let j: any = {}; try { j = JSON.parse(txt); } catch { /* not JSON */ }
  if (r.ok && j?.messages?.[0]?.id) return String(j.messages[0].id);
  const er = j?.error ?? {}, code = Number(er.code ?? 0), detail = [er.message, er.error_data?.details].filter(Boolean).join('. ').slice(0, 300) || txt.slice(0, 200) || `HTTP ${r.status}`;
  throw new SendError(`WhatsApp refused the message${code ? ` (code ${code})` : ''}: ${detail}`, r.status === 429 || r.status >= 500 || WA_AGAIN.has(code));
}

// ---------- the worker

const backoffSeconds = () => String(process.env.DH_MSG_BACKOFF_SEC || '60,300').split(',').map((x) => Math.max(0, Number(x) || 0));
/** Sends one already claimed row and writes what happened. */
async function deliver(row: OutboxRow, s: Settings, org: OrgInfo): Promise<'sent' | 'retry' | 'failed'> {
  let id = '', err: SendError | null = null;
  try { id = row.channel === 'email' ? await sendEmail(s, org, row) : await sendWhatsApp(s, row); }
  catch (e: any) { err = e instanceof SendError ? e : new SendError(String(e?.message ?? e).slice(0, 300), true); }
  return tx({ orgId: row.org_id }, async (q) => {
    if (!err) {
      await q(`update msg_outbox set state = 'sent', sent_at = now(), provider_id = $2, reason = null, updated_at = now() where id = $1 and state = 'sending'`, [row.id, id || null]);
      await audit(q, { orgId: row.org_id, userId: row.created_by ?? undefined }, 'send', 'message', row.id, `${row.channel} ${row.purpose} handed to ${row.channel === 'email' ? 'the mail server' : 'WhatsApp'} (try ${row.tries})`); return 'sent';
    }
    const again = err.again && row.tries < MAX_TRIES, wait = backoffSeconds()[Math.min(row.tries, backoffSeconds().length) - 1] ?? 300;
    await q(`update msg_outbox set state = $2, reason = $3, next_try_at = now() + make_interval(secs => $4), updated_at = now() where id = $1 and state = 'sending'`, [row.id, again ? 'queued' : 'failed', err.message.slice(0, 500), again ? wait : 0]);
    await audit(q, { orgId: row.org_id, userId: row.created_by ?? undefined }, 'send_failed', 'message', row.id, `${row.channel} ${row.purpose}, try ${row.tries} of ${MAX_TRIES}${again ? ', will try again' : ', stopped'}: ${err.message}`.slice(0, 900)); return again ? 'retry' : 'failed';
  });
}
const STALE = 'The server stopped while this message was being sent, so it is not known whether it left. Check with the patient before sending it again';
/**
 * One round of the worker. For each clinic that has messaging settings: rows stuck in "sending" for ten minutes are closed as failed (never sent again
 * by themselves), then a few queued rows are claimed inside a transaction (two workers can never claim the same row) and sent one by one.
 */
export async function runOutboxOnce(opts: { orgId?: string; batch?: number } = {}): Promise<{ claimed: number; sent: number; retry: number; failed: number }> {
  const out = { claimed: 0, sent: 0, retry: 0, failed: 0 };
  const orgs: string[] = opts.orgId ? [opts.orgId] : (await pool.query('select org_id from msg_hooks')).rows.map((r) => r.org_id);
  for (const orgId of orgs) {
    const got = await tx({ orgId }, async (q) => {
      for (const st of await q(`update msg_outbox set state = 'failed', reason = $1, updated_at = now() where state = 'sending' and claimed_at < now() - interval '10 minutes' returning id, created_by, channel`, [STALE])) await audit(q, { orgId, userId: st.created_by ?? undefined }, 'send_failed', 'message', st.id, `${st.channel}: ${STALE}`);
      const [n] = await q(`select count(*)::int as n from msg_outbox where state = 'queued' and next_try_at <= now()`); if (!n.n) return null;
      const s = await loadSettings(q, orgId), [org] = await q('select id, name, name_ar, timezone, settings from organisations where id = $1', [orgId]);
      const [u] = await q(`select count(*) filter (where claimed_at > now() - interval '1 minute')::int as minute, count(*) filter (where state = 'sending' or (state in ('sent','delivered','read') and (sent_at at time zone $1)::date = (now() at time zone $1)::date))::int as today from msg_outbox where claimed_at > now() - interval '2 days'`, [org.timezone || 'Africa/Cairo']);
      const room = Math.min(opts.batch ?? 10, s.config.per_minute - u.minute, s.config.daily_limit - u.today); if (room <= 0) return null;
      const quiet = inQuietHours(s.config, org.timezone), on = (['email', 'whatsapp'] as Channel[]).filter((c) => channelReady(s, c)); if (!on.length) return null;
      // The rows are picked and locked first (a materialised step, so the limit is exact), then marked. Another worker skips locked rows instead of waiting.
      const rows = await q(`with pick as materialized (select id from msg_outbox where state = 'queued' and next_try_at <= now() and channel = any($2)${quiet ? ` and purpose <> 'campaign'` : ''} order by created_at limit $1 for update skip locked)
        update msg_outbox o set state = 'sending', tries = tries + 1, claimed_at = now(), updated_at = now() from pick where o.id = pick.id returning o.*`, [room, on]);
      return { rows: rows as OutboxRow[], s, org: org as OrgInfo };
    });
    if (!got) continue;
    for (const row of got.rows.sort((x, y) => +new Date(x.created_at) - +new Date(y.created_at))) { out.claimed++; out[await deliver(row, got.s, got.org)]++; }
  }
  return out;
}
let timer: NodeJS.Timeout | null = null, busy = false;
/** Other parts of the server that work on the same timer (automatic messages, reading the mailbox). Each runs before the outbox round, and a failure in one never stops the others. */
export const tickHooks: { name: string; run: () => Promise<unknown> }[] = [];
/** Started once by the server. Off with DH_MSG_WORKER=off. A round never overlaps the one before it. */
export function startMessagingWorker(): boolean {
  if (timer || process.env.DH_MSG_WORKER === 'off') return false;
  timer = setInterval(async () => { if (busy) return; busy = true;
    try { for (const h of tickHooks) { try { await h.run(); } catch (e: any) { console.error(`${h.name}:`, e?.message ?? e); } } await runOutboxOnce(); } catch (e: any) { console.error('Messaging worker:', e?.message ?? e); } finally { busy = false; } }, Math.max(1000, Number(process.env.DH_MSG_TICK_MS) || 5000));
  timer.unref(); return true;
}
export function stopMessagingWorker() { if (timer) clearInterval(timer); timer = null; }

// ---------- sending a test straight away (not through the outbox), so IT sees the mail server's own answer

export async function sendTest(q: Q, a: { orgId: string; userId?: string | null }, channel: Channel, to: string, template?: string) {
  const s = await loadSettings(q, a.orgId), [org] = await q('select id, name, name_ar, timezone, settings from organisations where id = $1', [a.orgId]);
  try {
    if (channel === 'email') {
      if (!s.config.email.host || !s.config.email.from_addr) throw new SendError('Write the mail server and the sender address first, then save', false);
      if (!EMAIL.test(to)) throw new SendError('Write the email address that should get the test', false);
      await sendEmail(s, org, { to_addr: to, subject: `${org.name}: test message`, body: `This is a test from ${org.name}. If you can read it, email sending works.\nدي رسالة تجربة من ${org.name_ar || org.name}. لو قريتها يبقى إرسال الإيميل شغال.`, purpose: 'test', patient_id: null, org_id: a.orgId });
    } else {
      if (!s.config.whatsapp.phone_id || !s.set.wa_token) throw new SendError('Write the phone number id and the access token first, then save', false);
      const n = intlPhone(to, s.config.country_code); if (!n) throw new SendError('Write the mobile number that should get the test, with the country code', false);
      const tp = template ? s.config.whatsapp.templates.find((x) => x.name === template) : undefined; if (template && !tp) throw new SendError('This template is not in the list', false);
      await sendWhatsApp(s, { to_addr: n, body: `Test message from ${org.name}`, template: tp?.name ?? null, vars: tp ? { lang: tp.lang, values: tp.params.map((k) => (k === 'clinic' ? org.name : k === 'first_name' || k === 'name' ? 'Test' : 'test')) } : {} });
    }
  } catch (e: any) { await audit(q, who(a), 'test_failed', 'messaging_settings', a.orgId, `${channel} test failed: ${String(e?.message ?? e).slice(0, 400)}`); return { ok: false, error: String(e?.message ?? e) }; }
  await audit(q, who(a), 'test', 'messaging_settings', a.orgId, `${channel} test sent`); return { ok: true };
}

// ---------- what comes back from WhatsApp: delivery states, and what patients write (the word STOP opts them out)

export const STOP_WORDS = /^\s*(stop|unsubscribe|إلغاء|الغاء|ايقاف|إيقاف|وقف|توقف)\s*[.!]*\s*$/i;
export const validSignature = (appSecret: string, raw: Buffer, header: string | undefined) => {
  const want = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`, got = String(header ?? '');
  return !!appSecret && want.length === got.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(got));
};
const RANK: Record<string, number> = { sending: 0, sent: 1, delivered: 2, read: 3 };
export async function handleWhatsAppEvent(orgId: string, payload: any): Promise<{ states: number; inbound: number; stopped: number }> {
  const out = { states: 0, inbound: 0, stopped: 0 };
  await tx({ orgId }, async (q) => {
    for (const entry of payload?.entry ?? []) for (const ch of entry?.changes ?? []) {
      const v = ch?.value ?? {};
      for (const st of v.statuses ?? []) {
        const [row] = await q('select id, state, created_by from msg_outbox where provider_id = $1 and channel = $2 for update', [String(st.id ?? ''), 'whatsapp']); if (!row) continue;
        const at = st.timestamp ? new Date(Number(st.timestamp) * 1000) : new Date();
        if (st.status === 'failed') {
          if (row.state === 'delivered' || row.state === 'read') continue;
          const er = st.errors?.[0] ?? {}, why = `WhatsApp could not deliver the message${er.code ? ` (code ${er.code})` : ''}: ${[er.title ?? er.message, er.error_data?.details].filter(Boolean).join('. ').slice(0, 300) || 'no reason given'}`;
          await q(`update msg_outbox set state = 'failed', reason = $2, updated_at = now() where id = $1`, [row.id, why]); await audit(q, { orgId, userId: row.created_by ?? undefined }, 'send_failed', 'message', row.id, why); out.states++;
        } else if (RANK[st.status] !== undefined && RANK[st.status] > (RANK[row.state] ?? 9)) {
          await q(`update msg_outbox set state = $2, delivered_at = case when $2 in ('delivered','read') then coalesce(delivered_at, $3) else delivered_at end, read_at = case when $2 = 'read' then $3 else read_at end, updated_at = now() where id = $1`, [row.id, st.status, at]); out.states++;
        }
      }
      for (const m of v.messages ?? []) {
        const from = String(m.from ?? '').replace(/\D/g, ''), body = String(m.text?.body ?? (m.type ? `[${m.type}]` : '')).slice(0, 2000); if (!from) continue;
        const pts = await q(`select p.id from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null and right(regexp_replace(coalesce(pe.phone, ''), '\\D', '', 'g'), 10) = right($1, 10) and length(regexp_replace(coalesce(pe.phone, ''), '\\D', '', 'g')) >= 10 order by p.created_at limit 5`, [from]);
        const ins = await q(`insert into msg_inbound(org_id, patient_id, channel, from_addr, body, provider_id, received_at) values ($1,$2,'whatsapp',$3,$4,$5,$6) on conflict (org_id, provider_id) do nothing returning id`, [orgId, pts[0]?.id ?? null, from, body, String(m.id ?? '') || null, m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date()]);
        if (!ins.length) continue; out.inbound++;
        for (const p of pts) await q(`insert into message_log(org_id, patient_id, kind, channel, phone, body, direction) values ($1,$2,'reply','whatsapp',$3,$4,'in')`, [orgId, p.id, `+${from}`, body]);
        if (STOP_WORDS.test(body)) for (const p of pts) { await q('update patients set no_whatsapp = true, updated_at = now() where id = $1', [p.id]); await audit(q, { orgId }, 'update', 'patient', p.id, 'WhatsApp messages stopped: the patient wrote STOP'); out.stopped++; }
      }
    }
  });
  return out;
}
