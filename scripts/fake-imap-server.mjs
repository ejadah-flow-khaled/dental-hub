// A stand in IMAP mailbox for trying the inbox screens without any real mail account. It listens on this machine only, with no TLS,
// and holds one folder (INBOX) in memory. Every file with the ending .eml that appears in the drop folder becomes a new message in the mailbox.
// It is the same small server the automated tests use (server/src/test/fakeimap.ts), so run `npm run build` first.
// Run: node scripts/fake-imap-server.mjs [port, default 2143] [drop folder, default /tmp/fake-imap-drop] [user, default clinic-mailbox] [password, default imap-test]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { FakeImap } = require('../server/dist/test/fakeimap.js');

const port = Number(process.argv[2] || 2143), drop = process.argv[3] || '/tmp/fake-imap-drop', user = process.argv[4] || 'clinic-mailbox', pass = process.argv[5] || 'imap-test';
fs.mkdirSync(drop, { recursive: true });
const box = new FakeImap(user, pass), seen = new Set();
await box.listen(port);
setInterval(() => {
  for (const f of fs.readdirSync(drop).filter((x) => x.endsWith('.eml')).sort()) {
    if (seen.has(f)) continue; seen.add(f);
    console.log(`new message ${f}: UID ${box.add(fs.readFileSync(path.join(drop, f), 'utf8'))}`);
  }
}, 300);
console.log(`Stand in IMAP mailbox on 127.0.0.1:${port}, user ${user}. Put .eml files in ${drop} to make mail arrive.`);
