/**
 * Cephalometric maths beside Steiner: Downs, McNamara, and superimposition of two tracings.
 * Points are picture coordinates (x to the right, y downwards). Landmarks are clicked by the dentist; nothing here detects anything.
 * Norms are adult guide values and are only a guide:
 *  - Downs WB. Variations in facial relationships. Am J Orthod 1948 (facial angle 87.8, convexity 0, mandibular plane 21.9, Y axis 59.4).
 *  - McNamara JA. A method of cephalometric evaluation. Am J Orthod 1984 (A to N perpendicular about 1 mm, pogonion to N perpendicular about -4 to +2 mm in adults,
 *    and the composite sizes: midface 85 with mandible 105 to 108 and lower face 60 to 62; 94 with 121 to 124 and 66 to 67; 100 with 130 to 133 and 70 to 74).
 *    The expected mandible length and lower face height are interpolated between those three sizes. Pending source: check against the full published table.
 */
import { BadRequestException } from '@nestjs/common';

export type P = [number, number];
type Row = { measure: string; value: number; unit: string; norm: number | null; range: number | null; reading: 'within' | 'above' | 'below' | 'info' };
const r1 = (n: number) => Math.round(n * 10) / 10;
const vec = (a: P, b: P): P => [b[0] - a[0], b[1] - a[1]], len = (v: P) => Math.hypot(v[0], v[1]), dist = (a: P, b: P) => len(vec(a, b));
const between = (u: P, v: P) => (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (len(u) * len(v) || 1)))) * 180) / Math.PI;
const need = (pt: Record<string, P>, keys: string[]) => { const miss = keys.filter((k) => !Array.isArray(pt[k])); if (miss.length) throw new BadRequestException(`Missing landmarks: ${miss.join(', ')}`); };
const row = (measure: string, value: number, unit: string, norm: number | null, range: number | null): Row => ({ measure, value: r1(value), unit, norm, range, reading: norm == null || range == null ? 'info' : value > norm + range ? 'above' : value < norm - range ? 'below' : 'within' });
/** +1 when the face looks to the right of the picture, -1 when it looks to the left. Nasion is always in front of sella. */
const facing = (pt: Record<string, P>) => (pt.N[0] >= pt.S[0] ? 1 : -1);

export const DOWNS_LANDMARKS = ['S', 'N', 'Po', 'Or', 'A', 'Pog', 'Go', 'Me', 'Gn'], MCNAMARA_LANDMARKS = ['S', 'N', 'Po', 'Or', 'A', 'Pog', 'Co', 'Gn', 'ANS', 'Me', 'Go', 'L1T'];

/** Downs skeletal pattern: four angles read against the Frankfort plane (porion to orbitale). */
export function downs(pt: Record<string, P>) {
  need(pt, DOWNS_LANDMARKS);
  const fhBack = vec(pt.Or, pt.Po), fhFront = vec(pt.Po, pt.Or);
  const facial = between(fhBack, vec(pt.N, pt.Pog));                                  // below Frankfort, behind the facial line
  const xl = pt.N[0] + ((pt.Pog[0] - pt.N[0]) * (pt.A[1] - pt.N[1])) / ((pt.Pog[1] - pt.N[1]) || 1e-9); // where the facial line passes at the height of A
  const convexity = between(vec(pt.N, pt.A), vec(pt.A, pt.Pog)) * ((pt.A[0] - xl) * facing(pt) >= 0 ? 1 : -1); // plus when A is in front of the facial line
  const mandibular = between(fhFront, vec(pt.Go, pt.Me)), yAxis = between(fhFront, vec(pt.S, pt.Gn));
  const rows = [row('Facial angle', facial, '°', 87.8, 3.6), row('Angle of convexity', convexity, '°', 0, 5.1), row('Mandibular plane angle', mandibular, '°', 21.9, 3.2), row('Y axis', yAxis, '°', 59.4, 3.8)];
  const chin = rows[0].reading === 'below' ? 'Chin behind the average position' : rows[0].reading === 'above' ? 'Chin ahead of the average position' : 'Chin in the average position';
  const prof = rows[1].reading === 'above' ? 'convex profile' : rows[1].reading === 'below' ? 'concave profile' : 'straight profile';
  return { rows, summary: `${chin}, ${prof}. ${rows[2].reading === 'above' ? 'Steep mandibular plane.' : rows[2].reading === 'below' ? 'Flat mandibular plane.' : 'Average mandibular plane.'}` };
}

const SIZES: [number, number, number, number, number][] = [[85, 105, 108, 60, 62], [94, 121, 124, 66, 67], [100, 130, 133, 70, 74]];   // midface, mandible low and high, lower face low and high
const expected = (coA: number) => { const lerp = (a: number, b: number, t: number) => a + (b - a) * t, c = Math.max(SIZES[0][0], Math.min(SIZES[2][0], coA)), i = c <= SIZES[1][0] ? 0 : 1, t = (c - SIZES[i][0]) / (SIZES[i + 1][0] - SIZES[i][0]);
  return { mand: [lerp(SIZES[i][1], SIZES[i + 1][1], t), lerp(SIZES[i][2], SIZES[i + 1][2], t)], face: [lerp(SIZES[i][3], SIZES[i + 1][3], t), lerp(SIZES[i][4], SIZES[i + 1][4], t)] }; };
/** McNamara: jaws measured in millimetres against a line dropped from nasion at a right angle to Frankfort. It needs the real size of a pixel. */
export function mcnamara(pt: Record<string, P>, mmPerPx: number) {
  need(pt, MCNAMARA_LANDMARKS);
  if (!(Number(mmPerPx) > 0)) throw new BadRequestException('This analysis measures in millimetres. Calibrate the picture first: click the two ends of a known length');
  const f = facing(pt), fh = vec(pt.Po, pt.Or), u: P = [fh[0] / len(fh), fh[1] / len(fh)];
  // distance from the perpendicular through nasion, measured along Frankfort; plus means in front of it
  const ahead = (p: P) => ((p[0] - pt.N[0]) * u[0] + (p[1] - pt.N[1]) * u[1]) * (u[0] * f >= 0 ? 1 : -1) * mmPerPx;
  const coA = dist(pt.Co, pt.A) * mmPerPx, coGn = dist(pt.Co, pt.Gn) * mmPerPx, lafh = dist(pt.ANS, pt.Me) * mmPerPx, e = expected(coA);
  const ap = vec(pt.A, pt.Pog), l1 = ((pt.L1T[0] - pt.A[0]) * ap[1] - (pt.L1T[1] - pt.A[1]) * ap[0]) / (len(ap) || 1);   // signed distance of the lower incisor edge from the A to pogonion line
  const sideOfS = ((pt.S[0] - pt.A[0]) * ap[1] - (pt.S[1] - pt.A[1]) * ap[0]) / (len(ap) || 1);                          // sella is behind that line, so the other sign is in front
  const rows = [row('A point to nasion perpendicular', ahead(pt.A), 'mm', 1, 2), row('Pogonion to nasion perpendicular', ahead(pt.Pog), 'mm', -1, 3),
    row('Midface length (Co to A)', coA, 'mm', null, null), row('Mandible length (Co to Gn)', coGn, 'mm', r1((e.mand[0] + e.mand[1]) / 2), r1((e.mand[1] - e.mand[0]) / 2 + 2)),
    row('Jaw difference (Co to Gn minus Co to A)', coGn - coA, 'mm', null, null), row('Lower face height (ANS to Me)', lafh, 'mm', r1((e.face[0] + e.face[1]) / 2), r1((e.face[1] - e.face[0]) / 2 + 2)),
    row('Mandibular plane angle', between(fh, vec(pt.Go, pt.Me)), '°', 22, 4), row('Lower incisor to A to Pog line', l1 * (sideOfS > 0 ? -1 : 1) * mmPerPx, 'mm', 2, 2)];
  const mx = rows[0].reading === 'above' ? 'Upper jaw ahead' : rows[0].reading === 'below' ? 'Upper jaw behind' : 'Upper jaw in the average position';
  const md = rows[3].reading === 'above' ? 'mandible long for this midface' : rows[3].reading === 'below' ? 'mandible short for this midface' : 'mandible matches this midface';
  return { rows, summary: `${mx}, ${md}.`, note: 'Lengths depend on the calibration and on the magnification of the machine. Expected mandible length and lower face height are interpolated guide values.' };
}

/**
 * Puts an older tracing on a newer one: registered at sella, turned so both sella to nasion lines lie on each other.
 * Size: when both pictures are calibrated the real sizes are kept; otherwise the older tracing is scaled so that its sella to nasion length matches, which hides any growth of that line.
 */
export function superimpose(older: Record<string, P>, newer: Record<string, P>, mmOlder?: number, mmNewer?: number) {
  need(older, ['S', 'N']); need(newer, ['S', 'N']);
  const a = vec(older.S, older.N), b = vec(newer.S, newer.N), calibrated = Number(mmOlder) > 0 && Number(mmNewer) > 0, k = calibrated ? Number(mmOlder) / Number(mmNewer) : len(b) / (len(a) || 1);
  const rot = Math.atan2(b[1], b[0]) - Math.atan2(a[1], a[0]), c = Math.cos(rot), s = Math.sin(rot), out: Record<string, P> = {};
  for (const [name, p] of Object.entries(older)) { if (!Array.isArray(p)) continue; const x = (p[0] - older.S[0]) * k, y = (p[1] - older.S[1]) * k; out[name] = [r1(newer.S[0] + x * c - y * s), r1(newer.S[1] + x * s + y * c)]; }
  const moved = Object.keys(out).filter((n) => Array.isArray(newer[n]) && n !== 'S').map((n) => ({ landmark: n, moved_px: r1(dist(out[n], newer[n])), moved_mm: Number(mmNewer) > 0 ? r1(dist(out[n], newer[n]) * Number(mmNewer)) : null }));
  return { points: out, scale_by: calibrated ? 'calibration' : 'sella_nasion_length', moved };
}
