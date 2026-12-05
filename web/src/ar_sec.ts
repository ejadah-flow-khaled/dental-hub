/** Arabic (Egyptian) for the security screens: "My account", two factor login, the second step of the login.
 *  Kept in its own file. To use it, add `...ar_sec` to the Arabic dictionary in lib.ts. */
export const ar_sec: Record<string, string> = {
  'My account': 'حسابي',
  'Change password': 'غيّر كلمة السر',
  'Two factor login': 'الدخول بخطوتين',
  'After your password, the login asks for a 6 digit code from an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Aegis and others, all free). A stolen password alone then opens nothing.': 'بعد كلمة السر، شاشة الدخول هتطلب كود من 6 أرقام من تطبيق المصادقة على موبايلك (Google Authenticator أو Microsoft Authenticator أو Aegis وغيرهم، كلهم ببلاش). ساعتها لو كلمة السر اتسرقت لوحدها مش هتفتح حاجة.',
  'Two factor login is on.': 'الدخول بخطوتين شغال.',
  'Recovery codes left': 'أكواد الطوارئ الباقية',
  'Turn off': 'إيقاف',
  'Turn on two factor login': 'شغّل الدخول بخطوتين',
  'Your password, to start': 'كلمة السر بتاعتك عشان نبدأ',
  '1. Open the authenticator app on your phone and scan this square. If you cannot scan, type the key below into the app.': '1. افتح تطبيق المصادقة على موبايلك وصوّر المربع ده. لو التصوير مش شغال، اكتب المفتاح اللي تحت في التطبيق.',
  'QR code for the authenticator app': 'كود QR لتطبيق المصادقة',
  'Key': 'المفتاح',
  'This key is shown only now.': 'المفتاح ده بيظهر دلوقتي بس.',
  '2. Type the 6 digit code the app shows': '2. اكتب الكود اللي من 6 أرقام اللي ظاهر في التطبيق',
  'Confirm and turn on': 'أكّد وشغّل',
  'Recovery codes. Write them down now: they are shown only once.': 'أكواد الطوارئ. اكتبها عندك دلوقتي: بتظهر مرة واحدة بس.',
  'Each code works one time, in place of the app code, if you lose your phone.': 'كل كود بيشتغل مرة واحدة بدل كود التطبيق لو الموبايل ضاع.',
  'Copy': 'نسخ',
  'I wrote them down': 'كتبتهم عندي',
  'Your password': 'كلمة السر بتاعتك',
  'A code from the app, or a recovery code': 'كود من التطبيق أو كود طوارئ',
  'Turn off two factor login': 'أوقف الدخول بخطوتين',
  'Code from your authenticator app': 'الكود من تطبيق المصادقة',
  '6 digits. If you lost your phone, type one of your recovery codes instead.': '6 أرقام. لو الموبايل ضاع، اكتب واحد من أكواد الطوارئ بداله.',
  'Confirm the code': 'أكّد الكود',
  'Reset two factor login (lost phone)': 'الغي الدخول بخطوتين للمستخدم ده (الموبايل ضاع)',
  // sentences the server sends
  'Wrong code': 'الكود غلط',
  'Start the set up first': 'ابدأ الإعداد الأول',
  'Two factor login is already on': 'الدخول بخطوتين شغال بالفعل',
  'Two factor login is not on': 'الدخول بخطوتين مش شغال',
  'This code was already used. Wait for the next code': 'الكود ده اتستخدم قبل كده. استنى الكود اللي بعده',
  'Use your own account window to turn it off': 'استخدم نافذة حسابي عشان توقفه لنفسك',
  'Too many wrong codes. Try again in': 'أكواد غلط كتير. حاول تاني بعد',
  'minutes': 'دقيقة',
  'This user belongs to no organisation': 'المستخدم ده مش تابع لأي منشأة',
  'No membership in that organisation': 'مفيش عضوية في المنشأة دي',
  'User not found': 'المستخدم مش موجود',
};

/** Translator for the security screens. On an Arabic screen this file is read first, so these screens are in
 *  Arabic even before lib.ts includes ar_sec; everything else goes to the normal dictionary. The lock sentence
 *  carries a number of minutes, so it is translated in pieces. */
export const secT = (lang: string, t: (k: string) => string) => (m: string): string => {
  const pick = (k: string) => (lang === 'ar' && ar_sec[k]) || t(k);
  const lock = /^(Too many wrong codes\. Try again in) (\d+) (minutes)$/.exec(m ?? '');
  return lock ? `${pick(lock[1])} ${lock[2]} ${pick(lock[3])}` : pick(m);
};
