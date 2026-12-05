import { ReactNode, useEffect, useMemo, useState } from 'react';
import { api, qs, useApp } from '../lib';

export type Col = { key: string; label: string; render?: (row: any) => ReactNode; sortable?: boolean; end?: boolean; hidden?: boolean };
export type Filter = { name: string; label: string; options: { value: string; label: string }[] };

/** The standard list page: search, date range, filters, sortable columns, column chooser, 15 rows a page, export, analytics totals. */
export function DataList({ id, endpoint, columns, filters = [], dateRange = true, exportUrl, totals, onRow, extra, actions, reloadKey }: {
  id: string; endpoint: string; columns: Col[]; filters?: Filter[]; dateRange?: boolean; exportUrl?: string;
  totals?: (t: any, total: number) => ReactNode; onRow?: (row: any) => void; extra?: Record<string, any>; actions?: ReactNode; reloadKey?: any;
}) {
  const { t } = useApp();
  const [q, setQ] = useState(''), [typed, setTyped] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState('');
  const [fv, setFv] = useState<Record<string, string>>({}), [sort, setSort] = useState(''), [dir, setDir] = useState<'asc' | 'desc'>('desc'), [page, setPage] = useState(1);
  const [analytics, setAnalytics] = useState(false), [choosing, setChoosing] = useState(false);
  const [hidden, setHidden] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(`cols:${id}`) || 'null') ?? columns.filter((c) => c.hidden).map((c) => c.key); } catch { return []; } });
  const [data, setData] = useState<any>(null), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  useEffect(() => { const h = setTimeout(() => { setQ(typed); setPage(1); }, 250); return () => clearTimeout(h); }, [typed]);
  const query = useMemo(() => qs({ q, from, to, sort, dir: sort ? dir : undefined, page, analytics: analytics ? 1 : undefined, ...Object.fromEntries(Object.entries(fv).map(([k, v]) => [`f_${k}`, v])), ...extra }), [q, from, to, sort, dir, page, analytics, fv, JSON.stringify(extra)]);
  useEffect(() => { let live = true; setLoading(true); api(`${endpoint}?${query}`).then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(e.message)).finally(() => live && setLoading(false)); return () => { live = false; }; }, [endpoint, query, reloadKey]);
  const shown = columns.filter((c) => !hidden.includes(c.key));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const toggleCol = (k: string) => { const next = hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k]; setHidden(next); localStorage.setItem(`cols:${id}`, JSON.stringify(next)); };
  const clickSort = (k: string) => { if (sort === k) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(k); setDir('asc'); } setPage(1); };
  return (
    <div className="panel">
      <div className="row" style={{ padding: 10 }}>
        <input className="input grow" style={{ maxWidth: 320 }} placeholder={t('Search')} aria-label={t('Search')} value={typed} onChange={(e) => setTyped(e.target.value)} />
        {dateRange && <>
          <label className="row muted" style={{ gap: 4 }}>{t('From')}<input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></label>
          <label className="row muted" style={{ gap: 4 }}>{t('To')}<input className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></label>
        </>}
        {filters.map((f) => (
          <select key={f.name} className="input" aria-label={f.label} value={fv[f.name] ?? ''} onChange={(e) => { setFv({ ...fv, [f.name]: e.target.value }); setPage(1); }}>
            <option value="">{f.label}</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        <span className="grow" />
        {totals && <button className="btn" aria-pressed={analytics} onClick={() => setAnalytics(!analytics)}>{analytics ? t('Hide analytics') : t('Show analytics')}</button>}
        <button className="btn" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{t('Columns')}</button>
        {exportUrl && <a className="btn" href={`${exportUrl}?${query}`}>{t('Export')}</a>}
        {actions}
      </div>
      {choosing && <div className="row" style={{ padding: '0 10px 10px' }}>{columns.map((c) => <label key={c.key} className="row" style={{ gap: 4 }}><input type="checkbox" checked={!hidden.includes(c.key)} onChange={() => toggleCol(c.key)} />{c.label}</label>)}</div>}
      {analytics && totals && data?.totals && <div className="totals">{totals(data.totals, data.total)}</div>}
      {error && <div className="banner err" style={{ margin: 10 }}>{error}</div>}
      <div className="tablewrap">
        <table className="data">
          <thead><tr>{shown.map((c) => <th key={c.key} className={c.end ? 'end' : ''} scope="col" aria-sort={sort === c.key ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
            {c.sortable === false ? c.label : <button onClick={() => clickSort(c.key)}>{c.label}{sort === c.key ? (dir === 'asc' ? ' ▲' : ' ▼') : ''}</button>}</th>)}</tr></thead>
          <tbody>
            {data?.rows.map((r: any, i: number) => (
              <tr key={r.id ?? i} className={onRow ? 'click' : ''} tabIndex={onRow ? 0 : undefined} onClick={() => onRow?.(r)} onKeyDown={(e) => e.key === 'Enter' && onRow?.(r)}>
                {shown.map((c) => <td key={c.key} className={c.end ? 'end num' : ''}>{c.render ? c.render(r) : r[c.key] ?? ''}</td>)}
              </tr>
            ))}
            {data && !data.rows.length && <tr><td colSpan={shown.length} className="muted">{t('No rows')}</td></tr>}
            {!data && loading && <tr><td colSpan={shown.length} className="muted">{t('Loading')}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ padding: 10 }}>
        <span className="muted num grow">{data ? `${data.total.toLocaleString('en-US')} ${t('rows')}` : ''}</span>
        <button className="btn small" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('Previous')}</button>
        <span className="num">{t('Page')} {page} {t('of')} {pages.toLocaleString('en-US')}</span>
        <button className="btn small" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('Next')}</button>
      </div>
    </div>
  );
}
