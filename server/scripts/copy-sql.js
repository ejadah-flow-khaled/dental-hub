const fs = require('fs'), path = require('path');
const from = path.join(__dirname, '../src/db/migrations'), to = path.join(__dirname, '../dist/db/migrations');
fs.mkdirSync(to, { recursive: true });
for (const f of fs.readdirSync(from)) fs.copyFileSync(path.join(from, f), path.join(to, f));
