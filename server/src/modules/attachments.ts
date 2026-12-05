/**
 * Attachments of incoming mail, fetched on demand.
 *
 * The inbox lists attachments by name and size and leaves them in the mailbox. When a person asks for one, this file fetches that one part
 * of that one message from the mailbox (by the message's UID and the part number, the mailbox opened read only), decodes it, and decides
 * what it really is from its first bytes, never from its name or the type the sender declared. Then:
 * - executable programs and scripts are always refused, also when their name says otherwise;
 * - archives (zip, rar, 7z, gzip and the like) and old Office files that can carry macros are refused unless IT allows archives;
 * - everything else is kept once per clinic and content (sha256) in the clinic's file folder, outside the database.
 * The server never runs, opens or previews an attachment: it only reads its first bytes to know its type. A download is always sent as
 * "attachment" with a safe file name; only pictures and PDFs may be shown in the browser, from our own copy.
 * Size limits per attachment and per message are set by IT (15 MB and 40 MB by default).
 */
import { BadRequestException, ForbiddenException, GoneException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { tx } from '../db/db';
import { Auth, allowedBranch, audit } from '../core/auth';
import { FILES_DIR } from './records.controller';
import { connect, loadInbox, passwordOf, type MailAttachment } from './inbox';

type Q = (sql: string, params?: any[]) => Promise<any[]>;
export type Sniffed = { kind: 'image' | 'pdf' | 'dicom' | 'text' | 'office' | 'archive' | 'macro_office' | 'executable' | 'unknown'; mime: string; ext: string; label: string };

// Names that Windows or a phone would run or install when opened, whatever is inside.
const RUNNABLE = /\.(exe|com|scr|pif|msi|msp|msix|appx|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|jar|lnk|reg|inf|sh|bash|run|bin|elf|app|dmg|pkg|apk|ipa|deb|rpm|iso|img|vhd|vhdx|dll|sys|drv|ocx|gadget|application|url|scf|xll|xlam|docm|xlsm|pptm|dotm|xltm)$/i;

/** What a file really is, read from its first bytes. The name is used only to refuse runnable names and to tell text kinds apart. */
export function sniff(b: Buffer, name = ''): Sniffed {
  const at = (off: number, hex: string) => b.length >= off + hex.length / 2 && b.subarray(off, off + hex.length / 2).toString('hex') === hex;
  const ascii = (off: number, s: string) => b.length >= off + s.length && b.subarray(off, off + s.length).toString('latin1') === s;
  if (at(0, '4d5a')) return { kind: 'executable', mime: 'application/x-msdownload', ext: 'exe', label: 'Windows program' };
  if (at(0, '7f454c46')) return { kind: 'executable', mime: 'application/x-elf', ext: 'bin', label: 'Linux program' };
  if (at(0, 'cafebabe') || at(0, 'feedface') || at(0, 'feedfacf') || at(0, 'cefaedfe') || at(0, 'cffaedfe')) return { kind: 'executable', mime: 'application/x-mach-binary', ext: 'bin', label: 'Mac program' };
  if (ascii(0, '#!')) return { kind: 'executable', mime: 'text/x-script', ext: 'sh', label: 'Script' };
  if (at(0, '4c0000000114020000000000c000000000000046')) return { kind: 'executable', mime: 'application/x-ms-shortcut', ext: 'lnk', label: 'Windows shortcut' };
  if (at(0, 'ffd8ff')) return { kind: 'image', mime: 'image/jpeg', ext: 'jpg', label: 'JPEG picture' };
  if (at(0, '89504e470d0a1a0a')) return { kind: 'image', mime: 'image/png', ext: 'png', label: 'PNG picture' };
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return { kind: 'image', mime: 'image/gif', ext: 'gif', label: 'GIF picture' };
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return { kind: 'image', mime: 'image/webp', ext: 'webp', label: 'WEBP picture' };
  if (ascii(0, 'BM') && b.length > 26) return { kind: 'image', mime: 'image/bmp', ext: 'bmp', label: 'BMP picture' };
  if (ascii(4, 'ftyp') && /^(heic|heix|hevc|mif1|msf1)/.test(b.subarray(8, 12).toString('latin1'))) return { kind: 'unknown', mime: 'image/heic', ext: 'heic', label: 'HEIC picture (from an iPhone): download only' };
  if (at(0, '49492a00') || at(0, '4d4d002a')) return { kind: 'unknown', mime: 'image/tiff', ext: 'tif', label: 'TIFF picture: download only' };
  if (b.indexOf('%PDF-') >= 0 && b.indexOf('%PDF-') < 1024) return { kind: 'pdf', mime: 'application/pdf', ext: 'pdf', label: 'PDF document' };
  if (ascii(128, 'DICM')) return { kind: 'dicom', mime: 'application/dicom', ext: 'dcm', label: 'DICOM radiograph: download only' };
  if (at(0, '504b0304') || at(0, '504b0506')) {
    // A zip: Office documents are zip files with known names inside. A document with macros, or any other zip, counts as an archive.
    const has = (s: string) => b.indexOf(s) >= 0;
    if (has('vbaProject.bin')) return { kind: 'macro_office', mime: 'application/vnd.ms-office.macro', ext: 'docm', label: 'Office file with macros' };
    if (has('[Content_Types].xml') && has('word/')) return { kind: 'office', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx', label: 'Word document: download only' };
    if (has('[Content_Types].xml') && has('xl/')) return { kind: 'office', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx', label: 'Excel sheet: download only' };
    if (has('[Content_Types].xml') && has('ppt/')) return { kind: 'office', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ext: 'pptx', label: 'PowerPoint file: download only' };
    if (has('META-INF/MANIFEST.MF') || has('AndroidManifest.xml')) return { kind: 'executable', mime: 'application/java-archive', ext: 'jar', label: 'Java or Android program' };
    return { kind: 'archive', mime: 'application/zip', ext: 'zip', label: 'ZIP archive' };
  }
  if (ascii(0, 'Rar!')) return { kind: 'archive', mime: 'application/vnd.rar', ext: 'rar', label: 'RAR archive' };
  if (at(0, '377abcaf271c')) return { kind: 'archive', mime: 'application/x-7z-compressed', ext: '7z', label: '7z archive' };
  if (at(0, '1f8b')) return { kind: 'archive', mime: 'application/gzip', ext: 'gz', label: 'GZIP archive' };
  if (at(0, '425a68')) return { kind: 'archive', mime: 'application/x-bzip2', ext: 'bz2', label: 'BZIP2 archive' };
  if (b.length > 262 && ascii(257, 'ustar')) return { kind: 'archive', mime: 'application/x-tar', ext: 'tar', label: 'TAR archive' };
  if (b.length > 32774 && ascii(32769, 'CD001')) return { kind: 'archive', mime: 'application/x-iso9660-image', ext: 'iso', label: 'Disc image' };
  if (at(0, 'd0cf11e0a1b11ae1')) return { kind: 'macro_office', mime: 'application/x-ole-storage', ext: 'doc', label: 'Old Office file (it can carry macros)' };
  // Text: no zero bytes and valid UTF-8. Text that a browser or Windows would run (HTML, SVG, scripts) is refused like a program.
  const head = b.subarray(0, 4096);
  if (!head.includes(0)) {
    let text = ''; try { text = new TextDecoder('utf-8', { fatal: true }).decode(head); } catch { text = ''; }
    if (text || !head.length) {
      const t = text.trimStart().slice(0, 300).toLowerCase();
      if (/^<\?xml[\s\S]*<svg|^<svg/.test(t)) return { kind: 'executable', mime: 'image/svg+xml', ext: 'svg', label: 'SVG drawing (it can carry script)' };
      if (/^<!doctype html|^<html|<script/.test(t)) return { kind: 'executable', mime: 'text/html', ext: 'html', label: 'Web page (it can carry script)' };
      if (/\.(csv)$/i.test(name)) return { kind: 'text', mime: 'text/csv', ext: 'csv', label: 'CSV table: download only' };
      return { kind: 'text', mime: 'text/plain', ext: 'txt', label: 'Text: download only' };
    }
  }
  return { kind: 'unknown', mime: 'application/octet-stream', ext: 'bin', label: 'Unknown kind of file: download only' };
}

/** The decision for one attachment. `refused` holds the sentence the person sees. */
export function decide(s: Sniffed, name: string, allowArchives: boolean): { refused: string | null; preview: boolean; save: 'photo' | 'document' | null } {
  if (s.kind === 'executable') return { refused: `Refused: this is a ${s.label}. Programs and scripts that come by email are never opened or downloaded here`, preview: false, save: null };
  if (RUNNABLE.test(name.trim())) return { refused: 'Refused: the name of this file ends like a program or a script. Ask the sender to send a picture or a PDF instead', preview: false, save: null };
  if (s.kind === 'macro_office') return allowArchives ? { refused: null, preview: false, save: null } : { refused: `Refused: ${s.label}. IT can allow such files in the mailbox settings`, preview: false, save: null };
  if (s.kind === 'archive') return allowArchives ? { refused: null, preview: false, save: null } : { refused: `Refused: ${s.label}. Archives can hide programs. IT can allow archives in the mailbox settings`, preview: false, save: null };
  if (s.kind === 'image') return { refused: null, preview: true, save: 'photo' };
  if (s.kind === 'pdf') return { refused: null, preview: true, save: 'document' };
  return { refused: null, preview: false, save: null };
}

/** A file name that is safe on every system: no folders, no control characters, no reserved names, the extension of what the file really is. */
export function safeName(name: string, s: Sniffed): string {
  let n = String(name ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\\/:*?"<>|]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 150);
  if (!n || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = 'attachment';
  const ext = (n.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? '').toLowerCase(), same = ext === s.ext || (s.ext === 'jpg' && ext === 'jpeg') || (s.ext === 'tif' && ext === 'tiff') || (s.ext === 'txt' && ext !== '' && !RUNNABLE.test(n));
  return same ? n : `${n}.${s.ext}`;
}

function decodePart(raw: Buffer, encoding: string): Buffer {
  const e = String(encoding ?? '').toLowerCase();
  if (e === 'base64') return Buffer.from(raw.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (e === 'quoted-printable') return Buffer.from(raw.toString('latin1').replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
  return raw;
}
const estimate = (a: MailAttachment) => Math.round((a.size ?? 0) * (String(a.encoding ?? '').toLowerCase() === 'base64' ? 0.75 : 1));
const MB = 1024 * 1024;
export const keptFile = (orgId: string, sha: string) => path.join(FILES_DIR, orgId, `mail-${sha}`);

type Message = { id: string; patient_id: string | null; branch_id: string | null; imap_uid: string | null; imap_validity: string | null; attachments: MailAttachment[]; from_addr: string; subject: string | null; received_at: Date };
async function messageOf(q: Q, a: Auth, id: string): Promise<Message> {
  const [m] = await q(`select i.id, i.patient_id, p.branch_id, i.imap_uid, i.imap_validity, i.attachments, i.from_addr, i.subject, i.received_at from msg_inbound i left join patients p on p.id = i.patient_id where i.id = $1 and i.channel = 'email'`, [id]);
  if (!m) throw new NotFoundException('This message is not in the inbox');
  if (m.branch_id && !allowedBranch(a, m.branch_id)) throw new ForbiddenException('No access to this branch');
  return m;
}
const view = (r: any) => ({ id: r.id, part: r.part, name: r.name, state: r.state, reason: r.reason, size: r.size === null || r.size === undefined ? null : Number(r.size), kind: r.kind, real_type: r.real_type,
  preview: r.state === 'fetched' && (r.kind === 'image' || r.kind === 'pdf'), save: r.state === 'fetched' ? (r.kind === 'image' ? 'photo' : r.kind === 'pdf' ? 'document' : null) : null, saved_study_id: r.saved_study_id ?? null });

/**
 * Makes sure one attachment is fetched and checked: from our own copy when it was fetched before, otherwise from the mailbox.
 * Returns the row (fetched, refused or gone). Refusals and "gone" are remembered, so the mailbox is not asked again for them.
 */
export async function ensureAttachment(a: Auth, inboundId: string, part: string) {
  const first = await tx(a, async (q) => {
    const m = await messageOf(q, a, inboundId), att = (m.attachments ?? []).find((x) => String(x.part ?? '') === part);
    if (!att) throw new NotFoundException('This message has no such attachment');
    const [row] = await q('select * from msg_attachments where inbound_id = $1 and part = $2', [inboundId, part]);
    const box = await loadInbox(q, a.orgId);
    return { m, att, row, box };
  });
  const { m, att, box } = first; let row = first.row;
  if (row?.state === 'fetched' && fs.existsSync(keptFile(a.orgId, row.sha256))) return row;
  if (row?.state === 'gone') return row;
  // A refusal stays, unless IT changed the rule that caused it (archives allowed now, or a larger size limit).
  if (row?.state === 'refused') {
    const archiveNowAllowed = box.config.allow_archives && ['archive', 'macro_office'].includes(row.kind), sizeNowOk = !row.kind && estimate(att) <= box.config.attach_max_mb * MB && /larger than the limit/.test(row.reason ?? '');
    if (!archiveNowAllowed && !sizeNowOk) return row;
  }
  const remember = (state: 'refused' | 'gone' | 'fetched', reason: string | null, extra: { sha?: string; size?: number; real?: string; kind?: string } = {}) => tx(a, async (q) => {
    const [r] = await q(`insert into msg_attachments(org_id, inbound_id, part, name, declared_type, size, sha256, real_type, kind, state, reason, fetched_at, fetched_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now(), $12)
      on conflict (inbound_id, part) do update set state = excluded.state, reason = excluded.reason, size = excluded.size, sha256 = excluded.sha256, real_type = excluded.real_type, kind = excluded.kind, fetched_at = now(), fetched_by = excluded.fetched_by returning *`,
      [a.orgId, inboundId, part, String(att.name ?? 'attachment').slice(0, 200), att.type ?? null, extra.size ?? estimate(att), extra.sha ?? null, extra.real ?? null, extra.kind ?? null, state, reason, a.userId]);
    await audit(q, a, state === 'fetched' ? 'fetch' : 'refuse', 'mail_attachment', r.id, `${state === 'fetched' ? 'fetched from the mailbox' : state === 'gone' ? 'not found in the mailbox' : 'refused'}: "${att.name}" of the message from ${m.from_addr}${reason ? ` (${reason})` : ''}`.slice(0, 900));
    return r;
  });
  const limit = box.config.attach_max_mb * MB, total = (m.attachments ?? []).reduce((s, x) => s + estimate(x), 0);
  if (estimate(att) > limit) return remember('refused', `Refused: the attachment is larger than the limit of ${box.config.attach_max_mb} MB set by IT`);
  if (total > box.config.message_max_mb * MB) return remember('refused', `Refused: the attachments of this message are larger than the limit of ${box.config.message_max_mb} MB per message set by IT`);
  if (!m.imap_uid) return remember('gone', 'This message was read before attachments could be fetched. Open it in the mailbox itself');
  if (!box.config.host || !box.password_set) throw new BadRequestException('The mailbox settings are not complete, so the attachment cannot be fetched');
  // Ask the mailbox for this one part only. The mailbox is opened read only, so nothing changes there.
  let raw: Buffer | null = null, gone = '';
  const client = connect(box.config, passwordOf(box));
  try {
    await client.connect();
    const lock = await client.getMailboxLock(box.config.mailbox, { readOnly: true });
    try {
      const mb: any = client.mailbox;
      if (m.imap_validity && String(mb.uidValidity ?? '') !== String(m.imap_validity)) gone = 'The mailbox was rebuilt by its server since this message arrived, so the attachment cannot be found there any more';
      else {
        const one: any = await client.fetchOne(String(m.imap_uid), { uid: true, bodyParts: [part] } as any, { uid: true });
        const got = one?.bodyParts ? (one.bodyParts.get(part) ?? one.bodyParts.get(part.toLowerCase()) ?? one.bodyParts.get(part.toUpperCase())) : null;
        if (!one || !got) gone = 'This message is no longer in the mailbox: it was deleted or moved there. The attachment cannot be fetched';
        else raw = Buffer.isBuffer(got) ? got : Buffer.from(got);
      }
    } finally { lock.release(); }
  } catch (e: any) {
    throw new BadRequestException(`The mailbox could not be read to fetch the attachment: ${String(e?.responseText ?? e?.message ?? e).replace(/\s+/g, ' ').slice(0, 200)}`);
  } finally { await client.logout().catch(() => { try { client.close(); } catch { /* already closed */ } }); }
  if (gone) return remember('gone', gone);
  const data = decodePart(raw!, att.encoding ?? '');
  if (data.length > limit) return remember('refused', `Refused: the attachment is larger than the limit of ${box.config.attach_max_mb} MB set by IT`);
  const s = sniff(data, String(att.name ?? '')), d = decide(s, String(att.name ?? ''), box.config.allow_archives);
  if (d.refused) return remember('refused', d.refused, { size: data.length, real: s.mime, kind: s.kind });
  const sha = crypto.createHash('sha256').update(data).digest('hex'), file = keptFile(a.orgId, sha);
  if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, data, { mode: 0o600 }); fs.renameSync(tmp, file); }   // kept once per clinic and content
  return remember('fetched', null, { sha, size: data.length, real: s.mime, kind: s.kind });
}
export async function attachmentView(a: Auth, inboundId: string, part: string) {
  const r = await ensureAttachment(a, inboundId, part);
  return view(r);
}

/** Sends our own copy. A download is always "attachment" with a safe name. A preview exists only for pictures and PDFs. */
export async function sendAttachment(a: Auth, inboundId: string, part: string, mode: 'download' | 'preview', res: any) {
  const r = await ensureAttachment(a, inboundId, part);
  if (r.state === 'gone') throw new GoneException(r.reason);
  if (r.state !== 'fetched') throw new BadRequestException(r.reason);
  const file = keptFile(a.orgId, r.sha256), s = sniff(fs.readFileSync(file).subarray(0, 40000), r.name);
  if (mode === 'preview' && !(s.kind === 'image' || s.kind === 'pdf')) throw new BadRequestException('Only pictures and PDF files can be shown here. Download the file instead');
  const name = safeName(r.name, s), ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  res.setHeader('Content-Type', mode === 'preview' ? s.mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${mode === 'preview' ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'private, no-store');
  if (s.kind !== 'pdf') res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Length', String(fs.statSync(file).size));
  await tx(a, (q) => audit(q, a, mode === 'preview' ? 'view' : 'download', 'mail_attachment', r.id, `${mode === 'preview' ? 'shown' : 'downloaded'}: "${r.name}"`.slice(0, 900)));
  fs.createReadStream(file).pipe(res);
}

/** Saves a picture or a PDF into the patient's file: a new study (photo or document) that says where it came from. */
export async function saveToFile(a: Auth, inboundId: string, part: string) {
  if (!a.perms.has('imaging.upload')) throw new ForbiddenException('Missing permission: imaging.upload');
  const r = await ensureAttachment(a, inboundId, part);
  if (r.state !== 'fetched') throw new BadRequestException(r.reason);
  return tx(a, async (q) => {
    const m = await messageOf(q, a, inboundId);
    if (!m.patient_id) throw new BadRequestException('Link this message to a patient first, then save the attachment to the patient file');
    const [row] = await q('select * from msg_attachments where id = $1 for update', [r.id]);
    if (row.saved_study_id) { const [st] = await q('select id from studies where id = $1 and deleted_at is null', [row.saved_study_id]); if (st) return { study_id: row.saved_study_id, already: true }; }
    const file = keptFile(a.orgId, row.sha256), data = fs.readFileSync(file), s = sniff(data, row.name), d = decide(s, row.name, false);
    if (!d.save) throw new BadRequestException('Only pictures and PDF files can be saved to the patient file. Download this file instead');
    const day = new Date(m.received_at).toISOString().slice(0, 10), name = safeName(row.name, s);
    const [p] = await q('select branch_id from patients where id = $1', [m.patient_id]);
    const [st] = await q(`insert into studies(org_id, branch_id, patient_id, kind, title, taken_on, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
      [a.orgId, p.branch_id, m.patient_id, d.save, `From email: ${name}`.slice(0, 200), day, `Sent by email from ${m.from_addr} on ${day}${m.subject ? `, subject "${m.subject}"` : ''}. Saved from the inbox (message ${m.id}).`.slice(0, 1000), a.userId]);
    const [f] = await q('insert into study_files(org_id, study_id, name, mime, size, sha256, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [a.orgId, st.id, name, s.mime, data.length, row.sha256, a.userId]);
    // The study file points at the same bytes: a hard link where the disk allows it, otherwise a copy.
    const dest = path.join(FILES_DIR, a.orgId, f.id); try { fs.linkSync(file, dest); } catch { fs.copyFileSync(file, dest); }
    await q('update msg_attachments set saved_study_id = $2, saved_at = now(), saved_by = $3 where id = $1', [row.id, st.id, a.userId]);
    await audit(q, a, 'create', 'study', st.id, `"${name}" saved to the patient file from the email of ${m.from_addr} (${day})`.slice(0, 900));
    return { study_id: st.id, kind: d.save, already: false };
  });
}

/** The attachments of one message with what is known about each (not fetched yet, fetched, refused, gone). */
export async function listAttachments(a: Auth, inboundId: string) {
  return tx(a, async (q) => {
    const m = await messageOf(q, a, inboundId), rows = await q('select * from msg_attachments where inbound_id = $1', [inboundId]), box = await loadInbox(q, a.orgId);
    return { message: { id: m.id, patient_id: m.patient_id, from: m.from_addr, subject: m.subject }, limit_mb: box.config.attach_max_mb,
      attachments: (m.attachments ?? []).map((x) => { const r = rows.find((y: any) => y.part === String(x.part ?? '')); return r ? view(r) : { part: x.part ?? null, name: x.name, size: x.size, state: 'listed', inline: !!x.inline, can_fetch: !!x.part }; }) };
  });
}
