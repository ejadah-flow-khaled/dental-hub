/**
 * Bone level found on a line by brightness rules. This is not a trained model.
 * The dentist draws one line in the gap between two teeth, from the level of the enamel edge (CEJ) down to the level of the root tip.
 * The browser sends the grey values along that line (0 to 255). Bone is brighter than the space above it, so the bone crest is the place
 * where the profile climbs from dark to bright and stays bright. The dentist sees the point and confirms or corrects it.
 */
export type BoneLevel = { crest: number | null; percent: number | null; stage: string | null; contrast: number; confidence: number; reason?: string };
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)))]; };

export function boneCrest(profile: number[]): BoneLevel {
  const n = profile.length; if (n < 20 || profile.some((v) => !Number.isFinite(v))) throw new Error('The line is too short to measure. Draw it from the enamel edge level to the root tip level.');
  const w = Math.max(1, Math.round(n / 40)), sm = profile.map((_, i) => { let s = 0, c = 0; for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) { s += profile[j]; c++; } return s / c; });
  const bone = pct(sm.slice(Math.floor(n * 0.7)), 0.5), dark = pct(sm.slice(0, Math.ceil(n * 0.7)), 0.1), contrast = Math.max(0, bone - dark) / 255;
  const none = (reason: string): BoneLevel => ({ crest: null, percent: null, stage: null, contrast: Math.round(contrast * 1000) / 1000, confidence: 0, reason });
  if (contrast < 0.07) return none('The bone edge is not visible enough on this line. Mark it by hand with the three click tool.');
  const mid = dark + (bone - dark) * 0.5, run = Math.max(2, Math.round(n * 0.08)); let crest = -1;
  for (let i = 0; i + run <= n; i++) { let ok = true; for (let j = i; j < i + run; j++) if (sm[j] < mid) { ok = false; break; } if (ok) { crest = i; break; } }
  if (crest < 0) return none('No steady bone was found along this line. Mark it by hand with the three click tool.');
  const percent = Math.round((crest / (n - 1)) * 100), stage = percent < 15 ? 'Stage I range (under 15%)' : percent <= 33 ? 'Stage II range (15 to 33%)' : 'Stage III or IV range (over 33%)';
  // a rule can never be sure: the confidence is capped at 75% and grows with how clearly bone differs from the space above it
  return { crest, percent, stage, contrast: Math.round(contrast * 1000) / 1000, confidence: Math.round(Math.min(0.75, 0.25 + contrast * 1.5) * 100) / 100 };
}
