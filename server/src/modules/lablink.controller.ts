import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch, audit } from '../core/auth';
import { asOrg, newCode, sendOrderToHub } from './lablink';
import { findLinkCode } from '../core/linkcode';

/** Link between clinics and a lab organisation on the hub: the lab's link code, linking and unlinking, and sending an order. */
@Controller('api')
export class LabLinkController {
  // ---------- lab side
  /** The lab's link code and the clinics linked to it. The code is made the first time a lab manager opens this. */
  @Perm('labprod.view') @Get('labprod/link')
  link(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => {
      let [c] = await q('select code from lab_link_codes where org_id = $1', [a.orgId]);
      if (!c && a.perms.has('labprod.manage')) { [c] = await q('insert into lab_link_codes(org_id, code, created_by) values ($1,$2,$3) returning code', [a.orgId, newCode(), a.userId]); await audit(q, a, 'create', 'lab_link_code', a.orgId, 'link code created'); }
      return { code: a.perms.has('labprod.manage') ? c?.code ?? null : null,
        clinics: await q(`select l.id, l.clinic_name, l.created_at, l.unlinked_at, l.unlinked_by, (select count(*)::int from lab_cases c where c.source_org_id = l.clinic_org_id and c.deleted_at is null) as cases from lab_links l where l.lab_org_id = $1 order by l.unlinked_at nulls first, l.created_at desc`, [a.orgId]) };
    });
  }
  /** A new code. Clinics already linked stay linked; the old code stops working for new links. */
  @Perm('labprod.manage') @Post('labprod/link/regenerate')
  regenerate(@CurrentAuth() a: Auth) {
    return tx(a, async (q) => { const code = newCode(); await q('insert into lab_link_codes(org_id, code, created_by) values ($1,$2,$3) on conflict (org_id) do update set code = excluded.code, created_by = excluded.created_by, created_at = now()', [a.orgId, code, a.userId]); await audit(q, a, 'update', 'lab_link_code', a.orgId, 'link code replaced'); return { code }; });
  }
  @Perm('labprod.manage') @Post('labprod/links/:id/unlink')
  labUnlink(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [l] = await q('update lab_links set unlinked_at = now(), unlinked_by = $3 where id = $1 and lab_org_id = $2 and unlinked_at is null returning clinic_org_id, associate_id, clinic_name, lab_name', [id, a.orgId, 'the lab']); if (!l) throw new NotFoundException();
      await asOrg(q, a.orgId, l.clinic_org_id, async () => { await q('update associates set hub_org_id = null where id = $1', [l.associate_id]); await q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1, null, $2, $3, $4, $5)', [l.clinic_org_id, 'update', 'associate', l.associate_id, `The lab ${l.lab_name} ended the hub link`]); });
      await audit(q, a, 'delete', 'lab_link', id, `link with ${l.clinic_name} ended`); return { ok: true };
    });
  }

  // ---------- clinic side
  /** The clinic types the code the lab gave it. Without the right code no link is made. */
  @Perm('associates.manage') @Post('associates/:id/hub-link')
  clinicLink(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const code = String(b.code ?? '').trim().toUpperCase().replace(/\s+/g, ''); if (code.length < 6) throw new BadRequestException('Type the link code the lab gave you');
    return tx(a, async (q) => {
      const [as] = await q('select id, kind, name, hub_org_id from associates where id = $1 and deleted_at is null', [id]); if (!as) throw new NotFoundException(); if (as.kind !== 'lab') throw new BadRequestException('Only a lab can be linked on the hub');
      if (as.hub_org_id) throw new BadRequestException('This lab is already linked. End the link first to change it.');
      const lc = await findLinkCode(q, a.orgId, 'lab', code);   // one exact code through the database function (core/linkcode.ts)
      if (!lc) throw new BadRequestException('This link code is not known. Check it with the lab.'); if (lc.org_id === a.orgId) throw new BadRequestException('This is the link code of your own organisation');
      const [me] = await q('select name from organisations where id = $1', [a.orgId]);
      await q('update associates set hub_org_id = $2 where id = $1', [id, lc.org_id]);
      const [l] = await q('insert into lab_links(lab_org_id, clinic_org_id, associate_id, clinic_name, lab_name) values ($1,$2,$3,$4,$5) returning id', [lc.org_id, a.orgId, id, me.name, lc.name]);
      await asOrg(q, a.orgId, lc.org_id, () => q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1, null, $2, $3, $4, $5)', [lc.org_id, 'create', 'lab_link', l.id, `The clinic ${me.name} linked to this lab with the link code`]));
      await audit(q, a, 'update', 'associate', id, `${as.name} linked on the hub to ${lc.name}`); return { lab: lc.name };
    });
  }
  @Perm('associates.manage') @Delete('associates/:id/hub-link')
  clinicUnlink(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => {
      const [as] = await q('select id, name, hub_org_id from associates where id = $1 and deleted_at is null', [id]); if (!as) throw new NotFoundException(); if (!as.hub_org_id) throw new BadRequestException('This lab is not linked');
      const [me] = await q('select name from organisations where id = $1', [a.orgId]);
      await q('update associates set hub_org_id = null where id = $1', [id]);
      const ended = await q('update lab_links set unlinked_at = now(), unlinked_by = $4 where lab_org_id = $1 and clinic_org_id = $2 and associate_id = $3 and unlinked_at is null returning id', [as.hub_org_id, a.orgId, id, 'the clinic']);
      await asOrg(q, a.orgId, as.hub_org_id, () => q('insert into audit_log(org_id, user_id, action, entity, entity_id, summary) values ($1, null, $2, $3, $4, $5)', [as.hub_org_id, 'delete', 'lab_link', ended[0]?.id ?? id, `The clinic ${me.name} ended the hub link`]));
      await audit(q, a, 'update', 'associate', id, `${as.name}: hub link ended`); return { ok: true };
    });
  }
  /** Sends a clinic lab order to the linked lab organisation. The lab gets the file number and order number, never the patient's name. */
  @Perm('lab.manage') @Post('lab-orders/:id/send-to-hub')
  send(@CurrentAuth() a: Auth, @Param('id') id: string) {
    return tx(a, async (q) => { const [o] = await q('select branch_id from lab_orders where id = $1 and deleted_at is null', [id]); if (!o) throw new NotFoundException(); if (!allowedBranch(a, o.branch_id)) throw new ForbiddenException('No access to this branch'); return sendOrderToHub(q, a, id); });
  }
}
