"""Browser check of CBCT segmentation: opens the phantom CBCT in the slice viewer, runs the density rules on the server, looks at the coloured overlays,
opens the 3D surfaces, switches one structure off, runs again with levels set by hand, and reloads the page to see that the last run is still shown.
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data INCLUDING the phantom CBCT (it is in the media zip).
Run with a language: en (default) or ar. Screenshots go to DH_OUT (default /tmp/seg-shots). Ends with an error if a step or a browser error happened."""
import os, sys
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/seg-shots")
os.makedirs(OUT, exist_ok=True); errors, steps = [], []
def ok(name, detail=""): steps.append(name); print(f"ok   {name}{': ' + detail if detail else ''}")
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]); pg = b.new_page(viewport={"width": 1500, "height": 950})
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)   # 401 is the session check before login
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    js = lambda path: pg.evaluate("async (p) => (await fetch(p)).json()", path)
    rows = [r for r in js("/api/r/studies?pageSize=100&f_kind=cbct&q=phantom")["rows"] if "phantom" in (r.get("title") or "").lower()]
    if not rows: print("The phantom CBCT is not in this database. Unzip the media zip and seed again."); sys.exit(2)
    st = rows[0]
    def open_viewer():
        pg.goto(f"{BASE}/patients/{st['patient_id']}"); pg.wait_for_selector("[role=tablist]"); pg.click("[role=tablist] button >> nth=5"); pg.wait_for_selector(".studies .study")
        pg.click(".studies .study:has-text('phantom')"); pg.wait_for_selector(".viewer .vside"); pg.click(".vside button >> nth=0"); pg.wait_for_selector("canvas[data-view=axial]", timeout=60000); pg.click("[data-seg=toggle]"); pg.wait_for_selector("[data-seg=panel]")
    def snap(name): pg.wait_for_timeout(500); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png")
    def wait_new_result(old):
        # asks the server every half second until a job newer than `old` is done and its result is the one shown
        for _ in range(240):
            s = js(f"/api/studies/{st['id']}/segmentation"); j = s.get("job")
            if j and j["id"] != old and j["state"] == "failed": raise AssertionError(f"the job failed: {j['error']}")
            if j and j["id"] != old and j["state"] == "done" and s.get("result") and s["result"]["job_id"] == j["id"]: return s["result"]
            pg.wait_for_timeout(500)
        raise AssertionError("the job did not finish in two minutes")
    open_viewer(); ok("the CBCT opens as slices and the segmentation panel opens")
    pg.wait_for_selector("[data-seg=run]"); snap("seg-1-before"); before = (js(f"/api/studies/{st['id']}/segmentation").get("job") or {}).get("id"); pg.click("[data-seg=run]")
    wait_new_result(before)
    pg.wait_for_selector("[data-seg=result]", timeout=30000); pg.wait_for_timeout(1500)
    res = js(f"/api/studies/{st['id']}/segmentation")["result"]; ok("the density rules ran on the server", f"{[(s['key'], s['bodies'], s['volume_mm3']) for s in res['structures']]}, levels {res['levels']}, {res['seconds']} s")
    # the overlay really paints: the axial canvas has coloured (not grey) pixels at the middle slice
    coloured = pg.evaluate("""() => { const c = document.querySelector('canvas[data-view=axial]'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.max(Math.abs(d[i] - d[i + 1]), Math.abs(d[i + 1] - d[i + 2]), Math.abs(d[i] - d[i + 2])) > 10) n++; return n; }""")
    assert coloured > 200, f"no coloured overlay on the axial view ({coloured})"; snap("seg-2-overlay"); ok("coloured overlays on the slices", f"{coloured} coloured pixels on the axial view")
    assert pg.locator("[data-seg=note]").inner_text().strip(), "the honesty note is missing"; assert pg.locator("[data-seg=trained-missing]").count() >= 1 or pg.locator("[data-seg=panel] select").count() == 1
    pg.locator("[data-seg=result] input[type=checkbox]").first.uncheck(); pg.wait_for_timeout(300); less = pg.evaluate("""() => { const c = document.querySelector('canvas[data-view=axial]'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (Math.max(Math.abs(d[i] - d[i + 1]), Math.abs(d[i + 1] - d[i + 2]), Math.abs(d[i] - d[i + 2])) > 10) n++; return n; }""")
    assert less < coloured, "switching bone off did not change the overlay"; snap("seg-3-bone-off"); pg.locator("[data-seg=result] input[type=checkbox]").first.check(); ok("a structure can be switched off", f"{coloured} to {less} coloured pixels")
    pg.click("[data-seg=open3d]"); pg.wait_for_selector("[data-layer='1']", timeout=60000); pg.wait_for_function("() => /\\d/.test(document.querySelectorAll('.vcaption')[document.querySelectorAll('.vcaption').length - 1].innerText.split('\\n').pop())", timeout=60000); pg.wait_for_timeout(1500); snap("seg-4-surfaces")
    info = pg.locator(".viewer >> nth=-1").locator(".vcaption").inner_text().replace("\n", " | "); pg.click("[data-layer='0']"); pg.wait_for_timeout(700); snap("seg-5-surfaces-teeth-only"); ok("the 3D surfaces open, one colour per structure, and bone can be hidden", info)
    pg.locator(".viewer >> nth=-1").locator(".vbar button").last.click(); pg.wait_for_timeout(300)
    pg.fill("[data-seg=bone]", "1000"); pg.fill("[data-seg=dense]", "2300"); last = js(f"/api/studies/{st['id']}/segmentation")["job"]["id"]; pg.click("[data-seg=rerun]"); res2 = wait_new_result(last); pg.wait_for_timeout(1500)
    assert res2["levels_auto"] is False and res2["levels"]["bone"] == 1000 and res2["levels"]["dense"] == 2300; snap("seg-6-own-levels"); ok("run again with levels set by hand", f"levels {res2['levels']}")
    open_viewer(); pg.wait_for_selector("[data-seg=result]", timeout=30000); pg.wait_for_timeout(600); snap("seg-7-after-reload"); ok("after a reload the last result is still shown")
    if LANG == "ar":
        missing = pg.evaluate("[...(globalThis.__missingArabic || [])]"); print("texts without Arabic:", missing or "none")
        if missing: errors.append(f"texts without Arabic: {missing}")
    b.close()
print(f"{len(steps)} steps passed"); print("browser errors:", errors or "none"); sys.exit(1 if errors else 0)
