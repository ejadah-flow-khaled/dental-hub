import { ReactNode, useState } from 'react';
import { api, cairoDay, qs, useApp, useLoad } from '../lib';
import { Col, DataList, Filter } from './DataList';
import { Err, Field, Modal, PatientPicker } from './bits';

export type FieldDef = { n: string; label: string; type?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'patient' | 'teeth' | 'check'; options?: { value: string; label: string }[] | ((v: any) => { value: string; label: string }[]); onPick?: (value: any, v: any) => Record<string, any> | void; req?: boolean; rtl?: boolean; full?: boolean; show?: (v: any) => boolean; hint?: string };
export const opts = (xs: readonly string[], t: (k: string) => string) => xs.map((x) => ({ value: x, label: t(x) }));
// A select can build its options from the other values of the form (options as a function), and can fill other fields when a choice is made (onPick).
/** Rows of a shared list, for dropdowns (labs, categories, boxes). */
export function useRows(res: string | null, query: Record<string, any> = {}, deps: any[] = []) { const { data } = useLoad<any>(res ? `/api/r/${res}?${qs({ pageSize: 100, ...query })}` : null, deps); return (data?.rows ?? []) as any[]; }
export const teethText = (v: any) => (Array.isArray(v) ? v.join(', ') : v ?? '');
const toForm = (fields: FieldDef[], row: any) => Object.fromEntries(fields.map((f) => [f.n, f.type === 'date' ? (row[f.n] ? cairoDay(row[f.n]) : '') : f.type === 'teeth' ? teethText(row[f.n]) : row[f.n] ?? (f.type === 'check' ? false : '')]));
const toBody = (fields: FieldDef[], v: any) => Object.fromEntries(fields.filter((f) => !f.show || f.show(v)).map((f) => [f.n, f.type === 'teeth' ? String(v[f.n] ?? '').split(/[^0-9]+/).filter(Boolean).map(Number) : f.type === 'number' ? (v[f.n] === '' ? null : Number(v[f.n])) : v[f.n] === '' ? null : v[f.n]]));

export function FormModal({ title, fields, initial, onClose, onSave, onDelete, children, wide }: { title: string; fields: FieldDef[]; initial: any; onClose: () => void; onSave: (body: any, raw: any) => Promise<any>; onDelete?: () => Promise<any>; children?: ReactNode; wide?: boolean }) {
  const { t } = useApp();
  const [v, setV] = useState<any>(() => ({ ...initial, ...toForm(fields, initial) })), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const set = (n: string, x: any) => setV((o: any) => ({ ...o, [n]: x }));
  const go = async (fn: () => Promise<any>) => { setBusy(true); try { await fn(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return (
    <Modal title={title} onClose={onClose} wide={wide}>
      <div className="grid2">
        {fields.filter((f) => !f.show || f.show(v)).map((f) => (
          <div key={f.n} style={f.full || f.type === 'textarea' ? { gridColumn: '1 / -1' } : undefined}>
            {f.type === 'check' ? <label className="row" style={{ minHeight: 36, marginTop: 18 }}><input type="checkbox" checked={!!v[f.n]} onChange={(e) => set(f.n, e.target.checked)} /> {f.label}</label>
              : <Field label={f.label + (f.req ? ' *' : '')}>
                {f.type === 'select' ? <select className="input" value={v[f.n] ?? ''} onChange={(e) => { const x = e.target.value; setV((o: any) => ({ ...o, [f.n]: x, ...(f.onPick?.(x, { ...o, [f.n]: x }) ?? {}) })); }}>{!f.req && <option value="">·</option>}{f.req && !v[f.n] && <option value="">·</option>}{(typeof f.options === 'function' ? f.options(v) : f.options!).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : f.type === 'textarea' ? <textarea className="input" style={{ height: 76, padding: 8 }} dir={f.rtl ? 'rtl' : undefined} value={v[f.n] ?? ''} onChange={(e) => set(f.n, e.target.value)} />
                  : f.type === 'patient' ? (v[f.n] ? <div className="row"><b className="grow">{v.patient ?? v._patient}</b>{!initial.id && <button className="btn small" type="button" onClick={() => set(f.n, '')}>×</button>}</div> : <PatientPicker onPick={(p) => setV((o: any) => ({ ...o, [f.n]: p.id, _patient: p.name }))} />)
                  : <input className={`input ${f.type === 'number' || f.type === 'teeth' || f.type === 'date' ? 'num' : ''}`} type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} dir={f.rtl ? 'rtl' : undefined} placeholder={f.hint} value={v[f.n] ?? ''} onChange={(e) => set(f.n, e.target.value)} />}
              </Field>}
          </div>
        ))}
      </div>
      {children}
      <Err msg={err} />
      <div className="row">{onDelete && <button className="btn danger" disabled={busy} onClick={() => go(onDelete)}>{t('Delete')}</button>}<span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={busy} onClick={() => go(() => onSave(toBody(fields, v), v))}>{t('Save')}</button></div>
    </Modal>
  );
}

/** A complete module screen from one description: list, filters, export, totals, add, edit, delete. */
export function Crud({ id, res, endpoint, noun, columns, filters, fields, extra, manage, del, exp, defaults, totals, dateRange, onRow, actions, formExtra, reloadKey = 0, wide }: {
  id: string; res: string; endpoint?: string; noun: string; columns: Col[]; filters?: Filter[]; fields: FieldDef[]; extra?: Record<string, any>; manage: boolean; del?: boolean; exp?: boolean; defaults?: any;
  totals?: (t: any, n: number) => ReactNode; dateRange?: boolean; onRow?: (row: any) => void; actions?: ReactNode; formExtra?: (row: any, reload: () => void) => ReactNode; reloadKey?: any; wide?: boolean;
}) {
  const { t } = useApp();
  const [edit, setEdit] = useState<any>(null), [key, setKey] = useState(0);
  const done = () => { setEdit(null); setKey((k) => k + 1); };
  return (
    <>
      <DataList id={id} endpoint={endpoint ?? `/api/r/${res}`} columns={columns} filters={filters} extra={extra} totals={totals} dateRange={dateRange} reloadKey={`${key}:${reloadKey}`} exportUrl={exp ? `/api/r/${res}/export.csv` : undefined}
        onRow={onRow ?? (manage ? (r) => setEdit(r) : undefined)} actions={<>{actions}{manage && <button className="btn primary" onClick={() => setEdit({ ...defaults })}>+ {t(noun)}</button>}</>} />
      {edit && <FormModal wide={wide} title={`${t(noun)} · ${edit.id ? t('Edit') : t('New')}`} fields={fields} initial={edit} onClose={() => setEdit(null)}
        onSave={async (body) => { await api(edit.id ? `/api/r/${res}/${edit.id}` : `/api/r/${res}`, { method: edit.id ? 'PATCH' : 'POST', body: edit.id ? body : { ...extraBody(defaults, fields), ...body } }); done(); }}
        onDelete={edit.id && del ? async () => { await api(`/api/r/${res}/${edit.id}`, { method: 'DELETE' }); done(); } : undefined}>{edit.id && formExtra?.(edit, done)}</FormModal>}
    </>
  );
}
// values given as defaults that are not shown as fields (for example the kind of an associate) still travel with a new record
const extraBody = (defaults: any, fields: FieldDef[]) => Object.fromEntries(Object.entries(defaults ?? {}).filter(([k]) => !fields.some((f) => f.n === k)));
