/**
 * The inbox: what patients answer by email, and delivery failures ("bounces") that mail servers send back.
 *
 * The clinic's own mailbox is read over IMAP with settings IT enters (OFF by default). Reading starts with the mail that arrives after it is
 * switched on; older mail is left alone. Per message only the headers, the structure and the plain text part are fetched: attachments are listed
 * by name and size and stay in the mailbox. Nothing is ever deleted, and a message is marked as read in the mailbox only when IT chose that.
 *
 * A delivery failure report (RFC 3464, or the older free text kinds) marks our outbox row as failed with the mail server's reason. A permanent
 * failure also flags the patient's address, so the next send is refused with a clear sentence until staff correct the address.
 * No automatic reply is ever sent.
 */
import { BadRequestException } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { pool, tx } from '../db/db';
import { audit, secretKey } from '../core/auth';
import { open, seal } from '../core/totp';
import { loadSettings } from './messaging';
import { afterBounce } from './emailfix';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
export type InboxConfig = { on: boolean; host: string; port: number; security: 'tls' | 'starttls' | 'none'; user: string; mailbox: string; mark_seen: boolean; per_round: number;
  attach_max_mb: number; message_max_mb: number; allow_archives: boolean };   // attachment rules: see attachments.ts
const DEFAULTS: InboxConfig = { on: false, host: '', port: 993, security: 'tls', user: '', mailbox: 'INBOX', mark_seen: false, per_round: 20, attach_max_mb: 15, message_max_mb: 40, allow_archives: false };
const str = (v: any, max = 300) => String(v ?? '').trim().slice(0, max);
const key = () => secretKey('messaging');
export const BAD_ADDRESS = 'The last email to this address came back as not deliverable. Correct the address in the patient file first';

// ---------- settings

export type InboxSettings = { config: InboxConfig; password_set: boolean; sealed: string | null; uidvalidity: string | null; last_uid: number | null; checked_at: Date | null; last_ok_at: Date | null; last_error: string | null };
export function cleanInboxConfig(b: any, old: InboxConfig = DEFAULTS): InboxConfig {
  const num = (v: any, d: number, lo: number, hi: number) => (v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);
  return { on: !!(b?.on ?? old.on), host: str(b?.host ?? old.host, 200), port: num(b?.port, old.port, 1, 65535), security: ['tls', 'starttls', 'none'].includes(b?.security) ? b.security : old.security,
    user: str(b?.user ?? old.user, 200), mailbox: str(b?.mailbox ?? old.mailbox, 120) || 'INBOX', mark_seen: !!(b?.mark_seen ?? old.mark_seen), per_round: num(b?.per_round, old.per_round, 1, 100),
    attach_max_mb: num(b?.attach_max_mb, old.attach_max_mb ?? DEFAULTS.attach_max_mb, 1, 50), message_max_mb: num(b?.message_max_mb, old.message_max_mb ?? DEFAULTS.message_max_mb, 1, 100), allow_archives: !!(b?.allow_archives ?? old.allow_archives ?? false) };
}
export async function loadInbox(q: Q, orgId: string): Promise<InboxSettings> {
  const [r] = await q('select * from msg_inbox_settings where org_id = $1', [orgId]);
  return { config: cleanInboxConfig(r?.config ?? {}, DEFAULTS), password_set: !!r?.secret, sealed: r?.secret ?? null, uidvalidity: r?.uidvalidity ?? null, last_uid: r?.last_uid === null || r?.last_uid === undefined ? null : Number(r.last_uid), checked_at: r?.checked_at ?? null, last_ok_at: r?.last_ok_at ?? null, last_error: r?.last_error ?? null };
}
export const passwordOf = (s: InboxSettings) => { try { return s.sealed ? open(key(), s.sealed).toString('utf8') : ''; } catch { return ''; } };
/** Saves the mailbox settings. The password is replaced only when a new one is typed, is stored encrypted, and is never returned or logged. */
export async function saveInbox(q: Q, a: { orgId: string; userId?: string | null }, b: any): Promise<InboxSettings> {
  const old = await loadInbox(q, a.orgId), config = cleanInboxConfig(b, old.config);
  let sealed = old.sealed; const notes: string[] = [];
  if (b?.clear_password) { if (sealed) notes.push('password removed'); sealed = null; }
  else if (typeof b?.password === 'string' && b.password.trim()) { sealed = seal(key(), Buffer.from(b.password.trim().slice(0, 1000), 'utf8')); notes.push('password replaced'); }
  if (config.on && (!config.host || !config.user || !sealed)) throw new BadRequestException('Write the mail server, the user name and the password before switching the inbox on');
  const moved = config.host !== old.config.host || config.user !== old.config.user || config.mailbox !== old.config.mailbox;   // another mailbox: start again from its new mail
  await q(`insert into msg_inbox_settings(org_id, config, secret, updated_by) values ($1, $2::jsonb, $3, $4)
    on conflict (org_id) do update set config = excluded.config, secret = excluded.secret, updated_by = excluded.updated_by, updated_at = now()${moved ? ', uidvalidity = null, last_uid = null, last_error = null' : ''}`, [a.orgId, JSON.stringify(config), sealed, a.userId ?? null]);
  await pool.query('insert into msg_hooks(hook, org_id) values (encode(gen_random_bytes(18), \'hex\'), $1) on conflict (org_id) do nothing', [a.orgId]);
  await audit(q, { orgId: a.orgId, userId: a.userId ?? undefined }, 'update', 'inbox_settings', a.orgId, [`reading the mailbox ${config.on ? 'ON' : 'off'}, server ${config.host}:${config.port}, user ${config.user}, folder ${config.mailbox}, mark as read in the mailbox: ${config.mark_seen ? 'yes' : 'no'}`, ...notes].join('; ').slice(0, 900));
  return loadInbox(q, a.orgId);
}

// ---------- reading one message

type Node = { part?: string; type?: string; parameters?: Record<string, string>; encoding?: string; size?: number; disposition?: string; dispositionParameters?: Record<string, string>; childNodes?: Node[] };
export type RawMail = { uid: number; headers: Buffer; structure: Node | null; parts: Map<string, Buffer>; date?: Date | null };
export type BounceRecipient = { address: string; action: string; status: string; diagnostic: string };
export type Bounce = { permanent: boolean; delayed: boolean; recipients: BounceRecipient[]; original_id: string | null; reason: string };
export type MailAttachment = { name: string; size: number; part?: string; type?: string; encoding?: string; inline?: boolean };
export type Incoming = { message_id: string | null; from: string; from_name: string; to: string; subject: string; date: Date | null; replies_to: string[]; automatic: boolean; text: string; attachments: MailAttachment[]; bounce: Bounce | null };

const leaves = (n: Node | null, out: Node[] = []): Node[] => { if (!n) return out; if (n.childNodes?.length) n.childNodes.forEach((c) => leaves(c, out)); else out.push(n); return out; };
const partId = (n: Node) => n.part ?? '1';
const fileName = (n: Node) => n.dispositionParameters?.filename || n.parameters?.name || '';
/** Which parts are worth fetching: the first plain text (or HTML when there is no plain text), and for a delivery report its machine part and the returned headers. */
export function choose(structure: Node | null) {
  // A file is an attachment, a part with a file name that is not the text, or a picture shown inside the message (an inline picture).
  const all = leaves(structure), isFile = (n: Node) => String(n.disposition ?? '').toLowerCase() === 'attachment' || (!!fileName(n) && !/^text\/(plain|html)$/i.test(n.type ?? '')) || (/^image\//i.test(n.type ?? '') && String(n.disposition ?? '').toLowerCase() === 'inline');
  const body = all.filter((n) => !isFile(n)), small = (n?: Node) => (n && (n.size ?? 0) <= 262144 ? n : undefined);
  return { text: body.find((n) => /^text\/plain$/i.test(n.type ?? '')), html: body.find((n) => /^text\/html$/i.test(n.type ?? '')), dsn: all.find((n) => /^message\/delivery-status$/i.test(n.type ?? '')),
    original: small(all.find((n) => /^text\/rfc822-headers$/i.test(n.type ?? '')) ?? all.find((n) => /^message\/rfc822$/i.test(n.type ?? ''))),
    attachments: all.filter(isFile).map((n) => ({ name: fileName(n) || (n.type ?? 'file'), size: n.size ?? 0, part: partId(n), type: String(n.type ?? '').toLowerCase(), encoding: String(n.encoding ?? '').toLowerCase(), inline: String(n.disposition ?? '').toLowerCase() === 'inline' })) };
}
/** The part ids to ask the mail server for. A text part over 256 KB is not fetched. */
export function wanted(structure: Node | null): string[] {
  const c = choose(structure), t = c.text ?? c.html;
  return [t && (t.size ?? 0) <= 262144 ? partId(t) : '', c.dsn ? partId(c.dsn) : '', c.original ? partId(c.original) : ''].filter(Boolean);
}
function unQP(s: string): Buffer { return Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'); }
function decode(buf: Buffer | undefined, n: Node | undefined): string {
  if (!buf || !n) return '';
  const enc = String(n.encoding ?? '').toLowerCase(), bytes = enc === 'base64' ? Buffer.from(buf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64') : enc === 'quoted-printable' ? unQP(buf.toString('latin1')) : buf;
  const cs = String(n.parameters?.charset ?? 'utf-8').toLowerCase();
  try { return new TextDecoder(cs).decode(bytes); } catch { try { return new TextDecoder('utf-8').decode(bytes); } catch { return bytes.toString('latin1'); } }
}
const fromHtml = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
/** What the patient wrote, without the copy of our own message that mail programs put under it. */
export function ownWords(text: string): string {
  const lines = text.replace(/\r/g, '').split('\n'), cut = lines.findIndex((l, i) => /^-{2,}\s*(Original Message|Forwarded message)/i.test(l.trim()) || (/(wrote|كتب|a écrit)[^\n]{0,60}:\s*$/i.test(l.trim()) && lines.slice(i + 1).some((x) => x.startsWith('>'))));
  return (cut >= 0 ? lines.slice(0, cut) : lines).filter((l) => !l.startsWith('>')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const ids = (v: any): string[] => (Array.isArray(v) ? v : String(v ?? '').split(/\s+/)).map((x: string) => String(x).trim()).filter((x: string) => /^<[^<>\s]+>$/.test(x));
const fields = (block: string) => { const out: Record<string, string> = {}; for (const l of block.replace(/\r/g, '').replace(/\n[ \t]+/g, ' ').split('\n')) { const m = l.match(/^([A-Za-z-]+):\s*(.*)$/); if (m) out[m[1].toLowerCase()] = m[2].trim(); } return out; };
const addr = (v: string) => (String(v).match(/[^\s<>;"']+@[^\s<>;"']+/)?.[0] ?? '').toLowerCase().replace(/[.,]$/, '');
const BOUNCE_SUBJECT = /undeliver|delivery status notification|returned to sender|failure notice|mail delivery (failed|subsystem)|delivery (has )?failed|could ?n[o']t be delivered|non[- ]?remis|غير قابل للتسليم/i;

/** Reads a delivery failure report. Returns null when the message is not one. */
export function readBounce(h: { from: string; subject: string; contentType: string; failedRecipients: string; autoSubmitted: string }, dsnText: string, originalText: string, bodyText: string): Bounce | null {
  const recipients: BounceRecipient[] = [];
  if (dsnText.trim()) {   // RFC 3464: one block about the message, then one block per recipient
    for (const block of dsnText.replace(/\r/g, '').split(/\n\s*\n/)) {
      const f = fields(block), who = addr(f['final-recipient'] ?? f['original-recipient'] ?? ''); if (!who) continue;
      recipients.push({ address: who, action: (f.action ?? '').toLowerCase(), status: f.status ?? '', diagnostic: (f['diagnostic-code'] ?? '').replace(/^smtp;\s*/i, '').slice(0, 300) });
    }
  }
  const daemon = /^(mailer-daemon|postmaster|mail-daemon)@/i.test(h.from) || /^(mailer-daemon|postmaster)$/i.test(h.from.split('@')[0] ?? '');
  if (!recipients.length) {
    if (!(/report-type="?delivery-status/i.test(h.contentType) || h.failedRecipients || (daemon && BOUNCE_SUBJECT.test(h.subject)))) return null;
    // older free text reports: the address comes from X-Failed-Recipients or from the text, the code from the text
    const who = h.failedRecipients ? h.failedRecipients.split(',').map(addr).filter(Boolean) : [...new Set((bodyText.match(/<?[^\s<>;"']+@[^\s<>;"']+>?\s*:?/g) ?? []).map(addr).filter((x) => x && !/^(mailer-daemon|postmaster)@/.test(x)))].slice(0, 3);
    const status = bodyText.match(/\b([245]\.\d{1,3}\.\d{1,3})\b/)?.[1] ?? (bodyText.match(/\b([45]\d\d)[ -]/)?.[1] ?? ''), line = bodyText.replace(/\r/g, '').split('\n').find((l) => /\b[45]\d\d[ -]|\b[45]\.\d+\.\d+\b/.test(l)) ?? '';
    for (const a of who) recipients.push({ address: a, action: /^4/.test(status) ? 'delayed' : 'failed', status, diagnostic: line.trim().slice(0, 300) });
    if (!recipients.length) return null;
  }
  const failed = recipients.filter((r) => r.action === 'failed' || (!r.action && /^5/.test(r.status))), delayed = recipients.filter((r) => r.action === 'delayed');
  if (!failed.length && !delayed.length) return null;   // "delivered", "relayed" and "expanded" reports are not failures
  const permanent = failed.some((r) => !/^4/.test(r.status)), first = (permanent ? failed : delayed.length ? delayed : failed)[0];
  const idIn = (t: string) => ids((t.replace(/\r/g, '').replace(/\n[ \t]+/g, ' ').match(/^Message-ID:\s*(.+)$/im)?.[1]) ?? '')[0] ?? null;
  const original = idIn(originalText) ?? idIn(bodyText);   // the returned headers when the report has them, otherwise the copy that older reports paste into their text
  return { permanent, delayed: !permanent, recipients: failed.length ? failed : delayed, original_id: original, reason: [first.status, first.diagnostic].filter(Boolean).join(' ').slice(0, 300) || 'no reason given' };
}
/** Turns what was fetched for one message into the few things the inbox keeps. */
export async function readMail(raw: RawMail): Promise<Incoming> {
  const h = await simpleParser(Buffer.concat([raw.headers, Buffer.from('\r\n')])), c = choose(raw.structure), get = (k: string) => { const v: any = h.headers.get(k); return typeof v === 'string' ? v : v?.value ? String(v.value) + Object.entries(v.params ?? {}).map(([a, b]) => `; ${a}="${b}"`).join('') : v?.text ?? ''; };
  const from = h.from?.value?.[0], tPart = c.text ?? c.html, body = decode(raw.parts.get(tPart ? partId(tPart).toLowerCase() : ''), tPart), text = c.text ? body : fromHtml(body);
  const tooLong = tPart && (tPart.size ?? 0) > 262144, auto = String(get('auto-submitted') || '').toLowerCase(), prec = String(get('precedence') || '').toLowerCase();
  const head = { from: (from?.address ?? '').toLowerCase(), subject: h.subject ?? '', contentType: get('content-type'), failedRecipients: get('x-failed-recipients'), autoSubmitted: auto };
  const bounce = readBounce(head, decode(raw.parts.get(c.dsn ? partId(c.dsn).toLowerCase() : ''), c.dsn), decode(raw.parts.get(c.original ? partId(c.original).toLowerCase() : ''), c.original), text);
  const to = (Array.isArray(h.to) ? h.to[0] : h.to)?.value?.[0]?.address ?? '';
  return { message_id: h.messageId ?? null, from: head.from, from_name: from?.name ?? '', to: String(to).toLowerCase(), subject: (h.subject ?? '').slice(0, 300), date: h.date ?? raw.date ?? null,
    replies_to: [...new Set([...ids(h.inReplyTo), ...ids(h.references)])], automatic: (!!auto && auto !== 'no') || /auto.?reply|bulk|junk/.test(prec) || !!get('x-autoreply') || !!get('x-autorespond'),
    text: tooLong ? '[A long message. Read it in the mailbox]' : (bounce ? text.trim() : ownWords(text)).slice(0, 4000), attachments: c.attachments.slice(0, 20), bounce };
}

// ---------- keeping one message

export type Kept = 'message' | 'automatic' | 'bounce' | 'duplicate' | 'own';
/** Stores one incoming message for a clinic: finds the patient, or handles the delivery failure. A message seen before is not stored twice. */
export async function keepIncoming(orgId: string, m: Incoming, uid?: number): Promise<Kept> {
  return tx({ orgId }, async (q) => {
    const s = await loadSettings(q, orgId), box = await loadInbox(q, orgId), own = [s.config.email.from_addr, box.config.user.includes('@') ? box.config.user.toLowerCase() : ''].filter(Boolean);
    const pid = m.message_id || `uid:${box.uidvalidity ?? 0}:${uid ?? 0}`;
    if (m.bounce) {
      const b = m.bounce, who = b.recipients[0]?.address ?? '';
      let [row] = b.original_id ? await q(`select id, patient_id, state, created_by, to_addr from msg_outbox where channel = 'email' and provider_id = $1`, [b.original_id]) : [];
      if (!row && who) [row] = await q(`select id, patient_id, state, created_by, to_addr from msg_outbox where channel = 'email' and lower(to_addr) = $1 and state in ('sent', 'delivered', 'read') and sent_at > now() - interval '7 days' order by sent_at desc limit 1`, [who]);
      const [ins] = await q(`insert into msg_inbound(org_id, patient_id, channel, kind, from_addr, from_name, to_addr, subject, body, provider_id, received_at, outbox_id, read_at) values ($1,$2,'email','bounce',$3,$4,$5,$6,$7,$8,$9,$10, now())
        on conflict (org_id, provider_id) do nothing returning id`, [orgId, row?.patient_id ?? null, m.from, m.from_name, who || m.to, m.subject, `${b.reason}\n\n${m.text}`.slice(0, 4000), pid, m.date ?? new Date(), row?.id ?? null]);
      if (!ins) return 'duplicate';
      await afterBounce(q, orgId, b, ins.id);   // the follow up list of addresses to fix (emailfix.ts)
      if (row) {
        const why = b.permanent ? `The mail came back: the address ${row.to_addr} was refused (${b.reason})` : `The mail server reports a delay and is still trying (${b.reason})`;
        if (b.permanent) { await q(`update msg_outbox set state = 'failed', reason = $2, updated_at = now() where id = $1 and state in ('sent', 'delivered', 'read')`, [row.id, why.slice(0, 500)]); await audit(q, { orgId, userId: row.created_by ?? undefined }, 'send_failed', 'message', row.id, why.slice(0, 900)); }
        else await q(`update msg_outbox set reason = $2, updated_at = now() where id = $1 and state in ('sent', 'delivered', 'read')`, [row.id, why.slice(0, 500)]);
      }
      if (b.permanent) for (const r of b.recipients) for (const p of await q(`update patients set email_bad = true, email_bad_reason = $2, updated_at = now() where deleted_at is null and lower(email) = $1 and not email_bad returning id`, [r.address, [r.status, r.diagnostic].filter(Boolean).join(' ').slice(0, 300)]))
        await audit(q, { orgId }, 'update', 'patient', p.id, `Email address flagged as not deliverable: the mail server answered ${[r.status, r.diagnostic].filter(Boolean).join(' ').slice(0, 300) || 'with a failure report'}`);
      return 'bounce';
    }
    if (own.includes(m.from)) return 'own';
    // Whose message is it: first the message of ours it answers, then the sender's address.
    let patient: string | null = null, outboxId: string | null = null;
    if (m.replies_to.length) { const [o] = await q(`select id, patient_id from msg_outbox where channel = 'email' and provider_id = any($1) order by created_at desc limit 1`, [m.replies_to]); if (o) { patient = o.patient_id; outboxId = o.id; } }
    if (!patient && m.from) {
      const ps = await q(`select p.id, (select max(o.created_at) from msg_outbox o where o.patient_id = p.id and o.channel = 'email') as last from patients p where p.deleted_at is null and lower(p.email) = $1 order by 2 desc nulls last, p.created_at limit 5`, [m.from]);
      if (ps.length === 1 || (ps.length > 1 && ps[0].last)) patient = ps[0].id;   // several files share the address: the one written to last; none written to yet: a person links it
    }
    const [ins] = await q(`insert into msg_inbound(org_id, patient_id, channel, kind, from_addr, from_name, to_addr, subject, body, provider_id, received_at, outbox_id, attachments, read_at, imap_uid, imap_validity) values ($1,$2,'email',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb, $13, $14, $15)
      on conflict (org_id, provider_id) do nothing returning id`, [orgId, patient, m.automatic ? 'auto' : 'message', m.from, m.from_name, m.to, m.subject, m.text, pid, m.date ?? new Date(), outboxId, JSON.stringify(m.attachments), m.automatic ? new Date() : null, uid ?? null, box.uidvalidity ?? null]);
    if (!ins) return 'duplicate';
    if (patient) await q(`insert into message_log(org_id, patient_id, kind, channel, phone, body, direction) values ($1,$2,'reply','email',$3,$4,'in')`, [orgId, patient, m.from, (m.subject ? `${m.subject}\n` : '') + m.text.slice(0, 1800)]);
    return m.automatic ? 'automatic' : 'message';
  });
}

// ---------- talking to the mail server

const mailboxError = (e: any, c: InboxConfig): string => {
  const code = String(e?.code ?? ''), said = String(e?.responseText ?? e?.response ?? e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200);
  if (e?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|LOGIN failed|Authentication failed/i.test(said)) return 'The mail server refused the user name or the password of the mailbox';
  if (/^(ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|EAI_AGAIN)$/.test(code) || /timeout|ETIMEOUT|ClosedAfterConnect/i.test(code + said)) return `Could not reach the mail server ${c.host}:${c.port} to read the mailbox: ${said}`;
  if (/NONEXISTENT|does not exist|Mailbox doesn.t exist|No such mailbox|TRYCREATE/i.test(said)) return `The mail folder "${c.mailbox}" does not exist in this mailbox`;
  if (/ssl|tls|certificate|wrong version/i.test(code + said)) return `The mail server does not accept this kind of protected connection. Check the port and the security choice: ${said}`;
  return `Reading the mailbox failed: ${said}`;
};
export function connect(c: InboxConfig, pass: string) {
  const client = new ImapFlow({ host: c.host, port: c.port, secure: c.security === 'tls', doSTARTTLS: c.security === 'starttls' ? true : c.security === 'none' ? false : undefined, auth: { user: c.user, pass },
    logger: false, disableAutoIdle: true, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 60000 } as any);
  client.on('error', () => undefined);   // errors come back through the calls below; without a listener Node would stop the server
  return client;
}
/** Opens the mailbox and says how many messages it holds. Changes nothing. */
export async function testInbox(q: Q, a: { orgId: string; userId?: string | null }) {
  const s = await loadInbox(q, a.orgId), c = s.config;
  if (!c.host || !c.user || !s.password_set) return { ok: false, error: 'Write the mail server, the user name and the password first, then save' };
  const client = connect(c, passwordOf(s));
  try { await client.connect(); const lock = await client.getMailboxLock(c.mailbox, { readOnly: true }); const n = (client.mailbox as any)?.exists ?? 0; lock.release(); await client.logout().catch(() => undefined);
    await audit(q, { orgId: a.orgId, userId: a.userId ?? undefined }, 'test', 'inbox_settings', a.orgId, 'mailbox connection test passed'); return { ok: true, messages: n }; }
  catch (e: any) { try { client.close(); } catch { /* already closed */ } const error = mailboxError(e, c); await audit(q, { orgId: a.orgId, userId: a.userId ?? undefined }, 'test_failed', 'inbox_settings', a.orgId, `mailbox connection test failed: ${error}`.slice(0, 900)); return { ok: false, error }; }
}
/** One visit to the mailbox: the new messages since the last visit, at most `per_round` of them, with only the parts the inbox needs. */
export async function fetchNew(c: InboxConfig, pass: string, state: { uidvalidity: string | null; last_uid: number | null }): Promise<{ uidvalidity: string; last_uid: number; mails: RawMail[]; first: boolean }> {
  const client = connect(c, pass);
  try {
    await client.connect();
    const lock = await client.getMailboxLock(c.mailbox, { readOnly: !c.mark_seen });
    try {
      const mb: any = client.mailbox, validity = String(mb.uidValidity ?? ''), next = Number(mb.uidNext ?? 1);
      // First visit, or the mailbox was rebuilt by its server: start with the mail that arrives from now on. Old mail is not imported.
      if (state.uidvalidity !== validity || state.last_uid === null) return { uidvalidity: validity, last_uid: next - 1, mails: [], first: true };
      if (next - 1 <= state.last_uid) return { uidvalidity: validity, last_uid: state.last_uid, mails: [], first: false };
      const found: { uid: number; headers: Buffer; structure: Node | null; date: Date | null }[] = [];
      for await (const m of client.fetch(`${state.last_uid + 1}:*`, { uid: true, flags: true, internalDate: true, size: true, bodyStructure: true, headers: true } as any, { uid: true })) {
        if (m.uid > state.last_uid) found.push({ uid: m.uid, headers: (m.headers as Buffer) ?? Buffer.alloc(0), structure: (m.bodyStructure as any) ?? null, date: (m.internalDate as any) ? new Date(m.internalDate as any) : null });
      }
      const take = found.sort((x, y) => x.uid - y.uid).slice(0, c.per_round), mails: RawMail[] = [];
      for (const f of take) {
        const want = wanted(f.structure); let parts = new Map<string, Buffer>();
        if (want.length) { const one: any = await client.fetchOne(String(f.uid), { uid: true, bodyParts: want } as any, { uid: true }); if (one?.bodyParts) parts = new Map([...one.bodyParts.entries()].map(([k, v]: [string, Buffer]) => [String(k).toLowerCase(), v])); }
        mails.push({ uid: f.uid, headers: f.headers, structure: f.structure, parts, date: f.date });
      }
      if (c.mark_seen && take.length) await client.messageFlagsAdd(take.map((f) => f.uid).join(','), ['\\Seen'], { uid: true });
      return { uidvalidity: validity, last_uid: take.length ? take[take.length - 1].uid : state.last_uid, mails, first: false };
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => { try { client.close(); } catch { /* already closed */ } }); }
}
const everySec = () => Math.max(5, Number(process.env.DH_IMAP_EVERY_SEC) || 120);
/**
 * One round for every clinic that switched the inbox on. A clinic's mailbox is visited at most once per `DH_IMAP_EVERY_SEC` (120 seconds),
 * and the visit is claimed in the database first, so two servers never read the same mailbox at the same moment.
 */
export async function runInboxOnce(opts: { orgId?: string; force?: boolean } = {}): Promise<{ visited: number; messages: number; automatic: number; bounces: number; errors: number }> {
  const out = { visited: 0, messages: 0, automatic: 0, bounces: 0, errors: 0 };
  const orgs: string[] = opts.orgId ? [opts.orgId] : (await pool.query('select org_id from msg_hooks')).rows.map((r) => r.org_id);
  for (const orgId of orgs) {
    const s = await tx({ orgId }, async (q) => {
      const [claim] = await q(`update msg_inbox_settings set checked_at = now() where org_id = $1 and (config->>'on')::boolean and ($2 or checked_at is null or checked_at < now() - make_interval(secs => $3)) returning org_id`, [orgId, !!opts.force, everySec()]);
      return claim ? loadInbox(q, orgId) : null;
    });
    if (!s) continue; out.visited++;
    try {
      const got = await fetchNew(s.config, passwordOf(s), { uidvalidity: s.uidvalidity, last_uid: s.last_uid });
      for (const raw of got.mails) {
        let kept: Kept;
        try { kept = await keepIncoming(orgId, await readMail(raw), raw.uid); } catch (e: any) { console.error('Inbox: one message could not be read:', e?.message ?? e); out.errors++; continue; }
        if (kept === 'message') out.messages++; else if (kept === 'automatic') out.automatic++; else if (kept === 'bounce') out.bounces++;
      }
      await tx({ orgId }, async (q) => { await q('update msg_inbox_settings set uidvalidity = $2, last_uid = $3, last_ok_at = now(), last_error = null where org_id = $1', [orgId, got.uidvalidity, got.last_uid]);
        if (got.first) await audit(q, { orgId }, 'update', 'inbox_settings', orgId, 'Reading the mailbox started: mail that arrives from now on is brought into the inbox, older mail is left alone'); });
    } catch (e: any) {
      out.errors++; await tx({ orgId }, (q) => q('update msg_inbox_settings set last_error = $2 where org_id = $1', [orgId, mailboxError(e, s.config).slice(0, 400)]));
    }
  }
  return out;
}
