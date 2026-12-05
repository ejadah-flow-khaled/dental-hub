/**
 * The dental faculty as its own organisation: the student's own logbook, the supervisor's sign off queue (made for a phone), the screening clinic
 * with distribution to students, sessions (attendance and materials), structure, the link with clinics, reports and the research export.
 * And, on the clinic's side, the faculty as a partner and the referral of a patient to it.
 * The server decides what each role may see (server/src/modules/faculty.ts); this file only shows it.
 */
import { useState } from 'react';
import { api, cairoDay, fmtDateTime, money, nm, useApp, useLoad } from '../lib';
import { Field, Modal, PatientPicker } from '../ui/bits';
import { Crud, FormModal, useRows } from '../ui/Crud';
import { FacultyPage } from './Hub2';
import { StudentLabOrders, SupervisorLabOrders } from './FacultyLab';
import { ar_fac } from '../ar_fac';
import '../faculty.css';

/** Texts of these screens: Arabic from ar_fac, everything else through the app's own dictionary. */
export const useFacT = () => { const { t, lang } = useApp(); return (k: string) => (lang === 'ar' && ar_fac[k]) || t(k); };
/** Words that come from the data (a department, a requirement, a step, an item): Arabic when this file knows the word, otherwise as typed. */
const useFacD = () => { const { lang } = useApp(); return (k: string) => (lang === 'ar' && ar_fac[k]) || k || ''; };
const FErr = ({ msg }: { msg?: string }) => { const tf = useFacT(); return msg ? <div className="banner err" role="alert">{tf(msg)}</div> : null; };
const FTabs = ({ tabs, tab, setTab }: { tabs: string[]; tab: string; setTab: (x: string) => void }) => { const tf = useFacT(); return <div className="tabs" role="tablist">{tabs.map((x) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{tf(x)}</button>)}</div>; };
const ROLE_TEXT: Record<string, string> = { dean: 'Dean', head: 'Department head', supervisor: 'Supervisor', screening: 'Screening clinic' };
const STATE_CHIP: Record<string, string> = { received: 'blue', screened: 'amber', assigned: 'purple', in_treatment: 'teal', finished: 'green', declined: 'red' };
const STATE_TEXT: Record<string, string> = { received: 'Received', screened: 'Screened, waiting for a student', assigned: 'Given to a student', in_treatment: 'In treatment', finished: 'Finished', declined: 'Not accepted' };
const useRun = (after?: () => void) => { const [err, setErr] = useState(''), [busy, setBusy] = useState(false); return { err, busy, setErr, run: async (f: () => Promise<any>) => { setErr(''); setBusy(true); try { const r = await f(); after?.(); return r; } catch (e: any) { setErr(e.message); } finally { setBusy(false); } } }; };

// ---------- the page
export function FacultyHome() {
  const { can } = useApp(), tf = useFacT(), td = useFacD(), me = useLoad<any>('/api/faculty/me'), [tab, setTab] = useState('');
  if (!me.data) return <div className="page"><p className="muted">{tf('Loading')}</p></div>;
  if (me.data.role === 'student') return <StudentHome />;
  if (me.data.org_type !== 'faculty') return can('faculty.view') ? <FacultyPage /> : <div className="page"><p className="muted">{tf('Nothing to show here for this login')}</p></div>;   // the older screens inside a clinic stay as they were
  const whole = me.data.role === 'all', staff = me.data.role === 'staff';
  const tabs = ([['Sign off', can('faculty.supervise') && (whole || staff)], ['Students and cases', can('faculty.view') && (whole || staff)], ['Screening clinic', can('faculty.intake') || can('faculty.manage')], ['Sessions', (can('faculty.supervise') || can('faculty.manage')) && (whole || staff)],
    ['Structure', can('faculty.manage') && whole], ['Linked clinics', can('faculty.manage') || can('faculty.intake')], ['Lab orders', (can('faculty.supervise') || can('faculty.manage')) && (whole || staff)], ['Reports', can('faculty.view') && (whole || staff)]] as [string, boolean][]).filter(([, ok]) => ok).map(([x]) => x);
  const cur = tabs.includes(tab) ? tab : tabs[0] ?? '';
  const who = me.data.staff.map((s: any) => `${tf(ROLE_TEXT[s.role])}${s.department ? ` · ${td(s.department)}` : ''}${s.grp ? ` · ${tf('Group')} ${s.grp}` : ''}`).join(' / ');
  return <div className="page facpage"><h1>{tf('Faculty and teaching clinics')}</h1>{who && <p className="muted facwho">{tf('Your role here')}: <b>{who}</b>{staff && <> · {tf('You see your own department only.')}</>}</p>}
    <FTabs tabs={tabs} tab={cur} setTab={setTab} />
    {cur === 'Sign off' && <SignQueue />}{cur === 'Students and cases' && <FacultyPage embedded />}{cur === 'Screening clinic' && <Screening />}{cur === 'Sessions' && <Sessions />}
    {cur === 'Structure' && <Structure />}{cur === 'Linked clinics' && <FacultyLink />}{cur === 'Lab orders' && <SupervisorLabOrders />}{cur === 'Reports' && <Reports />}
    {!tabs.length && <p className="muted">{tf('Nothing to show here for this login')}</p>}</div>;
}

// ---------- the student: own logbook only
function StepState({ s }: { s: any }) {
  const tf = useFacT(), td = useFacD();
  if (s.signed_by) return <span className="chip green">{tf('Signed by')} {s.signed_by}{s.grade != null ? ` · ${Math.round(s.grade)}%` : ''}</span>;
  if (s.asked_at) return <span className="chip amber">{tf('Waiting for the supervisor')}</span>;
  if (s.returned_at) return <span className="chip red">{tf('Sent back')}</span>;
  return <span className="chip">{tf('Not started')}</span>;
}
function StudentHome() {
  const { lang } = useApp(), tf = useFacT(), td = useFacD(), d = useLoad<any>('/api/faculty/my/logbook'), [note, setNote] = useState<Record<string, string>>({}), { err, busy, run } = useRun(() => d.reload());
  if (!d.data) return <div className="page"><p className="muted">{tf('Loading')}</p></div>;
  const { student: st, requirements, cases, exams, attendance: at, materials } = d.data, open = cases.filter((c: any) => ['assigned', 'in_progress'].includes(c.status)), closed = cases.filter((c: any) => !['assigned', 'in_progress'].includes(c.status));
  return <div className="page facpage facstudent"><h1>{tf('My logbook')}</h1>
    <p className="muted">{nm(st, lang)} · {st.student_no} · {td(st.level ?? '')}{st.grp ? ` · ${tf('Group')} ${st.grp}` : ''} · {tf('You see your own work only.')}</p><FErr msg={err} />
    <div className="card"><h3>{tf('My requirements')}</h3>{requirements.map((r: any) => <div key={r.requirement_id} className="prog"><span>{td(r.department)} · {td(r.title)}</span><div className="bar"><i style={{ width: `${Math.min(100, (100 * r.done) / r.quota)}%` }} /></div><span className="num">{r.done} / {r.quota}{r.running ? ` (+${r.running})` : ''}</span></div>)}
      {!requirements.length && <p className="muted">{tf('No requirements for your year yet')}</p>}</div>
    <h3>{tf('My open cases')}</h3>
    {open.map((c: any) => { const next = (c.steps as any[]).findIndex((s) => !s.signed_by); return <div key={c.id} className="card faccase" data-case={c.id}>
      <div className="row"><b className="grow">{td(c.requirement)}</b><span className="chip teal">{td(c.department)}</span></div>
      {c.patient ? <p className="facpatient">{tf('Patient')}: <b>{c.patient.name}</b> · {tf('File')} #{c.patient.file_no}{c.patient.age != null ? ` · ${c.patient.age} ${tf('years')}` : ''}{c.need ? ` · ${td(c.need)}` : ''}</p> : <p className="muted">{tf('No patient on this case yet')}</p>}
      <p className="muted">{c.supervisor ? `${tf('Supervisor')}: ${c.supervisor}` : tf('No supervisor chosen yet')}{c.clinic ? ` · ${td(c.clinic)}` : ''}{c.session_on ? ` · ${cairoDay(c.session_on)}` : ''}</p>
      <ol className="facsteps">{(c.steps as any[]).map((s, i) => <li key={i}><div className="row"><span className="grow">{td(s.name)}</span><StepState s={s} /></div>
        {s.returned_note && !s.signed_by && <div className="banner warn">{tf('The supervisor sent this step back')}: {s.returned_note}</div>}
        {i === next && !s.asked_at && <div className="row facask"><input className="input grow" placeholder={tf('A note for the supervisor (optional)')} aria-label={tf('A note for the supervisor (optional)')} value={note[c.id] ?? ''} onChange={(e) => setNote({ ...note, [c.id]: e.target.value })} />
          <button className="btn primary" data-act="ask" disabled={busy} onClick={() => run(() => api(`/api/faculty/my/cases/${c.id}/ask`, { method: 'POST', body: { step: i, note: note[c.id] } }))}>{tf('Ask the supervisor to sign')}</button></div>}
        {i > next && next >= 0 && i === next + 1 && <small className="muted">{tf('This step opens after the supervisor signs the step before it.')}</small>}</li>)}</ol></div>; })}
    {!open.length && <p className="muted">{tf('No open case. The screening clinic gives you a patient when one needs a treatment you still lack.')}</p>}
    <StudentLabOrders />
    <div className="grid2"><div className="card"><h3>{tf('Finished cases')}</h3><table className="mini"><thead><tr><th>{tf('Requirement')}</th><th>{tf('Steps signed')}</th><th>{tf('Grade %')}</th></tr></thead><tbody>
        {closed.map((c: any) => <tr key={c.id}><td>{td(c.requirement)}</td><td className="num">{(c.steps as any[]).filter((s) => s.signed_by).length} / {c.steps.length}</td><td className="num">{c.grade != null ? Math.round(c.grade) : ''}</td></tr>)}{!closed.length && <tr><td colSpan={3} className="muted">{tf('None')}</td></tr>}</tbody></table>
        <small className="muted">{tf('The patient of a closed case is no longer shown to you.')}</small></div>
      <div className="card"><h3>{tf('Attendance')}</h3><p><span className="chip green">{tf('present')} {at.present}</span> <span className="chip amber">{tf('late')} {at.late}</span> <span className="chip red">{tf('absent')} {at.absent}</span> <span className="chip">{tf('excused')} {at.excused}</span></p>
        <h3>{tf('Exams')}</h3><table className="mini"><tbody>{exams.map((x: any, i: number) => <tr key={i}><td>{td(x.title)}</td><td>{x.exam_on ? cairoDay(x.exam_on) : ''}</td><td className="num">{x.score ?? ''}</td><td>{td(x.result ?? '')}</td></tr>)}{!exams.length && <tr><td className="muted">{tf('None')}</td></tr>}</tbody></table>
        <h3>{tf('Materials issued to me')}</h3><table className="mini"><tbody>{materials.map((m: any, i: number) => <tr key={i}><td>{cairoDay(m.session_on)}</td><td>{td(m.item)}</td><td className="num">{Number(m.qty)} {td(m.unit ?? '')}</td></tr>)}{!materials.length && <tr><td className="muted">{tf('None')}</td></tr>}</tbody></table></div></div></div>;
}

// ---------- the supervisor: steps waiting for a signature, one card each, made for a phone
function QueueCard({ x, reload }: { x: any; reload: () => void }) {
  const { lang } = useApp(), tf = useFacT(), td = useFacD(), [marks, setMarks] = useState<Record<string, number>>({}), [note, setNote] = useState(''), { err, busy, run } = useRun(reload), all = (x.rubric as string[]).every((n) => marks[n] != null);
  return <div className="card facq" data-case={x.case_id}><div className="row"><b className="grow">{nm({ name: x.student, name_ar: x.student_ar }, lang)}</b>{x.grp && <span className="chip">{tf('Group')} {x.grp}</span>}</div>
    <p>{td(x.requirement)} · <b>{tf('Step')} {x.step + 1} / {x.steps}: {td(x.step_name)}</b></p>
    <p className="muted">{x.patient ? `${tf('Patient')}: ${x.patient} · ${tf('File')} #${x.file_no}` : tf('No patient on this case yet')} · {tf('Asked')} {fmtDateTime(x.asked_at)}</p>{x.asked_note && <p className="facnote">“{x.asked_note}”</p>}
    <div className="facrubric">{(x.rubric as string[]).map((n) => <div key={n} className="row"><span className="grow">{td(n)}</span><span className="facmarks" role="group" aria-label={td(n)}>{[0, 1, 2, 3, 4].map((v) => <button key={v} type="button" className={`btn small${marks[n] === v ? ' primary' : ''}`} aria-pressed={marks[n] === v} onClick={() => setMarks({ ...marks, [n]: v })}>{v}</button>)}</span></div>)}
      <small className="muted">{tf('0 is not acceptable, 4 is excellent. The grade of the step is worked out from these marks.')}</small></div>
    <input className="input" placeholder={tf('Note (needed to send the step back)')} aria-label={tf('Note (needed to send the step back)')} value={note} onChange={(e) => setNote(e.target.value)} /><FErr msg={err} />
    <div className="row"><button className="btn" data-act="return" disabled={busy || !note.trim()} onClick={() => run(() => api(`/api/faculty/cases/${x.case_id}/return`, { method: 'POST', body: { step: x.step, note } }))}>{tf('Send back')}</button><span className="grow" />
      <button className="btn primary" data-act="sign" disabled={busy || !all} onClick={() => run(() => api(`/api/faculty/cases/${x.case_id}/sign`, { method: 'POST', body: { step: x.step, rubric: marks, note } }))}>{tf('Sign the step')}</button></div></div>;
}
function SignQueue() {
  const tf = useFacT(), td = useFacD(), d = useLoad<any[]>('/api/faculty/queue'), s = useLoad<any[]>('/api/faculty/summaries'), [text, setText] = useState<Record<string, string>>({}), { err, busy, run } = useRun(() => s.reload());
  const due = (s.data ?? []).filter((x) => !x.summary);
  return <div className="facqueue"><p className="muted">{tf('Steps a student asked you to check. Sign with a mark for each line, or send the step back with a note. The student cannot start the next step before you sign.')}</p>
    <SupervisorLabOrders waitingOnly />
    {(d.data ?? []).map((x) => <QueueCard key={`${x.case_id}:${x.step}`} x={x} reload={() => d.reload()} />)}{d.data && !d.data.length && <div className="banner ok">{tf('Nothing is waiting for your signature.')}</div>}
    {due.length > 0 && <><h3>{tf('Finished cases waiting for a treatment summary')}</h3><FErr msg={err} />{due.map((x) => <div key={x.id} className="card facq"><b>{x.patient} · {td(x.requirement)}</b>
      <p className="muted">{tf('Student')}: {x.student}{x.source_clinic ? ` · ${tf('Referred by')} ${x.source_clinic}: ${tf('this summary is sent to that clinic')}` : ''}</p>
      <textarea className="input" rows={3} aria-label={tf('Treatment summary')} placeholder={tf('What was done, and what the patient should do next')} value={text[x.id] ?? ''} onChange={(e) => setText({ ...text, [x.id]: e.target.value })} />
      <div className="row"><span className="grow" /><button className="btn primary" data-act="summary" disabled={busy || (text[x.id] ?? '').trim().length < 10} onClick={() => run(() => api(`/api/faculty/intake/${x.id}/summary`, { method: 'POST', body: { text: text[x.id] } }))}>{tf('Sign the summary')}</button></div></div>)}</>}</div>;
}

// ---------- the screening clinic
function Screening() {
  const tf = useFacT(), td = useFacD(), d = useLoad<any[]>('/api/faculty/intake'), reqs = useLoad<any[]>('/api/faculty/requirements').data ?? [], [act, setAct] = useState<{ kind: 'new' | 'screen' | 'assign' | 'decline'; row?: any } | null>(null), done = () => { setAct(null); d.reload(); };
  return <div className="col"><div className="row"><p className="muted grow">{tf('Patients come here first: from the street, or referred by a linked clinic. After screening, the patient waits for a student who still needs that kind of case.')}</p>
      <button className="btn primary" data-act="intake-new" onClick={() => setAct({ kind: 'new' })}>+ {tf('New patient at screening')}</button></div>
    <div className="card"><table className="mini facintake"><thead><tr><th>#</th><th>{tf('Patient')}</th><th>{tf('Needs')}</th><th>{tf('Status')}</th><th>{tf('From')}</th><th>{tf('Student')}</th><th /></tr></thead><tbody>
      {(d.data ?? []).map((r) => <tr key={r.id} data-intake={r.number}><td className="num">{r.number}</td><td><b>{r.patient}</b><br /><small className="muted">{r.sex ? tf(r.sex) : ''}{r.birth_year ? ` · ${r.birth_year}` : ''}{r.file_no ? ` · ${tf('File')} #${r.file_no}` : ` · ${tf('no file yet')}`}</small></td>
        <td>{r.requirement ? <>{td(r.department)} · {td(r.requirement)}</> : <span className="muted">{r.reason || r.note || tf('Not screened yet')}</span>}{r.free_program ? <><br /><span className="chip green">{td(r.free_program)}</span></> : Number(r.fee) > 0 ? <><br /><small className="muted">{tf('Fee')} {money(r.fee)} EGP</small></> : null}</td>
        <td><span className={`chip ${STATE_CHIP[r.status]}`}>{tf(STATE_TEXT[r.status])}</span></td><td>{r.referred ? <><span className="chip blue">{tf('Referred')}</span><br /><small className="muted">{r.source_clinic} · {r.source_dentist}</small></> : <small className="muted">{tf('Walk in')}</small>}</td><td>{r.student ?? ''}</td>
        <td className="facacts">{r.status === 'received' && <button className="btn small primary" data-act="screen" onClick={() => setAct({ kind: 'screen', row: r })}>{tf('Screen')}</button>}{r.status === 'screened' && <button className="btn small primary" data-act="assign" onClick={() => setAct({ kind: 'assign', row: r })}>{tf('Give to a student')}</button>}
          {['received', 'screened'].includes(r.status) && <button className="btn small" data-act="decline" onClick={() => setAct({ kind: 'decline', row: r })}>{tf('Not accepted')}</button>}</td></tr>)}
      {d.data && !d.data.length && <tr><td colSpan={7} className="muted">{tf('No patient at the screening clinic yet')}</td></tr>}</tbody></table></div>
    {act?.kind === 'new' && <IntakeForm reqs={reqs} onClose={() => setAct(null)} done={done} />}{act?.kind === 'screen' && <IntakeForm reqs={reqs} row={act.row} onClose={() => setAct(null)} done={done} />}
    {act?.kind === 'assign' && <AssignBox row={act.row} onClose={() => setAct(null)} done={done} />}{act?.kind === 'decline' && <DeclineBox row={act.row} onClose={() => setAct(null)} done={done} />}</div>;
}
function IntakeForm({ row, reqs, onClose, done }: { row?: any; reqs: any[]; onClose: () => void; done: () => void }) {
  const tf = useFacT(), td = useFacD(), [v, setV] = useState<any>({ p_sex: '', requirement_id: row?.requirement_id ?? '', fee: row?.fee ?? '', free_program: row?.free_program ?? '', research_consent: false }), [pt, setPt] = useState<any>(null), { err, busy, run } = useRun(done), set = (k: string, x: any) => setV({ ...v, [k]: x });
  const save = () => run(() => row ? api(`/api/faculty/intake/${row.id}/screen`, { method: 'POST', body: v }) : api('/api/faculty/intake', { method: 'POST', body: { ...v, patient_id: pt?.id } }));
  return <Modal title={row ? `${tf('Screening')} · #${row.number} ${row.patient}` : tf('New patient at screening')} onClose={onClose}>
    {row ? <>{row.referred && <div className="banner ok">{tf('Referred by')} <b>{row.source_clinic}</b> · {row.source_dentist}<br />{tf('Reason')}: {row.reason}</div>}
        <p className="muted">{row.patient}{row.sex ? ` · ${tf(row.sex)}` : ''}{row.birth_year ? ` · ${row.birth_year}` : ''}{row.phone ? <> · <span dir="ltr">{row.phone}</span></> : ''}{!row.file_no && ` · ${tf('A patient file is opened when you save.')}`}</p></>
      : <>{pt ? <div className="banner ok">{pt.full_name} · {tf('File')} #{pt.file_no} <button type="button" className="btn small" onClick={() => setPt(null)}>{tf('Change')}</button></div> : <><Field label={tf('A patient who already has a file here')}><PatientPicker onPick={setPt} /></Field>
        <p className="muted">{tf('Or a new person:')}</p><div className="grid2"><Field label={tf('Name')}><input className="input" value={v.p_name ?? ''} onChange={(e) => set('p_name', e.target.value)} /></Field>
          <Field label={tf('Sex')}><select className="input" value={v.p_sex} onChange={(e) => set('p_sex', e.target.value)}><option value="">{tf('Choose')}</option><option value="male">{tf('male')}</option><option value="female">{tf('female')}</option></select></Field>
          <Field label={tf('Year of birth')}><input className="input" type="number" dir="ltr" value={v.p_birth_year ?? ''} onChange={(e) => set('p_birth_year', e.target.value)} /></Field><Field label={tf('Mobile number')}><input className="input" dir="ltr" placeholder="+201001234567" value={v.p_phone ?? ''} onChange={(e) => set('p_phone', e.target.value)} /></Field></div></>}</>}
    <Field label={row ? tf('Treatment the patient needs') : tf('Treatment the patient needs (leave empty if not screened yet)')}><select className="input" data-f="requirement" value={v.requirement_id} onChange={(e) => set('requirement_id', e.target.value)}><option value="">{tf('Choose')}</option>{reqs.map((r) => <option key={r.id} value={r.id}>{td(r.department)} · {td(r.title)}{r.level ? ` (${td(r.level)})` : ''}</option>)}</select></Field>
    <div className="grid2"><Field label={`${tf('Fee')} (EGP)`}><input className="input" type="number" dir="ltr" value={v.fee} onChange={(e) => set('fee', e.target.value)} /></Field><Field label={tf('Free treatment programme (if any)')}><input className="input" value={v.free_program} onChange={(e) => set('free_program', e.target.value)} /></Field></div>
    <label className="row"><input type="checkbox" checked={v.research_consent} onChange={(e) => set('research_consent', e.target.checked)} /> {tf('The patient agreed that pictures without the name may be used in approved research')}</label>
    <small className="muted">{tf('The fee is a record here. The invoice itself is made in Finances.')}</small><FErr msg={err} />
    <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{tf('Cancel')}</button><button className="btn primary" data-act="intake-save" disabled={busy || (row ? !v.requirement_id : !pt && !(v.p_name ?? '').trim())} onClick={save}>{tf('Save')}</button></div></Modal>;
}
function AssignBox({ row, onClose, done }: { row: any; onClose: () => void; done: () => void }) {
  const tf = useFacT(), td = useFacD(), p = useLoad<any[]>(`/api/faculty/intake/${row.id}/propose`), [st, setSt] = useState(''), [day, setDay] = useState(''), { err, busy, run } = useRun(done);
  return <Modal title={`${tf('Give to a student')} · #${row.number} ${row.patient}`} onClose={onClose}><p>{td(row.department)} · <b>{td(row.requirement)}</b></p>
    <p className="muted">{tf('Students of the right year who still need this kind of case. The one with the fewest cases is first.')}</p>
    <table className="mini facpropose"><thead><tr><th /><th>{tf('Student')}</th><th>{tf('Group')}</th><th>{tf('Done')}</th><th>{tf('Running')}</th><th>{tf('Still needs')}</th></tr></thead><tbody>
      {(p.data ?? []).map((s, i) => <tr key={s.student_id} className="rowlink" onClick={() => setSt(s.student_id)}><td><input type="radio" name="st" aria-label={s.name} checked={st === s.student_id} onChange={() => setSt(s.student_id)} /></td><td>{s.name}{i === 0 && <> <span className="chip green">{tf('Proposed')}</span></>}</td><td>{s.grp}</td><td className="num">{s.done}</td><td className="num">{s.running}</td><td className="num">{s.still_needs} / {s.quota}</td></tr>)}
      {p.data && !p.data.length && <tr><td colSpan={6} className="muted">{tf('No student needs this kind of case now')}</td></tr>}</tbody></table>
    <Field label={tf('Session day (optional)')}><input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field><FErr msg={err || p.error} />
    <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{tf('Cancel')}</button><button className="btn primary" data-act="assign-save" disabled={busy || !st} onClick={() => run(() => api(`/api/faculty/intake/${row.id}/assign`, { method: 'POST', body: { student_id: st, session_on: day || null } }))}>{tf('Give to this student')}</button></div></Modal>;
}
function DeclineBox({ row, onClose, done }: { row: any; onClose: () => void; done: () => void }) {
  const tf = useFacT(), td = useFacD(), [reason, setReason] = useState(''), { err, busy, run } = useRun(done);
  return <Modal title={`${tf('Not accepted')} · #${row.number} ${row.patient}`} onClose={onClose}><Field label={tf('Reason')}><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    {row.referred && <small className="muted">{tf('The referring clinic sees that the patient was not accepted, not the reason.')}</small>}<FErr msg={err} />
    <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{tf('Cancel')}</button><button className="btn primary" disabled={busy || !reason.trim()} onClick={() => run(() => api(`/api/faculty/intake/${row.id}/decline`, { method: 'POST', body: { reason } }))}>{tf('Save')}</button></div></Modal>;
}

// ---------- sessions: attendance and materials
const MARKS = ['present', 'late', 'absent', 'excused'];
function Sessions() {
  const { can } = useApp(), tf = useFacT(), td = useFacD(), [day, setDay] = useState(cairoDay()), d = useLoad<any[]>(`/api/faculty/attendance?day=${day}`, [day]), [marks, setMarks] = useState<Record<string, string>>({}), [saved, setSaved] = useState(''), students = useRows('fac-students'), clinics = useRows('fac-clinics');
  const { err, busy, run } = useRun(() => { setMarks({}); d.reload(); }), cur = (r: any) => marks[r.student_id] ?? r.status ?? '';
  const save = async () => { const list = (d.data ?? []).filter((r) => cur(r)).map((r) => ({ student_id: r.student_id, status: cur(r) })); const r = await run(() => api('/api/faculty/attendance', { method: 'POST', body: { session_on: day, marks: list } })); if (r) setSaved(`${r.saved}`); };
  return <div className="col"><div className="card"><div className="row"><h3 className="grow">{tf('Attendance of the session')}</h3><input className="input" type="date" aria-label={tf('Session day')} style={{ width: 170 }} value={day} onChange={(e) => { setDay(e.target.value); setSaved(''); }} /></div>
      <table className="mini facatt"><thead><tr><th>{tf('Student')}</th><th>{tf('Group')}</th><th>{tf('Mark')}</th></tr></thead><tbody>{(d.data ?? []).map((r) => <tr key={r.student_id}><td>{r.name}</td><td>{r.grp}</td>
        <td><span role="group" aria-label={r.name}>{MARKS.map((m) => <button key={m} type="button" className={`btn small${cur(r) === m ? ' primary' : ''}`} aria-pressed={cur(r) === m} onClick={() => setMarks({ ...marks, [r.student_id]: m })}>{tf(m)}</button>)}</span></td></tr>)}
        {d.data && !d.data.length && <tr><td colSpan={3} className="muted">{tf('No students in your department or group')}</td></tr>}</tbody></table><FErr msg={err} />
      <div className="row">{saved && <span className="chip green">{tf('Saved')}: {saved}</span>}<span className="grow" /><button className="btn primary" data-act="att-save" disabled={busy || !(d.data ?? []).some((r) => cur(r))} onClick={save}>{tf('Save the attendance')}</button></div></div>
    <h3>{tf('Materials issued to students')}</h3><p className="muted">{tf('A plain record of what each student received in a session. It does not change the stock module.')}</p>
    <Crud id="facmaterials" res="fac-materials" noun="Material issued" manage={can('faculty.manage') || can('faculty.supervise')} del={can('faculty.manage')}
      columns={[{ key: 'session_on', label: tf('Session day'), render: (r) => (r.session_on ? cairoDay(r.session_on) : '') }, { key: 'student', label: tf('Student') }, { key: 'item', label: tf('Item') }, { key: 'qty', label: tf('Quantity'), end: true, render: (r) => `${Number(r.qty)} ${r.unit ?? ''}` }, { key: 'clinic', label: tf('Teaching clinic') }]}
      fields={[{ n: 'student_id', label: tf('Student'), type: 'select', req: true, options: students.map((s) => ({ value: s.id, label: s.name })) }, { n: 'item', label: tf('Item'), req: true }, { n: 'qty', label: tf('Quantity'), type: 'number' }, { n: 'unit', label: tf('Unit') }, { n: 'session_on', label: tf('Session day'), type: 'date' }, { n: 'clinic_id', label: tf('Teaching clinic'), type: 'select', options: clinics.map((c) => ({ value: c.id, label: c.name })) }, { n: 'note', label: tf('Note'), full: true }]} /></div>;
}

// ---------- structure: lists kept by the dean or the administrator
function Structure() {
  const tf = useFacT(), td = useFacD(), { lang } = useApp(), [tab, setTab] = useState('Departments'), people = useLoad<any[]>('/api/faculty/people'), deps = useRows('fac-departments'), groups = useRows('fac-groups');
  const who = (people.data ?? []).map((u) => ({ value: u.id, label: `${nm(u, lang)} · ${u.email}` })), depOpts = deps.map((x) => ({ value: x.name, label: nm(x, lang) })), grpOpts = groups.map((g) => ({ value: g.name, label: g.name }));
  return <div className="col"><FTabs tabs={['Departments', 'Teaching clinics', 'Academic years', 'Groups', 'Roles of the staff', 'Students and their logins']} tab={tab} setTab={setTab} />
    {tab === 'Departments' && <Crud id="facdeps" res="fac-departments" noun="Department" dateRange={false} manage del columns={[{ key: 'name', label: tf('Name') }, { key: 'name_ar', label: tf('Arabic name') }, { key: 'note', label: tf('Note') }]} fields={[{ n: 'name', label: tf('Name'), req: true }, { n: 'name_ar', label: tf('Arabic name'), rtl: true }, { n: 'note', label: tf('Note'), full: true }]} />}
    {tab === 'Teaching clinics' && <Crud id="facclinics" res="fac-clinics" noun="Teaching clinic" dateRange={false} manage del columns={[{ key: 'name', label: tf('Name') }, { key: 'department', label: tf('Department') }, { key: 'chairs', label: tf('Chairs'), end: true }]}
      fields={[{ n: 'name', label: tf('Name'), req: true }, { n: 'name_ar', label: tf('Arabic name'), rtl: true }, { n: 'department', label: tf('Department'), type: 'select', options: depOpts }, { n: 'chairs', label: tf('Chairs'), type: 'number' }]} />}
    {tab === 'Academic years' && <Crud id="facyears" res="fac-years" noun="Academic year" dateRange={false} manage del columns={[{ key: 'name', label: tf('Name') }, { key: 'starts_on', label: tf('Starts'), render: (r) => (r.starts_on ? cairoDay(r.starts_on) : '') }, { key: 'ends_on', label: tf('Ends'), render: (r) => (r.ends_on ? cairoDay(r.ends_on) : '') }, { key: 'is_current', label: tf('Current'), render: (r) => (r.is_current ? <span className="chip green">{tf('Current')}</span> : '') }]}
      fields={[{ n: 'name', label: tf('Name'), req: true, hint: '2026/2027' }, { n: 'starts_on', label: tf('Starts'), type: 'date' }, { n: 'ends_on', label: tf('Ends'), type: 'date' }, { n: 'is_current', label: tf('Current'), type: 'check' }]} />}
    {tab === 'Groups' && <Crud id="facgroups" res="fac-groups" noun="Group" dateRange={false} manage del columns={[{ key: 'name', label: tf('Name') }, { key: 'level', label: tf('Year') }, { key: 'year_name', label: tf('Academic year') }]} fields={[{ n: 'name', label: tf('Name'), req: true }, { n: 'level', label: tf('Year'), hint: 'Fourth year' }, { n: 'year_name', label: tf('Academic year') }]} />}
    {tab === 'Roles of the staff' && <><p className="muted">{tf('The role decides what a member of staff sees: the dean everything, a head one department, a supervisor one department and, when a group is written, only that group. Make the login first in Settings, Users.')}</p>
      <Crud id="facstaff" res="fac-staff" noun="Role" dateRange={false} manage del columns={[{ key: 'user', label: tf('Name') }, { key: 'email', label: tf('Email') }, { key: 'role', label: tf('Role'), render: (r) => tf(ROLE_TEXT[r.role]) }, { key: 'department', label: tf('Department') }, { key: 'grp', label: tf('Group') }]}
        fields={[{ n: 'user_id', label: tf('Login'), type: 'select', req: true, options: who }, { n: 'role', label: tf('Role'), type: 'select', req: true, options: ['dean', 'head', 'supervisor', 'screening'].map((r) => ({ value: r, label: tf(ROLE_TEXT[r]) })) }, { n: 'department', label: tf('Department'), type: 'select', options: depOpts }, { n: 'grp', label: tf('Group'), type: 'select', options: grpOpts }]} /></>}
    {tab === 'Students and their logins' && <><p className="muted">{tf('A student with a login sees only their own logbook. Make the login in Settings, Users, in the group Student, then choose it here.')}</p>
      <Crud id="facstudentlogins" res="fac-students" noun="Student" dateRange={false} manage del columns={[{ key: 'name', label: tf('Name') }, { key: 'student_no', label: tf('Student number') }, { key: 'kind', label: tf('Type'), render: (r) => tf(r.kind ?? 'student') }, { key: 'level', label: tf('Year') }, { key: 'grp', label: tf('Group') }, { key: 'login', label: tf('Login'), render: (r) => r.login ?? <span className="muted">{tf('No login')}</span> }]}
        fields={[{ n: 'name', label: tf('Name'), req: true }, { n: 'name_ar', label: tf('Arabic name'), rtl: true }, { n: 'student_no', label: tf('Student number') }, { n: 'kind', label: tf('Type'), type: 'select', options: [{ value: 'student', label: tf('student') }, { value: 'intern', label: tf('intern') }] }, { n: 'level', label: tf('Year'), hint: 'Fourth year' }, { n: 'grp', label: tf('Group'), type: 'select', options: grpOpts }, { n: 'user_id', label: tf('Login'), type: 'select', options: who }]} /></>}</div>;
}

// ---------- the link with clinics: the faculty's side
function FacultyLink() {
  const { can } = useApp(), tf = useFacT(), td = useFacD(), d = useLoad<any>('/api/faculty/link'), { err, run } = useRun(() => d.reload());
  if (!d.data) return <p className="muted">{tf('Loading')}</p>;
  return <div className="grid2"><div className="card"><h3>{tf('Link code of this faculty')}</h3>
      {d.data.code ? <><div className="linkcode" dir="ltr">{d.data.code}</div><p className="muted">{tf('Give this code to a clinic that uses Dental Hub. The clinic types it on your card in Associates, and can then refer a patient to your screening clinic. You receive the name, sex, year of birth and mobile number of the patient, the reason and the name of the dentist. Nothing else.')}</p>
        {can('faculty.manage') && <button className="btn" onClick={() => run(() => api('/api/faculty/link/regenerate', { method: 'POST' }))}>{tf('Make a new code')}</button>}<small className="muted"> {tf('A new code does not cut clinics that are already linked.')}</small></> : <p className="muted">{tf('Only the dean or the administrator can see the link code.')}</p>}<FErr msg={err} /></div>
    <div className="card"><h3>{tf('Linked clinics')}</h3><table className="mini"><thead><tr><th>{tf('Clinic')}</th><th>{tf('Since')}</th><th>{tf('Referrals')}</th><th /></tr></thead><tbody>
      {d.data.clinics.map((c: any) => <tr key={c.id}><td>{c.clinic_name}</td><td>{cairoDay(c.created_at)}</td><td className="num">{c.referrals}</td><td>{c.unlinked_at ? <small className="muted">{tf('Ended on')} {cairoDay(c.unlinked_at)} · {td(c.unlinked_by ?? '')}</small> : can('faculty.manage') ? <button className="btn" data-act="fac-unlink" onClick={() => run(() => api(`/api/faculty/links/${c.id}/unlink`, { method: 'POST' }))}>{tf('End the link')}</button> : null}</td></tr>)}
      {!d.data.clinics.length && <tr><td colSpan={4} className="muted">{tf('No clinic is linked yet')}</td></tr>}</tbody></table>
      <small className="muted">{tf('What goes back to the clinic: the state of the referral (received, screened, given to a student, in treatment, finished) and, at the end, the summary the supervisor signs.')}</small></div></div>;
}

// ---------- reports for the dean and the departments, and the research export
function Reports() {
  const { can, lang } = useApp(), tf = useFacT(), td = useFacD(), d = useLoad<any>('/api/faculty/reports');
  if (!d.data) return <p className="muted">{d.error ? tf(d.error) : tf('Loading')}</p>;
  const r = d.data;
  return <div className="col">{r.departments && <p className="muted">{tf('These numbers cover your department only')}: <b>{r.departments.map((x: string) => td(x)).join(', ')}</b></p>}
    <div className="grid3"><div className="card"><h3>{tf('Students furthest behind')}</h3><table className="mini"><tbody>{r.behind.map((x: any, i: number) => <tr key={i}><td>{(lang === 'ar' && x.student_ar) || x.student}</td><td className="num">{x.done} / {x.required}</td><td className="num">{x.percent ?? 0}%</td></tr>)}</tbody></table></div>
      <div className="card"><h3>{tf('Supervisor load')}</h3><table className="mini"><tbody>{r.supervisors.map((x: any) => <tr key={x.supervisor}><td>{x.supervisor}</td><td className="num">{x.cases}</td><td className="num">{x.open} {tf('open')}</td></tr>)}{!r.supervisors.length && <tr><td className="muted">{tf('None')}</td></tr>}</tbody></table></div>
      <div className="card"><h3>{tf('Patients waiting, per department')}</h3><table className="mini"><thead><tr><th>{tf('Department')}</th><th>{tf('To screen')}</th><th>{tf('Waiting for a student')}</th><th>{tf('Oldest')}</th></tr></thead><tbody>{r.patients_waiting.map((x: any) => <tr key={x.department}><td>{x.department ? td(x.department) : tf('Not screened yet')}</td><td className="num">{x.to_screen}</td><td className="num">{x.to_assign}</td><td>{x.oldest ? cairoDay(x.oldest) : ''}</td></tr>)}{!r.patients_waiting.length && <tr><td className="muted">{tf('None')}</td></tr>}</tbody></table></div></div>
    <div className="grid2"><div className="card"><h3>{tf('Attendance')}</h3><table className="mini"><thead><tr><th>{tf('Student')}</th><th>{tf('Group')}</th><th>{tf('present')}</th><th>{tf('late')}</th><th>{tf('absent')}</th><th>{tf('excused')}</th></tr></thead><tbody>{r.attendance.map((x: any, i: number) => <tr key={i}><td>{(lang === 'ar' && x.student_ar) || x.student}</td><td>{x.grp}</td><td className="num">{x.present}</td><td className="num">{x.late}</td><td className="num">{x.absent}</td><td className="num">{x.excused}</td></tr>)}{!r.attendance.length && <tr><td className="muted">{tf('None')}</td></tr>}</tbody></table></div>
      {r.fees && <div className="card"><h3>{tf('Fees and free treatment')}</h3><p>{tf('Patients who pay')}: <b className="num">{r.fees.paying_patients}</b> · {tf('Fees recorded')}: <b className="num">{money(r.fees.fees)}</b> EGP · {tf('Free patients')}: <b className="num">{r.fees.free_patients}</b></p>
        <table className="mini"><tbody>{r.programs.map((x: any) => <tr key={x.program}><td>{td(x.program)}</td><td className="num">{x.patients}</td></tr>)}</tbody></table></div>}</div>
    {can('faculty.research') && r.role === 'all' && <ResearchBox />}</div>;
}
function ResearchBox() {
  const tf = useFacT(), td = useFacD(), deps = useRows('fac-departments'), [v, setV] = useState<any>({ approval: '', department: '', from: '', to: '' }), [n, setN] = useState<number | null>(null), { err, busy, run } = useRun();
  const go = async () => { const out = await run(() => api('/api/faculty/research', { method: 'POST', body: v })); if (!out) return; setN(out.rows.length);
    const esc = (x: any) => { const s = String(x ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }, csv = [out.columns.join(','), ...out.rows.map((row: any) => out.columns.map((c: string) => esc(row[c])).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' })); a.download = 'faculty-research.csv'; a.click(); };
  return <div className="card facresearch"><h3>{tf('Export for approved research')}</h3>
    <p className="muted">{tf('The file has no name, no phone, no file number and no date finer than the year of birth and the month of the session. Students and patients appear as codes. Pictures are counted only for patients who agreed at screening; the pictures themselves are not in the file.')}</p>
    <div className="grid2"><Field label={tf('Reference of the approved research')}><input className="input" data-f="approval" value={v.approval} onChange={(e) => setV({ ...v, approval: e.target.value })} /></Field>
      <Field label={tf('Department')}><select className="input" value={v.department} onChange={(e) => setV({ ...v, department: e.target.value })}><option value="">{tf('All')}</option>{deps.map((x) => <option key={x.id} value={x.name}>{td(x.name)}</option>)}</select></Field>
      <Field label={tf('From')}><input className="input" type="date" value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} /></Field><Field label={tf('To')}><input className="input" type="date" value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} /></Field></div><FErr msg={err} />
    <div className="row">{n != null && <span className="chip green">{n} {tf('cases in the file')}</span>}<span className="grow" /><button className="btn primary" data-act="research" disabled={busy || v.approval.trim().length < 3} onClick={go}>{tf('Download the file')}</button></div>
    <small className="muted">{tf('Every export is written in the log with the reference.')}</small></div>;
}

// ---------- the clinic's side: the faculty as a partner, and referring a patient to it
function PartnerLinkBox({ row, changed }: { row: any; changed: () => void }) {
  // The form stays open after linking, so this box keeps what it just did instead of waiting for the list.
  const { can } = useApp(), tf = useFacT(), [code, setCode] = useState(''), [now, setNow] = useState<{ linked: boolean; name?: string } | null>(null), { err, run } = useRun();
  if (!row.id) return null;
  const linked = now ? now.linked : row.hub_linked, name = now?.name ?? row.hub_name;
  const link = async () => { const r = await run(() => api(`/api/fac-partners/${row.id}/hub-link`, { method: 'POST', body: { code } })); if (r) { setNow({ linked: true, name: r.faculty }); setCode(''); changed(); } };
  const unlink = async () => { const r = await run(() => api(`/api/fac-partners/${row.id}/hub-link`, { method: 'DELETE' })); if (r) { setNow({ linked: false }); changed(); } };
  return <div className="lablink"><b>{tf('Faculty on the hub')}</b>
    {linked ? <div className="banner ok">{tf('Linked on the hub to')} <b>{name}</b>. {tf('A dentist can now refer a patient to its screening clinic.')}{can('associates.manage') && <> <button type="button" className="btn" data-act="partner-unlink" onClick={unlink}>{tf('End the link')}</button></>}</div>
      : can('associates.manage') ? <><small className="muted">{tf('Ask the faculty for its link code (Faculty, Linked clinics) and type it here.')}</small><div className="row"><input className="input" dir="ltr" placeholder="ABCD-EFGH" aria-label={tf('Link code of the faculty')} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <button type="button" className="btn primary" data-act="partner-link" disabled={code.trim().length < 6} onClick={link}>{tf('Link this faculty')}</button></div></> : <small className="muted">{tf('Not linked on the hub')}</small>}<FErr msg={err} /></div>;
}
function ReferBox({ partners, onClose, done }: { partners: any[]; onClose: () => void; done: () => void }) {
  const tf = useFacT(), td = useFacD(), [pt, setPt] = useState<any>(null), [partner, setPartner] = useState(partners[0]?.id ?? ''), [reason, setReason] = useState(''), [facts, setFacts] = useState<any>(null), [ok, setOk] = useState(false), { err, busy, run } = useRun();
  const show = async () => { const f = await run(() => api(`/api/faculty-referrals/facts?patient_id=${pt.id}&partner_id=${partner}`)); if (f) setFacts(f); };
  const send = async () => { const r = await run(() => api('/api/faculty-referrals', { method: 'POST', body: { patient_id: pt.id, partner_id: partner, reason, confirm: true } })); if (r) done(); };
  const c = facts?.crosses, line = (k: string, v: any) => <tr key={k}><td>{tf(k)}</td><td><b dir="auto">{v || tf('Not on file')}</b></td></tr>;
  return <Modal title={tf('Refer a patient to a faculty')} onClose={onClose}>
    {!facts ? <>{pt ? <div className="banner ok">{pt.full_name} · {tf('File')} #{pt.file_no} <button type="button" className="btn small" onClick={() => setPt(null)}>{tf('Change')}</button></div> : <Field label={tf('Patient')}><PatientPicker onPick={setPt} autoFocus /></Field>}
        <Field label={tf('Faculty')}><select className="input" value={partner} onChange={(e) => setPartner(e.target.value)}>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label={tf('Reason of the referral')}><textarea className="input" rows={3} data-f="reason" value={reason} onChange={(e) => setReason(e.target.value)} /></Field><FErr msg={err} />
        <div className="row"><span className="grow" /><button className="btn" onClick={onClose}>{tf('Cancel')}</button><button className="btn primary" data-act="refer-show" disabled={busy || !pt || !partner || reason.trim().length < 3} onClick={show}>{tf('Show what will be sent')}</button></div></>
      : <><p>{tf('This is everything that will be sent to')} <b>{facts.faculty}</b>:</p>
        <table className="mini faccross"><tbody>{line('Name', c.name)}{line('Sex', c.sex ? tf(c.sex) : '')}{line('Year of birth', c.birth_year)}{line('Mobile number', c.mobile)}{line('Reason of the referral', reason)}{line('Referring dentist', c.dentist)}</tbody></table>
        <p className="muted">{tf('This stays in your clinic and is not sent')}:</p><ul className="facstays">{facts.stays.map((s: string) => <li key={s}>{tf(s)}</li>)}</ul>
        <label className="row"><input type="checkbox" data-f="confirm" checked={ok} onChange={(e) => setOk(e.target.checked)} /> {tf('I read the list and I confirm sending it')}</label><FErr msg={err} />
        <div className="row"><button className="btn" onClick={() => setFacts(null)}>{tf('Back')}</button><span className="grow" /><button className="btn primary" data-act="refer-send" disabled={busy || !ok} onClick={send}>{tf('Send the referral')}</button></div></>}</Modal>;
}
/** In Associates (clinic side): the faculties this clinic works with, the link code box, and the referrals sent with their live state. */
export function FacultyPartnersTab() {
  const { can } = useApp(), tf = useFacT(), td = useFacD(), [key, setKey] = useState(0), partners = useRows('fac-partners', {}, [key]), refs = useLoad<any[]>(can('faculty.refer') ? '/api/faculty-referrals' : null, [key]), [refer, setRefer] = useState(false), linked = partners.filter((p) => p.hub_linked);
  return <div className="col"><p className="muted">{tf('A teaching faculty that uses Dental Hub can receive a patient you refer to its screening clinic, for example a case this clinic cannot treat. First add the faculty and type its link code.')}</p>
    <Crud id="facpartners" res="fac-partners" noun="Faculty" dateRange={false} manage={can('associates.manage')} del={can('associates.manage')} reloadKey={key} formExtra={(row) => <PartnerLinkBox row={row} changed={() => setKey((k) => k + 1)} />}
      columns={[{ key: 'name', label: tf('Name') }, { key: 'phone', label: tf('Phone') }, { key: 'hub_linked', label: tf('On the hub'), render: (r) => (r.hub_linked ? <span className="chip green">{tf('Linked')}: {r.hub_name}</span> : <span className="chip">{tf('Not linked')}</span>) }, { key: 'referrals', label: tf('Referrals'), end: true }]}
      fields={[{ n: 'name', label: tf('Name'), req: true }, { n: 'name_ar', label: tf('Arabic name'), rtl: true }, { n: 'phone', label: tf('Phone') }, { n: 'note', label: tf('Note'), full: true }]} />
    {can('faculty.refer') && <><div className="row"><h3 className="grow">{tf('Referrals sent to a faculty')}</h3><button className="btn primary" data-act="refer" disabled={!linked.length} onClick={() => setRefer(true)}>{tf('Refer a patient to a faculty')}</button></div>
      {!linked.length && <small className="muted">{tf('No faculty is linked yet, so nothing can be referred.')}</small>}
      <div className="card"><table className="mini facrefs"><thead><tr><th>#</th><th>{tf('Patient')}</th><th>{tf('Faculty')}</th><th>{tf('Reason')}</th><th>{tf('Dentist')}</th><th>{tf('State at the faculty')}</th><th>{tf('Summary from the faculty')}</th></tr></thead><tbody>
        {(refs.data ?? []).map((r) => <tr key={r.id} data-ref={r.number}><td className="num">{r.number}</td><td>{r.patient}<br /><small className="muted">{tf('File')} #{r.file_no}</small></td><td>{r.faculty}</td><td>{r.reason}</td><td>{r.dentist}</td>
          <td><span className={`chip ${STATE_CHIP[r.state]}`}>{tf(STATE_TEXT[r.state])}</span><br /><small className="muted">{fmtDateTime(r.state_at)}</small></td><td>{r.summary ? <>{r.summary}<br /><small className="muted">{tf('Signed by')} {r.summary_by} · {cairoDay(r.summary_at)}</small></> : <small className="muted">{tf('Comes when the treatment is finished')}</small>}</td></tr>)}
        {refs.data && !refs.data.length && <tr><td colSpan={7} className="muted">{tf('No referral yet')}</td></tr>}</tbody></table></div></>}
    {refer && <ReferBox partners={linked} onClose={() => setRefer(false)} done={() => { setRefer(false); setKey((k) => k + 1); }} />}</div>;
}
