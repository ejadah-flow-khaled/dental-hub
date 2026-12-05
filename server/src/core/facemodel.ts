/**
 * Face and smile landmarks, found by a small face model that runs here on the server, on the processor.
 * Nothing leaves the clinic: the model files come inside the npm package @vladmandic/face-api and are read from disk.
 * The package carries its own copy of TensorFlow.js; it is loaded with its plain JavaScript maths, so no native download is needed.
 * What comes back is a suggestion for the dentist to check and move, never a diagnosis.
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { rotate } from './faceimage';
import { rotatePoint } from './facescore';

export const FACE_MODEL = {
  key: 'face-api-tiny-68',
  name: 'face-api: tiny face detector with 68 point face landmarks',
  package: '@vladmandic/face-api',
  licence: 'MIT (code and the weights inside the package). TensorFlow.js inside the package: Apache 2.0',
  source: 'https://github.com/vladmandic/face-api',
  runs_on: 'server, processor only',
};
export type Pt = { x: number; y: number };
export type FaceAnswer = {
  found: boolean; message?: string; confidence?: number; face?: { x: number; y: number; w: number; h: number };
  points?: Record<'pupil_left' | 'pupil_right' | 'mouth_left' | 'mouth_right' | 'between_eyes' | 'nose_tip' | 'upper_lip' | 'chin', Pt>;
  upper_lip_line?: Pt[]; lower_lip_line?: Pt[]; ms: number;
  /** Set when the photo had to be turned and the model run again: by how many degrees (clockwise on screen), why, and how many runs it took. */
  straightened?: { angle_deg: number; reason: 'tilted' | 'not_found'; runs: number };
};

/** Where the package sits, or null when it is not installed. Setting DH_FACE_MODEL=off switches the face model off on this server. */
export function facePackageDir(): string | null { if (process.env.DH_FACE_MODEL === 'off') return null; try { return dirname(require.resolve('@vladmandic/face-api/package.json')); } catch { return null; } }
export function faceModelVersion(): string | null { const d = facePackageDir(); if (!d) return null; try { return String(JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).version); } catch { return null; } }

let ready: Promise<any> | null = null;
/** Loads the library and the two sets of weights once; later calls get the same loaded model. */
export function loadFaceModel(): Promise<any> {
  if (ready) return ready;
  ready = (async () => {
    const dir = facePackageDir(); if (!dir) throw new Error('FACE_MODEL_MISSING');
    // The package's self contained build is written for a browser. It is run here with the Node only names hidden,
    // so it uses its own plain JavaScript maths instead of asking for a native add on that this server does not have.
    const src = readFileSync(join(dir, 'dist', 'face-api.js'), 'utf8');
    const faceapi = new Function('process', 'window', 'document', 'navigator', `${src}\nreturn faceapi;`)(undefined, undefined, undefined, undefined);
    const tf = faceapi.tf, enc = new TextEncoder();
    const never = () => { throw new Error('Not available on the server'); };
    tf.env().setPlatform('server', {
      fetch: () => Promise.reject(new Error('The face model does not use the network')), now: () => performance.now(),
      encode: (s: string) => enc.encode(s), decode: (b: Uint8Array, e: string) => new TextDecoder(e).decode(b),
      setTimeoutCustom: (f: () => void, ms: number) => setTimeout(f, ms),
      isTypedArray: (a: unknown) => a instanceof Float32Array || a instanceof Int32Array || a instanceof Uint8Array || a instanceof Uint8ClampedArray,
    });
    class Absent {}
    faceapi.env.setEnv({ Canvas: Absent, CanvasRenderingContext2D: Absent, Image: Absent, ImageData: Absent, Video: Absent, createCanvasElement: never, createImageElement: never, createVideoElement: never, fetch: never, readFile: never });
    const weights = (name: string) => {
      const man = JSON.parse(readFileSync(join(dir, 'model', `${name}-weights_manifest.json`), 'utf8')) as { paths: string[]; weights: any[] }[];
      const buf = Buffer.concat(man.flatMap((g) => g.paths.map((p) => readFileSync(join(dir, 'model', p)))));
      return tf.io.decodeWeights(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), man.flatMap((g) => g.weights));
    };
    await tf.setBackend('cpu'); await tf.ready();
    await faceapi.nets.tinyFaceDetector.loadFromWeightMap(weights('tiny_face_detector_model'));
    await faceapi.nets.faceLandmark68Net.loadFromWeightMap(weights('face_landmark_68_model'));
    return faceapi;
  })();
  ready.catch(() => { ready = null; });
  return ready;
}

export const NO_FACE = 'No face was found in this picture. Use a front photo with the whole face in view, or place the points by hand.';

/**
 * Finds one face in a picture given as plain RGB bytes (w * h * 3) and gives the points the smile design tool needs.
 * Every point is a fraction of the picture: x from the left edge, y from the top edge. "Left" and "right" mean the sides of the picture.
 */
export async function findFaceOnce(rgb: Uint8Array, w: number, h: number): Promise<FaceAnswer> {
  const faceapi = await loadFaceModel(), tf = faceapi.tf, t0 = Date.now();
  const input = tf.tensor3d(rgb, [h, w, 3], 'int32');
  let r: any;
  try { r = await faceapi.detectSingleFace(input, new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 })).withFaceLandmarks(); } finally { input.dispose(); }
  if (!r) return { found: false, message: NO_FACE, ms: Date.now() - t0 };
  const p: Pt[] = r.landmarks.positions, b = r.detection.box;
  const f = (q: Pt): Pt => ({ x: Math.round(Math.min(1, Math.max(0, q.x / w)) * 10000) / 10000, y: Math.round(Math.min(1, Math.max(0, q.y / h)) * 10000) / 10000 });
  const mean = (from: number, to: number): Pt => { let x = 0, y = 0; for (let i = from; i <= to; i++) { x += p[i].x; y += p[i].y; } const n = to - from + 1; return { x: x / n, y: y / n }; };
  // The 68 points follow the usual order: 36 to 41 and 42 to 47 go round the two eyes, 27 is the nose bridge between the eyes,
  // 30 the nose tip, 48 and 54 the mouth corners, 51 the middle of the upper lip, 8 the chin, 60 to 67 the inner edge of the lips.
  const side = <T extends Pt>(a: T, c: T): [T, T] => (a.x <= c.x ? [a, c] : [c, a]);
  const [pl, pr] = side(mean(36, 41), mean(42, 47)), [ml, mr] = side(p[48], p[54]);
  const line = (ids: number[]) => { const l = ids.map((i) => p[i]); if (l[0].x > l[l.length - 1].x) l.reverse(); return l.map(f); };
  return {
    found: true, confidence: Math.round(Number(r.detection.score) * 1000) / 1000,
    face: { ...f({ x: b.x, y: b.y }), w: Math.round(Math.min(1, b.width / w) * 10000) / 10000, h: Math.round(Math.min(1, b.height / h) * 10000) / 10000 },
    points: { pupil_left: f(pl), pupil_right: f(pr), mouth_left: f(ml), mouth_right: f(mr), between_eyes: f(p[27]), nose_tip: f(p[30]), upper_lip: f(p[51]), chin: f(p[8]) },
    upper_lip_line: line([60, 61, 62, 63, 64]), lower_lip_line: line([60, 67, 66, 65, 64]), ms: Date.now() - t0,
  };
}

/** Above this tilt of the line between the pupils the photo is straightened and the model run again (docs/SMILE-LANDMARKS.md). */
export const STRAIGHTEN_ABOVE_DEG = 15;
/** Turns tried, in this order, when no face is found on the photo as it is. */
export const TRIAL_TURNS_DEG = [15, -15, 30, -30];
const r1 = (v: number) => Math.round(v * 10) / 10, cl = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;

/** Tilt of the line between the pupils of an answer, in degrees, in pixels of a w by h picture (positive: the right pupil is lower). */
export function pupilTilt(a: FaceAnswer, w: number, h: number): number | null {
  const L = a.points?.pupil_left, R = a.points?.pupil_right; if (!L || !R) return null;
  return (Math.atan2((R.y - L.y) * h, (R.x - L.x) * w) * 180) / Math.PI;
}

/** An answer found on a copy turned by deg degrees, moved back onto the photo as it is. */
export function turnBack(a: FaceAnswer, deg: number, w: number, h: number): FaceAnswer {
  const back = (q: Pt): Pt => { const [x, y] = rotatePoint([q.x * w, q.y * h], -deg, w, h); return { x: cl(x / w), y: cl(y / h) }; };
  const pts = a.points ? (Object.fromEntries(Object.entries(a.points).map(([k, v]) => [k, back(v)])) as FaceAnswer['points']) : undefined;
  const line = (l?: Pt[]) => { if (!l) return l; const m = l.map(back); if (m.length > 1 && m[0].x > m[m.length - 1].x) m.reverse(); return m; };
  let face = a.face;
  if (face) { const c = [[face.x, face.y], [face.x + face.w, face.y], [face.x, face.y + face.h], [face.x + face.w, face.y + face.h]].map(([x, y]) => back({ x, y })), xs = c.map((q) => q.x), ys = c.map((q) => q.y);
    face = { x: Math.min(...xs), y: Math.min(...ys), w: cl(Math.max(...xs) - Math.min(...xs)), h: cl(Math.max(...ys) - Math.min(...ys)) }; }
  return { ...a, points: pts, face, upper_lip_line: line(a.upper_lip_line), lower_lip_line: line(a.lower_lip_line) };
}

/**
 * What the smile design tool uses. Runs the model on the photo; when the head is tilted more than 15 degrees it turns the photo so
 * the pupils are level, runs the model again and moves the points back onto the photo as it is. When no face is found at all it tries
 * the photo turned 15 and 30 degrees each way. The answer says when a straightened retry was used. Measured in docs/SMILE-LANDMARKS.md.
 */
export async function findFace(rgb: Uint8Array, w: number, h: number): Promise<FaceAnswer> {
  const t0 = Date.now(), pic = { w, h, rgb }; let runs = 1;
  const first = await findFaceOnce(rgb, w, h);
  const onTurned = async (deg: number) => { runs++; const t = rotate(pic, deg), a = await findFaceOnce(t.rgb, w, h); return a.found ? turnBack(a, deg, w, h) : null; };
  let best: FaceAnswer = first, reason: 'tilted' | 'not_found' | null = null, angle = 0;
  if (!first.found) {
    for (const deg of TRIAL_TURNS_DEG) { const a = await onTurned(deg); if (a) { best = a; reason = 'not_found'; angle = deg; break; } }
  }
  // straighten by the measured tilt (also after a trial turn found the face, when what is left of the tilt is still large)
  const tilt = best.found ? pupilTilt(best, w, h) : null;
  if (tilt !== null && Math.abs(tilt) > STRAIGHTEN_ABOVE_DEG) { const a = await onTurned(-tilt); if (a) { best = a; reason = reason ?? 'tilted'; angle = -tilt; } }
  if (!reason) return first;
  return { ...best, straightened: { angle_deg: r1(angle), reason, runs }, ms: Date.now() - t0 };
}
