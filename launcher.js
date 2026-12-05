// Starts the Dental Hub server and remembers its process id, so STOP.bat can end it cleanly.
const fs = require('fs');
const path = require('path');
const dataDir = process.env.DH_DATA_DIR || path.join(__dirname, 'data');
try { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(path.join(dataDir, 'server.pid'), String(process.pid)); } catch (e) { /* the server still runs */ }
const main = require('./server/dist/main.js');
const started = typeof main.start === 'function' ? main.start() : Promise.reject(new Error('server/dist/main.js does not export start()'));
started.catch((e) => { console.error(e); process.exit(1); });
