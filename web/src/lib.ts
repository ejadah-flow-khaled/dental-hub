import { createContext, useContext, useEffect, useState, useCallback } from 'react';

// ---------- server calls
export class ApiError extends Error { constructor(public status: number, message: string, public data?: any) { super(message); } }
export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const r = await fetch(path, { method: opts.method ?? 'GET', credentials: 'same-origin', headers: opts.body ? { 'content-type': 'application/json' } : undefined, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const text = await r.text(); let data: any = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* plain text */ }
  if (!r.ok) throw new ApiError(r.status, srv(data?.message ? String(Array.isArray(data.message) ? data.message.join(', ') : data.message) : `Error ${r.status}`), data);
  return data as T;
}
export function useLoad<T>(path: string | null, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<string>(''), [loading, setLoading] = useState(false), [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return; let live = true; setLoading(true);
    api<T>(path).then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(e.message)).finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [path, tick, ...deps]);
  return { data, error, loading, reload: useCallback(() => setTick((x) => x + 1), []) };
}
export const qs = (o: Record<string, any>) => Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && v !== null).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

// ---------- dates, always shown in Cairo time
const TZ = 'Africa/Cairo';
export const cairoDay = (d: Date | string = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
export const hm = (d: Date | string) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));
export const fmtDate = (d: Date | string, lang: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d));
export const fmtDateTime = (d: Date | string) => `${cairoDay(d)} ${hm(d)}`;
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Cairo wall clock to an exact instant. Egypt's offset is read from the browser's time zone data, so summer time is handled. */
export function cairoInstant(day: string, time: string): string {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = new Date(new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short', timeStyle: 'medium' }).format(guess).replace(' ', 'T') + 'Z');
  return new Date(guess.getTime() - (shown.getTime() - guess.getTime())).toISOString();
}
export const money = (v: any) => Number(v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

// ---------- statuses
export const STATUSES = ['open', 'confirmed', 'checked_in', 'in_progress', 'completed', 'delayed', 'canceled', 'no_show', 'waiting_list', 'note'] as const;

import { ar2 } from './ar2';
import { ar3 } from './ar3';
import { ar_lab } from './ar_lab';
import { ar_ana } from './ar_ana';
import { ar_sec } from './ar_sec';
import { ar_cad3 } from './ar_cad3';
import { ar_cad4 } from './ar_cad4';
import { ar_face } from './ar_face';
import { ar_face2 } from './ar_face2';
import { ar_tour } from './ar_tour';
import { ar_lab2 } from './ar_lab2';
import { ar_portal } from './ar_portal';
import { ar_msg } from './ar_msg';
import { ar_lab3 } from './ar_lab3';
import { ar_lab4 } from './ar_lab4';
import { ar_sec2 } from './ar_sec2';
import { ar_auto } from './ar_auto';
import { ar_stt } from './ar_stt';
import { ar_impl } from './ar_impl';
import { ar_cbct2 } from './ar_cbct2';
import { ar_rad } from './ar_rad';
import { ar_rad2 } from './ar_rad2';
import { ar_fac } from './ar_fac';
import { ar_fac2 } from './ar_fac2';
import { ar_day } from './ar_day';
import { ar_org } from './ar_org';
import { ar_seg } from './ar_seg';
import { ar_srv, AR_SRV_PATTERNS } from './ar_srv';
import { ar_fix } from './ar_fix';
import { ar_live } from './ar_live';
// ---------- language
type Dict = Record<string, string>;
const ar: Dict = {
  'Dashboard': 'لوحة اليوم', 'Calendar': 'المواعيد', 'Patients': 'المرضى', 'Lab Orders': 'طلبات المعمل', 'CRM': 'علاقات العملاء', 'Finances': 'الماليات', 'Inventory': 'المخزون', 'Associates': 'الجهات المتعاملة',
  'Settings': 'الإعدادات', 'Logs': 'السجلات', 'Analytics': 'التقارير', 'Support': 'الدعم', 'All branches': 'كل الفروع', 'Search patient: name, phone, file number': 'ابحث عن مريض: الاسم، التليفون، رقم الملف',
  'Quick add': 'إضافة سريعة', 'Tasks': 'المهام', 'Alerts': 'التنبيهات', 'Clock in': 'تسجيل حضور', 'Clocked in': 'حضور', 'Log out': 'تسجيل خروج', 'Language': 'اللغة',
  'Email': 'الإيميل', 'Password': 'كلمة السر', 'Log in': 'دخول', 'Today at the clinic': 'العيادة اليوم', 'All doctors': 'كل الأطباء', 'Payments': 'المدفوعات', 'Summary': 'الملخص',
  'Appointments': 'المواعيد', 'Invoices': 'الفواتير', 'Show overdue': 'عرض المتأخر', 'Required to pay only': 'المطلوب سداده فقط', 'All': 'الكل', 'Edit': 'تعديل', 'Print': 'طباعة', 'QR': 'QR',
  'Total': 'الإجمالي', 'Paid': 'المدفوع', 'Remaining': 'المتبقي', 'Day total': 'إجمالي اليوم', 'Medical alert': 'تنبيه طبي', 'Unpaid balance': 'رصيد غير مسدد', 'Overdue': 'متأخر',
  'open': 'مفتوح', 'confirmed': 'مؤكد', 'checked_in': 'حضر', 'in_progress': 'جاري', 'completed': 'تم', 'delayed': 'متأخر', 'canceled': 'ملغي', 'no_show': 'لم يحضر', 'waiting_list': 'قائمة الانتظار', 'note': 'ملاحظة',
  'Day': 'يوم', 'Week': 'أسبوع', 'Month': 'شهر', 'List': 'قائمة', 'Today': 'اليوم', 'Previous': 'السابق', 'Next': 'التالي', 'Room': 'الغرفة', 'Doctor': 'الطبيب', 'Patient': 'المريض', 'Time': 'الوقت', 'Status': 'الحالة',
  'Visit type': 'نوع الزيارة', 'New appointment': 'موعد جديد', 'Edit appointment': 'تعديل موعد', 'Start': 'البداية', 'Minutes': 'المدة بالدقائق', 'Note': 'ملاحظة', 'Save': 'حفظ', 'Cancel': 'إلغاء', 'Delete': 'حذف',
  'Choose a branch to see its rooms': 'اختر فرعاً لعرض غرفه', 'Name': 'الاسم', 'File no.': 'رقم الملف', 'Phone': 'التليفون', 'Age': 'السن', 'Total payments': 'إجمالي المدفوعات', 'Balance': 'الرصيد المتبقي',
  'Branch': 'الفرع', 'Referral': 'مصدر الإحالة', 'Insurance': 'التأمين', 'Tags': 'الوسوم', 'Created': 'تاريخ الإنشاء', 'Updated': 'آخر تحديث', 'Search': 'بحث', 'From': 'من', 'To': 'إلى', 'Columns': 'الأعمدة',
  'Export': 'تصدير', 'Show analytics': 'عرض التحليلات', 'Hide analytics': 'إخفاء التحليلات', 'rows': 'صف', 'Page': 'صفحة', 'of': 'من', 'No rows': 'لا توجد بيانات', 'Loading': 'جاري التحميل',
  'New patient': 'مريض جديد', 'Full name (Arabic)': 'الاسم بالكامل (عربي)', 'Full name (English)': 'الاسم بالكامل (إنجليزي)', 'Birth date': 'تاريخ الميلاد', 'Gender': 'النوع', 'male': 'ذكر', 'female': 'أنثى',
  'National ID': 'الرقم القومي', 'Second phone': 'تليفون آخر', 'Address': 'العنوان', 'Assigned doctor': 'الطبيب المتابع', 'Notes': 'ملاحظات', 'Title': 'اللقب', 'Marital status': 'الحالة الاجتماعية',
  'Country': 'البلد', 'Nationality': 'الجنسية', 'Price list': 'قائمة الأسعار', 'Lead stage': 'مرحلة العميل', 'Possible duplicates': 'ملفات مشابهة محتملة', 'Create anyway': 'إنشاء ملف جديد على أي حال',
  'Open file': 'فتح الملف', 'Profile': 'البيانات', 'Medical': 'الطبي', 'Clinical': 'الإكلينيكي', 'Chart': 'خريطة الأسنان', 'Perio': 'اللثة', 'Xrays': 'الأشعة', 'Gallery': 'الصور', 'Operations': 'الإجراءات',
  'Encounters': 'الزيارات', 'Timeline': 'الخط الزمني', 'Send SMS': 'إرسال SMS', 'WhatsApp': 'واتساب', 'This tab arrives in': 'هذا التبويب يأتي في', 'Phase': 'المرحلة',
  'Clinical entry is locked. The patient needs an appointment that is Checked In or In Progress today.': 'الإدخال الإكلينيكي مقفول. لازم يكون للمريض موعد بحالة «حضر» أو «جاري» اليوم.',
  'Clinical entry is open: the patient is checked in.': 'الإدخال الإكلينيكي متاح: المريض مسجل حضوره.', 'Recent appointments': 'آخر المواعيد', 'years': 'سنة',
  'Users': 'المستخدمون', 'Permission groups': 'مجموعات الصلاحيات', 'Branches': 'الفروع', 'New user': 'مستخدم جديد', 'Job title': 'المسمى الوظيفي', 'Groups': 'المجموعات', 'Is a doctor': 'طبيب',
  'New group': 'مجموعة جديدة', 'Permissions': 'الصلاحيات', 'New branch': 'فرع جديد', 'Code': 'الكود', 'User actions': 'حركات المستخدمين', 'Deleted records': 'السجلات المحذوفة', 'Restore': 'استرجاع',
  'User': 'المستخدم', 'Action': 'الحركة', 'Record': 'السجل', 'Details': 'التفاصيل', 'Type': 'النوع', 'Deleted at': 'تاريخ الحذف', 'When': 'التوقيت', 'Arrives in a later phase': 'يأتي في مرحلة لاحقة',
  'Fake sample data. No real patient appears here.': 'بيانات تجريبية وهمية. لا يوجد أي مريض حقيقي هنا.', 'All rooms': 'كل الغرف', 'Has balance': 'عليه رصيد', 'Yes': 'نعم', 'disabled': 'موقوف', 'Active': 'نشط',
  'This room already has an appointment at that time': 'الغرفة دي فيها موعد في نفس الوقت', 'Wrong email or password': 'البريد أو كلمة السر غير صحيحة', 'users': 'مستخدم', 'New': 'جديد', 'Close': 'إغلاق',
  'WhatsApp inquiry': 'استفسار واتساب', 'Google Ads': 'إعلانات جوجل', 'Facebook': 'فيسبوك', 'Patient referral': 'ترشيح مريض', 'Doctor referral': 'ترشيح طبيب', 'Walk in': 'حضور مباشر', 'Corporate': 'شركات',
  'Procedures': 'الإجراءات', 'Conditions': 'الحالات', 'Adult teeth': 'أسنان دائمة', 'Child teeth': 'أسنان لبنية', 'planned': 'مخطط', 'Restoration': 'حشوات', 'Endo': 'علاج جذور', 'Crown': 'تيجان', 'Prosthesis': 'تركيبات', 'Implantation': 'زراعة', 'Cosmetics': 'تجميل', 'Surgery': 'جراحة', 'Orthodontics': 'تقويم', 'Diagnosis': 'تشخيص', 'Pedo': 'أسنان أطفال', 'Old work': 'شغل قديم', 'Condition': 'حالة', 'Click the surfaces, then press Add': 'اختار الأسطح وبعدين اضغط إضافة', 'This procedure covers the whole mouth': 'الإجراء ده للفم كله', 'Click a tooth to add it': 'اضغط على السن لإضافته', 'Pick a procedure, then click a tooth': 'اختار الإجراء وبعدين اضغط على السن', 'Click a tooth to see its history': 'اضغط على سن لعرض تاريخه', 'Add': 'إضافة', 'Tooth': 'السن', "Screen left is the patient's right": "يسار الشاشة هو يمين المريض", 'Treatment list': 'خطة العلاج', 'Prescriptions': 'الروشتات', 'Inventory usage': 'استهلاك المخزون', 'Reminders': 'التذكيرات', 'Quotations': 'عروض الأسعار', 'Forms': 'النماذج', 'Completed, not invoiced': 'تم ولم يُفوتر', 'Create invoice': 'إنشاء فاتورة', 'Procedure': 'الإجراء', 'Category': 'التصنيف', 'Price': 'السعر', 'Discount': 'الخصم', 'Net': 'الصافي', 'Invoice': 'فاتورة', 'Invoice discount': 'خصم على الفاتورة', 'Insurance share': 'نصيب التأمين', 'Patient share': 'نصيب المريض', 'An issued invoice cannot be edited. Corrections are made with a credit note.': 'الفاتورة بعد إصدارها لا تتعدل. أي تصحيح يتم بإشعار دائن.', 'Issue invoice': 'إصدار الفاتورة', 'Record payment': 'تسجيل دفعة', 'Amount': 'المبلغ', 'Method': 'طريقة الدفع', 'cash': 'نقدي', 'card': 'بطاقة', 'bank_transfer': 'تحويل بنكي', 'wallet': 'محفظة إلكترونية', 'insurance': 'تأمين', 'The extra amount is kept as credit for the next invoice.': 'المبلغ الزائد يتحفظ كرصيد دائن للفاتورة الجاية.', 'Credit': 'رصيد دائن', 'Credit notes': 'إشعارات دائنة', 'Credit note': 'إشعار دائن', 'Reason': 'السبب', 'Diagnosis code': 'كود التشخيص', 'part_paid': 'مدفوع جزئياً', 'unpaid': 'غير مدفوع', 'Expenses': 'المصروفات', 'Expense Payments': 'مدفوعات المصروفات', 'Income': 'الإيرادات', 'Treasury': 'الخزينة', 'Procedures and prices': 'الإجراءات والأسعار', 'Applies to': 'يطبق على', 'tooth': 'سن', 'surface': 'سطح', 'mouth': 'الفم كله', 'Chart symbol': 'رمز الخريطة', 'Percent of the standard price': 'نسبة من السعر الأساسي', 'Missing permission': 'لا توجد صلاحية', 'Scan to open this patient file. Login is still required.': 'امسح الكود لفتح ملف المريض. تسجيل الدخول مطلوب برضه.', 'fill': 'حشو', 'endo': 'علاج جذور', 'crown': 'تاج', 'bridge': 'كوبري', 'implant': 'زرعة', 'extract': 'خلع', 'veneer': 'فينير', 'badge': 'علامة',
  'appointments': 'موعد', 'No appointments': 'لا توجد مواعيد', 'No invoices': 'لا توجد فواتير', 'Invoices need the invoices permission': 'عرض الفواتير يحتاج صلاحية الفواتير', 'paid': 'مدفوع',
};
export type Lang = 'en' | 'ar';
export type Me = { user: any; org: any; orgs: any[]; branches: any[]; permissions: string[]; isDoctor: boolean; catalogue: any[] };
export type AppState = { me: Me; lang: Lang; setLang: (l: Lang) => void; branch: string; setBranch: (b: string) => void; t: (k: string) => string; can: (p: string) => boolean; lookups: any; reloadMe: () => void };
export const AppCtx = createContext<AppState>(null as any);
export const useApp = () => useContext(AppCtx);
const AR: Dict = { ...ar_tour, ...ar_fac2, ...ar_live, ...ar_fix, ...ar_srv, ...ar_seg, ...ar_org, ...ar_day, ...ar_fac, ...ar_rad, ...ar_rad2, ...ar_impl, ...ar_cbct2, ...ar_stt, ...ar_auto, ...ar_sec2, ...ar_lab4, ...ar_lab3, ...ar_msg, ...ar_portal, ...ar_lab2, ...ar_face, ...ar_face2, ...ar_cad4, ...ar_cad3, ...ar_sec, ...ar_ana, ...ar_lab, ...ar3, ...ar2, ...ar };
/** Screen texts that still lack Arabic are collected here, so a test run can list them. */
export const missingArabic = new Set<string>();
const WORD = /^[a-z]+(_[a-z]+)*$/, EN: Dict = { cbct: 'CBCT', sms: 'SMS', whatsapp: 'WhatsApp', in_lab: 'At the lab', try_in: 'Try in', won: 'Became a patient' };
// On an Arabic screen a text missing from the dictionary is tried against the server sentence patterns (srvText), which also notes it when nothing matches.
export const makeT = (lang: Lang) => (k: string) => (lang === 'ar' ? AR[k] ?? srvText(k, 'ar') : EN[k] ? EN[k] : WORD.test(k) && k.includes('_') ? k[0].toUpperCase() + k.slice(1).replace(/_/g, ' ') : k.replace(/_/g, ' ').replace(/^(open|confirmed|checked in|in progress|completed|delayed|canceled|no show|waiting list|note|male|female|draft|sent|received|delivered|remake|new|contacted|interested|booked|won|lost|submitted|approved|rejected|expired|used|done|low|normal|high|call|whatsapp|sms|visit|custom|periapical|bitewing|panoramic|cephalometric|photo|scan|document|purchase|usage|transfer|adjustment|opening|salary|deposit|withdrawal|bank|none|mild|moderate|severe|good|fair|poor|healthy|gingivitis|periodontitis|clicking|painful|medium|grey|teal|blue|green|amber|red|purple|planned|paid|part paid|unpaid|cash|card|bank transfer|wallet|insurance|tooth|surface|mouth|fill|endo|crown|bridge|implant|extract|veneer|badge)$/, (s) => s[0].toUpperCase() + s.slice(1)));
/** Names: Arabic screens show the Arabic name when one exists. */
export const nm = (o: any, lang: Lang, key = 'name') => (lang === 'ar' && o?.[`${key}_ar`]) || o?.[key] || '';

(globalThis as any).__missingArabic = missingArabic;

// ---------- server sentences
// Every sentence the server sends to a screen (an error, a reason) passes through srv(). On an Arabic screen the exact
// sentence is looked up in the dictionary (web/src/ar_srv.ts and the feature files); a sentence with variable parts is
// matched against AR_SRV_PATTERNS, where {} is the variable part. A sentence with no Arabic is noted like any other text.
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SRV_RX: [RegExp, string][] = AR_SRV_PATTERNS.map(([en, ar]) => [new RegExp(`^${en.split('{}').map(esc).join('(.+?)')}$`, 's'), ar]);
export function srvText(msg: string, lang: string): string {
  if (lang !== 'ar' || !msg || /[؀-ۿ]/.test(msg)) return msg;
  const m = msg.trim(), hit = AR[m] ?? AR[m.replace(/\.$/, '')] ?? AR[`${m}.`];
  if (hit) return hit;
  // a variable part that is itself a known word (an organisation type) is shown in Arabic too
  for (const [rx, ar] of SRV_RX) { const g = rx.exec(m); if (g) { let i = 1; return ar.replace(/\{\}/g, () => (g[i++] ?? '').split(' or ').map((x) => AR[x] ?? x).join(' أو ')); } }
  if (!/^[\d\s#%·./:+-]*$/.test(m)) missingArabic.add(m);
  return msg;
}
/** For data that is usually free text (a message body) but can be a fixed system note: Arabic when the dictionary knows it, the text itself otherwise, and nothing is noted as missing. */
export const known = (m: string) => (typeof document !== 'undefined' && document.documentElement.lang === 'ar' && m && AR[m]) || m;
/** The language of the page decides: lib.ts has no React state, so it reads what App.tsx and the portal set on <html lang>. */
export const srv = (msg: string) => srvText(msg, typeof document !== 'undefined' ? document.documentElement.lang : 'en');
