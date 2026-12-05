"""Implant planning on CBCT in a real browser, on the test phantom (geometric shapes, not a patient).
A dentist opens the phantom CBCT, places an implant on the slices, traces the "canal" by hand, measures (too close, then far enough after shortening),
drags an end, places a second implant, looks at the cut along the implant, the 3D view and the printable report, saves the plan as versions,
and opens it again from the list of designs.
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data INCLUDING the phantom CBCT (it is in the media zip).
Run with a language: en (default) or ar. Screenshots go to DH_OUT (default /tmp/implant3d-shots).
Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import os, sys, time
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/implant3d-shots")
os.makedirs(OUT, exist_ok=True); errors, steps, failed = [], [], []
MM, NZ = 0.4, 64            # the phantom: voxels of 0.4 mm, 64 slices
TOP = (NZ - 1) * MM
def pic(view, a, b):        # a place in mm on a view, as picture pixels: axial (x, y), coronal (x, z), sagittal (y, z)
    return ((a + MM / 2) / MM, (b + MM / 2) / MM) if view == "axial" else ((a + MM / 2) / MM, (TOP - b + MM / 2) / MM)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]); pg = b.new_page(viewport={"width": 1500, "height": 950})
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("response", lambda r: errors.append(f"{r.status} {r.request.method} {r.url}") if r.status == 403 else None); pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)   # 401 is the session check before login
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def js(path, method="GET", body=None):
        return pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); }", [path, method, body])
    rows = [r for r in js("/api/r/studies?pageSize=100&f_kind=cbct&q=phantom")["rows"] if "phantom" in (r.get("title") or "").lower()]
    if not rows: print("The phantom CBCT is not in this database. Unzip the media zip and seed again."); sys.exit(2)
    st = rows[0]
    def snap(name): pg.wait_for_timeout(500); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png")
    def step(name, fn):
        try: d = fn(); steps.append(name); print(f"ok   {name}{': ' + str(d) if d else ''}")
        except Exception as e: failed.append(name); print(f"FAIL {name} :: {str(e)[:400]}"); snap(f"fail-{len(failed)}")
    def at(view, a, b):       # where a place of a view is on the screen
        x, y = pic(view, a, b)
        return pg.evaluate("([v, a, b]) => { const c = document.querySelector(`canvas[data-view=${v}]`), r = c.getBoundingClientRect(), k = Math.min(r.width / c.width, r.height / c.height); return [r.left + (r.width - c.width * k) / 2 + a * k, r.top + (r.height - c.height * k) / 2 + b * k]; }", [view, x, y])
    def click(view, a, b): x, y = at(view, a, b); pg.mouse.click(x, y); pg.wait_for_timeout(150)
    def drag(view, a0, b0, a1, b1): x0, y0 = at(view, a0, b0); x1, y1 = at(view, a1, b1); pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, steps=4); pg.mouse.move(x1, y1, steps=4); pg.mouse.up(); pg.wait_for_timeout(200)
    def fill(sel, v, nth=0): el = pg.locator(sel).nth(nth); el.fill(str(v)); el.dispatch_event("change"); pg.wait_for_timeout(100)
    def measure(): pg.click("[data-impl=measure]"); pg.wait_for_selector("[data-impl=result]", timeout=30000); pg.wait_for_timeout(300); return [r.inner_text().replace("\t", " ").replace("\n", " ") for r in pg.locator("[data-impl=check]").all()]
    def mm_of(row): return float(row.split(" mm")[0].split()[-1])
    title = f"Implant check {time.strftime('%H%M%S')} {LANG}"

    def open_viewer():
        pg.goto(f"{BASE}/patients/{st['patient_id']}"); pg.wait_for_selector("[role=tablist]"); pg.click("[role=tablist] button >> nth=5"); pg.wait_for_selector(".studies .study")
        pg.click(".studies .study:has-text('phantom')"); pg.wait_for_selector(".viewer .vside"); pg.click(".vside button >> nth=0"); pg.wait_for_selector("canvas[data-view=axial]", timeout=60000)
        pg.click("[data-impl=toggle]"); pg.wait_for_selector("[data-impl=panel]"); assert pg.locator("[data-impl=honest]").inner_text().strip()
        seg = js(f"/api/studies/{st['id']}/segmentation")
        if not seg.get("result"):     # the 3D view shows the implants beside the bone and teeth surfaces when a segmentation exists
            js(f"/api/studies/{st['id']}/segmentation", "POST", {"method": "rules"})
            for _ in range(120):
                if js(f"/api/studies/{st['id']}/segmentation").get("result"): break
                pg.wait_for_timeout(500)
    step("the CBCT opens and the implant planning panel opens with its plain limits", open_viewer); snap("1-panel-empty")

    # the phantom's left "jaw" leg: bone around x = 12 mm from z = 4 to 17.6 mm, a dark "canal" along y at x = 12, z = 7.6 mm (about 1.4 mm wide)
    def place_first():
        click("axial", 12, 36)                                   # crosshair: the coronal view now shows y = 36 mm, the sagittal view x = 12 mm
        fill("[data-impl=new-diameter]", 4); fill("[data-impl=new-length]", 8); pg.click("[data-impl=tool-place]"); pg.wait_for_selector("[data-impl=place-hint]")
        click("coronal", 12, 17.6); click("coronal", 12, 9)       # entry on top of the bone, then straight down
        assert pg.locator("[data-impl=implant-row]").count() == 1; fill("[data-impl=tooth]", 36)
        return "4 x 8 mm, entry (12, 36, 17.6) mm, pointing down"
    step("an implant is placed with two clicks on the coronal view", place_first); snap("2-implant-placed")
    def trace():
        pg.click("[data-impl=tool-canal-A]")
        for y in (26, 31, 36, 41, 46): click("sagittal", y, 7.6)
        pg.click("[data-impl=tool-canal-A]"); assert pg.locator("[data-impl=canal-A]").count() == 1; fill("[data-impl=canal-A] input", 1.5)
        return pg.locator("[data-impl=canal-A]").inner_text().replace("\n", " ")[:60]
    step("the canal is traced by hand on the sagittal view, five points", trace); snap("3-canal-traced")
    def too_close():
        rows = measure(); assert len(rows) == 1, rows; d = mm_of(rows[0]); assert 0.9 <= d <= 1.6, f"expected about 1.25 mm (tip at 9.6, canal at 7.6, canal radius 0.75): {rows}"
        assert pg.locator("[data-impl=density]").count() >= 1 and pg.locator("[data-impl=grey-note]").inner_text().strip(); return rows[0]
    step("measured on the server: the 8 mm implant is closer to the canal than the 2 mm margin, and the grey value chart is drawn", too_close); snap("4-too-close")
    def shorter():
        fill("[data-impl=implant-row] input[type=number]", 6, 1); rows = measure(); d = mm_of(rows[0]); assert 2.9 <= d <= 3.6, f"expected about 3.25 mm: {rows}"; return rows[0]
    step("shortened to 6 mm: the distance passes the margin", shorter)
    def drag_entry():
        drag("coronal", 12, 17.6, 14, 17.6); rows = measure(); d = mm_of(rows[0])   # the whole implant moves 2 mm sideways; the tip is still above the canal height, a little to the side
        assert 2.9 <= d <= 4.2, rows; return rows[0]
    step("the green end is dragged 2 mm sideways and the plan is measured again", drag_entry)
    def second():
        click("axial", 12, 44); fill("[data-impl=new-length]", 6); pg.click("[data-impl=tool-place]"); click("coronal", 12, 17.6); click("coronal", 12, 9)
        assert pg.locator("[data-impl=implant-row]").count() == 2; fill("[data-impl=tooth]", 37, 1); rows = measure(); both = [r for r in rows if "Another implant" in r or "زرعة تانية" in r]   # nerve rows also carry a bracket now: whose canal was used; assert len(rows) == 4 and len(both) == 2, rows
        return " | ".join(rows)
    step("a second implant 8 mm further back: canal and implant to implant distances for both", second); snap("5-two-implants")
    def cut():
        varied = pg.evaluate("() => { const c = document.querySelector('canvas[data-impl=cut]'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i + 1]); hi = Math.max(hi, d[i + 1]); } return [c.width, c.height, lo, hi]; }")
        assert varied[3] - varied[2] > 60, f"the cut is blank: {varied}"; fill("[data-impl=turn]", 90); pg.wait_for_timeout(300); return f"cut picture {varied[0]} x {varied[1]}"
    step("the cut along the implant shows the scan, and turns", cut); snap("6-cut-turned")
    def save():
        fill("[data-impl=title]", title); pg.click("[data-impl=save]"); pg.wait_for_selector("[data-impl=saved]"); plans = js(f"/api/studies/{st['id']}/implant-plans"); mine = [x for x in plans if x["title"] == title]; assert len(mine) == 1 and mine[0]["version"] == 1
        assert len(mine[0]["data"]["implants"]) == 2 and abs(mine[0]["data"]["implants"][0]["entry"][0] - 14) < 0.5, mine[0]["data"]["implants"][0]
        fill("[data-impl=tooth]", 35); pg.click("[data-impl=save]"); pg.wait_for_timeout(800); again = [x for x in js(f"/api/studies/{st['id']}/implant-plans") if x["title"] == title][0]; assert again["version"] == 2 and again["data"]["implants"][0]["tooth"] == "35"
        return f"version {again['version']}, summary: {again['summary']}"
    step("the plan is saved as a design tied to the scan, and saved again as version 2", save); snap("7-saved")
    def three():
        pg.click("[data-impl=open3d]"); pg.wait_for_selector("[data-impl=three] canvas", timeout=30000); pg.wait_for_selector("[data-impl=three] [data-layer]"); pg.wait_for_timeout(2500); n = pg.locator("[data-impl=three] [data-layer]").count(); assert n >= 3, n
        snap("8-3d"); pg.locator("[data-impl=three] [data-layer]").first.click(); pg.wait_for_timeout(700); snap("8-3d-bone-off"); pg.click("[data-impl=three] .vbar button"); return f"{n} layers (surfaces, implants, canal)"
    step("the 3D view shows the implants and the traced canal with the segmentation surfaces", three)
    def report():
        pg.click("[data-impl=report]"); pg.wait_for_selector("[data-impl=report-view]"); txt = pg.locator("[data-impl=report-view]").inner_text(); assert pg.locator("[data-impl=report-view] img").count() >= 5 and pg.locator("[data-impl=report-view] table").count() == 2
        snap("9-report"); pg.locator("[data-impl=report-view]").evaluate("e => e.scrollTo(0, 600)"); snap("9-report-lower"); pg.click("[data-impl=report-view] .row button >> nth=1"); return f"{len(txt)} characters, {pg.locator('[data-impl=check]').count()} distances on screen"
    step("the printable report has the tables, the charts and the pictures", report)
    def reopen():
        pg.goto(BASE + "/design"); pg.wait_for_selector("table tbody tr"); pg.click(f"table tbody tr:has-text('{title}')"); pg.wait_for_selector("[data-impl=panel]", timeout=60000); pg.wait_for_function("t => document.querySelector('[data-impl=title]')?.value === t", arg=title, timeout=20000)
        assert pg.locator("[data-impl=implant-row]").count() == 2; snap("10-reopened"); return pg.locator("[data-impl=status]").inner_text()
    step("the plan opens again from the list of designs, in the scan's viewer", reopen)
    if LANG == "ar":
        missing = pg.evaluate("[...(globalThis.__missingArabic || [])]"); print("texts without Arabic:", missing or "none")
        if missing: failed.append("texts without Arabic")
    b.close()
print("browser errors:", errors or "none"); print("failed steps:", failed or "none"); sys.exit(1 if errors or failed else 0)
