"""Browser check of the cephalometric studio (three analyses, comparison, print report), the lab design file exchange and the Hub tab of Analytics.
Needs a running server (DH_BASE, default http://localhost:4300) and DH_IMG, DH_IMG_PATIENT, DH_STL, DH_STL_PATIENT: one picture file and one 3D file of the demo clinic with their patients.
Ends with an error if any step fails or the browser logs an error."""
import os, sys, math, tempfile
from playwright.sync_api import sync_playwright

BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/ana-shots")
IMG, IMG_P, STL, STL_P = (os.environ[k] for k in ("DH_IMG", "DH_IMG_PATIENT", "DH_STL", "DH_STL_PATIENT"))
errors, failed = [], []
def pts(b_deg):
    r = math.radians
    return {"S": [300, 300], "N": [700, 260], "Po": [240, 380], "Or": [640, 380], "A": [690, 520], "B": [700 - 380 * math.cos(r(b_deg)) + 300, 260 + 380 * math.sin(r(b_deg)) - 40], "Pog": [690, 760], "Me": [650, 800], "Gn": [675, 785], "Go": [330, 690], "Co": [290, 390], "ANS": [680, 500], "U1T": [705, 610], "U1A": [680, 520], "L1T": [695, 605], "L1A": [660, 700]}
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    def login(email):
        g = b.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True).new_page()
        g.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
        g.on("pageerror", lambda e: errors.append(str(e)))
        g.goto(BASE); g.fill("input[type=email]", email); g.fill("input[type=password]", "Demo@2026"); g.click("button.primary"); g.wait_for_selector(".topbar"); return g
    pg, it = login("dr.hany@smilepoint.test"), login("it@smilepoint.test")
    def js(path, method="GET", body=None):
        res = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert res["s"] < 300, f"{method} {path} gave {res['s']}: {res['d']}"; return res["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:330])
    def open_design(title): pg.goto(BASE + "/design"); pg.click(f"tr:has-text('{title}')"); pg.wait_for_selector(".studiobar")
    tag = os.urandom(3).hex()
    def ceph():
        js("/api/r/designs", "POST", {"patient_id": IMG_P, "kind": "ceph", "title": f"Check before {tag}", "file_id": IMG, "data": {"points": pts(74), "cal": {"mmPerPx": 0.25}}})
        js("/api/r/designs", "POST", {"patient_id": IMG_P, "kind": "ceph", "title": f"Check after {tag}", "file_id": IMG, "data": {"points": pts(77), "cal": {"mmPerPx": 0.25}}})
        open_design(f"Check after {tag}")
        for an, measure in (("steiner", "SNB"), ("downs", "Facial angle"), ("mcnamara", "Midface length (Co to A)")):
            pg.select_option("[data-act=ceph-analysis]", an); pg.click("[data-act=ceph-run]"); pg.wait_for_selector(f"table.mini td:has-text('{measure}')")
        pg.screenshot(path=f"{OUT}/ceph-analyses.png")
        pg.select_option("[data-act=ceph-compare]", label=pg.locator("[data-act=ceph-compare] option", has_text=f"Check before {tag}").first.inner_text()); pg.wait_for_selector("th:has-text('Change')")
        row = pg.locator("table.mini", has=pg.locator("th", has_text="Change")).locator("tr", has=pg.locator("td", has_text="SNB")).first.inner_text(); print("     SNB row in the comparison (earlier, newer, change):", " | ".join(row.split()))
        pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/ceph-compare.png")
    def report():
        pg.evaluate("window.print = () => { window.__printed = true; }"); pg.click("[data-act=ceph-print]"); pg.wait_for_function("window.__printed === true")
        pg.emulate_media(media="print"); pg.wait_for_timeout(300)
        txt = pg.locator(".cephprint").inner_text(); assert pg.locator(".cephprint").is_visible()
        for need in ("Cephalometric report", "Landmarks were placed by the dentist. Guide values, not a diagnosis.", "Steiner", "Downs", "McNamara", "Change since the earlier tracing"): assert need in txt, f"the report lacks: {need}"
        assert pg.locator(".cephprint img, .cephprint canvas").count() >= 1, "the report has no picture"
        pg.screenshot(path=f"{OUT}/ceph-report-print.png", full_page=True); pg.emulate_media(media="screen")
    def cad():
        js("/api/r/designs", "POST", {"patient_id": STL_P, "kind": "cad", "title": f"Check crown {tag}", "file_id": STL, "data": {"margin": [[1, 2, 3], [2, 3, 4], [3, 4, 5]], "direction": [0, 0, 1], "notes": "Zirconia, A2"}})
        open_design(f"Check crown {tag}"); pg.wait_for_selector("[data-act=cad-export]")
        with pg.expect_download() as dl: pg.click("[data-act=cad-export]")
        print("     downloaded:", dl.value.suggested_filename); pg.wait_for_selector("text=Exported")
        d = tempfile.mkdtemp()
        for i, note in ((1, "First proposal"), (2, "Contact tightened")):
            f = os.path.join(d, f"crown-v{i}.stl"); open(f, "w").write(f"solid v{i}\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex {i} 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid v{i}\n")
            pg.fill("input[aria-label='Note for this version']", note); pg.set_input_files("[data-act=cad-upload]", f); pg.wait_for_selector(f"text=crown-v{i}.stl")
        pg.locator("button:has-text('Open in 3D')").last.click(); pg.wait_for_selector("text=Showing the design file from the lab")
        pg.locator("button:has-text('Approve this version')").last.click(); pg.wait_for_selector("text=Approved by")
        pg.wait_for_timeout(500); pg.screenshot(path=f"{OUT}/cad-versions.png")
        pg.click("[data-act=cad-back]"); assert "Stage 3" in pg.inner_text("body")
    def analytics():
        it.goto(BASE + "/analytics"); it.click("[data-act=analytics-hub]")
        for need in ("Treatment plans accepted", "Lab cases delivered on time", "Lab remake rate", "Radiology: hours to a signed report", "Faculty requirements completed", "Patient portal", "Imaging in the last 30 days, by picture type", "AI suggestions per engine and dentist"): it.wait_for_selector(f"text={need}")
        it.wait_for_timeout(400); it.screenshot(path=f"{OUT}/analytics-hub.png", full_page=True)
    step("cephalometrics: three analyses and comparison with an earlier tracing", ceph); step("cephalometrics: print report", report); step("restoration design: export, two versions, open in 3D, approve", cad); step("analytics: Hub tab", analytics)
    b.close()
print("browser errors:", errors or "none")
sys.exit(1 if failed or errors else 0)
