import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { Q, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, branchClause } from '../core/auth';

export const STATUSES = ['open', 'confirmed', 'checked_in', 'in_progress', 'completed', 'delayed', 'canceled', 'no_show', 'waiting_list', 'note'];
export const APPT_SELECT = `select ap.id, ap.branch_id, ap.patient_id, ap.doctor_id, ap.room_id, ap.visit_type_id, ap.starts_at, ap.ends_at, ap.status, ap.note,
  pe.full_name as patient_name, pe.phone as patient_phone, p.file_no, (p.medical_alert is not null) as medical_alert, p.medical_alert as medical_alert_text, (p.balance > 0) as unpaid, p.balance,
  u.name as doctor_name, u.name_ar as doctor_name_ar, r.name as room_name, r.name_ar as room_name_ar, vt.name as visit_type, vt.name_ar as visit_type_ar, vt.color as visit_color
  from appointments ap left join patients p on p.id = ap.patient_id left join persons pe on pe.id = p.person_id
  left join users u on u.id = ap.doctor_id left join rooms r on r.id = ap.room_id left join visit_types vt on vt.id = ap.visit_type_id`;

async function clash(q: Q, roomId: string, starts: string, ends: string, exceptId?: string) {
  return q(`select ap.id from appointments ap where ap.room_id = $1 and ap.deleted_at is null and ap.status not in ('canceled','no_show','note','waiting_list')
    and ap.starts_at < $3 and ap.ends_at > $2 and ($4::uuid is null or ap.id <> $4) limit 1`, [roomId, starts, ends, exceptId ?? null]);
}

@Controller('api/appointments')
export class AppointmentsController {
  @Perm('calendar.view', 'dashboard.view') @Get()
  list(@CurrentAuth() a: Auth, @Query() query: any) {
    const from = query.from || query.date, to = query.to || query.date;
    if (!from) throw new BadRequestException('date or from is required');
    return tx(a, (q) => {
      const params: any[] = [from, to];
      let where = `ap.deleted_at is null and ap.starts_at >= ($1::date at time zone 'Africa/Cairo') and ap.starts_at < (($2::date + 1) at time zone 'Africa/Cairo')`;
      where += branchClause(a, 'ap.branch_id', params, query.branch);
      for (const [k, col] of [['doctor', 'ap.doctor_id'], ['room', 'ap.room_id'], ['patient', 'ap.patient_id'], ['status', 'ap.status']] as const)
        if (query[k]) { params.push(query[k]); where += ` and ${col} = $${params.length}`; }
      return q(`${APPT_SELECT} where ${where} order by ap.starts_at, r.sort limit 2000`, params);
    });
  }

  @Perm('appointments.create') @Post()
  create(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.branch_id || !b.starts_at || !b.ends_at) throw new BadRequestException('Branch, start and end are required');
    if (new Date(b.ends_at) <= new Date(b.starts_at)) throw new BadRequestException('End must be after start');
    if (!allowedBranch(a, b.branch_id)) throw new ForbiddenException('No access to this branch');
    const status = b.status ?? 'open';
    if (!STATUSES.includes(status)) throw new BadRequestException('Unknown status');
    if (status !== 'note' && !b.patient_id) throw new BadRequestException('Choose a patient');
    return tx(a, async (q) => {
      if (b.room_id && !b.allow_overlap && (await clash(q, b.room_id, b.starts_at, b.ends_at)).length) throw new ConflictException('This room already has an appointment at that time');
      const [r] = await q(`insert into appointments(org_id, branch_id, patient_id, doctor_id, room_id, visit_type_id, starts_at, ends_at, status, note, created_by)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`, [a.orgId, b.branch_id, b.patient_id || null, b.doctor_id || null, b.room_id || null, b.visit_type_id || null, b.starts_at, b.ends_at, status, b.note ?? null, a.userId]);
      await q('insert into appointment_status_log(org_id, appointment_id, to_status, by_user) values ($1,$2,$3,$4)', [a.orgId, r.id, status, a.userId]);
      await audit(q, a, 'create', 'appointment', r.id); return r;
    });
  }

  @Perm('appointments.edit', 'appointments.status') @Patch(':id')
  update(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const [cur] = await q('select * from appointments where id = $1 and deleted_at is null', [id]);
      if (!cur) throw new NotFoundException();
      if (!allowedBranch(a, cur.branch_id)) throw new ForbiddenException('No access to this branch');
      const onlyStatus = Object.keys(b).every((k) => k === 'status');
      if (!onlyStatus && !a.perms.has('appointments.edit')) throw new ForbiddenException('Missing permission: appointments.edit');
      if (b.status !== undefined && !a.perms.has('appointments.status') && !a.perms.has('appointments.edit')) throw new ForbiddenException('Missing permission: appointments.status');
      if (b.status !== undefined && !STATUSES.includes(b.status)) throw new BadRequestException('Unknown status');
      const next = { ...cur, ...b };
      if (new Date(next.ends_at) <= new Date(next.starts_at)) throw new BadRequestException('End must be after start');
      const moved = b.room_id !== undefined || b.starts_at !== undefined || b.ends_at !== undefined;
      if (moved && next.room_id && !b.allow_overlap && (await clash(q, next.room_id, next.starts_at, next.ends_at, id)).length) throw new ConflictException('This room already has an appointment at that time');
      await q(`update appointments set patient_id = $2, doctor_id = $3, room_id = $4, visit_type_id = $5, starts_at = $6, ends_at = $7, status = $8, note = $9, updated_at = now() where id = $1`,
        [id, next.patient_id, next.doctor_id, next.room_id, next.visit_type_id, next.starts_at, next.ends_at, next.status, next.note]);
      if (b.status !== undefined && b.status !== cur.status) await q('insert into appointment_status_log(org_id, appointment_id, from_status, to_status, by_user) values ($1,$2,$3,$4,$5)', [a.orgId, id, cur.status, b.status, a.userId]);
      await audit(q, a, moved ? 'move' : 'update', 'appointment', id, b.status ? `status ${cur.status} to ${b.status}` : undefined);
      return { ok: true };
    });
  }

  @Perm('appointments.delete') @Delete(':id')
  remove(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const r = await q('update appointments set deleted_at = now() where id = $1 and deleted_at is null returning id', [id]); if (!r.length) throw new NotFoundException(); await audit(q, a, 'delete', 'appointment', id); return { ok: true }; });
  }

  @Perm('calendar.view') @Get(':id/history')
  history(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, (q) => q('select l.from_status, l.to_status, l.at, u.name as by from appointment_status_log l left join users u on u.id = l.by_user where l.appointment_id = $1 order by l.at', [id]));
  }
}
