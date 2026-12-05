/**
 * A small stand in IMAP server for the tests and for the browser check. It holds one mailbox (INBOX) in memory and speaks just enough of
 * IMAP4rev1 for a client to log in, open the mailbox, fetch headers, structure and single parts by UID, and set flags.
 * Messages keep their real MIME structure (nested multiparts, base64 and quoted printable parts, RFC 2231 file names), so single parts can be fetched as a real server serves them.
 * It is NOT a mail server: no TLS, no search, no other folders. Every command it receives is kept in `commands`, so a test can
 * check what the client asked for (for example that it never fetched an attachment).
 */
import * as net from 'node:net';

type Part = { rawHeader: Buffer; body: Buffer; type: string; subtype: string; params: Record<string, string>; encoding: string; disp: { type: string; params: Record<string, string> } | null; children: Part[]; headers: Record<string, string> };
export type FakeMessage = { uid: number; raw: Buffer; flags: Set<string>; date: Date };

const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const paramList = (p: Record<string, string>) => (Object.keys(p).length ? `(${Object.entries(p).map(([k, v]) => `${q(k.toUpperCase())} ${q(v)}`).join(' ')})` : 'NIL');
function splitValue(v: string): { value: string; params: Record<string, string> } {
  const [first, ...rest] = v.split(';'), params: Record<string, string> = {};
  for (const r of rest) { const m = r.match(/^\s*([^=\s]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s;]*))/); if (m) params[m[1].toLowerCase()] = (m[2] ?? m[3] ?? '').replace(/\\(.)/g, '$1'); }
  return { value: first.trim().toLowerCase(), params };
}
function parsePart(buf: Buffer): Part {
  let cut = buf.indexOf('\r\n\r\n'), gap = 4; if (cut < 0) { cut = buf.indexOf('\n\n'); gap = 2; } if (cut < 0) { cut = buf.length; gap = 0; }
  const rawHeader = buf.subarray(0, cut), body = buf.subarray(cut + gap), headers: Record<string, string> = {};
  for (const l of rawHeader.toString('latin1').replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) { const m = l.match(/^([^:\s]+):\s*(.*)$/); if (m) headers[m[1].toLowerCase()] = m[2]; }
  const ct = splitValue(headers['content-type'] ?? 'text/plain; charset=us-ascii'), [type, subtype] = ct.value.split('/'), cd = headers['content-disposition'] ? splitValue(headers['content-disposition']) : null;
  const part: Part = { rawHeader, body, type: type || 'text', subtype: subtype || 'plain', params: ct.params, encoding: (headers['content-transfer-encoding'] ?? '7bit').trim().toLowerCase(), disp: cd ? { type: cd.value, params: cd.params } : null, children: [], headers };
  if (part.type === 'multipart' && ct.params.boundary) {
    const text = body.toString('latin1'), mark = `--${ct.params.boundary}`, pieces = text.split(new RegExp(`(?:^|\\r?\\n)${mark.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*(?:\\r?\\n|$)`));
    for (const piece of pieces.slice(1, -1)) part.children.push(parsePart(Buffer.from(piece, 'latin1')));
  } else if (part.type === 'message' && part.subtype === 'rfc822') part.children.push(parsePart(body));
  return part;
}
const lines = (b: Buffer) => b.toString('latin1').split('\n').length - (b.length && b[b.length - 1] === 10 ? 1 : 0);
function structure(p: Part): string {
  if (p.type === 'multipart') { const { boundary, ...rest } = p.params; return `(${p.children.map(structure).join('')} ${q(p.subtype.toUpperCase())} ${paramList({ boundary: boundary ?? '', ...rest })} NIL NIL NIL)`; }
  const disp = p.disp ? `(${q(p.disp.type.toUpperCase())} ${paramList(p.disp.params)})` : 'NIL';
  let s = `(${q(p.type.toUpperCase())} ${q(p.subtype.toUpperCase())} ${paramList(p.params)} NIL NIL ${q(p.encoding.toUpperCase())} ${p.body.length}`;
  if (p.type === 'text') s += ` ${lines(p.body)}`;
  if (p.type === 'message' && p.subtype === 'rfc822') { const c = p.children[0]; s += ` (${c.headers.date ? q(c.headers.date) : 'NIL'} ${c.headers.subject ? q(c.headers.subject) : 'NIL'} NIL NIL NIL NIL NIL NIL NIL ${c.headers['message-id'] ? q(c.headers['message-id']) : 'NIL'}) ${structure(c)} ${lines(p.body)}`; }
  return `${s} NIL ${disp} NIL NIL)`;
}
/** The bytes of one section, as BODY[section] names it. */
function section(raw: Buffer, root: Part, spec: string): Buffer {
  const s = spec.toUpperCase(); if (!s) return raw; if (s === 'HEADER') return Buffer.concat([root.rawHeader, Buffer.from('\r\n\r\n')]); if (s === 'TEXT') return root.body;
  const hf = s.match(/^HEADER\.FIELDS \(([^)]*)\)$/);
  if (hf) { const want = hf[1].split(/\s+/).map((x) => x.toLowerCase()), out: string[] = []; let keep = false; for (const l of root.rawHeader.toString('latin1').split(/\r?\n/)) { if (!/^[ \t]/.test(l)) keep = want.includes((l.split(':')[0] ?? '').toLowerCase()); if (keep) out.push(l); } return Buffer.from(out.join('\r\n') + '\r\n\r\n', 'latin1'); }
  const path = s.split('.'), tail = /^(MIME|HEADER|TEXT)$/.test(path[path.length - 1]) ? path.pop()! : '';
  let node = root;
  for (const n of path) { const i = Number(n) - 1; if (node.type === 'multipart') node = node.children[i]; else if (node.type === 'message' && node.subtype === 'rfc822') node = node.children[0].type === 'multipart' ? node.children[0].children[i] : node.children[0]; else if (i !== 0) return Buffer.alloc(0); if (!node) return Buffer.alloc(0); }
  if (tail === 'MIME') return Buffer.concat([node.rawHeader, Buffer.from('\r\n\r\n')]);
  if (tail === 'HEADER' && node.children[0]) return Buffer.concat([node.children[0].rawHeader, Buffer.from('\r\n\r\n')]);
  return node.body;
}
const imapDate = (d: Date) => { const p = d.toUTCString().split(' '); return `${p[1]}-${p[2]}-${p[3]} ${p[4]} +0000`; };

export class FakeImap {
  messages: FakeMessage[] = []; uidNext = 1; uidValidity = 1000 + Math.floor(Math.random() * 100000); commands: string[] = []; logins = 0; port = 0;
  private server: net.Server; private sockets = new Set<net.Socket>();
  constructor(public user = 'clinic-mailbox', public pass = 'imap-secret') {
    this.server = net.createServer((sock) => this.serve(sock));
  }
  /** Puts one message in the mailbox, as if it had just arrived. Returns its UID. */
  add(raw: string | Buffer, date = new Date()): number { const uid = this.uidNext++; this.messages.push({ uid, raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'utf8'), flags: new Set(), date }); return uid; }
  /** Takes a message out of the mailbox, as if someone deleted it there (EXPUNGE). */
  remove(uid: number) { this.messages = this.messages.filter((m) => m.uid !== uid); }
  listen(port = 0): Promise<number> { return new Promise((res) => this.server.listen(port, '127.0.0.1', () => { this.port = (this.server.address() as net.AddressInfo).port; res(this.port); })); }
  close(): Promise<void> { for (const s of this.sockets) s.destroy(); return new Promise((res) => this.server.close(() => res())); }

  private serve(sock: net.Socket) {
    this.sockets.add(sock); sock.on('close', () => this.sockets.delete(sock)); sock.on('error', () => undefined);
    let buf = Buffer.alloc(0), line = '', need = 0, authed = false, selected = false, readOnly = true;
    const send = (...xs: (string | Buffer)[]) => { for (const x of xs) sock.write(x as any); };
    const handle = (full: string) => {
      const m = full.match(/^(\S+)\s+(UID\s+)?(\S+)\s*([\s\S]*)$/i); if (!m) return send('* BAD could not read the command\r\n');
      const tag = m[1], uid = !!m[2], cmd = m[3].toUpperCase(), args = m[4] ?? '';
      this.commands.push(cmd === 'LOGIN' ? 'LOGIN ***' : `${uid ? 'UID ' : ''}${cmd} ${args}`.trim());
      const ok = (text = `${cmd} completed`) => send(`${tag} OK ${text}\r\n`), no = (text: string) => send(`${tag} NO ${text}\r\n`);
      const strs = () => [...args.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((x) => (x[1] !== undefined ? x[1].replace(/\\(.)/g, '$1') : x[2]));
      if (cmd === 'CAPABILITY') { send('* CAPABILITY IMAP4rev1\r\n'); return ok(); }
      if (cmd === 'NOOP') return ok();
      if (cmd === 'LOGOUT') { send('* BYE the stand in server says goodbye\r\n'); ok(); return sock.end(); }
      if (cmd === 'LOGIN') { const [u, p] = strs(); this.logins++; if (u === this.user && p === this.pass) { authed = true; return ok('[CAPABILITY IMAP4rev1] LOGIN completed'); } return no('[AUTHENTICATIONFAILED] Invalid credentials'); }
      if (!authed) return no('Log in first');
      if (cmd === 'LIST' || cmd === 'LSUB') { const [, name] = strs(); if (!name) send(`* ${cmd} (\\Noselect) "/" ""\r\n`); else if (/^(inbox|\*|%)$/i.test(name)) send(`* ${cmd} (\\HasNoChildren) "/" "INBOX"\r\n`); return ok(); }
      if (cmd === 'SELECT' || cmd === 'EXAMINE') {
        const [name] = strs(); if (!/^inbox$/i.test(name ?? '')) return no('[NONEXISTENT] Mailbox does not exist');
        selected = true; readOnly = cmd === 'EXAMINE';
        send(`* ${this.messages.length} EXISTS\r\n* 0 RECENT\r\n* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n* OK [PERMANENTFLAGS (${readOnly ? '' : '\\Answered \\Flagged \\Deleted \\Seen \\Draft'})] flags\r\n* OK [UIDVALIDITY ${this.uidValidity}] valid\r\n* OK [UIDNEXT ${this.uidNext}] next\r\n`);
        return ok(`[${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${cmd} completed`);
      }
      if (cmd === 'CLOSE' || cmd === 'UNSELECT') { selected = false; return ok(); }
      if (!selected) return no('Open a mailbox first');
      const pick = (set: string) => { const max = this.messages.length ? this.messages[this.messages.length - 1].uid : 0, seqMax = this.messages.length, out = new Set<FakeMessage>();
        for (const piece of set.split(',')) { const [a, b] = piece.split(':').map((x) => (x === '*' ? (uid ? max : seqMax) : Number(x))); const lo = Math.min(a, b ?? a), hi = Math.max(a, b ?? a);   // "5:*" always includes the last message, as real servers do
          this.messages.forEach((msg, i) => { const n = uid ? msg.uid : i + 1; if (n >= lo && n <= hi) out.add(msg); }); }
        return [...out]; };
      if (cmd === 'FETCH') {
        const sm = args.match(/^(\S+)\s+([\s\S]+)$/); if (!sm) return send(`${tag} BAD FETCH needs a set and items\r\n`);
        const items = (sm[2].replace(/^\(|\)$/g, '').match(/BODY(?:\.PEEK)?\[[^\]]*\](?:<\d+(?:\.\d+)?>)?|[A-Za-z0-9.]+/g) ?? []).map((x) => x.toUpperCase());
        for (const msg of pick(sm[1])) {
          const root = parsePart(msg.raw), parts: (string | Buffer)[] = [], add = (x: string | Buffer) => { if (parts.length) parts.push(' '); parts.push(x); };
          add(`UID ${msg.uid}`);
          for (const it of items) {
            if (it === 'UID') continue;
            if (it === 'FLAGS') add(`FLAGS (${[...msg.flags].join(' ')})`); else if (it === 'INTERNALDATE') add(`INTERNALDATE "${imapDate(msg.date)}"`); else if (it === 'RFC822.SIZE') add(`RFC822.SIZE ${msg.raw.length}`);
            else if (it === 'BODYSTRUCTURE') add(`BODYSTRUCTURE ${structure(root)}`);
            else { const b = it.match(/^BODY(\.PEEK)?\[([^\]]*)\]/); if (!b) continue; const data = section(msg.raw, root, b[2]); if (!b[1] && !readOnly) msg.flags.add('\\Seen'); add(`BODY[${b[2]}] {${data.length}}\r\n`); parts.push(data); }
          }
          send(`* ${this.messages.indexOf(msg) + 1} FETCH (`, ...parts, ')\r\n');
        }
        return ok();
      }
      if (cmd === 'STORE') {
        const sm = args.match(/^(\S+)\s+([+-]?FLAGS(?:\.SILENT)?)\s+\(?([^)]*)\)?/i); if (!sm) return send(`${tag} BAD STORE needs a set and flags\r\n`); if (readOnly) return no('The mailbox is open read only');
        for (const msg of pick(sm[1])) { const fl = sm[3].split(/\s+/).filter(Boolean), op = sm[2][0]; if (op === '+') fl.forEach((f) => msg.flags.add(f)); else if (op === '-') fl.forEach((f) => msg.flags.delete(f)); else msg.flags = new Set(fl);
          if (!/SILENT/i.test(sm[2])) send(`* ${this.messages.indexOf(msg) + 1} FETCH (UID ${msg.uid} FLAGS (${[...msg.flags].join(' ')}))\r\n`); }
        return ok();
      }
      send(`${tag} BAD the stand in server does not know ${cmd}\r\n`);
    };
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, typeof d === 'string' ? Buffer.from(d) : d]);
      for (;;) {
        if (need) { if (buf.length < need) return; line += q(buf.subarray(0, need).toString('utf8')); buf = buf.subarray(need); need = 0; }   // a literal is read as one quoted string
        const end = buf.indexOf('\r\n'); if (end < 0) return;
        line += buf.subarray(0, end).toString('utf8'); buf = buf.subarray(end + 2);
        const lit = line.match(/\{(\d+)(\+?)\}$/);
        if (lit) { line = line.slice(0, -lit[0].length); need = Number(lit[1]); if (!lit[2]) sock.write('+ go ahead\r\n'); continue; }
        const full = line; line = ''; handle(full);
      }
    });
    sock.write('* OK the stand in IMAP server is ready\r\n');
  }
}
