// A stand in mail server for trying the messaging screens without any real mailbox. It accepts mail on this machine only, with no login and no TLS,
// keeps nothing but one line per message in a file, and refuses any address that starts with "reject" (to show a failed message).
// Run: node scripts/fake-mail-server.mjs [port, default 2526] [file, default /tmp/fake-mail.jsonl]
import { SMTPServer } from 'smtp-server';
import fs from 'node:fs';

const port = Number(process.argv[2] || 2526), out = process.argv[3] || '/tmp/fake-mail.jsonl';
new SMTPServer({
  disabledCommands: ['STARTTLS', 'AUTH'], authOptional: true, logger: false,
  onRcptTo(addr, _session, cb) { addr.address.startsWith('reject') ? cb(Object.assign(new Error('No such user here'), { responseCode: 550 })) : cb(); },
  onData(stream, session, cb) {
    const parts = [];
    stream.on('data', (d) => parts.push(d));
    stream.on('end', () => {
      const raw = Buffer.concat(parts).toString('utf8');
      fs.appendFileSync(out, JSON.stringify({ at: new Date().toISOString(), to: session.envelope.rcptTo.map((r) => r.address), subject: (raw.match(/^Subject: (.*)$/m) || [])[1], bytes: raw.length, unsubscribe: /^List-Unsubscribe:/im.test(raw), html: /Content-Type: text\/html/i.test(raw) }) + '\n');
      cb();
    });
  },
}).listen(port, '127.0.0.1', () => console.log(`Stand in mail server on 127.0.0.1:${port}, writing one line per message to ${out}`));
