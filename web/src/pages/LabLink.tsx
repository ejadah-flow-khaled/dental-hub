/** Screens for the link between a clinic and a lab organisation on the hub: the lab's link code, the lab card in the clinic, and sending an order. */
import { useState } from 'react';
import { api, cairoDay, useApp, useLoad } from '../lib';
import { Err } from '../ui/bits';
import { CancelAtLab, ClinicLabInvoices, LabPriceListBox } from './LabBilling';
import { OrderAtLab, ShippingRuleCard } from './LabCancel';
import { OrderShipping } from './LabCourier';

/** Inside a lab order (clinic side): send it to production in this organisation, or to the linked lab on the hub, and see where the lab is with it. */
export function LabOrderExtra({ row, reload }: { row: any; reload: () => void }) {
  const { t, can } = useApp(), [err, setErr] = useState(''), [msg, setMsg] = useState('');
  if (!row.id) return null;
  const run = async (path: string, done: string) => { setErr(''); try { const c = await api(path, { method: 'POST' }); setMsg(`${t(done)} #${c.number}`); } catch (e: any) { setErr(e.message); } };
  return <div className="lablink">
    {row.hub_case_id ? <div className={`banner ${row.hub_stage === 'cancelled' ? 'warn' : 'ok'}`}>{t('At the lab on the hub')}: {t('case')} #{row.hub_case_number} · {t('Stage')}: <b>{t(row.hub_stage === 'cancelled' ? 'Cancelled' : row.hub_stage)}</b>{row.hub_stage_at ? ` · ${cairoDay(row.hub_stage_at)}` : ''}<br /><small>{t('The lab sees the file number and the order number, not the patient name.')}</small></div>
      : row.lab_on_hub ? can('lab.manage') && !msg && <button type="button" className="btn primary" onClick={() => run(`/api/lab-orders/${row.id}/send-to-hub`, 'Sent to the lab on the hub, their case')}>{t('Send to the lab on the hub')}</button>
      : <small className="muted">{t('This lab is not linked on the hub. To send orders to it directly, type its link code on the lab card in Associates.')}</small>}
    {!row.hub_case_id && !row.lab_case_id && can('lab.manage') && !msg && <button type="button" className="btn" onClick={() => run(`/api/lab-orders/${row.id}/produce`, 'Sent to lab production')}>{t('Send to lab production')}</button>}
    {msg && <div className="banner ok">{msg} <button type="button" className="btn" onClick={reload}>{t('Close')}</button></div>}<Err msg={err} />
    <CancelAtLab row={row} reload={reload} /><OrderAtLab row={row} reload={reload} /><OrderShipping row={row} /></div>;
}
/** Inside a lab card (clinic side): type the code the lab gave, or end the link. */
export function LabLinkExtra({ row, reload }: { row: any; reload: () => void }) {
  const { t, can } = useApp(), [code, setCode] = useState(''), [err, setErr] = useState('');
  if (!row.id || row.kind !== 'lab') return null;
  const run = async (f: () => Promise<any>) => { setErr(''); try { await f(); reload(); } catch (e: any) { setErr(e.message); } };
  return <div className="lablink"><b>{t('Lab on the hub')}</b>
    {row.hub_linked ? <div className="banner ok">{t('Linked on the hub to')} <b>{row.hub_lab}</b>. {t('Lab orders for this lab can be sent to it directly, and its stages show on the order.')}{can('associates.manage') && <> <button type="button" className="btn" onClick={() => run(() => api(`/api/associates/${row.id}/hub-link`, { method: 'DELETE' }))}>{t('End the link')}</button></>}</div>
      : can('associates.manage') ? <><small className="muted">{t('If this lab uses Dental Hub, ask it for its link code (Lab production, Linked clinics) and type it here.')}</small><div className="row"><input className="input" dir="ltr" placeholder="ABCD-EFGH" aria-label={t('Link code of the lab')} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /><button type="button" className="btn primary" disabled={code.trim().length < 6} onClick={() => run(() => api(`/api/associates/${row.id}/hub-link`, { method: 'POST', body: { code } }))}>{t('Link this lab')}</button></div></>
      : <small className="muted">{t('Not linked on the hub')}</small>}<Err msg={err} />
    {row.hub_linked && <LabPriceListBox associateId={row.id} />}{can('expenses.view') && <ClinicLabInvoices associateId={row.id} />}</div>;
}
/** In Lab production (lab side): the link code to give to clinics, and the clinics linked so far. */
export function LinkedClinicsTab() {
  const { t, can } = useApp(), d = useLoad<any>('/api/labprod/link'), [err, setErr] = useState('');
  const run = async (f: () => Promise<any>) => { setErr(''); try { await f(); d.reload(); } catch (e: any) { setErr(e.message); } };
  if (!d.data) return <p className="muted">{t('Loading')}</p>;
  return <div className="grid2"><div className="card"><h3>{t('Link code of this lab')}</h3>
      {d.data.code ? <><div className="linkcode" dir="ltr">{d.data.code}</div><p className="muted">{t('Give this code to a clinic that uses Dental Hub. The clinic types it on your lab card, and can then send you its lab orders. You receive the file number and the order number, never the patient name.')}</p>
        {can('labprod.manage') && <button className="btn" onClick={() => run(() => api('/api/labprod/link/regenerate', { method: 'POST' }))}>{t('Make a new code')}</button>}<small className="muted"> {t('A new code does not cut clinics that are already linked.')}</small></> : <p className="muted">{t('Only a lab manager can see the link code.')}</p>}<Err msg={err} /></div>
    <div className="card"><h3>{t('Linked clinics')}</h3><table className="mini"><thead><tr><th>{t('Clinic (client)')}</th><th>{t('Since')}</th><th>{t('Cases')}</th><th /></tr></thead><tbody>
      {d.data.clinics.map((c: any) => <tr key={c.id}><td>{c.clinic_name}</td><td>{cairoDay(c.created_at)}</td><td className="num">{c.cases}</td><td>{c.unlinked_at ? <small className="muted">{t('Ended on')} {cairoDay(c.unlinked_at)} · {t(c.unlinked_by ?? '')}</small> : can('labprod.manage') ? <button className="btn" onClick={() => run(() => api(`/api/labprod/links/${c.id}/unlink`, { method: 'POST' }))}>{t('End the link')}</button> : null}</td></tr>)}
      {!d.data.clinics.length && <tr><td colSpan={4} className="muted">{t('No clinic is linked yet')}</td></tr>}</tbody></table></div><ShippingRuleCard /></div>;
}
