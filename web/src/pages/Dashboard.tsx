import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { STATUSES, cairoDay, fmtDate, hm, money, nm, qs, useApp, useLoad } from '../lib';
import { Kpi } from './Analytics';
import { StatusChip, VisitChip } from '../ui/bits';
import { AppointmentModal } from './Calendar';

function Ring({ pct }: { pct: number }) {
  const c = 2 * Math.PI * 15;
  return <svg role="img" aria-label={`${pct}% paid`} width="38" height="38" viewBox="0 0 38 38"><circle cx="19" cy="19" r="15" fill="none" stroke="#E6EAEE" strokeWidth="5" /><circle cx="19" cy="19" r="15" fill="none" stroke="var(--accent)" strokeWidth="5" strokeDasharray={`${(c * pct) / 100} ${c}`} transform="rotate(-90 19 19)" /><text x="19" y="23" textAnchor="middle" fontSize="10" fontWeight="600" fill="var(--ink)">{pct}</text></svg>;
}

export function Dashboard() {
  const { t, lang, branch, lookups, can } = useApp();
  const [date, setDate] = useState(cairoDay()), [doctor, setDoctor] = useState(''), [status, setStatus] = useState(''), [overdue, setOverdue] = useState(false), [unpaid, setUnpaid] = useState(false), [tab, setTab] = useState('Dashboard');
  const [now, setNow] = useState(new Date()), [editing, setEditing] = useState<any>(null);
  useEffect(() => { const i = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(i); }, []);
  const { data, error, reload } = useLoad<any>(`/api/dashboard/today?${qs({ date, branch, doctor, overdue: overdue ? 1 : '', unpaid: unpaid ? 1 : '' })}`);
  const list = (data?.appointments ?? []).filter((a: any) => !status || a.status === status);
  const Row = ({ a, late }: { a: any; late?: boolean }) => (
    <div className="appt">
      <div className="time num"><b>{hm(a.starts_at)}</b> <span className="muted">{hm(a.ends_at)}</span>{late && <div className="muted" style={{ fontSize: 12 }}>{cairoDay(a.starts_at)}</div>}</div>
      <div className="grow">{a.patient_id ? <Link to={`/patients/${a.patient_id}`}><b>{a.patient_name}</b></Link> : <b>{a.note}</b>}<div className="muted" style={{ fontSize: 13 }}>{nm(a, lang, 'doctor_name')} · {nm(a, lang, 'room_name')}</div></div>
      <VisitChip a={a} /><StatusChip status={a.status} />
      {a.medical_alert && <span className="alert med" role="img" aria-label={t('Medical alert')} title={`${t('Medical alert')}: ${a.medical_alert_text}`}>!</span>}
      {a.unpaid && <span className="alert pay num" role="img" aria-label={t('Unpaid balance')} title={t('Unpaid balance')}>{money(a.balance)}</span>}
      {can('appointments.edit') || can('appointments.status') ? <button className="btn small" onClick={() => setEditing(a)}>{t('Edit')}</button> : null}
    </div>
  );
  return (
    <div className="page">
      <div className="row">
        <h1 className="grow">{t('Today at the clinic')} <span className="muted" style={{ fontWeight: 400, fontSize: 15 }}>{fmtDate(`${date}T12:00:00Z`, lang)}</span></h1>
        <input className="input" type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value || cairoDay())} />
        <select className="input" aria-label={t('Doctor')} value={doctor} onChange={(e) => setDoctor(e.target.value)}><option value="">{t('All doctors')}</option>{lookups.doctors.map((d: any) => <option key={d.id} value={d.id}>{nm(d, lang)}</option>)}</select>
        <div className="clock num" aria-label={t('Clock')}>{new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(now)}</div>
      </div>
      <div className="tabs" role="tablist">
        {['Dashboard', 'Payments', 'Inventory', 'Summary'].map((x) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{t(x)}</button>)}
      </div>
      {error && <div className="banner err">{error}</div>}
      {tab !== 'Dashboard' && <DashExtra tab={tab} date={date} />}
      {tab === 'Dashboard' && <div className="split">
        <section className="panel a" aria-label={t('Appointments')}>
          <div className="row" style={{ padding: '10px 12px' }}><h2 className="grow">{t('Appointments')} <span className="muted num" style={{ fontWeight: 400 }}>{data?.appointments.length ?? 0}</span></h2>
            <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} />{t('Show overdue')}</label></div>
          <div className="filterchips" style={{ padding: '0 12px 10px' }}>
            <button aria-pressed={!status} onClick={() => setStatus('')}>{t('All')} <span className="num">{data?.appointments.length ?? 0}</span></button>
            {STATUSES.map((s) => <button key={s} aria-pressed={status === s} onClick={() => setStatus(status === s ? '' : s)}>{t(s)} <span className="num">{data?.counts[s] ?? 0}</span></button>)}
          </div>
          {overdue && data?.overdue.length > 0 && <div style={{ borderTop: '1px solid var(--line)', background: 'var(--danger-soft)' }}><div style={{ padding: '6px 12px', fontWeight: 600 }}>{t('Overdue')} <span className="num">{data.overdue.length}</span></div>{data.overdue.slice(0, 20).map((a: any) => <Row key={a.id} a={a} late />)}</div>}
          <div style={{ borderTop: '1px solid var(--line)' }}>{list.map((a: any) => <Row key={a.id} a={a} />)}{data && !list.length && <div className="appt muted">{t('No appointments')}</div>}</div>
        </section>
        <section className="panel b" aria-label={t('Invoices')}>
          <div className="row" style={{ padding: '10px 12px' }}><h2 className="grow">{t('Invoices')} <span className="muted num" style={{ fontWeight: 400 }}>{data?.invoices.length ?? 0}</span></h2>
            <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={unpaid} onChange={(e) => setUnpaid(e.target.checked)} />{t('Required to pay only')}</label></div>
          {data && !data.canSeeInvoices ? <div className="appt muted">{t('Invoices need the invoices permission')}</div> : <>
            <div className="totals" style={{ borderTop: '1px solid var(--line)' }}><span>{t('Total')} <b className="num">{money(data?.totals.total)}</b></span><span style={{ color: 'var(--ok)' }}>{t('Paid')} <b className="num">{money(data?.totals.paid)}</b></span><span style={{ color: 'var(--danger)' }}>{t('Remaining')} <b className="num">{money(data?.totals.remaining)}</b></span><span className="muted">EGP</span></div>
            <div className="tablewrap"><table className="data"><thead><tr><th scope="col">%</th><th scope="col">{t('Patient')}</th><th scope="col" className="end">{t('Total')}</th><th scope="col" className="end">{t('Paid')}</th><th scope="col" className="end">{t('Remaining')}</th><th scope="col"></th></tr></thead>
              <tbody>{data?.invoices.map((i: any) => { const pct = Number(i.total) ? Math.round((Number(i.paid) / Number(i.total)) * 100) : 0; return (
                <tr key={i.id}><td><Ring pct={pct} /></td><td><Link to={`/patients/${i.patient_id}`}>{i.patient_name}</Link><div className="muted num" style={{ fontSize: 12 }}>#{i.number} · {hm(i.issued_at)}</div></td>
                  <td className="end num">{money(i.total)}</td><td className="end num" style={{ color: 'var(--ok)' }}>{money(i.paid)}</td><td className="end num" style={{ color: Number(i.remaining) > 0 ? 'var(--danger)' : 'var(--muted)', fontWeight: 600 }}>{money(i.remaining)}</td>
                  <td><Link className="btn small" to={`/invoices/${i.id}`}>{t('Print')} · {t('QR')}</Link></td></tr>); })}
                {data && !data.invoices.length && <tr><td colSpan={6} className="muted">{t('No invoices')}</td></tr>}</tbody></table></div>
          </>}
        </section>
      </div>}
      {editing && <AppointmentModal appt={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function DashExtra({ tab, date }: { tab: string; date: string }) {
  const { t, lang, branch } = useApp();
  const { data: d } = useLoad<any>(`/api/dashboard/extra?${qs({ date, branch })}`);
  if (!d) return <div className="muted">{t('Loading')}</div>;
  const none = <div className="banner warn">{t('Missing permission')}</div>;
  if (tab === 'Payments') return !d.payments ? none : (
    <div className="col">
      <div className="cards">{d.payments.by_method.map((m: any) => <Kpi key={m.method} label={t(m.method)} value={money(m.amount)} sub={`${m.n} ${t('payments')} · EGP`} />)}<Kpi label={t('Collected today')} value={money(d.payments.by_method.reduce((s: number, m: any) => s + Number(m.amount), 0))} sub="EGP" tone="var(--ok)" /><Kpi label={t('Expenses paid today')} value={money(d.payments.expenses_paid)} sub="EGP" tone="var(--danger)" /></div>
      <div className="cards">{d.payments.boxes.map((b: any) => <Kpi key={b.id} label={`${nm(b, lang, 'branch')} · ${nm(b, lang)}`} value={money(b.balance)} sub="EGP" />)}</div>
      <div className="panel"><div className="tablewrap"><table className="data"><thead><tr><th>#</th><th>{t('Time')}</th><th>{t('Patient')}</th><th>{t('Method')}</th><th>{t('User')}</th><th className="end">{t('Amount')}</th></tr></thead><tbody>
        {d.payments.list.map((p: any) => <tr key={p.id}><td className="num">{p.number}</td><td className="num">{hm(p.received_at)}</td><td><Link to={`/patients/${p.patient_id}`}>{p.patient}</Link></td><td>{t(p.method)}</td><td>{p.by}</td><td className="end num"><b>{money(p.amount)}</b></td></tr>)}
        {!d.payments.list.length && <tr><td colSpan={6} className="muted">{t('No rows')}</td></tr>}</tbody></table></div></div>
    </div>);
  if (tab === 'Inventory') return !d.inventory ? none : (
    <div className="grid2">
      <div className="panel"><div className="totals"><b>{t('Reorder now')}</b><span className="num">{d.inventory.low.length}</span></div><div className="tablewrap"><table className="data"><tbody>{d.inventory.low.map((i: any) => <tr key={i.id}><td>{nm(i, lang)}</td><td className="end num"><b style={{ color: 'var(--danger)' }}>{Number(i.qty)}</b> / {Number(i.min_qty)} {i.unit}</td></tr>)}{!d.inventory.low.length && <tr><td className="muted">{t('Nothing needs attention now.')}</td></tr>}</tbody></table></div></div>
      <div className="panel"><div className="totals"><b>{t('Used today')}</b></div><div className="tablewrap"><table className="data"><tbody>{d.inventory.used_today.map((i: any) => <tr key={i.name}><td>{nm(i, lang)}</td><td className="end num">{Number(i.qty)} {i.unit}</td></tr>)}{!d.inventory.used_today.length && <tr><td className="muted">{t('No rows')}</td></tr>}</tbody></table></div></div>
    </div>);
  const a = d.summary.appointments, m = d.summary.money;
  return (
    <div className="col"><div className="muted">{t('This month so far')}</div>
      <div className="cards"><Kpi label={t('Appointments')} value={a.total.toLocaleString('en-US')} sub={`${a.completed} ${t('completed')}`} /><Kpi label={t('no_show')} value={a.no_show} sub={`${a.total ? ((a.no_show * 100) / a.total).toFixed(1) : 0}%`} tone="var(--danger)" /><Kpi label={t('canceled')} value={a.canceled} /><Kpi label={t('New patients')} value={d.summary.new_patients} />
        {m && <><Kpi label={t('Invoiced')} value={money(m.invoiced)} sub="EGP" /><Kpi label={t('Collected')} value={money(m.collected)} sub="EGP" tone="var(--ok)" /><Kpi label={t('Expenses')} value={money(m.expenses)} sub="EGP" tone="var(--danger)" /><Kpi label={t('Owed by patients')} value={money(m.owed_by_patients)} sub="EGP" tone="var(--danger)" /></>}</div>
    </div>);
}
