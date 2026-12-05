import { Controller, Get, Res } from '@nestjs/common';
import { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { Public } from '../core/auth';
import { pool } from '../db/db';

/**
 * One address that the installer, the updater and a monitor can ask without logging in: is the server up, does the database answer,
 * and are all database changes of this version applied. It carries no secrets and nothing about any clinic or patient.
 */
@Controller('api')
export class HealthController {
  @Public() @Get('health')
  async health(@Res({ passthrough: true }) res: Response) {
    const expected = fs.readdirSync(path.join(__dirname, '../db/migrations')).filter((f) => f.endsWith('.sql')).sort();
    let database = false, applied: string[] = [];
    try { applied = (await pool.query('select name from schema_migrations')).rows.map((r) => r.name as string); database = true; } catch { /* the database does not answer */ }
    const missing = expected.filter((f) => !applied.includes(f)), upToDate = database && missing.length === 0;
    let version = 'unknown'; try { version = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')).version; } catch { /* keep unknown */ }
    if (!upToDate) res.status(503);
    return { ok: upToDate, version, release: process.env.DH_RELEASE || null, database, migrations: { expected: expected.length, applied: applied.filter((f) => expected.includes(f)).length, up_to_date: upToDate, last: expected[expected.length - 1] ?? null }, time: new Date().toISOString() };
  }
}
