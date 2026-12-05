"""Takes a screenshot of every Phase 1 screen in English and Arabic, and fails on any browser error."""
import sys
from playwright.sync_api import sync_playwright

BASE, OUT = "http://localhost:4300", "docs/screenshots/phase-1"
errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)  # the first call before login answers 401 by design
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE); page.fill("input[type=password]", "Demo@2026"); page.screenshot(path=f"{OUT}/00-login-en.png")
    page.click("button.primary"); page.wait_for_selector(".topbar")
    for lang in ("en", "ar"):
        if lang == "ar": page.click("button[aria-label=Language]"); page.wait_for_timeout(300)
        def shot(name, path, wait=".page", action=None):
            page.goto(BASE + path); page.wait_for_selector(wait); page.wait_for_timeout(700)
            if action: action(); page.wait_for_timeout(500)
            page.screenshot(path=f"{OUT}/{name}-{lang}.png", full_page=False)
        shot("01-dashboard", "/", ".appt")
        shot("02-calendar-day", "/calendar", ".block")
        shot("03-calendar-new-appointment", "/calendar", ".block", lambda: page.click(".page .btn.primary"))
        shot("04-calendar-month", "/calendar", ".block", lambda: page.click(".filterchips button >> nth=2"))
        shot("05-patients-list", "/patients", "table.data tbody tr.click", lambda: page.click("button[aria-pressed=false] >> nth=0"))
        shot("06-patients-search", "/patients", "table.data tbody tr.click", lambda: (page.fill(".panel input.input >> nth=0", "سارة"), page.wait_for_timeout(900)))
        page.goto(BASE + "/patients"); page.wait_for_selector("table.data tbody tr.click"); page.click("table.data tbody tr.click >> nth=0"); page.wait_for_selector(".kv"); page.wait_for_timeout(500)
        page.screenshot(path=f"{OUT}/07-patient-file-{lang}.png")
        shot("08-new-patient", "/patients", "table.data tbody tr.click", lambda: page.click(".page .btn.primary"))
        shot("09-settings-users", "/settings", "table.data tbody tr")
        shot("10-settings-groups", "/settings", "table.data tbody tr", lambda: (page.click(".tabs button >> nth=1"), page.wait_for_timeout(500), page.click("table.data tbody tr >> nth=1")))
        shot("11-logs-user-actions", "/logs", "table.data tbody tr")
    b.close()
print("screenshots written:", OUT)
if errors:
    print("BROWSER ERRORS:"); [print(" -", e) for e in errors[:20]]; sys.exit(1)
print("no browser errors")
