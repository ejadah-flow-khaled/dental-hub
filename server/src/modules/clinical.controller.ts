import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Put } from '@nestjs/common';
import { Q, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit } from '../core/auth';

export const CATEGORIES = ['Restoration', 'Endo', 'Crown', 'Prosthesis', 'Implantation', 'Perio', 'Cosmetics', 'Surgery', 'Orthodontics', 'Diagnosis', 'Pedo', 'Old work'];
const ADULT = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
const CHILD = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65, 85, 84, 83, 82, 81, 71, 72, 73, 74, 75];
const validTooth = (t: any) => ADULT.includes(t) || CHILD.includes(t);
const SURFACES = ['M', 'D', 'O', 'B', 'L'];

/** The brief's rule: clinical entry only while the patient has an appointment that is Checked In or In Progress today. */
export async function requireOpenVisit(q: Q, a: Auth, patientId: string) {
  const [p] = await q('select branch_id from patients where id = $1 and deleted_at is null', [patientId]);
  if (!p) throw new NotFoundException('Patient not found');
  if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
  const [open] = await q("select id from appointments where patient_id = $1 and deleted_at is null and status in ('checked_in','in_progress') and starts_at::date = current_date limit 1", [patientId]);
  if (!open) throw new ForbiddenException('Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.');
  return { branchId: p.branch_id as string, appointmentId: open.id as string };
}

const OP_SELECT = `select o.id, o.tooth, o.surfaces, o.status, o.price, o.discount, (o.price - o.discount) as net, o.note, o.diagnosis_code, o.invoice_id, o.completed_at, o.created_at,
  o.procedure_id, pr.code, pr.name as procedure, pr.name_ar as procedure_ar, pr.category, pr.glyph, pr.scope, o.doctor_id, u.name as doctor, u.name_ar as doctor_ar, o.price_list_id, i.number as invoice_number
  from operations o join procedures pr on pr.id = o.procedure_id left join users u on u.id = o.doctor_id left join invoices i on i.id = o.invoice_id`;

@Controller('api')
export class ClinicalController {
  // ---------- catalogue: procedures, price lists, conditions
  @Get('catalog')
  catalog(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => ({
      categories: CATEGORIES,
      procedures: await q(`select p.id, p.code, p.name, p.name_ar, p.category, p.scope, p.glyph, p.price, p.insurance_covered,
        coalesce((select jsonb_object_agg(i.price_list_id, i.price) from price_list_items i where i.procedure_id = p.id), '{}') as prices
        from procedures p where p.deleted_at is null order by p.category, p.code`),
      priceLists: await q('select id, name, is_default from price_lists where deleted_at is null order by is_default desc, name'),
      conditions: await q('select id, name, name_ar, glyph from conditions where deleted_at is null order by name'),
    }));
  }
  @Perm('settings.procedures.manage') @Post('procedures')
  createProcedure(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.code || !b.name || !CATEGORIES.includes(b.category)) throw new BadRequestException('Code, name and category are required');
    return tx(a, async (q) => {
      const [r] = await q('insert into procedures(org_id, code, name, name_ar, category, scope, glyph, price, insurance_covered, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id',
        [a.orgId, b.code, b.name, b.name_ar ?? null, b.category, b.scope ?? 'tooth', b.glyph ?? 'badge', Number(b.price) || 0, !!b.insurance_covered, a.userId]);
      await audit(q, a, 'create', 'procedure', r.id, `${b.code} ${b.name}`); return r;
    });
  }
  @Perm('settings.procedures.manage') @Patch('procedures/:id')
  updateProcedure(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const r = await q(`update procedures set name = coalesce($2,name), name_ar = coalesce($3,name_ar), category = coalesce($4,category), price = coalesce($5,price), insurance_covered = coalesce($6,insurance_covered),
        scope = coalesce($7,scope), glyph = coalesce($8,glyph), deleted_at = case when $9 then now() else deleted_at end, updated_at = now() where id = $1 returning code`,
        [id, b.name ?? null, b.name_ar ?? null, b.category ?? null, b.price ?? null, b.insurance_covered ?? null, b.scope ?? null, b.glyph ?? null, !!b.deleted]);
      if (!r.length) throw new NotFoundException(); await audit(q, a, b.deleted ? 'delete' : 'update', 'procedure', id, r[0].code); return { ok: true };
    });
  }
  @Perm('settings.procedures.manage') @Post('price-lists')
  createPriceList(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.name) throw new BadRequestException('Name is required');
    return tx(a, async (q) => {
      const [r] = await q('insert into price_lists(org_id, name) values ($1,$2) returning id', [a.orgId, b.name]);
      const pct = Number(b.percent_of_standard) || 100;
      await q('insert into price_list_items(org_id, price_list_id, procedure_id, price) select $1, $2, id, round(price * $3 / 100) from procedures where deleted_at is null', [a.orgId, r.id, pct]);
      await audit(q, a, 'create', 'price_list', r.id, b.name); return r;
    });
  }
  @Perm('settings.procedures.manage') @Put('price-lists/:id/items/:procedureId')
  setPrice(@CurrentAuth() a: Auth, @Param('id') id: string, @Param('procedureId') pid: string, @Body() b: any) {
    const price = Number(b.price); if (!(price >= 0)) throw new BadRequestException('Price must be zero or more');
    return tx(a, async (q) => {
      await q('insert into price_list_items(org_id, price_list_id, procedure_id, price) values ($1,$2,$3,$4) on conflict (price_list_id, procedure_id) do update set price = excluded.price', [a.orgId, id, pid, price]);
      await audit(q, a, 'update', 'price', pid, `list ${id} price ${price}`); return { ok: true };
    });
  }
  @Perm('settings.procedures.manage') @Post('conditions')
  createCondition(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.name) throw new BadRequestException('Name is required');
    return tx(a, async (q) => { const [r] = await q('insert into conditions(org_id, name, name_ar, glyph) values ($1,$2,$3,$4) returning id', [a.orgId, b.name, b.name_ar ?? null, b.glyph ?? 'badge']); await audit(q, a, 'create', 'condition', r.id, b.name); return r; });
  }

  // ---------- one patient's chart
  @Perm('chart.view') @Get('patients/:id/chart')
  chart(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [p] = await q("select p.branch_id, p.price_list, p.file_no, pe.full_name, date_part('year', age(pe.birth_date))::int as age from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null", [id]);
      if (!p) throw new NotFoundException('Patient not found');
      if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
      const [open] = await q("select id, doctor_id from appointments where patient_id = $1 and deleted_at is null and status in ('checked_in','in_progress') and starts_at::date = current_date limit 1", [id]);
      await audit(q, a, 'view', 'chart', id);
      return {
        age: p.age, price_list: p.price_list, patient_name: p.full_name, file_no: p.file_no, clinical_entry_allowed: !!open, visit_doctor_id: open?.doctor_id ?? null,
        operations: await q(`${OP_SELECT} where o.patient_id = $1 and o.deleted_at is null order by o.created_at desc, o.tooth`, [id]),
        conditions: await q('select tc.id, tc.tooth, tc.surfaces, tc.note, tc.created_at, c.id as condition_id, c.name, c.name_ar, c.glyph from tooth_conditions tc join conditions c on c.id = tc.condition_id where tc.patient_id = $1 and tc.deleted_at is null order by tc.created_at desc', [id]),
      };
    });
  }

  @Perm('chart.edit') @Post('patients/:id/operations')
  addOperations(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const visit = await requireOpenVisit(q, a, id);
      const [pr] = await q('select id, scope, price, name from procedures where id = $1 and deleted_at is null', [b.procedure_id]);
      if (!pr) throw new BadRequestException('Choose a procedure');
      const status = b.status ?? 'planned';
      if (!['planned', 'in_progress', 'completed'].includes(status)) throw new BadRequestException('Unknown status');
      const targets: { tooth: number | null; surfaces: string[] }[] = pr.scope === 'mouth' ? [{ tooth: null, surfaces: [] }] : (b.teeth ?? []);
      if (!targets.length) throw new BadRequestException('Choose at least one tooth');
      let price = Number(pr.price);
      if (b.price_list_id) { const [it] = await q('select price from price_list_items where price_list_id = $1 and procedure_id = $2', [b.price_list_id, pr.id]); if (it) price = Number(it.price); }
      const ids: string[] = [];
      for (const t of targets) {
        if (t.tooth !== null && !validTooth(t.tooth)) throw new BadRequestException(`Unknown tooth ${t.tooth}`);
        const surfaces = (t.surfaces ?? []).filter((s) => SURFACES.includes(s));
        if (pr.scope === 'surface' && !surfaces.length) throw new BadRequestException('Choose at least one surface');
        const [r] = await q(`insert into operations(org_id, branch_id, patient_id, procedure_id, tooth, surfaces, doctor_id, price_list_id, price, status, note, appointment_id, completed_at, created_by)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, case when $10 = 'completed' then now() end, $13) returning id`,
          [a.orgId, visit.branchId, id, pr.id, t.tooth, pr.scope === 'surface' ? surfaces : [], b.doctor_id || null, b.price_list_id || null, price, status, b.note ?? null, visit.appointmentId, a.userId]);
        ids.push(r.id);
      }
      await audit(q, a, 'create', 'operation', id, `${pr.name} x${ids.length} ${status}`);
      return { ids };
    });
  }

  @Perm('chart.edit') @Patch('operations/:id')
  updateOperation(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const [o] = await q('select * from operations where id = $1 and deleted_at is null', [id]);
      if (!o) throw new NotFoundException();
      await requireOpenVisit(q, a, o.patient_id);
      if (o.invoice_id) throw new BadRequestException('This procedure is on an invoice and can no longer change. Use a credit note.');
      if ((b.price !== undefined || b.discount !== undefined) && !a.perms.has('chart.price')) throw new ForbiddenException('Missing permission: chart.price');
      const price = b.price !== undefined ? Number(b.price) : Number(o.price), discount = b.discount !== undefined ? Number(b.discount) : Number(o.discount);
      if (!(price >= 0) || !(discount >= 0) || discount > price) throw new BadRequestException('Price and discount must be zero or more, and the discount cannot exceed the price');
      const status = b.status ?? o.status;
      if (!['planned', 'in_progress', 'completed'].includes(status)) throw new BadRequestException('Unknown status');
      await q(`update operations set status = $2, price = $3, discount = $4, note = coalesce($5, note), doctor_id = coalesce($6, doctor_id), diagnosis_code = coalesce($7, diagnosis_code),
        completed_at = case when $2 = 'completed' then coalesce(completed_at, now()) else null end, updated_at = now() where id = $1`, [id, status, price, discount, b.note ?? null, b.doctor_id ?? null, b.diagnosis_code ?? null]);
      await audit(q, a, 'update', 'operation', id, b.status ? `status ${o.status} to ${status}` : Object.keys(b).join(', '));
      return { ok: true };
    });
  }

  @Perm('chart.edit') @Delete('operations/:id')
  deleteOperation(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [o] = await q('select patient_id, invoice_id from operations where id = $1 and deleted_at is null', [id]);
      if (!o) throw new NotFoundException();
      await requireOpenVisit(q, a, o.patient_id);
      if (o.invoice_id) throw new BadRequestException('This procedure is on an invoice and cannot be deleted');
      await q('update operations set deleted_at = now() where id = $1', [id]); await audit(q, a, 'delete', 'operation', id); return { ok: true };
    });
  }

  @Perm('chart.edit') @Post('patients/:id/conditions')
  addCondition(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      await requireOpenVisit(q, a, id);
      if (!validTooth(b.tooth)) throw new BadRequestException('Unknown tooth');
      const [c] = await q('select id, name from conditions where id = $1 and deleted_at is null', [b.condition_id]);
      if (!c) throw new BadRequestException('Choose a condition');
      const [r] = await q('insert into tooth_conditions(org_id, patient_id, tooth, surfaces, condition_id, note, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [a.orgId, id, b.tooth, (b.surfaces ?? []).filter((s: string) => SURFACES.includes(s)), c.id, b.note ?? null, a.userId]);
      await audit(q, a, 'create', 'tooth_condition', id, `${c.name} on ${b.tooth}`); return r;
    });
  }
  @Perm('chart.edit') @Delete('tooth-conditions/:id')
  deleteCondition(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [c] = await q('select patient_id from tooth_conditions where id = $1 and deleted_at is null', [id]);
      if (!c) throw new NotFoundException();
      await requireOpenVisit(q, a, c.patient_id);
      await q('update tooth_conditions set deleted_at = now() where id = $1', [id]); await audit(q, a, 'delete', 'tooth_condition', id); return { ok: true };
    });
  }
}
