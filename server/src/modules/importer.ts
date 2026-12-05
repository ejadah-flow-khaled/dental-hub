/**
 * Bringing a clinic's existing data into Dental Hub (Settings, Import): patients, the price list, staff users and future appointments,
 * from a CSV or Excel file. The same code makes the dry run and the import, so what the dry run shows is what the import does.
 * Every row gets one result: add, update, skip (with the reason) or error (with the reason). Nothing is half imported: the import runs
 * in one transaction. Each import is a batch that IT can undo within 7 days if nothing was added to those records since.
 * Only counts go to the audit log; patient data never leaves the server.
 */
import * as crypto from 'crypto';
import { Auth, audit, hashPassword } from '../core/auth';
import type { Q } from '../db/db';
import { MAX_ROWS, Table } from '../core/sheet';

export type Kind = 'patients' | 'procedures' | 'staff' | 'appointments';
export const KINDS: Kind[] = ['patients', 'procedures', 'staff', 'appointments'];
export type Field = { key: string; label: string; label_ar: string; required?: boolean; guesses: string[] };

const F = (key: string, label: string, label_ar: string, guesses: string[], required = false): Field => ({ key, label, label_ar, guesses: [key, label, label_ar, ...guesses], required });
export const FIELDS: Record<Kind, Field[]> = {
  patients: [
    F('file_no', 'File number', 'رقم الملف', ['file', 'file no', 'file number', 'patient no', 'patient number', 'patient id', 'id', 'code', 'رقم الملف', 'رقم المريض', 'كود', 'الكود', 'ملف']),
    F('name', 'Name', 'الاسم', ['name', 'full name', 'patient', 'patient name', 'الاسم', 'اسم المريض', 'الاسم بالكامل', 'المريض']),
    F('first_name', 'First name', 'الاسم الأول', ['first name', 'firstname', 'given name', 'الاسم الاول', 'الاسم الأول']),
    F('last_name', 'Last name', 'اسم العيلة', ['last name', 'lastname', 'family name', 'surname', 'اسم العائله', 'اسم العيله', 'اللقب']),
    F('name_en', 'Name in English', 'الاسم بالإنجليزي', ['english name', 'name english', 'name (english)', 'الاسم بالانجليزي', 'الاسم انجليزي']),
    F('phone', 'Mobile', 'الموبايل', ['mobile', 'phone', 'mobile number', 'phone number', 'tel', 'telephone', 'cell', 'whatsapp', 'الموبايل', 'المحمول', 'رقم الموبايل', 'التليفون', 'الهاتف', 'رقم التليفون', 'تليفون', 'موبايل', 'واتساب']),
    F('phone2', 'Second phone', 'تليفون تاني', ['phone 2', 'second phone', 'other phone', 'home phone', 'تليفون 2', 'هاتف 2', 'تليفون اخر', 'تليفون آخر']),
    F('birth_date', 'Birth date', 'تاريخ الميلاد', ['birth date', 'date of birth', 'dob', 'birthday', 'birthdate', 'تاريخ الميلاد', 'الميلاد', 'تاريخ الولادة']),
    F('gender', 'Gender', 'النوع', ['gender', 'sex', 'النوع', 'الجنس', 'ذكر/انثى']),
    F('email', 'Email', 'الإيميل', ['email', 'e-mail', 'mail', 'الايميل', 'البريد', 'البريد الالكتروني', 'البريد الإلكتروني']),
    F('address', 'Address', 'العنوان', ['address', 'العنوان', 'السكن']),
    F('branch', 'Branch', 'الفرع', ['branch', 'clinic', 'الفرع', 'العيادة']),
    F('notes', 'Notes', 'ملاحظات', ['notes', 'note', 'comments', 'remarks', 'ملاحظات', 'ملاحظة']),
    F('medical_alert', 'Medical alert', 'تنبيه طبي', ['medical alert', 'alert', 'allergy', 'allergies', 'medical notes', 'تنبيه طبي', 'حساسية', 'امراض', 'أمراض مزمنة']),
    F('referral', 'Referral source', 'مصدر الإحالة', ['referral', 'source', 'how did you hear', 'referred by', 'مصدر الاحالة', 'المصدر', 'عرفتنا ازاي']),
    F('insurance_company', 'Insurance company', 'شركة التأمين', ['insurance', 'insurance company', 'insurer', 'التأمين', 'شركة التأمين', 'شركة التامين']),
    // kept in the patient's notes: what the old system knew that has no column of its own here
    F('title', 'Title', 'اللقب', ['title', 'اللقب']),
    F('nationality', 'Nationality', 'الجنسية', ['nationality', 'الجنسيه', 'الجنسية']),
    F('country', 'Country', 'البلد', ['country', 'البلد', 'الدوله', 'الدولة']),
    F('referral_details', 'Referral details', 'تفاصيل الإحالة', ['referral details', 'referred by details', 'تفاصيل الاحاله']),
    F('tags', 'Tags', 'الوسوم', ['tags', 'patient tags', 'patienttags', 'الوسوم']),
    F('doctor_name', 'Doctor in the old system', 'الدكتور في السيستم القديم', ['doctor', 'dentist', 'الدكتور', 'الطبيب']),
    F('registered_on', 'Registered on', 'اتسجل في', ['created', 'registered', 'registration date', 'تاريخ التسجيل']),
    F('old_balance', 'Balance left in the old system', 'المتبقي في السيستم القديم', ['remaining', 'balance due', 'amount due', 'المتبقي', 'الباقي']),
  ],
  procedures: [
    F('code', 'Code', 'الكود', ['code', 'procedure code', 'الكود', 'كود الإجراء']),
    F('name', 'Procedure', 'الإجراء', ['procedure', 'name', 'service', 'treatment', 'item', 'الإجراء', 'الاجراء', 'الخدمة', 'العلاج', 'الاسم'], true),
    F('name_ar', 'Name in Arabic', 'الاسم بالعربي', ['arabic name', 'name arabic', 'name (arabic)', 'الاسم بالعربي', 'الاسم عربي']),
    F('category', 'Category', 'القسم', ['category', 'department', 'group', 'القسم', 'التصنيف', 'الفئة']),
    F('price', 'Price', 'السعر', ['price', 'fee', 'cost', 'amount', 'السعر', 'الثمن', 'التكلفة', 'السعر بالجنيه'], true),
  ],
  staff: [
    F('name', 'Name', 'الاسم', ['name', 'full name', 'employee', 'الاسم', 'اسم الموظف'], true),
    F('name_ar', 'Name in Arabic', 'الاسم بالعربي', ['arabic name', 'الاسم بالعربي']),
    F('email', 'Email', 'الإيميل', ['email', 'e-mail', 'login', 'الايميل', 'البريد', 'البريد الالكتروني'], true),
    F('group', 'Permission group', 'مجموعة الصلاحيات', ['group', 'role', 'permission group', 'job role', 'الوظيفة', 'الدور', 'المجموعة', 'الصلاحية'], true),
    F('branches', 'Branches', 'الفروع', ['branch', 'branches', 'الفرع', 'الفروع']),
    F('doctor', 'Dentist', 'دكتور', ['doctor', 'dentist', 'is doctor', 'دكتور', 'طبيب', 'دكتور؟']),
    F('job_title', 'Job title', 'المسمى الوظيفي', ['job title', 'title', 'position', 'المسمى', 'المسمى الوظيفي']),
  ],
  appointments: [
    F('patient_file_no', 'Patient file number', 'رقم ملف المريض', ['file', 'file no', 'file number', 'patient file', 'patient no', 'رقم الملف', 'رقم ملف المريض']),
    F('patient_phone', 'Patient mobile', 'موبايل المريض', ['mobile', 'phone', 'patient phone', 'patient mobile', 'الموبايل', 'التليفون', 'موبايل المريض']),
    F('date', 'Date', 'التاريخ', ['date', 'day', 'appointment date', 'التاريخ', 'اليوم', 'تاريخ الميعاد'], true),
    F('time', 'Time', 'الساعة', ['time', 'start', 'start time', 'hour', 'الساعة', 'الوقت', 'ميعاد']),   // may be empty when the date column also holds the time
    F('minutes', 'Minutes', 'المدة بالدقايق', ['minutes', 'duration', 'length', 'المدة', 'الدقائق', 'المدة بالدقايق']),
    F('doctor', 'Doctor', 'الدكتور', ['doctor', 'dentist', 'provider', 'الدكتور', 'الطبيب']),
    F('room', 'Room', 'الغرفة', ['room', 'chair', 'operatory', 'الغرفة', 'الكرسي', 'العيادة']),
    F('visit_type', 'Visit type', 'نوع الزيارة', ['visit type', 'type', 'reason', 'نوع الزيارة', 'النوع', 'سبب الزيارة']),
    F('branch', 'Branch', 'الفرع', ['branch', 'الفرع']),
    F('note', 'Note', 'ملاحظة', ['note', 'notes', 'comment', 'ملاحظة', 'ملاحظات']),
    F('status', 'Status in the old system', 'الحالة في السيستم القديم', ['status', 'appointment status', 'الحاله', 'الحالة']),
  ],
};

// ---------- reading values
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩', FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export const westernDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)));
const norm = (s: string) => westernDigits(s).toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The best column for each field, from the headings, in English or Arabic. */
/**
 * Exports of other clinic systems that are recognised by their headings, with the column for each of our fields.
 * Dentolize: the patient list export (Patients, CSV, 73 columns), read from a real export on 5 December 2026. Its "ID" is the
 * system's own patient number and becomes our file number; "Patient ID" is a free field that is mostly empty. "National ID" is
 * deliberately not imported. The appointment columns are the patient's last appointment, used by the appointments import.
 */
export const KNOWN_EXPORTS: { name: string; signature: string[]; columns: Partial<Record<Kind, Record<string, string>>> }[] = [{
  name: 'Dentolize',
  signature: ['Phone Number Valid', 'Last Appointment Status', 'Price List Group', 'Remaining Pulses / Sessions'],
  columns: {
    patients: { file_no: 'ID', first_name: 'First Name', last_name: 'Last Name', phone: 'Phone Number', phone2: 'Secondary Number', email: 'Email', gender: 'Gender', birth_date: 'Date of Birth', address: 'Address', branch: 'Branch', referral: 'Referral', notes: 'Details', insurance_company: 'Insurance Company', title: 'Title', nationality: 'Nationality', country: 'Country', referral_details: 'Referral Details', tags: 'patientTags', doctor_name: 'Doctor', registered_on: 'Created', old_balance: 'Remaining' },
    appointments: { patient_file_no: 'ID', patient_phone: 'Phone Number', date: 'Last Appointment Date', room: 'Last Appointment Room', branch: 'Branch', status: 'Last Appointment Status' },
  },
}];
export function knownExport(headers: string[]) {
  const H = new Set(headers.map(norm));
  return KNOWN_EXPORTS.find((e) => e.signature.every((h) => H.has(norm(h)))) ?? null;
}

export function guessMapping(kind: Kind, headers: string[]): Record<string, number> {
  const out: Record<string, number> = {}, used = new Set<number>(), H = headers.map(norm);
  const known = knownExport(headers)?.columns[kind];
  if (known) { for (const [key, h] of Object.entries(known)) { const i = H.indexOf(norm(h)); if (i >= 0) out[key] = i; } return out; }
  for (const exact of [true, false]) for (const f of FIELDS[kind]) {
    if (out[f.key] !== undefined) continue;
    if (!exact && f.key === 'name' && (out.first_name !== undefined || out.last_name !== undefined)) continue;
    const g = f.guesses.map(norm);
    const i = H.findIndex((h, j) => !used.has(j) && h && (exact ? g.includes(h) : g.some((x) => x.length > 3 && (h.includes(x) || x.includes(h)))));
    if (i >= 0) { out[f.key] = i; used.add(i); }
  }
  return out;
}

/** An Egyptian number given locally (01x...) becomes +20...; a number with 00 or + keeps its country code. */
export function normalisePhone(raw: string): string | null {
  let s = westernDigits(raw).replace(/[\s\-()._]/g, '');   // Dentolize writes +20_1012345678
  if (!s) return null;
  if (s.startsWith('00')) s = '+' + s.slice(2);
  s = s.replace(/^\+?200(1[0125]\d{8})$/, '+20$1');   // a local leading zero kept after the country code: +20 01012345678
  if (/^0?1[0125]\d{8}$/.test(s)) s = '+20' + s.replace(/^0/, '');
  else if (/^20 ?1[0125]\d{8}$/.test(s)) s = '+' + s;
  else if (/^0[2-9]\d{7,8}$/.test(s)) s = '+20' + s.slice(1);   // a landline with its area code
  if (s.startsWith('+20')) return /^\+20(1[0125]\d{8}|[2-9]\d{7,8})$/.test(s) ? s : null;   // Egypt: a mobile of 10 digits, or a landline with its area code
  return /^\+\d{8,15}$/.test(s) ? s : null;
}

/** Day/month/year (the Egyptian way), year-month-day, or an Excel date number. Returns YYYY-MM-DD or null. */
export function parseDate(raw: string): string | null {
  const s = westernDigits(raw).trim(); if (!s) return null;
  let y: number, m: number, d: number, x: RegExpExecArray | null;
  if ((x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(s))) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?: .*)?$/.exec(s))) { d = +x[1]; m = +x[2]; y = +x[3]; }
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/.exec(s))) { d = +x[1]; m = +x[2]; y = +x[3] + (+x[3] > 30 ? 1900 : 2000); }
  else if (/^\d{4,5}(\.\d+)?$/.test(s) && +s > 1000 && +s < 80000) { const t = new Date(Math.round((+s - 25569) * 86400000)); y = t.getUTCFullYear(); m = t.getUTCMonth() + 1; d = t.getUTCDate(); }
  else return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d || y < 1900 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 9:30, 09:30, 9:30 pm, 9:30 م, 21:30, or an Excel time fraction. Returns HH:MM or null. */
export function parseTime(raw: string): string | null {
  const s = westernDigits(raw).trim().toLowerCase(); if (!s) return null;
  if (/^0?\.\d+$/.test(s)) { const mins = Math.round(+s * 1440); return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`; }
  const x = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.|ص|م|صباحا|مساء|مساءً|صباحاً)?$/.exec(s.replace(/\s+/g, ' '));
  if (!x) { const dt = /\d{4}-\d{2}-\d{2}[ T](\d{2}):(\d{2})/.exec(s); return dt ? `${dt[1]}:${dt[2]}` : null; }
  let h = +x[1]; const mm = +(x[2] ?? 0), suf = x[3] ?? '';
  if (/^(pm|p\.m\.|م|مساء|مساءً)$/.test(suf) && h < 12) h += 12;
  if (/^(am|a\.m\.|ص|صباحا|صباحاً)$/.test(suf) && h === 12) h = 0;
  if (h > 23 || mm > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
export function parseGender(raw: string): 'male' | 'female' | null | 'bad' {
  const s = norm(raw); if (!s) return null;
  if (['male', 'm', 'man', 'ذكر', 'ذ', 'رجل', 'ولد'].includes(s)) return 'male';
  if (['female', 'f', 'woman', 'انثي', 'انثى', 'ا', 'ست', 'سيده', 'بنت'].includes(s)) return 'female';
  return 'bad';
}
export function parseMoney(raw: string): number | null {
  const s = westernDigits(raw).replace(/[٬,\s]|egp|le|l\.e\.|جنيه|ج\.م|ج/gi, '').replace('٫', '.');
  if (!s) return null; const n = Number(s); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
const yes = (raw: string) => ['yes', 'y', 'true', '1', 'نعم', 'اه', 'ايوه', 'دكتور', 'طبيب', 'x', '✓'].includes(norm(raw));
const CATEGORIES = ['Restoration', 'Endo', 'Crown', 'Prosthesis', 'Implantation', 'Perio', 'Cosmetics', 'Surgery', 'Orthodontics', 'Diagnosis', 'Pedo', 'Old work'];
const CAT_AR: Record<string, string> = { 'حشو': 'Restoration', 'حشوات': 'Restoration', 'علاج جذور': 'Endo', 'عصب': 'Endo', 'تيجان': 'Crown', 'تاج': 'Crown', 'تركيبات': 'Prosthesis', 'زراعه': 'Implantation', 'زرع': 'Implantation', 'لثه': 'Perio', 'تجميل': 'Cosmetics', 'جراحه': 'Surgery', 'تقويم': 'Orthodontics', 'تشخيص': 'Diagnosis', 'اطفال': 'Pedo' };
function parseCategory(raw: string): string | null | 'bad' {
  const s = norm(raw); if (!s) return null;
  const en = CATEGORIES.find((c) => norm(c) === s); if (en) return en;
  return CAT_AR[s] ?? 'bad';
}

// ---------- the result of one row
export type RowResult = { line: number; status: 'add' | 'update' | 'skip' | 'error'; reason?: string; value?: string; label?: string; plan?: any; warnings?: string[] };
export type Analysis = { kind: Kind; rows_total: number; add: number; update: number; skip: number; error: number; rows: RowResult[]; notes: string[] };
export class ImportRefused extends Error {}

export const REASONS = {
  noName: 'The name is missing',
  badPhone: 'The mobile number is not valid',
  badDate: 'The date is not valid',
  futureBirth: 'The birth date is in the future',
  badGender: 'The gender is not male or female',
  badFileNo: 'The file number is not a whole number',
  badEmail: 'The email address is not valid',
  unknownBranch: 'There is no branch with this name',
  dupInFile: 'The same file number, or the same name with the same mobile number, is already on an earlier row of this file',
  noNameColumn: 'Choose a column for the name, or for the first and last name',
  cancelledInFile: 'The appointment is canceled, missed or done in the old system: skipped',
  waitingList: 'The patient is on the waiting list in the old system, with no booked time: skipped',
  noAppointment: 'This row has no appointment: skipped',
  existsSkip: 'A patient with this file number or mobile number already exists: skipped as chosen',
  twoPatients: 'The file number and the mobile number belong to two different patients',
  noPrice: 'The price is missing or not a number',
  badCategory: 'The category is not one of the list',
  procExistsSkip: 'A procedure with this code or name already exists: skipped as chosen',
  dupProcInFile: 'The same procedure is already on an earlier row of this file',
  unknownGroup: 'There is no permission group with this name',
  dupEmailInFile: 'The same email is already on an earlier row of this file',
  staffExistsSkip: 'This person is already a user of this organisation: skipped as chosen',
  noPatientKey: 'Give the patient file number or mobile number',
  unknownPatient: 'No patient with this file number or mobile number',
  badTime: 'The time is not valid',
  past: 'The appointment is not in the future: only future appointments are imported',
  badMinutes: 'The length in minutes is not valid',
  unknownDoctor: 'There is no dentist with this name',
  unknownRoom: 'There is no room with this name in that branch',
  unknownVisitType: 'There is no visit type with this name',
  apptExists: 'This patient already has an appointment at this time: skipped',
  // warnings: the row is kept and what could not be used is said
  warnPhone: 'The mobile number is not valid: the patient is kept without it, and the number as written is in the notes',
  warnPhone2: 'The second phone is not valid: it is kept in the notes',
  warnBirth: 'The birth date is not valid or not possible: the patient is kept without it',
  warnGender: 'The gender is not male or female: the patient is kept without it',
  warnEmail: 'The email address is not valid: the patient is kept without it',
  warnSharedPhone: 'Another person on this file has the same mobile number (a family number): both are kept',
  warnRoom: 'There is no room with this name in that branch: the appointment is kept without a room',
  tooMany: `The file has more than ${MAX_ROWS.toLocaleString('en')} rows. Split it into smaller files`,
};

type Ctx = { q: Q; a: Auth; table: Table; mapping: Record<string, number>; onExisting: 'skip' | 'update' };
const cell = (c: Ctx, row: string[], key: string) => (c.mapping[key] !== undefined && c.mapping[key] >= 0 ? String(row[c.mapping[key]] ?? '').trim() : '');

async function branchFinder(q: Q, a: Auth) {
  const rows: any[] = await q('select id, name, name_ar, code from branches where deleted_at is null order by name');
  const allowed = rows.filter((b) => !a.branchIds.length || a.branchIds.includes(b.id));
  return { first: allowed[0]?.id as string | undefined, find: (s: string) => { const n = norm(s); return allowed.find((b) => [b.name, b.name_ar, b.code].some((x) => x && norm(x) === n))?.id as string | undefined; } };
}

// ---------- analysis per kind
async function analysePatients(c: Ctx): Promise<RowResult[]> {
  const { q, a } = c, br = await branchFinder(q, a);
  const existing: any[] = await q(`select p.id, p.file_no, pe.phone, pe.full_name from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null`);
  const byFile = new Map<number, string>(existing.map((r) => [Number(r.file_no), r.id])), byPhoneName = new Map<string, string>();
  // an existing patient is the same person when the file number matches, or when both the mobile number and the name match:
  // in Egypt a family often shares one mobile number, so a number alone never merges two people
  for (const r of existing) if (r.phone) byPhoneName.set(`${r.phone}|${norm(r.full_name ?? '')}`, r.id);
  const seenFile = new Map<number, number>(), seenPhone = new Map<string, Map<string, number>>(), out: RowResult[] = [];
  const today = new Date().toISOString().slice(0, 10);
  c.table.rows.forEach((row, i) => {
    const line = i + 2, v = (k: string) => cell(c, row, k);
    const name = v('name') || [v('first_name'), v('last_name')].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const rawPhone = v('phone'), rawPhone2 = v('phone2'), rawFile = westernDigits(v('file_no')), rawBirth = v('birth_date'), rawGender = v('gender'), rawEmail = v('email'), rawBranch = v('branch');
    const err = (reason: string, value?: string) => out.push({ line, status: 'error', reason, value, label: name || undefined });
    const warnings: string[] = [], extra: string[] = [], shown: string[] = [];
    if (!name) return err(REASONS.noName);
    let phone = rawPhone ? normalisePhone(rawPhone) : null; if (rawPhone && !phone) { warnings.push(REASONS.warnPhone); extra.push(`Mobile as written in the old system: ${rawPhone}`); shown.push(rawPhone); }
    const phone2 = rawPhone2 ? normalisePhone(rawPhone2) : null; if (rawPhone2 && !phone2) { warnings.push(REASONS.warnPhone2); extra.push(`Second phone as written in the old system: ${rawPhone2}`); shown.push(rawPhone2); }
    const fileNo = rawFile ? Number(rawFile.replace(/\.0+$/, '')) : null; if (rawFile && !(Number.isInteger(fileNo) && fileNo! > 0 && fileNo! < 2e9)) return err(REASONS.badFileNo, rawFile);
    let birth = rawBirth ? parseDate(rawBirth) : null; if (rawBirth && (!birth || birth > today)) { birth = null; warnings.push(REASONS.warnBirth); shown.push(rawBirth); }
    let gender = parseGender(rawGender); if (gender === 'bad') { gender = null; warnings.push(REASONS.warnGender); shown.push(rawGender); }
    let email: string | null = rawEmail || null; if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { warnings.push(REASONS.warnEmail); extra.push(`Email as written in the old system: ${email}`); shown.push(email); email = null; }
    const branch = rawBranch ? br.find(rawBranch) : br.first; if (!branch) return err(REASONS.unknownBranch, rawBranch);
    if (fileNo && seenFile.has(fileNo)) return err(REASONS.dupInFile, String(fileNo));
    const nn = norm(name);
    if (phone) {
      const names = seenPhone.get(phone) ?? new Map<string, number>();
      if (names.has(nn)) return err(REASONS.dupInFile, `${name} ${phone}`);
      if (names.size) warnings.push(REASONS.warnSharedPhone);
      names.set(nn, line); seenPhone.set(phone, names);
    }
    if (fileNo) seenFile.set(fileNo, line);
    const hitFile = fileNo ? byFile.get(fileNo) : undefined, hitPhone = phone ? byPhoneName.get(`${phone}|${nn}`) : undefined;
    if (hitFile && hitPhone && hitFile !== hitPhone) return err(REASONS.twoPatients, `${fileNo} ${phone}`);
    // what the old system knew that has no column here goes into the notes, one line each, so nothing is lost
    const title = v('title'), nat = v('nationality'), country = v('country'), refd = v('referral_details'), tags = v('tags'), doc = v('doctor_name'), reg = v('registered_on'), bal = v('old_balance');
    if (title) extra.push(`Title: ${title}`);
    if (nat && !/^(eg|egypt|egyptian|مصر|مصري)$/i.test(nat)) extra.push(`Nationality: ${nat}`);
    if (country && !/^(eg|egypt|مصر)$/i.test(country)) extra.push(`Country: ${country}`);
    if (refd) extra.push(`Referral details: ${refd}`);
    if (tags) extra.push(`Tags in the old system: ${tags}`);
    if (doc) extra.push(`Doctor in the old system: ${doc}`);
    if (reg) { const d = parseDate(reg); extra.push(`Registered in the old system on ${d ?? reg}`); }
    if (bal) { const m = parseMoney(bal); if (m) extra.push(`Balance left in the old system: ${m} (not imported as an invoice)`); }
    const notes = [v('notes'), ...extra].filter(Boolean).join('\n') || null;
    const values = { name, name_en: v('name_en') || null, phone, phone2, birth, gender, email, address: v('address') || null, branch, file_no: fileNo, notes, medical_alert: v('medical_alert') || null, referral: v('referral') || null, insurance_company: v('insurance_company') || null };
    const hit = hitFile ?? hitPhone, w = warnings.length ? { warnings, value: shown.join(' | ') || undefined } : {};
    if (hit) return void out.push(c.onExisting === 'update' ? { line, status: 'update', label: name, plan: { id: hit, values }, ...w } : { line, status: 'skip', reason: REASONS.existsSkip, label: name });
    out.push({ line, status: 'add', label: name, plan: { values }, ...w });
  });
  return out;
}

async function analyseProcedures(c: Ctx): Promise<RowResult[]> {
  const existing: any[] = await c.q('select id, code, name, name_ar from procedures where deleted_at is null');
  const byCode = new Map(existing.filter((p) => p.code).map((p) => [norm(p.code), p.id])), byName = new Map<string, string>();
  for (const p of existing) { byName.set(norm(p.name), p.id); if (p.name_ar) byName.set(norm(p.name_ar), p.id); }
  const seen = new Set<string>(), out: RowResult[] = [];
  c.table.rows.forEach((row, i) => {
    const line = i + 2, name = cell(c, row, 'name'), code = cell(c, row, 'code'), rawPrice = cell(c, row, 'price'), rawCat = cell(c, row, 'category');
    const err = (reason: string, value?: string) => out.push({ line, status: 'error', reason, value, label: name || undefined });
    if (!name) return err(REASONS.noName);
    const price = parseMoney(rawPrice); if (price === null) return err(REASONS.noPrice, rawPrice);
    const cat = parseCategory(rawCat); if (cat === 'bad') return err(REASONS.badCategory, rawCat);
    const key = code ? `c:${norm(code)}` : `n:${norm(name)}`; if (seen.has(key)) return err(REASONS.dupProcInFile, code || name); seen.add(key);
    const hit = (code && byCode.get(norm(code))) || byName.get(norm(name)) || (cell(c, row, 'name_ar') ? byName.get(norm(cell(c, row, 'name_ar'))) : undefined);
    const values = { code: code || null, name, name_ar: cell(c, row, 'name_ar') || null, category: cat, price };
    if (hit) return void out.push(c.onExisting === 'update' ? { line, status: 'update', label: name, plan: { id: hit, values } } : { line, status: 'skip', reason: REASONS.procExistsSkip, label: name });
    out.push({ line, status: 'add', label: name, plan: { values } });
  });
  return out;
}

async function analyseStaff(c: Ctx): Promise<RowResult[]> {
  const { q, a } = c, br = await branchFinder(q, a);
  const groups: any[] = await q('select id, name from permission_groups where deleted_at is null'), group = (s: string) => groups.find((g) => norm(g.name) === norm(s))?.id as string | undefined;
  const members = new Map<string, string>((await q('select lower(u.email) as email, m.id from memberships m join users u on u.id = m.user_id where m.deleted_at is null') as any[]).map((r) => [r.email, r.id]));
  const seen = new Set<string>(), out: RowResult[] = [];
  for (const [i, row] of c.table.rows.entries()) {
    const line = i + 2, name = cell(c, row, 'name'), email = cell(c, row, 'email').toLowerCase(), rawGroup = cell(c, row, 'group'), rawBranches = cell(c, row, 'branches');
    const err = (reason: string, value?: string) => out.push({ line, status: 'error', reason, value, label: name || undefined });
    if (!name) { err(REASONS.noName); continue; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err(REASONS.badEmail, email); continue; }
    const g = group(rawGroup); if (!g) { err(REASONS.unknownGroup, rawGroup); continue; }
    const branchIds: string[] = []; let bad = '';
    for (const part of rawBranches.split(/[,;؛،]/).map((x) => x.trim()).filter(Boolean)) { const id = br.find(part); if (id) branchIds.push(id); else bad = part; }
    if (bad) { err(REASONS.unknownBranch, bad); continue; }
    if (seen.has(email)) { err(REASONS.dupEmailInFile, email); continue; } seen.add(email);
    const values = { name, name_ar: cell(c, row, 'name_ar') || null, email, group: g, branches: branchIds, doctor: yes(cell(c, row, 'doctor')), job_title: cell(c, row, 'job_title') || null };
    const membership = members.get(email);
    if (membership) { out.push(c.onExisting === 'update' ? { line, status: 'update', label: name, plan: { membership, values } } : { line, status: 'skip', reason: REASONS.staffExistsSkip, label: name }); continue; }
    out.push({ line, status: 'add', label: name, plan: { values } });
  }
  return out;
}

async function analyseAppointments(c: Ctx): Promise<RowResult[]> {
  const { q, a } = c, br = await branchFinder(q, a);
  const pats: any[] = await q('select p.id, p.file_no, pe.phone from patients p join persons pe on pe.id = p.person_id where p.deleted_at is null');
  const byFile = new Map(pats.map((p) => [Number(p.file_no), p.id])), byPhone = new Map<string, string>(); for (const p of pats) if (p.phone && !byPhone.has(p.phone)) byPhone.set(p.phone, p.id);
  const docs: any[] = await q('select u.id, u.name, u.name_ar from memberships m join users u on u.id = m.user_id where m.deleted_at is null and m.is_doctor');
  const rooms: any[] = await q('select id, branch_id, name, name_ar from rooms'), vts: any[] = await q('select id, name, name_ar, minutes from visit_types');
  const byName = <T extends { name: string; name_ar?: string | null }>(list: T[], s: string) => { const n = norm(s).replace(/^(dr|د|دكتور|الدكتور|دكتوره)\s+/, ''); return list.find((x) => [x.name, x.name_ar].some((y) => y && norm(y).replace(/^(dr|د|دكتور|الدكتور|دكتوره)\s+/, '') === n)); };
  const now = Date.now(), out: RowResult[] = [];
  for (const [i, row] of c.table.rows.entries()) {
    const line = i + 2, rawFile = westernDigits(cell(c, row, 'patient_file_no')).replace(/\.0+$/, ''), rawPhone = cell(c, row, 'patient_phone');
    const err = (reason: string, value?: string) => out.push({ line, status: 'error', reason, value });
    const rawStatus = norm(cell(c, row, 'status'));
    // an export of patients with their last appointment has rows for patients who never had one
    if (!cell(c, row, 'date') && !cell(c, row, 'time') && !rawStatus) { out.push({ line, status: 'skip', reason: REASONS.noAppointment }); continue; }
    if (!rawFile && !rawPhone) { err(REASONS.noPatientKey); continue; }
    // the file number decides first; the mobile number is only read when the file number finds nobody
    const byFileNo = rawFile ? byFile.get(Number(rawFile)) : undefined, phone = !byFileNo && rawPhone ? normalisePhone(rawPhone) : null;
    if (!byFileNo && rawPhone && !phone) { err(REASONS.badPhone, rawPhone); continue; }
    const patient = byFileNo || (phone && byPhone.get(phone)); if (!patient) { err(REASONS.unknownPatient, rawFile || rawPhone); continue; }
    if (rawStatus && /^(cancel|canceled|cancelled|no show|noshow|missed|completed|done|ملغي|ملغى|لم يحضر|تم)$/.test(rawStatus)) { out.push({ line, status: 'skip', reason: REASONS.cancelledInFile, value: cell(c, row, 'status') }); continue; }
    if (rawStatus && /^(waiting list|waitlist|waiting|قائمة الانتظار|انتظار)$/.test(rawStatus)) { out.push({ line, status: 'skip', reason: REASONS.waitingList, value: cell(c, row, 'status') }); continue; }
    const date = parseDate(cell(c, row, 'date')); if (!date) { err(REASONS.badDate, cell(c, row, 'date')); continue; }
    // the time may sit in its own column, or in the date column after the date (07/12/2026 18:00:00)
    const rawTime = cell(c, row, 'time') || (/\s(\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm|ص|م)?)\s*$/i.exec(cell(c, row, 'date'))?.[1] ?? '');
    const time = parseTime(rawTime); if (!time) { err(REASONS.badTime, rawTime); continue; }
    const rawBranch = cell(c, row, 'branch'), branch = rawBranch ? br.find(rawBranch) : br.first; if (!branch) { err(REASONS.unknownBranch, rawBranch); continue; }
    const rawVt = cell(c, row, 'visit_type'), vt = rawVt ? byName(vts, rawVt) : undefined; if (rawVt && !vt) { err(REASONS.unknownVisitType, rawVt); continue; }
    const rawMin = westernDigits(cell(c, row, 'minutes')), minutes = rawMin ? Number(rawMin) : vt?.minutes ?? 30; if (!(Number.isInteger(minutes) && minutes >= 5 && minutes <= 480)) { err(REASONS.badMinutes, rawMin); continue; }
    const rawDoc = cell(c, row, 'doctor'), doc = rawDoc ? byName(docs, rawDoc) : undefined; if (rawDoc && !doc) { err(REASONS.unknownDoctor, rawDoc); continue; }
    const rawRoom = cell(c, row, 'room'), room = rawRoom ? byName(rooms.filter((r) => r.branch_id === branch), rawRoom) : undefined, warnings = rawRoom && !room ? [REASONS.warnRoom] : undefined;
    // the clinic's own time zone decides what "9:30 on 7 December" means
    const [{ starts }] = await q("select (($1 || ' ' || $2)::timestamp at time zone o.timezone) as starts from organisations o where o.id = $3", [date, time, a.orgId]);
    if (new Date(starts).getTime() <= now) { err(REASONS.past, `${date} ${time}`); continue; }
    const [dup] = await q("select 1 from appointments where patient_id = $1 and starts_at = $2 and status not in ('canceled') limit 1", [patient, starts]);
    if (dup) { out.push({ line, status: 'skip', reason: REASONS.apptExists, value: `${date} ${time}` }); continue; }
    out.push({ line, status: 'add', label: `${date} ${time}`, plan: { values: { patient, starts, minutes, branch, doctor: doc?.id ?? null, room: room?.id ?? null, visit_type: vt?.id ?? null, note: cell(c, row, 'note') || null } }, ...(warnings ? { warnings, value: rawRoom } : {}) });
  }
  return out;
}

const ANALYSE: Record<Kind, (c: Ctx) => Promise<RowResult[]>> = { patients: analysePatients, procedures: analyseProcedures, staff: analyseStaff, appointments: analyseAppointments };

export async function analyse(q: Q, a: Auth, kind: Kind, table: Table, mapping: Record<string, number>, onExisting: 'skip' | 'update'): Promise<Analysis> {
  if (table.rows.length > MAX_ROWS) throw new ImportRefused(REASONS.tooMany);
  const missing = FIELDS[kind].filter((f) => f.required && !(mapping[f.key] >= 0) && !(kind === 'appointments' && false)).map((f) => f.label);
  if (missing.length) throw new ImportRefused(`Choose a column for: ${missing.join(', ')}`);
  if (kind === 'appointments' && !(mapping.patient_file_no >= 0) && !(mapping.patient_phone >= 0)) throw new ImportRefused(REASONS.noPatientKey);
  if (kind === 'patients' && !(mapping.name >= 0) && !(mapping.first_name >= 0) && !(mapping.last_name >= 0)) throw new ImportRefused(REASONS.noNameColumn);
  const rows = await ANALYSE[kind]({ q, a, table, mapping, onExisting });
  const count = (s: RowResult['status']) => rows.filter((r) => r.status === s).length, notes: string[] = [];
  if (kind === 'procedures' && !(mapping.category >= 0)) notes.push('No category column: new procedures are put under Restoration. Change them in Settings, Procedures and prices.');
  if (kind === 'staff') notes.push('New users get a temporary password, shown once after the import. They change it in My account.');
  if (kind === 'appointments') notes.push('Appointments are not checked against each other for overlaps: the calendar shows any overlap.');
  const known = knownExport(table.headers);
  if (known?.name === 'Dentolize' && kind === 'patients') notes.push('Dentolize export recognised: its patient number (ID) becomes the file number, first and last name are joined, the national ID is not imported, and the title, nationality, referral details, tags, doctor, registration date and any balance left are written in the patient\'s notes. Balances are not imported as invoices.');
  if (known?.name === 'Dentolize' && kind === 'appointments') notes.push('Dentolize export recognised: each patient\'s last appointment is read; only future ones that are not canceled, missed or done are imported. Import the patients from the same file first.');
  const warned = rows.filter((r) => r.warnings?.length).length; if (warned) notes.push(`${warned} rows are kept with a warning: open the list below to see what was left out.`);
  return { kind, rows_total: table.rows.length, add: count('add'), update: count('update'), skip: count('skip'), error: count('error'), rows, notes };
}

// ---------- applying a plan
const PATIENT_COLS = ['email', 'address', 'notes', 'medical_alert', 'referral', 'insurance_company', 'branch_id', 'updated_at'];
const PERSON_COLS = ['full_name', 'full_name_en', 'birth_date', 'gender', 'phone', 'phone2', 'updated_at'];
const tempPassword = () => { const A = 'abcdefghjkmnpqrstuvwxyz', D = '23456789', b = crypto.randomBytes(10); return [...b.subarray(0, 8)].map((x) => A[x % A.length]).join('') + D[b[8] % D.length] + D[b[9] % D.length]; };

export async function apply(q: Q, a: Auth, kind: Kind, an: Analysis, meta: { fileName: string; onExisting: 'skip' | 'update' }) {
  const [batch] = await q('insert into import_batches(org_id, kind, file_name, rows_total, added, updated, skipped, errors, on_existing, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id, created_at',
    [a.orgId, kind, meta.fileName.slice(0, 200), an.rows_total, an.add, an.update, an.skip, an.error, meta.onExisting, a.userId]);
  const note = (entity: string, id: string, action: 'add' | 'update', before: unknown = null) => q('insert into import_rows(org_id, batch_id, entity, row_id, action, before) values ($1,$2,$3,$4,$5,$6)', [a.orgId, batch.id, entity, id, action, before == null ? null : JSON.stringify(before)]);
  const passwords: { name: string; email: string; password: string }[] = [];
  if (kind === 'patients') {
    await q('select pg_advisory_xact_lock(hashtext($1))', [a.orgId]);
    let [{ next }] = await q('select coalesce(max(file_no), 0) + 1 as next from patients'); next = Number(next);
    const taken = new Set<number>((an.rows.filter((r) => r.status === 'add' && r.plan.values.file_no).map((r) => r.plan.values.file_no)));
    for (const r of an.rows) {
      const v = r.plan?.values; if (!v) continue;
      if (r.status === 'add') {
        let fileNo = v.file_no; if (!fileNo) { while (taken.has(next)) next++; fileNo = next++; }
        const [pe] = await q('insert into persons(full_name, full_name_en, birth_date, gender, phone, phone2) values ($1,$2,$3,$4,$5,$6) returning id', [v.name, v.name_en, v.birth, v.gender, v.phone, v.phone2]);
        const [p] = await q(`insert into patients(org_id, branch_id, person_id, file_no, email, address, referral, insurance_company, notes, medical_alert, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
          [a.orgId, v.branch, pe.id, fileNo, v.email, v.address, v.referral, v.insurance_company, v.notes, v.medical_alert, a.userId]);
        await note('patient', p.id, 'add');
      } else if (r.status === 'update') {
        const [old] = await q(`select p.person_id, ${PATIENT_COLS.map((c2) => `p.${c2} as p_${c2}`).join(', ')}, ${PERSON_COLS.map((c2) => `pe.${c2} as pe_${c2}`).join(', ')} from patients p join persons pe on pe.id = p.person_id where p.id = $1`, [r.plan.id]);
        await note('patient', r.plan.id, 'update', old);
        // only the values the file gives change; an empty cell keeps what is there
        await q(`update persons set full_name = $2, full_name_en = coalesce($3, full_name_en), birth_date = coalesce($4, birth_date), gender = coalesce($5, gender), phone = coalesce($6, phone), phone2 = coalesce($7, phone2), updated_at = now() where id = $1`,
          [old.person_id, v.name, v.name_en, v.birth, v.gender, v.phone, v.phone2]);
        await q(`update patients set email = coalesce($2, email), address = coalesce($3, address), referral = coalesce($4, referral), insurance_company = coalesce($5, insurance_company), notes = coalesce($6, notes), medical_alert = coalesce($7, medical_alert), updated_at = now() where id = $1`,
          [r.plan.id, v.email, v.address, v.referral, v.insurance_company, v.notes, v.medical_alert]);
      }
    }
  } else if (kind === 'procedures') {
    let [pl] = await q('select id from price_lists where is_default order by name limit 1');
    if (!pl) [pl] = await q("insert into price_lists(org_id, name, is_default) values ($1, 'Standard', true) returning id", [a.orgId]);
    for (const r of an.rows) {
      const v = r.plan?.values; if (!v) continue;
      if (r.status === 'add') {
        const code = v.code ?? `IMP${String(r.line).padStart(4, '0')}`;
        const [p] = await q('insert into procedures(org_id, code, name, name_ar, category, price, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id', [a.orgId, code, v.name, v.name_ar, v.category ?? 'Restoration', v.price, a.userId]);
        await q('insert into price_list_items(org_id, price_list_id, procedure_id, price) values ($1,$2,$3,$4) on conflict (price_list_id, procedure_id) do update set price = excluded.price', [a.orgId, pl.id, p.id, v.price]);
        await note('procedure', p.id, 'add');
      } else if (r.status === 'update') {
        const [old] = await q('select name, name_ar, category, price, updated_at, (select price from price_list_items where price_list_id = $2 and procedure_id = $1) as list_price from procedures where id = $1', [r.plan.id, pl.id]);
        await note('procedure', r.plan.id, 'update', { ...old, price_list_id: pl.id });
        await q('update procedures set name_ar = coalesce($2, name_ar), category = coalesce($3, category), price = $4, updated_at = now() where id = $1', [r.plan.id, v.name_ar, v.category, v.price]);
        await q('insert into price_list_items(org_id, price_list_id, procedure_id, price) values ($1,$2,$3,$4) on conflict (price_list_id, procedure_id) do update set price = excluded.price', [a.orgId, pl.id, r.plan.id, v.price]);
      }
    }
  } else if (kind === 'staff') {
    for (const r of an.rows) {
      const v = r.plan?.values; if (!v) continue;
      if (r.status === 'add') {
        let [u] = await q('select id from users where lower(email) = $1', [v.email]); let made = false;
        if (!u) { const pw = tempPassword(); [u] = await q('insert into users(email, name, name_ar, password_hash) values ($1,$2,$3,$4) returning id', [v.email, v.name, v.name_ar, hashPassword(pw)]); passwords.push({ name: v.name, email: v.email, password: pw }); made = true; }
        const [m] = await q('insert into memberships(org_id, user_id, branch_ids, group_ids, is_doctor, job_title) values ($1,$2,$3,$4,$5,$6) returning id', [a.orgId, u.id, v.branches, [v.group], v.doctor, v.job_title]);
        await note('membership', m.id, 'add', { user_id: u.id, user_made: made });
      } else if (r.status === 'update') {
        const [old] = await q('select branch_ids, group_ids, is_doctor, job_title, updated_at from memberships where id = $1', [r.plan.membership]);
        await note('membership', r.plan.membership, 'update', old);
        await q('update memberships set branch_ids = $2, group_ids = $3, is_doctor = $4, job_title = coalesce($5, job_title), updated_at = now() where id = $1', [r.plan.membership, v.branches, [v.group], v.doctor, v.job_title]);
      }
    }
  } else if (kind === 'appointments') {
    for (const r of an.rows) {
      const v = r.plan?.values; if (r.status !== 'add' || !v) continue;
      const [ap] = await q(`insert into appointments(org_id, branch_id, patient_id, doctor_id, room_id, visit_type_id, starts_at, ends_at, note, created_by) values ($1,$2,$3,$4,$5,$6,$7::timestamptz,$7::timestamptz + make_interval(mins => $8::int),$9,$10) returning id`,
        [a.orgId, v.branch, v.patient, v.doctor, v.room, v.visit_type, v.starts, v.minutes, v.note, a.userId]);
      await note('appointment', ap.id, 'add');
    }
  }
  await audit(q, a, 'import', `import_${kind}`, batch.id, `${an.rows_total} rows: ${an.add} added, ${an.update} updated, ${an.skip} skipped, ${an.error} with errors`);
  return { batch_id: batch.id as string, passwords };
}

// ---------- undo
export const UNDO_DAYS = 7;
export async function undo(q: Q, a: Auth, batchId: string) {
  const [b] = await q('select * from import_batches where id = $1 for update', [batchId]);
  if (!b) throw new ImportRefused('There is no such import');
  if (b.undone_at) throw new ImportRefused('This import was already undone');
  if (Date.now() - new Date(b.created_at).getTime() > UNDO_DAYS * 86400000) throw new ImportRefused(`An import can be undone only within ${UNDO_DAYS} days`);
  const rows: any[] = await q('select entity, row_id, action, before from import_rows where batch_id = $1 order by id desc', [batchId]);
  const since = b.created_at, ids = (entity: string, action: string) => rows.filter((r) => r.entity === entity && r.action === action).map((r) => r.row_id);
  const blockers: string[] = [];
  // nothing may have been added to these records since the import: no row elsewhere points at a record the import added
  const refs = async (column: string, list: string[], skip: string[]) => {
    if (!list.length) return;
    const tables: any[] = await q("select table_name from information_schema.columns where table_schema = 'public' and column_name = $1 and table_name <> all($2::text[])", [column, skip]);
    for (const t of tables) { const [{ n }] = await q(`select count(*)::int as n from "${String(t.table_name).replace(/"/g, '""')}" where ${column} = any($1::uuid[])`, [list]); if (n) blockers.push(`${t.table_name}: ${n}`); }
  };
  await refs('patient_id', ids('patient', 'add'), ['import_rows']);
  await refs('procedure_id', ids('procedure', 'add'), ['import_rows', 'price_list_items']);
  await refs('appointment_id', ids('appointment', 'add'), ['import_rows']);
  const changed = async (sql: string, list: string[]) => { if (list.length) { const [{ n }] = await q(sql, [list, since]); if (n) blockers.push(`changed since: ${n}`); } };
  await changed("select count(*)::int as n from patients p join persons pe on pe.id = p.person_id where p.id = any($1::uuid[]) and (p.updated_at > $2::timestamptz + interval '2 seconds' or pe.updated_at > $2::timestamptz + interval '2 seconds')", [...ids('patient', 'add'), ...ids('patient', 'update')]);
  await changed("select count(*)::int as n from procedures where id = any($1::uuid[]) and updated_at > $2::timestamptz + interval '2 seconds'", [...ids('procedure', 'add'), ...ids('procedure', 'update')]);
  await changed("select count(*)::int as n from appointments where id = any($1::uuid[]) and (updated_at > $2::timestamptz + interval '2 seconds' or status <> 'open')", ids('appointment', 'add'));
  await changed("select count(*)::int as n from memberships where id = any($1::uuid[]) and updated_at > $2::timestamptz + interval '2 seconds'", [...ids('membership', 'add'), ...ids('membership', 'update')]);
  const users = rows.filter((r) => r.entity === 'membership' && r.action === 'add').map((r) => r.before?.user_id).filter(Boolean);
  if (users.length) { const [{ n }] = await q("select count(*)::int as n from audit_log where user_id = any($1::uuid[]) and at > $2", [users, since]).catch(() => [{ n: 0 }]); if (n) blockers.push(`users who already logged in or worked: ${n}`); }
  if (blockers.length) throw new ImportRefused('This import cannot be undone: some of its records were used or changed since. Correct them one by one instead.');
  for (const r of rows) {
    if (r.entity === 'patient' && r.action === 'add') { const [p] = await q('delete from patients where id = $1 returning person_id', [r.row_id]); if (p) await q('delete from persons pe where pe.id = $1 and not exists (select 1 from patients x where x.person_id = pe.id)', [p.person_id]).catch(() => undefined); }
    else if (r.entity === 'patient' && r.action === 'update') {
      const o = r.before; await q('update patients set email = $2, address = $3, notes = $4, medical_alert = $5, referral = $6, insurance_company = $7, branch_id = $8, updated_at = $9 where id = $1', [r.row_id, o.p_email, o.p_address, o.p_notes, o.p_medical_alert, o.p_referral, o.p_insurance_company, o.p_branch_id, o.p_updated_at]);
      await q('update persons set full_name = $2, full_name_en = $3, birth_date = $4, gender = $5, phone = $6, phone2 = $7, updated_at = $8 where id = $1', [o.person_id, o.pe_full_name, o.pe_full_name_en, o.pe_birth_date, o.pe_gender, o.pe_phone, o.pe_phone2, o.pe_updated_at]);
    }
    else if (r.entity === 'procedure' && r.action === 'add') { await q('delete from price_list_items where procedure_id = $1', [r.row_id]); await q('delete from procedures where id = $1', [r.row_id]); }
    else if (r.entity === 'procedure' && r.action === 'update') {
      const o = r.before; await q('update procedures set name_ar = $2, category = $3, price = $4, updated_at = $5 where id = $1', [r.row_id, o.name_ar, o.category, o.price, o.updated_at]);
      if (o.list_price == null) await q('delete from price_list_items where price_list_id = $1 and procedure_id = $2', [o.price_list_id, r.row_id]); else await q('update price_list_items set price = $3 where price_list_id = $1 and procedure_id = $2', [o.price_list_id, r.row_id, o.list_price]);
    }
    else if (r.entity === 'membership' && r.action === 'add') { await q('delete from memberships where id = $1', [r.row_id]); if (r.before?.user_made) await q('delete from users u where u.id = $1 and not exists (select 1 from memberships m where m.user_id = u.id)', [r.before.user_id]).catch(() => undefined); }
    else if (r.entity === 'membership' && r.action === 'update') { const o = r.before; await q('update memberships set branch_ids = $2, group_ids = $3, is_doctor = $4, job_title = $5, updated_at = $6 where id = $1', [r.row_id, o.branch_ids, o.group_ids, o.is_doctor, o.job_title, o.updated_at]); }
    else if (r.entity === 'appointment') await q('delete from appointments where id = $1', [r.row_id]);
  }
  await q('update import_batches set undone_at = now(), undone_by = $2 where id = $1', [batchId, a.userId]);
  await audit(q, a, 'undo', `import_${b.kind}`, batchId, `${rows.length} records put back`);
  return { undone: rows.length };
}

/** The template for one kind: the headings (English or Arabic) and two invented example rows. */
export function template(kind: Kind, lang: 'en' | 'ar'): string[][] {
  const head = FIELDS[kind].map((f) => (lang === 'ar' ? f.label_ar : f.label));
  const ex: Record<Kind, string[][]> = {
    patients: [['1001', 'منى عادل السيد', 'Mona Adel', '01001234567', '', '17/05/1990', lang === 'ar' ? 'أنثى' : 'female', 'mona@example.com', 'مدينة نصر', '', '', 'حساسية بنسلين', 'Facebook', ''], ['1002', 'كريم محمود', 'Karim Mahmoud', '01112345678', '', '1985-12-01', lang === 'ar' ? 'ذكر' : 'male', '', '', '', '', '', '', '']],
    procedures: [['R01', 'Composite filling', 'حشو كومبوزيت', 'Restoration', '900'], ['E01', 'Root canal, single canal', 'علاج جذور قناة واحدة', 'Endo', '1800']],
    staff: [['Dr. Hala Samir', 'د. هالة سمير', 'hala@example.com', 'Doctor', '', lang === 'ar' ? 'نعم' : 'yes', 'General dentist'], ['Mona Fathy', 'منى فتحي', 'mona.f@example.com', 'CRM Specialist', '', lang === 'ar' ? 'لا' : 'no', 'Reception']],
    appointments: [['1001', '', '15/01/2027', '10:30', '30', '', '', '', '', ''], ['', '01112345678', '2027-01-16', '6:00 م', '60', '', '', '', '', '']],
  };
  return [head, ...ex[kind]];
}
