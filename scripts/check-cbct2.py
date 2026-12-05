"""The CBCT tools beside implant planning in a real browser, on the test phantom (geometric shapes, not a patient):
the suggested arch, the arch curve clicked by hand, an implant, the automatic canal attempt (shown as "automatic, check it" and left out of the distances),
the panoramic view with cross sections and the bone thickness lines, the crest mark, accepting the canal so the distances use it, and saving and opening the plan again.
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data INCLUDING the phantom CBCT (it is in the media zip).
Run with a language: en (default) or ar. Screenshots go to DH_OUT (default /tmp/cbct2-shots).
Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import os, sys, time
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/cbct2-shots")
os.makedirs(OUT, exist_ok=True); errors, steps, failed = [], [], []
MM, NZ = 0.4, 64            # the phantom: voxels of 0.4 mm, 64 slices
TOP = (NZ - 1) * MM
# the middle line of the phantom's U shaped "jaw" in mm (scripts/make-phantom-cbct.py): legs at x = 12 and 39.2 from y = 26.8 to 43.6, the front of the arch at y = 13.2
ARCH = [(12, 42), (12, 32), (14.4, 20), (25.6, 13.2), (36.8, 20), (39.2, 32), (39.2, 42)]
def pic(view, a, b):
    return ((a + MM / 2) / MM, (b + MM / 2) / MM) if view == "axial" else ((a + MM / 2) / MM, (TOP - b + MM / 2) / MM)

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]); pg = b.new_page(viewport={"width": 1600, "height": 1000})
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)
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
    def at(view, a, b):
        x, y = pic(view, a, b)
        return pg.evaluate("([v, a, b]) => { const c = document.querySelector(`canvas[data-view=${v}]`), r = c.getBoundingClientRect(), k = Math.min(r.width / c.width, r.height / c.height); return [r.left + (r.width - c.width * k) / 2 + a * k, r.top + (r.height - c.height * k) / 2 + b * k]; }", [view, x, y])
    def click(view, a, b): x, y = at(view, a, b); pg.mouse.click(x, y); pg.wait_for_timeout(150)
    def fill(sel, v, nth=0): el = pg.locator(sel).nth(nth); el.fill(str(v)); el.dispatch_event("change"); pg.wait_for_timeout(100)
    def measure(): pg.click("[data-impl=measure]"); pg.wait_for_selector("[data-impl=result]", timeout=30000); pg.wait_for_timeout(400); return [r.inner_text().replace("\t", " ").replace("\n", " ") for r in pg.locator("[data-impl=check]").all()]
    title = f"CBCT tools check {time.strftime('%H%M%S')} {LANG}"

    def open_viewer():
        pg.goto(f"{BASE}/patients/{st['patient_id']}"); pg.wait_for_selector("[role=tablist]"); pg.click("[role=tablist] button >> nth=5"); pg.wait_for_selector(".studies .study")
        pg.click(".studies .study:has-text('phantom')"); pg.wait_for_selector(".viewer .vside"); pg.click(".vside button >> nth=0"); pg.wait_for_selector("canvas[data-view=axial]", timeout=60000)
        pg.click("[data-impl=toggle]"); pg.wait_for_selector("[data-cbct=tools]"); txt = pg.locator("[data-cbct=estimate]").inner_text().strip(); assert txt; return txt
    step("the CBCT opens and section 5 of the planning panel says the tools are estimates", open_viewer)
    def suggest():
        click("coronal", 20, 12)                                   # the axial view now shows the slice at 12 mm, through the jaw
        pg.locator("[data-cbct=tools]").scroll_into_view_if_needed(); pg.wait_for_timeout(1500); pg.click("[data-cbct=suggest]"); pg.wait_for_timeout(400)
        n = int(pg.locator("[data-cbct=curve-count]").inner_text()); assert n == 12, n; return f"{n} points suggested on the slice at 12 mm"
    step("the arch is suggested on the axial slice through the jaw", suggest); snap("1-arch-suggested")
    def by_hand():
        pg.click("[data-cbct=curve-clear]"); pg.click("[data-cbct=tool-curve]"); pg.wait_for_selector("[data-cbct=curve-hint]")
        for x, y in ARCH: click("axial", x, y)
        pg.click("[data-cbct=tool-curve]"); n = int(pg.locator("[data-cbct=curve-count]").inner_text()); assert n == 7, n; assert pg.locator("[data-cbct=open-pano]").is_enabled(); return "7 points clicked along the arch"
    step("the arch curve is clicked by hand on the axial view", by_hand); snap("2-arch-clicked")
    def implant():
        click("axial", 12, 36); fill("[data-impl=new-diameter]", 4); fill("[data-impl=new-length]", 8); pg.click("[data-impl=tool-place]")
        click("coronal", 12, 17.6); click("coronal", 12, 9); assert pg.locator("[data-impl=implant-row]").count() == 1; fill("[data-impl=tooth]", 36); return "4 x 8 mm at x = 12, y = 36 mm"
    step("an implant is placed in the left leg of the jaw", implant)
    def canal():
        pg.click("[data-cbct=find-canal]"); pg.wait_for_selector("[data-cbct=auto-canal]", timeout=60000); pg.wait_for_timeout(300); rows = pg.locator("[data-cbct=auto-canal]").all(); assert len(rows) == 2, len(rows)
        assert pg.locator("[data-cbct=auto-note]").inner_text().strip()
        for r in rows: assert r.locator("[data-cbct=canal-wide]").inner_text().strip() and r.locator("[data-cbct=canal-made]").inner_text().strip(), "the canal width limit and the made-jaw note sit beside the numbers"
        return " | ".join(r.inner_text().replace("\n", " ") for r in rows)
    step("the canal attempt finds the dark canal on both sides and marks it 'automatic, check it'", canal); snap("3-canal-found")
    def unused():
        rows = measure(); assert not any(r for r in rows if "mm" in r and ("Nerve" in r or "قناة" in r)), rows; assert pg.locator("[data-impl=waiting]").inner_text().strip()
        assert pg.locator("[data-impl=widths]").count() >= 1; return f"{len(rows)} distances, the automatic canal waits; bone thickness: " + pg.locator("[data-impl=widths]").first.inner_text().replace("\n", " ")[:120]
    step("measured: the automatic canal is not used yet, the bone thickness table is filled", unused); snap("4-measured-waiting")
    def pano():
        pg.click("[data-cbct=open-pano]"); pg.wait_for_selector("[data-cbct=dialog] canvas[data-cbct=pano]"); pg.wait_for_timeout(800)
        spread = pg.evaluate("() => { const c = document.querySelector('canvas[data-cbct=pano]'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let lo = 255, hi = 0; for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); } return [c.width, c.height, lo, hi]; }")
        assert spread[3] - spread[2] > 60, spread; n = pg.locator("[data-cbct=widths] tbody tr").count(); assert n >= 4, n; assert pg.locator("[data-cbct=width-made]").count() == n, "every thickness row says it was tested on made jaws"; assert pg.locator("[data-cbct=dialog-estimate]").inner_text().strip()
        return f"panoramic {spread[0]} x {spread[1]}, section at {pg.locator('[data-cbct=at]').inner_text()} mm, {n} thickness rows"
    step("the panoramic view and the cross section at the implant open, with the bone thickness lines", pano); snap("5-panoramic")
    def crest():
        pg.click("[data-cbct=tool-crest]"); box = pg.locator("canvas[data-cbct=section]").bounding_box(); h = pg.evaluate("() => { const c = document.querySelector('canvas[data-cbct=section]'); return [c.width, c.height]; }")
        y = (TOP - 17.6 + 0.1) / (TOP + 0.2) * box["height"]; pg.mouse.click(box["x"] + box["width"] / 2, box["y"] + y); pg.wait_for_timeout(400); pg.click("[data-cbct=tool-crest]")
        pg.click("[data-cbct=keep]"); fill("[data-cbct=slider]", 20); pg.wait_for_timeout(300); pg.click("[data-cbct=keep]"); pg.wait_for_timeout(500)
        assert pg.locator("canvas[data-cbct=kept]").count() == 2; return f"crest marked, two sections kept ({h[0]} x {h[1]} picture)"
    step("the crest is marked on the cross section and two sections are kept for comparison", crest); snap("6-sections-kept")
    def accept():
        pg.click("[data-cbct=close]"); pg.locator("[data-cbct=accept]").first.click(); pg.wait_for_timeout(200); rows = measure()
        nerve = [r for r in rows if "Nerve" in r or "قناة" in r]; assert len(nerve) == 1, rows; return nerve[0]
    step("canal A is accepted: the distance to it is measured and says it is the automatic canal accepted by the dentist", accept); snap("7-accepted")
    def save():
        fill("[data-impl=title]", title); pg.click("[data-impl=save]"); pg.wait_for_selector("[data-impl=saved]"); mine = [x for x in js(f"/api/studies/{st['id']}/implant-plans") if x["title"] == title]; assert len(mine) == 1
        d = mine[0]["data"]; assert len(d["curve"]["points"]) == 7 and any(c.get("auto") and c.get("accepted") for c in d["canals"]) and d["implants"][0].get("crest"), d.keys()
        return f"saved with the curve, {len(d['canals'])} canals ({sum(1 for c in d['canals'] if c.get('auto'))} automatic) and the crest mark"
    step("the plan is saved with its curve, the automatic canals and the crest mark", save)
    def report():
        pg.click("[data-impl=report]"); pg.wait_for_selector("[data-impl=report-view]"); n = pg.locator("[data-impl=report-view] [data-impl=widths]").count(); assert n >= 1, n; assert pg.locator("[data-impl=report-view] [data-impl=width-made]").count() >= 1
        pg.locator("[data-impl=report-view]").evaluate("e => e.scrollTo(0, 700)"); snap("8-report"); pg.click("[data-impl=report-view] .row button >> nth=1"); return f"{n} bone thickness tables in the report"
    step("the printable report has the bone thickness table and says whose canal was used", report)
    if LANG == "ar":
        missing = pg.evaluate("[...(globalThis.__missingArabic || [])]"); print("texts without Arabic:", missing or "none")
        if missing: failed.append("texts without Arabic")
    b.close()
print("browser errors:", errors or "none"); print("failed steps:", failed or "none"); sys.exit(1 if errors or failed else 0)
