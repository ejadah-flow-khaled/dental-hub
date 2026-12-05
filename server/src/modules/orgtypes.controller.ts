import { Controller, Get } from '@nestjs/common';
import { Auth, CurrentAuth } from '../core/auth';
import { menuFor, orgTypeOf } from '../core/orgtypes';

/** The menu pages and tabs open to the caller's organisation type, read by the web app from the one list in core/orgtypes.ts. */
@Controller('api')
export class OrgTypesController {
  @Get('org-types')
  async mine(@CurrentAuth() a: Auth) { const type = await orgTypeOf(a.orgId); return type ? menuFor(type) : { type: null, menu: [], tabs: {}, named: {} }; }
}
