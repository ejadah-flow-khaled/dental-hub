import { FormEvent, ReactElement, useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AppCtx, Lang, Me, api, makeT, nm, useApp } from './lib';
import { Err, PatientPicker } from './ui/bits';
import { AccountModal } from './pages/Account';
import { secT } from './ar_sec';
import { Dashboard } from './pages/Dashboard';
import { CalendarPage } from './pages/Calendar';
import { PatientFile, PatientForm, PatientsList } from './pages/Patients';
import { SetupScreen } from './pages/GoLive';
import { SettingsPage } from './pages/Settings';
import { LogsPage } from './pages/Logs';
import { FinancePage, InvoicePage } from './pages/Money';
import { AssociatesPage, InventoryPage, LabPage } from './pages/Ops';
import { CrmPage } from './pages/Crm';
import { PlansPage, PublicCase, PublicPlan, PublicPortal } from './pages/Hub';
import { PortalApp } from './pages/PortalLogin';
import { ForcedTwoFactor, TwoFactorBanner, useTwoFactorWatch } from './pages/Security2';
import { CasesPage, DesignPage, LabProdPage, OutreachPage, RadiologyPage } from './pages/Hub2';
import { FacultyHome } from './pages/Faculty';
import { DriverRun } from './pages/LabCourier';
import { AlertsPanel, AnalyticsPage, ClockButton, TasksPanel } from './pages/Analytics';
import { SharePage } from './pages/Imaging';
import { useLoad } from './lib';
import { pageOf, useOrgRules } from './orgtypes';
import { orgT } from './ar_org';
import { TourBar, TourButton } from './pages/Tour';

const Icon = ({ d }: { d: string }) => <svg aria-hidden="true" width="22" height="22" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const MENU: { to?: string; label: string; icon: string; perm?: string; phase?: number; badge?: string }[] = [
  { to: '/', label: 'Dashboard', icon: 'M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11h6v6h-6z', perm: 'dashboard.view' },
  { to: '/calendar', label: 'Calendar', icon: 'M3 5h14v12H3zM3 9h14M7 3v3M13 3v3', perm: 'calendar.view' },
  { to: '/patients', label: 'Patients', icon: 'M10 10a3.2 3.2 0 100-6.400 3.200 3.200 0 000 6.400zM3.500 17c.8-3.200 3.400-5 6.500-5s5.700 1.800 6.500 5', perm: 'patients.view' },
  { to: '/lab', label: 'Lab Orders', icon: 'M8 3h4M8.500 3v5L4 16.500h12L11.500 8V3', perm: 'lab.view', badge: 'lab' },
  { to: '/plans', label: 'Treatment plans', icon: 'M5 3h10v14H5zM8 7h4M8 10h4M8 13h2', perm: 'plans.view' },
  { to: '/design', label: 'Design and planning', icon: 'M4 16l3-1 8-8-2-2-8 8zM12 6l2 2', perm: 'designs.view' },
  { to: '/cases', label: 'Cases', icon: 'M3 6h14v10H3zM7 6V4h6v2', perm: 'cases.view' },
  { to: '/radiology', label: 'Radiology centre', icon: 'M10 3a7 7 0 100 14 7 7 0 000-14zM10 7v3l2 2', perm: 'radiology.view|reports.view' },
  { to: '/labprod', label: 'Lab production', icon: 'M3 15h14M5 15V8l5-4 5 4v7M9 15v-4h2v4', perm: 'labprod.view' },
  { to: '/faculty', label: 'Faculty', icon: 'M2 8l8-4 8 4-8 4zM6 10v4c2 2 6 2 8 0v-4', perm: 'faculty.view|faculty.student|faculty.intake|faculty.supervise' },
  { to: '/outreach', label: 'Portal and campaigns', icon: 'M3 5h14v9H8l-4 3v-3H3z', perm: 'portal.view|campaigns.view|claims.view' },
  { to: '/crm', label: 'CRM', icon: 'M4 5h12v8H9l-3.500 3v-3H4z', perm: 'crm.view|messages.send', badge: 'crm' },
  { to: '/finances', label: 'Finances', icon: 'M3 5h14v10H3zM10 12.200a2.200 2.200 0 100-4.400 2.200 2.200 0 000 4.400z', perm: 'invoices.view|expenses.view|treasury.view|insurance.view', badge: 'finances' },
  { to: '/inventory', label: 'Inventory', icon: 'M3 7l7-4 7 4v7l-7 4-7-4zM3 7l7 4 7-4M10 11v7', perm: 'inventory.view', badge: 'inventory' },
  { to: '/associates', label: 'Associates', icon: 'M4 16V8l6-4 6 4v8M8 16v-4h4v4', perm: 'associates.view|attendance.view|salaries.view|faculty.refer' },
  { to: '/settings', label: 'Settings', icon: 'M10 12.500a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM10 3v2M10 15v2M3 10h2M15 10h2M5 5l1.400 1.400M13.600 13.600L15 15M5 15l1.400-1.400M13.600 6.400L15 5', perm: 'settings.users.view|settings.groups.view|settings.branches.view|settings.procedures.manage|settings.clinic.manage|settings.rooms.manage|settings.lists.manage|settings.messaging.manage|messages.auto.manage' },
  { to: '/logs', label: 'Logs', icon: 'M5 3h8l3 3v11H5zM8 9h5M8 12h5M8 15h3', perm: 'logs.audit.view|logs.deleted.view' },
  { to: '/analytics', label: 'Analytics', icon: 'M4 16V9M10 16V4M16 16v-5', perm: 'analytics.view' },
];

/** The brand: the tooth mark and the name in the current language. The name is live text in the app font, so it always matches the screen. Rules are in docs/BRAND.md. */
function Brand({ lang, big }: { lang: Lang; big?: boolean }) {
  return <span className={`brand${big ? ' big' : ''}`}><img src="/brand/mark.svg" alt="" /><span className="brandname">{lang === 'ar' ? <>دنتال <b>هب</b></> : <>Dental <b>Hub</b></>}</span></span>;
}
function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('it@smilepoint.test'), [password, setPassword] = useState(''), [code, setCode] = useState(''), [second, setSecond] = useState(false), [err, setErr] = useState(''), [lang, setLang] = useState<Lang>((localStorage.getItem('lang') as Lang) || 'en');
  const t = makeT(lang), ts = secT(lang, t);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; }, [lang]);
  const submit = async (e: FormEvent) => { e.preventDefault(); setErr(''); try { const r = await api('/api/auth/login', { method: 'POST', body: { email, password, code: second ? code.trim() : undefined } }); if (r?.two_factor) { setSecond(true); setCode(''); return; } onDone(); } catch (x: any) { setErr(ts(x.message)); } };
  return (
    <div className="login">
      <form className="panel" onSubmit={submit}>
        <div className="row"><h1 className="grow"><Brand lang={lang} big /></h1>
          <button type="button" className="btn small" onClick={() => { const l = lang === 'ar' ? 'en' : 'ar'; setLang(l); localStorage.setItem('lang', l); }}>{lang === 'ar' ? 'English' : 'العربية'}</button></div>
        <label className="field">{t('Email')}<input className="input" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
        <label className="field">{t('Password')}<input className="input" type="password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
        {second && <label className="field">{ts('Code from your authenticator app')}<input className="input" name="code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} required /><small className="muted">{ts('6 digits. If you lost your phone, type one of your recovery codes instead.')}</small></label>}
        {err && <div className="banner err" role="alert">{err}</div>}
        <button className="btn primary" style={{ justifyContent: 'center' }}>{ts(second ? 'Confirm the code' : 'Log in')}</button>
        <div className="muted" style={{ fontSize: 12 }}>{t('Fake sample data. No real patient appears here.')}</div>
      </form>
    </div>
  );
}

function Shell() {
  const { me, t, lang, setLang, branch, setBranch, can } = useApp();
  // Which pages this kind of organisation gets (a lab no patients, a clinic no lab production): the one list on the server, core/orgtypes.ts.
  const rules = useOrgRules(me.org?.id), open = (path: string) => !!rules?.menu.includes(pageOf(path)), to = orgT(lang, t);
  const label = (m: { to?: string; label: string }) => (m.to === '/radiology' && rules?.type !== 'radiology_centre' ? to('Radiology reports') : t(m.label));
  const page = (path: string, el: ReactElement) => (!rules ? null : open(path) ? el : <Navigate to="/" />);
  const nav = useNavigate();
  const [quick, setQuick] = useState(false), [newPatient, setNewPatient] = useState(false), [panel, setPanel] = useState<'' | 'tasks' | 'alerts'>('');
  const loc = useLocation(), badges = useLoad<any>(`/api/badges?branch=${branch}`, [loc.pathname, panel]).data ?? {};
  const alertCount = (badges.lab ?? 0) + (badges.inventory ?? 0) + (badges.finances ?? 0) + (badges.insurance ?? 0);
  const [account, setAccount] = useState(false);
  const [tour, setTourState] = useState(() => sessionStorage.getItem('dh-tour-on') === '1'), setTour = (on: boolean) => { setTourState(on); if (on) sessionStorage.setItem('dh-tour-on', '1'); else sessionStorage.removeItem('dh-tour-on'); };
  const logout = async () => { await api('/api/auth/logout', { method: 'POST' }); location.href = '/'; };
  return (
    <div className="shell">
      <nav className="nav" aria-label={t('Main menu')}>
        <NavLink to="/" end className="logo" title={lang === 'ar' ? 'دنتال هب' : 'Dental Hub'}><img src="/brand/mark.svg" alt="" /></NavLink>
        {MENU.filter((m) => (!m.perm || m.perm.split('|').some(can)) && (!m.to || open(m.to))).map((m) => m.to
          ? <NavLink key={m.label} to={m.to} end={m.to === '/'} title={label(m)}><Icon d={m.icon} />{m.badge && badges[m.badge] > 0 && <b className="badge num">{badges[m.badge] > 99 ? '99+' : badges[m.badge]}</b>}<span>{label(m)}</span></NavLink>
          : <div key={m.label} className="soon" title={`${t(m.label)}: ${t('Phase')} ${m.phase}`}><Icon d={m.icon} /><span>{t(m.label)} · {t('Phase')} {m.phase}</span></div>)}
      </nav>
      <div className="main">
        <header className="topbar">
          <Brand lang={lang} />
          <select className="input" aria-label={t('Branch')} value={branch} onChange={(e) => setBranch(e.target.value)} style={{ fontWeight: 600 }}>
            {me.branches.length > 1 && <option value="">{t('All branches')}</option>}
            {me.branches.map((b) => <option key={b.id} value={b.id}>{nm(b, lang)}</option>)}
          </select>
          {can('patients.view') && open('/patients') && <PatientPicker onPick={(p) => nav(`/patients/${p.id}`)} />}
          <span className="grow" />
          {open('/patients') && (can('patients.create') || can('appointments.create')) && <div style={{ position: 'relative' }}>
            <button className="btn primary" aria-expanded={quick} onClick={() => setQuick(!quick)}>+ {t('Quick add')}</button>
            {quick && <div className="results" style={{ minWidth: 200, insetInlineStart: 'auto', insetInlineEnd: 0 }}>
              {can('patients.create') && <button onClick={() => { setQuick(false); setNewPatient(true); }}>{t('New patient')}</button>}
              {can('appointments.create') && <button onClick={() => { setQuick(false); nav('/calendar?new=1'); }}>{t('New appointment')}</button>}
            </div>}
          </div>}
          {can('tasks.view') && <button className="btn" aria-expanded={panel === 'tasks'} onClick={() => setPanel(panel === 'tasks' ? '' : 'tasks')}>{t('Tasks')}{badges.tasks > 0 && <b className="badge num" style={{ marginInlineStart: 6 }}>{badges.tasks}</b>}</button>}
          <button className="btn" aria-expanded={panel === 'alerts'} onClick={() => setPanel(panel === 'alerts' ? '' : 'alerts')}>{t('Alerts')}{alertCount > 0 && <b className="badge num" style={{ marginInlineStart: 6 }}>{alertCount > 99 ? '99+' : alertCount}</b>}</button>
          {open('/patients') && <TourButton on={tour} onClick={() => setTour(!tour)} />}
          <ClockButton />
          <button className="btn" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')} aria-label={t('Language')}>{lang === 'ar' ? 'English' : 'العربية'}</button>
          <div style={{ lineHeight: 1.2 }}><b>{nm(me.user, lang)}</b><div className="muted" style={{ fontSize: 12 }}>{nm(me.org, lang)}</div></div>
          <button className="btn" data-act="account" onClick={() => setAccount(true)}>{secT(lang, t)('My account')}</button>
          <button className="btn" onClick={logout}>{t('Log out')}</button>
        </header>
        {tour && <TourBar onEnd={() => setTour(false)} />}
        <TwoFactorBanner state={(me as any).two_factor} lang={lang} onOpen={() => setAccount(true)} />
        {account && <AccountModal onClose={() => setAccount(false)} />}
        <Routes>
          <Route path="/" element={!rules ? null : !open('/') ? <Navigate to={MENU.find((m) => m.to && m.to !== '/' && open(m.to) && (!m.perm || m.perm.split('|').some(can)))?.to ?? '/settings'} /> : can('dashboard.view') ? <Dashboard /> : !can('patients.view') && (can('faculty.student') || can('faculty.supervise') || can('faculty.intake')) ? <Navigate to="/faculty" /> : <Navigate to="/patients" />} />
          <Route path="/calendar" element={page('/calendar', <CalendarPage />)} />
          <Route path="/patients" element={page('/patients', <PatientsList />)} />
          <Route path="/patients/:id" element={page('/patients/:id', <PatientFile />)} />
          <Route path="/finances" element={page('/finances', <FinancePage />)} />
          <Route path="/invoices/:id" element={page('/invoices/:id', <InvoicePage />)} />
          <Route path="/lab" element={page('/lab', <LabPage />)} />
          <Route path="/crm" element={page('/crm', <CrmPage />)} />
          <Route path="/plans" element={page('/plans', <PlansPage />)} /><Route path="/design" element={page('/design', <DesignPage />)} /><Route path="/cases" element={page('/cases', <CasesPage />)} /><Route path="/radiology" element={page('/radiology', <RadiologyPage />)} /><Route path="/labprod" element={page('/labprod', <LabProdPage />)} /><Route path="/faculty" element={page('/faculty', <FacultyHome />)} /><Route path="/outreach" element={page('/outreach', <OutreachPage />)} />
          <Route path="/inventory" element={page('/inventory', <InventoryPage />)} />
          <Route path="/associates" element={page('/associates', <AssociatesPage />)} />
          <Route path="/analytics" element={page('/analytics', <AnalyticsPage />)} />
          <Route path="/settings" element={page('/settings', <SettingsPage />)} />
          <Route path="/logs" element={page('/logs', <LogsPage />)} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </div>
      {panel === 'tasks' && <TasksPanel onClose={() => setPanel('')} />}{panel === 'alerts' && <AlertsPanel onClose={() => setPanel('')} go={(path) => nav(path)} />}
      {newPatient && <PatientForm onClose={() => setNewPatient(false)} onSaved={(id) => { setNewPatient(false); nav(`/patients/${id}`); }} />}
    </div>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined), [lookups, setLookups] = useState<any>({ rooms: [], visitTypes: [], doctors: [], staff: [] });
  const [lang, setLangState] = useState<Lang>((localStorage.getItem('lang') as Lang) || 'en'), [branch, setBranchState] = useState(localStorage.getItem('branch') || ''), [err, setErr] = useState('');
  // A limited session (two factor required by the group, not set up yet) may ask only who it is: nothing else is loaded for it.
  const [setup, setSetup] = useState(false);   // a server with no organisation yet answers 503 setup_required: the set up screen shows on every page
  const load = () => api<Me>('/api/me').then(async (m) => { if (!(m as any).two_factor?.limited) setLookups(await api('/api/lookups')); setMe(m); }).catch((e) => { if (e.status === 503 && e.data?.code === 'setup_required') setSetup(true); else if (e.status === 401) setMe(null); else setErr(e.message); });
  useTwoFactorWatch(load);
  useEffect(() => { load(); }, []);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; }, [lang]);
  const state = useMemo(() => me && ({
    me, lang, branch: me.branches.some((b) => b.id === branch) ? branch : me.branches.length === 1 ? me.branches[0].id : '', lookups, reloadMe: load,
    setLang: (l: Lang) => { setLangState(l); localStorage.setItem('lang', l); }, setBranch: (b: string) => { setBranchState(b); localStorage.setItem('branch', b); },
    t: makeT(lang), can: (p: string) => me.permissions.includes(p),
  }), [me, lang, branch, lookups]);
  if (setup) return <SetupScreen />;
  // A share link is a public page: it opens without login and without the app menu.
  if (location.pathname.startsWith('/share/')) return <SharePage token={location.pathname.split('/')[2]} t={makeT(lang)} />;
  // pages for people outside the clinic, opened by a private link, with no login
  { const [, kind, token] = location.pathname.split('/'); if (kind === 'plan' && token) return <PublicPlan token={token} />; if (kind === 'run' && token) return <DriverRun token={token} />; if (kind === 'portal' && token) return <PublicPortal token={token} />; if (kind === 'p' && token) return <PortalApp code={token} />; if (kind === 'case' && token) return <PublicCase token={token} />; }
  if (err) return <div className="page"><Err msg={err} /></div>;
  if (me === undefined) return null;
  if (!me || !state) return <Login onDone={load} />;
  if ((me as any).two_factor?.limited) return <ForcedTwoFactor user={me.user as any} lang={lang} setLang={state.setLang} onDone={load} />;
  return <AppCtx.Provider value={state}><Shell /></AppCtx.Provider>;
}
