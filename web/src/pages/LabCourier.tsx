/**
 * Courier and delivery tracking between a lab and its linked clinics (server: labcourier.ts).
 * Lab side (Lab production, tab Shipping): couriers, ready cases into shipments, their states, the drivers' run links of the day, pickups asked by clinics,
 * warnings when a clinic did not receive what was marked delivered, and the delivery numbers.
 * Driver (no account): the run page opened by the private link, sized for a phone.
 * Clinic side: the delivery of a lab order (state, courier, tracking link, history, received or not received, pickup request), a mark in the list,
 * and the order opened from the QR of a delivery note.
 * No patient name is shown to the lab or the driver: the lab only has order facts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, cairoDay, makeT, nm, useApp, useLoad, Lang } from '../lib';
import { Field, Modal } from '../ui/bits';
import { QRCode, SignaturePad, origin, wa } from './Hub';
import { ar_lab4 } from '../ar_lab4';
import '../lab4.css';

const STATE: Record<string, string> = { planned: 'Planned', picked_up: 'Picked up', on_the_way: 'On the way', delivered: 'Delivered', failed: 'Delivery failed', returned: 'Returned to the lab' };
const COLOR: Record<string, string> = { planned: 'line', picked_up: 'blue', on_the_way: 'amber', delivered: 'green', failed: 'red', returned: 'red' };
const WHAT: Record<string, string> = { impression: 'Impressions to collect', remake: 'A case going back for a remake', other: 'Something else to collect' };
const PICK: Record<string, string> = { asked: 'Pickup asked', planned: 'Pickup planned', collected: 'Collected', cancelled: 'Pickup cancelled' };
const EVENT: Record<string, string> = { ...STATE, clinic_received: 'The clinic confirmed it received it', clinic_not_received: 'The clinic says it did not receive it' };
const when = (at: any, lang: string) => (at ? new Date(at).toLocaleString(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
/** The texts of these screens are in their own Arabic file; anything else falls back to the app's dictionary. */
export function useL4T() { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' && ar_lab4[k]) || t(k); }
const plainT = (lang: Lang) => { const t = makeT(lang); return (k: string) => (lang === 'ar' && ar_lab4[k]) || t(k); };
function Bad({ msg, tl }: { msg?: string; tl: (k: string) => string }) { return msg ? <div className="banner err" role="alert">{tl(msg)}</div> : null; }
/** The address the QR of a delivery note opens: the clinic's lab orders, at the order for this lab case. */
export const receiveUrl = (caseId: string) => `${origin()}/lab?case=${caseId}`;

// ------------------------------------------------------------------ lab side

export function LabShippingTab() {
  const { can, lang } = useApp(), tl = useL4T(), d = useLoad<any>('/api/labprod/shipping'), stats = useLoad<any>('/api/labprod/courier-stats'), manage = can('labprod.manage');
  const [pick, setPick] = useState<string[]>([]), [form, setForm] = useState<any>({ boxes: 1 }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [link, setLink] = useState<any>(null), [slip, setSlip] = useState<any>(null), [ask, setAsk] = useState<any>(null);
  const run = async (f: () => Promise<any>, after?: (r: any) => void) => { setBusy(true); setErr(''); try { const r = await f(); after?.(r); d.reload(); stats.reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  if (!d.data) return <p className="muted">{tl('Loading')}</p>;
  const x = d.data, active = x.couriers.filter((c: any) => c.active), drivers = active.filter((c: any) => c.kind === 'driver'), chosen = active.find((c: any) => c.id === form.courier_id);
  const groups = Object.entries(x.ready.reduce((m: any, c: any) => { (m[c.client] ??= []).push(c); return m; }, {})) as [string, any[]][];
  const disputes = x.shipments.filter((s: any) => s.disputes > 0);
  const make = () => run(() => api('/api/labprod/shipments', { method: 'POST', body: { ...form, case_ids: pick, expected_at: form.expected_at ? new Date(form.expected_at).toISOString() : undefined } }), () => { setPick([]); setForm({ boxes: 1 }); });
  const move = (s: any, state: string, extra: any = {}) => run(() => api(`/api/labprod/shipments/${s.id}/state`, { method: 'POST', body: { state, ...extra } }), () => setAsk(null));
  return <div className="lab4">
    <Bad msg={err} tl={tl} />
    {disputes.length > 0 && <div className="banner warn" data-ship="disputes"><b>{tl('A clinic says it did not receive work marked as delivered')}</b>
      {disputes.map((s: any) => <div key={s.id}>{tl('Shipment')} #{s.number} · {s.clinic_name}: {(s.cases ?? []).filter((c: any) => c.dispute && !c.clinic_confirmed_at).map((c: any) => `${tl('case')} ${c.number}: ${c.dispute}`).join(' · ')}</div>)}
      <small>{tl('Call the clinic and the driver. The warning goes when the clinic confirms it received the work.')}</small></div>}

    <div className="card"><h3>{tl('Ready to ship')} <small className="muted">{x.ready.length}</small></h3>
      {!groups.length && <p className="muted">{tl('No case is ready and waiting for a shipment.')}</p>}
      {groups.map(([client, cases]) => <div key={client} className="lab4group"><b>{client}</b>
        <table className="mini"><tbody>{cases.map((c: any) => <tr key={c.id}><td><input type="checkbox" aria-label={`${tl('case')} ${c.number}`} disabled={!manage || (pick.length > 0 && !cases.some((y: any) => y.id === pick[0]))} checked={pick.includes(c.id)} onChange={(e) => setPick(e.target.checked ? [...pick, c.id] : pick.filter((p) => p !== c.id))} /></td>
          <td className="num">#{c.number}</td><td>{nm(c, lang, 'product')} {(c.teeth ?? []).join(', ')}</td><td>{c.due_on ? <>{tl('Due')} <bdi dir="ltr">{cairoDay(c.due_on)}</bdi></> : ''}</td><td>{c.photos_required && !c.photos ? <span className="chip red">{tl('Needs a photo before shipping')}</span> : null}</td></tr>)}</tbody></table></div>)}
      {manage && pick.length > 0 && <div className="lab4form" data-ship="form">
        <Field label={tl('Driver or courier company')}><select className="input" value={form.courier_id ?? ''} onChange={(e) => setForm({ ...form, courier_id: e.target.value || undefined })}><option value="">{tl('Not chosen yet')}</option>{active.map((c: any) => <option key={c.id} value={c.id}>{c.kind === 'driver' ? tl('Driver') : tl('Company')}: {c.name}</option>)}</select></Field>
        {chosen?.kind === 'company' && <Field label={tl('Tracking number')}><input className="input" dir="ltr" value={form.tracking_no ?? ''} onChange={(e) => setForm({ ...form, tracking_no: e.target.value })} /></Field>}
        <Field label={tl('Expected at the clinic')}><input className="input" type="datetime-local" value={form.expected_at ?? ''} onChange={(e) => setForm({ ...form, expected_at: e.target.value })} /></Field>
        <Field label={tl('Boxes')}><input className="input" type="number" min={1} max={50} value={form.boxes} onChange={(e) => setForm({ ...form, boxes: e.target.value })} /></Field>
        <Field label={tl('Note for the driver')}><input className="input" value={form.note ?? ''} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
        <button type="button" className="btn primary" disabled={busy} data-act="make-shipment" onClick={make}>{tl('Make the shipment')} ({pick.length})</button>
        <small className="muted">{tl('One shipment goes to one clinic and one branch. The clinic sees it on its order.')}</small></div>}
    </div>

    <div className="card"><h3>{tl('Shipments')}</h3>
      <table className="mini lab4ships"><thead><tr><th>#</th><th>{tl('Clinic (client)')}</th><th>{tl('Driver or courier company')}</th><th>{tl('Cases')}</th><th>{tl('State')}</th><th /></tr></thead><tbody>
        {x.shipments.map((s: any) => <tr key={s.id} data-ship={s.number}><td className="num">{s.number}</td><td>{s.clinic_name}{s.branch_name ? <small className="muted"> · {s.branch_name}</small> : null}</td>
          <td>{s.courier_name ?? <span className="muted">{tl('Not chosen yet')}</span>}{s.tracking_no && <> · {s.tracking_url ? <a href={s.tracking_url} target="_blank" rel="noreferrer noopener" dir="ltr">{s.tracking_no}</a> : <bdi dir="ltr">{s.tracking_no}</bdi>}</>}{s.expected_at ? <small className="muted"> · {tl('Expected')} {when(s.expected_at, lang)}</small> : null}</td>
          <td>{(s.cases ?? []).map((c: any) => <span key={c.case_id} className={`chip ${c.dispute && !c.clinic_confirmed_at ? 'red' : c.clinic_confirmed_at ? 'green' : 'line'}`} title={c.clinic_confirmed_at ? tl('The clinic confirmed it received it') : c.dispute ? c.dispute : ''}>#{c.number}</span>)} <small className="muted">· {s.boxes} {tl('boxes')}</small></td>
          <td><span className={`chip ${COLOR[s.state]}`}>{tl(STATE[s.state])}</span>{s.received_by_name ? <small className="muted"> · {tl('Received by')} {s.received_by_name}</small> : null}{s.reason ? <small className="muted"> · {s.reason}</small> : null}</td>
          <td className="lab4act">{manage && <>
            {s.state === 'planned' && <button type="button" className="btn" disabled={busy} onClick={() => move(s, 'picked_up')}>{tl('Picked up')}</button>}
            {['planned', 'picked_up'].includes(s.state) && <button type="button" className="btn" disabled={busy} onClick={() => move(s, 'on_the_way')}>{tl('On the way')}</button>}
            {['planned', 'picked_up', 'on_the_way'].includes(s.state) && <button type="button" className="btn primary" disabled={busy} onClick={() => setAsk({ s, state: 'delivered', text: '' })}>{tl('Delivered')}</button>}
            {['planned', 'picked_up', 'on_the_way'].includes(s.state) && <button type="button" className="btn danger" disabled={busy} onClick={() => setAsk({ s, state: s.state === 'on_the_way' ? 'returned' : 'failed', text: '' })}>{tl(s.state === 'on_the_way' ? 'Returned to the lab' : 'Delivery failed')}</button>}
            {s.state === 'planned' && <button type="button" className="btn" disabled={busy} onClick={() => run(() => api(`/api/labprod/shipments/${s.id}`, { method: 'DELETE' }))}>{tl('Remove')}</button>}</>}
            <button type="button" className="btn" onClick={() => setSlip(s)}>{tl('Delivery slip')}</button></td></tr>)}
        {!x.shipments.length && <tr><td colSpan={6} className="muted">{tl('No shipment yet')}</td></tr>}</tbody></table>
      {ask && <div className="banner warn lab4ask"><b>{tl('Shipment')} #{ask.s.number} · {tl(STATE[ask.state])}</b>
        <div className="row"><input className="input grow" autoFocus aria-label={tl(ask.state === 'delivered' ? 'Name of the person who received it' : 'Reason')} placeholder={tl(ask.state === 'delivered' ? 'Name of the person who received it' : 'Reason')} value={ask.text} onChange={(e) => setAsk({ ...ask, text: e.target.value })} />
          <button type="button" className="btn" onClick={() => setAsk(null)}>{tl('Back')}</button>
          <button type="button" className="btn primary" disabled={busy || (ask.state !== 'delivered' && !ask.text.trim())} onClick={() => move(ask.s, ask.state, ask.state === 'delivered' ? { received_by: ask.text } : { reason: ask.text })}>{tl('Save')}</button></div></div>}
    </div>

    <div className="grid2">
      <div className="card"><h3>{tl('Pickups asked by clinics')}</h3>
        <table className="mini"><tbody>{x.pickups.map((p: any) => <tr key={p.id} data-pickup={p.id}><td>{p.clinic_name}{p.branch_name ? <small className="muted"> · {p.branch_name}</small> : null}<br /><small className="muted">{tl('Their order')} {p.order_number}{p.case_number ? ` · ${tl('case')} ${p.case_number}` : ''}</small></td>
          <td>{tl(WHAT[p.what])}{p.note ? <><br /><small>{p.note}</small></> : null}{p.ready_from ? <><br /><small className="muted">{tl('Ready from')} {when(p.ready_from, lang)}</small></> : null}</td>
          <td><span className={`chip ${p.state === 'collected' ? 'green' : p.state === 'cancelled' ? 'red' : 'amber'}`}>{tl(PICK[p.state])}</span>{p.courier_name ? <small className="muted"> · {p.courier_name}</small> : null}</td>
          <td>{manage && ['asked', 'planned'].includes(p.state) && <><select className="input" aria-label={tl('Give it to a driver')} value={p.courier_id ?? ''} onChange={(e) => e.target.value && run(() => api(`/api/labprod/pickups/${p.id}/plan`, { method: 'POST', body: { courier_id: e.target.value } }))}><option value="">{tl('Give it to a driver')}</option>{drivers.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            <button type="button" className="btn" disabled={busy} onClick={() => run(() => api(`/api/labprod/pickups/${p.id}/collected`, { method: 'POST', body: {} }))}>{tl('Collected')}</button></>}</td></tr>)}
          {!x.pickups.length && <tr><td className="muted">{tl('No pickup asked')}</td></tr>}</tbody></table></div>

      <div className="card"><h3>{tl("Drivers' runs today")}</h3>
        <p className="muted">{tl("A driver has no account. Send the driver today's private link: it shows only the day's stops, without patient names, and stops working at midnight.")}</p>
        {drivers.map((c: any) => { const today = x.runs.filter((r: any) => r.courier_id === c.id && !r.revoked_at && new Date(r.expires_at) > new Date()); return <div key={c.id} className="row lab4driver"><span className="grow"><b>{c.name}</b>{c.mobile ? <small className="muted" dir="ltr"> · {c.mobile}</small> : null}{today.length ? <small className="muted"> · {tl('Link opened')} {today[0].views} {tl('times')}</small> : null}</span>
          {manage && <button type="button" className="btn" disabled={busy} data-act="run-link" onClick={() => run(() => api('/api/labprod/runs', { method: 'POST', body: { courier_id: c.id } }), (r) => setLink({ driver: c, url: `${origin()}/run/${r.token}` }))}>{tl("Today's link")}</button>}
          {manage && today.map((r: any) => <button key={r.id} type="button" className="btn" disabled={busy} onClick={() => run(() => api(`/api/labprod/runs/${r.id}/revoke`, { method: 'POST' }))}>{tl('End the link')}</button>)}</div>; })}
        {!drivers.length && <p className="muted">{tl('Add a driver below first.')}</p>}
        {link && <div className="banner ok" data-run="link"><b>{link.driver.name}</b><input className="input" dir="ltr" readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label={tl("Today's link")} />
          <small>{tl('Copy it now. It is shown only once. A new link for the same driver ends the old one.')}</small>
          {link.driver.mobile && <a className="btn" href={wa(link.driver.mobile, `${tl("Today's run")}: ${link.url}`)} target="_blank" rel="noreferrer noopener">{tl('Send by WhatsApp')}</a>}</div>}
      </div>
    </div>

    <CouriersCard couriers={x.couriers} manage={manage} reload={d.reload} />
    {stats.data && <div className="grid2"><StatsCard title="On time delivery per clinic" rows={stats.data.clinics} /><StatsCard title="On time delivery per driver or company" rows={stats.data.couriers} /></div>}
    {slip && <SlipModal s={slip} onClose={() => setSlip(null)} />}
  </div>;
}

function CouriersCard({ couriers, manage, reload }: { couriers: any[]; manage: boolean; reload: () => void }) {
  const tl = useL4T(), [f, setF] = useState<any>({ kind: 'driver' }), [err, setErr] = useState('');
  const run = async (fn: () => Promise<any>, after?: () => void) => { setErr(''); try { await fn(); after?.(); reload(); } catch (e: any) { setErr(e.message); } };
  return <div className="card"><h3>{tl('Drivers and courier companies')}</h3>
    <table className="mini"><tbody>{couriers.map((c: any) => <tr key={c.id}><td>{c.kind === 'driver' ? tl('Driver') : tl('Company')}</td><td><b>{c.name}</b>{c.mobile ? <small className="muted" dir="ltr"> · {c.mobile}</small> : null}{c.tracking_pattern ? <small className="muted" dir="ltr"> · {c.tracking_pattern}</small> : null}</td>
      <td>{!c.active && <span className="chip">{tl('Stopped')}</span>}</td><td>{manage && <><button type="button" className="btn" onClick={() => run(() => api(`/api/labprod/couriers/${c.id}`, { method: 'PATCH', body: { ...c, active: !c.active } }))}>{tl(c.active ? 'Stop' : 'Use again')}</button><button type="button" className="btn" onClick={() => run(() => api(`/api/labprod/couriers/${c.id}`, { method: 'DELETE' }))}>{tl('Remove')}</button></>}</td></tr>)}
      {!couriers.length && <tr><td className="muted">{tl('No driver or courier company yet')}</td></tr>}</tbody></table>
    {manage && <div className="lab4form" data-courier="form">
      <Field label={tl('Kind')}><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="driver">{tl('Driver of the lab')}</option><option value="company">{tl('Courier company')}</option></select></Field>
      <Field label={tl('Name')}><input className="input" value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label={tl('Mobile')}><input className="input" dir="ltr" value={f.mobile ?? ''} onChange={(e) => setF({ ...f, mobile: e.target.value })} /></Field>
      {f.kind === 'company' && <Field label={tl('Tracking page of the company')}><input className="input" dir="ltr" placeholder="https://example.com/track?n={number}" value={f.tracking_pattern ?? ''} onChange={(e) => setF({ ...f, tracking_pattern: e.target.value })} /></Field>}
      <button type="button" className="btn primary" disabled={!f.name?.trim()} data-act="add-courier" onClick={() => run(() => api('/api/labprod/couriers', { method: 'POST', body: f }), () => setF({ kind: f.kind }))}>{tl('Add')}</button>
      {f.kind === 'company' && <small className="muted">{tl('Write the address of the company\'s own tracking page with {number} where the number goes. Dental Hub only builds the link; it never contacts the company.')}</small>}
    </div>}<Bad msg={err} tl={tl} /></div>;
}

function StatsCard({ title, rows }: { title: string; rows: any[] }) {
  const tl = useL4T();
  return <div className="card"><h3>{tl(title)}</h3><table className="mini"><thead><tr><th /><th>{tl('Shipments')}</th><th>{tl('Cases')}</th><th>{tl('On time')}</th><th>{tl('Failed')}</th><th>{tl('Not received')}</th></tr></thead><tbody>
    {rows.map((r: any) => <tr key={r.name}><td>{r.name === 'No courier' ? tl('No courier') : r.name}</td><td className="num">{r.shipments}</td><td className="num">{r.cases}</td><td className="num">{r.on_time_pct == null ? '' : `${r.on_time_pct}%`}</td><td className="num">{r.failed}</td><td className="num">{r.disputes}</td></tr>)}
    {!rows.length && <tr><td colSpan={6} className="muted">{tl('No delivery yet')}</td></tr>}</tbody></table>
    <small className="muted">{tl('On time: delivered on or before the due day of the case, by the mark of the driver or the lab, or by the clinic\'s confirmation, whichever came first.')}</small></div>;
}

/** A printable slip for the driver: the stop, and one QR per case that the clinic scans to confirm receipt. */
function SlipModal({ s, onClose }: { s: any; onClose: () => void }) {
  const tl = useL4T(), { lang } = useApp(), [qr, setQr] = useState<Record<string, string>>({});
  useEffect(() => { (async () => { const out: Record<string, string> = {}; for (const c of s.cases ?? []) out[c.case_id] = await QRCode.toDataURL(receiveUrl(c.case_id), { margin: 1, width: 110 }); setQr(out); })().catch(() => undefined); }, [s]);
  return <Modal title={`${tl('Delivery slip')} #${s.number}`} onClose={onClose} wide><div className="lab4slip">
    <div><b>{s.clinic_name}</b>{s.branch_name ? ` · ${s.branch_name}` : ''}<br />{s.address ? <>{s.address}<br /></> : null}{s.phone ? <bdi dir="ltr">{s.phone}</bdi> : null}</div>
    <div>{tl('Driver or courier company')}: {s.courier_name ?? ''} {s.tracking_no ? <bdi dir="ltr">{s.tracking_no}</bdi> : null} · {s.boxes} {tl('boxes')}{s.expected_at ? ` · ${tl('Expected')} ${when(s.expected_at, lang)}` : ''}</div>
    <div className="lab4qrs">{(s.cases ?? []).map((c: any) => <div key={c.case_id}>{qr[c.case_id] && <img src={qr[c.case_id]} alt="QR" />}<small>{tl('case')} #{c.number}</small></div>)}</div>
    <small className="muted">{tl('At the clinic: scan the QR of each case with the phone to open the order and press Received.')}</small>
    <div className="row noprint"><span className="grow" /><button type="button" className="btn" onClick={() => window.print()}>{tl('Print')}</button></div></div></Modal>;
}

// ------------------------------------------------------------------ the driver (no account)

export function DriverRun({ token }: { token: string }) {
  const [lang, setLangState] = useState<Lang>(() => (localStorage.getItem('run_lang') as Lang) || 'ar'), tl = useMemo(() => plainT(lang), [lang]);
  const [d, setD] = useState<any>(null), [err, setErr] = useState(''), [open, setOpen] = useState<string | null>(null), [form, setForm] = useState<any>({}), [busy, setBusy] = useState(false);
  const load = async () => { try { setD(await api(`/api/pub/run/${token}`)); setErr(''); } catch (e: any) { setErr(e.message); setD(null); } };
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; }, [lang]);
  useEffect(() => { load(); }, [token]);
  const setLang = (l: Lang) => { localStorage.setItem('run_lang', l); setLangState(l); };
  const act = async (id: string, body: any) => { setBusy(true); setErr(''); try { await api(`/api/pub/run/${token}/stops/${id}`, { method: 'POST', body }); setOpen(null); setForm({}); await load(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const open1 = (s: any) => ['planned', 'picked_up', 'on_the_way'].includes(s.state);
  return <div className="runpage">
    <header className="row"><b className="grow">{d ? `${d.lab} · ${d.driver}` : tl('Run of the day')}</b><button type="button" className="btn" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>{lang === 'ar' ? 'English' : 'العربية'}</button></header>
    {err && <div className="banner err" role="alert">{tl(err)}</div>}
    {d && <><p className="muted"><b><bdi dir="ltr">{cairoDay(d.run_on)}</bdi></b><br />{tl('Your stops today. Mark each one when it is done.')}</p>
      {!d.stops.length && <p className="muted">{tl('No stop is given to you today.')}</p>}
      {d.stops.map((s: any) => <div key={s.id} className={`runstop ${open1(s) ? '' : 'done'}`} data-stop={s.id}>
        <div className="row"><span className={`chip ${s.kind === 'delivery' ? 'teal' : 'purple'}`}>{tl(s.kind === 'delivery' ? 'Delivery' : 'Pickup')}</span><b className="grow">{s.clinic_name}{s.branch_name ? ` · ${s.branch_name}` : ''}</b>
          <span className={`chip ${s.kind === 'delivery' ? COLOR[s.state] : s.state === 'collected' ? 'green' : 'amber'}`}>{tl(s.kind === 'delivery' ? STATE[s.state] : PICK[s.state])}</span></div>
        {s.address && <div>{s.address}</div>}{s.phone && <a href={`tel:${s.phone}`} dir="ltr">{s.phone}</a>}
        {s.kind === 'delivery' ? <small className="muted"><bdi>{s.boxes} {tl('boxes')}</bdi> · <bdi>{s.cases} {tl('cases')}</bdi> · <bdi>{tl('case')} {s.case_numbers}</bdi>{s.note ? <> · <bdi>{s.note}</bdi></> : null}</small>
          : <small className="muted">{tl(WHAT[s.what])}{s.case_number ? ` · ${tl('case')} ${s.case_number}` : ''}{s.note ? ` · ${s.note}` : ''}</small>}
        {s.kind === 'delivery' && s.state === 'delivered' && s.received_by_name && <small className="muted">{tl('Received by')} {s.received_by_name}</small>}
        {s.kind === 'delivery' && open1(s) && <div className="row runbtns">
          {s.state === 'planned' && <button type="button" className="btn" disabled={busy} onClick={() => act(s.id, { action: 'picked_up' })}>{tl('Picked up from the lab')}</button>}
          <button type="button" className="btn primary" disabled={busy} onClick={() => setOpen(open === `d${s.id}` ? null : `d${s.id}`)}>{tl('Delivered')}</button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => setOpen(open === `f${s.id}` ? null : `f${s.id}`)}>{tl('Could not deliver')}</button></div>}
        {open === `d${s.id}` && <div className="runform"><Field label={tl('Name of the person who received it')}><input className="input" autoFocus value={form.received_by ?? ''} onChange={(e) => setForm({ ...form, received_by: e.target.value })} /></Field>
          <small className="muted">{tl('Signature (optional)')}</small><SignaturePad onChange={(png) => setForm((f: any) => ({ ...f, signature: png || undefined }))} t={tl} />
          <button type="button" className="btn primary" disabled={busy || !form.received_by?.trim()} onClick={() => act(s.id, { action: 'delivered', received_by: form.received_by, signature: form.signature })}>{tl('Save')}</button></div>}
        {open === `f${s.id}` && <div className="runform"><Field label={tl('Reason')}><input className="input" autoFocus value={form.reason ?? ''} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
          <button type="button" className="btn danger" disabled={busy || !form.reason?.trim()} onClick={() => act(s.id, { action: 'failed', reason: form.reason })}>{tl('Save')}</button></div>}
        {s.kind === 'pickup' && s.state === 'planned' && <div className="row runbtns"><input className="input grow" aria-label={tl('Given by')} placeholder={tl('Given by')} value={form[s.id] ?? ''} onChange={(e) => setForm({ ...form, [s.id]: e.target.value })} />
          <button type="button" className="btn primary" disabled={busy} onClick={() => act(s.id, { action: 'collected', from_name: form[s.id] })}>{tl('Collected')}</button></div>}
      </div>)}
      <small className="muted">{tl('This page shows only your stops of today. It stops working at midnight.')}</small></>}
  </div>;
}

// ------------------------------------------------------------------ clinic side

/** Inside a lab order at a linked lab: the delivery (state, courier, tracking link, expected time, history), received or not received, and pickups. */
export function OrderShipping({ row, reload }: { row: any; reload?: () => void }) {
  const { can, lang } = useApp(), tl = useL4T(), d = useLoad<any>(row.id && row.hub_case_id ? `/api/lab-orders/${row.id}/shipping` : null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [no, setNo] = useState<string | null>(null), [pk, setPk] = useState<any>(null), [changed, setChanged] = useState(false);
  if (!row.id || !row.hub_case_id || !d.data) return null;
  const x = d.data, manage = can('lab.manage');
  const run = async (f: () => Promise<any>) => { setBusy(true); setErr(''); try { await f(); setNo(null); setPk(null); setChanged(true); d.reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const canReceive = manage && !x.ship_clinic_at && !['canceled'].includes(x.status) && ['ready', 'shipped', 'delivered'].includes(row.hub_stage);
  return <div className="lab4box" data-order-ship={row.id}>
    {x.ship_state && <div className={`banner ${x.ship_dispute ? 'err' : x.ship_state === 'delivered' ? 'ok' : x.ship_state === 'failed' || x.ship_state === 'returned' ? 'warn' : ''}`}>
      <b>{tl('Delivery from the lab')}: {tl(STATE[x.ship_state])}</b>{x.ship_state_at ? <small className="muted"> · {when(x.ship_state_at, lang)}</small> : null}<br />
      {x.ship_courier && <>{tl('Driver or courier company')}: {x.ship_courier}</>}{x.ship_tracking && <> · {tl('Tracking number')}: {x.ship_tracking_url ? <a href={x.ship_tracking_url} target="_blank" rel="noreferrer noopener" dir="ltr">{x.ship_tracking}</a> : <bdi dir="ltr">{x.ship_tracking}</bdi>}</>}
      {x.ship_expected_at && x.ship_state !== 'delivered' && <><br />{tl('Expected')}: {when(x.ship_expected_at, lang)}</>}
      {x.ship_driver_at && <><br />{tl('Marked delivered by the lab')}{x.ship_received_by ? `, ${tl('received by')} ${x.ship_received_by}` : ''} · {when(x.ship_driver_at, lang)}</>}
      {x.ship_clinic_at && <><br />{tl('You confirmed you received it')} · {x.ship_clinic_by ?? ''} · {when(x.ship_clinic_at, lang)}</>}
      {x.ship_dispute && <><br /><b>{tl('You told the lab it did not arrive')}</b>: {x.ship_dispute}</>}</div>}
    {canReceive && <div className="row"><button type="button" className="btn primary" disabled={busy} data-act="received" onClick={() => run(() => api(`/api/lab-orders/${row.id}/received`, { method: 'POST' }))}>{tl('Received')}</button>
      {x.ship_driver_at && !x.ship_dispute && <button type="button" className="btn danger" disabled={busy} onClick={() => setNo('')}>{tl('Not received')}</button>}
      <small className="muted grow">{tl('Press Received when the work is in your hands. The bill of the lab is made once.')}</small></div>}
    {no !== null && <div className="banner warn"><div className="row"><input className="input grow" autoFocus aria-label={tl('What happened')} placeholder={tl('What happened')} value={no} onChange={(e) => setNo(e.target.value)} />
      <button type="button" className="btn" onClick={() => setNo(null)}>{tl('Back')}</button><button type="button" className="btn danger" disabled={busy || !no.trim()} onClick={() => run(() => api(`/api/lab-orders/${row.id}/not-received`, { method: 'POST', body: { note: no } }))}>{tl('Tell the lab')}</button></div></div>}
    {(x.ship_log ?? []).length > 0 && <><b>{tl('History of the delivery')}</b><ol className="stagelog">{x.ship_log.map((e: any, i: number) => <li key={i}><b>{tl(EVENT[e.event] ?? e.event)}</b> <small>{when(e.at, lang)}{e.note ? ` · ${String(e.note).replace(/^case (\d+)$/, `${tl('case')} $1`)}` : ''}</small></li>)}</ol></>}
    {x.pickup_state && <div className="row"><span className={`chip ${x.pickup_state === 'collected' ? 'green' : x.pickup_state === 'cancelled' ? '' : 'amber'}`}>{tl(PICK[x.pickup_state])}</span>{x.pickup_what && <small>{tl(WHAT[x.pickup_what])}{x.pickup_note ? ` · ${x.pickup_note}` : ''}</small>}
      {manage && ['asked', 'planned'].includes(x.pickup_state) && <button type="button" className="btn" disabled={busy} onClick={() => run(() => api(`/api/lab-orders/${row.id}/pickup/cancel`, { method: 'POST' }))}>{tl('Cancel the pickup')}</button>}</div>}
    {manage && !['asked', 'planned'].includes(x.pickup_state) && !['canceled'].includes(x.status) && (pk === null ? <button type="button" className="btn" data-act="ask-pickup" onClick={() => setPk({ what: 'impression' })}>{tl('Ask the lab to collect')}</button>
      : <div className="banner"><div className="row"><select className="input" aria-label={tl('What should the lab collect')} value={pk.what} onChange={(e) => setPk({ ...pk, what: e.target.value })}>{Object.entries(WHAT).map(([k, v]) => <option key={k} value={k}>{tl(v)}</option>)}</select>
        <input className="input grow" aria-label={tl('Note for the driver')} placeholder={tl('Note for the driver')} value={pk.note ?? ''} onChange={(e) => setPk({ ...pk, note: e.target.value })} />
        <button type="button" className="btn" onClick={() => setPk(null)}>{tl('Back')}</button><button type="button" className="btn primary" disabled={busy} onClick={() => run(() => api(`/api/lab-orders/${row.id}/pickup`, { method: 'POST', body: pk }))}>{tl('Send')}</button></div></div>)}
    {err && <div className="banner err" role="alert">{tl(err)}</div>}
    {changed && reload && <div className="row"><span className="grow" /><button type="button" className="btn" onClick={reload}>{tl('Close')}</button></div>}
  </div>;
}

/** In the clinic's list of lab orders: where the delivery is, and whether a pickup is waiting. */
export function ShipMarks({ r }: { r: any }) {
  const tl = useL4T();
  return <>{r.ship_state && !(r.ship_state === 'delivered' && r.ship_clinic_at) && <span className={`chip ${r.ship_dispute ? 'red' : COLOR[r.ship_state]}`} data-mark="ship">{r.ship_dispute ? tl('Not received') : tl(STATE[r.ship_state])}</span>}
    {['asked', 'planned'].includes(r.pickup_state) && <span className="chip amber">{tl(PICK[r.pickup_state])}</span>}</>;
}

/** Opened from the QR of a delivery note (/lab?case=...): finds the clinic's own order for that lab case and offers Received. */
export function QrReceive() {
  const tl = useL4T(), caseId = useRef(new URLSearchParams(window.location.search).get('case')).current, [order, setOrder] = useState<any>(null), [err, setErr] = useState('');
  useEffect(() => { if (!caseId) return; (async () => { try { setOrder(await api(`/api/lab-orders/by-hub-case/${encodeURIComponent(caseId)}`)); } catch (e: any) { setErr(e.message); } })(); }, [caseId]);
  if (!caseId) return null;
  const close = () => { setOrder(null); setErr(''); window.history.replaceState(null, '', window.location.pathname); };
  if (err) return <div className="banner err" role="alert">{tl(err)} <button type="button" className="btn" onClick={close}>{tl('Close')}</button></div>;
  if (!order) return null;
  return <Modal title={`${tl('Lab order')} ${order.number} · ${order.item}`} onClose={close}><p>{order.patient}</p><OrderShipping row={order} reload={close} /></Modal>;
}
