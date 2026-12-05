/**
 * Tooth numbering guide for a panoramic picture. It is geometry, not detection.
 * The dentist marks three points on the tooth row: the patient's right end, the midline between the central incisors, and the patient's left end.
 * From those, any point on the picture gets an estimated FDI tooth number, using average tooth widths. The dentist confirms every number.
 * Limits: a panoramic picture stretches the back teeth more than the front ones, and crowding, spaces and drifted teeth shift the estimate by one tooth.
 */
export type Pt = [number, number];
export type ToothMap = { right: Pt; mid: Pt; left: Pt; last?: { q1?: number; q2?: number; q3?: number; q4?: number } };
// average crown widths in mm, from the central incisor to the third molar
const UPPER = [8.5, 6.5, 7.5, 7, 6.5, 10, 9.5, 8.5], LOWER = [5, 5.5, 7, 7, 7, 11, 10.5, 10];

export function validMap(m: any): m is ToothMap {
  const ok = (p: any) => Array.isArray(p) && p.length === 2 && p.every((v: any) => Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1);
  return !!m && ok(m.right) && ok(m.mid) && ok(m.left) && Math.abs(m.right[0] - m.mid[0]) > 0.05 && Math.abs(m.left[0] - m.mid[0]) > 0.05 && (m.right[0] - m.mid[0]) * (m.left[0] - m.mid[0]) < 0;
}
/** The estimated tooth for a point (fractions of the picture), or null when the point is outside the tooth row. */
export function guessTooth(m: ToothMap, x: number, y: number): number | null {
  const onRight = (x - m.mid[0]) * (m.right[0] - m.mid[0]) > 0, end = onRight ? m.right : m.left, t = Math.abs(x - m.mid[0]) / Math.abs(end[0] - m.mid[0]);
  if (t > 1.1) return null;
  const lineY = m.mid[1] + (end[1] - m.mid[1]) * Math.min(1, t), upper = y < lineY, q = upper ? (onRight ? 1 : 2) : onRight ? 4 : 3;
  const last = Math.min(8, Math.max(4, Number(m.last?.[`q${q}` as 'q1'] ?? 8))), w = (upper ? UPPER : LOWER).slice(0, last), total = w.reduce((a, b) => a + b, 0);
  let acc = 0; for (let i = 0; i < w.length; i++) { acc += w[i] / total; if (t <= acc + 1e-9) return q * 10 + i + 1; }
  return q * 10 + last;
}
