import { Controller, Get, Query } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm } from '../core/auth';
import { runList } from '../core/list';
import { RESOURCES } from './resources';

/** Every module on the shared engine shows up in the deleted records log by itself. */
const MORE = Object.entries(RESOURCES).map(([key, r]) => `union all select x.id, '${r.entity}' as entity, (${r.label})::text as label, x.deleted_at, '${key}' as res from ${r.table} x where x.deleted_at is not null`).join('\n');

@Controller('api/logs')
export class LogsController {
  @Perm('logs.audit.view') @Get('audit')
  audit(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => runList(q, {
      from: 'audit_log l left join users u on u.id = l.user_id', where: 'true',
      columns: { id: 'l.id', at: 'l.at', user: 'u.name', action: 'l.action', entity: 'l.entity', entity_id: 'l.entity_id', summary: 'l.summary' },
      search: ['u.name', 'l.summary', 'l.entity_id'], dateColumn: 'l.at',
      filters: { action: 'l.action = $v', entity: 'l.entity = $v', user: 'l.user_id = $v' }, defaultSort: 'at', defaultDir: 'desc',
    }, query));
  }

  @Perm('logs.deleted.view') @Get('deleted')
  deleted(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => runList(q, {
      from: `(select p.id, 'patient' as entity, pe.full_name || ' (file ' || p.file_no || ')' as label, p.deleted_at, null::text as res from patients p join persons pe on pe.id = p.person_id where p.deleted_at is not null
              union all select ap.id, 'appointment', to_char(ap.starts_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI'), ap.deleted_at, null from appointments ap where ap.deleted_at is not null
              union all select g.id, 'permission_group', g.name, g.deleted_at, null from permission_groups g where g.deleted_at is not null
              ${MORE}) d`,
      where: 'true', columns: { id: 'd.id', entity: 'd.entity', label: 'd.label', deleted_at: 'd.deleted_at', res: 'd.res' },
      search: ['d.label'], dateColumn: 'd.deleted_at', filters: { entity: 'd.entity = $v' }, defaultSort: 'deleted_at', defaultDir: 'desc',
    }, query));
  }
}
