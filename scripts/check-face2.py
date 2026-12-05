"""Browser check of the hand tools and the accuracy marking page of the smile design studio (docs/SMILE-LANDMARKS.md).
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data. Run with a language: en (default) or ar.
On the sample portrait (NASA, public domain, not a patient) it finds the face points, drags a pupil (the magnified view shows),
moves it down with the arrow keys until the head tilt warning shows, resets to the model points (the warning goes), then opens
"Mark reference points for accuracy", marks all twelve points, exports the reference file and checks what is in it.
Last it uploads a copy of the portrait tilted 25 degrees to the same sample study and checks that the screen says a straightened retry was used.
Screenshots go to DH_OUT (default /tmp/face2-shots). Ends with an error if a step fails, a text has no Arabic, or the browser logged an error."""
import os, sys, json
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/face2-shots")
os.makedirs(OUT, exist_ok=True); errors, fails = [], []
def check(ok, what):
    print(("OK   " if ok else "FAIL ") + what)
    if not ok: fails.append(what)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)  # 401 is the session check before login
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def js(path, method="GET", body=None):
        return pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); }", [path, method, body])
    st = js("/api/r/studies?pageSize=5&q=Sample portrait")["rows"][0]; pid = st["patient_id"]
    f = next(x for x in js(f"/api/patients/{pid}/pictures") if "portrait" in (x.get("name") or x.get("filename") or "").lower() or x.get("study_id") == st["id"])
    title = f"face2 check {os.getpid()}"; js("/api/r/designs", "POST", {"patient_id": pid, "kind": "smile", "title": title, "file_id": f["id"], "data": {}})
    pg.goto(BASE + "/design"); pg.wait_for_selector("table tbody tr"); pg.click(f"table tbody tr:has-text('{title}')"); pg.wait_for_selector(".studio"); pg.wait_for_timeout(1200)
    pg.click(".studioside button.primary >> nth=0"); pg.wait_for_selector(".studioside [role=status]", timeout=30000); pg.wait_for_timeout(500)
    check(pg.locator(".studioside [role=alert]").count() == 0, "no warning on the straight sample portrait")
    # where a picture pixel is on screen
    def screen(x, y):
        return pg.evaluate("([x, y]) => { const c = document.querySelector('.studio .studiocanvas canvas'), r = c.getBoundingClientRect(); return [r.left + x * r.width / c.width, r.top + y * r.height / c.height]; }", [x, y])
    # the model's pupil on the right of the picture is near (245, 103) of the 512 by 512 portrait (see server/src/test/face.test.ts)
    sx, sy = screen(245, 103); pg.mouse.move(sx, sy); pg.mouse.down(); pg.mouse.move(sx + 3, sy + 2, steps=4); pg.wait_for_timeout(200)
    check(pg.locator("canvas[data-loupe]").count() == 1, "the magnified view shows while a point is dragged")
    pg.screenshot(path=f"{OUT}/smile-drag-loupe-{LANG}.png"); pg.mouse.up(); pg.wait_for_timeout(200)
    check(pg.locator("canvas[data-loupe]").count() == 0, "the magnified view goes when the point is let go")
    pg.focus(".studio .studiocanvas canvas")
    for _ in range(4): pg.keyboard.press("Shift+ArrowDown")
    pg.wait_for_timeout(300)
    alert = pg.locator(".studioside [role=alert]")
    check(alert.count() == 1, "the head tilt warning shows after the pupil is moved 40 pixels down with the arrow keys")
    if alert.count(): print("warning:", alert.inner_text())
    pg.screenshot(path=f"{OUT}/smile-tilt-warning-{LANG}.png")
    reset = pg.locator(".studioside button:has-text('%s')" % ("رجع لنقط الموديل" if LANG == "ar" else "Reset to the model points"))
    check(reset.count() == 1, "a button resets to the model points"); reset.click(); pg.wait_for_timeout(300)
    check(pg.locator(".studioside [role=alert]").count() == 0, "after the reset the warning is gone")
    # the marking page
    pg.click(".studioside button:has-text('%s')" % ("حدد نقط مرجعية لقياس الدقة" if LANG == "ar" else "Mark reference points for accuracy")); pg.wait_for_selector(".studio[style*='z-index: 60'] .studiocanvas canvas")
    def mscreen(x, y):
        return pg.evaluate("([x, y]) => { const c = document.querySelector(\".studio[style*='z-index: 60'] .studiocanvas canvas\"), r = c.getBoundingClientRect(); return [r.left + x * r.width / c.width, r.top + y * r.height / c.height]; }", [x, y])
    marks = [(202, 101), (245, 103), (223, 102), (223, 127), (222, 138), (221, 179), (203, 140), (244, 140), (206, 140), (222, 141), (241, 140), (222, 148)]
    for i, (x, y) in enumerate(marks):
        mx, my = mscreen(x, y); pg.mouse.move(mx, my); pg.wait_for_timeout(80); pg.mouse.down(); pg.mouse.up(); pg.wait_for_timeout(150)
        if i == 0: check(pg.locator("canvas[data-loupe]").count() == 1, "the magnified view follows the pointer on the marking page")
    pg.locator(".studio[style*='z-index: 60'] .studiocanvas canvas").focus(); pg.keyboard.press("ArrowRight"); pg.keyboard.press("ArrowRight")
    pg.screenshot(path=f"{OUT}/smile-mark-page-{LANG}.png")
    with pg.expect_download() as d:
        pg.click(".studio[style*='z-index: 60'] .studiobar button.primary")
    ref = json.load(open(d.value.path())); print("exported:", json.dumps(ref)[:400])
    check(set(ref["points"]) == {"pupil_left", "pupil_right", "between_eyes", "nose_tip", "upper_lip", "chin", "mouth_left", "mouth_right"}, "the exported file holds all eight points")
    check(abs(ref["points"]["pupil_left"][0] - 202) <= 2 and abs(ref["points"]["pupil_left"][1] - 101) <= 2, "points are in pixels of the full photo")
    check(abs(ref.get("lower_lip_line", [[0, 0]] * 3)[1][0] - 224) <= 2, "the arrow keys moved the last point by two pixels")
    check(len(ref.get("upper_lip_line", [])) == 3 and len(ref.get("lower_lip_line", [])) == 3 and ref["condition"] == "plain smile" and ref["picture"]["width"] == 512, "lip lines, condition and picture size are in the file")
    pg.click(".studio[style*='z-index: 60'] .studiobar button:not(.primary) >> nth=-1"); pg.wait_for_timeout(200)  # close the marking page
    pg.click(".studio .studiobar button >> nth=-1"); pg.wait_for_timeout(400)  # close the studio
    # a tilted copy of the portrait (turned 25 degrees in the browser, uploaded to the same sample study): the app straightens it and says so
    fid = pg.evaluate("""async ([src, sid]) => { const im = new Image(); im.src = src; await im.decode(); const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const x = c.getContext('2d'); x.fillStyle = '#808080'; x.fillRect(0, 0, c.width, c.height); x.translate(c.width / 2, c.height / 2); x.rotate(25 * Math.PI / 180); x.drawImage(im, -c.width / 2, -c.height / 2);
      const b = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92)); const r = await fetch(`/api/studies/${sid}/files`, { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-file-name': 'tilted-portrait-check.jpg' }, body: b }); return (await r.json()).id; }""", [f"/api/files/{f['id']}", st["id"]])
    title2 = f"face2 tilted {os.getpid()}"; js("/api/r/designs", "POST", {"patient_id": pid, "kind": "smile", "title": title2, "file_id": fid, "data": {}})
    pg.goto(BASE + "/design"); pg.wait_for_selector("table tbody tr"); pg.click(f"table tbody tr:has-text('{title2}')"); pg.wait_for_selector(".studio"); pg.wait_for_timeout(1200)
    pg.click(".studioside button.primary >> nth=0"); pg.wait_for_selector(".studioside [role=status]", timeout=60000); pg.wait_for_timeout(500)
    chip = pg.locator(".studioside [data-straightened]")
    check(chip.count() == 1 and chip.get_attribute("data-straightened") in ("tilted", "not_found"), "on the photo tilted 25 degrees the screen says a straightened retry was used")
    if chip.count(): print("retry note:", chip.inner_text())
    check(pg.locator(".studioside [role=alert]").count() == 0, "no tilt warning once the photo was straightened")
    pg.screenshot(path=f"{OUT}/smile-straightened-{LANG}.png")
    if LANG == "ar":
        missing = pg.evaluate("[...(globalThis.__missingArabic || [])]"); print("texts without Arabic:", missing or "none"); check(not missing, "every text on these screens has Arabic")
    b.close()
print("browser errors:", errors or "none"); sys.exit(1 if errors or fails else 0)
