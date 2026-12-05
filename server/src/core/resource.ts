import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Q } from '../db/db';
import { Auth, allowedBranch, audit, branchClause } from './auth';
import { ListSpec, runList } from './list';

/** One description gives a module its list, export, create, edit, delete and restore, all with permissions, branch scope and audit. */
export type FieldType = 'text' | 'num' | 'int' | 'date' | 'ts' | 'bool' | 'uuid' | 'json' | 'texts' | 'ints';
export type Field = { n: string; t?: FieldType; req?: boolean; in?: string[] };
export type Resource = {
  table: string; entity: string; view: string[]; manage: string[]; del?: string[]; exp?: string[];
  branch?: boolean; number?: boolean; softDelete?: boolean;
  fields: Field[]; spec: ListSpec; csv: string[]; label: string;   // label: SQL text expression over alias x, shown in the deleted records log
  scope?: (a: Auth, params: any[]) => string;                       // extra visibility rule
  check?: (q: Q, a: Auth, b: any, old?: any) => Promise<void> | void;
  after?: (q: Q, a: Auth, id: string, b: any, old?: any) => Promise<void> | void;
  guard?: (q: Q, a: Auth, id: string, restore: boolean) => Promise<void> | void;   // may refuse a delete or a restore
};
const CAST: Record<FieldType, string> = { text: 'text', num: 'numeric', int: 'int', date: 'date', ts: 'timestamptz', bool: 'boolean', uuid: 'uuid', json: 'jsonb', texts: 'text[]', ints: 'int[]' };
export const need = (a: Auth, keys: string[]) => { if (!keys.some((k) => a.perms.has(k))) throw new ForbiddenException(`Missing permission: ${keys.join(' or ')}`); };
const clean = (f: Field, v: any) => {
  if (v === '' || v === undefined) v = null;
  if (v === null) { if (f.req) throw new BadRequestException(`${f.n.replace(/_/g, ' ')} is required`); return null; }
  if (f.in && !f.in.includes(v)) throw new BadRequestException(`Unknown ${f.n}: ${v}`);
  if (f.t === 'num' || f.t === 'int') { const x = Number(v); if (!Number.isFinite(x)) throw new BadRequestException(`${f.n} must be a number`); return x; }
  if (f.t === 'json') return JSON.stringify(v);
  if (f.t === 'texts' && typeof v === 'string') return v.split(/[,،]/).map((x) => x.trim()).filter(Boolean);   // a list typed as text, separated by commas
  return v;
};

export async function listResource(q: Q, a: Auth, r: Resource, query: any, exportAll = false) {
  need(a, exportAll ? r.exp ?? r.view : r.view);
  const params: any[] = []; const s: ListSpec = { ...r.spec };
  if (r.branch) s.where += branchClause(a, 'x.branch_id', params, query.branch);
  if (r.scope) s.where += r.scope(a, params);
  const out = await runList(q, s, query, params, { exportAll });
  if (exportAll) await audit(q, a, 'export', `${r.entity}_list`, undefined, `${out.rows.length} rows`);
  return out;
}

export async function saveResource(q: Q, a: Auth, r: Resource, body: any, id?: string) {
  need(a, r.manage);
  let old: any;
  if (id) { [old] = await q(`select * from ${r.table} where id = $1${r.softDelete === false ? '' : ' and deleted_at is null'}`, [id]); if (!old) throw new NotFoundException(); if (r.branch && !allowedBranch(a, old.branch_id)) throw new ForbiddenException('No access to this branch'); }
  const b = { ...body };
  if (r.branch && !id) { b.branch_id = b.branch_id || a.branchIds[0] || (await q('select id from branches where deleted_at is null order by name limit 1'))[0]?.id; if (!allowedBranch(a, b.branch_id)) throw new ForbiddenException('No access to this branch'); }
  await r.check?.(q, a, b, old);
  // On a new record an empty field is left out, so the database default applies (today's date, zero, and so on). Required fields are still checked.
  const checked = r.fields.filter((f) => (id ? b[f.n] !== undefined : true)).map((f) => [f, clean(f, b[f.n])] as const).filter(([, v]) => id || v !== null);
  const fields = checked.map(([f]) => f), vals = checked.map(([, v]) => v);
  if (id) {
    if (fields.length) await q(`update ${r.table} set ${fields.map((f, i) => `${f.n} = $${i + 2}::${CAST[f.t ?? 'text']}`).join(', ')}${r.softDelete === false ? '' : ', updated_at = now()'} where id = $1`, [id, ...vals]);
    await audit(q, a, 'update', r.entity, id, fields.map((f) => f.n).join(', ').slice(0, 200));
  } else {
    const cols = ['org_id', 'created_by', ...(r.branch ? ['branch_id'] : []), ...fields.map((f) => f.n)], ps: any[] = [a.orgId, a.userId, ...(r.branch ? [b.branch_id] : []), ...vals];
    const base = r.branch ? 3 : 2; let num = '';
    if (r.number) { await q('select pg_advisory_xact_lock(hashtext($1))', [`${r.table}:${a.orgId}`]); num = `, (select coalesce(max(number), 0) + 1 from ${r.table})`; }
    const exprs = ['$1::uuid', '$2::uuid', ...(r.branch ? ['$3::uuid'] : []), ...fields.map((f, i) => `$${i + base + 1}::${CAST[f.t ?? 'text']}`)];
    [{ id }] = await q(`insert into ${r.table}(${cols.join(', ')}${r.number ? ', number' : ''}) values (${exprs.join(', ')}${num}) returning id`, ps);
    await audit(q, a, 'create', r.entity, id, String(b.title ?? b.name ?? b.item ?? '').slice(0, 200));
  }
  await r.after?.(q, a, id!, b, old);
  return { id };
}

export async function removeResource(q: Q, a: Auth, r: Resource, id: string, restore = false) {
  need(a, r.del ?? r.manage);
  await r.guard?.(q, a, id, restore);
  const rows = await q(`update ${r.table} x set deleted_at = ${restore ? 'null' : 'now()'} where id = $1 and deleted_at is ${restore ? 'not null' : 'null'} returning ${r.label} as label${r.branch ? ', branch_id' : ''}`, [id]);
  if (!rows.length) throw new NotFoundException();
  if (r.branch && !allowedBranch(a, rows[0].branch_id)) throw new ForbiddenException('No access to this branch');
  await audit(q, a, restore ? 'restore' : 'delete', r.entity, id, rows[0].label);
  return { ok: true };
}
