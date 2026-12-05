import { BadRequestException, Controller, ForbiddenException, Get, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { Auth, CurrentAuth, Perm } from '../core/auth';
import { tx } from '../db/db';
import { readTable, writeCsv, writeXlsx } from '../core/sheet';
import { IMPORT_KIND_TYPES, orgTypeOf, wrongTypeSentence } from '../core/orgtypes';
import { FIELDS, ImportRefused, KINDS, Kind, analyse, apply, guessMapping, template, undo } from './importer';
import { BACKUP_DIR, newest } from '../db/backup';

const MAX_FILE = 30 * 1024 * 1024;
function readBody(req: Request): Promise<Buffer> {
  if (Buffer.isBuffer((req as any).body)) return Promise.resolve((req as any).body as Buffer);
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []; let size = 0, over = false;
    req.on('data', (d: Buffer) => { size += d.length; if (size > MAX_FILE) { over = true; parts.length = 0; } else if (!over) parts.push(d); });
    req.on('end', () => (over ? reject(new BadRequestException('The file is larger than 30 MB')) : resolve(Buffer.concat(parts))));
    req.on('error', () => reject(new BadRequestException('The upload was interrupted')));
  });
}
const fileName = (req: Request) => { try { return decodeURIComponent(String(req.headers['x-file-name'] || 'file')).slice(0, 200); } catch { return 'file'; } };
function options(req: Request): { mapping: Record<string, number>; on_existing: 'skip' | 'update' } {
  let o: any = {}; try { o = JSON.parse(decodeURIComponent(String(req.headers['x-import-options'] || '{}'))); } catch { throw new BadRequestException('The import choices could not be read'); }
  const mapping: Record<string, number> = {}; for (const [k, v] of Object.entries(o.mapping ?? {})) if (Number.isInteger(v) && (v as number) >= 0) mapping[k] = v as number;
  return { mapping, on_existing: o.on_existing === 'update' ? 'update' : 'skip' };
}
async function kindFor(a: Auth, raw: string): Promise<Kind> {
  if (!KINDS.includes(raw as Kind)) throw new BadRequestException('Unknown kind of import');
  const type = await orgTypeOf(a.orgId), allowed = IMPORT_KIND_TYPES[raw as Kind];
  if (!type || !allowed.includes(type)) throw new ForbiddenException(wrongTypeSentence(type, allowed));
  return raw as Kind;
}
function table(buf: Buffer) { try { return readTable(buf); } catch (e: any) { throw new BadRequestException(`The file could not be read: ${e.message}`); } }
const refused = (e: unknown) => { if (e instanceof ImportRefused) throw new BadRequestException(e.message); throw e; };
// the rows sent back to the screen: every row with an error or skipped, and the first rows that would be added or updated
/** Rows the screen lists: every problem, then every row kept with a warning (up to 1000 each), then a sample of 30 clean rows. */
const problem = (r: any) => r.status === 'error' || r.status === 'skip', warned = (r: any) => !problem(r) && (r.warnings?.length ?? 0) > 0;
const shown = (rows: any[]) => [...rows.filter(problem).slice(0, 1000), ...rows.filter(warned).slice(0, 1000), ...rows.filter((r) => !problem(r) && !warned(r)).slice(0, 30)].map(({ plan, ...r }) => r);

/** Settings, Import and Settings, Go live. Import: IT and managers (settings.import). Undo and the go live list: IT (settings.groups.manage). */
@Controller('api')
export class GoLiveController {
  @Perm('settings.import') @Get('import/kinds')
  async kinds(@CurrentAuth() a: Auth) {
    const type = await orgTypeOf(a.orgId);
    return KINDS.filter((k) => type && IMPORT_KIND_TYPES[k].includes(type)).map((k) => ({ kind: k, fields: FIELDS[k].map(({ guesses, ...f }) => f) }));
  }

  @Perm('settings.import') @Get('import/:kind/template')
  async template(@CurrentAuth() a: Auth, @Param('kind') raw: string, @Query('format') format: string, @Query('lang') lang: string, @Res() res: Response) {
    const kind = await kindFor(a, raw), rows = template(kind, lang === 'ar' ? 'ar' : 'en'), xlsx = format === 'xlsx';
    res.setHeader('Content-Type', xlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="dental-hub-${kind}-template-${lang === 'ar' ? 'ar' : 'en'}.${xlsx ? 'xlsx' : 'csv'}"`);
    res.send(xlsx ? writeXlsx(rows, kind) : writeCsv(rows));
  }

  /** Step 1: read the file, show its headings and first rows, and guess which column is which. */
  @Perm('settings.import') @Post('import/:kind/read')
  async read(@CurrentAuth() a: Auth, @Param('kind') raw: string, @Req() req: Request) {
    const kind = await kindFor(a, raw), t = table(await readBody(req));
    return { file_name: fileName(req), headers: t.headers, sample: t.rows.slice(0, 5), rows_total: t.rows.length, mapping: guessMapping(kind, t.headers), fields: FIELDS[kind].map(({ guesses, ...f }) => f) };
  }

  /** Step 2: the dry run. Nothing is written. */
  @Perm('settings.import') @Post('import/:kind/check')
  async check(@CurrentAuth() a: Auth, @Param('kind') raw: string, @Req() req: Request) {
    const kind = await kindFor(a, raw), t = table(await readBody(req)), o = options(req);
    return tx(a, async (q) => { const an = await analyse(q, a, kind, t, o.mapping, o.on_existing).catch(refused); return { ...an, rows: shown(an.rows) }; });
  }

  /** Step 3: the import, in one transaction, with the same analysis as the dry run. */
  @Perm('settings.import') @Post('import/:kind/run')
  async run(@CurrentAuth() a: Auth, @Param('kind') raw: string, @Req() req: Request) {
    const kind = await kindFor(a, raw), t = table(await readBody(req)), o = options(req), name = fileName(req);
    return tx(a, async (q) => {
      const an = await analyse(q, a, kind, t, o.mapping, o.on_existing).catch(refused);
      const done = await apply(q, a, kind, an, { fileName: name, onExisting: o.on_existing });
      return { ...an, rows: shown(an.rows), batch_id: done.batch_id, passwords: done.passwords };
    });
  }

  @Perm('settings.import') @Get('import/batches')
  batches(@CurrentAuth() a: Auth) {
    return tx(a, (q) => q(`select b.id, b.kind, b.file_name, b.rows_total, b.added, b.updated, b.skipped, b.errors, b.on_existing, b.created_at, b.undone_at,
      (select name from users where id = b.created_by) as by_name, (b.undone_at is null and b.created_at > now() - interval '7 days') as can_undo from import_batches b order by b.created_at desc limit 100`));
  }

  @Perm('settings.groups.manage') @Post('import/batches/:id/undo')
  undo(@CurrentAuth() a: Auth, @Param('id') id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new BadRequestException('There is no such import');
    return tx(a, (q) => undo(q, a, id).catch(refused));
  }

  /** The list a clinic finishes before its first real day. Each item is worked out from the data, with the page that fixes it. */
  @Perm('settings.groups.manage') @Get('go-live')
  async goLive(@CurrentAuth() a: Auth) {
    const type = await orgTypeOf(a.orgId), patients = type !== 'dental_lab', treats = type === 'clinic' || type === 'clinic_chain' || type === 'faculty';
    // a successful email test (Settings, Messaging) leaves the audit line 'email test sent' (modules/messaging.ts sendTest)
    // the backups are kept on the server's disk; a backup check writes its result next to the backup it checked (db/backup.ts)
    const dir = newest(), checkFile = dir ? path.join(dir, 'check.json') : '', check = checkFile && fs.existsSync(checkFile) ? JSON.parse(fs.readFileSync(checkFile, 'utf8')) : null;
    const recentCheck = !!check?.pass && Date.now() - new Date(check.checked_at).getTime() < 7 * 86400000;
    const items = await tx(a, async (q) => {
      const one = async (sql: string, p: any[] = []) => (await q(sql, p))[0] ?? {};
      const org = await one('select name, name_ar, settings from organisations where id = $1', [a.orgId]);
      const counts = await one(`select (select count(*)::int from branches where deleted_at is null) as branches,
        (select count(*)::int from memberships where deleted_at is null) as users,
        (select count(*)::int from memberships where deleted_at is null and cardinality(group_ids) = 0) as no_group,
        (select count(*)::int from memberships where deleted_at is null and is_doctor) as doctors,
        (select count(*)::int from rooms) as rooms, (select count(*)::int from visit_types) as visit_types,
        (select count(*)::int from branches b where b.deleted_at is null and not exists (select 1 from treasuries t where t.branch_id = b.id)) as branches_without_box,
        (select count(*)::int from message_templates where deleted_at is null) as templates,
        (select count(*)::int from procedures where deleted_at is null and price > 0) as priced, (select count(*)::int from procedures where deleted_at is null and price = 0 and category <> 'Old work') as unpriced`);
      const it = await one(`select count(*)::int as n, count(*) filter (where u.totp_enabled)::int as on from memberships m join users u on u.id = m.user_id join permission_groups g on g.id = any(m.group_ids)
        where m.deleted_at is null and g.name = 'IT'`);
      const mail = await one(`select count(*)::int as n from audit_log where entity = 'messaging_settings' and action = 'test' and summary = 'email test sent'`);
      return { org, counts, it, mail };
    });
    const samples: any[] = (await tx({}, (q) => q(`select name from organisations where name in ('Smile Point Clinics','Delta Dental Clinic','Delta Dental Lab','Nile Scan Radiology Centre','Nile Dental Faculty')`)));
    const s = items.org.settings ?? {}, c = items.counts;
    const list = [
      { key: 'profile', label: 'Organisation profile: name, phone and address', done: !!(items.org.name && s.phone && s.address), link: '/settings?tab=Clinic%20profile' },
      { key: 'logo', label: 'Logo on printed papers', done: null, info: 'Not part of this version: printed papers carry the organisation name.', link: '' },
      { key: 'branches', label: 'Branches', done: c.branches > 0, count: c.branches, link: '/settings?tab=Branches' },
      { key: 'users', label: 'Users, each in a permission group', done: c.users > 1 && c.no_group === 0, count: c.users, link: '/settings?tab=Users' },
      { key: 'it_2fa', label: 'Two factor login for every IT user', done: items.it.n > 0 && items.it.on === items.it.n, count: items.it.on, of: items.it.n, link: '/account' },
      ...(treats ? [{ key: 'prices', label: 'Prices of the procedures', done: c.priced > 0 && c.unpriced === 0, count: c.priced, of: c.priced + c.unpriced, link: '/settings?tab=Procedures%20and%20prices' }] : []),
      ...(patients ? [
        { key: 'doctor', label: 'At least one dentist', done: c.doctors > 0, count: c.doctors, link: '/settings?tab=Users' },
        { key: 'rooms', label: 'Rooms', done: c.rooms > 0, count: c.rooms, link: '/settings?tab=Rooms' },
        { key: 'visit_types', label: 'Visit types', done: c.visit_types > 0, count: c.visit_types, link: '/settings?tab=Visit%20types' },
        { key: 'templates', label: 'Message templates', done: c.templates > 0, count: c.templates, link: '/crm' },
      ] : []),
      { key: 'treasury', label: 'A money box in every branch', done: c.branches > 0 && c.branches_without_box === 0, link: '/settings?tab=Treasury%20boxes' },
      { key: 'backups', label: 'Daily backups switched on', done: process.env.DH_BACKUP_HOUR !== undefined && process.env.DH_BACKUP_HOUR !== '', info: 'Set by the installer, or by DH_BACKUP_HOUR on the server.', link: '' },
      { key: 'backup_check', label: 'A backup checked in the last 7 days', done: recentCheck, info: dir ? `Newest backup: ${path.basename(dir)}` : `No backup yet in ${BACKUP_DIR}. Run: npm run backup, then npm run backup:check`, link: '' },
      { key: 'email', label: 'The email channel tested', done: items.mail.n > 0, link: '/settings?tab=Messaging' },
      { key: 'no_sample', label: 'No sample data on this server', done: samples.length === 0, info: samples.length ? `Sample organisations found: ${samples.map((x) => x.name).join(', ')}` : '', link: '' },
    ];
    return { type, items: list, ready: list.every((i) => i.done !== false) };
  }
}
