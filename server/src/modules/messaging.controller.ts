import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { pool, tx } from '../db/db';
import { Auth, CurrentAuth, Perm, Public, allowedBranch, audit, branchClause } from '../core/auth';
import { runList } from '../core/list';
import { Channel, PURPOSES, STATES, channelReady, enqueueMessage, handleWhatsAppEvent, inQuietHours, loadSettings, readUnsubscribeToken, runOutboxOnce, saveSettings, secretOf, sendTest, validSignature } from './messaging';

/** What IT sees of the settings: everything typed, and for each secret only whether one is stored. */
const view = (s: Awaited<ReturnType<typeof loadSettings>>) => ({ ...s.config, secrets_set: s.set, webhook_path: s.hook ? `/api/pub/wa/${s.hook}` : null });
/** Who may send what. A campaign goes out only through its own button, which needs the campaign permission. */
const NEED: Record<string, string[]> = { reminder: ['messages.send'], free_text: ['messages.send'], invoice: ['messages.send', 'invoices.view'], plan_link: ['plans.manage', 'messages.send'], portal: ['portal.manage', 'messages.send'] };
const page = (title: string, body: string, ar: boolean) => `<!doctype html><html lang="${ar ? 'ar' : 'en'}" dir="${ar ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;background:#F3F6F7;font-family:'IBM Plex Sans Arabic','IBM Plex Sans',Tahoma,Arial,sans-serif;color:#16202A"><div style="max-width:520px;margin:48px auto;background:#fff;border:1px solid #DDE3E8;border-radius:10px;padding:28px;line-height:1.7"><h1 style="font-size:20px;margin:0 0 12px;color:#0B5750">${title}</h1>${body}</div></body></html>`;
const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

@Controller('api')
export class MessagingController {
  // ---------- settings (IT only)
  @Perm('settings.messaging.manage') @Get('messaging/settings')
  settings(@CurrentAuth() a: Auth) { return tx(a, async (q) => view(await loadSettings(q, a.orgId))); }

  @Perm('settings.messaging.manage') @Put('messaging/settings')
  save(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, async (q) => view(await saveSettings(q, a, b ?? {}))); }

  /** Sends one test straight away and returns the mail server's or WhatsApp's own answer in plain words. */
  @Perm('settings.messaging.manage') @Post('messaging/test')
  test(@CurrentAuth() a: Auth, @Body() b: any) {
    if (b?.channel !== 'email' && b?.channel !== 'whatsapp') throw new BadRequestException('Choose email or WhatsApp');
    return tx(a, async (q) => { const to = String(b.to ?? '').trim() || (b.channel === 'email' ? (await q('select email from users where id = $1', [a.userId]))[0]?.email ?? '' : ''); return { ...(await sendTest(q, a, b.channel, to, b.template || undefined)), to }; });
  }
  /** IT can ask the worker for a round now instead of waiting for the timer. */
  @Perm('settings.messaging.manage') @Post('messaging/outbox/run')
  runNow(@CurrentAuth() a: Auth) { return runOutboxOnce({ orgId: a.orgId }); }

  // ---------- what every screen needs to know before it offers "Send from the system"
  @Get('messaging/channels')
  channels(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => {
      const s = await loadSettings(q, a.orgId), [org] = await q('select timezone from organisations where id = $1', [a.orgId]);
      const [u] = await q(`select count(*) filter (where state = 'sending' or (state in ('sent','delivered','read') and (sent_at at time zone $1)::date = (now() at time zone $1)::date))::int as today, count(*) filter (where state = 'queued')::int as queued, count(*) filter (where state = 'failed' and updated_at > now() - interval '7 days')::int as failed from msg_outbox where created_at > now() - interval '30 days'`, [org.timezone || 'Africa/Cairo']);
      return { email: channelReady(s, 'email'), whatsapp: channelReady(s, 'whatsapp'), templates: s.config.whatsapp.templates.map((t) => ({ name: t.name, purpose: t.purpose, lang: t.lang })), sent_today: u.today, queued: u.queued, failed: u.failed,
        daily_limit: s.config.daily_limit, per_minute: s.config.per_minute, quiet_from: s.config.quiet_from, quiet_to: s.config.quiet_to, quiet_now: inQuietHours(s.config, org.timezone) };
    });
  }

  // ---------- sending
  @Post('messages/send')
  send(@CurrentAuth() a: Auth, @Body() b: any) {
    const need = NEED[b?.purpose]; if (!need) throw new BadRequestException(b?.purpose === 'campaign' ? 'A campaign is sent from the campaign screen' : 'Unknown kind of message');
    if (!need.some((k) => a.perms.has(k))) throw new ForbiddenException(`Missing permission: ${need.join(' or ')}`);
    return tx(a, async (q) => {
      const [p] = await q('select branch_id from patients where id = $1 and deleted_at is null', [b.patient_id]); if (!p) throw new NotFoundException('Patient not found');
      if (!allowedBranch(a, p.branch_id)) throw new ForbiddenException('No access to this branch');
      const row = await enqueueMessage(q, a, { patient_id: b.patient_id, channel: b.channel, subject: b.subject, text: b.text, purpose: b.purpose, template: b.template || undefined, vars: b.vars && typeof b.vars === 'object' ? b.vars : undefined, ref: b.ref || undefined, kind: b.kind || undefined });
      return { id: row.id, state: row.state, channel: row.channel, to: row.to_addr, template: row.template };
    });
  }
  /** Every message of the campaign that is still waiting goes to the outbox. A patient the rules refuse stays in the list with the reason, for a person to handle. */
  @Perm('campaigns.manage') @Post('campaigns/:id/send-all')
  sendAll(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const channel: Channel = b?.channel; if (channel !== 'email' && channel !== 'whatsapp') throw new BadRequestException('Choose email or WhatsApp');
    return tx(a, async (q) => {
      const [c] = await q('select id, name from campaigns where id = $1 and deleted_at is null', [id]); if (!c) throw new NotFoundException();
      const s = await loadSettings(q, a.orgId), [org] = await q('select timezone from organisations where id = $1', [a.orgId]);
      if (!channelReady(s, channel)) throw new BadRequestException(channel === 'email' ? 'Email sending is not set up. IT sets it up in Settings, Messaging' : 'WhatsApp sending from the system is switched off. IT sets it up in Settings, Messaging');
      const msgs = await q(`select id, patient_id, body from campaign_messages where campaign_id = $1 and status = 'pending' order by id limit 500 for update`, [id]);
      let queued = 0; const refused: Record<string, number> = {};
      for (const m of msgs) {
        try { const row = await enqueueMessage(q, a, { patient_id: m.patient_id, channel, text: m.body, purpose: 'campaign', ref: m.id, kind: 'campaign', subject: channel === 'email' ? b.subject : undefined });
          await q(`update campaign_messages set status = 'sent', sent_at = now(), sent_by = $2, outbox_id = $3 where id = $1`, [m.id, a.userId, row.id]); queued++; }
        catch (e: any) { if (!(e instanceof BadRequestException)) throw e; refused[e.message] = (refused[e.message] ?? 0) + 1; }
      }
      await q(`update campaigns set status = case when not exists (select 1 from campaign_messages where campaign_id = $1 and status = 'pending') then 'finished' else 'built' end where id = $1`, [id]);
      await audit(q, a, 'update', 'campaign', id, `${queued} messages put in the outbox by ${channel}; ${Object.values(refused).reduce((x, y) => x + y, 0)} refused by the rules`);
      return { queued, refused: Object.entries(refused).map(([reason, count]) => ({ reason, count })), quiet_now: inQuietHours(s.config, org.timezone), quiet_to: s.config.quiet_to };
    });
  }

  // ---------- the outbox
  @Perm('messages.send', 'logs.messages.view', 'settings.messaging.manage') @Get('messaging/outbox')
  outbox(@CurrentAuth() a: Auth, @Query() query: any) {
    return tx(a, (q) => { const params: any[] = []; return runList(q, { from: 'msg_outbox o left join patients p on p.id = o.patient_id left join persons pe on pe.id = p.person_id left join users u on u.id = o.created_by', where: 'true' + branchClause(a, 'o.branch_id', params, query.branch),
      columns: { id: 'o.id', created_at: 'o.created_at', channel: 'o.channel', purpose: 'o.purpose', state: 'o.state', reason: 'o.reason', tries: 'o.tries', to_addr: 'o.to_addr', to_name: 'pe.full_name', patient_id: 'o.patient_id', subject: 'o.subject', body: 'o.body', template: 'o.template', user: 'u.name', sent_at: 'o.sent_at', delivered_at: 'o.delivered_at', read_at: 'o.read_at', next_try_at: 'o.next_try_at' },
      search: ['o.body', 'o.to_addr', 'pe.full_name', 'o.subject'], dateColumn: 'o.created_at', filters: { state: 'o.state = $v', channel: 'o.channel = $v', purpose: 'o.purpose = $v', patient: 'o.patient_id = $v' }, defaultSort: 'created_at', defaultDir: 'desc',
      totals: Object.fromEntries(STATES.map((s) => [s, `count(*) filter (where o.state = '${s}')::int`])) }, query, params); });
  }
  @Perm('messages.send') @Post('messaging/outbox/:id/retry')
  retry(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [r] = await q(`update msg_outbox set state = 'queued', tries = 0, reason = null, next_try_at = now(), updated_at = now() where id = $1 and state = 'failed' returning id, channel, purpose`, [id]);
      if (!r) throw new BadRequestException('Only a failed message can be sent again'); await audit(q, a, 'update', 'message', id, `${r.channel} ${r.purpose} put back in the outbox by hand`); return { ok: true }; });
  }
  @Perm('messages.send') @Post('messaging/outbox/:id/cancel')
  cancel(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [r] = await q(`update msg_outbox set state = 'cancelled', reason = 'Cancelled before sending', updated_at = now() where id = $1 and state = 'queued' returning id, channel, purpose`, [id]);
      if (!r) throw new BadRequestException('Only a message that is still waiting can be cancelled'); await audit(q, a, 'update', 'message', id, `${r.channel} ${r.purpose} cancelled before sending`); return { ok: true }; });
  }

  // ---------- the patient's own choice per channel
  @Perm('patients.view') @Get('patients/:id/channels')
  patientChannels(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [p] = await q('select p.id, p.email, pe.phone, p.no_email, p.no_whatsapp, p.no_marketing, p.email_bad, p.email_bad_reason, p.lang from patients p join persons pe on pe.id = p.person_id where p.id = $1 and p.deleted_at is null', [id]); if (!p) throw new NotFoundException(); return p; });
  }
  @Perm('patients.edit') @Post('patients/:id/channels')
  setPatientChannels(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => {
      const [p] = await q('update patients set no_email = coalesce($2, no_email), no_whatsapp = coalesce($3, no_whatsapp), updated_at = now() where id = $1 and deleted_at is null returning no_email, no_whatsapp', [id, typeof b?.no_email === 'boolean' ? b.no_email : null, typeof b?.no_whatsapp === 'boolean' ? b.no_whatsapp : null]);
      if (!p) throw new NotFoundException(); await audit(q, a, 'update', 'patient', id, `messages from the system: email ${p.no_email ? 'stopped' : 'allowed'}, WhatsApp ${p.no_whatsapp ? 'stopped' : 'allowed'}`); return p;
    });
  }

  // ---------- without login: the unsubscribe link of a campaign email
  @Public() @Get('pub/unsubscribe/:token')
  async unsubscribePage(@Param('token') token: string, @Res() res: Response) {
    const t = readUnsubscribeToken(token);
    if (!t) { res.status(404).type('html').send(page('This link is not valid', '<p>The link is not complete. Open it again from the email.</p><p dir="rtl">اللينك مش كامل. افتحه تاني من الإيميل.</p>', false)); return; }
    const [org] = (await pool.query('select name, name_ar from organisations where id = $1', [t.orgId])).rows;
    res.type('html').send(page(esc(org?.name ?? 'Clinic'), `<p>Stop all emails from ${esc(org?.name ?? 'the clinic')}, including appointment reminders?</p><p dir="rtl">توقف كل الإيميلات من ${esc(org?.name_ar ?? org?.name ?? 'العيادة')}، ومنها تذكير المواعيد؟</p>
<form method="post" action="/api/pub/unsubscribe/${esc(token)}"><button type="submit" style="background:#0F766E;color:#fff;border:0;border-radius:8px;padding:10px 18px;font:inherit;cursor:pointer">Stop the emails · وقف الإيميلات</button></form>`, false));
  }
  /** The button on the page above, and also the one click request mail programs send by themselves (RFC 8058). */
  @Public() @Post('pub/unsubscribe/:token')
  async unsubscribe(@Param('token') token: string, @Res() res: Response) {
    const t = readUnsubscribeToken(token);
    if (!t) { res.status(404).type('html').send(page('This link is not valid', '<p>The link is not complete. Open it again from the email.</p>', false)); return; }
    const done = await tx({ orgId: t.orgId }, async (q) => {
      const col = t.channel === 'email' ? 'no_email' : 'no_whatsapp', [p] = await q(`update patients set ${col} = true, updated_at = now() where id = $1 and deleted_at is null returning id`, [t.patientId]);
      if (p) { await q(`update msg_outbox set state = 'cancelled', reason = 'The patient unsubscribed', updated_at = now() where patient_id = $1 and channel = $2 and state = 'queued'`, [t.patientId, t.channel]); await audit(q, { orgId: t.orgId }, 'update', 'patient', t.patientId, `${t.channel} messages stopped by the patient through the unsubscribe link`); }
      return !!p;
    });
    res.status(done ? 200 : 404).type('html').send(page(done ? 'Done' : 'This link is not valid', done ? '<p>You will get no more emails from the clinic. To get them again, tell the reception.</p><p dir="rtl">مش هيوصلك إيميلات من العيادة تاني. لو حبيت ترجعها، بلغ الاستقبال.</p>' : '<p>The link is not valid any more.</p>', false));
  }

  // ---------- without login: Meta's webhook for one clinic. The address part is random per clinic; every request must carry Meta's signature.
  @Public() @Get('pub/wa/:hook')
  async waVerify(@Param('hook') hook: string, @Query() query: any, @Res() res: Response) {
    const [h] = (await pool.query('select org_id from msg_hooks where hook = $1', [String(hook)])).rows; if (!h) { res.status(404).send('Not found'); return; }
    const word = await tx({ orgId: h.org_id }, async (q) => secretOf(await loadSettings(q, h.org_id), 'wa_verify'));
    if (query['hub.mode'] === 'subscribe' && word && String(query['hub.verify_token'] ?? '') === word) { res.status(200).type('text/plain').send(String(query['hub.challenge'] ?? '')); return; }
    res.status(403).send('Forbidden');
  }
  @Public() @Post('pub/wa/:hook')
  async waEvent(@Param('hook') hook: string, @Req() req: Request, @Res() res: Response) {
    const [h] = (await pool.query('select org_id from msg_hooks where hook = $1', [String(hook)])).rows; if (!h) { res.status(404).send('Not found'); return; }
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}));
    const secret = await tx({ orgId: h.org_id }, async (q) => secretOf(await loadSettings(q, h.org_id), 'wa_app_secret'));
    if (!validSignature(secret, raw, req.headers['x-hub-signature-256'] as string | undefined)) { res.status(403).send('Bad signature'); return; }
    let payload: any; try { payload = JSON.parse(raw.toString('utf8')); } catch { res.status(400).send('Bad JSON'); return; }
    res.status(200).json(await handleWhatsAppEvent(h.org_id, payload));
  }
}
export const MESSAGE_PURPOSES = PURPOSES;
