import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit, branchClause } from '../core/auth';
import { asOrg } from './lablink';
import * as rad from './radlink';
import * as radc from './radcancel';
import { findLinkCode } from '../core/linkcode';

/**
 * Link between clinics and a radiology centre that is its own organisation on the hub: the centre's link code, linking and unlinking, prices,
 * referrals sent by a clinic, delivery of pictures and signed reports back to the clinic, and the centre's monthly statements. The rules are in radlink.ts.
 */
@Controller('api')
export class RadLinkController {
  // ================================================================ centre side
  /** The centre's link code and the clinics linked to it. The code is made the first time a manager of the centre opens this. */
  @Perm('radiology.view') @Get('radiology/link')
  link(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => {
      let [c] = await q('select code from rad_link_codes where org_id = $1', [a.orgId]);
      if (!c && a.perms.has('radiology.manage')) { [c] = await q('insert into rad_link_codes(org_id, code, created_by) values ($1,$2,$3) returning code', [a.orgId, rad.newCode(), a.userId]); await audit(q, a, 'create', 'rad_link_code', a.orgId, 'link code created'); }
      return { code: a.perms.has('radiology.manage') ? c?.code ?? null : null,
        clinics: await q(`select l.id, l.clinic_name, l.created_at, l.unlinked_at, l.unlinked_by, (select count(*)::int from rad_referrals r where r.source_org_id = l.clinic_org_id and r.deleted_at is null) as referrals from rad_links l where l.centre_org_id = $1 order by l.unlinked_at nulls first, l.created_at desc`, [a.orgId]) };
    });
  }
  /** A new code. Clinics already linked stay linked; the old code stops working for new links. */
  @Perm('radiology.manage') @Post('radiology/link/regenerate')
  regenerate(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => { const code = rad.newCode(); await q('insert into rad_link_codes(org_id, code, created_by) values ($1,$2,$3) on conflict (org_id) do update set code = excluded.code, created_by = excluded.created_by, created_at = now()', [a.orgId, code, a.userId]); await audit(q, a, 'update', 'rad_link_code', a.orgId, 'link code replaced'); return { code }; });
  }
  @Perm('radiology.manage') @Post('radiology/links/:id/unlink')
  centreUnlink(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [l] = await q('update rad_links set unlinked_at = now(), unlinked_by = $3 where id = $1 and centre_org_id = $2 and unlinked_at is null returning clinic_org_id, associate_id, clinic_name, centre_name', [id, a.orgId, 'the centre']); if (!l) throw new NotFoundException();
      await asOrg(q, a.orgId, l.clinic_org_id, async () => { await q('update associates set hub_org_id = null where id = $1', [l.associate_id]); await q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1, null, $2, $3, $4, $5)', [l.clinic_org_id, 'update', 'associate', l.associate_id, `The radiology centre ${l.centre_name} ended the hub link`]); });
      await audit(q, a, 'delete', 'rad_link', id, `link with ${l.clinic_name} ended`); return { ok: true };
    });
  }
  @Perm('radiology.view') @Get('radiology/prices')
  prices(@CurrentAuth() a: Auth, @Query('link') link?: string) { return tx(a, (q) => rad.centrePrices(q, a, link || undefined)); }
  @Perm('radiology.manage') @Put('radiology/prices')
  setPrice(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => rad.setCentrePrice(q, a, b ?? {})); }
  @Perm('radiology.view') @Get('radiology/clinic-stats')
  stats(@CurrentAuth() a: Auth) { return tx(a, (q) => rad.clinicStats(q)); }

  /** "Deliver pictures now": the pictures go to the clinic before the report. The signed report follows by itself when it is signed. */
  @Perm('radiology.manage') @Post('rad-referrals/:id/deliver-pictures')
  deliverPictures(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await this.branchOf(q, a, 'rad_referrals', id); return rad.deliverToClinic(q, a, id, false); }); }
  /** Delivers the pictures with the signed report. Pressing it again delivers nothing new. */
  @Perm('radiology.manage') @Post('rad-referrals/:id/deliver')
  deliver(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await this.branchOf(q, a, 'rad_referrals', id); return rad.deliverToClinic(q, a, id, true); }); }
  @Perm('radiology.manage') @Post('rad-referrals/:id/cancel')
  centreCancel(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, async (q) => { await this.branchOf(q, a, 'rad_referrals', id); return rad.centreCancel(q, a, id, b?.reason); }); }

  // ---------- cancellation requests of the clinics (after the patient arrived): the centre answers (radcancel.ts)
  @Perm('radiology.view') @Get('radiology/cancel-requests')
  cancelRequests(@CurrentAuth() a: Auth, @Query('referral') referral?: string) { return tx(a, (q) => radc.cancelRequests(q, referral || undefined)); }
  @Perm('radiology.manage') @Post('radiology/cancel-requests/:id/accept')
  acceptCancel(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => radc.acceptCancel(q, { ...a, branchOk: (br: string) => allowedBranch(a, br) }, id, b ?? {})); }
  @Perm('radiology.manage') @Post('radiology/cancel-requests/:id/refuse')
  refuseCancel(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => radc.refuseCancel(q, { ...a, branchOk: (br: string) => allowedBranch(a, br) }, id, b?.reason)); }

  // ---------- statements: the clinic pays by statement
  @Perm('radiology.view') @Get('radiology/statements')
  statements(@CurrentAuth() a: Auth) { return tx(a, (q) => rad.centreStatements(q, a)); }
  @Perm('radiology.view') @Get('radiology/statements/billable')
  billable(@CurrentAuth() a: Auth, @Query('link') link: string, @Query('month') month: string) { return tx(a, (q) => rad.billable(q, a, link, String(month ?? ''))); }
  @Perm('radiology.view') @Get('radiology/statements/:id')
  statement(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => rad.centreStatements(q, a, id)); }
  @Perm('radiology.manage') @Post('radiology/statements')
  createStatement(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => rad.createStatement(q, a, b ?? {})); }
  @Perm('radiology.manage') @Post('radiology/statements/:id/issue')
  issue(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => rad.issueStatement(q, a, id)); }
  /** A correction after issue: a credit note with lines and a reason. It lowers the clinic's bill once; credit above what is owed waits for the next statement. */
  @Perm('radiology.manage') @Post('radiology/statements/:id/credit')
  credit(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => radc.creditNote(q, a, id, b ?? {})); }
  /** Per linked clinic: billed, credited, paid, owed, and credit waiting for the next statement. */
  @Perm('radiology.view') @Get('radiology/balances')
  balances(@CurrentAuth() a: Auth) { return tx(a, (q) => radc.clinicBalances(q, a.orgId)); }
  @Perm('radiology.manage') @Delete('radiology/statements/:id')
  deleteDraft(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => rad.deleteDraftStatement(q, a, id)); }

  // ================================================================ clinic side
  /** The clinic types the code the centre gave it. Without the right code no link is made. */
  @Perm('associates.manage') @Post('associates/:id/rad-link')
  clinicLink(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const code = String(b?.code ?? '').trim().toUpperCase().replace(/\s+/g, ''); if (code.length < 6) throw new BadRequestException('Type the link code the centre gave you');
    return tx(a, async (q) => {
      const [as] = await q('select id, kind, name, hub_org_id from associates where id = $1 and deleted_at is null', [id]); if (!as) throw new NotFoundException(); if (as.kind !== 'radiology') throw new BadRequestException('Only a radiology centre can be linked here');
      if (as.hub_org_id) throw new BadRequestException('This centre is already linked. End the link first to change it.');
      const lc = await findLinkCode(q, a.orgId, 'radiology', code);   // one exact code through the database function (core/linkcode.ts)
      if (!lc) throw new BadRequestException('This link code is not known. Check it with the centre.'); if (lc.org_id === a.orgId) throw new BadRequestException('This is the link code of your own organisation');
      if ((await q('select 1 from rad_links where centre_org_id = $1 and clinic_org_id = $2 and unlinked_at is null', [lc.org_id, a.orgId])).length) throw new BadRequestException('Your clinic is already linked to this centre on another card');
      const [me] = await q('select name from organisations where id = $1', [a.orgId]);
      await q('update associates set hub_org_id = $2 where id = $1', [id, lc.org_id]);
      const [l] = await q('insert into rad_links(centre_org_id, clinic_org_id, associate_id, clinic_name, centre_name) values ($1,$2,$3,$4,$5) returning id', [lc.org_id, a.orgId, id, me.name, lc.name]);
      await asOrg(q, a.orgId, lc.org_id, () => q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1, null, $2, $3, $4, $5)', [lc.org_id, 'create', 'rad_link', l.id, `The clinic ${me.name} linked to this centre with the link code`]));
      await audit(q, a, 'update', 'associate', id, `${as.name} linked on the hub to ${lc.name}`); return { centre: lc.name };
    });
  }
  @Perm('associates.manage') @Delete('associates/:id/rad-link')
  clinicUnlink(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [as] = await q(`select id, name, hub_org_id from associates where id = $1 and kind = 'radiology' and deleted_at is null`, [id]); if (!as) throw new NotFoundException(); if (!as.hub_org_id) throw new BadRequestException('This centre is not linked');
      const [me] = await q('select name from organisations where id = $1', [a.orgId]);
      await q('update associates set hub_org_id = null where id = $1', [id]);
      const ended = await q('update rad_links set unlinked_at = now(), unlinked_by = $4 where centre_org_id = $1 and clinic_org_id = $2 and associate_id = $3 and unlinked_at is null returning id', [as.hub_org_id, a.orgId, id, 'the clinic']);
      await asOrg(q, a.orgId, as.hub_org_id, () => q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1, null, $2, $3, $4, $5)', [as.hub_org_id, 'delete', 'rad_link', ended[0]?.id ?? id, `The clinic ${me.name} ended the hub link`]));
      await audit(q, a, 'update', 'associate', id, `${as.name}: hub link ended`); return { ok: true };
    });
  }
  /** The centre's picture types with the prices this clinic pays. */
  @Perm('radiology.view', 'associates.view') @Get('associates/:id/rad-prices')
  clinicPrices(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => rad.clinicPrices(q, a, id)); }
  /** The statements this centre issued to the clinic. */
  @Perm('expenses.view') @Get('associates/:id/rad-statements')
  clinicStatements(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => rad.clinicStatements(q, a, id)); }

  /** Before sending: the linked centres, the dentists, the patient's earlier pictures, and the exact list of what will cross. */
  @Perm('radiology.manage') @Get('patients/:id/rad-referral-preview')
  preview(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => rad.referralPreview(q, a, id)); }
  @Perm('radiology.manage') @Post('rad-orders')
  send(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => rad.sendReferral(q, { ...a, branchOk: (br: string) => allowedBranch(a, br) }, b ?? {})); }
  @Perm('radiology.view') @Get('rad-orders')
  orders(@CurrentAuth() a: Auth, @Query() qs: any) {
    return tx(a, (q) => { const params: any[] = [], w = branchClause(a, 'o.branch_id', params, qs.branch); return rad.clinicOrders(q, a, { patient: qs.patient, state: qs.state, centre: qs.centre, q: qs.q, branchClause: w, params }); });
  }
  @Perm('radiology.view') @Get('rad-orders/:id')
  order(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await this.branchOf(q, a, 'rad_orders', id); return rad.clinicOrder(q, a, id); }); }
  @Perm('radiology.manage') @Post('rad-orders/:id/cancel')
  clinicCancel(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => rad.clinicCancel(q, { ...a, branchOk: (br: string) => allowedBranch(a, br) }, id, b?.reason)); }
  /** After the patient arrived: ask the centre to cancel. The centre accepts (with a charge or none) or refuses. */
  @Perm('radiology.manage') @Post('rad-orders/:id/cancel-request')
  askCancel(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => radc.askCancel(q, { ...a, branchOk: (br: string) => allowedBranch(a, br) }, id, b?.reason)); }
  @Perm('radiology.manage') @Post('rad-orders/:id/cancel-request/withdraw')
  withdrawCancel(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => radc.withdrawCancel(q, { ...a, branchOk: (br: string) => allowedBranch(a, br) }, id)); }
  /** The dentist opened the result: the alert goes away. */
  @Perm('radiology.view') @Post('rad-orders/:id/seen')
  seen(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await this.branchOf(q, a, 'rad_orders', id); return rad.markSeen(q, a, id); }); }

  private async branchOf(q: (sql: string, params?: any[]) => Promise<any[]>, a: Auth, table: 'rad_referrals' | 'rad_orders', id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new NotFoundException();
    const [r] = await q(`select branch_id from ${table} where id = $1 and deleted_at is null`, [id]); if (!r) throw new NotFoundException();
    if (!allowedBranch(a, r.branch_id)) throw new ForbiddenException('No access to this branch');
  }
}
