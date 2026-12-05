/**
 * Automatic messages on a timer.
 *
 * A clinic can switch on rules (all OFF by default): two appointment reminders, a thank you after a visit, a recall after months without a visit,
 * a birthday greeting and a reminder of an unpaid balance. The scheduler runs inside the server on the messaging worker's timer. For each rule it
 * works out who is due, writes one line per rule and subject in msg_auto_log (a unique key, so a message is created exactly once, also after a
 * restart and with two servers), and puts the message in the outbox through `enqueueMessage`, which applies the clinic's sending rules.
 *
 * Nothing is created ahead of time: a row is written at the moment it is due, from the appointment as it is then. A cancelled or finished
 * appointment is simply never due, and a moved one is due at its new time. Appointments that already started are never reminded, so a server
 * that was off for a day does not send a burst of old reminders.
 *
 * `planRule` is the single place that decides. The dry run ("what would be sent in the next 48 hours") and the scheduler both call it.
 */
import { BadRequestException, HttpException } from '@nestjs/common';
import { pool, tx } from '../db/db';
import { audit } from '../core/auth';
import { Channel, Settings, channelReady, enqueueMessage, intlPhone, isArabic, loadSettings, whatsappReady } from './messaging';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
export type RuleKind = 'reminder_1' | 'reminder_2' | 'after_visit' | 'recall' | 'birthday' | 'balance';
export const RULE_KINDS: RuleKind[] = ['reminder_1', 'reminder_2', 'after_visit', 'recall', 'birthday', 'balance'];
/** For each rule: the CRM reminder list and message template kind it belongs to, what its number means, and its bounds. */
export const RULE_INFO: Record<RuleKind, { list: string; unit: 'hours_before' | 'hours_after' | 'months' | 'days' | 'none'; def: number; min: number; max: number; offer: boolean }> = {
  reminder_1: { list: 'appointment_reminder', unit: 'hours_before', def: 24, min: 1, max: 168, offer: false },
  reminder_2: { list: 'appointment_confirmation', unit: 'hours_before', def: 2, min: 1, max: 48, offer: false },
  after_visit: { list: 'after_visit', unit: 'hours_after', def: 2, min: 0, max: 72, offer: false },
  recall: { list: 'recall', unit: 'months', def: 6, min: 1, max: 36, offer: true },       // it invites a new visit, so a patient who refused offers does not get it
  birthday: { list: 'birthday', unit: 'none', def: 0, min: 0, max: 0, offer: true },      // a greeting, not care: it also respects the refusal of offers
  balance: { list: 'balance', unit: 'days', def: 30, min: 7, max: 365, offer: false },
};
export type Rule = { kind: RuleKind; is_on: boolean; channel: Channel; amount: number; send_from: string; send_to: string; lang: 'auto' | 'ar' | 'en'; template_ar: string | null; template_en: string | null; switched_on_at: Date | null };
export const MIN_LEAD_MIN = 15;          // a reminder is not sent in the last 15 minutes before the appointment
export const AFTER_VISIT_MAX_AGE_H = 48; // a thank you is not sent for a visit that ended more than two days ago
export const RECALL_LATE_DAYS = 7;       // a recall is sent only in the week after it became due; older ones stay on the CRM list for a person
export const PER_RUN = 50;               // at most this many per rule in one round

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_TEXT: Record<RuleKind, { ar: string; en: string }> = {
  reminder_1: { ar: 'أهلاً {first_name}، بنفكرك بميعادك في {clinic} يوم {day} {date} الساعة {time} مع {doctor}. لو محتاج تغير الميعاد كلمنا.', en: 'Hello {first_name}, this is a reminder of your appointment at {clinic} on {day} {date} at {time} with {doctor}. If you need to change it, please call us.' },
  reminder_2: { ar: 'أهلاً {first_name}، ميعادك في {clinic} يوم {day} الساعة {time}. مستنيينك، ولو مش هتقدر تيجي بلغنا.', en: 'Hello {first_name}, your appointment at {clinic} is on {day} at {time}. We are expecting you. If you cannot come, please tell us.' },
  after_visit: { ar: 'شكراً لزيارتك {clinic} يا {first_name}. لو عندك أي سؤال بعد الزيارة أو حسيت بحاجة مش مريحة، كلمنا على طول.', en: 'Thank you for visiting {clinic}, {first_name}. If you have a question after your visit, or something does not feel right, please call us.' },
  recall: { ar: 'أهلاً {first_name}، عدى وقت على آخر زيارة ليك في {clinic}. تحب نحجزلك ميعاد كشف دوري؟', en: 'Hello {first_name}, it has been a while since your last visit to {clinic}. Would you like us to book a check up for you?' },
  birthday: { ar: 'كل سنة وأنت طيب يا {first_name}. {clinic} بتتمنالك سنة سعيدة.', en: 'Happy birthday, {first_name}. Everyone at {clinic} wishes you a happy year.' },
  balance: { ar: 'أهلاً {first_name}، عندك رصيد مستحق {balance} جنيه في {clinic}. تقدر تسدد في أي فرع.', en: 'Hello {first_name}, you have an unpaid balance of {balance} EGP at {clinic}. You can pay at any branch.' },
};
const SUBJECT: Record<RuleKind, { ar: string; en: string }> = {
  reminder_1: { ar: 'تذكير بميعادك', en: 'Appointment reminder' }, reminder_2: { ar: 'تذكير بميعادك', en: 'Appointment reminder' }, after_visit: { ar: 'شكراً لزيارتك', en: 'Thank you for your visit' },
  recall: { ar: 'ميعاد الكشف الدوري', en: 'Time for a check up' }, birthday: { ar: 'كل سنة وأنت طيب', en: 'Happy birthday' }, balance: { ar: 'رصيد مستحق', en: 'Unpaid balance' },
};
const AR_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
export const defaultText = (kind: RuleKind, lang: 'ar' | 'en') => DEFAULT_TEXT[kind][lang];

// ---------- clinic time. All times are kept as moments; the clinic's clock is only used to read hours and days.

type Local = { y: number; m: number; d: number; hm: string };
const fmtCache = new Map<string, Intl.DateTimeFormat>();
function local(tz: string, at: Date): Local {
  let f = fmtCache.get(tz); if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); fmtCache.set(tz, f); }
  const p: Record<string, string> = {}; for (const x of f.formatToParts(at)) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, hm: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` };
}
/** The moment at which the clinic's clock shows this day and time. */
export function wallTime(tz: string, y: number, m: number, d: number, hm: string): Date {
  const [hh, mm] = hm.split(':').map(Number), guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = (t: number) => { const l = local(tz, new Date(t)), [h2, m2] = l.hm.split(':').map(Number); return Date.UTC(l.y, l.m - 1, l.d, h2, m2) - Math.floor(t / 60000) * 60000; };
  let t = guess - off(guess); t = guess - off(t); return new Date(t);
}
const shiftDay = (l: Local, by: number) => { const x = new Date(Date.UTC(l.y, l.m - 1, l.d + by)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; };
const ymd = (l: { y: number; m: number; d: number }) => `${l.y}-${String(l.m).padStart(2, '0')}-${String(l.d).padStart(2, '0')}`;
export const inHours = (tz: string, at: Date, from: string, to: string) => { const hm = local(tz, at).hm; return hm >= from && hm <= to; };
/** For a reminder: the same moment when it falls in the sending hours, otherwise the last allowed moment before it (the closing time of the evening before). */
export function lastAllowedBefore(tz: string, at: Date, from: string, to: string): Date {
  const l = local(tz, at); if (l.hm >= from && l.hm <= to) return at;
  const day = l.hm > to ? l : shiftDay(l, -1); return wallTime(tz, day.y, day.m, day.d, to);
}
/** For a message after an event: the same moment when it falls in the sending hours, otherwise the next opening time. */
export function nextAllowed(tz: string, at: Date, from: string, to: string): Date {
  const l = local(tz, at); if (l.hm >= from && l.hm <= to) return at;
  const day = l.hm < from ? l : shiftDay(l, 1); return wallTime(tz, day.y, day.m, day.d, from);
}

// ---------- the rules of one clinic

export async function loadRules(q: Q, orgId: string): Promise<Rule[]> {
  const rows = await q('select * from msg_auto_rules where org_id = $1', [orgId]);
  return RULE_KINDS.map((kind) => { const r = rows.find((x) => x.kind === kind);
    return r ? { kind, is_on: r.is_on, channel: r.channel, amount: r.amount, send_from: r.send_from, send_to: r.send_to, lang: r.lang, template_ar: r.template_ar, template_en: r.template_en, switched_on_at: r.switched_on_at }
      : { kind, is_on: false, channel: 'email' as Channel, amount: RULE_INFO[kind].def, send_from: '09:00', send_to: '21:00', lang: 'auto' as const, template_ar: null, template_en: null, switched_on_at: null }; });
}
/** Saves one rule. WhatsApp can be chosen only when the owner has switched that channel on himself. */
export async function saveRule(q: Q, a: { orgId: string; userId?: string | null }, kind: string, b: any): Promise<Rule> {
  if (!RULE_KINDS.includes(kind as RuleKind)) throw new BadRequestException('Unknown automatic rule');
  const info = RULE_INFO[kind as RuleKind], old = (await loadRules(q, a.orgId)).find((r) => r.kind === kind)!, s = await loadSettings(q, a.orgId);
  const channel: Channel = b?.channel === undefined ? old.channel : b.channel;
  if (channel !== 'email' && channel !== 'whatsapp') throw new BadRequestException('Choose email or WhatsApp');
  if (channel === 'whatsapp' && !whatsappReady(s)) throw new BadRequestException('WhatsApp sending from the system is switched off. An automatic rule can use it only after the owner switches it on in Settings, Messaging');
  const amount = b?.amount === undefined || b.amount === '' ? old.amount : Math.round(Number(b.amount));
  if (info.unit !== 'none' && (!Number.isFinite(amount) || amount < info.min || amount > info.max)) throw new BadRequestException(`The number must be between ${info.min} and ${info.max}`);
  const from = String(b?.send_from ?? old.send_from), to = String(b?.send_to ?? old.send_to);
  if (!HM.test(from) || !HM.test(to) || from >= to) throw new BadRequestException('The sending hours must be two times of the same day, the first before the second');
  const lang = b?.lang === undefined ? old.lang : b.lang; if (!['auto', 'ar', 'en'].includes(lang)) throw new BadRequestException('Choose Arabic, English, or by the patient');
  const tpl = async (v: any, was: string | null, l: string) => { if (v === undefined) return was; if (!v) return null;
    const [t] = await q('select id from message_templates where id = $1 and kind = $2 and lang = $3 and deleted_at is null', [String(v), info.list, l]); if (!t) throw new BadRequestException('This message template is not of the right kind or language for the rule'); return t.id as string; };
  const tAr = await tpl(b?.template_ar, old.template_ar, 'ar'), tEn = await tpl(b?.template_en, old.template_en, 'en'), on = b?.is_on === undefined ? old.is_on : !!b.is_on;
  if (on && !channelReady(s, channel)) throw new BadRequestException(channel === 'email' ? 'Email sending is not set up. IT sets it up in Settings, Messaging. Switch the rule on after that' : 'WhatsApp sending from the system is switched off');
  await q(`insert into msg_auto_rules(org_id, kind, is_on, channel, amount, send_from, send_to, lang, template_ar, template_en, switched_on_at, updated_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, case when $3 then now() end, $11)
    on conflict (org_id, kind) do update set is_on = excluded.is_on, channel = excluded.channel, amount = excluded.amount, send_from = excluded.send_from, send_to = excluded.send_to, lang = excluded.lang, template_ar = excluded.template_ar, template_en = excluded.template_en,
      switched_on_at = case when excluded.is_on and not msg_auto_rules.is_on then now() when excluded.is_on then msg_auto_rules.switched_on_at end, updated_by = excluded.updated_by, updated_at = now()`,
    [a.orgId, kind, on, channel, info.unit === 'none' ? 0 : amount, from, to, lang, tAr, tEn, a.userId ?? null]);
  await audit(q, { orgId: a.orgId, userId: a.userId ?? undefined }, 'update', 'automatic_message_rule', a.orgId, `${kind}: ${on ? 'ON' : 'off'}, ${channel}, ${info.unit === 'none' ? '' : `${amount} ${info.unit.replace('_', ' ')}, `}sending hours ${from} to ${to}, language ${lang}`);
  return (await loadRules(q, a.orgId)).find((r) => r.kind === kind)!;
}

// ---------- who is due

export type Item = {
  rule: RuleKind; key: string; patient_id: string; ref_id: string | null; name: string; lang: 'ar' | 'en'; to: string;
  due_at: Date;          // when the rule wants it sent
  send_at: Date | null;  // when it really goes (the sending hours can move it); null when it is skipped
  skip: string | null;   // why it is not sent, in a sentence
  text: string; subject: string;
};
type Ctx = { orgId: string; tz: string; s: Settings; org: { name: string; name_ar: string | null }; rules: Rule[]; templates: { id: string; kind: string; lang: string; body: string }[] };
export async function context(q: Q, orgId: string): Promise<Ctx> {
  const [org] = await q('select name, name_ar, timezone from organisations where id = $1', [orgId]);
  return { orgId, tz: org?.timezone || 'Africa/Cairo', s: await loadSettings(q, orgId), org, rules: await loadRules(q, orgId), templates: await q('select id, kind, lang, body from message_templates where deleted_at is null order by created_at') };
}
const P_COLS = `p.id as patient_id, p.branch_id, p.email, p.no_email, p.no_whatsapp, p.no_marketing, p.email_bad, p.lang as p_lang, p.balance, pe.full_name as name, pe.phone`;
const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
export const BAD_ADDRESS = 'The last email to this address came back as not deliverable. Correct the address in the patient file first';
/** Why this patient cannot get this rule's message, in the same sentences `enqueueMessage` uses; null when nothing stands in the way. */
function refusal(c: Ctx, rule: Rule, p: any): { why: string | null; to: string } {
  if (!channelReady(c.s, rule.channel)) return { why: rule.channel === 'email' ? 'Email sending is not set up. IT sets it up in Settings, Messaging' : 'WhatsApp sending from the system is switched off. IT sets it up in Settings, Messaging', to: '' };
  if (rule.channel === 'email' ? p.no_email : p.no_whatsapp) return { why: rule.channel === 'email' ? 'This patient asked not to get emails' : 'This patient asked not to get WhatsApp messages', to: '' };
  if (RULE_INFO[rule.kind].offer && p.no_marketing) return { why: 'This patient asked not to get offers', to: '' };
  if (rule.channel === 'email') {
    const to = String(p.email ?? '').trim().toLowerCase(); if (!to) return { why: 'This patient has no email address', to };
    if (!EMAIL.test(to)) return { why: 'The email address of this patient is not valid', to }; if (p.email_bad) return { why: BAD_ADDRESS, to }; return { why: null, to };
  }
  const raw = String(p.phone ?? '').trim(); if (!raw) return { why: 'This patient has no mobile number', to: '' };
  const n = intlPhone(raw, c.s.config.country_code); return n ? { why: null, to: n } : { why: 'The mobile number of this patient is not valid', to: raw };
}
function langOf(rule: Rule, p: any): 'ar' | 'en' { return rule.lang !== 'auto' ? rule.lang : p.p_lang === 'ar' || p.p_lang === 'en' ? p.p_lang : isArabic(String(p.name ?? '')) ? 'ar' : 'en'; }
function textOf(c: Ctx, rule: Rule, p: any, lang: 'ar' | 'en', at?: Date | null): { text: string; subject: string } {
  const info = RULE_INFO[rule.kind], pinned = lang === 'ar' ? rule.template_ar : rule.template_en;
  const body = (pinned && c.templates.find((t) => t.id === pinned)?.body) || c.templates.find((t) => t.kind === info.list && t.lang === lang)?.body || DEFAULT_TEXT[rule.kind][lang];
  const ar = lang === 'ar', clinic = (ar && c.org.name_ar) || c.org.name, f = (o: Intl.DateTimeFormatOptions) => (at ? new Intl.DateTimeFormat('en-GB', { timeZone: c.tz, ...o }).format(at) : '');
  const l = at ? local(c.tz, at) : null, weekday = l ? new Date(Date.UTC(l.y, l.m - 1, l.d)).getUTCDay() : 0;
  const v: Record<string, string> = { name: String(p.name ?? ''), first_name: String(p.name ?? '').split(' ')[0], clinic, branch: (ar && p.branch_ar) || p.branch || clinic, doctor: (ar && p.doctor_ar) || p.doctor || (ar ? 'فريق العيادة' : 'the clinic team'),
    balance: p.balance ? Number(p.balance).toLocaleString('en-US') : '', date: f({ day: '2-digit', month: '2-digit', year: 'numeric' }), time: f({ hour: '2-digit', minute: '2-digit', hour12: false }), day: at ? (ar ? AR_DAYS[weekday] : f({ weekday: 'long' })) : '', interest: '' };
  return { text: body.replace(/\{(\w+)\}/g, (m: string, k: string) => (v[k] === undefined ? m : v[k])).slice(0, 4000), subject: `${clinic}: ${SUBJECT[rule.kind][lang]}` };
}
const hashOf = (s: string) => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };

/**
 * Everyone the rule concerns from now until `horizonMs` later, each with the decision: sent at a moment, or skipped with the reason.
 * An item with `send_at <= now` is due now. People already handled (a line in msg_auto_log) are not returned.
 */
export async function planRule(q: Q, c: Ctx, rule: Rule, now: Date, horizonMs = 0): Promise<Item[]> {
  const info = RULE_INFO[rule.kind], until = new Date(now.getTime() + horizonMs), out: Item[] = [], H = 3600000, from = rule.send_from, to = rule.send_to;
  type Cand = { key: string; p: any; ref: string | null; due: Date; latest: Date | null; at: Date | null; skip?: string };
  const cands: Cand[] = [];
  if (rule.kind === 'reminder_1' || rule.kind === 'reminder_2') {
    const second = c.rules.find((r) => r.kind === 'reminder_2')!;
    const rows = await q(`select ap.id, ap.starts_at, to_char(ap.starts_at at time zone 'UTC', 'YYYYMMDD"T"HH24MI') as stamp, d.name as doctor, d.name_ar as doctor_ar, b.name as branch, b.name_ar as branch_ar, ${P_COLS},
        exists (select 1 from message_log ml where ml.ref_id = ap.id and ml.kind = $4 and ml.created_by is not null and ml.sent_at > $1::timestamptz - interval '20 hours'
          and not exists (select 1 from msg_outbox o where o.id = ml.outbox_id and o.state in ('failed', 'cancelled'))) as by_hand
      from appointments ap join patients p on p.id = ap.patient_id and p.deleted_at is null join persons pe on pe.id = p.person_id left join users d on d.id = ap.doctor_id left join branches b on b.id = ap.branch_id
      where ap.deleted_at is null and ap.status in ('open', 'confirmed') and ap.starts_at > $1 and ap.starts_at <= $2
        and not exists (select 1 from msg_auto_log al where al.rule = $3 and al.key = ap.id::text || ':' || to_char(ap.starts_at at time zone 'UTC', 'YYYYMMDD"T"HH24MI'))
      order by ap.starts_at limit 1000`, [now, new Date(until.getTime() + (rule.amount + 24) * H), rule.kind, info.list]);
    for (const r of rows) {
      const start = new Date(r.starts_at), due = lastAllowedBefore(c.tz, new Date(start.getTime() - rule.amount * H), from, to), latest = new Date(start.getTime() - MIN_LEAD_MIN * 60000);
      const cand: Cand = { key: `${r.id}:${r.stamp}`, p: r, ref: r.id, due, latest, at: start };
      const when = due > now ? due : now;   // the moment the decision is taken
      if (r.by_hand) cand.skip = 'Already sent by a person from the reminder list';
      else if (rule.kind === 'reminder_1' && second.is_on && when.getTime() >= start.getTime() - second.amount * H) cand.skip = 'The second reminder covers this appointment';
      cands.push(cand);
    }
  } else if (rule.kind === 'after_visit') {
    const rows = await q(`select ap.id, ap.starts_at, coalesce((select max(l.at) from appointment_status_log l where l.appointment_id = ap.id and l.to_status = 'completed'), ap.ends_at) as done_at, d.name as doctor, d.name_ar as doctor_ar, b.name as branch, b.name_ar as branch_ar, ${P_COLS}
      from appointments ap join patients p on p.id = ap.patient_id and p.deleted_at is null join persons pe on pe.id = p.person_id left join users d on d.id = ap.doctor_id left join branches b on b.id = ap.branch_id
      where ap.deleted_at is null and ap.status = 'completed' and ap.ends_at > $1::timestamptz - interval '5 days' and ap.starts_at <= $1 order by ap.starts_at limit 1000`, [now]);
    for (const r of rows) {
      const done = new Date(r.done_at); if (done > now || done.getTime() < now.getTime() - AFTER_VISIT_MAX_AGE_H * H) continue;
      cands.push({ key: `${r.patient_id}:${ymd(local(c.tz, done))}`, p: r, ref: r.id, due: nextAllowed(c.tz, new Date(done.getTime() + rule.amount * H), from, to), latest: new Date(done.getTime() + (AFTER_VISIT_MAX_AGE_H + 24) * H), at: new Date(r.starts_at) });
    }
  } else if (rule.kind === 'recall') {
    const rows = await q(`select l.last_visit, l.last_visit + make_interval(months => $2) as recall_at, ${P_COLS} from patients p join persons pe on pe.id = p.person_id
        join lateral (select max(ap.starts_at) as last_visit from appointments ap where ap.patient_id = p.id and ap.deleted_at is null and ap.status = 'completed') l on true
      where p.deleted_at is null and l.last_visit + make_interval(months => $2) <= $3 and l.last_visit + make_interval(months => $2) > $1::timestamptz - make_interval(days => $4)
        and not exists (select 1 from appointments f where f.patient_id = p.id and f.deleted_at is null and f.starts_at > $1 and f.status not in ('canceled', 'no_show', 'note'))
      order by 2 limit 1000`, [now, rule.amount, until, RECALL_LATE_DAYS]);
    for (const r of rows) { const at = new Date(r.recall_at); cands.push({ key: `${r.patient_id}:${ymd(local(c.tz, new Date(r.last_visit)))}`, p: r, ref: r.patient_id, due: nextAllowed(c.tz, at, from, to), latest: new Date(at.getTime() + (RECALL_LATE_DAYS + 1) * 24 * H), at: null }); }
  } else if (rule.kind === 'birthday') {
    const days: { y: number; m: number; d: number }[] = []; for (let t = now.getTime(); t <= until.getTime() + 24 * H; t += 24 * H) { const l = local(c.tz, new Date(t)); if (!days.some((x) => ymd(x) === ymd(l))) days.push(l); }
    const rows = await q(`select to_char(pe.birth_date, 'MM-DD') as md, ${P_COLS} from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null and to_char(pe.birth_date, 'MM-DD') = any($1) order by pe.full_name limit 1000`, [days.map((x) => ymd(x).slice(5))]);
    for (const r of rows) for (const day of days.filter((x) => ymd(x).slice(5) === r.md))
      cands.push({ key: `${r.patient_id}:${day.y}`, p: r, ref: r.patient_id, due: wallTime(c.tz, day.y, day.m, day.d, from), latest: wallTime(c.tz, day.y, day.m, day.d, to), at: null });
  } else {
    // An unpaid balance is reminded once per period of N days. Each patient's period starts on a different day, so the clinic's reminders are spread
    // evenly instead of all leaving on one day, and nobody is reminded before a period that starts after the rule was switched on.
    const N = rule.amount, rows = await q(`select ${P_COLS} from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null and p.balance > 0 order by p.balance desc limit 3000`);
    const today = local(c.tz, now), dayNo = Math.floor(Date.UTC(today.y, today.m - 1, today.d) / (24 * H)), lastDay = dayNo + Math.ceil(horizonMs / (24 * H));
    const onDay = rule.switched_on_at ? (() => { const l = local(c.tz, new Date(rule.switched_on_at!)); return Math.floor(Date.UTC(l.y, l.m - 1, l.d) / (24 * H)); })() : dayNo;
    for (const r of rows) {
      const h = hashOf(r.patient_id) % N;
      for (let period = Math.floor((dayNo + h) / N); period * N - h <= lastDay; period++) {
        const startDay = period * N - h; if (startDay < onDay || startDay < dayNo - 2) continue;
        const sd = new Date(startDay * 24 * H), day = { y: sd.getUTCFullYear(), m: sd.getUTCMonth() + 1, d: sd.getUTCDate() };
        cands.push({ key: `${r.patient_id}:${period}`, p: r, ref: r.patient_id, due: wallTime(c.tz, day.y, day.m, day.d, from), latest: wallTime(c.tz, day.y, day.m, day.d + 2, to), at: null });
      }
    }
  }
  const inView = cands.filter((x) => x.due <= until); if (!inView.length) return out;
  const done = new Set((await q('select key from msg_auto_log where rule = $1 and key = any($2)', [rule.kind, inView.map((x) => x.key)])).map((r) => r.key as string));
  for (const x of inView) {
    if (done.has(x.key)) continue; done.add(x.key);
    const lang = langOf(rule, x.p), { text, subject } = textOf(c, rule, x.p, lang, x.at), ref = refusal(c, rule, x.p);
    // When it really goes: not before it is due, not before now, and only inside the sending hours.
    let when: Date | null = nextAllowed(c.tz, x.due > now ? x.due : now, from, to), skip = x.skip ?? ref.why;
    if (!skip && x.latest && when > x.latest) {
      if (rule.kind === 'reminder_1' || rule.kind === 'reminder_2') skip = now > x.latest ? 'Too close to the appointment to remind' : 'The sending hours do not open again before the appointment';
      else if (rule.kind === 'birthday') { continue; }   // the day passed without a round inside the sending hours: no late greeting
      else skip = 'It became due while sending was not possible, and it is too late now';
    }
    if (skip) when = null;
    out.push({ rule: rule.kind, key: x.key, patient_id: x.p.patient_id, ref_id: x.ref, name: x.p.name, lang, to: ref.to, due_at: x.due, send_at: when, skip, text, subject });
  }
  return out.sort((a, b) => +(a.send_at ?? a.due_at) - +(b.send_at ?? b.due_at));
}

// ---------- the scheduler

const summaryDone = new Map<string, string>();
/** Once per clinic and day: one line in the audit log about the day before. */
async function dailySummary(q: Q, orgId: string, tz: string, now: Date) {
  const today = ymd(local(tz, now)); if (summaryDone.get(orgId) === today) return; summaryDone.set(orgId, today);
  const y = ymd(shiftDay(local(tz, now), -1));
  const rows = await q(`select state, reason, count(*)::int as n from msg_auto_log where (at at time zone $1)::date = $2::date group by 1, 2 order by 3 desc`, [tz, y]); if (!rows.length) return;
  if (!(await q('insert into msg_auto_days(org_id, day) values ($1, $2::date) on conflict do nothing returning day', [orgId, y])).length) return;
  const sent = rows.filter((r) => r.state === 'queued').reduce((s, r) => s + r.n, 0), skipped = rows.filter((r) => r.state === 'skipped');
  await audit(q, { orgId }, 'summary', 'automatic_messages', orgId, `Automatic messages on ${y}: ${sent} put in the outbox, ${skipped.reduce((s, r) => s + r.n, 0)} skipped${skipped.length ? ` (${skipped.slice(0, 6).map((r) => `${r.n} × ${r.reason}`).join('; ')})` : ''}`.slice(0, 900));
}
/**
 * One round. For every clinic that set up messaging and has a rule switched on: whoever is due now gets one line in msg_auto_log and,
 * unless the rules refuse, one message in the outbox. `now` can be given, so the tests can move the clock.
 */
export async function runAutoOnce(opts: { orgId?: string; now?: Date; only?: RuleKind[] } = {}): Promise<{ queued: number; skipped: number }> {
  const now = opts.now ?? new Date(), out = { queued: 0, skipped: 0 };
  const orgs: string[] = opts.orgId ? [opts.orgId] : (await pool.query('select org_id from msg_hooks')).rows.map((r) => r.org_id);
  for (const orgId of orgs) {
    await tx({ orgId }, async (q) => {
      const c = await context(q, orgId); await dailySummary(q, orgId, c.tz, now);
      for (const rule of c.rules.filter((r) => r.is_on && (!opts.only || opts.only.includes(r.kind)))) {
        const due = (await planRule(q, c, rule, now, 0)).filter((i) => i.skip || (i.send_at && i.send_at <= now)).slice(0, PER_RUN);
        for (const i of due) {
          const [line] = await q(`insert into msg_auto_log(org_id, rule, list_kind, key, patient_id, ref_id, state, reason, due_at, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict (org_id, rule, key) do nothing returning id`,
            [orgId, i.rule, RULE_INFO[i.rule].list, i.key, i.patient_id, i.ref_id, i.skip ? 'skipped' : 'queued', i.skip, i.due_at, now]);
          if (!line) continue;                       // another round or another server took it
          if (i.skip) { out.skipped++; continue; }
          try {
            const row = await enqueueMessage(q, { orgId }, { patient_id: i.patient_id, channel: rule.channel, text: i.text, subject: rule.channel === 'email' ? i.subject : undefined, purpose: 'reminder', ref: i.ref_id ?? undefined, kind: RULE_INFO[i.rule].list });
            await q('update msg_auto_log set outbox_id = $2 where id = $1', [line.id, row.id]); out.queued++;
          } catch (e: any) {
            if (!(e instanceof HttpException) || e.getStatus() >= 500) throw e;   // a refusal by the rules is written down; anything else stops the round and is tried again
            await q(`update msg_auto_log set state = 'skipped', reason = $2 where id = $1`, [line.id, String(e.message).slice(0, 300)]); out.skipped++;
          }
        }
      }
    });
  }
  return out;
}

/** The dry run of one rule: what would be sent, and what would be skipped and why, from now until `hours` later. It writes nothing. */
export async function previewRule(q: Q, orgId: string, kind: RuleKind, hours = 48, over: Partial<Rule> = {}, now = new Date()) {
  const c = await context(q, orgId), rule = { ...c.rules.find((r) => r.kind === kind)!, ...over };
  c.rules = c.rules.map((r) => (r.kind === kind ? rule : r));
  const items = await planRule(q, c, rule, now, Math.min(168, Math.max(1, hours)) * 3600000);
  return { kind, hours, channel: rule.channel, will_send: items.filter((i) => !i.skip).length, will_skip: items.filter((i) => i.skip).length,
    // what will be sent comes first, then what will be skipped
    items: [...items.filter((i) => !i.skip), ...items.filter((i) => i.skip)].slice(0, 200).map((i) => ({ key: i.key, patient_id: i.patient_id, name: i.name, to: i.to, send_at: i.send_at, skip: i.skip, text: i.text, lang: i.lang })) };
}
