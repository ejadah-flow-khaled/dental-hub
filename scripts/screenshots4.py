"""Proof from the app itself: a dentist opens a sample panoramic radiograph, runs the installed trained model on the server, and reviews the suggestions.
Needs a model installed with scripts/fetch-models.mjs. Prints the count, classes and confidences, and saves screenshots in docs/screenshots/ai."""
import os, sys, time, json, collections
from playwright.sync_api import sync_playwright
BASE, OUT, LANG = os.environ.get("DH_BASE", "http://localhost:4300"), "docs/screenshots/ai", (sys.argv[1] if len(sys.argv) > 1 else "en")
errors, missing = [], set()
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1600, "height": 1000})
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "409")) else None); pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(BASE); pg.fill("input[type=email]", "dr.hany@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def js(path): return pg.evaluate("p => fetch(p).then(r => r.json())", path)
    engines = [e for e in js("/api/ai/engines") if e.get("installed")]
    if not engines: print("No trained model is installed on this server. Run: node scripts/fetch-models.mjs"); sys.exit(2)
    eng = engines[0]; print("engine:", eng["key"], "|", eng["name"], "| input", eng.get("input"), "| threshold", eng.get("threshold"))
    appts = js("/api/dashboard/today")["appointments"]; open_ids = [a["patient_id"] for a in appts if a["status"] in ("checked_in", "in_progress")]
    pano = [r["patient_id"] for r in js("/api/r/studies?pageSize=100&f_kind=panoramic")["rows"]]; pid = next((x for x in open_ids if x in pano), pano[0])
    pg.goto(f"{BASE}/patients/{pid}"); pg.wait_for_selector(".kv"); name = pg.locator("h1").first.inner_text(); pg.click(".page > .tabs button >> nth=5"); pg.wait_for_selector(".study")
    pg.click(".study:has-text('Panoramic'), .study:has-text('بانوراما')"); pg.wait_for_selector(".viewer canvas"); pg.wait_for_selector(".vfind"); pg.select_option(".vfind select >> nth=0", eng["key"]); pg.wait_for_timeout(300)
    t = time.time(); pg.click(".vfind .run"); pg.wait_for_selector(".vfind .run:not([disabled])", timeout=180000); pg.wait_for_timeout(800); secs = round(time.time() - t, 1)
    study_file = pg.locator(".vcaption span").first.inner_text(); rows = pg.locator(".vitems li"); n = rows.count()
    labels = collections.Counter(rows.nth(i).locator(".vrow b").inner_text() for i in range(n)); conf = sorted(int(x.split('%')[0]) for x in pg.locator(".vconf").all_inner_texts())
    pg.screenshot(path=f"{OUT}/app-proof-suggestions-{LANG}.png")
    if LANG == "en" and n >= 2:
        first = pg.locator(".vitems li.suggested >> nth=0"); first.locator("input[aria-label=Tooth]").fill("36"); first.locator("button.ok").click(); pg.wait_for_selector(".vitems li.accepted"); pg.locator(".vitems li.suggested >> nth=0").locator("button.danger").click(); pg.wait_for_selector(".vitems li.rejected"); pg.wait_for_timeout(500); pg.screenshot(path=f"{OUT}/app-proof-reviewed-{LANG}.png")
    # the panel must name the model, its version, its licence and its source
    panel = pg.inner_text(".vfacts"); identity = {"version": str(eng["version"]) in panel, "licence": eng["licence"][:25] in panel or LANG == "ar", "source": (eng.get("source") or "") in panel}
    # tooth numbering guide: three marks on the tooth row, then suggestions carry an estimated tooth number
    numbered = None
    if pg.locator(".vbar button").count() >= 8:
        pg.click(".vbar button >> nth=7"); c = pg.locator(".vstage canvas").bounding_box(); cx, cy = c["x"] + c["width"] / 2, c["y"] + c["height"] / 2
        for dx in (-c["width"] * 0.24, 0, c["width"] * 0.24): pg.mouse.click(cx + dx, cy + c["height"] * 0.05)
        pg.wait_for_selector(".vdraft select"); pg.click(".vdraft button.ok"); pg.wait_for_timeout(900); numbered = pg.locator(".vitems .vsugg:has-text('36'), .vitems input[aria-label]").count(); guesses = [v for v in pg.locator(".vitems li.suggested input >> nth=0").all() ]
        est = pg.evaluate("[...document.querySelectorAll('.vitems li.suggested input')].map(i => i.value).filter(v => /^[1-4][1-8]$/.test(v))"); numbered = est; pg.screenshot(path=f"{OUT}/app-proof-numbering-{LANG}.png")
    # automatic bone level: one line drawn in a gap between two teeth, the server finds where bone starts by brightness rules
    bone = None
    if pg.locator(".vbar button").count() >= 8:
        pg.click(".vbar button >> nth=6"); c = pg.locator(".vstage canvas").bounding_box(); cx, cy = c["x"] + c["width"] / 2, c["y"] + c["height"] / 2
        for off in (0.065, 0.11, 0.02, 0.16):
            pg.mouse.click(cx + c["width"] * off, cy + c["height"] * 0.03); pg.mouse.click(cx + c["width"] * off, cy + c["height"] * 0.14); pg.wait_for_timeout(900)
            if pg.locator(".vdraft").count(): bone = pg.locator(".vdraft small").first.inner_text(); pg.screenshot(path=f"{OUT}/app-proof-bone-auto-{LANG}.png"); pg.click(".vdraft .vbtns button >> nth=-1"); break
            bone = "no edge found: " + pg.locator(".vmeasure").first.inner_text()
        pg.click(".vbar button >> nth=0")
    if LANG == "ar": missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]"))
    out = {"engine": eng["key"], "picture": study_file, "seconds_including_upload": secs, "suggestions": n, "classes": dict(labels), "confidence_percent_min_max": [conf[0], conf[-1]] if conf else None, "low_confidence": pg.locator(".vconf.low").count(), "model_identity_on_screen": identity, "estimated_tooth_numbers": numbered, "bone_level_auto": bone}
    print(json.dumps(out, ensure_ascii=False)); json.dump(out, open(f"{OUT}/app-proof-{LANG}.json", "w"), ensure_ascii=False, indent=1); b.close()
if missing: print("NO ARABIC YET:", sorted(missing)[:30])
if errors: print("BROWSER ERRORS:", errors[:6]); sys.exit(1)
