import { useState } from 'react';
import { api, fmtDateTime, useApp } from '../lib';
import { DataList } from '../ui/DataList';
import { Err } from '../ui/bits';

export function LogsPage() {
  const { t, can } = useApp();
  const tabs = [['User actions', 'logs.audit.view'], ['Deleted records', 'logs.deleted.view']].filter(([, p]) => can(p));
  const [tab, setTab] = useState(tabs[0]?.[0] ?? ''), [key, setKey] = useState(0), [err, setErr] = useState('');
  const restore = async (r: any) => { try { await api(r.res ? `/api/r/${r.res}/${r.id}/restore` : `/api/patients/${r.id}/restore`, { method: 'POST' }); setKey(key + 1); setErr(''); } catch (e: any) { setErr(e.message); } };
  const opt = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
  return (
    <div className="page">
      <h1>{t('Logs')}</h1>
      <div className="tabs" role="tablist">{tabs.map(([x]) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{t(x)}</button>)}</div>
      <Err msg={err} />
      {tab === 'User actions' && <DataList id="audit" endpoint="/api/logs/audit" filters={[{ name: 'action', label: t('Action'), options: opt(['login', 'logout', 'view', 'create', 'update', 'move', 'delete', 'restore', 'export']) }, { name: 'entity', label: t('Record'), options: opt(['patient', 'appointment', 'user', 'permission_group', 'branch', 'patient_list']) }]}
        columns={[{ key: 'at', label: t('When'), render: (r) => <span className="num">{fmtDateTime(r.at)}</span> }, { key: 'user', label: t('User') }, { key: 'action', label: t('Action'), render: (r) => <span className="chip">{r.action}</span> }, { key: 'entity', label: t('Record') }, { key: 'summary', label: t('Details') }, { key: 'entity_id', label: 'ID', hidden: true }]} />}
      {tab === 'Deleted records' && <DataList id="deleted" endpoint="/api/logs/deleted" reloadKey={key} filters={[{ name: 'entity', label: t('Type'), options: opt(['patient', 'appointment', 'permission_group', 'study', 'lab_order', 'expense', 'lead', 'associate', 'item', 'task', 'insurance_approval', 'encounter', 'prescription', 'treasury', 'message_template', 'case']) }]}
        columns={[{ key: 'deleted_at', label: t('Deleted at'), render: (r) => <span className="num">{fmtDateTime(r.deleted_at)}</span> }, { key: 'entity', label: t('Type'), render: (r) => t(r.entity) }, { key: 'label', label: t('Record') },
          { key: 'id', label: '', sortable: false, render: (r) => (r.entity === 'patient' ? can('patients.restore') : !!r.res) ? <button className="btn small" onClick={() => restore(r)}>{t('Restore')}</button> : null }]} />}
      {!tabs.length && <div className="banner warn">{t('Arrives in a later phase')}</div>}
    </div>
  );
}
