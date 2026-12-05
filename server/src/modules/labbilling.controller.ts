import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { tx } from '../db/db';
import { Auth, CurrentAuth, Perm, allowedBranch } from '../core/auth';
import { cancelOnHub, clinicInvoices, clinicPriceLists, createInvoice, creditNote, deleteDraftInvoice, invoiceable, issueInvoice, labInvoice, labInvoices, labPrices, setLabPrice } from './labbilling';

/** Money between a lab organisation and its linked clinics: price list per clinic, invoices, credit notes, and cancelling from the clinic. The rules are in labbilling.ts. */
@Controller('api')
export class LabBillingController {
  // ---------- lab side
  /** Products with the price given to one linked clinic. */
  @Perm('labprod.view') @Get('labprod/prices')
  prices(@CurrentAuth() a: Auth, @Query('link') link: string) { return tx(a, (q) => labPrices(q, a, link)); }
  /** Sets the price of one product for one clinic; an empty price goes back to the product's own price. */
  @Perm('labprod.manage') @Post('labprod/prices')
  setPrice(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => setLabPrice(q, a, b.link_id, b.product_id, b.price)); }
  /** Delivered cases of one clinic that are not on an invoice yet. */
  @Perm('labprod.view') @Get('labprod/invoiceable')
  invoiceable(@CurrentAuth() a: Auth, @Query('link') link: string) { return tx(a, (q) => invoiceable(q, a, link)); }
  @Perm('labprod.view') @Get('labprod/invoices')
  invoices(@CurrentAuth() a: Auth) { return tx(a, (q) => labInvoices(q)); }
  @Perm('labprod.view') @Get('labprod/invoices/:id')
  invoice(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => labInvoice(q, a, id)); }
  /** A draft invoice from chosen delivered cases of one clinic. */
  @Perm('labprod.manage') @Post('labprod/invoices')
  create(@CurrentAuth() a: Auth, @Body() b: any) { return tx(a, (q) => createInvoice(q, a, b.link_id, b.case_ids, b.note)); }
  @Perm('labprod.manage') @Delete('labprod/invoices/:id')
  remove(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => deleteDraftInvoice(q, a, id)); }
  /** Issue locks the invoice and makes it a bill in the clinic. */
  @Perm('labprod.manage') @Post('labprod/invoices/:id/issue')
  issue(@CurrentAuth() a: Auth, @Param('id') id: string) { return tx(a, (q) => issueInvoice(q, a, id)); }
  /** A credit note on an issued invoice. */
  @Perm('labprod.manage') @Post('labprod/invoices/:id/credit')
  credit(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => creditNote(q, a, id, b.amount, b.reason)); }

  // ---------- clinic side
  /** The price lists of the labs linked on the hub, with this clinic's prices only. Read only. */
  @Perm('lab.view') @Get('lab-price-lists')
  priceLists(@CurrentAuth() a: Auth) { return tx(a, (q) => clinicPriceLists(q, a)); }
  /** Invoices and credit notes the linked labs issued to this clinic, with the status of the clinic's bill. */
  @Perm('expenses.view', 'associates.view') @Get('lab-invoices')
  labInvoices(@CurrentAuth() a: Auth, @Query('associate') associate?: string) { return tx(a, (q) => clinicInvoices(q, a, associate && /^[0-9a-f-]{36}$/i.test(associate) ? associate : undefined)); }
  /** Cancels an order that is at the lab on the hub, while the lab has not started milling. */
  @Perm('lab.manage') @Post('lab-orders/:id/cancel-at-lab')
  cancel(@CurrentAuth() a: Auth, @Param('id') id: string, @Body() b: any) {
    const reason = String(b?.reason ?? '').trim(); if (!reason) throw new BadRequestException('Write the reason of the cancellation');
    return tx(a, async (q) => {
      const [o] = await q('select branch_id, status from lab_orders where id = $1 and deleted_at is null', [id]); if (!o) throw new NotFoundException();
      if (!allowedBranch(a, o.branch_id)) throw new ForbiddenException('No access to this branch');
      if (o.status === 'canceled') throw new BadRequestException('This order is already canceled');
      const done = await cancelOnHub(q, a, id, reason); if (!done) throw new BadRequestException('This order is not at a lab on the hub');
      return done;
    });
  }
}
