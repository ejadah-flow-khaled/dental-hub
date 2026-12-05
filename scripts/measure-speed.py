"""How fast Dental Hub is on this computer: first screen, opening X-rays, every AI or heavy call, and the main screens.
It prints one table and writes it as JSON. Nothing is changed in the sample data except what a dentist would add by using the tools
(analysis suggestions, a segmentation, smile and crown designs made by the browser checks).

Needs: a running Dental Hub with the sample data (DH_BASE, default http://localhost:4300), Python 3 with Playwright and its Chromium
(pip install playwright, then python -m playwright install chromium). On Windows run it in a normal (not administrator) window.
  python scripts/measure-speed.py                 everything
  python scripts/measure-speed.py --quick         screens and X-rays only
  python scripts/measure-speed.py --rounds 3      how many times each AI call is repeated for the median (default 3)
The AI calls of the CBCT tools, the smile design and the crown check are timed while the browser checks of those screens run
(scripts/check-cbct2.py, check-face2.py, check-cad4.py) through a small timing relay on this computer; their own pass or fail does not matter here.
Times are wall clock in seconds, measured in the browser: from the click or the address to the moment the screen is drawn and its data has arrived.
"Cold" is the first time after the server started (or the first visit in a new browser), "warm" is the next time."""
import json, os, re, statistics, subprocess, sys, threading, time, http.client, http.server, urllib.parse
from playwright.sync_api import sync_playwright

BASE = os.environ.get("DH_BASE", "http://localhost:4300").rstrip("/")
OUT = os.environ.get("DH_OUT", "speed-results.json")
QUICK = "--quick" in sys.argv
ROUNDS = int(sys.argv[sys.argv.index("--rounds") + 1]) if "--rounds" in sys.argv else 3
HERE = os.path.dirname(os.path.abspath(__file__))
LIMIT = 3.0
rows = []   # (group, what, cold, warm or median, note)

def add(group, what, cold, warm=None, note=""):
    rows.append({"group": group, "what": what, "cold": None if cold is None else round(cold, 2), "warm": None if warm is None else round(warm, 2), "note": note})
    flag = "  SLOW" if max(x for x in [cold or 0, warm or 0]) > LIMIT else ""
    print(f"{group:<14} {what:<58} {fmt(cold):>7} {fmt(warm):>7}{flag}  {note}", flush=True)

def fmt(x): return "" if x is None else f"{x:.2f}"

class Net:
    """Counts the data requests of a page, so a screen counts as ready only when its data has arrived."""
    def __init__(self, pg):
        self.open, self.last = set(), 0.0
        pg.on("request", lambda r: self.open.add(r) if r.resource_type in ("fetch", "xhr") else None)
        pg.on("requestfinished", self.done); pg.on("requestfailed", self.done)
    def done(self, r):
        if r in self.open: self.open.discard(r); self.last = time.perf_counter()

def ready(pg, net, t0, selector=None, quiet=0.35, timeout=90, fn=None):
    """Seconds from t0 until the selector (or the page function) is there and no data request has been open for `quiet` seconds."""
    end = time.time() + timeout
    if selector: pg.wait_for_selector(selector, timeout=timeout * 1000)
    if fn: pg.wait_for_function(fn, timeout=timeout * 1000)
    seen = time.perf_counter()
    while time.time() < end:
        pg.wait_for_timeout(40)
        if not net.open and time.perf_counter() - max(net.last, seen) >= quiet: break
    return max(seen, net.last if net.last > t0 else seen) - t0

def login(ctx, who):
    pg = ctx.new_page(); net = Net(pg)
    pg.goto(BASE); pg.wait_for_selector("input[type=email]")
    pg.fill("input[type=email]", who); pg.fill("input[type=password]", "Demo@2026"); pg.click("button.primary"); pg.wait_for_selector(".topbar")
    ready(pg, net, time.perf_counter())
    return pg, net

def js(pg, path, method="GET", body=None):
    return pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.json().catch(() => null); }", [path, method, body])

def go(pg, path):
    """In-app navigation, as when the user clicks the menu: no page reload."""
    pg.evaluate("(p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }", path)

def timed(pg, net, action, selector=None, fn=None, timeout=120, quiet=0.35):
    t0 = time.perf_counter(); action(); return ready(pg, net, t0, selector, quiet=quiet, timeout=timeout, fn=fn)

# ---------------- a timing relay between the browser checks and the server ----------------
calls = []
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
up = urllib.parse.urlparse(BASE)
class Relay(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *a): pass
    def handle_one(self):
        n = int(self.headers.get("content-length") or 0); body = self.rfile.read(n) if n else None
        hdr = {k: v for k, v in self.headers.items() if k.lower() not in ("host", "connection", "accept-encoding")}
        c = http.client.HTTPConnection(up.hostname, up.port or 80, timeout=600); t0 = time.perf_counter()
        c.request(self.command, self.path, body=body, headers=hdr); r = c.getresponse(); data = r.read(); ms = time.perf_counter() - t0; c.close()
        if self.path.startswith("/api/"): calls.append({"method": self.command, "path": UUID.sub(":id", self.path.split("?")[0]), "status": r.status, "s": ms, "bytes": len(data), "at": time.time()})
        self.send_response(r.status)
        for k, v in r.getheaders():
            if k.lower() not in ("transfer-encoding", "connection", "content-length"): self.send_header(k, v)
        self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
    do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = handle_one

def relay():
    s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Relay); threading.Thread(target=s.serve_forever, daemon=True).start(); return s

def run_check(script, lang, relay_url, out_dir):
    env = dict(os.environ, DH_BASE=relay_url, DH_OUT=out_dir)
    t0 = time.time(); p = subprocess.run([sys.executable, os.path.join(HERE, script), lang], env=env, capture_output=True, text=True, timeout=1800)
    return time.time() - t0, p.returncode

def summary(path_re, method="POST", since=0.0):
    xs = [c["s"] for c in calls if c["method"] == method and re.search(path_re, c["path"]) and c["at"] >= since and c["status"] < 400]
    return xs

# ---------------- the measurements ----------------
print(f"Dental Hub speed on {BASE}. Machine: {os.cpu_count()} logical processors. Seconds; SLOW = over {LIMIT:.0f} s.\n")
print(f"{'group':<14} {'what':<58} {'cold':>7} {'warm':>7}")
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
    # 1. first screen, with an empty browser cache
    ctx = b.new_context(viewport={"width": 1440, "height": 900}); pg = ctx.new_page(); net = Net(pg)
    t0 = time.perf_counter(); pg.goto(BASE); cold = ready(pg, net, t0, "input[type=email]")
    t0 = time.perf_counter(); pg.reload(); warm = ready(pg, net, t0, "input[type=email]")
    add("first screen", "open the address until the login screen can be used", cold, warm)
    pg.fill("input[type=email]", "it@smilepoint.test"); pg.fill("input[type=password]", "Demo@2026")
    t0 = time.perf_counter(); pg.click("button.primary"); cold = ready(pg, net, t0, ".topbar .grow, .topbar")
    t0 = time.perf_counter(); pg.reload(); warm = ready(pg, net, t0, ".topbar")
    add("first screen", "log in until the dashboard is filled", cold, warm, "warm = the dashboard opened again by reloading")
    # 2. the main screens, opened from the menu (no reload), first and second time
    it_pg, it_net = pg, net
    screens = [("/", "dashboard"), ("/calendar", "calendar"), ("/patients", "patients list"), ("/finances", "finances"), ("/analytics", "analytics"), ("/lab", "lab orders"), ("/crm", "CRM"), ("/settings", "settings"), ("/design", "design studio list"), ("/logs", "logs")]
    cbcts = {r["patient_id"] for r in js(it_pg, "/api/r/studies?pageSize=50&f_kind=cbct")["rows"]}
    panos = {r["patient_id"] for r in js(it_pg, "/api/r/studies?pageSize=100&f_kind=panoramic")["rows"] if (r.get("title") or "").startswith("Panoramic radiograph")}
    pid = next(r["patient_id"] for r in js(it_pg, "/api/r/studies?pageSize=100&f_kind=scan")["rows"] if r["patient_id"] in cbcts and r["patient_id"] in panos and "Design files" not in (r.get("title") or ""))   # a patient with a panoramic, a CBCT and a 3D scan
    screens.insert(3, (f"/patients/{pid}", "patient file"))
    for path, name in screens:
        go(it_pg, "/inventory"); ready(it_pg, it_net, time.perf_counter())
        c = timed(it_pg, it_net, lambda: go(it_pg, path), ".page")
        go(it_pg, "/inventory"); ready(it_pg, it_net, time.perf_counter())
        w = timed(it_pg, it_net, lambda: go(it_pg, path), ".page")
        add("screen", name, c, w)
    ctx.close()

    # 3. X-rays, as the dentist opens them from the patient file
    ctx = b.new_context(viewport={"width": 1600, "height": 1000}); doc, dnet = login(ctx, "dr.hany@smilepoint.test")
    studies = js(doc, f"/api/r/studies?pageSize=100&f_patient={pid}")["rows"]
    def xray_tab():
        go(doc, f"/patients/{pid}"); ready(doc, dnet, time.perf_counter(), "[role=tablist]")
        doc.click("[role=tablist] button >> nth=5"); ready(doc, dnet, time.perf_counter(), ".studies .study")
    def close_viewer():
        go(doc, "/inventory"); ready(doc, dnet, time.perf_counter(), ".page")
    PAINTED = "(sel) => [...document.querySelectorAll(sel)].some((c) => { if (c.width < 50 || c.height < 50) return false; const x = c.getContext('2d'); if (!x) return true; for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) { const d = x.getImageData(c.width * i / 10 | 0, c.height * j / 10 | 0, 1, 1).data; if (d[0] + d[1] + d[2] > 30) return true; } return false; })"
    pictures = [("panoramic", "Panoramic radiograph"), ("periapical", "Periapical series"), ("periapical", "Sensor image (DICOM)")]
    for kind, title in pictures:
        xs = []
        for i in range(2):
            xray_tab(); xs.append(timed(doc, dnet, lambda: doc.click(f".studies .study:has-text('{title}') >> nth=0"), fn=f"() => ({PAINTED})('.viewer .vstage canvas')")); close_viewer()
        add("X-ray", f"open {title.lower()} in the viewer", xs[0], xs[1])
    xs = []
    for i in range(2):
        xray_tab(); doc.click(".studies .study:has-text('phantom') >> nth=0"); doc.wait_for_selector(".viewer .vside")
        xs.append(timed(doc, dnet, lambda: doc.click(".vside button >> nth=0"), fn=f"() => ({PAINTED})('canvas[data-view=axial]')", timeout=120)); close_viewer()
    add("X-ray", "open the CBCT (64 slices) in the slice viewer", xs[0], xs[1], "from the click on the 3D button of the study")
    xs = []
    for i in range(2):
        xray_tab(); doc.click("[role=tablist] button >> nth=6"); ready(doc, dnet, time.perf_counter(), ".studies .study")
        xs.append(timed(doc, dnet, lambda: doc.click(".studies .study:has-text('3D model') >> nth=0"), fn="() => document.querySelector('.vcaption')?.textContent.includes('×')", timeout=120)); close_viewer()
    add("X-ray", "open the 3D scan (STL) in the 3D viewer", xs[0], xs[1])

    # 4. analysis on the panoramic: the rule engine (in the browser) and the trained model (on the server), bone level
    if not QUICK:
        xray_tab(); doc.click(".studies .study:has-text('Panoramic radiograph') >> nth=0"); doc.wait_for_selector(".vfind")
        engines = js(doc, "/api/ai/engines")
        installed = [e for e in (engines if isinstance(engines, list) else engines.get("engines", [])) if e.get("installed") or e.get("file")]
        opts = doc.eval_on_selector_all(".vfind select option", "o => o.map((x) => [x.value, x.textContent, x.disabled])")
        for value, label, disabled in opts:
            if disabled: continue
            doc.select_option(".vfind select", value); xs = []
            for i in range(ROUNDS):
                xs.append(timed(doc, dnet, lambda: doc.click(".vfind .run"), fn="() => { const b = document.querySelector('.vfind .run'); return b && !b.disabled; }", timeout=180))
            add("AI", f"analyse the panoramic: {label.strip()[:40]}", xs[0], statistics.median(xs[1:]) if len(xs) > 1 else None, f"median of {len(xs) - 1} later runs")
        c = doc.locator(".vstage canvas").bounding_box(); cx, cy = c["x"] + c["width"] / 2, c["y"] + c["height"] / 2; xs = []
        for i in range(ROUNDS):
            doc.click(".vbar button >> nth=5")
            def three(): [doc.mouse.click(cx + dx, cy + dy) for dx, dy in [(40, -60), (44, -30), (50, 60)]]
            xs.append(timed(doc, dnet, three, ".vdraft")); doc.click(".vdraft button:not(.ok) >> nth=-1"); doc.wait_for_timeout(200)
        add("AI", "bone level from three clicks", xs[0], statistics.median(xs[1:]), "includes the three clicks")
        close_viewer()
        # CBCT segmentation by density rules, on the server
        cb = [s for s in studies if s["kind"] == "cbct"][0]; xs = []
        for i in range(ROUNDS):
            t0 = time.perf_counter(); j = js(doc, f"/api/studies/{cb['id']}/segmentation", "POST", {"method": "rules"})
            while j and j.get("state") in ("queued", "running"): doc.wait_for_timeout(200); j = js(doc, f"/api/seg-jobs/{j['id']}")
            xs.append(time.perf_counter() - t0)
        add("AI", "CBCT segmentation by density rules (server, 64 slices)", xs[0], statistics.median(xs[1:]), f"state: {j.get('state') if j else '?'}")
        # dictation: a recording of 11 seconds, if a speech model is installed
        wav = os.path.join(HERE, "..", "server", "sample-media", "audio", "kennedy-ask-not.wav")
        if os.path.exists(wav):
            raw = open(wav, "rb").read(); pcm = raw[44:]
            xs = []
            for i in range(ROUNDS):
                t0 = time.perf_counter(); r = doc.evaluate("async ([b]) => { const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); const r = await fetch('/api/ai/transcribe', { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-rate': '16000', 'x-language': 'en' }, body: bytes }); return r.status; }", [__import__("base64").b64encode(pcm).decode()])
                xs.append(time.perf_counter() - t0)
                if r >= 400: break
            add("AI", "dictation of an 11 second recording (Whisper)", xs[0], statistics.median(xs[1:]) if len(xs) > 1 else None, "not installed here" if r == 503 else f"answer {r}")
        # browser checks of the CBCT tools, the smile design and the crown check, through the timing relay
        rl = relay(); url = f"http://127.0.0.1:{rl.server_address[1]}"
        for script, label in [("check-face2.py", "smile design"), ("check-cbct2.py", "CBCT tools"), ("check-cad4.py", "crown check")]:
            for i in range(ROUNDS if script != "check-cad4.py" else 1):
                since = time.time(); took, code = run_check(script, "en", url, f"/tmp/speed-{script}")
        for pat, label, meth in [(r"^/api/ai/face-landmarks$", "face landmarks (smile design), per photo", "POST"), (r"^/api/cad/canal$", "nerve canal search (CBCT)", "POST"),
                                 (r"^/api/cad/implant3d$", "implant distances and bone thickness (CBCT)", "POST"), (r"^/api/cad/propose$", "crown fit on the scan", "POST"),
                                 (r"^/api/cad/check$", "crown check: contacts, bite, room, undercut", "POST")]:
            xs = summary(pat, meth)
            if xs: add("AI", label, xs[0], statistics.median(xs[1:]) if len(xs) > 1 else None, f"{len(xs)} calls, worst {max(xs):.2f} s, server time with the transfer")
            else: add("AI", label, None, None, "not called")
        rl.shutdown()
    ctx.close(); b.close()

json.dump({"base": BASE, "cpus": os.cpu_count(), "rows": rows, "calls": calls}, open(OUT, "w"), indent=1)
slow = [r for r in rows if max(r["cold"] or 0, r["warm"] or 0) > LIMIT]
print(f"\n{len(rows)} measurements, {len(slow)} over {LIMIT:.0f} s. Written to {OUT}.")
