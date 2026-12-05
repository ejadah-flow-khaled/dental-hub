"""Security screens in a real browser: a test user turns two factor login on from "My account", logs in with the
second step, then IT resets it from Settings. Run with a language: en (default) or ar. Ends with an error if any
step or any browser error happened. The test user is disabled at the end."""
import sys, os, time, hmac, hashlib, base64, struct
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), "docs/screenshots/security"
EMAIL, PW = f"twofactor.shot.{int(time.time())}@smilepoint.test", "Second@2026"
errors, failed, missing = [], [], set()
def totp(secret, at=None):
    key = base64.b32decode(secret.replace(" ", "") + "=" * (-len(secret.replace(" ", "")) % 8))
    h = hmac.new(key, struct.pack(">Q", int((at or time.time()) // 30)), hashlib.sha1).digest(); o = h[-1] & 15
    return f"{(struct.unpack('>I', h[o:o + 4])[0] & 0x7fffffff) % 1000000:06d}"
def fresh():  # a code from the next 30 seconds, so the same code is never sent twice
    time.sleep(30 - time.time() % 30 + 0.5)
with sync_playwright() as p:
    b = p.chromium.launch()
    def page():
        pg = b.new_context(viewport={"width": 1280, "height": 900}).new_page()
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400")) else None)
        pg.on("pageerror", lambda e: errors.append(str(e))); return pg
    def enter(pg, email, pw):
        pg.goto(BASE)
        if LANG == "ar": pg.click("button:has-text('العربية')"); pg.wait_for_timeout(200)
        pg.fill("input[type=email]", email); pg.fill("input[type=password]", pw); pg.click("form button.primary")
    def inside(pg):  # the app keeps its own language choice, so switch it after the login as well
        pg.wait_for_selector(".topbar")
        if LANG == "ar" and pg.locator(".topbar button:has-text('العربية')").count(): pg.click(".topbar button:has-text('العربية')"); pg.wait_for_timeout(300)
    def snap(pg, name, hide=()):  # the key and the recovery codes are covered in the saved picture: the repository is public
        pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png", mask=[pg.locator(h) for h in hide], mask_color="#cfd8dc"); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if LANG == "ar" else [])
    def js(pg, path, method="GET", body=None):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert r["s"] < 300, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:330])
    it = page(); enter(it, "it@smilepoint.test", "Demo@2026"); inside(it)
    viewer = next(g for g in js(it, "/api/permission-groups") if g["name"] == "Viewer")
    uid = js(it, "/api/users", "POST", {"email": EMAIL, "name": "Two Factor Shot", "password": PW, "group_ids": [viewer["id"]]})["id"]
    u = page(); state = {}
    def turn_on():
        enter(u, EMAIL, PW); inside(u); u.click("[data-act=account]"); u.wait_for_selector("[data-act='2fa-on']"); snap(u, "01-my-account")
        u.click("[data-act='2fa-on']"); u.fill(".modal input[autocomplete=current-password] >> nth=-1", PW); u.click(".modal .btn.primary >> nth=-1")
        u.wait_for_selector(".modal img"); state["secret"] = u.inner_text(".modal .num").replace(" ", ""); snap(u, "02-scan", (".modal img", ".modal .num"))
        u.fill(".modal input[autocomplete=one-time-code]", totp(state["secret"])); u.click(".modal .btn.primary >> nth=-1")
        u.wait_for_selector("pre.codes"); state["codes"] = u.inner_text("pre.codes").split(); assert len(state["codes"]) == 10, state["codes"]; snap(u, "03-recovery-codes", ("pre.codes",))
        u.click(".modal .btn.primary >> nth=-1"); u.wait_for_selector("[data-act='2fa-off']"); snap(u, "04-on")
        assert "secret" not in str(js(u, "/api/auth/2fa")), "the key came back after the set up"
    step("user turns two factor login on from My account", turn_on)
    def second_step():
        v = page(); enter(v, EMAIL, PW); v.wait_for_selector("input[name=code]"); assert v.locator(".topbar").count() == 0, "a session opened with the password alone"; snap(v, "05-login-second-step")
        v.fill("input[name=code]", "000000" if totp(state["secret"]) != "000000" else "111111"); v.click("form button.primary"); v.wait_for_selector(".banner.err"); snap(v, "06-wrong-code")
        fresh(); v.fill("input[name=code]", totp(state["secret"])); v.click("form button.primary"); v.wait_for_selector(".topbar")
        w = page(); enter(w, EMAIL, PW); w.wait_for_selector("input[name=code]"); w.fill("input[name=code]", state["codes"][0]); w.click("form button.primary"); w.wait_for_selector(".topbar")
    step("login asks for the code; wrong code refused; app code and a recovery code open the session", second_step)
    def reset():
        it.goto(BASE + "/settings"); it.wait_for_selector("table.data"); it.click(f"tr:has-text('{EMAIL}')"); it.wait_for_selector("[data-act='2fa-reset']"); snap(it, "07-it-reset")
        it.click("[data-act='2fa-reset']"); it.wait_for_timeout(600)
        v = page(); enter(v, EMAIL, PW); v.wait_for_selector(".topbar")
    step("IT resets it from Settings, then the password alone logs in", reset)
    js(it, f"/api/users/{uid}", "PATCH", {"disabled": True})
    b.close()
print("missing Arabic:", sorted(missing)); print("browser errors:", errors)
sys.exit(1 if failed or errors or missing else 0)
