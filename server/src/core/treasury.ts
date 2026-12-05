import { BadRequestException } from '@nestjs/common';
import { Q } from '../db/db';

/** Which kind of box a payment method lands in. Cash goes to the branch cash box, cards and transfers to the bank, wallets to the wallet box. */
const BOX: Record<string, string> = { cash: 'cash', card: 'bank', bank_transfer: 'bank', insurance: 'bank', wallet: 'wallet' };
export const BALANCE = '(t.opening + coalesce((select sum(m.amount) from treasury_moves m where m.treasury_id = t.id), 0))';

export async function boxFor(q: Q, branchId: string | null, method: string): Promise<string | null> {
  const [t] = await q('select id from treasuries where deleted_at is null and kind = $2 and (branch_id = $1 or branch_id is null) order by (branch_id = $1) desc nulls last, created_at limit 1', [branchId, BOX[method] ?? 'cash']);
  return t?.id ?? null;
}
export async function moveMoney(q: Q, a: { orgId: string; userId: string }, m: { treasury_id: string; amount: number; kind: string; ref_id?: string | null; note?: string | null; guard?: boolean }) {
  const [t] = await q(`select t.id, t.branch_id, t.name, ${BALANCE} as balance from treasuries t where t.id = $1 and t.deleted_at is null for update`, [m.treasury_id]);
  if (!t) throw new BadRequestException('Choose a treasury box');
  if (m.guard && m.amount < 0 && Number(t.balance) + m.amount < 0) throw new BadRequestException(`Not enough money in ${t.name}. Balance is ${Number(t.balance)}`);
  const [r] = await q('insert into treasury_moves(org_id, branch_id, treasury_id, amount, kind, ref_id, note, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id', [a.orgId, t.branch_id, t.id, m.amount, m.kind, m.ref_id ?? null, m.note ?? null, a.userId]);
  return r.id as string;
}
