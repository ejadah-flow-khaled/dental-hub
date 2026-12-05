// A stand in mail server for scripts/check-sec2.py: it accepts mail on this machine only (no login, no TLS) and writes one line per message
// with the address, the subject and the plain text, so the check can read the code a patient would get. Not for real mail.
// Run from the project folder: node scripts/sec2-mail-server.mjs [port, default 2527] [file, default /tmp/sec2-mail.jsonl]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(new URL('../server/package.json', import.meta.url));
const { SMTPServer } = require('smtp-server'), { simpleParser } = require('mailparser');

const port = Number(process.argv[2] || 2527), out = process.argv[3] || '/tmp/sec2-mail.jsonl';
new SMTPServer({
  disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true, logger: false,
  onData(stream, session, cb) {
    const parts = [];
    stream.on('data', (d) => parts.push(d));
    stream.on('end', async () => { const m = await simpleParser(Buffer.concat(parts)); fs.appendFileSync(out, JSON.stringify({ at: new Date().toISOString(), to: session.envelope.rcptTo.map((r) => r.address), subject: m.subject ?? '', text: m.text ?? '' }) + '\n'); cb(); });
  },
}).listen(port, '127.0.0.1', () => console.log(`Stand in mail server on 127.0.0.1:${port}, writing to ${out}`));
