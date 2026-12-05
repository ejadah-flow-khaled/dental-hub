/**
 * Tests for the accuracy check of the smile design face points (scripts/face-eval.mjs and docs/SMILE-LANDMARKS.md):
 * the scoring with made up points, the turn and mirror transforms, and the model on the sample portrait turned 20 degrees.
 * No database and no server are needed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { scorePicture, summarise, verdictOf, LIMITS, lineAngleDiff, fitLineAngle, resample, rotatePoint, rotateRef, flipRef, scaleRef, answerToPixels, checkReference, type Reference, type XY } from '../core/facescore';
import { decodePicture, rotate, flip, fitTo, type Rgb } from '../core/faceimage';
import { findFace, findFaceOnce, facePackageDir, turnBack, pupilTilt, STRAIGHTEN_ABOVE_DEG, TRIAL_TURNS_DEG, type FaceAnswer } from '../core/facemodel';

const near = (a: number, b: number, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} is not about ${b}`);
/** A made up face: pupils 100 px apart, level, the midline straight down at x = 200. */
const REF: Reference = {
  condition: 'plain', points: { pupil_left: [150, 200], pupil_right: [250, 200], mouth_left: [160, 320], mouth_right: [240, 320], between_eyes: [200, 200], nose_tip: [200, 260], upper_lip: [200, 310], chin: [200, 400] },
  upper_lip_line: [[165, 322], [200, 326], [235, 322]], lower_lip_line: [[165, 322], [200, 340], [235, 322]],
};
const shift = (r: Reference, dx: number, dy: number): Reference => ({ ...r, points: Object.fromEntries(Object.entries(r.points).map(([k, v]) => [k, [v![0] + dx, v![1] + dy]])), upper_lip_line: r.upper_lip_line!.map(([x, y]) => [x + dx, y + dy] as XY), lower_lip_line: r.lower_lip_line!.map(([x, y]) => [x + dx, y + dy] as XY) });

test('face accuracy: the error of each point is in pixels and as a share of the pupil distance (NME)', () => {
  const same = scorePicture('a', REF, REF, 12, 0.9);
  assert.equal(same.found, true); assert.equal(same.pupil_distance_px, 100); assert.equal(same.ms, 12);
  for (const v of Object.values(same.nme)) assert.equal(v, 0);
  // every point 3 px right and 4 px down: 5 px off, 5% of the 100 px between the pupils
  const s = scorePicture('b', REF, shift(REF, 3, 4));
  for (const k of Object.keys(REF.points)) { assert.equal(s.errors_px[k], 5, k); assert.equal(s.nme[k], 0.05, k); }
  near(s.nme.upper_lip_line, 0.05, 1e-4, 'lip line'); near(s.groups.eyes!, 0.05); near(s.groups.midline!, 0.05); near(s.groups.lip_lines!, 0.05, 1e-4);
  assert.equal(s.angle_pupils_deg, 0, 'a shift does not turn the pupil line'); assert.equal(s.angle_midline_deg, 0);
  // only one pupil moved by 10 px: eyes group is the mean of 0 and 10%
  const one = scorePicture('c', REF, { ...REF, points: { ...REF.points, pupil_right: [250, 210] } });
  assert.equal(one.nme.pupil_right, 0.1); assert.equal(one.nme.pupil_left, 0); assert.equal(one.groups.eyes, 0.05);
  near(one.angle_pupils_deg!, (Math.atan2(10, 100) * 180) / Math.PI, 0.01, 'pupil line angle');
  // no face found: counted, but no errors
  const none = scorePicture('d', REF, null, 30); assert.equal(none.found, false); assert.deepEqual(none.nme, {});
  assert.throws(() => scorePicture('e', { condition: 'x', points: { pupil_left: [1, 1] } }, REF), /both pupils/);
});

test('face accuracy: angles of lines, the midline fit and lip line resampling', () => {
  assert.equal(lineAngleDiff(179, -1), 0); assert.equal(lineAngleDiff(10, -10), 20); assert.equal(lineAngleDiff(0, 90), 90); assert.equal(lineAngleDiff(5, 175), 10);
  near(Math.abs(fitLineAngle([[0, 0], [0, 10], [0, 20]])!), 90, 1e-9, 'a vertical line');
  near(fitLineAngle([[0, 0], [10, 10], [20, 20]])!, 45, 1e-9, 'a diagonal');
  assert.equal(fitLineAngle([[1, 1]]), null);
  const r = resample([[0, 0], [10, 0], [40, 0]], 5); assert.deepEqual(r.map((p) => p[0]), [0, 10, 20, 30, 40]);
  // a midline turned by 5 degrees about the nose
  const turned = rotateRef(REF, 5, 400, 520), s = scorePicture('m', REF, turned);
  near(s.angle_midline_deg!, 5, 0.01, 'midline angle'); near(s.angle_pupils_deg!, 5, 0.01, 'pupil line angle');
});

test('face accuracy: pictures are grouped by condition, with the found share and a verdict per condition', () => {
  const good = [scorePicture('1', REF, shift(REF, 1, 1), 10), scorePicture('2', REF, shift(REF, -2, 0), 20)];
  const tilt = [{ ...REF, condition: 'tilt' }].flatMap((r) => [scorePicture('3', r, shift(r, 7, 0), 30), scorePicture('4', r, shift(r, 6, 3), 30)]);
  const lost = [scorePicture('5', { ...REF, condition: 'retractor' }, null, 40), scorePicture('6', { ...REF, condition: 'retractor' }, shift(REF, 1, 0), 40)];
  const sum = summarise([...good, ...tilt, ...lost]), by = Object.fromEntries(sum.map((s) => [s.condition, s]));
  assert.deepEqual(Object.keys(by).sort(), ['plain', 'retractor', 'tilt']);
  assert.equal(by.plain.pictures, 2); assert.equal(by.plain.found_share, 1); assert.equal(by.plain.ms_mean, 15);
  near(by.plain.groups.eyes!.mean, (Math.SQRT2 / 100 + 0.02) / 2, 1e-4); near(by.plain.groups.eyes!.worst, 0.02, 1e-4);
  assert.equal(by.plain.verdict, 'good enough to place points that the dentist then checks');
  assert.equal(by.tilt.verdict, 'weak', 'about 7% of the pupil distance off is weak');
  assert.equal(by.retractor.found_share, 0.5); assert.equal(by.retractor.verdict, 'not usable', 'a face missed in half the pictures is not usable');
  // the limits themselves
  const base = { condition: 'x', pictures: 10, real: 10, synthetic: 0, ms_mean: 1, groups: {} };
  assert.equal(verdictOf({ ...base, found_share: 1, groups: { eyes: { mean: 0.04, worst: 0.09 }, mouth_corners: { mean: 0.05, worst: 0.1 } }, angle_pupils_deg: { mean: 1, worst: 3 } }), 'good enough to place points that the dentist then checks');
  assert.equal(verdictOf({ ...base, found_share: 1, groups: { eyes: { mean: 0.04, worst: 0.11 } } }), 'weak', 'one point off by more than 10% makes it weak');
  assert.equal(verdictOf({ ...base, found_share: 1, groups: { eyes: { mean: 0.03, worst: 0.05 } }, angle_pupils_deg: { mean: 2.5, worst: 4 } }), 'weak', 'a pupil line off by more than 2 degrees on average is weak');
  assert.equal(verdictOf({ ...base, found_share: 0.8, groups: { eyes: { mean: 0.03, worst: 0.05 } } }), 'weak');
  assert.equal(verdictOf({ ...base, found_share: 1, groups: { eyes: { mean: 0.12, worst: 0.3 } } }), 'not usable');
  assert.equal(verdictOf({ ...base, found_share: 1, groups: { midline: { mean: 0.01, worst: 0.01 } } }), 'not usable', 'without eyes or mouth corners there is nothing to judge');
  assert.ok(LIMITS.good.nme_mean < LIMITS.weak.nme_mean);
});

test('face accuracy: a reference file is checked, and model answers turn into pixels of the original picture', () => {
  assert.deepEqual(checkReference(REF), []);
  assert.match(checkReference({ points: { pupil_left: [1, 2], pupil_right: [3, 4] } }).join(), /condition/);
  assert.match(checkReference({ condition: 'x', points: { pupil_left: [1, 2] } }).join(), /both pupils/);
  assert.match(checkReference({ condition: 'x', points: { pupil_left: [1, 2], pupil_right: [3, 4], ear: [1, 1] } }).join(), /unknown point ear/);
  assert.match(checkReference({ condition: 'x', points: { pupil_left: [1, 2], pupil_right: [3, 'a'] } }).join(), /pupils/);
  const px = answerToPixels({ points: { pupil_left: { x: 0.25, y: 0.5 } }, upper_lip_line: [{ x: 0.5, y: 0.75 }] }, 400, 200);
  assert.deepEqual(px.points.pupil_left, [100, 100]); assert.deepEqual(px.upper_lip_line, [[200, 150]]);
  assert.deepEqual(scaleRef(REF, 0.5).points.chin, [100, 200]);
});

test('face accuracy: turning and mirroring move the reference points exactly as the picture moves', () => {
  // a point turned by 90 degrees clockwise on screen (y points down) about the centre of a 101 by 101 picture
  const c: XY = [50, 50], p = rotatePoint([60, 50], 90, 101, 101); near(p[0], 50, 1e-9); near(p[1], 60, 1e-9);
  const back = rotatePoint(rotatePoint([12, 34], 20, 300, 200), -20, 300, 200); near(back[0], 12, 1e-9); near(back[1], 34, 1e-9);
  assert.deepEqual(rotatePoint(c, 33, 101, 101).map((v) => Math.round(v * 1e9) / 1e9), c, 'the centre stays put');
  // the picture turns the same way: one bright pixel on a dark 41 by 41 picture, turned 90 degrees, lands where rotatePoint says
  const w = 41, h = 41, rgb = new Uint8Array(w * h * 3), dot: XY = [30, 20]; for (let k = 0; k < 3; k++) rgb[(dot[1] * w + dot[0]) * 3 + k] = 255;
  const turned = rotate({ w, h, rgb }, 90), at = rotatePoint(dot, 90, w, h), brightest = (pic: Rgb) => { let b = -1, bi = 0; for (let i = 0; i < w * h; i++) if (pic.rgb[i * 3] > b) { b = pic.rgb[i * 3]; bi = i; } return [bi % w, Math.floor(bi / w)]; };
  assert.deepEqual(brightest(turned), [Math.round(at[0]), Math.round(at[1])]);
  const t20 = rotate({ w, h, rgb }, 20), at20 = rotatePoint(dot, 20, w, h), b20 = brightest(t20); assert.ok(Math.hypot(b20[0] - at20[0], b20[1] - at20[1]) <= 1, `20 degrees: ${b20} vs ${at20}`);
  // the mirror image swaps left and right names and reverses the lip lines, so the scoring still compares like with like
  const m = flipRef(REF, 400); assert.deepEqual(m.points.pupil_left, [399 - 250, 200]); assert.deepEqual(m.points.pupil_right, [399 - 150, 200]);
  assert.deepEqual(m.upper_lip_line![0], [399 - 235, 322]); assert.ok(m.points.pupil_left![0] < m.points.pupil_right![0]);
  const f = flip({ w, h, rgb }); assert.deepEqual(brightest(f), [w - 1 - dot[0], dot[1]]);
  assert.deepEqual(flipRef(flipRef(REF, 400), 400), REF, 'mirroring twice gives the same points back');
});

/**
 * The sample portrait (scikit-image astronaut, NASA, public domain), marked by hand on an enlarged grid copy for this check,
 * turned by 20 degrees (counterclockwise, as in the accuracy check). Measured on this model (face-api 1.7.15) on 5 December 2026:
 * eyes NME 0.056, mouth corners NME 0.053, pupil line off by 0.64 degrees. The tolerance below is that measurement plus a small margin
 * (0.065 is about 0.4 px more on the 43 px between these pupils) for rounding differences between computers; it is not loosened to make a failure pass.
 */
const PHOTO = path.resolve(__dirname, '..', '..', 'sample-media', 'photos', 'portrait-astronaut.jpg');
const ASTRONAUT: Reference = { condition: 'plain smile', points: { pupil_left: [202.3, 100.7], pupil_right: [244.9, 102.7], between_eyes: [223.4, 101.7], nose_tip: [223.5, 127.5], mouth_left: [203.1, 139.7], mouth_right: [243.9, 140.3], upper_lip: [222.3, 138], chin: [221.2, 178.8] } };
const TOL = { eyes: 0.065, mouth_corners: 0.065, angle_pupils_deg: 1.5 };
test('face accuracy: on the sample portrait turned 20 degrees one run of the model stays within the measured tolerance', { skip: !fs.existsSync(PHOTO) || !facePackageDir() ? 'no sample portrait or no face model here' : false }, async () => {
  const pic = decodePicture(fs.readFileSync(PHOTO)), turned = rotate(pic, -20), ref = rotateRef(ASTRONAUT, -20, pic.w, pic.h);
  const { pic: small } = fitTo(turned, 640), a = await findFaceOnce(small.rgb, small.w, small.h);
  assert.equal(a.found, true, 'a face is found on the turned portrait');
  const s = scorePicture('astronaut turned 20', ref, answerToPixels(a as any, pic.w, pic.h));
  assert.ok(s.groups.eyes! <= TOL.eyes, `eyes NME ${s.groups.eyes} above the tolerance ${TOL.eyes}`);
  assert.ok(s.groups.mouth_corners! <= TOL.mouth_corners, `mouth corners NME ${s.groups.mouth_corners} above the tolerance ${TOL.mouth_corners}`);
  assert.ok(s.angle_pupils_deg! <= TOL.angle_pupils_deg, `pupil line off by ${s.angle_pupils_deg} degrees, above ${TOL.angle_pupils_deg}`);
});

test('face straightening: points found on a turned copy are moved back onto the photo exactly', () => {
  const w = 400, h = 300, orig: Record<string, XY> = { pupil_left: [150, 120], pupil_right: [250, 110], mouth_left: [160, 220], mouth_right: [240, 215] };
  for (const deg of [15, -30, 47]) {
    // the answer the model would give on the copy turned by deg: the same points turned, as fractions of the picture
    const fr = (p: XY) => { const q = rotatePoint(p, deg, w, h); return { x: q[0] / w, y: q[1] / h }; };
    const onCopy: FaceAnswer = { found: true, ms: 1, points: Object.fromEntries(Object.entries(orig).map(([k, v]) => [k, fr(v)])) as any, upper_lip_line: [fr([170, 222]), fr([200, 225]), fr([230, 220])], face: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } };
    const back = turnBack(onCopy, deg, w, h);
    for (const [k, v] of Object.entries(orig)) { const q = (back.points as any)[k]; near(q.x * w, v[0], 0.05, `${deg} ${k} x`); near(q.y * h, v[1], 0.05, `${deg} ${k} y`); }
    assert.ok(back.upper_lip_line![0].x < back.upper_lip_line![2].x, 'lip line still runs from left to right');
    near(pupilTilt(back, w, h)!, (Math.atan2(-10, 100) * 180) / Math.PI, 0.05, 'tilt measured back on the photo');
    assert.ok(back.face!.w > 0 && back.face!.h > 0);
  }
  assert.equal(STRAIGHTEN_ABOVE_DEG, 15); assert.deepEqual(TRIAL_TURNS_DEG, [15, -15, 30, -30]);
});

/**
 * What the smile design tool does now, on synthetic tilted copies of the sample portrait made here (no new picture files).
 * Measured on 5 December 2026 (face-api 1.7.15), eyes / mouth corners NME: turned -20 degrees 0.035 / 0.056, turned 30 degrees 0.036 / 0.048,
 * turned 60 degrees (one run finds no face) 0.041 / 0.037. Same tolerance as above: 0.065, pupil line within 1.5 degrees.
 */
test('face straightening: a tilted head is straightened and found again, a face missed at first is found on a turned copy, and the answer says so', { skip: !fs.existsSync(PHOTO) || !facePackageDir() ? 'no sample portrait or no face model here' : false }, async () => {
  const pic = decodePicture(fs.readFileSync(PHOTO));
  const run = async (deg: number) => { const t = rotate(pic, deg), a = await findFace(t.rgb, t.w, t.h); return { a, s: a.found ? scorePicture(`turned ${deg}`, rotateRef(ASTRONAUT, deg, pic.w, pic.h), answerToPixels(a as any, pic.w, pic.h)) : null }; };
  const ok = (r: Awaited<ReturnType<typeof run>>, label: string) => {
    assert.equal(r.a.found, true, `${label}: found`);
    assert.ok(r.s!.groups.eyes! <= TOL.eyes, `${label}: eyes NME ${r.s!.groups.eyes}`); assert.ok(r.s!.groups.mouth_corners! <= TOL.mouth_corners, `${label}: mouth corners NME ${r.s!.groups.mouth_corners}`);
    assert.ok(r.s!.angle_pupils_deg! <= TOL.angle_pupils_deg, `${label}: pupil line off by ${r.s!.angle_pupils_deg}`);
  };
  const straight = await run(0); ok(straight, 'straight'); assert.equal(straight.a.straightened, undefined, 'a level face is run once, with no retry');
  for (const deg of [-20, 30]) { const r = await run(deg); ok(r, `turned ${deg}`); assert.equal(r.a.straightened?.reason, 'tilted'); assert.equal(r.a.straightened?.runs, 2); assert.ok(Math.abs(r.a.straightened!.angle_deg + deg) <= 5, `turned back by about ${-deg}: ${r.a.straightened!.angle_deg}`); }
  const t60 = rotate(pic, 60), once = await findFaceOnce(t60.rgb, t60.w, t60.h); assert.equal(once.found, false, 'one run finds no face at 60 degrees');
  const r60 = await run(60); ok(r60, 'turned 60'); assert.equal(r60.a.straightened?.reason, 'not_found'); assert.ok(r60.a.straightened!.runs >= 2 && r60.a.straightened!.runs <= 6);
  const grey = { w: 160, h: 160, rgb: new Uint8Array(160 * 160 * 3).fill(128) }, none = await findFace(grey.rgb, grey.w, grey.h);
  assert.equal(none.found, false); assert.equal(none.straightened, undefined); assert.match(none.message!, /No face/);
});
