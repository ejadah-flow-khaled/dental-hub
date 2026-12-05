"""Every screen added in phases 3 to 7, in English and Arabic. Fails on any browser error and lists screen texts that have no Arabic yet."""
import sys
from playwright.sync_api import sync_playwright

BASE, OUT = "http://localhost:4300", "docs/screenshots/modules"
errors, missing = [], set()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE); page.fill("input[type=password]", "Demo@2026"); page.click("button.primary"); page.wait_for_selector(".topbar")
    appts = page.evaluate("fetch('/api/dashboard/today').then(r => r.json())")["appointments"]
    # the sample pictures belong to 60 of today's patients. Pick one of them who is checked in and has a DICOM image.
    dic = {r["patient_id"] for r in page.evaluate("fetch('/api/r/studies?pageSize=100&f_kind=scan').then(r => r.json())")["rows"]}
    pid = next(a for a in appts if a["status"] in ("checked_in", "in_progress") and a["patient_id"] in dic)["patient_id"]
    for lang in ("en", "ar"):
        if lang == "ar": page.click("button[aria-label=Language]"); page.wait_for_timeout(300)
        def snap(name, full=False):
            page.wait_for_timeout(650); page.screenshot(path=f"{OUT}/{name}-{lang}.png", full_page=full)
            if lang == "ar": missing.update(page.evaluate("[...(globalThis.__missingArabic || [])]"))
        def go(path, wait): page.goto(BASE + path); page.wait_for_selector(wait)
        def tab(i, scope=".page > .tabs"): page.click(f"{scope} button >> nth={i}"); page.wait_for_timeout(600)
        go(f"/patients/{pid}", ".kv")
        tab(1); page.wait_for_selector(".toggles"); snap("01-medical", True)
        tab(2); page.wait_for_selector(".toggles"); snap("02-clinical-exam", True)
        tab(4); page.wait_for_selector(".perio"); snap("03-gum-chart", True)
        tab(5); page.wait_for_selector(".study"); snap("04-xrays")
        page.click(".study:has-text(\"DICOM\")"); page.wait_for_selector(".viewer canvas"); page.wait_for_timeout(900); snap("05-viewer-dicom")
        page.keyboard.press("Escape"); page.wait_for_selector(".viewer", state="detached")
        page.click(".study:has-text(\"Periapical series\")"); page.wait_for_selector(".viewer canvas"); page.click(".vbar .vbtn.wide >> nth=3"); page.wait_for_timeout(900); snap("06-viewer-compare")
        page.keyboard.press("Escape"); page.wait_for_selector(".viewer", state="detached")
        tab(6); page.wait_for_selector(".study"); page.click(".study >> nth=0"); page.wait_for_selector(".viewer canvas"); page.wait_for_timeout(2500); snap("07-3d-model"); page.keyboard.press("Escape"); page.wait_for_selector(".viewer", state="detached")
        tab(10); page.wait_for_selector("table.data"); snap("08-visit-notes")
        tab(11); page.wait_for_selector(".timeline"); snap("09-timeline", True)
        tab(3); page.wait_for_selector("svg.chart")
        for i, n in ((1, "10-prescriptions"), (3, "11-patient-lab-orders"), (4, "12-patient-approvals"), (7, "13-price-offer")):
            page.click(f".page > .col > .tabs button >> nth={i}"); snap(n)
        go("/", ".appt")
        for i, n in ((1, "14-dashboard-payments"), (2, "15-dashboard-inventory"), (3, "16-dashboard-summary")): tab(i); page.wait_for_selector(".cards, .grid2"); snap(n)
        go("/lab", "table.data tbody tr"); page.click("button[aria-pressed=false]"); snap("17-lab-orders")
        page.click(".page .btn.primary"); page.wait_for_selector(".modal"); snap("18-lab-order-form")
        go("/crm", ".board .bcard"); snap("19-crm-board")
        page.click(".bcard >> nth=0"); page.wait_for_selector(".modal .filterchips"); snap("20-lead"); page.goto(BASE + "/crm"); page.wait_for_selector(".board .bcard")
        tab(1); page.wait_for_selector("table.data tbody tr"); page.click("button[aria-pressed=false] >> nth=0"); snap("21-leads-list")
        tab(2); page.wait_for_selector("table.data tbody tr"); snap("22-reminders")
        tab(3); page.wait_for_selector("table.data tbody tr"); snap("23-templates")
        go("/finances", "table.data tbody tr")
        tab(2); page.wait_for_selector("table.data tbody tr"); page.click("button[aria-pressed=false] >> nth=0"); snap("24-expenses")
        tab(4); page.wait_for_selector(".cards .card"); snap("25-treasury", True)
        tab(5); page.wait_for_selector("table.data tbody tr"); page.click("button[aria-pressed=false] >> nth=0"); snap("26-insurance-approvals")
        go("/inventory", "table.data tbody tr"); page.click("button[aria-pressed=false] >> nth=0"); snap("27-stock")
        tab(1); page.wait_for_selector("table.data tbody tr"); snap("28-stock-moves")
        go("/associates", "table.data tbody tr"); snap("29-labs")
        tab(4); page.wait_for_selector("table.data tbody tr"); snap("30-attendance")
        tab(5); page.wait_for_selector("table.data tbody tr"); snap("31-salaries")
        go("/analytics", ".charts .hbar"); snap("32-analytics", True)
        go("/settings", "table.data tbody tr"); tab(4); page.wait_for_selector(".grid2 input"); snap("33-clinic-profile")
        tab(5); page.wait_for_selector("table.data tbody tr"); snap("34-rooms")
        go("/", ".appt"); page.click(".topbar .btn >> text=/Tasks|المهام/"); page.wait_for_selector(".drawer table"); snap("35-tasks"); page.click(".drawer .btn >> nth=0")
        page.click(".topbar .btn >> text=/Alerts|التنبيهات/"); page.wait_for_selector(".drawer .alert"); snap("36-alerts"); page.click(".drawer .btn >> nth=0")
    # the public share page: made through the API, opened in a fresh browser with no login
    sid = page.evaluate(f"fetch('/api/r/studies?f_patient={pid}&pageSize=5').then(r => r.json())")["rows"][0]["id"]
    token = page.evaluate(f"fetch('/api/studies/{sid}/share', {{method:'POST', headers:{{'content-type':'application/json'}}, body:'{{}}'}}).then(r => r.json())")["token"]
    anon = b.new_context(viewport={"width": 1440, "height": 900}).new_page(); anon.on("pageerror", lambda e: errors.append("share: " + str(e)))
    anon.goto(f"{BASE}/share/{token}"); anon.wait_for_selector(".viewer canvas"); anon.wait_for_timeout(900); anon.screenshot(path=f"{OUT}/37-public-share-link-en.png")
    b.close()
print("screenshots written:", OUT)
if missing: print("NO ARABIC YET:", " | ".join(sorted(missing)))
if errors:
    print("BROWSER ERRORS:"); [print(" -", e) for e in errors[:20]]; sys.exit(1)
print("no browser errors")
