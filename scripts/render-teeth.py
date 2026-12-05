"""Draws the tooth pictures used by the tooth chart and gum chart from the BodyParts3D 3D atlas (CC BY 4.0). See SOURCES.md.
Usage: python3 scripts/render-teeth.py <folder that holds three/, teeth-lod0.glb, teeth-lod1.glb, manifest.json and render-teeth.html>"""
import base64, json, sys, subprocess, time, os
from playwright.sync_api import sync_playwright
src, root = sys.argv[1], os.path.join(os.path.dirname(__file__), '..')
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8765', '--bind', '127.0.0.1'], cwd=src, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
        page = b.new_page(); page.on('console', lambda m: print('page:', m.text[:200]) if m.type == 'error' else None); page.on('pageerror', lambda e: print('page error:', str(e)[:300]))
        page.goto('http://127.0.0.1:8765/render-teeth.html'); page.wait_for_function('window.run'); r = page.evaluate('window.run()'); b.close()
finally:
    srv.terminate()
out = os.path.join(root, 'web', 'public', 'teeth'); os.makedirs(out, exist_ok=True)
for k, v in r['out'].items(): open(os.path.join(out, f'{k}.png'), 'wb').write(base64.b64decode(v.split(',')[1]))
json.dump(r['meta'], open(os.path.join(out, 'meta.json'), 'w'))   # copy these numbers into TOOTH_META in web/src/pages/ToothChart.tsx when the pictures are rendered again
open(os.path.join(root, 'server', 'sample-media', '3d', 'teeth-atlas.stl'), 'wb').write(base64.b64decode(r['stl']))
print(r['count'], 'teeth,', len(r['out']), 'pictures, STL', len(base64.b64decode(r['stl'])) // 1024, 'KB')
