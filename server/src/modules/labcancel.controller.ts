import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import * as fs from 'fs';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch } from '../core/auth';
import { PHOTO_RULES, acceptCancel, addPhoto, askCancel, cancelRequests, casePhotos, labPhotosRequired, orderAtLab, orderPhotoFile, photoFile, refuseCancel, removePhoto, setLabPhotosRequired, withdrawCancel } from './labcancel';

/** A picture arrives as the raw request body. It is read here with a hard limit, so no other part of the server has to know this address. */
function readBody(req: Request, limit: number): Promise<Buffer> {
  if (Buffer.isBuffer((req as any).body)) return Promise.resolve((req as any).body as Buffer);
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []; let size = 0, over = false;
    req.on('data', (d: Buffer) => { size += d.length; if (size > limit) { over = true; parts.length = 0; } else if (!over) parts.push(d); });   // past the limit the rest is read and dropped, so the answer still reaches the sender
    req.on('end', () => (over ? reject(new BadRequestException('The photo is larger than 8 MB')) : resolve(Buffer.concat(parts))));
    req.on('error', () => reject(new BadRequestException('The upload was interrupted')));
  });
}
function send(res: Response, f: { path: string; mime: string; size: number; name: string }) {
  if (!fs.existsSync(f.path)) throw new NotFoundException('The file is missing from storage');
  res.setHeader('Content-Type', f.mime); res.setHeader('Content-Length', String(f.size)); res.setHeader('Cache-Control', 'private, max-age=3600'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  fs.createReadStream(f.path).pipe(res);
}
async function clinicOrder(q: any, a: Auth, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
  const [o] = await q('select branch_id from lab_orders where id = $1 and deleted_at is null', [id]); if (!o) throw new NotFoundException();
  if (!allowedBranch(a, o.branch_id)) throw new ForbiddenException('No access to this branch');
}

/** Cancelling a case that reached the lab, at any stage, and photos of the finished work before shipping. The rules are in labcancel.ts. */
@Controller('api')
export class LabCancelController {
  // ---------- clinic side
  /** Where the order stands at the lab: the cancellation request with its history, and the lab's photos of the finished work. */
  @Perm('lab.view') @Get('lab-orders/:id/at-lab')
  atLab(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await clinicOrder(q, a, id); return orderAtLab(q, a, id); }); }
  /** From milling on: ask the lab to cancel. The lab answers. */
  @Perm('lab.manage') @Post('lab-orders/:id/cancel-request')
  ask(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, async (q) => { await clinicOrder(q, a, id); return askCancel(q, a, id, b?.reason); }); }
  /** Takes back a request the lab has not answered. */
  @Perm('lab.manage') @Post('lab-orders/:id/cancel-request/withdraw')
  withdraw(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await clinicOrder(q, a, id); return withdrawCancel(q, a, id); }); }
  /** One photo the lab attached to the case of this order. */
  @Perm('lab.view') @Get('lab-orders/:id/photos/:photo')
  async orderPhoto(@CurrentAuth() a: Auth, @Param('id') id: string, @Param('photo') photo: string, @Res() res: Response) {
    const f = await tx(a, async (q) => { await clinicOrder(q, a, id); return orderPhotoFile(q, a, id, photo); });
    send(res, f);
  }

  // ---------- lab side
  /** Cancellation requests from linked clinics: the ones waiting first, then the answered ones. With ?case= the history of one case. */
  @Perm('labprod.view') @Get('labprod/cancel-requests')
  requests(@CurrentAuth() a: Auth, @Query('case') caseId?: string) { return tx(a, (q) => cancelRequests(q, caseId && /^[0-9a-f-]{36}$/i.test(caseId) ? caseId : undefined)); }
  @Perm('labprod.manage') @Post('labprod/cancel-requests/:id/accept')
  accept(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => acceptCancel(q, a, id, b)); }
  @Perm('labprod.manage') @Post('labprod/cancel-requests/:id/refuse')
  refuse(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => refuseCancel(q, a, id, b?.reason)); }

  /** Photos of the finished work on one case, and whether one can be added or removed now. */
  @Perm('labprod.view') @Get('labprod/cases/:id/photos')
  photos(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => casePhotos(q, id)); }
  /** The picture is the raw request body; its name travels in the x-file-name header (URL encoded, so Arabic names survive). */
  @Perm('labprod.manage') @Post('labprod/cases/:id/photos')
  async add(@CurrentAuth() a: Auth, @Param('id') id: string, @Req() req: Request) {
    const data = await readBody(req, PHOTO_RULES.maxBytes); let name = 'photo'; try { name = decodeURIComponent(String(req.headers['x-file-name'] || 'photo')); } catch { /* keep the default name */ }
    return tx(a, (q) => addPhoto(q, a, id, name, data));
  }
  @Perm('labprod.view') @Get('labprod/photos/:id')
  async photo(@CurrentAuth() a: Auth, @Param('id') id: string, @Res() res: Response) { send(res, await tx(a, (q) => photoFile(q, a.orgId, id))); }
  @Perm('labprod.manage') @Delete('labprod/photos/:id')
  async remove(@CurrentAuth() a: Auth, @Param('id') id: string) {
    const r = await tx(a, (q) => removePhoto(q, a, id));
    try { fs.unlinkSync(r.file); } catch { /* the row is gone, a missing file changes nothing */ }
    return { ok: true };
  }

  /** The lab's rule for new cases: a photo is required before shipping. Off by default. */
  @Perm('labprod.view') @Get('labprod/settings')
  settings(@CurrentAuth() a: Auth) { return tx(a, async (q) => ({ photos_required: await labPhotosRequired(q, a.orgId) })); }
  @Perm('labprod.manage') @Post('labprod/settings')
  setSettings(@CurrentAuth() a: Auth, @Body() b: any) { if (typeof b?.photos_required !== 'boolean') throw new BadRequestException('Send photos_required as true or false'); return tx(a, (q) => setLabPhotosRequired(q, a, b.photos_required)); }
}
