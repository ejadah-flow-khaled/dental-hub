import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import * as express from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from './app.module';
import { migrate } from './db/migrate';
import { ensureDatabase } from './db/embedded';
import { pool, poolStopping } from './db/db';
import { scheduleDaily } from './db/backup';
import { startMessagingWorker } from './modules/messaging';

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
  app.use(cookieParser());
  // File uploads arrive as the raw request body. This reader runs before the normal JSON reader, only on the upload address.
  app.use('/api/studies/:id/files', express.raw({ type: () => true, limit: '300mb' }));
  app.use('/api/pub/portal/:token/photo', express.raw({ type: () => true, limit: '15mb' }));   // a photo sent by a patient from the portal
  app.use('/api/portal/session/photo', express.raw({ type: () => true, limit: '15mb' }));      // the same photo, sent by a patient who logged in to the portal
  app.use('/api/files/:id/analyse', express.raw({ type: () => true, limit: '20mb' }));          // the picture to analyse, sent by the viewer as plain RGB bytes
  app.use('/api/ai/transcribe', (req: any, res: any, next: any) => (req.method === 'POST' ? express.raw({ type: () => true, limit: '32mb' })(req, res, next) : next()));   // a recording to turn into text: plain 16 bit samples, never stored
  app.use('/api/ai/face-landmarks', express.raw({ type: () => true, limit: '2mb' }));            // a face photo for the smile design tool, plain RGB bytes, at most 640 pixels a side
  app.use('/api/pub/wa/:hook', express.raw({ type: () => true, limit: '2mb' }));                 // Meta's webhook: the signature is checked over the exact bytes received
  // The same server hands out the web app, so the browser and the desktop shell load one address.
  const web = path.join(__dirname, '../../web/dist');
  if (fs.existsSync(web)) {
    app.useStaticAssets(web);
    app.use((req: any, res: any, next: any) => (req.method === 'GET' && !req.path.startsWith('/api') ? res.sendFile(path.join(web, 'index.html')) : next()));
  }
  return app;
}

// Starting the server is exported as well as run directly, because the portable Windows build starts it through
// launcher.js (which records the process id first, so STOP.bat can end it). Requiring this file must therefore
// start the server too, not just define it.
export async function start() {
  const stopDb = await ensureDatabase();
  // A clean stop: stop taking requests, close our database connections, and only then stop the built in database, so it shuts down without errors.
  let running: { close(): Promise<unknown> } | null = null, stopping = false;
  if (stopDb) for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, async () => {
    if (stopping) return; stopping = true; poolStopping();
    try { await running?.close(); } catch { /* already closed */ }
    try { await pool.end(); } catch { /* already ended */ }
    try { await stopDb(); } finally { process.exit(0); }
  });
  await migrate();
  // The desktop app loads the fake sample data by itself on its first start, so a new user never meets an empty screen.
  if (process.env.DH_SEED_ON_EMPTY === '1' && !(await pool.query('select 1 from organisations limit 1')).rows.length) { console.log('First start: loading sample data. This takes a few minutes.'); await (await import('./db/seed.js')).seed(); }
  const app = await createApp(); running = app;
  const port = Number(process.env.PORT || 4300);
  await app.listen(port, process.env.HOST || '0.0.0.0');
  console.log(`Dental Hub is running on http://localhost:${port}`);
  startMessagingWorker();   // sends what waits in the outbox (email, and WhatsApp when the clinic switched it on)
  if (scheduleDaily()) console.log(`A backup is made every day in hour ${process.env.DH_BACKUP_HOUR} (clinic time), in the folder backups. The last 14 are kept.`);
  return app;
}

// Every way of starting the server (node server/dist/main.js, launcher.js, the installers) goes through start().
if (require.main === module) {
  start().catch((e) => { console.error(e); process.exit(1); });
}
