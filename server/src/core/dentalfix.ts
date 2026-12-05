/**
 * Help for dental words after the speech model wrote its draft, all on this server, no outside service.
 * Two steps, each one shown to the dentist (nothing is changed silently):
 *  1. Word correction: a dental word list (Egyptian spelling, plus the English dental words dentists mix in) is
 *     matched to the draft by sound and spelling. Only clear cases are changed:
 *      - words that are not ordinary Arabic words (بانوراما, زيركون, كومبوزيت ...) are matched by their sound skeleton;
 *      - words that are ALSO ordinary words (ضرس heard as درس, العقل heard as العاقل, الجراح heard as القرار ...)
 *        are changed only next to the words that make the dental meaning certain (a tooth number, تحت, فوق, خلع, عند ...);
 *      - two words heard as one (تاج زيركون heard as تاكزركن) are split when both halves are dental words;
 *      - a word whose last letter slid onto the next word (وحشو قديم heard as وحش وقديم) is put back.
 *  2. Tooth numbers: number words after ضرس or سنة (ستة وتلاتين) become the FDI number (36), when that number is a real tooth.
 * The clinic can add its own words (and how the model tends to mishear them) in Settings.
 */
import { editDistance, normLetters, numberWord } from './arscore';

export type Correction = { from: string; to: string; at: number; why: 'sound' | 'context' | 'split' | 'joined' | 'heard as' | 'tooth number' | 'clinic word' };
export type ClinicWord = { word: string; heard_as?: string[] };
type Entry = { word: string; context?: boolean; loose?: boolean; heard?: string[] };

/** Dental words. `context`: also an ordinary word, so it is changed only next to a dental context word or a tooth number. `loose`: س and ز may swap. */
export const LEXICON: Entry[] = [
  { word: 'ضرس', context: true, heard: ['درس'] }, { word: 'ضروس', context: true, heard: ['دروس'] }, { word: 'سنة', context: true }, { word: 'سنان', context: true }, { word: 'أسنان', context: true }, { word: 'مخلوع', context: true, heard: ['مخلوق'] },
  { word: 'مدفون', context: true, heard: ['متفون'] }, { word: 'الشكوى', heard: ['الشاكوه', 'الشكوه'] }, { word: 'التشخيص', heard: ['التسخيص', 'التشخيس', 'التسخيس'] },
  { word: 'عصب', context: true }, { word: 'حشو', context: true }, { word: 'حشوة', context: true }, { word: 'تاج', context: true }, { word: 'زرعة', context: true },
  { word: 'تقويم', context: true }, { word: 'أشعة', context: true }, { word: 'خلع', context: true }, { word: 'تسوس' }, { word: 'خراج' }, { word: 'لثة', context: true },
  { word: 'جير', context: true }, { word: 'جذور', context: true }, { word: 'جذر', context: true }, { word: 'التهاب', context: true }, { word: 'عقل', context: true },
  { word: 'جراح', context: true }, { word: 'أسبوع', loose: true, heard: ['ازباع', 'اسباع', 'ازبوع'] }, { word: 'بانوراما', heard: ['بنورامه', 'بنوراما'] },
  { word: 'زيركون', heard: ['زركن', 'زيركن', 'زركون'] }, { word: 'كومبوزيت', heard: ['كمبوزيت', 'كومبوزت', 'كمبوزت'] }, { word: 'إيماكس' }, { word: 'بورسلين' },
  { word: 'فينير' }, { word: 'كوبري', context: true }, { word: 'طقم', context: true }, { word: 'بوست' }, { word: 'سيفالو' }, { word: 'ريتينر' }, { word: 'تبييض', context: true },
];
/** English dental words, matched in Latin letters. */
export const LEXICON_EN = ['composite', 'zirconia', 'crown', 'implant', 'root canal', 'panorama', 'panoramic', 'veneer', 'bridge', 'scaling', 'extraction', 'periapical', 'pulpitis', 'caries', 'gingivitis', 'orthodontic', 'emax'];

/** Words around which a dental meaning is certain. */
const CONTEXT = ['عقل', 'تحت', 'فوق', 'مخلوع', 'مكسور', 'تسوس', 'حشو', 'عصب', 'خلع', 'شمال', 'يمين', 'جذر', 'جذور', 'تاج', 'زرعه', 'فك', 'اسنان', 'سنان', 'ضرس', 'استشاره', 'استشار', 'سلك', 'شفاف', 'اشعه', 'بانوراما', 'التهاب', 'سحب', 'لثه', 'كومبوزيت', 'زيركون', 'مدفون', 'قديم', 'جراح', 'امامي', 'اماميه', 'خلفي'];
/** Ordinary words that are never changed by sound alone (they are changed only by a context rule). */
const PROTECTED = new Set(['تقييم', 'تقيم', 'قيمه', 'قرار', 'عاقل', 'وحش', 'درس', 'دروس', 'سبع', 'اسبوع', 'تاك', 'كره']);

const PREFIXES = ['وال', 'بال', 'فال', 'لل', 'ال', 'و', 'ب', 'ل', 'ف'];
const HEADINGS = ['شكوي', 'فحص', 'تشخيص', 'علاج', 'خطه'];
/** A plain word split into the small words stuck to its front and the word itself. */
export function splitPrefix(w: string): { prefix: string; base: string } { for (const p of PREFIXES) if (w.startsWith(p) && w.length - p.length >= 2) return { prefix: p, base: w.slice(p.length) }; return { prefix: '', base: w }; }

/** The sound skeleton of a plain Arabic word: letters that are heard alike are made one, long vowels and the last ه dropped. */
export function skeleton(w: string, loose = false): string {
  let s = normLetters(w).replace(/[ضظذ]/g, (c) => (c === 'ض' ? 'د' : 'ز')).replace(/ث/g, 'س').replace(/ص/g, 'س').replace(/ط/g, 'ت').replace(/[جقغ]/g, 'ك');
  if (loose) s = s.replace(/ز/g, 'س');
  s = s.replace(/ه$/, '');
  return s.replace(/[اويء]/g, '');
}
const plain = (w: string) => normLetters(w).replace(/[^\p{L}\p{N}]/gu, '');
const isToothNumber = (n: number) => (n >= 11 && n <= 18) || (n >= 21 && n <= 28) || (n >= 31 && n <= 38) || (n >= 41 && n <= 48) || (n >= 51 && n <= 55) || (n >= 61 && n <= 65) || (n >= 71 && n <= 75) || (n >= 81 && n <= 85);

type Tok = { text: string; lead: string; trail: string };
/** Splits text into words, keeping the punctuation around each word so the text can be put back together. */
function tokens(text: string): Tok[] {
  return text.split(/\s+/).filter(Boolean).map((t) => { const m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(t)!; return { lead: m[1], text: m[2], trail: m[3] }; });
}
const join = (ts: Tok[]) => ts.filter((t) => t.text || t.lead || t.trail).map((t) => t.lead + t.text + t.trail).join(' ');

/** Is there a dental context word or a tooth number within `span` words of position i (the word itself excluded)? */
function nearContext(ts: Tok[], i: number, span = 3): boolean {
  for (let j = Math.max(0, i - span); j <= Math.min(ts.length - 1, i + span); j++) {
    if (j === i) continue;
    const p = plain(ts[j].text), base = splitPrefix(p).base;
    if (/^\d+$/.test(base) && isToothNumber(Number(base))) return true;
    if (CONTEXT.some((c) => base === c || p === c)) return true;   // exact words only: a context word found by sound would make the rule too loose
  }
  return false;
}

/**
 * The dental word an unknown word was most likely meant to be, or null when nothing is clearly close.
 * `contextRoute` false: only words that are not ordinary words, and never a protected ordinary word.
 * `contextRoute` true: only the words that are also ordinary words (the caller then checks the context).
 */
function soundMatch(base: string, entries: Entry[], contextRoute: boolean): Entry | null {
  if (!contextRoute && PROTECTED.has(base)) return null;
  const hits = entries.filter((e) => {
    if (!!e.context !== contextRoute) return false;
    const target = plain(e.word); if (base === target) return false;
    if (e.heard?.some((h) => plain(h) === base || plain(h) === base.replace(/ه$/, ''))) return true;
    const a = skeleton(base, e.loose), b = skeleton(target, e.loose);
    if (b.length < 3) return false;
    // one letter off: for longer skeletons, or for words that are not ordinary words when the first two letters agree (زركم for زيركون)
    return a === b || (editDistance(a, b) <= 1 && (b.length >= 5 || (!e.context && b.length >= 4 && a.slice(0, 2) === b.slice(0, 2))));
  });
  if (hits.length <= 1) return hits[0] ?? null;
  // more than one: a known mishearing wins, then the closest spelling if it is clearly closest; otherwise it is not clear, leave it
  const said = hits.filter((e) => e.heard?.some((h) => plain(h) === base)); if (said.length === 1) return said[0];
  const d = hits.map((e) => editDistance(skeleton(base, true) + base, skeleton(e.word, true) + plain(e.word))), best = Math.min(...d);
  return d.filter((x) => x === best).length === 1 ? hits[d.indexOf(best)] : null;
}

/**
 * Corrects dental words in a draft. Returns the new text and every change made, with the reason.
 * `learnt: false` leaves out the known mishearings listed in LEXICON (`heard`), which were collected from real recordings;
 * the evaluation uses it to show what the general rules alone do on a recording those lists were partly learnt from.
 */
export function correctDental(text: string, opts: { clinicWords?: ClinicWord[]; lang?: 'ar' | 'en'; learnt?: boolean } = {}): { text: string; corrections: Correction[] } {
  const ts = tokens(text), out: Correction[] = [];
  const clinic: Entry[] = (opts.clinicWords ?? []).filter((w) => w?.word?.trim()).map((w) => ({ word: w.word.trim(), heard: (w.heard_as ?? []).filter(Boolean) }));
  const entries = [...(opts.learnt === false ? LEXICON.map(({ heard: _h, ...e }) => e) : LEXICON), ...clinic];
  const change = (i: number, to: string, why: Correction['why']) => { const from = ts[i].text; if (from !== to) { out.push({ from, to, at: i, why }); ts[i].text = to; } };
  const withPrefix = (prefix: string, word: string) => prefix + (prefix.endsWith('ال') || prefix === 'لل' ? word.replace(/^ال/, '') : word);
  // a word is tried whole first, then without the small words stuck to its front (بانوراما starts with ب but has no prefix)
  const readings = (p: string) => { const s2 = splitPrefix(p); return s2.prefix ? [{ prefix: '', base: p }, s2] : [{ prefix: '', base: p }]; };
  /** The best reading that matches: a known mishearing of the whole word first, then the word without its prefix, then the whole word. */
  const pick = (p: string, contextRoute: boolean) => {
    const hits = readings(p).map((r) => ({ r, e: soundMatch(r.base, entries, contextRoute) })).filter((h) => h.e);
    return hits.find((h) => h.r.prefix === '' && h.e!.heard?.some((x) => plain(x) === p)) ?? hits.find((h) => h.r.prefix) ?? hits[0] ?? null;
  };
  const known = (w: string) => entries.some((e) => plain(e.word) === w);
  const matchAny = (b: string) => soundMatch(b, entries, false) ?? soundMatch(b, entries, true);

  // two passes: a word corrected in the first pass can be the context that makes the next one clear (الدرس ... المخلوق)
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < ts.length; i++) {
    const p = plain(ts[i].text); if (!p || /\d/.test(p)) continue;
    const { prefix, base } = splitPrefix(p);
    // the clinic's own words: exact "heard as" first
    const own = clinic.find((c) => c.heard?.some((h) => plain(h) === p || plain(h) === base));
    if (own) { change(i, own.heard!.some((h) => plain(h) === p) ? own.word : withPrefix(prefix, own.word), 'clinic word'); continue; }
    // Latin words: English dental words with a small spelling slip
    if (/^[a-z]+$/.test(p)) {
      const best = LEXICON_EN.filter((w) => !w.includes(' ') && w !== p && w.length >= 5 && editDistance(p, w) <= (w.length >= 8 ? 2 : 1));
      if (best.length === 1) change(i, best[0], 'sound');
      continue;
    }
    if (readings(p).some((r) => known(r.base))) continue;   // already a dental word
    // a word that slid onto the next one: وحش وقديم -> وحشو قديم
    if ((p === 'وحش' || p === 'حش') && i + 1 < ts.length) {
      const next = plain(ts[i + 1].text);
      if (next.startsWith('و') && next.length >= 3 && nearContext(ts, i, 4)) { change(i, ts[i].text + 'و', 'joined'); ts[i + 1].text = ts[i + 1].text.replace(/^و/, ''); continue; }
    }
    // two dental words heard as one: تاكزركن -> تاج زيركون
    let done = false;
    for (const r of readings(p)) {
      if (done || r.base.length < 6) continue;
      for (let k = 2; k <= r.base.length - 3 && !done; k++) {
        const a = r.base.slice(0, k), b = r.base.slice(k);
        const ea = skeleton(a).length >= 2 ? entries.find((e) => skeleton(e.word) === skeleton(a)) : undefined, eb = known(b) ? entries.find((e) => plain(e.word) === b) : matchAny(b);
        if (ea && eb && skeleton(b).length >= 3 && !(ea.context && eb.context)) { change(i, `${withPrefix(r.prefix, ea.word)} ${eb.word}`, 'split'); done = true; }
      }
    }
    if (done) continue;
    // "the" before a sun letter heard as a doubled letter: تتسوس -> التسوس, وتتسوس -> والتسوس
    for (const r of readings(p)) {
      const b = r.base; if (done || b.length < 5 || b[0] !== b[1] || !'تثدذرزسشصضطظلن'.includes(b[0])) continue;
      const rest = b.slice(1), e2 = known(rest) ? entries.find((e) => plain(e.word) === rest) : soundMatch(rest, entries, false);
      if (e2) { change(i, r.prefix + 'ال' + e2.word, 'sound'); done = true; }
    }
    if (done) continue;
    // known ways the model mishears a dental word, and the sound skeleton
    const plainHit = pick(p, false);
    if (plainHit) { change(i, withPrefix(plainHit.r.prefix, plainHit.e!.word), plainHit.e!.heard?.some((h) => plain(h) === plainHit.r.base) ? 'heard as' : 'sound'); continue; }
    const ctxHit = pick(p, true);
    if (ctxHit && nearContext(ts, i)) change(i, withPrefix(ctxHit.r.prefix, ctxHit.e!.word), 'context');
  }
  // pairs that only make sense in a dental note
  for (let i = 0; i < ts.length; i++) {
    const p = plain(ts[i].text), { prefix, base } = splitPrefix(p);
    const prevP = i > 0 ? plain(ts[i - 1].text) : '', nextP = i + 1 < ts.length ? plain(ts[i + 1].text) : '';
    const prev = splitPrefix(prevP).base, isNext = (w: string) => nextP === w || splitPrefix(nextP).base === w;
    // ضرس العقل: the word after ضرس that sounds like العقل
    if ((prev === 'ضرس' || prevP === 'ضرس') && base !== 'عقل' && p !== 'العقل' && p.length >= 4 && (editDistance(p, 'العقل') <= 2 || editDistance(base, 'عقل') <= 1)) { change(i, 'العقل', 'context'); continue; }
    // أشعة بانوراما: the word before بانوراما that sounds like أشعة
    if (isNext('بانوراما') && base !== 'اشعه' && p !== 'اشعه' && (editDistance(base, 'اشعه') <= 2 || editDistance(p, 'اشعه') <= 2)) { change(i, withPrefix(prefix, 'أشعة'), 'context'); continue; }
    // سحب عصب: the word before عصب that sounds like سحب (صاحب, ساحب)
    if (isNext('عصب') && p !== 'سحب' && skeleton(base) === skeleton('سحب')) { change(i, withPrefix(prefix, 'سحب'), 'context'); continue; }
    // خلع ... عند الجراح
    if (prev === 'عند' && base !== 'جراح' && editDistance(skeleton(base), skeleton('جراح')) <= 1 && skeleton(base).length >= 2) {
      const extraction = ts.slice(Math.max(0, i - 7), i).some((t) => splitPrefix(plain(t.text)).base === 'خلع');
      if (extraction) { change(i, withPrefix(prefix || 'ال', 'جراح'), 'context'); continue; }
    }
  }
  // the spoken headings the note is split by (الشكوى، الفحص، التشخيص، العلاج، الخطة): a heading heard without "ال" before a comma or a colon gets it back
  for (let i = 0; i < ts.length; i++) {
    const p = plain(ts[i].text), { prefix, base } = splitPrefix(p), heading = HEADINGS.find((h) => h === p || (prefix === 'و' && h === base));
    if (heading && /[:،,]/.test(ts[i].trail) && (i === 0 || /[.:،,؟!]$/.test(ts[i - 1].trail))) change(i, (prefix === 'و' ? 'و' : '') + 'ال' + ts[i].text.replace(/^و/, ''), 'context');
  }
  const fixed = toothNumbers(join(ts));
  return { text: fixed.text, corrections: [...out, ...fixed.corrections] };
}

const TOOTH_WORDS = ['ضرس', 'ضروس', 'سنه', 'سنان', 'سن'];
/** Number words after a tooth word (ضرس ستة وتلاتين) become the FDI number (36) when it is a real tooth. Digits are left as they are. */
export function toothNumbers(text: string): { text: string; corrections: Correction[] } {
  const ts = tokens(text), out: Correction[] = [];
  for (let i = 0; i < ts.length; i++) {
    const a = numberWord(plain(ts[i].text)); if (!a || a.kind !== 'unit') continue;
    const b = i + 1 < ts.length ? numberWord(plain(ts[i + 1].text)) : null; if (!b || b.kind !== 'ten' || b.prefix !== 'و') continue;
    const n = a.value + b.value; if (!isToothNumber(n)) continue;
    const before = ts.slice(Math.max(0, i - 3), i).map((t) => splitPrefix(plain(t.text)).base);
    const said = ts.slice(0, i).some((t) => plain(t.text).replace(/^\D+/, '') === String(n));   // the same tooth named earlier
    if (!before.some((w) => TOOTH_WORDS.includes(w)) && !said) continue;
    const from = `${ts[i].text} ${ts[i + 1].text}`, prefix = a.prefix === 'و' ? 'و' : a.prefix;
    ts[i].text = `${prefix}${n}`; ts[i].trail = ts[i + 1].trail; ts[i + 1] = { text: '', lead: '', trail: '' };
    out.push({ from, to: ts[i].text, at: i, why: 'tooth number' });
  }
  return { text: join(ts), corrections: out };
}

/** The hint words given to the model before it listens: dental words in Egyptian spelling, plus the clinic's own words. Kept short (the model reads at most about 220 tokens of hint). */
export function dentalHint(lang: 'ar' | 'en', base: string | undefined, clinicWords: ClinicWord[] = [], procedures: string[] = []): string {
  const extra = [...clinicWords.map((w) => w.word), ...procedures].map((s) => s.trim()).filter(Boolean);
  const words = [...new Set(extra)].slice(0, 25).join(lang === 'ar' ? '، ' : ', ');
  return [base?.trim(), words].filter(Boolean).join(lang === 'ar' ? '. ' : '. ');
}
