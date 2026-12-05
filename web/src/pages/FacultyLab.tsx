/**
 * Lab orders inside the faculty. A student asks for a lab order for a patient of one of their own open cases; it waits for a supervisor, who approves
 * it (it then goes to the linked lab at once) or sends it back with a note. The server decides who sees what (server/src/modules/faculty2.ts).
 */
import { useState } from 'react';
import { api, cairoDay, money, nm, useApp, useLoad } from '../lib';
import { Field, Modal } from '../ui/bits';
import { ar_fac } from '../ar_fac';
import { ar_fac2 } from '../ar_fac2';

const useT2 = () => { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' && (ar_fac2[k] || ar_fac[k])) || t(k); };
const STATE: Record<string, [string, string]> = { waiting: ['amber', 'Waiting for the supervisor'], approved: ['green', 'Approved by the supervisor'], returned: ['red', 'Sent back by the supervisor'] };
const Approval = ({ x }: { x: any }) => { const tt = useT2(), [c, l] = STATE[x.fac_approval] ?? ['', x.fac_approval]; return <span className={`chip ${c}`}>{tt(l)}</span>; };
const AtLab = ({ x }: { x: any }) => { const tt = useT2(); return x.hub_case_number ? <span className="chip teal">{tt('At the lab')} #{x.hub_case_number} · {tt(x.hub_stage ?? '')}</span> : null; };

/** The student: my lab orders and the form to ask for one. */
export function StudentLabOrders() {
  const tt = useT2(), { lang } = useApp(), d = useLoad<any[]>('/api/faculty/lab-requests'), [open, setOpen] = useState<any>(null);
  return <div className="card faclab" data-part="student-lab"><div className="row"><h3 className="grow">{tt('My lab orders')}</h3><button className="btn" data-act="lab-ask" onClick={() => setOpen({})}>{tt('Ask for a lab order')}</button></div>
    <p className="muted">{tt('A lab order goes to the lab only after your supervisor approves it.')}</p>
    <table className="mini"><tbody>{(d.data ?? []).map((x) => <tr key={x.id} data-order={x.number}><td className="num">#{x.number}</td><td>{x.patient ?? (x.file_no != null ? `${tt('File')} ${x.file_no}` : '')}</td><td>{x.item}{x.teeth?.length ? ` · ${x.teeth.join(', ')}` : ''}</td><td>{nm({ name: x.lab, name_ar: x.lab_ar }, lang)}</td>
      <td><Approval x={x} /> <AtLab x={x} />{x.fac_return_note && x.fac_approval === 'returned' && <div className="banner warn">{x.fac_return_note} <button className="btn" data-act="lab-again" onClick={() => setOpen(x)}>{tt('Correct and ask again')}</button></div>}</td></tr>)}
      {d.data && !d.data.length && <tr><td className="muted">{tt('No lab orders yet')}</td></tr>}</tbody></table>
    {open && <AskBox row={open.id ? open : null} onClose={() => setOpen(null)} done={() => { setOpen(null); d.reload(); }} />}</div>;
}
function AskBox({ row, onClose, done }: { row: any; onClose: () => void; done: () => void }) {
  const tt = useT2(), { lang } = useApp(), o = useLoad<any>(row ? null : '/api/faculty/my/lab-options'), [f, setF] = useState<any>(row ? { item: row.item, teeth: (row.teeth ?? []).join(', '), shade: row.shade ?? '', note: row.note ?? '' } : { case_id: '', lab_id: '', lab_product_id: '', item: '', teeth: '', shade: '', due_on: '', note: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const prices: any[] = (o.data?.prices ?? {})[f.lab_id] ?? [];
  const send = async () => { setErr(''); setBusy(true); try { await api(row ? `/api/faculty/my/lab-requests/${row.id}/again` : '/api/faculty/my/lab-requests', { method: 'POST', body: f }); done(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return <Modal title={tt(row ? 'Correct and ask again' : 'Ask for a lab order')} onClose={onClose}>
    {!row && o.data && <><Field label={tt('Case')}><select className="input" value={f.case_id} onChange={(e) => setF({ ...f, case_id: e.target.value })}><option value="">{tt('Choose')}</option>{o.data.cases.map((c: any) => <option key={c.id} value={c.id}>{c.patient} · {tt(c.requirement)}</option>)}</select></Field>
      <Field label={tt('Lab')}><select className="input" value={f.lab_id} onChange={(e) => setF({ ...f, lab_id: e.target.value, lab_product_id: '' })}><option value="">{tt('Choose')}</option>{o.data.labs.map((l: any) => <option key={l.id} value={l.id}>{nm(l, lang)}{l.linked ? '' : ` (${tt('not linked on the hub')})`}</option>)}</select></Field>
      {prices.length > 0 && <Field label={tt('From the lab\'s price list')}><select className="input" value={f.lab_product_id} onChange={(e) => setF({ ...f, lab_product_id: e.target.value })}><option value="">{tt('Not from the list')}</option>{prices.map((p: any) => <option key={p.id} value={p.id}>{p.name} · {money(p.price)}</option>)}</select></Field>}
      {!o.data.cases.length && <div className="banner warn">{tt('You have no open case. A lab order is asked for a patient of one of your open cases.')}</div>}</>}
    <Field label={tt('What the lab should make')}><input className="input" value={f.item} onChange={(e) => setF({ ...f, item: e.target.value })} placeholder={tt('Empty when chosen from the price list')} /></Field>
    <div className="grid2"><Field label={tt('Teeth')}><input className="input" value={f.teeth} onChange={(e) => setF({ ...f, teeth: e.target.value })} placeholder="36, 37" /></Field><Field label={tt('Shade')}><input className="input" value={f.shade} onChange={(e) => setF({ ...f, shade: e.target.value })} placeholder="A2" /></Field></div>
    {!row && <Field label={tt('Due day')}><input className="input" type="date" value={f.due_on} onChange={(e) => setF({ ...f, due_on: e.target.value })} /></Field>}
    <Field label={tt('Note for the lab')}><textarea className="input" rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    {err && <div className="banner err" role="alert">{tt(err)}</div>}
    <div className="row"><span className="grow" /><button className="btn primary" data-act="lab-send" disabled={busy || (!row && (!f.case_id || !f.lab_id))} onClick={send}>{tt('Send to my supervisor')}</button></div></Modal>;
}

/** The supervisor, a head or the dean: lab orders of the cases they may see. With `waitingOnly`, only those waiting for an answer (the sign off screen). */
export function SupervisorLabOrders({ waitingOnly }: { waitingOnly?: boolean }) {
  const tt = useT2(), { lang } = useApp(), d = useLoad<any[]>(`/api/faculty/lab-requests${waitingOnly ? '?only=waiting' : ''}`), [note, setNote] = useState<Record<string, string>>({}), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<any>) => { setErr(''); setBusy(true); try { await f(); d.reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  if (waitingOnly && d.data && !d.data.length) return null;
  return <div className="faclabq" data-part="supervisor-lab"><h3>{tt(waitingOnly ? 'Lab orders waiting for your approval' : 'Lab orders of the cases')}</h3>{err && <div className="banner err" role="alert">{tt(err)}</div>}
    {(d.data ?? []).map((x) => <div key={x.id} className="card facq" data-order={x.number}>
      <div className="row"><b className="grow">#{x.number} · {x.item}{x.teeth?.length ? ` · ${x.teeth.join(', ')}` : ''}{x.shade ? ` · ${x.shade}` : ''}</b><Approval x={x} /> <AtLab x={x} /></div>
      <p className="muted">{tt('Student')}: {nm({ name: x.student, name_ar: x.student_ar }, lang)}{x.grp ? ` · ${tt('Group')} ${x.grp}` : ''} · {tt(x.requirement)} · {tt(x.department)}{x.patient ? ` · ${tt('Patient')}: ${x.patient}` : ''}</p>
      <p className="muted">{tt('Lab')}: {nm({ name: x.lab, name_ar: x.lab_ar }, lang)}{x.lab_linked ? '' : ` (${tt('not linked on the hub')})`}{Number(x.cost) > 0 ? ` · ${money(x.cost)}` : ''} · {cairoDay(x.created_at)}{x.note ? ` · ${x.note}` : ''}</p>
      {x.fac_approval === 'waiting' && <div className="row facask"><input className="input grow" aria-label={tt('What the student must put right')} placeholder={tt('What the student must put right')} value={note[x.id] ?? ''} onChange={(e) => setNote({ ...note, [x.id]: e.target.value })} />
        <button className="btn" data-act="lab-return" disabled={busy || !(note[x.id] ?? '').trim()} onClick={() => run(() => api(`/api/faculty/lab-requests/${x.id}/return`, { method: 'POST', body: { note: note[x.id] } }))}>{tt('Send back')}</button>
        <button className="btn primary" data-act="lab-approve" disabled={busy} onClick={() => run(() => api(`/api/faculty/lab-requests/${x.id}/approve`, { method: 'POST' }))}>{tt(x.lab_linked ? 'Approve and send to the lab' : 'Approve')}</button></div>}</div>)}
    {d.data && !d.data.length && <p className="muted">{tt('No lab orders yet')}</p>}</div>;
}
