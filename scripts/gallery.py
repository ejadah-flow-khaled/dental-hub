"""Screenshots for the README gallery, taken from the running app with the sample data only. JPEG, 1440 x 900."""
import os, sys
from playwright.sync_api import sync_playwright
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), "docs/screenshots/gallery"
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1440, "height": 900})
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.screenshot(path=f"{OUT}/00-login.jpg", type="jpeg", quality=82); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    def js(path): return pg.evaluate("p => fetch(p).then(r => r.json())", path)
    def shot(name, wait=700): pg.wait_for_timeout(wait); pg.screenshot(path=f"{OUT}/{name}.jpg", type="jpeg", quality=82)
    appts = js("/api/dashboard/today")["appointments"]; open_ids = [a["patient_id"] for a in appts if a["status"] in ("checked_in", "in_progress")]
    pano = [r["patient_id"] for r in js("/api/r/studies?pageSize=100&f_kind=panoramic")["rows"]]; pid = next((x for x in open_ids if x in pano), pano[0])
    pg.goto(BASE + "/patients"); pg.wait_for_selector("table tbody tr"); shot("02-patients")
    pg.goto(f"{BASE}/patients/{pid}"); pg.wait_for_selector(".kv"); pg.click(".page > .tabs button >> nth=3"); pg.wait_for_selector("[data-tooth]"); shot("03-tooth-chart", 1200)
    pg.click(".page > .tabs button >> nth=5"); pg.wait_for_selector(".study"); pg.click(".study >> nth=0"); pg.wait_for_selector(".viewer canvas"); shot("04-xray-viewer", 1500)
    if pg.locator(".vfind .run").count(): pg.click(".vfind .run"); pg.wait_for_timeout(6000)
    shot("05-xray-analysis", 800); pg.keyboard.press("Escape")
    it = b.new_page(viewport={"width": 1440, "height": 900}); it.goto(BASE); it.fill("input[type=email]", "it@smilepoint.test"); it.fill("input[type=password]", "Demo@2026"); it.click("button.primary"); it.wait_for_selector(".topbar")
    for path, name, sel in [("/", "01-dashboard", ".page"), ("/finances", "06-invoices", "table tbody tr"), ("/crm", "07-crm", ".page"), ("/inventory", "08-inventory", "table tbody tr")]:
        it.goto(BASE + path); it.wait_for_selector(sel); it.wait_for_timeout(900); it.screenshot(path=f"{OUT}/{name}.jpg", type="jpeg", quality=82)
    b.close()
if errors: print("BROWSER ERRORS:", errors[:5]); sys.exit(1)
print("gallery written:", sorted(os.listdir(OUT)))
