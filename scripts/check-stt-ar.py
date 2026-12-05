"""Arabic dictation end to end in a real browser, on a real recording:
the recording is played into the page as a pretend microphone, "Dictate a note" (language Arabic) records it and sends it to our
server in pieces, the server writes the text (Whisper on this server) and corrects the dental words, the page shows the corrected
words, the note is split into its fields and saved as a visit note; then the saved note is read back through the API and printed,
and the text is scored against what was said.

  python3 scripts/check-stt-ar.py <recording> <reference.txt> [ar|en]     (the last word is the language of the screens, default ar)

Needs a running server (DH_BASE, default http://localhost:4300) with the demo data and a speech model installed, and ffmpeg when the
recording is not a 16 bit wav file (a 16 kHz mono wav copy is then made in the temporary folder and removed at the end; the recording
is never copied anywhere else). Screenshots go to DH_OUT (default /tmp/stt-ar-shots). Ends with an error if a step failed or a
browser error happened."""
import os, sys, time, json, subprocess, tempfile
from playwright.sync_api import sync_playwright
if len(sys.argv) < 3: print(__doc__); sys.exit(2)
REC, REF = sys.argv[1], sys.argv[2]; LANG = sys.argv[3] if len(sys.argv) > 3 else "ar"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/stt-ar-shots")
os.makedirs(OUT, exist_ok=True); errors, failed, facts = [], [], {}
said = open(REF, encoding="utf-8").read().strip()
# the browser's pretend microphone reads 16 bit wav files only
tmp = None; wav = REC
with open(REC, "rb") as fh: head = fh.read(4)
if head != b"RIFF":
    tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False); tmp.close(); wav = tmp.name
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", REC, "-ac", "1", "-ar", "16000", "-sample_fmt", "s16", wav], check=True)
seconds = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", wav], capture_output=True, text=True).stdout.strip() or 60)

def score(text):
    """The same scoring as scripts/speech-eval.mjs (server/dist/core/arscore.js)."""
    js = "const s=require(process.argv[1]).score(process.argv[2],process.argv[3]);console.log(JSON.stringify({words:s.words,words_right:s.words_right,wer:s.wer,cer:s.cer,terms:s.terms.right+'/'+s.terms.total}))"
    r = subprocess.run(["node", "-e", js, os.path.join(ROOT, "server/dist/core/arscore.js"), said, text], capture_output=True, text=True)
    return json.loads(r.stdout) if r.returncode == 0 else {"error": r.stderr[-300:]}

try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", f"--use-file-for-fake-audio-capture={wav}%noloop", "--autoplay-policy=no-user-gesture-required"])
        c = b.new_context(viewport={"width": 1440, "height": 1000}, permissions=["microphone"]); doc = c.new_page()
        doc.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None); doc.on("pageerror", lambda e: errors.append(str(e)))
        doc.goto(BASE); doc.fill("input[type=email]", "dr.hany@smilepoint.test"); doc.fill("input[type=password]", "Demo@2026"); doc.click("button.primary"); doc.wait_for_selector(".topbar")
        if LANG == "ar": doc.click(".topbar button:has-text('العربية')"); doc.wait_for_timeout(300)
        def js(path, method="GET", body=None):
            r = doc.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
            assert r["s"] < 300, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
        def snap(name): doc.wait_for_timeout(400); doc.screenshot(path=f"{OUT}/{name}-{LANG}.png")
        def step(name, fn):
            try: fn(); print("ok  ", name)
            except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:400])
        info = js("/api/ai/transcribe"); facts["speech model"] = (info.get("engine") or {}).get("name"); facts["hint words"] = info.get("hints"); facts["word correction"] = info.get("correct")
        appts = js("/api/dashboard/today")["appointments"]; pid = next(a["patient_id"] for a in appts if a["status"] in ("checked_in", "in_progress"))
        state = {}
        def dictate():
            assert info.get("installed"), "no speech model is installed on this server"
            doc.goto(f"{BASE}/patients/{pid}"); doc.wait_for_selector(".kv"); doc.click(".page > .tabs button >> nth=10"); doc.wait_for_timeout(900); doc.click("[data-act=dictate]"); doc.wait_for_selector(".modal [data-speech=server]")
            doc.select_option(".modal select", "ar"); t0 = time.time(); doc.click("[data-act=speech-start]"); doc.wait_for_selector("[data-speech=recording]")
            doc.wait_for_timeout(int((seconds + 1.5) * 1000)); snap("1-recording"); doc.click("[data-act=speech-stop]"); t1 = time.time()
            doc.wait_for_function("document.querySelector('.modal textarea').value.trim().length > 10", timeout=300000); doc.wait_for_selector("[data-speech=writing]", state="detached", timeout=300000)
            state["text"] = doc.locator(".modal textarea >> nth=0").input_value(); facts["seconds from Stop until all the text was there"] = round(time.time() - t1, 1); facts["seconds of sound"] = round(seconds, 1)
            fixes = doc.locator(".modal [data-speech=corrections] [data-fix]"); facts["corrected words shown"] = [fixes.nth(i).inner_text() for i in range(fixes.count())]
            snap("2-text-with-corrected-words")
        step("dentist: dictate in Arabic, the server writes the text and corrects dental words, the corrected words are shown", dictate)
        def split_and_save():
            doc.click(".modal .row button.primary"); doc.wait_for_selector(".modal .grid2 textarea >> nth=5"); snap("3-split")
            state["fields_on_screen"] = [doc.locator(".modal .grid2 textarea").nth(i).input_value() for i in range(6)]
            before = {r["id"] for r in js(f"/api/r/encounters?f_patient={pid}&pageSize=200")["rows"]}
            doc.click(".modal .row button.primary >> nth=-1"); doc.wait_for_selector(".modal", state="detached", timeout=30000)
            new = [r for r in js(f"/api/r/encounters?f_patient={pid}&pageSize=200")["rows"] if r["id"] not in before]; assert len(new) == 1, f"one new visit note, found {len(new)}"
            note = new[0]; state["saved"] = {k: note.get(k) for k in ("complaint", "symptoms", "findings", "diagnosis", "treatment", "next_plan", "dictation_original")}
            assert note.get("dictation_original"), "the model's own text was not saved with the note"
        step("dentist: split into the note fields and save as a visit note; the saved note is read back", split_and_save)
        b.close()
finally:
    if tmp: os.unlink(tmp.name)
for k, v in facts.items(): print(f"   {k}: {v}")
if "text" in state:
    print("   text in the dialog:", state["text"]); print("   score of the dialog text against what was said:", score(state["text"]))
if "saved" in state:
    print("   saved visit note:")
    for k, v in state["saved"].items(): print(f"      {k}: {v}")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors else 0)
