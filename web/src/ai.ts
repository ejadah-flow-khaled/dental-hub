import { srv } from './lib';
/**
 * Radiograph analysis. Nothing leaves the clinic: the trained model runs inside the clinic's own server, the rule engine runs here in the browser.
 * Two kinds of engine:
 *  1. A trained model (an ONNX file on the server, run there on the processor). The server lists every model it knows and says whether its file is installed.
 *     A model is added by one entry in server/models/manifest.json and one file. No code changes.
 *  2. A rule based detector written here. It only finds very dense (bright) material and says so.
 * Every result is a suggestion for a dentist to review. Nothing here writes to the patient record.
 */
export type Found = { kind: string; label: string; x: number; y: number; w: number; h: number; confidence: number; note?: string };
export type Engine = { key: string; name: string; version: string; kind: string; file?: string; input?: number; threshold?: number; output?: string; research_only?: boolean; installed?: boolean; classes?: { kind: string; label: string; reliability: 'high' | 'medium' | 'low' }[]; modalities: string[]; covers: string; not_covered: string; licence: string; source?: string; runs_on: string; accuracy_note: string; size?: number };

export const RULES: Engine = {
  key: 'dense-material-rules', name: 'Dense material detector (rules, not a trained AI model)', version: '1.0', kind: 'rule based', modalities: ['periapical', 'bitewing', 'panoramic', 'cephalometric'],
  covers: 'Very dense material: metal fillings, crowns, implants, posts, root fillings', not_covered: 'Caries, bone loss, lesions around roots, nerve canal, missing teeth. It cannot tell a filling from a crown or an implant.',
  licence: 'Own code', runs_on: 'browser', accuracy_note: 'Brightness rules only. Accuracy not measured. Confidence is never shown above 60%.',
};
/** Below this a finding is shown as low confidence. Between the two values it is medium. */
export const LOW = 0.5, HIGH = 0.75;
export const band = (c: number) => (c < LOW ? 'low' : c < HIGH ? 'medium' : 'high');

/**
 * Sends the picture on screen to the server for a trained model and returns the suggestions the server stored.
 * The picture is fitted into the square the model expects, with grey around it, and sent as plain RGB bytes. The server maps the boxes back.
 */
export async function runModel(e: Engine, src: HTMLCanvasElement, fileId: string, step: (s: string) => void): Promise<{ items: Found[]; ms: number }> {
  step('Preparing the picture');
  const S = e.input ?? 640, c = document.createElement('canvas'); c.width = c.height = S; const ctx = c.getContext('2d')!; ctx.fillStyle = 'rgb(114,114,114)'; ctx.fillRect(0, 0, S, S);
  const k = Math.min(S / src.width, S / src.height), dw = Math.round(src.width * k), dh = Math.round(src.height * k), ox = Math.floor((S - dw) / 2), oy = Math.floor((S - dh) / 2); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(src, ox, oy, dw, dh);
  const px = ctx.getImageData(0, 0, S, S).data, n = S * S, rgb = new Uint8Array(3 * n); for (let i = 0; i < n; i++) { rgb[i * 3] = px[i * 4]; rgb[i * 3 + 1] = px[i * 4 + 1]; rgb[i * 3 + 2] = px[i * 4 + 2]; }
  step('The server is analysing the picture');
  const r = await fetch(`/api/files/${fileId}/analyse?engine=${encodeURIComponent(e.key)}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-size': String(S), 'x-box': `${ox},${oy},${dw},${dh}` }, body: rgb });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(srv(d.message || 'The analysis failed'));
  return { items: d.items ?? [], ms: d.ms ?? 0 };
}

/** Finds very bright, compact areas. Honest limits: brightness is not a diagnosis, and overlapping teeth or thick bone can look bright too. */
export function runRules(src: HTMLCanvasElement): Found[] {
  const W = 384, H = Math.max(1, Math.round((src.height / src.width) * W)), c = document.createElement('canvas'); c.width = W; c.height = H; const ctx = c.getContext('2d')!; ctx.drawImage(src, 0, 0, W, H);
  const px = ctx.getImageData(0, 0, W, H).data, g = new Uint8Array(W * H), hist = new Uint32Array(256); for (let i = 0; i < W * H; i++) { g[i] = (px[i * 4] * 3 + px[i * 4 + 1] * 6 + px[i * 4 + 2]) / 10; hist[g[i]]++; }
  // threshold: the brightest 4 percent of the picture, and never below a clearly bright grey
  let acc = 0, th = 255; while (th > 0 && acc < W * H * 0.04) acc += hist[th--]; th = Math.max(th, 185);
  const seen = new Uint8Array(W * H), found: Found[] = [], stack: number[] = [];
  for (let i = 0; i < W * H; i++) { if (seen[i] || g[i] < th) continue; let x0 = W, y0 = H, x1 = 0, y1 = 0, area = 0, sum = 0; stack.push(i); seen[i] = 1;
    while (stack.length) { const p = stack.pop()!, x = p % W, y = (p / W) | 0; area++; sum += g[p]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [p - 1, p + 1, p - W, p + W]) if (q >= 0 && q < W * H && !seen[q] && g[q] >= th && Math.abs((q % W) - x) <= 1) { seen[q] = 1; stack.push(q); } }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, fill = area / (bw * bh); if (area < W * H * 0.0012 || area > W * H * 0.06 || fill < 0.35 || bw > W * 0.5 || x0 === 0 || y0 === 0 || x1 === W - 1 || y1 === H - 1) continue;
    // how much brighter than its surroundings: a ring of 6 pixels around the box
    let rs = 0, rn = 0; for (let y = Math.max(0, y0 - 6); y <= Math.min(H - 1, y1 + 6); y++) for (let x = Math.max(0, x0 - 6); x <= Math.min(W - 1, x1 + 6); x++) if (x < x0 || x > x1 || y < y0 || y > y1) { rs += g[y * W + x]; rn++; }
    const contrast = (sum / area - rs / Math.max(1, rn)) / 255; if (contrast < 0.12) continue;
    found.push({ kind: 'dense_material', label: 'Dense material (filling, crown, implant or root filling)', x: x0 / W, y: y0 / H, w: bw / W, h: bh / H, confidence: Math.round(Math.min(0.6, 0.2 + contrast * 1.2 + fill * 0.15) * 1000) / 1000, note: 'Found by brightness only' }); }
  return found.sort((a, b) => b.confidence - a.confidence).slice(0, 25);
}
