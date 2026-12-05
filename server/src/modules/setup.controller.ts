import { BadRequestException, Body, Controller, ForbiddenException, Get, OnApplicationBootstrap, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { COOKIE, Public, cookieOpts, signSession } from '../core/auth';
import { SetupError, checkNewOrganisation, codeMatches, createOrganisation, fromThisComputer, hasOrganisation, setupCode } from './setup';

/** The first run set up. Both addresses work without login, and only while the server has no organisation. */
@Controller('api')
export class SetupController implements OnApplicationBootstrap {
  async onApplicationBootstrap() {
    // On a server that is still empty, the one time code is printed in the log, so only someone who can see the server's own log
    // (the person who installed it) can set it up from another computer. From the server computer itself no code is needed.
    try {
      if (process.env.DH_SEED_ON_EMPTY !== '1' && !(await hasOrganisation()))
        console.log(`This server is not set up yet. Open it in a browser to set it up. From another computer you will be asked for this one time set up code: ${setupCode()}`);
    } catch { /* the database is not reachable yet: the first request will say so */ }
  }

  @Public() @Get('setup/state')
  async state(@Req() req: Request) {
    const done = await hasOrganisation();
    return { needed: !done, code_needed: !done && !fromThisComputer(req.socket.remoteAddress), sample_data_coming: process.env.DH_SEED_ON_EMPTY === '1' };
  }

  @Public() @Post('setup')
  async setup(@Req() req: Request, @Body() b: any, @Res({ passthrough: true }) res: Response) {
    if (await hasOrganisation()) throw new ForbiddenException('This server is already set up');
    if (!fromThisComputer(req.socket.remoteAddress) && !codeMatches(b?.setup_code)) throw new ForbiddenException('The set up code is wrong. It is printed in the server\'s log when the server starts');
    let made;
    try { made = await createOrganisation(checkNewOrganisation(b), { onlyIfEmpty: true }); }
    catch (e) { if (e instanceof SetupError) throw new BadRequestException(e.message); throw e; }
    // the first IT user is logged in at once
    res.cookie(COOKIE, signSession({ uid: made.user_id, org: made.org_id }), cookieOpts);
    return { ok: true, org_id: made.org_id, two_factor_next: !!b?.two_factor };
  }
}
