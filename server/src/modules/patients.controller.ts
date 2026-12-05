import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import * as crypto from 'crypto';
import { Q, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, branchClause } from '../core/auth';
import { ListSpec, runList, toCsv } from '../core/list';

const PEPPER = process.env.ID_PEPPER || 'dental-hub-local-pepper';
const nidHash = (nid: string) => crypto.createHash('sha256').update(PEPPER + nid.trim()).digest('hex');
const AGE = "date_part('year', age(pe.birth_date))::int";

const spec = (showMoney: boolean): ListSpec => ({
  from: 'patients p join persons pe on pe.id = p.person_id left join users d on d.id = p.assigned_doctor_id left join branches b on b.id = p.branch_id',
  where: 'p.deleted_at is null',
  columns: {
    id: 'p.id', name: 'pe.full_name', name_en: 'pe.full_name_en', file_no: 'p.file_no', phone: 'pe.phone', age: AGE, gender: 'pe.gender',
    branch: 'b.name', branch_ar: 'b.name_ar', doctor: 'd.name', doctor_ar: 'd.name_ar', referral: 'p.referral', insurance_company: 'p.insurance_company', tags: 'p.tags', medical_alert: 'p.medical_alert',
    created_at: 'p.created_at', updated_at: 'p.updated_at',
    ...(showMoney ? { total_paid: 'p.total_paid', balance: 'p.balance' } : {}),
  },
  search: ['pe.full_name', 'pe.full_name_en', 'pe.phone'], searchExact: ['p.file_no::text'],
  dateColumn: 'p.created_at',
  filters: {
    doctor: 'p.assigned_doctor_id = $v', referral: 'p.referral = $v', referral_subtype: 'p.referral_subtype = $v',
    insurance_company: 'p.insurance_company = $v', insurance_policy: 'p.insurance_policy = $v', policy_class: 'p.policy_class = $v',
    tag: '$v = any(p.tags)', price_list: 'p.price_list = $v', created_by: 'p.created_by = $v', has_balance: "($v = '1' and p.balance > 0)",
  },
  totals: showMoney ? { total_paid: 'coalesce(sum(p.total_paid),0)', balance: 'coalesce(sum(p.balance),0)' } : {},
  defaultSort: 'created_at', defaultDir: 'desc',
});

/** Likely duplicates: exact national ID, or same phone, or very similar name with the same birth date. Staff confirm; nothing links on its own. */
async function findMatches(q: Q, b: { national_id?: string; phone?: string; full_name?: string; birth_date?: string }) {
  return q(
    `select pe.id as person_id, pe.full_name, pe.phone, pe.birth_date, p.id as patient_id, p.file_no,
            case when $1 <> '' and pe.national_id_hash = $1 then 'national_id' when $2 <> '' and pe.phone = $2 then 'phone' else 'name' end as reason
       from persons pe left join patients p on p.person_id = pe.id and p.deleted_at is null
      where ($1 <> '' and pe.national_id_hash = $1) or ($2 <> '' and pe.phone = $2)
         or ($3 <> '' and pe.full_name % $3 and similarity(pe.full_name, $3) > 0.6 and ($4::date is null or pe.birth_date = $4::date))
      limit 5`,
    [b.national_id ? nidHash(b.national_id) : '', b.phone ?? '', b.full_name ?? '', b.birth_date || null]);
}

@Controller('api/patients')
export class PatientsController {
  @Perm('patients.view') @Get()
  list(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => { const params: any[] = []; const s = spec(a.perms.has('patients.view_balance')); s.where += branchClause(a, 'p.branch_id', params, query.branch); return runList(q, s, query, params); });
  }

  @Perm('patients.export') @Get('export.csv')
  async export(@CurrentAuth() a: Auth, @Query() query: any, @Res() res: Response) {
    const out = await tx(a, async (q) => {
      const params: any[] = []; const s = spec(a.perms.has('patients.view_balance')); s.where += branchClause(a, 'p.branch_id', params, query.branch);
      const r = await runList(q, s, query, params, { exportAll: true });
      await audit(q, a, 'export', 'patient_list', undefined, `${r.rows.length} rows`); return r;
    });
    const headers = ['file_no', 'name', 'phone', 'age', 'gender', 'branch', 'doctor', ...(a.perms.has('patients.view_balance') ? ['total_paid', 'balance'] : []), 'created_at'];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="patients.csv"'); res.send(toCsv(out.rows, headers));
  }

  @Perm('patients.view') @Get('quick-search')
  quick(@CurrentAuth() a: Auth, @Query('q') term = '') {
    if (term.trim().length < 2) return [];
    return tx(a, (q) => { const params: any[] = []; const s = spec(false); s.where += branchClause(a, 'p.branch_id', params); return runList(q, s, { q: term, pageSize: '8', sort: 'name' }, params).then((r) => r.rows); });
  }

  @Perm('patients.create', 'patients.edit') @Post('match')
  match(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => findMatches(q, b)); }

  @Perm('patients.view') @Get(':id')
  get(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [p] = await q(
        `select p.*, pe.full_name, pe.full_name_en, pe.birth_date, pe.gender, pe.phone, pe.phone2, (pe.national_id_hash is not null) as has_national_id, ${AGE} as age,
                d.name as doctor_name, d.name_ar as doctor_name_ar, b.name as branch_name, b.name_ar as branch_name_ar, cu.name as created_by_name
           from patients p join persons pe on pe.id = p.person_id left join users d on d.id = p.assigned_doctor_id
           left join branches b on b.id = p.branch_id left join users cu on cu.id = p.created_by
          where p.id = $1`, [id]);
      if (!p) throw new NotFoundException('Patient not found');
      if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
      if (!a.perms.has('patients.view_balance')) { delete p.total_paid; delete p.balance; }
      delete p.person_id;
      const [open] = await q("select id, status, starts_at from appointments where patient_id = $1 and deleted_at is null and status in ('checked_in','in_progress') and starts_at::date = (now() at time zone 'Africa/Cairo')::date limit 1", [id]);
      const appointments = await q(`select ap.id, ap.starts_at, ap.ends_at, ap.status, u.name as doctor, vt.name as visit_type from appointments ap left join users u on u.id = ap.doctor_id left join visit_types vt on vt.id = ap.visit_type_id
        where ap.patient_id = $1 and ap.deleted_at is null order by ap.starts_at desc limit 10`, [id]);
      await audit(q, a, 'view', 'patient', id);
      return { ...p, clinical_entry_allowed: !!open, appointments };
    });
  }

  @Perm('patients.create') @Post()
  create(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.full_name?.trim() || !b.branch_id) throw new BadRequestException('Name and branch are required');
    if (!allowedBranch(a, b.branch_id)) throw new ForbiddenException('No access to this branch');
    if (b.phone && !/^\+\d{8,15}$/.test(b.phone)) throw new BadRequestException('Phone needs the country code, for example +201001234567');
    return tx(a, async (q) => {
      if (!b.confirm_new && !b.link_person_id) {
        const matches = await findMatches(q, b);
        if (matches.length) return { needs_confirmation: true, matches };
      }
      let personId = b.link_person_id as string | undefined;
      if (personId) {
        const already = await q('select id, file_no from patients where person_id = $1 and deleted_at is null', [personId]);
        if (already.length) throw new BadRequestException(`This person already has file number ${already[0].file_no}`);
      } else {
        const [pe] = await q(`insert into persons(full_name, full_name_en, birth_date, gender, phone, phone2, national_id_hash, national_id_enc)
          values ($1,$2,$3,$4,$5,$6,$7, case when $8::text is null then null else pgp_sym_encrypt($8::text, $9) end) returning id`,
          [b.full_name.trim(), b.full_name_en ?? null, b.birth_date || null, b.gender ?? null, b.phone ?? null, b.phone2 ?? null, b.national_id ? nidHash(b.national_id) : null, b.national_id ?? null, PEPPER]);
        personId = pe.id;
      }
      await q('select pg_advisory_xact_lock(hashtext($1))', [a.orgId]);
      const [{ next }] = await q('select coalesce(max(file_no), 0) + 1 as next from patients');
      const [p] = await q(`insert into patients(org_id, branch_id, person_id, file_no, title, marital_status, assigned_doctor_id, email, address, referral, referral_subtype, insurance_company, price_list, tags, notes, medical_alert, created_by)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,coalesce($13,'Standard'),coalesce($14::text[],'{}'),$15,$16,$17) returning id, file_no`,
        [a.orgId, b.branch_id, personId, next, b.title ?? null, b.marital_status ?? null, b.assigned_doctor_id || null, b.email ?? null, b.address ?? null, b.referral ?? null, b.referral_subtype ?? null, b.insurance_company ?? null, b.price_list ?? null, b.tags ?? null, b.notes ?? null, b.medical_alert ?? null, a.userId]);
      await audit(q, a, 'create', 'patient', p.id, `file ${p.file_no}`);
      return p;
    });
  }

  @Perm('patients.edit') @Patch(':id')
  update(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (b.phone && !/^\+\d{8,15}$/.test(b.phone)) throw new BadRequestException('Phone needs the country code, for example +201001234567');
    return tx(a, async (q) => {
      const [cur] = await q('select person_id, branch_id from patients where id = $1 and deleted_at is null', [id]);
      if (!cur) throw new NotFoundException();
      if (!allowedBranch(a, cur.branch_id)) throw new ForbiddenException('No access to this branch');
      const pf = ['title', 'marital_status', 'assigned_doctor_id', 'email', 'address', 'country', 'nationality', 'referral', 'referral_subtype', 'insurance_company', 'insurance_policy', 'policy_class', 'price_list', 'tags', 'lead_stage', 'notes', 'medical_alert'];
      const sets: string[] = [], params: any[] = [id];
      for (const f of pf) if (b[f] !== undefined) { params.push(b[f] === '' ? null : b[f]); sets.push(`${f} = $${params.length}`); }
      await q(`update patients set ${[...sets, 'updated_at = now()'].join(', ')} where id = $1`, params);
      const ef = ['full_name', 'full_name_en', 'birth_date', 'gender', 'phone', 'phone2'];
      const es: string[] = [], ep: any[] = [cur.person_id];
      for (const f of ef) if (b[f] !== undefined) { ep.push(b[f] === '' ? null : b[f]); es.push(`${f} = $${ep.length}`); }
      if (es.length) await q(`update persons set ${[...es, 'updated_at = now()'].join(', ')} where id = $1`, ep);
      await audit(q, a, 'update', 'patient', id, Object.keys(b).join(', '));
      return { ok: true };
    });
  }

  @Perm('patients.delete') @Delete(':id')
  remove(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const r = await q('update patients set deleted_at = now() where id = $1 and deleted_at is null returning file_no', [id]); if (!r.length) throw new NotFoundException(); await audit(q, a, 'delete', 'patient', id, `file ${r[0].file_no}`); return { ok: true }; });
  }

  @Perm('patients.restore') @Post(':id/restore')
  restore(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const r = await q('update patients set deleted_at = null where id = $1 and deleted_at is not null returning file_no', [id]); if (!r.length) throw new NotFoundException(); await audit(q, a, 'restore', 'patient', id, `file ${r[0].file_no}`); return { ok: true }; });
  }
}
