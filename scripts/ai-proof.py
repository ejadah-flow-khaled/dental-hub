#!/usr/bin/env python3
"""Offline check of an installed AI engine: runs it on one picture and writes a marked PNG and a JSON list.
It uses the same rules as the server (server/src/modules/ai.controller.ts): fit the picture into the model's square with grey around it,
read either answer shape, keep boxes above the engine's threshold, drop same class boxes that overlap a stronger one by more than 70%.

Usage:  python3 scripts/ai-proof.py [engine key] [picture]
Default picture: server/sample-media/panoramic/pano-11.jpg, a real panoramic radiograph from Khurshid et al., "Annotated OPG Dataset", Mendeley Data 2025 (licence: see SOURCES.md).
Needs: pip install onnxruntime pillow numpy.   The output is a list of suggestions from a research model. It is not a diagnosis."""
import json, os, sys, time
import numpy as np, onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); MODELS = os.path.join(ROOT, 'server', 'models')
engines = json.load(open(os.path.join(MODELS, 'manifest.json')))['engines']; installed = [e for e in engines if os.path.exists(os.path.join(MODELS, e['file']))]
key = sys.argv[1] if len(sys.argv) > 1 else (installed[0]['key'] if installed else None)
e = next((x for x in engines if x['key'] == key), None)
if not e or e not in installed: sys.exit(f"Engine {key!r} is not installed. Installed: {[x['key'] for x in installed] or 'none'}. Run: node scripts/fetch-models.mjs")
picture = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'server', 'sample-media', 'panoramic', 'pano-11.jpg')
LOW, HIGH = 0.5, 0.75   # the same confidence bands as the screen

def iou(a, b):
    i = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1])); return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i + 1e-9)
def decode(o, threshold):
    o = o[0] if o.ndim == 3 else o; a, b = o.shape
    if b == 6 and a != 6: return sorted([(float(r[4]), int(round(r[5])), [float(v) for v in r[:4]]) for r in o if r[4] >= threshold], key=lambda t: -t[0])
    cls = o[4:].argmax(0); p = o[4:].max(0); keep = []
    for i in np.argsort(-p):
        if p[i] < threshold: break
        cx, cy, w, h = o[0, i], o[1, i], o[2, i], o[3, i]; box = [float(cx - w / 2), float(cy - h / 2), float(cx + w / 2), float(cy + h / 2)]
        if all(not (k[1] == int(cls[i]) and iou(k[2], box) > 0.7) for k in keep): keep.append((float(p[i]), int(cls[i]), box))
    return keep

im = Image.open(picture).convert('RGB'); W, H = im.size; S = int(e.get('input', 640)); threshold = float(e.get('threshold', 0.25))
k = min(S / W, S / H); dw, dh = round(W * k), round(H * k); ox, oy = (S - dw) // 2, (S - dh) // 2
sq = Image.new('RGB', (S, S), (114, 114, 114)); sq.paste(im.resize((dw, dh), Image.BILINEAR), (ox, oy))
x = (np.asarray(sq, dtype=np.float32) / 255).transpose(2, 0, 1)[None]
s = ort.InferenceSession(os.path.join(MODELS, e['file']), providers=['CPUExecutionProvider']); t0 = time.time(); out = s.run(None, {s.get_inputs()[0].name: x})[0]; ms = round((time.time() - t0) * 1000)
found = []
for p, c, (x1, y1, x2, y2) in decode(out, threshold):
    if c >= len(e['classes']): continue
    fx, fy = max(0, (x1 - ox) / dw), max(0, (y1 - oy) / dh); fw, fh = min(1 - fx, (x2 - x1) / dw), min(1 - fy, (y2 - y1) / dh)
    if fw > 0 and fh > 0: found.append({'label': e['classes'][c]['label'], 'kind': e['classes'][c]['kind'], 'confidence': round(p, 3), 'band': 'low' if p < LOW else 'medium' if p < HIGH else 'high', 'x': round(fx, 4), 'y': round(fy, 4), 'w': round(fw, 4), 'h': round(fh, 4)})
found.sort(key=lambda f: (f['y'], f['x']))

# ---------- the marked picture
scale = max(1.0, 1600 / W); im2 = im.resize((round(W * scale), round(H * scale)), Image.LANCZOS); W2, H2 = im2.size
def font(sz):
    for f in ('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf', '/System/Library/Fonts/Helvetica.ttc'):
        if os.path.exists(f): return ImageFont.truetype(f, sz)
    return ImageFont.load_default()
F, FS = font(max(15, W2 // 85)), font(max(14, W2 // 100)); COL = {'high': (52, 211, 153), 'medium': (255, 209, 102), 'low': (255, 138, 122)}
row = FS.size + 10; legend_h = 54 + row * ((len(found) + 1) // 2) + 46; canvas = Image.new('RGB', (W2, H2 + legend_h), (11, 14, 17)); canvas.paste(im2, (0, 0)); d = ImageDraw.Draw(canvas)
def dashed(box, col, width):
    x1, y1, x2, y2 = box; step = 14
    for a in range(int(x1), int(x2), step * 2): d.line([(a, y1), (min(a + step, x2), y1)], fill=col, width=width); d.line([(a, y2), (min(a + step, x2), y2)], fill=col, width=width)
    for a in range(int(y1), int(y2), step * 2): d.line([(x1, a), (x1, min(a + step, y2))], fill=col, width=width); d.line([(x2, a), (x2, min(a + step, y2))], fill=col, width=width)
for i, f in enumerate(found):
    box = [f['x'] * W2, f['y'] * H2, (f['x'] + f['w']) * W2, (f['y'] + f['h']) * H2]; col = COL[f['band']]
    dashed(box, col, 3) if f['band'] == 'low' else d.rectangle(box, outline=col, width=3)
    r = F.size * 0.75; cx, cy = box[0], box[1]; d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col); n = str(i + 1); tw = d.textlength(n, font=F); d.text((cx - tw / 2, cy - F.size * 0.58), n, fill=(11, 14, 17), font=F)
y = H2 + 12; d.text((16, y), f"{e['name']}   threshold {threshold:.2f}   {len(found)} suggestions   {ms} ms on the processor", fill=(230, 234, 238), font=F); y += 40
for i, f in enumerate(found):
    cx = 16 + (W2 // 2) * (i % 2); cy = y + row * (i // 2); d.text((cx, cy), f"{i + 1}. {f['label']}   {round(f['confidence'] * 100)}%   {f['band']} confidence", fill=COL[f['band']], font=FS)
d.text((16, H2 + legend_h - 34), "Suggestions from a research model, not a diagnosis. A dentist must review every box. Solid line: medium or high confidence. Dashed line: low confidence.", fill=(255, 224, 138), font=FS)
name = f"proof-{e['key']}-{os.path.splitext(os.path.basename(picture))[0]}"; out_dir = os.path.join(ROOT, 'docs', 'screenshots', 'ai'); os.makedirs(out_dir, exist_ok=True)
canvas.save(os.path.join(out_dir, name + '.png'), optimize=True)
classes = {}
for f in found: classes[f['label']] = classes.get(f['label'], 0) + 1
json.dump({'engine': e['key'], 'engine_name': e['name'], 'source': e.get('source'), 'licence': e.get('licence'), 'picture': os.path.relpath(picture, ROOT), 'threshold': threshold, 'input': S, 'milliseconds': ms, 'count': len(found), 'classes': classes,
           'low_confidence': sum(f['band'] == 'low' for f in found), 'findings': found, 'note': 'Suggestions from a research model, not a diagnosis.'}, open(os.path.join(out_dir, name + '.json'), 'w'), indent=1)
print(f"{name}.png: {len(found)} suggestions in {ms} ms; classes {classes}; confidence {min([f['confidence'] for f in found] or [0]):.2f} to {max([f['confidence'] for f in found] or [0]):.2f}; low confidence {sum(f['band'] == 'low' for f in found)}")
