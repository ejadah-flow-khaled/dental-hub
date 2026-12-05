import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Q, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, audit, branchClause } from '../core/auth';
import { runList } from '../core/list';
import { LEAD_STAGES } from './resources';

const AR_DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const fill = (body: string, v: Record<string, any>) => body.replace(/\{(\w+)\}/g, (m, k) => (v[k] === undefined || v[k] === null ? m : String(v[k])));
const DEFAULT_BODY: Record<string, string> = {
  appointment_reminder: 'أهلاً {first_name}، بنفكرك بميعادك في {clinic} يوم {day} {date} الساعة {time} مع {doctor}. لو محتاج تغير الميعاد كلمنا.',
  appointment_confirmation: 'أهلاً {first_name}، ميعادك في {clinic} النهارده الساعة {time}. من فضلك أكد حضورك.',
  birthday: 'كل سنة وأنت طيب يا {first_name}. {clinic} بتتمنالك سنة سعيدة.',
  recall: 'أهلاً {first_name}، عدى أكتر من 6 شهور على آخر زيارة ليك في {clinic}. تحب نحجزلك ميعاد كشف دوري؟',
  balance: 'أهلاً {first_name}، عندك رصيد مستحق {balance} جنيه في {clinic}. تقدر تسدد في أي فرع.',
  lead_follow_up: 'أهلاً {first_name}، معاك {clinic}. حابين نطمن لو لسه محتاج {interest} ونحجزلك ميعاد.',
};

/** Reminder lists are worked out on demand, so nothing has to run in the background and no paid message service is needed. */
async function reminderRows(q: Q, a: Auth, kind: string, branch?: string): Promise<any[]> {
  const params: any[] = [kind];
  // a message the system tried to send and could not (failed or cancelled in the outbox) does not count as sent, so the person stays on the list
  // an automatic rule that already sent this reminder (msg_auto_log) also counts as sent, and the list says that the system did it
  const auto = (ref: string) => `exists (select 1 from msg_auto_log al join msg_outbox o on o.id = al.outbox_id where al.ref_id = ${ref} and al.list_kind = $1 and al.at > now() - interval '5 days' and o.state not in ('failed','cancelled'))`;
  const sent = (ref: string) => `(exists (select 1 from message_log ml where ml.ref_id = ${ref} and ml.kind = $1 and ml.sent_at > now() - interval '20 hours' and not exists (select 1 from msg_outbox o where o.id = ml.outbox_id and o.state in ('failed','cancelled'))) or ${auto(ref)}) as sent, ${auto(ref)} as sent_auto`;
  const pj = 'join patients p on p.id = ap.patient_id join persons pe on pe.id = p.person_id left join users d on d.id = ap.doctor_id left join branches b on b.id = ap.branch_id';
  if (kind === 'appointment_reminder' || kind === 'appointment_confirmation') {
    const day = kind === 'appointment_reminder' ? 'current_date + 1' : 'current_date';
    return q(`select ap.id as ref_id, p.id as patient_id, pe.full_name as name, pe.phone, ap.starts_at, d.name as doctor, d.name_ar as doctor_ar, b.name as branch, b.name_ar as branch_ar, ${sent('ap.id')}
      from appointments ap ${pj} where ap.deleted_at is null and ap.status in ('open','confirmed') and (ap.starts_at at time zone 'Africa/Cairo')::date = ${day}${branchClause(a, 'ap.branch_id', params, branch)} order by ap.starts_at limit 300`, params);
  }
  const pw = branchClause(a, 'p.branch_id', params, branch);
  if (kind === 'birthday') return q(`select p.id as ref_id, p.id as patient_id, pe.full_name as name, pe.phone, ${sent('p.id')} from patients p join persons pe on pe.id = p.person_id
    where p.deleted_at is null and to_char(pe.birth_date, 'MM-DD') = to_char(current_date, 'MM-DD')${pw} order by pe.full_name limit 300`, params);
  if (kind === 'balance') return q(`select p.id as ref_id, p.id as patient_id, pe.full_name as name, pe.phone, p.balance, ${sent('p.id')} from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null and p.balance > 0${pw} order by p.balance desc limit 100`, params);
  if (kind === 'recall') return q(`select p.id as ref_id, p.id as patient_id, pe.full_name as name, pe.phone, l.last_visit, ${sent('p.id')} from patients p join persons pe on pe.id = p.person_id
    join lateral (select max(ap.starts_at) as last_visit from appointments ap where ap.patient_id = p.id and ap.deleted_at is null and ap.status = 'completed') l on true
    where p.deleted_at is null and l.last_visit < now() - interval '6 months' and not exists (select 1 from appointments f where f.patient_id = p.id and f.deleted_at is null and f.starts_at > now())${pw} order by l.last_visit desc limit 100`, params);
  if (kind === 'lead_follow_up') { const own = a.perms.has('crm.view_all') ? '' : (params.push(a.userId), ` and x.owner_id = $${params.length}`);
    return q(`select x.id as ref_id, x.id as lead_id, x.name, x.phone, x.interest, x.stage, x.next_follow_up, ${sent('x.id')} from leads x where x.deleted_at is null and x.stage not in ('won','lost') and x.next_follow_up <= current_date${own}${branchClause(a, 'x.branch_id', params, branch)} order by x.next_follow_up limit 300`, params); }
  throw new BadRequestException('Unknown reminder list');
}

@Controller('api')
export class CrmController {
  @Perm('crm.view') @Get('leads/board')
  board(@CurrentAuth() a: Auth, @Query('branch') branch?: string) {
    return tx(a, async (q) => {
      const params: any[] = []; let w = 'x.deleted_at is null' + branchClause(a, 'x.branch_id', params, branch);
      if (!a.perms.has('crm.view_all')) { params.push(a.userId); w += ` and x.owner_id = $${params.length}`; }
      const rows = await q(`select * from (select x.id, x.number, x.name, x.phone, x.source, x.interest, x.stage, x.next_follow_up, x.patient_id, o.name as owner, (x.next_follow_up <= current_date and x.stage not in ('won','lost')) as due,
        row_number() over (partition by x.stage order by x.next_follow_up nulls last, x.created_at desc) as rn, count(*) over (partition by x.stage) as stage_total from leads x left join users o on o.id = x.owner_id where ${w}) t where rn <= 40`, params);
      return LEAD_STAGES.map((s) => ({ stage: s, total: Number(rows.find((r) => r.stage === s)?.stage_total ?? 0), leads: rows.filter((r) => r.stage === s) }));
    });
  }
  @Perm('crm.view') @Get('leads/:id')
  lead(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [l] = await q('select x.*, o.name as owner from leads x left join users o on o.id = x.owner_id where x.id = $1 and x.deleted_at is null', [id]); if (!l) throw new NotFoundException();
      if (!a.perms.has('crm.view_all') && l.owner_id !== a.userId) throw new ForbiddenException('This lead belongs to another owner');
      return { ...l, activities: await q('select x.id, x.kind, x.outcome, x.note, x.at, u.name as by from lead_activities x left join users u on u.id = x.created_by where x.lead_id = $1 order by x.at desc', [id]) };
    });
  }
  @Perm('crm.manage') @Post('leads/:id/activities')
  activity(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (!['call', 'whatsapp', 'sms', 'visit', 'note'].includes(b.kind)) throw new BadRequestException('Unknown activity');
    return tx(a, async (q) => {
      const r = await q(`update leads set last_contact_at = now(), next_follow_up = coalesce($2::date, next_follow_up), stage = case when stage = 'new' and $3 <> 'note' then 'contacted' else stage end, updated_at = now() where id = $1 and deleted_at is null returning name`, [id, b.next_follow_up || null, b.kind]);
      if (!r.length) throw new NotFoundException();
      const [x] = await q('insert into lead_activities(org_id, lead_id, kind, outcome, note, created_by) values ($1,$2,$3,$4,$5,$6) returning id', [a.orgId, id, b.kind, b.outcome ?? null, b.note ?? null, a.userId]);
      await audit(q, a, 'create', 'lead_activity', id, `${b.kind} ${b.outcome ?? ''}`.trim()); return x;
    });
  }

  // ---------- reminders and messages. Sending opens WhatsApp or the SMS app with the text ready. No paid gateway.
  @Perm('messages.send') @Get('reminders')
  reminders(@CurrentAuth() a: Auth, @Query('kind') kind = 'appointment_reminder', @Query('branch') branch?: string, @Query('lang') lang = 'ar') {
    return tx(a, async (q) => {
      const rows = await reminderRows(q, a, kind, branch);
      const [org] = await q('select name, name_ar from organisations where id = $1', [a.orgId]);
      const [tpl] = await q('select id, body, channel, lang from message_templates where kind = $1 and deleted_at is null order by (lang = $2) desc, created_at limit 1', [kind, lang]);
      const body = tpl?.body ?? DEFAULT_BODY[kind], ar = (tpl?.lang ?? 'ar') === 'ar';
      const fmt = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', ...o }).format(d);
      return { kind, template: tpl ?? { body, channel: 'whatsapp', lang: 'ar' }, rows: rows.map((r) => { const d = r.starts_at ? new Date(r.starts_at) : null;
        const vars = { name: r.name, first_name: String(r.name).split(' ')[0], clinic: ar ? org.name_ar ?? org.name : org.name, branch: ar ? r.branch_ar ?? r.branch : r.branch, doctor: ar ? r.doctor_ar ?? r.doctor : r.doctor, balance: r.balance ? Number(r.balance).toLocaleString('en-US') : undefined, interest: r.interest ?? '',
          date: d ? fmt(d, { day: '2-digit', month: '2-digit', year: 'numeric' }) : undefined, time: d ? fmt(d, { hour: '2-digit', minute: '2-digit', hour12: false }) : undefined,
          day: d ? (ar ? AR_DAYS[new Date(fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/').reverse().join('-') + 'T12:00:00Z').getUTCDay()] : fmt(d, { weekday: 'long' })) : undefined };
        return { ...r, message: fill(body, vars) }; }) };
    });
  }
  @Perm('messages.send') @Get('reminders/counts')
  counts(@CurrentAuth() a: Auth, @Query('branch') branch?: string) {
    return tx(a, async (q) => Object.fromEntries(await Promise.all(['appointment_reminder', 'appointment_confirmation', 'birthday', 'balance', 'recall', 'lead_follow_up'].filter((k) => k !== 'lead_follow_up' || a.perms.has('crm.view'))
      .map(async (k) => { const r = await reminderRows(q, a, k, branch); return [k, { total: r.length, waiting: r.filter((x) => !x.sent).length }]; }))));
  }
  @Perm('messages.send') @Post('messages/log')
  log(@CurrentAuth() a: Auth, @Body() b: any) {
    if (!b.body || !['whatsapp', 'sms'].includes(b.channel)) throw new BadRequestException('Message text and channel are required');
    return tx(a, async (q) => {
      const [m] = await q('insert into message_log(org_id, patient_id, lead_id, ref_id, kind, channel, phone, body, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id', [a.orgId, b.patient_id || null, b.lead_id || null, b.ref_id || null, b.kind || 'custom', b.channel, b.phone ?? null, String(b.body).slice(0, 2000), a.userId]);
      if (b.lead_id) await q(`update leads set last_contact_at = now(), stage = case when stage = 'new' then 'contacted' else stage end where id = $1`, [b.lead_id]);
      await audit(q, a, 'create', 'message', m.id, `${b.channel} ${b.kind || 'custom'}`); return m;
    });
  }
  @Perm('logs.messages.view', 'messages.send') @Get('messages/log')
  messages(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => runList(q, { from: 'message_log m left join users u on u.id = m.created_by left join patients p on p.id = m.patient_id left join persons pe on pe.id = p.person_id left join leads l on l.id = m.lead_id left join msg_outbox o on o.id = m.outbox_id', where: 'true',
      columns: { id: 'm.id', sent_at: 'm.sent_at', kind: 'm.kind', channel: 'm.channel', phone: 'm.phone', body: 'm.body', user: 'u.name', to_name: 'coalesce(pe.full_name, l.name)', patient_id: 'm.patient_id', direction: 'm.direction', state: 'o.state', reason: 'o.reason' },
      search: ['m.body', 'm.phone', 'pe.full_name', 'l.name'], dateColumn: 'm.sent_at', filters: { kind: 'm.kind = $v', channel: 'm.channel = $v', patient: 'm.patient_id = $v' }, defaultSort: 'sent_at', defaultDir: 'desc' }, query));
  }
}
