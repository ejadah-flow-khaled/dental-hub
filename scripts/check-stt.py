"""Browser check of dictation with speech to text on the server.
Needs a running server (DH_BASE, default http://localhost:4300) with the demo data. Run with a language: en (default) or ar.
The browser is started with a pretend microphone that plays a .wav file (DH_WAV, default the public domain recording in
server/sample-media/audio), so the real path runs: record in the page, send to the server, text comes back.
  With a speech model on the server (a real one, or the tests' stand in through DH_SPEECH_DIR): the text must come back.
  With no model (start the server with DH_SPEECH_MODEL=off) set DH_EXPECT=missing: the screen must say so, show the install
  command, and offer the browser fallback only while IT allows it.
Screenshots go to DH_OUT (default /tmp/stt-shots). Ends with an error if a step failed, a browser error happened, or (Arabic) a text had no Arabic."""
import os, sys, time
from playwright.sync_api import sync_playwright
LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/stt-shots")
WAV, EXPECT = os.environ.get("DH_WAV", os.path.join(ROOT, "server/sample-media/audio/kennedy-ask-not.wav")), os.environ.get("DH_EXPECT", "installed")
os.makedirs(OUT, exist_ok=True); errors, failed, missing, facts = [], [], set(), {}
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", f"--use-file-for-fake-audio-capture={WAV}%noloop", "--autoplay-policy=no-user-gesture-required"])
    def login(email):
        c = b.new_context(viewport={"width": 1440, "height": 1000}, permissions=["microphone"]); pg = c.new_page()
        pg.on("console", lambda m: errors.append(f"{email}: {m.text}") if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400", "503")) else None); pg.on("pageerror", lambda e: errors.append(f"{email}: {e}"))
        pg.goto(BASE); pg.fill("input[type=email]", email); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
        if LANG == "ar": pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
        return pg
    def js(pg, path, method="GET", body=None):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert r["s"] < 300, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def snap(pg, name): pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png"); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if LANG == "ar" else [])
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:330])
    it, doc = login("it@smilepoint.test"), login("dr.hany@smilepoint.test")
    appts = js(it, "/api/dashboard/today")["appointments"]; pid = next(a["patient_id"] for a in appts if a["status"] in ("checked_in", "in_progress"))
    def open_dictation():
        doc.goto(f"{BASE}/patients/{pid}"); doc.wait_for_selector(".kv"); doc.click(".page > .tabs button >> nth=10"); doc.wait_for_timeout(900); doc.click("[data-act=dictate]"); doc.wait_for_selector(".modal textarea")
        doc.wait_for_selector(".modal [data-speech=server], .modal [data-speech=missing]")
    def settings():
        js(it, "/api/ai/transcribe/settings", "PUT", {"browser_fallback": True})
        it.goto(BASE + "/settings"); it.wait_for_selector(".page .tabs"); it.click(".page .tabs button >> nth=4"); it.wait_for_selector("[data-speech=settings]"); facts["settings panel"] = it.locator("[data-speech=settings] .banner").inner_text()[:160]; snap(it, f"1-settings-{EXPECT}")
        box = it.locator("[data-speech=settings] input[type=checkbox]"); assert box.is_checked(); box.click(); it.wait_for_selector("[data-speech=settings] .chip.green"); assert js(it, "/api/ai/transcribe")["browser_fallback"] is False
    step("IT: the clinic profile tab shows what is installed and holds the fallback switch", settings)
    if EXPECT == "installed":
        def dictate():
            open_dictation(); assert doc.locator(".modal [data-speech=server]").count() == 1; assert doc.locator(".modal [data-act=browser-speech]").count() == 0
            facts["model line"] = doc.locator(".modal [data-speech=model]").inner_text()[:200]; snap(doc, "2-dialog-ready")
            doc.select_option(".modal select", "en"); doc.click("[data-act=speech-start]"); doc.wait_for_selector("[data-speech=recording]"); doc.wait_for_timeout(5000); snap(doc, "3-recording")
            doc.wait_for_timeout(7500); doc.click("[data-act=speech-stop]"); t0 = time.time()
            doc.wait_for_function("document.querySelector('.modal textarea').value.trim().length > 10", timeout=180000); doc.wait_for_selector("[data-speech=writing]", state="detached", timeout=180000)
            facts["text heard"] = doc.locator(".modal textarea >> nth=0").input_value(); facts["seconds until the text was there after Stop"] = round(time.time() - t0, 1); facts["model line after"] = doc.locator(".modal [data-speech=model]").inner_text()[:140]; snap(doc, "4-text-written")
            doc.fill(".modal textarea >> nth=0", "Complaint: pain lower left. Diagnosis: deep caries. Treatment: filling done. Next visit: review in two weeks."); doc.click(".modal .row button.primary"); doc.wait_for_selector(".modal .grid2 textarea >> nth=5")
            assert doc.locator(".modal .grid2 textarea >> nth=3").input_value() == "deep caries"; snap(doc, "5-split")
        step("dentist: speak, stop, the server writes the text, then the note is split into its fields", dictate)
    else:
        def missing_model():
            open_dictation(); assert doc.locator(".modal [data-speech=missing]").count() == 1; assert "fetch-models.mjs --only speech" in doc.locator(".modal [data-speech=missing] code").inner_text()
            assert doc.locator(".modal [data-act=speech-start]").count() == 0; assert doc.locator(".modal [data-act=browser-speech]").count() == 0, "IT switched the fallback off in the step before"; snap(doc, "2-no-model-fallback-off")
            js(it, "/api/ai/transcribe/settings", "PUT", {"browser_fallback": True}); doc.keyboard.press("Escape"); doc.wait_for_timeout(300)
            if doc.locator(".modal").count(): doc.locator(".modal button").first.click()
            open_dictation(); has_sr = doc.evaluate("!!(window.SpeechRecognition || window.webkitSpeechRecognition)"); facts["this browser has its own speech recognition"] = has_sr
            if has_sr: doc.click("[data-act=browser-speech]"); doc.wait_for_selector("[data-speech=browser]"); snap(doc, "3-no-model-fallback-warning")
            else: assert doc.locator(".modal [data-act=browser-speech]").count() == 0
            doc.fill(".modal textarea >> nth=0", "Complaint: pain lower left. Diagnosis: deep caries."); doc.click(".modal .row button.primary"); doc.wait_for_selector(".modal .grid2 textarea >> nth=5")
        step("no model: the screen says so with the install command, typing still works, the fallback follows the IT switch", missing_model)
    js(it, "/api/ai/transcribe/settings", "PUT", {"browser_fallback": True})
    b.close()
for k, v in facts.items(): print(f"   {k}: {v}")
if LANG == "ar": print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (LANG == "ar" and missing) else 0)
