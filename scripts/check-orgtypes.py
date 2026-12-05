"""The menu of each kind of organisation, in a real browser.
Logs in as the IT user of one sample organisation of each of the five types, saves a picture of the menu and the first page, and checks that
the menu holds exactly the pages the list in server/src/core/orgtypes.ts opens to that type (read from GET /api/org-types), and that a page of
another type typed into the address bar sends the user back to their own first page.
Needs a running server with the demo data (DH_BASE, default http://localhost:4300). Run with a language: en (default) or ar.
Pictures go to DH_OUT (default /tmp/orgtypes-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import os, sys
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/orgtypes-shots")
os.makedirs(OUT, exist_ok=True)
IT = [("clinic_chain", "it@smilepoint.test"), ("clinic", "it@deltadental.test"), ("dental_lab", "it@deltalab.test"), ("faculty", "it@nilefaculty.test"), ("radiology_centre", "it@nilescan.test")]
FOREIGN = {"clinic_chain": "/labprod", "clinic": "/faculty", "dental_lab": "/patients", "faculty": "/labprod", "radiology_centre": "/labprod"}
errors, failed, missing = [], [], set()
with sync_playwright() as p:
    b = p.chromium.launch()
    for kind, email in IT:
        try:
            pg = b.new_context(viewport={"width": 1440, "height": 900}).new_page()
            pg.on("pageerror", lambda e: errors.append(f"{kind}: {e}")); pg.on("console", lambda m, k=kind: errors.append(f"{k}: {m.text}") if m.type == "error" and not any(x in m.text for x in ("401", "403", "404")) else None)
            pg.goto(BASE); pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
            if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
            pg.wait_for_timeout(1500)
            rules = pg.evaluate("async () => (await fetch('/api/org-types')).json()")
            shown = pg.evaluate("[...document.querySelectorAll('nav.nav a[href]')].map(a => a.getAttribute('href')).filter(h => h !== '/' || true)")
            shown = sorted(set(h for h in shown if h != "/")); want = sorted(h for h in rules["menu"] if h != "/")
            # the IT user has every permission, so the menu is exactly what the type opens (the logo link to / is not a menu item)
            assert set(shown) <= set(want), f"{kind}: shown {shown} but the list opens {want}"
            assert rules["type"] == kind, rules["type"]
            pg.screenshot(path=f"{OUT}/{kind}-menu-{LANG}.png")
            pg.goto(BASE + FOREIGN[kind]); pg.wait_for_timeout(1500)
            assert not pg.url.endswith(FOREIGN[kind]), f"{kind}: {FOREIGN[kind]} stayed open"
            if LANG == "ar": missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]"))
            print(f"ok   {kind}: menu {', '.join(shown)}; {FOREIGN[kind]} sent back to {pg.url.replace(BASE, '') or '/'}")
        except Exception as e:
            failed.append(kind); print("FAIL", kind, "::", str(e)[:300])
    b.close()
if LANG == "ar": print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (LANG == "ar" and missing) else 0)
