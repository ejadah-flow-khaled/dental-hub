import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { STATUSES, addDays, api, cairoDay, cairoInstant, fmtDate, hm, nm, qs, useApp, useLoad } from '../lib';
import { Err, Field, Modal, PatientPicker, StatusChip, VisitChip } from '../ui/bits';

const FIRST = 8 * 60, SLOTS = 28;                       // 08:00 to 22:00 in half hours
const slotOf = (iso: string) => { const [h, m] = hm(iso).split(':').map(Number); return Math.floor((h * 60 + m - FIRST) / 30); };
const slotLabel = (i: number) => `${String(Math.floor((FIRST + i * 30) / 60)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;

export function AppointmentModal({ appt, draft, onClose, onSaved }: { appt?: any; draft?: any; onClose: () => void; onSaved: () => void }) {
  const { t, lang, lookups, can, me, branch } = useApp();
  const src = appt ?? draft ?? {};
  const [f, setF] = useState<any>({
    branch_id: src.branch_id || branch || me.branches[0]?.id, patient_id: src.patient_id ?? '', patient_name: src.patient_name ?? '', doctor_id: src.doctor_id ?? '', room_id: src.room_id ?? '', visit_type_id: src.visit_type_id ?? '',
    day: src.starts_at ? cairoDay(src.starts_at) : src.day ?? cairoDay(), time: src.starts_at ? hm(src.starts_at) : src.time ?? '10:00',
    minutes: src.starts_at && src.ends_at ? Math.round((+new Date(src.ends_at) - +new Date(src.starts_at)) / 60000) : 30, status: src.status ?? 'open', note: src.note ?? '',
  });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const canEdit = appt ? can('appointments.edit') : can('appointments.create');
  const rooms = lookups.rooms.filter((r: any) => r.branch_id === f.branch_id);
  const save = async (extra: any = {}) => {
    setBusy(true); setErr('');
    try {
      const starts_at = cairoInstant(f.day, f.time), ends_at = new Date(+new Date(starts_at) + f.minutes * 60000).toISOString();
      const body = canEdit ? { branch_id: f.branch_id, patient_id: f.patient_id || null, doctor_id: f.doctor_id || null, room_id: f.room_id || null, visit_type_id: f.visit_type_id || null, starts_at, ends_at, status: f.status, note: f.note, ...extra } : { status: f.status };
      if (appt) await api(`/api/appointments/${appt.id}`, { method: 'PATCH', body }); else await api('/api/appointments', { method: 'POST', body });
      onSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const del = async () => { try { await api(`/api/appointments/${appt.id}`, { method: 'DELETE' }); onSaved(); } catch (e: any) { setErr(e.message); } };
  return (
    <Modal title={t(appt ? 'Edit appointment' : 'New appointment')} onClose={onClose}>
      <Field label={t('Patient')}>
        {f.patient_id ? <div className="row"><b className="grow">{f.patient_name}</b>{canEdit && <button className="btn small" onClick={() => set('patient_id', '')}>{t('Edit')}</button>}{appt && <Link className="btn small" to={`/patients/${f.patient_id}`}>{t('Open file')}</Link>}</div>
          : <PatientPicker autoFocus onPick={(p) => setF((x: any) => ({ ...x, patient_id: p.id, patient_name: p.name }))} />}
      </Field>
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }} className="col">
        <div className="grid3">
          <Field label={t('Doctor')}><select className="input" value={f.doctor_id} onChange={(e) => set('doctor_id', e.target.value)}><option value=""></option>{lookups.doctors.map((d: any) => <option key={d.id} value={d.id}>{nm(d, lang)}</option>)}</select></Field>
          <Field label={t('Room')}><select className="input" value={f.room_id} onChange={(e) => set('room_id', e.target.value)}><option value=""></option>{rooms.map((r: any) => <option key={r.id} value={r.id}>{nm(r, lang)}</option>)}</select></Field>
          <Field label={t('Visit type')}><select className="input" value={f.visit_type_id} onChange={(e) => { const v = lookups.visitTypes.find((x: any) => x.id === e.target.value); setF((x: any) => ({ ...x, visit_type_id: e.target.value, minutes: appt ? x.minutes : v?.minutes ?? x.minutes })); }}><option value=""></option>{lookups.visitTypes.map((v: any) => <option key={v.id} value={v.id}>{nm(v, lang)}</option>)}</select></Field>
          <Field label={t('Day')}><input className="input" type="date" value={f.day} onChange={(e) => set('day', e.target.value)} /></Field>
          <Field label={t('Start')}><input className="input" type="time" step={1800} value={f.time} onChange={(e) => set('time', e.target.value)} /></Field>
          <Field label={t('Minutes')}><select className="input" value={f.minutes} onChange={(e) => set('minutes', Number(e.target.value))}>{[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
        </div>
        <Field label={t('Note')}><input className="input" value={f.note} onChange={(e) => set('note', e.target.value)} /></Field>
      </fieldset>
      <div><div className="muted" style={{ fontSize: 13, marginBottom: 4 }}>{t('Status')}</div><div className="filterchips">{STATUSES.map((s) => <button key={s} aria-pressed={f.status === s} onClick={() => set('status', s)}>{t(s)}</button>)}</div></div>
      <Err msg={err} />
      {err.includes('already has an appointment') && canEdit && <button className="btn" onClick={() => save({ allow_overlap: true })}>{t('Save')} +</button>}
      <div className="row">{appt && can('appointments.delete') && <button className="btn danger" onClick={del}>{t('Delete')}</button>}<span className="grow" /><button className="btn" onClick={onClose}>{t('Cancel')}</button><button className="btn primary" disabled={busy || (!f.patient_id && f.status !== 'note')} onClick={() => save()}>{t('Save')}</button></div>
    </Modal>
  );
}

export function CalendarPage() {
  const { t, lang, branch, me, lookups, can } = useApp();
  const [sp, setSp] = useSearchParams();
  const [day, setDay] = useState(cairoDay()), [view, setView] = useState<'Day' | 'Week' | 'Month' | 'List'>('Day'), [doctor, setDoctor] = useState(''), [room, setRoom] = useState(''), [patient, setPatient] = useState<any>(null);
  const [modal, setModal] = useState<any>(null), [over, setOver] = useState(''), [err, setErr] = useState('');
  const b = branch || me.branches[0]?.id;
  const rooms = useMemo(() => lookups.rooms.filter((r: any) => r.branch_id === b && (!room || r.id === room)), [lookups, b, room]);
  const monthStart = `${day.slice(0, 8)}01`;
  const [from, to] = view === 'Day' ? [day, day] : view === 'Week' ? [day, addDays(day, 6)] : view === 'Month' ? [monthStart, addDays(addDays(monthStart, 31).slice(0, 8) + '01', -1)] : [day, addDays(day, 13)];
  const { data, reload } = useLoad<any[]>(b ? `/api/appointments?${qs({ from, to, branch: b, doctor, room, patient: patient?.id })}` : null);
  useEffect(() => { if (sp.get('new')) { setModal({ draft: { branch_id: b, day } }); setSp({}, { replace: true }); } }, [sp]);
  const move = async (id: string, roomId: string, slot: number) => {
    const a = data?.find((x) => x.id === id); if (!a) return;
    const mins = Math.round((+new Date(a.ends_at) - +new Date(a.starts_at)) / 60000), starts_at = cairoInstant(day, slotLabel(slot));
    try { await api(`/api/appointments/${id}`, { method: 'PATCH', body: { room_id: roomId, starts_at, ends_at: new Date(+new Date(starts_at) + mins * 60000).toISOString() } }); setErr(''); } catch (e: any) { setErr(e.message); }
    reload();
  };
  const step = view === 'Month' ? 30 : view === 'Week' ? 7 : view === 'List' ? 14 : 1;
  const days = view === 'Week' ? Array.from({ length: 7 }, (_, i) => addDays(day, i)) : [];
  return (
    <div className="page">
      <div className="row">
        <h1>{t('Calendar')}</h1>
        <button className="btn" onClick={() => setDay(addDays(day, -step))} aria-label={t('Previous')}>{lang === 'ar' ? '›' : '‹'}</button>
        <button className="btn" onClick={() => setDay(cairoDay())}>{t('Today')}</button>
        <button className="btn" onClick={() => setDay(addDays(day, step))} aria-label={t('Next')}>{lang === 'ar' ? '‹' : '›'}</button>
        <input className="input" type="date" aria-label="Date" value={day} onChange={(e) => setDay(e.target.value || cairoDay())} />
        <b>{fmtDate(`${day}T12:00:00Z`, lang)}</b>
        <span className="grow" />
        <div className="filterchips">{(['Day', 'Week', 'Month', 'List'] as const).map((v) => <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>{t(v)}</button>)}</div>
      </div>
      <div className="row">
        {patient ? <span className="chip teal">{patient.name} <button className="btn ghost small" onClick={() => setPatient(null)} aria-label={t('Close')}>×</button></span> : <PatientPicker onPick={setPatient} placeholder={t('Patient')} />}
        <select className="input" aria-label={t('Room')} value={room} onChange={(e) => setRoom(e.target.value)}><option value="">{t('All rooms')}</option>{lookups.rooms.filter((r: any) => r.branch_id === b).map((r: any) => <option key={r.id} value={r.id}>{nm(r, lang)}</option>)}</select>
        <select className="input" aria-label={t('Doctor')} value={doctor} onChange={(e) => setDoctor(e.target.value)}><option value="">{t('All doctors')}</option>{lookups.doctors.map((d: any) => <option key={d.id} value={d.id}>{nm(d, lang)}</option>)}</select>
        <span className="grow" />
        {can('appointments.create') && <button className="btn primary" onClick={() => setModal({ draft: { branch_id: b, day } })}>+ {t('New appointment')}</button>}
      </div>
      {!branch && me.branches.length > 1 && <div className="banner warn">{t('Choose a branch to see its rooms')}: <b>{nm(me.branches[0], lang)}</b></div>}
      <Err msg={err} />
      {view === 'Day' && (
        <div className="cal" style={{ gridTemplateColumns: `58px repeat(${rooms.length}, minmax(150px, 1fr))`, gridTemplateRows: `auto repeat(${SLOTS}, 34px)` }}>
          <div className="head" style={{ gridColumn: 1, gridRow: 1, insetInlineStart: 0, zIndex: 4, borderInlineStart: 0 }} />
          {rooms.map((r: any, ci: number) => <div key={r.id} className="head" style={{ gridColumn: ci + 2, gridRow: 1 }}>{nm(r, lang)}<div className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{r.specialty}</div></div>)}
          {Array.from({ length: SLOTS }, (_, i) => <div key={`t${i}`} className="tcol num" style={{ gridColumn: 1, gridRow: i + 2 }}>{i % 2 === 0 ? slotLabel(i) : ''}</div>)}
          {rooms.map((r: any, ci: number) => Array.from({ length: SLOTS }, (_, i) => (
            <div key={`${r.id}-${i}`} className={`cell${i % 2 ? ' hour' : ''}${over === `${r.id}-${i}` ? ' over' : ''}`} style={{ gridColumn: ci + 2, gridRow: i + 2 }}
              onClick={() => can('appointments.create') && setModal({ draft: { branch_id: b, room_id: r.id, day, time: slotLabel(i) } })}
              onDragOver={(e) => { e.preventDefault(); setOver(`${r.id}-${i}`); }} onDragLeave={() => setOver('')}
              onDrop={(e) => { e.preventDefault(); setOver(''); move(e.dataTransfer.getData('text/plain'), r.id, i); }} />
          )))}
          {data?.map((a) => { const ci = rooms.findIndex((r: any) => r.id === a.room_id), s = slotOf(a.starts_at), span = Math.max(1, Math.round((+new Date(a.ends_at) - +new Date(a.starts_at)) / 1800000)); if (ci < 0 || s < 0 || s >= SLOTS) return null; return (
            <button key={a.id} className={`block s-${a.status}`} style={{ gridColumn: ci + 2, gridRow: `${s + 2} / span ${span}` }} draggable={can('appointments.edit')} onDragStart={(e) => e.dataTransfer.setData('text/plain', a.id)} onClick={() => setModal({ appt: a })} title={`${a.patient_name ?? a.note ?? ''} · ${a.doctor_name ?? ''} · ${t(a.status)}`}>
              <b>{a.medical_alert && <span className="alert med" style={{ height: 16, minWidth: 16, marginInlineEnd: 4 }} role="img" aria-label={t('Medical alert')}>!</span>}{a.unpaid && <span className="alert pay" style={{ height: 16, minWidth: 16, marginInlineEnd: 4 }} role="img" aria-label={t('Unpaid balance')}>£</span>}{a.patient_name ?? a.note}</b>
              {span > 1 && <span>{nm(a, lang, 'doctor_name')} · {(lang === 'ar' && a.visit_type_ar) || a.visit_type}</span>}
            </button>); })}
        </div>
      )}
      {view === 'Week' && (
        <div className="month" style={{ gridTemplateColumns: 'repeat(7, minmax(130px, 1fr))', overflowX: 'auto' }}>
          {days.map((d) => { const list = (data ?? []).filter((a) => cairoDay(a.starts_at) === d); return (
            <div key={d}><button className="btn ghost small" onClick={() => { setDay(d); setView('Day'); }}><b>{fmtDate(`${d}T12:00:00Z`, lang)}</b></button><div className="muted num" style={{ fontSize: 12 }}>{list.length} {t('appointments')}</div>
              <div className="col" style={{ gap: 3, marginTop: 6, maxHeight: 420, overflow: 'auto' }}>{list.slice(0, 60).map((a) => <button key={a.id} className={`block s-${a.status}`} style={{ margin: 0, cursor: 'pointer' }} onClick={() => setModal({ appt: a })}><b><span className="num">{hm(a.starts_at)}</span> {a.patient_name ?? a.note}</b></button>)}</div></div>); })}
        </div>
      )}
      {view === 'Month' && (
        <div className="month">
          {Array.from({ length: (new Date(`${monthStart}T12:00:00Z`).getUTCDay() + 1) % 7 }, (_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: Number(to.slice(8)) }, (_, i) => { const d = addDays(monthStart, i), list = (data ?? []).filter((a) => cairoDay(a.starts_at) === d), done = list.filter((a) => a.status === 'completed').length; return (
            <div key={d} style={d === cairoDay() ? { outline: '2px solid var(--accent)', outlineOffset: -2 } : undefined}><button className="btn ghost small num" onClick={() => { setDay(d); setView('Day'); }}><b>{i + 1}</b></button>
              {list.length > 0 && <div className="num" style={{ fontSize: 13 }}><b>{list.length}</b> {t('appointments')}<div className="muted">{done} {t('completed')}</div></div>}</div>); })}
        </div>
      )}
      {view === 'List' && (
        <div className="panel tablewrap"><table className="data"><thead><tr><th>{t('Day')}</th><th>{t('Time')}</th><th>{t('Patient')}</th><th>{t('Doctor')}</th><th>{t('Room')}</th><th>{t('Visit type')}</th><th>{t('Status')}</th></tr></thead>
          <tbody>{data?.map((a) => <tr key={a.id} className="click" tabIndex={0} onClick={() => setModal({ appt: a })} onKeyDown={(e) => e.key === 'Enter' && setModal({ appt: a })}><td className="num">{cairoDay(a.starts_at)}</td><td className="num">{hm(a.starts_at)} {hm(a.ends_at)}</td><td><b>{a.patient_name ?? a.note}</b></td><td>{nm(a, lang, 'doctor_name')}</td><td>{nm(a, lang, 'room_name')}</td><td><VisitChip a={a} /></td><td><StatusChip status={a.status} /></td></tr>)}
            {data && !data.length && <tr><td colSpan={7} className="muted">{t('No appointments')}</td></tr>}</tbody></table></div>
      )}
      {modal && <AppointmentModal appt={modal.appt} draft={modal.draft} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
    </div>
  );
}
