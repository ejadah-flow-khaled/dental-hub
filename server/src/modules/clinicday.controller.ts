/**
 * What blocks a real clinic day on the patient side:
 * - attachments of incoming mail: listed, fetched from the mailbox on demand, downloaded, shown (pictures and PDFs only), saved to the patient file;
 * - the list "Email addresses to fix" and its actions;
 * - one switch that requires two factor login for everyone in the organisation (on top of the group rules; the enforcement is the same code).
 */
import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Put, Query, Res } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, branchClause } from '../core/auth';
import { tickHooks } from './messaging';
import { cleanInboxConfig, loadInbox } from './inbox';
import { attachmentView, listAttachments, saveToFile, sendAttachment } from './attachments';
import { assignFix, confirmAddress, correctAddress, itemOf, listFixes, noEmail, resendable, scanRefusals } from './emailfix';

// Refusals at the moment of sending are looked at beside the outbox worker, once a minute at most.
let lastScan = 0;
tickHooks.push({ name: 'Addresses to fix', run: async () => { if (Date.now() - lastScan < 60000) return; lastScan = Date.now(); await scanRefusals(); } });

const READ = ['messages.send', 'logs.messages.view'] as const;

@Controller('api')
export class ClinicDayController {
  // ---------- attachments of incoming mail
  @Perm(...READ) @Get('messaging/inbox/:id/attachments')
  attachments(@CurrentAuth() a: Auth, @Param('id') id: string) { return listAttachments(a, id); }

  /** Fetches one attachment from the mailbox (once; later requests use our own copy) and says what it really is, or why it is refused. */
  @Perm(...READ) @Post('messaging/inbox/:id/attachments/:part/fetch')
  fetch(@CurrentAuth() a: Auth, @Param('id') id: string, @Param('part') part: string) { return attachmentView(a, id, part); }

  @Perm(...READ) @Get('messaging/inbox/:id/attachments/:part/file')
  async file(@CurrentAuth() a: Auth, @Param('id') id: string, @Param('part') part: string, @Query('mode') mode: string, @Res() res: any) {
    await sendAttachment(a, id, part, mode === 'preview' ? 'preview' : 'download', res);
  }

  @Perm('messages.send') @Post('messaging/inbox/:id/attachments/:part/save')
  save(@CurrentAuth() a: Auth, @Param('id') id: string, @Param('part') part: string) { return saveToFile(a, id, part); }

  /** IT's rules for attachments: size per attachment, size per message, and whether archives may be downloaded. */
  @Perm('settings.messaging.manage') @Get('messaging/attachment-rules')
  rules(@CurrentAuth() a: Auth) { return tx(a, async (q) => { const c = (await loadInbox(q, a.orgId)).config; return { attach_max_mb: c.attach_max_mb, message_max_mb: c.message_max_mb, allow_archives: c.allow_archives }; }); }
  @Perm('settings.messaging.manage') @Put('messaging/attachment-rules')
  setRules(@CurrentAuth() a: Auth, @Body() b: any) {
    return tx(a, async (q) => {
      const old = await loadInbox(q, a.orgId), c = cleanInboxConfig({ attach_max_mb: b?.attach_max_mb, message_max_mb: b?.message_max_mb, allow_archives: b?.allow_archives ?? old.config.allow_archives }, old.config);
      await q(`insert into msg_inbox_settings(org_id, config, updated_by) values ($1, $2::jsonb, $3) on conflict (org_id) do update set config = excluded.config, updated_by = excluded.updated_by, updated_at = now()`, [a.orgId, JSON.stringify(c), a.userId]);
      await audit(q, a, 'update', 'inbox_settings', a.orgId, `attachment rules: at most ${c.attach_max_mb} MB per attachment and ${c.message_max_mb} MB per message; archives ${c.allow_archives ? 'allowed' : 'refused'}`);
      return { attach_max_mb: c.attach_max_mb, message_max_mb: c.message_max_mb, allow_archives: c.allow_archives };
    });
  }

  // ---------- email addresses to fix
  @Perm(...READ) @Get('messaging/email-fix')
  fixes(@CurrentAuth() a: Auth, @Query('state') state?: string, @Query('branch') branch?: string) {
    return tx(a, (q) => { const params: any[] = [], w = branchClause(a, 'p.branch_id', params, branch); return listFixes(q, state === 'closed' ? 'closed' : state === 'all' ? 'all' : 'open', w, params); });
  }
  @Perm(...READ) @Get('messaging/email-fix/count')
  fixCount(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => { const params: any[] = [], w = branchClause(a, 'p.branch_id', params); const [n] = await q(`select count(*)::int as n from email_fix f join patients p on p.id = f.patient_id where f.state = 'open'${w}`, params); return { open: n.n }; });
  }
  @Perm(...READ) @Get('patients/:id/email-fix')
  patientFix(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [p] = await q('select branch_id from patients where id = $1 and deleted_at is null', [id]); if (!p) throw new NotFoundException('Patient not found');
      if (!allowedBranch(a, p.branch_id)) return null;
      const [f] = await q(`select f.id, f.address, f.kind, f.reason, f.failures, f.first_at, f.last_at, f.assigned_to, u.name as assigned_name from email_fix f left join users u on u.id = f.assigned_to where f.patient_id = $1 and f.state = 'open'`, [id]);
      return f ?? null;
    });
  }
  private async item(q: any, a: Auth, id: string) { const f = await itemOf(q, id); if (!allowedBranch(a, f.branch_id)) throw new NotFoundException('This item is not on the list'); return f; }
  @Perm('messages.send', 'patients.edit') @Get('messaging/email-fix/:id/resendable')
  async resendList(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => resendable(q, await this.item(q, a, id))); }
  @Perm('patients.edit') @Post('messaging/email-fix/:id/correct')
  correct(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    return tx(a, async (q) => { const f = await this.item(q, a, id); if (f.state !== 'open') throw new BadRequestException('This item is already closed'); return correctAddress(q, a, f, b?.email, Array.isArray(b?.resend) ? b.resend.map(String) : []); });
  }
  @Perm('patients.edit') @Post('messaging/email-fix/:id/confirm')
  confirm(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    if (b?.confirm !== true) throw new BadRequestException('Confirm that you checked the address with the patient');
    return tx(a, async (q) => { const f = await this.item(q, a, id); if (f.state !== 'open') throw new BadRequestException('This item is already closed'); return confirmAddress(q, a, f); });
  }
  @Perm('patients.edit') @Post('messaging/email-fix/:id/no-email')
  noMail(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const f = await this.item(q, a, id); if (f.state !== 'open') throw new BadRequestException('This item is already closed'); return noEmail(q, a, f); });
  }
  @Perm('messages.send') @Post('messaging/email-fix/:id/assign')
  assign(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, async (q) => assignFix(q, a, await this.item(q, a, id), b?.user_id ? String(b.user_id) : null)); }

  // ---------- two factor login required for everyone in this organisation
  private async clinicRule(q: any, a: Auth) {
    const [o] = await q('select require_2fa, require_2fa_since, require_2fa_grace_days from organisations where id = $1', [a.orgId]);
    const [n] = await q(`select count(*)::int as users, count(*) filter (where not u.totp_enabled)::int as without from memberships m join users u on u.id = m.user_id where m.org_id = $1 and m.deleted_at is null and u.disabled_at is null`, [a.orgId]);
    const [me] = await q('select totp_enabled from users where id = $1', [a.userId]);
    const deadline = o.require_2fa && o.require_2fa_since ? new Date(new Date(o.require_2fa_since).getTime() + o.require_2fa_grace_days * 86400000) : null;
    return { on: !!o.require_2fa, since: o.require_2fa_since, grace_days: o.require_2fa_grace_days, deadline, users: n.users, without_2fa: n.without, me_enabled: !!me?.totp_enabled };
  }
  @Perm('settings.groups.manage') @Get('security/two-factor-clinic')
  clinic2fa(@CurrentAuth() a: Auth) { return tx(a, (q) => this.clinicRule(q, a)); }
  /**
   * Switches the rule for everyone in this organisation on or off. The same guard as the group rule: whoever switches it on must already have
   * two factor on. When people without two factor would be affected, the request must carry confirm: true (the screen shows the count first).
   */
  @Perm('settings.groups.manage') @Post('security/two-factor-clinic')
  setClinic2fa(@CurrentAuth() a: Auth, @Body() b: any) {
    const on = !!b?.required, grace = on ? Math.round(Number(b?.grace_days ?? 0)) : 0;
    if (!Number.isFinite(grace) || grace < 0 || grace > 30) throw new BadRequestException('Grace days must be between 0 and 30');
    return tx(a, async (q) => {
      const before = await this.clinicRule(q, a);
      if (on && !before.me_enabled) throw new BadRequestException('Turn on two factor login for your own account first (My account), then switch the rule on.');
      if (on && !before.on && before.without_2fa > 0 && b?.confirm !== true) throw new BadRequestException('Some people have not set up two factor login yet. Look at the count and confirm to switch the rule on.');
      // As for the group rule, the clock of the grace period starts when the rule is switched on, and starts again only when it was off before.
      await q(`update organisations set require_2fa = $2, require_2fa_grace_days = $3, require_2fa_since = case when not $2 then null when require_2fa then require_2fa_since else now() end where id = $1`, [a.orgId, on, grace]);
      await audit(q, a, 'update', 'two_factor_rule', a.orgId, on ? `two factor required for everyone in this organisation: on, ${grace} grace days; ${before.without_2fa} of ${before.users} people have not set it up yet` : 'two factor required for everyone in this organisation: off');
      return this.clinicRule(q, a);
    });
  }
}
