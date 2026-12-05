import { srv } from './lib';
/** Face and smile landmarks for the smile design tool. The photo goes to our own server only, as plain RGB bytes, and is not stored. */
export type FaceModel = { key: string; name: string; version: string | null; licence: string; source: string; runs_on: string };
export type FaceInfo = { installed: boolean; max_side: number; model: FaceModel };
type Pt = { x: number; y: number };
export type FacePlaced = { found: boolean; message?: string; confidence?: number; ms: number; model: FaceModel;
  /** set when the server turned the photo and ran the model again (head tilted more than 15 degrees, or no face found at first) */
  straightened?: { angle_deg: number; reason: 'tilted' | 'not_found'; runs: number };
  /** the same points in pixels of the full size photo, ready for the drawing tool */
  px?: { p1: number[]; p2: number[]; c1: number[]; c2: number[]; mid: number[][]; upper: number[][]; lower: number[][] } };

const read = async (r: Response) => { const text = await r.text(); let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { /* plain text */ } if (!r.ok) throw new Error(srv(data?.message ? String(data.message) : `Error ${r.status}`)); return data; };

export const faceInfo = async (): Promise<FaceInfo> => read(await fetch('/api/ai/face-landmarks', { credentials: 'same-origin' }));

/** Scales the photo so the long side is at most 640 pixels, sends it, and gives the points back in pixels of the full size photo. */
export async function findFaceLandmarks(im: HTMLImageElement, maxSide = 640): Promise<FacePlaced> {
  const W = im.naturalWidth, H = im.naturalHeight, k = Math.min(1, maxSide / Math.max(W, H)), w = Math.min(maxSide, Math.max(32, Math.round(W * k))), h = Math.min(maxSide, Math.max(32, Math.round(H * k)));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(im, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data, n = w * h, rgb = new Uint8Array(3 * n); for (let i = 0; i < n; i++) { rgb[i * 3] = px[i * 4]; rgb[i * 3 + 1] = px[i * 4 + 1]; rgb[i * 3 + 2] = px[i * 4 + 2]; }
  const a = await read(await fetch('/api/ai/face-landmarks', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-width': String(w), 'x-height': String(h) }, body: rgb }));
  if (!a.found) return a;
  const at = (p: Pt) => [Math.round(p.x * W), Math.round(p.y * H)], P = a.points;
  return { ...a, px: { p1: at(P.pupil_left), p2: at(P.pupil_right), c1: at(P.mouth_left), c2: at(P.mouth_right), mid: [P.between_eyes, P.nose_tip, P.upper_lip, P.chin].map(at), upper: a.upper_lip_line.map(at), lower: a.lower_lip_line.map(at) } };
}
