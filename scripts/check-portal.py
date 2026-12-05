"""Patient portal login in a real browser.
Staff make an activation code on a printable slip; the patient (phone sized window) activates, logs in, sees the portal, changes the password,
logs out everywhere; a second person on the same mobile number joins and the patient chooses the person; staff see the accounts list and disable one.
Run with a language: en (default) or ar. Set DH_BASE to the server address (default http://localhost:4300) and DH_OUT for the pictures.
The portal allows 30 tries per address in 10 minutes, so to run this twice in a row start the server with DH_PORTAL_TRIES=1000.
Ends with an error if a step failed, a browser error happened, or (in Arabic) a screen text has no Arabic."""
import sys, os, time, statistics
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else "en"
BASE, OUT = os.environ.get("DH_BASE", "http://localhost:4300"), os.environ.get("DH_OUT", "/tmp/portal-shots")
STAMP = str(int(time.time()))[-6:]; AR = LANG == "ar"
T = (lambda en, ar: ar if AR else en)
PHONE, LOCAL = f"+2015{STAMP}{'1' if AR else '0'}0", f"015{STAMP}{'1' if AR else '0'}0"
PW, PW2 = f"Quiet-garden-{STAMP}", f"Sunny-window-{STAMP}"
errors, failed, missing, facts = [], [], set(), {}
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    b = p.chromium.launch()
    def page(w=1360, h=950):
        pg = b.new_context(viewport={"width": w, "height": h}).new_page()
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" and not any(x in m.text for x in ("401", "403", "404", "400", "429")) else None)
        pg.on("pageerror", lambda e: errors.append(str(e))); return pg
    def snap(pg, name):
        pg.wait_for_timeout(400); pg.screenshot(path=f"{OUT}/{name}-{LANG}.png", full_page=True); missing.update(pg.evaluate("[...(globalThis.__missingArabic || [])]") if AR else [])
    def js(pg, path, method="GET", body=None, ok=True):
        r = pg.evaluate("async ([p, m, b]) => { const r = await fetch(p, { method: m, headers: { 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, d: await r.json().catch(() => null) }; }", [path, method, body])
        assert (r["s"] < 300) == ok, f"{method} {path} gave {r['s']}: {r['d']}"; return r["d"]
    def step(name, fn):
        try: fn(); print("ok  ", name)
        except Exception as e: failed.append(name); print("FAIL", name, "::", " | ".join(str(e).split("\n")[:4])[:500])

    staff = page()
    staff.goto(BASE)
    if AR: staff.click("button:has-text('العربية')"); staff.wait_for_timeout(200)
    staff.fill("input[type=email]", "it@smilepoint.test"); staff.fill("input[type=password]", "Demo@2026"); staff.click("form button.primary"); staff.wait_for_selector(".topbar")
    if AR and staff.locator(".topbar button:has-text('العربية')").count(): staff.click(".topbar button:has-text('العربية')"); staff.wait_for_timeout(300)
    brs = [x["id"] for x in js(staff, "/api/me")["branches"]]   # the two sample patients of this run go to two branches, so the newest patients stay a mix of branches
    parent = js(staff, "/api/patients", "POST", {"full_name": f"Portal Browser {STAMP}", "branch_id": brs[0], "phone": PHONE, "confirm_new": True})
    child = js(staff, "/api/patients", "POST", {"full_name": f"Child Browser {STAMP}", "branch_id": brs[-1], "phone": PHONE, "confirm_new": True})
    pat = page(400, 860)   # the patient's phone
    state = {}

    def slip():
        staff.goto(f"{BASE}/patients/{parent['id']}"); staff.click(f".hubbar button:has-text('{T('Portal account', 'حساب البوابة')}')"); staff.wait_for_selector(".modal")
        staff.click(f".modal button.primary:has-text('{T('Make an activation code', 'اعمل كود تفعيل')}')"); staff.wait_for_selector(".slip .code"); staff.wait_for_selector(".slip img")
        state["code"] = staff.locator(".slip .code").inner_text().strip(); state["addr"] = staff.locator(".slip .addr").inner_text().strip()
        assert len(state["code"]) == 9 and state["code"][4] == "-", state["code"]; assert "/p/" in state["addr"]
        facts["slip address"] = state["addr"].replace(BASE, "<server>"); snap(staff, "01-staff-slip")
        state["clinic"] = state["addr"].rsplit("/", 1)[1]
    step("staff: portal account button in the patient file, activation code on a slip with QR", slip)

    def lang_btn():
        # the patient's pages open in Arabic; the English run presses the language button once
        if not AR and pat.locator("header button:has-text('English')").count(): pat.click("header button:has-text('English')"); pat.wait_for_timeout(200)
    def activate():
        pat.goto(f"{state['addr']}/activate"); pat.wait_for_selector(".portalbox form"); lang_btn()
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=one-time-code]", state["code"]); boxes = pat.locator("input[autocomplete=new-password]"); boxes.nth(0).fill("short"); boxes.nth(1).fill("shor")
        assert pat.locator(".portalbox form button.primary").is_disabled(), "a short password must not be sendable"
        boxes.nth(0).fill("1234567890"); boxes.nth(1).fill("1234567890"); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.err"); facts["weak password answer"] = pat.locator(".banner.err").inner_text()
        boxes.nth(0).fill(PW); boxes.nth(1).fill(PW); snap(pat, "02-patient-activate")
        pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.ok"); assert pat.url.rstrip("/").endswith(f"/p/{state['clinic']}"), pat.url; snap(pat, "03-patient-login-after-activation")
    step("patient: activation page, weak password refused, password set, sent to the login page", activate)

    def login():
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=current-password]", "not-my-password"); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.err"); facts["wrong password answer"] = pat.locator(".banner.err").inner_text(); snap(pat, "04-patient-wrong-password")
        pat.fill("input[type=tel]", "01000000009"); pat.fill("input[autocomplete=current-password]", "not-my-password"); pat.click(".portalbox form button.primary"); pat.wait_for_timeout(600); assert pat.locator(".banner.err").inner_text() == facts["wrong password answer"], "an unknown number must get the same answer"
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=current-password]", PW); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".portalbar"); pat.wait_for_selector(".pub h1")
        facts["portal bar"] = pat.locator(".portalbar").inner_text().replace("\n", " "); assert str(parent["file_no"]) in facts["portal bar"]; snap(pat, "05-patient-portal")
        cookies = [c for c in pat.context.cookies() if c["name"] == "dh_portal"]; assert cookies and cookies[0]["httpOnly"] and cookies[0]["sameSite"] == "Lax" and cookies[0]["path"] == "/api/portal", cookies
        facts["cookie"] = f"httpOnly={cookies[0]['httpOnly']} sameSite={cookies[0]['sameSite']} path={cookies[0]['path']} session cookie={cookies[0]['expires'] == -1}"
        assert pat.evaluate("document.cookie").find("dh_portal") < 0, "the page script must not be able to read the cookie"
    step("patient: wrong password and unknown number get one answer; right password opens the portal", login)

    def request():
        pat.fill(".pubform input[type=date]", "2027-02-01"); pat.click(".pubform button.primary >> nth=0"); pat.wait_for_selector(".banner.ok")
        rows = js(staff, "/api/r/portal-requests?pageSize=5")["rows"]; assert any(r.get("kind") == "booking" for r in rows)
    step("patient: a booking request sent through the session reaches the clinic's list", request)

    def account():
        pat.click(f".portalbar button:has-text('{T('My account', 'حسابي')}')"); pat.wait_for_selector("form.pubform input[autocomplete=current-password]")
        pat.fill("form.pubform input[autocomplete=current-password]", PW); n = pat.locator("form.pubform input[autocomplete=new-password]"); n.nth(0).fill(PW2); n.nth(1).fill(PW2); snap(pat, "06-patient-my-account")
        pat.click("form.pubform button.primary"); pat.wait_for_selector("form.pubform .banner.ok"); pat.reload(); pat.wait_for_selector(".portalbar")   # still logged in after the change
    step("patient: my account, change password, still logged in", account)

    def shared():
        c = js(staff, f"/api/patients/{child['id']}/portal-account", "POST"); assert c["kind"] == "activation" and c["shared_active"] == 1, c
        pat.goto(f"{state['addr']}/activate"); pat.wait_for_selector(".portalbox form")
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=one-time-code]", c["code"]); boxes = pat.locator("input[autocomplete=new-password]"); boxes.nth(0).fill("Another-password-1"); boxes.nth(1).fill("Another-password-1")
        pat.click(".portalbox form button.primary"); pat.wait_for_selector(".banner.err"); facts["shared number answer"] = pat.locator(".banner.err").inner_text()
        boxes.nth(0).fill(PW2); boxes.nth(1).fill(PW2); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".portalbar select")   # already logged in: the new person shows in the bar at once
        pat.click(f".portalbar button:has-text('{T('Log out', 'تسجيل الخروج')}') >> nth=-1"); pat.wait_for_selector(".portalbox form")
        pat.fill("input[type=tel]", LOCAL); pat.fill("input[autocomplete=current-password]", PW2); pat.click(".portalbox form button.primary"); pat.wait_for_selector(".persons"); assert pat.locator(".persons button").count() == 2; snap(pat, "07-patient-choose-person")
        pat.click(".persons button >> nth=1"); pat.wait_for_selector(".portalbar"); assert str(child["file_no"]) in pat.locator(".portalbar").inner_text(); assert pat.locator(".portalbar select").count() == 1
    step("shared number: the second person joins with the same password, then the patient chooses the person", shared)

    def out_everywhere():
        pat.click(f".portalbar button:has-text('{T('My account', 'حسابي')}')"); pat.click(f"button:has-text('{T('Log out everywhere', 'تسجيل الخروج من كل الأجهزة')}')"); pat.wait_for_selector(".portalbox form"); pat.wait_for_selector(".banner.ok"); snap(pat, "08-patient-logged-out")
        assert js(pat, "/api/portal/session/me", ok=False) is not None
    step("patient: log out everywhere returns to the login page and the session is dead", out_everywhere)

    def accounts():
        staff.goto(f"{BASE}/outreach"); staff.click(f"[role=tab]:has-text('{T('Portal accounts', 'حسابات البوابة')}')"); staff.wait_for_selector("table.data tbody tr")
        staff.fill(".panel input.input", LOCAL); staff.wait_for_timeout(700); assert staff.locator("table.data tbody tr").count() == 2, staff.locator("table.data tbody tr").count(); snap(staff, "09-staff-accounts-list")
        staff.click("table.data tbody tr >> nth=0 >> button"); staff.wait_for_selector(".modal"); staff.click(f".modal button:has-text('{T('Disable the portal account', 'وقف حساب البوابة')}')"); staff.wait_for_selector(f".modal button:has-text('{T('Enable the portal account', 'شغل حساب البوابة')}')"); snap(staff, "10-staff-account-disabled")
    step("staff: accounts list with state and last login, search, disable", accounts)

    def timing():
        # how long the server takes to answer a wrong password for a real number and for an unknown number (the slow hash runs on both paths)
        def ms(phone):
            out = []
            for _ in range(5): out.append(pat.evaluate("async ([u, ph]) => { const t = performance.now(); await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ phone: ph, password: 'timing-check-pw' }) }); return performance.now() - t; }", [f"/api/portal/c/{state['clinic']}/login", phone]))
            return statistics.median(out)
        js(staff, f"/api/portal-accounts/{js(staff, '/api/portal-accounts?q=' + LOCAL)['rows'][0]['id']}/enable", "POST")
        known, unknown = ms("0150000" + STAMP[:4]), ms("0159999" + STAMP[:4]); real = ms(LOCAL)
        facts["answer time, wrong password, median of 5"] = f"real number {real:.0f} ms, unknown numbers {known:.0f} ms and {unknown:.0f} ms"
    step("timing of the refusal for a real and an unknown number (written below, not judged)", timing)
    b.close()

for k, v in facts.items(): print(f"   {k}: {v}")
if AR: print("texts without Arabic:", sorted(missing) or "none")
print("browser errors:", errors or "none"); print("failed steps:", failed or "none")
sys.exit(1 if failed or errors or (AR and missing) else 0)
