/** Arabic for the texts added with the organisation types (which menus each kind of organisation sees). Egyptian Arabic. */
export const ar_org: Record<string, string> = {
  'Radiology reports': 'تقارير الأشعة',
  'This part is not open to your kind of organisation.': 'الجزء ده مش متاح لنوع المنظمة بتاعتك.',
};
export const orgT = (lang: string, t: (k: string) => string) => (k: string) => (lang === 'ar' && ar_org[k]) || t(k);
