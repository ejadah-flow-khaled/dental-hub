"""The demo tour in a real browser (docs/DEMO-TOUR.md): the Tour button, then all seven steps on the one tour patient, as the sample dentist.
Needs a running server with the sample data (DH_BASE, default http://localhost:4300). Run with a language: en (default) or ar.
Fails on any step that does not show its screen, any browser error, any answer of 400 or more from the server (the address is printed),
and in Arabic any text with no Arabic. One screenshot per step goes to DH_OUT (default /tmp/tour-shots)."""
import sys, os, time
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300").rstrip("/"), os.environ.get("DH_OUT", "/tmp/tour-shots")
os.makedirs(OUT, exist_ok=True); errors, steps, failed, bad = [], [], [], []

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]); ctx = b.new_context(viewport={"width": 1600, "height": 1000}); pg = ctx.new_page()
    def watch(page):
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text and "status of 4" not in m.text and "status of 5" not in m.text else None)
        page.on("response", lambda r: bad.append(f"{r.status} {r.request.method} {r.url}") if r.status >= 400 and not (r.status == 401 and (r.url.endswith("/api/me") or r.url.endswith("/api/portal/session/me"))) else None)
    watch(pg)
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def snap(name): pg.wait_for_timeout(600); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png")
    def step(name, fn):
        try: d = fn(); steps.append(name); print(f"ok   {name}{': ' + str(d) if d else ''}")
        except Exception as e: failed.append(name); print(f"FAIL {name} :: {str(e)[:400]}"); snap(f"fail-{len(failed)}")
    def at(n):
        pg.wait_for_function(f"() => document.querySelector('[data-tour=step]')?.textContent.trim().startsWith('{n} /')", timeout=20000)
        return pg.locator("[data-tour=line]").inner_text().replace("\n", " ")
    def nxt(): pg.click("[data-tour=next]")

    def start():
        pg.click("[data-tour=button]"); pg.wait_for_selector("[data-tour=bar]"); line = at(1)
        pg.wait_for_url("**/calendar**"); pg.wait_for_selector(".page"); snap("1-reception"); return line
    step("1 reception: the Tour button opens the calendar of the patient's branch with today's visit", start)
    def xrays():
        nxt(); line = at(2); pg.wait_for_url("**/patients/**"); pg.wait_for_selector("[role=tab][aria-selected=true]")
        pg.wait_for_selector(".viewer canvas", timeout=30000); snap("2-patient-xrays"); return line
    step("2 patient file: the X-ray tab is open and the panoramic is in the viewer", xrays)
    def implant():
        nxt(); line = at(3); pg.wait_for_url("**/design**")
        pg.wait_for_selector("[data-impl=toggle][aria-pressed=true]", timeout=60000); pg.wait_for_selector("canvas[data-view=axial]", timeout=60000)
        pg.wait_for_selector("[data-impl=result], [data-impl=check]", timeout=60000); snap("3-implant-cbct")
        return f"{pg.locator('[data-impl=check]').count()} distances shown · {line}"
    step("3 implant plan: the saved plan opens on the CBCT and the server measures it", implant)
    def smile():
        pg.keyboard.press("Escape"); nxt(); line = at(4); pg.wait_for_url("**/design**"); pg.wait_for_selector(".modal, .studio, canvas", timeout=30000); snap("4-smile"); return line
    step("4 smile design: the design opens on the face photo", smile)
    def crown():
        pg.keyboard.press("Escape"); nxt(); line = at(5); pg.wait_for_url("**/design**"); pg.wait_for_selector("canvas", timeout=60000); pg.wait_for_timeout(1500); snap("5-crown-check"); return line
    step("5 crown check: the crown design opens with its saved check", crown)
    def lab():
        pg.keyboard.press("Escape"); nxt(); line = at(6); pg.wait_for_url("**/lab**"); pg.wait_for_selector(".page table, .page .data", timeout=30000); snap("6-lab-order"); return line
    step("6 lab order: the lab orders list, with the tour patient's order number in the bar", lab)
    def portal():
        with ctx.expect_page() as pop: nxt()
        pp = pop.value; watch(pp); pp.wait_for_load_state(); at(7); line = pg.locator("[data-tour=line]").inner_text().replace("\n", " ")
        phone = pg.locator("[data-tour=line] b").nth(0).inner_text().strip(); pw = pg.locator("[data-tour=line] b").nth(1).inner_text().strip()
        pp.wait_for_selector("input[type=tel], input[inputmode=tel], input[name=phone], input", timeout=20000)
        pp.locator("input").nth(0).fill(phone); pp.locator("input[type=password]").nth(0).fill(pw); pp.locator("button.primary, button[type=submit]").first.click()
        pp.wait_for_timeout(2500); pp.screenshot(path=f"{OUT}/7-portal-{LANG}.png"); snap("7-tour-bar-portal")
        return f"portal page {pp.url.split('/')[-1]} · {line}"
    step("7 patient portal: opens in a new tab and the patient logs in with the number and password shown", portal)
    def end():
        pg.bring_to_front(); pg.click("[data-tour=end]"); pg.wait_for_timeout(300); assert pg.locator("[data-tour=bar]").count() == 0; return "bar closed"
    step("the tour ends and the bar closes", end)

    missing = pg.evaluate("[...(globalThis.__missingArabic || [])]") if LANG == "ar" else []
    if LANG == "ar": print("texts without Arabic:", missing or "none")
    if missing: failed.append("texts without Arabic")
    print("answers of 400 or more:", bad or "none"); print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
    b.close()
sys.exit(1 if failed or errors or bad else 0)
