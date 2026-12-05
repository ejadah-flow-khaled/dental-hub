import { BadRequestException } from '@nestjs/common';
import { Q } from '../db/db';

/** One description drives every list page: search, date range, filters, sorting, paging, export and totals. */
export type ListSpec = {
  from: string;                                  // "patients p join persons pe on ..."
  where: string;                                 // base condition, always applied
  columns: Record<string, string>;               // output name -> SQL expression (also the sortable whitelist)
  search?: string[];                             // SQL expressions matched with ILIKE %q%
  searchExact?: string[];                        // SQL text expressions matched exactly (file number, ID)
  dateColumn?: string;
  filters?: Record<string, string>;              // filter name -> SQL with $v placeholder, e.g. "p.branch_id = $v"
  totals?: Record<string, string>;               // name -> aggregate SQL, returned when analytics=1
  defaultSort: string; defaultDir?: 'asc' | 'desc';
};

export async function runList(q: Q, spec: ListSpec, query: Record<string, any>, params: any[] = [], opts: { exportAll?: boolean } = {}) {
  let where = spec.where;
  const add = (v: any) => { params.push(v); return `$${params.length}`; };
  const term = String(query.q ?? '').trim();
  if (term && (spec.search?.length || spec.searchExact?.length)) {
    const like = add(`%${term.replace(/[%_\\]/g, (m) => '\\' + m)}%`);
    const parts = (spec.search ?? []).map((e) => `${e} ilike ${like}`);
    if (spec.searchExact?.length) { const ex = add(term); parts.push(...spec.searchExact.map((e) => `${e} = ${ex}`)); }
    where += ` and (${parts.join(' or ')})`;
  }
  if (spec.dateColumn) {
    if (query.from) where += ` and ${spec.dateColumn} >= ${add(query.from)}::date`;
    if (query.to) where += ` and ${spec.dateColumn} < (${add(query.to)}::date + 1)`;
  }
  for (const [name, sql] of Object.entries(spec.filters ?? {})) {
    const v = query[`f_${name}`];
    if (v !== undefined && v !== '') where += ` and ${sql.replace(/\$v/g, add(v))}`;
  }
  const sortKey = spec.columns[query.sort] ? String(query.sort) : spec.defaultSort;
  const dir = (query.dir ?? spec.defaultDir ?? 'asc') === 'desc' ? 'desc' : 'asc';
  const pageSize = opts.exportAll ? 50000 : Math.min(Math.max(parseInt(query.pageSize ?? '15', 10) || 15, 1), 100);
  const page = opts.exportAll ? 1 : Math.max(parseInt(query.page ?? '1', 10) || 1, 1);
  if (!spec.columns[sortKey]) throw new BadRequestException('Unknown sort column');
  const cols = Object.entries(spec.columns).map(([k, e]) => `${e} as "${k}"`).join(', ');
  const rows = await q(`select ${cols} from ${spec.from} where ${where} order by ${spec.columns[sortKey]} ${dir} nulls last, 1 limit ${pageSize} offset ${(page - 1) * pageSize}`, params);
  const aggs = ['count(*)::int as "__rows"', ...(query.analytics === '1' && spec.totals ? Object.entries(spec.totals).map(([k, e]) => `${e} as "${k}"`) : [])];
  const [agg] = await q(`select ${aggs.join(', ')} from ${spec.from} where ${where}`, params);
  const { __rows: total, ...totals } = agg; // the row count has its own name so a money column called total can never overwrite it
  return { rows, total, page, pageSize, totals: query.analytics === '1' ? totals : undefined };
}

export function toCsv(rows: Record<string, any>[], headers: string[]): string {
  const esc = (v: any) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [headers.join(','), ...rows.map((r) => headers.map((h) => esc(r[h])).join(','))].join('\r\n');
}
