import { ReactNode, useState } from 'react';
import { addDays, api, cairoDay, fmtDateTime, money, nm, useApp, useLoad } from '../lib';
import { Crud, FieldDef, opts } from '../ui/Crud';
import { Err } from '../ui/bits';
import { tabsFor, useOrgRules } from '../orgtypes';

const n = (v: any) => Number(v) || 0, fmt = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e4 ? `${Math.round(v / 1e3)}K` : Math.round(v).toLocaleString('en-US'));
/** Charts drawn by this project in plain SVG. No chart library. */
export function Bars({ rows, color = '#0F766E', label }: { rows: { label: string; value: any }[]; color?: string; label?: (r: any) => string }) {
  const max = Math.max(1, ...rows.map((r) => n(r.value)));
  return <div className="hbars">{rows.map((r, i) => <div key={i} className="hbar"><span className="hl" title={label ? label(r) : r.label}>{label ? label(r) : r.label}</span><span className="ht"><i style={{ width: `${(n(r.value) * 100) / max}%`, background: color }} /></span><b className="num">{fmt(n(r.value))}</b></div>)}{!rows.length && <span className="muted">·</span>}</div>;
}
export function Columns({ series, labels, wide }: { series: { name: string; color: string; values: number[] }[]; labels: string[]; wide?: boolean }) {
  const W = wide ? 1320 : 640, H = wide ? 240 : 200, L = 44, B = 22, max = Math.max(1, ...series.flatMap((s) => s.values)), gw = (W - L - 8) / Math.max(1, labels.length), bw = Math.max(3, (gw - 6) / series.length);
  return <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" style={{ direction: 'ltr' }}>
    {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={L} x2={W - 4} y1={H - B - f * (H - B - 12)} y2={H - B - f * (H - B - 12)} stroke="#E6EAEE" /><text x={L - 6} y={H - B - f * (H - B - 12) + 4} textAnchor="end" fontSize="10" fill="#6B7785">{fmt(max * f)}</text></g>)}
    {labels.map((l, i) => <g key={l}>{series.map((s, k) => { const h = (n(s.values[i]) / max) * (H - B - 12); return <rect key={k} x={L + i * gw + 3 + k * bw} y={H - B - h} width={bw - 1} height={h} rx="2" fill={s.color}><title>{`${s.name} ${l}: ${n(s.values[i]).toLocaleString('en-US')}`}</title></rect>; })}<text x={L + i * gw + gw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill="#6B7785">{l.slice(2)}</text></g>)}
  </svg>;
}
const Card = ({ title, children, wide, legend }: { title: string; children: ReactNode; wide?: boolean; legend?: [string, string][] }) => <div className="panel pad col" style={wide ? { gridColumn: '1 / -1' } : undefined}><div className="row"><h3 className="grow">{title}</h3>{legend?.map(([l, c]) => <span key={l} className="legend"><i style={{ background: c }} />{l}</span>)}</div>{children}</div>;
export const Kpi = ({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) => <div className="card"><div className="muted">{label}</div><div className="big num" style={{ color: tone }}>{value}</div>{sub && <div className="muted" style={{ fontSize: 12 }}>{sub}</div>}</div>;

export function AnalyticsPage() {
  // a lab keeps no patients, so it gets only the hub numbers; the list on the server (core/orgtypes.ts) decides
  const { t, lang, branch, me } = useApp(), rules = useOrgRules(me.org?.id), clinicOk = tabsFor(rules, 'analytics', ['clinic']).length > 0, [tab0, setTab] = useState<'clinic' | 'hub'>('clinic'), tab = clinicOk ? tab0 : 'hub', hub = useLoad<any>(rules && tab === 'hub' ? '/api/analytics/hub' : null);
  const today = cairoDay(), [from, setFrom] = useState(`${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}-01`), [to, setTo] = useState(today);
  const { data: d, error } = useLoad<any>(clinicOk ? `/api/analytics?from=${from}&to=${to}&branch=${branch}` : null, [clinicOk]);
  const L = (r: any) => (lang === 'ar' && r.label_ar) || t(r.label), sum = (rows: any[] = []) => rows.reduce((s, r) => s + n(r.value), 0), by = (rows: any[] = [], months: string[]) => months.map((m) => n(rows.find((r) => r.label === m)?.value));
  if (error) return <div className="page"><Err msg={error} /></div>;
  const months: string[] = d ? [...new Set<string>([...(d.revenue_by_month ?? []), ...(d.appointments_by_month ?? [])].map((r: any) => r.label))].sort() : [];
  const appts = sum(d?.appointments_by_status), noShow = n(d?.appointments_by_status?.find((r: any) => r.label === 'no_show')?.value), won = n(d?.leads_by_stage?.find((r: any) => r.label === 'won')?.value), lost = n(d?.leads_by_stage?.find((r: any) => r.label === 'lost')?.value);
  const preset = (days: number) => { setFrom(addDays(today, -days)); setTo(today); };
  return (
    <div className="page">
      <div className="row"><h1 className="grow">{t('Analytics')}</h1><div className="filterchips">{[[30, '30 days'], [90, '90 days'], [365, '12 months']].map(([k, l]) => <button key={k} onClick={() => preset(k as number)}>{t(l as string)}</button>)}</div>
        <label className="row muted" style={{ gap: 4 }}>{t('From')}<input className="input num" type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label><label className="row muted" style={{ gap: 4 }}>{t('To')}<input className="input num" type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></label><button className="btn noprint" onClick={() => window.print()}>{t('Print')}</button></div>
      <div className="tabs" role="tablist">{clinicOk && <button role="tab" aria-selected={tab === 'clinic'} onClick={() => setTab('clinic')}>{t('Clinic')}</button>}<button role="tab" data-act="analytics-hub" aria-selected={tab === 'hub'} onClick={() => setTab('hub')}>{t('Hub')}</button></div>
      {tab === 'hub' && (!hub.data ? <div className="muted">{hub.error ? t(hub.error) : t('Loading')}</div> : (() => { const h = hub.data, pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0), presented = h.plans.reduce((s: number, r: any) => s + r.presented, 0), accepted = h.plans.reduce((s: number, r: any) => s + r.accepted, 0), aiTotal = h.ai.reduce((s: number, r: any) => s + r.accepted + r.rejected, 0), aiAcc = h.ai.reduce((s: number, r: any) => s + r.accepted, 0); return <>
        <div className="cards"><Kpi label={t('Treatment plans accepted')} value={`${pct(accepted, presented)}%`} sub={`${accepted} / ${presented}`} /><Kpi label={t('AI suggestions accepted')} value={`${pct(aiAcc, aiTotal)}%`} sub={`${aiAcc} / ${aiTotal} ${t('reviewed')}`} />
          <Kpi label={t('Lab cases delivered on time')} value={`${pct(h.lab.on_time, h.lab.delivered)}%`} sub={`${h.lab.on_time} / ${h.lab.delivered}`} /><Kpi label={t('Lab remake rate')} value={`${pct(h.lab.remakes, h.lab.cases)}%`} sub={`${h.lab.remakes} / ${h.lab.cases}`} />
          <Kpi label={t('Radiology: hours to a signed report')} value={h.radiology.avg_hours_to_report ?? '·'} sub={`${h.radiology.waiting_report} ${t('waiting for a report')}`} /><Kpi label={t('Faculty requirements completed')} value={`${pct(h.faculty.done, h.faculty.required)}%`} sub={`${h.faculty.done} / ${h.faculty.required}`} />
          <Kpi label={t('Patient portal')} value={h.portal.opens} sub={`${h.portal.links} ${t('links')} · ${h.portal.requests} ${t('requests')}`} /></div>
        <div className="grid2"><Card title={t('Plans accepted per doctor')}><Bars rows={h.plans.map((r: any) => ({ label: `${r.doctor} (${r.accepted} / ${r.presented})`, value: r.accepted }))} /></Card>
          <Card title={t('Imaging in the last 30 days, by picture type')}><Bars rows={h.imaging.map((r: any) => ({ label: t(r.kind), value: r.studies }))} color="#2563EB" /></Card>
          <Card title={t('AI suggestions per engine and dentist')} wide><table className="mini"><thead><tr><th>{t('Engine')}</th><th>{t('Dentist')}</th><th>{t('Suggestions')}</th><th>{t('Accepted')}</th><th>{t('Rejected')}</th></tr></thead><tbody>{h.ai.map((r: any, i: number) => <tr key={i}><td dir="ltr">{r.engine}</td><td>{r.doctor === 'Not reviewed' ? t('Not reviewed') : r.doctor}</td><td className="num">{r.total}</td><td className="num">{r.accepted}</td><td className="num">{r.rejected}</td></tr>)}{!h.ai.length && <tr><td colSpan={5}>{t('No suggestions yet')}</td></tr>}</tbody></table></Card></div></>; })())}
      {tab === 'clinic' && (!d ? <div className="muted">{t('Loading')}</div> : <>
        <div className="cards">
          {d.canSeeMoney && <><Kpi label={t('Invoiced')} value={money(sum(d.revenue_by_month))} sub="EGP" /><Kpi label={t('Collected')} value={money(sum(d.collected_by_month))} sub="EGP" tone="var(--ok)" /><Kpi label={t('Expenses')} value={money(sum(d.expenses_by_month))} sub="EGP" tone="var(--danger)" /><Kpi label={t('Collected minus expenses')} value={money(sum(d.collected_by_month) - sum(d.expenses_by_month))} sub="EGP" /><Kpi label={t('Owed by patients')} value={money(sum(d.receivables_age))} sub="EGP" tone="var(--danger)" /></>}
          <Kpi label={t('Appointments')} value={appts.toLocaleString('en-US')} sub={`${t('No show rate')} ${appts ? ((noShow * 100) / appts).toFixed(1) : 0}%`} /><Kpi label={t('New patients')} value={sum(d.new_patients_by_month).toLocaleString('en-US')} />
          {d.leads_by_stage && <Kpi label={t('Leads')} value={sum(d.leads_by_stage).toLocaleString('en-US')} sub={`${t('Won rate')} ${won + lost ? Math.round((won * 100) / (won + lost)) : 0}%`} />}{d.lab_turnaround_days != null && <Kpi label={t('Lab turnaround')} value={d.lab_turnaround_days} sub={t('days')} />}
        </div>
        <div className="grid2 charts">
          {d.canSeeMoney && <Card wide title={t('Money by month')} legend={[[t('Invoiced'), '#0F766E'], [t('Collected'), '#1D4ED8'], [t('Expenses'), '#B42318']]}><Columns wide labels={months} series={[{ name: t('Invoiced'), color: '#0F766E', values: by(d.revenue_by_month, months) }, { name: t('Collected'), color: '#1D4ED8', values: by(d.collected_by_month, months) }, { name: t('Expenses'), color: '#B42318', values: by(d.expenses_by_month, months) }]} /></Card>}
          <Card title={t('Appointments by month')} legend={[[t('Appointments'), '#0F766E'], [t('no_show'), '#B42318']]}><Columns labels={months} series={[{ name: t('Appointments'), color: '#0F766E', values: by(d.appointments_by_month, months) }, { name: t('no_show'), color: '#B42318', values: months.map((m) => n(d.appointments_by_month.find((r: any) => r.label === m)?.no_show)) }]} /></Card>
          <Card title={t('New patients by month')}><Columns labels={months} series={[{ name: t('New patients'), color: '#1D4ED8', values: by(d.new_patients_by_month, months) }]} /></Card>
          {d.canSeeMoney && <><Card title={t('Revenue by doctor')}><Bars rows={d.revenue_by_doctor} label={L} /></Card><Card title={t('Revenue by treatment type')}><Bars rows={d.revenue_by_category} label={L} /></Card><Card title={t('Revenue by branch')}><Bars rows={d.revenue_by_branch} label={L} /></Card>
            <Card title={t('Payments by method')}><Bars rows={d.payments_by_method} label={L} color="#1D4ED8" /></Card><Card title={t('Expenses by category')}><Bars rows={d.expenses_by_category} label={L} color="#B42318" /></Card><Card title={t('Unpaid invoices by age')}><Bars rows={d.receivables_age} label={L} color="#B26A00" /></Card></>}
          <Card title={t('Top procedures')}><Bars rows={d.top_procedures} label={L} /></Card><Card title={t('Appointments by status')}><Bars rows={d.appointments_by_status} label={L} /></Card><Card title={t('Where new patients come from')}><Bars rows={d.patients_by_referral} label={L} color="#6D28D9" /></Card>
          {d.leads_by_stage && <><Card title={t('Leads by stage')}><Bars rows={['new', 'contacted', 'interested', 'booked', 'won', 'lost'].map((s) => ({ label: s, value: d.leads_by_stage.find((r: any) => r.label === s)?.value ?? 0 }))} label={L} color="#6D28D9" /></Card>
            <Card title={t('Leads by source, and how many became patients')}><div className="hbars">{d.leads_by_source.map((r: any) => <div key={r.label} className="hbar"><span className="hl">{t(r.label)}</span><span className="ht"><i style={{ width: `${(n(r.value) * 100) / Math.max(1, ...d.leads_by_source.map((x: any) => n(x.value)))}%`, background: '#C9B8F0' }} /><i style={{ width: `${(n(r.won) * 100) / Math.max(1, ...d.leads_by_source.map((x: any) => n(x.value)))}%`, background: '#14532D', position: 'absolute', insetInlineStart: 0, top: 0 }} /></span><b className="num">{r.won}/{r.value}</b></div>)}</div></Card></>}
          {d.lab_by_status && <Card title={t('Lab orders by status')}><Bars rows={d.lab_by_status} label={L} color="#B26A00" /></Card>}
        </div>
      </>)}
    </div>
  );
}

// ---------- top bar panels: tasks, alerts, attendance clock
export function TasksPanel({ onClose }: { onClose: () => void }) {
  const { t, lookups, can, me } = useApp();
  const fields: FieldDef[] = [{ n: 'title', label: t('Task'), req: true, full: true }, { n: 'assignee_id', label: t('Assigned to'), type: 'select', options: lookups.staff.map((s: any) => ({ value: s.id, label: s.name })) }, { n: 'due_on', label: t('Due date'), type: 'date' }, { n: 'priority', label: t('Priority'), type: 'select', options: opts(['low', 'normal', 'high'], t) }, { n: 'status', label: t('Status'), type: 'select', options: opts(['open', 'done'], t) }, { n: 'note', label: t('Note'), type: 'textarea' }];
  const [key, setKey] = useState(0);
  const done = async (r: any) => { await api(`/api/r/tasks/${r.id}`, { method: 'PATCH', body: { status: r.status === 'done' ? 'open' : 'done' } }); setKey(key + 1); };
  return <div className="drawer" role="dialog" aria-label={t('Tasks')}><div className="row"><h2 className="grow">{t('Tasks')}</h2><button className="btn" onClick={onClose}>{t('Close')}</button></div>
    <Crud id="tasks" res="tasks" noun="Task" fields={fields} manage={can('tasks.manage')} del={can('tasks.manage')} defaults={{ assignee_id: me.user.id, priority: 'normal', status: 'open', due_on: cairoDay() }} extra={{ f_status: 'open' }} reloadKey={key} dateRange={false}
      columns={[{ key: 'status', label: '', sortable: false, render: (r) => <input type="checkbox" aria-label={t('done')} checked={r.status === 'done'} onClick={(e) => e.stopPropagation()} onChange={() => done(r)} /> }, { key: 'title', label: t('Task'), render: (r) => <b style={{ whiteSpace: 'normal' }}>{r.title}</b> }, { key: 'assignee', label: t('Assigned to') },
        { key: 'due_on', label: t('Due date'), render: (r) => r.due_on ? <span className="num" style={r.overdue ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>{cairoDay(r.due_on)}</span> : '' }, { key: 'priority', label: t('Priority'), render: (r) => <span className={`chip ${r.priority === 'high' ? 'red' : ''}`}>{t(r.priority)}</span> }]} /></div>;
}
const ALERT: Record<string, string> = { late_lab_order: 'Late lab order', low_stock: 'Reorder now', expense_due: 'Expense overdue', approval_waiting: 'Insurer has not answered', approval_expiring: 'Approval expires soon', task_due: 'Task due', rad_result: 'Radiology result arrived', lab_shipment: 'Deliveries from the lab' };
export function AlertsPanel({ onClose, go }: { onClose: () => void; go: (path: string) => void }) {
  const { t, lang, branch } = useApp(); const { data } = useLoad<any[]>(`/api/alerts?branch=${branch}`);
  return <div className="drawer narrow" role="dialog" aria-label={t('Alerts')}><div className="row"><h2 className="grow">{t('Alerts')}</h2><button className="btn" onClick={onClose}>{t('Close')}</button></div>
    {!data ? <div className="muted">{t('Loading')}</div> : !data.length ? <div className="banner ok">{t('Nothing needs attention now.')}</div> : data.map((a) => <button key={a.kind + a.id} className="alert" onClick={() => { go(a.link); onClose(); }}><span className="chip red">{t(ALERT[a.kind] ?? a.kind)}</span><b>{nm(a, lang, 'title')}</b><span className="muted">{a.detail}{a.day ? ` · ${cairoDay(a.day)}` : ''}</span></button>)}</div>;
}
export function ClockButton() {
  const { t, can } = useApp(); const { data, reload } = useLoad<any>(can('attendance.clock') ? '/api/attendance/me' : null);
  if (!can('attendance.clock')) return null;
  return <button className={`btn ${data ? 'on' : ''}`} title={data ? fmtDateTime(data.clock_in) : undefined} onClick={() => api('/api/attendance/clock', { method: 'POST', body: {} }).then(reload)}>{data ? `● ${t('Clock out')}` : t('Clock in')}</button>;
}
