"""Browser check of the automatic face landmarks in the smile design studio.
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data. Run with a language: en (default) or ar.
Opens a smile design on the sample portrait (NASA, public domain, not a patient), presses the button, waits for the points,
saves a screenshot to DH_OUT (default /tmp/face-shots) and ends with an error if a step or a browser error happened."""
import os, sys, json
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/face-shots")
os.makedirs(OUT, exist_ok=True); errors = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1440, "height": 1000})
    pg.on("pageerror", lambda e: errors.append(str(e))); pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)  # 401 is the session check before login
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def js(path, method="GET", body=None):
        return pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); }", [path, method, body])
    st = js("/api/r/studies?pageSize=5&q=Sample portrait")["rows"][0]; pid = st["patient_id"]
    f = next(x for x in js(f"/api/patients/{pid}/pictures") if "portrait" in (x.get("name") or x.get("filename") or "").lower() or x.get("study_id") == st["id"])
    title = f"face check {os.getpid()}"; js("/api/r/designs", "POST", {"patient_id": pid, "kind": "smile", "title": title, "file_id": f["id"], "data": {}})
    pg.goto(BASE + "/design"); pg.wait_for_selector("table tbody tr"); pg.click(f"table tbody tr:has-text('{title}')"); pg.wait_for_selector(".studio"); pg.wait_for_timeout(1200)
    pg.click(".studioside button.primary >> nth=0"); pg.wait_for_selector(".studioside [role=status]", timeout=30000); pg.wait_for_timeout(600)
    print("status line:", pg.locator(".studioside [role=status]").inner_text()); print("panel:", " | ".join(pg.locator(".studioside").inner_text().split("\n")[:14]))
    pg.screenshot(path=f"{OUT}/smile-face-landmarks-{LANG}.png")
    if LANG == "ar": print("texts without Arabic:", pg.evaluate("[...(globalThis.__missingArabic || [])]") or "none")
    b.close()
print("browser errors:", errors or "none"); sys.exit(1 if errors else 0)
