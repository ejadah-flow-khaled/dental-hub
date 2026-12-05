import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, Public, allowedBranch } from '../core/auth';
import {
  askPickup, cancelPickup, clinicNotReceived, clinicReceived, collectPickup, courierStats, createShipment, driverAct, makeRun, openRun, orderForCase, orderShipping,
  planPickup, removeCourier, removePlannedShipment, revokeRun, runStops, saveCourier, setShipmentState, shippingBoard,
} from './labcourier';

/** Courier and delivery tracking between a lab and its linked clinics (labcourier.ts). Lab side under /api/labprod, clinic side on its lab orders, the driver's run link public. */
@Controller('api')
export class LabCourierController {
  // ---------- lab side
  @Perm('labprod.view') @Get('labprod/shipping')
  board(@CurrentAuth() a: Auth) { return tx(a, (q) => shippingBoard(q)); }
  @Perm('labprod.view') @Get('labprod/courier-stats')
  stats(@CurrentAuth() a: Auth) { return tx(a, (q) => courierStats(q)); }
  @Perm('labprod.manage') @Post('labprod/couriers')
  addCourier(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => saveCourier(q, a, b)); }
  @Perm('labprod.manage') @Patch('labprod/couriers/:id')
  editCourier(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => saveCourier(q, a, b, id)); }
  @Perm('labprod.manage') @Delete('labprod/couriers/:id')
  dropCourier(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => removeCourier(q, a, id)); }
  @Perm('labprod.manage') @Post('labprod/shipments')
  ship(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => createShipment(q, a, b)); }
  @Perm('labprod.manage') @Post('labprod/shipments/:id/state')
  state(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => setShipmentState(q, a, id, b, 'lab')); }
  @Perm('labprod.manage') @Delete('labprod/shipments/:id')
  unship(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => removePlannedShipment(q, a, id)); }
  /** Today's private link for a driver. The link itself is shown once; only its hash is kept. */
  @Perm('labprod.manage') @Post('labprod/runs')
  run(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => makeRun(q, a, String(b.courier_id ?? ''))); }
  @Perm('labprod.manage') @Post('labprod/runs/:id/revoke')
  endRun(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => revokeRun(q, a, id)); }
  @Perm('labprod.manage') @Post('labprod/pickups/:id/plan')
  plan(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => planPickup(q, a, id, String(b.courier_id ?? ''))); }
  @Perm('labprod.manage') @Post('labprod/pickups/:id/collected')
  collected(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => collectPickup(q, a, id, b.from_name, 'lab')); }

  // ---------- clinic side, on its own lab orders
  private async own(a: Auth, q: any, id: string) { const [o] = await q('select branch_id from lab_orders where id = $1 and deleted_at is null', [id]); if (o && !allowedBranch(a, o.branch_id)) throw new ForbiddenException('No access to this branch'); }
  @Perm('lab.view') @Get('lab-orders/:id/shipping')
  shipping(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await this.own(a, q, id); return orderShipping(q, a, id, true); }); }
  @Perm('lab.view') @Get('lab-orders/by-hub-case/:caseId')
  byCase(@CurrentAuth() a: Auth, @Param('caseId') caseId: string) { return tx(a, (q) => orderForCase(q, caseId)); }
  @Perm('lab.manage') @Post('lab-orders/:id/received')
  received(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await this.own(a, q, id); return clinicReceived(q, a, id); }); }
  @Perm('lab.manage') @Post('lab-orders/:id/not-received')
  notReceived(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, async (q) => { await this.own(a, q, id); return clinicNotReceived(q, a, id, b.note); }); }
  @Perm('lab.manage') @Post('lab-orders/:id/pickup')
  pickup(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, async (q) => { await this.own(a, q, id); return askPickup(q, a, id, b); }); }
  @Perm('lab.manage') @Post('lab-orders/:id/pickup/cancel')
  unpickup(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, async (q) => { await this.own(a, q, id); return cancelPickup(q, a, id); }); }

  // ---------- the driver: no account, a private link for one day's run. Nothing else is reachable from it.
  @Public() @Get('pub/run/:token')
  driverRun(@Param('token') token: string) {
    return tx({} as any, async (q) => { const r = await openRun(q, token); const [lab] = await q('select name from organisations where id = $1', [r.org_id]); return { lab: lab?.name, driver: r.driver, run_on: r.run_on, stops: await runStops(q, r) }; });
  }
  @Public() @Post('pub/run/:token/stops/:id')
  driverStop(@Param('token') token: string, @Param('id') id: string, @Body() b: any) {
    return tx({} as any, async (q) => { const r = await openRun(q, token); return driverAct(q, r, id, b); });
  }
}
