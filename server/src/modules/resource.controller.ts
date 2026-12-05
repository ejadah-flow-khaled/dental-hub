import { Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { tx } from '../db/db';
import { Auth, CurrentAuth } from '../core/auth';
import { toCsv } from '../core/list';
import { listResource, removeResource, saveResource } from '../core/resource';
import { RESOURCES } from './resources';

const res = (key: string) => { const r = RESOURCES[key]; if (!r) throw new NotFoundException('Unknown list'); return r; };

/** Every simple module (labs, expenses, leads, tasks and so on) is served by these seven routes. The rules of each one live in resources.ts. */
@Controller('api/r')
export class ResourceController {
  @Get(':res') list(@CurrentAuth() a: Auth, @Param('res') k: string, @Query() query: any) { return tx(a, (q) => listResource(q, a, res(k), query)); }
  @Get(':res/export.csv') async export(@CurrentAuth() a: Auth, @Param('res') k: string, @Query() query: any, @Res() out: Response) {
    const r = res(k), data = await tx(a, (q) => listResource(q, a, r, query, true));
    out.setHeader('Content-Type', 'text/csv; charset=utf-8'); out.setHeader('Content-Disposition', `attachment; filename="${k}.csv"`); out.send(toCsv(data.rows, r.csv));
  }
  @Post(':res') create(@CurrentAuth() a: Auth, @Param('res') k: string, @Body() b: any) { return tx(a, (q) => saveResource(q, a, res(k), b)); }
  @Patch(':res/:id') update(@CurrentAuth() a: Auth, @Param('res') k: string, @Param('id') id: string, @Body() b: any) { return tx(a, (q) => saveResource(q, a, res(k), b, id)); }
  @Delete(':res/:id') remove(@CurrentAuth() a: Auth, @Param('res') k: string, @Param('id') id: string) { return tx(a, (q) => removeResource(q, a, res(k), id)); }
  @Post(':res/:id/restore') restore(@CurrentAuth() a: Auth, @Param('res') k: string, @Param('id') id: string) { return tx(a, (q) => removeResource(q, a, res(k), id, true)); }
}
