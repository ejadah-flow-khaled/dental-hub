import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { GoLiveTab, ImportTab } from './GoLive';
import { api, cairoDay, nm, useApp, useLoad } from '../lib';
import { secT } from '../ar_sec';
import { sec2T } from '../ar_sec2';
import { GroupTwoFactor } from './Security2';
import { Err, Field, Modal } from '../ui/bits';
import { Crud, opts, useRows } from '../ui/Crud';
import { MessagingSettings } from './Messaging';
import { AutoRules, MailboxBox } from './AutoMsg';
import { AttachmentRules, ClinicTwoFactor } from './ClinicDay';
import { SpeechSettings } from './Dictate';
import { tabsFor, useOrgRules } from '../orgtypes';

export function SettingsPage() {
  const { t, can, me } = useApp(), rules = useOrgRules(me.org?.id), typeOk = (x: string) => tabsFor(rules, 'settings', [x]).length > 0;   // a lab gets no patient settings (core/orgtypes.ts)
  const tabs = [['Users', 'settings.users.view'], ['Permission groups', 'settings.groups.view'], ['Branches', 'settings.branches.view'], ['Procedures and prices', 'settings.procedures.manage'], ['Clinic profile', 'settings.clinic.manage'], ['Rooms', 'settings.rooms.manage'], ['Visit types', 'settings.rooms.manage'], ['Expense categories', 'settings.lists.manage'], ['Treasury boxes', 'settings.lists.manage'], ['Messaging', 'settings.messaging.manage|messages.auto.manage'], ['Import', 'settings.import'], ['Go live', 'settings.groups.manage']].filter(([x, p]) => p.split('|').some(can) && typeOk(x));
  const loc = useLocation(), asked = new URLSearchParams(loc.search).get('tab');   // ?tab=Go%20live opens a tab (the go live list links here)
  const [tab0, setTab] = useState(asked ?? tabs[0]?.[0] ?? ''), tab = tabs.some(([x]) => x === tab0) ? tab0 : tabs[0]?.[0] ?? '';
  useEffect(() => { if (asked) setTab(asked); }, [asked]);
  return (
    <div className="page">
      <h1>{t('Settings')}</h1>
      <div className="tabs" role="tablist">{tabs.map(([x]) => <button key={x} role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>{t(x)}</button>)}</div>
      {tab === 'Users' && <Users />}{tab === 'Permission groups' && <><ClinicTwoFactor /><Groups /></>}{tab === 'Branches' && <Branches />}{tab === 'Procedures and prices' && <Procedures />}{tab === 'Clinic profile' && <><Clinic />{typeOk('Dictation') && <SpeechSettings />}</>}{tab === 'Messaging' && <div className="col">{can('settings.messaging.manage') && <MessagingSettings />}{can('settings.messaging.manage') && <MailboxBox />}{can('settings.messaging.manage') && <AttachmentRules />}{(can('messages.auto.manage') || can('settings.messaging.manage')) && <AutoRules />}</div>}{tab === 'Rooms' && <Lists kind="rooms" />}{tab === 'Visit types' && <Lists kind="visit-types" />}{tab === 'Expense categories' && <Lists kind="expense-categories" />}{tab === 'Treasury boxes' && <Lists kind="treasuries" />}{tab === 'Import' && <ImportTab />}{tab === 'Go live' && <GoLiveTab />}
      {!tabs.length && <div className="banner warn">{t('Arrives in a later phase')}</div>}
    </div>
  );
}

function Users() {
  const { t, lang, me, can } = useApp();
  const { data, reload } = useLoad<any[]>('/api/users'), groups = useLoad<any[]>(can('settings.groups.view') ? '/api/permission-groups' : null);
  const [edit, setEdit] = useState<any>(null), [err, setErr] = useState('');
  const gname = (id: string) => groups.data?.find((g) => g.id === id)?.name ?? '';
  const save = async () => {
    try {
      if (edit.id) await api(`/api/users/${edit.id}`, { method: 'PATCH', body: edit }); else await api('/api/users', { method: 'POST', body: edit });
      setEdit(null); setErr(''); reload();
    } catch (e: any) { setErr(e.message); }
  };
  const toggle = (k: 'group_ids' | 'branch_ids', id: string) => setEdit((x: any) => ({ ...x, [k]: x[k].includes(id) ? x[k].filter((y: string) => y !== id) : [...x[k], id] }));
  return (
    <div className="panel">
      <div className="row" style={{ padding: 10 }}><span className="grow muted">{data?.length ?? 0} {t('users')}</span>{can('settings.users.manage') && <button className="btn primary" onClick={() => setEdit({ name: '', email: '', password: '', group_ids: [], branch_ids: [], is_doctor: false, job_title: '' })}>+ {t('New user')}</button>}</div>
      <div className="tablewrap"><table className="data"><thead><tr><th>{t('Name')}</th><th>{t('Email')}</th><th>{t('Job title')}</th><th>{t('Groups')}</th><th>{t('Branches')}</th><th>{t('Status')}</th><th>{t('Updated')}</th></tr></thead>
        <tbody>{data?.map((u) => <tr key={u.id} className={can('settings.users.manage') ? 'click' : ''} onClick={() => can('settings.users.manage') && setEdit({ ...u, password: '', disabled: !!u.disabled_at })}>
          <td><b>{nm(u, lang)}</b>{u.is_doctor && <span className="chip teal" style={{ marginInlineStart: 6 }}>{t('Doctor')}</span>}</td><td className="num">{u.email}</td><td>{u.job_title}</td>
          <td>{u.group_ids.map((g: string) => <span key={g} className="chip" style={{ marginInlineEnd: 4 }}>{gname(g)}</span>)}</td>
          <td>{u.branch_ids.length ? u.branch_ids.map((b: string) => nm(me.branches.find((x) => x.id === b), lang)).join(', ') : t('All branches')}</td>
          <td>{u.disabled_at ? <span className="chip red">{t('disabled')}</span> : <span className="chip green">{t('Active')}</span>}</td><td className="num">{cairoDay(u.updated_at)}</td></tr>)}</tbody></table></div>
      {edit && <Modal title={edit.id ? `${t('Edit')}: ${edit.name}` : t('New user')} onClose={() => setEdit(null)}>
        <div className="grid2">
          <Field label={t('Name')}><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label={t('Email')}><input className="input" dir="ltr" disabled={!!edit.id} value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
          <Field label={t('Job title')}><input className="input" value={edit.job_title ?? ''} onChange={(e) => setEdit({ ...edit, job_title: e.target.value })} /></Field>
          <Field label={t('Password')}><input className="input" dir="ltr" type="password" autoComplete="new-password" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} /></Field>
        </div>
        <div><div className="muted" style={{ fontSize: 13 }}>{t('Groups')}</div><div className="filterchips">{groups.data?.map((g) => <button key={g.id} aria-pressed={edit.group_ids.includes(g.id)} onClick={() => toggle('group_ids', g.id)}>{g.name}</button>)}</div></div>
        <div><div className="muted" style={{ fontSize: 13 }}>{t('Branches')} ({t('All branches')} = 0)</div><div className="filterchips">{me.branches.map((b) => <button key={b.id} aria-pressed={edit.branch_ids.includes(b.id)} onClick={() => toggle('branch_ids', b.id)}>{nm(b, lang)}</button>)}</div></div>
        <label className="row"><input type="checkbox" checked={edit.is_doctor} onChange={(e) => setEdit({ ...edit, is_doctor: e.target.checked })} />{t('Is a doctor')}</label>
        {edit.id && <label className="row"><input type="checkbox" checked={edit.disabled} onChange={(e) => setEdit({ ...edit, disabled: e.target.checked })} />{t('disabled')}</label>}
        {edit.id && edit.two_factor && <div className="row"><span className="grow muted">{secT(lang, t)('Two factor login is on.')}</span>{edit.id !== me.user.id && <button className="btn" data-act="2fa-reset" onClick={async () => { try { await api(`/api/users/${edit.id}/2fa-reset`, { method: 'POST' }); setEdit(null); setErr(''); reload(); } catch (e: any) { setErr(e.message); } }}>{secT(lang, t)('Reset two factor login (lost phone)')}</button>}</div>}
        <Err msg={err} />
        <div className="row"><span className="grow" /><button className="btn" onClick={() => setEdit(null)}>{t('Cancel')}</button><button className="btn primary" onClick={save}>{t('Save')}</button></div>
      </Modal>}
    </div>
  );
}

function Groups() {
  const { t, lang, me, can } = useApp();
  const { data, reload } = useLoad<any[]>('/api/permission-groups');
  const [edit, setEdit] = useState<any>(null), [err, setErr] = useState('');
  const modules = [...new Set(me.catalogue.map((p) => p.module))];
  const save = async () => { try { if (edit.id) await api(`/api/permission-groups/${edit.id}`, { method: 'PATCH', body: edit }); else await api('/api/permission-groups', { method: 'POST', body: edit }); setEdit(null); setErr(''); reload(); } catch (e: any) { setErr(e.message); } };
  const del = async () => { try { await api(`/api/permission-groups/${edit.id}`, { method: 'DELETE' }); setEdit(null); reload(); } catch (e: any) { setErr(e.message); } };
  const flip = (k: string) => setEdit((x: any) => ({ ...x, permissions: x.permissions.includes(k) ? x.permissions.filter((y: string) => y !== k) : [...x.permissions, k] }));
  return (
    <div className="panel">
      <div className="row" style={{ padding: 10 }}><span className="grow" />{can('settings.groups.manage') && <button className="btn primary" onClick={() => setEdit({ name: '', permissions: [] })}>+ {t('New group')}</button>}</div>
      <div className="tablewrap"><table className="data"><thead><tr><th>{t('Name')}</th><th className="end">{t('Permissions')}</th><th className="end">{t('Users')}</th><th>{t('Updated')}</th></tr></thead>
        <tbody>{data?.map((g) => <tr key={g.id} className="click" onClick={() => setEdit({ ...g })}><td><b>{g.name}</b>{g.require_2fa && <span className="chip teal" style={{ marginInlineStart: 6 }}>{sec2T(lang, t)('Two factor')}: {sec2T(lang, t)('required')}</span>}</td><td className="end num">{g.permissions.length} / {me.catalogue.length}</td><td className="end num">{g.users}</td><td className="num">{cairoDay(g.updated_at)}</td></tr>)}</tbody></table></div>
      {edit && <Modal wide title={edit.id ? `${t('Edit')}: ${edit.name}` : t('New group')} onClose={() => setEdit(null)}>
        <Field label={t('Name')}><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
        {edit.id && <GroupTwoFactor key={edit.id} group={edit} lang={lang} canManage={can('settings.groups.manage')} onChanged={() => reload()} />}
        <fieldset disabled={!can('settings.groups.manage')} style={{ border: 0, padding: 0, margin: 0 }} className="col">
          {modules.map((m) => <div key={m}><h3>{t(m)}</h3><div className="permgrid">{me.catalogue.filter((p) => p.module === m).map((p) => <label key={p.key}><input type="checkbox" checked={edit.permissions.includes(p.key)} onChange={() => flip(p.key)} />{lang === 'ar' ? p.label_ar : p.label}</label>)}</div></div>)}
        </fieldset>
        <Err msg={err} />
        {can('settings.groups.manage') && <div className="row">{edit.id && <button className="btn danger" onClick={del}>{t('Delete')}</button>}<span className="grow" /><button className="btn" onClick={() => setEdit(null)}>{t('Cancel')}</button><button className="btn primary" onClick={save}>{t('Save')}</button></div>}
      </Modal>}
    </div>
  );
}

function Branches() {
  const { t, lang, lookups, can, reloadMe } = useApp();
  const { data, reload } = useLoad<any[]>('/api/branches');
  const [edit, setEdit] = useState<any>(null), [err, setErr] = useState('');
  const save = async () => { try { if (edit.id) await api(`/api/branches/${edit.id}`, { method: 'PATCH', body: edit }); else await api('/api/branches', { method: 'POST', body: edit }); setEdit(null); setErr(''); reload(); reloadMe(); } catch (e: any) { setErr(e.message); } };
  return (
    <div className="panel">
      <div className="row" style={{ padding: 10 }}><span className="grow" />{can('settings.branches.manage') && <button className="btn primary" onClick={() => setEdit({ name: '', name_ar: '', code: '' })}>+ {t('New branch')}</button>}</div>
      <div className="tablewrap"><table className="data"><thead><tr><th>{t('Name')}</th><th>{t('Code')}</th><th>{t('Room')}</th><th>{t('Updated')}</th></tr></thead>
        <tbody>{data?.map((b) => <tr key={b.id} className={can('settings.branches.manage') ? 'click' : ''} onClick={() => can('settings.branches.manage') && setEdit({ ...b })}><td><b>{nm(b, lang)}</b></td><td className="num">{b.code}</td><td>{lookups.rooms.filter((r: any) => r.branch_id === b.id).map((r: any) => nm(r, lang)).join(', ')}</td><td className="num">{cairoDay(b.updated_at)}</td></tr>)}</tbody></table></div>
      {edit && <Modal title={edit.id ? `${t('Edit')}: ${edit.name}` : t('New branch')} onClose={() => setEdit(null)}>
        <div className="grid3"><Field label={t('Name')}><input className="input" dir="ltr" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field><Field label={t('Full name (Arabic)')}><input className="input" dir="rtl" value={edit.name_ar ?? ''} onChange={(e) => setEdit({ ...edit, name_ar: e.target.value })} /></Field><Field label={t('Code')}><input className="input" dir="ltr" value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field></div>
        <Err msg={err} />
        <div className="row"><span className="grow" /><button className="btn" onClick={() => setEdit(null)}>{t('Cancel')}</button><button className="btn primary" onClick={save}>{t('Save')}</button></div>
      </Modal>}
    </div>
  );
}

const GLYPHS = ['fill', 'endo', 'crown', 'bridge', 'implant', 'extract', 'veneer', 'badge'];
function Procedures() {
  const { t, lang } = useApp();
  const { data: k, reload } = useLoad<any>('/api/catalog');
  const [cat, setCat] = useState(''), [find, setFind] = useState(''), [edit, setEdit] = useState<any>(null), [list, setList] = useState<any>(null), [cond, setCond] = useState<any>(null), [err, setErr] = useState('');
  if (!k) return <div className="muted">{t('Loading')}</div>;
  const run = async (fn: () => Promise<any>, after?: () => void) => { try { await fn(); setErr(''); after?.(); reload(); } catch (e: any) { setErr(e.message); } };
  const rows = k.procedures.filter((p: any) => (!cat || p.category === cat) && (!find || `${p.code} ${p.name} ${p.name_ar}`.toLowerCase().includes(find.toLowerCase())));
  const cell = (p: any, l: any) => <input className="input num" style={{ height: 28, width: 84, textAlign: 'end' }} aria-label={`${p.code} ${l.name}`} defaultValue={Number(p.prices[l.id] ?? p.price)} key={`${p.id}${l.id}${p.prices[l.id]}`}
    onBlur={(e) => Number(e.target.value) !== Number(p.prices[l.id] ?? p.price) && run(() => api(`/api/price-lists/${l.id}/items/${p.id}`, { method: 'PUT', body: { price: Number(e.target.value) } }))} />;
  return (
    <div className="col">
      <Err msg={err} />
      <div className="panel">
        <div className="totals"><input className="input" style={{ width: 220 }} placeholder={t('Search')} aria-label={t('Search')} value={find} onChange={(e) => setFind(e.target.value)} />
          <select className="input" style={{ width: 180 }} aria-label={t('Category')} value={cat} onChange={(e) => setCat(e.target.value)}><option value="">{t('All')}</option>{k.categories.map((c: string) => <option key={c} value={c}>{t(c)}</option>)}</select>
          <span className="muted"><span className="num">{rows.length}</span> {t('rows')}</span><span className="grow" />
          <button className="btn" onClick={() => setCond({ name: '', name_ar: '', glyph: 'badge' })}>+ {t('Condition')}</button><button className="btn" onClick={() => setList({ name: '', percent_of_standard: 100 })}>+ {t('Price list')}</button>
          <button className="btn primary" onClick={() => setEdit({ code: '', name: '', name_ar: '', category: cat || 'Restoration', scope: 'tooth', glyph: 'badge', price: 0 })}>+ {t('Procedure')}</button></div>
        <div className="tablewrap"><table className="data"><thead><tr><th>{t('Code')}</th><th>{t('Procedure')}</th><th>{t('Category')}</th><th>{t('Applies to')}</th>{k.priceLists.map((l: any) => <th key={l.id} className="end">{l.name}</th>)}<th></th></tr></thead>
          <tbody>{rows.map((p: any) => <tr key={p.id}><td className="num">{p.code}</td><td>{nm(p, lang)}</td><td>{t(p.category)}</td><td>{t(p.scope)}</td>{k.priceLists.map((l: any) => <td key={l.id} className="end">{cell(p, l)}</td>)}
            <td><button className="btn ghost small" onClick={() => setEdit(p)}>{t('Edit')}</button></td></tr>)}</tbody></table></div>
      </div>
      <div className="panel pad"><h3>{t('Conditions')}</h3><div className="row" style={{ flexWrap: 'wrap' }}>{k.conditions.map((c: any) => <span key={c.id} className="chip red">{nm(c, lang)}</span>)}</div></div>
      {edit && <Modal title={edit.id ? `${edit.code} · ${t('Edit')}` : `${t('Procedure')} · ${t('New')}`} onClose={() => setEdit(null)}>
        <div className="grid2"><Field label={t('Code')}><input className="input num" value={edit.code} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, code: e.target.value })} /></Field>
          <Field label={t('Category')}><select className="input" value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{k.categories.map((c: string) => <option key={c} value={c}>{t(c)}</option>)}</select></Field>
          <Field label={t('Name')}><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label={t('Full name (Arabic)')}><input className="input" dir="rtl" value={edit.name_ar ?? ''} onChange={(e) => setEdit({ ...edit, name_ar: e.target.value })} /></Field>
          <Field label={t('Applies to')}><select className="input" value={edit.scope} onChange={(e) => setEdit({ ...edit, scope: e.target.value })}>{['tooth', 'surface', 'mouth'].map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field>
          <Field label={t('Chart symbol')}><select className="input" value={edit.glyph} onChange={(e) => setEdit({ ...edit, glyph: e.target.value })}>{GLYPHS.map((x) => <option key={x} value={x}>{t(x)}</option>)}</select></Field>
          <Field label={`${t('Price')} (EGP)`}><input className="input num" type="number" min={0} value={edit.price} onChange={(e) => setEdit({ ...edit, price: Number(e.target.value) })} /></Field></div>
        <div className="row">{edit.id && <button className="btn danger" onClick={() => run(() => api(`/api/procedures/${edit.id}`, { method: 'PATCH', body: { deleted: true } }), () => setEdit(null))}>{t('Delete')}</button>}<span className="grow" /><button className="btn" onClick={() => setEdit(null)}>{t('Cancel')}</button>
          <button className="btn primary" onClick={() => run(() => edit.id ? api(`/api/procedures/${edit.id}`, { method: 'PATCH', body: { name: edit.name, name_ar: edit.name_ar, category: edit.category, scope: edit.scope, glyph: edit.glyph, price: edit.price } }) : api('/api/procedures', { method: 'POST', body: edit }), () => setEdit(null))}>{t('Save')}</button></div>
      </Modal>}
      {list && <Modal title={`${t('Price list')} · ${t('New')}`} onClose={() => setList(null)}>
        <div className="grid2"><Field label={t('Name')}><input className="input" value={list.name} onChange={(e) => setList({ ...list, name: e.target.value })} /></Field>
          <Field label={t('Percent of the standard price')}><input className="input num" type="number" min={1} value={list.percent_of_standard} onChange={(e) => setList({ ...list, percent_of_standard: Number(e.target.value) })} /></Field></div>
        <div className="row"><span className="grow" /><button className="btn" onClick={() => setList(null)}>{t('Cancel')}</button><button className="btn primary" onClick={() => run(() => api('/api/price-lists', { method: 'POST', body: list }), () => setList(null))}>{t('Save')}</button></div>
      </Modal>}
      {cond && <Modal title={`${t('Condition')} · ${t('New')}`} onClose={() => setCond(null)}>
        <div className="grid2"><Field label={t('Name')}><input className="input" value={cond.name} onChange={(e) => setCond({ ...cond, name: e.target.value })} /></Field>
          <Field label={t('Full name (Arabic)')}><input className="input" dir="rtl" value={cond.name_ar} onChange={(e) => setCond({ ...cond, name_ar: e.target.value })} /></Field></div>
        <div className="row"><span className="grow" /><button className="btn" onClick={() => setCond(null)}>{t('Cancel')}</button><button className="btn primary" onClick={() => run(() => api('/api/conditions', { method: 'POST', body: cond }), () => setCond(null))}>{t('Save')}</button></div>
      </Modal>}
    </div>
  );
}

function Clinic() {
  const { t, reloadMe } = useApp();
  const { data } = useLoad<any>('/api/settings/clinic'), [v, setV] = useState<any>(null), [msg, setMsg] = useState(''), [err, setErr] = useState('');
  if (data && !v) setV({ name: data.name, name_ar: data.name_ar ?? '', settings: data.settings ?? {} });
  if (!v) return <div className="muted">{t('Loading')}</div>;
  const S = (k: string, label: string, rtl?: boolean) => <Field key={k} label={t(label)}><input className="input" dir={rtl ? 'rtl' : undefined} value={v.settings[k] ?? ''} onChange={(e) => { setV({ ...v, settings: { ...v.settings, [k]: e.target.value } }); setMsg(''); }} /></Field>;
  const save = async () => { try { await api('/api/settings/clinic', { method: 'PUT', body: v }); setErr(''); setMsg('Saved'); reloadMe(); } catch (e: any) { setErr(e.message); } };
  return (
    <div className="panel pad col" style={{ maxWidth: 860 }}>
      <div className="grid2"><Field label={t('Name')}><input className="input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field><Field label={t('Full name (Arabic)')}><input className="input" dir="rtl" value={v.name_ar} onChange={(e) => setV({ ...v, name_ar: e.target.value })} /></Field>
        {S('phone', 'Phone')}{S('whatsapp', 'WhatsApp number')}{S('address', 'Address')}{S('address_ar', 'Address (Arabic)', true)}{S('tax_number', 'Tax registration number')}{S('commercial_register', 'Commercial register number')}{S('opens', 'Opens at')}{S('closes', 'Closes at')}{S('invoice_footer', 'Text at the bottom of invoices')}{S('invoice_footer_ar', 'Text at the bottom of invoices (Arabic)', true)}</div>
      <Err msg={err} /><div className="row"><span className="muted">{t('These details print on invoices, prescriptions and price offers.')}</span><span className="grow" />{msg && <span className="chip green">{t(msg)}</span>}<button className="btn primary" onClick={save}>{t('Save')}</button></div>
    </div>
  );
}
function Lists({ kind }: { kind: 'rooms' | 'visit-types' | 'expense-categories' | 'treasuries' }) {
  const { t, lang, me, reloadMe } = useApp();
  const br = me.branches.map((b: any) => ({ value: b.id, label: nm(b, lang) })), name = [{ n: 'name', label: t('Name'), req: true }, { n: 'name_ar', label: t('Full name (Arabic)'), rtl: true }];
  const cfg = {
    rooms: { noun: 'Room', fields: [{ n: 'branch_id', label: t('Branch'), type: 'select', req: true, options: br }, ...name, { n: 'specialty', label: t('Specialty') }, { n: 'sort', label: t('Order'), type: 'number' }], cols: [{ key: 'name', label: t('Name'), render: (r: any) => nm(r, lang) }, { key: 'branch', label: t('Branch'), render: (r: any) => nm(r, lang, 'branch') }, { key: 'specialty', label: t('Specialty') }, { key: 'sort', label: t('Order'), end: true }] },
    'visit-types': { noun: 'Visit type', fields: [...name, { n: 'color', label: t('Colour'), type: 'select', options: opts(['grey', 'teal', 'blue', 'green', 'amber', 'red', 'purple'], t) }, { n: 'minutes', label: t('Minutes'), type: 'number' }], cols: [{ key: 'name', label: t('Name'), render: (r: any) => <span className={`chip ${r.color === 'grey' ? '' : r.color}`}>{nm(r, lang)}</span> }, { key: 'minutes', label: t('Minutes'), end: true }] },
    'expense-categories': { noun: 'Category', fields: name, cols: [{ key: 'name', label: t('Name'), render: (r: any) => nm(r, lang) }, { key: 'used', label: t('Expenses'), end: true }] },
    treasuries: { noun: 'Treasury box', fields: [{ n: 'branch_id', label: t('Branch'), type: 'select', req: true, options: br }, ...name, { n: 'kind', label: t('Type'), type: 'select', options: opts(['cash', 'bank', 'wallet'], t) }, { n: 'opening', label: `${t('Opening balance')} (EGP)`, type: 'number' }], cols: [{ key: 'name', label: t('Name'), render: (r: any) => nm(r, lang) }, { key: 'branch', label: t('Branch'), render: (r: any) => nm(r, lang, 'branch') }, { key: 'kind', label: t('Type'), render: (r: any) => t(r.kind) }, { key: 'opening', label: t('Opening balance'), end: true }, { key: 'balance', label: t('Balance now'), end: true, render: (r: any) => <b>{Number(r.balance).toLocaleString('en-US')}</b> }] },
  }[kind] as any;
  // rooms and visit types feed the calendar, so the shared lookups are refreshed after a change
  return <div onBlur={() => (kind === 'rooms' || kind === 'visit-types') && reloadMe()}><Crud key={kind} id={`set-${kind}`} res={kind} noun={cfg.noun} columns={cfg.cols} fields={cfg.fields} manage del dateRange={false} /></div>;
}
