import { HttpException, HttpStatus } from '@nestjs/common';
import { Q } from '../db/db';

/**
 * Finds the organisation behind a link code typed by the other side, through the database function hub_find_link_code (migration 020):
 * one exact code, one row, never a list. Wrong codes are counted per organisation: after 10 wrong codes in 10 minutes the next tries are
 * refused until the time has passed (DH_LINK_TRIES changes the number). The count lives in this server's memory.
 */
const misses = new Map<string, number[]>();
const WINDOW = 10 * 60 * 1000;
export async function findLinkCode(q: Q, orgId: string, kind: 'lab' | 'faculty' | 'radiology', code: string): Promise<{ org_id: string; name: string; type: string } | null> {
  const limit = Number(process.env.DH_LINK_TRIES || 10), now = Date.now(), mine = (misses.get(orgId) ?? []).filter((t) => now - t < WINDOW);
  if (mine.length >= limit) throw new HttpException('Too many wrong link codes from your organisation. Wait ten minutes, then type the code again.', HttpStatus.TOO_MANY_REQUESTS);
  const [row] = await q<{ org_id: string; name: string; type: string }>('select org_id, name, type from hub_find_link_code($1, $2)', [kind, String(code ?? '')]);
  if (!row) { mine.push(now); misses.set(orgId, mine); }
  return row ?? null;
}
