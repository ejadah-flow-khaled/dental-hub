/**
 * Scoring a transcript against what was really said, for Arabic (Egyptian spelling) and English.
 * Used by `node scripts/speech-eval.mjs` and by the tests. Nothing here runs a model.
 *
 * Normalisation, so that spelling choices that do not change a word are not counted as mistakes:
 *  - tashkeel (short vowel marks) and tatweel removed; alef forms أ إ آ ٱ become ا; ة becomes ه; ى becomes ي; ؤ and ئ become ء
 *  - Arabic and Persian digits become Western digits; punctuation removed; Latin letters lower case
 *  - number words become digits (ستة وتلاتين = 36, سبعة وعشرين = 27, Egyptian and standard forms), and a prefix
 *    stuck to a number is split off (لسبعة وعشرين and ل27 both become "ل 27")
 */

const TASHKEEL = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;

/** One word in its plain form: the spelling differences that do not change the word are removed. */
export function normLetters(s: string): string {
  return s
    .normalize('NFC')
    .replace(TASHKEEL, '').replace(/ـ/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ؤئ]/g, 'ء')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase();
}

// number words, in plain form (after normLetters); Egyptian and standard spellings
const UNITS: Record<string, number> = {
  صفر: 0, واحد: 1, واحده: 1, اتنين: 2, اثنين: 2, اثنان: 2, اتنان: 2, تلاته: 3, ثلاثه: 3, ثلاث: 3, تلات: 3, اربعه: 4, اربع: 4, خمسه: 5, خمس: 5,
  سته: 6, ست: 6, سبعه: 7, سبع: 7, تمانيه: 8, ثمانيه: 8, تمن: 8, ثمان: 8, تسعه: 9, تسع: 9,
};
const TEENS: Record<string, number> = {
  عشره: 10, عشر: 10, حداشر: 11, احداشر: 11, اتناشر: 12, اطناشر: 12, تلتاشر: 13, تلطاشر: 13, اربعتاشر: 14, اربعطاشر: 14, خمستاشر: 15, خمسطاشر: 15,
  ستاشر: 16, سطاشر: 16, سبعتاشر: 17, سبعطاشر: 17, تمنتاشر: 18, تمنطاشر: 18, تسعتاشر: 19, تسعطاشر: 19,
};
const TENS: Record<string, number> = {
  عشرين: 20, عشرون: 20, تلاتين: 30, ثلاثين: 30, ثلاثون: 30, اربعين: 40, اربعون: 40, خمسين: 50, خمسون: 50, ستين: 60, ستون: 60, سبعين: 70, سبعون: 70,
  تمانين: 80, ثمانين: 80, ثمانون: 80, تسعين: 90, تسعون: 90,
};
const PREFIXES = ['وال', 'بال', 'فال', 'لل', 'ال', 'و', 'ب', 'ل', 'ف', 'ك'];
const numberValue = (w: string): number | undefined => UNITS[w] ?? TEENS[w] ?? TENS[w];
/** A word that is a number word, with any prefix stuck to it: { prefix, value } or null. */
export function numberWord(w: string): { prefix: string; value: number; kind: 'unit' | 'teen' | 'ten' } | null {
  const kind = (v: string) => (UNITS[v] != null ? 'unit' : TEENS[v] != null ? 'teen' : 'ten') as 'unit' | 'teen' | 'ten';
  if (numberValue(w) != null) return { prefix: '', value: numberValue(w)!, kind: kind(w) };
  for (const p of ['و', 'ل', 'ب', 'لل', 'ال']) if (w.startsWith(p) && numberValue(w.slice(p.length)) != null) { const v = w.slice(p.length); return { prefix: p, value: numberValue(v)!, kind: kind(v) }; }
  return null;
}

/**
 * Number words to digits inside a list of plain words: "سته" "وتلاتين" becomes "36", "ل" "27" stays split.
 * A unit followed by "و" + tens is one number (Arabic says the unit first). Digits with a prefix (ل27) are split too.
 */
export function numbersToDigits(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i], m = /^([^\d]{1,3})(\d+)$/.exec(w);
    if (m && ['و', 'ل', 'ب', 'لل', 'ال', 'في'].includes(m[1])) { out.push(m[1], m[2]); continue; }
    const a = numberWord(w);
    if (!a) { out.push(w); continue; }
    const b = i + 1 < words.length ? numberWord(words[i + 1]) : null;
    if (a.kind === 'unit' && b && b.kind === 'ten' && b.prefix === 'و') { if (a.prefix) out.push(a.prefix); out.push(String(a.value + b.value)); i++; continue; }
    if (a.prefix && a.prefix !== 'و') out.push(a.prefix); else if (a.prefix === 'و') out.push('و');
    out.push(String(a.value));
  }
  return out;
}

/** A whole text as plain words, ready to compare. */
export function normWords(text: string): string[] {
  const words = normLetters(text).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return numbersToDigits(words);
}

export type Step = { op: 'ok' | 'sub' | 'del' | 'ins'; ref?: string; hyp?: string; refIndex?: number; hypIndex?: number };
/** Word by word alignment (fewest edits), and the counts behind the word error rate. */
export function align(ref: string[], hyp: string[]): { steps: Step[]; sub: number; del: number; ins: number; ok: number } {
  const n = ref.length, m = hyp.length, d: Uint32Array[] = [];
  for (let i = 0; i <= n; i++) { d.push(new Uint32Array(m + 1)); d[i][0] = i; }
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
  const steps: Step[] = []; let i = n, j = m, sub = 0, del = 0, ins = 0, ok = 0;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) {
      const same = ref[i - 1] === hyp[j - 1]; steps.push({ op: same ? 'ok' : 'sub', ref: ref[i - 1], hyp: hyp[j - 1], refIndex: i - 1, hypIndex: j - 1 }); if (same) ok++; else sub++; i--; j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) { steps.push({ op: 'del', ref: ref[i - 1], refIndex: i - 1 }); del++; i--; }
    else { steps.push({ op: 'ins', hyp: hyp[j - 1], hypIndex: j - 1 }); ins++; j--; }
  }
  return { steps: steps.reverse(), sub, del, ins, ok };
}

/** Edit distance between two strings, letter by letter. */
export function editDistance(a: string, b: string): number {
  const A = [...a], B = [...b]; let prev = Array.from({ length: B.length + 1 }, (_, j) => j);
  for (let i = 1; i <= A.length; i++) { const cur = [i]; for (let j = 1; j <= B.length; j++) cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1))); prev = cur; }
  return prev[B.length];
}

/** The dental terms the owner asked about, in plain form. A term counts as right when every word of it came out right. */
export const DENTAL_TERMS = ['حشو', 'عصب', 'تاج', 'زرعه', 'تقويم', 'اشعه بانوراما', 'ضرس العقل'];
/** The word without the small words stuck to its front (و، ال، لل، ب، ل، ف). */
export function stem(w: string): string { for (const p of PREFIXES) if (w.startsWith(p) && w.length - p.length >= 2) return w.slice(p.length); return w; }

export type Score = {
  words: number; wer: number; words_right: number; cer: number; sub: number; del: number; ins: number;
  terms: { total: number; right: number; list: { term: string; at: number; right: boolean; heard: string }[] };
  alignment: Step[];
};
/** Compares what was heard with what was said. Rates are shares from 0 to 1. */
export function score(reference: string, heard: string, terms = DENTAL_TERMS): Score {
  const ref = normWords(reference), hyp = normWords(heard), a = align(ref, hyp);
  const errors = a.sub + a.del + a.ins, wer = ref.length ? errors / ref.length : 0;
  const refText = ref.join(' '), hypText = hyp.join(' '), cer = refText.length ? editDistance(refText, hypText) / refText.length : 0;
  // which reference word each heard word was matched with
  const byRef = new Map<number, Step>(); for (const s of a.steps) if (s.refIndex != null) byRef.set(s.refIndex, s);
  const list: Score['terms']['list'] = [];
  const termWords = terms.map((t) => normWords(t));
  for (let i = 0; i < ref.length; i++) for (let k = 0; k < termWords.length; k++) {
    const tw = termWords[k]; if (i + tw.length > ref.length) continue;
    if (!tw.every((w, j) => stem(ref[i + j]) === w || ref[i + j] === w)) continue;
    const parts = tw.map((_, j) => byRef.get(i + j)), right = parts.every((s, j) => s && s.hyp != null && (s.op === 'ok' || stem(s.hyp) === tw[j] || s.hyp === tw[j]));
    list.push({ term: terms[k], at: i, right, heard: parts.map((s) => s?.hyp ?? '(missing)').join(' ') });
  }
  return { words: ref.length, wer, words_right: ref.length ? a.ok / ref.length : 0, cer, sub: a.sub, del: a.del, ins: a.ins, terms: { total: list.length, right: list.filter((x) => x.right).length, list }, alignment: a.steps };
}

/** The alignment as one readable line per mistake: "said -> heard". */
export function mistakes(s: Score): string[] {
  return s.alignment.filter((x) => x.op !== 'ok').map((x) => (x.op === 'sub' ? `${x.ref} -> ${x.hyp}` : x.op === 'del' ? `${x.ref} -> (missing)` : `(extra) -> ${x.hyp}`));
}
