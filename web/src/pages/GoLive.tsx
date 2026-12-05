import { FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, Lang, api, fmtDateTime, makeT, srv, useApp, useLoad } from '../lib';

/** The three screens of going live: the first run set up, Settings Import, and Settings Go live. Arabic in web/src/ar_live.ts. */

const TYPES: [string, string][] = [['clinic', 'A clinic'], ['clinic_chain', 'A clinic chain (several branches)'], ['dental_lab', 'A dental lab'], ['radiology_centre', 'A radiology centre'], ['faculty', 'A dental faculty']];

// ---------- first run: the server has no organisation yet
export function SetupScreen() {
  const [lang, setLang] = useState<Lang>((localStorage.getItem('lang') as Lang) || 'en'), t = makeT(lang);
  const [state, setState] = useState<{ code_needed: boolean; sample_data_coming: boolean } | null>(null);
  const [f, setF] = useState({ type: 'clinic', name: '', name_ar: '', currency: 'EGP', timezone: 'Africa/Cairo', procedures: true, two_factor: true, setup_code: '' });
  const [b, setB] = useState({ name: '', name_ar: '', address: '', phone: '', code: '' });
  const [u, setU] = useState({ name: '', email: '', password: '', password2: '' });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; }, [lang]);
  useEffect(() => { api('/api/setup/state').then(setState).catch((e) => setErr(e.message)); }, []);
  const treats = f.type === 'clinic' || f.type === 'clinic_chain' || f.type === 'faculty';
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (u.password !== u.password2) { setErr(t('The two passwords are not the same')); return; }
    setBusy(true);
    try {
      const r = await api('/api/setup', { method: 'POST', body: { ...f, procedures: treats && f.procedures, branch: b, admin: { name: u.name, email: u.email, password: u.password } } });
      location.href = r.two_factor_next ? '/account' : '/settings?tab=Go%20live';
    } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  const inp = (v: string, set: (s: string) => void, extra: Record<string, any> = {}) => <input className="input" value={v} onChange={(e) => set(e.target.value)} {...extra} />;
  return (
    <div className="login setup">
      <form className="panel" onSubmit={submit} style={{ maxWidth: 640 }}>
        <div className="row"><h1 className="grow">{t('Set up Dental Hub')}</h1>
          <button type="button" className="btn small" onClick={() => { const l = lang === 'ar' ? 'en' : 'ar'; setLang(l); localStorage.setItem('lang', l); }}>{lang === 'ar' ? 'English' : 'العربية'}</button></div>
        <p className="muted">{t('This server has no organisation yet. Fill this page once: it makes your organisation, its first branch and the first IT user. Nothing else opens until it is done.')}</p>
        {state?.sample_data_coming && <div className="banner warn">{t('This server is set to load the sample data. Set up your own organisation only on a server without it.')}</div>}
        <h2>{t('Your organisation')}</h2>
        <label className="field">{t('Kind of organisation')}<select className="input" name="type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></label>
        <div className="grid2">
          <label className="field">{t('Name in English')}{inp(f.name, (s) => setF({ ...f, name: s }), { name: 'name', required: true, dir: 'ltr' })}</label>
          <label className="field">{t('Name in Arabic')}{inp(f.name_ar, (s) => setF({ ...f, name_ar: s }), { name: 'name_ar', dir: 'rtl' })}</label>
          <label className="field">{t('Currency')}{inp(f.currency, (s) => setF({ ...f, currency: s.toUpperCase() }), { name: 'currency', dir: 'ltr', maxLength: 3 })}</label>
          <label className="field">{t('Time zone')}{inp(f.timezone, (s) => setF({ ...f, timezone: s }), { name: 'timezone', dir: 'ltr' })}</label>
        </div>
        <h2>{t('First branch')}</h2>
        <div className="grid2">
          <label className="field">{t('Branch name')}{inp(b.name, (s) => setB({ ...b, name: s }), { name: 'branch_name', required: true })}</label>
          <label className="field">{t('Branch code (up to 6 letters)')}{inp(b.code, (s) => setB({ ...b, code: s.toUpperCase() }), { name: 'branch_code', dir: 'ltr', maxLength: 6 })}</label>
          <label className="field">{t('Address')}{inp(b.address, (s) => setB({ ...b, address: s }), { name: 'branch_address' })}</label>
          <label className="field">{t('Phone')}{inp(b.phone, (s) => setB({ ...b, phone: s }), { name: 'branch_phone', dir: 'ltr', inputMode: 'tel' })}</label>
        </div>
        <h2>{t('First IT user')}</h2>
        <p className="muted">{t('This person can do everything, adds the other users and finishes the go live list in Settings.')}</p>
        <div className="grid2">
          <label className="field">{t('Name')}{inp(u.name, (s) => setU({ ...u, name: s }), { name: 'admin_name', required: true })}</label>
          <label className="field">{t('Email')}{inp(u.email, (s) => setU({ ...u, email: s }), { name: 'admin_email', type: 'email', dir: 'ltr', required: true, autoComplete: 'username' })}</label>
          <label className="field">{t('Password')}{inp(u.password, (s) => setU({ ...u, password: s }), { name: 'admin_password', type: 'password', dir: 'ltr', required: true, autoComplete: 'new-password' })}<small className="muted">{t('At least 8 characters, with a letter and a digit')}</small></label>
          <label className="field">{t('The password again')}{inp(u.password2, (s) => setU({ ...u, password2: s }), { name: 'admin_password2', type: 'password', dir: 'ltr', required: true, autoComplete: 'new-password' })}</label>
        </div>
        <label className="row"><input type="checkbox" name="two_factor" checked={f.two_factor} onChange={(e) => setF({ ...f, two_factor: e.target.checked })} />{t('Set up two factor login for this user right after (recommended)')}</label>
        {treats && <label className="row"><input type="checkbox" name="procedures" checked={f.procedures} onChange={(e) => setF({ ...f, procedures: e.target.checked })} />{t('Start with the standard list of procedures, prices at 0 to fill in')}</label>}
        {state?.code_needed && <label className="field">{t('Set up code')}{inp(f.setup_code, (s) => setF({ ...f, setup_code: s }), { name: 'setup_code', dir: 'ltr', required: true, autoComplete: 'off' })}<small className="muted">{t('You are not on the server computer, so the set up code is needed. It is printed in the server log when the server starts.')}</small></label>}
        {err && <div className="banner err" role="alert">{err}</div>}
        <button className="btn primary" disabled={busy || !state} style={{ justifyContent: 'center' }}>{t(busy ? 'Setting up' : 'Set up')}</button>
      </form>
    </div>
  );
}

// ---------- Settings, Import
const KIND_LABEL: Record<string, string> = { patients: 'Patients', procedures: 'Procedures and prices', staff: 'Staff', appointments: 'Future appointments' };
const ROW_STATUS: Record<string, string> = { add: 'To add', update: 'To update', skip: 'Skipped', error: 'Error' };
type Fld = { key: string; label: string; label_ar: string; required?: boolean };

async function upload(path: string, file: File, opts?: any) {
  const r = await fetch(path, { method: 'POST', credentials: 'same-origin', body: file, headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name), ...(opts ? { 'x-import-options': encodeURIComponent(JSON.stringify(opts)) } : {}) } });
  const text = await r.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* plain text */ }
  if (!r.ok) throw new ApiError(r.status, srv(data?.message ? String(data.message) : `Error ${r.status}`), data);
  return data;
}

export function ImportTab() {
  const { t, lang, can } = useApp(), kinds = useLoad<{ kind: string; fields: Fld[] }[]>('/api/import/kinds'), batches = useLoad<any[]>('/api/import/batches');
  const [kind, setKind] = useState(''), [file, setFile] = useState<File | null>(null), [read, setRead] = useState<any>(null), [mapping, setMapping] = useState<Record<string, number>>({});
  const [onExisting, setOnExisting] = useState<'skip' | 'update'>('skip'), [check, setCheck] = useState<any>(null), [done, setDone] = useState<any>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [sure, setSure] = useState('');
  const k = kind || kinds.data?.[0]?.kind || '', label = (f: Fld) => (lang === 'ar' ? f.label_ar : f.label);
  const reset = () => { setFile(null); setRead(null); setCheck(null); setDone(null); setErr(''); };
  const run = async (fn: () => Promise<void>) => { setErr(''); setBusy(true); try { await fn(); } catch (x: any) { setErr(x.message); } finally { setBusy(false); } };
  const pick = (f: File | null) => { reset(); if (!f) return; setFile(f); run(async () => { const r = await upload(`/api/import/${k}/read`, f); setRead(r); setMapping(r.mapping); }); };
  const opts = () => ({ mapping, on_existing: onExisting });
  const doCheck = () => file && run(async () => { setDone(null); setCheck(await upload(`/api/import/${k}/check`, file, opts())); });
  const doRun = () => file && run(async () => { const r = await upload(`/api/import/${k}/run`, file, opts()); setDone(r); setCheck(null); batches.reload(); });
  const undo = (id: string) => run(async () => { await api(`/api/import/batches/${id}/undo`, { method: 'POST' }); setSure(''); batches.reload(); });
  const result = done ?? check;
  return (
    <div className="col">
      <p className="muted">{t('Bring your existing lists from another system or from Excel. Download a template, put your rows in it (or use your own file), check it, then import. Nothing is saved until you press Import.')}</p>
      <div className="tabs" role="tablist" data-testid="import-kinds">{(kinds.data ?? []).map((x) => <button key={x.kind} role="tab" aria-selected={k === x.kind} onClick={() => { setKind(x.kind); reset(); }}>{t(KIND_LABEL[x.kind] ?? x.kind)}</button>)}</div>
      {kinds.error && <div className="banner err">{kinds.error}</div>}
      {k && <>
        <div className="row"><span className="muted">{t('Templates')}:</span>
          {(['csv', 'xlsx'] as const).flatMap((fmt) => (['en', 'ar'] as const).map((l) => <a key={fmt + l} className="btn small" href={`/api/import/${k}/template?format=${fmt}&lang=${l}`} download>{t(fmt === 'csv' ? 'CSV' : 'Excel')} {l === 'ar' ? 'العربية' : 'English'}</a>))}
        </div>
        <label className="field">{t('Your file (Excel .xlsx or CSV)')}<input className="input" type="file" name="import_file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => pick(e.target.files?.[0] ?? null)} /></label>
      </>}
      {err && <div className="banner err" role="alert">{err}</div>}
      {read && <div className="panel pad col">
        <div className="row"><b className="grow">{read.file_name}</b><span className="muted">{t('Rows in the file')}: {read.rows_total}</span></div>
        <h3>{t('Which column is which')}</h3>
        <div className="grid3">{(read.fields as Fld[]).map((f) => <label key={f.key} className="field">{label(f)}{f.required ? ' *' : ''}
          <select className="input" name={`map_${f.key}`} value={mapping[f.key] ?? -1} onChange={(e) => { const v = Number(e.target.value), m = { ...mapping }; if (v < 0) delete m[f.key]; else m[f.key] = v; setMapping(m); setCheck(null); setDone(null); }}>
            <option value={-1}>{t('Not in the file')}</option>{(read.headers as string[]).map((h, i) => <option key={i} value={i}>{h || `${t('Column')} ${i + 1}`}</option>)}</select></label>)}</div>
        <h3>{t('First rows of the file')}</h3>
        <div style={{ overflowX: 'auto' }}><table className="mini"><thead><tr>{(read.headers as string[]).map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>{(read.sample as string[][]).map((r, i) => <tr key={i}>{(read.headers as string[]).map((_, j) => <td key={j}>{r[j]}</td>)}</tr>)}</tbody></table></div>
        <fieldset className="row" style={{ border: 0, padding: 0 }}><span className="muted">{t('When a row already exists')}:</span>
          <label className="row"><input type="radio" name="on_existing" checked={onExisting === 'skip'} onChange={() => { setOnExisting('skip'); setCheck(null); }} />{t('Skip it')}</label>
          <label className="row"><input type="radio" name="on_existing" checked={onExisting === 'update'} onChange={() => { setOnExisting('update'); setCheck(null); }} />{t('Update it with the values in the file')}</label></fieldset>
        <div className="row"><button className="btn" disabled={busy} onClick={doCheck}>{t('Check the file (nothing is saved)')}</button>
          {check && <button className="btn primary" disabled={busy || check.add + check.update === 0} onClick={doRun}>{t('Import')} {check.add + check.update}</button>}</div>
      </div>}
      {result && <div className="panel pad col" data-testid="import-result">
        {done && <div className="banner ok">{t('Imported')}: {done.add} {t('added')}, {done.update} {t('updated')}. {t('You can undo this import below within 7 days.')}</div>}
        <div className="row"><span className="chip green">{t('To add')}: {result.add}</span><span className="chip blue">{t('To update')}: {result.update}</span><span className="chip">{t('Skipped')}: {result.skip}</span><span className={`chip ${result.error ? 'red' : ''}`}>{t('Errors')}: {result.error}</span></div>
        {(result.notes as string[]).map((n) => <div key={n} className="muted">{t(n)}</div>)}
        {!done && result.error > 0 && <div className="banner warn">{t('Rows with errors are left out of the import. Correct them in your file and import it again, with Skip chosen, to add only them.')}</div>}
        {done?.passwords?.length > 0 && <div className="banner warn col"><b>{t('Temporary passwords, shown only this once. Give each person their own; they change it in My account.')}</b>
          <table className="mini"><tbody>{done.passwords.map((p: any) => <tr key={p.email}><td>{p.name}</td><td dir="ltr">{p.email}</td><td dir="ltr"><code>{p.password}</code></td></tr>)}</tbody></table></div>}
        {result.rows.length > 0 && <div style={{ maxHeight: 360, overflow: 'auto' }}><table className="mini"><thead><tr><th>{t('Row')}</th><th>{t('Status')}</th><th>{t('Name')}</th><th>{t('Reason')}</th><th>{t('Value')}</th></tr></thead>
          <tbody>{result.rows.map((r: any) => <tr key={r.line}><td>{r.line}</td><td><span className={`chip ${r.status === 'error' ? 'red' : r.status === 'add' ? 'green' : r.status === 'update' ? 'blue' : ''}`}>{t(ROW_STATUS[r.status])}</span>{r.warnings?.length ? <span className="chip amber" title={t('Kept with a warning')}>!</span> : null}</td><td>{r.label}</td><td>{r.reason ? t(r.reason) : (r.warnings ?? []).map((w: string) => t(w)).join(' ، ')}</td><td>{r.value}</td></tr>)}</tbody></table></div>}
      </div>}
      <h3>{t('Earlier imports')}</h3>
      <p className="muted">{t('IT can undo an import within 7 days, only while none of its records were used or changed since. An undo removes the records it added and puts back the values it updated.')}</p>
      {batches.data?.length ? <table className="mini" data-testid="import-batches"><thead><tr><th>{t('When')}</th><th>{t('Kind')}</th><th>{t('File')}</th><th>{t('By')}</th><th>{t('Rows added')}</th><th>{t('Rows updated')}</th><th>{t('Skipped')}</th><th>{t('Errors')}</th><th></th></tr></thead>
        <tbody>{batches.data.map((x) => <tr key={x.id}><td>{fmtDateTime(x.created_at)}</td><td>{t(KIND_LABEL[x.kind] ?? x.kind)}</td><td>{x.file_name}</td><td>{x.by_name}</td><td>{x.added}</td><td>{x.updated}</td><td>{x.skipped}</td><td>{x.errors}</td>
          <td>{x.undone_at ? <span className="chip">{t('Undone')} {fmtDateTime(x.undone_at)}</span> : x.can_undo && can('settings.groups.manage') ? (sure === x.id ? <span className="row"><button className="btn small danger" disabled={busy} onClick={() => undo(x.id)}>{t('Yes, undo it')}</button><button className="btn small" onClick={() => setSure('')}>{t('Cancel')}</button></span> : <button className="btn small" onClick={() => setSure(x.id)}>{t('Undo this import')}</button>) : null}</td></tr>)}</tbody></table>
        : <div className="muted">{t('No import yet')}</div>}
    </div>
  );
}

// ---------- Settings, Go live
export function GoLiveTab() {
  const { t, lang } = useApp(), { data, error, reload } = useLoad<{ items: any[]; ready: boolean }>('/api/go-live');
  const said = (s: string) => (lang === 'ar' ? t(s) : s);   // server sentences: shown as sent in English (t() would turn DH_BACKUP_HOUR into words)
  if (error) return <div className="banner err">{error}</div>;
  if (!data) return null;
  const left = data.items.filter((i) => i.done === false).length;
  return (
    <div className="col">
      <div className="row"><p className="muted grow">{t('Finish this list before the first real day. Each line is worked out from your data, so it is always up to date.')}</p><button className="btn small" onClick={reload}>{t('Check again')}</button></div>
      <div className={`banner ${data.ready ? 'ok' : 'warn'}`} data-testid="go-live-state">{data.ready ? t('Ready to go live') : `${t('Items left')}: ${left}`}</div>
      <table className="mini" data-testid="go-live"><tbody>{data.items.map((i) => <tr key={i.key}>
        <td><span className={`chip ${i.done === true ? 'green' : i.done === false ? 'red' : ''}`}>{t(i.done === true ? 'Done' : i.done === false ? 'To do' : 'Note')}</span></td>
        <td><b>{said(i.label)}</b>{i.count !== undefined && <span className="muted"> ({i.count}{i.of !== undefined ? ` ${t('of')} ${i.of}` : ''})</span>}{i.info && <div className="muted">{said(i.info)}</div>}</td>
        <td>{i.link ? <Link className="btn small" to={i.link}>{t('Open')}</Link> : null}</td></tr>)}</tbody></table>
    </div>
  );
}
