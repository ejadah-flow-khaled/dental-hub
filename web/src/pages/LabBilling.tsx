/**
 * Screens for money between a lab organisation and the clinics linked to it.
 * Lab side: prices per clinic, invoices (list, new invoice from delivered cases, printable invoice with a QR of its number, credit note), statement per clinic.
 * Clinic side: the lab's price list (read only), the lab's invoices with their status and the pay button, and cancelling an order that is still early at the lab.
 * The rules live on the server (labbilling.ts). Only money and order facts are shown here, never a patient name from the other organisation.
 */
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api, cairoDay, nm, useApp, useLoad } from '../lib';
import { Err, Field, Modal } from '../ui/bits';
import { PayExpense } from './Money2';

const egp = (n: any) => Number(n || 0).toLocaleString('en', { maximumFractionDigits: 2 });
const CHIP: Record<string, string> = { paid: 'green', part_paid: 'amber', unpaid: 'red', draft: 'line', credit_note: 'blue' };
const LABEL: Record<string, string> = { paid: 'paid', part_paid: 'part_paid', unpaid: 'unpaid', draft: 'Draft, not sent', credit_note: 'Credit note' };
const Status = ({ s }: { s: string }) => { const { t } = useApp(); return <span className={`chip ${CHIP[s] ?? ''}`}>{t(LABEL[s] ?? s)}</span>; };
/** Invoice number as people say it: INV-0007, or CN-0008 for a credit note. */
export const invNo = (i: { kind?: string; number: number }) => `${i.kind === 'credit' ? 'CN' : 'INV'}-${String(i.number).padStart(4, '0')}`;
export const BEFORE_MILLING = ['received', 'design', 'design_approved'];
const teeth = (v: any) => (Array.isArray(v) ? v.join(', ') : '');

// ------------------------------------------------------------------ lab side

/** Clinics with a live link. A clinic that linked two of its lab cards to this lab is still one clinic here. */
function useLiveClinics() { const d = useLoad<any>('/api/labprod/link'), live = ((d.data?.clinics ?? []) as any[]).filter((c) => !c.unlinked_at); return { loaded: !!d.data, clinics: live.filter((c, i) => live.findIndex((x) => x.clinic_name === c.clinic_name) === i) }; }

/** Lab production, tab Clinic prices: the price of each product for one linked clinic. An empty price means the product's own price. */
export function ClinicPricesTab() {
  const { t, lang, can } = useApp(), { loaded, clinics } = useLiveClinics(), manage = can('labprod.manage');
  const [link, setLink] = useState(''), cur = link || clinics[0]?.id || '', d = useLoad<any>(cur ? `/api/labprod/prices?link=${cur}` : null);
  const [draft, setDraft] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [saved, setSaved] = useState('');
  const save = async (p: any, price: string | null) => { setErr(''); try { await api('/api/labprod/prices', { method: 'POST', body: { link_id: cur, product_id: p.id, price } }); setDraft((o) => { const n = { ...o }; delete n[p.id]; return n; }); setSaved(p.id); d.reload(); } catch (e: any) { setErr(e.message); } };
  if (!loaded) return <p className="muted">{t('Loading')}</p>;
  if (!clinics.length) return <div className="card"><h3>{t('Clinic prices')}</h3><p className="muted">{t('No clinic is linked yet. Give your link code to a clinic first (tab Linked clinics), then set its prices here.')}</p></div>;
  return <div className="card"><div className="row"><h3 className="grow">{t('Clinic prices')}</h3><Field label={t('Clinic (client)')}><select className="input" value={cur} onChange={(e) => { setLink(e.target.value); setDraft({}); setSaved(''); }}>{clinics.map((c) => <option key={c.id} value={c.id}>{c.clinic_name}</option>)}</select></Field></div>
    <p className="muted">{t('The clinic sees these prices, and only its own, when it writes a lab order for you. Leave a price empty to charge the product price.')}</p><Err msg={err} />
    <table className="mini"><thead><tr><th>{t('Product')}</th><th className="num">{t('Product price')}</th><th className="num">{t('Price for this clinic')}</th><th /></tr></thead><tbody>
      {(d.data?.products ?? []).map((p: any) => { const val = draft[p.id] ?? (p.clinic_price == null ? '' : String(Number(p.clinic_price))), dirty = draft[p.id] !== undefined && draft[p.id] !== (p.clinic_price == null ? '' : String(Number(p.clinic_price)));
        return <tr key={p.id}><td>{nm(p, lang)}</td><td className="num">{egp(p.price)}</td>
          <td className="num">{manage ? <input className="input num priceinput" type="number" min={0} aria-label={`${t('Price for this clinic')}: ${p.name}`} placeholder={egp(p.price)} value={val} onChange={(e) => setDraft((o) => ({ ...o, [p.id]: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && dirty && save(p, val === '' ? null : val)} /> : p.clinic_price == null ? <span className="muted">{egp(p.price)}</span> : <b>{egp(p.clinic_price)}</b>}</td>
          <td>{manage && dirty ? <button className="btn primary small" onClick={() => save(p, val === '' ? null : val)}>{t('Save')}</button> : p.clinic_price != null ? <span className="chip teal">{t('Special price')}</span> : saved === p.id ? <span className="chip green">{t('Saved')}</span> : null}</td></tr>; })}
      {d.data && !d.data.products.length && <tr><td colSpan={4} className="muted">{t('No products yet. Add them in the tab Products.')}</td></tr>}</tbody></table></div>;
}

/** Lab production, tab Invoices: every invoice and credit note, a new invoice from delivered cases, and the printable invoice. */
export function LabInvoicesTab() {
  const { t, can } = useApp(), manage = can('labprod.manage'), list = useLoad<any[]>('/api/labprod/invoices'), [open, setOpen] = useState<string | null>(null), [make, setMake] = useState(false);
  const rows = list.data ?? [];
  return <div className="card"><div className="row"><h3 className="grow">{t('Invoices to clinics')}</h3>{manage && <button className="btn primary" onClick={() => setMake(true)}>+ {t('New invoice')}</button>}</div>
    <p className="muted">{t('An invoice is made from delivered cases of one linked clinic. Once issued it is locked and shows in the clinic as a bill; a correction is a credit note.')}</p>
    <table className="mini invlist"><thead><tr><th>{t('Number')}</th><th>{t('Clinic (client)')}</th><th className="num">{t('Issued on')}</th><th className="num">{t('Cases')}</th><th className="num">{t('Total')}</th><th className="num">{t('Paid')}</th><th className="num">{t('Balance')}</th><th>{t('Status')}</th></tr></thead><tbody>
      {rows.map((i) => <tr key={i.id} className="rowlink" tabIndex={0} onClick={() => setOpen(i.kind === 'credit' ? i.credit_of : i.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(i.kind === 'credit' ? i.credit_of : i.id)}>
        <td><b dir="ltr">{invNo(i)}</b>{i.kind === 'credit' && <small className="muted"> {t('on')} <span dir="ltr">{invNo({ number: i.credit_of_number })}</span></small>}</td><td>{i.clinic_name}</td><td className="num">{i.issued_on ? cairoDay(i.issued_on) : ''}</td><td className="num">{i.kind === 'credit' ? '' : i.cases}</td>
        <td className="num">{egp(i.total)}</td><td className="num">{i.kind === 'credit' ? '' : egp(i.paid)}</td><td className="num">{i.kind === 'credit' || i.status === 'draft' ? '' : <b>{egp(i.balance)}</b>}</td><td><Status s={i.pay_status} /></td></tr>)}
      {list.data && !rows.length && <tr><td colSpan={8} className="muted">{t('No invoice yet. Deliver cases of a linked clinic, then make the first invoice.')}</td></tr>}</tbody></table>
    {make && <NewInvoice onClose={() => setMake(false)} onDone={(id) => { setMake(false); list.reload(); setOpen(id); }} />}
    {open && <InvoiceView id={open} onClose={() => { setOpen(null); list.reload(); }} />}</div>;
}
/** New invoice: choose the clinic, tick its delivered cases, see the total, save as a draft. */
function NewInvoice({ onClose, onDone }: { onClose: () => void; onDone: (id: string) => void }) {
  const { t } = useApp(), { loaded, clinics } = useLiveClinics(), [link, setLink] = useState(''), cur = link || clinics[0]?.id || '';
  const cases = useLoad<any[]>(cur ? `/api/labprod/invoiceable?link=${cur}` : null), [off, setOff] = useState<Record<string, boolean>>({}), [note, setNote] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const picked = (cases.data ?? []).filter((c) => !off[c.id]), total = picked.reduce((n, c) => n + Number(c.price || 0), 0);
  const save = async () => { setBusy(true); setErr(''); try { const r = await api('/api/labprod/invoices', { method: 'POST', body: { link_id: cur, case_ids: picked.map((c) => c.id), note } }); onDone(r.id); } catch (e: any) { setErr(e.message); setBusy(false); } };
  return <Modal title={t('New invoice')} onClose={onClose} wide>
    {loaded && !clinics.length ? <p className="muted">{t('No clinic is linked yet')}</p> : <>
      <div className="grid2"><Field label={t('Clinic (client)')}><select className="input" value={cur} onChange={(e) => { setLink(e.target.value); setOff({}); }}>{clinics.map((c) => <option key={c.id} value={c.id}>{c.clinic_name}</option>)}</select></Field>
        <Field label={t('Note on the invoice')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
      <table className="mini"><thead><tr><th /><th className="num">{t('Case')}</th><th>{t('Clinic reference')}</th><th>{t('Product')}</th><th className="num">{t('Teeth')}</th><th className="num">{t('Delivered')}</th><th className="num">{t('Price')}</th></tr></thead><tbody>
        {(cases.data ?? []).map((c) => <tr key={c.id}><td><input type="checkbox" aria-label={`${t('Case')} ${c.number}`} checked={!off[c.id]} onChange={(e) => setOff((o) => ({ ...o, [c.id]: !e.target.checked }))} /></td><td className="num">#{c.number}{c.is_remake && <> <span className="chip amber">{t('Remake')}</span></>}{c.cancelled && <> <span className="chip red">{t('Cancelled')}</span></>}</td><td>{c.patient_ref}</td><td>{c.product}</td><td className="num">{teeth(c.teeth)}</td><td className="num">{c.delivered_at ? cairoDay(c.delivered_at) : ''}</td><td className="num">{egp(c.price)}</td></tr>)}
        {cases.data && !cases.data.length && <tr><td colSpan={7} className="muted">{t('This clinic has no delivered case waiting for an invoice.')}</td></tr>}</tbody>
        {picked.length > 0 && <tfoot><tr><td colSpan={6}><b>{t('Total')}</b> · {picked.length} {t('cases')}</td><td className="num"><b>{egp(total)}</b></td></tr></tfoot>}</table>
      <small className="muted">{t('The prices come from the cases. To change one, edit the case before making the invoice.')}</small><Err msg={err} />
      <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={busy || !picked.length} onClick={save}>{t('Save as draft')}</button></div></>}
  </Modal>;
}
/** One invoice, laid out to print: lab name, number with its QR, lines, totals. Draft: issue or delete. Issued: locked, credit note only. */
function InvoiceView({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, can } = useApp(), manage = can('labprod.manage'), d = useLoad<any>(`/api/labprod/invoices/${id}`), i = d.data;
  const [qr, setQr] = useState(''), [err, setErr] = useState(''), [credit, setCredit] = useState(false), [amount, setAmount] = useState(''), [reason, setReason] = useState(''), [ask, setAsk] = useState(false);
  useEffect(() => { if (i) QRCode.toDataURL(`LAB-${invNo(i)}`, { margin: 1, width: 132 }).then(setQr).catch(() => undefined); }, [i?.number]);
  const run = async (f: () => Promise<any>, close = false) => { setErr(''); try { await f(); if (close) onClose(); else { setCredit(false); setAsk(false); setAmount(''); setReason(''); d.reload(); } } catch (e: any) { setErr(e.message); } };
  if (!i) return <Modal title={t('Invoice')} onClose={onClose} wide><p className="muted">{d.error ? t(d.error) : t('Loading')}</p></Modal>;
  const left = Number(i.total) + Number(i.credited);
  return <Modal title={`${t('Invoice')} ${invNo(i)}`} onClose={onClose} wide>
    <div className="invsheet printable">
      <header><div><h2>{i.lab}</h2><div className="invkind">{t('Invoice')} <b dir="ltr">{invNo(i)}</b> <Status s={i.pay_status} /></div>
          <dl><dt>{t('Billed to')}</dt><dd>{i.clinic_name}</dd><dt>{t('Issued on')}</dt><dd className="num">{i.issued_on ? cairoDay(i.issued_on) : t('Not issued yet')}</dd>{i.issued_by && <><dt>{t('Issued by')}</dt><dd>{i.issued_by}</dd></>}</dl></div>
        {qr && <img src={qr} width={132} height={132} alt={`QR ${invNo(i)}`} />}</header>
      <table className="mini"><thead><tr><th className="num">{t('Case')}</th><th className="num">{t('Clinic order')}</th><th>{t('Product')}</th><th className="num">{t('Teeth')}</th><th className="num">{t('Price')}</th></tr></thead><tbody>
        {i.lines.map((l: any) => <tr key={l.id}><td className="num">#{l.case_number}</td><td className="num">{l.order_number ? `#${l.order_number}` : ''}</td><td>{l.product}</td><td className="num">{teeth(l.teeth)}</td><td className="num">{egp(l.price)}</td></tr>)}</tbody></table>
      <div className="invtotals"><div><span>{t('Total')}</span><b>{egp(i.total)}</b></div>
        {i.credits.map((c: any) => <div key={c.id} className="cn"><span>{t('Credit note')} <span dir="ltr">{invNo(c)}</span> · {cairoDay(c.issued_on)} · {c.note}</span><b>{egp(c.total)}</b></div>)}
        {i.credits.length > 0 && <div><span>{t('Total after credit notes')}</span><b>{egp(i.net)}</b></div>}
        {i.status === 'issued' && <><div><span>{t('Paid by the clinic')}</span><b>{egp(i.paid)}</b></div><div className="due"><span>{t('Balance')}</span><b>{egp(i.balance)} <small>EGP</small></b></div></>}</div>
      {i.note && <p className="invnote">{i.note}</p>}
    </div>
    <Err msg={err} />
    {credit && <div className="lablink noprint"><b>{t('Credit note')}</b><small className="muted">{t('A credit note lowers this invoice and the bill in the clinic by the same amount. The invoice itself stays as issued.')} {t('Left to credit')}: {egp(left)}</small>
      <div className="grid2"><Field label={`${t('Amount')} (EGP)`}><input className="input num" type="number" min={1} max={left} value={amount} onChange={(e) => setAmount(e.target.value)} /></Field><Field label={t('Reason')}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
      <div className="row"><span className="grow" /><button className="btn" onClick={() => setCredit(false)}>{t('Cancel')}</button><button className="btn primary" disabled={!(Number(amount) > 0) || !reason.trim()} onClick={() => run(() => api(`/api/labprod/invoices/${id}/credit`, { method: 'POST', body: { amount: Number(amount), reason } }))}>{t('Issue the credit note')}</button></div></div>}
    {ask && <div className="banner warn noprint">{t('Issue this invoice? It will be locked and will show in the clinic as a bill. After that only a credit note can correct it.')}
      <div className="row"><span className="grow" /><button className="btn" onClick={() => setAsk(false)}>{t('Not yet')}</button><button className="btn primary" onClick={() => run(() => api(`/api/labprod/invoices/${id}/issue`, { method: 'POST' }))}>{t('Issue the invoice')}</button></div></div>}
    <div className="row noprint">{i.status === 'draft' ? <small className="muted">{t('Draft: the clinic does not see it yet.')}</small> : <small className="muted">{t('Issued invoices are locked.')}</small>}<span className="grow" />
      {manage && i.status === 'draft' && <button className="btn danger" onClick={() => run(() => api(`/api/labprod/invoices/${id}`, { method: 'DELETE' }), true)}>{t('Delete the draft')}</button>}
      {manage && i.status === 'issued' && left > 0 && !credit && <button className="btn" onClick={() => setCredit(true)}>{t('Credit note')}</button>}
      <button className="btn" onClick={() => window.print()}>{t('Print')}</button>
      {manage && i.status === 'draft' && !ask && <button className="btn primary" onClick={() => setAsk(true)}>{t('Issue the invoice')}</button>}</div>
  </Modal>;
}
/** Lab production, tab Numbers: what each linked clinic was invoiced, what it paid, what it still owes, and delivered work not invoiced yet. */
export function ClinicStatement({ rows }: { rows: any[] }) {
  const { t } = useApp();
  return <div className="card" style={{ gridColumn: '1 / -1' }}><h3>{t('Invoices per linked clinic')}</h3><table className="mini"><thead><tr><th>{t('Clinic (client)')}</th><th className="num">{t('Invoiced')}</th><th className="num">{t('Credit notes')}</th><th className="num">{t('Paid')}</th><th className="num">{t('Balance')}</th><th className="num">{t('Delivered, not invoiced')}</th></tr></thead><tbody>
    {rows.map((x) => <tr key={x.clinic_org_id}><td>{x.clinic}</td><td className="num">{egp(x.invoiced)}</td><td className="num">{egp(x.credited)}</td><td className="num">{egp(x.paid)}</td><td className="num"><b>{egp(x.balance)}</b></td><td className="num">{egp(x.not_invoiced)}</td></tr>)}
    {!rows.length && <tr><td colSpan={6} className="muted">{t('No clinic is linked yet')}</td></tr>}</tbody></table></div>;
}

// ------------------------------------------------------------------ clinic side

/** Inside a lab card: the prices this lab gave to this clinic. Read only. */
export function LabPriceListBox({ associateId }: { associateId: string }) {
  const { t, lang, can } = useApp(), d = useLoad<Record<string, any[]>>(can('lab.view') ? '/api/lab-price-lists' : null), rows = d.data?.[associateId];
  if (!rows) return null;
  return <div className="lablink"><b>{t('Price list of this lab')}</b><small className="muted">{t('The prices this lab gave your clinic. They fill the lab order when you choose a product. Only the lab can change them.')}</small>
    <table className="mini"><thead><tr><th>{t('Product')}</th><th className="num">{t('Working days')}</th><th className="num">{t('Your price')}</th></tr></thead><tbody>
      {rows.map((p) => <tr key={p.id}><td>{nm(p, lang)}</td><td className="num">{p.days}</td><td className="num">{egp(p.price)}</td></tr>)}
      {!rows.length && <tr><td colSpan={3} className="muted">{t('This lab has not listed its products yet')}</td></tr>}</tbody></table></div>;
}
/** The invoices and credit notes labs on the hub sent to this clinic, with the status of the clinic's bill. Shown in Finances and on the lab card. */
export function ClinicLabInvoices({ associateId, title = true }: { associateId?: string; title?: boolean }) {
  const { t, lang, can } = useApp(), d = useLoad<any[]>(`/api/lab-invoices${associateId ? `?associate=${associateId}` : ''}`), [open, setOpen] = useState(''), [pay, setPay] = useState<any>(null);
  const rows = d.data ?? [];
  if (associateId && !rows.length) return null;
  return <div className={associateId ? 'lablink' : 'card'}>{title && (associateId ? <b>{t('Invoices from this lab')}</b> : <h3>{t('Lab invoices')}</h3>)}
    {!associateId && <p className="muted">{t('Invoices your linked labs issued to you. Each one is one bill in Expenses and replaces the bills of its orders, so an order is never billed twice. Pay it here or in Expenses.')}</p>}
    <table className="mini invlist"><thead><tr><th>{t('Number')}</th>{!associateId && <th>{t('Lab')}</th>}<th className="num">{t('Issued on')}</th><th className="num">{t('Total')}</th><th className="num">{t('Paid')}</th><th className="num">{t('Remaining')}</th><th>{t('Status')}</th><th /></tr></thead><tbody>
      {rows.map((i) => <InvRow key={i.id} i={i} lab={!associateId} open={open === i.id} toggle={() => setOpen(open === i.id ? '' : i.id)} name={nm({ name: i.associate ?? i.lab, name_ar: i.associate_ar }, lang)}
        pay={can('expenses.pay') && i.kind === 'invoice' && i.expense_id && Number(i.remaining) > 0 ? () => setPay({ id: i.expense_id, number: i.expense_number, title: `${t('Lab invoice')} ${invNo(i)}`, remaining: i.remaining }) : undefined} />)}
      {d.data && !rows.length && <tr><td colSpan={8} className="muted">{t('No lab invoice yet. They appear here when a linked lab issues one.')}</td></tr>}</tbody></table>
    {pay && <PayExpense expense={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); d.reload(); }} />}</div>;
}
function InvRow({ i, lab, open, toggle, name, pay }: { i: any; lab: boolean; open: boolean; toggle: () => void; name: string; pay?: () => void }) {
  const { t } = useApp(), credit = i.kind === 'credit';
  return <><tr className={credit ? undefined : 'rowlink'} tabIndex={credit ? undefined : 0} aria-expanded={credit ? undefined : open} onClick={credit ? undefined : toggle} onKeyDown={(e) => !credit && e.key === 'Enter' && toggle()}>
      <td><b dir="ltr">{invNo(i)}</b>{credit && <small className="muted"> {t('on')} <span dir="ltr">{invNo({ number: i.credit_of_number })}</span></small>}</td>{lab && <td>{name}</td>}<td className="num">{cairoDay(i.issued_on)}</td>
      <td className="num">{egp(credit ? i.total : i.net)}</td><td className="num">{credit ? '' : egp(i.paid)}</td><td className="num">{credit ? '' : <b style={{ color: Number(i.remaining) > 0 ? 'var(--danger)' : 'var(--muted)' }}>{egp(i.remaining)}</b>}</td><td><Status s={i.pay_status} /></td>
      <td>{pay && <button type="button" className="btn small" onClick={(e) => { e.stopPropagation(); pay(); }}>{t('Pay')}</button>}</td></tr>
    {credit && i.note && <tr className="invlines"><td colSpan={lab ? 8 : 7}><small className="muted">{t('Reason')}: {i.note}</small></td></tr>}
    {open && <tr className="invlines"><td colSpan={lab ? 8 : 7}><table className="mini"><thead><tr><th className="num">{t('Your order')}</th><th className="num">{t('Lab case')}</th><th>{t('Product')}</th><th className="num">{t('Teeth')}</th><th className="num">{t('Price')}</th></tr></thead><tbody>
      {i.lines.map((l: any, k: number) => <tr key={k}><td className="num">{l.order_number ? `#${l.order_number}` : ''}</td><td className="num">#{l.case_number}</td><td>{l.product}</td><td className="num">{teeth(l.teeth)}</td><td className="num">{egp(l.price)}</td></tr>)}</tbody></table>
      {Number(i.credited) !== 0 && <small className="muted">{t('Total')} {egp(i.total)} · {t('Credit notes')} {egp(i.credited)} · {t('Total after credit notes')} {egp(i.net)}</small>}</td></tr>}</>;
}
/** Inside a lab order that is at the lab on the hub: cancel it there while the lab has not started milling. Later, the clinic is told to call the lab. */
export function CancelAtLab({ row, reload }: { row: any; reload: () => void }) {
  const { t, can } = useApp(), [ask, setAsk] = useState(false), [reason, setReason] = useState(''), [err, setErr] = useState(''), [done, setDone] = useState(false);
  if (!row.hub_case_id || !can('lab.manage')) return null;
  if (done || row.status === 'canceled' || row.hub_stage === 'cancelled') return done ? <div className="banner ok">{t('Cancelled at the lab. The case left the lab board.')} <button type="button" className="btn" onClick={reload}>{t('Close')}</button></div> : null;
  if (['delivered'].includes(row.hub_stage)) return null;
  if (!BEFORE_MILLING.includes(row.hub_stage)) return null;   // from milling on the clinic sends a cancellation request instead (OrderAtLab in LabCancel.tsx)
  const go = async () => { setErr(''); try { await api(`/api/lab-orders/${row.id}/cancel-at-lab`, { method: 'POST', body: { reason } }); setDone(true); } catch (e: any) { setErr(e.message); } };
  return <>{!ask ? <button type="button" className="btn danger" onClick={() => setAsk(true)}>{t('Cancel this order at the lab')}</button>
    : <div className="banner warn">{t('The lab has not started milling yet, so this order can still be cancelled. The lab will see the reason.')}
      <div className="row"><input className="input grow" aria-label={t('Reason of the cancellation')} placeholder={t('Reason of the cancellation')} value={reason} onChange={(e) => setReason(e.target.value)} /><button type="button" className="btn" onClick={() => setAsk(false)}>{t('Keep the order')}</button><button type="button" className="btn danger" disabled={!reason.trim()} onClick={go}>{t('Cancel the order')}</button></div></div>}<Err msg={err} /></>;
}
