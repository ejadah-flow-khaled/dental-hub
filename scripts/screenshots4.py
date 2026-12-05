"""AI analysis of radiographs, run for real in a test browser as a dentist: the trained model on a panoramic picture, the rule engine on a periapical picture,
then accept, correct and reject. English and Arabic. Fails on any browser error, and prints how long the analysis took."""
import sys, time
from playwright.sync_api import sync_playwright

BASE, OUT = "http://localhost:4300", "docs/screenshots/ai"
errors, missing, facts = [], set(), {}
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 1000})
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "401" not in m.text else None)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(BASE); page.fill("input[type=email]", "dr.hany@smilepoint.test"); page.fill("input[type=password]", "Demo@2026"); page.click("button.primary"); page.wait_for_selector(".topbar")
    appts = page.evaluate("fetch('/api/dashboard/today').then(r => r.json())")["appointments"]; open_ids = [a["patient_id"] for a in appts if a["status"] in ("checked_in", "in_progress")]
    def with_kind(kind): return [r["patient_id"] for r in page.evaluate(f"fetch('/api/r/studies?pageSize=100&f_kind={kind}').then(r => r.json())")["rows"]]
    pano = with_kind("panoramic"); pid = next((x for x in open_ids if x in pano), pano[0]); facts["patient has an open visit"] = pid in open_ids
    def snap(name, lang): page.wait_for_timeout(500); page.screenshot(path=f"{OUT}/{name}-{lang}.png"); missing.update(page.evaluate("[...(globalThis.__missingArabic || [])]") if lang == "ar" else [])
    def open_study(text):
        page.goto(f"{BASE}/patients/{pid}"); page.wait_for_selector(".kv"); page.click(".page > .tabs button >> nth=5"); page.wait_for_selector(".study"); page.click(f".study:has-text(\"{text}\") >> nth=0"); page.wait_for_selector(".viewer canvas"); page.wait_for_selector(".vfind")
    # 1. trained model on a panoramic picture
    open_study("Panoramic"); assert "AI suggestion. Not a diagnosis." in page.inner_text(".vfind"); snap("01-before-analysis", "en")
    t = time.time(); page.click(".vbtn.run"); page.wait_for_selector(".vitems li, .vfind .vwarn:has-text('No suggestions')", timeout=240000); facts["seconds for the first analysis (includes loading the model)"] = round(time.time() - t, 1)
    n = page.locator(".vitems li").count(); facts["suggestions on the panoramic picture"] = n; facts["shown as low confidence"] = page.locator(".vconf.low").count(); snap("02-suggestions", "en")
    t = time.time(); page.click(".vbtn.run"); page.wait_for_timeout(300); page.wait_for_selector(".vbtn.run:not([disabled])", timeout=240000); facts["seconds for a second analysis"] = round(time.time() - t, 1)
    if n >= 3:
        page.locator(".vitems li >> nth=0").locator("input[aria-label=Tooth]").fill("36"); page.locator(".vitems li >> nth=0").locator("button.ok").click(); page.wait_for_selector(".vitems li.accepted")
        li = page.locator(".vitems li.suggested >> nth=0"); li.locator("button:has-text('Edit')").click(); li.locator("select[aria-label=Finding]").select_option("Implant"); li.locator("button.ok").click(); page.wait_for_selector(".vitems li.edited")
        page.locator(".vitems li.suggested >> nth=0").locator("button.danger").click(); page.wait_for_selector(".vitems li.rejected")
        facts["after review"] = {k: page.locator(f".vitems li.{k}").count() for k in ("accepted", "edited", "rejected", "suggested")}; snap("03-after-review", "en")
        page.keyboard.press("Escape"); page.wait_for_selector(".viewer", state="detached"); page.click(".page > .tabs button:has-text('Timeline')"); page.wait_for_timeout(900); facts["confirmed findings in the patient timeline"] = page.locator("text=Confirmed by").count(); snap("04-timeline", "en")
    # 2. Arabic
    page.click("button[aria-label=Language]"); page.wait_for_timeout(300); open_study("بانوراما"); page.wait_for_selector(".vitems li"); snap("05-suggestions", "ar")
    page.keyboard.press("Escape"); page.wait_for_selector(".viewer", state="detached"); page.click(".topbar button:has-text('English')"); page.wait_for_timeout(300)
    # 3. rule engine on a periapical picture, on another patient
    per = with_kind("periapical"); pid = next((x for x in open_ids if x in per), per[0]); open_study("Periapical")
    facts["default engine on a periapical picture"] = page.locator(".vfield select option:checked").inner_text(); page.click(".vbtn.run"); page.wait_for_selector(".vitems li, .vfind .vwarn:has-text('No suggestions')", timeout=60000)
    facts["rule engine suggestions on the periapical picture"] = page.locator(".vitems li").count(); facts["rule engine highest confidence shown"] = max([int(x.split('%')[0]) for x in page.locator(".vconf").all_inner_texts()] or [0]); snap("06-rule-engine-periapical", "en")
    b.close()
for k, v in facts.items(): print(f"{k}: {v}")
if missing: print("NO ARABIC YET:", sorted(missing))
if errors: print("BROWSER ERRORS:", errors[:6]); sys.exit(1)
