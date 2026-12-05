import { EtaButton } from './Hub2';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { api, cairoDay, fmtDateTime, money, nm, useApp, useLoad } from '../lib';
import { Col, DataList } from '../ui/DataList';
import { Err, Field, Modal } from '../ui/bits';
import { ApprovalsTab, ExpensesTab, TreasuryTab } from './Money2';
import { ClinicLabInvoices } from './LabBilling';
import { useRows } from '../ui/Crud';

const METHODS = ['cash', 'card', 'bank_transfer', 'wallet', 'insurance'];
export const PayChip = ({ status }: { status: string }) => { const { t } = useApp(); return <span className={`chip ${status === 'paid' ? 'green' : status === 'part_paid' ? 'amber' : 'red'}`}>{t(status)}</span>; };
export function Qr({ text, size = 120 }: { text: string; size?: number }) { const [src, setSrc] = useState(''); useEffect(() => { QRCode.toDataURL(text, { margin: 1, width: size * 2 }).then(setSrc); }, [text]); return src ? <img src={src} width={size} height={size} alt="QR" /> : null; }

export function InvoiceModal({ patientId, ops, onClose, onDone }: { patientId: string; ops: any[]; onClose: () => void; onDone: (id: string) => void }) {
  const { t, lang, can } = useApp();
  const [picked, setPicked] = useState<string[]>(ops.map((o) => o.id)), [discount, setDiscount] = useState(0), [share, setShare] = useState(0), [err, setErr] = useState(''), [approval, setApproval] = useState('');
  const approvals = useRows(can('insurance.view') ? 'insurance-approvals' : null, { f_patient: patientId, f_usable: 'true' });
  const sum = ops.filter((o) => picked.includes(o.id)).reduce((s, o) => s + Number(o.net), 0), total = sum - discount;
  const save = async () => { try { const r = await api('/api/invoices', { method: 'POST', body: { patient_id: patientId, operation_ids: picked, discount, insurance_share: share, approval_id: approval || undefined } }); onDone(r.id); } catch (e: any) { setErr(e.message); } };
  return (
    <Modal wide title={t('Create invoice')} onClose={onClose}>
      <div className="tablewrap"><table className="data"><tbody>{ops.map((o) => <tr key={o.id}><td><input type="checkbox" aria-label={o.procedure} checked={picked.includes(o.id)} onChange={() => setPicked(picked.includes(o.id) ? picked.filter((x) => x !== o.id) : [...picked, o.id])} /></td><td className="num">{o.tooth ?? '·'}</td><td>{nm(o, lang, 'procedure')}</td><td className="end num">{money(o.net)}</td></tr>)}</tbody></table></div>
      <div className="grid3">
        <Field label={t('Invoice discount')}><input className="input num" type="number" min={0} value={discount} onChange={(e) => setDiscount(Number(e.target.value) || 0)} /></Field>
        <Field label={t('Insurance share')}><input className="input num" type="number" min={0} value={share} onChange={(e) => setShare(Number(e.target.value) || 0)} /></Field>
        <div className="field">{t('Total')}<b className="num" style={{ fontSize: 22, color: 'var(--ink)' }}>{money(total)} EGP</b><span>{t('Patient share')} <b className="num">{money(total - share)}</b></span></div>
      </div>
      {approvals.length > 0 && <Field label={t('Use an insurance approval')}><select className="input" value={approval} onChange={(e) => { setApproval(e.target.value); const a = approvals.find((x) => x.id === e.target.value); setShare(a ? Math.min(Number(a.approved), total) : 0); }}><option value="">·</option>{approvals.map((a) => <option key={a.id} value={a.id}>#{a.number} · {a.company} · {a.approval_no} · {money(a.approved)} EGP</option>)}</select></Field>}
      <div className="banner warn">{t('An issued invoice cannot be edited. Corrections are made with a credit note.')}</div>
      <Err msg={err} />
      <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={!picked.length} onClick={save}>{t('Issue invoice')}</button></div>
    </Modal>
  );
}

export function PaymentModal({ patientId, invoice, suggest, onClose, onDone }: { patientId: string; invoice?: any; suggest?: number; onClose: () => void; onDone: () => void }) {
  const { t } = useApp();
  const [amount, setAmount] = useState<number>(Number(invoice?.remaining ?? suggest ?? 0)), [method, setMethod] = useState('cash'), [note, setNote] = useState(''), [err, setErr] = useState('');
  const save = async () => { try { await api('/api/payments', { method: 'POST', body: { patient_id: patientId, amount, method, note, invoice_id: invoice?.id } }); onDone(); } catch (e: any) { setErr(e.message); } };
  return (
    <Modal title={invoice ? `${t('Record payment')} · #${invoice.number}` : t('Record payment')} onClose={onClose}>
      <div className="grid2"><Field label={`${t('Amount')} (EGP)`}><input className="input num" type="number" min={1} autoFocus value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label={t('Method')}><select className="input" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m} value={m}>{t(m)}</option>)}</select></Field></div>
      <Field label={t('Note')}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {invoice && amount > Number(invoice.remaining) && <div className="banner warn">{t('The extra amount is kept as credit for the next invoice.')}</div>}
      <Err msg={err} />
      <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={!(amount > 0)} onClick={save}>{t('Save')}</button></div>
    </Modal>
  );
}

/** Patient file tabs: Operations, Invoices, Payments. */
export function PatientMoney({ patientId, tab, reloadKey, onChange }: { patientId: string; tab: 'Operations' | 'Invoices' | 'Payments'; reloadKey: number; onChange: () => void }) {
  const { t, lang, can } = useApp();
  const nav = useNavigate();
  const m = useLoad<any>(`/api/patients/${patientId}/money`, [reloadKey]), chart = useLoad<any>(tab === 'Operations' ? `/api/patients/${patientId}/chart` : null, [reloadKey]);
  const [paying, setPaying] = useState<any>(null), [err, setErr] = useState('');
  const done = () => { setPaying(null); m.reload(); onChange(); };
  if (!m.data) return <div className="muted">{t('Loading')}</div>;
  return (
    <div className="panel">
      <Err msg={err} />
      {m.data.balance != null && <div className="totals"><span style={{ color: 'var(--ok)' }}>{t('Total payments')} <b className="num">{money(m.data.total_paid)}</b></span><span style={{ color: 'var(--danger)' }}>{t('Balance')} <b className="num">{money(m.data.balance)}</b></span>{Number(m.data.credit) > 0 && <span>{t('Credit')} <b className="num">{money(m.data.credit)}</b></span>}<span className="muted">EGP</span><span className="grow" />
        {can('payments.create') && <button className="btn primary" onClick={() => setPaying({ suggest: Number(m.data.balance) })}>+ {t('Record payment')}</button>}</div>}
      <div className="tablewrap">
        {tab === 'Operations' && <table className="data"><thead><tr><th>{t('Day')}</th><th>{t('Tooth')}</th><th>{t('Procedure')}</th><th>{t('Doctor')}</th><th>{t('Status')}</th><th className="end">{t('Total')}</th><th>{t('Invoice')}</th><th>{t('Diagnosis code')}</th></tr></thead>
          <tbody>{chart.data?.operations.map((o: any) => { const inv = m.data.invoices.find((i: any) => i.id === o.invoice_id); return <tr key={o.id}><td className="num">{cairoDay(o.completed_at ?? o.created_at)}</td><td className="num"><b>{o.tooth ?? '·'}</b> {o.surfaces.join('')}</td><td>{nm(o, lang, 'procedure')}</td><td>{nm(o, lang, 'doctor')}</td><td><span className="chip">{t(o.status)}</span></td><td className="end num">{money(o.net)}</td>
            <td>{inv ? <><Link to={`/invoices/${inv.id}`} className="num">#{inv.number}</Link> <PayChip status={inv.status} /></> : ''}</td><td className="num">{o.diagnosis_code ?? ''}</td></tr>; })}</tbody></table>}
        {tab === 'Invoices' && <table className="data"><thead><tr><th>#</th><th>{t('Day')}</th><th className="end">{t('Total')}</th><th className="end">{t('Credit notes')}</th><th className="end">{t('Paid')}</th><th className="end">{t('Remaining')}</th><th>{t('Status')}</th><th></th></tr></thead>
          <tbody>{m.data.invoices.map((i: any) => <tr key={i.id} className="click" onClick={() => nav(`/invoices/${i.id}`)}><td className="num"><b>{i.number}</b></td><td className="num">{cairoDay(i.issued_at)}</td><td className="end num">{money(i.total)}</td><td className="end num">{money(i.credited)}</td><td className="end num" style={{ color: 'var(--ok)' }}>{money(i.paid)}</td><td className="end num" style={{ color: Number(i.remaining) > 0 ? 'var(--danger)' : undefined, fontWeight: 600 }}>{money(i.remaining)}</td><td><PayChip status={i.status} /></td>
            <td>{can('payments.create') && Number(i.remaining) > 0 && <button className="btn small" onClick={(e) => { e.stopPropagation(); setPaying({ invoice: i }); }}>{t('Record payment')}</button>}</td></tr>)}
            {!m.data.invoices.length && <tr><td colSpan={8} className="muted">{t('No invoices')}</td></tr>}</tbody></table>}
        {tab === 'Payments' && <table className="data"><thead><tr><th>#</th><th>{t('When')}</th><th className="end">{t('Amount')}</th><th>{t('Method')}</th><th>{t('User')}</th><th>{t('Note')}</th><th className="end">{t('Credit')}</th><th></th></tr></thead>
          <tbody>{m.data.payments.map((p: any) => <tr key={p.id}><td className="num"><b>{p.number}</b></td><td className="num">{fmtDateTime(p.received_at)}</td><td className="end num">{money(p.amount)}</td><td>{t(p.method)}</td><td>{p.received_by}</td><td>{p.note}</td><td className="end num">{Number(p.unused) > 0 ? money(p.unused) : ''}</td>
            <td>{can('payments.delete') && <button className="btn ghost small danger" onClick={async () => { try { await api(`/api/payments/${p.id}`, { method: 'DELETE' }); done(); } catch (e: any) { setErr(e.message); } }}>{t('Delete')}</button>}</td></tr>)}
            {!m.data.payments.length && <tr><td colSpan={8} className="muted">{t('No rows')}</td></tr>}</tbody></table>}
      </div>
      {paying && <PaymentModal patientId={patientId} invoice={paying.invoice} suggest={paying.suggest} onClose={() => setPaying(null)} onDone={done} />}
    </div>
  );
}

export function FinancePage() {
  const { t, lang, branch, lookups, can } = useApp();
  const nav = useNavigate();
  const tabs = [['Invoices', 'invoices.view'], ['Payments', 'payments.view'], ['Expenses', 'expenses.view'], ['Lab invoices', 'expenses.view'], ['Income', 'treasury.view'], ['Treasury', 'treasury.view'], ['Insurance approvals', 'insurance.view']].filter(([, p]) => can(p));
  const [tab, setTab] = useState(tabs[0]?.[0] ?? '');
  const patient = (r: any) => <Link to={`/patients/${r.patient_id}`} onClick={(e) => e.stopPropagation()}>{r.patient}</Link>;
  const invCols: Col[] = [{ key: 'number', label: '#', end: true }, { key: 'issued_at', label: t('Day'), render: (r) => <span className="num">{cairoDay(r.issued_at)}</span> }, { key: 'patient', label: t('Patient'), render: patient }, { key: 'file_no', label: t('File no.'), end: true },
    { key: 'total', label: t('Total'), end: true, render: (r) => money(r.total) }, { key: 'credited', label: t('Credit notes'), end: true, hidden: true, render: (r) => money(r.credited) }, { key: 'paid', label: t('Paid'), end: true, render: (r) => <span style={{ color: 'var(--ok)' }}>{money(r.paid)}</span> },
    { key: 'remaining', label: t('Remaining'), end: true, render: (r) => <b style={{ color: Number(r.remaining) > 0 ? 'var(--danger)' : 'var(--muted)' }}>{money(r.remaining)}</b> }, { key: 'status', label: t('Status'), render: (r) => <PayChip status={r.status} /> },
    { key: 'doctor', label: t('Doctor'), render: (r) => nm(r, lang, 'doctor') }, { key: 'branch', label: t('Branch'), render: (r) => nm(r, lang, 'branch') }, { key: 'insurance_company', label: t('Insurance') }];
  const payCols: Col[] = [{ key: 'number', label: '#', end: true }, { key: 'received_at', label: t('When'), render: (r) => <span className="num">{fmtDateTime(r.received_at)}</span> }, { key: 'patient', label: t('Patient'), render: patient }, { key: 'file_no', label: t('File no.'), end: true },
    { key: 'amount', label: t('Amount'), end: true, render: (r) => <b>{money(r.amount)}</b> }, { key: 'method', label: t('Method'), render: (r) => t(r.method) }, { key: 'received_by', label: t('User') }, { key: 'branch', label: t('Branch'), render: (r) => nm(r, lang, 'branch') }, { key: 'note', label: t('Note') }];
  return (
    <div className="page">
      <h1>{t('Finances')}</h1>
      <div className="tabs" role="tablist">{tabs.map(([x]) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{t(x)}</button>)}</div>
      {tab === 'Invoices' && <DataList id="invoices" endpoint="/api/invoices" columns={invCols} extra={{ branch }} onRow={(r) => nav(`/invoices/${r.id}`)} exportUrl={can('invoices.export') ? '/api/invoices/export.csv' : undefined}
        filters={[{ name: 'status', label: t('Status'), options: ['paid', 'part_paid', 'unpaid'].map((s) => ({ value: s, label: t(s) })) }, { name: 'doctor', label: t('Doctor'), options: lookups.doctors.map((d: any) => ({ value: d.id, label: nm(d, lang) })) }, { name: 'insurance_company', label: t('Insurance'), options: ['Nile Care', 'Delta Health', 'Pyramid Assurance'].map((x) => ({ value: x, label: x })) }]}
        totals={(x, n) => <><span>{t('Invoices')} <b className="num">{n.toLocaleString('en-US')}</b></span><span>{t('Total')} <b className="num">{money(x.total)}</b></span><span style={{ color: 'var(--ok)' }}>{t('Paid')} <b className="num">{money(x.paid)}</b></span><span style={{ color: 'var(--danger)' }}>{t('Remaining')} <b className="num">{money(x.remaining)}</b></span><span className="muted">EGP</span></>} />}
      {tab === 'Expenses' && <ExpensesTab />}{tab === 'Lab invoices' && <ClinicLabInvoices />}{tab === 'Income' && <TreasuryTab incomeOnly />}{tab === 'Treasury' && <TreasuryTab />}{tab === 'Insurance approvals' && <ApprovalsTab />}
      {tab === 'Payments' && <DataList id="payments" endpoint="/api/payments" columns={payCols} extra={{ branch }} exportUrl={can('invoices.export') ? '/api/payments/export.csv' : undefined}
        filters={[{ name: 'method', label: t('Method'), options: METHODS.map((s) => ({ value: s, label: t(s) })) }, { name: 'received_by', label: t('User'), options: lookups.staff.map((s: any) => ({ value: s.id, label: s.name })) }]}
        totals={(x, n) => <><span>{t('Payments')} <b className="num">{n.toLocaleString('en-US')}</b></span><span>{t('Total')} <b className="num">{money(x.amount)}</b></span><span>{t('cash')} <b className="num">{money(x.cash)}</b></span><span>{t('card')} <b className="num">{money(x.card)}</b></span><span className="muted">EGP</span></>} />}
    </div>
  );
}

export function InvoicePage() {
  const { id } = useParams();
  const { t, lang, can } = useApp();
  const { data: i, error, reload } = useLoad<any>(`/api/invoices/${id}`);
  const [paying, setPaying] = useState(false), [credit, setCredit] = useState<any>(null), [err, setErr] = useState('');
  if (error) return <div className="page"><Err msg={error} /></div>;
  if (!i) return <div className="page muted">{t('Loading')}</div>;
  const saveCredit = async () => { try { await api(`/api/invoices/${id}/credit-notes`, { method: 'POST', body: credit }); setCredit(null); setErr(''); reload(); } catch (e: any) { setErr(e.message); } };
  return (
    <div className="page">
      <div className="row noprint"><Link to={`/patients/${i.patient_id}`} className="btn">{t('Open file')}</Link><span className="grow" />
        {can('payments.create') && Number(i.remaining) > 0 && <button className="btn primary" onClick={() => setPaying(true)}>+ {t('Record payment')}</button>}
        {can('invoices.credit') && Number(i.remaining) > 0 && <button className="btn" onClick={() => setCredit({ amount: 0, reason: '' })}>{t('Credit note')}</button>}
        {id && <EtaButton invoiceId={id} />}<button className="btn" onClick={() => window.print()}>{t('Print')}</button></div>
      <div className="panel pad col invoice" style={{ maxWidth: 860, width: '100%', margin: '0 auto', gap: 16 }}>
        <div className="row" style={{ alignItems: 'flex-start' }}><div className="grow"><h1>{nm({ name: i.org_name, name_ar: i.org_name_ar }, lang)}</h1><div className="muted">{nm(i, lang, 'branch')}{i.org_settings?.phone ? ` · ${i.org_settings.phone}` : ''}</div>{(i.org_settings?.address || i.org_settings?.tax_number) && <div className="muted" style={{ fontSize: 12 }}>{(lang === 'ar' && i.org_settings.address_ar) || i.org_settings.address}{i.org_settings.tax_number ? ` · ${t('Tax registration number')} ${i.org_settings.tax_number}` : ''}</div>}<h2 style={{ marginTop: 14 }}>{t('Invoice')} <span className="num">#{i.number}</span> <PayChip status={i.status} /></h2><div className="muted num">{fmtDateTime(i.issued_at)}</div></div><Qr text={`${location.origin}/invoices/${i.id}`} /></div>
        <div className="kv"><div><span>{t('Patient')}</span><b>{i.patient}</b></div><div><span>{t('File no.')}</span><b className="num">{i.file_no}</b></div><div><span>{t('Phone')}</span><b className="num">{i.phone}</b></div><div><span>{t('Doctor')}</span><b>{nm(i, lang, 'doctor')}</b></div>{i.insurance_company && <div><span>{t('Insurance')}</span><b>{i.insurance_company}</b></div>}</div>
        <div className="tablewrap"><table className="data"><thead><tr><th>{t('Tooth')}</th><th>{t('Procedure')}</th><th className="end">{t('Price')}</th><th className="end">{t('Discount')}</th><th className="end">{t('Total')}</th></tr></thead>
          <tbody>{i.lines.map((l: any) => <tr key={l.id}><td className="num">{l.tooth ?? '·'}</td><td>{(lang === 'ar' && l.description_ar) || l.description}</td><td className="end num">{money(l.unit_price)}</td><td className="end num">{money(l.discount)}</td><td className="end num">{money(l.total)}</td></tr>)}</tbody></table></div>
        <div className="sums">{Number(i.discount) > 0 && <div><span>{t('Invoice discount')}</span><b className="num">{money(i.discount)}</b></div>}<div><span>{t('Total')}</span><b className="num">{money(i.total)}</b></div>{Number(i.insurance_share) > 0 && <div><span>{t('Insurance share')}</span><b className="num">{money(i.insurance_share)}</b></div>}
          {Number(i.credited) > 0 && <div><span>{t('Credit notes')}</span><b className="num">{money(i.credited)}</b></div>}<div style={{ color: 'var(--ok)' }}><span>{t('Paid')}</span><b className="num">{money(i.paid)}</b></div><div style={{ color: Number(i.remaining) > 0 ? 'var(--danger)' : undefined, fontSize: 18 }}><span>{t('Remaining')}</span><b className="num">{money(i.remaining)} EGP</b></div></div>
        {i.payments.length > 0 && <div><h3>{t('Payments')}</h3>{i.payments.map((p: any) => <div key={p.id} className="row"><span className="num">#{p.number}</span><span className="num muted">{fmtDateTime(p.received_at)}</span><span>{t(p.method)}</span><span className="grow" /><b className="num">{money(p.amount)}</b></div>)}</div>}
        {i.credit_notes.length > 0 && <div><h3>{t('Credit notes')}</h3>{i.credit_notes.map((c: any) => <div key={c.id} className="row"><span className="num muted">{fmtDateTime(c.created_at)}</span><span className="grow">{c.reason} · {c.by}</span><b className="num">{money(c.amount)}</b></div>)}</div>}
        {((lang === 'ar' && i.org_settings?.invoice_footer_ar) || i.org_settings?.invoice_footer) && <div style={{ fontSize: 13 }}>{(lang === 'ar' && i.org_settings.invoice_footer_ar) || i.org_settings.invoice_footer}</div>}
        <div className="muted" style={{ fontSize: 12 }}>{t('Fake sample data. No real patient appears here.')}</div>
      </div>
      {paying && <PaymentModal patientId={i.patient_id} invoice={i} onClose={() => setPaying(false)} onDone={() => { setPaying(false); reload(); }} />}
      {credit && <Modal title={t('Credit note')} onClose={() => setCredit(null)}>
        <Field label={`${t('Amount')} (EGP)`}><input className="input num" type="number" min={1} max={Number(i.remaining)} value={credit.amount} onChange={(e) => setCredit({ ...credit, amount: Number(e.target.value) })} /></Field>
        <Field label={t('Reason')}><input className="input" value={credit.reason} onChange={(e) => setCredit({ ...credit, reason: e.target.value })} /></Field>
        <Err msg={err} /><div className="row"><span className="grow" /><button className="btn" onClick={() => setCredit(null)}>{t('Cancel')}</button><button className="btn primary" disabled={!(credit.amount > 0) || !credit.reason.trim()} onClick={saveCredit}>{t('Save')}</button></div>
      </Modal>}
    </div>
  );
}
