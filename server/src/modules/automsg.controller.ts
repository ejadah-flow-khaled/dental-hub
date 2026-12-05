import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, branchClause } from '../core/auth';
import { runList } from '../core/list';
import { channelReady, loadSettings, tickHooks } from './messaging';
import { RULE_INFO, RULE_KINDS, RuleKind, defaultText, loadRules, previewRule, runAutoOnce, saveRule } from './automsg';
import { loadInbox, runInboxOnce, saveInbox, testInbox } from './inbox';

// The scheduler and the mailbox reader work on the messaging worker's timer. Reminders are looked at once a minute; the slower rules
// (recall, birthday, balance) every tenth round. The mailbox has its own interval inside runInboxOnce.
let lastAuto = 0, rounds = 0;
tickHooks.push({ name: 'Automatic messages', run: async () => {
  const every = Math.max(1, Number(process.env.DH_AUTO_EVERY_SEC) || 60) * 1000; if (Date.now() - lastAuto < every) return; lastAuto = Date.now();
  await runAutoOnce(rounds++ % 10 === 0 ? {} : { only: ['reminder_1', 'reminder_2', 'after_visit'] });
} });
// The mailbox is visited beside the timer, not inside it: a slow mail server must never hold up the outgoing messages.
let reading = false, lastInbox = 0;
tickHooks.push({ name: 'Reading the mailbox', run: async () => {
  if (reading || Date.now() - lastInbox < 15000) return; reading = true; lastInbox = Date.now();
  runInboxOnce().catch((e: any) => console.error('Reading the mailbox:', e?.message ?? e)).finally(() => { reading = false; });
} });

const READ = ['messages.send', 'logs.messages.view'] as const;
const inboxView = (s: Awaited<ReturnType<typeof loadInbox>>) => ({ ...s.config, password_set: s.password_set, started: s.last_uid !== null, last_ok_at: s.last_ok_at, last_error: s.last_error });

@Controller('api')
export class AutoMsgController {
  // ---------- automatic rules (IT and managers)
  @Perm('messages.auto.manage', 'settings.messaging.manage') @Get('messaging/auto')
  rules(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => {
      const s = await loadSettings(q, a.orgId), rules = await loadRules(q, a.orgId);
      const stats = await q(`select rule, count(*) filter (where state = 'queued')::int as queued, count(*) filter (where state = 'skipped')::int as skipped from msg_auto_log where at > now() - interval '7 days' group by 1`);
      return { channels: { email: channelReady(s, 'email'), whatsapp: channelReady(s, 'whatsapp') },
        rules: rules.map((r) => ({ ...r, ...RULE_INFO[r.kind], default_ar: defaultText(r.kind, 'ar'), default_en: defaultText(r.kind, 'en'), last7: stats.find((x) => x.rule === r.kind) ?? { queued: 0, skipped: 0 } })),
        templates: await q(`select id, name, kind, lang, body from message_templates where deleted_at is null and kind = any($1) order by kind, lang, created_at`, [RULE_KINDS.map((k) => RULE_INFO[k].list)]) };
    });
  }
  @Perm('messages.auto.manage', 'settings.messaging.manage') @Put('messaging/auto/:kind')
  saveRule(@CurrentAuth() a: Auth, @Param('kind') kind: string, @Body() b: any) { return tx(a, (q) => saveRule(q, a, kind, b ?? {})); }

  /** The dry run: what the rule would send in the coming hours, with the values on the screen even before they are saved. It writes nothing. */
  @Perm('messages.auto.manage', 'settings.messaging.manage') @Post('messaging/auto/:kind/preview')
  preview(@CurrentAuth() a: Auth, @Param('kind') kind: string, @Body() b: any) {
    if (!RULE_KINDS.includes(kind as RuleKind)) throw new BadRequestException('Unknown automatic rule');
    const over: any = {}; for (const k of ['amount', 'send_from', 'send_to', 'channel', 'lang', 'template_ar', 'template_en']) if (b?.[k] !== undefined && b[k] !== '') over[k] = k === 'amount' ? Math.round(Number(b[k])) : b[k];
    if (over.send_from && over.send_to && !(String(over.send_from) < String(over.send_to))) throw new BadRequestException('The sending hours must be two times of the same day, the first before the second');
    return tx(a, (q) => previewRule(q, a.orgId, kind as RuleKind, Number(b?.hours) || 48, over));
  }
  /** What the scheduler did: every message it created and everyone it skipped, with the reason. */
  @Perm('messages.auto.manage', 'settings.messaging.manage', 'messages.send') @Get('messaging/auto/log')
  log(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => { const params: any[] = []; return runList(q, { from: 'msg_auto_log l left join patients p on p.id = l.patient_id left join persons pe on pe.id = p.person_id left join msg_outbox o on o.id = l.outbox_id', where: 'true' + branchClause(a, 'p.branch_id', params, query.branch),
      columns: { id: 'l.id', at: 'l.at', rule: 'l.rule', state: 'l.state', reason: 'l.reason', name: 'pe.full_name', patient_id: 'l.patient_id', due_at: 'l.due_at', outbox_state: 'o.state', outbox_reason: 'o.reason', channel: 'o.channel' },
      search: ['pe.full_name', 'l.reason'], dateColumn: 'l.at', filters: { rule: 'l.rule = $v', state: 'l.state = $v' }, defaultSort: 'at', defaultDir: 'desc' }, query, params); });
  }

  // ---------- reading the mailbox (IT only)
  @Perm('settings.messaging.manage') @Get('messaging/inbox/settings')
  inboxSettings(@CurrentAuth() a: Auth) { return tx(a, async (q) => inboxView(await loadInbox(q, a.orgId))); }
  @Perm('settings.messaging.manage') @Put('messaging/inbox/settings')
  saveInboxSettings(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, async (q) => inboxView(await saveInbox(q, a, b ?? {}))); }
  @Perm('settings.messaging.manage') @Post('messaging/inbox/test')
  testInbox(@CurrentAuth() a: Auth) { return tx(a, (q) => testInbox(q, a)); }
  /** Visits the mailbox now instead of waiting for the timer. */
  @Perm('settings.messaging.manage', 'messages.send') @Post('messaging/inbox/fetch')
  async fetchNow(@CurrentAuth() a: Auth) { const r = await runInboxOnce({ orgId: a.orgId, force: true }); const s = await tx(a, (q) => loadInbox(q, a.orgId)); return { ...r, on: s.config.on, last_error: s.last_error }; }

  // ---------- the inbox
  @Perm(...READ) @Get('messaging/inbox/count')
  count(@CurrentAuth() a: Auth, @Query('branch') branch?: string) {
    return tx(a, async (q) => { const params: any[] = [], w = branchClause(a, 'p.branch_id', params, branch);
      const [n] = await q(`select count(*) filter (where i.patient_id is not null)::int as unread, count(*) filter (where i.patient_id is null)::int as unmatched from msg_inbound i left join patients p on p.id = i.patient_id where i.read_at is null and i.kind = 'message' and (i.patient_id is null or (true${w}))`, params); return n; });
  }
  @Perm(...READ) @Get('messaging/inbox/threads')
  threads(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, async (q) => {
      const params: any[] = [], w = branchClause(a, 'p.branch_id', params, query.branch); let having = '';
      if (query.filter === 'unread') having = 'having count(*) filter (where i.read_at is null) > 0';
      if (query.filter === 'mine') { params.push(a.userId); having = `having (array_agg(i.assigned_to order by i.received_at desc) filter (where i.assigned_to is not null))[1] = $${params.length}`; }
      const term = String(query.q ?? '').trim(); let search = ''; if (term) { params.push(`%${term.replace(/[%_\\]/g, (m) => '\\' + m)}%`); search = ` and (pe.full_name ilike $${params.length} or i.body ilike $${params.length} or i.from_addr ilike $${params.length})`; }
      const rows = await q(`select i.patient_id, pe.full_name as name, p.email, pe.phone, count(*) filter (where i.read_at is null)::int as unread, count(*)::int as total, max(i.received_at) as last_at,
          (array_agg(left(i.body, 200) order by i.received_at desc))[1] as last_body, (array_agg(i.subject order by i.received_at desc))[1] as last_subject, (array_agg(i.channel order by i.received_at desc))[1] as channel, (array_agg(i.kind order by i.received_at desc))[1] as last_kind,
          (array_agg(i.assigned_to order by i.received_at desc) filter (where i.assigned_to is not null))[1] as assigned_to
        from msg_inbound i join patients p on p.id = i.patient_id and p.deleted_at is null join persons pe on pe.id = p.person_id
        where i.kind <> 'bounce' and i.received_at > now() - interval '365 days'${w}${search} group by i.patient_id, pe.full_name, p.email, pe.phone ${having} order by (count(*) filter (where i.read_at is null) > 0) desc, max(i.received_at) desc limit 200`, params);
      const users = rows.some((r) => r.assigned_to) ? await q('select id, name from users where id = any($1)', [rows.map((r) => r.assigned_to).filter(Boolean)]) : [];
      const [un] = await q(`select count(*)::int as n from msg_inbound where patient_id is null and kind = 'message' and read_at is null`);
      return { rows: rows.map((r) => ({ ...r, assigned_name: users.find((u) => u.id === r.assigned_to)?.name ?? null })), unmatched: un.n };
    });
  }
  private async patientOf(q: any, a: Auth, id: string) {
    const [p] = await q('select p.id, p.branch_id, p.email, p.email_bad, p.email_bad_reason, p.no_email, p.no_whatsapp, pe.full_name as name, pe.phone from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null', [id]);
    if (!p) throw new NotFoundException('Patient not found'); if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch'); return p;
  }
  /** One patient's conversation: what came in and what the system sent, oldest first. */
  @Perm(...READ) @Get('messaging/inbox/thread/:patient')
  thread(@CurrentAuth() a: Auth, @Param('patient') patient: string) {
    return tx(a, async (q) => {
      const p = await this.patientOf(q, a, patient);
      const inn = await q(`select i.id, 'in' as direction, i.channel, i.kind, i.subject, i.body, i.from_addr, i.from_name, i.received_at as at, i.read_at, i.attachments, i.assigned_to from msg_inbound i where i.patient_id = $1 order by i.received_at desc limit 100`, [patient]);
      const out = await q(`select o.id, 'out' as direction, o.channel, o.purpose as kind, o.subject, o.body, o.to_addr, o.created_at as at, o.state, o.reason, u.name as by from msg_outbox o left join users u on u.id = o.created_by where o.patient_id = $1 and o.purpose <> 'campaign' order by o.created_at desc limit 100`, [patient]);
      const assigned = inn.find((r) => r.assigned_to)?.assigned_to ?? null, [u] = assigned ? await q('select id, name from users where id = $1', [assigned]) : [];
      return { patient: p, assigned_to: assigned, assigned_name: u?.name ?? null, last_subject: inn.find((r) => r.subject)?.subject ?? null, messages: [...inn, ...out].sort((x, y) => +new Date(x.at) - +new Date(y.at)) };
    });
  }
  @Perm('messages.send') @Post('messaging/inbox/thread/:patient/read')
  read(@CurrentAuth() a: Auth, @Param('patient') patient: string, @Body() b: any) {
    return tx(a, async (q) => { await this.patientOf(q, a, patient);
      const rows = b?.unread ? await q(`update msg_inbound set read_at = null, read_by = null where id = (select id from msg_inbound where patient_id = $1 and kind = 'message' order by received_at desc limit 1) returning id`, [patient])
        : await q('update msg_inbound set read_at = now(), read_by = $2 where patient_id = $1 and read_at is null returning id', [patient, a.userId]);
      return { changed: rows.length }; });
  }
  @Perm('messages.send') @Post('messaging/inbox/thread/:patient/assign')
  assign(@CurrentAuth() a: Auth, @Param('patient') patient: string, @Body() b: any) {
    return tx(a, async (q) => { await this.patientOf(q, a, patient);
      let name = 'nobody'; if (b?.user_id) { const [u] = await q('select u.id, u.name from users u join memberships m on m.user_id = u.id and m.deleted_at is null where u.id = $1 and u.disabled_at is null', [b.user_id]); if (!u) throw new BadRequestException('This user is not in the clinic'); name = u.name; }
      const rows = await q('update msg_inbound set assigned_to = $2 where patient_id = $1 returning id', [patient, b?.user_id || null]); if (!rows.length) throw new NotFoundException('No messages from this patient');
      await audit(q, a, 'update', 'inbox_thread', patient, `conversation assigned to ${name}`); return { ok: true }; });
  }
  /** People who can be given a conversation: everyone in the clinic who may send messages. */
  @Perm('messages.send') @Get('messaging/inbox/users')
  users(@CurrentAuth() a: Auth) {
    return tx(a, (q) => q(`select u.id, u.name from users u join memberships m on m.user_id = u.id and m.deleted_at is null where u.disabled_at is null
      and exists (select 1 from permission_groups g where g.id = any(m.group_ids) and g.deleted_at is null and 'messages.send' = any(g.permissions)) order by u.name limit 200`));
  }
  /** Mail that could not be linked to a patient by itself. */
  @Perm(...READ) @Get('messaging/inbox/unmatched')
  unmatched(@CurrentAuth() a: Auth) {
    return tx(a, (q) => q(`select i.id, i.channel, i.kind, i.from_addr, i.from_name, i.subject, left(i.body, 600) as body, i.received_at, i.read_at, i.attachments from msg_inbound i where i.patient_id is null and i.kind <> 'bounce' and i.received_at > now() - interval '90 days' order by (i.read_at is null) desc, i.received_at desc limit 200`));
  }
  @Perm('messages.send') @Post('messaging/inbox/:id/link')
  link(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const p = await this.patientOf(q, a, String(b?.patient_id ?? ''));
      const [m] = await q('update msg_inbound set patient_id = $2, linked_by = $3 where id = $1 and patient_id is null returning id, channel, from_addr, subject, body', [id, p.id, a.userId]); if (!m) throw new BadRequestException('This message is already linked to a patient');
      await q(`insert into message_log(org_id, patient_id, kind, channel, phone, body, direction, created_by) values ($1,$2,'reply',$3,$4,$5,'in',$6)`, [a.orgId, p.id, m.channel, m.from_addr, ((m.subject ? `${m.subject}\n` : '') + String(m.body ?? '')).slice(0, 2000), a.userId]);
      await audit(q, a, 'update', 'inbox_message', id, `message from ${m.from_addr} linked to a patient by hand`); return { ok: true, patient_id: p.id };
    });
  }
  @Perm('messages.send') @Post('messaging/inbox/:id/read')
  readOne(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const rows = await q('update msg_inbound set read_at = now(), read_by = $2 where id = $1 and patient_id is null and read_at is null returning id', [id, a.userId]); return { changed: rows.length }; });
  }

  // ---------- in the patient file: the language of automatic texts, and "the address is right again"
  @Perm('patients.edit') @Post('patients/:id/messaging-profile')
  profile(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      await this.patientOf(q, a, id); const notes: string[] = [];
      if (b?.lang !== undefined) { if (![null, '', 'ar', 'en'].includes(b.lang)) throw new BadRequestException('Choose Arabic or English'); await q('update patients set lang = $2, updated_at = now() where id = $1', [id, b.lang || null]); notes.push(`language of automatic messages: ${b.lang || 'by the name'}`); }
      if (b?.email_ok === true) { await q('update patients set email_bad = false, email_bad_reason = null, updated_at = now() where id = $1', [id]); notes.push('email address marked as correct again'); }
      if (notes.length) await audit(q, a, 'update', 'patient', id, notes.join('; '));
      const [p] = await q('select lang, email_bad, email_bad_reason from patients where id = $1', [id]); return p;
    });
  }
}
