"""Phase 2 screens in English and Arabic: tooth chart, treatment plan, invoice, payment, finances, prices. Fails on any browser error."""
import sys, json
from playwright.sync_api import sync_playwright

BASE, OUT = "http://localhost:4300", "docs/screenshots/phase-2"
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE); page.fill("input[type=password]", "Demo@2026"); page.click("button.primary"); page.wait_for_selector(".topbar")
    today = page.evaluate("fetch('/api/dashboard/today').then(r => r.json())")
    appts = today.get("appointments", today if isinstance(today, list) else [])
    live = next(a for a in appts if a["status"] in ("checked_in", "in_progress"))
    locked = next(a for a in appts if a["status"] == "confirmed")
    pid, lid = live["patient_id"], locked["patient_id"]
    for lang in ("en", "ar"):
        if lang == "ar": page.click("button[aria-label=Language]"); page.wait_for_timeout(300)
        def snap(name, full=False): page.wait_for_timeout(600); page.screenshot(path=f"{OUT}/{name}-{lang}.png", full_page=full)
        def tab(i): page.click(f".page > .tabs button >> nth={i}"); page.wait_for_timeout(700)
        page.goto(f"{BASE}/patients/{pid}"); page.wait_for_selector(".kv"); tab(3); page.wait_for_selector("svg.chart")
        snap("01-chart", True)
        if lang == "en":
            # surface filling on 36 (O + M), crown on 11, mark both completed, then invoice them
            page.click(".proclist button >> nth=0"); page.wait_for_timeout(200)
            page.click("svg.chart [data-surface='36-O']"); page.click("svg.chart [data-surface='36-M']"); snap("02-chart-surfaces-picked")
            page.click(".chartgrid .btn.primary"); page.wait_for_timeout(700)
            page.click(".filterchips button:has-text('Crown')"); page.wait_for_timeout(200); page.click(".proclist button >> nth=0"); page.click("svg.chart [data-tooth='11']"); page.wait_for_timeout(700)
            for _ in range(2): page.select_option("table.data tbody tr >> nth=0 >> select", "completed"); page.wait_for_timeout(600); page.select_option("table.data tbody tr >> nth=1 >> select", "completed"); page.wait_for_timeout(600)
        snap("03-chart-with-plan", True)
        page.click("svg.chart [data-tooth='36']"); snap("04-chart-one-tooth")
        if lang == "en":
            page.click(".totals .btn.primary"); page.wait_for_selector(".modal"); snap("05-create-invoice")
            page.click(".modal .btn.primary"); page.wait_for_selector(".invoice"); inv = page.url.split("/")[-1]
            page.click(".noprint .btn.primary"); page.wait_for_selector(".modal"); page.fill(".modal input[type=number]", "500"); snap("06-record-payment")
            page.click(".modal .btn.primary"); page.wait_for_timeout(800)
        page.goto(f"{BASE}/invoices/{inv}"); page.wait_for_selector(".invoice"); snap("07-invoice", True)
        page.goto(f"{BASE}/patients/{pid}"); page.wait_for_selector(".kv"); tab(7); snap("08-patient-operations"); tab(8); snap("09-patient-invoices"); tab(9); snap("10-patient-payments")
        page.click(".page > .row .btn:has-text('QR')"); page.wait_for_selector(".modal img"); snap("11-patient-qr")
        page.goto(f"{BASE}/patients/{lid}"); page.wait_for_selector(".kv"); tab(3); page.wait_for_selector("svg.chart"); snap("12-chart-locked")
        page.goto(f"{BASE}/finances"); page.wait_for_selector("table.data tbody tr"); page.click("button[aria-pressed=false]:has-text('nalytics'), button:has-text('التحليلات')"); snap("13-finances-invoices")
        page.click(".page > .tabs button >> nth=1"); page.wait_for_selector("table.data tbody tr"); snap("14-finances-payments")
        page.goto(f"{BASE}/settings"); page.wait_for_selector("table.data tbody tr"); page.click(".tabs button >> nth=3"); page.wait_for_selector("table.data input"); snap("15-settings-prices")
    b.close()
print("screenshots written:", OUT)
if errors:
    print("BROWSER ERRORS:"); [print(" -", e) for e in errors[:20]]; sys.exit(1)
print("no browser errors")
