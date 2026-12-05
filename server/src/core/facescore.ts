/**
 * How close the face model's points are to points a person marked by hand on the same picture.
 * Used by scripts/face-eval.mjs and by the tests; it needs no picture and no model, only two sets of points.
 *
 * All points are in pixels of the original picture, x from the left edge and y from the top edge.
 * "Left" and "right" are the sides of the picture, as the face model gives them (the patient's right is on the picture's left).
 * The usual way to compare landmark errors between pictures of different sizes is to divide each error by the
 * distance between the two pupils of the reference: the normalised mean error (NME). 0.05 means one twentieth of that distance.
 */
export type XY = [number, number];
export const POINTS = ['pupil_left', 'pupil_right', 'mouth_left', 'mouth_right', 'between_eyes', 'nose_tip', 'upper_lip', 'chin'] as const;
export type PointKey = (typeof POINTS)[number];
export type FacePoints = { points: Partial<Record<PointKey, XY>>; upper_lip_line?: XY[]; lower_lip_line?: XY[] };
export type Reference = FacePoints & { condition: string; real?: boolean; source?: string; licence?: string; marked_by?: string; note?: string };
/** Point groups reported separately: they matter differently for a smile design. */
export const GROUPS: Record<'eyes' | 'mouth_corners' | 'midline' | 'lip_lines', string[]> = {
  eyes: ['pupil_left', 'pupil_right'], mouth_corners: ['mouth_left', 'mouth_right'], midline: ['between_eyes', 'nose_tip', 'upper_lip', 'chin'], lip_lines: ['upper_lip_line', 'lower_lip_line'],
};
export type GroupName = keyof typeof GROUPS;
export type PictureScore = {
  name: string; condition: string; real: boolean; found: boolean; ms: number; confidence?: number;
  /** error of each point in pixels and as a share of the distance between the reference pupils */
  errors_px: Record<string, number>; nme: Record<string, number>;
  /** mean normalised error per group, only over points present in both sets */
  groups: Partial<Record<GroupName, number>>;
  /** difference in degrees between the reference and the model: the line between the pupils, and the facial midline */
  angle_pupils_deg?: number; angle_midline_deg?: number;
  pupil_distance_px: number;
};

const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Angle of a direction in degrees, between -180 and 180. */
export const angleOf = (a: XY, b: XY) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
/** The smallest difference between two angles of lines (a line has no direction, so 179 and -1 degrees are the same line). */
export function lineAngleDiff(a: number, b: number): number { let d = Math.abs(a - b) % 180; if (d > 90) d = 180 - d; return d; }

/** The direction of the line that fits a few points best (principal direction), as an angle of a line in degrees. */
export function fitLineAngle(pts: XY[]): number | null {
  if (pts.length < 2) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of pts) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  if (sxx + syy === 0) return null;
  return (0.5 * Math.atan2(2 * sxy, sxx - syy) * 180) / Math.PI;
}

/** A line given by a few points, cut into n points at equal steps along its length, so two lines with different numbers of points can be compared. */
export function resample(line: XY[], n = 5): XY[] {
  if (line.length === 0) return [];
  if (line.length === 1) return Array.from({ length: n }, () => [line[0][0], line[0][1]] as XY);
  const seg: number[] = [0]; for (let i = 1; i < line.length; i++) seg.push(seg[i - 1] + dist(line[i - 1], line[i]));
  const total = seg[seg.length - 1]; if (total === 0) return Array.from({ length: n }, () => [line[0][0], line[0][1]] as XY);
  const out: XY[] = [];
  for (let k = 0; k < n; k++) {
    const at = (total * k) / (n - 1); let i = 1; while (i < seg.length - 1 && seg[i] < at) i++;
    const t = seg[i] === seg[i - 1] ? 0 : (at - seg[i - 1]) / (seg[i] - seg[i - 1]);
    out.push([line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])]);
  }
  return out;
}

/** Compares the model's points with the reference on one picture. A picture where no face was found has found = false and no errors. */
export function scorePicture(name: string, ref: Reference, pred: FacePoints | null, ms = 0, confidence?: number): PictureScore {
  const R = ref.points, pupils = R.pupil_left && R.pupil_right ? dist(R.pupil_left, R.pupil_right) : NaN;
  if (!(pupils > 0)) throw new Error(`${name}: the reference needs both pupils, to scale the errors`);
  const out: PictureScore = { name, condition: ref.condition, real: ref.real !== false, found: !!pred, ms, confidence, errors_px: {}, nme: {}, groups: {}, pupil_distance_px: r2(pupils) };
  if (!pred) return out;
  for (const k of POINTS) { const a = R[k], b = pred.points[k]; if (a && b) { const e = dist(a, b); out.errors_px[k] = r2(e); out.nme[k] = r4(e / pupils); } }
  for (const k of ['upper_lip_line', 'lower_lip_line'] as const) {
    const a = ref[k], b = pred[k]; if (!a?.length || !b?.length) continue;
    const A = resample(a), B = resample(b), e = A.reduce((s, p, i) => s + dist(p, B[i]), 0) / A.length;
    out.errors_px[k] = r2(e); out.nme[k] = r4(e / pupils);
  }
  for (const [g, keys] of Object.entries(GROUPS) as [GroupName, string[]][]) { const v = keys.map((k) => out.nme[k]).filter((x) => x !== undefined); if (v.length) out.groups[g] = r4(v.reduce((s, x) => s + x, 0) / v.length); }
  const P = pred.points;
  if (P.pupil_left && P.pupil_right) out.angle_pupils_deg = r2(lineAngleDiff(angleOf(R.pupil_left!, R.pupil_right!), angleOf(P.pupil_left, P.pupil_right)));
  const midR = (['between_eyes', 'nose_tip', 'upper_lip', 'chin'] as const).map((k) => R[k]).filter(Boolean) as XY[], midP = (['between_eyes', 'nose_tip', 'upper_lip', 'chin'] as const).map((k) => P[k]).filter(Boolean) as XY[];
  const aR = fitLineAngle(midR), aP = fitLineAngle(midP); if (aR !== null && aP !== null) out.angle_midline_deg = r2(lineAngleDiff(aR, aP));
  return out;
}

export type ConditionSummary = {
  condition: string; pictures: number; real: number; synthetic: number; found_share: number;
  groups: Partial<Record<GroupName, { mean: number; worst: number }>>;
  angle_pupils_deg?: { mean: number; worst: number }; angle_midline_deg?: { mean: number; worst: number }; ms_mean: number;
  verdict: Verdict;
};
export type Verdict = 'good enough to place points that the dentist then checks' | 'weak' | 'not usable';
/**
 * The limits used for the verdict. They are a choice made for this tool (Assumption), not a published standard:
 * a point off by 5% of the pupil distance is about 3 mm on an adult face (pupil distance about 60 to 65 mm), which a dentist sees and drags back;
 * 10% is about 6 mm, which moves the smile width guide visibly. A tilt of the line between the pupils of 2 degrees is about what the eye notices.
 */
export const LIMITS = { good: { found: 0.9, nme_mean: 0.05, nme_worst: 0.1, angle_mean: 2 }, weak: { found: 0.7, nme_mean: 0.1 } };

const meanWorst = (v: number[]) => (v.length ? { mean: r4(v.reduce((s, x) => s + x, 0) / v.length), worst: r4(Math.max(...v)) } : undefined);

/** One verdict per condition from its summary. The eyes and the mouth corners decide it: the smile design guides are drawn from them. */
export function verdictOf(s: Omit<ConditionSummary, 'verdict'>): Verdict {
  const key = [s.groups.eyes, s.groups.mouth_corners].filter(Boolean) as { mean: number; worst: number }[];
  if (!key.length || s.found_share < LIMITS.weak.found) return 'not usable';
  const mean = Math.max(...key.map((g) => g.mean)), worst = Math.max(...key.map((g) => g.worst));
  if (s.found_share >= LIMITS.good.found && mean <= LIMITS.good.nme_mean && worst <= LIMITS.good.nme_worst && (s.angle_pupils_deg?.mean ?? 0) <= LIMITS.good.angle_mean) return 'good enough to place points that the dentist then checks';
  if (mean <= LIMITS.weak.nme_mean) return 'weak';
  return 'not usable';
}

/** Groups the pictures by condition and gives the found share, mean and worst errors per point group, angle errors, time and a verdict. */
export function summarise(scores: PictureScore[]): ConditionSummary[] {
  const by = new Map<string, PictureScore[]>(); for (const s of scores) { const l = by.get(s.condition) ?? []; l.push(s); by.set(s.condition, l); }
  return [...by.entries()].map(([condition, list]) => {
    const found = list.filter((s) => s.found), groups: ConditionSummary['groups'] = {};
    for (const g of Object.keys(GROUPS) as GroupName[]) { const v = found.map((s) => s.groups[g]).filter((x) => x !== undefined) as number[]; const mw = meanWorst(v); if (mw) groups[g] = mw; }
    const base = {
      condition, pictures: list.length, real: list.filter((s) => s.real).length, synthetic: list.filter((s) => !s.real).length,
      found_share: r4(found.length / list.length), groups,
      angle_pupils_deg: meanWorst(found.map((s) => s.angle_pupils_deg).filter((x) => x !== undefined) as number[]),
      angle_midline_deg: meanWorst(found.map((s) => s.angle_midline_deg).filter((x) => x !== undefined) as number[]),
      ms_mean: Math.round(list.reduce((s, x) => s + x.ms, 0) / list.length),
    };
    return { ...base, verdict: verdictOf(base) };
  });
}

// ---------- known transforms of a picture, so its reference points can follow exactly

/** Turns a point about the centre of a w by h picture by deg degrees (positive turns the picture clockwise on screen, as y points down). */
export function rotatePoint(p: XY, deg: number, w: number, h: number): XY {
  const a = (deg * Math.PI) / 180, cx = (w - 1) / 2, cy = (h - 1) / 2, dx = p[0] - cx, dy = p[1] - cy;
  return [cx + dx * Math.cos(a) - dy * Math.sin(a), cy + dx * Math.sin(a) + dy * Math.cos(a)];
}
const mapRef = <T extends FacePoints>(r: T, f: (p: XY) => XY): T => ({
  ...r, points: Object.fromEntries(Object.entries(r.points).map(([k, v]) => [k, f(v as XY)])) as FacePoints['points'],
  upper_lip_line: r.upper_lip_line?.map(f), lower_lip_line: r.lower_lip_line?.map(f),
});
export const rotateRef = <T extends FacePoints>(r: T, deg: number, w: number, h: number): T => mapRef(r, (p) => rotatePoint(p, deg, w, h));
export const scaleRef = <T extends FacePoints>(r: T, k: number): T => mapRef(r, (p) => [p[0] * k, p[1] * k]);
/** A mirror image: what was on the left of the picture is now on the right, so the left and right names swap and the lip lines run the other way. */
export function flipRef<T extends FacePoints>(r: T, w: number): T {
  const m = mapRef(r, (p) => [w - 1 - p[0], p[1]]), P = m.points, swap: Partial<Record<PointKey, XY>> = { ...P };
  for (const [a, b] of [['pupil_left', 'pupil_right'], ['mouth_left', 'mouth_right']] as [PointKey, PointKey][]) { swap[a] = P[b]; swap[b] = P[a]; }
  for (const k of Object.keys(swap) as PointKey[]) if (!swap[k]) delete swap[k];
  return { ...m, points: swap, upper_lip_line: m.upper_lip_line?.slice().reverse(), lower_lip_line: m.lower_lip_line?.slice().reverse() };
}

/** Turns the model's answer (fractions of the picture it was given) into pixels of the original picture. */
export function answerToPixels(a: { points?: Record<string, { x: number; y: number }>; upper_lip_line?: { x: number; y: number }[]; lower_lip_line?: { x: number; y: number }[] }, w: number, h: number): FacePoints {
  const px = (q: { x: number; y: number }): XY => [q.x * w, q.y * h];
  return { points: Object.fromEntries(Object.entries(a.points ?? {}).map(([k, v]) => [k, px(v)])) as FacePoints['points'], upper_lip_line: a.upper_lip_line?.map(px), lower_lip_line: a.lower_lip_line?.map(px) };
}

/** Checks a reference file as the marking page or a person wrote it. Returns the problems in plain words; an empty list means it can be used. */
export function checkReference(r: any): string[] {
  const out: string[] = [];
  if (!r || typeof r !== 'object') return ['not a reference file'];
  if (typeof r.condition !== 'string' || !r.condition.trim()) out.push('condition is missing (for example plain, retractor, glasses, tilt_15)');
  const ok = (p: any) => Array.isArray(p) && p.length === 2 && p.every((v: any) => Number.isFinite(v));
  if (!r.points || !ok(r.points.pupil_left) || !ok(r.points.pupil_right)) out.push('both pupils are needed');
  for (const [k, v] of Object.entries(r.points ?? {})) if (!(POINTS as readonly string[]).includes(k)) out.push(`unknown point ${k}`); else if (!ok(v)) out.push(`point ${k} is not two numbers`);
  for (const k of ['upper_lip_line', 'lower_lip_line']) if (r[k] !== undefined && (!Array.isArray(r[k]) || !r[k].every(ok))) out.push(`${k} is not a list of points`);
  return out;
}
