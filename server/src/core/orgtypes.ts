/**
 * Which organisation type may use which part of Dental Hub. This file is the ONE list: the server refuses a route that is not open to the
 * caller's organisation type (AuthGuard, code `wrong_organisation_type`), and the web app hides the menu items, pages and tabs that are not
 * open to it (it reads the same list from GET /api/org-types). The table in docs/ORG-TYPES.md explains every decision.
 * A route with no decision here is refused for every type, and the test orgtypes.test.ts fails, so a new route cannot be forgotten.
 */
import { tx } from '../db/db';

export type OrgType = 'clinic' | 'clinic_chain' | 'dental_lab' | 'faculty' | 'radiology_centre';
export const ORG_TYPES: OrgType[] = ['clinic', 'clinic_chain', 'dental_lab', 'faculty', 'radiology_centre'];
export const WRONG_ORG_TYPE = 'wrong_organisation_type';

const CLINIC: OrgType[] = ['clinic', 'clinic_chain'];
const LAB: OrgType[] = ['dental_lab'];
const FACULTY: OrgType[] = ['faculty'];
/** Organisations that order work from a linked lab and receive its shipments. A faculty that orders from a lab is one word more: [...CLINIC, ...FACULTY]. */
const LAB_CLIENTS: OrgType[] = [...CLINIC, 'faculty'];   // the faculty orders from a linked lab too, so it follows its deliveries and asks for pickups
const CENTRE: OrgType[] = ['radiology_centre'];
/** Organisations that treat patients in a chair: clinics and the faculty's teaching clinics. */
const TREAT: OrgType[] = [...CLINIC, ...FACULTY];
/** Organisations that keep patient files: those that treat, and the radiology centre (it books, takes pictures and reports). A lab keeps no patients. */
const PATIENTS: OrgType[] = [...TREAT, ...CENTRE];
const ALL: OrgType[] = [...ORG_TYPES];
/** Which kind of import each type may use: a lab keeps no patients and no procedure prices. */
export const IMPORT_KIND_TYPES: Record<'patients' | 'procedures' | 'staff' | 'appointments', OrgType[]> = { patients: PATIENTS, procedures: TREAT, staff: ALL, appointments: PATIENTS };
/** Retired: kept as an address so an old screen gets a clear answer, open to no type. */
const NONE: OrgType[] = [];

/** One rule: the HTTP method (or any), the route pattern as Nest declares it, the types it is open to, and the area name used in the docs table. */
export type RouteRule = { m?: string; p: RegExp; types: OrgType[]; area: string };
export type ResourceRule = { types: OrgType[]; area: string };

/** First match wins, so the specific rules come before the general ones. Paths are the declared patterns, for example /api/patients/:id/chart. */
export const ROUTE_RULES: RouteRule[] = [
  // ---- every organisation: who am I, sign in steps, users, groups, branches, logs, alerts, attendance, salaries, this list itself
  { p: /^\/api\/(me|auth\/.*|org-types|health)$/, types: ALL, area: 'Account and sign in' },
  { p: /^\/api\/users\/:id\/2fa-reset$/, types: ALL, area: 'Account and sign in' },
  { p: /^\/api\/(import\/.*|go-live)$/, types: ALL, area: 'Settings: import from a file and the go live list (each kind of import is open to the types in IMPORT_KIND_TYPES)' },
  { p: /^\/api\/security\/two-factor-clinic$/, types: ALL, area: 'Account and sign in: two factor for the whole organisation (each organisation has its own switch)' },
  { p: /^\/api\/(lookups|permissions|permission-groups.*|users.*|branches.*|rooms)$/, types: ALL, area: 'Settings: users, groups, branches' },
  { p: /^\/api\/logs\/.*$/, types: ALL, area: 'Logs' },
  { p: /^\/api\/(badges|alerts|attendance.*|salaries.*|settings\/clinic)$/, types: ALL, area: 'Staff, alerts and organisation profile' },
  { p: /^\/api\/(treasury\/.*|expenses\/:id\/(pay|payments)|expense-payments\/:id|associates\/:id\/statement|inventory\/.*)$/, types: ALL, area: 'Money boxes, expenses, suppliers and stock' },
  { m: 'GET', p: /^\/api\/catalog$/, types: ALL, area: 'Procedure catalogue (read)' },
  { p: /^\/api\/analytics\/hub$/, types: ALL, area: 'Hub analytics' },

  // ---- the clinic side of a link: lab orders to an outside lab, referrals to a centre or a faculty, the results that come back
  // the lab link is open to the faculty too: it sends lab orders for its own patients to a linked lab (a student's order waits for the supervisor first)
  { p: /^\/api\/(associates\/:id\/hub-link|lab-orders\/:id\/(send-to-hub|at-lab|cancel-request.*|cancel-at-lab|photos\/:photo)|lab-price-lists|lab-invoices)$/, types: TREAT, area: 'Clinic side of the lab link (clinics and the faculty)' },
  { p: /^\/api\/associates\/:id\/(rad-link|rad-prices|rad-statements)$/, types: CLINIC, area: 'Clinic side of the radiology centre link' },
  { p: /^\/api\/lab-orders\/(:id\/(shipping|received|not-received|pickup|pickup\/cancel)|by-hub-case\/:caseId)$/, types: LAB_CLIENTS, area: 'Clinic side of the lab link: deliveries and pickups' },
  { p: /^\/api\/(rad-orders.*|patients\/:id\/rad-referral-preview)$/, types: CLINIC, area: 'Clinic side of the radiology centre link' },
  { p: /^\/api\/(fac-partners\/.*|faculty-referrals.*)$/, types: CLINIC, area: 'Clinic side of the faculty link' },
  { p: /^\/api\/lab-orders\/:id\/produce$/, types: NONE, area: 'Retired: a clinic order made into a case of the same organisation (now sent to a linked lab)' },

  // ---- a dental lab only
  { p: /^\/api\/labprod\/.*$/, types: LAB, area: 'Lab production' },
  // ---- a faculty only
  { p: /^\/api\/faculty\/.*$/, types: FACULTY, area: 'Faculty teaching' },
  // ---- a radiology centre only
  { p: /^\/api\/(radiology\/.*|rad-referrals\/.*)$/, types: CENTRE, area: 'Radiology centre work' },

  // ---- organisations that treat (clinics and the faculty): leads and waiting lists, campaigns, the patient portal. Insurance claims stay with clinics.
  { p: /^\/api\/leads\/.*$/, types: TREAT, area: 'CRM leads' },
  { p: /^\/api\/(campaigns\/.*|campaign-messages\/:id)$/, types: TREAT, area: 'Campaigns' },
  { p: /^\/api\/(portal-accounts.*|portal-settings|patients\/:id\/(portal-account|portal-link))$/, types: TREAT, area: 'Patient portal (staff side)' },

  // ---- organisations that treat: chart, plans, designs, cases, notes, dictation, face landmarks, implant planning
  { p: /^\/api\/(patients\/:id\/(chart|operations|conditions|perio|oral-score)|operations\/:id|tooth-conditions\/:id|perio\/:id)$/, types: TREAT, area: 'Tooth chart and gum chart' },
  { p: /^\/api\/(plans\/.*|designs\/.*|ceph\/.*|cad\/.*|implant\/check|cases\/.*|notes\/structure|ai\/(transcribe.*|face-landmarks)|studies\/:id\/implant-plans)$/, types: TREAT, area: 'Plans, designs, cases, notes and dictation' },

  // ---- organisations with patient files: patients, calendar, money from patients, pictures, reports, messages
  // the demo tour walks through a clinic's screens on one sample patient: only a clinic has it (docs/DEMO-TOUR.md)
  { p: /^\/api\/tour(\/visit)?$/, types: CLINIC, area: 'Demo tour' },
  { p: /^\/api\/(patients.*|appointments.*)$/, types: PATIENTS, area: 'Patients and calendar' },
  { p: /^\/api\/(procedures.*|price-lists.*|conditions)$/, types: PATIENTS, area: 'Procedures and prices' },
  { p: /^\/api\/(invoices.*|payments.*)$/, types: PATIENTS, area: 'Patient invoices and payments' },
  { p: /^\/api\/(studies\/.*|files\/.*|findings\/:id|share-links\/:id|seg-jobs\/:id|ai\/.*|reports\/:id\/sign|links\/:id\/revoke)$/, types: PATIENTS, area: 'Pictures, analysis and written reports' },
  { p: /^\/api\/(reminders.*|messages\/.*|messaging\/.*)$/, types: PATIENTS, area: 'Messages to patients' },
  { p: /^\/api\/(dashboard\/.*|analytics)$/, types: PATIENTS, area: 'Dashboard and clinic analytics' },
];

/** The generic lists under /api/r/:res. A list with no decision here is refused for every type. */
export const RESOURCE_RULES: Record<string, ResourceRule> = {
  associates: { types: ALL, area: 'Associates (suppliers and partners)' }, 'expense-categories': { types: ALL, area: 'Expenses' }, expenses: { types: ALL, area: 'Expenses' },
  treasuries: { types: ALL, area: 'Money boxes' }, items: { types: ALL, area: 'Stock' }, tasks: { types: ALL, area: 'Tasks' },
  studies: { types: PATIENTS, area: 'Pictures' }, encounters: { types: TREAT, area: 'Visit notes' }, prescriptions: { types: TREAT, area: 'Prescriptions' },
  rooms: { types: PATIENTS, area: 'Calendar' }, 'visit-types': { types: PATIENTS, area: 'Calendar' }, 'message-templates': { types: PATIENTS, area: 'Messages to patients' },
  'report-templates': { types: PATIENTS, area: 'Written reports' }, reports: { types: PATIENTS, area: 'Written reports' },
  cases: { types: TREAT, area: 'Case collaboration' }, plans: { types: TREAT, area: 'Treatment plans' }, designs: { types: TREAT, area: 'Design and planning' },
  implants: { types: TREAT, area: 'Design and planning' }, 'ortho-records': { types: TREAT, area: 'Design and planning' },
  'lab-orders': { types: TREAT, area: 'Lab orders to an outside lab' }, leads: { types: TREAT, area: 'CRM leads' }, 'insurance-approvals': { types: CLINIC, area: 'Insurance' },
  claims: { types: CLINIC, area: 'Insurance' }, campaigns: { types: TREAT, area: 'Campaigns' }, 'portal-requests': { types: TREAT, area: 'Patient portal (staff side)' },
  'fac-partners': { types: CLINIC, area: 'Clinic side of the faculty link' },
  'lab-products': { types: LAB, area: 'Lab production' }, 'lab-cases': { types: LAB, area: 'Lab production' },
  'rad-referrals': { types: CENTRE, area: 'Radiology centre work' },
};
/** Every faculty list is a faculty's own: fac-students, fac-requirements, fac-cases, fac-exams, fac-departments and the others the faculty module adds. */
const FACULTY_LIST = /^fac-(?!partners$)/;

/** The menu of the web app: each page path and the types it is shown to. The web app keeps no list of its own. */
export const MENU_RULES: Record<string, OrgType[]> = {
  '/': PATIENTS, '/calendar': PATIENTS, '/patients': PATIENTS, '/lab': TREAT, '/plans': TREAT, '/design': TREAT, '/cases': TREAT,
  '/radiology': [...CLINIC, ...CENTRE], '/labprod': LAB, '/faculty': FACULTY, '/outreach': TREAT, '/crm': TREAT, '/finances': PATIENTS,
  '/inventory': ALL, '/associates': ALL, '/settings': ALL, '/logs': ALL, '/analytics': ALL,
};
/** Tabs inside a page that differ by type. A tab not named here follows its page. */
export const TAB_RULES: Record<string, Record<string, OrgType[]>> = {
  radiology: { Referrals: CENTRE, Reports: PATIENTS, 'Report templates': PATIENTS, Numbers: CENTRE, 'Linked clinics': CENTRE, 'Prices for clinics': CENTRE, Statements: CENTRE, 'Sent to a centre': CLINIC },
  associates: { Labs: TREAT, Suppliers: ALL, 'Insurance companies': CLINIC, 'Referring doctors': [...CLINIC, ...CENTRE], Attendance: ALL, Salaries: ALL, 'Radiology centres': CLINIC, 'Teaching faculties': CLINIC },
  analytics: { clinic: PATIENTS, hub: ALL },
  outreach: { 'Insurance claims': CLINIC },
  settings: { 'Procedures and prices': PATIENTS, Rooms: PATIENTS, 'Visit types': PATIENTS, Messaging: PATIENTS, Dictation: TREAT, Import: ALL, 'Go live': ALL },
};

export function resourceRule(res: string): ResourceRule | null {
  return RESOURCE_RULES[res] ?? (FACULTY_LIST.test(res) ? { types: FACULTY, area: 'Faculty teaching' } : null);
}
export function routeRule(method: string, path: string): RouteRule | null {
  return ROUTE_RULES.find((r) => (!r.m || r.m === method) && r.p.test(path)) ?? null;
}
/** The types a request may come from, or null when the route has no decision (then nobody may use it). */
export function allowedTypes(method: string, path: string, params: Record<string, string> = {}): OrgType[] | null {
  if (/^\/api\/r\/:res/.test(path)) {
    if (!params.res) return ALL;
    const r = resourceRule(params.res); if (r) return r.types;
    const { RESOURCES } = require('../modules/resources');   // eslint-disable-line @typescript-eslint/no-require-imports
    return RESOURCES[params.res] ? null : ALL;   // a list without a decision is refused; a list that does not exist gets its plain 404 from the list engine
  }
  return routeRule(method, path)?.types ?? null;
}

const cache = new Map<string, { type: OrgType; at: number }>();
/** The type of an organisation, kept for a minute (types are set when an organisation is created). */
export async function orgTypeOf(orgId: string): Promise<OrgType | null> {
  const hit = cache.get(orgId); if (hit && Date.now() - hit.at < 60_000) return hit.type;
  const [o] = await tx({ orgId }, (q) => q<{ type: OrgType }>('select type from organisations where id = $1', [orgId]));
  if (o) cache.set(orgId, { type: o.type, at: Date.now() });
  return o?.type ?? null;
}
export const TYPE_NAMES: Record<OrgType, string> = { clinic: 'a clinic', clinic_chain: 'a clinic chain', dental_lab: 'a dental lab', faculty: 'a dental faculty', radiology_centre: 'a radiology centre' };
export function wrongTypeSentence(type: OrgType | null, allowed: OrgType[]): string {
  if (!allowed.length) return 'This part was retired and is not open to any organisation.';
  const where = [...new Set(allowed.map((t) => TYPE_NAMES[t]))].join(' or ');
  return `This part is for ${where}. Your organisation is ${type ? TYPE_NAMES[type] : 'of an unknown type'}.`;
}
/** What the web app shows to one type: the menu pages and the tabs. */
export function menuFor(type: OrgType) {
  return { type, menu: Object.entries(MENU_RULES).filter(([, t]) => t.includes(type)).map(([p]) => p),
    tabs: Object.fromEntries(Object.entries(TAB_RULES).map(([page, tabs]) => [page, Object.entries(tabs).filter(([, t]) => t.includes(type)).map(([k]) => k)])),
    named: Object.fromEntries(Object.entries(TAB_RULES).map(([page, tabs]) => [page, Object.keys(tabs)])) };
}

/** The route as Nest declares it: method and full path pattern, for example ['GET', '/api/patients/:id/chart']. */
export function declaredRoute(cls: any, handler: any): [string, string] {
  const { PATH_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');   // eslint-disable-line @typescript-eslint/no-require-imports
  const { RequestMethod } = require('@nestjs/common');   // eslint-disable-line @typescript-eslint/no-require-imports
  const join = (...parts: (string | string[] | undefined)[]) => ('/' + parts.map((p) => (Array.isArray(p) ? p[0] : p) ?? '').filter(Boolean).join('/')).replace(/\/+/g, '/').replace(/(.)\/$/, '$1');
  return [RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) ?? 0], join(Reflect.getMetadata(PATH_METADATA, cls), Reflect.getMetadata(PATH_METADATA, handler))];
}

// ---------- the faculty's students
/** Parts a faculty student never reaches, whatever permission a group gives by mistake: the CRM, campaigns, the portal's staff side, messages to
 * patients, and lab orders through the clinic screens (a student asks for a lab order through the faculty screens, and a supervisor approves it). */
export const STUDENT_CLOSED: RegExp[] = [
  /^\/api\/(leads\/.*|campaigns\/.*|campaign-messages\/:id|portal-accounts.*|portal-settings|patients\/:id\/(portal-account|portal-link))$/,
  /^\/api\/(reminders.*|messages\/.*|messaging\/.*)$/,
  /^\/api\/(associates\/:id\/hub-link|lab-orders\/:id\/.*|lab-price-lists|lab-invoices)$/,
];
const STUDENT_CLOSED_LISTS = ['leads', 'campaigns', 'portal-requests', 'lab-orders', 'message-templates'];
export const STUDENT_CLOSED_CODE = 'not_for_students';
const students = new Map<string, { yes: boolean; at: number }>();
/** The refusal sentence when a faculty student calls a part closed to students, or null. Only faculty organisations are looked at. */
export async function studentRefusal(type: OrgType | null, orgId: string, userId: string, method: string, route: string, params: Record<string, string> = {}): Promise<string | null> {
  if (type !== 'faculty') return null;
  const closed = /^\/api\/r\/:res/.test(route) ? STUDENT_CLOSED_LISTS.includes(params.res ?? '') : STUDENT_CLOSED.some((rx) => rx.test(route));
  if (!closed) return null;
  const key = `${orgId}:${userId}`, hit = students.get(key);
  let yes = hit && Date.now() - hit.at < 60_000 ? hit.yes : null;
  if (yes === null) { yes = (await tx({ orgId }, (q) => q('select 1 from fac_students where org_id = $1 and user_id = $2 and deleted_at is null', [orgId, userId]))).length > 0; students.set(key, { yes, at: Date.now() }); }
  return yes ? 'Students do not use this part. Ask your supervisor or the screening clinic.' : null;
}
